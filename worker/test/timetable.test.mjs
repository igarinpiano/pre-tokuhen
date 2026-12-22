import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BUNDLE_MAX_BYTES, DEFAULT_PREFS, anyDue, applyOnce, bundleRun, changeMessage, checkSpecials, cronMinute, dayMessage, dueReminders, formatPrefs, holdChanges, jst, nextMessage, onceTarget, parsePrefs, parseSel, parseSpecials,
  pendingOnce, reminderTtl, toMinutes,
} from "../src/timetable.js";

const real = JSON.parse(readFileSync(new URL("../../data/timetable.json", import.meta.url), "utf8"));
const clone = (x) => JSON.parse(JSON.stringify(x));
// The tests of event days and special days use 1/5–1/6 as event days, as they were before the
// real file got the K-pack timetable (tested on its own below), and 1/7 as a day without times,
// as it was before the real file got its morning-SHR times (also tested on their own below).
const data = clone(real);
data.days["2027-01-05"] = { event: "kpack" };
data.days["2027-01-06"] = { event: "kpack" };
data.days["2027-01-07"].bells = null;
const sel = parseSel("class=3&division=l&soc-bckl=pol");
// Runs the cron once a minute through the whole day, as the Worker does.
const wholeDay = (date, prefs, specials) => {
  const out = [];
  for (let m = 0; m < 1440; m++) out.push(...dueReminders(data, date, m - 1, m, prefs, specials).map((r) => ({ ...r, at: m })));
  return out;
};
const hm = (r) => [r.kind, `${Math.floor(r.at / 60)}:${String(r.at % 60).padStart(2, "0")}`];

test("jst", () => {
  assert.deepEqual(jst(Date.UTC(2026, 10, 29, 23, 30)), { date: "2026-11-30", minute: 8 * 60 + 30 });
});

test("cronMinute: from :55 on, a time counts as the next minute", () => {
  const x = Date.UTC(2026, 11, 11, 5, 40); // 14:40 in Japan
  assert.equal(cronMinute(x - 500), x); // Cloudflare's run for 14:40 (scheduledTime 14:39:59.5)
  assert.equal(cronMinute(x - 5000), x); // 14:39:55
  assert.equal(cronMinute(x - 5001), x - 60000); // 14:39:54.999 is still 14:39
  assert.equal(cronMinute(x), x);
  assert.equal(cronMinute(x + 30000), x);
  assert.equal(jst(cronMinute(Date.UTC(2026, 11, 11, 14, 59, 59, 500))).date, "2026-12-12"); // 23:59:59.5 is the next day's 0:00
});

// The cron job's windows as tick() works them out, for runs that start `early` ms before each
// minute. Runs before `switchAt` (a minute of the day) round as the old code did (floor).
const cronDay = (date, early, switchAt = 0, lastTick = 0) => {
  const midnight = Date.parse(`${date}T00:00:00+09:00`);
  let last = lastTick;
  const out = [];
  for (let m = 0; m < 1440; m++) {
    const scheduled = midnight + m * 60000 - early;
    const at = m < switchAt ? Math.floor(scheduled / 60000) * 60000 : cronMinute(scheduled);
    const nowMinute = at / 60000;
    const { date: today, minute } = jst(at);
    const behind = last ? Math.min(nowMinute - last, 15) : 1;
    last = nowMinute;
    if (today !== date || behind <= 0) continue;
    out.push(...dueReminders(data, today, minute - behind, minute).map((r) => ({ ...r, at: m })));
  }
  return out;
};

test("cron runs that start early send each reminder once, in its own minute", () => {
  const due = [["day", toMinutes("08:30")], ["next", toMinutes("09:35")], ["next", toMinutes("12:30")], ["next", toMinutes("13:35")]];
  const before = Math.floor(Date.parse("2026-11-29T23:59:00+09:00") / 60000);
  for (const early of [100, 500, 1000, 4999]) {
    assert.deepEqual(cronDay("2026-11-30", early, 0, before).map((r) => [r.kind, r.at]), due, `${early} ms early`);
  }
  // A run that starts after the minute is still in that minute.
  assert.deepEqual(cronDay("2026-11-30", -800, 0, before).map((r) => [r.kind, r.at]), due);
});

test("the first runs after deploying the fix: nothing missed, nothing twice", () => {
  const before = Math.floor(Date.parse("2026-11-29T23:59:00+09:00") / 60000);
  for (let switchAt = toMinutes("08:20"); switchAt <= toMinutes("13:40"); switchAt++) {
    const sent = cronDay("2026-11-30", 500, switchAt, before);
    assert.deepEqual(sent.map((r) => r.kind), ["day", "next", "next", "next"], `switch at ${switchAt}`);
    for (const r of sent) {
      const dueAt = r.kind === "day" ? toMinutes("08:30") : r.start - 10;
      // One minute late (as before) only for a reminder due in the minute of the switch itself.
      assert.equal(r.at, dueAt + (dueAt < switchAt ? 1 : 0), `switch at ${switchAt}`);
    }
  }
});

test("reminders on a normal day: the list before period 1, then each lesson", () => {
  assert.deepEqual(
    wholeDay("2026-11-30").map((r) => [r.kind, r.at]),
    [["day", toMinutes("08:30")], ["next", toMinutes("09:35")], ["next", toMinutes("12:30")], ["next", toMinutes("13:35")]],
  );
  // Exactly one minute: 8:30 sends the list, 8:29 and 8:31 send nothing.
  assert.equal(dueReminders(data, "2026-11-30", 8 * 60 + 29, 8 * 60 + 30).length, 1);
  assert.equal(dueReminders(data, "2026-11-30", 8 * 60 + 28, 8 * 60 + 29).length, 0);
  assert.equal(dueReminders(data, "2026-11-30", 8 * 60 + 30, 8 * 60 + 31).length, 0);
  // A run five minutes late still sends; once the lesson has begun it doesn't.
  assert.equal(dueReminders(data, "2026-11-30", 8 * 60 + 29, 8 * 60 + 35).length, 1);
  assert.equal(dueReminders(data, "2026-11-30", 8 * 60 + 29, 8 * 60 + 40).length, 0);
});

test("Thursday times, event days and days without times", () => {
  assert.ok(wholeDay("2026-12-03").some((r) => r.start === toMinutes("12:25")));
  assert.deepEqual(wholeDay("2027-01-05"), []);
  assert.deepEqual(wholeDay("2026-12-26"), []);
  assert.deepEqual(wholeDay("2027-01-07"), [{ slot: null, kind: "day", start: null, at: 7 * 60 + 30 }]);
  assert.equal(dueReminders(data, "2027-01-07", 7 * 60 + 29, 7 * 60 + 30).length, 1);
});

test("K-pack days: their own times, and the day's type in the title", () => {
  const day = (date, prefs) => {
    const out = [];
    for (let m = 0; m < 1440; m++) out.push(...dueReminders(real, date, m - 1, m, prefs).map((r) => ({ ...r, at: m })));
    return out.map(hm);
  };
  assert.deepEqual(day("2027-01-05"), [["day", "8:30"], ["next", "9:40"], ["next", "10:50"], ["next", "11:40"], ["next", "13:25"], ["next", "15:00"]]);
  assert.deepEqual(day("2027-01-06"), [["day", "8:30"], ["next", "9:40"], ["next", "10:50"], ["next", "11:40"], ["next", "13:05"], ["next", "14:30"]]);
  assert.deepEqual(day("2027-01-04", parsePrefs("eve=2000&day=0&next=0")), [["eve", "20:00"]]);
  const m = dayMessage(real, "2027-01-05", sel, "ja");
  assert.equal(m.title, "今日の時間割 1/5（火） Kパック");
  assert.equal(m.body.split("\n")[3], "4時間目 11:50 国語 234教室");
  const n = nextMessage(real, "2027-01-06", 4, sel, "ja", 10);
  assert.deepEqual([n.title, n.body], ["あと10分：数学②", "5時間目 · 13:15〜14:25 · 234教室"]);
});

test("1/7–1/8: SHR in the morning, lessons from 9:00", () => {
  const day = (date, prefs) => {
    const out = [];
    for (let m = 0; m < 1440; m++) out.push(...dueReminders(real, date, m - 1, m, prefs).map((r) => ({ ...r, at: m })));
    return out.map(hm);
  };
  assert.deepEqual(day("2027-01-07"), [["day", "8:50"], ["next", "9:55"], ["next", "12:35"], ["next", "13:40"]]);
  assert.deepEqual(day("2027-01-08"), [["day", "8:50"], ["next", "9:55"], ["next", "11:00"], ["next", "12:35"], ["next", "14:45"]]);
  assert.deepEqual(day("2027-01-08", parsePrefs("day=t0600")).slice(0, 2), [["day", "6:00"], ["next", "8:50"]]);
  const m = dayMessage(real, "2027-01-08", sel, "ja");
  assert.equal(m.title, "今日の時間割 1/8（金）");
  assert.equal(m.body.split("\n")[0], "1時間目 9:00 物理 242教室");
  const n = nextMessage(real, "2027-01-07", 2, sel, "ja", 10);
  assert.deepEqual([n.title, n.body], ["あと10分：物理", "4時間目 · 12:45〜13:40 · 242教室"]);
});

test("texts", () => {
  const day = dayMessage(data, "2026-11-30", sel, "ja");
  assert.equal(day.title, "今日の時間割 11/30（月）");
  assert.equal(day.body.split("\n")[0], "1時間目 8:40 化学 242教室");
  assert.equal(day.body.split("\n")[1], "2–3時間目 9:45 英語 234教室");
  const next = nextMessage(data, "2026-12-01", 2, sel, "ja", 10);
  assert.equal(next.title, "あと10分：政経");
  assert.equal(next.body, "4時間目 · 12:40〜13:35");
  const en = nextMessage(data, "2026-11-30", 1, sel, "en", 10);
  assert.equal(en.title, "In 10 min: English");
  assert.equal(en.body, "P2–3 · 9:45–11:45 · Room 234");
  // When the lesson starts and ends, for the device to write the title when it shows it.
  assert.equal(next.soon, "あと{n}分：政経");
  assert.equal(next.started, "始まっています：政経");
  assert.equal(next.starts, Date.parse("2026-12-01T12:40:00+09:00"));
  assert.equal(next.ends, Date.parse("2026-12-01T13:35:00+09:00"));
  assert.equal(en.started, "Started: English");
  console.log(day.body);
});

test("changes for this student only", () => {
  const changed = clone(data);
  changed.days["2026-12-02"].slots[0].cells["3"] = "ja"; // class 3, periods 1–2: m2 → ja
  changed.days["2026-12-02"].slots[0].cells["5"] = "en"; // someone else's
  const m = changeMessage(data, changed, "2026-11-30", 0, sel, "ja");
  assert.equal(m.title, "時間割が変わりました");
  assert.equal(m.body, "12/2（水） 1–2時間目: 数学② → 国語");
  assert.equal(changeMessage(data, changed, "2026-11-30", 0, parseSel("class=1&division=a"), "ja"), null);
  assert.equal(changeMessage(data, changed, "2026-12-03", 0, sel, "ja"), null, "past days are left out");
  // Today's lessons that have ended are left out.
  assert.equal(changeMessage(data, changed, "2026-12-02", toMinutes("10:50"), sel, "ja"), null);
});

test("changed times, added days and events", () => {
  const changed = clone(data);
  changed.days["2026-12-03"].bells = "normal"; // Thursday times → normal: period 4 starts at 12:40
  changed.days["2026-12-28"] = clone(data.days["2026-11-30"]);
  changed.days["2026-12-04"] = { event: "kpack" };
  const m = changeMessage(data, changed, "2026-11-30", 0, sel, "ja");
  assert.deepEqual(m.body.split("\n"), [
    "12/3（木） 4時間目 物理: 12:25〜 → 12:40〜",
    "12/3（木） 5–6時間目 数学①: 13:30〜 → 13:45〜",
    "12/4（金）: 河合塾 Kパック模試",
    "12/28（月）: 時間割が追加されました",
  ]);
});

test("settings: read, written back, and anything unknown refused", () => {
  assert.deepEqual(parsePrefs(""), DEFAULT_PREFS);
  assert.equal(formatPrefs(DEFAULT_PREFS), "");
  const p = parsePrefs("chg=0&day=t0700&next=5&eve=2100&room=0&time=1");
  assert.deepEqual(p, { change: false, day: { at: 7 * 60 }, next: 5, eve: 21 * 60, room: false, time: true });
  assert.equal(formatPrefs(p), "chg=0&day=t0700&next=5&eve=2100&room=0");
  assert.deepEqual(parsePrefs("day=0&next=0"), { ...DEFAULT_PREFS, day: null, next: null });
  assert.deepEqual(parsePrefs("day=b30"), { ...DEFAULT_PREFS, day: { lead: 30 } });
  // Not among the choices: the default stays.
  assert.deepEqual(parsePrefs("day=b7&next=3&eve=0315&chg=x&day2=1"), DEFAULT_PREFS);
  assert.deepEqual(parsePrefs("day=t0705"), DEFAULT_PREFS);
});

test("settings: when the reminders come", () => {
  // The list 30 minutes before period 1, a reminder 5 minutes before every lesson (period 1 too).
  assert.deepEqual(wholeDay("2026-11-30", parsePrefs("day=b30&next=5")).map(hm), [
    ["day", "8:10"], ["next", "8:35"], ["next", "9:40"], ["next", "12:35"], ["next", "13:40"],
  ]);
  // The list at 7:00, no reminders, tomorrow's list at 20:00.
  assert.deepEqual(wholeDay("2026-11-30", parsePrefs("day=t0700&next=0&eve=2000")).map(hm), [["day", "7:00"], ["eve", "20:00"]]);
  assert.equal(wholeDay("2026-11-30", parsePrefs("eve=2000")).find((r) => r.kind === "eve").date, "2026-12-01");
  // Only reminders: period 1 gets one too, now that no list stands in for it.
  assert.deepEqual(wholeDay("2026-11-30", parsePrefs("day=0")).map(hm)[0], ["next", "8:30"]);
  assert.deepEqual(wholeDay("2026-11-30", parsePrefs("day=0&next=0")), []);
  // A day without times: the list at 7:30 by default, or at the chosen time.
  assert.deepEqual(wholeDay("2027-01-07", parsePrefs("day=b60")).map(hm), [["day", "7:30"]]);
  assert.deepEqual(wholeDay("2027-01-07", parsePrefs("day=t0630")).map(hm), [["day", "6:30"]]);
  // No evening list before an event day or a day off.
  assert.deepEqual(wholeDay("2027-01-04", parsePrefs("eve=2000&day=0&next=0")), []);
  assert.deepEqual(wholeDay("2026-12-04", parsePrefs("eve=2000&day=0&next=0")), []);
});

test("anyDue covers every choice", () => {
  const all = ["", "day=b15", "day=b30", "day=b60", "day=t0600", "day=t0630", "day=t0700", "day=t0730", "day=t0800", "next=5", "next=15", "next=20", "eve=1900", "eve=2000", "eve=2100", "eve=2200"];
  for (const date of ["2026-11-30", "2026-12-03", "2027-01-07"]) {
    for (let m = 0; m < 1440; m++) {
      const someone = all.some((q) => dueReminders(data, date, m - 1, m, parsePrefs(q)).length);
      assert.equal(anyDue(data, date, m - 1, m), someone, `${date} ${m}`);
    }
  }
});

test("settings: what the texts show", () => {
  const bare = parsePrefs("room=0&time=0");
  assert.equal(dayMessage(data, "2026-11-30", sel, "ja", bare).body.split("\n")[1], "2–3時間目 英語");
  assert.equal(nextMessage(data, "2026-11-30", 1, sel, "ja", 5, bare).body, "2–3時間目");
  assert.equal(nextMessage(data, "2026-11-30", 1, sel, "ja", 5, parsePrefs("time=0")).body, "2–3時間目 · 234教室");
  const eve = dayMessage(data, "2026-12-01", sel, "ja", DEFAULT_PREFS, true);
  assert.equal(eve.title, "明日の時間割 12/1（火）");
  assert.equal(eve.tag, "tt-eve");
  assert.equal(dayMessage(data, "2026-12-01", sel, "en", DEFAULT_PREFS, true).title, "Tomorrow: Tue, Dec 1");
});

/* Special days. The texts here are made up; the real ones are kept in the database. */

const specials = {
  days: {
    "2027-01-05": { start: "08:40", name: { ja: "模試1日目", en: "Mock exam, day 1" } },
    "2027-01-06": {
      sessions: [
        { start: "09:00", end: "10:00", ja: "理科", en: "Science" },
        { start: "10:30", ja: "数学" },
      ],
      day: { ja: { note: "" } },
    },
    "2026-12-07": { mute: true },
    "2026-12-08": { day: { ja: { before: "前に添える" }, en: { after: "Added after" } } },
    "2027-01-16": { mute: true },
    "2027-01-17": { mute: true, changes: "19:00" },
    "2027-01-18": { start: "08:40" },
  },
  once: [
    { id: "hello", from: "2027-01-01", until: "2027-01-08", ja: { title: "あいさつ", before: "前文" }, en: { title: "Hello" } },
    { id: "bye", from: "2027-01-17", ja: { before: "おつかれ" } },
  ],
};
const morning = parsePrefs("eve=2000"); // the defaults, plus tomorrow's list at 20:00
const dm = (date, lang = "ja", prefs = DEFAULT_PREFS, eve = false) => dayMessage(data, date, sel, lang, prefs, eve, specials);

test("specials: checked, and a broken one is ignored", () => {
  assert.deepEqual(checkSpecials(specials), []);
  assert.deepEqual(checkSpecials({ x: 1, days: { "2027-02-30": { mute: "yes", start: "8:40", sessions: [{ end: "x" }], day: { fr: {}, ja: { titel: "x", body: 1 } }, y: 1 } }, once: [{ id: "A", from: "x", en: {} }] }), [
    "unknown key x",
    "2027-02-30: not a date",
    "2027-02-30: unknown key y",
    "2027-02-30.mute: must be true or false",
    '2027-02-30.start: must be "HH:MM"',
    '2027-02-30.sessions[0].start: must be "HH:MM"',
    '2027-02-30.sessions[0].end: must be "HH:MM"',
    "2027-02-30.sessions[0].ja: must be text",
    "2027-02-30.day: unknown key fr",
    "2027-02-30.day.ja: unknown key titel",
    "2027-02-30.day.ja.body: must be text",
    "once[0].id: must be lowercase letters, digits and -",
    "once[0].from: must be a date",
    "once[0].ja: missing",
  ]);
  const log = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(parseSpecials("{"), { days: {}, once: [] });
    assert.deepEqual(parseSpecials('{"days": {"2027-01-05": {"day": "hi"}}}'), { days: {}, once: [] });
  } finally {
    console.error = log;
  }
  assert.deepEqual(parseSpecials(JSON.stringify(specials)), specials);
});

test("specials: an event day with a start gets the usual notices", () => {
  // Without specials nothing comes on 1/5 (an event day), nor the evening before.
  assert.deepEqual(wholeDay("2027-01-05", morning), []);
  assert.deepEqual(wholeDay("2027-01-04", morning), []);
  // With a start: the evening list on 1/4, and on 1/5 the list 10 minutes before (it stands in
  // for the reminder, as on school days), then tomorrow's list.
  assert.deepEqual(wholeDay("2027-01-04", morning, specials).map(hm), [["eve", "20:00"]]);
  assert.deepEqual(wholeDay("2027-01-05", morning, specials).map(hm), [["day", "8:30"], ["eve", "20:00"]]);
  assert.deepEqual(wholeDay("2027-01-05", parsePrefs("day=t0700&next=5"), specials).map(hm), [["day", "7:00"], ["next", "8:35"]]);
  assert.deepEqual(dm("2027-01-05"), { title: "今日の予定 1/5（火）", body: "模試1日目 8:40〜\n8:40から始めます。共通テストで持ち込める時計を持参すること（教室の時計は外します）。詳細は後日提示。", tag: "tt-day" });
  assert.equal(dm("2027-01-05", "en", DEFAULT_PREFS, true).title, "Tomorrow: Tue, Jan 5");
  assert.match(dm("2027-01-05", "en").body, /^Mock exam, day 1 from 8:40\nStarts at 8:40\./);
  assert.equal(dm("2027-01-05", "ja", parsePrefs("time=0")).body.split("\n")[0], "模試1日目");
  const next = nextMessage(data, "2027-01-05", 0, sel, "ja", 5, DEFAULT_PREFS, specials);
  assert.deepEqual([next.title, next.body], ["あと5分：模試1日目", "8:40〜"]);
});

test("specials: sessions", () => {
  assert.deepEqual(wholeDay("2027-01-06", DEFAULT_PREFS, specials).map(hm), [["day", "8:50"], ["next", "10:20"]]);
  assert.deepEqual(wholeDay("2027-01-06", parsePrefs("day=b30&next=5"), specials).map(hm), [["day", "8:30"], ["next", "8:55"], ["next", "10:25"]]);
  assert.equal(dm("2027-01-06").body, "河合塾 Kパック模試\n9:00 理科\n10:30 数学", "note removed");
  assert.equal(dm("2027-01-06", "en").body.split("\n")[1], "9:00 Science");
  const a = nextMessage(data, "2027-01-06", 0, sel, "ja", 10, DEFAULT_PREFS, specials);
  assert.deepEqual([a.title, a.body], ["あと10分：理科", "河合塾 Kパック模試 · 9:00〜10:00"]);
  const b = nextMessage(data, "2027-01-06", 1, sel, "en", 10, DEFAULT_PREFS, specials);
  assert.deepEqual([b.title, b.body], ["In 10 min: 数学", "Kawaijuku K-pack mock exam · from 10:30"], "ja where en is missing");
  assert.equal(a.ends, Date.parse("2027-01-06T10:00:00+09:00"));
  assert.equal(b.ends, null, "a session without an end");
});

test("specials: muted dates, and changes held until a set time", () => {
  assert.ok(wholeDay("2026-12-07", parsePrefs("day=b30&next=5")).length > 0);
  assert.deepEqual(wholeDay("2026-12-07", parsePrefs("day=b30&next=5"), specials), []);
  // No evening list about a muted date (12/6 given lessons, so that it would have one).
  const sunday = clone(data);
  sunday.days["2026-12-06"] = clone(data.days["2026-11-30"]);
  const eve = (sp) => dueReminders(sunday, "2026-12-06", 0, 1439, parsePrefs("eve=2000&day=0&next=0"), sp);
  assert.equal(eve(undefined).length, 1);
  assert.equal(eve(specials).length, 0);
  // Common Test: nothing on 1/15's evening, 1/16 or 1/17 until 1/17's evening list for 1/18.
  assert.deepEqual(["2027-01-15", "2027-01-16", "2027-01-17"].map((d) => wholeDay(d, morning, specials).map(hm)), [
    [["day", "8:30"], ["next", "10:40"]],
    [],
    [["eve", "20:00"]],
  ]);
  assert.equal(holdChanges(specials, "2027-01-16", 12 * 60), true);
  assert.equal(holdChanges(specials, "2027-01-17", 18 * 60 + 59), true);
  assert.equal(holdChanges(specials, "2027-01-17", 19 * 60), false);
  assert.equal(holdChanges(specials, "2027-01-18", 0), false);
});

test("specials: texts added to a school day's list", () => {
  const m = dm("2026-12-08");
  assert.equal(m.title, dayMessage(data, "2026-12-08", sel, "ja").title, "the title stays");
  assert.equal(m.body.split("\n")[0], "前に添える");
  assert.equal(m.body.split("\n")[1], dayMessage(data, "2026-12-08", sel, "ja").body.split("\n")[0]);
  assert.equal(dm("2026-12-08", "en").body.split("\n").at(-1), "Added after");
  assert.deepEqual(wholeDay("2026-12-08", DEFAULT_PREFS, specials), wholeDay("2026-12-08", DEFAULT_PREFS));
});

test("specials: once texts", () => {
  assert.deepEqual(pendingOnce(specials, "2026-12-31").map((o) => o.id), []);
  assert.deepEqual(pendingOnce(specials, "2027-01-04").map((o) => o.id), ["hello"]);
  assert.deepEqual(pendingOnce(specials, "2027-01-04", "hello").map((o) => o.id), []);
  assert.deepEqual(pendingOnce(specials, "2027-01-09").map((o) => o.id), [], "until");
  assert.deepEqual(pendingOnce(specials, "2027-01-17", "hello").map((o) => o.id), ["bye"]);
  assert.deepEqual(pendingOnce(specials, "2027-01-17", "").map((o) => o.id), ["bye"]);
  // Turned on in the new year (by Japanese time): no greeting. A once text with newcomers: still.
  const lateDec31 = Date.parse("2026-12-31T23:59:00+09:00");
  const newYear = Date.parse("2027-01-01T00:00:00+09:00");
  assert.deepEqual(pendingOnce(specials, "2027-01-04", "", lateDec31).map((o) => o.id), ["hello"]);
  assert.deepEqual(pendingOnce(specials, "2027-01-04", "", newYear).map((o) => o.id), []);
  const open = { ...specials, once: [{ ...specials.once[0], newcomers: true }] };
  assert.deepEqual(checkSpecials(open), []);
  assert.deepEqual(pendingOnce(open, "2027-01-04", "", newYear).map((o) => o.id), ["hello"]);
  assert.equal(onceTarget(["change", "next", "day"]), 2);
  assert.equal(onceTarget(["change", "next"]), 1);
  assert.equal(onceTarget([]), -1);
  const msg = { title: "明日の予定 1/5（火）", body: "模試", tag: "tt-eve" };
  assert.deepEqual(applyOnce(msg, pendingOnce(specials, "2027-01-04"), "ja"), { title: "あいさつ", body: "前文\n明日の予定 1/5（火）\n模試", tag: "tt-eve" });
  assert.deepEqual(applyOnce(msg, pendingOnce(specials, "2027-01-04"), "en"), { title: "Hello", body: "明日の予定 1/5（火）\n模試", tag: "tt-eve" });
  assert.equal(applyOnce(msg, pendingOnce(specials, "2027-01-18", "hello"), "en").body, "おつかれ\n模試", "ja where en is missing");
});

test("anyDue covers special days", () => {
  const all = ["", "day=b15", "day=b30", "day=b60", "day=t0600", "day=t0630", "day=t0700", "day=t0730", "day=t0800", "next=5", "next=15", "next=20", "eve=1900", "eve=2000", "eve=2100", "eve=2200"];
  for (const date of ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-15", "2027-01-17", "2027-01-18", "2026-12-07", "2026-12-08"]) {
    for (let m = 0; m < 1440; m++) {
      const someone = all.some((q) => dueReminders(data, date, m - 1, m, parsePrefs(q), specials).length);
      assert.equal(anyDue(data, date, m - 1, m, specials), someone, `${date} ${m}`);
    }
  }
});

test("a reminder stays deliverable until the lesson ends", () => {
  const next = nextMessage(data, "2026-12-01", 2, sel, "ja", 10); // 12:40–13:35
  const sent = Date.parse("2026-12-01T12:30:00+09:00");
  assert.equal(reminderTtl(next, sent), 20 * 60, "until 10 minutes after the start");
  assert.equal(reminderTtl({ ...next, ends: null }, sent), 20 * 60, "the same when the end isn't known");
  assert.equal(reminderTtl({ ...next, ends: next.starts + 5 * 60000 }, sent), 15 * 60, "a lesson shorter than that: until its end");
  // 12/21: the 9:00 reminder for period 1 (9:10–10:00) must not reach the phone at 10:00.
  const p1 = nextMessage(real, "2026-12-21", 0, sel, "ja", 10);
  const nine = Date.parse("2026-12-21T09:00:00+09:00");
  assert.equal(nine + reminderTtl(p1, nine) * 1000, Date.parse("2026-12-21T09:20:00+09:00"));
  assert.equal(reminderTtl({ title: "x" }, sent), 60, "nothing known: the shortest");
  // A once text with its own title keeps it: the device mustn't rewrite it.
  const once = applyOnce(next, [{ id: "x", ja: { title: "お知らせ" } }], "ja");
  assert.equal(once.title, "お知らせ");
  assert.equal("soon" in once || "started" in once, false);
  assert.equal(applyOnce(next, [{ id: "x", ja: { before: "前文" } }], "ja").soon, "あと{n}分：政経", "only text added: the title is still written on the device");
});

test("a device's notifications from one run each carry the others (bundleRun)", () => {
  const at = Date.parse("2026-12-21T06:00:00+09:00");
  const change = [{ title: "時間割の変更", body: "12/21 1限 化学: 8:40から → 9:10から", tag: "tt-change" }, { ttl: 12 * 3600, urgency: "normal", topic: "change" }];
  const day = [{ title: "今日 12/21(月)", body: "1限 9:10 化学", tag: "tt-day" }, { ttl: 190 * 60, urgency: "high", topic: "day" }];

  const single = bundleRun([day], at);
  assert.deepEqual(single, [day], "one notification goes out as before");

  const [a, b] = bundleRun([change, day], at);
  assert.equal(a[1], change[1]);
  assert.equal(b[1], day[1]);
  assert.equal(a[0].title, change[0].title);
  assert.equal(b[0].title, day[0].title);
  assert.notEqual(a[0].id, b[0].id);
  assert.deepEqual(a[0].also.map((m) => m.id), [b[0].id]);
  assert.deepEqual(b[0].also.map((m) => m.id), [a[0].id]);
  assert.equal(a[0].also[0].title, day[0].title, "the change notice brings the day's list");
  assert.equal(a[0].also[0].until, at + 190 * 60 * 1000);
  assert.equal(b[0].also[0].until, at + 12 * 3600 * 1000);
  assert.equal(a[0].also[0].also, undefined, "copies carry no copies");

  const big = [{ title: "x", body: "あ".repeat(960), tag: "tt-change" }, { ttl: 60 }];
  const [c, d] = bundleRun([big, day], at);
  assert.equal(c[0].also, undefined, "too big to carry copies");
  assert.ok(c[0].id);
  assert.equal(d[0].also, undefined);
  for (const [m] of [c, d]) assert.ok(new TextEncoder().encode(JSON.stringify({ ...m, url: "./" })).length <= BUNDLE_MAX_BYTES);
});
