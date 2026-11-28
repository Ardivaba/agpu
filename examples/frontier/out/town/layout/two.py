# usage: two.py "lx,lz" "px,row" "lx,lz" "px,row" [lift]   the foot pixel, yaw and scale along that local line that put two model
# ground points (model metres x,z) on two reference pixels (both on the ground, or lifted)
import sys
from layout import *
def solve(a, pa, b, pb, lift=0.0):
    A = np.array(CAM.ground(pa[0], pa[1], lift)); B = np.array(CAM.ground(pb[0], pb[1], lift)); d = B - A; l = np.array([b[0] - a[0], 0, b[1] - a[1]])
    s = np.linalg.norm(d) / np.linalg.norm(l); yaw = math.degrees(math.atan2(d[0], d[2]) - math.atan2(l[0], l[2]))
    o = A - qrot(quat(yaw), np.array([a[0], 0, a[1]]) * s); px = CAM.project([o[0], 0, o[2]])[0][0]
    return px[0], px[1], (yaw + 180) % 360 - 180, s
if __name__ == '__main__':
    f = lambda t: [float(c) for c in t.split(',')]
    print('foot %.1f, %.1f  yaw %.1f  scale %.3f' % solve(f(sys.argv[1]), f(sys.argv[2]), f(sys.argv[3]), f(sys.argv[4]), float(sys.argv[5]) if len(sys.argv) > 5 else 0.0))
