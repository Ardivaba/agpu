# Numbers for NOTES.md: each object's projected box against the box read off the reference (1288 x 725), the walls' lines,
# and the distances the look pass needs. usage: measure.py > measure.txt
from lib import *
import layout as L, params as P
ART = {'tower': (203, 3, 388, 292), 'dome': (593, 65, 846, 272), 'pad': (462, 283, 785, 455), 'rover': (152, 268, 335, 390), 'hut_l': (0, 362, 168, 545),
       'hut_r': (1068, 283, 1246, 447), 'crates_a': (830, 275, 1000, 368), 'crates_b': (261, 400, 460, 522), 'crates_c': (782, 437, 1003, 563)}
def gbox(objs):
    bs = np.array([bbox(L.CAM, o['model'], o['pos'], o['q'], o['scale']) for o in objs]); return (max(bs[:, 0].min(), 0), bs[:, 1].min(), min(bs[:, 2].max(), W), bs[:, 3].max())
print('projected box minus drawn box (px): left, top, right, bottom')
for name, a in ART.items():
    b = gbox([o for o in L.OBJS if o.get('group') == name]); print('  %-9s %+5.0f %+5.0f %+5.0f %+5.0f' % (name, b[0] - a[0], b[1] - a[1], b[2] - a[2], b[3] - a[3]))
for o, a in zip([o for o in L.OBJS if o.get('group') == 'lights'], P.LIGHTS):
    b = gbox([o]); print('  %-9s %+5.0f %+5.0f %+5.0f %+5.0f' % ('light', b[0] - a[0], b[1] - a[2], b[2] - a[1], b[3] - a[3]))
pr = lambda x, y, z: L.CAM.project([x, y, z])[0][0]
print('walls (inner feet, x z in m): back left %s, back right %s; left wall on to %s, right wall on to %s' % (np.round(L.BL, 2), np.round(L.BR, 2), np.round(L.CL, 2), np.round(L.CR, 2)))
print('  far wall: inner foot row %.1f, top front edge row %.1f (drawn 243 / 177-178), %.2f m tall, %.2f m thick, pillars %.2f m' % (pr(0, 0, L.ZB)[1], pr(0, L.WH, L.ZB)[1], L.WH, L.WT, L.WH * 1.025))
for nm, a, b, pts in (('left', L.BL, L.CL, [(174, 232.5), (129, 274), (115, 289), (73, 328), (57, 343), (25, 368)]), ('right', L.BR, L.CR, [(1113, 197), (1150, 230), (1163, 240), (1203, 287), (1218, 301), (1260, 353)])):
    res = []; d = (b - a) / np.linalg.norm(b - a); segs = sorted((float(np.dot(np.array([o['pos'][0], o['pos'][2]]) - a, d)), o['scale'][1] * 1.67) for o in L.OBJS if o.get('name') == nm.capitalize() + ' wall')
    for (x, r) in pts:
        hh = L.WH
        for _ in range(3):                                                         # the height of the stretch seen in that column
            s = L.along(a, b, x, hh); hh = [h for (s0, h) in segs if s0 <= s + 0.6][-1]
        q = a + d * L.along(a, b, x, hh); res.append(pr(q[0], hh, q[1])[1] - r)
    print('  %s wall: top front edge against 6 drawn points, rows ours minus drawn: %s' % (nm, ' '.join('%+.1f' % v for v in res)))
print('  near wall: outer foot row %.1f, top outer edge row %.1f (drawn 674 / 606), %.2f m tall (the far wall is %.2f), %.2f m thick; z of its middle %.2f; ends x %.2f and %.2f' % (pr(0, 0, L.ZFO)[1], pr(0, L.NH, L.ZFO)[1], L.NH, L.WH, L.NT, L.ZF, L.FL[0], L.FR[0]))
print('  a %.1f m near wall (the far wall\'s height) with the same foot would reach up to row %.0f' % (L.WH, pr(0, L.WH, L.ZFO)[1]))
g = [o for o in L.OBJS if o.get('name') == 'Front wall gate'][0]; print('  front gate: x %.2f .. %.2f' % (g['pos'][0], g['pos'][0] + 2.5 * g['scale'][0]))
pad = [o for o in L.OBJS if o.get('name') == 'Landing pad'][0]; print('pad centre: x %.2f z %.2f' % (pad['pos'][0], pad['pos'][2]))
cx, cz = (L.BL[0] + L.BR[0]) / 2, (L.ZB + L.ZF) / 2; print('yard centre: x %.2f z %.2f; half extents %.2f (x, at the far wall) x %.2f (z)' % (cx, cz, (L.BR[0] - L.BL[0]) / 2, (L.ZF - L.ZB) / 2))
print('farthest geometry by group (distance from the camera on the ground / from the yard centre, m; farthest z):')
for grp in ('walls', 'tower', 'dome', 'poles', 'lights', 'rocks', 'cacti', 'stones'):
    far = (0, 0, 0)
    for o in L.OBJS:
        if o.get('group') != grp or 'model' not in o: continue
        v, _ = world_verts(o['model'], o['pos'], o['q'], o['scale']); v = v[v[:, 1] > -0.01] if grp == 'rocks' else v
        d = np.hypot(v[:, 0], v[:, 2]).max(); far = max(far, (d, np.hypot(v[:, 0] - cx, v[:, 2] - cz).max(), v[:, 2].min()))
    print('  %-7s %6.1f %6.1f   z %.1f' % (grp, far[0], far[1], far[2]))
