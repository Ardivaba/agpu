import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync,spawn} from 'node:child_process';
const selectedManifest = process.argv.find(a => a.startsWith("--manifest="))?.slice(11);
if (!selectedManifest) throw Error("Pass --manifest=<fresh lighting manifest.json>");
const manifest = path.resolve(selectedManifest);
const m=JSON.parse(fs.readFileSync(manifest,'utf8')),fixture=m.fixtures['current-day'].dir,out=path.join(path.dirname(manifest),'profiles');fs.mkdirSync(out,{recursive:true});
const tools=path.resolve('.toolchain'),cache=path.resolve('tests/lighting/out/shared-spv'),compiler=path.resolve('build/gsharp/gsc.exe');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const identity={manifest,player:m.player,playerSha256:hash(m.player),dllSha256:hash(m.dll),compilerSha256:hash(compiler),sceneSha256:hash(path.join(fixture,'scene.json')),sources:Object.fromEntries(fs.readdirSync(path.join(fixture,'Code')).filter(n=>/\.(gs|glsl)$/.test(n)).map(n=>[n,hash(path.join(fixture,'Code',n))])),frames:360,warmup:240,profiling:true,validation:false,kernelIndirect:1};
fs.writeFileSync(path.join(out,'identity.json'),JSON.stringify(identity,null,2));
const guard=()=>{const r=spawnSync('powershell.exe',['-NoProfile','-Command',"@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count"],{encoding:'utf8',windowsHide:true});if(r.status||Number(r.stdout.trim()))throw Error('GPU lane occupied');};
guard();
const prewarm=spawnSync(path.resolve('.toolchain/python/python.exe'),[path.resolve('research/island-checkpoint/render/prewarm.py'),fixture,'--copy-shared'],{windowsHide:true,encoding:'utf8',timeout:240000,env:{...process.env,SGPU_TEST_PLAYER:m.player,SGPU_GSC:compiler}});console.log(prewarm.stdout);if(prewarm.status)throw Error(prewarm.stderr);
const cases=[['cave1280',1280,768,7],['arrival1080',1920,1080,0],['cave1080',1920,1080,7]],results=[];
for(const [name,width,height,view]of cases){
 guard();if(hash(m.player)!==identity.playerSha256||hash(m.dll)!==identity.dllSha256||hash(compiler)!==identity.compilerSha256)throw Error('Binaries changed');
 const input='0:49:1;1:49:0'+(view?';'+Array.from({length:view},(_,i)=>`${2+i*2}:86:1;${3+i*2}:86:0`).join(';'):'');
 const log=path.join(out,name+'.log'),times=path.join(out,name+'-times.txt'),dump=path.join(out,name+'-state.json'),fd=fs.openSync(log,'w'),start=Date.now();
 console.log(name+': 360frames isolated profilerON validationOFF');
 const r=spawnSync(m.player,[fixture,'--headless','--tools',tools,'--cache',cache,'--frames','360','--dt','.0166666667','--width',String(width),'--height',String(height),'--input',input,'--gpu-times',times,'--dump-components',dump],{windowsHide:true,stdio:['ignore',fd,fd],timeout:180000,env:{...process.env,SGPU_TOOL_DIR:tools,SGPU_GSC:compiler,SGPU_GPU_PROFILE:'1',SGPU_KERNEL_INDIRECT:'1',SGPU_PARTICLES_SKIP:'0',SGPU_PARTICLES_PROFILE:'0'}});fs.closeSync(fd);guard();
 const text=fs.readFileSync(log,'utf8'),match=/SGPU_RESULT (\{.*\})/.exec(text),stats=match?JSON.parse(match[1]):null;if(r.status!==0||!stats?.ok||stats.frames!==360||stats.ticks!==360||/\[error\]/i.test(text))throw Error('Runtime failure '+log);
 const state=JSON.parse(fs.readFileSync(dump,'utf8')),cave=state.find(c=>c.type==='CaveShelter'),player=state.find(c=>c.type==='IslandPlayer'),weather=state.find(c=>c.type==='Weather');
 if(cave?.CacheRenderProfile!==false||cave.ProfileReady||cave.ProfileBakes!==0||cave.ProfileBakeCount!==0)throw Error('Analytic cave not active');
 if(player?.View!==view||weather?.NightBlend!==0||Math.abs(player.Feet[0]-(view===7?19:69))>.001||Math.abs(player.Feet[2]-(view===7?42:61))>.001)throw Error('Wrong pose or weather');
 for(const type of ['Terrain','Ocean','Grass','Sky','BioTide','CoastalOcclusion'])if(!state.some(c=>c.type===type&&c.alive&&c.enabled))throw Error('Missing active '+type);if(state.filter(c=>c.type==='Prop'&&c.alive&&c.enabled).length!==122)throw Error('Wrong prop count');
 const records=[...text.matchAll(/SGPU_PROFILE (\{.*\})/g)].map(r=>JSON.parse(r[1])),last=Math.max(...records.filter(r=>r.scope).map(r=>r.frame_end)),scopes=records.filter(r=>r.frame_end===last).sort((a,b)=>(b.mean_ms||0)-(a.mean_ms||0));if(last!==359)throw Error('Profile window incomplete');
 const rows=fs.readFileSync(times,'utf8').trim().split(/\r?\n/).map(l=>l.split(/\s+/).map(Number)).filter(r=>r[0]>=240);if(rows.length!==120||rows.some(r=>r.some(v=>!Number.isFinite(v))))throw Error('Timing coverage invalid');
 const summary=column=>{const a=rows.map(r=>r[column]).sort((a,b)=>a-b),q=p=>{const i=(a.length-1)*p;return a[Math.floor(i)]+(a[Math.ceil(i)]-a[Math.floor(i)])*(i-Math.floor(i));};return{median:q(.5),p95:q(.95),p99:q(.99),max:a.at(-1),overBudget:a.filter(v=>v>1000/120).length};};
 const result={name,resolution:[width,height],view,stats,elapsedSeconds:(Date.now()-start)/1000,gpu:summary(1),wall:summary(2),scopes,log};results.push(result);fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({identity,results},null,2));console.log(JSON.stringify(result));
}
