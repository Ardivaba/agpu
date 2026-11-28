#!/usr/bin/env node
// In-game A/B of shader variants: swaps one program's SPIR-V in the player's SPIR-V cache (keyed by its GLSL, see
// glsl.jsonl "key" in a pipeline dump), runs the game with stats + profile (run.mjs), restores the original, and prints
// the driver statistics and the GPU time of that program next to the baseline.
//
//   node tests/shaderstats/ab.mjs --cache DIR --key KEY --label "Ocean.Draw1" --variant mesh-forward
//        --scope mesh:Ocean --out DIR [--build DIR] [--frames N] [--repeat N] NAME=FILE.spv ... [base]
//
// "base" runs the cache unchanged. Each variant's first launch pays the driver's cold compile of that SPIR-V.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = { '--frames': '600', '--repeat': '1', '--variant': 'mesh-forward', '--stage': 'frag' };
const runs = [];
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) opt[args[i]] = args[++i];
  else runs.push(args[i]);
}
for (const k of ['--cache', '--key', '--label', '--scope', '--out']) assert(opt[k], `missing ${k}`);
const cacheFile = path.join(path.resolve(opt['--cache']), `${opt['--key']}.spv`);
assert(fs.existsSync(cacheFile), `no ${cacheFile}`);
const backup = cacheFile + '.ab-original';
if (!fs.existsSync(backup)) fs.copyFileSync(cacheFile, backup);
const restore = () => fs.copyFileSync(backup, cacheFile);
process.on('exit', restore);
process.on('SIGINT', () => { restore(); process.exit(130); });

const results = [];
for (let rep = 0; rep < Number(opt['--repeat']); rep++) {
  for (const r of runs) {
    const [name, file] = r === 'base' ? ['base', null] : r.split('=');
    if (file) fs.copyFileSync(path.resolve(file), cacheFile); else restore();
    const out = path.join(path.resolve(opt['--out']), `${name}${rep ? '.' + rep : ''}`);
    const t0 = Date.now();
    const a = [path.join(here, 'run.mjs'), '--out', out, '--cache', opt['--cache'], '--frames', opt['--frames']];
    if (opt['--build']) a.push('--build', opt['--build']);
    if (opt['--project']) a.push('--project', opt['--project']);
    const p = spawnSync(process.execPath, a, { encoding: 'utf8', maxBuffer: 256 << 20 });
    restore();
    const rep_ = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
    const prog = rep_.programs.find(x => x.label === opt['--label'] && x.variant === opt['--variant'] && x.stage === opt['--stage']);
    const log = fs.readFileSync(path.join(out, 'player.log'), 'utf8');
    const prof = log.split('\n').filter(l => l.includes('SGPU_PROFILE {')).map(l => JSON.parse(l.slice(l.indexOf('{'))));
    const windows = [...new Set(prof.map(x => x.frame_end))].sort((x, y) => x - y).slice(1);
    const scope = prof.filter(x => x.scope === opt['--scope'] && windows.includes(x.frame_end)).map(x => x.mean_ms);
    const frame = prof.filter(x => x.gpu_ms !== undefined && windows.includes(x.frame_end)).map(x => x.gpu_ms);
    const mean = v => v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
    const row = { name, rep, regs: prog?.regs, warps: prog?.warps, instructions: prog?.instructions, local: prog?.local,
      scope_ms: mean(scope), scope_min: scope.length ? Math.min(...scope) : null, frame_ms: mean(frame), seconds: (Date.now() - t0) / 1000, exit: p.status };
    results.push(row);
    console.log(JSON.stringify(row));
  }
}
fs.writeFileSync(path.join(path.resolve(opt['--out']), 'ab.json'), JSON.stringify(results, null, 1) + '\n');
