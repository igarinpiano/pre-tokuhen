// The cron job of src/index.js with a stand-in for D1, the push services and the site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import worker, { tick } from "../src/index.js";
import { b64u, generateVapidKeys } from "../src/push.js";

const timetable = readFileSync(new URL("../../data/timetable.json", import.meta.url), "utf8");
const DATA_URL = "https://example.test/data/timetable.json";

// Just enough of D1 for tick(): the state table and the subscriptions, read back as stored.
function fakeDB(subs, state = {}) {
  const stmt = (sql, args = []) => ({
    sql,
    args,
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: sql.includes("FROM state") ? Object.entries(state).map(([k, v]) => ({ k, v })) : subs }),
    first: async () => null,
    run: async () => ({}),
  });
  return {
    prepare: (sql) => stmt(sql),
    batch: async (stmts) => {
      for (const s of stmts) if (s.sql.startsWith("INSERT INTO state")) state[s.args[0]] = s.args[1];
      return [];
    },
  };
}

// A push endpoint as long as real ones (web.push.apple.com and fcm.googleapis.com give about 200 characters).
const endpoint = (i) => `https://web.push.apple.com/${String(i).padStart(4, "0")}${b64u(randomBytes(130))}`;

test("a cron run with more than 20 devices reaches every one (the hand-off to fresh invocations)", async () => {
  const subs = Array.from({ length: 25 }, (_, i) => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    return { endpoint: endpoint(i), p256dh: b64u(ecdh.getPublicKey()), auth: b64u(randomBytes(16)), sel: "class=3&division=l&soc-bckl=pol", lang: "ja", prefs: "", once: "", created: 0 };
  });
  const keys = await generateVapidKeys();
  const at = Date.parse("2026-11-30T08:30:00+09:00");
  const env = {
    DATA_URL,
    VAPID_PUBLIC_KEY: keys.publicKey,
    VAPID_PRIVATE_KEY: keys.privateKey,
    VAPID_SUBJECT: "https://example.test/",
    INTERNAL_SECRET: "secret",
    DB: fakeDB(subs, { last_tick: String(at / 60000 - 1) }),
  };
  const handOffs = [];
  env.SELF = {
    fetch: async (url, init) => {
      const res = await worker.fetch(new Request(url, init), env);
      handOffs.push(res.status);
      return res;
    },
  };
  const pushed = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith(DATA_URL)) return new Response(timetable);
    pushed.push(String(url));
    return new Response(null, { status: 201 });
  };
  try {
    const r = await tick(env, at - 500);
    assert.equal(r.jobs, 25);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(handOffs, [200, 200]);
  assert.deepEqual(pushed.sort(), subs.map((s) => s.endpoint).sort(), "every device gets the day's list");
});
