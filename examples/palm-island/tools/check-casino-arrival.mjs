// Standalone GPU traversal and settling checks for the casino arrival grounds.
// Writes only its own review directory; does not modify scene/review cameras.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {ROOT} from './world.mjs';
import {transformPoint} from './geometry.mjs';

const repo=path.resolve(ROOT,'../..'),out=path.join(ROOT,'.sgpu/review/casino-arrival');
fs.mkdirSync(out,{recursive:true});
const authored=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json')));
const deliveries=authored.entities.filter(e=>e.name?.startsWith('Casino / Arrival / delivery')&&e.body?.type==='dynamic');
const floor=c=>Math.abs(c.Feet[1]-5.2)<.04&&c.Grounded===1&&c.Mounted===0;
const cases=[
  {name:'parking-walk',start:[72,5.25,8],yaw:270,input:'30:87:1;415:87:0',frames:450,
    check:c=>floor(c)&&c.Feet[0]>45&&c.Feet[0]<47.2},
  {name:'accessible-transfer',start:[53.7,5.25,-3],yaw:0,input:'30:87:1;190:87:0',frames:230,
    check:c=>floor(c)&&c.Feet[2]>7&&c.Feet[2]<8.8},
  {name:'night-dropoff',start:[10.5,5.25,24.5],yaw:180,input:'1:78:1;2:78:0;30:87:1;180:87:0',frames:220,
    check:(c,all)=>floor(c)&&c.Feet[2]<15.3&&c.Feet[2]>13.5&&all.find(v=>v.type==='PalmNight')?.Blend>.99},
  {name:'dropoff-to-foyer',start:[10.5,5.25,14.5],yaw:90,input:'30:87:1;120:87:0;150:65:1;315:65:0',frames:350,
    check:c=>floor(c)&&c.Feet[0]>16&&c.Feet[0]<17&&c.Feet[2]<4&&c.Feet[2]>2.8},
  {name:'delivery-walk',start:[-1,5.25,-18.75],yaw:90,input:'30:87:1;90:87:0',frames:130,
    check:c=>floor(c)&&c.Feet[0]>2.5&&c.Feet[0]<4.5},
  {name:'delivery-props-settle',start:[-1,5.25,-17],yaw:180,input:'',frames:480,
    check:(c,all)=>floor(c)&&deliveries.length===3&&deliveries.every(e=>{
      const actual=all.find(v=>v.type==='PalmProp'&&v.entity===e.id),expected=transformPoint(e.body.center||[0,0,0],e);
      return actual&&Math.hypot(actual.Center[0]-expected[0],actual.Center[2]-expected[2])<.12&&Math.abs(actual.Center[1]-expected[1])<.08;
    })},
];
const filter=process.argv[2],selected=cases.filter(t=>!filter||filter.split(',').includes(t.name));
if(!selected.length)throw Error('Unknown arrival check '+filter);
const results=[];
for(const test of selected){
  const file=path.join(out,test.name),stdout=fs.openSync(file+'.stdout.log','w'),stderr=fs.openSync(file+'.stderr.log','w');
  const args=[path.join(ROOT,'project.json'),'--tools',path.join(repo,'.toolchain'),'--cache',path.join(ROOT,'.sgpu/spirv'),
    '--headless','--frames',String(test.frames),'--dt','0.0166667','--pace','.025','--width','1280','--height','720','--validation',
    '--screenshot',file+'.png','--dump-components',file+'.json','--input',test.input,
    '--set-component','10:FlatWalker:Start='+JSON.stringify(test.start),'--set-component','10:FlatWalker:StartYaw='+test.yaw];
  const run=spawnSync(path.join(repo,'build/sgpu-player.exe'),args,{cwd:repo,windowsHide:true,stdio:['ignore',stdout,stderr],
    env:{...process.env,SGPU_GSC:'C:/w/gsc-skin/gsc.exe',SGPU_KERNEL_INDIRECT:'1',SGPU_COMPILE_O_BUDGET_MS:'0'}});
  fs.closeSync(stdout);fs.closeSync(stderr);
  const match=/SGPU_RESULT (\{.*\})/.exec(fs.readFileSync(file+'.stdout.log','utf8')),engine=match?JSON.parse(match[1]):null;
  const all=fs.existsSync(file+'.json')?JSON.parse(fs.readFileSync(file+'.json')):[],walker=all.find(c=>c.type==='FlatWalker');
  const pass=run.status===0&&engine?.ok&&engine.validation_errors===0&&walker&&test.check(walker,all);
  const result={name:test.name,pass:!!pass,feet:walker?.Feet,grounded:walker?.Grounded,engine};results.push(result);console.log(JSON.stringify(result));
}
fs.writeFileSync(path.join(out,filter?'results-selected.json':'results.json'),JSON.stringify(results,null,2)+'\n');
if(results.some(r=>!r.pass))process.exitCode=1;
