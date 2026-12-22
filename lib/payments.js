import { randomUUID, createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { tx, rollover, getDb, currentMonthUtc } from './db.js';
import { ensure, ApiError } from './errors.js';

export async function subscribe(providerId) {
  ensure(Number.isInteger(providerId) && providerId >= 1 && providerId <= 8, 'Invalid provider.');
  return tx(async db => {
    const doc = {
      _id: randomUUID(),
      provider_id: providerId,
      amount_minor: 10000,
      currency: 'INR',
      status: 'pending',
      created_at: new Date(),
      processed_at: null
    };
    await db.collection('payments').insertOne(doc);
    return {
      id: doc._id,
      provider_id: doc.provider_id,
      amount_minor: doc.amount_minor,
      currency: doc.currency,
      status: doc.status,
      created_at: doc.created_at,
      processed_at: doc.processed_at
    };
  }, true);
}

export function signWebhook(raw) {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) throw new Error('WEBHOOK_SECRET not configured');
  return createHmac('sha256', secret).update(raw).digest('hex');
}

function validSignature(raw, signature) {
  if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const actual = Buffer.from(signature.slice(7), 'hex');
  return timingSafeEqual(actual, Buffer.from(signWebhook(raw), 'hex'));
}

export async function processWebhook(raw, signature) {
  ensure(validSignature(raw, signature), 'Invalid webhook signature.', 401, 'INVALID_SIGNATURE');
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'Invalid JSON payload.');
  }
  ensure(
    event && typeof event.event_id === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(event.event_id),
    'Invalid event id.'
  );
  ensure(
    typeof event.payment_id === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(event.payment_id),
    'Invalid payment ID.'
  );
  ensure(['payment.succeeded', 'payment.failed'].includes(event.type), 'Unsupported event type.');

  const hash = createHash('sha256').update(raw).digest('hex');

  return tx(async db => {
    await rollover(db);

    const past = await db.collection('payment_events').findOne({ _id: event.event_id });
    if (past) {
      ensure(past.payload_hash === hash, 'Event ID already used with a different payload.', 409, 'EVENT_CONFLICT');
      return { duplicate: true, outcome: past.outcome, payment_id: past.payment_id, quotaReset: false };
    }

    const payment = await db.collection('payments').findOne({ _id: event.payment_id });
    ensure(payment, 'Payment record not found.', 404);
    ensure(
      event.amount_minor === payment.amount_minor && event.currency === payment.currency,
      'Payment amount or currency mismatch.',
      400
    );

    let outcome;
    let quotaReset = false;
    const now = new Date();

    if (payment.status !== 'pending') {
      outcome = 'ignored_already_' + payment.status;
    } else if (event.type === 'payment.failed') {
      await db.collection('payments').updateOne(
        { _id: payment._id },
        { $set: { status: 'failed', processed_at: now } }
      );
      outcome = 'failed';
    } else {
      await db.collection('payments').updateOne(
        { _id: payment._id },
        { $set: { status: 'succeeded', processed_at: now } }
      );
      await db.collection('providers').updateOne(
        { _id: payment.provider_id },
        {
          $set: {
            subscription_status: 'active',
            active: true,
            quota_used: 0,
            quota_month: currentMonthUtc(),
            updated_at: now
          }
        }
      );
      outcome = 'activated';
      quotaReset = true;
    }

    await db.collection('payment_events').insertOne({
      _id: event.event_id,
      payment_id: payment._id,
      event_type: event.type,
      payload_hash: hash,
      outcome,
      created_at: now
    });

    return { duplicate: false, outcome, payment_id: payment._id, quotaReset };
  }, true);
}

export async function simulatePayment(providerId, mode, paymentId = null) {
  ensure(['success', 'failed', 'duplicate', 'invalid'].includes(mode), 'Invalid simulation mode.');
  let payment;
  if (paymentId) {
    ensure(
      typeof paymentId === 'string' &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(paymentId),
      'Invalid payment id.'
    );
    const db = await getDb();
    const doc = await db.collection('payments').findOne({ _id: paymentId, provider_id: providerId });
    ensure(doc, 'Payment not found for this provider.', 404);
    payment = { ...doc, id: doc._id };
  } else {
    payment = await subscribe(providerId);
  }

  const raw = JSON.stringify({
    event_id: 'evt_' + randomUUID(),
    payment_id: payment.id,
    type: mode === 'failed' ? 'payment.failed' : 'payment.succeeded',
    amount_minor: payment.amount_minor,
    currency: payment.currency
  });
  const signature = 'sha256=' + signWebhook(raw);

  if (mode === 'invalid') {
    try {
      await processWebhook(raw, 'sha256=' + '0'.repeat(64));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'INVALID_SIGNATURE') {
        return { payment_id: payment.id, status: 'pending', rejected: true, httpStatus: 401, message: e.message };
      }
      throw e;
    }
  }

  const first = await processWebhook(raw, signature);
  if (mode === 'duplicate') {
    const duplicate = await processWebhook(raw, signature);
    const different = JSON.parse(raw);
    different.event_id = 'evt_' + randomUUID();
    const secondRaw = JSON.stringify(different);
    const samePayment = await processWebhook(secondRaw, 'sha256=' + signWebhook(secondRaw));
    return { first, duplicate, samePayment };
  }
  return first;
}
