# Camera-matching helpers for the frontier layout: GLB loading, projection, silhouette overlays.
import json, struct, math, os, functools
import numpy as np
from PIL import Image, ImageDraw
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))   # examples/frontier
HERE = os.path.dirname(os.path.abspath(__file__))
REF = os.path.join(ROOT, 'out', 'town', 'reference.png')
W, H = 1288, 725
MODEL_DIRS = ['town/models', 'out/town/cand/models', 'compound/models', 'harvest/models', 'outpost/models', 'models']
def model_rel(name):
    """the model's path relative to the project folder: harvest/models first, then outpost/models, then models."""
    for d in MODEL_DIRS:
        if os.path.exists(os.path.join(ROOT, d, name + '.glb')): return d + '/' + name + '.glb'
    raise FileNotFoundError(name)
def model_path(name): return os.path.join(ROOT, model_rel(name))

@functools.lru_cache(None)
def load(name):
    """-> (verts Nx3 float, tris Mx3 int) of models/<name>.glb, all primitives merged."""
    with open(model_path(name), 'rb') as f: data = f.read()
    jl = struct.unpack_from('<I', data, 12)[0]
    js = json.loads(data[20:20 + jl]); bin0 = 20 + jl + 8
    def acc(i):
        a = js['accessors'][i]; bv = js['bufferViews'][a['bufferView']]
        off = bin0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        dt = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}[a['componentType']]
        stride = bv.get('byteStride', 0); isz = np.dtype(dt).itemsize * n
        if stride and stride != isz:
            raw = np.frombuffer(data, 'u1', stride * (a['count'] - 1) + isz, off)
            idx = (np.arange(a['count'])[:, None] * stride + np.arange(isz)[None, :])
            return np.frombuffer(raw[idx].tobytes(), dt).reshape(a['count'], n)
        return np.frombuffer(data, dt, a['count'] * n, off).reshape(a['count'], n)
    V = []; T = []; base = 0
    for m in js['meshes']:
        for p in m['primitives']:
            v = acc(p['attributes']['POSITION']).astype(float)
            t = acc(p['indices']).astype(int).reshape(-1, 3) if 'indices' in p else np.arange(len(v)).reshape(-1, 3)
            V.append(v); T.append(t + base); base += len(v)
    return np.concatenate(V), np.concatenate(T)

def qmul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return (aw*bx + ax*bw + ay*bz - az*by, aw*by - ax*bz + ay*bw + az*bx, aw*bz + ax*by - ay*bx + az*bw, aw*bw - ax*bx - ay*by - az*bz)
def qaxis(axis, deg):
    s = math.sin(math.radians(deg) / 2); return (axis[0]*s, axis[1]*s, axis[2]*s, math.cos(math.radians(deg) / 2))
def qrot(q, v):
    v = np.asarray(v, float); u = np.array(q[:3]); w = q[3]
    return v + 2 * np.cross(u, np.cross(u, v) + w * v)
def quat(yaw=0, pitch=0, roll=0):
    """yaw about +Y, then pitch about local X, then roll about local Z (degrees)."""
    return qmul(qmul(qaxis((0, 1, 0), yaw), qaxis((1, 0, 0), pitch)), qaxis((0, 0, 1), roll))

class Cam:
    """pinhole with an optional lens shift (sx, sy in half-frames, +x right, +y up), as the scene's "camera": {"shift": [sx, sy]}."""
    def __init__(s, pos=(0, 1.1, 0), pitch=10.0, fov=40.0, yaw=0.0, w=W, h=H, shift=(0.0, 0.0)):
        s.pos = np.array(pos, float); s.pitch = pitch; s.fov = fov; s.yaw = yaw; s.w = w; s.h = h; s.shift = tuple(shift)
        s.f = (h / 2) / math.tan(math.radians(fov / 2))
        s.cx = w / 2 + shift[0] * w / 2; s.cy = h / 2 - shift[1] * h / 2            # where the optical axis lands
        p = math.radians(pitch); y = math.radians(yaw)
        s.fwd = np.array([math.sin(y) * math.cos(p), math.sin(p), -math.cos(y) * math.cos(p)])
        s.right = np.array([math.cos(y), 0, math.sin(y)])
        s.up = np.cross(s.right, s.fwd)
    def target(s, d=10.0): return (s.pos + s.fwd * d).tolist()
    def project(s, P):
        P = np.atleast_2d(np.asarray(P, float)) - s.pos
        z = P @ s.fwd; z = np.where(np.abs(z) < 1e-6, 1e-6, z)
        return np.stack([s.cx + s.f * (P @ s.right) / z, s.cy - s.f * (P @ s.up) / z], 1), z
    def ray(s, x, y):
        d = s.fwd * s.f + s.right * (x - s.cx) + s.up * (s.cy - y); return d / np.linalg.norm(d)
    def ground(s, x, y, gy=0.0):
        d = s.ray(x, y)
        if d[1] >= -1e-9: return None
        return s.pos + d * ((gy - s.pos[1]) / d[1])
    def horizon(s): return s.cy + s.f * math.tan(math.radians(s.pitch))

def world_verts(model, pos=(0, 0, 0), q=(0, 0, 0, 1), scale=1.0):
    v, t = load(model)
    sc = np.array([scale] * 3 if np.isscalar(scale) else scale, float)
    v = v * sc
    u = np.array(q[:3]); w = q[3]
    v = v + 2 * np.cross(u, np.cross(u, v) + w * v)
    return v + np.array(pos, float), t

def mask(cam, model, pos=(0, 0, 0), q=(0, 0, 0, 1), scale=1.0, img=None, fill=255):
    """rasterise a model's silhouette into an 'L' image (painter's fill of every triangle)."""
    v, t = world_verts(model, pos, q, scale)
    p, z = cam.project(v)
    if img is None: img = Image.new('L', (cam.w, cam.h), 0)
    d = ImageDraw.Draw(img)
    ok = (z[t] > 0.05).all(1)
    for tri in p[t[ok]]:
        d.polygon([tuple(tri[0]), tuple(tri[1]), tuple(tri[2])], fill=fill)
    return img

def outline(m):
    a = np.asarray(m) > 0
    e = np.zeros_like(a)
    e[1:-1, 1:-1] = a[1:-1, 1:-1] & ~(a[:-2, 1:-1] & a[2:, 1:-1] & a[1:-1, :-2] & a[1:-1, 2:])
    return e

def bbox(cam, model, pos=(0, 0, 0), q=(0, 0, 0, 1), scale=1.0):
    v, t = world_verts(model, pos, q, scale); p, z = cam.project(v)
    return p[:, 0].min(), p[:, 1].min(), p[:, 0].max(), p[:, 1].max()

def find(prefix):
    """the model whose name starts with prefix (the assets teammate's colourway suffix may change): shortest match."""
    import glob
    c = []
    for d in MODEL_DIRS: c += [os.path.basename(p)[:-4] for p in glob.glob(os.path.join(ROOT, d, prefix + '*.glb'))]
    if not c: raise FileNotFoundError(prefix)
    return sorted(c, key=len)[0]
