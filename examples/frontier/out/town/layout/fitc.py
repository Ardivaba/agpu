# One object's pose (and optionally the lens and the horizon) by matching edges, interior ones included, between a
# player render of it alone and the drawing, under a level, shifted camera.
# p = [ground pixel x, ground row, yaw, scale, height ratio, fov, horizon row, lift (m above the ground), pitch, roll, z ratio]
# usage: fitc.py tag model[+model] x0,y0,x1,y1 x,row,yaw,scale[,hratio,fov,horizon,lift,pitch,roll] [free mask of 10, default 1111000000] [exclude boxes x0,y0,x1,y1;...]
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../../.."))   # the repository root
import sys, cv2, json, subprocess
from lib import *
from scipy.optimize import minimize
import params as P
def cam_of(fov, hz): return Cam(pos=(0, P.EYE, 0), pitch=0.0, fov=fov, shift=((P.VP_X - W / 2) / (W / 2), 1.0 - 2.0 * hz / H))
def edges(img):
    e = np.zeros(img.shape[:2], 'uint8')
    for c in range(3): e |= cv2.Canny(cv2.GaussianBlur(img[..., c], (3, 3), 0), 40, 110)
    return e
ENV = {"sky_top": [0.75, 0.3, 0.2], "sky_horizon": [0.75, 0.3, 0.2], "sky_ground": [0.75, 0.3, 0.2], "sun": {"direction": [-0.6, -0.7, -0.4], "color": [1, 0.95, 0.9], "intensity": 3, "shadows": False}, "ambient": [0.5, 0.45, 0.4]}
class Fit:
    def __init__(s, tag, models, box, excl=()):
        s.tag = tag; s.MODELS = [find(m) for m in models]; s.box = box
        s.D = os.path.join(HERE, 'ctest_' + tag); os.makedirs(s.D, exist_ok=True)
        json.dump({"info": {"name": "ctest"}, "sgpu": {"scene": "scene.json"}}, open(os.path.join(s.D, 'project.json'), 'w'))
        s.refc = cv2.resize(cv2.imread(REF), (W, H), interpolation=cv2.INTER_AREA)
        s.region = np.zeros((H, W), 'uint8'); s.region[max(box[1], 0):box[3], max(box[0], 0):box[2]] = 1
        for (a, b, c, d) in excl: s.region[b:d, a:c] = 0
        s.RE = edges(s.refc) * s.region; s.DTR = cv2.distanceTransform((s.RE == 0).astype('uint8'), cv2.DIST_L2, 3); s.CAP = 6.0
    def place(s, p):
        cam = cam_of(p[5], p[6]); g = cam.ground(p[0], p[1]); return cam, [float(g[0]), float(p[7]), float(g[2])]
    def render(s, p, out):
        cam, pos = s.place(p)
        sc = {"schema": 1, "camera": {"position": [0, P.EYE, 0], "target": [0, P.EYE, -10], "fov": p[5], "near": 0.1, "far": 3000, "shift": list(cam.shift)}, "environment": ENV,
              "meshes": [{"name": n, "gltf": os.path.relpath(model_path(n), s.D)} for n in s.MODELS],
              "entities": [{"id": i + 1, "mesh": n, "position": pos, "rotation": list(quat(p[2], p[8], p[9])), "scale": [p[3], p[3] * p[4], p[3] * p[10]]} for i, n in enumerate(s.MODELS)]}
        json.dump(sc, open(os.path.join(s.D, 'scene.json'), 'w'))
        subprocess.run([AGPU+'/build/sgpu-player', s.D, '--headless', '--frames', '2', '--width', str(W), '--height', str(H), '--screenshot', out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return cv2.imread(out)
    def cost(s, p):
        if p[3] <= 0.02 or not (15 < p[5] < 110) or p[4] < 0.3 or p[1] <= p[6] + 2: return 3 * s.CAP
        img = s.render(p, os.path.join(s.D, 't.png')); me = edges(img) * s.region
        if me.sum() < 30: return 3 * s.CAP
        dtm = cv2.distanceTransform((me == 0).astype('uint8'), cv2.DIST_L2, 3)
        return float(np.minimum(s.DTR[me > 0], s.CAP).mean() + 0.6 * np.minimum(dtm[s.RE > 0], s.CAP).mean())
    def sheet(s, imgs, out, z=None):
        b = (max(s.box[0] - 10, 0), max(s.box[1] - 10, 0), min(s.box[2] + 10, W), min(s.box[3] + 10, H))
        ref = Image.fromarray(cv2.cvtColor(s.refc, cv2.COLOR_BGR2RGB)); z = z or (3 if b[2] - b[0] < 200 else 2)
        parts = [ref.crop(b)]
        for im in imgs:
            o = Image.fromarray(cv2.cvtColor(im, cv2.COLOR_BGR2RGB)); parts += [o.crop(b), Image.blend(ref, o, 0.5).crop(b)]
        parts = [q.resize(((b[2] - b[0]) * z, (b[3] - b[1]) * z), Image.LANCZOS) for q in parts]
        o = Image.new('RGB', (sum(q.width for q in parts), parts[0].height)); xx = 0
        for q in parts: o.paste(q, (xx, 0)); xx += q.width
        o.save(out, quality=88)
def full_p(v): return np.array(list(v) + [1.0, P.FOV, P.HORIZON_ROW, 0.0, 0.0, 0.0, 1.0][len(v) - 4:])
if __name__ == '__main__':
    args = sys.argv[1:]; excl = [[int(v) for v in b.split(',')] for b in args[5].split(';')] if len(args) > 5 and args[5] else []
    F = Fit(args[0], args[1].split('+'), [int(v) for v in args[2].split(',')], excl)
    p0 = full_p([float(a) for a in args[3].split(',')]); free = [int(c) for c in (args[4] if len(args) > 4 else '11110000000')]
    idx = [i for i in range(len(free)) if free[i]]; st = np.array([6, 6, 10, 0.1 * p0[3], 0.12, 6, 15, 0.3, 3, 3, 0.12])
    def full(v): p = p0.copy(); p[idx] = v; return p
    x = p0[idx]; c0 = F.cost(p0)
    for k in range(2):
        s = st[idx] * (1.0, -0.4)[k]
        r = minimize(lambda v: F.cost(full(v)), x, method='Nelder-Mead', options={'xatol': 0.02, 'fatol': 2e-3, 'maxiter': 60 + 45 * len(idx), 'initial_simplex': [x] + [x + np.eye(len(idx))[i] * s[i] for i in range(len(idx))]})
        x = r.x
    p = full(x); img = F.render(p, os.path.join(F.D, 'best.png')); F.sheet([img], 'fitc_%s.jpg' % args[0])
    print('%s: %.3f -> %.3f  [x %.1f, row %.1f, yaw %.1f, scale %.3f, hratio %.3f, fov %.2f, horizon %.1f, lift %.2f, pitch %.1f, roll %.1f, zratio %.3f]' % (args[0], c0, r.fun, *p))
