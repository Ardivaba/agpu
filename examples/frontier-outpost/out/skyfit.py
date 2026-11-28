# Fits the sky gradient (keys by wall elevation) and the vignette to the reference's bare sky. Prints GLSL.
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
qx=(xx+.5)/W*2-1; qy=1-(yy+.5)/H*2
# bare sky: above the mountains, clear of the planets, the shaft, the drone and the lens specks
m=(yy<212)
m&=~((xx<530)&(yy<170))                       # planet and moon
m&=~(np.abs(yy-(185-0.335*(xx-290)))<34)       # the shaft
m&=~((xx>860)&(yy<70)&(yy>8))                  # its faint continuation
m&=~((xx>250)&(xx<400)&(yy>170))               # drone and its glow
m&=~((xx>880)&(xx<1070)&(yy>195))
m|=(yy>=212)&(yy<322)&(xx>585)&(xx<655)        # the gap between the mountains, down towards the horizon
m|=(yy>=212)&(yy<262)&(xx>30)&(xx<240)
m|=(yy>=212)&(yy<250)&(xx>1090)
sub=m&(xx%4==0)&(yy%4==0)
EL,QX,QY,REF=el[sub],qx[sub],qy[sub],ref[sub]
NK=15; E0=-0.6; ST=(22.2-E0)/(NK-1)
def model(v,EL=EL,QX=QX,QY=QY):
    keys=v[:NK*3].reshape(NK,3); k,w,pw,rl,rr,g,b=v[NK*3:]
    tt=np.clip((EL-E0)/ST,0,NK-1.001); i=tt.astype(int); f=(tt-i)[:,None]
    col=keys[i]*(1-f)+keys[i+1]*f
    vg=np.minimum(k*(QX*QX+w*QY*QY)**pw,1)[:,None]
    tgt=np.stack([rl+(rr-rl)*(QX*.5+.5),g+0*QX,b+0*QX],1)
    return np.clip(col*(1-vg)+tgt*vg,0,1)
def res(v):
    keys=v[:NK*3].reshape(NK,3)
    return np.r_[(model(v)-REF).ravel(), 0.05*np.diff(keys,2,axis=0).ravel()]   # a little smoothness between keys
v0=np.r_[np.tile([.8,.9,.8],NK), .22,.47,2.0,.2,.4,0,0]
lo=np.r_[np.zeros(NK*3), 0,0,1,0,0,0,0]; hi=np.r_[np.full(NK*3,1.25), 1,2,4,.6,.8,.3,.3]
r=least_squares(res,v0,bounds=(lo,hi),max_nfev=200)
v=r.x; e=np.abs(model(v)-REF)*255
print('sky pixels',len(EL),'mean abs err %.2f  per channel'%e.mean(), e.mean(0).round(2),'p95 %.1f'%np.percentile(e,95))
print('E0',E0,'STEP',round(ST,4))
print(',\n'.join('    RGB(%d, %d, %d)'%tuple((k*255).round()) for k in v[:NK*3].reshape(NK,3)))
print('vignette k %.4f w %.3f pow %.3f target rL %.3f rR %.3f g %.3f b %.3f'%tuple(v[NK*3:]))
np.save('skyfit.npy',v)
full=model(v,el.ravel(),qx.ravel(),qy.ravel()).reshape(H,W,3)
Image.fromarray((full*255).round().astype(np.uint8)).save('skyfit_model.png')
mm=np.where(m[...,None],ref,ref*0.35); Image.fromarray((mm*255).astype(np.uint8)).save('skyfit_mask.png')
