// Reusable loose-prop defaults. Fixed fixtures opt out with physics:false.
// Masses are kilograms; shapes are in the source model's metre coordinates.
const masses={beach_ball:.18,ring:.65,pool_chair:2,bottle:.65,bottle_2:.65,cocktail:.35,cocktail_2:.35,
  bag:2.5,cooler:9,stereo:3,chair2:5,chair_1:5,smalltable:9,deck_chair:11,sofa:42,couch:48,towel:.3,
  interior_table:22,study_table_2:24,suite_coffee:8,suite_coffee_2:12,suite_bedside_2:12,
  suite_lamp_3:1.8,suite_couch:55,suite_armchair:16,suite_bed:95,
  book_closed:.4,book_closed_2:.6,book_open:.5,ceramic_cup:.3,house_flowers:1,
  coffee_machine:5,microwave:11,study_monitor:5,study_keyboard:.7,study_mouse:.1};
for(let i=1;i<=5;i++)masses['suite_pillow_'+i]=.4;
const floats=new Set(['beach_ball','ring','pool_chair']);
const child=(center,size)=>({shape:'box',center,size});
export function propBody(key,a){
  if(!(key in masses))return null;
  const size=a.max.map((v,i)=>Math.max(.025,v-a.min[i])),center=a.max.map((v,i)=>(v+a.min[i])/2);
  const body={type:'dynamic',shape:'box',size,center,mass:masses[key],friction:.65,restitution:.06,
    linear_damping:.12,angular_damping:.7,category:1|(floats.has(key)?4096:8192)};
  if(key==='beach_ball')Object.assign(body,{shape:'sphere',radius:.27,center:[0,0,0],restitution:.55,angular_damping:.15});
  if(key==='smalltable'){
    body.shape='compound';body.children=[child([0,.7478,0],[.894,.06,.894])];
    for(const x of [-.34,.34])for(const z of [-.34,.34])body.children.push(child([x,.3589,z],[.06,.7178,.06]));
  }
  if(key==='chair2'){
    body.shape='compound';body.children=[child([0,.445,0],[.50,.07,.55]),child([0,.7,-.27],[.49,.42,.065])];
    for(const x of [-.21,.21])for(const z of [-.245,.24])body.children.push(child([x,.205,z],[.055,.41,.055]));
  }
  if(['interior_table','study_table_2','suite_coffee','suite_coffee_2'].includes(key)){
    const y=a.max[1],sx=size[0],sz=size[2],top=.06;
    body.shape='compound';body.children=[child([center[0],y-top/2,center[2]],[sx,top,sz])];
    const pedestal=key==='study_table_2',width=pedestal?.48:.08;
    for(const x of [a.min[0]+width/2+.04,a.max[0]-width/2-.04])
      if(pedestal)body.children.push(child([x,(y-top)/2,center[2]],[width,y-top,sz-.08]));
      else for(const z of [a.min[2]+.08,a.max[2]-.08])body.children.push(child([x,(y-top)/2,z],[width,y-top,.08]));
  }
  if(key==='suite_bed'){
    body.shape='compound';body.children=[child([0,.30,.05],[2.09,.65,2.44]),child([0,.81,-1.18],[2.09,1.67,.18])];
    body.friction=.8;
  }
  return body;
}
export function propComponent(key,a,scale){
  return {type:'PalmProp',Buoyant:floats.has(key),PushRadius:Math.min(1.2,Math.max(a.max[0]-a.min[0],a.max[2]-a.min[2])*.5*Math.max(scale[0],scale[2])),
    HalfHeight:Math.max(.04,(a.max[1]-a.min[1])*.5*scale[1])};
}

// Count loose objects after furnishings and lighting have been authored.
export function finishMansionPhysics(world){
  return {looseBodies:world.scene.entities.filter(e=>e.components?.some(c=>c.type==='PalmProp')).length};
}
