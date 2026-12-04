// Notifications (beta, shown with ?beta=1): the bell button, its sheet, and the subscription
// kept by the notification server (worker/). The server sends timetable changes, the day's
// list, a reminder before each lesson and, if wanted, the next day's list the evening before.
// Each device chooses which of these it gets and when (the settings below); they are kept on
// this device and sent with the subscription.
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

/* ---------- Settings ---------- */

// The choices; worker/src/timetable.js accepts exactly these (CHOICES) and has the same defaults.
const CHOICES = {
  day: ["b10", "b15", "b30", "b60", "t0600", "t0630", "t0700", "t0730", "t0800", "0"],
  next: ["5", "10", "15", "20", "0"],
  eve: ["0", "1900", "2000", "2100", "2200"],
};
const DEFAULTS = { chg: "1", day: "b10", next: "10", eve: "0", room: "1", time: "1" };
const PREFS_KEY = "tt:notify-prefs";
const clock = (v) => `${Number(v.slice(0, 2))}:${v.slice(2)}`;

function loadPrefs(store) {
  const p = new URLSearchParams(store.get(PREFS_KEY) || "");
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    const v = p.get(k);
    if (v !== null && (CHOICES[k] ? CHOICES[k].includes(v) : v === "0" || v === "1")) out[k] = v;
  }
  return out;
}

// Only what differs from the defaults, as the server stores it.
const prefsQuery = (prefs) =>
  new URLSearchParams(Object.entries(prefs).filter(([k, v]) => v !== DEFAULTS[k])).toString();

function optionLabel(key, v) {
  if (v === "0") return t.notifyPrefOff;
  if (key === "day") return v[0] === "b" ? t.notifyDayLead(Number(v.slice(1))) : t.notifyDayAt(clock(v.slice(1)));
  if (key === "next") return t.notifyNextLead(Number(v));
  return t.notifyEveAt(clock(v));
}

function prefsForm(prefs) {
  const select = (key, label) => `
    <label class="notify-pref">
      <span>${esc(label)}</span>
      <select data-pref="${key}">${CHOICES[key]
        .map((v) => `<option value="${v}"${v === prefs[key] ? " selected" : ""}>${esc(optionLabel(key, v))}</option>`)
        .join("")}</select>
    </label>`;
  const check = (key, label, hint = "") => `
    <label class="notify-pref">
      <span>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ""}</span>
      <input type="checkbox" data-pref="${key}"${prefs[key] === "1" ? " checked" : ""}>
    </label>`;
  return `<h3>${esc(t.notifyPrefsTitle)}</h3>
    <div class="notify-prefs">
      ${check("chg", t.notifyChange, t.notifyChangeHint)}
      ${select("day", t.notifyDay)}
      ${select("next", t.notifyNext)}
      ${select("eve", t.notifyEve)}
      ${check("room", t.notifyRoom)}
      ${check("time", t.notifyTime)}
    </div>
    <p class="muted notify-prefs-status" role="status">${allOff(prefs) ? esc(t.notifyAllOff) : ""}</p>`;
}

const allOff = (p) => p.chg === "0" && p.day === "0" && p.next === "0" && p.eve === "0";

// app: { button, dialog, beta, isStandalone, store, selQuery(), selSummary(), isComplete() }
export function setupNotifications(app) {
  const { button, dialog, store } = app;
  const available = Boolean(config.pushServer && config.pushPublicKey);
  let reg = null; // the service worker registration, once it is active
  let current = null; // this device's subscription, if notifications are on
  let busy = false;
  let message = ""; // a one-off line under the buttons (errors, "sent")
  let prefs = loadPrefs(store);

  const register = (sub, welcome = false) =>
    api("/subscribe", { subscription: sub.toJSON(), sel: app.selQuery(), lang, prefs: prefsQuery(prefs), welcome });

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
        ${prefsForm(prefs)}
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
      ${prefsForm(prefs)}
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
  // A setting changed: kept here at once, and sent to the server (if notifications are on)
  // once the changes stop for a moment. Only the status line is redrawn, so a picker that is
  // open (iOS) isn't rebuilt under the finger.
  let saveTimer = 0;
  dialog.addEventListener("change", (e) => {
    const el = e.target.closest("[data-pref]");
    if (!el) return;
    prefs = { ...prefs, [el.dataset.pref]: el.type === "checkbox" ? (el.checked ? "1" : "0") : el.value };
    store.set(PREFS_KEY, prefsQuery(prefs));
    const status = dialog.querySelector(".notify-prefs-status");
    const show = (text) => status && (status.textContent = allOff(prefs) ? t.notifyAllOff : text);
    show("");
    if (!current) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const sub = current;
      try {
        await register(sub);
        if (current === sub) show(t.notifySaved);
      } catch {
        if (current === sub) show(t.notifySaveError);
      }
    }, 600);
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
