# prints the projected box (columns, rows) of every boulder and cliff of the layout, to tune params.ROCKS / CLIFFS against the drawing
from lib import *
import layout
for o in layout.OBJS:
    if o.get('group') == 'rocks':
        b = bbox(layout.CAM, o['model'], o['pos'], o['q'], o['scale']); print('%-22s x %5.0f..%5.0f  rows %5.0f..%5.0f   y %.2f' % (o['model'], b[0], b[2], b[1], b[3], o['pos'][1]))
