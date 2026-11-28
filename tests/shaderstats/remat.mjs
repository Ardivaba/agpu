#!/usr/bin/env node
// Synthetic register test: N vec4 "frame constants" loaded early, a 48-float dynamic loop, the constants used at the end.
// Writes OUTDIR/<variant>.frag (SSBO, restrict SSBO, UBO, buffer_reference, loaded late, used twice). Compile with glslang -O and
// replay on any dumped pipeline with one colour output, e.g. present.glsl (seq 1):
//   SGPU_SHADER_STATS=s.jsonl node tests/pipelinebench/run.mjs replay DUMP -- --seq 1 --spv frag=ssbo.spv
// Measured (RTX A4500, 565.90): none 54 regs, ssbo / ssbo_restrict / bda 150, ubo 54, ssbo_late / bda_late 54-55.
import fs from 'node:fs';
const N = 24;
const BDA = `#extension GL_EXT_buffer_reference : require
#extension GL_EXT_buffer_reference_uvec2 : require
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer P { vec4 d[]; };
layout(set=0, binding=0, std140) uniform U { uvec4 addr; };`;
const variants = {
  none:       { decl: '', load: null },
  ssbo:       { decl: 'layout(set=0, binding=5, std430) readonly buffer B { vec4 d[]; } b;', load: i => `b.d[${i}]` },
  ssbo_restrict: { decl: 'layout(set=0, binding=5, std430) restrict readonly buffer B { vec4 d[]; } b;', load: i => `b.d[${i}]` },
  ubo:        { decl: 'layout(set=0, binding=0, std140) uniform U { vec4 u[64]; };', load: i => `u[${i}]` },
  ssbo_late:  { decl: 'layout(set=0, binding=5, std430) readonly buffer B { vec4 d[]; } b;', load: i => `b.d[${i}]`, late: true },
  ssbo_twice: { decl: 'layout(set=0, binding=5, std430) readonly buffer B { vec4 d[]; } b;', load: i => `b.d[${i}]`, twice: true },
  bda: { decl: BDA, load: i => `P(addr.xy).d[${i}]` },
  bda_late: { decl: BDA, load: i => `P(addr.xy).d[${i}]`, late: true },
  ubo_twice:  { decl: 'layout(set=0, binding=0, std140) uniform U { vec4 u[64]; };', load: i => `u[${i}]`, twice: true },
};
for (const [name, v] of Object.entries(variants)) {
  const ks = [...Array(N).keys()];
  const early = v.load && !v.late ? ks.map(i => `    vec4 k${i} = ${v.load(i)};`).join('\n') : '';
  const use = v.load ? ks.map(i => `    acc += ${v.late ? v.load(i) : 'k' + i} * float(${i + 1});`).join('\n') : '';
  const first = v.twice ? ks.map(i => `    p0 += k${i}.xy;`).join('\n') : '';
  fs.writeFileSync(`${process.argv[2] ?? '.'}/${name}.frag`, `#version 460
${v.decl}
layout(location = 0) out vec4 o;
float heavy(vec2 p) {
    float a0 = sin(p.x * 1.0 + p.y);
    float a1 = sin(p.x * 2.0 + p.y);
    float a2 = sin(p.x * 3.0 + p.y);
    float a3 = sin(p.x * 4.0 + p.y);
    float a4 = sin(p.x * 5.0 + p.y);
    float a5 = sin(p.x * 6.0 + p.y);
    float a6 = sin(p.x * 7.0 + p.y);
    float a7 = sin(p.x * 8.0 + p.y);
    float a8 = sin(p.x * 9.0 + p.y);
    float a9 = sin(p.x * 10.0 + p.y);
    float a10 = sin(p.x * 11.0 + p.y);
    float a11 = sin(p.x * 12.0 + p.y);
    float a12 = sin(p.x * 13.0 + p.y);
    float a13 = sin(p.x * 14.0 + p.y);
    float a14 = sin(p.x * 15.0 + p.y);
    float a15 = sin(p.x * 16.0 + p.y);
    float a16 = sin(p.x * 17.0 + p.y);
    float a17 = sin(p.x * 18.0 + p.y);
    float a18 = sin(p.x * 19.0 + p.y);
    float a19 = sin(p.x * 20.0 + p.y);
    float a20 = sin(p.x * 21.0 + p.y);
    float a21 = sin(p.x * 22.0 + p.y);
    float a22 = sin(p.x * 23.0 + p.y);
    float a23 = sin(p.x * 24.0 + p.y);
    float a24 = sin(p.x * 25.0 + p.y);
    float a25 = sin(p.x * 26.0 + p.y);
    float a26 = sin(p.x * 27.0 + p.y);
    float a27 = sin(p.x * 28.0 + p.y);
    float a28 = sin(p.x * 29.0 + p.y);
    float a29 = sin(p.x * 30.0 + p.y);
    float a30 = sin(p.x * 31.0 + p.y);
    float a31 = sin(p.x * 32.0 + p.y);
    float a32 = sin(p.x * 33.0 + p.y);
    float a33 = sin(p.x * 34.0 + p.y);
    float a34 = sin(p.x * 35.0 + p.y);
    float a35 = sin(p.x * 36.0 + p.y);
    float a36 = sin(p.x * 37.0 + p.y);
    float a37 = sin(p.x * 38.0 + p.y);
    float a38 = sin(p.x * 39.0 + p.y);
    float a39 = sin(p.x * 40.0 + p.y);
    float a40 = sin(p.x * 41.0 + p.y);
    float a41 = sin(p.x * 42.0 + p.y);
    float a42 = sin(p.x * 43.0 + p.y);
    float a43 = sin(p.x * 44.0 + p.y);
    float a44 = sin(p.x * 45.0 + p.y);
    float a45 = sin(p.x * 46.0 + p.y);
    float a46 = sin(p.x * 47.0 + p.y);
    float a47 = sin(p.x * 48.0 + p.y);
    float s = 0.0;
    int n = int(gl_FragCoord.x) & 7;
    for (int k = 0; k < n + 4; k++) {
        a0 = a0 * a7 + 0.37;
        a1 = a1 * a8 + 0.37;
        a2 = a2 * a9 + 0.37;
        a3 = a3 * a10 + 0.37;
        a4 = a4 * a11 + 0.37;
        a5 = a5 * a12 + 0.37;
        a6 = a6 * a13 + 0.37;
        a7 = a7 * a14 + 0.37;
        a8 = a8 * a15 + 0.37;
        a9 = a9 * a16 + 0.37;
        a10 = a10 * a17 + 0.37;
        a11 = a11 * a18 + 0.37;
        a12 = a12 * a19 + 0.37;
        a13 = a13 * a20 + 0.37;
        a14 = a14 * a21 + 0.37;
        a15 = a15 * a22 + 0.37;
        a16 = a16 * a23 + 0.37;
        a17 = a17 * a24 + 0.37;
        a18 = a18 * a25 + 0.37;
        a19 = a19 * a26 + 0.37;
        a20 = a20 * a27 + 0.37;
        a21 = a21 * a28 + 0.37;
        a22 = a22 * a29 + 0.37;
        a23 = a23 * a30 + 0.37;
        a24 = a24 * a31 + 0.37;
        a25 = a25 * a32 + 0.37;
        a26 = a26 * a33 + 0.37;
        a27 = a27 * a34 + 0.37;
        a28 = a28 * a35 + 0.37;
        a29 = a29 * a36 + 0.37;
        a30 = a30 * a37 + 0.37;
        a31 = a31 * a38 + 0.37;
        a32 = a32 * a39 + 0.37;
        a33 = a33 * a40 + 0.37;
        a34 = a34 * a41 + 0.37;
        a35 = a35 * a42 + 0.37;
        a36 = a36 * a43 + 0.37;
        a37 = a37 * a44 + 0.37;
        a38 = a38 * a45 + 0.37;
        a39 = a39 * a46 + 0.37;
        a40 = a40 * a47 + 0.37;
        a41 = a41 * a0 + 0.37;
        a42 = a42 * a1 + 0.37;
        a43 = a43 * a2 + 0.37;
        a44 = a44 * a3 + 0.37;
        a45 = a45 * a4 + 0.37;
        a46 = a46 * a5 + 0.37;
        a47 = a47 * a6 + 0.37;
        s += a0;
    }
    return s + a0 * 0.0 + a1 * 1.0 + a2 * 2.0 + a3 * 3.0 + a4 * 4.0 + a5 * 5.0 + a6 * 6.0 + a7 * 7.0 + a8 * 8.0 + a9 * 9.0 + a10 * 10.0 + a11 * 11.0 + a12 * 12.0 + a13 * 13.0 + a14 * 14.0 + a15 * 15.0 + a16 * 16.0 + a17 * 17.0 + a18 * 18.0 + a19 * 19.0 + a20 * 20.0 + a21 * 21.0 + a22 * 22.0 + a23 * 23.0 + a24 * 24.0 + a25 * 25.0 + a26 * 26.0 + a27 * 27.0 + a28 * 28.0 + a29 * 29.0 + a30 * 30.0 + a31 * 31.0 + a32 * 32.0 + a33 * 33.0 + a34 * 34.0 + a35 * 35.0 + a36 * 36.0 + a37 * 37.0 + a38 * 38.0 + a39 * 39.0 + a40 * 40.0 + a41 * 41.0 + a42 * 42.0 + a43 * 43.0 + a44 * 44.0 + a45 * 45.0 + a46 * 46.0 + a47 * 47.0;
}
void main() {
${early}
    vec2 p0 = gl_FragCoord.xy * 0.01;
${first}
    vec4 acc = vec4(heavy(p0));
${use}
    o = acc;
}
`);
}
