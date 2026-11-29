# Notification server (beta)

A Cloudflare Worker that sends the site's notifications (`?beta=1` shows the bell button):

- **Timetable changes**: once a minute it reads `data/timetable.json` from the site. When the
  file has changed (and looks the same on two runs in a row), every subscriber whose own lessons
  changed gets a list of them. Changes found between 22:00 and 6:00 wait until 6:00.
- **10 minutes before each lesson**: the next lesson, with its times and room.
- **10 minutes before the first lesson**: the day's timetable instead. On days whose times
  aren't known (`bells: null`), the day's timetable comes at 7:30 and there are no reminders.

It runs on the Workers Free plan (no card needed; over a limit it stops, it doesn't bill):
one cron trigger, a D1 database, and Web Push written with Web Crypto (no packages).

| File | What |
| --- | --- |
| `src/index.js` | HTTP endpoints for the site (`/subscribe`, `/unsubscribe`, `/test`) and the cron job |
| `src/timetable.js` | Reads the timetable for one student; the notification texts |
| `src/push.js` | Web Push: payload encryption (RFC 8291) and VAPID signing (RFC 8292) |
| `schema.sql` | The D1 tables |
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

```
npm test
node test/local.mjs
npx wrangler deploy
npx wrangler tail                            # live logs
```

The term ends on 15 January 2027. After that, remove the cron trigger (`crons = []`) and deploy,
or delete the Worker in the Cloudflare dashboard.
