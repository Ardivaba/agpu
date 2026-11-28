// Actual authored geology through production cache sampling, mesh ownership and projection.
// --prepare-only is CPU-only. GPU execution requires the exclusive lane.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..');
const option=name=>{const at=process.argv.indexOf(name);return at<0?undefined:process.argv[at+1];};
const source=path.resolve(option('--source')||path.join(repo,'examples/island-gs/Code'));
const out=path.resolve(option('--out')||path.join(repo,'tests/out/terrain-geology-motion',`run-${Date.now()}`));
const project=path.join(out,'project'),code=path.join(project,'Code'),compiler=path.resolve(option('--compiler')||path.join(repo,'build/gsharp/gsc.exe'));
const player=path.resolve(option('--player')||path.join(repo,'build/sgpu-player.exe')),tools=path.join(repo,'.toolchain');
const sources=new Map();
function read(file){if(!sources.has(file))sources.set(file,fs.readFileSync(path.join(source,file),'utf8'));return sources.get(file);}
function method(file,name){const s=read(file),match=new RegExp('(?:(?:public |private )(?:static )?|static )[A-Za-z0-9_<>]+ '+name+'\\([^\\r\\n]*').exec(s);assert(match,file+':'+name);const start=match.index,open=s.indexOf('{',start),arrow=s.indexOf('=>',start),semi=s.indexOf(';',start);if(arrow>=0&&arrow<open)return s.slice(start,semi+1).replace(/^(?:private )?static /,'public static ');let depth=1,end=open+1;for(;depth;end++){assert(end<s.length);if(s[end]==='{')depth++;if(s[end]==='}')depth--;}return s.slice(start,end).replace(/^(?:private )?static /,'public static ');}
const methods=(file,names)=>names.map(n=>method(file,n)).join('\n');
function struct(file,name){const s=read(file),start=s.indexOf('public struct '+name),end=s.indexOf('\n}',start);assert(start>=0&&end>start);return s.slice(start,end+2);}
const GRID=Number(/Grid\s*=\s*(\d+)/.exec(read('PlanetGlobeTerrain.gs'))[1]),WIDTH=Number(/Width\s*=\s*(\d+)/.exec(read('PlanetGeography.gs'))[1]);
const legacy=!read('PlanetTerrainPatch.gs').includes('LevelCount(')&&!read('PlanetTerrainPatch.gs').includes('LevelCount( ');
const sceneSource=JSON.parse(fs.readFileSync(path.join(repo,'examples/island-gs/scene.json'),'utf8'));
function body(name){const e=sceneSource.entities.find(e=>name==='Earth'?e.components?.some(c=>c.type==='PlanetBody'&&c.Home):e.name===name),b=e.components.find(c=>c.type==='PlanetBody');return{name,radius:b.Radius,heightLimit:name==='Earth'?120:Math.min(120,b.Radius*Math.max(b.Relief,.1)),kind:b.Kind,style:b.MaterialStyle,seed:b.Seed,home:!!b.Home};}
const gany=body('Ganymede'),earth=body('Earth');
const cases=[{name:'ganymede-near-fissure',body:gany,uv:[52.70413/124,36.74031/124],stableDistance:80},{name:'ganymede-mid-fissure',body:gany,uv:[68.97355/124,76.94186/124],stableDistance:80}];
function homeSite(name,x,z){const r=earth.radius,len=Math.hypot(x,z),n=[x/len*Math.sin(len/r),Math.cos(len/r),z/len*Math.sin(len/r)],sum=n.reduce((a,b)=>a+Math.abs(b),0);return{name,body:earth,uv:[n[0]/sum*.5+.5,n[2]/sum*.5+.5],stableDistance:35};}
cases.push(homeSite('home-approach',18,39));
if(process.argv.includes('--all'))cases.push({name:'ganymede-traverse-fissure',body:gany,uv:[36.43471/124,84.98217/124],stableDistance:80},{name:'mars-steep',body:body('Mars'),uv:[36.43471/124,52.82093/124],stableDistance:80},{name:'titan-dunes',body:body('Titan'),uv:[85.24297/124,44.78062/124],stableDistance:80},homeSite('home-embankment',30,28),homeSite('home-ridge',-45,-12));
const scene=(c,moving)=>({schema:1,entities:[{id:1,components:[{type:'PlanetBody',Radius:c.body.radius,Height:c.body.heightLimit,Kind:c.body.kind,Seed:c.body.seed,MaterialStyle:c.body.style,Home:c.body.home},{type:'PlanetGlobeTerrain'}]},{id:2,components:[{type:'PlanetGeography'}]},{id:3,components:[{type:'MotionProbe',FocusGrid:c.uv.map(x=>x*GRID),MoveProjection:moving}]}]});
if(!process.argv.includes('--run-only')){
 fs.mkdirSync(code,{recursive:true});for(const f of fs.readdirSync(code))if(f.endsWith('.gs'))fs.unlinkSync(path.join(code,f));
 const patchMethods=['FrameIn','LevelStep','LevelCells','VertexLevel','CellIndex','ChartCenter','LevelCenter','InsideLevel','FoldGridPoint','CoversLevel','ContainsGlobeUv','TriangleUv','TriangleOwned','ParentWeight','StitchPointIn','VertexPointIn'];
 if(!legacy)patchMethods.push('LevelCount','LevelStart','Region','DecodeCell','OwnsCellIn');
 let patch=struct('PlanetTerrainPatch.gs','PlanetPatchFrame')+'\npublic static class PlanetTerrainPatch{'+read('PlanetTerrainPatch.gs').match(/public const [^;]+;/g).join('\n')+'\n'+methods('PlanetTerrainPatch.gs',patchMethods)+'}';
 if(legacy){
  patch=patch.replace('public bool WithinRange;','public bool WithinRange; public bool Aligned;');
  for(const name of['LevelStep','LevelCells'])patch=patch.replace(name+'( int level )',name+'( PlanetPatchFrame frame, int level )').replaceAll(name+'( level )',name+'( frame, level )');
  patch=patch.replace('VertexLevel( uint index )','VertexLevel( PlanetPatchFrame frame, uint index )').replaceAll('VertexLevel( index )','VertexLevel( frame, index )');
  patch=patch.replace('CellIndex( int chart, int level, Vector2 cell )','CellIndex( PlanetPatchFrame frame, int chart, int level, Vector2 cell )');
  patch=patch.replace('public static class PlanetTerrainPatch{','public static class PlanetTerrainPatch{public static int LevelCount(PlanetPatchFrame frame)=>Levels;');
 }
 fs.writeFileSync(path.join(code,'PlanetTerrainPatch.gs'),'using static Sandbox.Gpu.Glsl;\n'+patch);
 fs.writeFileSync(path.join(code,'PlanetGlobeTerrain.gs'),`using static Sandbox.Gpu.Glsl;
 public sealed class PlanetGlobeTerrain:GpuComponent{public const int Grid=${GRID}; [State] public bool FixtureReady=true;
 public Vector4 Sample(Vector3 n)=>PlanetGeography.SampleCachedDirection(GameObject.Get<PlanetBody>(),n);
 ${methods('PlanetGlobeTerrain.gs',['Coordinates','Direction','TriangleCorner','TriangleUv','TriangleVisibleIn','VertexPointIn'])}}
 `);
 fs.writeFileSync(path.join(code,'PlanetSpace.gs'),`using static Sandbox.Gpu.Glsl;
 ${struct('PlanetSpace.gs','PlanetFrame')}
 public static class PlanetSpace{public static PlanetBody ActiveBody()=>Scene.First<PlanetBody>();
 ${methods('PlanetSpace.gs',['CanonicalFromChartIn','ChartFromCanonicalIn','FrameVector','CanonicalVector','ObserverChart','CanonicalToWorldRigidIn','WorldToCanonicalRigidIn','CanonicalToWorldIn','WorldToCanonicalIn','BodyRelativeToWorldIn','WorldToBodyRelativeIn','ToWorldIn','ToLocalIn','ToWorldAt','ToLocalAt'])}}
 public static class Isl{public const float Inch=.0254f;
 ${methods('Isl.gs',['FromSbox','ToSbox','Hash12','Noise','Fbm','Height'])}}
 `);
 const surface=legacy?'public static float SurfaceHeightIn(PlanetGeographyQuery q,Vector3 d)=>CachedDirectionIn(q,d).x;':method('PlanetGeography.gs','SurfaceHeightIn');
 fs.writeFileSync(path.join(code,'Dependencies.gs'),`using static Sandbox.Gpu.Glsl;
 public struct PlanetGeographyQuery{public bool RenderReady;public bool Home;public float Radius;public PlanetBody Body;}
 [Order(-20)] public sealed class PlanetGeography:GpuComponent{
 public const int Width=${WIDTH};
 [Property,Filter("linear"),Wrap("clamp")] public Texture Map{get;set;}="image:motion-geology:${WIDTH}x${WIDTH}";
 [Property,Filter("linear"),Wrap("clamp")] public Texture HomeMap{get;set;}="image:motion-home:2048x2048";
 [Local] int BakeCount;[Local] int FrameCount;
 public PlanetGeographyQuery PrepareQuery(){var q=new PlanetGeographyQuery();q.RenderReady=FrameCount>1;q.Body=Scene.First<PlanetBody>();q.Home=q.Body.Home;q.Radius=q.Body.SafeRadius();return q;}
 protected override void OnUpdate(){BakeCount=FrameCount++==0?Width*Width:0;}
 ${methods('PlanetGeography.gs',['Corner','Noise','SampleDirectionIn'])}
 ${surface}
 public static Vector4 CachedDirectionIn(PlanetGeographyQuery q,Vector3 n)=>SampleCachedDirection(q.Body,n);
 [Kernel(Threads=Width*Width,Local=128,Stage=KernelStage.Frame,Count=nameof(BakeCount))] void Bake(uint id){
 var body=Scene.First<PlanetBody>();
 if(body.Home){if(id<2048u*2048u){int hx=(int)(id%2048u),hy=(int)(id/2048u);var p=(new Vector2(hx+.5f,hy+.5f)/2048f-.5f)*640f;HomeMap.Store(new Vector2Int(hx,hy),new Vector4(Isl.Height(p),.65f,0f,0f));}return;}
 int x=(int)(id%Width),y=(int)(id/Width);var n=PlanetGlobeTerrain.Direction((new Vector2(x,y)-1f)/(Width-3f));
 Map.Store(new Vector2Int(x,y),PlanetGeology.Field(n,body.Seed,body.Kind,body.MaterialStyle,body.Height));}
 public static Vector4 SampleCachedDirection(PlanetBody body,Vector3 n){var owner=Scene.First<PlanetGeography>();
 if(body.Home){var p=PlanetSpace.ToLocalAt(n*body.Radius-new Vector3(0f,body.Radius,0f),body.Radius);return owner.HomeMap.SampleLinear(new Vector2(p.x,p.z)/640f+.5f);}return SampleDirectionIn(owner.Map,n);}}
 public sealed class PlanetBody:GpuComponent{
 [Property] public float Radius{get;set;}[Property] public float Height{get;set;}[Property] public int Kind{get;set;}
 [Property] public int Seed{get;set;}[Property] public int MaterialStyle{get;set;}[Property] public bool Home{get;set;}[Property] public Vector3 Center{get;set;}
 public bool HasSurface=>Kind>=0&&Kind<=2;public bool HasOcean=>Kind==0;public float SafeRadius()=>max(Radius,.1f);public float SurfaceHeightLimit=>Height;}
 `);
 fs.writeFileSync(path.join(code,'PlanetGeology.gs'),read('PlanetGeology.gs'));
 let probe=fs.readFileSync(path.join(here,'Code/MotionProbe.gs'),'utf8').replace('[State] public uint Samples;','[State] public int TestLevels;\n [State] public uint Samples;').replace('Work = Frames++ == 2 ? 24 : 0;','Work = Frames++ == 2 ? 24 : 0; TestLevels=PlanetTerrainPatch.LevelCount(Layout());');fs.writeFileSync(path.join(code,'MotionProbe.gs'),probe);
 fs.writeFileSync(path.join(project,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code'}}));fs.writeFileSync(path.join(project,'scene.json'),JSON.stringify(scene(cases[0],false)));
 const compile=spawnSync(compiler,[code,'--out',path.join(out,'compiled'),'--project',project],{windowsHide:true,encoding:'utf8'});fs.writeFileSync(path.join(out,'gsc.log'),(compile.stdout||'')+(compile.stderr||''));assert.equal(compile.status,0,'See '+path.join(out,'gsc.log'));
 fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({source,GRID,WIDTH,legacy,cases,sources:Object.fromEntries([...sources].map(([f,s])=>[f,crypto.createHash('sha256').update(s).digest('hex')]))},null,2));
}
if(process.argv.includes('--run-only')){
 const manifest=JSON.parse(fs.readFileSync(path.join(out,'manifest.json'),'utf8'));
 assert.equal(GRID,manifest.GRID);assert.equal(WIDTH,manifest.WIDTH);
 assert.deepEqual(cases,manifest.cases,'Use the same --all selection and body parameters as preparation.');
 for(const [file,hash]of Object.entries(manifest.sources))assert.equal(crypto.createHash('sha256').update(read(file)).digest('hex'),hash,'Prepared source changed: '+file);
}
if(process.argv.includes('--prepare-only')){console.log('CPU prepared actual-source geology motion fixture: '+out);process.exit(0);}
const results=[];
for(const c of cases)for(const moving of[false,true]){
 const guard=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});assert.equal(Number(guard.stdout.trim()),0,'GPU lane occupied');
 fs.writeFileSync(path.join(project,'scene.json'),JSON.stringify(scene(c,moving)));const name=c.name+(moving?'-moving':'-fixed'),log=path.join(out,name+'.log'),dump=path.join(out,name+'.json');
 const run=await runPlayer(player,[project,'--headless','--validation','--tools',tools,'--cache',path.join(out,'cache'),'--width','32','--height','18','--frames','4','--dump-components',dump],{log,env:{...process.env,SGPU_GSC:compiler,SGPU_COMPILE_TRACE:'1',VK_ADD_LAYER_PATH:path.join(tools,'vvl')},onProgress:console.log});
 const text=fs.readFileSync(log,'utf8');assert.equal(run.status,0,text.slice(-5000));assert(!/\[error\]/i.test(text),text.slice(-5000));const native=JSON.parse(/SGPU_RESULT (\{.*\})/.exec(text)[1]);assert(native.ok);assert.equal(native.validation_errors,0);
 const state=JSON.parse(fs.readFileSync(dump,'utf8')).find(x=>x.type==='MotionProbe');assert(state);for(const key of['Missing','Invalid','NearMissing','NearInvalid','SnapMissing','DistanceMissing','DistanceInvalid'])assert.equal(state[key],0,key);
 assert.equal(state.Samples,408);assert.equal(state.NearSamples,state.TestLevels*297);assert.equal(state.SnapSamples,state.TestLevels*12);assert.equal(state.DistanceSamples,2328);
 const modes=[0,1,2].map(mode=>{const samples=state.FixedSamples.slice(mode*8*97,(mode+1)*8*97).filter(s=>s[0]>0&&s[0]<=c.stableDistance);assert(samples.length>=20);return{mode,samples:samples.length,range:Math.max(...samples.map(s=>s[1]))-Math.min(...samples.map(s=>s[1])),physicsError:Math.max(...samples.map(s=>Math.abs(s[1]-s[2])))};});
 results.push({name,body:c.body,stableDistance:c.stableDistance,modes,state});fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
 // Fixed projection isolates topology. Moving projection adds raster interpolation/float error.
 // These bounds are intentionally far below the old 0.19 to 2.68 m sharp-field near motion.
 for(const m of modes){assert(m.range<=(moving?.02:.001),name+' motion '+JSON.stringify(m));assert(m.physicsError<=.025,name+' render/physics '+JSON.stringify(m));}
 console.log('PASS '+name+' '+JSON.stringify(modes));
}
console.log('PASS actual-source geology motion: '+out);
