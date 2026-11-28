// Actual-source normal-footprint/stencil regression. GPU execution requires an exclusively assigned lane.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..');
const option=name=>{const at=process.argv.indexOf(name);return at<0?undefined:process.argv[at+1];};
const source=path.resolve(option('--source')||path.join(repo,'examples/island-gs'));
const out=path.resolve(option('--out')||path.join(repo,'tests/out/terrain-normals',`run-${Date.now()}`));
const compiler=path.resolve(option('--compiler')||path.join(repo,'build/gsharp/gsc.exe'));
const player=path.resolve(option('--player')||path.join(repo,'build/sgpu-player.exe'));
const tools=path.join(repo,'.toolchain'),project=path.join(out,'project'),code=path.join(project,'Code');
fs.mkdirSync(code,{recursive:true});
const sources=new Map();
function read(file){if(!sources.has(file))sources.set(file,fs.readFileSync(path.join(source,'Code',file),'utf8'));return sources.get(file);}
function method(file,name){
 const s=read(file),match=new RegExp('(?:(?:public |private )(?:static )?|static )[A-Za-z0-9_<>]+ '+name+'\\([^\\r\\n]*').exec(s);assert(match,`${file}:${name}`);
 const start=match.index,open=s.indexOf('{',start),arrow=s.indexOf('=>',start),semi=s.indexOf(';',start);
 if(arrow>=0&&arrow<open)return s.slice(start,semi+1).replace(/^(?:private )?static /,'public static ');
 let depth=1,end=open+1;for(;depth&&end<s.length;end++){if(s[end]==='{')depth++;else if(s[end]==='}')depth--;}
 assert.equal(depth,0);return s.slice(start,end).replace(/^(?:private )?static /,'public static ');
}
const methods=(f,names)=>names.map(n=>method(f,n)).join('\n');
const constant=(file,name)=>{const found=new RegExp('\\b'+name+'\\s*=\\s*(\\d+)\\b').exec(read(file));assert(found,`${file}:${name}`);return Number(found[1]);};
const grid=constant('PlanetGlobeTerrain.gs','Grid'),globeSize=constant('PlanetGlobeTerrain.gs','Size'),geographyWidth=constant('PlanetGeography.gs','Width');
fs.writeFileSync(path.join(code,'PlanetGlobeTerrain.gs'),`using static Sandbox.Gpu.Glsl;
public sealed class PlanetGlobeTerrain : GpuComponent {
 public const int Grid=${grid}, Size=${globeSize};
 [State] public bool FixtureReady=true;
 public Vector4 Sample(Vector3 direction)=>new Vector4(PlanetGeography.Field(Scene.First<PlanetBody>().Height,direction),0f,0f,0f);
 ${methods('PlanetGlobeTerrain.gs',['Coordinates','Direction','TriangleCorner','NormalCellSpan','NormalFiltered'])}
}
`);
const patch=read('PlanetTerrainPatch.gs'),frameStart=patch.indexOf('public struct PlanetPatchFrame'),frameEnd=patch.indexOf('\n}',frameStart)+2;
fs.writeFileSync(path.join(code,'PlanetTerrainPatch.gs'),`using static Sandbox.Gpu.Glsl;
${patch.slice(frameStart,frameEnd)}
public static class PlanetTerrainPatch {
 ${patch.match(/public const [^;]+;/g).join('\n')}
 ${methods('PlanetTerrainPatch.gs',['LevelCount','LevelStep','LevelCells','ChartCenter','LevelCenter','ParentWeight','NormalCellSpan'])}
}
`);
fs.writeFileSync(path.join(code,'PlanetGeography.gs'),`using static Sandbox.Gpu.Glsl;
public struct PlanetGeographyQuery {public bool Cached;public float DetailBlend;public float Radius;public float HeightLimit;public bool LinearField;public bool Plateau;}
public sealed class PlanetBody : GpuComponent {[Property] public float Radius{get;set;}=536.894592f;[Property] public float Height{get;set;}=53.68946f;}
public static class PlanetGeography {
 public const int Width=${geographyWidth};
 public static float Field(float height,Vector3 direction)=>height*(.25f*sin(direction.x*27f+direction.y*9f)*cos(direction.z*31f)+.1f*sin(direction.x*11f-direction.y*5f+direction.z*21f));
 public static Vector4 CachedDirectionIn(PlanetGeographyQuery query,Vector3 direction)=>new Vector4(query.Plateau?query.HeightLimit:query.LinearField?query.HeightLimit*dot(direction,new Vector3(.4f,-.2f,.8f)):Field(query.HeightLimit,direction),0f,0f,0f);
 ${method('PlanetGeography.gs','NormalFilteredIn')}
}
`);
fs.copyFileSync(path.join(here,'Code/NormalProbe.gs'),path.join(code,'NormalProbe.gs'));
// The lattice/stitched helpers are pure geometry. Exclude the camera-dependent query and
// fragment resolver; the full-scene readback separately validates their native transport.
const meshNormals=read('PlanetMeshNormals.gs'),meshEnd=meshNormals.indexOf('\tpublic static float NearWeight(');
assert(meshEnd>0,'Expected the pure lattice helpers before NearWeight.');
fs.writeFileSync(path.join(code,'PlanetMeshNormals.gs'),meshNormals.slice(0,meshEnd)+'}\n');
fs.copyFileSync(path.join(here,'Code/MeshNormalProbe.gs'),path.join(code,'MeshNormalProbe.gs'));
fs.writeFileSync(path.join(project,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code'}}));
fs.writeFileSync(path.join(project,'scene.json'),JSON.stringify({schema:1,entities:[{id:1,components:[{type:'PlanetBody'},{type:'PlanetGlobeTerrain'},{type:'NormalProbe'},{type:'MeshNormalProbe'}]}]}));
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({source,grid,globeSize,geographyWidth,sources:Object.fromEntries([...sources].map(([k,v])=>[k,crypto.createHash('sha256').update(v).digest('hex')])),note:'Actual normal span/stencil and lattice/stitched helpers, extracting source dimensions and frame-aware levels. Both authored-home and aligned nonhome frames. Synthetic nonconstant, linear and plateau fields. Fine legacy oracle, basis-cut/pole continuity, atlas identification/corners, parent interpolation, tiny-body scaling and high-plateau precision. Packed mesh ownership belongs to terrainpatch; no full-scene motion or fragment-resolver acceptance here.'},null,2));
const compile=spawnSync(compiler,[code,'--out',path.join(out,'compiled'),'--project',project],{windowsHide:true,encoding:'utf8',timeout:120000});
fs.writeFileSync(path.join(out,'compile.log'),(compile.stdout||'')+(compile.stderr||''));assert.equal(compile.status,0,'See '+path.join(out,'compile.log'));
if(process.argv.includes('--prepare-only')){console.log('CPU normal fixture prepared, no GPU work: '+out);process.exit(0);}
const guard=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});
assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU lane occupied.');
const log=path.join(out,'run.log'),dump=path.join(out,'state.json');
const run=await runPlayer(player,[project,'--headless','--validation','--tools',tools,'--cache',path.join(out,'cache'),'--width','32','--height','18','--frames','3','--dump-components',dump],{log,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl')},onProgress:console.log});
assert.equal(run.status,0,'See '+log);const text=fs.readFileSync(log,'utf8');assert.match(text,/validation on/);
const native=JSON.parse(/SGPU_RESULT (\{.*\})/.exec(text)[1]);assert.equal(native.validation_errors,0);assert.equal(native.ok,true);
const components=JSON.parse(fs.readFileSync(dump,'utf8'));
const state=components.find(x=>x.type==='NormalProbe'),mesh=components.find(x=>x.type==='MeshNormalProbe');assert(state&&mesh);
const decode=x=>new Float32Array(new Uint32Array([x]).buffer)[0];
const errors=Object.fromEntries(['Fine','ActiveFine','InactiveFine','Latitude','Pole','AtlasSpan','AtlasNormal','ParentSpan','ParentNormal','Analytic','Unit'].map(k=>[k,decode(state[k+'ErrorBits'])]));
const meshErrors=Object.fromEntries(['Unit','Atlas','Corner','Scale','Parent','Analytic','Plateau','PlateauScale'].map(k=>[k,decode(mesh[k+'ErrorBits'])]));
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({state,errors,mesh,meshErrors,validationErrors:native.validation_errors},null,2));
assert.equal(state.Samples,1024);assert.equal(state.Invalid,0);assert.equal(state.ParentChecks,1024);
assert.equal(state.HomeChecks,512);assert.equal(state.AlignedChecks,512);
assert(errors.Fine<.000001,'Cache-scale normals must match the legacy formula within float evaluation precision.');
assert(errors.Latitude<.003,'Widened stencil introduced a visible latitude basis cut.');
assert(errors.Pole<.003,'Widened stencil introduced a pole cut.');
assert(errors.AtlasSpan<.00001&&errors.AtlasNormal<.0001,'Identified atlas edges disagree.');
assert.equal(errors.ParentSpan,0,'Fine boundary metadata must match the exact interpolated parent edge.');
assert.equal(errors.ParentNormal,0,'Fine/parent normals must agree with the same edge footprint.');
assert(errors.Analytic<.006,'Wide stencil must recover the gradient of a nonconstant analytic spherical height field.');
assert(errors.Unit<.000001,'Normal must be finite and unit length.');
assert.equal(mesh.Samples,1024);assert.equal(mesh.Invalid,0);assert.equal(mesh.AnalyticChecks,512);
assert(meshErrors.Unit<.00001,'Lattice normals must remain finite and unit length.');
assert(meshErrors.Atlas<.001&&meshErrors.Corner<.001,'Identified atlas edges/corners must agree within GPU float precision.');
assert(meshErrors.Scale<.001&&meshErrors.PlateauScale<.001,'Normal orientation must survive tiny-body scaling.');
assert(meshErrors.Parent<.000005,'Raw midpoint interpolation must agree with the parent edge.');
assert(meshErrors.Analytic<.01&&meshErrors.Plateau<.01,'The displayed lattice must recover nonconstant gradients and high plateaus.');
console.log('PASS actual-source terrain normals '+JSON.stringify({errors,meshErrors}));console.log(out);
