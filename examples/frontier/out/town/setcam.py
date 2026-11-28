# Writes the reference camera (refcam.py: the layout's params.py when present) and the road's centre line into the
# working pass skytest/image.glsl: REF_FOV_DEG, REF_PITCH_DEG, REF_YAW_DEG, REF_SHIFT, HORIZON_ROW, ROAD.
import re, subprocess, sys, os
import refcam as C
D = os.path.dirname(os.path.abspath(__file__)) + '/'
p = D + 'skytest/image.glsl'; s = open(p).read()
def setk(name, val):
    global s
    s, n = re.subn(r'(const \w+\s+' + name + r'\s*=\s*)[^;]+;', lambda m: m.group(1) + val + ';', s, count=1); assert n, name
setk('REF_FOV_DEG', '%.3f' % C.FOV); setk('REF_PITCH_DEG', '%.3f' % C.PITCH); setk('REF_YAW_DEG', '%.3f' % C.YAW)
setk('REF_SHIFT', 'vec2(%.4f, %.4f)' % C.SHIFT); setk('HORIZON_ROW', '%.1f' % C.HORIZON_ROW)
road = subprocess.run([sys.executable, D + 'tracks.py'], capture_output=True, text=True, cwd=D).stdout.strip().split('\n')
s = re.sub(r'const int ROAD_N = \d+;\nconst vec2 ROAD\[ROAD_N\] = [^;]+;', road[0] + '\n' + road[1], s)
open(p, 'w').write(s)
print('camera fov %.2f pitch %.2f shift %s pos %s horizon %.1f' % (C.FOV, C.PITCH, C.SHIFT, C.POS, C.HORIZON_ROW))
