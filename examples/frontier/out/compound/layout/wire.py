# wireframe overlays on the reference: wire.lines(list of (p3d, q3d, colour)) -> image; wire.save(img, name, box, zoom)
from lib import *
import params as P
CAM = Cam(pos=(P.CAM_X, P.EYE, P.CAM_Z), pitch=P.PITCH, fov=P.FOV, shift=P.SHIFT)
def ref(): return Image.open(REF).convert('RGB').resize((W, H), Image.LANCZOS)
def draw(segs, box, zoom=3, img=None, width=1):
    im = (img or ref()).crop(box).resize(((box[2] - box[0]) * zoom, (box[3] - box[1]) * zoom), Image.LANCZOS); d = ImageDraw.Draw(im)
    for a, b, col in segs:
        p, z = CAM.project([a, b])
        if (z < 0.1).any(): continue
        d.line([((p[0][0] - box[0]) * zoom, (p[0][1] - box[1]) * zoom), ((p[1][0] - box[0]) * zoom, (p[1][1] - box[1]) * zoom)], fill=col, width=width)
    return im
def box_segs(origin, yaw, w, d, h, col=(0, 255, 255), y0=0.0):
    """a box whose front-left bottom corner is origin; front face runs along local +X (w), the box extends back along local -Z (d)"""
    c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw)); ex = np.array([c, 0, -s]); ez = np.array([s, 0, c]); o = np.array(origin, float) + [0, y0, 0]
    k = [o, o + ex * w, o + ex * w - ez * d, o - ez * d]; t = [q + [0, h, 0] for q in k]; out = []
    for i in range(4): out += [(k[i], k[(i + 1) % 4], col), (t[i], t[(i + 1) % 4], col), (k[i], t[i], col)]
    return out
