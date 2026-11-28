# The camera the compound pass was drawn for (see LOOK.md): fov 40, pitched 28.5 degrees DOWN, looking down -Z, 1288 x 725.
import math
W,H,FOV,PITCH=1288,725,40.0,-28.5
def px2dir(x,y):
    t=math.tan(math.radians(FOV/2)); p=math.radians(PITCH)
    nx=(x-W/2)/(H/2)*t; ny=(H/2-y)/(H/2)*t
    f=(0,math.sin(p),-math.cos(p)); u=(0,math.cos(p),math.sin(p))
    d=(nx, f[1]+ny*u[1], f[2]+ny*u[2]); l=math.sqrt(sum(c*c for c in d))
    return tuple(c/l for c in d)
def px2azel(x,y):
    d=px2dir(x,y); return (math.degrees(math.atan2(d[0],-d[2])), math.degrees(math.asin(d[1])))
