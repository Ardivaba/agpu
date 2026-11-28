# the compound's objects (exec'd by layout.py): honest geometry under the level, shifted camera
RNG = random.Random(3)
def zrow(row): return CAM.f * P.EYE / (row - P.HORIZON_ROW)            # how far out a ground row is
def kpx(row): return (row - P.HORIZON_ROW) / P.EYE                     # pixels per meter there, across and up alike
def gp(x, row): g = G(x, row); return [float(g[0]), 0.0, float(g[2])]
def put(model, x, row, yaw=0.0, s=1.0, **kw): return add(model, gp(x, row), yaw, s, **kw)
def row_height(x, z, row):
    lo, hi = 0.0, 60.0
    for _ in range(40):
        mid = (lo + hi) / 2
        if CAM.project([x, mid, z])[0][0][1] > row: lo = mid
        else: hi = mid
    return lo

ENVIRONMENT = {
    "sky_top": [0.25, 0.70, 0.85], "sky_horizon": [0.95, 0.75, 0.55], "sky_ground": [0.70, 0.25, 0.12],
    "sun": {"direction": [-0.55, -0.72, -0.42], "color": [1.0, 0.9, 0.78], "intensity": 3.6, "size": 0.6, "shadows": True},
    "ambient": [0.40, 0.30, 0.28],
    "fog": {"color": [1.0, 0.6, 0.4], "density": 0.0},
    "shadows": {"distance": 90, "bias": 0.05, "normalBias": 0.04, "softness": 1.2, "strength": 1.0},
    "exposure": 1.0, "bloom": {"enabled": True, "intensity": 0.08, "threshold": 1.0, "knee": 0.5}}
MATERIALS = [{"name": "dirt", "color": [0.36, 0.11, 0.07, 1], "roughness": 0.95}]
MESHES = [{"name": "ground", "primitive": "plane", "size": [6000, 6000]}]
OBJS.append(dict(mesh='ground', material='dirt', pos=[0, 0, 0], q=(0, 0, 0, 1), scale=1.0, name='Ground', castShadows=False))

# ---------------------------------------------------------------- the yard's walls
# One wall for the far and side walls: the pack's wall at one uniform scale, set by the far wall's drawn height.
# The near wall and the chamfers at its ends are a CHEAT of the drawing: 1.83 m against 3.88 m (see NOTES.md).
ZB = -zrow(P.ROW_BACK_FOOT); XL, XR = gp(P.BACK_CORNERS_PX[0], P.ROW_BACK_FOOT)[0], gp(P.BACK_CORNERS_PX[1], P.ROW_BACK_FOOT)[0]
WH = row_height(0, ZB, P.ROW_BACK_TOP); WS = WH / 1.67; WT = 0.58 * WS; ZBC = ZB - WT / 2
ZFO = -zrow(P.ROW_FRONT_FOOT); NT = 0.6; NH = row_height(0, ZFO, P.ROW_FRONT_TOP); ZF = ZFO - NT / 2
WALL_TINT = [1.0, 0.93, 0.8, 1]; POST = 'SM_Bld_Wall_End_01_Plaster'
def wall_run(a, b, h, t, arches=(), name='Wall', seg_len=None):
    a = np.array(a, float); b = np.array(b, float); L = float(np.linalg.norm(b - a)); e = (b - a) / L
    yaw = math.degrees(math.atan2(-e[1], e[0])); cuts = [0.0]
    for (c, aw, ah) in sorted(arches): cuts += [c - aw / 2, c + aw / 2]
    cuts.append(L); seg_len = seg_len or 2.5 * h / 1.67
    for i in range(0, len(cuts), 2):
        s0, s1 = cuts[i], cuts[i + 1]
        if s1 - s0 < 0.3: continue
        n = max(1, round((s1 - s0) / seg_len)); seg = (s1 - s0) / n
        for j in range(n):
            p = a + e * (s0 + j * seg)
            add('SM_Bld_Wall_01', [p[0], 0, p[1]], yaw, [seg / 2.5, h / 1.67, t / 0.58], group='walls', name=name, tint=WALL_TINT)
            if j: add(POST, [p[0], 0, p[1]], yaw, [t * 1.2 / 0.78, h * 1.04 / 1.8, t * 1.2 / 0.78], group='walls', name=name + ' post', tint=WALL_TINT)
    for (c, aw, ah) in arches:
        p = a + e * (c - aw / 2)
        add('SM_Bld_Wall_Arch_01', [p[0], 0, p[1]], yaw, [aw / 2.5, ah / 3.0, t * 1.1 / 0.23], group='walls', name=name + ' gate', tint=WALL_TINT)
def gate(px0, px1, z, x0, toprow, sign=1):
    r = CAM.project([0, 0, z])[0][0][1]; xa = gp(px0, r)[0]; xb = gp(px1, r)[0]
    return (sign * ((xa + xb) / 2 - x0), xb - xa, row_height((xa + xb) / 2, z, toprow))
wall_run((XL, ZBC), (XR, ZBC), WH, WT, arches=(gate(474, 552, ZB, XL, 164), gate(905, 1000, ZB, XL, 162)), name='Back wall')
# near wall between the chamfers; its ends and the chamfers from the drawn top edge (100, 598)-(0, 563) and (1190, 600)-(1288, 545)
def top_pt(px, row, hgt):
    z = CAM.f * (P.EYE - hgt) / (row - P.HORIZON_ROW); return np.array([(px - CAM.cx) * z / CAM.f, -z])
A1, A2 = top_pt(100, 598, NH), top_pt(0, 563, NH); B1, B2 = top_pt(1190, 600, NH), top_pt(1288, 545, NH)
CL = A1 + (A2 - A1) * (XL - A1[0]) / (A2[0] - A1[0]); CR = B1 + (B2 - B1) * (XR - B1[0]) / (B2[0] - B1[0])
FLx, FRx = float(A1[0]), float(B1[0])
wall_run((FLx, ZF), (FRx, ZF), NH, NT, arches=(gate(458, 600, ZFO, FLx, 572),), name='Front wall')
wall_run((float(CL[0]), float(CL[1])), (FLx, ZF), NH, NT, name='Front wall chamfer'); wall_run((FRx, ZF), (float(CR[0]), float(CR[1])), NH, NT, name='Front wall chamfer')
wall_run((XL - WT / 2, float(CL[1])), (XL - WT / 2, ZBC), WH, WT, name='Left wall'); wall_run((XR + WT / 2, ZBC), (XR + WT / 2, float(CR[1])), WH, WT, name='Right wall')
for (x, z) in ((XL - WT / 2, ZBC), (XR + WT / 2, ZBC)): add(POST, [x, 0, z], 0, [WT * 1.3 / 0.78, WH * 1.06 / 1.8, WT * 1.3 / 0.78], group='walls', name='Wall corner', tint=WALL_TINT)

# ---------------------------------------------------------------- the big objects (edge fits, uniform scale, on the ground)
def fitted(key, model, **kw): x, r, yaw, sc = P.FIT[key]; return put(model, x, r, yaw, sc, group=key, **kw)
fitted('tower', find('SM_Bld_Tower_02_'), name='Yellow tower'); fitted('dome', find('SM_Bld_Charging_Station_01_'), name='Domed building')
PAD = fitted('pad', 'SM_Bld_Pad_01', name='Landing pad'); add('SM_Bld_Pad_01_Insert_01', PAD['pos'], PAD['yaw'], PAD['scale'], group='pad', name='Landing pad railing')
fitted('rover', 'SM_Veh_Transport_02_Alt03A', name='Rover'); fitted('hut_r', 'SM_Bld_Tent_02', name='Hut right'); fitted('hut_l', 'SM_Bld_Tent_02', name='Hut left')

# ---------------------------------------------------------------- crates, crate by crate from the drawing
# (kind, column of its middle, row of its front foot, drawn width px, level): long axis away from the camera, so the
# pack's long crates read as the drawing's near cubes; orange bins show their SYNCOMM end (+Z) to the camera
CREAM, GREY, ORANGE = 'SM_Prop_Container_01_XTop', 'SM_Prop_Container_07_Alt01B', 'SM_Prop_Container_04'
def crate(name, kind, x, row, w, level=0):
    v, _ = load(kind); sc = w / kpx(row) / float(np.ptp(v[:, 0])); zlen = float(np.ptp(v[:, 2])) * sc; zc = (float(v[:, 2].max()) + float(v[:, 2].min())) / 2
    yaw = 180.0 if kind == CREAM else 0.0
    g = gp(x, row); pos = [g[0], level * float(v[:, 1].max()) * sc, g[2] - zlen / 2 + (zc * sc if yaw == 0 else -zc * sc)]
    return add(kind, pos, yaw, sc, group=name, name='Crate')
for it in [(CREAM, 857, 332, 50), (CREAM, 897, 312, 46), (CREAM, 884, 362, 56), (GREY, 936, 368, 58), (ORANGE, 963, 350, 68)]: crate('crates_a', *it)
for it in [(CREAM, 300, 470, 68), (CREAM, 358, 456, 64), (CREAM, 311, 506, 68), (ORANGE, 358, 522, 78), (GREY, 422, 502, 74)]: crate('crates_b', *it)
for it in [(CREAM, 830, 552, 84), (CREAM, 830, 552, 84, 1), (CREAM, 906, 496, 84), (GREY, 909, 562, 80), (ORANGE, 960, 545, 80)]: crate('crates_c', *it)

# ---------------------------------------------------------------- floodlights (pack size x 1.5), poles and cables
for (x, row, yaw) in [(432, 265, 15), (1045, 270, -15), (175, 595, 20), (1164, 588, -20)]:
    put('SM_Prop_Spot_Light_01', x, row, yaw, 1.5, group='lights', name='Floodlight')
POLE = 'SM_Prop_Power_Pole_01'; PZ = ZBC - 2.0; poles = []
for (x, yt) in [(300, 95), (458, 100), (668, 96), (876, 104), (1112, 116)]:
    r = CAM.project([0, 0, PZ])[0][0][1]; px = gp(x, r)[0]; v, _ = load(POLE); hgt = row_height(px, PZ, yt); sc = hgt / float(v[:, 1].max()); poles.append((px, hgt))
    add(POLE, [px, 0, PZ], 0, sc, group='poles', name='Cable pole')
for i, ((xa, ha), (xb, hb)) in enumerate(zip(poles[:-1], poles[1:])):
    add('SM_Prop_Cable_%d' % (12 + i % 3), [(xa + xb) / 2, (ha + hb) / 2 - 0.3, PZ], 0, [(xb - xa) / 12.0, 1.0, 1.0], group='poles', name='Cable', castShadows=False)

# ---------------------------------------------------------------- outside: cliff and boulder piles in the four corners
# The pack's tall cliff columns hang below their origin (their top is y = 0.13), so a column set at height h stands h
# tall with its foot in the ground: nothing floats. (column of its middle, ground row, height m, scale, yaw)
RED = [1.0, 0.5, 0.4, 1]; RNG2 = random.Random(8)
def cliff(k, x, row, hgt, sc, yaw):
    g = gp(x, row); return add('SM_Env_Cliff_0%d' % k, [g[0], hgt, g[2]], yaw, [sc, 1.0, sc], castShadows=False, tint=RED, name='Cliff', group='rocks')
def block(k, x, row, sc, yaw, sy=1.0):
    v, _ = load('SM_Env_Cliff_Flat_0%d' % k); g = gp(x, row)
    return add('SM_Env_Cliff_Flat_0%d' % k, [g[0], -float(v[:, 1].min()) * sc * sy * 0.85, g[2]], yaw, [sc, sc * sy, sc], castShadows=False, tint=RED, name='Boulder', group='rocks')
for it in [(5, 60, 760, 3.2, 0.55, 20), (2, 170, 790, 2.4, 0.35, 70), (3, 10, 700, 3.8, 0.3, 110), (4, 215, 745, 1.6, 0.22, 40)]: cliff(*it)                 # bottom left
for it in [(1, 115, 712, 1.1, 30), (3, 225, 728, 0.8, 80), (2, 30, 668, 0.9, 10)]: block(*it)
for it in [(5, 1215, 760, 3.2, 0.5, -25), (2, 1110, 790, 2.2, 0.35, 60), (3, 1285, 700, 3.6, 0.3, 30)]: cliff(*it)                                         # bottom right
for it in [(1, 1150, 715, 1.0, 20), (3, 1255, 668, 0.9, -40), (2, 905, 718, 0.55, 10)]: block(*it)
for it in [(1, 40, 205, 13.0, 0.55, 10), (4, 150, 190, 10.5, 0.5, 60), (2, -40, 250, 9.0, 0.6, 30), (5, 120, 150, 14.0, 0.7, 100)]: cliff(*it)             # upper left: the cliff
for it in [(3, 130, 210, 1.6, 30), (5, 60, 300, 1.5, 80), (1, 190, 222, 1.0, 10)]: block(*it)
for it in [(2, 1250, 215, 12.0, 0.55, -20), (3, 1320, 260, 9.0, 0.5, 40), (5, 1230, 150, 14.0, 0.6, 70)]: cliff(*it)                                       # upper right
for it in [(3, 1225, 262, 1.5, -20), (1, 1180, 232, 0.9, 50)]: block(*it)
# cacti: clusters of the pack's nub plants (2.5x, thinned), at the drawing's spots
for (x, row) in [(292, 720), (1027, 695), (105, 195), (52, 295), (1182, 180), (1222, 250)]:
    for k in range(3):
        g = gp(x + (k - 1) * 14 / max(kpx(row) / 30, 0.5), row - k % 2 * 4)
        add('SM_Env_PlantNubs_0%d' % RNG2.randint(1, 3), g, RNG2.uniform(0, 360), [1.6, 2.5, 1.6], castShadows=False, name='Cactus', group='cacti', tint=[0.55, 1, 0.45, 1])
# small red stones in the yard and outside
for (x, row, w) in [(385, 290, 14), (565, 545, 16), (372, 575, 18), (415, 557, 14), (210, 438, 14), (870, 250, 14), (1100, 465, 16), (640, 572, 12), (690, 685, 22), (380, 692, 18),
                    (135, 198, 14), (1255, 265, 14), (1115, 462, 12), (600, 262, 10), (880, 248, 10), (200, 420, 10), (745, 700, 14),
                    (548, 578, 14), (610, 590, 12), (820, 402, 12), (848, 418, 10), (498, 262, 10), (962, 264, 10), (585, 256, 9), (660, 690, 14), (1085, 470, 12)]:
    m = 'SM_Env_Sand_Rock_0%d' % RNG.randint(1, 4); v, _ = load(m); sc = w / kpx(row) / float(np.ptp(v[:, 0]))
    put(m, x, row, RNG.uniform(0, 360), [sc, sc * 1.5, sc], tint=RED, name='Stone')
