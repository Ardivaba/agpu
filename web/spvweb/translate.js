// SPIR-V (Vulkan, as sgpu compiles it) -> WGSL + binding metadata for vkweb. Runs in the browser and in node:
//   import { translate } from "./translate.js";  translate(words, naga) -> { wgsl, meta }
// `naga` is the naga-wasm module (parseSpirv, validate, writeWgsl). The WGSL starts with "//@" lines that vkweb
// (web/vkweb) reads to build bind group layouts and the dispatch table:
//   //@ stage compute|vertex|fragment
//   //@ heap <binding> ro|rw [arena]      the heap storage buffer (group 0); "arena": bound from the arena's end
//   //@ arena <binding>                   the arena (heap bytes [0, arena size)), atomic (see lower.js ARENA_BINDING)
//   //@ sbuf <binding> <slot> ro|rw       buffer slot <slot> bound on its own (group 0), at its range rounded down to
//                                         256 bytes (the table's base is then the offset into that binding)
//   //@ table <binding>                   the dispatch table (uniform, dynamic offset, group 0)
//   //@ indirect [loop]                   compute: honours the indirect counts in the table (lower.js TABLE_IND_WORD);
//                                         loop: over them, whatever the dispatch size (addIndirectLoop)
//   //@ buf <slot> <set> <binding> [arena|heap]  buffer descriptor (set, binding) -> table slot; arena mode: where
//                                         its buffer must live
//   //@ tex <group> <binding> <set> <vkbinding> <element> <dim> <sampleType>
//   //@ smp <group> <binding> <set> <vkbinding> <element> filtering|comparison
//   //@ stor <group> <binding> <set> <vkbinding> <element> <format> <access> <dim>
import { lower, HEAP_BINDING, VERTEX_HEAP_BINDING, TABLE_BINDING, ARENA_BINDING } from "./lower.js";

const DIMS = { "texture_2d": "2d", "texture_2d_array": "2d-array", "texture_cube": "cube", "texture_cube_array": "cube-array",
  "texture_3d": "3d", "texture_1d": "1d", "texture_depth_2d": "2d", "texture_depth_2d_array": "2d-array",
  "texture_depth_cube": "cube", "texture_multisampled_2d": "2d", "texture_depth_multisampled_2d": "2d" };

// A fragment shader that writes gl_FragDepth gets a second WGSL without it, after a "//@@NODEPTH" line (vkweb uses
// it for pipelines without a depth attachment, which WebGPU rejects otherwise).
export function translate(words, naga, options = {}) {
  const w = words instanceof Uint32Array ? words : new Uint32Array(words);
  const main = translateOne(w, naga, options);
  if (main.meta.fragDepth && !options.noFragDepth) {
    const alt = translateOne(w, naga, { ...options, noFragDepth: true });
    main.wgsl += "\n//@@NODEPTH\n" + alt.wgsl;
  }
  return main;
}

// [demolition, 27 Nov 2026] Constant tables of a function become constants of the module.
// An HLSL `static const` array reaches WGSL as a function variable that is assigned once from a constructor of
// literals: `var BOX_EDGES: array<vec4<u32>, 24>;` ... `BOX_EDGES = array<vec4<u32>, 24>(vec4<u32>(2u, 1u, 2u, 0u), ...);`
// (the kernels are one function after inlining; the narrowphase's has over 500 variables). In Chrome on Apple GPUs
// (Metal, M1 Pro) the box-against-box contact code of NarrowphasePrim then read wrong entries from its three tables
// (BOX_EDGES, BOX_VERT_EDGE, BOX_FACE_EDGE): boxes found no contact with large boxes and wrong contact points with
// small ones, so every box fell through the ground. With the same tables as module-scope `const` it is right
// (web/playground/test/demolition.mjs: 720 box bricks stand; a crate rests in examples/scenes).
// Only a variable that is declared once in the module, assigned exactly once from literals, never written through an
// index and never taken by address is moved; anything else is left as naga wrote it.
const TABLE_WORDS = new Set(["array", "vec2", "vec3", "vec4", "mat2x2", "mat3x3", "mat4x4", "u32", "i32", "f32", "bool", "true", "false"]);
export function hoistConstTables(wgsl) {
  const found = [];
  const assign = /^[ \t]+([A-Za-z_]\w*) = (array<[^;=\n]*>\([^;=\n]*\));\n/gm;
  for (let m; (m = assign.exec(wgsl));) found.push({ name: m[1], init: m[2], line: m[0] });
  if (!found.length) return wgsl;
  const consts = [];
  for (const t of found) {
    const name = t.name.replace(/[$]/g, "\\$&");
    const count = (re) => (wgsl.match(re) || []).length;
    // the initialiser: type names and number literals only (1u, -2i, 3f, 0.5, 1e-3f, 0x10u)
    if (!(t.init.match(/[A-Za-z_]\w*/g) || []).every((w) => TABLE_WORDS.has(w) || /^(e\d+[uif]?|[uif]|x[0-9a-fA-F]+[ui]?)$/.test(w))) continue;
    if (count(new RegExp(`^[ \\t]+var ${name}: array<[^;=\\n]*>;\\n`, "gm")) !== 1) continue;        // declared once, in a function, without a value
    if (count(new RegExp(`\\b(var|let|const|fn|struct|alias)\\s*(<[^>]*>)?\\s*${name}\\b`, "g")) !== 1) continue;   // and nothing else has the name
    if (count(new RegExp(`^[ \\t]*${name}\\b[^;\\n]*?[^=!<>]=[^=]`, "gm")) !== 1) continue;           // one statement writes it: the assignment
    if (count(new RegExp(`&\\s*${name}\\b`, "g")) !== 0) continue;                                    // no pointer to it
    wgsl = wgsl.replace(new RegExp(`^[ \\t]+var ${name}: array<[^;=\\n]*>;\\n`, "m"), "").replace(t.line, "");
    consts.push(`const ${t.name} = ${t.init};`);
  }
  if (!consts.length) return wgsl;
  const at = wgsl.search(/^(struct |alias |const |var<|@group|@compute|@vertex|@fragment|fn )/m);   // after the directives
  return at < 0 ? wgsl : wgsl.slice(0, at) + consts.join("\n") + "\n\n" + wgsl.slice(at);
}

// [input, 29 Nov 2026] Constant tables indexed at run time become module constants, shared.
// A GLSL `const` array (GPU#'s `static readonly` tables: names, atlas rectangles) indexed by a variable reaches WGSL as
// a function variable initialised from literals, one per ACCESS (naga's "indexable", "indexable_1", ...): Base
// Defense's TechTree had 47 of them, three copies of a 72-string table (9.5 KB each) among them. Metal inlines every
// call into the kernel and keeps each copy on the thread's stack, so the pipeline failed with "Compute function
// exceeds available stack space" (Dawn, Apple GPUs) while native Vulkan was fine. A `var NAME: T = INIT;` whose
// initialiser is a constant expression (literals, type and struct constructors, module constants) and that is never
// written, never taken by address, becomes one module `const` per distinct initialiser; its uses read the constant.
export function hoistConstInits(wgsl) {
  const structs = new Set([...wgsl.matchAll(/^struct (\w+)/gm)].map((m) => m[1]));
  const moduleConsts = new Set([...wgsl.matchAll(/^const (\w+)/gm)].map((m) => m[1]));
  const okWord = (w) => TABLE_WORDS.has(w) || structs.has(w) || moduleConsts.has(w) || /^(e\d+[uif]?|[uif]|x[0-9a-fA-F]+[ui]?|h)$/.test(w) || /^(f16|vec[234][uifh]|mat\dx\d[fh])$/.test(w);
  const decl = /^[ \t]+var (\w+): ([^=;\n]+) = ((?:array|[A-Z]\w*)(?:<[^;\n]*?>)?\([^;\n]*\));\n/gm;
  const found = [];
  for (let m; (m = decl.exec(wgsl));) found.push({ name: m[1], type: m[2].trim(), init: m[3], line: m[0] });
  if (!found.length) return wgsl;
  const byInit = new Map();
  const consts = [];
  let n = 0;
  for (const t of found) {
    if (!/^array</.test(t.type) && !structs.has(t.type)) continue;                       // tables (arrays, structs of them)
    if (!(t.init.match(/[A-Za-z_]\w*/g) || []).every(okWord)) continue;                 // a constant expression
    const name = t.name.replace(/[$]/g, "\\$&");
    const count = (re) => (wgsl.match(re) || []).length;
    if (count(new RegExp(`\\b(var|let|const|fn|struct|alias)\\s*(<[^>]*>)?\\s*${name}\\b`, "g")) !== 1) continue;   // the name is unique
    if (count(new RegExp(`&\\s*${name}\\b`, "g"))) continue;                           // never taken by address
    if (count(new RegExp(`(^|[^\\w.])${name}\\b(\\[[^\\]]*\\]|\\.\\w+)*\\s*([-+*/%&|^]|<<|>>)?=[^=]`, "gm"))) continue;   // never written
    const key = t.type + "=" + t.init;
    let c = byInit.get(key);
    if (!c) { c = `sg_table_${n++}`; byInit.set(key, c); consts.push(`const ${c}: ${t.type} = ${t.init};`); }
    wgsl = wgsl.replace(t.line, "").replace(new RegExp(`(^|[^\\w.])${name}\\b`, "gm"), `$1${c}`);
  }
  if (!consts.length) return wgsl;
  const at = wgsl.search(/^(struct |alias |const |var<|@group|@compute|@vertex|@fragment|fn )/m);
  // after the structs the constants may use
  const afterStructs = (() => { let last = -1; for (const m of wgsl.matchAll(/^struct \w+ \{[^}]*\n\}\n/gm)) last = m.index + m[0].length; return last; })();
  const pos = afterStructs >= 0 ? afterStructs : at;
  return pos < 0 ? wgsl : wgsl.slice(0, pos) + "\n" + consts.join("\n") + "\n\n" + wgsl.slice(pos);
}

function translateOne(words, naga, options) {
  // the barrier rewrite makes the browser analyse the whole function; for kernels this size (a 1.5 MB SPIR-V physics
  // query kernel) Chrome's compiler runs out of resources and loses the device, so huge modules are left alone
  if (options.barrierFix === undefined && words.length > 300000) options = { ...options, barrierFix: false };
  const low = lower(words, options);
  let module, info, wgsl;
  try {
    module = naga.parseSpirv(low.words);
    info = naga.validate(module);
    wgsl = hoistConstInits(hoistConstTables(naga.writeWgsl(module, info, {})));
  } finally {
    if (module && module.free) module.free();
    if (info && info.free) info.free();
  }
  const meta = low.meta;
  const lines = [`//@ stage ${meta.stage}`];
  // resource declarations as naga wrote them
  const decl = new Map();
  const re = /@group\((\d+)\)\s*@binding\((\d+)\)\s*var(<[^>]*>)?\s+([A-Za-z0-9_]+)\s*:\s*([^;]+);/g;
  for (let m; (m = re.exec(wgsl));) decl.set(`${m[1]},${m[2]}`, { space: m[3] || "", name: m[4], type: m[5].trim() });
  for (const hb of [HEAP_BINDING, VERTEX_HEAP_BINDING]) {
    const heap = decl.get(`0,${hb}`);
    if (heap) lines.push(`//@ heap ${hb} ${/read_write/.test(heap.space) ? "rw" : "ro"}${hb === HEAP_BINDING && meta.arena ? " arena" : ""}`);
  }
  if (decl.has(`0,${ARENA_BINDING}`)) lines.push(`//@ arena ${ARENA_BINDING}`);
  for (const b of meta.slotBufs) {
    const d = decl.get(`0,${b.binding}`);
    if (d) lines.push(`//@ sbuf ${b.binding} ${b.slot} ${/read_write/.test(d.space) ? "rw" : "ro"}`);
  }
  if (meta.fragDepth && !options.noFragDepth) lines.push("//@ fragdepth");
  if (decl.has(`0,${TABLE_BINDING}`)) lines.push(`//@ table ${TABLE_BINDING}`);
  if (meta.indirect && decl.has(`0,${TABLE_BINDING}`)) lines.push(meta.indirectLoop ? "//@ indirect loop" : "//@ indirect");
  meta.bufs.forEach((b) => lines.push(`//@ buf ${b.slot} ${b.set} ${b.binding}${b.arena === undefined ? "" : b.arena ? " arena" : " heap"}`));
  for (const im of meta.images) {
    const d = decl.get(`${im.group},${im.binding}`);
    if (!d) continue; // removed by naga (unused)
    const [vs, vb, ve] = im.vk;
    if (im.what === "sampler") {
      lines.push(`//@ smp ${im.group} ${im.binding} ${vs} ${vb} ${ve} ${/sampler_comparison/.test(d.type) ? "comparison" : "filtering"}`);
      continue;
    }
    const st = /^texture_storage_(\w+)<\s*(\w+)\s*,\s*(\w+)\s*>/.exec(d.type);
    if (st) {
      const access = { read: "read-only", write: "write-only", read_write: "read-write" }[st[3]];
      lines.push(`//@ stor ${im.group} ${im.binding} ${vs} ${vb} ${ve} ${st[2]} ${access} ${st[1].replace("_array", "-array")}`);
      continue;
    }
    const tm = /^(texture_\w+?)(<\s*(\w+)\s*>)?$/.exec(d.type);
    if (!tm) throw new Error(`unexpected texture type ${d.type}`);
    const dim = DIMS[tm[1]] || "2d";
    const stype = /depth/.test(tm[1]) ? "depth" : tm[3] === "u32" ? "uint" : tm[3] === "i32" ? "sint" : "float";
    lines.push(`//@ tex ${im.group} ${im.binding} ${vs} ${vb} ${ve} ${dim} ${stype}`);
  }
  const head = lines.join("\n") + "\n";
  return { wgsl: head + fixup(wgsl), meta };
}

// What naga writes that browsers' WGSL (Tint) rejects.
function fixup(wgsl) {
  let enables = "";
  wgsl = wgsl.replace(/^enable wgpu_binding_array;\n/m, "");
  // barrier.js: loads of the sg_wul_N workgroup variables are the uniform loads WGSL needs to see
  wgsl = wgsl.replace(/= (sg_wul_\d+_?);/g, "= workgroupUniformLoad(&$1);");
  if (/\bsubgroup[A-Z]\w*\(|subgroup_invocation_id|subgroup_size/.test(wgsl)) {
    if (!/^enable subgroups;/m.test(wgsl)) enables += "enable subgroups;\n";
    enables += "diagnostic(off, subgroup_uniformity);\n";
  }
  // decimal literals that round past FLT_MAX (naga prints 3.4028235e38 in full)
  wgsl = wgsl.replace(/(?<![\w.])(\d{39,})(\.\d*)?f\b/g, (m, int) => {
    const v = Number(int);
    return v >= 3.4028234e38 ? "0x1.fffffep+127f" : m;
  });
  return enables + "diagnostic(off, derivative_uniformity);\n" + shallow(wgsl);
}

// ?loopcap=n (a debugging aid): every invocation gets n loop iterations in all, then its loops end. A kernel whose
// loop never ends on the web (a bound read wrongly) then finishes instead of hanging the GPU, and its state can be read.
export function capLoops(wgsl, cap) {
  return wgsl.replace(/^diagnostic\(off, derivative_uniformity\);$/gm, (m) => m + "\nvar<private> sg_loop_budget: u32;")
    .replace(/^(\s*)loop \{$/gm, (m, indent) => `${indent}loop {\n${indent}    sg_loop_budget += 1u;\n${indent}    if (sg_loop_budget > ${cap >>> 0}u) { break; }`);
}

// naga writes a value used once inline, so a long chain (a hash folded over eighty words) becomes one expression nested
// past the depth Tint's parser allows. Groups that deep move into a `let` on the line before.
const DEPTH_LIMIT = 32;
function shallow(wgsl) {
  if (!wgsl.includes("(".repeat(DEPTH_LIMIT))) return wgsl;
  let made = 0;
  const out = [];
  const split = (line) => {
    const indent = /^\s*/.exec(line)[0], body = line.slice(indent.length);
    if (!indent || /^(\}|while\b|for\b)/.test(body)) return out.push(line);
    let from = 0;
    for (let i = 0, d = 0; i < line.length - 2; i++) {
      const c = line[i];
      if (c === "(" || c === "[") d++;
      else if (c === ")" || c === "]") d--;
      else if (!d && c === " " && line[i + 1] === "=" && line[i + 2] === " ") { from = i + 3; break; }
    }
    for (let i = from, d = 0; i < line.length; i++) {
      const c = line[i];
      if (c === ")") d--;
      if (c !== "(") continue;
      if (d++ < DEPTH_LIMIT || /[\w>\]]/.test(line[i - 1] || "")) continue;
      let end = i + 1;
      for (let inner = 1; end < line.length && inner; end++) inner += line[end] === "(" ? 1 : line[end] === ")" ? -1 : 0;
      const name = `sgd_${made++}_`;
      split(`${indent}let ${name} = ${line.slice(i, end)};`);
      return split(line.slice(0, i) + name + line.slice(end));
    }
    out.push(line);
  };
  for (const line of wgsl.split("\n")) split(line);
  return out.join("\n");
}

// WGSL for a device without the "subgroups" feature: every invocation is treated as a subgroup of its own. A subgroup
// of one is always a valid answer (the size of a subgroup is the implementation's choice), so the shaders compute the
// same thing: broadcasts and reductions are the value itself, a ballot has the caller's bit alone, the invocation's
// index in its subgroup is 0. What the engine's shaders and spvweb's own helpers use is covered; anything else throws,
// so a new use is noticed instead of failing in the browser's compiler.
export function withoutSubgroups(wgsl) {
  if (!/subgroup/.test(wgsl)) return wgsl;
  let out = wgsl.replace(/^enable subgroups;\n/m, "").replace(/^diagnostic\(off, subgroup_uniformity\);\n/m, "");
  out = out.replace(/\bsubgroup(BroadcastFirst|All|Any|Add|Mul|Min|Max|And|Or|Xor|InclusiveAdd|InclusiveMul)\(/g, "(");
  out = out.replace(/\bsubgroupElect\(\)/g, "true");
  let ballot = false;
  out = out.replace(/\bsubgroupBallot\(/g, () => { ballot = true; return "sgw_ballot_one("; });
  // the built-in inputs: out of the entry point's parameters, constants in its body
  out = out.replace(/^(fn \w+\()(.*)(\)[^{}]*\{)$/gm, (line, head, params, tail) => {
    if (!/@builtin\(subgroup_(invocation_id|size)\)/.test(params)) return line;
    const lets = [];
    const kept = params.split(/,\s*(?=@)/).filter((p) => {
      const m = /^@builtin\(subgroup_(invocation_id|size)\)\s+(\w+)\s*:\s*u32\s*$/.exec(p.trim());
      if (!m) return true;
      lets.push(`    let ${m[2]} = ${m[1] === "size" ? 1 : 0}u;`);
      return false;
    });
    return head + kept.join(", ") + tail + "\n" + lets.join("\n");
  });
  if (ballot) out += "\nfn sgw_ballot_one(b: bool) -> vec4<u32> { return vec4<u32>(u32(b), 0u, 0u, 0u); }\n";
  const left = /\bsubgroup\w*/.exec(out);
  if (left) throw new Error(`spvweb: this GPU has no subgroups and the shader uses ${left[0]}, which has no stand-in yet`);
  return out;
}
