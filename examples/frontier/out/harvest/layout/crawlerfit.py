# Camera fit on the crawler: the one big rigid object of known size. The camera sits at the origin; free are its pitch
# and the crawler's pose relative to it (pixel column of its origin, horizontal distance, yaw, height of its base
# relative to the eye), at scale 1 and fov 40, by the chamfer distance of its outline to the reference's edges.
# usage: crawlerfit.py yaw0 dist0 [pitch0]
import sys, cv2
from lib import *
from scipy.optimize import minimize
MODEL = find(sys.argv[4] if len(sys.argv) > 4 else 'SM_Veh_Harvester_01_Body_')
refc = cv2.resize(cv2.imread(REF), (W, H), interpolation=cv2.INTER_AREA)
BOX = (160, 120, 880, 415)
e = np.zeros((H, W), 'uint8')
for c in range(3): e |= cv2.Canny(cv2.GaussianBlur(refc[..., c], (3, 3), 0), 40, 110)
m = np.zeros((H, W), 'uint8'); m[BOX[1]:BOX[3], BOX[0]:BOX[2]] = 1
for (x0, y0, x1, y1) in [(90, 290, 440, 620), (560, 430, 680, 570)]: m[y0:y1, x0:x1] = 0      # the figures in front of it
e = e * m; dt = cv2.distanceTransform((e == 0).astype('uint8'), cv2.DIST_L2, 3); CAP = 10.0
valid = m > 0
def place(p):
    pitch, x, d, yaw, yb = p
    cam = Cam(pos=(0, 0, 0), pitch=pitch, fov=40.0)
    a = math.atan((x - W / 2) / cam.f)
    return cam, [d * math.sin(a), yb, -d * math.cos(a)], quat(yaw)
def sil(p):
    cam, pos, q = place(p); return np.asarray(mask(cam, MODEL, pos, q, 1.0)) > 0
def cost(p):
    o = outline(sil(p)) & valid
    return CAP if o.sum() < 50 else float(np.minimum(dt[o], CAP).mean())
if __name__ == '__main__':
    yaw0 = float(sys.argv[1]); d0 = float(sys.argv[2]); p0 = float(sys.argv[3]) if len(sys.argv) > 3 else 3.2
    x = np.array([p0, 520, d0, yaw0, -1.5]); st = [1.5, 30, 3, 10, 0.6]
    print('start', round(cost(x), 3)); sys.stdout.flush()
    for k in range(3):
        s = [a * (1.0, -0.5, 0.3)[k] for a in st]
        r = minimize(cost, x, method='Nelder-Mead', options={'xatol': 0.01, 'fatol': 1e-4, 'maxiter': 500, 'initial_simplex': [x] + [x + np.eye(5)[i] * s[i] for i in range(5)]})
        x = r.x; print('pass', k, round(r.fun, 4), np.round(x, 3).tolist()); sys.stdout.flush()
    a = cv2.cvtColor(refc, cv2.COLOR_BGR2RGB).copy(); a[outline(sil(x))] = (0, 255, 255)
    Image.fromarray(a).save('crawlerfit_%s.png' % sys.argv[1])
    print('RESULT yaw0 %s: cost %.3f pitch %.3f x %.2f d %.3f yaw %.2f ybase %.3f' % (sys.argv[1], r.fun, *x))
