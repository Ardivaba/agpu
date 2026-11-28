// Execute the actual G# cache-key and lamp methods as C#, with a deterministic analytic visibility oracle.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../../..');
const out=path.join(repo,'tests/out/holy-grain/lamp-cache-proof');
const source=fs.readFileSync(path.join(repo,'experiments/holy-grain/WorldZHolyGrain.gs'),'utf8');
function extract(text,name){const start=text.search(new RegExp('(?:public\\s+)?(?:static\\s+)?(?:void|bool|Vector3)\\s+'+name+'\\s*\\('));assert(start>=0,name);
 const open=text.indexOf('{',start),arrow=text.indexOf('=>',start),semi=text.indexOf(';',start);if(arrow>=0&&arrow<semi&&(open<0||arrow<open))return text.slice(start,semi+1);
 let depth=1,end=open+1;while(depth){assert(end<text.length);if(text[end]==='{')depth++;if(text[end]==='}')depth--;end++;}return text.slice(start,end);}
const key=extract(source,'RefreshLampKey'),same=extract(source,'SameLampEndpoint'),lamp=extract(source,'LampIrradiance');
const relight=extract(source,'Relight'),reset=relight.slice(relight.indexOf('if ( LampEpochs[id]'),relight.indexOf('var geom = Geometry[id]'));
// Uncached reference independently reads the current lamp endpoints. It deliberately has no cache key,
// generation/epoch lookup, or stored endpoint dependency, so a stale key cannot make both paths agree.
const reference=`Vector3 ReferenceLampIrradiance(PlanetGeographyQuery query,Vector3 p,Vector3 normal) {
 var lights=Scene.First<WorldVehicleLights>();if(!lights.IsValid()||lights.Brightness<=0f)return Vector3.Zero;
 var origin=lights.LightPosition-Body.Center;var sum=Vector3.Zero;float reach=max(lights.Reach,1f);
 for(int lamp=0;lamp<2;lamp++){
  var point=origin+lights.Side*(lamp==0?-1f:1f);var delta=point-p;float d2=dot(delta,delta);
  if(d2>=reach*reach)continue;var direction=delta/sqrt(max(d2,0.0001f));
  float cone=smoothstep(0.8f,0.94f,dot(-direction,lights.Forward));float cosine=max(dot(normal,direction),0f);
  if(cone*cosine<=0f)continue;
  if(!Visible(query,p+normal*max(Cell*0.12f,GrainRadius*0.00003f),point,2))continue;
  float window=1f-d2/(reach*reach);
  sum+=lights.Tint.Rgb*(lights.Brightness*max(lights.Power,0f)*cone*cosine*window*window/(36f+d2));
 }
 return sum;
}`;
assert(reset.includes('!ReuseLampVisibility'));
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'Proof.csproj'),'<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><EnableDefaultCompileItems>false</EnableDefaultCompileItems><CheckForOverflowUnderflow>false</CheckForOverflowUnderflow></PropertyGroup><ItemGroup><Compile Include="Proof.cs" /></ItemGroup></Project>');
const program=`using System;using static Ops;
public struct Vector3 {
 public float x,y,z;public Vector3(float a,float b,float c){x=a;y=b;z=c;} public static Vector3 Zero=>new Vector3();
 public static Vector3 operator+(Vector3 a,Vector3 b)=>new Vector3(a.x+b.x,a.y+b.y,a.z+b.z);
 public static Vector3 operator-(Vector3 a,Vector3 b)=>new Vector3(a.x-b.x,a.y-b.y,a.z-b.z);
 public static Vector3 operator-(Vector3 a)=>new Vector3(-a.x,-a.y,-a.z);
 public static Vector3 operator*(Vector3 a,float b)=>new Vector3(a.x*b,a.y*b,a.z*b);
 public static Vector3 operator/(Vector3 a,float b)=>new Vector3(a.x/b,a.y/b,a.z/b);
}
public struct Color {public Vector3 Rgb;}
public static class Ops {
 public static float max(float a,float b)=>MathF.Max(a,b);public static float sqrt(float a)=>MathF.Sqrt(a);
 public static float dot(Vector3 a,Vector3 b)=>a.x*b.x+a.y*b.y+a.z*b.z;
 public static float smoothstep(float a,float b,float x){float t=Math.Clamp((x-a)/(b-a),0f,1f);return t*t*(3f-2f*t);}
 public static Vector3 Normal(Vector3 a)=>a/sqrt(dot(a,a));
 public static void Check(bool pass,string message){if(!pass)throw new Exception(message);}
}
public class PlanetBody {public Vector3 Center;public int BodyId=1;}
public struct PlanetGeographyQuery {public int Geometry;}
public class WorldVehicleLights {
 public bool Valid=true;public float Brightness=1,Reach=24,Power=2200;
 public Vector3 LightPosition=new Vector3(0,4,0),Side=new Vector3(1,0,0),Forward=new Vector3(0,-1,0);
 public Color Tint=new Color{Rgb=new Vector3(.82f,.91f,1f)};public bool IsValid()=>Valid;
}
public static class Scene {public static WorldVehicleLights Lights=new WorldVehicleLights();public static T First<T>() where T:class=>Lights as T;}
public class Subject {
 public uint[] LampEpochs=new uint[64],LampVisibilityBits=new uint[64];public uint LampEpoch;
 public bool LampKeyValid,ReuseLampVisibility=true;public int LampKeyBodyId,LampKeyGeneration,Generation=1;
 public Vector3 LampEndpoint0,LampEndpoint1;public float Cell=1,GrainRadius=100;public PlanetBody Body=new PlanetBody();
 public long Rays;
 bool Visible(PlanetGeographyQuery query,Vector3 a,Vector3 b,int kind){Rays++;
  // Independent thin vertical blocker. Geometry generations can move it while light endpoints stay fixed.
  float plane=(query.Geometry%3-1)*.3f;float denominator=b.x-a.x;
  if(MathF.Abs(denominator)<1e-8f)return true;
  float t=(plane-a.x)/denominator;float y=a.y+(b.y-a.y)*t,z=a.z+(b.z-a.z)*t;
  return !(t>0f&&t<1f&&y>0f&&y<3f&&MathF.Abs(z)<2.3f);
 }
 ${same}
 ${key}
 ${lamp}
 ${reference}
 public void Refresh(){RefreshLampKey(Body);}
 public Vector3 Cached(uint id,Vector3 p,Vector3 n){${reset}return LampIrradiance(new PlanetGeographyQuery{Geometry=Generation},id,p,n);}
 public Vector3 Reference(Vector3 p,Vector3 n)=>ReferenceLampIrradiance(new PlanetGeographyQuery{Geometry=Generation},p,n);
 public void Geometry(){Array.Clear(LampEpochs);Array.Clear(LampVisibilityBits);Generation++;}
}
public static class Program {
 static int checks;static float maximum;
 static void Equal(Vector3 a,Vector3 b){foreach(float d in new[]{MathF.Abs(a.x-b.x),MathF.Abs(a.y-b.y),MathF.Abs(a.z-b.z)}){Check(float.IsFinite(d)&&d<1e-6f,"irradiance changed");maximum=MathF.Max(maximum,d);checks++;}}
 public static void Main(){
  var subject=new Subject();var light=Scene.Lights;var random=new Random(67390);long cached=0,reference=0;int tinyMoves=0,geometryChanges=0,wraps=0,rebases=0;
  for(int frame=0;frame<360;frame++){
   if(frame%31==0){subject.Geometry();geometryChanges++;}
   if(frame%19==0)light.LightPosition=subject.Body.Center+new Vector3((float)random.NextDouble()*4-2,4,(float)random.NextDouble()*4-2);
   if(frame%23==0){light.Side.x=MathF.BitIncrement(light.Side.x);tinyMoves++;}
   if(frame%13==0)light.Forward=Normal(new Vector3((float)random.NextDouble()-.5f,frame%26==0?-1:1,(float)random.NextDouble()-.5f));
   if(frame%11==0)light.Reach=frame%22==0?24:2;
   light.Brightness=frame%17<3?0:(frame%7+1)*.13f;light.Power=frame%29==0?0:2200;
   light.Tint=new Color{Rgb=new Vector3(frame%9*.1f,frame%7*.2f,frame%5*.3f)};
   light.Valid=frame%47!=0;
   if(frame==150||frame==170){subject.LampEpoch=uint.MaxValue;light.LightPosition.x=MathF.BitIncrement(light.LightPosition.x);wraps++;}
   if(frame==90||frame==250){var shift=new Vector3(32,-64,16);subject.Body.Center+=shift;light.LightPosition+=shift;rebases++;}
   if(frame==200){subject.Body.BodyId++;subject.Geometry();geometryChanges++;}
   subject.Refresh();
   for(uint id=0;id<64;id++){
    var p=new Vector3((id%8)*.8f-2.8f,0,(id/8)*.8f-2.8f);var n=new Vector3(0,1,0);
    long before=subject.Rays;var actual=subject.Cached(id,p,n);cached+=subject.Rays-before;
    before=subject.Rays;var expected=subject.Reference(p,n);reference+=subject.Rays-before;Equal(actual,expected);
   }
  }
  Check(cached<reference,"cache never reused visibility");
  // No motion approximation: a one-binary32-ULP endpoint change must alter the key.
  light.Valid=true;subject.Refresh();uint epoch=subject.LampEpoch;light.LightPosition.z=MathF.BitIncrement(light.LightPosition.z);subject.Refresh();Check(epoch!=subject.LampEpoch,"tiny endpoint movement reused old key");
  // Rotating the cone is not a geometry change and must not invalidate known rays.
  epoch=subject.LampEpoch;light.Forward=new Vector3(1,0,0);subject.Refresh();Check(epoch==subject.LampEpoch,"direction unnecessarily changed visibility key");
  // Explicitly cold outside-cone/outside-range paths must remain unknown until a later contribution.
  subject.Geometry();light.LightPosition=subject.Body.Center+new Vector3(0,4,0);light.Side=new Vector3(1,0,0);light.Brightness=1;light.Reach=24;
  light.Forward=new Vector3(0,1,0);subject.Refresh();var point=new Vector3(0,0,0);var normal=new Vector3(0,1,0);
  subject.Cached(0,point,normal);Check(subject.LampVisibilityBits[0]==0,"outside-cone cached a false result");
  light.Forward=new Vector3(0,-1,0);light.Reach=1;subject.Refresh();subject.Cached(0,point,normal);Check(subject.LampVisibilityBits[0]==0,"outside-range cached a false result");
  light.Reach=24;subject.Refresh();Equal(subject.Cached(0,point,normal),subject.Reference(point,normal));Check((subject.LampVisibilityBits[0]&5u)==5u,"newly contributing lamps were not traced");
  // Backfaces also stay unknown; the actual geometry rebuild resets its cache before changing normals.
  subject.Geometry();subject.Refresh();subject.Cached(0,point,new Vector3(0,-1,0));Check(subject.LampVisibilityBits[0]==0,"backface cached a false result");
  subject.Geometry();subject.Refresh();Equal(subject.Cached(0,point,normal),subject.Reference(point,normal));
  subject.ReuseLampVisibility=false;long beforeBypass=subject.Rays;subject.Cached(0,point,normal);subject.Cached(0,point,normal);Check(subject.Rays-beforeBypass==4,"bypass failed to retrace both lamps");
  Console.WriteLine("LAMP_CACHE_PASS "+System.Text.Json.JsonSerializer.Serialize(new{checks,maxError=maximum,cachedRays=cached,referenceRays=reference,tinyMoves,geometryChanges,wraps,rebases}));
 }
}
`;
fs.writeFileSync(path.join(out,'Proof.cs'),program);
if(process.argv.includes('--prepare-only')){console.log('Prepared CPU lamp-cache fixture: '+out);process.exit(0);}
const localSdk=path.join(repo,'sgpu/.tools/dotnet/dotnet.exe');
const sdk=process.env.DOTNET_EXE||(fs.existsSync(localSdk)?localSdk:'dotnet');
const run=spawnSync(sdk,['run','--project',path.join(out,'Proof.csproj'),'--configuration','Release'],{cwd:repo,windowsHide:true,encoding:'utf8',timeout:120000});
fs.writeFileSync(path.join(out,'run.log'),run.stdout+run.stderr);process.stdout.write(run.stdout||'');process.stderr.write(run.stderr||'');assert.equal(run.status,0,'See run.log');
const result=JSON.parse(/LAMP_CACHE_PASS (\{.*\})/.exec(run.stdout)[1]);
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({sourceSha256:crypto.createHash('sha256').update(source).digest('hex'),...result,
 qualification:'Actual cache-key, lamp-irradiance and reset methods executed as C# against an uncached lamp reference, with analytic visibility; does not prove terrain-ray math, GPU synchronization or moving-flight performance.'},null,2));
