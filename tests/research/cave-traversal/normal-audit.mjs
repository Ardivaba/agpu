import {parameters} from './gradient.mjs';
import {localFloor,backZ,wallX,voidDistance} from '../../../examples/island-gs/tools/cave-shape.mjs';
const normalize=a=>{const l=Math.hypot(...a);return a.map(v=>v/l);};
function finite(p){const e=.025;return normalize(p.map((_,i)=>{const a=[...p],b=[...p];a[i]+=e;b[i]-=e;return voidDistance(a)-voidDistance(b);}));}
function analytic(p){
 const[x,y,z]=p,q=parameters(y,z),{sh,shp,s,sp,w,wy,wz,c,cy,cz}=q;
 if(Math.abs(x)>5.67||y<-.08||y>4.87||z<-10.47||z>4.09)return null;
 const a=(x-c)/w,b=Math.max(y-sh,0)/s,r=Math.hypot(a,b),m=Math.min(w,s);
 const terms=[(r-1)*m*.5,(z-backZ(x,y))*.45,(localFloor(x,z)-y)*.8,(-10.5-z)*.8];
 const order=[0,1,2,3].sort((a,b)=>terms[b]-terms[a]),branch=order[0];if(terms[branch]-terms[order[1]]<.06)return null;
 if(branch===0){
  if(Math.abs(w-s)<.06||Math.abs(y-sh)<.06||Math.abs(y)<.06||r<.05)return null;
  const A=a/r,B=b/r,my=w<s?wy:0,mz=w<s?wz:sp;
  return normalize([m*A/w,-m*A*(cy+a*wy)/w+(y>sh?m*B/s:0)+(r-1)*my,-m*A*(cz+a*wz)/w-(y>sh?m*B*(shp+b*sp)/s:0)+(r-1)*mz]);
 }
 if(branch===1){const c=Math.cos(1.25*y-.5*x);return normalize([-.351*Math.cos(.78*x+.5)+.125*c+.26*x,-.3125*c+.18*(y-1.5),1]);}
 if(branch===2){
  if(Math.abs(z+10.5)<.06||Math.abs(z+7)<.06)return null;
  const A=.72*x+.35*z,B=1.27*z-.33*x,C=1.5*x-1.1*z,base=.045*Math.sin(A)+.035*Math.sin(B)+.02*Math.sin(C);
  const t=Math.max(0,Math.min(1,(z+10.5)/3.5)),fade=t*t*(3-2*t),d=t>0&&t<1?6*t*(1-t)/3.5:0;
  return normalize([(.0324*Math.cos(A)-.01155*Math.cos(B)+.03*Math.cos(C))*fade,-1,(.01575*Math.cos(A)+.04445*Math.cos(B)-.022*Math.cos(C))*fade+base*d]);
 }
 return[0,0,-1];
}
let seed=18091;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
const angles=[];let fallback=0,largest={angle:0},transitions=0;
function check(p,transition){const a=analytic(p);if(!a){fallback++;if(transition)transitions++;return;}const b=finite(p);const cross=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];const angle=Math.atan2(Math.hypot(...cross),a.reduce((s,v,i)=>s+v*b[i],0))*180/Math.PI;angles.push(angle);if(angle>largest.angle)largest={angle,p};}
for(let i=0;i<100000;i++){
 const z=-10.5+14.5*rand(),y=.05+4.7*rand(),x=-4.8+9.6*rand(),side=i%2?1:-1,eps=(rand()-.5)*.03;
 check([wallX(side,y,z)+eps,y,z],false);check([x,localFloor(x,z)+eps,z],false);check([x,y,backZ(x,y)+eps],false);
 let fy=0,wx=0;for(let k=0;k<5;k++){wx=wallX(side,fy,z);fy=localFloor(wx,z);}check([wx,fy+eps,z],true);
}
angles.sort((a,b)=>a-b);console.log(JSON.stringify({samples:400000,analytic:angles.length,fallback,transitionFallbacks:transitions,maxAngleDegrees:largest,p99AngleDegrees:angles[Math.floor(angles.length*.99)]},null,2));
