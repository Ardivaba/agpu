import fs from 'node:fs';import path from 'node:path';import {fileURLToPath}from'node:url';import{spawnSync}from'node:child_process';
const root=path.dirname(fileURLToPath(import.meta.url)),native=path.resolve(root,'../../..'),tools=path.join(native,'.toolchain');
const variant=process.argv.find(a=>a.startsWith('--variant='))?.slice(10)||'',fixture=path.join(root,'verify'+(variant?'-'+variant:'')),prefix=variant?variant+'-':'';
fs.copyFileSync(path.join(root,'Probe.gs'),path.join(fixture,'Code/TraversalProbe.gs'));
fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code',tickRate:60,particles:{capacity:4096}}}));
for(const[name,rays,fine,caves]of[['fine',8192,true,[{id:2,position:[18,10.2,31],components:[{type:'CaveShelter',CacheRenderProfile:false}]}]],['multiple',256,false,[{id:2,position:[18,10.2,31],components:[{type:'CaveShelter',CacheRenderProfile:false}]},{id:3,position:[-30,3,20],components:[{type:'CaveShelter',CacheRenderProfile:false}]}]],['absent',256,false,[]],['cached',256,false,[{id:2,position:[18,10.2,31],components:[{type:'CaveShelter',CacheRenderProfile:true}]}]],['scaled',256,false,[{id:2,position:[18,10.2,31],components:[{type:'CaveShelter',CacheRenderProfile:false,Direction:[.6,-.8],Width:10.7,Height:6.2,Depth:4.8,Front:-5,ApproachLength:11}]}]]]){
 const scene={schema:1,camera:{position:[19,11.85,42],target:[18,11.85,31]},entities:[{id:1,components:[{type:'Terrain'}]},...caves,{id:4,components:[{type:'TraversalProbe',TotalRays:rays,FineReference:fine}]}]};
 fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(scene));
 if(process.argv.includes('--prepare-only'))break;
 const ps=spawnSync('powershell',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true});if(Number(ps.stdout.trim())!==0)throw Error('GPU lane occupied.');
 const dump=path.join(root,prefix+name+'-state.json'),count=3+Math.ceil(rays/256);
 const r=spawnSync(path.join(native,'build/sgpu-player.exe'),[fixture,'--headless','--validation','--tools',tools,'--cache',path.join(native,'tests/lighting/out/shared-spv'),'--frames',String(count),'--dt','.0166666667','--width','64','--height','36','--dump-components',dump],{windowsHide:true,encoding:'utf8',timeout:300000,env:{...process.env,SGPU_TOOL_DIR:tools,VK_ADD_LAYER_PATH:path.join(tools,'vvl'),SGPU_KERNEL_INDIRECT:'1'}});
 const log=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(root,prefix+name+'.log'),log);const m=/SGPU_RESULT (\{.*\})/.exec(log);
 if(r.error||r.status!==0||!m||JSON.parse(m[1]).validation_errors||/\[error\]|\berror:/i.test(log))throw Error(log.slice(-5000));
 const p=JSON.parse(fs.readFileSync(dump,'utf8')).find(c=>c.type==='TraversalProbe');console.log(name,JSON.stringify(p));
 if(p.Samples!==rays||p.ReferenceExhausted)throw Error('Reference did not cover every ray.');
 fs.writeFileSync(path.join(root,prefix+name+'-result.json'),JSON.stringify(p,null,2));
}
console.log(process.argv.includes('--prepare-only')?'Prepared numerical ray oracle; no GPU work.':'Ray oracle runs complete; inspect every reported baseline/candidate delta before acceptance.');
