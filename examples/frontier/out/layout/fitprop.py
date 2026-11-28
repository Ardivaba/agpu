# Fit the turbine propeller's pose (yaw, pitch, spin, scale, hub nudge) to the reference by silhouette overlap.
import sys, importlib
from lib import *
import layout
from scipy.optimize import minimize
ref = np.asarray(Image.open(os.path.join(ROOT, 'out', 'reference_1288.png')).convert('RGB').resize((W, H))).astype(int)
x0, y0, x1, y1 = 110, 60, 400, 345
R, Gc, B = ref[..., 0], ref[..., 1], ref[..., 2]
dark = (R > B + 25) & (R + Gc + B < 520)          # rusty metal against teal sky and pale cloud
box = np.zeros((H, W), bool); box[y0:y1, x0:x1] = True
target = dark & box
Image.fromarray((target * 255).astype('uint8')).crop((x0, y0, x1, y1)).save('fit_target.png')
cam = layout.CAM
mast = np.asarray(mask(cam, 'SM_Prop_Windmill_01_Mast_Alt04C', layout.T_POS, quat(layout.T_YAW), layout.T_S)) > 0
def render(p):
    yaw, pitch, spin, s, dx, dy = p
    hub = layout.HUB + cam.right * dx + cam.up * dy
    q = qmul(quat(yaw, pitch), qaxis((0, 0, 1), spin))
    m = np.asarray(mask(cam, 'SM_Prop_Windmill_01_Propeller_Alt04C', hub, q, layout.T_S * s)) > 0
    return (m | mast) & box
def cost(p):
    m = render(p); return 1 - (m & target).sum() / max((m | target).sum(), 1)
best = None
for yaw in (-45, -30, -15, 0):
    for spin in (-15, -5, 5):
        p = [yaw, 0, spin, 1.0, 0, 0]; c = cost(p)
        r = minimize(cost, p, method='Nelder-Mead', options={'xatol': 0.05, 'fatol': 1e-4, 'maxiter': 400,
                     'initial_simplex': [p] + [[p[j] + (d if j == i else 0) for j in range(6)] for i, d in enumerate([8, 6, 6, 0.08, 0.3, 0.3])]})
        print('start yaw %d spin %d -> cost %.4f' % (yaw, spin, r.fun), np.round(r.x, 2)); sys.stdout.flush()
        if best is None or r.fun < best.fun: best = r
print('BEST', best.fun, np.round(best.x, 3))
m = render(best.x); a = np.zeros((H, W, 3), 'uint8'); a[target] = (255, 0, 0); a[m] = a[m] + np.array([0, 255, 0], 'uint8')
Image.fromarray(a).crop((x0, y0, x1, y1)).resize(((x1 - x0) * 2, (y1 - y0) * 2)).save('fit_prop.png')
