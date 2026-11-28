import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import crypto from 'node:crypto';
import {runPlayer} from '../islandspaceflight/player-process.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..');
const option=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1];};
const selected=path.resolve(option('--source')||path.join(repo,'examples/island-gs'));
const source=fs.existsSync(path.join(selected,'PlanetTerrainPatch.gs'))?selected:path.join(selected,'Code');
const out=path.resolve(option('--out')||path.join(repo,'tests/out/terrain-point-cache',`run-${Date.now()}-${process.pid}`));
const project=path.join(out,'project'),code=path.join(project,'Code');fs.mkdirSync(code,{recursive:true});
const compiler=path.resolve(option('--compiler')||process.env.SGPU_GSC||path.join(repo,'build/gsharp/gsc.exe'));
const tools=path.resolve(option('--tools')||path.join(repo,'.toolchain'));
const player=path.resolve(option('--player')||process.env.SGPU_TEST_PLAYER||path.join(repo,'build/sgpu-player.exe'));
const sources=new Map();
const src=name=>{if(!sources.has(name))sources.set(name,fs.readFileSync(path.join(source,name),'utf8'));return sources.get(name);};
const sourceFiles=['PlanetTerrainPatch.gs','PlanetMeshNormals.gs','WorldTerrainPatchCache.gs','PlanetGeography.gs','PlanetGlobeTerrain.gs','PlanetGeology.gs','PlanetSpace.gs','Isl.gs'];
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const sourceHashes=()=>Object.fromEntries(sourceFiles.map(f=>[f,hash(fs.readFileSync(path.join(source,f)))]));
const grid=Number(/public const int Grid\s*=\s*(\d+)/.exec(src('PlanetGlobeTerrain.gs'))?.[1]);
const size=Number(/public const int Size\s*=\s*(\d+)/.exec(src('PlanetGlobeTerrain.gs'))?.[1]);
const width=Number(/public const int Width\s*=\s*(\d+)/.exec(src('PlanetGeography.gs'))?.[1]);
assert(grid>0&&size>3&&width>3,'Expected numeric production grid/cache dimensions.');
assert(!(process.argv.includes('--prepare-only')&&process.argv.includes('--run-only')),'Choose preparation or existing-fixture execution.');
if(process.argv.includes('--run-only'))assert(option('--out'),'--run-only needs the prepared --out directory.');
function method(file,name){const s=src(file),match=new RegExp('(?:(?:public |private )(?:static )?|static )[A-Za-z0-9_<>]+ '+name+'\\([^\\r\\n]*').exec(s);assert(match,`${file}:${name}`);const start=match.index,open=s.indexOf('{',start),arrow=s.indexOf('=>',start),semi=s.indexOf(';',start);if(arrow>=0&&arrow<open)return s.slice(start,semi+1).replace(/^(?:private )?static /,'public static ');let d=1,end=open+1;for(;d;end++){if(s[end]==='{')d++;if(s[end]==='}')d--;assert(end<s.length);}return s.slice(start,end).replace(/^(?:private )?static /,'public static ');}
const methods=(f,n)=>n.map(x=>method(f,x)).join('\n');
function struct(file,name){const s=src(file),a=s.indexOf('public struct '+name),b=s.indexOf('\n}',a);assert(a>=0&&b>a);return s.slice(a,b+2);}
const cases=[{name:'ganymede-fissure',radius:536.894592,height:53.68946,kind:1,style:2,seed:503,focus:[37.61,87.72]},{name:'atlas-edge',radius:536.894592,height:53.68946,kind:1,style:2,seed:503,focus:[.061,87.72]},{name:'atlas-corner',radius:536.894592,height:53.68946,kind:1,style:2,seed:503,focus:[.061,.093]},{name:'home-layout',radius:1300,height:120,kind:1,style:2,seed:503,home:true,focus:[64.12,64.91]},{name:'tiny-moon',radius:1.3,height:.13,kind:1,style:0,seed:401,focus:[97.91,126.93]},{name:'disabled',radius:536.894592,height:53.68946,kind:1,style:2,seed:503,active:false,focus:[37.61,87.72]}];
const scene=c=>({schema:1,entities:[{id:1,components:[{type:'PlanetBody',Radius:c.radius,Height:c.height,Kind:c.kind,MaterialStyle:c.style,Seed:c.seed,Home:c.home??false},{type:'PlanetGlobeTerrain'}]},{id:2,components:[{type:'PlanetGeography'}]},{id:3,components:[{type:'PlanetTerrainPatch'},{type:'WorldTerrainPatchCache',Active:c.active??true}]},{id:4,components:[{type:'CacheProbe',Focus:c.focus.map(v=>v*grid/128),ExpectCache:c.active??true}]}]});
if(!process.argv.includes('--run-only')){
 let patch=src('PlanetTerrainPatch.gs');const draw=patch.indexOf('\n\t[Draw(');assert(draw>0,'Expected production terrain draw hook.');patch=patch.slice(0,draw)+'\n}\n';fs.writeFileSync(path.join(code,'PlanetTerrainPatch.gs'),patch);
 fs.copyFileSync(path.join(source,'WorldTerrainPatchCache.gs'),path.join(code,'WorldTerrainPatchCache.gs'));
 fs.copyFileSync(path.join(here,'Code/CacheProbe.gs'),path.join(code,'CacheProbe.gs'));
 fs.copyFileSync(path.join(source,'PlanetMeshNormals.gs'),path.join(code,'PlanetMeshNormals.gs'));
 fs.copyFileSync(path.join(source,'PlanetGeology.gs'),path.join(code,'PlanetGeology.gs'));
 fs.writeFileSync(path.join(code,'PlanetGlobeTerrain.gs'),`using static Sandbox.Gpu.Glsl;
public sealed class PlanetGlobeTerrain:GpuComponent {
 public const int Grid=${grid},Size=${size}; [State] public bool Ready=true;
 public Vector4 Sample(Vector3 n)=>PlanetGeography.SampleCachedDirection(GameObject.Get<PlanetBody>(),n);
 ${methods('PlanetGlobeTerrain.gs',['Coordinates','Direction','TriangleCorner','NormalCellSpan','TriangleVisibleIn','VertexPointIn'])}
}
`);
 fs.writeFileSync(path.join(code,'PlanetSpace.gs'),`using static Sandbox.Gpu.Glsl;
${struct('PlanetSpace.gs','PlanetFrame')}
public static class PlanetSpace {
 public static PlanetBody ActiveBody()=>Scene.First<PlanetBody>();
 public static PlanetFrame Frame()=>Scene.First<CacheProbe>().Frame();
 ${methods('PlanetSpace.gs',['CanonicalFromChartIn','ChartFromCanonicalIn','FrameVector','CanonicalVector','ObserverChart','CanonicalToWorldRigidIn','WorldToCanonicalRigidIn','CanonicalToWorldIn','WorldToCanonicalIn','BodyRelativeToWorldIn','WorldToBodyRelativeIn','ToWorldIn','ToLocalIn','ToWorldAt','ToLocalAt'])}
}
public static class Isl {public const float Inch=.0254f;${methods('Isl.gs',['FromSbox','ToSbox'])}}
`);
 fs.writeFileSync(path.join(code,'PlanetGeography.gs'),`using static Sandbox.Gpu.Glsl;
public struct PlanetGeographyQuery {public bool Cached;public bool RenderReady;public float DetailBlend;public float Radius;public float HeightLimit;}
public sealed class PlanetBody:GpuComponent {
 [Property] public float Radius{get;set;} [Property] public float Height{get;set;} [Property] public int Kind{get;set;}
 [Property] public int Seed{get;set;} [Property] public int MaterialStyle{get;set;} [Property] public bool Home{get;set;}
 [Property] public Vector3 Center{get;set;} [Property] public int BodyId{get;set;}=503;
 public bool HasSurface=>Kind>=0&&Kind<=2;public bool HasOcean=>Kind==0;public float SafeRadius()=>max(Radius,.1f);public float SurfaceHeightLimit=>Height;
}
[Order(-20)] public sealed class PlanetGeography:GpuComponent {
 public const int Width=${width},BakeThreads=((Width*Width+127)/128)*128;
 [Property,Filter("linear"),Wrap("clamp")] public Texture Map{get;set;}="image:cache-probe:${width}x${width}";
 [Local] int BakeCount;[Local] int Frames;
 protected override void OnUpdate(){BakeCount=Frames++==0?BakeThreads:0;}
 public PlanetGeographyQuery PrepareQuery()=>PrepareBodyQuery(Scene.First<PlanetBody>());
 public PlanetGeographyQuery PrepareBodyQuery(PlanetBody b){var q=new PlanetGeographyQuery();q.Cached=true;q.RenderReady=Frames>1;q.DetailBlend=1f;q.Radius=b.Radius;q.HeightLimit=b.Height;return q;}
 ${methods('PlanetGeography.gs',['Corner','Noise','NormalFilteredIn'])}
 [Kernel(Threads=BakeThreads,Local=128,Stage=KernelStage.Frame,Count=nameof(BakeCount))] void Bake(uint id){if(id>=Width*Width)return;int x=(int)(id%Width),y=(int)(id/Width);var b=Scene.First<PlanetBody>();var n=PlanetGlobeTerrain.Direction((new Vector2(x,y)-1f)/(Width-3f));Map.Store(new Vector2Int(x,y),PlanetGeology.Field(n,b.Seed,b.Kind,b.MaterialStyle,b.Height));}
 public static Vector4 CachedDirectionIn(PlanetGeographyQuery q,Vector3 n){var owner=Scene.First<PlanetGeography>();return owner.Map.SampleLinear((PlanetGlobeTerrain.Coordinates(n)*(Width-3f)+1.5f)/Width);}
 public static Vector4 SampleCachedDirection(PlanetBody b,Vector3 n)=>CachedDirectionIn(Scene.First<PlanetGeography>().PrepareBodyQuery(b),n);
}
`);
 fs.writeFileSync(path.join(project,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code'}}));fs.writeFileSync(path.join(project,'scene.json'),JSON.stringify(scene(cases[0])));
 const r=spawnSync(compiler,[code,'--out',path.join(out,'gsc'),'--project',project],{windowsHide:true,encoding:'utf8',timeout:120000});fs.writeFileSync(path.join(out,'compile.log'),(r.stdout||'')+(r.stderr||''));assert.equal(r.status,0,'See probe/compile.log');
 fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({source,cases,grid,size,width,sourceHashes:sourceHashes(),fixtureHashes:Object.fromEntries(fs.readdirSync(code).map(f=>[f,hash(fs.readFileSync(path.join(code,f)))])),note:'Extracted actual packed mapping, point preparation, cache read and projection. Production-size geology image. Fixed body/observer provider. Home tests the home layout on nonconstant geology; original authored island field requires separate integrated acceptance.'},null,2));console.log('CPU/GSC cache probe ready:',out);
 if(process.argv.includes('--prepare-only')||!process.argv.includes('--run')){console.log('No GPU launched. Use --run or --run-only --out <prepared-directory> with an exclusive GPU lane.');process.exit(0);}
}
const manifest=JSON.parse(fs.readFileSync(path.join(out,'manifest.json'),'utf8'));
assert.deepEqual(sourceHashes(),manifest.sourceHashes,'Source changed after fixture preparation.');
for(const[f,digest]of Object.entries(manifest.fixtureHashes))assert.equal(hash(fs.readFileSync(path.join(code,f))),digest,'Prepared fixture changed: '+f);
const results=[];
for(const c of cases){
 const guard=process.platform==='win32'?spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'}):spawnSync('pgrep',['-x','sgpu-player'],{encoding:'utf8'});
 assert(process.platform==='win32'?guard.status===0&&Number(guard.stdout.trim())===0:guard.status===1,'GPU lane occupied or process check failed');
 fs.writeFileSync(path.join(project,'scene.json'),JSON.stringify(scene(c)));const log=path.join(out,c.name+'.log'),dump=path.join(out,c.name+'.json');
 const r=await runPlayer(player,[project,'--headless','--validation','--tools',tools,'--cache',path.join(out,'cache'),'--width','32','--height','18','--frames','5','--dump-components',dump],{log,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl')},onProgress:console.log});assert.equal(r.status,0,'See '+log);
 const txt=fs.readFileSync(log,'utf8');assert.match(txt,/validation on/);const native=JSON.parse(/SGPU_RESULT (\{.*\})/.exec(txt)[1]);assert(native.ok);assert.equal(native.validation_errors,0);
 const state=JSON.parse(fs.readFileSync(dump,'utf8')).find(x=>x.type==='CacheProbe');assert(state);const dec=x=>new Float32Array(new Uint32Array([x]).buffer)[0];const errors=Object.fromEntries(['Position','Normal','Span','Weight'].map(k=>[k,dec(state[k+'ErrorBits'])]));results.push({name:c.name,state,errors});fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
 assert(state.Samples>100);assert.equal(state.Missing,0);assert.equal(state.Invalid,0);assert.equal(state.DisabledAccepted,0);assert(errors.Position<1e-6);assert(errors.Normal<1e-5);assert(errors.Span<1e-7);assert.equal(errors.Weight,0);console.log('PASS '+c.name+' '+JSON.stringify(errors));
}
assert.deepEqual(sourceHashes(),manifest.sourceHashes,'Source changed during the run.');
