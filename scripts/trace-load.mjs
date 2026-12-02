// Shows, in order, what a page fetches and draws while it loads: every request (when it
// started and finished, its size, where it came from and what asked for it), the milestones
// (first paint, largest paint, the timetable on screen, DOMContentLoaded, load), and a
// filmstrip of the screen. Prints the table and writes an HTML report with the filmstrip and
// the waterfall on one time axis.
//
//   node scripts/trace-load.mjs [URL] [options]
//
//   URL                 default: the live site with class 3, division L
//   --local             serve this checkout on localhost instead, at the URL's path and query
//                       (measure a change before pushing it)
//   --network <name>    slow4g (default: 1.6 Mbps, 150 ms), fast4g (9 Mbps, 60 ms) or none
//   --cpu <n>           CPU slowdown, default 4 (a mid-range phone); 1 for none
//   --device <name>     a Playwright device, default "iPhone 13"
//   --warm              open the page a second time too (cache and service worker in use)
//   --trace             also save a Chrome trace (trace-first.json, trace-later.json: open it in DevTools'
//                       Performance tab or at https://ui.perfetto.dev)
//   --out <dir>         where to write the report, default a new folder in the system temp dir
//
// Needs Playwright with Chromium: npm install --no-save playwright && npx playwright install chromium
//
// Requests the service worker makes on its own (precaching, update checks) are not listed; the
// ones it answers for the page are, as "sw". Network throttling applies to the page's requests,
// not to the service worker's.

import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require("playwright");
} catch {
  console.error("Playwright is not installed. Run: npm install --no-save playwright && npx playwright install chromium");
  process.exit(1);
}
const { chromium, devices } = playwright;

/* ---------- Options ---------- */

const args = process.argv.slice(2);
const opt = { url: "https://igarinpiano.github.io/pre-tokuhen/?class=3&division=l", network: "slow4g", cpu: 4, device: "iPhone 13" };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--local") opt.local = true;
  else if (a === "--warm") opt.warm = true;
  else if (a === "--trace") opt.trace = true;
  else if (a === "--network") opt.network = args[++i];
  else if (a === "--cpu") opt.cpu = Number(args[++i]);
  else if (a === "--device") opt.device = args[++i];
  else if (a === "--out") opt.out = args[++i];
  else if (a === "-h" || a === "--help") {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n\nimport")[0].replace(/^\/\/ ?/gm, ""));
    process.exit(0);
  } else if (!a.startsWith("--")) opt.url = a;
  else {
    console.error(`Unknown option ${a} (see --help)`);
    process.exit(1);
  }
}
const NETWORKS = {
  slow4g: { downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8, latency: 150 },
  fast4g: { downloadThroughput: (9 * 1024 * 1024) / 8, uploadThroughput: (1.5 * 1024 * 1024) / 8, latency: 60 },
  none: null,
};
if (!(opt.network in NETWORKS)) {
  console.error(`--network must be one of ${Object.keys(NETWORKS).join(", ")}`);
  process.exit(1);
}
if (!devices[opt.device]) {
  console.error(`Unknown device "${opt.device}" (Playwright's device names, e.g. "iPhone 13", "Pixel 7", "Desktop Chrome")`);
  process.exit(1);
}
const outDir = opt.out || join(tmpdir(), `tokuhen-trace-${new Date().toISOString().replace(/[:.]/g, "-")}`);
mkdirSync(outDir, { recursive: true });

/* ---------- A static server for --local ---------- */

const root = fileURLToPath(new URL("..", import.meta.url));
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
};

async function serveCheckout() {
  const server = createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    // The site lives under /pre-tokuhen/ on GitHub Pages; here at the root, under either.
    path = path.replace(/^\/pre-tokuhen(?=\/|$)/, "") || "/";
    let file = normalize(join(root, path));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    try {
      if (statSync(file).isDirectory()) file = join(file, "index.html");
      let body = readFileSync(file);
      const type = TYPES[extname(file)] || "application/octet-stream";
      const headers = { "Content-Type": type, "Cache-Control": "no-cache" };
      // Compressed like GitHub Pages, so sizes and times are comparable with the live site.
      if (/^(text|application\/(json|manifest))|svg/.test(type) && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
        body = gzipSync(body);
        headers["Content-Encoding"] = "gzip";
      }
      res.writeHead(200, headers);
      res.end(body);
    } catch {
      res.writeHead(404).end("Not found");
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return server;
}

/* ---------- One visit ---------- */

// Milestones the page records about itself: the largest paint, and for this site the moment
// the timetable is on screen (#view filled) and the footer shown (html.drawn).
function pageProbe() {
  const m = (window.__traceLoad = {});
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) m.lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {}
  const check = () => {
    if (m.view === undefined && document.getElementById("view")?.childElementCount) m.view = performance.now();
    if (m.drawn === undefined && document.documentElement.classList.contains("drawn")) m.drawn = performance.now();
  };
  new MutationObserver(check).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
}

async function visit(context, url, label, slug) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Page.enable");
  if (NETWORKS[opt.network]) await cdp.send("Network.emulateNetworkConditions", { offline: false, ...NETWORKS[opt.network] });
  if (opt.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: opt.cpu });

  const reqs = new Map();
  cdp.on("Network.requestWillBeSent", (e) => {
    if (e.redirectResponse) return;
    const init = e.initiator || {};
    const by = init.url || init.stack?.callFrames?.[0]?.url || init.stack?.parent?.callFrames?.[0]?.url || "";
    reqs.set(e.requestId, { url: e.request.url, type: e.type || "", wall: e.wallTime * 1000, ts: e.timestamp, by, initType: init.type });
  });
  cdp.on("Network.requestServedFromCache", (e) => {
    const r = reqs.get(e.requestId);
    if (r) r.memory = true;
  });
  cdp.on("Network.responseReceived", (e) => {
    const r = reqs.get(e.requestId);
    if (!r) return;
    r.status = e.response.status;
    r.from = e.response.fromServiceWorker ? "sw" : e.response.fromDiskCache || r.memory ? "cache" : e.response.fromPrefetchCache ? "prefetch" : "net";
  });
  cdp.on("Network.loadingFinished", (e) => {
    const r = reqs.get(e.requestId);
    if (!r) return;
    r.endTs = e.timestamp;
    r.bytes = e.encodedDataLength;
  });
  cdp.on("Network.loadingFailed", (e) => {
    const r = reqs.get(e.requestId);
    if (!r) return;
    r.endTs = e.timestamp;
    r.failed = e.errorText || "failed";
  });

  // Filmstrip: Chrome sends a frame whenever the screen changes.
  const frames = [];
  const vp = page.viewportSize();
  cdp.on("Page.screencastFrame", (f) => {
    frames.push({ wall: f.metadata.timestamp * 1000, data: f.data });
    cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 55, maxWidth: vp.width, maxHeight: vp.height, everyNthFrame: 1 });

  const tracePath = join(outDir, `trace-${slug}.json`);
  if (opt.trace) await context.browser().startTracing(page, { path: tracePath, screenshots: true });

  await page.goto(url, { waitUntil: "load", timeout: 120000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(800);
  if (opt.trace) await context.browser().stopTracing();
  await cdp.send("Page.stopScreencast").catch(() => {});

  const perf = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const paint = Object.fromEntries(performance.getEntriesByType("paint").map((p) => [p.name, p.startTime]));
    return {
      timeOrigin: performance.timeOrigin,
      fcp: paint["first-contentful-paint"],
      dcl: nav?.domContentLoadedEventEnd,
      load: nav?.loadEventEnd,
      marks: performance.getEntriesByType("mark").map((m) => ({ name: m.name, t: m.startTime })),
      ...(window.__traceLoad || {}),
    };
  });
  await page.close();

  const t0 = perf.timeOrigin;
  const rows = [...reqs.values()]
    .filter((r) => !r.url.startsWith("data:"))
    .map((r) => ({
      ...r,
      start: r.wall - t0,
      end: r.endTs ? r.wall - t0 + (r.endTs - r.ts) * 1000 : null,
    }))
    .filter((r) => r.start > -1000) // leftovers from the blank page
    .sort((a, b) => a.start - b.start);
  const shots = frames.map((f) => ({ t: f.wall - t0, data: f.data })).filter((f) => f.t >= -50);

  const milestones = [
    ["First paint (FCP)", perf.fcp],
    ["Timetable on screen", perf.view],
    ["Footer shown (html.drawn)", perf.drawn],
    ["Largest paint (LCP)", perf.lcp],
    ["DOMContentLoaded", perf.dcl],
    ["load", perf.load],
    ...perf.marks.map((m) => [`mark: ${m.name}`, m.t]),
  ]
    .filter(([, t]) => typeof t === "number" && t > 0)
    .sort((a, b) => a[1] - b[1]);

  return { label, url, rows, shots, milestones, tracePath: opt.trace ? tracePath : null };
}

/* ---------- Output ---------- */

const ms = (t) => (t == null ? "—" : `${Math.round(t)}`);
const kb = (b) => (b == null ? "" : (b / 1024).toFixed(1));

function shortUrl(u, base) {
  try {
    const x = new URL(u);
    const b = new URL(base);
    if (x.origin === b.origin) {
      const dir = b.pathname.replace(/[^/]*$/, "");
      const p = x.pathname.startsWith(dir) ? x.pathname.slice(dir.length) : x.pathname;
      return (p || "./") + x.search;
    }
    return x.host + x.pathname + (x.search.length > 1 ? x.search.slice(0, 20) + (x.search.length > 20 ? "…" : "") : "");
  } catch {
    return u;
  }
}

const askedBy = (r, base) => (r.type === "Document" ? "(opening the page)" : r.by ? shortUrl(r.by, base) : r.initType || "");

function printVisit(v) {
  console.log(`\n=== ${v.label}: ${v.url}`);
  console.log("\nMilestones (ms after navigation start)");
  for (const [name, t] of v.milestones) console.log(`  ${ms(t).padStart(6)}  ${name}`);
  console.log("\nRequests, in the order they started");
  console.log("  start    end   took     KB  from   what                                       asked for by");
  for (const r of v.rows) {
    const name = shortUrl(r.url, v.url);
    const by = askedBy(r, v.url);
    const took = r.end != null ? r.end - r.start : null;
    console.log(
      `  ${ms(r.start).padStart(5)}  ${ms(r.end).padStart(5)}  ${ms(took).padStart(5)}  ${kb(r.bytes).padStart(5)}  ${(r.failed ? "FAIL" : r.from || "").padEnd(5)}  ${name.slice(0, 42).padEnd(42)} ${by.slice(0, 30)}`,
    );
  }
  const total = v.rows.reduce((s, r) => s + (r.bytes || 0), 0);
  console.log(`\n  ${v.rows.length} requests, ${kb(total)} KB over the network (sizes as transferred; 0 = cache or service worker)`);
  if (v.tracePath) console.log(`  Chrome trace: ${v.tracePath}`);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function htmlVisit(v) {
  const end = Math.max(1, ...v.rows.map((r) => r.end || r.start), ...v.milestones.map(([, t]) => t), ...v.shots.map((s) => s.t)) * 1.03;
  const x = (t) => `${Math.max(0, (t / end) * 100).toFixed(2)}%`;
  const colors = { net: "#3b82f6", cache: "#10b981", sw: "#8b5cf6", prefetch: "#f59e0b" };
  const lines = v.milestones
    .map(([name, t], i) => `<div class="ms" style="left:${x(t)}" title="${esc(name)} ${ms(t)} ms"><span style="top:${i * 15}px">${esc(name)} · ${ms(t)}</span></div>`)
    .join("");
  const ticks = Array.from({ length: 11 }, (_, i) => `<span style="left:${i * 10}%">${Math.round((end * i) / 10)}</span>`).join("");
  const rows = v.rows
    .map((r) => {
      const w = r.end != null ? Math.max(0.3, ((r.end - r.start) / end) * 100) : 0.3;
      const c = r.failed ? "#ef4444" : colors[r.from] || "#9ca3af";
      const by = askedBy(r, v.url);
      return `<div class="row"><div class="name" title="${esc(r.url)}">${esc(shortUrl(r.url, v.url))}<small>${esc(by)}</small></div>
        <div class="lane"><div class="bar" style="left:${x(r.start)};width:${w.toFixed(2)}%;background:${c}" title="${ms(r.start)}–${ms(r.end)} ms · ${kb(r.bytes)} KB · ${r.from || ""}"></div>
        <span class="num" style="left:calc(${x(r.end ?? r.start)} + 4px)">${ms(r.start)}–${ms(r.end)} · ${kb(r.bytes)} KB</span></div></div>`;
    })
    .join("");
  const shots = v.shots
    .map((s) => `<figure style="left:${x(s.t)}" title="${ms(s.t)} ms"><img src="data:image/jpeg;base64,${s.data}" alt=""></figure>`)
    .join("");
  const strip = v.shots.map((s) => `<figure><img src="data:image/jpeg;base64,${s.data}" alt=""><figcaption>${ms(s.t)} ms</figcaption></figure>`).join("");
  return `<section><h2>${esc(v.label)}</h2><p class="url">${esc(v.url)}</p>
    <h3>Filmstrip (a frame each time the screen changed)</h3><div class="strip">${strip}</div>
    <h3>Waterfall</h3>
    <div class="chart"><div class="row axis"><div class="name"></div><div class="lane">${ticks}</div></div>
      <div class="row"><div class="name">Screen</div><div class="lane shots">${shots}</div></div>
      <div class="row msrow"><div class="name">Milestones</div><div class="lane" style="height:${v.milestones.length * 15 + 6}px">${lines}</div></div>
      ${rows}</div></section>`;
}

function writeReport(visits) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Load trace</title><style>
:root { color-scheme: light dark; --bg: #fff; --ink: #1d1d1f; --muted: #6b6b70; --line: #e5e5e8; }
@media (prefers-color-scheme: dark) { :root { --bg: #161618; --ink: #f2f2f3; --muted: #a1a1a6; --line: #333337; } }
body { margin: 0; padding: 16px; background: var(--bg); color: var(--ink); font: 13px/1.4 system-ui, -apple-system, sans-serif; }
h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 17px; margin: 28px 0 0; } h3 { font-size: 13px; color: var(--muted); margin: 16px 0 6px; }
.url, .meta { color: var(--muted); margin: 2px 0; overflow-wrap: anywhere; }
.legend span { display: inline-flex; align-items: center; gap: 4px; margin-right: 12px; } .legend i { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
.strip { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 6px; }
.strip figure { margin: 0; flex: none; } .strip img { width: 120px; border: 1px solid var(--line); border-radius: 6px; display: block; }
figcaption { font: 11px ui-monospace, "SF Mono", Menlo, monospace; color: var(--muted); text-align: center; }
.chart { overflow-x: auto; } .row { display: grid; grid-template-columns: minmax(140px, 260px) minmax(560px, 1fr); border-bottom: 1px solid var(--line); }
.name { padding: 3px 8px 3px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 12px ui-monospace, "SF Mono", Menlo, monospace; }
.name small { display: block; color: var(--muted); font-size: 10.5px; }
.lane { position: relative; min-height: 30px; }
.bar { position: absolute; top: 9px; height: 12px; border-radius: 3px; }
.num { position: absolute; top: 8px; white-space: nowrap; font: 10.5px ui-monospace, "SF Mono", Menlo, monospace; color: var(--muted); }
.axis .lane span { position: absolute; top: 8px; transform: translateX(-50%); font: 10.5px ui-monospace, monospace; color: var(--muted); }
.shots { height: 84px; } .shots figure { position: absolute; top: 2px; margin: 0; transform: translateX(-50%); }
.shots img { height: 76px; border: 1px solid var(--line); border-radius: 4px; display: block; }
.ms { position: absolute; top: 0; bottom: 0; border-left: 1px dashed #ef4444; }
.ms span { position: absolute; left: 4px; white-space: nowrap; font-size: 10.5px; color: #ef4444; }
</style></head><body>
<h1>Load trace</h1>
<p class="meta">${esc(opt.device)} · network ${esc(opt.network)} · CPU ×${opt.cpu} · ${new Date().toLocaleString()}</p>
<p class="legend"><span><i style="background:#3b82f6"></i>network</span><span><i style="background:#10b981"></i>HTTP cache</span><span><i style="background:#8b5cf6"></i>service worker</span><span><i style="background:#ef4444"></i>failed</span> Times in ms after navigation start.</p>
${visits.map(htmlVisit).join("")}
</body></html>`;
  const file = join(outDir, "report.html");
  writeFileSync(file, html);
  return file;
}

/* ---------- Run ---------- */

let server = null;
let url = opt.url;
if (opt.local) {
  server = await serveCheckout();
  const u = new URL(opt.url);
  // "localhost", not 127.0.0.1: the app registers its service worker only on https or localhost.
  url = `http://localhost:${server.address().port}${u.pathname.replace(/^\/pre-tokuhen(?=\/|$)/, "") || "/"}${u.search}`;
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ ...devices[opt.device], locale: "ja-JP", timezoneId: "Asia/Tokyo" });
  await context.addInitScript(pageProbe);
  const visits = [await visit(context, url, "First visit (nothing cached)", "first")];
  if (opt.warm) {
    // Let the service worker install and take control, as it would by the next visit.
    const p = await context.newPage();
    await p.goto(url, { waitUntil: "load" });
    await p.waitForTimeout(2500);
    await p.close();
    visits.push(await visit(context, url, "Later visit (cache and service worker in use)", "later"));
  }
  for (const v of visits) printVisit(v);
  console.log(`\nReport: ${writeReport(visits)}`);
} finally {
  await browser.close();
  server?.close();
}
