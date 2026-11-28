#!/usr/bin/env node
// Links the same focused GPU regression against a selected private native build. Never installs binaries.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const native=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const option=name=>{const at=process.argv.indexOf(name);return at<0?undefined:process.argv[at+1];};
const build=path.resolve(option('--build')||path.join(native,'build'));
const out=path.resolve(option('--out')||path.join(native,'tests/out/uploadring/gpu'));
const fixture=path.join(out,'project'),tools=path.join(native,'.toolchain');
fs.mkdirSync(fixture,{recursive:true});
fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({
    renderpass:[{type:'image',name:'Image',code:'void mainImage(out vec4 color, in vec2 pixel) { color = pixel.x < iResolution.x * 0.5 ? vec4(1,0,0,1) : vec4(0,0,1,1); }'}],
    sgpu:{state:{bytes:30000*8*4},tickRate:60,tickCatchup:64,tickBacklog:0}
}));
const zig=path.join(tools,'zig/zig.exe'),obj=path.join(out,'uploadring_test.o'),exe=path.join(out,'uploadring_test.exe');
const flags=JSON.parse(fs.readFileSync(path.join(build,'obj/src/game/program.o.flags'),'utf8')).filter(f=>f!=='-Werror');
const log=path.join(out,'run.log');fs.writeFileSync(log,'');
function run(command,args,extra={}) {
    const r=spawnSync(command,args,{windowsHide:true,encoding:'utf8',timeout:240000,...extra});
    fs.appendFileSync(log,(r.stdout||'')+(r.stderr||'')); process.stdout.write(r.stdout||'');process.stderr.write(r.stderr||'');
    return r;
}
const source=path.join(native,'tests/uploadring/uploadring_test.c');
assert.equal(run(zig,['cc',...flags,'-c',source,'-o',obj]).status,0,'compile test');
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
const objects=walk(path.join(build,'obj')).filter(f=>f.endsWith('.o')&&!f.includes(path.sep+'player'+path.sep));
assert.equal(run(zig,['cc','-target','x86_64-windows-gnu','-g','-o',exe,obj,...objects,'-luser32','-lgdi32','-lws2_32','-lwinmm','-lole32','-lshell32']).status,0,'link test');
if(process.argv.includes('--build-only')) {console.log('Built without GPU work: '+exe);process.exit(0);}
const guard=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});
assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU lane occupied');
const r=run(exe,[tools,fixture],{env:{...process.env,VK_ADD_LAYER_PATH:path.join(tools,'vvl')}});
const match=r.stdout?.match(/UPLOAD_RING_GPU (\{[^\n]+\})/);
assert(match,'GPU test did not produce final result');
const result=JSON.parse(match[1]);fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({build,...result},null,2));
assert.equal(result.validationErrors,0,'Vulkan validation errors');
if(process.argv.includes('--expect-overflow')) {
    assert.equal(result.otherFailures,0);assert(result.uniformMismatches>0,'old uniform overflow not reproduced');assert(result.imageFailures>0,'old presentation corruption not reproduced');
    console.log('Expected old upload overflow reproduced.');
} else assert.equal(r.status,0,'upload-ring regression');
