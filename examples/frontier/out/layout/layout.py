# The frontier key-art layout. Every object is placed from reference pixels (1288 x 724) through the matched camera:
# where its base meets the ground, where its top is, how wide it is. gen.py turns this into scene.json.
import random
from lib import *

# ---------------------------------------------------------------- camera
# fov 40 is the lens the sky was drawn for. Height and pitch come from the picture: the tower (20.1 m) and the bike
# (4.17 m long) give px/m at two distances and their bases give two ground rows, which puts the eye 1.1 m up and the
# true horizon at row 537 (pitch 9.98 deg), not row 480 where the sky's haze band is (image.glsl SKY_PITCH_DEG lifts the sky).
CAM = Cam(pos=(0, 1.1, 0), pitch=9.98, fov=40.0)

def G(x, y, gy=0.0): return CAM.ground(x, y, gy)
def at(x, ybase, sink=0.0):
    """stands where the ground (y = 0) shows at pixel (x, ybase), then sunk by `sink` meters."""
    p = G(x, ybase); return [float(p[0]), -sink, float(p[2])]
def polar(x, dist, y=0.0):
    """the point at horizontal distance dist whose ground point (y = 0) shows in pixel column x; returned at height y."""
    a = math.atan((x - W / 2) / CAM.f)
    for _ in range(8):
        px = CAM.project([dist * math.sin(a), 0, -dist * math.cos(a)])[0][0][0]
        a += math.atan((x - px) / CAM.f)
    return [dist * math.sin(a), y, -dist * math.cos(a)]
def atdepth(x, y, depth):
    """the world point seen at pixel (x, y) at a view depth of `depth` meters."""
    d = CAM.ray(x, y); return (CAM.pos + d * (depth / float(d @ CAM.fwd))).tolist()
def pxm(pos):
    """pixels per meter at a world position."""
    return CAM.f / float(CAM.project(pos)[1][0])

HEROES = []; PROPS = []
def hero(model, pos, yaw=0, scale=1.0, pitch=0, roll=0, **kw):
    o = dict(model=model, pos=list(pos), q=quat(yaw, pitch, roll), yaw=yaw, scale=scale, **kw); HEROES.append(o); return o

RNG = random.Random(7)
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
    o = dict(model=model, pos=pos, q=quat(yaw, pitch, roll), yaw=yaw, scale=[sxz, sy, sxz], **kw)
    if 'tint' not in o and 'material' not in o and tint_of(model): o['tint'] = tint_of(model)
    PROPS.append(o); return o

def far(model, x, d, yt, w, wm, f=0.0, yaw=0.0, **kw):
    """a far rock: at pixel column x and distance d, its top on row yt, w pixels wide where the model is wm meters wide,
    the lowest fraction f of the model sunk below the ground."""
    v, _ = load(model); hm = float(v[:, 1].max())
    pos = polar(x, d); k = pxm(pos); yb = CAM.project(pos)[0][0][1]
    sy = (yb - yt) / k / (hm * (1 - f)); sxz = w / (wm * k)
    pos[1] = -sy * hm * f
    o = dict(model=model, pos=pos, q=quat(yaw), yaw=yaw, scale=[sxz, sy, sxz], **kw); PROPS.append(o); return o

# ---------------------------------------------------------------- heroes
# wind turbine: mast turned 45 deg to its left, sunk 0.75 m (the art buries most of the plinth), propeller turned separately
T_YAW = -44.5; T_S = 0.937; T_SINK = 0.67; T_X = 263.8; T_D = 25.2      # out/layout/fit.py turbine (IoU 0.84)
T_POS = polar(T_X, T_D, -T_SINK)
# propeller pose from out/layout/fitprop.py (silhouette fit, IoU 0.89)
T_SPIN = -3.71; P_YAW = -27.1; P_PITCH = -0.9; P_S = 0.993; HUB_DX = 0.193; HUB_DY = 0.089
T_TINT = [1.0, 0.55, 0.58, 1]
hero('SM_Prop_Windmill_01_Mast_Alt04C', T_POS, T_YAW, T_S, tint=T_TINT)
HUB = np.array(T_POS) + qrot(quat(T_YAW), np.array([-0.002, 9.149, 1.096]) * T_S)
HEROES.append(dict(model='SM_Prop_Windmill_01_Propeller_Alt04C', pos=(HUB + CAM.right * HUB_DX + CAM.up * HUB_DY).tolist(),
                   q=qmul(quat(P_YAW, P_PITCH), qaxis((0, 0, 1), T_SPIN)), scale=T_S * P_S, tint=T_TINT))
# A-frame pod and its awning
POD_POS = polar(524.56, 27.46, -0.11); POD_YAW = 71.1; POD_S = 1.022      # fit.py pod (IoU 0.90)
hero('SM_Bld_Pod_01_Alt01B', POD_POS, POD_YAW, POD_S, tint=[1.0, 0.72, 0.55, 1])
hero('SM_Bld_Pod_01_Insert_01', POD_POS, POD_YAW, POD_S, tint=[1.1, 1.3, 0.8, 1])
# antenna tower: turned 20.7 deg (fit.py tower, IoU 0.91; unrotated it only reaches 0.73), and the bike
hero('SM_Prop_Antenna_01', polar(843.1, 64.6), -20.7, 1.046, tint=[1.0, 0.72, 0.52, 1])
hero('SM_Veh_Bike_01_Alt04C', at(953.5, 595), -97, 0.935, tint=[0.85, 0.7, 0.62, 1])

# the tower's strip glows in yellow dashes in the art; the model's emissive map leaves them thin and white: six lamps over it
for (x, y0, y1) in [(832.5, 285, 310), (834, 322, 350), (835, 365, 390), (836.5, 405, 432), (838, 446, 472), (840, 487, 517)]:
    a = np.array(atdepth(x, y0, 61.0)); b = np.array(atdepth(x, y1, 61.0)); k = pxm(a)
    PROPS.append(dict(mesh='rung', material='strip_glow', pos=((a + b) / 2).tolist(), q=quat(-20.7), scale=[2.6 / k, float(a[1] - b[1]), 0.05], castShadows=False, name='Tower strip lamp'))

# the art's pod has a two-post chimney with a ladder and a lamp on its roof platform that the v1 model lacks: primitives
def prim(mesh, material, pos, scale=(1, 1, 1), q=(0, 0, 0, 1), **kw):
    PROPS.append(dict(mesh=mesh, material=material, pos=list(pos), q=q, scale=list(scale), **kw))
MAST_D = 28.6
def post(x, ytop, ybot, wpx, material, **kw):
    a = np.array(atdepth(x, ytop, MAST_D)); b = np.array(atdepth(x, ybot, MAST_D)); k = pxm(a)
    prim('post', material, ((a + b) / 2), (wpx / k, float(a[1] - b[1]), wpx / k), **kw)
post(556.5, 308, 392, 10, 'mast_brown'); post(556.5, 318, 322, 10.6, 'mast_red')
post(541, 351, 388, 8.5, 'mast_brown'); post(541, 340, 351, 5.5, 'mast_light', castShadows=False)
for yy in (358, 372):
    a = np.array(atdepth(549.5, yy, MAST_D)); k = pxm(a); prim('rung', 'mast_brown', a, (12 / k, 2.5 / k, 2.5 / k))

# ---------------------------------------------------------------- plants
T1, T2, T3 = 'SM_Env_Plant_Teeth_01', 'SM_Env_Plant_Teeth_02', 'SM_Env_Plant_Teeth_03'
# the art's plants are deeper and warmer than the pack's palette: tints (linear multipliers; they keep the emissive)
TINT = {'olive': [0.95, 0.82, 0.75, 1], 'Orange': [1.0, 0.62, 0.5, 1], 'Red': [1.0, 0.7, 0.7, 1]}
def tint_of(model):
    if 'Plant' not in model and 'Tree' not in model: return None
    if 'Tentacles' in model: return [1.0, 0.5, 0.5, 1]
    return TINT['Orange'] if model.endswith('_Orange') else TINT['Red'] if model.endswith('_Red') else TINT['olive']
# left of the turbine
put(T2, 46, 582, 528, 37, yaw=20)
put('SM_Env_Plant_Tentacles_02_Red', 90, 572, 515, yaw=200)
put('SM_Env_Plant_Tentacles_01_Red', 124, 566, 487, yaw=60)
put(T1, 100, 584, 545, 35, yaw=140)
put(T2 + '_Orange', 123, 589, 525, 42, yaw=-30)
put(T2, 189, 605, 549, 44, yaw=10)
put(T1, 262, 615, 558, 55, yaw=80)
put(T2, 287, 608, 550, 30, yaw=-20)
# in front of the pod
put(T3, 348, 579, 527, 43, yaw=0)
put(T1 + '_Orange', 376, 581, 545, 30, yaw=30)
put(T3 + '_Orange', 414, 622, 580, 36, yaw=10)
put(T2, 492, 608, 558, 31, yaw=-10)
put(T1, 628, 566, 540, 24, yaw=50)
put('SM_Env_Plant_Bulb_01_Orange', 777, 567, 492, 45, yaw=0)
# the group at the right
put('SM_Env_Plant_Spikey_01_Orange', 1183, 562.5, 462, yaw=0)
put('SM_Env_Plant_Spikey_02', 1218, 566, 492, yaw=40)
put(T3 + '_Red', 1190, 600, 505, 60, yaw=160)
put(T3 + '_Red', 1137, 608, 505, 63, yaw=-10)
put(T1, 1203, 615, 537, 64, yaw=200)
put(T2, 1243, 575, 528, 28, yaw=10)
put(T2, 1263, 592, 519, 55, yaw=-40)
# the little red one lying in the sand
put(T1 + '_Red', 987, 626, s=0.45, yaw=30, roll=105, lift=0.17)
# flower trees in the haze
put('SM_Env_Tree_Flower_01_Orange', 195, 556, 390, yaw=0)
put('SM_Env_Tree_Flower_02_Orange', 72, 550, 462, yaw=90)

# ---------------------------------------------------------------- grass (alpha-tested cards, no shadows)
GR = ['SM_Env_Grass_Clump_01', 'SM_Env_Grass_Clump_02', 'SM_Env_Grass_Clump_03']
def grass(x, yb, w, h, red=False):
    # the cards' blades fill only part of the quad, and the art's clumps are thick: two crossed clumps, scaled up
    for i in range(2):
        put(GR[RNG.randrange(3)], x + (i - 0.5) * w * 0.25, yb + i, yb - h * (1.0 if red else 1.2), w * (1.05 if red else 1.25), material='grass_red' if red else 'grass_green', castShadows=False)
for g in [(370, 586, 20, 12), (433, 600, 9, 10), (465, 608, 25, 18), (512, 598, 25, 10), (522, 596, 12, 9), (562, 587, 15, 12), (620, 583, 20, 10),
          (762, 608, 40, 30), (799, 610, 18, 20), (922, 603, 40, 30), (949, 603, 18, 18), (1060, 603, 30, 15), (1100, 600, 35, 25), (1114, 604, 12, 7)]:
    grass(*g)
for g in [(188, 660, 70, 35), (255, 640, 55, 30), (305, 636, 22, 12), (612, 615, 30, 18), (775, 620, 50, 15), (876, 610, 30, 15), (5, 640, 20, 14)]:
    grass(*g, red=True)

# ---------------------------------------------------------------- small flat rocks
SR = ['SM_Env_Sand_Rock_01', 'SM_Env_Sand_Rock_02', 'SM_Env_Sand_Rock_03', 'SM_Env_Sand_Rock_04']
for (x, yb, w) in [(15, 612, 30), (100, 612, 70), (72, 665, 95), (35, 690, 70), (250, 660, 50), (277, 680, 50), (315, 596, 25), (355, 600, 60),
                   (305, 598, 20), (465, 638, 55), (550, 630, 32), (568, 603, 45), (640, 603, 40), (718, 615, 40), (805, 632, 50), (835, 640, 70),
                   (893, 636, 25), (695, 638, 22), (1022, 625, 35), (858, 612, 30), (787, 580, 22), (895, 588, 12)]:
    m = SR[RNG.randrange(2)] if w >= 40 else SR[RNG.randrange(4)]
    put(m, x, yb, w=w)
    PROPS[-1]['scale'][1] = PROPS[-1]['scale'][0] * 1.8; PROPS[-1]['tint'] = [1.0, 0.5, 0.42, 1]

# ---------------------------------------------------------------- far rocks, mountains
# rock pillars (skirts sunk out of sight)
far('SM_Env_Rock_Pillar_03', 1126, 95, 262, 48, 5.2, f=0.10, yaw=20)
far('SM_Env_Rock_Pillar_01', 1236, 115, 322, 16, 2.0, f=0.20, yaw=0)
far('SM_Env_Rock_Pillar_01', 1067, 200, 408, 9, 2.4, f=0.22, yaw=90)
far('SM_Env_Rock_Pillar_01', 606, 260, 418, 8, 2.4, f=0.22, yaw=200)
# boulders in the haze
put('SM_Env_Cliff_Flat_03', 1190, None, d=75, s=2.9, lift=-0.5, yaw=30, roll=-16); PROPS[-1]['scale'][1] = 1.6
put('SM_Env_Cliff_Flat_01', 185, None, d=85, s=1.25, lift=1.0, yaw=10)
put('SM_Env_Cliff_Flat_02', 313, None, d=90, s=0.8, lift=0.6, yaw=70)
# mountains
far('SM_Env_MountainRange_02', 290, 300, 398, 1000, 20.0, yaw=25)
far('SM_Env_MountainRange_03', 860, 470, 368, 380, 15.5, yaw=0)
far('SM_Env_MountainRange_01', 1230, 650, 438, 520, 23.8, yaw=120)
far('SM_Env_MountainRange_01', 560, 800, 462, 600, 23.8, yaw=30)
far('SM_Env_MountainRange_03', -80, 600, 470, 420, 15.5, yaw=200)

# ---------------------------------------------------------------- the ground's tiers
# The art's ground is not one colour: lit orange in the distance, a deeper red from about row 600 towards the camera,
# and an olive-brown rise in front (its crest runs from (300, 690) to (1000, 638)). Three flat sheets, each a few cm higher.
def sheet(name, material, a, b, depth, y):
    """a flat sheet whose far edge runs through the ground points a -> b (extended), reaching `depth` m towards the camera."""
    a = np.array(a, float); b = np.array(b, float); e = (b - a); L = float(np.linalg.norm(e)); e /= L
    n = np.array([-e[2], 0, e[0]]);
    if n[2] < 0: n = -n                       # towards the camera (+Z)
    c = (a + b) / 2 + n * depth / 2
    yaw = math.degrees(math.atan2(-e[2], e[0]))
    PROPS.append(dict(mesh=name, material=material, pos=[float(c[0]), y, float(c[2])], q=quat(yaw), scale=[L, 1, depth], castShadows=False, name=name))
_a = G(-200, 601); _b = G(1500, 601); sheet('sheet', 'ground_mid', _a, _b, 40, 0.02)
_a = G(-200, 622); _b = G(330, 642); _e = (_b - _a) / np.linalg.norm(_b - _a); sheet('sheet', 'ground_left', _a, _b + _e * 8, 30, 0.03)
_a = G(300, 690); _b = G(680, 645); sheet('sheet', 'ground_near', _a, _b, 30, 0.04)
_a = G(680, 645); _b = G(1400, 630); sheet('sheet', 'ground_near', _a, _b, 30, 0.045)

# ---------------------------------------------------------------- scene
# the art's shadows run level to the right of each object, about as long as the object is tall
SUN = (0.62, -0.76, -0.05); SUN_INTENSITY = 3.4
AMBIENT = [0.46, 0.33, 0.31]
SHADOWS = {"distance": 80, "bias": 0.05, "normalBias": 0.04, "softness": 2.5, "strength": 1.0}
MATERIALS = [
    {"name": "ground", "color": [0.27, 0.04, 0.025, 1], "roughness": 0.95},   # was [0.50, 0.09, 0.04]: the art's ground 16 to 30 m out is a deep red, and the pass's haze lights the distance (out/tonefit2.py)
    {"name": "ground_mid", "color": [0.21, 0.045, 0.03, 1], "roughness": 0.95},
    {"name": "ground_left", "color": [0.10, 0.036, 0.016, 1], "roughness": 0.95},
    {"name": "ground_near", "color": [0.147, 0.063, 0.014, 1], "roughness": 0.95},
    {"name": "grass_green", "texture": "textures/Grass_01.png", "color": [0.022, 0.024, 0.008, 1], "alphaTest": True, "twoSided": True},
    {"name": "grass_red", "texture": "textures/Grass_01.png", "color": [0.09, 0.008, 0.006, 1], "alphaTest": True, "twoSided": True},
    {"name": "mast_brown", "color": [0.22, 0.11, 0.08, 1], "roughness": 0.9},
    {"name": "mast_red", "color": [0.9, 0.15, 0.05, 1], "roughness": 0.8, "emissive": [0.9, 0.15, 0.05], "emissiveIntensity": 0.6},
    {"name": "strip_glow", "color": [1.0, 0.72, 0.08, 1], "emissive": [1.0, 0.62, 0.04], "emissiveIntensity": 1.1, "unlit": True},
    {"name": "mast_light", "color": [1, 1, 1, 1], "emissive": [1.0, 0.95, 0.85], "emissiveIntensity": 2.5},
]
MESHES = [
    {"name": "ground", "primitive": "plane", "size": [4000, 4000]},
    {"name": "post", "primitive": "cylinder", "radius": 0.5, "height": 1, "segments": 6},
    {"name": "rung", "primitive": "box", "size": [1, 1, 1]},
    {"name": "sheet", "primitive": "plane", "size": [1, 1]},
]
def ALL():
    return [dict(mesh='ground', material='ground', pos=(0, 0, 0), name='Ground')] + HEROES + PROPS

if __name__ == '__main__':
    for o in HEROES + PROPS:
        print('%-36s pos %-26s dist %6.1f scale %s' % (o.get('model', o.get('mesh')), np.round(o['pos'], 2), float(np.linalg.norm(np.array(o['pos'])[[0, 2]])), np.round(o['scale'], 2)))
