# Fits each ground class's albedo so that, through the lighting and the Image pass, the class comes out at the colour it
# has in the reference. usage: calib.py [iterations]   (re-run after changing the sun, the haze or the grade)
import sys, json, subprocess
from lib import *
n = int(sys.argv[1]) if len(sys.argv) > 1 else 4
lab = np.load('ground_lab.npy'); ex = np.load('ground_ex.npy'); ROW0 = H - lab.shape[0]
ref = np.asarray(Image.open(os.path.join(ROOT, 'out', 'reference.png')).convert('RGB').resize((W, H), Image.LANCZOS)).astype(float)[ROW0:]
ok = ex[ROW0:] == 0
gc = json.load(open('ground_classes.json'))
alb = json.load(open('ground_albedo.json')) if os.path.exists('ground_albedo.json') else [[((c / 255.0) ** 2.2) * 0.45 for c in g['srgb']] for g in gc]
lin = lambda c: (np.clip(c, 1, 255) / 255.0) ** 2.2
for it in range(n):
    json.dump(alb, open('ground_albedo.json', 'w'))
    subprocess.run(['./render.sh', os.path.abspath('calib.png')], check=True, stdout=subprocess.DEVNULL)
    out = np.asarray(Image.open('calib.png').convert('RGB').resize((W, H), Image.LANCZOS)).astype(float)[ROW0:]
    err = []
    for g in gc:
        k = g['class']; m = (lab == k) & ok
        if m.sum() < 50: continue
        a = ref[m].mean(0); b = out[m].mean(0); err.append(np.abs(a - b).max())
        alb[k] = [float(np.clip(alb[k][c] * (lin(a[c]) / lin(b[c])) ** 0.9, 0.002, 1.0)) for c in range(3)]
    print('iteration %d: worst class channel error %.1f, mean %.1f' % (it, max(err), np.mean(err))); sys.stdout.flush()
json.dump(alb, open('ground_albedo.json', 'w'))
