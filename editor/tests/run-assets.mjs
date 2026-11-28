import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const native=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const build=path.join(native,'build/editor');fs.mkdirSync(build,{recursive:true});
const zig=path.join(native,'.toolchain/zig/zig.exe');
function run(command,args){const r=spawnSync(command,args,{cwd:native,windowsHide:true,stdio:'inherit'});if(r.error)throw r.error;if(r.status!==0)process.exit(r.status||1);}
run(zig,['cc','-target','x86_64-windows-gnu','-c','third_party/cjson/cJSON.c','-o',path.join(build,'assets-test-cjson.o')]);
const exe=path.join(build,'assets-test.exe');
run(zig,['c++','-target','x86_64-windows-gnu','-std=c++17','-DNOMINMAX','-Ieditor','-iquote','third_party/cjson','editor/editor_document.cpp','editor/editor_assets.cpp','editor/tests/assets_test.cpp',path.join(build,'assets-test-cjson.o'),'-o',exe]);
run(exe,[fs.mkdtempSync(path.join(build,'assets-fixture-'))]);
