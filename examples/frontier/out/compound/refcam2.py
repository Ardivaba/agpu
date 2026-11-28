# The camera the compound backdrop is drawn for since the lens shift: level, looking down -Z, fov 40, shift (0, 1.483)
# (the picture moved up by 1.483 half-frames), 1288 x 725. Wall angles: u across, v up, both atan of the ray's slope.
import math
W,H,FOV,SY=1288,725,40.0,1.483
def wall(x,y):
    t=math.tan(math.radians(FOV/2)); nx=(x-W/2)/(H/2)*t; ny=((H/2-y)/(H/2)-SY)*t
    return (math.degrees(math.atan(nx)), math.degrees(math.atan(ny)))
