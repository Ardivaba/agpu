# Chamfer fit of a hero's silhouette outline to the reference's edges.
# usage: fit.py <group> [free mask x,d,yaw,s[,pitch]] [cap px]
# The reference's edge map (Canny, inside a box round the object) gives a distance transform; the model's projected
# outline (all models of the group, as layout.py places them) is moved to minimise its mean distance to an edge.
import sys, cv2, importlib
from lib import *
from scipy.optimize import minimize
import params as P, layout
cam = layout.CAM
refc = cv2.imread(os.path.join(ROOT, 'out', 'reference.png')); refc = cv2.resize(refc, (W, H), interpolation=cv2.INTER_AREA)
BOX = {'trike': (130, 415, 450, 625), 'rider': (425, 385, 535, 615), 'hover': (600, 405, 935, 570), 'drifter': (648, 372, 728, 545),
       'gunner': (1120, 365, 1250, 495), 'rig': (795, 300, 1185, 450), 'truck': (20, 320, 180, 425), 'hand': (190, 365, 215, 422),
       'walker': (722, 368, 752, 420), 'rig2': (570, 340, 712, 394), 'rig3': (438, 345, 506, 392), 'drone': (292, 222, 356, 262), 'turbine': (660, 286, 710, 372)}
def edges(box, lo=40, hi=110):
    e = np.zeros((H, W), 'uint8')
    for c in range(3): e |= cv2.Canny(cv2.GaussianBlur(refc[..., c], (3, 3), 0), lo, hi)
    m = np.zeros((H, W), 'uint8'); m[box[1]:box[3], box[0]:box[2]] = 1
    return e * m
def group_mask(name, p, pitch=None):
    """silhouette of the group's models with the parent at p = [x, d, yaw, s]."""
    objs = [o for o in layout.OBJS if o.get('group') == name]; par = objs[0]
    pos0 = np.array(par['pos']); yaw0 = par['yaw']; s0 = par['scale'] if np.isscalar(par['scale']) else par['scale'][0]
    npos = np.array(layout.polar(p[0], p[1], pos0[1])); m = Image.new('L', (W, H), 0)
    for o in objs:
        rel = qrot(quat(-yaw0), np.array(o['pos']) - pos0) / s0
        pos = npos + qrot(quat(p[2]), rel * p[3])
        sc = np.array([o['scale']] * 3 if np.isscalar(o['scale']) else o['scale'], float) / s0 * p[3]
        q = quat(p[2] + o['yaw'] - yaw0, pitch if (pitch is not None and o is par) else o.get('pitch_deg', 0), o.get('roll_deg', 0))
        mask(cam, o['model'], pos, q, sc, img=m)
    return np.asarray(m) > 0
if __name__ == '__main__':
    name = sys.argv[1]; box = BOX[name]
    free = [float(v) for v in sys.argv[2].split(',')] if len(sys.argv) > 2 else [1, 1, 1, 1]
    cap = float(sys.argv[3]) if len(sys.argv) > 3 else 8.0
    e = edges(box); dt = cv2.distanceTransform((e == 0).astype('uint8'), cv2.DIST_L2, 3)
    p0 = list(P.HERO[name][:4]) + ([P.DRIFTER_PITCH] if len(free) > 4 else [])
    if len(sys.argv) > 4:
        ov = [float(v) for v in sys.argv[4].split(',')]; p0[:len(ov)] = ov
    tag = sys.argv[5] if len(sys.argv) > 5 else ''
    steps = [4, 0.06 * p0[1], 8, 0.05, 4]
    def full(v):
        p = list(p0); j = 0
        for i in range(len(free)):
            if free[i]: p[i] = v[j]; j += 1
        return p
    def cost(v):
        p = full(v); m = group_mask(name, p, p[4] if len(p) > 4 else None); o = outline(m)
        if o.sum() < 20: return cap
        return float(np.minimum(dt[o], cap).mean())
    idx = [i for i in range(len(free)) if free[i]]; v0 = [p0[i] for i in idx]
    best = None
    for k in range(3):
        st = [steps[i] * (1.0, -0.6, 0.35)[k] for i in idx]
        r = minimize(cost, v0 if best is None else best.x, method='Nelder-Mead', options={'xatol': 0.02, 'fatol': 1e-4, 'maxiter': 400,
                     'initial_simplex': [v0 if best is None else list(best.x)] + [[(v0 if best is None else best.x)[j] + (st[j] if j == i else 0) for j in range(len(idx))] for i in range(len(idx))]})
        if best is None or r.fun < best.fun: best = r
    p = full(best.x)
    print('%s: start %.3f -> mean outline-to-edge distance %.3f px   [x %.2f, d %.3f, yaw %.2f, s %.4f%s]' % (name, cost(v0), best.fun, p[0], p[1], p[2], p[3], (', pitch %.2f' % p[4]) if len(p) > 4 else ''))
    m = group_mask(name, p, p[4] if len(p) > 4 else None)
    a = cv2.cvtColor(refc, cv2.COLOR_BGR2RGB).copy(); a[outline(m)] = (0, 255, 255)
    pad = 12; b = (max(box[0] - pad, 0), max(box[1] - pad, 0), min(box[2] + pad, W), min(box[3] + pad, H))
    z = 3 if (b[2] - b[0]) < 420 else 2
    Image.fromarray(a).crop(b).resize(((b[2] - b[0]) * z, (b[3] - b[1]) * z), Image.LANCZOS).save('fit_%s%s.png' % (name, tag))
