// The page's test: headless Chrome (never a window) on port 8104, against the mock engine. It goes through every
// lesson the way a person would (typing the edits, saving with the keyboard, pressing the buttons), checks what the
// page shows after each step, then the project functions (new script, new object, remove, export, import, persistence,
// start over), and saves screenshots of the main states to test/shots/.
//   node test/run.mjs [--root <a built folder>] [--keep-open-ms N]
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "../tools/serve.mjs";
import { lessons } from "../lessons/lessons.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const root = path.resolve(opt("--root", path.join(here, "..")));
const shots = path.join(here, "shots");
fs.mkdirSync(shots, { recursive: true });
for (const f of fs.readdirSync(shots)) if (f.endsWith(".png")) fs.rmSync(path.join(shots, f));

const CHROME = [process.env.SGPU_BROWSER, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find((p) => fs.existsSync(p));
if (!CHROME) { console.error("no Chrome found (set SGPU_BROWSER)"); process.exit(1); }

const server = await serve({ root, port: 8104 });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--window-size=1280,800"], defaultViewport: { width: 1280, height: 800 } });
const page = await browser.newPage();
const problems = [];
let passed = 0;
page.on("pageerror", (e) => problems.push("page error: " + e.message));
page.on("console", (m) => { if (m.type() === "error") problems.push("console error: " + m.text()); });
const check = (ok, what) => { if (ok) passed++; else { problems.push("FAILED: " + what); console.log("  FAILED: " + what); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { await sleep(350); await page.screenshot({ path: path.join(shots, name + ".png") }); };
const until = async (fn, what, ms = 6000, ...args) => { try { await page.waitForFunction(fn, { timeout: ms, polling: 100 }, ...args); passed++; return true; } catch { problems.push("FAILED (timeout): " + what); console.log("  FAILED (timeout): " + what); return false; } };
const text = (sel) => page.$eval(sel, (e) => e.textContent).catch(() => "");
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const chord = async (key) => { await page.keyboard.down(MOD); await page.keyboard.press(key); await page.keyboard.up(MOD); };

// type an edit as a person would: select what differs between find and replace, type the new middle
async function typeEdit({ file, find, replace }) {
  await page.click(`#tabs [data-file="${file}"]`);
  let a = 0; while (a < find.length && a < replace.length && find[a] === replace[a]) a++;
  let b = 0; while (b < find.length - a && b < replace.length - a && find[find.length - 1 - b] === replace[replace.length - 1 - b]) b++;
  const found = await page.evaluate((find, a, b) => {
    const pg = window.__playground, at = pg.editor.text().indexOf(find);
    if (at < 0) return false;
    pg.editor.view.dispatch({ selection: { anchor: at + a, head: at + find.length - b }, scrollIntoView: true });
    pg.editor.focus();
    return true;
  }, find, a, b);
  if (!found) { check(false, `"${find}" is in ${file}`); return; }
  const middle = replace.slice(a, replace.length - b);
  if (middle) await page.keyboard.type(middle, { delay: 4 }); else await page.keyboard.press("Backspace");
  const now = await page.evaluate(() => window.__playground.editor.text());
  check(now.includes(replace), `typing made "${replace.trim().slice(0, 50)}" in ${file}`);
}
const saved = () => until(() => /reloaded|errors/.test(document.getElementById("file-state").textContent), "the engine answered the save");
const stepDone = (i, what) => until((i) => !!document.querySelector(`#dock-lessons .steps li[data-step="${i}"].done`), what, 6000, i);
const lessonTitle = () => text("#dock-lessons h2");
const outTitle = () => text("#out-title");
const outText = () => page.$eval("#out-body", (e) => e.innerText);
const goLesson = async (n) => {
  await page.evaluate((id) => { const pg = window.__playground; pg.openDock(true, "lessons"); pg.lessons.open(id); }, lessons[n].id);
  await until((t) => document.querySelector("#dock-lessons h2").textContent.includes(t), `lesson ${n + 1} is shown`, 3000, lessons[n].title);
};
const spun = () => page.evaluate(async () => (await window.__playground.game.componentsNow()).find((c) => c.type === "Spinner").Spun);

try {
  // ---------------------------------------------------------------- the screens before the game
  console.log("screens: no WebGPU, loading");
  await page.goto(server.url + "/?nowebgpu", { waitUntil: "load" });
  await until(() => !document.getElementById("blocked").hidden, "the no-WebGPU screen shows");
  check((await text("#blocked-title")).includes("WebGPU"), "the no-WebGPU screen says what is missing");
  await shot("01-no-webgpu");
  await page.goto(server.url + "/?mock&mockslow", { waitUntil: "load" });
  await until(() => document.querySelector("#stages li.active") && document.querySelector("#stages li.done"), "the loading screen shows its stages");
  await shot("02-loading");

  await page.goto(server.url + "/?mock", { waitUntil: "load" });
  await page.evaluate(() => localStorage.clear());
  await page.goto(server.url + "/?mock", { waitUntil: "load" });
  await until(() => window.__playground && !document.body.classList.contains("booting"), "the page starts");
  check(await page.evaluate(() => !document.body.classList.contains("code-open") && document.body.classList.contains("dock-open")), "first visit: the game with the lessons beside it");

  // ---------------------------------------------------------------- lesson 1
  console.log("lesson 1: " + lessons[0].title);
  check((await lessonTitle()).includes(lessons[0].title), "lesson 1 is open on a first visit");
  await shot("03-first-visit");
  await page.click("#canvas");
  await stepDone(0, "lesson 1: clicking the game ticks the first step");
  await chord("e");
  await until(() => document.body.classList.contains("code-settled"), "Ctrl/Cmd+E opens the code panel");
  await stepDone(1, "lesson 1: opening the code panel ticks");
  check(await page.evaluate(() => { const g = document.getElementById("game").getBoundingClientRect(), c = document.getElementById("code").getBoundingClientRect(); return g.left >= c.right - 1 && g.width > 300; }), "the game keeps running beside the code panel, not under it");
  const heads = {};
  for (const f of ["Code/Spinner.gs", "Code/Bouncer.gs", "Code/Comet.gs"]) { await page.click(`#tabs [data-file="${f}"]`); await sleep(600); heads[f] = await outTitle(); }
  check(/JavaScript.*CPU/.test(heads["Code/Spinner.gs"]), "Spinner's pane says JavaScript, on the CPU: " + heads["Code/Spinner.gs"]);
  check(/GLSL.*GPU/.test(heads["Code/Bouncer.gs"]) && !/JavaScript/.test(heads["Code/Bouncer.gs"]), "Bouncer's pane says GLSL, on the GPU");
  check(/GLSL.*JavaScript/.test(heads["Code/Comet.gs"]), "Comet's pane says both");
  await stepDone(2, "lesson 1: looking at the three files ticks");
  await page.click("#tab-scene");
  await until(() => document.querySelectorAll("#objects .obj").length === 6 && /\d/.test((document.querySelector('#objects [data-type="Spinner"] dd[data-k="Spun"]') || {}).textContent || ""), "the Scene tab lists the objects with live values");
  await shot("04-code-and-scene");
  await page.click("#tab-lessons");
  await stepDone(3, "lesson 1: the Scene tab ticks");
  await until(() => !!document.querySelector("#dock-lessons .complete"), "lesson 1 is complete");

  // ---------------------------------------------------------------- lesson 2
  console.log("lesson 2: " + lessons[1].title);
  await page.click("#lesson-next");
  await until((t) => document.querySelector("#dock-lessons h2").textContent.includes(t), "Next goes to lesson 2", 3000, lessons[1].title);
  const before = await spun();
  await typeEdit(lessons[1].steps[0].edits[0]);
  check((await text("#file-state")).includes("edited") && (await text('#tabs [aria-selected="true"] .dirty')) !== "", "an edit shows the unsaved marker");
  await shot("05-unsaved-edit");
  await chord("s");
  await saved();
  check((await text("#log")).includes("reloaded"), "the log says reloaded");
  check((await text("#file-state")).includes("reloaded"), "the status says reloaded, state kept");
  check((await spun()) > before, "Spun kept counting across the reload (state kept)");
  await stepDone(0, "lesson 2: the first edit ticks");
  await typeEdit(lessons[1].steps[1].edits[0]);
  await chord("s");
  await until(() => !document.getElementById("problems").hidden, "a compile error shows the banner");
  check(/keeps running the last version/.test(await text("#problems")), "the banner says the game keeps running the old version");
  check(/Code\/Spinner\.gs:12.*expected/.test(await text("#log")), "the error is under the code with file:line: " + (await text("#log")).slice(0, 80));
  check(await page.evaluate(() => !!document.querySelector("#src .cm-lintRange-error") && !!document.querySelector("#src .cm-lint-marker-error")), "the error is marked on its line (underline and gutter)");
  check(await page.evaluate(() => !!document.querySelector('#tabs [aria-selected="true"] .bad')), "the tab of the file with the error is marked");
  check(/last version that compiled/.test(await text("#out-note")), "the generated pane says it is the last version that compiled");
  await stepDone(1, "lesson 2: the deliberate error ticks");
  await shot("06-compile-error");
  await page.click("#log .line.err button");
  check(await page.evaluate(() => { const v = window.__playground.editor.view; return v.state.doc.lineAt(v.state.selection.main.head).number === 12; }), "clicking the error goes to its line");
  await typeEdit(lessons[1].steps[2].edits[0]);
  await chord("s");
  await saved();
  await until(() => document.getElementById("problems").hidden && !document.querySelector("#src .cm-lintRange-error"), "fixing it clears the error");
  await stepDone(2, "lesson 2: the fix ticks");

  // ---------------------------------------------------------------- lesson 3
  console.log("lesson 3: " + lessons[2].title);
  await goLesson(2);
  await until(() => document.querySelector('#tabs [aria-selected="true"]').dataset.file === "Code/Bouncer.gs", "lesson 3 opens Bouncer.gs");
  check(/GLSL.*GPU/.test(await outTitle()), "Bouncer starts on the GPU");
  await shot("07-bouncer-gpu-glsl");
  await page.click('#switch [data-base="CpuComponent"]');
  await until(() => /JavaScript.*CPU/.test(document.getElementById("out-title").textContent), "one click: the pane flips to JavaScript on the CPU");
  check(/natively this is C\+\+/i.test(await outText()), "the pane says that natively this is C++");
  check(/self\.Phase/.test(await outText()), "the JavaScript of Bouncer is shown");
  check((await page.evaluate(() => window.__playground.S.saved.get("Code/Bouncer.gs"))).includes("Bouncer : CpuComponent"), "the switch rewrote the base class in the source and saved it");
  await stepDone(0, "lesson 3: GPU to CPU ticks");
  await shot("08-bouncer-cpu-javascript");
  // back, by hand: editing the word does the same as the button
  await typeEdit({ file: "Code/Bouncer.gs", find: "Bouncer : CpuComponent", replace: "Bouncer : GpuComponent" });
  await chord("s");
  await until(() => /GLSL.*GPU/.test(document.getElementById("out-title").textContent), "typing the word flips it back to GLSL");
  await stepDone(1, "lesson 3: back to the GPU ticks");

  // ---------------------------------------------------------------- lesson 4
  console.log("lesson 4: " + lessons[3].title);
  await goLesson(3);
  await until(() => document.querySelector('#tabs [aria-selected="true"]').dataset.file === "Code/Follower.gs", "lesson 4 opens Follower.gs");
  check(/Spinner_Get_Spun/.test(await outText()), "Follower's GLSL reads the Spinner's field");
  await stepDone(0, "lesson 4: opening Follower ticks");
  await typeEdit(lessons[3].steps[1].edits[0]);
  await chord("s");
  await saved();
  await until(() => /Spinner_Get_Laps/.test(document.getElementById("out-body").innerText), "after the edit the GLSL reads Laps too");
  await stepDone(1, "lesson 4: reading a second CPU field ticks");
  check(await page.$eval('#switch [data-base="CpuComponent"]', (b) => b.getAttribute("aria-disabled") === "true"), "Follower can't be switched to the CPU");
  await page.click('#switch [data-base="CpuComponent"]');
  await until(() => !document.getElementById("switch-hint").hidden && /reads another component/.test(document.getElementById("switch-hint").textContent), "pressing it explains why");
  await shot("09-follower-cant-switch");

  // ---------------------------------------------------------------- lesson 5
  console.log("lesson 5: " + lessons[4].title);
  await goLesson(4);
  await until(() => document.querySelector('#tabs [aria-selected="true"]').dataset.file === "Code/Comet.gs", "lesson 5 opens Comet.gs");
  check(await page.evaluate(() => { const f = document.querySelector("#out-body .fields"); return !!f && /Speed/.test(f.textContent) && f.querySelectorAll(".own.cpu").length === 3 && f.querySelectorAll(".own.scene").length === 2; }), "the pane lists Comet's fields with their owners");
  check(await page.evaluate(() => !!document.querySelector('#out-body .gen.gpu') && !!document.querySelector('#out-body .gen.cpu')), "both sides are shown, labelled");
  check(await page.evaluate(() => { const g = document.querySelector("#out-body .gen.gpu").innerText, c = document.querySelector("#out-body .gen.cpu").innerText; return /Shade/.test(g) && !/OnCpuFixedUpdate/.test(g) && /OnCpuFixedUpdate/.test(c) && !/Shade/.test(c); }), "each side shows its own code only");
  check(await page.evaluate(() => !/#line|#ifdef|#endif|\/\/@item/.test(document.getElementById("out-body").innerText)), "the generated text is tidied (no #line, no guards)");
  check(await page.$eval('#switch [data-base="GpuComponent"]', (b) => b.getAttribute("aria-disabled") === "true"), "Comet can't be switched in one word");
  await shot("10-comet-mixed-both-sides");
  await typeEdit(lessons[4].steps[1].edits[0]);
  await chord("s");
  await saved();
  await until(() => /vec3\(0\.1, 1\.0, 0\.2\)/.test(document.querySelector("#out-body .gen.gpu").innerText), "the GPU side shows the new colour");
  await stepDone(1, "lesson 5: the GPU side edit ticks");
  await typeEdit(lessons[4].steps[2].edits[0]);
  await chord("s");
  await saved();
  await until(() => /1 - abs\(cos\(turn\)\)/.test(document.querySelector("#out-body .gen.cpu").innerText), "the CPU side shows the new formula");
  await stepDone(2, "lesson 5: the CPU side edit ticks");

  // ---------------------------------------------------------------- lesson 6
  console.log("lesson 6: " + lessons[5].title);
  await goLesson(5);
  await page.click("#btn-new-script");
  await until(() => document.getElementById("dlg-script").open, "the New script dialog opens");
  check((await page.$eval("#script-name", (i) => i.value)) === "Wobbler", "the dialog proposes a name");
  await page.$eval("#script-name", (i) => { i.value = "Spinner"; i.dispatchEvent(new Event("input", { bubbles: true })); });
  check(/already has/.test(await text("#script-error")) && await page.$eval("#script-create", (b) => b.disabled), "a name the project has is refused");
  await page.$eval("#script-name", (i) => { i.value = "Wobbler"; i.dispatchEvent(new Event("input", { bubbles: true })); });
  await shot("11-new-script-dialog");
  await page.click("#script-create");
  await until(() => document.querySelector('#tabs [aria-selected="true"]').dataset.file === "Code/Wobbler.gs", "the new script is created and opened");
  await until(() => /Wobbler runs on the GPU/.test(document.getElementById("out-body").innerText), "the new script was compiled: GLSL");
  await stepDone(0, "lesson 6: the new script ticks");
  await page.click("#tab-scene");
  await page.click("#btn-new-object");
  await until(() => document.getElementById("dlg-object").open, "the New object dialog opens");
  check((await page.$eval("#object-component", (s) => s.value)) === "Wobbler", "the dialog proposes the new component");
  await page.click('#shapes input[value="cylinder"]');
  await page.click("#swatches button:nth-child(2)");
  await shot("12-new-object-dialog");
  await page.click("#object-create");
  await until(() => { const o = [...document.querySelectorAll("#objects .obj")].pop(); return o && /Wobbler/.test(o.textContent) && /\d/.test((o.querySelector('dd[data-k="Phase"]') || {}).textContent || ""); }, "the new object is in the scene and its component runs");
  check(await page.evaluate(() => { const s = JSON.parse(window.__playground.game.fs.read("scene.json")); const e = s.entities[s.entities.length - 1]; return e.mesh === "pg-cylinder" && s.meshes.some((m) => m.name === "pg-cylinder" && m.primitive === "cylinder") && e.components[0].type === "Wobbler" && s.materials.some((m) => m.name === e.material); }), "scene.json has the object, its mesh and its material");
  await shot("13-scene-tab-new-object");
  await page.click("#tab-lessons");
  await stepDone(1, "lesson 6: the new object ticks");
  // the last two steps with "Do it for me"
  await page.click('#dock-lessons .steps li[data-step="2"] [data-do]');
  await stepDone(2, "lesson 6: 'Do it for me' makes the edit and it ticks");
  await page.click('#dock-lessons .steps li[data-step="3"] [data-do]');
  await until(() => /Wobbler runs on the CPU/.test(document.getElementById("out-body").innerText), "the new component moved to the CPU");
  await stepDone(3, "lesson 6: to the CPU ticks");

  // ---------------------------------------------------------------- lesson 7
  console.log("lesson 7: " + lessons[6].title);
  await goLesson(6);
  await shot("14-lesson-when-to-use-which");
  await page.click('#tabs [data-file="Code/Spinner.gs"]');
  await page.click('#switch [data-base="GpuComponent"]');
  await until(() => /Generated GLSL/.test(document.getElementById("out-title").textContent), "Spinner on the GPU: GLSL");
  await stepDone(0, "lesson 7: Spinner to the GPU ticks");
  await page.click('#tabs [data-file="Code/Follower.gs"]');
  await stepDone(1, "lesson 7: Follower ticks");
  await page.evaluate(() => [...document.querySelectorAll("#dock-lessons .lesson-nav button")].find((b) => b.textContent === "All lessons").click());
  await until((n) => document.querySelectorAll("#dock-lessons .lesson-list button.done").length === n, "all seven lessons are ticked in the list", 3000, lessons.filter((l) => !l.demo).length);
  await shot("15-all-lessons-done");

  // ---------------------------------------------------------------- the rest of the page
  console.log("the rest: mixed hint, WGSL tab, persistence, export / import, remove, reset, start over, dialogs");
  await page.click('#tabs [data-file="Code/Bouncer.gs"]');
  await page.click('#switch [data-base="MixedComponent"]');
  await until(() => !document.getElementById("switch-hint").hidden && /OnCpuStart/.test(document.getElementById("switch-hint").textContent), "switching to Mixed explains what else it needs");
  await until(() => /Bouncer : MixedComponent/.test(window.__playground.S.saved.get("Code/Bouncer.gs")) && /reloaded/.test(document.getElementById("file-state").textContent), "Bouncer compiles as a MixedComponent");
  await shot("16-mixed-hint");
  await page.click('#out-tabs [data-out="wgsl"]');
  await until(() => /WGSL/.test(document.getElementById("out-title").textContent) && /@compute/.test(document.getElementById("out-body").innerText), "the WGSL tab shows when the bridge offers it");
  await page.click('#out-tabs [data-out="gen"]');
  await page.click('#switch [data-base="GpuComponent"]');
  await sleep(900);

  // persistence: the project and the lessons survive a reload
  await sleep(400);
  await page.reload({ waitUntil: "load" });
  await until(() => window.__playground && !document.body.classList.contains("booting"), "the page starts again");
  check(await page.evaluate(() => { const pg = window.__playground; return pg.S.saved.has("Code/Wobbler.gs") && /Spinner : GpuComponent/.test(pg.game.fs.read("Code/Spinner.gs")) && JSON.parse(pg.game.fs.read("scene.json")).entities.some((e) => (e.components || []).some((c) => c.type === "Wobbler")); }), "after a reload the project is as it was left (localStorage)");
  check(await page.evaluate(() => document.body.classList.contains("code-open")), "and the code panel is open as it was left");
  await until(() => window.__playground.game.components().some((c) => c.type === "Wobbler"), "and the restored project runs");

  // export, then import it back over a changed project
  const exported = await page.evaluate(() => { const pg = window.__playground; return JSON.stringify({ format: "sgpu-playground", version: 1, files: Object.fromEntries([...pg.S.saved]) }); });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-playground-test-"));
  const client = await page.createCDPSession();
  await client.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: tmp });
  await page.click("#btn-project"); await page.click("#mi-export-json");
  await page.click("#btn-project"); await page.click("#mi-export-zip");
  for (let i = 0; i < 40 && fs.readdirSync(tmp).filter((f) => /\.(zip|json)$/.test(f)).length < 2; i++) await sleep(100);
  const got = fs.readdirSync(tmp);
  check(got.includes("sgpu-playground-project.json") && got.includes("sgpu-playground-project.zip"), "export writes a .json and a .zip: " + got.join(", "));
  check(got.includes("sgpu-playground-project.json") && JSON.stringify(Object.entries(JSON.parse(fs.readFileSync(path.join(tmp, "sgpu-playground-project.json"), "utf8")).files).sort()) === JSON.stringify(Object.entries(JSON.parse(exported).files).sort()), "the exported .json holds the project");
  // remove the object and the script
  await page.click("#btn-scene");
  await page.evaluate(() => [...document.querySelectorAll("#objects .obj")].pop().querySelector(".obj-head button.icon").click());
  await until(() => !JSON.parse(window.__playground.game.fs.read("scene.json")).entities.some((e) => (e.components || []).some((c) => c.type === "Wobbler")) && !JSON.parse(window.__playground.game.fs.read("scene.json")).meshes.some((m) => m.name === "pg-cylinder"), "remove takes the object (and its mesh) out of the scene");
  await page.evaluate(() => document.querySelector('#tabs button.close').click());
  await until(() => document.getElementById("dlg-confirm").open, "deleting a script asks first");
  await page.click("#confirm-ok");
  await until(() => !window.__playground.S.saved.has("Code/Wobbler.gs") && window.__playground.game.fs.read("Code/Wobbler.gs") === null, "the script is deleted");
  for (const name of ["sgpu-playground-project.zip", "sgpu-playground-project.json"]) {
    if (!got.includes(name)) continue;
    if (name.endsWith(".json")) await page.evaluate(() => window.__playground.game.fs.write("Code/Spinner.gs", "// changed\n"));
    const input = await page.$("#file-import");
    await input.uploadFile(path.join(tmp, name));
    await until(() => document.getElementById("dlg-confirm").open, `importing the ${name.split(".").pop()} asks first`);
    await page.click("#confirm-ok");
    await until(() => { const pg = window.__playground; return pg.S.saved.has("Code/Wobbler.gs") && /Spinner : GpuComponent/.test(pg.game.fs.read("Code/Spinner.gs")) && JSON.parse(pg.game.fs.read("scene.json")).entities.some((e) => (e.components || []).some((c) => c.type === "Wobbler")); }, `importing the ${name.split(".").pop()} brings the project back`);
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  // reset scene: state starts over
  await sleep(600);
  const t0 = await spun();
  await page.click("#btn-reset");
  await sleep(150);
  check((await spun()) < t0, "Reset scene starts the objects over");

  // start over
  await page.click("#btn-project"); await shot("17-project-menu"); await page.click("#mi-startover");
  await until(() => document.getElementById("dlg-confirm").open, "Start over asks first");
  await page.click("#confirm-ok");
  await until(() => { const pg = window.__playground; return !pg.S.saved.has("Code/Wobbler.gs") && Object.entries(pg.S.original).every(([p, t]) => pg.game.fs.read(p) === t) && pg.game.sources().length === Object.keys(pg.S.original).length - 1; }, "Start over restores the original project");
  await until(() => window.__playground.game.outputs().kind("Spinner") === "cpu" && window.__playground.game.outputs().kind("Bouncer") === "gpu", "and the engine runs the original again");
  check(await page.evaluate(() => document.querySelectorAll("#dock-lessons .lesson-list button.done").length === 0 || !document.querySelector("#dock-lessons .steps li.done")), "and the lessons' ticks are gone");

  // keyboard: everything in the bar is reachable, the hotkey closes the panel and gives the game the focus
  await page.evaluate(() => window.__playground.editor.focus());
  await chord("e");
  await until(() => !document.body.classList.contains("code-open") && document.activeElement.id === "canvas", "Ctrl/Cmd+E closes the panel and the game has the focus");
  await page.keyboard.press("F2");
  await until(() => document.body.classList.contains("code-open") && !!document.activeElement.closest("#src"), "F2 opens it with the cursor in the code");
  check(await page.evaluate(() => [...document.querySelectorAll("#bar button, #tools-row button, #tabs-row button, #dock-head button")].every((b) => b.tabIndex >= 0 || b.getAttribute("role") === "tab")), "the buttons are keyboard reachable");

  await page.click("#btn-ref");
  await until(() => document.getElementById("dlg-text").open, "the Reference opens");
  await shot("18-reference");
  await page.keyboard.press("Escape");
  await page.click("#btn-about");
  await until(() => document.getElementById("dlg-text").open && /WebAssembly/.test(document.getElementById("dlg-text-body").textContent) && /JavaScript/.test(document.getElementById("dlg-text-body").textContent), "About says what this is and what differs on the web");
  await shot("19-about");
  await page.keyboard.press("Escape");

  // ---------------------------------------------------------------- the same states on a bigger screen, and a small one
  console.log("screenshots at 1728x1117 and 844x390");
  await page.setViewport({ width: 1728, height: 1117 });
  await page.evaluate(() => { const pg = window.__playground; pg.openCode(true); pg.openDock(true, "lessons"); pg.lessons.open("mixed"); });
  await sleep(700);
  await shot("20-1728-comet-mixed");
  await page.evaluate(() => { const pg = window.__playground; pg.lessons.open("one-word"); });
  await page.click('#switch [data-base="CpuComponent"]');
  await until(() => /JavaScript/.test(document.getElementById("out-title").textContent), "1728: the flip works");
  await page.click("#tab-scene");
  await shot("21-1728-bouncer-cpu-scene");
  await page.evaluate(() => window.__playground.openCode(false));
  await sleep(500);
  await shot("22-1728-game-and-scene");
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), "1728x1117: nothing overflows the window");
  await page.setViewport({ width: 844, height: 390 });
  await page.evaluate(() => { const pg = window.__playground; pg.openDock(false); pg.openCode(true); });
  await sleep(600);
  await shot("23-wide-phone-code");
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "844x390: nothing overflows sideways");
  await page.setViewport({ width: 1280, height: 800 });
  await page.evaluate(() => { const pg = window.__playground; pg.openCode(true); pg.openDock(true, "lessons"); });
  await sleep(500);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), "1280x800: nothing overflows the window");
  // text that is cut off or laid over other text
  const clipped = await page.evaluate(() => [...document.querySelectorAll("#bar button, #tools-row button, #switch button, #tabs [role=tab], #dock-head [role=tab], #out-head")].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map((e) => e.id || e.textContent.trim().slice(0, 20)));
  check(!clipped.length, "no clipped labels at 1280x800: " + clipped.join(", "));

  // ---------------------------------------------------------------- the second demo: the Prime finder (mock numbers)
  console.log("the Prime finder demo");
  await page.click("#btn-project"); await page.click("#mi-demo");
  await until(() => window.__playground && window.__playground.demo === "primes" && !document.body.classList.contains("booting"), "the Project menu opens the Prime finder demo", 15000);
  check(/demo=primes/.test(page.url()) && /mock/.test(page.url()), "it has its own address: " + page.url());
  check(await page.evaluate(() => window.__playground.game.sources().join() === "Code/PrimeFinder.gs" && JSON.parse(window.__playground.game.fs.read("scene.json")).entities.length === 4097), "its project replaced the first one: one script, 4096 finders");
  await until(() => /load \d+ %/.test(document.querySelector("#dock-usage .ramp-text").textContent) && /\d/.test(document.querySelector('#dock-usage [data-v="tests"]').textContent), "the usage readout shows the ramp and numbers tested per second", 12000);
  check((await text("#usage-where .k")) === "GPU", "the readout says it runs on the GPU");
  await page.evaluate(() => window.__playground.openCode(true));
  await sleep(2500);
  await shot("24-primes-gpu");
  const loadBefore = await page.evaluate(() => window.__playground.usage.samples.at(-1).load);
  await page.click('#switch [data-base="CpuComponent"]');
  await until(() => document.querySelector("#usage-where .k").textContent === "CPU", "one click: the finders run on the CPU", 8000);
  await until((b) => { const s = window.__playground.usage.samples.at(-1); return s.kind === "cpu" && s.load < b; }, "and the ramp started again", 8000, loadBefore);
  check(/JavaScript.*CPU/.test(await outTitle()), "the pane shows the JavaScript");
  await sleep(2500);
  await shot("25-primes-cpu");
  await page.click("#tab-lessons");
  check((await lessonTitle()).includes("Prime finder"), "the demo has its own lesson");
  await page.evaluate(() => [...document.querySelectorAll("#dock-lessons .lesson-nav button")].find((b) => b.textContent === "All lessons").click());
  check(await page.evaluate(() => !!document.querySelector('#dock-lessons .lesson-list button.other[data-demo="main"]')), "the lessons list leads back to the first demo");
  await page.click("#tab-usage"); await page.click("#usage-reset");
  await until(() => window.__playground.usage.marks.some((m) => /restarted/.test(m.text)), "Restart the ramp works");
  await page.goto(server.url + "/?mock", { waitUntil: "load" });
  await until(() => window.__playground && !document.body.classList.contains("booting") && window.__playground.game.sources().length === 5, "the first demo is untouched by the second (separate storage)");
  await page.evaluate(() => { window.__playground.openDock(true, "lessons"); [...document.querySelectorAll("#dock-lessons .lesson-nav button")].find((b) => b.textContent === "All lessons")?.click(); });
  check(await page.evaluate(() => !!document.querySelector('#dock-lessons .lesson-list button.other[data-demo="primes"]')), "the first demo's lessons list has the Prime finder entry");
} catch (e) {
  problems.push("the test stopped: " + (e && e.stack || e));
  await page.screenshot({ path: path.join(shots, "_stopped.png") }).catch(() => {});
}

await browser.close();
server.close();
console.log(`\n${passed} checks passed, ${problems.length} problem(s)`);
for (const p of problems) console.log("  " + p);
console.log(`screenshots: ${path.relative(process.cwd(), shots) || "."}/`);
process.exit(problems.length ? 1 : 0);
