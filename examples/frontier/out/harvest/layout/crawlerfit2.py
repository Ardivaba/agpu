# As crawlerfit.py, with the lens free too: [pitch, fov, x, d, yaw, ybase] (the crawler is big and close enough to show it).
# usage: crawlerfit2.py tag pitch fov x d yaw ybase [model prefix]
import sys, cv2
from lib import *
from scipy.optimize import minimize
args = sys.argv[1:]
MODEL = find(args[7] if len(args) > 7 else 'SM_Veh_Harvester_01_Body_')
refc = cv2.resize(cv2.imread(REF), (W, H), interpolation=cv2.INTER_AREA)
BOX = (160, 120, 880, 415)
e = np.zeros((H, W), 'uint8')
for c in range(3): e |= cv2.Canny(cv2.GaussianBlur(refc[..., c], (3, 3), 0), 40, 110)
m = np.zeros((H, W), 'uint8'); m[BOX[1]:BOX[3], BOX[0]:BOX[2]] = 1
for (x0, y0, x1, y1) in [(90, 290, 440, 620), (560, 430, 680, 570)]: m[y0:y1, x0:x1] = 0
e = e * m; dt = cv2.distanceTransform((e == 0).astype('uint8'), cv2.DIST_L2, 3); CAP = 10.0; valid = m > 0
def place(p):
    pitch, fov, x, d, yaw, yb = p
    cam = Cam(pos=(0, 0, 0), pitch=pitch, fov=fov); a = math.atan((x - W / 2) / cam.f)
    return cam, [d * math.sin(a), yb, -d * math.cos(a)], quat(yaw)
def sil(p, model=None):
    cam, pos, q = place(p); return np.asarray(mask(cam, model or MODEL, pos, q, 1.0)) > 0
def cost(p):
    if not (20 < p[1] < 80): return CAP
    o = outline(sil(p)) & valid
    return CAP if o.sum() < 50 else float(np.minimum(dt[o], CAP).mean())
if __name__ == '__main__':
    x = np.array([float(a) for a in args[1:7]]); st = [1.0, 5, 20, 2, 6, 0.4]
    print('start', round(cost(x), 3)); sys.stdout.flush()
    for k in range(3):
        s = [a * (1.0, -0.5, 0.3)[k] for a in st]
        r = minimize(cost, x, method='Nelder-Mead', options={'xatol': 0.01, 'fatol': 1e-4, 'maxiter': 600, 'initial_simplex': [x] + [x + np.eye(6)[i] * s[i] for i in range(6)]})
        x = r.x; print('pass', k, round(r.fun, 4), np.round(x, 3).tolist()); sys.stdout.flush()
    a = cv2.cvtColor(refc, cv2.COLOR_BGR2RGB).copy(); a[outline(sil(x, find('SM_Veh_Harvester_01_Alt')))] = (255, 0, 255); a[outline(sil(x))] = (0, 255, 255)
    Image.fromarray(a).save('crawlerfit2_%s.png' % args[0])
    print('RESULT %s: cost %.3f pitch %.3f fov %.2f x %.2f d %.3f yaw %.2f ybase %.3f' % (args[0], r.fun, *x))
