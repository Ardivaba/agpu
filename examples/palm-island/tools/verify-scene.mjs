// Validate actual scene references and the native physics allocation budgets.
// Mesh colliders are uploaded per body, including repeated uses of the same GLB.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './world.mjs';

export function verifyScene(scene,project) {
  const meshes=new Map(),materials=new Set(),ids=new Set();
  const inside=file=>{
    const absolute=path.resolve(ROOT,file),relative=path.relative(ROOT,absolute);
    if(relative.startsWith('..')||path.isAbsolute(relative))throw new Error('External runtime asset: '+file);
    if(!fs.existsSync(absolute))throw new Error('Missing runtime asset: '+file);
    return absolute;
  };
  const finite=(value,label)=>{
    if(typeof value==='number'&&!Number.isFinite(value))throw new Error('Non-finite value: '+label);
    if(value&&typeof value==='object')for(const [k,v]of Object.entries(value))finite(v,label+'.'+k);
  };
  finite(scene,'scene');
  for(const m of scene.materials) {
    if(materials.has(m.name))throw new Error('Duplicate material '+m.name);materials.add(m.name);
    if(m.texture)inside(m.texture);
  }
  for(const m of scene.meshes) {
    if(meshes.has(m.name))throw new Error('Duplicate mesh '+m.name);
    let triangles=m.primitive==='box'?12:m.primitive==='plane'?2:0;
    if(m.gltf) {
      const absolute=inside(m.gltf),b=fs.readFileSync(absolute),g=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)));
      triangles=g.meshes.reduce((sum,mesh)=>sum+mesh.primitives.reduce((n,p)=>n+(p.indices===undefined?g.accessors[p.attributes.POSITION].count:g.accessors[p.indices].count)/3,0),0);
      if(!triangles)throw new Error('Empty triangle mesh: '+m.gltf);
      for(const image of g.images||[])if(image.uri&&!image.uri.startsWith('data:'))inside(path.relative(ROOT,path.resolve(path.dirname(absolute),image.uri)));
    }
    meshes.set(m.name,{...m,triangles});
  }
  let bodies=0,meshBodies=0,meshTriangles=0,largeBodies=0;
  function rotate(v,q) {
    const [x,y,z,w]=q,[a,b,c]=v,tx=2*(y*c-z*b),ty=2*(z*a-x*c),tz=2*(x*b-y*a);
    return [a+w*tx+y*tz-z*ty,b+w*ty+z*tx-x*tz,c+w*tz+x*ty-y*tx];
  }
  for(const e of scene.entities) {
    if(ids.has(e.id))throw new Error('Duplicate entity '+e.id);ids.add(e.id);
    if(e.mesh&&!meshes.has(e.mesh))throw new Error('Unknown mesh '+e.mesh);
    if(e.material&&!materials.has(e.material))throw new Error('Unknown material '+e.material);
    if(!e.body)continue;bodies++;
    if(e.body.shape==='mesh') {
      if(!e.mesh)throw new Error('Mesh body without geometry: '+e.name);
      meshBodies++;largeBodies++;meshTriangles+=meshes.get(e.mesh).triangles;continue;
    }
    const scale=e.scale||[1,1,1],q=e.rotation||[0,0,0,1],b=e.body;
    const size=b.size||(b.shape==='capsule'?[2*b.radius,(b.height||0)+2*b.radius,2*b.radius]:[2*(b.radius||.5),2*(b.radius||.5),2*(b.radius||.5)]);
    const center=rotate((b.center||[0,0,0]).map((v,i)=>v*scale[i]),q).map((v,i)=>v+(e.position?.[i]||0));
    const extents=[0,0,0];
    for(const sx of [-1,1])for(const sy of [-1,1])for(const sz of [-1,1]) {
      const corner=rotate(size.map((v,i)=>v*.5*scale[i]*[sx,sy,sz][i]),q);
      for(let i=0;i<3;i++)extents[i]=Math.max(extents[i],Math.abs(corner[i]));
    }
    const cells=extents.reduce((n,v,i)=>n*(Math.floor((center[i]+v+.07)/2)-Math.floor((center[i]-v-.07)/2)+1),1);
    if(cells>64)largeBodies++;
  }
  const limits=project.sgpu.physics;
  const jointSlots=new Set();
  for(const e of scene.entities)for(const c of e.components||[])if(c.type==='PalmDoor'){
    if(!Number.isInteger(c.JointSlot)||c.JointSlot<0||c.JointSlot>=(limits.maxJoints||0)||jointSlots.has(c.JointSlot))throw new Error('Invalid or duplicate door joint slot: '+e.name);
    jointSlots.add(c.JointSlot);
    const anchor=scene.entities.find(a=>a.id===c.Anchor);
    if(e.body?.type!=='dynamic'||anchor?.body?.type!=='static')throw new Error('Door requires a dynamic leaf and static hinge anchor: '+e.name);
  }
  if(meshBodies>limits.maxMeshes)throw new Error('Physics mesh slot budget exceeded');
  if(meshTriangles>limits.maxMeshTriangles)throw new Error('Physics triangle budget exceeded');
  // Leave space for GPU-created vehicle hulls and parts beyond the authored scene.
  if(largeBodies+32>256)throw new Error('Physics large-body list has insufficient vehicle reserve: '+largeBodies);
  for(const sound of project.sgpu.events.sounds)inside(sound);
  const stats={entities:scene.entities.length,meshes:meshes.size,bodies,doorJoints:jointSlots.size,meshBodies,meshTriangles,sceneLargeBodies:largeBodies,largeBodyReserve:256-largeBodies};
  console.log('Scene validation: '+JSON.stringify(stats));return stats;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))verifyScene(JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json'))),JSON.parse(fs.readFileSync(path.join(ROOT,'project.json'))));
