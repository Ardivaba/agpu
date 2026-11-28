# Silhouette fits of the hero objects against the reference: for each, a colour rule gives the object's pixels inside a
# box of the reference, and Nelder-Mead moves the model (pixel column, distance, yaw, scale, sink) to maximise the overlap.
# usage: fit.py tower|turbine|pod|bike
import sys
from lib import *
import layout
from scipy.optimize import minimize
ref = np.asarray(Image.open(os.path.join(ROOT, 'out', 'reference_1288.png')).convert('RGB').resize((W, H))).astype(int)
R, Gc, B = ref[..., 0], ref[..., 1], ref[..., 2]; S = R + Gc + B
cam = layout.CAM
Y, X = np.mgrid[0:H, 0:W]
def boxmask(b):
    m = np.zeros((H, W), bool); m[b[1]:b[3], b[0]:b[2]] = True; return m
def place(x, d, sink): p = layout.polar(x, d); p[1] = -sink; return p
JOBS = {
 # name: (box, target rule, models, start [x, d, yaw, s, sink], steps, free mask)
 'tower':   ((755, 225, 915, 392), lambda: (Gc < 222) & (S < 640), ['SM_Prop_Antenna_01'], [843, 64.5, -20.5, 1.045, 0], [2, 2, 3, 0.03, 0.3]),
 'turbine': ((120, 60, 400, 520), lambda: (R > B + 25) & (S < 430) & ((Y < 400) | ((X > 228) & (X < 345))), ['SM_Prop_Windmill_01_Mast_Alt04C'], [264, 25.0, -45, 0.94, 0.75], [3, 1.5, 6, 0.04, 0.3]),
 'pod':     ((390, 300, 770, 528), lambda: (S < 545) & (R > B + 20), ['SM_Bld_Pod_01_Alt01B', 'SM_Bld_Pod_01_Insert_01'], [529, 27.3, 72, 1.0, 0], [3, 1.5, 5, 0.04, 0.2]),
 'bike':    ((846, 510, 1065, 580), lambda: (S < 380), ['SM_Veh_Bike_01_Alt04C'], [953, 22.4, -90, 1.0, 0], [3, 1.5, 5, 0.04, 0.1]),
}
name = sys.argv[1]; box, rule, models, p0, steps = JOBS[name]
free = [float(v) for v in sys.argv[2].split(',')] if len(sys.argv) > 2 else [1, 1, 1, 1, 1]
bm = boxmask(box); target = rule() & bm
extra = np.zeros((H, W), bool)
if name == 'turbine':
    # the propeller as fitted, in front of the mast
    def prop(p):
        pos = np.array(place(p[0], p[1], p[4])); hub = pos + qrot(quat(p[2]), np.array([-0.002, 9.149, 1.096]) * p[3]) + cam.right * layout.HUB_DX + cam.up * layout.HUB_DY
        return np.asarray(mask(cam, 'SM_Prop_Windmill_01_Propeller_Alt04C', hub, qmul(quat(layout.P_YAW, layout.P_PITCH), qaxis((0, 0, 1), layout.T_SPIN)), p[3] * layout.P_S)) > 0
if name == 'pod':
    ign = boxmask((528, 300, 572, 398)); target &= ~ign; bm &= ~ign
def render(p):
    m = np.zeros((H, W), bool)
    for mo in models: m |= np.asarray(mask(cam, mo, place(p[0], p[1], p[4]), quat(p[2]), p[3])) > 0
    if name == 'turbine': m |= prop(p)
    return m & bm
def full(v):
    p = list(p0); j = 0
    for i in range(5):
        if free[i]: p[i] = v[j]; j += 1
    return p
def cost(v):
    m = render(full(v)); return 1 - (m & target).sum() / max((m | target).sum(), 1)
v0 = [p0[i] for i in range(5) if free[i]]; st = [steps[i] for i in range(5) if free[i]]
print('start cost %.4f' % cost(v0))
r = minimize(cost, v0, method='Nelder-Mead', options={'xatol': 0.02, 'fatol': 1e-5, 'maxiter': 500,
             'initial_simplex': [v0] + [[v0[j] + (st[j] if j == i else 0) for j in range(len(v0))] for i in range(len(v0))]})
p = full(r.x); pos = place(p[0], p[1], p[4])
print('%s: IoU %.4f  x %.2f  d %.2f  yaw %.2f  scale %.3f  sink %.2f   ground row at that distance %.1f' % (name, 1 - r.fun, p[0], p[1], p[2], p[3], p[4], cam.project([pos[0], 0, pos[2]])[0][0][1]))
m = render(p); a = np.zeros((H, W, 3), 'uint8'); a[target] = (255, 0, 0); a[m] = a[m] + np.array([0, 255, 0], 'uint8')
Image.fromarray(a).crop(box).resize(((box[2] - box[0]) * 2, (box[3] - box[1]) * 2)).save('fit_%s.png' % name)
