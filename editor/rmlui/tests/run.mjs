import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {ensureRmlUi} from '../build.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),native=path.resolve(here,'../../..');
const ui=process.argv.includes('--ui');
const rml=await ensureRmlUi(),name=ui?'ui-test':'render-test',exe=path.join(rml.buildDirectory,name+'.exe');
const zig=path.join(native,'.toolchain/zig/zig.exe');
fs.mkdirSync(rml.buildDirectory,{recursive:true});
const compile=spawnSync(zig,['c++','-target','x86_64-windows-gnu','-std=c++17','-O2','-DNOMINMAX',...rml.includeFlags,'-I'+path.join(rml.sourceRoot,'Source/Core'),'-iquote',path.join(native,'third_party/stb'),path.join(here,name+'.cpp'),...rml.linkInputs,...rml.systemLibraries,'-o',exe],{stdio:'inherit',windowsHide:true});
if(compile.status!==0)process.exit(compile.status??1);
// WARP is the CPU rasterizer: this does not start a competing Vulkan/GPU scene.
const test=spawnSync(exe,ui?[path.join(native,'editor').replaceAll('\\','/'),rml.buildDirectory]:[rml.buildDirectory],{stdio:'inherit',windowsHide:true});
process.exit(test.status??1);
