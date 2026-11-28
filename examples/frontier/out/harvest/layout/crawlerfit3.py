# The crawler's full pose and the lens: [cam pitch, fov, x, d, yaw, ybase, crawler pitch (nose down +), crawler roll]
# (it stands on a dune slope in the art, so it need not be level). Chamfer distance of the outline of body + tracks to
# the reference's edges. usage: crawlerfit3.py tag p fov x d yaw yb cp cr [free mask of 8]
import sys, cv2
from lib import *
from scipy.optimize import minimize
args = sys.argv[1:]
PARTS = [find('SM_Veh_Harvester_01_Body_'), find('SM_Veh_Harvester_01_Track_01_')]
refc = cv2.resize(cv2.imread(REF), (W, H), interpolation=cv2.INTER_AREA)
BOX = (160, 120, 880, 430)
e = np.zeros((H, W), 'uint8')
for c in range(3): e |= cv2.Canny(cv2.GaussianBlur(refc[..., c], (3, 3), 0), 40, 110)
m = np.zeros((H, W), 'uint8'); m[BOX[1]:BOX[3], BOX[0]:BOX[2]] = 1
for (x0, y0, x1, y1) in [(90, 285, 445, 620), (560, 430, 680, 570), (430, 400, 880, 520)]: m[y0:y1, x0:x1] = 0   # figures, teeth and dust
e = e * m; dt = cv2.distanceTransform((e == 0).astype('uint8'), cv2.DIST_L2, 3); CAP = 10.0; valid = m > 0
def place(p):
    cam = Cam(pos=(0, 0, 0), pitch=p[0], fov=p[1]); a = math.atan((p[2] - W / 2) / cam.f)
    return cam, [p[3] * math.sin(a), p[5], -p[3] * math.cos(a)], quat(p[4], p[6], p[7])
def sil(p, parts=None):
    cam, pos, q = place(p); im = Image.new('L', (W, H), 0)
    for n in (parts or PARTS): mask(cam, n, pos, q, 1.0, img=im)
    return np.asarray(im) > 0
def cost(p):
    if not (25 < p[1] < 75): return CAP
    o = outline(sil(p)) & valid
    return CAP if o.sum() < 50 else float(np.minimum(dt[o], CAP).mean())
if __name__ == '__main__':
    p0 = np.array([float(a) for a in args[1:9]]); free = [int(c) for c in args[9]] if len(args) > 9 else [1] * 8
    idx = [i for i in range(8) if free[i]]; st = np.array([1.0, 5, 20, 2, 6, 0.4, 4, 3])
    def full(v): p = p0.copy(); p[idx] = v; return p
    x = p0[idx]; print('start', round(cost(p0), 3)); sys.stdout.flush()
    for k in range(3):
        s = st[idx] * (1.0, -0.5, 0.3)[k]
        r = minimize(lambda v: cost(full(v)), x, method='Nelder-Mead', options={'xatol': 0.01, 'fatol': 1e-4, 'maxiter': 700, 'initial_simplex': [x] + [x + np.eye(len(idx))[i] * s[i] for i in range(len(idx))]})
        x = r.x; print('pass', k, round(r.fun, 4), np.round(full(x), 3).tolist()); sys.stdout.flush()
    p = full(x); a = cv2.cvtColor(refc, cv2.COLOR_BGR2RGB).copy(); a[outline(sil(p, PARTS + [find('SM_Veh_Harvester_01_Spikes_')]))] = (255, 0, 255); a[outline(sil(p))] = (0, 255, 255)
    Image.fromarray(a).save('crawlerfit3_%s.png' % args[0])
    print('RESULT %s: cost %.3f  %s' % (args[0], r.fun, ' '.join('%.3f' % v for v in p)))
