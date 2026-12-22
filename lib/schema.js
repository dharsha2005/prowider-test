import { currentMonthUtc } from './db.js';

export async function ensureSchemaAndSeed(db) {
  await Promise.all([
    db.collection('services').createIndex({ name: 1 }, { unique: true }),
    db.collection('providers').createIndex({ name: 1 }, { unique: true }),
    db.collection('providers').createIndex({ services: 1 }),
    db.collection('enquiries').createIndex(
      { mobile: 1, service_id: 1 },
      { unique: true, name: 'unique_mobile_service' }
    ),
    db.collection('enquiries').createIndex({ status: 1, _id: 1 }),
    db.collection('assignments').createIndex(
      { enquiry_id: 1, provider_id: 1 },
      { unique: true, name: 'unique_lead_provider' }
    ),
    db.collection('assignments').createIndex({ provider_id: 1, received_at: -1, _id: -1 }),
    db.collection('notifications').createIndex(
      { assignment_id: 1 },
      { unique: true, name: 'unique_assignment_notification' }
    ),
    db.collection('notifications').createIndex({ status: 1, _id: 1 }),
    db.collection('payment_events').createIndex({ payment_id: 1 })
  ]);

  const month = currentMonthUtc();
  const now = new Date();

  for (const [id, name] of [
    [1, 'Service 1'],
    [2, 'Service 2'],
    [3, 'Service 3']
  ]) {
    await db.collection('services').updateOne(
      { _id: id },
      { $setOnInsert: { _id: id, name } },
      { upsert: true }
    );
  }

  for (let i = 1; i <= 8; i++) {
    await db.collection('providers').updateOne(
      { _id: i },
      {
        $setOnInsert: {
          _id: i,
          name: `Provider ${i}`,
          active: true,
          subscription_status: 'active',
          monthly_quota: 10,
          quota_used: 0,
          quota_month: month,
          services: i <= 4 ? [1, 3] : [2, 3],
          updated_at: now
        }
      },
      { upsert: true }
    );
  }

  for (const id of [1, 2, 3]) {
    await db.collection('rotation').updateOne(
      { _id: id },
      { $setOnInsert: { _id: id, next_index: 0 } },
      { upsert: true }
    );
  }

  for (const name of ['enquiries', 'assignments', 'notifications']) {
    await db.collection('counters').updateOne(
      { _id: name },
      { $setOnInsert: { _id: name, seq: 0 } },
      { upsert: true }
    );
  }
}
