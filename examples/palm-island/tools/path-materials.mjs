import fs from 'node:fs';
import path from 'node:path';
import { readTerrainPng, writeTerrainPng } from './terrain-materials.mjs';

// All path surfaces retain owned Synty textures. The road atlas includes a small
// colour-swatch strip that belongs to mesh UV islands, not a repeating road.
// Crop that strip before tiling so no coloured stripe appears every three metres.
export function roadTexture(root){
  const source=path.join(root,'models/palmcity/textures/road_grey_01.png');
  const relative='models/island/ground/road-surface.png',file=path.join(root,relative);
  if(!fs.existsSync(file)||fs.statSync(file).mtimeMs<fs.statSync(source).mtimeMs){
    const image=readTerrainPng(source),pixels=Buffer.alloc(1024*1024*3);
    for(let y=0;y<1024;y++)for(let x=0;x<1024;x++){
      const sx=Math.floor(x/1024*image.width),sy=Math.floor(y/1024*Math.floor(image.height*.98));
      for(let k=0;k<3;k++)pixels[(y*1024+x)*3+k]=image.pixels[(sy*image.width+sx)*image.channels+k];
    }
    fs.mkdirSync(path.dirname(file),{recursive:true});writeTerrainPng(file,pixels);
  }
  return relative;
}
export function pathMaterial(root,name,color){
  if(/road|estate approach|cart bay/i.test(name))return {texture:roadTexture(root),color:[.85,.86,.86,1],roughness:.96};
  if(/arrival drive|harbour approach/i.test(name))return {texture:'models/palmcity/textures/concrete_triplaner_01.png',color,roughness:.95};
  return {texture:'models/palmcity/textures/sand_01.png',color:name==='South Beach access walk'?[.68,.72,.76,1]:[.82,.86,.90,1],roughness:.98};
}
