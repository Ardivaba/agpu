# usage: tile.py out.png a.png b.png ...   pastes images side by side (wrapping at ~2000 px)
import sys
from PIL import Image
ims = [Image.open(f).convert('RGB') for f in sys.argv[2:]]
rows = [[]]; w = 0
for i in ims:
    if w + i.width > 2000 and rows[-1]: rows.append([]); w = 0
    rows[-1].append(i); w += i.width
Wd = max(sum(i.width for i in r) for r in rows); Ht = sum(max(i.height for i in r) for r in rows)
o = Image.new('RGB', (Wd, Ht)); y = 0
for r in rows:
    x = 0
    for i in r: o.paste(i, (x, y)); x += i.width
    y += max(i.height for i in r)
o.save(sys.argv[1]); print(o.size)
