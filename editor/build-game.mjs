// Contextual RmlUi frontend. The ImGui editor retains its separate build target.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {ensureRmlUi} from './rmlui/build.mjs';
const root=path.dirname(fileURLToPath(import.meta.url)),native=path.resolve(root,'..'),repo=native;
const build=path.join(native,'build/editor/game-ui'),bin=path.join(repo,'build');
const zig=path.join(native,'.toolchain/zig/zig.exe');
const rml=await ensureRmlUi();fs.mkdirSync(build,{recursive:true});
const sources=['game_editor.cpp','editor_document.cpp','editor_assets.cpp','editor_controller.cpp','editor_viewport.cpp','rmlui/capture.cpp','recording.cpp','editor_lights.cpp'];
const flags=['-target','x86_64-windows-gnu','-std=c++17','-O2','-g','-DNOMINMAX','-D_CRT_SECURE_NO_WARNINGS','-DWIN32_LEAN_AND_MEAN','-I'+root,'-I'+path.join(native,'include'),'-iquote',path.join(native,'third_party/cjson'),'-iquote',path.join(native,'third_party/stb'),...rml.includeFlags];
const stamp=p=>{try{return fs.statSync(p).mtimeMs;}catch{return 0;}};
const headers=Math.max(...fs.readdirSync(root).filter(f=>f.endsWith('.h')).map(f=>stamp(path.join(root,f))),stamp(path.join(native,'include/sgpu.h')),stamp(fileURLToPath(import.meta.url)));
const run=args=>new Promise((resolve,reject)=>{const proc=spawn(zig,args,{cwd:root,windowsHide:true,stdio:'inherit'});proc.on('error',reject);proc.on('exit',code=>code?reject(Error('Compiler failed '+code)):resolve());});
let index=0;
await Promise.all(Array.from({length:3},async()=>{while(index<sources.length){const source=sources[index++],input=path.join(root,source),output=path.join(build,source.replaceAll('/','_')+'.o');if(stamp(output)>Math.max(stamp(input),headers))continue;console.log('builder:',source);await run(['c++',...flags,'-c',input,'-o',output]);}}));
const cjson=path.join(build,'cJSON.o');if(!stamp(cjson))await run(['cc','-target','x86_64-windows-gnu','-O2','-c',path.join(native,'third_party/cjson/cJSON.c'),'-o',cjson]);
const composition=path.join(build,'dcomp.lib');if(!stamp(composition)){const def=path.join(build,'dcomp.def');fs.writeFileSync(def,'LIBRARY dcomp.dll\nEXPORTS\nDCompositionCreateDevice\n');await run(['dlltool','-m','i386:x86-64','-d',def,'-l',composition]);}
const executable=path.join(build,'sgpu-builder.exe');
await run(['c++','-target','x86_64-windows-gnu','-g','-o',executable,...sources.map(f=>path.join(build,f.replaceAll('/','_')+'.o')),cjson,path.join(native,'build/sgpu.lib'),composition,...rml.linkInputs,...rml.systemLibraries,'-ldwmapi','-lshell32','-lwinmm','-lwindowscodecs']);
if(!process.argv.includes('--no-copy')){fs.mkdirSync(bin,{recursive:true});try{fs.copyFileSync(executable,path.join(bin,'sgpu-builder.exe'));}catch(error){if(error.code!=='EBUSY'&&error.code!=='EPERM')throw error;fs.copyFileSync(executable,path.join(bin,'sgpu-builder-next.exe'));console.log('Current builder is open; staged update for the next shortcut launch.');}}
console.log('RmlUi world builder: '+executable);
