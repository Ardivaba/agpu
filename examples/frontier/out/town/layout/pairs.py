# usage: pairs.py tag [render]   writes pairs/<object>_<tag>.jpg: reference | ours crops of every object, and pairs_<tag>_N.jpg contact sheets
import sys
from lib import *
tag = sys.argv[1]; r = sys.argv[2] if len(sys.argv) > 2 else 'cur.png'
ref = Image.open(REF).convert('RGB').resize((W, H), Image.LANCZOS); out = Image.open(r).convert('RGB').resize((W, H), Image.LANCZOS)
BOXES = {'shop': (120, 180, 600, 600), 'sign': (250, 0, 500, 270), 'stall': (320, 330, 630, 600), 'near_pole': (0, 0, 180, 725), 'crates_near': (110, 540, 520, 725), 'bike': (560, 520, 800, 670),
         'gate_hover': (540, 300, 790, 510), 'tower': (700, 0, 960, 420), 'hut_crates': (830, 290, 1060, 500), 'crane_light': (930, 140, 1288, 400), 'vehicle': (970, 340, 1288, 560),
         'rocks_right': (1040, 500, 1288, 725), 'far_middle': (460, 30, 780, 340), 'left_top': (0, 0, 320, 260), 'right_top': (900, 0, 1288, 330)}
os.makedirs('pairs', exist_ok=True); tiles = []
for name, b in BOXES.items():
    z = 2; w, h = (b[2] - b[0]) * z, (b[3] - b[1]) * z; o = Image.new('RGB', (w * 2 + 4, h))
    o.paste(ref.crop(b).resize((w, h), Image.LANCZOS), (0, 0)); o.paste(out.crop(b).resize((w, h), Image.LANCZOS), (w + 4, 0)); ImageDraw.Draw(o).text((4, 4), name, fill=(255, 255, 0))
    o.save('pairs/%s_%s.jpg' % (name, tag), quality=85)
