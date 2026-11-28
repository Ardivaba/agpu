import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const build=path.join(repo,'build/editor');fs.mkdirSync(build,{recursive:true});
const exe=path.join(build,'pointer-test.exe');
for(const [cmd,args]of [[path.join(repo,'.toolchain/zig/zig.exe'),['c++','-std=c++17','-O2','-Ieditor','editor/tests/pointer_test.cpp','-o',exe]],[exe,[]]]){
    const result=spawnSync(cmd,args,{cwd:repo,stdio:'inherit',windowsHide:true});
    if(result.error)throw result.error;
    if(result.status!==0)process.exit(result.status||1);
}
