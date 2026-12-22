import { MongoClient } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { ensureSchemaAndSeed } from './schema.js';

let client;
let clientPromise;
let seedPromise;
let localQueue = Promise.resolve();

export function currentMonthUtc() {
  return new Date().toISOString().slice(0, 7) + '-01';
}

export async function getClient() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is not configured');
  }
  if (!clientPromise) {
    client = new MongoClient(process.env.MONGODB_URI, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 15000
    });
    clientPromise = client.connect();
  }
  return clientPromise;
}

export async function getDb() {
  const c = await getClient();
  const db = c.db();
  if (!seedPromise) {
    seedPromise = (async () => {
      const count = await db.collection('providers').countDocuments();
      if (count < 8) {
        await ensureSchemaAndSeed(db);
      }
    })().catch(err => {
      seedPromise = undefined;
      throw err;
    });
  }
  await seedPromise;
  return db;
}

export async function closeDb() {
  if (clientPromise) {
    try {
      const c = await clientPromise;
      await c.close();
    } finally {
      client = undefined;
      clientPromise = undefined;
      seedPromise = undefined;
    }
  }
}

export async function nextSeq(db, name) {
  const res = await db.collection('counters').findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  return res.seq;
}

async function acquireDbLock(db, owner) {
  const locks = db.collection('locks');
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 15000);
    try {
      const res = await locks.findOneAndUpdate(
        {
          _id: 'global_allocation_lock',
          $or: [{ owner: null }, { expires_at: { $lte: now } }]
        },
        { $set: { owner, expires_at: expiresAt, updated_at: now } },
        { upsert: true, returnDocument: 'after' }
      );
      if (res && res.owner === owner) return;
    } catch (err) {
      // E11000 happens when upsert races with an existing active lock document.
      if (err?.code !== 11000) throw err;
    }
    await new Promise(r => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for database allocation lock.');
}

async function releaseDbLock(db, owner) {
  try {
    await db.collection('locks').updateOne(
      { _id: 'global_allocation_lock', owner },
      { $set: { owner: null, expires_at: new Date(0) } }
    );
  } catch {
    // Best-effort release; expires_at bounds any stale lock.
  }
}

export async function tx(work, lock = false) {
  const db = await getDb();
  if (!lock) return work(db);

  let releaseLocal;
  const prev = localQueue;
  localQueue = new Promise(resolve => {
    releaseLocal = resolve;
  });
  await prev;

  const owner = randomUUID();
  try {
    await acquireDbLock(db, owner);
    return await work(db);
  } finally {
    await releaseDbLock(db, owner);
    releaseLocal();
  }
}

export async function rollover(db) {
  const month = currentMonthUtc();
  await db.collection('providers').updateMany(
    { quota_month: { $lt: month } },
    { $set: { quota_used: 0, quota_month: month, updated_at: new Date() } }
  );
}
