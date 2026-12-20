// The push handler of the site's service worker (../../sw.js), run with stand-ins for the
// browser: notifications from one run that the server sent as several pushes, of which some
// may never arrive (Apple keeps only one for an iPhone it can't reach).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { bundleRun } from "../src/timetable.js";

const source = readFileSync(new URL("../../sw.js", import.meta.url), "utf8");

function serviceWorker() {
  const handlers = {};
  const visible = []; // the notifications on screen
  const stores = new Map();
  const caches = {
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return {
        match: async (k) => (m.has(String(k)) ? new Response(m.get(String(k))) : undefined),
        put: async (k, res) => m.set(String(k), await res.text()),
        keys: async () => [...m.keys()],
        delete: async (k) => m.delete(String(k)),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (n) => stores.delete(n),
  };
  const registration = {
    scope: "https://example.test/pre-tokuhen/",
    showNotification: async (title, opts) => {
      const n = { title, ...opts, close: () => visible.splice(visible.indexOf(n), 1) };
      visible.push(n);
    },
    getNotifications: async () => [...visible],
  };
  // Web Locks, as in Safari and Chrome: one holder of a name at a time.
  const queues = new Map();
  const locks = {
    request: (name, fn) => {
      const prev = queues.get(name) || Promise.resolve();
      const next = prev.then(() => fn());
      queues.set(name, next.catch(() => {}));
      return next;
    },
  };
  const self = { addEventListener: (type, fn) => (handlers[type] = fn), registration, location: new URL(registration.scope), navigator: { locks } };
  vm.runInNewContext(source, { self, caches, Response, URL, Date, Math, String, Number, Boolean, Promise, Set, encodeURIComponent, console });
  const push = async (message) => {
    let done;
    handlers.push({ data: { json: () => JSON.parse(JSON.stringify(message)), text: () => JSON.stringify(message) }, waitUntil: (p) => (done = p) });
    await done;
  };
  return { push, visible };
}

const at = Date.now();
const run = bundleRun(
  [
    [{ title: "時間割の変更", body: "1限 化学: 8:40から → 9:10から", tag: "tt-change" }, { ttl: 12 * 3600 }],
    [{ title: "今日 12/21(月)", body: "1限 9:10 化学", tag: "tt-day" }, { ttl: 190 * 60 }],
  ],
  at,
).map(([m]) => ({ ...m, url: "./" }));

test("one push of the two gets through: both notifications show", async () => {
  const sw = serviceWorker();
  await sw.push(run[0]);
  assert.deepEqual(sw.visible.map((n) => n.title), ["時間割の変更", "今日 12/21(月)"]);
});

test("both pushes get through: still one of each on screen", async () => {
  const sw = serviceWorker();
  await sw.push(run[0]);
  await sw.push(run[1]);
  assert.deepEqual(sw.visible.map((n) => n.title).sort(), ["今日 12/21(月)", "時間割の変更"]);
  assert.equal(sw.visible.find((n) => n.title === "今日 12/21(月)").silent, true, "the second push shows its own again quietly");
});

test("both pushes arrive at once: handled one at a time, no duplicates", async () => {
  const sw = serviceWorker();
  await Promise.all([sw.push(run[1]), sw.push(run[0])]);
  assert.equal(sw.visible.length, 2);
});

test("a copy whose time has passed is not shown", async () => {
  const sw = serviceWorker();
  await sw.push({ ...run[0], also: run[0].also.map((m) => ({ ...m, until: Date.now() - 1 })) });
  assert.deepEqual(sw.visible.map((n) => n.title), ["時間割の変更"]);
});

test("a push without an id shows just itself, as before", async () => {
  const sw = serviceWorker();
  await sw.push({ title: "テスト", body: "b", tag: "tt-test" });
  await sw.push({ title: "テスト", body: "b", tag: "tt-test" });
  assert.equal(sw.visible.length, 2);
});
