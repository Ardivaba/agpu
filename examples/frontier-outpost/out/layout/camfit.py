# Joint camera fit: eye height and pitch together with the poses of rigid, true-scale objects standing on the ground
# (trike, hover bike, gun robot, the hand by the truck), by the chamfer distance of their outlines to the reference's edges.
import sys, cv2
from lib import *
from scipy.optimize import minimize
import fit
BOX = fit.BOX
OBJ = [('trike', ['SM_Veh_Bike_01_Alt03B'], [273.99, 10.1, -125.96]), ('hover', ['SM_Veh_Bike_02_Alt05B'], [748.94, 12.9, 42.53]),
       ('gunner', ['CHR_Robot_Gunner'], [1212, 19.0, -100]), ('hand', ['CHR_Hand_Standing'], [203, 43.0, 175])]
DT = {n: cv2.distanceTransform((fit.edges(BOX[n]) == 0).astype('uint8'), cv2.DIST_L2, 3) for n, _, _ in OBJ}
CAP = 8.0
def polar(cam, x, dist):
    a = math.atan((x - W / 2) / cam.f)
    for _ in range(6):
        px = cam.project([dist * math.sin(a), 0, -dist * math.cos(a)])[0][0][0]; a += math.atan((x - px) / cam.f)
    return [dist * math.sin(a), 0, -dist * math.cos(a)]
def unpack(v):
    cam = Cam(pos=(0, v[0], 0), pitch=v[1], fov=40.0); poses = {}; j = 2
    for n, _, p0 in OBJ: poses[n] = v[j:j + 3]; j += 3
    return cam, poses
def cost(v, parts=False):
    cam, poses = unpack(v); tot = []
    for n, models, _ in OBJ:
        p = poses[n]; m = Image.new('L', (W, H), 0)
        for mo in models: mask(cam, mo, polar(cam, p[0], p[1]), quat(p[2]), 1.0, img=m)
        o = outline(np.asarray(m) > 0)
        tot.append(float(np.minimum(DT[n][o], CAP).mean()) if o.sum() > 20 else CAP)
    return tot if parts else float(np.mean(tot))
v0 = [float(sys.argv[1]) if len(sys.argv) > 1 else 2.04, float(sys.argv[2]) if len(sys.argv) > 2 else 0.52]
for n, _, p0 in OBJ: v0 += p0
st = [0.08, 0.3] + [3, 0.5, 6] * 2 + [3, 1.0, 8] + [2, 2.5, 10]
print('start', round(cost(v0), 3), np.round(cost(v0, True), 2)); sys.stdout.flush()
x = np.array(v0, float)
for k in range(3):
    s = [a * (1.0, -0.5, 0.3)[k] for a in st]
    r = minimize(cost, x, method='Nelder-Mead', options={'xatol': 0.01, 'fatol': 1e-4, 'maxiter': 1500, 'initial_simplex': [x] + [x + np.eye(len(x))[i] * s[i] for i in range(len(x))]})
    x = r.x; print('pass', k, round(r.fun, 4), np.round(x, 3).tolist()); sys.stdout.flush()
cam, poses = unpack(x)
print('eye %.3f pitch %.3f horizon row %.1f  per object %s' % (x[0], x[1], cam.horizon(), np.round(cost(x, True), 2)))
ref = cv2.cvtColor(fit.refc, cv2.COLOR_BGR2RGB).copy()
for n, models, _ in OBJ:
    p = poses[n]; m = Image.new('L', (W, H), 0)
    for mo in models: mask(cam, mo, polar(cam, p[0], p[1]), quat(p[2]), 1.0, img=m)
    ref[outline(np.asarray(m) > 0)] = (0, 255, 255)
Image.fromarray(ref).save('camfit.png')
