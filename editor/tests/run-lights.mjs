// Pure authoring tests. No window, GPU, source-project writes or shader compiler.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const native=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const build=path.join(native,'build');fs.mkdirSync(build,{recursive:true});
const zig=path.join(native,'.toolchain/zig',process.platform==='win32'?'zig.exe':'zig');
const target=process.platform==='win32'?['-target','x86_64-windows-gnu']:[];
const run=(program,args)=>{const r=spawnSync(program,args,{cwd:native,stdio:'inherit',windowsHide:true});if(r.error)throw r.error;if(r.status!==0)process.exit(r.status||1);};
const object=path.join(build,'lights_cjson.o'),exe=path.join(build,'editor-lights-test'+(process.platform==='win32'?'.exe':''));
run(zig,['cc',...target,'-c','third_party/cjson/cJSON.c','-o',object]);
run(zig,['c++',...target,'-std=c++17','-DNOMINMAX','-Ieditor','-iquote','third_party/cjson','editor/editor_document.cpp','editor/editor_lights.cpp','editor/tests/lights_test.cpp',object,'-o',exe]);
const fixture=fs.mkdtempSync(path.join(build,'editor-lights-fixture-'));run(exe,[fixture]);console.log('Light test fixture: '+fixture);
