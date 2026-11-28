#!/usr/bin/env node
// Joins driver shader statistics (SGPU_SHADER_STATS) with per-pass GPU timings (SGPU_GPU_PROFILE) and the device's
// limits: theoretical occupancy per program from its register count, then ranks programs by time x badness.
//
//   node tests/shaderstats/report.mjs --stats stats.jsonl [--profile player.log] [--window last|all|N]
//                                            [--markdown out.md] [--json out.json] [--top N] [--all]
//
// Occupancy model (NVIDIA Ampere GA10x, sm_86 — RTX A4500: 56 SMs, 48 warps/SM): 4 SM sub-partitions, each with a
// 16384 x 32-bit register file and 12 warp slots; a warp allocates ceil(regs/8)*8*32 registers. Warps per SM from
// registers = 4 * min(12, floor(16384 / (ceil(r/8)*8*32))). Compute also caps by blocks (16/SM, whole workgroups) and
// shared memory (100 KB/SM). Fragment work can be further limited by things the driver does not report (attribute
// storage, ROP), so this is an upper bound. "Binary Size" / 16 = SASS instructions (fixed 128-bit encoding).
//
// Profile scopes map to pipelines: kernel:C.M / event:C.E -> compute "C.M"; mesh:C -> C.Draw* mesh-forward;
// shadow:C -> mesh-shadow; depth:C -> mesh-depth; trace:C[i] -> C.OnRenderPixel (all trace variants of C).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const native = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const args = process.argv.slice(2);
const opt = { '--window': 'last', '--top': '40' };
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--all') opt['--all'] = true;
  else opt[args[i]] = args[++i];
}
if (!opt['--stats']) { console.error('usage: report.mjs --stats stats.jsonl [--profile player.log] [--markdown out.md] [--json out.json]'); process.exit(1); }

// ---------------------------------------------------------------- device limits
const ARCH = {
  sm86: { subpartitions: 4, regs_per_sub: 16384, warp_slots_per_sub: 12, reg_unit: 8, max_blocks: 16, smem: 100 * 1024 },
};
const lim = ARCH.sm86;
const maxWarps = lim.subpartitions * lim.warp_slots_per_sub;
function warpsFromRegs(r) {
  if (!r) return maxWarps;
  const perWarp = Math.ceil(r / lim.reg_unit) * lim.reg_unit * 32;
  return lim.subpartitions * Math.min(lim.warp_slots_per_sub, Math.floor(lim.regs_per_sub / perWarp));
}
function computeWarps(r, localSize, smem) {
  const w = Math.max(1, Math.ceil(localSize / 32));
  const perWarp = Math.ceil(Math.max(r, 1) / lim.reg_unit) * lim.reg_unit * 32;
  const byRegs = Math.floor((lim.subpartitions * lim.regs_per_sub) / (w * perWarp));
  const bySmem = smem ? Math.floor(lim.smem / smem) : Infinity;
  const blocks = Math.min(lim.max_blocks, byRegs, bySmem, Math.floor(maxWarps / w));
  return blocks * w;
}

// ---------------------------------------------------------------- engine shader names (unlabeled pipelines)
// sg_hash64 (src/core/files.c), as in tests/pipelinebench/report.mjs
const M = (1n << 64n) - 1n, C1 = 0x87c37b91114253d5n, C2 = 0x4cf5ad432745937fn;
const rotl = (x, r) => ((x << BigInt(r)) | (x >> BigInt(64 - r))) & M;
function hash64(buf, seed = 0n) {
  let h = seed ^ ((BigInt(buf.length) * C1) & M), i = 0;
  for (; i + 8 <= buf.length; i += 8) {
    let k = buf.readBigUInt64LE(i);
    k = (k * C1) & M; k = rotl(k, 31); k = (k * C2) & M;
    h ^= k; h = (rotl(h, 27) * 5n + 0x52dce729n) & M;
  }
  let k = 0n;
  for (let j = 0; i + j < buf.length; j++) k |= BigInt(buf[i + j]) << BigInt(8 * j);
  k = (k * C1) & M; k = rotl(k, 31); k = (k * C2) & M; h ^= k;
  h ^= h >> 33n; h = (h * 0xff51afd7ed558ccdn) & M; h ^= h >> 33n; h = (h * 0xc4ceb9fe1a85ec53n) & M; h ^= h >> 33n;
  return h.toString(16).padStart(16, '0');
}
const engine = new Map();
const headers = [path.join(native, 'src/scene/scene_shaders.gen.h'), path.join(native, 'src/particles/particles_shaders.gen.h'),
  ...(opt['--build'] ? [path.join(opt['--build'], 'gen/sg_engine_shaders.h')] : [])];
for (const h of headers.filter(f => fs.existsSync(f))) {
  const text = fs.readFileSync(h, 'utf8');
  for (const m of text.matchAll(/static const uint32_t (\w+)\[\d*\]\s*=\s*\{([^}]*)\}/g)) {
    const words = m[2].match(/0x[0-9a-fA-F]+/g) ?? [];
    const b = Buffer.alloc(words.length * 4);
    words.forEach((w, i) => b.writeUInt32LE(Number(w), i * 4));
    engine.set(hash64(b), m[1].replace(/^(scene_spv_|sg_spv_|particles_spv_)/, ''));
  }
}

// ---------------------------------------------------------------- stats
const lines = fs.readFileSync(opt['--stats'], 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const device = lines.find(l => l.event === 'device') ?? {};
const pipelines = lines.filter(l => l.event === 'pipeline');
// a pipeline may be created more than once (hot reload, resize): keep the last per label+variant+SPIR-V
const byKey = new Map();
for (const p of pipelines) byKey.set(`${p.label}|${p.variant}|${p.stages.map(s => s.spv).join(',')}`, p);
const programs = [];
for (const p of byKey.values()) {
  if (p.label === 'unlabeled') {
    const n = p.stages.map(s => engine.get(s.spv) ?? null);
    if (n.some(Boolean)) p.label = 'engine:' + n.map(x => x ?? '?').join('+');
  }
  for (const e of p.executables) {
    const st = e.stats;
    const regs = st['Register Count'] ?? 0;
    // NVIDIA reports Local Memory Size with garbage in the high word (0x10_0000_0000 = 0); keep the low 32 bits
    const local = Number(BigInt(st['Local Memory Size'] ?? 0) & 0xffffffffn);
    const smem = st['Shared Memory Size'] ?? 0;
    const stage = e.stages[0];
    const warps = stage === 'comp' ? computeWarps(regs, p.local_size ?? 64, smem) : warpsFromRegs(regs);
    programs.push({
      label: p.label, variant: p.variant, kind: p.kind, stage, exe: e.name, regs,
      instructions: st['Binary Size'] ? Math.round(st['Binary Size'] / 16) : null,
      stack: st['Stack Size'] ?? 0, local, smem, warps, occupancy: warps / maxWarps,
      inputs: st['Input Count'] ?? null, spv: p.stages.find(s => s.stage === stage)?.spv, create_ms: p.create_ms,
      cache_hit: p.cache_hit ?? null, ms: null, scope: null,
    });
  }
}

// ---------------------------------------------------------------- profile
const scopes = new Map();
let frameMs = null;
if (opt['--profile']) {
  const prof = fs.readFileSync(opt['--profile'], 'utf8').split('\n').filter(l => l.includes('SGPU_PROFILE {'))
    .map(l => JSON.parse(l.slice(l.indexOf('{'))));
  const windows = [...new Set(prof.map(r => r.frame_end))].sort((a, b) => a - b);
  let use = windows;
  if (opt['--window'] === 'last') use = windows.slice(-1);
  else if (opt['--window'] !== 'all') use = windows.slice(-Number(opt['--window']));
  else use = windows.slice(1);   // all but the first (warm-up)
  const set = new Set(use);
  const acc = new Map();
  for (const r of prof) {
    if (!set.has(r.frame_end)) continue;
    if (r.gpu_ms !== undefined) { frameMs = (frameMs ?? 0) + r.gpu_ms / use.length; continue; }
    const a = acc.get(r.scope) ?? { ms: 0, calls: 0, n: 0 };
    a.ms += r.mean_ms; a.calls += r.calls_per_frame; a.n++;
    acc.set(r.scope, a);
  }
  for (const [k, a] of acc) scopes.set(k, { ms: a.ms / use.length, calls: a.calls / use.length });
}

// which pipelines a scope covers, and which stage carries the cost
function scopeTargets(scope) {
  let m;
  if ((m = /^(kernel|event):(.+)$/.exec(scope))) return { match: p => p.label === m[2] && p.stage === 'comp' };
  if ((m = /^mesh:(.+)$/.exec(scope))) return { match: p => p.label.startsWith(m[1] + '.') && p.variant === 'mesh-forward' };
  if ((m = /^shadow:(.+)$/.exec(scope))) return { match: p => p.label.startsWith(m[1] + '.') && p.variant === 'mesh-shadow' };
  if ((m = /^depth:(.+)$/.exec(scope))) return { match: p => p.label.startsWith(m[1] + '.') && p.variant === 'mesh-depth' };
  if ((m = /^trace:(.+)\[\d+\]$/.exec(scope))) return { match: p => p.label === `${m[1]}.OnRenderPixel` };
  return null;
}
const scopeRows = [];
for (const [scope, s] of scopes) {
  const t = scopeTargets(scope);
  if (!t) continue;
  const ps = programs.filter(t.match);
  // the stage that does the per-pixel / per-thread work: frag for graphics, comp for compute
  const work = ps.filter(p => p.stage === 'frag' || p.stage === 'comp');
  scopeRows.push({ scope, ms: s.ms, calls: s.calls, programs: (work.length ? work : ps) });
}
// a program's time: the summed time of the scopes that cover it (trace:X[0] + trace:X[1] ...)
for (const r of scopeRows) for (const p of r.programs) { p.ms = (p.ms ?? 0) + r.ms; (p.scopes ??= []).push(r.scope); }

// ---------------------------------------------------------------- ranking
// badness: occupancy lost to registers (1 - warps/48), plus a spill penalty; score = ms x badness ("ms at stake")
for (const p of programs) {
  p.badness = (1 - p.occupancy) + (p.local > 0 ? 0.5 : 0);
  p.score = (p.ms ?? 0) * p.badness;
}
const timed = programs.filter(p => p.ms !== null).sort((a, b) => b.score - a.score);
const untimed = programs.filter(p => p.ms === null && (p.stage === 'frag' || p.stage === 'comp')).sort((a, b) => b.regs - a.regs);

const top = Number(opt['--top']);
const fmt = (v, d = 2) => v === null || v === undefined ? '' : typeof v === 'number' ? v.toFixed(d) : String(v);
const row = p => `| ${p.label} | ${p.variant} | ${p.stage} | ${fmt(p.ms, 3)} | ${p.regs} | ${p.warps}/${maxWarps} (${Math.round(p.occupancy * 100)}%) | ${p.instructions ?? ''} | ${p.local || ''} | ${p.stack || ''} | ${fmt(p.score, 3)} |`;
const out = [];
out.push(`# Shader statistics — ${device.name ?? 'device'}`);
out.push('');
out.push(`${device.sm_count ?? '?'} SMs, ${device.warps_per_sm ?? '?'} warps/SM, subgroup ${device.subgroup_size ?? '?'}. ` +
  `${pipelines.length} pipeline creations, ${programs.length} executables.` + (frameMs !== null ? ` Profiled GPU frame: ${frameMs.toFixed(2)} ms (window: ${opt['--window']}).` : ''));
out.push('');
out.push('Occupancy = theoretical warps/SM from registers (sm_86: 4 x 16384 regs, 12 warps per sub-partition, 8-register granularity). ' +
  'Score = ms x (1 - occupancy + 0.5 if spilling): the time running at reduced occupancy.');
out.push('');
out.push('## Ranked (timed programs)');
out.push('');
out.push('| program | variant | stage | ms/frame | regs | warps/SM | SASS instr | spill B/thread | stack B | score |');
out.push('|---|---|---|---:|---:|---:|---:|---:|---:|---:|');
for (const p of timed.slice(0, top)) out.push(row(p));
out.push('');
const hist = new Map();
for (const p of programs.filter(p => p.stage === 'frag' || p.stage === 'comp')) hist.set(p.warps, (hist.get(p.warps) ?? 0) + 1);
out.push('## Occupancy histogram (fragment + compute executables)');
out.push('');
out.push('| warps/SM | programs |');
out.push('|---:|---:|');
for (const [w, n] of [...hist].sort((a, b) => a[0] - b[0])) out.push(`| ${w} | ${n} |`);
out.push('');
if (opt['--all'] || untimed.length) {
  out.push('## Untimed fragment / compute programs (no profile scope), by registers');
  out.push('');
  out.push('| program | variant | stage | ms/frame | regs | warps/SM | SASS instr | spill B/thread | stack B | score |');
  out.push('|---|---|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const p of untimed.slice(0, opt['--all'] ? untimed.length : 25)) out.push(row(p));
  out.push('');
}
const unmatched = [...scopes.keys()].filter(k => scopeTargets(k) && !scopeRows.find(r => r.scope === k && r.programs.length));
if (unmatched.length) { out.push(`Scopes with no matching pipeline: ${unmatched.join(', ')}`); out.push(''); }
const md = out.join('\n');
if (opt['--markdown']) fs.writeFileSync(opt['--markdown'], md + '\n');
if (opt['--json']) fs.writeFileSync(opt['--json'], JSON.stringify({ device, frame_ms: frameMs, limits: { ...lim, max_warps: maxWarps }, programs: timed.concat(untimed) }, null, 1) + '\n');
console.log(md);
