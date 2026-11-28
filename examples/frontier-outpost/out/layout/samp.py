# usage: samp.py [render.png]   reference vs render colours at named points (5x5 means)
import sys
from lib import *
ref = np.asarray(Image.open(os.path.join(ROOT, 'out', 'reference.png')).convert('RGB').resize((W, H), Image.LANCZOS)).astype(float)
out = np.asarray(Image.open(sys.argv[1] if len(sys.argv) > 1 else 'cur.png').convert('RGB').resize((W, H), Image.LANCZOS)).astype(float)
PTS = {'trike rear tyre': (415, 545), 'trike red body': (345, 505), 'trike bedroll': (385, 448), 'trike cream hub': (385, 545), 'trike seat dark': (300, 500),
       'rider coat': (495, 500), 'rider helmet': (455, 425), 'rider boot': (512, 570), 'hover body': (790, 470), 'hover front fan': (870, 525), 'hover rear fan': (635, 505),
       'drifter coat': (668, 470), 'drifter trousers': (680, 500), 'robot body': (1195, 410), 'rig tower orange': (1150, 350), 'rig boom': (900, 365), 'rig A-frame': (878, 385),
       'truck side': (120, 370), 'truck rear': (70, 365), 'mountain R': (975, 280), 'mountain L': (515, 310), 'ridge far L': (120, 320), 'dune camp': (330, 360),
       'trike shadow': (330, 615), 'rider shadow': (560, 612), 'hover shadow': (880, 562), 'sand lit': (700, 620), 'sand red': (150, 600), 'green strip': (1000, 455),
       'turbine blade': (1062/1.6, 300), 'rig2 tower': (586, 375), 'drone': (322, 240)}
for n, (x, y) in PTS.items():
    x = int(x); a = ref[y - 2:y + 3, x - 2:x + 3].reshape(-1, 3).mean(0); b = out[y - 2:y + 3, x - 2:x + 3].reshape(-1, 3).mean(0)
    print('%-18s ref %-15s out %-15s' % (n, a.round().astype(int), b.round().astype(int)))
