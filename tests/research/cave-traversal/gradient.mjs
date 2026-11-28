import {shoulder,crown,halfWidth,centreX,localFloor,backZ} from '../../../examples/island-gs/tools/cave-shape.mjs';
export function parameters(y,z){
 const sh=shoulder(z), shp=.219*Math.cos(.73*z+.4), s=crown(z)-sh, sp=.3*Math.cos(.6*z-.6)+.252*Math.cos(1.4*z+.7)-shp;
 const h=halfWidth(z),hp=.396*Math.cos(.72*z+.5)+.3586*Math.cos(1.63*z-1),t=Math.max(0,Math.min(1,y/sh));
 const w=h*(.88+.12*t)+.18*Math.sin(1.4*z+.7*y)+.1*Math.sin(2.2*z-1.1*y);
 const wy=(y>0&&y<sh?h*.12/sh:0)+.126*Math.cos(1.4*z+.7*y)-.11*Math.cos(2.2*z-1.1*y);
 const wz=hp*(.88+.12*t)+(y>0&&y<sh?-h*.12*y*shp/(sh*sh):0)+.252*Math.cos(1.4*z+.7*y)+.22*Math.cos(2.2*z-1.1*y);
 const c=centreX(z)+.08*y*Math.sin(.5*z),cy=.08*Math.sin(.5*z),cz=.21*Math.cos(.6*z+.8)+.252*Math.cos(1.4*z-.7)+.04*y*Math.cos(.5*z);
 return {sh,shp,s,sp,w,wy,wz,c,cy,cz};
}
export function gradient(y,z,a){
 const q=parameters(y,z),{sh,shp,s,sp,w,wy,wz,c,cy,cz}=q;
 const b=Math.max(y-sh,0)/s,r=Math.hypot(a,b);if(r>1)return null;
 const A=r?a/r:0,B=r?b/r:0,m=Math.min(w,s),my=w<s?wy:0,mz=w<s?wz:sp;
 const g=[.5*m*A/w,.5*(-m*A*(cy+a*wy)/w+(y>sh?m*B/s:0)+(r-1)*my),.5*(-m*A*(cz+a*wz)/w-(y>sh?m*B*(shp+b*sp)/s:0)+(r-1)*mz)];
 const x=c+a*w, sides=(r-1)*m*.5;
 return {g,norm:Math.hypot(...g),p:[x,y,z],a,b,r,sides,inside:Math.max((z-backZ(x,y))*.45,(localFloor(x,z)-y)*.8,(-10.5-z)*.8)<0};
}
if(process.argv[1]?.endsWith('gradient.mjs')){
 let largest={norm:0},activeLargest={norm:0},count=0;
 for(let iz=0;iz<=512;iz++)for(let iy=0;iy<=192;iy++)for(let ia=0;ia<=64;ia++){
  const q=gradient(-.11+5.01*iy/192,-10.5+14.62*iz/512,-1+2*ia/64);if(!q)continue;count++;
  if(q.norm>largest.norm)largest=q;if(q.inside&&q.norm>activeLargest.norm)activeLargest=q;
 }
 console.log(JSON.stringify({count,largest,activeLargest},null,2));
}
