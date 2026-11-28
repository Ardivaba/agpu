# usage: cmp.py [render.png] [x0 y0 x1 y1 [zoom]]
#  no box: writes side_by_side.png (ref over render), blend.png (50 %), diff.png
#  box: writes crop.png = ref | render | blend of that box, zoomed
import sys
from lib import *
r = sys.argv[1] if len(sys.argv) > 1 else 'cur.png'
ref = Image.open(os.path.join(ROOT, 'out', 'reference_1288.png')).convert('RGB').resize((W, H))
out = Image.open(r).convert('RGB').resize((W, H), Image.LANCZOS)
blend = Image.blend(ref, out, 0.5)
if len(sys.argv) >= 6:
    box = tuple(int(v) for v in sys.argv[2:6]); z = int(sys.argv[6]) if len(sys.argv) > 6 else 2
    parts = [im.crop(box) for im in (ref, out, blend)]
    parts = [p.resize((p.width * z, p.height * z), Image.LANCZOS) for p in parts]
    im = Image.new('RGB', (sum(p.width for p in parts) + 8, parts[0].height), 'black'); x = 0
    for p in parts: im.paste(p, (x, 0)); x += p.width + 4
    im.save('crop.png')
else:
    im = Image.new('RGB', (W, H * 2 + 4), 'black'); im.paste(ref, (0, 0)); im.paste(out, (0, H + 4)); im.save('side_by_side.png')
    blend.save('blend.png')
    d = np.abs(np.asarray(ref).astype(int) - np.asarray(out).astype(int)).astype('uint8'); Image.fromarray(d).save('diff.png')
    print('mean abs diff %.2f' % d.mean())
