// Production diagnostic snapshot/ABI regression. Never opens a Vulkan context or runs GPU work.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const out=path.join(root,'tests/out/virtualgeometry/diagnostics-cpu');
const option=process.argv.indexOf('--build');
const build=path.resolve(option<0?path.join(root,'tests/out/virtualgeometry/runtime-build'):process.argv[option+1]);
fs.mkdirSync(out,{recursive:true});
function run(exe,args) {
  const result=spawnSync(exe,args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:4*1024*1024});
  process.stdout.write((result.stdout??'')+(result.stderr??''));
  if(result.status!==0) process.exit(result.status??1);
}
const zig=path.join(root,'.toolchain/zig/zig.exe');
const object=path.join(out,'diagnostics-cpu.o'),exe=path.join(out,'diagnostics-cpu.exe');
const flags=JSON.parse(fs.readFileSync(path.join(build,'obj/src/game/program.o.flags'),'utf8'));
run(zig,['cc',...flags,'-c','tests/virtualgeometry/diagnostics-cpu.c','-o',object]);
const walk=folder=>fs.readdirSync(folder,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(folder,e.name)):[path.join(folder,e.name)]);
const objects=walk(path.join(build,'obj')).filter(p=>p.endsWith('.o')&&!p.includes(path.sep+'player'+path.sep)&&!p.endsWith(path.sep+'scene_vg.o'));
run(zig,['cc','-target','x86_64-windows-gnu','-o',exe,object,...objects,'-luser32','-lgdi32','-lws2_32','-lwinmm','-lole32','-lshell32']);
run(exe,[]);
