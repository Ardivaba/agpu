# usage: [RAWPNG=raw.png] tonefit2.py tag   fits grade + haze to the reference by band statistics (see bands.py):
# luminance percentiles and mean colour by distance band, row band and hero object. Writes tonefit_<tag>.json.
import sys, json, numpy as np
import tonefit as T
from scipy.optimize import least_squares
from scipy.ndimage import uniform_filter
from PIL import Image
sky,depth,xx,yy=T.sky,T.depth,T.xx,T.yy
base=(~sky)&(uniform_filter(sky.astype(float),9)<0.02)&~((xx>985)&(yy>605))
B=[base&(depth<15),base&(depth>=15)&(depth<30),base&(depth>=30)&(depth<60),base&(depth>=60)&(depth<120),base&(depth>=120),
   base&(yy>=537)&(yy<565),base&(yy>=565)&(yy<600),base&(yy>=600)&(yy<650),base&(yy>=650),
   base&(xx>400)&(xx<640)&(yy>380)&(yy<590)&(depth<40),base&(xx>140)&(xx<370)&(yy<590)&(depth<40),base&(xx>770)&(xx<900)&(yy<545)&(depth>40)&(depth<90),
   base&(xx<400)&(yy>520)&(yy<620),base&(xx>1090)&(yy>470)&(yy<605)]
sub=(xx%3==0)&(yy%3==0)
U=np.zeros_like(base)
for b in B: U|=b
U&=sub
# the pass is evaluated on these pixels only
T.RAW,T.DIST,T.WY,T.EL,T.OPEN,T.VG,T.DEPTH=[a[U] for a in (T.raw,T.dist,T.wy,T.el,T.openv,T.vg,T.depth)]
B=[b[U] for b in B]
def st(I):
    o=[]
    for m in B:
        p=I[m]; o+=list(np.percentile(p@T.LUM,[5,25,50,75,95]))+list(p.mean(0))
    return np.array(o)
REF=st(T.ref[U])
FREE=['gam_r','gam_g','gam_b','gain_r','gain_g','gain_b','sat','con','lift_r','lift_g','lift_b','dens','start','hk','fmax','hz_r','hz_g','hz_b','hzsky']
LO=dict(gam_r=.85,gam_g=.85,gam_b=.85,gain_r=.9,gain_g=.9,gain_b=.9,sat=.9,con=-.2,lift_r=0,lift_g=0,lift_b=0,dens=.002,start=0,hk=0,fmax=.6,hz_r=.8,hz_g=.5,hz_b=.3,hzsky=0)
HI=dict(gam_r=1.6,gam_g=1.6,gam_b=1.6,gain_r=1.3,gain_g=1.3,gain_b=1.3,sat=1.5,con=.8,lift_r=.06,lift_g=.06,lift_b=.06,dens=.08,start=45,hk=.1,fmax=.9,hz_r=1.02,hz_g=.9,hz_b=.7,hzsky=.35)
def res(v,base_):
    p=dict(base_); p.update(zip(FREE,v)); return st(T.render(p))-REF
def fit(start):
    r=least_squares(res,[start[n] for n in FREE],bounds=([LO[n] for n in FREE],[HI[n] for n in FREE]),args=(start,),x_scale=[HI[n]-LO[n] for n in FREE],max_nfev=30)
    p=dict(start); p.update(zip(FREE,r.x)); return p
if __name__=='__main__':
    tag=sys.argv[1]
    start=dict(T.CUR); start.update(bp=0,lift_r=.03,lift_g=.02,lift_b=.03,start=25,dens=.02)
    e0=np.abs(st(T.render(T.CUR,True))-REF).mean()*255
    p=fit(start); e=np.abs(res([p[n] for n in FREE],p)).mean()*255
    print(tag,'bands err: pass as it was %.2f  fitted %.2f'%(e0,e))
    print('  '+'  '.join('%s %.3f'%(n,p[n]) for n in FREE))
    json.dump(p,open(T.O+'tonefit_%s.json'%tag,'w'),indent=1)
    Image.fromarray((T.render(p,full=True)*255).round().astype(np.uint8)).save(T.O+'tonefit_%s.png'%tag)
