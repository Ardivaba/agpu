# usage: compare.py [render.png] -> side_by_side.png, sky_compare.png and the bare-sky colour error against the reference
import sys, numpy as np
from PIL import Image
r=sys.argv[1] if len(sys.argv)>1 else 'test.png'
ref=Image.open('reference_1288.png').convert('RGB'); out=Image.open(r).convert('RGB').resize(ref.size)
def pair(box,name,scale=1):
    a=ref.crop(box); b=out.crop(box)
    if scale!=1: a=a.resize((int(a.width*scale),int(a.height*scale)),Image.LANCZOS); b=b.resize(a.size,Image.LANCZOS)
    im=Image.new('RGB',(a.width,a.height*2+4),'black'); im.paste(a,(0,0)); im.paste(b,(0,a.height+4)); im.save(name)
pair((0,0,1288,724),'side_by_side.png'); pair((0,0,1288,340),'sky_compare.png'); pair((0,0,560,200),'planet_compare.png',2)
pair((230,170,560,400),'smoke_compare.png',2); pair((400,280,1288,470),'mist_compare.png',1.4)
A=np.asarray(ref).astype(float); B=np.asarray(out).astype(float)
yy,xx=np.mgrid[0:724,0:1288].astype(float)
m=(yy<212)
m&=~((xx<530)&(yy<170)); m&=~(np.abs(yy-(185-0.335*(xx-290)))<34); m&=~((xx>860)&(yy<70)&(yy>8)); m&=~((xx>250)&(xx<400)&(yy>170)); m&=~((xx>880)&(xx<1070)&(yy>195))
m|=(yy>=212)&(yy<322)&(xx>585)&(xx<655)
e=np.abs(A-B)[m]
print('bare sky pixels %d: mean abs err per channel %s, all %.2f, 95th percentile %.1f, worst %.0f'%(m.sum(),e.mean(0).round(2),e.mean(),np.percentile(e,95),e.max()))
