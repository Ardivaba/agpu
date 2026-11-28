# usage: pair.py name x0 y0 x1 y1 [zoom] [render]  -> p_<name>.png: reference crop above the render crop, both with the pixel grid
import sys, subprocess
from PIL import Image
name = sys.argv[1]; box = sys.argv[2:6]; z = sys.argv[6] if len(sys.argv) > 6 else '3'; r = sys.argv[7] if len(sys.argv) > 7 else 'cur.png'
subprocess.run([sys.executable, 'grid.py', '_a', *box, z], check=True); subprocess.run([sys.executable, 'grid.py', '_b', *box, z, r], check=True)
a = Image.open('g__a.png'); b = Image.open('g__b.png')
im = Image.new('RGB', (a.width, a.height * 2 + 6), 'black'); im.paste(a, (0, 0)); im.paste(b, (0, a.height + 6)); im.save('p_%s.png' % name)
