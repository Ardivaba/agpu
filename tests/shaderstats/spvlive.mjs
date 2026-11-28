#!/usr/bin/env node
// Register pressure of a SPIR-V module, attributed back to GPU# source: SSA liveness on an optimised (inlined) module,
// with the NonSemantic.Shader.DebugInfo scopes (DebugScope / DebugInlinedAt / DebugLine) naming the G# function, call
// site and line of every live value.
//
//   node tests/shaderstats/spvlive.mjs MODULE.spv [--markdown out.md] [--json out.json] [--top N]
//   node tests/shaderstats/spvlive.mjs --glsl FILE.frag [--stage frag] [--glslang-args "..."] ...
//
// --glsl compiles FILE with the engine's glslang (-V --target-env vulkan1.3 -gV -O), i.e. the same SPIR-V the engine
// would optimise, plus debug info that spirv-opt carries through inlining. The pressure model:
//   * every SSA value of 32-bit scalar/vector/matrix/struct type costs its scalar component count (64-bit: 2 each);
//     bools are counted apart (NVIDIA keeps up to 7 in predicate registers);
//   * pointers, images, samplers are transparent: using one uses the values its address was built from;
//   * constants, globals, debug instructions and Function-storage memory (reported separately) cost nothing;
//   * a value is live from its definition to its last use (phi uses live-out of the predecessor).
// The driver's own scheduler reorders and rematerialises, so treat the absolute number as a model; its peak correlates
// with the driver's "Register Count" (report.mjs prints both) and the attribution says which G# code holds the values.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, '../..');
const args = process.argv.slice(2);
const opt = { '--top': '25', '--stage': null, '--glslang-args': '' };
let input = null;
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) opt[args[i]] = args[++i];
  else input = args[i];
}

// ------------------------------------------------------------------ compile (optional)
function glslangPath() {
  const t = process.env.SGPU_TOOL_DIR ?? path.join(native, '.toolchain');
  return path.join(t, 'glslang/bin/glslang.exe');
}
// spirv-opt (SPIRV-Tools): --spirv-opt PATH or SGPU_SPIRV_OPT. With it, -O runs as a separate spirv-opt -O with a raised
// id bound (glslang's built-in -O silently returns the unoptimised module when a big shader plus its debug info overflows
// the default 4M id bound: Ocean.DrawPixel1 does). --keep FILE saves the optimised module.
export function compileGlsl(file, stage, extra = '', spirvOpt = null, keep = null) {
  const out = path.join(os.tmpdir(), `spvlive-${process.pid}-${Date.now()}.spv`);
  stage ??= path.extname(file).slice(1).replace('glsl', '') || 'frag';
  const a = ['-V', '--target-env', 'vulkan1.3', '-gV', ...(spirvOpt ? [] : ['-O']), ...extra.split(' ').filter(Boolean), '-S', stage, '-o', out, file];
  const r = spawnSync(glslangPath(), a, { encoding: 'utf8', maxBuffer: 256 << 20 });
  if (r.status !== 0) throw new Error(`glslang failed: ${r.stdout}${r.stderr}`);
  if (spirvOpt) {
    stripDebugVariables(out);
    const o = spawnSync(spirvOpt, ['-O', '--skip-validation', '--max-id-bound=268435455', '--target-env=vulkan1.3', out, '-o', out + '.O'], { encoding: 'utf8', maxBuffer: 256 << 20 });
    if (o.status !== 0) throw new Error(`spirv-opt failed: ${o.stdout}${o.stderr}`);
    fs.renameSync(out + '.O', out);
  }
  if (keep) fs.copyFileSync(out, keep);
  const words = readWords(out);
  fs.rmSync(out, { force: true });
  return words;
}
// glslang -gV declares SPV_KHR_relaxed_extended_instruction (for OpExtInstWithForwardRefsKHR debug types), and
// spirv-opt's SROA / mem2reg passes skip modules with an extension they don't list: the -O module then keeps thousands of
// Function variables the shipped module does not have. Drop that extension, write its forward-ref instructions as
// OpExtInst, and drop DebugDeclare / DebugValue: scopes, lines and inlined-at survive, and the optimised code is the
// shipped code (spirv-opt then runs with --skip-validation: the forward references are no longer declared legal).
function stripDebugVariables(file) {
  const w = readWords(file);
  let set = -1;
  const out = [];
  for (let i = 0; i < 5; i++) out.push(w[i]);
  for (let at = 5; at < w.length;) {
    const len = w[at] >>> 16, op = w[at] & 0xffff;
    if (!len) break;
    const str = from => Buffer.from(w.buffer, w.byteOffset + from * 4, (at + len - from) * 4).toString('utf8').split('\0')[0];
    if (op === 11 /* OpExtInstImport */ && str(at + 2).startsWith('NonSemantic.Shader.DebugInfo')) set = w[at + 1];
    if (op === 10 /* OpExtension */ && str(at + 1) === 'SPV_KHR_relaxed_extended_instruction') { at += len; continue; }
    if (op === 12 && w[at + 3] === set && (w[at + 4] === 28 || w[at + 4] === 29)) { at += len; continue; }
    const start = out.length;
    for (let i = 0; i < len; i++) out.push(w[at + i]);
    if (op === 4433 /* OpExtInstWithForwardRefsKHR */) out[start] = (len << 16) | 12;
    at += len;
  }
  fs.writeFileSync(file, Buffer.from(new Uint32Array(out).buffer));
}
function readWords(file) {
  const b = fs.readFileSync(file);
  return new Uint32Array(b.buffer, b.byteOffset, b.byteLength >> 2);
}

// ------------------------------------------------------------------ grammar
const gdir = path.join(native, '.toolchain/spirv-headers/include/spirv/unified1');
const grammar = JSON.parse(fs.readFileSync(path.join(gdir, 'spirv.core.grammar.json'), 'utf8'));
const opInfo = new Map(grammar.instructions.map(i => [i.opcode, i]));
const kinds = new Map(grammar.operand_kinds.map(k => [k.kind, k]));
const OP = Object.fromEntries(grammar.instructions.map(i => [i.opname.slice(2), i.opcode]));
// NonSemantic.Shader.DebugInfo.100 instruction numbers
const DBG = { Source: 35, Function: 20, LexicalBlock: 21, Scope: 23, NoScope: 24, InlinedAt: 25, Line: 103, NoLine: 104, FunctionDefinition: 101 };

// Decode operands of one instruction into { type, result, ids: [...], lits: [...] } following the grammar.
function decode(words, at, len) {
  const opcode = words[at] & 0xffff;
  const info = opInfo.get(opcode);
  const r = { opcode, type: 0, result: 0, ids: [], words: at, len };
  if (!info) return r;
  let p = at + 1;
  const end = at + len;
  const operand = kind => {
    if (p >= end) return false;
    const k = kinds.get(kind);
    if (kind === 'IdResultType') r.type = words[p++];
    else if (kind === 'IdResult') r.result = words[p++];
    else if (k?.category === 'Id') r.ids.push(words[p++]);
    else if (kind === 'LiteralString') { while (p < end) { const w = words[p++]; if ((w >>> 24) === 0) break; } }
    else if (kind === 'LiteralContextDependentNumber') p = opcode === OP.Switch ? p + 1 : end;   // constants: rest of instr
    else if (k?.category === 'Literal') p++;
    else if (kind === 'PairLiteralIntegerIdRef') { p++; r.ids.push(words[p++]); }
    else if (kind === 'PairIdRefLiteralInteger') { r.ids.push(words[p++]); p++; }
    else if (kind === 'PairIdRefIdRef') { r.ids.push(words[p++]); r.ids.push(words[p++]); }
    else if (k?.category === 'ValueEnum') {
      const v = words[p++];
      const e = k.enumerants.find(e => e.value === v || Number(e.value) === v);
      for (const prm of e?.parameters ?? []) operand(prm.kind);
    } else if (k?.category === 'BitEnum') {
      const v = words[p++];
      for (const e of k.enumerants) {
        const bit = typeof e.value === 'string' ? parseInt(e.value, 16) : e.value;
        if (bit && (v & bit) === bit) for (const prm of e.parameters ?? []) operand(prm.kind);
      }
    } else p++;
    return true;
  };
  for (const o of info.operands ?? []) {
    if (o.quantifier === '*') { while (p < end) operand(o.kind); }
    else if (o.quantifier === '?') { if (p < end) operand(o.kind); }
    else operand(o.kind);
  }
  // OpExtInst: set, instruction number, then ids (all operands of every extended set we meet are ids)
  if (opcode === OP.ExtInst) {
    r.ids = [words[at + 3]];
    r.ext = words[at + 4];
    for (let q = at + 5; q < end; q++) r.ids.push(words[q]);
  }
  return r;
}

// ------------------------------------------------------------------ module
export function analyze(words, { top = 25 } = {}) {
  if (words[0] !== 0x07230203) throw new Error('not SPIR-V');
  const strings = new Map(), names = new Map(), types = new Map(), constants = new Map(), extSets = new Map();
  const dbg = new Map();          // id -> debug ext inst {op, ids}
  const globals = new Set();      // module-scope ids (types, constants, variables)
  const globalStorage = new Map(); // module-scope OpVariable -> storage class
  const functions = [];
  let fn = null, block = null;
  for (let at = 5; at < words.length;) {
    const len = words[at] >>> 16;
    if (!len) break;
    const ins = decode(words, at, len);
    const op = ins.opcode;
    if (op === OP.String) strings.set(words[at + 1], str(words, at + 2, at + len));
    else if (op === OP.Name) names.set(words[at + 1], str(words, at + 2, at + len));
    else if (op === OP.ExtInstImport) extSets.set(words[at + 1], str(words, at + 2, at + len));
    else if (op === OP.Function) { fn = { id: ins.result, blocks: [], params: [], name: names.get(ins.result) }; functions.push(fn); }
    else if (op === OP.FunctionParameter) fn.params.push(ins.result);
    else if (op === OP.FunctionEnd) { fn = null; block = null; }
    else if (op === OP.Label && fn) { block = { id: ins.result, ins: [] }; fn.blocks.push(block); }
    else if (fn && block) block.ins.push(ins);
    else {
      if (ins.result) globals.add(ins.result);
      if (op === OP.Variable) globalStorage.set(ins.result, words[at + 3]);
      if (op >= OP.TypeVoid && op <= OP.TypeForwardPointer || op === OP.TypePointer || op === OP.TypeStruct || op === OP.TypeArray)
        types.set(ins.result, { op, w: Array.from(words.subarray(at + 1, at + len)) });
      if (op === OP.Constant || op === OP.ConstantTrue || op === OP.ConstantFalse || op === OP.ConstantComposite || op === OP.ConstantNull || op === OP.SpecConstant)
        constants.set(ins.result, op === OP.Constant ? words[at + 3] : 0);
      if (op === OP.ExtInst && isDebugSet(extSets.get(words[at + 3]))) dbg.set(ins.result, { op: ins.ext, ids: ins.ids.slice(1) });
      if (op === OP.TypeCooperativeMatrixKHR || op === OP.TypeCooperativeMatrixNV) types.set(ins.result, { op, w: Array.from(words.subarray(at + 1, at + len)) });
    }
    at += len;
  }

  // component cost of a type: { gpr, pred, transparent }
  const costCache = new Map();
  function cost(t) {
    if (costCache.has(t)) return costCache.get(t);
    const ty = types.get(t);
    let c = { gpr: 0, pred: 0, transparent: false };
    if (!ty) c = { gpr: 1, pred: 0, transparent: false };
    else switch (ty.op) {
      case OP.TypeBool: c = { gpr: 0, pred: 1 }; break;
      case OP.TypeInt: case OP.TypeFloat: c = { gpr: ty.w[1] > 32 ? 2 : 1, pred: 0 }; break;
      case OP.TypeVector: case OP.TypeMatrix: { const e = cost(ty.w[1]); c = { gpr: e.gpr * ty.w[2], pred: e.pred * ty.w[2] }; break; }
      case OP.TypeArray: { const e = cost(ty.w[1]); const n = constants.get(ty.w[2]) ?? 1; c = { gpr: e.gpr * n, pred: e.pred * n }; break; }
      case OP.TypeStruct: { c = { gpr: 0, pred: 0 }; for (const m of ty.w.slice(1)) { const e = cost(m); c.gpr += e.gpr; c.pred += e.pred; } break; }
      case OP.TypePointer: case OP.TypeImage: case OP.TypeSampler: case OP.TypeSampledImage: case OP.TypeAccelerationStructureKHR:
      case OP.TypeRayQueryKHR: c = { gpr: 0, pred: 0, transparent: true }; break;
      case OP.TypeVoid: c = { gpr: 0, pred: 0 }; break;
      default: c = { gpr: 1, pred: 0 };
    }
    costCache.set(t, c);
    return c;
  }

  // ---------------------------------------------------------------- debug scopes -> G# call chains
  const dstr = id => strings.get(id) ?? '';
  const dconst = id => constants.get(id) ?? 0;
  const scopeFunction = sid => {   // DebugFunction / DebugLexicalBlock -> function name
    let s = dbg.get(sid), guard = 0;
    while (s && s.op === DBG.LexicalBlock && guard++ < 64) s = dbg.get(s.ids[3]);
    return s && s.op === DBG.Function ? dstr(s.ids[0]) : '?';
  };
  const sourceName = sid => { const s = dbg.get(sid); return s && s.op === DBG.Source ? path.basename(dstr(s.ids[0])) : '?'; };
  const scopeSource = sid => { const s = dbg.get(sid); if (!s) return '?'; if (s.op === DBG.Function) return sourceName(s.ids[2]); if (s.op === DBG.LexicalBlock) return sourceName(s.ids[0]); return '?'; };
  // a call-chain frame list (outermost first): [{fn, line, file}] where line is the call site in the caller
  const chainCache = new Map();
  function chain(scope, inlinedAt) {
    const key = `${scope}|${inlinedAt}`;
    if (chainCache.has(key)) return chainCache.get(key);
    const frames = [];
    let fnName = scopeFunction(scope), ia = inlinedAt, guard = 0;
    const inner = [];
    inner.push({ fn: fnName, file: scopeSource(scope) });
    while (ia && guard++ < 128) {
      const d = dbg.get(ia);
      if (!d || d.op !== DBG.InlinedAt) break;
      const line = dconst(d.ids[0]), callerScope = d.ids[1];
      inner[inner.length - 1].callLine = line;
      inner[inner.length - 1].callFile = scopeSource(callerScope);
      inner[inner.length - 1].inst = ia;
      inner.push({ fn: scopeFunction(callerScope), file: scopeSource(callerScope) });
      ia = d.ids[2];
    }
    for (let i = inner.length - 1; i >= 0; i--) frames.push(inner[i]);
    const r = { frames, key: inlinedAt };   // frames[0] = entry function
    chainCache.set(key, r);
    return r;
  }

  const memoNames = new Set();
  for (const d of dbg.values()) if (d.op === DBG.Function) { const n = strings.get(d.ids[0]) ?? ''; if (n.endsWith('_sgeval')) memoNames.add(n.slice(0, -7)); }

  // ---------------------------------------------------------------- per function liveness
  const reports = [];
  for (const f of functions) {
    if (!f.blocks.length) continue;
    const def = new Map();           // id -> {block, index, cost, loc}
    const blockIndex = new Map(f.blocks.map((b, i) => [b.id, i]));
    const localVars = [];
    const transparentUses = new Map();   // pointer/image id -> underlying value ids
    const constBankRoot = (ptr, depth = 0) => {
      const sc = globalStorage.get(ptr);
      if (sc !== undefined) return sc === 2 /* Uniform */ || sc === 9 /* PushConstant */ || sc === 1 /* Input: fragment interpolants are re-read at use (measured: 56 vs 54 regs) */;
      const u = transparentUses.get(ptr);
      return !!u && depth < 16 && constBankRoot(u[0], depth + 1);
    };
    // pass 1: definitions with locations
    for (const p of f.params) def.set(p, { block: -1, index: -1, cost: { gpr: 1, pred: 0 }, loc: null });
    let instructionCount = 0;
    for (const [bi, b] of f.blocks.entries()) {
      let scope = null, inl = 0, line = 0, file = '?';
      b.phis = [];
      for (const [ii, ins] of b.ins.entries()) {
        if (ins.opcode === OP.ExtInst && dbg.has(-1) === false && isDebugSet(extSets.get(ins.ids[0]))) {
          const ids = ins.ids.slice(1);
          if (ins.ext === DBG.Scope) { scope = ids[0]; inl = ids[1] ?? 0; }
          else if (ins.ext === DBG.NoScope) { /* keep the last scope: spirv-opt drops scopes on merged code that still belongs to it */ }
          else if (ins.ext === DBG.Line) { line = dconst(ids[1]); file = sourceName(ids[0]); }
          ins.debug = true;
          continue;
        }
        if (ins.opcode === OP.Line) { line = words[ins.words + 2]; file = path.basename(strings.get(words[ins.words + 1]) ?? '?'); ins.debug = true; continue; }
        if (ins.opcode === OP.NoLine || ins.opcode === OP.SelectionMerge || ins.opcode === OP.LoopMerge) { ins.debug = true; continue; }
        instructionCount++;
        ins.loc = { scope, inl, line, file };
        if (ins.opcode === OP.Variable) {
          // Function-storage memory left by the optimiser (debug info keeps some): a variable is a value too, defined by
          // whole stores, used by loads (and partial stores, through access chains); the driver promotes it to registers
          const pointee = types.get(ins.type)?.w[2];
          localVars.push({ id: ins.result, type: pointee, loc: ins.loc });
          def.set(ins.result, { block: bi, index: ii, cost: cost(pointee), loc: ins.loc, opcode: ins.opcode, variable: true });
          continue;
        }
        if (ins.result) {
          const c = ins.type ? cost(ins.type) : { gpr: 0, pred: 0 };
          if (c.transparent) { transparentUses.set(ins.result, ins.ids); }
          // NVIDIA reads uniform-buffer and push-constant operands from the constant bank: a load from one costs no
          // register (measured: 24 vec4 held across a 54-register loop stay at 54 from a UBO, 150 from an SSBO)
          // vectors / structs assembled only from constant-bank values (and constants) stay constant-bank operands
          const allBank = (ins.opcode === OP.CompositeConstruct || ins.opcode === OP.VectorShuffle) && ins.ids.length > 0 &&
            ins.ids.every(id => def.get(id)?.constBank || constants.has(id) || globals.has(id));
          if (allBank || (ins.opcode === OP.Load && constBankRoot(ins.ids[0])) || ((ins.opcode === OP.CompositeExtract || ins.opcode === OP.CopyObject || ins.opcode === OP.Bitcast) && def.get(ins.ids[0])?.constBank)) { def.set(ins.result, { block: bi, index: ii, cost: { gpr: 0, pred: 0 }, loc: ins.loc, opcode: ins.opcode, constBank: true }); continue; }
          def.set(ins.result, { block: bi, index: ii, cost: c, loc: ins.loc, opcode: ins.opcode });
        }
        if (ins.opcode === OP.Phi) b.phis.push(ins);
      }
      // phis (and anything else) ahead of the block's first DebugScope take that scope: a merge of the code below it
      const first = b.ins.find(i => i.loc && i.loc.scope);
      if (first) for (const ins of b.ins) {
        if (ins === first) break;
        if (ins.loc && !ins.loc.scope) { ins.loc.scope = first.loc.scope; ins.loc.inl = first.loc.inl; if (!ins.loc.line) { ins.loc.line = first.loc.line; ins.loc.file = first.loc.file; } }
      }
    }
    const isValue = id => def.has(id) && !transparentUses.has(id);
    const expandCache = new Map();
    function expand(id, out, depth = 0) {
      if (transparentUses.has(id)) {
        if (depth > 32) return;
        for (const u of transparentUses.get(id)) expand(u, out, depth + 1);
      } else if (def.has(id)) out.add(id);
    }
    const isVar = id => def.get(id)?.variable === true;
    // a whole store to a variable defines it (no use); OpVariable itself defines nothing (uninitialised)
    const defOf = ins => ins.opcode === OP.Store ? (isVar(ins.ids[0]) ? ins.ids[0] : 0) : ins.opcode === OP.Variable ? 0 : (ins.result && isValue(ins.result) ? ins.result : 0);
    const usesOf = ins => {
      if (ins.debug) return [];
      if (ins.opcode === OP.Store && isVar(ins.ids[0])) { const s = new Set(); expand(ins.ids[1], s); return [...s]; }
      const s = new Set();
      const ids = ins.opcode === OP.ExtInst ? ins.ids.slice(1) : ins.ids;
      for (const id of ids) expand(id, s);
      return [...s];
    };
    // successors and phi edges
    const succ = f.blocks.map(b => {
      const t = b.ins[b.ins.length - 1];
      if (!t) return [];
      if (t.opcode === OP.Branch) return [t.ids[0]];
      if (t.opcode === OP.BranchConditional) return [t.ids[1], t.ids[2]];
      if (t.opcode === OP.Switch) return t.ids.slice(1);
      return [];
    }).map(l => [...new Set(l)].map(id => blockIndex.get(id)).filter(x => x !== undefined));
    // per block: gen (upward-exposed uses, non-phi), kill (defs incl. phis)
    const gen = [], kill = [];
    for (const b of f.blocks) {
      const g = new Set(), k = new Set();
      for (const ins of b.ins) {
        if (ins.opcode !== OP.Phi) for (const u of usesOf(ins)) if (!k.has(u)) g.add(u);
        const d = defOf(ins);
        if (d) k.add(d);
      }
      gen.push(g); kill.push(k);
    }
    // phi uses per edge: phiUse[pred][succ] = ids
    const phiUse = f.blocks.map(() => new Map());
    for (const [bi, b] of f.blocks.entries())
      for (const phi of b.phis)
        for (let q = 0; q + 1 < phi.ids.length; q += 2) {
          const pred = blockIndex.get(phi.ids[q + 1]);
          if (pred === undefined) continue;
          const s = new Set(); expand(phi.ids[q], s);
          const m = phiUse[pred];
          if (!m.has(bi)) m.set(bi, new Set());
          for (const x of s) m.get(bi).add(x);
        }
    const liveIn = f.blocks.map(() => new Set()), liveOut = f.blocks.map(() => new Set());
    for (let changed = true, iter = 0; changed && iter < 1000; iter++) {
      changed = false;
      for (let bi = f.blocks.length - 1; bi >= 0; bi--) {
        const out = new Set();
        for (const s of succ[bi]) {
          const phiDefs = new Set(f.blocks[s].phis.map(p => p.result));
          for (const x of liveIn[s]) if (!phiDefs.has(x)) out.add(x);
          for (const x of phiUse[bi].get(s) ?? []) out.add(x);
        }
        const inn = new Set(gen[bi]);
        for (const x of out) if (!kill[bi].has(x)) inn.add(x);
        if (out.size !== liveOut[bi].size || inn.size !== liveIn[bi].size) changed = true;
        liveOut[bi] = out; liveIn[bi] = inn;
      }
    }
    // pass 2: walk each block backward, pressure at every instruction (live after it + its own result)
    const points = [];   // {bi, ii, gpr, pred, live:[ids]} only peak candidates kept
    let peak = { gpr: -1 };
    const pressureByInl = new Map();   // inlinedAt chain key -> max gpr while executing it
    const pressureByLine = new Map();  // file:line -> max gpr
    const liveLen = new Map();         // id -> instructions live across
    const samples = [];                // pressure profile for the hot list
    const bestByFn = new Map();        // innermost G# function -> its highest-pressure point {gpr, live, loc}
    const fnStats = new Map();         // innermost G# function -> {max, sum, n, instances}
    const workingSet = new Map();      // G# function -> max components defined inside one of its inlined calls, live at once
    const vfCache = new Map();
    const valueFrames = id => {
      let v = vfCache.get(id);
      if (!v) { const d = def.get(id); v = d.loc && d.loc.scope ? chain(d.loc.scope, d.loc.inl).frames : [{ fn: f.name ?? '?' }]; vfCache.set(id, v); }
      return v;
    };
    for (const [bi, b] of f.blocks.entries()) {
      const live = new Set(liveOut[bi]);
      let g = 0, pr = 0;
      for (const x of live) { const c = def.get(x).cost; g += c.gpr; pr += c.pred; }
      for (let ii = b.ins.length - 1; ii >= 0; ii--) {
        const ins = b.ins[ii];
        if (ins.debug) continue;
        if (ins.opcode === OP.Phi) continue;   // phi results enter live at block start (counted via liveIn)
        // pressure at this instruction = values live after it, plus its result if it is not used later (dead defs)
        const d = defOf(ins);
        const here = g + (d && !isVar(d) && !live.has(d) ? def.get(d).cost.gpr : 0);   // a dead result still needs a register briefly
        for (const x of live) liveLen.set(x, (liveLen.get(x) ?? 0) + 1);
        if (ins.loc) {
          const ck = `${ins.loc.scope}|${ins.loc.inl}`;
          if ((pressureByInl.get(ck) ?? -1) < here) pressureByInl.set(ck, here);
          const lk = `${ins.loc.file}:${ins.loc.line}`;
          const e = pressureByLine.get(lk);
          if (!e || e.max < here) pressureByLine.set(lk, { max: here, ck });
        }
        samples.push(here);
        if (here > peak.gpr) peak = { gpr: here, pred: pr, bi, ii, live: [...live], loc: ins.loc };
        if (ins.loc && ins.loc.scope) {
          const pf = chain(ins.loc.scope, ins.loc.inl).frames;
          const fnName = pf.at(-1).fn;
          // working set of every frame on this stack: live values defined inside that frame's inlined region
          if (pf.length > 1) {
            const diff = new Array(pf.length + 1).fill(0);
            for (const x of live) {
              const vf = valueFrames(x);
              let c = 1;
              while (c < pf.length && c < vf.length && vf[c].inst === pf[c].inst) c++;
              diff[c - 1] += def.get(x).cost.gpr;
            }
            let acc = 0;
            for (let j = pf.length - 1; j >= 1; j--) {
              acc += diff[j];
              const k = pf[j].fn, w = workingSet.get(k);
              if (!w || w.own < acc) workingSet.set(k, { own: acc, carried: here - acc, at: `${ins.loc.file}:${ins.loc.line}`, site: `${pf[j - 1].fn}:${pf[j].callLine ?? '?'}` });
            }
          }
          const b = bestByFn.get(fnName);
          if (!b || b.gpr < here) bestByFn.set(fnName, { gpr: here, live: [...live], loc: ins.loc });
          const st = fnStats.get(fnName) ?? { max: 0, sum: 0, n: 0, instances: new Set() };
          st.max = Math.max(st.max, here); st.sum += here; st.n++; st.instances.add(ins.loc.inl);
          fnStats.set(fnName, st);
        }
        // step backward over ins: kill its def, add its uses
        if (d && live.delete(d)) { const c = def.get(d).cost; g -= c.gpr; pr -= c.pred; }
        for (const u of usesOf(ins)) if (!live.has(u) && isValue(u)) { live.add(u); const c = def.get(u).cost; g += c.gpr; pr += c.pred; }
      }
    }
    // Decompose a point's live set by the frames of its call stack: a live value belongs to the deepest frame of the
    // point's stack whose region also contains its definition, i.e. what each caller is holding while it calls inward.
    const decompose = (point) => {
      const pf = point.loc && point.loc.scope ? chain(point.loc.scope, point.loc.inl).frames : [{ fn: f.name ?? '?' }];
      const held = pf.map((fr, i) => ({ frame: i ? `${fr.fn}:${fr.callLine ?? '?'}` : fr.fn, gpr: 0, pred: 0, values: 0, top: new Map(), ops: new Map() }));
      for (const id of point.live) {
        const d = def.get(id);
        const vf = d.loc && d.loc.scope ? chain(d.loc.scope, d.loc.inl).frames : [{ fn: f.name ?? '?' }];
        let c = 1;
        while (c < pf.length && c < vf.length && vf[c].inst === pf[c].inst) c++;
        const h = held[c - 1];
        (h.list ??= []).push({ id, name: names.get(id) ?? null, op: opName(d.opcode), gpr: d.cost.gpr, line: d.loc ? `${d.loc.file}:${d.loc.line}` : '?' });
        h.gpr += d.cost.gpr; h.pred += d.cost.pred; h.values++;
        // which callee of this frame produced it (its returned / out values), or the frame's own code
        if (d.opcode === OP.Phi && c >= vf.length) {
          const o = phiOrigin(id);
          if (o) { h.top.set(`phi<-${o}`, (h.top.get(`phi<-${o}`) ?? 0) + d.cost.gpr); continue; }
        }
        const from = d.variable ? `var ${names.get(id) ?? "%" + id}` : c < vf.length ? `${vf[c].fn}:${vf[c].callLine ?? "?"}` : `own@${d.loc ? d.loc.file + ":" + d.loc.line : "?"}${d.opcode === OP.Phi ? " phi" : ""}`;
        h.top.set(from, (h.top.get(from) ?? 0) + d.cost.gpr);
        const ok = `${from}|${opName(d.opcode)}`;
        h.ops.set(ok, (h.ops.get(ok) ?? 0) + d.cost.gpr);
      }
      return held.map(h => ({ frame: h.frame, gpr: h.gpr, pred: h.pred, values: h.values, list: h.list,
        from: [...h.top].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => { const op = [...h.ops].filter(([o]) => o.startsWith(k + '|')).sort((x, y) => y[1] - x[1])[0]; return `${k} ${v}${op && op[1] < v ? ` (${op[0].split('|')[1]} ${op[1]})` : op ? ` (${op[0].split('|')[1]})` : ''}`; }).join(', ') }));
    };
    // where a phi's value comes from: the deepest-called G# function among its (transitive) non-phi incoming values
    const phiIns = new Map();
    for (const b of f.blocks) for (const p of b.phis) phiIns.set(p.result, p);
    const phiOriginCache = new Map();
    function phiOrigin(id) {
      if (phiOriginCache.has(id)) return phiOriginCache.get(id);
      const seen = new Set([id]), queue = [id];
      let best = null, bestDepth = 0;
      while (queue.length && seen.size < 256) {
        const p = phiIns.get(queue.shift());
        if (!p) continue;
        for (let q = 0; q < p.ids.length; q += 2) {
          const v = p.ids[q];
          if (seen.has(v) || !def.has(v)) continue;
          seen.add(v);
          if (phiIns.has(v)) { queue.push(v); continue; }
          const fr = valueFrames(v);
          if (fr.length > bestDepth) { bestDepth = fr.length; best = fr.length > 1 ? fr.slice(1).map(x => x.fn).find(n => memoNames.has(n) || n.endsWith('_sgeval')) ?? fr[1].fn : null; }
        }
      }
      phiOriginCache.set(id, best);
      return best;
    }
    const describeValue = id => {
      const d = def.get(id);
      const loc = d.loc;
      const ch = loc && loc.scope ? chain(loc.scope, loc.inl) : { frames: [{ fn: f.name ?? '?', file: '?' }] };
      return { id, name: names.get(id), gpr: d.cost.gpr, pred: d.cost.pred, line: loc ? `${loc.file}:${loc.line}` : '?', frames: ch.frames, len: liveLen.get(id) ?? 0, param: d.block < 0 };
    };
    // attribution at the peak: group live values by the first frame under the entry (top-level call), and by innermost fn
    const atPeak = (peak.live ?? []).map(describeValue);
    const group = (vals, keyf) => {
      const m = new Map();
      for (const v of vals) { const k = keyf(v); const e = m.get(k) ?? { key: k, gpr: 0, pred: 0, values: 0 }; e.gpr += v.gpr; e.pred += v.pred; e.values++; m.set(k, e); }
      return [...m.values()].sort((a, b) => b.gpr - a.gpr);
    };
    const callKey = v => v.frames.length > 1 ? `${v.frames[1].fn} (${v.frames[0].file}:${v.frames[1].callLine ?? '?'})` : `${v.frames[0].fn} body`;
    const innerKey = v => v.frames[v.frames.length - 1].fn;
    const memoKey = v => { const m = v.frames.find(fr => /_sgeval$/.test(fr.fn) || memoNames.has(fr.fn)); return m ? m.fn.replace(/_sgeval$/, '') : null; };
    const peakChain = peak.loc && peak.loc.scope ? chain(peak.loc.scope, peak.loc.inl).frames : [];
    // long-lived values (area = components x instructions live): the "carried across the shader" cost
    const allVals = [...def.keys()].filter(isValue).map(describeValue);
    const area = group(allVals.map(v => ({ ...v, gpr: v.gpr * v.len, pred: 0 })), callKey).slice(0, top);
    const memoArea = group(allVals.filter(memoKey).map(v => ({ ...v, gpr: v.gpr * v.len })), memoKey);
    const memoAtPeak = group(atPeak.filter(memoKey), memoKey);
    // call-site cost: max pressure inside each inlined call instance, and what was live across it
    const callCost = [];
    for (const [ck, max] of pressureByInl) {
      const [scope, inl] = ck.split('|').map(Number);
      if (!scope) continue;
      const fr = chain(scope, inl).frames;
      callCost.push({ chain: fmtChain(fr), site: fr.length > 1 ? `${fr[fr.length - 2].fn}@${fr[fr.length - 1].callFile ?? fr[fr.length - 2].file}:${fr[fr.length - 1].callLine ?? '?'}` : '', max });
    }
    callCost.sort((a, b) => b.max - a.max);
    const hotLines = [...pressureByLine].map(([k, v]) => ({ line: k, max: v.max, chain: (() => { const [s, i] = v.ck.split('|').map(Number); return s ? fmtChain(chain(s, i).frames) : ''; })() }))
      .sort((a, b) => b.max - a.max).slice(0, top);
    samples.sort((a, b) => a - b);
    reports.push({
      function: f.name ?? `%${f.id}`, blocks: f.blocks.length, instructions: instructionCount,
      peak_gpr: peak.gpr, peak_pred: peak.pred, peak_at: fmtChain(peakChain) + (peak.loc ? ` @ ${peak.loc.file}:${peak.loc.line}` : ''),
      p50: samples[Math.floor(samples.length * 0.5)] ?? 0, p90: samples[Math.floor(samples.length * 0.9)] ?? 0,
      local_vars: localVars.length, local_var_components: localVars.reduce((n, v) => n + cost(v.type).gpr, 0),
      peak_by_call: group(atPeak, callKey).slice(0, top), peak_by_function: group(atPeak, innerKey).slice(0, top),
      peak_memo: memoAtPeak, memo_area: memoArea, area_by_call: area,
      call_sites: callCost.slice(0, top), hot_lines: hotLines,
      peak_stack: peak.live ? decompose(peak) : [],
      functions: [...fnStats].map(([fn, st]) => ({ fn, max: st.max, mean: Math.round(st.sum / st.n), instructions: st.n, instances: st.instances.size }))
        .sort((a, b) => b.max - a.max || b.instructions - a.instructions).slice(0, top * 2),
      working_sets: [...workingSet].map(([fn, w]) => ({ fn, ...w })).sort((a, b) => b.own - a.own).slice(0, top * 2),
      function_peaks: [...bestByFn].sort((a, b) => b[1].gpr - a[1].gpr).slice(0, 6).map(([fn, p]) => ({ fn, gpr: p.gpr, at: p.loc ? `${p.loc.file}:${p.loc.line}` : '?', stack: decompose(p) })),
    });
  }
  return reports.sort((a, b) => b.peak_gpr - a.peak_gpr);
}

const fmtChain = fr => fr.map((x, i) => i ? `${x.fn}:${x.callLine ?? '?'}` : x.fn).join(' > ');
const opName = op => (opInfo.get(op)?.opname ?? String(op)).replace(/^Op/, '');
function str(words, from, to) {
  const b = Buffer.from(words.buffer, words.byteOffset + from * 4, (to - from) * 4);
  const z = b.indexOf(0);
  return b.toString('utf8', 0, z < 0 ? b.length : z);
}
function isDebugSet(name) { return !!name && name.startsWith('NonSemantic.'); }

export function toMarkdown(reports, title) {
  const o = [`# Register pressure — ${title}`, ''];
  for (const r of reports.slice(0, 3)) {
    o.push(`## ${r.function}: model peak ${r.peak_gpr} live 32-bit values (+${r.peak_pred} bools), p50 ${r.p50}, p90 ${r.p90}, ${r.instructions} instructions`);
    o.push('', `Peak inside: ${r.peak_at}`, '');
    if (r.local_vars) o.push(`${r.local_vars} Function-storage variables left after -O (${r.local_var_components} components; counted as values between their stores and loads).`, '');
    o.push('### The peak, by call-stack frame (what each caller holds while it calls inward)', '', '| frame | components | bools | values | produced by (callee: components) |', '|---|---:|---:|---:|---|');
    for (const h of r.peak_stack) if (h.values) o.push(`| ${h.frame} | ${h.gpr} | ${h.pred} | ${h.values} | ${h.from} |`);
    o.push('', '### Live at the peak, by top-level call (what the entry point is holding)', '', '| call | live values | components |', '|---|---:|---:|');
    for (const g of r.peak_by_call) o.push(`| ${g.key} | ${g.values} | ${g.gpr} |`);
    o.push('', '### Live at the peak, by innermost defining function', '', '| function | live values | components |', '|---|---:|---:|');
    for (const g of r.peak_by_function) o.push(`| ${g.key} | ${g.values} | ${g.gpr} |`);
    if (r.peak_memo.length || r.memo_area.length) {
      o.push('', '### Memoized values (gsc _sgdone / _sgvalue)', '', '| memoized function | components live at peak | register x instructions |', '|---|---:|---:|');
      const keys = new Set([...r.peak_memo.map(g => g.key), ...r.memo_area.map(g => g.key)]);
      for (const k of keys) o.push(`| ${k} | ${r.peak_memo.find(g => g.key === k)?.gpr ?? 0} | ${r.memo_area.find(g => g.key === k)?.gpr ?? 0} |`);
    }
    o.push('', '### Long-lived values: register x instructions by top-level call', '', '| call | components x instructions |', '|---|---:|');
    for (const g of r.area_by_call) o.push(`| ${g.key} | ${g.gpr} |`);
    o.push('', '### Register cost of a call: its own working set on top of what its callers carry', '',
      'own = most components defined inside one inlined call of the function (it and its callees) live at once; carried = what the callers held at that moment.', '',
      '| function | own | carried | total | worst call site | at |', '|---|---:|---:|---:|---|---|');
    for (const w of r.working_sets) o.push(`| ${w.fn} | ${w.own} | ${w.carried} | ${w.own + w.carried} | ${w.site} | ${w.at} |`);
    o.push('', '### Pressure while executing each G# function (innermost frame)', '', '| function | max live | mean live | instructions | inlined copies |', '|---|---:|---:|---:|---:|');
    for (const c of r.functions) o.push(`| ${c.fn} | ${c.max} | ${c.mean} | ${c.instructions} | ${c.instances} |`);
    for (const fp of r.function_peaks.slice(1)) {
      o.push('', `### Stack at ${fp.fn}'s own peak (${fp.gpr} live, ${fp.at})`, '', '| frame | components | values | produced by |', '|---|---:|---:|---|');
      for (const h of fp.stack) if (h.values) o.push(`| ${h.frame} | ${h.gpr} | ${h.values} | ${h.from} |`);
    }
    o.push('', '### Hottest G# lines', '', '| line | max live | chain |', '|---|---:|---|');
    for (const h of r.hot_lines) o.push(`| ${h.line} | ${h.max} | ${h.chain} |`);
    o.push('');
  }
  return o.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!input && !opt['--glsl']) { console.error('usage: spvlive.mjs MODULE.spv | --glsl FILE [--stage S] [--markdown out.md] [--json out.json]'); process.exit(1); }
  const t0 = Date.now();
  const words = opt['--glsl'] ? compileGlsl(opt['--glsl'], opt['--stage'], opt['--glslang-args'], opt['--spirv-opt'] ?? process.env.SGPU_SPIRV_OPT ?? null, opt['--keep']) : readWords(input);
  const t1 = Date.now();
  const reports = analyze(words, { top: Number(opt['--top']) });
  const md = toMarkdown(reports, path.basename(opt['--glsl'] ?? input)) + `\n(compile ${((t1 - t0) / 1000).toFixed(1)} s, analysis ${((Date.now() - t1) / 1000).toFixed(1)} s, ${words.length * 4} bytes)\n`;
  if (opt['--markdown']) fs.writeFileSync(opt['--markdown'], md);
  if (opt['--json']) fs.writeFileSync(opt['--json'], JSON.stringify(reports, null, 1));
  console.log(md);
}
