import fs from'node:fs';import path from'node:path';import{fileURLToPath}from'node:url';import{spawnSync}from'node:child_process';
const root=path.dirname(fileURLToPath(import.meta.url)),native=path.resolve(root,'../../..'),island=path.join(native,'examples/island-gs'),fixture=path.join(root,'verify-normal'),tools=path.join(native,'.toolchain');
function method(source,sig){let a=source.indexOf(sig),b=source.indexOf('{',a),d=1,e=b+1;while(d&&e<source.length){if(source[e]==='{')d++;else if(source[e]==='}')d--;e++;}return source.slice(a,e);}
fs.mkdirSync(path.join(fixture,'Code'),{recursive:true});
const old=fs.readFileSync(path.join(root,'baseline/Code/Terrain.gs'),'utf8'),reference=method(old,'public Vector3 SolidNormal(').replace('SolidNormal(','ReferenceNormal(');
for(const n of fs.readdirSync(path.join(root,'normal-baseline/Code'))){let s=fs.readFileSync(path.join(root,'normal-baseline/Code',n),'utf8');
 if(n==='Terrain.gs')s=s.replace(/}\s*$/,reference+`\npublic bool UsesAnalytic(Vector3 p){var trace=CaveShelter.PrepareTrace();if(trace.Count!=1||trace.HasProfile)return false;var query=CaveShelter.AnalyticNormalQuery(trace,p);return new Vector3(query.x,query.y,query.z).Length>0f&&HeightDistance(p)+query.w<-.12f;}\n}\n`);
 s=s.replace(/"([^"\r\n]+\.(?:png|jpg|tga))"/gi,(_,n)=>`"${path.resolve(island,n).replaceAll('\\','/')}"`);fs.writeFileSync(path.join(fixture,'Code',n),s);
}
fs.copyFileSync(path.join(root,'NormalProbe.gs'),path.join(fixture,'Code/NormalProbe.gs'));
fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code',tickRate:60,particles:{capacity:4096}}}));
const cave={id:2,position:[18,10.2,31],components:[{type:'CaveShelter',CacheRenderProfile:false}]};
const scaled={id:2,position:[18,10.2,31],components:[{type:'CaveShelter',CacheRenderProfile:false,Direction:[.6,-.8],Width:10.7,Height:6.2,Depth:4.8,Front:-5,ApproachLength:11}]};
for(const[name,caves,analytic]of[['default',[cave],true],['transformed',[scaled],true],['multiple',[cave,{...scaled,id:3}],false],['cached',[{...cave,components:[{type:'CaveShelter',CacheRenderProfile:true}]}],false],['absent',[],false]]){
 fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify({schema:1,camera:{position:[19,11.85,42],target:[18,11.85,31]},entities:[{id:1,components:[{type:'Terrain'}]},...caves,{id:4,components:[{type:'NormalProbe'}]}]}));
 if(process.argv.includes('--prepare-only'))break;
 const ps=spawnSync('powershell',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true});
 if(Number(ps.stdout.trim())!==0&&!process.argv.includes('--allow-correctness-overlap'))throw Error('GPU lane occupied.');
 if(Number(ps.stdout.trim())!==0)console.log('Authorized correctness-only overlap with',Number(ps.stdout.trim()),'native player(s); no timing claims.');
 const dump=path.join(root,'normal-'+name+'-state.json');
 const r=spawnSync(path.join(native,'build/sgpu-player.exe'),[fixture,'--headless','--validation','--tools',tools,'--cache',path.join(native,'tests/lighting/out/shared-spv'),'--frames','4','--dt','.0166666667','--width','64','--height','36','--dump-components',dump],{windowsHide:true,encoding:'utf8',timeout:240000,env:{...process.env,SGPU_TOOL_DIR:tools,VK_ADD_LAYER_PATH:path.join(tools,'vvl'),SGPU_KERNEL_INDIRECT:'1'}});
 const log=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(root,'normal-'+name+'.log'),log);const m=/SGPU_RESULT (\{.*\})/.exec(log);
 if(r.error||r.status!==0||!m||JSON.parse(m[1]).validation_errors||/\[error\]|\berror:/i.test(log))throw Error(log.slice(-5000));
 const p=JSON.parse(fs.readFileSync(dump,'utf8')).find(c=>c.type==='NormalProbe');console.log(name,JSON.stringify(p));
 if(p.Samples!==524288||p.Invalid||p.Failures||p.Analytic+p.Fallback!==p.Samples||(analytic?p.Analytic<10000:p.Analytic!==0))throw Error('Normal comparison failed: '+name);
}
console.log(process.argv.includes('--prepare-only')?'Prepared normal-only oracle; no GPU work.':'PASS analytic/fallback normals within0.1degree across allnativecases, validation0.');
