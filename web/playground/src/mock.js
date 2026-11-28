// A stand-in for the engine, behind ?mock: the same interface as the real bridge (web/js/player.js startGame,
// CONTRACT.md "The page bridge"), with an in-memory file system, a pretend hot reload and a 2D drawing of the scene.
// It exists so the page can be built and tested without the WebAssembly runtime, the compiler and a GPU.
//
// What it "compiles" is looked up, not compiled: mock-fixtures.json holds what the NATIVE compiler generated for the
// demo's files, the templates and every state the lessons lead to (tools/fixtures.mjs makes it, with the real
// messages of the real errors). A source it has never seen gets the nearest known output with a note saying so.
import { fieldsOfGlsl, kindOfGlsl, typesOf } from "./tidy.js";
import { parseScene } from "./scene-edit.js";

const hash = (s) => { let a = 0x811c9dc5, b = 0x1000193; for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 16777619); b = Math.imul(b ^ (s.charCodeAt(i) + i), 16777619); } return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0"); };
const NAME = "@@NAME@@";
const stem = (path) => path.slice(path.lastIndexOf("/") + 1).replace(/\.\w+$/, "");

// A file's key in the fixtures. Its class name (when it is the file's name) is taken out, so a template created under
// any name finds the output generated for the template.
export function fixtureKey(path, text) {
  const name = stem(path);
  const norm = String(text).replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+$/, "")).join("\n").trim();
  const own = typesOf(norm).length === 1 && typesOf(norm)[0].name === name;
  return { key: hash(own ? norm.replace(new RegExp(`\\b${name}\\b`, "g"), NAME) : norm), name: own ? name : null };
}
export const withName = (s, name) => (name ? String(s).replaceAll(NAME, name) : s);
export const withoutName = (s, name) => (name ? String(s).replace(new RegExp(`\\b${name}\\b`, "g"), NAME) : s);

const IN = 39.3700787;   // inches per metre: components see s&box space (inches, X forward, Y left, Z up)
const toSbox = (p) => [-p[2] * IN, -p[0] * IN, p[1] * IN];
const fromSbox = (p) => [-p[1] / IN, p[2] / IN, -p[0] / IN];

export async function startGame({ canvas, onStatus = () => {}, onLog = () => {} } = {}) {
  const q = new URLSearchParams(location.search);
  const slow = q.has("mockslow") ? 14 : 1;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms * slow));
  onStatus("Loading the compiler 3 / 40", 0.1, "compiler"); await wait(120);
  const fx = (await import("./mock-fixtures.json", { with: { type: "json" } })).default;
  onStatus("Loading the runtime", 0.04, "engine"); await wait(160);
  onStatus("Downloading 0.1 / 0.1 MB", 0.1, "download"); await wait(100);

  // ---- files
  const files = new Map();
  let clock = Date.now();
  const put = (path, text) => files.set(path, { text: String(text), mtime: ++clock });
  for (const [p, t] of Object.entries(fx.base.files)) put(p, t);
  const fs = {
    read: (path) => (files.has(path) ? files.get(path).text : null),
    write: (path, text) => { put(path, text); },
    remove: (path) => { files.delete(path); },
    list: (dir) => { const d = dir.replace(/\/+$/, "") + "/"; const names = new Set(); for (const p of files.keys()) if (p.startsWith(d)) names.add(p.slice(d.length).split("/")[0]); return [...names]; },
    // as web-build's bridge has it (not in the contract): how the page tells the newest cache folder
    stat: (path) => (files.has(path) ? { size: files.get(path).text.length, mtime: files.get(path).mtime, dir: false } : null),
  };

  // ---- the pretend compiler
  let live = new Map();        // type -> { name, file, kind, glsl, js, source, fields }
  let stamp = "";
  const sourcesStamp = () => [...files].filter(([p]) => p.startsWith("Code/") && p.endsWith(".gs")).map(([p, f]) => p + ":" + f.mtime).sort().join("|");
  const lastGood = new Map();  // path -> fixture entry

  function guessErrors(path, text) {
    // a source the fixtures don't know: only what a glance can tell (the real compiler is not here)
    const out = [];
    const lines = text.split("\n");
    let depth = 0, paren = 0;
    lines.forEach((raw, i) => {
      const l = raw.replace(/\/\/.*$/, "").replace(/"(\\.|[^"\\])*"/g, '""');
      if (/\b(while|do)\b\s*[({]/.test(l)) out.push({ file: path, line: i + 1, column: l.search(/\b(while|do)\b/) + 1, severity: "error", message: "while/do loops aren't allowed: GPU loops must be bounded. Use a for loop with a limit (for ( int i = 0; i < Max && condition; i++ ))" });
      for (const ch of l) { if (ch === "{") depth++; else if (ch === "}") depth--; else if (ch === "(") paren++; else if (ch === ")") paren--; }
      const t = l.trim();
      if (paren === 0 && t && /[\w)\]]$/.test(t) && !/^(public|private|protected|internal|if|else|for|foreach|using|namespace)\b/.test(t) && !/^\[/.test(t)
        && !/^(if|else|for|foreach)\b/.test((lines[i - 1] || "").trim()) && /^\s*\{?\s*$/.test(lines[i + 1] || "") === false && /^\s*[.+\-*\/?:&|]/.test(lines[i + 1] || "") === false)
        out.push({ file: path, line: i + 1, column: raw.replace(/\s+$/, "").length + 1, severity: "error", message: "; expected (CS1002)" });
    });
    if (depth !== 0) out.push({ file: path, line: lines.length, column: 1, severity: "error", message: depth > 0 ? "} expected (CS1513)" : "Type or namespace definition, or end-of-file expected (CS1022)" });
    return out;
  }

  // a source the fixtures don't know and that looks fine: a component with these fields, and a note instead of a body
  function standIn(path, text) {
    const prev = lastGood.get(path);
    const decl = typesOf(text).filter((t) => /^(Gpu|Cpu|Mixed)Component$/.test(t.base));
    return {
      types: decl.map((t) => {
        const kind = t.base === "CpuComponent" ? "cpu" : t.base === "MixedComponent" ? "mixed" : "gpu";
        const old = prev && prev.types.find((x) => x.name === t.name && x.kind === kind);
        const note = "// MOCK (?mock): this exact source is not among the pre-compiled ones, and the mock has no compiler.\n";
        if (old) return { ...old, glsl: old.glsl.replace(/(\/\/ Generated by GPU#[^\n]*\n)/, `$1${note}// What follows was generated from the last version of ${path} the mock knew.\n`), js: old.js ? note.replace("\n", " The JavaScript below is that version's.\n") + old.js : null };
        const fields = [...text.matchAll(/^\s*\[([^\]]+)\]\s*public\s+(\w+)\s+(\w+)\s*(?:\{[^}]*\})?\s*(?:=\s*([^;]+))?;/gm)].map((m) => {
          const ty = { float: "float", int: "int", bool: "bool", Vector3: "vec3", Vector2: "vec2", Vector4: "vec4", Color: "vec4", Angles: "vec3", Rotation: "vec4" }[m[2]] || "uint";
          const attrs = m[1].split(",").map((s) => s.trim()).map((a) => (a === "Cpu" ? "State, Cpu" : a.replace(/\s+/g, ""))).join(", ");
          return `[${attrs}] ${ty} ${m[3]}${m[4] && /^[-\d.]+f?$/.test(m[4].trim()) ? " = " + (+m[4].trim().replace(/f$/, "")).toFixed(1) : ""};`;
        });
        const head = (kind === "gpu" ? "" : `//@ ${kind}\n`) + `//@ title "${t.name}"\n// Generated by GPU# from ${path}: edit the .gs file, not this one.\n${note}`;
        return { name: t.name, kind, glsl: head + fields.join("\n") + "\n// (the generated functions would be here)\n",
          js: kind === "gpu" ? null : `// ---------------------------------------------------------------- ${t.name} (${path})\n${note}const ${t.name} = component("${t.name}", { /* ... */ }, { /* the generated functions would be here */ });` };
      }),
      diagnostics: [],
    };
  }

  function compile({ first = false } = {}) {
    const t0 = performance.now();
    const next = new Map();
    const diagnostics = [];
    for (const [path, f] of files) {
      if (!path.startsWith("Code/") || !path.endsWith(".gs")) continue;
      const { key, name } = fixtureKey(path, f.text);
      let entry = fx.entries[key];
      if (entry) entry = JSON.parse(withName(JSON.stringify(entry), name));
      else { const errors = guessErrors(path, f.text); entry = errors.length ? { types: [], diagnostics: errors } : standIn(path, f.text); }
      for (const d of entry.diagnostics || []) diagnostics.push({ ...d, file: path });
      if (!(entry.diagnostics || []).length) lastGood.set(path, entry);
      for (const t of entry.types || []) next.set(t.name, { ...t, file: path, source: f.text, fields: fieldsOfGlsl(t.glsl) });
    }
    // a reference to a component type that is not in the project (C#'s own error, as gsc reports it)
    if (!diagnostics.length) for (const [path, f] of files) {
      if (!path.startsWith("Code/") || !path.endsWith(".gs")) continue;
      f.text.split("\n").forEach((l, i) => { const m = /\[Property\]\s*public\s+([A-Z]\w+)\s+\w+\s*\{/.exec(l);
        if (m && !next.has(m[1]) && !/^(Vector[234]|Color|Angles|Rotation|Texture|GameObject|Rigidbody|Transform)$/.test(m[1]))
          diagnostics.push({ file: path, line: i + 1, column: l.indexOf(m[1]) + 1, severity: "error", message: `The type or namespace name '${m[1]}' could not be found (are you missing a using directive or an assembly reference?) (CS0246)` }); });
    }
    if (diagnostics.some((d) => d.severity === "error")) {
      const text = diagnostics.map((d) => `${d.file}:${d.line}${d.column ? ":" + d.column : ""}: ${d.severity}: ${d.message}`).join("\n");
      if (first) onLog(3, "module components: " + text);
      else onLog(3, "components: reload failed, previous version keeps running:\n" + text);
      return false;
    }
    const changed = [...next.values()].filter((t) => { const o = live.get(t.name); return !o || o.glsl !== t.glsl || o.source !== t.source; });
    const all = [...files].filter(([p]) => p.startsWith("Code/")).map(([p, f]) => p + f.text).sort().join("\n");
    const dir = `.sgpu/cache/gsharp/${hash(all)}/`;
    for (const t of next.values()) put(dir + t.name + ".glsl", t.glsl);
    put(dir + "manifest.json", JSON.stringify({ version: "gsharp-1", ok: true, types: [...next.values()].map((t) => ({ name: t.name, source: t.file })) }, null, 2));
    const cpu = [...next.values()].filter((t) => t.kind !== "gpu" && t.js).sort((a, b) => a.name.localeCompare(b.name));
    const js = cpu.length ? fx.jsHeader + cpu.map((t) => t.js).join("\n\n") + "\n" + fx.jsFooter : "";
    const cpuChanged = js !== (live.js || "");
    if (js) put(`.sgpu/cache/cpu/${hash(js)}/game.js`, js);
    // state is kept: fields with the same name and type keep their values, new ones get their defaults
    for (const inst of instances) { const t = next.get(inst.type); if (t) inst.values = initValues(t, inst.entity, inst.values); }
    live = next; live.js = js;
    for (const e of world) for (const c of e.components) if (!instances.some((i) => i.entity === e.id && i.type === c.type) && live.has(c.type)) instances.push(spawn(e, c));
    instances = instances.filter((i) => live.has(i.type));
    if (first) onLog(1, `components: ${next.size} type(s) from /game/Code`);
    else onLog(1, `components: reloaded ${Math.max(1, changed.length)} type(s)`);
    if (js && (cpuChanged || first)) onLog(1, `components: CPU components ready (${(performance.now() - t0 + 30).toFixed(0)} ms)`);
    return true;
  }

  // ---- the pretend scene
  let world = [];        // entities: { id, name, mesh, color, home (metres), pos, yaw, tint, components }
  let instances = [];    // { type, entity, values }
  let sceneText = fs.read("scene.json") || "{}";
  let time = 0, cpuMs = 0;

  const zero = (ty) => (/vec3/.test(ty) ? [0, 0, 0] : /vec4/.test(ty) ? [0, 0, 0, 0] : /vec2/.test(ty) ? [0, 0] : 0);
  function initValues(t, entityId, old = null) {
    const e = world.find((x) => x.id === entityId);
    const set = e ? (e.components.find((c) => c.type === t.name) || {}) : {};
    const v = {};
    for (const f of t.fields) {
      const m = new RegExp(`\\]\\s*${f.type}\\s+${f.name}\\s*=\\s*(-?[\\d.]+)`).exec(t.glsl);
      v[f.name] = old && f.name in old && typeof old[f.name] === typeof zero(f.type) ? old[f.name] : f.name in set ? set[f.name] : m ? +m[1] : zero(f.type);
    }
    if (old && "$started" in old) v.$started = old.$started;
    return v;
  }
  const spawn = (e, c) => ({ type: c.type, entity: e.id, values: initValues(live.get(c.type), e.id) });
  function loadScene(text) {
    const s = parseScene(text) || {};
    const mats = Object.fromEntries((s.materials || []).map((m) => [m.name, m.color || [0.8, 0.8, 0.8, 1]]));
    const meshes = Object.fromEntries((s.meshes || []).map((m) => [m.name, m]));
    world = (s.entities || []).map((e) => ({ id: e.id, name: e.name || "", mesh: meshes[e.mesh] || null, color: mats[e.material] || [0.8, 0.8, 0.8, 1],
      home: (e.position || [0, 0, 0]).slice(), pos: (e.position || [0, 0, 0]).slice(), yaw: 0, tint: null, components: e.components || [] }));
    instances = [];
    for (const e of world) for (const c of e.components) if (live.has(c.type)) instances.push(spawn(e, c));
    time = 0;
  }

  // what each demo component does, told by its fields (the mock runs no generated code)
  function step(dt) {
    time += dt;
    for (const inst of instances) {
      const v = inst.values, e = world.find((x) => x.id === inst.entity), src = live.get(inst.type).source;
      if (!e) continue;
      if (!v.$started) { v.$started = true; if ("Home" in v) v.Home = toSbox(e.home); if ("Direction" in v) v.Direction = 1; if ("Feet" in v) { v.Feet = toSbox(e.home); v.Eye = [v.StartPitch || 0, v.StartYaw || 0, 0]; } }
      const home = "Home" in v ? fromSbox(v.Home) : e.home;
      const side = (inches) => -inches / IN;      // Vector3.Left in metres along the scene's X
      if ("Tested" in v && "Full" in v) {
        // the Prime finder: the ramp and counters at made-up rates (the mock runs no generated code)
        v.Elapsed += dt;
        if (!(v.Full > 0)) { v.Work = 1; v.Idle = 1 / 60; if (v.Elapsed > 1) { v.Full = live.get(inst.type).kind === "cpu" ? 6 : 900; v.Elapsed = 0; } }
        else { v.Load = Math.min(v.Elapsed / v.RampSeconds, 1); v.Work = Math.max(1, v.Load * v.Full); }
        const count = Math.floor(v.Work);
        v.Tested += count; v.Primes += Math.round(count * 0.07); if (count) v.Largest = 1000001 + 2 * (v.Block * 1000 + (v.Tested % 1000));
        if (live.get(inst.type).kind === "cpu") cpuMs += 0.02 * v.Load;
        e.pos = [home[0], home[1] + v.Load * 1.0, home[2]];
      } else if ("Spun" in v && "Speed" in v) {
        const k = +((/FromYaw\(\s*Speed\s*\*\s*([\d.]+)f?\s*\*/.exec(src) || [])[1] || 1);
        e.yaw += v.Speed * k * dt; v.Spun += v.Speed * dt; v.Laps = Math.floor(v.Spun / 360);
      } else if ("Seen" in v) {
        const t = instances.find((i) => i.entity === v.Target && "Spun" in i.values);
        v.Seen = t ? t.values.Spun : 0;
        const laps = /Target\s*\.\s*Laps/.test(src) && t ? t.values.Laps % 4 : 0;
        e.pos = [home[0] + side(laps * 20), home[1] + ((v.Seen % 360) * 0.2) / IN, home[2]];
      } else if ("Reach" in v) {
        v.Phase += dt / v.Period; const turn = v.Phase * 6.2831853;
        v.Speed = /1(\.0)?f?\s*-\s*MathF\.Abs/.test(src) ? 1 - Math.abs(Math.cos(turn)) : Math.abs(Math.cos(turn));
        e.pos = [home[0] + side(v.Reach * Math.sin(turn)), home[1], home[2]];
        const hot = (/var hot = new Vector3\(\s*([\d.]+)f?,\s*([\d.]+)f?,\s*([\d.]+)f?/.exec(src) || []).slice(1).map(Number);
        const h = hot.length === 3 ? hot : [1, 0.45, 0.05], c = [0.2, 0.5, 1.8];
        e.tint = [0, 1, 2].map((i) => c[i] + (h[i] - c[i]) * v.Speed + h[i] * v.Speed * v.Speed * 1.5);
      } else if ("Lift" in v) {
        v.Phase += dt / v.Period; const turn = v.Phase * 6.2831853;
        v.Lift = 0.5 + 0.5 * Math.sin(turn);
        e.pos = [home[0] + side(v.Radius * Math.cos(turn)), home[1] + (v.Radius * v.Lift) / IN, home[2]];
        e.tint = [0.05 + 0.25 * v.Lift + 0.3 * v.Lift * v.Lift, 0.1 + 0.9 * v.Lift + v.Lift * v.Lift, 0.3 + 0.3 * v.Lift + 0.6 * v.Lift * v.Lift];
      } else if ("Stop" in v && "Stride" in v) {
        v.Timer += dt;
        if (v.Timer >= v.Wait) { v.Timer = 0; if (v.Stop + v.Direction >= v.Stops || v.Stop + v.Direction < 0) v.Direction = -v.Direction; v.Stop += v.Direction; }
        e.pos = [home[0] + side(v.Stop * v.Stride), home[1], home[2]];
      } else if ("Phase" in v && "Height" in v) {
        v.Phase = (v.Phase + dt / v.Period) % 1;
        const arc = /MathF\.Sin\(\s*Phase/.test(src) ? Math.sin(v.Phase * 6.2831853) : 4 * v.Phase * (1 - v.Phase);
        const sideways = /Home \+ Vector3\.Left \* \(/.test(src);
        e.pos = sideways ? [home[0] + side(v.Height * arc), home[1], home[2]] : [home[0], home[1] + (v.Height * arc) / IN, home[2]];
      }
    }
  }

  // ---- drawing: a fixed camera where the demo's stands, 2D shapes
  const ctx = canvas.getContext("2d");
  const eye = [0, 3.2, 8.5], pitch = Math.atan2(3.2 - 1.0, 8.5);
  function project(p, w, h) {
    const x = p[0] - eye[0], y0 = p[1] - eye[1], z0 = eye[2] - p[2];
    const y = y0 * Math.cos(pitch) + z0 * Math.sin(pitch), z = z0 * Math.cos(pitch) - y0 * Math.sin(pitch);
    if (z < 0.2) return null;
    const f = (h / 2) / Math.tan((50 * Math.PI) / 360);
    return [w / 2 + (x * f) / z, h / 2 - (y * f) / z, f / z, z];
  }
  const css = (c, k = 1) => `rgb(${[0, 1, 2].map((i) => Math.round(255 * Math.pow(Math.min(1, Math.max(0, c[i] * k)), 1 / 2.2))).join(",")})`;
  function draw() {
    const w = canvas.width, h = canvas.height;
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#5a86c4"); sky.addColorStop(0.5, "#c2d3e6"); sky.addColorStop(0.5, "#8d8f93"); sky.addColorStop(1, "#77797d");
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
    const floor = [[-15, 0, -15], [15, 0, -15], [15, 0, 7.5], [-15, 0, 7.5]].map((p) => project(p, w, h));
    if (floor.every(Boolean)) { ctx.fillStyle = "#a9abaf"; ctx.beginPath(); floor.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.fill(); }
    const shown = world.filter((e) => e.mesh && e.mesh.primitive !== "plane").map((e) => ({ e, p: project(e.pos, w, h) })).filter((x) => x.p).sort((a, b) => b.p[3] - a.p[3]);
    for (const { e } of shown) {   // shadows
      const g = project([e.pos[0] + 0.25, 0, e.pos[2] + 0.2], w, h); if (!g) continue;
      ctx.fillStyle = "rgba(0,0,0,0.28)"; ctx.beginPath(); ctx.ellipse(g[0], g[1], 0.7 * g[2], 0.24 * g[2], 0, 0, 7); ctx.fill();
    }
    for (const { e, p } of shown) {
      const col = e.tint || e.color, m = e.mesh;
      if (m.primitive === "sphere") {
        const r = (m.radius || 0.5) * p[2];
        const g = ctx.createRadialGradient(p[0] - r * 0.35, p[1] - r * 0.4, r * 0.1, p[0], p[1], r);
        g.addColorStop(0, css(col, 1.5)); g.addColorStop(1, css(col, 0.45));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 7); ctx.fill();
      } else if (m.primitive === "cylinder") {
        const r = (m.radius || 0.5) * p[2], hh = ((m.height || 1) / 2) * p[2];
        ctx.fillStyle = css(col, 0.7); ctx.fillRect(p[0] - r, p[1] - hh, 2 * r, 2 * hh);
        ctx.beginPath(); ctx.ellipse(p[0], p[1] + hh, r, r * 0.3, 0, 0, 7); ctx.fill();
        ctx.fillStyle = css(col, 1.2); ctx.beginPath(); ctx.ellipse(p[0], p[1] - hh, r, r * 0.3, 0, 0, 7); ctx.fill();
      } else {
        const s = (m.size || [1, 1, 1]).map((v) => v / 2), a = (e.yaw * Math.PI) / 180;
        const corner = (x, y, z) => project([e.pos[0] + x * Math.cos(a) + z * Math.sin(a), e.pos[1] + y, e.pos[2] - x * Math.sin(a) + z * Math.cos(a)], w, h);
        const faces = [[[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1], 1.25], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1], 0.85], [[1, -1, -1], [1, -1, 1], [1, 1, 1], [1, 1, -1], 0.6],
          [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1], 0.6], [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], 0.85]];
        const drawn = faces.map((f) => ({ pts: f.slice(0, 4).map((c) => corner(c[0] * s[0], c[1] * s[1], c[2] * s[2])), k: f[4] })).filter((f) => f.pts.every(Boolean))
          .sort((x, y) => y.pts.reduce((t, q) => t + q[3], 0) - x.pts.reduce((t, q) => t + q[3], 0));
        for (const f of drawn) { ctx.fillStyle = css(col, f.k); ctx.beginPath(); f.pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); ctx.fill(); }
      }
    }
    ctx.font = `${Math.max(11, Math.round(h / 60))}px ui-monospace, Menlo, monospace`;
    ctx.fillStyle = "rgba(0,0,0,0.6)"; ctx.textAlign = "right"; ctx.textBaseline = "top";
    ctx.fillText("mock engine (?mock): a 2D stand-in for the renderer", w - 10, 10);
  }

  // ---- start
  onStatus("Preparing shaders 0 / 6", 0.2, "shaders"); await wait(140);
  loadScene(sceneText);
  compile({ first: true });
  loadScene(sceneText);
  stamp = sourcesStamp();
  onStatus("Preparing shaders 6 / 6", 0.95, "shaders"); await wait(120);
  onStatus("Starting", 1, "start");

  const game = {
    mock: true, fs, frame: 0, fps: 60, stopped: false, name: "cpu-components",
    // as the real bridge: these enter the runtime between two frames and answer with a promise
    async setScene(text) { sceneText = String(text); put("scene.json", sceneText); loadScene(sceneText); },
    async reset() { loadScene(sceneText); },
    pause(on) { paused = !!on; },
    captureInput() {},
    lockPointer() {},
    resumeAudio() {},
    async dumpComponents() {
      return instances.map((i) => {
        const t = live.get(i.type), out = { type: i.type, entity: i.entity, alive: true, enabled: true, started: !!i.values.$started };
        for (const f of t.fields) out[f.name] = i.values[f.name];
        if (t.kind !== "gpu") { const e = world.find((x) => x.id === i.entity); Object.assign(out, { sgCpuPosition: toSbox(e ? e.pos : [0, 0, 0]), sgCpuRotation: [0, 0, 0, 1], sgCpuScale: [1, 1, 1], sgCpuMoved: 1, sgCpuStarted: t.kind === "mixed" ? 1 : 0 }); }
        return out;
      });
    },
    // as the real bridge: the WGSL of a type's programs by name; here a labelled stand-in
    wgsl(type) {
      const t = live.get(type);
      if (!t || t.kind === "cpu") return {};
      const programs = [...t.glsl.matchAll(/^(?:\[Draw\] )?\w+ (On\w+|Shade)\(/gm)].map((m) => m[1]).filter((n) => !/^OnCpu/.test(n));
      return Object.fromEntries(programs.map((n) => [`${type}.${n}`, `// MOCK (?mock): the real page shows here the WGSL that naga makes from the SPIR-V of ${type}.${n},\n// which is what the browser's WebGPU compiles.\n\n@compute @workgroup_size(64)\nfn main(@builtin(global_invocation_id) id: vec3<u32>) {\n    let instance = id.x;\n    // ${type}.${n} for this instance\n}\n`]));
    },
    mockUsage() { return { frame: game.frame, cpuMs, gpuMs: null, gpuExact: false }; },
    stop() { this.stopped = true; },
  };
  let paused = false, last = performance.now(), poll = 0, pending = 0;
  const tick = (now) => {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    const cw = Math.max(1, Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio || 1))), ch = Math.max(1, Math.round(canvas.clientHeight * Math.min(2, devicePixelRatio || 1)));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    // hot reload, as the components module does it: the files are polled every half second
    poll += dt;
    if (pending && now >= pending) { pending = 0; compile(); }
    if (poll >= 0.5) { poll = 0; const s = sourcesStamp(); if (s !== stamp) { stamp = s; pending = now + 180; } }
    if (!paused) step(dt);
    draw();
    game.frame++;
  };
  const raf = (now) => { if (game.stopped) return; requestAnimationFrame(raf); tick(now); };
  requestAnimationFrame(raf);
  // a hidden page gets no animation frames: the reload still has to happen (tests, background tabs)
  setInterval(() => { if (!game.stopped && performance.now() - last > 300) tick(performance.now()); }, 100);
  return game;
}
