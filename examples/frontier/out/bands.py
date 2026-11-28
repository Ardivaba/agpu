# usage: bands.py render.png [-v]   tone of the geometry against the reference, by distance and by row band:
# luminance percentiles (5/25/50/75/95) and mean colour of each band; prints the mean absolute error over all of them.
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../.."))   # the repository root
import sys, numpy as np
from PIL import Image
from scipy.ndimage import uniform_filter
O=AGPU+'/examples/frontier/out/'
ref=np.asarray(Image.open(O+'reference_1288.png').convert('RGB')).astype(float)
out=np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((1288,724))).astype(float)
dd=np.asarray(Image.open(O+'dbg_depth.png').convert('RGB')).astype(float); sky=dd[...,2]>128
depth=2**(((dd[...,0]*256+dd[...,1])/65536)*16-4)
yy,xx=np.mgrid[0:724,0:1288]
base=(~sky)&(uniform_filter(sky.astype(float),9)<0.02)&~((xx>985)&(yy>605))
L=np.array([.2126,.7152,.0722])
def st(I,m):
    p=I[m]; return np.r_[np.percentile(p@L,[5,25,50,75,95]), p.mean(0)]
B=[('depth < 15 m',base&(depth<15)),('15-30 m',base&(depth>=15)&(depth<30)),('30-60 m',base&(depth>=30)&(depth<60)),('60-120 m',base&(depth>=60)&(depth<120)),('120 m +',base&(depth>=120)),
   ('rows 537-565',base&(yy>=537)&(yy<565)),('rows 565-600',base&(yy>=565)&(yy<600)),('rows 600-650',base&(yy>=600)&(yy<650)),('rows 650-724',base&(yy>=650)),
   ('pod',base&(xx>400)&(xx<640)&(yy>380)&(yy<590)&(depth<40)),('turbine',base&(xx>140)&(xx<370)&(yy<590)&(depth<40)),('tower',base&(xx>770)&(xx<900)&(yy<545)&(depth>40)&(depth<90)),
   ('plants left',base&(xx<400)&(yy>520)&(yy<620)),('plants right',base&(xx>1090)&(yy>470)&(yy<605))]
E_=[]
for n,m in B:
    a=st(ref,m); b=st(out,m); E_.append(np.abs(a-b))
    if '-v' in sys.argv: print('%-13s ref lum %s rgb %s\n%-13s out lum %s rgb %s'%(n,a[:5].round().astype(int),a[5:].round().astype(int),'',b[:5].round().astype(int),b[5:].round().astype(int)))
E_=np.array(E_)
print('BANDS mean abs err: all %.2f | lum percentiles %.2f (p5 %.1f p25 %.1f p50 %.1f p75 %.1f p95 %.1f) | mean rgb %.2f'%((E_.mean(),E_[:,:5].mean())+tuple(E_[:,:5].mean(0))+(E_[:,5:].mean(),)))
