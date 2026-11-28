import fs from 'node:fs';import path from 'node:path';import{fileURLToPath}from'node:url';
const root=path.dirname(fileURLToPath(import.meta.url)),base=process.argv.find(a=>a.startsWith('--base='))?.slice(7)||'combined';
const src=path.join(root,base,'Code');
const old='surface = ShadeCarved( e, px, hit, px.Rd, t, SolidNormal( hit ) );';
for(const name of ['march-only','carved-flat','carved-normal','simple-normal']){
 const dir=path.join(root,'diagnostic-'+base+'-'+name,'Code');fs.mkdirSync(dir,{recursive:true});
 for(const n of fs.readdirSync(src)){
  let s=fs.readFileSync(path.join(src,n),'utf8');
  if(n==='Terrain.gs'){
   if(!s.includes(old))throw Error('Missing carved material branch');
   if(name==='march-only')s=s.replace(/\t\tvar hit = px\.Ro \+ px\.Rd \* t;[\s\S]+?\t\tcolor = Light\.Fog\( e, surface, t, px\.Rd \);/,'\t\tcolor = new Vector3( .2f, .3f, .4f );');
   if(name==='carved-flat')s=s.replace(old,'surface = new Vector3( .2f, .3f, .4f );');
   if(name==='carved-normal')s=s.replace(old,'surface = SolidNormal( hit ) * .5f + .5f;');
   if(name==='simple-normal')s=s.replace(old,'surface = ShadeCarved( e, px, hit, px.Rd, t, new Vector3( 0f, 1f, 0f ) );');
  }
  fs.writeFileSync(path.join(dir,n),s);
 }
 console.log(name,dir);
}
