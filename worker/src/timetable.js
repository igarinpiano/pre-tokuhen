// Reads data/timetable.json for one student and writes the notification texts.
// Mirrors the parts of js/model.js the notifications need (the app's modules expect a browser).

const WEEKDAYS = {
  ja: ["日", "月", "火", "水", "木", "金", "土"],
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const range = (periods) => (periods.length > 1 ? `${periods[0]}–${periods[periods.length - 1]}` : `${periods[0]}`);
const clock = (hhmm) => hhmm.replace(/^0/, "");

const S = {
  ja: {
    date: (iso) => {
      const [, m, d] = iso.split("-").map(Number);
      return `${m}/${d}（${WEEKDAYS.ja[weekday(iso)]}）`;
    },
    period: (p) => `${range(p)}時間目`,
    room: (r) => `${r}教室`,
    changed: "変更",
    mark: (x) => `（${x}）`,
    dayTitle: (date, type) => `今日の時間割 ${date}${type ? ` ${type}` : ""}`,
    eveTitle: (date, type) => `明日の時間割 ${date}${type ? ` ${type}` : ""}`,
    dayPlanTitle: (date) => `今日の予定 ${date}`,
    evePlanTitle: (date) => `明日の予定 ${date}`,
    nextTitle: (min, name) => `あと${min}分：${name}`,
    span: (a, b) => `${clock(a)}〜${clock(b)}`,
    from: (a) => `${clock(a)}〜`,
    sep: " · ",
    changeTitle: "時間割が変わりました",
    none: "なし",
    noClasses: "授業なし",
    added: "時間割が追加されました",
    more: (n) => `ほか${n}件`,
    welcomeTitle: "通知がオンになりました",
    welcomeBody: "通知の内容と時刻は、通知の画面でいつでも変えられます。",
    testTitle: "テスト通知",
    testBody: "通知は届いています。",
  },
  en: {
    date: (iso) => {
      const [, m, d] = iso.split("-").map(Number);
      return `${WEEKDAYS.en[weekday(iso)]}, ${MONTHS[m - 1]} ${d}`;
    },
    period: (p) => `P${range(p)}`,
    room: (r) => `Room ${r}`,
    changed: "changed",
    mark: (x) => ` (${x})`,
    dayTitle: (date, type) => `Today: ${date}${type ? ` (${type})` : ""}`,
    eveTitle: (date, type) => `Tomorrow: ${date}${type ? ` (${type})` : ""}`,
    dayPlanTitle: (date) => `Today: ${date}`,
    evePlanTitle: (date) => `Tomorrow: ${date}`,
    nextTitle: (min, name) => `In ${min} min: ${name}`,
    span: (a, b) => `${clock(a)}–${clock(b)}`,
    from: (a) => `from ${clock(a)}`,
    sep: " · ",
    changeTitle: "Timetable changed",
    none: "none",
    noClasses: "No classes",
    added: "Classes added",
    more: (n) => `${n} more`,
    welcomeTitle: "Notifications are on",
    welcomeBody: "You can change what you get and when at any time, from the notifications screen.",
    testTitle: "Test notification",
    testBody: "Notifications are getting through.",
  },
};

export const strings = (lang) => S[lang] || S.ja;

export function addDays(iso, n) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

export function weekday(iso) {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

export const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

// Date and minute of the day in Japan (no daylight saving time, so a fixed +9 hours).
export function jst(ms) {
  const d = new Date(ms + 9 * 3600 * 1000);
  return { date: d.toISOString().slice(0, 10), minute: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

// "class=3&division=l&soc-bckl=pol" → { class, division, electives }
export function parseSel(query) {
  const p = new URLSearchParams(query);
  const sel = { class: p.get("class"), division: p.get("division"), electives: {} };
  for (const [k, v] of p) if (k !== "class" && k !== "division") sel.electives[k] = v;
  return sel;
}

// [start, end] for the periods on that date, or null when the times aren't known (as Model.times).
export function times(data, date, periods) {
  const d = data.days[date];
  const all = data.bells || {};
  let bells = d && "bells" in d ? d.bells : all[(d && d.type) || "normal"];
  if (typeof bells === "string") bells = all[bells];
  if (!bells) return null;
  const a = bells[String(periods[0])];
  const b = bells[String(periods[periods.length - 1])];
  return a && b ? [a[0], b[1]] : null;
}

function subjectName(data, id, sel, lang) {
  const s = data.subjects[id];
  if (!s) return id;
  const chosen = sel.electives[id];
  // An elective with a choice is shown as the chosen subject (社会BCKL → 政経).
  if (data.electives && data.electives[id] && chosen && data.subjects[chosen]) return data.subjects[chosen][lang];
  return s[lang];
}

function room(data, slot, key, id) {
  const s = data.subjects[id];
  if (s && s.combined) return null;
  const col = (data.columns || []).find((c) => (slot.by === "class" ? c.class : c.division) === key);
  return col ? col.room : null;
}

export function lesson(data, date, slot, sel, lang) {
  const key = slot.by === "class" ? sel.class : sel.division;
  const id = key && slot.cells ? slot.cells[key] : null;
  if (!id) return null;
  const t = times(data, date, slot.periods);
  return {
    key: slot.periods.join("-"),
    periods: slot.periods,
    name: subjectName(data, id, sel, lang),
    changed: (slot.changed || []).includes(key),
    room: room(data, slot, key, id),
    start: t ? t[0] : null,
    end: t ? t[1] : null,
  };
}

// The day for one student: an all-day event (its name, and its note if any), the lessons, or
// null when the date has no entry.
export function dayPlan(data, date, sel, lang) {
  const d = data.days[date];
  if (!d) return null;
  if (d.event) {
    const e = (data.events || {})[d.event];
    const note = e && e.note ? e.note[lang] || e.note.ja : null;
    return { event: e ? e[lang] || e.ja : d.event, note };
  }
  const type = d.type && data.dayTypes && data.dayTypes[d.type] ? data.dayTypes[d.type][lang] : null;
  return { type, lessons: (d.slots || []).map((s) => lesson(data, date, s, sel, lang)).filter(Boolean) };
}

/* ---------- Each student's settings ---------- */

// What can be chosen on the site (js/notify.js has the same lists). Anything else is refused.
export const CHOICES = {
  dayLead: [10, 15, 30, 60], // the day's list this many minutes before the first lesson…
  dayAt: ["06:00", "06:30", "07:00", "07:30", "08:00"], // …or at a fixed time
  next: [5, 10, 15, 20], // each lesson this many minutes before it
  eve: ["19:00", "20:00", "21:00", "22:00"], // the next day's list the evening before
};

// change: timetable changes. day: { lead } or { at } (minute of the day), or null for none.
// next: minutes before each lesson, or null. eve: minute of the day, or null. room, time:
// whether the lists and reminders show rooms and start times.
export const DEFAULT_PREFS = Object.freeze({ change: true, day: { lead: 10 }, next: 10, eve: null, room: true, time: true });

const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}${String(m % 60).padStart(2, "0")}`;
const fromHhmm = (v) => (/^\d{4}$/.test(v) ? toMinutes(`${v.slice(0, 2)}:${v.slice(2)}`) : NaN);
const flag = (v, dflt) => (v === "0" ? false : v === "1" ? true : dflt);

// "chg=0&day=t0700&next=5&eve=2000&room=0" → prefs. Missing or unknown values keep the default,
// so an empty string is the default settings.
export function parsePrefs(query) {
  const p = new URLSearchParams(typeof query === "string" ? query : "");
  const d = DEFAULT_PREFS;
  const out = { change: flag(p.get("chg"), d.change), day: d.day, next: d.next, eve: d.eve, room: flag(p.get("room"), d.room), time: flag(p.get("time"), d.time) };
  const day = p.get("day");
  if (day === "0") out.day = null;
  else if (/^b\d+$/.test(day || "") && CHOICES.dayLead.includes(Number(day.slice(1)))) out.day = { lead: Number(day.slice(1)) };
  else if (/^t\d{4}$/.test(day || "") && CHOICES.dayAt.map(toMinutes).includes(fromHhmm(day.slice(1)))) out.day = { at: fromHhmm(day.slice(1)) };
  const next = p.get("next");
  if (next === "0") out.next = null;
  else if (CHOICES.next.includes(Number(next))) out.next = Number(next);
  const eve = p.get("eve");
  if (eve === "0") out.eve = null;
  else if (eve && CHOICES.eve.map(toMinutes).includes(fromHhmm(eve))) out.eve = fromHhmm(eve);
  return out;
}

// The shortest string for these prefs: only what differs from the default ("" for none).
export function formatPrefs(prefs) {
  const d = DEFAULT_PREFS;
  const p = new URLSearchParams();
  const dayKey = (x) => (!x ? "0" : "at" in x ? `t${hhmm(x.at)}` : `b${x.lead}`);
  if (prefs.change !== d.change) p.set("chg", prefs.change ? "1" : "0");
  if (dayKey(prefs.day) !== dayKey(d.day)) p.set("day", dayKey(prefs.day));
  if (prefs.next !== d.next) p.set("next", prefs.next ? String(prefs.next) : "0");
  if (prefs.eve !== d.eve) p.set("eve", prefs.eve === null ? "0" : hhmm(prefs.eve));
  if (prefs.room !== d.room) p.set("room", prefs.room ? "1" : "0");
  if (prefs.time !== d.time) p.set("time", prefs.time ? "1" : "0");
  return p.toString();
}

/* ---------- Special days ---------- */

// Notices for particular dates, the same for everyone. They are kept in the database (state
// "specials"), not in the public repository, so their texts stay unseen until they arrive.
// worker/README.md has the format; tools/specials.mjs checks, previews and uploads them.
//   { "2027-01-05": { "start": "08:40", "day": { "ja": { "title": "…", "body": "…" }, "en": {…} } },
//     "2027-01-16": { "mute": true },
//     "2027-01-18": { "day": { "ja": { "before": "…" } }, "eve": true } }
// mute: nothing about that date (no lists, no reminders, no evening list the day before), and
//   timetable changes found on it wait. day / eve: the day's list and the evening list the day
//   before (each sent only to those who have it on, at their time) get these texts; on a day
//   without lessons they are sent only when given here. start: when that day begins ("HH:MM"),
//   for lists sent some minutes before it.
// A text can set title, body (in place of the usual one), and before / after (lines added
// above and below it); what a text leaves out stays as usual. `true` keeps the usual texts.
// A device in English gets the ja texts when there are no en ones.

const TEXT_KEYS = ["title", "body", "before", "after"];

// Checks specials and returns the problems (an empty list when there are none).
export function checkSpecials(specials) {
  const errs = [];
  if (!specials || typeof specials !== "object" || Array.isArray(specials)) return ["not an object"];
  for (const [date, sp] of Object.entries(specials)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || addDays(date, 0) !== date) errs.push(`${date}: not a date`);
    if (!sp || typeof sp !== "object" || Array.isArray(sp)) {
      errs.push(`${date}: not an object`);
      continue;
    }
    for (const k of Object.keys(sp)) if (!["mute", "start", "day", "eve"].includes(k)) errs.push(`${date}: unknown key ${k}`);
    if ("mute" in sp && typeof sp.mute !== "boolean") errs.push(`${date}: mute must be true or false`);
    if ("start" in sp && !(typeof sp.start === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(sp.start))) errs.push(`${date}: start must be "HH:MM"`);
    for (const kind of ["day", "eve"]) {
      const n = sp[kind];
      if (n === undefined || n === true) continue;
      if (!n || typeof n !== "object" || Array.isArray(n)) {
        errs.push(`${date}.${kind}: must be true or { ja, en }`);
        continue;
      }
      for (const [lang, text] of Object.entries(n)) {
        if (lang !== "ja" && lang !== "en") errs.push(`${date}.${kind}: unknown language ${lang}`);
        if (!text || typeof text !== "object") {
          errs.push(`${date}.${kind}.${lang}: must be an object`);
          continue;
        }
        for (const [k, v] of Object.entries(text)) {
          if (!TEXT_KEYS.includes(k)) errs.push(`${date}.${kind}.${lang}: unknown key ${k}`);
          else if (typeof v !== "string") errs.push(`${date}.${kind}.${lang}.${k}: must be text`);
        }
      }
    }
  }
  return errs;
}

// The stored JSON → specials. Anything wrong makes it {} (with a log line), so a mistake there
// can never stop the usual notifications.
export function parseSpecials(text) {
  if (!text) return {};
  try {
    const sp = JSON.parse(text);
    const errs = checkSpecials(sp);
    if (!errs.length) return sp;
    console.error("specials ignored:", errs.join("; "));
  } catch (err) {
    console.error("specials ignored:", err.message);
  }
  return {};
}

const specialOf = (specials, date) => (specials && specials[date]) || {};

/* ---------- When to send ---------- */

export const NO_TIMES_SUMMARY = 7 * 60 + 30; // the day's list at 7:30 when no times are known

// Reminders due in the minutes (from, to] of `date` for one set of prefs. Each:
// { slot, kind: "day" | "next" | "eve", start, date? }. "eve" is the next day's list (`date`).
// When the day's list and the reminders come equally early, the list stands in for the
// reminder of the first lesson, so it doesn't come twice. `specials` can mute a date or add a
// list on a day without lessons (see above).
export function dueReminders(data, date, from, to, prefs = DEFAULT_PREFS, specials = {}) {
  // (from, to] can span several minutes after a late or skipped run.
  const hit = (at) => from < at && at <= to;
  const hasLessons = (d) => Boolean(d && !d.event && d.slots && d.slots.length);
  const out = [];
  if (prefs.eve !== null && hit(prefs.eve)) {
    const tomorrow = addDays(date, 1);
    const ts = specialOf(specials, tomorrow);
    if (!ts.mute && (hasLessons(data.days[tomorrow]) || ts.eve)) out.push({ slot: null, kind: "eve", start: null, date: tomorrow });
  }
  const sp = specialOf(specials, date);
  const d = data.days[date];
  if (sp.mute) return out;
  let starts;
  if (hasLessons(d)) {
    starts = d.slots.map((s) => {
      const t = times(data, date, s.periods);
      return t ? toMinutes(t[0]) : null;
    });
  } else if (sp.day) {
    starts = []; // a day without lessons: only the list, when it has its own
  } else return out;
  const known = starts.filter((m) => m !== null);
  if (sp.start && !known.length) known.push(toMinutes(sp.start));
  const first = known.length ? Math.min(...known) : null;
  let covered = false; // the first lesson's reminder is in the day's list
  if (prefs.day && "at" in prefs.day) {
    if (hit(prefs.day.at)) out.push({ slot: null, kind: "day", start: first });
  } else if (prefs.day && first === null) {
    if (hit(NO_TIMES_SUMMARY)) out.push({ slot: null, kind: "day", start: null });
  } else if (prefs.day) {
    const at = first - prefs.day.lead;
    // Skip it once the first lesson has begun.
    if (hit(at) && to < first) out.push({ slot: null, kind: "day", start: first });
    covered = prefs.day.lead === prefs.next;
  }
  if (prefs.next) {
    starts.forEach((start, slot) => {
      if (start === null || (covered && start === first)) return;
      const at = start - prefs.next;
      if (hit(at) && to < start) out.push({ slot, kind: "next", start });
    });
  }
  return out;
}

// Whether anyone, whatever they chose, could have a reminder in (from, to]: when nobody can,
// the cron job doesn't read the subscriptions at all.
export function anyDue(data, date, from, to, specials = {}) {
  const none = { change: false, day: null, next: null, eve: null };
  const probes = [
    ...CHOICES.dayLead.map((lead) => ({ ...none, day: { lead } })),
    ...CHOICES.dayAt.map((at) => ({ ...none, day: { at: toMinutes(at) } })),
    ...CHOICES.next.map((next) => ({ ...none, next })),
    ...CHOICES.eve.map((eve) => ({ ...none, eve: toMinutes(eve) })),
  ];
  return probes.some((p) => dueReminders(data, date, from, to, p, specials).length > 0);
}

/* ---------- Texts ---------- */

function lessonLine(l, s, prefs) {
  const parts = [s.period(l.periods)];
  if (prefs.time && l.start) parts.push(clock(l.start));
  parts.push(l.name);
  if (prefs.room && l.room) parts.push(s.room(l.room));
  return parts.join(" ") + (l.changed ? s.mark(s.changed) : "");
}

// The day's list. `tomorrow`: sent the evening before, titled so. With a special text for that
// date (see above) it is changed accordingly; on a day without lessons there is a list only
// when such a text is given ("Today's plan": the event and its note, unless replaced).
export function dayMessage(data, date, sel, lang, prefs = DEFAULT_PREFS, tomorrow = false, specials = {}) {
  const s = strings(lang);
  const plan = dayPlan(data, date, sel, lang);
  const special = specialOf(specials, date)[tomorrow ? "eve" : "day"];
  const text = special && typeof special === "object" ? special[lang] || special.ja || {} : {};
  let title, body;
  if (plan && !plan.event && plan.lessons.length) {
    title = (tomorrow ? s.eveTitle : s.dayTitle)(s.date(date), plan.type);
    body = plan.lessons.map((l) => lessonLine(l, s, prefs)).join("\n");
  } else if (special) {
    title = (tomorrow ? s.evePlanTitle : s.dayPlanTitle)(s.date(date));
    body = plan && plan.event ? [plan.event, plan.note].filter(Boolean).join("\n") : "";
  } else return null;
  if (text.title) title = text.title;
  if (typeof text.body === "string") body = text.body;
  body = [text.before, body, text.after].filter(Boolean).join("\n");
  return { title, body, tag: tomorrow ? "tt-eve" : "tt-day" };
}

export function nextMessage(data, date, slotIndex, sel, lang, minutesLeft, prefs = DEFAULT_PREFS) {
  const s = strings(lang);
  const l = lesson(data, date, data.days[date].slots[slotIndex], sel, lang);
  if (!l) return null;
  const parts = [s.period(l.periods)];
  if (prefs.time && l.start && l.end) parts.push(s.span(l.start, l.end));
  if (prefs.room && l.room) parts.push(s.room(l.room));
  if (l.changed) parts.push(s.changed);
  return { title: s.nextTitle(minutesLeft, l.name), body: parts.join(s.sep), tag: "tt-next" };
}

// What changed for this student between two versions of the data, from `fromDate` on.
// Lessons that already ended today (before `nowMinute`) are left out.
export function changeMessage(oldData, newData, fromDate, nowMinute, sel, lang) {
  const s = strings(lang);
  const dates = [...new Set([...Object.keys(oldData.days || {}), ...Object.keys(newData.days || {})])]
    .filter((d) => d >= fromDate)
    .sort();
  const lines = [];
  for (const date of dates) {
    const keep = (l) => !(date === fromDate && l.end && toMinutes(l.end) <= nowMinute);
    const a = dayPlan(oldData, date, sel, lang);
    const b = dayPlan(newData, date, sel, lang);
    const la = a && !a.event ? a.lessons.filter(keep) : [];
    const lb = b && !b.event ? b.lessons.filter(keep) : [];
    const ea = a && a.event;
    const eb = b && b.event;
    const md = s.date(date);
    if (ea || eb) {
      if (ea === eb) continue;
      if (eb) lines.push(`${md}: ${eb}`);
      else lines.push(`${md}: ${lb.length ? s.added : s.noClasses}`);
      continue;
    }
    if (!la.length && !lb.length) continue;
    if (!la.length) {
      lines.push(`${md}: ${s.added}`);
      continue;
    }
    if (!lb.length) {
      lines.push(`${md}: ${s.noClasses}`);
      continue;
    }
    const before = new Map(la.map((l) => [l.key, l]));
    const after = new Map(lb.map((l) => [l.key, l]));
    const keys = [...new Set([...lb.map((l) => l.key), ...la.map((l) => l.key)])].sort(
      (x, y) => Number(x.split("-")[0]) - Number(y.split("-")[0]),
    );
    for (const k of keys) {
      const x = before.get(k);
      const y = after.get(k);
      const p = s.period((y || x).periods);
      if (x && y) {
        if (x.name !== y.name) lines.push(`${md} ${p}: ${x.name} → ${y.name}`);
        else if (x.start && y.start && x.start !== y.start) lines.push(`${md} ${p} ${y.name}: ${s.from(x.start)} → ${s.from(y.start)}`);
      } else if (x) lines.push(`${md} ${p}: ${x.name} → ${s.none}`);
      else lines.push(`${md} ${p}: ${s.none} → ${y.name}`);
    }
  }
  if (!lines.length) return null;
  const shown = lines.slice(0, 4);
  if (lines.length > shown.length) shown.push(s.more(lines.length - shown.length));
  return { title: s.changeTitle, body: shown.join("\n"), tag: "tt-change" };
}
