# usage: ys.py tag model[+model] x0,y0,x1,y1 x,row,scale[,hratio] yaw1,yaw2,... [zoom]
# Orientation by eye: renders the model alone (fitc.py's renderer) at each yaw and writes ys_<tag>.jpg: the reference crop
# first, then one labelled crop per yaw, all at the same zoom.
import sys
a = sys.argv[1:]; sys.argv = [sys.argv[0], a[0], a[1], a[2], '0', '0', '0', '1']
import fitc
from fitc import *
box = [int(v) for v in a[2].split(',')]; z = int(a[5]) if len(a) > 5 else 3; v = [float(c) for c in a[3].split(',')]
ref = Image.fromarray(cv2.cvtColor(fitc.refc, cv2.COLOR_BGR2RGB)); parts = [('ref', ref.crop(box))]
for i, yaw in enumerate(float(c) for c in a[4].split(',')):
    p = [v[0], v[1], yaw, v[2], v[3] if len(v) > 3 else 1.0, P.FOV]
    img = fitc.render(p, os.path.join(fitc.D, 'ys%d.png' % i)); parts.append(('yaw %g' % yaw, Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB)).crop(box)))
w, h = (box[2] - box[0]) * z, (box[3] - box[1]) * z; cols = max(1, min(len(parts), 1900 // w)); rows = (len(parts) + cols - 1) // cols
o = Image.new('RGB', (w * cols, h * rows)); d = ImageDraw.Draw(o)
for i, (lab, q) in enumerate(parts):
    o.paste(q.resize((w, h), Image.LANCZOS), ((i % cols) * w, (i // cols) * h)); d.text(((i % cols) * w + 4, (i // cols) * h + 4), lab, fill=(255, 255, 0))
o.save('ys_%s.jpg' % a[0], quality=90); print(o.size)
