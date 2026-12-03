-- Adds each device's notification settings to a database made before they existed. Run once,
-- before deploying the Worker that reads them:
--   npx wrangler d1 execute tokuhen-push --remote --file migrations/0001_prefs.sql
ALTER TABLE subscriptions ADD COLUMN prefs TEXT NOT NULL DEFAULT '';
