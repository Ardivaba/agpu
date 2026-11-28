// Pure authoring audit: no scene generation, terrain writes or GPU launch.
// Run: node examples/palm-island/tools/audit-mansion.mjs
import path from 'node:path';
import { createWorld, ROOT } from './world.mjs';
import { buildMansion } from './mansion.mjs';
import { readGeometry, transformPoint } from './geometry.mjs';
import { interiorAssets } from './interior-assets.mjs';

const world=createWorld();
world.path=()=>null;
buildMansion(world);
const entities=world.scene.entities.filter(e=>e.mesh);
const cube=[-.5,.5].flatMap(x=>[-.5,.5].flatMap(y=>[-.5,.5].map(z=>[x,y,z])));
const cached=new Map();
function bounds(e) {
  if(cached.has(e))return cached.get(e);
  const source=e.mesh==='island_unit_box'?cube:readGeometry(path.join(ROOT,world.scene.meshes.find(m=>m.name===e.mesh).gltf)).vertices;
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(const v of source) {
    const p=transformPoint(v,e);
    for(let i=0;i<3;i++){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i]);}
  }
  const b={min,max};cached.set(e,b);return b;
}
const overlap=(a,b)=>[0,1,2].map(i=>Math.min(a.max[i],b.max[i])-Math.max(a.min[i],b.min[i]));
const result={entities:entities.length,coplanarWalkSurfaceOverlaps:[],furnitureWallIntersections:[],duplicateGeometry:[],invalidTransforms:[],wallFinishMismatches:[],unsupportedColumns:[],verandaFloorGaps:[]};

// Compare imported plaster to adjacent authored walls. This catches FBX
// fallback-white materials even when transforms and geometry are valid.
const finish=world.scene.materials.find(m=>m.name===entities.find(e=>/solid bay/.test(e.name)).material).color;
for(const p of readGeometry(path.join(ROOT,world.catalog.win_d_yellow.parts[0].glb)).primitives){
  if(!/^Plaster_/.test(p.material.name))continue;
  const color=p.material.pbrMetallicRoughness.baseColorFactor;
  if(color.some((v,i)=>Math.abs(v-finish[i])>.001))result.wallFinishMismatches.push({slot:p.material.name,color,adjacent:finish});
}
for(const e of entities.filter(e=>/solid bay|window sill wall|entrance stucco| rooms wall$| separation wall$| divider wall$/.test(e.name))){
  const color=world.scene.materials.find(m=>m.name===e.material)?.color;
  if(!color||color.some((v,i)=>Math.abs(v-finish[i])>.001))result.wallFinishMismatches.push({entity:e.name,color,adjacent:finish});
}
// Check the real source bounds against floor and slab/ceiling geometry, rather
// than assuming that a column's FBX pivot is at its foot or its top is 3 metres.
const slabs=entities.filter(e=>/ground floor terrazzo|upper floor .*slab|upper floor .*landing|roof ceiling|garden balcony slab|terrace north apron/.test(e.name));
for(const e of entities.filter(e=>e.mesh==='pillar_2')){
  const a=bounds(e),touching=slabs.filter(s=>{const b=bounds(s);return overlap(a,b)[0]>0&&overlap(a,b)[2]>0;});
  const foot=touching.some(s=>Math.abs(bounds(s).max[1]-a.min[1])<.025);
  const head=touching.some(s=>Math.abs(bounds(s).min[1]-a.max[1])<.025);
  if(!foot||!head)result.unsupportedColumns.push({entity:e.name,position:e.position,foot,head});
}

// These are exposed top faces, not buried joins between columns and beams.
const surfaceNames=/veranda floor|house foundation|ground floor|upper floor|garden balcony slab|roof ceiling|roof central cap|terrace foundation|terrace .*apron|terrace .*promenade|pool limestone|pavilion foundation|pavilion floor|pavilion connection|pavilion north walk|arrival court|arrival paving joint|first floor stringcourse|roof cornice|stone band|paving joint/;
const surfaces=entities.filter(e=>e.mesh==='island_unit_box'&&surfaceNames.test(e.name));
const veranda=entities.filter(e=>/veranda floor|terrace north apron/.test(e.name));
for(let x=-107.25;x<-87.5;x+=.5)for(let z=-35.25;z<-32.9;z+=.5){
  if(!veranda.some(e=>{const b=bounds(e);return x>=b.min[0]&&x<=b.max[0]&&z>=b.min[2]&&z<=b.max[2]&&Math.abs(b.max[1]-5.2)<.001;}))result.verandaFloorGaps.push([x,z]);
}
for(let i=0;i<surfaces.length;i++)for(let j=i+1;j<surfaces.length;j++) {
  const a=bounds(surfaces[i]),b=bounds(surfaces[j]),o=overlap(a,b);
  if(Math.abs(a.max[1]-b.max[1])<1e-5&&o[0]>1e-4&&o[2]>1e-4)
    result.coplanarWalkSurfaceOverlaps.push({a:surfaces[i].name,b:surfaces[j].name,area:o[0]*o[2]});
}

// Check actual transformed source geometry bounds, including asset pivots.
// Architecture tests are confined to the house; ladders intentionally contact
// pool coping and plants intentionally root in their planters.
const walls=entities.filter(e=>{
  const [x,,z]=e.position;
  return x>=-108&&x<=-87&&z>=-48.2&&z<=-35.3&&
    (/solid bay|window \d|window sill wall|entrance stucco|entrance limestone|pilaster|Synty column/.test(e.name)||
      (e.mesh==='island_unit_box'&&/wall$|separation wall|divider wall/.test(e.name)));
});
const furnitureMeshes=new Set(['chair2','chair_1','deck_chair','smalltable','table_outdoor','toilet','sofa','couch','planter_2','planter_bench','palm_small_3','stereo','cooler','bag']);
for(const key of Object.keys(interiorAssets))furnitureMeshes.add(key);
const furnitureNames=/bed walnut|bed mattress|bed headboard|bedroom wardrobe|bedside table cabinet|study desk|study bookcase|preparation cabinet|return cabinet|pantry tall cabinet|sideboard cabinet|console cabinet|vanity cabinet|shower tray|shower privacy screen/;
const furniture=entities.filter(e=>furnitureMeshes.has(e.mesh)||(e.mesh==='island_unit_box'&&furnitureNames.test(e.name)));
for(const prop of furniture)for(const wall of walls) {
  const o=overlap(bounds(prop),bounds(wall));
  if(o.every(v=>v>.01))result.furnitureWallIntersections.push({prop:prop.name,position:prop.position,wall:wall.name,overlap:o});
}

const seen=new Map();
for(const e of entities) {
  const values=[...e.position,...(e.rotation||[]),...(e.scale||[])];
  if(values.some(v=>!Number.isFinite(v)))result.invalidTransforms.push(e.name);
  const signature=JSON.stringify([e.mesh,e.material||null,...values.map(v=>+v.toFixed(4))]);
  if(seen.has(signature))result.duplicateGeometry.push([seen.get(signature),e.name]);
  else seen.set(signature,e.name);
}
console.log(JSON.stringify(result,null,2));
if(Object.entries(result).some(([key,value])=>key!=='entities'&&value.length))process.exitCode=1;
