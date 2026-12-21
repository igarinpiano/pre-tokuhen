// Notification server for the timetable (beta). See worker/README.md.
//
// HTTP (called by the site):
//   POST /subscribe    { subscription, sel, lang, prefs, welcome }  save or refresh a subscription
//   POST /unsubscribe  { endpoint }                          forget it
//   POST /test         { endpoint }                          send a test notification
// Cron (every minute): notices timetable changes, and sends the reminders before lessons.
// Each device chooses which of these it gets and when (prefs, see timetable.js). Particular
// dates can be muted or get notices of their own, and a text can be added once to each device's
// first notification of a period (state "specials", see timetable.js).

import { Vapid, sendPush } from "./push.js";
import {
  anyDue, applyOnce, bundleRun, changeMessage, cronMinute, dayMessage, dueReminders, formatPrefs, holdChanges, jst, nextMessage, onceTarget, parsePrefs, parseSel, parseSpecials, pendingOnce, reminderTtl, strings,
} from "./timetable.js";

const MAX_SUBSCRIPTIONS = 3000;
const PER_INVOCATION = 20; // pushes sent by one invocation; more are handed to fresh invocations
const QUIET = { from: 22 * 60, to: 6 * 60 }; // timetable changes found at night wait until 6:00
const CATCH_UP = 15; // minutes of missed cron runs that are made up for

const PUSH_HOSTS = [
  /^web\.push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
];

/* ---------- Helpers ---------- */

function cors(req, env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
  return allowed.includes(origin)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", Vary: "Origin" }
    : {};
}

const json = (data, status, headers) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...headers } });

function validSubscription(s, env) {
  if (!s || typeof s.endpoint !== "string" || s.endpoint.length > 1024 || !s.keys) return null;
  let url;
  try {
    url = new URL(s.endpoint);
  } catch {
    return null;
  }
  // TEST_PUSH_ORIGIN: a fake push service for local tests (worker/test/local.mjs); unset in production.
  const testing = env.TEST_PUSH_ORIGIN && url.origin === env.TEST_PUSH_ORIGIN;
  if (!testing && (url.protocol !== "https:" || !PUSH_HOSTS.some((re) => re.test(url.hostname)))) return null;
  const { p256dh, auth } = s.keys;
  if (typeof p256dh !== "string" || !/^[A-Za-z0-9_-]{86,88}$/.test(p256dh)) return null;
  if (typeof auth !== "string" || !/^[A-Za-z0-9_-]{21,24}$/.test(auth)) return null;
  return { endpoint: s.endpoint, p256dh, auth };
}

// Keeps only the selection keys, in a fixed form. Null when class or division is missing.
function cleanSel(query) {
  if (typeof query !== "string" || query.length > 300) return null;
  const sel = parseSel(query);
  if (!/^[1-8]$/.test(sel.class || "") || !/^[abcklmno]$/.test(sel.division || "")) return null;
  const p = new URLSearchParams({ class: sel.class, division: sel.division });
  for (const [k, v] of Object.entries(sel.electives).slice(0, 10)) {
    if (/^[a-z0-9-]{1,20}$/.test(k) && /^[a-z0-9-]{1,20}$/.test(v)) p.set(k, v);
  }
  return p.toString();
}

const cleanLang = (l) => (l === "en" ? "en" : "ja");

// The settings in their shortest form ("" = the defaults). Undefined when not sent, so a page
// from before settings existed keeps what the device chose.
const cleanPrefs = (q) => (typeof q === "string" && q.length <= 200 ? formatPrefs(parsePrefs(q)) : undefined);

function vapid(env) {
  return new Vapid({ publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT });
}

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------- Sending ---------- */

// Each job: { endpoint, p256dh, auth, message, ttl, urgency, topic, once? }. once: the ids of the
// once texts in the message ("id,id"), noted for the device when the push service takes it.
async function deliverHere(env, jobs) {
  const v = vapid(env);
  const gone = [];
  const failed = [];
  const delivered = [];
  let i = 0;
  // Six at a time: the most connections one invocation may keep open.
  const worker = async () => {
    while (i < jobs.length) {
      const job = jobs[i++];
      const status = await sendPush(v, job, job.message, job);
      if (status >= 200 && status < 300 && job.once) delivered.push(job);
      if (status === 404 || status === 410) gone.push(job.endpoint);
      else if (status >= 400 && status < 500 && status !== 429) failed.push(job.endpoint);
      if (status && (status < 200 || status >= 300)) console.warn("push status", status, new URL(job.endpoint).host);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, jobs.length) }, worker));
  const stmts = [
    ...delivered.map((j) =>
      env.DB.prepare("UPDATE subscriptions SET once = CASE WHEN once = '' THEN ?2 ELSE once || ',' || ?2 END WHERE endpoint = ?1").bind(j.endpoint, j.once),
    ),
    ...gone.map((e) => env.DB.prepare("DELETE FROM subscriptions WHERE endpoint = ?").bind(e)),
    ...failed.map((e) => env.DB.prepare("UPDATE subscriptions SET failures = failures + 1 WHERE endpoint = ?").bind(e)),
  ];
  if (failed.length) stmts.push(env.DB.prepare("DELETE FROM subscriptions WHERE failures >= 3"));
  if (stmts.length) await env.DB.batch(stmts);
  return { sent: jobs.length, gone: gone.length, failed: failed.length };
}

// Free Workers may make 50 outgoing requests and use 10 ms of CPU per invocation, so large
// batches are split and each part is sent by a fresh invocation of this Worker (SELF binding).
async function deliver(env, jobs) {
  if (!jobs.length) return;
  if (jobs.length <= PER_INVOCATION || !env.SELF) {
    await deliverHere(env, jobs);
    return;
  }
  const parts = [];
  for (let i = 0; i < jobs.length; i += PER_INVOCATION) parts.push(jobs.slice(i, i + PER_INVOCATION));
  await Promise.all(
    parts.map((part) =>
      env.SELF.fetch("https://self/internal/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Internal-Secret": env.INTERNAL_SECRET },
        body: JSON.stringify(part),
      }).then(
        (res) => res.ok || console.error("hand-off failed: HTTP", res.status),
        (err) => console.error("hand-off failed", err),
      ),
    ),
  );
}

/* ---------- HTTP ---------- */

async function handle(req, env) {
  const url = new URL(req.url);
  const headers = cors(req, env);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method === "GET" && url.pathname === "/") return new Response("tokuhen push: ok\n");
  if (req.method !== "POST") return json({ error: "not found" }, 404, headers);

  // A hand-off of PER_INVOCATION jobs is about 10 KB with real push addresses (about 200
  // characters each), and up to about 100 KB with the longest texts a push may carry, more than
  // the site's requests may be, so it has a limit of its own (after the secret is checked).
  const internal = url.pathname === "/internal/send";
  if (internal && (!env.INTERNAL_SECRET || req.headers.get("X-Internal-Secret") !== env.INTERNAL_SECRET)) return json({ error: "forbidden" }, 403);
  const text = await req.text();
  if (text.length > (internal ? 131072 : 8192)) return json({ error: "too large" }, 413, headers);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "bad json" }, 400, headers);
  }

  if (internal) return json(await deliverHere(env, Array.isArray(body) ? body.slice(0, PER_INVOCATION) : []), 200);

  if (url.pathname === "/subscribe") {
    const sub = validSubscription(body.subscription, env);
    if (!sub) return json({ error: "bad subscription" }, 400, headers);
    const sel = cleanSel(body.sel);
    const lang = cleanLang(body.lang);
    const prefs = cleanPrefs(body.prefs);
    if (!sel) return json({ error: "bad selection" }, 400, headers);
    const exists = await env.DB.prepare("SELECT 1 FROM subscriptions WHERE endpoint = ?").bind(sub.endpoint).first();
    if (!exists) {
      const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM subscriptions").first();
      if (n >= MAX_SUBSCRIPTIONS) return json({ error: "full" }, 503, headers);
    }
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO subscriptions (endpoint, p256dh, auth, sel, lang, prefs, created, updated, failures)
       VALUES (?1, ?2, ?3, ?4, ?5, COALESCE(?7, ''), ?6, ?6, 0)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = ?2, auth = ?3, sel = ?4, lang = ?5, prefs = COALESCE(?7, prefs), updated = ?6, failures = 0`,
    )
      .bind(sub.endpoint, sub.p256dh, sub.auth, sel, lang, now, prefs ?? null)
      .run();
    let welcome = null;
    if (body.welcome) {
      const s = strings(lang);
      welcome = await sendPush(vapid(env), sub, { title: s.welcomeTitle, body: s.welcomeBody, tag: "tt-welcome" }, { ttl: 600 });
    }
    return json({ ok: true, welcome }, 200, headers);
  }

  if (url.pathname === "/unsubscribe") {
    if (typeof body.endpoint !== "string") return json({ error: "bad request" }, 400, headers);
    await env.DB.prepare("DELETE FROM subscriptions WHERE endpoint = ?").bind(body.endpoint).run();
    return json({ ok: true }, 200, headers);
  }

  if (url.pathname === "/test") {
    if (typeof body.endpoint !== "string") return json({ error: "bad request" }, 400, headers);
    const sub = await env.DB.prepare("SELECT endpoint, p256dh, auth, lang FROM subscriptions WHERE endpoint = ?").bind(body.endpoint).first();
    if (!sub) return json({ error: "unknown" }, 404, headers);
    const s = strings(sub.lang);
    const status = await sendPush(vapid(env), sub, { title: s.testTitle, body: s.testBody, tag: "tt-test" }, { ttl: 600 });
    if (status === 404 || status === 410) await env.DB.prepare("DELETE FROM subscriptions WHERE endpoint = ?").bind(sub.endpoint).run();
    return json({ ok: status >= 200 && status < 300, status }, 200, headers);
  }

  return json({ error: "not found" }, 404, headers);
}

/* ---------- Cron ---------- */

async function getState(env) {
  const { results } = await env.DB.prepare("SELECT k, v FROM state").all();
  return Object.fromEntries(results.map((r) => [r.k, r.v]));
}

const setState = (env, k, v) =>
  env.DB.prepare("INSERT INTO state (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = ?2").bind(k, String(v));

// Groups subscriptions by what they see and chose, so each text is written once per group.
function groups(subs) {
  const out = new Map();
  for (const s of subs) {
    const k = `${s.lang}|${s.sel}|${s.prefs || ""}`;
    if (!out.has(k)) out.set(k, { lang: s.lang, sel: parseSel(s.sel), prefs: parsePrefs(s.prefs || ""), subs: [] });
    out.get(k).subs.push(s);
  }
  return [...out.values()];
}

export async function tick(env, nowMs) {
  // The same rounded time for last_tick and for the Japanese minute, so the windows stay contiguous.
  const at = cronMinute(nowMs);
  const nowMinute = at / 60000;
  const { date: today, minute } = jst(at);
  const state = await getState(env);
  const specials = parseSpecials(state.specials);

  const res = await fetch(`${env.DATA_URL}?t=${nowMs}`, { headers: { "Cache-Control": "no-cache" } });
  if (!res.ok) throw new Error(`timetable: HTTP ${res.status}`);
  const text = await res.text();
  const data = JSON.parse(text);
  if (!data || !data.days || !data.subjects) throw new Error("timetable: unexpected shape");
  const hash = await sha256(text);

  const writes = [setState(env, "last_tick", nowMinute)];
  let changes = null; // [oldData, newData] to compare

  // Timetable changes: the new version must look the same on two runs in a row (so a cache
  // that briefly serves an older copy can't cause notices), and at night it waits until 6:00
  // (on a muted date until the next day, or until that date's `changes` time).
  if (!state.notified_hash) {
    writes.push(setState(env, "notified_hash", hash), setState(env, "notified_data", text));
  } else if (hash !== state.notified_hash) {
    const runs = state.pending_hash === hash ? Number(state.pending_runs || 0) + 1 : 1;
    const quiet = minute >= QUIET.from || minute < QUIET.to || holdChanges(specials, today, minute);
    if (runs >= 2 && !quiet) {
      changes = [JSON.parse(state.notified_data), data];
      writes.push(
        setState(env, "notified_hash", hash),
        setState(env, "notified_data", text),
        setState(env, "pending_hash", ""),
        setState(env, "pending_runs", 0),
      );
    } else {
      writes.push(setState(env, "pending_hash", hash), setState(env, "pending_runs", runs));
    }
  } else if (state.pending_hash) {
    writes.push(setState(env, "pending_hash", ""), setState(env, "pending_runs", 0));
  }

  // Reminders due since the last run (made up for if a few runs were missed). Which ones
  // depends on each device's settings; first a cheap check whether anyone could have one.
  const last = Number(state.last_tick || 0);
  const behind = last ? Math.min(nowMinute - last, CATCH_UP) : 1;
  const from = minute - behind;
  const maybeDue = behind > 0 && anyDue(data, today, from, minute, specials);

  // Save progress before sending, so a run that fails halfway never sends twice.
  await env.DB.batch(writes);
  if (!maybeDue && !changes) return { due: 0, changes: false, jobs: 0 };

  const { results: subs } = await env.DB.prepare("SELECT endpoint, p256dh, auth, sel, lang, prefs, once, created FROM subscriptions").all();
  const jobs = [];
  let dueCount = 0;
  for (const g of groups(subs)) {
    const messages = [];
    if (changes && g.prefs.change) {
      const m = changeMessage(changes[0], changes[1], today, minute, g.sel, g.lang);
      if (m) messages.push([m, { ttl: 12 * 3600, urgency: "normal", topic: "change" }]);
    }
    const due = maybeDue ? dueReminders(data, today, from, minute, g.prefs, specials) : [];
    dueCount += due.length;
    for (const r of due) {
      const left = r.start === null ? null : r.start - minute;
      let m, ttl;
      if (r.kind === "eve") {
        m = dayMessage(data, r.date, g.sel, g.lang, g.prefs, true, specials);
        ttl = 10 * 3600; // still of use the next morning
      } else if (r.kind === "day") {
        m = dayMessage(data, today, g.sel, g.lang, g.prefs, false, specials);
        // Until the first lesson starts (a list at a fixed time may come later than that).
        ttl = left > 0 ? left * 60 : 3 * 3600;
      } else {
        m = nextMessage(data, today, r.slot, g.sel, g.lang, left, g.prefs, specials);
        if (m) {
          // Still of use until 10 minutes into the lesson (the device rewrites the title, see nextMessage).
          ttl = Math.max(left * 60, reminderTtl(m, at));
          const { ends, ...rest } = m;
          m = rest;
        }
      }
      if (m) messages.push([m, { ttl, urgency: "high", topic: r.kind }]);
    }
    if (!messages.length) continue;
    const target = onceTarget(messages.map(([, opts]) => opts.topic));
    for (const s of g.subs) {
      // A device's first notification of a period also carries that period's once texts.
      const once = pendingOnce(specials, today, s.once, s.created);
      const own = messages.map(([message, opts], i) => [once.length && i === target ? applyOnce(message, once, g.lang) : message, opts]);
      bundleRun(own, at).forEach(([message, opts], i) => {
        const job = { endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, message: { ...message, url: "./" }, ...opts };
        if (once.length && i === target) job.once = once.map((o) => o.id).join(",");
        jobs.push(job);
      });
    }
  }
  await deliver(env, jobs);
  return { due: dueCount, changes: Boolean(changes), jobs: jobs.length };
}

export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (err) {
      console.error(err);
      return json({ error: "server error" }, 500, cors(req, env));
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      tick(env, event.scheduledTime).then(
        (r) => r.jobs && console.log("tick", JSON.stringify(r)),
        (err) => console.error("tick failed", err),
      ),
    );
  },
};
