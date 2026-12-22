// Phones: a slim bar under the date strip with the lesson now (left), the next one (right) and a
// countdown between them, to the end of this lesson or the start of the next. It is shown on
// school days from midnight until the last lesson ends, and only when the day's bell times are
// known. Lessons that run over two periods (e.g. 2–3) count as one lesson, as in the views.
// The countdown's digits, and the lessons when they change, slide like SwiftUI's numericText
// (js/slide.js).
import { t } from "./i18n.js";
import { todayISO } from "./format.js";
import { createSliding, load as loadSliding, slideText } from "./slide.js";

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
  const shr = model.shr(date);
  if (shr) out.push({ s: toSec(shr[0]), e: toSec(shr[1]), period: "", name: t.shr, group: "other" });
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

// What one side shows. Without a class or division, the period is all there is to show. The
// word ("Next") and the period ("P4–5") are spans of their own, so that fit() can drop them when
// space is short.
function side(lesson, tag, fallback) {
  if (!lesson) return { word: "", period: "", name: fallback, cls: "ns-name ns-quiet" };
  return {
    word: tag,
    period: lesson.name && lesson.period ? t.periodTag(lesson.period) : "",
    name: lesson.name || t.period(lesson.period),
    cls: `ns-name${lesson.group ? ` g-${lesson.group}` : ""}`,
  };
}

// The word and the period take no room while empty (css/style.css).
const sideHTML = () => `<span class="ns-tag ns-word"></span><span class="ns-tag ns-period"></span><span class="ns-name"></span>`;

// Puts `s` on a side. With `slide`, the period and the name slide to their new text, the way
// the clock moves: up, as one lesson gives way to the next. Characters that come grow from
// nothing and those that go shrink away, so the rest of the bar moves over smoothly; so does the
// gap after a period that comes or goes.
function fillSide(el, s, slide) {
  const [word, period, name] = el.children;
  const had = period._slide ? period._slide.text !== "" : period.textContent !== "";
  word.textContent = s.word;
  name.className = s.cls;
  for (const [span, text] of [
    [period, s.period],
    [name, s.name],
  ]) {
    if (slide) slideText(span, text, "up");
    else if (span._slide || span.textContent !== text) slideText(span, text, null); // plain, at once
  }
  period._gap?.cancel();
  period._gap = null;
  if (slide && had !== Boolean(s.period) && period._slide) {
    const gap = getComputedStyle(period).marginRight;
    period._gap = period.animate([{ marginRight: had ? gap : "0px" }, { marginRight: had ? "0px" : gap }], {
      duration: 400,
      easing: "cubic-bezier(.4,0,.2,1)",
      fill: "forwards", // until the next change (cancelled above)
    });
  }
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
  let lastKey = "";
  let lastTag = "";
  let refit = 0;

  root.dataset.fit = "0";
  root.innerHTML =
    `<div class="ns-side ns-now">${sideHTML()}</div>` +
    `<div class="ns-count"><span class="ns-tag"></span><span class="ns-time" aria-hidden="true"></span><span class="ns-time-text"></span></div>` +
    `<div class="ns-side ns-next">${sideHTML()}</div>`;
  const nowEl = root.querySelector(".ns-now");
  const countTag = root.querySelector(".ns-count .ns-tag");
  const nextEl = root.querySelector(".ns-next");
  // The countdown: sliding digits on screen, plain text for screen readers (not the digits
  // mid-slide).
  const clock = createSliding(root.querySelector(".ns-time"), { type: "time" }, countdown);
  const clockText = root.querySelector(".ns-time-text");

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
    if (!on) clock.reset(); // what it showed is out of date by the time it is back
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
    // The countdown changes every second, but its width only when its length does (12:34 to 9:59).
    const left_ = JSON.stringify(left);
    const right_ = JSON.stringify(right);
    const key = left_ + "\u0000" + right_ + "\u0000" + countdown(target - sec).length;
    const changed = key !== lastKey;
    if (changed) {
      // While the bar is on screen, a lesson that gives way to the next slides; when it first
      // appears, it is simply there.
      const slide = shown && lastKey !== "";
      const [oldLeft, oldRight] = lastKey.split("\u0000");
      lastKey = key;
      if (left_ !== oldLeft) fillSide(nowEl, left, slide);
      if (right_ !== oldRight) fillSide(nextEl, right, slide);
    }
    const tag = cur ? t.statusUntilEnd : t.statusUntilStart;
    if (tag !== lastTag) {
      slideText(countTag, tag, shown && lastTag ? "up" : null);
      lastTag = tag;
    }
    setShown(true);
    const remain = Math.max(0, Math.ceil(target - sec));
    clock.set(remain);
    clockText.textContent = countdown(remain);
    if (changed) {
      fit();
      // Sliding text takes its new width as it goes, so the sides are measured again once it
      // is in place.
      clearTimeout(refit);
      refit = setTimeout(fit, 1200);
    }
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
  // The sliding text is not needed for the first view: it loads once the browser is idle.
  const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 500));
  idle(loadSliding);

  return { update: loop };
}
