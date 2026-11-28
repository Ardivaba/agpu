// Production attach/configure regression. No Vulkan context, runtime or GPU process is opened.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const out=path.join(root,'tests/out/virtualgeometry/residency-cpu');
const option=process.argv.indexOf('--build');
const build=path.resolve(option<0?path.join(root,'tests/out/virtualgeometry/runtime-build'):process.argv[option+1]);
fs.mkdirSync(out,{recursive:true});
function run(exe,args) {
  const result=spawnSync(exe,args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:4*1024*1024});
  process.stdout.write((result.stdout??'')+(result.stderr??''));
  if(result.status!==0) process.exit(result.status??1);
}
const input=path.join(out,'triangle.json'),asset=path.join(out,'triangle.sgvg'),bad=path.join(out,'bad-root.sgvg');
const fixture=JSON.stringify({vertices:[0,0,0,0,1,0,0,0,1,0,0,0,1,0,1,0,0,0,1,0,1,0,0,1],indices:[0,2,1],submeshes:[{firstIndex:0,indexCount:3,material:0}],preserveTopology:true});
if(!fs.existsSync(asset)||!fs.existsSync(input)||fs.readFileSync(input,'utf8')!==fixture) {
  fs.writeFileSync(input,fixture);
  run(process.execPath,['tools/virtual-geometry/build.mjs',input,asset]);
}
const bytes=fs.readFileSync(asset);bytes[Number(bytes.readBigUInt64LE(144))+13]^=128;fs.writeFileSync(bad,bytes);
const stable=path.join(out,'stable-generation.sgvg');fs.copyFileSync(asset,stable);
const exe=path.join(out,'residency-cpu.exe');
const zig=path.join(root,'.toolchain/zig/zig.exe'),object=path.join(out,'residency-cpu.o');
const flags=JSON.parse(fs.readFileSync(path.join(build,'obj/src/game/program.o.flags'),'utf8')).filter(f=>f!=='-Werror');
run(zig,['cc',...flags,'-c','tests/virtualgeometry/residency-cpu.c','-o',object]);
const walk=folder=>fs.readdirSync(folder,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(folder,e.name)):[path.join(folder,e.name)]);
const objects=walk(path.join(build,'obj')).filter(p=>p.endsWith('.o')&&!p.includes(path.sep+'player'+path.sep)&&!p.endsWith(path.sep+'scene_vg.o'));
run(zig,['cc','-target','x86_64-windows-gnu','-o',exe,object,...objects,'-luser32','-lgdi32','-lws2_32','-lwinmm','-lole32','-lshell32']);
run(exe,[stable,bad]);
