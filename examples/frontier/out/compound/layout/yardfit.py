# Camera from the yard's rectangle: a pinhole looking down on a walled rectangle of width WY (the scale: 42 m makes the
# landing pad, rover, huts and crates come out at the pack's own sizes). Free: focal length, pitch, camera height and
# sideways offset, distance of the back and of the front wall, wall height. Data: points read off the reference
# (1288 x 725) on the walls' top inner edges and the back wall's foot.
# usage: yardfit.py [horizon weight]
import sys, math, numpy as np
from scipy.optimize import least_squares
W, H = 1288, 725; WY = 42.0
BACK_TOP = [(355, 173), (700, 172), (1090, 173)]; BACK_FOOT = [(420, 243), (560, 243), (900, 243), (1060, 243)]
BACK_CORNERS = [(225, 182), (1105, 178)]                                     # top inner corners, left and right
LEFT_TOP = [(160, 237), (100, 290), (40, 343), (0, 378)]; RIGHT_TOP = [(1160, 232), (1215, 290), (1265, 345), (1288, 372)]
FRONT_TOP = [(150, 598), (640, 598), (1150, 598)]
HORIZON = 90.0                                                               # the drawn horizon (only used with a weight)
def proj(p, X, Y, Z):
    f, P, h, cx, zb, zf, hw = p; c, s = math.cos(P), math.sin(P)
    x = X - cx; y = Y - h; z = -Z                                            # camera looks down -Z, pitched down by P
    depth = z * c - y * s; up = y * c + z * s
    return W / 2 + f * x / depth, H / 2 - f * up / depth
def res(p, wh=0.0):
    f, P, h, cx, zb, zf, hw = p; r = []
    for (x, y) in BACK_TOP: r.append(proj(p, 0, hw, -zb)[1] - y)
    for (x, y) in BACK_FOOT: r.append(proj(p, 0, 0, -zb)[1] - y)
    for (x, y), sx in zip(BACK_CORNERS, (-1, 1)):
        u, v = proj(p, sx * WY / 2, hw, -zb); r += [u - x, v - y]
    for pts, sx in ((LEFT_TOP, -1), (RIGHT_TOP, 1)):
        for (x, y) in pts:
            zs = np.linspace(zf, zb, 400); uv = np.array([proj(p, sx * WY / 2, hw, -z) for z in zs])
            r.append(np.interp(y, uv[::-1, 1], uv[::-1, 0]) - x)             # where the wall's top edge crosses that row
    for (x, y) in FRONT_TOP: r.append(proj(p, 0, hw, -zf)[1] - y)
    r.append(wh * ((H / 2 - f * math.tan(P)) - HORIZON))
    return np.array(r)
wh = float(sys.argv[1]) if len(sys.argv) > 1 else 0.0
best = None
for f0 in (600, 800, 1000, 1300):
    for P0 in (20, 30, 40):
        r = least_squares(res, [f0, math.radians(P0), 14, 0, 45, 14, 3.5], args=(wh,), bounds=([300, 0.1, 3, -10, 15, 2, 1], [4000, 1.3, 80, 10, 200, 60, 10]))
        if best is None or r.cost < best.cost: best = r
p = best.x; rr = res(p, 0)[:-1]
print('f %.1f (fov %.2f)  pitch down %.2f deg  height %.2f m  offset x %.2f  back wall %.2f m  front wall %.2f m  wall height %.2f m' % (p[0], 2 * math.degrees(math.atan(H / 2 / p[0])), math.degrees(p[1]), p[2], p[3], p[4], p[5], p[6]))
print('horizon row %.1f; residuals px: rms %.2f max %.2f' % (H / 2 - p[0] * math.tan(p[1]), np.sqrt((rr ** 2).mean()), np.abs(rr).max()))
print(np.round(rr, 1))
