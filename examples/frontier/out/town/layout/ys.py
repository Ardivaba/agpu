# usage: ys.py tag model[+model] x0,y0,x1,y1 x,row,scale[,hratio,fov,horizon,lift,pitch,roll] yaw1,yaw2,... [zoom]
# Orientation by eye: the model alone at each yaw beside the reference crop -> ys_<tag>.jpg
import sys
from fitc import *
a = sys.argv[1:]; box = [int(v) for v in a[2].split(',')]; z = int(a[5]) if len(a) > 5 else 3; v = [float(c) for c in a[3].split(',')]
F = Fit(a[0], a[1].split('+'), box); ref = Image.fromarray(cv2.cvtColor(F.refc, cv2.COLOR_BGR2RGB)); parts = [('ref', ref.crop(box))]
for i, yaw in enumerate(float(c) for c in a[4].split(',')):
    p = full_p([v[0], v[1], yaw] + v[2:]); img = F.render(p, os.path.join(F.D, 'ys%d.png' % i))
    o = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB)); parts.append(('yaw %g' % yaw, o.crop(box))); parts.append(('blend %g' % yaw, Image.blend(ref, o, 0.5).crop(box)))
w, h = (box[2] - box[0]) * z, (box[3] - box[1]) * z; cols = max(1, min(len(parts), 1900 // w)); rows = (len(parts) + cols - 1) // cols
o = Image.new('RGB', (w * cols, h * rows)); d = ImageDraw.Draw(o)
for i, (lab, q) in enumerate(parts):
    o.paste(q.resize((w, h), Image.LANCZOS), ((i % cols) * w, (i // cols) * h)); d.text(((i % cols) * w + 4, (i // cols) * h + 4), lab, fill=(255, 255, 0))
o.save('ys_%s.jpg' % a[0], quality=90); print(o.size)
