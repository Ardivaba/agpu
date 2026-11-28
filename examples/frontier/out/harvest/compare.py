# usage: compare.py [render.png] -> side_by_side.png, crops, and the bare-sky colour error against the reference
import sys, numpy as np
from PIL import Image
r=sys.argv[1] if len(sys.argv)>1 else 'test.png'
ref=Image.open('reference_1288.png').convert('RGB'); out=Image.open(r).convert('RGB').resize(ref.size)
def pair(box,name,scale=1):
    a=ref.crop(box); b=out.crop(box)
    if scale!=1: a=a.resize((int(a.width*scale),int(a.height*scale)),Image.LANCZOS); b=b.resize(a.size,Image.LANCZOS)
    im=Image.new('RGB',(a.width,a.height*2+4),'black'); im.paste(a,(0,0)); im.paste(b,(0,a.height+4)); im.save(name)
pair((0,0,1288,724),'side_by_side.png'); pair((0,0,1288,400),'sky_compare.png'); pair((760,200,1288,620),'right_compare.png',1.5); pair((0,200,420,420),'left_compare.png',1.5)
A=np.asarray(ref).astype(float); B=np.asarray(out).astype(float)
yy,xx=np.mgrid[0:724,0:1288].astype(float)
m=np.zeros((724,1288),bool)
m|=(xx<245)&(yy<228); m|=(xx>=245)&(xx<770)&(yy<112); m|=(xx>=770)&(xx<880)&(yy<335)&~((xx<812)&(yy>295))
m|=(xx>=880)&(xx<1075)&(yy<300)&~((xx>960)&(xx<1045)&(yy>70)&(yy<232))&~((xx>1040)&(yy>262)); m|=(xx>=1075)&(yy<228)
m&=~((xx>585)&(xx<615)&(yy>100))
if '--mask' in sys.argv: m&=np.asarray(Image.open(sys.argv[sys.argv.index('--mask')+1]).convert('L'))>128   # only where the render itself has sky
e=np.abs(A-B)[m]
print('bare sky pixels %d: mean abs err per channel %s, all %.2f, 95th percentile %.1f, worst %.0f'%(m.sum(),e.mean(0).round(2),e.mean(),np.percentile(e,95),e.max()))
