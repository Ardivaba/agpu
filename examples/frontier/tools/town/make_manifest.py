#!/usr/bin/env python3
# Writes ../../town/models/MANIFEST.md from town/models/models.json and the other folders' models.json.
#   python3 examples/frontier/tools/town/make_manifest.py
import json, os, re
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
load = lambda d: {m["name"]: m for m in json.load(open(os.path.join(ROOT, d, "models.json")))["models"]}
own, first, outpost, compound = load("town/models"), load("models"), load("outpost/models"), load("compound/models")
sz = lambda m: "%.2f x %.2f x %.2f" % tuple(m["size"])
def origin(m):
    mn, mx = m["min"], m["max"]
    cx, cz = (mn[0] + mx[0]) / 2, (mn[2] + mx[2]) / 2
    o = "ground" if abs(mn[1]) < 0.05 else "ground (reaches %.2f m below)" % -mn[1] if mn[1] < 0 else "ground (starts %.2f m up)" % mn[1]
    if mx[1] <= 0.15: o = "top (hangs %.2f m below)" % -mn[1]
    return o + (", centre" if abs(cx) < 0.15 * m["size"][0] + 0.05 and abs(cz) < 0.15 * m["size"][2] + 0.05 else ", box x %.2f..%.2f, z %.2f..%.2f" % (mn[0], mx[0], mn[2], mx[2]))
def mats(m):
    out = []
    for n in m["materials"]:
        g = re.search(r"~([\d.,]+)", n); n = re.sub(r"~[\d.,]+", "", n)
        x = "atlas " + n[21:] if n.startswith("PolygonSciFiFrontier_") else "opaque dark glass" if "Glass" in n else "orange-red rock" if n.startswith("Triplanar_Mesa") else n
        if g: x += " x gain " + g.group(1)
        if x not in out: out.append(x)
    return ", ".join(out)
WHAT = [
 (r"SM_Bld_House_01_Alt03A_Panels", "the shop with the plaster under 2.6 m painted as orange-brown panels (same size and origin as the plain one)", "**1 the shop**, with the picture's brown lower wall"),
 (r"SM_Bld_House_01", "plaster house with sloped walls, orange roof slab with grille strips, roof boxes, antenna and cables, X-braced buttress, open doorway and a panel door on +Z, a round tank on its -X end", "**1 the shop**"),
 (r"SM_Bld_Cantina_01", "the pack's cantina: white conical tower, yellow bands, olive tanks, vent crown, antennas, porch with a door on +Z under a central pipe", "**3 the tower**"),
 (r"SM_Veh_Harvester_01", "six-wheeled harvester: white body, orange accents, dark grey-blue details, cream hubs, plough teeth on +Z", "**5 the big vehicle**"),
 (r"SM_Prop_Power_Pole_01", "pole: dark brown shaft, near-black bands, cream collar, white lamp tip", "**8 poles** (the near one)"),
 (r"SM_Prop_Power_Pole_02", "pole, dark brown with near-black bands", "**8 poles**"),
 (r"SM_Prop_Power_Pole_03", "thin dark brown pole with rungs and a side arm", "**8 poles** (the far ones)"),
 (r"SM_Bld_Bar_Table_01", "bar table, 2.5 m: grey panelled base with white light strips, yellow rim", "**1 the stall counter**"),
 (r"SM_Bld_Bar_Table_End", "the table's 1.25 m end piece (same origin line: it continues the table to -X)", "the counter's end"),
 (r"SM_Bld_Bar_Counter", "thin counter front, 2.5 m (no top depth)", "variant of the counter"),
 (r"SM_Bld_Bar_Center_01", "hanging bar canopy: red top, light boxes at the ends, rails (starts 2.19 m up)", "**1 the stall's canopy**"),
 (r"SM_Prop_Cantina_Slug_L_01", "the big slug in rings with legs, tinted olive (origin on top: it hangs)", "**1 the roasted creature in the case**"),
 (r"SM_Prop_Chair_Stool", "bar stool, orange seat", "**1 the three stools**"),
 (r"SM_Prop_Food_Grub", "small green grub (0.35 m)", "extra food for the counter"),
 (r"SM_Bld_Tent_02_Insert_02", "green awning on a two-legged pole frame (its box is 3.4-8.9 m in front of its origin)", "**1 the shop's green awning**"),
 (r"SM_Prop_Sign_04_Neon", "slug sign: saturated green slug, deep purple back and eyes, orange mouth, near-black board, glowing yellow-green glyphs (the emissive map covers the glyphs and the lamp only: 12 % of the surface), on a stand with cables", "**2 the neon sign**"),
 (r"SM_Prop_Sign_04_Alt05A", "the same sign in the plain 05_A colourway (purple board, lilac glyphs)", "superseded by _Neon"),
 (r"SM_Prop_Sign_02", "sign board THE RUSTY AIRLOCK, yellow letters on dark, yellow frame, two lamps under it", "**3 the tower's sign**"),
 (r"SM_Prop_Sign_07", "red and white cloth banner on a pipe yoke", "**8 the striped banner between the far poles**"),
 (r"SM_Prop_Sign_0", "another sign of the pack, default colours", "extra"),
 (r"SM_Bld_Pod_01_Insert", "olive green awning with a darker stripe on four legs (same origin as the pod)", "**4 the hut's awning**"),
 (r"SM_Bld_Pod_01", "small hut, white base and red top, door, side pipes, antenna", "**4 the hut**"),
 (r"SM_Prop_Crane_01_Raised", "crane, yellow: base, body, three-part boom raised 45 deg towards +Z and extended (head at x 0, y 9.8, z 8.3)", "**4 the crane**"),
 (r"SM_Prop_Crane_Claw", "claw on a shortened cable (origin at the claw's top; cable top 3.05 m above it, teeth 1.7 m below)", "**4 the claw**"),
 (r"SM_Veh_Bike_01", "chopper bike, olive and yellow, front wheel on +Z", "**6 the motorbike**"),
 (r"SM_Veh_Bike_02", "hover bike: blue, yellow rotor hubs, white fairing (the pack's glass pane written white), two fans, nose on +Z", "**6 the hover bike**"),
 (r"SM_Prop_Poster_01_Tex03", "poster: magenta and yellow glyphs", "**1 posters** (the pink one)"),
 (r"SM_Prop_Poster_0\d_Tex05", "poster: SynCo planet with a helmet", "**1 posters** (the creature one)"),
 (r"SM_Prop_Poster", "poster (flat _01, bent _02, torn _03, shredded _04; _TexNN: the pack's other poster sheets)", "**1 posters**"),
 (r"SM_Prop_Board_01_Insert", "a handful of small pinned notes (yellow, green, orange, pink)", "**1 the small notes on the wall**"),
 (r"SM_Prop_Board_01", "notice board frame", "extra"),
 (r"SM_Prop_Greeble_4[34]", "2.5 m grille strip, flat", "**1 the vent strips** (also on the house itself)"),
 (r"SM_Prop_Greeble_1[67]", "wall box with hanging cables", "**1 cables on the walls**"),
 (r"SM_Prop_Greeble", "small wall / roof detail", "roof and wall clutter"),
 (r"SM_Prop_Canister_Cluster", "cluster of plain yellow canisters with darker caps, 0.26 m across, 0.4-0.95 m tall (the pack's fuel tank, slimmed, recoloured, repeated)", "**7 the yellow canisters**"),
 (r"SM_Prop_Canister_01", "one yellow canister, 0.26 x 0.86 m", "**7 the yellow canisters** (singles)"),
 (r"SM_Prop_Screen_Insert", "flat screen card, green on black, emissive (strength 9): _01 is 0.65 x 0.49 m, _02 0.32 x 0.49 m; _TexNN are the pack's other screen pictures", "**1 the glowing screens inside the doorway**"),
 (r"SM_Env_Cliff_Flat", "flat-topped boulder, maroon red", "**9 the rocks in the foreground corners**"),
 (r"SM_Env_Cliff_Ramp", "37 m mesa block with a sloping top, orange-red", "**9 mesa layers**"),
 (r"SM_Env_Cliff_0", "24 m cliff column, orange-red (origin at its top: it hangs)", "**9 mesa walls** (side by side, stacked with setbacks)"),
 (r"SM_Env_Rock_Pillar", "tall rock pillar, orange-red", "**9 buttes**"),
 (r"SM_Env_MountainRange", "mountain range, orange-red", "**9 the far mesas**"),
 (r"SM_Env_(Rock|Sand_Rock)", "small rock(s), maroon red", "**9 small rocks on the dirt**"),
 (r"SM_Bld_Alcove", "half-dome plaster niche", "not the arch (see substitutes)"),
 (r"SM_Bld_Door_Large_01_Panel", "door leaf with diagonal braces, orange-brown, 1.0 x 2.47 m", "**1 the braced panel on the shop's lower wall** (scale X about 2.2)"),
 (r"SM_Bld_Door_Large", "large door leaf, 1.0 x 2.47 m", "extra (the tower has its own door)"),
 (r"SM_Bld_Market_Stall_02", "market stall: square counter ring under a roof on a post", "alternative stall, not the picture's"),
 (r"SM_Prop_(Trash|Battery|Lamp|Food_Disp|Drink|Bounty|Market_Screen|Screen)|SM_Bld_Rubble", "small prop, default colours", "extra dressing"),
]
def what(n):
    for pat, w, r in WHAT:
        if re.match(pat, n): return w, r
    return n, ""
T = "town/models/"; M = "models/"; C = "compound/models/"
o = lambda n: "`%s%s.glb` (%s m)" % (T, n, sz(own[n]))
L = []; A = L.append
A("# Frontier town models"); A("")
A("Assets of the fifth scene (`out/town/reference.png`, scene `town`): %d GLB files here, the rest reused in place from `models/`, `outpost/models/` and" % len(own))
A("`compound/models/`. Generated by `tools/town/make_manifest.py`. Conventions as in `models/MANIFEST.md`: meters, +Y up, one node, origin on the ground,")
A("**front = +Z**, textures external in `town/models/textures/`. Paths are relative to the project (`examples/frontier`). Licensed Synty assets: git-ignored, never public.")
A("")
A("The picture is the pack's own town: every object in it is a model of POLYGON Sci-Fi Frontier; nothing was built from boxes. What differs is listed under *Substituted or missing*.")
A("Yaw below is about +Y, positive turning the model's +Z front towards +X, for a camera looking along -Z; scales are for the picture's proportions with the pack's sizes as the base.")
A("")
A("**Colours.** Colourways are the pack's alternative atlases (`AltNNX`), some with a gain on the material colour (`~r,g,b` in `tools/town/convert_list.json`). The neon sign uses a")
A("composed atlas (`05_N`: colourway 05_A, glyphs and lamps from 01_B, blacks from 01_A) with its own emissive map; the 05 colourways ship no emissive map, so one is derived for them.")
A("The cliffs and rocks of this folder are orange-red / maroon on every face **without an entity tint** (the compound folder's are grey until tinted): use this folder's in this scene.")
A("")
A("**Round two (matched in the real scene, `out/town/r2/`).** Composed atlases with single swatches moved (`recolor` in the list's `mixes`; `tools/town/swatches.py` lists a model's swatches):")
A("the shop's roof is a red-orange band with a grey-green patch (`03_H`), the tower's, crane's, counter's and sign's yellow is an orange-yellow that stays yellow under the scene's blue ambient (`02_T`),")
A("the hut's white is a touch warmer (`03_P`), the canisters are yellow (`01_Y`). Measured in the town render, lit faces: shop plaster sRGB (223, 183, 145) for a target of (215, 185, 150), roof band")
A("(218, 105, 40) for (230, 100, 40), tower body (251, 207, 170) for (235, 225, 205), tower yellow (211, 153, 37). The whites cannot reach their lit target by albedo alone: the sun is orange (1, 0.8, 0.52)")
A("and the ambient blue (0.35, 0.5, 0.76), so a white that is neutral in the sun turns sky blue in shade (tried: `out/town/r2/right3.png`); the body is kept neutral and the rest is the light's. File names, sizes and origins are unchanged.")
A("")
A("**Round three.** Sign: greens and purples saturated, board near black, mouth orange (`05_N`). Poles: dark brown with near-black bands (`01_D`, `05_D`). Harvester: body swatch white, orange stronger,")
A("darks grey-blue (`01_W`, in place of the overall gain). Hover bike: purple hubs to yellow, teal to blue, fairing white (`04_Y`). Shop roof band and hut: the look teammate's measured gains of `out/town/gains.md`")
A("applied on top (1.18, 1.16, 1.44 and 1.09, 0.84, 1.14). Re-bakes go through `tools/town/bake.sh`, which converts into `out/town/stage/` and renames into place, so a render never meets a half-written file.")
A("")
A("**Round four (new light: sun (1, 0.9, 0.74) x 4.6, warm ambient (0.42, 0.31, 0.25)).** Re-baked against the real scene with `out/town/r4/measure.py` (lit = brightest third of a region, shade = darkest third;")
A("picture | ours, sRGB): shop plaster lit (238, 158, 98) | (230, 162, 101); roof band (227, 117, 74) | (217, 124, 71); tower body (224, 169, 130) | (221, 172, 132); hut (169, 128, 109) | (165, 126, 96); harvester (233, 172, 128) | (225, 169, 126);")
A("cliff near left (218, 127, 99) | (221, 119, 88); cliff behind the shop (218, 149, 125) | (246, 156, 108); cliff right wall (172, 94, 71) | (149, 66, 42). The cliffs are now a salmon-orange (`Triplanar_Mesa_02`: ledges 1.7, 3.8, 3.2, walls 1.6, 3.3, 4.2 on the sand texture);")
A("the harvester's body white is lighter and the whole atlas x 1.1. New: `SM_Bld_House_01_Alt03A_Panels.glb` (the shop with its plaster under 2.6 m painted as orange-brown panels) and `SM_Bld_Door_Large_01_Panel.glb` (a braced panel).")
A("")
A("## The picture, object by object"); A("")
A("| # | In the picture | Model | Placing it |"); A("|---|---|---|---|")
rows = [
 ("1", "The shop", o("SM_Bld_House_01_Alt03A"), "Door face is +Z (open doorway and a panel door beside it); the round tank is on the -X end, the X-braced orange buttress on the front's -X corner. Body box about x -3.0..6.5, z -5.4..1.7; roof slab top y 5.0, roof boxes to 5.7, antenna to 7.85; the model reaches 0.26 m below its origin. In the picture the front faces the camera's right: yaw about 30-40. The picture's shop is larger against the tower than the pack's (scale 1.3-1.5 if the tower stays 1.0). The doorway is an opening onto a dark inside: the green glow: `SM_Prop_Screen_Insert_01.glb` / `_02.glb` and their `_Tex02`, `_Tex03`, `_Tex05` variants are emissive green-on-black screen cards (face +Z) for a recessed dark box."),
 ("1", "Shop's lower wall: brown panels with a diagonal strut", o("SM_Bld_House_01_Alt03A_Panels") + " + " + o("SM_Bld_Door_Large_01_Panel"), "No colourway or insert of the house darkens its lower wall (the plaster is one material, and the pack has no insert for this house). The `_Panels` file is the same house with the plaster below 2.6 m painted orange-brown on all four sides: swap the mesh, nothing else changes. The braced door leaf, scaled about [2.2, 1, 1] and set 3-5 cm off the front wall left of the doorway (the wall leans back about 10 deg), gives the diagonal strut (`out/town/picks/r4_shop_panels.png`). The dark recess under the awning is shadow: nothing to bake."),
 ("1", "Green awning on a pole frame", o("SM_Bld_Tent_02_Insert_02_Alt03C"), "Its geometry sits 3.4-8.9 m in front (+Z) of its origin and starts 0.2 m below it: position it by its box. Fabric slopes down towards +Z, legs at the far end. Scale about [1.5, 1.1, 1.0] to span the stall. In `out/town/picks/shop_dressed.png` it is at (4.2, 0.6, -2.4) relative to the shop."),
 ("1", "Stall counter", o("SM_Bld_Bar_Table_01_Alt02B") + " + `SM_Bld_Bar_Table_End_01_Alt02B.glb`", "Table spans x 0..2.5, z 0..1.25 from its origin; the end piece continues it over x -1.25..0 (same position). Customers' side is +Z. The picture's counter is about 1.4x this: scale 1.4."),
 ("1", "Glass case over the counter", "none in the pack", "A translucent box is the honest stand-in (the scene renderer blends translucent scene materials after the opaques, unsorted: one box is safe): about 2.6 x 0.75 x 0.9 m on the counter top around the creature, a pale warm tint at low alpha, no shadow. Coordinator decides."),
 ("1", "Stall canopy with lights", o("SM_Bld_Bar_Center_01_Alt05B"), "The closest piece: a red-topped box with light boxes at both ends and rails along its front, no stripes and no row of small lamps (`SM_Bld_Market_Stall_02.glb` here has an orange and black striped roof with small lights, but it is a 5.2 m square stall roof on a post with its own counter ring: too big to hang over this counter). Centred on its origin, but starts 2.19 m above it (it hangs over a bar): lower it by about 0.3-0.5 m and scale 0.85-1.2 to sit over the counter."),
 ("1", "Roasted creature in the case", o("SM_Prop_Cantina_Slug_L_01_Roast"), "Origin on its top (hangs 1.03 m): put the origin just under the canopy. Scale 0.6-0.7 for one counter length. `SM_Prop_Food_Grub_01.glb` is a small grub for the counter top."),
 ("1", "Three stools", o("SM_Prop_Chair_Stool_01"), "Scale 1."),
 ("1", "Posters and notes on the wall", "`%sSM_Prop_Poster_01_Tex03.glb` (pink glyph poster), `SM_Prop_Poster_03_Tex05.glb` (creature poster, torn), `SM_Prop_Board_01_Insert_01/02.glb` (small notes)" % T, "Posters are 0.88 x 1.17 m cards centred on their origin, face +Z: 2-3 cm off the wall; the shop's wall leans back about 10 deg. The notes group is 1.2 x 0.75 m."),
 ("1", "Vents, pipes and cables on the roof", "part of the house (grille strips, roof boxes, cables, antenna); more: `%sSM_Prop_Greeble_43/44.glb` (2.5 m grille strips), `_06` (roof unit with pipes), `_11`, `_16`, `_17` (cable boxes), `%sSM_Prop_Cable_*.glb`" % (T, C), ""),
 ("2", "Neon sign on the roof", o("SM_Prop_Sign_04_Neon"), "Faces +Z, origin under its stand, centred. Stands on the roof (y 5.0-5.6 on the shop at scale 1). The picture's sign is about 0.45 of the shop's width: scale 0.9-1.0 on a scale-1 shop. Glyphs and the lamp are emissive (strength 3)."),
 ("3", "The tower", o("SM_Bld_Cantina_01_Alt02B"), "Front (+Z) is the porch door under the central pipe: the picture's view, yaw about -5..-10. Footprint 16.9 x 20.4 m at the skirt (z -10.3..10.1), 12 m wide at y 6-10, 8.6 m at y 15; crown top 19 m, antenna to 22.8. The picture's tower is slimmer and taller: scale about [0.85, 1.15, 0.85]."),
 ("3", "THE RUSTY AIRLOCK sign", o("SM_Prop_Sign_02_Alt02B"), "The pack's own sign with this lettering. Faces +Z. In the picture it hangs on the tower left of the pipe, above the door: at (-3.5, 6.0, 9.5) from the tower's origin with scale 2.2 (see `out/town/picks/tower_sign.png`), a little proud of the wall."),
 ("4", "The hut", o("SM_Bld_Pod_01_Alt03B"), "Door on +Z. Yaw about 35."),
 ("4", "The hut's green awning", o("SM_Bld_Pod_01_Insert_01_Alt01B"), "Same position and rotation as the hut."),
 ("4", "Crane", o("SM_Prop_Crane_01_Raised_Alt02B"), "Boom points to +Z. In the picture it points to the camera's left and a little towards it: yaw about -70. Scale 1."),
 ("4", "Claw", o("SM_Prop_Crane_Claw_01_Short"), "Hang it from the boom head: crane position + R(yaw) * (0, 6.7, 8.34) * crane scale, same yaw (cable top then meets the head at y 9.8). The picture's claw is larger: scale up to 1.5 (then lower the origin by 3.05 * (scale - 1))."),
 ("4", "Floodlight tripod", "`%sSM_Prop_Spot_Light_01.glb` (%s m)" % (M, sz(first["SM_Prop_Spot_Light_01"])), "Two hexagonal heads on a tripod, facing +Z. Only 1.9 m tall: scale 1.5-2."),
 ("5", "Big six-wheeled vehicle", o("SM_Veh_Harvester_01"), "Plough teeth on +Z (z to 8.6). In the picture the front points to the camera's right and towards it: yaw about 55. The harvest scene's `SM_Veh_Harvester_01_Alt01C` is the same model in tan."),
 ("6", "Motorbike, side on", o("SM_Veh_Bike_01_Alt02B"), "Front wheel +Z: yaw 90 (front to the camera's right)."),
 ("6", "Hover bike", o("SM_Veh_Bike_02_Alt04B"), "Nose +Z; hovers: lift it 0.3-0.5 m. Yaw about 110 (`out/town/picks/r3_hoverbike.png`)."),
 ("7", "Grey crates with green corner lights", "`%sSM_Prop_Container_07_Alt01B.glb` (%s m)" % (C, sz(compound["SM_Prop_Container_07_Alt01B"])), "Scale 0.6, as in the compound."),
 ("7", "Orange SYNCOMM bins", "`%sSM_Prop_Container_04.glb` (%s m)" % (C, sz(compound["SM_Prop_Container_04"])), "SYNCOMM on the +Z end. Scale 0.6."),
 ("7", "Yellow canisters in clusters", o("SM_Prop_Canister_Cluster_01") + " (seven), `SM_Prop_Canister_Cluster_02.glb` (four), `SM_Prop_Canister_01.glb` (one)", "Plain yellow cylinders with darker caps, already yellow: no tint. Origin on the ground under the tallest one. Scale 1 gives 0.26 m across and up to 0.95 m tall; the picture's by the crates are about 1.3x. Turn copies by any yaw for variety (`out/town/picks/canisters.png`). The nub plants of round one read as bushes: dropped."),
 ("8", "Poles", o("SM_Prop_Power_Pole_01_Brown") + ", `_02_Brown`, `_03_Brown`", "The pole reaches 0.4-0.55 m below its origin (a foot in the ground). `_01` is the near pole's look (brown, orange bands, cream collar); the picture's near pole is much thicker: scale about [2.5, 1.3, 2.5]."),
 ("8", "Cables between the poles", "`%sSM_Prop_Cable_12..16.glb` (12 m spans, black with orange lattice)" % C, "Span along X, origin at the height of the ends; scale X to the pole spacing."),
 ("8", "Striped banner between the far poles", o("SM_Prop_Sign_07"), "Red cloth with white glyphs on a pipe yoke, 4.3 m wide; scale about 2."),
 ("8", "Plaster archway", "`%sSM_Bld_Wall_Arch_01.glb` (2.50 x 3.00 x 0.23 m)" % C, "Thin panel: entity scale about [1.6, 1.6, 6] for the picture's thick gate block (as in `out/town/picks/mid.png`)."),
 ("8", "Paving slabs", "`%sSM_Bld_Plinth_01.glb` (2.50 x 0.38 x 2.50 m, four tiles)" % M, "Sink it so 5-8 cm show: position y about -0.3."),
 ("9", "Mesa cliffs", "`%sSM_Env_Cliff_01..07.glb`, `SM_Env_Cliff_Ramp_01.glb`, `SM_Env_Rock_Pillar_01..05.glb`, `SM_Env_MountainRange_01..03.glb`" % T, "Cliff columns have their origin at the TOP (they hang 23.7 m): position y = the wall's height. The picture's mesas are layered: rows of columns stacked with setbacks, scaled 2-6x."),
 ("9", "Rocks in the foreground corners", "`%sSM_Env_Cliff_Flat_01..05.glb` (maroon)" % T, "Origin at the box centre: position y about half the height. Scale 1-2."),
 ("9", "Small rocks", "`%sSM_Env_Sand_Rock_01..04.glb`, `SM_Env_Rock_Rough_01..03.glb`, `SM_Env_Rock_Flat_01..03.glb`" % T, ""),
 ("9", "Small cacti", "`%sSM_Env_Tree_Fingers_01.glb` at scale 0.25, or `SM_Env_Plant_Spikey_01.glb` at 0.4" % M, "See substitutes."),
 ("10", "Balloons", "`%sSM_Prop_Weather_Balloon_01.glb` (%s m)" % (M, sz(first["SM_Prop_Weather_Balloon_01"])), ""),
]
for r in rows: A("| %s | %s | %s | %s |" % r)
A("")
A("### How to build a mesa"); A("")
A("Tried in `out/town/picks/mesa.png` (three terraces under the scene's sun). Pieces: `SM_Env_Cliff_01..05.glb`, chunky 21 x 24 x 19 m columns with flat tops, **origin at the top**.")
A("")
A("* **A terrace** is a row of columns side by side with their tops at one height: position y = the terrace's height (the rest hangs into the ground; for a terrace taller than 23 m scale Y by height / 23).")
A("  Space them 17 m apart (0.8 of their width) so they overlap, cycle `_01.._05` and turn each by 0 / 90 / 180 / 270 deg so no two neighbours repeat.")
A("* **Steps**: each terrace 9-13 m behind the one in front and 8-11 m higher (heights 9, 19, 30 m in the test), with fewer and larger columns per step (scale 0.85, 1.0, 1.3 in X and Z). The flat tops left showing are the lit ledges.")
A("* **Caps and ends**: `SM_Env_Cliff_Ramp_01.glb` (37 x 24 x 14 m, sloping top) closes a terrace's end or makes the long sloped shoulder; `SM_Env_Rock_Pillar_02 / _05.glb` (31 m spires) stand free beside the last column as buttes;")
A("  `SM_Env_Cliff_06 / _07.glb` are thin 5-7 m columns for notches between big ones. `SM_Env_Cliff_Flat_01..05.glb` (4-6 m boulders, maroon) at the foot hide the seam with the ground.")
A("* **Far mesas**: the same terraces at 3-6x, or `SM_Env_MountainRange_01..03.glb`.")
A("* **Colour**: ledges (faces that look up) are a stronger red-orange than the walls (`Triplanar_Mesa_02`); no tint needed. In the town render walls in shade measure about sRGB (113, 37, 33) for a target of (120, 45, 40), lit faces (198, 95, 58) for (215, 95, 55). A tint below 1 darkens both.")
A("")
A("### Substituted or missing"); A("")
A("* **Yellow canisters.** The pack has no plain yellow canister: `SM_Prop_Canister_*` is its fuel tank (`SM_Prop_Fuel_Tank_01`) slimmed to 0.46, recoloured yellow and clustered. It keeps the tank's bands and seams; the picture's are smoother and open-topped.")
A("* **Archway.** The pack's only arch is the thin `SM_Bld_Wall_Arch_01` panel, thickened by scale; `SM_Bld_Alcove_01` (here) is a closed half-dome niche, not a gate.")
A("* **Cacti.** No cactus in the pack: a small `SM_Env_Tree_Fingers_01` or `SM_Env_Plant_Spikey_01` stands in.")
A("* **Glass case of the stall.** No glass case in the pack (its glass slots are written as opaque dark panes by the converter): a translucent box primitive is the stand-in, see the table.")
A("* **Stall canopy.** No striped box with a row of small lamps: `SM_Bld_Bar_Center_01` (red top, a light box at each end) is the nearest.")
A("* **Shop roof.** The house's roof is a stepped slab with two boxes on it, not one smooth thick band; its two front grilles have rust frames, not dark ones.")
A("* **The creature badge on the shop's roof band** (a small round face with legs): nothing like it in the pack; `SM_Prop_Greeble_15` (a round hatch) is the nearest, or leave it out.")
A("* **Roasted creature.** The pack's slug is pale blue in every colourway: baked with an olive gain (its rings and legs go olive too); the picture's is green with orange.")
A("* **Tower proportions and crown.** The cantina is squatter than the drawn tower and its crown panels are black, not tan.")
A("* **Banner.** The pack's is red with white glyphs; the picture's has plain red and white stripes.")
A("* **Dirt road.** The pack's `SM_Env_DirtRoad_*` pieces (not converted here) are raised orange strips; the picture's road with tyre tracks is ground texture (look).")
A("")
A("## Converted for this scene"); A("")
A("| File | What | Size x, y, z (m) | Box min .. max (m) | Origin | Front | Materials | Tris | In the picture |"); A("|---|---|---|---|---|---|---|---|---|")
for n in sorted(own):
    m = own[n]; w, r = what(n)
    A("| `town/models/%s` | %s | %.2f, %.2f, %.2f | [%.2f, %.2f, %.2f] .. [%.2f, %.2f, %.2f] | %s | +Z | %s | %d | %s |" % (m["file"], w, *m["size"], *m["min"], *m["max"], origin(m), mats(m), m["triangles"], r))
A("")
A("## Reused in place"); A("")
A("| File | Size x, y, z (m) | Origin |"); A("|---|---|---|")
for folder, d, names in [("models", first, ["SM_Prop_Spot_Light_01", "SM_Bld_Plinth_01", "SM_Bld_Plinth_02", "SM_Env_PlantNubs_01_Orange", "SM_Env_PlantNubs_02_Orange", "SM_Env_PlantNubs_03_Orange", "SM_Env_Tree_Fingers_01", "SM_Env_Plant_Spikey_01", "SM_Prop_Weather_Balloon_01", "SM_Prop_Weather_Balloon_Base_01", "SM_Prop_Cylinder_01", "SM_Prop_Crate_01"]),
                         ("compound/models", compound, ["SM_Prop_Container_07_Alt01B", "SM_Prop_Container_06_Alt01B", "SM_Prop_Container_04", "SM_Bld_Wall_Arch_01", "SM_Bld_Wall_End_01_Plaster", "SM_Bld_Wall_02", "SM_Prop_Cable_12", "SM_Prop_Cable_13", "SM_Prop_Cable_14", "SM_Prop_Cable_15", "SM_Prop_Cable_16"])]:
    for n in names:
        if n in d: A("| `%s/%s` | %.2f, %.2f, %.2f | %s |" % (folder, d[n]["file"], *d[n]["size"], origin(d[n])))
A("")
A("## Proof"); A("")
for s in sorted(os.listdir(os.path.join(ROOT, "out", "town", "sheets"))): A("* `out/town/sheets/%s`" % s)
A("* `out/town/picks/*.png`: reference crop | the picked models from a similar angle under a warm sun (`tools/town/pick.py`); `shop_dressed.png` is the shop roughly assembled: a loading test, not the layout.")
A("")
A("Rebuild: `sh tools/town/build.sh` (convert, contact sheets, this file).")
open(os.path.join(ROOT, "town", "models", "MANIFEST.md"), "w").write("\n".join(L) + "\n"); print("MANIFEST.md", len(own))
