# One object's pose by matching edges (interior ones included) between a player render of it alone and the drawing,
# under the level, shifted camera of params.py. p = [ground pixel x, ground row, yaw, scale, height ratio, fov]:
# the object stands on the ground where pixel (x, row) sees it. usage:
#   fitc.py tag model[+model] x0,y0,x1,y1 x row yaw scale [free mask of 6, default 111100] [hratio] [fov] [local offsets ; separated x,y,z per model]
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../../.."))   # the repository root
import sys, cv2, json, subprocess
from lib import *
from scipy.optimize import minimize
import params as P
args = sys.argv[1:]; tag = args[0]; MODELS = [find(m) for m in args[1].split('+')]; box = [int(v) for v in args[2].split(',')]
D = os.path.join(HERE, 'ctest_' + tag); os.makedirs(D, exist_ok=True)
json.dump({"info": {"name": "ctest"}, "sgpu": {"scene": "scene.json"}}, open(os.path.join(D, 'project.json'), 'w'))
refc = cv2.resize(cv2.imread(REF), (W, H), interpolation=cv2.INTER_AREA)
def edges(img):
    e = np.zeros((H, W), 'uint8')
    for c in range(3): e |= cv2.Canny(cv2.GaussianBlur(img[..., c], (3, 3), 0), 40, 110)
    return e
region = np.zeros((H, W), 'uint8'); region[max(box[1], 0):box[3], max(box[0], 0):box[2]] = 1
RE = edges(refc) * region; DTR = cv2.distanceTransform((RE == 0).astype('uint8'), cv2.DIST_L2, 3); CAP = 6.0
def cam_of(fov): return Cam(pos=(P.CAM_X, P.EYE, 0), pitch=0.0, fov=fov, shift=P.SHIFT)
def place(p):
    cam = cam_of(p[5]); g = cam.ground(p[0], p[1]); return cam, [float(g[0]), 0.0, float(g[2])]
def render(p, out):
    cam, pos = place(p)
    sc = {"schema": 1, "camera": {"position": [P.CAM_X, P.EYE, 0], "target": [P.CAM_X, P.EYE, -10], "fov": p[5], "near": 0.1, "far": 2000, "shift": list(P.SHIFT)},
          "environment": {"sky_top": [0.75, 0.3, 0.2], "sky_horizon": [0.75, 0.3, 0.2], "sky_ground": [0.75, 0.3, 0.2],
                          "sun": {"direction": [-0.5, -0.75, -0.4], "color": [1, 0.95, 0.9], "intensity": 3, "shadows": False}, "ambient": [0.5, 0.45, 0.4]},
          "meshes": [{"name": n, "gltf": os.path.relpath(model_path(n), D)} for n in MODELS],
          "entities": [{"id": i + 1, "mesh": n, "position": pos, "rotation": list(quat(p[2])), "scale": [p[3], p[3] * p[4], p[3]]} for i, n in enumerate(MODELS)]}
    json.dump(sc, open(os.path.join(D, 'scene.json'), 'w'))
    subprocess.run([AGPU+'/build/sgpu-player', D, '--headless', '--frames', '2', '--width', str(W), '--height', str(H), '--screenshot', out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return cv2.imread(out)
def cost(p):
    if p[3] <= 0.05 or not (15 < p[5] < 90) or p[4] < 0.3: return 3 * CAP
    img = render(p, os.path.join(D, 't.png')); me = edges(img) * region
    if me.sum() < 30: return 3 * CAP
    dtm = cv2.distanceTransform((me == 0).astype('uint8'), cv2.DIST_L2, 3)
    return float(np.minimum(DTR[me > 0], CAP).mean() + 0.6 * np.minimum(dtm[RE > 0], CAP).mean())
if __name__ == '__main__':
    p0 = np.array([float(a) for a in args[3:7]] + [float(args[8]) if len(args) > 8 else 1.0, float(args[9]) if len(args) > 9 else P.FOV])
    free = [int(c) for c in args[7]] if len(args) > 7 else [1, 1, 1, 1, 0, 0]
    idx = [i for i in range(6) if free[i]]; st = np.array([5, 5, 10, 0.1 * p0[3], 0.12, 5])
    def full(v): p = p0.copy(); p[idx] = v; return p
    x = p0[idx]; c0 = cost(p0)
    for k in range(2):
        s = st[idx] * (1.0, -0.4)[k]
        r = minimize(lambda v: cost(full(v)), x, method='Nelder-Mead', options={'xatol': 0.02, 'fatol': 2e-3, 'maxiter': 170, 'initial_simplex': [x] + [x + np.eye(len(idx))[i] * s[i] for i in range(len(idx))]})
        x = r.x
    p = full(x); img = render(p, os.path.join(D, 'best.png'))
    b = (max(box[0] - 10, 0), max(box[1] - 10, 0), min(box[2] + 10, W), min(box[3] + 10, H))
    ref = Image.fromarray(cv2.cvtColor(refc, cv2.COLOR_BGR2RGB)); out = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
    z = 3 if b[2] - b[0] < 200 else 2
    parts = [im.crop(b).resize(((b[2] - b[0]) * z, (b[3] - b[1]) * z), Image.LANCZOS) for im in (ref, out, Image.blend(ref, out, 0.5))]
    o = Image.new('RGB', (sum(q.width for q in parts), parts[0].height)); xx = 0
    for q in parts: o.paste(q, (xx, 0)); xx += q.width
    o.save('fitc_%s.jpg' % tag, quality=88)
    print('%s: %.3f -> %.3f  [x %.1f, row %.1f, yaw %.1f, scale %.3f, hratio %.3f, fov %.2f]' % (tag, c0, r.fun, *p))
