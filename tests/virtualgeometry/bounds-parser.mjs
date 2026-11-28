#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const out=path.join(root,'tests/out/virtualgeometry/selector'); fs.mkdirSync(out,{recursive:true});
const exe=path.join(out,'bounds-parser.exe');
const args=['cc','-target','x86_64-windows-gnu','-std=c11','-O1','-Wall','-Wno-comment','-D_CRT_SECURE_NO_WARNINGS','-DNOMINMAX',
  ...['include','src','src/core','third_party/volk','third_party/cjson','.toolchain/vulkan-headers/include'].map(x=>'-I'+x),
  'tests/virtualgeometry/bounds-parser.c','src/components/comp_parse.c','src/components/comp_codegen.c',
  'src/core/files.c','third_party/cjson/cJSON.c','-o',exe];
const glslang=path.join(root,'.toolchain/glslang/bin/glslang.exe');
function run(command,commandArgs) {
  const r=spawnSync(command,commandArgs,{cwd:root,encoding:'utf8',windowsHide:true});
  process.stdout.write((r.stdout||'')+(r.stderr||'')); if(r.status!==0) process.exit(r.status||1);
}
run(path.join(root,'.toolchain/zig/zig.exe'),args); run(exe,[out]);
// st_pass_source expands engine includes once per basename BEFORE invoking glslang, even inside inactive
// preprocessor branches. Testing only glslang's own preprocessor misses empty repeated field-list includes.
function expandEngineIncludes(source,from,seen=new Set()) {
  return source.replace(/^\s*#include\s+"([^"]+)"[^\r\n]*$/gm,(_,relative)=>{
    const key=path.basename(relative).toLowerCase(); if(seen.has(key)) return '';
    seen.add(key);
    const adjacent=path.resolve(path.dirname(from),relative);
    const file=fs.existsSync(adjacent)?adjacent:path.join(root,'shaders',relative);
    return expandEngineIncludes(fs.readFileSync(file,'utf8'),file,seen);
  });
}
for(const file of ['component-select.comp','component-depth.frag','component-vertex.vert']) {
  const input=path.join(out,file),expanded=path.join(out,'expanded-'+file);
  fs.writeFileSync(expanded,expandEngineIncludes(fs.readFileSync(input,'utf8'),input));
  run(glslang,['-V','--target-env','vulkan1.3','-Ishaders',input,'-o',input+'.spv']);
  run(glslang,['-V','--target-env','vulkan1.3',expanded,'-o',expanded+'.spv']);
}
