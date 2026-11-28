import sys, numpy as np
from PIL import Image
A=np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(int)
def m(n,box,f):
    reg=A[box[1]:box[3],box[0]:box[2]].reshape(-1,3); s=reg[f(reg)]; print('%-16s n %5d median'%(n,len(s)), np.median(s,axis=0) if len(s) else None)
m('plaster lit',(130,280,520,420),lambda r:(r[:,0]>180)&(r[:,1]>150)&(r[:,2]>100)&(r[:,0]-r[:,2]<110))
m('roof lit',(140,240,500,290),lambda r:(r[:,0]>170)&(r[:,1]<140)&(r[:,2]<90))
m('tower white lit',(760,100,900,330),lambda r:(r[:,0]>200)&(r[:,1]>185)&(r[:,2]>150))
m('tower yellow',(760,100,900,330),lambda r:(r[:,0]>190)&(r[:,1]>110)&(r[:,2]<90)&(r[:,1]<200))
m('hut white lit',(880,330,1000,450),lambda r:(r[:,0]>190)&(r[:,1]>170)&(r[:,2]>140))
