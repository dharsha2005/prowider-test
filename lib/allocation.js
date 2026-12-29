// All allocation reads and writes must use the same MongoDB session.
// External notifications are dispatched by the caller after commit.
export async function inAllocationTransaction(client, db, work) {
  return client.withSession(session => session.withTransaction(async () => {
    function collection(name) {
      const rows = db.collection(name);
      return {
        find: query => rows.find(query, { session }),
        findOne: query => rows.findOne(query, { session }),
        insertOne: doc => rows.insertOne(doc, { session }),
        updateOne: (query, changes, options) => rows.updateOne(query, changes, { ...options, session }),
        updateMany: (query, changes) => rows.updateMany(query, changes, { session }),
        findOneAndUpdate: (query, changes, options) =>
          rows.findOneAndUpdate(query, changes, { ...options, session })
      };
    }
    return work({ collection });
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }));
}
