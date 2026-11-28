// Shared, metre/Y-up authoring tools for the independent Palm City gameplay island.
// District modules author named objects and routes; no random scatter is used here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGeometry, rotatePoint } from './geometry.mjs';
import { propBody, propComponent } from './prop-physics.mjs';
import { createTerrainMaterials } from './terrain-materials.mjs';
import { pathMaterial } from './path-materials.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Local soil line through the top of each model's swollen basal flare. These
// are measured on the opaque trunk geometry, not its lowest root vertex.
// The broad foot belongs below the soil; only its taper into the trunk shows.
const PALM_PLANTING_DEPTH = {
  palm_1: .60, palm_2: .60, palm_3: .45, palm_4: .40,
  palm_5: 1.00, palm_6: 1.00,
  palm_small_1: .25, palm_small_2: .60, palm_small_3: .15,
};
// Ease isolated bends without moving junctions shared by different routes.
export function roundRoute(points, trim=5, junctions=new Set()) {
  return points.flatMap((c,i)=>{
    if(i===0||i===points.length-1||junctions.has(c.join(',')))return [c];
    const a=points[i-1],b=points[i+1],da=Math.hypot(a[0]-c[0],a[1]-c[1]),db=Math.hypot(b[0]-c[0],b[1]-c[1]);
    const ta=Math.min(.25,trim/da),tb=Math.min(.25,trim/db);
    const p=c.map((v,j)=>v+(a[j]-v)*ta),q=c.map((v,j)=>v+(b[j]-v)*tb);
    return [0,.25,.5,.75,1].map(t=>c.map((v,j)=>(1-t)*(1-t)*p[j]+2*t*(1-t)*v+t*t*q[j]));
  });
}
export const anchors = {
  mansion: [-95, 5, -35], marina: [-112, 2, 25],
  lighthouse: [125, 6, 45], beach: [-45, 0.65, 95], city: [5, 3, -140],
};
// Authored shoreline, clockwise on the X/Z plan. West marina notch, south swimming
// crescent, east rocky headland, and a northern neck reserved for the future city.
const coastCorners = [
  [-180,-80],[-145,-130],[-85,-155],[-20,-145],[20,-155],[80,-140],
  [130,-115],[165,-80],[185,-35],[170,5],[150,20],[165,45],[150,70],
  [115,65],[100,95],[55,112],[0,120],[-55,140],[-105,125],[-135,95],
  [-150,65],[-130,48],[-118,25],[-140,0],[-180,-15],[-195,-45],
];
// Soften each authored corner locally, keeping the coves and the buildable
// headlands in their intended places. The maximum corner trim is only four m.
export const coastline = coastCorners.flatMap((c,i)=>{
  const a=coastCorners[(i+coastCorners.length-1)%coastCorners.length],b=coastCorners[(i+1)%coastCorners.length];
  const da=Math.hypot(a[0]-c[0],a[1]-c[1]),db=Math.hypot(b[0]-c[0],b[1]-c[1]);
  const ta=Math.min(.2,4/da),tb=Math.min(.2,4/db);
  const p=[c[0]+(a[0]-c[0])*ta,c[1]+(a[1]-c[1])*ta],q=[c[0]+(b[0]-c[0])*tb,c[1]+(b[1]-c[1])*tb];
  return [p,[(p[0]+2*c[0]+q[0])/4,(p[1]+2*c[1]+q[1])/4],q];
});
const clamp = (v,a=0,b=1) => Math.max(a,Math.min(b,v));
const smooth = v => { v=clamp(v); return v*v*(3-2*v); };
const lerp = (a,b,t) => a+(b-a)*t;
const rounded = a => a.map(v=>+v.toFixed(5));
function closest(x,z,a,b) {
  const dx=b[0]-a[0],dz=b[1]-a[1];
  const t=clamp(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz||1));
  return {d:Math.hypot(x-a[0]-dx*t,z-a[1]-dz*t),t};
}
export function shoreDistance(x,z) {
  let inside=false,d=Infinity;
  for(let i=0,j=coastline.length-1;i<coastline.length;j=i++) {
    const a=coastline[i],b=coastline[j];
    if((a[1]>z)!==(b[1]>z) && x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0]) inside=!inside;
    d=Math.min(d,closest(x,z,a,b).d);
  }
  return inside?d:-d;
}
function rectWeight(x,z,cx,cz,hx,hz,blend) {
  const d=Math.hypot(Math.max(0,Math.abs(x-cx)-hx),Math.max(0,Math.abs(z-cz)-hz));
  return 1-smooth(d/blend);
}
export function baseHeight(x,z) {
  const d=shoreDistance(x,z);
  if(d<0) {
    const out=-d;
    // A shallow swimming shelf gives way to the reef slope, then deep water
    // well before the rectangular terrain boundary can be seen through the sea.
    let h=out<8?-0.1*out:out<18?-.8-5.2*smooth((out-8)/10):out<35?-6-29*smooth((out-18)/17):-35-Math.min(12,(out-35)*.25);
    // Protected working harbour: a dredged basin with enough draught for the yacht.
    const basin=rectWeight(x,z,-153,25,26,15,17);
    h=lerp(h,Math.min(h,-5.3),basin*smooth(out/7));
    return h;
  }
  let h=0.035+Math.min(d*0.045,1.4)+4.5*smooth((d-22)/80);
  const backCoast=smooth((-z-45)/35),eastBluff=rectWeight(x,z,153,-35,25,30,30);
  h+=Math.max(backCoast,eastBluff)*1.5*smooth(d/12)*(1-smooth((d-20)/45));
  // Deliberately shaped districts. The beach stays broad and easy to cross, the
  // estate gets a level buildable terrace, the lighthouse a high coastal shelf.
  h=lerp(h,0.65,rectWeight(x,z,-45,95,60,19,20)*smooth(d/8));
  h=lerp(h,5,rectWeight(x,z,-95,-35,35,28,20));
  h=lerp(h,6,rectWeight(x,z,125,45,15,13,18)*smooth(d/5));
  h=lerp(h,2,rectWeight(x,z,-112,25,9,20,13)*smooth(d/5));
  h=lerp(h,3,rectWeight(x,z,5,-131,13,12,16)*smooth(d/4));
  // Two low dune ridges frame the back of the beach, with a clear central passage.
  h+=0.85*rectWeight(x,z,-90,68,16,4,14)+0.65*rectWeight(x,z,22,67,14,5,12);
  // The estate swimming pool is excavated below the terrace; its authored shell
  // and coping cover the transition at the edge of this 1.5 m terrain grid.
  if(x>=-108&&x<=-90&&z>=-28&&z<=-14)h=Math.min(h,2.5);
  return h;
}
export function quat(yaw=0,pitch=0,roll=0) {
  const a=yaw*Math.PI/360,b=pitch*Math.PI/360,c=roll*Math.PI/360;
  const mul=(p,q)=>[
    p[3]*q[0]+p[0]*q[3]+p[1]*q[2]-p[2]*q[1],
    p[3]*q[1]-p[0]*q[2]+p[1]*q[3]+p[2]*q[0],
    p[3]*q[2]+p[0]*q[1]-p[1]*q[0]+p[2]*q[3],
    p[3]*q[3]-p[0]*q[0]-p[1]*q[1]-p[2]*q[2],
  ];
  return rounded(mul(mul([0,Math.sin(a),0,Math.cos(a)],[Math.sin(b),0,0,Math.cos(b)]),[0,0,Math.sin(c),Math.cos(c)]));
}

// GLB writer for terrain and authored path ribbons. Material image URIs are
// relative to the GLB, and all vertex/index buffers are explicitly 4-byte aligned.
export function writeGlb(file,name,prims) {
  const chunks=[],views=[],accessors=[],materials=[],images=[],textures=[],meshes=[];
  let offset=0;
  const view=(arr,target)=>{
    const b=Buffer.from(arr.buffer,arr.byteOffset,arr.byteLength);
    const n=views.length; views.push({buffer:0,byteOffset:offset,byteLength:b.length,target});
    chunks.push(b); offset+=b.length;
    const pad=(4-offset%4)%4; if(pad){chunks.push(Buffer.alloc(pad));offset+=pad;}
    return n;
  };
  for(const p of prims) {
    if(!p.indices.length) continue;
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<p.positions.length;i+=3)for(let c=0;c<3;c++){
      min[c]=Math.min(min[c],p.positions[i+c]);max[c]=Math.max(max[c],p.positions[i+c]);
    }
    const pa=accessors.length;
    accessors.push({bufferView:view(new Float32Array(p.positions),34962),componentType:5126,count:p.positions.length/3,type:'VEC3',min,max});
    accessors.push({bufferView:view(new Float32Array(p.normals),34962),componentType:5126,count:p.normals.length/3,type:'VEC3'});
    accessors.push({bufferView:view(new Float32Array(p.uvs),34962),componentType:5126,count:p.uvs.length/2,type:'VEC2'});
    accessors.push({bufferView:view(new Uint32Array(p.indices),34963),componentType:5125,count:p.indices.length,type:'SCALAR'});
    const m=p.material||{},mat={name:m.name||name,doubleSided:!!m.twoSided,pbrMetallicRoughness:{baseColorFactor:m.color||[1,1,1,1],metallicFactor:m.metallic??0,roughnessFactor:m.roughness??0.95}};
    if(m.uri){images.push({uri:m.uri});textures.push({source:images.length-1,sampler:0});mat.pbrMetallicRoughness.baseColorTexture={index:textures.length-1};}
    const mi=materials.push(mat)-1;
    meshes.push({attributes:{POSITION:pa,NORMAL:pa+1,TEXCOORD_0:pa+2},indices:pa+3,material:mi});
  }
  const g={asset:{version:'2.0',generator:'A&GPU authored Palm Island'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name}],buffers:[{byteLength:offset}],bufferViews:views,accessors,materials,meshes:[{name,primitives:meshes}]};
  if(images.length)Object.assign(g,{images,textures,samplers:[{magFilter:9729,minFilter:9987,wrapS:10497,wrapT:10497}]});
  let json=Buffer.from(JSON.stringify(g));json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
  const bin=Buffer.concat(chunks),header=Buffer.alloc(12),jh=Buffer.alloc(8),bh=Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67);header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+bin.length,8);
  jh.writeUInt32LE(json.length);jh.writeUInt32LE(0x4e4f534a,4);bh.writeUInt32LE(bin.length);bh.writeUInt32LE(0x004e4942,4);
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,Buffer.concat([header,jh,json,bh,bin]));
}
const primitive=material=>({material,positions:[],normals:[],uvs:[],indices:[]});
const TERRAIN={x0:-252,x1:240,z0:-201,z1:192,step:1.5};
const polygonArea=p=>p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-b[0]*a[1];},0)/2;
const ccw=p=>polygonArea(p)<0?[...p].reverse():p;
const polygonBounds=p=>[Math.min(...p.map(q=>q[0])),Math.min(...p.map(q=>q[1])),Math.max(...p.map(q=>q[0])),Math.max(...p.map(q=>q[1]))];
const overlap=(a,b)=>a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];
function halfPlane(poly,a,b,inside=true){
  const out=[],signed=p=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
  for(let i=0;i<poly.length;i++){
    const p=poly[i],q=poly[(i+1)%poly.length],dp=signed(p),dq=signed(q),pin=inside?dp>=-1e-9:dp<=1e-9,qin=inside?dq>=-1e-9:dq<=1e-9;
    if(pin)out.push(p);
    if(pin!==qin){const t=dp/(dp-dq);out.push([lerp(p[0],q[0],t),lerp(p[1],q[1],t)]);}
  }
  return out;
}
function intersectConvex(poly,clip){
  let p=poly;
  for(let i=0;i<clip.length&&p.length;i++)p=halfPlane(p,clip[i],clip[(i+1)%clip.length]);
  return p;
}
function subtractConvex(poly,clip){
  const outside=[];let remaining=poly;
  for(let i=0;i<clip.length&&remaining.length>=3;i++){
    const a=clip[i],b=clip[(i+1)%clip.length],p=halfPlane(remaining,a,b,false);
    if(p.length>=3&&Math.abs(polygonArea(p))>1e-7)outside.push(p);
    remaining=halfPlane(remaining,a,b,true);
  }
  return outside;
}

export function createWorld() {
  const original=JSON.parse(fs.readFileSync(path.join(ROOT,'tools/palm-city-template.json'),'utf8'));
  const catalog=JSON.parse(fs.readFileSync(path.join(ROOT,'models/palmcity/catalog.json'),'utf8'));
  const scene={schema:1,name:'Palm Island',camera:{position:[-45,2.3,85],target:[-20,2,110],fov:70,near:0.05,far:3000},environment:structuredClone(original.environment),materials:[],meshes:[],entities:[]};
  // More distant districts remain visible in the soft marine haze.
  scene.environment.fog={...scene.environment.fog,density:0.00035,start:80};
  scene.environment.shadows={...scene.environment.shadows,distance:180};
  let nextId=10000,materialId=0,pathId=0;
  const grades=[],paths=[],ribbons=[],placements=[],terrainSamples=new Map(),covers=[];
  function height(x,z) {
    let h=baseHeight(x,z);
    for(const g of grades) {
      if(g.kind==='pad') {
        h=lerp(h,g.y,rectWeight(x,z,g.x,g.z,g.width/2,g.depth/2,g.blend));continue;
      }
      const hit=closest(x,z,g.a,g.b);
      if(hit.d<g.width/2+g.blend)h=lerp(h,lerp(g.ya,g.yb,hit.t),1-smooth((hit.d-g.width/2)/g.blend));
    }
    for(const c of covers)if(c.bed!==null&&x>=c.x0&&x<=c.x1&&z>=c.z0&&z<=c.z1)h=Math.min(h,c.bed);
    return h;
  }
  // Omitting bed only trims ribbons beneath a slab, preserving its ground support.
  function cover(x0,z0,x1,z1,bed=null) {
    covers.push({x0,z0,x1,z1,bed});terrainSamples.clear();
  }
  function pad(name,x,z,width,depth,y=height(x,z),blend=2) {
    grades.push({kind:'pad',name,x,z,width,depth,y,blend});terrainSamples.clear();return y;
  }
  // Match the rendered triangle, including path surfacing. The continuous height
  // field can differ by several centimetres between the 1.5 m mesh vertices.
  function surfaceHeight(x,z,includePaths=true) {
    const {x0,z0,step}=TERRAIN,i=Math.floor((x-x0)/step),j=Math.floor((z-z0)/step),tx=(x-x0)/step-i,tz=(z-z0)/step-j;
    const sample=(u,v)=>{const k=u+','+v;if(!terrainSamples.has(k))terrainSamples.set(k,height(x0+u*step,z0+v*step));return terrainSamples.get(k);};
    const a=sample(i,j),b=sample(i+1,j),c=sample(i,j+1),d=sample(i+1,j+1);
    let h=tx+tz<=1?a+(b-a)*tx+(c-a)*tz:b*(1-tz)+c*(1-tx)+d*(tx+tz-1);
    if(includePaths&&!covers.some(c=>x>=c.x0&&x<=c.x1&&z>=c.z0&&z<=c.z1)) {
      let lift=0;
      for(const r of ribbons)for(const poly of r.polys)if(poly.every((p,n)=>{const q=poly[(n+1)%poly.length];return(q[0]-p[0])*(z-p[1])-(q[1]-p[1])*(x-p[0])>=-1e-6;}))lift=Math.max(lift,r.lift);
      h+=lift;
    }
    return h;
  }
  function settlePlacements() {
    const audit=[];
    for(const p of placements) {
      if(p.options.y!==undefined||p.options.grounded===false)continue;
      const first=p.entities[0],scale=first.scale,q=first.rotation,o=p.options;
      const parts=catalog[p.key].parts,geometryPart=parts.find(v=>!v.cut)||parts[0];
      const vertices=readGeometry(path.join(ROOT,geometryPart.glb)).vertices;
      const natural=/^(palm_|palm_small_|bush_|grass$)/.test(p.key),palm=/^palm_/.test(p.key),rock=/^rock_/.test(p.key);
      let y,support=[];
      if(natural) {
        const root=vertices.filter(v=>v[1]<.6);
        const radius=Math.max(.1,Math.min(1.2,Math.max(...root.map(v=>Math.hypot(v[0],v[2])))))*Math.max(scale[0],scale[2]);
        const samples=Array.from({length:12},(_,i)=>surfaceHeight(p.x+Math.cos(i*Math.PI/6)*radius,p.z+Math.sin(i*Math.PI/6)*radius,false));
        let depth=.04;
        if(palm)depth=PALM_PLANTING_DEPTH[p.key];
        y=Math.min(surfaceHeight(p.x,p.z,false),...samples)-depth*scale[1]+(o.lift||0);
      } else {
        const transformed=vertices.map(v=>rotatePoint(v.map((n,i)=>n*scale[i]),q));
        const bottom=Math.min(...transformed.map(v=>v[1]));
        const top=Math.max(...transformed.map(v=>v[1]));
        support=transformed.filter(v=>v[1]<bottom+(rock?(top-bottom)*.25:.045));
        const rises=support.map(v=>surfaceHeight(p.x+v[0],p.z+v[2])-v[1]);
        // Seat the lower quarter of an outcrop into the slope; anchoring only its
        // single lowest vertex leaves the downhill face visibly suspended.
        y=(rock?Math.min(...rises):Math.max(...rises))+(o.lift||0);
      }
      for(const e of p.entities)e.position[1]=+y.toFixed(5);
      const gaps=support.map(v=>y+v[1]-surfaceHeight(p.x+v[0],p.z+v[2]));
      audit.push({id:first.id,key:p.key,name:first.name,position:first.position,policy:palm?'buried root collar':natural?'planted base':rock?'embedded outcrop':'mesh support',maxSupportGap:gaps.length?+Math.max(...gaps).toFixed(4):null});
    }
    return audit;
  }
  function entity(e){const result={id:nextId++,...e};scene.entities.push(result);return result;}
  function material(value,options={}) {
    if(typeof value==='string')return value;
    const spec=Array.isArray(value)?{color:value.length===3?[...value,1]:value}:value||{color:[0.8,0.8,0.8,1]};
    const sig=JSON.stringify({...spec,...options});
    const prev=scene.materials.find(m=>m._signature===sig);if(prev)return prev.name;
    const m={name:`island_material_${materialId++}`,roughness:0.9,...spec,...options};
    Object.defineProperty(m,'_signature',{value:sig,enumerable:false});scene.materials.push(m);return m.name;
  }
  function useMesh(part) {
    const name=path.basename(part.glb,'.glb');
    if(!scene.meshes.some(m=>m.name===name))scene.meshes.push({name,gltf:part.glb});
    if(part.cut&&!scene.materials.some(m=>m.name==='cut_'+part.cut)){
      scene.materials.push(part.cut==='glass'?{name:'cut_glass',color:[0.62,0.82,0.92,1],opacity:0.32,roughness:0.04,metallic:0.25,translucent:true,twoSided:true}:{name:'cut_'+part.cut,texture:`models/palmcity/textures/${part.cut}.png`,color:[1,1,1,1],roughness:0.9,alphaTest:true,twoSided:true});
    }
    return name;
  }
  const assemblyOccurrences=new Map();
  function place(key,x,z,yaw=0,o={}) {
    const a=catalog[key];if(!a)throw new Error('Missing island asset: '+key);
    const scale=Array.isArray(o.scale)?o.scale:[o.scale??1,o.scale??1,o.scale??1];
    const loose=o.physics===false?null:propBody(key,a);
    const y=o.y??height(x,z)-(o.grounded===false?0:a.min[1]*scale[1])+(o.lift??0);
    let first=null;const placedEntities=[];
    const assemblyKey=(o.editorKey||o.name||key)+'|'+key;
    const occurrence=assemblyOccurrences.get(assemblyKey)||0;
    assemblyOccurrences.set(assemblyKey,occurrence+1);
    const editorAssembly='generated-assembly:'+assemblyKey+'#'+occurrence;
    for(const part of a.parts){
      const e={name:o.name||key,mesh:useMesh(part),position:rounded([x,y,z]),rotation:quat(yaw,o.pitch,o.roll),scale,castShadows:o.shadows??true,
        editorAsset:key,editorAssembly};
      if(o.editorKey)e.editorKey=o.editorKey+'|'+path.basename(part.glb);
      if(part.cut)e.material=o.cutMaterials?.[part.cut]?material(o.cutMaterials[part.cut]):'cut_'+part.cut;else if(o.material)e.material=material(o.material);
      if(part.cut==='glass')e.castShadows=false;
      if(o.body&&!part.cut)e.body=o.body===true?{type:'static',shape:'box',size:a.max.map((v,i)=>v-a.min[i]),center:a.max.map((v,i)=>(v+a.min[i])/2)}:structuredClone(o.body);
      if(o.components&&!part.cut)e.components=structuredClone(o.components);
      if(loose&&!part.cut){e.body=structuredClone(loose);e.components=[...(e.components||[]),propComponent(key,a,scale)];}
      const placed=entity(e);placedEntities.push(placed);if(!first)first=placed;
    }
    placements.push({key,x,z,options:o,entities:placedEntities});
    return first;
  }
  function box(name,center,size,color,options={}) {
    if(!scene.meshes.some(m=>m.name==='island_unit_box'))scene.meshes.push({name:'island_unit_box',primitive:'box',size:[1,1,1]});
    const e={name,mesh:'island_unit_box',position:rounded(center),rotation:quat(options.yaw||0,options.pitch||0,options.roll||0),scale:size,material:material(color),castShadows:options.shadows??true};
    if(options.body!==false)e.body=typeof options.body==='object'?options.body:{type:'static',shape:'box',size:[1,1,1],friction:0.8};
    if(options.components)e.components=options.components;
    return entity(e);
  }
  function plane(name,center,size,color,options={}) {
    const meshName=`island_plane_${scene.meshes.length}`;
    scene.meshes.push({name:meshName,primitive:'plane',size});
    const e={name,mesh:meshName,position:rounded(center),rotation:quat(options.yaw||0),material:material(color),castShadows:options.shadows??false};
    if(options.body)e.body=typeof options.body==='object'?options.body:{type:'static',shape:'mesh'};
    return entity(e);
  }
  function pathRibbon(name,points,width,color,options={}) {
    terrainSamples.clear();
    // A 3D point is [x,y,z], a 2D one [x,z]. Register grading now, but defer
    // every surface mesh until all district paths have finished changing terrain.
    const p=points.map(q=>q.length===3?{x:q[0],y:q[1],z:q[2]}:{x:q[0],y:height(q[0],q[1]),z:q[1]});
    if(options.grade!==false)for(let i=1;i<p.length;i++)grades.push({a:[p[i-1].x,p[i-1].z],b:[p[i].x,p[i].z],ya:p[i-1].y,yb:p[i].y,width,blend:options.blend??3});
    const vertices=p.map((v,i)=>{
      const a=p[Math.max(0,i-1)],b=p[Math.min(p.length-1,i+1)];
      let ux=v.x-a.x,uz=v.z-a.z,vx=b.x-v.x,vz=b.z-v.z;
      if(i===0){ux=vx;uz=vz;}if(i===p.length-1){vx=ux;vz=uz;}
      const ul=Math.hypot(ux,uz)||1,vl=Math.hypot(vx,vz)||1;
      let nx=-uz/ul-vz/vl,nz=ux/ul+vx/vl,len=Math.hypot(nx,nz)||1;nx/=len;nz/=len;
      const miter=Math.min(2,1/Math.max(.5,nx*(-vz/vl)+nz*(vx/vl)));
      return {...v,nx:nx*miter,nz:nz*miter};
    });
    const meshName=`island_path_${pathId++}`,file=`models/island/${meshName}.glb`,m=material(pathMaterial(ROOT,name,color)),polys=[];
    let distance=0;
    for(let i=1;i<vertices.length;i++) {
      const a=vertices[i-1],b=vertices[i],length=Math.hypot(b.x-a.x,b.z-a.z);
      polys.push(ccw([[a.x-a.nx*width/2,a.z-a.nz*width/2],[a.x+a.nx*width/2,a.z+a.nz*width/2],[b.x+b.nx*width/2,b.z+b.nz*width/2],[b.x-b.nx*width/2,b.z-b.nz*width/2]]));
      distance+=length;
    }
    // The ribbon follows the same triangles as the ground. A small surface
    // allowance avoids coplanarity without suspending every edge six cm in air.
    ribbons.push({name,file,width,polys,lift:Math.max(.015,options.lift??.015),priority:options.priority??(/road|estate approach|cart bay/i.test(name)?20:10),sequence:ribbons.length});
    scene.meshes.push({name:meshName,gltf:file});
    const e=entity({name,mesh:meshName,material:m,position:[0,0,0],castShadows:false,body:{type:'static',shape:'mesh'}});
    paths.push({name,points:p.map(v=>[v.x,v.y,v.z]),width,length:distance});return e;
  }
  function savePaths(){
    const blockers=covers.map(c=>({poly:[[c.x0,c.z0],[c.x1,c.z0],[c.x1,c.z1],[c.x0,c.z1]],bounds:[c.x0,c.z0,c.x1,c.z1]})),samples=new Map(),normals=new Map(),{x0,z0,step}=TERRAIN;
    const sample=(i,j)=>{const k=i+','+j;if(!samples.has(k))samples.set(k,height(x0+i*step,z0+j*step));return samples.get(k);};
    const normal=(i,j)=>{
      const key=i+','+j;
      if(!normals.has(key)){
        const x=x0+i*step,z=z0+j*step,hx=height(x+.5,z)-height(x-.5,z),hz=height(x,z+.5)-height(x,z-.5),length=Math.hypot(hx,1,hz);
        normals.set(key,[-hx/length,1/length,-hz/length]);
      }
      return normals.get(key);
    };
    for(const r of [...ribbons].sort((a,b)=>b.priority-a.priority||a.sequence-b.sequence)){
      const prim=primitive({name:r.name,color:[1,1,1,1]});
      for(const footprint of r.polys){
        const bounds=polygonBounds(footprint);let pieces=[footprint];
        // Preserve a continuous main road at junctions; each lower-priority
        // surface ends exactly on its edge, with no coplanar overlapping faces.
        for(const block of blockers){
          if(!overlap(bounds,block.bounds))continue;
          pieces=pieces.flatMap(p=>overlap(polygonBounds(p),block.bounds)?subtractConvex(p,block.poly):[p]);
        }
        for(const piece of pieces){
          const b=polygonBounds(piece),i0=Math.floor((b[0]-x0)/step),i1=Math.floor((b[2]-x0)/step),j0=Math.floor((b[1]-z0)/step),j1=Math.floor((b[3]-z0)/step);
          for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
            const x=x0+i*step,z=z0+j*step,ha=sample(i,j),hb=sample(i+1,j),hc=sample(i,j+1),hd=sample(i+1,j+1);
            for(let k=0;k<2;k++){
              const clip=k===0?[[x,z],[x+step,z],[x,z+step]]:[[x+step,z],[x+step,z+step],[x,z+step]];
              const poly=intersectConvex(piece,clip);if(poly.length<3||Math.abs(polygonArea(poly))<1e-8)continue;
              const start=prim.positions.length/3,ns=k===0?[normal(i,j),normal(i+1,j),normal(i,j+1)]:[normal(i+1,j),normal(i,j+1),normal(i+1,j+1)];
              for(const q of poly){
                const tx=(q[0]-x)/step,tz=(q[1]-z)/step,y=k===0?ha+(hb-ha)*tx+(hc-ha)*tz:hb*(1-tz)+hc*(1-tx)+hd*(tx+tz-1);
                // Match the terrain's smooth vertex normals instead of exposing
                // the underlying grid as alternating bright/dark path triangles.
                const weights=k===0?[1-tx-tz,tx,tz]:[1-tz,1-tx,tx+tz-1];
                const n=[0,1,2].map(axis=>ns.reduce((sum,v,i)=>sum+v[axis]*weights[i],0)),length=Math.hypot(...n);
                prim.positions.push(q[0],y+r.lift,q[1]);prim.normals.push(...n.map(v=>v/length));prim.uvs.push(q[0]/3,q[1]/3);
              }
              for(let n=1;n+1<poly.length;n++)prim.indices.push(start,start+n+1,start+n);
            }
          }
        }
        blockers.push({poly:footprint,bounds});
      }
      if(!prim.indices.length)throw new Error('Path completely hidden by another route: '+r.name);
      writeGlb(path.join(ROOT,r.file),r.name,[prim]);
    }
  }
  function saveTerrain() {
    terrainSamples.clear();
    const grounding=settlePlacements();
    savePaths();
    const surfaces=createTerrainMaterials({root:ROOT,terrain:TERRAIN,coastline,shoreDistance});
    const {x0,x1,z0,z1,step}=TERRAIN,nx=(x1-x0)/step+1,nz=(z1-z0)/step+1;
    const vertices=[];
    for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
      const x=x0+i*step,z=z0+j*step,h=height(x,z),hx=(height(x+.5,z)-height(x-.5,z)),hz=(height(x,z+.5)-height(x,z-.5)),len=Math.hypot(hx,1,hz);
      vertices.push({position:[x,h,z],normal:[-hx/len,1/len,-hz/len]});
    }
    const groups=new Map();
    for(let j=0;j<nz-1;j++)for(let i=0;i<nx-1;i++){
      const surface=surfaces.forCell(i,j);
      let group=groups.get(surface.key);
      if(!group){group={p:primitive(surface.material),indices:new Map()};groups.set(surface.key,group);}
      const at=index=>{
        if(group.indices.has(index))return group.indices.get(index);
        const v=vertices[index],n=group.p.positions.length/3;
        group.p.positions.push(...v.position);group.p.normals.push(...v.normal);group.p.uvs.push(...surface.uv(v.position[0],v.position[2]));
        group.indices.set(index,n);return n;
      };
      const a=at(j*nx+i),b=at(j*nx+i+1),c=at((j+1)*nx+i),d=at((j+1)*nx+i+1);
      group.p.indices.push(a,c,b,b,c,d);
    }
    const file='models/island/terrain.glb';writeGlb(path.join(ROOT,file),'Palm Island terrain',[...groups.values()].map(g=>g.p));
    if(!scene.meshes.some(m=>m.name==='island_terrain'))scene.meshes.unshift({name:'island_terrain',gltf:file});
    if(!scene.entities.some(e=>e.name==='Palm Island ground'))entity({name:'Palm Island ground',mesh:'island_terrain',position:[0,0,0],castShadows:true,body:{type:'static',shape:'mesh',friction:0.85}});
    fs.mkdirSync(path.join(ROOT,'.sgpu/review'),{recursive:true});
    fs.writeFileSync(path.join(ROOT,'.sgpu/review/grounding-audit.json'),JSON.stringify(grounding,null,2)+'\n');
    return {triangles:(nx-1)*(nz-1)*2,coastline,paths,bounds:[x0,z0,x1,z1],anchors};
  }
  return {scene,catalog,place,box,plane,path:pathRibbon,route:pathRibbon,height,ground:height,surfaceHeight,pad,cover,material,entity,useMesh,saveTerrain,anchors,coastline,shoreDistance,paths,placements};
}
