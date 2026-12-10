// Date helpers. Dates are handled as "YYYY-MM-DD" strings in local time.
import { lang } from "./i18n.js";

export function parseISO(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function toISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function weekday(iso) {
  return parseISO(iso).getDay(); // 0 = Sunday
}

export function mondayOf(iso) {
  const wd = weekday(iso);
  return addDays(iso, wd === 0 ? -6 : 1 - wd);
}

export function todayISO() {
  return toISO(new Date());
}

export function daysBetween(a, b) {
  return Math.round((parseISO(b) - parseISO(a)) / 86400000);
}

// Dates follow the device's calendar where the browser exposes it (e.g. Chrome),
// otherwise the calendar the user picked in the date picker or with ?cal=.
// Safari does not expose the system calendar, so iPhone users pick it once.
const CALENDARS = ["gregory", "japanese"];

function detectCalendar() {
  try {
    const c = new Intl.DateTimeFormat().resolvedOptions().calendar;
    return c === "japanese" ? "japanese" : "gregory";
  } catch {
    return "gregory";
  }
}

function initialCalendar() {
  const param = (new URLSearchParams(location.search).get("cal") || "").toLowerCase();
  if (CALENDARS.includes(param)) {
    try {
      localStorage.setItem("tt:cal", param);
    } catch {
      /* storage unavailable */
    }
    return param;
  }
  let stored = null;
  try {
    stored = localStorage.getItem("tt:cal");
  } catch {
    /* storage unavailable */
  }
  return CALENDARS.includes(stored) ? stored : detectCalendar();
}

function buildLocale(calendar) {
  const sys = (navigator.languages && navigator.languages[0]) || navigator.language || "";
  const base = sys.toLowerCase().startsWith(lang) ? sys : lang === "ja" ? "ja-JP" : "en-US";
  try {
    return new Intl.Locale(base, { calendar }).toString();
  } catch {
    return `${lang === "ja" ? "ja-JP" : "en-US"}-u-ca-${calendar}`;
  }
}

export const detectedCalendar = detectCalendar();
let calendar = initialCalendar();
let locale = buildLocale(calendar);
const fmtCache = new Map();

export const getCalendar = () => calendar;

export function setCalendar(next) {
  if (!CALENDARS.includes(next)) return;
  calendar = next;
  locale = buildLocale(next);
  fmtCache.clear();
  try {
    localStorage.setItem("tt:cal", next);
  } catch {
    /* storage unavailable */
  }
}

// The first day of the week in the date picker: chosen there or with ?weekstart= (sun, mon, … sat,
// or 0–6 with 0 = Sunday) and remembered like the calendar; otherwise the device's language and
// region's own (Intl.Locale weekInfo, e.g. Monday for en-GB), and Sunday where that's unknown.
// Browsers give the region's default rather than a first day changed in the system settings,
// unless the language tag carries it (-u-fw-mon).
export const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEKDAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function parseWeekStart(v) {
  const s = String(v ?? "").trim().toLowerCase();
  if (/^[0-6]$/.test(s)) return Number(s);
  if (s === "7") return 0; // ISO: 7 = Sunday
  const i = WEEKDAY_KEYS.indexOf(s.slice(0, 3));
  return i >= 0 && WEEKDAY_NAMES[i].startsWith(s) && s.length >= 3 ? i : null;
}

function detectWeekStart() {
  const sys = (navigator.languages && navigator.languages[0]) || navigator.language || "";
  // The resolved locale drops -u-fw-, so a tag that carries it comes first.
  const tags = [/-u-(?:.+-)?fw-/i.test(sys) ? sys : null, Intl.DateTimeFormat().resolvedOptions().locale, sys];
  for (const tag of tags) {
    if (!tag) continue;
    try {
      const loc = new Intl.Locale(tag);
      const info = typeof loc.getWeekInfo === "function" ? loc.getWeekInfo() : loc.weekInfo;
      if (info && info.firstDay >= 1 && info.firstDay <= 7) return info.firstDay % 7; // 7 = Sunday
    } catch {
      /* not supported */
    }
  }
  return 0;
}

export const detectedWeekStart = detectWeekStart();

function initialWeekStart() {
  const param = parseWeekStart(new URLSearchParams(location.search).get("weekstart"));
  if (param !== null) {
    try {
      localStorage.setItem("tt:weekstart", WEEKDAY_KEYS[param]);
    } catch {
      /* storage unavailable */
    }
    return param;
  }
  let stored = null;
  try {
    stored = localStorage.getItem("tt:weekstart");
  } catch {
    /* storage unavailable */
  }
  return parseWeekStart(stored) ?? detectedWeekStart;
}

let weekStart = initialWeekStart();

export const getWeekStart = () => weekStart;

export function setWeekStart(next) {
  const n = parseWeekStart(next);
  if (n === null) return;
  weekStart = n;
  try {
    localStorage.setItem("tt:weekstart", WEEKDAY_KEYS[n]);
  } catch {
    /* storage unavailable */
  }
}

function fmt(options) {
  const key = JSON.stringify(options);
  if (!fmtCache.has(key)) fmtCache.set(key, new Intl.DateTimeFormat(locale, options));
  return fmtCache.get(key);
}

export const formatLong = (iso) =>
  fmt({ weekday: "short", year: "numeric", month: "short", day: "numeric" }).format(parseISO(iso));
export const formatMedium = (iso) => fmt({ weekday: "short", month: "short", day: "numeric" }).format(parseISO(iso));
export const formatShort = (iso) =>
  lang === "ja"
    ? fmt({ month: "numeric", day: "numeric", weekday: "short" }).format(parseISO(iso))
    : fmt({ weekday: "short", month: "numeric", day: "numeric" }).format(parseISO(iso));
export const formatMonthYear = (iso) => fmt({ year: "numeric", month: "long" }).format(parseISO(iso));
export const formatMonth = (iso) => fmt({ month: "short" }).format(parseISO(iso));
export const formatDayNum = (iso) => String(parseISO(iso).getDate());
export const formatWeekdayNarrow = (iso) => fmt({ weekday: "narrow" }).format(parseISO(iso));
export const formatWeekdayShort = (iso) => fmt({ weekday: "short" }).format(parseISO(iso));
export const formatUpdated = (iso) => fmt({ year: "numeric", month: "short", day: "numeric" }).format(parseISO(iso));
