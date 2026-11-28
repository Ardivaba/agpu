# usage: bands_t.py render.png [-q]   tone of regions of the render against the reference (1288 x 725): luminance
# percentiles (5/25/50/75/95) and mean colour per region, and the mean absolute error over all of them.
# Regions are screen boxes on things that are in both pictures; statistics, not pixels, so small misplacements cost little.
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys, numpy as np
from PIL import Image
D=AGPU+'/examples/frontier/out/town/'
ref=np.asarray(Image.open(D+'reference_1288.png').convert('RGB')).astype(float)
out=np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((1288,725))).astype(float)
R={'sky top':(300,0,560,40),'sky right':(1100,0,1180,100),'planet':(960,30,1060,120),
   'tall butte':(605,70,670,150),'pale butte':(1025,150,1080,200),'left cliff':(130,40,260,160),'right cliff top':(1150,60,1288,150),
   'right cliff shade':(1100,180,1288,300),'mid mesas':(480,200,560,330),'far street':(660,340,720,390),
   'road near':(600,660,900,720),'road mid':(700,480,800,600),'ground right lit':(850,560,980,620),'ground by bike':(480,610,580,660),
   'rover shade':(900,515,1000,550),'front shade':(900,670,1000,720),
   'shop wall':(190,300,460,345),'shop roof':(200,215,480,270),'sign':(300,110,460,220),'doorway':(255,410,310,540),'stall':(340,400,560,560),
   'rock piles':(470,650,610,705),'rock pile left':(230,645,340,725),'under awning':(340,400,540,445),'left pole':(45,150,125,600),'shop left wall':(130,410,250,540),'tower left side':(770,180,810,300),'tower upper':(790,80,900,250),'tower lower':(750,300,860,400),'hut':(890,320,960,410),'rover':(1010,380,1270,500),'bike':(590,540,770,640),
   'crates near':(130,570,390,690),'rocks left':(0,600,120,725),'rocks right':(1110,580,1288,725),'slabs':(290,580,480,610),
   'rows 0-120':(0,0,1288,120),'rows 120-340':(0,120,1288,340),'rows 340-600':(0,340,1288,600),'rows 600-725':(0,600,1288,725)}
L=np.array([.2126,.7152,.0722]); E=[]
for n,b in R.items():
    st=lambda I:(lambda p:np.r_[np.percentile(p@L,[5,25,50,75,95]),p.mean(0)])(I[b[1]:b[3],b[0]:b[2]].reshape(-1,3))
    a,c=st(ref),st(out); E.append(np.abs(a-c))
    if '-q' not in sys.argv: print('%-18s ref lum %s rgb %s | out lum %s rgb %s'%(n,a[:5].round().astype(int),a[5:].round().astype(int),c[:5].round().astype(int),c[5:].round().astype(int)))
E=np.array(E)
print('BANDS mean abs err: all %.2f | lum percentiles %.2f (p5 %.1f p25 %.1f p50 %.1f p75 %.1f p95 %.1f) | mean rgb %.2f'%((E.mean(),E[:,:5].mean())+tuple(E[:,:5].mean(0))+(E[:,5:].mean(),)))
