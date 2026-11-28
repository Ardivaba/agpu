# The near ground (harvest/ground/layout_terrain.obj, written by terrain_gen.py): height(x, z) and hit(origin, direction)
# query the same triangles the scene draws; outside it the ground is the base plane y = 0.
import numpy as np, os
G = np.load(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'terrain_grid.npy'))     # n x n x 3
n = G.shape[0]; T = []
ii, jj = np.meshgrid(np.arange(n - 1), np.arange(n - 1), indexing='ij')
a = G[ii, jj]; b = G[ii, jj + 1]; c = G[ii + 1, jj + 1]; d = G[ii + 1, jj]; odd = ((ii + jj) % 2 == 1)[..., None, None]
t1 = np.where(odd, np.stack([a, d, c], -2), np.stack([a, d, b], -2)); t2 = np.where(odd, np.stack([a, c, b], -2), np.stack([b, d, c], -2))
TRI = np.concatenate([t1.reshape(-1, 3, 3), t2.reshape(-1, 3, 3)])
A = TRI[:, 0]; E1 = TRI[:, 1] - A; E2 = TRI[:, 2] - A
def hit(o, dr):
    o = np.asarray(o, float); dr = np.asarray(dr, float)
    pv = np.cross(dr, E2); det = (E1 * pv).sum(1); ok = np.abs(det) > 1e-12
    inv = np.where(ok, 1.0 / np.where(ok, det, 1), 0); tv = o - A
    u = (tv * pv).sum(1) * inv; qv = np.cross(tv, E1); v = (qv @ dr) * inv; t = (E2 * qv).sum(1) * inv
    m = ok & (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6) & (t > 1e-4)
    if m.any(): return o + dr * t[m].min()
    if dr[1] >= -1e-9: return None
    return o + dr * (-o[1] / dr[1])
def height(x, z):
    p = hit(np.array([x, 1e3, z]), np.array([0.0, -1.0, 0.0])); return 0.0 if p is None else float(p[1])
