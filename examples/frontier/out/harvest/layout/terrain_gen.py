# The near ground of the harvest scene: a low-poly height field, 240 m square around the subjects, that passes through
# the heights the fits give (the figures' feet, the crawler's tracks on its slope, the ground under the camera), with
# the art's foreground ridges and rolling dunes growing away from the subjects. Written to
# ../../../harvest/ground/layout_terrain.obj; terrain.py reads it back for placing things.
# usage: terrain_gen.py
import numpy as np, math
from scipy.interpolate import RBFInterpolator
from lib import *
import params as P
f = (H / 2) / math.tan(math.radians(20))
def world(x, d, y): a = math.atan((x - W / 2) / f); return np.array([d * math.sin(a), y, -d * math.cos(a)])
pts = [(0.0, 0.0, 0.0), (-1.5, 2.0, 0.0), (1.5, 2.0, 0.0)]                      # under the camera
for n, (x, d, yaw, yb, s) in P.FIG.items():
    p = world(x, d, yb + P.EYE); pts.append((p[0], p[2], p[1]))
    for dx, dz in ((0.6, 0), (-0.6, 0), (0, 0.6), (0, -0.6)): pts.append((p[0] + dx, p[2] + dz, p[1]))     # flat under the feet
# the crawler's tracks: the plane of its underside
cx, cd, cyaw, cyb, cpitch, croll = P.CRAWLER
CPOS = world(cx, cd, cyb + P.EYE); CQ = quat(cyaw, cpitch, croll)
for lx in (-4.2, 0.0, 4.2):
    for lz in (-9.0, -5.5, -2.0, 1.5, 5.0, 8.0):
        p = CPOS + qrot(CQ, [lx, 0.0, lz]); pts.append((p[0], p[2], p[1]))
NPIN = len(pts)        # the points above are what stands on the ground; dune relief stays off them
# the art's foreground: the ground falls away in front of the digger towards the bottom right, and a low crest runs
# from the digger towards the bottom right corner; the left foreground is level with the robot
dg = world(*P.FIG['digger'][:2], 0); al = world(*P.FIG['alien'][:2], 0)
for t in np.linspace(0.15, 1.0, 5):
    p = dg + (np.array([5.2, 0, -5.2]) - dg) * t; pts.append((p[0], p[2], -0.12 + 0.30 * math.sin(math.pi * min(t * 1.2, 1.0))))      # the crest
for (x, z, y) in [(3.5, -4.0, -0.45), (5.5, -8.0, -0.6), (8.0, -12.0, -0.5), (1.5, -6.0, -0.25), (-3.0, -4.5, 0.02), (-5.5, -6.5, 0.0), (-8.0, -10.0, 0.1),
                  (12, -18, -0.3), (16, -30, -0.2), (22, -45, -0.4), (-14, -16, 0.4), (-22, -28, 1.2), (6, -32, 0.6), (-4, -40, 1.6), (10, 6, -0.3), (-10, 8, 0.2), (0, 12, 0.1)]:
    pts.append((x, z, y))
tk = world(P.TRUCK[0], P.TRUCK[1], P.TRUCK[3] + P.EYE)
for dx, dz in ((0, 0), (4, 0), (-4, 0), (0, 4), (0, -4)): pts.append((tk[0] + dx, tk[2] + dz, tk[1]))        # the truck's stand
# the art's skyline of sand: a dune behind the crawler on the left (its crest on rows 335 to 345) and rising ground behind the truck
for (x, z, y) in [(-30, -52, 6.0), (-46, -60, 6.6), (-17, -64, 5.6), (-58, -42, 5.2), (-36, -80, 6.0), (45, -88, 2.9), (20, -98, 3.1), (72, -74, 2.6), (95, -50, 2.0)]:
    pts.append((x, z, y))
pts = np.array(pts); rbf = RBFInterpolator(pts[:, :2], pts[:, 2], kernel='thin_plate_spline', smoothing=0.02)
CEN = np.array([0.0, -12.0])
def hash2(i, j): return ((np.sin(i * 127.1 + j * 311.7) * 43758.5453) % 1.0)
def vnoise(x, z):
    i = np.floor(x); j = np.floor(z); u = x - i; v = z - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v)
    return (hash2(i, j) * (1 - u) + hash2(i + 1, j) * u) * (1 - v) + (hash2(i, j + 1) * (1 - u) + hash2(i + 1, j + 1) * u) * v
def dunes(x, z):
    # ridged swells running roughly along X, as the pack's dunes do
    w = z / 17.0 + 0.35 * np.sin(x / 31.0) + 1.3 * vnoise(x / 60.0, z / 60.0)
    r = 1.0 - np.abs(2 * (w % 1.0) - 1.0)                      # 0..1 saw: gentle windward, steeper lee
    return (r ** 1.6) * (0.6 + 0.8 * vnoise(x / 45.0 + 9, z / 45.0 + 4)) + 0.5 * vnoise(x / 23.0, z / 23.0) - 0.6
# The art's foreground crests (world x, z polylines; height; half widths of the gentle far side and of the steep near side).
# The sun comes from the upper right behind the subjects, so the near (camera-facing) faces go dark.
RIDGES = [
    ([(-3.0, -14.1), (0.0, -12.0), (1.9, -8.6), (2.5, -6.0), (2.8, -4.3)], 0.42, 6.0, 1.1),      # from under the digger to the bottom right corner
    ([(-9.0, -9.6), (-5.6, -8.6), (-2.15, -6.8), (0.2, -6.2)], 0.62, 3.2, 0.9),                   # low ridges across the bottom left
    ([(-6.5, -7.0), (-4.2, -6.5), (-2.2, -5.6), (-0.6, -5.2)], 0.52, 2.6, 0.8),
    ([(7.5, -20.0), (11.5, -16.5), (15.5, -12.0)], 0.6, 5.0, 2.0),                                # right middle, towards the truck's flats
    ([(-16.0, -12.0), (-11.0, -13.5), (-7.0, -12.5)], 0.8, 4.5, 1.3),                            # left of the robot
]
def ridge(x, z, line, h, wfar, wnear):
    best = np.full(x.shape, 1e9); side = np.zeros(x.shape)
    for (ax, az), (bx, bz) in zip(line[:-1], line[1:]):
        ex, ez = bx - ax, bz - az; L2 = ex * ex + ez * ez
        t = np.clip(((x - ax) * ex + (z - az) * ez) / L2, 0, 1); px = ax + t * ex; pz = az + t * ez
        dd = np.hypot(x - px, z - pz); sg = np.sign((x - ax) * ez - (z - az) * ex)             # + on the side the crest's right hand points to
        m = dd < best; best = np.where(m, dd, best); side = np.where(m, sg, side)
    # which side is near the camera: the one whose normal has +z (or +x); the crest lines run left to right, so right hand = towards the camera
    w = np.where(side > 0, wnear, wfar)
    return h * np.clip(1 - best / w, 0, 1)
def height(x, z):
    x = np.asarray(x, float); z = np.asarray(z, float); q = np.stack([x.ravel(), z.ravel()], 1)
    base = rbf(q).reshape(x.shape)
    r = np.hypot(x - CEN[0], z - CEN[1])
    keep = np.clip((105.0 - r) / 35.0, 0, 1); keep = keep * keep * (3 - 2 * keep)
    dmin = np.min(np.hypot(q[:, None, 0] - pts[None, :NPIN, 0], q[:, None, 1] - pts[None, :NPIN, 1]), 1).reshape(x.shape)
    free = np.clip((dmin - 1.5) / 5.0, 0, 1); amp = 0.5 + 1.5 * np.clip((r - 20.0) / 50.0, 0, 1)
    y = np.clip(base, -3, 8) * keep + dunes(x, z) * amp * free * (0.45 + 0.55 * (1 - keep)) + 0.4 * (1 - keep)
    for (line, h, wf, wn) in RIDGES: y = y + ridge(x, z, line, h, wf, wn)
    return y
if __name__ == '__main__':
    STEP = 3.0; R = 120.0; n = int(2 * R / STEP) + 1
    gx = np.linspace(-R, R, n) + CEN[0]; gz = np.linspace(-R, R, n) + CEN[1]
    X, Z = np.meshgrid(gx, gz); rng = np.random.RandomState(5)
    J = (rng.rand(n, n, 2) - 0.5) * 1.9; J[0] = J[-1] = 0; J[:, 0] = J[:, -1] = 0                # jittered lattice: low-poly facets, not a grid
    X = X + J[..., 0]; Z = Z + J[..., 1]; Y = height(X, Z)
    # pin the fitted heights: the three vertices of the facet under every foot (and under the camera) are moved so the
    # facet passes through the fitted height there
    import importlib
    def tri_under(px, pz):
        for i in range(n - 1):
            for j in range(n - 1):
                a_, b_, c_, d_ = (i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)
                for tri in (((a_, d_, c_), (a_, c_, b_)) if (i + j) % 2 else ((a_, d_, b_), (b_, d_, c_))):
                    p = [(X[t], Z[t]) for t in tri]
                    den = (p[1][1] - p[2][1]) * (p[0][0] - p[2][0]) + (p[2][0] - p[1][0]) * (p[0][1] - p[2][1])
                    w0 = ((p[1][1] - p[2][1]) * (px - p[2][0]) + (p[2][0] - p[1][0]) * (pz - p[2][1])) / den
                    w1 = ((p[2][1] - p[0][1]) * (px - p[2][0]) + (p[0][0] - p[2][0]) * (pz - p[2][1])) / den
                    if w0 >= -1e-9 and w1 >= -1e-9 and w0 + w1 <= 1 + 1e-9: return tri, (w0, w1, 1 - w0 - w1)
    PIN = [(0.0, 0.0, None)] + [(*world(x_, d_, 0)[[0, 2]], yb_ + P.EYE) for (x_, d_, yaw_, yb_, s_) in P.FIG.values()] + [(tk[0], tk[2], tk[1])]
    for it in range(4):
        for (px, pz, target) in PIN:
            if target is None: continue
            tri, w = tri_under(px, pz); cur = sum(Y[t] * wi for t, wi in zip(tri, w))
            for t in tri: Y[t] = target                 # a level facet under the feet: a tilted one would bury a kneeling figure's legs
    edge = np.clip((np.maximum(np.abs(X - CEN[0]), np.abs(Z - CEN[1])) - (R - 16)) / 16.0, 0, 1); Y = Y * (1 - edge) + 0.0 * edge   # meets the base plane
    out = os.path.join(ROOT, 'harvest', 'ground', 'layout_terrain.obj')
    with open(out, 'w') as fo:
        fo.write('# harvest near ground, written by out/harvest/layout/terrain_gen.py (fitted to the layout; do not edit)\n')
        # every triangle has its own vertices and its face normal: flat low-poly facets
        P3 = np.stack([X, Y, Z], -1); k = 0
        for i in range(n - 1):
            for j in range(n - 1):
                a, b, c, d = P3[i, j], P3[i, j + 1], P3[i + 1, j + 1], P3[i + 1, j]
                for tri in (((a, d, c), (a, c, b)) if (i + j) % 2 else ((a, d, b), (b, d, c))):
                    nrm = np.cross(tri[1] - tri[0], tri[2] - tri[0]); nrm /= np.linalg.norm(nrm)
                    if nrm[1] < 0: nrm = -nrm; tri = (tri[0], tri[2], tri[1])
                    k += 1; fo.write('vn %.4f %.4f %.4f\n' % tuple(nrm))
                    for p in tri: fo.write('v %.3f %.3f %.3f\nvt %.3f %.3f\n' % (p[0], p[1], p[2], p[0] / 6, p[2] / 6))
                    fo.write('f %d/%d/%d %d/%d/%d %d/%d/%d\n' % (3 * k - 2, 3 * k - 2, k, 3 * k - 1, 3 * k - 1, k, 3 * k, 3 * k, k))
    np.save(os.path.join(HERE, 'terrain_grid.npy'), np.stack([X, Y, Z], -1))
    print('wrote', out, n * n, 'vertices')
