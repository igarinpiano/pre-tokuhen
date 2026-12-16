// End-to-end check of the Worker on this machine: runs `wrangler dev` against a fake push
// service and a local copy of the timetable, then plays through a school morning.
//   node test/local.mjs
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createECDH, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { b64u, fromB64u, generateVapidKeys } from "../src/push.js";

const WORKER = "http://127.0.0.1:8787";
const PUSH = "http://127.0.0.1:9999";
const DATA = "http://127.0.0.1:8001";
// The special days below need an event day: 1/5 stands in for one here, as it was before the
// real file got the K-pack timetable.
const fileData = JSON.parse(readFileSync(new URL("../../data/timetable.json", import.meta.url), "utf8"));
fileData.days["2027-01-05"] = { event: "kpack" };
const original = JSON.stringify(fileData);
let served = original;

/* Fake push service: decrypts every message with the matching "browser" keys. */
const devices = new Map();
const inbox = [];
const goneIds = new Set();
createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const id = req.url.split("/").pop();
    const dev = devices.get(id);
    const buf = Buffer.concat(chunks);
    assert.equal(req.headers["content-encoding"], "aes128gcm");
    assert.match(req.headers.authorization, /^vapid t=.+, k=/);
    const salt = buf.subarray(0, 16);
    const asPublic = buf.subarray(21, 86);
    const sealed = buf.subarray(86);
    const ikm = hkdfSync("sha256", dev.ecdh.computeSecret(asPublic), fromB64u(dev.auth), Buffer.concat([Buffer.from("WebPush: info\0"), dev.ecdh.getPublicKey(), asPublic]), 32);
    const cek = Buffer.from(hkdfSync("sha256", Buffer.from(ikm), salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", Buffer.from(ikm), salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const d = createDecipheriv("aes-128-gcm", cek, nonce);
    d.setAuthTag(sealed.subarray(-16));
    const plain = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
    inbox.push({ id, ttl: Number(req.headers.ttl), topic: req.headers.topic, ...JSON.parse(plain.subarray(0, -1).toString()) });
    res.writeHead(goneIds.has(id) ? 410 : 201).end();
  });
}).listen(9999);

createServer((req, res) => res.writeHead(200, { "Content-Type": "application/json" }).end(served)).listen(8001);

/* wrangler dev with a fresh local database */
const { publicKey, privateKey } = await generateVapidKeys();
const persist = mkdtempSync(join(tmpdir(), "tokuhen-push-"));
writeFileSync(
  new URL("../.dev.vars", import.meta.url),
  [`VAPID_PUBLIC_KEY=${publicKey}`, `VAPID_PRIVATE_KEY=${privateKey}`, `INTERNAL_SECRET=local-test`, `TEST_PUSH_ORIGIN=${PUSH}`, `DATA_URL=${DATA}/timetable.json`].join("\n"),
);
const run = (args) =>
  new Promise((ok, fail) => {
    const p = spawn("npx", ["wrangler", ...args], { cwd: new URL("..", import.meta.url), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("exit", (code) => (code ? fail(new Error(out)) : ok(out)));
  });
await run(["d1", "execute", "tokuhen-push", "--local", "--persist-to", persist, "--file", "schema.sql"]);
const dev = spawn("npx", ["wrangler", "dev", "--port", "8787", "--ip", "127.0.0.1", "--persist-to", persist, "--test-scheduled"], {
  cwd: new URL("..", import.meta.url),
  stdio: ["ignore", "pipe", "pipe"],
  detached: true, // its own process group, so workerd stops with it
});
let devLog = "";
dev.stdout.on("data", (d) => (devLog += d));
dev.stderr.on("data", (d) => (devLog += d));
const cleanup = () => {
  try {
    process.kill(-dev.pid);
  } catch {}
  rmSync(persist, { recursive: true, force: true });
  rmSync(new URL("../.dev.vars", import.meta.url), { force: true });
};
for (let i = 0; ; i++) {
  try {
    if ((await fetch(WORKER)).ok) break;
  } catch {}
  if (i > 60) {
    cleanup();
    throw new Error(`wrangler dev did not start:\n${devLog}`);
  }
  await new Promise((r) => setTimeout(r, 500));
}

const post = (path, body, headers = {}) =>
  fetch(WORKER + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8000", ...headers }, body: JSON.stringify(body) });
const settle = () => new Promise((r) => setTimeout(r, 1500));
const cron = async (iso) => {
  inbox.length = 0;
  const res = await fetch(`${WORKER}/cdn-cgi/handler/scheduled?cron=*+*+*+*+*&time=${Date.parse(iso)}`);
  assert.equal(res.status, 200, await res.text());
  await settle();
  return [...inbox];
};
const count = (msgs, pred) => msgs.filter(pred).length;

try {
  // 24 students in class 3 / division L, one in class 1 / division A who reads English.
  // Two of class 3 chose their own settings: 23 wants the list at 7:00, reminders 5 minutes
  // before, no rooms and no change notices; 22 also wants the next day's list at 20:00.
  const PREFS = { 23: "day=t0700&next=5&chg=0&room=0", 22: "eve=2000" };
  for (let i = 0; i < 25; i++) {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const dev = { ecdh, auth: b64u(randomBytes(16)) };
    devices.set(String(i), dev);
    const res = await post("/subscribe", {
      subscription: { endpoint: `${PUSH}/push/${i}`, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: dev.auth } },
      sel: i === 24 ? "class=1&division=a&soc-abn=geo&sci-ab=bio-b" : "class=3&division=l&soc-bckl=pol&lang=ja",
      lang: i === 24 ? "en" : "ja",
      prefs: PREFS[i] ?? "",
      welcome: i === 0,
    });
    assert.equal(res.status, 200);
    if (i === 0) assert.equal(res.headers.get("access-control-allow-origin"), "http://localhost:8000");
  }
  await settle();
  assert.equal(inbox.length, 1, "welcome");
  assert.equal(inbox[0].title, "通知がオンになりました");

  // Rejected: a push service that isn't one, and a missing division.
  assert.equal((await post("/subscribe", { subscription: { endpoint: "https://evil.example/x", keys: { p256dh: "A".repeat(87), auth: "A".repeat(22) } }, sel: "class=3&division=l" })).status, 400);
  assert.equal((await post("/subscribe", { subscription: { endpoint: `${PUSH}/push/0`, keys: { p256dh: b64u(devices.get("0").ecdh.getPublicKey()), auth: devices.get("0").auth } }, sel: "class=3" })).status, 400);
  assert.equal((await post("/internal/send", [])).status, 403);

  // 7:00 on Mon 30 Nov: the day's list for 23 only.
  let got = await cron("2026-11-29T22:00:00Z");
  assert.deepEqual(got.map((m) => m.id), ["23"]);
  assert.equal(got[0].title, "今日の時間割 11/30（月）");
  assert.equal(got[0].body.split("\n")[0], "1時間目 8:40 化学");
  assert.equal(got[0].ttl, 100 * 60, "until period 1");

  // A page from before the settings existed sends none: the device keeps its own.
  const d23 = devices.get("23");
  assert.equal((await post("/subscribe", { subscription: { endpoint: `${PUSH}/push/23`, keys: { p256dh: b64u(d23.ecdh.getPublicKey()), auth: d23.auth } }, sel: "class=3&division=l&soc-bckl=pol", lang: "ja" })).status, 200);

  // 8:30: the day's list for everyone else (24 > 20, so handed to two invocations).
  got = await cron("2026-11-29T23:30:00Z");
  assert.equal(got.length, 24, devLog.slice(-2000));
  assert.ok(!got.some((m) => m.id === "23"));
  assert.equal(count(got, (m) => m.title === "今日の時間割 11/30（月）"), 23);
  const en = got.find((m) => m.id === "24");
  assert.equal(en.title, "Today: Mon, Nov 30");
  assert.match(en.body, /^P1 8:40 Basic Biology\nP2–3 9:45 Japanese Room 231/);
  assert.ok(got.every((m) => m.ttl === 600 && m.topic === "day"));
  console.log("8:30 ja:", JSON.stringify(got.find((m) => m.id === "0").body));
  console.log("8:30 en:", JSON.stringify(en.body));

  assert.equal((await cron("2026-11-29T23:31:00Z")).length, 0, "nothing at 8:31");

  // A change for class 3 appears: the first run only notes it, the second sends.
  const changed = JSON.parse(original);
  changed.days["2026-12-02"].slots[0].cells["3"] = "ja";
  served = JSON.stringify(changed);
  assert.equal((await cron("2026-11-29T23:32:00Z")).length, 0, "change waits a run");
  got = await cron("2026-11-29T23:33:00Z");
  assert.equal(got.length, 23, "class 3 only, and not 23, who turned change notices off");
  assert.equal(got[0].body, "12/2（水） 1–2時間目: 数学② → 国語");
  assert.equal((await cron("2026-11-29T23:34:00Z")).length, 0, "sent once");

  // 8:35: 23's reminder five minutes before period 1, without the room.
  got = await cron("2026-11-29T23:35:00Z");
  assert.deepEqual(got.map((m) => [m.id, m.title, m.body]), [["23", "あと5分：化学", "1時間目 · 8:40〜9:35"]]);

  // The runs from 8:36 to 9:34 were missed; the 9:35 run still sends the 9:45 lesson.
  goneIds.add("5"); // this device was removed: the push service answers 410
  got = await cron("2026-11-30T00:35:00Z");
  assert.equal(got.length, 24, "all but 23, whose comes at 9:40");
  assert.equal(got.find((m) => m.id === "0").title, "あと10分：英語");
  assert.equal(got.find((m) => m.id === "0").body, "2–3時間目 · 9:45〜11:45 · 234教室");
  console.log("9:35:", JSON.stringify(got.find((m) => m.id === "0")));

  // Test button, removal after 410, and turning notifications off.
  inbox.length = 0;
  assert.deepEqual(await (await post("/test", { endpoint: `${PUSH}/push/0` })).json(), { ok: true, status: 201 });
  await settle();
  assert.equal(inbox[0].title, "テスト通知");
  assert.equal((await post("/test", { endpoint: `${PUSH}/push/5` })).status, 404, "410 removed it");
  await post("/unsubscribe", { endpoint: `${PUSH}/push/1` });
  assert.equal((await post("/test", { endpoint: `${PUSH}/push/1` })).status, 404);

  got = await cron("2026-11-30T03:30:00Z"); // 12:30, ten minutes before period 4
  assert.equal(got.find((m) => m.id === "24").title, "In 10 min: Geography");
  assert.ok(!got.some((m) => m.id === "5" || m.id === "1"));
  console.log("12:30:", got.length, "messages");

  // 20:00: tomorrow's list for 22.
  got = await cron("2026-11-30T11:00:00Z");
  assert.deepEqual(got.map((m) => [m.id, m.title, m.topic]), [["22", "明日の時間割 12/1（火）", "eve"]]);
  console.log("20:00:", JSON.stringify(got[0].body));

  // 22 changes its mind: no more evening list.
  const d22 = devices.get("22");
  await post("/subscribe", { subscription: { endpoint: `${PUSH}/push/22`, keys: { p256dh: b64u(d22.ecdh.getPublicKey()), auth: d22.auth } }, sel: "class=3&division=l&soc-bckl=pol", lang: "ja", prefs: "eve=0" });
  assert.equal((await cron("2026-12-01T11:00:00Z")).length, 0);

  // Special days, kept in the database (made-up texts): the event day 1/5 gets notices from
  // 8:40, a greeting goes once with each device's first notification of the year, and changes
  // found during 1/16–17 wait until 19:00 on 1/17.
  const specials = {
    days: { "2027-01-05": { start: "08:40" }, "2027-01-16": { mute: true }, "2027-01-17": { mute: true, changes: "19:00" } },
    once: [{ id: "hello", from: "2027-01-01", until: "2027-01-08", ja: { title: "あいさつ", before: "本文" }, en: { title: "Hello" } }],
  };
  const sql = `INSERT INTO state (k, v) VALUES ('specials', '${JSON.stringify(specials).replace(/'/g, "''")}') ON CONFLICT(k) DO UPDATE SET v = excluded.v`;
  await run(["d1", "execute", "tokuhen-push", "--local", "--persist-to", persist, "--command", sql]);
  // 25 is turned on in the new year (its time of creation set to 1/2 in the database).
  {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const d25 = { ecdh, auth: b64u(randomBytes(16)) };
    devices.set("25", d25);
    await post("/subscribe", { subscription: { endpoint: `${PUSH}/push/25`, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: d25.auth } }, sel: "class=3&division=l&soc-bckl=pol", lang: "ja" });
    await run(["d1", "execute", "tokuhen-push", "--local", "--persist-to", persist, "--command", `UPDATE subscriptions SET created = ${Date.parse("2027-01-02T12:00:00+09:00")} WHERE endpoint = '${PUSH}/push/25'`]);
  }
  const d2 = devices.get("2"); // 2 wants the next day's list at 20:00
  await post("/subscribe", { subscription: { endpoint: `${PUSH}/push/2`, keys: { p256dh: b64u(d2.ecdh.getPublicKey()), auth: d2.auth } }, sel: "class=3&division=l&soc-bckl=pol", lang: "ja", prefs: "eve=2000" });

  got = await cron("2027-01-04T11:00:00Z"); // 20:00 on 1/4: 2's first notification of the year
  assert.deepEqual(got.map((m) => [m.id, m.title, m.topic]), [["2", "あいさつ", "eve"]]);
  assert.match(got[0].body, /^本文\n明日の予定 1\/5（火）\n河合塾 Kパック模試 8:40〜\n8:40から始めます。/);
  got = await cron("2027-01-04T22:00:00Z"); // 7:00 on 1/5: 23's list
  assert.deepEqual(got.map((m) => [m.id, m.title]), [["23", "あいさつ"]]);
  got = await cron("2027-01-04T23:30:00Z"); // 8:30: everyone else's list, 2's without the greeting
  assert.equal(got.length, 23, "all but 23 and the two removed, and 25");
  assert.equal(got.find((m) => m.id === "2").title, "今日の予定 1/5（火）");
  assert.equal(count(got, (m) => m.title === "あいさつ"), 20);
  assert.equal(got.find((m) => m.id === "0").body.split("\n").slice(0, 3).join("|"), "本文|今日の予定 1/5（火）|河合塾 Kパック模試 8:40〜");
  assert.equal(got.find((m) => m.id === "24").title, "Hello");
  assert.match(got.find((m) => m.id === "24").body, /^Today: Tue, Jan 5\nKawaijuku K-pack mock exam from 8:40\n/);
  // A device turned on in the new year gets no greeting.
  assert.equal(got.find((m) => m.id === "25")?.title, "今日の予定 1/5（火）");
  assert.ok(got.every((m) => m.ttl === 600 && m.topic === "day"));
  got = await cron("2027-01-04T23:35:00Z"); // 8:35: 23's reminder, without the greeting
  assert.deepEqual(got.map((m) => [m.id, m.title, m.body]), [["23", "あと5分：河合塾 Kパック模試", "8:40〜"]]);

  // A change found on the muted 1/16 waits until 19:00 on 1/17.
  const later = JSON.parse(served);
  later.days["2027-01-19"] = later.days["2026-11-30"]; // a day after the Common Test gets lessons
  served = JSON.stringify(later);
  assert.equal((await cron("2027-01-16T01:00:00Z")).length, 0);
  assert.equal((await cron("2027-01-16T01:01:00Z")).length, 0, "muted");
  assert.equal((await cron("2027-01-16T21:00:00Z")).length, 0, "6:00 on 1/17");
  assert.equal((await cron("2027-01-17T09:59:00Z")).length, 0, "18:59 on 1/17");
  got = await cron("2027-01-17T10:00:00Z"); // 19:00 on 1/17
  assert.equal(got.length, 23, "everyone but 23 (no change notices), 1 and 5");
  assert.ok(got.every((m) => m.topic === "change"));
  assert.equal(got.find((m) => m.id === "0").body, "1/19（火）: 時間割が追加されました");

  console.log("local end-to-end: all good");
} catch (err) {
  console.error(err);
  console.error("--- wrangler dev log (tail) ---\n" + devLog.slice(-3000));
  process.exitCode = 1;
} finally {
  cleanup();
  process.exit(process.exitCode || 0);
}
