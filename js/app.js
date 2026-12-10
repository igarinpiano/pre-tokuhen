import { forcedLang, lang, t } from "./i18n.js";
import { config } from "./config.js";
import { icons } from "./icons.js";
import { Model } from "./model.js";
import { addDays, mondayOf, detectedCalendar, detectedWeekStart, formatLong, formatMedium, formatUpdated, getCalendar, getWeekStart, setCalendar, setWeekStart, todayISO, WEEKDAY_KEYS } from "./format.js";
import { createScrubber } from "./scrubber.js";
import { createStatus } from "./status.js";
import { createCalendar } from "./calendar.js";
import { esc, renderDay, renderTimeline, renderWeek, weekRange } from "./views.js";

// Only what the first view needs is imported above. The rest loads when it is used, or once the
// timetable is on screen (see afterFirstView): like a camera app that shows the viewfinder and
// the shutter button first.
const xpActive = document.documentElement.classList.contains("xp"); // set by index.html
const later = {
  wallpaper: () => import("./wallpaper.js"),
  notify: () => import("./notify.js"),
  webmcp: () => import("./webmcp.js"),
  xp: () => import("./xp.js"),
};

const $ = (id) => document.getElementById(id);
const DATA_URL = "data/timetable.json";
const store = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage unavailable */
    }
  },
};

const isApple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
// ?vimium=1: the timeline scrolls the page sideways so Vimium's h/l keys can move it.
const vimiumMode = ["1", "true", "on"].includes((new URLSearchParams(location.search).get("vimium") || "").toLowerCase());
const isStandalone =
  window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
// ?beta=1: features still being tried out (notifications). Kept in the address like vimium; a
// Home Screen app that lost its address takes it from the saved one, as it does the settings.
const betaMode = ["1", "true", "on"].includes(
  (
    new URLSearchParams(
      isStandalone && !/[?&](class|division)=/.test(location.search) ? store.get("tt:query") || "" : location.search,
    ).get("beta") || ""
  ).toLowerCase(),
);

let model = null;
let notifications = null;
let scrubber = null;
let status = null;
let calendar = null;
let timeline = null;
const state = {
  sel: { class: null, division: null, electives: {} },
  view: null,
  date: null,
  settingsOpen: null, // phones: whether the pickers are shown under the settings button
};

/* ---------- Data loading and update notice ---------- */

function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

async function fetchData() {
  // On a first visit index.html has already started this request; use it once.
  const early = window.ttPrefetch;
  window.ttPrefetch = null;
  const res = await (early || Promise.reject()).catch(() => fetch(`${DATA_URL}?t=${Date.now()}`, { cache: "no-store" }));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  JSON.parse(text); // reject broken files before storing them
  return text;
}

let bannerTimer = 0;
function showBanner(message, actionLabel, action, { hideAfter = 0 } = {}) {
  clearTimeout(bannerTimer);
  const b = $("update-banner");
  b.innerHTML = `<span>${esc(message)}</span>${
    actionLabel ? `<button type="button" class="banner-btn">${icons.refresh(16)}${esc(actionLabel)}</button>` : ""
  }<button type="button" class="icon-btn banner-close" aria-label="${esc(t.dismiss)}">${icons.close(16)}</button>`;
  b.hidden = false;
  b.querySelector(".banner-btn")?.addEventListener("click", () => {
    b.hidden = true;
    action();
  });
  b.querySelector(".banner-close").addEventListener("click", () => (b.hidden = true));
  if (hideAfter) bannerTimer = setTimeout(() => (b.hidden = true), hideAfter);
}

let lastCheck = 0;
async function checkForUpdate() {
  lastCheck = Date.now();
  try {
    const text = await fetchData();
    if (hash(text) === store.get("tt:hash")) return;
    showBanner(t.updateReady, t.updateApply, () => applyData(text, true));
  } catch {
    /* stay quiet; we will try again later */
  }
}

// Asks the service worker to check the app's own files for a new version (sw.js); it offers the
// Update button when it finds one. First once this page has loaded everything it loads later
// (afterFirstView), so the page never mixes files from two versions; after that, again whenever
// the page comes back to the screen a minute or more after the last check.
let lastAppCheck = 0;
function checkAppFiles() {
  lastAppCheck = Date.now();
  navigator.serviceWorker?.controller?.postMessage("check-update");
}

function applyData(text, keepPosition = false) {
  store.set("tt:data", text);
  store.set("tt:hash", hash(text));
  model = new Model(JSON.parse(text));
  // Updated data may cover fewer days; keep the date inside the term.
  if (!keepPosition || !state.date || state.date < model.first || state.date > model.last) state.date = defaultDate();
  build();
}

async function boot() {
  $("logo").innerHTML = icons.logo(28);
  $("app-title").textContent = t.appTitle;
  $("title-full").textContent = t.appTitle;
  $("title-short").textContent = t.appTitleShort;
  // Size changes of the header, the date button or the title text (zoom, text size, web font).
  const ro = new ResizeObserver(scheduleFit);
  for (const el of [document.querySelector(".masthead-row"), document.querySelector(".masthead-actions"), $("title-full")]) ro.observe(el);
  window.addEventListener("resize", scheduleFit);
  phoneLayout.addEventListener?.("change", scheduleFit);
  document.fonts?.ready.then(scheduleFit);
  document.title = t.appTitle;
  readSelection();

  const cached = store.get("tt:data");
  if (cached) {
    applyData(cached);
    checkForUpdate();
  } else {
    try {
      applyData(await fetchData());
    } catch {
      $("view").innerHTML = `<div class="empty-state"><p>${esc(t.loadError)}</p></div>`;
      document.documentElement.classList.add("drawn");
      return;
    }
  }
  // The footer waits for the first view (css/style.css), so it doesn't jump down when it appears.
  document.documentElement.classList.add("drawn");
  // A Home Screen app opened again after a while starts on today's date, like opening it
  // afresh, rather than on whatever date it was left on.
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      return;
    }
    if (document.visibilityState !== "visible") return;
    if (Date.now() - lastCheck > 5 * 60 * 1000) checkForUpdate();
    if (lastAppCheck && Date.now() - lastAppCheck > 60 * 1000) checkAppFiles();
    if (isStandalone && hiddenAt && Date.now() - hiddenAt > 10 * 60 * 1000 && model && state.date !== defaultDate()) {
      noteToday();
      setDate(defaultDate());
    }
    hiddenAt = 0;
    tick();
  });
  startClock();
  if (!navigator.onLine && cached) showBanner(t.offline);
  afterFirstView();
}

// Once the timetable is on screen and the browser is idle: the bell button (it shows only with
// ?beta=1 or when notifications are on, but has to check the subscription either way), then the
// modules that load on demand, so they are ready (and cached for offline use) before they are
// needed. Last, the service worker may check the app's files for a new version: only now, so
// this page never mixes files from two versions.
function afterFirstView() {
  const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 300));
  idle(async () => {
    try {
      const { setupNotifications } = await later.notify();
      notifications = setupNotifications({
        button: $("notify-btn"),
        dialog: $("notify-dialog"),
        beta: betaMode,
        isStandalone,
        store,
        selQuery,
        selSummary,
        isComplete,
      });
    } catch {
      /* offline before this was ever cached; the bell stays hidden */
    }
    await later.wallpaper().catch(() => {});
    if (betaMode) await setupAgentTools();
    checkAppFiles();
  });
}

/* ---------- For AI agents (beta) ---------- */

// With ?beta=1: WebMCP tools (js/webmcp.js) that let an AI agent in the browser read the
// timetable and move the page, and a link to the ARD manifest (ard.json) that lists the data
// for agents and registries. Everyone else gets neither while these drafts settle.
if (betaMode) {
  const ard = document.createElement("link");
  ard.rel = "ard";
  ard.href = "ard.json";
  document.head.append(ard);
}

async function setupAgentTools() {
  try {
    const { setupWebMCP } = await later.webmcp();
    setupWebMCP({
      model: () => model,
      sel: () => structuredClone(state.sel),
      defaultDate,
      setDate: (date) => setDate(date),
      setView,
      updateSel,
    });
  } catch {
    /* not cached while offline; try again on the next load */
  }
}

/* ---------- Clock: the now line and the change of day ---------- */

// The now line moves every 15 seconds, and once more right at midnight, when "today" moves on:
// the views are drawn again (today's marks, greyed-out past days, the line on the new day), and
// if the selected date was the one picked for the old day, the new day's is picked instead.
// A page left open overnight, or a Home Screen app resumed the next morning, catches up the
// same way the moment it is visible again.
let shownToday = "";
let shownDefault = "";
let midnightTimer = 0;

function tick() {
  if (!model) return;
  if (todayISO() !== shownToday) {
    const followToday = state.date === shownDefault;
    noteToday();
    if (followToday) state.date = shownDefault;
    build();
    return;
  }
  viewNow()?.update();
}

function noteToday() {
  shownToday = todayISO();
  shownDefault = model ? defaultDate() : "";
}

function startClock() {
  noteToday();
  setInterval(tick, 15 * 1000);
  const armMidnight = () => {
    clearTimeout(midnightTimer);
    const n = new Date();
    const next = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
    midnightTimer = setTimeout(() => {
      tick();
      armMidnight();
    }, next - n + 50);
  };
  armMidnight();
}

/* ---------- Selection and URL ---------- */

function readSelection() {
  const params = new URLSearchParams(location.search);
  const has = ["class", "division"].some((k) => params.has(k));
  let source = params;
  // A Home Screen app may lose its query string; fall back to the last saved one.
  if (!has && isStandalone && store.get("tt:query")) source = new URLSearchParams(store.get("tt:query"));
  const c = source.get("class");
  const d = (source.get("division") || "").toLowerCase();
  state.sel.class = /^[1-8]$/.test(c || "") ? c : null;
  state.sel.division = /^[abcklmno]$/.test(d) ? d : null;
  state.sel.electives = {};
  for (const [k, v] of source) {
    if (!["class", "division", "lang", "cal", "weekstart", "vimium", "theme", "beta"].includes(k)) state.sel.electives[k] = v.toLowerCase();
  }
}

function cleanElectives() {
  const allowed = model.electivesFor(state.sel.division);
  for (const k of Object.keys(state.sel.electives)) {
    const v = state.sel.electives[k];
    if (!allowed.includes(k) || !(model.electives[k] || []).includes(v)) delete state.sel.electives[k];
  }
}

function queryString() {
  const p = new URLSearchParams();
  if (state.sel.class) p.set("class", state.sel.class);
  if (state.sel.division) p.set("division", state.sel.division);
  for (const k of model.electivesFor(state.sel.division)) {
    if (state.sel.electives[k]) p.set(k, state.sel.electives[k]);
  }
  if (forcedLang) p.set("lang", forcedLang);
  if (vimiumMode) p.set("vimium", "1");
  if (betaMode) p.set("beta", "1");
  if (xpActive) p.set("theme", "xp");
  // Keep a calendar the browser could not detect, so bookmarks and Home Screen apps remember it.
  if (getCalendar() !== detectedCalendar) p.set("cal", getCalendar());
  if (getWeekStart() !== detectedWeekStart) p.set("weekstart", WEEKDAY_KEYS[getWeekStart()]);
  return p.toString();
}

// Only the class, division and electives (what the notification server needs).
function selQuery() {
  const p = new URLSearchParams();
  if (state.sel.class) p.set("class", state.sel.class);
  if (state.sel.division) p.set("division", state.sel.division);
  for (const k of model.electivesFor(state.sel.division)) {
    if (state.sel.electives[k]) p.set(k, state.sel.electives[k]);
  }
  return p.toString();
}

function selSummary() {
  const s = state.sel;
  const extra = model.electivesFor(s.division).map((id) => (s.electives[id] ? model.name(s.electives[id]) : ""));
  return t.settingsSummary(s.class, s.division && s.division.toUpperCase(), extra);
}

function writeURL() {
  const q = queryString();
  history.replaceState(null, "", q ? `?${q}` : location.pathname);
  // Saved even when empty, so a Home Screen app doesn't bring back settings that were cleared.
  store.set("tt:query", q);
}

function isComplete() {
  if (!state.sel.class || !state.sel.division) return false;
  return model.electivesFor(state.sel.division).every((k) => state.sel.electives[k]);
}

/* ---------- Header controls ---------- */

function selectHTML(id, label, options, value) {
  return `<label class="picker${value ? " is-set" : ""}">
    <span class="picker-label">${esc(label)}</span>
    <select id="${id}">
      <option value="">${esc(t.unset)}</option>
      ${options.map(([v, text]) => `<option value="${esc(v)}" ${v === value ? "selected" : ""}>${esc(text)}</option>`).join("")}
    </select>
  </label>`;
}

// The pickers are built once and then updated in place. Rebuilding a <select> while iOS is
// closing its menu (or focusing a new one, which reopens the menu) makes iPhones pick the wrong item.
function renderPickers() {
  const s = state.sel;
  const box = $("pickers");
  if (!$("pick-class")) {
    box.innerHTML = [
      selectHTML("pick-class", t.classLabel, model.classes.map((c) => [c, t.classOption(c)]), s.class),
      selectHTML("pick-division", t.divisionLabel, model.divisions.map((d) => [d, t.divisionOption(d.toUpperCase())]), s.division),
      `<span class="pickers" id="pick-electives"></span>`,
    ].join("");
  }
  setPicker("pick-class", s.class);
  setPicker("pick-division", s.division);

  const ids = model.electivesFor(s.division);
  const holder = $("pick-electives");
  if (holder.dataset.ids !== ids.join(",")) {
    holder.dataset.ids = ids.join(",");
    holder.innerHTML = ids
      .map((id) => selectHTML(`pick-${id}`, model.abbr(id), model.electives[id].map((o) => [o, model.name(o)]), s.electives[id] || null))
      .join("");
  }
  for (const id of ids) setPicker(`pick-${id}`, s.electives[id] || null);
}

function setPicker(id, value) {
  const el = $(id);
  if (!el) return;
  if (el.value !== (value || "")) el.value = value || "";
  el.closest(".picker").classList.toggle("is-set", Boolean(value));
}

$("pickers").addEventListener("change", (e) => {
  const id = e.target.id;
  if (id === "pick-class") updateSel({ class: e.target.value || null });
  else if (id === "pick-division") updateSel({ division: e.target.value || null });
  else if (id.startsWith("pick-")) {
    const key = id.slice(5);
    const electives = { ...state.sel.electives };
    if (e.target.value) electives[key] = e.target.value;
    else delete electives[key];
    updateSel({ electives });
  }
});

// Phones: once class and division are set, the pickers fold into one button that shows the
// current settings. Until then the pickers stay open, so first-time visitors see them.
function renderSettingsChip() {
  const chip = $("settings-chip");
  const s = state.sel;
  const ready = Boolean(s.class && s.division);
  if (!ready) state.settingsOpen = true;
  else if (state.settingsOpen === null) state.settingsOpen = false;
  chip.hidden = !ready;
  chip.innerHTML = `${icons.settings(18)}<span class="settings-chip-text">${esc(selSummary())}</span>${icons.chevronDown(16)}`;
  // The name read out includes the text on the button (WCAG "label in name").
  chip.setAttribute("aria-label", `${t.settings}: ${selSummary()}`);
  chip.setAttribute("aria-expanded", String(state.settingsOpen));
  document.documentElement.classList.toggle("settings-collapsed", !state.settingsOpen);
}

function updateSel(patch) {
  const hadPersonal = state.sel.class && state.sel.division;
  Object.assign(state.sel, patch);
  cleanElectives();
  writeURL();
  renderPickers();
  renderSettingsChip();
  renderSetupHint();
  renderShortcutButton();
  notifications?.selChanged();
  status?.update();
  if (!hadPersonal && state.sel.class && state.sel.division && !store.get("tt:view") && wide()) state.view = "timeline";
  renderTabs();
  renderView();
  updateReport();
}

function renderSetupHint() {
  const box = $("setup-hint");
  const q = queryString();
  if (!isComplete() || isStandalone || store.get("tt:hint-dismissed") === q) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML = `<p>${esc(t.setupDone)}</p>
    <div class="hint-actions">
      <button type="button" class="text-btn" id="copy-link">${icons.link(16)}<span>${esc(t.copyLink)}</span></button>
      <button type="button" class="icon-btn" id="hint-close" aria-label="${esc(t.dismiss)}">${icons.close(16)}</button>
    </div>`;
  $("copy-link").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    try {
      await navigator.clipboard.writeText(location.href);
      btn.querySelector("span").textContent = t.copied;
    } catch {
      prompt(t.copyLink, location.href);
    }
  });
  $("hint-close").addEventListener("click", () => {
    store.set("tt:hint-dismissed", q);
    box.hidden = true;
  });
}

function renderShortcutButton() {
  const btn = $("shortcut-btn");
  if (!isApple) return;
  btn.hidden = false;
  btn.innerHTML = icons.shortcut(20);
  btn.setAttribute("aria-label", t.shortcut);
  btn.title = t.shortcut;
}

/* ---------- Printing ---------- */

function selectionSummary() {
  const s = state.sel;
  const parts = [];
  if (s.class) parts.push(t.classSummary(s.class));
  if (s.division) parts.push(t.divisionSummary(s.division.toUpperCase()));
  for (const id of model.electivesFor(s.division)) {
    if (s.electives[id]) parts.push(`${model.abbr(id)} ${model.name(s.electives[id])}`);
  }
  return parts.join("　");
}

function openPrintDialog() {
  const view = state.view === "week" ? "week" : "day";
  const mon = mondayOf(state.date);
  const from = view === "week" ? model.nextEntry(mon) : state.date;
  const to = view === "week" ? model.prevEntry(addDays(mon, 6)) : state.date;
  const options = (selected) =>
    model.dates.map((d) => `<option value="${d}" ${d === selected ? "selected" : ""}>${esc(formatMedium(d))}</option>`).join("");
  const dlg = $("print-dialog");
  dlg.innerHTML = `
    <form method="dialog" class="print-form">
      <div class="sheet-head">
        <h2>${esc(t.printTitle)}</h2>
        <button type="button" class="icon-btn" data-close aria-label="${esc(t.close)}">${icons.close()}</button>
      </div>
      <p>${esc(t.printBody(view))}</p>
      <div class="print-range">
        <label class="picker"><span class="picker-label">${esc(t.printFrom)}</span><select id="print-from">${options(from)}</select></label>
        <label class="picker"><span class="picker-label">${esc(t.printTo)}</span><select id="print-to">${options(to)}</select></label>
      </div>
      <div class="sheet-actions">
        <button type="submit" class="primary-btn">${icons.print(16)}<span>${esc(t.printGo)}</span></button>
        <button type="button" class="text-btn" data-close>${esc(t.cancel)}</button>
      </div>
    </form>`;
  dlg.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => dlg.close()));
  dlg.querySelector("form").addEventListener("submit", (e) => {
    e.preventDefault();
    let a = $("print-from").value;
    let b = $("print-to").value;
    if (a > b) [a, b] = [b, a];
    dlg.close();
    printRange(view, a, b);
  });
  dlg.showModal();
}

/* ---------- Wallpaper ---------- */

async function openWallpaperDialog() {
  const { openWallpaperEditor } = await later.wallpaper();
  openWallpaperEditor($("wallpaper-dialog"), {
    model,
    sel: state.sel,
    view: state.view === "week" ? "week" : "day",
    date: state.date,
    summary: selectionSummary(),
  });
}

function printRange(view, from, to) {
  endPrinting();
  const area = $("print-area");
  const noop = () => {};
  const ctxFor = (date) => ({ model, sel: state.sel, date, noNow: true, onSelect: noop, onOpenDay: noop, onPrint: noop, onWallpaper: noop });
  // Every printed page is built here, with its own header, so pages never depend on where the
  // browser would break a long flow of content.
  const newPage = (cls) => {
    const page = document.createElement("section");
    page.className = `print-page ${cls}`;
    const head = document.createElement("header");
    head.className = "print-head";
    head.innerHTML = `<strong>${esc(t.appTitle)}</strong><span>${esc(selectionSummary())}</span>`;
    page.append(head);
    area.append(page);
    return page;
  };
  if (view === "week") {
    for (let mon = mondayOf(from); mon <= to; mon = addDays(mon, 7)) {
      const first = model.nextEntry(mon);
      if (first > addDays(mon, 6)) continue; // a week without school (winter break)
      const body = document.createElement("div");
      body.className = "view view-week";
      newPage("print-week").append(body);
      renderWeek(body, ctxFor(first));
      // Let the day columns shrink to the paper width instead of keeping their screen minimum.
      const grid = body.querySelector(".wk-grid");
      const days = grid.querySelectorAll(".wk-date").length;
      grid.style.gridTemplateColumns = `1.6em repeat(${days}, minmax(0, 1fr))`;
    }
    fitPages(area);
  } else {
    // Days flow in one list and the browser fits as many as the sheet holds, whatever its size
    // or orientation, moving a day that would be cut to the next sheet. Each day carries a small
    // header, so every sheet starts with one.
    const flow = document.createElement("section");
    flow.className = "print-flow";
    area.append(flow);
    for (const d of model.dates.filter((x) => x >= from && x <= to)) {
      const day = document.createElement("div");
      day.className = "print-day";
      day.innerHTML = `<header class="print-head"><strong>${esc(t.appTitle)}</strong><span>${esc(selectionSummary())}</span></header>`;
      const body = document.createElement("div");
      body.className = "view view-day";
      day.append(body);
      flow.append(day);
      renderDay(body, ctxFor(d));
    }
  }
  // Week view in landscape. Printouts are always on white (see the print styles).
  $("print-page-style").textContent = `@page { size: A4 ${view === "week" ? "landscape" : "portrait"}; margin: 10mm; }\n${view === "week" ? printFitCSS() : ""}`;
  document.documentElement.classList.add("printing");
  // iPhone Safari can report the print as finished before it has drawn the preview, so the
  // printout is only cleared once the user is back on the page and touches it (or prints again).
  window.addEventListener(
    "afterprint",
    () => {
      window.addEventListener("pointerdown", endPrinting, { once: true });
      window.addEventListener("keydown", endPrinting, { once: true });
    },
    { once: true },
  );
  window.print();
}

// A week has to fit on one sheet, but how much a sheet holds depends on the language, the
// choice of class and division, the browser and the orientation picked in the print dialog.
// iPhone browsers lay a page out narrower than the paper and scale it up, and Safari also keeps
// its own margins for the address and page numbers. Measured from their printouts, the space
// for a page, in CSS mm, is about:
//
//                         landscape     portrait
//   desktop, 10mm margin  277 × 190     190 × 277
//   Chrome (iPhone)       254 × 173     178 × 249
//   Safari (iPhone)       236 × 153     160 × 234
//
// Each is a different page width. So each page gets one scale per row of boxes below, and the
// width of the printed page picks which applies: min/max are page widths in CSS px, and
// width × height the box (in mm, a little under the measured space) to fit at that width.
// The width is read with a container query on #print-area: Safari on iPhone answers print
// media queries with the phone screen's width instead of the paper's.
const PRINT_BOXES = [
  { min: 1040, max: Infinity, width: 275, height: 186 }, // desktop, landscape
  { min: 950, max: 1040, width: 251, height: 169 }, // Chrome on iPhone, landscape
  { min: 800, max: 950, width: 233, height: 147 }, // Safari on iPhone, landscape
  { min: 712, max: 800, width: 188, height: 272 }, // desktop, portrait
  { min: 668, max: 712, width: 177, height: 244 }, // Chrome on iPhone, portrait
  { min: 0, max: 668, width: 158, height: 226 }, // Safari on iPhone, portrait
];

// Applies each page's scale for the width of the page it is printed on.
const printFitCSS = () =>
  PRINT_BOXES.map((b, i) => {
    const range = [b.min > 0 && `(min-width: ${b.min}px)`, b.max < Infinity && `(max-width: ${b.max - 0.02}px)`].filter(Boolean);
    return `@container print-area ${range.join(" and ")} { .print-page { zoom: var(--fit-${i}, 1); } }`;
  }).join("\n");

function fitPages(area) {
  const px = 96 / 25.4;
  area.classList.add("is-measuring");
  // Shrinking a page by z lays it out 1/z times wider and scales it down, so a scale fits when
  // the page, laid out that much wider, is at most height / z tall. Measuring widths this way
  // works the same in every browser, whatever they report for zoomed elements.
  const heightAt = (page, width, z) => {
    page.style.width = `${width / z}mm`;
    return page.getBoundingClientRect().height;
  };
  for (const page of area.querySelectorAll(".print-page")) {
    for (const [i, box] of PRINT_BOXES.entries()) {
      const limit = box.height * px;
      let z = 1;
      if (heightAt(page, box.width, 1) > limit) {
        let lo = 0.3;
        let hi = 1;
        for (let step = 0; step < 8; step++) {
          const mid = (lo + hi) / 2;
          if (heightAt(page, box.width, mid) * mid <= limit) lo = mid;
          else hi = mid;
        }
        z = Math.floor(lo * 1000) / 1000;
      }
      page.style.setProperty(`--fit-${i}`, String(z));
    }
    page.style.width = "";
  }
  area.classList.remove("is-measuring");
}

function endPrinting() {
  document.documentElement.classList.remove("printing");
  $("print-area").innerHTML = "";
  $("print-page-style").textContent = "";
}

function openShortcutDialog() {
  const dlg = $("shortcut-dialog");
  const s = state.sel;
  const rows = [
    ["class", s.class || "—"],
    ["division", s.division || "—"],
    ...model.electivesFor(s.division).map((k) => [k, s.electives[k] || "—"]),
  ];
  dlg.innerHTML = `
    <div class="sheet-head">
      <h2>${esc(t.shortcutTitle)}</h2>
      <button type="button" class="icon-btn" data-close aria-label="${esc(t.close)}">${icons.close()}</button>
    </div>
    <p>${esc(t.shortcutBody)}</p>
    <h3>${esc(t.shortcutSettings)}</h3>
    <dl class="kv">${rows.map(([k, v]) => `<dt><code>${esc(k)}</code></dt><dd><code>${esc(v)}</code></dd>`).join("")}</dl>
    <h3>${esc(t.shortcutData)}</h3>
    <div class="url-row">
      <code class="url">${esc(config.dataUrl)}</code>
      <button type="button" class="text-btn" data-copy-url>${icons.link(16)}<span>${esc(t.copyLink)}</span></button>
    </div>
    <div class="sheet-actions">
      ${
        config.shortcutUrl
          ? `<a class="primary-btn" href="${esc(config.shortcutUrl)}" target="_blank" rel="noopener">${esc(t.shortcutGet)}</a>`
          : `<span class="muted">${esc(t.shortcutNotYet)}</span>`
      }
      <a class="text-btn" href="${esc(config.shortcutGuide)}" target="_blank" rel="noopener">${esc(t.shortcutHowTo)}</a>
    </div>`;
  dlg.querySelector("[data-close]").addEventListener("click", () => dlg.close());
  dlg.querySelector("[data-copy-url]").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    try {
      await navigator.clipboard.writeText(config.dataUrl);
      btn.querySelector("span").textContent = t.copied;
    } catch {
      prompt(t.copyLink, config.dataUrl);
    }
  });
  dlg.showModal();
}

function renderTabs() {
  const tabs = [
    ["timeline", t.viewTimeline],
    ["week", t.viewWeek],
    ["day", t.viewDay],
  ];
  $("view-tabs").innerHTML = tabs
    .map(
      ([v, label]) =>
        `<button type="button" role="tab" data-view="${v}" aria-selected="${state.view === v}" tabindex="${state.view === v ? 0 : -1}">${esc(label)}</button>`,
    )
    .join("");
}

function updateReport() {
  const p = new URLSearchParams({ template: config.issueTemplate });
  if (state.date) p.set("date", state.date);
  if (state.sel.class) p.set("class", state.sel.class);
  if (state.sel.division) p.set("division", state.sel.division.toUpperCase());
  const a = $("report-btn");
  a.href = `${config.repo}/issues/new?${p}`;
  a.innerHTML = `${icons.flag(16)}<span class="report-text"><span>${esc(t.report)}</span><small>${esc(t.reportNote)}</small></span>`;
}

/* ---------- Views ---------- */

const wide = () => window.matchMedia("(min-width: 900px)").matches;

function defaultView() {
  const saved = store.get("tt:view");
  if (["timeline", "week", "day"].includes(saved)) return saved;
  if (!wide()) return "day";
  return state.sel.class && state.sel.division ? "timeline" : "week";
}

function defaultDate() {
  const today = todayISO();
  if (today < model.first) return model.first;
  if (today > model.last) return model.last;
  return model.nextEntry(today);
}

// Keep the title and the date button on one line: show the full title, the short one
// (前期特編) or only the logo, whichever fits. The choice is recomputed from scratch, from hidden
// copies of both titles, whenever the header or anything in it changes size (window resizes,
// browser zoom, text-size changes, the web font arriving), so it never gets stuck.
const phoneLayout = window.matchMedia("(max-width: 640px), (hover: none) and (pointer: coarse)");
function fitMasthead() {
  // On phones the Shortcut and notification buttons sit next to the settings button, leaving
  // room for the date.
  const home = phoneLayout.matches ? $("settings-row") : document.querySelector(".masthead-actions");
  for (const btn of [$("notify-btn"), $("shortcut-btn")]) {
    if (btn.parentElement !== home) home.insertBefore(btn, phoneLayout.matches ? null : $("date-btn").parentElement);
  }

  const row = document.querySelector(".masthead-row");
  const brand = document.querySelector(".brand");
  const actions = document.querySelector(".masthead-actions");
  const gap = (el) => parseFloat(getComputedStyle(el).columnGap) || 0;
  // Measure everything with getBoundingClientRect so zoomed and unzoomed sizes never mix.
  const width = (el) => el.getBoundingClientRect().width;
  const scale = width(row) / (row.clientWidth || 1); // CSS zoom factor, if any
  const room = width(row) - width(actions) - (gap(row) + gap(brand)) * scale - width($("logo"));
  const title = $("app-title");
  const fits = (el) => el.getBoundingClientRect().width <= room + 0.5;
  if (fits($("title-full"))) {
    title.textContent = t.appTitle;
    title.hidden = false;
  } else if (fits($("title-short"))) {
    title.textContent = t.appTitleShort;
    title.hidden = false;
  } else {
    title.hidden = true; // logo only; the page title still names the site
  }
}
let fitFrame = 0;
const scheduleFit = () => {
  cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(fitMasthead);
};

function showDate(date) {
  const btn = $("date-btn");
  btn.innerHTML = `${icons.calendar(18)}<span>${esc(formatLong(date))}</span>`;
  // Named even where the date text is hidden (the XP skin on phones shows only the icon).
  btn.setAttribute("aria-label", formatLong(date));
  btn.title = t.pickDate;
  fitMasthead();
}

function setDate(date, { scroll = true } = {}) {
  state.date = date;
  showDate(date);
  calendar.set(date);
  updateReport();
  if (state.view === "timeline" && timeline) {
    timeline.mark(date);
    if (timeline.empty) scrubber.setRange(date, date, date);
    else if (scroll) timeline.scrollTo(date, true);
    xpUI?.update();
  } else {
    renderView();
  }
}

function openDay(date) {
  state.view = "day";
  store.set("tt:view", "day");
  renderTabs();
  setDate(date);
}

let dayNow = null; // the week or day view's now line (the timeline keeps its own)
const viewNow = () => timeline?.now || dayNow;

function renderView() {
  const root = $("view");
  timeline?.destroy();
  timeline = null;
  dayNow?.destroy();
  dayNow = null;
  root.className = `view view-${state.view}`;
  const ctx = {
    model,
    pageScroll: vimiumMode,
    sel: state.sel,
    date: state.date,
    onSelect: (d) => setDate(d),
    onOpenDay: (d) => openDay(d),
    onAimRange: (a, b) => scrubber.setRange(a, b, state.date),
    onPrint: () => openPrintDialog(),
    onWallpaper: () => openWallpaperDialog(),
    onVisibleRange: (a, b) => {
      const sel = state.date >= a && state.date <= b ? state.date : a;
      if (sel !== state.date) {
        state.date = sel;
        showDate(sel);
        calendar.set(sel);
        updateReport();
      }
      scrubber.setRange(a, b, sel);
      timeline?.mark(sel);
      xpUI?.update();
    },
  };
  if (state.view === "timeline") {
    timeline = renderTimeline(root, ctx);
    timeline.mark(state.date);
    if (state.sel.class && state.sel.division) timeline.scrollTo(state.date);
    else scrubber.setRange(state.date, state.date, state.date);
  } else if (state.view === "week") {
    const { range, now } = renderWeek(root, ctx);
    dayNow = now;
    scrubber.setRange(range[0], range[1], state.date);
  } else {
    const { range, now } = renderDay(root, ctx);
    dayNow = now;
    scrubber.setRange(range[0], range[1], state.date);
  }
  xpUI?.update();
}

function build() {
  cleanElectives();
  if (location.search || state.sel.class) writeURL();
  if (!state.view) state.view = defaultView();

  const days = [];
  for (let d = model.first; d <= model.last; d = addDays(d, 1)) days.push(d);
  // Start from a fresh element so listeners are not attached twice after a data update.
  const old = $("scrubber");
  const fresh = old.cloneNode(false);
  old.replaceWith(fresh);
  scrubber = createScrubber(fresh, { model, days, onPick: (d) => setDate(d) });
  if (!calendar) {
    calendar = createCalendar($("date-btn"), $("calendar"), {
      getModel: () => model,
      onPick: (d) => setDate(d),
      onCalendar: (c) => {
        setCalendar(c);
        build();
        writeURL();
      },
      onWeekStart: (n) => {
        setWeekStart(n);
        writeURL();
      },
    });
  }

  renderPickers();
  renderSettingsChip();
  renderSetupHint();
  renderShortcutButton();
  renderTabs();
  $("updated").textContent = model.data.updated ? t.updated(formatUpdated(model.data.updated)) : "";
  $("copyright").innerHTML = `© 2026 Igarin. <a href="${esc(config.repo)}/blob/main/LICENSE" target="_blank" rel="noopener">${esc(t.license)}</a>`;
  setDate(state.date, { scroll: false });
  renderView();
  // The bar under the strip (phones, not the XP look). Started after the view, in the same task,
  // so both reach the screen in the same frame and the page is laid out once: the bar measures
  // itself against the screen's corners, which would otherwise lay out the page without the
  // timetable first. It reads the model and settings on every tick, so it only starts once.
  if (!status) {
    status = createStatus($("now-status"), {
      getModel: () => model,
      getSel: () => state.sel,
      enabled: () => phoneLayout.matches && !xpActive,
      onToggle: (on) => document.documentElement.classList.toggle("has-status", on),
    });
    phoneLayout.addEventListener("change", () => status.update());
  } else {
    status.update();
  }
}

/* ---------- Global events ---------- */

const VIEWS = ["timeline", "week", "day"];
function setView(view) {
  if (!model || view === state.view) return;
  state.view = view;
  store.set("tt:view", view);
  renderTabs();
  renderView();
}
// Sliding a finger (or dragging the mouse) along the tabs moves the selection with it, and the
// view under the finger when it lifts is the one shown. A tap still picks its tab by the click below.
let tabSlide = null;
let suppressTabClick = false;
const tabAt = (x) => {
  const buttons = [...$("view-tabs").querySelectorAll("[data-view]")];
  let best = buttons[0];
  let bestDist = Infinity;
  for (const b of buttons) {
    const r = b.getBoundingClientRect();
    const d = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    if (d < bestDist) [best, bestDist] = [b, d];
  }
  return best?.dataset.view;
};
const previewTab = (view) => {
  for (const b of $("view-tabs").querySelectorAll("[data-view]")) {
    b.setAttribute("aria-selected", String(b.dataset.view === view));
  }
};
$("view-tabs").addEventListener("pointerdown", (e) => {
  if (!model || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
  tabSlide = { id: e.pointerId, x: e.clientX, y: e.clientY, sliding: false, view: state.view };
});
$("view-tabs").addEventListener("pointermove", (e) => {
  if (!tabSlide || e.pointerId !== tabSlide.id) return;
  if (!tabSlide.sliding) {
    const mx = Math.abs(e.clientX - tabSlide.x);
    const my = Math.abs(e.clientY - tabSlide.y);
    if (mx < 8 && my < 8) return;
    if (mx < my) {
      tabSlide = null; // a vertical scroll
      return;
    }
    tabSlide.sliding = true;
    try {
      $("view-tabs").setPointerCapture(e.pointerId);
    } catch {
      /* capture is optional */
    }
  }
  const view = tabAt(e.clientX);
  if (view && view !== tabSlide.view) {
    tabSlide.view = view;
    previewTab(view);
  }
});
const endTabSlide = (e, commit) => {
  if (!tabSlide || e.pointerId !== tabSlide.id) return;
  const { sliding } = tabSlide;
  const view = sliding && commit ? tabAt(e.clientX) : null;
  tabSlide = null;
  if (!sliding) return;
  suppressTabClick = true;
  setTimeout(() => (suppressTabClick = false), 350);
  if (view && view !== state.view) setView(view);
  else renderTabs();
};
$("view-tabs").addEventListener("pointerup", (e) => endTabSlide(e, true));
$("view-tabs").addEventListener("pointercancel", (e) => endTabSlide(e, false));
$("view-tabs").addEventListener("click", (e) => {
  if (suppressTabClick) {
    suppressTabClick = false;
    return;
  }
  const b = e.target.closest("[data-view]");
  if (b) setView(b.dataset.view);
});
$("view-tabs").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const i = VIEWS.indexOf(state.view) + (e.key === "ArrowRight" ? 1 : -1);
  const next = VIEWS[(i + VIEWS.length) % VIEWS.length];
  setView(next);
  $("view-tabs").querySelector(`[data-view="${next}"]`).focus();
});
$("shortcut-btn").addEventListener("click", openShortcutDialog);
$("settings-chip").addEventListener("click", () => {
  state.settingsOpen = !state.settingsOpen;
  renderSettingsChip();
  if (state.settingsOpen) $("pick-class")?.focus({ preventScroll: true });
});

// Keyboard: ← → move by a school day (Shift: a week) in every view; Return opens the day view
// from the week or timeline. Keys typed into controls with their own arrow handling are left alone.
document.addEventListener("keydown", (e) => {
  if (!model || !state.date || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  const target = e.target instanceof Element ? e.target : document.body;
  if (target.closest("input, select, textarea, [contenteditable], #scrubber, #view-tabs, #calendar, dialog")) return;
  if ($("shortcut-dialog").open || $("notify-dialog").open || !$("calendar").hidden) return;

  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    if (state.view === "timeline" && !(state.sel.class && state.sel.division)) return;
    e.preventDefault();
    const dir = e.key === "ArrowRight" ? 1 : -1;
    setDate(e.shiftKey ? model.stepWeek(state.date, dir) : model.stepEntry(state.date, dir));
  } else if (e.key === "Enter" && state.view !== "day" && !target.closest("button, a")) {
    e.preventDefault();
    openDay(state.date);
  }
});
// Close the dialog only when a press both starts and ends on the backdrop. A text selection
// that is dragged and released over the dialog's own padding also targets the dialog element.
for (const dlg of [$("shortcut-dialog"), $("notify-dialog")]) {
  const onBackdrop = (e) => {
    if (e.target !== dlg) return false;
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dlg.addEventListener("pointerdown", (e) => (pressedOutside = onBackdrop(e)));
  dlg.addEventListener("click", (e) => {
    if (pressedOutside && onBackdrop(e)) dlg.close();
    pressedOutside = false;
  });
}

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  // When a new version of the app takes over an open page, reload once so it runs the new code.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  // The service worker found a new version of the app's files (see sw.js); it is used from the
  // next load. Offer to load it now.
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data === "app-updated") showBanner(t.appUpdated, t.updateApply, () => location.reload());
  });
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

/* ---------- XP theme (?theme=xp) ---------- */

// What the XP skin (js/xp.js) needs from the app. "Step" is what its previous/next buttons do:
// a school day in the day view, a week in the week and timeline views.
const repeat = (date, count, fn) => {
  let d = date;
  for (let i = 0; i < count; i++) d = fn(d);
  return d;
};
const xpUI = xpActive
  ? (await later.xp()).setupXP({
      get model() {
        return model;
      },
      get state() {
        return state;
      },
      stepUnit: () => (state.view === "day" ? "day" : "week"),
      canStep(dir) {
        if (!model || !state.date) return false;
        if (state.view === "timeline") return Boolean(timeline?.canStep?.(dir));
        if (state.view === "day") return dir < 0 ? state.date > model.first : state.date < model.last;
        const mon = mondayOf(state.date);
        return dir < 0 ? mon > model.first : addDays(mon, 7) <= model.last;
      },
      stepTarget(dir, count = 1) {
        if (state.view === "timeline") return timeline?.target?.(dir, count) || null;
        if (state.view === "day") return repeat(state.date, count, (d) => model.stepEntry(d, dir));
        return repeat(state.date, count, (d) => model.stepWeek(d, dir));
      },
      step(dir, count = 1) {
        if (state.view === "timeline") timeline?.step?.(dir, count);
        else setDate(this.stepTarget(dir, count));
      },
      stepWeek(dir, count = 1) {
        if (state.view === "timeline") timeline?.step?.(dir, count);
        else setDate(repeat(state.date, count, (d) => model.stepWeek(d, dir)));
      },
      stepDay(dir, count = 1) {
        setDate(repeat(state.date, count, (d) => model.stepEntry(d, dir)));
      },
      weekEdge(dir) {
        const days = weekRange(model, state.date).filter((d) => model.hasEntry(d));
        if (days.length) setDate(dir < 0 ? days[0] : days[days.length - 1]);
      },
      go: (date) => setDate(date),
      today: () => setDate(defaultDate()),
      views: VIEWS,
      vimium: vimiumMode,
      setView,
      openDay,
      openCalendar: () => $("date-btn").click(),
      print: () => openPrintDialog(),
      async copyLink() {
        try {
          await navigator.clipboard.writeText(location.href);
          showBanner(t.copied, null, null, { hideAfter: 2500 });
        } catch {
          prompt(t.copyLink, location.href);
        }
      },
      reportUrl: () => $("report-btn").href,
      selectionSummary: () => {
        const s = state.sel;
        if (!model) return "";
        const extra = model.electivesFor(s.division).map((id) => (s.electives[id] ? model.name(s.electives[id]) : ""));
        return t.settingsSummary(s.class, s.division && s.division.toUpperCase(), extra);
      },
    })
  : null;

document.documentElement.dataset.lang = lang;
boot();
