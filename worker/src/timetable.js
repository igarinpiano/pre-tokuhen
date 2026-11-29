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
    welcomeBody: "時間割が変わったときと、授業の10分前にお知らせします。",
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
    welcomeBody: "You'll hear about timetable changes, and about each lesson 10 minutes before it starts.",
    testTitle: "Test notification",
    testBody: "Notifications are getting through.",
  },
};

export const strings = (lang) => S[lang] || S.ja;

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

/* ---------- When to send ---------- */

export const LEAD = 10; // minutes before a lesson
export const NO_TIMES_SUMMARY = 7 * 60 + 30; // the day's list at 7:30 when no times are known

// Reminders due in the minutes (from, to] of `date`: the day's list before its first lesson,
// the next lesson before each of the others. Each: { slot, kind: "day" | "next", start }.
export function dueReminders(data, date, from, to) {
  const d = data.days[date];
  if (!d || d.event || !d.slots || !d.slots.length) return [];
  const starts = d.slots.map((s) => {
    const t = times(data, date, s.periods);
    return t ? toMinutes(t[0]) : null;
  });
  const known = starts.filter((m) => m !== null);
  if (!known.length) return from < NO_TIMES_SUMMARY && NO_TIMES_SUMMARY <= to ? [{ slot: null, kind: "day", start: null }] : [];
  const first = Math.min(...known);
  const out = [];
  let daySent = false;
  starts.forEach((start, slot) => {
    if (start === null) return;
    const at = start - LEAD;
    // (from, to] can span several minutes after a late or skipped run; skip lessons already begun.
    if (!(from < at && at <= to && to < start)) return;
    if (start === first) {
      // Slots that start together with the first one are covered by the day's list.
      if (!daySent) out.push({ slot, kind: "day", start });
      daySent = true;
    } else out.push({ slot, kind: "next", start });
  });
  return out;
}

/* ---------- Texts ---------- */

function lessonLine(l, s, withTime = true) {
  const parts = [s.period(l.periods)];
  if (withTime && l.start) parts.push(clock(l.start));
  parts.push(l.name);
  if (l.room) parts.push(s.room(l.room));
  return parts.join(" ") + (l.changed ? s.mark(s.changed) : "");
}

export function dayMessage(data, date, sel, lang) {
  const s = strings(lang);
  const plan = dayPlan(data, date, sel, lang);
  if (!plan || plan.event || !plan.lessons.length) return null;
  return {
    title: s.dayTitle(s.date(date), plan.type),
    body: plan.lessons.map((l) => lessonLine(l, s)).join("\n"),
    tag: "tt-day",
  };
}

export function nextMessage(data, date, slotIndex, sel, lang, minutesLeft) {
  const s = strings(lang);
  const l = lesson(data, date, data.days[date].slots[slotIndex], sel, lang);
  if (!l) return null;
  const parts = [s.period(l.periods)];
  if (l.start && l.end) parts.push(s.span(l.start, l.end));
  if (l.room) parts.push(s.room(l.room));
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
