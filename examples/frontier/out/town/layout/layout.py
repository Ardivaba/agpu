# The Frontier "town" layout: a street seen from a raised eye through a level, shifted camera. Objects are placed from
# reference pixels (1288 x 725) on the flat ground; gen.py writes ../../../town.json.
import random, importlib
from lib import *
import params as P
GY0 = 0.0
CAM = Cam(pos=(P.CAM_X, P.EYE, P.CAM_Z), pitch=P.PITCH, fov=P.FOV, shift=P.SHIFT)
def G(x, y, gy=0.0): return CAM.ground(x, y, gy)
OBJS = []
def add(model, pos, yaw=0.0, scale=1.0, pitch=0.0, roll=0.0, group=None, **kw):
    o = dict(model=model, pos=[float(c) for c in pos], q=quat(yaw, pitch, roll), yaw=yaw, scale=scale, group=group, **kw); OBJS.append(o); return o
exec(open(os.path.join(HERE, 'scene.py')).read())
def ALL(groups=None): return [o for o in OBJS if groups is None or o.get('group') in groups]
if __name__ == '__main__':
    print('camera', np.round(CAM.pos, 3), 'fov', CAM.fov, 'horizon row %.1f' % CAM.horizon())
    for i, o in enumerate(OBJS): print('%3d %-10s %-34s pos %-26s yaw %6.1f scale %s' % (i + 1, o.get('group'), o.get('name', o.get('model', o.get('mesh'))), np.round(o['pos'], 2), o.get('yaw', 0), np.round(o['scale'], 3)))
