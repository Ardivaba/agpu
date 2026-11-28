// Conservative interval enclosure of the arch gradient inside its canonical air volume.
// Polar arch coordinates a=r*A,b=r*B have A^2+B^2=1 and 0<=r<=1.
// For either min(width,rise) branch, gradient is affine in r; norm is convex,
// so the two endpoints r=0,1 suffice. A and the authored (y,z) fields use intervals.
const I=x=>Array.isArray(x)?x:[x,x], add=(a,b)=>{a=I(a);b=I(b);return[a[0]+b[0]-1e-12,a[1]+b[1]+1e-12];};
const neg=a=>{a=I(a);return[-a[1],-a[0]];}, sub=(a,b)=>add(a,neg(b));
const mul=(a,b)=>{a=I(a);b=I(b);const p=[a[0]*b[0],a[0]*b[1],a[1]*b[0],a[1]*b[1]];return[Math.min(...p)-1e-12,Math.max(...p)+1e-12];};
const div=(a,b)=>{b=I(b);if(b[0]<=0&&b[1]>=0)throw Error('zero divisor');return mul(a,[1/b[1],1/b[0]]);};
const clip=(a,l,h)=>[Math.max(l,Math.min(h,a[0])),Math.max(l,Math.min(h,a[1]))];
const square=a=>{a=I(a);return[a[0]<=0&&a[1]>=0?0:Math.min(a[0]**2,a[1]**2),Math.max(a[0]**2,a[1]**2)];};
function sin(a){a=I(a);if(a[1]-a[0]>=Math.PI*2)return[-1,1];let lo=Math.min(Math.sin(a[0]),Math.sin(a[1])),hi=Math.max(Math.sin(a[0]),Math.sin(a[1]));for(let k=Math.ceil((a[0]-Math.PI/2)/Math.PI);Math.PI/2+k*Math.PI<=a[1];k++){if(k%2===0)hi=1;else lo=-1;}return[lo-1e-12,hi+1e-12];}
const cos=a=>sin(add(a,Math.PI/2)), s=(a,b,c)=>sin(add(mul(a,b),c)),c=(a,b,d)=>cos(add(mul(a,b),d));
const mag=a=>Math.max(Math.abs(a[0]),Math.abs(a[1]));
function params(y,z){
 const sh=add(1.95,mul(.3,s(z,.73,.4))),shp=mul(.219,c(z,.73,.4));
 const rise=sub(add(add(4.2,mul(.5,s(z,.6,-.6))),mul(.18,s(z,1.4,.7))),sh);
 const sp=sub(add(mul(.3,c(z,.6,-.6)),mul(.252,c(z,1.4,.7))),shp);
 const h=add(add(3.65,mul(.55,s(z,.72,.5))),mul(.22,s(z,1.63,-1))),hp=add(mul(.396,c(z,.72,.5)),mul(.3586,c(z,1.63,-1)));
 const t=clip(div(y,sh),0,1),a=add(mul(1.4,z),mul(.7,y)),b=sub(mul(2.2,z),mul(1.1,y));
 const w=add(add(mul(h,add(.88,mul(.12,t))),mul(.18,sin(a))),mul(.1,sin(b)));
 let ty=[0,0],tz=[0,0];
 if(y[1]>0&&y[0]<sh[1]){
  ty=div(1,sh);tz=neg(div(mul(y,shp),mul(sh,sh)));
  if(y[0]<0||y[1]>sh[0]){ty=[Math.min(0,ty[0]),Math.max(0,ty[1])];tz=[Math.min(0,tz[0]),Math.max(0,tz[1])];}
 }
 const wy=add(mul(mul(.12,h),ty),sub(mul(.126,cos(a)),mul(.11,cos(b))));
 const wz=add(add(mul(hp,add(.88,mul(.12,t))),mul(mul(.12,h),tz)),add(mul(.252,cos(a)),mul(.22,cos(b))));
 const cy=mul(.08,s(z,.5,0)),cz=add(add(mul(.21,c(z,.6,.8)),mul(.252,c(z,1.4,-.7))),mul(mul(.04,y),c(z,.5,0)));
 return{sh,rise,sp,w,wy,wz,cy,cz};
}
function bound(y,z){
 const q=params(y,z);let result=0;
 const above=y[1]>=q.sh[0],below=y[0]<=q.sh[1];
 const angles=[];if(below)angles.push([[-1,-1],[0,0]],[[1,1],[0,0]]);
 if(above)for(let i=0;i<32;i++){const A=[-1+i/16,-1+(i+1)/16],as=square(A),B=[Math.sqrt(Math.max(0,1-as[1])),Math.sqrt(Math.max(0,1-as[0]))];angles.push([A,B]);}
 for(const [A,B]of angles)for(const r of [0,1]){
  const a2=square(A),b2=square(B);
  if(q.rise[0]<=q.w[1]){
   const ratio=clip(div(q.rise,q.w),0,1);
   const gx=mul(ratio,A);
   const gy=sub(sub(B,mul(mul(ratio,A),q.cy)),mul(mul(mul(ratio,r),a2),q.wy));
   const gz=sub(sub(neg(mul(mul(ratio,A),q.cz)),mul(B,mul(.219,c(z,.73,.4)))),add(mul(mul(mul(ratio,r),a2),q.wz),mul(sub(1,mul(r,a2)),q.sp)));
   result=Math.max(result,.5*Math.hypot(mag(gx),mag(gy),mag(gz)));
  }
  if(q.w[0]<=q.rise[1]){
   const ratio=clip(div(q.w,q.rise),0,1);
   const gx=A;
   const gy=sub(sub(mul(ratio,B),mul(A,q.cy)),mul(sub(1,mul(r,b2)),q.wy));
   const gz=sub(sub(neg(mul(A,q.cz)),mul(mul(ratio,B),mul(.219,c(z,.73,.4)))),add(mul(sub(1,mul(r,b2)),q.wz),mul(mul(mul(ratio,r),b2),q.sp)));
   result=Math.max(result,.5*Math.hypot(mag(gx),mag(gy),mag(gz)));
  }
 }
 return result;
}
let largest=0,where,boxes=0;
for(let iz=0;iz<128;iz++)for(let iy=0;iy<64;iy++){
 const y=[-.11+5.01*iy/64,-.11+5.01*(iy+1)/64],z=[-10.5+14.62*iz/128,-10.5+14.62*(iz+1)/128];
 const value=bound(y,z);boxes++;if(value>largest){largest=value;where={y,z};}
}
const back=.45*Math.hypot(.351+.125+.26*5.7,.3125+.18*3.4,1);
const floor=.8*Math.hypot(.045*.72+.035*.33+.02*1.5,1,.045*.35+.035*1.27+.02*1.1+.1*1.5/3.5);
console.log(JSON.stringify({boxes,archGradientBound:largest,where,backGradientBound:back,floorGradientBound:floor,entranceGradientBound:.8,safeInteriorStepFactor:1/Math.max(largest,back,floor,.8)},null,2));
