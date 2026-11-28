// CPU-only compile and provenance check for the exact Ringgate HUD primitive port. Never launches a GPU/player.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const original=path.join(repo,'examples/ringgate/Code/rg_hud.glsl');
const port=path.join(repo,'examples/island-gs/Code/RinggateHud.gs');
const source=fs.readFileSync(port,'utf8'), reference=fs.readFileSync(original,'utf8');
const glyphs=text=>Array.from(text.matchAll(/if\s*\(\s*c\s*==\s*(\d+)\s*\)\s*return\s+(\d+)\s*;/g),m=>[Number(m[1]),Number(m[2])]);
assert.equal(glyphs(reference).length,38);
assert.deepEqual(glyphs(source),glyphs(reference),'The port must retain every original glyph bitmask, including missing unsupported characters.');

const out=path.join(repo,'tests/out/ringgate-hud'),code=path.join(out,'Code');
fs.mkdirSync(code,{recursive:true});
fs.writeFileSync(path.join(code,'RinggateHud.gs'),source);
fs.writeFileSync(path.join(code,'HudCompileProbe.gs'),`using static Sandbox.Gpu.Glsl;
public sealed class HudCompileProbe : GpuComponent {
 [State] public int GlyphBits;
 [State] public float Coverage;
 protected override void OnUpdate() {
  var p=new Vector2(sin(Time.Now)*.25f,cos(Time.Now)*.125f);
  GlyphBits=RinggateHud.Glyph(65+(int)mod(Time.Now,26f));
  Coverage=RinggateHud.CharPix(p*16f,48)
   +RinggateHud.Label(p,new Vector2(-.2f,0f),.01f,0x54524145,0x48,0,5)
   +RinggateHud.Number(p,Vector2.Zero,.01f,-123.45f,4,2)
   +RinggateHud.HudLine(p.x,.01f)
   +RinggateHud.Seg(p,new Vector2(-.1f,-.1f),new Vector2(.1f,.1f),.01f);
 }
}
`);
fs.writeFileSync(path.join(out,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code'}}));
fs.writeFileSync(path.join(out,'scene.json'),JSON.stringify({schema:1,entities:[{id:1,components:[{type:'HudCompileProbe'}]}]}));
const compiler=path.join(repo,'build/gsharp/gsc.exe');
const compile=spawnSync(compiler,[code,'--out',path.join(out,'compiled'),'--project',out],{windowsHide:true,encoding:'utf8',timeout:120000});
fs.writeFileSync(path.join(out,'compile.log'),(compile.stdout??'')+(compile.stderr??''));
assert.equal(compile.status,0,compile.error?.message??`See ${path.join(out,'compile.log')}`);
const manifest={original,port,glyphs:38,cpuCompilePassed:true,gpuRun:false,
 sourceSha256:crypto.createHash('sha256').update(source).digest('hex'),
 referenceSha256:crypto.createHash('sha256').update(reference).digest('hex')};
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('PASS: all 38 Ringgate glyph masks match; six GSharp HUD primitives CPU-compiled. No GPU launched.');
