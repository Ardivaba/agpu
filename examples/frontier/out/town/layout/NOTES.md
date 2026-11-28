# Town layout: notes

**Camera (final): position [0, 3.2, 0], LEVEL (pitch 0), yaw 0 (looks down -Z), fov 55 (vertical), lens shift [0, 0.07586].
Horizon row 335 of 725 (1288 x 725), vanishing column 644. Focal length 696.4 px at 725 rows.**

`"camera": {"position": [0, 3.2, 0], "target": [0, 3.2, -10], "fov": 55.0, "near": 0.1, "far": 4000, "shift": [0.0, 0.07586]}`
FPS Camera: EyeHeight 125.984 in (3.2 m), StartPitch 0, StartYaw 0, FieldOfView 55.

A level camera with the picture shifted up by 27.5 rows: every upright stays vertical in the frame, as drawn. A pitched camera with the
same horizon would be 2.26 degrees down (the look pass's estimate was horizon 340, fov 60, eye 3.0, pitch 2.1 down: the same camera within its error).

## For the look pass

- **Sky / backdrop direction**: yaw 0, pitch 0. The horizon is row 335 at every column (level camera); a direction e degrees above the
  horizon is at row 335 - 696.4 * tan(e), a degrees right of the axis at column 644 + 696.4 * tan(a). The frame's middle row (362.5) looks 2.26 degrees below the horizon.
- **Ground**: flat, y = 0 everywhere (a 6000 m plane, material `dirt`). A ground row r is 2228.5 / (r - 335) m out (z = -that);
  a column x at that row is (x - 644) * 3.2 / (r - 335) m to the right. Pixels per metre at ground row r: (r - 335) / 3.2.
- **Road** (read off the drawing through this camera, centre line, x right / z): (1.9, -5.7) at the frame's bottom, (1.9, -8.4), (2.4, -12),
  (4.0, -17.8), (4.4, -26.2), (3.8, -37), (2.8, -43) where it disappears between the gate and the tower (row 387). About 3.5 m wide.
  It passes right of the motorbike and the hover bike, left of the far crates, the hut and the tower.
- **What stands where** (x, z; metres): shop -6.4, -11.4 (front faces +x / +z, yaw 32); stall -3.7, -11.0; tall pole -1.2, -11.9; gate -1.6 .. 0.5, -20.2;
  hover bike 1.9, -17.0; motorbike 0.4, -7.4; far crates 5.8 .. 7.2, -17.3; hut 9.8, -23.5; harvester 10.2, -13.3; tower 10.9, -39.8 (skirt radius 5.5 to 6.7 m,
  28 m tall with antennas); crane 16.5, -23.2 on a 2.5 m rock shelf; floodlight 19.7, -23.2 on a 1.4 m block; near pole -3.35, -4.2.
- **Cliffs that are meshes (round two: the canyon as drawn).** `params.MASSES`: each drawn mass is a row of the town cliff columns filling its
  silhouette (left column, right column, top row, depth); all `castShadows: false`. Near ones carry the tint [0.74, 0.46, 0.46, 1], middle ones
  [0.9, 0.68, 0.66, 1], the far buttes none (they take your haze by distance). Columns, top row, depth:
  - upper left behind the shop: x -260..212 off the top at 24 m; 150..278 top 50..58 at 34 m; 255..335 top 108..120 at 40 m; 300..575 top 122..140 at 52 m; 468..602 top 190..200 at 60 m.
  - middle: the tall butte 592..704 top 58 at 130 m; its right shoulder 686..768 top 104..150 at 120 m; left shoulder 478..596 top 106 at 125 m;
    red layers 556..772 top 196..210 at 85 m and 606..762 top 252 at 70 m (this one closes the street: the road ends at about z -65).
  - right of the tower: 925..1012 top 215 at 90 m; 958..1092 top 246..262 at 75 m.
  - right wall: top terrace 1188..right edge top 32..28 at 60 m; steps 1102..1204 top 150..106 at 56 m and 1060..1120 top 205..180 at 52 m;
    the nearer dark mass 1188..right edge top 170 at 32 m; low mass behind the shelf 1058..1196 top 286..300 at 40 m.
  - outside the frame (`params.CLIFFS`): left near wall x -24..-27 from z +22 to -9, right near wall x 30..36 from z +14 to -18, a closed arc behind the camera at z +26..+36.
  **The farthest standing geometry is the tall butte, 130 to 135 m out** (then the two balloons at 400 m). The sky is still clear of meshes over columns
  1005 to 1085 above row 215 (your pale butte right of the planet); the tall middle butte and its shoulders are now meshes, so your painted ones only show around them.
- **Shadow rock**: two blocks off the frame's right edge at (11, -4.5) 6 m tall and (12.5, -2.5) 4 m tall, `castShadows: true`, throw the drawn soft
  shadow over the bottom right of the road. 3 m as first proposed does not reach the frame: the frame's right edge is x 5.5 at z -6 and the sun's shadow
  is 1.12 x the height, so a rock at x 9 has to be about 6 m tall to shade x 2.4 (column 880 at row 650).
- **Doorway glow** has its own material `doorglow` (emissive [0.5, 2.2, 0.3], `params.DOOR_EMISSIVE`); the entity is named "Doorway glow".
- **Colour gains that would need the assets' bake (not layout's):** `SM_Bld_House_01_Alt03A` plaster (white here, warm tan drawn; its roof band is
  orange-brown, drawn red-orange), `SM_Bld_Cantina_01_Alt02B` white (cooler and greyer than drawn; crown panels black, drawn tan),
  `SM_Bld_Pod_01_Alt03B` white. An entity tint would also darken their trims, so none is set.
- **Rocks**: boulders and stones carry the entity tint [0.72, 0.42, 0.45, 1] (`params.ROCK_TINT`): the drawn rocks are maroon, the pack's are orange.
  Gate and its wall carry a plaster tint [1.0, 0.84, 0.62, 1]. Canisters keep the assets teammate's yellow tint [1.9, 1.25, 0.25, 1].

## Camera: how it was found, and how well it fits

The drawing does not have one viewpoint. Three groups of evidence, each consistent in itself:

| Evidence | Horizon row it asks for |
|---|---|
| Tops of things (how much lid shows): stool seats 27 x 9 px, the counter top, near crate's lid, the harvester's deck (rows 365 to 400, seen from above) | 280 to 340 |
| Same model near and far: grey crate 150 px wide at foot row 690 and 60 px at foot row 470 | 325 |
| Edge fit of the near crate with horizon and lens free (`fitc.py`, `fc_crd.log`) | 327, fov 47.5, cost 2.09 against 2.44 to 2.65 at horizon 370 |
| Flat ground: the street is drawn up to row 387, the tower's sill at row 403 | above 385 |
| The shop front's long lines (slopes +0.125 at row 304, -0.07 at row 550) | 440 to 460 |

- **Horizon 335**: everything but the shop front's lines. The look teammate's independent estimate was 340.
- **Level with a shift, not pitched**: the drawn uprights (near pole, both tall poles, tower axis) are vertical to within what I can read;
  a 2.26 degree pitch would lean the near pole 1.8 degrees. Not measurable either way in the drawing, so the level camera is a choice.
- **Lens 55**: NOT pinned by a fit. For a level, shifted camera the lens only stretches depth (z = f * 3.2 / (row - 335)); every ground x, height and pixel
  size is the same at any lens. The crate fit preferred 47.5, the look pass's lid angles 60; edge fits of the harvester at 45 / 55 / 68 cost 2.02 / 2.03 / 2.15.
  55 is the middle. If someone wants another lens: change `FOV` in `params.py`, every object keeps its pixels.
- **Eye 3.2 m**: a pure scale choice (it multiplies every size and distance). 3.2 makes the shop's width scale 0.75 and its door 2.0 m, stools 0.59 m.
- **Edge fits did not work here.** Costs stayed flat (2.0 to 2.5 for the harvester and crate, 3.8 for the shop) and several runs walked to visibly
  wrong poses (`fitc_veh_all.jpg`: scale 0.49 at yaw 0). Every pose below is by eye from contact sheets and blends, then checked by projected boxes.

## How to regenerate

`./render.sh [out.png] [width] [height]` runs `gen.py` (writes `../../../town.json`, never hand-edit it; reads `../environment.json` for the environment
block and material overrides) and renders headless. All numbers are in `params.py`; `scene.py` builds the objects. Tools: `solo.sh groups x0 y0 x1 y1 zoom`
(only those groups on a plain background: reference | render | blend), `poses.py` / `ys.py` (one model at several poses / yaws beside the reference),
`pairs.py tag` (reference | ours crops of every object into `pairs/`), `cmp.py` (side by side, blend), `measure.py` -> `measure.txt`, `two.py` (pose from
two landmarks), `ortho.py` (a model with a 1 m grid), `view.py` (turntable), `walk.py` (the scene from other viewpoints), `grid.py`, `fitc.py`.

## Objects: pose and how each yaw was decided

Foot = the pixel that sees the model's origin on the ground. Scale is on the pack's size.

| Object | Model | foot (col, row), yaw, scale | Yaw decided by |
|---|---|---|---|
| Shop | `SM_Bld_House_01_Alt03A` | 255, 530, yaw 32, 0.75, height x 1.27 | `poses_shop.jpg`: at 32 the roof band, both vent strips, the lintel and the door land on the drawn ones; 38 to 48 (from the foot corners) pushes the right end 30 px in |
| Neon sign | `SM_Prop_Sign_04_Neon` | stand at pixel 402, 249 on the roof slab (shop-local 4.1, 5.4, -4.2), yaw 40, 0.93 | drawn board's left edge is the taller one (120 px against 100) and it is 0.78 as wide as tall: 8 degrees more turned than the shop |
| Stall counter | `SM_Bld_Bar_Table_01_Alt02B` + end | two landmarks: front foot corners at (340, 565) and (548, 540): yaw 23.4, 0.794, height x 1.05 | the two drawn foot corners |
| Canopy, roast | `SM_Bld_Bar_Center_01_Alt05B`, `SM_Prop_Cantina_Slug_L_01_Roast` | over the counter's middle, underside 1.5 m, 0.73 / 0.5, counter's yaw | follows the counter |
| Stools | `SM_Prop_Chair_Stool_01` | feet (467, 578), (513, 566), (548, 555), 0.81 | round |
| Awning | `SM_Bld_Tent_02_Insert_02_Alt03C` | wall corners at (392, 349) and (522, 356) above foot rows 527 / 506: yaw 36.6, 0.98, length x 0.48, pitched 14 down | the wall it hangs on |
| Tower | `SM_Bld_Cantina_01_Alt02B` | 835, 391, yaw -8, 0.654, height x 1.5 | porch door and central pipe sit just right of the axis in the drawing (assets: -5 to -10); the tower is near round, +-10 is not visible |
| Rusty Airlock sign | `SM_Prop_Sign_02_Alt02B` | tower-local (-2.4, 4.1, 7.3), tower's yaw, 3.0 x the tower's scale | flat on the tower's front |
| Hut + awning | `SM_Bld_Pod_01_Alt03B` + insert | 935, 430, yaw 22, 0.57, height x 1.25 | `poses_hut.jpg` at -10 / 20 / 35 / 50 / 65: drawn pipe end 40 px, door face 75 px; 20 gives 45 : 85, 35 gives 50 : 55 |
| Harvester | `SM_Veh_Harvester_01` | 1175, 502, yaw 12, 0.44, height x 0.96, length x 0.75 | `ys_veh*.jpg`, `poses_veh.jpg` at 2 to 65: the cab's face is nearly frontal and the wheels are 0.6 as wide as tall; 20 and up shows too much side, 2 hides the third wheel |
| Crane + claw | `SM_Prop_Crane_01_Raised_Alt02B`, `SM_Prop_Crane_Claw_01_Short` | 1140, 431 lifted 2.5 m, yaw -92, 0.60; claw 0.9 | boom's drawn run 155 px left for 185 px up: at -70 it ran 115 left for 150 up; -92 gives 150 / 180 |
| Floodlight | `SM_Prop_Spot_Light_01` | 1235, 431 lifted 1.37 m, faces the camera, 1.2 wide, 1.7 tall | both heads are drawn square to the viewer |
| Motorbike | `SM_Veh_Bike_01_Alt02B` | wheel contacts at (603, 623) and (765, 649): yaw 69.2, 0.547 | the two drawn wheel contacts |
| Hover bike | `SM_Veh_Bike_02_Alt04B` | 720, 466, 0.3 m up, yaw 115, 0.8 | fairing right and up, rear rotor left, front rotor right and lower (assets: about 110); not sheeted finer |
| Near crate | `SM_Prop_Container_07_Alt01B` | 207, 661, yaw 82, 0.42 | `ys_crate.jpg` at 45 degree steps: window side left, console end right only near 90; at 72 the end took 40 % of the width (drawn 25 %) |
| Near bin | `SM_Prop_Container_04` | 342, 668, yaw 58, 0.32 | `ys_bin.jpg`: SYNCOMM end to the right front, long side left: between 45 and 90 |
| Far crate, bin | same | 875, 462, yaw 80, 0.33; 938, 466, yaw 68, 0.38 | as the near pair, seen the same way |
| Gate | `SM_Bld_Wall_Arch_01` + `SM_Bld_Wall_01` | front foot corners (590, 446), (660, 444), top row 331: yaw 10.3 | its two drawn foot corners |
| Poles | `SM_Prop_Power_Pole_01/03_Brown` | columns 572, 722, 632, 560, 618, 700 by foot and top row; the near pole at column 88, 4.2 m out | round |

Projected box minus the box read off the drawing (px; left, top, right, bottom; `measure.txt`; the boxes hold antennas, handles and hidden parts, and the
harvester's right side is cut by the frame): Neon sign +13 +13 +17 -11; Tower +2 +12 +10 +2; Rusty Airlock sign -4 -3 -10 +16; Hut -11 +3 -3 +6; Crane -6 +6 +12 -1; Harvester -5 -14 +113 +11; Motorbike -0 +7 +0 -2; Hover bike -5 -3 +16 -9; Crate -27 -7 +12 -9; Bin -10 +0 +11 -6; Floodlight -1 +3 +2 +1; Gate -2 -0 +3 +2; Stall canopy -1 -3 -5 -1.

## Cheats, all of them

1. **Sizes.** The drawing's big things are small against its small things. With stools at 0.81 and the shop at 0.75: harvester 0.44 (the 17.2 m model
   becomes 5.7 m long with the squeeze below), tower 0.654, hut 0.57, motorbike 0.55, hover bike 0.8, crates 0.33 to 0.42, bins 0.32 to 0.38, crane 0.60.
2. **Shop** 1.27 times taller than its width's scale. **Tower** 1.5 times taller. **Hut** 1.25 times taller.
3. **Harvester** squeezed: height x 0.96, length x 0.75 (the drawn one is short and chunky).
4. **Crane on a 2.5 m rock shelf, floodlight on a 1.37 m block**: their drawn feet (rows 355, 390) are above where flat ground is at their size.
   The shelf (`params.BLOCKS`) fills in to the right wall. Floodlight 1.2 wide by 1.7 tall.
5. **Awning** pitched 14 degrees and shortened to 0.48 (the pack's is a level 5.5 m canopy); its two legs stand on the ground where the drawing has one diagonal brace.
6. **Counter** 5 % taller; canopy hung with its underside at 1.5 m.
7. **Gate**: the arch panel takes 80 % of the block with plain wall each side, thickened 4.1 times; plaster tint.
8. **Near pole** at the pack's girth, raised 0.25 m, with a cream block (a plaster wall post scaled to 0.38 x 0.6 m) over its orange collar at the drawn rows 365 to 465. Other poles 0.95 to 1.2 stouter than tall.
9. **Cables**: chains of primitive cylinders along each drawn sag (round three). **Banner** hangs in one plane 44.6 m out, not between the two poles it is drawn on (they are 30 and 39 m out).
10. **Rocks** scaled on each axis to their drawn boxes and tinted maroon. **Cliff columns** scaled in height, some in width.
11. **Doorway**: a dark green lit card over the closed panel door, three of the pack's green glyph screens on it and a lamp strip (stand-in until the look pass's note). **Canisters** are plain primitive cylinders with a yellow material (`canister`), not a pack model: the pack's cylinder prop is dark green under any tint and the nub plants read as bushes; **cacti** a finger tree at 0.07 to 0.11.
12. **Balloons**: 400 m out, 2 and 3.6 times the pack's size.
13. **Shadow rock** off the right edge (6 m and 4 m blocks), there only to cast the drawn foreground shadow.
14. **Far butte** lowered to 29 m so the pass paints the pale one above it.

## Round two (after the coordinator's review)

- Cliffs rebuilt as stacked terraces at the drawn silhouettes (above). Rock piles in both bottom corners: 15 boulders (the pack's faceted flat rocks scaled to drawn boxes, tint [0.62, 0.33, 0.36, 1]).
- Near crate 0.44 at foot 205, 667; near bin yaw 42, 0.36 (`ys_bin.jpg`: the lettered end faces the viewer's right front at 45), foot 340, 676.
- Four posters placed by pixel on the shop's leaning front (`shop_local`): notes 154, 422; pink 212, 457; note 192, 506; creature 148, 660.
- Harvester re-checked against the wheels and the cab's face: the picture shows three wheels on the side towards the viewer (six in all), as ours does;
  the face lands at about 1205..1250 x 395..440 against the drawn 1195..1245 x 395..440. Yaw stays 12.
- The assets teammate re-baked the shop, tower, hut and harvester while this round ran (warmer plaster, red-orange roof): renders taken during the
  conversion came out white; the finals are from after it.
- `final.sh`: bands error went from 17.6 to 22.1: the pass was tuned on the first layout, and the frame now holds much more dark near cliff.

## Round three

- **Cables**: eleven thick dark spans (`params.CABLES`), each a chain of 12 short primitive cylinders (0.075 m, material `cable`) along a parabola with the
  drawn sag: three from the near pole's head to the centre pole (sags 0.5 / 1.3 / 2.3 m), one in from the top left corner, loops down to the shop roof and the
  sign, two on to the tower's left shoulder, one to the pole at 722, one off to the right, one between the far poles. The pack's cable models are gone.
- **Near pole**: tint [0.42, 0.27, 0.22, 1], 0.85 girth; cream block 0.30 m at rows 440..500. A thin cliff column at (-8.3, -9.4), 4.4 m, hides the house model's tank.
- **Foreground shadow**: one off-frame block at (9.0, -2.9), 5.2 x 4.6 m, 5 m tall, `castShadows: true` (sun [-0.674, -0.66, -0.329]: a point h up shades the
  ground 1.02 h to the left and 0.5 h away). Its shadow's left edge runs from about (840, 645) down to (890, 725), the far edge along row 645.
- **Canisters**: `SM_Prop_Canister_Cluster_01 / _02 / _01` at the drawn spots (`params.CANS`), no tint. The primitive cylinders are gone.
- **Stall**: canopy 0.76 with its underside at 1.56 m (drawn rows 400..440); seven small emissive lamps along its lower front edge (primitive spheres, material
  `lamp`); a translucent box (material `glass`, opacity 0.2) 2.6 x 0.75 counter metres from the counter top to the canopy, the roast inside.
- **Neon sign**: yaw 58 (was 40), 0.88, base at pixel 390, 264 at 4.6 m (inside the roof boxes, so it overlaps the band's top). Decided from the drawn
  board's edges: left 125 px tall, right 100: for a flat board that asks for 48 degrees off the view, which no honest board width fits; 37 degrees (yaw 58) is the compromise.
- **Doorway**: ONE card "Doorway glow", 0.8 x 2.2 m, material `doorglow` emissive [0.5, 2.2, 0.3] x 0.12; screens and lamp dropped.
- **Cliffs**: the right wall's top terrace and steps are untinted now and moved clear of columns 1005..1090 (the pale butte is the pass's again);
  the 70 m red layer moved to 100 m so the street runs on past the gate. Tops above the eye cannot show their lit ledges from this camera, and the wall's
  street face looks away from the sun: the terrace reads lighter, not sunlit.
- **Bunting**: ten red and white cloth panels (primitive boxes) on a 1.3 m sag between the far poles at columns 632 and 720; the pack's sign board is gone.
- **Primitives in the scene** (all approved or asked for): cable segments, bunting panels, glass case, canopy lamps. Everything else is a pack model.
- `final.sh`: bands error 17.5 (was 22.1 after round two), lit ground (227, 123, 75), shadow (141, 64, 55).

## Round four

- `town.json` regenerated on the look pass's new `environment.json` (ambient [0.42, 0.31, 0.25]).
- **Shadow caster**: the look pass's spec, ONE primitive box (`params.SHADE_BOX`, material `shade_rock`): centre (8.5, -2.0), 5 x 4 x 6 m, yaw 8, so its far
  top edge's right end is at z -5.35. Off-frame in the start view (a plain dark box when walked up to). The harvester's plough is in sun again. The shadow's
  far edge lies along row 675 from column 818; the drawn edge rises from (880, 725) to about (1060, 615): ours is flatter and 60 px further left at the bottom.
- **Harvester's own shadow**: it casts and stands on y = 0 (wheels' lowest vertex 0.0). With the sun's new -z part its shadow falls 2.75 m left and 1.35 m
  away: over the paving slab and the ground behind it, rows 465..500, columns 900..1010 (`hs.jpg`).
- **Lit ledges** (`params.LEDGES`): ten of the pack's flat rocks leaning on the terraces, pitched 28 to 36 degrees towards the camera (a top face at
  row 80 is 20 degrees above the eye, so a few degrees of tilt would not show it): five on the right wall's steps, five on the upper left cliff.
  They read as sloping lit ledges, not as flat terrace tops. Right step moved to columns 1165..1235; the low one to top row 240..222.
- **Shop's lower wall**: no flat panel in the pack's models here, so thin primitive boxes on the leaning front (`params.SHOP_PANELS`): a brown frame
  round the doorway and a dark recess wall behind the stall under the awning (0.3 m proud of the plaster). The buttress keeps the model's own orange
  X-braced panel (a box over it hid the brace).
- `final.sh`: bands error 16.0, lit ground (226, 120, 71), shadow (135, 61, 52).

## Round five (finishing pass)

- **Shop**: mesh swapped to `SM_Bld_House_01_Alt03A_Panels` (same pose); the braced leaf `SM_Bld_Door_Large_01_Panel` stands on the lower wall at
  shop-local (-3.1, 0, 1.92), scale [2.2, 1.25, 1] x the shop's (pixels about 125..205 x 420..560; drawn strut 120..250 x 410..560). My brown door frame
  boxes are removed; the dark recess wall behind the stall stays.
- **Shadow caster** dressed with six of the pack's flat-topped blocks around and over the box (`params.SHADE_DRESS`, `castShadows: false`, so the shadow
  is still the box's): from the street it is a dark rock pile (`out/town/walk/view_5.jpg`).
- **Upper left ledges**: the two that read as slabs stuck on the wall are gone; three remain there.
- **Walk-around** (`walk.py`, views in `out/town/walk/view_1..6.jpg`): behind the camera, from the tower's door looking back, from beside the harvester,
  from above the shop, the shadow pile from the street, the shop's back from the gate. Ground everywhere, canyon closed all round, nothing floating found;
  buildings and the hut read sensibly from behind. Seen from above the cables all run to the near pole's head, as built.
- `final.sh`: bands error 14.8, lit ground (226, 120, 71), shadow (136, 62, 53) (reference 222 120 78 / 140 70 60).

## Primitives in the scene (everything else is a pack model)

| What | Mesh | Material | Count |
|---|---|---|---|
| Ground | plane | `dirt` | 1 |
| Cable segments | cylinder | `cable` | 132 (11 spans x 12) |
| Bunting panels | box | `bunting_red` / `bunting_white` | 10 |
| Glass case | box | `glass` (translucent, opacity 0.2) | 1 |
| Canopy lamps | sphere | `lamp` (emissive) | 7 |
| Shadow caster | box | `shade_rock` | 1 (hidden in pack rocks) |
| Recess wall behind the stall | box | `recess` | 1 |

The doorway card is the pack's screen insert quad with the `doorglow` material.

## Cheats added after round one (the numbered list above still holds except where replaced here)

- Cables and bunting are primitives, not the pack's cable and banner models (items 9 of the list).
- Near pole: pack girth x 0.85, dark brown tint, a plaster wall post scaled to a 0.30 m cream block (replaces item 8's numbers).
- Neon sign yaw 58, 0.88, its base 0.5 m inside the roof boxes.
- A thin cliff column beside the shop hides the house model's tank.
- Cliffs: rows of columns scaled to drawn silhouettes, tinted by distance; ten flat rocks pitched 28 to 36 degrees as lit ledges.
- Foreground shadow from an off-frame box; canisters are the assets teammate's recoloured fuel tanks; glass case and lamps as above.
- Crate 0.44, bin yaw 42 at 0.36, canopy 0.76 with its underside at 1.56 m, harvester height x 0.96.

## What does not line up, and why

- **The drawing has no single viewpoint** (table above). The camera follows the tops, the sizes and the ground; the shop front was matched by its
  own pose and lands well, but that is a pose made to fit, not a camera that explains its lines.
- **Harvester (model).** Even squeezed it is longer and lower than drawn: wheels about 45 px against the drawn 57, the plough runs out of the frame as drawn.
- **Tower (model).** Squatter crown, black crown panels; at height x 1.5 the roof ring is 10 px wider on the right.
- **Shop (model).** Roof boxes where the drawing has a smooth band; no creature badge; the doorway is a card on a closed door; the braced leaf covers 80 px of the drawn 130 px strut panel.
- **Stall.** The glass case is a plain box; the canopy is the pack's red-topped piece, not a striped box; the counter's front is 14 to 18 px shorter at the bottom than drawn.
- **Near pole.** Banded red-black where the drawing is plain dark brown; the cream block reads wider than the drawn 40..100; no cable arms.
- **Near crate.** Box 37 px wide on the left (handles and the turned end), bottom on the drawn row.
- **Foreground shadow.** Its far edge is flat along row 675; the drawn one rises to the right to about row 615 at the rock pile.
- **Hover bike (model).** Smaller rotors, no white fairing; 16 px long on the right.
- **Cliffs.** Silhouettes follow the drawing within about 20 px; the faces are plain columns, flatly lit: the drawn ledges (lit orange strips on dark faces) are not there, and the upper left mass has one step where the drawing has three.
- **Rocks (models).** Faceted slabs; the drawn boulders are wedges. Small stones are placed by eye.
- **Cables.** Eleven sagging spans; the insulators and the small loops lying on the shop's roof are not built.
- **Not built:** the wall posters' exact art, the lamp beside the door, the pipes on the shop's left end, far street clutter beyond the gate.
