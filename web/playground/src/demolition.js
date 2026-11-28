// [demolition] The panel of the Demolition demo (?demo=demolition): which side the blast logic runs on, with the switch;
// the levels, the charges, detonate and reset as buttons (they press the game's own keys, so the page works without a
// keyboard); and a readout in which every number is measured: frames from the engine's frame counter, the GPU's time
// from the engine's timestamp queries, the CPU side's time around the engine's calls into the generated JavaScript,
// bodies / pairs / score from the game's own component fields (read back from the GPU).
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "class") e.className = v; else if (k === "html") e.innerHTML = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v); }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
const EVERY = 1000;      // ms between samples (a sample reads every component back from the GPU)
const SENSOR = "Code/BlastSensor.gs";
const KEY = { space: 32, reset: 82, size: 66, less: 189, more: 187, levels: [55, 56, 57, 48], group: (g) => 49 + g };
const MODES = [
  { id: "gpu", name: "GPU", base: "GpuComponent", what: (n) => `${n} sensors at once, one GPU thread each (a compute shader)` },
  { id: "cpu", name: "CPU", base: "CpuComponent", what: (n) => `${n} sensors one after another, in JavaScript (C++ in the native engine)` },
  { id: "mixed", name: "Mixed", base: "MixedComponent", what: (n) => `${n} sensors: the blast maths on the CPU, the body report and the shading on the GPU` },
];

// host: { root, game, data: { sensor: { gpu, cpu, mixed }, levels }, visible() -> bool, source(path) -> saved text, setSource(path, text), toast(text) }
export function createDemolition(host) {
  const { root, game, data } = host;
  const M = game.Module;
  const samples = [];                      // what the lessons look at (kept short); see sample()
  const marks = [];
  const measured = new Map();              // "<level>|<big>|<mode>|<phase>" -> { n, frame, gpu, tick, cpu }
  let last = null, busy = false, now = null, flags = new Set();

  const press = (code, ms = 400) => {
    if (!M || typeof M._sgw_key !== "function") return;
    M._sgw_key(code, 1);
    setTimeout(() => M._sgw_key(code, 0), ms);
  };
  // A level is a scene of the project. In the game the keys load them (Scene.Load); the web build does not act on
  // that request yet (27 Nov 2026: examples/scenes shows it too), so the page hands the engine the level's scene
  // file itself, which is what its Scene tab does for the other demos. Reset is the same level again.
  const sceneOf = (level, big) => ["chimney", "bridge", "tower", "factory"][level] + (big ? "-big" : "");
  let loading = false;
  async function load(level, big) {
    if (loading) return;
    const text = game.fs.read(sceneOf(level, big) + ".json");
    if (!text) { host.toast("That level is not in this build."); return; }
    loading = true; last = null;
    marks.push({ t: performance.now(), text: "level" });
    try { await game.setScene(text); } catch (e) { host.toast("The level didn't load: " + (e && e.message || e), 6000); }
    marks.push({ t: performance.now(), text: "level" });
    loading = false;
  }
  const modeOf = (text) => (/:\s*MixedComponent\b/.test(text || "") ? "mixed" : /:\s*CpuComponent\b/.test(text || "") ? "cpu" : "gpu");
  function setMode(id) {
    const text = host.source(SENSOR) || data.sensor.gpu, cur = modeOf(text);
    if (id === cur) return;
    // GPU <-> CPU is the one word (whatever was edited in the file stays); to or from Mixed the file is the Mixed build
    // or the plain one, as examples/demolition/tools/make-variants.mjs writes them
    const next = id !== "mixed" && cur !== "mixed" ? text.replace(/:\s*(Gpu|Cpu)Component\b/, ": " + MODES.find((m) => m.id === id).base) : data.sensor[id];
    host.setSource(SENSOR, next);
    marks.push({ t: performance.now(), text: id });
  }

  const v = {};
  const stat = (key, label, title) => el("div", { class: "stat", title }, el("b", { "data-v": key }, "–"), el("span", {}, label));
  const levelNames = ["Chimney", "Bridge", "Tower block", "Factory"];
  root.replaceChildren(
    el("div", { class: "demo-row", id: "demo-modes", role: "group", "aria-label": "Where the blast logic runs" },
      el("span", { class: "label" }, "Blast logic runs on"),
      ...MODES.map((m) => el("button", { class: "small mode", "data-mode": m.id, "aria-pressed": "false", title: `BlastSensor as a ${m.base}`, onclick: () => setMode(m.id) }, m.name))),
    el("p", { class: "demo-what", id: "demo-what" }, ""),
    el("p", { class: "dim demo-note", id: "demo-truth", html:
      `The rigid-body solver runs on the <b>GPU</b> in all three modes: there is no CPU solver. What the switch moves is the per-piece blast logic (<code>BlastSensor</code>, one on every brick, slab and beam), so the numbers below compare that logic and the traffic it causes, not physics engines. ` +
      `The CPU side cannot call physics: it queries it through fields the GPU side reports, one or two frames late (the Mixed build uses the piece's real position that way; the plain CPU build knows only where the piece stood at the start).` }),
    el("div", { class: "demo-row", id: "demo-levels", role: "group", "aria-label": "Level" },
      el("span", { class: "label" }, "Level"),
      ...levelNames.map((n, i) => el("button", { class: "small", "data-level": i, "aria-pressed": "false", onclick: () => load(i, now ? now.big : 0) }, n)),
      el("button", { class: "small", id: "demo-size", title: "Switch between the small build of the level and the big one (more pieces)", onclick: () => load(now ? now.level : 0, now && now.big ? 0 : 1) }, "size")),
    el("div", { class: "demo-row", id: "demo-charges", role: "group", "aria-label": "Charges" }, el("span", { class: "label" }, "Charges")),
    el("div", { class: "demo-row" },
      el("span", { class: "label" }, "Delay"),
      el("button", { class: "small", id: "demo-less", "aria-label": "Shorter delay", onclick: () => press(KEY.less) }, "−"),
      el("b", { id: "demo-delay", class: "delay" }, "–"),
      el("button", { class: "small", id: "demo-more", "aria-label": "Longer delay", onclick: () => press(KEY.more) }, "+"),
      el("span", { class: "grow" }),
      el("button", { class: "small primary", id: "demo-fire", onclick: () => press(KEY.space) }, "Detonate"),
      el("button", { class: "small", id: "demo-reset", onclick: () => load(now ? now.level : 0, now ? now.big : 0) }, "Reset")),
    el("div", { class: "stats", id: "demo-score" },
      stat("score", "score", "The share of the pieces brought down, less twice the share lying outside the green zone, less 5 for every piece that ended up against something protected."),
      stat("down", "pieces down (moved over 1 m)"),
      stat("outside", "of them outside the green zone"),
      stat("touched", "against protected buildings", "Pieces whose bounds overlapped a protected building, road or bridge."),
      stat("welds", "welds broken")),
    el("div", { class: "stats", id: "demo-numbers" },
      stat("fps", "frames per second"),
      stat("frame", "ms per frame", "From the engine's frame counter and the clock."),
      stat("gpu", "ms of GPU work per frame", "The engine's measurement (WebGPU timestamp queries) of a whole frame's GPU work: physics, components, rendering."),
      stat("tick", "ms of GPU work per tick", "The GPU time of one fixed tick: the components' tick programs and the physics step (the engine's measurement)."),
      stat("cpu", "ms of CPU components per frame", "Time inside the engine's calls into the generated JavaScript, measured by the page. 0 while the blast logic is on the GPU."),
      stat("bodies", "bodies in the solver"),
      stat("awake", "of them awake"),
      stat("pairs", "touching pairs", "Pairs of bodies with at least one contact point in the last physics step (the engine's counter).")),
    el("h3", { class: "demo-h" }, "Measured in this page"),
    el("table", { class: "mini demo-table", id: "demo-table" }),
    el("p", { class: "dim demo-note" }, "Each row is an average of what this page measured on this machine since it was opened: \"standing\" before a detonation, \"collapsing\" from the detonation until everything has come to rest. Switch the side, detonate again, and the rows fill in."),
  );
  for (const b of root.querySelectorAll("[data-v]")) v[b.dataset.v] = b;
  const set = (k, text) => { if (v[k].textContent !== text) v[k].textContent = text; };
  const $ = (id) => root.querySelector("#" + id);

  function charges(level, armed, fired) {
    const box = $("demo-charges"), groups = (level && level.groups) || [];
    if (box.dataset.for !== (level ? level.scene : "")) {
      box.dataset.for = level ? level.scene : "";
      box.replaceChildren(el("span", { class: "label" }, "Charges"), ...groups.map((g, i) => el("button", { class: "small charge", "data-group": i, "aria-pressed": "false", title: g, onclick: () => press(KEY.group(i)) }, String(i + 1))));
    }
    for (const b of box.querySelectorAll("button")) { b.setAttribute("aria-pressed", String(((armed >> +b.dataset.group) & 1) === 1)); b.disabled = !!fired; }
  }

  function table(s) {
    const rows = [];
    for (const phase of ["standing", "collapsing"]) for (const m of MODES) {
      const a = measured.get(`${s.level}|${s.big}|${m.id}|${phase}`);
      rows.push(el("tr", { class: m.id === s.mode && phase === s.phase ? "now" : "" }, el("td", {}, phase), el("td", {}, el("span", { class: "k " + m.id }, m.name)),
        ...(a ? [a.frame / a.n, a.gpu / a.gn || NaN, a.tick / a.gn || NaN, a.cpu / a.n].map((x, i) => el("td", { class: "num" }, Number.isFinite(x) ? x.toFixed(1) : i === 1 || i === 2 ? "n/a" : "–")) : [el("td", { class: "num dim", colspan: "4" }, "not measured yet")]),
        el("td", { class: "num dim" }, a ? `${a.n} s` : "")));
    }
    $("demo-table").replaceChildren(
      el("caption", {}, `${levelNames[s.level] || "?"}${s.big ? " (big)" : ""}: ${s.pieces} pieces`),
      el("tr", {}, ...["", "blast logic on", "ms per frame", "GPU ms per frame", "GPU ms per tick", "CPU-component ms per frame", "measured for"].map((h) => el("th", {}, h))), ...rows);
  }

  function show(s) {
    for (const b of $("demo-modes").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.mode === s.mode));
    const m = MODES.find((x) => x.id === s.mode);
    $("demo-what").textContent = m ? m.what(s.sensors) + "." : "";
    $("demo-what").className = "demo-what " + s.mode;
    for (const b of $("demo-levels").querySelectorAll("[data-level]")) b.setAttribute("aria-pressed", String(+b.dataset.level === s.level));
    $("demo-size").textContent = s.big ? "big → small" : "small → big";
    charges(data.levels.find((l) => l.scene === s.scene), s.armed, s.fired);
    $("demo-delay").textContent = (s.delay / 60).toFixed(2) + " s";
    for (const id of ["demo-less", "demo-more", "demo-fire"]) $(id).disabled = !!s.fired;
    set("score", s.fired ? String(s.score) + (s.settled ? "" : " …") : "–");
    set("down", `${s.down} of ${s.pieces}`);
    set("outside", String(s.outside));
    set("touched", String(s.touched));
    set("welds", s.welds ? `${s.weldsBroken} of ${s.welds}` : "none here");
    set("fps", s.fps.toFixed(0));
    set("frame", s.frameMs.toFixed(1));
    set("gpu", s.gpuMs == null ? "not available" : s.gpuMs.toFixed(1));
    set("tick", s.tickMs == null ? "not available" : s.tickMs.toFixed(1));
    set("cpu", s.cpuMs.toFixed(s.cpuMs < 10 ? 2 : 1));
    set("bodies", String(s.bodies));
    set("awake", String(s.awake));
    set("pairs", String(s.pairs));
    table(s);
  }

  async function sample() {
    if (busy) return;
    busy = true;
    try {
      const t = performance.now();
      const mode = modeOf(host.source(SENSOR)) === "mixed" ? "mixed" : game.outputs().kind("BlastSensor") || modeOf(host.source(SENSOR));
      const dump = await game.componentsNow();
      const g = dump.find((c) => c.type === "Demolition");
      if (!g) return;
      const u = game.usage();
      let st = null;
      try { st = typeof game.stats === "function" ? game.stats() : null; } catch { }
      const cur = { t, frame: u.frame, cpuMs: u.cpuMs };
      if (last && cur.frame > last.frame) {
        const dt = (cur.t - last.t) / 1000, frames = cur.frame - last.frame;
        const scene = (data.levels.find((l) => l.scene === ["chimney", "bridge", "tower", "factory"][g.Level] + (g.Big ? "-big" : "")) || {}).scene || "";
        const s = { mode, level: g.Level, big: g.Big, scene, pieces: g.Pieces, sensors: dump.filter((c) => c.type === "BlastSensor").length,
          armed: g.ArmedNow, delay: g.DelayTicks, fired: g.Fired, settled: g.Settled, score: g.Score, down: g.Down, outside: g.Outside, touched: g.Touched,
          welds: g.Welds, weldsBroken: g.WeldsSnapped + g.WeldsCut, moving: g.Moving, bodies: g.PhysBodies, awake: g.PhysAwake, pairs: g.PhysContacts, steps: g.PhysSteps,
          fps: frames / dt, frameMs: (dt * 1000) / frames, cpuMs: (cur.cpuMs - last.cpuMs) / frames,
          gpuMs: u.gpuMs, tickMs: st && typeof st.gpuTickMs === "number" && st.gpuTickMs >= 0 ? st.gpuTickMs : null,
          phase: g.Fired && !g.Settled ? "collapsing" : g.Fired ? "settled" : "standing" };
        // the comparison: averages per level, size, side and phase. A sample right after a switch or a level change
        // holds the compile or the load, not the steady state: it is left out (the two after a mark, the first of a key)
        const recent = marks.length && t - marks[marks.length - 1].t < 2500;
        const key = `${s.level}|${s.big}|${s.mode}|${s.phase}`;
        if (s.phase !== "settled" && !recent && now && now.key === key) {
          const a = measured.get(key) || { n: 0, gn: 0, frame: 0, gpu: 0, tick: 0, cpu: 0 };
          a.n++; a.frame += s.frameMs; a.cpu += s.cpuMs;
          if (s.gpuMs != null) { a.gn++; a.gpu += s.gpuMs; a.tick += s.tickMs || 0; }
          measured.set(key, a);
        }
        s.key = key; now = s;
        flags.add("mode:" + s.mode);
        if (s.fired) flags.add("fired");
        if (s.settled) flags.add("settled");
        if (s.level !== 0) flags.add("level");
        if (host.visible()) show(s);
      }
      last = cur;
    } catch { /* the engine is between two states (a reload, a scene loading): the next sample */ } finally { busy = false; }
  }

  const api = {
    samples, marks, measured,
    get now() { return now; },
    press, setMode, load,
    // the base class changed: nothing starts over here (the level keeps standing), the switch is only noted
    restart(text) { marks.push({ t: performance.now(), text }); return Promise.resolve(); },
    mark(text) { marks.push({ t: performance.now(), text }); },
    redraw() { if (now) show(now); },
    // what the lessons can see happened (src/lessons-ui.js flags)
    note(into) { for (const f of flags) into.add("demolition:" + f); },
    sample,
  };
  setInterval(sample, EVERY);
  return api;
}
