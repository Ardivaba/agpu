import fs from 'node:fs';import path from'node:path';import{fileURLToPath}from'node:url';
const root=path.dirname(fileURLToPath(import.meta.url)),base=process.argv.find(a=>a.startsWith('--base='))?.slice(7)||'combined',out=path.join(root,'normal-'+base,'Code');fs.mkdirSync(out,{recursive:true});
for(const n of fs.readdirSync(path.join(root,base,'Code'))){let s=fs.readFileSync(path.join(root,base,'Code',n),'utf8');
 if(n==='CaveShelter.gs')s=s.replace(/}\s*$/,fs.readFileSync(path.join(root,'NormalQuery.gs'),'utf8')+'\n}\n');
 if(n==='Terrain.gs')s=s.replace('const float e = 0.025f;\n\t\tvar trace = CaveShelter.PrepareTrace();',`const float e = 0.025f;
		var trace = CaveShelter.PrepareTrace();
		if ( trace.Count == 1 && !trace.HasProfile && trace.Dimensions.x > 0f && trace.Dimensions.y > 0f && trace.Dimensions.z > 0f ) {
			var query = CaveShelter.AnalyticNormalQuery( trace, p );
			var gradient = new Vector3( query.x, query.y, query.z );
			if ( gradient.Length > 0f && HeightDistance( p ) + query.w < -.12f ) return -gradient.Normal;
		}`);
 fs.writeFileSync(path.join(out,n),s);
}
console.log('Prepared analytic normal with transition fallback:',out);
