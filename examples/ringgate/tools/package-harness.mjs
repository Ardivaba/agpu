// Packages the harness as a standalone game folder: sgpu-player.exe + sgpu.dll + sgpu-shaders/ (from build),
// the passes and the shared tracing code, the ring data (Assets/ringdata: run fetch-data.mjs first), the SPIR-V cache
// built by one headless run with the compiler, run.bat and README.txt. The result needs no compiler, .NET or Source 2.
//   node examples/ringgate/tools/package-harness.mjs <out dir>
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '..', '..');
const bin = join(repo, 'build');
const out = resolve(process.argv[2] || join(repo, '..', 'sgpu-builds', 'ringworld'));
const data = join(root, 'Assets', 'ringdata');
for (const f of ['ring_a.bin', 'ring_b.bin', 'ringworld_atlas.png'])
  if (!existsSync(join(data, f))) throw new Error(`missing ${join(data, f)}: run tools/fetch-data.mjs first`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ['sgpu-player.exe', 'sgpu.dll']) cpSync(join(bin, f), join(out, f));
cpSync(join(bin, 'sgpu-shaders'), join(out, 'sgpu-shaders'), { recursive: true });
// game/: the passes (their includes of ../Code/ find Code/ next to it), Code/: the tracer and the sky
for (const f of ['camera.glsl', 'image.glsl', 'scene.glsl', 'view.glsl']) cpSync(join(root, 'harness', f), join(out, 'game', f));
for (const f of ['ringworld_trace.glsl', 'space_sky.glsl']) cpSync(join(root, 'Code', f), join(out, 'Code', f));
cpSync(data, join(out, 'Assets', 'ringdata'), { recursive: true });
const project = JSON.parse(readFileSync(join(root, 'harness', 'project.json'), 'utf8'));
for (const pass of project.renderpass) {
  pass.file = `game/${pass.file}`;
  for (const input of pass.inputs || []) if (input.src) input.src = input.src.replace('../Assets/', 'Assets/');
}
writeFileSync(join(out, 'project.json'), JSON.stringify(project, null, 2) + '\n');

// one run with the compiler fills .sgpu/cache; then one without it must start from the cache alone
const run = (args, env) => execFileSync(join(out, 'sgpu-player.exe'), [join(out, 'project.json'), '--headless', '--frames', '5', ...args],
  { encoding: 'utf8', env: { ...process.env, ...env } });
const first = run(['--tools', join(repo, '.toolchain')], { SGPU_AUTOTUNE_FINISH: '1' });   // + the -O decisions
if (!/"ok":true/.test(first)) throw new Error(first);
const second = run([], { SGPU_TOOL_DIR: '' });
if (!/"ok":true/.test(second)) throw new Error(`run from the cache failed:\n${second}`);
console.log(/SGPU_RESULT.*/.exec(second)[0]);

writeFileSync(join(out, 'run.bat'), '@echo off\r\ncd /d "%~dp0"\r\nstart "" "%~dp0sgpu-player.exe" "%~dp0project.json" --vsync %*\r\n');
writeFileSync(join(out, 'README.txt'), `Ring World - A&GPU standalone test build
Run run.bat (or sgpu-player.exe project.json). Click the window to capture the mouse, Esc releases it.

Two Halo-style ring worlds, 16 km round and 320 m wide, ray traced on the GPU. Ring A (meadows, lakes, forest,
highlands, canyon, colony, crater, savanna) stands still; Ring B (dunes, oasis, salt flats, glacier, tundra,
refinery, fungal jungle, red rock), 36 km away and tilted, turns once every 20 minutes. The red and blue boxes by
the start stand in for ordinary meshes, depth tested against the traced land.

  Mouse          look (turns about the camera's own axes: works upside down in space)
  W A S D        fly
  Space / Ctrl   up / down
  Q / E          roll
  Shift          five times faster (speed also grows with the distance from the nearest ring:
                 walking pace over the land, kilometres a second between the rings)
  1              on Ring A's floor (the start)
  2              beside Ring A, looking in over its wall
  3              out in space, both rings in view
  4              on Ring B's floor
  Backspace      back to the last view

Inside a ring the camera levels itself to the ring's up (towards its axis) and turns with the ring.

Native only: sgpu-player.exe + sgpu.dll + precompiled SPIR-V (.sgpu/cache). No .NET, no Source 2.
The ring and ship data (Assets/ringdata) is baked from Synty's POLYGON Sci-Fi packs.
`.replace(/\n/g, '\r\n'));
console.log(`packaged -> ${out}`);
