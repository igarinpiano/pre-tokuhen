// The three views: timeline (subjects × periods), week and day.
import { lang, t } from "./i18n.js";
import {
  addDays,
  formatLong,
  formatMedium,
  formatShort,
  mondayOf,
  todayISO,
  weekday,
} from "./format.js";
import { icons } from "./icons.js";

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const periodLabel = (periods) =>
  periods.length === 1 ? String(periods[0]) : `${periods[0]}–${periods[periods.length - 1]}`;

const keyName = (model, keys, by) => {
  const label = model.keysLabel(keys, by);
  if (lang === "ja") return by === "class" ? `${label}組` : label;
  return by === "class" ? `Cl. ${label}` : label;
};

function subjectBlock(model, item, sel, { showRoom = true } = {}) {
  const l = model.label(item.subject, sel);
  return `
    <span class="subj-name">${esc(l.name)}</span>
    ${l.detail ? `<span class="subj-detail">${esc(l.detail)}</span>` : ""}
    ${showRoom && item.room ? `<span class="subj-room">${esc(t.room(item.room))}</span>` : ""}
    ${item.changed ? `<span class="badge-changed" title="${esc(t.changedNote)}">${esc(t.changed)}</span>` : ""}`;
}

function groupedList(model, resolved, by, sel) {
  return `<ul class="groups">${resolved.items
    .map((item) => {
      const l = model.label(item.subject, sel);
      return `<li class="g-${l.group}${item.changed ? " is-changed" : ""}">
        <span class="group-keys">${esc(keyName(model, item.keys, by))}</span>
        <span class="group-subj">${esc(l.name)}${item.changed ? ` <span class="badge-changed">${esc(t.changed)}</span>` : ""}</span>
      </li>`;
    })
    .join("")}</ul>`;
}

function eventCard(ev, compact = false) {
  return `<div class="event-card${compact ? " is-compact" : ""}">
    <strong class="event-title">${esc(ev[lang])}</strong>
    ${ev.note ? `<p class="event-note">${esc(ev.note[lang])}</p>` : ""}
  </div>`;
}

// Start and end of a lesson, in the top-left and bottom-left corners of its box.
const slotTimes = (times) =>
  times
    ? { start: `<span class="slot-time is-start">${esc(times[0])}</span>`, end: `<span class="slot-time is-end">${esc(times[1])}</span>` }
    : { start: "", end: "" };
const timeAttrs = (date, times) => (times ? ` data-date="${date}" data-s="${times[0]}" data-e="${times[1]}"` : "");

const toMin = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/* ---------------- Now line ---------------- */

// A red line at the current time on today's lessons. It moves through each lesson as the
// lesson goes on and waits in the space between lessons during breaks, so it is somewhere
// on the day from midnight to midnight. `measure` returns the lessons in container pixels:
// { segs: [{ s, e, a, b }] (minutes; start and end edge along the axis), from, size }.
function nowLine(container, axis, measure) {
  const line = document.createElement("div");
  line.className = `now-line now-${axis}`;
  line.setAttribute("aria-hidden", "true");
  line.hidden = true;
  container.append(line);

  const update = () => {
    const m = measure();
    if (!m || !m.segs.length) {
      line.hidden = true;
      return;
    }
    const segs = m.segs.sort((x, y) => x.s - y.s);
    const n = new Date();
    const t = n.getHours() * 60 + n.getMinutes() + n.getSeconds() / 60;
    // Half the usual space between lessons, for the line's place before and after the day.
    const gaps = segs.slice(1).map((g, i) => g.a - segs[i].b).filter((g) => g > 0);
    const half = (gaps.length ? Math.min(...gaps) : 6) / 2;
    let pos = segs[segs.length - 1].b + half;
    if (t < segs[0].s) pos = segs[0].a - half;
    else {
      for (let i = 0; i < segs.length; i++) {
        const g = segs[i];
        if (t < g.e) {
          pos = t < g.s ? (segs[i - 1].b + g.a) / 2 : g.a + ((t - g.s) / (g.e - g.s)) * (g.b - g.a);
          break;
        }
      }
    }
    line.hidden = false;
    if (axis === "y") {
      line.style.transform = `translateY(${pos}px)`;
      line.style.left = `${m.from}px`;
      line.style.width = `${m.size}px`;
    } else {
      line.style.transform = `translateX(${pos}px)`;
      line.style.top = `${m.from}px`;
      line.style.height = `${m.size}px`;
    }
    // Glide from one place to the next, but not from the corner on first showing.
    if (!line.classList.contains("is-placed")) requestAnimationFrame(() => line.classList.add("is-placed"));
  };

  const ro = new ResizeObserver(update);
  ro.observe(container);
  update();
  return {
    update,
    destroy() {
      ro.disconnect();
      line.remove();
    },
  };
}

// Edges of an element along an axis, relative to the container.
function edges(el, base, axis) {
  const r = el.getBoundingClientRect();
  return axis === "y" ? [r.top - base.top, r.bottom - base.top] : [r.left - base.left, r.right - base.left];
}

// Lessons marked with data-s/data-e (week cells, day slots) as now-line segments.
function markedSegments(container, selector) {
  const els = [...container.querySelectorAll(selector)];
  if (!els.length) return null;
  const base = container.getBoundingClientRect();
  const segs = els.map((el) => {
    const [a, b] = edges(el, base, "y");
    return { s: toMin(el.dataset.s), e: toMin(el.dataset.e), a, b };
  });
  const [from, to] = edges(els[0], base, "x");
  return { segs, from, size: to - from };
}

/* ---------------- Timeline ---------------- */

export function renderTimeline(root, ctx) {
  const { model, sel } = ctx;
  if (!sel.class || !sel.division) {
    root.innerHTML = `<div class="empty-state"><p>${esc(t.pickToSee)}</p></div>`;
    // Nothing to scroll or highlight; the date strip follows the picked date on its own.
    return { empty: true, mark() {}, scrollTo() {}, destroy() {} };
  }

  const rows = model.personalSubjects(sel);
  const today = todayISO();
  const blocks = []; // {type:'day'|'event'|'gap', date|dates}
  let gap = [];
  const flushGap = () => {
    if (!gap.length) return;
    const weekdayOff = gap.some((d) => !model.isWeekend(d));
    blocks.push({ type: "gap", dates: gap, labeled: weekdayOff, long: gap.length > 5 });
    gap = [];
  };
  for (let d = model.first; d <= model.last; d = addDays(d, 1)) {
    if (!model.hasEntry(d)) {
      gap.push(d);
      continue;
    }
    flushGap();
    blocks.push({ type: model.event(d) ? "event" : "day", date: d });
  }
  flushGap();

  const cols = ["var(--label-w)"];
  let col = 2;
  for (const b of blocks) {
    b.col = col;
    if (b.type === "gap") {
      cols.push(b.labeled ? "var(--gap-wide)" : "var(--gap-thin)");
      col += 1;
    } else {
      cols.push("repeat(6, var(--pw))");
      col += 6;
    }
  }
  const lastRow = rows.length + 3;
  let todayBlock = -1; // index of today's block, for the now line
  let todaySlots = [];
  const rowIndex = Object.fromEntries(rows.map((id, i) => [id, i + 3]));

  const parts = [];
  parts.push(`<div class="tl-corner" style="grid-row:1/3;grid-column:1"></div>`);
  rows.forEach((id, i) => {
    const l = model.label(id, sel);
    const full = l.detail ? `${l.name} (${l.detail})` : l.name;
    parts.push(`<div class="tl-label g-${l.group}" style="grid-row:${i + 3};grid-column:1" title="${esc(full)}">
      <span class="tl-label-name">${esc(l.abbr)}</span>
      ${l.detailAbbr ? `<span class="tl-label-detail">${esc(l.detailAbbr)}</span>` : ""}
    </div>`);
  });

  blocks.forEach((b, bi) => {
    if (b.type === "gap") {
      const label = b.labeled ? (b.long ? t.winterBreak : t.holiday) : "";
      parts.push(`<div class="tl-gap${b.labeled ? " is-labeled" : ""}" style="grid-row:1/${lastRow};grid-column:${b.col}">
        ${label ? `<span>${esc(label)}</span>` : ""}</div>`);
      return;
    }
    const d = b.date;
    const span = `${b.col}/${b.col + 6}`;
    const isToday = d === today;
    const past = d < today ? " is-past" : "";
    const type = model.dayType(d);
    parts.push(`<button type="button" class="tl-date${isToday ? " is-today" : ""}${past}" data-day="${bi}" data-date="${d}" style="grid-row:1;grid-column:${span}">
      ${esc(formatShort(d))}${type ? ` <span class="daytype">${esc(type)}</span>` : ""}</button>`);
    parts.push(`<div class="tl-bg${isToday ? " is-today" : ""}" data-day="${bi}" style="grid-row:3/${lastRow};grid-column:${span}"></div>`);

    if (b.type === "event") {
      const ev = model.event(d);
      parts.push(`<div class="tl-periods${isToday ? " is-today" : ""}" data-day="${bi}" style="grid-row:2;grid-column:${span}"></div>`);
      parts.push(`<div class="tl-event${past}" data-day="${bi}" style="grid-row:3/${lastRow};grid-column:${span}">
        <span>${esc(ev[lang])}</span></div>`);
      return;
    }
    if (isToday && !ctx.noNow) {
      todayBlock = bi;
      todaySlots = model.day(d).slots.map((sl) => ({ periods: sl.periods, times: model.times(d, sl.periods) })).filter((x) => x.times);
    }
    for (let p = 1; p <= 6; p++) {
      parts.push(`<div class="tl-period${p === 1 ? " is-first" : ""}${isToday ? " is-today" : ""}" data-day="${bi}" style="grid-row:2;grid-column:${b.col + p - 1}">${p}</div>`);
    }
    for (const slot of model.day(d).slots) {
      const r = model.resolve(slot, sel);
      const item = r.items[0];
      const row = rowIndex[item.subject];
      if (!row) continue;
      const l = model.label(item.subject, sel);
      const c0 = b.col + slot.periods[0] - 1;
      const title = `${formatMedium(d)} ${t.period(periodLabel(slot.periods))}: ${l.name}${l.detail ? ` (${l.detail})` : ""}${item.changed ? ` — ${t.changed}` : ""}`;
      parts.push(`<div class="tl-cell g-${l.group}${item.changed ? " is-changed" : ""}${past}" data-day="${bi}" title="${esc(title)}"
        style="grid-row:${row};grid-column:${c0}/${c0 + slot.periods.length}">${esc(l.short)}</div>`);
    }
  });

  root.innerHTML = `
    <div class="view-head">
      <h2 class="view-title tl-range" aria-live="polite"></h2>
      <div class="stepper">
        <button type="button" class="icon-btn" data-step="-1" aria-label="${esc(t.prevWeek)}">${icons.left()}</button>
        <button type="button" class="icon-btn" data-step="1" aria-label="${esc(t.nextWeek)}">${icons.right()}</button>
      </div>
    </div>
    <div class="tl-scroll" tabindex="0" aria-label="${esc(t.viewTimeline)}">
      <div class="tl-grid" style="grid-template-columns:${cols.join(" ")};grid-template-rows:var(--h1) var(--h2) repeat(${rows.length}, var(--rh))">${parts.join("")}</div>
    </div>
    <style class="tl-hover-style"></style>`;

  const scroller = root.querySelector(".tl-scroll");
  const grid = root.querySelector(".tl-grid");
  // Today's lessons run along the period columns; the line spans the subject rows.
  const now =
    todaySlots.length > 0
      ? nowLine(grid, "x", () => {
          const base = grid.getBoundingClientRect();
          const heads = [...grid.querySelectorAll(`.tl-period[data-day="${todayBlock}"]`)];
          const bg = grid.querySelector(`.tl-bg[data-day="${todayBlock}"]`);
          if (heads.length !== 6 || !bg) return null;
          const segs = todaySlots.map(({ periods, times }) => ({
            s: toMin(times[0]),
            e: toMin(times[1]),
            a: edges(heads[periods[0] - 1], base, "x")[0],
            b: edges(heads[periods[periods.length - 1] - 1], base, "x")[1],
          }));
          const [from, to] = edges(bg, base, "y");
          return { segs, from, size: to - from };
        })
      : null;
  const hoverStyle = root.querySelector(".tl-hover-style");
  const headers = [...root.querySelectorAll(".tl-date")];
  let hovered = null;
  // `root` outlives this view, so its listeners are removed again in destroy().
  const listeners = new AbortController();
  const { signal } = listeners;

  root.addEventListener(
    "pointerover",
    (e) => {
      const el = e.target.closest("[data-day]");
      const day = el ? el.dataset.day : null;
      if (day === hovered) return;
      hovered = day;
      hoverStyle.textContent = day === null ? "" : `.tl-grid [data-day="${day}"]{--hov:inset 0 0 0 999px var(--hover-tint)}`;
    },
    { signal },
  );
  root.addEventListener(
    "pointerleave",
    () => {
      hovered = null;
      hoverStyle.textContent = "";
    },
    { signal },
  );
  root.addEventListener(
    "click",
    (e) => {
      const h = e.target.closest(".tl-date");
      if (h) ctx.onOpenDay(h.dataset.date);
    },
    { signal },
  );

  // With ?vimium=1 the page itself scrolls sideways (header and subject column stay put).
  // Vimium only scrolls the page or vertical scroll areas, so this is what lets its h/l keys
  // move the timeline. By default the timeline keeps its own scroll area.
  const pageScroll = Boolean(ctx.pageScroll);
  const docEl = document.documentElement;
  docEl.classList.toggle("tl-page-scroll", pageScroll);
  const setViewportWidth = () => docEl.style.setProperty("--vw", `${docEl.clientWidth}px`);
  if (pageScroll) setViewportWidth();

  const pos = {
    left: () => (pageScroll ? window.scrollX : scroller.scrollLeft),
    width: () => (pageScroll ? docEl.clientWidth : scroller.clientWidth),
    max: () => (pageScroll ? docEl.scrollWidth : scroller.scrollWidth),
    right: () => (pageScroll ? docEl.clientWidth : scroller.getBoundingClientRect().right),
    // To an absolute position, never by a distance: a new glide that starts while the last one
    // is still moving would otherwise be measured from the wrong place (Safari adds the distance
    // to where the last glide was heading), and the timeline would stop past the date.
    to: (x, smooth) => (pageScroll ? window : scroller).scrollTo({ left: x, behavior: smooth ? "smooth" : "auto" }),
  };
  const labelRight = () => root.querySelector(".tl-label")?.getBoundingClientRect().right || 0;

  let raf = 0;
  const rangeTitle = root.querySelector(".tl-range");
  const prevBtn = root.querySelector('[data-step="-1"]');
  const nextBtn = root.querySelector('[data-step="1"]');
  let firstVisible = model.first;
  let aimDate = null; // the date being glided to, if any
  // Week steps, so the timeline can also be moved with buttons. Steps taken during a glide
  // count from where it is going.
  const target = (dir, count = 1) => {
    let d = aimDate || firstVisible;
    for (let i = 0; i < count; i++) d = model.stepWeek(d, dir);
    return d;
  };
  root.querySelector(".stepper").addEventListener("click", (e) => {
    const b = e.target.closest("[data-step]");
    if (b) ctx.onSelect(target(Number(b.dataset.step)));
  });

  // While the timeline glides to a date picked with the buttons or keys, the days it passes
  // are not reported to the app: it would take the first of them as the selected date instead.
  let aim = null; // scroll position being glided to
  let aimTimer = 0;
  const stopAim = () => {
    aim = null;
    aimDate = null;
    clearTimeout(aimTimer);
  };
  // A glide that ended (or gave up) somewhere else is put right, rather than the date shown
  // there being taken as the selected one.
  const landAim = () => {
    if (aim === null) return;
    if (Math.abs(pos.left() - aim) > 1) pos.to(aim, false);
    stopAim();
    report();
  };
  // The user taking over the scroll ends the glide.
  for (const type of ["wheel", "pointerdown", "touchstart"]) {
    (pageScroll ? window : scroller).addEventListener(type, stopAim, { passive: true, signal });
  }

  // The day headers whose middle is on screen once the timeline has scrolled `shift` px further.
  const visibleAt = (shift) => {
    const left = labelRight();
    const right = pos.right();
    return headers.filter((h) => {
      const r = h.getBoundingClientRect();
      const mid = r.left - shift + r.width / 2;
      return mid >= left && mid <= right;
    });
  };

  const report = () => {
    if (aim !== null && Math.abs(pos.left() - aim) <= 1) stopAim();
    const gliding = aim !== null;
    const visible = visibleAt(0);
    if (!visible.length) return;
    const a = visible[0].dataset.date;
    const b = visible[visible.length - 1].dataset.date;
    firstVisible = a;
    rangeTitle.textContent = a === b ? formatMedium(a) : `${formatMedium(a)} – ${formatMedium(b)}`;
    prevBtn.disabled = pos.left() <= 0;
    nextBtn.disabled = pos.left() + pos.width() >= pos.max() - 1;
    if (!gliding) ctx.onVisibleRange(a, b);
  };
  const onScroll = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(report);
  };
  const scrollTarget = pageScroll ? window : scroller;
  scrollTarget.addEventListener("scroll", onScroll, { passive: true });
  scrollTarget.addEventListener("scrollend", landAim, { passive: true, signal });
  const onResize = () => {
    if (pageScroll) setViewportWidth();
    onScroll();
  };
  window.addEventListener("resize", onResize);
  const ro = new ResizeObserver(onScroll);
  ro.observe(scroller);

  return {
    scrollTo(date, smooth = false) {
      const h = headers.find((x) => x.dataset.date >= date) || headers[headers.length - 1];
      if (!h) return;
      const dest = Math.max(0, Math.min(pos.max() - pos.width(), pos.left() + h.getBoundingClientRect().left - labelRight()));
      stopAim();
      if (smooth) {
        aim = dest;
        aimDate = date;
        // In case the glide never quite arrives (and for browsers without "scrollend").
        aimTimer = setTimeout(landAim, 1500);
        // The days passed on the way are not reported, so the scrubber is shown where the glide
        // ends now: otherwise, while a drag on the scrubber keeps starting new glides, its range
        // would stay on the old days until the pointer stops.
        const ahead = visibleAt(dest - pos.left());
        if (ahead.length) ctx.onAimRange?.(ahead[0].dataset.date, ahead[ahead.length - 1].dataset.date);
      }
      pos.to(dest, smooth);
      requestAnimationFrame(report);
    },
    // Week steps for other controls (the XP theme's taskbar and keys).
    target,
    step(dir, count = 1) {
      ctx.onSelect(target(dir, count));
    },
    canStep(dir) {
      return !(dir < 0 ? prevBtn : nextBtn).disabled;
    },
    mark(date) {
      headers.forEach((h) => h.classList.toggle("is-selected", h.dataset.date === date));
    },
    now,
    destroy() {
      now?.destroy();
      stopAim();
      listeners.abort();
      ro.disconnect();
      scrollTarget.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      if (pageScroll) {
        docEl.classList.remove("tl-page-scroll");
        window.scrollTo({ left: 0, top: window.scrollY });
      }
    },
  };
}

/* ---------------- Week ---------------- */

export function weekRange(model, date) {
  const mon = mondayOf(date);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(mon, i);
    if (d > model.last) break;
    if (i >= 5 && !model.hasEntry(d)) continue;
    days.push(d);
  }
  return days;
}

export function renderWeek(root, ctx) {
  const { model, sel, date } = ctx;
  const days = weekRange(model, date);
  const today = todayISO();
  const parts = [];
  // A thin SHR row goes after the period it follows (0: before period 1), for each place an SHR
  // has in this week. rowOf(p) is the grid row of period p, shrRow(k) that of the SHR after k.
  const shrAt = [...new Set(days.map((d) => (model.event(d) ? null : model.shrAfter(d))).filter((k) => k !== null))].sort((a, b) => a - b);
  const before = (p) => shrAt.filter((k) => k < p).length;
  const rowOf = (p) => 1 + p + before(p);
  const shrRow = (k) => 2 + k + before(k);
  const last = 2 + 6 + shrAt.length; // the line after the last row
  const rows = ["auto"];
  for (let r = 2; r < last; r++) rows.push(shrAt.some((k) => shrRow(k) === r) ? "auto" : "var(--wk-row)");
  parts.push(`<div class="wk-corner" style="grid-row:1;grid-column:1"></div>`);
  for (let p = 1; p <= 6; p++) {
    parts.push(`<div class="wk-period" style="grid-row:${rowOf(p)};grid-column:1">${p}</div>`);
  }
  for (const k of shrAt) parts.push(`<div class="wk-period is-shr" style="grid-row:${shrRow(k)};grid-column:1" title="${esc(t.shr)}">${esc(t.shrTag)}</div>`);
  days.forEach((d, i) => {
    const c = i + 2;
    parts.push(`<div class="wk-colbg${d === date ? " is-selected" : ""}" style="grid-row:1/${last};grid-column:${c}" aria-hidden="true"></div>`);
  });
  days.forEach((d, i) => {
    const c = i + 2;
    const type = model.dayType(d);
    const cls = ["wk-date"];
    const past = d < today ? " is-past" : "";
    if (d === today) cls.push("is-today");
    if (past) cls.push("is-past");
    if (d === date) cls.push("is-selected");
    parts.push(`<button type="button" class="${cls.join(" ")}" data-date="${d}" ${d === date ? 'aria-current="date"' : ""} style="grid-row:1;grid-column:${c}">
      <span>${esc(formatShort(d))}</span>${type ? `<span class="daytype">${esc(type)}</span>` : ""}</button>`);
    const ev = model.event(d);
    if (ev) {
      parts.push(`<div class="wk-event${past}" style="grid-row:2/${last};grid-column:${c}">${eventCard(ev, true)}</div>`);
      return;
    }
    if (!model.hasEntry(d)) {
      parts.push(`<div class="wk-off${past}" style="grid-row:2/${last};grid-column:${c}"><span>${esc(t.noClasses)}</span></div>`);
      return;
    }
    const shr = model.shr(d);
    if (shr) {
      const label = `${t.shr} ${shr[0]}–${shr[1]}`;
      parts.push(`<div class="wk-cell wk-shr g-other${past}" style="grid-row:${shrRow(model.shrAfter(d))};grid-column:${c}" aria-label="${esc(label)}" title="${esc(label)}"${timeAttrs(d, shr)}>
        <span class="slot-time">${esc(shr[0])}–${esc(shr[1])}</span></div>`);
    }
    for (const slot of model.day(d).slots) {
      const r = model.resolve(slot, sel);
      const rows = `${rowOf(slot.periods[0])}/${rowOf(slot.periods[slot.periods.length - 1]) + 1}`;
      const times = model.times(d, slot.periods);
      const tm = slotTimes(times);
      const attrs = `style="grid-row:${rows};grid-column:${c}"${timeAttrs(d, times)}`;
      if (r.single) {
        const item = r.items[0];
        const l = model.label(item.subject, sel);
        parts.push(`<div class="wk-cell g-${l.group}${item.changed ? " is-changed" : ""}${past}" ${attrs}>
          ${tm.start}${subjectBlock(model, item, sel, { showRoom: false })}${tm.end}</div>`);
      } else {
        parts.push(`<div class="wk-cell is-multi${past}" ${attrs}>${tm.start}${groupedList(model, r, slot.by, sel)}${tm.end}</div>`);
      }
    }
  });

  const label = `${formatMedium(days[0])} – ${formatMedium(days[days.length - 1])}`;
  root.innerHTML = `
    <div class="view-head">
      <h2 class="view-title">${esc(label)}</h2>
      <div class="view-actions">
      <button type="button" class="icon-btn print-btn" data-print aria-label="${esc(t.print)}" title="${esc(t.print)}">${icons.print()}</button>
      <button type="button" class="icon-btn wallpaper-btn" data-wallpaper aria-label="${esc(t.wallpaper)}" title="${esc(t.wallpaper)}">${icons.image()}</button>
      <div class="stepper">
        <button type="button" class="icon-btn" data-step="-1" aria-label="${esc(t.prevWeek)}" ${mondayOf(date) <= model.first ? "disabled" : ""}>${icons.left()}</button>
        <button type="button" class="icon-btn" data-step="1" aria-label="${esc(t.nextWeek)}" ${addDays(mondayOf(date), 7) > model.last ? "disabled" : ""}>${icons.right()}</button>
      </div>
      </div>
    </div>
    <div class="wk-scroll">
      <div class="wk-grid" style="grid-template-columns:var(--wk-period-w) repeat(${days.length}, minmax(var(--wk-col-min), 1fr));grid-template-rows:${rows.join(" ")}">${parts.join("")}</div>
    </div>`;

  root.querySelector(".stepper").addEventListener("click", (e) => {
    const b = e.target.closest("[data-step]");
    if (b) ctx.onSelect(model.stepWeek(date, Number(b.dataset.step)));
  });
  root.querySelector("[data-print]").addEventListener("click", () => ctx.onPrint?.());
  root.querySelector("[data-wallpaper]").addEventListener("click", () => ctx.onWallpaper?.());
  const grid = root.querySelector(".wk-grid");
  grid.addEventListener("click", (e) => {
    const h = e.target.closest(".wk-date");
    if (h) ctx.onOpenDay(h.dataset.date);
  });
  // The now line runs down today's column only.
  const now = !ctx.noNow && days.includes(today) ? nowLine(grid, "y", () => markedSegments(grid, `.wk-cell[data-date="${today}"]`)) : null;
  return { range: [days[0], days[days.length - 1]], now };
}

/* ---------------- Day ---------------- */

export function renderDay(root, ctx) {
  const { model, sel, date } = ctx;
  const type = model.dayType(date);
  const ev = model.event(date);
  const entry = model.day(date);
  const isToday = date === todayISO();
  let body = "";

  if (ev) {
    body = eventCard(ev);
  } else if (!entry) {
    const next = model.nextEntry(date);
    body = `<div class="empty-state"><p>${esc(t.noClasses)}</p>
      ${next > date ? `<button type="button" class="text-btn" data-go="${next}">${esc(t.nextSchoolDay)}: ${esc(formatMedium(next))}</button>` : ""}</div>`;
  } else {
    const items = entry.slots.map((slot) => {
      const r = model.resolve(slot, sel);
      const times = model.times(date, slot.periods);
      const tm = slotTimes(times);
      const pl = periodLabel(slot.periods);
      const label = times ? `${t.period(pl)} ${times[0]}–${times[1]}` : t.period(pl);
      const head = `<div class="day-side">${tm.start}<div class="day-period"><span class="day-period-num">${esc(pl)}</span></div>${tm.end}</div>`;
      const attrs = `aria-label="${esc(label)}"${timeAttrs(date, times)}`;
      if (r.single) {
        const item = r.items[0];
        const l = model.label(item.subject, sel);
        return `<li class="day-slot g-${l.group}${item.changed ? " is-changed" : ""}${slot.periods.length > 1 ? " is-double" : ""}"
          ${attrs}>${head}<div class="day-subject">${subjectBlock(model, item, sel)}</div></li>`;
      }
      return `<li class="day-slot is-multi${slot.periods.length > 1 ? " is-double" : ""}" ${attrs}>
        ${head}<div class="day-subject">${groupedList(model, r, slot.by, sel)}</div></li>`;
    });
    // The SHR goes in after the lessons that end before it.
    const shr = model.shr(date);
    if (shr) {
      const k = model.shrAfter(date);
      const at = entry.slots.filter((slot) => slot.periods[slot.periods.length - 1] <= k).length;
      items.splice(at, 0, `<li class="day-slot day-shr g-other" aria-label="${esc(`${t.shr} ${shr[0]}–${shr[1]}`)}"${timeAttrs(date, shr)}>
        <div class="day-side"><span class="slot-time">${esc(shr[0])}–${esc(shr[1])}</span></div>
        <div class="day-subject"><span class="subj-name">${esc(t.shr)}</span></div></li>`);
    }
    body = `<ol class="day-list">${items.join("")}</ol>`;
  }

  root.innerHTML = `
    <div class="view-head">
      <h2 class="view-title">${esc(formatLong(date))}${type ? ` <span class="daytype">${esc(type)}</span>` : ""}${isToday ? ` <span class="today-pill">${esc(t.today)}</span>` : ""}</h2>
      <div class="view-actions">
      <button type="button" class="icon-btn print-btn" data-print aria-label="${esc(t.print)}" title="${esc(t.print)}">${icons.print()}</button>
      <button type="button" class="icon-btn wallpaper-btn" data-wallpaper aria-label="${esc(t.wallpaper)}" title="${esc(t.wallpaper)}">${icons.image()}</button>
      <div class="stepper">
        <button type="button" class="icon-btn" data-step="-1" aria-label="${esc(t.prevDay)}" ${date <= model.first ? "disabled" : ""}>${icons.left()}</button>
        <button type="button" class="icon-btn" data-step="1" aria-label="${esc(t.nextDay)}" ${date >= model.last ? "disabled" : ""}>${icons.right()}</button>
      </div>
      </div>
    </div>
    <div class="day-body${date < todayISO() ? " is-past" : ""}">${body}</div>`;

  root.querySelector(".stepper").addEventListener("click", (e) => {
    const b = e.target.closest("[data-step]");
    if (b) ctx.onSelect(model.stepEntry(date, Number(b.dataset.step)));
  });
  root.querySelector("[data-go]")?.addEventListener("click", (e) => ctx.onSelect(e.currentTarget.dataset.go));
  root.querySelector("[data-print]").addEventListener("click", () => ctx.onPrint?.());
  root.querySelector("[data-wallpaper]").addEventListener("click", () => ctx.onWallpaper?.());
  const list = root.querySelector(".day-list");
  const now = isToday && list && !ctx.noNow ? nowLine(list, "y", () => markedSegments(list, ".day-slot[data-s]")) : null;
  return { range: [date, date], now };
}

export { weekday };
