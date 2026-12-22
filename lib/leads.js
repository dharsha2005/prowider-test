import { randomInt } from 'node:crypto';
import { tx, rollover, getDb, nextSeq } from './db.js';
import { ApiError, ensure } from './errors.js';

export const RULES = {
  1: { mandatory: [1], rotation: [2, 3, 4], optionalCount: 2 },
  2: { mandatory: [5], rotation: [6, 7, 8], optionalCount: 2 },
  3: { mandatory: [1, 4], rotation: [2, 3, 5, 6, 7, 8], optionalCount: 1 }
};

function cleaned(value, field, max) {
  const s = typeof value === 'string' ? value.trim() : '';
  ensure(s.length > 0 && s.length <= max, field + ' is required (maximum ' + max + ' characters).');
  return s;
}

export function validateEnquiry(body) {
  ensure(body && typeof body === 'object', 'Invalid enquiry.');
  const customer_name = cleaned(body.customer_name, 'Customer name', 120);
  const city = cleaned(body.city, 'City', 120);
  const description = cleaned(body.description, 'Description', 2000);
  const input = typeof body.mobile === 'string' ? body.mobile.trim() : '';
  ensure(/^[+0-9 ()-]+$/.test(input), 'Enter a valid 10-digit mobile number.');
  let mobile = input.replace(/[ ()-]/g, '');
  if (/^\+91\d{10}$/.test(mobile)) mobile = mobile.slice(3);
  ensure(/^\d{10}$/.test(mobile), 'Enter a valid 10-digit mobile number.');
  const service_id = Number(body.service_id);
  ensure(Number.isInteger(service_id) && RULES[service_id], 'Select a service.');
  return { customer_name, mobile, city, service_id, description };
}

function eligible(p) {
  return p && p.active && p.subscription_status === 'active' && p.quota_used < p.monthly_quota;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The caller must hold the global allocation lock. No assignment is written
// until all three eligible providers are available.
async function allocate(db, lead, simulateFailure = false) {
  const rule = RULES[lead.service_id];
  const all = await db
    .collection('providers')
    .find({ services: lead.service_id })
    .sort({ _id: 1 })
    .toArray();

  const byId = new Map(all.map(p => [p._id, p]));
  const unavailable = rule.mandatory.filter(id => !eligible(byId.get(id)));

  const pending = async reason => {
    await db.collection('enquiries').updateOne(
      { _id: lead.id },
      { $set: { status: 'pending', pending_reason: reason, allocated_at: null } }
    );
    return { id: lead.id, status: 'pending', reason, providers: [], notifications: [] };
  };

  if (unavailable.length) {
    return pending(
      unavailable
        .map(id => {
          const p = byId.get(id);
          return (
            'Provider ' +
            id +
            ' ' +
            (!p || !p.active || p.subscription_status !== 'active'
              ? 'is inactive'
              : 'has exhausted quota')
          );
        })
        .join('; ')
    );
  }

  const rotation = await db.collection('rotation').findOne({ _id: lead.service_id });
  const list = rule.rotation;
  let cursor = (rotation?.next_index ?? 0) % list.length;
  const chosen = [...rule.mandatory];

  for (let scanned = 0; scanned < list.length && chosen.length < 3; scanned++) {
    const candidate = list[cursor];
    cursor = (cursor + 1) % list.length;
    if (eligible(byId.get(candidate))) chosen.push(candidate);
  }

  if (chosen.length !== 3) {
    return pending('Fewer than three eligible providers with remaining quota.');
  }

  const now = new Date();
  const reservedProviders = [];
  const insertedAssignmentIds = [];
  const notificationIds = [];

  try {
    for (const providerId of chosen) {
      const updated = await db.collection('providers').findOneAndUpdate(
        {
          _id: providerId,
          active: true,
          subscription_status: 'active',
          $expr: { $lt: ['$quota_used', '$monthly_quota'] }
        },
        { $inc: { quota_used: 1 }, $set: { updated_at: now } },
        { returnDocument: 'after' }
      );
      if (!updated) {
        throw new Error('Quota changed unexpectedly; allocation rolled back.');
      }
      reservedProviders.push(providerId);

      const assignmentId = await nextSeq(db, 'assignments');
      await db.collection('assignments').insertOne({
        _id: assignmentId,
        enquiry_id: lead.id,
        provider_id: providerId,
        received_at: now
      });
      insertedAssignmentIds.push(assignmentId);

      const notificationId = await nextSeq(db, 'notifications');
      await db.collection('notifications').insertOne({
        _id: notificationId,
        assignment_id: assignmentId,
        status: 'pending',
        attempts: 0,
        simulate_failure_once: simulateFailure,
        last_error: null,
        updated_at: now
      });
      notificationIds.push(notificationId);
    }

    await db.collection('rotation').updateOne(
      { _id: lead.service_id },
      { $set: { next_index: cursor } }
    );
    await db.collection('enquiries').updateOne(
      { _id: lead.id },
      { $set: { status: 'allocated', pending_reason: null, allocated_at: now } }
    );

    return {
      id: lead.id,
      status: 'allocated',
      reason: null,
      providers: chosen,
      notifications: notificationIds
    };
  } catch (err) {
    // Compensating rollback so no partial allocation or quota leak ever persists.
    if (notificationIds.length) {
      await db.collection('notifications').deleteMany({ _id: { $in: notificationIds } });
    }
    if (insertedAssignmentIds.length) {
      await db.collection('assignments').deleteMany({ _id: { $in: insertedAssignmentIds } });
    }
    for (const pid of reservedProviders) {
      await db.collection('providers').updateOne(
        { _id: pid, quota_used: { $gt: 0 } },
        { $inc: { quota_used: -1 }, $set: { updated_at: new Date() } }
      );
    }
    throw err;
  }
}

export async function createEnquiry(input, { simulateFailure = false } = {}) {
  const v = validateEnquiry(input);
  let result;
  try {
    result = await tx(async db => {
      await rollover(db);
      const id = await nextSeq(db, 'enquiries');
      try {
        await db.collection('enquiries').insertOne({
          _id: id,
          customer_name: v.customer_name,
          mobile: v.mobile,
          city: v.city,
          service_id: v.service_id,
          description: v.description,
          status: 'pending',
          pending_reason: 'Awaiting allocation',
          created_at: new Date(),
          allocated_at: null
        });
      } catch (err) {
        if (err?.code === 11000) {
          throw new ApiError(
            409,
            'This mobile number already submitted an enquiry for this service.',
            'DUPLICATE_ENQUIRY'
          );
        }
        throw err;
      }

      try {
        return await allocate(db, { id, service_id: v.service_id }, simulateFailure);
      } catch (err) {
        await db.collection('enquiries').deleteOne({ _id: id });
        throw err;
      }
    }, true);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err?.code === 11000) {
      throw new ApiError(
        409,
        'This mobile number already submitted an enquiry for this service.',
        'DUPLICATE_ENQUIRY'
      );
    }
    throw err;
  }

  // Notifications never participate in the lead commit. Failures are retained.
  await Promise.allSettled(result.notifications.map(id => attemptNotification(id)));
  delete result.notifications;
  return result;
}

export async function attemptNotification(id) {
  return tx(async db => {
    const n = await db.collection('notifications').findOne({ _id: id });
    if (!n || n.status === 'sent') return { id, status: n?.status || 'not_found' };

    // Demo transport: records a simulated delivery. No real email is sent.
    // The first attempt can deliberately fail; retries use the same outbox row.
    const fail = n.simulate_failure_once && n.attempts === 0;
    const updated = await db.collection('notifications').findOneAndUpdate(
      { _id: id, status: { $ne: 'sent' } },
      {
        $set: {
          status: fail ? 'failed' : 'sent',
          last_error: fail ? 'Simulated email transport failure' : null,
          updated_at: new Date()
        },
        $inc: { attempts: 1 }
      },
      { returnDocument: 'after' }
    );
    if (!updated) return { id, status: 'sent' };
    return {
      id: updated._id,
      status: updated.status,
      attempts: updated.attempts,
      last_error: updated.last_error
    };
  });
}

export async function retryPending() {
  const results = await tx(async db => {
    await rollover(db);
    const rows = await db
      .collection('enquiries')
      .find({ status: 'pending' })
      .sort({ _id: 1 })
      .limit(100)
      .toArray();
    const outcomes = [];
    for (const lead of rows) {
      outcomes.push(await allocate(db, { id: lead._id, service_id: lead.service_id }));
    }
    return outcomes;
  }, true);

  await Promise.allSettled(results.flatMap(x => x.notifications).map(id => attemptNotification(id)));
  return results.map(({ notifications, ...r }) => r);
}

export async function retryNotifications() {
  const db = await getDb();
  const rows = await db
    .collection('notifications')
    .find({ status: { $ne: 'sent' } })
    .sort({ _id: 1 })
    .limit(200)
    .toArray();

  const settled = await Promise.allSettled(rows.map(r => attemptNotification(r._id)));
  return settled.map((r, i) =>
    r.status === 'fulfilled'
      ? r.value
      : { id: rows[i]._id, status: 'failed', error: 'Retry failed' }
  );
}

export async function getDashboard(params = {}) {
  const search = String(params.search || '').trim().slice(0, 120);
  const service = Number(params.service) || 0;
  const page = Math.max(1, Math.min(10000, Number(params.page) || 1));
  const provider = Number(params.provider) || 1;
  ensure(Number.isInteger(provider) && provider >= 1 && provider <= 8, 'Invalid provider.');
  ensure(Number.isInteger(page) && [0, 1, 2, 3].includes(service), 'Invalid filter.');

  return tx(async db => {
    await rollover(db);

    const [servicesList, providerDocs, assignmentCounts, totalCount, allocatedCount, pendingCount] =
      await Promise.all([
        db.collection('services').find({}).sort({ _id: 1 }).toArray(),
        db.collection('providers').find({}).sort({ _id: 1 }).toArray(),
        db
          .collection('assignments')
          .aggregate([{ $group: { _id: '$provider_id', count: { $sum: 1 } } }])
          .toArray(),
        db.collection('enquiries').countDocuments({}),
        db.collection('enquiries').countDocuments({ status: 'allocated' }),
        db.collection('enquiries').countDocuments({ status: 'pending' })
      ]);

    const serviceMap = new Map(servicesList.map(s => [s._id, s.name]));
    const countMap = new Map(assignmentCounts.map(c => [c._id, c.count]));

    const providers = providerDocs.map(p => ({
      id: p._id,
      name: p.name,
      active: p.active,
      subscription_status: p.subscription_status,
      monthly_quota: p.monthly_quota,
      quota_used: p.quota_used,
      remaining: p.monthly_quota - p.quota_used,
      services: (p.services || [])
        .slice()
        .sort((a, b) => a - b)
        .map(sid => serviceMap.get(sid) || `Service ${sid}`),
      total_received: countMap.get(p._id) || 0
    }));

    const enquiryFilter = {};
    if (service !== 0) enquiryFilter['enquiry.service_id'] = service;
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      enquiryFilter.$or = [
        { 'enquiry.customer_name': rx },
        { 'enquiry.mobile': rx },
        { 'enquiry.city': rx },
        { 'enquiry.description': rx }
      ];
    }

    const basePipeline = [
      { $match: { provider_id: provider } },
      {
        $lookup: {
          from: 'enquiries',
          localField: 'enquiry_id',
          foreignField: '_id',
          as: 'enquiry'
        }
      },
      { $unwind: '$enquiry' },
      ...(Object.keys(enquiryFilter).length ? [{ $match: enquiryFilter }] : [])
    ];

    const [countAgg, leadDocs] = await Promise.all([
      db.collection('assignments').aggregate([...basePipeline, { $count: 'count' }]).toArray(),
      db
        .collection('assignments')
        .aggregate([
          ...basePipeline,
          { $sort: { received_at: -1, _id: -1 } },
          { $skip: (page - 1) * 8 },
          { $limit: 8 },
          {
            $project: {
              _id: 0,
              id: '$_id',
              customer_name: '$enquiry.customer_name',
              mobile: '$enquiry.mobile',
              city: '$enquiry.city',
              service_id: '$enquiry.service_id',
              description: '$enquiry.description',
              received_at: '$received_at'
            }
          }
        ])
        .toArray()
    ]);

    return {
      providers,
      leads: leadDocs,
      count: countAgg[0]?.count || 0,
      page,
      pageSize: 8,
      summary: {
        total: totalCount,
        allocated: allocatedCount,
        pending: pendingCount
      }
    };
  }, true);
}

export async function getTestState() {
  return tx(async db => {
    await rollover(db);

    const [providerDocs, pendingDocs, notifDocs, paymentDocs, eventDocs] = await Promise.all([
      db.collection('providers').find({}).sort({ _id: 1 }).toArray(),
      db.collection('enquiries').find({ status: 'pending' }).sort({ _id: 1 }).limit(100).toArray(),
      db.collection('notifications').find({ status: { $ne: 'sent' } }).sort({ _id: 1 }).limit(100).toArray(),
      db.collection('payments').find({}).sort({ created_at: -1 }).limit(30).toArray(),
      db.collection('payment_events').find({}).sort({ created_at: -1 }).limit(30).toArray()
    ]);

    return {
      providers: providerDocs.map(p => ({
        id: p._id,
        name: p.name,
        active: p.active,
        subscription_status: p.subscription_status,
        monthly_quota: p.monthly_quota,
        quota_used: p.quota_used,
        remaining: p.monthly_quota - p.quota_used
      })),
      pending: pendingDocs.map(e => ({
        id: e._id,
        customer_name: e.customer_name,
        service_id: e.service_id,
        pending_reason: e.pending_reason,
        created_at: e.created_at
      })),
      notifications: notifDocs.map(n => ({
        id: n._id,
        assignment_id: n.assignment_id,
        status: n.status,
        attempts: n.attempts,
        last_error: n.last_error,
        updated_at: n.updated_at
      })),
      payments: paymentDocs.map(p => ({
        id: p._id,
        provider_id: p.provider_id,
        status: p.status,
        amount_minor: p.amount_minor,
        currency: p.currency,
        created_at: p.created_at,
        processed_at: p.processed_at
      })),
      events: eventDocs.map(ev => ({
        event_id: ev._id,
        payment_id: ev.payment_id,
        event_type: ev.event_type,
        outcome: ev.outcome,
        created_at: ev.created_at
      }))
    };
  }, true);
}

export async function setProviderActive(providerId, active) {
  ensure(
    Number.isInteger(providerId) && providerId >= 1 && providerId <= 8 && typeof active === 'boolean',
    'Invalid provider or state.'
  );
  return tx(async db => {
    const updated = await db.collection('providers').findOneAndUpdate(
      { _id: providerId },
      { $set: { active, updated_at: new Date() } },
      { returnDocument: 'after' }
    );
    ensure(updated, 'Provider not found.', 404);
    return { id: updated._id, active: updated.active };
  }, true);
}

export async function generateTestLeads(count, serviceId, simulateFailure = false) {
  ensure([1, 10, 20].includes(count) && [1, 2, 3].includes(serviceId), 'Choose 1, 10 or 20 leads and a service.');
  const tasks = Array.from({ length: count }, (_, i) =>
    createEnquiry(
      {
        customer_name: 'Test Customer ' + (i + 1),
        mobile: '9' + String(randomInt(0, 1e9)).padStart(9, '0'),
        city: 'Test City',
        service_id: serviceId,
        description: 'Generated enquiry for allocation testing.'
      },
      { simulateFailure }
    )
  );
  const settled = await Promise.allSettled(tasks);
  const results = settled.map((r, i) =>
    r.status === 'fulfilled'
      ? { ...r.value, index: i + 1 }
      : {
          index: i + 1,
          status: 'error',
          reason: r.reason instanceof ApiError ? r.reason.message : 'Database operation failed'
        }
  );
  return {
    requested: count,
    allocated: results.filter(x => x.status === 'allocated').length,
    pending: results.filter(x => x.status === 'pending').length,
    errors: results.filter(x => x.status === 'error').length,
    results
  };
}
