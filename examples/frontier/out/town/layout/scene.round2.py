# the town's objects (exec'd by layout.py): honest geometry on flat ground under the level, shifted camera
RNG = random.Random(5)
def zrow(row): return CAM.f * P.EYE / (row - P.HORIZON_ROW)            # how far out a ground row is
def kpx(row): return (row - P.HORIZON_ROW) / P.EYE                     # pixels per meter there, across and up alike
def gp(x, row, y=0.0): g = G(x, row); return [float(g[0]), float(y), float(g[2])]
def put(model, x, row, yaw=0.0, s=1.0, lift=0.0, **kw): return add(model, gp(x, row, lift), yaw, s, **kw)
def row_height(x, z, row): return P.EYE - (row - P.HORIZON_ROW) * (-z) / CAM.f     # the height seen at that row above the ground point (x, z)
def at(px, row, foot_row):
    """the 3D point seen at pixel (px, row) standing above the ground row foot_row"""
    z = zrow(foot_row); return [(px - CAM.cx) * z / CAM.f, P.EYE - (row - P.HORIZON_ROW) * z / CAM.f, -z]
def fitted(key, model, **kw):
    f = list(P.FIT[key]) + [1.0, 1.0, 0.0][len(P.FIT[key]) - 4:]; x, r, yaw, sc, hr, zr, lift = f[:7]
    return put(model, x, r, yaw, [sc, sc * hr, sc * zr], lift, group=kw.pop('group', key), **kw)
def child(par, model, off, yaw=0.0, s=1.0, **kw):
    """a part placed in its parent's own frame (offset in the parent's model metres, before the parent's scale)"""
    ps = np.array([par['scale']] * 3 if np.isscalar(par['scale']) else par['scale'], float)
    pos = np.array(par['pos']) + qrot(quat(par['yaw']), np.array(off, float) * ps); k = float(ps[0])
    sc = [c * k for c in s] if not np.isscalar(s) else s * k
    return add(model, pos, par['yaw'] + yaw, sc, group=kw.pop('group', par['group']), **kw)

PLAIN_ENV = {"sky_top": [0.75, 0.3, 0.2], "sky_horizon": [0.75, 0.3, 0.2], "sky_ground": [0.75, 0.3, 0.2], "sun": {"direction": [-0.74, -0.66, -0.10], "color": [1, 0.95, 0.9], "intensity": 3, "shadows": False}, "ambient": [0.5, 0.45, 0.4]}
ENVIRONMENT = {
    "sky_top": [0.14, 0.62, 0.68], "sky_horizon": [0.62, 0.86, 0.78], "sky_ground": [0.60, 0.20, 0.10],
    "sun": {"direction": [-0.74, -0.66, -0.10], "color": [1.0, 0.86, 0.68], "intensity": 4.4, "size": 0.6, "shadows": True},
    "ambient": [0.50, 0.36, 0.36], "fog": {"color": [0.88, 0.60, 0.52], "density": 0.0},
    "shadows": {"distance": 90, "bias": 0.05, "normalBias": 0.04, "softness": 0.8, "strength": 1.0},
    "exposure": 1.0, "bloom": {"enabled": True, "intensity": 0.14, "threshold": 1.0, "knee": 0.5}}
MATERIALS = [{"name": "dirt", "color": [0.46, 0.10, 0.045, 1], "roughness": 0.95}, {"name": "canister", "color": [0.62, 0.27, 0.01, 1], "roughness": 0.7}, {"name": "doorglow", "color": [0.03, 0.16, 0.04, 1], "emissive": P.DOOR_EMISSIVE, "emissiveIntensity": 0.12}, {"name": "doorlamp", "color": [0.6, 1.0, 0.4, 1], "emissive": P.DOOR_EMISSIVE, "emissiveIntensity": 1.0}]
MESHES = [{"name": "ground", "primitive": "plane", "size": [6000, 6000]}, {"name": "canister", "primitive": "cylinder", "radius": 0.5, "height": 1.0}]
OBJS.append(dict(mesh='ground', material='dirt', pos=[0, 0, 0], q=(0, 0, 0, 1), scale=1.0, name='Ground', castShadows=False, group='ground'))

def on_plane(px, row, y):
    """the 3D point seen at pixel (px, row) at height y (rows above the horizon need y > the eye, below it y < the eye)"""
    z = (P.EYE - y) * CAM.f / (row - P.HORIZON_ROW); return [(px - CAM.cx) * z / CAM.f, y, -z]
def two(group, name, models, a, pa, b, pb, y=0.0, hr=1.0, zr=1.0, lift=0.0, **kw):
    """place by two landmarks: local ground points a, b (model metres x, z) seen at pixels pa, pb, both at height y"""
    A = np.array(on_plane(pa[0], pa[1], y)); B = np.array(on_plane(pb[0], pb[1], y)); d = B - A; l = np.array([b[0] - a[0], 0, (b[1] - a[1]) * zr])
    s = float(np.linalg.norm(d) / np.linalg.norm(l)); yaw = math.degrees(math.atan2(d[0], d[2]) - math.atan2(l[0], l[2]))
    o = A - qrot(quat(yaw), np.array([a[0], 0, a[1] * zr]) * s); o[1] = lift; out = None
    for m in models.split('+'): out = add(m, o, yaw, [s, s * hr, s * zr], group=group, name=name, **kw)
    return out
def hang(x, row, foot): g = gp(x, foot); return np.array([g[0], row_height(g[0], g[2], row), g[2]])
def face_cam(pos): return math.degrees(math.atan2(CAM.pos[0] - pos[0], CAM.pos[2] - pos[2]))

# ---------------------------------------------------------------- the shop and what hangs on it
SHOP = fitted('shop', 'SM_Bld_House_01_Alt03A', name='Shop')
for (nm, m, px, y, yw, sc) in P.SHOP_PARTS: add(m, on_plane(px[0], px[1], y), yw, sc, group='shopsign', name=nm)
PARTS = {t[1]: two(*t) for t in P.TWO}
for (x, r) in P.STOOLS: put('SM_Prop_Chair_Stool_01', x, r, RNG.uniform(0, 360), P.STOOL_S, group='stall', name='Stool')
# ---------------------------------------------------------------- tower, hut, crane, vehicle, bikes, crates
TOWER = fitted('tower', 'SM_Bld_Cantina_01_Alt02B', name='Tower', castShadows=True)
HUT = fitted('hut', 'SM_Bld_Pod_01_Alt03B', name='Hut'); add('SM_Bld_Pod_01_Insert_01_Alt01B', HUT['pos'], HUT['yaw'], HUT['scale'], group='hut', name='Hut awning')
CRANE = fitted('crane', 'SM_Prop_Crane_01_Raised_Alt02B', name='Crane')
child(CRANE, 'SM_Prop_Crane_Claw_01_Short', (0, 6.7 - 3.05 * (P.CLAW_SCALE - 1), 8.34), 0, P.CLAW_SCALE, name='Crane claw')
fitted('vehicle', 'SM_Veh_Harvester_01', name='Harvester')
fitted('hover', 'SM_Veh_Bike_02_Alt04B', name='Hover bike')
fitted('crate_n', 'SM_Prop_Container_07_Alt01B', name='Crate', group='crates'); fitted('bin_n', 'SM_Prop_Container_04', name='Bin', group='crates')
fitted('crate_f', 'SM_Prop_Container_07_Alt01B', name='Crate', group='crates_f'); fitted('bin_f', 'SM_Prop_Container_04', name='Bin', group='crates_f')
f = P.FIT['light']; g = gp(f[0], f[1], f[6]); add('SM_Prop_Spot_Light_01', g, face_cam(g), [f[3], f[3] * f[4], f[3]], group='light', name='Floodlight')
child(TOWER, 'SM_Prop_Sign_02_Alt02B', P.TOWER_SIGN[0], P.TOWER_SIGN[1], P.TOWER_SIGN[2], name='Rusty Airlock sign', group='towersign')
# ---------------------------------------------------------------- the stall's canopy, roast and the awning
C = PARTS['Stall counter']; cs = C['scale'][0]; mid = np.array(C['pos']) + qrot(quat(C['yaw']), np.array([0.625, 0, 0.625]) * cs)
ub, ks, rs = P.CANOPY
add('SM_Bld_Bar_Center_01_Alt05B', [mid[0], ub - 2.19 * ks, mid[2]], C['yaw'], ks, group='stall', name='Stall canopy')
add('SM_Prop_Cantina_Slug_L_01_Roast', [mid[0], ub - 0.02, mid[2]], C['yaw'], rs, group='stall', name='Roast')
(pa, pb, ay0, azr, ahr) = P.AWNING
A = hang(*pa); B = hang(*pb); d = B - A; d[1] = 0; s = float(np.linalg.norm(d)) / 2.44; yaw = math.degrees(math.atan2(d[0], d[2])) - 90.0
o = (A + B) / 2 - qrot(quat(yaw, ay0), np.array([0, 2.84 * ahr, 3.37 * azr]) * s)
add('SM_Bld_Tent_02_Insert_02_Alt03C', o, yaw, [s, s * ahr, s * azr], pitch=ay0, group='awning', name='Awning')
# ---------------------------------------------------------------- poles, cables, banner
x, zd, st, hs, py = P.NEAR_POLE; add('SM_Prop_Power_Pole_01_Brown', [(x - CAM.cx) * zd / CAM.f, py, -zd], 0, [st, hs, st], group='poles', name='Near pole')
(r0, r1, bw) = P.POLE_BLOCK; y1 = P.EYE - (r0 - P.HORIZON_ROW) * zd / CAM.f; y0 = P.EYE - (r1 - P.HORIZON_ROW) * zd / CAM.f
add('SM_Bld_Wall_End_01_Plaster', [(x - CAM.cx) * zd / CAM.f, y0, -zd], 0, [bw / 0.78, (y1 - y0) / 1.8, bw / 0.78], group='poles', name='Near pole block', tint=[1.0, 0.8, 0.6, 1])
for (k, x, foot, top, st) in P.POLES:
    m = 'SM_Prop_Power_Pole_0%d_Brown' % k; v, _ = load(m); g = gp(x, foot); sc = row_height(g[0], g[2], top) / float(v[:, 1].max())
    add(m, g, RNG.choice([0, 90, 180]), [sc * st, sc, sc * st], group='poles', name='Pole')
def span(model, A, B, sy=1.0, sz=1.0, length=12.0, **kw):
    d = B - A; L = float(np.linalg.norm(d)); return add(model, (A + B) / 2, math.degrees(math.atan2(-d[2], d[0])), [L / length, sy, sz], roll=math.degrees(math.asin(d[1] / L)), **kw)
for (pa, pb, sag, k) in P.CABLES:
    v, _ = load('SM_Prop_Cable_%d' % k); span('SM_Prop_Cable_%d' % k, hang(*pa), hang(*pb), min(sag / -float(v[:, 1].min()), 0.6), P.CABLE_THICK, group='cables', name='Cable', castShadows=False)
(pa, pb, bh) = P.BANNER; A, B = hang(*pa), hang(*pb); d = B - A; L = float(np.linalg.norm(d)); s = L / 4.3
add('SM_Prop_Sign_07', (A + B) / 2 - np.array([0, 2.3 * s * bh, 0]), math.degrees(math.atan2(-d[2], d[0])), [s, s * bh, s], group='cables', name='Banner', castShadows=False)
# ---------------------------------------------------------------- the plaster gate and its wall
(pa, pb, top, dr, share) = P.ARCH; A = np.array(gp(*pa)); B = np.array(gp(*pb)); d = B - A; L = float(np.linalg.norm(d)); yaw = math.degrees(math.atan2(-d[2], d[0])); hgt = row_height(A[0], A[2], top)
# the pack's arch panel has a wider opening than the drawn gate: it takes `share` of the block, plain wall fills each side
thick = dr * L / 2.5 * 0.23; side = L * (1 - share) / 2
add('SM_Bld_Wall_Arch_01', A + d / L * side, yaw, [L * share / 2.5, hgt / 3.0, thick / 0.23], group='arch', name='Gate', tint=P.PLASTER)
for t0 in (0.0, L - side): add('SM_Bld_Wall_01', A + d / L * t0, yaw, [side / 2.5, hgt / 1.67, thick / 0.58], group='arch', name='Gate side', tint=P.PLASTER)
(pa, pb, top) = P.ARCH_WALL; A = np.array(gp(*pa)); B = np.array(gp(*pb)); d = B - A; L = float(np.linalg.norm(d)); hgt = row_height(B[0], B[2], top)
add('SM_Bld_Wall_01', A, math.degrees(math.atan2(-d[2], d[0])), [L / 2.5, hgt / 1.67, 1.0], group='arch', name='Gate wall', tint=P.PLASTER)
# ---------------------------------------------------------------- paving, canisters, cacti
for (x, r, yw, sc) in P.SLABS: add('SM_Bld_Plinth_01', gp(x, r, -0.38 * sc + 0.06), yw + 90, sc, group='slabs', name='Paving', castShadows=False)
YEL = [1.5, 1.0, 0.16, 1]
for (x0, x1, top, foot, n, seed) in P.CANS:
    R = random.Random(seed); k = kpx(foot); dia = (x1 - x0) / k / 3.4
    for i in range(n):
        fx = (i % 4 + 0.5 + R.uniform(-0.2, 0.2)) / 4 if n > 4 else (i + 0.5) / n; back = (i // 4) if n > 4 else 0
        g = gp(x0 + (x1 - x0) * fx, foot - back * dia * k * 0.28 - R.uniform(0, 3)); hgt = (foot - top) / k * R.uniform(0.45, 1.0) * (1.0 if back else 0.75)
        OBJS.append(dict(mesh='canister', material='canister', pos=[g[0], hgt / 2, g[2]], q=(0, 0, 0, 1), scale=[dia, hgt, dia], name='Canister', group='cans'))
for (x, r, sc) in P.CACTI: put('SM_Env_Tree_Fingers_01', x, r, 0, sc * 0.5, group='cans', name='Cactus')
# ---------------------------------------------------------------- cliffs, the shelf, rocks (this folder's red models, no tint; far scenery casts no shadow)
for (k, x, z, hgt, sw, yw) in P.CLIFFS:
    add('SM_Env_Cliff_0%d' % k, [x, hgt, z], yw, [sw, (hgt + 1.0) / 23.6, sw], group='cliffs', name='Cliff', castShadows=False)
MR = random.Random(11)
for (x0, x1, top, zd, shade, top1) in P.MASSES:
    wid = (x1 - x0) * zd / CAM.f; n = max(1, int(round(wid / 13.0))); cw = wid / n
    for i in range(n):
        f = (i + 0.5) / n; k = MR.choice([1, 2, 3, 4, 5]) if cw > 8 else MR.choice([6, 7]); m = 'SM_Env_Cliff_0%d' % k; v, _ = load(m); ext = np.ptp(v, 0)
        yw = MR.choice([0, 90, 180, 270]); ex = ext[0] if yw in (0, 180) else ext[2]; sw = cw * 1.22 / ex
        row = top + ((top1 - top) * f if top1 is not None else 0) + MR.uniform(-1, 1) * (3 if n > 1 else 0); dz = zd + MR.uniform(0, 0.15) * cw
        x = ((x0 + (x1 - x0) * f) - CAM.cx) * zd / CAM.f; hgt = P.EYE + (P.HORIZON_ROW - row) * dz / CAM.f
        add(m, [x, hgt, -dz - 0.5 * cw], yw, [sw, (hgt + 1.0) / 23.6, max(sw, 0.6)], group='cliffs', name='Cliff', castShadows=False, tint=P.MASS_TINT[shade])
def block(k, x, z, top, w, dep, yw, sink=0.6, group='rocks', **kw):
    m = 'SM_Env_Cliff_Flat_0%d' % k; v, _ = load(m); ext = np.ptp(v, 0); hh = top + sink
    return add(m, [x, top - hh / 2 - (float(v[:, 1].max()) - ext[1] / 2) * hh / ext[1], z], yw, [w / ext[0], hh / ext[1], dep / ext[2]], group=group, name='Rock', tint=P.ROCK_TINT, **kw)
for (k, x, z, top, w, dep, yw) in P.BLOCKS: block(k, x, z, top, w, dep, yw, group='shelf')
for (k, x0, x1, top, foot, yw, dr) in P.ROCKS:
    g = gp((x0 + x1) / 2, foot); w = (x1 - x0) / kpx(foot); dep = w * dr; z = g[2] - dep / 2; hgt = max(row_height(g[0], z, top), 0.05)
    big = (x1 - x0) > 45; m = ('SM_Env_Rock_Flat_03' if k != 2 else 'SM_Env_Rock_Flat_02') if big else 'SM_Env_Rock_Rough_03'; v, _ = load(m); ext = np.ptp(v, 0)
    # big boulders: the pack's faceted flat rocks scaled to the drawn box; stones: the rough rock at its own proportions, as wide as drawn
    sc = [w * 1.12 / ext[0], hgt * 1.05 / float(v[:, 1].max()), dep * 1.1 / ext[2]] if big else [w / ext[0], min(hgt / float(v[:, 1].max()), 1.6 * w / ext[0]), w / ext[0]]
    add(m, [g[0], -0.04 * hgt, z], yw + 40 * k, sc, group='rocks', name='Rock', tint=P.ROCK_TINT, castShadows=(foot > 520))
for (x, row, sc) in P.BALLOONS:
    d = 400.0; add('SM_Prop_Weather_Balloon_01', [(x - CAM.cx) * d / CAM.f, P.EYE - (row - P.HORIZON_ROW) * d / CAM.f - 2.5 * sc * 4, -d], 0, sc * 4, group='cliffs', name='Balloon', castShadows=False)
# the doorway: a dark green lit card over the panel door (entity "Doorway glow"), two of the pack's green glyph screens on it, a bright strip at its head
(off, dw, dh) = P.DOOR_GLOW; ss = np.array(SHOP['scale']); pos = np.array(SHOP['pos']) + qrot(quat(SHOP['yaw']), np.array(off) * ss)
add('SM_Prop_Screen_Insert_01', pos, SHOP['yaw'], [dw * ss[0] / 0.64, dh * ss[1] / 0.48, 1.0], pitch=-8.0, group='shop', name='Doorway glow', castShadows=False, material='doorglow')
for (dx, dy, m, sc) in [(-0.18, 0.45, 'SM_Prop_Screen_Insert_01', 0.9), (0.22, 0.2, 'SM_Prop_Screen_Insert_02', 1.1), (-0.1, -0.35, 'SM_Prop_Screen_Insert_02', 0.9)]:
    child(SHOP, m, (off[0] + dx, off[1] + dy, off[2] + 0.06 - 0.14 * dy), 0, sc, name='Doorway screen', group='shop', pitch=-8.0, castShadows=False)
child(SHOP, 'SM_Prop_Screen_Insert_01', (off[0], off[1] + dh / 2 - 0.08, off[2] - 0.1), 0, [dw / 0.64, 0.25, 1.0], name='Doorway lamp', group='shop', pitch=-8.0, castShadows=False, material='doorlamp')
def shop_local(px, row):
    """the shop-local point on its leaning front (z = 2.14 - 0.19 y) seen at that pixel"""
    ss = np.array(SHOP['scale']); l = np.array([0.0, 2.0])
    for _ in range(30):
        def pr(l): return CAM.project(np.array(SHOP['pos']) + qrot(quat(SHOP['yaw']), np.array([l[0], l[1], 2.14 - 0.19 * l[1]]) * ss))[0][0]
        p0 = pr(l); J = np.array([(pr(l + np.array([0.01, 0])) - p0) / 0.01, (pr(l + np.array([0, 0.01])) - p0) / 0.01]).T; l = l + np.linalg.solve(J, np.array([px, row]) - p0)
    return (l[0], l[1], 2.14 - 0.19 * l[1] + 0.04)
for (m, px, sc) in P.POSTERS: child(SHOP, m, shop_local(*px), 0, sc, name='Poster', group='shop', pitch=-10.0, castShadows=False)
for (k, x, z, top, w, dep, yw) in P.SHADE_ROCKS: block(k, x, z, top, w, dep, yw, group='shelf', castShadows=True)
