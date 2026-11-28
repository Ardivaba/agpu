// Audit every planted palm using its imported geometry, not a radius at its pivot.
// Trunks are sampled in horizontal sections; crowns retain their actual leaf
// triangles so hollow pavilions/planter benches do not become solid AABB blockers.
// Run after build-island.mjs; this audit never changes the authored scene.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';
import { readGeometry, transformPoint } from './geometry.mjs';

const treeKey = /^palm(?:_small)?_\d$/;
const boxVertices = s => [-.5,.5].flatMap(x => [-.5,.5].flatMap(y => [-.5,.5].map(z => [x*s[0],y*s[1],z*s[2]])));
const range = vs => ({ min:[0,1,2].map(i => Math.min(...vs.map(v => v[i]))), max:[0,1,2].map(i => Math.max(...vs.map(v => v[i]))) });
const overlap = (a,b) => [0,1,2].map(i => Math.min(a.max[i],b.max[i])-Math.max(a.min[i],b.min[i]));
const sub = (a,b) => a.map((v,i) => v-b[i]);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot = (a,b) => a.reduce((sum,v,i) => sum+v*b[i],0);
function distance(x,z,a,b) {
  const dx=b[0]-a[0],dz=b[2]-a[2];
  const t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[2])*dz)/(dx*dx+dz*dz||1)));
  return {distance:Math.hypot(x-a[0]-t*dx,z-a[2]-t*dz),height:a[1]+t*(b[1]-a[1])};
}
function segmentTriangle(a,b,tri) {
  const d=sub(b,a),e1=sub(tri[1],tri[0]),e2=sub(tri[2],tri[0]),h=cross(d,e2),det=dot(e1,h);
  if(Math.abs(det)<1e-9)return false;
  const f=1/det,s=sub(a,tri[0]),u=f*dot(s,h);
  if(u<0||u>1)return false;
  const q=cross(s,e1),v=f*dot(d,q);
  if(v<0||u+v>1)return false;
  const t=f*dot(e2,q);
  return t>.0001&&t<.9999;
}
function trianglesIntersect(a,b) {
  return a.some((p,i) => segmentTriangle(p,a[(i+1)%3],b)) || b.some((p,i) => segmentTriangle(p,b[(i+1)%3],a));
}

export function auditTrees(scene,paths) {
  const meshes=new Map(scene.meshes.map(m => [m.name,m])),cache=new Map(),triCache=new Map();
  function vertices(e) {
    const m=meshes.get(e.mesh);
    if(!cache.has(m.name))cache.set(m.name,m.gltf ? readGeometry(path.join(ROOT,m.gltf)).vertices :
      boxVertices(m.size?.length===2 ? [m.size[0],.01,m.size[1]] : m.size||[1,1,1]));
    return cache.get(m.name).map(v => transformPoint(v,e));
  }
  function triangles(e) {
    if(triCache.has(e.id))return triCache.get(e.id);
    const m=meshes.get(e.mesh),result=[];
    if(m.gltf) {
      for(const p of readGeometry(path.join(ROOT,m.gltf)).primitives)for(let i=0;i<p.indices.length;i+=3) {
        const points=p.indices.slice(i,i+3).map(k => transformPoint(p.positions.slice(k*3,k*3+3),e));
        result.push({points,bounds:range(points)});
      }
    } else {
      const v=vertices(e);
      for(const ids of [[0,1,3],[0,3,2],[4,6,7],[4,7,5],[0,4,5],[0,5,1],[2,3,7],[2,7,6],[0,2,6],[0,6,4],[1,5,7],[1,7,3]]) {
        const points=ids.map(i => v[i]);result.push({points,bounds:range(points)});
      }
    }
    triCache.set(e.id,result);return result;
  }
  const trees=scene.entities.filter(e => treeKey.test(e.mesh)).map(e => ({...e,vertices:vertices(e)}));
  const hard=scene.entities.filter(e => e.mesh && !/^palm|^bush|^grass|^hedge|^cloud|^island_path|terrain|sandcastle/.test(e.mesh) &&
    !e.components?.some(c => ['SyntyVehiclePart','SyntyRider','SyntyVehicleSoot'].includes(c.type)) && e.name!=='Palm Island ground' &&
    !/water|cloud|underplant|planting bed/i.test(e.name)).map(e => ({...e,bounds:range(vertices(e))}));
  const report={trees:trees.length,routeIntrusions:[],trunkObjectIntersections:[],canopyObjectIntersections:[],lowCanopyRouteIntrusions:[],trunkIntersections:[],underplantRouteIntrusions:[]};
  for(const tree of trees) {
    // Intersect the actual triangles with horizontal planes. Long, leaning
    // trunk triangles must not disappear merely because their vertices sit high.
    tree.sections=[];
    const top=Math.max(...tree.vertices.map(v => v[1]));
    for(let y=tree.position[1]+.65;y<top;y+=.4) {
      const hits=[];
      for(const {points:tri} of triangles(tree))for(let j=0;j<3;j++) {
        const a=tri[j],b=tri[(j+1)%3];
        if((a[1]<=y&&b[1]>=y)||(a[1]>=y&&b[1]<=y)) {
          const f=(y-a[1])/(b[1]-a[1]||1);hits.push(a.map((v,k) => v+(b[k]-v)*f));
        }
      }
      if(hits.length)tree.sections.push(range(hits));
    }
    for(const route of paths) {
      let min=Infinity;
      for(const section of tree.sections) {
        const x=(section.min[0]+section.max[0])/2,z=(section.min[2]+section.max[2])/2;
        const radius=Math.hypot(section.max[0]-section.min[0],section.max[2]-section.min[2])/2;
        for(let i=1;i<route.points.length;i++) {
          const d=distance(x,z,route.points[i-1],route.points[i]);
          if(section.min[1]<d.height+.35||section.min[1]>d.height+4)continue;
          min=Math.min(min,d.distance-radius-route.width/2);
        }
      }
      if(min<.35)report.routeIntrusions.push({id:tree.id,name:tree.name,mesh:tree.mesh,position:tree.position,route:route.name,clearance:+min.toFixed(3)});
    }
    for(const obj of hard) {
      // Rooting inside the intended planter is deliberate, not a placement fault.
      if(/planter|planted terracotta/i.test(obj.name)&&Math.hypot(obj.position[0]-tree.position[0],obj.position[2]-tree.position[2])<1.5)continue;
      const hits=tree.sections.filter(s => s.min[1]>tree.position[1]+.75 && s.min[1]>obj.bounds.min[1]+.02 &&
        s.min[1]<obj.bounds.max[1]-.02 && overlap(s,obj.bounds).every((v,i) => i===1||v>.025));
      // Rock AABBs enclose empty wedges. Test the visible trunk against actual
      // rock triangles, ignoring the deliberately buried root collar.
      if(hits.length&&/rock/.test(obj.mesh)) {
        const aboveRoot=tree.position[1]+1.1*(tree.scale?.[1]||1);
        const contact=triangles(tree).some(a => a.bounds.max[1]>aboveRoot && triangles(obj).some(b =>
          b.bounds.max[1]>aboveRoot && overlap(a.bounds,b.bounds).every(n => n>=-1e-6) && trianglesIntersect(a.points,b.points)));
        if(!contact)continue;
      }
      if(hits.length)report.trunkObjectIntersections.push({id:tree.id,name:tree.name,position:tree.position,object:obj.name,objectId:obj.id,heights:hits.map(s => +s.min[1].toFixed(2))});
    }
    // Mature foliage can overhang a route at height. Low fronds need pedestrian
    // headroom (2.5m), and vehicle routes need four metres of clear space.
    const crown=scene.entities.filter(e => e.mesh?.startsWith(tree.mesh+'__cut_') && e.position.every((v,i) => Math.abs(v-tree.position[i])<.001));
    for(const part of crown) {
      const vs=vertices(part),crownBounds=range(vs);
      for(const route of paths) {
        let min=Infinity;
        const clearance=/road|service lane|cart bay|arrival drive/.test(route.name)?4:2.5;
        for(const v of vs)for(let i=1;i<route.points.length;i++) {
          const d=distance(v[0],v[2],route.points[i-1],route.points[i]);
          if(v[1]>d.height+.2&&v[1]<d.height+clearance)min=Math.min(min,d.distance-route.width/2);
        }
        if(min<.1)report.lowCanopyRouteIntrusions.push({id:tree.id,name:tree.name,position:tree.position,route:route.name,clearance:+min.toFixed(3)});
      }
      // Triangle intersection distinguishes actual building/prop penetration
      // from foliage occupying the empty space inside an open pavilion's AABB.
      for(const obj of hard.filter(e => overlap(crownBounds,e.bounds).every(n => n>.025))) {
        const hit=triangles(part).some(a => triangles(obj).some(b => overlap(a.bounds,b.bounds).every(n => n>=-1e-6) && trianglesIntersect(a.points,b.points)));
        if(hit)report.canopyObjectIntersections.push({id:tree.id,name:tree.name,position:tree.position,object:obj.name,objectId:obj.id});
      }
    }
  }
  // Bushes and grass around a tree do not inherit clearance from its pivot.
  for(const e of scene.entities.filter(e => /^(?:bush_\d|grass)(?:__cut_.*)?$/.test(e.mesh))) {
    const vs=vertices(e);
    for(const route of paths) {
      let min=Infinity;
      for(const v of vs)for(let i=1;i<route.points.length;i++) {
        const d=distance(v[0],v[2],route.points[i-1],route.points[i]);
        if(v[1]>d.height-.05&&v[1]<d.height+2.5)min=Math.min(min,d.distance-route.width/2);
      }
      if(min<-.05)report.underplantRouteIntrusions.push({id:e.id,name:e.name,position:e.position,route:route.name,clearance:+min.toFixed(3)});
    }
  }
  // Natural crown overlap is allowed; actual intersecting trunks are not.
  for(let i=0;i<trees.length;i++)for(let j=i+1;j<trees.length;j++) {
    const a=trees[i],b=trees[j];
    if(Math.hypot(a.position[0]-b.position[0],a.position[2]-b.position[2])>8)continue;
    for(const sa of a.sections) {
      const sb=b.sections.find(s => Math.abs(s.min[1]-sa.min[1])<.21);
      if(sb&&overlap(sa,sb).every((v,k) => k===1||v>.025)) {
        report.trunkIntersections.push({a:a.id,b:b.id,positionA:a.position,positionB:b.position,height:sa.min[1]});break;
      }
    }
  }
  return report;
}
if(process.argv[1]?.endsWith('audit-trees.mjs')) {
  const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json'))),layout=JSON.parse(fs.readFileSync(path.join(ROOT,'layout.json')));
  const report=auditTrees(scene,layout.paths),file=path.join(ROOT,'.sgpu/review/tree-audit.json');
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
  if(Object.values(report).some(v => Array.isArray(v)&&v.length))process.exitCode=1;
}
