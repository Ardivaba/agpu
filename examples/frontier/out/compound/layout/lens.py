# usage: lens.py tag model[+model] x0,y0,x1,y1 x,row,yaw,scale[,hratio] fov1,fov2,... [zoom]
# The lens by eye: the model alone at the same ground pixel, yaw and scale under each fov (same eye height, horizon row and
# vanishing column, so only the world's depth stretches) beside the reference crop -> lens_<tag>.jpg
import sys
a = sys.argv[1:]; sys.argv = [sys.argv[0], 'lens_' + a[0], a[1], a[2], '0', '0', '0', '1']
import fitc
from fitc import *
box = [int(v) for v in a[2].split(',')]; z = int(a[5]) if len(a) > 5 else 2; v = [float(c) for c in a[3].split(',')]
ref = Image.fromarray(cv2.cvtColor(fitc.refc, cv2.COLOR_BGR2RGB)); parts = [('ref', ref.crop(box))]
for i, fov in enumerate(float(c) for c in a[4].split(',')):
    p = [v[0], v[1], v[2], v[3], v[4] if len(v) > 4 else 1.0, fov]
    img = fitc.render(p, os.path.join(fitc.D, 'l%d.png' % i)); parts.append(('fov %g  cost %.2f' % (fov, fitc.cost(p)), Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB)).crop(box)))
w, h = (box[2] - box[0]) * z, (box[3] - box[1]) * z; o = Image.new('RGB', (w * len(parts), h)); d = ImageDraw.Draw(o)
for i, (lab, q) in enumerate(parts): o.paste(q.resize((w, h), Image.LANCZOS), (i * w, 0)); d.text((i * w + 4, 4), lab, fill=(255, 255, 0))
o.save('lens_%s.jpg' % a[0], quality=90)
