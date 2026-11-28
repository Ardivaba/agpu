// CPU-only tests of the exact helpers compiled into the contextual builder.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const source=fs.readFileSync(path.join(repo,'editor/game_editor.cpp'),'utf8');
const begin=source.indexOf('struct SurfaceVector '),end=source.indexOf('struct WorldBuilder ',begin);
const search=source.match(/^static int assetSearchScore\([^\n]+/m)?.[0];
if(begin<0||end<0||!search)throw Error('Builder helpers changed; update the CPU harness boundaries.');
const folder=path.join(repo,'build/editor/builder-math');fs.mkdirSync(folder,{recursive:true});
const test=path.join(folder,'test.cpp'),binary=path.join(folder,'test.exe');
fs.writeFileSync(test,`#include <algorithm>
#include <array>
#include <cmath>
#include <sstream>
#include <string>
#include <cstdio>
#include <cstdlib>
${source.slice(begin,end)}
${search}
void require(bool good,const char*label){if(!good){fprintf(stderr,"FAIL: %s\\n",label);std::exit(1);}}
bool close(SurfaceVector a,SurfaceVector b){auto d=a-b;return surfaceDot(d,d)<1e-8f;}
int main(){
 auto turn=surfaceAlignment({0,0,1},{1,0,0});
 require(close(surfaceRotate(turn,{0,0,1}),{1,0,0}),"clock front follows perpendicular wall");
 require(close(surfaceRotate(turn,{0,1,0}),{0,1,0}),"clock remains upright on perpendicular wall");
 auto opposite=surfaceAlignment({0,0,1},{0,0,-1});
 require(close(surfaceRotate(opposite,{0,0,1}),{0,0,-1}),"clock follows opposite wall");
 require(close(surfaceRotate(opposite,{0,1,0}),{0,1,0}),"clock remains upright on opposite wall");
 auto slope=surfaceUnit({.2f,1,.3f});
 require(close(surfaceRotate(surfaceAlignment({0,1,0},slope),{0,1,0}),slope),"ground mounting follows a slope");
 for(auto n:std::array<SurfaceVector,6>{{{0,1,0},{0,-1,0},{1,0,0},{-1,0,0},{0,0,1},{0,0,-1}}}){
  auto q=surfaceAlignment({0,1,0},n);float norm=0;for(auto a:q){require(std::isfinite(a),"finite quaternion");norm+=a*a;}
  require(std::abs(norm-1)<1e-5f,"unit quaternion");require(close(surfaceRotate(q,{0,1,0}),n),"all principal mounting normals");
 }
 require(assetSearchScore("wall clock","office wall clock props")>=0,"multiword asset matching");
 require(assetSearchScore("wcl","wall clock")>=0,"abbreviated subsequence matching");
 require(assetSearchScore("boat clock","wall clock props")==-1,"every search token must match");
 require(assetSearchScore("clock","clock")<assetSearchScore("clock","prop wall clock"),"prefix ranks before later matches");
 require(assetSearchScore("clock","clock")<assetSearchScore("clock","cold local oak clock"),"exact contiguous result ranks first");
 puts("Builder surface orientation and fuzzy search: PASS");
}
`);
execFileSync(path.join(repo,'.toolchain/zig/zig.exe'),['c++','-target','x86_64-windows-gnu','-std=c++17','-O2',test,'-o',binary],{cwd:repo,windowsHide:true,stdio:'inherit'});
execFileSync(binary,[],{cwd:repo,windowsHide:true,stdio:'inherit'});
