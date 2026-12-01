// The wallpaper editor. The shown day or week is drawn on a picture the size of this screen,
// inside a frame the user moves and resizes to suit their lock screen or desktop (where the
// clock, widgets and buttons sit differs from one device to the next), on a light, dark or
// custom background (a color or a photo, with solid, frosted or Liquid Glass cards), and saved
// as a PNG. The choices, and the photo, are kept for the next time.
import { lang, t } from "./i18n.js";
import { formatLong, formatShort, mondayOf } from "./format.js";
import { icons } from "./icons.js";
import { esc, weekRange } from "./views.js";
import { createGlass } from "./glass.js";

const MAX_SIDE = 4096;
const PREFS = "tt:wallpaper";
const GROUPS = ["kokugo", "math", "english", "social", "science", "info", "pe", "other"];
// Custom backgrounds offered next to the system color picker and the photo: three dark, two light.
const SWATCHES = ["#1f2a44", "#2e3b33", "#3a2e3d", "#dce8f2", "#f6dfe4"];
const MATERIALS = ["solid", "frosted", "glass"];
// The frame is drawn this far (screen px) outside the timetable, so its line never covers text.
const OUTSET = 4;
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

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

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const validHex = (s) => (typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : null);

/* ---------- Settings kept between visits ---------- */

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || "{}");
    return p && typeof p === "object" ? p : {};
  } catch {
    return {};
  }
}

function savePrefs(p) {
  try {
    localStorage.setItem(PREFS, JSON.stringify(p));
  } catch {
    /* storage blocked: the choices last for this visit only */
  }
}

// The photo is kept in IndexedDB, which holds a picture of a few megabytes more readily than
// localStorage.
function photoStore(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("tokuhen-wallpaper", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("files");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("files", mode);
      const req = fn(tx.objectStore("files"));
      tx.oncomplete = () => {
        db.close();
        resolve(req.result);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
const loadPhoto = () => photoStore("readonly", (s) => s.get("photo")).catch(() => null);
const savePhoto = (blob) => photoStore("readwrite", (s) => s.put(blob, "photo")).catch(() => {});
const dropPhoto = () => photoStore("readwrite", (s) => s.delete("photo")).catch(() => {});

async function decode(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// A box blur run three times over (close to a Gaussian), on a small picture's pixels.
function boxBlur(img, r) {
  const { width: w, height: h, data } = img;
  const a = Float32Array.from(data);
  const b = new Float32Array(a.length);
  const pass = (src, dst, len, lines, step, stride) => {
    const div = 2 * r + 1;
    for (let j = 0; j < lines; j++) {
      const base = j * stride;
      for (let ch = 0; ch < 4; ch++) {
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += src[base + clamp(i, 0, len - 1) * step + ch];
        for (let i = 0; i < len; i++) {
          dst[base + i * step + ch] = sum / div;
          sum += src[base + Math.min(len - 1, i + r + 1) * step + ch] - src[base + Math.max(0, i - r) * step + ch];
        }
      }
    }
  };
  for (let n = 0; n < 3; n++) {
    pass(a, b, w, h, 4, w * 4);
    pass(b, a, h, w, w * 4, 4);
  }
  data.set(a);
}

/* ---------- Colors ---------- */

// sRGB to and from OKLCH, so a custom palette can keep one hue at even steps of lightness.
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c) => Math.round(clamp(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055, 0, 1) * 255);

function hexToOklch(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, B), h: Math.atan2(B, A) };
}

function oklch(L, C, h) {
  const A = C * Math.cos(h);
  const B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const r = fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const b = fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return `rgb(${r}, ${g}, ${b})`;
}

// Light cards (with dark text) suit a light background, dark cards a dark one.
const cardsFor = (hex) => (hexToOklch(hex).L > 0.6 ? "light" : "dark");

// The page's own light and dark looks (:root in style.css), on white and on black.
const LOOKS = {
  light: { bg: "#ffffff", ink: "#1d1d1f", muted: "#6b6b70", surface: "#f4f4f5", line: "#dedee1", tintS: 62, tintL: 92, textL: 27 },
  dark: { bg: "#000000", ink: "#f2f2f3", muted: "#a1a1a6", surface: "#1f1f22", line: "#333337", tintS: 24, tintL: 23, textL: 86 },
};

// Each subject family's hue and strength, from the .g-* rules in style.css.
function familyHues() {
  const probe = document.createElement("div");
  probe.hidden = true;
  document.body.append(probe);
  const out = {};
  for (const g of GROUPS) {
    probe.className = `g-${g}`;
    const cs = getComputedStyle(probe);
    out[g] = { h: parseFloat(cs.getPropertyValue("--h")) || 0, s: parseFloat(cs.getPropertyValue("--s")) || 0 };
  }
  probe.remove();
  return out;
}

// A palette: the background, the heading's ink and muted ink on it, the dashed line around a
// day without lessons, `plain` cards (events, and lessons listed for every class) and the
// card for each subject family.
function lookPalette(name, hues) {
  const k = LOOKS[name];
  const groups = {};
  for (const g of GROUPS) {
    const { h, s } = hues[g];
    groups[g] = { fill: `hsl(${h}, ${k.tintS * s}%, ${k.tintL}%)`, ink: `hsl(${h}, ${55 * s}%, ${k.textL}%)` };
  }
  return {
    bg: k.bg,
    ink: k.ink,
    muted: k.muted,
    line: k.line,
    plain: { fill: k.surface, ink: k.ink },
    group: (g) => groups[g] || groups.other,
  };
}

// Everything in the background's hue: the heading in a dark or light shade of it, whichever
// reads better on the background, and every lesson on the same card, light with dark text or
// dark with light text as chosen.
function customPalette(hex, cards, onPhoto = false) {
  const { L, C, h } = hexToOklch(hex);
  const chroma = (k, max) => Math.min(C * k, max);
  const inkL = L > 0.6 ? 0.24 : 0.97;
  let fillL;
  if (cards === "light") fillL = L >= 0.9 ? L - 0.07 : L >= 0.75 ? Math.min(0.985, L + 0.07) : 0.93;
  else fillL = L <= 0.4 ? L + 0.08 : Math.min(0.3, L - 0.12);
  const card =
    cards === "light"
      ? { fill: oklch(fillL, chroma(0.6, 0.06), h), ink: oklch(0.3, chroma(1, 0.09), h) }
      : { fill: oklch(fillL, chroma(0.7, 0.06), h), ink: oklch(0.95, chroma(0.35, 0.03), h) };
  return {
    bg: hex,
    ink: oklch(inkL, inkL < 0.5 ? chroma(1, 0.08) : chroma(0.3, 0.025), h),
    // Over a busy photo, a muted shade would get lost: the secondary text takes the ink too.
    muted: onPhoto ? oklch(inkL, inkL < 0.5 ? chroma(1, 0.08) : chroma(0.3, 0.025), h) : oklch(L + (inkL - L) * 0.75, chroma(0.7, 0.06), h),
    line: oklch(L + (inkL - L) * 0.3, chroma(0.8, 0.06), h),
    plain: card,
    group: () => card,
    // Over a photo, the heading gets a soft shadow in the opposite shade.
    shadow: onPhoto ? (inkL > 0.5 ? "rgba(0, 0, 0, 0.65)" : "rgba(255, 255, 255, 0.7)") : null,
  };
}

const toHex = (r, g, b) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

const fontFamily = () => getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
// Clock times, as on the page (--font-mono in css/style.css: SF Mono on Apple devices).
const monoFamily = () => getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() || "ui-monospace, monospace";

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

// The largest size between `min` and `size` at which the text fits in maxW × maxH on at most
// maxLines lines. When even `min` needs more lines, the last one is cut with an ellipsis.
function fit(ctx, text, { maxW, maxH, size, min, maxLines = 2, weight = 400, family, lh = 1.22 }) {
  const at = (s) => {
    ctx.font = `${weight} ${s}px ${family}`;
    const room = Math.max(1, Math.min(maxLines, Math.floor(maxH / (s * lh))));
    const lines = wrap(ctx, text, maxW);
    return { size: s, lines, lh, room, ok: lines.length <= room };
  };
  min = Math.min(min, size);
  const top = at(size);
  if (top.ok) return top;
  const low = at(min);
  if (!low.ok) {
    const kept = low.lines.slice(0, low.room);
    let last = kept[kept.length - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
    kept[kept.length - 1] = `${last}…`;
    return { size: min, lines: kept, lh };
  }
  let best = low;
  let lo = min;
  let hi = size;
  for (let i = 0; i < 6; i++) {
    const r = at((lo + hi) / 2);
    if (r.ok) {
      best = r;
      lo = r.size;
    } else hi = r.size;
  }
  return best;
}

function drawLines(ctx, f, x, y, { weight = 400, family, color, align = "left", shadow = null }) {
  ctx.font = `${weight} ${f.size}px ${family}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  withShadow(ctx, shadow, f.size, () => f.lines.forEach((l, i) => ctx.fillText(l, x, y + i * f.size * f.lh)));
  return f.lines.length * f.size * f.lh;
}

// Shadows are measured on the output, not in picture pixels.
function withShadow(ctx, color, size, fn) {
  if (!color) return fn();
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 0.5 * (ctx.getTransform?.().a || 1);
  fn();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
}

const blockH = (f) => f.lines.length * f.size * f.lh;

// Whether `fit` placed the text without cutting it short or breaking a word in two.
function fitsWhole(ctx, f, text, maxW, family) {
  if (f.lines.join("").replace(/\s/g, "") !== String(text).replace(/\s/g, "")) return false;
  ctx.font = `700 ${f.size}px ${family}`;
  return (String(text).match(/[A-Za-z0-9.,:'’()&+\/\-–]+/g) || []).every((w) => ctx.measureText(w).width <= maxW);
}

function roundRect(ctx, x, y, w, h, r, fill, stroke) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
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

// The cards behind the lessons and events. While they are glass, the drawing code only lists
// them for WebGL (and then leaves them out, drawing just the text over WebGL's picture);
// where WebGL is missing they are filled see-through.
let sink = null; // null: fill | { rects }: list | { skip }: leave out | { alpha }: see-through
function card(ctx, x, y, w, h, r, fill) {
  if (!sink) return roundRect(ctx, x, y, w, h, r, fill);
  if (sink.rects) sink.rects.push({ x, y, w, h, r: Math.min(r, w / 2, h / 2), fill });
  else if (sink.alpha) {
    ctx.globalAlpha = sink.alpha;
    roundRect(ctx, x, y, w, h, r, fill);
    ctx.globalAlpha = 1;
  }
}

const periodText = (periods) =>
  periods.length === 1 ? String(periods[0]) : `${periods[0]}–${periods[periods.length - 1]}`;

/* ---------- The timetable in its frame ---------- */

// What the picture shows.
function contentOf({ model, sel, view, date, summary }) {
  const days = view === "week" ? weekRange(model, date) : [date];
  const title = view === "week" ? `${formatShort(days[0])} – ${formatShort(days[days.length - 1])}` : formatLong(date);
  const type = view === "week" ? "" : model.dayType(date);
  let periods = 6;
  for (const d of days) for (const s of model.day(d)?.slots || []) periods = Math.max(periods, ...s.periods);
  return { model, sel, view, date, days, heading: type ? `${title}  ${type}` : title, summary, periods };
}

// Sizes are in units of the frame: the timetable's natural shape is 88 units wide and this
// many tall. A frame of another shape keeps the text at the size that fits both ways and
// stretches the rows or columns to fill it.
function naturalHeight(c) {
  let h = 6.2 * 1.22 + 3.2;
  if (c.summary) h += 0.8 + 3.4 * 1.22;
  if (c.view === "week") return h + 7.5 + c.periods * 14 + (c.periods - 1) * 0.9;
  if (c.model.event(c.date)) return h + 40;
  const slots = c.model.day(c.date)?.slots || [];
  if (!slots.length) return h + 24;
  return h + slots.reduce((a, s) => a + 19 * (1 + 0.35 * (s.periods.length - 1)), 0) + 1.8 * (slots.length - 1);
}

// The whole picture: the background, then the timetable filling the frame.
function drawPicture(ctx, { frame: f, content: c, palette: p, family }) {
  const u = Math.min(f.w / 88, f.h / naturalHeight(c));
  const tf = fit(ctx, c.heading, { maxW: f.w, maxH: 12 * u, size: 6.2 * u, min: 3 * u, maxLines: 1, weight: 700, family });
  let y = f.y + drawLines(ctx, tf, f.x, f.y, { weight: 700, family, color: p.ink, shadow: p.shadow });
  if (c.summary) {
    const sf = fit(ctx, c.summary, { maxW: f.w, maxH: 8 * u, size: 3.4 * u, min: 2.2 * u, maxLines: 1, family });
    y += 0.8 * u;
    y += drawLines(ctx, sf, f.x, y, { family, color: p.muted, shadow: p.shadow });
  }
  y += 3.2 * u;
  const area = { x: f.x, y, w: f.w, h: Math.max(u, f.y + f.h - y) };
  if (c.view === "week") drawWeek(ctx, c, area, p, family, u);
  else drawDay(ctx, c, area, p, family, u);
}

function drawNote(ctx, text, { x, y, w, h }, p, family, u) {
  roundRect(ctx, x, y, w, h, 3 * u, null, { color: p.line, width: Math.max(2, 0.4 * u), dash: [1.6 * u, 1.2 * u] });
  const f = fit(ctx, text, { maxW: w - 4 * u, maxH: h - 4 * u, size: 4.6 * u, min: 2.2 * u, maxLines: 4, family });
  drawLines(ctx, f, x + w / 2, y + (h - blockH(f)) / 2, { family, color: p.muted, align: "center", shadow: p.shadow });
}

function drawEvent(ctx, ev, { x, y, w, h }, p, family, u, { vertical = false } = {}) {
  card(ctx, x, y, w, h, 3 * u, p.plain.fill);
  const pad = Math.min(3.5 * u, w * 0.12);
  const tf = fit(ctx, ev[lang], { maxW: w - 2 * pad, maxH: h - 2 * pad, size: (vertical ? 3.6 : 5.4) * u, min: 2.2 * u, maxLines: vertical ? 8 : 3, weight: 700, family });
  let ty = y + pad;
  ty += drawLines(ctx, tf, x + pad, ty, { weight: 700, family, color: p.plain.ink });
  if (ev.note && !vertical && y + h - pad - ty > 3 * u) {
    const nf = fit(ctx, ev.note[lang], { maxW: w - 2 * pad, maxH: y + h - pad - ty - u, size: 3.6 * u, min: 2.4 * u, maxLines: 6, family });
    ctx.globalAlpha = 0.75;
    drawLines(ctx, nf, x + pad, ty + 1.2 * u, { family, color: p.plain.ink });
    ctx.globalAlpha = 1;
  }
}

/* One day: a row per lesson, as in the day view. */
function drawDay(ctx, c, area, p, family, u) {
  const { model, sel, date } = c;
  const ev = model.event(date);
  if (ev) return drawEvent(ctx, ev, area, p, family, u);
  const slots = model.day(date)?.slots || [];
  if (!slots.length) return drawNote(ctx, t.noClasses, area, p, family, u);
  const gap = 1.8 * u;
  const weights = slots.map((s) => 1 + 0.35 * (s.periods.length - 1));
  const unit = Math.max(u, (area.h - gap * (slots.length - 1)) / weights.reduce((a, b) => a + b, 0));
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
    const col = r.single ? p.group(model.label(r.items[0].subject, sel).group) : p.plain;
    card(ctx, area.x, y, area.w, h, 3 * u, col.fill);

    // Left: the period, with the start and end times above and below it.
    const stacked = Boolean(times) && stackedAll;
    const tSize = Math.min(3.1 * u, h * 0.17);
    const pSize = Math.min(7.4 * u, h * (stacked ? 0.4 : 0.55));
    const px = area.x + pad;
    ctx.textAlign = "left";
    ctx.fillStyle = col.ink;
    if (stacked) {
      ctx.globalAlpha = 0.8;
      ctx.font = `400 ${tSize}px ${monoFamily()}`;
      ctx.textBaseline = "top";
      ctx.fillText(times[0], px, y + pad * 0.8);
      ctx.textBaseline = "bottom";
      ctx.fillText(times[1], px, y + h - pad * 0.8);
      ctx.globalAlpha = 1;
    }
    const pf = fit(ctx, periodText(slot.periods), { maxW: side - pad, maxH: pSize * 1.3, size: pSize, min: pSize * 0.6, maxLines: 1, weight: 700, family });
    ctx.font = `700 ${pf.size}px ${family}`;
    ctx.fillStyle = col.ink;
    ctx.textBaseline = "middle";
    ctx.fillText(pf.lines[0], px, y + h / 2);

    // Right: the subject, and under it the detail and the room (and the times, if they are
    // not on the left).
    const sx = area.x + side + pad;
    const sw = area.w - side - 2 * pad;
    const inner = h - 2 * pad;
    if (r.single) {
      const item = r.items[0];
      const l = model.label(item.subject, sel);
      const sub = [times && !stacked ? `${times[0]}–${times[1]}` : "", l.detail, item.room ? t.room(item.room) : ""].filter(Boolean).join("  ");
      const nf = fit(ctx, l.name, { maxW: sw, maxH: sub ? inner * 0.66 : inner, size: Math.min(7 * u, h * 0.36), min: 3 * u, maxLines: 2, weight: 700, family });
      const df = sub ? fit(ctx, sub, { maxW: sw, maxH: inner - blockH(nf), size: Math.min(3.6 * u, nf.size * 0.6), min: 2.2 * u, maxLines: 1, family }) : null;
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
        drawLines(ctx, f, sx, ty, { family, color: col.ink });
        ty += size * 1.25;
      }
    }
    y += h + gap;
  });
}

/* One week: a column per day and a row per period, as in the week view. */
function drawWeek(ctx, c, area, p, family, u) {
  const { model, sel, days, periods } = c;
  const gap = Math.max(1, 0.9 * u);
  const head = 7.5 * u;
  const pw = 4.8 * u;
  const colW = (area.w - pw - gap * days.length) / days.length;
  const cellH = Math.max(u, (area.h - head - gap * (periods - 1)) / periods);
  const top = area.y + head;
  const rowY = (n) => top + (n - 1) * (cellH + gap);

  // Period numbers down the left.
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = p.muted;
  const numSize = Math.min(3.4 * u, cellH * 0.3, pw * 0.7);
  ctx.font = `700 ${numSize}px ${family}`;
  withShadow(ctx, p.shadow, numSize, () => {
    for (let n = 1; n <= periods; n++) ctx.fillText(String(n), area.x + pw / 2, rowY(n) + cellH / 2);
  });

  days.forEach((d, i) => {
    const x = area.x + pw + gap + i * (colW + gap);
    const type = model.dayType(d);
    const hf = fit(ctx, formatShort(d), { maxW: colW, maxH: head * 0.6, size: 3.4 * u, min: 1.8 * u, maxLines: 1, weight: 700, family });
    drawLines(ctx, hf, x + colW / 2, area.y, { weight: 700, family, color: p.ink, align: "center", shadow: p.shadow });
    if (type) {
      const tf = fit(ctx, type, { maxW: colW, maxH: head * 0.35, size: 2.4 * u, min: 1.5 * u, maxLines: 1, family });
      drawLines(ctx, tf, x + colW / 2, area.y + blockH(hf) + 0.3 * u, { family, color: p.muted, align: "center", shadow: p.shadow });
    }
    const full = { x, y: top, w: colW, h: rowY(periods) + cellH - top };
    const ev = model.event(d);
    if (ev) return drawEvent(ctx, ev, full, p, family, u, { vertical: true });
    if (!model.hasEntry(d)) return drawNote(ctx, t.noClasses, full, p, family, u);

    for (const slot of model.day(d).slots) {
      const y = rowY(slot.periods[0]);
      const h = rowY(slot.periods[slot.periods.length - 1]) + cellH - y;
      const r = model.resolve(slot, sel);
      const pad = Math.min(1.6 * u, colW * 0.08);
      if (r.single) {
        const l = model.label(r.items[0].subject, sel);
        const col = p.group(l.group);
        card(ctx, x, y, colW, h, 2 * u, col.fill);
        const sub = l.detail && l.detailAbbr ? l.detailAbbr : "";
        // The full name when it fits whole; otherwise the short one the week view's narrow
        // columns use.
        const box = { maxW: colW - 2 * pad, maxH: (h - 2 * pad) * (sub ? 0.7 : 1), maxLines: 2, weight: 700, family };
        const size = Math.min(4.2 * u, colW * 0.24);
        let nf = fit(ctx, l.name, { ...box, size, min: size * 0.75 });
        if (!fitsWhole(ctx, nf, l.name, box.maxW, family)) nf = fit(ctx, l.short || l.name, { ...box, size, min: 1.8 * u, maxLines: 3 });
        const df = sub ? fit(ctx, sub, { maxW: colW - 2 * pad, maxH: h - 2 * pad - blockH(nf), size: nf.size * 0.7, min: 1.5 * u, maxLines: 1, family }) : null;
        const total = blockH(nf) + (df ? 0.3 * u + blockH(df) : 0);
        let ty = y + (h - total) / 2;
        ty += drawLines(ctx, nf, x + colW / 2, ty, { weight: 700, family, color: col.ink, align: "center" });
        if (df) {
          ctx.globalAlpha = 0.82;
          drawLines(ctx, df, x + colW / 2, ty + 0.3 * u, { family, color: col.ink, align: "center" });
          ctx.globalAlpha = 1;
        }
      } else {
        card(ctx, x, y, colW, h, 2 * u, p.plain.fill);
        const rows = r.items.map((item) => {
          const l = model.label(item.subject, sel);
          return `${model.keysLabel(item.keys, slot.by)} ${l.short || l.name}`;
        });
        const size = Math.min(2.4 * u, (h - 2 * pad) / rows.length / 1.2);
        let ty = y + pad;
        for (const row of rows) {
          const f = fit(ctx, row, { maxW: colW - 2 * pad, maxH: size * 1.25, size, min: size * 0.7, maxLines: 1, family });
          ty += drawLines(ctx, f, x + pad, ty, { family, color: p.plain.ink });
        }
      }
    }
  });
}

/* ---------- Putting it together ---------- */

function paintBackdrop(ctx, { W, H, palette: p, backdrop }) {
  if (backdrop) ctx.drawImage(backdrop, 0, 0, W, H);
  else {
    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, W, H);
  }
}

const tintOf = (fill, a) => {
  const m = /(\d+),\s*(\d+),\s*(\d+)/.exec(fill);
  return m ? [m[1] / 255, m[2] / 255, m[3] / 255, a] : [1, 1, 1, a];
};

let measuring = null;

// Draws the picture through `ctx` (set to scale picture pixels to the output): the background,
// the cards, then the text. Frosted and glass cards are drawn by WebGL (`glass`) over the
// background, which is passed to it beforehand.
function composite(ctx, spec, glass) {
  const see = spec.material !== "solid";
  try {
    if (!see || !glass) {
      paintBackdrop(ctx, spec);
      sink = see ? { alpha: spec.material === "glass" ? 0.4 : 0.6 } : null;
      drawPicture(ctx, spec);
      return;
    }
    measuring ||= document.createElement("canvas").getContext("2d");
    sink = { rects: [] };
    drawPicture(measuring, spec);
    const dark = spec.cards === "dark";
    const a = spec.material === "glass" ? (dark ? 0.46 : 0.42) : dark ? 0.58 : 0.55;
    const cards = sink.rects.map((r) => ({ ...r, tint: tintOf(r.fill, a) }));
    const m = ctx.getTransform();
    const out = glass.render(Math.round(spec.W * m.a), Math.round(spec.H * m.d), spec.W, spec.H, cards, { mode: spec.material, dark });
    ctx.drawImage(out, 0, 0, spec.W, spec.H);
    sink = { skip: true };
    drawPicture(ctx, spec);
  } finally {
    sink = null;
  }
}

/* ---------- The editor ---------- */

export function openWallpaperEditor(dlg, { model, sel, view, date, summary }) {
  const { width: W, height: H } = wallpaperSize();
  const content = contentOf({ model, sel, view, date, summary });
  const family = fontFamily();
  const hues = familyHues();
  const prefs = loadPrefs();
  const key = `${view} ${W}x${H}`;
  const root = document.documentElement.dataset.theme;
  const pageDark = root === "dark" || (root !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  const fileName = `tokuhen-${view === "week" ? `week-${mondayOf(date)}` : date}.png`;
  const minW = Math.min(W, H) * 0.2;
  const minH = Math.min(W, H) * 0.14;

  // Where the timetable goes at first: on an upright screen, below the lock screen's clock (the
  // top third) and above its buttons; on a wide one, inside a margin.
  function defaultFrame() {
    const aspect = 88 / naturalHeight(content);
    const portrait = H >= W;
    const m = 0.07 * Math.min(W, H);
    const region = portrait ? { x: 0.06 * W, y: 0.34 * H, w: 0.88 * W, h: 0.53 * H } : { x: m, y: m, w: W - 2 * m, h: H - 2 * m };
    if (!portrait && view === "week") return region;
    let w = region.w;
    let h = w / aspect;
    if (h > region.h) {
      h = region.h;
      w = h * aspect;
    }
    return { x: region.x + (region.w - w) / 2, y: portrait ? region.y : region.y + (region.h - h) / 2, w, h };
  }

  // A frame saved as fractions of the picture, kept inside it.
  function restoreFrame(a) {
    if (!Array.isArray(a) || a.length !== 4 || !a.every((v) => Number.isFinite(v))) return null;
    const w = clamp(a[2] * W, minW, W);
    const h = clamp(a[3] * H, minH, H);
    return { x: clamp(a[0] * W, 0, W - w), y: clamp(a[1] * H, 0, H - h), w, h };
  }

  const st = {
    bg: ["light", "dark", "custom"].includes(prefs.bg) ? prefs.bg : pageDark ? "dark" : "light",
    color: validHex(prefs.color) || SWATCHES[0],
    cards: null,
    frame: null,
    usePhoto: prefs.usePhoto === true,
    material: MATERIALS.includes(prefs.material) ? prefs.material : "solid",
    photoRect: null, // where the photo lies, in picture pixels (it may reach past the edges)
    edit: "table", // which frame is being moved: the timetable's or the photo's
  };
  st.cards = prefs.cards === "light" || prefs.cards === "dark" ? prefs.cards : cardsFor(st.color);
  st.frame = restoreFrame(prefs.frames?.[key]) || defaultFrame();

  /* The background: a color, with the photo laid over it where the user put it (at first,
     filling the picture). A blurred copy at an eighth of the size goes to the glass, and tells
     which colors sit under the timetable. */
  let photo = null; // a canvas, at least as large as the picture needs
  let backdrop = null;
  let blurred = null;
  let blurData = null;
  let glass = null;
  let glassFed = false;
  const onPhoto = () => st.bg === "custom" && st.usePhoto && Boolean(photo);
  const material = () => (st.bg === "custom" ? st.material : "solid");

  function buildBackdrop() {
    backdrop = blurred = blurData = null;
    glassFed = false;
    if (!onPhoto() && material() === "solid") return;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d");
    g.fillStyle = st.color;
    g.fillRect(0, 0, W, H);
    if (onPhoto()) {
      const r = st.photoRect;
      g.imageSmoothingQuality = "high";
      g.drawImage(photo, r.x, r.y, r.w, r.h);
    }
    backdrop = c;
    const small = document.createElement("canvas");
    small.width = Math.max(1, Math.round(W / 8));
    small.height = Math.max(1, Math.round(H / 8));
    const sg = small.getContext("2d");
    sg.imageSmoothingQuality = "high";
    sg.drawImage(c, 0, 0, small.width, small.height);
    blurData = sg.getImageData(0, 0, small.width, small.height);
    boxBlur(blurData, Math.max(1, Math.round(small.width / 60)));
    sg.putImageData(blurData, 0, 0);
    blurred = small;
  }

  // The photo filling the picture, centered; and a saved place for it on this screen.
  function coverRect() {
    const s = Math.max(W / photo.width, H / photo.height);
    const w = photo.width * s;
    const h = photo.height * s;
    return { x: (W - w) / 2, y: (H - h) / 2, w, h };
  }
  function restorePhotoRect(a) {
    if (!photo || !Array.isArray(a) || a.length !== 3 || !a.every((v) => Number.isFinite(v))) return null;
    const w = clamp(a[2] * W, W * 0.2, coverRect().w * 4);
    const h = (w * photo.height) / photo.width;
    return { x: clamp(a[0] * W, 0.1 * W - w, 0.9 * W), y: clamp(a[1] * H, 0.1 * H - h, 0.9 * H), w, h };
  }

  // The average color of the background under a frame.
  function colorUnder(f) {
    const { data, width: w, height: h } = blurData;
    const x0 = clamp(Math.floor((f.x / W) * w), 0, w - 1);
    const x1 = clamp(Math.ceil(((f.x + f.w) / W) * w), x0 + 1, w);
    const y0 = clamp(Math.floor((f.y / H) * h), 0, h - 1);
    const y1 = clamp(Math.ceil(((f.y + f.h) / H) * h), y0 + 1, h);
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        n++;
      }
    }
    return toHex(r / n, g / n, b / n);
  }

  // WebGL, once the cards are see-through; null where it is missing.
  function feedGlass() {
    if (material() === "solid" || !backdrop) return null;
    if (glass === null) glass = createGlass() || false;
    if (!glass) return null;
    if (!glassFed) {
      glass.setBackdrop(backdrop, blurred);
      glassFed = true;
    }
    return glass;
  }

  // Over a photo the colors follow what lies under the timetable, so they are worked out
  // again as it moves.
  let palette = null;
  const updatePalette = () => {
    if (st.bg !== "custom") palette = lookPalette(st.bg, hues);
    else if (onPhoto() && blurData) palette = customPalette(colorUnder(st.frame), st.cards, true);
    else palette = customPalette(st.color, st.cards);
  };
  updatePalette();

  function persist() {
    const p = loadPrefs();
    const frames = p.frames && typeof p.frames === "object" ? p.frames : {};
    delete frames[key];
    const f = st.frame;
    frames[key] = [f.x / W, f.y / H, f.w / W, f.h / H].map((v) => Math.round(v * 10000) / 10000);
    // Keep only the most recent dozen screens and views.
    const keys = Object.keys(frames);
    for (const k of keys.slice(0, Math.max(0, keys.length - 12))) delete frames[k];
    const photos = p.photos && typeof p.photos === "object" ? p.photos : {};
    const r = st.photoRect;
    if (r) photos[`${W}x${H}`] = [r.x / W, r.y / H, r.w / W].map((v) => Math.round(v * 10000) / 10000);
    savePrefs({ bg: st.bg, color: st.color, cards: st.cards, usePhoto: st.usePhoto, material: st.material, frames, photos });
  }

  let canShare = false;
  try {
    canShare =
      matchMedia("(pointer: coarse)").matches &&
      Boolean(navigator.canShare?.({ files: [new File([new Blob()], "t.png", { type: "image/png" })] }));
  } catch {
    canShare = false;
  }

  const seg = (id, name, values) =>
    `<div class="segmented wp-seg" role="group" aria-label="${esc(name)}" data-seg="${id}">
      ${values.map(([v, label]) => `<button type="button" data-v="${v}" aria-pressed="false">${esc(label)}</button>`).join("")}
    </div>`;
  dlg.className = `sheet wallpaper-sheet${W > H ? " is-wide" : ""}`;
  dlg.innerHTML = `
    <div class="sheet-head">
      <div><h2>${esc(t.wallpaperTitle)}</h2><p class="wp-size">${esc(t.wpSize(W, H))}</p></div>
      <button type="button" class="icon-btn" data-close aria-label="${esc(t.close)}">${icons.close()}</button>
    </div>
    <div class="wp-controls">
      <div class="wp-row"><span class="wp-label">${esc(t.wpBackground)}</span>${seg("bg", t.wpBackground, [["light", t.wpLight], ["dark", t.wpDark], ["custom", t.wpCustom]])}</div>
      <div class="wp-row wp-custom"><span class="wp-label">${esc(t.wpColor)}</span>
        <div class="wp-swatches">
          ${SWATCHES.map((c) => `<button type="button" class="wp-swatch" data-color="${c}" style="--c:${c}" aria-label="${c}" aria-pressed="false"></button>`).join("")}
          <span class="wp-swatch wp-picker"><input type="color" value="${st.color}" aria-label="${esc(t.wpPick)}" title="${esc(t.wpPick)}"></span>
          <button type="button" class="wp-swatch wp-photo" data-photo aria-pressed="false" aria-label="${esc(t.wpPhoto)}" title="${esc(t.wpPhoto)}">${icons.image(16)}</button>
          <button type="button" class="wp-swatch wp-drop" data-drop hidden aria-label="${esc(t.wpDrop)}" title="${esc(t.wpDrop)}">${icons.close(14)}</button>
          <input type="file" accept="image/*" class="wp-file" hidden>
        </div>
      </div>
      <div class="wp-row wp-custom"><span class="wp-label">${esc(t.wpCards)}</span>${seg("cards", t.wpCards, [["light", t.wpLight], ["dark", t.wpDark]])}</div>
      <div class="wp-row wp-custom"><span class="wp-label">${esc(t.wpMaterial)}</span>${seg("material", t.wpMaterial, [["solid", t.wpSolid], ["frosted", t.wpFrosted], ["glass", t.wpGlass]])}</div>
      <div class="wp-row wp-edit"><span class="wp-label">${esc(t.wpEdit)}</span>${seg("edit", t.wpEdit, [["table", t.wpCards], ["photo", t.wpPhotoPart]])}</div>
    </div>
    <div class="wp-stage">
      <div class="wp-view">
        <canvas class="wp-ghost" aria-hidden="true"></canvas>
        <div class="wp-board" role="img" aria-label="${esc(t.wallpaper)}">
          <canvas class="wp-canvas" aria-hidden="true"></canvas>
          <div class="wp-guide wp-guide-v" hidden></div>
          <div class="wp-guide wp-guide-h" hidden></div>
        </div>
        <div class="wp-frame" data-target="table" tabindex="0" role="group" aria-label="${esc(t.wpFrame)}">
          ${HANDLES.map((h) => `<span class="wp-handle wp-${h}" data-h="${h}"></span>`).join("")}
        </div>
        <div class="wp-frame wp-photo-frame" data-target="photo" tabindex="0" role="group" aria-label="${esc(t.wpPhotoFrame)}" hidden>
          ${HANDLES.filter((h) => h.length === 2).map((h) => `<span class="wp-handle wp-${h}" data-h="${h}"></span>`).join("")}
        </div>
      </div>
      <div class="wp-result" hidden>
        <img alt="${esc(t.wallpaper)}">
        <p>${esc(t.wallpaperHint)}</p>
        <button type="button" class="text-btn" data-back>${esc(t.wpBack)}</button>
      </div>
    </div>
    <p class="wp-meta">${esc(t.wpHelp)}</p>
    <div class="sheet-actions">
      <button type="button" class="primary-btn" data-save>${icons.image(16)}<span>${esc(canShare ? t.wallpaperShare : t.wallpaperDownload)}</span></button>
      <button type="button" class="text-btn" data-reset>${esc(t.wpReset)}</button>
    </div>`;

  const $ = (s) => dlg.querySelector(s);
  const stage = $(".wp-stage");
  const viewEl = $(".wp-view");
  const board = $(".wp-board");
  const canvas = $(".wp-canvas");
  const ghost = $(".wp-ghost");
  const frameEl = $('[data-target="table"]');
  const photoEl = $('[data-target="photo"]');
  const guideV = $(".wp-guide-v");
  const guideH = $(".wp-guide-h");
  const result = $(".wp-result");
  const meta = $(".wp-meta");

  /* Controls */
  function syncControls() {
    for (const b of dlg.querySelectorAll('[data-seg="bg"] button')) b.setAttribute("aria-pressed", String(b.dataset.v === st.bg));
    for (const b of dlg.querySelectorAll('[data-seg="cards"] button')) b.setAttribute("aria-pressed", String(b.dataset.v === st.cards));
    for (const b of dlg.querySelectorAll('[data-seg="material"] button')) b.setAttribute("aria-pressed", String(b.dataset.v === st.material));
    for (const row of dlg.querySelectorAll(".wp-custom")) row.hidden = st.bg !== "custom";
    if (!onPhoto()) st.edit = "table";
    $(".wp-edit").hidden = !onPhoto();
    for (const b of dlg.querySelectorAll('[data-seg="edit"] button')) b.setAttribute("aria-pressed", String(b.dataset.v === st.edit));
    frameEl.hidden = st.edit !== "table";
    photoEl.hidden = st.edit !== "photo";
    ghost.hidden = st.edit !== "photo";
    meta.textContent = st.edit === "photo" ? t.wpHelpPhoto : t.wpHelp;
    const photoBtn = $("[data-photo]");
    photoBtn.setAttribute("aria-pressed", String(onPhoto()));
    photoBtn.classList.toggle("has-photo", Boolean(photo));
    photoBtn.style.backgroundImage = thumb ? `url("${thumb}")` : "";
    $("[data-drop]").hidden = !photo;
    let known = onPhoto();
    for (const b of dlg.querySelectorAll("[data-color]")) {
      const on = !onPhoto() && b.dataset.color === st.color;
      known ||= on;
      b.setAttribute("aria-pressed", String(on));
    }
    const picker = $(".wp-picker");
    picker.classList.toggle("is-on", !known);
    picker.classList.toggle("is-chosen", !onPhoto() && !SWATCHES.includes(st.color));
    picker.style.setProperty("--c", st.color);
    $(".wp-picker input").value = st.color;
  }
  const restyle = () => {
    buildBackdrop();
    updatePalette();
    syncControls();
    fitBoard();
    changed();
  };
  dlg.querySelector('[data-seg="edit"]').addEventListener("click", (e) => {
    const b = e.target.closest("[data-v]");
    if (!b || b.dataset.v === st.edit) return;
    st.edit = b.dataset.v;
    syncControls();
    fitBoard();
    (st.edit === "photo" ? photoEl : frameEl).focus({ preventScroll: true });
  });
  dlg.querySelector('[data-seg="bg"]').addEventListener("click", (e) => {
    const b = e.target.closest("[data-v]");
    if (!b || b.dataset.v === st.bg) return;
    st.bg = b.dataset.v;
    restyle();
  });
  dlg.querySelector('[data-seg="cards"]').addEventListener("click", (e) => {
    const b = e.target.closest("[data-v]");
    if (!b || b.dataset.v === st.cards) return;
    st.cards = b.dataset.v;
    restyle();
  });
  dlg.querySelector('[data-seg="material"]').addEventListener("click", (e) => {
    const b = e.target.closest("[data-v]");
    if (!b || b.dataset.v === st.material) return;
    st.material = b.dataset.v;
    restyle();
  });
  // A new color brings the cards that suit it; they can be switched afterwards.
  const pickColor = (hex) => {
    if (!validHex(hex)) return;
    st.color = validHex(hex);
    st.usePhoto = false;
    st.cards = cardsFor(st.color);
    restyle();
  };
  // A photo: chosen once, then picked again like a color. It comes with glass cards, and with
  // the cards that suit its colors.
  let thumb = "";
  const usePhoto = () => {
    st.usePhoto = true;
    st.photoRect ||= coverRect();
    if (st.material === "solid") st.material = "glass";
    buildBackdrop();
    st.cards = cardsFor(colorUnder({ x: 0, y: 0, w: W, h: H }));
    restyle();
  };
  function takePhoto(img) {
    // Kept no larger than the picture needs.
    const s = Math.min(1, Math.max(W / img.width, H / img.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.width * s));
    c.height = Math.max(1, Math.round(img.height * s));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    photo = c;
    const tc = document.createElement("canvas");
    const ts = 64 / Math.min(c.width, c.height);
    tc.width = Math.max(1, Math.round(c.width * ts));
    tc.height = Math.max(1, Math.round(c.height * ts));
    tc.getContext("2d").drawImage(c, 0, 0, tc.width, tc.height);
    thumb = tc.toDataURL("image/jpeg", 0.8);
    return c;
  }
  $("[data-photo]").addEventListener("click", () => {
    if (photo && !onPhoto()) usePhoto();
    else $(".wp-file").click();
  });
  $(".wp-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const c = takePhoto(await decode(file));
      st.photoRect = coverRect();
      usePhoto();
      c.toBlob((b) => b && savePhoto(b), "image/jpeg", 0.9);
    } catch {
      meta.textContent = t.wpPhotoError;
    }
  });
  $("[data-drop]").addEventListener("click", () => {
    photo = null;
    thumb = "";
    st.usePhoto = false;
    st.photoRect = null;
    dropPhoto();
    restyle();
  });
  $(".wp-swatches").addEventListener("click", (e) => {
    const b = e.target.closest("[data-color]");
    if (b) pickColor(b.dataset.color);
  });
  $(".wp-picker input").addEventListener("input", (e) => pickColor(e.target.value));

  /* The picture, shrunk to fit the stage */
  let k = 1; // screen pixels per picture pixel
  let ready = false; // fonts loaded
  let raf = 0;
  const spec = () => ({ W, H, frame: st.frame, content, palette, family, material: material(), cards: st.cards, backdrop });

  // What the stage shows: the picture, and while the photo is being moved, all of the photo
  // too (faded where it falls outside the picture), so that its corners can be reached. It is
  // fitted again after each move rather than during one, so that it holds still under the finger.
  let shown = { x: 0, y: 0, w: W, h: H };
  let backdropStale = false;
  const dpr = () => Math.min(window.devicePixelRatio || 1, 3);
  function place(el, f) {
    Object.assign(el.style, {
      left: `${(f.x - shown.x) * k - OUTSET}px`,
      top: `${(f.y - shown.y) * k - OUTSET}px`,
      width: `${f.w * k + 2 * OUTSET}px`,
      height: `${f.h * k + 2 * OUTSET}px`,
    });
  }
  function placeFrames() {
    place(frameEl, st.frame);
    if (st.photoRect) place(photoEl, st.photoRect);
  }
  function drawGhost() {
    if (ghost.hidden || !onPhoto()) return;
    const g = ghost.getContext("2d");
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, ghost.width, ghost.height);
    const s = ghost.width / shown.w;
    g.setTransform(s, 0, 0, s, -shown.x * s, -shown.y * s);
    g.globalAlpha = 0.4;
    const r = st.photoRect;
    g.drawImage(photo, r.x, r.y, r.w, r.h);
    g.globalAlpha = 1;
  }
  function drawNow() {
    cancelAnimationFrame(raf);
    placeFrames();
    if (!ready || !canvas.width) return;
    if (backdropStale) {
      buildBackdrop();
      backdropStale = false;
    }
    if (onPhoto()) updatePalette();
    const g = canvas.getContext("2d");
    g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    composite(g, spec(), feedGlass());
    drawGhost();
  }
  const scheduleDraw = () => {
    placeFrames();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(drawNow);
  };
  function fitBoard() {
    const cs = getComputedStyle(stage);
    const aw = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ah = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (aw < 20 || ah < 20) return;
    shown = { x: 0, y: 0, w: W, h: H };
    if (st.edit === "photo" && st.photoRect) {
      const r = st.photoRect;
      const x0 = Math.min(0, r.x);
      const y0 = Math.min(0, r.y);
      shown = { x: x0, y: y0, w: Math.max(W, r.x + r.w) - x0, h: Math.max(H, r.y + r.h) - y0 };
    }
    k = Math.min(aw / shown.w, ah / shown.h);
    viewEl.style.width = `${Math.floor(shown.w * k)}px`;
    viewEl.style.height = `${Math.floor(shown.h * k)}px`;
    const bw = Math.max(1, Math.floor(W * k));
    const bh = Math.max(1, Math.floor(H * k));
    Object.assign(board.style, { width: `${bw}px`, height: `${bh}px`, left: `${-shown.x * k}px`, top: `${-shown.y * k}px` });
    canvas.width = Math.round(bw * dpr());
    canvas.height = Math.round(bh * dpr());
    if (!ghost.hidden) {
      ghost.width = Math.round(shown.w * k * dpr());
      ghost.height = Math.round(shown.h * k * dpr());
    }
    drawNow();
  }
  const ro = new ResizeObserver(fitBoard);
  ro.observe(stage);

  /* Moving and resizing the frames */

  // A frame being moved snaps its middle to the middle of the picture, across and down, and
  // shows the line it snapped to.
  function snapMiddle(x, y, w, h) {
    const near = 8 / k;
    const sx = Math.abs(x + w / 2 - W / 2) < near;
    const sy = Math.abs(y + h / 2 - H / 2) < near;
    guideV.hidden = !sx;
    guideH.hidden = !sy;
    return { x: sx ? (W - w) / 2 : x, y: sy ? (H - h) / 2 : y };
  }
  const hideGuides = () => {
    guideV.hidden = guideH.hidden = true;
  };

  // A corner scales a frame about the opposite corner, keeping its shape, between minS and
  // maxS(the corner's direction).
  function scaleFrom(f, handle, dx, dy, limits) {
    const sx = handle.includes("e") ? 1 : -1;
    const sy = handle.includes("s") ? 1 : -1;
    const ax = sx > 0 ? f.x : f.x + f.w;
    const ay = sy > 0 ? f.y : f.y + f.h;
    const [minS, maxS] = limits(sx, sy, ax, ay);
    const s = clamp(1 + (sx * dx * f.w + sy * dy * f.h) / (f.w * f.w + f.h * f.h), Math.min(minS, maxS), maxS);
    const w = f.w * s;
    const h = f.h * s;
    return { x: sx > 0 ? ax : ax - w, y: sy > 0 ? ay : ay - h, w, h };
  }

  // The timetable stays inside the picture.
  function dragTable(f, handle, dx, dy, snap = true) {
    hideGuides();
    if (handle === "move") {
      const x = clamp(f.x + dx, 0, W - f.w);
      const y = clamp(f.y + dy, 0, H - f.h);
      return { ...(snap ? snapMiddle(x, y, f.w, f.h) : { x, y }), w: f.w, h: f.h };
    }
    if (handle.length === 2) {
      return scaleFrom(f, handle, dx, dy, (sx, sy, ax, ay) => [
        Math.max(minW / f.w, minH / f.h),
        Math.min((sx > 0 ? W - ax : ax) / f.w, (sy > 0 ? H - ay : ay) / f.h),
      ]);
    }
    // A side stretches the frame one way.
    let x = f.x;
    let y = f.y;
    let r = f.x + f.w;
    let b = f.y + f.h;
    if (handle === "w") x = clamp(x + dx, 0, r - minW);
    if (handle === "e") r = clamp(r + dx, x + minW, W);
    if (handle === "n") y = clamp(y + dy, 0, b - minH);
    if (handle === "s") b = clamp(b + dy, y + minH, H);
    return { x, y, w: r - x, h: b - y };
  }

  // The photo keeps its shape. It may reach past the edges of the picture (to show only part
  // of it) or leave the background color showing, but a tenth of the picture stays covered.
  function dragPhoto(f, handle, dx, dy, snap = true) {
    hideGuides();
    if (handle === "move") {
      const x = clamp(f.x + dx, 0.1 * W - f.w, 0.9 * W);
      const y = clamp(f.y + dy, 0.1 * H - f.h, 0.9 * H);
      return { ...(snap ? snapMiddle(x, y, f.w, f.h) : { x, y }), w: f.w, h: f.h };
    }
    const most = coverRect().w * 4;
    return scaleFrom(f, handle.length === 2 ? handle : handle === "e" ? "se" : "sw", dx, dy, () => [(0.2 * W) / f.w, most / f.w]);
  }

  const targets = {
    table: { el: frameEl, get: () => st.frame, set: (f) => (st.frame = f), drag: dragTable },
    photo: { el: photoEl, get: () => st.photoRect, set: (f) => (st.photoRect = f), drag: dragPhoto },
  };
  let drag = null;
  for (const [name, tg] of Object.entries(targets)) {
    const moved = () => {
      if (name === "photo") backdropStale = true;
    };
    tg.el.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (drag) return; // one finger at a time
      e.preventDefault();
      tg.el.focus({ preventScroll: true });
      drag = { tg, id: e.pointerId, handle: e.target.closest("[data-h]")?.dataset.h || "move", x: e.clientX, y: e.clientY, from: { ...tg.get() } };
      try {
        tg.el.setPointerCapture(e.pointerId);
      } catch {
        /* capture is optional */
      }
      tg.el.classList.add("is-dragging");
    });
    tg.el.addEventListener("pointermove", (e) => {
      if (!drag || drag.tg !== tg || e.pointerId !== drag.id) return;
      tg.set(tg.drag(drag.from, drag.handle, (e.clientX - drag.x) / k, (e.clientY - drag.y) / k));
      moved();
      scheduleDraw();
    });
    const endDrag = (e) => {
      if (!drag || drag.tg !== tg || e.pointerId !== drag.id) return;
      drag = null;
      hideGuides();
      tg.el.classList.remove("is-dragging");
      if (name === "photo") fitBoard();
      changed();
    };
    tg.el.addEventListener("pointerup", endDrag);
    tg.el.addEventListener("pointercancel", endDrag);
    tg.el.addEventListener("lostpointercapture", endDrag);
    // Arrow keys move the frame; with Shift they resize it.
    tg.el.addEventListener("keydown", (e) => {
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!dir) return;
      e.preventDefault();
      const step = Math.min(W, H) * (e.altKey ? 0.002 : 0.01);
      const handle = e.shiftKey ? (dir[0] ? "e" : "s") : "move";
      tg.set(tg.drag(tg.get(), handle, dir[0] * step, dir[1] * step, false));
      hideGuides();
      moved();
      if (name === "photo") fitBoard();
      else drawNow();
      changed();
    });
  }
  // Puts back whichever frame is being moved.
  $("[data-reset]").addEventListener("click", () => {
    if (st.edit === "photo") {
      st.photoRect = coverRect();
      backdropStale = true;
      fitBoard();
    } else {
      st.frame = defaultFrame();
      drawNow();
    }
    changed();
  });

  /* Saving: the full-size picture is made a moment after each change, so that the share
     sheet can open right on the tap (iPhone does not allow it later). */
  let version = 0;
  let made = null; // { version, url, file }
  let makeTimer = 0;
  let fontsIn = Promise.resolve();
  const makeSoon = () => {
    clearTimeout(makeTimer);
    makeTimer = setTimeout(() => make().catch(() => {}), 450);
  };
  function changed() {
    version++;
    persist();
    makeSoon();
  }
  async function make() {
    await fontsIn;
    if (made?.version === version) return made;
    const v = version;
    const full = document.createElement("canvas");
    full.width = W;
    full.height = H;
    if (onPhoto()) updatePalette();
    composite(full.getContext("2d"), spec(), feedGlass());
    const blob = await new Promise((resolve, reject) =>
      full.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/png"),
    );
    full.width = full.height = 0;
    if (v !== version) return make();
    if (made) URL.revokeObjectURL(made.url);
    made = { version: v, url: URL.createObjectURL(blob), file: new File([blob], fileName, { type: "image/png" }) };
    return made;
  }
  const failed = () => {
    meta.textContent = t.wallpaperError;
  };
  // Without the share sheet (it can refuse when the picture was not ready on the tap), the
  // picture is shown to touch and hold.
  function showResult(out) {
    result.querySelector("img").src = out.url;
    result.hidden = false;
    viewEl.hidden = true;
  }
  $("[data-back]").addEventListener("click", () => {
    result.hidden = true;
    viewEl.hidden = false;
    fitBoard();
  });
  $("[data-save]").addEventListener("click", async () => {
    const now = made?.version === version ? made : null;
    if (canShare) {
      let out = now;
      try {
        out = now || (await make());
        await navigator.share({ files: [out.file] });
      } catch (err) {
        if (err?.name === "AbortError") return; // the share sheet was closed
        if (out) showResult(out);
        else failed();
      }
      return;
    }
    try {
      const out = now || (await make());
      const a = document.createElement("a");
      a.href = out.url;
      a.download = fileName;
      document.body.append(a);
      a.click();
      a.remove();
    } catch {
      failed();
    }
  });

  /* Opening and closing */
  dlg.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => dlg.close()));
  dlg.onclose = () => {
    ro.disconnect();
    cancelAnimationFrame(raf);
    clearTimeout(makeTimer);
    if (made) URL.revokeObjectURL(made.url);
    made = null;
    if (glass) glass.destroy();
    glass = null;
    dlg.innerHTML = "";
    dlg.onclose = null;
  };
  syncControls();
  if (!dlg.open) dlg.showModal();
  frameEl.focus({ preventScroll: true });

  // Draw once the fonts for every word in the picture are in (system fonts are there at once; a
  // font the browser loads on demand may not be), or after a short wait without them.
  const words = new Set();
  const probe = document.createElement("canvas").getContext("2d");
  const fillText = probe.fillText.bind(probe);
  probe.fillText = (s, ...rest) => {
    words.add(s);
    fillText(s, ...rest);
  };
  drawPicture(probe, spec());
  const text = [...words].join("");
  const fonts = document.fonts
    ? Promise.all([400, 700].map((w) => document.fonts.load(`${w} 16px ${family}`, text).catch(() => {})))
    : Promise.resolve();
  fontsIn = Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]);
  // The saved photo, if any, is read in alongside.
  const photoIn = loadPhoto()
    .then(async (blob) => {
      if (blob && dlg.open) {
        takePhoto(await decode(blob));
        st.photoRect = restorePhotoRect(prefs.photos?.[`${W}x${H}`]) || coverRect();
      }
    })
    .catch(() => {});
  Promise.all([fontsIn, photoIn]).then(() => {
    if (!dlg.open) return;
    if (!photo) st.usePhoto = false;
    buildBackdrop();
    updatePalette();
    syncControls();
    ready = true;
    fitBoard();
    makeSoon();
  });
}
