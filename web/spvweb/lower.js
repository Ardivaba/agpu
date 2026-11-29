// spvweb lowering: rewrites a Vulkan SPIR-V module into one WGSL (via naga) can express. See ../README.md.
//
//  * Every buffer — storage, uniform, push constants and buffer-device-address pointers — becomes word accesses:
//    storage/uniform/pointer data lives in the heap (one storage buffer, group 0 binding HEAP_BINDING, an address is
//    a byte offset into it); push constants and each buffer binding's (base, size) live in the dispatch table (a
//    uniform block, group 0 binding TABLE_BINDING): words [0, 32) push constants, then 2 words per buffer slot.
//  * 64-bit integers are demoted to 32 bits (they only carry addresses, which are < 4 GB).
//  * Combined image samplers are split (texture at binding b, sampler at SAMPLER_OFFSET + b); descriptor arrays are
//    expanded into one binding per element (binding b + i).
//  * DemoteToHelperInvocation, TerminateInvocation, CopyLogical, GroupNonUniformBallotBitCount are rewritten.
import { Op, Enums } from "./grammar.js";
import { parse, write, idInfo, readString, encodeString, opName } from "./spirv.js";
import { fixBarrierUniformity } from "./barrier.js";

export const HEAP_BINDING = 900;
export const VERTEX_HEAP_BINDING = 902;   // vertex shaders read the heap here (vkweb may bind a mirror: see vkweb_cmd.c)
export const TABLE_BINDING = 901;
// Buffer atomics: WGSL atomics need atomic<u32> memory, and with an atomic heap every heap access becomes an
// interlocked operation, which D3D12's shader compiler takes minutes over. A compute shader with buffer atomics is
// lowered in one of three ways (meta.atomicMode):
//  "slots": no buffer addresses: every buffer binding gets its own binding (SLOT_BINDING + slot) bound to its exact
//           range, atomic<u32> only for the ones atomics touch (physics);
//  "arena": buffer addresses too: memory atomics touch lives in the arena, heap bytes [0, arena size), bound atomic
//           at ARENA_BINDING; the plain heap binding starts after it (byte address - the arena size, which vkweb puts
//           in the dispatch table at TABLE_ARENA_WORD: it is chosen per device / project at startup). Arena memory is
//           decided by name (ARENA_NAMES: buffer_reference blocks, buffer blocks or buffer variables), the same in every
//           shader; the runtime allocates those buffers there (SG_BUFFER_USAGE_WEB_ATOMICS);
//  "heap":  anything else: the whole heap atomic (correct, slow to compile).
export const ARENA_BINDING = 903;
export const SLOT_BINDING = 700;
// the runtime side: SG_BUFFER_USAGE_WEB_ATOMICS on the buffers these name (components, events, scene pool, physics
// commands / queries / counters, which GPU components reach as SgPhysCmds / SgPhysQueries / SgPhysState)
export const ARENA_NAMES = new Set(["SgCompMsgBuf", "SgCompHeads", "SgArgs", "SG_EventBuffer", "SgSceneAlloc", "SgParticleQueue", "SgUiBuffer",
  "SgPhysCmds", "SgPhysQueries", "SgPhysState", "Cmds", "Queries", "BpCounters"]);
export const SAMPLER_OFFSET = 500;
export const TABLE_PUSH_WORDS = 32;     // 128 bytes of push constants
export const TABLE_BYTES = 1024;        // one dispatch's slot
// where a buffer slot's two words (base, size) lie: slots 0..44 after the push constants, as ever; the scene's later
// bindings (set 0, 32 and up: slots 45..) in the second half, past the arena and indirect words (vkweb table_slot agrees)
export const TABLE_FIRST_SLOTS = 45;
export const slotWord = (slot) => slot < TABLE_FIRST_SLOTS ? TABLE_PUSH_WORDS + 2 * slot : 128 + 2 * (slot - TABLE_FIRST_SLOTS);
// words [124, 128) of a compute dispatch's slot: an indirect dispatch run as a direct one over a bound (vkweb): word 124
// is 1, and 125..127 the group counts, copied in from the indirect arguments on the GPU just before. The shader's
// workgroups past the counts return at once (see addIndirectGuard). Browsers validate every indirect dispatch (Chrome:
// ~40 us of GPU-process time each), which made physics ticks cost more than a frame.
export const TABLE_IND_WORD = 124;
export const TABLE_STEP_WORD = 122;    // the x workgroups of this dispatch (0: not known, an indirect one)
export const TABLE_ARENA_WORD = 123;   // the arena's size in bytes (arena mode: plain heap addresses start after it)
const TABLE_VEC4S = TABLE_BYTES / 16;

const SC = Enums.StorageClass;
const DEC = Enums.Decoration;
const CAP = Enums.Capability;
const LOWERED_SC = new Set([SC.StorageBuffer, SC.Uniform, SC.PushConstant, SC.PhysicalStorageBuffer]);
const DROP_CAPS = new Set([CAP.PhysicalStorageBufferAddresses, CAP.Int64, CAP.Int64Atomics, CAP.ShaderNonUniform,
  CAP.RuntimeDescriptorArray, CAP.SampledImageArrayNonUniformIndexing, CAP.StorageBufferArrayNonUniformIndexing,
  CAP.StorageImageArrayNonUniformIndexing, CAP.UniformBufferArrayNonUniformIndexing, CAP.UniformTexelBufferArrayNonUniformIndexing,
  CAP.StorageTexelBufferArrayNonUniformIndexing, CAP.InputAttachmentArrayNonUniformIndexing, CAP.DemoteToHelperInvocation,
  CAP.VariablePointers, CAP.VariablePointersStorageBuffer, CAP.SampledImageArrayDynamicIndexing,
  CAP.StorageBufferArrayDynamicIndexing, CAP.StorageImageArrayDynamicIndexing, CAP.UniformBufferArrayDynamicIndexing]);
const DROP_EXTS = /^SPV_(KHR|EXT)_(physical_storage_buffer|descriptor_indexing|demote_to_helper_invocation|variable_pointers)$/;
const ATOMIC_OPS = new Set([Op.AtomicLoad, Op.AtomicStore, Op.AtomicExchange, Op.AtomicCompareExchange, Op.AtomicIIncrement,
  Op.AtomicIDecrement, Op.AtomicIAdd, Op.AtomicISub, Op.AtomicSMin, Op.AtomicUMin, Op.AtomicSMax, Op.AtomicUMax,
  Op.AtomicAnd, Op.AtomicOr, Op.AtomicXor]);
const ACCESS_CHAINS = new Set([Op.AccessChain, Op.InBoundsAccessChain, Op.PtrAccessChain, Op.InBoundsPtrAccessChain]);
const TYPE_OPS = new Set([Op.TypeVoid, Op.TypeBool, Op.TypeInt, Op.TypeFloat, Op.TypeVector, Op.TypeMatrix, Op.TypeImage,
  Op.TypeSampler, Op.TypeSampledImage, Op.TypeArray, Op.TypeRuntimeArray, Op.TypeStruct, Op.TypePointer, Op.TypeFunction,
  Op.TypeForwardPointer]);
const DEDUP_TYPES = new Set([Op.TypeVoid, Op.TypeBool, Op.TypeInt, Op.TypeFloat, Op.TypeVector, Op.TypeMatrix, Op.TypeImage,
  Op.TypeSampler, Op.TypeSampledImage, Op.TypePointer, Op.TypeFunction]);

class LowerError extends Error {}
const fail = (msg) => { throw new LowerError(msg); };
class ModeError extends Error {}   // the chosen atomicMode can't express this module: lowered again with "heap"
const modeFail = (msg) => { throw new ModeError(msg); };

// options.noFragDepth: gl_FragDepth becomes a private variable (pipelines without a depth attachment)
// options.atomicMode: force "heap" (or "slots"/"arena" where possible); options.maxSlotBindings (default 16)
export function lower(words, options = {}) {
  try { return lowerOnce(words, options); }
  catch (e) {
    if (!(e instanceof ModeError) || options.atomicMode === "heap") throw e;
    const r = lowerOnce(words, { ...options, atomicMode: "heap" });
    r.meta.warnings.push(`atomics: whole heap atomic (${e.message})`);
    return r;
  }
}
function lowerOnce(words, options) {
  const mod = parse(words);
  const L = new Lowering(mod);
  L.options = options;
  L.run();
  return { words: write(mod), meta: L.meta };
}

class Lowering {
  constructor(mod) {
    this.mod = mod;
    this.heapLoads = new Set();
    this.meta = { stage: null, push: false, bufs: [], images: [], heap: { used: false, written: false, atomic: false }, table: false,
      atomicMode: null, arena: false, slotBufs: [] };
  }

  newId() { return this.mod.header[3]++; }

  run() {
    const insts = this.mod.insts;
    // ---- sections
    this.sec = { head: [], entries: [], modes: [], debug: [], annot: [], globals: [], funcs: [] };
    let inFuncs = false;
    for (const ins of insts) {
      const op = ins.op;
      // a storage image declared without a format is one of the game's own rgba16f images (GPU# "image:name:WxH:rgba16f")
      if (op === Op.TypeImage && ins.a[6] === 2 && ins.a[7] === 0) ins.a[7] = 2;
      if (op === Op.Function) inFuncs = true;
      if (inFuncs) this.sec.funcs.push(ins);
      else if (op === Op.Capability && (ins.a[0] === CAP.StorageImageWriteWithoutFormat || ins.a[0] === CAP.StorageImageReadWithoutFormat)) continue;
      else if (op === Op.Capability || op === Op.Extension || op === Op.ExtInstImport || op === Op.MemoryModel) this.sec.head.push(ins);
      else if (op === Op.EntryPoint) this.sec.entries.push(ins);
      else if (op === Op.ExecutionMode || op === Op.ExecutionModeId) this.sec.modes.push(ins);
      else if (op === Op.String || op === Op.Source || op === Op.SourceContinued || op === Op.SourceExtension || op === Op.Name ||
               op === Op.MemberName || op === Op.ModuleProcessed) this.sec.debug.push(ins);
      else if (op === Op.Decorate || op === Op.MemberDecorate || op === Op.DecorateId || op === Op.DecorateString ||
               op === Op.MemberDecorateString || op === Op.DecorationGroup || op === Op.GroupDecorate || op === Op.GroupMemberDecorate) this.sec.annot.push(ins);
      else if (op === Op.Line || op === Op.NoLine) continue;
      else this.sec.globals.push(ins);
    }
    const em = this.sec.entries[0];
    if (!em) fail("no entry point");
    this.model = em.a[0]; // 0 Vertex, 4 Fragment, 5 GLCompute
    this.meta.stage = { 0: "vertex", 4: "fragment", 5: "compute" }[this.model] || `model${this.model}`;

    // ---- index
    this.defs = new Map();        // id -> instruction (original)
    for (const ins of [...this.sec.globals, ...this.sec.funcs, ...this.sec.head]) {
      const r = idInfo(ins).result;
      if (r >= 0) this.defs.set(ins.a[r], ins);
    }
    this.dec = new Map();         // id -> [[decoration, ...args]]
    this.mdec = new Map();        // struct id -> Map(member -> [[decoration, ...args]])
    for (const ins of this.sec.annot) {
      if (ins.op === Op.Decorate) { const l = this.dec.get(ins.a[0]) || []; l.push(ins.a.slice(1)); this.dec.set(ins.a[0], l); }
      else if (ins.op === Op.MemberDecorate) {
        const m = this.mdec.get(ins.a[0]) || new Map(); this.mdec.set(ins.a[0], m);
        const l = m.get(ins.a[1]) || []; l.push(ins.a.slice(2)); m.set(ins.a[1], l);
      }
    }
    this.names = new Map();       // id -> OpName
    for (const ins of this.sec.debug) if (ins.op === Op.Name) this.names.set(ins.a[0], readString(ins.a, 1));
    this.extSets = new Map();
    for (const ins of this.sec.head) if (ins.op === Op.ExtInstImport) this.extSets.set(ins.a[0], readString(ins.a, 1));

    this.remap = new Map();
    this.deleted = new Set();
    this.newGlobals = [];          // appended at the end of the globals section
    this.cache = new Map();
    this.varInfo = new Map();      // buffer var id -> { space, slot, pointee }
    this.imgVars = new Map();      // UniformConstant var id -> { kind, ... }
    this.ptrInfo = new Map();      // lowered pointer value id -> { space, pointee, mat }

    this.prepareTypes();
    this.meta.fragDepth = this.model === 4 && this.writesFragDepth();
    if (this.options && this.options.noFragDepth) this.demoteFragDepth();
    this.demoteHelperInvocation();
    this.prepareVariables();
    this.lowerFunctions();
    this.finish();
  }

  // ------------------------------------------------------------------ types
  def(id) { return this.defs.get(id); }
  decs(id, d) { return (this.dec.get(id) || []).filter(x => x[0] === d); }
  hasDec(id, d) { return this.decs(id, d).length > 0; }
  memberDec(st, m, d) { const l = (this.mdec.get(st) || new Map()).get(m) || []; const x = l.find(e => e[0] === d); return x; }

  isLoweredPtrType(t) { const d = this.def(t); return d && d.op === Op.TypePointer && LOWERED_SC.has(d.a[1]); }
  ptrSC(t) { const d = this.def(t); return d && d.op === Op.TypePointer ? d.a[1] : -1; }
  pointee(t) { return this.def(t).a[2]; }
  is64Int(t) { const d = this.def(t); return d && d.op === Op.TypeInt && d.a[1] === 64; }

  // An early (start of the globals section) type, created if missing.
  earlyType(op, operands, key) {
    if (this.cache.has(key)) return this.cache.get(key);
    let id = null;
    for (const ins of this.sec.globals) if (ins.op === op && ins.a.slice(1).join(",") === operands.join(",") && !this.deleted.has(ins.a[0])) { id = ins.a[0]; break; }
    if (id === null) {
      id = this.newId();
      const ins = { op, a: [id, ...operands] };
      this.sec.globals.unshift(ins);
      this.defs.set(id, ins);
    }
    this.cache.set(key, id);
    return id;
  }
  get tUint() { return this.earlyType(Op.TypeInt, [32, 0], "uint"); }
  get tInt() { return this.earlyType(Op.TypeInt, [32, 1], "int"); }
  get tBool() { return this.lateType(Op.TypeBool, [], "bool"); }

  // A late type/constant (end of the globals section; may reference anything).
  lateType(op, operands, key) {
    if (this.cache.has(key)) return this.cache.get(key);
    let id = null;
    for (const ins of [...this.sec.globals, ...this.newGlobals])
      if (ins.op === op && ins.a.slice(1).join(",") === operands.join(",") && !this.deleted.has(ins.a[0]) && !this.remap.has(ins.a[0])) { id = ins.a[0]; break; }
    if (id === null) {
      id = this.newId();
      const ins = { op, a: [id, ...operands] };
      this.newGlobals.push(ins);
      this.defs.set(id, ins);
    }
    this.cache.set(key, id);
    return id;
  }
  cu(v) { // uint constant
    v = v >>> 0;
    const key = "cu" + v;
    if (this.cache.has(key)) return this.cache.get(key);
    const id = this.newId();
    const ins = { op: Op.Constant, a: [this.tUint, id, v] };
    this.newGlobals.push(ins);
    this.defs.set(id, ins);
    this.cache.set(key, id);
    this.constVal.set(id, v);
    return id;
  }
  get cTrue() {
    if (this.cache.has("true")) return this.cache.get("true");
    const id = this.newId();
    this.newGlobals.push({ op: Op.ConstantTrue, a: [this.tBool, id] });
    this.cache.set("true", id);
    return id;
  }

  // constant value of an id (32-bit integer constants, incl. demoted 64-bit ones), or undefined
  constOf(id) {
    if (this.constVal.has(id)) return this.constVal.get(id);
    const d = this.def(id);
    if (d && d.op === Op.Constant) {
      const t = this.def(d.a[0]);
      if (t && t.op === Op.TypeInt) return d.a[2] >>> 0;
    }
    return undefined;
  }

  prepareTypes() {
    this.constVal = new Map();
    const tu = this.tUint;
    const int64Signed = this.sec.globals.some(i => i.op === Op.TypeInt && i.a[1] === 64 && i.a[2] === 1);
    const ti = int64Signed ? this.tInt : null;
    this.origType = new Map();   // id -> original result type (for every instruction with a result type)
    for (const ins of [...this.sec.globals, ...this.sec.funcs]) {
      const f = idInfo(ins);
      if (f.type >= 0 && f.result >= 0) this.origType.set(ins.a[f.result], ins.a[f.type]);
    }
    for (const ins of this.sec.globals) {
      if (ins.op === Op.TypeInt && ins.a[1] === 64) {
        this.remap.set(ins.a[0], ins.a[2] ? ti : tu);
        this.deleted.add(ins.a[0]);
      } else if (ins.op === Op.TypePointer && LOWERED_SC.has(ins.a[1])) {
        this.remap.set(ins.a[0], tu);
        this.deleted.add(ins.a[0]);
      } else if (ins.op === Op.TypeForwardPointer) {
        this.deleted.add(ins);   // by instruction (no result id)
        ins._drop = true;
      } else if ((ins.op === Op.Constant || ins.op === Op.SpecConstant) && this.is64Int(ins.a[0])) {
        ins.a = ins.a.slice(0, 3);
      } else if (ins.op === Op.TypeFloat && ins.a[1] !== 32) {
        // 16/64-bit floats: kept (naga may support f16 with shader-f16); f64 will fail in naga
      }
    }
  }

  demoteFragDepth() {
    for (const ins of this.sec.globals.slice()) {
      if (ins.op !== Op.Variable || ins.a[2] !== SC.Output) continue;
      if (!this.decs(ins.a[1], DEC.BuiltIn).some(d => d[1] === Enums.BuiltIn.FragDepth)) continue;
      const pointee = this.pointee(ins.a[0]);
      // the private pointer type goes right before the variable (types must precede their uses)
      const pt = this.newId();
      this.sec.globals.splice(this.sec.globals.indexOf(ins), 0, { op: Op.TypePointer, a: [pt, SC.Private, pointee] });
      this.defs.set(pt, this.sec.globals[this.sec.globals.indexOf(ins) - 1]);
      ins.a[0] = pt;
      ins.a[2] = SC.Private;
      this.dropDecor = this.dropDecor || new Set();
      this.dropDecor.add(ins.a[1]);
      this.meta.fragDepthDemoted = true;
    }
    // DepthReplacing execution mode goes too
    this.sec.modes = this.sec.modes.filter(m => !(m.op === Op.ExecutionMode && m.a[1] === Enums.ExecutionMode.DepthReplacing));
  }

  // gl_HelperInvocation (BuiltIn HelperInvocation): WGSL has no such builtin (naga: UnsupportedBuiltIn(23)). Its loads
  // become false and the input a plain private variable. On WebGPU a helper invocation's storage writes and atomics have
  // no effect, so what it guards keeps its meaning except that a helper lane can now be the one subgroupElect picks
  // (GPU# trace components' next-level flag, comp_codegen.c render_code: then that level is only drawn on the frame
  // after another pixel asks for it).
  demoteHelperInvocation() {
    for (const ins of this.sec.globals.slice()) {
      if (ins.op !== Op.Variable || ins.a[2] !== SC.Input) continue;
      if (!this.decs(ins.a[1], DEC.BuiltIn).some(d => d[1] === Enums.BuiltIn.HelperInvocation)) continue;
      // every load becomes false (lowerInst), so the variable goes: its decorations and interface entries with it
      (this.helperVars = this.helperVars || new Set()).add(ins.a[1]);
      this.deleted.add(ins.a[1]);
      this.sec.globals.splice(this.sec.globals.indexOf(ins), 1);
      this.meta.helperInvocationFalse = true;
    }
  }
  get cFalse() {
    if (this.cache.has("false")) return this.cache.get("false");
    const id = this.newId();
    this.newGlobals.push({ op: Op.ConstantFalse, a: [this.tBool, id] });
    this.cache.set("false", id);
    return id;
  }

  writesFragDepth() {
    return this.sec.globals.some(ins => ins.op === Op.Variable && ins.a[2] === SC.Output &&
      this.decs(ins.a[1], DEC.BuiltIn).some(d => d[1] === Enums.BuiltIn.FragDepth));
  }

  // ------------------------------------------------------------------ variables
  prepareVariables() {
    const slots = new Map();  // "set,binding" -> slot
    const usedBindings = new Map(); // set -> Set(bindings)
    // texture/sampler bindings outside descriptor arrays (WebGPU: 16 samplers, 48 textures per stage); arrays get the rest
    // storage textures: options.maxStorageTextures of the device (8 on desktop GPUs; the page translates again for fewer)
    this.budget = { tex: 48, smp: 16, stor: this.options.maxStorageTextures || 8 };
    for (const ins of this.sec.globals) {
      if (ins.op !== Op.Variable) continue;
      const [ptrT, id, sc] = ins.a;
      if (sc === SC.UniformConstant) {
        const ds = this.decs(id, DEC.DescriptorSet)[0], b = this.decs(id, DEC.Binding)[0];
        if (ds && b) { const s = usedBindings.get(ds[1]) || new Set(); s.add(b[1]); usedBindings.set(ds[1], s); }
        const t = this.def(this.pointee(ptrT));
        if (t.op === Op.TypeSampledImage) { this.budget.tex--; this.budget.smp--; }
        else if (t.op === Op.TypeImage && t.a[6] !== 2) this.budget.tex--;
        else if (t.op === Op.TypeImage) this.budget.stor--;
        else if (t.op === Op.TypeSampler) this.budget.smp--;
      }
    }
    this.meta.warnings = [];
    for (const ins of this.sec.globals) {
      if (ins.op !== Op.Variable) continue;
      const [ptrT, id, sc] = ins.a;
      const pointee = this.pointee(ptrT);
      if (sc === SC.PushConstant) {
        this.varInfo.set(id, { space: "table", base: 0, pointee });
        this.meta.push = true;
        this.meta.table = true;
        this.deleted.add(id);
      } else if (sc === SC.StorageBuffer || sc === SC.Uniform) {
        const ds = (this.decs(id, DEC.DescriptorSet)[0] || [0, 0])[1], b = (this.decs(id, DEC.Binding)[0] || [0, 0])[1];
        const pd = this.def(pointee);
        if (pd.op === Op.TypeArray || pd.op === Op.TypeRuntimeArray) fail(`arrays of buffer descriptors (set ${ds} binding ${b}) are not supported`);
        // the slot is a function of (set, binding) so a pipeline's stages agree: set 0 binding b -> b (45 + b - 32 from
        // binding 32 on), set 1 -> 32 + b
        const slot = ds === 0 ? (b < 32 ? b : b < 96 ? TABLE_FIRST_SLOTS + b - 32 : -1) : ds === 1 && b < TABLE_FIRST_SLOTS - 32 ? 32 + b : -1;
        if (slot < 0)
          fail(`buffer at set ${ds} binding ${b} doesn't fit the dispatch table (set 0: bindings < 96, set 1: < 13)`);
        if (!this.meta.bufs.some(x => x.slot === slot)) this.meta.bufs.push({ slot, set: ds, binding: b });
        this.varInfo.set(id, { space: "heap", slot, pointee });
        this.meta.table = true;
        this.meta.heap.used = true;
        this.deleted.add(id);
      } else if (sc === SC.UniformConstant) {
        this.prepareImageVar(ins, usedBindings);
      }
    }
  }

  prepareImageVar(ins, usedBindings) {
    const [ptrT, id] = ins.a;
    let t = this.pointee(ptrT);
    let count = 0;
    let td = this.def(t);
    if (td.op === Op.TypeArray) { count = this.constOf(td.a[2]); t = td.a[1]; td = this.def(t); }
    else if (td.op === Op.TypeRuntimeArray) fail("runtime-sized descriptor arrays are not supported");
    const set = (this.decs(id, DEC.DescriptorSet)[0] || [0, 0])[1], binding = (this.decs(id, DEC.Binding)[0] || [0, 0])[1];
    const kind = td.op === Op.TypeSampledImage ? "combined" : td.op === Op.TypeImage ? "image" : td.op === Op.TypeSampler ? "sampler" : null;
    if (!kind) return;
    const imgType = kind === "combined" ? td.a[1] : kind === "image" ? t : null;
    let n = count || 1;
    if (count) {
      // WebGPU has no binding arrays: one binding per element, as many as the per-stage limits leave
      const storage = kind === "image" && this.def(imgType).a[6] === 2;
      const limit = storage ? this.budget.stor : Math.min(kind !== "sampler" ? this.budget.tex : 99, kind !== "image" ? this.budget.smp : 99);
      if (limit < 1) fail(`no texture bindings left for the descriptor array at set ${set} binding ${binding}`);
      if (n > limit) { this.meta.warnings.push(`descriptor array set ${set} binding ${binding}: ${n} elements, ${limit} bound on the web (higher indices read element 0)`); n = limit; }
      if (!storage) { if (kind !== "sampler") this.budget.tex -= n; if (kind !== "image") this.budget.smp -= n; }
    }
    const elems = [];
    const used = usedBindings.get(set) || new Set();
    for (let e = 0; e < n; e++) {
      const b = count && e > 0 ? 128 + binding * 48 + e : binding;
      if (b >= 512 || (count && e > 0 && used.has(b))) fail(`descriptor array at set ${set} binding ${binding} overlaps binding ${b}`);
      const el = { set, binding, element: e };
      if (kind === "combined" || kind === "image") {
        const pt = this.lateType(Op.TypePointer, [SC.UniformConstant, imgType], `ptrUC${imgType}`);
        const v = this.newId();
        this.newGlobals.push({ op: Op.Variable, a: [pt, v, SC.UniformConstant] });
        this.addDecor(v, DEC.DescriptorSet, set); this.addDecor(v, DEC.Binding, b);
        this.copyImageDecorations(id, v);
        el.img = v; el.imgType = imgType;
        this.meta.images.push({ group: set, binding: b, vk: [set, binding, e], what: "texture", varId: v });
      }
      if (kind === "combined" || kind === "sampler") {
        const st = this.lateType(Op.TypeSampler, [], "sampler");
        const pt = this.lateType(Op.TypePointer, [SC.UniformConstant, st], "ptrUCsampler");
        const v = this.newId();
        this.newGlobals.push({ op: Op.Variable, a: [pt, v, SC.UniformConstant] });
        const sb = kind === "combined" ? SAMPLER_OFFSET + b : b;
        this.addDecor(v, DEC.DescriptorSet, set); this.addDecor(v, DEC.Binding, sb);
        el.smp = v; el.smpType = st;
        this.meta.images.push({ group: set, binding: sb, vk: [set, binding, e], what: "sampler", varId: v });
      }
      elems.push(el);
    }
    this.imgVars.set(id, { kind, array: count > 0, elems, sampledType: kind === "combined" ? t : null });
    this.deleted.add(id);
  }

  copyImageDecorations(from, to) {
    for (const d of this.dec.get(from) || []) {
      if (d[0] === DEC.NonReadable || d[0] === DEC.NonWritable || d[0] === DEC.Coherent || d[0] === DEC.Volatile || d[0] === DEC.Restrict)
        this.addDecor(to, ...d);
    }
  }

  addDecor(id, ...args) { (this.newAnnot ||= []).push({ op: Op.Decorate, a: [id, ...args] }); }

  // ------------------------------------------------------------------ heap / table
  heapVar() {
    if (this.cache.has("heapVar")) return this.cache.get("heapVar");
    const tu = this.tUint;
    const rt = this.newId();
    this.newGlobals.push({ op: Op.TypeRuntimeArray, a: [rt, tu] });
    this.addDecor(rt, DEC.ArrayStride, 4);
    const st = this.newId();
    this.newGlobals.push({ op: Op.TypeStruct, a: [st, rt] });
    this.addDecor(st, DEC.Block);
    (this.newAnnot ||= []).push({ op: Op.MemberDecorate, a: [st, 0, DEC.Offset, 0] });
    const pt = this.newId();
    this.newGlobals.push({ op: Op.TypePointer, a: [pt, SC.StorageBuffer, st] });
    const v = this.newId();
    this.newGlobals.push({ op: Op.Variable, a: [pt, v, SC.StorageBuffer] });
    this.addDecor(v, DEC.DescriptorSet, 0); this.addDecor(v, DEC.Binding, this.model === 0 ? VERTEX_HEAP_BINDING : HEAP_BINDING);
    this.heapStructName = st;
    this.cache.set("heapVar", v);
    this.cache.set("ptrSBuint", this.lateType(Op.TypePointer, [SC.StorageBuffer, tu], "ptrSBuint_t"));
    this.meta.heap.used = true;
    return v;
  }
  // a uint-array storage buffer variable of its own (types too: naga makes a type atomic for all its users)
  wordsVar(binding) {
    const tu = this.tUint;
    const rt = this.newId();
    this.newGlobals.push({ op: Op.TypeRuntimeArray, a: [rt, tu] });
    this.addDecor(rt, DEC.ArrayStride, 4);
    const st = this.newId();
    this.newGlobals.push({ op: Op.TypeStruct, a: [st, rt] });
    this.addDecor(st, DEC.Block);
    (this.newAnnot ||= []).push({ op: Op.MemberDecorate, a: [st, 0, DEC.Offset, 0] });
    const pt = this.newId();
    this.newGlobals.push({ op: Op.TypePointer, a: [pt, SC.StorageBuffer, st] });
    const v = this.newId();
    this.newGlobals.push({ op: Op.Variable, a: [pt, v, SC.StorageBuffer] });
    this.addDecor(v, DEC.DescriptorSet, 0); this.addDecor(v, DEC.Binding, binding);
    if (!this.cache.has("ptrSBuint")) this.cache.set("ptrSBuint", this.lateType(Op.TypePointer, [SC.StorageBuffer, tu], "ptrSBuint_t"));
    return v;
  }
  // the variable of a word space other than the table
  spaceVar(space) {
    if (space === "heap") {
      if (this.atomicMode === "arena") this.meta.arena = true; // the heap binding starts after the arena
      return this.heapVar();
    }
    const key = "var:" + space;
    if (this.cache.has(key)) return this.cache.get(key);
    let v;
    if (space === "arena") { v = this.wordsVar(ARENA_BINDING); this.meta.arena = true; }
    else {
      const slot = +space.slice(1);
      v = this.wordsVar(SLOT_BINDING + slot);
      this.meta.slotBufs.push({ slot, binding: SLOT_BINDING + slot });
    }
    this.cache.set(key, v);
    return v;
  }
  // word index of an address in its space's binding
  wordIndex(space, addr) {
    const sub = space === "heap" && this.atomicMode === "arena";
    if (addr.id === null && !sub) return this.cu(addr.c >>> 2);
    let a = this.addrId(addr);
    if (sub) a = this.bin(Op.ISub, a, this.loadWord("table", { id: null, c: TABLE_ARENA_WORD * 4 }));
    return this.bin(Op.ShiftRightLogical, a, this.cu(2));
  }
  // fragment shaders with buffer atomics read the heap through this read-only, non-atomic view (binding 902, which
  // vkweb binds to the heap's mirror in render passes that write the heap) and write/atomically update binding 900
  heapReadVar() {
    if (this.cache.has("heapReadVar")) return this.cache.get("heapReadVar");
    this.heapVar();
    const tu = this.tUint;
    const rt = this.newId();
    this.newGlobals.push({ op: Op.TypeRuntimeArray, a: [rt, tu] });
    this.addDecor(rt, DEC.ArrayStride, 4);
    const st = this.newId();
    this.newGlobals.push({ op: Op.TypeStruct, a: [st, rt] });
    this.addDecor(st, DEC.Block);
    (this.newAnnot ||= []).push({ op: Op.MemberDecorate, a: [st, 0, DEC.Offset, 0] });
    const pt = this.newId();
    this.newGlobals.push({ op: Op.TypePointer, a: [pt, SC.StorageBuffer, st] });
    const v = this.newId();
    this.newGlobals.push({ op: Op.Variable, a: [pt, v, SC.StorageBuffer] });
    this.addDecor(v, DEC.DescriptorSet, 0); this.addDecor(v, DEC.Binding, VERTEX_HEAP_BINDING);
    this.addDecor(v, DEC.NonWritable);
    this.cache.set("heapReadVar", v);
    return v;
  }

  tableVar() {
    if (this.cache.has("tableVar")) return this.cache.get("tableVar");
    const tu = this.tUint;
    const v4 = this.lateType(Op.TypeVector, [tu, 4], "uvec4");
    const arr = this.newId();
    this.newGlobals.push({ op: Op.TypeArray, a: [arr, v4, this.cu(TABLE_VEC4S)] });
    this.addDecor(arr, DEC.ArrayStride, 16);
    const st = this.newId();
    this.newGlobals.push({ op: Op.TypeStruct, a: [st, arr] });
    this.addDecor(st, DEC.Block);
    (this.newAnnot ||= []).push({ op: Op.MemberDecorate, a: [st, 0, DEC.Offset, 0] });
    const pt = this.newId();
    this.newGlobals.push({ op: Op.TypePointer, a: [pt, SC.Uniform, st] });
    const v = this.newId();
    this.newGlobals.push({ op: Op.Variable, a: [pt, v, SC.Uniform] });
    this.addDecor(v, DEC.DescriptorSet, 0); this.addDecor(v, DEC.Binding, TABLE_BINDING);
    this.cache.set("tableVar", v);
    this.cache.set("ptrUuint", this.lateType(Op.TypePointer, [SC.Uniform, tu], "ptrUuint_t"));
    this.meta.table = true;
    return v;
  }

  // ------------------------------------------------------------------ emission helpers (into this.out)
  emit(op, ...a) { this.out.push({ op, a }); }
  bin(op, x, y) {
    const r = this.newId();
    this.emit(op, this.tUint, r, x, y);
    return r;
  }
  add(x, y) { return this.bin(Op.IAdd, x, y); }

  // address = (id or null) + constant
  addrId(addr) {
    if (addr.id === null) return this.cu(addr.c);
    if (!addr.c) return addr.id;
    return this.add(addr.id, this.cu(addr.c));
  }

  // word pointer for an address
  wordPtr(space, addr) {
    if (space !== "table") {
      const v = this.spaceVar(space);
      const idx = this.wordIndex(space, addr);
      const p = this.newId();
      this.emit(Op.AccessChain, this.cache.get("ptrSBuint"), p, v, this.cu(0), idx);
      return p;
    }
    const table = this.tableVar();
    let v, c;
    if (addr.id === null) { v = this.cu(addr.c >>> 4); c = this.cu((addr.c >>> 2) & 3); }
    else {
      const a = this.addrId(addr);
      v = this.bin(Op.ShiftRightLogical, a, this.cu(4));
      c = this.bin(Op.BitwiseAnd, this.bin(Op.ShiftRightLogical, a, this.cu(2)), this.cu(3));
    }
    const p = this.newId();
    this.emit(Op.AccessChain, this.cache.get("ptrUuint"), p, table, this.cu(0), v, c);
    return p;
  }

  loadWord(space, addr) {
    if (space === "heap" && this.atomicHeap && this.model === 4) {
      const heap = this.heapReadVar();
      const idx = addr.id === null ? this.cu(addr.c >>> 2) : this.bin(Op.ShiftRightLogical, this.addrId(addr), this.cu(2));
      const p = this.newId();
      this.emit(Op.AccessChain, this.cache.get("ptrSBuint"), p, heap, this.cu(0), idx);
      const r = this.newId();
      this.emit(Op.Load, this.tUint, r, p);
      this.heapLoads.add(r);
      return r;
    }
    const atomic = space !== "table" && this.atomicSpace(space);
    if (atomic && this.options.subgroups !== false) {
      // atomic memory: atomicLoad from every lane of the same word serialises (D3D12 turns it into an interlocked op);
      // the helper loads once per subgroup when all active lanes read the same word
      const r = this.newId();
      this.emit(Op.FunctionCall, this.tUint, r, this.atomicLoadFn(space), this.addrId(addr));
      this.heapLoads.add(r);
      return r;
    }
    const p = this.wordPtr(space, addr);
    const r = this.newId();
    if (atomic) this.emit(Op.AtomicLoad, this.tUint, r, p, this.cu(1), this.cu(0));
    else this.emit(Op.Load, this.tUint, r, p);
    if (space !== "table") this.heapLoads.add(r);
    return r;
  }

  // uint hload(uint addr) of an atomic space (its addresses are byte offsets into its binding): see loadWord.
  // Emitted once per space into this.extraFuncs.
  atomicLoadFn(space) {
    const key = "hload:" + space;
    if (this.cache.has(key)) return this.cache.get(key);
    const tu = this.tUint, tb = this.tBool;
    const fnTy = this.lateType(Op.TypeFunction, [tu, tu], "fn_u_u");
    const heap = this.spaceVar(space);
    const ptr = this.cache.get("ptrSBuint");
    const lane = this.subgroupLane();
    const S = this.cu(3); // Subgroup scope
    const id = () => this.newId();
    const fn = id(), a = id(), L0 = id(), Lu = id(), Le = id(), Lu2 = id(), Ln = id(), Lm = id();
    const f = id(), eq = id(), all = id(), ln = id(), lf = id(), el = id(), i1 = id(), p1 = id(), v1 = id(), t = id(), r1 = id();
    const i2 = id(), p2 = id(), v2 = id(), r = id();
    const c0 = this.cu(0), c1 = this.cu(1), c2 = this.cu(2);
    const F = [
      { op: Op.Function, a: [tu, fn, 0, fnTy] },
      { op: Op.FunctionParameter, a: [tu, a] },
      { op: Op.Label, a: [L0] },
      { op: Op.GroupNonUniformBroadcastFirst, a: [tu, f, S, a] },
      { op: Op.IEqual, a: [tb, eq, a, f] },
      { op: Op.GroupNonUniformAll, a: [tb, all, S, eq] },
      { op: Op.SelectionMerge, a: [Lm, 0] },
      { op: Op.BranchConditional, a: [all, Lu, Ln] },
      { op: Op.Label, a: [Lu] },
      { op: Op.Load, a: [tu, ln, lane] },
      { op: Op.GroupNonUniformBroadcastFirst, a: [tu, lf, S, ln] },
      { op: Op.IEqual, a: [tb, el, ln, lf] },
      { op: Op.SelectionMerge, a: [Lu2, 0] },
      { op: Op.BranchConditional, a: [el, Le, Lu2] },
      { op: Op.Label, a: [Le] },
      { op: Op.ShiftRightLogical, a: [tu, i1, f, c2] },
      { op: Op.AccessChain, a: [ptr, p1, heap, c0, i1] },
      { op: Op.AtomicLoad, a: [tu, v1, p1, c1, c0] },
      { op: Op.Branch, a: [Lu2] },
      { op: Op.Label, a: [Lu2] },
      { op: Op.Phi, a: [tu, t, v1, Le, c0, Lu] },
      { op: Op.GroupNonUniformBroadcastFirst, a: [tu, r1, S, t] },
      { op: Op.Branch, a: [Lm] },
      { op: Op.Label, a: [Ln] },
      { op: Op.ShiftRightLogical, a: [tu, i2, a, c2] },
      { op: Op.AccessChain, a: [ptr, p2, heap, c0, i2] },
      { op: Op.AtomicLoad, a: [tu, v2, p2, c1, c0] },
      { op: Op.Branch, a: [Lm] },
      { op: Op.Label, a: [Lm] },
      { op: Op.Phi, a: [tu, r, r1, Lu2, v2, Ln] },
      { op: Op.ReturnValue, a: [r] },
      { op: Op.FunctionEnd, a: [] },
    ];
    (this.extraFuncs ||= []).push(...F);
    this.needCaps = [CAP.GroupNonUniform, CAP.GroupNonUniformVote, CAP.GroupNonUniformBallot];
    this.cache.set(key, fn);
    (this.hloadFns ||= new Set()).add(fn);
    return fn;
  }
  storeWord(space, addr, v) {
    if (space === "table") fail("store to push constants");
    this.meta.heap.written = true;
    const p = this.wordPtr(space, addr);
    if (this.atomicSpace(space)) this.emit(Op.AtomicStore, p, this.cu(1), this.cu(0), v);
    else this.emit(Op.Store, p, v);
  }

  // base address of a lowered pointer/variable operand
  baseOf(id) {
    const vi = this.varInfo.get(id);
    if (vi) {
      if (vi.space === "table") return { space: "table", addr: { id: null, c: 0 }, pointee: vi.pointee, mat: null };
      const base = this.loadWord("table", { id: null, c: slotWord(vi.slot) * 4 });
      const space = this.atomicMode === "slots" ? "s" + vi.slot : this.atomicMode === "arena" && this.isArenaVar(id) ? "arena" : "heap";
      return { space, addr: { id: base, c: 0 }, pointee: vi.pointee, mat: null, slot: vi.slot };
    }
    const pi = this.ptrInfo.get(id);
    if (pi) return { space: pi.space, addr: { id, c: 0 }, pointee: pi.pointee, mat: pi.mat };
    return null;
  }
  isLowered(id) { return this.varInfo.has(id) || this.ptrInfo.has(id); }

  sizeOfScalar(t) { const d = this.def(t); return d.op === Op.TypeBool ? 4 : d.a[1] / 8; }
  arrayStride(t) {
    const s = this.decs(t, DEC.ArrayStride)[0];
    if (s) return s[1];
    fail(`array type ${t} without ArrayStride in a buffer`);
  }
  defaultMatStride(t) {
    const col = this.def(this.def(t).a[1]);
    const rows = col.a[2], cs = this.sizeOfScalar(col.a[1]);
    const n = rows === 3 ? 4 : rows;
    return Math.max(n * cs, 16) === 16 || rows > 2 ? Math.max(16, n * cs) : n * cs;
  }

  // index operand (signed/unsigned/demoted 64-bit) as a uint id or constant
  indexVal(id) {
    const c = this.constOf(id);
    if (c !== undefined) return { c };
    const t = this.origType.get(id);
    const td = t !== undefined && this.def(t);
    if (td && td.op === Op.TypeInt && td.a[2] === 1) {
      const r = this.newId();
      this.emit(Op.Bitcast, this.tUint, r, id);
      return { id: r };
    }
    return { id };
  }
  addScaled(addr, idx, stride) {
    if (idx.c !== undefined) return { id: addr.id, c: (addr.c + idx.c * stride) >>> 0 };
    const m = stride === 1 ? idx.id : this.bin(Op.IMul, idx.id, this.cu(stride));
    return { id: addr.id === null ? m : this.add(addr.id, m), c: addr.c };
  }

  // walks an access chain from a lowered base; returns { space, addr, pointee, mat }
  chain(base, indices, ptrStep, resultPtrType) {
    let { space, addr, pointee: t, mat } = base;
    if (ptrStep !== null) {
      // PtrAccessChain: first index steps over whole elements of the base pointer's pointee
      const ptype = this.origType.get(ptrStep.base);
      let stride = ptype !== undefined && this.decs(ptype, DEC.ArrayStride)[0];
      stride = stride ? stride[1] : this.sizeOf(t);
      addr = this.addScaled(addr, this.indexVal(ptrStep.element), stride);
    }
    for (const ix of indices) {
      const d = this.def(t);
      if (d.op === Op.TypeStruct) {
        const m = this.constOf(ix);
        const off = this.memberDec(t, m, DEC.Offset);
        if (!off) fail(`struct ${t} member ${m} without Offset`);
        addr = { id: addr.id, c: addr.c + off[1] };
        const ms = this.memberDec(t, m, DEC.MatrixStride);
        mat = ms ? { stride: ms[1], rowMajor: !!this.memberDec(t, m, DEC.RowMajor) } : null;
        t = d.a[1 + m];
      } else if (d.op === Op.TypeArray || d.op === Op.TypeRuntimeArray) {
        addr = this.addScaled(addr, this.indexVal(ix), this.arrayStride(t));
        t = d.a[1];
      } else if (d.op === Op.TypeMatrix) {
        const stride = mat ? mat.stride : this.defaultMatStride(t);
        if (mat && mat.rowMajor) {
          // a column of a row-major matrix: its elements are `stride` apart; we keep the column as a strided vector
          addr = this.addScaled(addr, this.indexVal(ix), this.sizeOfScalar(this.def(d.a[1]).a[1]));
          mat = { stride, rowMajor: true, column: true };
        } else {
          addr = this.addScaled(addr, this.indexVal(ix), stride);
          mat = null;
        }
        t = d.a[1];
      } else if (d.op === Op.TypeVector) {
        const step = mat && mat.column ? mat.stride : this.sizeOfScalar(d.a[1]);
        addr = this.addScaled(addr, this.indexVal(ix), step);
        t = d.a[1];
        mat = null;
      } else fail(`access chain into ${opName(d.op)}`);
    }
    return { space, addr, pointee: t, mat };
  }

  sizeOf(t) {
    const d = this.def(t);
    switch (d.op) {
      case Op.TypeInt: case Op.TypeFloat: return d.a[1] / 8;
      case Op.TypeBool: return 4;
      case Op.TypeVector: return d.a[2] * this.sizeOfScalar(d.a[1]);
      case Op.TypePointer: return 8;
      case Op.TypeArray: return this.arrayStride(t) * this.constOf(d.a[2]);
      case Op.TypeStruct: {
        let end = 0;
        for (let m = 1; m < d.a.length; m++) {
          const off = this.memberDec(t, m - 1, DEC.Offset);
          if (off) end = Math.max(end, off[1] + this.sizeOf(d.a[m]));
        }
        return end;
      }
      default: fail(`sizeOf ${opName(d.op)}`);
    }
  }

  // ---- typed loads/stores from word addresses
  newT(t) { return this.remap.get(t) ?? t; }

  loadValue(space, addr, t, mat) {
    const d = this.def(t);
    const tu = this.tUint;
    switch (d.op) {
      case Op.TypeInt: {
        if (d.a[1] !== 32 && d.a[1] !== 64) fail(`${d.a[1]}-bit integers in buffers`);
        const w = this.loadWord(space, addr);
        if (this.newT(t) === tu) return w;
        const r = this.newId(); this.emit(Op.Bitcast, this.newT(t), r, w); return r;
      }
      case Op.TypeFloat: {
        if (d.a[1] !== 32) fail(`${d.a[1]}-bit floats in buffers`);
        const w = this.loadWord(space, addr);
        const r = this.newId(); this.emit(Op.Bitcast, t, r, w); return r;
      }
      case Op.TypeBool: {
        const w = this.loadWord(space, addr);
        const r = this.newId(); this.emit(Op.INotEqual, t, r, w, this.cu(0)); return r;
      }
      case Op.TypePointer: return this.loadWord(space, addr); // a stored pointer (8 bytes): its low word
      case Op.TypeVector: {
        const n = d.a[2];
        const step = mat && mat.column ? mat.stride : this.sizeOfScalar(d.a[1]);
        const comps = [];
        for (let i = 0; i < n; i++) comps.push(this.loadValue(space, { id: addr.id, c: addr.c + i * step }, d.a[1], null));
        const r = this.newId(); this.emit(Op.CompositeConstruct, this.newT(t), r, ...comps); return r;
      }
      case Op.TypeMatrix: {
        const cols = d.a[2], colT = d.a[1], rows = this.def(colT).a[2];
        const stride = mat ? mat.stride : this.defaultMatStride(t);
        const es = this.sizeOfScalar(this.def(colT).a[1]);
        const cs = [];
        for (let c = 0; c < cols; c++) {
          if (mat && mat.rowMajor) {
            const comps = [];
            for (let rr = 0; rr < rows; rr++) comps.push(this.loadValue(space, { id: addr.id, c: addr.c + rr * stride + c * es }, this.def(colT).a[1], null));
            const r = this.newId(); this.emit(Op.CompositeConstruct, colT, r, ...comps); cs.push(r);
          } else cs.push(this.loadValue(space, { id: addr.id, c: addr.c + c * stride }, colT, null));
        }
        const r = this.newId(); this.emit(Op.CompositeConstruct, t, r, ...cs); return r;
      }
      case Op.TypeArray: {
        const n = this.constOf(d.a[2]), stride = this.arrayStride(t);
        if (n > 256) fail(`loading a ${n}-element array as a value`);
        const els = [];
        for (let i = 0; i < n; i++) els.push(this.loadValue(space, { id: addr.id, c: addr.c + i * stride }, d.a[1], mat));
        const r = this.newId(); this.emit(Op.CompositeConstruct, this.newT(t), r, ...els); return r;
      }
      case Op.TypeStruct: {
        const ms = [];
        for (let m = 1; m < d.a.length; m++) {
          const off = this.memberDec(t, m - 1, DEC.Offset);
          if (!off) fail(`struct ${t} member ${m - 1} without Offset`);
          const mst = this.memberDec(t, m - 1, DEC.MatrixStride);
          const mm = mst ? { stride: mst[1], rowMajor: !!this.memberDec(t, m - 1, DEC.RowMajor) } : null;
          ms.push(this.loadValue(space, { id: addr.id, c: addr.c + off[1] }, d.a[m], mm));
        }
        const r = this.newId(); this.emit(Op.CompositeConstruct, this.newT(t), r, ...ms); return r;
      }
      default: fail(`load of ${opName(d.op)} from a buffer`);
    }
  }

  extract(t, v, i) {
    // a constant composite: its constituent (no extract, so NaN/Inf constants never become WGSL literals)
    const d = this.def(v);
    if (d && (d.op === Op.ConstantComposite || d.op === Op.SpecConstantComposite)) return d.a[2 + i];
    const r = this.newId(); this.emit(Op.CompositeExtract, this.newT(t), r, v, i); return r;
  }

  storeValue(space, addr, t, v, mat) {
    const d = this.def(t);
    const tu = this.tUint;
    switch (d.op) {
      case Op.TypeInt: {
        if (d.a[1] !== 32 && d.a[1] !== 64) fail(`${d.a[1]}-bit integers in buffers`);
        let w = v;
        if (this.newT(t) !== tu) { w = this.newId(); this.emit(Op.Bitcast, tu, w, v); }
        this.storeWord(space, addr, w);
        if (d.a[1] === 64) this.storeWord(space, { id: addr.id, c: addr.c + 4 }, this.cu(0));
        return;
      }
      case Op.TypeFloat: {
        if (d.a[1] !== 32) fail(`${d.a[1]}-bit floats in buffers`);
        // a constant stores its bits (WGSL has no NaN/Inf literals: dxc folds asfloat(0xFFFFFFFF) into one)
        const cd = this.def(v);
        let w;
        if (cd && cd.op === Op.Constant) w = this.cu(cd.a[2]);
        else { w = this.newId(); this.emit(Op.Bitcast, tu, w, v); }
        this.storeWord(space, addr, w);
        return;
      }
      case Op.TypeBool: {
        const w = this.newId(); this.emit(Op.Select, tu, w, v, this.cu(1), this.cu(0));
        this.storeWord(space, addr, w);
        return;
      }
      case Op.TypePointer:
        this.storeWord(space, addr, v);
        this.storeWord(space, { id: addr.id, c: addr.c + 4 }, this.cu(0));
        return;
      case Op.TypeVector: {
        const step = mat && mat.column ? mat.stride : this.sizeOfScalar(d.a[1]);
        for (let i = 0; i < d.a[2]; i++) this.storeValue(space, { id: addr.id, c: addr.c + i * step }, d.a[1], this.extract(d.a[1], v, i), null);
        return;
      }
      case Op.TypeMatrix: {
        const cols = d.a[2], colT = d.a[1], rows = this.def(colT).a[2], st = this.def(colT).a[1];
        const stride = mat ? mat.stride : this.defaultMatStride(t);
        const es = this.sizeOfScalar(st);
        for (let c = 0; c < cols; c++) {
          const col = this.extract(colT, v, c);
          if (mat && mat.rowMajor) {
            for (let rr = 0; rr < rows; rr++) this.storeValue(space, { id: addr.id, c: addr.c + rr * stride + c * es }, st, this.extract(st, col, rr), null);
          } else this.storeValue(space, { id: addr.id, c: addr.c + c * stride }, colT, col, null);
        }
        return;
      }
      case Op.TypeArray: {
        const n = this.constOf(d.a[2]), stride = this.arrayStride(t);
        for (let i = 0; i < n; i++) this.storeValue(space, { id: addr.id, c: addr.c + i * stride }, d.a[1], this.extract(d.a[1], v, i), mat);
        return;
      }
      case Op.TypeStruct: {
        for (let m = 1; m < d.a.length; m++) {
          const off = this.memberDec(t, m - 1, DEC.Offset);
          const mst = this.memberDec(t, m - 1, DEC.MatrixStride);
          const mm = mst ? { stride: mst[1], rowMajor: !!this.memberDec(t, m - 1, DEC.RowMajor) } : null;
          this.storeValue(space, { id: addr.id, c: addr.c + off[1] }, d.a[m], this.extract(d.a[m], v, m - 1), mm);
        }
        return;
      }
      default: fail(`store of ${opName(d.op)} to a buffer`);
    }
  }

  // ------------------------------------------------------------------ functions
  // the root of a lowered pointer: a buffer variable or a pointer value (buffer address)
  ptrRoot(id) {
    for (let d = this.def(id); d && (ACCESS_CHAINS.has(d.op) || (d.op === Op.CopyObject && this.isPtrSSA(d.a[2]))); d = this.def(id))
      id = d.a[2];
    return id;
  }
  // arena memory (see ARENA_NAMES): a buffer variable, by its name or its block's; a buffer address, by its block
  isArenaVar(v) { const vi = this.varInfo.get(v); return ARENA_NAMES.has(this.names.get(v)) || (vi && ARENA_NAMES.has(this.names.get(vi.pointee))); }
  isArenaPtrType(t) { return ARENA_NAMES.has(this.names.get(this.pointee(t))); }
  // the space of a buffer address of pointer type t
  addrSpace(t) { return this.atomicMode === "arena" && this.isArenaPtrType(t) ? "arena" : "heap"; }
  usesAddresses() {
    for (const ins of this.sec.funcs) {
      const f = idInfo(ins);
      if (f.type >= 0 && f.result >= 0 && this.ptrSC(ins.a[f.type]) === SC.PhysicalStorageBuffer) return true;
    }
    return false;
  }
  // meta.atomicMode (see ARENA_BINDING)
  chooseAtomicMode() {
    this.atomicHeap = false;
    this.atomicMode = null;
    this.atomicSlots = new Set();
    if (this.options && this.options.fakeAtomics) return;
    const roots = [];
    for (const ins of this.sec.funcs) {
      if (!ATOMIC_OPS.has(ins.op)) continue;
      const p = ins.op === Op.AtomicStore ? ins.a[0] : ins.a[2];
      if (this.varInfo.has(p) || this.isPtrSSA(p) || this.chainsToLowered(p)) roots.push(this.ptrRoot(p));
    }
    if (!roots.length) return;
    const forced = this.options.atomicMode;
    const heap = () => { this.atomicMode = "heap"; this.atomicHeap = true; };
    if (forced === "heap" || this.model !== 5) return heap();
    if (!this.usesAddresses()) {
      // "slots": every buffer variable its own binding
      for (const r of roots) {
        const vi = this.varInfo.get(r);
        if (!vi || vi.space !== "heap") return heap();
        this.atomicSlots.add(vi.slot);
      }
      const slots = new Set([...this.varInfo.values()].filter(v => v.space === "heap").map(v => v.slot));
      const max = this.options.maxSlotBindings || 16;
      if (slots.size > max) { this.meta.warnings.push(`atomics: ${slots.size} buffers > ${max} bindings`); return heap(); }
      this.atomicMode = "slots";
      return;
    }
    // "arena": every atomic must reach arena memory
    for (const r of roots) {
      const ok = this.varInfo.has(r) ? this.isArenaVar(r) : this.isArenaPtrType(this.origType.get(r));
      if (!ok) {
        const name = this.names.get(r) || this.names.get(this.varInfo.has(r) ? this.varInfo.get(r).pointee : this.pointee(this.origType.get(r)));
        this.meta.warnings.push(`atomics: ${name || "%" + r} is not arena memory`);
        return heap();
      }
    }
    this.atomicMode = "arena";
  }
  // is a word space accessed atomically
  atomicSpace(space) {
    if (space === "heap") return this.atomicHeap;
    if (space === "arena") return true;
    return space[0] === "s" && this.atomicSlots.has(+space.slice(1));
  }

  lowerFunctions() {
    this.chooseAtomicMode();
    this.meta.atomicMode = this.atomicMode;
    if (this.atomicMode === "arena")   // where each buffer binding must live (vkweb checks)
      for (const [id, vi] of this.varInfo) if (vi.space === "heap") { const b = this.meta.bufs.find(x => x.slot === vi.slot); if (b) b.arena = this.isArenaVar(id); }
    this.meta.heap.atomic = this.atomicHeap;
    const out = [];
    this.out = out;
    this.labelRename = new Map();
    let curLabel = null;
    for (const ins of this.sec.funcs) {
      if (ins.op === Op.Line || ins.op === Op.NoLine) continue;
      if (ins.op === Op.Label) curLabel = ins.a[0];
      this.curLabel = curLabel;
      this.lowerInst(ins);
      curLabel = this.curLabel;
    }
    if (this.model === 5 && this.options.indirectGuard !== false && !(this.options.indirectLoop !== false && this.addIndirectLoop(out)))
      this.addIndirectGuard(out);
    // OpPhi parents that were split
    for (const ins of out) {
      if (ins.op !== Op.Phi) continue;
      for (let i = 3; i < ins.a.length; i += 2) {
        let l = ins.a[i];
        while (this.labelRename.has(l)) l = this.labelRename.get(l);
        ins.a[i] = l;
      }
    }
    this.sec.funcs = out;
    if (this.model === 5 && this.options.barrierFix !== false) fixBarrierUniformity(this);
  }

  // compute: an indirect dispatch run as a direct one (TABLE_IND_WORD) loops over the indirect x count, so vkweb may
  // dispatch fewer workgroups than the count (it sizes them from the counts the GPU asked for lately). The entry
  // function F becomes an ordinary function; a new entry calls it once per virtual workgroup x = wid.x, wid.x + n.x,
  // ... < count.x, with the WorkgroupId / GlobalInvocationId / NumWorkgroups F reads (now private variables) set to
  // that virtual workgroup. Direct dispatches (word 124 = 0) run F once, as before. y and z keep the guard (their
  // counts never exceed the bound). With barriers, the loop condition goes through workgroupUniformLoad (sg_wul_*),
  // which also orders the iterations' workgroup memory. Returns false (the old guard is used) for unusual modules.
  addIndirectLoop(out) {
    const ep = this.sec.entries[0];
    const F = ep.a[1];
    const fi = out.findIndex(ins => ins.op === Op.Function && ins.a[1] === F);
    if (fi < 0 || out.some(ins => ins.op === Op.FunctionCall && ins.a[2] === F)) return false;
    const ls = this.sec.modes.find(m => m.op === Op.ExecutionMode && m.a[0] === F && m.a[1] === Enums.ExecutionMode.LocalSize);
    if (!ls) return false;
    const [lx, ly, lz] = [ls.a[2], ls.a[3], ls.a[4]];
    const BI = Enums.BuiltIn;
    const tu = this.tUint, tb = this.tBool;
    const v3 = this.lateType(Op.TypeVector, [tu, 3], "uvec3");
    const builtinVar = (b) => {
      for (const ins of this.sec.globals)
        if (ins.op === Op.Variable && ins.a[2] === SC.Input && this.decs(ins.a[1], DEC.BuiltIn).some(d => d[1] === b)) return ins.a[1];
      return null;
    };
    const vecType = (v) => {   // the pointee of a builtin variable: a 3-vector of 32-bit ints, else null
      const pt = this.origType.get(v) ?? this.def(v)?.a[0];
      if (pt === undefined) return v3;   // made here (input)
      const t = this.newT(this.pointee(pt));
      const d = this.def(t);
      if (!d || d.op !== Op.TypeVector || d.a[2] !== 3) return null;
      const e = this.def(d.a[1]);
      return e && e.op === Op.TypeInt && e.a[1] === 32 ? t : null;
    };
    const input = (b) => {
      let v = builtinVar(b);
      if (v !== null) return v;
      const pt = this.lateType(Op.TypePointer, [SC.Input, v3], "ptrInUvec3");
      v = this.newId();
      this.newGlobals.push({ op: Op.Variable, a: [pt, v, SC.Input] });
      this.addDecor(v, DEC.BuiltIn, b);
      return v;
    };
    // what F reads becomes private: WorkgroupId, GlobalInvocationId, NumWorkgroups
    const replaced = new Map();   // input var -> { priv, type }
    for (const b of [BI.WorkgroupId, BI.GlobalInvocationId, BI.NumWorkgroups]) {
      const v = builtinVar(b);
      if (v === null) continue;
      const t = vecType(v);
      if (t === null) return false;
      const pt = this.lateType(Op.TypePointer, [SC.Private, t], "ptrPriv" + t);
      const priv = this.newId();
      this.newGlobals.push({ op: Op.Variable, a: [pt, priv, SC.Private] });
      replaced.set(v, { priv, type: t, builtin: b });
    }
    for (const ins of out) {
      const info = idInfo(ins);
      for (const k of info.refs) if (replaced.has(ins.a[k])) ins.a[k] = replaced.get(ins.a[k]).priv;
    }
    (this.loopVaryingVars ||= new Set());
    for (const r of replaced.values()) if (r.builtin === BI.GlobalInvocationId) this.loopVaryingVars.add(r.priv);
    const wid = input(BI.WorkgroupId), lid = input(BI.LocalInvocationId), nwg = input(BI.NumWorkgroups);
    const fdef = out[fi];
    const E = this.newId();
    const g = [];
    const saved = this.out;
    this.out = g;
    const id = () => this.newId();
    const load3 = (v) => {   // a builtin as uvec3
      const t = vecType(v) ?? v3;
      const r = id(); this.emit(Op.Load, t, r, v);
      if (t === v3) return r;
      const c = id(); this.emit(Op.Bitcast, v3, c, r); return c;
    };
    const ext = (vec, k) => { const r = id(); this.emit(Op.CompositeExtract, tu, r, vec, k); return r; };
    const ptrF = this.lateType(Op.TypePointer, [SC.Function, tu], "ptrFuncUint");
    const L0 = id(), Lh = id(), Lc = id(), Lb = id(), Lk = id(), Lm = id();
    const vx = id();
    this.emit(Op.Function, fdef.a[0], E, 0, fdef.a[3]);
    this.emit(Op.Label, L0);
    this.emit(Op.Variable, ptrF, vx, SC.Function);
    const w = load3(wid), l = load3(lid), n = load3(nwg);
    const wx = ext(w, 0), wy = ext(w, 1), wz = ext(w, 2), nx = ext(n, 0), ny = ext(n, 1), nz = ext(n, 2);
    const word = (k) => this.loadWord("table", { id: null, c: k * 4 });
    const isInd = id(); this.emit(Op.INotEqual, tb, isInd, word(TABLE_IND_WORD), this.cu(0));
    const sel = (c, a, b) => { const r = id(); this.emit(Op.Select, tu, r, c, a, b); return r; };
    const cx = sel(isInd, word(TABLE_IND_WORD + 1), nx), cy = sel(isInd, word(TABLE_IND_WORD + 2), ny), cz = sel(isInd, word(TABLE_IND_WORD + 3), nz);
    // the step is the number of workgroups really dispatched: vkweb writes it (TABLE_STEP_WORD) with every dispatch it
    // sizes itself, so the loop does not hang on a NumWorkgroups the backend emulates (D3D12); never 0
    const stepWord = word(TABLE_STEP_WORD);
    const hasStep = id(); this.emit(Op.INotEqual, tb, hasStep, stepWord, this.cu(0));
    const stepAsked = sel(hasStep, stepWord, nx);
    const noStep = id(); this.emit(Op.IEqual, tb, noStep, stepAsked, this.cu(0));
    const step = sel(noStep, this.cu(1), stepAsked);
    const iy = id(); this.emit(Op.ULessThan, tb, iy, wy, cy);
    const iz = id(); this.emit(Op.ULessThan, tb, iz, wz, cz);
    const inYZ = id(); this.emit(Op.LogicalAnd, tb, inYZ, iy, iz);
    this.emit(Op.Store, vx, sel(inYZ, wx, cx));
    this.emit(Op.Branch, Lh);
    this.emit(Op.Label, Lh);
    this.emit(Op.LoopMerge, Lm, Lk, 0);
    this.emit(Op.Branch, Lc);
    this.emit(Op.Label, Lc);
    const v = id(); this.emit(Op.Load, tu, v, vx);
    let cond = id(); this.emit(Op.ULessThan, tb, cond, v, cx);
    if (out.some(ins => ins.op === Op.ControlBarrier)) {
      const ptrWG = this.lateType(Op.TypePointer, [SC.Workgroup, tu], "ptrWGuint");
      const wv = id();
      this.newGlobals.push({ op: Op.Variable, a: [ptrWG, wv, SC.Workgroup] });
      this.sec.debug.push({ op: Op.Name, a: [wv, ...encodeString("sg_wul_9001")] });
      this.emit(Op.Store, wv, sel(cond, this.cu(1), this.cu(0)));
      const ld = id(); this.emit(Op.Load, tu, ld, wv);
      cond = id(); this.emit(Op.INotEqual, tb, cond, ld, this.cu(0));
    }
    this.emit(Op.BranchConditional, cond, Lb, Lm);
    this.emit(Op.Label, Lb);
    const vec = (a, b, c) => { const r = id(); this.emit(Op.CompositeConstruct, v3, r, a, b, c); return r; };
    const mad = (a, s, b) => this.add(this.bin(Op.IMul, a, this.cu(s)), b);
    const vals = {
      [BI.WorkgroupId]: () => vec(v, wy, wz),
      [BI.GlobalInvocationId]: () => vec(mad(v, lx, ext(l, 0)), mad(wy, ly, ext(l, 1)), mad(wz, lz, ext(l, 2))),
      [BI.NumWorkgroups]: () => vec(cx, cy, cz),
    };
    for (const r of replaced.values()) {
      let x = vals[r.builtin]();
      if (r.type !== v3) { const c = id(); this.emit(Op.Bitcast, r.type, c, x); x = c; }
      this.emit(Op.Store, r.priv, x);
    }
    const call = id(); this.emit(Op.FunctionCall, fdef.a[0], call, F);
    this.emit(Op.Branch, Lk);
    this.emit(Op.Label, Lk);
    const v2 = id(); this.emit(Op.Load, tu, v2, vx);
    this.emit(Op.Store, vx, this.add(v2, step));
    this.emit(Op.Branch, Lh);
    this.emit(Op.Label, Lm);
    this.emit(Op.Return);
    this.emit(Op.FunctionEnd);
    this.out = saved;
    out.push(...g);
    // E is the entry point now (its name and modes); F keeps a name of its own (naga would rename a clash)
    ep.a[1] = E;
    for (const m of this.sec.modes) if (m.a[0] === F) m.a[0] = E;
    this.sec.debug = this.sec.debug.filter(ins => !(ins.op === Op.Name && ins.a[0] === F));
    this.sec.debug.push({ op: Op.Name, a: [F, ...encodeString("sg_indirect_body")] });
    this.meta.indirect = true;
    this.meta.indirectLoop = true;
    return true;
  }

  // compute: workgroups past the indirect counts in the dispatch table return (TABLE_IND_WORD)
  addIndirectGuard(out) {
    const entry = this.sec.entries[0].a[1];
    const fi = out.findIndex(ins => ins.op === Op.Function && ins.a[1] === entry);
    if (fi < 0) return;
    let li = fi + 1;
    while (li < out.length && out[li].op !== Op.Label) li++;
    let at = li + 1;
    while (at < out.length && (out[at].op === Op.Variable || out[at].op === Op.Line || out[at].op === Op.NoLine)) at++;
    const first = out[li].a[0];
    // the WorkgroupId input (an existing one, else a new one)
    const v3 = this.lateType(Op.TypeVector, [this.tUint, 3], "uvec3");
    let wid = null;
    for (const ins of this.sec.globals)
      if (ins.op === Op.Variable && ins.a[2] === SC.Input && this.decs(ins.a[1], DEC.BuiltIn).some(d => d[1] === Enums.BuiltIn.WorkgroupId)) wid = ins.a[1];
    let widT = v3;
    if (wid === null) {
      const pt = this.lateType(Op.TypePointer, [SC.Input, v3], "ptrInUvec3");
      wid = this.newId();
      this.newGlobals.push({ op: Op.Variable, a: [pt, wid, SC.Input] });
      this.addDecor(wid, DEC.BuiltIn, Enums.BuiltIn.WorkgroupId);
    } else widT = this.newT(this.pointee(this.origType.get(wid) ?? this.def(wid).a[0]));
    const saved = this.out;
    const g = [];
    this.out = g;
    const tb = this.tBool;
    const word = (w) => this.loadWord("table", { id: null, c: w * 4 });
    const flag = word(TABLE_IND_WORD);
    const isInd = this.newId(); this.emit(Op.INotEqual, tb, isInd, flag, this.cu(0));
    const w = this.newId(); this.emit(Op.Load, widT, w, wid);
    let any = null;
    for (let k = 0; k < 3; k++) {
      let e = this.newId(); this.emit(Op.CompositeExtract, widT === v3 ? this.tUint : this.def(widT).a[1], e, w, k);
      if (widT !== v3) { const c = this.newId(); this.emit(Op.Bitcast, this.tUint, c, e); e = c; }
      const ge = this.newId(); this.emit(Op.UGreaterThanEqual, tb, ge, e, word(TABLE_IND_WORD + 1 + k));
      if (any === null) any = ge; else { const o = this.newId(); this.emit(Op.LogicalOr, tb, o, any, ge); any = o; }
    }
    const q = this.newId(); this.emit(Op.LogicalAnd, tb, q, isInd, any);
    // with barriers: through a workgroup variable (translate.js: workgroupUniformLoad), as WGSL takes the workgroup id
    // naga copies into a private variable for non-uniform
    let q2 = q;
    if (out.some(ins => ins.op === Op.ControlBarrier)) {
      const ptrWG = this.lateType(Op.TypePointer, [SC.Workgroup, this.tUint], "ptrWGuint");
      const wv = this.newId();
      this.newGlobals.push({ op: Op.Variable, a: [ptrWG, wv, SC.Workgroup] });
      this.sec.debug.push({ op: Op.Name, a: [wv, ...encodeString("sg_wul_9000")] });
      const sel = this.newId(); this.emit(Op.Select, this.tUint, sel, q, this.cu(1), this.cu(0));
      this.emit(Op.Store, wv, sel);
      const ld = this.newId(); this.emit(Op.Load, this.tUint, ld, wv);
      q2 = this.newId(); this.emit(Op.INotEqual, tb, q2, ld, this.cu(0));
    }
    const lr = this.newId(), m = this.newId();
    this.emit(Op.SelectionMerge, m, 0);
    this.emit(Op.BranchConditional, q2, lr, m);
    this.emit(Op.Label, lr);
    this.emit(Op.Return);
    this.emit(Op.Label, m);
    this.out = saved;
    out.splice(at, 0, ...g);
    // the first block now ends in m: phis naming it as a parent
    this.labelRename.set(first, m);
    this.meta.indirect = true;
  }

  isPtrSSA(id) { const t = this.origType.get(id); return t !== undefined && this.isLoweredPtrType(t) && !this.varInfo.has(id); }
  chainsToLowered(id) {
    const d = this.def(id);
    if (!d || !ACCESS_CHAINS.has(d.op)) return false;
    const b = d.a[2];
    return this.varInfo.has(b) || this.isPtrSSA(b) || this.chainsToLowered(b);
  }

  notePtrResult(ins) {
    const f = idInfo(ins);
    if (f.result < 0 || f.type < 0) return;
    const t = ins.a[f.type];
    const sc = this.ptrSC(t);
    if (!LOWERED_SC.has(sc)) return;
    let space = sc === SC.PushConstant ? "table" : "heap";
    if (this.atomicMode === "slots" || this.atomicMode === "arena") {
      // a buffer pointer that isn't an access chain: its space must follow from its type or its operands
      if (sc === SC.StorageBuffer || sc === SC.Uniform) modeFail(`buffer pointer from ${opName(ins.op)}`);
      if (sc === SC.PhysicalStorageBuffer) {
        space = this.addrSpace(t);
        if (ins.op === Op.Phi || ins.op === Op.Select) {
          const ops = ins.op === Op.Phi ? ins.a.filter((x, i) => i >= 2 && i % 2 === 0) : ins.a.slice(3);
          const known = new Set(ops.filter(x => this.ptrInfo.has(x)).map(x => this.ptrInfo.get(x).space));
          if (known.size > 1) modeFail("pointer phi/select over arena and heap memory");
          if (known.size === 1) space = [...known][0];
          else if (this.def(this.pointee(t)).op !== Op.TypeStruct) modeFail("pointer phi/select of unknown memory");
        }
      }
    }
    this.ptrInfo.set(ins.a[f.result], { space, pointee: this.pointee(t), mat: null });
  }

  lowerInst(ins) {
    const a = ins.a;
    const op = ins.op;
    if (ACCESS_CHAINS.has(op) && this.isLowered(a[2])) {
      const base = this.baseOf(a[2]);
      const isPtr = op === Op.PtrAccessChain || op === Op.InBoundsPtrAccessChain;
      const r = this.chain(base, a.slice(isPtr ? 4 : 3), isPtr ? { base: a[2], element: a[3] } : null, a[0]);
      // materialise the address under the result id
      const id = a[1];
      if (r.addr.id === null) this.emit(Op.CopyObject, this.tUint, id, this.cu(r.addr.c));
      else if (r.addr.c) this.emit(Op.IAdd, this.tUint, id, r.addr.id, this.cu(r.addr.c));
      else this.emit(Op.CopyObject, this.tUint, id, r.addr.id);
      this.ptrInfo.set(id, { space: r.space, pointee: r.pointee, mat: r.mat });
      return;
    }
    if (ACCESS_CHAINS.has(op) && this.imgVars.has(a[2])) {
      if (op !== Op.AccessChain && op !== Op.InBoundsAccessChain) fail("pointer access chain into descriptors");
      if (a.length !== 4) fail("multi-level descriptor access chain");
      this.imgChains = this.imgChains || new Map();
      this.imgChains.set(a[1], { v: this.imgVars.get(a[2]), index: a[3] });
      return;
    }
    // a subgroup operation whose value is an OpPhi result: naga's SPIR-V reader panics ("unreachable"; seen with
    // spirv-opt's output of GPU# trace components: subgroupAny(a value merged after a loop)). Through a copy it is fine.
    if (op >= Op.GroupNonUniformElect && op <= Op.GroupNonUniformQuadSwap) {
      for (let i = 2; i < a.length; i++) {
        const d = this.def(a[i]);
        if (!d || d.op !== Op.Phi) continue;
        const c = this.newId();
        this.emit(Op.CopyObject, this.newT(d.a[0]), c, a[i]);
        a[i] = c;
      }
    }
    switch (op) {
      case Op.Load: {
        const [t, r, p] = a;
        if (this.helperVars && this.helperVars.has(p)) { this.emit(Op.CopyObject, t, r, this.cFalse); return; }
        if (this.isLowered(p)) {
          const b = this.baseOf(p);
          const v = this.loadValue(b.space, b.addr, t, b.mat);
          this.emit(Op.CopyObject, this.newT(t), r, v);
          if (this.ptrSC(t) === SC.PhysicalStorageBuffer) this.ptrInfo.set(r, { space: this.addrSpace(t), pointee: this.pointee(t), mat: null });
          return;
        }
        if (this.imgVars.has(p) || (this.imgChains && this.imgChains.has(p))) { this.loadImage(t, r, p); return; }
        this.out.push(ins);
        this.notePtrResult(ins);
        return;
      }
      case Op.Store: {
        const [p, v] = a;
        if (this.isLowered(p)) {
          const b = this.baseOf(p);
          this.storeValue(b.space, b.addr, b.pointee, v, b.mat);
          return;
        }
        this.out.push(ins);
        return;
      }
      case Op.CopyMemory: {
        const [dst, src] = a;
        if (this.isLowered(dst) || this.isLowered(src)) {
          let t, v;
          if (this.isLowered(src)) { const b = this.baseOf(src); t = b.pointee; v = this.loadValue(b.space, b.addr, t, b.mat); }
          else { t = this.pointee(this.origType.get(src)); v = this.newId(); this.emit(Op.Load, this.newT(t), v, src); }
          if (this.isLowered(dst)) { const b = this.baseOf(dst); this.storeValue(b.space, b.addr, b.pointee, v, b.mat); }
          else this.emit(Op.Store, dst, v);
          return;
        }
        this.out.push(ins);
        return;
      }
      case Op.ArrayLength: {
        const [t, r, sp, m] = a;
        const vi = this.varInfo.get(sp);
        if (!vi) fail("ArrayLength of a pointer");
        const size = this.loadWord("table", { id: null, c: (slotWord(vi.slot) + 1) * 4 });
        const st = vi.pointee;
        const off = this.memberDec(st, m, DEC.Offset)[1];
        const stride = this.arrayStride(this.def(st).a[1 + m]);
        const s = this.bin(Op.ISub, size, this.cu(off));
        this.emit(Op.UDiv, this.newT(t), r, s, this.cu(stride));
        return;
      }
      case Op.ConvertUToPtr: {
        const [t, r, v] = a;
        this.emit(Op.CopyObject, this.tUint, r, v);
        this.ptrInfo.set(r, { space: this.addrSpace(t), pointee: this.pointee(t), mat: null });
        return;
      }
      case Op.ConvertPtrToU: {
        const [t, r, p] = a;
        this.emit(Op.CopyObject, this.newT(t), r, p);
        return;
      }
      case Op.Bitcast: {
        const [t, r, v] = a;
        const vt = this.origType.get(v);
        const tPtr = this.isLoweredPtrType(t), vPtr = vt !== undefined && this.isLoweredPtrType(vt);
        const tVec = this.def(t).op === Op.TypeVector, vVec = vt !== undefined && this.def(vt).op === Op.TypeVector;
        const t64 = this.is64Int(t), v64 = vt !== undefined && this.is64Int(vt);
        if ((tPtr || t64) && vVec) {           // uvec2 -> pointer / u64
          this.emit(Op.CompositeExtract, this.newT(t), r, v, 0);
          if (tPtr) this.ptrInfo.set(r, { space: this.addrSpace(t), pointee: this.pointee(t), mat: null });
          return;
        }
        if (tVec && (vPtr || v64)) {           // pointer / u64 -> uvec2
          this.emit(Op.CompositeConstruct, t, r, v, this.cu(0));
          return;
        }
        if (tPtr || vPtr || this.newT(t) === this.newT(vt)) {
          this.emit(Op.CopyObject, this.newT(t), r, v);
          if (tPtr) this.ptrInfo.set(r, { space: this.addrSpace(t), pointee: this.pointee(t), mat: null });
          return;
        }
        this.out.push(ins);
        return;
      }
      case Op.UConvert: case Op.SConvert: {
        const [t, r, v] = a;
        const vt = this.origType.get(v);
        const nt = this.newT(t), nv = this.newT(vt);
        if (this.width(nt) === this.width(nv)) {
          if (nt === nv) this.emit(Op.CopyObject, nt, r, v);
          else this.emit(Op.Bitcast, nt, r, v);
          return;
        }
        this.out.push(ins);
        return;
      }
      case Op.PtrEqual: case Op.PtrNotEqual: {
        const [t, r, x, y] = a;
        if (this.isLowered(x)) { this.emit(op === Op.PtrEqual ? Op.IEqual : Op.INotEqual, t, r, x, y); return; }
        this.out.push(ins);
        return;
      }
      case Op.IAddCarry: case Op.ISubBorrow: {
        // naga has neither: the sum (or difference) and whether it wrapped
        const [t, r, x, y] = a;
        const u = this.tUint;
        if (this.newT(this.origType.get(x)) !== u) fail("IAddCarry / ISubBorrow on vectors");
        const add = op === Op.IAddCarry;
        const value = this.newId(), wrapped = this.newId(), carry = this.newId();
        this.emit(add ? Op.IAdd : Op.ISub, u, value, x, y);
        this.emit(Op.ULessThan, this.tBool, wrapped, add ? value : x, add ? x : y);
        this.emit(Op.Select, u, carry, wrapped, this.cu(1), this.cu(0));
        this.emit(Op.CompositeConstruct, this.newT(t), r, value, carry);
        return;
      }
      case Op.UMulExtended: {
        // naga has no 32 x 32 -> 64 multiply: the four 16-bit partial products, carried by hand
        const [t, r, x, y] = a;
        const u = this.tUint;
        if (this.newT(this.origType.get(x)) !== u) fail("UMulExtended on vectors");
        const bin = (o, p, q) => { const id = this.newId(); this.emit(o, u, id, p, q); return id; };
        const low = v => bin(Op.BitwiseAnd, v, this.cu(0xffff)), high = v => bin(Op.ShiftRightLogical, v, this.cu(16));
        const xl = low(x), xh = high(x), yl = low(y), yh = high(y);
        const ll = bin(Op.IMul, xl, yl), hl = bin(Op.IMul, xh, yl), lh = bin(Op.IMul, xl, yh), hh = bin(Op.IMul, xh, yh);
        const mid = bin(Op.IAdd, bin(Op.IAdd, high(ll), low(hl)), low(lh));
        const lo = bin(Op.BitwiseOr, low(ll), bin(Op.ShiftLeftLogical, mid, this.cu(16)));
        const hi = bin(Op.IAdd, bin(Op.IAdd, hh, high(hl)), bin(Op.IAdd, high(lh), high(mid)));
        this.emit(Op.CompositeConstruct, this.newT(t), r, lo, hi);
        return;
      }
      case Op.SMod: {
        // GLSL's % on signed ints. naga writes OpSMod as float arithmetic (x - y * floor(x / y)): past 2^24 a float
        // doesn't hold the operands, so exact multiples came out with a remainder (and it rejects the vector form).
        // In integers instead, from the truncated remainder (WGSL's own %): the result takes the divisor's sign.
        const [t, r, x, y] = a;
        const td = this.def(t);
        const scalar = td && td.op === Op.TypeVector ? this.def(td.a[1]) : td;
        if (!scalar || scalar.op !== Op.TypeInt || scalar.a[1] !== 32) break;
        const nt = this.newT(t);
        // rem + (y & mask), mask = all ones when rem != 0 and its sign differs from y's:
        // ((rem ^ y) & (rem | -rem)) >> 31 (arithmetic). No booleans: it is the same code for vectors.
        let by = this.cu(31);
        if (td.op === Op.TypeVector) {
          const n = td.a[2], key = "cu31x" + n;
          if (!this.cache.has(key)) {
            const id = this.newId();
            this.newGlobals.push({ op: Op.ConstantComposite, a: [this.lateType(Op.TypeVector, [this.tUint, n], "uvec" + n), id, ...new Array(n).fill(by)] });
            this.cache.set(key, id);
          }
          by = this.cache.get(key);
        }
        const rem = this.newId(), xr = this.newId(), ng = this.newId(), nz = this.newId(), both = this.newId(), mask = this.newId(), add = this.newId();
        this.emit(Op.SRem, nt, rem, x, y);
        this.emit(Op.BitwiseXor, nt, xr, rem, y);
        this.emit(Op.SNegate, nt, ng, rem);
        this.emit(Op.BitwiseOr, nt, nz, rem, ng);
        this.emit(Op.BitwiseAnd, nt, both, xr, nz);
        this.emit(Op.ShiftRightArithmetic, nt, mask, both, by);
        this.emit(Op.BitwiseAnd, nt, add, y, mask);
        this.emit(Op.IAdd, nt, r, rem, add);
        return;
      }
      case Op.CopyLogical: {
        const [t, r, v] = a;
        const res = this.copyLogical(t, this.origType.get(v), v);
        this.emit(Op.CopyObject, this.newT(t), r, res);
        return;
      }
      case Op.DemoteToHelperInvocation: {
        const k = this.newId(), m = this.newId();
        this.emit(Op.SelectionMerge, m, 0);
        this.emit(Op.BranchConditional, this.cTrue, k, m);
        this.emit(Op.Label, k);
        this.emit(Op.Kill);
        this.emit(Op.Label, m);
        this.labelRename.set(this.curLabel, m);
        this.curLabel = m;
        return;
      }
      case Op.TerminateInvocation: this.emit(Op.Kill); return;
      case Op.GroupNonUniformBallotBitCount: {
        const [t, r, scope, groupOp, ballot] = a;
        if (groupOp !== 0) fail("BallotBitCount scan");
        const v4 = this.lateType(Op.TypeVector, [this.tUint, 4], "uvec4");
        const bc = this.newId();
        this.emit(Op.BitCount, v4, bc, ballot);
        const x = [0, 1, 2, 3].map(i => { const e = this.newId(); this.emit(Op.CompositeExtract, this.tUint, e, bc, i); return e; });
        const s = this.add(this.add(x[0], x[1]), this.add(x[2], x[3]));
        this.emit(Op.CopyObject, this.newT(t), r, s);
        return;
      }
      case Op.Variable: {
        this.out.push(ins);
        return;
      }
      case Op.IsNan: case Op.IsInf: {
        // WGSL has neither: test the bits (|x| > inf is NaN, == inf is inf)
        const [t, r, x] = a;
        const xt = this.origType.get(x);
        const xd = this.def(xt);
        const n = xd.op === Op.TypeVector ? xd.a[2] : 0;
        const ut = n ? this.lateType(Op.TypeVector, [this.tUint, n], `uvec${n}`) : this.tUint;
        const splat = (v) => {
          if (!n) return this.cu(v);
          const key = `cvec${n}_${v}`;
          if (this.cache.has(key)) return this.cache.get(key);
          const id = this.newId();
          this.newGlobals.push({ op: Op.ConstantComposite, a: [ut, id, ...new Array(n).fill(this.cu(v))] });
          this.cache.set(key, id);
          return id;
        };
        const bits = this.newId(); this.emit(Op.Bitcast, ut, bits, x);
        const abs = this.newId(); this.emit(Op.BitwiseAnd, ut, abs, bits, splat(0x7fffffff));
        this.emit(op === Op.IsNan ? Op.UGreaterThan : Op.IEqual, t, r, abs, splat(0x7f800000));
        return;
      }
      case Op.ShiftLeftLogical: case Op.ShiftRightLogical: case Op.ShiftRightArithmetic: {
        // demoted 64-bit shifts: amounts >= 32 give 0 (the high word is always 0); keep WGSL's amount < 32
        const [t, r, x, s] = a;
        if (!this.is64Int(t)) break;
        const st = this.origType.get(s);
        let su = s;
        if (st !== undefined && this.newT(st) !== this.tUint) { su = this.newId(); this.emit(Op.Bitcast, this.tUint, su, s); }
        const m = this.bin(Op.BitwiseAnd, su, this.cu(31));
        const v = this.newId(); this.emit(op, this.newT(t), v, x, m);
        const ge = this.newId(); this.emit(Op.UGreaterThanEqual, this.tBool, ge, su, this.cu(32));
        let zero = this.cu(0);
        if (this.newT(t) !== this.tUint) { zero = this.newId(); this.emit(Op.Bitcast, this.newT(t), zero, this.cu(0)); }
        this.emit(Op.Select, this.newT(t), r, ge, zero, v);
        return;
      }
      case Op.Select: {
        // SPIR-V 1.4+ selects between vectors on one scalar bool (glslang's `c ? v3a : v3b`); naga (WGSL select) wants a
        // bool vector of the same size: the condition is splatted (the acoustics kernels' acBlas, 29 Nov 2026)
        // A struct (`c ? nodeA : nodeB`, AcNode in acBlas) has no WGSL select at all: member by member.
        const [t, r, c, x, y] = a;
        const ct = this.origType.get(c), cd = ct !== undefined ? this.def(ct) : null;
        if (!cd || cd.op !== Op.TypeBool) break;   /* a bool vector condition: as it is */
        const sel = (type, res, va, vb) => {
          const d = this.def(type);
          if (d && d.op === Op.TypeVector) {
            const n = d.a[2];
            const bv = this.lateType(Op.TypeVector, [this.tBool, n], "bvec" + n);
            const s = this.newId();
            this.emit(Op.CompositeConstruct, bv, s, ...new Array(n).fill(c));
            this.emit(Op.Select, type, res, s, va, vb);
          } else if (d && d.op === Op.TypeStruct) {
            const parts = d.a.slice(1).map((mt, i) => {
              const ea = this.newId(), eb = this.newId(), er = this.newId();
              this.emit(Op.CompositeExtract, mt, ea, va, i);
              this.emit(Op.CompositeExtract, mt, eb, vb, i);
              sel(mt, er, ea, eb);
              return er;
            });
            this.emit(Op.CompositeConstruct, type, res, ...parts);
          } else if (d && d.op === Op.TypeArray && this.def(d.a[2]) && this.def(d.a[2]).op === Op.Constant && this.def(d.a[2]).a[2] <= 64) {
            /* a fixed array (SgText's words): element by element */
            const n = this.def(d.a[2]).a[2], et = d.a[1];
            const parts = [];
            for (let i = 0; i < n; i++) {
              const ea = this.newId(), eb = this.newId(), er = this.newId();
              this.emit(Op.CompositeExtract, et, ea, va, i);
              this.emit(Op.CompositeExtract, et, eb, vb, i);
              sel(et, er, ea, eb);
              parts.push(er);
            }
            this.emit(Op.CompositeConstruct, type, res, ...parts);
          } else this.emit(Op.Select, type, res, c, va, vb);   /* a scalar (or something naga takes as it is) */
        };
        const nt = this.newT(t), nd = this.def(nt);
        if (!nd || (nd.op !== Op.TypeVector && nd.op !== Op.TypeStruct && nd.op !== Op.TypeArray)) break;
        sel(nt, r, x, y);
        return;
      }
      case Op.GroupNonUniformElect: {
        // elect() == (broadcastFirst(lane) == lane)
        const [t, r, scope] = a;
        const lane = this.subgroupLane();
        const l = this.newId(); this.emit(Op.Load, this.tUint, l, lane);
        const f = this.newId(); this.emit(Op.GroupNonUniformBroadcastFirst, this.tUint, f, scope, l);
        this.emit(Op.IEqual, t, r, f, l);
        return;
      }
    }
    if (ATOMIC_OPS.has(op)) {
      const isStore = op === Op.AtomicStore;
      const p = isStore ? a[0] : a[2];
      if (this.isLowered(p)) {
        const b = this.baseOf(p);
        if (b.space === "table") fail("atomic on push constants");
        if (!this.atomicSpace(b.space) && !(this.options && this.options.fakeAtomics)) fail(`atomic on plain memory (${b.space})`);
        this.meta.heap.written = true;
        if (this.options && this.options.fakeAtomics) {
          // experiment only: non-atomic read-modify-write (wrong under contention)
          const tu = this.tUint;
          if (isStore) { let v = a[3]; if (this.newT(this.origType.get(v)) !== tu) { const c = this.newId(); this.emit(Op.Bitcast, tu, c, v); v = c; } this.storeWord(b.space, b.addr, v); return; }
          const old = this.loadWord(b.space, b.addr);
          const val = a[op === Op.AtomicCompareExchange ? 6 : 5];
          let v = val;
          if (v !== undefined && this.newT(this.origType.get(v)) !== tu) { const c = this.newId(); this.emit(Op.Bitcast, tu, c, v); v = c; }
          const bop = { [Op.AtomicIAdd]: Op.IAdd, [Op.AtomicISub]: Op.ISub, [Op.AtomicOr]: Op.BitwiseOr, [Op.AtomicAnd]: Op.BitwiseAnd, [Op.AtomicXor]: Op.BitwiseXor }[op];
          if (op === Op.AtomicIIncrement || op === Op.AtomicIDecrement) { const n = this.bin(op === Op.AtomicIIncrement ? Op.IAdd : Op.ISub, old, this.cu(1)); this.storeWord(b.space, b.addr, n); }
          else if (bop) this.storeWord(b.space, b.addr, this.bin(bop, old, v));
          else if (op !== Op.AtomicLoad && v !== undefined) this.storeWord(b.space, b.addr, v);
          if (this.newT(a[0]) !== tu) this.emit(Op.Bitcast, this.newT(a[0]), a[1], old); else this.emit(Op.CopyObject, tu, a[1], old);
          return;
        }
        const wp = this.wordPtr(b.space, b.addr);
        const tu = this.tUint;
        if (isStore) {
          let v = a[3];
          if (this.newT(this.origType.get(v)) !== tu) { const c = this.newId(); this.emit(Op.Bitcast, tu, c, v); v = c; }
          this.emit(Op.AtomicStore, wp, a[1], a[2], v);
          return;
        }
        const t = a[0], r = a[1];
        const signed = this.newT(t) !== tu;
        if (signed && (op === Op.AtomicSMin || op === Op.AtomicSMax)) fail("signed atomic min/max on buffers");
        const rest = a.slice(3).map((x, i) => {
          // value operands (after scope/semantics ids) are converted to uint
          const ot = this.origType.get(x);
          const isSem = (op === Op.AtomicCompareExchange ? i <= 2 : i <= 1);
          if (isSem || ot === undefined || this.newT(ot) === tu) return x;
          const c = this.newId(); this.emit(Op.Bitcast, tu, c, x); return c;
        });
        const sop = op === Op.AtomicSMin ? Op.AtomicUMin : op === Op.AtomicSMax ? Op.AtomicUMax : op;
        if (signed) {
          const u = this.newId();
          this.emit(sop, tu, u, wp, ...rest);
          this.emit(Op.Bitcast, this.newT(t), r, u);
        } else this.emit(sop, tu, r, wp, ...rest);
        return;
      }
    }
    if (op === Op.ExtInst && /^NonSemantic\./.test(this.extSets.get(a[2]) || "")) return;
    if (this.dyn && this.dyn.size) {
      const f = idInfo(ins);
      const pos = f.refs.find(i => this.dyn.has(a[i]));
      if (pos !== undefined) {
        if (op === Op.Image) {
          // the image of a dynamic sampled image: still dynamic, expanded where it's used
          const d = this.dyn.get(a[pos]);
          this.dyn.set(a[1], { v: d.v, index: d.index, type: a[0], mode: "extract" });
          return;
        }
        if (op === Op.LoopMerge) fail("a dynamically indexed texture in a loop header");
        this.expandDynamic(ins, pos);
        return;
      }
    }
    this.out.push(ins);
    this.notePtrResult(ins);
  }

  subgroupLane() {
    if (this.cache.has("lane")) return this.cache.get("lane");
    // an existing SubgroupLocalInvocationId input, else a new one
    for (const ins of this.sec.globals) {
      if (ins.op === Op.Variable && ins.a[2] === SC.Input && this.decs(ins.a[1], DEC.BuiltIn).some(d => d[1] === Enums.BuiltIn.SubgroupLocalInvocationId)) {
        this.cache.set("lane", ins.a[1]);
        return ins.a[1];
      }
    }
    const pt = this.lateType(Op.TypePointer, [SC.Input, this.tUint], "ptrInUint");
    const v = this.newId();
    this.newGlobals.push({ op: Op.Variable, a: [pt, v, SC.Input] });
    this.addDecor(v, DEC.BuiltIn, Enums.BuiltIn.SubgroupLocalInvocationId);
    this.cache.set("lane", v);
    return v;
  }

  width(t) { const d = this.def(t); return d && (d.op === Op.TypeInt || d.op === Op.TypeFloat) ? d.a[1] : d && d.op === Op.TypeVector ? this.width(d.a[1]) * 100 + d.a[2] : -1; }

  copyLogical(t, vt, v) {
    const d = this.def(t);
    if (d.op === Op.TypeStruct) {
      const ms = [];
      for (let m = 1; m < d.a.length; m++) ms.push(this.copyLogical(d.a[m], this.def(vt).a[m], this.extract(this.def(vt).a[m], v, m - 1)));
      const r = this.newId(); this.emit(Op.CompositeConstruct, this.newT(t), r, ...ms); return r;
    }
    if (d.op === Op.TypeArray) {
      const n = this.constOf(d.a[2]);
      const es = [];
      for (let i = 0; i < n; i++) es.push(this.copyLogical(d.a[1], this.def(vt).a[1], this.extract(this.def(vt).a[1], v, i)));
      const r = this.newId(); this.emit(Op.CompositeConstruct, this.newT(t), r, ...es); return r;
    }
    return v;
  }

  loadImage(t, r, p) {
    let v, el;
    if (this.imgVars.has(p)) { v = this.imgVars.get(p); el = v.elems[0]; }
    else {
      const c = this.imgChains.get(p);
      v = c.v;
      const idx = this.constOf(c.index);
      if (idx === undefined) {
        // a dynamic index: the instructions that use this value become a switch over the elements (expandDynamic)
        (this.dyn ||= new Map()).set(r, { v, index: c.index, type: t, mode: v.kind });
        return;
      }
      el = v.elems[idx] || v.elems[0];
    }
    if (v.kind === "combined") {
      const i = this.newId(), s = this.newId();
      this.emit(Op.Load, el.imgType, i, el.img);
      this.emit(Op.Load, el.smpType, s, el.smp);
      this.emit(Op.SampledImage, t, r, i, s);
    } else if (v.kind === "image") this.emit(Op.Load, t, r, el.img);
    else this.emit(Op.Load, t, r, el.smp);
  }

  // ins uses a dynamically indexed image (this.dyn): emit it once per array element inside a switch
  expandDynamic(ins, pos) {
    const d = this.dyn.get(ins.a[pos]);
    const f = idInfo(ins);
    const hasResult = f.result >= 0 && f.type >= 0;
    const merge = this.newId();
    const cases = d.v.elems.map(() => this.newId());
    // selector: the index as a 32-bit integer (cases 1..n-1; default and 0: element 0)
    const lits = [];
    for (let i = 1; i < cases.length; i++) lits.push(i, cases[i]);
    this.emit(Op.SelectionMerge, merge, 0);
    this.emit(Op.Switch, d.index, cases[0], ...lits);
    const results = [];
    d.v.elems.forEach((el, i) => {
      this.emit(Op.Label, cases[i]);
      let val;
      if (d.mode === "combined") {
        const im = this.newId(), sm = this.newId();
        val = this.newId();
        this.emit(Op.Load, el.imgType, im, el.img);
        this.emit(Op.Load, el.smpType, sm, el.smp);
        this.emit(Op.SampledImage, d.type, val, im, sm);
      } else if (d.mode === "image") {
        val = this.newId();
        this.emit(Op.Load, d.type, val, el.img);
      } else if (d.mode === "extract") {
        // OpImage of a dynamic sampled image: the element's image
        val = this.newId();
        this.emit(Op.Load, d.type, val, el.img);
      } else {
        val = this.newId();
        this.emit(Op.Load, d.type, val, el.smp);
      }
      const a = ins.a.slice();
      a[pos] = val;
      if (hasResult) { const r = this.newId(); a[f.result] = r; results.push(r, cases[i]); }
      this.out.push({ op: ins.op, a });
      this.emit(Op.Branch, merge);
    });
    this.emit(Op.Label, merge);
    if (hasResult) this.emit(Op.Phi, ins.a[f.type], ins.a[f.result], ...results);
    this.labelRename.set(this.curLabel, merge);
    this.curLabel = merge;
  }

  // ------------------------------------------------------------------ reassembly
  finish() {
    const s = this.sec;
    // head: drop capabilities/extensions, logical addressing
    s.head = s.head.filter(ins => {
      if (ins.op === Op.Capability) return !DROP_CAPS.has(ins.a[0]);
      if (ins.op === Op.Extension) return !DROP_EXTS.test(readString(ins.a, 0));
      if (ins.op === Op.ExtInstImport) return !/^NonSemantic\./.test(readString(ins.a, 1));
      return true;
    });
    for (const ins of s.head) if (ins.op === Op.MemoryModel) ins.a[0] = 0;
    for (const cap of this.needCaps || [])
      if (!s.head.some(i => i.op === Op.Capability && i.a[0] === cap)) s.head.unshift({ op: Op.Capability, a: [cap] });
    if (this.extraFuncs) s.funcs.push(...this.extraFuncs);
    // globals: drop deleted, append new
    s.globals = s.globals.filter(ins => {
      if (ins._drop) return false;
      if (ins.op === Op.ExtInst && /^NonSemantic\./.test(this.extSets.get(ins.a[2]) || "")) return false;
      const r = idInfo(ins).result;
      return r < 0 || !this.deleted.has(ins.a[r]);
    });
    s.globals.push(...this.newGlobals);
    this.newGlobals = [];
    // NaN/Inf float constants WGSL can't spell: drop the unused ones (lowered stores use their bits), turn used ones
    // into a private variable each function loads (a run-time value: naga's constant folding can't reach it)
    this.fixNonFiniteConstants();
    // annotations: drop for deleted ids, NonUniform, Block/BufferBlock on structs no longer interfaces, pointer decorations
    const dropDec = new Set([DEC.NonUniform, DEC.RestrictPointer, DEC.AliasedPointer]);
    s.annot = s.annot.filter(ins => {
      const target = ins.a[0];
      if (this.deleted.has(target)) return false;
      if (ins.op === Op.Decorate && dropDec.has(ins.a[1])) return false;
      if (ins.op === Op.Decorate && (ins.a[1] === DEC.Block || ins.a[1] === DEC.BufferBlock)) return false;
      if (this.dropDecor && this.dropDecor.has(target) && ins.op === Op.Decorate && ins.a[1] === DEC.BuiltIn) return false;
      return true;
    });
    s.annot.push(...(this.newAnnot || []));
    // debug names for deleted ids
    s.debug = s.debug.filter(ins => !((ins.op === Op.Name || ins.op === Op.MemberName) && this.deleted.has(ins.a[0])));
    // entry point interfaces: every module-scope variable but the deleted ones (SPIR-V 1.4+ rule; harmless before)
    const vars = s.globals.filter(i => i.op === Op.Variable && i.a[2] !== SC.Function).map(i => i.a[1]);
    for (const ep of s.entries) {
      const nameWords = (() => { let k = 2; while (k < ep.a.length) { const w = ep.a[k++]; if (!(w & 0xff) || !(w & 0xff00) || !(w & 0xff0000) || !(w & 0xff000000)) break; } return k; })();
      const iface = ep.a.slice(nameWords).filter(id => !this.deleted.has(id));
      for (const v of vars) if (!iface.includes(v)) iface.push(v);
      ep.a = [...ep.a.slice(0, nameWords), ...iface];
    }
    // the heap is read-only unless something writes it (vertex shaders can't have writable storage)
    if (this.model === 0 && this.meta.heap.written) fail("a vertex shader writes buffers (WebGPU has no writable storage in vertex shaders)");
    if (this.cache.has("heapVar") && !this.meta.heap.written) this.addDecorNow(this.cache.get("heapVar"), DEC.NonWritable);
    // dedup structurally identical non-aggregate types (remapping made some identical)
    this.dedupTypes();
    // apply remap everywhere
    const all = [...s.head, ...s.entries, ...s.modes, ...s.debug, ...s.annot, ...s.globals, ...s.funcs];
    const rm = (id) => { let x = id; for (let k = 0; k < 8 && this.remap.has(x); k++) x = this.remap.get(x); return x; };
    for (const ins of all) {
      ins._ids = undefined;
      const f = idInfo(ins);
      if (f.type >= 0) ins.a[f.type] = rm(ins.a[f.type]);
      for (const i of f.refs) ins.a[i] = rm(ins.a[i]);
    }
    // SPIR-V version: naga reads up to 1.5 safely
    if (this.mod.header[1] > 0x10500) this.mod.header[1] = 0x10500;
    this.mod.insts = all;
    // meta: images get their WGSL kinds after naga; keep var ids out of the result
    this.meta.images = this.meta.images.map(({ varId, ...m }) => m);
  }

  fixNonFiniteConstants() {
    const s = this.sec;
    const bad = new Set();
    for (const ins of s.globals) {
      if (ins.op !== Op.Constant) continue;
      const t = this.def(ins.a[0]);
      if (!t || t.op !== Op.TypeFloat || t.a[1] !== 32) continue;
      if (((ins.a[2] >>> 23) & 0xff) === 0xff) bad.add(ins.a[1]);
    }
    if (!bad.size) return;
    const used = new Set();
    for (const ins of [...s.globals, ...s.funcs, ...s.annot, ...s.entries, ...s.modes]) {
      ins._ids = undefined;
      for (const i of idInfo(ins).refs) if (bad.has(ins.a[i])) used.add(ins.a[i]);
    }
    s.globals = s.globals.filter(ins => !(ins.op === Op.Constant && bad.has(ins.a[1]) && !used.has(ins.a[1])));
    s.debug = s.debug.filter(ins => !(ins.op === Op.Name && bad.has(ins.a[0]) && !used.has(ins.a[0])));
    if (!used.size) return;
    // used: each becomes `bits` (a uint constant) bitcast at the top of every function that refers to it
    const funcs = [];
    let cur = null;
    for (const ins of s.funcs) {
      if (ins.op === Op.Function) { cur = { insts: [] }; funcs.push(cur); }
      cur.insts.push(ins);
    }
    const out = [];
    for (const f of funcs) {
      const refs = new Set();
      for (const ins of f.insts) { ins._ids = undefined; for (const i of idInfo(ins).refs) if (used.has(ins.a[i])) refs.add(ins.a[i]); }
      if (!refs.size) { out.push(...f.insts); continue; }
      const repl = new Map();
      // after the first label and the OpVariables that must lead the first block
      let k = f.insts.findIndex(x => x.op === Op.Label) + 1;
      while (k < f.insts.length && f.insts[k].op === Op.Variable) k++;
      const head = f.insts.slice(0, k), body = f.insts.slice(k);
      const inserted = [];
      for (const c of refs) {
        const cd = this.def(c);
        // a uint constant the optimiser can't see through: a private variable holding the bits
        const pv = this.privateBitsVar(cd.a[2]);
        const ld = this.newId(), bc = this.newId();
        inserted.push({ op: Op.Load, a: [this.tUint, ld, pv] }, { op: Op.Bitcast, a: [cd.a[0], bc, ld] });
        repl.set(c, bc);
      }
      for (const ins of body) { ins._ids = undefined; const inf = idInfo(ins); for (const i of inf.refs) if (repl.has(ins.a[i])) ins.a[i] = repl.get(ins.a[i]); }
      out.push(...head, ...inserted, ...body);
    }
    s.funcs = out;
    s.globals = s.globals.filter(ins => !(ins.op === Op.Constant && used.has(ins.a[1])));
    s.globals.push(...this.lateNonFinite || []);
  }

  privateBitsVar(bits) {
    const key = "nf" + bits;
    if (this.cache.has(key)) return this.cache.get(key);
    const pt = this.lateType(Op.TypePointer, [SC.Private, this.tUint], "ptrPrivUint");
    const v = this.newId();
    // a Private variable with a constant initializer is still a variable to naga (loads aren't folded)
    // (cu() first: it may add the constant to newGlobals, which the splice below moves; found by ragdoll2 on RagdollTick)
    const init = this.cu(bits);
    (this.lateNonFinite ||= []).push(...this.newGlobals.splice(0), { op: Op.Variable, a: [pt, v, SC.Private, init] });
    this.cache.set(key, v);
    return v;
  }

  addDecorNow(id, ...args) { this.sec.annot.push({ op: Op.Decorate, a: [id, ...args] }); }

  dedupTypes() {
    const rm = (id) => { let x = id; for (let k = 0; k < 8 && this.remap.has(x); k++) x = this.remap.get(x); return x; };
    for (let pass = 0; pass < 4; pass++) {
      const seen = new Map();
      let changed = false;
      const keep = [];
      for (const ins of this.sec.globals) {
        if (DEDUP_TYPES.has(ins.op)) {
          ins._ids = undefined;
          const key = ins.op + ":" + ins.a.slice(1).map(rm).join(",");
          const id = ins.a[0];
          if (seen.has(key) && !this.dec.has(id)) { this.remap.set(id, seen.get(key)); changed = true; continue; }
          if (!seen.has(key)) seen.set(key, id);
        }
        keep.push(ins);
      }
      this.sec.globals = keep;
      if (!changed) break;
    }
  }
}

export { LowerError };
