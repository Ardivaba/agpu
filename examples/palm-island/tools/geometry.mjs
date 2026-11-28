// Read the baked geometry used by the runtime, not only an asset's catalog AABB.
// Authoring diagnostics and contact placement share this accessor reader.
import fs from 'node:fs';
const cache=new Map();
export function readGeometry(file) {
  if(cache.has(file))return cache.get(file);
  const b=fs.readFileSync(file),length=b.readUInt32LE(12),g=JSON.parse(b.subarray(20,20+length)),bin=b.subarray(28+length);
  function accessor(index) {
    const a=g.accessors[index],v=g.bufferViews[a.bufferView],count={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[a.type];
    const bytes={5121:1,5123:2,5125:4,5126:4}[a.componentType],stride=v.byteStride||count*bytes,start=(v.byteOffset||0)+(a.byteOffset||0);
    const values=[];
    for(let i=0;i<a.count;i++)for(let j=0;j<count;j++) {
      const at=start+i*stride+j*bytes;
      values.push(a.componentType===5126?bin.readFloatLE(at):bytes===1?bin.readUInt8(at):bytes===2?bin.readUInt16LE(at):bin.readUInt32LE(at));
    }
    return values;
  }
  const primitives=g.meshes.flatMap(m=>m.primitives.map(p=>({
    positions:accessor(p.attributes.POSITION),
    normals:p.attributes.NORMAL===undefined?null:accessor(p.attributes.NORMAL),
    uvs:p.attributes.TEXCOORD_0===undefined?null:accessor(p.attributes.TEXCOORD_0),
    indices:p.indices===undefined?Array.from({length:g.accessors[p.attributes.POSITION].count},(_,i)=>i):accessor(p.indices),
    material:g.materials?.[p.material],
  })));
  const vertices=primitives.flatMap(p=>Array.from({length:p.positions.length/3},(_,i)=>p.positions.slice(i*3,i*3+3)));
  const result={primitives,vertices};cache.set(file,result);return result;
}
export function rotatePoint(v,q) {
  const [x,y,z,w]=q,[a,b,c]=v,tx=2*(y*c-z*b),ty=2*(z*a-x*c),tz=2*(x*b-y*a);
  return [a+w*tx+y*tz-z*ty,b+w*ty+z*tx-x*tz,c+w*tz+x*ty-y*tx];
}
export function transformPoint(v,e) {
  const r=rotatePoint(v.map((n,i)=>n*(e.scale?.[i]??1)),e.rotation||[0,0,0,1]);
  return r.map((n,i)=>n+(e.position?.[i]||0));
}
