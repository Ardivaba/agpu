// Real native-player input tests for the two-stop lift; no duplicate simulator.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {ROOT} from './world.mjs';
const repo=path.resolve(ROOT,'../..'),out=path.join(ROOT,'.sgpu/review');
const upper=JSON.parse(fs.readFileSync(path.join(ROOT,'layout.json'))).casino.upper.floor;
const onFloor=(w,y)=>Math.abs(w.Feet[1]-y)<.05&&w.Grounded===1&&w.Mounted===0;
const cases=[
  {name:'up',start:[38.75,5.25,-13.6],yaw:0,input:'30:70:1;31:70:0',frames:480,
    check:(w,l)=>onFloor(w,upper)&&l.Floor===1&&l.Trips===1&&l.Doors>.98},
  {name:'round-trip',start:[38.75,5.25,-13.6],yaw:0,input:'30:70:1;31:70:0;500:70:1;501:70:0',frames:950,
    check:(w,l)=>onFloor(w,5.2)&&l.Floor===0&&l.Trips===2&&l.Doors>.98},
  {name:'call-board-exit',start:[38.75,upper+.05,-11.5],yaw:180,
    input:'30:70:1;31:70:0;450:87:1;483:87:0;520:70:1;521:70:0;950:83:1;980:83:0',frames:1010,
    check:(w,l)=>onFloor(w,5.2)&&l.Trips===2&&w.Feet[2]>-12.1&&w.Feet[2]<-10},
  {name:'shaft-interlock',start:[38.75,upper+.05,-11.5],yaw:180,input:'30:87:1;120:87:0',frames:160,
    check:(w,l)=>onFloor(w,upper)&&w.Feet[2]>-12.5&&l.Floor===0&&l.Trips===0},
  {name:'doorway-sensor',start:[38.75,5.25,-12.95],yaw:180,input:'30:70:1;31:70:0',frames:160,
    check:(w,l)=>onFloor(w,5.2)&&l.SensorReopens>0&&l.Trips===0&&l.Doors>.98},
  {name:'jump-and-menu',start:[38.75,5.25,-13.6],yaw:0,
    input:'30:70:1;31:70:0;155:32:1;161:32:0;200:112:1;201:112:0;330:112:1;331:112:0',frames:480,
    check:(w,l)=>onFloor(w,upper)&&l.Floor===1&&l.Trips===1&&l.Doors>.98},
  {name:'descending-jump',start:[38.75,5.25,-13.6],yaw:0,
    input:'30:70:1;31:70:0;500:70:1;501:70:0;625:32:1;631:32:0;670:112:1;671:112:0;800:112:1;801:112:0',frames:950,
    check:(w,l)=>onFloor(w,5.2)&&l.Floor===0&&l.Trips===2&&l.Doors>.98},
  {name:'physical-cargo',start:[38.75,5.25,-13.6],yaw:0,input:'30:70:1;31:70:0',frames:480,cargo:true,
    check:(w,l)=>onFloor(w,upper)&&l.Floor===1&&l.Trips===1},
];
const selected=cases.filter(t=>!process.argv[2]||process.argv[2].split(',').includes(t.name));
if(!selected.length)throw Error('Unknown lift case: '+process.argv[2]);
const results=[];
for(const t of selected){
  const file=path.join(out,'casino-lift-'+t.name),stdout=fs.openSync(file+'.stdout.log','w'),stderr=fs.openSync(file+'.stderr.log','w');
  let projectFile=path.join(ROOT,'project.json'),cargoId=0;
  if(t.cargo){
    // A disposable copy of the real scene carries an existing Synty billiard
    // ball. This checks native kinematic-body transport, independently of the
    // walker's analytic deck support; no test prop enters the authored level.
    const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json')));
    cargoId=Math.max(...scene.entities.map(e=>e.id))+1;
    scene.entities.push({id:cargoId,name:'Lift verification cargo',mesh:'north_pool_ball_white',position:[38.4,5.36,-14.1],rotation:[0,0,0,1],scale:[1,1,1],
      body:{type:'dynamic',shape:'sphere',radius:.0443,mass:.17,friction:.8,restitution:.03},components:[{type:'PalmProp',HalfHeight:.0443,PushRadius:.0443}]});
    for(const m of scene.meshes)if(m.gltf)m.gltf=path.join(ROOT,m.gltf);
    for(const m of scene.materials)if(m.texture)m.texture=path.join(ROOT,m.texture);
    fs.writeFileSync(file+'-scene.json',JSON.stringify(scene));
    const project=JSON.parse(fs.readFileSync(projectFile));
    project.sgpu.scene=file+'-scene.json';project.sgpu.components=path.join(ROOT,'Code');project.renderpass[0].file=path.join(ROOT,'present.glsl');
    // GSharp resolves Include attributes against the temporary project folder.
    for(const include of fs.readdirSync(path.join(ROOT,'Code')).filter(f=>f.endsWith('.glsl')))
      fs.copyFileSync(path.join(ROOT,'Code',include),path.join(out,include));
    project.sgpu.events.sounds=project.sgpu.events.sounds.map(f=>path.join(ROOT,f));
    projectFile=file+'-project.json';fs.writeFileSync(projectFile,JSON.stringify(project));
  }
  const args=[projectFile,'--tools',path.join(repo,'.toolchain'),'--cache',path.join(ROOT,'.sgpu/spirv'),'--headless','--frames',String(t.frames),'--dt','.0166667','--pace','.025','--width','1280','--height','720','--validation','--input',t.input,'--screenshot',file+'.png','--dump-components',file+'.json',
    '--set-component','10:FlatWalker:Start='+JSON.stringify(t.start),'--set-component','10:FlatWalker:StartYaw='+t.yaw,'--set-component','10:FlatWalker:StartPitch=0'];
  const run=spawnSync(path.join(repo,'build/sgpu-player.exe'),args,{cwd:repo,windowsHide:true,stdio:['ignore',stdout,stderr],env:{...process.env,SGPU_GSC:'C:/w/gsc-skin/gsc.exe',SGPU_KERNEL_INDIRECT:'1',SGPU_COMPILE_O_BUDGET_MS:'0'}});
  fs.closeSync(stdout);fs.closeSync(stderr);
  const match=/SGPU_RESULT (\{.*\})/.exec(fs.readFileSync(file+'.stdout.log','utf8')),engine=match?JSON.parse(match[1]):null;
  const all=fs.existsSync(file+'.json')?JSON.parse(fs.readFileSync(file+'.json')):[],w=all.find(c=>c.type==='FlatWalker'),l=all.find(c=>c.type==='PalmLift');
  const parts=all.filter(c=>c.type==='PalmLiftPart');
  const poseErrors=l?parts.filter(p=>{
    const open=p.Landing<0||p.Landing===l.Floor?l.Doors:0;
    const expected=[p.Origin[0]+p.Slide*open,p.Origin[1]+(p.Landing<0?l.Height-l.Lower:0),p.Origin[2]];
    return !p.At||Math.hypot(...p.At.map((v,i)=>v-expected[i]))>.04;
  }).map(p=>p.entity):[];
  const cargo=cargoId?all.find(c=>c.entity===cargoId&&c.type==='PalmProp'):null;
  const cargoPass=!t.cargo||(cargo&&Math.abs(cargo.Center[1]-upper-.0443)<.06&&Math.abs(cargo.Center[0]-38.75)<.9&&cargo.Center[2]>-14.55&&cargo.Center[2]<-12.85);
  const pass=run.status===0&&engine?.ok&&engine.validation_errors===0&&w&&l&&parts.length>=14&&poseErrors.length===0&&cargoPass&&t.check(w,l);
  const result={name:t.name,pass:!!pass,feet:w?.Feet,grounded:w?.Grounded,lift:l,poseErrors,cargo,engine};
  results.push(result);console.log(JSON.stringify({name:t.name,pass:!!pass,feet:w?.Feet,floor:l?.Floor,phase:l?.Phase,trips:l?.Trips,sensorReopens:l?.SensorReopens,engine}));
}
fs.writeFileSync(path.join(out,'casino-lift-verification'+(process.argv[2]?'-selected':'')+'.json'),JSON.stringify(results,null,2)+'\n');
if(results.some(r=>!r.pass))process.exitCode=1;
