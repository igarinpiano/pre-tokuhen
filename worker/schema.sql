-- D1 database for the notification Worker. Apply with:
--   npx wrangler d1 execute tokuhen-push --remote --file schema.sql

-- One row per device that turned notifications on.
CREATE TABLE IF NOT EXISTS subscriptions (
  endpoint TEXT PRIMARY KEY,      -- the push service's address for that device
  p256dh TEXT NOT NULL,           -- the device's keys, to encrypt the messages
  auth TEXT NOT NULL,
  sel TEXT NOT NULL,              -- class, division and electives, e.g. "class=3&division=l&soc-bckl=pol"
  lang TEXT NOT NULL,             -- "ja" or "en"
  prefs TEXT NOT NULL DEFAULT '', -- what to send and when, e.g. "day=t0700&next=5" ("" = the defaults; see src/timetable.js)
  created INTEGER NOT NULL,       -- ms since 1970
  updated INTEGER NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  once TEXT NOT NULL DEFAULT ''   -- the once texts this device has had, e.g. "ny2027" (see src/timetable.js)
);

-- What the cron job remembers between runs (last run, the timetable last notified about).
CREATE TABLE IF NOT EXISTS state (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
