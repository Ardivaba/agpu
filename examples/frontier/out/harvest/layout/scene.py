# the harvest scene's objects (exec'd by layout.py)
RNG = random.Random(4)
def world(x, d, y):
    """pixel column (at the horizon), horizontal distance, world height."""
    a = math.atan((x - W / 2) / CAM.f); return [d * math.sin(a), y, -d * math.cos(a)]
def onground(x, d, lift=0.0):
    p = world(x, d, 0); p[1] = terrain.height(p[0], p[2]) + lift; return p
def put(model, x, yb, yt=None, w=None, yaw=None, s=None, sink=0.0, d=None, pitch=0, roll=0, lift=0.0, **kw):
    """a prop whose base shows at pixel (x, yb) on the terrain (or at horizontal distance d), scaled so its top lands on
    row yt and it is w pixels wide (or by s)."""
    v, _ = load(model)
    pos = onground(x, d) if d is not None else at(x, yb)
    k = pxm(pos)
    if yb is None: yb = CAM.project(pos)[0][0][1]
    hm = float(v[:, 1].max()); wm = float((np.ptp(v[:, 0]) + np.ptp(v[:, 2])) / 2)
    sy = (yb - yt) / (hm * k) if yt is not None else (s if s is not None else 1.0)
    sxz = w / (wm * k) if w is not None else (s if (s is not None and yt is None) else sy)
    if s is not None and yt is None and w is None: sy = sxz = s
    pos[1] += lift - sink
    if yaw is None: yaw = RNG.uniform(0, 360)
    return add(model, pos, yaw, [sxz, sy, sxz], pitch, roll, **kw)
def far(model, x, d, yt, w, wm, f=0.0, yaw=0.0, yb=None, **kw):
    """a far rock: at pixel column x and distance d, its top on row yt, w pixels wide where the model is wm meters wide,
    the lowest fraction f of the model sunk (or its foot on row yb)."""
    v, _ = load(model); hm = float(v[:, 1].max())
    pos = world(x, d, 0); k = pxm(pos); g = CAM.project(pos)[0][0][1]
    if yb is None: yb = g
    sy = (yb - yt) / k / (hm * (1 - f)); sxz = w / (wm * k)
    pos[1] = -sy * hm * f - (yb - g) / k
    return add(model, pos, yaw, [sxz, sy, sxz], **kw)

# ---------------------------------------------------------------- environment (out/harvest/LOOK.md)
ENVIRONMENT = {
    "sky_top": [0.05, 0.80, 0.80], "sky_horizon": [1.0, 0.75, 0.45], "sky_ground": [0.70, 0.22, 0.08],
    "sun": {"direction": [-0.68, -0.69, 0.25], "color": [1.0, 0.78, 0.55], "intensity": 3.8, "size": 0.6, "shadows": True},
    "ambient": [0.42, 0.24, 0.20],
    "fog": {"color": [1.0, 0.55, 0.28], "density": 0.0},
    "shadows": {"distance": 60, "bias": 0.05, "normalBias": 0.04, "softness": 1.5, "strength": 1.0},
    "exposure": 1.0,
    "bloom": {"enabled": True, "intensity": 0.12, "threshold": 1.0, "knee": 0.5}}
SAND = [0.36, 0.075, 0.05, 1]
MATERIALS = [{"name": "sand", "color": SAND, "roughness": 0.95}]
MESHES = [{"name": "ground", "primitive": "plane", "size": [6000, 6000]}, {"name": "terrain", "obj": "harvest/ground/layout_terrain.obj"}]
# ground, far slabs and mountains cast no shadows: they would share the shadow map with the figures and thin theirs out
OBJS.append(dict(mesh='ground', material='sand', pos=[0, -0.06, 0], q=(0, 0, 0, 1), scale=1.0, name='Ground', castShadows=False))
OBJS.append(dict(mesh='terrain', material='sand', pos=[0, 0, 0], q=(0, 0, 0, 1), scale=1.0, name='Dunes', castShadows=False))

# ---------------------------------------------------------------- the crawler
cx, cd, cyaw, cyb, cpitch, croll = P.CRAWLER
CPOS = world(cx, cd, cyb + P.EYE)
for part in ('Body_', 'Spikes_', 'Track_01_'):
    add(find('SM_Veh_Harvester_01_' + part), CPOS, cyaw, 1.0, cpitch, croll, group='crawler', name='Crawler ' + part.strip('_').lower())

# ---------------------------------------------------------------- the five figures
FIGMODEL = {'mech': 'CHR_Mech_Carrier', 'woman': 'CHR_Scout_Rock', 'digger': 'CHR_Digger_Shovel', 'blower': 'CHR_Robot_Blower', 'alien': 'CHR_Alien_Crouch'}
for n_, (x, d, yaw, yb, s) in P.FIG.items():
    add(FIGMODEL[n_], world(x, d, yb + P.EYE), yaw, s, P.FIG_PITCH.get(n_, 0.0), group=n_)

# ---------------------------------------------------------------- truck, balloon
x, d, yaw, yb = P.TRUCK; add(find('SM_Veh_Transport_02_'), world(x, d, yb + P.EYE), yaw, 1.0, group='truck')
BAL = atdepth(*P.BALLOON[:3])
add('SM_Prop_Weather_Balloon_01', BAL, P.BALLOON[3], P.BALLOON[4], group='balloon'); add('SM_Prop_Weather_Balloon_Base_01', BAL, P.BALLOON[3], P.BALLOON[4], group='balloon')

# ---------------------------------------------------------------- rocks
ROCK = [0.95, 0.6, 0.5, 1]
far('SM_Env_Rock_Pillar_05', 792, 150, 308, 13, 4.0, f=0.12, yaw=30, yb=402, tint=ROCK, name='Spire')
# a low angular slab left of the truck, a larger slab group behind and right of it out to the frame's edge, a dark rock at the far left
SLAB = [0.8, 0.6, 0.52, 1]
o = put('SM_Env_Rock_Flat_03', 935, None, d=95, s=2.4, lift=0.6, yaw=20, roll=-28, pitch=10, castShadows=False, tint=SLAB); o['scale'][1] = 3.0
o = put('SM_Env_Rock_Flat_05', 1215, None, d=110, s=3.2, lift=0.5, yaw=70, roll=20, castShadows=False, tint=SLAB); o['scale'][1] = 4.5
o = put('SM_Env_Rock_Flat_02', 1275, None, d=95, s=2.6, lift=0.3, yaw=130, roll=-14, pitch=8, castShadows=False, tint=SLAB); o['scale'][1] = 4.0
o = put('SM_Env_Rock_Flat_06', 1150, None, d=125, s=3.0, lift=0.4, yaw=10, roll=12, castShadows=False, tint=SLAB); o['scale'][1] = 3.0
put('SM_Env_Cliff_Flat_02', 838, None, d=110, s=0.9, lift=0.2, yaw=10, roll=-10, castShadows=False, tint=SLAB)
put('SM_Env_Cliff_Flat_01', 10, None, d=48, s=0.3, lift=0.2, yaw=40, roll=14, castShadows=False, tint=[0.45, 0.25, 0.22, 1])
for (x, yb, w) in [(598, 561, 9), (652, 573, 12), (668, 569, 8), (690, 578, 10), (640, 581, 7), (1120, 598, 9)]:
    o = put('SM_Env_Sand_Rock_0%d' % RNG.randint(1, 4), x, yb, w=w); o['scale'][1] = o['scale'][0]; o['tint'] = [0.5, 0.2, 0.15, 1]

# ---------------------------------------------------------------- horizon (far enough that walking barely moves it)
MT = [0.85, 0.55, 0.45, 1]
far('SM_Env_MountainRange_03', 1155, 1100, 243, 520, 15.5, yaw=40, castShadows=False, tint=MT, name='Mountain')
far('SM_Env_MountainRange_01', 1010, 1300, 330, 420, 23.8, yaw=100, castShadows=False, tint=MT)
far('SM_Env_SandDunes_02', 40, 900, 250, 520, 78.0, yaw=20, castShadows=False, tint=MT, name='Left ridge')
far('SM_Env_SandDunes_01', 1330, 700, 340, 380, 72.5, yaw=0, castShadows=False, tint=MT)
far('SM_Env_SandDunes_03', 620, 1000, 372, 700, 116.0, yaw=0, castShadows=False, tint=MT)
