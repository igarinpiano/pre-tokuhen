// Text whose characters slide as it changes, as in SwiftUI's numericText: the countdown and the
// lessons in the bar under the date strip (js/status.js) and the date over the strip
// (js/scrubber.js). The library (numeric-text-animation) is not needed for the first view, so
// it loads once the browser is idle (load()); until then, and whenever the device asks for less
// motion, the text simply changes.

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
let Ticker = null; // the NumericText class, once loaded
let loading = null;

const motion = () => Ticker !== null && !reduceMotion.matches;

const listeners = new Set();
reduceMotion.addEventListener("change", () => listeners.forEach((fn) => fn()));

export function load() {
  if (!loading) {
    loading = import("./vendor/numeric-text-animation.js").then(
      (m) => {
        Ticker = m.NumericText;
        listeners.forEach((fn) => fn());
      },
      () => {
        loading = null; // offline before it was cached: try again next time
      },
    );
  }
  return loading;
}

// NumericText makes the element a flex box (and may position it); plain text needs none of that.
function plain(el, text) {
  el.removeAttribute("style");
  el.textContent = text;
}

// A text that keeps changing in place (the countdown, the date while the finger moves).
// `format` gives the plain text for a value. reset() makes the next value appear without a
// slide, for when what is on screen is out of date (the element was hidden).
export function createSliding(el, options, format = String) {
  let nt = null;
  let last = null;
  const show = (value, direction) => {
    last = value;
    if (!motion()) {
      if (nt) nt = null;
      plain(el, format(value));
      return;
    }
    if (!nt) {
      el.textContent = "";
      nt = new Ticker(el, options);
      nt.set(value);
      return;
    }
    nt.set(value, direction ? { direction } : undefined);
  };
  listeners.add(() => {
    nt = null;
    if (last !== null) show(last);
  });
  return {
    set: show,
    reset() {
      nt = null;
    },
  };
}

// A text that changes now and then (a lesson's name): it slides from what it shows to `text`,
// then goes back to being plain text, so a name too long for its place still ends in an
// ellipsis. Called again mid-slide, it turns towards the newer text from where it is.
const SETTLE = 400 + 250; // the library's duration, and time for its own clean-up after it
export function slideText(el, text, direction) {
  const s = el._slide;
  const from = s ? s.text : el.textContent;
  if (from === text) return;
  if (!motion() || (!from && !text)) {
    if (s) clearTimeout(s.timer);
    el._slide = null;
    plain(el, text);
    return;
  }
  // From nothing, the characters slide in from blank; to nothing, they slide out where they were.
  let nt = s && s.nt;
  if (!nt) {
    el.textContent = "";
    nt = new Ticker(el, { type: "string" });
    nt.set(from);
  } else {
    clearTimeout(s.timer);
  }
  nt.set(text, direction ? { direction } : undefined);
  const len = Math.max([...from].length, [...text].length);
  const timer = setTimeout(() => {
    if (el._slide && el._slide.nt === nt) {
      el._slide = null;
      plain(el, text);
    }
  }, SETTLE + 40 * len);
  el._slide = { nt, text, timer };
}

