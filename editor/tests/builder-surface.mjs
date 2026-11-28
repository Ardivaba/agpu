// Actual native builder regression. --prepare-only creates fixtures without GPU work.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const args=process.argv.slice(2),at=args.indexOf('--binary');
const binary=at<0?path.join(repo,'build/sgpu-builder.exe'):path.resolve(args[at+1]);
const output=path.join(repo,'build/editor');fs.mkdirSync(output,{recursive:true});
const work=fs.mkdtempSync(path.join(output,'builder-surface-'));
const write=(file,data)=>fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n');
const camera=(frame,position,yaw=0,pitch=0)=>({frame,action:'camera',position,yaw,pitch});
const entity=(id,name,mesh,position,size,extra={})=>({id,name,mesh,position,material:'mat',body:{type:'static',shape:'box',size},...extra});
const baseline={schema:1,camera:{position:[0,1.62,3],target:[0,1.62,0],fov:65},
 environment:{sky_top:[.18,.34,.72],sky_horizon:[.66,.76,.9],sun:{direction:[-.4,-.85,-.35],color:[1,.95,.85],intensity:3,shadows:true},ambient:[.22,.25,.3]},
 meshes:[{name:'ground',primitive:'box',size:[20,.4,20]},{name:'wallZ',primitive:'box',size:[8,4,.2]},
  {name:'wallX',primitive:'box',size:[.2,4,6]},{name:'clock',primitive:'box',size:[.4,.4,.05]},{name:'buried',primitive:'box',size:[1,1,1]}],
 materials:[{name:'mat',color:[.6,.7,.8,1],roughness:.8}],
 entities:[entity(1,'Ground','ground',[0,-.2,3],[20,.4,20],{editorLocked:true}),
  entity(2,'Original wall','wallZ',[0,2,-.1],[8,4,.2],{editorLocked:true}),
  entity(3,'Generic clock-shaped prop','clock',[0,1.62,.028],[.4,.4,.05]),
  entity(4,'Buried rotated generic prop','buried',[2,.25,2],[1,1,1],{rotation:[0,Math.sin(.37/2),0,Math.cos(.37/2)]}),
  entity(5,'Perpendicular wall','wallX',[-4.1,2,3],[.2,4,6],{editorLocked:true}),
  entity(6,'Opposite wall','wallZ',[0,2,6.1],[8,4,.2],{editorLocked:true})]};
const operations=[{frame:20,action:'select-object'},{frame:30,action:'tool-move'},
 {frame:35,action:'toggle-surface'},{frame:40,action:'begin-transform'}];
const cases=[
 {name:'burial',id:4,normal:[0,1,0],plane:0,gap:-.25,actions:[camera(5,[2,1.62,4],0,-34.411),...operations,camera(55,[-2,1.62,3],0,-40),{frame:90,action:'end-transform'}]},
 {name:'quarter-wall',id:3,normal:[1,0,0],plane:-4,gap:.003,actions:[camera(5,[0,1.62,3]),...operations,camera(55,[0,1.62,3],-90),{frame:90,action:'end-transform'}]},
 {name:'opposite-wall',id:3,normal:[0,0,-1],plane:-6,gap:.003,actions:[camera(5,[0,1.62,3]),...operations,camera(55,[0,1.62,3],180),{frame:90,action:'end-transform'}]},
 {name:'undo',id:3,unchanged:true,actions:[camera(5,[0,1.62,3]),...operations,camera(55,[0,1.62,3],-90),{frame:90,action:'end-transform'},{frame:105,action:'undo'}]},
 // Undo first cancels an active preview; with empty history the document stays untouched.
 {name:'cancel-preview',id:3,unchanged:true,actions:[camera(5,[0,1.62,3]),...operations,camera(55,[0,1.62,3],-90),{frame:90,action:'undo'}]},
 {name:'release-without-surface',id:3,unchanged:true,actions:[camera(5,[0,1.62,3]),...operations,camera(55,[0,1.62,3],0,85),{frame:90,action:'end-transform'}]}
];
for(const test of cases){test.dir=path.join(work,test.name);fs.mkdirSync(test.dir);write(path.join(test.dir,'scene.json'),baseline);
 write(path.join(test.dir,'project.json'),{info:{name:'Surface '+test.name},sgpu:{scene:'scene.json'},renderpass:[{type:'image',code:'void mainImage(out vec4 c,in vec2 p){c=texture(iChannel0,p/iResolution.xy);}',inputs:[{channel:0,type:'scene'}]}]});
 write(path.join(test.dir,'actions.json'),test.actions);}
write(path.join(work,'fixture.json'),{binary,cases:cases.map(({dir,...test})=>test)});
console.log('Builder Surface fixtures: '+work);
if(args.includes('--prepare-only')){console.log('Prepared only; no GPU process launched.');process.exit(0);}

function rotate(q,v){const[x,y,z,w]=q,[a,b,c]=v,t=[2*(y*c-z*b),2*(z*a-x*c),2*(x*b-y*a)];return[a+w*t[0]+y*t[2]-z*t[1],b+w*t[1]+z*t[0]-x*t[2],c+w*t[2]+x*t[1]-y*t[0]];}
const dot=(a,b)=>a.reduce((sum,v,n)=>sum+v*b[n],0);
function support(e,size,normal){let min=Infinity;for(let mask=0;mask<8;mask++){const p=rotate(e.rotation??[0,0,0,1],size.map((v,n)=>v*.5*(mask&(1<<n)?1:-1)*(e.scale?.[n]??1)));min=Math.min(min,dot(p.map((v,n)=>v+e.position[n]),normal));}return min;}
for(const test of cases){
 const log=fs.openSync(path.join(test.dir,'run.log'),'w');let code;
 try{code=await new Promise((resolve,reject)=>{const child=spawn(binary,['--project',path.join(test.dir,'project.json'),'--repo',repo,'--width','1280','--height','850','--frames','130','--validation','--ignore-user-input','--automation',path.join(test.dir,'actions.json'),'--report',path.join(test.dir,'report.json'),'--screenshot',path.join(test.dir,'result.png')],{cwd:repo,windowsHide:true,stdio:['ignore',log,log]});
  const timer=setTimeout(()=>{child.kill();reject(Error(test.name+' timed out'));},300000);child.on('error',e=>{clearTimeout(timer);reject(e);});child.on('exit',result=>{clearTimeout(timer);resolve(result);});});}finally{fs.closeSync(log);}
 assert.equal(code,0,test.name+' process exit');const report=JSON.parse(fs.readFileSync(path.join(test.dir,'report.json'),'utf8'));
 assert.equal(report.ok,true,JSON.stringify(report));assert.equal(report.validationErrors,0);assert.equal(report.uiErrors,0);assert.equal(report.carrying,false,test.name+' finished manipulation');assert.equal(report.surfaceMode,true);
 const actual=report.sceneEntities.find(e=>e.id===test.id),original=baseline.entities.find(e=>e.id===test.id);assert(actual,test.name+' prop exists');
 if(test.unchanged){assert.deepEqual(actual.position,original.position);assert.deepEqual(actual.rotation??[0,0,0,1],original.rotation??[0,0,0,1]);assert.equal(report.dirty,false);}
 else{assert.equal(report.dirty,true);assert(Math.abs(report.surfaceOffset-test.gap)<.008,test.name+' measured original offset: '+report.surfaceOffset);
  const actualGap=support(actual,original.body.size,test.normal)-test.plane;assert(Math.abs(actualGap-test.gap)<.008,test.name+' preserved gap: '+actualGap);
  if(test.id===3){const up=rotate(actual.rotation,[0,1,0]),front=rotate(actual.rotation,[0,0,1]);assert(dot(up,[0,1,0])>.999,test.name+' upright');assert(dot(front,test.normal)>.999,test.name+' correct facing');}
  else{assert(Math.abs(actual.position[0]-original.position[0])>1,'Buried prop must actually move');assert(actual.rotation.every((v,n)=>Math.abs(v-original.rotation[n])<1e-5),'Ground move preserves original rotation');}}
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(test.dir,'scene.json'),'utf8')),baseline,'Unsaved fixture remains unchanged');console.log(test.name+': PASS');
}
console.log('Surface carry native integration: PASS');
