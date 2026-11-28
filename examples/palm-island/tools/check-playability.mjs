// Script real GPU input and inspect the resulting component state. These are
// traversal/interaction checks, not a second implementation of the controllers.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './world.mjs';
import { readGeometry, transformPoint } from './geometry.mjs';
const repo=path.resolve(ROOT,'../..'),out=path.join(ROOT,'.sgpu/review');
fs.mkdirSync(out,{recursive:true});
const authored=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json'),'utf8'));
const prop=(all,name)=>all.find(c=>c.type==='PalmProp'&&authored.entities.find(e=>e.id===c.entity)?.name===name);
const mansionDoorIds=new Set(authored.entities.filter(e=>e.name?.startsWith('estate /')&&e.components?.some(c=>c.type==='PalmDoor')).map(e=>e.id));
const doors=all=>all.filter(c=>c.type==='PalmDoor'&&mansionDoorIds.has(c.entity));
const casinoDoorIds=new Set(authored.entities.filter(e=>e.name?.startsWith('Casino /')&&e.components?.some(c=>c.type==='PalmDoor')).map(e=>e.id));
const casinoDoors=all=>all.filter(c=>c.type==='PalmDoor'&&casinoDoorIds.has(c.entity));
const casinoDoorSettings=open=>[...casinoDoorIds].map(id=>id+':PalmDoor:StartOpen='+open);
const casinoProps=new Map(authored.entities.filter(e=>e.name?.startsWith('Casino /')&&e.components?.some(c=>c.type==='PalmProp')).map(e=>[e.id,{e,center:transformPoint(e.body.center||[0,0,0],e)}]));
const closedDoorCenters=new Map(authored.entities.filter(e=>e.components?.some(c=>c.type==='PalmDoor')).map(e=>{
  const source=readGeometry(path.join(ROOT,authored.meshes.find(m=>m.name===e.mesh).gltf)).vertices;
  const center=[0,1,2].map(i=>(Math.min(...source.map(v=>v[i]))+Math.max(...source.map(v=>v[i])))/2);
  return [e.id,transformPoint(center,e)];
}));
const bedroomDoor=authored.entities.find(e=>e.name==='estate / upper north rooms 4.2 Synty door').id;
const casinoOfficeDoor=authored.entities.find(e=>e.name==='Casino / Door / Manager office access').id;
const casinoCubicleDoor=authored.entities.find(e=>e.name==='Casino / Washrooms / cubicle privacy door 1').id;
const upperFloor=JSON.parse(fs.readFileSync(path.join(ROOT,'layout.json'),'utf8')).casino.upper.floor;
const cases=[
  ...[16.5,31.8].map((x,i)=>({name:'casino-court-'+(i?'east':'west'),start:[x,5.25,15],yaw:180,
    input:'30:87:1;210:87:0',frames:250,check:c=>c.Feet[2]<3.5&&Math.abs(c.Feet[1]-5.2)<.04&&c.Grounded===1})),
  {name:'casino-court-entry',start:[16.5,5.25,1.8],yaw:90,input:'30:87:1;138:87:0;150:65:1;345:65:0',frames:390,set:casinoDoorSettings(true),
    check:c=>c.Feet[2]<-10.5&&Math.abs(c.Feet[1]-5.2)<.04&&c.Grounded===1},
  {name:'upper-public-up',start:[40.1,5.25,-6.75],yaw:180,speed:2,
    input:'30:87:1;150:87:0;165:68:1;255:68:0;270:83:1;390:83:0;405:65:1;615:65:0',frames:650,
    check:c=>c.Feet[0]>35.5&&c.Feet[0]<37&&Math.abs(c.Feet[1]-upperFloor)<.04&&c.Grounded===1},
  {name:'upper-public-down',start:[36.25,upperFloor+.05,-6.25],yaw:180,speed:2,set:casinoDoorSettings(true),
    input:'30:68:1;235:68:0;250:87:1;385:87:0;400:65:1;490:65:0;505:83:1;640:83:0;655:65:1;700:65:0;715:87:1;790:87:0;805:65:1;865:65:0',frames:900,
    check:c=>c.Feet[0]<37.2&&Math.abs(c.Feet[1]-5.2)<.04&&c.Grounded===1},
  {name:'upper-west-up',start:[1.3,5.25,-28.75],yaw:180,speed:2,set:casinoDoorSettings(true),
    input:'30:87:1;158:87:0;180:68:1;252:68:0;270:83:1;398:83:0;420:68:1;510:68:0',frames:550,
    check:c=>c.Feet[0]>6&&Math.abs(c.Feet[1]-upperFloor)<.04&&c.Grounded===1},
  {name:'upper-west-down',start:[6.75,upperFloor+.05,-28.75],yaw:270,speed:2,set:casinoDoorSettings(true),
    input:'30:87:1;120:87:0;135:68:1;263:68:0;278:87:1;350:87:0;365:65:1;493:65:0',frames:530,
    check:c=>c.Feet[0]<2&&c.Feet[2]>-30&&Math.abs(c.Feet[1]-5.2)<.04&&c.Grounded===1},
  ...[
    ['gallery',[36.25,-6.25],180,c=>c.Feet[2]<-23,300],
    ['north-gallery',[43,-23.75],270,c=>c.Feet[0]<19.5,390],
    ['restaurant',[36.25,-8.75],270,c=>c.Feet[0]<32,110],
    ['poker',[26.25,-23.75],180,c=>c.Feet[2]<-28,110],
    ['private-a',[36.25,-23.75],180,c=>c.Feet[2]<-28,125],
    ['private-b',[42.5,-23.75],180,c=>c.Feet[2]<-28,125],
    ['cocktail',[36.25,-18.75],90,c=>c.Feet[0]>40,110],
    ['kitchen',[18.75,-18.75],270,c=>c.Feet[0]<15,110],
    ['washrooms',[18.75,-12.5],270,c=>c.Feet[0]<11.5,185],
    ['security',[8.75,-28.75],180,c=>c.Feet[2]<-31.3,100],
    ['it',[18.75,-32.5],270,c=>c.Feet[0]<16,105],
    ['pantry',[18.75,-26.25],270,c=>c.Feet[0]<15.8,110],
    ['accessible',[18.75,-7.5],270,c=>c.Feet[0]<15.7,120],
    ['private-dining',[23.75,-23.75],0,c=>c.Feet[2]>-21.25,90],
    ['members',[31.25,-23.75],0,c=>c.Feet[2]>-20.5,115],
  ].map(([name,[x,z],yaw,inside,stop])=>({name:'upper-'+name,start:[x,upperFloor+.05,z],yaw,input:`30:87:1;${stop}:87:0`,frames:stop+40,
    check:c=>inside(c)&&Math.abs(c.Feet[1]-upperFloor)<.04&&c.Grounded===1})),
  {name:'upper-window-barrier',start:[23.75,upperFloor+.05,-6.3],yaw:0,input:'30:87:1;120:87:0',frames:160,
    check:c=>c.Feet[2]<-5.2&&c.Feet[2]>-5.8&&Math.abs(c.Feet[1]-upperFloor)<.04&&c.Grounded===1},
  {name:'upper-void-guard',start:[38.2,upperFloor+.05,-10.5],yaw:90,input:'30:87:1;120:87:0',frames:160,
    check:c=>c.Feet[0]<38.9&&c.Feet[0]>38.5&&Math.abs(c.Feet[1]-upperFloor)<.04&&c.Grounded===1},
  {name:'harbour-arrival-walk',start:[-85,2.2,25],yaw:270,input:'30:87:1;210:87:0',frames:250,check:c=>c.Feet[0]<-96&&Math.abs(c.Feet[1]-2)<.035&&c.Grounded===1},
  {name:'harbour-quay-join',start:[-100,2.1,25],yaw:270,input:'30:87:1;180:87:0',frames:220,check:c=>c.Feet[0]<-109&&Math.abs(c.Feet[1]-2)<.035&&c.Grounded===1},
  {name:'harbour-terrace-access',start:[-97,2.1,29],yaw:0,input:'30:87:1;100:87:0',frames:140,check:c=>c.Feet[2]>33&&Math.abs(c.Feet[1]-2)<.035&&c.Grounded===1},
  ...[
    ['entry',[23.75,5.25,0],180,c=>c.Feet[2]<-10,210],
    ['foyer-gaming',[25,5.25,-8.75],90,c=>c.Feet[0]>28],
    ['foyer-staff',[21.5,5.25,-11.25],270,c=>c.Feet[0]<19.5&&c.Feet[0]>17.8],
    ['counting',[18.75,5.25,-28.75],270,c=>c.Feet[0]<16],
    ['office',[18.75,5.25,-18.75],270,c=>c.Feet[0]<16],
    ['staff-room',[18.75,5.25,-12.5],270,c=>c.Feet[0]<16],
    ['washroom',[18.75,5.25,-7.5],270,c=>c.Feet[0]<16],
    ['vault-lobby',[18.75,5.25,-26.25],90,c=>c.Feet[0]>21],
    ['vault-grille',[23.75,5.25,-26.25],180,c=>c.Feet[2]<-29],
    // Cross the doorway into the stair approach; the new flight's side guard
    // at X=39 correctly stops a straight walk through the stair stringer.
    ['future-core',[36,5.25,-8.75],90,c=>c.Feet[0]>38.3&&c.Feet[0]<39],
    ['rear-gaming',[40,5.25,-20.5],180,c=>c.Feet[2]<-24],
    ['foyer-north',[23.75,5.25,-12.5],180,c=>c.Feet[2]<-16],
    ['gaming-staff',[21.5,5.25,-18.75],270,c=>c.Feet[0]<18],
    ['corridor',[18.75,5.25,-7],180,c=>c.Feet[2]<-26,340],
    ['west-exit',[7,5.25,-18.75],270,c=>c.Feet[0]<4],
    ['east-exit',[43,5.25,-18.75],90,c=>c.Feet[0]>46],
  ].map(([name,start,yaw,inside,stop=100])=>({name:'casino-'+name,start,yaw,input:`150:87:1;${stop+120}:87:0`,frames:stop+160,set:casinoDoorSettings(true),
    check:c=>inside(c)&&(name.endsWith('-exit')?c.Feet[1]>5&&c.Feet[1]<5.6:Math.abs(c.Feet[1]-5.2)<.04)&&c.Grounded===1})),
  {name:'casino-night-entry',start:[23.75,5.25,0],yaw:180,input:'1:78:1;2:78:0;150:87:1;330:87:0',frames:370,set:casinoDoorSettings(true),
    check:(c,all)=>c.Feet[2]<-10&&Math.abs(c.Feet[1]-5.2)<.04&&c.Grounded===1&&all.find(v=>v.type==='PalmNight').Blend>.99},
  {name:'casino-doors-closed',start:[23.75,5.25,1],yaw:180,input:'',frames:600,set:casinoDoorSettings(false),
    check:(c,all)=>casinoDoors(all).length===casinoDoorIds.size&&casinoDoors(all).every(d=>d.JointReady&&d.HingeError<.015&&Math.abs(d.Angle)<.03&&Math.abs(d.AngularSpeed)<.05)},
  {name:'casino-doors-open',start:[23.75,5.25,1],yaw:180,input:'',frames:600,set:casinoDoorSettings(true),
    check:(c,all)=>casinoDoors(all).length===casinoDoorIds.size&&casinoDoors(all).every(d=>d.JointReady&&d.HingeError<.015&&Math.abs(d.Angle)>1.5&&Math.abs(d.Angle)<1.85)},
  {name:'casino-loose-settle',start:[23.75,5.25,1],yaw:180,input:'',frames:600,
    check:(c,all)=>{const props=all.filter(p=>p.type==='PalmProp'&&casinoProps.has(p.entity));return props.length===casinoProps.size&&props.length>80&&props.every(p=>Math.hypot(...p.Velocity)<.2&&p.Center[1]>=5.17&&Math.abs(p.Center[1]-casinoProps.get(p.entity).center[1])<.2);}},
  {name:'casino-use-open',start:[18.75,5.25,-18.75],yaw:270,input:'60:69:1;61:69:0',frames:300,
    check:(c,all)=>{const d=casinoDoors(all).find(d=>d.entity===casinoOfficeDoor);return d.OpenTarget&&d.Angle<-1.5&&d.HingeError<.015&&all.find(v=>v.type==='SyntyCarry').Holding===0;}},
  {name:'casino-use-close',start:[16.9,5.25,-18],yaw:180,input:'180:69:1;181:69:0',frames:480,set:[casinoOfficeDoor+':PalmDoor:StartOpen=true'],
    check:(c,all)=>{const d=casinoDoors(all).find(d=>d.entity===casinoOfficeDoor);return d.Motor&&!d.OpenTarget&&Math.abs(d.Angle)<.03&&d.HingeError<.015;}},
  {name:'casino-office-push',start:[18.75,5.25,-18.75],yaw:270,speed:2,input:'30:87:1;120:87:0',frames:180,
    check:(c,all)=>c.Feet[0]<16.8&&Math.abs(c.Feet[1]-5.2)<.04&&c.Grounded===1&&casinoDoors(all).every(d=>d.HingeError<.015)},
  {name:'casino-cubicle-use',start:[5.9,5.25,-7.2],yaw:180,input:'60:69:1;61:69:0',frames:300,set:[casinoCubicleDoor+':PalmDoor:StartOpen=false'],
    check:(c,all)=>{const d=casinoDoors(all).find(d=>d.entity===casinoCubicleDoor);return d.OpenTarget&&d.Angle>1.5&&d.HingeError<.015;}},
  // Stop inside the stall before reaching its toilet bowl at Z=-8.88.
  {name:'casino-cubicle-entry',start:[5.9,5.25,-7.1],yaw:180,speed:2,input:'150:87:1;195:87:0',frames:235,
    check:c=>c.Feet[2]<-8.5&&c.Feet[2]>-8.8&&Math.abs(c.Feet[1]-5.2)<.04&&c.Grounded===1},
  {name:'ground-lighthouse-court',start:[112,6.2,46],yaw:90,input:'30:87:1;90:87:0',frames:130,check:c=>c.Feet[0]>115.5&&Math.abs(c.Feet[1]-6.12)<.035&&c.Grounded===1},
  {name:'ground-refreshment-terrace',start:[-43.8,1.85,70],yaw:270,input:'30:87:1;90:87:0',frames:130,check:c=>c.Feet[0]<-47&&Math.abs(c.Feet[1]-1.66)<.035&&c.Grounded===1},
  {name:'ground-northern-apron',start:[5,3.2,-121],yaw:180,input:'30:87:1;120:87:0',frames:160,check:c=>c.Feet[2]<-126&&c.Feet[1]>2.95&&c.Feet[1]<3.1&&c.Grounded===1},
  {name:'ground-volleyball-sand',start:[-74,.8,111],yaw:180,input:'30:87:1;90:87:0',frames:130,check:c=>c.Feet[2]<108&&c.Feet[1]>.6&&c.Feet[1]<.75&&c.Grounded===1},
  {name:'door-all-closed',start:[-82,5.3,-41.75],yaw:270,input:'30:78:1;31:78:0',frames:600,
    set:[...mansionDoorIds].map(id=>id+':PalmDoor:StartOpen=false'),
    check:(c,all)=>doors(all).length===14&&doors(all).every(d=>d.JointReady&&d.HingeError<.015&&Math.abs(d.AngularSpeed)<.05&&Math.abs(d.Angle)<.03&&
      Math.hypot(...d.Center.map((v,i)=>v-closedDoorCenters.get(d.entity)[i]))<.01)},
  {name:'door-all-open',start:[-82,5.3,-41.75],yaw:270,input:'',frames:600,
    set:[...mansionDoorIds].map(id=>id+':PalmDoor:StartOpen=true'),
    check:(c,all)=>doors(all).length===14&&doors(all).every(d=>d.JointReady&&d.HingeError<.015&&Math.abs(d.Angle)>1.5&&Math.abs(d.Angle)<1.85)},
  {name:'door-hinges-settle',start:[-82,5.3,-41.75],yaw:270,input:'',frames:600,check:(c,all)=>doors(all).length===14&&doors(all).every(d=>d.JointReady&&d.HingeError<.015&&Math.abs(d.AngularSpeed)<.05&&Math.abs(d.Angle)<1.85)},
  {name:'door-kitchen-push',start:[-100.4,5.3,-41.6],yaw:180,speed:2,input:'30:87:1;110:87:0',frames:160,
    check:c=>c.Feet[2]<-43.7&&c.Feet[1]>5.17&&c.Grounded===1},
  {name:'door-dining-push',start:[-92.4,5.3,-41.6],yaw:180,speed:2,input:'30:87:1;110:87:0',frames:160,
    check:c=>c.Feet[2]<-43.7&&c.Feet[1]>5.17&&c.Grounded===1},
  {name:'door-use-open',start:[-98.3,8.25,-40.9],yaw:180,input:'60:69:1;61:69:0',frames:300,check:(c,all)=>{
    const d=doors(all).find(d=>d.entity===bedroomDoor);return d.Angle>1.5&&d.HingeError<.015&&all.find(v=>v.type==='SyntyCarry').Holding===0;
  }},
  {name:'door-use-close',start:[-97.6,8.25,-42.75],yaw:270,input:'180:69:1;181:69:0',frames:480,set:[bedroomDoor+':PalmDoor:StartOpen=true'],check:(c,all)=>{
    const d=doors(all).find(d=>d.entity===bedroomDoor);return d.Motor&&!d.OpenTarget&&Math.abs(d.Angle)<.03&&d.HingeError<.015&&all.find(v=>v.type==='SyntyCarry').Holding===0;
  }},
  {name:'mansion-closed-window',start:[-88.75,8.25,-36.2],yaw:0,input:'30:87:1;120:87:0',frames:160,check:c=>c.Feet[2]<-35.75&&c.Feet[2]>-36.15&&c.Feet[1]>8.17&&c.Grounded===1},
  {name:'mansion-window-outside',start:[-88.75,8.25,-34.8],yaw:180,input:'30:87:1;120:87:0',frames:160,check:c=>c.Feet[2]>-35.25&&c.Feet[2]<-34.85&&c.Grounded===1},
  {name:'mansion-window-east',start:[-88.2,8.25,-36.75],yaw:90,input:'30:87:1;120:87:0',frames:160,check:c=>c.Feet[0]<-87.75&&c.Feet[0]>-88.15&&c.Grounded===1},
  {name:'mansion-settle',start:[-82,5.3,-41.75],yaw:270,input:'',frames:600,check:(c,all)=>{
    const loose=all.filter(v=>{const e=authored.entities.find(e=>e.id===v.entity);return v.type==='PalmProp'&&!v.Buoyant&&e?.name.startsWith('estate /');});
    const settled=loose.every(v=>{const e=authored.entities.find(e=>e.id===v.entity);return Math.hypot(...v.Velocity)<.1&&v.Center[1]>(e.position[1]>=8?8.17:5.17);});
    const books=loose.filter(v=>authored.entities.find(e=>e.id===v.entity).name.startsWith('estate / study shelf book'));
    return settled&&books.length===9&&books.every(v=>{const name=authored.entities.find(e=>e.id===v.entity).name,shelf=Number(name.match(/book (\d):/)[1]);return v.Center[1]>8.2+[.365,.776,1.187][shelf]&&v.Center[1]<8.2+[.365,.776,1.187][shelf]+.3;});
  }},
  {name:'mansion-shower-entry',start:[-88.5,8.25,-44.1],yaw:180,input:'30:87:1;100:87:0',frames:160,check:c=>c.Feet[2]<-46.3&&c.Feet[1]>8.3&&c.Grounded===1},
  {name:'pool-floaters',start:[-99,5.3,-29],yaw:0,input:'',frames:600,check:(c,all)=>
    ['estate / beach_ball','estate / ring','estate / floating pool inflatable'].every(name=>{const p=prop(all,name);return p&&p.Mass>0&&p.Center[1]>5.02&&p.Center[1]<5.4&&Math.hypot(...p.Velocity)<.45;})},
  {name:'pool-ball-grab',start:[-95.8,3.5,-24.8],yaw:0,input:'60:69:1;61:69:0',frames:110,check:(c,all)=>{
    const held=all.find(v=>v.type==='SyntyCarry'),ball=prop(all,'estate / beach_ball');return held.Holding===1&&held.HeldObject===ball.entity;
  }},
  {name:'pool-ball-drop',start:[-95.8,3.5,-24.8],yaw:0,input:'60:69:1;61:69:0;120:69:1;121:69:0',frames:480,check:(c,all)=>{
    const held=all.find(v=>v.type==='SyntyCarry'),ball=prop(all,'estate / beach_ball');return held.Holding===0&&Math.abs(ball.Center[2]+23)>.2&&ball.Center[1]>5.02&&ball.Center[1]<5.4;
  }},
  {name:'pool-dive',start:[-99,3.8,-21],yaw:0,input:'30:17:1;150:17:0',frames:180,check:c=>c.Feet[1]>2.8&&c.Feet[1]+1.62<4.98},
  {name:'pool-surface',start:[-99,3.1,-21],yaw:0,input:'30:32:1;150:32:0',frames:180,check:c=>c.Feet[1]>3.5&&c.Feet[1]+1.62>5.1},
  {name:'mansion-table-grab',start:[-92.3,5.22,-43.8],yaw:180,pitch:-45,input:'60:69:1;61:69:0',frames:140,check:(c,all)=>{
    const held=all.find(v=>v.type==='SyntyCarry'),table=prop(all,'estate / dining table');
    return held.Holding===1&&held.HeldObject===table.entity&&table.Center[2]>-45.2&&table.Center[1]>5.5;
  }},
  {name:'mansion-lamp-grab',start:[-99.3,8.25,-45.6],yaw:180,pitch:-22,input:'60:69:1;61:69:0',frames:140,check:(c,all)=>{
    const held=all.find(v=>v.type==='SyntyCarry'),lamp=prop(all,'estate / bedside reading lamp');
    const parts=all.filter(v=>v.type==='PalmPropPart'&&v.Root===lamp.entity);
    return held.Holding===1&&held.HeldObject===lamp.entity&&parts.length===2&&parts.every(p=>Math.hypot(...p.At.map((v,i)=>v-lamp.Center[i]))<.7);
  }},
  {name:'mansion-bottle-grab',start:[-100.2,5.22,-45.8],yaw:180,pitch:-22,input:'60:69:1;61:69:0',frames:110,check:(c,all)=>{
    const held=all.find(v=>v.type==='SyntyCarry'),b=prop(all,'estate / bottle');return held.Holding===1&&held.HeldObject===b.entity;
  }},
  {name:'mansion-chair-push',start:[-99.5,5.22,-43.5],yaw:180,input:'30:87:1;130:87:0',frames:180,check:(c,all)=>{
    const chair=all.find(v=>v.type==='PalmProp'&&v.entity===authored.entities.find(e=>e.name==='estate / chair2'&&Math.abs(e.position[0]+99.5)<.01).id);return chair.Center[2]<-45.1&&chair.Center[1]>5.2;
  }},
  ...[
    ['tender',3,[-140.2,1.3,34],0,87],
    ['sailboat',7,[-148.1,1.3,35.25],0,87],
    ['excursion',4,[-164.1,1.3,35],0,87],
    ['yacht',5,[-173.75,.55,18],180,83],
  ].flatMap(([name,id,start,yaw,key])=>[
    {name:'marina-'+name+'-drive',start,yaw,input:`60:86:1;61:86:0;90:${key}:1;480:${key}:0`,frames:510,check:(c,all)=>{
      const b=all.find(v=>v.type==='SyntyBoat'&&v.Id===id);
      return c.Mounted===1&&b.Mounted===1&&b.Dead===0&&b.HullY[1]>.85&&b.HullPos[1]>-1&&Math.hypot(b.HullPos[0]-b.SpawnPos[0],b.HullPos[2]-b.SpawnPos[2])>8;
    }},
    ...(id===3?[]:[{name:'marina-'+name+'-helm',start,yaw,input:'60:86:1;61:86:0;90:67:1;91:67:0;120:76:1;121:76:0',frames:180,check:(c,all)=>{
      const b=all.find(v=>v.type==='SyntyBoat'&&v.Id===id);
      return c.Mounted===1&&b.FirstPerson===1&&b.Lights===1&&b.Dead===0;
    }},{name:'marina-'+name+'-disembark',start,yaw,input:'60:86:1;61:86:0;100:86:1;101:86:0',frames:150,check:(c,all)=>{
      const b=all.find(v=>v.type==='SyntyBoat'&&v.Id===id);
      return c.Mounted===0&&b.Mounted===0&&b.Released===0&&c.Grounded===1&&c.Feet[1]>1.1;
    }}]),
  ]),
  {name:'night-menu-toggle',start:[-42,.8,114],yaw:0,input:'30:112:1;31:112:0;45:9:1;46:9:0;60:13:1;61:13:0;100:112:1;101:112:0',frames:220,check:(c,all)=>{const n=all.find(v=>v.type==='PalmNight'),e=all.find(v=>v.type==='SyntyEffects');return n.Night===1&&n.Blend>.99&&!e.Open&&c.Grounded===1;}},
  {name:'night-toggle-hold',start:[-42,.8,114],yaw:0,input:'30:78:1;125:78:0',frames:180,check:(c,all)=>{const n=all.find(v=>v.type==='PalmNight');return n.Night===1&&n.Blend>.99&&c.Grounded===1;}},
  {name:'night-toggle-return',start:[-42,.8,114],yaw:0,input:'30:78:1;31:78:0;130:78:1;131:78:0',frames:230,check:(c,all)=>{const n=all.find(v=>v.type==='PalmNight');return n.Night===0&&n.Blend<.01&&c.Grounded===1;}},
  {name:'night-lifeguard-stairs',start:[-14.25,.8,108],yaw:180,input:'1:78:1;2:78:0;30:87:1;200:87:0',frames:240,check:(c,all)=>{const n=all.find(v=>v.type==='PalmNight');return n.Blend>.99&&c.Feet[1]>2.8&&c.Grounded===1;}},
  {name:'beach-walk',start:[-42,.8,114],yaw:0,input:'30:87:1;160:87:0',frames:210,check:c=>c.Feet[2]>121&&c.Grounded===1},
  {name:'lifeguard-stairs',start:[-14.25,.8,108],yaw:180,input:'30:87:1;200:87:0',frames:240,check:c=>c.Feet[1]>2.8&&c.Grounded===1},
  {name:'lifeguard-deck-turn',start:[-14.25,.8,107],yaw:180,speed:2,input:'30:87:1;231:87:0;246:65:1;321:65:0;336:83:1;486:83:0;501:65:1;576:65:0',frames:621,check:c=>c.Feet[0]<-18.8&&c.Feet[2]>104.8&&c.Feet[2]<105.8&&c.Feet[1]>2.8&&c.Grounded===1},
  {name:'villa-entry',start:[-82,5.3,-41.75],yaw:270,input:'30:87:1;180:87:0',frames:220,check:c=>c.Feet[0]<-90&&c.Feet[1]>5&&c.Grounded===1},
  {name:'villa-garden-entry',start:[-97.5,5.25,-36.7],yaw:0,input:'30:87:1;120:87:0',frames:160,check:c=>c.Feet[2]>-31.2&&Math.abs(c.Feet[1]-5.2)<.03&&c.Grounded===1},
  {name:'villa-stairs',start:[-106.05,5.3,-36.8],yaw:180,input:'30:87:1;180:87:0',frames:220,check:c=>c.Feet[1]>8&&c.Grounded===1},
  {name:'pool-entry',start:[-94,5.4,-28.5],yaw:0,input:'30:87:1;160:87:0',frames:210,check:c=>c.Feet[1]>2.8&&c.Feet[1]<4.3&&c.Feet[2]>-23},
  {name:'pool-ladder-exit',start:[-104.5,4.05,-18],yaw:270,speed:2,input:'30:87:1;150:87:0',frames:190,check:c=>c.Feet[0]<-106.45&&c.Feet[1]>5.1&&c.Grounded===1},
  {name:'tender-board-return',start:[-140.2,1.3,34],yaw:270,input:'60:86:1;61:86:0;120:86:1;121:86:0;160:65:1;190:65:0',frames:240,check:c=>c.Mounted===0&&c.Feet[0]>-140.8&&c.Feet[1]>1.1},
  {name:'rescue-atv-drive',start:[-8.4,1.5,87],yaw:270,input:'60:86:1;61:86:0;80:87:1;170:87:0;180:32:1;210:32:0',frames:250,check:(c,all)=>{const v=all.find(v=>v.type==='SyntyVehicle'&&v.Id===1);return c.Mounted===1&&v.Dead===0&&v.HullPos[2]>90&&v.HullPos[1]>.5;}},
  {name:'yacht-board',start:[-173.75,1.4,25.3],yaw:180,input:'30:87:1;145:87:0',frames:190,check:c=>c.Feet[2]<18.2&&c.Feet[1]>.4&&c.Feet[1]<.8&&c.Grounded===1},
  {name:'yacht-return',start:[-173.75,.6,17.8],yaw:0,input:'30:87:1;150:87:0',frames:190,check:c=>c.Feet[2]>25&&c.Feet[1]>1.1&&c.Grounded===1},
  {name:'bedroom-door',start:[-98.3,8.3,-40.9],yaw:180,input:'30:87:1;100:87:0',frames:140,check:(c,all)=>c.Feet[2]<-43&&c.Feet[1]>8.17&&c.Feet[1]<8.3&&c.Grounded===1&&doors(all).every(d=>d.HingeError<.015)},
  {name:'bathroom-door',start:[-89.7,8.3,-41],yaw:180,input:'30:87:1;100:87:0',frames:140,check:(c,all)=>c.Feet[2]<-43&&c.Feet[1]>8.17&&c.Feet[1]<8.3&&c.Grounded===1&&doors(all).every(d=>d.HingeError<.015)},
];
const filter=process.argv[2];
const selected=cases.filter(t=>!filter||filter.split(',').some(f=>t.name===f||(['night','marina','pool','mansion','door','ground','harbour','casino','upper'].includes(f)&&t.name.startsWith(f+'-'))));
if(!selected.length)throw new Error('Unknown playability case: '+filter);
const results=[];
for(const test of selected){
  const file=path.join(out,test.name),stdout=fs.openSync(file+'.stdout.log','w'),stderr=fs.openSync(file+'.stderr.log','w');
  const args=[path.join(ROOT,'project.json'),'--tools',path.join(repo,'.toolchain'),'--cache',path.join(ROOT,'.sgpu/spirv'),'--headless','--frames',String(test.frames),'--dt','0.0166667','--pace','.025','--width','1280','--height','720','--validation','--screenshot',file+'.png','--dump-components',file+'.json','--input',test.input,'--set-component','10:FlatWalker:Start='+JSON.stringify(test.start),'--set-component','10:FlatWalker:StartYaw='+test.yaw,'--set-component','10:FlatWalker:StartPitch='+(test.pitch||0)];
  for(const setting of test.set||[])args.push('--set-component',setting);
  if(test.speed)args.push('--set-component','10:FlatWalker:WalkSpeed='+test.speed);
  const run=spawnSync(path.join(repo,'build/sgpu-player.exe'),args,{cwd:repo,windowsHide:true,stdio:['ignore',stdout,stderr],env:{...process.env,SGPU_GSC:'C:/w/gsc-skin/gsc.exe',SGPU_KERNEL_INDIRECT:'1',SGPU_COMPILE_O_BUDGET_MS:'0'}});
  fs.closeSync(stdout);fs.closeSync(stderr);
  const log=fs.readFileSync(file+'.stdout.log','utf8'),match=/SGPU_RESULT (\{.*\})/.exec(log);
  const engine=match?JSON.parse(match[1]):null;
  const all=fs.existsSync(file+'.json')?JSON.parse(fs.readFileSync(file+'.json','utf8')):[];
  const walker=all.find(c=>c.type==='FlatWalker');
  const pass=run.status===0&&engine?.ok&&engine.validation_errors===0&&walker&&test.check(walker,all);
  const result={name:test.name,pass:!!pass,feet:walker?.Feet,grounded:walker?.Grounded,mounted:walker?.Mounted,engine};
  results.push(result);console.log(JSON.stringify(result));
}
const report=filter?.includes(',')?'playability-selected.json':filter?'playability-'+filter+'.json':'playability.json';
fs.writeFileSync(path.join(out,report),JSON.stringify(results,null,2)+'\n');
if(results.some(r=>!r.pass))process.exitCode=1;
