// Native scene textures are 1024-square and the glTF vertex format has no
// colour/splat weights. Bake spatial blends into 48 m tiles instead of assigning
// entire terrain triangles to sand or grass. These are material textures, not
// lightmaps: every texel receives the same live sun, moon and fixture lighting.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const SIZE=1024,BORDER=16,CELLS=32;
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const smooth=x=>{x=clamp(x);return x*x*(3-2*x);};
const lerp=(a,b,t)=>a+(b-a)*t;
const linear=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const srgb=x=>x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055;
const linearLut=Float32Array.from({length:256},(_,i)=>linear(i/255));
const srgbLut=Uint8Array.from({length:65536},(_,i)=>Math.round(clamp(srgb(i/65535))*255));
function hash(x,z){let n=Math.imul(x,374761393)^Math.imul(z,668265263);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967295;}
function noise(x,z){const a=Math.floor(x),b=Math.floor(z),u=smooth(x-a),v=smooth(z-b);return lerp(lerp(hash(a,b),hash(a+1,b),u),lerp(hash(a,b+1),hash(a+1,b+1),u),v);}
function rect(x,z,cx,cz,hx,hz,blend){return 1-smooth(Math.hypot(Math.max(0,Math.abs(x-cx)-hx),Math.max(0,Math.abs(z-cz)-hz))/blend);}

// Minimal lossless PNG IO for the owned, noninterlaced RGBA textures. Keeping
// this in Node makes scene regeneration independent of an image editor/FFmpeg.
function readPng(file){
  const data=fs.readFileSync(file),width=data.readUInt32BE(16),height=data.readUInt32BE(20),type=data[25];
  if(data[24]!==8||![2,6].includes(type)||data[28]!==0)throw new Error('Terrain source must be RGB/RGBA8 noninterlaced PNG: '+file);
  const channels=type===6?4:3,parts=[];
  for(let p=8;p<data.length;){const n=data.readUInt32BE(p),tag=data.toString('ascii',p+4,p+8);if(tag==='IDAT')parts.push(data.subarray(p+8,p+8+n));p+=12+n;}
  const raw=zlib.inflateSync(Buffer.concat(parts)),stride=width*channels,pixels=Buffer.alloc(width*height*channels);
  const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<height;y++){
    const f=raw[y*(stride+1)];
    for(let x=0;x<stride;x++){
      const i=y*stride+x,a=x>=channels?pixels[i-channels]:0,b=y?pixels[i-stride]:0,c=y&&x>=channels?pixels[i-stride-channels]:0;
      const prediction=f===0?0:f===1?a:f===2?b:f===3?Math.floor((a+b)/2):f===4?paeth(a,b,c):NaN;
      if(!Number.isFinite(prediction))throw new Error('Unsupported PNG filter '+f);
      pixels[i]=(raw[y*(stride+1)+1+x]+prediction)&255;
    }
  }
  return {width,height,channels,pixels};
}
export { readPng as readTerrainPng };
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function chunk(name,data){
  const tag=Buffer.from(name),out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length);tag.copy(out,4);data.copy(out,8);
  let crc=0xffffffff;for(const b of out.subarray(4,-4))crc=crcTable[(crc^b)&255]^(crc>>>8);out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4);return out;
}
function writePng(file,pixels){
  const header=Buffer.alloc(13);header.writeUInt32BE(SIZE);header.writeUInt32BE(SIZE,4);header[8]=8;header[9]=2;
  const stride=SIZE*3,rows=Buffer.alloc(SIZE*(stride+1));
  // Sub filtering retains small files for the subdued Synty polygon colours.
  for(let y=0;y<SIZE;y++){const row=y*(stride+1);rows[row]=1;for(let x=0;x<stride;x++)rows[row+1+x]=(pixels[y*stride+x]-(x>=3?pixels[y*stride+x-3]:0))&255;}
  const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(rows,{level:6})),chunk('IEND',Buffer.alloc(0))]);
  fs.writeFileSync(file,png);
}
export { writePng as writeTerrainPng };
function texel(texture,x,z,channel){
  const u=((x/3)%1+1)%1*texture.width-.5,v=((z/3)%1+1)%1*texture.height-.5;
  const ix=Math.floor(u),iy=Math.floor(v),fx=u-ix,fy=v-iy;
  const at=(a,b)=>linearLut[texture.pixels[(((b+texture.height)%texture.height)*texture.width+(a+texture.width)%texture.width)*texture.channels+channel]];
  return lerp(lerp(at(ix,iy),at(ix+1,iy),fx),lerp(at(ix,iy+1),at(ix+1,iy+1),fx),fy);
}

export function createTerrainMaterials({root,terrain,coastline,shoreDistance}){
  const {x0,x1,z0,z1,step}=terrain,span=step*CELLS,texelSize=span/(SIZE-BORDER*2);
  const sandFile=path.join(root,'models/palmcity/textures/sand_01.png'),grassFile=path.join(root,'models/palmcity/textures/grass_01.png');
  const target=path.join(root,'models/island/ground');fs.mkdirSync(target,{recursive:true});
  const signature=crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).update(fs.readFileSync(sandFile)).update(fs.readFileSync(grassFile)).update(JSON.stringify({terrain,coastline})).digest('hex');
  const stamp=path.join(root,'.sgpu/terrain-materials.json');
  const previous=fs.existsSync(stamp)?JSON.parse(fs.readFileSync(stamp,'utf8')):{};
  const sand=readPng(sandFile),grass=readPng(grassFile);
  // The 3 m source pattern divides a 48 m tile exactly (62 baked texels per
  // repeat). Sample once, rather than resampling the same source millions of times.
  const repeat=Math.round(3/texelSize);
  if(Math.abs(repeat*texelSize-3)>1e-6||Math.abs(x0/3-Math.round(x0/3))>1e-6||Math.abs(z0/3-Math.round(z0/3))>1e-6)throw new Error('Terrain material tile/grid must align to the 3 m Synty texture repeat');
  const source=new Float32Array(repeat*repeat*6);
  for(let y=0;y<repeat;y++)for(let x=0;x<repeat;x++)for(let k=0;k<3;k++){
    const wx=(x+.5)*texelSize,wz=(y+.5)*texelSize,p=(y*repeat+x)*6;
    source[p+k]=texel(sand,wx,wz,k);source[p+3+k]=texel(grass,wx,wz,k)*[.67,.90,1.5][k];
  }
  // Masks are sampled independently of terrain triangles, so material edges do
  // not reveal the topology. Half-metre mask spacing retains narrow wet margins.
  const maskStep=.75,pad=span,maskX=x0-pad,maskZ=z0-pad;
  const mw=Math.ceil((x1-x0+pad*2)/maskStep)+1,mh=Math.ceil((z1-z0+pad*2)/maskStep)+1;
  const mask=new Float32Array(mw*mh*4);
  for(let j=0;j<mh;j++)for(let i=0;i<mw;i++){
    const x=maskX+i*maskStep,z=maskZ+j*maskStep,d=shoreDistance(x,z);
    const beach=rect(x,z,-45,105,70,20,30),marina=rect(x,z,-138,48,17,16,24),cove=rect(x,z,128,-100,18,14,25);
    const width=6+32*beach+8*marina+5*cove;
    // Windward fingers and sheltered pockets make the boundary irregular on
    // several scales; the broad beach remains clear rather than speckled turf.
    const meander=(noise(x/17,z/17)-.5)*7+(noise(x/5.2+11,z/5.2-7)-.5)*2;
    const grassWeight=smooth((d-width+meander+3)/6);
    const rockZone=Math.max(rect(x,z,143,44,22,17,14),rect(x,z,168,-36,15,23,22),rect(x,z,-163,-99,22,11,20),rect(x,z,65,-137,20,8,20));
    const rockWeight=smooth((rockZone-.15)/.7)*smooth((d+3)/4)*(1-smooth((d-9)/9));
    const wet=smooth((d+8)/6)*(1-smooth((d-1.2)/4));
    const variation=1+(noise(x/23-9,z/23+17)-.5)*.1;
    const p=(j*mw+i)*4;mask[p]=grassWeight;mask[p+1]=rockWeight;mask[p+2]=wet;mask[p+3]=variation;
  }
  function weights(x,z,out){
    const gx=(x-maskX)/maskStep,gz=(z-maskZ)/maskStep,i=Math.floor(gx),j=Math.floor(gz),u=gx-i,v=gz-j;
    const a=(j*mw+i)*4,b=a+4,c=a+mw*4,d=c+4;
    for(let k=0;k<4;k++)out[k]=lerp(lerp(mask[a+k],mask[b+k],u),lerp(mask[c+k],mask[d+k],u),v);
  }
  const tiles=new Map(),seabed={key:'seabed',material:{name:'submerged Synty sand',uri:'../palmcity/textures/sand_01.png',roughness:.98},uv:(x,z)=>[x/3,z/3]};
  const stats={tiles:0,regenerated:0,texelMetres:texelSize,textureBytes:0,compressedGpuMiB:0};
  const nx=Math.ceil((x1-x0)/span),nz=Math.ceil((z1-z0)/span);
  for(let tz=0;tz<nz;tz++)for(let tx=0;tx<nx;tx++){
    const ox=x0+tx*span,oz=z0+tz*span;
    // The distant seabed shares a repeating texture; only visible land and its
    // intertidal surroundings need spatial material tiles.
    let nearLand=false;
    for(let j=0;j<=CELLS&&!nearLand;j+=2)for(let i=0;i<=CELLS;i+=2)if(shoreDistance(ox+i*step,oz+j*step)>-8){nearLand=true;break;}
    if(!nearLand)continue;
    const key=tx+'_'+tz,file=path.join(target,'ground_'+key+'.png');
    if(previous.signature!==signature||!fs.existsSync(file)){
      const pixels=Buffer.alloc(SIZE*SIZE*3),w=new Float32Array(4);
      for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++){
        const wx=ox+(x+.5-BORDER)*texelSize,wz=oz+(y+.5-BORDER)*texelSize;weights(wx,wz,w);
        const sample=(((y-BORDER+repeat)%repeat)*repeat+(x-BORDER+repeat)%repeat)*6;
        for(let k=0;k<3;k++){
          const s=source[sample+k],g=source[sample+3+k];
          const dry=lerp(s,g,w[0]),rock=s*[.47,.51,.49][k];
          const value=lerp(lerp(dry,rock,w[1]),s*.66,w[2]*(1-w[0])*(1-w[1]))*w[3];
          pixels[(y*SIZE+x)*3+k]=srgbLut[Math.round(clamp(value)*65535)];
        }
      }
      writePng(file,pixels);stats.regenerated++;
    }
    stats.tiles++;stats.textureBytes+=fs.statSync(file).size;
    tiles.set(key,{key,material:{name:'Synty ground '+key,uri:'ground/ground_'+key+'.png',roughness:.98},uv:(x,z)=>[(BORDER+(x-ox)/texelSize)/SIZE,(BORDER+(z-oz)/texelSize)/SIZE]});
  }
  // Native base textures are BC1 with mip chains (2/3 MiB per 1024-square tile).
  stats.compressedGpuMiB=stats.tiles*2/3;
  fs.mkdirSync(path.dirname(stamp),{recursive:true});fs.writeFileSync(stamp,JSON.stringify({signature,...stats},null,2)+'\n');
  console.log('Terrain materials: '+JSON.stringify(stats));
  return {forCell:(i,j)=>tiles.get(Math.floor(i/CELLS)+'_'+Math.floor(j/CELLS))||seabed,stats};
}
