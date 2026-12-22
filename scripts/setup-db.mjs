import { getDb, closeDb } from '../lib/db.js';
import { ensureSchemaAndSeed } from '../lib/schema.js';

try {
  const db = await getDb();
  await ensureSchemaAndSeed(db);
  console.log('MongoDB indexes and 3 services / 8 providers are ready.');
} finally {
  await closeDb();
}
