// Pinned, hash-checked RmlUi + FreeType bootstrap. Uses the repo's Zig; no CMake.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const native=path.resolve(here,'../..');
const cache=path.join(native,'.toolchain/rmlui');
const output=path.join(native,'build/editor/rmlui');
const zig=path.join(native,'.toolchain/zig/zig.exe');
const packages=[
  {name:'RmlUi',version:'6.3',directory:'RmlUi-6.3',archive:'rmlui-6.3.tar.gz',url:'https://codeload.github.com/mikke89/RmlUi/tar.gz/refs/tags/6.3',sha256:'d977298bb6147610e5984d5db85ddf284020d655a8713913f6982074f1dbdede'},
  {name:'FreeType',version:'2.13.3',directory:'freetype-VER-2-13-3',archive:'freetype-2.13.3.tar.gz',url:'https://codeload.github.com/freetype/freetype/tar.gz/refs/tags/VER-2-13-3',sha256:'bc5c898e4756d373e0d991bab053036c5eb2aa7c0d5c67e8662ddc6da40c4103'},
];
const stamp=p=>{try{return fs.statSync(p).mtimeMs;}catch{return 0;}};
function files(dir,extension){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name),extension):e.name.endsWith(extension)?[path.join(dir,e.name)]:[]);}
function run(exe,args){return new Promise((resolve,reject)=>{const child=spawn(exe,args,{cwd:here,windowsHide:true,stdio:'inherit'});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error(`${path.basename(exe)} failed (${code})`)));});}
async function bootstrap(pkg){
  fs.mkdirSync(cache,{recursive:true});const archive=path.join(cache,pkg.archive);
  if(!fs.existsSync(archive)){
    console.log(`Downloading ${pkg.name} ${pkg.version}`);const response=await fetch(pkg.url);if(!response.ok)throw Error(`${pkg.url}: HTTP ${response.status}`);
    const data=Buffer.from(await response.arrayBuffer());
    if(crypto.createHash('sha256').update(data).digest('hex')!==pkg.sha256)throw Error(`${pkg.name}: archive hash mismatch`);
    const temp=archive+`.${process.pid}.tmp`;fs.writeFileSync(temp,data);fs.renameSync(temp,archive);
  }
  if(crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex')!==pkg.sha256)throw Error(`${archive}: archive hash mismatch; remove this archive and retry`);
  const root=path.join(cache,pkg.directory),marker=path.join(root,'.sgpu-source-sha256');
  if(!fs.existsSync(marker)||fs.readFileSync(marker,'utf8').trim()!==pkg.sha256){await run('tar',['-xf',archive,'-C',cache]);fs.writeFileSync(marker,pkg.sha256+'\n');}
  return root;
}

export async function ensureRmlUi(){
  if(!fs.existsSync(zig))throw Error('Missing Zig: bootstrap the native toolchain first.');
  // Sequential extraction avoids competing writes when bootstrapping.
  const rml=await bootstrap(packages[0]),ft=await bootstrap(packages[1]);
  fs.mkdirSync(output,{recursive:true});
  const includeFlags=['-DRMLUI_STATIC_LIB','-DNDEBUG','-I'+path.join(rml,'Include'),'-I'+path.join(rml,'Backends'),'-I'+here];
  const cxxFlags=['-target','x86_64-windows-gnu','-std=c++17','-O2','-DNOMINMAX','-D_CRT_SECURE_NO_WARNINGS','-DWIN32_LEAN_AND_MEAN',...includeFlags,'-DRMLUI_FONT_ENGINE_FREETYPE','-DRMLUI_VERSION="6.3"','-I'+path.join(ft,'include'),'-iquote',path.join(native,'third_party/stb')];
  const coreSources=files(path.join(rml,'Source/Core'),'.cpp');
  const backendSources=['RmlUi_Renderer_DX11.cpp','RmlUi_Platform_Win32.cpp'].map(f=>path.join(rml,'Backends',f));
  // Same module list as FreeType's release CMakeLists, with its platform system/debug source.
  const ftCmake=fs.readFileSync(path.join(ft,'CMakeLists.txt'),'utf8');
  const ftSources=[...ftCmake.match(/set\(BASE_SRCS\s+([\s\S]*?)\n\)/)[1].matchAll(/src\/[^\s]+\.c/g)].map(m=>path.join(ft,m[0]));
  ftSources.push(path.join(ft,'builds/windows/ftsystem.c'),path.join(ft,'builds/windows/ftdebug.c'));
  const units=[...coreSources,...backendSources,path.join(here,'renderer.cpp')].map(src=>({src,flags:['c++',...cxxFlags]}));
  units.push(...ftSources.map(src=>({src,flags:['cc','-target','x86_64-windows-gnu','-O2','-DNDEBUG','-DFT2_BUILD_LIBRARY','-I'+path.join(ft,'include')]})));
  // Upstream headers are immutable under the verified version pin. Only the
  // adapter depends on renderer.h; unrelated capture/test headers must not
  // invalidate every Core and FreeType object.
  const adapterHeaderStamp=stamp(path.join(here,'renderer.h'));
  const flagsPath=path.join(output,'compile-flags.json');
  const flagsSignature=JSON.stringify({packages:packages.map(p=>p.sha256),cxxFlags,ftFlags:units[units.length-1].flags});
  const changedFlags=fs.existsSync(flagsPath)&&fs.readFileSync(flagsPath,'utf8')!==flagsSignature;
  for(const u of units)u.obj=path.join(output,crypto.createHash('sha1').update(u.src).digest('hex')+'.o');
  let index=0,built=0;
  await Promise.all(Array.from({length:4},async()=>{while(index<units.length){const u=units[index++];const dependencyStamp=u.src===path.join(here,'renderer.cpp')?adapterHeaderStamp:0;if(!changedFlags&&stamp(u.obj)>Math.max(stamp(u.src),dependencyStamp))continue;console.log('rmlui:',path.basename(u.src));await run(zig,[...u.flags,'-c',u.src,'-o',u.obj]);built++;}}));
  const library=path.join(output,'rmlui-editor.a');
  if(built||!fs.existsSync(library)){
    // Recreate the archive so removed source units cannot survive incremental builds.
    const temp=library+`.${process.pid}.tmp`;await run(zig,['ar','rcs',temp,...units.map(u=>u.obj)]);fs.renameSync(temp,library);
  }
  fs.writeFileSync(flagsPath,flagsSignature);
  const compilerLib=path.join(output,'d3dcompiler.lib');
  if(!fs.existsSync(compilerLib)){
    const def=path.join(output,'d3dcompiler.def');fs.writeFileSync(def,'LIBRARY d3dcompiler_47.dll\nEXPORTS\nD3DCompile\n');await run(zig,['dlltool','-m','i386:x86-64','-d',def,'-l',compilerLib]);
  }
  const result={includeFlags,linkInputs:[library,compilerLib],systemLibraries:['-ld3d11','-ldxgi','-luser32','-lgdi32','-limm32','-lole32'],sourceRoot:rml,fontSourceRoot:ft,library,buildDirectory:output};
  fs.writeFileSync(path.join(output,'integration.json'),JSON.stringify(result,null,2)+'\n');
  console.log(`RmlUi 6.3 ready (${built} compiled units): ${library}`);return result;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await ensureRmlUi();
