import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { changeMessage, dayMessage, dueReminders, jst, nextMessage, parseSel, toMinutes } from "../src/timetable.js";

const data = JSON.parse(readFileSync(new URL("../../data/timetable.json", import.meta.url), "utf8"));
const sel = parseSel("class=3&division=l&soc-bckl=pol");
const clone = (x) => JSON.parse(JSON.stringify(x));
// Runs the cron once a minute through the whole day, as the Worker does.
const wholeDay = (date) => {
  const out = [];
  for (let m = 0; m < 1440; m++) out.push(...dueReminders(data, date, m - 1, m).map((r) => ({ ...r, at: m })));
  return out;
};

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
