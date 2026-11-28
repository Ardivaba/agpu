#!/usr/bin/env node
// Ranked table of a pipelinebench replay: node tests/pipelinebench/report.mjs <dump-dir> <results.jsonl>
//   [--markdown OUT.md] [--json OUT.json] [--top N]
// Names unlabeled (engine) pipelines by matching their SPIR-V against the embedded shader headers.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, '../..');
const args = process.argv.slice(2);
const opt = { '--top': '40' };
const pos = [];
for (let i = 0; i < args.length; i++) args[i].startsWith('--') ? (opt[args[i]] = args[++i]) : pos.push(args[i]);
const [dump, resultsFile] = pos;
if (!dump || !resultsFile) { console.error('usage: report.mjs <dump-dir> <results.jsonl> [--markdown F] [--json F] [--top N]'); process.exit(2); }
const lines = f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));

// sg_hash64 (src/core/files.c)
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
// embedded engine shaders: hash -> symbol
const engine = new Map();
const headers = [path.join(native, 'src/scene/scene_shaders.gen.h'), path.join(native, 'src/particles/particles_shaders.gen.h'),
  path.join(native, 'tests/out/bench-build/gen/sg_engine_shaders.h')];
for (const h of headers.filter(fs.existsSync)) {
  const text = fs.readFileSync(h, 'utf8');
  for (const m of text.matchAll(/static const uint32_t (\w+)\[\d*\]\s*=\s*\{([^}]*)\}/g)) {
    const words = m[2].match(/0x[0-9a-fA-F]+/g) ?? [];
    const b = Buffer.alloc(words.length * 4);
    words.forEach((w, i) => b.writeUInt32LE(Number(w), i * 4));
    engine.set(hash64(b), m[1].replace(/^(scene_spv_|sg_spv_|particles_spv_)/, ''));
  }
}

const records = new Map(lines(path.join(dump, 'pipelines.jsonl')).filter(r => r.event === 'pipeline').map(r => [r.seq, r]));
const label = r => {
  if (r.name !== 'unlabeled') return r.name;
  const names = r.stages.map(s => engine.get(s.spv) ?? (s.entry !== 'main' ? `physics:${s.entry}` : null));
  return names.some(Boolean) ? 'engine:' + names.map(n => n ?? '?').join('+') : 'unlabeled';
};
const all = lines(resultsFile);
const summaries = all.filter(r => r.summary);
const results = all.filter(r => !r.summary && r.iter === 0);
const errors = results.filter(r => r.error || r.result !== 0);
const ok = results.filter(r => !r.error && r.result === 0).map(r => ({ ...r, label: label(records.get(r.seq)), rec: records.get(r.seq) }));
ok.sort((a, b) => b.ms - a.ms);
const total = ok.reduce((s, r) => s + r.ms, 0);
const fmt = ms => ms >= 10000 ? (ms / 1000).toFixed(1) + ' s' : ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : ms.toFixed(1) + ' ms';
const pct = x => (100 * x).toFixed(1) + '%';

// glslang: per request (what the engine compiles) and per unique SPIR-V (what a warm-dedup compile costs)
const glslByStage = new Map();
let glslangRequests = 0;
for (const r of ok) for (const s of r.stages) if (s.glslang_ms != null) { glslangRequests += s.glslang_ms; glslByStage.set(s.spv + s.stage, s.glslang_ms); }
const glslangUnique = [...glslByStage.values()].reduce((a, b) => a + b, 0);
const reproduce = ok.flatMap(r => r.stages).filter(s => s.glsl_reproduces_spv != null);

// concentration
const cum = [];
let acc = 0;
for (const r of ok) { acc += r.ms; cum.push(acc); }
const reach = f => cum.findIndex(c => c >= f * total) + 1;
// stage dominance from creation feedback (graphics)
let vert = 0, frag = 0, graphicsTotal = 0, compTotal = 0;
for (const r of ok) {
  if (r.kind === 'compute') { compTotal += r.ms; continue; }
  graphicsTotal += r.ms;
  for (const s of r.feedback?.stages ?? []) if (s.ms >= 0) { if (s.stage === 'vert') vert += s.ms; else frag += s.ms; }
}
// identical pipelines (same create info) and shared stages
const sig = rec => JSON.stringify({ ...rec, seq: 0, t: 0, tid: 0, name: '', variant: '' });
const sigCount = new Map();
for (const rec of records.values()) sigCount.set(sig(rec), (sigCount.get(sig(rec)) ?? 0) + 1);
const duplicates = [...sigCount.values()].filter(n => n > 1).reduce((a, n) => a + n - 1, 0);
const spvUse = new Map();
for (const rec of records.values()) for (const s of rec.stages) spvUse.set(s.spv, (spvUse.get(s.spv) ?? 0) + 1);

const top = Number(opt['--top']);
let md = `| # | seq | pipeline | variant | kind | cold create | share | cum | feedback vert / frag | SPIR-V KB | GLSL KB | glslang ms |\n`;
md += `|---:|---:|---|---|---|---:|---:|---:|---|---|---|---:|\n`;
ok.slice(0, top).forEach((r, i) => {
  const st = r.stages, fb = r.feedback?.stages ?? [];
  const per = k => st.map(s => k(s)).join(' / ');
  const fbs = r.kind === 'compute' ? '' : fb.map(s => fmt(s.ms)).join(' / ');
  md += `| ${i + 1} | ${r.seq} | ${r.label} | ${r.variant} | ${r.kind} | ${fmt(r.ms)} | ${pct(r.ms / total)} | ${pct(cum[i] / total)} | ${fbs} | ` +
    `${per(s => (s.spv_bytes / 1024).toFixed(0))} | ${per(s => s.glsl_bytes ? (s.glsl_bytes / 1024).toFixed(0) : '-')} | ` +
    `${per(s => s.glslang_ms != null ? s.glslang_ms.toFixed(0) : '-')} |\n`;
});
const summary = {
  pipelines: ok.length, errors: errors.length, driverTotalMs: total, driverComputeMs: compTotal, driverGraphicsMs: graphicsTotal,
  feedbackVertMs: vert, feedbackFragMs: frag, glslangPerRequestMs: glslangRequests, glslangUniqueMs: glslangUnique,
  glslReproducesSpv: `${reproduce.filter(s => s.glsl_reproduces_spv).length}/${reproduce.length}`,
  top1Share: ok[0] ? ok[0].ms / total : 0, top5Share: (cum[4] ?? total) / total, top10Share: (cum[9] ?? total) / total,
  top20Share: (cum[19] ?? total) / total, pipelinesFor50: reach(0.5), pipelinesFor80: reach(0.8), pipelinesFor90: reach(0.9),
  under100ms: ok.filter(r => r.ms < 100).length, identicalPipelineRecords: duplicates,
  sharedSpirv: [...spvUse.entries()].filter(([, n]) => n > 1).length, runs: summaries,
};
const head = `Pipelines ${ok.length} (errors ${errors.length}); driver total ${fmt(total)} (compute ${fmt(compTotal)}, graphics ${fmt(graphicsTotal)}; ` +
  `graphics feedback vert ${fmt(vert)} / frag ${fmt(frag)}); glslang ${fmt(glslangRequests)} per request, ${fmt(glslangUnique)} unique.\n` +
  `Top 1 ${pct(summary.top1Share)}, top 5 ${pct(summary.top5Share)}, top 10 ${pct(summary.top10Share)}, top 20 ${pct(summary.top20Share)}; ` +
  `${summary.pipelinesFor50} pipelines make 50%, ${summary.pipelinesFor80} make 80%, ${summary.pipelinesFor90} make 90%; ${summary.under100ms} under 100 ms.\n` +
  `Identical (duplicate) pipeline records in the dump: ${duplicates}. SPIR-V modules used by more than one pipeline: ${summary.sharedSpirv}.\n` +
  summaries.map(s => `Run ${s.run_id}: ${s.creates} creates, jobs ${s.jobs}, wall ${fmt(s.wall_ms)}, nonce ${s.nonce}`).join('\n') + '\n';
console.log(head + '\n' + md);
if (errors.length) console.log('Errors:\n' + errors.map(e => `${e.seq} ${e.name}: ${e.error ?? e.result}`).join('\n'));
if (opt['--markdown']) fs.writeFileSync(opt['--markdown'], head + '\n' + md);
if (opt['--json']) fs.writeFileSync(opt['--json'], JSON.stringify({ summary, ranked: ok.map(r => ({ seq: r.seq, name: r.label, variant: r.variant, kind: r.kind,
  ms: r.ms, feedback: r.feedback, stages: r.stages })) }, null, 2) + '\n');
