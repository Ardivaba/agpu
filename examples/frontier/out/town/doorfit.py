# Measures the layout's 'Doorway glow' card in the world (centre, right axis, normal, half width, half height) from
# its entity and the raw render + depth (real_raw.png, real_depth.png), and writes DOOR_* into the working pass.
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import json, re, math, numpy as np
from PIL import Image
import refcam as C
D=AGPU+'/examples/frontier/out/town/'
s=json.load(open(D+'../../town.json')); e=[x for x in s['entities'] if x.get('name')=='Doorway glow'][0]
q=np.array(e['rotation']); pos=np.array(e['position'])
def rot(v): return v+2*np.cross(q[:3],np.cross(q[:3],v)+q[3]*v)
U,V,N=rot(np.array([1.,0,0])),rot(np.array([0,1.,0])),rot(np.array([0,0,1.]))
raw=np.asarray(Image.open(D+'real_raw.png').convert('RGB')).astype(float)
d=np.asarray(Image.open(D+'real_depth.png').convert('RGB')).astype(float); depth=2**(((d[...,0]*256+d[...,1])/65536)*16-4)
H,W=depth.shape; th=math.tan(math.radians(C.FOV)/2)
yy,xx=np.mgrid[0:H,0:W]; nx=(xx+.5)/W*2-1-C.SHIFT[0]; ny=1-(yy+.5)/H*2-C.SHIFT[1]
P=np.stack([C.POS[0]+nx*th*W/H*depth, C.POS[1]+ny*th*depth, C.POS[2]-depth],-1)-pos
u,v,n=P@U,P@V,P@N
lum=raw@np.array([.2126,.7152,.0722])
best=None
for NN,UU in ((N,U),(U,N)):   # the card's face may be its z or its x plane
    if NN[2]<0: NN=-NN         # normal towards the street (the camera's side)
    UU=np.cross(V,NN)          # right, seen from the street
    n_=P@NN; a_=P@UU
    m=(np.abs(n_)<0.12)&(np.abs(a_)<2)&(np.abs(v)<3)&(lum>170)&(raw[...,1]>raw[...,0])
    if best is None or m.sum()>best[0]: best=(m.sum(),NN,UU,a_[m],v[m])
cnt,NN,UU,a_,v_=best
a0,a1=np.percentile(a_,[0.5,99.5]); v0,v1=np.percentile(v_,[0.5,99.5])
ctr=pos+UU*(a0+a1)/2+V*(v0+v1)/2
print('pixels',cnt,'half width %.2f half height %.2f'%((a1-a0)/2,(v1-v0)/2),'centre',ctr.round(2),'right',UU.round(3),'normal',NN.round(3))
p=D+'skytest/image.glsl'; src=open(p).read()
f=lambda x:'vec3(%.3f, %.3f, %.3f)'%tuple(x)
for k,val in (('DOOR_POS',f(ctr)),('DOOR_RIGHT',f(UU)),('DOOR_NORMAL',f(NN)),('DOOR_HALF','vec2(%.2f, %.2f)'%((a1-a0)/2,(v1-v0)/2))):
    src,nn=re.subn(r'^(const \w+\s+%s\s*=\s*)[^;]*;'%k, lambda m:m.group(1)+val+';', src, count=1, flags=re.M)
    if not nn: print('no',k,'in the pass yet:',val)
open(p,'w').write(src)
