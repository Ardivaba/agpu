# The Frontier "harvest" key-art layout. Objects are placed from reference pixels (1288 x 724) through the matched
# camera; gen.py turns this into ../../../harvest.json. Model names resolve in harvest/models, outpost/models, models.
import random
from lib import *
import params as P, terrain

GY0 = terrain.height(P.CAM_X, P.CAM_Z)                 # the ground under the camera
CAM = Cam(pos=(P.CAM_X, P.EYE, P.CAM_Z), pitch=P.PITCH, fov=40.0)   # the eye is P.EYE above the figures' level; its feet stand on the terrain (GY0)

def G(x, y):
    """the terrain point seen at pixel (x, y) (None if the ray misses it)."""
    return terrain.hit(CAM.pos, CAM.ray(x, y))
def at(x, ybase, sink=0.0):
    p = G(x, ybase); return [float(p[0]), float(p[1]) - sink, float(p[2])]
def polar(x, dist, lift=0.0):
    """on the terrain at horizontal distance dist from the camera, in the vertical plane through pixel column x."""
    d = CAM.ray(x, CAM.horizon() + 1); a = math.atan2(d[0], -d[2])
    px = CAM.pos[0] + dist * math.sin(a); pz = CAM.pos[2] - dist * math.cos(a)
    return [px, terrain.height(px, pz) + lift, pz]
def atdepth(x, y, depth):
    d = CAM.ray(x, y); return (CAM.pos + d * (depth / float(d @ CAM.fwd))).tolist()
def pxm(pos): return CAM.f / float(CAM.project(pos)[1][0])

OBJS = []          # every entity but the ground and the FPS camera, in order
def add(model, pos, yaw=0.0, scale=1.0, pitch=0.0, roll=0.0, group=None, **kw):
    o = dict(model=model, pos=[float(c) for c in pos], q=quat(yaw, pitch, roll), yaw=yaw, scale=scale, group=group, **kw)
    OBJS.append(o); return o
def have(model):
    try: model_rel(model); return True
    except FileNotFoundError: return False

exec(open(os.path.join(HERE, 'scene.py')).read())

def ALL(): return OBJS
if __name__ == '__main__':
    print('camera', np.round(CAM.pos, 3), 'pitch', CAM.pitch, 'horizon row %.1f' % CAM.horizon())
    for i, o in enumerate(OBJS):
        print('%3d %-34s pos %-28s dist %6.1f yaw %7.1f scale %s' % (i + 2, o.get('model', o.get('mesh')), np.round(o['pos'], 2), float(np.linalg.norm((np.array(o['pos']) - CAM.pos)[[0, 2]])), o.get('yaw', 0), np.round(o['scale'], 3)))
