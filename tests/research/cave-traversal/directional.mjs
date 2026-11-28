import fs from 'node:fs';import path from'node:path';import{fileURLToPath}from'node:url';
const root=path.dirname(fileURLToPath(import.meta.url)),out=path.join(root,'directional/Code');fs.mkdirSync(out,{recursive:true});
function method(source,sig){const start=source.indexOf(sig),b=source.indexOf('{',start);let d=1,e=b+1;while(d&&e<source.length){if(source[e]==='{')d++;else if(source[e]==='}')d--;e++;}return{start,end:e,text:source.slice(start,e),body:source.slice(b+1,e-1)};}
for(const n of fs.readdirSync(path.join(root,'combined/Code'))){let s=fs.readFileSync(path.join(root,'combined/Code',n),'utf8');
 if(n==='CaveShelter.gs'){
  const shape=method(s,'static float ShapeDistance(').body.replace(/\n\t\treturn MathF.Max\( MathF.Max\( sides, back \), floor \);\s*$/,'');
  const old=method(s,'public static float CanonicalDistance(');
  let query=old.text.replace('float CanonicalDistance( CaveTrace trace, Vector3 p )','Vector2 CanonicalQuery( CaveTrace trace, Vector3 p, Vector4 directionalBounds )')
   .replace('return MathF.Min( 100000f, bounds * scale * 0.2f );','return new Vector2( MathF.Min( 100000f, bounds * scale * 0.2f ), 0f );')
   .replace(/\n\t\tfloat shape =[\s\S]+?(?=\n\t})/,shape+'\n\t\tfloat shape = MathF.Max( MathF.Max( sides, back ), floor );\n\t\tfloat step = MathF.Min( MathF.Min( -sides / directionalBounds.x, -back / directionalBounds.y ), MathF.Min( -floor / directionalBounds.z, -entrance / directionalBounds.w ) );\n\t\treturn new Vector2( MathF.Min( 100000f, MathF.Max( shape, entrance ) * scale ), step );');
  const b=`public static Vector4 DirectionalBounds( Vector3 d ) {
   var a=abs(d);
   return max(new Vector4(.69f*d.Length,.45f*(1.958f*a.x+.9245f*a.y+a.z),.8f*(.07395f*a.x+a.y+.125058f*a.z),.8f*a.z),new Vector4(.00000001f));
  }`;
  s=s.slice(0,old.end)+'\n'+query+'\n'+b+s.slice(old.end);
 }
 if(n==='Terrain.gs'){
  s=s.replace('float tPrev = t;','var directionalBounds = CaveShelter.DirectionalBounds( canonicalDirection );\n\t\tfloat tPrev = t;');
  const begin='float d = caves ? MathF.Max( heightDistance, -';const p=s.indexOf(begin),e=s.indexOf(';',p)+1;
  if(p<0)throw Error('Missing prepared trace');
  s=s.slice(0,p)+`var caveDistance = new Vector2();
			if ( caves ) caveDistance = fastInterior ? CaveShelter.CanonicalQuery( caveTrace, canonicalOrigin + canonicalDirection * t, directionalBounds ) : new Vector2( canonicalRay ? CaveShelter.CanonicalDistance( caveTrace, canonicalOrigin + canonicalDirection * t ) : CaveShelter.TraceDistance( caveTrace, p ), 0f );
			float d = caves ? MathF.Max( heightDistance, -caveDistance.x ) : heightDistance;`+s.slice(e);
  s=s.replace('t += MathF.Max( d * (fastInterior && heightDistance < 0f ? 0.9f : 0.5f), 0.02f + t * 0.005f );',`float advance = fastInterior && heightDistance < 0f ? .9f * caveDistance.y : MathF.Max( d * .5f, .02f + t * .005f );
			if ( t + advance <= t ) return t;
			t += advance;`);
 }
 fs.writeFileSync(path.join(out,n),s);
}
const verify=path.join(root,'verify-directional/Code');fs.mkdirSync(verify,{recursive:true});
const oldVerify=fs.readFileSync(path.join(root,'verify/Code/Terrain.gs'),'utf8');
const reference=oldVerify.slice(oldVerify.indexOf('public float ReferenceMarch('),oldVerify.lastIndexOf('}'));
const island=path.resolve(root,'../../../examples/island-gs');
for(const n of fs.readdirSync(out)){
 let s=fs.readFileSync(path.join(out,n),'utf8');
 if(n==='Terrain.gs')s=s.replace(/}\s*$/,reference+'\n}\n');
 s=s.replace(/"([^"\r\n]+\.(?:png|jpg|tga))"/gi,(_,n)=>`"${path.resolve(island,n).replaceAll('\\','/')}"`);
 fs.writeFileSync(path.join(verify,n),s);
}
console.log('Prepared directional-clearance experiment; no production changes.');
