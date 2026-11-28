// Runs every native test suite (tests/<suite>/run.mjs, plus tests/run.mjs for the core) and prints a
// summary. Suites that need a GPU are skipped with --cpu-only (CI runners have no GPU).
//
//   node tests/run-all.mjs [--cpu-only] [suite ...]
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const cpuOnly = args.includes('--cpu-only');
const only = args.filter(a => !a.startsWith('--'));
const CPU_SUITES = new Set(['audio', 'net']);

const suites = [];
if (existsSync(join(here, 'run.mjs'))) suites.push({ name: 'core', script: join(here, 'run.mjs') });
for (const d of readdirSync(here, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const script = join(here, d.name, 'run.mjs');
  if (existsSync(script)) suites.push({ name: d.name, script });
}

const results = [];
for (const s of suites) {
  if (only.length && !only.includes(s.name)) continue;
  if (cpuOnly && !CPU_SUITES.has(s.name)) { results.push({ ...s, status: 'skipped (GPU)' }); continue; }
  console.log(`\n=== ${s.name} ===`);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [s.script], { stdio: 'inherit' });
  results.push({ ...s, status: r.status === 0 ? 'passed' : `FAILED (${r.status ?? r.signal})`, secs: ((Date.now() - t0) / 1000).toFixed(1) });
}

console.log('\n=== summary ===');
for (const r of results) console.log(`${r.name.padEnd(10)} ${r.status}${r.secs ? `  ${r.secs}s` : ''}`);
process.exit(results.some(r => r.status.startsWith('FAILED')) ? 1 : 0);
