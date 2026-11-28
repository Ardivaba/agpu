#!/usr/bin/env node
// Side-by-side of several report.json files (report.mjs --json): registers, local memory, SASS size and GPU time per
// program, one column group per run.
//
//   node tests/shaderstats/compare.mjs NAME=report.json ... [--match REGEX] [--top N] [--markdown out.md]
//
// Rows: the union of fragment / compute programs, ordered by the first run's time (untimed ones by registers).
import fs from 'node:fs';

const args = process.argv.slice(2);
const runs = [];
const opt = { '--top': '30' };
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) opt[args[i]] = args[++i];
  else { const [name, file] = args[i].split('='); runs.push({ name, programs: JSON.parse(fs.readFileSync(file, 'utf8')).programs, frame: JSON.parse(fs.readFileSync(file, 'utf8')).frame_ms }); }
}
const key = p => `${p.label} | ${p.variant} | ${p.stage}`;
const re = opt['--match'] ? new RegExp(opt['--match']) : null;
const keys = new Map();
for (const r of runs) for (const p of r.programs) {
  if (p.stage !== 'frag' && p.stage !== 'comp') continue;
  if (re && !re.test(key(p))) continue;
  if (!keys.has(key(p))) keys.set(key(p), p);
}
const first = new Map(runs[0].programs.map(p => [key(p), p]));
const rows = [...keys.keys()].sort((a, b) => (first.get(b)?.ms ?? -1) - (first.get(a)?.ms ?? -1) || (first.get(b)?.regs ?? 0) - (first.get(a)?.regs ?? 0))
  .slice(0, Number(opt['--top']));
const cell = p => p ? `${p.ms === null ? '-' : p.ms.toFixed(3)} | ${p.regs} | ${p.local || 0} | ${p.instructions}` : ' | | | ';
const out = [];
out.push(`| program | ${runs.map(r => `${r.name} ms | regs | local B | SASS`).join(' | ')} |`);
out.push(`|---|${runs.map(() => '---:|---:|---:|---:').join('|')}|`);
out.push(`| **GPU frame** | ${runs.map(r => `**${r.frame?.toFixed(2) ?? '?'}** | | | `).join(' | ')} |`);
for (const k of rows) {
  const maps = runs.map(r => r.programs.find(p => key(p) === k));
  out.push(`| ${k.replace(/ \| /g, ' ')} | ${maps.map(cell).join(' | ')} |`);
}
const md = out.join('\n');
if (opt['--markdown']) fs.writeFileSync(opt['--markdown'], md + '\n');
console.log(md);
