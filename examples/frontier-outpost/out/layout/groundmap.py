# The ground's colours, taken from the reference: the picture's ground (objects, their shadows, the mist and the logo
# cut out and filled in from around them, scatter smoothed away) is quantised into a few colour classes, and each class
# becomes a flat mesh on the ground plane (../../ground/class_<k>.obj), built from image-space cells projected through
# the matched camera. Columns left and right of the frame and rows below it repeat the frame's edge.
# usage: groundmap.py   -> ../../ground/*.obj, ground_classes.json, ground_ref.png (the filled ground), ground_cls.png
import cv2, json
from lib import *
import layout
cam = layout.CAM
K = 16; CELL = 2; ROW0 = 372; ROW_WEIGHT = 0.25
bgr = cv2.resize(cv2.imread(os.path.join(ROOT, 'out', 'reference.png')), (W, H), interpolation=cv2.INTER_AREA)
# what is not bare ground: every model's silhouette, grown; shadows, mist and the logo by hand
ex = np.zeros((H, W), 'uint8')
for o in layout.OBJS:
    if 'model' in o and o.get('group') is not None or ('model' in o and ('Plant' in o['model'] or 'Rock' in o['model'] or 'Grass' in o['model'])):
        if 'Mountain' in o['model'] or 'Dunes' in o['model'] or 'Pillar' in o['model'] or 'Cliff' in o['model']: continue
        ex |= (np.asarray(mask(cam, o['model'], o['pos'], o['q'], o.get('scale', 1.0))) > 0).astype('uint8')
ex = cv2.dilate(ex, np.ones((13, 13), 'uint8'))
for (x0, y0, x1, y1) in [(140, 495, 485, 648), (430, 390, 645, 648), (1040, 455, 1140, 530), (1190, 495, 1245, 548), (30, 510, 90, 570), (430, 390, 535, 612), (650, 375, 730, 545), (790, 385, 1185, 446), (20, 395, 222, 428), (425, 374, 510, 394), (565, 374, 715, 396),
                         (990, 610, 1288, 724), (0, 572, 150, 660), (1120, 370, 1255, 498), (718, 372, 756, 424), (190, 366, 216, 424), (225, 366, 312, 386)]:
    ex[y0:y1, x0:x1] = 1
for poly in [[(150, 560), (240, 545), (300, 585), (350, 600), (440, 600), (475, 632), (360, 642), (200, 602)], [(455, 596), (625, 603), (630, 628), (520, 642), (435, 626)],
             [(610, 512), (700, 528), (800, 545), (938, 546), (945, 574), (800, 572), (640, 548)], [(1200, 482), (1288, 478), (1288, 500), (1210, 498)],
             [(880, 428), (1110, 425), (1110, 452), (880, 452)]]:
    cv2.fillPoly(ex, [np.array(poly, np.int32)], 1)
fill = cv2.inpaint(bgr, ex, 9, cv2.INPAINT_TELEA)
fill = cv2.medianBlur(fill, 15); fill = cv2.GaussianBlur(fill, (0, 0), 3)
cv2.imwrite('ground_ref.png', fill)
yy = np.repeat(np.arange(H - ROW0, dtype=np.float32)[:, None], W, 1)
g = np.concatenate([fill[ROW0:].astype(np.float32), (np.sqrt(yy) * 18 * ROW_WEIGHT)[..., None]], -1).reshape(-1, 4)
crit = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 60, 0.2)
cv2.setRNGSeed(3); _, lab, cen = cv2.kmeans(g, K, None, crit, 5, cv2.KMEANS_PP_CENTERS)
lab = lab.reshape(H - ROW0, W)
vis = cen[lab][..., :3].astype('uint8'); cv2.imwrite('ground_cls.png', vis)
# cells -> runs -> quads on the ground
os.makedirs(os.path.join(ROOT, 'ground'), exist_ok=True)
rows = list(range(ROW0, H, CELL)) + [H, 760, 820, 900, 1000, 1150]
cols = list(range(-420, W + 421, CELL))
def gp(x, y): p = cam.ground(x, y); return p
quads = {k: [] for k in range(K)}
for ri in range(len(rows) - 1):
    y0, y1 = rows[ri], rows[ri + 1]; yc = min(int((y0 + y1) / 2), H - 1) - ROW0
    cls = [int(lab[yc, min(max(int((cols[ci] + cols[ci + 1]) / 2), 0), W - 1)]) for ci in range(len(cols) - 1)]
    ci = 0
    while ci < len(cls):
        cj = ci
        while cj + 1 < len(cls) and cls[cj + 1] == cls[ci]: cj += 1
        xa, xb = cols[ci], cols[cj + 1]
        quads[cls[ci]].append([gp(xa, y0), gp(xb, y0), gp(xb, y1), gp(xa, y1)])
        ci = cj + 1
info = []
for k in range(K):
    with open(os.path.join(ROOT, 'ground', 'class_%d.obj' % k), 'w') as f:
        f.write('# frontier-outpost ground colour class %d, written by out/layout/groundmap.py\nvn 0 1 0\n' % k)
        n = 0
        for q in quads[k]:
            for p in q: f.write('v %.3f 0 %.3f\n' % (p[0], p[2]))
            f.write('f %d//1 %d//1 %d//1\nf %d//1 %d//1 %d//1\n' % (n + 1, n + 4, n + 3, n + 1, n + 3, n + 2)); n += 4
    b, gg, r = [float(c) for c in cen[k][:3]]
    info.append({'class': k, 'srgb': [round(r), round(gg), round(b)], 'share': float((lab == k).mean()), 'quads': len(quads[k])})
json.dump(info, open('ground_classes.json', 'w'), indent=1)
np.save('ground_lab.npy', lab.astype('uint8')); np.save('ground_ex.npy', ex)
for i in info: print(i)
