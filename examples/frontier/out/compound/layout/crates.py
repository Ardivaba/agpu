# usage: crates.py   draws every crate of params.CRATES as a wire box over the reference (crates_<stack>.png) and prints its size
import sys
from lib import *
import params as P, wire, importlib
CAM = wire.CAM
def gp(x, row): g = CAM.ground(x, row); return np.array([g[0], 0.0, g[2]])
def box_of(c):
    """-> (corner, yaw, width, depth, height, pixel miss). The drawn crates are not rectangles under the scene's camera (their two
    ground edges come out 110-125 degrees apart), so the box is the rectangle whose two far foot corners land nearest
    (least squares, in pixels) to the drawn ones; the near corner and the height are exact. The right face's corner counts params.CRATE_FRONT_WEIGHT times."""
    from scipy.optimize import minimize
    kind, p0, p1, p2, top, n = c; G0, G1, G2 = gp(*p0), gp(*p1), gp(*p2)
    a1 = math.atan2(-(G1 - G0)[2], (G1 - G0)[0])
    def corners(v):
        ex = np.array([math.cos(v[0]), 0, -math.sin(v[0])]); ez = np.array([math.sin(v[0]), 0, math.cos(v[0])])
        return CAM.project([G0 + ex * v[1], G0 - ez * v[2]])[0]
    def miss(v): q = corners(v); return float(P.CRATE_FRONT_WEIGHT * np.sum((q[0] - p1) ** 2) + np.sum((q[1] - p2) ** 2)) + (1e6 if v[1] < 0.2 or v[2] < 0.2 else 0)
    r = minimize(miss, [a1, float(np.linalg.norm(G1 - G0)), float(np.linalg.norm(G2 - G0)) * 0.6], method='Nelder-Mead', options={'xatol': 1e-4, 'fatol': 1e-4, 'maxiter': 2000})
    # Every crate of the drawing is turned the same way, so params.CRATE_YAW (if set) replaces the least-squares turn;
    # width and depth then reach the drawn COLUMNS of both far corners, so the stack is as wide as drawn and tidy
    if getattr(P, 'CRATE_YAW', None) is not None: r.x[0] = math.radians(P.CRATE_YAW)
    yaw = r.x[0]; ex = np.array([math.cos(yaw), 0, -math.sin(yaw)]); ez = np.array([math.sin(yaw), 0, math.cos(yaw)])
    def reach(col, d): k = (col - CAM.cx) / CAM.f; return -(G0[0] + k * G0[2]) / (d[0] + k * d[2])
    r.x[1] = reach(p1[0], ex); r.x[2] = min(reach(p2[0], -ez), 1.6 * r.x[2])
    lo, hi = 0.0, 20.0
    for _ in range(40):
        mid = (lo + hi) / 2
        if CAM.project([G0[0], mid, G0[2]])[0][0][1] > top: lo = mid
        else: hi = mid
    return G0, math.degrees(r.x[0]), float(r.x[1]), float(r.x[2]), lo, float(np.sqrt(np.sum((corners(r.x) - np.array([p1, p2])) ** 2, 1)).max())
if __name__ == '__main__':
    S = sys.argv[1] if len(sys.argv) > 1 else '.'
    for (name, box, z) in (('crates_a', (815, 265, 1015, 380), 6), ('crates_b', (250, 390, 470, 535), 6), ('crates_c', (770, 425, 1015, 575), 5)):
        segs = []
        for i, c in enumerate(P.CRATES[name]):
            G0, yaw, w, d, h, ms = box_of(c); print('%s %d %-2s yaw %5.1f  w %.2f d %.2f h %.2f  far corners miss %.1f px%s' % (name, i, c[0], yaw, w, d, h, ms, ' (x%d)' % c[5] if c[5] > 1 else ''))
            segs += wire.box_segs(G0, yaw, w, d, h, col=[(0, 255, 255), (255, 255, 0), (255, 0, 255), (0, 255, 0), (255, 255, 255)][i % 5])
        wire.draw(segs, box, z).save(os.path.join(S, name + '.png'))
