# usage: samp.py [render.png]   prints reference vs render colours at named sample points
import sys
from lib import *
ref = np.asarray(Image.open(os.path.join(ROOT, 'out', 'reference_1288.png')).convert('RGB').resize((W, H))).astype(float)
out = np.asarray(Image.open(sys.argv[1] if len(sys.argv) > 1 else 'cur.png').convert('RGB').resize((W, H), Image.LANCZOS)).astype(float)
PTS = {'ground mid 660,596': (660, 596), 'ground 300,615': (300, 615), 'ground 560,615': (560, 615), 'ground 930,625': (930, 625), 'ground far 480,548': (700, 560),
       'ground far 20,560': (20, 560), 'fg 200,700': (200, 700), 'fg 600,690': (600, 690), 'fg 800,665': (800, 665), 'fg 500,655': (500, 655), 'fg 100,715': (100, 715),
       'pod A-face 450,440': (462, 430), 'pod white 425,520': (430, 540), 'pod door side 590,500': (592, 505), 'turbine mast 283,430': (283, 440), 'turb blade 180,290': (180, 290),
       'tower pod 800,300': (790, 303), 'tower mast 825,400': (826, 420), 'pillar 1060,400': (1062, 400), 'mesa 230,420': (230, 420), 'mesa 900,430': (900, 430),
       'olive 1200,570': (1200, 575), 'red 1125,555': (1125, 560), 'olive 190,580': (190, 580), 'orange 125,560': (125, 560), 'shadow 215,607': (215, 607), 'shadow pod 640,588': (720, 589)}
for n, (x, y) in PTS.items():
    a = ref[y - 2:y + 3, x - 2:x + 3].reshape(-1, 3).mean(0); b = out[y - 2:y + 3, x - 2:x + 3].reshape(-1, 3).mean(0)
    print('%-26s ref %-18s out %-18s' % (n, a.round().astype(int), b.round().astype(int)))
