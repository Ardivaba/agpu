# usage: poses.py tag model[+model] x0,y0,x1,y1 "x,row,yaw,scale[,hratio,fov,horizon,lift,pitch,roll];..." [zoom] [cols]
# several poses of one object beside the reference crop: render | blend per pose -> poses_<tag>.jpg
import sys
from fitc import *
a = sys.argv[1:]; box = [int(v) for v in a[2].split(',')]; z = int(a[4]) if len(a) > 4 else 2
F = Fit(a[0], a[1].split('+'), box); ref = Image.fromarray(cv2.cvtColor(F.refc, cv2.COLOR_BGR2RGB)); parts = [('ref', ref.crop(box))]
for i, s in enumerate(a[3].split(';')):
    p = full_p([float(c) for c in s.split(',')]); img = F.render(p, os.path.join(F.D, 'ps%d.png' % i))
    o = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB)); parts.append((s, o.crop(box))); parts.append(('blend ' + s, Image.blend(ref, o, 0.5).crop(box)))
w, h = (box[2] - box[0]) * z, (box[3] - box[1]) * z; cols = int(a[5]) if len(a) > 5 else max(1, min(len(parts), 1900 // w)); rows = (len(parts) + cols - 1) // cols
o = Image.new('RGB', (w * cols, h * rows)); d = ImageDraw.Draw(o)
for i, (lab, q) in enumerate(parts):
    o.paste(q.resize((w, h), Image.LANCZOS), ((i % cols) * w, (i // cols) * h)); d.text(((i % cols) * w + 4, (i // cols) * h + 4), lab, fill=(255, 255, 0))
o.save('poses_%s.jpg' % a[0], quality=90); print(o.size)
