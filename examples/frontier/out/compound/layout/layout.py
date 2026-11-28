# The Frontier "compound" layout: a walled yard seen from a high camera. Objects are placed from reference pixels
# (1288 x 725) on the flat ground through the fitted camera; gen.py writes ../../../compound.json.
import random
from lib import *
import params as P
GY0 = 0.0
CAM = Cam(pos=(P.CAM_X, P.EYE, P.CAM_Z), pitch=P.PITCH, fov=P.FOV, shift=P.SHIFT)
def G(x, y, gy=0.0): return CAM.ground(x, y, gy)
def pxm(pos): return CAM.f / float(CAM.project(pos)[1][0])
OBJS = []
def add(model, pos, yaw=0.0, scale=1.0, pitch=0.0, roll=0.0, group=None, **kw):
    o = dict(model=model, pos=[float(c) for c in pos], q=quat(yaw, pitch, roll), yaw=yaw, scale=scale, group=group, **kw); OBJS.append(o); return o
exec(open(os.path.join(HERE, 'scene.py')).read())
def ALL(): return OBJS
if __name__ == '__main__':
    print('camera', np.round(CAM.pos, 3), 'pitch', CAM.pitch, 'fov', CAM.fov, 'horizon row %.1f' % CAM.horizon())
    for i, o in enumerate(OBJS): print('%3d %-36s pos %-26s yaw %6.1f scale %s' % (i + 1, o.get('name', o.get('model', o.get('mesh'))), np.round(o['pos'], 2), o.get('yaw', 0), np.round(o['scale'], 2)))
