# usage: grid.py name x0 y0 x1 y1 [zoom] [image]  -> g_<name>.png: a crop of the reference (or another image) with a labelled
# grid in 1288x724 pixel coordinates, for reading positions off it
import sys
from lib import *
from PIL import ImageFont
name = sys.argv[1]; x0, y0, x1, y1 = [int(v) for v in sys.argv[2:6]]; z = int(sys.argv[6]) if len(sys.argv) > 6 else 3
src = sys.argv[7] if len(sys.argv) > 7 else os.path.join(ROOT, 'out', 'reference.png')
im = Image.open(src).convert('RGB')
k = im.width / W
c = im.crop((int(x0 * k), int(y0 * k), int(x1 * k), int(y1 * k))).resize(((x1 - x0) * z, (y1 - y0) * z), Image.LANCZOS)
d = ImageDraw.Draw(c, 'RGBA')
step = 10
for x in range((x0 // step + 1) * step, x1, step):
    major = x % 50 == 0
    d.line([((x - x0) * z, 0), ((x - x0) * z, c.height)], fill=(255, 255, 255, 110 if major else 38))
    if major: d.text(((x - x0) * z + 2, 2), str(x), fill=(255, 255, 0, 255)); d.text(((x - x0) * z + 2, c.height - 12), str(x), fill=(255, 255, 0, 255))
for y in range((y0 // step + 1) * step, y1, step):
    major = y % 50 == 0
    d.line([(0, (y - y0) * z), (c.width, (y - y0) * z)], fill=(255, 255, 255, 110 if major else 38))
    if major: d.text((2, (y - y0) * z + 2), str(y), fill=(255, 255, 0, 255)); d.text((c.width - 24, (y - y0) * z + 2), str(y), fill=(255, 255, 0, 255))
c.save('g_%s.png' % name)
