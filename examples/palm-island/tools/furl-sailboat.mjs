// The stock boat is under sail. Fold only its connected sailcloth surface onto
// the boom for the marina, retaining the mast, hull, fittings and original UVs.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';

export function furlSailboat() {
  const source=fs.readFileSync(path.join(ROOT,'models/palmcity/sailboat.glb'));
  const jl=source.readUInt32LE(12),g=JSON.parse(source.subarray(20,20+jl)),bin=Buffer.from(source.subarray(28+jl));
  const offset=i=>{const a=g.accessors[i];return (g.bufferViews[a.bufferView].byteOffset||0)+(a.byteOffset||0);};
  let folded=0;
  for(const p of g.meshes[0].primitives) {
    const a=g.accessors[p.attributes.POSITION],po=offset(p.attributes.POSITION),no=offset(p.attributes.NORMAL),io=offset(p.indices);
    const vertices=Array.from({length:a.count},(_,i)=>[0,1,2].map(j=>bin.readFloatLE(po+i*12+j*4)));
    const indices=Array.from({length:g.accessors[p.indices].count},(_,i)=>bin.readUInt32LE(io+i*4));
    const parents=vertices.map((_,i)=>i),keys=new Map();
    const root=i=>{while(i!==parents[i])i=parents[i]=parents[parents[i]];return i;};
    const join=(a,b)=>{parents[root(a)]=root(b);};
    vertices.forEach((v,i)=>{const key=v.map(x=>x.toFixed(4)).join(',');if(keys.has(key))join(i,keys.get(key));else keys.set(key,i);});
    for(let i=0;i<indices.length;i+=3){join(indices[i],indices[i+1]);join(indices[i],indices[i+2]);}
    const groups=new Map();
    for(const i of indices){const r=root(i);if(!groups.has(r))groups.set(r,new Set());groups.get(r).add(i);}
    for(const group of groups.values()) {
      const list=[...group],min=[0,1,2].map(j=>Math.min(...list.map(i=>vertices[i][j]))),max=[0,1,2].map(j=>Math.max(...list.map(i=>vertices[i][j])));
      // Cloth spans both the mast height and boom length, but is thin across X.
      if(max[0]-min[0]>.2||max[1]-min[1]<7||max[2]-min[2]<3)continue;
      folded++;
      for(const i of list) {
        const v=vertices[i];v[0]*=3;v[1]=2.98+(v[1]-min[1])*.025;
        for(let j=0;j<3;j++)bin.writeFloatLE(v[j],po+i*12+j*4);
        const n=[bin.readFloatLE(no+i*12)/3,bin.readFloatLE(no+i*12+4)/.025,bin.readFloatLE(no+i*12+8)],len=Math.hypot(...n)||1;
        for(let j=0;j<3;j++)bin.writeFloatLE(n[j]/len,no+i*12+j*4);
      }
    }
    a.min=[0,1,2].map(j=>Math.min(...vertices.map(v=>v[j])));
    a.max=[0,1,2].map(j=>Math.max(...vertices.map(v=>v[j])));
  }
  if(folded!==1)throw new Error('Expected one connected mainsail, found '+folded);
  for(const image of g.images||[])if(image.uri&&!image.uri.startsWith('data:'))image.uri='../palmcity/'+image.uri;
  let json=Buffer.from(JSON.stringify(g));json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
  const header=Buffer.alloc(12),jh=Buffer.alloc(8),bh=Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67);header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+bin.length,8);
  jh.writeUInt32LE(json.length);jh.writeUInt32LE(0x4e4f534a,4);bh.writeUInt32LE(bin.length);bh.writeUInt32LE(0x004e4942,4);
  const file='models/island/sailboat_moored.glb';fs.mkdirSync(path.dirname(path.join(ROOT,file)),{recursive:true});
  fs.writeFileSync(path.join(ROOT,file),Buffer.concat([header,jh,json,bh,bin]));return file;
}
