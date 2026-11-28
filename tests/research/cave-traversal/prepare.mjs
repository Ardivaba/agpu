import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url)),island=path.resolve(root,'../../../examples/island-gs');
const original=Object.fromEntries(fs.readdirSync(path.join(island,'Code')).filter(n=>/\.(gs|glsl)$/.test(n)).map(n=>[n,fs.readFileSync(path.join(island,'Code',n),'utf8')]));
function method(source,signature){const start=source.indexOf(signature);if(start<0)throw Error(signature);const brace=source.indexOf('{',start);let d=1,e=brace+1;while(d&&e<source.length){if(source[e]==='{')d++;else if(source[e]==='}')d--;e++;}return{start,end:e,text:source.slice(start,e)};}
const oldDistance=method(original['CaveShelter.gs'],'public static float TraceDistance(');
const localDistance=oldDistance.text.replace('TraceDistance( CaveTrace trace, Vector3 islandPoint )','CanonicalDistance( CaveTrace trace, Vector3 p )').replace(/\n\t\tif \( trace.Count != 1 \)[\s\S]+?(?=\n\t\tfloat start = trace.Extent.x)/,'');
const canonical=`
	public static Vector3 CanonicalOrigin( CaveTrace trace, Vector3 point )
	{
		var delta = point - trace.Origin;
		var xz = new Vector2( delta.x, delta.z );
		var forward = trace.Forward;
		return new Vector3( dot( xz, new Vector2( -forward.y, forward.x ) ) * 6.9f / trace.Dimensions.x,
			delta.y * 4.05f / trace.Dimensions.y, (dot( xz, forward ) - trace.Dimensions.w) * 6.9f / trace.Dimensions.z - 3.5f );
	}
	public static Vector3 CanonicalDirection( CaveTrace trace, Vector3 direction )
	{
		var xz = new Vector2( direction.x, direction.z );
		var forward = trace.Forward;
		return new Vector3( dot( xz, new Vector2( -forward.y, forward.x ) ) * 6.9f / trace.Dimensions.x,
			direction.y * 4.05f / trace.Dimensions.y, dot( xz, forward ) * 6.9f / trace.Dimensions.z );
	}
	${localDistance}
`;
const sig='public float March( Grass grass, Vector3 ro, Vector3 rd, float t, float tmax, float withGrass )';
const oldMarch=method(original['Terrain.gs'],sig);
const guard='caveTrace.Count == 1 && !caveTrace.HasProfile && caveTrace.Extent.x >= -10.5f && caveTrace.Dimensions.x > 0f && caveTrace.Dimensions.y > 0f && caveTrace.Dimensions.z > 0f';
function march(step,ray){
 let m=oldMarch.text;
 if(step)m=m.replace('float tPrev = t;',`// Analytic cavity gradient <=1.074 in the bounded canonical domain; 0.9 < 1/1.074.\n\t\tbool fastInterior = ${guard};\n\t\tfloat tPrev = t;`)
 .replace('float d = caves ? MathF.Max( HeightDistance( p ), -CaveShelter.TraceDistance( caveTrace, p ) ) : HeightDistance( p );','float heightDistance = HeightDistance( p );\n\t\t\tfloat d = caves ? MathF.Max( heightDistance, -CaveShelter.TraceDistance( caveTrace, p ) ) : heightDistance;')
 .replace('d * 0.5f, 0.02f + t * 0.005f','d * (fastInterior && heightDistance < 0f ? 0.9f : 0.5f), 0.02f + t * 0.005f');
 if(ray)m=m.replace('float tPrev = t;',`bool canonicalRay = caveTrace.Count == 1 && !caveTrace.HasProfile;\n\t\tvar canonicalOrigin = new Vector3();\n\t\tvar canonicalDirection = new Vector3();\n\t\tif ( canonicalRay ) { canonicalOrigin = CaveShelter.CanonicalOrigin( caveTrace, ro ); canonicalDirection = CaveShelter.CanonicalDirection( caveTrace, rd ); }\n\t\tfloat tPrev = t;`)
 .replaceAll('CaveShelter.TraceDistance( caveTrace, p )','(canonicalRay ? CaveShelter.CanonicalDistance( caveTrace, canonicalOrigin + canonicalDirection * t ) : CaveShelter.TraceDistance( caveTrace, p ))')
 .replaceAll('CaveShelter.TraceDistance( caveTrace, q )','(canonicalRay ? CaveShelter.CanonicalDistance( caveTrace, canonicalOrigin + canonicalDirection * m ) : CaveShelter.TraceDistance( caveTrace, q ))');
 return m;
}
for(const [name,step,ray]of[['baseline',false,false],['step',true,false],['ray',false,true],['combined',true,true]]){
 const code=path.join(root,name,'Code');fs.mkdirSync(code,{recursive:true});
 for(const[n,src]of Object.entries(original)){
  let text=src;
  if(n==='CaveShelter.gs'&&ray)text=text.slice(0,oldDistance.end)+canonical+text.slice(oldDistance.end);
  if(n==='Terrain.gs')text=text.slice(0,oldMarch.start)+march(step,ray)+text.slice(oldMarch.end);
  fs.writeFileSync(path.join(code,n),text);
 }
 fs.writeFileSync(path.join(root,name,'hashes.json'),JSON.stringify(Object.fromEntries(fs.readdirSync(code).map(n=>[n,crypto.createHash('sha256').update(fs.readFileSync(path.join(code,n))).digest('hex')])),null,2));
}
const verify=path.join(root,'verify/Code');fs.mkdirSync(verify,{recursive:true});
for(const n of Object.keys(original)){
 let source=fs.readFileSync(path.join(root,'combined/Code',n),'utf8');
 if(n==='Terrain.gs'){
  const methods=[oldMarch.text.replace('March(','ReferenceMarch('),march(true,false).replace('March(','StepMarch('),march(false,true).replace('March(','RayMarch(')];
  methods.push(`public float FineMarch(Vector3 ro, Vector3 rd, float t, float tmax) {
    var trace=CaveShelter.PrepareTrace(); float previous=t;
    for(int i=0;i<50000;i++) {
      var p=ro+rd*t;float d=TraceSolidDistance(trace,p);
      if(d<=0f){float a=previous,b=t;for(int k=0;k<12;k++){float m=(a+b)*.5f;if(TraceSolidDistance(trace,ro+rd*m)<0f)b=m;else a=m;}return b;}
      previous=t;t+=.001f;if(t>tmax)return -1f;
    }
    return -2f;
  }`);
  source=source.replace(/}\s*$/,methods.join('\n')+'\n}\n');
 }
 source=source.replace(/"([^"\r\n]+\.(?:png|jpg|tga))"/gi,(_,n)=>`"${path.resolve(island,n).replaceAll('\\','/')}"`);
 fs.writeFileSync(path.join(verify,n),source);
}
console.log('Frozen baseline, step-only, canonical-ray-only, combined, and fine-oracle source fixtures:',root);
