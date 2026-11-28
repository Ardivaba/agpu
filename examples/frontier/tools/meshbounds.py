# Geometry of a scene file's meshes, read the way the engine reads it (src/scene/scene_mesh.c): the primitives, OBJ
# files, and glTF binaries with every mesh node's triangles merged under its node transform. Used by colliders.py for
# bounds and triangle counts; nothing here renders.
import json, os, struct
import numpy as np

def _quat_matrix(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])

def quat_matrix(q):
    return _quat_matrix([float(c) for c in q])

_COMP = {5120: 'b', 5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I', 5126: 'f'}
_WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

def _accessor(g, blob, index):
    a = g['accessors'][index]; view = g['bufferViews'][a['bufferView']]
    kind = np.dtype('<' + _COMP[a['componentType']]); width = _WIDTH[a['type']]
    start = view.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = view.get('byteStride', 0) or kind.itemsize * width
    if stride == kind.itemsize * width:
        return np.frombuffer(blob, kind, a['count'] * width, start).reshape(a['count'], width)
    rows = np.frombuffer(blob, np.uint8, (a['count'] - 1) * stride + kind.itemsize * width, start)
    rows = np.lib.stride_tricks.as_strided(rows, (a['count'], kind.itemsize * width), (stride, 1))
    return np.ascontiguousarray(rows).view(kind).reshape(a['count'], width)

def load_glb(path):
    """(vertices Nx3, triangles Mx3) of a .glb, node transforms applied."""
    data = open(path, 'rb').read()
    magic, _, _ = struct.unpack_from('<III', data, 0)
    if magic != 0x46546C67: raise ValueError(path + ': not a .glb')
    at = 12; g = None; blob = b''
    while at < len(data):
        size, kind = struct.unpack_from('<II', data, at); body = data[at + 8:at + 8 + size]; at += 8 + size
        if kind == 0x4E4F534A: g = json.loads(body)
        elif kind == 0x004E4942: blob = body
    verts = []; tris = []; base = 0
    def local(node):
        if 'matrix' in node: return np.array(node['matrix'], float).reshape(4, 4).T
        m = np.eye(4)
        m[:3, :3] = _quat_matrix(node.get('rotation', [0, 0, 0, 1])) * np.array(node.get('scale', [1, 1, 1]), float)
        m[:3, 3] = node.get('translation', [0, 0, 0])
        return m
    def walk(index, parent):
        nonlocal base
        node = g['nodes'][index]; world = parent @ local(node)
        if 'mesh' in node:
            for prim in g['meshes'][node['mesh']]['primitives']:
                if prim.get('mode', 4) != 4 or 'POSITION' not in prim['attributes']: continue
                p = _accessor(g, blob, prim['attributes']['POSITION']).astype(float)
                p = p @ world[:3, :3].T + world[:3, 3]
                idx = _accessor(g, blob, prim['indices']).astype(np.int64).reshape(-1, 3) if 'indices' in prim else np.arange(len(p)).reshape(-1, 3)
                verts.append(p); tris.append(idx + base); base += len(p)
        for child in node.get('children', []): walk(child, world)
    scene = g['scenes'][g.get('scene', 0)] if g.get('scenes') else {'nodes': list(range(len(g['nodes'])))}
    for root in scene['nodes']: walk(root, np.eye(4))
    if not verts: return np.zeros((0, 3)), np.zeros((0, 3), np.int64)
    return np.concatenate(verts), np.concatenate(tris)

def load_obj(path):
    verts = []; tris = []
    for line in open(path):
        part = line.split()
        if not part: continue
        if part[0] == 'v': verts.append([float(c) for c in part[1:4]])
        elif part[0] == 'f':
            face = [int(c.split('/')[0]) for c in part[1:]]
            face = [i - 1 if i > 0 else len(verts) + i for i in face]
            for k in range(1, len(face) - 1): tris.append([face[0], face[k], face[k + 1]])
    return np.array(verts, float).reshape(-1, 3), np.array(tris, np.int64).reshape(-1, 3)

def _box(size):
    h = np.array(size, float) / 2
    v = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], float) * h
    t = np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]])
    return v, t

def load_mesh(mesh, base):
    """(vertices, triangles) of one entry of a scene file's "meshes"."""
    if 'gltf' in mesh: return load_glb(os.path.join(base, mesh['gltf']))
    if 'obj' in mesh: return load_obj(os.path.join(base, mesh['obj']))
    kind = mesh.get('primitive', 'box')
    if kind == 'plane':
        s = mesh.get('size', [1, 1]); x, z = float(s[0]) / 2, float(s[-1]) / 2
        return np.array([[-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z]], float), np.array([[0, 2, 1], [0, 3, 2]])
    if kind == 'box': return _box(mesh.get('size', [1, 1, 1]))
    r = float(mesh.get('radius', 0.5)); h = float(mesh.get('height', 2 * r if kind == 'sphere' else 1))
    if kind == 'sphere': h = 2 * r
    v, t = _box([2 * r, h, 2 * r])
    return v, t
