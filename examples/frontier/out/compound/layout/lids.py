# How much lid shows: rows from each crate lid's front corner up to its back corner, drawn (lensfit.LIDS) against the fitted
# boxes under a lens. usage: lids.py [fov]
import sys, math, numpy as np, params as P
if len(sys.argv) > 1: P.FOV = float(sys.argv[1])
import wire, crates as C, lensfit as LF
MAP = {'front left grey': ('crates_b', 4), 'front left orange': ('crates_b', 3), 'front left cream (back right)': ('crates_b', 1), 'front right cream (back)': ('crates_c', 1),
       'front right grey': ('crates_c', 2), 'front right orange': ('crates_c', 3), 'back right grey': ('crates_a', 3), 'back right orange': ('crates_a', 4)}
tot = [0, 0]; angs = []
for name, (st, i) in MAP.items():
    l, b, r, f = LF.LIDS[name]; G0, yaw, w, d, h, _ = C.box_of(P.CRATES[st][i]); ex = np.array([math.cos(math.radians(yaw)), 0, -math.sin(math.radians(yaw))]); ez = np.array([math.sin(math.radians(yaw)), 0, math.cos(math.radians(yaw))])
    q = wire.CAM.project([G0 + [0, h, 0], G0 + ex * w - ez * d + [0, h, 0]])[0]; a = LF.stretch(f, r, l)[1]; angs.append(a)
    print('%-30s lid depth drawn %5.1f rows, ours %5.1f   drawn front corner %5.1f deg' % (name, f[1] - b[1], q[0][1] - q[1][1], a)); tot[0] += f[1] - b[1]; tot[1] += q[0][1] - q[1][1]
print('fov %.1f: lids drawn %.0f rows in all, ours %.0f (%.0f %% more); drawn lid front corners %.1f deg on average (90 = a square lid under this lens)' % (P.FOV, tot[0], tot[1], 100 * (tot[1] / tot[0] - 1), np.mean(angs)))
