// The page on every screen (owner: responsive): headless Chrome (never a window) with device emulation, port 8105.
// At each size it goes through the main flows the way a person would there (taps on touch devices, clicks otherwise):
// open a lesson, edit, the on-screen keyboard, save, the reload status, the base class switch and the generated pane
// flipping, new script, new object, walking with the touch stick, the menu, a compile error, the Prime finder, a
// compiler that didn't load. After every state it checks that nothing overflows the window, that the key elements are
// inside it and don't cover each other, that no label is cut off and (touch) that no control is smaller than 44 px.
// Screenshots: test/shots-responsive/<size>/.
//   node test/responsive.mjs                       the mock engine, from the sources
//   node test/responsive.mjs --real <built dir>    + the real engine (WebGPU) at every size, from a built folder
//   --only 390x844[,768x1024]   --skip-mock   --port 8105
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "../tools/serve.mjs";
import { lessons } from "../lessons/lessons.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const port = +opt("--port", 8105);
const realRoot = opt("--real") ? path.resolve(opt("--real")) : null;
const only = opt("--only") ? opt("--only").split(",") : null;
const shotsRoot = path.join(here, "shots-responsive");
const CHROME = [process.env.SGPU_BROWSER, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find((p) => fs.existsSync(p));
if (!CHROME) { console.error("no Chrome found (set SGPU_BROWSER)"); process.exit(1); }

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const dev = (w, h, layout, touch, ua, dpr = 2) => ({ name: `${w}x${h}`, w, h, layout, touch, ua, dpr });
const SIZES = [
  dev(360, 740, "phone", true, ANDROID), dev(390, 844, "phone", true, IPHONE), dev(430, 932, "phone", true, IPHONE), dev(844, 390, "rail", true, IPHONE),
  dev(768, 1024, "stack", true, IPAD), dev(820, 1180, "stack", true, IPAD), dev(1024, 1366, "stack", true, IPAD),
  dev(1024, 768, "desktop", true, IPAD), dev(1180, 820, "desktop", true, IPAD), dev(1366, 1024, "desktop", true, IPAD),
  dev(1280, 800, "desktop", false, null, 1), dev(1440, 900, "desktop", false, null, 1), dev(1728, 1117, "desktop", false, null, 1), dev(2560, 1440, "desktop", false, null, 1),
].filter((s) => !only || only.includes(s.name));

const problems = [];
let passed = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(mode, root) {
  const server = await serve({ root, port });
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000,   // a browser call that hangs fails in 90 s (it would hold the team's build lock)
    args: mode === "real" ? ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"] : [] });
  for (const size of SIZES) {
    const t0 = Date.now();
    const page = await browser.newPage();
    try { await (mode === "real" ? real : mock)(page, size, server.url); }
    catch (e) { problems.push(`${size.name} ${mode}: the test stopped: ${e && e.stack || e}`); await page.screenshot({ path: path.join(shotsRoot, size.name, `_stopped-${mode}.png`) }).catch(() => {}); }
    await page.close();
    console.log(`${size.name} ${mode}: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  await browser.close(); server.close();
}

// everything a flow needs at one size
async function kit(page, size, mode) {
  const dir = path.join(shotsRoot, size.name);
  fs.mkdirSync(dir, { recursive: true });
  const tag = `${size.name} ${mode}`;
  await page.emulate({ viewport: { width: size.w, height: size.h, deviceScaleFactor: size.dpr, isMobile: size.touch, hasTouch: size.touch },
    userAgent: size.ua || (await page.browser().userAgent()).replace("Headless", "") });
  page.on("pageerror", (e) => problems.push(`${tag}: page error: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|sgpu: components: (reload failed|the CPU components)|Failed to load resource/.test(m.text())) problems.push(`${tag}: console error: ${m.text().slice(0, 240)}`); });
  const check = (ok, what) => { if (ok) passed++; else { problems.push(`${tag}: FAILED: ${what}`); console.log(`  ${tag}: FAILED: ${what}`); } return ok; };
  const until = async (fn, what, ms = 8000, ...args) => { try { await page.waitForFunction(fn, { timeout: ms, polling: 100 }, ...args); passed++; return true; } catch { problems.push(`${tag}: FAILED (timeout): ${what}`); console.log(`  ${tag}: FAILED (timeout): ${what}`); return false; } };
  const shot = async (name) => { await sleep(380); await page.screenshot({ path: path.join(dir, `${mode === "real" ? "real-" : ""}${name}.png`) }); };
  // press something as the device would: a tap or a click in its middle; it must be what is under that point
  const press = async (sel, what = sel) => {
    const h = await page.$(sel);
    if (!h) { check(false, `${what}: not there (${sel})`); return false; }
    await h.evaluate((e) => e.scrollIntoView({ block: "nearest", inline: "nearest" }));
    await sleep(60);
    const at = await h.evaluate((e) => { const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; const top = document.elementFromPoint(x, y);
      return { x, y, w: r.width, h: r.height, hit: !!top && (e === top || e.contains(top) || (top.closest("label") && top.closest("label").contains(e))), inside: x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight, top: top ? top.id || top.className || top.tagName : "" }; });
    if (!at.inside || !at.hit) { check(false, `${what} can be reached (at ${Math.round(at.x)}, ${Math.round(at.y)}: ${at.inside ? "covered by " + at.top : "outside the window"})`); await h.evaluate((e) => e.click()); return false; }
    if (size.touch) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
    await sleep(120);
    return true;
  };
  // the checks every state gets
  const audit = async (state, { expectVisible = [] } = {}) => {
    // the desktop's code panel slides: look once it has arrived
    await page.waitForFunction(() => { const b = document.body.classList; return b.contains("code-open") === b.contains("code-settled") && !b.contains("code-closing"); }, { timeout: 3000 }).catch(() => {});
    await sleep(80);
    const r = await page.evaluate((touch, expectVisible) => {
      const out = { overflow: [], small: [], cut: [], outside: [], overlap: [] };
      const de = document.documentElement;
      if (de.scrollWidth > innerWidth) out.overflow.push(`page ${de.scrollWidth} > ${innerWidth} wide`);
      if (de.scrollHeight > innerHeight) out.overflow.push(`page ${de.scrollHeight} > ${innerHeight} tall`);
      const vis = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: false }) && !e.closest("[inert]");
      const name = (e) => (e.id ? "#" + e.id : (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 24) + (e.closest("[id]") ? " in #" + e.closest("[id]").id : ""));
      const dlg = document.querySelector("dialog[open]");
      const scope = dlg || document;
      // anything that is wider than the window or hangs out of it sideways
      for (const e of scope.querySelectorAll("header, nav, main, section, aside, dialog[open], #game, #panes, #tools-row, #tabs-row, #dock-head, .dock-body, #out-head, #menu-project, #toast, #edit-row, #compiler-note, .card")) {
        if (!vis(e)) continue;
        const b = e.getBoundingClientRect();
        if (b.width && (b.left < -1 || b.right > innerWidth + 1)) out.outside.push(`${name(e)} ${Math.round(b.left)}..${Math.round(b.right)}`);
        if (b.height && (b.top < -1 || b.bottom > innerHeight + 1)) out.outside.push(`${name(e)} top ${Math.round(b.top)}..${Math.round(b.bottom)}`);
      }
      for (const sel of expectVisible) { const e = document.querySelector(sel); const b = e && vis(e) ? e.getBoundingClientRect() : null;
        if (!b || b.width < 1 || b.height < 1 || b.left < -1 || b.top < -1 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1) out.outside.push(`${sel} is not (wholly) in the window${b ? `: ${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}x${Math.round(b.height)}` : ""}`); }
      // controls: big enough for a finger, with their label whole
      for (const e of scope.querySelectorAll("button, a[href], input:not([type=hidden]):not([type=file]), select, [role=tab], [role=menuitem]")) {
        if (!vis(e) || e.closest(".cm-editor") || e.disabled) continue;
        const b = e.getBoundingClientRect();
        if (!b.width || !b.height) continue;
        if (touch && (b.width < 43.5 || b.height < 43.5) && !(e.matches("input[type=radio]") )) out.small.push(`${name(e)} ${Math.round(b.width)}x${Math.round(b.height)}`);
        if (e.matches("button, [role=tab]") && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).fontSize !== "0px") out.cut.push(name(e));
      }
      // the parts of the page don't lie over each other
      if (!dlg) {
        const parts = ["#bar", "#tabbar", "#game", "#code", "#dock"].map((s) => document.querySelector(s)).filter((e) => e && vis(e) && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().height > 1);
        const desktopSlide = de.dataset.layout === "desktop" && !document.body.classList.contains("code-settled");
        for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
          const a = parts[i].getBoundingClientRect(), b = parts[j].getBoundingClientRect();
          const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (w > 2 && h > 2 && !(desktopSlide && (parts[i].id === "code" || parts[j].id === "code"))) out.overlap.push(`#${parts[i].id} and #${parts[j].id} (${Math.round(w)}x${Math.round(h)})`);
        }
      }
      return out;
    }, size.touch, expectVisible);
    check(!r.overflow.length, `${state}: nothing overflows the window: ${r.overflow.join("; ")}`);
    check(!r.outside.length, `${state}: everything is inside the window: ${r.outside.join("; ")}`);
    check(!r.small.length, `${state}: no control under 44 px: ${[...new Set(r.small)].join("; ")}`);
    check(!r.cut.length, `${state}: no label cut off: ${[...new Set(r.cut)].join("; ")}`);
    check(!r.overlap.length, `${state}: no part over another: ${r.overlap.join("; ")}`);
  };
  const L = () => page.evaluate(() => ({ ...window.__playground.layout, code: document.body.classList.contains("code-open"), dock: document.body.classList.contains("dock-open"), out: document.body.classList.contains("show-out"),
    tab: [...document.querySelectorAll("#dock-head [role=tab]")].find((t) => t.getAttribute("aria-selected") === "true")?.id.slice(4) }));
  // go to a panel with the controls this layout has
  const go = async (panel) => {
    const l = await L();
    if (l.tabbed) { if ((await page.$eval("#nav-" + panel, (b) => b.getAttribute("aria-current"))) !== "page") await press("#nav-" + panel); }
    else if (panel === "code" || panel === "output") {
      if (!l.code) { await press("#btn-code"); await page.waitForFunction(() => document.body.classList.contains("code-settled"), { timeout: 3000 }).catch(() => {}); }
      if (l.flip && (panel === "output") !== (await L()).out) await press("#btn-flip");
    } else if (!(l.dock && l.tab === panel)) await press(l.dock ? "#tab-" + panel : "#btn-" + panel);
    await sleep(250);
  };
  const text = (sel) => page.$eval(sel, (e) => e.textContent).catch(() => "");
  const openMenu = async (item) => { await press("#btn-project"); await sleep(150); if (item) await press(item); };
  return { dir, tag, check, until, shot, press, audit, L, go, text, openMenu };
}

// what a keyboard of `px` does to the page: the visual viewport gets shorter (as on iOS; on Android the page itself does)
const keyboard = (page, px) => page.evaluate((px) => {
  const vv = window.visualViewport;
  if (px) Object.defineProperty(vv, "height", { get: () => innerHeight - px, configurable: true }); else delete vv.height;
  vv.dispatchEvent(new Event("resize"));
}, px);

// ------------------------------------------------------------------------------------------------ the mock engine
async function mock(page, size, url) {
  const k = await kit(page, size, "mock");
  const { check, until, shot, press, audit, go, text } = k;
  const started = () => until(() => window.__playground && !document.body.classList.contains("booting"), "the page starts", 15000);

  // ---- the screens before the game
  await page.goto(url + "/?nowebgpu", { waitUntil: "load" });
  await until(() => !document.getElementById("blocked").hidden, "the no-WebGPU screen shows");
  const says = await text("#blocked-text");
  check(size.ua === ANDROID ? /Chrome/.test(says) && /Android/.test(says) : size.ua ? /Safari/.test(says) && /iOS 26/.test(says) : /Chrome/.test(says) && /Safari/.test(says), "the no-WebGPU screen says what to use on this device");
  await audit("no WebGPU", { expectVisible: ["#blocked-title", "#blocked-text .buttons a"] });
  await shot("01-no-webgpu");
  await page.goto(url + "/?mock&mockslow", { waitUntil: "load" });
  await until(() => document.querySelector("#stages li.active") && document.querySelector("#stages li.done"), "the loading screen shows its stages");
  await audit("loading", { expectVisible: ["#stages", "#loading-text"] });
  await shot("02-loading");

  // ---- first visit
  await page.goto(url + "/?mock", { waitUntil: "load" });
  await page.evaluate(() => localStorage.clear());
  await page.goto(url + "/?mock", { waitUntil: "load" });
  await started();
  let l = await k.L();
  check(l.name === size.layout, `the layout is "${size.layout}" (it is "${l.name}")`);
  check(l.touch === size.touch, "touch is " + size.touch);
  check(await page.evaluate(() => document.body.classList.contains("dock-open") && !document.body.classList.contains("code-open")), "first visit: the game and the lessons");
  const hint = await page.evaluate(() => { const h = document.getElementById("game-hint"); return [...h.children].filter((c) => c.checkVisibility()).map((c) => c.textContent).join(""); });
  check(size.touch ? !/Esc|W|mouse/.test(hint) && /stick/i.test(hint) : /Esc/.test(hint), "the game's hint is for this device: " + hint);
  check(await page.evaluate((touch) => [...document.querySelectorAll("kbd")].filter((e) => e.checkVisibility()).length > 0 !== touch, size.touch), size.touch ? "no key caps on a touch device" : "key caps are shown");
  await audit("first visit", { expectVisible: ["#bar", "#game", "#canvas", "#dock-lessons", ...(l.tabbed ? ["#tabbar", "#nav-code"] : ["#btn-code"])] });
  await shot("03-first-visit");
  if (size.touch) check(await page.evaluate(() => { const g = document.getElementById("game").getBoundingClientRect(); return g.height >= 160 && g.width >= 200; }), "the game is big enough to see");

  // ---- a notch and a home bar (safe-area insets): the bar and the bar of panels make room, nothing sits under them
  if (l.tabbed) {
    const cdp = await page.createCDPSession();
    const insets = size.w > size.h ? { left: 47, right: 47, bottom: 21 } : { top: 47, bottom: 34 };
    const ok = await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets }).then(() => true, () => false);
    if (!ok) console.log(`  ${k.tag}: this Chrome can't emulate safe-area insets: not checked`);
    else {
      await sleep(250);
      const r = await page.evaluate(() => { const q = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; }; const cs = getComputedStyle(document.documentElement);
        return { brand: q(".brand"), menu: q("#btn-project"), nav: q("#nav-lessons"), tabbar: q("#tabbar"), stage: q("#stage"), sat: cs.getPropertyValue("--sat"), w: innerWidth, h: innerHeight }; });
      check(r.brand.top >= (insets.top || 0) && r.brand.left >= (insets.left || 0) && r.menu.right <= r.w - (insets.right || 0), "the bar's content is clear of the notch");
      check(r.nav.bottom <= r.h - insets.bottom + 1 && r.nav.left >= (insets.left || 0), "the bar of panels is clear of the home bar (and the notch, on its side)");
      check(r.stage.right <= r.w - (insets.right || 0) + 1, "the panel is clear of the notch on the right");
      await audit("safe areas", { expectVisible: ["#bar", "#tabbar", "#game"] });
      await shot("03b-safe-areas");
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: {} }).catch(() => {});
      await sleep(150);
    }
    await cdp.detach().catch(() => {});
  }

  // ---- the lessons: the list, a lesson
  await go("lessons");
  await page.evaluate(() => [...document.querySelectorAll("#dock-lessons .lesson-nav button")].find((b) => b.textContent === "All lessons").setAttribute("data-t", "all"));
  await press('#dock-lessons [data-t="all"]', "All lessons");
  await until(() => !!document.querySelector("#dock-lessons .lesson-list"), "the list of lessons opens");
  await audit("lesson list");
  await shot("04-lesson-list");
  await press("#dock-lessons .lesson-list li:nth-child(2) button", "lesson 2 in the list");
  await until((t) => document.querySelector("#dock-lessons h2").textContent.includes(t), "lesson 2 opens", 3000, lessons[1].title);
  l = await k.L();
  check(l.tabbed ? !l.code : l.code, l.tabbed ? "on a phone the lesson stays in view" : "the lesson opens the code panel beside it");
  await audit("lesson 2");
  await shot("05-lesson");

  // ---- edit, the on-screen keyboard, save, the status
  await go("code");
  await until(() => document.body.classList.contains("code-settled"), "the code is shown");
  await audit("code", { expectVisible: ["#src", "#tabs-row", "#switch", "#btn-save", "#game"] });
  await shot("06-code");
  const edit = lessons[1].steps[0].edits[0];
  await page.evaluate((find) => { const pg = window.__playground, at = pg.editor.text().indexOf(find); pg.editor.view.dispatch({ selection: { anchor: at + find.length }, scrollIntoView: true }); }, edit.find.slice(0, edit.find.indexOf("Speed") + 5));
  await sleep(150);
  // a finger on the line with the cursor, then the keys
  const caret = await page.evaluate(() => { const v = window.__playground.editor.view, c = v.coordsAtPos(v.state.selection.main.head); return { x: c.left + 1, y: (c.top + c.bottom) / 2 }; });
  if (size.touch) await page.touchscreen.tap(caret.x, caret.y); else await page.mouse.click(caret.x, caret.y);
  await sleep(200);
  check(await page.evaluate(() => window.__playground.editor.view.hasFocus), "a tap in the code puts the cursor there");
  if (size.touch) {
    await keyboard(page, Math.round(size.h * (size.w > size.h ? 0.52 : 0.4)));
    await until(() => document.body.classList.contains("kb-open"), "the keyboard coming up is noticed");
    await sleep(250);
  }
  await page.keyboard.type(" * 4", { delay: 8 });
  check((await page.evaluate(() => window.__playground.editor.text())).includes(edit.replace.trim().slice(0, 30)), "typing changes the code");
  check(/edited/.test(await text("#file-state")), "the edit shows as unsaved");
  if (size.touch) {
    const kb = await page.evaluate(() => { const v = window.__playground.editor.view, c = v.coordsAtPos(v.state.selection.main.head), s = document.getElementById("btn-save").getBoundingClientRect(), h = window.visualViewport.height, row = document.getElementById("edit-row").getBoundingClientRect();
      return { caret: c && c.top >= 0 && c.bottom <= h, save: s.height > 0 && s.top >= 0 && s.bottom <= h, row: row.height > 0 && row.bottom <= h + 1, body: document.body.getBoundingClientRect().height, h }; });
    check(kb.caret, "with the keyboard up, the line being typed is above it");
    check(kb.save, "with the keyboard up, Save is above it");
    check(kb.row, "with the keyboard up, the row of editing keys is above it");
    check(Math.abs(kb.body - kb.h) < 2, `the page is as tall as what the keyboard leaves (${kb.body} / ${kb.h})`);
    await page.screenshot({ path: path.join(k.dir, "07-keyboard-up.png"), clip: { x: 0, y: 0, width: size.w, height: Math.round(kb.h) } });
    await press("#edit-row button[aria-label=Undo]", "Undo in the editing row");
    check(!(await page.evaluate(() => window.__playground.editor.text())).includes("Speed * 4 * Time"), "Undo undoes");
    await press("#edit-row button[aria-label=Redo]", "Redo in the editing row");
    check((await page.evaluate(() => window.__playground.editor.text())).includes("Speed * 4"), "Redo redoes");
    check(await page.evaluate(() => window.__playground.editor.view.hasFocus), "the editing row leaves the cursor in the code");
    await press('#edit-row button[aria-label="Find in the file"]', "Find in the editing row");
    check(await page.evaluate(() => { const p = document.querySelector("#src .cm-search"); if (!p) return false; const r = p.getBoundingClientRect(); return r.right <= innerWidth + 1 && [...p.querySelectorAll("input[type=text], input:not([type]), button[name=close]")].every((e) => e.getBoundingClientRect().right <= innerWidth + 1) && parseFloat(getComputedStyle(p.querySelector("input")).fontSize) >= 16; }), "Find opens the search panel, inside the window, its field at 16 px");
    await page.screenshot({ path: path.join(k.dir, "07b-find.png"), clip: { x: 0, y: 0, width: size.w, height: Math.round(kb.h) } });
    await page.keyboard.press("Escape");
    await sleep(150);
    await page.evaluate(() => window.__playground.editor.focus());
  }
  await press("#btn-save", "Save");
  if (size.touch) { await page.evaluate(() => document.activeElement && document.activeElement.blur()); await keyboard(page, 0); await until(() => !document.body.classList.contains("kb-open"), "the keyboard going away is noticed"); }
  await until(() => /reloaded/.test(document.getElementById("file-state").textContent), "the save is answered: reloaded");
  l = await k.L();
  if (l.tabbed) check(/reloaded/.test(await text("#bar-state")), "the bar's chip says reloaded");
  await audit("saved", { expectVisible: [l.tabbed ? "#bar-state" : "#file-state", "#game"] });
  await shot("08-saved");

  // ---- the base class switch, and the generated code turning over
  await press('#tabs [data-file="Code/Bouncer.gs"]', "the Bouncer.gs tab");
  await until(() => document.querySelector('#tabs [aria-selected="true"]').dataset.file === "Code/Bouncer.gs", "Bouncer.gs is shown");
  if (size.touch) check(await page.evaluate(() => !window.__playground.editor.view.hasFocus), "picking a file doesn't bring the keyboard up");
  await go("output");
  check(/GLSL.*GPU/.test(await text("#out-title")), "Bouncer's output is GLSL");
  await audit("output: GLSL", { expectVisible: ["#out", "#out-title"] });
  await shot("09-output-glsl");
  await go("code");
  await press('#switch [data-base="CpuComponent"]', "the switch: CpuComponent");
  await until(() => /JavaScript.*CPU/.test(document.getElementById("out-title").textContent), "one tap: it runs on the CPU");
  check((await page.evaluate(() => window.__playground.S.saved.get("Code/Bouncer.gs"))).includes("Bouncer : CpuComponent"), "the switch rewrote the base class and saved");
  await shot("10-switched-to-cpu");
  await go("output");
  check(await page.evaluate(() => { const o = document.getElementById("out"); return o.checkVisibility() && /self\.Phase/.test(o.innerText); }), "the output pane shows the JavaScript");
  await audit("output: JavaScript", { expectVisible: ["#out", "#out-title"] });
  await shot("11-output-javascript");
  await go("code");
  await press('#switch [data-base="MixedComponent"]', "the switch: MixedComponent");
  await until(() => !document.getElementById("switch-hint").hidden, "Mixed explains what it needs");
  await audit("switch hint", { expectVisible: ["#switch-hint", "#switch-hint button"] });
  await shot("12-mixed-hint");
  await press('#switch [data-base="GpuComponent"]', "the switch: GpuComponent");

  // ---- a compile error
  const bad = lessons[1].steps[1].edits[0];
  await press(`#tabs [data-file="${bad.file}"]`, "the tab of " + bad.file);
  check(await page.evaluate((e) => window.__playground.editor.replace(e.find, e.replace), bad), "the deliberate error is typed");
  await press("#btn-save", "Save");
  await until(() => !document.getElementById("problems").hidden, "a compile error shows the banner");
  l = await k.L();
  if (l.tabbed) check(/error/.test(await text("#bar-state")), "the bar's chip says error");
  await audit("compile error", { expectVisible: ["#problems", "#log", "#log .line.err"] });
  await shot("13-compile-error");
  if (l.tabbed) { await go("lessons"); check(/error/.test(await text("#bar-state")) && await page.evaluate(() => !document.querySelector("#nav-code .badge").hidden), "on another panel the error is still told (chip, dot on Code)"); await shot("14-error-seen-from-lessons"); await go("code"); }
  await page.evaluate((e) => window.__playground.editor.replace(e.replace, e.find), bad);
  await press("#btn-save", "Save");
  await until(() => document.getElementById("problems").hidden, "fixing it clears the error");

  // ---- new script
  await press("#btn-new-script", "New script");
  await until(() => document.getElementById("dlg-script").open, "the New script dialog opens");
  await sleep(200);
  if (size.layout === "phone" || size.layout === "rail") check(await page.evaluate(() => { const b = document.getElementById("dlg-script").getBoundingClientRect(); return b.width >= innerWidth - 1 && b.height >= innerHeight - 1; }), "on a phone the dialog is a sheet as big as the screen");
  if (size.touch) check((await page.$eval("#script-name", (i) => parseFloat(getComputedStyle(i).fontSize))) >= 16, "the name field's text is 16 px or more (iOS doesn't zoom)");
  await audit("new script", { expectVisible: ["#script-create", "#dlg-script [data-close]"] });
  await shot("15-new-script");
  await press("#templates label:nth-child(2)", "the second template");
  await press("#script-create", "Create");
  await until(() => /Code\/\w+\.gs/.test(document.querySelector('#tabs [aria-selected="true"]').dataset.file) && window.__playground.S.saved.size === 7, "the new script is created and shown");
  await until(() => /reloaded/.test(document.getElementById("file-state").textContent), "and compiled");
  await audit("new script made", { expectVisible: ['#tabs [aria-selected="true"]'] });
  await shot("16-new-script-made");

  // ---- new object
  await go("scene");
  await until(() => document.querySelectorAll("#objects .obj").length === 6, "the Scene panel lists the objects");
  await audit("scene", { expectVisible: ["#btn-new-object", "#objects .obj"] });
  await press("#btn-new-object", "New object");
  await until(() => document.getElementById("dlg-object").open, "the New object dialog opens");
  await sleep(200);
  await press('#shapes label:nth-child(3)', "a shape");
  await press("#swatches button:nth-child(2)", "a colour");
  await audit("new object", { expectVisible: ["#object-create", "#dlg-object [data-close]"] });
  await shot("17-new-object");
  await press("#object-create", "Create");
  await until(() => document.querySelectorAll("#objects .obj").length === 7, "the new object is in the scene");
  await audit("scene with the new object");
  await shot("18-scene");

  // ---- the game under a finger: the stick walks, a drag looks
  if (size.touch) {
    await go("lessons");
    const s = await page.$eval("#stick", (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, vis: e.checkVisibility() }; });
    check(s.vis && s.w >= 88, "the walking stick is on the game");
    const t = await page.touchscreen.touchStart(s.x, s.y);
    await t.move(s.x + 6, s.y - 20); await t.move(s.x + 10, s.y - 44);
    await sleep(200);
    check(await page.evaluate(() => { const k = window.__playground.touch.sent.keys; return k.has(87) && !k.has(83); }), "pushing the stick up holds W");
    await shot("19-walking");
    await t.move(s.x - 40, s.y + 4);
    await sleep(150);
    check(await page.evaluate(() => { const k = window.__playground.touch.sent.keys; return k.has(65) && !k.has(87); }), "pushing it left holds A instead");
    await t.end();
    check(await page.evaluate(() => window.__playground.touch.sent.keys.size === 0), "letting go releases every key");
    const c = await page.$eval("#canvas", (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width * 0.7, y: r.top + r.height * 0.4 }; });
    const d = await page.touchscreen.touchStart(c.x, c.y);
    await d.move(c.x - 30, c.y + 5); await d.move(c.x - 70, c.y + 12); await d.end();
    check(await page.evaluate(() => { const s = window.__playground.touch.sent; return s.looks >= 2 && s.look[0] < -60; }), "dragging the picture sends mouse motion (look)");
    check(await page.evaluate(() => !document.pointerLockElement && document.body.classList.contains("touched") && !document.body.classList.contains("walking")), "a finger doesn't lock the pointer");
    check(await page.evaluate(() => window.__playground.lessons.flags.has("walked")), "the lessons see the walk");
  }

  // ---- the menu
  await press("#btn-project", "the menu");
  await until(() => !document.getElementById("menu-project").hidden, "the menu opens");
  l = await k.L();
  check(await page.evaluate((slim) => ["mi-pause", "mi-reset", "mi-ref", "mi-about"].every((id) => document.getElementById(id).checkVisibility() === slim) && ["btn-pause", "btn-reset", "btn-ref", "btn-about"].every((id) => document.getElementById(id).checkVisibility() !== slim), l.slim), l.slim ? "Pause, Reset scene, Reference and About are in the menu" : "Pause, Reset scene, Reference and About are in the bar");
  await audit("menu", { expectVisible: ["#menu-project", l.slim ? "#mi-pause" : "#mi-export-zip"] });
  await shot("20-menu");
  await press(l.slim ? "#mi-ref" : "#btn-project", l.slim ? "Reference in the menu" : "the menu again");
  if (!l.slim) await press("#btn-ref", "Reference");
  await until(() => document.getElementById("dlg-text").open, "the Reference opens");
  await audit("reference", { expectVisible: ["#dlg-text [data-close]"] });
  await shot("21-reference");
  await press("#dlg-text [data-close]", "Close");
  if (l.slim) { await k.openMenu("#mi-pause"); check((await text("#btn-pause")) === "Resume", "Pause in the menu pauses"); await k.openMenu("#mi-pause"); }

  // ---- the game folded to a strip (phones)
  if (l.tabbed) {
    await go("code");
    await press("#btn-game", "the game's fold button");
    await until(() => document.body.classList.contains("game-min"), "the game folds to a strip");
    await sleep(200);
    const g = await page.evaluate(() => { const g = document.getElementById("game").getBoundingClientRect(), c = document.getElementById("canvas"); return { w: g.width, h: g.height, cw: c.clientWidth, ch: c.clientHeight }; });
    check(Math.min(g.w, g.h) <= 46 && g.cw > 100 && g.ch > 100, `the strip is 44 px and the canvas keeps its size (${g.w}x${g.h}, canvas ${g.cw}x${g.ch})`);
    await audit("game folded", { expectVisible: ["#btn-game", "#src"] });
    await shot("22-game-folded");
    await press("#btn-game", "the strip");
    await until(() => !document.body.classList.contains("game-min"), "a tap on the strip brings the game back");
  }

  // ---- "Do it for me" in a lesson
  await page.evaluate(() => { const pg = window.__playground; pg.lessons.open("one-word"); });
  await go("lessons");
  await press('#dock-lessons .steps li[data-step="0"] [data-do]', "Do it for me");
  await until(() => !!document.querySelector('#dock-lessons .steps li[data-step="0"].done'), "the step is done and ticks");
  l = await k.L();
  if (l.tabbed) check(!l.code && /reloaded/.test(await text("#bar-state")), "on a phone the lesson stays, the chip says reloaded");
  await audit("lesson step done");
  await shot("23-do-it-for-me");

  // ---- focus: Tab reaches the controls, in an order that follows the layout
  if (!size.touch) {
    await page.evaluate(() => { window.__playground.openCode(false); document.querySelector(".brand").tabIndex = -1; document.querySelector(".brand").focus(); });
    const order = [];
    for (let i = 0; i < 10; i++) { await page.keyboard.press("Tab"); order.push(await page.evaluate(() => { const a = document.activeElement; return a.id || a.textContent.trim().slice(0, 12); })); }
    check(order.includes("btn-code") && order.indexOf("btn-code") < order.indexOf("btn-project"), "Tab goes through the bar in order: " + order.join(" "));
    check(await page.evaluate(() => { const a = document.activeElement; return getComputedStyle(a).outlineStyle !== "none" && parseFloat(getComputedStyle(a).outlineWidth) >= 2; }), "the focused control has a visible outline");
  } else {
    check(await page.evaluate(() => { const ids = [...document.querySelectorAll("#bar button, #tabbar button, #stage button")].filter((b) => b.checkVisibility() && !b.closest("[inert]")).map((b) => b.tabIndex); return ids.every((t) => t >= 0 || t === -1); }), "the controls can take the focus");
  }

  // ---- the Prime finder demo
  await page.goto(url + "/?mock&demo=primes", { waitUntil: "load" });
  await until(() => window.__playground && window.__playground.demo === "primes" && !document.body.classList.contains("booting"), "the Prime finder demo starts", 20000);
  await go("usage");
  await until(() => /load \d+ %/.test(document.querySelector("#dock-usage .ramp-text").textContent) && /\d/.test(document.querySelector('#dock-usage [data-v="tests"]').textContent), "the usage readout runs", 12000);
  l = await k.L();
  if (l.tabbed) check(await page.evaluate(() => document.getElementById("nav-usage").checkVisibility()), "Usage is in the bar of panels");
  await audit("primes: usage", { expectVisible: ["#usage-where", "#usage-reset"] });
  await shot("24-primes-usage");
  await go("code");
  await press('#switch [data-base="CpuComponent"]', "the switch: CpuComponent");
  await go("usage");
  await until(() => document.querySelector("#usage-where .k").textContent === "CPU", "one tap: the finders run on the CPU", 8000);
  await sleep(1200);
  await audit("primes: on the CPU");
  await shot("25-primes-cpu");

  // ---- the compiler didn't load: the game runs, editing is off, Try again brings it
  await page.goto(url + "/?mock&compiler=fail", { waitUntil: "load" });
  await started();
  await go("code");
  check(await page.evaluate(() => !document.getElementById("compiler-note").hidden && /didn't load/.test(document.getElementById("compiler-note").textContent) && document.getElementById("btn-save").disabled && document.querySelector("#src .cm-content").inert), "without the compiler: said so, Save off, the source can't be changed");
  l = await k.L();
  if (l.tabbed) check(/no compiler/.test(await text("#bar-state")), "the bar's chip says so too");
  await audit("no compiler", { expectVisible: ["#compiler-note", "#compiler-retry", "#game"] });
  await shot("26-compiler-failed");
  await press("#compiler-retry", "Try again");
  await until(() => document.getElementById("compiler-note").hidden && !document.querySelector("#src .cm-content").inert, "Try again brings the compiler: editing is on", 6000);
}

// ------------------------------------------------------------------------------------------------ the real engine
async function real(page, size, url) {
  const k = await kit(page, size, "real");
  const { check, until, shot, press, audit, go, text } = k;
  const value = (type, field) => page.evaluate(async (type, field) => ((await window.__playground.game.componentsNow()).find((c) => c.type === type) || {})[field], type, field);
  await page.goto(url + "/?demo=main" /* [frontier] the site opens with Frontier now: the first demo has its own address */, { waitUntil: "load" });
  await page.evaluate(() => localStorage.clear());
  await page.goto(url + "/?demo=main" /* [frontier] the site opens with Frontier now: the first demo has its own address */, { waitUntil: "load" });
  await sleep(700); await page.screenshot({ path: path.join(k.dir, "real-00-loading.png") });
  if (!(await until(() => (window.__playground && !document.body.classList.contains("booting")) || !document.getElementById("blocked").hidden, "the page starts with the real engine", 180000))) return;
  if (await page.evaluate(() => !document.getElementById("blocked").hidden)) { check(false, "WebGPU under this emulation: " + (await text("#blocked"))); return; }
  check(await page.evaluate(() => !window.__playground.game.mock && window.__playground.game.compiler.state === "ready"), "the real engine, with the compiler");
  await sleep(1500);
  const cv = await page.evaluate(() => { const c = document.getElementById("canvas"); return { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight, dpr: devicePixelRatio }; });
  check(cv.w * cv.h <= (size.touch ? 1280 * 720 : 1920 * 1200) * 1.02 && cv.w >= cv.cw * 0.45, `the canvas is ${cv.w}x${cv.h} for a ${cv.cw}x${cv.ch} box at DPR ${cv.dpr}: under the cap`);
  await audit("started", { expectVisible: ["#bar", "#game", "#canvas"] });
  await shot("01-started");

  // edit by hand, save with the button
  await go("code");
  await until(() => document.body.classList.contains("code-settled"), "the code is shown");
  await page.evaluate(() => { const pg = window.__playground; pg.showFile("Code/Bouncer.gs"); pg.editor.replace("float up = 4f * Phase", "float up = 2f * Phase"); });
  check(/edited/.test(await text("#file-state")), "an edit shows as unsaved");
  await press("#btn-save", "Save");
  await until(() => /reloaded/.test(document.getElementById("file-state").textContent), "save: the engine reloaded the GPU component", 30000);
  if ((await k.L()).tabbed) check(/reloaded/.test(await text("#bar-state")), "the bar's chip says reloaded");
  await audit("saved", { expectVisible: ["#btn-save", "#game"] });
  await shot("02-saved");
  // the switch, and the output turning over
  await press('#switch [data-base="CpuComponent"]', "the switch: CpuComponent");
  await until(() => window.__playground.game.outputs().kind("Bouncer") === "cpu" && /JavaScript.*CPU/.test(document.getElementById("out-title").textContent), "Bouncer runs on the CPU: JavaScript", 30000);
  await go("output");
  await until(() => /self\.Phase/.test(document.getElementById("out").innerText), "the output pane shows the JavaScript", 10000);
  await audit("output: JavaScript", { expectVisible: ["#out"] });
  await shot("03-output-javascript");
  const p0 = await value("Bouncer", "Phase"); await sleep(700); const p1 = await value("Bouncer", "Phase");
  check(typeof p0 === "number" && p0 !== p1, `the CPU Bouncer runs (Phase ${p0} -> ${p1})`);
  await go("code");
  await press('#switch [data-base="GpuComponent"]', "the switch: GpuComponent");
  await until(() => window.__playground.game.outputs().kind("Bouncer") === "gpu", "and back on the GPU", 30000);
  // new script, new object
  await press("#btn-new-script", "New script");
  await until(() => document.getElementById("dlg-script").open, "the New script dialog opens");
  await press("#script-create", "Create");
  await until(() => window.__playground.S.saved.size === 7 && /reloaded/.test(document.getElementById("file-state").textContent), "the new script is compiled by the real compiler", 30000);
  await go("scene");
  await press("#btn-new-object", "New object");
  await until(() => document.getElementById("dlg-object").open, "the New object dialog opens");
  await press("#object-create", "Create");
  await until(() => document.querySelectorAll("#objects .obj").length === 7, "the new object is in the scene", 20000);
  await sleep(1200);
  await audit("scene with the new object");
  await shot("04-scene");
  // walking: the stick moves the camera, a drag turns it
  if (size.touch) {
    await go("lessons");
    const feet = () => value("FpsCamera", "Feet"), eye = () => value("FpsCamera", "Eye");
    const f0 = await feet(), e0 = await eye();
    const s = await page.$eval("#stick", (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const t = await page.touchscreen.touchStart(s.x, s.y);
    await t.move(s.x, s.y - 20); await t.move(s.x, s.y - 30);
    await sleep(1200);
    await shot("05-walking");
    await t.end();
    await sleep(300);
    const f1 = await feet();
    const walked = Math.hypot(f1[0] - f0[0], f1[1] - f0[1]);
    check(walked > 20, `the stick walks the camera (${walked.toFixed(0)} inches in 1.2 s)`);
    console.log(`  ${k.tag}: the stick walked the camera ${walked.toFixed(0)} inches in 1.2 s`);
    const c = await page.$eval("#canvas", (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width * 0.7, y: r.top + r.height * 0.45 }; });
    const d = await page.touchscreen.touchStart(c.x, c.y);
    for (let i = 1; i <= 6; i++) { await d.move(c.x - i * 15, c.y); await sleep(30); }
    await d.end();
    await sleep(400);
    const e1 = await eye();
    check(Math.abs(e1[1] - e0[1]) > 3, `a drag of 90 px turns the camera (yaw ${e0[1].toFixed(1)} -> ${e1[1].toFixed(1)})`);
    console.log(`  ${k.tag}: a drag of 90 px to the left turned the camera from yaw ${e0[1].toFixed(1)} to ${e1[1].toFixed(1)} degrees`);
    await shot("06-looked");
  }
}

// ------------------------------------------------------------------------------------------------
if (!argv.includes("--skip-mock")) await run("mock", path.join(here, ".."));
if (realRoot) await run("real", realRoot);
console.log(`\n${passed} checks passed, ${problems.length} problem(s)`);
for (const p of problems) console.log("  " + p);
console.log(`screenshots: ${path.relative(process.cwd(), shotsRoot)}/`);
process.exit(problems.length ? 1 : 0);
