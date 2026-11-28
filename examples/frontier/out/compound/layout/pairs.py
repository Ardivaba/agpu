# usage: pairs.py before|after [render]   writes pairs/<object>_<tag>.png: reference | ours crops of every object at 3x
import sys
from lib import *
tag = sys.argv[1]; r = sys.argv[2] if len(sys.argv) > 2 else 'cur.png'
ref = Image.open(REF).convert('RGB').resize((W, H), Image.LANCZOS); out = Image.open(r).convert('RGB').resize((W, H), Image.LANCZOS)
BOXES = {'hut_left': (0, 345, 190, 560), 'hut_right': (1050, 270, 1265, 460), 'crates_back_right': (815, 262, 1015, 380), 'crates_front_left': (250, 388, 470, 532), 'crates_front_right': (770, 425, 1015, 575),
         'rover': (140, 255, 350, 400), 'pad': (450, 270, 800, 465), 'tower': (190, 0, 400, 300), 'dome': (580, 50, 860, 285), 'light_back_left': (395, 195, 470, 275), 'light_back_right': (1010, 195, 1085, 280),
         'light_front_left': (125, 495, 225, 605), 'light_front_right': (1115, 485, 1215, 600), 'wall_front_left': (0, 540, 650, 725), 'wall_front_right': (640, 540, 1288, 725), 'wall_back': (330, 80, 1140, 290),
         'wall_left': (0, 150, 260, 480), 'wall_right': (1060, 150, 1288, 620), 'rocks_upper_left': (0, 0, 260, 320), 'rocks_upper_right': (1090, 0, 1288, 300), 'cables': (430, 80, 1140, 190)}
os.makedirs('pairs', exist_ok=True)
for name, b in BOXES.items():
    z = 3 if b[2] - b[0] <= 320 else (2 if b[2] - b[0] <= 480 else 1); w, h = (b[2] - b[0]) * z, (b[3] - b[1]) * z
    vert = w > 900; o = Image.new('RGB', (w, h * 2 + 4) if vert else (w * 2 + 4, h))
    o.paste(ref.crop(b).resize((w, h), Image.LANCZOS), (0, 0)); o.paste(out.crop(b).resize((w, h), Image.LANCZOS), (0, h + 4) if vert else (w + 4, 0)); o.save('pairs/%s_%s.png' % (name, tag))
