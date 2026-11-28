# Writes the layout-owned rows at the top of ../../image.glsl: the mist and smoke tables (anchored to the rigs' and the
# drone's entity ids) and SKY_PITCH_DEG. Run by render.sh after gen.py, so the pass follows the layout.
import re
from lib import *
import layout
L = layout
def eid(o): return L.OBJS.index(o) + 2
def v3(p): return 'vec3(%.2f, %.2f, %.2f)' % tuple(p)
p = os.path.join(ROOT, 'image.glsl'); s = open(p).read()
def sub(pat, rep):
    global s
    s2, n = re.subn(pat, lambda m: rep, s, count=1, flags=re.M); assert n == 1, pat; s = s2
A1 = (0, 1.9, 1.75); B1 = (0, 1.9, 12.4); B2 = (0, 1.3, 8.0)
sub(r'^const vec3 MIST_A\[MIST_COUNT\].*$', 'const vec3 MIST_A[MIST_COUNT]       = vec3[](%s, %s, %s);' % (v3(A1), v3(A1), v3(A1)))
sub(r'^const vec3 MIST_B\[MIST_COUNT\].*$', 'const vec3 MIST_B[MIST_COUNT]       = vec3[](%s, %s, %s);' % (v3(B1), v3(B1), v3(B2)))
sub(r'^const float MIST_NOZZLES\[MIST_COUNT\].*$', 'const float MIST_NOZZLES[MIST_COUNT] = float[](6.0, 6.0, 6.0);')
sub(r'^const uint MIST_ENTITY\[MIST_COUNT\].*$', 'const uint MIST_ENTITY[MIST_COUNT]  = uint[](%du, %du, %du);   // near rig, middle rig, far rig (Irrigator_01 / _02 entities)' % (eid(L.RIG), eid(L.RIG2), eid(L.RIG3)))
sub(r'^const vec3 SMOKE_FROM\[SMOKE_COUNT\].*$', 'const vec3 SMOKE_FROM[SMOKE_COUNT] = vec3[](%s, %s, %s);' % tuple(v3(q) for q in L.SMOKE_FROM))
sub(r'^const vec3 SMOKE_TO\[SMOKE_COUNT\].*$', 'const vec3 SMOKE_TO[SMOKE_COUNT]   = vec3[](%s, %s, %s);' % tuple(v3(q) for q in L.SMOKE_TO))
sub(r'^const uint SMOKE_ENTITY   = \d+u;', 'const uint SMOKE_ENTITY   = %du;' % eid(L.DRONE))
sub(r'^const float SKY_PITCH_DEG = [-0-9.]+;', 'const float SKY_PITCH_DEG = %.3f;' % (L.CAM.pitch - 1.04))
# the knobs the layout retuned against the real geometry (LOOK.md left them 'by eye, to be refitted')
import params as P
for name, val in P.KNOBS.items():
    sub(r'^const (float|vec3)\s+%s\s*= [^;]+;' % name, 'const %s %s = %s;' % ('vec3 ' if val.startswith('vec3') else 'float', name.ljust(13), val))
open(p, 'w').write(s); print('image.glsl: mist on entities %d %d %d, smoke on %d, sky pitch %.3f' % (eid(L.RIG), eid(L.RIG2), eid(L.RIG3), eid(L.DRONE), L.CAM.pitch - 1.04))
