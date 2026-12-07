// The Time Machine-like strip: one tick per calendar day. Ticks near the pointer
// rise along a bell curve; the range on screen and today are colored.
import { lang, t } from "./i18n.js";
import { daysBetween, formatMedium, formatMonth, parseISO, todayISO } from "./format.js";
import { createSliding, load as loadSliding } from "./slide.js";

export function createScrubber(root, { model, days, onPick }) {
  const n = days.length;
  const today = todayISO();
  const nearestEntry = (date) => {
    let best = model.dates[0];
    let bestDist = Infinity;
    for (const d of model.dates) {
      const dist = Math.abs(daysBetween(date, d));
      if (dist < bestDist || (dist === bestDist && d > best)) {
        best = d;
        bestDist = dist;
      }
    }
    return best;
  };

  const kindOf = (date) => {
    if (model.event(date)) return "event";
    if (model.hasEntry(date)) return "school";
    return "off";
  };

  root.innerHTML = `
    <div class="scrub-bubble" aria-hidden="true" hidden><span class="scrub-bubble-text"></span></div>
    <div class="scrub-bubble scrub-measure" aria-hidden="true"></div>
    ${days.includes(today) ? `<span class="scrub-today" aria-hidden="true">${t.today}</span>` : ""}
    <div class="scrub-track">
      <div class="scrub-range"></div>
      ${days
        .map((d, i) => {
          const cls = ["tick", `tick-${kindOf(d)}`];
          if (d === today) cls.push("tick-today");
          if (parseISO(d).getDay() === 1) cls.push("tick-monday");
          return `<span class="${cls.join(" ")}" data-i="${i}"></span>`;
        })
        .join("")}
    </div>
    <div class="scrub-labels" aria-hidden="true">
      ${days
        .map((d, i) => {
          const nextStart = days.findIndex((x, j) => j > 0 && parseISO(x).getDate() === 1);
          const isMonthStart = (i === 0 && (nextStart === -1 || nextStart > 4)) || (i > 0 && parseISO(d).getDate() === 1);
          const parts = [];
          if (isMonthStart) parts.push(`<span class="scrub-month" style="left:${((i + 0.5) / n) * 100}%">${formatMonth(d)}</span>`);
          return parts.join("");
        })
        .join("")}
    </div>`;

  root.setAttribute("role", "slider");
  root.setAttribute("tabindex", "0");
  root.setAttribute("aria-label", t.pickDate);

  const track = root.querySelector(".scrub-track");
  const ticks = [...root.querySelectorAll(".tick")];
  const bubble = root.querySelector(".scrub-bubble");
  // An invisible copy of the bubble, to measure the width it is going to have: the sliding
  // text takes its new width over the slide, so the bubble's own width lags behind.
  const measure = root.querySelector(".scrub-measure");
  // The date slides as the pointer moves: up towards later days, down towards earlier ones.
  const bubbleText = createSliding(bubble.firstElementChild, { type: "string" });
  let bubbleIndex = null;
  const todayLabel = root.querySelector(".scrub-today");
  const range = root.querySelector(".scrub-range");
  let selected = null;
  let dragging = false;
  let lastPicked = null;
  let raf = 0;

  const indexAt = (clientX) => {
    const r = track.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * n - 0.5;
  };

  const describe = (date) => {
    const ev = model.event(date);
    if (ev) return `${formatMedium(date)} · ${ev[lang]}`;
    return formatMedium(date);
  };

  function swell(pos) {
    const sigma = Math.max(1.4, n / 34);
    ticks.forEach((tick, i) => {
      const d = i - pos;
      const s = 1 + 1.5 * Math.exp(-(d * d) / (2 * sigma * sigma));
      tick.style.setProperty("--s", s.toFixed(3));
    });
    const i = Math.max(0, Math.min(n - 1, Math.round(pos)));
    ticks.forEach((tick, j) => tick.classList.toggle("is-hover", j === i));
    bubble.hidden = false;
    const text = describe(days[i]);
    bubbleText.set(text, bubbleIndex === null || i === bubbleIndex ? null : i > bubbleIndex ? "up" : "down");
    bubbleIndex = i;
    loadSliding();
    const r = track.getBoundingClientRect();
    const rootR = root.getBoundingClientRect();
    const x = r.left - rootR.left + ((i + 0.5) / n) * r.width;
    // Kept inside the strip at the width the bubble ends at, so a date that grows longer (an
    // event's name) can't push it past the edge of the screen while it slides in.
    measure.textContent = text;
    const w = Math.max(bubble.offsetWidth, measure.offsetWidth) + 4;
    const clamped = Math.max(w / 2, Math.min(rootR.width - w / 2, x));
    bubble.style.left = `${clamped}px`;
    bubble.style.setProperty("--tail", `${x - clamped}px`);
  }

  // Center the today label over its tick, measured against the track rather than the
  // strip (on phones the strip has side padding), and keep it inside the strip at the ends.
  function placeToday() {
    if (!todayLabel) return;
    const r = track.getBoundingClientRect();
    const rootR = root.getBoundingClientRect();
    if (!r.width) return;
    const x = r.left - rootR.left + ((days.indexOf(today) + 0.5) / n) * r.width;
    const w = todayLabel.offsetWidth;
    const edge = w / 2 + 2;
    todayLabel.style.left = `${Math.max(edge, Math.min(rootR.width - edge, x))}px`;
  }
  placeToday();
  if (todayLabel) new ResizeObserver(placeToday).observe(root);
  document.fonts?.ready.then(placeToday);

  function settle() {
    ticks.forEach((tick) => {
      tick.style.removeProperty("--s");
      tick.classList.remove("is-hover");
    });
    bubble.hidden = true;
    bubbleText.reset(); // the next time it shows, it starts from where the pointer is
    bubbleIndex = null;
  }

  function pickAt(clientX) {
    const i = Math.max(0, Math.min(n - 1, Math.round(indexAt(clientX))));
    const date = nearestEntry(days[i]);
    if (date !== lastPicked) {
      lastPicked = date;
      onPick(date);
    }
  }

  // On a touch screen the strip sits on the bottom edge, where the swipe up to the Home
  // Screen (or the app switcher) starts too. So a touch only picks a date once it is clearly a
  // sideways drag, or a tap that ends where it began; a mostly upward swipe picks nothing.
  // If the app is sent to the background anyway soon after a touch picked a date, that pick is
  // undone, so the app comes back on the date it showed before.
  const SLOP = 8; // px a finger may wander before it counts as a drag
  let touch = null; // { id, x, y, before, intent: "pending" | "scrub" | "ignore" }
  let undo = null; // { date, until } for a touch pick that may have been a system swipe

  function startPicking(x) {
    dragging = true;
    pickAt(x);
  }

  root.addEventListener("pointermove", (e) => {
    if (touch && e.pointerId === touch.id && touch.intent === "pending") {
      const dx = e.clientX - touch.x;
      const dy = e.clientY - touch.y;
      if (Math.hypot(dx, dy) < SLOP) return;
      touch.intent = Math.abs(dx) > Math.abs(dy) ? "scrub" : "ignore";
      if (touch.intent === "ignore") {
        settle();
        return;
      }
    }
    if (touch && e.pointerId === touch.id && touch.intent === "ignore") return;
    const x = e.clientX;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      swell(indexAt(x));
      if (touch && touch.intent === "scrub" && !dragging) startPicking(x);
      else if (dragging) pickAt(x);
    });
  });
  root.addEventListener("pointerdown", (e) => {
    // Keyboard tools such as Vimium send synthetic clicks without a position.
    // Focus the strip instead, so the arrow keys move through the days.
    if (!e.isTrusted || !(e instanceof PointerEvent)) {
      root.focus();
      return;
    }
    lastPicked = null;
    undo = null;
    try {
      root.setPointerCapture(e.pointerId);
    } catch {
      /* capture is optional */
    }
    if (e.pointerType === "touch") {
      touch = { id: e.pointerId, x: e.clientX, y: e.clientY, before: selected, intent: "pending" };
      return;
    }
    touch = null;
    startPicking(e.clientX);
  });
  const end = () => {
    dragging = false;
  };
  root.addEventListener("pointerup", (e) => {
    if (touch && e.pointerId === touch.id) {
      cancelAnimationFrame(raf);
      // A tap picks where the finger lifted, and so does every drag: the last move may still
      // have been waiting for the next frame (cancelled above), so a quick slide to the end of
      // the strip would otherwise stop a few days short of it.
      if (touch.intent !== "ignore") pickAt(e.clientX);
      if (touch.intent !== "ignore" && lastPicked && lastPicked !== touch.before) {
        undo = { date: touch.before, until: Date.now() + 1500 };
      }
      touch = null;
      settle();
    } else if (dragging) {
      pickAt(e.clientX); // the mouse, likewise
    }
    end();
  });
  // The system took the touch over (a scroll, or a swipe to the Home Screen): put the date back.
  root.addEventListener("pointercancel", (e) => {
    if (touch && e.pointerId === touch.id) {
      if (lastPicked && touch.before && lastPicked !== touch.before) onPick(touch.before);
      touch = null;
    }
    end();
    settle();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    const back = touch ? (lastPicked && touch.intent !== "ignore" ? touch.before : null) : undo && Date.now() < undo.until ? undo.date : null;
    touch = null;
    undo = null;
    end();
    settle();
    if (back && back !== selected) onPick(back);
  });
  root.addEventListener("pointerleave", () => {
    if (!dragging && !touch) settle();
  });
  root.addEventListener("lostpointercapture", (e) => {
    if (touch && e.pointerId === touch.id) return; // pointerup or pointercancel handles it
    end();
    if (e.pointerType !== "mouse") settle();
  });

  root.addEventListener("keydown", (e) => {
    if (!selected) return;
    let next = null;
    if (e.key === "ArrowLeft") next = model.stepEntry(selected, -1);
    else if (e.key === "ArrowRight") next = model.stepEntry(selected, 1);
    else if (e.key === "Home") next = model.first;
    else if (e.key === "End") next = model.last;
    if (next) {
      e.preventDefault();
      onPick(next);
    }
  });

  return {
    // Highlight the dates currently shown in the view.
    setRange(start, end, sel) {
      selected = sel;
      const a = Math.max(0, daysBetween(days[0], start));
      const b = Math.min(n - 1, daysBetween(days[0], end));
      range.style.left = `${(a / n) * 100}%`;
      range.style.width = `${((b - a + 1) / n) * 100}%`;
      ticks.forEach((tick, i) => tick.classList.toggle("in-range", i >= a && i <= b));
      root.setAttribute("aria-valuetext", formatMedium(sel));
    },
  };
}
