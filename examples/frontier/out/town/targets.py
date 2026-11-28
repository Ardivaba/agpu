# usage: targets.py render.png   lit and shaded mean colour of regions (brightest 35 % / darkest 35 % by luminance), picture vs render
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys, numpy as np
from PIL import Image
D=AGPU+'/examples/frontier/out/town/'
ref=np.asarray(Image.open(D+'reference_1288.png').convert('RGB')).astype(float)
out=np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((1288,725))).astype(float)
R={'shop wall':(190,300,460,345),'shop roof band':(200,215,480,270),'shop left wall':(130,410,250,540),'tower body':(790,100,900,250),'tower left side':(770,180,810,300),'hut':(890,330,950,410),
   'cliff near left':(130,40,260,160),'cliff behind shop':(480,200,560,330),'cliff middle':(600,90,680,200),'cliff right wall':(1100,180,1288,300),'cliff right top':(1150,60,1288,150),
   'rocks left':(0,600,120,725),'rocks right':(1110,580,1288,725),'harvester':(1010,380,1270,500),'awning shade':(340,400,560,470)}
L=np.array([.2126,.7152,.0722])
def st(I,b):
    p=I[b[1]:b[3],b[0]:b[2]].reshape(-1,3); l=p@L; lo,hi=np.percentile(l,[35,65])
    return p[l>=hi].mean(0).round().astype(int), p[l<=lo].mean(0).round().astype(int)
for n,b in R.items():
    a,c=st(ref,b),st(out,b)
    print('%-18s picture lit %-15s shade %-15s | ours lit %-15s shade %-15s'%(n,tuple(a[0]),tuple(a[1]),tuple(c[0]),tuple(c[1])))
