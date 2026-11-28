# usage: ov.py name x0 y0 x1 y1 zoom [group,group..]   outlines of the layout's objects over the reference -> ov_<name>.png
import sys
from lib import *
import layout
def draw(name, box, zoom, groups=None):
    ref = Image.open(os.path.join(ROOT, 'out', 'reference.png')).convert('RGB').resize((W, H), Image.LANCZOS)
    a = np.asarray(ref).copy(); cols = [(0, 255, 255), (255, 0, 255), (255, 255, 0), (0, 255, 0), (80, 80, 255), (255, 255, 255)]
    for i, o in enumerate(layout.OBJS):
        if 'model' not in o or (groups and o.get('group') not in groups): continue
        if not groups and o.get('group') is None: continue
        m = mask(layout.CAM, o['model'], o['pos'], o['q'], o.get('scale', 1.0)); a[outline(m)] = cols[i % len(cols)]
    im = Image.fromarray(a).crop(box); im = im.resize((im.width * zoom, im.height * zoom), Image.NEAREST); im.save('ov_%s.png' % name)
if __name__ == '__main__':
    draw(sys.argv[1], tuple(int(v) for v in sys.argv[2:6]), int(sys.argv[6]), sys.argv[7].split(',') if len(sys.argv) > 7 else None)
