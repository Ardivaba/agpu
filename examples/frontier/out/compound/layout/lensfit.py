# The lens from the crates' LIDS: the four corners of each clearly drawn lid (left, back, right, front; 1288 x 725 px), put on
# a level plane through the camera. A depth stretch s (= focal length over the present one) makes the lid's two edges at its
# front corner square; s for each lid, and for its back corner too. usage: lensfit.py
import math, numpy as np, params as P, wire
CAM = wire.CAM; H = P.HORIZON_ROW
LIDS = {'front left grey': [(383.3, 447.5), (426.7, 435), (455.8, 450.8), (414.2, 460.8)], 'front left orange': [(316.7, 468.3), (363.3, 451.7), (397.5, 470), (348.3, 483.3)],
        'front left cream (back right)': [(323.3, 410.8), (365, 401.7), (393.3, 421.7), (342.5, 425.8)], 'front right cream (back)': [(859, 459), (910, 439), (953, 455), (898, 468)],
        'front right grey': [(872, 505), (910, 491), (947, 509), (908, 521)], 'front right orange': [(918, 486), (957, 472), (1003, 494), (960, 503)],
        'back right grey': [(907.1, 323.6), (934.3, 315), (962.9, 323.6), (928.6, 332.9)], 'back right orange': [(922.9, 305.7), (952.9, 295), (999.3, 312.1), (968.6, 322.1)]}
def pt(c): return np.array([(c[0] - CAM.cx) / (c[1] - H), CAM.f / (c[1] - H)])        # x and z up to one common factor
def stretch(o, a, b):
    u, v = pt(a) - pt(o), pt(b) - pt(o); q = -(u[0] * v[0]) / (u[1] * v[1]); ang = math.degrees(math.acos(np.dot(u, v) / np.linalg.norm(u) / np.linalg.norm(v)))
    return (math.sqrt(q) if q > 0 else float('nan')), ang
if __name__ == '__main__':
    S = []
    for name, (l, b, r, f) in LIDS.items():
        s1, a1 = stretch(f, r, l); s2, a2 = stretch(b, l, r); S += [s1, s2]
        print('%-30s front corner %5.1f deg -> s %.2f   back corner %5.1f deg -> s %.2f' % (name, a1, s1, a2, s2))
    S = np.array(S); print('lids: mean s %.2f, median %.2f, sd %.2f  -> fov %.1f' % (np.nanmean(S), np.nanmedian(S), np.nanstd(S), 2 * math.degrees(math.atan(362.5 / (CAM.f * np.nanmedian(S))))))
