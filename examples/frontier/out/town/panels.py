# usage: panels.py render.png   the tower's plaster (unsaturated warm pixels of its body) by brightness band:
# brightest tenth, 60-80 %, 30-50 %, 5-20 %; picture against the render. The last number is the share of the box that counts.
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys, numpy as np
from PIL import Image
D=AGPU+'/examples/frontier/out/town/'
L=np.array([.2126,.7152,.0722])
def P(f,box=(790,95,905,270)):
    a=np.asarray(Image.open(f).convert('RGB')).astype(float)[box[1]:box[3],box[0]:box[2]].reshape(-1,3)
    sat=(a.max(1)-a.min(1))/np.maximum(a.max(1),1); l=a@L
    m=(sat<0.40)&(a[:,0]>=a[:,2]+6)&(l>45)
    a,l=a[m],l[m]; o=[]
    for q0,q1 in ((90,100),(60,80),(30,50),(5,20)):
        lo,hi=np.percentile(l,[q0,q1]); o.append(tuple(a[(l>=lo)&(l<=hi)].mean(0).round().astype(int)))
    return o,round(m.mean(),2)
print('picture',P(D+'reference_1288.png')); print('ours   ',P(sys.argv[1]))
