// Actual WorldNavigationHud, RinggateHud and catalogue; deterministic camera/body providers, no live scene edits.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..');
const option=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1];};
const project=path.resolve(option('--source-project')||path.join(repo,'examples/island-gs'));
const out=path.resolve(option('--out')||path.join(repo,'tests/out/solar-hud',`run-${Date.now()}-${process.pid}`)),fixture=path.join(out,'fixture'),code=path.join(fixture,'Code');
const compiler=path.resolve(option('--compiler')||process.env.SGPU_GSC||path.join(repo,'build/gsharp/gsc.exe')),tools=path.join(repo,'.toolchain');
const player=path.resolve(option('--player')||process.env.SGPU_TEST_PLAYER||path.join(repo,'build/sgpu-player.exe'));
fs.mkdirSync(code,{recursive:true});
const files=['WorldNavigationHud.gs','RinggateHud.gs','SolarHudCatalog.gs','RinggateRaster.gs','PlanetSpace.gs','Isl.gs'];
const source=Object.fromEntries(files.map(name=>[name,fs.readFileSync(path.join(project,'Code',name),'utf8').replace(/^\uFEFF/,'')]));
for(const name of files.slice(0,4))fs.writeFileSync(path.join(code,name),source[name]);
fs.mkdirSync(path.join(fixture,'textures'),{recursive:true});
const atlas=fs.readFileSync(path.join(project,'textures/ringgate-hud.png'));
fs.writeFileSync(path.join(fixture,'textures/ringgate-hud.png'),atlas);
function extract(text,signature){
  const start=text.indexOf(signature);assert(start>=0,signature);
  const open=text.indexOf('{',start),arrow=text.indexOf('=>',start),semi=text.indexOf(';',start);
  if(arrow>=0&&arrow<open)return text.slice(start,semi+1);
  let depth=1,end=open+1;for(;depth&&end<text.length;end++){if(text[end]==='{')depth++;else if(text[end]==='}')depth--;}
  assert.equal(depth,0);return text.slice(start,end);
}
const actualFrameHelpers=['public static Vector3 FrameVector(','public static Vector3 CanonicalVector(',
  'public static Vector3 CanonicalToWorldRigidIn(','public static Vector3 WorldToCanonicalRigidIn(',
  'public static Rotation CameraRotation('].map(sig=>extract(source['PlanetSpace.gs'],sig)).join('\n');
const units=['FromSbox','DirFromSbox','ToSbox','DirToSbox'].map(name=>extract(source['Isl.gs'],'public static Vector3 '+name+'(')).join('\n');
let probe=fs.readFileSync(path.join(here,'Code/HudProbe.gs'),'utf8');
probe=probe.replace('// @FRAME_STRUCT@',extract(source['PlanetSpace.gs'],'public struct PlanetFrame'))
  .replace('// @FRAME_HELPERS@',actualFrameHelpers).replace('// @ISL_HELPERS@',units);
assert(!/@[A-Z_]+@/.test(probe));fs.writeFileSync(path.join(code,'HudProbe.gs'),probe);
const body=(id,center,radius,orbit=4,active=true)=>({id,components:[{type:'PlanetBody',Center:center,Radius:radius,OrbitIndex:orbit,Active:active}]});
const d=1000,angle=.025;
const flatEye=[120,90,-40],flatCenter=[4096,-2048,1024];
// Independent rigid basis evaluation: R=(0,0,-1), U=(0,1,0), F=(1,0,0).
// Camera canonical origin=(4056,-658,904); target is render-relative (80,35,1000).
// Looking along native +Z with +Y up makes camera screen-right -X (s&box Right is -Left).
let cases=[
  {name:'forward',bodies:[body(101,[0,0,1000],100)],expected:{ExpectedBody:101,ExpectedOrbit:4,ExpectedRange:900},label:'MARS',subtitle:'ROCKY WORLD',frames:12,screenshot:true},
  {name:'behind',bodies:[body(101,[0,0,-1000],100)],expected:{ExpectedBody:-1},frames:8},
  {name:'occluded',bodies:[body(101,[0,0,1000],80),body(102,[0,0,450],60,9)],expected:{ExpectedBody:102,ExpectedOrbit:9,ExpectedRange:390},label:'MOON',subtitle:'MOON',frames:8},
  {name:'occluder-inactive',bodies:[body(101,[0,0,1000],80),body(102,[0,0,450],60,9,false)],expected:{ExpectedBody:101,ExpectedOrbit:4,ExpectedRange:920},label:'MARS',subtitle:'ROCKY WORLD',frames:8},
  {name:'flat-rotated-frame',camera:{Flat:true,Eye:flatEye,FrameCenter:flatCenter,FrameRight:[0,0,-1],FrameUp:[0,1,0],FrameForward:[1,0,0]},
    bodies:[body(101,[5056,-623,824],20),body(99,flatCenter,1300,3)],expected:{ExpectedBody:101,ExpectedOrbit:4,ExpectedRange:Math.hypot(80,35,1000)-20,ExpectedScreen:[-Math.sqrt(3)*.08,Math.sqrt(3)*.035]},label:'MARS',subtitle:'ROCKY WORLD',frames:8},
  {name:'unknown-orbit',bodies:[body(101,[0,0,1000],100,-1)],expected:{ExpectedBody:101,ExpectedOrbit:-1,ExpectedRange:900},label:'BODY',subtitle:'BODY',frames:8},
  {name:'hysteresis-fade',camera:{Sequence:true},bodies:[body(101,[-Math.sin(angle)*d,0,Math.cos(angle)*d],5),body(102,[Math.sin(angle)*d,0,Math.cos(angle)*d],5,3)],expected:{Sequence:true},frames:72}
];
const overviewBodies=[body(101,[0,0,450],80,3),body(102,[0,0,1000],10,9),body(103,[600,200,1000],10,4)];
const overviewExpected={ExpectedBody:101,ExpectedOrbit:3,ExpectedRange:370,CheckOverview:true,ExpectedCandidates:3,ExpectedLabels:3,ExpectedOccluded:1,RequiredOverviewId:101,RequiredDimId:102};
const tx=Math.tan(Math.PI/6)*16/9,ty=Math.tan(Math.PI/6);
cases.push(
  {name:'overview-aim-reference',bodies:overviewBodies,expected:{ExpectedBody:101,ExpectedOrbit:3,ExpectedRange:370},frames:12,screenshot:true},
  {name:'overview-held',bodies:overviewBodies,expected:overviewExpected,input:'0:1001:1',frames:12,screenshot:true},
  {name:'overview-release',bodies:overviewBodies,expected:{...overviewExpected,HoldEnd:8},input:'0:1001:1;8:1001:0',frames:12,screenshot:true},
  {name:'overview-edges',bodies:[body(101,[0,0,1000],10),body(102,[1030,0,1000],10),body(103,[-1030,0,1000],10),
    body(104,[0,580,1000],10),body(105,[0,-580,1000],10),body(106,[tx*1000+12,ty*1000+11,1000],10),
    body(107,[1060,0,1000],10),body(108,[0,0,-1000],10),body(109,[0,200,1000],10,4,false),
    body(110,[tx*1000+5,ty*1000+5,1000],10)],
    expected:{ExpectedBody:101,ExpectedOrbit:4,ExpectedRange:990,CheckOverview:true,ExpectedCandidates:6,ExpectedLabels:6,RequiredOverviewId:110},input:'0:1001:1',frames:4,screenshot:true},
  {name:'overview-inside',bodies:[body(99,[0,0,0],100,3),body(101,[0,0,1000],10)],
    expected:{ExpectedBody:101,ExpectedOrbit:4,ExpectedRange:990,CheckOverview:true,ExpectedCandidates:1,ExpectedLabels:1,RequiredOverviewId:101},input:'0:1001:1',frames:4},
  {name:'overview-empty',bodies:[],expected:{ExpectedBody:-1,CheckOverview:true,ExpectedCandidates:0,ExpectedLabels:0},input:'0:1001:1',frames:4},
  {name:'overview-flat-frame',camera:{Flat:true,Eye:flatEye,FrameCenter:flatCenter,FrameRight:[0,0,-1],FrameUp:[0,1,0],FrameForward:[1,0,0]},
    bodies:[body(101,[5056,-623,824],20)],expected:{ExpectedBody:101,ExpectedOrbit:4,ExpectedRange:Math.hypot(80,35,1000)-20,
      ExpectedScreen:[-Math.sqrt(3)*.08,Math.sqrt(3)*.035],CheckOverview:true,ExpectedCandidates:1,ExpectedLabels:1,RequiredOverviewId:101},input:'0:1001:1',frames:4},
  ...[32,64,256].map(count=>({name:`overview-crowded-${count}`,bodies:Array.from({length:count},(_,i)=>body(101+i,[0,0,1000+i*100],1,i%32)),
    expected:{ExpectedBody:101,ExpectedOrbit:0,ExpectedRange:999,CheckOverview:true,ExpectedCandidates:count,ExpectedLabels:Math.min(count,176),
      ExpectedOccluded:Math.min(count,176)-1,ExpectedOverflow:Math.max(count-176,0),RequiredOverviewId:101},input:'0:1001:1',frames:4,screenshot:count===32}))
);
if(option('--case'))cases=cases.filter(c=>c.name===option('--case'));
assert(cases.length>0,'Unknown --case');
function sceneFor(c){return {schema:1,entities:[...c.bodies,{id:1,components:[{type:'HudCamera',...c.camera}]},
  {id:2,components:[{type:'WorldNavigationHud'}]},{id:3,components:[{type:'HudProbe',...c.expected}]}]};}
fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code',tickRate:60}}));
fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(sceneFor(cases[0])));
const identity=Object.fromEntries(Object.entries(source).map(([name,text])=>[name,crypto.createHash('sha256').update(text).digest('hex')]));
const manifest={project,sourceSha256:identity,atlasSha256:crypto.createHash('sha256').update(atlas).digest('hex'),actualSources:files.slice(0,4),extractedSources:['PlanetFrame','rigid frame/unit/camera helpers'],
  cases,rangeToleranceMetres:.003,screenTolerance:.0003,note:'Explicit body/pose oracles; selector logic is not reimplemented. Flat projection tests the actual rigid presentation helpers. Orbit scheduling and terrain are intentionally omitted.'};
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2));
const compile=spawnSync(compiler,[code,'--out',path.join(out,'compiled'),'--project',fixture],{windowsHide:true,encoding:'utf8',timeout:120000});
fs.writeFileSync(path.join(out,'compile.log'),(compile.stdout||'')+(compile.stderr||''));
assert.equal(compile.status,0,'See '+path.join(out,'compile.log'));
if(process.argv.includes('--prepare-only')){console.log(`Prepared ${cases.length} actual HUD cases; CPU compilation passed. No GPU launched.\n${out}`);process.exit(0);}
function unpack(words,count){return Array.from({length:count},(_,i)=>String.fromCharCode((words[i>>2]>>>((i&3)*8))&255)).join('');}
function greenPixels(file){
  const bytes=fs.readFileSync(file),chunks=[];let width,height,channels;
  for(let at=8;at<bytes.length;){const n=bytes.readUInt32BE(at),tag=bytes.toString('ascii',at+4,at+8),data=bytes.subarray(at+8,at+8+n);at+=n+12;
    if(tag==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);assert.equal(data[8],8);assert([2,6].includes(data[9]));channels=data[9]===6?4:3;}
    if(tag==='IDAT')chunks.push(data);
  }
  const raw=zlib.inflateSync(Buffer.concat(chunks)),stride=width*channels;let previous=Buffer.alloc(stride),count=0;
  for(let y=0;y<height;y++){const filter=raw[y*(stride+1)],line=Buffer.from(raw.subarray(y*(stride+1)+1,(y+1)*(stride+1)));
    for(let x=0;x<stride;x++){const a=x>=channels?line[x-channels]:0,b=previous[x],c=x>=channels?previous[x-channels]:0;
      if(filter===1)line[x]=(line[x]+a)&255;else if(filter===2)line[x]=(line[x]+b)&255;else if(filter===3)line[x]=(line[x]+Math.floor((a+b)/2))&255;
      else if(filter===4){const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);line[x]=(line[x]+(pa<=pb&&pa<=pc?a:pb<=pc?b:c))&255;}else assert.equal(filter,0);
    }
    // HDR aim green is tone-mapped to pale mint (measured reference: 201,237,225).
    // Test chroma above both other channels without assuming pre-tonemap saturation.
    for(let x=0;x<stride;x+=channels)if(line[x+1]>110&&line[x+1]>=line[x]+10&&line[x+1]>=line[x+2]+6)count++;
    previous=line;
  }
  assert.equal(width,640);assert.equal(height,360);return count;
}
const results=[];
for(const c of cases){
  const guard=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});
  assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU lane occupied.');
  fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(sceneFor(c)));
  const log=path.join(out,c.name+'.log'),dump=path.join(out,c.name+'.json'),shot=path.join(out,c.name+'.png');
  const args=[fixture,'--headless','--validation','--tools',tools,'--cache',path.join(out,'cache'),'--width','640','--height','360','--frames',String(c.frames),'--dt','.0166666667','--dump-components',dump];
  if(c.screenshot)args.push('--screenshot',shot);
  if(c.input)args.push('--input',c.input);
  const run=await runPlayer(player,args,{log,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl')},
    onStart:info=>{fs.writeFileSync(path.join(out,'progress.json'),JSON.stringify({case:c.name,...info},null,2));console.log(JSON.stringify({case:c.name,...info}));},onProgress:console.log});
  const text=fs.readFileSync(log,'utf8'),match=/SGPU_RESULT (\{.*\})/.exec(text);
  assert.equal(run.status,0,text.slice(-12000));assert(match);const result=JSON.parse(match[1]);
  assert.equal(result.ok,true);assert.equal(result.validation_errors,0);assert.match(text,/validation on/);
  // Baseline runtimes predate this optional counter; the complete error log is checked on every runtime.
  if(Object.hasOwn(result,'runtime_errors'))assert.equal(result.runtime_errors,0);
  assert(!/\[error\]|\berror:/i.test(text),text.slice(-12000));
  const states=JSON.parse(fs.readFileSync(dump,'utf8')),hud=states.find(s=>s.type==='WorldNavigationHud'),probe=states.find(s=>s.type==='HudProbe');
  assert(hud&&probe);assert.equal(probe.Failures,0,c.name+': '+JSON.stringify(probe));assert.equal(probe.Invalid,0);assert(probe.Samples>=c.frames-1);
  assert(probe.MaximumRangeError<=.003&&probe.MaximumScreenError<=.0003,c.name+': '+JSON.stringify(probe));
  if(c.label){assert.equal(unpack(hud.FocusName,hud.FocusNameLength),c.label);assert.equal(unpack(hud.FocusType,hud.FocusTypeLength),c.subtitle);}
  if(c.expected.Sequence){assert.equal(probe.AcquiredBody,101);assert.equal(probe.HeldBody,101);assert.equal(probe.SwitchedBody,102);assert.equal(probe.FadeBody,102);assert.equal(probe.FinalBody,-1);
    assert(probe.HeldAlpha>probe.AcquiredAlpha&&probe.SwitchedAlpha<probe.HeldAlpha&&probe.FadedAlpha>0&&probe.FadedAlpha<probe.BeforeFadeAlpha);}
  if(c.expected.CheckOverview){assert.equal(probe.HeldSamples,c.expected.HoldEnd??c.frames);assert.equal(probe.MaximumLabels,c.expected.ExpectedLabels);
    assert.equal(probe.RangeUnitsChecked,probe.HeldSamples*6);assert(probe.MaximumRecords<=8192);
    if(c.name==='overview-release'){assert.equal(probe.ReleasedSamples,4);assert.equal(probe.ReleaseRestoredAim,true);}
    if(c.name==='overview-flat-frame'){assert(Math.abs(probe.RequiredAnchor[0]-(960-540*Math.sqrt(3)*.08))<.02);assert(Math.abs(probe.RequiredAnchor[1]-(540-540*Math.sqrt(3)*.035))<.02);}}
  const pixels=c.screenshot?greenPixels(shot):undefined;if(c.screenshot)assert(pixels>30,'HUD screen draw produced no green label pixels.');
  results.push({name:c.name,probe,hud,greenPixels:pixels,validationErrors:0});fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
  console.log('PASS '+c.name);
}
if(cases.some(c=>c.name==='overview-aim-reference')&&cases.some(c=>c.name==='overview-release'))
  assert.deepEqual(fs.readFileSync(path.join(out,'overview-release.png')),fs.readFileSync(path.join(out,'overview-aim-reference.png')),'Released overview must return to the unchanged aim image');
for(const [name,text] of Object.entries(source))assert.equal(fs.readFileSync(path.join(project,'Code',name),'utf8').replace(/^\uFEFF/,''),text,'Source changed during run');
console.log(`PASS ${cases.length} actual-source HUD scenarios.\n${out}`);
