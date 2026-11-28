// Independent CPU audit of PlanetTerrain.ProtectedExit; no GPU work or production source changes.
// Exact reference: invert render radius analytically, rotate a physical unit direction, measure its
// great-circle distance from geographic north. Float reference also includes absolute-center cancellation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'out');
const source = fs.readFileSync(path.resolve(here, '../../examples/island-gs/Code/PlanetTerrain.gs'), 'utf8');
const protectedRadius = Number(/const float ProtectedRadius = ([\d.]+)f/.exec(source)?.[1]);
assert(protectedRadius > 0, 'Cannot read the production protected cap radius.');
assert(source.includes('first = ProtectedExit( planetFrame, ro, rd, first, last )'), 'Production march must use the checked cap bound.');
fs.mkdirSync(out, { recursive: true });
const f = Math.fround, eps = 2 ** -23;
const add=(a,b,s=1)=>a.map((v,i)=>v+b[i]*s);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const len=a=>Math.hypot(...a);
const norm=a=>a.map(v=>v/len(a));
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const fdot=(a,b)=>f(f(f(a[0]*b[0])+f(a[1]*b[1]))+f(a[2]*b[2]));
const fadd=(a,b,s=1)=>a.map((v,i)=>f(v+f(b[i]*s)));
let seed=0x73ce8911;
const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
const unit=()=>{const y=random()*2-1,a=random()*Math.PI*2,h=Math.sqrt(1-y*y);return[h*Math.cos(a),y,h*Math.sin(a)];};
function frame(radius,beta,longitude,roll,bend,centerScale){
  const up=[Math.sin(beta)*Math.cos(longitude),Math.cos(beta),Math.sin(beta)*Math.sin(longitude)];
  let right=norm(cross(up,Math.abs(up[2])<.9?[0,0,1]:[1,0,0]));
  let forward=norm(cross(right,up));
  right=add(right.map(v=>v*Math.cos(roll)),forward,Math.sin(roll));
  forward=norm(cross(right,up));
  return{R:f(radius),C:bend?f(radius/bend):0,up:up.map(f),right:right.map(f),forward:forward.map(f),center:unit().map(v=>f(v*centerScale))};
}
function ball(frame){
  const beta=f(Math.atan2(f(Math.sqrt(f(f(frame.up[0]*frame.up[0])+f(frame.up[2]*frame.up[2])))),frame.up[1]));
  // One metre covers normal projection/atan rounding; larger absolute worlds get an explicit precision guard.
  const guard=f(Math.max(1,f(f(8*eps)*f(Math.max(...frame.center.map(Math.abs))+f(4*frame.R)))));
  const margin=f(f(protectedRadius-f(frame.R*beta))-guard);
  if(margin<=1)return 0;
  let radius=margin;
  if(frame.C>0){
    const angle=f(margin/frame.C);
    if(angle>=Math.PI/2)radius=frame.C;
    else{
      const aa=f(angle*angle);
      const sinc=angle<.25?f(f(f(1-f(aa/6))+f(f(aa*aa)/120))-f(f(f(aa*aa)*aa)/5040)):f(Math.sin(angle)/angle);
      radius=f(margin*sinc);
    }
  }
  // Keeps R + altitude positive even for underwater rays on extremely small bodies.
  return Math.max(0,f(Math.min(radius,f(frame.R*.5))-.05));
}
function inverseReference(world,frame,quantized){
  const rho=Math.hypot(world[0],world[2]);
  let chartRadius=rho,altitude=world[1];
  if(frame.C>0){
    chartRadius=frame.C*Math.atan2(rho,frame.C+world[1]);
    altitude=(2*frame.C*world[1]+dot(world,world))/(Math.hypot(rho,frame.C+world[1])+frame.C);
  }
  const angle=chartRadius/frame.R;
  const observer=[rho?world[0]/rho*Math.sin(angle):0,Math.cos(angle),rho?world[2]/rho*Math.sin(angle):0];
  let canonical=[0,1,2].map(i=>frame.right[i]*observer[0]+frame.up[i]*observer[1]+frame.forward[i]*observer[2]);
  if(quantized){
    // Deliberately round the sphere radius, rotation, absolute canonical position and center subtraction.
    const rr=f(frame.R+f(altitude));
    const local=observer.map(v=>f(f(v)*rr));
    canonical=[0,1,2].map(i=>{
      const v=f(f(f(frame.right[i]*local[0])+f(frame.up[i]*local[1]))+f(frame.forward[i]*local[2]));
      return f(f(frame.center[i]+v)-frame.center[i]);
    });
  }else if(frame.R+altitude<0)canonical=canonical.map(v=>-v);
  return Math.atan2(Math.hypot(canonical[0],canonical[2]),canonical[1])*frame.R;
}
function exitSkip(frame,origin,direction,first,last){
  const radius=ball(frame);
  if(radius<=0)return first;
  const p=fadd(origin,direction,first);
  const c=f(fdot(p,p)-f(radius*radius));
  if(c>=0)return first;
  const a=fdot(direction,direction),b=fdot(p,direction);
  const root=f(Math.sqrt(Math.max(0,f(f(b*b)-f(a*c)))));
  const exit=b>=0?f(-c/f(b+root)):f(f(-b+root)/a);
  return Math.min(last,f(first+exit));
}
const stats={protectedRadius,frames:0,activeBounds:0,points:0,rays:0,skippedRays:0,maximumReferenceDistance:0,maximumQuantizedDistance:0,minimumClearance:protectedRadius,failures:[]};
function check(p,frame,info){
  const exact=inverseReference(p,frame,false),quantized=inverseReference(p,frame,true);
  stats.points++;
  stats.maximumReferenceDistance=Math.max(stats.maximumReferenceDistance,exact);
  stats.maximumQuantizedDistance=Math.max(stats.maximumQuantizedDistance,quantized);
  stats.minimumClearance=Math.min(stats.minimumClearance,protectedRadius-exact,protectedRadius-quantized);
  if(!Number.isFinite(exact)||!Number.isFinite(quantized)||exact>=protectedRadius||quantized>=protectedRadius){
    if(stats.failures.length<12)stats.failures.push({exact,quantized,p,frame,...info});
  }
}
const radii=[10,39.99,40,100,protectedRadius/Math.PI-.001,protectedRadius/Math.PI,protectedRadius/Math.PI+.001,300,1300,7000,1e5,6.371e6,1e8];
const bends=[0,1e-8,1e-5,.001,.05,.25,.5,.999,1];
const centerScales=[0,1e4,1e6,1e9];
for(const radius of radii)for(const bend of bends)for(const centerScale of centerScales)for(let site=0;site<30;site++){
  const cap=protectedRadius/radius;
  const beta=site<20?Math.min(Math.PI,cap*(site/19)*1.02):site<25?Math.PI-(site-20)*1e-6:random()*Math.PI;
  const fr=frame(radius,beta,random()*Math.PI*2,random()*Math.PI*2,bend,centerScale);
  stats.frames++;
  const B=ball(fr);
  if(!B)continue;
  stats.activeBounds++;
  for(let k=0;k<40;k++){
    const p=unit().map(v=>f(v*B*(k<20?1-1e-7:Math.cbrt(random()))));
    check(p,fr,{kind:'ball',B});
  }
  for(let k=0;k<16;k++){
    const first=f(random()*30),inside=unit().map(v=>f(v*B*(k<8?.98:random()*.4)));
    const direction=unit().map(f),origin=fadd(inside,direction,-first);
    const last=f(first+B*(.001+random()*4));
    const end=exitSkip(fr,origin,direction,first,last);
    stats.rays++;
    if(end<=first)continue;
    stats.skippedRays++;
    for(let j=0;j<=8;j++)check(fadd(origin,direction,f(first+(end-first)*j/8)),fr,{kind:'ray',B,first,end,j});
  }
}
// A plausible but incorrect observer-centred 450 m ball must fail the independent oracle.
const control = frame(1300, .15, 0, 0, 0, 0);
const away = [Math.cos(.15), -Math.sin(.15), 0];
const unsafePoint = [dot(control.right, away), dot(control.up, away), dot(control.forward, away)].map(v => v * 400);
assert(inverseReference(unsafePoint, control, false) > protectedRadius, 'Negative control failed to expose an unsafe cap bound.');
const outside = [ball(control) * 2, 0, 0];
assert.equal(exitSkip(control, outside, [-1, 0, 0], 0, 1000), 0, 'Rays starting outside the proven ball must retain their original start.');
const antipode = frame(1300, Math.PI, 0, 0, 0, 0);
assert.equal(ball(antipode), 0, 'An unrolled antipodal observer must not skip remote land.');
stats.negativeControlPassed = true;
fs.writeFileSync(path.join(out,'protected-cap.json'),JSON.stringify(stats,null,2));
console.log(JSON.stringify(stats,null,2));
assert.equal(stats.failures.length,0,'Protected-cap bound skipped reachable remote geography');
assert(stats.activeBounds>1000&&stats.points>100000);
console.log('PASS independent protected-cap bounds and skipped ray segments. This is CPU math evidence, not a GPU image comparison.');
