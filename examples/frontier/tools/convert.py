# Converts the POLYGON Sci-Fi Frontier FBX models the Frontier scene uses into GLB files the A&GPU scene loader reads.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --python examples/frontier/tools/convert.py -- [options] [model ...]
#
#   --pack DIR       the source pack (default: $FRONTIER_PACK, else ~/Downloads/POLYGON_Sci_Fi_Frontier_SourceFiles_v1)
#   --emissive F     strength the emissive map is multiplied by (default 3)
#   --out DIR        the models folder to write (default: ../models next to this script)
#   --list FILE      a JSON file { "whole": [...], "parts": {...}, "variants": {...} } that replaces the lists below
#                    (examples/frontier-outpost/tools/models.json converts that scene's extra models with this script)
#   model ...        only these output names (default: every model of MODELS below)
#
# Writes ../models/<name>.glb, ../models/textures/* (only the textures the models reference) and ../models/models.json
# (bounding boxes, triangle counts and materials: tools/make_manifest.py and tools/contact_sheet.py read it).
#
# What a GLB is: one mesh node with an identity transform, every part of the FBX joined and baked to meters, +Y up
# (glTF), the pack's authored origin kept (ground level under the model). One primitive per material. Textures are
# NOT embedded: materials point at textures/<file> next to the GLB, so every model shares one copy of the atlas (the
# loader keys an external image by its path). Materials are rebuilt from MaterialList_PolygonSciFiFrontier.txt, because
# the material names inside the FBX files (MAT_01A22, lambert1705, ...) mean nothing.
#
# Plants: every SM_Env plant takes its colours from one 88 x 244 px block of swatches in the 4096 px atlas (4 columns
# x 3 shades), far too small once the runtime has resampled the atlas to 1024 px and mipped it. The block is cut out of
# the atlases 01_A, 01_B and 01_C (olive, red and orange plants: the key art uses all three) into one small texture,
# textures/Plants_Palette.png (+ _Emissive), and each plant is written three times with its UVs moved into the block
# of its colourway: <name>.glb (olive), <name>_Red.glb, <name>_Orange.glb.
#
# Runs with Blender 4.1 (bpy); no other dependency.

import bpy, bmesh, sys, os, re, json, struct, shutil, fnmatch
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "models"))
TEX_DIR = "textures"

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
PACK = os.environ.get("FRONTIER_PACK", os.path.expanduser("~/Downloads/POLYGON_Sci_Fi_Frontier_SourceFiles_v1"))
EMISSIVE = 3.0
DERIVE_EMISSIVE = True
only = []
LIST = None
i = 0
while i < len(argv):
    if argv[i] == "--pack": PACK = argv[i + 1]; i += 2
    elif argv[i] == "--out": OUT = os.path.abspath(argv[i + 1]); i += 2
    elif argv[i] == "--list": LIST = argv[i + 1]; i += 2
    elif argv[i] == "--emissive": EMISSIVE = float(argv[i + 1]); i += 2
    else: only.append(argv[i]); i += 1

# ---------------------------------------------------------------- which models

# Whole FBX files, by pattern. Output name = FBX name.
WHOLE = [
    # buildings
    "SM_Bld_Tent_0?", "SM_Bld_Tent_0?_Insert*", "SM_Bld_Tower_0?", "SM_Bld_Tower_01_Insert_01",
    "SM_Bld_Pod_0?", "SM_Bld_Pod_0?_Insert_01", "SM_Bld_House_01", "SM_Bld_WaterTower_01", "SM_Bld_Charging_Station_01",
    "SM_Bld_Pad_01", "SM_Bld_Plinth_0?", "SM_Bld_Plinth_Octagonal_01",
    # vehicles
    "SM_Veh_Bike_0?", "SM_Veh_Tractor_01", "SM_Veh_Transport_02",
    # environment
    "SM_Env_Plant*", "SM_Env_Tree_*", "SM_Env_MushTree_*", "SM_Env_TentaclePlant_*", "SM_Env_Growth_*",
    "SM_Env_Grass_Clump_*", "SM_Env_Clover_01", "SM_Env_Stump_0?",
    "SM_Env_Rock_*", "SM_Env_Sand_Rock_*", "SM_Env_Cliff_*", "SM_Env_MountainRange_*", "SM_Env_SandDunes_*",
    # props
    "SM_Prop_Windmill_01", "SM_Prop_Fabric_0?", "SM_Prop_Antenna_01", "SM_Prop_Generator_01", "SM_Prop_Battery_Charger_01",
    "SM_Prop_Console_0?", "SM_Prop_Container_0?", "SM_Prop_Crate_0?", "SM_Prop_Cylinder_01", "SM_Prop_Fuel_Tank_0?",
    "SM_Prop_Fuel_Pump_0?", "SM_Prop_Ground_Pump_01", "SM_Prop_Power_Pole_0?", "SM_Prop_Tether_Pole_01",
    "SM_Prop_Cable_Stand_01", "SM_Prop_Solar_Panel_0?", "SM_Prop_Silo_0?", "SM_Prop_Lamp_0?", "SM_Prop_Light_01",
    "SM_Prop_Spot_Light_01", "SM_Prop_Satellite_Probe_01", "SM_Prop_Weather_Balloon_01", "SM_Prop_Weather_Balloon_Base_01",
    "SM_Prop_Sentry_Platform_0?", "SM_Prop_Pipe_Junction_01", "SM_Prop_Irrigator_0?", "SM_Prop_Rubbish_Cloth_0?",
    "SM_Prop_Rubbish_Pile_0?", "SM_Prop_Tire_01", "SM_Prop_Small_Alien_01", "SM_Prop_Transport_Tub_01",
]

# Parts of an FBX as their own file: output name -> (fbx, object names kept, pivot).
# pivot "hub": the origin moves to the centroid of the part (the rotation centre of a three-bladed propeller), so the
# part can be spun about its local Z axis; the offset is recorded in models.json ("pivot").
PARTS = {
    "SM_Prop_Windmill_01_Mast": ("SM_Prop_Windmill_01", ["SM_Prop_Windmill_01", "SM_Prop_Windmill_01_Struct_01"], None),
    "SM_Prop_Windmill_01_Propeller": ("SM_Prop_Windmill_01", ["SM_Prop_Windmill_01_Propeller_01"], "hub"),
}

# The same model with another colourway of the atlas (Textures/Alts): output name -> (job it repeats, atlas).
# The key art mixes colourways: most hardware is 01_A (orange and tan), the A-frame pod is 01_B (olive green pipe,
# stripes and console), the wind turbine 04_C (rust blades, purple cables); the bike is closest in 04_C.
VARIANTS = {
    "SM_Bld_Pod_01_Alt01B": ("SM_Bld_Pod_01", "01_B"),
    "SM_Prop_Windmill_01_Alt04C": ("SM_Prop_Windmill_01", "04_C"),
    "SM_Prop_Windmill_01_Mast_Alt04C": ("SM_Prop_Windmill_01_Mast", "04_C"),
    "SM_Prop_Windmill_01_Propeller_Alt04C": ("SM_Prop_Windmill_01_Propeller", "04_C"),
    "SM_Veh_Bike_01_Alt04C": ("SM_Veh_Bike_01", "04_C"),
}

MIXES = {}   # composed colourways, from the list file: see mixed_atlas()
if LIST:
    _l = json.load(open(LIST))
    WHOLE = _l.get("whole", [])
    PARTS = {k: tuple(v) for k, v in _l.get("parts", {}).items()}
    VARIANTS = {k: tuple(v) for k, v in _l.get("variants", {}).items()}
    MIXES = _l.get("mixes", {})

# ---------------------------------------------------------------- materials

# Slot name of the material list -> how the GLB material is written.
#   atlas:     the palette/decal atlas + its emissive map (PolygonSciFiFrontier_0N_X)
#   image:     one base colour texture
#   triplanar: Unity blends a top and a side texture by the world normal; here faces are split into a "top" and a
#              "side" primitive by their normal and given box-projected UVs (TRIPLANAR_TILE meters per repeat)
#   cutout:    alpha-tested cards (the texture is a white shape with an alpha mask, tinted by the material colour)
#   glass:     the loader has no translucent glTF materials: written as an opaque dark pane
# linear skin tones of the posed characters (tools/characters.py): a material named <atlas material><suffix>
SKINS = {"_Skin": [0.60, 0.31, 0.19], "_SkinGrey": [0.33, 0.31, 0.27], "_SkinBrown": [0.36, 0.21, 0.13], "_HairDark": [0.035, 0.028, 0.025], "_SkinPale": [0.78, 0.70, 0.60], "_SkinLight": [1.0, 0.94, 0.84]}
SKIN = SKINS["_Skin"]
TRIPLANAR_TILE = 6.0
TRIPLANAR_TOP_NY = 0.6
TRIPLANAR = {
    "Triplanar_Sand_Orange_01": ("Ground/Sand_Orange_01.png", "Ground/Rock_Wall_01.png"),
    # the pack's rocks default to a green top (Grass_02 over Rock_Wall_02); the key art uses the orange desert set
    "Triplanar_Grass_02": ("Ground/Sand_Orange_01.png", "Ground/Rock_Wall_01.png"),
    "Triplanar_Sand_02": ("Ground/Sand_01.png", "Ground/Rock_Wall_01.png"),
    "Triplanar_Red_01": ("Ground/Sand_Orange_01.png", "Ground/Dirt_Red_01.png"),   # red mesas: red sides instead of brown rock
    "Triplanar_Mesa_01": ("Ground/Sand_Orange_01.png", "Ground/Sand_Orange_02.png"),   # town: orange-red rock on every face, red without an entity tint
    # town, round two: ledges (faces that look up) a strong red-orange, walls a deeper maroon red: (top, side, top gain, side gain)
    "Triplanar_Mesa_02": ("Ground/Sand_Orange_01.png", "Ground/Sand_Orange_02.png", [1.7, 3.8, 3.2], [1.6, 3.3, 4.2]),   # round four: salmon-orange under the warm ambient
}
IMAGE = {
    "Brick_Bottom_01": "Buildings/Brick_Bottom_01.png",
    "Brick_Top_01": "Buildings/Brick_Top_01.png",
    "Tracks_01": "Misc/Track_01.png",
    "Poster_01": "Posters/Poster_01.png",   # the four poster cards share one sheet
    "Screen_01": "Screens/Screen_01.png",
    **{"Screen_%02d" % k: "Screens/Screen_%02d.png" % k for k in range(2, 12)},
    "Poster_02": "Posters/Poster_02.png", "Poster_03": "Posters/Poster_03.png", "Poster_04": "Posters/Poster_04.png",
    "Poster_05": "Posters/Poster_05.png", "Poster_06": "Posters/Poster_06.png",   # the other poster sheets, by "slot:Poster_0N"
}
CUTOUT = {
    "Grass_01": ("Plants/Grass_01_TGA.tga", "Grass_01.png"),
    "Clover_01": ("Plants/Clover_01_TGA.tga", "Clover_01.png"),
}
GLASS = {"Glass_01", "Generic_Glass"}
# paint for the plaster (brick) materials, which Unity tints by material colour: a variant "03_B/Yellow" uses atlas 03_B
# and paints the plaster Yellow (linear colour)
PAINT = {"Yellow": [1.75, 1.08, 0.13], "Cream": [0.9, 0.8, 0.62], "Panel": [0.62, 0.2, 0.075]}
FLAT = {"Flat_Green": [0.22, 0.52, 0.06], "Flat_Dark": [0.03, 0.035, 0.04], "Flat_Tan": [0.58, 0.46, 0.33], "Flat_White": [0.62, 0.6, 0.55]}   # untextured accents (linear colour)

# the plant swatch block in the 4096 px atlas (x0, y0, x1, y1; y from the top), and the colourways cut from the atlases
PLANT_BLOCK = (785, 2820, 873, 3064)
PLANT_WAYS = [("", "Olive", "01_A"), ("_Red", "Red", "01_B"), ("_Orange", "Orange", "01_C")]
PLANT_EMISSIVE = 1.0   # the glowing tips: weaker than the lamps of the hardware

def atlas_of(slot):
    if slot == "Lit": return "01_A"   # an untextured Unity default on a few sub-parts: the atlas, like the rest of the model
    m = re.match(r"PolygonSciFiFrontier_(0\d_[A-Z])", slot)
    return m.group(1) if m else None

def parse_material_list():
    """prefab -> mesh -> [slot, ...] in submesh order"""
    out, pre, mesh = {}, None, None
    with open(os.path.join(PACK, "MaterialList_PolygonSciFiFrontier.txt"), encoding="utf-8", errors="replace") as f:
        for line in f:
            m = re.match(r"Prefab Name: (\S+)", line)
            if m: pre = m.group(1); out[pre] = {}; continue
            m = re.match(r"\s+Mesh Name: (\S+)", line)
            if m and pre: mesh = m.group(1); out[pre][mesh] = []; continue
            m = re.match(r"\s+Slot: (\S+)", line)
            if m and pre and mesh: out[pre][mesh].append(m.group(1))
    return out

MATLIST = parse_material_list()
used_textures = {}   # file name in textures/ -> source path in the pack (or a (tga, png) conversion)

def tex(src_rel, name=None):
    name = name or os.path.basename(src_rel)
    used_textures[name] = os.path.join(PACK, "Textures", src_rel)
    return TEX_DIR + "/" + name

def gltf_material(name, textures):
    """the glTF material of a slot name (as renamed by this script); textures: uri list being built"""
    def t(uri):
        if uri not in textures: textures.append(uri)
        return {"index": textures.index(uri)}
    full = name
    gain = [1.0, 1.0, 1.0]
    g = re.search(r"~([\d.]+),([\d.]+),([\d.]+)", name)   # "~r,g,b": a gain on the base colour (a brighter re-bake of a model)
    if g: gain = [float(g.group(k)) for k in (1, 2, 3)]; name = name.replace(g.group(0), "")
    m = {"name": full, "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0.0, "roughnessFactor": 0.85}}
    pbr = m["pbrMetallicRoughness"]
    base = name[:-4] if name.endswith("_Top") else name[:-5] if name.endswith("_Side") else name
    for suffix, tint in SKINS.items():   # characters: the atlas leaves skin white and Unity tints it through a mask; here by factor
        if name.endswith(suffix): pbr["baseColorFactor"] = tint + [1]
    if name.startswith("Plants_"):
        used_textures["Plants_Palette.png"] = ("plants", "Alts/PolygonSciFiFrontier_%s.png")
        used_textures["Plants_Palette_Emissive.png"] = ("plants", "Emissive/PolygonSciFiFrontier_%s_Emissive.png")
        pbr["baseColorTexture"] = t(TEX_DIR + "/Plants_Palette.png")
        pbr["roughnessFactor"] = 0.9
        m["emissiveTexture"] = t(TEX_DIR + "/Plants_Palette_Emissive.png")
        m["emissiveFactor"] = [1, 1, 1]
        m["extensions"] = {"KHR_materials_emissive_strength": {"emissiveStrength": PLANT_EMISSIVE}}
    elif atlas_of(name):
        a = atlas_of(name)
        if a in MIXES:   # an atlas composed of the pack's colourways (see mixed_atlas): written into textures/, with its emissive map
            used_textures["PolygonSciFiFrontier_%s.png" % a] = ("mix", a, False)
            used_textures["PolygonSciFiFrontier_%s_Emissive.png" % a] = ("mix", a, True)
            pbr["baseColorTexture"] = t(TEX_DIR + "/PolygonSciFiFrontier_%s.png" % a)
        else: pbr["baseColorTexture"] = t(tex("Alts/PolygonSciFiFrontier_%s.png" % a))
        em = "Emissive/PolygonSciFiFrontier_%s_Emissive.png" % a
        if a in MIXES:
            m["emissiveTexture"] = t(TEX_DIR + "/PolygonSciFiFrontier_%s_Emissive.png" % a)
            m["emissiveFactor"] = [1, 1, 1]
            m["extensions"] = {"KHR_materials_emissive_strength": {"emissiveStrength": EMISSIVE}}
        elif not os.path.exists(os.path.join(PACK, "Textures", em)) and DERIVE_EMISSIVE:
            # the 05 colourways ship no emissive map: the lamps of 01_A, in this atlas's own colours (see derived_emissive)
            used_textures["PolygonSciFiFrontier_%s_Emissive.png" % a] = ("derived", a)
            m["emissiveTexture"] = t(TEX_DIR + "/PolygonSciFiFrontier_%s_Emissive.png" % a)
            m["emissiveFactor"] = [1, 1, 1]
            m["extensions"] = {"KHR_materials_emissive_strength": {"emissiveStrength": EMISSIVE}}
        elif os.path.exists(os.path.join(PACK, "Textures", em)):
            m["emissiveTexture"] = t(tex(em))
            m["emissiveFactor"] = [1, 1, 1]
            m["extensions"] = {"KHR_materials_emissive_strength": {"emissiveStrength": EMISSIVE}}
    elif name.split("@")[0] in IMAGE:   # "Brick_Bottom_01@Yellow": the plaster texture times a paint colour
        pbr["baseColorTexture"] = t(tex(IMAGE[name.split("@")[0]]))
        if "@" in name: pbr["baseColorFactor"] = PAINT[name.split("@")[1]] + [1]
        if name.startswith("Screen_"):   # screens glow with their own picture
            m["emissiveTexture"] = t(tex(IMAGE[name])); m["emissiveFactor"] = [1, 1, 1]
            m["extensions"] = {"KHR_materials_emissive_strength": {"emissiveStrength": EMISSIVE * 3}}   # the pictures are dark green
    elif base in TRIPLANAR:
        top, side, *fg = TRIPLANAR[base]
        pbr["baseColorTexture"] = t(tex(top if name.endswith("_Top") else side))
        if fg: gain = [gain[k] * fg[0 if name.endswith("_Top") else 1][k] for k in range(3)]   # a paint of its own for ledges and for faces
        pbr["roughnessFactor"] = 0.95
    elif name in CUTOUT:
        src, png = CUTOUT[name]
        pbr["baseColorTexture"] = t(tex(src, png))
        m["alphaMode"] = "MASK"; m["alphaCutoff"] = 0.5; m["doubleSided"] = True
    elif name in FLAT:
        pbr["baseColorFactor"] = FLAT[name] + [1]; pbr["roughnessFactor"] = 0.7
    elif name in GLASS:
        pbr["baseColorFactor"] = [0.03, 0.05, 0.06, 1]; pbr["roughnessFactor"] = 0.15
    else:
        print("WARNING: unknown material slot '%s': left untextured" % name)
    pbr["baseColorFactor"] = [round(pbr["baseColorFactor"][k] * gain[k], 4) for k in range(3)] + [pbr["baseColorFactor"][3]]
    return m

def patch_glb(path):
    """replace the exporter's placeholder materials by the real ones (external texture URIs)"""
    data = open(path, "rb").read()
    clen, _ = struct.unpack("<II", data[12:20])
    js = json.loads(data[20:20 + clen])
    rest = data[20 + clen:]
    uris = []
    js["materials"] = [gltf_material(m["name"], uris) for m in js.get("materials", [])]
    for m in js["materials"]:
        if m["name"] == "Lit": m["name"] = "PolygonSciFiFrontier_01_A_Lit"
    for k in ("images", "textures", "samplers"): js.pop(k, None)
    if uris:
        js["samplers"] = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]
        js["images"] = [{"uri": u} for u in uris]
        js["textures"] = [{"sampler": 0, "source": k} for k in range(len(uris))]
    if any("extensions" in m for m in js["materials"]): js["extensionsUsed"] = ["KHR_materials_emissive_strength"]
    else: js.pop("extensionsUsed", None)
    js["asset"]["generator"] = "frontier/tools/convert.py (Blender %s)" % bpy.app.version_string
    out = json.dumps(js, separators=(",", ":")).encode()
    out += b" " * (-len(out) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(out) + len(rest)))
        f.write(struct.pack("<II", len(out), 0x4E4F534A))
        f.write(out)
        f.write(rest)
    return js

# ---------------------------------------------------------------- conversion

def material(name):
    return bpy.data.materials.get(name) or bpy.data.materials.new(name)

def triplanar(me):
    """split the faces of every triplanar slot into top/side slots and write box-projected UVs (Blender space, Z up)"""
    slots = [m.name for m in me.materials]
    plain = lambda n: re.sub(r"~[\d.,]+", "", n or "")
    if not any(plain(s) in TRIPLANAR for s in slots): return
    index = {}
    def slot(name):
        if name not in index:
            if name not in [m.name for m in me.materials]: me.materials.append(material(name))
            index[name] = [m.name for m in me.materials].index(name)
        return index[name]
    bm = bmesh.new(); bm.from_mesh(me)
    uv = bm.loops.layers.uv.verify()
    s = 1.0 / TRIPLANAR_TILE
    for f in bm.faces:
        name = slots[f.material_index] if f.material_index < len(slots) else None
        if plain(name) not in TRIPLANAR: continue
        n = f.normal
        top = n.z > TRIPLANAR_TOP_NY
        f.material_index = slot(name + ("_Top" if top else "_Side"))
        for l in f.loops:
            p = l.vert.co
            l[uv].uv = (p.x * s, p.y * s) if top else (p.y * s, p.z * s) if abs(n.x) > abs(n.y) else (p.x * s, p.z * s)
    bm.to_mesh(me); bm.free()

def convert(name, fbx, keep=None, pivot=None, atlas=None, xform=None):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=os.path.join(PACK, "FBX", fbx + ".fbx"))
    slots_of = MATLIST.get(fbx, {})
    objs = []
    paint = gain = None
    gains = {}; remap = {}
    if atlas and "|" in atlas:   # "03_A~1.3,1,0.8|Brick~1.05,0.85,0.7": after the "|", gains for the slots whose name starts with the prefix
        atlas, *more = atlas.split("|")
        gains = dict(x.split("~") for x in more if "~" in x)
        remap = dict(x.split("=") for x in more if "=" in x)   # "|Generic_Glass=Flat_White": that slot as another material
    if atlas and "~" in atlas: atlas, gain = atlas.split("~")      # "01_B~1.4,1.35,1.25": colourway and a gain on every material
    if atlas and "/" in atlas: atlas, paint = atlas.split("/")
    atlas = atlas or None
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH" or (keep and o.name not in keep): continue
        slots = slots_of.get(o.name)
        if slots is None:
            print("WARNING: %s: mesh '%s' is not in the material list" % (fbx, o.name))
            slots = []
        o.data = o.data.copy()
        for k, ms in enumerate(o.material_slots):
            slot = slots[k] if k < len(slots) else slots[-1] if slots else "PolygonSciFiFrontier_01_A"
            if atlas and atlas.startswith("slot:"): slot = atlas[5:]   # "slot:NAME": another material kind for the whole model
            elif atlas and slot == "PolygonSciFiFrontier_01_A": slot = "PolygonSciFiFrontier_" + atlas
            if paint and slot in IMAGE: slot = slot + "@" + paint
            if slot in remap: slot = remap[slot]
            own = [g for pre, g in gains.items() if slot.startswith(pre)]
            if own: slot = slot + "~" + own[0]
            elif gain: slot = slot + "~" + gain
            ms.material = material(slot)
        me = o.data
        while len(me.uv_layers) > 1: me.uv_layers.remove(me.uv_layers[-1])   # lightmap UVs
        while me.color_attributes: me.color_attributes.remove(me.color_attributes[0])
        objs.append(o)
    if not objs: raise RuntimeError("%s: no meshes" % name)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[-1]
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if xform and xform.get("pose"):
        # a pose of single objects of the FBX before they are joined (a crane's boom raised, a cable shortened), in the
        # GLB's axes: {"object name": {"pivot": [x, y, z], "rot": [[axis, deg], ...], "scale": [x, y, z], "move": [x, y, z]}}
        # (scale and rotation about the pivot, then the move). The pack's FBX files carry no pivots: they are measured.
        import math
        from mathutils import Matrix
        axb = {"x": Vector((1, 0, 0)), "y": Vector((0, 0, 1)), "z": Vector((0, -1, 0))}
        gb = lambda v: Vector((v[0], -v[2], v[1]))
        for o in objs:
            ps = xform["pose"].get(o.name)
            if not ps: continue
            R = Matrix.Identity(4)
            for a_, deg in ps.get("rot", []): R = Matrix.Rotation(math.radians(deg), 4, axb[a_]) @ R
            sc = ps.get("scale", [1, 1, 1])
            piv = gb(ps.get("pivot", [0, 0, 0]))
            o.data.transform(Matrix.Translation(gb(ps.get("move", [0, 0, 0]))) @ Matrix.Translation(piv) @ R @ Matrix.Diagonal((sc[0], sc[2], sc[1], 1.0)) @ Matrix.Translation(-piv))
    if len(objs) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name; o.data.name = name
    me = o.data
    triplanar(me)
    if xform and ("rot" in xform or "scale" in xform or "centre" in xform):   # a baked pose of the whole model: {"rot": [[axis, deg], ...], "scale": [x, y, z]} in the GLB's axes, then grounded
        import math
        from mathutils import Matrix
        ax = {"x": Vector((1, 0, 0)), "y": Vector((0, 0, 1)), "z": Vector((0, -1, 0))}
        M = Matrix.Identity(4)
        for a, deg in xform.get("rot", []): M = Matrix.Rotation(math.radians(deg), 4, ax[a]) @ M
        sc = xform.get("scale", [1, 1, 1])
        me.transform(Matrix.Diagonal((sc[0], sc[2], sc[1], 1.0)) @ M)
        lo = min(v.co.z for v in me.vertices)
        cx = sum(v.co.x for v in me.vertices) / len(me.vertices); cy = sum(v.co.y for v in me.vertices) / len(me.vertices)
        me.transform(Matrix.Translation((-cx if xform.get("centre") else 0, -cy if xform.get("centre") else 0, -lo)))
    if xform and xform.get("band"):
        # a painted band: {"slot": prefix, "below": height in m, "to": material}: the faces of that slot are cut at the height and
        # the part under it gets the other material (the shop's lower wall as brown panels: "Brick_Bottom_01@Panel")
        bd = xform["band"]
        idx = [k for k, m in enumerate(me.materials) if m.name.startswith(bd["slot"])]
        if bd["to"] not in [m.name for m in me.materials]: me.materials.append(material(bd["to"]))
        to = [m.name for m in me.materials].index(bd["to"])
        bm = bmesh.new(); bm.from_mesh(me)
        faces = [f for f in bm.faces if f.material_index in idx]
        geom = faces + list({e for f in faces for e in f.edges}) + list({v for f in faces for v in f.verts})
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, bd["below"]), plane_no=(0, 0, 1), clear_inner=False, clear_outer=False)
        for f in bm.faces:
            if f.material_index in idx and f.calc_center_median().z < bd["below"]: f.material_index = to
        bm.to_mesh(me); bm.free(); me.update()
    if xform and xform.get("cluster"):
        # the model repeated as one mesh: [[x, z, yaw deg, scale xz, scale y], ...] in the GLB's axes (a cluster of canisters)
        import math
        from mathutils import Matrix
        bm = bmesh.new(); src = bmesh.new(); src.from_mesh(me)
        for cx, cz, yaw, sxz, sy in xform["cluster"]:
            tmp = bpy.data.meshes.new("tmp"); src.to_mesh(tmp)
            tmp.transform(Matrix.Translation((cx, -cz, 0)) @ Matrix.Rotation(math.radians(yaw), 4, "Z") @ Matrix.Diagonal((sxz, sxz, sy, 1.0)))
            bm.from_mesh(tmp); bpy.data.meshes.remove(tmp)
        bm.to_mesh(me); bm.free(); src.free(); me.update()
    off = Vector((0, 0, 0))
    if pivot == "hub":
        off = sum((v.co for v in me.vertices), Vector()) / len(me.vertices)
        for v in me.vertices: v.co -= off
    for other in list(bpy.context.scene.objects):
        if other != o: bpy.data.objects.remove(other)
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True)
    if is_plant(me):
        base = [tuple(l.uv) for l in me.uv_layers[0].data]
        x0, y0, x1, y1 = PLANT_BLOCK
        infos = []
        for k, (suffix, way, _) in enumerate(PLANT_WAYS):
            for l, (u, v) in zip(me.uv_layers[0].data, base):   # Blender v is from the bottom, the block from the top
                l.uv = (((u * 4096 - x0) / (x1 - x0) + k) / len(PLANT_WAYS), 1.0 - ((1.0 - v) * 4096 - y0) / (y1 - y0))
            me.materials[0] = material("Plants_" + way)
            o.name = name + suffix; me.name = name + suffix
            info = export(o, name + suffix, fbx, keep, pivot, off)
            info["colourway"] = way.lower()
            infos.append(info)
        return infos
    return [export(o, name, fbx, keep, pivot, off, atlas)]

def is_plant(me):
    """one atlas material, every UV inside the plant swatch block"""
    if len(me.materials) != 1 or me.materials[0].name != "PolygonSciFiFrontier_01_A": return False
    x0, y0, x1, y1 = PLANT_BLOCK
    for l in me.uv_layers[0].data:
        u, v = l.uv[0] * 4096, (1.0 - l.uv[1]) * 4096
        if not (x0 <= u <= x1 and y0 <= v <= y1): return False
    return True

def export(o, name, fbx, keep, pivot, off, atlas=None):
    me = o.data
    path = os.path.join(OUT, name + ".glb")
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
                              export_image_format="NONE", export_animations=False, export_skins=False,
                              export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    js = patch_glb(path)
    # numbers for the manifest, in glTF space (x, y up, z): Blender (x, y, z) -> (x, z, -y)
    g = lambda v: [round(v.x, 3), round(v.z, 3), round(-v.y, 3)]
    xs = [v.co for v in me.vertices]
    mn = Vector((min(v.x for v in xs), min(v.y for v in xs), min(v.z for v in xs)))
    mx = Vector((max(v.x for v in xs), max(v.y for v in xs), max(v.z for v in xs)))
    me.calc_loop_triangles()
    info = {"name": name, "file": name + ".glb", "source": "FBX/%s.fbx" % fbx,
            "min": [round(mn.x, 3), round(mn.z, 3), round(-mx.y, 3)], "max": [round(mx.x, 3), round(mx.z, 3), round(-mn.y, 3)],
            "size": [round(mx.x - mn.x, 3), round(mx.z - mn.z, 3), round(mx.y - mn.y, 3)],
            "triangles": len(me.loop_triangles), "materials": [m["name"] for m in js["materials"]],
            "textures": [im["uri"] for im in js.get("images", [])], "bytes": os.path.getsize(path)}
    if atlas: info["atlas"] = atlas
    if keep: info["parts"] = keep
    if pivot: info["pivot"] = g(off)
    return info

def read_pixels(src):
    """an image file as (h, w, 4) uint8, top row first"""
    import numpy as np
    img = bpy.data.images.load(src)
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return (px.reshape(h, w, 4)[::-1] * 255.0 + 0.5).astype(np.uint8)

def write_png(dst, rgba):
    """(h, w, 4) uint8 as an RGBA PNG (written by hand: image.save() is unreliable in background mode)"""
    import numpy as np, zlib
    h, w = rgba.shape[:2]
    rows = rgba.reshape(h, w * 4)
    raw = np.concatenate([np.zeros((h, 1), np.uint8), rows], axis=1).tobytes()
    def chunk(tag, data): return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff)
    with open(dst, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) +
                chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))

def plant_palette(pattern):
    """the plant swatch block of every colourway side by side, 4x (nearest)"""
    import numpy as np
    x0, y0, x1, y1 = PLANT_BLOCK
    blocks = []
    for _, _, atlas in PLANT_WAYS:
        px = read_pixels(os.path.join(PACK, "Textures", pattern % atlas))
        if px.shape[0] != 4096: raise RuntimeError("the plant block is measured in a 4096 px atlas")
        blocks.append(px[y0:y1, x0:x1])
    img = np.concatenate(blocks, axis=1)
    img[..., 3] = 255
    return np.ascontiguousarray(img.repeat(4, axis=0).repeat(4, axis=1))

def derived_emissive(atlas):
    """an emissive map for a colourway that has none: the atlas's colours where the 01_A emissive map is lit"""
    import numpy as np
    mask = read_pixels(os.path.join(PACK, "Textures", "Emissive/PolygonSciFiFrontier_01_A_Emissive.png"))
    col = read_pixels(os.path.join(PACK, "Textures", "Alts/PolygonSciFiFrontier_%s.png" % atlas))
    lit = mask[..., :3].max(axis=2) > 24
    out = np.zeros_like(col); out[..., 3] = 255
    out[lit, :3] = col[lit, :3]
    return out

def mixed_atlas(name, emissive):
    """a colourway composed of the pack's: MIXES[name] = {"base": atlas, "lit": atlas, "dark": atlas}. The texels that glow
    (lit in the 01_A emissive map) take the "lit" colourway, the texels that are near black in "dark" take that one, the
    rest is "base". The emissive map is the lit texels in the "lit" colours (times "glow")."""
    import numpy as np
    mx = MIXES[name]
    A = lambda a: read_pixels(os.path.join(PACK, "Textures", "Alts/PolygonSciFiFrontier_%s.png" % a))
    lit = read_pixels(os.path.join(PACK, "Textures", "Emissive/PolygonSciFiFrontier_01_A_Emissive.png"))[..., :3].max(axis=2) > 24
    out = A(mx["base"])
    if mx.get("dark"):
        d = A(mx["dark"]); dk = d[..., :3].max(axis=2) < mx.get("darkBelow", 40)
        out[dk] = d[dk]
    l = A(mx["lit"]) if mx.get("lit") else out.copy()
    out[lit] = l[lit]
    # "recolor": [[from sRGB, to sRGB, tolerance], ...]: the texels within the tolerance (largest channel difference) of a
    # swatch are scaled by to / from, so the swatch's painted wear survives (tools/town/swatches.py lists a model's swatches)
    src = out.astype(np.float32).copy()
    for fr, to, *tol in mx.get("recolor", []):
        hit = (np.abs(src[..., :3] - np.array(fr, np.float32)).max(axis=2) <= (tol[0] if tol else 14)) & ~lit
        k = np.array(to, np.float32) / np.maximum(np.array(fr, np.float32), 1.0)
        out[hit, :3] = np.clip(src[hit, :3] * k, 0, 255).astype(np.uint8)
    if not emissive: return out
    em = np.zeros_like(out); em[..., 3] = 255
    em[lit, :3] = np.clip(l[lit, :3].astype(np.float32) * np.array(mx.get("glow", [1, 1, 1]), np.float32), 0, 255).astype(np.uint8)
    return em

def copy_textures():
    os.makedirs(os.path.join(OUT, TEX_DIR), exist_ok=True)
    for name, src in sorted(used_textures.items()):
        dst = os.path.join(OUT, TEX_DIR, name)
        if isinstance(src, tuple) and src[0] == "mix":
            write_png(dst, mixed_atlas(src[1], src[2]))
        elif isinstance(src, tuple) and src[0] == "derived":
            if not os.path.exists(dst): write_png(dst, derived_emissive(src[1]))
        elif isinstance(src, tuple):
            if not os.path.exists(dst): write_png(dst, plant_palette(src[1]))
        elif os.path.exists(dst) and os.path.getmtime(dst) >= os.path.getmtime(src): continue
        elif src.lower().endswith(".png"): shutil.copyfile(src, dst)
        else: write_png(dst, read_pixels(src))   # TGA -> PNG (alpha kept)
        print("texture", name)

def main():
    os.makedirs(OUT, exist_ok=True)
    all_fbx = sorted(f[:-4] for f in os.listdir(os.path.join(PACK, "FBX")) if f.lower().endswith(".fbx"))
    jobs = {}
    for pat in WHOLE:
        hits = [f for f in all_fbx if fnmatch.fnmatchcase(f, pat)]
        if not hits: print("WARNING: no FBX matches", pat)
        for f in hits: jobs[f] = (f, None, None)
    jobs.update(PARTS)
    # a variant repeats a job of the lists, or names an FBX directly
    # (a variant may have a third entry: a baked rotation / scale, see convert())
    for name, v in VARIANTS.items(): jobs[name] = jobs.get(v[0], (v[0], None, None)) + tuple(v[1:])
    index_path = os.path.join(OUT, "models.json")
    index = {}
    if only and os.path.exists(index_path):
        index = {m["name"]: m for m in json.load(open(index_path))["models"]}
    failed = []
    for name in sorted(jobs):
        if name.startswith("_"): continue   # a part list that only variants use
        if only and name not in only: continue
        try:
            for info in convert(name, *jobs[name]):
                index[info["name"]] = info
                print("OK", info["name"], info["size"], info["materials"])
        except Exception as e:
            failed.append(name); print("FAILED", name, e)
    copy_textures()
    with open(index_path, "w") as f:
        json.dump({"pack": "POLYGON Sci-Fi Frontier (Synty Studios), source files v1", "units": "meters, +Y up (glTF)",
                   "emissiveStrength": EMISSIVE, "triplanarTile": TRIPLANAR_TILE,
                   "models": [index[k] for k in sorted(index)]}, f, indent=1)
    print("converted %d models, %d failed %s" % (len(index), len(failed), failed))

if __name__ == "__main__": main()
