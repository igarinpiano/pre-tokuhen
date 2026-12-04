// Special days (see "Special days" in ../README.md): check a file, preview what it sends, and
// write the SQL that stores it in the database.
//
//   node tools/specials.mjs preview specials.json [--from 2027-01-04] [--to 2027-01-18]
//                                   [--sel class=3&division=l&soc-bckl=pol] [--prefs eve=2000] [--lang ja]
//   node tools/specials.mjs sql specials.json > specials.sql
//
// specials.json and specials.sql are in .gitignore: the texts stay out of the public repository.
import { readFileSync } from "node:fs";
import { addDays, applyOnce, checkSpecials, dayMessage, dueReminders, nextMessage, onceTarget, parsePrefs, parseSel, parseSpecials, pendingOnce } from "../src/timetable.js";

const [cmd, file, ...rest] = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : dflt;
};
if (!["preview", "sql"].includes(cmd) || !file) {
  console.error("usage: node tools/specials.mjs preview|sql specials.json [options]  (see the top of this file)");
  process.exit(2);
}

const text = readFileSync(file, "utf8");
let specials;
try {
  specials = JSON.parse(text);
} catch (err) {
  console.error(`${file}: not JSON: ${err.message}`);
  process.exit(1);
}
const errs = checkSpecials(specials);
if (errs.length) {
  console.error(errs.map((e) => `${file}: ${e}`).join("\n"));
  process.exit(1);
}

if (cmd === "sql") {
  const v = JSON.stringify(specials).replace(/'/g, "''");
  console.log(`INSERT INTO state (k, v) VALUES ('specials', '${v}') ON CONFLICT(k) DO UPDATE SET v = excluded.v;`);
  process.exit(0);
}

// Preview: plays the cron once a minute over the dates, for one device (one student and one set
// of settings) turned on before them. Timetable changes aren't played: they depend on the data.
const data = JSON.parse(readFileSync(new URL("../../data/timetable.json", import.meta.url), "utf8"));
const sp = parseSpecials(JSON.stringify(specials));
const dates = [...Object.keys(sp.days), ...sp.once.map((o) => o.from)].sort();
const from = opt("from", addDays(dates[0] || data.term.start, -1));
const to = opt("to", Object.keys(sp.days).sort().pop() || data.term.end);
const sel = parseSel(opt("sel", "class=3&division=l&soc-bckl=pol"));
const prefsQuery = opt("prefs", "eve=2000");
const prefs = parsePrefs(prefsQuery);
const lang = opt("lang", "ja");
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

console.log(`${from} – ${to}, ${new URLSearchParams({ class: sel.class, division: sel.division, ...sel.electives })}, settings "${prefsQuery}", ${lang}\n`);
let received = "";
for (let date = from; date <= to; date = addDays(date, 1)) {
  for (let m = 0; m < 1440; m++) {
    const due = dueReminders(data, date, m - 1, m, prefs, sp);
    const once = pendingOnce(sp, date, received);
    const target = onceTarget(due.map((r) => r.kind)); // as the Worker picks it
    due.forEach((r, i) => {
      let msg =
        r.kind === "next"
          ? nextMessage(data, date, r.slot, sel, lang, r.start - m, prefs, sp)
          : dayMessage(data, r.kind === "eve" ? r.date : date, sel, lang, prefs, r.kind === "eve", sp);
      if (!msg) return;
      let mark = sp.days[r.kind === "eve" ? r.date : date] ? " *" : "";
      if (once.length && i === target) {
        msg = applyOnce(msg, once, lang);
        received += `,${once.map((o) => o.id).join(",")}`;
        mark += ` + once: ${once.map((o) => o.id).join(", ")}`;
      }
      console.log(`${date} ${hm(m)} [${r.kind}]${mark} ${msg.title}`);
      console.log(msg.body.replace(/^/gm, "    "));
    });
  }
}
console.log("\n* a special day");
