# Refits the Image pass's grade and haze constants against the real geometry, by band statistics (not pixel differences):
# for every placed object the per-channel 10/50/90 percentiles and the mean of its pixels in the reference, against the
# same statistics of the raw scene render (rawproj: the scene without the pass) pushed through a numpy copy of the pass's
# grade, haze, glare and vignette. The ground is left out: calib.py fits it through whatever grade this gives.
# usage: tonefit.py   (prints the constants; put them in params.KNOBS)
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys, subprocess, cv2
from lib import *
from scipy.optimize import least_squares
import layout
cam = layout.CAM
subprocess.run([AGPU+'/build/sgpu-player', os.path.abspath('rawproj'), '--headless', '--frames', '5', '--width', str(W), '--height', str(H),
                '--screenshot', os.path.abspath('raw.png')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
raw = np.asarray(Image.open('raw.png').convert('RGB')).astype(float) / 255
ref = np.asarray(Image.open(os.path.join(ROOT, 'out', 'reference.png')).convert('RGB').resize((W, H), Image.LANCZOS)).astype(float) / 255
# who owns each pixel, far to near
objs = [o for o in layout.OBJS if 'model' in o and 'Grass' not in o['model']]
FIT = {'trike', 'rider', 'hover', 'drifter', 'gunner', 'rig', 'truck', 'hand', 'rig2', 'rig3', 'walker'}   # untinted pack hardware and figures
objs.sort(key=lambda o: -np.linalg.norm(np.array(o['pos']) - cam.pos))
owner = np.full((H, W), -1); dist = np.zeros((H, W))
for i, o in enumerate(objs):
    m = np.asarray(mask(cam, o['model'], o['pos'], o['q'], o.get('scale', 1.0))) > 0
    owner[m] = i; dist[m] = np.linalg.norm(np.array(o['pos']) - cam.pos)
bad = np.zeros((H, W), bool)
for (x0, y0, x1, y1) in [(990, 610, 1288, 724), (790, 385, 1185, 446), (425, 374, 510, 394), (565, 374, 715, 396), (290, 255, 420, 365)]: bad[y0:y1, x0:x1] = True
bands = []
for i, o in enumerate(objs):
    m = cv2.erode((owner == i).astype('uint8'), np.ones((3, 3), 'uint8')) > 0; m &= ~bad
    if m.sum() >= 60 and o.get('group') in FIT: bands.append(m)
# mountains and dunes share bands by kind
print(len(bands), 'object bands')
U = np.zeros((H, W), bool)
for b in bands: U |= b
yy, xx = np.mgrid[0:H, 0:W]; nx = (xx + 0.5) / W * 2 - 1; ny = 1 - (yy + 0.5) / H * 2
RAW = raw[U]; DIST = dist[U]; NX = nx[U]; NY = ny[U]; UX = (xx[U] + 0.5) / W; REFU = ref[U]
B = [b[U] for b in bands]
LUM = np.array([0.2126, 0.7152, 0.0722])
VIG_K, VIG_Y, VIG_POW = 0.2216, 1.176, 1.333; VL = np.array([0.294, 0.106, 0.0]); VR = np.array([0.484, 0.106, 0.0])
SKYLOW = np.array([255, 212, 150]) / 255.0
def render(p):
    c = np.minimum(RAW ** np.array(p[0:3]) * np.array(p[3:6]), 1.0)
    c = c + (c * c * (3 - 2 * c) - c) * p[6]
    c = np.clip((c @ LUM)[:, None] * (1 - p[7]) + c * p[7], 0, 1)
    c = 1 - (1 - c) * (1 - np.array(p[8:11]))
    f = np.minimum(1 - np.exp(-p[11] * np.maximum(DIST - 6.0, 0)), p[12])[:, None]
    hb = np.array(p[13:16]) * (1 - 0.15) + SKYLOW * 0.15
    hc = hb[None] * (1 + p[16] * ((c @ LUM)[:, None] - 0.42))
    c = c * (1 - f) + hc * f
    gdx = (NX - 0.18) * 0.9; gdy = (NY + 0.62) * 1.5
    c = c + np.array([1.0, 0.78, 0.5])[None] * 0.10 * np.exp(-(gdx * gdx + gdy * gdy) * 1.6)[:, None]
    vg = np.minimum(VIG_K * (NX * NX + VIG_Y * NY * NY) ** VIG_POW, 1)[:, None]
    c = c * (1 - vg) + (VL[None] * (1 - UX[:, None]) + VR[None] * UX[:, None]) * vg
    return np.clip(c, 0, 1)
def st(I):
    o = []
    for m in B:
        p = I[m]; w = min(1.0, (m.sum() / 400.0) ** 0.5)
        o += list(w * np.percentile(p, [10, 50, 90], axis=0).ravel()) + list(w * p.mean(0))
    return np.array(o)
REF = st(REFU)
NAMES = ['gam_r', 'gam_g', 'gam_b', 'gain_r', 'gain_g', 'gain_b', 'con', 'sat', 'lift_r', 'lift_g', 'lift_b', 'dens', 'hmax', 'hz_r', 'hz_g', 'hz_b', 'shade']
import params as P
def cur(name, default):
    v = P.KNOBS.get(name); 
    return default if v is None else ([float(t) for t in v[5:-1].split(',')] if v.startswith('vec3') else float(v))
x0 = cur('GRADE_GAMMA', [0.90, 1.02, 1.08]) + cur('GRADE_GAIN', [1.0, 1.04, 1.0]) + [cur('GRADE_CONTRAST', 0.40), cur('GRADE_SATURATION', 1.12)] + cur('GRADE_LIFT', [0.05, 0.008, 0.02]) + \
     [cur('HAZE_DENSITY', 0.02), cur('HAZE_MAX', 0.9)] + cur('HAZE_COLOR', [1.0, 0.765, 0.545]) + [cur('HAZE_SHADE', 0.35)]
LO = [.7, .7, .7, .85, .85, .85, -.2, .8, 0, 0, 0, .001, .6, .85, .55, .35, 0]
HI = [1.6, 1.6, 1.6, 1.3, 1.3, 1.3, .9, 1.6, .08, .08, .08, .05, .96, 1.02, .9, .7, .6]
for i in (12, 13, 14, 15):   # the far haze's ceiling and colour stay as fitted with the sky
    LO[i] = x0[i] - 1e-4; HI[i] = x0[i] + 1e-4
x0 = list(np.clip(x0, LO, HI))
e0 = np.abs(st(render(x0)) - REF).mean() * 255
NEUTRAL = np.array([1, 1, 1, 1, 1, 1, 0.2, 1.2, 0.03, 0.01, 0.03] + list(x0[11:]))
REG = np.array([0.6] * 3 + [0.6] * 3 + [0.3, 0.4] + [0.0] * 3 + [0.0] * 6)   # a pull towards a plain grade: the statistics alone leave gamma, contrast and saturation trading off
r = least_squares(lambda v: np.concatenate([st(render(v)) - REF, REG * (np.array(v) - NEUTRAL) * 0.25]), x0, bounds=(LO, HI), x_scale=[h - l for h, l in zip(HI, LO)], max_nfev=60)
p = r.x; e = np.abs(st(render(p)) - REF).mean() * 255
print('band error: as it is %.2f, fitted %.2f (of 255)' % (e0, e))
print(" 'GRADE_GAMMA': 'vec3(%.3f, %.3f, %.3f)'," % tuple(p[0:3])); print(" 'GRADE_GAIN': 'vec3(%.3f, %.3f, %.3f)'," % tuple(p[3:6]))
print(" 'GRADE_CONTRAST': '%.3f'," % p[6]); print(" 'GRADE_SATURATION': '%.3f'," % p[7]); print(" 'GRADE_LIFT': 'vec3(%.3f, %.3f, %.3f)'," % tuple(p[8:11]))
print(" 'HAZE_DENSITY': '%.4f'," % p[11]); print(" 'HAZE_MAX': '%.3f'," % p[12]); print(" 'HAZE_COLOR': 'vec3(%.3f, %.3f, %.3f)'," % tuple(p[13:16])); print(" 'HAZE_SHADE': '%.3f'," % p[16])
