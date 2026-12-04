-- Remembers which once texts (special days, see src/timetable.js) each device has had, in a
-- database made before they existed. Run once, before deploying the Worker that reads it:
--   npx wrangler d1 execute tokuhen-push --remote --file migrations/0002_once.sql
ALTER TABLE subscriptions ADD COLUMN once TEXT NOT NULL DEFAULT '';
