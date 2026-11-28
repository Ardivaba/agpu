# One object's pose by matching edges (interior ones included) between a player render of it alone and the reference,
# at the fitted camera (params.PITCH, fov 40, eye at the origin): p = [pixel column, distance, yaw, height of its origin
# relative to the eye], scale fixed. usage: fit4.py tag model scale x0,y0,x1,y1 x d yaw yb [free mask] [steps scale]
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../../.."))   # the repository root
import sys, cv2, json, subprocess
from lib import *
from scipy.optimize import minimize
import params as P
args = sys.argv[1:]; tag = args[0]; MODELS = [find(m) for m in args[1].split('+')]; scale = float(args[2]); box = [int(v) for v in args[3].split(',')]
D = os.path.join(HERE, 'ctest_' + tag); os.makedirs(D, exist_ok=True)
json.dump({"info": {"name": "ctest"}, "sgpu": {"scene": "scene.json"}}, open(os.path.join(D, 'project.json'), 'w'))
refc = cv2.resize(cv2.imread(REF), (W, H), interpolation=cv2.INTER_AREA)
def edges(img):
    e = np.zeros((H, W), 'uint8')
    for c in range(3): e |= cv2.Canny(cv2.GaussianBlur(img[..., c], (3, 3), 0), 40, 110)
    return e
region = np.zeros((H, W), 'uint8'); region[box[1]:box[3], box[0]:box[2]] = 1
RE = edges(refc) * region; DTR = cv2.distanceTransform((RE == 0).astype('uint8'), cv2.DIST_L2, 3); CAP = 6.0
cam = Cam(pos=(0, 0, 0), pitch=P.PITCH, fov=40.0)
def render(p, out):
    a = math.atan((p[0] - W / 2) / cam.f); pos = [p[1] * math.sin(a), p[3], -p[1] * math.cos(a)]
    sc = {"schema": 1, "camera": {"position": [0, 0, 0], "target": cam.target(), "fov": 40.0, "near": 0.1, "far": 2000},
          "environment": {"sky_top": [0.9, 0.35, 0.2], "sky_horizon": [0.9, 0.35, 0.2], "sky_ground": [0.9, 0.35, 0.2],
                          "sun": {"direction": [-0.68, -0.69, 0.25], "color": [1, 0.9, 0.8], "intensity": 3, "shadows": False}, "ambient": [0.5, 0.4, 0.35]},
          "meshes": [{"name": n, "gltf": os.path.relpath(model_path(n), D)} for n in MODELS],
          "entities": [{"id": i + 1, "mesh": n, "position": pos, "rotation": list(quat(p[2])), "scale": [scale] * 3} for i, n in enumerate(MODELS)]}
    json.dump(sc, open(os.path.join(D, 'scene.json'), 'w'))
    subprocess.run([AGPU+'/build/sgpu-player', D, '--headless', '--frames', '2', '--width', str(W), '--height', str(H), '--screenshot', out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return cv2.imread(out)
def cost(p):
    img = render(p, os.path.join(D, 't.png')); me = edges(img) * region
    if me.sum() < 30: return 2 * CAP
    dtm = cv2.distanceTransform((me == 0).astype('uint8'), cv2.DIST_L2, 3)
    return float(np.minimum(DTR[me > 0], CAP).mean() + 0.5 * np.minimum(dtm[RE > 0], CAP).mean())
p0 = np.array([float(a) for a in args[4:8]]); free = [int(c) for c in args[8]] if len(args) > 8 else [1] * 4
idx = [i for i in range(4) if free[i]]; st = np.array([4, 0.05 * p0[1], 10, 0.1]) * (float(args[9]) if len(args) > 9 else 1.0)
def full(v): p = p0.copy(); p[idx] = v; return p
x = p0[idx]; c0 = cost(p0)
for k in range(2):
    s = st[idx] * (1.0, -0.4)[k]
    r = minimize(lambda v: cost(full(v)), x, method='Nelder-Mead', options={'xatol': 0.02, 'fatol': 2e-3, 'maxiter': 160, 'initial_simplex': [x] + [x + np.eye(len(idx))[i] * s[i] for i in range(len(idx))]})
    x = r.x
p = full(x); img = render(p, os.path.join(D, 'best.png'))
b = (max(box[0] - 10, 0), max(box[1] - 10, 0), min(box[2] + 10, W), min(box[3] + 10, H))
ref = Image.fromarray(cv2.cvtColor(refc, cv2.COLOR_BGR2RGB)); out = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
z = 3 if b[2] - b[0] < 200 else 2
parts = [im.crop(b).resize(((b[2] - b[0]) * z, (b[3] - b[1]) * z), Image.LANCZOS) for im in (ref, out, Image.blend(ref, out, 0.5))]
o = Image.new('RGB', (sum(q.width for q in parts), parts[0].height)); xx = 0
for q in parts: o.paste(q, (xx, 0)); xx += q.width
o.save('fit4_%s.png' % tag)
print('%s: %.3f -> %.3f  [x %.2f, d %.3f, yaw %.2f, yb %.3f]' % (tag, c0, r.fun, *p))
