# Chamfer fit of one figure's outline to the reference's edges at the fitted camera pitch (params.PITCH), fov 40:
# [pixel column, horizontal distance, yaw, height of its origin relative to the eye], scale fixed.
# usage: figfit.py tag model scale x0,y0,x1,y1 x d yaw yb [free mask of 4] [cap]
import sys, cv2
from lib import *
from scipy.optimize import minimize
import params as P
args = sys.argv[1:]; tag, model, scale = args[0], find(args[1]), float(args[2]); box = [int(v) for v in args[3].split(',')]
refc = cv2.resize(cv2.imread(REF), (W, H), interpolation=cv2.INTER_AREA)
e = np.zeros((H, W), 'uint8')
for c in range(3): e |= cv2.Canny(cv2.GaussianBlur(refc[..., c], (3, 3), 0), 40, 110)
m = np.zeros((H, W), 'uint8'); m[box[1]:box[3], box[0]:box[2]] = 1
e = e * m; dt = cv2.distanceTransform((e == 0).astype('uint8'), cv2.DIST_L2, 3); CAP = float(args[9]) if len(args) > 9 else 8.0
cam = Cam(pos=(0, 0, 0), pitch=P.PITCH, fov=40.0)
def sil(p):
    a = math.atan((p[0] - W / 2) / cam.f)
    return np.asarray(mask(cam, model, [p[1] * math.sin(a), p[3], -p[1] * math.cos(a)], quat(p[2]), scale)) > 0
def cost(p):
    o = outline(sil(p)); return CAP if o.sum() < 20 else float(np.minimum(dt[o], CAP).mean())
p0 = np.array([float(a) for a in args[4:8]]); free = [int(c) for c in args[8]] if len(args) > 8 else [1, 1, 1, 1]
idx = [i for i in range(4) if free[i]]; st = np.array([4, 0.06 * p0[1], 10, 0.12])
def full(v): p = p0.copy(); p[idx] = v; return p
x = p0[idx]; c0 = cost(p0)
for k in range(3):
    s = st[idx] * (1.0, -0.5, 0.3)[k]
    r = minimize(lambda v: cost(full(v)), x, method='Nelder-Mead', options={'xatol': 0.01, 'fatol': 1e-4, 'maxiter': 400, 'initial_simplex': [x] + [x + np.eye(len(idx))[i] * s[i] for i in range(len(idx))]})
    x = r.x
p = full(x); print('%s: %.3f -> %.3f px  [x %.2f, d %.3f, yaw %.2f, yb %.3f]' % (tag, c0, r.fun, *p))
a = cv2.cvtColor(refc, cv2.COLOR_BGR2RGB).copy(); a[outline(sil(p))] = (0, 255, 255)
b = (max(box[0] - 10, 0), max(box[1] - 10, 0), min(box[2] + 10, W), min(box[3] + 10, H))
Image.fromarray(a).crop(b).resize(((b[2] - b[0]) * 3, (b[3] - b[1]) * 3), Image.LANCZOS).save('figfit_%s.png' % tag)
