#!/usr/bin/env node
// Links a focused readback test against an existing native build; never rebuilds the engine.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),native=path.resolve(here,'../..');
const option=name=>{const at=process.argv.indexOf(name);return at<0?undefined:process.argv[at+1];};
const build=path.resolve(option('--build')||path.join(native,'build'));
const out=path.resolve(option('--out')||path.join(native,'tests/out/meshdraworder'));
const tools=path.join(native,'.toolchain'),fixture=path.join(out,'project'),code=path.join(fixture,'Code');
fs.mkdirSync(code,{recursive:true});
const components=[
 ['AOrderedLate','Order(20), RenderOrder(-60)',[4,.5,.25]],
 ['ZOrderedEarly','Order(-20)',[.25,.5,4]],
 ['ATie','Order(5)',[4,.5,.25]],['ZTie','Order(5)',[.25,4,.5]],
 ['CutoutEarly','RenderOrder(-50)',[4,4,.25]],['OpaqueLate','Order(50)',[.25,.5,4]],
 ['AClaimLate','Order(60)',[4,.5,.25]],['ZClaimEarly','Order(-60)',[4,.25,4]],
];
// Keep the fixture within the engine's eight mesh-hook variants, reusing the ordered pair for the depth case.
for(const stale of ['NearEarly.gs','FarLate.gs']){const file=path.join(code,stale);if(fs.existsSync(file))fs.unlinkSync(file);}
for(const [name,attributes,rgb] of components){
 const claim=name.includes('Claim'),cutout=name==='CutoutEarly';
 fs.writeFileSync(path.join(code,name+'.gs'),`[${attributes}]
public sealed class ${name} : GpuComponent {
 ${claim?'[Property] public GameObject Body { get; set; }':''}
 ${cutout?'[Property] public bool Cutout { get; set; } = true;':''}
 [Draw(${claim?'nameof(Body), ':''}TwoSided = true)]
 Color Paint(in Surface surface) {
 ${cutout?'var local = WorldRotation.Inverse * (surface.Position - WorldPosition);\n var p = new Vector3(-local.y, local.z, -local.x) * .0254f;\n if (Cutout && MathF.Abs(p.x) < .18f && MathF.Abs(p.y) < .18f) Render.Discard();':''}
 return new Color(${rgb.map(x=>x.toFixed(2)+'f').join(', ')}, 1f);
 }
}
`);
}
const entity=(id,x,z,type)=>({id,mesh:'box',material:'custom',position:[x,0,z],components:[{type}]});
const scene={schema:1,camera:{position:[0,0,4],target:[0,0,0],fov:40,near:.1,far:30},
 environment:{ambient:[0,0,0],sky_top:[.02,.03,.04],sky_horizon:[.02,.03,.04],sun:{direction:[0,0,-1],intensity:1,shadows:true},shadows:{distance:8},fog:{density:0}},
 materials:[{name:'custom',color:[0,0,0,1]}],meshes:[{name:'box',primitive:'box',size:[.86,1.1,.2]}],
 entities:[entity(11,-2.2,0,'AOrderedLate'),entity(12,-2.2,0,'ZOrderedEarly'),
 entity(21,-1.1,0,'ATie'),entity(22,-1.1,0,'ZTie'),entity(31,0,.4,'ZOrderedEarly'),entity(32,0,0,'AOrderedLate'),
 entity(41,1.1,.4,'CutoutEarly'),entity(42,1.1,0,'OpaqueLate'),
 {id:51,mesh:'box',material:'custom',position:[2.2,0,0]},
 {id:61,components:[{type:'AClaimLate',Body:51}]},{id:62,components:[{type:'ZClaimEarly',Body:51}]}]};
fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({renderpass:[],sgpu:{scene:'scene.json',components:'Code',tickRate:60}}));
fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(scene));
if(process.argv.includes('--prepare-only')){console.log('Prepared draw-order fixture without GPU work: '+fixture);process.exit(0);}
const flags=JSON.parse(fs.readFileSync(path.join(build,'obj/src/game/program.o.flags'),'utf8')).filter(f=>f!=='-Werror');
const zig=path.join(tools,'zig/zig.exe'),obj=path.join(out,'meshdraworder_test.o'),exe=path.join(out,'meshdraworder_test.exe');
function run(command,args,extra={}){const r=spawnSync(command,args,{windowsHide:true,stdio:'inherit',...extra});assert.equal(r.status,0,command+' exited '+r.status);}
run(zig,['cc',...flags,'-c',path.join(here,'meshdraworder_test.c'),'-o',obj]);
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
const objects=walk(path.join(build,'obj')).filter(f=>f.endsWith('.o')&&!f.includes(path.sep+'player'+path.sep));
run(zig,['cc','-target','x86_64-windows-gnu','-g','-o',exe,obj,...objects,'-luser32','-lgdi32','-lws2_32','-lwinmm','-lole32','-lshell32']);
if(process.argv.includes('--build-only')){console.log('Built draw-order readback fixture; no GPU work: '+exe);process.exit(0);}
const guard=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});
assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU lane occupied.');
run(exe,[tools,fixture,process.argv.includes('--expect-unsorted')?'unsorted':'ordered'],{env:{...process.env,SGPU_GSC:path.resolve(native,'../build/gsharp/gsc.exe'),VK_ADD_LAYER_PATH:path.join(tools,'vvl'),SGPU_KERNEL_INDIRECT:'1'},timeout:240000});
