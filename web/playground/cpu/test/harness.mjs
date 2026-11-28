// harness.mjs — the runtime's side of CPU components, in node: what comp_module.c's cpu_run does around the calls
// (the instance records, the frame block, start flags, the transform fields), so the generated JavaScript can be
// run without a browser and compared with the native player's --dump-components.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { translate } from "../translate.js";
import { createLib, instantiate, FRAME, RECORD } from "../lib.js";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const NATIVE = path.resolve(HERE, "..", "..", "..", "..");
export const OUT = path.join(HERE, "out");
export const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const f32 = Math.fround;

const SIZES = { float: 1, int: 1, uint: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4, ivec2: 2, ivec3: 3, ivec4: 4, uvec2: 2, uvec3: 3, uvec4: 4 };
const newest = (dir) => fs.readdirSync(dir).map((n) => path.join(dir, n)).filter((p) => fs.statSync(p).isDirectory())
  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];

/** A copy of a project run in the native player, headless: its component dump, and the C++ it compiled for the CPU side. */
export function runNative(project, name, ticks, { edit } = {}) {
  const dir = path.join(OUT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(project, "Code"), path.join(dir, "Code"), { recursive: true });
  fs.copyFileSync(path.join(project, "scene.json"), path.join(dir, "scene.json"));
  if (edit) edit(dir);
  const dump = path.join(OUT, name + ".native.json");
  const r = spawnSync(PLAYER, [dir, "--tools", path.join(NATIVE, ".toolchain"), "--headless", "--frames", String(ticks), "--dt", "0.0166667",
    "--width", "320", "--height", "180", "--dump-components", dump], { encoding: "utf8" });
  const log = (r.stdout || "") + (r.stderr || "");
  if (!/SGPU_RESULT/.test(log) || !fs.existsSync(dump) || /didn't build|\berror:/.test(log)) throw new Error(`${name}: the native player failed\n${log}`);
  const cpuDir = newest(path.join(dir, ".sgpu", "cache", "cpu"));
  return { dir, dump: JSON.parse(fs.readFileSync(dump, "utf8")), source: fs.readFileSync(path.join(cpuDir, "game.cpp"), "utf8") };
}

/** The field lines of a component's GLSL: [State] vec3 Home;  [Property, Range(0.0, 1.0)] float Speed = 0.5; */
function declaredFields(dir, typeName) {
  let text = null;
  const hand = path.join(dir, "Code", typeName + ".glsl");
  if (fs.existsSync(hand)) text = fs.readFileSync(hand, "utf8");
  else {
    const g = path.join(dir, ".sgpu", "cache", "gsharp");
    if (fs.existsSync(g)) { const p = path.join(newest(g), typeName + ".glsl"); if (fs.existsSync(p)) text = fs.readFileSync(p, "utf8"); }
  }
  const out = {};
  if (!text) return out;
  for (const m of text.matchAll(/^\[([^\]]*(?:\([^)]*\)[^\]]*)*)\]\s*(\w+)\s+(\w+)(?:\[(\d+)\])?\s*(?:=\s*([^;]+))?;/gm)) {
    const init = m[5] ? [...m[5].matchAll(/-?\d+\.?\d*(?:[eE][-+]?\d+)?|true|false/g)].map((x) => (x[0] === "true" ? 1 : x[0] === "false" ? 0 : Number(x[0]))) : null;
    out[m[3]] = { attributes: m[1], type: m[2], length: m[4] ? Number(m[4]) : 0, init: init && /^\s*[a-z]*vec\d\(/.test(m[5]) ? init.slice(1) : init };
  }
  return out;
}

/**
 * The project's CPU components run for `ticks` fixed ticks through the generated JavaScript.
 * feed(type, instance, tick): called before each instance's tick (to stand in for a mixed component's GPU side).
 * Returns { instances: [{ type, entity, ...fields }], js, translated }.
 */
export function runJs(dir, source, ticks, { feed, options = {}, keys } = {}) {
  const translated = translate(source, options);
  const scene = JSON.parse(fs.readFileSync(path.join(dir, "scene.json"), "utf8"));
  const buffer = new ArrayBuffer(1 << 20);
  const F32 = new Float32Array(buffer), I32 = new Int32Array(buffer), U32 = new Uint32Array(buffer), U8 = new Uint8Array(buffer);
  const logs = [];
  const sg = createLib({ memory: () => buffer, log: (t) => logs.push(t) });
  const entries = instantiate(translated.js, sg);
  const framePtr = 1024, keysPtr = 2048;
  if (keys) U8.set(keys, keysPtr);
  let heap = 8192;

  const put = (ptr, type, values) => {
    const view = type[0] === "i" ? I32 : type[0] === "u" || type === "bool" ? U32 : F32;
    for (let i = 0; i < SIZES[type]; i++) view[(ptr >> 2) + i] = values[i] ?? 0;
  };
  const get = (ptr, type) => {
    const view = type[0] === "i" ? I32 : type[0] === "u" || type === "bool" ? U32 : F32;
    const v = Array.from({ length: SIZES[type] }, (_, i) => view[(ptr >> 2) + i]);
    return type === "bool" ? v[0] !== 0 : v.length === 1 ? v[0] : v;
  };

  const types = translated.types.map((t) => {
    const declared = declaredFields(dir, t.name);
    for (const f of t.fields) if (f.length < 0 && declared[f.name]) f.length = declared[f.name].length;   // game.cpp doesn't say an array's length
    const end = Math.max(...t.fields.map((f) => f.offset + SIZES[f.type] * 4 * Math.max(1, f.length)));
    const size = (end + 15) & ~15;
    const mixed = Object.values(t.events).some((fn) => fn.startsWith("OnCpu"));
    const field = (n) => t.fields.find((f) => f.name === n);
    const instances = [];
    for (const e of scene.entities || []) for (const c of e.components || []) {
      if (c.type !== t.name) continue;
      const ptr = heap;
      heap += size;
      U32[ptr >> 2] = e.id;
      U32[(ptr + RECORD.flags) >> 2] = RECORD.ALIVE | RECORD.ENABLED;
      for (const f of t.fields) {
        const d = declared[f.name];
        let v = d && d.init;
        if (c[f.name] !== undefined) v = [].concat(c[f.name]).map(Number);
        if (v && !f.length) put(ptr + f.offset, f.type, v);
      }
      // the transform in s&box space (cpu_transform_from_scene)
      const p = e.position || [0, 0, 0], q = e.rotation || [0, 0, 0, 1], s = e.scale || [1, 1, 1];
      const inch = f32(0.0254);
      const xf = [f32(-f32(p[2]) / inch), f32(-f32(p[0]) / inch), f32(f32(p[1]) / inch), -f32(q[2]), -f32(q[0]), f32(q[1]), f32(q[3]), f32(s[2]), f32(s[0]), f32(s[1])];
      instances.push({ ptr, entity: e.id, xf });
    }
    return { ...t, size, mixed, declared, instances, field };
  });

  const tickDelta = 1 / 60;
  for (let tick = 0; tick < ticks; tick++) {
    F32.fill(0, framePtr >> 2, (framePtr + FRAME.size) >> 2);
    F32[(framePtr + FRAME.time) >> 2] = tick * tickDelta;
    F32[(framePtr + FRAME.delta) >> 2] = tickDelta;
    F32[(framePtr + FRAME.tickDelta) >> 2] = tickDelta;
    F32[(framePtr + FRAME.frameDelta) >> 2] = tickDelta;
    I32[(framePtr + FRAME.tick) >> 2] = tick;
    I32[(framePtr + FRAME.frame) >> 2] = tick;
    I32[(framePtr + FRAME.isTick) >> 2] = 1;
    U32[(framePtr + FRAME.keys) >> 2] = keysPtr;
    for (const t of types) {
      const run = entries[`sgcpu_${t.name}_OnFixedUpdate`], start = entries[`sgcpu_${t.name}_OnStart`];
      const started = t.field("sgCpuStarted"), fp = t.field("sgCpuPosition"), fr = t.field("sgCpuRotation"), fs_ = t.field("sgCpuScale"), fm = t.field("sgCpuMoved");
      t.instances.forEach((inst, index) => {
        const d = inst.ptr;
        if (feed) feed(t, { ...inst, put: (name, v) => put(d + t.field(name).offset, t.field(name).type, [].concat(v)) }, tick);
        let flags = U32[(d + RECORD.flags) >> 2];
        const starting = t.mixed ? I32[(d + started.offset) >> 2] === 0 : !(flags & RECORD.STARTED);
        if (!run && !starting) return;
        F32.set(inst.xf.slice(0, 3), (framePtr + FRAME.position) >> 2);
        F32[((framePtr + FRAME.position) >> 2) + 3] = 0;
        F32.set(inst.xf.slice(3, 7), (framePtr + FRAME.rotation) >> 2);
        F32.set(inst.xf.slice(7, 10), (framePtr + FRAME.scale) >> 2);
        F32[((framePtr + FRAME.scale) >> 2) + 3] = 0;
        U32[(framePtr + FRAME.entity) >> 2] = inst.entity;
        U32[(framePtr + FRAME.index) >> 2] = index;
        I32[(framePtr + FRAME.enabled) >> 2] = 1;
        if (starting) {
          if (start) start(framePtr, d, 1);
          if (t.mixed) I32[(d + started.offset) >> 2] = 1; else flags |= RECORD.STARTED;
        }
        if (run) run(framePtr, d, 1);
        if (!t.mixed) {
          if (!I32[(framePtr + FRAME.enabled) >> 2]) flags &= ~RECORD.ENABLED;
          U32[(d + RECORD.flags) >> 2] = flags;
        }
        const now = [...F32.subarray((framePtr + FRAME.position) >> 2, ((framePtr + FRAME.position) >> 2) + 3),
          ...F32.subarray((framePtr + FRAME.rotation) >> 2, ((framePtr + FRAME.rotation) >> 2) + 4),
          ...F32.subarray((framePtr + FRAME.scale) >> 2, ((framePtr + FRAME.scale) >> 2) + 3)];
        if (now.some((v, i) => !Object.is(v, inst.xf[i])) && fp && fr && fs_ && fm) {   // memcmp
          // which parts this run wrote, as src/components/comp_module.c: 1 position, 2 rotation, 4 scale (kept)
          const diff = (a, b) => now.slice(a, b).some((v, i) => !Object.is(v, inst.xf[a + i]));
          const moved = I32[(d + fm.offset) >> 2] | (diff(0, 3) ? 1 : 0) | (diff(3, 7) ? 2 : 0) | (diff(7, 10) ? 4 : 0);
          inst.xf = now;
          put(d + fp.offset, "vec3", now.slice(0, 3));
          put(d + fr.offset, "vec4", now.slice(3, 7));
          put(d + fs_.offset, "vec3", now.slice(7, 10));
          I32[(d + fm.offset) >> 2] = moved;
        }
      });
    }
  }

  const instances = [];
  for (const t of types) for (const inst of t.instances) {
    const o = { type: t.name, entity: inst.entity };
    for (const f of t.fields) o[f.name] = f.length > 0 ? Array.from({ length: f.length }, (_, i) => get(inst.ptr + f.offset + i * SIZES[f.type] * 4, f.type)) : get(inst.ptr + f.offset, f.type);
    instances.push(o);
  }
  return { instances, types, translated, logs };
}

const bits = new Float32Array(1), ibits = new Int32Array(bits.buffer);
const order = (x) => { bits[0] = x; const i = ibits[0]; return i < 0 ? -(i & 0x7fffffff) : i; };
/** How far apart two float32 values are: { abs, ulps (float32 steps between them) }. */
export function distance(a, b) {
  if (Object.is(a, b) || a === b) return { abs: 0, ulps: 0 };
  if (a !== a || b !== b) return { abs: Infinity, ulps: Infinity };
  return { abs: Math.abs(a - b), ulps: Math.abs(order(a) - order(b)) };
}

/**
 * Native dump against the JS run, field by field. owned(type, fieldName, declared): compare this field?
 * Returns rows { type, field, kind, abs, ulps, native, js } with each field's largest difference over its instances and components.
 */
export function compare(nativeDump, js, { skip = () => false } = {}) {
  const rows = [];
  for (const t of js.types) {
    for (const f of t.fields) {
      if (skip(t, f)) continue;
      const row = { type: t.name, field: f.name, kind: f.type + (f.length ? `[${f.length}]` : ""), abs: 0, ulps: 0, native: null, js: null, instances: 0 };
      for (const inst of js.instances.filter((i) => i.type === t.name)) {
        const nat = nativeDump.find((n) => n.type === t.name && n.entity === inst.entity);
        if (!nat || nat[f.name] === undefined) { row.abs = row.ulps = Infinity; row.native = "missing"; continue; }
        row.instances++;
        const a = [].concat(nat[f.name]).flat().map(Number), b = [].concat(inst[f.name]).flat().map(Number);
        for (let i = 0; i < Math.max(a.length, b.length); i++) {
          const d = f.type.includes("vec") && f.type[0] !== "v" || f.type === "int" || f.type === "uint" || f.type === "bool"
            ? { abs: Math.abs(a[i] - b[i]), ulps: a[i] === b[i] ? 0 : Infinity } : distance(f32(a[i]), f32(b[i]));
          if (d.ulps > row.ulps || d.abs > row.abs || row.native === null) { row.native = a[i]; row.js = b[i]; }
          row.abs = Math.max(row.abs, d.abs); row.ulps = Math.max(row.ulps, d.ulps);
        }
      }
      rows.push(row);
    }
  }
  return rows;
}

export function table(rows) {
  const lines = rows.map((r) => `  ${(r.type + "." + r.field).padEnd(28)} ${r.kind.padEnd(9)} ${r.ulps === 0 ? "same bits".padEnd(22) : (`${r.ulps} ulp`.padEnd(10) + ` ${r.abs.toExponential(2)}`).padEnd(22)} ${r.ulps === 0 ? "" : `native ${r.native}  js ${r.js}`}`);
  return lines.join("\n");
}
