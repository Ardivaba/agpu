# usage: gains.py look_render.png   for the assets teammate: per model region, lit and shaded mean colour (picture vs ours,
# with the pass on) and the albedo gain that would bring ours to the picture: (picture / ours) ^ 2.2 per channel on
# the lit mean, to multiply into the bake as it stands (clamped 0.3 .. 3).
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys, numpy as np
from PIL import Image
D=AGPU+'/examples/frontier/out/town/'
ref=np.asarray(Image.open(D+'reference_1288.png').convert('RGB')).astype(float)
out=np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((1288,725))).astype(float)
R={'shop plaster':(190,300,460,345),'shop roof band':(200,215,480,270),'tower body':(790,100,900,250),'hut':(890,330,950,410),'harvester':(1010,380,1270,500),
   'cliff near left':(130,40,260,160),'cliff behind shop':(480,200,560,330),'cliff right wall':(1100,180,1288,300),'rocks left corner':(0,600,120,725),'rocks right corner':(1110,580,1288,725)}
L=np.array([.2126,.7152,.0722])
def st(I,b):
    p=I[b[1]:b[3],b[0]:b[2]].reshape(-1,3); l=p@L; lo,hi=np.percentile(l,[35,65])
    return p[l>=hi].mean(0), p[l<=lo].mean(0)
print('| region (picture box) | picture lit | picture shade | ours lit | ours shade | gain on the bake as it stands |\n|---|---|---|---|---|---|')
for n,b in R.items():
    a,c=st(ref,b),st(out,b); g=np.clip((np.maximum(a[0],1)/np.maximum(c[0],1))**2.2,0.3,3)
    f=lambda v:'(%d, %d, %d)'%tuple(v.round())
    print('| %s %s | %s | %s | %s | %s | %.2f, %.2f, %.2f |'%(n,b,f(a[0]),f(a[1]),f(c[0]),f(c[1]),*g))
