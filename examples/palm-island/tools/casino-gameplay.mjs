// Attach play to the existing Synty furniture without duplicating props.
// Call after both room floors and the arrival court have been assembled.
import fs from 'node:fs';
import path from 'node:path';
import {ROOT,writeGlb} from './world.mjs';
import {readGeometry,transformPoint} from './geometry.mjs';

// Measured cushion/seat surfaces, in source metres. All inspected sources face
// +Z (backs at -Z); the two bench sources have differently shaped seat surfaces.
const seatSurfaces={
  'SM_Prop_Manager_Chair_01':.4349,'SM_Prop_Chair_Suite_02':.5406,
  'SM_Prop_Cafe_Chair_01':.4739,'SM_Prop_Chair_01':.8113,
  'SM_Prop_Chair_02':.4549,'SM_Prop_Bar_Stool_01':.7146,
  'SM_Prop_Sofa_01':.4388,'SM_Prop_Bench_Pew_01':.5503,
  'SM_Prop_Bench_Seat_01':.4747,
};

function splitSourceReels(world,stations){
  const {scene,catalog,entity}=world,file=path.join(ROOT,catalog.main_slot_reels.parts[0].glb);
  const b=fs.readFileSync(file),g=JSON.parse(b.subarray(20,20+b.readUInt32LE(12))),source=readGeometry(file);
  const centers=[-.226691,-.113344,0,.113344,.226691],y=1.372820377,z=-.034077443;
  const groups=Array.from({length:6},()=>[]),symbols=Array.from({length:5},()=>Array(12).fill(-1));
  const symbolGrid=[[0,1,2],[3,4,2],[5,6,7],[3,8,4],[3,9,6]],us=[.047,.101,.157,.211,.265],vs=[.867,.915,.964];
  const closest=(values,x)=>values.reduce((best,v,i)=>Math.abs(v-x)<Math.abs(values[best]-x)?i:best,0);
  for(const p of source.primitives){
    const bins=Array.from({length:6},()=>[]);
    for(let i=0;i<p.indices.length;i+=3){
      const tri=p.indices.slice(i,i+3),mid=[0,1,2].map(k=>tri.reduce((s,j)=>s+p.positions[j*3+k]/3,0));
      const index=p.material.name==='PolygonCasino_01_A'?5:closest(centers,mid[0]);bins[index].push(...tri);
      if(p.material.name==='Games_01'){
        // Adjacent triangles share one of twelve flat source reel faces.
        const angle=Math.atan2(mid[1]-y,mid[2]-z)*180/Math.PI;
        const stop=((Math.round((165-angle)/30)%12)+12)%12;
        const uv=[0,1].map(k=>tri.reduce((s,j)=>s+p.uvs[j*2+k]/3,0));
        symbols[index][stop]=symbolGrid[closest(us,uv[0])][closest(vs,uv[1])];
      }
    }
    const base=p.material.pbrMetallicRoughness,uri=g.images[g.textures[base.baseColorTexture.index].source].uri;
    for(let i=0;i<6;i++)if(bins[i].length)groups[i].push({...p,indices:bins[i],
      positions:i===5?p.positions:p.positions.map((v,k)=>v-[centers[i],y,z][k%3]),
      material:{name:p.material.name,uri,color:base.baseColorFactor,roughness:base.roughnessFactor}});
  }
  for(const map of symbols)if(map.some(s=>s<0))throw Error('Source reel face has no inspected symbol');
  for(let i=0;i<6;i++){
    const name='casino_play_reel_'+i,gltf='models/palmcity/'+name+'.glb';
    writeGlb(path.join(ROOT,gltf),name,groups[i]);scene.meshes.push({name,gltf});
  }
  for(const old of scene.entities.filter(e=>e.name?.startsWith('Casino / Gaming main / slot reels '))){
    const number=old.name.split(' ').at(-1),cabinet=scene.entities.find(e=>e.name==='Casino / Gaming main / slot cabinet '+number);
    const station=stations.find(s=>s.name==='Casino / Gaming main / slot stool '+number);if(!cabinet||!station)throw Error('Slot assembly missing');
    old.mesh='casino_play_reel_5';
    for(let i=0;i<5;i++)entity({name:'Casino / Gameplay / slot '+number+' source cylinder '+(i+1),mesh:'casino_play_reel_'+i,
      position:transformPoint([centers[i],y,z],cabinet),rotation:cabinet.rotation,components:[{type:'PalmCasinoReel',Cabinet:cabinet.id,Station:station.entity,Index:i,
        Pivot:[centers[i],y,z],Symbols0:symbols[i].slice(0,4),Symbols1:symbols[i].slice(4,8),Symbols2:symbols[i].slice(8,12)}]});
  }
}

export function buildCasinoGameplay(world){
  const {scene,catalog,entity}=world,stations=[];
  for(const e of scene.entities.filter(e=>e.name?.startsWith('Casino /')&&e.mesh&&e.body)){
    const a=catalog[e.mesh];if(!a)continue;
    const name=a.original||'';
    if(!/Chair|Sofa|Bench|Stool/.test(name))continue;
    const height=seatSurfaces[name];
    if(height===undefined)throw Error('Measure sitting surface before registering '+e.mesh+' ('+name+')');
    const s=e.scale||[1,1,1],cx=(a.min[0]+a.max[0])/2,cz=(a.min[2]+a.max[2])/2;
    let kind=0;
    if(e.name.startsWith('Casino / Gaming main / slot stool '))kind=1;
    if(e.name.startsWith('Casino / Gaming main / blackjack player chair '))kind=2;
    const component={type:'PalmCasinoStation',Kind:kind,EyeLocal:[cx*s[0],height*s[1]+.75,cz*s[2]],FrontLocal:[0,0,1],Reach:kind?1.7:1.5};
    e.components=[...(e.components||[]),component];
    stations.push({entity:e.id,name:e.name,kind,seatHeight:height*s[1],eyeLocal:component.EyeLocal});
  }
  splitSourceReels(world,stations);
  const controller=entity({name:'Casino / Gameplay / local games and seating',position:[25,5.2,-20],components:[{type:'PalmCasino'}]});
  if(world.casino)world.casino.gameplay={controller:controller.id,stations,startingChips:1000,blackjack:'Single deck, dealer stands on all 17, blackjack 3:2, double on first two cards, no split or insurance',slotReturns:'Consecutive matching from left: 2 returns stake, 3 pays 5x, 4 pays 15x, 5 pays 50x; includes stake'};
  return {controller:controller.id,stations};
}
