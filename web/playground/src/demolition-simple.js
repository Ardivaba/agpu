// [demolition] The first screen of ?demo=demolition, for someone who has never seen any of this: the building, one
// button, one choice (graphics card or processor), one number and one graph. Everything else is behind "More", which
// shows the full playground (src/demolition.js's panel, the code, the lessons). Every number is measured in this page:
// frames per second from the browser's own frame clock (requestAnimationFrame), which the engine renders on.
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v); }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
const SIDES = { gpu: { word: "graphics card", short: "Graphics card (GPU)", color: "#6cb6ff" }, cpu: { word: "processor", short: "Processor (CPU)", color: "#ffb454" } };
const SPAN = 40000;        // ms of history in the graph
const BUCKET = 250;        // ms per point of the graph
const BLAST = 5000;        // ms after the button: the blast wave is crossing the building (the collapse after it is physics on the GPU either way)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// host: { mount (the game's element), api (createDemolition's), toast(text), onMore() }
export function createDemolitionSimple(host) {
  const { api } = host;
  const points = [];                       // { t, fps, side, boom }
  const runs = { gpu: { worst: 0 }, cpu: { worst: 0 } };   // the slowest second of the last explosion on each side (frames per second)
  let win = [];                            // frame times since the button, for the rolling second
  let side = "gpu", busy = false, firedAt = 0, collapsing = false, tried = new Set(), lastT = 0, acc = { ms: 0, frames: 0, t0: 0 }, boomNext = false;

  const fpsEl = el("b", { class: "ds-fps" }, "–");
  const sideEl = el("span", { class: "ds-side" }, "");
  const graph = el("canvas", { class: "ds-graph", width: "640", height: "150", role: "img", "aria-label": "Frames per second over the last 40 seconds" });
  const verdict = el("p", { class: "ds-verdict", "aria-live": "polite" }, "");
  const fire = el("button", { class: "ds-fire", onclick: () => blow() }, "Blow it up");
  const bigger = el("button", { class: "ds-link", onclick: () => resize() }, "Make it bigger");
  const pick = (id) => el("button", { class: "ds-pick", "data-side": id, "aria-pressed": String(id === side), onclick: () => choose(id) }, SIDES[id].short);
  const picks = el("div", { class: "ds-picks", role: "group", "aria-label": "Run the explosion on" }, el("span", { class: "ds-label" }, "Run it on"), pick("gpu"), pick("cpu"));
  const root = el("div", { id: "demo-simple" },
    el("div", { class: "ds-top" },
      el("div", {}, el("h1", {}, "Same explosion. Run it on the graphics card or on the processor."),
        el("p", {}, "Every brick is simulated live. Watch the frames per second: higher is smoother.")),
      el("button", { class: "ds-more", onclick: () => host.onMore() }, "More")),
    el("div", { class: "ds-card" },
      el("div", { class: "ds-left" }, picks, el("div", { class: "ds-go" }, fire, bigger)),
      el("div", { class: "ds-right" },
        el("div", { class: "ds-number" }, fpsEl, el("span", {}, "frames per second", el("br"), sideEl)),
        graph,
        el("div", { class: "ds-legend" }, el("i", { style: `background:${SIDES.gpu.color}` }), "graphics card", el("i", { style: `background:${SIDES.cpu.color}` }), "processor", el("i", { class: "boom" }), "explosion"),
        verdict)));
  host.mount.append(root);

  const now = () => api.now;
  async function waitFor(test, ms) { const t = performance.now(); while (performance.now() - t < ms) { if (test()) return true; await sleep(150); } return false; }
  async function reset() {
    const s = now();
    await api.load(s ? s.level : 0, s ? s.big : 0);
    await waitFor(() => now() && !now().fired, 12000);
    await sleep(900);
  }
  async function blow() {
    if (busy) return;
    busy = true; paint();
    try {
      if (!now()) await waitFor(() => now(), 8000);
      if (now() && now().fired) await reset();
      api.press(32);
      firedAt = performance.now(); collapsing = true; boomNext = true; tried.add(side); win = []; runs[side].worst = 0;
    } finally { busy = false; paint(); }
  }
  async function choose(id) {
    if (busy || id === side) return;
    busy = true; side = id; paint();
    try {
      api.setMode(id);
      await waitFor(() => now() && now().mode === id, 20000);
      if (now() && now().fired) await reset();
    } finally { busy = false; paint(); }
  }
  async function resize() {
    if (busy) return;
    busy = true; paint();
    try {
      const s = now();
      runs.gpu = { worst: 0 }; runs.cpu = { worst: 0 }; tried = new Set();
      await api.load(s ? s.level : 0, s && s.big ? 0 : 1);
      await waitFor(() => now() && !now().fired, 15000);
    } finally { busy = false; paint(); }
  }

  const avg = (r) => (collapsing && performance.now() - firedAt < BLAST ? 0 : r.worst);
  function paint() {
    const s = now();
    for (const b of picks.querySelectorAll("button")) { b.setAttribute("aria-pressed", String(b.dataset.side === side)); b.disabled = busy; }
    fire.disabled = busy;
    fire.textContent = busy ? "One moment…" : s && s.fired ? "Blow it up again" : "Blow it up";
    bigger.textContent = s && s.big ? "Make it smaller" : "Make it bigger";
    bigger.disabled = busy;
    sideEl.textContent = "on the " + SIDES[side].word;
    sideEl.style.color = SIDES[side].color;
    const g = avg(runs.gpu), c = avg(runs.cpu), other = side === "gpu" ? "cpu" : "gpu";
    let text = "";
    if (g && c) {
      const ratio = g / c;
      const nums = ` (${g.toFixed(0)} against ${c.toFixed(0)} frames per second at the blast's slowest second)`;
      text = ratio >= 1.15 ? `On your machine the graphics card ran the blast ${ratio.toFixed(1)} times faster${nums}.`
        : ratio <= 0.87 ? `On your machine the processor ran the blast ${(1 / ratio).toFixed(1)} times faster${nums}.`
        : `About the same on your machine at this size${nums}. ${s && s.big ? "" : "Make it bigger and try again."}`;
    } else if (tried.has(side) && !collapsing && !tried.has(other)) text = `Now try it on the ${SIDES[other].word}.`;
    else if (!tried.size) text = "";
    verdict.textContent = text;
  }

  function draw() {
    const c = graph.getContext("2d"), W = graph.width, H = graph.height, t1 = performance.now(), t0 = t1 - SPAN;
    c.clearRect(0, 0, W, H);
    let top = 60;
    for (const p of points) if (p.fps > top) top = p.fps;
    top = top > 100 ? 144 : top > 62 ? 120 : 60;
    const x = (t) => ((t - t0) / SPAN) * W, y = (f) => H - 4 - (Math.min(f, top) / top) * (H - 14);
    c.font = "11px system-ui, sans-serif"; c.textBaseline = "middle";
    for (const f of [0, top / 2, top]) { c.strokeStyle = "rgba(255,255,255,0.12)"; c.beginPath(); c.moveTo(26, y(f)); c.lineTo(W, y(f)); c.stroke(); c.fillStyle = "rgba(255,255,255,0.6)"; c.fillText(String(f), 2, y(f)); }
    for (const p of points) if (p.boom) { c.strokeStyle = "rgba(255,90,60,0.9)"; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(x(p.t), 4); c.lineTo(x(p.t), H - 4); c.stroke(); c.setLineDash([]); }
    c.lineWidth = 2.5; c.lineJoin = "round";
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (b.t - a.t > BUCKET * 4) continue;
      c.strokeStyle = SIDES[b.side].color; c.beginPath(); c.moveTo(Math.max(26, x(a.t)), y(a.fps)); c.lineTo(Math.max(26, x(b.t)), y(b.fps)); c.stroke();
    }
  }

  function frame(t) {
    requestAnimationFrame(frame);
    if (!lastT) { lastT = t; acc.t0 = t; return; }
    const dt = t - lastT; lastT = t;
    if (dt > 2000 || document.hidden) { acc = { ms: 0, frames: 0, t0: t }; return; }   // the tab was away: not a slow frame
    acc.ms += dt; acc.frames++;
    const s = now();
    if (collapsing) {
      if (!busy && t - firedAt < BLAST) {   // the blast itself: where the per-piece work is
        win.push(t);
        while (win.length && win[0] < t - 1000) win.shift();
        if (t - firedAt > 1000 && win.length) { const f = (win.length * 1000) / Math.max(1000, t - win[0] + dt); if (!runs[side].worst || f < runs[side].worst) runs[side].worst = f; }
      }
      if ((s && s.settled && t - firedAt > 2500) || t - firedAt > 45000) { collapsing = false; paint(); }
    }
    if (t - acc.t0 >= BUCKET) {
      const fps = (acc.frames * 1000) / acc.ms;
      points.push({ t, fps, side, boom: boomNext }); boomNext = false;
      while (points.length && points[0].t < t - SPAN) points.shift();
      fpsEl.textContent = fps.toFixed(0);
      acc = { ms: 0, frames: 0, t0: t };
      if (root.isConnected && !root.hidden) draw();
    }
  }
  requestAnimationFrame(frame);
  setInterval(() => { const s = now(); if (s && !busy && (s.mode === "gpu" || s.mode === "cpu") && s.mode !== side) side = s.mode; paint(); }, 1000);
  paint();
  return { root, blow, choose, resize, runs, points, get side() { return side; }, show(on) { root.hidden = !on; } };
}
