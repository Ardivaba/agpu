# usage: measure.py   projected box of each main object minus the box read off the drawing (px: left, top, right, bottom) -> measure.txt
from layout import *
out = []
for name, box in P.DRAWN.items():
    o = next(o for o in OBJS if o.get('name') == name); b = bbox(CAM, o['model'], o['pos'], o['q'], o['scale'])
    out.append('%-20s ours %5.0f %5.0f %5.0f %5.0f   drawn %5d %5d %5d %5d   diff %+4.0f %+4.0f %+4.0f %+4.0f' % (name, *b, *box, *(np.array(b) - np.array(box))))
open(os.path.join(HERE, 'measure.txt'), 'w').write('\n'.join(out) + '\n'); print('\n'.join(out))
