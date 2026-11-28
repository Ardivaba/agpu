// Check baked world-space texture gutters. Adjacent tiles overlap by 32 texels
// and must agree, so filtering never invents a grid seam on land.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';
import { readTerrainPng } from './terrain-materials.mjs';

const folder=path.join(ROOT,'models/island/ground'),tiles=new Map();
for(const name of fs.readdirSync(folder)){
  const match=/^ground_(\d+)_(\d+)\.png$/.exec(name);if(!match)continue;
  const tile=readTerrainPng(path.join(folder,name));
  if(tile.width!==1024||tile.height!==1024||tile.channels!==3)throw new Error('Invalid ground tile '+name);
  tiles.set(match[1]+'_'+match[2],tile);
}
const result={tiles:tiles.size,adjacentPairs:0,comparedChannels:0,maxDifference:0,seams:[]};
for(const [key,a] of tiles){
  const [x,z]=key.split('_').map(Number);
  for(const [dx,dz] of [[1,0],[0,1]]){
    const next=(x+dx)+'_'+(z+dz),b=tiles.get(next);if(!b)continue;
    let maximum=0;
    for(let along=0;along<1024;along++)for(let across=0;across<32;across++)for(let c=0;c<3;c++){
      const ax=dx?992+across:along,ay=dz?992+across:along;
      const bx=dx?across:along,by=dz?across:along;
      maximum=Math.max(maximum,Math.abs(a.pixels[(ay*1024+ax)*3+c]-b.pixels[(by*1024+bx)*3+c]));
    }
    result.adjacentPairs++;result.comparedChannels+=1024*32*3;result.maxDifference=Math.max(result.maxDifference,maximum);
    if(maximum>1)result.seams.push({a:key,b:next,maximum});
  }
}
if(!tiles.size)throw new Error('No baked terrain material tiles');
console.log(JSON.stringify(result,null,2));
if(result.seams.length)process.exitCode=1;
