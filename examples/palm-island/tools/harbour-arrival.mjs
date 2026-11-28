import path from 'node:path';
import { ROOT, writeGlb } from './world.mjs';

// A small working harbour, not a vehicle road ending at a gangway. Metres, Y up.
// The court joins the existing 2 m quay flush. A 6 m turning aisle separates
// north-side deliveries/cart bays from the southern cycle and waiting terrace.
export function buildHarbourArrival(world) {
  const {place,box,catalog}=world;
  const floor=2,solid={type:'static',shape:'mesh'};
  world.pad('Harbour arrival formation',-95.3,26,18,25,1.985,4);
  const concrete='../palmcity/textures/concrete_triplaner_01.png';
  function slab(name,x0,z0,x1,z1,tint) {
    const cx=(x0+x1)/2,cz=(z0+z1)/2,sx=x1-x0,sz=z1-z0;
    // Physical thickness prevents exposed floating edges; world-space UVs keep
    // the Synty concrete at a consistent scale across the adjoining slabs.
    const p={positions:[],normals:[],uvs:[],indices:[],material:{uri:concrete,color:tint,roughness:.96}};
    const quad=(v,n)=>{const base=p.positions.length/3;for(const q of v){p.positions.push(...q);p.normals.push(...n);p.uvs.push((q[0]+cx)/3,(q[2]+cz)/3);}p.indices.push(base,base+1,base+2,base,base+2,base+3);};
    const a=sx/2,b=sz/2;
    quad([[-a,.12,-b],[-a,.12,b],[a,.12,b],[a,.12,-b]],[0,1,0]);
    quad([[-a,-.12,-b],[-a,.12,-b],[a,.12,-b],[a,-.12,-b]],[0,0,-1]);
    quad([[a,-.12,b],[a,.12,b],[-a,.12,b],[-a,-.12,b]],[0,0,1]);
    quad([[-a,-.12,b],[-a,.12,b],[-a,.12,-b],[-a,-.12,-b]],[-1,0,0]);
    quad([[a,-.12,-b],[a,.12,-b],[a,.12,b],[a,-.12,b]],[1,0,0]);
    const mesh='harbour_'+name.replaceAll(' ','_'),file='models/island/'+mesh+'.glb';
    writeGlb(path.join(ROOT,file),mesh,[p]);world.scene.meshes.push({name:mesh,gltf:file});
    world.entity({name:'Harbour / '+name,mesh,position:[cx,floor-.12,cz],body:{type:'static',shape:'box',size:[sx,.24,sz],friction:.8}});
    world.cover(x0,z0,x1,z1);
  }
  slab('arrival court',-104.3,18,-86.3,31.5,[.53,.55,.52,1]);
  slab('visitor terrace',-104.3,31.5,-87.3,38.5,[.79,.75,.64,1]);
  slab('service bays',-104.3,13,-92.3,18,[.58,.59,.54,1]);
  const P=(key,x,z,yaw=0,name=key,extra={})=>{
    const scale=extra.scale??1,sy=Array.isArray(scale)?scale[1]:scale;
    return place(key,x,z,yaw,{y:floor-catalog[key].min[1]*sy,name:'Harbour / '+name,body:true,...extra});
  };
  // Markings are millimetres above the pavement, not overlapping road planes.
  const paint=[.85,.80,.59,1];
  const line=(name,x,z,sx,sz)=>box('Harbour / '+name,[x,floor+.003,z],[sx,.004,sz],paint,{body:false});
  for(const x of [-99.3,-95.8,-92.35])line('cart bay line',x,15.5,.07,4.7);
  line('cart bay heads',-95.8,13.25,6.9,.07);
  // Two compact service-cart spaces; full-size vans unload in the wider apron.
  for(const x of [-97.55,-94.05])P('harbour_parking_stop',x-1.1,13.65,90,'Synty cart wheel stop',{scale:[.7,1,.44]});
  P('sign_pole_1',-92.75,13.4,0,'cart parking sign post');
  place('harbour_parking_sign',-92.75,13.46,0,{y:4.05,name:'Harbour / cart parking sign',physics:false});
  // Keep the full central quay/road axis clear for hand carts and foot traffic.
  for(const z of [20.5,29.5])P('bollard_2',-103.25,z,0,'quay pedestrian gateway bollard');
  for(const x of [-101.4,-98.6,-88.4])P('bollard_2',x,31.8,0,'terrace edge bollard');
  for(const x of [-103,-101.5,-100,-98.5,-97,-95.5,-94,-92.5,-91,-89.5,-88])
    line('pedestrian edge inlay',x,31.25,.9,.08);
  // Four metres of open paving remains between the shelter and the cycle racks.
  P('pavilion',-101.2,35.1,0,'Synty shaded waiting pavilion',{body:solid,scale:.6});
  P('pier_bench',-101.4,36.6,180,'waiting bench');
  P('bin_2',-98.6,37.65,180,'visitor recycling bin');
  for(const x of [-95.6,-92.9])P('harbour_bike_stand',x,36.55,0,'Synty cycle rack');
  P('parked_bicycle',-95.9,35.65,0,'Marina red visitor bicycle');
  P('parked_bicycle',-92.6,35.65,0,'Harbour staff bicycle');
  P('sign_pole_1',-90.9,37.4,0,'cycle parking sign post');
  place('harbour_bike_sign',-90.9,37.46,0,{y:4.05,name:'Harbour / cycle parking sign',physics:false});
  // A place to wait facing the boats, outside the cycle manoeuvring space.
  P('bench_1',-88.2,34.7,-90,'harbour-view bench');
  for(const [x,z,yaw]of [[-88.7,37.7,0],[-97.2,37.7,0]]) {
    P('planter_4',x,z,yaw,'terrace planted trough');
    for(const dx of [-.7,.65])place('bush_2',x+dx,z,dx*80,{y:2.57,scale:.38,name:'Harbour / trough coastal shrub',physics:false});
  }
  // Deliveries are gathered beside the shop, with a 2 m gap to unload from
  // the court. Pallets and crates are genuinely loose, with physical bodies.
  const loose=(key,x,z,yaw,y,mass,name)=>{
    const a=catalog[key],size=a.max.map((v,i)=>v-a.min[i]);
    return place(key,x,z,yaw,{y,name:'Harbour / '+name,body:{type:'dynamic',shape:'box',size,center:a.max.map((v,i)=>(v+a.min[i])/2),mass,friction:.85,restitution:.02,linear_damping:.2,angular_damping:.8,category:8193},components:[{type:'PalmProp',PushRadius:.5,HalfHeight:size[1]/2}]});
  };
  loose('harbour_pallet',-102.6,14.35,0,floor,22,'delivery pallet');
  for(const x of [-102.95,-102.2])loose('crate',x,14.35,90,floor+catalog.harbour_pallet.max[1]+.012,8,'stores crate');
  P('cone',-100.5,14.1,0,'unloading bay corner cone');
  // Low Synty timber fencing defines the back of the service bays without
  // blocking the garden walk or introducing a suburban wall beside the sea.
  for(const x of [-104.3,-101.8,-99.3,-96.8,-94.3])P('fence',x,12.65,0,'service garden fence',{body:solid,material:[.48,.53,.48,1]});
  for(const x of [-104.3,-101.8,-99.3,-96.8,-94.3,-91.8])P('fence_post',x,12.65,0,'service garden fence post',{material:[.48,.53,.48,1]});
  // Fittings are activated by buildNight's existing Synty globe-lamp support.
  for(const [x,z,yaw]of [[-103.6,32.2,90],[-87.9,30.7,-90],[-100.1,13.45,0]])
    P('pier_lamp',x,z,yaw,'arrival court globe lamp',{body:true});
  // Keep the grove exclusion in build-island.mjs clear of this footprint.
  world.harbourArrival={bounds:[-105,12,-85,40],floor,turningAisle:[-102,20,-87,30]};
}
