# usage: ortho.py out.jpg model [view=front|top|side|back] [px per metre=60]   a near-orthographic view of a model with a 1 m grid in model metres
# front: x right, y up (seen from +Z); side: z right (towards -Z... labelled), y up (seen from +X); top: x right, z down (seen from above)
import sys
from view import *
m = find(sys.argv[2]); view = sys.argv[3] if len(sys.argv) > 3 else 'front'; k = float(sys.argv[4]) if len(sys.argv) > 4 else 60.0
v, _ = load(m); lo, hi = v.min(0), v.max(0); c = (lo + hi) / 2; D = 2000.0
ax = {'front': (0, 1), 'back': (0, 1), 'side': (2, 1), 'top': (0, 2)}[view]
ext = [hi[ax[0]] - lo[ax[0]] + 1.0, hi[ax[1]] - lo[ax[1]] + 1.0]; w, h = int(ext[0] * k), int(ext[1] * k)
fov = 2 * math.degrees(math.atan(ext[1] / 2 / D))
pos = {'front': [c[0], c[1], c[2] + D], 'back': [c[0], c[1], c[2] - D], 'side': [c[0] + D, c[1], c[2]], 'top': [c[0], c[1] + D, c[2] + 0.001]}[view]
sc = {"schema": 1, "camera": {"position": pos, "target": c.tolist(), "fov": fov, "near": 10, "far": 5000}, "environment": ENV, "meshes": [{"name": m, "gltf": ""}], "entities": [{"id": 1, "mesh": m, "position": [0, 0, 0]}]}
render_scene(sc, sys.argv[1] + '.png', w, h, 'ortho'); im = Image.open(sys.argv[1] + '.png').convert('RGB'); d = ImageDraw.Draw(im, 'RGBA')
def X(a): 
    t = (a - c[ax[0]]) * k; t = -t if view in ('back', 'side') else t; return w / 2 + t
def Y(b):
    t = (b - c[ax[1]]) * k; return h / 2 + t if view == 'top' else h / 2 - t
for a in range(int(math.floor(lo[ax[0]])) - 1, int(hi[ax[0]]) + 2):
    d.line([(X(a), 0), (X(a), h)], fill=(255, 255, 0, 120 if a else 255)); d.text((X(a) + 2, 2), str(a), fill=(255, 255, 0, 255))
for b in range(int(math.floor(lo[ax[1]])) - 1, int(hi[ax[1]]) + 2):
    d.line([(0, Y(b)), (w, Y(b))], fill=(255, 255, 0, 120 if b else 255)); d.text((2, Y(b) + 2), str(b), fill=(255, 255, 0, 255))
im.save(sys.argv[1], quality=90); os.remove(sys.argv[1] + '.png'); print(im.size, view, 'axes', 'xyz'[ax[0]], 'xyz'[ax[1]])
