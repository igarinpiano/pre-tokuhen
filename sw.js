// Offline support and notifications (beta). App files come from the network when online (so a new version shows up on
// the next load) and from the cache when offline.
// Timetable data is never cached here; the app keeps its own copy and asks before updating.
const CACHE = "tokuhen-v31";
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
  "js/views.js",
  "js/wallpaper.js",
  "js/xp.js",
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
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.includes("/data/")) return;

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      // Opening the app at any address (with settings in the query) uses the cached index.html.
      // Other pages, such as comparison/, are cached under their own address so they never
      // replace it.
      const scope = new URL(self.registration.scope).pathname;
      const isApp = req.mode === "navigate" && (url.pathname === scope || url.pathname === `${scope}index.html`);
      const key = isApp ? "index.html" : req;
      try {
        // "no-cache" revalidates with the server (cheap 304s) instead of trusting the HTTP cache.
        const res = await fetch(req, { cache: "no-cache" });
        if (res.ok) cache.put(key, res.clone());
        return res;
      } catch {
        const cached = await cache.match(key, { ignoreSearch: true });
        return cached || Response.error();
      }
    }),
  );
});

// Notifications from the server in worker/ (see js/notify.js). Every push must show a
// notification: Safari stops delivering to sites that receive pushes silently.
self.addEventListener("push", (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch {
    msg = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(msg.title || "前期特編 時間割", {
      body: msg.body || "",
      tag: msg.tag,
      icon: "icons/icon-192.png",
      data: { url: msg.url || "./" },
    }),
  );
});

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
