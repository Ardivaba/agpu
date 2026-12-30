#!/usr/bin/env node
// A game whose own code doesn't start: with "sgpu": { "require": "components" } the player says why and ends with 2, without it the game goes on empty, as
// while one writes it; and a sound one starts with that line, too. No window, no picture is looked at.
//   node tests/required/run.mjs
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..'), out = path.join(here, 'out'), exe = process.platform === 'win32' ? '.exe' : '';
const player = process.env.SGPU_TEST_PLAYER || path.join(repo, 'build/sgpu-player' + exe), env = {...process.env, SGPU_GSC: path.join(repo, 'build/gsharp/gsc' + exe), DOTNET_ROOT: process.env.DOTNET_ROOT || path.join(repo, '.toolchain/dotnet')};
fs.rmSync(out, {recursive: true, force: true});
let wrong = 0;
const must = (ok, what, seen) => { if (!ok) wrong++; console.log(`${ok ? 'right' : 'WRONG'}  ${what}: ${seen}`); };
// more functions with an attribute than a component may have (comp.h COMP_MAX_METHODS): gsc takes it, the engine doesn't
const many = Array.from({length: 120}, (_, i) => `\t[Message] public void Says${i}( int x ) { Count += x; }`).join('\n');
const code = bad => `public sealed class Rules : GpuComponent\n{\n\t[State] public int Count;\n\tprotected override void OnFixedUpdate() { Count++; }\n${bad ? many : ''}\n}\n`;
for (const [name, bad, require] of [['sound, required', false, true], ['broken, required', true, true], ['broken, not required', true, false]]) {
    const game = path.join(out, name.replace(/[^a-z]+/g, '-')), dump = path.join(game, 'dump.json');
    fs.mkdirSync(path.join(game, 'Code'), {recursive: true});
    fs.writeFileSync(path.join(game, 'Code/Rules.gs'), code(bad));
    fs.writeFileSync(path.join(game, 'project.json'), JSON.stringify({sgpu: {scene: 'scene.json', components: 'Code', tickRate: 60, ...(require ? {require: 'components'} : {})}}));
    fs.writeFileSync(path.join(game, 'scene.json'), JSON.stringify({schema: 1, entities: [{id: 1, name: 'Rules', components: [{type: 'Rules'}]}]}));
    const r = spawnSync(player, [game, '--headless', '--tools', path.join(repo, '.toolchain'), '--width', '64', '--height', '36', '--dt', '0.0166666667', '--frames', '30', '--dump-components', dump], {windowsHide: true, encoding: 'utf8', timeout: 300000, maxBuffer: 1 << 26, env});
    const log = (r.stdout || '') + (r.stderr || ''); fs.writeFileSync(path.join(game, 'log.txt'), log);
    const rules = fs.existsSync(dump) ? JSON.parse(fs.readFileSync(dump, 'utf8')).find(c => c.type === 'Rules') : null;
    if (!bad) must(r.status === 0 && rules && rules.Count === 30, `${name}: it runs`, `exit ${r.status}, ${rules ? rules.Count : 'no'} ticks`);
    else if (require) must(r.status === 2 && /too many attributed functions/.test(log), `${name}: it ends with 2 and says why`, `exit ${r.status}, ${(log.match(/too many attributed functions[^\n]*/) || ['not a word'])[0]}`);
    else must(r.status === 0 && !rules, `${name}: it goes on empty, as ever`, `exit ${r.status}`);
}
console.log(wrong ? `${wrong} WRONG` : 'required: all right'); process.exit(wrong ? 1 : 0);
