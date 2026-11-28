#!/usr/bin/env python3
# Writes ../models/MANIFEST.md from ../models/models.json (convert.py) and the notes below.
#
#   python3 examples/frontier/tools/make_manifest.py

import json, os, re, glob

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, ".."))
index = json.load(open(os.path.join(ROOT, "models", "models.json")))
models = index["models"]

# what a family of models is (first matching pattern wins)
WHAT = [
    (r"SM_Bld_Pod_01_Insert", "awning of Pod_01: orange fabric with a dark stripe on four leaning poles; same origin as the pod"),
    (r"SM_Bld_Pod_01", "A-frame pod building: door, side pipe, roof antennas, green lamps, small console at its foot"),
    (r"SM_Bld_Pod_03_Insert", "loose panels of Pod_03 (same origin as the pod)"),
    (r"SM_Bld_Pod_02", "small pod building with roof tanks"), (r"SM_Bld_Pod_03", "round pod with a solar dish"), (r"SM_Bld_Pod_04", "pod on legs with a shutter"),
    (r"SM_Bld_Tent_01_Insert", "interior fittings of Tent_01 (lamp, console, cable); same origin as the tent"),
    (r"SM_Bld_Tent_02_Insert_01", "one-pole sun shade for Tent_02"), (r"SM_Bld_Tent_02_Insert_02", "two-pole sun shade for Tent_02"),
    (r"SM_Bld_Tent_01", "ridge tent, hard panels"), (r"SM_Bld_Tent_02", "orange fabric tent with a door and steps"), (r"SM_Bld_Tent_03", "dome tent with an airlock"),
    (r"SM_Bld_Tower_01_Insert", "striped cloth for Tower_01's roof"), (r"SM_Bld_Tower_01", "two-storey block house"),
    (r"SM_Bld_Tower_02", "tall plaster tower with a dish (21.8 m)"), (r"SM_Bld_Tower_03", "conical plaster tower"),
    (r"SM_Bld_WaterTower", "water tower on three legs"), (r"SM_Bld_House", "plaster house"), (r"SM_Bld_Charging", "charging station building"),
    (r"SM_Bld_Pad", "landing pad"), (r"SM_Bld_Plinth", "floor slab"),
    (r"SM_Veh_Bike_01", "wheel bike: two wheels, long front fork, bed roll on the back"), (r"SM_Veh_Bike_02", "hover bike: two ducted fans"),
    (r"SM_Veh_Tractor", "tractor"), (r"SM_Veh_Transport", "transport truck"),
    (r"SM_Prop_Windmill_01_Mast", "wind turbine without its propeller (plinth, mast, nacelle)"),
    (r"SM_Prop_Windmill_01_Propeller", "the turbine's three-bladed propeller alone"),
    (r"SM_Prop_Windmill_01", "wind turbine, complete, one blade straight up"),
    (r"SM_Prop_Fabric_03", "striped cloth canopy on four posts"), (r"SM_Prop_Fabric", "hanging striped cloth (drapes down from its origin)"),
    (r"SM_Prop_Antenna", "antenna tower: 5 rows of pods on arms either side of a mast, glowing orange strip, lattice foot"),
    (r"SM_Env_Plant_Teeth_01", "bulb plant on a foot, zigzag mouth, no horns"), (r"SM_Env_Plant_Teeth_02", "bulb plant, zigzag mouth, two horns"),
    (r"SM_Env_Plant_Teeth_03", "bulb plant, zigzag mouth, three horns"),
    (r"SM_Env_Plant_Bulb", "cone bud on a rosette of leaves"), (r"SM_Env_PlantBulb_0[12]", "flat spiked gourd"), (r"SM_Env_PlantBulb", "barrel gourd with a spiked lid"),
    (r"SM_Env_PlantNubs", "cluster of glowing nubs"), (r"SM_Env_Plant_PodVine", "curled vine with pods and spikes"),
    (r"SM_Env_Plant_Spikey", "stacked spiky plant with a flared crown"), (r"SM_Env_Plant_Tentacles", "stump plant with antler tentacles"),
    (r"SM_Env_TentaclePlant", "ground rosette of long tentacles"), (r"SM_Env_Tree_Flower", "tall flower tree: twisted trunk, big bud with long glowing stamens"),
    (r"SM_Env_Tree_Fingers", "finger tree: fat spiked trunk"), (r"SM_Env_Tree_Bulbs", "weeping tree with hanging lamps"), (r"SM_Env_Tree_Pods", "root tree with glowing pods"),
    (r"SM_Env_MushTree", "mushroom tree"), (r"SM_Env_Growth", "creeping growth, flat"), (r"SM_Env_Stump", "tree stump"),
    (r"SM_Env_Grass_Clump", "grass clump: alpha-tested cards (needs a scene material, see above)"), (r"SM_Env_Clover", "clover patch: alpha-tested card (needs a scene material)"),
    (r"SM_Env_Cliff_Flat", "flat-topped boulder / mesa block"), (r"SM_Env_Cliff_Ramp", "cliff ramp"), (r"SM_Env_Cliff", "24 m cliff column"),
    (r"SM_Env_MountainRange", "mountain (small: scale it up 10-20x for the horizon)"), (r"SM_Env_Rock_Flat", "flat layered rock"),
    (r"SM_Env_Rock_Pillar", "tall rock pillar on a skirt"), (r"SM_Env_Rock_Rough", "rough rubble mound"), (r"SM_Env_SandDunes", "dune field, one smooth mound"),
    (r"SM_Env_Sand_Rock", "handful of small flat stones"),
]
# which object of the key art (reference.png) a model is
REF = [
    (r"SM_Prop_Windmill_01_Alt04C$", "**wind turbine, left** (complete, blade up)"),
    (r"SM_Prop_Windmill_01_Mast_Alt04C$", "**wind turbine, left**: mast, with the propeller below turned to the art's pose"),
    (r"SM_Prop_Windmill_01_Propeller_Alt04C$", "**wind turbine, left**: propeller"),
    (r"SM_Prop_Windmill_01", "wind turbine in the pack's default orange (the art's is Alt04C)"),
    (r"SM_Bld_Pod_01_Alt01B$", "**A-frame building, centre**"), (r"SM_Bld_Pod_01_Insert_01$", "**orange awning on poles** of the A-frame building"),
    (r"SM_Bld_Pod_01$", "A-frame building in the default orange (the art's is Alt01B)"),
    (r"SM_Prop_Antenna_01$", "**tall tower with rows of pods and the glowing orange strip**"),
    (r"SM_Veh_Bike_01_Alt04C$", "**bike, right** (closest colourway)"), (r"SM_Veh_Bike_01$", "bike, right, default orange"), (r"SM_Veh_Bike_02$", "variant (hover bike; not in the art)"),
    (r"SM_Env_Plant_Teeth_0[123]$", "**olive bulb plants** around the turbine, in front of the pod, far right"),
    (r"SM_Env_Plant_Teeth_0[123]_Orange$", "**orange bulb plants** (left of the turbine, in front of the pod)"),
    (r"SM_Env_Plant_Teeth_0[123]_Red$", "**red bulb plants with green zigzag**, right foreground (scaled up about 1.5x) and the one lying in the sand"),
    (r"SM_Env_Plant_Bulb_0[12]_Orange$", "**orange cone bud on leaves**, between the awning and the tower"),
    (r"SM_Env_Tree_Flower_0[12]_Orange$", "**tall orange flower trees** behind the turbine and far left"),
    (r"SM_Env_Plant_Tentacles_0[12]_Red$", "**red plants with antlers**, left of the turbine"),
    (r"SM_Env_Plant_Spikey_0[12](_Orange)?$", "**spiky plants with flared crowns** behind the red bulbs, right"),
    (r"SM_Env_Grass_Clump", "**grass clumps**: dark green by the pod and bike, red in the left foreground (tint by scene material)"),
    (r"SM_Env_Sand_Rock", "**small flat rocks** scattered on the sand"), (r"SM_Env_Rock_Flat", "larger flat rocks (the art's small ones: scale 0.2-0.4, or use Sand_Rock)"),
    (r"SM_Env_Rock_Pillar", "**tall rock pillars**, right background"), (r"SM_Env_MountainRange", "**mountain range** on the horizon"),
    (r"SM_Env_SandDunes", "**dunes** in the middle distance"), (r"SM_Env_Cliff_Flat", "boulders in the haze behind the plants (optional)"),
]
CHECKED_FRONT = ["SM_Bld_Pod_01", "SM_Prop_Windmill_01", "SM_Veh_Bike_01", "SM_Prop_Antenna_01", "SM_Bld_Tent_02", "SM_Bld_Tent_03", "SM_Bld_House_01",
                 "SM_Veh_Tractor_01", "SM_Veh_Transport_02", "SM_Prop_Console_01"]
GROUPS = [
    ("Buildings", ["SM_Bld_"], "buildings_*.png"),
    ("Vehicles, wind turbine, cloth", ["SM_Veh_", "SM_Prop_Windmill", "SM_Prop_Fabric"], "vehicles_windmill_*.png"),
    ("Plants", ["SM_Env_Plant", "SM_Env_Tree", "SM_Env_MushTree", "SM_Env_TentaclePlant", "SM_Env_Growth", "SM_Env_Grass", "SM_Env_Clover", "SM_Env_Stump"], "plants_*.png"),
    ("Rocks and terrain", ["SM_Env_"], "rocks_terrain_*.png"),
    ("Props", ["SM_Prop_"], "props_*.png"),
]

def first(table, name, default=""):
    for pat, text in table:
        if re.match(pat, name): return text
    return default

def what(m):
    w = first(WHAT, m["name"])
    if not w: w = re.sub(r"^SM_(Prop|Bld|Env|Veh)_", "", m["name"]).replace("_", " ").lower()
    if m.get("colourway"): w += " (%s colourway)" % m["colourway"]
    if m.get("atlas"): w += " (atlas %s)" % m["atlas"]
    return w

def origin(m):
    mn, mx, s = m["min"], m["max"], m["size"]
    if "pivot" in m: return "the hub, on the rotation axis (local Z); the hub sits at [%.3f, %.3f, %.3f] of the mast" % tuple(m["pivot"])
    parts = []
    if mx[1] <= 0.05: parts.append("top: hangs %.2f m below the origin" % -mn[1])
    elif mn[1] < -0.3: parts.append("hanging point: %.2f m below, %.2f m above" % (-mn[1], mx[1]))
    elif mn[1] < -0.02: parts.append("ground (base sinks %.2f m into it)" % -mn[1])
    elif mn[1] > 0.05: parts.append("ground (model starts %.2f m above it)" % mn[1])
    else: parts.append("ground")
    cx, cz = (mn[0] + mx[0]) / 2, (mn[2] + mx[2]) / 2
    if abs(cx) > 0.15 * max(s[0], 0.3) or abs(cz) > 0.15 * max(s[2], 0.3): parts.append("off centre (box centre at x %.2f, z %.2f)" % (cx, cz))
    else: parts.append("centre")
    return ", ".join(parts)

def faces(m):
    n = m["name"]
    if n.startswith("SM_Env_"): return "no front"
    if "Propeller" in n: return "axis +Z (front of the turbine)"
    if any(n.startswith(c) for c in CHECKED_FRONT): return "+Z (checked)"
    return "+Z by the pack's convention"

def mats(m):
    t = {"PolygonSciFiFrontier_01_A": "atlas 01_A + emissive", "PolygonSciFiFrontier_01_B": "atlas 01_B + emissive", "PolygonSciFiFrontier_04_C": "atlas 04_C + emissive",
         "PolygonSciFiFrontier_01_A_Lit": "atlas 01_A + emissive", "Brick_Bottom_01": "Brick_Bottom_01", "Brick_Top_01": "Brick_Top_01", "Glass_01": "opaque dark glass",
         "Generic_Glass": "opaque dark glass", "Grass_01": "Grass_01 (cut-out)", "Clover_01": "Clover_01 (cut-out)"}
    out = []
    for name in m["materials"]:
        if name.startswith("Plants_"): x = "Plants_Palette + emissive"
        elif name.endswith("_Top"): x = "Sand_Orange_01 (tops)"
        elif name.endswith("_Side"): x = "Rock_Wall_01 (sides)"
        else: x = t.get(name, name)
        if x not in out: out.append(x)
    return ", ".join(out)

def table(rows):
    out = ["| File | What | Size X x Y x Z (m) | Box min .. max (m) | Origin | Front | Materials | Tris | In the reference |", "|---|---|---|---|---|---|---|---|---|"]
    for m in rows:
        out.append("| `%s` | %s | %.2f x %.2f x %.2f | [%.2f, %.2f, %.2f] .. [%.2f, %.2f, %.2f] | %s | %s | %s | %d | %s |" % (
            m["file"], what(m), m["size"][0], m["size"][1], m["size"][2], *m["min"], *m["max"], origin(m), faces(m), mats(m), m["triangles"], first(REF, m["name"], "variant" if m["name"].startswith("SM_Env_") else "extra, not in the art")))
    return out

by = {m["name"]: m for m in models}
piv = by["SM_Prop_Windmill_01_Propeller"]["pivot"]
sheets = sorted(os.path.basename(p) for p in glob.glob(os.path.join(ROOT, "out", "sheets", "*.png")))
tex = sorted(os.listdir(os.path.join(ROOT, "models", "textures")))

L = []
A = L.append
A("# Frontier models")
A("")
A("%d GLB files converted from **%s** by `tools/convert.py` (Blender), for the recreation of the pack's key art" % (len(models), index["pack"]))
A("(`out/reference.png`). Generated file: edit `tools/make_manifest.py` or `tools/convert.py`, not this.")
A("")
A("These are licensed Synty assets (models and textures).")
A("")
A("## Using them")
A("")
A("```jsonc")
A('"meshes":   [ { "name": "pod", "gltf": "models/SM_Bld_Pod_01_Alt01B.glb" } ],')
A('"entities": [ { "id": 10, "mesh": "pod", "position": [0, 0, 0], "rotation": [0, 0.515, 0, 0.857] } ]   // no "material": the GLB brings its own')
A("```")
A("")
A("* **Units and axes**: meters, +Y up, right-handed, as the scene format wants. Every GLB is one node with an identity")
A("  transform (all parts of the FBX joined, transforms baked), so `position` / `rotation` / `scale` of the entity are all there is.")
A("* **Origin**: the pack's authored origin, which is on the ground under the model (`y = 0` is where it stands). Roots and")
A("  feet of some models reach a few centimetres below 0 on purpose. Exceptions are in the Origin column: hanging cloth and")
A("  lamps (origin at the top), the propeller (origin at the hub).")
A("* **Front**: the pack's convention survives the conversion: a model's front is **+Z** (doors, the turbine's propeller,")
A("  the bike's front wheel, console screens). Checked on the ones marked so; for the rest read the contact sheet, where the")
A("  red bar is +X and the blue bar is +Z. The scene camera looks down -Z, so an unrotated model faces the default camera.")
A("* **Sizes** are true to the pack (a person is 1.8 m): see `out/sheets/lineup_scale.png`.")
A("* **Textures** are not inside the GLBs. Materials point at `models/textures/*` (path relative to the GLB), so all models")
A("  share one copy of each atlas: keep `models/` and `models/textures/` together. Files: %s." % ", ".join("`%s`" % t for t in tex))
A("")
A("### What the runtime shows (checked in the player, `build`, macOS)")
A("")
A("| | |")
A("|---|---|")
A("| Base colour textures | Yes. Every texture is resampled to 1024 x 1024 and BC1-compressed by the loader, so the 4096 px atlas loses detail up close (decals stay readable at the key art's distances). |")
A("| Several materials per model | Yes: one primitive per material, each with its own textures (pod: atlas + plaster + glass). |")
A("| Emissive | Yes: the emissive map of the atlas times a strength of %g (plants: 1), baked into the GLB materials (`KHR_materials_emissive_strength`). Green lamps, the antenna's orange strip, lamp bulbs, plant tips. With `environment.bloom` on they bloom. |" % index["emissiveStrength"])
A("| Normal maps | Not exported. The forward pass (`shaders/scene/forward.frag`) does not sample them, and the pack's are faint. |")
A("| Metallic / smoothness map | Not exported (Unity packing: metal in R, smoothness in A). All materials are metallic 0, roughness 0.85-0.95, which is what the matte key art looks like. |")
A("| Cut-out alpha (grass, clover) | **Only through a scene material.** The loader ignores glTF `alphaMode`: without an override a grass card is an opaque square. Give the entity a material like the one below, and `\"castShadows\": false` (the shadow pass does not alpha-test: the shadow would be the whole card). |")
A("| Glass | The loader has no translucent glTF materials. Glass panes are opaque, near-black, smooth. |")
A("| Triplanar materials (rocks, pillars, mountains, dunes) | Not available. Substitute: faces are split by their normal into a `Sand_Orange_01` top and a `Rock_Wall_01` side primitive, with box-projected UVs (one repeat per %g m), so the boundary follows polygon edges instead of blending. The pack gives Rock_Flat / Rock_Rough a green top; they are converted with the orange desert set like the art. |" % index["triplanarTile"])
A("| Vertex colours | Not read by the loader; the models don't need them. |")
A("")
A("Grass material (one per tint; the texture is a white shape, the colour comes from `color`):")
A("")
A("```jsonc")
A('{ "name": "grass_green", "texture": "models/textures/Grass_01.png", "color": [0.16, 0.2, 0.08, 1], "alphaTest": true, "twoSided": true }')
A('{ "name": "grass_red",   "texture": "models/textures/Grass_01.png", "color": [0.45, 0.08, 0.05, 1], "alphaTest": true, "twoSided": true }')
A('// entity: { "mesh": "clump", "material": "grass_red", "castShadows": false, "scale": [2, 2, 2] }')
A("```")
A("")
A("An entity `\"material\"` replaces the GLB's materials for the whole model (and with them its emissive map), so use it only")
A("for grass. To shift a plant's colour use the entity `\"tint\"` instead: it multiplies the texture and keeps the glow.")
A("")
A("### Colourways")
A("")
A("The pack recolours everything by swapping the atlas, and the key art mixes them:")
A("")
A("* **Hardware**: default atlas `01_A` (tan with orange). The art's A-frame pod is `01_B` (olive green pipe, stripes and")
A("  console): `SM_Bld_Pod_01_Alt01B`. Its wind turbine is `04_C` (rust blades with tan lettering, purple cables):")
A("  `SM_Prop_Windmill_01*_Alt04C`. The antenna tower and the awning are `01_A`. The bike is closest in `04_C`")
A("  (`SM_Veh_Bike_01_Alt04C`), not exact: the art's bed roll is redder. Other models can be given a colourway by adding a")
A("  line to `VARIANTS` in `tools/convert.py`.")
A("* **Plants**: every plant exists three times: `<name>.glb` olive (`01_A`), `<name>_Red.glb` (`01_B`, red with green")
A("  marks), `<name>_Orange.glb` (`01_C`, orange with dark marks). All three read one small texture, `Plants_Palette.png`,")
A("  cut from the atlases: the plants' swatches are a 88 x 244 px corner of the 4096 px atlas, which would smear at 1024 px.")
A("")
A("## The reference image, object by object")
A("")
A("| In the image | Model | Placing it |")
A("|---|---|---|")
A("| Wind turbine, left | `SM_Prop_Windmill_01_Alt04C.glb` (13.4 m), or `SM_Prop_Windmill_01_Mast_Alt04C.glb` + `SM_Prop_Windmill_01_Propeller_Alt04C.glb` | Faces the camera, turned about 15-20 deg to its left (nacelle visible on the right). In the art no blade is straight up: use the two-part version, propeller at the mast's position + [%.3f, %.3f, %.3f] (rotated with the mast), spun about -12 deg around its local Z. |" % tuple(piv))
A("| A-frame building, centre | `SM_Bld_Pod_01_Alt01B.glb` (6.4 x 6.4 x 3.9 m) | Door is on +Z. In the art the door side faces the camera's left-front: yaw about +60 deg. The green console at its foot, the pipe and both roof antennas are part of the model. |")
A("| Orange awning on poles | `SM_Bld_Pod_01_Insert_01.glb` | Same position and rotation as the pod: it is authored in the pod's space and reaches 5.7 m out along the pod's +Z. |")
A("| Tall tower, rows of pods, glowing orange strip | `SM_Prop_Antenna_01.glb` (20.1 m) | Pod arms spread along X, strip faces +Z: unrotated. It is a prop, not one of `SM_Bld_Tower_*` (those are plaster houses). Stands well behind the pod. |")
A("| Bike, right | `SM_Veh_Bike_01_Alt04C.glb` (4.2 m long, 1.5 m tall) | Front wheel is +Z; in the art it is side-on with the front to the left: yaw -90 deg. `SM_Veh_Bike_02` is the hover bike (not in the art). |")
A("| Olive bulb plants (by the turbine, in front of the pod, far right) | `SM_Env_Plant_Teeth_01/02/03.glb` (1.1-1.6 m) | Mix the three (no horns, two, three), random yaw, scale 0.9-1.3. |")
A("| Orange bulb plants (left, and at the pod's left corner) | `SM_Env_Plant_Teeth_0x_Orange.glb` | Same. |")
A("| Big red bulbs with green zigzag, right foreground; small one lying in the sand | `SM_Env_Plant_Teeth_0x_Red.glb` | Right group about 1.5x, close to the camera. The lying one: scale about 0.5, tipped on its side. |")
A("| Orange cone bud on dark leaves, between awning and tower | `SM_Env_Plant_Bulb_01_Orange.glb` (2.5 m) | |")
A("| Tall orange flower trees behind the turbine and at the far left | `SM_Env_Tree_Flower_01_Orange.glb` (8.1 m), `SM_Env_Tree_Flower_02_Orange.glb` (4.9 m) | Behind the turbine, in the haze. |")
A("| Red plants with grey antlers, left | `SM_Env_Plant_Tentacles_01_Red.glb`, `_02_Red.glb` | |")
A("| Spiky plants with flared crowns, behind the red bulbs on the right | `SM_Env_Plant_Spikey_01_Orange.glb`, `SM_Env_Plant_Spikey_02.glb` | |")
A("| Grass clumps (dark green near pod and bike, red in the left foreground) | `SM_Env_Grass_Clump_01..04.glb` | Scene material with `alphaTest` (above), scale about 2, `castShadows` false. |")
A("| Small flat rocks on the sand | `SM_Env_Sand_Rock_01..04.glb` (0.6-1.2 m groups) | Scale 1-2. `SM_Env_Rock_Flat_*` at 0.2-0.4 also works. |")
A("| Tall rock pillars, right background | `SM_Env_Rock_Pillar_01..05.glb` (17-35 m) | `_02` and `_05` are the slender ones. Far away, scaled 1.5-2.5x, sunk a little. |")
A("| Mountain range | `SM_Env_MountainRange_01..03.glb` | They are only 16-24 m wide and 4-6 m tall: scale 10-20x at the horizon. |")
A("| Dunes | `SM_Env_SandDunes_01..03.glb` (73-116 m wide, 7 m tall) | |")
A("| Olive lump behind the awning, boulders in the haze | `SM_Env_PlantBulb_03.glb`, `SM_Env_Cliff_Flat_*.glb` | Guess: too hazy to identify. |")
A("")
A("### Not found, and the substitute")
A("")
A("* **The ground** is not a model. A `plane` primitive with a red-orange colour, or `models/textures/Sand_Orange_01.png`")
A("  (tiles; set `uvScale`), which is the texture the pack's desert terrain uses.")
A("* **The bike's exact colours** (grey-brown body, red bed roll with a green end): no single atlas gives that; `04_C` is the closest.")
A("* **Rock and mountain shading**: see \"Triplanar materials\" above. In the art they read as flat hazy shapes, which fog gives.")
A("* **The turbine's blade pose**: rotate the separate propeller.")
A("* Planet, clouds, sky, haze: not models here (the pack's `SM_Env_Cloudring_Large_01` and `Textures/Misc/Planet_0x.png` were left alone).")
A("")
A("## Proof and previews")
A("")
A("Rendered by the player (`tools/contact_sheet.py`; `out/` is git-ignored, run the tool to get them back). Every model is")
A("loaded alone, framed by its box; red bar = +X, blue bar = +Z, both 1 m long from the origin (10 m for models over 20 m).")
A("")
for s in sheets: A("* `out/sheets/%s`" % s)
A("* `out/hero/hero.png`: the key-art models placed roughly as in the image, in one scene (a loading test, not the layout).")
A("")
A("Rebuild everything: `Blender -b --python tools/convert.py`, then `python3 tools/contact_sheet.py`, then `python3 tools/make_manifest.py`.")
A("")
A("## All models")
A("")
taken = set()
for title, prefixes, sheet in GROUPS:
    rows = [m for m in models if m["name"] not in taken and any(m["name"].startswith(p) for p in prefixes)]
    taken.update(m["name"] for m in rows)
    A("### %s (%d)" % (title, len(rows)))
    A("")
    A("Sheets: `out/sheets/%s`" % sheet)
    A("")
    L.extend(table(rows))
    A("")

with open(os.path.join(ROOT, "models", "MANIFEST.md"), "w") as f: f.write("\n".join(L))
print("MANIFEST.md:", len(models), "models")
