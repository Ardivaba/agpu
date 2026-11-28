// Paint the existing plaster surface with maritime daymark bands. Splitting its
// triangles at band heights retains the original taper, windows and silhouette.
// The source GLB is untouched; only the independent island derivative is written.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';

export function paintLighthouse() {
  const source=fs.readFileSync(path.join(ROOT,'models/palmcity/lighthouse.glb'));
  const jsonLength=source.readUInt32LE(12),g=JSON.parse(source.subarray(20,20+jsonLength));
  const originalBin=source.subarray(28+jsonLength);
  const pieces=[originalBin];let length=originalBin.length;
  function values(index) {
    const a=g.accessors[index],v=g.bufferViews[a.bufferView],offset=(v.byteOffset||0)+(a.byteOffset||0);
    const components={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[a.type];
    const bytes=a.componentType===5123?2:4,stride=v.byteStride||components*bytes;
    const result=[];
    for(let i=0;i<a.count;i++)for(let j=0;j<components;j++) {
      const at=offset+i*stride+j*bytes;
      result.push(a.componentType===5126?originalBin.readFloatLE(at):bytes===2?originalBin.readUInt16LE(at):originalBin.readUInt32LE(at));
    }
    return result;
  }
  function append(data,type,indices=false) {
    const array=indices?new Uint32Array(data):new Float32Array(data),b=Buffer.from(array.buffer);
    const view=g.bufferViews.push({buffer:0,byteOffset:length,byteLength:b.length,target:indices?34963:34962})-1;
    pieces.push(b);length+=b.length;
    const count=data.length/({SCALAR:1,VEC2:2,VEC3:3}[type]);
    const a={bufferView:view,componentType:indices?5125:5126,count,type};
    if(type==='VEC3') {
      a.min=[0,1,2].map(j=>Math.min(...data.filter((_,i)=>i%3===j)));
      a.max=[0,1,2].map(j=>Math.max(...data.filter((_,i)=>i%3===j)));
    }
    return g.accessors.push(a)-1;
  }
  const wallMaterials=g.materials.map((m,i)=>['Plaster_White_01','Concrete_Bright_01'].includes(m.name)?i:-1).filter(i=>i>=0);
  if(wallMaterials.length!==2)throw new Error('Lighthouse wall materials missing');
  const redMaterials=new Map(wallMaterials.map(index=>{
    const red=structuredClone(g.materials[index]);red.name='South Head red daymark '+index;
    red.pbrMetallicRoughness.baseColorFactor=[.82,.075,.045,1];
    return [index,g.materials.push(red)-1];
  }));
  const cuts=[-100,3.5,6.5,10,13,16.5,19.5,100];
  function clip(poly,y,above) {
    const out=[];
    for(let i=0;i<poly.length;i++) {
      const a=poly[i],b=poly[(i+1)%poly.length],ia=above?a[1]>=y:a[1]<=y,ib=above?b[1]>=y:b[1]<=y;
      if(ia)out.push(a);
      if(ia!==ib){const t=(y-a[1])/(b[1]-a[1]);out.push(a.map((v,j)=>v+(b[j]-v)*t));}
    }
    return out;
  }
  for(const mesh of g.meshes)mesh.primitives=mesh.primitives.flatMap(p=>{
    if(!redMaterials.has(p.material))return [p];
    const pos=values(p.attributes.POSITION),normal=values(p.attributes.NORMAL),uv=values(p.attributes.TEXCOORD_0),indices=values(p.indices);
    const groups=[0,1].map(()=>({pos:[],normal:[],uv:[],indices:[]}));
    for(let i=0;i<indices.length;i+=3) {
      const triangle=indices.slice(i,i+3).map(n=>[...pos.slice(n*3,n*3+3),...normal.slice(n*3,n*3+3),...uv.slice(n*2,n*2+2)]);
      for(let band=0;band<cuts.length-1;band++) {
        const poly=clip(clip(triangle,cuts[band],true),cuts[band+1],false);
        if(poly.length<3)continue;
        const group=groups[band%2],start=group.pos.length/3;
        for(const v of poly){group.pos.push(...v.slice(0,3));group.normal.push(...v.slice(3,6));group.uv.push(...v.slice(6,8));}
        for(let n=1;n<poly.length-1;n++)group.indices.push(start,start+n,start+n+1);
      }
    }
    return groups.map((v,i)=>({attributes:{POSITION:append(v.pos,'VEC3'),NORMAL:append(v.normal,'VEC3'),TEXCOORD_0:append(v.uv,'VEC2')},indices:append(v.indices,'SCALAR',true),material:i?redMaterials.get(p.material):p.material}));
  });
  for(const image of g.images||[])if(image.uri&&!image.uri.startsWith('data:'))image.uri='../palmcity/'+image.uri;
  g.buffers[0].byteLength=length;
  let json=Buffer.from(JSON.stringify(g));json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
  const bin=Buffer.concat(pieces),header=Buffer.alloc(12),jh=Buffer.alloc(8),bh=Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67);header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+bin.length,8);
  jh.writeUInt32LE(json.length);jh.writeUInt32LE(0x4e4f534a,4);bh.writeUInt32LE(bin.length);bh.writeUInt32LE(0x004e4942,4);
  const file='models/island/lighthouse_striped.glb';fs.mkdirSync(path.dirname(path.join(ROOT,file)),{recursive:true});
  fs.writeFileSync(path.join(ROOT,file),Buffer.concat([header,jh,json,bh,bin]));
  return file;
}
