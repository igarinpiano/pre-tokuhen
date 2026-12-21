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
    startedTitle: (name) => `始まっています：${name}`,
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
    startedTitle: (name) => `Started: ${name}`,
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

// The minute a cron run stands for, in ms. Cloudflare starts the run for minute x a fraction of a
// second early (its scheduledTime is about x-1:59.5), so a plain floor made every reminder one
// minute late. From :55 on, a time counts as the next minute.
export const EARLY_MS = 5000;
export function cronMinute(ms) {
  return Math.floor((ms + EARLY_MS) / 60000) * 60000;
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

// The day for one student: an all-day event, the lessons, or null when the date has no entry.
export function dayPlan(data, date, sel, lang) {
  const d = data.days[date];
  if (!d) return null;
  if (d.event) {
    const e = (data.events || {})[d.event];
    return { event: e ? e[lang] || e.ja : d.event };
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

// Notices for particular dates and one-time texts, the same for everyone. They are kept in the
// database (state "specials"), not in the public repository, so their texts stay unseen until
// they arrive. worker/README.md has the format; tools/specials.mjs checks, previews and uploads.
//
// days: { "YYYY-MM-DD": { … } }
//   mute: nothing about that date (no lists, no reminders, no evening list the day before);
//     timetable changes found on it wait (until `changes`, or the next day).
//   changes: "HH:MM": on that date, timetable changes wait until then.
//   start, sessions, name: a day without lessons (an event) gets the usual notices like a
//     school day: the list the evening before and in the morning, and a reminder before each
//     session ([{ start, end?, ja, en? }], or a single one at `start`). name: { ja, en } in
//     place of the event's name.
//   day / eve: texts for the day's list and the evening list the day before. On a day without
//     lessons, giving either also turns its notices on (with neither start nor sessions there
//     are no reminders, and the morning list comes at 7:30).
// once: [{ id, from, until?, newcomers?, ja, en }]: added to each device's first notification
//   on or after `from` (and until `until`), whichever that is for its settings, once per device.
//   Only devices turned on before `from` get it, unless newcomers is true.
//
// A text can set title, body (in place of the usual one), before / after (lines added above
// and below it) and, for a day without lessons, note (in place of the event's note; "" for
// none); what it leaves out stays as usual, and `true` keeps the usual texts. A once text's
// title takes the notification's place, and the usual title moves to the first line.
// A device in English gets the ja texts when there are no en ones.

const DAY_TEXT = ["title", "body", "before", "after", "note"];
const ONCE_TEXT = ["title", "before", "after"];
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && addDays(v, 0) === v;
const isTime = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function checkTexts(errs, where, n, keys) {
  if (!isObj(n)) return errs.push(`${where}: must be ${keys === DAY_TEXT ? "true or " : ""}{ ja, en }`);
  for (const [lang, text] of Object.entries(n)) {
    if (lang !== "ja" && lang !== "en") {
      errs.push(`${where}: unknown key ${lang}`);
      continue;
    }
    if (!isObj(text)) {
      errs.push(`${where}.${lang}: must be an object`);
      continue;
    }
    for (const [k, v] of Object.entries(text)) {
      if (!keys.includes(k)) errs.push(`${where}.${lang}: unknown key ${k}`);
      else if (typeof v !== "string") errs.push(`${where}.${lang}.${k}: must be text`);
    }
  }
}

// Checks specials and returns the problems (an empty list when there are none).
export function checkSpecials(specials) {
  const errs = [];
  if (!isObj(specials)) return ["not an object"];
  for (const k of Object.keys(specials)) if (k !== "days" && k !== "once") errs.push(`unknown key ${k}`);
  const days = specials.days ?? {};
  if (!isObj(days)) errs.push("days: must be an object");
  else {
    for (const [date, sp] of Object.entries(days)) {
      if (!isDate(date)) errs.push(`${date}: not a date`);
      if (!isObj(sp)) {
        errs.push(`${date}: must be an object`);
        continue;
      }
      for (const k of Object.keys(sp)) {
        if (!["mute", "changes", "start", "sessions", "name", "day", "eve"].includes(k)) errs.push(`${date}: unknown key ${k}`);
      }
      if ("mute" in sp && typeof sp.mute !== "boolean") errs.push(`${date}.mute: must be true or false`);
      for (const k of ["changes", "start"]) if (k in sp && !isTime(sp[k])) errs.push(`${date}.${k}: must be "HH:MM"`);
      if ("name" in sp) {
        if (!isObj(sp.name) || !Object.entries(sp.name).every(([l, v]) => (l === "ja" || l === "en") && typeof v === "string")) {
          errs.push(`${date}.name: must be { ja, en }`);
        }
      }
      if ("sessions" in sp) {
        if (!Array.isArray(sp.sessions) || !sp.sessions.length) errs.push(`${date}.sessions: must be a list`);
        else {
          sp.sessions.forEach((x, i) => {
            const where = `${date}.sessions[${i}]`;
            if (!isObj(x)) return errs.push(`${where}: must be an object`);
            for (const k of Object.keys(x)) if (!["start", "end", "ja", "en"].includes(k)) errs.push(`${where}: unknown key ${k}`);
            if (!isTime(x.start)) errs.push(`${where}.start: must be "HH:MM"`);
            if ("end" in x && !isTime(x.end)) errs.push(`${where}.end: must be "HH:MM"`);
            if (typeof x.ja !== "string" || !x.ja) errs.push(`${where}.ja: must be text`);
            if ("en" in x && typeof x.en !== "string") errs.push(`${where}.en: must be text`);
          });
        }
      }
      for (const kind of ["day", "eve"]) if (kind in sp && sp[kind] !== true) checkTexts(errs, `${date}.${kind}`, sp[kind], DAY_TEXT);
    }
  }
  const once = specials.once ?? [];
  if (!Array.isArray(once)) errs.push("once: must be a list");
  else {
    const ids = new Set();
    once.forEach((o, i) => {
      const where = `once[${i}]`;
      if (!isObj(o)) return errs.push(`${where}: must be an object`);
      for (const k of Object.keys(o)) if (!["id", "from", "until", "newcomers", "ja", "en"].includes(k)) errs.push(`${where}: unknown key ${k}`);
      if ("newcomers" in o && typeof o.newcomers !== "boolean") errs.push(`${where}.newcomers: must be true or false`);
      if (typeof o.id !== "string" || !/^[a-z0-9-]{1,30}$/.test(o.id)) errs.push(`${where}.id: must be lowercase letters, digits and -`);
      else if (ids.has(o.id)) errs.push(`${where}.id: ${o.id} is used twice`);
      ids.add(o.id);
      if (!isDate(o.from)) errs.push(`${where}.from: must be a date`);
      if ("until" in o && !isDate(o.until)) errs.push(`${where}.until: must be a date`);
      const texts = Object.fromEntries(Object.entries(o).filter(([k]) => k === "ja" || k === "en"));
      if (!texts.ja) errs.push(`${where}.ja: missing`);
      checkTexts(errs, where, texts, ONCE_TEXT);
    });
  }
  return errs;
}

const NO_SPECIALS = Object.freeze({ days: {}, once: [] });

// The stored JSON → specials. Anything wrong makes it empty (with a log line), so a mistake
// there can never stop the usual notifications.
export function parseSpecials(text) {
  if (!text) return NO_SPECIALS;
  try {
    const sp = JSON.parse(text);
    const errs = checkSpecials(sp);
    if (!errs.length) return { days: sp.days || {}, once: sp.once || [] };
    console.error("specials ignored:", errs.join("; "));
  } catch (err) {
    console.error("specials ignored:", err.message);
  }
  return NO_SPECIALS;
}

const specialOf = (specials, date) => (specials && specials.days && specials.days[date]) || {};
const hasLessons = (d) => Boolean(d && !d.event && d.slots && d.slots.length);
const pick = (texts, lang) => (isObj(texts) ? texts[lang] || texts.ja || {} : {});

// Whether a day without lessons gets notices.
const planned = (sp) => Boolean(sp.start || sp.sessions || sp.day || sp.eve);

// A day without lessons that gets notices: its name, note and sessions ({ name, start, end }),
// or null.
export function eventPlan(data, date, lang, specials) {
  const d = data.days[date];
  const sp = specialOf(specials, date);
  if (hasLessons(d) || sp.mute || !planned(sp)) return null;
  const e = d && d.event ? (data.events || {})[d.event] : null;
  const name = (sp.name && (sp.name[lang] || sp.name.ja)) || (e ? e[lang] || e.ja : d && d.event) || null;
  const note = e && e.note ? e.note[lang] || e.note.ja : null;
  const sessions = sp.sessions
    ? sp.sessions.map((x) => ({ name: x[lang] || x.ja, start: x.start, end: x.end || null }))
    : sp.start
      ? [{ name: null, start: sp.start, end: null }]
      : [];
  return { name, note, sessions };
}

// Whether timetable changes found now wait: on a muted date, or before that date's `changes`.
export function holdChanges(specials, date, minute) {
  const sp = specialOf(specials, date);
  if (sp.changes) return minute < toMinutes(sp.changes);
  return Boolean(sp.mute);
}

// Midnight in Japan at the start of `date`, in ms since 1970.
const jstMidnight = (date) => Date.parse(`${date}T00:00:00+09:00`);

// The once texts that a device still has to get today: those it hasn't had (`received`,
// "id,id") and, unless they say newcomers, only if it was turned on (`created`, ms) before
// their `from` date, so a device turned on in the new year gets no New Year's greeting.
export function pendingOnce(specials, date, received = "", created = 0) {
  const got = new Set(String(received || "").split(",").filter(Boolean));
  return ((specials && specials.once) || []).filter(
    (o) => o.from <= date && (!o.until || date <= o.until) && !got.has(o.id) && (o.newcomers || Number(created) < jstMidnight(o.from)),
  );
}

// Which of a device's notifications in one run takes the once texts: a list before a reminder,
// a reminder before a change notice. `kinds`: "eve" | "day" | "next" | "change" for each.
export function onceTarget(kinds) {
  for (const k of ["eve", "day", "next", "change"]) {
    const i = kinds.indexOf(k);
    if (i >= 0) return i;
  }
  return kinds.length ? 0 : -1;
}

// A device's notifications from one run go out as separate pushes at the same moment. Apple's
// push service keeps only one notification per app for a device it can't reach right then (for
// example an iPhone asleep at 6:00), and which one it keeps is up to Apple: the morning list and
// a change notice sent together could leave just the change notice. So when one run has more
// than one notification for a device, each push also carries the others (`also`), with an `id`
// for each and `until`, when it stops being of use. The service worker (sw.js) shows whichever of
// them it hasn't shown yet, so one push that gets through brings all of them, still as separate
// notifications. A push that would grow too big for the push services carries no copies.
export const BUNDLE_MAX_BYTES = 3000; // payloads may be 4096 bytes after encryption (Apple, FCM)

export function bundleRun(entries, at) {
  if (entries.length < 2) return entries;
  const minute = Math.round(at / 60000);
  const copies = entries.map(([message, opts], i) => ({
    ...message,
    id: `${minute}-${i}`,
    until: at + Math.max(0, Math.round(opts.ttl || 0)) * 1000,
  }));
  return entries.map(([, opts], i) => {
    const own = copies[i];
    const withAlso = { ...own, also: copies.filter((_, j) => j !== i) };
    const fits = new TextEncoder().encode(JSON.stringify({ ...withAlso, url: "./" })).length <= BUNDLE_MAX_BYTES;
    return [fits ? withAlso : own, opts];
  });
}

export function applyOnce(message, items, lang) {
  let { title, body } = message;
  let retitled = false;
  for (const o of items) {
    const t = pick(o, lang);
    if (t.title) {
      body = [title, body].filter(Boolean).join("\n");
      title = t.title;
      retitled = true;
    }
    body = [t.before, body, t.after].filter(Boolean).join("\n");
  }
  const out = { ...message, title, body };
  // The once title stays: the device mustn't swap it for the minutes left (see nextMessage).
  if (retitled) {
    delete out.soon;
    delete out.started;
  }
  return out;
}

/* ---------- When to send ---------- */

export const NO_TIMES_SUMMARY = 7 * 60 + 30; // the day's list at 7:30 when no times are known

// Reminders due in the minutes (from, to] of `date` for one set of prefs. Each:
// { slot, kind: "day" | "next" | "eve", start, date? }. "eve" is the next day's list (`date`).
// When the day's list and the reminders come equally early, the list stands in for the
// reminder of the first lesson, so it doesn't come twice. `specials` can mute a date or give a
// day without lessons notices of its own (see above); `slot` is then the session.
export function dueReminders(data, date, from, to, prefs = DEFAULT_PREFS, specials = NO_SPECIALS) {
  // (from, to] can span several minutes after a late or skipped run.
  const hit = (at) => from < at && at <= to;
  const out = [];
  if (prefs.eve !== null && hit(prefs.eve)) {
    const tomorrow = addDays(date, 1);
    const ts = specialOf(specials, tomorrow);
    if (!ts.mute && (hasLessons(data.days[tomorrow]) || eventPlan(data, tomorrow, "ja", specials))) {
      out.push({ slot: null, kind: "eve", start: null, date: tomorrow });
    }
  }
  const d = data.days[date];
  if (specialOf(specials, date).mute) return out;
  let starts;
  if (hasLessons(d)) {
    starts = d.slots.map((s) => {
      const t = times(data, date, s.periods);
      return t ? toMinutes(t[0]) : null;
    });
  } else {
    const ev = eventPlan(data, date, "ja", specials);
    if (!ev) return out;
    starts = ev.sessions.map((x) => toMinutes(x.start));
  }
  const known = starts.filter((m) => m !== null);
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
export function anyDue(data, date, from, to, specials = NO_SPECIALS) {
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

// The day's list. `tomorrow`: sent the evening before, titled so. Special texts for that date
// (see above) change it; a day without lessons that gets notices has "Today's plan": its name,
// sessions and note.
export function dayMessage(data, date, sel, lang, prefs = DEFAULT_PREFS, tomorrow = false, specials = NO_SPECIALS) {
  const s = strings(lang);
  const text = pick(specialOf(specials, date)[tomorrow ? "eve" : "day"], lang);
  const plan = dayPlan(data, date, sel, lang);
  let title, lines;
  if (plan && !plan.event && plan.lessons.length) {
    title = (tomorrow ? s.eveTitle : s.dayTitle)(s.date(date), plan.type);
    lines = plan.lessons.map((l) => lessonLine(l, s, prefs));
  } else {
    const ev = eventPlan(data, date, lang, specials);
    if (!ev) return null;
    title = (tomorrow ? s.evePlanTitle : s.dayPlanTitle)(s.date(date));
    const single = ev.sessions.length === 1 && !ev.sessions[0].name ? ev.sessions[0] : null;
    lines = [
      [ev.name, single && prefs.time ? s.from(single.start) : null].filter(Boolean).join(" "),
      ...(single ? [] : ev.sessions.map((x) => [prefs.time ? clock(x.start) : null, x.name].filter(Boolean).join(" "))),
      "note" in text ? text.note : ev.note,
    ];
  }
  if (text.title) title = text.title;
  if (typeof text.body === "string") lines = [text.body];
  const body = [text.before, ...lines, text.after].filter(Boolean).join("\n");
  return { title, body, tag: tomorrow ? "tt-eve" : "tt-day" };
}

// Epoch ms of a time ("HH:MM") on a date in Japan.
const epoch = (date, hhmm) => Date.parse(`${date}T00:00:00+09:00`) + toMinutes(hhmm) * 60000;

// A reminder that the push service delivers late is still worth having for the first minutes of
// the lesson (iPhones in standby or Low Power Mode can hold a push for many minutes). So it says when the
// lesson starts and ends (`starts`, `ends`, epoch ms; `ends` null when not known), and the
// service worker writes the title when it shows it: `soon` with {n} for the minutes left, or
// `started` once the lesson has begun. `title` is the same as `soon` at the time of sending.
const timing = (s, date, name, start, end) =>
  start ? { soon: s.nextTitle("{n}", name), started: s.startedTitle(name), starts: epoch(date, start), ends: end ? epoch(date, end) : null } : {};

// Seconds a reminder stays deliverable: until 10 minutes after the lesson starts (or its end, if
// that comes sooner). Later than that it is no use: on 12/21 Apple held the 9:00 reminder for
// period 1 and showed it at 10:00 beside the one for period 2.
export const LATE_LIMIT = 10 * 60 * 1000;
export function reminderTtl(message, nowMs) {
  const late = message.starts ? message.starts + LATE_LIMIT : nowMs;
  const until = message.ends ? Math.min(message.ends, late) : late;
  return Math.max(60, Math.round((until - nowMs) / 1000));
}

export function nextMessage(data, date, slotIndex, sel, lang, minutesLeft, prefs = DEFAULT_PREFS, specials = NO_SPECIALS) {
  const s = strings(lang);
  if (!hasLessons(data.days[date])) {
    const ev = eventPlan(data, date, lang, specials);
    const x = ev && ev.sessions[slotIndex];
    if (!x) return null;
    const parts = [];
    if (x.name && ev.name) parts.push(ev.name);
    if (prefs.time) parts.push(x.end ? s.span(x.start, x.end) : s.from(x.start));
    const name = x.name || ev.name;
    return { title: s.nextTitle(minutesLeft, name), body: parts.join(s.sep), tag: "tt-next", ...timing(s, date, name, x.start, x.end) };
  }
  const l = lesson(data, date, data.days[date].slots[slotIndex], sel, lang);
  if (!l) return null;
  const parts = [s.period(l.periods)];
  if (prefs.time && l.start && l.end) parts.push(s.span(l.start, l.end));
  if (prefs.room && l.room) parts.push(s.room(l.room));
  if (l.changed) parts.push(s.changed);
  return { title: s.nextTitle(minutesLeft, l.name), body: parts.join(s.sep), tag: "tt-next", ...timing(s, date, l.name, l.start, l.end) };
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
