# usage: overlay.py name  [x0 y0 x1 y1 [zoom]]   draws the outlines of layout.HEROES over the reference -> ov_<name>.png
import sys, importlib
from lib import *
import layout; importlib.reload(layout)
def draw(objs, cam, box=None, zoom=2, name='ov.png'):
    ref = Image.open(os.path.join(ROOT, 'out', 'reference_1288.png')).convert('RGB').resize((W, H))
    a = np.asarray(ref).copy()
    cols = [(0, 255, 255), (255, 0, 255), (255, 255, 0), (0, 255, 0), (0, 0, 255), (255, 255, 255)]
    for i, o in enumerate(objs):
        m = mask(cam, o['model'], o['pos'], o['q'], o.get('scale', 1.0))
        a[outline(m)] = cols[i % len(cols)]
    im = Image.fromarray(a)
    if box: im = im.crop(box)
    if zoom != 1: im = im.resize((im.width * zoom, im.height * zoom), Image.NEAREST)
    im.save(name)
if __name__ == '__main__':
    box = tuple(int(v) for v in sys.argv[2:6]) if len(sys.argv) >= 6 else None
    zoom = int(sys.argv[6]) if len(sys.argv) > 6 else (2 if box else 1)
    draw(layout.HEROES, layout.CAM, box, zoom, 'ov_%s.png' % sys.argv[1])
