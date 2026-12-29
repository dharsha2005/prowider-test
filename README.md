# Prowider lead distribution

Next.js with MongoDB. Use Node.js 22+ and a MongoDB replica set or Atlas cluster.
Standalone MongoDB cannot commit allocation transactions.

1. Run `npm ci` and copy `.env.example` to `.env.local`.
2. Set `MONGODB_URI` with a named database and configure the other environment settings from the example. Do not commit secrets.
3. Run `npm run dev`. Initial database access seeds services and providers.
4. For tests use a separate disposable database ending in `_test`. The integration suite resets data. Never target a live database.

The enquiry, quota changes, rotation, assignments and notification queue commit together.
Notification delivery runs after commit. Historical SQL notes are archived in legacy-postgres.md.

## Application guide

See [the original instructions](legacy-postgres.md) for the user interface and service rules only. Use the MongoDB setup above.
