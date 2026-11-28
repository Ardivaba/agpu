# The camera this scene's sky was drawn for (see LOOK.md): fov 40 vertical, pitched PITCH up, looking down -Z.
# The ground's far edge (the true horizon) is row 380 of 724 in the reference.
import math
W,H,FOV,PITCH=1288,724,40.0,1.04
def px2dir(x,y):
    t=math.tan(math.radians(FOV/2)); p=math.radians(PITCH)
    nx=(x-W/2)/(H/2)*t; ny=(H/2-y)/(H/2)*t
    f=(0,math.sin(p),-math.cos(p)); u=(0,math.cos(p),math.sin(p))
    d=(nx, f[1]+ny*u[1], f[2]+ny*u[2]); l=math.sqrt(sum(c*c for c in d))
    return tuple(c/l for c in d)
def px2azel(x,y):
    d=px2dir(x,y); return (math.degrees(math.atan2(d[0],-d[2])), math.degrees(math.asin(d[1])))
def angle(a,b): return math.degrees(math.acos(max(-1,min(1,sum(p*q for p,q in zip(a,b))))))
