import { quat } from './world.mjs';
import { transformPoint } from './geometry.mjs';

// Room authors place furniture by its measured footprint and support surface.
export function casinoRoomApi(world,room) {
  const {catalog,place,entity,scene}=world;
  function F(key,x,z,yaw=0,floor=5.2,options={}) {
    const a=catalog[key];if(!a)throw new Error('Missing room asset '+key);
    const s=options.scale??1,scale=Array.isArray(s)?s:[s,s,s];
    const q=quat(yaw,options.pitch||0,options.roll||0),length=Math.hypot(...q),rotation=q.map(v=>v/length);
    const points=[];
    for(const px of [a.min[0],a.max[0]])for(const py of [a.min[1],a.max[1]])for(const pz of [a.min[2],a.max[2]])
      points.push(transformPoint([px,py,pz],{position:[0,0,0],rotation,scale}));
    const lo=[0,1,2].map(i=>Math.min(...points.map(p=>p[i]))),hi=[0,1,2].map(i=>Math.max(...points.map(p=>p[i])));
    const {fixed,loose,mass=5,...extra}=options;
    const center=a.max.map((v,i)=>(v+a.min[i])/2),size=a.max.map((v,i)=>Math.max(.015,v-a.min[i]));
    const body=options.body??(loose?{type:'dynamic',shape:'box',size,center,mass,friction:.7,restitution:.03,linear_damping:.12,angular_damping:.7,category:8193}:fixed?true:false);
    const components=[...(options.components||[]),...(loose?[{type:'PalmProp',HalfHeight:(hi[1]-lo[1])/2,PushRadius:Math.min(1.2,Math.max(hi[0]-lo[0],hi[2]-lo[2])/2)}]:[])];
    const first=scene.entities.length;
    const root=place(key,x-(lo[0]+hi[0])/2,z-(lo[2]+hi[2])/2,yaw,
      {...extra,y:floor-lo[1],scale,physics:false,body,components,name:'Casino / '+room+' / '+(options.name||key)});
    for(const part of scene.entities.slice(first)){
      part.rotation=[...rotation];
      if(part!==root&&body?.type==='dynamic')part.components=[{type:'PalmPropPart',Root:root.id,Offset:[0,0,0]}];
    }
    return root;
  }
  function light(key,x,z,ceiling=8.2057,power=1.5,range=6) {
    const a=catalog[key],height=a.max[1]-a.min[1];
    const root=F(key,x,z,0,ceiling-height,{physics:false,name:'ceiling fixture '+key});
    entity({name:'Casino / '+room+' / fitted light',position:[x,ceiling-height-.035,z],components:[
      {type:'SyntyLamp',Tint:[1,.81,.59,1],Intensity:power,Range:range,NightOnly:false,Shadows:true,SourceRadius:.045,Direction:[0,-1,0],Cone:.12},
    ]});
    return root;
  }
  return {F,light};
}
