// The page on every screen (owner: responsive). The stylesheet's last part ("responsive") has four layouts and names
// the one that fits the window in --layout; this module copies that name to <html data-layout>, keeps the classes the
// stylesheet goes by, and looks after what CSS can't see:
//   .tabbed    phone and rail: ONE panel beside the game, picked in the bar of panels (#tabbar; main.js showPanel)
//   .slim      the bar's Pause / Reset scene / Reference / About are in the menu
//   .flip      the source and the generated code share one pane
//   body.touch a touch screen is what the person uses: touch hints, the walking stick, no key caps
//   body.kb-open  an on-screen keyboard is up: the page is as tall as what is left (--app-h, --vv-top), the game and
//                 the bar of panels step aside
//   body.game-min the game is folded to a strip (the button on it)
const root = document.documentElement;
const $ = (id) => document.getElementById(id);

export const L = { name: "desktop", tabbed: false, slim: false, flip: false, touch: false, keyboard: false, gameMin: false };
const subs = new Set();
/** fn(L, before) runs when the layout's name or .flip changes */
export const onLayout = (fn) => { subs.add(fn); };

let widthRead = 0;
function read(force = false) {
  // a keyboard that makes the page shorter (Android) must not turn an upright tablet into a "low landscape window":
  // while it is up and the width is the same, the layout stays what it was
  if (L.keyboard && !force && innerWidth === widthRead) return;
  widthRead = innerWidth;
  const name = getComputedStyle(root).getPropertyValue("--layout").trim().replace(/["']/g, "") || "desktop";
  const tabbed = name === "phone" || name === "rail";
  const flip = tabbed || innerWidth < (name === "stack" ? 900 : 1260);
  const slim = tabbed || name === "stack" || innerWidth < 1200;
  const before = { ...L };
  Object.assign(L, { name, tabbed, flip, slim });
  root.dataset.layout = name;
  root.classList.toggle("tabbed", tabbed); root.classList.toggle("flip", flip); root.classList.toggle("slim", slim);
  if (force || before.name !== name || before.flip !== flip) for (const f of subs) { try { f(L, before); } catch (e) { console.error(e); } }
}

// ---- touch: the main input is a finger, or a finger was used
function setTouch(on) { L.touch = on; document.body.classList.toggle("touch", on); const s = $("stick"); if (s) s.hidden = !on; }

// ---- the on-screen keyboard. Android (interactive-widget=resizes-content) makes the page shorter; iOS covers its
// lower part and only the visual viewport tells. Either way: while something that takes text has the focus and the
// visible height is well under the tallest this width has had, a keyboard is up.
const vv = window.visualViewport;
const tallest = new Map();
let onKeyboard = () => {};
const takesText = (a) => !!a && (a.isContentEditable || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || (a.tagName === "INPUT" && !/^(color|radio|checkbox|file|button|submit|range)$/.test(a.type)));
function viewport() {
  if (!vv || Math.abs(vv.scale - 1) > 0.01) return;      // pinch-zoomed: leave the page as it is
  const key = Math.round(vv.width);
  tallest.set(key, Math.max(tallest.get(key) || 0, vv.height));
  const open = takesText(document.activeElement) && tallest.get(key) - vv.height > 140;
  if (open) { root.style.setProperty("--app-h", Math.round(vv.height) + "px"); root.style.setProperty("--vv-top", Math.round(vv.offsetTop) + "px"); }
  else { root.style.removeProperty("--app-h"); root.style.removeProperty("--vv-top"); }
  if (open === L.keyboard) return;
  if (open) freezeCanvas();
  L.keyboard = open;
  document.body.classList.toggle("kb-open", open);
  if (!open) read();
  try { onKeyboard(open); } catch (e) { console.error(e); }
}

// ---- the game folded away keeps its canvas at the size it had (the engine sizes its picture by the canvas's box)
function freezeCanvas() {
  const c = $("canvas");
  if (!c || L.gameMin || L.keyboard) return;
  const r = c.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return;
  root.style.setProperty("--canvas-w", Math.round(r.width) + "px"); root.style.setProperty("--canvas-h", Math.round(r.height) + "px");
}
export function foldGame(min) {
  if (min) freezeCanvas();
  L.gameMin = min;
  document.body.classList.toggle("game-min", min);
  const b = $("btn-game");
  b.setAttribute("aria-expanded", String(!min)); b.setAttribute("aria-label", min ? "Show the game" : "Hide the game");
}

// ---- the status of the open script, where it is seen on every panel of a phone: a chip in the bar. It says what
// #file-state (main.js renderState) says, in a word or two; `extra()` can put something else in front (the compiler).
let chipExtra = () => null;
export function refreshChip() {
  const st = $("file-state"), chip = $("bar-state"), badge = document.querySelector("#nav-code .badge");
  const t = st.textContent, x = chipExtra();
  const [text, cls] = x || (!t ? ["", ""] : /^●/.test(t) ? ["● edited", "dirty"] : /reloading/.test(t) ? ["reloading…", ""] : /^errors/.test(t) ? ["✕ error", "bad"]
    : /reloaded/.test(t) ? ["✓ reloaded", "ok"] : /^no scripts/.test(t) ? ["no scripts", ""] : ["", ""]);     // plain "saved": nothing to tell
  chip.hidden = !text; chip.className = "tool " + cls;
  if (chip.firstChild?.textContent !== text) chip.replaceChildren(Object.assign(document.createElement("span"), { textContent: text }));
  chip.setAttribute("aria-label", x ? text : "The open script: " + (t || text));
  if (badge) { badge.hidden = !(st.classList.contains("dirty") || st.classList.contains("bad")); badge.classList.toggle("bad", st.classList.contains("bad")); }
}

export function initLayout({ keyboard = () => {}, chip = () => null } = {}) {
  onKeyboard = keyboard; chipExtra = chip;
  // iOS zooms into a focused field whose text is under 16 px, and CodeMirror's is; maximum-scale=1 stops that there
  // (and only that: iOS still lets people pinch-zoom). Other browsers don't get it: it would take their zoom away.
  if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    const m = document.querySelector('meta[name="viewport"]');
    if (m && !/maximum-scale/.test(m.content)) m.content += ", maximum-scale=1";
  }
  const mq = matchMedia("(hover: none) and (pointer: coarse)");
  setTouch(mq.matches);
  mq.addEventListener("change", () => { if (mq.matches) setTouch(true); });
  window.addEventListener("pointerdown", (e) => { if (e.pointerType === "touch" && !L.touch) setTouch(true); }, true);

  read();
  window.addEventListener("resize", () => { viewport(); read(); });
  window.addEventListener("orientationchange", () => { viewport(); read(); });
  if (vv) { vv.addEventListener("resize", viewport); vv.addEventListener("scroll", viewport); }
  document.addEventListener("focusin", () => setTimeout(viewport, 0));
  document.addEventListener("focusout", () => setTimeout(viewport, 60));
  viewport();

  $("btn-game").onclick = () => foldGame(!L.gameMin);

  // the bar's buttons that live in the menu on small screens: the menu's entries press the real ones
  for (const mi of document.querySelectorAll("[data-press]")) mi.addEventListener("click", () => $(mi.dataset.press).click());
  const pause = $("btn-pause"), miPause = $("mi-pause");
  new MutationObserver(() => { miPause.textContent = pause.textContent; }).observe(pause, { childList: true, characterData: true, subtree: true });

  new MutationObserver(refreshChip).observe($("file-state"), { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  refreshChip();
  return L;
}
/** run the layout's subscribers once (after the page's own state is there) */
export const applyLayout = () => read(true);
