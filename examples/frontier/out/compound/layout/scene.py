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
# Measured in the drawing (NOTES.md "Walls"): the far and side walls are one height (3.5 m, posts 8 % taller); the side
# walls are not quite parallel to the view (both about 2 degrees clockwise from above), so each runs between its own
# measured foot points. The near wall and the chamfers at its ends are the drawing's CHEAT: 1.9 m (a 3.5 m wall there
# would hide the yard's front strip).
WH = P.WALL_H; WT = P.WALL_T; POST = 'SM_Bld_Wall_End_01_Plaster'; WALL_TINT = [1.0, 0.93, 0.8, 1]
def xz(g): return np.array([g[0], g[2]], float)
def top_pt(px, row, hgt):
    z = CAM.f * (P.EYE - hgt) / (row - P.HORIZON_ROW); return np.array([(px - CAM.cx) * z / CAM.f, -z])
def col_of(p2, hgt=0.0): return float(CAM.project([p2[0], hgt, p2[1]])[0][0][0])
def along(a, b, px, hgt=0.0):
    """distance from a along a->b at which the wall (at height hgt) is seen in column px"""
    a = np.array(a, float); b = np.array(b, float); L = float(np.linalg.norm(b - a)); lo, hi = -0.5 * L, 1.5 * L; up = col_of(b, hgt) > col_of(a, hgt)
    for _ in range(50):
        mid = (lo + hi) / 2
        if (col_of(a + (b - a) / L * mid, hgt) < px) == up: lo = mid
        else: hi = mid
    return lo
def cross2(p, d, q, e):
    """where the line p + s d meets the line q + u e"""
    s = np.linalg.solve(np.array([d, -np.array(e)]).T, np.array(q) - np.array(p)); return np.array(p) + np.array(d) * s[0]
def wall_run(a, b, h, t, arches=(), posts=(), name='Wall', post_w=1.5, ends=(False, False)):
    """a wall along the centre line a -> b (x, z); arches: (distance of the middle, width, height, thickness); posts: distances of post middles"""
    a = np.array(a, float); b = np.array(b, float); L = float(np.linalg.norm(b - a)); e = (b - a) / L
    yaw = math.degrees(math.atan2(-e[1], e[0])); cuts = [0.0]; brk = sorted(posts)
    def H(s):                                                                      # h may be a profile [(ground row, height), ...]: each stretch between posts takes the height at its middle
        if np.isscalar(h): return h
        i = int(np.searchsorted(brk, s)); lo = brk[i - 1] if i > 0 else 0.0; hi = brk[i] if i < len(brk) else L
        m = a + e * (lo + hi) / 2; return float(np.interp(float(CAM.project([m[0], 0, m[1]])[0][0][1]), [q[0] for q in h], [q[1] for q in h]))
    for ar in sorted(arches): cuts += [ar[0] - ar[1] / 2, ar[0] + ar[1] / 2]
    cuts.append(L)
    for i in range(0, len(cuts), 2):
        s0, s1 = cuts[i], cuts[i + 1]
        if s1 - s0 < 0.2: continue
        if not np.isscalar(h): cuts2 = [s0] + [q for q in brk if s0 < q < s1] + [s1]
        else: n = max(1, round((s1 - s0) / 5.0)); cuts2 = [s0 + (s1 - s0) * j / n for j in range(n + 1)]
        for j in range(len(cuts2) - 1):
            seg = cuts2[j + 1] - cuts2[j]; s0 = cuts2[j]; j = 0
            p = a + e * (s0 + j * seg)
            add('SM_Bld_Wall_01', [p[0], 0, p[1]], yaw, [seg / 2.5, H(s0 + (j + 0.5) * seg) / 1.67, t / 0.58], group='walls', name=name, tint=WALL_TINT)
    for s in list(posts) + ([0.0] if ends[0] else []) + ([L] if ends[1] else []):
        # a pillar as drawn: a plain block a hair taller than the wall and slightly proud of both faces (the pack's post has a cap that reads as a battlement)
        p = a + e * (s - post_w / 2); add('SM_Bld_Wall_01', [p[0], 0, p[1]], yaw, [post_w / 2.5, max(H(s - 0.1), H(s + 0.1)) * 1.025 / 1.67, t * 1.22 / 0.58], group='walls', name=name + ' post', tint=WALL_TINT)
    for (c, aw, ah, at, share) in arches:
        p = a + e * (c - aw * share / 2); fl = aw * (1 - share) / 2
        add('SM_Bld_Wall_Arch_01', [p[0], 0, p[1]], yaw, [aw * share / 2.5, ah / 3.0, at / 0.23], group='walls', name=name + ' gate', tint=WALL_TINT)
        for s0 in (c - aw / 2, c + aw / 2 - fl):
            p = a + e * s0; add('SM_Bld_Wall_01', [p[0], 0, p[1]], yaw, [fl / 2.5, ah / 1.67, at / 0.58], group='walls', name=name + ' gate side', tint=WALL_TINT)
def gate(a, b, px0, px1, toprow, share, thick):
    s0, s1 = along(a, b, px0), along(a, b, px1); m = np.array(a) + (np.array(b) - np.array(a)) / np.linalg.norm(np.array(b) - np.array(a)) * (s0 + s1) / 2
    return ((s0 + s1) / 2, abs(s1 - s0), row_height(m[0], m[1], toprow), thick, share)
# inner feet: the far wall's two corners, and a second point on each side wall
BL, BR = xz(gp(*P.BACK_L)), xz(gp(*P.BACK_R)); LP, RP = xz(gp(*P.LEFT_PT)), xz(gp(*P.RIGHT_PT))
dB = (BR - BL) / np.linalg.norm(BR - BL); nB = np.array([dB[1], -dB[0]]); nB = nB if nB[1] < 0 else -nB          # outward: away from the camera
dL = (LP - BL) / np.linalg.norm(LP - BL); nL = np.array([-abs(dL[1]), -dL[0] * np.sign(dL[1])]); nL = nL if nL[0] < 0 else -nL
dR = (RP - BR) / np.linalg.norm(RP - BR); nR = np.array([dR[1], -dR[0]]); nR = nR if nR[0] > 0 else -nR
ZB = float(BL[1]); XL, XR = float(BL[0]), float(BR[0])
# near wall: outer foot row and the row of its outer top edge; chamfers from their drawn top faces
ZFO = -zrow(P.ROW_FRONT_FOOT); NH = row_height(0, ZFO, P.ROW_FRONT_TOP); NT = P.FRONT_T; ZF = ZFO - NT / 2
def chamfer(outer, inner):
    o0, o1 = top_pt(*outer[0], NH), top_pt(*outer[1], NH); i0, i1 = top_pt(*inner[0], NH), top_pt(*inner[1], NH)
    d = (o1 - o0) / np.linalg.norm(o1 - o0); t = float(np.mean([abs(np.cross(d, i0 - o0)), abs(np.cross(d, i1 - o0))])); n = np.array([-d[1], d[0]]); n = n if np.dot(n, i0 - o0) > 0 else -n
    return o0 + n * t / 2, d, t                                                    # a point on the centre line, its direction (towards the side wall), thickness
cl0, cld, clt = chamfer(*P.CHAMFER_L); cr0, crd, crt = chamfer(*P.CHAMFER_R)
FL = cross2(cl0, cld, [0, ZF], [1, 0]); FR = cross2(cr0, crd, [0, ZF], [1, 0])     # where the chamfers leave the near wall
CL = cross2(cl0, cld, BL + nL * WT / 2, dL); CR = cross2(cr0, crd, BR + nR * WT / 2, dR)   # where they meet the side walls
a, b = BL + nB * WT / 2 - dB * WT / 2, BR + nB * WT / 2 + dB * WT / 2
wall_run(a, b, WH, WT, arches=[gate(a, b, *g, WT * 1.15) for g in P.BACK_GATES], posts=[along(a, b, px, WH) for px in P.BACK_POSTS], name='Back wall', ends=(True, True))
a, b = BL + nL * WT / 2, CL; wall_run(a, b, P.LEFT_H, WT, posts=[along(a, b, px, WH) for px in P.LEFT_POSTS], name='Left wall')
a, b = BR + nR * WT / 2, CR; wall_run(a, b, P.RIGHT_H, WT, posts=[along(a, b, px, WH) for px in P.RIGHT_POSTS], name='Right wall')
a, b = FL, FR; wall_run(a, b, NH, NT, arches=[gate(a, b, *P.FRONT_GATE, P.FRONT_GATE_T)], posts=[along(a, b, px, NH) for px in P.FRONT_POSTS], name='Front wall', post_w=1.1)
wall_run(CL, FL, NH, clt, name='Front wall chamfer'); wall_run(FR, CR, NH, crt, name='Front wall chamfer')

# ---------------------------------------------------------------- the big objects (edge fits, uniform scale, on the ground)
def fitted(key, model, **kw):
    x, r, yaw, sc = P.FIT[key][:4]; hr = P.FIT[key][4] if len(P.FIT[key]) > 4 else 1.0                # a fifth number is a height ratio: a CHEAT, listed in NOTES.md
    return put(model, x, r, yaw, sc if hr == 1.0 else [sc, sc * hr, sc], group=key, **kw)
fitted('tower', find('SM_Bld_Tower_02_'), name='Yellow tower', tint=[1.0, 0.95, 1.0, 1]); fitted('dome', find('SM_Bld_Charging_Station_01_'), name='Domed building')
PAD = fitted('pad', 'SM_Bld_Pad_01', name='Landing pad'); add('SM_Bld_Pad_01_Insert_01', PAD['pos'], PAD['yaw'], PAD['scale'], group='pad', name='Landing pad railing')
fitted('rover', 'SM_Veh_Transport_02_Alt03A', name='Rover'); fitted('hut_r', 'SM_Bld_Tent_02', name='Hut right'); fitted('hut_l', 'SM_Bld_Tent_02', name='Hut left', tint=[0.92, 0.80, 0.86, 1])   # its sunlit camera side reads pale: tinted to the right hut's orange

# ---------------------------------------------------------------- crates, crate by crate from the drawing
# Each crate is the box crates.py fits to three drawn foot corners and the drawn height (params.CRATES); the pack's model
# is scaled to that box on each axis apart (a CHEAT: the pack's cream crate is flat, its grey one long, the drawn ones near cubes).
import crates as CRT
# cream: the pack's long cream container end-on to the camera, its plain door side up (its other long sides carry big fans,
# which read as orange windmills), squashed to the drawn near-cube; grey: window side to the camera; orange: SYNCOMM end to the camera
KIND = {'c': ('SM_Prop_Container_01', 180.0, 180.0), 'cl': ('SM_Prop_Container_01', 180.0, 180.0), 'g': ('SM_Prop_Container_07_Alt01B', 90.0, 0.0), 'o': ('SM_Prop_Container_04', 0.0, 0.0)}
for stack, items in P.CRATES.items():
    for c in items:
        G0, yaw, w, d, h, _ = CRT.box_of(c); model, turn, roll = KIND[c[0]]; v, _ = load(model); n = c[5]; G0 = np.array(G0)
        k = P.CRATE_BODY[c[0][0]]; ex = np.array([math.cos(math.radians(yaw)), 0, -math.sin(math.radians(yaw))]); ez = np.array([math.sin(math.radians(yaw)), 0, math.cos(math.radians(yaw))])
        G0 = G0 - ex * w * (k - 1) / 2 + ez * d * (k - 1) / 2; w *= k; d *= k           # the models' bodies are smaller than their boxes (feet, handles)
        ext = np.ptp(v, 0); sc = [d / ext[0], h / n / ext[1], w / ext[2]] if turn == 90.0 else [w / ext[0], h / n / ext[1], d / ext[2]]
        q = quat(yaw + turn, 0, roll); wv = qrot(q, v * np.array(sc)); ctr = G0 + ex * w / 2 - ez * d / 2; mid = (wv.min(0) + wv.max(0)) / 2
        for lv in range(n): add(model, [ctr[0] - mid[0], lv * h / n - float(wv[:, 1].min()), ctr[2] - mid[2]], yaw + turn, sc, roll=roll, group=stack, name='Crate')

# ---------------------------------------------------------------- floodlights, poles and cables
# floodlights: (left column, right column, top row, foot row) of each drawn tripod; the pack's lamp is squatter than the
# drawn one, so each is scaled to its drawn width and height apart (a CHEAT, about 1.2x taller than wide)
LAMP = 'SM_Prop_Spot_Light_01'
for (x0, x1, top, foot) in P.LIGHTS:
    g = gp((x0 + x1) / 2, foot - 2); k = kpx(foot - 2); sx = (x1 - x0) / k / 1.76; sy = (foot - top) / k / 1.9
    g[2] -= 0.5 * sx                                                           # the drawn foot row is the near leg's
    sy = row_height(g[0], g[2], top) / 1.9                                     # and the top of the heads on the drawn top row
    add(LAMP, g, math.degrees(math.atan2(-g[0], -g[2])), [sx, sy, sx], group='lights', name='Floodlight')        # both heads square to the camera
# poles: (column, row of the top, ground row or None = behind the far wall); cables hang between the drawn end points
POLE = 'SM_Prop_Power_Pole_01'; PZ = ZB - WT - 1.2; PROW = float(CAM.project([0, 0, PZ])[0][0][1]); PH = 8.18
for (x, top, grow) in P.POLES:
    row = PROW if grow is None else grow; g = gp(x, row); sc = row_height(g[0], g[2], top) / PH; add(POLE, g, 0, [1.7 * sc, sc, 1.7 * sc], group='poles', name='Cable pole')        # drawn stouter than the pack's pole
def hang(x, row, grow=None):
    """the 3D point seen at (x, row) above the ground row grow (None: in the poles' plane behind the far wall)"""
    g = gp(x, PROW if grow is None else grow); return np.array([g[0], row_height(g[0], g[2], row), g[2]])
for (pa, pb, strands) in P.CABLES:
    A, B = hang(*pa), hang(*pb); L = float(np.linalg.norm(B - A)); d = B - A
    for (k, sag) in strands:
        v, _ = load('SM_Prop_Cable_%d' % k)
        add('SM_Prop_Cable_%d' % k, (A + B) / 2, math.degrees(math.atan2(-d[2], d[0])), [L / 12.0, sag / -float(v[:, 1].min()), 1.0], roll=math.degrees(math.asin(d[1] / L)), group='poles', name='Cable', castShadows=False)

# ---------------------------------------------------------------- outside: boulder piles in the four corners, the far cliffs
# Boulders are the pack's flat-topped blocks tilted (and some turned over) so their facets show, sunk until the whole
# base rim is under the ground: nothing floats. The entity tint is the look pass's (the models' gain is baked against it).
RED = [1.0, 0.5, 0.4, 1]; RNG2 = random.Random(8)
def rock(k, x, row, sc, yaw=0.0, pitch=0.0, roll=0.0, sy=1.0, flip=False, sink=0.0, dz=1.0):
    m = 'SM_Env_Cliff_Flat_0%d' % k; v, _ = load(m); s = np.array([sc, sc * sy, sc * dz]); q = quat(yaw, pitch, roll + (180.0 if flip else 0.0)); hgt = float(np.ptp(v[:, 1]))
    base = v[:, 1] > v[:, 1].max() - 0.12 * hgt if flip else v[:, 1] < v[:, 1].min() + 0.3 * hgt
    wy = qrot(q, v[base] * s)[:, 1]; g = gp(x, row)
    return add(m, [g[0], -float(wy.max()) - sink, g[2]], yaw, s.tolist(), pitch=pitch, roll=roll + (180.0 if flip else 0.0), castShadows=False, tint=RED, name='Boulder', group='rocks')
def cliff(k, x, row, hgt, sc, yaw):
    g = gp(x, row); return add('SM_Env_Cliff_0%d' % k, [g[0], hgt, g[2]], yaw, [sc, 1.0, sc], castShadows=False, tint=RED, name='Cliff', group='rocks')
for it in P.ROCKS: rock(*it[:4], **dict(zip(('yaw', 'pitch', 'roll', 'sy', 'flip', 'sink', 'dz'), it[4:])))
def mass(x0, x1, top, base, n, seed, lean=1.0):
    """a chunky pile filling the drawn box (columns x0..x1, rows top..base): n blocks, the middle ones tallest, each tilted its own way so
    their tops break into facets; every block's base rim is under the ground"""
    R = random.Random(seed); wm = (x1 - x0) / kpx(base)
    for i in range(n):
        f = (i + 0.5) / n; edge = abs(f - 0.5) * 2                               # 0 in the middle of the pile, 1 at its ends
        k = R.choice([1, 2, 3, 3]); v, _ = load('SM_Env_Cliff_Flat_0%d' % k); ext = np.ptp(v, 0)
        wid = wm * (0.62 if n > 1 else 1.0) * R.uniform(0.9, 1.15); sc = wid / ext[0]; dep = 0.45 * wid                # shallow front to back: more side, less top
        x = x0 + (x1 - x0) * (f + R.uniform(-0.06, 0.06)); drow = dep * kpx(base) * (base + 200) / CAM.f       # rows the block's depth covers on the ground
        row = base - drow * (0.5 + (0.9 * (1 - edge) if n > 1 else 0.0)) - R.uniform(0, 4)
        hgt = max(((row - top) - 0.5 * drow) / kpx(row) * (1.0 - 0.4 * edge), 0.6)
        rock(k, x, row, sc, R.uniform(-20, 20), lean * R.uniform(8, 20), R.uniform(-16, 16), hgt / (ext[1] * sc) * 1.3, False, 0.0, dep / (ext[2] * sc))
for it in P.MASSES: mass(*it)
for it in P.CLIFFS: cliff(*it)
# the far cliffs as stepped terraces of the same flat-topped blocks (red tops, shaded sides), each (block, column, ground row, width m, row of its top, yaw)
for (k, x, row, wid, top, yaw) in P.TERRACES:
    v, _ = load('SM_Env_Cliff_Flat_0%d' % k); ext = np.ptp(v, 0); sc = wid / ext[0]; rock(k, x, row, sc, yaw, 0.0, 0.0, (row - top) / kpx(row) / (ext[1] * sc) * 1.25, False, 0.0, 0.7)
# cacti: (left, right, top, foot) of each drawn cactus. A few slim columns: the pack's smallest nub clump scaled to the drawn
# box; its orange twin, a little taller and slimmer, stands inside it, so only the columns' tips show yellow.
for (x0, x1, top, foot) in P.CACTI:
    k = kpx(foot); sx = (x1 - x0) / k / 0.86; sy = (foot - top) / k / 0.40 / 1.12; g = gp((x0 + x1) / 2, foot - 1); g[2] -= 0.24 * sx
    yw = RNG2.choice([0, 180]) + RNG2.uniform(-15, 15)
    add('SM_Env_PlantNubs_01_Orange', g, yw, [0.96 * sx, 1.12 * sy, 0.96 * sx], castShadows=False, name='Cactus tips', group='cacti', tint=[1.0, 0.95, 0.45, 1])
    add('SM_Env_PlantNubs_01', g, yw, [sx, sy, sx], castShadows=False, name='Cactus', group='cacti', tint=[0.55, 1, 0.45, 1])
# small red stones: (column, row, drawn width)
for (x, row, w) in P.STONES:
    m = 'SM_Env_Sand_Rock_0%d' % RNG.randint(1, 4); v, _ = load(m); sc = w / kpx(row) / float(np.ptp(v[:, 0]))
    put(m, x, row, RNG.uniform(0, 360), [sc, sc * 1.6, sc], tint=RED, name='Stone', group='stones')
