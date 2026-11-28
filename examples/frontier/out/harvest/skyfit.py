# Fits the harvest sky to the reference's bare sky: colour keys by wall elevation, a dust veil towards the left
# (by azimuth), and the vignette. Prints the numbers for harvest_pass.glsl.
import math, numpy as np
from PIL import Image
from scipy.optimize import least_squares
import refcam as C
W,H=1288,724
ref=np.asarray(Image.open('reference_1288.png').convert('RGB')).astype(float)/255
yy,xx=np.mgrid[0:H,0:W].astype(float)
t=math.tan(math.radians(C.FOV/2)); p=math.radians(C.PITCH)
nx=(xx+.5-W/2)/(H/2)*t; ny=(H/2-yy-.5)/(H/2)*t
dy=math.sin(p)+ny*math.cos(p); dz=-math.cos(p)+ny*math.sin(p); dx=nx
l=np.maximum(np.hypot(dx,dz),1e-5); x_=-dz/l-0.8; cc=0.8+0.5*(x_+np.sqrt(x_*x_+0.002)); el=np.degrees(np.arctan2(dy,l*cc))
az=np.degrees(np.arctan2(dx,-dz))
qx=(xx+.5)/W*2-1; qy=1-(yy+.5)/H*2
m=np.zeros((H,W),bool)
m|=(xx<245)&(yy<228)
m|=(xx>=245)&(xx<770)&(yy<112)
m|=(xx>=770)&(xx<880)&(yy<335)&~((xx<812)&(yy>295))
m|=(xx>=880)&(xx<1075)&(yy<300)&~((xx>960)&(xx<1045)&(yy>70)&(yy<232))&~((xx>1040)&(yy>262))
m|=(xx>=1075)&(yy<228)
m&=~((xx>585)&(xx<615)&(yy>100))
sub=m&(xx%4==0)&(yy%4==0)
EL,AZ,QX,QY,REF=el[sub],az[sub],qx[sub],qy[sub],ref[sub]
NK=15; E0=1.0; ST=(23.6-E0)/(NK-1)
def model(v,EL=EL,AZ=AZ,QX=QX,QY=QY):
    keys=v[:NK*3].reshape(NK,3); k,w,pw,vr,vg_,vb, A,a0,aw,dr,dg,db = v[NK*3:]
    tt=np.clip((EL-E0)/ST,0,NK-1.001); i=tt.astype(int); f=(tt-i)[:,None]
    col=keys[i]*(1-f)+keys[i+1]*f
    veil=(A/(1+np.exp((AZ-a0)/aw)))[:,None]
    col=col*(1-veil)+np.array([dr,dg,db])*veil
    vg=np.minimum(k*(QX*QX+w*QY*QY)**pw,1)[:,None]
    return np.clip(col*(1-vg)+np.array([vr,vg_,vb])*vg,0,1)
def res(v):
    keys=v[:NK*3].reshape(NK,3)
    return np.r_[(model(v)-REF).ravel(), 0.05*np.diff(keys,2,axis=0).ravel()]
v0=np.r_[np.tile([.8,.9,.8],NK), .2,.5,2.0,.3,.1,.05, .5,-15,8,.95,.8,.7]
lo=np.r_[np.zeros(NK*3), 0,0,1,0,0,0, 0,-40,2,.5,.4,.3]; hi=np.r_[np.full(NK*3,1.3), 1,2,4,.8,.4,.4, 1,20,30,1.2,1.1,1.0]
r=least_squares(res,v0,bounds=(lo,hi),max_nfev=300)
v=r.x; e=np.abs(model(v)-REF)*255
print('sky pixels',len(EL),'mean abs err %.2f per channel'%e.mean(), e.mean(0).round(2),'p95 %.1f'%np.percentile(e,95))
print('E0',E0,'STEP',round(ST,4))
print(',\n'.join('    RGB(%d, %d, %d)'%tuple((k*255).round()) for k in v[:NK*3].reshape(NK,3)))
print('vignette k %.4f w %.3f pow %.3f target %.3f %.3f %.3f'%tuple(v[NK*3:NK*3+6]))
print('veil A %.3f az0 %.2f width %.2f colour %.3f %.3f %.3f'%tuple(v[NK*3+6:]))
np.save('skyfit.npy',v)
full=model(v,el.ravel(),az.ravel(),qx.ravel(),qy.ravel()).reshape(H,W,3)
Image.fromarray((full*255).round().astype(np.uint8)).save('skyfit_model.png')
mm=np.where(m[...,None],ref,ref*0.35); Image.fromarray((mm*255).astype(np.uint8)).save('skyfit_mask.png')
