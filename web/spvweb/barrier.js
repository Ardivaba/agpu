// Barrier uniformity for WGSL (compute shaders). WGSL rejects a workgroupBarrier() reached after control flow that
// depends on a value read from a read_write storage buffer, and after lowering every buffer read is one — even where
// the Vulkan shader relies on the value being the same across the workgroup (Vulkan makes divergent barriers
// undefined, so a shader that has them already assumes this).
//
// A static taint analysis over the lowered SPIR-V marks values as V (varies per invocation: local/global invocation
// ids, subgroup ops, atomic results, and anything computed from them or under control flow that depends on them) or
// H (comes from a heap read). A branch whose condition is H but not V, outside V-dependent control flow and before a
// barrier, gets its condition through a workgroup variable named sg_wul_N; translate.js turns the loads of those into
// workgroupUniformLoad(&sg_wul_N), which WGSL's analysis accepts (and which is what the shader assumed anyway).
// The analysis is deliberately coarse about V (more V = fewer rewrites = safe).
import { Op, Enums } from "./grammar.js";
import { idInfo } from "./spirv.js";

const V = 1, H = 2;
const SC = Enums.StorageClass;
const BI = Enums.BuiltIn;
const VARYING = new Set([BI.LocalInvocationId, BI.GlobalInvocationId, BI.LocalInvocationIndex, BI.SubgroupLocalInvocationId,
  BI.SubgroupId, BI.SubgroupEqMask, BI.SubgroupGeMask, BI.SubgroupGtMask, BI.SubgroupLeMask, BI.SubgroupLtMask]);
const ATOMICS = new Set([Op.AtomicLoad, Op.AtomicExchange, Op.AtomicCompareExchange, Op.AtomicIIncrement, Op.AtomicIDecrement,
  Op.AtomicIAdd, Op.AtomicISub, Op.AtomicSMin, Op.AtomicUMin, Op.AtomicSMax, Op.AtomicUMax, Op.AtomicAnd, Op.AtomicOr, Op.AtomicXor]);
const CHAINS = new Set([Op.AccessChain, Op.InBoundsAccessChain, Op.PtrAccessChain, Op.InBoundsPtrAccessChain]);

// "Everything after an early exit is non-uniform" (the browser's rule: a `return` under a varying condition taints the
// rest of the function, even past a block that always returns):
//     if (stage == 5u) { if (gl_GlobalInvocationID.x >= count) return; ...; return; }
//     if (stage == 1u) { seed(); }            // seed() has a barrier: rejected, although stage is uniform
// The same code is accepted with the rest in the else branch, where control flow only depends on `stage`. So in a
// (void) function with a later barrier, a top-level `if` without an else whose body never reaches its merge block gets
// a new, unreachable merge block: the old one and all that follows become its else branch, which is what naga then
// writes. Nothing else changes (the blocks stay where they are). scene_vg_select.glsl's sgVgRun is this shape.
function exitsIntoElse(L) {
  const insts = L.sec.funcs;
  const voidTypes = new Set(L.sec.globals.filter(g => g.op === Op.TypeVoid).map(g => g.a[0]));
  const funcs = [];
  let f = null;
  insts.forEach((ins, i) => {
    if (ins.op === Op.Function) { f = { id: ins.a[1], start: i, end: i, isVoid: voidTypes.has(ins.a[0]) }; funcs.push(f); }
    if (f) f.end = i;
  });
  const hasBarrier = new Set();
  for (let changed = true; changed;) {
    changed = false;
    for (const fn of funcs) {
      if (hasBarrier.has(fn.id)) continue;
      for (let i = fn.start; i <= fn.end; i++) {
        const ins = insts[i];
        if (ins.op === Op.ControlBarrier || (ins.op === Op.FunctionCall && hasBarrier.has(ins.a[2]))) { hasBarrier.add(fn.id); changed = true; break; }
      }
    }
  }
  const isBarrier = (ins) => ins.op === Op.ControlBarrier || (ins.op === Op.FunctionCall && hasBarrier.has(ins.a[2]));
  const appended = new Map();   // index of a function's OpFunctionEnd -> merge labels to add before it
  let n = 0;
  for (const fn of funcs) {
    if (!fn.isVoid || !hasBarrier.has(fn.id)) continue;
    let lastBarrier = -1;
    for (let i = fn.start; i <= fn.end; i++) if (isBarrier(insts[i])) lastBarrier = i;
    const open = [];   // merge labels of the constructs the scan is inside
    for (let i = fn.start; i <= fn.end; i++) {
      const ins = insts[i];
      if (ins.op === Op.Label) { while (open.includes(ins.a[0])) open.pop(); continue; }
      if (ins.op === Op.LoopMerge) { open.push(ins.a[0]); continue; }
      if (ins.op !== Op.SelectionMerge) continue;
      const merge = ins.a[0], br = insts[i + 1];
      let at = -1;
      if (!open.length && br.op === Op.BranchConditional && br.a[1] !== br.a[2] && (br.a[1] === merge || br.a[2] === merge))
        for (let k = i + 2; k <= fn.end; k++) if (insts[k].op === Op.Label && insts[k].a[0] === merge) { at = k; break; }
      if (at < 0 || at > lastBarrier) { open.push(merge); continue; }
      let reaches = false, branches = false;
      for (let k = i + 2; k < at && !reaches; k++) {
        const x = insts[k];
        if (x.op === Op.Branch) reaches = x.a[0] === merge;
        else if (x.op === Op.BranchConditional) { branches = true; reaches = x.a[1] === merge || x.a[2] === merge; }
        else if (x.op === Op.Switch) { branches = true; for (let q = 1; q < x.a.length; q += q === 1 ? 1 : 2) if (x.a[q] === merge) reaches = true; }
      }
      if (reaches || !branches) { open.push(merge); continue; }
      const fresh = L.newId();
      ins.a[0] = fresh;
      (L.elseHeaders || (L.elseHeaders = new Map())).set(ins, merge);   // the body ends at this label (fixBarrierUniformity)
      if (!appended.has(fn.end)) appended.set(fn.end, []);
      appended.get(fn.end).unshift(fresh);   // inner ifs' merge blocks first
      n++;
      i = at - 1;   // the body is done with; the old merge block and what follows stay top level
    }
  }
  if (!n) return;
  const out = [];
  insts.forEach((ins, i) => {
    for (const label of appended.get(i) || []) out.push({ op: Op.Label, a: [label] }, { op: Op.Unreachable, a: [] });
    out.push(ins);
  });
  L.sec.funcs = out;
  L.meta.exitsIntoElse = n;
}

export function fixBarrierUniformity(L) {
  if (L.sec.funcs.some(i => i.op === Op.ControlBarrier)) exitsIntoElse(L);
  const insts = L.sec.funcs;
  if (!insts.some(i => i.op === Op.ControlBarrier || i.op === Op.MemoryBarrier)) return;
  const globals = [...L.sec.globals, ...L.newGlobals];
  const varyingVars = new Set();
  for (const g of globals)
    if (g.op === Op.Variable && g.a[2] === SC.Input && L.decs(g.a[1], Enums.Decoration.BuiltIn).some(d => VARYING.has(d[1]))) varyingVars.add(g.a[1]);
  for (const v of L.loopVaryingVars || []) varyingVars.add(v);   // lower.js addIndirectLoop: the private GlobalInvocationId
  const hloads = L.hloadFns || new Set();
  const bufferVars = new Set(globals.filter(g => g.op === Op.Variable && (g.a[2] === SC.StorageBuffer || g.a[2] === SC.Uniform)).map(g => g.a[1]));

  // functions
  const funcs = [];
  let f = null;
  insts.forEach((ins, i) => {
    if (ins.op === Op.Function) { f = { id: ins.a[1], start: i, end: i, params: [] }; funcs.push(f); }
    if (f) { f.end = i; if (ins.op === Op.FunctionParameter) f.params.push(ins.a[1]); }
  });
  const byId = new Map(funcs.map(x => [x.id, x]));
  const def = new Map();
  for (const ins of insts) { const r = idInfo(ins).result; if (r >= 0) def.set(ins.a[r], ins); }
  const rootOf = (p) => {
    for (let k = 0; k < 64; k++) {
      const d = def.get(p);
      if (!d || !CHAINS.has(d.op)) return p;
      p = d.a[2];
    }
    return p;
  };

  // bits: V, H, and PARAM(k) = "whatever the function's k-th parameter (or its pointee) carries" (summaries)
  const P = (k) => (k < 28 ? 1 << (2 + k) : V);
  const taint = new Map();     // value id -> bits
  const mem = new Map();       // root variable / pointer parameter -> bits of its contents
  const ret = new Map();       // function -> return bits (may contain PARAM bits)
  const stores = new Map();    // function -> Map(param index -> bits stored through that pointer parameter)
  const t = (id) => taint.get(id) || 0;
  const or = (m, k, v) => { const o = m.get(k) || 0; if ((o | v) !== o) { m.set(k, o | v); return true; } return false; };
  const ctrlAt = new Map();    // instruction index -> control bits (V/H of enclosing conditions)
  const loopBits = new Map();  // loop merge label -> bits of the conditions its breaks / continues sit under
  for (const fn of funcs) fn.params.forEach((p, k) => { taint.set(p, P(k)); mem.set(p, P(k)); });

  for (let pass = 0, changed = true; changed && pass < 40; pass++) {
    changed = false;
    const set = (id, v) => { if (or(taint, id, v)) changed = true; };
    for (const fn of funcs) {
      const stack = [];   // { merge, bits }
      let ctrl = 0, mergeBits = 0;
      const paramIndex = new Map(fn.params.map((p, k) => [p, k]));
      for (let i = fn.start; i <= fn.end; i++) {
        const ins = insts[i];
        const a = ins.a;
        if (ins.op === Op.Label) {
          mergeBits = 0;
          while (stack.length && stack.some(s => s.merge === a[0])) { const s = stack.pop(); if (s.merge === a[0]) mergeBits |= s.bits; }
          ctrl = stack.reduce((x, s) => x | s.bits, 0);
        }
        ctrlAt.set(i, ctrl);
        if (ins.op === Op.SelectionMerge || ins.op === Op.LoopMerge) {
          const br = insts[i + 1];
          stack.push({ merge: a[0], loop: ins.op === Op.LoopMerge, cont: ins.op === Op.LoopMerge ? a[1] : -1,
            bits: (br.op === Op.BranchConditional || br.op === Op.Switch ? t(br.a[0]) : 0) | (loopBits.get(a[0]) || 0) });
          continue;
        }
        if (ctrl && (ins.op === Op.Branch || ins.op === Op.BranchConditional)) {
          // a break / continue under conditions: the rest of that loop depends on them too
          const targets = ins.op === Op.Branch ? [a[0]] : [a[1], a[2]];
          for (let k = stack.length - 1; k >= 0; k--)
            if (stack[k].loop && targets.some(x => x === stack[k].merge || x === stack[k].cont)) {
              stack[k].bits |= ctrl;
              if (or(loopBits, stack[k].merge, ctrl)) changed = true;   // the whole body, next pass (later iterations)
              break;
            }
        }
        if (ins.op === Op.BranchConditional && insts[i - 1].op !== Op.SelectionMerge && insts[i - 1].op !== Op.LoopMerge) {
          // a loop's exit (or continue) condition: the rest of the loop depends on it
          for (let k = stack.length - 1; k >= 0; k--) if (stack[k].loop) { stack[k].bits |= t(a[0]); ctrl |= t(a[0]); break; }
        }
        const info = idInfo(ins);
        const r = info.result >= 0 ? a[info.result] : -1;
        switch (ins.op) {
          case Op.FunctionParameter: case Op.Variable: break;
          case Op.Load: {
            const p = a[2], root = rootOf(p);
            // a buffer read is H whatever was stored there (the shader's own assumption); private/function/workgroup memory
            // carries what was stored into it
            set(r, t(p) | (bufferVars.has(root) ? 0 : (mem.get(root) || 0)) | (varyingVars.has(root) ? V : 0) | (L.heapLoads.has(r) ? H : 0));
            break;
          }
          case Op.Store: case Op.AtomicStore: {
            const root = rootOf(a[0]);
            const v = ins.op === Op.Store ? a[1] : a[3];
            const bits = t(v) | t(a[0]) | ctrl | (ins.op === Op.AtomicStore ? V : 0);
            if (or(mem, root, bits)) changed = true;
            if (paramIndex.has(root)) {
              if (!stores.has(fn.id)) stores.set(fn.id, new Map());
              if (or(stores.get(fn.id), paramIndex.get(root), bits)) changed = true;
            }
            break;
          }
          case Op.Phi: {
            let bits = mergeBits;
            for (let k = 2; k < a.length; k += 2) bits |= t(a[k]);
            set(r, bits);
            break;
          }
          case Op.FunctionCall: {
            const callee = a[2], cf = byId.get(callee);
            let all = 0;
            for (let k = 3; k < a.length; k++) all |= t(a[k]);
            if (hloads.has(callee)) { set(r, H | all); break; }
            if (!cf) { set(r, all | V); break; }
            const argBits = (k) => { const arg = a[3 + k]; return t(arg) | (mem.get(rootOf(arg)) || 0); };
            const subst = (bits) => {
              let out = bits & (V | H);
              cf.params.forEach((_, k) => { if (bits & P(k)) out |= argBits(k); });
              return out;
            };
            set(r, subst(ret.get(callee) || 0));
            const st = stores.get(callee);
            if (st) for (const [k, bits] of st) if (or(mem, rootOf(a[3 + k]), subst(bits) | ctrl)) changed = true;
            break;
          }
          case Op.ReturnValue:
            if (or(ret, fn.id, t(a[0]) | ctrl)) changed = true;
            break;
          default: {
            if (r < 0) break;
            let bits = L.heapLoads.has(r) ? H : 0;
            for (const k of info.refs) bits |= t(a[k]);
            if (ATOMICS.has(ins.op) || (ins.op >= Op.GroupNonUniformElect && ins.op <= 366)) bits |= V;
            set(r, bits);
          }
        }
      }
    }
  }

  // Memory barriers (GLSL memoryBarrierBuffer, WGSL storageBarrier) have the same uniformity rule in WGSL, and one
  // reached by some invocations only makes the whole module invalid: after `if (gl_LocalInvocationIndex != 0u) return;`
  // (one invocation finishes the group's work: scene_vg_select.glsl), or inside a branch on a varying value. Such a
  // barrier orders nothing between invocations (the others aren't there), so it is dropped: in V-dependent control
  // flow, after an exit taken under V in the same function, and in functions called from such places.
  // variesAt: where control flow varies between invocations as the browser sees it: under a V condition, after an exit
  // taken under V (to the end of the function, or of the body of an `if` that exitsIntoElse gave an else branch: what
  // follows that body is the else branch, uniform again), and in functions called from such places.
  const dropped = new Set(), variesAt = new Set();
  {
    const underV = new Set();   // functions called where control flow varies
    const EXITS = new Set([Op.Return, Op.ReturnValue, Op.Kill, Op.Unreachable]);
    const headers = L.elseHeaders || new Map();
    for (let changed = true; changed;) {
      changed = false;
      for (const fn of funcs) {
        let sticky = underV.has(fn.id), varies = sticky, bodyEnd = -1;
        for (let i = fn.start; i <= fn.end; i++) {
          const ins = insts[i];
          if (headers.has(ins)) bodyEnd = headers.get(ins);
          else if (ins.op === Op.Label && ins.a[0] === bodyEnd) { bodyEnd = -1; varies = sticky; }
          const v = varies || ((ctrlAt.get(i) || 0) & V) !== 0;
          if (EXITS.has(ins.op) && v) { varies = true; if (bodyEnd < 0) sticky = true; }
          if (v) variesAt.add(i);
          if (v && ins.op === Op.FunctionCall && byId.has(ins.a[2]) && !underV.has(ins.a[2])) { underV.add(ins.a[2]); changed = true; }
          if (v && ins.op === Op.MemoryBarrier) dropped.add(i);
        }
      }
    }
    if (dropped.size) L.meta.droppedMemoryBarriers = dropped.size;
  }

  // functions that contain (or call something that contains) a barrier
  const hasBarrier = new Set();
  for (let changed = true; changed;) {
    changed = false;
    for (const fn of funcs) {
      if (hasBarrier.has(fn.id)) continue;
      for (let i = fn.start; i <= fn.end; i++) {
        const ins = insts[i];
        if (ins.op === Op.ControlBarrier || (ins.op === Op.FunctionCall && hasBarrier.has(ins.a[2]))) { hasBarrier.add(fn.id); changed = true; break; }
      }
    }
  }

  // rewrite: branches before a later barrier, H but not V, not under V control flow
  const tu = L.tUint, tb = L.tBool;
  const ptrWG = L.lateType(Op.TypePointer, [SC.Workgroup, tu], "ptrWGuint");
  const inserts = new Map();  // index of the merge instruction -> instructions to put before it
  let n = 0;
  for (const fn of funcs) {
    if (!hasBarrier.has(fn.id)) continue;
    let lastBarrier = -1;
    for (let i = fn.start; i <= fn.end; i++) {
      const ins = insts[i];
      if (ins.op === Op.ControlBarrier || (ins.op === Op.FunctionCall && hasBarrier.has(ins.a[2]))) lastBarrier = i;
    }
    for (let i = fn.start; i < lastBarrier; i++) {
      const ins = insts[i];
      if (ins.op !== Op.BranchConditional) continue;
      const c = ins.a[0];
      const bits = t(c);
      // only H: anything V or still symbolic (a callee's parameter) is left alone
      if (!(bits & H) || (bits & ~H) || ((ctrlAt.get(i) || 0) & ~H)) continue;
      if (variesAt.has(i)) continue;   // after a varying exit: a uniform load there is an error itself, and no barrier follows
      const merge = insts[i - 1];
      const at = merge && (merge.op === Op.SelectionMerge || merge.op === Op.LoopMerge) ? i - 1 : i;
      const wv = L.newId();
      L.newGlobals.push({ op: Op.Variable, a: [ptrWG, wv, SC.Workgroup] });
      L.sec.debug.push({ op: Op.Name, a: [wv, ...nameWords(`sg_wul_${n++}`)] });
      const sel = L.newId(), ld = L.newId(), nc = L.newId();
      inserts.set(at, [
        { op: Op.Select, a: [tu, sel, c, L.cu(1), L.cu(0)] },
        { op: Op.Store, a: [wv, sel] },
        { op: Op.Load, a: [tu, ld, wv] },
        { op: Op.INotEqual, a: [tb, nc, ld, L.cu(0)] },
      ]);
      ins.a[0] = nc;
    }
  }
  if (!inserts.size && !dropped.size) return;
  const out = [];
  insts.forEach((ins, i) => { if (inserts.has(i)) out.push(...inserts.get(i)); if (!dropped.has(i)) out.push(ins); });
  L.sec.funcs = out;
  if (n) L.meta.uniformLoads = n;
}

function nameWords(s) {
  const b = new TextEncoder().encode(s);
  const w = new Array(Math.floor(b.length / 4) + 1).fill(0);
  for (let i = 0; i < b.length; i++) w[i >> 2] |= b[i] << ((i & 3) * 8);
  return w;
}
