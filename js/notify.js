// Notifications (beta, shown with ?beta=1): the bell button, its sheet, and the subscription
// kept by the notification server (worker/). The server sends timetable changes and a
// reminder ten minutes before each lesson (the day's list before the first one).
import { config } from "./config.js";
import { icons } from "./icons.js";
import { lang, t } from "./i18n.js";
import { esc } from "./views.js";

const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function keyBytes(b64u) {
  const s = atob(b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function api(path, body) {
  const res = await fetch(config.pushServer + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

// app: { button, dialog, beta, isStandalone, store, selQuery(), selSummary(), isComplete() }
export function setupNotifications(app) {
  const { button, dialog, store } = app;
  const available = Boolean(config.pushServer && config.pushPublicKey);
  let reg = null; // the service worker registration, once it is active
  let current = null; // this device's subscription, if notifications are on
  let busy = false;
  let message = ""; // a one-off line under the buttons (errors, "sent")

  const register = (sub, welcome = false) => api("/subscribe", { subscription: sub.toJSON(), sel: app.selQuery(), lang, welcome });

  function renderButton() {
    button.hidden = !available || !(app.beta || current);
    button.innerHTML = current ? icons.bellOn(20) : icons.bell(20);
    button.setAttribute("aria-label", current ? t.notifyOnLabel : t.notify);
    button.title = current ? t.notifyOnLabel : t.notify;
  }

  const list = (items) => `<ul class="notify-list">${items.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>`;

  function body() {
    if (isIOS && !app.isStandalone) return `<p>${esc(t.notifyHomeScreen)}</p>`;
    if (!supported()) return `<p>${esc(t.notifyUnsupported)}</p>`;
    if (current) {
      return `<p>${esc(t.notifyOn(app.selSummary()))}</p>
        ${list(t.notifyItems)}
        <div class="sheet-actions">
          <button type="button" class="text-btn" data-act="test">${esc(t.notifyTest)}</button>
          <button type="button" class="text-btn" data-act="off">${esc(t.notifyOff)}</button>
        </div>`;
    }
    if (Notification.permission === "denied") return `<p>${esc(isIOS ? t.notifyDeniedIOS : t.notifyDenied)}</p>`;
    if (!app.isComplete()) return `<p>${esc(t.notifyNeedSel)}</p>`;
    // The cautions are shown once, before notifications are first turned on.
    const intro = !store.get("tt:notify-intro");
    return `<p>${esc(t.notifyWhat)}</p>
      ${list(t.notifyItems)}
      ${intro ? `<h3>${esc(t.notifyRisksTitle)}</h3>${list(t.notifyRisks)}` : ""}
      <div class="sheet-actions">
        <button type="button" class="primary-btn" data-act="on" ${reg ? "" : "disabled"}>${esc(busy ? t.notifyWorking : t.notifyOnBtn)}</button>
        <button type="button" class="text-btn" data-close>${esc(t.cancel)}</button>
      </div>`;
  }

  function render() {
    renderButton();
    if (!dialog.open) return;
    dialog.innerHTML = `
      <div class="sheet-head">
        <h2>${esc(t.notifyTitle)}</h2>
        <button type="button" class="icon-btn" data-close aria-label="${esc(t.close)}">${icons.close()}</button>
      </div>
      <div class="notify-body">${body()}</div>
      ${message ? `<p class="muted" role="status">${esc(message)}</p>` : ""}`;
    if (busy) dialog.querySelectorAll("[data-act]").forEach((b) => (b.disabled = true));
  }

  async function turnOn() {
    busy = true;
    message = "";
    render();
    try {
      // Called straight from the tap (no waiting before it), as Safari requires.
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(config.pushPublicKey) });
      try {
        await register(sub, true);
      } catch (err) {
        await sub.unsubscribe().catch(() => {});
        throw err;
      }
      current = sub;
      store.set("tt:notify-intro", "1");
    } catch {
      if (Notification.permission !== "denied") message = t.notifyError;
    }
    busy = false;
    render();
  }

  async function turnOff() {
    busy = true;
    message = "";
    render();
    const sub = current;
    await api("/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
    current = null;
    busy = false;
    render();
  }

  async function test() {
    busy = true;
    message = "";
    render();
    try {
      let res = await api("/test", { endpoint: current.endpoint }).catch(async (err) => {
        // The server no longer knows this device (it was cleaned up); register it again.
        if (err.status !== 404) throw err;
        await register(current);
        return api("/test", { endpoint: current.endpoint });
      });
      message = res.ok ? t.notifyTestSent : t.notifyTestError;
    } catch {
      message = t.notifyTestError;
    }
    busy = false;
    render();
  }

  dialog.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) return dialog.close();
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (busy || !act) return;
    if (act === "on") turnOn();
    else if (act === "off") turnOff();
    else if (act === "test") test();
  });
  dialog.addEventListener("close", () => (message = ""));
  button.addEventListener("click", () => {
    message = "";
    dialog.showModal();
    render();
  });

  // Find this device's subscription and tell the server again on every start, so it keeps
  // the current settings and address (and re-learns them if it lost them).
  if (available && supported()) {
    navigator.serviceWorker.ready.then(async (r) => {
      reg = r;
      current = await r.pushManager.getSubscription().catch(() => null);
      if (current && app.isComplete()) register(current).catch(() => {});
      render();
    });
  }
  renderButton();

  let timer = 0;
  return {
    // The class, division or electives changed.
    selChanged() {
      if (!current || !app.isComplete()) return;
      clearTimeout(timer);
      timer = setTimeout(() => register(current).catch(() => {}), 800);
    },
  };
}
