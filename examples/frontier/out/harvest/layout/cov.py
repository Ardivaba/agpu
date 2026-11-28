# usage: cov.py tag pitch x d yaw ybase [model]   draws the crawler's outline for that pose over the reference
import sys, cv2
sys.argv, args = sys.argv[:1] + ['0', '0'], sys.argv[1:]
import crawlerfit as C
from lib import *
if len(args) > 6: C.MODEL = find(args[6])
p = [float(a) for a in args[1:6]]
a = cv2.cvtColor(C.refc, cv2.COLOR_BGR2RGB).copy(); m = C.sil(p); a[outline(m)] = (0, 255, 255)
print('cost', C.cost(p)); Image.fromarray(a).save('cov_%s.png' % args[0])
