import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { getDb, closeDb, currentMonthUtc } from '../lib/db.js';
import { ensureSchemaAndSeed } from '../lib/schema.js';
import {
  createEnquiry,
  getDashboard,
  getTestState,
  retryPending,
  retryNotifications,
  setProviderActive
} from '../lib/leads.js';
import { subscribe, processWebhook, signWebhook, simulatePayment } from '../lib/payments.js';

if (
  process.env.ALLOW_DESTRUCTIVE_TESTS !== '1' ||
  !process.env.MONGODB_URI ||
  !new URL(process.env.MONGODB_URI).pathname.endsWith('_test')
) {
  throw new Error(
    'Tests reset records: set ALLOW_DESTRUCTIVE_TESTS=1 and MONGODB_URI to a dedicated database ending in _test.'
  );
}
process.env.WEBHOOK_SECRET ||= 'integration-test-webhook-secret';

let db;
const lead = (n, service = 1) => ({
  customer_name: 'Test Customer ' + n,
  mobile: String(9000000000 + n),
  city: 'Coimbatore',
  service_id: service,
  description: 'Test lead'
});
const hook = (payment, type = 'payment.succeeded', eventId = 'evt_' + randomUUID()) =>
  JSON.stringify({
    event_id: eventId,
    payment_id: payment.id,
    type,
    amount_minor: payment.amount_minor,
    currency: payment.currency
  });
const receive = raw => processWebhook(raw, 'sha256=' + signWebhook(raw));

before(async () => {
  db = await getDb();
  await ensureSchemaAndSeed(db);
});

beforeEach(async () => {
  await Promise.all([
    db.collection('payment_events').deleteMany({}),
    db.collection('payments').deleteMany({}),
    db.collection('notifications').deleteMany({}),
    db.collection('assignments').deleteMany({}),
    db.collection('enquiries').deleteMany({}),
    db.collection('locks').deleteMany({}),
    db.collection('counters').updateMany({}, { $set: { seq: 0 } }),
    db.collection('providers').updateMany(
      {},
      {
        $set: {
          quota_used: 0,
          active: true,
          subscription_status: 'active',
          quota_month: currentMonthUtc()
        }
      }
    ),
    db.collection('rotation').updateMany({}, { $set: { next_index: 0 } })
  ]);
});

after(async () => {
  await closeDb();
});

test('database seeds three services and eight providers with correct eligibility', async () => {
  assert.equal(await db.collection('services').countDocuments(), 3);
  assert.equal(await db.collection('providers').countDocuments(), 8);
  const providers = await db.collection('providers').find({}).sort({ _id: 1 }).toArray();
  assert.ok(
    providers.every(p => JSON.stringify(p.services) === JSON.stringify(p._id <= 4 ? [1, 3] : [2, 3]))
  );
});

test('concurrent identical mobile/service creates only one record; other service allowed', async () => {
  const settled = await Promise.allSettled(Array.from({ length: 20 }, () => createEnquiry(lead(1))));
  assert.equal(settled.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(
    settled.filter(r => r.status === 'rejected' && r.reason.code === 'DUPLICATE_ENQUIRY').length,
    19
  );
  assert.equal((await createEnquiry(lead(1, 2))).status, 'allocated');
  assert.equal(await db.collection('enquiries').countDocuments(), 2);
});

test('mandatory assignments and persistent round robin are correct for all services', async () => {
  for (let service = 1; service <= 3; service++) {
    const expected = service === 1 ? [1] : service === 2 ? [5] : [1, 4];
    const first = await createEnquiry(lead(service * 10, service));
    const second = await createEnquiry(lead(service * 10 + 1, service));
    assert.equal(first.providers.length, 3);
    assert.equal(second.providers.length, 3);
    assert.ok(expected.every(id => first.providers.includes(id) && second.providers.includes(id)));
    assert.notDeepEqual(first.providers, second.providers);
  }
  const progress = await db.collection('rotation').findOne({ _id: 1 });
  assert.equal(progress.next_index, 1);
});

test('20 simultaneous submissions: exact three, quota cap, no partial assignments', async () => {
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => createEnquiry(lead(100 + i))));
  assert.equal(results.filter(r => r.status === 'allocated').length, 10);
  assert.equal(results.filter(r => r.status === 'pending').length, 10);

  const enquiries = await db.collection('enquiries').find({}).toArray();
  for (const e of enquiries) {
    const count = await db.collection('assignments').countDocuments({ enquiry_id: e._id });
    assert.equal(count, e.status === 'allocated' ? 3 : 0);
  }

  const quota = await db.collection('providers').find({}).sort({ _id: 1 }).toArray();
  assert.equal(quota[0].quota_used, 10);
  assert.ok(quota.every(p => p.quota_used <= 10));
  assert.ok(
    Math.max(...quota.slice(1, 4).map(p => p.quota_used)) -
      Math.min(...quota.slice(1, 4).map(p => p.quota_used)) <=
      1
  );
});

test('inactive mandatory provider yields pending without partial changes; retry succeeds once active', async () => {
  await setProviderActive(1, false);
  const r = await createEnquiry(lead(200, 3));
  assert.equal(r.status, 'pending');
  assert.match(r.reason, /inactive/);
  assert.equal(await db.collection('assignments').countDocuments(), 0);
  await setProviderActive(1, true);
  assert.equal((await retryPending())[0].status, 'allocated');
  assert.deepEqual(await retryPending(), []);
  assert.equal(await db.collection('assignments').countDocuments(), 3);
});

test('optional shortage also remains pending and does not consume quota', async () => {
  await setProviderActive(2, false);
  await setProviderActive(3, false);
  const r = await createEnquiry(lead(201));
  assert.equal(r.status, 'pending');
  const providers = await db.collection('providers').find({}).toArray();
  assert.equal(
    providers.reduce((sum, p) => sum + p.quota_used, 0),
    0
  );
});

test('notifications fail after the lead commit and retry without duplicate assignments', async () => {
  const r = await createEnquiry(lead(300), { simulateFailure: true });
  assert.equal(r.status, 'allocated');
  assert.equal((await getTestState()).notifications.length, 3);
  await retryNotifications();
  assert.equal((await getTestState()).notifications.length, 0);
  assert.equal(await db.collection('assignments').countDocuments(), 3);
  const notifications = await db.collection('notifications').find({}).toArray();
  assert.ok(notifications.every(n => n.attempts === 2 && n.status === 'sent'));
});

test('pending payment does not reset quota; valid failure and invalid signatures do not reset it', async () => {
  await createEnquiry(lead(400));
  const payment = await subscribe(1);
  const quota = async () => (await db.collection('providers').findOne({ _id: 1 })).quota_used;
  assert.equal(await quota(), 1);
  await assert.rejects(
    processWebhook(hook(payment), 'sha256=' + '0'.repeat(64)),
    e => e.status === 401
  );
  assert.equal(await quota(), 1);
  assert.equal((await receive(hook(payment, 'payment.failed'))).outcome, 'failed');
  assert.equal(await quota(), 1);
});

test('valid success activates and resets; duplicate event and distinct event ID for same payment never reset again', async () => {
  await createEnquiry(lead(401));
  const payment = await subscribe(1);
  const raw = hook(payment);
  const results = await Promise.all(Array.from({ length: 10 }, () => receive(raw)));
  assert.equal(results.filter(x => x.quotaReset).length, 1);
  assert.equal(results.filter(x => x.duplicate).length, 9);
  await createEnquiry(lead(402));
  assert.equal((await receive(hook(payment))).quotaReset, false);
  assert.equal((await db.collection('providers').findOne({ _id: 1 })).quota_used, 1);
  assert.equal(await db.collection('payment_events').countDocuments(), 2);
});

test('same event ID with changed payload returns conflict', async () => {
  const payment = await subscribe(2);
  const id = 'evt_conflict';
  await receive(hook(payment, 'payment.succeeded', id));
  await assert.rejects(receive(hook(payment, 'payment.failed', id)), e => e.status === 409);
});

test('quota rolls forward to a new calendar month while preserving historical assignments', async () => {
  await createEnquiry(lead(500));
  await db.collection('providers').updateMany({}, { $set: { quota_month: '2000-01-01' } });
  const d = await getDashboard({ provider: 1 });
  assert.equal(d.providers[0].quota_used, 0);
  assert.equal(d.providers[0].total_received, 1);
  assert.equal(d.count, 1);
});

test('dashboard search/filter is sourced from actual assignments', async () => {
  await createEnquiry(lead(600, 1));
  await createEnquiry(lead(601, 3));
  const d = await getDashboard({ provider: 1, service: 3, search: '601' });
  assert.equal(d.count, 1);
  assert.equal(d.leads[0].service_id, 3);
});

test('simulation returns clear duplicate and invalid signature results', async () => {
  const duplicate = await simulatePayment(5, 'duplicate');
  assert.equal(duplicate.first.quotaReset, true);
  assert.equal(duplicate.duplicate.quotaReset, false);
  assert.equal(duplicate.samePayment.quotaReset, false);
  assert.equal((await simulatePayment(5, 'invalid')).rejected, true);
});

test('a failed allocation rolls back the rotation and quota together', async () => {
  const { getClient } = await import('../lib/db.js');
  const { inAllocationTransaction } = await import('../lib/allocation.js');
  const before = await db.collection('rotation').findOne({ _id: 1 });
  const provider = await db.collection('providers').findOne({ _id: 1 });
  await assert.rejects(inAllocationTransaction(await getClient(), db, async sessionDb => {
    await sessionDb.collection('providers').updateOne({ _id: 1 }, { $inc: { quota_used: 1 } });
    await sessionDb.collection('rotation').updateOne({ _id: 1 }, { $inc: { next_index: 1 } });
    throw new Error('Interrupted before final assignment');
  }), /Interrupted/);
  assert.deepEqual(await db.collection('rotation').findOne({ _id: 1 }), before);
  assert.deepEqual(await db.collection('providers').findOne({ _id: 1 }), provider);
});
