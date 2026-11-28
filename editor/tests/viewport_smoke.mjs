// Native rendering + Win32 input integration; generated probes never touch project files.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const native=repo, zig=path.join(native,'.toolchain/zig/zig.exe');
const args=process.argv.slice(2), input=args.includes('--input');
const project=path.resolve(args.find(a=>!a.startsWith('--'))||path.join(native,'examples/palm-island/project.json'));
const output=path.join(native,'build',input?'editor-viewport-input':'editor-viewport-smoke');
const testRuntime=path.join(native,'build/editor-viewport-test-runtime');fs.mkdirSync(testRuntime,{recursive:true});
const object=path.join(native,'build/viewport_cjson.o'),exe=path.join(testRuntime,'viewport-smoke.exe');
fs.copyFileSync(path.join(native,'build/sgpu.dll'),path.join(testRuntime,'sgpu.dll'));
const run=(program,argv,env=process.env)=>{const result=spawnSync(program,argv,{cwd:repo,env,windowsHide:true,stdio:'inherit'});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status||1);};
run(zig,['cc','-target','x86_64-windows-gnu','-O2','-c',path.join(native,'third_party/cjson/cJSON.c'),'-o',object]);
run(zig,['c++','-target','x86_64-windows-gnu','-std=c++17','-O2','-DNOMINMAX','-I'+path.join(native,'editor'),'-I'+path.join(native,'include'),'-iquote',path.join(native,'third_party/cjson'),...['editor/tests/viewport_smoke.cpp','editor/editor_viewport.cpp','editor/editor_document.cpp','editor/editor_controller.cpp'].map(p=>path.join(native,p)),object,path.join(native,'build/sgpu.lib'),'-luser32','-lgdi32','-lole32','-o',exe]);
const env={...process.env,SGPU_PROGRESSIVE:'0',SGPU_KERNEL_INDIRECT:'1',SGPU_COMPILE_O_BUDGET_MS:'0'};
// Match the existing Palm Island launcher, while honoring an explicitly configured compiler.
if(!env.SGPU_GSC&&fs.existsSync('C:/w/gsc-skin/gsc.exe'))env.SGPU_GSC='C:/w/gsc-skin/gsc.exe';
run(exe,[project,repo,output,...(input?['--input']:[])],env);
console.log('Viewport report and captures: '+output);
