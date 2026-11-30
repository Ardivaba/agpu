// translate.js — the web's C++ compiler for CPU components: the project's CPU-side source to JavaScript.
//
// Natively comp_cpu.c writes the project's CPU components into one C++ file (game.cpp: the generated GLSL of each
// type in a namespace, its fields as macros onto the instance record) and compiles it against sgpu_cpu.hpp. There is
// no C++ compiler in a browser, so here the same game.cpp text (the `#include "sgpu_cpu.hpp"` line is ignored: lib.js
// stands in for it) becomes JavaScript with the same entry points, sgcpu_<Type>_<Event>, working on the same bytes:
// the records and the frame block in the wasm heap.
//
//   translate(source, { types })  ->  { js, map, types, entries }
//
// The language is the GLSL gsc emits, with the C++ spellings comp_cpu.c's cpu_prepare adds (`1.0f`, `T& x`). It is
// tokenized, preprocessed (#if / #ifdef / #define / #line), parsed and type-checked: JavaScript has no operator
// overloading, so every expression's type decides what is written (`a + b` on vec3 is add3(a, b); on float it is
// f32(a + b); on int (a + b) | 0). What comes out keeps the source's names and statement order, with
// `// Code/File.gs:12` comments where the source's line jumps, and `map` gives the source line of every output line.
//
// Errors are thrown as a TranslateError whose message is `file:line: error: text` lines, one per problem, at the
// component's own file and line.
//
// No dependencies; lib.js implements every name the output uses (test/unit.test.mjs checks the two agree).

export class TranslateError extends Error {
  constructor(diagnostics) {
    super(diagnostics.map((d) => `${d.file}:${d.line}: error: ${d.message}`).join("\n"));
    this.name = "TranslateError";
    this.diagnostics = diagnostics;
  }
}

class Problem extends Error {
  constructor(loc, message) { super(message); this.loc = loc; }
}
const fail = (loc, message) => { throw new Problem(loc, message); };

// ------------------------------------------------------------------ types

const T = {};
const scalar = (name) => (T[name] = { kind: "scalar", base: name, n: 1, name });
scalar("float"); scalar("int"); scalar("uint"); scalar("bool");
T.void = { kind: "void", name: "void" };
T.string = { kind: "string", name: "string" };
for (const [prefix, base] of [["vec", "float"], ["ivec", "int"], ["uvec", "uint"], ["bvec", "bool"]])
  for (const n of [2, 3, 4]) T[prefix + n] = { kind: "vec", base, n, name: prefix + n };
for (const n of [2, 3, 4]) T["mat" + n] = { kind: "mat", base: "float", n, name: "mat" + n };
T.double = T.float;
T.sg_bool32 = T.bool;   // a bool as a record stores it (sgpu_cpu.hpp)

const vecOf = (base, n) => (n === 1 ? T[base] : T[{ float: "vec", int: "ivec", uint: "uvec", bool: "bvec" }[base] + n]);
const arrayOf = (elem, len) => ({ kind: "array", elem, len, name: `${elem.name}[${len ?? ""}]` });
const same = (a, b) => a === b || (a.kind === "array" && b.kind === "array" && same(a.elem, b.elem) && a.len === b.len);
const isNum = (t) => t.kind === "scalar" && t !== T.bool;
const isAggregate = (t) => t.kind === "vec" || t.kind === "mat" || t.kind === "struct" || t.kind === "array";
const PRE = { float: "", int: "i", uint: "u" };

// ------------------------------------------------------------------ what the library has (lib.js)

const BUILTINS = new Map();
const sig = (name, params, ret, js = name) => {
  if (!BUILTINS.has(name)) BUILTINS.set(name, []);
  BUILTINS.get(name).push({ params: params.map((p) => (typeof p === "string" ? T[p] : p)), ret: typeof ret === "string" ? T[ret] : ret, js, builtin: true });
};
const VN = [2, 3, 4];
// lib.js's vectorName: sin3, mix4; exp_2 and atan2_3 where the plain name would read as another function
const vectorName = (name, n) => (/\d$/.test(name) || ["exp2", "log2", "atan2"].includes(name + n) ? `${name}_${n}` : name + n);
for (const f of ["sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "exp", "log", "exp2", "log2", "sqrt", "inversesqrt",
  "abs", "floor", "ceil", "trunc", "round", "fract", "sign", "radians", "degrees"]) {
  sig(f, ["float"], "float");
  for (const n of VN) sig(f, ["vec" + n], "vec" + n, vectorName(f, n));
}
sig("abs", ["int"], "int", "iabs"); sig("sign", ["int"], "int", "sign");
for (const f of ["min", "max", "mod", "pow", "atan", "step"]) {
  const js = f === "atan" ? "atan2" : f;
  sig(f, ["float", "float"], "float", js);
  for (const n of VN) {
    sig(f, ["vec" + n, "vec" + n], "vec" + n, vectorName(js, n));
    if (f === "step") sig(f, ["float", "vec" + n], "vec" + n, `${js}f${n}`);
    else if (f !== "atan") sig(f, ["vec" + n, "float"], "vec" + n, `${vectorName(js, n)}f`);
  }
}
for (const t of ["int", "uint"]) { sig("min", [t, t], t); sig("max", [t, t], t); sig("clamp", [t, t, t], t); }
sig("clamp", ["float", "float", "float"], "float");
sig("mix", ["float", "float", "float"], "float");
sig("smoothstep", ["float", "float", "float"], "float");
sig("length", ["float"], "float"); sig("distance", ["float", "float"], "float");
for (const n of VN) {
  const v = "vec" + n;
  sig("clamp", [v, v, v], v, "clamp" + n); sig("clamp", [v, "float", "float"], v, `clamp${n}f`);
  sig("mix", [v, v, v], v, "mix" + n); sig("mix", [v, v, "float"], v, `mix${n}f`);
  sig("smoothstep", [v, v, v], v, "smoothstep" + n); sig("smoothstep", ["float", "float", v], v, `smoothstepf${n}`);
  sig("dot", [v, v], "float", "dot" + n); sig("length", [v], "float", "length" + n); sig("distance", [v, v], "float", "distance" + n);
  sig("normalize", [v], v, "normalize" + n); sig("reflect", [v, v], v, "reflect" + n);
  const m = "mat" + n;
  sig("transpose", [m], m, "transpose" + n); sig("inverse", [m], m, "inverse" + n); sig("determinant", [m], "float", "determinant" + n);
}
sig("cross", ["vec3", "vec3"], "vec3");
sig("isnan", ["float"], "bool"); sig("isinf", ["float"], "bool");
sig("floatBitsToUint", ["float"], "uint"); sig("floatBitsToInt", ["float"], "int");
sig("uintBitsToFloat", ["uint"], "float"); sig("intBitsToFloat", ["int"], "float"); sig("floatBitsToUintF", ["uint"], "float");
// the engine helpers of sgpu_cpu.hpp
sig("sgIsTick", [], "bool"); sig("sgDeltaTime", [], "float");
sig("sgKey", ["int"], "float"); sig("sgKeyPressed", ["int"], "float"); sig("sgKeyToggled", ["int"], "float"); sig("sgKeyDown", ["int"], "bool");
sig("sgRotationAxisAngle", ["vec3", "float"], "vec4"); sig("sgRotate", ["vec4", "vec3"], "vec3"); sig("sgRotationMul", ["vec4", "vec4"], "vec4");
sig("sgForward", ["vec4"], "vec3"); sig("sgLeft", ["vec4"], "vec3"); sig("sgUp", ["vec4"], "vec3"); sig("sgRotationInverse", ["vec4"], "vec4");
sig("sgRotationFromYaw", ["float"], "vec4"); sig("sgRotationFromPitch", ["float"], "vec4"); sig("sgRotationFromRoll", ["float"], "vec4");
sig("sgAnglesToRotation", ["vec3"], "vec4"); sig("sgRotationToAngles", ["vec4"], "vec3");
sig("sgRotationLerp", ["vec4", "vec4", "float"], "vec4"); sig("sgRotationSlerp", ["vec4", "vec4", "float"], "vec4");
sig("sgPerpendicular", ["vec3"], "vec3"); sig("sgAnalogMove", ["int", "int", "int", "int", "int"], "vec3"); sig("sgLookDelta", ["int"], "vec3");
sig("sgLogText", ["string"], "void");
// touch (the frame's touch block, src/game/touch.h): what a [NetInput] Capture() and CPU components read on phones
sig("sgTouchTexel", ["int"], "vec4"); sig("sgTouchCount", [], "int"); sig("sgTouchFlags", [], "int"); sig("sgTouchScreen", [], "bool");
sig("sgTouchControls", [], "bool"); sig("sgTouchStick", [], "vec2"); sig("sgTouchPos", ["int"], "vec2"); sig("sgTouchId", ["int"], "int");
sig("sgTouchPhase", ["int"], "int"); sig("sgTouchDown", ["int"], "bool"); sig("sgTouchStart", ["int"], "vec2"); sig("sgTouchDelta", ["int"], "vec2");
// animation as code on the web (shaders/components/sgpu_anim.glsl, SGPU_CPU_JS): the host, implemented by lib.js
// against the wasm engine's scene_anim.c (comp_cpu.c's anim host). sgaBegin selects the entity the others read.
sig("sgaBegin", ["uint"], "bool"); sig("sgaJointCount", [], "uint"); sig("sgaSkeleton", [], "uint"); sig("sgaSelfRig", [], "uint");
sig("sgaClipCount", [], "uint"); sig("sgaRootT", [], "vec3"); sig("sgaRootR", [], "vec4"); sig("sgaRootS", [], "vec3");
sig("sgaParent", ["uint"], "int"); sig("sgaHash", ["uint"], "uint"); sig("sgaSpan", ["uint"], "uint"); sig("sgaMirror", ["uint"], "uint");
sig("sgaRestT", ["uint"], "vec3"); sig("sgaRestR", ["uint"], "vec4"); sig("sgaRestS", ["uint"], "vec3");
sig("sgaClipU", ["uint"], "uvec4"); sig("sgaClipF", ["uint"], "vec2"); sig("sgaClipHash", ["uint"], "uint"); sig("sgaRig", ["uint"], "uint");
sig("sgaFrameT", ["uint", "uint", "uint"], "vec3"); sig("sgaFrameR", ["uint", "uint", "uint"], "vec4"); sig("sgaFrameS", ["uint", "uint", "uint"], "vec3");
sig("sgaScratchT", ["uint"], "vec3"); sig("sgaScratchR", ["uint"], "vec4"); sig("sgaScratchS", ["uint"], "vec3");
sig("sgaScratchSet", ["uint", "vec3", "vec4", "vec3"], "void");
sig("sgaKeep", ["uint"], "vec4"); sig("sgaKeepSet", ["uint", "vec4"], "void");
sig("sgaCurrentT", ["uint"], "vec3"); sig("sgaCurrentR", ["uint"], "vec4"); sig("sgaCurrentS", ["uint"], "vec3");
sig("sgaDbg", ["uint", "uint"], "void"); sig("sgaCommitJoint", ["uint", "vec3", "vec4", "vec3"], "void");
sig("sgaCommit", ["uint", "uint", "vec3", "vec4", "vec3", "float"], "void");
sig("sgaClipLengthOf", ["uint", "uint", "bool"], "float");
sig("sgaBone", ["uint", "uint"], "bool"); sig("sgaBoneP", [], "vec3"); sig("sgaBoneR", [], "vec4"); sig("sgaBoneV", [], "vec3");
sig("sgaEntity", ["uint"], "bool"); sig("sgaEntityT", [], "vec3"); sig("sgaEntityR", [], "vec4"); sig("sgaEntityS", [], "vec3");

// the frame block (SgCpuFrame), by the names sgpu_cpu.hpp's macros give its members
const FRAME_NAMES = {
  iTime: T.float, iTimeDelta: T.float, iTickDelta: T.float, iTick: T.int, iFrame: T.int, iPlayer: T.int, iMouse: T.vec4, iMouseDelta: T.vec2,
  Position: T.vec3, Rotation: T.vec4, Scale: T.vec3, EntityId: T.uint, ComponentIndex: T.uint, Enabled: T.int,
};
const CONSTANTS = { SG_NONE: T.uint, SG_KEY_LEFT: T.int, SG_KEY_UP: T.int, SG_KEY_RIGHT: T.int, SG_KEY_DOWN: T.int, SG_KEY_SPACE: T.int, SG_KEY_SHIFT: T.int, SG_KEY_CTRL: T.int, SG_KEY_ESC: T.int };
// what the engine has on the GPU and a CPU component can't call (a better message than "unknown")
const GPU_ONLY = /^(sg[A-Z]|i[A-Z]|texture|texelFetch|imageLoad|imageStore|dFd[xy]|fwidth|gl_|barrier|atomic)/;

/** Every library name the output can use: lib.js must define each (the unit tests check). */
export function libraryNames() {
  const names = new Set(["f32", "int", "uint", "first", "cross", "equal", "copy", "copyArray", "zeros", "arrayOf", "setAt", "swizzle", "swizzleSet",
    "madd", "msub", "mmulf", "mdivf", "mneg", "record", "entry", "frame", "loop", ...Object.keys(CONSTANTS)]);
  for (const list of BUILTINS.values()) for (const s of list) names.add(s.js);
  for (const n of VN) {
    for (const pre of ["", "i", "u"]) {
      names.add(`${pre}vec${n}`); names.add(`${pre}neg${n}`);
      for (const op of ["add", "sub", "mul", "div", "rem"]) if (!(op === "rem" && pre === "")) { names.add(`${pre}${op}${n}`); names.add(`${pre}${op}${n}f`); names.add(`${pre}${op}f${n}`); }
    }
    for (const f of ["equal", "mat", "col", "setCol", "mmul", "mulmv", "mulvm"]) names.add(f + n);
  }
  return [...names];
}
const LIB_NAMES = new Set(libraryNames());
const JS_RESERVED = new Set(("break case catch class const continue debugger default delete do else enum export extends false finally for function if "
  + "implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void "
  + "while with yield await async arguments eval undefined NaN Infinity Math Object Array Number String Function self sg entries").split(" "));

// ------------------------------------------------------------------ the tokenizer

const PUNCT = ["<<=", ">>=", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "==", "!=", "<=", ">=", "&&", "||", "^^", "<<", ">>", "::",
  "+", "-", "*", "/", "%", "=", "<", ">", "!", "~", "&", "|", "^", "?", ":", ";", ",", ".", "(", ")", "[", "]", "{", "}"];
const isIdStart = (c) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";
const isDigit = (c) => c >= "0" && c <= "9";
const isIdChar = (c) => isIdStart(c) || isDigit(c);

/** Tokens of text; a preprocessor line is one token { t: "pp", v: the line without its # }. `row` counts the text's lines from 0. */
function tokenize(text, file, firstRow = 0) {
  const tokens = [];
  let i = 0, row = firstRow, lineStart = true;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === "\n") { row++; i++; lineStart = true; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }
    if (c === "/" && text[i + 1] === "/") { while (i < n && text[i] !== "\n") i++; continue; }
    if (c === "/" && text[i + 1] === "*") {
      const e = text.indexOf("*/", i + 2), end = e < 0 ? n : e + 2;
      for (let k = i; k < end; k++) if (text[k] === "\n") row++;
      i = end;
      continue;
    }
    if (c === "#" && lineStart) {
      let e = i;
      while (e < n && text[e] !== "\n") e++;
      tokens.push({ t: "pp", v: text.slice(i + 1, e).trim(), row, file });
      i = e;
      continue;
    }
    lineStart = false;
    if (c === '"') {
      let e = i + 1, s = "";
      while (e < n && text[e] !== '"' && text[e] !== "\n") {
        if (text[e] === "\\" && e + 1 < n) { const x = text[e + 1]; s += x === "n" ? "\n" : x === "t" ? "\t" : x; e += 2; } else s += text[e++];
      }
      tokens.push({ t: "str", v: s, row, file });
      i = e + 1;
      continue;
    }
    if (isDigit(c) || (c === "." && isDigit(text[i + 1] || ""))) {
      let e = i, isFloat = false;
      if (c === "0" && (text[i + 1] === "x" || text[i + 1] === "X")) { e += 2; while (/[0-9a-fA-F]/.test(text[e] || "")) e++; }
      else {
        while (isDigit(text[e] || "")) e++;
        if (text[e] === ".") { isFloat = true; e++; while (isDigit(text[e] || "")) e++; }
        if ((text[e] === "e" || text[e] === "E") && (isDigit(text[e + 1] || "") || ((text[e + 1] === "+" || text[e + 1] === "-") && isDigit(text[e + 2] || "")))) {
          isFloat = true; e += 2; while (isDigit(text[e] || "")) e++;
        }
      }
      const digits = text.slice(i, e);
      let unsigned = false;
      if (isFloat) { if (text[e] === "f" || text[e] === "F") e++; else if ((text[e] === "l" || text[e] === "L") && (text[e + 1] === "f" || text[e + 1] === "F")) e += 2; }
      else if (text[e] === "f" || text[e] === "F") { isFloat = true; e++; }
      else while (text[e] === "u" || text[e] === "U") { unsigned = true; e++; }
      tokens.push({ t: "num", v: digits, isFloat, unsigned, row, file });
      i = e;
      continue;
    }
    if (isIdStart(c)) {
      let e = i + 1;
      while (e < n && isIdChar(text[e])) e++;
      tokens.push({ t: "id", v: text.slice(i, e), row, file });
      i = e;
      continue;
    }
    const p = PUNCT.find((q) => text.startsWith(q, i));
    if (!p) fail({ file, line: row + 1 }, `unexpected character '${c}'`);
    tokens.push({ t: "op", v: p, row, file });
    i += p.length;
  }
  return tokens;
}

// ------------------------------------------------------------------ the preprocessor

/** #if / #ifdef / #define / #line applied: the tokens that remain, each with the file and line it came from. */
function preprocess(tokens, defines, file) {
  const out = [];
  const macros = new Map(defines);
  const stack = [];           // { active, taken, parent }
  let active = true;
  let lineFile = file, lineBase = 1, lineRow = 0;   // the line of row r is lineBase + (r - lineRow)
  const locOf = (tok) => ({ file: lineFile, line: lineBase + (tok.row - lineRow) });

  const evalIf = (text, loc) => {
    const toks = tokenize(text, lineFile);
    let p = 0;
    const peek = () => toks[p], next = () => toks[p++];
    const primary = () => {
      const t = next();
      if (!t) fail(loc, "#if: the expression ends early");
      if (t.t === "num") return Number(t.v);
      if (t.t === "id" && t.v === "defined") {
        const paren = peek() && peek().v === "(";
        if (paren) next();
        const name = next();
        if (paren) next();
        return macros.has(name.v) ? 1 : 0;
      }
      if (t.t === "id") { const m = macros.get(t.v); return m && m.body.length === 1 && m.body[0].t === "num" ? Number(m.body[0].v) : 0; }
      if (t.v === "(") { const v = or(); next(); return v; }
      if (t.v === "!") return primary() ? 0 : 1;
      if (t.v === "-") return -primary();
      fail(loc, `#if: unexpected '${t.v}'`);
    };
    const cmp = () => {
      let v = primary();
      while (peek() && ["==", "!=", "<", ">", "<=", ">="].includes(peek().v)) {
        const op = next().v, r = primary();
        v = (op === "==" ? v === r : op === "!=" ? v !== r : op === "<" ? v < r : op === ">" ? v > r : op === "<=" ? v <= r : v >= r) ? 1 : 0;
      }
      return v;
    };
    const and = () => { let v = cmp(); while (peek() && peek().v === "&&") { next(); const r = cmp(); v = v && r ? 1 : 0; } return v; };
    const or = () => { let v = and(); while (peek() && peek().v === "||") { next(); const r = and(); v = v || r ? 1 : 0; } return v; };
    return or() !== 0;
  };

  const expand = (tok, loc, hide, sink, rest) => {
    // tok is an identifier; rest() / rest.peek() read the tokens after it (a function-like macro's arguments)
    const m = macros.get(tok.v);
    if (!m || hide.has(tok.v)) { sink.push({ ...tok, ...loc }); return; }
    let body = m.body;
    if (m.params) {
      if (!rest.peek() || rest.peek().v !== "(") { sink.push({ ...tok, ...loc }); return; }
      rest.next();
      const args = [[]];
      for (let depth = 0; ;) {
        const t = rest.next();
        if (!t) fail(loc, `the arguments of the macro ${tok.v} don't end`);
        if (t.v === "(") depth++;
        if (t.v === ")") { if (depth === 0) break; depth--; }
        if (t.v === "," && depth === 0) { args.push([]); continue; }
        args[args.length - 1].push(t);
      }
      body = body.flatMap((b) => { const k = b.t === "id" ? m.params.indexOf(b.v) : -1; return k >= 0 ? args[k] || [] : [b]; });
    }
    const inner = new Set(hide).add(tok.v);
    for (let k = 0; k < body.length; k++) {
      const b = body[k];
      if (b.t === "id") expand(b, loc, inner, sink, { peek: () => body[k + 1], next: () => body[++k] });
      else sink.push({ ...b, ...loc });
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.t !== "pp") {
      if (!active) continue;
      const loc = locOf(tok);
      if (tok.t === "id" && macros.has(tok.v)) expand(tok, loc, new Set(), out, { peek: () => tokens[i + 1], next: () => tokens[++i] });
      else out.push({ ...tok, ...loc });
      continue;
    }
    const loc = locOf(tok);
    const m = /^([a-z]+)\s*(.*)$/.exec(tok.v);
    if (!m) continue;
    const [, word, rest] = m;
    if (word === "if" || word === "ifdef" || word === "ifndef") {
      const value = !active ? false : word === "if" ? evalIf(rest, loc) : macros.has(rest.trim().split(/\s/)[0]) === (word === "ifdef");
      stack.push({ parent: active, taken: value });
      active = active && value;
    } else if (word === "elif" || word === "else") {
      const top = stack[stack.length - 1];
      if (!top) fail(loc, `#${word} without #if`);
      const value = top.parent && !top.taken && (word === "else" || evalIf(rest, loc));
      active = value;
      if (value) top.taken = true;
    } else if (word === "endif") {
      const top = stack.pop();
      if (!top) fail(loc, "#endif without #if");
      active = top.parent;
    } else if (!active) continue;
    else if (word === "line") {
      const lm = /^(\d+)\s*(?:"([^"]*)")?/.exec(rest);
      if (lm) { lineBase = Number(lm[1]); lineRow = tok.row + 1; if (lm[2] !== undefined) lineFile = lm[2]; }
    } else if (word === "define") {
      const dm = /^([A-Za-z_]\w*)(\(([^)]*)\))?\s*(.*)$/.exec(rest);
      if (!dm) fail(loc, "#define: a name is expected");
      macros.set(dm[1], { params: dm[2] !== undefined ? dm[3].split(",").map((s) => s.trim()).filter(Boolean) : null, body: tokenize(dm[4], lineFile) });
    } else if (word === "undef") macros.delete(rest.trim());
    else if (word === "error") fail(loc, `#error ${rest}`);
    // #include, #pragma, #extension, #version: nothing to do here
  }
  return out;
}

// ------------------------------------------------------------------ the parser

const QUALIFIERS = new Set(["const", "in", "out", "inout", "highp", "mediump", "lowp", "precise", "static", "inline", "constexpr"]);
const BINARY = [["||"], ["^^"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", ">", "<=", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];
const ASSIGN = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="]);

function parse(tokens, file) {
  let p = 0;
  const structs = new Map();
  const eofLoc = tokens.length ? { file: tokens[tokens.length - 1].file, line: tokens[tokens.length - 1].line } : { file, line: 1 };
  const peek = (k = 0) => tokens[p + k] || { t: "eof", v: "end of file", ...eofLoc };
  const next = () => tokens[p++] || { t: "eof", v: "end of file", ...eofLoc };
  const loc = (tok = peek()) => ({ file: tok.file, line: tok.line });
  const is = (v, k = 0) => { const t = peek(k); return (t.t === "op" || t.t === "id") && t.v === v; };
  const accept = (v) => (is(v) ? (p++, true) : false);
  const expect = (v) => { if (!is(v)) fail(loc(), `'${v}' expected before '${peek().v}'`); return next(); };
  const isTypeName = (k = 0) => { const t = peek(k); return t.t === "id" && (Object.hasOwn(T, t.v) || structs.has(t.v)); };
  const startsType = () => { const t = peek(); return t.t === "id" && (QUALIFIERS.has(t.v) || isTypeName()); };

  // qualifiers and a type name; `float[3]` too
  const typeSpec = () => {
    const q = { isConst: false, mode: "in" };
    while (peek().t === "id" && QUALIFIERS.has(peek().v)) {
      const v = next().v;
      if (v === "const" || v === "constexpr") q.isConst = true;
      if (v === "out" || v === "inout") q.mode = v;
    }
    const tok = next();
    if (tok.t !== "id" || !(Object.hasOwn(T, tok.v) || structs.has(tok.v))) fail(loc(tok), `a type is expected before '${tok.v}'`);
    let type = Object.hasOwn(T, tok.v) ? T[tok.v] : structs.get(tok.v);
    if (is("[")) type = arraySuffix(type);
    return { ...q, type };
  };
  const arraySuffix = (elem) => {
    expect("[");
    const size = is("]") ? null : expression();
    expect("]");
    if (is("[")) fail(loc(), "arrays of arrays are not supported in CPU code");
    return { kind: "array", elem, len: null, sizeExpr: size, name: `${elem.name}[]` };
  };

  const primary = () => {
    const tok = next(), at = loc(tok);
    if (tok.t === "num") return { k: "num", tok, loc: at };
    if (tok.t === "str") return { k: "str", v: tok.v, loc: at };
    if (tok.v === "(" && tok.t === "op") { const e = expression(); expect(")"); return { k: "paren", e, loc: at }; }
    if (tok.t === "id") {
      if (tok.v === "true" || tok.v === "false") return { k: "bool", v: tok.v === "true", loc: at };
      if (Object.hasOwn(T, tok.v) || structs.has(tok.v)) {
        let type = Object.hasOwn(T, tok.v) ? T[tok.v] : structs.get(tok.v);
        if (is("[")) type = arraySuffix(type);
        if (is("{")) return { k: "ctor", type, args: braceList(), loc: at };
        expect("(");
        return { k: "ctor", type, args: args(), loc: at };
      }
      if (is("(")) { next(); return { k: "call", name: tok.v, args: args(), loc: at }; }
      return { k: "id", name: tok.v, loc: at };
    }
    fail(at, `unexpected '${tok.v}'`);
  };
  const args = () => {
    const list = [];
    if (accept(")")) return list;
    if (is("void") && is(")", 1)) { next(); next(); return list; }
    do list.push(assignment()); while (accept(","));
    expect(")");
    return list;
  };
  const braceList = () => {
    expect("{");
    const list = [];
    while (!is("}")) { list.push(is("{") ? { k: "braces", args: braceList(), loc: loc() } : assignment()); if (!accept(",")) break; }
    expect("}");
    return list;
  };
  const postfix = () => {
    let e = primary();
    for (;;) {
      const at = loc();
      if (accept("[")) { const i = expression(); expect("]"); e = { k: "index", e, i, loc: at }; }
      else if (is(".") && peek().t === "op") {
        next();
        const name = next();
        if (name.t !== "id") fail(at, `a member name is expected after '.'`);
        if (is("(")) { next(); const a = args(); e = { k: "method", e, name: name.v, args: a, loc: at }; }
        else e = { k: "member", e, name: name.v, loc: at };
      } else if (is("++") || is("--")) e = { k: "incdec", op: next().v, prefix: false, e, loc: at };
      else return e;
    }
  };
  const unary = () => {
    const tok = peek(), at = loc();
    if (tok.t === "op" && ["-", "+", "!", "~"].includes(tok.v)) { next(); return { k: "unary", op: tok.v, e: unary(), loc: at }; }
    if (tok.t === "op" && (tok.v === "++" || tok.v === "--")) { next(); return { k: "incdec", op: tok.v, prefix: true, e: unary(), loc: at }; }
    return postfix();
  };
  const binary = (level) => {
    if (level === BINARY.length) return unary();
    let l = binary(level + 1);
    while (peek().t === "op" && BINARY[level].includes(peek().v)) {
      const at = loc(), op = next().v;
      l = { k: "binary", op, l, r: binary(level + 1), loc: at };
    }
    return l;
  };
  const ternary = () => {
    const c = binary(0);
    if (!is("?")) return c;
    const at = loc();
    next();
    const a = expression();
    expect(":");
    return { k: "ternary", c, a, b: assignment(), loc: at };
  };
  const assignment = () => {
    const l = ternary();
    if (peek().t === "op" && ASSIGN.has(peek().v)) { const at = loc(), op = next().v; return { k: "assign", op, l, r: assignment(), loc: at }; }
    return l;
  };
  const expression = () => {
    let e = assignment();
    while (is(",")) { const at = loc(); next(); e = { k: "comma", l: e, r: assignment(), loc: at }; }
    return e;
  };

  // `float a = 1.0, b[3];` after its type
  const declarators = (spec, at) => {
    const vars = [];
    do {
      const name = next();
      if (name.t !== "id") fail(loc(name), `a name is expected before '${name.v}'`);
      let type = spec.type;
      if (is("[")) type = arraySuffix(type);
      let init = null;
      if (accept("=")) init = is("{") ? { k: "braces", args: braceList(), loc: loc() } : assignment();
      else if (is("{")) init = { k: "braces", args: braceList(), loc: loc() };
      else if (is("(")) { next(); init = { k: "ctor", type, args: args(), loc: loc(name) }; }   // C++: vec3 v(1, 2, 3);
      vars.push({ name: name.v, type, init, loc: loc(name) });
    } while (accept(","));
    expect(";");
    return { k: "decl", isConst: spec.isConst, vars, loc: at };
  };

  const isDeclaration = () => {
    if (!startsType()) return false;
    if (QUALIFIERS.has(peek().v)) return true;
    if (peek(1).t === "id") return true;                       // float x
    if (!is("[", 1)) return false;                             // vec3(...)
    let k = 2, depth = 1;                                      // float[3] x  /  float[3](...)
    while (depth && peek(k).t !== "eof") { if (is("[", k)) depth++; if (is("]", k)) depth--; k++; }
    return peek(k).t === "id";
  };

  const block = () => {
    const at = loc();
    expect("{");
    const body = [];
    while (!is("}")) { if (peek().t === "eof") fail(at, "this '{' is never closed"); body.push(statement()); }
    next();
    return { k: "block", body, loc: at };
  };
  const statement = () => {
    const tok = peek(), at = loc();
    if (tok.t === "op" && tok.v === "{") return block();
    if (tok.t === "op" && tok.v === ";") { next(); return { k: "empty", loc: at }; }
    if (tok.t === "id") {
      switch (tok.v) {
        case "if": {
          next(); expect("(");
          const c = expression(); expect(")");
          const a = statement();
          const b = accept("else") ? statement() : null;
          return { k: "if", c, a, b, loc: at };
        }
        case "for": {
          next(); expect("(");
          let init = null;
          if (!accept(";")) init = isDeclaration() ? declarators(typeSpec(), at) : (() => { const e = expression(); expect(";"); return { k: "expr", e, loc: at }; })();
          const c = is(";") ? null : expression(); expect(";");
          const u = is(")") ? null : expression(); expect(")");
          return { k: "for", init, c, u, body: statement(), loc: at };
        }
        case "while": { next(); expect("("); const c = expression(); expect(")"); return { k: "while", c, body: statement(), loc: at }; }
        case "do": {
          next();
          const body = statement();
          expect("while"); expect("(");
          const c = expression(); expect(")"); expect(";");
          return { k: "do", c, body, loc: at };
        }
        case "switch": {
          next(); expect("(");
          const e = expression(); expect(")"); expect("{");
          const cases = [];
          while (!accept("}")) {
            const cl = loc();
            if (accept("case")) { const v = expression(); expect(":"); cases.push({ value: v, body: [], loc: cl }); }
            else if (accept("default")) { expect(":"); cases.push({ value: null, body: [], loc: cl }); }
            else { if (!cases.length) fail(cl, "'case' expected"); if (peek().t === "eof") fail(at, "this switch is never closed"); cases[cases.length - 1].body.push(statement()); }
          }
          return { k: "switch", e, cases, loc: at };
        }
        case "return": { next(); const e = is(";") ? null : expression(); expect(";"); return { k: "return", e, loc: at }; }
        case "break": next(); expect(";"); return { k: "break", loc: at };
        case "continue": next(); expect(";"); return { k: "continue", loc: at };
        case "discard": fail(at, "discard is a pixel shader's: not in CPU code");
        case "precision": while (!accept(";")) next(); return { k: "empty", loc: at };
        case "struct": fail(at, "a struct is declared outside functions");
      }
      if (isDeclaration()) return declarators(typeSpec(), at);
    }
    const e = expression();
    expect(";");
    return { k: "expr", e, loc: at };
  };

  const top = [];
  while (peek().t !== "eof") {
    const at = loc();
    if (accept(";")) continue;
    if (is("precision")) { while (!accept(";")) next(); continue; }
    if (is("struct")) {
      next();
      const name = next();
      if (name.t !== "id") fail(at, "a struct needs a name");
      const type = { kind: "struct", name: name.v, fields: [] };
      expect("{");
      while (!accept("}")) {
        const d = declarators(typeSpec(), loc());
        for (const v of d.vars) { if (v.init) fail(v.loc, "a struct member can't have an initial value"); type.fields.push({ name: v.name, type: v.type, loc: v.loc }); }
      }
      expect(";");
      structs.set(name.v, type);
      top.push({ k: "struct", type, loc: at });
      continue;
    }
    if (!startsType()) fail(at, `unexpected '${peek().v}'${peek().t === "id" ? " (a type or a function is expected here)" : ""}`);
    const spec = typeSpec();
    if (peek().t === "id" && is("(", 1)) {
      const name = next().v;
      next();
      const params = [];
      if (!(is("void") && is(")", 1))) {
        while (!is(")")) {
          const ps = typeSpec();
          if (accept("&")) { if (!ps.isConst) ps.mode = "inout"; }   // comp_cpu.c's spelling of out / inout
          const pl = loc();
          const pn = peek().t === "id" ? next().v : `sg_unnamed${params.length}`;
          let type = ps.type;
          if (is("[")) type = arraySuffix(type);
          params.push({ name: pn, type, mode: ps.mode, loc: pl });
          if (!accept(",")) break;
        }
      } else next();
      expect(")");
      if (accept(";")) continue;   // a prototype: every function is known before any body is read
      top.push({ k: "function", name, ret: spec.type, params, body: block(), loc: at });
      continue;
    }
    top.push(declarators(spec, at));
  }
  return top;
}

// ------------------------------------------------------------------ JavaScript out

// JS precedences, for where parentheses are needed
const P = { comma: 1, assign: 2, ternary: 3, or: 4, and: 5, bor: 6, bxor: 7, band: 8, eq: 9, rel: 10, shift: 11, add: 12, mul: 13, unary: 15, call: 18, atom: 20 };
const paren = (r, min) => (r.p >= min ? r.js : `(${r.js})`);
const fround = Math.fround;

function numberText(v) {
  if (Object.is(v, -0)) return "-0";
  return String(v);
}

class TypeEmitter {
  constructor(piece, options, shared) {
    this.piece = piece;
    this.options = options;
    this.shared = shared;        // { used: Set of library names, swizzles: Set }
    this.lines = [];             // { text, loc }
    this.indent = 1;
    this.globals = new Map();    // name -> variable
    this.functions = new Map();  // name -> [signature]
    this.scopes = [];
    this.fn = null;
    this.lastLine = null;
    this.fields = new Map(piece.fields.map((f) => [f.name, f]));
  }

  use(name) { this.shared.used.add(name); return name; }
  line(text, loc = null) { this.lines.push({ text: "  ".repeat(this.indent) + text, loc }); }
  /** The `// file:line` comment where the source's line is not the one after the last statement's. */
  mark(loc) {
    if (!loc) return;
    const last = this.lastLine;
    if (!last || last.file !== loc.file || (loc.line !== last.line && loc.line !== last.line + 1)) this.line(`// ${loc.file}:${loc.line}`);
    this.lastLine = loc;
  }

  // ---- names

  visible(name) {
    for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(name)) return this.scopes[i].get(name);
    return this.globals.get(name) || null;
  }
  jsNameTaken(js) {
    if (JS_RESERVED.has(js) || LIB_NAMES.has(js) || this.fnNames.has(js)) return true;
    for (const s of this.scopes) for (const v of s.values()) if (v.js === js) return true;
    for (const v of this.globals.values()) if (v.js === js) return true;
    return false;
  }
  declare(name, type, loc, extra = {}) {
    const scope = this.scopes.length ? this.scopes[this.scopes.length - 1] : this.globals;
    if (scope.has(name)) fail(loc, `'${name}' is already declared here`);
    let js = name;
    while (this.jsNameTaken(js)) js += "_";
    const v = { name, js, type, ...extra };
    scope.set(name, v);
    return v;
  }

  // ---- types

  resolveType(type, loc) {
    if (type.kind !== "array" || type.len !== null) return type;
    if (!type.sizeExpr) return type;   // sized by its initializer
    const size = this.expr(type.sizeExpr);
    if (size.cst === undefined || !Number.isInteger(size.cst) || size.cst < 1) fail(loc, "an array's size must be a constant whole number");
    return arrayOf(type.elem, size.cst);
  }
  zero(type) {
    switch (type.kind) {
      case "scalar": return type === T.bool ? "false" : "0";
      case "vec": if (type.base === "bool") return `[${Array(type.n).fill("false").join(", ")}]`; return `${this.use(PRE[type.base] + "vec" + type.n)}(0)`;
      case "mat": return `${this.use("mat" + type.n)}(0)`;
      case "struct": return `${type.name}_new()`;
      case "array": return type.elem.kind === "scalar" && type.elem !== T.bool ? `${this.use("zeros")}(${type.len})` : `${this.use("arrayOf")}(${type.len}, () => ${this.zero(type.elem)})`;
    }
    return "undefined";
  }
  copy(js, type) {
    if (type.kind === "struct") return `${type.name}_copy(${js})`;
    if (type.kind === "array" && isAggregate(type.elem))
      return `${this.use("copyArray")}(${js}, ${type.elem.kind === "struct" ? type.elem.name + "_copy" : this.use("copy")})`;
    return `${this.use("copy")}(${js})`;
  }
  /** r as a value that is nobody else's: a copy when it is some variable's own array or object. */
  owned(r) { return r.alias && isAggregate(r.type) ? { ...r, js: this.copy(r.js, r.type), p: P.call, alias: false } : r; }

  /** r converted to type `to`, as an assignment, an argument or an operand does it. */
  convert(r, to, loc, what = "value") {
    const from = r.type;
    if (same(from, to)) return r;
    const out = (js, p) => ({ js, p, type: to, pure: r.pure });
    if (from.kind === "scalar" && to.kind === "scalar") {
      if (to === T.float) {
        if (from === T.bool) return out(`${paren(r, P.ternary + 1)} ? 1 : 0`, P.ternary);
        if (r.cst !== undefined) return fround(r.cst) === r.cst ? { ...out(numberText(r.cst), P.atom), cst: undefined, lit: r.cst } : out(`${this.use("f32")}(${r.js})`, P.call);
        return out(`${this.use("f32")}(${r.js})`, P.call);
      }
      if (to === T.int) {
        if (from === T.bool) return out(`${paren(r, P.ternary + 1)} ? 1 : 0`, P.ternary);
        if (from === T.float) return out(`${this.use("int")}(${r.js})`, P.call);
        if (r.cst !== undefined) return { ...out(numberText(r.cst | 0), P.atom), cst: r.cst | 0 };
        return out(`${paren(r, P.bor + 1)} | 0`, P.bor);
      }
      if (to === T.uint) {
        if (from === T.bool) return out(`${paren(r, P.ternary + 1)} ? 1 : 0`, P.ternary);
        if (from === T.float) return out(`${this.use("uint")}(${r.js})`, P.call);
        if (r.cst !== undefined) return { ...out(r.cst >= 0 ? r.js : numberText(r.cst >>> 0), P.atom), cst: r.cst >>> 0 };
        return out(`${paren(r, P.shift + 1)} >>> 0`, P.shift);
      }
      if (to === T.bool) return out(`${paren(r, P.eq + 1)} !== 0`, P.eq);
    }
    if (from.kind === "vec" && to.kind === "vec" && from.n === to.n && from.base !== "bool" && to.base !== "bool")
      return { ...out(`${this.use(PRE[to.base] + "vec" + to.n)}(${r.js})`, P.call), pure: r.pure };
    if (from.kind === "array" && to.kind === "array" && same(from.elem, to.elem) && (to.len === null || from.len === to.len)) return r;
    fail(loc, `this ${what} is ${from.name}, and ${to.name} is needed`);
  }
  bool(r, loc) { return r.type === T.bool ? r : this.convert(r, T.bool, loc, "condition"); }

  // ---- lvalues: where a value lives, how it is read and how it is written

  inPlace(lv) {
    switch (lv.k) {
      case "var": return true;
      case "index": case "member": case "matcol": return this.inPlace(lv.base);
      default: return false;
    }
  }
  isPure(lv) {
    switch (lv.k) {
      case "var": case "heap": return true;
      case "heapelem": return lv.index.pure;
      case "index": case "matcol": return lv.index.pure && this.isPure(lv.base);
      default: return this.isPure(lv.base);
    }
  }
  /** The JS expression of an in-place lvalue's own storage. */
  address(lv) {
    switch (lv.k) {
      case "var": return lv.v.js;
      case "index": return `${this.address(lv.base)}[${lv.index.js}]`;
      case "member": return `${this.address(lv.base)}.${lv.name}`;
    }
    throw new Error("no address: " + lv.k);
  }
  read(lv) {
    const base = { type: lv.type, lv, pure: this.isPure(lv) };
    switch (lv.k) {
      case "var": return { ...base, js: lv.v.js, p: P.atom, alias: isAggregate(lv.type), cst: lv.v.cst };
      case "heap": return { ...base, js: `${lv.obj}.${lv.name}`, p: P.call };
      case "heapelem": return { ...base, js: `${lv.obj}.${lv.name}.get(${lv.index.js})`, p: P.call };
      case "member": { const b = this.read(lv.base); return { ...base, js: `${paren(b, P.call)}.${lv.name}`, p: P.call, alias: isAggregate(lv.type) }; }
      case "matcol": return { ...base, js: `${this.use("col" + lv.base.type.n)}(${this.read(lv.base).js}, ${lv.index.js})`, p: P.call };
      case "index": {
        if (lv.base.k === "matcol") return { ...base, js: this.matElementJs(lv.base, lv.index), p: P.call };
        const b = this.read(lv.base);
        return { ...base, js: `${paren(b, P.call)}[${lv.index.js}]`, p: P.call, alias: isAggregate(lv.type) && this.inPlace(lv.base) };
      }
      case "comp": {
        if (lv.idx.length === 1) {
          if (lv.base.k === "matcol") return { ...base, js: this.matElementJs(lv.base, { js: String(lv.idx[0]), p: P.atom, cst: lv.idx[0] }), p: P.call };
          return { ...base, js: `${paren(this.read(lv.base), P.call)}[${lv.idx[0]}]`, p: P.call };
        }
        return { ...base, js: `${this.swizzle(lv.names)}(${this.read(lv.base).js})`, p: P.call };
      }
    }
    throw new Error("read: " + lv.k);
  }
  matElementJs(col, row) {
    const n = col.base.type.n, c = col.index, m = this.address(col.base);
    if (c.cst !== undefined && row.cst !== undefined) return `${m}[${c.cst * n + row.cst}]`;
    if (c.cst !== undefined) return `${m}[${c.cst * n} + ${paren(row, P.add + 1)}]`;
    return `${m}[${paren(c, P.mul)} * ${n} + ${paren(row, P.add + 1)}]`;
  }
  swizzle(names) { this.shared.swizzles.add(names); return "$" + names; }
  swizzleSet(names) { this.shared.swizzleSets.add(names); return "$set_" + names; }

  /** `lv = r` as a JS expression (r already has lv's type). valueOk: the JS expression's value is the assigned value. */
  write(lv, r, loc) {
    const value = () => this.owned(r);
    switch (lv.k) {
      case "var":
        if (lv.v.isConst) fail(loc, `'${lv.v.name}' is const`);
        return { js: `${lv.v.js} = ${paren(value(), P.assign)}`, valueOk: true };
      case "heap": {
        // a float store rounds to float32 itself: the last f32() is not needed
        const js = lv.type === T.float && r.raw ? r.raw : paren(r, P.assign);
        return { js: `${lv.obj}.${lv.name} = ${js}`, valueOk: false };
      }
      case "heapelem": return { js: `${lv.obj}.${lv.name}.set(${lv.index.js}, ${r.js})`, valueOk: false };
      case "member": return { js: `${this.address(lv)} = ${paren(value(), P.assign)}`, valueOk: true };
      case "matcol": return { js: `${this.use("setCol" + lv.base.type.n)}(${this.address(lv.base)}, ${lv.index.js}, ${r.js})`, valueOk: false };
      case "index":
        if (lv.base.k === "matcol") return { js: `${this.matElementJs(lv.base, lv.index)} = ${paren(r, P.assign)}`, valueOk: true };
        if (this.inPlace(lv.base)) return { js: `${this.address(lv.base)}[${lv.index.js}] = ${paren(value(), P.assign)}`, valueOk: true };
        return this.writeThrough(lv.base, `${this.use("setAt")}(${this.read(lv.base).js}, ${lv.index.js}, ${r.js})`, loc);
      case "comp":
        if (lv.idx.length === 1 && lv.base.k === "matcol")
          return { js: `${this.matElementJs(lv.base, { js: String(lv.idx[0]), p: P.atom, cst: lv.idx[0] })} = ${paren(r, P.assign)}`, valueOk: true };
        if (this.inPlace(lv.base) && lv.base.k !== "matcol") {
          if (lv.idx.length === 1) return { js: `${this.address(lv.base)}[${lv.idx[0]}] = ${paren(r, P.assign)}`, valueOk: true };
          return { js: `${this.swizzleSet(lv.names)}(${this.address(lv.base)}, ${r.js})`, valueOk: false };
        }
        return this.writeThrough(lv.base, `${this.swizzleSet(lv.names)}(${this.read(lv.base).js}, ${r.js})`, loc);
    }
    throw new Error("write: " + lv.k);
  }
  /** A part of a value that lives in the heap (a record field, the frame): read the whole, change the part, write it back. */
  writeThrough(base, js, loc) {
    if (!this.isPure(base)) fail(loc, "not supported: an index with side effects in what is assigned to");
    const w = this.write(base, { js, p: P.call, type: base.type }, loc);
    return { js: w.js, valueOk: false };
  }

  // ---- expressions. A result: { js, p (JS precedence), type, lv?, alias?, pure?, cst? (a constant's value),
  //      raw? (a float result before its f32()), fmul? (a float product before its f32(): what an add fuses with) }

  expr(node, unused = false) {
    switch (node.k) {
      case "num": return this.number(node);
      case "bool": return { js: String(node.v), p: P.atom, type: T.bool, pure: true };
      case "str": return { js: JSON.stringify(node.v), p: P.atom, type: T.string, pure: true };
      case "paren": return this.expr(node.e, unused);   // the output's parentheses follow JavaScript's precedences
      case "id": return this.identifier(node);
      case "member": return this.member(node);
      case "index": return this.index(node);
      case "method": return this.method(node);
      case "unary": return this.unary(node);
      case "binary": return this.binary(node.op, this.expr(node.l), this.expr(node.r), node.loc);
      case "ternary": return this.ternary(node);
      case "assign": return this.assign(node, unused);
      case "incdec": return this.incdec(node, unused);
      case "comma": { const l = this.expr(node.l, true), r = this.expr(node.r, unused); return { ...r, js: `${paren(l, P.assign)}, ${paren(r, P.assign)}`, p: P.comma, lv: undefined, cst: undefined, raw: undefined, fmul: undefined, pure: l.pure && r.pure }; }
      case "call": return this.call(node, unused);
      case "ctor": return this.construct(node);
      case "braces": fail(node.loc, "a { } list is only for a declaration with a type");
    }
    throw new Error("expr: " + node.k);
  }

  number(node) {
    const tok = node.tok;
    if (tok.isFloat) return this.floatLiteral(fround(Number(tok.v)), tok.v);
    const octal = /^0[0-7]+$/.test(tok.v);
    const v = octal ? parseInt(tok.v, 8) : Number(tok.v);
    if (octal) return { js: String(v), p: P.atom, type: tok.unsigned ? T.uint : T.int, cst: v, pure: true };
    if (tok.unsigned) return { js: tok.v, p: P.atom, type: T.uint, cst: v >>> 0, pure: true };
    return { js: tok.v, p: P.atom, type: T.int, cst: v, pure: true };
  }
  /** A float constant: written plainly when the decimal is exactly a float32, else through f32() (0.1 is not 0.1f). */
  floatLiteral(v, text) {
    const exact = Number(text) === v;
    const shown = exact ? (Number.isInteger(v) && Math.abs(v) < 1e21 ? numberText(v) : numberText(Number(text))) : `${this.use("f32")}(${text.replace(/^(-?)\./, "$10.").replace(/\.$/, "")})`;
    return { js: shown, p: exact && v < 0 ? P.unary : exact ? P.atom : P.call, type: T.float, lit: v, litText: text, pure: true };
  }

  identifier(node) {
    const name = node.name;
    const v = this.visible(name);
    if (v) return this.read({ k: "var", v, type: v.type });
    const f = this.fields.get(name);
    if (f) {
      const type = T[f.type];
      if (!type) fail(node.loc, `field '${name}': a CPU component can't have ${f.type} fields yet`);
      if (f.length) return { js: `self.${name}`, p: P.call, type: arrayOf(type, f.length > 0 ? f.length : null), heapArray: { obj: "self", name }, pure: true };
      return this.read({ k: "heap", obj: "self", name, type });
    }
    if (Object.hasOwn(FRAME_NAMES, name)) return this.read({ k: "heap", obj: "frame", name, type: FRAME_NAMES[name] });
    if (Object.hasOwn(CONSTANTS, name)) return { js: this.use(name), p: P.atom, type: CONSTANTS[name], pure: true };
    if (this.functions.has(name) || BUILTINS.has(name)) fail(node.loc, `'${name}' is a function: it needs its ( )`);
    fail(node.loc, GPU_ONLY.test(name) ? `'${name}' is not available to CPU code (sgpu_cpu.hpp doesn't have it)` : `'${name}' is not declared`);
  }

  member(node) {
    const b = this.expr(node.e), name = node.name, t = b.type;
    if (t.kind === "struct") {
      const f = t.fields.find((x) => x.name === name);
      if (!f) fail(node.loc, `${t.name} has no member '${name}'`);
      if (b.lv) return this.read({ k: "member", base: b.lv, name, type: f.type });
      return { js: `${paren(b, P.call)}.${name}`, p: P.call, type: f.type, pure: b.pure };
    }
    if (t.kind === "vec" || (t.kind === "scalar" && name.length >= 1 && /^[xrs]+$/.test(name))) {
      const n = t.kind === "vec" ? t.n : 1;
      const sets = ["xyzw", "rgba", "stpq"];
      const set = sets.find((s) => [...name].every((c) => s.includes(c)));
      if (!set || name.length > 4) fail(node.loc, `'${name}' is not a swizzle of ${t.name}`);
      const idx = [...name].map((c) => set.indexOf(c));
      if (idx.some((i) => i >= n)) fail(node.loc, `${t.name} has no component '${name[idx.findIndex((i) => i >= n)]}'`);
      const names = idx.map((i) => "xyzw"[i]).join("");
      if (t.kind === "scalar") {
        if (idx.length === 1) return { ...b, lv: undefined };
        return { js: `${this.use(PRE[t.base] + "vec" + idx.length)}(${b.js})`, p: P.call, type: vecOf(t.base, idx.length), pure: b.pure };
      }
      const type = vecOf(t.base, idx.length);
      if (b.lv) {
        // a swizzle of a swizzle is a swizzle of the vector
        if (b.lv.k === "comp") { const inner = b.lv.idx; const composed = idx.map((i) => inner[i]); return this.read({ k: "comp", base: b.lv.base, idx: composed, names: composed.map((i) => "xyzw"[i]).join(""), type }); }
        return this.read({ k: "comp", base: b.lv, idx, names, type });
      }
      if (idx.length === 1) return { js: `${paren(b, P.call)}[${idx[0]}]`, p: P.call, type, pure: b.pure };
      return { js: `${this.swizzle(names)}(${b.js})`, p: P.call, type, pure: b.pure };
    }
    fail(node.loc, `${t.name} has no member '${name}'`);
  }

  index(node) {
    const b = this.expr(node.e);
    const i = this.convert(this.expr(node.i), T.int, node.loc, "index");
    const t = b.type;
    if (b.heapArray) return this.read({ k: "heapelem", obj: b.heapArray.obj, name: b.heapArray.name, index: i, type: t.elem });
    const elem = t.kind === "array" ? t.elem : t.kind === "vec" ? T[t.base] : t.kind === "mat" ? T["vec" + t.n] : null;
    if (!elem) fail(node.loc, `${t.name} can't be indexed`);
    if (b.lv) {
      if (b.lv.k === "comp") fail(node.loc, "not supported: an index on a swizzle");
      return this.read({ k: t.kind === "mat" ? "matcol" : "index", base: b.lv, index: i, type: elem });
    }
    if (t.kind === "mat") return { js: `${this.use("col" + t.n)}(${b.js}, ${i.js})`, p: P.call, type: elem, pure: b.pure && i.pure };
    return { js: `${paren(b, P.call)}[${i.js}]`, p: P.call, type: elem, pure: b.pure && i.pure };
  }

  method(node) {
    const b = this.expr(node.e);
    if (node.name === "length" && node.args.length === 0) {
      if (b.type.kind === "array") { if (b.type.len === null) fail(node.loc, "this array's length is not known here"); return { js: String(b.type.len), p: P.atom, type: T.int, cst: b.type.len, pure: true }; }
      if (b.type.kind === "vec" || b.type.kind === "mat") return { js: String(b.type.n), p: P.atom, type: T.int, cst: b.type.n, pure: true };
    }
    fail(node.loc, `${b.type.name} has no method '${node.name}'`);
  }

  unary(node) {
    const r = this.expr(node.e), t = r.type, op = node.op, loc = node.loc;
    if (op === "!") { const b = this.bool(r, loc); return { js: `!${paren(b, P.unary)}`, p: P.unary, type: T.bool, pure: r.pure }; }
    if (op === "+") { if (t === T.bool || t.kind === "struct" || t.kind === "array") fail(loc, `'+' can't be used on ${t.name}`); return { ...r, lv: undefined }; }
    if (op === "~") {
      if (t === T.int) return { js: `~${paren(r, P.unary)}`, p: P.unary, type: t, pure: r.pure, cst: r.cst !== undefined ? ~r.cst : undefined };
      if (t === T.uint) return { js: `~${paren(r, P.unary)} >>> 0`, p: P.shift, type: t, pure: r.pure };
      fail(loc, `'~' can't be used on ${t.name}`);
    }
    // -
    if (t === T.float) {
      if (r.lit !== undefined && r.litText !== undefined) return this.floatLiteral(-r.lit, r.litText.startsWith("-") ? r.litText.slice(1) : "-" + r.litText);
      if (r.lit !== undefined) return { js: numberText(-r.lit), p: P.unary, type: t, lit: -r.lit, pure: true };
      // (-(a * b) + c is not fused: the native backend's clang, Apple's 15, doesn't look through the negation)
      return { js: `-${r.js.startsWith("-") ? `(${r.js})` : paren(r, P.unary)}`, p: P.unary, type: t, pure: r.pure };
    }
    if (t === T.int) {
      if (r.cst !== undefined) return { js: numberText(-r.cst), p: P.unary, type: t, cst: -r.cst, pure: true };
      return { js: `-${paren(r, P.unary)} | 0`, p: P.bor, type: t, pure: r.pure };
    }
    if (t === T.uint) return { js: `-${paren(r, P.unary)} >>> 0`, p: P.shift, type: t, pure: r.pure };
    if (t.kind === "vec" && t.base !== "bool") return { js: `${this.use(PRE[t.base] + "neg" + t.n)}(${r.js})`, p: P.call, type: t, pure: r.pure };
    if (t.kind === "mat") return { js: `${this.use("mneg")}(${r.js})`, p: P.call, type: t, pure: r.pure };
    fail(loc, `'-' can't be used on ${t.name}`);
  }

  binary(op, l, r, loc) {
    const lt = l.type, rt = r.type, pure = l.pure && r.pure;
    const bad = () => fail(loc, `'${op}' can't be used on ${lt.name} and ${rt.name}`);
    if (op === "&&" || op === "||") {
      const a = this.bool(l, loc), b = this.bool(r, loc), p = op === "&&" ? P.and : P.or;
      return { js: `${paren(a, p)} ${op} ${paren(b, p + 1)}`, p, type: T.bool, pure };
    }
    if (op === "^^") { const a = this.bool(l, loc), b = this.bool(r, loc); return { js: `${paren(a, P.eq)} !== ${paren(b, P.eq + 1)}`, p: P.eq, type: T.bool, pure }; }
    if (op === "==" || op === "!=") {
      if (lt.kind === "scalar" && rt.kind === "scalar") {
        const [a, b] = this.unify(l, r, loc);
        return { js: `${paren(a, P.eq)} ${op}= ${paren(b, P.eq + 1)}`, p: P.eq, type: T.bool, pure };
      }
      if ((lt.kind === "vec" || lt.kind === "mat") && same(lt, rt)) {
        const js = `${this.use(lt.kind === "vec" ? "equal" + lt.n : "equal")}(${l.js}, ${r.js})`;
        return op === "==" ? { js, p: P.call, type: T.bool, pure } : { js: "!" + js, p: P.unary, type: T.bool, pure };
      }
      bad();
    }
    if (["<", ">", "<=", ">="].includes(op)) {
      if (!isNum(lt) || !isNum(rt)) bad();
      const [a, b] = this.unify(l, r, loc);
      return { js: `${paren(a, P.rel)} ${op} ${paren(b, P.rel + 1)}`, p: P.rel, type: T.bool, pure };
    }
    if (["<<", ">>", "&", "|", "^"].includes(op)) {
      const intLike = (t) => t === T.int || t === T.uint;
      if (!intLike(lt) || !intLike(rt)) bad();
      if (op === "<<" || op === ">>") {
        if (lt === T.int) return { js: `${paren(l, P.shift)} ${op} ${paren(r, P.shift + 1)}`, p: P.shift, type: T.int, pure };
        if (op === ">>") return { js: `${paren(l, P.shift)} >>> ${paren(r, P.shift + 1)}`, p: P.shift, type: T.uint, pure };
        return { js: `${paren(l, P.shift)} << ${paren(r, P.shift + 1)} >>> 0`, p: P.shift, type: T.uint, pure };
      }
      const p = op === "&" ? P.band : op === "|" ? P.bor : P.bxor;
      const js = `${paren(l, p)} ${op} ${paren(r, p + 1)}`;
      if (lt === T.uint || rt === T.uint) return { js: `(${js}) >>> 0`, p: P.shift, type: T.uint, pure };
      return { js, p, type: T.int, pure };
    }
    // + - * / %
    const name = { "+": "add", "-": "sub", "*": "mul", "/": "div", "%": "rem" }[op];
    if (lt.kind === "scalar" && rt.kind === "scalar") {
      const [a, b, t] = this.unify(l, r, loc, true);
      const p = op === "+" || op === "-" ? P.add : P.mul;
      if (t === T.float) {
        if (op === "%") fail(loc, "'%' is for whole numbers: use mod()");
        const f32 = this.use("f32");
        let x = paren(a, p), y = paren(b, p + 1);
        if (this.options.contract && p === P.add) {
          // a product on either side of an add goes in unrounded: one fused multiply-add, as clang compiles sgpu_cpu.hpp code on arm64
          if (a.fmul) x = paren(a.fmul, p);
          else if (b.fmul) y = paren(b.fmul, p + 1);
        }
        const raw = `${x} ${op} ${y}`;
        const out = { js: `${f32}(${raw})`, p: P.call, type: t, raw, pure };
        if (op === "*") out.fmul = { js: `${paren(a, P.mul)} * ${paren(b, P.mul + 1)}`, p: P.mul };
        return out;
      }
      if (t === T.int) {
        if (a.cst !== undefined && b.cst !== undefined && (op !== "/" && op !== "%" || b.cst !== 0)) {
          // constants fold: array sizes, case labels
          const v = op === "+" ? a.cst + b.cst | 0 : op === "-" ? a.cst - b.cst | 0 : op === "*" ? Math.imul(a.cst, b.cst) : op === "/" ? a.cst / b.cst | 0 : a.cst % b.cst | 0;
          return { js: numberText(v), p: v < 0 ? P.unary : P.atom, type: t, pure, cst: v };
        }
        if (op === "*") return { js: `Math.imul(${a.js}, ${b.js})`, p: P.call, type: t, pure };
        return { js: `${paren(a, p)} ${op} ${paren(b, p + 1)} | 0`, p: P.bor, type: t, pure };
      }
      if (op === "*") return { js: `Math.imul(${a.js}, ${b.js}) >>> 0`, p: P.shift, type: t, pure };
      return { js: `${op === "+" || op === "-" ? `${paren(a, p)} ${op} ${paren(b, p + 1)}` : `(${paren(a, p)} ${op} ${paren(b, p + 1)})`} >>> 0`, p: P.shift, type: t, pure };
    }
    const call = (fn, type, ...args) => ({ js: `${this.use(fn)}(${args.map((x) => x.js).join(", ")})`, p: P.call, type, pure });
    if (lt.kind === "mat" || rt.kind === "mat") {
      if (lt.kind === "mat" && rt.kind === "mat" && lt.n === rt.n) {
        if (op === "*") return call("mmul" + lt.n, lt, l, r);
        if (op === "+" || op === "-") return call(op === "+" ? "madd" : "msub", lt, l, r);
      }
      if (op === "*" && lt.kind === "mat" && rt.kind === "vec" && rt.base === "float" && rt.n === lt.n) return call("mulmv" + lt.n, rt, l, r);
      if (op === "*" && lt.kind === "vec" && rt.kind === "mat" && lt.base === "float" && rt.n === lt.n) return call("mulvm" + rt.n, lt, l, r);
      if (lt.kind === "mat" && isNum(rt) && (op === "*" || op === "/")) return call(op === "*" ? "mmulf" : "mdivf", lt, l, this.convert(r, T.float, loc));
      if (rt.kind === "mat" && isNum(lt) && op === "*") return call("mmulf", rt, r, this.convert(l, T.float, loc));
      bad();
    }
    if (lt.kind === "vec" || rt.kind === "vec") {
      if (lt.base === "bool" || rt.base === "bool" || !["vec", "scalar"].includes(lt.kind) || !["vec", "scalar"].includes(rt.kind)) bad();
      const base = lt.base === "float" || rt.base === "float" ? "float" : lt.base === "uint" || rt.base === "uint" ? "uint" : "int";
      if (op === "%" && base === "float") fail(loc, "'%' is for whole numbers: use mod()");
      const n = lt.kind === "vec" ? lt.n : rt.n;
      if (lt.kind === "vec" && rt.kind === "vec" && lt.n !== rt.n) bad();
      const type = vecOf(base, n), pre = PRE[base];
      const a = this.convert(l, lt.kind === "vec" ? type : T[base], loc), b = this.convert(r, rt.kind === "vec" ? type : T[base], loc);
      return call(`${pre}${name}${lt.kind === "vec" ? "" : "f"}${n}${rt.kind === "vec" ? "" : "f"}`, type, a, b);
    }
    bad();
  }
  /** Two scalars as one type: float if either is, else uint if either is, else int. */
  unify(l, r, loc, arithmetic = false) {
    if (l.type === T.bool && r.type === T.bool && !arithmetic) return [l, r, T.bool];
    const t = l.type === T.float || r.type === T.float ? T.float : l.type === T.uint || r.type === T.uint ? T.uint : T.int;
    return [this.convert(l, t, loc, "operand"), this.convert(r, t, loc, "operand"), t];
  }

  ternary(node) {
    const c = this.bool(this.expr(node.c), node.loc);
    let a = this.expr(node.a), b = this.expr(node.b);
    if (!same(a.type, b.type)) {
      if (a.type.kind === "scalar" && b.type.kind === "scalar") [a, b] = this.unify(a, b, node.loc);
      else fail(node.loc, `the two sides of ?: are ${a.type.name} and ${b.type.name}`);
    }
    return { js: `${paren(c, P.ternary + 1)} ? ${paren(a, P.assign)} : ${paren(b, P.assign)}`, p: P.ternary, type: a.type, alias: a.alias || b.alias, pure: c.pure && a.pure && b.pure };
  }

  lvalue(r, loc, what) {
    if (!r.lv) fail(loc, `${what} needs something that can be assigned to`);
    if (r.lv.k === "comp" && new Set(r.lv.idx).size !== r.lv.idx.length) fail(loc, "a swizzle that names a component twice can't be assigned to");
    return r.lv;
  }

  assign(node, unused) {
    const target = this.expr(node.l);
    if (target.heapArray) fail(node.loc, "a whole array field can't be assigned: assign its elements");
    const lv = this.lvalue(target, node.loc, `'${node.op}'`);
    const rhs = this.expr(node.r);
    let value, w;
    if (node.op === "=") {
      value = this.convert(rhs, lv.type, node.loc);
    } else {
      const op = node.op.slice(0, -1);
      if (!this.isPure(lv)) fail(node.loc, `not supported: '${node.op}' on something whose index has side effects`);
      // a float field: `self.Spun += x` is the read, the operation in double and the float32 store in one
      if (lv.k === "heap" && lv.type === T.float && "+-*/".includes(op) && isNum(rhs.type)) {
        const b = this.convert(rhs, T.float, node.loc);
        const fused = this.options.contract && (op === "+" || op === "-") && b.fmul;
        w = { js: `${lv.obj}.${lv.name} ${op}= ${fused ? b.fmul.js : paren(b, P.assign)}`, valueOk: false };
      } else value = this.convert(this.binary(op, this.read(lv), rhs, node.loc), lv.type, node.loc);
    }
    if (!w) w = this.write(lv, value, node.loc);
    if (!unused && !w.valueOk) fail(node.loc, "not supported: the value of this assignment is used; make it a statement of its own");
    return { js: w.js, p: P.assign, type: lv.type, alias: isAggregate(lv.type) };
  }

  incdec(node, unused) {
    const target = this.expr(node.e);
    const lv = this.lvalue(target, node.loc, `'${node.op}'`);
    if (!isNum(lv.type)) fail(node.loc, `'${node.op}' can't be used on ${lv.type.name}`);
    if (!this.isPure(lv)) fail(node.loc, `not supported: '${node.op}' on something whose index has side effects`);
    const one = { js: "1", p: P.atom, type: T.int, cst: 1, pure: true };
    const value = this.convert(this.binary(node.op[0], this.read(lv), one, node.loc), lv.type, node.loc);
    const w = this.write(lv, value, node.loc);
    if (unused) return { js: w.js, p: P.assign, type: lv.type };
    if (!w.valueOk) fail(node.loc, `not supported: the value of this '${node.op}' is used; make it a statement of its own`);
    if (node.prefix) return { js: w.js, p: P.assign, type: lv.type };
    return { js: `${this.use("first")}(${this.read(lv).js}, ${w.js})`, p: P.call, type: lv.type };
  }

  /** The signature that takes these arguments: an exact one, else the one needing the fewest conversions. */
  resolve(name, list, args, loc) {
    let best = null, bestCost = Infinity;
    for (const s of list) {
      if (s.params.length !== args.length) continue;
      let cost = 0;
      for (let i = 0; i < args.length && cost < Infinity; i++) {
        const from = args[i].type, to = s.params[i];
        if (same(from, to)) continue;
        if (s.modes && s.modes[i] !== "in") { cost = Infinity; break; }
        if (from.kind === "array" && to.kind === "array" && same(from.elem, to.elem) && (to.len === null || from.len === null)) continue;
        const ok = (isNum(from) && isNum(to) && !(from === T.float && to !== T.float)) || (from === T.bool && isNum(to) && !s.builtin)
          || (from.kind === "vec" && to.kind === "vec" && from.n === to.n && from.base !== "float" && from.base !== "bool" && to.base === "float");
        cost = ok ? cost + 1 : Infinity;
      }
      if (cost < bestCost) { best = s; bestCost = cost; }
    }
    if (!best) fail(loc, `${name}(${args.map((a) => a.type.name).join(", ")}): no ${name} takes these (${list.map((s) => `${name}(${s.params.map((p) => p.name).join(", ")})`).join(", ")})`);
    return best;
  }

  call(node, unused) {
    const name = node.name;
    const user = this.functions.get(name), builtin = BUILTINS.get(name);
    if (!user && !builtin) fail(node.loc, GPU_ONLY.test(name) ? `'${name}' is not available to CPU code (sgpu_cpu.hpp doesn't have it)` : `'${name}' is not declared`);
    const args = node.args.map((a) => this.expr(a));
    if (!user) {
      const s = this.resolve(name, builtin, args, node.loc);
      const js = args.map((a, i) => this.convert(a, s.params[i], node.loc, "argument").js);
      return { js: `${this.use(s.js)}(${js.join(", ")})`, p: P.call, type: s.ret, pure: args.every((a) => a.pure) && name !== "sgLogText" };
    }
    const s = this.resolve(name, user, args, node.loc);
    const pass = [], outs = [];
    s.params.forEach((ptype, i) => {
      const mode = s.modes[i];
      if (mode !== "in") {
        const lv = this.lvalue(args[i], node.args[i].loc, `an ${mode} argument`);
        if (!this.isPure(lv)) fail(node.args[i].loc, `not supported: an ${mode} argument whose index has side effects`);
        outs.push({ lv, type: ptype });
      }
      if (mode !== "out") pass.push(this.owned(this.convert(args[i], ptype, node.loc, "argument")).js);
    });
    const callJs = `${s.js}(${pass.join(", ")})`;
    if (!outs.length) return { js: callJs, p: P.call, type: s.ret };
    // out / inout: the function returns them after its own value, and they are assigned back here
    const hasValue = s.ret !== T.void;
    if (unused && outs.every((o) => o.lv.k === "var" && same(o.lv.type, o.type)))
      return { js: `[${hasValue ? ", " : ""}${outs.map((o) => o.lv.v.js).join(", ")}] = ${callJs}`, p: P.assign, type: T.void };
    this.fn.needsTemp = true;
    const parts = [`$r = ${callJs}`];
    outs.forEach((o, k) => {
      const v = this.convert({ js: `$r[${k + (hasValue ? 1 : 0)}]`, p: P.call, type: o.type }, o.lv.type, node.loc, "out argument");
      parts.push(paren({ js: this.write(o.lv, v, node.loc).js, p: P.assign }, P.assign));
    });
    if (hasValue) parts.push("$r[0]");
    return { js: `(${parts.join(", ")})`, p: P.atom, type: s.ret };
  }

  construct(node) {
    let type = node.type;
    const loc = node.loc;
    const args = node.args.map((a) => (a.k === "braces" ? a : this.expr(a)));
    const pure = args.every((a) => a.pure);
    if (type.kind === "array") {
      const elem = type.elem;
      const len = type.sizeExpr ? this.resolveType(type, loc).len : args.length;
      if (args.length !== len) fail(loc, `${elem.name}[${len}] needs ${len} values, and here are ${args.length}`);
      const items = args.map((a, i) => (a.k === "braces" ? this.construct({ k: "ctor", type: elem, args: node.args[i].args, loc: a.loc }) : this.owned(this.convert(a, elem, loc, "element"))));
      return { js: `[${items.map((x) => paren(x, P.assign)).join(", ")}]`, p: P.atom, type: arrayOf(elem, len), pure };
    }
    if (args.some((a) => a.k === "braces")) fail(loc, "a nested { } list is only for arrays");
    if (type.kind === "struct") {
      if (args.length === 0) return { js: `${type.name}_new()`, p: P.call, type };
      if (args.length !== type.fields.length) fail(loc, `${type.name} has ${type.fields.length} members, and here are ${args.length} values`);
      const js = args.map((a, i) => paren(this.owned(this.convert(a, type.fields[i].type, loc, `value of '${type.fields[i].name}'`)), P.assign));
      return { js: `${type.name}(${js.join(", ")})`, p: P.call, type, pure };
    }
    if (type.kind === "scalar") {
      if (args.length === 0) return { js: this.zero(type), p: P.atom, type, pure: true, cst: type === T.bool ? undefined : 0 };
      if (args.length !== 1) fail(loc, `${type.name}() takes one value`);
      let a = args[0];
      if (a.type.kind === "vec") a = { js: `${paren(a, P.call)}[0]`, p: P.call, type: T[a.type.base], pure: a.pure };
      if (a.type.kind !== "scalar") fail(loc, `${type.name}() can't be made from ${a.type.name}`);
      if (same(a.type, type)) return { ...a, lv: undefined };
      return this.convert(a, type, loc);
    }
    if (type.kind === "vec") {
      if (type.base === "bool") fail(loc, "bvec is not supported in CPU code");
      const fn = this.use(PRE[type.base] + "vec" + type.n);
      if (args.length === 0) return { js: `${fn}(0)`, p: P.call, type, pure: true };
      for (const a of args) if (!["scalar", "vec"].includes(a.type.kind) && !(a.type.kind === "mat" && args.length === 1)) fail(loc, `${type.name}() can't take ${a.type.name}`);
      const count = args.reduce((s, a) => s + (a.type.kind === "scalar" ? 1 : a.type.kind === "vec" ? a.type.n : 99), 0);
      if (args.length === 1 && args[0].type.kind === "scalar") return { js: `${fn}(${this.convert(args[0], T[type.base], loc).js})`, p: P.call, type, pure };
      if (count < type.n) fail(loc, `${type.name}() needs ${type.n} components, and here are ${count}`);
      if (args.length > 1 && count > type.n && args[args.length - 1].type.kind === "scalar") fail(loc, `${type.name}() has too many components: ${count}`);
      // scalars are converted here (the library's fast path takes numbers as they are); vectors by the library
      const js = args.map((a) => (a.type.kind === "scalar" ? this.convert(a, T[type.base], loc).js : a.js));
      return { js: `${fn}(${js.join(", ")})`, p: P.call, type, pure };
    }
    if (type.kind === "mat") {
      const js = args.map((a) => (a.type.kind === "scalar" ? this.convert(a, T.float, loc).js : a.js));
      return { js: `${this.use("mat" + type.n)}(${js.join(", ")})`, p: P.call, type, pure };
    }
    fail(loc, `${type.name}() can't be made here`);
  }

  // ---- statements

  /** A loop's condition; with options.loopGuard counted by the library's loop(), which stops a loop that never ends. */
  condition(node, loc) {
    const js = node ? this.bool(this.expr(node), loc).js : "";
    return this.options.loopGuard ? `${this.use("loop")}(${js || "true"})` : js;
  }

  /** An expression whose value nobody uses, as a statement's text. */
  effect(node) {
    const r = this.expr(node, true);
    // an object literal or a destructuring can't start a statement
    return r.js.startsWith("[") || r.js.startsWith("{") ? `(${r.js})` : r.js;
  }
  initializer(v, type, loc) {
    if (!v.init) {
      const t = this.resolveType(type, loc);
      if (t.kind === "array" && t.len === null) fail(loc, `the array '${v.name}' needs a size`);
      return { type: t, js: this.zero(t) };
    }
    let init;
    if (v.init.k === "braces") init = this.construct({ k: "ctor", type: type.kind === "array" ? type : type, args: v.init.args, loc: v.init.loc });
    else init = this.expr(v.init);
    let t = type;
    if (t.kind === "array") t = t.sizeExpr ? this.resolveType(t, loc) : arrayOf(t.elem, init.type.kind === "array" ? init.type.len : null);
    const r = this.owned(this.convert(init, t, loc, `initial value of '${v.name}'`));
    return { type: t, js: paren(r, P.assign), cst: isNum(t) ? r.cst : undefined };
  }
  declaration(node) {
    // the initial value is read before the name exists (GLSL: `float x = x;` reads the outer x)
    const parts = [];
    for (const v of node.vars) {
      const init = this.initializer(v, v.type, v.loc);
      const d = this.declare(v.name, init.type, v.loc, { isConst: node.isConst, cst: node.isConst ? init.cst : undefined });
      parts.push(`${d.js} = ${init.js}`);
    }
    return `${node.isConst ? "const" : "let"} ${parts.join(", ")}`;
  }

  block(body) {
    this.scopes.push(new Map());
    this.indent++;
    for (const s of body) this.statement(s);
    this.indent--;
    this.scopes.pop();
  }
  /** `head {` body `}`; a statement that is not a block gets one. */
  braced(head, body, tail = "}") {
    this.line(`${head} {`);
    this.block(body.k === "block" ? body.body : [body]);
    if (tail !== null) this.line(tail);
  }

  statement(node) {
    switch (node.k) {
      case "empty": return;
      case "block": this.line("{"); this.block(node.body); this.line("}"); return;
      case "decl": this.mark(node.loc); this.line(this.declaration(node) + ";", node.loc); return;
      case "expr": this.mark(node.loc); this.line(this.effect(node.e) + ";", node.loc); return;
      case "if": {
        this.mark(node.loc);
        let head = `if (${this.bool(this.expr(node.c), node.loc).js})`, s = node;
        for (;;) {
          this.lines.push({ text: "  ".repeat(this.indent) + `${head} {`, loc: s.loc });
          this.block(s.a.k === "block" ? s.a.body : [s.a]);
          if (!s.b) break;
          if (s.b.k === "if") { s = s.b; head = `} else if (${this.bool(this.expr(s.c), s.loc).js})`; continue; }
          this.line("} else {");
          this.block(s.b.k === "block" ? s.b.body : [s.b]);
          break;
        }
        this.line("}");
        return;
      }
      case "for": {
        this.mark(node.loc);
        this.scopes.push(new Map());
        const init = !node.init ? "" : node.init.k === "decl" ? this.declaration({ ...node.init, isConst: false }) : this.effect(node.init.e);
        const c = this.condition(node.c, node.loc);
        const u = node.u ? this.effect(node.u) : "";
        this.lines.push({ text: "  ".repeat(this.indent) + `for (${init}; ${c}; ${u}) {`, loc: node.loc });
        this.block(node.body.k === "block" ? node.body.body : [node.body]);
        this.line("}");
        this.scopes.pop();
        return;
      }
      case "while":
        this.mark(node.loc);
        this.lines.push({ text: "  ".repeat(this.indent) + `while (${this.condition(node.c, node.loc)}) {`, loc: node.loc });
        this.block(node.body.k === "block" ? node.body.body : [node.body]);
        this.line("}");
        return;
      case "do":
        this.mark(node.loc);
        this.line("do {", node.loc);
        this.block(node.body.k === "block" ? node.body.body : [node.body]);
        this.line(`} while (${this.condition(node.c, node.loc)});`);
        return;
      case "switch": {
        this.mark(node.loc);
        const e = this.expr(node.e);
        if (e.type !== T.int && e.type !== T.uint) fail(node.loc, `a switch is on a whole number, and this is ${e.type.name}`);
        this.line(`switch (${e.js}) {`, node.loc);
        this.scopes.push(new Map());
        this.indent++;
        for (const c of node.cases) {
          if (c.value) {
            const v = this.convert(this.expr(c.value), e.type, c.loc, "case");
            if (v.cst === undefined) fail(c.loc, "a case needs a constant");
            this.line(`case ${v.js}:`, c.loc);
          } else this.line("default:", c.loc);
          this.indent++;
          for (const s of c.body) this.statement(s);
          this.indent--;
        }
        this.indent--;
        this.scopes.pop();
        this.line("}");
        return;
      }
      case "return": {
        this.mark(node.loc);
        const fn = this.fn;
        let value = null;
        if (node.e) {
          if (fn.ret === T.void) fail(node.loc, `${fn.name} returns nothing`);
          const r = this.convert(this.expr(node.e), fn.ret, node.loc, "returned value");
          // a global's own array must not leave by reference; a local's can: it ends here
          value = r.alias && isAggregate(r.type) && !(r.lv && this.rootIsLocal(r.lv)) ? this.owned(r) : r;
        } else if (fn.ret !== T.void) fail(node.loc, `${fn.name} must return ${fn.ret.name}`);
        if (fn.outs.length) this.line(`return [${[...(value ? [paren(value, P.assign)] : []), ...fn.outs.map((o) => o.js)].join(", ")}];`, node.loc);
        else this.line(value ? `return ${value.js};` : "return;", node.loc);
        return;
      }
      case "break": this.line("break;", node.loc); return;
      case "continue": this.line("continue;", node.loc); return;
    }
    throw new Error("statement: " + node.k);
  }
  rootIsLocal(lv) {
    while (lv.base) lv = lv.base;
    return lv.k === "var" && !lv.v.global;
  }

  // ---- the type

  run(top) {
    const piece = this.piece;
    // every function's name and signature first: a body can call one declared after it
    this.fnNames = new Set();
    const byName = new Map();
    for (const node of top) if (node.k === "function") { if (!byName.has(node.name)) byName.set(node.name, []); byName.get(node.name).push(node); }
    for (const [name, list] of byName) {
      list.forEach((node) => {
        let js = list.length > 1 ? `${name}_${node.params.map((p) => p.type.name.replace(/\W/g, "")).join("_") || "void"}` : name;
        while (JS_RESERVED.has(js) || LIB_NAMES.has(js) || this.fnNames.has(js)) js += "_";
        this.fnNames.add(js);
        node.sig = { js, name, node };
      });
      this.functions.set(name, list.map((n) => n.sig));
    }
    for (const node of top) if (node.k === "function") {
      node.sig.params = node.params.map((p) => this.resolveType(p.type, p.loc));
      node.sig.modes = node.params.map((p) => p.mode);
      node.sig.ret = node.ret;
    }

    for (const node of top) {
      if (node.k === "struct") this.struct(node);
      else if (node.k === "decl") {
        this.mark(node.loc);
        const parts = [];
        for (const v of node.vars) {
          const init = this.initializer(v, v.type, v.loc);
          const d = this.declare(v.name, init.type, v.loc, { isConst: node.isConst, global: true, cst: node.isConst ? init.cst : undefined });
          parts.push(`${d.js} = ${init.js}`);
        }
        this.line(`${node.isConst ? "const" : "let"} ${parts.join(", ")};`, node.loc);
      } else if (node.k === "function") {
        this.function(node);
      }
    }
    // the entry points
    const entries = [];
    for (const [event, fnName] of Object.entries(piece.events)) {
      const list = this.functions.get(fnName);
      const s = list && list.find((x) => x.node.params.length === 0);
      if (!s) fail({ file: piece.file, line: 1 }, `${piece.name}: ${fnName}() is not in the CPU side's code`);
      if (s.node.ret !== T.void) fail(s.node.loc, `${fnName}() must return void`);
      entries.push({ name: `sgcpu_${piece.name}_${event}`, js: s.js });
    }
    return entries;
  }

  struct(node) {
    const t = node.type;
    for (const f of t.fields) f.type = this.resolveType(f.type, f.loc);
    this.mark(node.loc);
    const names = t.fields.map((f) => f.name);
    this.fnNames.add(t.name); this.fnNames.add(t.name + "_new"); this.fnNames.add(t.name + "_copy");
    this.line(`function ${t.name}(${names.join(", ")}) { return { ${names.join(", ")} }; }`, node.loc);
    this.line(`function ${t.name}_new() { return ${t.name}(${t.fields.map((f) => this.zero(f.type)).join(", ")}); }`);
    this.line(`function ${t.name}_copy(s) { return ${t.name}(${t.fields.map((f) => (isAggregate(f.type) ? this.copy("s." + f.name, f.type) : "s." + f.name)).join(", ")}); }`);
    this.line("");
  }

  function(node) {
    const s = node.sig;
    this.lastLine = null;
    this.mark(node.loc);
    this.scopes.push(new Map());
    const fn = (this.fn = { name: node.name, ret: node.ret, outs: [], needsTemp: false });
    const params = [], outDecls = [];
    node.params.forEach((p, i) => {
      const d = this.declare(p.name, s.params[i], p.loc);
      if (p.mode === "out") outDecls.push(`${d.js} = ${this.zero(s.params[i])}`); else params.push(d.js);
      if (p.mode !== "in") fn.outs.push(d);
    });
    this.line(`function ${s.js}(${params.join(", ")}) {`, node.loc);
    const at = this.lines.length;
    this.indent++;
    if (outDecls.length) this.line(`let ${outDecls.join(", ")};`);
    this.indent--;
    this.block(node.body.body);
    if (fn.outs.length && fn.ret === T.void) { this.indent++; this.line(`return [${fn.outs.map((o) => o.js).join(", ")}];`); this.indent--; }
    if (fn.needsTemp) this.lines.splice(at, 0, { text: "  ".repeat(this.indent + 1) + "let $r;", loc: null });
    this.line("}");
    this.line("");
    this.scopes.pop();
    this.fn = null;
  }
}

// ------------------------------------------------------------------ game.cpp apart, and the whole together

/**
 * The pieces of comp_cpu.c's source (cpu_source): per type its name, file, fields ({ name, type, offset, length }),
 * events ({ OnFixedUpdate: "OnCpuFixedUpdate" }: the lifecycle event and the function that is called for it) and code.
 */
export function parseGenerated(source) {
  const lines = source.split("\n");
  const defines = [], types = [], prelude = [];
  let cur = null, file = null, tail = false, inPrelude = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, "");
    let m;
    // the animation library (comp_cpu.c appends sgpu_anim.glsl once, before the types): kept whole, given to the
    // types that use it (translate below), its #defines its own
    if (!cur && line === '#line 1 "sgpu_anim.glsl"') { inPrelude = true; prelude.push(line); continue; }
    if (inPrelude) {
      if (line.startsWith('extern "C"')) inPrelude = false;
      else { prelude.push(lines[i]); continue; }
    }
    if (!cur) {
      if ((m = /^\/\/ -{8,} (\w+) \((.*)\)$/.exec(line))) file = m[2];
      else if ((m = /^namespace sgc_(\w+) \{$/.exec(line))) { cur = { name: m[1], file: file || m[1], fields: [], events: {}, code: [], row: 0 }; tail = false; }
      else if ((m = /^#define (\w+)\s*(.*)$/.exec(line))) defines.push([m[1], m[2]]);
      continue;
    }
    if (!cur.code.length && !tail) {
      if (/^static thread_local unsigned char\* sg_self;$/.test(line)) continue;
      if ((m = /^#define (\w+) \(\*\((\w+)\*\)\(sg_self \+ (\d+)\)\)$/.exec(line))) { cur.fields.push({ name: m[1], type: m[2] === "sg_bool32" ? "bool" : m[2], offset: Number(m[3]), length: 0 }); continue; }
      if ((m = /^#define (\w+) \(\((\w+)\*\)\(sg_self \+ (\d+)\)\)$/.exec(line))) { cur.fields.push({ name: m[1], type: m[2] === "sg_bool32" ? "bool" : m[2], offset: Number(m[3]), length: -1 }); continue; }
      cur.row = i;
    }
    if ((m = /^static void sg_call_(\w+)\(void\* inst, SgCpuFrame\* frame\) \{ sg_frame = frame; sg_self = \(unsigned char\*\)inst; (\w+)\(\); \}$/.exec(line))) { cur.events[m[1]] = m[2]; tail = true; continue; }
    if ((m = /^#undef (\w+)$/.exec(line)) && cur.fields.some((f) => f.name === m[1])) { tail = true; continue; }
    if (tail && line === "}") { cur.code = cur.code.join("\n"); types.push(cur); cur = null; continue; }
    if (tail) continue;
    cur.code.push(lines[i]);
  }
  if (cur) throw new TranslateError([{ file: cur.file, line: 1, message: `the source of ${cur.name} does not end` }]);
  return { defines, types, prelude: prelude.join("\n") };
}

const wrapList = (names, indent, width = 118) => {
  const out = [];
  let line = "";
  for (const n of names) {
    if (line && line.length + n.length + 2 > width) { out.push(line); line = ""; }
    line += (line ? ", " : "") + n;
  }
  if (line) out.push(line);
  return out.join(",\n" + indent);
};

/**
 * pieces: [{ name, file, fields: [{ name, type, offset, length }], events: { OnStart: "OnStart" }, code, size? }]
 * options: defines ([[name, text]]; SGPU_COMPUTE and SGPU_CPU by default, as game.cpp has them),
 *          contract (default true: a float product feeding an add is one fused operation, as native arm64 computes it),
 *          loopGuard (default false: every loop condition goes through the library's loop(), which throws when one
 *          call has gone around more than the library's loopLimit times: a page can't interrupt a loop that never ends).
 */
export function translatePieces(pieces, options = {}) {
  const opts = { contract: options.contract !== false, loopGuard: !!options.loopGuard };
  const defineList = options.defines || [["SGPU_COMPUTE", "1"], ["SGPU_CPU", "1"]];
  const shared = { used: new Set(), swizzles: new Set(), swizzleSets: new Set() };
  const diagnostics = [], blocks = [], entryNames = [];
  for (const piece of pieces) {
    const emitter = new TypeEmitter(piece, opts, shared);
    try {
      const defines = new Map(defineList.map(([n, text]) => [n, { params: null, body: tokenize(text, piece.file) }]));
      const tokens = preprocess(tokenize(piece.code, piece.file, 0), defines, piece.file);
      const top = parse(tokens, piece.file);
      const entries = emitter.run(top);
      blocks.push({ piece, lines: emitter.lines, entries });
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      diagnostics.push({ file: (e.loc && e.loc.file) || piece.file, line: (e.loc && e.loc.line) || 1, message: e.message });
    }
  }
  if (diagnostics.length) throw new TranslateError(diagnostics);

  const out = [], map = [];
  const push = (text, loc = null) => { out.push(text); if (loc) map.push({ js: out.length, file: loc.file, line: loc.line }); };
  push("// Generated by sgpu from the project's CPU components (the web's game.cpp): do not edit.");
  push("// Fields are read and written in place in the instance records (self) and the frame block (frame), in the wasm heap.");
  push("(function (sg) {");
  push('"use strict";');
  const used = [...shared.used].sort();
  if (used.length) push(`const { ${wrapList(used, "  ")} } = sg;`);
  for (const s of [...shared.swizzles].sort()) push(`const $${s} = sg.swizzle("${s}");`);
  for (const s of [...shared.swizzleSets].sort()) push(`const $set_${s} = sg.swizzleSet("${s}");`);
  push("const frame = sg.frame;");
  push("const entries = {};");
  for (const b of blocks) {
    const piece = b.piece;
    push("");
    push(`// ---------------------------------------------------------------- ${piece.name} (${piece.file})`);
    push("{");
    const fields = piece.fields.map((f) => `${f.name}: ["${f.type}", ${f.offset}${f.length ? ", " + f.length : ""}]`);
    push("  const self = sg.record({");
    for (const f of fields) push(`    ${f},`);
    push("  });");
    push("");
    for (const l of b.lines) push(l.text.trimEnd(), l.loc);
    for (const e of b.entries) { push(`  entries.${e.name} = sg.entry(self, ${e.js}, ${piece.size || 0});`); entryNames.push(e.name); }
    push("}");
  }
  push("");
  push("return entries;");
  push("})");
  return {
    js: out.join("\n") + "\n",
    map,
    entries: entryNames,
    types: pieces.map((p) => ({ name: p.name, file: p.file, size: p.size || 0, fields: p.fields, events: p.events })),
  };
}

/**
 * source: the C++ comp_cpu.c generates for the project (game.cpp).
 * options.types: what the source doesn't say, per type name: [{ name, size (a record's bytes), arrays: { Field: length } }] (or that as JSON).
 */
export function translate(source, options = {}) {
  const { defines, types, prelude } = parseGenerated(source);
  // a type that animates or reads bones / other entities gets the animation library in front of its code, built for
  // the web's back end (SGPU_CPU_JS: host calls are lib.js's sga* built-ins); the source keeps its own #line numbers
  const ANIM_USE = /\b(Animate|OnAnimate|sa[A-Z]\w*|sgEntity(Position|Rotation|Scale|Exists))\b/;
  if (prelude) for (const t of types) if (ANIM_USE.test(t.code)) t.code = prelude + "\n" + t.code;
  if (prelude && !defines.some(([n]) => n === "SGPU_CPU_JS")) defines.push(["SGPU_CPU_JS", "1"]);
  let extra = options.types || [];
  if (typeof extra === "string") extra = extra.trim() ? JSON.parse(extra) : [];
  for (const t of types) {
    const x = extra.find((e) => e.name === t.name);
    if (!x) continue;
    if (x.size) t.size = x.size;
    for (const f of t.fields) if (f.length && x.arrays && x.arrays[f.name]) f.length = x.arrays[f.name];
  }
  return translatePieces(types, { ...options, defines });
}

/** The source line an output line came from (map: translate()'s; jsLine counts from 1), or null. */
export function sourceOf(map, jsLine) {
  let best = null;
  for (const m of map) { if (m.js > jsLine) break; best = m; }
  return best ? { file: best.file, line: best.line } : null;
}
