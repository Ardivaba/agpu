# Frontier Town: the look

Camera estimate and light first (layout is waiting on them); the pass, the knobs and the refit follow below.

## Camera estimate (reference 1288 x 725)

The picture reads as a raised view through a wide lens, not a 1.7 m eye through the 40 degree lens of the camp.
Three independent measurements and what each says:

| measured | value | what it says |
|---|---|---|
| tops of things: how open they are drawn | stool seat at row 536 is an ellipse 27 x 9.5 px (seen 20 degrees from above); the near crate's lid (rows 555 to 600) against its front (600 to 690): about 17 degrees; the far crate's lid (rows 422 to 432) against its front: about 9 degrees | two rows with two angles give the focal length and the horizon together: **horizon row about 340, focal length about 620 px = fov about 60 vertical** (the range that fits is horizon 310 to 385, fov 52 to 68) |
| sizes of known things against their distance below the horizon, horizon 340 | door (rows 400 to 550): 2.2 m at eye 3.1; stools (43 px, 0.6 m): 3.06; the motorbike's wheel (55 px, 0.6 m): 3.07; near crate (0.8 to 0.95 m): fits; rover wheel comes out 0.88 m, the tower 17 m tall with a 2.8 m door, 32 m away | **eye about 3.0 m above the street**, flat ground: every object agrees within 10 %. (With the horizon at 440 and a 1.8 m eye the near things also fit, but the tower's base, the hut and the far crate would then stand ABOVE the horizon: the street would have to climb 3.7 m. With fov 40 the open tops cannot be had at all.) |
| far end of the visible ground | the street runs up to row 385 behind the arch; the tower's door sill is at row 400 | the horizon is above row 385 |
| the shop front's long lines | lintel at row 350: level. Slats (255, 287) to (475, 315), roof's lower edge (125, 247) to (520, 302), roof's top edge (155, 197) to (510, 267) | level at 350 agrees with a horizon near 340; the three upper lines do not meet in one point (they cross row 340 at x 670, 790 and 880), so the front runs away from the viewer towards about x 780, 15 degrees right of the view axis, and is not exact |

**Final camera (layout's, `layout/NOTES.md`): position [0, 3.2, 0], level, yaw 0, fov 55, lens shift [0, 0.07586]:
horizon row 335, focal length 696.4 px.** The same camera as the estimate below within its error (a level camera with
the frame shifted keeps the uprights vertical, as drawn). The pass's `REF_*`, `HORIZON_ROW` and `ROAD` are set from it
(`setcam.py`); the table of distances below is for the first estimate (multiply depths by about 1.2 for the final one).

My first estimate, as sent to layout:

| | value |
|---|---|
| horizon | row 340 (+- 25) |
| fov | 60 vertical (focal length 620 px at 725 rows) |
| pitch | 2.1 degrees DOWN (the horizon is 22 rows above the frame's middle) |
| eye height | 3.0 m |
| heading | down -Z; the sky's zero. Tell me the final yaw and pitch: `SKY_YAW_DEG` and the backdrop's reference camera follow |
| far | 4000 (the pass treats depth >= far as sky) |

Distances this camera gives on flat ground (depth = 3.0 x 620 / (row - 340), sideways = (x - 644) x depth / 620):

| what | ground contact (x, row) | depth | sideways |
|---|---|---|---|
| near crate (bottom left) | (200, 690) | 5.3 m | -3.8 m |
| motorbike, rear and front wheel | (603, 622), (765, 648) | 6.6 m, 6.0 m | -0.4, +1.2 m |
| stools | (470, 575) | 7.9 m | -2.2 m |
| shop door sill | (290, 550) | 8.9 m | -5.1 m |
| rover, front left wheel | (1095, 515) | 10.6 m | +7.7 m |
| blue hover bike (its shadow) | (740, 470) | 14.3 m | +2.2 m |
| far crate | (870, 472) | 14.1 m | +5.1 m |
| arch, foot | (630, 425) | 21.9 m | -0.5 m |
| red and white hut, foot | (920, 420) | 23 m | +10 m |
| tower, door sill | (800, 400) | 31 m | +7.8 m |
| planet | centre (990, 100), radius 98 px | sky: 29 degrees right, 18.7 degrees up, radius about 6.9 degrees |

## Sun

Measured on the ground with the camera above (direction is the way the light travels, camera looking down -Z):

| object | what its shadow does | gives |
|---|---|---|
| motorbike | the rear box (85 px above the rear wheel's contact, 0.92 m) lands 100 px to the left and 8 rows up, at (500, 612): 1.09 m left, 0.2 m away from the viewer | 42 degrees up, 10 degrees away from the viewer off straight left |
| rover | shadow reaches 150 px (2.6 m) left of the hull's left end, hull top about 2.3 m; it lies level with the wheels, a little of it nearer than them | 41 degrees up, straight left |
| loose stones on the road, (885, 525), (960, 565) | short shadows straight to the left, level in the frame | straight left |
| stools, stall | shadows to the left along the paving | left |
| rocks bottom right | shadow runs 200 px left from a 120 px rock, its upper edge dropping to the left | left, slightly towards the viewer: about 35 degrees up |
| lit and shaded sides | the tower's right side and front are lit, its left side shaded; the right-hand cliffs' faces towards the street are in shade with lit tops; the left-hand cliffs and the shop's front are fully lit; the awning shades the wall below it nearly to the ground | sun on the right, level with the viewer or a little behind |

**Sun direction `[-0.74, -0.66, -0.10]`**: from the right, 41 degrees above the horizon, 8 degrees behind the viewer's
right. Shadows are 1.15 x an object's height, to the left.

## Environment (the live copy is `environment.json`)

```json
"environment": {
  "sky_top": [0.14, 0.62, 0.68], "sky_horizon": [0.62, 0.86, 0.78], "sky_ground": [0.60, 0.20, 0.10],
  "sun": { "direction": [-0.674, -0.66, -0.329], "color": [1.0, 0.90, 0.74], "intensity": 4.6, "size": 0.6, "shadows": true },
  "ambient": [0.42, 0.31, 0.25],
  "fog": { "color": [0.88, 0.60, 0.52], "density": 0.0 },
  "shadows": { "distance": 50, "bias": 0.05, "normalBias": 0.04, "softness": 0.5, "strength": 1.0 },
  "exposure": 1.0,
  "bloom": { "enabled": true, "intensity": 0.07, "threshold": 1.0, "knee": 0.5 }
},
"materials": { "dirt": { "color": [0.52, 0.115, 0.054, 1] } }
```

- **Sun orange, ambient cool.** Measured on the laid-out scene's ground (pixels found by depth, `gstat.py`), without
  the pass: the picture's lit road is (222, 120, 78) and its shadows (140, 70, 60): less red and far more blue than
  the lit ground times a factor. The first guess (sun `[1, 0.86, 0.68]` x 4.4, ambient `[0.50, 0.36, 0.36]`) gave lit
  (218, 120, 70), shadow (162, 53, 29): shadows a saturated blood red. With the sun's blue taken out and put into the
  ambient the lit ground stays and the shadows come out (145, 63, 50); with the last ambient `[0.35, 0.50, 0.76]` and the pass
  on top: lit (225, 118, 78), shadow (152, 65, 56).
- **Shadows: distance 50, softness 0.5**: crisp, as drawn; 50 m covers everything up to the tower (33 m out).
- **Bloom on, 0.14**: the neon sign, the doorway and the stall's lamps are the only things over 1.
- **Fog 0**: the haze is in the pass. **Exposure 1, default ACES.**
- `dirt` `[0.50, 0.105, 0.047]`: with the pass's ground detail on top the lit road is (220, 120, 76).

## Who draws which cliffs (proposal for layout)

| in the picture | who |
|---|---|
| left cliff behind the shop (x 0 to 290, rows 0 to 250) | mesh |
| right cliffs: the tall lit-topped mass (x 1080 to 1288, rows 30 to 400) and the darker masses under it down to the rover | mesh |
| red layered mesas down the street, left of the tower (x 480 to 760, rows 190 to 330), and right of it behind the crane (x 960 to 1090, rows 240 to 330) | mesh (within about 150 m: they take the pass's haze by distance) |
| rocks in the bottom corners | mesh |
| the tall pale butte in the middle (x 590 to 700, top row 60) and its shoulders (x 480 to 760, rows 115 to 200) | the pass |
| the pale pink butte right of the planet (x 1005 to 1085, rows 140 to 240), the pale ridges at rows 180 to 260 either side of the tower | the pass |
| sky, planet | the pass |
| balloons | models |

The pass's far layer is drawn only where the scene has sky, goes all the way round, and is a function of the view
direction: it turns with the camera and does not slide when the camera walks. A mesh in front simply covers it.

**For layout: the cliffs on the right must not shade the street.** With the sun 41 degrees up from the right, a 26 m
cliff 20 m to the right of the road puts the whole street in shade (it did in my stand-in). In the picture the street
is in full sun and only the rocks in the bottom right corner and the rover shade it. Give the cliffs and far mesas
`"castShadows": false`; keep it on for the bottom right rocks, the rover, the buildings and the props.

## The pass (`town_pass.glsl`)

Developed in the private project `skytest/` (`skytest/image.glsl` is the working copy; `install.sh` copies it to
`town_pass.glsl` only if it compiles, runs `tools/build_passes.sh` and renders all five scenes to `project_<scene>.png`).

- **Sky, planet and far buttes are painted in the picture's own pixels.** A view ray is turned into the pixel of the
  1288 x 725 picture it would land on for the matched camera (`REF_FOV_DEG`, `REF_PITCH_DEG`, `REF_YAW_DEG`,
  `REF_SHIFT`: constants, not the live camera). So they are a function of the world direction alone: they turn with the
  camera, do not slide when it walks, and from the start view they sit exactly where the picture has them. The picture
  is a wall facing the start view that bends into a cylinder round the viewer past 46 degrees to either side (outside
  the start frame): there the picture's x runs on evenly with the azimuth and a row is an elevation, so the horizon
  stays level and there is a sky and a skyline whichever way the camera turns (`moved_cameras.png`: four other views).
- **Sky**: nine colour keys by row sampled on the picture's bare sky at x 700 to 780 (row 10 (110, 211, 217) to row
  170 (199, 237, 226)), paler and warmer towards the right as measured at x 300 to 420 and 1100 to 1180 (+25, +12, +2
  per 600 px); above the picture it goes on to a deeper teal, under row 170 to a pale cream on the horizon.
- **Planet**: a true disc in the sky (so it stays round when looked at), centre and radius given in picture pixels
  (`PLANET_PIX`, `PLANET_RADIUS_PIX`). A pale shell, whole and bright on its sunlit right with a soft halo off that
  limb; towards the left it breaks into angular white shards with the teal between them, fewer and smaller the
  further left, over a body that is hardly more than the sky. `PLATE_FREQ`, `PLATE_SEED` change the shards.
- **Far buttes** (`BUTTES = 1`): two layers drawn only where the scene has sky, skylines read off the picture: the
  tall butte in the middle with its shoulders (x 380 to 880), and the palest layer (the butte right of the planet,
  low ridges, x 840 to 1150). Lit cap, lit and shaded faces, faint strata, haze over the feet. Outside the stretch the
  picture shows, both carry on as made-up mesas by azimuth, closing behind the viewer without a seam. Any mesh in front covers them.
- **Haze**: by distance on the geometry, towards the far mesas' pale pink (`HAZE_COLOR`), nothing inside `HAZE_START`.
- **Ground**: on pixels level with `GROUND_Y`, fixed to the world through the depth, multiplying the scene colour so
  shadows stay on top. The road is a centre line traced on the picture (`tracks.py`: nine picture points from the
  bottom edge at x 880 up the curve to the tower's door, put on the ground through the camera and smoothed: `ROAD`,
  world x, z). Along it: seven vehicles' passes, each a pair of thin ruts that wanders and comes and goes, two broad
  churned bands where the wheels run with a paler strip between, streaks dragged along the road, darker edges; all
  over: blotchy dirt, flecks, and small stones with a lit side and a short shadow away from the sun (`SUN_XZ`).
- **Glow**: soft discs in the air at world positions (`GLOW_POS`, `GLOW_SIZE`, `GLOW_COLOR`: sign, doorway, stall
  lamps), hidden by anything in front of them; on top of the scene's own bloom.
- **Light wrap, grade, a mild vignette.**

| knob | value | meaning |
|---|---|---|
| `REF_FOV_DEG`, `REF_PITCH_DEG`, `REF_YAW_DEG`, `REF_SHIFT` | 55, 0, 0, (0, 0.0759) | the camera the picture was matched with (`setcam.py` writes them and `ROAD` from `layout/params.py`) |
| `HORIZON_ROW` | 335 | the row the far layers stand on |
| `SKY_LIFT` | 0 | rows: raises sky, planet and buttes together |
| `PLANET_PIX`, `PLANET_RADIUS_PIX` | (981, 103), 98 | the planet in the picture: it lands on (990, 100) (a true disc that far off the lens's axis is drawn stretched outwards) |
| `PLATE_FREQ`, `PLATE_SEED` | 3.3, (4.3, 9.1) | the shards |
| `BUTTES` | 1 | 0: sky only |
| `HAZE_DENSITY`, `HAZE_START`, `HAZE_MAX`, `HAZE_SHADE`, `HAZE_COLOR` | 0.0035 /m, 60 m, 0.60, 0.45, (237, 176, 156) | nothing inside 60 m; 200 m is 39 % (round two) |
| `WRAP` | 0.35 | sky light over silhouettes |
| `GROUND_Y` | 0 | the street's height |
| `TRACKS`, `WORN`, `EDGE`, `DIRT`, `STONES` | 0.30, 0.08, 0.20, 0.10, 0.30 | ruts, the road band's darkening, edge patches, blotches, stones (0: off) |
| `GROUND_SHADE`, `GROUND_SHADE_AT` | (0.84, 1.40, 2.40), (0.80, 0.67) | cast shadows on the dirt go a cool brown (round three) |
| `NEON`, `NEON_REACH` | 0.55, 0.011 | the tight green halo round bright neon green |
| `GROUND_GAIN` | 1.26 | the detail darkens more than it lightens: puts the ground's mean back |
| `ROAD_HALF`, `ROAD` | 2.0 m, 21 points | half the road's width, its centre line (world x, z) |
| `SUN_XZ`, `SHADOW_LENGTH` | (-0.90, -0.44), 1.15 | for the stones' shadows: keep with the sun direction |
| `GLOW_POS`, `GLOW_SIZE`, `GLOW_COLOR` | four rows | sign, doorway, the light on its sill, stall lamps (`setglow.py` sets the positions from the layout's entities) |
| `GRADE_GAMMA`, `GRADE_GAIN`, `GRADE_CONTRAST`, `GRADE_SATURATION`, `GRADE_LIFT` | (1.04, 1.0, 0.94), 1, 0.30, 1.0, (0.035, 0.032, 0.050) | |
| `GRADE_WARM` | (1.05, 0.98, 0.90) | a warm cast on pale, unsaturated tones from the mids up |
| `BOUNCE`, `BOUNCE_FILL` | (1.06, 1.0, 0.95), (0.060, 0.026, 0.018) | the red ground's light on shaded upright faces: a cast on pale things, a fill in the darkest |
| `DOOR_POS`, `DOOR_RIGHT`, `DOOR_NORMAL`, `DOOR_HALF`, `DOOR_ROOM` | from `doorfit.py`, 1 | the doorway card the room is painted into |
| `VIGNETTE`, `VIGNETTE_COLOR` | 0.14, (64, 8, 26) | on the geometry only: the picture's bare sky has none |

Tools here: `refcam.py` (the camera; reads `layout/params.py`), `tracks.py`, `setcam.py`, `mktest.py` (the stand-in of
boxes; `empty` for bare ground), `run.sh`, `install.sh`, `mkreal.py` / `real.sh look|raw|depth` (a private copy of the
laid-out `town.json` with `environment.json` applied), `bands_t.py` (region table), `gstat.py` (lit and shadowed ground colour), `skyerr.py` (bare sky error over an empty
scene), `tonefit_t.py` (grade fit on the street's regions), `setk.py`, `setglow.py`, `wpos.py`, `final.sh` (redoes
every final render and number on the layout as it stands), `sbs.py`.

## Refit on the laid-out scene

Measured numbers (1288 x 725; `look_side_by_side.png`, `look_ref_before_after.png`, `look_final_1288.png`,
`look_final_2576.png`; all on a private copy of `town.json` as the layout stood, with `environment.json` applied):

| | first delivery (first environment, pass by eye) | refitted | the picture |
|---|---|---|---|
| lit road (ground pixels found by depth, inside 25 m) | (199, 92, 48) | (225, 118, 78) | (222, 120, 78) |
| shadow on the road | (157, 49, 24) | (152, 65, 56) | (140, 70, 60) |
| region table, all (`bands_t.py`: 34 regions, luminance percentiles and mean colour) | 19.10 | 17.90 | |
| luminance percentiles / mean colour | 19.53 / 18.38 | 18.86 / 16.30 | |
| bare sky over an empty scene (59,779 px, mean abs error R / G / B) | | 3.6 / 2.6 / 2.5, 95th percentile 8 | |
| planet region mean colour | | (221, 246, 236) | (207, 245, 237) |

What changed against the first delivery:

- **Light**: sun `[1.0, 0.80, 0.52]` x 4.7 and ambient `[0.35, 0.50, 0.76]` (were `[1.0, 0.86, 0.68]` x 4.4 and
  `[0.50, 0.36, 0.36]`); shadows distance 50, softness 0.5; dirt `[0.50, 0.105, 0.047]`. Direction unchanged: on the
  real motorbike, stools, harvester and shop the shadows fall to the left as drawn.
- **Grade**: contrast 0.28, saturation 1.06, a lift with blue in it (the picture's darks are a mauve brown), the warm
  cast on pale mid tones raised to (1.17, 0.98, 0.83).
- **Bounce** (new): pale things in shade are a warm brown in the picture (the tower's shaded side (131, 84, 72), the
  hut (120, 73, 65)), while shadows on the ground are cooler than the lit ground. One ambient colour cannot do both, so
  the ambient is set for the ground and the pass warms shaded, pale, upright faces (normal from the depth's own
  slope): tower lower (113, 99, 88) to (123, 91, 76), harvester (119, 93, 85) to (130, 89, 76).
- **Haze** by eye: start 30 m, 0.010 /m, cap 0.72: the street is clear, the canyon's far walls go pale and pink. A
  free fit asks for three times as much, to turn the layout's near right-hand cliff into the pale far butte the
  picture has there: that is a matter of geometry, so the fit was kept to the street's regions (`tonefit_t.py`).
- **Vignette** 0.14 on the geometry only.
- **Backdrop**: closes all the way round (`moved_cameras.png`); skylines re-read from the picture's lowest sky row per
  column.
- **Glow**: four rows placed from the layout (sign, doorway, sill, stall).

What matches: sky gradient, planet (place, size, shard character, bright right limb), the road's colour lit and in
shade, the tracks' curve and character, the sun's direction, the warm saturated grade, the neon's bloom.

What does not, and whose it is:

| region | the picture | ours | |
|---|---|---|---|
| pale butte right of the planet (x 1025 to 1080, rows 150 to 200) | (231, 163, 141) | (165, 106, 95) | a layout cliff stands there; the pass's pale butte is behind it. Lowering or moving that cliff shows it |
| right cliff top (x 1150 to 1288, rows 60 to 150) | (165, 109, 99) lit | (126, 54, 51) shaded | the layout's cliff is a wall facing the street; the picture's has sunlit stepped tops |
| front shade (x 900 to 1000, rows 670 to 720) | (127, 64, 59) | (214, 106, 71) | the picture's foreground shadow is cast by rock off the frame's right edge: needs a shadow-casting rock at about x +9 to +13, z -3 to -6, 3 m tall |
| rover shade (x 900 to 1000, rows 515 to 550) | (189, 100, 69) | (236, 126, 83) | the harvester's shadow falls short of where the picture has it |
| shop wall | (155, 91, 60) | (199, 131, 101) | the model's plaster is paler than the picture's cream and brown panels: a model colour gain |
| doorway | (107, 80, 28) | green panel | the layout's `Doorway glow` panel is not emissive; the pass adds a soft green over it. An emissive material about `[0.5, 2.2, 0.3]` on it would make it bloom |
| tower upper | (155, 109, 91) | (140, 113, 102) | model whites, cooler than drawn |

Cliff colours are the layout's (its cliff models are already red: in shade (133, 61, 53) against the picture's
(137, 63, 51)); extra tints from here made them worse by the table and were dropped (`mkreal.py tint.<Name>=r,g,b`
tries one). The cliffs carry `castShadows: false`, as asked: the street is in sun.

The layout was still moving when these were made (119 entities at the last render). `final.sh` redoes the glow rows,
the renders, the side by side and the numbers on whatever `town.json` holds; `install.sh` reinstalls the pass. The
table moves by about 0.6 between layout states, so differences under 1 are noise.

## Round two: depth and punch (re-baked models, layered cliffs, the shadow rock)

The first refit was washed out. What was wrong, and what changed:

- **The haze was mine and far too early.** It now starts at 60 m with 0.0035 /m and a cap of 0.60: nothing up to the
  tower and the cliffs beside it is touched; 200 m is 39 %. The far pale layers are the pass's painted buttes.
- **The sun is 26 degrees behind the viewer's right, not 8**: direction `[-0.674, -0.66, -0.329]` (was
  `[-0.74, -0.66, -0.10]`). The shadows on the ground said "straight left", but with that sun every face towards the
  viewer was at a grazing angle and grey: tower body lit (166, 172, 170) against the picture's (222, 168, 130). The
  picture lights its fronts (shop, tower, harvester's flank) and still throws its shadows left: a painter's sun. With
  the new direction the fronts are lit (tower (190, 187, 174) before the grade) and the shadows fall left and a
  little away. `SUN_XZ` in the pass follows (-0.90, -0.44).
- **Grade**: contrast 0.30, gamma (1.04, 1.0, 0.94), lift (0.035, 0.032, 0.050), saturation 1.0; the warm cast on
  pale things is (1.12, 0.93, 0.78) and now reaches from the mid tones up into the highlights (sunlit white is peach
  in the picture): tower body lit (220, 184, 150) against (222, 168, 130).
- **Bounce**: besides the warm cast on shaded pale uprights, a small red fill (`BOUNCE_FILL` (0.060, 0.026, 0.018))
  goes into the darkest upright faces: the cliffs' shaded sides are a deep maroon, not black.
- **The doorway is a painted room** (`doorRoom`): the pass finds the layout's `Doorway glow` card by its place in the
  world (`doorfit.py` measures centre, axes and size from the scene and writes `DOOR_*`) and paints into it what is
  seen through the door, by following the view ray into a box 3 m wide and 2.6 m deep behind the card: green-lit
  walls with shelves of bright screens, ceiling strips, a floor with warm light by the threshold, the dark end of a
  counter and a stool, green air, the frame's shade round the rim. It has depth: it shifts as the camera walks past.
  `DOOR_ROOM = 0` leaves the card as the scene has it. **For layout**: keep one card named `Doorway glow` filling the
  door opening (the picture's is 0.8 m wide and 2.2 m tall: rows 400 to 550 at 10 m); its emissive only feeds the
  bloom round the frame, `[0.5, 2.2, 0.3]` x 0.12 as now is right. The `Doorway screen` inserts and the `Doorway lamp`
  lie in the card's plane and are painted over: drop them, or move the lamp 0.2 m out above the door.
- **Sky**: a shade deeper towards the upper left; the planet's shards whiter and crisper. Bare sky error 3.6 / 3.3 / 2.7.
- `bands_t.py` has two more regions (shop left wall, tower left side): 36 regions.

Numbers on the real project (`look_final_1288.png`, `look_final_2576.png`, `look_side_by_side.png` are renders of
`--scene town` itself; all five scenes render with no validation errors):

| | first delivery on this layout | now | the picture |
|---|---|---|---|
| lit road | (199, 92, 48) | (223, 121, 82) | (222, 120, 78) |
| shadow on the road | (157, 49, 24) | (145, 61, 55) | (140, 70, 60) |
| region table, 36 regions: all | 21.63 | 21.59 | |
| luminance p75 / p95 | 24.6 / 19.4 | 20.1 / 15.3 | |
| luminance p5 / p25 | 22.8 / 22.8 | 24.4 / 28.5 | |

The table as a whole does not move: it is held up by places where the scene and the picture are different things
(below). Its bright end improved, its dark end got worse: the picture's lower mid tones are dark brown panels,
shaded cliff steps and cast shade that the scene has as lit plaster and lit ground.

| region | the picture | ours | whose |
|---|---|---|---|
| pale butte right of the planet | lum 156 to 193 | 50 to 182: a red cliff | layout: a cliff column stands in it |
| right cliff top | (165, 109, 99) | (133, 51, 46) | layout / assets: shaded column, deep red |
| front shade (x 900 to 1000, rows 670 to 720) | (127, 64, 59) | (209, 108, 74) | layout: the shadow rock's shade falls in the corner, not across here |
| shop wall | lum p25 52, mean (155, 91, 60) | p25 128, (198, 133, 99) | assets: plaster where the picture has brown panels and deep shade |
| left cliff | (178, 96, 82) | (186, 67, 49) | assets: cliffs too saturated (gains below) |
| right cliff shade | (137, 63, 51) | (109, 37, 33) | assets: same |

### Colour targets for the assets teammate (`gains.py look_final_1288.png`, table in `gains.md`)

Lit = mean of the brightest 35 % of the region, shade = the darkest 35 %, with the pass on. The gain is what to
multiply into the bake as it stands: (picture / ours) ^ 2.2 on the lit mean.

| region | picture lit | picture shade | ours lit | ours shade | gain |
|---|---|---|---|---|---|
| shop plaster | (236, 156, 97) | (82, 34, 24) | (233, 180, 127) | (156, 81, 64) | 1.0, 0.73, 0.55 |
| shop roof band | (225, 117, 75) | (80, 40, 29) | (209, 109, 63) | (165, 68, 43) | 1.18, 1.16, 1.44 |
| tower body | (222, 168, 130) | (90, 57, 52) | (220, 184, 150) | (73, 49, 48) | 1.0, 0.82, 0.73 |
| hut | (167, 127, 109) | (72, 27, 32) | (161, 137, 102) | (57, 24, 30) | 1.09, 0.84, 1.14 |
| harvester | (230, 171, 128) | (70, 36, 33) | (202, 151, 115) | (60, 35, 38) | 1.33, 1.31, 1.25 |
| cliff near left | (216, 127, 99) | (133, 65, 60) | (197, 73, 51) | (170, 62, 47) | 1.2, 2.6, 3.0 |
| cliff behind shop | (217, 148, 124) | (117, 51, 48) | (218, 116, 77) | (142, 59, 44) | 1.0, 1.7, 2.8 |
| cliff right wall | (170, 93, 71) | (108, 44, 39) | (135, 54, 37) | (92, 27, 30) | 1.7, 3.0, 3.0 |
| rocks, left corner | (159, 80, 62) | (61, 26, 25) | (193, 93, 64) | (138, 42, 40) | 0.66, 0.72, 0.96 |
| rocks, right corner | (133, 55, 47) | (80, 26, 26) | (113, 44, 39) | (75, 23, 30) | 1.43, 1.63, 1.51 |

For the cliffs one gain for all of them: **1.2, 2.2, 2.8** (they are a deeper, purer red than the picture's
salmon-orange; lit they should land near (215, 125, 95)). Their shade against lit is right in the picture's sense only
where a column turns a face away from the sun: the picture's cliffs are stepped, ours are columns facing it.

## Round three: the sign, the road, whites, darks

(The environment block near the top holds the values as they are now; the reasons under it are round one's.)

- **Light: a warm ambient, and the pass cools the ground's shadows.** Sun `[1.0, 0.90, 0.74]` x 4.6 (was
  `[1.0, 0.80, 0.52]` x 4.7), ambient `[0.42, 0.31, 0.25]` (was `[0.35, 0.50, 0.76]`). The blue ambient was there for
  one thing, the cool brown of shadows cast on the dirt, and it turned every white blue in shade (tower's shaded
  side (87, 91, 112) against the picture's warm (164, 111, 69)). The ambient is now the red canyon's bounce: whites
  are cream in the sun and warm grey-brown in shade (tower shaded side (145, 89, 65), tower body lit (214, 177, 138)
  against (222, 168, 130)). The shadows on the dirt, which that ambient alone makes blood red ((157, 50, 22) without
  the pass), are cooled by the pass: on ground pixels of dirt colour, where the dirt's red falls from its lit to its
  shaded level (`GROUND_SHADE_AT`), the colour is multiplied by `GROUND_SHADE` (0.84, 1.40, 2.40). Road lit
  (226, 121, 71), in shadow (135, 62, 52); the picture's (222, 120, 78) and (140, 70, 60). Dirt
  `[0.52, 0.115, 0.054]`. The pass's own bounce cast is nearly off (1.12, 0.99, 0.90): the ambient carries it.
- **Neon sign.** Three things were washing it, all the look's: the pass's soft glow disc over the whole sign (now
  2.2 m and a third as strong), the scene bloom (0.14, now 0.07), and the warm cast and bounce, which turned the
  purple creature salmon and the board beige: they now leave alone what is purple, blue or green of itself. In their
  place a tight halo (`NEON`, `NEON_REACH`): twelve taps of the scene round each pixel, green added where bright
  saturated green is near.
- **Road.** Two main track pairs and a fainter third, soft-edged (ruts 7 to 13 cm, no tread blocks), on a road that
  is a browner, darker band than the open ground (`WORN` 0.08, `ROAD_HALF` 2.0), broad darker patches coming and
  going along its edges (`EDGE` 0.20). Road near (207, 105, 60) against (209, 105, 68); road mid (217, 113, 64)
  against (225, 126, 85), its 5th percentile 111 against 122 (was 83: the corduroy).
- **Region table**, 40 regions (rock piles, left rock pile, under the awning, left pole added), real layout with
  `environment.json` applied:

| | round two's pass and light | now |
|---|---|---|
| all | 21.39 | 16.53 |
| luminance p5 / p25 / p50 / p75 / p95 | 22.0 / 26.5 / 22.5 / 20.5 / 14.5 | 19.7 / 18.6 / 17.1 / 16.3 / 13.7 |
| mean colour | 21.71 | 15.60 |

  (Layout's and assets' round three are in the "now" column too.) Darks, lum p5 / p25, ours against the picture:
  front shade 54 / 60 against 61 / 66; left pole 31 / 43 against 34 / 42; corner rocks left 31 / 40 against 31 / 34,
  right 30 / 31 against 31 / 42; rock piles 37 / 82 against 51 / 76; under the awning 39 / 62 against 38 / 50, but its
  median is 111 against 64: the picture has a dark wall and the stall's dark underside there, ours a sunlit plaster
  wall with a thin awning shadow.

**The foreground shadow's caster, for layout** (sun travels (-0.674, -0.66, -0.329): a point h metres up throws its
shadow 1.02 h to the left and 0.50 h away). The picture's shadow: far edge on the ground from (x 2.4, z -6.75) to
(x 6.4, z -7.0) (pixels (890, 665) to the right edge at row 655, a little further out at (1000, 640)), left edge
down to about (876, 725). One box does it: **4 m tall, x 6.0 to 11.0, z -5.0 to +1.0** (centre (8.5, 2, -2), far
top edge along z = -5.0; yaw it 8 degrees so the right end of that edge is at z -5.4). It is outside the frame (at
5 m out the frame ends at x 4.6). Its shadow ends at z -7: the harvester's plough (x 9.5, z -11) stays in the sun. A
6 m block throws 3 m further and reaches it.

Left, by the table: right cliff top (shaded, the picture's is lit: 43), the cliff standing in the picture's sky
right of the planet (37), shop wall and left wall (34, 31: plaster where the picture has brown panels), the
harvester's shadow (rover shade 34: ours lit), the stall (31), tower left side (27: ours darker, (114, 78, 48)
against (145, 104, 81)), shop roof (25). Colour targets under the new light are in `gains.md`: the bakes made for
the orange sun need redoing (hut 1.09, 1.26, 1.93; tower 1.08, 0.89, 0.88; harvester 1.17, 1.28, 1.42; shop plaster
1.11, 0.71, 0.46; cliffs about 1.1, 2.2, 3.0).

## Closing refit (final geometry: 294 entities, real project `--scene town`)

`look_final_1288.png`, `look_final_2576.png`, `look_side_by_side.png` are renders of the real project;
`look_ref_before_after.png` is picture, before this pass, after. All five scenes render with no validation errors.

| | before | after | the picture |
|---|---|---|---|
| region table, 40 regions: all | 14.83 | 15.29 | |
| luminance p5 / p25 / p50 / p75 / p95 | 18.0 / 17.8 / 17.3 / 13.7 / 13.0 | 18.0 / 18.1 / 17.3 / 14.5 / 14.1 | |
| mean colour | 12.94 | 13.46 | |
| lit road / road in shadow | (226, 120, 71) / (136, 62, 53) | (225, 120, 71) / (135, 63, 54) | (222, 120, 78) / (140, 70, 60) |
| tower plaster, brightest tenth (`panels.py`) | (255, 202, 161) | (241, 212, 183) | (253, 225, 180) |
| tower plaster, 60 to 80 % | (255, 200, 158) | (218, 180, 149) | (199, 152, 136) |

The table went up by half a point, and that was chosen: the two changes below make the frame read closer and cost it.

- **The tower's beige was the grade, not the bake.** Without the pass its plaster is (225, 209, 191) in the sun: a warm
  white. The warm cast on pale things (1.12, 0.93, 0.78), set when the ambient was blue, pushed it to a clipped
  orange-tan. It is (1.05, 0.98, 0.90) now, the bounce cast (1.06, 1.0, 0.95): the tower is white with warm shade.
  No gain needed on the tower. The cost: shop plaster and harvester, baked to land right under the old cast, are a
  little paler than their targets (shop wall lit (219, 167, 111) against (236, 156, 97), harvester (210, 176, 145)
  against (230, 171, 128)): a gain of about 1.15, 0.87, 0.75 on the plaster and 1.2, 0.95, 0.78 on the harvester's
  white would bring them back.
- **Cliffs: form, not colour.** Region by region the cliffs' sunlit colour is the picture's (near left
  (221, 119, 88) against (216, 127, 99)); what is missing is the picture's darker faces: its walls are stepped and
  faceted, ours are flat towards the sun (shade of the near left region (176, 89, 68) against (133, 65, 60)). The
  pass now draws facets and level strata on sunlit red rock further than 24 m (`FORM` (0.70, 0.54, 0.58),
  `FORM_FROM`), fixed to the world through the depth and its normal: left cliff region mean (204, 107, 80) to
  (190, 95, 73), the picture's (178, 96, 82); mid mesas (207, 116, 80) to (205, 113, 79). It is a surface pattern: it
  does not give the walls silhouettes or cast shade. The haze is not the cause (nothing inside 60 m, 13 % at 100 m).
- Contrast stays 0.30: 0.36 was tried and made the table and the tower worse.

**The foreground shadow's caster** (tested in a private copy, edge traced against the picture's): position
`[9.6, 2.0, -2.8]`, rotation `[0, 0.199368, 0, 0.979925]` (yaw 23 degrees, the same sense as its 8 now), scale
`[5, 4, 6]` unchanged. The picture's edge runs from (890, 672) up to (1040, 636), ours was level at row 664 and
reached 55 px further left; with the new pose the edge is (890, 660) to (1010, 634) at z -2.95 and (920, 680) to
(1010, 655) at z -2.62: -2.8 is between them, within about 6 rows, and the left tip is at x 890 against 883.

### What is left

| what | numbers (ours / picture) | why |
|---|---|---|
| right cliff top (46) | (132, 63, 51) / (165, 109, 99) | geometry: ours is in shade there, the picture's stepped top is lit. Fixable by layout (a lit ledge), not by light |
| sky right of the planet (38) | cliff in a quarter of the region / bare sky | geometry: fixable by layout (lower that column) |
| tower left side (35) | lum p25 52 / 71, mean (103, 71, 48) / (145, 104, 81) | model: dark panels and fittings where the picture has plain plaster; the plaster itself is right (table above) |
| harvester's shadow on the road (34) | (238, 130, 77) / (189, 100, 69) | model and pose: the harvester is lower and longer than drawn, its shadow stays under it. Fixable only with a caster |
| shop wall (31), roof (24), stall (23), under awning (21) | wall lum p25 117 / 52 | model: the picture's front has deep recesses, dark brown panels and a glass case in shade; ours is flatter and lit |
| tall butte, far street (26, 24) | butte p5 22 / 112 | cables and poles cross the region in ours (dark), and the far layers are more saturated than the picture's pink: a little more haze past 100 m would help the mean and hurt the tower's surroundings; left as is |
| foreground shadow's edge | 55 px left, level | fixable: the caster pose above |
| cliff silhouettes and cast shade | | model: columns and flat walls; the pass's facets are paint |
| road | mid (217, 113, 64) / (225, 126, 85) | fixable in the pass if wanted: the road band's darkening down from 0.08; kept, as asked |
