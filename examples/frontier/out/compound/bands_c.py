# usage: bands_c.py render.png [-q]   tone of regions of the render against the reference (1288 x 725): luminance
# percentiles (5/25/50/75/95) and mean colour per region, and the mean absolute error over all of them.
# Regions are screen boxes on things that are in both pictures; statistics, not pixels, so small misplacements cost little.
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys, numpy as np
from PIL import Image
D=AGPU+'/examples/frontier/out/compound/'
ref=np.asarray(Image.open(D+'reference_1288.png').convert('RGB')).astype(float)
out=np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((1288,725))).astype(float)
R={'sky band':(300,0,1180,22),'far desert rows 85-150':(420,85,1080,150),
   'dirt far (behind pad)':(450,245,600,300),'dirt mid left':(180,400,260,560),'dirt mid':(480,470,760,585),'dirt right':(1000,300,1070,360),'dirt front':(250,540,1100,590),
   'far wall':(370,180,1085,238),'near wall':(105,605,1185,668),'left wall':(60,300,150,360),'right wall':(1130,220,1270,330),
   'tower':(232,150,352,285),'left hut':(0,362,165,535),'right hut':(1068,285,1245,445),'pad':(465,285,785,455),
   'crates left':(262,400,462,522),'crates right':(782,438,1002,562),'crates far':(830,278,1000,368),'domed building':(595,120,845,270),
   'whole yard':(100,245,1190,590),'rocks bottom':(0,600,250,725),'rows 0-120':(0,0,1288,120),'rows 590-725':(0,590,1288,725)}
L=np.array([.2126,.7152,.0722]); E=[]
for n,b in R.items():
    st=lambda I:(lambda p:np.r_[np.percentile(p@L,[5,25,50,75,95]),p.mean(0)])(I[b[1]:b[3],b[0]:b[2]].reshape(-1,3))
    a,c=st(ref),st(out); E.append(np.abs(a-c))
    if '-q' not in sys.argv: print('%-22s ref lum %s rgb %s\n%-22s out lum %s rgb %s'%(n,a[:5].round().astype(int),a[5:].round().astype(int),'',c[:5].round().astype(int),c[5:].round().astype(int)))
E=np.array(E)
print('BANDS mean abs err: all %.2f | lum percentiles %.2f (p5 %.1f p25 %.1f p50 %.1f p75 %.1f p95 %.1f) | mean rgb %.2f'%((E.mean(),E[:,:5].mean())+tuple(E[:,:5].mean(0))+(E[:,5:].mean(),)))
