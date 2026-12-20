// Offline support and notifications (beta).
//
// The app's own files (SHELL) come straight from the cache, so a page opens without waiting for
// the network. Once a page has drawn its timetable and loaded the modules it loads later, it
// sends "check-update": then every file is checked with the server (cheap 304s when nothing
// changed), new versions go into the cache for the next load, and open pages are told so they
// can offer to reload. Checking only after the page is ready means one page never mixes files
// from two versions. Raising CACHE is no longer needed to ship a change, only to change SHELL.
//
// Other pages under the scope, such as comparison/, come from the network when online and from
// the cache when offline. Timetable data is never cached here; the app keeps its own copy and
// asks before updating.
const CACHE = "tokuhen-v37";
const SHOWN = "tokuhen-shown"; // ids of notifications already shown (see the push handler)
const SHELL = [
  "./",
  "index.html",
  "css/style.css",
  "css/xp.css",
  "js/app.js",
  "js/calendar.js",
  "js/config.js",
  "js/format.js",
  "js/glass.js",
  "js/i18n.js",
  "js/icons.js",
  "js/model.js",
  "js/notify.js",
  "js/scrubber.js",
  "js/slide.js",
  "js/status.js",
  "js/views.js",
  "js/wallpaper.js",
  "js/webmcp.js",
  "js/xp.js",
  "js/vendor/numeric-text-animation.js",
  "icons/icon.svg",
  "manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== SHOWN).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const scopePath = () => new URL(self.registration.scope).pathname;
const shellPaths = () => new Set(SHELL.map((p) => new URL(p, self.registration.scope).pathname));

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.includes("/data/")) return;

  // Opening the app at any address (with settings in the query) uses the cached index.html.
  const scope = scopePath();
  const isApp = req.mode === "navigate" && (url.pathname === scope || url.pathname === `${scope}index.html`);
  const isShell = isApp || (req.mode !== "navigate" && shellPaths().has(url.pathname));

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      if (isShell) {
        const key = isApp ? "index.html" : url.pathname;
        const cached = await cache.match(key, { ignoreSearch: true });
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok) cache.put(key, res.clone());
        return res;
      }
      // Other pages, such as comparison/, are cached under their own address so they never
      // replace the app's index.html.
      try {
        // "no-cache" revalidates with the server (cheap 304s) instead of trusting the HTTP cache.
        const res = await fetch(req, { cache: "no-cache" });
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch {
        const cached = await cache.match(req, { ignoreSearch: true });
        return cached || Response.error();
      }
    }),
  );
});

// Check every app file with the server; keep new versions for the next load and tell open pages.
// Pages ask on every load and when they come back to the screen after a while (js/app.js).
// Asks that come while a check is running (several tabs opened at once) share it; any later ask
// checks again, so an app closed and opened again right away still looks.
let running = null;
function checkForUpdate() {
  running ||= checkFiles().finally(() => (running = null));
  return running;
}

async function checkFiles() {
  const cache = await caches.open(CACHE);
  const same = (a, b) => {
    if (a.byteLength !== b.byteLength) return false;
    const x = new Uint8Array(a);
    const y = new Uint8Array(b);
    return x.every((v, i) => v === y[i]);
  };
  const paths = [...shellPaths()].filter((p) => p !== scopePath());
  const changed = await Promise.all(
    paths.map(async (path) => {
      const key = path === `${scopePath()}index.html` ? "index.html" : path;
      try {
        const res = await fetch(path, { cache: "no-cache" });
        if (!res.ok) return false;
        const old = await cache.match(key);
        const body = await res.clone().arrayBuffer();
        if (old && same(body, await old.arrayBuffer())) return false;
        await cache.put(key, res);
        return Boolean(old);
      } catch {
        return false; // offline: keep what is cached
      }
    }),
  );
  if (!changed.some(Boolean)) return;
  for (const client of await self.clients.matchAll({ type: "window" })) client.postMessage("app-updated");
}

self.addEventListener("message", (event) => {
  if (event.data === "check-update") event.waitUntil(checkForUpdate());
});

// Notifications from the server in worker/ (see js/notify.js). Every push must show a
// notification: Safari stops delivering to sites that receive pushes silently.
// Each kind has its own tag (tt-day, tt-eve, tt-next, ...), so a new one replaces the last one
// of its kind. renotify makes that replacement sound and pop up again: without it, Chrome on
// Android swaps the text silently, and a day's list left in the tray since yesterday made
// today's look as if it never came. renotify needs a tag (it throws without one).
self.addEventListener("push", (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch {
    msg = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(msg.id ? showRun(msg) : show(msg));
});

function show(msg, extra = {}) {
  // A reminder before a lesson carries its start time, and the title is written now: a push
  // that the phone got late says how many minutes are really left, or that the lesson started.
  let title = msg.title;
  if (msg.starts && msg.soon && msg.started) {
    const left = Math.round((msg.starts - Date.now()) / 60000);
    title = left > 0 ? msg.soon.replace("{n}", left) : msg.started;
  }
  return self.registration.showNotification(title || "前期特編 時間割", {
    body: msg.body || "",
    tag: msg.tag,
    renotify: Boolean(msg.tag),
    icon: "icons/icon-192.png",
    data: { url: msg.url || "./", id: msg.id },
    ...extra,
  });
}

// When the server has more than one notification for this device at once, it sends each as its
// own push, and each push carries copies of the others (`also`, see bundleRun in
// worker/src/timetable.js): Apple keeps only one of them for an iPhone it can't reach right then.
// Every one not shown yet is shown here, each as its own notification, so one push that gets
// through brings all of them. The ids shown are kept for two days. A push whose notifications
// were all shown already (brought by an earlier push) shows its own again in place of the
// earlier copy, quietly: every push must show a notification. Pushes are handled one at a time
// (Web Locks), as iOS may run two of them at once.
async function showRun(msg) {
  const run = async () => {
    const cache = await caches.open(SHOWN);
    const key = (id) => `shown/${encodeURIComponent(id)}`;
    const { also = [], ...own } = msg;
    let shown = 0;
    for (const m of [own, ...also]) {
      if (!m.id || (m !== own && m.until && Date.now() > m.until)) continue;
      if (await cache.match(key(m.id))) continue;
      await cache.put(key(m.id), new Response(String(Date.now())));
      await show({ ...m, url: own.url });
      shown++;
    }
    if (!shown) {
      const earlier = await self.registration.getNotifications().catch(() => []);
      for (const n of earlier) if (n.data && n.data.id === own.id) n.close();
      await show(own, { silent: true, renotify: false });
    }
    // Forget ids older than two days.
    const old = Date.now() - 2 * 24 * 3600 * 1000;
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      if (res && Number(await res.text()) < old) await cache.delete(req);
    }
  };
  const locks = self.navigator && self.navigator.locks;
  try {
    await (locks ? locks.request("tokuhen-push", run) : run());
  } catch {
    // Storage or locks failed: still show this push's own notification.
    const { also, ...own } = msg;
    await show(own);
  }
}

// Tapping a notification brings the app forward, or opens it.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "./", self.registration.scope).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of open) {
        if ("focus" in c) return c.focus();
      }
      return self.clients.openWindow(url);
    })(),
  );
});
