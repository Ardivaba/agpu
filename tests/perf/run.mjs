#!/usr/bin/env node
// What a frame costs, as a game reads it itself (GPU#: Perf; src/game/perf.c, sgpu_perf.glsl): nothing while nobody asks, then the frames and their
// parts, which add up; and nothing of the parts once only the frames are wanted. No window.
//   node tests/perf/run.mjs [--prepare]        --prepare: only what needs no card (gsc)
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..'), out = path.join(here, 'out'), game = path.join(out, 'game');
const exe = process.platform === 'win32' ? '.exe' : '', gsc = path.join(repo, 'build/gsharp/gsc' + exe), player = process.env.SGPU_TEST_PLAYER || path.join(repo, 'build/sgpu-player' + exe);
fs.rmSync(out, {recursive: true, force: true});
fs.mkdirSync(path.join(game, 'Code'), {recursive: true});
fs.copyFileSync(path.join(here, 'Code/Meter.gs'), path.join(game, 'Code/Meter.gs'));
fs.writeFileSync(path.join(game, 'project.json'), JSON.stringify({sgpu: {scene: 'scene.json', components: 'Code', tickRate: 60}}));
fs.writeFileSync(path.join(game, 'scene.json'), JSON.stringify({schema: 1, entities: [{id: 1, name: 'Meter', components: [{type: 'Meter'}]}]}));
const env = {...process.env, SGPU_GSC: gsc, DOTNET_ROOT: process.env.DOTNET_ROOT || path.join(repo, '.toolchain/dotnet')};
delete env.SGPU_GPU_PROFILE;
const c = spawnSync(gsc, [path.join(game, 'Code'), '--out', path.join(out, 'compiled'), '--project', game], {windowsHide: true, encoding: 'utf8', env});
if (c.status !== 0) { console.log((c.stdout || '') + (c.stderr || '')); process.exit(1); }
if (process.argv.includes('--prepare')) { console.log('compiles'); process.exit(0); }
const dump = path.join(out, 'dump.json');
const r = spawnSync(player, [game, '--headless', '--validation', '--tools', path.join(repo, '.toolchain'), '--width', '320', '--height', '180', '--dt', '0.0166666667', '--frames', '2220', '--dump-components', dump],
    {windowsHide: true, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024, env});
const log = (r.stdout || '') + (r.stderr || ''); fs.writeFileSync(path.join(out, 'log.txt'), log);
if (r.status !== 0 || !fs.existsSync(dump)) { console.log(log.slice(-3000)); console.log(`the player ended with ${r.status}`); process.exit(1); }
const m = JSON.parse(fs.readFileSync(dump, 'utf8')).find(x => x.type === 'Meter');
let wrong = 0;
const must = (ok, what, seen) => { if (!ok) wrong++; console.log(`${ok ? 'right' : 'WRONG'}  ${what}: ${seen}`); };
const ms = m.Ms.slice(0, m.Count);
must(!/validation error|VUID-/i.test(log), 'no validation errors', (log.match(/VUID-[\w-]+/) || ['none'])[0]);
must(m.OffFrames === 0 && m.OffCount === 0, 'nobody asks: nothing is told', `${m.OffFrames} frames, ${m.OffCount} parts`);
must(m.Seen >= 250, 'one can look back', `${m.Seen} frames`);
must(m.Whole.every(x => x > 0) && m.Gpu.every(x => x > 0) && m.Cpu.every(x => x > 0), 'each of the last 64 frames has its times', `whole ${m.Whole[0].toFixed(2)}, card ${m.Gpu[0].toFixed(2)}, processor ${m.Cpu[0].toFixed(2)}, waiting ${m.Wait[0].toFixed(2)} ms`);
must(m.WorstSplit < 0.01, 'working and waiting are the whole frame', `off by ${m.WorstSplit.toFixed(4)} ms at most`);
must(m.Marked >= 6 && m.Marked <= 7, 'every tenth frame is measured part by part, and says so', `${m.Marked} of 64`);
must(m.Count > 1 && m.Count <= 14 && m.All >= m.Count, 'there are parts', `${m.Count} listed of ${m.All}`);
must(ms.slice(0, m.Count === 14 ? 13 : 14).every((x, i, a) => !i || a[i - 1] >= x), 'the dearest first', ms.map(x => x.toFixed(3)).join(' '));
must(Math.abs(m.Sum - m.Total) < 0.001 * Math.max(1, m.Total), 'the list is the sum of all', `${m.Sum.toFixed(3)} and ${m.Total.toFixed(3)} ms`);
// (between the shortest and the longest of those frames: one that had to wait for another game on the card is in the list's mean, and may be before the 64 one sees here.
//  Then the parts' longest say so: together they are far above their mean, which a sum that counted something twice would not show. And a single miss is looked at once more)
const marked = m.Gpu.filter((x, i) => m.ByPart[i] > 0.5).sort((a, b) => a - b), least = marked[0] || 0, most = marked[marked.length - 1] || 0, longest = m.Most.slice(0, m.Count).reduce((a, b) => a + b, 0), uneven = longest > 2 * m.Total,
    fits = least > 0 && m.Total > 0.5 * least && (m.Total < 1.5 * most || uneven);
if (!fits && !wrong && !process.argv.includes('--again')) { console.log(`once more: ${m.Total.toFixed(3)} beside ${least.toFixed(3)} to ${most.toFixed(3)} ms`); process.exit(spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--again'], {stdio: 'inherit', windowsHide: true}).status ?? 1); }
must(fits, 'and that is what the card worked in those frames', `${m.Total.toFixed(3)} ms; ${marked.map(x => x.toFixed(3)).join(' ')}${uneven ? `; one of its frames waited (longest together ${longest.toFixed(3)})` : ''}`);
must(m.NameLength > 2 && (m.Count < 14 || m.RestLength === 0), 'parts have names, the rest together has none', `${m.NameLength} letters, ${m.RestLength}`);
must(m.LateCount === 0 && m.LateMarked === 0, 'frames only: no parts, and none is measured', `${m.LateCount} parts, ${m.LateMarked} of 64`);
console.log(`a frame measured part by part: ${m.MarkedMs.toFixed(3)} ms on the card, the others ${m.PlainMs.toFixed(3)}`);
console.log(wrong ? `${wrong} WRONG` : 'perf: all right'); process.exit(wrong ? 1 : 0);
