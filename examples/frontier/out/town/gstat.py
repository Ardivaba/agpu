# usage: gstat.py render.png   lit and shadowed ground colour of a render of the real layout (ground found by depth: real_depth.png)
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys, numpy as np
from PIL import Image
D=AGPU+'/examples/frontier/out/town/'
a=np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(float)
d=np.asarray(Image.open(D+'real_depth.png').convert('RGB')).astype(float)
r=np.asarray(Image.open(D+'real_raw.png').convert('RGB')).astype(float)
depth=2**(((d[...,0]*256+d[...,1])/65536)*16-4)
yy,xx=np.mgrid[0:725,0:1288]
g=(yy>345)&(np.abs(depth-2228.5/np.maximum(yy-335,1))<0.02*depth)&(depth<25)
lum=r@np.array([.2126,.7152,.0722])
lit=g&(lum>125); sh=g&(lum<100)&(lum>40)
print(sys.argv[1].split('/')[-1],'lit',a[lit].mean(0).round(0),'shadow',a[sh].mean(0).round(0),'(ref: lit 222 120 78, shadow 140 70 60)')
