# Notification server (beta)

A Cloudflare Worker that sends the site's notifications (`?beta=1` shows the bell button):

- **Timetable changes**: once a minute it reads `data/timetable.json` from the site. When the
  file has changed (and looks the same on two runs in a row), every subscriber whose own lessons
  changed gets a list of them. Changes found between 22:00 and 6:00 wait until 6:00.
- **10 minutes before each lesson**: the next lesson, with its times and room. A reminder that the
  phone gets late (an iPhone in standby can hold a push for a while) still comes until 10 minutes
  after the lesson starts, and the site's service worker writes its title when it shows it: the
  minutes really left, or that the lesson has started.
- **10 minutes before the first lesson**: the day's timetable instead. On days whose times
  aren't known (`bells: null`), the day's timetable comes at 7:30 and there are no reminders.

Those are the defaults. Each device can choose its own (`prefs` in the database, sent by the site
with the subscription; `CHOICES` in `src/timetable.js` and in `../js/notify.js` list what can be
chosen):

| Setting | Choices |
| --- | --- |
| `chg` timetable changes | on / off |
| `day` the day's timetable | 10, 15, 30 or 60 minutes before the first lesson, at 6:00–8:00 (every half hour), or off |
| `next` before each lesson | 5, 10, 15 or 20 minutes before, or off |
| `eve` the next day's timetable | at 19:00, 20:00, 21:00 or 22:00 the evening before, or off |
| `room`, `time` | show rooms and start times in the texts, or not |

When the day's timetable and the reminders come equally early, the timetable stands in for the
first lesson's reminder (as with the defaults); otherwise the first lesson gets one too. The cron
job reads the subscriptions only in the minutes when some choice has something due.

## Special days

Particular dates can be muted or get notices of their own, and a text can go once with each
device's first notification of a period, the same for everyone. These are kept in the database
(the `specials` row of `state`), not in this public repository, so the texts aren't seen before
they arrive. The format (`src/timetable.js` checks it):

```json
{
  "days": {
    "2026-12-25": { "day": { "ja": { "after": "（追記）" }, "en": { "after": "(note)" } } },
    "2026-12-26": { "start": "09:00", "name": { "ja": "（行事）", "en": "(event)" } },
    "2026-12-27": {
      "sessions": [{ "start": "09:00", "end": "10:00", "ja": "（第1部）", "en": "(part 1)" }, { "start": "10:30", "ja": "（第2部）" }],
      "day": { "ja": { "note": "" } }
    },
    "2026-12-28": { "mute": true },
    "2026-12-29": { "mute": true, "changes": "19:00" }
  },
  "once": [
    { "id": "winter", "from": "2026-12-26", "until": "2026-12-31", "ja": { "title": "（題）", "before": "（前文）" }, "en": { "title": "(title)" } }
  ]
}
```

| Key | What |
| --- | --- |
| `mute` | Nothing about that date: no lists, no reminders, no evening list the day before. Timetable changes found on it wait until 6:00 the next day, or until `changes`. |
| `changes` | On that date, timetable changes wait until this time (`"HH:MM"`). |
| `start`, `sessions` | A day without lessons (an event, or no entry in the timetable) gets the usual notices, as each device chose them: the list the evening before and in the morning, and a reminder before each session, or before `start` when there are no sessions. Its list shows "Today's plan": the event's name, the sessions and the event's note. |
| `name` | The event's name for that day's notices (`ja`, `en`). |
| `day`, `eve` | Texts for the day's list and for the evening list the day before (`true` keeps the usual ones). On a day without lessons, either also turns its notices on (without `start` or `sessions` there are no reminders, and the morning list comes at 7:30). |
| `once` | Added to each device's first notification from `from` to `until` (both dates included), whichever kind that is for its settings: the evening list for a device that has it on, otherwise the morning list, a reminder or a timetable change. Each device gets it once (`once` in `subscriptions` remembers the `id`s); a push that fails doesn't count. Only devices turned on before `from` (by `created`, Japanese time) get it, so one turned on in the new year gets no New Year's greeting; `"newcomers": true` sends it to those too. |

A text (`ja`, `en`) can set `title`, `body` (in place of the usual one), `before` / `after` (lines
added above and below it) and, on a day without lessons, `note` (in place of the event's note;
`""` for none). What it leaves out stays as usual. A `once` text takes `title`, `before` and
`after`; its title takes the notification's place, and the usual title moves to the first line.
English devices get the `ja` texts where there are no `en` ones. A file that fails the check is
ignored as a whole (with an error in the logs), so it can't stop the usual notifications.

Keep the file as `specials.json` in this folder (ignored by git), then:

```
node tools/specials.mjs preview specials.json          # what one device gets, minute by minute
node tools/specials.mjs preview specials.json --lang en --prefs "day=t0700&eve=2100" --sel "class=1&division=a"
node tools/specials.mjs sql specials.json > specials.sql
npx wrangler d1 execute tokuhen-push --remote --file specials.sql
npx wrangler d1 execute tokuhen-push --remote --command "SELECT v FROM state WHERE k = 'specials'"
```

The Worker reads it on every run, so a change takes effect within a minute without deploying.
To remove all special days: `DELETE FROM state WHERE k = 'specials'`.

It runs on the Workers Free plan (no card needed; over a limit it stops, it doesn't bill):
one cron trigger, a D1 database, and Web Push written with Web Crypto (no packages).

| File | What |
| --- | --- |
| `src/index.js` | HTTP endpoints for the site (`/subscribe`, `/unsubscribe`, `/test`) and the cron job |
| `src/timetable.js` | Reads the timetable for one student; the notification texts; special days |
| `src/push.js` | Web Push: payload encryption (RFC 8291) and VAPID signing (RFC 8292) |
| `schema.sql` | The D1 tables |
| `migrations/` | Changes to a database made with an older `schema.sql` |
| `tools/specials.mjs` | Checks, previews and uploads the special days (above) |
| `test/` | `npm test` (unit tests) and `node test/local.mjs` (the whole Worker under `wrangler dev`, with a fake push service) |

## Setting it up (once)

From this folder, with a Cloudflare API token in `CLOUDFLARE_API_TOKEN` (template *Edit
Cloudflare Workers*, plus *Account → D1 → Edit*), or after `npx wrangler login`:

```
npm install
npx wrangler d1 create tokuhen-push          # put the database_id into wrangler.toml
npx wrangler d1 execute tokuhen-push --remote --file schema.sql
node -e "import('./src/push.js').then(async m => console.log(await m.generateVapidKeys()))"
```

Put `publicKey` into `VAPID_PUBLIC_KEY` in `wrangler.toml` and `pushPublicKey` in
`../js/config.js`. Then:

```
npx wrangler deploy                          # prints the Worker's URL: pushServer in ../js/config.js
npx wrangler secret put VAPID_PRIVATE_KEY    # privateKey from above
npx wrangler secret put INTERNAL_SECRET      # any long random string
```

Keep the private key secret. A new key pair means every device has to turn notifications on
again.

## Changing it

A change to the tables also goes into `migrations/`, applied before deploying:
`npx wrangler d1 execute tokuhen-push --remote --file migrations/0002_once.sql` (and so on;
`0001_prefs.sql` is already applied).

```
npm test
node test/local.mjs
npx wrangler deploy
npx wrangler tail                            # live logs
```

The term ends on 15 January 2027, and the timetable goes on to self-scoring day on 18 January.
After that, remove the cron trigger (`crons = []`) and deploy,
or delete the Worker in the Cloudflare dashboard.
