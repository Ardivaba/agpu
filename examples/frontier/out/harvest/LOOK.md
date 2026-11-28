# Frontier Harvest: the look

First estimates for the layout (camera and light). The rest of this file (sky, mountains, dust, embers, knobs) is
filled in as `harvest_pass.glsl` is built; this part is here first because layout is waiting on it.

## Camera estimate (reference 1288 x 724)

| | value | how |
|---|---|---|
| fov | 40 vertical | the lens that matched the camp and the outpost; not measurable from this picture alone |
| horizon | row 425 (+-10) | two standing figures of about one height on the same ground: the woman (feet row 600, head row 380) and the robot with the gun (feet row 517, head row 403). The row that cuts both at the same share of their height is 428. The ground is dunes here, so this is weaker than the outpost's estimate: the red ground's far edge is a ridge at rows 335 to 345 on the left and about row 400 behind the truck, neither is the true horizon |
| pitch | 3.2 degrees up | the horizon is 63 rows below the frame's middle at fov 40 |
| eye height | 1.35 m | the horizon cuts the woman 78 % of the way up (1.75 m tall). A low camera looking slightly up: the crawler is seen from below, none of its top faces show |
| heading | down -Z | the sky's zero; `SKY_YAW_DEG` in the pass if the layout faces another way |

Distances this camera gives (1 pixel is about 1 mm per meter of distance at 1288 wide), as a starting point:

| what | in the frame | distance |
|---|---|---|
| red robot with the tray | feet row 612, x 150 | about 7 m |
| woman | feet row 600, x 380 | about 7.7 m |
| digger with the shovel | feet row 555, x 610 | about 10.5 m |
| robot with the gun | feet row 517, x 910 | about 15 m |
| kneeling man | row 585, x 1070 | about 8.5 m |
| crawler | x 170 to 870, cab top row 160 | plough blades about 14 to 18 m, hull behind |
| truck | x 1020 to 1180, wheels row 442 | 50 to 80 m (it stands on higher ground; scale it by the model's height, 70 rows) |
| balloon | (1002, 110) | far: geometry, the assets teammate's |

Tell me the final pitch and yaw and I set `SKY_PITCH_DEG` / `SKY_YAW_DEG` so the sky sits where the art has it.

## Environment block for `harvest.json`

The live copy is `environment.json` beside this file (the layout's generator reads it), with the sand colour
`[0.36, 0.07, 0.045]`. Values below are the refitted ones.

```json
"environment": {
  "sky_top": [0.05, 0.80, 0.80], "sky_horizon": [1.0, 0.75, 0.45], "sky_ground": [0.70, 0.22, 0.08],
  "sun": { "direction": [-0.69, -0.72, -0.05], "color": [1.0, 0.78, 0.55], "intensity": 4.6, "size": 0.6, "shadows": true },
  "ambient": [0.42, 0.24, 0.20],
  "fog": { "color": [1.0, 0.55, 0.28], "density": 0.0 },
  "shadows": { "distance": 60, "bias": 0.05, "normalBias": 0.04, "softness": 1.5, "strength": 1.0 },
  "exposure": 1.0,
  "bloom": { "enabled": true, "intensity": 0.12, "threshold": 1.0, "knee": 0.5 }
}
```

- **sun direction** (the way the light travels, camera looking down -Z): from the upper right and behind the subjects,
  about 45 degrees up. The woman's, the red robot's, the digger's and the kneeling man's shadows all run to the
  viewer's left, nearly level in the frame, a little towards the camera, and about as long as the figure is tall. The
  right-hand sides of everything carry a warm rim, the faces towards the camera are in shade.
- **ambient**: red-brown and fairly high: the shaded faces towards the camera (the crawler's front, the figures) are
  a deep warm brown, never black.
- **fog density 0**: the dust haze is drawn in the pass. **exposure 1, default ACES tonemap.**
- **far**: keep the camera's far at 4000 (the pass treats depth >= far as sky).
- **bloom**: the crawler's white lamps and the robots' lights are the only things over 1.

## What the pass draws (`harvest_pass.glsl`)

Everything that is not geometry, fixed in the world (each pixel's ray is rebuilt from `sg_camera`):

- **Sky**: 15 colour keys by elevation, fitted to the reference's bare sky (`skyfit.py`), with a **dust veil** that
  pales and warms the left of the sky (by azimuth) and the cream glow at the horizon. No planet or moon.
- **Far mountains (drawn here, not meshes)**: the soft ridge on the left and the big peak on the right, as outlines in
  azimuth/elevation with a few lit and shaded facets, paling into the haze at their feet. They are drawn only where the
  scene has sky, so every mesh stands in front of them. `MOUNTAINS = 0.0` turns them off if layout would rather use
  meshes.
- **Dust**: a haze by distance (pale peach, far), a layer hugging the ground (orange, exponential in height,
  integrated along the ray: it swallows tracks and feet beyond about 11 m and leaves heads and hulls clearer), and
  **dust clouds** at world positions (the table below).
- **Embers**: boxes of drifting soft orange discs (the table below).
- **Light wrap, grade, the warm glow low right of centre, vignette** (dark red at the sides and, most of all, the
  bottom corners; the sky fit found none at the top).

### Which mountains are whose

| in the reference | who |
|---|---|
| soft pale ridge at the left edge, crest (40, 247) | the pass |
| big peak on the right, summit (1155, 242), with its left shoulder down to (850, 384) | the pass |
| red dunes in front of the left ridge (rows 290 to 345) | meshes / terrain |
| the thin spire at (795, 310 to 370) | mesh |
| the dark faceted boulder at (885 to 985, 347 to 407), left of the truck | mesh |
| the grey-brown slab at the right edge (1180 to 1288, 340 to 385), behind the truck's dust | mesh |
| the ground the truck stands on | terrain |

### Where things are in the sky

World directions for a camera looking down -Z (azimuth from -Z towards +X), drawn for a pitch of 3.2 degrees:

| what | azimuth | elevation | in the reference |
|---|---|---|---|
| left ridge | 42 to 7 deg left | crest 8.4 deg at 31 deg left | crest (40, 247), running down to the right behind the crawler |
| big peak | 6.6 to 45 deg right | summit 9.0 deg at 27.4 deg right | summit (1155, 242) |
| horizon glow | brightest 5 to 15 deg right | 0 to 5 deg | behind the spire, rows 330 to 400 |
| dust veil | left of 8 deg left, full by 40 deg left | all | the pale left third of the sky |
| top of the frame | | 23.2 deg | |

### Placing dust clouds and embers

The table is at the top of `harvest_pass.glsl`. Positions are world meters; a row with an entity id in
`DUST_ENTITY[i]` / `EMBER_ENTITY[i]` is in that entity's local space instead and follows it.

```glsl
const int  DUST_COUNT = 4;
const vec3 DUST_POS[DUST_COUNT]     // centre of the cloud
const vec3 DUST_SIZE[DUST_COUNT]    // its radii (x, y, z)
const vec2 DUST_LOOK[DUST_COUNT]    // x: how thick (0..3), y: 0 orange ground dust .. 1 pale cream
const uint DUST_ENTITY[DUST_COUNT]  // 0: world; an entity id: local to it

const int  EMBER_COUNT = 2;
const vec3 EMBER_POS[EMBER_COUNT]   // centre of the box of embers
const vec3 EMBER_SIZE[EMBER_COUNT]  // its full size
const int  EMBER_N[EMBER_COUNT]     // how many (up to 48)
const uint EMBER_ENTITY[EMBER_COUNT]
```

The rows as they stand, for the camera estimate above (replace with the laid-out positions):

| row | what | where to put it |
|---|---|---|
| dust 0 | orange dust around the plough | centred on the plough blades, 8.5 m to each side, 1.9 m high, 3.5 m deep. Give it the crawler's id and a local centre |
| dust 1 | the truck's pale cloud | 9 to 11 m behind the truck (to its right in the frame), radii 9 x 3.2 x 5 m. Give it the truck's id |
| dust 2 | the pale sheet blowing across the right foreground | low (0.3 m), 7 x 0.55 x 3.2 m, between the robot with the gun and the kneeling man, reaching to the right edge |
| dust 3 | thin orange dust right of the crawler | behind the robot with the gun |
| embers 0 | around the plough and the digger | a box 7 x 1.5 x 5 m at the blades |
| embers 1 | the right foreground | a box 6.5 x 1.4 x 8 m from the kneeling man towards the camera and the right edge |

`DUST_DRIFT` and `EMBER_DRIFT` set how fast they move with `iTime` (0 freezes them).

### Knobs

| constant | value | meaning |
|---|---|---|
| `SKY_YAW_DEG`, `SKY_PITCH_DEG` | 0, -0.29 | turn and lift sky and mountains: final camera heading, and final pitch minus 3.2 |
| `MOUNTAINS` | 1 | the pass draws the far ridge and peak |
| `HAZE_DENSITY`, `HAZE_START`, `HAZE_MAX` | 0.004 /m, 40 m, 0.93 | the air's pale haze |
| `GROUND_DUST`, `GROUND_HEIGHT`, `GROUND_START` | 0.16 /m, 0.6 m, 6 m | the orange layer over the ground |
| `HAZE_COLOR`, `DUST_COLOR`, `DUST_PALE` | (251, 190, 139), (219, 117, 74), (255, 204, 158) | far haze, ground dust, pale clouds |
| `VEIL`, `VEIL_AZ`, `VEIL_WIDTH`, `VEIL_COLOR` | 0.568, -7.66, 17.2 | the dust veil over the left of the sky (fitted) |
| `VIG_K`, `VIG_BOTTOM`, `VIG_POW`, `VIG_COLOR` | 0.171, 1.8, 1.033, (87, 13, 31) | vignette: the side term is fitted to the sky, the bottom term is by eye |
| `GLOW` | 0.15 | the warm glow low in the frame |
| `WRAP` | 0.55 | sky light over silhouettes |
| `GRADE_*` | gamma (1, 1, 1.1), gain (1.05, 1, 0.95), contrast 0, saturation 1.25, lift (0.055, 0.060, 0.085) | refitted against the layout by band statistics |
| `EMBER_SIZE_MIN/MAX`, `EMBER_STRENGTH` | 0.02, 0.07 m, 1 | ember radius and brightness |

## State and evidence

- Bare sky against the reference (241,835 pixels clear of the crawler, balloon and mountains, rendered over an empty
  scene): mean absolute error 2.1 / 1.7 / 2.3 (R/G/B of 255), 95th percentile 5, worst 12.
- The grade, the haze amounts and the bottom of the vignette are **by eye against a stand-in scene of boxes**
  (`mktest.py`): `harvest.json` has no real layout yet. To do once it has: refit them with band statistics as for the
  camp (`../tonefit2.py`, `../bands.py`), set `SKY_PITCH_DEG` / `SKY_YAW_DEG` to the final camera, and move the
  dust and ember rows to the real plough, truck and figures.
- Not drawn: the faint lens specks high in the sky (three or four pale dots), and the balloon (geometry).
- Files here: `side_by_side.png`, `sky_compare.png`, `right_compare.png`, `left_compare.png`,
  `effects_compare_full.png` (reference above, the pass over the stand-in below); `other_camera.png` (turned 25
  degrees, fov 55: sky, peak, dust and embers stay in the world); `project_harvest.png` (the real project,
  `--scene harvest`, as it stands). Tools: `skyfit.py`, `compare.py`, `refcam.py`, `mktest.py`, `run.sh`;
  `skytest/` is the throwaway project the pass is developed in (`skytest/image.glsl` = `harvest_pass.glsl`).

## Refit against the laid-out scene

Measured with `tonefit_h.py eval <render.png>`: luminance percentiles (5/25/50/75/95) and mean colour of 16 regions of
the geometry (six by distance, four by row, crawler upper and lower, robot + woman, ground front left, ground right,
truck) against the reference. Statistics of regions, never pixel differences, so re-placed figures cost nothing.

| | all | luminance percentiles | mean colour |
|---|---|---|---|
| pass as first delivered, over the layout | 15.6 | 15.9 | 14.9 |
| refitted | 7.2 | 8.1 | 5.6 |

What changed: sun `[-0.69, -0.72, -0.05]` x 4.6 (was `[-0.68, -0.69, 0.25]` x 3.8: the art's shadows run level to
the left and a touch away from the camera, not towards it); sand `[0.36, 0.07, 0.045]`; a lift that puts blue into the
darks (the art's shade is dusty, never black) with less saturation; the ground dust three times denser, half as high
and starting at 6 m; dust in front of the plough; the far haze starting at 40 m; the bottom vignette and glow.

The dust and ember rows are world positions read off the laid-out scene's depth (`mkreal.py`, `real.sh`): plough dust
at (-0.5, 0.7, -14.6), the truck's cloud at (33.5, 1.8, -52), the pale sheet at (9.5, 0.25, -12.5), dust under the hull
at (-1, 0.9, -19); embers around (0.2, 0.8, -13.5) and (5.5, 0.6, -8.5). If the crawler or the truck moves, move them.

**Shadows.** They are cast: the same figures on the flat ground plane throw full shadows. Two things thin them in the
laid-out scene. The far scenery (ground, dunes, cliffs, mountains: entities 1, 2, 14 to 18, 25 to 29) casts into the
same shadow map; with `"castShadows": false` on those the robot's and the woman's shadows come back fuller (the
renders here have it set in the private copy). And a standing figure's shadow on level ground, seen from 1.6 m up, is
a streak a few pixels thick, as the woman's is in the art; the art's broad shadow left of the red robot is its bulk
and tray.

The far mountains: the layout has meshes for the left ridge and the right peak now; the pass still draws its own
behind them (`MOUNTAINS = 1.0`), which only shows where a mesh leaves sky. Set it to 0 if they ever disagree.

Tools added: `mkreal.py` (private copy of `harvest.json` with `environment.json` applied and optional overrides),
`real.sh look|raw|depth`, `tonefit_h.py` (band table and fitter), `setk.py`. Evidence: `look_side_by_side.png`,
`look_ref_before_after.png`, `look_final_2576.png`.

## Last look pass (final layout, real project)

Band table on `--scene harvest` of the real project: 7.28 before, 6.90 after (luminance percentiles 8.25 to 7.72, mean
colour 5.67 to 5.54).

- `GRADE_WARM = (1.08, 0.95, 0.90)`: a warm cast on the pale, unsaturated mid tones only (the crawler's hull, the
  figures' suits), leaving the red ground alone. Crawler upper mean (141, 108, 86) to (146, 106, 83); the art's is
  (147, 102, 84).
- `GROUND_REACH = 34`: the ground dust stops thickening 34 m in, so the truck is a darker shape: mean (197, 122, 84)
  to (189, 117, 80); the art's is (176, 109, 80).
- Dust is six rows now, far first. Three are **sheets** about half a meter high, dense at the ground and gone by knee
  height: under the plough teeth, across the right foreground, and a small one at the alien. The tall plough cloud
  is thicker again. Lift a little higher, `GLOW` 0.14.
- Sky untouched.
