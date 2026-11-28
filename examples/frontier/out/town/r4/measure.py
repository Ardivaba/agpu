#!/usr/bin/env python3
# Lit and shaded colour per region of gains.md: python3 measure.py RENDER.png   (boxes are picture pixels at 1288 x 725)
# lit = mean of the brightest third of the box, shade = mean of the darkest third (the picture measured the same way beside it)
import sys, os, numpy as np
from PIL import Image
H = os.path.dirname(os.path.abspath(__file__))
BOX = {"shop plaster": (190, 300, 460, 345), "shop roof band": (200, 215, 480, 270), "tower body": (790, 100, 900, 250), "hut": (890, 330, 950, 410),
       "harvester": (1010, 380, 1270, 500), "cliff near left": (130, 40, 260, 160), "cliff behind shop": (480, 200, 560, 330), "cliff right wall": (1100, 180, 1288, 300),
       "shop lower wall": (120, 410, 250, 560), "sign": (290, 30, 470, 220), "pole near": (40, 200, 110, 500)}
def ls(a, b):
    p = a[b[1]:b[3], b[0]:b[2]].reshape(-1, 3).astype(float); l = p @ [0.3, 0.59, 0.11]; o = np.argsort(l); k = max(1, len(o) // 3)
    return p[o[-k:]].mean(0), p[o[:k]].mean(0)
ref = np.asarray(Image.open(os.path.join(H, "..", "reference_1288.png")).convert("RGB")); our = np.asarray(Image.open(sys.argv[1]).convert("RGB"))
lin = lambda c: np.where(c / 255 > 0.04045, ((c / 255 + 0.055) / 1.055) ** 2.4, c / 255 / 12.92)
print("%-18s %-16s %-16s %-16s %-16s %s" % ("region", "picture lit", "ours lit", "picture shade", "ours shade", "gain lit (linear)"))
for n, b in BOX.items():
    (pl, ps), (ol, os_) = ls(ref, b), ls(our, b)
    f = lambda c: "(%3d, %3d, %3d)" % tuple(c)
    print("%-18s %-16s %-16s %-16s %-16s %s" % (n, f(pl), f(ol), f(ps), f(os_), ", ".join("%.2f" % min(3, v) for v in lin(pl) / np.maximum(lin(ol), 1e-4))))
