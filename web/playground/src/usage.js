// The usage readout of the Prime finder demo: where the finders run, how far the load ramp is, what a frame costs,
// how many numbers are tested per second, and 90 seconds of history. Every number is measured: frames from the
// engine's frame counter, the CPU side's time around the engine's calls into the generated JavaScript, the GPU's time
// from the engine's timestamp queries, the counters from the components' own fields (read back from the GPU when
// that is where they live). What a page can't read (the machine's real CPU and GPU graphs) it says so.
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v); }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
const big = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + " billion" : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 1 : 2) + " million" : n >= 1e4 ? Math.round(n / 1000) + " thousand" : String(Math.round(n)));
const HISTORY = 90;      // seconds
const EVERY = 500;       // ms between samples

// host: { root, game, type ("PrimeFinder"), visible() -> bool, reset() }
export function createUsage(host) {
  const { root, game } = host;
  const samples = [];    // { t (s), kind, load, phase, fps, frameMs, cpuMs, gpuMs, testsPerSec, tested, primes, largest, work, full, instances }
  const marks = [];      // { t, text }: switches and resets
  let last = null, busy = false, t0 = performance.now();

  const v = {};
  const stat = (key, label, title) => el("div", { class: "stat", title }, el("b", { "data-v": key }, "–"), el("span", {}, label));
  root.replaceChildren(
    el("div", { class: "usage-top" },
      el("div", { class: "where", id: "usage-where" }, el("span", { class: "k" }, "–"), el("span", { class: "what" }, "")),
      el("button", { class: "small", id: "usage-reset", title: "Start the ramp again from nothing", onclick: () => api.restart("ramp restarted") }, "Restart the ramp")),
    el("div", { class: "ramp", role: "progressbar", "aria-label": "Load ramp", "aria-valuemin": "0", "aria-valuemax": "100" }, el("div", { class: "ramp-fill" }), el("span", { class: "ramp-text" }, "")),
    el("div", { class: "stats" },
      stat("tests", "numbers tested per second"),
      stat("fps", "frames per second"),
      stat("frame", "ms per frame", "From the engine's frame counter. At full load this is meant to be well over 16 ms: the work fills the frame.")),
    el("canvas", { class: "graph", id: "usage-graph", role: "img", "aria-label": "Frame time, GPU time and numbers tested per second over the last 90 seconds" }),
    el("div", { class: "legend" }, el("span", { class: "l-tests" }, "numbers tested per second"), el("span", { class: "l-frame" }, "ms per frame"), el("span", {}, el("i", { style: "display:inline-block;width:12px;height:3px;margin-right:5px;vertical-align:middle;background:#6cb6ff" }), "ms of GPU work per frame"), el("span", { class: "dim" }, "last 90 s \u00b7 the band below: orange on the CPU, blue on the GPU")),
    el("div", { class: "stats" },
      stat("cpu", "ms of CPU components per frame", "Time inside the engine's calls into the generated JavaScript, measured by the page."),
      stat("gpu", "ms of GPU work per frame", "The engine's own measurement (WebGPU timestamp queries) of a frame's GPU work."),
      stat("primes", "primes found"),
      stat("tested", "numbers tested"),
      stat("largest", "largest prime found")),
    el("p", { class: "dim usage-note" }, "A page can't read the machine's real load. Open Activity Monitor (macOS: Window, CPU History / GPU History) or Task Manager (Windows: Performance) and watch the CPU and GPU graphs climb with the ramp."),
    el("p", { class: "dim usage-note" }, "At full load a frame takes 40 to 50 ms on purpose: the finders take as much work as fits, and back off when frames get slower than that."),
  );
  for (const b of root.querySelectorAll("[data-v]")) v[b.dataset.v] = b;
  const set = (k, text) => { if (v[k].textContent !== text) { v[k].textContent = text; v[k].classList.toggle("words", /^[a-z]/.test(text)); } };
  const canvas = root.querySelector("canvas");

  function draw() {
    const dpr = Math.min(2, devicePixelRatio || 1), w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const c = canvas.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const now = samples.length ? samples[samples.length - 1].t : 0, from = now - HISTORY;
    const x = (t) => ((t - from) / HISTORY) * w;
    const shown = samples.filter((s) => s.t >= from);
    const maxTests = Math.max(1, ...shown.map((s) => s.testsPerSec)), maxMs = Math.max(60, ...shown.map((s) => s.frameMs || 0));
    c.font = "11px ui-monospace, Menlo, monospace"; c.textBaseline = "top";
    // where it ran: a band along the bottom, orange on the CPU, blue on the GPU
    for (let i = 1; i < shown.length; i++) { c.fillStyle = shown[i].kind === "cpu" ? "#ffb454" : "#6cb6ff"; c.fillRect(x(shown[i - 1].t), h - 4, Math.max(1, x(shown[i].t) - x(shown[i - 1].t)), 4); }
    c.strokeStyle = "#3c3c3c"; c.lineWidth = 1; c.fillStyle = "#a6a6a6";
    for (const ms of [16.7, 50]) { const y = h - 6 - (ms / maxMs) * (h - 22); c.beginPath(); c.setLineDash([3, 3]); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); c.setLineDash([]); c.fillText(ms + " ms", 4, y - 13); }
    const line = (get, max, colour, fill) => {
      if (shown.length < 2) return;
      c.beginPath();
      shown.forEach((s, i) => { const px = x(s.t), py = h - 6 - (Math.min(max, get(s)) / max) * (h - 22); if (i) c.lineTo(px, py); else c.moveTo(px, py); });
      if (fill) { c.lineTo(x(shown[shown.length - 1].t), h - 6); c.lineTo(x(shown[0].t), h - 6); c.closePath(); c.fillStyle = fill; c.fill(); }
      else { c.strokeStyle = colour; c.lineWidth = 1.5; c.stroke(); }
    };
    line((s) => s.testsPerSec, maxTests, "", "#89d18555");
    line((s) => s.testsPerSec, maxTests, "#89d185");
    line((s) => s.frameMs || 0, maxMs, "#f0d9b0");
    line((s) => s.gpuMs || 0, maxMs, "#6cb6ff");
    c.fillStyle = "#89d185"; c.textAlign = "right"; c.fillText("top: " + big(maxTests) + " / s", w - 4, 2); c.textAlign = "left";
    c.fillStyle = "#d4d4d4";
    for (const m of marks) if (m.t >= from) { const px = x(m.t); c.strokeStyle = "#d4d4d4"; c.beginPath(); c.moveTo(px, 14); c.lineTo(px, h - 6); c.stroke(); c.fillText(m.text, Math.min(px + 3, w - 90), 16); }
  }

  async function sample() {
    if (busy) return;
    busy = true;
    try {
      const now = performance.now();
      const kind = game.outputs().kind(host.type);
      const dump = (await game.componentsNow()).filter((c) => c.type === host.type);
      const u = game.usage();
      const sum = (k) => dump.reduce((a, c) => a + (+c[k] || 0), 0);
      const one = dump[0] || {};
      const cur = { now, frame: u.frame, cpuMs: u.cpuMs, tested: sum("Tested") };
      if (last && cur.frame > last.frame && cur.tested >= last.tested) {
        const dt = (cur.now - last.now) / 1000, frames = cur.frame - last.frame;
        const s = { t: (now - t0) / 1000, kind, load: +one.Load || 0, phase: !dump.length ? "none" : !(one.Full > 0) ? "measuring" : one.Load >= 1 ? "full" : "ramp",
          elapsed: +one.Elapsed || 0, ramp: +one.RampSeconds || 60, fps: frames / dt, frameMs: (dt * 1000) / frames,
          cpuMs: kind === "cpu" ? (cur.cpuMs - last.cpuMs) / frames : 0, gpuMs: u.gpuMs, gpuExact: u.gpuExact,
          testsPerSec: (cur.tested - last.tested) / dt, tested: cur.tested, primes: sum("Primes"), largest: dump.reduce((a, c) => Math.max(a, c.Largest || 0), 0),
          work: +one.Work || 0, full: +one.Full || 0, instances: dump.length };
        samples.push(s);
        while (samples.length && samples[0].t < s.t - HISTORY - 5) samples.shift();
        if (host.visible()) show(s);
      }
      last = cur;
    } catch { /* the engine is between two states (a reload, a reset): the next sample */ } finally { busy = false; }
  }

  function show(s) {
    const where = root.querySelector("#usage-where");
    where.className = "where " + (s.kind || "");
    where.querySelector(".k").className = "k " + (s.kind || "");
    where.querySelector(".k").textContent = s.kind === "cpu" ? "CPU" : s.kind === "gpu" ? "GPU" : "–";
    where.querySelector(".what").textContent = s.kind === "cpu" ? `${s.instances} finders, one after another, in JavaScript (natively C++)` : s.kind === "gpu" ? `${s.instances} finders at once, one GPU thread each` : "";
    const pct = Math.round(s.load * 100);
    const ramp = root.querySelector(".ramp");
    ramp.setAttribute("aria-valuenow", String(pct));
    ramp.querySelector(".ramp-fill").style.width = pct + "%";
    ramp.querySelector(".ramp-text").textContent = s.phase === "measuring" ? "measuring what this machine can do..." : s.phase === "full" ? `load 100 %: full (${Math.round(s.elapsed)} s)` : `load ${pct} %  ·  ${Math.round(Math.min(s.elapsed, s.ramp))} of ${Math.round(s.ramp)} s`;
    set("tests", big(s.testsPerSec));
    set("fps", s.fps.toFixed(0));
    set("frame", s.frameMs.toFixed(1));
    set("cpu", s.kind === "cpu" ? s.cpuMs.toFixed(1) : "0");
    set("gpu", s.gpuMs == null ? "not available" : s.gpuMs.toFixed(1) + (s.gpuExact ? "" : " (est.)"));
    v.gpu.parentElement.title = s.gpuMs == null ? "This browser gives the engine no GPU timing." : s.gpuExact ? "The engine's measurement (WebGPU timestamp queries) of a frame's GPU work." : "No timestamp queries in this browser: the time from submitting a frame's GPU work to its completion.";
    set("primes", big(s.primes));
    set("tested", big(s.tested));
    set("largest", s.largest ? s.largest.toLocaleString("en") : "–");
    draw();
  }

  const api = {
    samples, marks,
    // a fresh ramp: the scene starts over, so every finder measures and climbs again
    async restart(text) {
      marks.push({ t: (performance.now() - t0) / 1000, text });
      last = null;
      try { await host.reset(); } catch { }
    },
    mark(text) { marks.push({ t: (performance.now() - t0) / 1000, text }); },
    redraw() { if (samples.length) show(samples[samples.length - 1]); },
  };
  setInterval(sample, EVERY);
  return api;
}
