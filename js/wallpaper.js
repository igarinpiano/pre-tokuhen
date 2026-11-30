// A PNG of the shown day or week, sized for this device's screen, to use as a wallpaper.
// Drawn straight onto a canvas in the page's current colors. On a phone the timetable sits
// between the lock screen's clock (top) and its buttons (bottom), in text large enough to read
// at a glance.
import { lang, t } from "./i18n.js";
import { formatLong, formatShort } from "./format.js";
import { weekRange } from "./views.js";

const MAX_SIDE = 4096;

// The screen in device pixels. Phones are always drawn upright, since their wallpapers are.
export function wallpaperSize() {
  const dpr = window.devicePixelRatio || 1;
  let w = window.screen?.width;
  let h = window.screen?.height;
  if (!(w > 0 && h > 0)) {
    w = window.innerWidth;
    h = window.innerHeight;
  }
  if (window.matchMedia("(pointer: coarse)").matches && w > h) [w, h] = [h, w];
  let W = w * dpr;
  let H = h * dpr;
  const k = Math.min(1, MAX_SIDE / Math.max(W, H));
  W = Math.round(W * k);
  H = Math.round(H * k);
  return { width: W, height: H };
}

/* ---------- Colors and type, read from the page ---------- */

function palette() {
  const root = getComputedStyle(document.documentElement);
  const v = (name) => root.getPropertyValue(name).trim();
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;left:-9999px;top:0;visibility:hidden";
  document.body.append(probe);
  const cache = {};
  const group = (g) => {
    if (!cache[g]) {
      probe.className = `wk-cell g-${g}`;
      const cs = getComputedStyle(probe);
      cache[g] = { fill: cs.backgroundColor, ink: cs.color };
    }
    return cache[g];
  };
  const colors = {
    bg: v("--bg") || "#fff",
    ink: v("--ink") || "#1d1d1f",
    muted: v("--muted") || "#6b6b70",
    surface: v("--surface") || "#f4f4f5",
    line: v("--line") || "#dedee1",
    today: v("--today") || "#df3640",
    group,
  };
  // Read every group now, so the probe can go.
  ["kokugo", "math", "english", "social", "science", "info", "pe", "other"].forEach(group);
  probe.remove();
  return colors;
}

const fontFamily = () => getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";

/* ---------- Text that fits a box ---------- */

// Words stay whole in Latin text; Japanese breaks between any two characters.
function wrap(ctx, text, maxW) {
  const tokens = String(text).match(/[A-Za-z0-9.,:'’()&+\/\-–]+\s*|\s+|./gu) || [];
  const lines = [];
  let line = "";
  const push = () => {
    if (line.trim()) lines.push(line.trim());
    line = "";
  };
  for (const tok of tokens) {
    if (ctx.measureText(line + tok).width <= maxW) {
      line += tok;
      continue;
    }
    if (line.trim()) push();
    if (ctx.measureText(tok).width <= maxW) {
      line = tok.trimStart();
      continue;
    }
    for (const ch of tok) {
      if (ctx.measureText(line + ch).width > maxW && line) push();
      line += ch;
    }
  }
  push();
  return lines;
}

// The largest size from `size` down to `min` at which the text fits in maxW × maxH, wrapped
// onto at most maxLines lines. Below `min` the last line is cut with an ellipsis.
function fit(ctx, text, { maxW, maxH, size, min, maxLines = 2, weight = 400, family, lh = 1.22 }) {
  let s = size;
  for (;;) {
    ctx.font = `${weight} ${s}px ${family}`;
    const room = Math.max(1, Math.min(maxLines, Math.floor(maxH / (s * lh))));
    const lines = wrap(ctx, text, maxW);
    if (lines.length <= room) return { size: s, lines, lh };
    if (s * 0.94 < min) {
      const kept = lines.slice(0, room);
      let last = kept[room - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
      kept[room - 1] = `${last}…`;
      return { size: s, lines: kept, lh };
    }
    s *= 0.94;
  }
}

function drawLines(ctx, f, x, y, { weight = 400, family, color, align = "left" }) {
  ctx.font = `${weight} ${f.size}px ${family}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  f.lines.forEach((l, i) => ctx.fillText(l, x, y + i * f.size * f.lh));
  return f.lines.length * f.size * f.lh;
}

const blockH = (f) => f.lines.length * f.size * f.lh;

// Whether `fit` placed the text without cutting it short or breaking a word in two.
function fitsWhole(ctx, f, text, maxW, family) {
  if (f.lines.join("").replace(/\s/g, "") !== String(text).replace(/\s/g, "")) return false;
  ctx.font = `700 ${f.size}px ${family}`;
  return (String(text).match(/[A-Za-z0-9.,:'’()&+\/\-–]+/g) || []).every((w) => ctx.measureText(w).width <= maxW);
}

function roundRect(ctx, x, y, w, h, r, fill, stroke) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else {
    // Safari before 16
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    if (stroke.dash) ctx.setLineDash(stroke.dash);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

const periodText = (periods) =>
  periods.length === 1 ? String(periods[0]) : `${periods[0]}–${periods[periods.length - 1]}`;

/* ---------- The picture ---------- */

export async function renderWallpaper({ model, sel, view, date, summary }) {
  await document.fonts?.ready;
  const { width: W, height: H } = wallpaperSize();
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const c = palette();
  const family = fontFamily();
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, W, H);

  // Where the timetable goes. Upright screens keep the top third for the lock screen's clock
  // and the bottom for its buttons and the Home bar; wide screens just keep a margin.
  const portrait = H >= W;
  const u = Math.min(W, H) / 100; // one hundredth of the short side
  let box;
  if (portrait) {
    const top = H * 0.34;
    const bottom = H * 0.13;
    box = { x: 6 * u, y: top, w: W - 12 * u, h: H - top - bottom };
  } else {
    const m = 7 * u;
    const w = view === "week" ? W - 2 * m : Math.min(W - 2 * m, (H - 2 * m) * 1.15);
    box = { x: (W - w) / 2, y: m, w, h: H - 2 * m };
  }

  // Heading: the date (or week), and who the timetable is for.
  const days = view === "week" ? weekRange(model, date) : [date];
  const title =
    view === "week" ? `${formatShort(days[0])} – ${formatShort(days[days.length - 1])}` : formatLong(date);
  const type = view === "week" ? "" : model.dayType(date);
  const titleF = fit(ctx, type ? `${title}  ${type}` : title, { maxW: box.w, maxH: 12 * u, size: 6.2 * u, min: 4 * u, maxLines: 1, weight: 700, family });
  let y = box.y;
  y += drawLines(ctx, titleF, box.x, y, { weight: 700, family, color: c.ink });
  if (summary) {
    const sumF = fit(ctx, summary, { maxW: box.w, maxH: 8 * u, size: 3.4 * u, min: 2.6 * u, maxLines: 1, family });
    y += 0.8 * u;
    y += drawLines(ctx, sumF, box.x, y, { family, color: c.muted });
  }
  y += 3.2 * u;
  const area = { x: box.x, y, w: box.w, h: box.y + box.h - y };

  if (view === "week") drawWeek(ctx, { model, sel, days, area, c, family, u });
  else drawDay(ctx, { model, sel, date, area, c, family, u });

  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png"),
  );
  return { blob, width: W, height: H };
}

function drawNote(ctx, text, { x, y, w, h }, c, family, u) {
  roundRect(ctx, x, y, w, h, 3 * u, null, { color: c.line, width: Math.max(2, 0.4 * u), dash: [1.6 * u, 1.2 * u] });
  const f = fit(ctx, text, { maxW: w - 4 * u, maxH: h - 4 * u, size: 4.6 * u, min: 2.4 * u, maxLines: 4, family });
  drawLines(ctx, f, x + w / 2, y + (h - blockH(f)) / 2, { family, color: c.muted, align: "center" });
}

function drawEvent(ctx, ev, { x, y, w, h }, c, family, u, { vertical = false } = {}) {
  roundRect(ctx, x, y, w, h, 3 * u, c.surface);
  const pad = Math.min(3.5 * u, w * 0.12);
  const tf = fit(ctx, ev[lang], { maxW: w - 2 * pad, maxH: h - 2 * pad, size: (vertical ? 3.6 : 5.4) * u, min: 2.2 * u, maxLines: vertical ? 8 : 3, weight: 700, family });
  let ty = y + pad;
  ty += drawLines(ctx, tf, x + pad, ty, { weight: 700, family, color: c.ink });
  if (ev.note && !vertical) {
    const nf = fit(ctx, ev.note[lang], { maxW: w - 2 * pad, maxH: y + h - pad - ty - u, size: 3.6 * u, min: 2.4 * u, maxLines: 6, family });
    drawLines(ctx, nf, x + pad, ty + 1.2 * u, { family, color: c.muted });
  }
}

/* One day: a row per lesson, as in the day view. */
function drawDay(ctx, { model, sel, date, area, c, family, u }) {
  const ev = model.event(date);
  if (ev) {
    drawEvent(ctx, ev, { ...area, h: Math.min(area.h, 40 * u) }, c, family, u);
    return;
  }
  const entry = model.day(date);
  if (!entry || !entry.slots.length) {
    drawNote(ctx, t.noClasses, { ...area, h: Math.min(area.h, 24 * u) }, c, family, u);
    return;
  }
  const slots = entry.slots;
  const gap = 1.8 * u;
  const weights = slots.map((s) => 1 + 0.35 * (s.periods.length - 1));
  const unit = Math.min((area.h - gap * (slots.length - 1)) / weights.reduce((a, b) => a + b, 0), 21 * u);
  const side = Math.min(area.w * 0.24, 22 * u);
  const pad = 3 * u;
  // Times above and below the period when the shortest row has room for them, else beside
  // the subject; the same for every row of the picture.
  const stackedAll = Math.min(7.4 * u, unit * 0.4) + 2 * Math.min(3.1 * u, unit * 0.17) * 1.2 + 1.4 * pad <= unit;
  let y = area.y;
  slots.forEach((slot, i) => {
    const h = unit * weights[i];
    const r = model.resolve(slot, sel);
    const times = model.times(date, slot.periods);
    const single = r.single;
    const col = single ? c.group(model.label(r.items[0].subject, sel).group) : { fill: c.surface, ink: c.ink };
    roundRect(ctx, area.x, y, area.w, h, 3 * u, col.fill);

    // Left: the period, with the start and end times above and below it. A short row (on a
    // wide screen) keeps only the period there and puts the times under the subject.
    const tSize = Math.min(3.1 * u, h * 0.17);
    const stacked = Boolean(times) && stackedAll;
    const pSize = Math.min(7.4 * u, h * (stacked ? 0.4 : 0.55));
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillStyle = col.ink;
    const px = area.x + pad;
    if (stacked) {
      ctx.globalAlpha = 0.8;
      ctx.font = `400 ${tSize}px ${family}`;
      ctx.fillText(times[0], px, y + pad * 0.8);
      ctx.textBaseline = "bottom";
      ctx.fillText(times[1], px, y + h - pad * 0.8);
      ctx.globalAlpha = 1;
    }
    ctx.font = `700 ${pSize}px ${family}`;
    ctx.textBaseline = "middle";
    const pf = fit(ctx, periodText(slot.periods), { maxW: side - pad, maxH: pSize * 1.3, size: pSize, min: pSize * 0.6, maxLines: 1, weight: 700, family });
    ctx.font = `700 ${pf.size}px ${family}`;
    ctx.fillText(pf.lines[0], px, y + h / 2);

    // Right: the subject, and under it the detail and the room.
    const sx = area.x + side + pad;
    const sw = area.w - side - 2 * pad;
    const inner = h - 2 * pad;
    if (single) {
      const item = r.items[0];
      const l = model.label(item.subject, sel);
      const sub = [times && !stacked ? `${times[0]}–${times[1]}` : "", l.detail, item.room ? t.room(item.room) : ""].filter(Boolean).join("  ");
      const nf = fit(ctx, l.name, { maxW: sw, maxH: sub ? inner * 0.66 : inner, size: Math.min(7 * u, h * 0.36), min: 3.4 * u, maxLines: 2, weight: 700, family });
      const df = sub ? fit(ctx, sub, { maxW: sw, maxH: inner - blockH(nf), size: Math.min(3.6 * u, nf.size * 0.6), min: 2.4 * u, maxLines: 1, family }) : null;
      const total = blockH(nf) + (df ? 0.6 * u + blockH(df) : 0);
      let ty = y + (h - total) / 2;
      ty += drawLines(ctx, nf, sx, ty, { weight: 700, family, color: col.ink });
      if (df) {
        ctx.globalAlpha = 0.82;
        drawLines(ctx, df, sx, ty + 0.6 * u, { family, color: col.ink });
        ctx.globalAlpha = 1;
      }
    } else {
      // No class or division chosen: who has what, one line per group.
      const rows = r.items.map((item) => `${model.keysLabel(item.keys, slot.by)}  ${model.label(item.subject, sel).name}`);
      const size = Math.min(3.4 * u, inner / rows.length / 1.25);
      let ty = y + (h - rows.length * size * 1.25) / 2;
      for (const row of rows) {
        const f = fit(ctx, row, { maxW: sw, maxH: size * 1.3, size, min: size * 0.7, maxLines: 1, family });
        ty += drawLines(ctx, f, sx, ty, { family, color: c.ink }) + (size * 1.25 - blockH(f));
      }
    }
    y += h + gap;
  });
}

/* One week: a column per day and a row per period, as in the week view. */
function drawWeek(ctx, { model, sel, days, area, c, family, u }) {
  let maxP = 0;
  for (const d of days) for (const s of model.day(d)?.slots || []) maxP = Math.max(maxP, ...s.periods);
  maxP = Math.max(maxP, 6);
  const gap = Math.max(2, 0.9 * u);
  const head = 7.5 * u;
  const pw = 4.8 * u;
  const colW = (area.w - pw - gap * days.length) / days.length;
  const rowH = (area.h - head - gap * (maxP - 1)) / maxP;
  const cellH = Math.min(rowH, 30 * u);
  const top = area.y + head;
  const rowY = (p) => top + (p - 1) * (cellH + gap);
  const today = new Date();
  const todayISO = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  // Period numbers down the left.
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = c.muted;
  ctx.font = `700 ${Math.min(3.4 * u, cellH * 0.3)}px ${family}`;
  for (let p = 1; p <= maxP; p++) ctx.fillText(String(p), area.x + pw / 2, rowY(p) + cellH / 2);

  days.forEach((d, i) => {
    const x = area.x + pw + gap + i * (colW + gap);
    const isToday = d === todayISO;
    const label = formatShort(d);
    const type = model.dayType(d);
    const hf = fit(ctx, label, { maxW: colW, maxH: head * 0.6, size: 3.4 * u, min: 2 * u, maxLines: 1, weight: 700, family });
    drawLines(ctx, hf, x + colW / 2, area.y, { weight: 700, family, color: isToday ? c.today : c.ink, align: "center" });
    if (type) {
      const tf = fit(ctx, type, { maxW: colW, maxH: head * 0.35, size: 2.4 * u, min: 1.6 * u, maxLines: 1, family });
      drawLines(ctx, tf, x + colW / 2, area.y + blockH(hf) + 0.3 * u, { family, color: c.muted, align: "center" });
    }
    const full = { x, y: top, w: colW, h: rowY(maxP) + cellH - top };
    const ev = model.event(d);
    if (ev) return drawEvent(ctx, ev, full, c, family, u, { vertical: true });
    if (!model.hasEntry(d)) return drawNote(ctx, t.noClasses, full, c, family, u);

    for (const slot of model.day(d).slots) {
      const y = rowY(slot.periods[0]);
      const h = rowY(slot.periods[slot.periods.length - 1]) + cellH - y;
      const r = model.resolve(slot, sel);
      const pad = Math.min(1.6 * u, colW * 0.08);
      if (r.single) {
        const item = r.items[0];
        const l = model.label(item.subject, sel);
        const col = c.group(l.group);
        roundRect(ctx, x, y, colW, h, 2 * u, col.fill);
        const sub = l.detail && l.detailAbbr ? l.detailAbbr : "";
        // The full name when it fits whole; otherwise the short one the week view's narrow
        // columns use.
        const box = { maxW: colW - 2 * pad, maxH: (h - 2 * pad) * (sub ? 0.7 : 1), maxLines: 2, weight: 700, family };
        const size = Math.min(4.2 * u, colW * 0.24);
        let nf = fit(ctx, l.name, { ...box, size, min: size * 0.75 });
        if (!fitsWhole(ctx, nf, l.name, box.maxW, family)) nf = fit(ctx, l.short || l.name, { ...box, size, min: 2 * u, maxLines: 3 });
        const df = sub ? fit(ctx, sub, { maxW: colW - 2 * pad, maxH: h - 2 * pad - blockH(nf), size: nf.size * 0.7, min: 1.6 * u, maxLines: 1, family }) : null;
        const total = blockH(nf) + (df ? 0.3 * u + blockH(df) : 0);
        let ty = y + (h - total) / 2;
        ty += drawLines(ctx, nf, x + colW / 2, ty, { weight: 700, family, color: col.ink, align: "center" });
        if (df) {
          ctx.globalAlpha = 0.82;
          drawLines(ctx, df, x + colW / 2, ty + 0.3 * u, { family, color: col.ink, align: "center" });
          ctx.globalAlpha = 1;
        }
      } else {
        roundRect(ctx, x, y, colW, h, 2 * u, c.surface);
        const rows = r.items.map((item) => `${model.keysLabel(item.keys, slot.by)} ${model.label(item.subject, sel).short || model.label(item.subject, sel).name}`);
        const size = Math.min(2.4 * u, (h - 2 * pad) / rows.length / 1.2);
        let ty = y + pad;
        for (const row of rows) {
          const f = fit(ctx, row, { maxW: colW - 2 * pad, maxH: size * 1.25, size, min: size * 0.7, maxLines: 1, family });
          ty += drawLines(ctx, f, x + pad, ty, { family, color: c.ink });
        }
      }
    }
  });
}
