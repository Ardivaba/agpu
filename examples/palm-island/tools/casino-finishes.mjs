import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT,writeGlb } from './world.mjs';
import { readGeometry,rotatePoint,transformPoint } from './geometry.mjs';
import { casinoRooms } from './casino-room-set.mjs';

// Assign room finishes to existing Synty faces. No overlay wall planes, added
// triangles or duplicate surfaces: adjacent rooms share one source wall.
export function finishCasinoWalls(world,plan,rooms=casinoRooms,prefix='casino_room_wall_',filter=e=>e.name?.startsWith('Casino /')&&!e.name?.startsWith('Casino / Upper /')){
  const variants=new Map(),textures=new Map();
  for(const r of rooms){
    const file=path.join(ROOT,world.catalog[prefix+r.id].parts[0].glb);
    const b=fs.readFileSync(file),g=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)));
    const material=g.materials.find(m=>m.name.toLowerCase()==='floor_07');
    const index=material.pbrMetallicRoughness.baseColorTexture.index;
    textures.set(r.id,g.images[g.textures[index].source].uri);
  }
  const roomAt=p=>plan.rooms.find(r=>p[0]>r.bounds[0]&&p[0]<r.bounds[2]&&p[2]>r.bounds[1]&&p[2]<r.bounds[3]);
  for(const e of world.scene.entities.filter(e=>filter(e)&&['casino_layout_wall','casino_layout_doorway','casino_layout_double','casino_upper_window'].includes(e.mesh))){
    const source=world.scene.meshes.find(m=>m.name===e.mesh),file=path.join(ROOT,source.gltf);
    const b=fs.readFileSync(file),g=JSON.parse(b.subarray(20,20+b.readUInt32LE(12))),geometry=readGeometry(file);
    const prims=[];
    for(const p of geometry.primitives){
      const groups=new Map(),original=p.material,base=original.pbrMetallicRoughness;
      const defaultUri=base.baseColorTexture?g.images[g.textures[base.baseColorTexture.index].source].uri:null;
      for(let i=0;i<p.indices.length;i+=3){
        const tri=p.indices.slice(i,i+3),local=tri.map(j=>p.positions.slice(j*3,j*3+3));
        const normal=tri.reduce((s,j)=>s.map((v,k)=>v+p.normals[j*3+k]/3),[0,0,0]);
        let uri=defaultUri;
        if(original.name.toLowerCase()==='floor_07'&&Math.abs(normal[2])>.9){
          const mid=transformPoint([0,1,2].map(k=>local.reduce((s,v)=>s+v[k],0)/3),e),n=rotatePoint(normal,e.rotation);
          const room=roomAt(mid.map((v,k)=>v+n[k]*.3));
          const config=rooms.find(r=>r.rooms.includes(room?.name));
          if(config)uri=textures.get(config.id);
        }
        const key=uri||original.name;
        if(!groups.has(key))groups.set(key,{positions:p.positions,normals:p.normals,uvs:p.uvs,indices:[],material:{name:key,uri,color:base.baseColorFactor,roughness:base.roughnessFactor,metallic:base.metallicFactor}});
        groups.get(key).indices.push(...tri);
      }
      prims.push(...groups.values());
    }
    const signature=e.mesh+JSON.stringify(prims.map(p=>[p.material.uri,p.indices]));
    let mesh=variants.get(signature);
    if(!mesh){
      mesh='casino_finished_'+crypto.createHash('sha256').update(signature).digest('hex').slice(0,12);
      const gltf='models/palmcity/'+mesh+'.glb';
      writeGlb(path.join(ROOT,gltf),mesh,prims);
      if(!world.scene.meshes.some(m=>m.name===mesh))world.scene.meshes.push({name:mesh,gltf});variants.set(signature,mesh);
    }
    e.mesh=mesh;
  }
}
