#!/usr/bin/env node
// Adds a GL_EXT_control_flow_attributes loop attribute to every for/while loop of a dumped GLSL file (A/B: does the
// driver honour SPIR-V LoopControl?).  node loop-attr.mjs in.glsl out.glsl [dont_unroll|unroll] [--const-only]
// --const-only: only loops whose header compares against an integer literal (`i < 32`, `k < 16u`).
import fs from 'node:fs';
const [input, output, attr = 'dont_unroll', flag] = process.argv.slice(2);
if (!input || !output) { console.error('usage: loop-attr.mjs in.glsl out.glsl [dont_unroll|unroll] [--const-only]'); process.exit(2); }
const source = fs.readFileSync(input, 'utf8');
let n = 0;
let text = source.replace(/(^|[;{}\s)])(for|while)(\s*\()([^;{]*;[^;{]*;)?/gm, (m, pre, kw, paren, header, at) => {
  // the while of do { } while (...) takes no attribute
  if (kw === 'while' && /\}\s*$/.test(source.slice(Math.max(0, at - 200), at + pre.length))) return m;
  if (flag === '--const-only' && !(header && /[<>]=?\s*\d+u?\s*(&&|;)/.test(header))) return m;
  n++;
  return `${pre}[[${attr}]] ${kw}${paren}${header ?? ''}`;
});
text = text.replace(/^(#version[^\n]*\n)/, `$1#extension GL_EXT_control_flow_attributes : require\n`);
fs.writeFileSync(output, text);
console.log(`${n} loop(s) marked [[${attr}]] -> ${output}`);
