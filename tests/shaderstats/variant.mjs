#!/usr/bin/env node
// Builds an A/B variant of one dumped shader (GLSL from a pipeline dump) as SPIR-V, for ab.mjs / the pipelinebench.
//
//   node tests/shaderstats/variant.mjs IN.glsl OUT.spv --stage frag [--memo off] [--loops dont_unroll|unroll]
//        [--opt none|glslang|spirv-opt] [--spirv-opt-args "..."] [--define NAME[=V]]... [--stub FUNC]... [--glsl-out F]
//
// --memo off       gsc's per-invocation memoization (FUNC() { if (!FUNC_sgdone) ... } wrappers) calls FUNC_sgeval() directly
// --loops X        [[X]] on every for/while loop (GL_EXT_control_flow_attributes; SPIR-V LoopControl)
// --opt none       glslang only (what the engine ships when -O is not smaller)
//       glslang    glslang -O (the engine's -O; silently unoptimised when a huge module overflows spirv-opt's id bound)
//       spirv-opt  glslang, then spirv-opt -O --max-id-bound=268435455 (or --spirv-opt-args instead of -O), SGPU_SPIRV_OPT
// --stub FUNC      replace the body of GLSL function FUNC with `return <type>(0)` (bisecting a register hog)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, '../..');
const args = process.argv.slice(2);
const pos = [], defines = [], stubs = [];
const opt = { '--stage': 'frag', '--opt': 'none', '--memo': 'on', '--loops': null, '--spirv-opt-args': '-O' };
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--define') defines.push(args[++i]);
  else if (args[i] === '--stub') stubs.push(args[++i]);
  else if (args[i].startsWith('--')) opt[args[i]] = args[++i];
  else pos.push(args[i]);
}
const [input, output] = pos;
if (!input || !output) { console.error('usage: variant.mjs IN.glsl OUT.spv [--stage S] [--memo off] [--loops dont_unroll] [--opt none|glslang|spirv-opt]'); process.exit(2); }
let text = fs.readFileSync(input, 'utf8');
const notes = [];
if (opt['--memo'] === 'off') {
  let n = 0;
  text = text.replace(/^(\w+) (\w+)\(\) \{ if \(!\2_sgdone\) \{ \2_sgvalue = \2_sgeval\(\); \2_sgdone = true; \} return \2_sgvalue; \}$/gm,
    (m, type, name) => { n++; return `${type} ${name}() { return ${name}_sgeval(); }`; });
  notes.push(`memo off: ${n} wrapper(s)`);
}
if (opt['--loops']) {
  let n = 0;
  text = text.replace(/(^|[;{}\s)])(for|while)(\s*\()([^;{]*;[^;{]*;)?/gm, (m, pre, kw, paren, header, at) => {
    if (kw === 'while' && /\}\s*$/.test(text.slice(Math.max(0, at - 200), at + pre.length))) return m;
    n++;
    return `${pre}[[${opt['--loops']}]] ${kw}${paren}${header ?? ''}`;
  });
  text = text.replace(/^(#version[^\n]*\n)/, `$1#extension GL_EXT_control_flow_attributes : require\n`);
  notes.push(`${n} loop(s) [[${opt['--loops']}]]`);
}
for (const f of stubs) {
  // FUNC definition: `<type> FUNC(<params>) {` ... matching brace
  const re = new RegExp(`^(\\w+) ${f}\\(([^)]*)\\)\\s*\\{`, 'm');
  const m = re.exec(text);
  if (!m) { console.error(`stub: no function ${f}`); process.exit(1); }
  let depth = 0, i = m.index + m[0].length - 1;
  for (; i < text.length; i++) { if (text[i] === '{') depth++; else if (text[i] === '}' && --depth === 0) break; }
  const type = m[1];
  const body = type === 'void' ? '{ }' : `{ ${type} sg_stub; return sg_stub; }`;
  text = text.slice(0, m.index + m[0].length - 1) + body + text.slice(i + 1);
  notes.push(`stub ${f}`);
}
for (const d of defines) {
  const [k, v = '1'] = d.split('=');
  text = text.replace(/^(#version[^\n]*\n)/, `$1#define ${k} ${v}\n`);
}
const tmp = path.join(os.tmpdir(), `variant-${process.pid}-${Date.now()}.${opt['--stage']}`);
fs.writeFileSync(tmp, text);
if (opt['--glsl-out']) fs.writeFileSync(opt['--glsl-out'], text);
const glslang = path.join(process.env.SGPU_TOOL_DIR ?? path.join(native, '.toolchain'), 'glslang/bin/glslang.exe');
const t0 = Date.now();
const g = spawnSync(glslang, ['-V', '--target-env', 'vulkan1.3', ...(opt['--opt'] === 'glslang' ? ['-O'] : []), '-S', opt['--stage'], '-o', output, tmp],
  { encoding: 'utf8', maxBuffer: 256 << 20 });
fs.rmSync(tmp, { force: true });
if (g.status !== 0) { console.error(g.stdout + g.stderr); process.exit(1); }
const t1 = Date.now();
if (opt['--opt'] === 'spirv-opt') {
  const so = process.env.SGPU_SPIRV_OPT;
  if (!so) { console.error('SGPU_SPIRV_OPT is not set'); process.exit(1); }
  const o = spawnSync(so, [...opt['--spirv-opt-args'].split(' ').filter(Boolean), '--max-id-bound=268435455', '--target-env=vulkan1.3', output, '-o', output + '.O'],
    { encoding: 'utf8', maxBuffer: 256 << 20 });
  if (o.status !== 0) { console.error(o.stdout + o.stderr); process.exit(1); }
  fs.renameSync(output + '.O', output);
}
console.log(JSON.stringify({ output, bytes: fs.statSync(output).size, notes, glslang_s: (t1 - t0) / 1000, opt_s: (Date.now() - t1) / 1000 }));
