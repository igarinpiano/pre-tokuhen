# Tokuhen Timetable

Timetable for the third-year special program (前期特編), November 30, 2026 to January 15, 2027,
including the winter break, the K-pack mock exam, the Common Test and self-scoring day.

**Site:** https://igarinpiano.github.io/pre-tokuhen/

- Three views: a timeline of your subjects (scroll sideways), a week and a day.
- The strip of ticks above the views covers the whole term. Hover or drag to move through it;
  the date over it slides up towards later days and down towards earlier ones.
- Japanese UI by default; English when the browser's language isn't Japanese.
  Dates follow the device's calendar setting (e.g. 令和8年) where the browser exposes it.
  Safari doesn't, so the date picker has a 西暦／和暦 (Gregorian / Japanese era) switch.
  Next to it, a menu picks the day the date picker's weeks start on (also `weekstart=` in the
  address). Until it's changed, weeks start on the usual day for the device's language and region
  (Sunday in Japan and the US, Monday in the UK and most of Europe): browsers don't expose a first
  day changed in the system settings.
- Arrow keys: ← / → move by a school day in every view (Shift+← / → by a week), and Return
  opens the selected day from the week or timeline view. On phones the date strip is pinned to
  the bottom of the screen, so the thumb can slide through the days in any view.
- On phones, a slim bar under the date strip shows the lesson now (left), the next lesson (right)
  and a countdown to the end of this lesson or the start of the next (middle). It is there on
  school days from midnight until the last lesson ends, when the day's bell times are known.
  The countdown's digits slide as they change, and so do the lessons as one gives way to the next
  ([numeric-text-animation](https://github.com/igarinpiano/numeric-text-animation), like SwiftUI's
  numericText), except when the device is set to reduce motion.
- Keyboard friendly: every control is a real button or select (so Vimium's link hints reach
  them), the timeline has previous/next week buttons, and the date strip moves by a day with the
  arrow keys once focused. Add `vimium=1` to the address to make the timeline scroll the page
  sideways, so Vimium's `h` / `l` move it.
- Days that have passed are greyed out.
- Each lesson in the week and day views shows its start time in the top-left corner and its end
  time in the bottom-left. A red line marks the current time on today: it moves down through
  the lessons in the week (today's column only) and day views, and across in the timeline. During
  breaks it waits between two lessons, and at midnight it moves on to the new day.
- The week and day views have a print button: choose a range, and it prints one week per
  landscape page or the days back to back, on white, with your class and division in the header.
- Next to it, the wallpaper button makes a PNG of the shown day or week at the size of your
  screen. Pick a light (white), dark (black) or custom background: a color (the lessons take on
  its hue too) or a photo. A custom background can have solid, frosted or Liquid Glass cards,
  clear glass rendered live with WebGL that bends the background at its rounded edges and
  catches the light along its rim. Then drag the frame around the timetable to place it where
  your lock screen or desktop leaves room: inside to move it, a corner to resize it, a side to
  change its shape. A photo can be moved and resized the same way (switch **Move** to
  **Photo**); both frames snap to the middle of the picture, across and down. The choices, and
  the photo and where it sits, are remembered for the next time.
- Follows light and dark mode. Uses the device's own fonts (SF Pro and SF Mono on Apple
  devices), so there is nothing to download before the text appears.
- Works offline and can be added to the Home Screen. When the timetable data or the app
  changes, open copies show an **Update** button. The app looks for a new version each time it
  opens and when it comes back to the screen a minute or more after it last looked (five minutes
  for the timetable data).
- For AI assistants and other programs, [`llms.txt`](llms.txt) explains how to read
  [`data/timetable.json`](data/timetable.json), which holds everything the site shows.

## Links with your settings

Choosing your class, division and electives updates the address. Bookmark it, or add it to
your Home Screen, to open the site with the same settings.

```
https://igarinpiano.github.io/pre-tokuhen/?class=3&division=l&soc-bckl=pol
```

| Key | Values |
| --- | --- |
| `class` | `1`–`8` |
| `division` | `a`, `b`, `c`, `k`, `l`, `m`, `n`, `o` |
| `soc-abn`, `soc-bckl` | `geo`, `jh`, `wh`, `pol` |
| `geo-pol` | `geo`, `pol` |
| `sci-ab` | `chem-b`, `bio-b`, `earth-b` |
| `sci-bc` | `bio-b`, `earth-b` |
| `lang` | `ja` or `en` (optional; overrides the browser language) |
| `cal` | `japanese` or `gregory` (optional; set by the 西暦／和暦 switch in the date picker) |
| `weekstart` | `sun`, `mon`, `tue`, `wed`, `thu`, `fri` or `sat`, or `0`–`6` with `0` for Sunday (optional; the first day of the week in the date picker, also set by the menu next to the 西暦／和暦 switch; without it, the usual day for the device's language and region) |
| `vimium` | `1` (optional; the timeline scrolls the page sideways so Vimium's `h` / `l` work) |
| `theme` | `xp` (optional; the Windows XP-style look described below) |
| `beta` | `1` (optional; shows features still being tried out: notifications and tools for AI agents, below) |

Without settings, the week and day views list every class and division.

## The XP look (`theme=xp`)

Add `theme=xp` to the address for a Windows XP-style version of the site. The timetable data is
the same; only the interface changes (`css/xp.css`, `js/xp.js`):

- The site is a window with a menu bar (File, View, Go, Help), a toolbar for the views and the
  date, a settings bar, a task pane (wide screens) and a status bar. The title bar's close button
  goes back to the regular look; the maximize button fills the screen.
- The date strip (ticks) is gone. A taskbar pinned to the bottom holds two full-width buttons,
  previous and next: a day in the day view, a week in the week and timeline views.
- Vim-style keys (the Go menu and `?` list them; a number first repeats a key, e.g. `3l`):

  | Key | Action |
  | --- | --- |
  | `h` / `l` | Previous / next (same as the taskbar buttons) |
  | `H` / `L` | Previous / next week |
  | `b` / `w` | Previous / next school day |
  | `0` / `$` | First / last day of the week |
  | `t` | Today |
  | `gg` / `G` | First / last day of the term |
  | `/` | Open the date picker |
  | `j` / `k` | Scroll down / up |
  | `gt` / `gT` | Next / previous view |
  | `o` or Return | Open the selected day |
  | `?` | List the keys |
  | Esc | Cancel a typed number or `g` |

- On phones, each sideways swipe over the week or day view moves one week or day (the timeline
  keeps its sideways scrolling). Light mode only, as Luna was.
- With `vimium=1` as well, the page itself scrolls instead of the window's content area, so
  Vimium's keys work as they do without the theme (they take precedence over the keys above).

## Notifications (beta, `beta=1`)

With `beta=1` in the address, a bell button turns on notifications for the chosen class,
division and electives: timetable changes, the next lesson 10 minutes before it starts, and the
day's timetable 10 minutes before the first lesson. Each device can change these in the same
sheet: turn any of them off, send the day's timetable earlier or at a fixed time (6:00–8:00),
send the reminders 5–20 minutes before, add the next day's timetable the evening before
(19:00–22:00), and leave rooms or times out of the texts. On iPhone and iPad they work only in the
Home Screen app (iOS 16.4 or later), so add the page to the Home Screen with `beta=1` in its
address. The cautions are shown once, before notifications are first turned on.

Particular dates can be muted or get notices of their own, and a text can go once with each
device's first notification of a period (kept on the server, not in this repository; see
[Special days](worker/README.md#special-days)).

The notifications come from a Cloudflare Worker in [`worker/`](worker/README.md); the site
side is `js/notify.js` and the `push` handler in `sw.js`.

## For AI agents (beta, `beta=1`)

Also with `beta=1`, while these drafts settle:

- **WebMCP tools** ([`js/webmcp.js`](js/webmcp.js)), registered with
  `document.modelContext.registerTool()` ([WebMCP draft](https://webmachinelearning.github.io/webmcp/))
  in browsers that have it, so an AI agent in the browser can use the page directly:

  | Tool | What it does |
  | --- | --- |
  | `get_timetable` | Lessons for a class and division (and electives) over one or more days: periods, times, subject in Japanese and English, room, changed or not, and all-day events. Defaults to the page's settings and today. |
  | `get_term_overview` | Term dates, school days and day types, events, classes and divisions with rooms, electives and their choices. |
  | `show_timetable` | Moves the page to a date and view. |
  | `set_selection` | Sets the class, division and electives, as the pickers do (the address updates too). |

  A call with a wrong value answers `{ "error": "…" }` saying what to change.
- **ARD manifest** ([`ard.json`](ard.json), [Agentic Resource Discovery](https://agenticresourcediscovery.org/spec/)
  v0.91), linked from the page with `<link rel="ard">`. It lists the timetable data for agents and
  registries. A project site can't serve `/.well-known/ard.json`, so the link is the way in.

[`llms.txt`](llms.txt) is there for everyone. Lighthouse's llms.txt audit only looks at the root
of the domain (`igarinpiano.github.io/llms.txt`), so it reports this site's as not applicable.

## Reporting mistakes and class swaps

Use **Report what's missing or incorrect** on the site, or open an issue with the
[report form](https://github.com/igarinpiano/pre-tokuhen/issues/new?template=report.yml). Pull requests that edit
`data/timetable.json` directly are welcome too.

## The data

Everything the site shows comes from [`data/timetable.json`](data/timetable.json):

- `days` — one entry per date. A day has `slots` or an all-day `event`.
  - `periods` — `[1]` for a single lesson, `[2, 3]` for a double lesson.
  - `by` — `"class"` (cells `"1"`–`"8"`) or `"division"` (cells `"a"`…`"o"`).
  - `cells` — subject id for each class or division.
  - `changed` — cells that differ from the usual timetable (shown with a mark).
  - `type` — `"a"` for 午前特 (AM-toku) days, `"p"` for 午後特 (PM-toku) days, `"k"` for the
    K-pack mock exam days (January 5–6), whose exams are listed as lessons with their own `bells`.
  - `bells` — this day's own period times, overriding `bells` for its type (see below).
  - `shr` — the day's SHR (short homeroom) as `["HH:MM", "HH:MM"]`, shown between the lessons it
    falls between. On ordinary days it starts 5 minutes after period 3 and lasts 10 minutes
    (`["11:50", "12:00"]`); Thursdays have none, and days with their own times leave it out unless
    the notice gives one.
- `subjects` — names (`ja`, `en`), optional shorter names for tight spaces (`abbr`, e.g. the timeline's row labels), one- or two-letter labels for timeline cells (`short`), and color group.
- `electives` — the choices for each elective subject.
- `events` — all-day events with a note.
- `bells` — sets of period times: one per day type (`normal`, `a`, `p`) plus any others days
  refer to. A set lists the times, names another set, or is `null` where the times aren't known:

  ```json
  "bells": {
    "normal": { "1": ["08:40", "09:35"], "2": ["09:45", "10:40"] },
    "thu": { "1": ["08:40", "09:35"] },
    "a": "normal",
    "p": null
  }
  ```

  A block of two periods runs from the start of the first to the end of the second; a period
  missing from the set shows no time. A day can set its own `bells` (a set's name, times, or
  `null` to hide them) to override its type's. Times appear in the week and day views, and drive the red line for the current time.

Check the file before committing:

```
node scripts/validate.mjs
```

The same check runs on GitHub for every push and pull request that touches the data.

### Cross-checking against other transcriptions

`scripts/compare-sources.mjs` compares this data with other copies of the timetable typed in
independently, to catch reading mistakes:

```
node scripts/compare-sources.mjs
```

By default it reads the Gemini transcription and legrs's last hand-typed `dat.js`, each pinned to
the commit before it started being generated from this data (`comparison/個人時間割表.html` and his
site are now kept in step by the workflow below)
(`--gemini <file>` and `--legrs <file or URL>` point it elsewhere; `--all` lists agreeing cells
too). Every source is reduced to one subject per date, period block and class (120-minute
blocks) or division (55-minute blocks), and every cell where the sources disagree is listed
with the majority value. A majority is only a hint: check each listed cell against the printed
timetable.

It also runs two checks that need only one source:

- Over the whole term, every class has the same number of Japanese, Math ①, Math ②, English and
  LHR blocks, so one misread 120-minute cell breaks the tie.
- 55-minute cells repeat weekly, so a cell that differs from the same weekday, period and
  division in other weeks is listed (the shaded changes in the final week show up here and are
  marked as such).

### Sending the data to legrs/pre_tokuhen

[legrs.github.io/pre_tokuhen](https://legrs.github.io/pre_tokuhen/) reads the same timetable from
its `dat.js`. Whenever `data/timetable.json` changes on `main` (or from **Actions → Send timetable
to legrs/pre_tokuhen → Run workflow**), [`.github/workflows/legrs.yml`](.github/workflows/legrs.yml):

1. rewrites the timetable in `comparison/個人時間割表.html` with `scripts/export-comparison.mjs` and
   commits it to `main` (only the data and start times change; days without `bells` keep the
   times already in the page),
2. writes the data in his format with `scripts/export-legrs.mjs`,
3. commits it as `dat.js` to the fork [igarinpiano/pre_tokuhen](https://github.com/igarinpiano/pre_tokuhen)
   (branch `claude/dreamy-keller-6czn0m`, set by `FORK_BRANCH`), kept up to date with his `master`,
4. opens a pull request to legrs/pre_tokuhen, or updates the one that's already open.

It needs the repository secret `LEGRS_PR_TOKEN`: a classic personal access token with the
`public_repo` scope (the comparison page is committed with the workflow's own token). To see the
output locally:

```
node scripts/export-legrs.mjs dat.js
node scripts/export-comparison.mjs
```

## How the page loads

The page shows the timetable first and loads everything else once it is on screen, like a
camera app that shows the viewfinder and the shutter button before the other controls.

| What | Where it comes from | When |
| --- | --- | --- |
| `index.html`, `css/style.css` | Service worker cache (network on a first visit) | At once |
| Modules for the first view: `app.js`, `i18n.js`, `config.js`, `icons.js`, `model.js`, `format.js`, `views.js`, `scrubber.js`, `status.js`, `calendar.js` | Same; listed as `modulepreload` in `index.html`, so they download in parallel | At once |
| Timetable data | The copy saved in `localStorage` (`tt:data`); on a first visit, a request `index.html` starts before the scripts | At once |
| Your class, division and electives | The address (or `tt:query` for a Home Screen app) | At once |
| `css/xp.css`, `js/xp.js` | Cache or network | Only with `theme=xp` |
| Newer timetable data | Network (`data/timetable.json`, never cached by the service worker) | After the first view; an **Update** banner if it changed |
| `js/notify.js` (bell button) and `js/wallpaper.js` + `js/glass.js` | Cache or network | When the browser is idle after the first view (the wallpaper editor also on demand) |
| `js/webmcp.js` (tools for AI agents) | Cache or network | Same, with `beta=1` only |
| `js/slide.js`, `js/vendor/numeric-text-animation.js` (sliding text: the bar's countdown and lessons, the date over the strip) | Cache or network | When the browser is idle after the first view; until then, and when the device asks for less motion, the text just changes |
| New versions of the app's files | Network, checked by `sw.js` | After the above, so one page never mixes two versions; used from the next load, with an **Update** banner |
| Google Tag Manager | Network | After the page's `load` event, when the browser is idle |

To see the order on a phone-like setup, with times, sizes and a filmstrip of the screen:

```
node scripts/trace-load.mjs --local --warm      # this checkout; or give a URL instead of --local
```

It prints every request (when it started and finished, its size, whether it came from the
network, the HTTP cache or the service worker, and what asked for it) and the milestones (first
paint, the timetable on screen, largest paint), and writes an HTML report with the filmstrip and
the waterfall on one time axis. `--network`, `--cpu` and `--device` set the conditions (slow 4G
and a 4× slower CPU on an iPhone 13 by default), `--trace` also saves a Chrome trace for
DevTools or Perfetto, and `--help` lists everything. It needs Playwright
(`npm install --no-save playwright && npx playwright install chromium`).

`sw.js` lists the app's files in `SHELL`. A change to any of them reaches users without raising
`CACHE`; raise it only when the list itself changes.

## Where the text lives

| What | File |
| --- | --- |
| Subject and event names (Japanese and English) | `data/timetable.json` → `subjects` (`ja`, `en`, `abbr`, `short`), `events`, `dayTypes` |
| Interface text (Japanese and English) | `js/i18n.js` |
| Repository, data and Shortcut links | `js/config.js` |

## Shortcut

[docs/shortcut.md](docs/shortcut.md) explains how to build an Apple Shortcut that reads the
JSON and shows today's classes. The Shortcut button on the site is shown on Apple devices only.

## Running locally

Any static file server works, for example:

```
python3 -m http.server 8000
```

Then open http://localhost:8000/. There is no build step.

## Publishing

In the repository settings, open **Pages** and choose **Deploy from a branch**,
branch `main`, folder `/ (root)`.

## License

Copyright 2026 Igarin. Licensed under the [Apache License 2.0](LICENSE); see also [NOTICE](NOTICE).
