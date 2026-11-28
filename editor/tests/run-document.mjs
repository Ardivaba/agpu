// Reproducible persistence tests; all fixtures and binaries stay in build.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const build=path.join(root,'build');fs.mkdirSync(build,{recursive:true});
const zig=path.join(root,'.toolchain/zig',process.platform==='win32'?'zig.exe':'zig');
const target=process.platform==='win32'?['-target','x86_64-windows-gnu']:[];
function run(command,args){const r=spawnSync(command,args,{cwd:root,stdio:'inherit'});if(r.error)throw r.error;if(r.status!==0)process.exit(r.status||1);}
run(process.execPath,[path.join(root,'editor/tests/authoring_test.mjs')]);
run(zig,['cc',...target,'-c','third_party/cjson/cJSON.c','-o',path.join(build,'editor_test_cjson.o')]);
const executable=path.join(build,'editor_document_test'+(process.platform==='win32'?'.exe':''));
run(zig,['c++',...target,'-std=c++17','-DNOMINMAX','-Ieditor','-iquote','third_party/cjson','editor/editor_document.cpp','editor/tests/document_test.cpp',path.join(build,'editor_test_cjson.o'),'-o',executable]);
const fixture=fs.mkdtempSync(path.join(build,'editor-document-fixture-'));
run(executable,[fixture]);
console.log('Document test fixture:',fixture);
