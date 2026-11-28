# everything behind the four foreground heroes (exec'd by layout.py)
RNG = random.Random(11)
def put(model, x, yb, yt=None, w=None, yaw=None, s=None, sink=0.0, d=None, pitch=0, roll=0, lift=0.0, **kw):
    """a prop whose base shows at pixel (x, yb) (or at horizontal distance d), scaled so its top lands on row yt and it
    is w pixels wide (or by s)."""
    v, _ = load(model)
    pos = polar(x, d) if d is not None else at(x, yb)
    k = pxm(pos)
    if d is not None and yb is None: yb = CAM.project(pos)[0][0][1]
    hm = float(v[:, 1].max()); wm = float((np.ptp(v[:, 0]) + np.ptp(v[:, 2])) / 2)
    sy = (yb - yt) / (hm * k) if yt is not None else (s if s is not None else 1.0)
    sxz = w / (wm * k) if w is not None else (s if (s is not None and yt is None) else sy)
    if s is not None and yt is None and w is None: sy = sxz = s
    pos[1] = lift - sink
    if yaw is None: yaw = RNG.uniform(0, 360)
    return add(model, pos, yaw, [sxz, sy, sxz], pitch, roll, **kw)
def far(model, x, d, yt, w, wm, f=0.0, yaw=0.0, yb=None, **kw):
    """a far rock: at pixel column x and distance d, its top on row yt, w pixels wide where the model is wm meters wide,
    the lowest fraction f of the model sunk below the ground (or its foot on row yb)."""
    v, _ = load(model); hm = float(v[:, 1].max())
    pos = polar(x, d); k = pxm(pos); g = CAM.project(pos)[0][0][1]
    if yb is None: yb = g
    sy = (yb - yt) / k / (hm * (1 - f)); sxz = w / (wm * k)
    pos[1] = -sy * hm * f - (yb - g) / k
    return add(model, pos, yaw, [sxz, sy, sxz], **kw)
def fitted(name, models):
    """a fitted group from params.HERO: models[0] is the parent, the rest (model, local pos, local yaw)."""
    x, d, yaw, s = P.HERO[name][:4]; sink = P.HERO[name][4] if len(P.HERO[name]) > 4 else 0.0
    par = add(models[0], polar(x, d, -sink), yaw, s, group=name)
    for (m, lp, ly) in models[1:]: child(par, m, lp, ly)
    return par

GUNNER = fitted('gunner', ['CHR_Robot_Gunner'])
HAND = fitted('hand', ['CHR_Hand_Standing'])
RIG = fitted('rig', ['SM_Prop_Irrigator_01', ('SM_Prop_Irrigator_Extension_01', [0, 0, 4.63], 0)])
# the art's container shows its fan side: turned round on the bed
TRUCK = fitted('truck', ['SM_Veh_Transport_01_Alt03A']); TRUCK['scale'] = list(P.TRUCK_SCALE); TRUCK['tint'] = [0.62, 0.5, 0.5, 1]
add('SM_Prop_Container_01_Alt03A', np.array(TRUCK['pos']) + qrot(quat(TRUCK['yaw']), np.array([0, 1.3, -0.75]) * np.array(P.TRUCK_SCALE)), TRUCK['yaw'] + 180, list(P.TRUCK_SCALE), group='truck', tint=[0.62, 0.5, 0.5, 1])

# ---------------------------------------------------------------- mid distance
RIG2 = fitted('rig2', ['SM_Prop_Irrigator_01', ('SM_Prop_Irrigator_Extension_01', [0, 0, 4.63], 0)])
RIG3 = fitted('rig3', ['SM_Prop_Irrigator_01', ('SM_Prop_Irrigator_Extension_01', [0, 0, 4.63], 0)])
WALKER = add('CHR_Robot_Walker', at(738, 418.5), -40, 0.92, group='walker')
TURBINE = add('SM_Prop_Windmill_01_Alt04C', polar(687, 150), -65, 1.08, group='turbine', tint=[1.0, 0.6, 0.6, 1])
CAMP = add('SM_Bld_Pod_01_Alt01B', polar(262, 150), 70, 1.0, group='camp', tint=[1.0, 0.75, 0.55, 1]); child(CAMP, 'SM_Bld_Pod_01_Insert_01', [0, 0, 0], 0, tint=[1.2, 1.3, 0.6, 1])
DRONE = add('SM_Prop_Drone_04', atdepth(325, 250, 55.0), 30, 0.68, group='drone', pitch=-8, tint=[0.6, 0.35, 0.32, 1])
# the drone's three exhausts (its own space) and where each trail meets the dune behind it (world)
SMOKE_FROM = [(-1.3, 0.2, -0.6), (0.0, 0.2, 0.4), (1.3, 0.2, -0.6)]
SMOKE_TO = [atdepth(352, 352, 58), atdepth(374, 355, 60), atdepth(397, 358, 62)]

# ---------------------------------------------------------------- plants, creature
T1, T2, T3 = 'SM_Env_Plant_Teeth_01', 'SM_Env_Plant_Teeth_02', 'SM_Env_Plant_Teeth_03'
TINT = {'olive': [0.95, 0.82, 0.75, 1], 'Orange': [1.0, 0.62, 0.5, 1], 'Red': [1.0, 0.6, 0.6, 1]}
put('SM_Env_PlantBulb_02_Orange', 40, 650, s=0.55, yaw=40, sink=0.12, name='Creature', tint=[1.0, 0.8, 0.7, 1])
put(T1 + '_Red', 58, 558, 520, 37, yaw=30, tint=TINT['Red'])
put(T2 + '_Red', 1109, 518, 480, 24, yaw=10, tint=TINT['Red'])
put(T1, 1217, 537, 505, 36, yaw=120, roll=25, tint=TINT['olive'])
for (x, yb, yt, w, m) in [(538, 412, 397, 11, T2), (610, 416, 404, 9, T1), (636, 412, 394, 13, T2), (661, 413, 404, 9, T1), (301, 419, 411, 8, T1)]:
    put(m, x, yb, yt, w, tint=TINT['olive'])

# ---------------------------------------------------------------- coral grass and flat rocks
GR = ['SM_Env_Grass_Clump_01', 'SM_Env_Grass_Clump_02', 'SM_Env_Grass_Clump_03']
def grass(x, yb, w, h, mat='grass_red'):
    for i in range(2):
        put(GR[RNG.randrange(3)], x + (i - 0.5) * w * 0.25, yb + i, yb - h, w * 1.1, material=mat, castShadows=False)
for g in [(245, 590, 45, 38), (45, 668, 45, 30), (127, 660, 32, 25), (340, 712, 32, 30), (368, 716, 40, 28), (425, 705, 60, 40), (492, 714, 50, 30), (545, 718, 40, 24),
          (523, 446, 22, 14), (577, 474, 26, 16), (62, 484, 16, 10), (1012, 492, 42, 26), (882, 490, 40, 22), (1157, 546, 50, 26), (1183, 558, 45, 22), (1262, 536, 50, 26),
          (1137, 545, 22, 12), (1247, 548, 24, 12), (727, 462, 14, 10), (263, 596, 22, 20)]:
    grass(*g)
for g in [(893, 476, 42, 26), (927, 496, 16, 10), (850, 470, 20, 12)]:
    grass(*g, mat='grass_olive')
SR = ['SM_Env_Sand_Rock_01', 'SM_Env_Sand_Rock_02', 'SM_Env_Sand_Rock_03', 'SM_Env_Sand_Rock_04']
def rock(x, yb, w, dark=True):
    o = put(SR[RNG.randrange(4)] if w < 30 else SR[RNG.randrange(2)], x, yb, w=w); o['scale'][1] = o['scale'][0] * 1.5
    o['tint'] = [0.32, 0.1, 0.09, 1] if dark else [1.0, 0.75, 0.55, 1]
for r in [(15, 482, 30), (60, 480, 14), (105, 496, 45), (25, 537, 40), (112, 528, 35), (108, 566, 25), (140, 569, 25), (213, 632, 55), (235, 664, 30), (135, 676, 30),
          (272, 657, 30), (380, 683, 30), (30, 706, 20), (85, 712, 30), (287, 700, 15), (452, 708, 20), (1035, 528, 25), (1175, 524, 30), (1265, 554, 30), (160, 652, 14), (60, 600, 18)]:
    rock(*r)
for r in [(548, 676, 28), (590, 706, 25), (525, 636, 12), (735, 594, 45), (1060, 610, 30), (835, 646, 15), (905, 651, 25), (925, 676, 15), (985, 678, 20), (965, 695, 20), (676, 590, 14)]:
    rock(*r, dark=False)

# ---------------------------------------------------------------- horizon: mountains, pillars, dunes
MT = [0.8, 0.5, 0.42, 1]
far('SM_Env_SandDunes_02', 985, 900, 232, 270, 78.0, yaw=0, tint=MT)
far('SM_Env_MountainRange_03', 972, 950, 224, 150, 15.5, yaw=0, tint=MT)
far('SM_Env_MountainRange_02', 820, 1000, 266, 280, 20.0, yaw=60, tint=MT)
far('SM_Env_MountainRange_03', 515, 800, 276, 240, 15.5, yaw=120, tint=MT)
far('SM_Env_SandDunes_03', 190, 1100, 304, 760, 116.0, yaw=0, tint=MT)
far('SM_Env_MountainRange_02', 1330, 800, 276, 300, 20.0, yaw=200, tint=MT)
far('SM_Env_SandDunes_01', 650, 600, 322, 300, 72.5, yaw=30, tint=MT)
far('SM_Env_Rock_Pillar_01', 601, 420, 303, 8, 2.4, f=0.22, yaw=0, tint=MT)
far('SM_Env_Rock_Pillar_01', 1263, 500, 282, 8, 2.4, f=0.22, yaw=90, tint=MT)
far('SM_Env_Rock_Pillar_05', 1246, 450, 318, 12, 4.0, f=0.15, yaw=0, tint=MT)
far('SM_Env_Rock_Pillar_03', 1141, 300, 311, 14, 6.0, f=0.12, yaw=40, tint=MT)
far('SM_Env_Rock_Pillar_05', 326, 330, 315, 11, 4.0, f=0.15, yaw=70, tint=MT)
put('SM_Env_Cliff_Flat_03', 1250, None, d=300, s=7.0, lift=1.0, yaw=20, roll=-8, tint=MT); OBJS[-1]['scale'][1] = 3.5
put('SM_Env_Cliff_Flat_02', 297, None, d=260, s=3.5, lift=1.0, yaw=50, tint=MT); OBJS[-1]['scale'][1] = 2.0
DUNE = [1.0, 0.45, 0.3, 1]
far('SM_Env_SandDunes_01', 315, 190, 339, 270, 72.5, yaw=10, tint=DUNE)
far('SM_Env_SandDunes_02', 575, 300, 341, 200, 78.0, yaw=0, tint=DUNE)
far('SM_Env_SandDunes_03', 1000, 420, 352, 420, 116.0, yaw=0, tint=DUNE)

# ---------------------------------------------------------------- scene
# from the rider's shadow: helmet top to the shadow's tip at about (630, 615)
SUN = (0.585, -0.755, 0.30); SUN_INTENSITY = 3.6; SUN_COLOR = [1.0, 0.80, 0.58]
# the art's shadows on the lit sand are (168, 81, 42): with the red ambient of LOOK.md they came out (250, 88, 36)
AMBIENT = [0.38, 0.28, 0.22]
SHADOWS = {"distance": 50, "bias": 0.05, "normalBias": 0.04, "softness": 0.8, "strength": 1.0}
GRASS_TEX = "../frontier/models/textures/Grass_01.png"
MATERIALS = [
    {"name": "ground", "color": [0.62, 0.20, 0.05, 1], "roughness": 0.95},
    {"name": "grass_red", "texture": GRASS_TEX, "color": [0.20, 0.02, 0.012, 1], "alphaTest": True, "twoSided": True},
    {"name": "grass_olive", "texture": GRASS_TEX, "color": [0.10, 0.08, 0.015, 1], "alphaTest": True, "twoSided": True},
]
MESHES = [{"name": "ground", "primitive": "plane", "size": [8000, 8000]}]
# the ground's colour classes (groundmap.py cuts them out of the reference; calib.py fits each class's albedo to it)
import json as _json
_gc = _json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ground_classes.json')))
_ap = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ground_albedo.json')
GROUND_ALBEDO = _json.load(open(_ap)) if os.path.exists(_ap) else [[((c / 255.0) ** 2.2) * 0.45 for c in g['srgb']] for g in _gc]
for _g in _gc:
    k = _g['class']
    MATERIALS.append({"name": "ground_%d" % k, "color": [round(c, 4) for c in GROUND_ALBEDO[k]] + [1], "roughness": 0.95})
    MESHES.append({"name": "ground_%d" % k, "obj": "ground/class_%d.obj" % k})
    OBJS.append(dict(mesh="ground_%d" % k, material="ground_%d" % k, pos=[0, 0, 0], q=(0, 0, 0, 1), scale=1.0, castShadows=False, name="Ground class %d" % k))
_big = max(_gc, key=lambda g: g['share'])['class']
MATERIALS[0]["color"] = [round(c, 4) for c in GROUND_ALBEDO[_big]] + [1]
