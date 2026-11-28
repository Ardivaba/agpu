#!/usr/bin/env node
// What the -O autotune has decided in a cache folder (<game>/.sgpu/cache or a --cache dir): one line per program, and
// whether every plain/-O pair that compile.c produced has a decision (an export should ship them all).
//
//   node tests/shaderstats/tune-cache.mjs CACHE_DIR [--json]
//
// Decisions are stored twice (exact: + driver version + device; portable: the module pair only), so each program shows
// up with two identical files; the count of distinct programs is what matters.
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: tune-cache.mjs CACHE_DIR [--json]'); process.exit(2); }
const alts = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.alt.spv')).length : 0;
const tdir = path.join(dir, 'autotune');
const files = fs.existsSync(tdir) ? fs.readdirSync(tdir).filter(f => f.endsWith('.txt')) : [];
const programs = new Map();
for (const f of files) {
  const [choice, label, plain, opt] = fs.readFileSync(path.join(tdir, f), 'utf8').split('\n');
  programs.set(label, { label, choice, plain, opt });
}
const rows = [...programs.values()].sort((a, b) => a.label.localeCompare(b.label));
if (process.argv.includes('--json')) { console.log(JSON.stringify({ alts, files: files.length, programs: rows }, null, 1)); process.exit(0); }
for (const r of rows) console.log(`${r.choice === 'O' ? '-O   ' : 'plain'}  ${r.label}   [${r.plain} | ${r.opt}]`);
const o = rows.filter(r => r.choice === 'O').length;
console.log(`\n${rows.length} program(s) decided (${o} -O, ${rows.length - o} plain), ${files.length} decision file(s); ${alts} -O module(s) in the cache`);
