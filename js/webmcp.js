// WebMCP (beta, shown with ?beta=1): tools an AI agent in the browser can call to read the
// timetable and move the page, registered with document.modelContext.registerTool() as in the
// WebMCP draft (https://webmachinelearning.github.io/webmcp/). Browsers without WebMCP skip this.
//
// Answers carry both the Japanese and English names from data/timetable.json, whatever the
// page's language, and the same fields llms.txt describes.

import { weekday } from "./format.js";

const DATE = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Date as YYYY-MM-DD (Japan time)." };
const CLASS = { type: "string", enum: ["1", "2", "3", "4", "5", "6", "7", "8"], description: "Class (組), 1–8." };
const DIVISION = {
  type: "string",
  enum: ["a", "b", "c", "k", "l", "m", "n", "o"],
  description: "Division (講座), a, b, c, k, l, m, n or o (lower case).",
};
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// app: { model(), sel(), defaultDate(), setDate(date), setView(view), updateSel(patch) }
export function setupWebMCP(app) {
  const mc = document.modelContext || navigator.modelContext; // earlier previews used navigator
  if (!mc || typeof mc.registerTool !== "function") return null;

  const names = (id) => {
    const s = app.model().subjects[id];
    return s ? { id, ja: s.ja, en: s.en } : { id, ja: id, en: id };
  };

  const fail = (message) => {
    throw new Error(message);
  };

  function checkDate(date) {
    const model = app.model();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(`Date must be YYYY-MM-DD, got "${date}".`);
    if (date < model.first || date > model.last) fail(`The timetable covers ${model.first} to ${model.last}.`);
    return date;
  }

  // The page's selection, with anything given in the call on top.
  function selection(input) {
    const model = app.model();
    const cur = app.sel();
    const sel = {
      class: input.class ?? cur.class,
      division: (input.division ?? cur.division ?? "").toLowerCase() || null,
      electives: { ...cur.electives, ...(input.electives || {}) },
    };
    if (!sel.class || !sel.division) {
      fail("Give class and division (or set them on the page first): e.g. { class: \"3\", division: \"l\" }.");
    }
    if (!model.classes.includes(sel.class)) fail(`Unknown class "${sel.class}".`);
    if (!model.divisions.includes(sel.division)) fail(`Unknown division "${sel.division}".`);
    for (const [k, v] of Object.entries(sel.electives)) {
      if (!(model.electives[k] || []).includes(v)) delete sel.electives[k];
    }
    return sel;
  }

  function lessons(date, sel) {
    const model = app.model();
    return (model.day(date).slots || []).map((slot) => {
      const key = slot.by === "class" ? sel.class : sel.division;
      const id = slot.cells[key];
      const times = model.times(date, slot.periods);
      const lesson = {
        periods: slot.periods,
        start: times ? times[0] : null,
        end: times ? times[1] : null,
        subject: names(id),
        by: slot.by,
        room: model.room(slot, key, id) ?? null,
        changed: (slot.changed || []).includes(key),
      };
      if (model.electives[id]) {
        const chosen = sel.electives[id];
        lesson.elective = chosen ? names(chosen) : { choices: model.electives[id].map(names) };
      }
      return lesson;
    });
  }

  function dayInfo(date, sel) {
    const model = app.model();
    const d = model.day(date);
    const info = { date, weekday: WEEKDAYS[weekday(date)] };
    if (!d) return { ...info, school: false };
    if (d.type) info.dayType = { id: d.type, ...model.data.dayTypes[d.type] };
    if (d.event) {
      const e = model.data.events[d.event];
      return { ...info, school: false, event: { id: d.event, ja: e.ja, en: e.en, note: e.note || null } };
    }
    return { ...info, school: true, lessons: lessons(date, sel) };
  }

  const tools = [
    {
      name: "get_timetable",
      title: "Get timetable",
      description:
        "Lessons of one student (class and division, plus electives) for one or more days of the 前期特編 term: " +
        "periods, start and end times, subject (Japanese and English), room, and whether it differs from the usual " +
        "timetable. Days without school or with an all-day event (mock exam, Common Test) are listed too. " +
        "Defaults: the class, division and electives chosen on the page, and today (or the next school day).",
      inputSchema: {
        type: "object",
        properties: {
          date: { ...DATE, description: "First day, YYYY-MM-DD. Default: today, or the next school day." },
          days: { type: "integer", minimum: 1, maximum: 31, description: "Number of calendar days from date. Default 1." },
          class: CLASS,
          division: DIVISION,
          electives: {
            type: "object",
            description:
              "Elective choices, e.g. { \"soc-bckl\": \"pol\" }. Keys: soc-abn, soc-bckl (geo, jh, wh, pol), " +
              "geo-pol (geo, pol), sci-ab (chem-b, bio-b, earth-b), sci-bc (bio-b, earth-b).",
            additionalProperties: { type: "string" },
          },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      async execute(input = {}) {
        const model = app.model();
        const sel = selection(input);
        const from = checkDate(input.date || app.defaultDate());
        const count = Math.min(31, Math.max(1, Math.floor(input.days || 1)));
        const out = [];
        for (let i = 0, d = from; i < count && d <= model.last; i++) {
          out.push(dayInfo(d, sel));
          const next = new Date(`${d}T00:00:00Z`);
          next.setUTCDate(next.getUTCDate() + 1);
          d = next.toISOString().slice(0, 10);
        }
        return { class: sel.class, division: sel.division, electives: sel.electives, dataUpdated: model.data.updated, days: out };
      },
    },
    {
      name: "get_term_overview",
      title: "Get term overview",
      description:
        "The 前期特編 term at a glance: first and last day, school days and their day types (午前特 / 午後特), " +
        "all-day events (mock exam, Common Test, self-scoring), classes and divisions with their rooms, the elective " +
        "subjects and their choices, and when the data was last updated. Use it before get_timetable to learn valid values.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
      async execute() {
        const model = app.model();
        const data = model.data;
        return {
          title: data.title,
          term: data.term,
          firstDay: model.first,
          lastDay: model.last,
          dataUpdated: data.updated,
          days: model.dates.map((date) => {
            const d = model.day(date);
            const e = d.event ? data.events[d.event] : null;
            return {
              date,
              weekday: WEEKDAYS[weekday(date)],
              ...(d.type ? { dayType: d.type } : {}),
              ...(e ? { event: { id: d.event, ja: e.ja, en: e.en } } : {}),
            };
          }),
          dayTypes: data.dayTypes,
          columns: data.columns,
          electives: Object.fromEntries(Object.entries(model.electives).map(([k, v]) => [k, { subject: names(k), choices: v.map(names) }])),
          pageSelection: app.sel(),
        };
      },
    },
    {
      name: "show_timetable",
      title: "Show a date on the page",
      description: "Moves the page to a date and, optionally, switches the view (day, week or timeline). Changes only what the page shows.",
      inputSchema: {
        type: "object",
        properties: {
          date: DATE,
          view: { type: "string", enum: ["day", "week", "timeline"], description: "View to show. Default: keep the current one." },
        },
        additionalProperties: false,
      },
      async execute(input = {}) {
        const date = input.date ? checkDate(input.date) : app.defaultDate();
        if (input.view) app.setView(input.view);
        app.setDate(date);
        return { shown: date, view: input.view || null };
      },
    },
    {
      name: "set_selection",
      title: "Choose class, division and electives",
      description:
        "Sets the class, division and electives the page shows, as the pickers at the top of the page do. " +
        "The address updates too, so the user can bookmark it. Fields not given stay as they are.",
      inputSchema: {
        type: "object",
        properties: {
          class: CLASS,
          division: DIVISION,
          electives: { type: "object", description: "Elective choices, as in get_timetable.", additionalProperties: { type: "string" } },
        },
        additionalProperties: false,
      },
      async execute(input = {}) {
        const model = app.model();
        const patch = {};
        if (input.class !== undefined) {
          if (!model.classes.includes(input.class)) fail(`Unknown class "${input.class}".`);
          patch.class = input.class;
        }
        if (input.division !== undefined) {
          const d = String(input.division).toLowerCase();
          if (!model.divisions.includes(d)) fail(`Unknown division "${input.division}".`);
          patch.division = d;
        }
        if (input.electives) {
          const electives = { ...app.sel().electives };
          for (const [k, v] of Object.entries(input.electives)) {
            if (!(model.electives[k] || []).includes(v)) fail(`Unknown choice "${v}" for elective "${k}".`);
            electives[k] = v;
          }
          patch.electives = electives;
        }
        app.updateSel(patch);
        return { selection: app.sel(), address: location.href };
      },
    },
  ];

  const controller = new AbortController();
  for (const tool of tools) {
    // A thrown error reaches the agent only as "Tool execution failed", so a call it got wrong
    // (an unknown class, a date outside the term) answers with what to change instead.
    const run = tool.execute;
    tool.execute = async (input, options) => {
      try {
        return await run(input || {}, options);
      } catch (e) {
        return { error: e.message };
      }
    };
    try {
      // registerTool returns a promise in the current draft; earlier previews returned nothing.
      Promise.resolve(mc.registerTool(tool, { signal: controller.signal })).catch(() => {});
    } catch {
      /* an older or different API shape: leave this tool out */
    }
  }
  return { stop: () => controller.abort() };
}
