// Original painted traces and habitation props for the organic terrain excavation. Uses the tracked rock bitmap and toolchain FFmpeg.
// Run: node examples/island-gs/tools/cave-props.mjs
// All coordinates are metres, Y up; floor datum Y=0, mouth -Z. --legacy-shell also exports the unused first shell prototype.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { voidDistance as organicVoid, boundaryNormal as organicNormal, localFloor } from "./cave-shape.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),out=path.join(root,"models/cave");
fs.mkdirSync(out,{recursive:true});
const add=(a,b)=>a.map((v,i)=>v+b[i]),sub=(a,b)=>a.map((v,i)=>v-b[i]),mul=(a,s)=>a.map(v=>v*s);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>mul(a,1/Math.max(Math.hypot(...a),1e-10)),mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const hash=x=>{const n=Math.sin(x*127.1+311.7)*43758.5453;return n-Math.floor(n);},clamp=x=>Math.max(0,Math.min(1,x));
function crc32(data){let c=0xffffffff;for(const b of data){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^(0xedb88320&-(c&1));}return(c^0xffffffff)>>>0;}
function chunk(name,data){const t=Buffer.from(name),n=Buffer.alloc(4),c=Buffer.alloc(4);n.writeUInt32BE(data.length);c.writeUInt32BE(crc32(Buffer.concat([t,data])));return Buffer.concat([n,t,data,c]);}
function png(file,size,pixel){const h=Buffer.alloc(13);h.writeUInt32BE(size);h.writeUInt32BE(size,4);h[8]=8;h[9]=6;const raw=Buffer.alloc(size*(size*4+1));for(let y=0;y<size;y++)for(let x=0;x<size;x++){const c=pixel(x,y);for(let k=0;k<4;k++)raw[y*(size*4+1)+1+x*4+k]=Math.round(clamp(c[k])*255);}fs.writeFileSync(file,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",h),chunk("IDAT",zlib.deflateSync(raw)),chunk("IEND",Buffer.alloc(0))]));}

function noise(u,v,freq){const x=u*freq,y=v*freq,ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy,sx=fx*fx*(3-2*fx),sy=fy*fy*(3-2*fy);const h=(a,b)=>hash(((a%freq)+freq)%freq+((b%freq+freq)%freq)*157);return (h(ix,iy)*(1-sx)+h(ix+1,iy)*sx)*(1-sy)+(h(ix,iy+1)*(1-sx)+h(ix+1,iy+1)*sx)*sy;}
const T=1024,paintedSource=path.join(root,"art/coastal-rock-painted.png");
const ffmpeg=path.resolve(root,"../../.toolchain/ffmpeg/bin/ffmpeg.exe");
const rockPixels=execFileSync(ffmpeg,["-v","error","-i",paintedSource,"-vf",`scale=${T}:${T}:flags=lanczos`,"-f","rawvideo","-pix_fmt","rgba","pipe:1"],{maxBuffer:T*T*4+1024});
const luminance=(x,y)=>{const i=(((y+T)%T)*T+(x+T)%T)*4;return(rockPixels[i]*.2126+rockPixels[i+1]*.7152+rockPixels[i+2]*.0722)/255;};
png(path.join(out,"shelter_albedo.png"),T*2,(x,y)=>{
  const slot=Math.floor(x/T)+2*Math.floor(y/T),u=(x%T+.5)/T,v=(y%T+.5)/T;let base,shade;
  if(slot===0){const i=((y%T)*T+x%T)*4;return[rockPixels[i]/255,rockPixels[i+1]/255,rockPixels[i+2]/255,1];}
  else if(slot===1){base=[.52,.285,.145];shade=.86+.09*Math.sin(u*31.416)*Math.sin(v*25.133)+.035*Math.sin(u*150+v*170);}
  else if(slot===2){base=[.115,.105,.09];shade=.85+.1*Math.sin(u*81.68)*Math.sin(v*75.4);}
  else{base=[.57,.45,.285];shade=.9+.075*Math.sin(u*201.06)*Math.sin(v*100.53)+.035*Math.sin(u*25.133);}
  return [...base.map(c=>c*shade),1];
});
png(path.join(out,"shelter_normal.png"),T*2,(x,y)=>{
  const slot=Math.floor(x/T)+2*Math.floor(y/T),px=x%T,py=y%T;
  const dx=slot===0?(luminance(px+2,py)-luminance(px-2,py))*.38:0,dy=slot===0?(luminance(px,py+2)-luminance(px,py-2))*.38:0;
  return [.5-dx,.5-dy,.94,1];
});

class Mesh{
  p=[];n=[];uv=[];ix=[];
  face(points,slot=0,uv=null,outward=null){
    let normal=norm(cross(sub(points[1],points[0]),sub(points[2],points[0])));
    if(outward&&dot(normal,outward)<0){points=[...points].reverse();if(uv)uv=[...uv].reverse();normal=mul(normal,-1);}
    if(!uv){const axis=normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));uv=points.map(p=>axis===0?[p[2]*.31,p[1]*.28]:axis===1?[p[0]*.25,p[2]*.25]:[p[0]*.31,p[1]*.28]);}
    const base=this.p.length/3;for(let i=0;i<points.length;i++){this.p.push(...points[i]);this.n.push(...normal);this.uv.push(uv[i][0]+slot*1000,uv[i][1]);}
    for(let i=1;i<points.length-1;i++)this.ix.push(base,base+i,base+i+1);
  }
  tube(points,radius,slot=0,sides=10,cap=true){
    const rings=points.map((p,i)=>{const t=norm(sub(points[Math.min(i+1,points.length-1)],points[Math.max(i-1,0)])),side=norm(cross(t,Math.abs(t[1])>.9?[1,0,0]:[0,1,0])),up=cross(t,side),r=Array.isArray(radius)?radius[i]:radius;return Array.from({length:sides},(_,j)=>add(p,add(mul(side,Math.cos(j/sides*Math.PI*2)*r),mul(up,Math.sin(j/sides*Math.PI*2)*r))));});
    for(let i=0;i<rings.length-1;i++)for(let j=0;j<sides;j++){const q=[rings[i][j],rings[i][(j+1)%sides],rings[i+1][(j+1)%sides],rings[i+1][j]];this.face(q,slot,null,sub(mul(q.reduce(add),.25),mix(points[i],points[i+1],.5)));}
    if(cap){this.face(rings[0],slot,null,sub(points[0],points[1]));this.face(rings.at(-1),slot,null,sub(points.at(-1),points.at(-2)));}
  }
}

const assets=[],shell=new Mesh();
const N=48,Z=28,front=-3.5,rear=3.6;
// Broad mineral courses form shallow broken ledges, safely inside the collision allowance.
function fracture(u,v){let raised=.026+.026*noise(u*.12,v*.15,7);for(const [i,level]of [.55,1.42,2.17,2.95,3.68].entries()){const centre=level+.2*(noise(u*.14+i*.27,.34,7)-.5)+.018*u;const ledge=.105*Math.max(0,1-Math.abs(v-centre)/.19);raised=Math.max(raised,.032+ledge);}return Math.min(.16,raised);}
const wallInset=(y,z)=>fracture(z,y);
const archY=(x,z)=>2.4+(1.65+.03*Math.sin(z*.9))*Math.sqrt(Math.max(0,1-(x/3.55)**2));
const innerAt=(a,z)=>{const x=(3.55-wallInset(2.4,z))*Math.cos(a),d=fracture(z+1.4,z*.65+x*.24+3.3);return[x,2.4+(1.65+.03*Math.sin(z*.9)-d)*Math.sin(a),z];};
const inner=(j,k)=>innerAt(j/N*Math.PI,front+(rear-front)*k/Z);
function shadeLatest(fn){for(let i=shell.p.length-12;i<shell.p.length;i+=3)shell.n.splice(i,3,...norm(fn(...shell.p.slice(i,i+3))));}
const outer=(j,k)=>{
  const a=j/N*Math.PI,t=k/Z,z=-3.78+8.23*t;
  const broad=.12*Math.sin(a*5+z*.75)+.06*Math.sin(a*11-z*1.7);
  const crag=.6*Math.exp(-(((a-2.18)/.42)**2))+.28*Math.exp(-(((a-.65)/.27)**2));
  return [(4.43+broad)*Math.cos(a),2.4+(2.63+broad+crag)*Math.sin(a),z+.14*Math.sin(a*7+t*9)+.08*Math.sin(a*15)];
};
for(let k=0;k<Z;k++)for(let j=0;j<N;j++){
  const a=(j+.5)/N*Math.PI;
  const uv=[[j/N*2.7,k/Z*2.1],[(j+1)/N*2.7,k/Z*2.1],[(j+1)/N*2.7,(k+1)/Z*2.1],[j/N*2.7,(k+1)/Z*2.1]];
  shell.face([inner(j,k),inner(j+1,k),inner(j+1,k+1),inner(j,k+1)],0,uv,[-Math.cos(a),-Math.sin(a),0]);
  // Smooth the broad eroded interior arch; the broken exterior retains its authored rock planes.
  shadeLatest((x,y,z)=>{const aa=Math.acos(Math.max(-1,Math.min(1,x/(3.55-wallInset(2.4,z))))),ta=sub(innerAt(aa+.003,z),innerAt(aa-.003,z)),tz=sub(innerAt(aa,z+.003),innerAt(aa,z-.003));return mul(cross(ta,tz),-1);});
  shell.face([outer(j,k),outer(j+1,k),outer(j+1,k+1),outer(j,k+1)],0,uv,[Math.cos(a),Math.sin(a),0]);
}
// The entrance is a thick arch, never a face across the interior aperture.
for(let j=0;j<N;j++){const p=[inner(j,0),inner(j+1,0),outer(j+1,0),outer(j,0)];shell.face(p,0,p.map(p=>[p[0]*.28,p[1]*.28]),[0,0,-1]);}
for(const side of [-1,1])for(let k=0;k<Z;k++)for(let r=0;r<24;r++){
  const z0=front+(rear-front)*k/Z,z1=front+(rear-front)*(k+1)/Z,y0=r*.1,y1=(r+1)*.1;
  const I=(y,z)=>[side*(3.55-wallInset(y,z)),y,z],q=[I(y0,z0),I(y1,z0),I(y1,z1),I(y0,z1)];
  shell.face(q,0,q.map(p=>[p[2]*.3,p[1]*.3]),[-side,0,0]);
  shadeLatest((x,y,z)=>[-side,-(wallInset(y+.004,z)-wallInset(y-.004,z))/.008,-(wallInset(y,z+.004)-wallInset(y,z-.004))/.008]);
  const point=(y,z)=>[side*(4.43+.1*Math.sin(y*7+z*.7)+.045*Math.sin(z*3-y)),y,z];
  const oz0=-3.78+8.23*k/Z,oz1=-3.78+8.23*(k+1)/Z;
  const op=[point(y0,oz0),point(y1,oz0),point(y1,oz1),point(y0,oz1)];shell.face(op,0,op.map(p=>[p[2]*.3,p[1]*.3]),[side,0,0]);
  if(k===0)shell.face([I(y0,front),I(y1,front),point(y1,oz0),point(y0,oz0)],0,null,[0,0,-1]);
  if(r===23){const j=side===1?0:N;shell.face([point(2.4,oz0),point(2.4,oz1),outer(j,k+1),outer(j,k)],0,null,[side,1,0]);}
  if(k===Z-1){const e=outer(side===1?0:N,Z);shell.face([point(y0,oz1),point(y1,oz1),[e[0],y1,e[2]],[e[0],y0,e[2]]],0,null,[side,0,1]);}
}
const backZ=(x,y)=>3.5-fracture(x,y);
for(let i=0;i<N;i++)for(let j=0;j<40;j++){
  const x0=-3.55+7.1*i/N,x1=-3.55+7.1*(i+1)/N;
  const P=(x,t)=>{const y=archY(x,3.5)*t;return[x,y,backZ(x,y)];};
  const q=[P(x0,j/40),P(x1,j/40),P(x1,(j+1)/40),P(x0,(j+1)/40)];shell.face(q,0,q.map(p=>[p[0]*.3,p[1]*.3]),[0,0,-1]);
  shadeLatest((x,y,z)=>[(backZ(x+.004,y)-backZ(x-.004,y))/.008,(backZ(x,y+.004)-backZ(x,y-.004))/.008,-1]);
  const O=(s,t)=>{const p=outer(s,Z);return[p[0],p[1]*t,p[2]];};
  const oq=[O(i,j/40),O(i+1,j/40),O(i+1,(j+1)/40),O(i,(j+1)/40)];shell.face(oq,0,oq.map(p=>[p[0]*.3,p[1]*.3]),[0,0,1]);
}
// The flattened earth heightfield supplies the floor; a coplanar mesh here would cause depth fighting.

// Weathered rock lobes add broken strata to the outer silhouette without entering the walking volume.
function boulder(mesh,centre,size,seed=0,slot=0){
  const sides=18,rings=10,P=(r,s)=>{
    const a=(.03+.94*r/rings)*Math.PI,b=s/sides*Math.PI*2,rough=1+.09*Math.sin(b*3+seed)+.045*Math.sin(b*7+a*4+seed);
    return add(centre,[Math.sin(a)*Math.cos(b)*size[0]*rough,Math.cos(a)*size[1],Math.sin(a)*Math.sin(b)*size[2]*rough]);
  };
  for(let r=0;r<rings;r++)for(let s=0;s<sides;s++){const q=[P(r,s),P(r,s+1),P(r+1,s+1),P(r+1,s)];mesh.face(q,slot,null,sub(mul(q.reduce(add),.25),centre));}
  mesh.face(Array.from({length:sides},(_,s)=>P(0,s)),slot,null,[0,1,0]);mesh.face(Array.from({length:sides},(_,s)=>P(rings,s)),slot,null,[0,-1,0]);
}
// Three broad fractured shoulders replace the regular stacked-ball entrance trim.
boulder(shell,[-4.16,.63,-3.35],[.58,.72,.66],31);
boulder(shell,[4.14,1.15,-3.15],[.53,1.2,.69],41);
boulder(shell,[-2.65,4.73,-3.26],[1.28,.37,.86],52);
if(process.argv.includes("--legacy-shell"))assets.push({name:"cave_rock_shelter",m:shell,kind:"architecture",anchor:"floor centre at y=0; mouth local -Z",description:"Unused first shell prototype; the active island renders its organic cave directly from Terrain.SolidDistance.",
  interior:{width:7.1,front:-3.5,back:3.5,shoulderHeight:2.4,apexHeight:4.05,roof:"2.4 + (1.65 + 0.03*sin(z*0.9))*sqrt(max(0,1-(x/3.55)^2))"},
  collision:{safeWidth:6.9,front:-3.5,back:3.25,wallThickness:.88,notes:"Use a hollow CaveShelter collider with this transform. Do not assign one solid Prop collision radius to the whole shelter."}});

const paintings=new Mesh();
// Find the actual negative-to-positive excavation boundary, including rounded back/side/roof intersections.
// Matching the full volume avoids decals hanging in the air where an approximate wall plane no longer exists.
function projectPigment(origin,direction){
  let previous=0,inside=organicVoid(origin)<0,lastSurface=null;
  const point=t=>add(origin,mul(direction,t));
  for(let k=1;k<=120;k++){
    const t=k*.1,d=organicVoid(point(t));
    if(inside&&d>=0){
      let lo=previous,hi=t;for(let i=0;i<24;i++){const mid=(lo+hi)*.5;if(organicVoid(point(mid))<0)lo=mid;else hi=mid;}
      lastSurface=point((lo+hi)*.5);
    }
    inside=d<0;previous=t;
  }
  // A wavy roof can briefly cross a high painting ray near the entrance. The final exit is its back-wall surface.
  if(lastSurface)return sub(lastSurface,mul(organicNormal(...lastSurface),.022));
  throw new Error(`No organic cave boundary for pigment ray ${JSON.stringify({origin,direction})}`);
}
const back=(u,v)=>projectPigment([u,v,-2.5],[0,0,1]),left=(u,v)=>projectPigment([0,v,u],[-1,0,0]);
function paintFace(points,slot=1){
  const centre=mul(points.reduce(add),1/points.length),base=paintings.p.length;
  paintings.face(points,slot,null,mul(organicNormal(...centre),-1));
  for(let i=base;i<paintings.p.length;i+=3)paintings.n.splice(i,3,...mul(organicNormal(...paintings.p.slice(i,i+3)),-1));
}
function stroke(map,points,width=.025,seed=1){
  for(let i=0;i<points.length-1;i++){
    const a=points[i],b=points[i+1],d=sub(b,a),len=Math.hypot(...d),count=Math.max(1,Math.ceil(len/.07));
    for(let k=0;k<count;k++){
      if(hash(seed+i*53+k*7)<.06)continue;const t0=k/count,t1=(k+1)/count,aa=mix(a,b,t0),bb=mix(a,b,t1),w=width*(.75+hash(seed+k+i*70)*.4),off=[-d[1]/len*w,d[0]/len*w];
      paintFace([map(...add(aa,off)),map(...sub(aa,off)),map(...sub(bb,off)),map(...add(bb,off))],1);
    }
  }
}
function disc(map,x,y,rx,ry=rx,slot=1){const p=Array.from({length:20},(_,i)=>{const a=i/20*Math.PI*2;return map(x+Math.cos(a)*rx,y+Math.sin(a)*ry);});paintFace(p,slot);}
function circle(map,x,y,r,width=.022){stroke(map,Array.from({length:41},(_,i)=>[x+Math.cos(i/40*Math.PI*2)*r,y+Math.sin(i/40*Math.PI*2)*r]),width,Math.floor(x*99+y*77));}
function hand(map,x,y,scale=1,flip=1){
  disc(map,x,y,.12*scale,.15*scale);
  for(let i=0;i<4;i++){const xx=x+(i-1.5)*.067*scale;stroke(map,[[xx,y+.07*scale],[xx+(i-1.5)*.025*scale,y+(i===0||i===3?.39:.46)*scale]],.026*scale,11+i);}
  stroke(map,[[x+flip*.08*scale,y],[x+flip*.23*scale,y+.2*scale]],.036*scale,33);
  stroke(map,[[x-.06*scale,y-.09*scale],[x-.045*scale,y-.24*scale]],.04*scale,44);
}
// A simple boat, radiant sun, fish and dotted coastal route; all original painted forms.
stroke(back,[[-2.65,1.6],[-2.3,1.3],[-1.25,1.3],[-.94,1.6],[-2.65,1.6]],.036,17);
stroke(back,[[-1.86,1.52],[-1.86,2.55],[-1.04,1.72],[-1.86,1.72]],.027,23);
stroke(back,[[-2.58,1.13],[-2.25,1.2],[-1.92,1.12],[-1.59,1.2],[-1.24,1.13]],.019,28);
circle(back,1.92,2.68,.28);
for(let i=0;i<11;i++){const a=i/11*Math.PI*2;stroke(back,[[1.92+Math.cos(a)*.37,2.68+Math.sin(a)*.37],[1.92+Math.cos(a)*.52,2.68+Math.sin(a)*.52]],.019,i*17);}
stroke(back,[[.18,1.6],[.62,1.88],[1.13,1.62],[.62,1.4],[.18,1.6],[-.1,1.88],[-.1,1.36],[.18,1.6]],.026,45);disc(back,.92,1.66,.027);
for(let i=0;i<12;i++)disc(back,-.55+Math.sin(i*.52)*.27,1.02+i*.105,.027+hash(i)*.012);
hand(back,-2.8,2.55,.72);hand(left,-.65,1.5,.95);hand(left,.05,1.7,.75,-1);hand(left,.7,1.35,.85);
stroke(left,[[1.2,1.05],[1.36,1.45],[1.65,1.1],[1.9,1.6],[2.15,1.08]],.026,123);
let nearestPigment=-Infinity;
for(let i=0;i<paintings.p.length;i+=3)nearestPigment=Math.max(nearestPigment,organicVoid(paintings.p.slice(i,i+3)));
for(let i=0;i<paintings.ix.length;i+=3){const p=paintings.ix.slice(i,i+3).map(v=>paintings.p.slice(v*3,v*3+3));nearestPigment=Math.max(nearestPigment,organicVoid(mul(p.reduce(add),1/3)));}
if(nearestPigment>-.001)throw new Error(`Painted pigment intersects the terrain: maximum void distance ${nearestPigment}`);
assets.push({name:"cave_wall_paintings",m:paintings,kind:"architecture",anchor:"same transform as CaveShelter; canonical floor datum y=0",surface:"CaveShelter.VoidDistance / tools/cave-shape.mjs",pigmentOffset:.022,
  description:"Original faded ochre hands, fish, sailing boat, sun and dotted route projected onto the organic terrain back/side boundary, with finite-gradient normals and 22mm inward clearance. No lining mesh is required."});

const hearth=new Mesh();
hearth.face(Array.from({length:40},(_,i)=>[Math.cos(i/40*Math.PI*2)*.58,.012,Math.sin(i/40*Math.PI*2)*.58]),2,null,[0,1,0]);
for(let i=0;i<11;i++){const a=i/11*Math.PI*2;boulder(hearth,[Math.cos(a)*.65,.11,Math.sin(a)*.65],[.18,.11,.14],i+30);}
for(let i=0;i<5;i++){const a=i*1.4;hearth.tube([[-.34*Math.cos(a),.055,-.34*Math.sin(a)],[.05,.08,.06],[.3*Math.cos(a),.05,.3*Math.sin(a)]],[.035,.05,.02],2,9);}
assets.push({name:"cave_cold_hearth",m:hearth,kind:"prop",anchor:"ground at y=0",description:"Cold ash bed, charcoal sticks and a rough eleven-stone hearth ring; no active flame or emissive light."});

const pottery=new Mesh();
const profile=[[.16,0],[.26,.03],[.34,.18],[.37,.32],[.32,.48],[.22,.57],[.21,.65],[.24,.67],[.24,.7],[.19,.7],[.18,.64],[.18,.59],[.28,.46],[.32,.31],[.29,.17],[.21,.07],[.13,.055]];
for(let i=0;i<profile.length-1;i++)for(let j=0;j<40;j++){
  const P=(k,s)=>{const [r,y]=profile[k],a=s/40*Math.PI*2;return[Math.cos(a)*r,y,Math.sin(a)*r];};
  const a=(j+.5)/40*Math.PI*2;pottery.face([P(i,j),P(i,j+1),P(i+1,j+1),P(i+1,j)],1,null,[Math.cos(a)*(i>8?-1:1),0,Math.sin(a)*(i>8?-1:1)]);
}
// Scattered curved rim shards remain attached to this small composition's ground pivot.
for(let k=0;k<5;k++){const a=k*1.3,c=[.53*Math.cos(a),.025,.53*Math.sin(a)];for(let j=0;j<3;j++){const q=Array.from({length:4},(_,v)=>{const t=(j+(v===1||v===2?1:0))*.16,yy=v>=2?.065:0;return add(c,[Math.cos(t+a)*.18,yy,Math.sin(t+a)*.18]);});pottery.face(q,1);}}
assets.push({name:"cave_pottery_shards",m:pottery,kind:"prop",anchor:"ground at y=0",description:"Hollow ochre pottery jar with an open rim and nearby curved fragments."});

const mat=new Mesh();
for(let i=0;i<34;i++){const z=-1.05+(i+.5)*2.1/34;mat.tube([[-.51,.023,z],[0,.028+Math.sin(i*.5)*.006,z],[.51,.023,z]],.017,3,7);}
for(let i=0;i<12;i++){const x=-.48+i*.96/11;mat.tube([[x,.035,-1.08],[x,.035,1.08]],.008,3,6);}
for(const z of [-1.075,1.075])mat.tube([[-.53,.032,z],[.53,.032,z]],.026,3,8);
mat.tube([[-.49,.11,.91],[.49,.11,.91]],.095,3,16);
assets.push({name:"cave_sleeping_mat",m:mat,kind:"prop",anchor:"ground at y=0",description:"Woven reed sleeping mat, 1.1m wide by 2.2m long, with bound edges and a rolled headrest."});

// The thin ash bed and woven mat follow the gentle floor undulations at their designed positions.
// Positions are cave-local; place each object's root at floorDatum + localFloor(x,z), with the cave's yaw and scale.
const placements={cave_cold_hearth:[0,-.8],cave_sleeping_mat:[1.6,1.6],cave_pottery_shards:[-2.1,1.5]};
for(const asset of assets){
  const at=placements[asset.name];if(!at)continue;
  const [x,z]=at,centre=localFloor(x,z),m=asset.m,conform=asset.name!=="cave_pottery_shards";let low=Infinity,high=-Infinity;
  for(let i=0;i<m.p.length;i+=3){
    const px=m.p[i]+x,pz=m.p[i+2]+z,h=localFloor(px,pz);low=Math.min(low,h);high=Math.max(high,h);
    if(conform){m.p[i+1]+=h-centre;const dx=(localFloor(px+.002,pz)-localFloor(px-.002,pz))/.004,dz=(localFloor(px,pz+.002)-localFloor(px,pz-.002))/.004;const n=norm([m.n[i]-dx*m.n[i+1],m.n[i+1],m.n[i+2]-dz*m.n[i+1]]);m.n.splice(i,3,...n);}
  }
  asset.suggestedPlacement={caveLocalPosition:[x,centre,z],floorRange:[low,high],floorConformed:conform,yaw:"same as CaveShelter",scale:1};
  if(conform)asset.anchor="organic floor at suggestedPlacement; per-vertex floor conformity baked around that root";
}

function write(asset){
  const {m,name}=asset,min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<m.p.length;i++){min[i%3]=Math.min(min[i%3],m.p[i]);max[i%3]=Math.max(max[i%3],m.p[i]);}
  if(m.p.some(v=>!Number.isFinite(v))||m.ix.some(i=>i>=m.p.length/3)||m.n.some(v=>!Number.isFinite(v)))throw new Error(`Invalid mesh ${name}`);
  const blobs=[Buffer.from(new Float32Array(m.p).buffer),Buffer.from(new Float32Array(m.n).buffer),Buffer.from(new Float32Array(m.uv).buffer),Buffer.from(new Uint32Array(m.ix).buffer)];let offset=0;
  const views=blobs.map((b,i)=>{const v={buffer:0,byteOffset:offset,byteLength:b.length,target:i===3?34963:34962};offset+=b.length;return v;});
  const g={asset:{version:"2.0",generator:"island-gs original cave-props.mjs"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name}],buffers:[{byteLength:offset}],bufferViews:views,
    accessors:[{bufferView:0,componentType:5126,count:m.p.length/3,type:"VEC3",min,max},{bufferView:1,componentType:5126,count:m.n.length/3,type:"VEC3"},{bufferView:2,componentType:5126,count:m.uv.length/2,type:"VEC2"},{bufferView:3,componentType:5125,count:m.ix.length,type:"SCALAR"}],
    materials:[{doubleSided:true,pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:.94}}],meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},indices:3,material:0}]}]};
  let json=Buffer.from(JSON.stringify(g));json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);const bin=Buffer.concat(blobs),head=Buffer.alloc(12),jh=Buffer.alloc(8),bh=Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67);head.writeUInt32LE(2,4);head.writeUInt32LE(28+json.length+bin.length,8);jh.writeUInt32LE(json.length);jh.writeUInt32LE(0x4e4f534a,4);bh.writeUInt32LE(bin.length);bh.writeUInt32LE(0x004e4942,4);
  fs.writeFileSync(path.join(out,`${name}.glb`),Buffer.concat([head,jh,json,bh,bin]));
  let radius=0;for(let i=0;i<m.p.length;i+=3)radius=Math.max(radius,Math.hypot(m.p[i],m.p[i+2]));
  const {m:ignored,...meta}=asset;return {...meta,set:"shelter",min,max,tris:m.ix.length/3,multi:true,slots:["coastal_rock","faded_ochre","cold_charcoal","woven_reed"],leafMaterials:0,alphaCutoff:0,
    rootRadius:radius,footprintRadius:radius,mesh:`models/cave/${name}.glb`,albedo:"models/cave/shelter_albedo.png",normal:"models/cave/shelter_normal.png",original:name,axes:"metres; Y up; mouth -Z; inward +Z"};
}
const catalog=Object.fromEntries(assets.map(a=>[a.name,write(a)]));
fs.writeFileSync(path.join(out,"props.json"),JSON.stringify(catalog,null,2)+"\n");
fs.writeFileSync(path.join(out,"source.json"),JSON.stringify({creator:"Original geometry and habitation motifs authored in this repository",generator:"tools/cave-props.mjs",surface:"tools/cave-shape.mjs matches Code/CaveShelter.gs",rockTexture:"art/coastal-rock-painted.png",textureProvenance:"art/README.md",downloads:false,description:"Original pigment geometry conforms directly to the organic terrain volume. Hearth and mat follow the local floor at their catalogued positions. The optional legacy shell is unused. Shared painted rock image is generated original art; the remaining atlas fields are procedural."},null,2)+"\n");
console.log(`Painted pigment maximum signed distance: ${nearestPigment.toFixed(5)}m (negative is inside the excavation).`);
console.log(JSON.stringify(Object.fromEntries(Object.entries(catalog).map(([k,v])=>[k,{tris:v.tris,min:v.min,max:v.max,anchor:v.anchor}])),null,2));
