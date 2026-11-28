# usage: poses.py tag model[+model] x0,y0,x1,y1 "x,row,yaw,scale[,hratio];x,row,yaw,scale;..." [zoom]
# renders the model alone at each pose (fitc.py's renderer) and writes poses_<tag>.jpg: the reference crop, then one blend-free crop per pose
import sys
sys.argv_keep = sys.argv; a = sys.argv[1:]
sys.argv = [sys.argv[0], a[0], a[1], a[2], '0', '0', '0', '1']
import fitc
from fitc import *
box = [int(v) for v in a[2].split(',')]; z = int(a[4]) if len(a) > 4 else 2
ref = Image.fromarray(cv2.cvtColor(fitc.refc, cv2.COLOR_BGR2RGB)); parts = [ref.crop(box)]
for i, s in enumerate(a[3].split(';')):
    v = [float(c) for c in s.split(',')]; p = [v[0], v[1], v[2], v[3], v[4] if len(v) > 4 else 1.0, P.FOV]
    img = fitc.render(p, os.path.join(fitc.D, 'pose%d.png' % i)); im = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB)).crop(box)
    parts += [im, Image.blend(parts[0], im, 0.5)]; print(i, s, 'cost %.3f' % fitc.cost(p))
parts = [q.resize((q.width * z, q.height * z), Image.LANCZOS) for q in parts]
cols = 5; rows = (len(parts) + cols - 1) // cols
o = Image.new('RGB', (parts[0].width * min(cols, len(parts)), parts[0].height * rows))
for i, q in enumerate(parts): o.paste(q, ((i % cols) * q.width, (i // cols) * q.height))
o.save('poses_%s.jpg' % a[0], quality=88)
