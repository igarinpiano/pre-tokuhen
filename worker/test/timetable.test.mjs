import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_PREFS, anyDue, changeMessage, checkSpecials, dayMessage, dueReminders, formatPrefs, jst, nextMessage, parsePrefs, parseSel, parseSpecials, toMinutes } from "../src/timetable.js";

const data = JSON.parse(readFileSync(new URL("../../data/timetable.json", import.meta.url), "utf8"));
const sel = parseSel("class=3&division=l&soc-bckl=pol");
const clone = (x) => JSON.parse(JSON.stringify(x));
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
  "2027-01-05": { start: "08:40", day: { ja: { title: "新年のあいさつ", body: "あいさつの本文" } } },
  "2026-12-07": { mute: true },
  "2026-12-08": { day: { ja: { before: "前に添える" }, en: { after: "Added after" } } },
  "2027-01-18": { day: { ja: { before: "お疲れさま" } }, eve: true },
};
const morning = parsePrefs("eve=2000"); // the defaults, plus tomorrow's list at 20:00

test("specials: checked, and a broken one is ignored", () => {
  assert.deepEqual(checkSpecials(specials), []);
  assert.deepEqual(checkSpecials({ "2027-02-30": { mute: "yes", start: "8:40", day: { fr: {}, ja: { titel: "x", body: 1 } }, x: 1 } }), [
    "2027-02-30: not a date",
    "2027-02-30: unknown key x",
    "2027-02-30: mute must be true or false",
    '2027-02-30: start must be "HH:MM"',
    "2027-02-30.day: unknown language fr",
    "2027-02-30.day.ja: unknown key titel",
    "2027-02-30.day.ja.body: must be text",
  ]);
  const log = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(parseSpecials("{"), {});
    assert.deepEqual(parseSpecials('{"2027-01-05": {"day": "hi"}}'), {});
  } finally {
    console.error = log;
  }
  assert.deepEqual(parseSpecials(""), {});
  assert.deepEqual(parseSpecials(JSON.stringify(specials)), specials);
});

test("specials: a day without lessons gets a list when it has its own", () => {
  // Without specials nothing comes on 1/5 (an event day), nor the evening before.
  assert.deepEqual(wholeDay("2027-01-05", morning), []);
  // With one: the list 10 minutes before the day starts, and still no evening list on 1/4.
  assert.deepEqual(wholeDay("2027-01-05", morning, specials).map(hm), [["day", "8:30"]]);
  assert.deepEqual(wholeDay("2027-01-04", morning, specials), []);
  assert.deepEqual(wholeDay("2027-01-05", parsePrefs("day=t0700"), specials).map(hm), [["day", "7:00"]]);
  assert.deepEqual(wholeDay("2027-01-05", parsePrefs("day=0"), specials), [], "the list is off on that device");
  const m = dayMessage(data, "2027-01-05", sel, "ja", DEFAULT_PREFS, false, specials);
  assert.deepEqual(m, { title: "新年のあいさつ", body: "あいさつの本文", tag: "tt-day" });
  // en falls back to ja.
  assert.equal(dayMessage(data, "2027-01-05", sel, "en", DEFAULT_PREFS, false, specials).title, "新年のあいさつ");
  // No start time: 7:30, as on days whose times aren't known.
  const noStart = { "2027-01-05": { day: true } };
  assert.deepEqual(wholeDay("2027-01-05", DEFAULT_PREFS, noStart).map(hm), [["day", "7:30"]]);
  // `true`: the usual "today's plan", the event and its note.
  const plain = dayMessage(data, "2027-01-05", sel, "ja", DEFAULT_PREFS, false, noStart);
  assert.equal(plain.title, "今日の予定 1/5（火）");
  assert.equal(plain.body.split("\n")[0], "河合塾 Kパック模試");
  assert.match(plain.body.split("\n")[1], /^8:40から始めます。/);
});

test("specials: a muted date sends nothing, not even the evening before", () => {
  assert.ok(wholeDay("2026-12-07", parsePrefs("eve=2000&day=b30&next=5")).length > 0);
  assert.deepEqual(wholeDay("2026-12-07", parsePrefs("day=b30&next=5"), specials), []);
  // 12/4 is a Friday and 12/7 the next school day, but the evening list is about the next date,
  // 12/5, which has no lessons, so check the evening of 12/6 by giving 12/6 lessons.
  const sunday = clone(data);
  sunday.days["2026-12-06"] = clone(data.days["2026-11-30"]);
  const eve = (sp) => dueReminders(sunday, "2026-12-06", 0, 1439, parsePrefs("eve=2000&day=0&next=0"), sp);
  assert.equal(eve({}).length, 1);
  assert.equal(eve(specials).length, 0);
});

test("specials: texts added to a school day's list, and an evening list before an event day", () => {
  const m = dayMessage(data, "2026-12-08", sel, "ja", DEFAULT_PREFS, false, specials);
  assert.equal(m.title, dayMessage(data, "2026-12-08", sel, "ja").title, "the title stays");
  assert.equal(m.body.split("\n")[0], "前に添える");
  assert.equal(m.body.split("\n")[1], dayMessage(data, "2026-12-08", sel, "ja").body.split("\n")[0]);
  assert.equal(dayMessage(data, "2026-12-08", sel, "en", DEFAULT_PREFS, false, specials).body.split("\n").at(-1), "Added after");
  // Times are unchanged on a school day.
  assert.deepEqual(wholeDay("2026-12-08", DEFAULT_PREFS, specials), wholeDay("2026-12-08", DEFAULT_PREFS));
  // eve: true on 1/18: the list the evening before (1/17, an event day itself), and in the morning.
  assert.deepEqual(wholeDay("2027-01-17", morning, specials).map(hm), [["eve", "20:00"]]);
  assert.deepEqual(wholeDay("2027-01-18", morning, specials).map(hm), [["day", "7:30"]]);
  const eve = dayMessage(data, "2027-01-18", sel, "ja", DEFAULT_PREFS, true, specials);
  assert.equal(eve.title, "明日の予定 1/18（月）");
  assert.equal(eve.body.split("\n")[0], "自己採点・リサーチ提出");
  assert.equal(eve.tag, "tt-eve");
  assert.equal(dayMessage(data, "2027-01-18", sel, "ja", DEFAULT_PREFS, false, specials).body.split("\n")[0], "お疲れさま");
});

test("anyDue covers special days", () => {
  const all = ["", "day=b15", "day=b30", "day=b60", "day=t0600", "day=t0630", "day=t0700", "day=t0730", "day=t0800", "next=5", "next=15", "next=20", "eve=1900", "eve=2000", "eve=2100", "eve=2200"];
  for (const date of ["2027-01-04", "2027-01-05", "2027-01-17", "2027-01-18", "2026-12-07", "2026-12-08"]) {
    for (let m = 0; m < 1440; m++) {
      const someone = all.some((q) => dueReminders(data, date, m - 1, m, parsePrefs(q), specials).length);
      assert.equal(anyDue(data, date, m - 1, m, specials), someone, `${date} ${m}`);
    }
  }
});
