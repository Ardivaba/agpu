// Standalone CPU editor; native Vulkan runtime remains in sgpu.dll.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
const root=path.dirname(fileURLToPath(import.meta.url)),native=path.resolve(root,'..'),repo=native;
const zig=path.join(native,'.toolchain/zig/zig.exe'),build=path.join(native,'build/editor'),bin=path.join(repo,'build');
const args=process.argv.slice(2),release=args.includes('--release');
fs.mkdirSync(build,{recursive:true});
const vendor=path.join(root,'third_party/imgui');
const sources=['main.cpp','editor_document.cpp','editor_assets.cpp','editor_viewport.cpp','editor_controller.cpp',
  'third_party/imgui/imgui.cpp','third_party/imgui/imgui_draw.cpp','third_party/imgui/imgui_tables.cpp','third_party/imgui/imgui_widgets.cpp',
  'third_party/imgui/backends/imgui_impl_win32.cpp','third_party/imgui/backends/imgui_impl_dx11.cpp'].map(f=>path.join(root,f));
const includes=[root,path.join(native,'include'),vendor,path.join(vendor,'backends')].map(p=>'-I'+p).concat(['-iquote',path.join(native,'third_party/cjson'),'-iquote',path.join(native,'third_party/stb')]);
const flags=['-target','x86_64-windows-gnu','-std=c++17','-O2',...(release?[]:['-g']),'-DNOMINMAX','-D_CRT_SECURE_NO_WARNINGS','-DWIN32_LEAN_AND_MEAN',...includes];
const stamp=p=>{try{return fs.statSync(p).mtimeMs;}catch{return 0;}};
function run(argv){return new Promise(resolve=>{const p=spawn(zig,argv,{cwd:root,windowsHide:true,stdio:'inherit'});p.on('error',()=>resolve(1));p.on('exit',c=>resolve(c??1));});}
const headerNewest=Math.max(...fs.readdirSync(root).filter(f=>f.endsWith('.h')).map(f=>stamp(path.join(root,f))),stamp(path.join(native,'include/sgpu.h')));
const units=sources.map(src=>({src,obj:path.join(build,path.relative(root,src).replace(/[\\/]/g,'_')+'.o')}));
let next=0,failed=false,built=0;
await Promise.all(Array.from({length:4},async()=>{while(next<units.length){const u=units[next++];if(stamp(u.obj)>Math.max(stamp(u.src),headerNewest,stamp(fileURLToPath(import.meta.url))))continue;console.log('editor:',path.relative(root,u.src));if(await run(['c++',...flags,'-c',u.src,'-o',u.obj]))failed=true;else built++;}}));
const cjson=path.join(build,'cJSON.o'),csrc=path.join(native,'third_party/cjson/cJSON.c');
if(stamp(cjson)<Math.max(stamp(csrc),stamp(fileURLToPath(import.meta.url)))){if(await run(['cc','-target','x86_64-windows-gnu','-O2','-c',csrc,'-o',cjson]))failed=true;else built++;}
if(failed)process.exit(1);
const implib=path.join(native,'build/sgpu.lib'),exe=path.join(build,'sgpu-editor.exe');
if(!fs.existsSync(implib))throw Error('Build the native runtime first: node build.mjs');
// Zig's Windows import set omits d3dcompiler. ImGui uses the OS-shipped compiler.
const compilerDef=path.join(build,'d3dcompiler.def'),compilerLib=path.join(build,'d3dcompiler.lib');
if(!fs.existsSync(compilerLib)){
  fs.writeFileSync(compilerDef,'LIBRARY d3dcompiler_47.dll\nEXPORTS\nD3DCompile\n');
  if(await run(['dlltool','-m','i386:x86-64','-d',compilerDef,'-l',compilerLib]))process.exit(1);
}
const compositionDef=path.join(build,'dcomp.def'),compositionLib=path.join(build,'dcomp.lib');
if(!fs.existsSync(compositionLib)){
  fs.writeFileSync(compositionDef,'LIBRARY dcomp.dll\nEXPORTS\nDCompositionCreateDevice\n');
  if(await run(['dlltool','-m','i386:x86-64','-d',compositionDef,'-l',compositionLib]))process.exit(1);
}
if(built||stamp(exe)<stamp(implib)){
  const code=await run(['c++','-target','x86_64-windows-gnu',...(release?['-s']:['-g']),'-o',exe,...units.map(u=>u.obj),cjson,implib,compilerLib,compositionLib,
    '-luser32','-lgdi32','-ld3d11','-ldxgi','-ldwmapi','-lshell32','-lole32','-lcomdlg32','-lwindowscodecs','-lwinmm']);
  if(code)process.exit(code);
}
if(!args.includes('--no-copy')){fs.mkdirSync(bin,{recursive:true});fs.copyFileSync(exe,path.join(bin,'sgpu-editor.exe'));}
console.log('Editor built: '+exe);
