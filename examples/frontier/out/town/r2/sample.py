import sys, numpy as np
from PIL import Image
BOX={"roof":(180,222,270,242),"plaster":(228,318,290,333),"tower_body":(868,160,888,225),"tower_yellow":(818,300,868,310),"hut_white":(958,380,978,410),"cliff_shade_R":(1243,160,1283,260),"cliff_far":(1018,160,1068,210),"rock_top":(798,410,838,430)}
lin=lambda c: np.where(c>0.04045,((c+0.055)/1.055)**2.4,c/12.92)
def sample(png,boxes=BOX):
    a=np.asarray(Image.open(png).convert("RGB")).astype(np.float64)
    out={}
    for n,b in boxes.items():
        p=a[b[1]:b[3],b[0]:b[2]].reshape(-1,3); med=np.median(p,axis=0); out[n]=med
        print("%-14s median sRGB (%3d,%3d,%3d) std %s lin %s"%(n,*med,p.std(axis=0).round(0),lin(med/255).round(3)))
    return out
if __name__=="__main__": sample(sys.argv[1])
