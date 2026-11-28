# Fits the town pass's grade, haze and vignette to the reference over the laid-out scene by region statistics
# (luminance percentiles and mean colour of bands_t.py's regions, geometry pixels only; never pixel differences).
# usage: tonefit_t.py tag [raw.png depth.png]   (from mkreal.py + real.sh raw|depth)  -> prints setk.py arguments
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import json, math, sys, re, numpy as np
from PIL import Image
from scipy.optimize import least_squares
D=AGPU+'/examples/frontier/out/town/'
W,H=1288,725
ref=np.asarray(Image.open(D+'reference_1288.png').convert('RGB')).astype(float)/255
raw=np.asarray(Image.open(sys.argv[2] if len(sys.argv)>2 else D+'real_raw.png').convert('RGB')).astype(float)/255
dd=np.asarray(Image.open(sys.argv[3] if len(sys.argv)>3 else D+'real_depth.png').convert('RGB')).astype(float)
depth=2**(((dd[...,0]*256+dd[...,1])/65536)*16-4); sky=dd[...,2]>128
import refcam as C
th=math.tan(math.radians(C.FOV)/2)
yy,xx=np.mgrid[0:H,0:W]; nx=(xx+.5)/W*2-1; ny=1-(yy+.5)/H*2
rayLen=np.sqrt(((nx-C.SHIFT[0])*th*W/H)**2+((ny-C.SHIFT[1])*th)**2+1); dist=depth*rayLen
LUM=np.array([.2126,.7152,.0722])
exec(open(D+'bands_t.py').read().split("L=np.array")[0].split("out=np.asarray")[1].split('\n',1)[1])   # R: the regions
SKIP=('sky top','sky right','planet','tall butte','pale butte','left cliff','right cliff top','right cliff shade','mid mesas','far street','rows 0-120','rows 120-340')   # the grade is fitted on the street; the far layers' haze is set by eye
B=[]; NB=[]
for n,b in R.items():
    if n in SKIP: continue
    m=np.zeros((H,W),bool); m[b[1]:b[3],b[0]:b[2]]=True
    B.append(m); NB.append(n)
src=open(D+'skytest/image.glsl').read()
def K(name):
    m=re.search(r'const \w+\s+%s\s*=\s*(?:vec3\()?([-0-9., ]+)\)?;'%name,src); v=[float(x) for x in m.group(1).split(',')]; return v if len(v)>1 else v[0]
P0={}
for n,k in (('gam','GRADE_GAMMA'),('gain','GRADE_GAIN'),('lift','GRADE_LIFT'),('warm','GRADE_WARM'),('hz','HAZE_COLOR'),('vc','VIGNETTE_COLOR')):
    P0.update(zip([n+'_r',n+'_g',n+'_b'],K(k)))
P0.update(con=K('GRADE_CONTRAST'),sat=K('GRADE_SATURATION'),hd=K('HAZE_DENSITY'),hs=K('HAZE_START'),hmax=K('HAZE_MAX'),hsh=K('HAZE_SHADE'),vk=K('VIGNETTE'))
sub=(xx%3==0)&(yy%3==0)
def st(I,S,masks):
    o=[]
    for m in masks:
        p=I[m]
        if S is not None: p=p[~S[m]] if (~S[m]).sum()>30 else p
        o+=list(np.percentile(p@LUM,[5,25,50,75,95]))+list(p.mean(0))
    return np.array(o)
U=np.zeros((H,W),bool)
for m in B: U|=m
U&=sub&~sky
MS=[m[U] for m in B]                      # each region as a mask over the union's pixels
print('regions without geometry (left out):',[n for n,m in zip(NB,MS) if m.sum()<40])
MS=[m for m in MS if m.sum()>=40]
RAWU,DISTU,NXU,NYU=raw[U],dist[U],nx[U],ny[U]
def stu(I):
    o=[]
    for m in MS:
        p=I[m]; o+=list(np.percentile(p@LUM,[5,25,50,75,95]))+list(p.mean(0))
    return np.array(o)
# the reference over the same regions, whole (its sky is part of the picture there; ours is drawn by the pass)
REF=stu(ref[U])
def render(p,raw_,dist_,nx_,ny_):
    v3=lambda n:np.array([p[n+'_r'],p[n+'_g'],p[n+'_b']])
    col=np.minimum(raw_**v3('gam')*v3('gain'),1)
    col=col+(col*col*(3-2*col)-col)*p['con']
    col=np.clip((col@LUM)[...,None]*(1-p['sat'])+col*p['sat'],0,1)
    col=1-(1-col)*(1-v3('lift'))
    lum=col@LUM; mid=4*lum*(1-lum); mx=col.max(-1); mn=col.min(-1)
    u=np.clip(((1-(mx-mn)/np.maximum(mx,1e-3))-0.30)/0.45,0,1); u=u*u*(3-2*u)
    col=col*(1+(v3('warm')-1)*(mid*u)[...,None])
    f=np.minimum(1-np.exp(-p['hd']*np.maximum(dist_-p['hs'],0)),p['hmax'])[...,None]
    col=col+(v3('hz')*(1+p['hsh']*(lum[...,None]-0.45))-col)*f
    vg=nx_*nx_+0.6*ny_*ny_; vg=np.minimum(p['vk']*vg*vg,1)[...,None]
    return np.clip(col*(1-vg)+v3('vc')*vg,0,1)
FREE=['gam_r','gam_g','gam_b','gain_r','gain_g','gain_b','con','sat','lift_r','lift_g','lift_b','warm_r','warm_g','warm_b','vk','vc_r','vc_g','vc_b']
LO=dict(gam_r=.8,gam_g=.8,gam_b=.8,gain_r=.9,gain_g=.9,gain_b=.9,con=0,sat=.95,lift_r=0,lift_g=0,lift_b=0,warm_r=.95,warm_g=.9,warm_b=.8,hd=.001,hs=20,hz_r=.75,hz_g=.5,hz_b=.4,vk=0,vc_r=.1,vc_g=.0,vc_b=.0)
HI=dict(gam_r=1.25,gam_g=1.25,gam_b=1.25,gain_r=1.25,gain_g=1.25,gain_b=1.25,con=.6,sat=1.5,lift_r=.07,lift_g=.06,lift_b=.07,warm_r=1.2,warm_g=1.1,warm_b=1.05,hd=.016,hs=60,hz_r=1.0,hz_g=.8,hz_b=.75,vk=.22,vc_r=.5,vc_g=.2,vc_b=.2)
def res(v):
    p=dict(P0); p.update(zip(FREE,v)); return stu(render(p,RAWU,DISTU,NXU,NYU))-REF
if __name__=='__main__':
    x0=[min(max(P0[n],LO[n]+1e-6),HI[n]-1e-6) for n in FREE]
    e0=np.abs(res(x0)).mean()*255
    r=least_squares(res,x0,bounds=([LO[n] for n in FREE],[HI[n] for n in FREE]),x_scale=[HI[n]-LO[n] for n in FREE],max_nfev=25)
    p=dict(P0); p.update(zip(FREE,r.x)); e=np.abs(res(r.x)).mean()*255
    print(sys.argv[1],'regions err (model, no ground detail): as it stands %.2f  fitted %.2f'%(e0,e))
    v3=lambda n:'vec3(%.3f, %.3f, %.3f)'%(p[n+'_r'],p[n+'_g'],p[n+'_b'])
    args=['GRADE_GAMMA="%s"'%v3('gam'),'GRADE_GAIN="%s"'%v3('gain'),'GRADE_CONTRAST=%.3f'%p['con'],'GRADE_SATURATION=%.3f'%p['sat'],'GRADE_LIFT="%s"'%v3('lift'),
          'GRADE_WARM="%s"'%v3('warm'),'VIGNETTE=%.3f'%p['vk'],'VIGNETTE_COLOR="%s"'%v3('vc')]
    print('python3 setk.py '+' '.join(args))
    json.dump(p,open(D+'tonefit_%s.json'%sys.argv[1],'w'),indent=1)
