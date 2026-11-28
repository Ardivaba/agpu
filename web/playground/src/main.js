// The A&GPU playground page. The game runs in the canvas; a code panel slides over part of it, as the native player's
// in-game editor does (mac/player/editor.m): the source on the left, what the engine made of it beside it, the
// engine's messages under both. Saving writes the file into the engine's file system and the engine hot-reloads it.
import { startEngine, NoWebGPU, NotBuilt, demoOf, engineBase, engineBuild } from "./engine.js";
import { createFrontier } from "./frontier.js";   // [frontier]
import { createSourceEditor, createViewer } from "./editor.js";
import { analyseSwitch, KIND_OF_BASE } from "./switch.js";
import { typesOf, glslBody, tidySide, fieldsOfGlsl, parseDiagnostics } from "./tidy.js";
import { SHAPES, addObject, removeObject, dropComponentType, entitiesOf, parseScene, formatScene, rgbToHex } from "./scene-edit.js";
import { zipFiles, unzipFiles } from "./zip.js";
import { createLessons, modKeys } from "./lessons-ui.js";
import { templates, fillTemplate } from "../lessons/templates.js";
import { ABOUT, REFERENCE } from "./reference.js";
import { createUsage } from "./usage.js";
import { createDemolition } from "./demolition.js";   // [demolition]
import { createDemolitionSimple } from "./demolition-simple.js";   // [demolition]
import demos from "./demos.json" with { type: "json" };
import { L, initLayout, applyLayout, onLayout, foldGame, refreshChip } from "./layout.js";   // [responsive]
import { createTouch } from "./touch.js";                                                     // [responsive]
import { createEditRow } from "./edit-row.js";                                                // [responsive]

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "html") e.innerHTML = v; else if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v); }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
const q = new URLSearchParams(location.search);
const MOCK = q.has("mock");
// which demo: the exported project (four objects), or one the page swaps into the running engine (?demo=primes)
// [demolition] ?demo=demolition is an export of its own (src/engine.js starts the engine from it); the mock has none
// [frontier] a built site that has the Frontier export opens with it (no ?demo); ?demo=main is then the first demo
const DEMO = demoOf();
const HAS = { frontier: !MOCK && !!(window.SGPU_PLAYGROUND || {}).frontier, demolition: !MOCK && !!(window.SGPU_PLAYGROUND || {}).demolition };
const STORE = "sgpu-playground:v1" + (DEMO === "main" ? "" : ":" + DEMO) + (MOCK ? ":mock" : "");
const demoUrl = (demo) => { const u = new URL(location.href); u.searchParams.delete("view"); if (demo === (HAS.frontier ? "frontier" : "main")) u.searchParams.delete("demo"); else u.searchParams.set("demo", demo); return u.href.replace(/=(&|$)/g, "$1"); };
const SCENE = "scene.json";
const isScript = (p) => /^Code\/[\w./-]+\.gs$/.test(p) && !p.includes("..");
const fileName = (p) => p.slice(p.lastIndexOf("/") + 1);

let game = null, editor = null, lessonsUi = null, usage = null, frontier = null;
const S = {
  original: {},              // path -> text: the project as the engine started with it
  saved: new Map(),          // path -> text: what is in the engine's file system now (scripts and the scene)
  file: null,                // the shown script
  diag: [],                  // the compile errors of the last save
  log: [],                   // { text, kind: "ok" | "err" }
  awaiting: 0,               // a save is waiting for the engine's answer since (ms)
  errored: false,            // the engine reported errors since the last save
  outKey: "", outTab: "gen", viewers: [],
  sceneKey: "", hintFor: "",
};

// ------------------------------------------------------------------ persistence
const stored = (() => { try { const s = JSON.parse(localStorage.getItem(STORE) || "null"); return s && s.v === 1 ? s : {}; } catch { return {}; } })();
let persistTimer = 0;
function persist() {
  clearTimeout(persistTimer);
  if (S.pendingProject) return;   // [responsive] the saved project is not loaded yet (it waits for the compiler): don't write over it
  persistTimer = setTimeout(() => {
    const files = Object.fromEntries(S.saved);
    const same = Object.keys(files).length === Object.keys(S.original).length && Object.entries(files).every(([p, t]) => S.original[p] === t);
    try {
      localStorage.setItem(STORE, JSON.stringify({ v: 1, base: S.base || stored.base || null, files: same ? null : files, open: S.file, lessons: lessonsState,
        ui: { code: document.body.classList.contains("code-open"), dock: document.body.classList.contains("dock-open"), tab: dockTab } }));
    } catch { /* storage full or blocked: the project still lives in this tab */ }
  }, 150);
}
let lessonsState = stored.lessons || {};

// ------------------------------------------------------------------ small UI helpers
let toastTimer = 0;
function toast(text, ms = 3200) { const t = $("toast"); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms); }
function confirmBox(title, text, ok) {
  return new Promise((resolve) => {
    const d = $("dlg-confirm");
    $("confirm-title").textContent = title; $("confirm-text").textContent = text; $("confirm-ok").textContent = ok;
    d.returnValue = "";
    d.onclose = () => resolve(d.returnValue === "ok");
    d.querySelector("form").onsubmit = () => { d.returnValue = "ok"; };
    d.showModal();
  });
}
function showText(html, label) { const d = $("dlg-text"); d.setAttribute("aria-label", label); $("dlg-text-body").innerHTML = html; modKeys(d); d.showModal(); $("dlg-text-body").scrollTop = 0; $("dlg-text-body").focus(); }
for (const b of document.querySelectorAll("dialog [data-close]")) b.addEventListener("click", () => b.closest("dialog").close("cancel"));
function download(name, data, type) {
  const a = el("a", { href: URL.createObjectURL(new Blob([data], { type })), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function blocked(title, html, error) {
  document.body.classList.remove("booting"); $("blocked-title").textContent = title; $("blocked-text").innerHTML = html; $("blocked").hidden = false;
  $("blocked-text").append(reportBox(error || title));
}
// ---- what to send when it doesn't work: the browser, the GPU as WebGPU describes it, the first errors. People on
// phones can't open a console: this is what they can copy into a message.
const problems = [];
const noteProblem = (t) => { t = String(t).slice(0, 400); if (problems.length < 12 && !problems.includes(t)) problems.push(t); };
window.addEventListener("error", (e) => noteProblem(e.message + (e.filename ? ` (${e.filename.split("/").pop()}:${e.lineno})` : "")));
window.addEventListener("unhandledrejection", (e) => noteProblem("unhandled: " + (e.reason && e.reason.message || e.reason)));
{ const ce = console.error; console.error = (...a) => { try { noteProblem(a.map((x) => (x && x.message) || x).join(" ")); } catch { } ce.apply(console, a); }; }
async function deviceReport(error) {
  const c = window.SGPU_PLAYGROUND || {};
  const lines = [`A&GPU playground, demo ${DEMO}, version ${c.version || "(sources)"}`, `address: ${location.href}`, `browser: ${navigator.userAgent}`,
    `screen: ${screen.width}x${screen.height} at ${window.devicePixelRatio}x, window ${innerWidth}x${innerHeight}, touch points ${navigator.maxTouchPoints || 0}`,
    `cores ${navigator.hardwareConcurrency || "?"}, memory ${navigator.deviceMemory ? navigator.deviceMemory + " GB" : "not told"}, JSPI ${typeof WebAssembly.Suspending === "function" ? "yes" : "no (the Asyncify runtime is used)"}`];
  if (!navigator.gpu) lines.push("WebGPU: navigator.gpu is missing" + (window.isSecureContext ? "" : " (the page is not a secure context)"));
  else {
    try {
      const a = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!a) lines.push("WebGPU: there, but requestAdapter() gave no adapter");
      else {
        const i = a.info || {}, l = a.limits;
        lines.push(`WebGPU adapter: ${[i.vendor, i.architecture, i.device, i.description].filter(Boolean).join(" / ") || "(not told)"}`,
          `features: ${[...a.features].sort().join(" ") || "none"}`,
          `limits: storage buffers/stage ${l.maxStorageBuffersPerShaderStage}, storage textures/stage ${l.maxStorageTexturesPerShaderStage}, sampled textures/stage ${l.maxSampledTexturesPerShaderStage}, samplers/stage ${l.maxSamplersPerShaderStage}, buffer ${Math.round(l.maxBufferSize / 1048576)} MB, storage binding ${Math.round(l.maxStorageBufferBindingSize / 1048576)} MB, texture ${l.maxTextureDimension2D}, layers ${l.maxTextureArrayLayers}, bind groups ${l.maxBindGroups}, colour attachments ${l.maxColorAttachments}, workgroup ${l.maxComputeInvocationsPerWorkgroup}`);
      }
    } catch (e) { lines.push("WebGPU: requestAdapter() failed: " + (e && e.message || e)); }
  }
  if (game) { try { const st = game.stats(); lines.push(`engine: frame ${st.frame}, ${Math.round(st.fps || 0)} fps, GPU ${st.gpuMs == null ? "?" : st.gpuMs.toFixed(1)} ms a frame`); } catch { } }
  if (error) lines.push("what happened: " + error);
  for (const p of problems) if (p !== error) lines.push("error: " + p);
  return lines.join("\n");
}
function reportBox(error) {
  const pre = el("pre", { class: "report-text", tabindex: "0" }, "Collecting…");
  const copy = el("button", { class: "small", type: "button", onclick: async () => {
    try { await navigator.clipboard.writeText(pre.textContent); copy.textContent = "Copied"; }
    catch { const r = document.createRange(); r.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); copy.textContent = "Selected: copy it from here"; }
  } }, "Copy");
  const box = el("details", { class: "report" }, el("summary", {}, "Details to send if you report this"), pre, copy);
  deviceReport(error).then((t) => { pre.textContent = t; }, (e) => { pre.textContent = String(e); });
  return box;
}
const mockLink = () => { const u = new URL(location.href); u.search = "?mock"; return u.href; };

// ------------------------------------------------------------------ loading
const stageOrder = ["compiler", "engine", "download", "shaders"];
function loadingStatus(text, progress, stage) {
  const at = stage === "start" ? stageOrder.length : Math.max(0, stageOrder.indexOf(stage || "engine"));
  document.querySelectorAll("#stages li").forEach((li, i) => { li.classList.toggle("done", i < at); li.classList.toggle("active", i === at); });
  paintCompilerStage();
  $("loading-text").textContent = text || "";
  // the compiler's download is the first quarter; the player's own progress (0..1 over its whole start) the rest
  const p = stage === "compiler" ? 0.25 * Math.min(1, progress || 0) : 0.25 + 0.75 * Math.min(1, progress || 0);
  $("progress").style.width = Math.round(Math.min(1, p) * 100) + "%";
}

// [responsive] the compiler downloads beside the engine: its row of the loading screen says how far it really is
let bootCompiler = null;
function paintCompilerStage() {
  const c = bootCompiler, li = document.querySelector('#stages li[data-stage="compiler"]');
  if (!c || !li) return;
  li.classList.toggle("done", c.state === "ready"); li.classList.toggle("active", c.state === "loading"); li.classList.toggle("failed", c.state === "failed");
  li.querySelector("span").textContent = c.state === "idle" ? "the GPU# compiler loads later, when the code is opened" : c.state === "ready" ? "the GPU# compiler (.NET in WebAssembly)" : c.state === "failed" ? "didn't load: the game starts without it, the code panel has a retry"
    : `the GPU# compiler${c.total ? `: file ${c.loaded} of ${c.total}` : ""}, about 4 MB (it keeps loading beside the game)`;
}

// ------------------------------------------------------------------ the engine's messages
function onLog(isError, text) {
  if (frontier) frontier.onLog(text);   // [frontier] "scene N '...' loaded"
  // what a save leads to: the reload, and errors at file:line (the native editor shows the same two things)
  const reload = /\breloaded\b|CPU components ready/.test(text);
  if (!isError && !reload) return;
  // the CPU side didn't load and it is not the code's fault (no file:line): this build can't run CPU components
  if (isError && /CPU components (need the page's tools|didn't build)/.test(text) && !parseDiagnostics(text).length) {
    S.cpuDown = text.split("\n").filter((l) => l.trim()).pop().replace(/^error:\s*/, "");
    S.awaiting = 0;
    if (editor) { showCpuDown(); renderState(); refreshOutput(true); }
    return;
  }
  if (reload && /CPU components ready/.test(text)) { S.cpuDown = ""; if (editor) showCpuDown(); }
  for (const part of text.split("\n")) if (part.trim()) S.log.push({ text: (isError ? "" : "✓ ") + part.replace(/^(module )?components: /, ""), kind: isError ? "err" : "ok" });
  while (S.log.length > 40) S.log.shift();
  if (isError) {
    S.errored = true; S.awaiting = 0;
    for (const d of parseDiagnostics(text)) if (!S.diag.some((x) => x.file === d.file && x.line === d.line && x.message === d.message)) S.diag.push(d);
    if (lessonsUi) for (const d of S.diag) lessonsUi.flags.add("error:" + d.file);
  } else {
    S.awaiting = 0; S.reloads = (S.reloads || 0) + 1;
    // the Prime finder: where it runs changed, so the ramp starts again (state is kept across a reload otherwise)
    if (usage && performance.now() < (S.rampRestart || 0)) { if (S.rampRestart === Infinity) S.rampRestart = performance.now() + 2500; usage.restart(game.outputs().kind("PrimeFinder") === "cpu" ? "now on the CPU" : "now on the GPU"); }
    if (!S.errored && lessonsUi) for (const f of [...lessonsUi.flags]) if (f.startsWith("error:")) lessonsUi.flags.add("fixed:" + f.slice(6));
  }
  if (!editor) return;   // still starting: the first compile's messages are shown once the page is up
  renderLog(); renderTabs(); renderState(); showDiagnostics(); refreshOutput(true);
}
// said plainly, once, where it is seen: CPU components stand still in a build whose CPU side isn't there
function showCpuDown() {
  const box = $("game-error");
  if (!S.cpuDown) { if (box.dataset.cpu) { box.hidden = true; delete box.dataset.cpu; } return; }
  box.dataset.cpu = "1";
  box.textContent = "CPU components don't run in this build yet: CpuComponent classes and the CPU side of MixedComponent ones stand still. GPU components, editing and hot reload work.";
  box.hidden = false;
}
function renderLog() {
  const log = $("log");
  log.replaceChildren(...(S.log.length ? S.log : [{ text: "The engine's messages appear here: the reload after a save, and compile errors.", kind: "" }]).map((l) => {
    const m = /^((?:[\w.-]+\/)*[\w.-]+\.(?:gs|glsl)):(\d+)(?::(\d+))?/.exec(l.text);
    const line = el("div", { class: "line " + l.kind });
    if (m && S.saved.has(m[1])) line.append(el("button", { title: "Go to this line", onclick: () => { showFile(m[1]); editor.goto(+m[2], +(m[3] || 0)); } }, m[0]), l.text.slice(m[0].length));
    else line.textContent = l.text;
    return line;
  }));
  log.scrollTop = log.scrollHeight;
  const errors = S.diag.filter((d) => d.severity === "error");
  $("problems").hidden = !errors.length;
  if (errors.length) $("problems").textContent = `${errors.length === 1 ? "A compile error" : errors.length + " compile errors"}: the game keeps running the last version that compiled. Fix ${errors.length === 1 ? "it" : "them"} and save again.`;
}
const showDiagnostics = () => { if (editor && S.file) editor.diagnostics(S.diag.filter((d) => d.file === S.file)); };

// ------------------------------------------------------------------ files
const isDirty = (path) => { const t = editor.text(path); return t !== null && t !== S.saved.get(path); };
const scripts = () => [...S.saved.keys()].filter(isScript).sort((a, b) => fileName(a).localeCompare(fileName(b), undefined, { sensitivity: "base" }));
const projectTypes = () => scripts().flatMap((p) => typesOf(S.saved.get(p)).filter((t) => t.base in KIND_OF_BASE).map((t) => ({ ...t, file: p })));
function kindOf(path, outputs = game.outputs()) {
  const t = typesOf(S.saved.get(path) || "")[0];
  return t ? outputs.kind(t.name) || KIND_OF_BASE[t.base] || "" : "";
}

function renderTabs() {
  const outputs = game.outputs();
  $("tabs").replaceChildren(...scripts().flatMap((p) => {
    const bad = S.diag.some((d) => d.file === p && d.severity === "error");
    const tab = el("button", { role: "tab", "aria-selected": String(p === S.file), "data-file": p, title: p, tabindex: p === S.file ? "0" : "-1", onclick: () => { showFile(p); focusEditor(); } },
      el("span", { class: "kdot " + kindOf(p, outputs) }), el("span", { class: bad ? "bad" : "" }, fileName(p)), el("span", { class: "dirty", "aria-label": isDirty(p) ? "unsaved changes" : null }, isDirty(p) ? "●" : ""));
    if (p in S.original) return [tab];
    return [tab, el("button", { class: "icon close", "aria-label": `Delete ${fileName(p)}`, title: `Delete ${fileName(p)}`, onclick: () => deleteScript(p) }, "×")];
  }));
  const sel = $("tabs").querySelector('[aria-selected="true"]');
  if (sel && S.tabShown !== S.file) { S.tabShown = S.file; sel.scrollIntoView({ block: "nearest", inline: "nearest" }); }
}
$("tabs").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
  const tabs = [...$("tabs").querySelectorAll('[role="tab"]')], i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
  showFile(next.dataset.file); $("tabs").querySelector('[aria-selected="true"]').focus(); e.preventDefault();
});

function renderState() {
  const st = $("file-state");
  const dirty = S.file && isDirty(S.file), errors = S.diag.some((d) => d.severity === "error");
  st.className = dirty ? "dirty" : S.awaiting ? "" : errors ? "bad" : S.log.some((l) => l.kind === "ok") ? "ok" : "";
  st.textContent = !S.file ? "no scripts in this project" : dirty ? "● edited · save to reload" : S.awaiting ? "saved · reloading..." : errors ? "errors: the old version is running" : S.log.some((l) => l.kind === "ok") ? "✓ reloaded, state kept" : "saved";
  $("btn-save").disabled = !dirty || compilerDown();   // [responsive] no compiler (yet): nothing can be saved
}

function showFile(path, { reset = false } = {}) {
  if (!S.saved.has(path)) return;
  S.file = path;
  editor.open(path, S.saved.get(path), { reset });
  S.outTab = "gen";
  renderTabs(); renderState(); renderSwitch(); showDiagnostics(); refreshOutput(true); persist();
}

function save() {
  if (!S.file) return;
  if (compilerDown()) { toast(compilerWhy()); return; }   // [responsive]
  const text = editor.text();
  if (text === S.saved.get(S.file)) { renderState(); return; }
  if (usage && (typesOf(text)[0] || {}).base !== (typesOf(S.saved.get(S.file))[0] || {}).base) S.rampRestart = Infinity;
  game.fs.write(S.file, text);
  S.saved.set(S.file, text);
  S.log = []; S.diag = []; S.errored = false; S.awaiting = performance.now();
  renderLog(); renderTabs(); renderState(); showDiagnostics(); renderSwitch(); refreshOutput(true); persist();
}

function writeScene(text) {
  S.saved.set(SCENE, text);
  game.fs.write(SCENE, text);
  game.setScene(text).catch((e) => toast("The scene didn't load: " + e.message, 6000));
  renderObjects(true); persist();
}

// replace the whole project (import, start over, a lesson's start): files = { path: text }
// The scripts first; the scene once the engine has reloaded them (a scene can't use a type that isn't compiled yet).
async function applyProject(files) {
  let changed = false;
  const before = S.reloads || 0;
  for (const p of scripts()) if (!(p in files)) { game.fs.remove(p); S.saved.delete(p); changed = true; }
  for (const [p, text] of Object.entries(files)) {
    if (!isScript(p)) continue;
    if (game.fs.read(p) !== text) { game.fs.write(p, text); changed = true; }
    S.saved.set(p, text);
  }
  S.log = []; S.diag = []; S.errored = false; S.awaiting = 0;
  editor.forget();
  if (changed) for (const t0 = performance.now(); (S.reloads || 0) === before && !S.errored && performance.now() - t0 < 20000;) await new Promise((r) => setTimeout(r, 100));
  if (typeof files[SCENE] === "string" && parseScene(files[SCENE])) { if (files[SCENE] !== S.saved.get(SCENE)) writeScene(files[SCENE]); else game.reset().catch(() => {}); }
  const open = S.saved.has(S.file) ? S.file : scripts()[0];
  S.file = null;
  if (open) showFile(open, { reset: true });
  renderLog(); renderObjects(true); persist();
}

async function deleteScript(path) {
  const types = typesOf(S.saved.get(path) || "").map((t) => t.name);
  if (!(await confirmBox(`Delete ${fileName(path)}?`, "The script is removed from the project, and so is the component from the objects that carry it.", "Delete"))) return;
  let scene = S.saved.get(SCENE);
  for (const t of types) scene = dropComponentType(scene, t);
  if (scene !== S.saved.get(SCENE)) writeScene(scene);
  game.fs.remove(path); S.saved.delete(path); editor.close(path);
  S.diag = S.diag.filter((d) => d.file !== path);
  if (S.file === path) { S.file = null; const next = scripts()[0]; if (next) showFile(next); }
  renderTabs(); persist();
}

// ------------------------------------------------------------------ the base class switch
function renderSwitch() {
  const box = $("switch"), hint = $("switch-hint");
  const a = S.file ? analyseSwitch(editor.text(), projectTypes().map((t) => t.name)) : null;
  if (!a) { box.replaceChildren(); hint.hidden = true; return; }
  const setHint = (text, key) => { S.hintFor = key; hint.replaceChildren(text, el("button", { class: "small", onclick: () => { hint.hidden = true; S.hintFor = ""; } }, "OK")); hint.hidden = false; };
  box.replaceChildren(el("span", { class: "label", id: "switch-label" }, el("span", { class: "who" }, a.name + " "), "runs as"), ...a.options.map((o) => el("button", {
    "aria-pressed": String(!!o.current), "aria-disabled": String(!o.enabled), "data-base": o.base,
    title: o.current ? `${a.name} is a ${o.base}` : o.enabled ? `Change the base class to ${o.base} and save` : o.reason,
    onclick: () => {
      if (o.current) return;
      if (compilerDown()) { toast(compilerWhy()); return; }   // [responsive]
      if (!o.enabled) { setHint(o.reason, S.file + ":" + o.base); return; }
      const now = analyseSwitch(editor.text(), []);
      editor.replaceRange(now.at, now.at + now.base.length, o.base);
      save();
      if (o.base === "MixedComponent") setHint(a.mixedHint, S.file + ":mixed"); else { hint.hidden = true; S.hintFor = ""; }
    },
  }, o.base.replace(/Component$/, ""), el("span", { class: "suffix" }, "Component"))));   // [responsive] phones show the first word
  if (a.hint && !S.hintFor.startsWith(S.file + ":")) setHint(a.hint, S.file + ":state");
  else if (!S.hintFor.startsWith(S.file + ":")) { hint.hidden = true; S.hintFor = ""; }
}

// ------------------------------------------------------------------ what the engine made of the shown file
const SIDE_TEXT = {
  gpu: (type) => ["runs on the GPU: generated GLSL", `Generated from the C# class and compiled to SPIR-V, one program per lifecycle function. Every instance of ${type} is one GPU thread.`],
  cpu: (type) => ["runs on the CPU: generated JavaScript", `Called once per instance of ${type} on the game thread. Natively this is C++, compiled into the game's library: here, in the browser, it is JavaScript. Its fields sit in the record the GPU reads too.`],
  mixedGpu: () => ["GPU side: generated GLSL", "Compiled to SPIR-V. It reads the [Cpu] fields the CPU side wrote this tick."],
  mixedCpu: () => ["CPU side: generated JavaScript", "Natively this is C++. The fields are the same record the GPU has: the [Cpu] ones are uploaded each tick, the rest are read back a few frames late."],
};
// [responsive] The WGSL starts with the page's own notes for binding it (lines of "//@ ...": stage, heap, one per buffer;
// 36 of them for Bouncer since the runtime of 27 Nov). They are not what the person came to read and they pushed the
// program itself out of the first screen: they are folded into one line that says so.
function wgslShown(code) {
  const lines = code.trim().split("\n");
  let n = 0; while (n < lines.length && /^\/\/@/.test(lines[n])) n++;
  return n > 3 ? [`// (${n} lines of binding notes for this page's WebGPU layer, "//@ ...", are left out here)`, ...lines.slice(n)].join("\n") : lines.join("\n");
}
function refreshOutput(force = false) {
  if (!game || !S.file) return;
  const o = game.outputs();
  const savedText = S.saved.get(S.file) || "";
  const dirty = isDirty(S.file), errors = S.diag.some((d) => d.severity === "error");
  const key = [S.file, o.key, savedText.length, S.outTab, dirty, errors, S.awaiting ? 1 : 0].join("|");
  if (!force && key === S.outKey) return;
  // the same text again (a poll while nothing changed): keep the views, and with them the scroll position
  const types = typesOf(savedText).map((t) => ({ ...t, glsl: o.glsl(t.name) })).filter((t) => t.glsl);
  const sections = [];
  let anyCpu = false, anyGpu = false;
  for (const t of types) {
    const kind = o.kind(t.name);
    if (S.outTab === "wgsl") {
      if (kind !== "cpu") for (const w of game.wgsl(t.name)) sections.push({ side: "wgsl", type: t.name, title: `${w.name}: WGSL`, text: "What WebGPU compiles for this program: made from the SPIR-V of the GLSL by naga, in this page.", lang: "wgsl", code: wgslShown(w.code) });
      continue;
    }
    if (kind === "mixed") {
      anyCpu = anyGpu = true;
      sections.push({ fields: fieldsOfGlsl(t.glsl), type: t.name });
      const g = SIDE_TEXT.mixedGpu(), c = SIDE_TEXT.mixedCpu(), part = o.cpu(t.name);
      sections.push({ side: "gpu", type: t.name, title: `${t.name}, ${g[0]}`, text: g[1], lang: "glsl", code: glslBody(t.glsl, 2) });
      sections.push({ side: "cpu", type: t.name, title: `${t.name}, ${c[0]}`, text: c[1], lang: "javascript", code: part ? tidySide(part, 1) : null, pending: S.cpuDown ? "The CPU side doesn't run in this build yet, so there is no JavaScript to show." : "The CPU side is being compiled..." });
    } else if (kind === "cpu") {
      anyCpu = true;
      const c = SIDE_TEXT.cpu(t.name), part = o.cpu(t.name);
      sections.push({ side: "cpu", type: t.name, title: `${t.name} ${c[0]}`, text: c[1], lang: "javascript", code: part ? tidySide(part, 0) : null, pending: S.cpuDown ? "CPU components don't run in this build yet, so there is no JavaScript to show. The class compiles; switch it to GpuComponent to see it move." : "Its JavaScript is being compiled..." });
    } else {
      anyGpu = true;
      const g = SIDE_TEXT.gpu(t.name);
      sections.push({ side: "gpu", type: t.name, title: `${t.name} ${g[0]}`, text: g[1], lang: "glsl", code: glslBody(t.glsl, 0) });
    }
  }
  const sig = key + "\n" + sections.map((s) => s.code || (s.fields ? JSON.stringify(s.fields) : "")).join("\n");
  S.outKey = key;
  if (sig === S.outSig) return;
  S.outSig = sig;

  const kinds = types.map((t) => o.kind(t.name));
  const hasGpu = kinds.some((k) => k && k !== "cpu");
  $("out-title").textContent = S.outTab === "wgsl" ? "WGSL · what WebGPU compiles"
    : anyCpu && anyGpu ? "Generated GLSL + JavaScript" : anyCpu ? "Generated JavaScript · runs on the CPU" : anyGpu ? "Generated GLSL · runs on the GPU" : "Generated code";
  const tabs = game.hasWgsl && hasGpu ? [["gen", anyCpu && anyGpu ? "GLSL+JS" : "GLSL"], ["wgsl", "WGSL"]] : [];
  if (!tabs.length && S.outTab === "wgsl") { S.outTab = "gen"; S.outKey = ""; S.outSig = ""; return refreshOutput(true); }
  $("out-tabs").replaceChildren(...tabs.map(([id, label]) => el("button", { role: "tab", "aria-selected": String(S.outTab === id), "data-out": id, onclick: () => { S.outTab = id; refreshOutput(true); } }, label)));
  const note = $("out-note");
  note.hidden = !(errors || dirty);
  note.textContent = errors ? "From the last version that compiled: the game is still running this." : "From the saved file. Save to see what your edit compiles to.";

  for (const v of S.viewers) v.destroy();
  S.viewers = [];
  const body = $("out-body");
  const top = body.scrollTop;
  body.replaceChildren();
  if (!sections.length) body.append(el("div", { class: "gen-empty" }, S.outTab === "wgsl" ? "No WGSL for this file." : errors ? "Nothing was generated for this file: it has errors (see below)." : S.awaiting ? "Compiling..." : "Nothing generated for this file (a base class or shared code)."));
  for (const s of sections) {
    if (s.fields) {
      body.append(el("div", { class: "fields", "data-fields": s.type }, el("h4", {}, `${s.type}: one record, two owners`),
        el("table", {}, ...s.fields.map((f) => el("tr", {}, el("td", {}, f.name), el("td", {}, f.type),
          el("td", {}, ...(f.property ? [el("span", { class: "own scene" }, "scene"), "a property: set in the scene, read by both sides"]
            : f.cpu ? [el("span", { class: "own cpu" }, "CPU"), "[Cpu]: the CPU writes it, the GPU reads it the same tick"]
              : [el("span", { class: "own gpu" }, "GPU"), "the GPU writes it, the CPU reads it a few frames late"]))))),
      ));
      continue;
    }
    const box = el("div", { class: "gen " + s.side, "data-side": s.side, "data-type": s.type }, el("div", { class: "gen-head" }, el("b", {}, s.title), el("p", {}, s.text)));
    body.append(box);
    if (s.code) S.viewers.push(createViewer(box, s.lang, s.code)); else box.append(el("div", { class: "gen-empty" }, s.pending || ""));
  }
  body.scrollTop = top;
}

// ------------------------------------------------------------------ the scene's objects
let dockTab = "lessons";
const fmt = (v) => (Array.isArray(v) ? "(" + v.map((x) => fmt(x)).join(", ") + ")" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(3)) : String(v));
const HIDDEN = /^(type|entity|alive|enabled|started|sgCpu\w*)$/;
function renderObjects(force = false) {
  const text = S.saved.get(SCENE) || "";
  const outputs = game.outputs();
  const key = text.length + ":" + outputs.key;
  if (!force && key === S.sceneKey) return updateValues();
  S.sceneKey = key;
  const scene = parseScene(text) || {};
  const mats = Object.fromEntries((scene.materials || []).map((m) => [m.name, m.color]));
  const types = projectTypes();
  const list = entitiesOf(text);
  $("scene-count").textContent = `${list.length} object${list.length === 1 ? "" : "s"}`;
  $("objects").replaceChildren(...list.map((e) => el("div", { class: "obj", "data-entity": e.id },
    el("div", { class: "obj-head" },
      el("span", { class: "swatch", style: `background:${mats[e.material] ? rgbToHex(mats[e.material]) : "transparent"}` }),
      el("span", { class: "name" }, e.name || `Object ${e.id}`),
      el("span", { class: "meta" }, `#${e.id}${e.mesh ? " · " + e.mesh.replace(/^pg-/, "") : ""} · (${(e.position || [0, 0, 0]).map((v) => +(+v).toFixed(2)).join(", ")})`),
      el("span", { class: "grow" }),
      el("button", { class: "icon", "aria-label": `Remove ${e.name || "object " + e.id}`, title: "Remove this object", onclick: () => writeScene(removeObject(S.saved.get(SCENE), e.id)) }, "×")),
    ...(e.components || []).map((c) => {
      const t = types.find((x) => x.name === c.type);
      const kind = outputs.kind(c.type) || (t ? KIND_OF_BASE[t.base] : "");
      return el("div", { class: "comp", "data-type": c.type },
        el("div", { class: "comp-head" }, el("span", { class: "type" }, t ? el("button", { title: `Open ${t.file}`, onclick: () => { openCode(true); showFile(t.file); } }, c.type) : c.type),
          kind ? el("span", { class: "k " + kind }, kind === "gpu" ? "GPU" : kind === "cpu" ? "CPU" : "CPU + GPU") : el("span", { class: "dim" }, "no such script")),
        el("dl", { class: "vals" }));
    }))));
  updateValues();
}
function updateValues() {
  if (dockTab !== "scene" || !document.body.classList.contains("dock-open")) return;
  const dump = game.components();
  const text = S.saved.get(SCENE) || "";
  const set = Object.fromEntries(entitiesOf(text).map((e) => [e.id, e.components || []]));
  for (const box of document.querySelectorAll("#objects .comp")) {
    const id = +box.closest(".obj").dataset.entity, type = box.dataset.type;
    const d = dump.find((x) => x.entity === id && x.type === type);
    const dl = box.querySelector("dl");
    if (!d) { if (dl.dataset.keys !== "-") { dl.dataset.keys = "-"; dl.replaceChildren(el("dd", { class: "dim" }, "not running")); } continue; }
    const keys = Object.keys(d).filter((k) => !HIDDEN.test(k));
    const props = (set[id].find((c) => c.type === type)) || {};
    if (dl.dataset.keys !== keys.join(",")) { dl.dataset.keys = keys.join(","); dl.replaceChildren(...keys.flatMap((k) => [el("dt", { class: k in props ? "prop" : "", title: k in props ? "set in the scene" : null }, k), el("dd", { "data-k": k })])); }
    for (const dd of dl.querySelectorAll("dd[data-k]")) { const v = fmt(d[dd.dataset.k]); if (dd.textContent !== v) dd.textContent = v; }
  }
}

// ------------------------------------------------------------------ panels: the code panel, the dock
// [responsive] Desktop: the code panel slides over the game and the dock sits beside or under it, each open or closed
// on its own (openCode, openDock). Upright tablets (stack): the same two, laid out as rows. Phones (L.tabbed): there
// is room for ONE panel beside the game, picked in the bar of panels: lessons | code | output | scene | usage
// (showPanel). It is the same state underneath (body.code-open, body.dock-open + dockTab, body.show-out), so the
// lessons' checks, the live values and what is remembered work alike in every layout.
let settleTimer = 0;
let quietNav = 0;      // a lesson is doing a step for the person: on a phone the lesson stays in view
const capture = (on) => { if (game && typeof game.captureInput === "function") game.captureInput(on); };
const focusEditor = () => { if (!L.touch) editor.focus(); };   // on a touch screen the focus would bring the keyboard up
function setCode(open) {
  const b = document.body;
  if (open === b.classList.contains("code-open")) return;
  clearTimeout(settleTimer);
  $("btn-code").setAttribute("aria-pressed", String(open));
  if (open) {
    b.classList.remove("code-closing"); b.classList.add("code-open");
    $("code").inert = false;
    // the slide is the desktop's; elsewhere the panel is simply there
    if (L.name !== "desktop" || matchMedia("(prefers-reduced-motion: reduce)").matches) b.classList.add("code-settled");
    else settleTimer = setTimeout(() => b.classList.add("code-settled"), 310);
    capture(false);
    if (document.pointerLockElement) document.exitPointerLock();
    if (game && game.compiler && game.compiler.state === "idle") game.compiler.retry();   // [frontier] the compiler comes with the code panel
    focusEditor();
  } else {
    b.classList.remove("code-settled", "code-open");
    $("code").inert = true;
    if (L.name === "desktop") { b.classList.add("code-closing"); settleTimer = setTimeout(() => b.classList.remove("code-closing"), 320); }
    if (!L.tabbed) $("canvas").focus({ preventScroll: true });
  }
  persist();
}
function setDock(open, tab = dockTab) {
  dockTab = tab;
  document.body.classList.toggle("dock-open", open);
  $("dock").hidden = !open;
  for (const t of ["lessons", "scene", "usage"]) {
    $("tab-" + t).setAttribute("aria-selected", String(t === tab));
    $("dock-" + t).hidden = t !== tab;
    $("btn-" + t).setAttribute("aria-pressed", String(open && t === tab));
  }
  if (open && tab === "scene") renderObjects(true);
  if (open && tab === "usage" && usage) usage.redraw();
  persist();
}
function setFlip(on) { document.body.classList.toggle("show-out", on); $("btn-flip").setAttribute("aria-pressed", String(on)); }
const panelNow = () => { const b = document.body.classList; return b.contains("code-open") ? (b.contains("show-out") ? "output" : "code") : b.contains("dock-open") ? dockTab : ""; };
function renderNav() {
  const now = L.tabbed ? panelNow() : "";
  for (const b of $("tabbar").children) { if (b.dataset.panel === now) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }
}
function showPanel(name) {
  if (name === "usage" && !usage) name = "lessons";
  const code = name === "code" || name === "output";
  setFlip(name === "output");
  setDock(!code, code ? dockTab : name);
  setCode(code);
  renderNav();
}
function openCode(open) {
  if (!L.tabbed) return setCode(open);
  if (open && quietNav) return;
  if (open !== document.body.classList.contains("code-open")) showPanel(open ? "code" : dockTab);
}
function openDock(open, tab = dockTab) {
  if (!L.tabbed) return setDock(open, tab);
  if (open && !quietNav) showPanel(tab);        // closing has no meaning on a phone: one panel is always there
}
// the window became another layout (a phone turned, a window resized): the same things stay open, as that layout shows them
function layoutChanged(now, before) {
  const b = document.body.classList;
  clearTimeout(settleTimer); b.remove("code-closing"); b.toggle("code-settled", b.contains("code-open"));
  if (now.tabbed) showPanel(panelNow() || (usage ? "usage" : "lessons"));
  else {
    if (!now.flip) setFlip(false);
    if (before.tabbed && !b.contains("dock-open")) setDock(true, dockTab);
    if (L.gameMin) foldGame(false);
    renderNav();
  }
}

// ------------------------------------------------------------------ [responsive] the compiler may come after the game, or not at all
// engine.js starts the game without the compiler when its download fails or takes too long (game.compiler: { state,
// loaded, total, error, retry() }). Until it is "ready" nothing can be compiled: the source can be read, not changed,
// Save and the base class switch are off, and the code panel says why, with a retry.
const compilerDown = () => !!(game && game.compiler && game.compiler.state !== "ready");
const compilerWhy = () => { if (game.compiler.state === "idle") game.compiler.retry(); return game.compiler.state === "failed" ? "The GPU# compiler didn't load: Try again is at the top of the code panel." : "The GPU# compiler is still downloading: editing starts when it is here."; };
function showCompiler() {
  const c = game.compiler, down = compilerDown(), note = $("compiler-note");
  if (!c) return;
  if (!down && document.body.classList.contains("no-compiler")) {
    toast(S.pendingProject ? "The GPU# compiler is here: loading your saved project." : "The GPU# compiler is here: editing is on.");
    const mine = S.pendingProject; S.pendingProject = null;
    if (mine) applyProject(mine).then(() => { if (lessonsUi) lessonsUi.render(); });
    // something asked for a compile while it wasn't there: the files are written again, so the engine tries again
    else if (S.errored) { S.log = []; S.diag = []; S.errored = false; for (const p of scripts()) game.fs.write(p, S.saved.get(p)); renderLog(); }
  }
  document.body.classList.toggle("no-compiler", down);
  const content = document.querySelector("#src .cm-content");
  if (content) content.inert = down;
  note.hidden = !down;
  note.className = c.state === "failed" ? "bad" : "";
  if (down) note.replaceChildren(...[el("span", {}, c.state === "failed"
    ? `The GPU# compiler didn't load (${c.error}). The game runs; editing is off until it is here.`
    : c.state === "idle" ? "The GPU# compiler (about 4 MB) is downloaded when the code is opened. The game runs without it."
    : `The GPU# compiler is still downloading${c.total ? ` (file ${c.loaded} of ${c.total})` : ""}. The game runs; editing starts when it is here.`),
    c.state === "failed" ? el("button", { class: "small primary", id: "compiler-retry", onclick: () => c.retry() }, "Try again") : null].filter(Boolean));
  renderState(); renderSwitch(); refreshChip();
}
const compilerChip = () => { const c = game && game.compiler; return !c || c.state === "ready" || c.state === "idle" ? null : c.state === "failed" ? ["no compiler", "bad"] : [c.total ? `compiler ${Math.round((100 * c.loaded) / c.total)}%` : "compiler…", ""]; };

// ------------------------------------------------------------------ dialogs: new script, new object
function nameProblem(name) {
  if (!/^[A-Za-z_]\w*$/.test(name)) return "A class name: letters, digits and _, not starting with a digit.";
  if (/^(GpuComponent|CpuComponent|MixedComponent|Vector[234]|Color|Rotation|Angles|Time|Input|Scene|Camera|MathF|float|int|bool|class|public|void)$/.test(name)) return `${name} is taken by the language or the engine.`;
  if (projectTypes().some((t) => t.name.toLowerCase() === name.toLowerCase()) || scripts().some((p) => fileName(p).toLowerCase() === name.toLowerCase() + ".gs")) return `The project already has a ${name}.`;
  return "";
}
function freeName(base) { let n = base, i = 2; while (nameProblem(n)) n = base + i++; return n; }
function createScript(template, name) {
  const path = `Code/${name}.gs`, text = fillTemplate(template, name);
  game.fs.write(path, text);
  S.saved.set(path, text);
  S.log = []; S.diag = []; S.errored = false; S.awaiting = performance.now();
  openCode(true); showFile(path); renderLog(); persist();
  return path;
}
function newScriptDialog() {
  if (compilerDown()) { toast(compilerWhy()); return; }   // [responsive]
  const d = $("dlg-script");
  let touched = false;
  $("templates").replaceChildren(...templates.map((t, i) => el("label", { class: "choice" }, el("input", { type: "radio", name: "template", value: t.id, checked: i === 0 }), el("span", {}, el("b", {}, t.label), el("small", {}, t.about)))));
  const name = $("script-name"), pick = () => d.querySelector('input[name="template"]:checked').value;
  const check = () => { const p = nameProblem(name.value.trim()); $("script-error").textContent = name.value.trim() ? p : ""; $("script-create").disabled = !!p; };
  const suggest = () => { if (!touched) name.value = freeName(templates.find((t) => t.id === pick()).defaultName); check(); };
  $("templates").onchange = suggest; name.oninput = () => { touched = true; check(); };
  suggest();
  d.querySelector("form").onsubmit = (e) => { const n = name.value.trim(); if (nameProblem(n)) { e.preventDefault(); return; } createScript(pick(), n); toast(`Created Code/${n}.gs. Put it on an object: Scene, New object.`); };
  d.showModal(); if (!L.touch) { name.focus(); name.select(); }   // [responsive] on touch the keyboard waits for a tap on the field
}

// a property of another component's type gets the first object that carries one (Follower.Target -> the Spinner)
function componentWithRefs(type, sceneText) {
  const t = projectTypes().find((x) => x.name === type);
  const c = { type };
  if (!t) return c;
  const names = projectTypes().map((x) => x.name);
  for (const m of S.saved.get(t.file).matchAll(/\[Property[^\]]*\]\s*public\s+(\w+)\s+(\w+)\s*\{/g)) {
    if (!names.includes(m[1])) continue;
    const target = entitiesOf(sceneText).find((e) => (e.components || []).some((k) => k.type === m[1]));
    if (target) c[m[2]] = target.id;
  }
  return c;
}
function createObject({ shape, color, position, component }) {
  const before = S.saved.get(SCENE);
  let { text, id } = addObject(before, { shape, color, position, component });
  if (component) { const scene = parseScene(text); const e = scene.entities.find((x) => x.id === id); e.components = [componentWithRefs(component, before)]; text = formatScene(scene); }
  writeScene(text);
  return id;
}
function newObjectDialog() {
  const d = $("dlg-object");
  $("shapes").replaceChildren(...Object.entries(SHAPES).map(([id, s], i) => el("label", { class: "choice" }, el("input", { type: "radio", name: "shape", value: id, checked: i === 1 }), el("span", {}, s.label))));
  $("swatches").replaceChildren(...["#34c759", "#ff9f0a", "#ff453a", "#0a84ff", "#bf5af2", "#e6e6e6"].map((c) => el("button", { type: "button", style: `background:${c}`, "aria-label": `Colour ${c}`, onclick: () => { $("object-color").value = c; } })));
  const types = projectTypes();
  const mine = types.filter((t) => !(t.file in S.original));
  const sel = $("object-component");
  sel.replaceChildren(el("option", { value: "" }, "None (it just stands there)"), ...types.map((t) => el("option", { value: t.name }, `${t.name}  (${t.base})`)));
  sel.value = (mine[mine.length - 1] || types.find((t) => t.name === "Spinner") || types[0] || { name: "" }).name;
  const n = entitiesOf(S.saved.get(SCENE)).length;
  $("object-x").value = [-1.5, 1.5, -3, 3, 0][n % 5]; $("object-y").value = 1; $("object-z").value = 2;
  $("object-note").textContent = "Inside a component the same place is in inches with Z up (s&box's space).";
  d.querySelector("form").onsubmit = () => {
    const id = createObject({ shape: d.querySelector('input[name="shape"]:checked').value, color: $("object-color").value, position: ["x", "y", "z"].map((k) => +$("object-" + k).value || 0), component: sel.value });
    openDock(true, "scene");
    const box = document.querySelector(`#objects [data-entity="${id}"]`); if (box) box.scrollIntoView({ block: "nearest" });
  };
  d.showModal();
}

// ------------------------------------------------------------------ export, import
function exportFiles() { return Object.fromEntries([...S.saved].sort()); }
async function importFile(file) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let files;
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) files = await unzipFiles(bytes);
    else { const j = JSON.parse(new TextDecoder().decode(bytes)); if (!j || j.format !== "sgpu-playground" || typeof j.files !== "object") throw new Error("not a playground project file"); files = j.files; }
    // a zip of a folder has the folder's name in front of every path
    const paths = Object.keys(files);
    const lead = paths.length && paths.every((p) => p.includes("/") && p.split("/")[0] === paths[0].split("/")[0]) && !paths.some((p) => p.startsWith("Code/")) ? paths[0].split("/")[0] + "/" : "";
    const project = {};
    for (const [p, t] of Object.entries(files)) { const rel = p.slice(lead.length); if (typeof t === "string" && (isScript(rel) || rel === SCENE)) project[rel] = t; }
    if (!Object.keys(project).some(isScript)) throw new Error("no Code/*.gs files in it");
    if (project[SCENE] && !parseScene(project[SCENE])) throw new Error("its scene.json is not valid JSON");
    if (!(await confirmBox("Import this project?", `${Object.keys(project).filter(isScript).length} script(s)${project[SCENE] ? " and a scene" : ""} replace the project you have now.`, "Import"))) return;
    if (!project[SCENE]) project[SCENE] = S.saved.get(SCENE);
    await applyProject(project);
    toast("Imported.");
  } catch (e) { toast(`Can't import ${file.name}: ${e.message}`, 6000); }
}

// ------------------------------------------------------------------ lessons: what the page tells them, what they ask of it
function lessonHost() {
  const startOf = (lesson) => { const files = { ...S.original }; for (const [p, t] of Object.entries((lesson.start && lesson.start.files) || {})) { if (t === null) delete files[p]; else files[p] = t; } return files; };
  // a step written for the lesson's own script (Code/Wobbler.gs) applies to the script the person made under any name
  const resolve = (e) => {
    if (S.saved.has(e.file)) return e;
    const mine = projectTypes().filter((t) => !(t.file in S.original));
    if (!mine.length) return null;
    const from = fileName(e.file).replace(/\.gs$/, ""), to = mine[mine.length - 1];
    const sub = (s) => s.replace(new RegExp(`\\b${from}\\b`, "g"), to.name);
    return { file: to.file, find: sub(e.find), replace: sub(e.replace) };
  };
  return {
    root: $("dock-lessons"), stored: lessonsState, demo: DEMO,
    openDemo: (demo) => { location.href = demoUrl(demo); },
    ctx: {
      saved: (p) => (S.saved.has(p) ? S.saved.get(p) : null),
      kind: (type) => game.outputs().kind(type),
      get ok() { return !S.errored && !S.awaiting && !S.diag.length; },
      entities: () => entitiesOf(S.saved.get(SCENE) || ""),
      types: () => projectTypes(),
      original: (p) => (p in S.original ? S.original[p] : null),
    },
    note(flags) {
      const b = document.body.classList;
      if (b.contains("code-open")) { flags.add("codeOpen"); if (S.file) flags.add("viewed:" + S.file); }
      if (b.contains("dock-open") && dockTab === "scene") flags.add("tab:scene");
      if (b.contains("dock-open") && dockTab === "usage") flags.add("tab:usage");
      if (usage && usage.note) usage.note(flags);   // [demolition]
      if (usage && usage.samples.length) { const s = usage.samples[usage.samples.length - 1]; if (s.load > 0.15) flags.add("ramp:" + s.kind); if (s.phase === "full") flags.add("full:" + s.kind); }
      const o = game.outputs();
      for (const t of projectTypes()) { const k = o.kind(t.name); if (k) flags.add(`was:${t.name}:${k}`); }
    },
    differsFromStart: (lesson) => { const start = startOf(lesson), now = Object.fromEntries(S.saved); return Object.keys(start).length !== Object.keys(now).length || Object.entries(start).some(([p, t]) => now[p] !== t); },
    async loadStart(lesson) {
      if (!(await confirmBox("Load the original project?", "Your scripts and scene are replaced by the project this lesson starts from. Export first if you want to keep them.", "Load it"))) return;
      await applyProject(startOf(lesson)); lessonsUi.render();
      if (lesson.open) showFile(lesson.open);
    },
    openFile(path, { reveal } = {}) { if (S.saved.has(path)) showFile(path); if (reveal && !L.tabbed) openCode(true); },
    // [responsive] on a phone the lesson stays in view while a step is done for the person (quietNav): the game above
    // shows what it did, the status chip in the bar says "reloaded", and a line says where to look
    async doStep(lesson, step) {
      if (compilerDown()) { toast(compilerWhy()); return false; }
      quietNav++;
      try { return await this.doStepNow(lesson, step); } finally { quietNav--; }
    },
    async doStepNow(lesson, step) {
      const a = step.action || {};
      if (a.newScript) { const made = createScript(a.newScript.template, freeName(a.newScript.name)); if (L.tabbed) toast(`Created ${made}: it is open in Code.`); return true; }
      if (a.newObject) {
        const mine = projectTypes().filter((t) => !(t.file in S.original));
        createObject({ ...a.newObject, component: mine.length ? mine[mine.length - 1].name : a.newObject.component });
        if (L.tabbed) toast("The new object is in the game, and in Scene."); else { openDock(true, "scene"); dockBackToLessons(); }
        return true;
      }
      for (const raw of step.edits || []) {
        const e = resolve(raw);
        openCode(true);
        if (!e) { toast("This step needs the script from the step before."); return false; }
        showFile(e.file);
        if (!editor.replace(e.find, e.replace)) { toast(`${fileName(e.file)} no longer has the line this step changes. "Load the original project" at the top of the lesson puts it back.`, 6000); return false; }
      }
      save();
      if (L.tabbed && S.file) toast(`${fileName(S.file)} changed and saved: watch the game, the code is in Code.`);
      return true;
    },
    changed(state) { lessonsState = state; persist(); },
  };
}
// after "do it for me" made an object, the lesson is still what the person is reading
let backTimer = 0;
function dockBackToLessons() { clearTimeout(backTimer); backTimer = setTimeout(() => openDock(true, "lessons"), 1600); }

// ------------------------------------------------------------------ new-version check (playground-ui)
// A deploy while the page is open: version.json (served no-cache) names another version than the one this page was
// built as. With nothing to lose (no unsaved edits, the project untouched) the page reloads, once per version; else a
// small bar offers the reload, and never takes someone's work: the saved project is in localStorage and survives it.
const VERSION = (window.SGPU_PLAYGROUND && window.SGPU_PLAYGROUND.version) || "";
const pristine = () => !scripts().some(isDirty) && Object.keys(S.original).length === S.saved.size && Object.entries(S.original).every(([p, t]) => S.saved.get(p) === t);
let versionBar = null, versionChecked = 0;
async function checkVersion() {
  if (!VERSION || versionBar || Date.now() - versionChecked < 5000) return;
  versionChecked = Date.now();
  let v;
  try { const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" }); if (!r.ok) return; v = await r.json(); } catch { return; }
  if (!v || !v.build || v.build === VERSION) return;
  let tried = null;
  try { tried = sessionStorage.getItem("sgpu-playground-reload-for"); } catch { }
  if (pristine() && !document.querySelector("dialog[open]") && tried !== v.build) {
    try { sessionStorage.setItem("sgpu-playground-reload-for", v.build); } catch { }
    location.reload();
    return;
  }
  versionBar = el("div", { id: "version-bar", role: "status" }, "A new version of the playground is available. Your saved project is kept. ",
    el("button", { class: "small primary", onclick: () => { if (scripts().some(isDirty) && !confirm("Unsaved edits in the editor are lost on reload (saved files are kept). Reload?")) return; location.reload(); } }, "Reload"),
    el("button", { class: "small", onclick: () => { versionBar.remove(); } }, "Later"));
  document.body.append(versionBar);
}
function watchVersion() {
  if (!VERSION) return;      // the sources served as they are (no build): nothing to compare with
  setInterval(checkVersion, 60000);
  window.addEventListener("focus", checkVersion);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkVersion(); });
  checkVersion();
  // someone who edited the project before the demo itself changed keeps their own; they are told where the new one is
  const base = String(Object.entries(S.original).sort().reduce((h, [p, t]) => { for (const ch of p + t) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0; return h; }, 7));
  if (stored.files && stored.base && stored.base !== base) toast("The demo project was updated since you edited yours. Project, Start over gets the new one.", 9000);
  S.base = base; persist();
}

// ------------------------------------------------------------------ start
async function boot() {
  modKeys(document);
  // [responsive] the layout, touch and the on-screen keyboard (src/layout.js); the chip in a phone's bar
  initLayout({
    chip: compilerChip,
    // the keyboard came up over the lower half: keep the line being typed in view above it
    keyboard: (open) => { if (open && editor && editor.view.hasFocus) requestAnimationFrame(() => { editor.view.requestMeasure(); editor.view.dispatch({ selection: editor.view.state.selection, scrollIntoView: true }); }); },
  });
  // what to use, said for the device in hand
  const ua = navigator.userAgent, ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  const works = ios ? `<p>On an iPhone or iPad it needs <b>iOS 26</b> (iPadOS 26) or newer: update the system, then open this page in <b>Safari</b>.</p><p class="dim">On a computer: a recent Chrome or Edge, Firefox 141 or newer on Windows, Safari 26.</p>`
    : android ? `<p>On Android it works in <b>Chrome</b> (version 121 or newer, on Android 12 or newer): update Chrome and open this page there.</p><p class="dim">On a computer: a recent Chrome or Edge, Firefox 141 or newer on Windows, Safari 26. On an iPhone or iPad: Safari on iOS 26.</p>`
      : `<p>It works in a recent <b>Chrome</b> or <b>Edge</b> (version 113 or newer), <b>Firefox</b> 141 or newer on Windows, and <b>Safari</b> 26.</p><p class="dim">On a phone or tablet: Chrome on Android, Safari on iOS 26.</p>`;
  if (q.has("nowebgpu") || (!MOCK && !navigator.gpu)) {
    return blocked("This page needs WebGPU", `<p>The playground runs the real A&amp;GPU engine in your browser, and the engine does everything on the GPU through WebGPU. This browser doesn't have it (or it is turned off).</p>
${works}
<p class="dim">You can still look around the page without the engine: a 2D stand-in replaces the game, and the generated code comes from a table made beforehand.</p>
<div class="buttons"><a href="${mockLink()}">Open the page without the engine</a></div>`, "navigator.gpu is missing");
  }
  if (DEMO === "frontier") {   // [frontier] the loading screen says what is loading
    document.title = "Frontier · A&GPU";
    document.querySelector("#loading h1").innerHTML = "Frontier <span>on A&amp;GPU</span>";
    document.querySelector("#loading .dim").textContent = "Five scenes to walk through, running on your graphics card. The code is one tap away.";
    document.querySelector('#stages li[data-stage="download"] span').textContent = "the first scene (about 9 MB with the engine); the others load when picked";
    document.body.classList.add("demo-frontier", "fr-play");
  }
  loadingStatus("Starting", 0, "engine");
  try {
    // [responsive] phones and tablets: a smaller picture. The compiler: a first visit doesn't wait for it (the exported
    // project is compiled already); a saved project or the other demo has to be compiled before anything shows
    const mine = !!(stored.files && Object.keys(stored.files).some(isScript));
    game = await startEngine({ canvas: $("canvas"), mock: MOCK, onStatus: loadingStatus, onLog, maxPixels: L.touch ? 1280 * 720 : undefined,
      lazyCompiler: DEMO === "frontier" && !mine,   // [frontier] the game alone first: the compiler comes with the code panel
      compilerWait: DEMO === "primes" /* [demolition] its own export is compiled already */ || mine ? 45000 : 0, onCompiler: (c) => { bootCompiler = c; c.onChange = paintCompilerStage; },
      onError: (m) => { const box = $("game-error"); box.replaceChildren("The game stopped: " + m + " Reloading the page usually helps.", reportBox("the game stopped: " + m)); box.hidden = false; } });
  } catch (e) {
    console.error(e);
    if (e instanceof NoWebGPU) return blocked("This page needs WebGPU", `<p>${e.message}</p>${works}<div class="buttons"><a href="${mockLink()}">Open the page without the engine</a></div>`);
    if (e instanceof NotBuilt) return blocked("The engine isn't here yet", `<p>${e.message}</p><p class="dim">This folder holds the page only. The deployable site (page + engine + compiler) is built by <code>node tools/web/playground.mjs</code>.</p><div class="buttons"><a href="${mockLink()}">Open the page with the mock engine</a></div>`);
    return blocked("The game didn't start", `<p>${String(e && e.message || e).replace(/</g, "&lt;")}</p><p class="dim">Reloading the page sometimes helps. If it keeps happening on this device, the details below tell us why.</p><div class="buttons"><a href="${location.href}">Try again</a> <a href="${mockLink()}">Open the page with the mock engine</a></div>`, String(e && e.stack || e));
  }

  // the project as the engine has it, then what this browser kept from last time
  for (const p of game.sources()) { const t = game.fs.read(p); S.original[p] = t; S.saved.set(p, t); }
  S.original[SCENE] = game.fs.read(SCENE) || "{}"; S.saved.set(SCENE, S.original[SCENE]);
  editor = createSourceEditor($("src"), { onChange: () => { renderTabs(); renderState(); renderSwitch(); refreshOutput(); }, onSave: save, onToggle: () => openCode(false) });
  // another demo than the exported one: its files replace the project in the running engine, which compiles them here
  if (DEMO === "primes" /* [demolition] */ && compilerDown()) {   // [responsive] this demo is compiled in the page: no compiler, no demo
    return blocked("The Prime finder needs the compiler", `<p>This demo is compiled in the page, and the GPU# compiler ${game.compiler.state === "failed" ? "didn't load (" + String(game.compiler.error).replace(/</g, "&lt;") + ")" : "is still downloading (a slow connection)"}.</p><div class="buttons"><a href="${location.href}">Try again</a> <a href="${demoUrl("main")}">Open the first demo</a></div>`);
  }
  if (DEMO === "primes" /* [demolition] */) {
    loadingStatus("Compiling the Prime finder demo", 1, "shaders");
    S.original = { ...demos[DEMO].files };
    document.body.classList.add("demo-" + DEMO);
    await applyProject(S.original);
  }
  // [responsive] a saved project needs the compiler: without it the original runs, and the saved one comes with the compiler
  if (stored.files && Object.keys(stored.files).some(isScript)) { if (compilerDown()) S.pendingProject = stored.files; else await applyProject(stored.files); }
  showFile(S.saved.has(stored.open) ? stored.open : S.saved.has("Code/Spinner.gs") ? "Code/Spinner.gs" : S.saved.has("Code/BlastSensor.gs") /* [demolition] */ ? "Code/BlastSensor.gs" : scripts()[0]);
  // the first load's own messages are not the answer to a save: only its errors stay
  if (!S.errored) S.log = [];
  renderLog(); renderState(); showCpuDown();
  lessonsUi = createLessons(lessonHost());
  const ui = stored.ui || { code: false, dock: true, tab: DEMO === "primes" || DEMO === "demolition" /* [demolition] */ ? "usage" : "lessons" };
  if (DEMO === "primes") {
    for (const id of ["btn-usage", "tab-usage"]) $(id).hidden = false;
    usage = createUsage({ root: $("dock-usage"), game, type: "PrimeFinder", visible: () => dockTab === "usage" && document.body.classList.contains("dock-open"), reset: () => game.reset() });
  }
  // [demolition] the third demo: its panel takes the Usage tab's place (named Demolition), the Scene tab is hidden
  // (its levels are scenes of the project, loaded by the game itself: there is no single scene.json to edit), and the
  // Project menu gets a second "open the other demo" entry
  if (DEMO === "demolition") {
    document.body.classList.add("demo-demolition");
    for (const id of ["btn-usage", "tab-usage"]) { $(id).hidden = false; $(id).textContent = "Demolition"; }
    $("nav-usage").querySelector("span").textContent = "Demolition";
    for (const id of ["btn-scene", "tab-scene", "nav-scene"]) $(id).hidden = true;
    usage = createDemolition({ root: $("dock-usage"), game, data: demos.demolition, visible: () => dockTab === "usage" && document.body.classList.contains("dock-open"),
      source: (p) => (S.saved.has(p) ? S.saved.get(p) : null), toast,
      setSource: (p, text) => { if (compilerDown()) { toast(compilerWhy()); return; } showFile(p); editor.replaceRange(0, editor.text().length, text); save(); } });
    // [demolition] the first screen: only the building, one button, one choice and the frames per second
    // (src/demolition-simple.js). "More" shows the playground around it; "Simple view" comes back
    const simple = createDemolitionSimple({ mount: $("game"), api: usage, toast, onMore: () => setSimple(false) });
    const back = document.createElement("button");
    back.id = "demo-simple-back"; back.className = "small"; back.textContent = "Simple view"; back.onclick = () => setSimple(true);
    $("game").append(back);
    const setSimple = (on) => { document.body.classList.toggle("demo-simple", on); simple.show(on); back.hidden = on; window.dispatchEvent(new Event("resize")); };
    window.__demolitionSimple = simple;
    setSimple(q.get("view") !== "full");
  }
  // [frontier] the Project menu leads to every other demo: #mi-demo, #mi-demo2, #mi-demo3
  {
    const LABEL = { frontier: "Open Frontier (five scenes to walk through)", main: "Open the first demo (four components)", primes: "Open the Prime finder demo", demolition: "Open the Demolition demo" };
    const others = ["frontier", "main", "primes", "demolition"].filter((d) => d !== DEMO && (d === "main" || d === "primes" || HAS[d]));
    let last = $("mi-demo");
    // (the entry the page always had keeps its meaning: the Prime finder from the first demo, the first demo from the others)
    const firstOne = DEMO === "main" ? "primes" : "main";
    others.sort((a, b) => (a === firstOne ? -1 : b === firstOne ? 1 : 0));
    others.forEach((d, i) => {
      const mi = i === 0 ? last : last.cloneNode(false);
      if (i > 0) { mi.id = "mi-demo" + (i + 1); last.after(mi); last = mi; }
      mi.textContent = LABEL[d]; mi.dataset.demo = d; mi.onclick = () => { location.href = demoUrl(d); };
    });
  }
  // [frontier] the site's first screen: the game alone with its scene picker, a Jump button, Code and the Reference
  // toggle (src/frontier.js). "Code" shows the playground around the game with the code panel open; "Play full
  // screen" comes back. The Scene tab is hidden: the five scene files are generated by the project's tools.
  if (DEMO === "frontier") {
    for (const id of ["btn-scene", "tab-scene", "nav-scene"]) $(id).hidden = true;
    $("game-hint").innerHTML = `<span class="for-keys">Click to look around &middot; <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> walk &middot; <kbd>Shift</kbd> run &middot; <kbd>Space</kbd> jump &middot; <kbd>1</kbd>&ndash;<kbd>5</kbd> scenes &middot; <kbd>Esc</kbd> frees the mouse</span><span class="for-touch">Stick: walk, to the rim: run &middot; drag: look</span>`;
    const back = el("button", { id: "fr-back", class: "small", hidden: true, onclick: () => setPlay(true) }, "Play full screen");
    $("game").append(back);
    const setPlay = (on) => {
      document.body.classList.toggle("fr-play", on); back.hidden = on;
      if (frontier) frontier.setPlay(on);
      if (on) { if (!L.tabbed) setCode(false); if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); capture(true); }
      window.dispatchEvent(new Event("resize"));
    };
    try {
      frontier = await createFrontier({ game, mount: $("game"), canvas: $("canvas"), base: engineBase(), build: engineBuild(), toast,
        onCode: () => { setPlay(false); openCode(true); },
        onUse: () => { capture(true); document.body.classList.add("touched"); if (lessonsUi) lessonsUi.flags.add("walked"); if (typeof game.resumeAudio === "function") game.resumeAudio(); } });
    } catch (e) { console.error(e); toast("The scene list didn't load (" + e.message + "): only the first scene is here. Reload to try again.", 9000); }
    window.__frontier = frontier; window.__frontierPlay = setPlay;
    setPlay(q.get("view") !== "full");
    const want = q.get("scene");   // ?scene=town (or 1..5) opens that scene
    if (frontier && want) { const i = frontier.scenes.findIndex((s, k) => s.id === want || String(k + 1) === want); if (i > 0) frontier.pick(i); }
  }
  if (usage) $("nav-usage").hidden = false;   // [responsive]
  openDock(ui.dock !== false, ui.tab === "scene" ? "scene" : ui.tab === "usage" && usage ? "usage" : "lessons");
  if (ui.code && !document.body.classList.contains("fr-play")) openCode(true); else capture(true);
  // [responsive] from here on a change of layout keeps what is open, as the new layout shows it; and once now
  onLayout(layoutChanged); applyLayout();
  for (const b of $("tabbar").children) b.onclick = () => showPanel(b.dataset.panel);
  $("bar-state").onclick = () => { if (L.tabbed) showPanel("code"); };
  if (game.compiler) { game.compiler.onChange = showCompiler; showCompiler(); }
  const touch = createTouch({ game, canvas: $("canvas"), stick: $("stick") });
  createEditRow($("edit-row"), editor.view);
  document.body.classList.remove("booting");
  if (!ui.code && !L.tabbed) $("canvas").focus({ preventScroll: true });

  // ---- wiring
  $("btn-code").onclick = () => openCode(!document.body.classList.contains("code-open"));
  for (const t of ["lessons", "scene", "usage"]) {
    $("btn-" + t).onclick = () => openDock(!(document.body.classList.contains("dock-open") && dockTab === t), t);
    $("tab-" + t).onclick = () => openDock(true, t);
  }
  $("btn-dock-close").onclick = () => openDock(false);
  $("btn-save").onclick = () => { save(); focusEditor(); };
  $("btn-flip").onclick = () => setFlip(!document.body.classList.contains("show-out"));
  $("btn-new-script").onclick = newScriptDialog;
  $("btn-new-object").onclick = newObjectDialog;
  const reset = () => game.reset().then(() => toast("The scene started over."), (e) => toast("Reset failed: " + e.message, 6000));
  $("btn-reset").onclick = reset; $("btn-reset2").onclick = reset;
  let paused = false;
  $("btn-pause").onclick = () => { paused = !paused; game.pause(paused); $("btn-pause").setAttribute("aria-pressed", String(paused)); $("btn-pause").textContent = paused ? "Resume" : "Pause"; };
  $("btn-ref").onclick = () => showText(REFERENCE, "Reference");
  $("btn-about").onclick = () => showText(ABOUT, "About this page");
  const menu = $("menu-project"), menuBtn = $("btn-project");
  const menuItems = () => [...menu.querySelectorAll("button")].filter((b) => b.offsetParent);   // [responsive] some entries are only there on small screens
  const showMenu = (on) => { menu.hidden = !on; menuBtn.setAttribute("aria-expanded", String(on)); if (on && menuItems()[0]) menuItems()[0].focus(); };
  menuBtn.onclick = () => showMenu(menu.hidden);
  document.addEventListener("pointerdown", (e) => { if (!menu.hidden && !e.target.closest(".menu")) showMenu(false); });
  menu.addEventListener("keydown", (e) => {
    const items = menuItems(), i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); e.preventDefault(); }
    if (e.key === "Escape") { showMenu(false); menuBtn.focus(); }
  });
  menu.addEventListener("click", () => showMenu(false));
  $("mi-export-zip").onclick = () => download("sgpu-playground-project.zip", zipFiles(exportFiles()), "application/zip");
  $("mi-export-json").onclick = () => download("sgpu-playground-project.json", JSON.stringify({ format: "sgpu-playground", version: 1, files: exportFiles() }, null, 1), "application/json");
  $("mi-import").onclick = () => $("file-import").click();
  $("file-import").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) importFile(f); };
  $("mi-startover").onclick = async () => {
    if (!(await confirmBox("Start over?", "Your scripts, your objects and the lessons' ticks are thrown away, and the original project comes back.", "Start over"))) return;
    await applyProject({ ...S.original }); lessonsUi.forget(); toast("The original project is back.");
  };

  // the game gets the keyboard only while it has the focus; anything else on the page keeps its keys
  const canvas = $("canvas");
  canvas.addEventListener("pointerdown", (e) => {
    canvas.focus({ preventScroll: true }); capture(true);
    // [responsive] a finger doesn't take the pointer: it drags to look and walks with the stick (src/touch.js)
    const finger = e.pointerType === "touch" || e.pointerType === "pen";
    if (!finger && typeof game.lockPointer === "function") game.lockPointer();
    if (typeof game.resumeAudio === "function") game.resumeAudio();
    document.body.classList.add(finger ? "touched" : "walking"); lessonsUi.flags.add("walked");
  });
  $("stick").addEventListener("pointerdown", () => { capture(true); document.body.classList.add("touched"); lessonsUi.flags.add("walked"); if (typeof game.resumeAudio === "function") game.resumeAudio(); });
  document.addEventListener("focusin", (e) => capture(e.target === canvas));
  document.addEventListener("pointerlockchange", () => { if (!document.pointerLockElement) document.body.classList.remove("walking"); });
  if (MOCK) canvas.addEventListener("blur", () => document.body.classList.remove("walking"));
  // Ctrl/Cmd+E or F2: the code panel (Ctrl+T, the native editor's key, opens a tab in a browser). Ctrl/Cmd+S: save.
  window.addEventListener("keydown", (e) => {
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    if ((mod && !e.shiftKey && e.key.toLowerCase() === "e") || e.key === "F2") {
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault(); e.stopPropagation(); openCode(!document.body.classList.contains("code-open"));
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault(); e.stopPropagation();
      if (document.body.classList.contains("code-open") && !document.querySelector("dialog[open]")) save();
    }
  }, true);
  window.addEventListener("beforeunload", (e) => { if (scripts().some(isDirty)) { e.preventDefault(); e.returnValue = ""; } });

  // ---- what changes by itself: generated code, live values, the lessons' ticks, the frame rate
  setInterval(() => {
    // a save the engine never answered (nothing changed for it): stop waiting
    if (S.awaiting && performance.now() - S.awaiting > 15000) { S.awaiting = 0; renderState(); }
    refreshOutput();
    if (lessonsUi.check()) renderTabs();
  }, 400);
  // [responsive] live values: half as often on phones and tablets, and not at all in a tab nobody looks at
  setInterval(() => { if (!document.hidden && dockTab === "scene" && document.body.classList.contains("dock-open")) renderObjects(); }, L.touch ? 500 : 250);
  const run = $("run-state");
  const showRun = () => { run.replaceChildren(...(MOCK ? [el("span", { class: "mock", title: "The page is running without the engine (?mock): a 2D stand-in and pre-compiled output" }, "MOCK")] : []), el("span", { class: "fps" }, paused ? "paused" : game.fps ? `${Math.round(game.fps)} fps` : "")); };
  showRun(); setInterval(showRun, 1000);

  // ---- new-version check (playground-ui): see watchVersion below
  watchVersion();
  window.__playground = { game, editor, S, lessons: lessonsUi, usage, frontier, deviceReport, demo: DEMO, save, showFile, openCode, openDock, createScript, createObject, layout: L, showPanel, touch };
}

boot();
