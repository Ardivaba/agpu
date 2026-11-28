#!/usr/bin/env node
// The translator and the library on their own (no native player, no browser):
//
//   node web/playground/cpu/test/unit.test.mjs
//
// Each case is a few lines of component GLSL run through translate.js + lib.js on a record in an ArrayBuffer, and the
// record's fields compared with values worked out here.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { translate, translatePieces, parseGenerated, TranslateError, sourceOf, libraryNames as needed } from "../translate.js";
import { createLib, instantiate, libraryNames, FRAME } from "../lib.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const f32 = Math.fround;
let failed = 0, passed = 0;
const same = (a, b) => (Array.isArray(a) ? Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]))
  : a && typeof a === "object" ? JSON.stringify(a) === JSON.stringify(b) : Object.is(a, b) || a === b);
function check(name, got, want) {
  if (same(got, want)) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n   got  ${JSON.stringify(got)}\n   want ${JSON.stringify(want)}`);
}
function throws(name, fn, pattern) {
  try { fn(); } catch (e) {
    if (e instanceof TranslateError && pattern.test(e.message)) { passed++; return; }
    failed++; console.log(`FAIL ${name}: the error is\n   ${e.message}\n   and ${pattern} is expected`); return;
  }
  failed++; console.log(`FAIL ${name}: no error`);
}

// the record every case writes its results into
const FIELDS = [];
{
  let offset = 16;
  const add = (name, type, n, length = 0) => { FIELDS.push({ name, type, offset, length }); offset += n * 4 * Math.max(1, length); };
  for (let i = 0; i < 8; i++) add("F" + i, "float", 1);
  for (let i = 0; i < 8; i++) add("I" + i, "int", 1);
  for (let i = 0; i < 4; i++) add("U" + i, "uint", 1);
  for (let i = 0; i < 4; i++) add("B" + i, "bool", 1);
  for (let i = 0; i < 4; i++) add("V" + i, "vec4", 4);
  add("P", "vec3", 4); add("Q", "vec2", 2); add("IV", "ivec3", 4); add("A", "float", 1, 8); add("AV", "vec2", 2, 4);
}
const SIZE = 512;

/** code: component GLSL with void Run(); returns the record's fields after one call (more: calls), and the pieces of the run. */
function run(code, { calls = 1, options = {}, frame = {}, records = 1, file = "Code/Test.glsl" } = {}) {
  const t = translatePieces([{ name: "Test", file, fields: FIELDS, events: { OnFixedUpdate: "Run" }, code, size: SIZE }], options);
  const buffer = new ArrayBuffer(65536);
  const F = new Float32Array(buffer), I = new Int32Array(buffer), U = new Uint32Array(buffer);
  const logs = [];
  const sg = createLib({ memory: () => buffer, log: (x) => logs.push(x) });
  const entries = instantiate(t.js, sg);
  const framePtr = 256, base = 4096;
  F[(framePtr + FRAME.delta) >> 2] = 1 / 60;
  F.set([1, 2, 3], (framePtr + FRAME.position) >> 2);
  F.set([0, 0, 0, 1], (framePtr + FRAME.rotation) >> 2);
  F.set([1, 1, 1], (framePtr + FRAME.scale) >> 2);
  for (const [k, v] of Object.entries(frame)) (Number.isInteger(v) && k !== "time" ? I : F)[(framePtr + FRAME[k]) >> 2] = v;
  for (let c = 0; c < calls; c++) entries.sgcpu_Test_OnFixedUpdate(framePtr, base, records);
  const read = (ptr) => {
    const o = {};
    for (const f of FIELDS) {
      const n = { float: 1, int: 1, uint: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4, ivec3: 3 }[f.type];
      const view = f.type === "float" || f.type.startsWith("vec") ? F : f.type === "int" || f.type === "ivec3" ? I : U;
      const one = (p) => { const v = Array.from(view.subarray(p >> 2, (p >> 2) + n)); return f.type === "bool" ? v[0] !== 0 : n === 1 ? v[0] : v; };
      o[f.name] = f.length ? Array.from({ length: f.length }, (_, i) => one(ptr + f.offset + i * n * 4)) : one(ptr + f.offset);
    }
    return o;
  };
  const out = read(base);
  out.$ = { js: t.js, map: t.map, logs, all: Array.from({ length: records }, (_, i) => read(base + i * SIZE)), frame: { position: Array.from(F.subarray((framePtr + 32) >> 2, ((framePtr + 32) >> 2) + 3)), enabled: I[(framePtr + 88) >> 2] } };
  return out;
}

// ------------------------------------------------------------------ the library and the translator agree

{
  const have = new Set(libraryNames());
  check("every name the translator can write is in lib.js", needed().filter((n) => !have.has(n)), []);
}

// ------------------------------------------------------------------ float32

{
  const r = run(`void Run() {
    float a = 0.1, b = 0.2;
    F0 = a + b;                      // float32 addition, not double
    float c = a + b;
    F1 = c * 3.0 - 0.9;              // the intermediate is a float32 too
    F2 = 1.0 / 3.0;
    F3 = 16777216.0 + 1.0;           // 2^24 + 1 is not a float
    float big = 16777216.0;
    I0 = (big + 1.0 == big) ? 1 : 0;
    F4 = float(16777217);            // an int that is not a float32 rounds
    F5 = 1e-3; F6 = .5; F7 = -2.5e2;
  }`);
  const a = f32(0.1), b = f32(0.2), c = f32(a + b);
  check("float: 0.1 + 0.2 is the float32 sum", r.F0, c);
  check("float: a local keeps float32", r.F1, f32(c * 3 - f32(0.9)));
  check("float: division", r.F2, f32(1 / 3));
  check("float: 2^24 + 1", r.F3, 16777216);
  check("float: compare after rounding", r.I0, 1);
  check("float: int to float rounds", r.F4, 16777216);
  check("float: literal forms", [r.F5, r.F6, r.F7], [f32(1e-3), 0.5, -250]);
}
{
  // a product feeding an add is fused (native arm64), or not (contract: false)
  const code = `void Run() { float a = 1.0000001, b = 1.0000001, c = -1.0000002; F0 = a * b + c; float p = a * b; F1 = p + c; F2 = c + a * b; F3 = -(a * b) + c; F4 = c; F4 += a * b; }`;
  const a = f32(1.0000001), c = f32(-1.0000002);
  const fused = f32(a * a + c), plain = f32(f32(a * a) + c);
  const r = run(code), n = run(code, { options: { contract: false } });
  check("fused multiply-add differs from the two-step result here", fused !== plain, true);
  check("contract: a * b + c is one operation", [r.F0, r.F2, r.F4], [fused, fused, fused]);
  check("contract: a product in a variable is not fused", r.F1, plain);
  check("contract: -(a * b) + c is not fused", r.F3, f32(-f32(a * a) + c));
  check("no contract: every product rounds", [n.F0, n.F1, n.F2, n.F4], [plain, plain, plain, plain]);
}

// ------------------------------------------------------------------ whole numbers

{
  const r = run(`void Run() {
    int big = 2147483647;
    I0 = big + 1;                    // wraps
    I1 = -7 / 2; I2 = -7 % 2; I3 = 7 / -2;
    int m = 65536;
    I4 = m * m;                      // wraps to 0
    I5 = 123456789 * 1000;           // needs imul: the double product is not exact
    I6 = 1 << 31;
    I7 = (-16) >> 2;
    uint u = 0u;
    U0 = u - 1u;                     // wraps to 2^32 - 1
    U1 = 0x80000000u >> 4;           // logical shift
    U2 = 0xffffffffu * 0xffffffffu;
    U3 = (0xf0f0f0f0u ^ 0xffffffffu) + uint(-1) + ~0u;
  }`);
  check("int: wrap on overflow", r.I0, -2147483648);
  check("int: division and remainder truncate towards zero", [r.I1, r.I2, r.I3], [-3, -1, -3]);
  check("int: multiplication wraps", [r.I4, r.I5], [0, Math.imul(123456789, 1000)]);
  check("int: shifts", [r.I6, r.I7], [-2147483648, -4]);
  check("uint: wraps", r.U0, 4294967295);
  check("uint: shift right is logical", r.U1, 0x08000000);
  check("uint: multiplication wraps", r.U2, 1);
  check("uint: xor, conversion, not", r.U3, (0x0f0f0f0f + 4294967295 + 4294967295) >>> 0);
}
{
  const r = run(`void Run() {
    int i = 5; uint u = 7u; float f = 2.75;
    F0 = i / 2;                      // whole-number division, then to float
    F1 = float(i) / 2.0;
    F2 = i * f;                      // int to float
    I0 = int(f); I1 = int(-f); I2 = int(1e20); I3 = int(u) - 10;
    U0 = uint(f); U1 = uint(i) + u; U2 = uint(-1.0);
    B0 = bool(i); B1 = i > 4 && u < 8u; B2 = !(f > 2.0) || i == 5; B3 = (i != 5) ^^ true;
    int j = i++; int k = ++i; I4 = j * 100 + k * 10 + i;
    I5 = i--; I5 += i; I6 = -i; I7 = abs(-9) + min(3, -4) + max(2, 8) + clamp(50, 0, 10) + sign(-3);
  }`);
  check("int / int, then float", [r.F0, r.F1, r.F2], [2, 2.5, 13.75]);
  check("float to int truncates (and saturates)", [r.I0, r.I1, r.I2, r.I3], [2, -2, 2147483647, -3]);
  check("to uint", [r.U0, r.U1, r.U2], [2, 12, 0]);
  check("bool", [r.B0, r.B1, r.B2, r.B3], [true, true, true, true]);
  check("++ and -- as values", [r.I4, r.I5, r.I6], [577, 13, -6]);
  check("whole-number built-ins", r.I7, 9 - 4 + 8 + 10 - 1);
}

// ------------------------------------------------------------------ vectors: operators, constructors, swizzles, values

{
  const r = run(`void Run() {
    vec3 a = vec3(1.0, 2.0, 3.0), b = vec3(0.5);
    V0 = vec4(a + b, 1.0);
    V1 = vec4(a * b - 2.0 * a, dot(a, b));
    V2 = vec4(a.zy, a.x / 4.0, length(vec2(3.0, 4.0)));
    V3 = vec4(vec2(1.0, 2.0), vec2(3.0, 4.0)).wzyx + vec4(a, 0.0).xxyz;
    P = -a / vec3(2.0, 4.0, 8.0) + 1.0;
    Q = vec2(vec4(9.0, 8.0, 7.0, 6.0));
    IV = ivec3(a * 2.5) + ivec3(1, -2, 3) - ivec3(1);
    F0 = a[1] + a.b + V0.a;
    B0 = a == vec3(1.0, 2.0, 3.0); B1 = a != b;
  }`);
  check("vec + vec", r.V0, [1.5, 2.5, 3.5, 1]);
  check("vec * vec, scalar * vec, dot", r.V1, [-1.5, -3, -4.5, 3]);
  check("swizzle read, length", r.V2, [3, 2, 0.25, 5]);
  check("constructors of vectors, long swizzles", r.V3, [5, 4, 4, 4]);
  check("negation, vec / vec, vec + scalar", r.P, [0.5, 0.5, 0.625]);
  check("a shorter vector from a longer one", r.Q, [9, 8]);
  check("ivec3 from vec3 and whole-number vectors", r.IV, [2, 2, 9]);
  check("components by index and by colour name", r.F0, 2 + 3 + 1);
  check("vector equality", [r.B0, r.B1], [true, true]);
}
{
  // swizzle writes: on locals (in place), on fields (read, change, write back), compound, a swizzle of a swizzle
  const r = run(`void Run() {
    vec4 v = vec4(1.0, 2.0, 3.0, 4.0);
    v.x = 10.0;
    v.zw = vec2(30.0, 40.0);
    v.yx = v.xy;                       // both read before either is written
    V0 = v;
    V1 = vec4(1.0, 2.0, 3.0, 4.0);
    V1.z = 9.0;
    V1.xy += vec2(0.5, 0.25);
    V1.w *= 2.0;
    V2 = vec4(0.0);
    V2.wzyx = vec4(1.0, 2.0, 3.0, 4.0);
    V2.xyz.yz = vec2(7.0, 8.0);        // a swizzle of a swizzle
    P = vec3(1.0, 2.0, 3.0);
    P.z -= 0.5; P.x++; P[1] = 5.0;
    Position.y = 42.0;                 // the frame block
    Position.xz *= 2.0;
    IV = ivec3(1, 2, 3); IV.y = 7; IV.xz = IV.zx;
    A[3] = 1.5; A[3] += 2.0; A[int(P.x)] = A[3] * 2.0;
    AV[1] = vec2(1.0, 2.0); AV[1].y = 5.0; AV[2] = AV[1].yx;
  }`);
  check("swizzle writes on a local", r.V0, [2, 10, 30, 40]);
  check("swizzle writes on a field", r.V1, [1.5, 2.25, 9, 8]);
  check("reversed and nested swizzle writes", r.V2, [4, 7, 8, 1]);
  check("component writes on a vec3 field", r.P, [2, 5, 2.5]);
  check("the frame's Position", r.$.frame.position, [2, 42, 6]);
  check("ivec3 swizzles", r.IV, [3, 7, 1]);
  check("array field elements", r.A, [0, 0, 7, 3.5, 0, 0, 0, 0]);
  check("array of vectors field", r.AV, [[0, 0], [1, 5], [5, 1], [0, 0]]);
}
{
  // vectors are values: a copy is a copy
  const r = run(`
    vec3 g = vec3(1.0, 1.0, 1.0);
    vec3 getG() { return g; }
    vec3 bump(vec3 v) { v.x += 100.0; return v; }
    void Run() {
      vec3 a = vec3(1.0, 2.0, 3.0);
      vec3 b = a;
      b.x = 9.0;                       // a is untouched
      vec3 c; c = a; c.y = 8.0;
      vec3 d = bump(a);                // the argument is the function's own
      vec3 e = getG(); e.z = 7.0;      // not the global's array
      vec3 f = true ? a : b; f.x = 5.0;
      vec3 h[2]; h[0] = a; h[0].z = -1.0; h[1] = h[0]; h[1].x = -2.0;
      V0 = vec4(a, b.x); V1 = vec4(c, d.x); V2 = vec4(g, e.z); V3 = vec4(h[0].z, h[1].x, h[0].x, f.x);
      g.x += 1.0;                      // file-scope variables stay between calls, as natively
      F0 = g.x;
    }`, { calls: 3 });
  check("copy on initialisation", r.V0, [1, 2, 3, 9]);
  check("copy on assignment and on passing", r.V1, [1, 8, 3, 101]);
  check("copy on returning a global", r.V2, [3, 1, 1, 7]);
  check("copies into and out of arrays, and from ?:", r.V3, [-1, -2, 1, 5]);
  check("a file-scope variable keeps its value between calls", r.F0, 4);
}

// ------------------------------------------------------------------ control flow

{
  const r = run(`
    int collatz(int n) { int steps = 0; while (n != 1) { if (n % 2 == 0) n /= 2; else n = n * 3 + 1; steps++; } return steps; }
    int classify(int x) {
      int r = 0;
      switch (x) { case 0: r = 1; break; case 1: case 2: r = 20; default: r += 300; }
      return r;
    }
    int firstOver(float limit) { for (int i = 0; i < 100; i++) { if (float(i * i) > limit) return i; } return -1; }
    void Run() {
      I0 = collatz(27);
      I1 = classify(0) + classify(1) * 10 + classify(7) * 10000;
      I2 = firstOver(50.0);
      int n = 0, sum = 0;
      do { n++; if (n == 3) continue; if (n > 6) break; sum += n; } while (true);
      I3 = sum;
      int evens = 0;
      for (int i = 0, j = 10; i < j; i++, j--) { if ((i & 1) == 1) continue; evens += j; }
      I4 = evens;
      float acc = 0.0;
      for (float x = 0.0; x < 1.0; x += 0.1) acc += x;
      F0 = acc;
      int k = 0;
      for (;;) { if (++k >= 5) break; }
      I5 = k;
      if (k > 10) I6 = 1; else if (k > 4) I6 = 2; else I6 = 3;
      I7 = k > 4 ? (k < 6 ? 11 : 12) : 13;
    }`);
  check("while", r.I0, 111);
  check("switch with fallthrough and default", r.I1, 1 + 3200 + 3000000);
  check("return from inside a loop", r.I2, 8);
  check("do, continue, break", r.I3, 1 + 2 + 4 + 5 + 6);
  check("for with two variables and a comma", r.I4, 10 + 8 + 6);
  let acc = 0; for (let x = 0; x < 1; x = f32(x + f32(0.1))) acc = f32(acc + x);
  check("a float loop accumulates in float32", r.F0, acc);
  check("for (;;), else if, nested ?:", [r.I5, r.I6, r.I7], [5, 2, 11]);
}

// ------------------------------------------------------------------ functions: overloads, in / out / inout

{
  const r = run(`
    float twice(float x) { return x * 2.0; }
    vec2 twice(vec2 v) { return v * 2.0; }
    int twice(int i) { return i * 2; }
    void split(float v, out float whole, out float part) { whole = floor(v); part = v - whole; }
    bool bounds(inout vec3 p, float limit, out int hits) {
      hits = 0;
      for (int i = 0; i < 3; i++) if (p[i] > limit) { p[i] = limit; hits++; }
      return hits > 0;
    }
    void grow(inout float x) { x *= 3.0; }
    float later(float x);
    void Run() {
      F0 = twice(1.5); Q = twice(vec2(1.0, 2.0)); I0 = twice(21);
      float w, p;
      split(3.75, w, p);
      F1 = w; F2 = p;
      vec3 v = vec3(1.0, 5.0, 9.0);
      int hits;
      B0 = bounds(v, 4.0, hits);
      P = v; I1 = hits;
      F3 = 2.0; grow(F3);              // a field as an inout argument
      V0 = vec4(1.0, 2.0, 3.0, 4.0); grow(V0.z); split(7.25, V0.x, V0.w);   // components of a field
      vec2 pair = vec2(0.0);
      split(9.5, pair.y, pair.x);      // components of a local
      V1 = vec4(pair, later(1.0), 0.0);
      I2 = bounds(v, 0.5, I3) ? 1 : 0; // an out argument inside an expression
    }
    float later(float x) { return x + 0.5; }`);
  check("overloads by argument type", [r.F0, r.Q, r.I0], [3, [2, 4], 42]);
  check("out arguments", [r.F1, r.F2], [3, 0.75]);
  check("inout vector, out int, a returned value", [r.B0, r.P, r.I1], [true, [1, 4, 4], 2]);
  check("a field as inout", r.F3, 6);
  check("components of a field as out / inout", r.V0, [7, 2, 9, 0.25]);
  check("components of a local as out, a function declared later", r.V1, [0.5, 9, 1.5, 0]);
  check("a call with out arguments inside an expression", [r.I2, r.I3], [1, 3]);
}
{
  // comp_cpu.c's spellings: 1.0f and T& for out / inout
  const r = run(`void both(float& a, vec3& b, const vec3& c) { a = 2.5f; b = b + c; }
    void Run() { float x = 0.0f; vec3 v = vec3(1.0f, 1.0f, 1.0f); both(x, v, vec3(1.0f, 2.0f, 3.0f)); F0 = x; P = v; F1 = 36.283184f; }`);
  check("C++ spellings: 1.0f, T&", [r.F0, r.P, r.F1], [2.5, [2, 3, 4], f32(36.283184)]);
}

// ------------------------------------------------------------------ structs, arrays, matrices

{
  const r = run(`
    struct Ray { vec3 origin; vec3 dir; float t; };
    struct Hit { Ray ray; int count; float marks[3]; };
    Ray advance(Ray r, float d) { r.origin += r.dir * d; r.t += d; return r; }
    void mark(inout Hit h, float v) { h.marks[h.count % 3] = v; h.count++; }
    const int N = 4;
    void Run() {
      Ray a = Ray(vec3(0.0), vec3(1.0, 2.0, 3.0), 0.0);
      Ray b = advance(a, 2.0);
      Ray c = b; c.origin.x = 99.0;
      V0 = vec4(b.origin, b.t); V1 = vec4(a.origin, c.origin.x);
      Hit h; h.ray = b; h.ray.t = 5.0; mark(h, 1.5); mark(h, 2.5);
      V2 = vec4(h.marks[0], h.marks[1], float(h.count), b.t);
      float xs[N] = float[N](4.0, 3.0, 2.0, 1.0);
      float ys[] = float[](1.0, 2.0);
      vec2 pts[2] = vec2[2](vec2(1.0, 2.0), vec2(3.0, 4.0));
      float zs[N * 2];
      for (int i = 0; i < zs.length(); i++) zs[i] = float(i);
      float copy[N] = xs; copy[0] = -1.0;
      for (int i = 0; i < N - 1; i++) for (int j = 0; j < N - 1 - i; j++) if (xs[j] > xs[j + 1]) { float t = xs[j]; xs[j] = xs[j + 1]; xs[j + 1] = t; }
      V3 = vec4(xs[0], xs[3], copy[0] + copy[1], pts[1].x + ys[1] + zs[7]);
      I0 = xs.length() + ys.length() * 10 + zs.length() * 100;
      int grid[3] = { 5, 6, 7 }; grid[1] += grid[2];
      I1 = grid[1];
    }`);
  check("a struct through a function", r.V0, [2, 4, 6, 2]);
  check("a struct copy is a copy", r.V1, [0, 0, 0, 99]);
  check("nested struct, an array member, inout struct", r.V2, [1.5, 2.5, 2, 2]);
  check("arrays: constructors, sort, copy", r.V3, [1, 4, 2, 3 + 2 + 7]);
  check("array lengths from a constant, an initializer, an expression", r.I0, 4 + 20 + 800);
  check("an array from a { } list", r.I1, 13);
}
{
  const r = run(`void Run() {
    mat3 m = mat3(1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 10.0);   // columns
    vec3 v = vec3(1.0, 0.0, -1.0);
    P = m * v;
    V0 = vec4(v * m, m[1][2]);
    mat3 id = m * inverse(m);
    V1 = vec4(id[0][0], id[1][1], id[2][2], id[0][1] + id[2][0]);
    mat2 r = mat2(0.0, 1.0, -1.0, 0.0);
    r[1] = vec2(-2.0, 0.0); r[0][0] = 3.0; r[1].y += 0.5;
    V2 = vec4(r[0], r[1]);
    mat4 t = mat4(1.0); t[3] = vec4(5.0, 6.0, 7.0, 1.0);
    V3 = t * vec4(1.0, 1.0, 1.0, 1.0) + transpose(t)[0] + vec4(determinant(m), 0.0, 0.0, 0.0) + (mat4(2.0) * t)[3];
  }`);
  check("mat3 * vec3", r.P, [1 - 7, 2 - 8, 3 - 10]);
  check("vec3 * mat3, an element", r.V0, [1 - 3, 4 - 6, 7 - 10, 6]);
  check("inverse", [Math.abs(r.V1[0] - 1) < 1e-5, Math.abs(r.V1[1] - 1) < 1e-5, Math.abs(r.V1[2] - 1) < 1e-5, Math.abs(r.V1[3]) < 1e-5], [true, true, true, true]);
  check("matrix columns and elements written", r.V2, [3, 1, -2, 0.5]);
  check("mat4: translate, transpose, determinant", r.V3, [6 + 1 - 3 + 10, 7 + 0 + 12, 8 + 0 + 14, 1 + 5 + 2]);
}
{
  // GPU#'s own output with structs and arrays (the native C++ backend can't compile this one: test/fixtures/structs-arrays.gs)
  const source = fs.readFileSync(path.join(HERE, "fixtures", "structs-arrays.cpp"), "utf8");
  const t = translate(source);
  const buffer = new ArrayBuffer(65536), F = new Float32Array(buffer), I = new Int32Array(buffer), U = new Uint32Array(buffer);
  const entries = instantiate(t.js, createLib({ memory: () => buffer }));
  const logic = t.types.find((x) => x.name === "Logic"), at = (n) => (4096 + logic.fields.find((f) => f.name === n).offset) >> 2;
  I[at("Seed")] = 777;
  F[(256 + FRAME.delta) >> 2] = 1 / 60;
  // the same component in plain JavaScript
  const ref = { Count: 0, Hash: 0, Sum: 0, WalkAt: [0, 0, 0], WalkEnergy: 0, WalkSteps: 0, Sorted0: 0, Sorted3: 0 };
  const scramble = (x) => { x ^= x >>> 16; x = Math.imul(x, 0x7feb352d); x ^= x >>> 15; x = Math.imul(x, 0x846ca68b); x ^= x >>> 16; return x >>> 0; };
  for (let tick = 0; tick < 50; tick++) {
    entries.sgcpu_Logic_OnFixedUpdate(256, 4096, 1);
    ref.Count++;
    ref.Hash = scramble((ref.Hash + 777 + ref.Count) >>> 0);
    const values = [0, 1, 2, 3].map((i) => f32(f32((ref.Hash >>> (i * 8)) & 255) / 255)).sort((a, b) => a - b);
    let sum = 0;
    for (const v of values) sum = f32(sum + v * v);
    ref.Sum = f32(ref.Sum + sum);
    let energy = f32(ref.WalkEnergy + 1), spent = 0;
    const step = (dir) => {
      spent = f32(f32(Math.sqrt(f32(f32(dir[0] * dir[0] + f32(dir[1] * dir[1])) + dir[2] * dir[2]))) * f32(0.1));
      ref.WalkAt = ref.WalkAt.map((x, i) => f32(x + dir[i]));
      energy = f32(energy - spent);
      ref.WalkSteps++;
    };
    step([values[0], -values[1], f32(values[2] * 0.5)]);
    step([f32(-0.3), f32(0.2), spent]);
    ref.WalkEnergy = f32(energy - spent);
    ref.Sorted0 = values[0]; ref.Sorted3 = values[3];
  }
  check("GPU# structs and arrays: whole numbers", [I[at("Count")], U[at("Hash")], I[at("WalkSteps")]], [ref.Count, ref.Hash, ref.WalkSteps]);
  check("GPU# structs and arrays: floats", [F[at("Sum")], F[at("WalkEnergy")], F[at("Sorted0")], F[at("Sorted3")], ...F.subarray(at("WalkAt"), at("WalkAt") + 3)],
    [ref.Sum, ref.WalkEnergy, ref.Sorted0, ref.Sorted3, ...ref.WalkAt]);
}

// ------------------------------------------------------------------ the frame, the engine helpers, the heap

{
  const r = run(`void Run() {
    F0 = iTime; I0 = iTick; F1 = sgDeltaTime(); B0 = sgIsTick(); U0 = EntityId; U1 = ComponentIndex; U2 = SG_NONE;
    vec4 q = sgRotationFromYaw(90.0);
    P = sgRotate(q, vec3(1.0, 0.0, 0.0));
    V0 = sgRotationMul(q, sgRotationInverse(q));
    V1 = vec4(sgRotationToAngles(sgAnglesToRotation(vec3(10.0, 20.0, 30.0))), sgKey(SG_KEY_SPACE));
    Rotation = q; Scale = vec3(2.0); Enabled = 0;
    sgLogText("hello");
  }`, { frame: { time: 1.5, tick: 90, isTick: 1, entity: 7, index: 3 } });
  check("the frame block", [r.F0, r.I0, r.F1, r.B0, r.U0, r.U1, r.U2], [1.5, 90, f32(1 / 60), true, 7, 3, 4294967295]);
  check("sgRotate by a yaw of 90", r.P.map((x) => Math.round(x * 1e6) / 1e6), [0, 1, 0]);
  check("q * inverse(q)", r.V0.map((x) => Math.round(x * 1e6) / 1e6), [0, 0, 0, 1]);
  check("angles to rotation and back", r.V1.map((x) => Math.round(x * 1e4) / 1e4), [10, 20, 30, 0]);
  check("Enabled written, sgLogText", [r.$.frame.enabled, r.$.logs], [0, ["hello"]]);
}
{
  // several records in one call, and a heap that was replaced (grown) between calls
  const r = run(`void Run() { I0 += 1 + int(ComponentIndex); F0 = float(I0) * 0.5; }`, { records: 3, calls: 2 });
  check("count records of stride bytes", r.$.all.map((x) => [x.I0, x.F0]), [[2, 1], [2, 1], [2, 1]]);
  const t = translatePieces([{ name: "T", file: "T.glsl", fields: [{ name: "X", type: "float", offset: 16, length: 0 }], events: { OnFixedUpdate: "Run" }, code: "void Run() { X += 1.0; }", size: 32 }]);
  let buffer = new ArrayBuffer(4096);
  const entries = instantiate(t.js, createLib({ memory: () => buffer }));
  entries.sgcpu_T_OnFixedUpdate(0, 1024, 1);
  const grown = buffer.transfer(8192);   // as WebAssembly.Memory.grow: the old buffer is detached
  buffer = grown;
  entries.sgcpu_T_OnFixedUpdate(0, 1024, 1);
  check("the heap's views follow a grown heap", new Float32Array(grown)[(1024 + 16) >> 2], 2);
}

// ------------------------------------------------------------------ the preprocessor, lines, names

{
  const r = run(`#define SCALE 3.0
#define SQ(x) ((x) * (x))
#ifdef SGPU_CPU
float side() { return 1.0; }
#else
float side() { return sgLightingStandard(); }
#endif
#if defined(SGPU_COMPUTE) && !defined(SG_COMP_AUDIO)
void Run() { F0 = side() * SCALE + SQ(2.0); }
#endif
#ifndef SGPU_CPU
void Shade() { discard; }
#endif`);
  check("#define, a macro with arguments, #ifdef / #else / #if defined()", r.F0, 7);
}
{
  const code = `// a comment\n#line 40 "Code/Thing.gs"\nvoid Run() {\n#line 44 "Code/Thing.gs"\n    F0 = 1.0;\n    F1 = 2.0;\n#line 50 "Code/Other.gs"\n    F2 = 3.0; }\n`;
  const r = run(code);
  const lines = r.$.js.split("\n");
  const at = (text) => sourceOf(r.$.map, lines.findIndex((l) => l.includes(text)) + 1);
  check("the map: output line -> source file and line", [at("self.F0 = 1"), at("self.F1 = 2"), at("self.F2 = 3")],
    [{ file: "Code/Thing.gs", line: 44 }, { file: "Code/Thing.gs", line: 45 }, { file: "Code/Other.gs", line: 50 }]);
  check("line comments where the source's line jumps", lines.filter((l) => /^\s*\/\/ Code\//.test(l)).map((l) => l.trim()),
    ["// Code/Thing.gs:40", "// Code/Thing.gs:44", "// Code/Other.gs:50"]);
}
{
  // names that mean something in JavaScript or in the library
  const r = run(`float function(float let) { float copy = let * 2.0; return copy; }
    void Run() { float var = 1.0, f32 = 2.0, self = 3.0, add3 = 4.0, frame = 5.0; vec3 vec3_ = vec3(var, f32, self) + vec3(add3); F0 = function(vec3_.x + frame); float x = 1.0; { float x = x + 1.0; F1 = x; } F2 = x; }`);
  check("JavaScript's and the library's names are kept clear of", [r.F0, r.F1, r.F2], [20, 2, 1]);
}

// ------------------------------------------------------------------ what the output looks like

{
  const source = `// Generated by sgpu from the project's CPU components: do not edit.
#define SGPU_COMPUTE 1
#define SGPU_CPU 1
#include "sgpu_cpu.hpp"
thread_local SgCpuFrame* sg_frame;

// ---------------------------------------------------------------- Spinner (Code/Spinner.gs)
namespace sgc_Spinner {
static thread_local unsigned char* sg_self;
#define Speed (*(float*)(sg_self + 16))
#define Spun (*(float*)(sg_self + 20))
#define Laps (*(int*)(sg_self + 24))
#define On (*(sg_bool32*)(sg_self + 28))
#define Marks ((float*)(sg_self + 32))
#line 1 "Code/Spinner.gs"
//@ cpu
#line 9 "Code/Spinner.gs"
void OnFixedUpdate() {
#line 11 "Code/Spinner.gs"
    Rotation = sgRotationMul(sgRotationFromYaw((Speed * sgDeltaTime())), Rotation);
    Spun += Speed * sgDeltaTime();
#line 14 "Code/Spinner.gs"
    int laps = 0;
    for (float a = Spun; a >= 360.0f; a -= 360.0f) { laps++; }
    Laps = laps; }

static void sg_call_OnFixedUpdate(void* inst, SgCpuFrame* frame) { sg_frame = frame; sg_self = (unsigned char*)inst; OnFixedUpdate(); }
#undef Speed
#undef Spun
#undef Laps
#undef On
#undef Marks
}
extern "C" __attribute__((visibility("default"))) void sgcpu_Spinner_OnFixedUpdate(void* inst, SgCpuFrame* frame) { sgc_Spinner::sg_call_OnFixedUpdate(inst, frame); }
`;
  const parsed = parseGenerated(source);
  check("game.cpp apart: fields", parsed.types[0].fields.map((f) => `${f.type} ${f.name} ${f.offset}${f.length ? "[]" : ""}`),
    ["float Speed 16", "float Spun 20", "int Laps 24", "bool On 28", "float Marks 32[]"]);
  check("game.cpp apart: events and defines", [parsed.types[0].events, parsed.defines], [{ OnFixedUpdate: "OnFixedUpdate" }, [["SGPU_COMPUTE", "1"], ["SGPU_CPU", "1"]]]);
  const t = translate(source, { types: JSON.stringify([{ name: "Spinner", size: 64, arrays: { Marks: 8 } }]) });
  check("the generated JavaScript, as people read it", t.js, `// Generated by sgpu from the project's CPU components (the web's game.cpp): do not edit.
// Fields are read and written in place in the instance records (self) and the frame block (frame), in the wasm heap.
(function (sg) {
"use strict";
const { f32, sgDeltaTime, sgRotationFromYaw, sgRotationMul } = sg;
const frame = sg.frame;
const entries = {};

// ---------------------------------------------------------------- Spinner (Code/Spinner.gs)
{
  const self = sg.record({
    Speed: ["float", 16],
    Spun: ["float", 20],
    Laps: ["int", 24],
    On: ["bool", 28],
    Marks: ["float", 32, 8],
  });

  // Code/Spinner.gs:9
  function OnFixedUpdate() {
    // Code/Spinner.gs:11
    frame.Rotation = sgRotationMul(sgRotationFromYaw(f32(self.Speed * sgDeltaTime())), frame.Rotation);
    self.Spun += self.Speed * sgDeltaTime();
    // Code/Spinner.gs:14
    let laps = 0;
    for (let a = self.Spun; a >= 360; a = f32(a - 360)) {
      laps = laps + 1 | 0;
    }
    self.Laps = laps;
  }

  entries.sgcpu_Spinner_OnFixedUpdate = sg.entry(self, OnFixedUpdate, 64);
}

return entries;
})
`);
  check("entries", t.entries, ["sgcpu_Spinner_OnFixedUpdate"]);
}

// ------------------------------------------------------------------ errors: at the component's file and line

{
  const bad = (name, code, pattern) => throws(name, () => run(code, { file: "Code/Bad.gs" }), pattern);
  bad("an unknown name", `void Run() {\n  F0 = 1.0;\n  F1 = nothing + 1.0;\n}`, /^Code\/Bad\.gs:3: error: 'nothing' is not declared$/);
  bad("a GPU-only function", `#line 20 "Code/Shade.gs"\nvoid Run() { V0 = sgLightingStandard(V0); }`, /^Code\/Shade\.gs:20: error: 'sgLightingStandard' is not available to CPU code/);
  bad("a GPU-only value", `void Run() { F0 = iTickAlpha; }`, /Code\/Bad\.gs:1: error: 'iTickAlpha' is not available to CPU code/);
  bad("types that don't fit", `void Run() { vec3 a = vec3(1.0); vec2 b = vec2(1.0); P = a + b; }`, /:1: error: '\+' can't be used on vec3 and vec2/);
  bad("a wrong assignment", `void Run() {\n vec3 a = vec2(1.0, 2.0); }`, /:2: error: this initial value of 'a' is vec2, and vec3 is needed/);
  bad("wrong arguments", `void Run() { F0 = dot(vec3(1.0), 2.0); }`, /error: dot\(vec3, float\): no dot takes these/);
  bad("a missing ;", `void Run() {\n F0 = 1.0\n F1 = 2.0; }`, /:3: error: ';' expected before 'F1'/);
  bad("discard", `void Run() { discard; }`, /discard is a pixel shader's/);
  bad("the value of a field assignment used", `void Run() { F0 = F1 = 2.0; }`, /not supported: the value of this assignment is used/);
  bad("an event without its function", `void Other() { }`, /Test: Run\(\) is not in the CPU side's code/);
  bad("writing a const", `const float K = 2.0;\nvoid Run() { K = 3.0; }`, /:2: error: 'K' is const/);
  bad("no return value", `float f() { return; }\nvoid Run() { F0 = f(); }`, /:1: error: f must return float/);
  bad("a swizzle that isn't one", `void Run() { F0 = P.w; }`, /vec3 has no component 'w'/);
  bad("% on floats", `void Run() { F0 = F1 % 2.0; }`, /'%' is for whole numbers: use mod\(\)/);
  // two types, one bad: the error names the bad one's file, and nothing is produced
  throws("errors of every type are reported", () => translatePieces([
    { name: "A", file: "Code/A.gs", fields: [], events: {}, code: "void f() { x = 1.0; }" },
    { name: "B", file: "Code/B.gs", fields: [], events: {}, code: "void g() {\n y(); }" }]), /^Code\/A\.gs:1: error: 'x' is not declared\nCode\/B\.gs:2: error: 'y' is not declared$/);
}

// ------------------------------------------------------------------ the page's side: tools.js, runtime.js, export.mjs

{
  const { createCpuTools } = await import("../tools.js");
  const { createCpuRuntime } = await import("../runtime.js");
  const { hash64 } = await import("../export.mjs");
  const source = (body) => `#define SGPU_COMPUTE 1
#define SGPU_CPU 1
// ---------------------------------------------------------------- Spin (Code/Spin.gs)
namespace sgc_Spin {
static thread_local unsigned char* sg_self;
#define Spun (*(float*)(sg_self + 16))
#line 1 "Code/Spin.gs"
//@ cpu
#line 7 "Code/Spin.gs"
void OnFixedUpdate() {
#line 9 "Code/Spin.gs"
    Spun += 1.5f;
${body}
}
static void sg_call_OnFixedUpdate(void* inst, SgCpuFrame* frame) { sg_frame = frame; sg_self = (unsigned char*)inst; OnFixedUpdate(); }
#undef Spun
}
`;
  // a module as emscripten's: its heap views are replaced when the heap grows
  const Module = { HEAPU8: new Uint8Array(new ArrayBuffer(8192)), log: [] };
  Module.sgpuLog = (level, text) => Module.log.push([level, text]);
  const cpu = createCpuTools(null, { loopLimit: 1000 });
  cpu.bind(Module);
  const h = cpu.load(source(""), JSON.stringify([{ name: "Spin", size: 32, arrays: {} }]));
  const fn = cpu.index(h, "sgcpu_Spin_OnFixedUpdate");
  check("tools: load, index", [h > 0, fn, cpu.index(h, "sgcpu_Spin_OnStart"), cpu.latest.handle === h, cpu.text(h) === cpu.latest.js, cpu.latest.entries], [true, 0, -1, true, true, ["sgcpu_Spin_OnFixedUpdate"]]);
  check("tools: call by index and by name", [cpu.call(h, fn, 0, 1024, 1), cpu.call(h, "sgcpu_Spin_OnFixedUpdate", 0, 1024, 2), new Float32Array(Module.HEAPU8.buffer)[(1024 + 16) >> 2], new Float32Array(Module.HEAPU8.buffer)[(1024 + 32 + 16) >> 2]], [true, true, 3, 1.5]);
  Module.HEAPU8 = new Uint8Array(Module.HEAPU8.buffer.transfer(16384));   // the heap grew
  check("tools: the heap grew between calls", [cpu.call(h, fn, 0, 1024, 1), new Float32Array(Module.HEAPU8.buffer)[(1024 + 16) >> 2]], [true, 4.5]);
  let message = "";
  try { cpu.load(source("    Spun = sgEntityBody(EntityId);"), "[]"); } catch (e) { message = e.message; }
  check("tools: a translation error is the thrown message, and the last good load stays the latest", [message, cpu.latest.handle], ["Code/Spin.gs:10: error: 'sgEntityBody' is not available to CPU code (sgpu_cpu.hpp doesn't have it)", h]);
  // code that never ends: the call returns false, the error names the loop's line, the page's log has it
  const h2 = cpu.load(source("    int n = 0;\n    for (int i = 0; i >= 0; i++) { n += i & 1; }"), "[]");
  check("tools: the loop guard is in the code", /for \(let i = 0; loop\(i >= 0\); i = i \+ 1 \| 0\)/.test(cpu.text(h2)), true);
  check("tools: a loop that never ends", [cpu.call(h2, 0, 0, 1024, 1), cpu.error(h2), Module.log.length, Module.log[0] && Module.log[0][0]],
    [false, "Code/Spin.gs:11: error: Spin.OnFixedUpdate: a loop went around more than 1000 times in one call: it would never end", 1, 3]);
  const { typeSection } = await import("../tools.js");
  const section = typeSection(cpu.latest.js, "Spin");
  check("tools: one type's part of the JavaScript", [section.text.split("\n")[0], section.text.endsWith("\n}"), /function OnFixedUpdate/.test(section.text), typeSection(cpu.latest.js, "Other")],
    ["// ---------------------------------------------------------------- Spin (Code/Spin.gs)", true, true, null]);
  cpu.free(h2);
  check("tools: a freed handle is not called", cpu.call(h2, 0, 0, 1024, 1), false);
  // a shipped game: the JavaScript alone, without the translator
  const rt = createCpuRuntime();
  rt.bind(Module);
  const h3 = rt.runtime(translate(source("")).js);
  check("runtime: a game.js made earlier", [rt.index(h3, "sgcpu_Spin_OnFixedUpdate"), rt.call(h3, 0, 0, 2048, 1), new Float32Array(Module.HEAPU8.buffer)[(2048 + 16) >> 2], typeof rt.load], [0, true, 1.5, "undefined"]);
  // sg_hash64, against values from the C function (src/core/files.c)
  const enc = new TextEncoder();
  check("export: sg_hash64", [hash64(enc.encode(""), 0n).toString(16), hash64(enc.encode("sgpu-cpu-js-1"), 1469598103934665603n).toString(16)], ["0", "c9c97c2c5f54e386"]);
}

console.log(failed ? `\n${failed} failed, ${passed} passed` : `all ${passed} passed`);
process.exit(failed ? 1 : 0);
