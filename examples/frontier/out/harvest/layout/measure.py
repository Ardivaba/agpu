# How close each object is to the reference (1288 x 724): mean distance from the model's projected outline to the
# nearest reference edge inside the object's box, and the share of the outline within 2 px.
import cv2
from lib import *
import layout
cam = layout.CAM
refc = cv2.resize(cv2.imread(REF), (W, H), interpolation=cv2.INTER_AREA)
E = np.zeros((H, W), 'uint8')
for c in range(3): E |= cv2.Canny(cv2.GaussianBlur(refc[..., c], (3, 3), 0), 40, 110)
BOX = {'crawler': (160, 120, 885, 415), 'mech': (90, 290, 350, 630), 'woman': (285, 365, 440, 612), 'digger': (565, 430, 690, 585), 'blower': (860, 395, 965, 525),
       'alien': (1005, 470, 1125, 600), 'truck': (1000, 355, 1200, 455), 'balloon': (965, 75, 1030, 225)}
HIDE = {'crawler': [(90, 285, 445, 620), (560, 430, 680, 570)]}
print('%-8s %-10s %s' % ('object', 'mean', 'within 2 px'))
for name, box in BOX.items():
    m = np.zeros((H, W), bool); bm = np.zeros((H, W), bool); bm[box[1]:box[3], box[0]:box[2]] = True
    for g in HIDE.get(name, []): bm[g[1]:g[3], g[0]:g[2]] = False
    for o in layout.OBJS:
        if o.get('group') == name: m |= np.asarray(mask(cam, o['model'], o['pos'], o['q'], o.get('scale', 1.0))) > 0
    dt = cv2.distanceTransform(((E * bm) == 0).astype('uint8'), cv2.DIST_L2, 3); o = outline(m) & bm; d = dt[o]
    print('%-8s %5.2f px   %3.0f %%' % (name, d.mean(), 100 * (d <= 2).mean()))
