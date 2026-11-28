import json, struct, sys
import numpy as np
def load(path):
    d = open(path, 'rb').read()
    magic, ver, total = struct.unpack('<III', d[:12])
    off = 12; js = None; bin_ = None
    while off < total:
        ln, typ = struct.unpack('<II', d[off:off+8]); chunk = d[off+8:off+8+ln]; off += 8 + ln
        if typ == 0x4E4F534A: js = json.loads(chunk)
        elif typ == 0x004E4942: bin_ = chunk
    return js, bin_
def accessor(js, bin_, i):
    a = js['accessors'][i]; bv = js['bufferViews'][a['bufferView']]
    n = {'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}[a['type']]
    dt = {5120:'i1',5121:'u1',5122:'<i2',5123:'<u2',5125:'<u4',5126:'<f4'}[a['componentType']]
    o = bv.get('byteOffset',0) + a.get('byteOffset',0); st = bv.get('byteStride', 0)
    isz = np.dtype(dt).itemsize * n
    if st and st != isz:
        arr = np.array([np.frombuffer(bin_, dt, n, o + k*st) for k in range(a['count'])])
    else:
        arr = np.frombuffer(bin_, dt, a['count']*n, o).reshape(a['count'], n)
    if a.get('normalized'):
        arr = arr / {'u1':255.0,'<u2':65535.0}[dt]
    return arr
def skeleton(path, skin=0):
    js, bin_ = load(path)
    sk = js['skins'][skin]; joints = sk['joints']; nodes = js['nodes']
    par = {}
    for i, n in enumerate(nodes):
        for c in n.get('children', []): par[c] = i
    idx = {n: k for k, n in enumerate(joints)}
    ib = accessor(js, bin_, sk['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1).astype(np.float64)  # row-major matrices
    names = [nodes[j].get('name', '') for j in joints]
    parent = []
    for j in joints:
        p = par.get(j)
        while p is not None and p not in idx: p = par.get(p)
        parent.append(idx[p] if p is not None else -1)
    bind = np.linalg.inv(ib)
    return js, bin_, names, parent, bind
if __name__ == '__main__':
    js, bin_, names, parent, bind = skeleton(sys.argv[1])
    def depth(j):
        d = 0
        while parent[j] >= 0: j = parent[j]; d += 1
        return d
    for j, n in enumerate(names):
        p = bind[j][:3, 3]
        print(f"{j:3d} {'  '*depth(j)}{n:30s} par {parent[j]:3d} pos {p[0]:7.3f} {p[1]:7.3f} {p[2]:7.3f}")
    print('meshes', [(m.get('name'), len(m['primitives'])) for m in js['meshes']][:8], 'anims', len(js.get('animations', [])))
