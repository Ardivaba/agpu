// lib.js — what a CPU component's code runs against on the web: shaders/components/sgpu_cpu.hpp, in JavaScript.
//
// Natively a CPU component is its GLSL compiled as C++ against sgpu_cpu.hpp. On the web translate.js turns the same
// source into JavaScript, and this file is the header: GLSL's vectors and built-ins, the engine helpers (rotations,
// time, keys), and the two blocks of memory the code works on in place, in the wasm heap: the frame (SgCpuFrame,
// 136 bytes) and the instance record (the std430 bytes the GPU has).
//
// Values: float, int, uint are JS numbers (a float is always a float32 value: every operation rounds with
// Math.fround; an int is kept in int32 range with `| 0`, a uint with `>>> 0`), bool is a JS boolean, vectors are
// plain arrays ([x, y, z]), matrices flat arrays in column order, structs plain objects. Functions never change or
// keep their arguments and always return a new array.
//
// Rounding follows what clang makes of sgpu_cpu.hpp on arm64 (the native CPU backend's platform): a float product
// that feeds an add or subtract in the same expression is fused (fma), written here as f32(a * b + c): the double
// product of two float32 values is exact. Vector operators don't fuse (the multiply and the add are in different
// inline functions). Library functions (sin, pow, atan...) are the double result rounded to float32; the C library's
// float versions can differ from that in the last bit.

const f32 = Math.fround;
const RAD = f32(0.017453292519943295), DEG = f32(57.29577951308232);
const bitsF = new Float32Array(1), bitsU = new Uint32Array(bitsF.buffer), bitsI = new Int32Array(bitsF.buffer);

// ---- scalars
const S = {
  f32,
  // conversions (float -> int as arm64 and wasm's saturating conversions do; C++ leaves out-of-range undefined)
  int: (x) => (x !== x ? 0 : x >= 2147483647 ? 2147483647 : x <= -2147483648 ? -2147483648 : x | 0),
  uint: (x) => (x !== x || x <= 0 ? 0 : x >= 4294967295 ? 4294967295 : x >>> 0),
  sin: (x) => f32(Math.sin(x)), cos: (x) => f32(Math.cos(x)), tan: (x) => f32(Math.tan(x)),
  asin: (x) => f32(Math.asin(x)), acos: (x) => f32(Math.acos(x)), atan: (x) => f32(Math.atan(x)),
  atan2: (y, x) => f32(Math.atan2(y, x)),
  sinh: (x) => f32(Math.sinh(x)), cosh: (x) => f32(Math.cosh(x)), tanh: (x) => f32(Math.tanh(x)),
  exp: (x) => f32(Math.exp(x)), log: (x) => f32(Math.log(x)), exp2: (x) => f32(Math.pow(2, x)), log2: (x) => f32(Math.log2(x)),
  sqrt: (x) => f32(Math.sqrt(x)), inversesqrt: (x) => f32(1 / f32(Math.sqrt(x))),
  pow: (x, y) => f32(Math.pow(x, y)),
  abs: (x) => Math.abs(x), iabs: (x) => Math.abs(x) | 0,
  floor: (x) => Math.floor(x), ceil: (x) => Math.ceil(x), trunc: (x) => Math.trunc(x),
  round: (x) => { const t = Math.trunc(x); return Math.abs(x - t) >= 0.5 ? t + (x < 0 ? -1 : 1) : t; },   // half away from zero, as std::round
  fract: (x) => f32(x - Math.floor(x)),
  mod: (x, y) => f32(x - y * Math.floor(f32(x / y))),
  mix: (a, b, t) => f32(a + f32(b - a) * t),
  clamp: (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x),
  min: (a, b) => (a < b ? a : b), max: (a, b) => (a > b ? a : b),
  step: (edge, x) => (x < edge ? 0 : 1),
  smoothstep: (a, b, x) => { let t = f32(f32(x - a) / f32(b - a)); t = t < 0 ? 0 : t > 1 ? 1 : t; return f32(f32(t * t) * f32(3 - 2 * t)); },
  sign: (x) => (x > 0 ? 1 : x < 0 ? -1 : 0),
  radians: (d) => f32(d * RAD), degrees: (r) => f32(r * DEG),
  length: (x) => Math.abs(x), distance: (a, b) => Math.abs(f32(a - b)),
  isnan: (x) => x !== x, isinf: (x) => x === Infinity || x === -Infinity,
  floatBitsToUint: (f) => (bitsF[0] = f, bitsU[0]), floatBitsToInt: (f) => (bitsF[0] = f, bitsI[0]),
  uintBitsToFloat: (u) => (bitsU[0] = u, bitsF[0]), intBitsToFloat: (i) => (bitsI[0] = i, bitsF[0]),
  floatBitsToUintF: (u) => (bitsU[0] = u, bitsF[0]),
  // the value of an expression before a later one changed it: first(i, i = i + 1) is i++
  first: (a, _b) => a,
};

// A function's name for vectors of n: sin3, mix4. Where that would read as another function (exp on vec2 is not
// exp2) or the name ends in a digit, with an underscore: exp_2, atan2_3.
const vectorName = (name, n) => (/\d$/.test(name) || Object.hasOwn(S, name + n) ? `${name}_${n}` : name + n);

// ---- the families: one function per vector size, written out (new Function) so each is small and its calls direct
function buildFamilies() {
  const out = [];
  const comps = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join(", ");
  const def = (name, params, body) => out.push(`${name}: (${params}) => ${body}`);
  for (const n of [2, 3, 4]) {
    // constructors: vec3(x, y, z), vec3(s), vec3(v) (a copy, or the first components of a longer vector), vec3(v2, z)...
    const xs = ["x", "y", "z", "w"].slice(0, n);
    const allNumbers = xs.slice(0, n - 1).map((c) => `typeof ${c} === "number"`).join(" && ");
    for (const [pre, conv] of [["", "f32"], ["i", "toInt"], ["u", "toUint"]]) {
      const el = (c) => (pre === "" ? c : pre === "i" ? `${c} | 0` : `${c} >>> 0`);
      def(`${pre}vec${n}`, xs.join(", "),
        `${xs[n - 1]} !== undefined && ${allNumbers} ? [${xs.map(el).join(", ")}] : build(${n}, ${conv}, ${xs.join(", ")})`);
    }
    // operators: vector with vector, vector with scalar (add3f), scalar with vector (addf3)
    for (const [pre, wrap] of [["", (e) => `f32(${e})`], ["i", (e) => `(${e}) | 0`], ["u", (e) => `(${e}) >>> 0`]]) {
      for (const [op, sym] of [["add", "+"], ["sub", "-"], ["mul", "*"], ["div", "/"], ["rem", "%"]]) {
        if (op === "rem" && pre === "") continue;
        const e = (a, b) => (op === "mul" && pre !== "" ? (pre === "i" ? `Math.imul(${a}, ${b})` : `Math.imul(${a}, ${b}) >>> 0`) : wrap(`${a} ${sym} ${b}`));
        def(`${pre}${op}${n}`, "a, b", `[${comps(n, (i) => e(`a[${i}]`, `b[${i}]`))}]`);
        def(`${pre}${op}${n}f`, "a, s", `[${comps(n, (i) => e(`a[${i}]`, "s"))}]`);
        def(`${pre}${op}f${n}`, "s, a", `[${comps(n, (i) => e("s", `a[${i}]`))}]`);
      }
      def(`${pre}neg${n}`, "a", `[${comps(n, (i) => (pre === "" ? `-a[${i}]` : wrap(`-a[${i}]`)))}]`);
    }
    // built-ins, component by component
    for (const name of ["sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "exp", "log", "exp2", "log2", "sqrt", "inversesqrt",
      "abs", "floor", "ceil", "trunc", "round", "fract", "sign", "radians", "degrees"])
      def(vectorName(name, n), "v", `[${comps(n, (i) => `${name}(v[${i}])`)}]`);
    for (const name of ["min", "max", "mod", "pow", "atan2", "step"]) {
      def(vectorName(name, n), "a, b", `[${comps(n, (i) => `${name}(a[${i}], b[${i}])`)}]`);
      def(`${vectorName(name, n)}f`, "a, b", `[${comps(n, (i) => `${name}(a[${i}], b)`)}]`);
      def(`${name}f${n}`, "a, b", `[${comps(n, (i) => `${name}(a, b[${i}])`)}]`);
    }
    def(`clamp${n}`, "v, lo, hi", `[${comps(n, (i) => `clamp(v[${i}], lo[${i}], hi[${i}])`)}]`);
    def(`clamp${n}f`, "v, lo, hi", `[${comps(n, (i) => `clamp(v[${i}], lo, hi)`)}]`);
    def(`mix${n}`, "a, b, t", `[${comps(n, (i) => `f32(a[${i}] + f32(f32(b[${i}] - a[${i}]) * t[${i}]))`)}]`);
    def(`mix${n}f`, "a, b, t", `[${comps(n, (i) => `f32(a[${i}] + f32(f32(b[${i}] - a[${i}]) * t))`)}]`);
    def(`smoothstep${n}`, "a, b, v", `[${comps(n, (i) => `smoothstep(a[${i}], b[${i}], v[${i}])`)}]`);
    def(`smoothstepf${n}`, "a, b, v", `[${comps(n, (i) => `smoothstep(a, b, v[${i}])`)}]`);
    // dot: a.x * b.x + a.y * b.y + ... : each add takes the product on one side fused
    let dot = "f32(a[0] * b[0] + f32(a[1] * b[1]))";
    for (let i = 2; i < n; i++) dot = `f32(${dot} + a[${i}] * b[${i}])`;
    def(`dot${n}`, "a, b", dot);
    def(`length${n}`, "v", `f32(Math.sqrt(dot${n}(v, v)))`);
    def(`distance${n}`, "a, b", `length${n}(sub${n}(a, b))`);
    def(`normalize${n}`, "v", `{ const l = length${n}(v); return l > 0 ? div${n}f(v, l) : [${comps(n, (i) => `v[${i}]`)}]; }`);
    def(`reflect${n}`, "i, n", `{ const s = f32(2 * dot${n}(n, i)); return [${comps(n, (k) => `f32(i[${k}] - f32(s * n[${k}]))`)}]; }`);
    def(`equal${n}`, "a, b", comps(n, (i) => `a[${i}] === b[${i}]`).replace(/, /g, " && "));
  }
  const names = Object.keys(S);
  const src = `"use strict"; const { ${names.join(", ")} } = S; const toInt = S.int, toUint = S.uint;\nconst F = {\n${out.join(",\n")}\n};\n`
    + `const { ${[2, 3, 4].map((n) => `sub${n}, div${n}f, dot${n}, length${n}`).join(", ")} } = F;\nreturn F;`;
  return new Function("S", "build", src)(S, build);
}

// the general constructor: any mix of scalars and vectors, as many components as the vector has
function build(n, conv, a, b, c, d) {
  const out = new Array(n);
  let k = 0;
  if (b === undefined && typeof a === "number") { const v = conv(a); for (; k < n; k++) out[k] = v; return out; }
  for (const arg of [a, b, c, d]) {
    if (arg === undefined) break;
    if (typeof arg === "number") { if (k < n) out[k++] = conv(arg); }
    else if (typeof arg === "boolean") { if (k < n) out[k++] = arg ? 1 : 0; }
    else for (let i = 0; i < arg.length && k < n; i++) out[k++] = conv(arg[i]);
  }
  for (; k < n; k++) out[k] = 0;
  return out;
}

const V = buildFamilies();
const { vec3, add3, sub3, mul3f, normalize3, normalize4, dot3, dot4, mix4f, neg4, radians3 } = V;

// ---- what only one size has, swizzles, copies
const SWIZZLE = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3, s: 0, t: 1, p: 2, q: 3 };
const G = {
  cross: (a, b) => [f32(a[1] * b[2] - f32(a[2] * b[1])), f32(a[2] * b[0] - f32(a[0] * b[2])), f32(a[0] * b[1] - f32(a[1] * b[0]))],
  equal: (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; },
  copy: (v) => v.slice(),
  copyArray: (a, copyElement) => a.map(copyElement),
  zeros: (n) => new Array(n).fill(0),
  arrayOf: (n, make) => Array.from({ length: n }, make),
  // swizzle("yz")(v) reads v.yz as a new vector; swizzleSet("yz")(v, value) writes it in place and returns v
  swizzle: (name) => {
    const idx = [...name].map((c) => SWIZZLE[c]);
    return new Function("v", `return [${idx.map((i) => `v[${i}]`).join(", ")}];`);
  },
  swizzleSet: (name) => {
    const idx = [...name].map((c) => SWIZZLE[c]);
    return idx.length === 1 ? new Function("v", "x", `v[${idx[0]}] = x; return v;`)
      : new Function("v", "a", `${idx.map((_, k) => `const a${k} = a[${k}];`).join(" ")} ${idx.map((i, k) => `v[${i}] = a${k};`).join(" ")} return v;`);
  },
  setAt: (v, i, x) => { v[i] = x; return v; },
};

// ---- matrices (not in sgpu_cpu.hpp: the web's CPU side has them, the native one not yet). Column order, as GLSL.
const M_ = {};
for (const n of [2, 3, 4]) {
  M_[`mat${n}`] = (...args) => {
    const m = new Array(n * n).fill(0);
    if (args.length === 1 && typeof args[0] === "number") { for (let i = 0; i < n; i++) m[i * n + i] = f32(args[0]); return m; }
    if (args.length === 1 && args[0].length > 4) {   // from another matrix: its upper left, the rest identity
      const src = args[0], sn = Math.round(Math.sqrt(src.length));
      for (let c = 0; c < n; c++) for (let r = 0; r < n; r++) m[c * n + r] = c < sn && r < sn ? src[c * sn + r] : c === r ? 1 : 0;
      return m;
    }
    let k = 0;
    for (const a of args) { if (typeof a === "number") { if (k < n * n) m[k++] = f32(a); } else for (let i = 0; i < a.length && k < n * n; i++) m[k++] = f32(a[i]); }
    return m;
  };
  M_[`col${n}`] = (m, c) => m.slice(c * n, c * n + n);
  M_[`setCol${n}`] = (m, c, v) => { for (let r = 0; r < n; r++) m[c * n + r] = v[r]; return m; };
  M_[`mmul${n}`] = (a, b) => {
    const m = new Array(n * n);
    for (let c = 0; c < n; c++) for (let r = 0; r < n; r++) { let s = 0; for (let k = 0; k < n; k++) s = f32(s + f32(a[k * n + r] * b[c * n + k])); m[c * n + r] = s; }
    return m;
  };
  M_[`mulmv${n}`] = (m, v) => { const o = new Array(n); for (let r = 0; r < n; r++) { let s = 0; for (let k = 0; k < n; k++) s = f32(s + f32(m[k * n + r] * v[k])); o[r] = s; } return o; };
  M_[`mulvm${n}`] = (v, m) => { const o = new Array(n); for (let c = 0; c < n; c++) { let s = 0; for (let k = 0; k < n; k++) s = f32(s + f32(v[k] * m[c * n + k])); o[c] = s; } return o; };
  M_[`transpose${n}`] = (m) => { const o = new Array(n * n); for (let c = 0; c < n; c++) for (let r = 0; r < n; r++) o[c * n + r] = m[r * n + c]; return o; };
  M_[`inverse${n}`] = (m) => {   // Gauss-Jordan in double, rounded at the end
    const a = Array.from({ length: n }, (_, r) => Array.from({ length: 2 * n }, (_, c) => (c < n ? m[c * n + r] : c - n === r ? 1 : 0)));
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
      [a[i], a[p]] = [a[p], a[i]];
      const d = a[i][i];
      for (let c = 0; c < 2 * n; c++) a[i][c] /= d;
      for (let r = 0; r < n; r++) if (r !== i) { const k = a[r][i]; if (k !== 0) for (let c = 0; c < 2 * n; c++) a[r][c] -= k * a[i][c]; }
    }
    const o = new Array(n * n);
    for (let c = 0; c < n; c++) for (let r = 0; r < n; r++) o[c * n + r] = f32(a[r][n + c]);
    return o;
  };
  M_[`determinant${n}`] = (m) => {
    const a = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => m[c * n + r]));
    let det = 1;
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
      if (a[p][i] === 0) return 0;
      if (p !== i) { [a[i], a[p]] = [a[p], a[i]]; det = -det; }
      det *= a[i][i];
      for (let r = i + 1; r < n; r++) { const k = a[r][i] / a[i][i]; for (let c = i; c < n; c++) a[r][c] -= k * a[i][c]; }
    }
    return f32(det);
  };
}
// element-wise on a whole matrix
M_.madd = (a, b) => a.map((x, i) => f32(x + b[i]));
M_.msub = (a, b) => a.map((x, i) => f32(x - b[i]));
M_.mmulf = (a, s) => a.map((x) => f32(x * s));
M_.mdivf = (a, s) => a.map((x) => f32(x / s));
M_.mneg = (a) => a.map((x) => -x);

// ---- s&box-space rotations (quaternions xyzw): the same expressions as sgpu_cpu.hpp
const R = {
  sgRotationAxisAngle: (axis, deg) => {
    const h = f32(f32(deg * RAD) * 0.5), s = f32(Math.sin(h)), n = normalize3(axis);
    return [f32(n[0] * s), f32(n[1] * s), f32(n[2] * s), f32(Math.cos(h))];
  },
  // v + q.w * t + cross(qv, t), with t = 2 * cross(qv, v)
  sgRotate: (q, v) => {
    const qx = q[0], qy = q[1], qz = q[2], w = q[3], vx = v[0], vy = v[1], vz = v[2];
    const tx = f32(2 * f32(qy * vz - f32(qz * vy))), ty = f32(2 * f32(qz * vx - f32(qx * vz))), tz = f32(2 * f32(qx * vy - f32(qy * vx)));
    return [f32(f32(vx + f32(w * tx)) + f32(qy * tz - f32(qz * ty))), f32(f32(vy + f32(w * ty)) + f32(qz * tx - f32(qx * tz))),
      f32(f32(vz + f32(w * tz)) + f32(qx * ty - f32(qy * tx)))];
  },
  // vec4(a.w * bv + b.w * av + cross(av, bv), a.w * b.w - dot(av, bv))
  sgRotationMul: (a, b) => {
    const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
    return [f32(f32(f32(aw * bx) + f32(bw * ax)) + f32(ay * bz - f32(az * by))), f32(f32(f32(aw * by) + f32(bw * ay)) + f32(az * bx - f32(ax * bz))),
      f32(f32(f32(aw * bz) + f32(bw * az)) + f32(ax * by - f32(ay * bx))), f32(aw * bw - f32(f32(ax * bx + f32(ay * by)) + az * bz))];
  },
  sgForward: (q) => R.sgRotate(q, [1, 0, 0]),
  sgLeft: (q) => R.sgRotate(q, [0, 1, 0]),
  sgUp: (q) => R.sgRotate(q, [0, 0, 1]),
  sgRotationInverse: (q) => [-q[0], -q[1], -q[2], q[3]],
  sgRotationFromYaw: (d) => { const h = f32(f32(d * RAD) * 0.5); return [0, 0, f32(Math.sin(h)), f32(Math.cos(h))]; },
  sgRotationFromPitch: (d) => { const h = f32(f32(d * RAD) * 0.5); return [0, f32(Math.sin(h)), 0, f32(Math.cos(h))]; },
  sgRotationFromRoll: (d) => { const h = f32(f32(d * RAD) * 0.5); return [f32(Math.sin(h)), 0, 0, f32(Math.cos(h))]; },
  sgAnglesToRotation: (pitchYawRoll) => {
    const h = mul3f(radians3(pitchYawRoll), 0.5);
    const sp = f32(Math.sin(h[0])), cp = f32(Math.cos(h[0])), sy = f32(Math.sin(h[1])), cy = f32(Math.cos(h[1])), sr = f32(Math.sin(h[2])), cr = f32(Math.cos(h[2]));
    const srcp = f32(sr * cp), crsp = f32(cr * sp), crcp = f32(cr * cp), srsp = f32(sr * sp);
    return [f32(srcp * cy - f32(crsp * sy)), f32(crsp * cy + f32(srcp * sy)), f32(crcp * sy - f32(srsp * cy)), f32(crcp * cy + f32(srsp * sy))];
  },
  sgRotationToAngles: (q) => {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const sp = f32(2 * f32(w * y - f32(z * x)));
    const pitch = Math.abs(sp) >= 1 ? f32(S.sign(sp) * 90) : f32(f32(Math.asin(sp)) * DEG);
    const yaw = f32(f32(Math.atan2(f32(2 * f32(w * z + f32(x * y))), f32(1 - 2 * f32(y * y + f32(z * z))))) * DEG);
    const roll = f32(f32(Math.atan2(f32(2 * f32(w * x + f32(y * z))), f32(1 - 2 * f32(x * x + f32(y * y))))) * DEG);
    return [pitch, yaw, roll];
  },
  sgRotationLerp: (a, b, t) => normalize4(mix4f(a, dot4(a, b) < 0 ? neg4(b) : b, t)),
  sgRotationSlerp: (a, b, t) => {
    let c = dot4(a, b);
    if (c < 0) { b = neg4(b); c = -c; }
    if (c > 0.9995000243186951) return normalize4(mix4f(a, b, t));
    const th = f32(Math.acos(S.clamp(c, -1, 1)));
    const s1 = f32(Math.sin(f32(f32(1 - t) * th))), s2 = f32(Math.sin(f32(t * th))), s3 = f32(Math.sin(th));
    return [0, 1, 2, 3].map((i) => f32(f32(f32(a[i] * s1) + f32(b[i] * s2)) / s3));
  },
  sgPerpendicular: (v) => normalize3(G.cross(v, Math.abs(v[0]) < 0.8999999761581421 ? [1, 0, 0] : [0, 1, 0])),
};

const CONSTANTS = { SG_NONE: 0xFFFFFFFF, SG_KEY_LEFT: 37, SG_KEY_UP: 38, SG_KEY_RIGHT: 39, SG_KEY_DOWN: 40, SG_KEY_SPACE: 32, SG_KEY_SHIFT: 16, SG_KEY_CTRL: 17, SG_KEY_ESC: 27 };

// SgCpuFrame (comp_cpu.h comp_cpu_frame): the same 136 bytes on every platform (wasm32 pads its two pointers)
export const FRAME = {
  size: 136,
  time: 0, delta: 4, tickDelta: 8, frameDelta: 12, tick: 16, frame: 20, isTick: 24, player: 28,
  position: 32, rotation: 48, scale: 64, entity: 80, index: 84, enabled: 88, keys: 96, mouse: 104, mouseDelta: 120, log: 128,
  touch: 136,   // appended: the touch block pointer (SG_TOUCH_TEXELS x 4 floats)
};
// a record's header (comp.h): entity, slot, flags, then the fields from byte 16
export const RECORD = { entity: 0, slot: 4, flags: 8, fields: 16, ALIVE: 1, ENABLED: 2, STARTED: 4, DESTROY: 8 };

const SIZES = { float: 1, int: 1, uint: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4, ivec2: 2, ivec3: 3, ivec4: 4, uvec2: 2, uvec3: 3, uvec4: 4 };
const viewOf = (type) => (type[0] === "i" ? "I32" : type[0] === "u" || type === "bool" ? "U32" : "F32");

/**
 * The library one loaded project's code runs against.
 *   memory(): the wasm heap's ArrayBuffer as it is now (it is replaced when the heap grows; asked at every call)
 *   log(text): where sgLogText goes
 *   loopLimit: how many times the loops of one call may go around before loop() throws (code translated with loopGuard)
 */
export function createLib({ memory, log = (text) => console.log(text), loopLimit = 100e6, module = null }) {
  const mem = { buffer: null, F32: null, I32: null, U32: null, U8: null };
  let frame = 0;   // the frame block of the running call
  let loops = 0;   // loop conditions evaluated in the running call (loop())
  const refresh = () => {
    const b = memory();
    if (b !== mem.buffer || b.byteLength !== mem.U8.length) {
      mem.buffer = b; mem.F32 = new Float32Array(b); mem.I32 = new Int32Array(b); mem.U32 = new Uint32Array(b); mem.U8 = new Uint8Array(b);
    }
  };
  let calls = 0;

  // A block of memory as an object: one accessor pair per field, written out (new Function) so that each is a few
  // typed-array reads the engine inlines. `$` is the block's address; a float store rounds to float32 by itself.
  const block = (fields) => {
    const members = [], arrays = [];
    for (const [name, [type, offset, length]] of Object.entries(fields)) {
      const n = SIZES[type];
      if (!n || !/^\w+$/.test(name)) throw new Error(`a CPU component can't have ${type} fields yet (${name})`);
      const view = `mem.${viewOf(type)}`;
      const idx = Array.from({ length: n }, (_, i) => i), at = (i) => (i ? `p + ${i}` : "p");
      const get = type === "bool" ? `return a[p] !== 0;` : n === 1 ? `return a[p];` : `return [${idx.map((i) => `a[${at(i)}]`).join(", ")}];`;
      const set = type === "bool" ? `a[p] = v ? 1 : 0;` : n === 1 ? `a[p] = v;` : idx.map((i) => `a[${at(i)}] = v[${i}];`).join(" ");
      if (length) {
        // an array field: self.Marks.get(i), self.Marks.set(i, value)
        arrays.push(`this.${name} = { length: ${length}, get: (i) => { const a = ${view}, p = (this.$ + ${offset} + i * ${n * 4}) >> 2; ${get} }, `
          + `set: (i, v) => { const a = ${view}, p = (this.$ + ${offset} + i * ${n * 4}) >> 2; ${set} } };`);
      } else {
        members.push(`get ${name}() { const a = ${view}, p = (this.$ + ${offset}) >> 2; ${get} }`);
        members.push(`set ${name}(v) { const a = ${view}, p = (this.$ + ${offset}) >> 2; ${set} }`);
      }
    }
    const Block = new Function("mem", `"use strict"; return class { constructor() { this.$ = 0; ${arrays.join(" ")} }\n${members.join("\n")}\n};`)(mem);
    return new Block();
  };

  const frameObject = block({
    iTime: ["float", FRAME.time], iTimeDelta: ["float", FRAME.frameDelta], iTickDelta: ["float", FRAME.tickDelta], iTick: ["int", FRAME.tick],
    iFrame: ["int", FRAME.frame], iPlayer: ["int", FRAME.player], iMouse: ["vec4", FRAME.mouse], iMouseDelta: ["vec2", FRAME.mouseDelta],
    Position: ["vec3", FRAME.position], Rotation: ["vec4", FRAME.rotation], Scale: ["vec3", FRAME.scale],
    EntityId: ["uint", FRAME.entity], ComponentIndex: ["uint", FRAME.index], Enabled: ["int", FRAME.enabled],
  });

  const touchTexel = (k) => {
    const t = mem.U32[(frame + FRAME.touch) >> 2];
    if (!t || k < 0 || k >= 40) return [0, 0, 0, 0];
    const i = (t >> 2) + k * 4, F = mem.F32;
    return [F[i], F[i + 1], F[i + 2], F[i + 3]];
  };
  const key = (code, table) => { const keys = mem.U32[(frame + FRAME.keys) >> 2]; return keys ? mem.U8[keys + table + (code & 255)] : 0; };
  const E = {
    sgIsTick: () => mem.I32[(frame + FRAME.isTick) >> 2] !== 0,
    sgDeltaTime: () => mem.F32[(frame + FRAME.delta) >> 2],
    sgKey: (code) => key(code, 0),
    sgKeyPressed: (code) => key(code, 256),
    sgKeyToggled: (code) => key(code, 512),
    sgKeyDown: (code) => key(code, 0) > 0.5,
    sgAnalogMove: (_player, forward, back, left, right) => [key(forward, 0) - key(back, 0), key(left, 0) - key(right, 0), 0],
    sgLookDelta: (_player) => { const p = (frame + FRAME.mouseDelta) >> 2; return [f32(-mem.F32[p + 1] * 0.15000000596046448), f32(-mem.F32[p] * 0.15000000596046448), 0]; },
    sgLogText: (text) => log(String(text)),
    sgTouchTexel: (k) => touchTexel(k),
    sgTouchCount: () => touchTexel(0)[0] | 0,
    sgTouchFlags: () => touchTexel(0)[1] | 0,
    sgTouchScreen: () => ((touchTexel(0)[1] | 0) & 1) !== 0,
    sgTouchControls: () => ((touchTexel(0)[1] | 0) & 2) !== 0,
    sgTouchStick: () => { const t = touchTexel(0); return [t[2], t[3]]; },
    sgTouchPos: (i) => { const t = touchTexel(10 + 3 * i); return [t[0], t[1]]; },
    sgTouchId: (i) => touchTexel(10 + 3 * i)[2] | 0,
    sgTouchPhase: (i) => touchTexel(10 + 3 * i)[3] | 0,
    sgTouchDown: (i) => i < (touchTexel(0)[0] | 0) && (touchTexel(10 + 3 * i)[3] | 0) <= 1,
    sgTouchStart: (i) => { const t = touchTexel(11 + 3 * i); return [t[0], t[1]]; },
    sgTouchDelta: (i) => { const t = touchTexel(11 + 3 * i); return [t[2], t[3]]; },
    loop: (condition) => { if (++loops > loopLimit) throw new RangeError(`a loop went around more than ${loopLimit} times in one call: it would never end`); return condition; },
  };

  // Animation as code (shaders/components/sgpu_anim.glsl, its SGPU_CPU_JS back end): the host is the wasm engine's,
  // reached through comp_cpu.c's sgweb_anim_* exports (module(): the emscripten module). Records as scene.h has them
  // on wasm32: sg_scene_anim_inst (72 bytes), sg_scene_anim_clip (36), SgJointInfo (128), clip frames and poses as
  // 12 floats a joint (t4 r4 s4). The scratch poses live here.
  const A = (() => {
    const scratch = new Float32Array(16 * 256 * 12);
    let M = null, buf = 0, inst = 0, other = 0, info = 0, local = 0, trs = 0, bp = 0, et = 0;
    let n = 0, skel = 0, rig = 0, clips = 0, joints = 0, keep = 0, cur = 0, dbg = 0;
    const root = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1];
    const clipCache = new Map();
    const need = () => {
      if (M) return M;
      M = module && module();
      if (!M || typeof M._sgweb_anim_begin !== "function") { M = null; throw new Error("animation in a CPU component needs the engine's animation host (sgweb_anim_* exports)"); }
      // one block for every record the host fills: inst 72 (x2), clip 36, local 256 x 48, trs 40, bone 40, entity 40
      buf = M._malloc(72 + 72 + 36 + 256 * 48 + 40 + 40 + 40 + 64);
      inst = buf; other = inst + 72; info = other + 72; local = info + 36; trs = local + 256 * 48; bp = trs + 40; et = bp + 40;
      refresh();
      return M;
    };
    const vec = (p, k) => { const a = mem.F32, i = p >> 2; return k === 4 ? [a[i], a[i + 1], a[i + 2], a[i + 3]] : [a[i], a[i + 1], a[i + 2]]; };
    const clip = (c) => {
      let r = clipCache.get(c);
      if (r) return r;
      need();
      const ok = M._sgweb_anim_clip(c >>> 0, info) !== 0;
      refresh();
      const U = mem.U32, F = mem.F32, i = info >> 2;
      r = ok ? { frames: U[i], joints: U[i + 1], flags: U[i + 2], fps: F[i + 3], duration: F[i + 4], skeleton: U[i + 5], hash: U[i + 6], data: U[i + 7] }
             : { frames: 0, joints: 0, flags: 0, fps: 0, duration: 0, skeleton: 0xFFFFFFFF, hash: 0, data: 0 };
      clipCache.set(c, r);
      return r;
    };
    const frameAt = (c, f, j, k, size) => { const x = clip(c); if (!x.data) return k === 4 ? [0, 0, 0, 1] : k === 0 ? [0, 0, 0] : [1, 1, 1]; return vec(x.data + ((f * x.joints + j) * 12 + k) * 4, size); };
    const J = (j) => joints + j * 128;
    const begin = (entity, at) => {
      need();
      const ok = M._sgweb_anim_begin(entity >>> 0, at) !== 0;
      refresh();
      return ok;
    };
    return {
      sgaBegin: (entity) => {
        clipCache.clear();
        if (!begin(entity, inst)) { n = 0; return false; }
        const U = mem.U32, F = mem.F32, i = inst >> 2;
        n = U[i]; skel = U[i + 1]; rig = U[i + 2]; clips = U[i + 3]; joints = U[i + 4];
        for (let k = 0; k < 10; k++) root[k] = F[i + 5 + k];
        keep = U[i + 15]; cur = U[i + 16]; dbg = U[i + 17];
        return true;
      },
      sgaJointCount: () => n, sgaSkeleton: () => skel, sgaSelfRig: () => rig, sgaClipCount: () => clips,
      sgaRootT: () => [root[0], root[1], root[2]], sgaRootR: () => [root[3], root[4], root[5], root[6]], sgaRootS: () => [root[7], root[8], root[9]],
      sgaParent: (j) => mem.I32[J(j) >> 2], sgaHash: (j) => mem.U32[(J(j) >> 2) + 1], sgaSpan: (j) => mem.U32[(J(j) >> 2) + 2], sgaMirror: (j) => mem.U32[(J(j) >> 2) + 3],
      sgaRestT: (j) => vec(J(j) + 80, 3), sgaRestR: (j) => vec(J(j) + 96, 4), sgaRestS: (j) => vec(J(j) + 112, 3),
      sgaClipU: (c) => { const x = clip(c); return [x.frames, x.joints, x.flags, x.skeleton]; },
      sgaClipF: (c) => { const x = clip(c); return [x.fps, x.duration]; },
      sgaClipHash: (c) => clip(c).hash,
      sgaRig: (s) => { need(); return M._sgweb_anim_rig(s >>> 0) >>> 0; },
      sgaFrameT: (c, f, j) => frameAt(c, f, j, 0, 3), sgaFrameR: (c, f, j) => frameAt(c, f, j, 4, 4), sgaFrameS: (c, f, j) => frameAt(c, f, j, 8, 3),
      sgaScratchT: (i) => [scratch[i * 12], scratch[i * 12 + 1], scratch[i * 12 + 2]],
      sgaScratchR: (i) => [scratch[i * 12 + 4], scratch[i * 12 + 5], scratch[i * 12 + 6], scratch[i * 12 + 7]],
      sgaScratchS: (i) => [scratch[i * 12 + 8], scratch[i * 12 + 9], scratch[i * 12 + 10]],
      sgaScratchSet: (i, t, r, s) => { const o = i * 12; scratch[o] = t[0]; scratch[o + 1] = t[1]; scratch[o + 2] = t[2]; scratch[o + 4] = r[0]; scratch[o + 5] = r[1]; scratch[o + 6] = r[2]; scratch[o + 7] = r[3]; scratch[o + 8] = s[0]; scratch[o + 9] = s[1]; scratch[o + 10] = s[2]; },
      sgaKeep: (i) => (keep ? vec(keep + i * 16, 4) : [0, 0, 0, 0]),
      sgaKeepSet: (i, v) => { if (!keep) return; const p = (keep >> 2) + i * 4, F = mem.F32; F[p] = v[0]; F[p + 1] = v[1]; F[p + 2] = v[2]; F[p + 3] = v[3]; },
      sgaCurrentT: (j) => vec(cur + j * 48, 3), sgaCurrentR: (j) => vec(cur + j * 48 + 16, 4), sgaCurrentS: (j) => vec(cur + j * 48 + 32, 3),
      sgaDbg: (i, w) => { if (dbg) mem.U32[(dbg >> 2) + i] = w >>> 0; },
      sgaCommitJoint: (j, t, r, s) => { need(); const F = mem.F32, p = (local >> 2) + j * 12; F[p] = t[0]; F[p + 1] = t[1]; F[p + 2] = t[2]; F[p + 3] = 0; F[p + 4] = r[0]; F[p + 5] = r[1]; F[p + 6] = r[2]; F[p + 7] = r[3]; F[p + 8] = s[0]; F[p + 9] = s[1]; F[p + 10] = s[2]; F[p + 11] = 0; },
      sgaCommit: (entity, count, t, r, s, dt) => {
        need();
        const F = mem.F32, p = trs >> 2;
        F[p] = t[0]; F[p + 1] = t[1]; F[p + 2] = t[2]; F[p + 3] = r[0]; F[p + 4] = r[1]; F[p + 5] = r[2]; F[p + 6] = r[3]; F[p + 7] = s[0]; F[p + 8] = s[1]; F[p + 9] = s[2];
        M._sgweb_anim_commit(entity >>> 0, local, count >>> 0, trs, dt);
        refresh();
      },
      // a clip of any entity by name, outside Animate too (Clips.Length / Duration): its own inst record, so an
      // Animate in progress keeps the one it began
      sgaClipLengthOf: (entity, hash, duration) => {
        if (!begin(entity, other)) return 0;
        const U = mem.U32, i = other >> 2, sk = U[i + 1], rg = U[i + 2], count = U[i + 3];
        for (let c = 0; c < count; c++) {
          const x = clip(c);
          if (x.hash !== hash >>> 0 || !x.frames) continue;
          if (x.skeleton !== sk && (M._sgweb_anim_rig(x.skeleton) >>> 0) !== rg) continue;
          return !duration && (x.flags & 4) && x.fps > 0 ? f32(x.frames / x.fps) : x.duration;
        }
        return 0;
      },
      sgaBone: (entity, hash) => { need(); const ok = M._sgweb_anim_bone(entity >>> 0, hash >>> 0, bp, bp + 12, bp + 28) !== 0; refresh(); return ok; },
      sgaBoneP: () => vec(bp, 3), sgaBoneR: () => vec(bp + 12, 4), sgaBoneV: () => vec(bp + 28, 3),
      sgaEntity: (entity) => { need(); const ok = M._sgweb_anim_entity(entity >>> 0, et) !== 0; refresh(); return ok; },
      sgaEntityT: () => vec(et, 3), sgaEntityR: () => vec(et + 12, 4), sgaEntityS: () => vec(et + 28, 3),
    };
  })();

  const sg = {
    ...S, ...V, ...G, ...M_, ...R, ...E, ...A, ...CONSTANTS,
    mem,
    frame: frameObject,
    /** The record of the running instance: record({ Speed: ["float", 16], Marks: ["float", 32, 8] }); `$` is its address. */
    record: block,
    /** What the runtime calls: fn once per record, count records of stride bytes from recordsPtr, with the frame at framePtr. */
    entry(self, fn, stride) {
      return (framePtr, recordsPtr, count) => {
        // A grown heap is another buffer: the old one is detached (its views have length 0), or, when the memory is
        // shared, too short for what is new. Checked at every call; the buffer itself is asked for now and then.
        if (recordsPtr + count * stride > mem.U8.length || framePtr + FRAME.size > mem.U8.length || (++calls & 4095) === 0) refresh();
        frame = frameObject.$ = framePtr;
        loops = 0;
        for (let i = 0, p = recordsPtr; i < count; i++, p += stride) { self.$ = p; fn(); }
      };
    },
  };
  refresh();
  return sg;
}

/** Runs translate.js's output against a library: the project's entry points, { sgcpu_<Type>_<Event>(framePtr, recordsPtr, count) }. */
export function instantiate(js, sg, sourceURL = "sgpu-cpu/game.js") {
  const factory = (0, eval)(`${js}\n//# sourceURL=${sourceURL}`);
  return factory(sg);
}

/** Every name generated code can take from the library (translate.js keeps user names clear of them). */
export function libraryNames() {
  return Object.keys(createLib({ memory: () => new ArrayBuffer(8) }));
}
