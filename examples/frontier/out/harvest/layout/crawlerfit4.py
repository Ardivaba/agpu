# The crawler's pose and the lens by matching edges, interior ones included: the crawler alone is rendered by the
# player at each trial pose and the Canny edges of that render are compared with the reference's, both ways (capped
# distance transforms), inside the crawler's area with the figures, teeth and dust masked out.
# p = [cam pitch, fov, x, d, yaw, ybase, crawler pitch (nose down +), crawler roll]
# usage: crawlerfit4.py tag p0..p7 [free mask]
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../../.."))   # the repository root
import sys, cv2, json, subprocess
from lib import *
from scipy.optimize import minimize
args = sys.argv[1:]; tag = args[0]
PARTS = [find('SM_Veh_Harvester_01_Body_'), find('SM_Veh_Harvester_01_Track_01_')]
D = os.path.join(HERE, 'ctest_' + tag); os.makedirs(D, exist_ok=True)
json.dump({"info": {"name": "ctest"}, "sgpu": {"scene": "scene.json"}}, open(os.path.join(D, 'project.json'), 'w'))
refc = cv2.resize(cv2.imread(REF), (W, H), interpolation=cv2.INTER_AREA)
def edges(img):
    e = np.zeros((H, W), 'uint8')
    for c in range(3): e |= cv2.Canny(cv2.GaussianBlur(img[..., c], (3, 3), 0), 40, 110)
    return e
region = np.zeros((H, W), 'uint8'); region[120:440, 150:885] = 1
for (x0, y0, x1, y1) in [(90, 285, 445, 620), (560, 430, 680, 570), (430, 405, 885, 520)]: region[y0:y1, x0:x1] = 0
# only the reference's edges on the crawler itself: its hull is not sky
hsv = cv2.cvtColor(refc, cv2.COLOR_BGR2HSV); notsky = ((hsv[..., 0] < 35) | (hsv[..., 0] > 150) | (hsv[..., 2] < 120)).astype('uint8')
RE = edges(refc) * region; DTR = cv2.distanceTransform((RE == 0).astype('uint8'), cv2.DIST_L2, 3); CAP = 8.0
def render(p, out):
    cam = Cam(pos=(0, 0, 0), pitch=p[0], fov=p[1]); a = math.atan((p[2] - W / 2) / cam.f)
    pos = [p[3] * math.sin(a), p[5], -p[3] * math.cos(a)]
    sc = {"schema": 1, "camera": {"position": [0, 0, 0], "target": cam.target(), "fov": p[1], "near": 0.1, "far": 2000},
          "environment": {"sky_top": [0.3, 0.8, 0.8], "sky_horizon": [0.3, 0.8, 0.8], "sky_ground": [0.3, 0.8, 0.8],
                          "sun": {"direction": [-0.68, -0.69, 0.25], "color": [1, 0.9, 0.8], "intensity": 3, "shadows": False}, "ambient": [0.5, 0.4, 0.35]},
          "meshes": [{"name": n, "gltf": os.path.relpath(model_path(n), D)} for n in PARTS],
          "entities": [{"id": i + 1, "mesh": n, "position": pos, "rotation": list(quat(p[4], p[6], p[7]))} for i, n in enumerate(PARTS)]}
    json.dump(sc, open(os.path.join(D, 'scene.json'), 'w'))
    subprocess.run([AGPU+'/build/sgpu-player', D, '--headless', '--frames', '2', '--width', str(W), '--height', str(H), '--screenshot', out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return cv2.imread(out)
def cost(p):
    if not (25 < p[1] < 75): return 2 * CAP
    img = render(p, os.path.join(D, 't.png')); me = edges(img) * region
    if me.sum() < 200: return 2 * CAP
    dtm = cv2.distanceTransform((me == 0).astype('uint8'), cv2.DIST_L2, 3)
    return float(np.minimum(DTR[me > 0], CAP).mean() + np.minimum(dtm[RE > 0], CAP).mean())
if __name__ == '__main__':
    p0 = np.array([float(a) for a in args[1:9]]); free = [int(c) for c in args[9]] if len(args) > 9 else [1] * 8
    idx = [i for i in range(8) if free[i]]; st = np.array([0.8, 4, 12, 1.2, 4, 0.3, 3, 2])
    def full(v): p = p0.copy(); p[idx] = v; return p
    x = p0[idx]; print('start', round(cost(p0), 3)); sys.stdout.flush()
    for k in range(2):
        s = st[idx] * (1.0, -0.4)[k]
        r = minimize(lambda v: cost(full(v)), x, method='Nelder-Mead', options={'xatol': 0.02, 'fatol': 2e-3, 'maxiter': 260, 'initial_simplex': [x] + [x + np.eye(len(idx))[i] * s[i] for i in range(len(idx))]})
        x = r.x; print('pass', k, round(r.fun, 4), ' '.join('%.3f' % v for v in full(x))); sys.stdout.flush()
    p = full(x); img = render(p, os.path.join(HERE, 'crawlerfit4_%s.png' % tag))
    print('RESULT %s: cost %.3f  %s' % (tag, r.fun, ' '.join('%.3f' % v for v in p)))
