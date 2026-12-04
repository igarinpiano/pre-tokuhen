// Phones: a slim bar under the date strip with the lesson now (left), the next one (right) and a
// countdown between them, to the end of this lesson or the start of the next. It is shown on
// school days from midnight until the last lesson ends, and only when the day's bell times are
// known. Lessons that run over two periods (e.g. 2–3) count as one lesson, as in the views.
import { t } from "./i18n.js";
import { esc } from "./views.js";
import { todayISO } from "./format.js";

const toSec = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 3600 + m * 60;
};

const periodLabel = (periods) =>
  periods.length === 1 ? String(periods[0]) : `${periods[0]}–${periods[periods.length - 1]}`;

// The day's lessons with their times in seconds since midnight, or null when there are none or
// any of their times are not published yet.
function lessonsOf(model, sel, date) {
  const entry = model.day(date);
  if (!entry || !entry.slots || !entry.slots.length) return null;
  const out = [];
  for (const slot of entry.slots) {
    const times = model.times(date, slot.periods);
    if (!times) return null;
    const r = model.resolve(slot, sel);
    let name = null;
    let group = null;
    if (r.single) {
      const id = r.items[0].subject;
      const chosen = model.electives[id] && sel.electives ? sel.electives[id] : null;
      name = chosen && model.subjects[chosen] ? model.abbr(chosen) : model.abbr(id);
      group = model.label(id, sel).group;
    }
    out.push({ s: toSec(times[0]), e: toSec(times[1]), period: periodLabel(slot.periods), name, group });
  }
  return out.sort((a, b) => a.s - b.s);
}

// 1:02:03 from an hour on, 12:34 below it.
function countdown(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

function side(lesson, tag, fallback) {
  if (!lesson) return `<span class="ns-name ns-quiet">${esc(fallback)}</span>`;
  // Without a class or division, the period is all there is to show. The word ("Next") and the
  // period ("P4–5") are spans of their own, so that fit() can drop them when space is short.
  const word = tag ? `<span class="ns-tag ns-word">${esc(tag)}</span>` : "";
  const period = lesson.name ? `<span class="ns-tag ns-period">${esc(t.periodTag(lesson.period))}</span>` : "";
  const name = lesson.name || t.period(lesson.period);
  return `${word}${period}<span class="ns-name${lesson.group ? ` g-${lesson.group}` : ""}">${esc(name)}</span>`;
}

// What the bar gives up, in order, when a side does not fit (large text or a narrow screen):
// the periods, then the countdown's place in the middle (it moves left, so the next lesson gets
// the rest of the width), then the word "Next", then the countdown's label. Names go last,
// cut short with an ellipsis only when nothing else is left to drop.
const FIT_STEPS = 4;

/* ---------- Rounded screen corners (Home Screen app on iPhone) ---------- */

// In Safari the toolbar sits under the page, but a Home Screen app runs to the very bottom of
// the screen, whose corners are rounded. CSS has no value for that radius, so it comes from
// the screen size (iPhones in points, portrait), as published for each model. Two models can
// share a size; the larger radius is listed. An unknown iPhone with a home indicator gets 55.
const CORNER_RADIUS = {
  "375x812": 44, // X, XS, 11 Pro (39); 12 mini, 13 mini (44)
  "414x896": 41.5, // XR, 11 (41.5); XS Max, 11 Pro Max (39)
  "390x844": 47.33, // 12, 12 Pro, 13, 13 Pro, 14, 16e
  "428x926": 53.33, // 12 Pro Max, 13 Pro Max, 14 Plus
  "393x852": 55, // 14 Pro, 15, 15 Pro, 16
  "430x932": 55, // 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus
  "402x874": 62, // 16 Pro, 17, 17 Pro
  "440x956": 62, // 16 Pro Max, 17 Pro Max
};

const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// The screen's corner radius in CSS pixels, or 0 where the page does not reach the corners.
// `bottomInset` is env(safe-area-inset-bottom): 0 on phones without rounded corners.
function screenCornerRadius(bottomInset) {
  if (!isStandalone() || bottomInset <= 0) return 0;
  const key = `${Math.min(screen.width, screen.height)}x${Math.max(screen.width, screen.height)}`;
  return CORNER_RADIUS[key] || 55;
}

// How far in from the side the screen edge is, `y` pixels above the bottom. iPhone corners are
// "continuous" (they ease into the straight edges, starting about 1.5 radii from the corner),
// so a circle a quarter larger than the radius stands in for the curve, erring on the outside.
function cornerInset(radius, y) {
  const r = radius * 1.25;
  if (y >= r) return 0;
  const d = r - Math.max(0, y);
  return r - Math.sqrt(r * r - d * d);
}

/* ---------- The bar ---------- */

export function createStatus(root, { getModel, getSel, enabled, onToggle }) {
  let timer = 0;
  let shown = false;
  let lastHTML = "";

  root.dataset.fit = "0";
  root.innerHTML = `<div class="ns-side ns-now"></div><div class="ns-count"></div><div class="ns-side ns-next"></div>`;
  const nowEl = root.querySelector(".ns-now");
  const countEl = root.querySelector(".ns-count");
  const nextEl = root.querySelector(".ns-next");

  // Keeps the text clear of the rounded corners, with the same gap from the curve as the
  // bar's usual side gutter would leave from a square corner. Measured at the bar's lowest
  // point, where the curve reaches furthest in, so it follows wherever the bar is placed.
  const GUTTER = 16;
  function fitCorners() {
    if (root.hidden) return;
    const dock = root.closest(".dock") || root.parentElement;
    const radius = screenCornerRadius(parseFloat(getComputedStyle(dock).paddingBottom) || 0);
    let side = GUTTER;
    if (radius) {
      const bottom = window.innerHeight - root.getBoundingClientRect().bottom;
      side = Math.max(GUTTER, Math.ceil(cornerInset(radius, bottom) + GUTTER / 2));
    }
    root.style.setProperty("--ns-side", `${side}px`);
  }
  addEventListener("resize", fitCorners);

  // scrollWidth is rounded to whole pixels and misses a cut of a fraction of one, which still
  // costs a letter to the ellipsis; the text's own box is measured instead.
  const range = document.createRange();
  const overflows = () =>
    [nowEl, nextEl].some((el) => {
      range.selectNodeContents(el);
      return range.getBoundingClientRect().width > el.getBoundingClientRect().width + 0.05;
    });
  function fit() {
    if (root.hidden) return;
    let level = 0;
    root.dataset.fit = "0";
    while (level < FIT_STEPS && overflows()) root.dataset.fit = String(++level);
  }
  addEventListener("resize", fit);

  const setShown = (on) => {
    if (on === shown) return;
    shown = on;
    root.hidden = !on;
    onToggle?.(on);
    fitCorners();
    fit();
  };

  function render() {
    const model = getModel();
    if (!model || !enabled()) return setShown(false);
    const now = new Date();
    const sec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000;
    const lessons = lessonsOf(model, getSel(), todayISO());
    if (!lessons || sec >= lessons[lessons.length - 1].e) return setShown(false);

    const i = lessons.findIndex((l) => sec < l.e); // the lesson now, or the next one in a break
    const cur = lessons[i].s <= sec ? lessons[i] : null;
    const next = cur ? lessons[i + 1] || null : lessons[i];
    const prev = lessons[i - 1];

    let left;
    if (cur) left = side(cur, "", "");
    else if (!prev) left = side(null, "", t.statusBefore);
    else left = side(null, "", next.s - prev.e >= 30 * 60 ? t.statusLunch : t.statusBreak);
    const right = side(next, t.statusNext, t.statusAfter);
    const target = cur ? cur.e : next.s;
    const time = countdown(target - sec);
    // The countdown changes every second, but its width only when its length does (12:34 to 9:59).
    const html = left + "\u0000" + right + "\u0000" + time.length;
    const changed = html !== lastHTML;
    if (changed) {
      lastHTML = html;
      nowEl.innerHTML = left;
      nextEl.innerHTML = right;
    }
    countEl.innerHTML = `<span class="ns-tag">${esc(cur ? t.statusUntilEnd : t.statusUntilStart)}</span><span class="ns-time">${time}</span>`;
    setShown(true);
    if (changed) fit();
  }

  // Ticks on the second, and not at all while the page is in the background.
  function loop() {
    clearTimeout(timer);
    if (document.visibilityState === "hidden") return;
    render();
    if (!enabled()) return; // started again by update() when the layout changes
    timer = setTimeout(loop, 1000 - (Date.now() % 1000) + 5);
  }
  document.addEventListener("visibilitychange", loop);
  loop();

  return { update: loop };
}
