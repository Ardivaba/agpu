# The frontier-outpost key-art layout. Objects are placed from reference pixels (1288 x 724) through the matched
# camera; gen.py turns this into ../../scene.json. Names resolve in models/ first, then in ../frontier/models/.
import random
from lib import *
import params as P

CAM = Cam(pos=(0, P.EYE, 0), pitch=P.PITCH, fov=40.0)

def G(x, y, gy=0.0): return CAM.ground(x, y, gy)
def at(x, ybase, sink=0.0):
    p = G(x, ybase); return [float(p[0]), -sink, float(p[2])]
def polar(x, dist, y=0.0):
    """the point at horizontal distance dist whose ground point (y = 0) shows in pixel column x; returned at height y."""
    a = math.atan((x - W / 2) / CAM.f)
    for _ in range(8):
        px = CAM.project([dist * math.sin(a), 0, -dist * math.cos(a)])[0][0][0]
        a += math.atan((x - px) / CAM.f)
    return [dist * math.sin(a), y, -dist * math.cos(a)]
def atdepth(x, y, depth):
    d = CAM.ray(x, y); return (CAM.pos + d * (depth / float(d @ CAM.fwd))).tolist()
def pxm(pos): return CAM.f / float(CAM.project(pos)[1][0])

OBJS = []          # every entity, in order; ids are index + 2 (the ground is 1)
def add(model, pos, yaw=0.0, scale=1.0, pitch=0.0, roll=0.0, group=None, **kw):
    o = dict(model=model, pos=[float(c) for c in pos], q=quat(yaw, pitch, roll), yaw=yaw, scale=scale, group=group, **kw)
    OBJS.append(o); return o
def child(parent, model, lpos, lyaw=0.0, scale=None, **kw):
    """in the parent's space (position, yaw and uniform scale)."""
    s = parent['scale'] if np.isscalar(parent['scale']) else parent['scale'][0]
    pos = np.array(parent['pos']) + qrot(quat(parent['yaw']), np.array(lpos, float) * s)
    return add(model, pos, parent['yaw'] + lyaw, s if scale is None else scale, group=parent.get('group'), **kw)
def two_point(za, zb, pa, pb):
    """position, yaw and scale that put the model's ground points (0, 0, za) and (0, 0, zb) on pixels pa and pb."""
    A = G(*pa); B = G(*pb); d = A - B; L = float(np.linalg.norm(d))
    yaw = math.degrees(math.atan2(d[0], d[2])) if za > zb else math.degrees(math.atan2(-d[0], -d[2]))
    s = L / abs(za - zb)
    pos = A - qrot(quat(yaw), [0, 0, za * s])
    return [float(pos[0]), 0.0, float(pos[2])], yaw, s

# ---------------------------------------------------------------- heroes (poses from params.py: fitted by fit.py)
def group(name, parts):
    """parts[0] is the parent: (model, tint); the rest (model, local pos, local yaw, tint)."""
    x, d, yaw, s = P.HERO[name][:4]
    sink = P.HERO[name][4] if len(P.HERO[name]) > 4 else 0.0
    par = add(parts[0][0], polar(x, d, -sink), yaw, s, group=name, **parts[0][1])
    for (m, lp, ly, kw) in parts[1:]: child(par, m, lp, ly, **kw)
    return par
TRIKE = group('trike', [('SM_Veh_Bike_01_Alt03B', {})])
x, d, yaw, s = P.HERO['rider']; RIDER = add('CHR_Rider_Trike', polar(x, d), yaw, s, group='rider')
HOVER = group('hover', [('SM_Veh_Bike_02_Alt05B', {})])
x, d, yaw, s = P.HERO['drifter']; DRIFTER = add('CHR_Drifter_Lean', polar(x, d), yaw, s, group='drifter', pitch=P.DRIFTER_PITCH)

exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'rest.py')).read()) if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'rest.py')) else None

def ALL(): return OBJS
if __name__ == '__main__':
    for i, o in enumerate(OBJS):
        print('%3d %-34s pos %-26s dist %6.1f yaw %7.1f scale %s' % (i + 2, o.get('model', o.get('mesh')), np.round(o['pos'], 2), float(np.linalg.norm(np.array(o['pos'])[[0, 2]])), o.get('yaw', 0), np.round(o['scale'], 3)))
