# How close each hero is to the reference (1288 x 724 px).
#  chamfer: mean distance from the model's projected outline to the nearest reference edge, and the share within 2 px
#  overlap: IoU of the model's silhouette with a colour-rule mask of the reference, where a rule isolates the object
import cv2, sys
from lib import *
import layout, fit
cam = layout.CAM
ref = np.asarray(Image.open(os.path.join(ROOT, 'out', 'reference.png')).convert('RGB').resize((W, H), Image.LANCZOS)).astype(int)
R, Gc, B = ref[..., 0], ref[..., 1], ref[..., 2]; S = R + Gc + B
neutral = (B * 2 > R) & (S < 560)
RULES = {'trike': (lambda: neutral | ((R > 80) & (Gc < 62) & (B < 62)), (130, 418, 448, 622), [(425, 385, 448, 470)]),
         'hover': (lambda: neutral, (600, 412, 935, 568), [(648, 372, 730, 545)]),
         'rig': (lambda: ((R > Gc + 70) & (S < 520)) | ((S < 450) & (R > B + 20)), (795, 300, 1185, 392), [])}
def sil(name):
    m = np.zeros((H, W), bool)
    for o in layout.OBJS:
        if o.get('group') == name: m |= np.asarray(mask(cam, o['model'], o['pos'], o['q'], o.get('scale', 1.0))) > 0
    return m
print('%-8s %-9s %-10s %-7s %s' % ('object', 'chamfer', 'within 2px', 'IoU', 'silhouette edges, layout minus reference (px)'))
dump = np.zeros((H, W, 3), 'uint8')
for name in ['trike', 'rider', 'hover', 'drifter', 'gunner', 'rig', 'truck', 'hand', 'rig2', 'rig3']:
    box = fit.BOX[name]; e = fit.edges(box); dt = cv2.distanceTransform((e == 0).astype('uint8'), cv2.DIST_L2, 3)
    m = sil(name); o = outline(m); bm = np.zeros((H, W), bool); bm[box[1]:box[3], box[0]:box[2]] = True; o &= bm
    d = dt[o]; line = '%-8s %6.2f px %7.0f %%  ' % (name, d.mean(), 100 * (d <= 2).mean())
    if name in RULES:
        rule, rb, ign = RULES[name]; rm = np.zeros((H, W), bool); rm[rb[1]:rb[3], rb[0]:rb[2]] = True
        for g in ign: rm[g[1]:g[3], g[0]:g[2]] = False
        t = rule() & rm; mm = m & rm
        t = cv2.morphologyEx(t.astype('uint8'), cv2.MORPH_CLOSE, np.ones((5, 5), 'uint8')) > 0
        ys, xs = np.nonzero(t); ym, xm = np.nonzero(mm)
        line += '%5.2f   left %+d right %+d top %+d bottom %+d' % ((t & mm).sum() / (t | mm).sum(), xm.min() - xs.min(), xm.max() - xs.max(), ym.min() - ys.min(), ym.max() - ys.max())
        dump[t] = (255, 0, 0); dump[mm] = dump[mm] + np.array([0, 255, 0], 'uint8')
    else: line += '  -'
    print(line)
Image.fromarray(dump).save('measure_masks.png')
