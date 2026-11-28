# How far each hero is from the reference, in 1288 x 724 pixels. The reference side is a colour-rule mask inside a box
# (the same rules fit.py uses); the layout side is the model's projected silhouette (identical to the engine's raster).
from lib import *
import layout, fit_rules
cam = layout.CAM
ref = np.asarray(Image.open(os.path.join(ROOT, 'out', 'reference_1288.png')).convert('RGB').resize((W, H))).astype(int)
def edges(m):
    ys, xs = np.nonzero(m); return xs.min(), xs.max(), ys.min(), ys.max(), xs.mean(), ys.mean()
def sil(names):
    m = np.zeros((H, W), bool)
    for o in layout.HEROES:
        if o['model'] in names: m |= np.asarray(mask(cam, o['model'], o['pos'], o['q'], o.get('scale', 1.0))) > 0
    return m
print('%-10s %6s  %s' % ('object', 'IoU', 'offset of the layout from the reference, px (+x right, +y down)'))
for name, (box, rule, models, bottom_ok) in fit_rules.RULES.items():
    bm = np.zeros((H, W), bool); bm[box[1]:box[3], box[0]:box[2]] = True
    for ig in fit_rules.IGNORE.get(name, []): bm[ig[1]:ig[3], ig[0]:ig[2]] = False
    t = rule(ref) & bm; m = sil(models) & bm
    a = edges(t); b = edges(m); iou = (t & m).sum() / (t | m).sum()
    s = 'left %+d  right %+d  top %+d' % (b[0] - a[0], b[1] - a[1], b[2] - a[2])
    if bottom_ok: s += '  bottom %+d' % (b[3] - a[3])
    s += '  centroid (%+.1f, %+.1f)' % (b[4] - a[4], b[5] - a[5])
    print('%-10s %6.3f  %s' % (name, iou, s))
# keypoints read off the reference by hand (gridded crops), against the model's own points
print('\nkeypoints (reference pixel -> layout pixel, offset)')
def proj(o, p):
    s = o.get('scale', 1.0); s = np.array([s] * 3 if np.isscalar(s) else s, float)
    return cam.project(np.array(o['pos']) + qrot(o['q'], np.array(p) * s))[0][0]
H_ = {o['model']: o for o in layout.HEROES}
bike = H_['SM_Veh_Bike_01_Alt04C']; v, _ = load('SM_Veh_Bike_01_Alt04C')
fw = v[(v[:, 2] > 1.2) & (v[:, 1] < 0.8)]; rw = v[(v[:, 2] < -0.9) & (v[:, 1] < 1.0)]
KP = [('bike front wheel centre', (870.5, 574.5), proj(bike, [0, (fw[:, 1].min() + fw[:, 1].max()) / 2, (fw[:, 2].min() + fw[:, 2].max()) / 2])),
      ('bike rear wheel centre', (1028, 570.5), proj(bike, [0, (rw[:, 1].min() + rw[:, 1].max()) / 2, (rw[:, 2].min() + rw[:, 2].max()) / 2])),
      ('bike rear wheel bottom', (1028, 595), proj(bike, [0, 0, (rw[:, 2].min() + rw[:, 2].max()) / 2])),
      ('tower tip', (835, 232), None), ('tower foot bottom centre', (846, 557.5), proj(H_['SM_Prop_Antenna_01'], [0, 0, 0])),
      ('pod short antenna tip', (489, 325), None)]
tv, _ = world_verts('SM_Prop_Antenna_01', H_['SM_Prop_Antenna_01']['pos'], H_['SM_Prop_Antenna_01']['q'], H_['SM_Prop_Antenna_01']['scale'])
KP[3] = (KP[3][0], KP[3][1], cam.project(tv[tv[:, 1].argmax()])[0][0])
pod = H_['SM_Bld_Pod_01_Alt01B']; pv, _ = world_verts('SM_Bld_Pod_01_Alt01B', pod['pos'], pod['q'], pod['scale']); pp = cam.project(pv)[0]
KP[5] = (KP[5][0], KP[5][1], pp[pv[:, 1].argmax()])
for n, r, p in KP:
    print('%-26s ref (%6.1f, %6.1f)  layout (%6.1f, %6.1f)  offset (%+5.1f, %+5.1f)' % (n, r[0], r[1], p[0], p[1], p[0] - r[0], p[1] - r[1]))
