# Frontier Compound: the look

Camera estimate and light first (layout is waiting on them); the pass and the knobs follow below as they are built.

## Camera estimate (reference 1288 x 725)

**The picture is not one consistent perspective**, so no camera matches all of it. What I measured:

| measured | value | what it says |
|---|---|---|
| side walls (top edges) | left through (228, 180) and (0, 372); right through (1090, 175) and (1288, 345) | they meet at about (662, -175): the vanishing point of everything running away from the viewer, so the **true horizon of the yard's ground is 175 rows above the top of the frame** |
| far and near walls | far top edge row 175, near top edge row 597, both level across the frame | the camera looks square down the yard: **yaw 0**, one-point perspective |
| the desert's horizon in the picture | row 78 | 250 rows below where the yard's perspective puts it: the far desert is painted as if seen from a much flatter angle |
| wall heights | far wall 65 rows (175 to 240), near wall 75 rows (597 to 672) | nearly equal, although the far wall spans 730 px between the side walls and the near one 1850: uprights are drawn almost without perspective |
| uprights | the tower's and the huts' edges are vertical at the frame's sides | a camera pitched 28 degrees down would lean them about 20 degrees at the edges: drawn as if with a shifted lens |

Recommendation: **match the ground plan of the yard** (it is most of the frame), accept that uprights will lean and far
objects will be smaller than drawn, and let the pass paint the horizon band where the picture has it (below).

| | value | how |
|---|---|---|
| yaw | 0 (looking down -Z, square to the yard) | far and near walls are level |
| fov | 40 vertical (a guess: one vanishing point does not give the lens; 35 to 45 all fit the plan, with pitch 25 to 32) | |
| pitch | 28.5 degrees down at fov 40 | the vanishing point 537 rows above the frame's middle, focal length 996 px |
| height | about 14 m above the yard's ground | a crate is 60 px wide at row 450, which is 0.108 x the camera height there; with 1.5 m crates that is 14 m |
| position | the near wall's inner base (row 672) is 13.6 m in front of the camera on the ground, the far wall's base (row 240) 35.5 m | from the rows and the pitch |
| the yard | about 28 m wide (between the side walls at the far wall) and 22 m deep | 2.0 x and 1.57 x the camera height |

A lens shift would reproduce the picture's upright verticals, but the scene camera has none (fov, near, far only).

## The horizon band: what the pass paints

With this camera the top of the frame looks 8.5 degrees BELOW the true horizon: no sky is in view, the top rows see the
ground about 95 m out. The picture's top 12 % (sky, clouds, far mesas, the flat far desert) is therefore painted by
the pass as a backdrop: every pixel that is sky or further than `BACKDROP_START` (55 m) is replaced by it, with the
picture's horizon placed at an elevation of -12.6 degrees (row 78). It is a function of the view direction, so it
turns with the camera like a sky. **Meshes**: everything inside 55 m, that is the yard and the big near rocks and mesas
at the left edge (x 0 to 250, rows 0 to 260), the right edge (x 1150 to 1288, rows 0 to 250) and the bottom corners.
**Pass**: the far mesas and buttes along the horizon, the pale far desert floor, the sky and its clouds.

## Environment (the live copy is `environment.json`)

```json
"environment": {
  "sky_top": [0.10, 0.55, 0.70], "sky_horizon": [0.75, 0.80, 0.80], "sky_ground": [0.60, 0.20, 0.10],
  "sun": { "direction": [-0.55, -0.80, 0.22], "color": [1.0, 0.93, 0.82], "intensity": 3.6, "size": 0.6, "shadows": true },
  "ambient": [0.42, 0.33, 0.33],
  "fog": { "color": [0.85, 0.50, 0.40], "density": 0.0 },
  "shadows": { "distance": 70, "bias": 0.05, "normalBias": 0.04, "softness": 0.6, "strength": 1.0 },
  "exposure": 1.0,
  "bloom": { "enabled": false, "intensity": 0.05, "threshold": 1.0, "knee": 0.5 }
}
```

- **Sun**: the shadows in the picture fall to the viewer's LEFT and a little towards the camera, not to the lower
  right: both floodlight posts at the bottom throw theirs to the left (the right one from (1165, 585) to about
  (1045, 577)), the right hut and the right crate stacks have their dark side and ground shadow on the left, and the far
  wall shades its own foot on the camera side. So the light comes from the upper right and from beyond the yard,
  about 53 degrees up (a post's shadow is about three quarters of its height). Direction given for yaw 0.
- **Sun colour near white, ambient fairly high and slightly pink**: clean daylight; the shadows are a warm brown-red,
  never dark. **Softness 0.6**: crisp edges. **Bloom off**: nothing glows.
- Far scenery (ground, mesas) should have `"castShadows": false`, as in harvest: it keeps the shadow map for the yard.
- `far` 4000 on the camera.

## The pass (`compound_pass.glsl`)

- **Backdrop** (sky, clouds, far mesas, a nearer row of low buttes, the far desert floor): painted on a far wall
  across -Z and addressed by the view ray, so its horizon is level across the frame as in the picture and it turns with
  the camera. It replaces the scene where there is sky or the geometry is further than `BACKDROP_START`; over the
  `BACKDROP_BLEND` meters before that the scene fades into it, which is the picture's mild aerial perspective.
  The mesa skyline is read off the reference; five flat-bottomed clouds sit where the picture has them.
- **Ground**: on pixels level with `GROUND_CENTER.y`, world-anchored through the depth: broad light and dark dirt
  patches, and tyre tracks as pairs of ruts (a worn ring round the pad, a lane through the gates, a spur to the left).
  They multiply the scene colour, so shadows stay on top of them.
- **Grade and vignette**: mild; no haze, no dust, no embers, no light wrap.

| knob | value | meaning |
|---|---|---|
| `SKY_YAW_DEG` | 0 | turns the backdrop with the layout's heading |
| `BACKDROP_LIFT` | 0 | degrees: raises or lowers the whole band in the frame (use it when the final pitch differs: +1 degree is 18 rows up) |
| `HORIZON` | -12.56 | where the painted horizon sits on the wall, for pitch -28.5: row 78 |
| `BACKDROP_START`, `BACKDROP_BLEND` | 50 m, 14 m | geometry beyond 50 m belongs to the backdrop; it fades in from 36 m |
| `GROUND_CENTER` | (0, 0, -24.5) | the middle of the yard on the ground: set it from the layout (also the ground's height) |
| `TRACK_RADIUS`, `TRACKS`, `DIRT` | 8.6 m, 0.10, 0.07 | the ring's radius, how dark the ruts, how strong the dirt patches |
| `GRADE_*`, `VIGNETTE` | contrast 0.10, saturation 1.12, 0.10 | by eye until the scene is laid out |

For layout: keep the yard and every mesh that should stay solid within 36 m of the camera; meshes between 36 and 50 m
fade into the backdrop; anything further is not seen.

## State

- Developed over a stand-in of boxes (`mktest.py`, `skytest/`); `compound.json` has no layout yet, so the grade is by
  eye and the band-statistics refit is still to do.
- Evidence: `side_by_side.png`, `backdrop_compare.png` (the top band, reference above), `test_2576.png`;
  `project_compound.png` is the real project as it stands. All four scenes render after `build_passes.sh`.
- Not matched by any camera: the picture's upright verticals and its far objects drawn nearly as tall as near ones.

## Refit on the laid-out scene (camera [0, 14, 0], pitch 28.5 down, fov 40)

Region table (`bands_c.py <render.png>`: luminance percentiles and mean colour of 23 screen regions: sky band, far
desert, five patches of dirt, the four walls, tower, huts, pad, crate stacks, domed building, whole yard, bottom rocks,
top and bottom rows), on the real project:

| | all | luminance percentiles | mean colour |
|---|---|---|---|
| first pass and environment | 21.1 | 22.4 | 18.8 |
| refitted | 14.4 | 15.6 | 12.6 |

- Environment (`environment.json`, picked up by `layout/gen.py`): sun x 4.6 (was 3.6), ambient `[0.52, 0.41, 0.41]`
  (was 0.42, 0.33, 0.33): the picture's shadows are a light warm brown; dirt `[0.25, 0.068, 0.042]`. The open dirt
  now matches: (201, 116, 84) against the picture's (203, 116, 85). Sun direction unchanged: on the real crates, huts
  and floodlights the shadows fall left and towards the camera, as in the picture.
- Pass: `GROUND_CENTER = (-0.6, 0, -25.2)` (the pad: the tracks ring it), `TRACK_RADIUS` 6.6; the backdrop takes the
  bare ground from 40 to 52 m (`FLOOR_START` 52) and anything standing from 58 to 70 m (`BACKDROP_START` 70, both
  with `BACKDROP_BLEND` 12): the back wall (38 m), the cable poles and the tank stay solid, the upper corner rocks
  (45 to 55 m) too; `GRADE_WARM = (1.10, 1.02, 0.92)` warms the pale unsaturated mid tones (walls, crates, pad).
- What is left is mostly the models' own colours: walls (173, 125, 94) against the picture's cream (199, 141, 107),
  the tower's yellow (139, 92, 53 against 196, 135, 78), the domed building and crate stacks darker and greyer; the
  rock masses in the upper corners are in shade and dark where the picture's are lit.

Tools: `mkreal.py` (private copy with `environment.json` applied; `cam=height,z,pitch,fov` to try a camera),
`real.sh look|raw|depth`, `proj.sh` (the real project), `bands_c.py`, `setk.py`. Evidence: `look_side_by_side.png`,
`look_final_1288.png`, `look_final_2576.png`; `compound.before_env.json` is the scene file as it was before I ran
`layout/gen.py` to pick the new environment up.

## Round three: final geometry, model gains, ground

Region table on the real project: 14.42 before, 12.96 after (luminance percentiles 15.9 to 14.6, mean colour 11.9 to 10.3).

- **Model colour gains** (`tools/compound/convert_list.json`, re-baked with `rebake.sh <names>`; the list as it was is
  `convert_list.before_look.json`): walls, posts and arch `1.18, 0.86, 0.64` (were 1.24, 1.15, 1.02: a warm cream now, near
  wall mean (199, 147, 109) against the picture's (199, 141, 107)); huts and orange bins `1.12, 0.80, 0.80` (were 1.45,
  1.2, 1.0, which clipped the lit side to yellow); tower `1.5, 1.45, 2.0`; station `1.5, 1.44, 1.5`; rover
  `1.5, 1.2, 1.0` (it had none: orange now); cliffs and rock pillars `0.85, 0.62, 0.62` (were 1.5, 1.25, 1.15).
- **Backdrop**: `BACKDROP_START` 96 m (fade from 82), so the corner rocks (to 67 m) stay solid; bare ground still gives way
  to the painted desert from 40 to 54 m (`FLOOR_START` 54).
- **Ground**: tyre tracks at 0.17 (two rings round the pad, a lane in through the front gate and out to the back, spurs
  to the left and to the right hut), dirt patches 0.10, paler worn ground round the pad and through the gate (`WORN`
  0.12), a darker rim along the walls (`RIM` 0.16, from `YARD_OFFSET` / `YARD_HALF`). All multiply the scene colour, so
  shadows lie over them.

## Round four: the shifted camera

Camera (layout's, final): position [0, 24.2, 0], level, yaw 0, fov 30.3, shift [0.0342, 1.5517]. Uprights are vertical,
as drawn. Region table on the real project: 12.82 before this round's look work, 10.65 after (luminance percentiles
14.2 to 11.7, mean colour 10.6 to 8.9).

- **Backdrop in the picture's own pixels.** A view ray is turned into the picture pixel it would land on for the
  matched camera (`REF_FOV_DEG`, `REF_SHIFT`: constants, so the band stays in the world when the camera moves), and
  the skylines, clouds and gradients are written in picture pixels straight off the reference (`HORIZON_ROW` 78).
  `BACKDROP_LIFT` is in rows now. Sideways the wall bends round the viewer past 37 degrees, and the big side masses
  carry on round, so the band is there whichever way the camera turns.
- **Richer band**: a pale farthest range, the far mesas (sunlit cap, lit and shaded upright faces, strata, talus
  slopes, haze over their feet), a nearer redder row of buttes and dunes, the big red masses at the far left and
  right (x 0 to 335 and 1140 to 1288), a band of pale haze on the horizon.
- **No floating geometry: the ground has a rim.** The real ground is kept everywhere up to a rim: a line across the
  view `RIM_BACK` (60.4 m) behind `GROUND_CENTER`, which is z = -116.5, exactly where the painted horizon (row 78)
  meets the ground from the start view, and a circle `RIM_RADIUS` (200 m) elsewhere. Over the `FAR_FADE` (29 m) before
  the rim the ground pales to `FAR_FLOOR`, fixed to the ground (the picture's far desert between rows 78 and 170 is
  this strip), and standing geometry out there takes a little of it. Past the rim the bare ground is not drawn and the
  backdrop's far desert shows, starting in the same `FAR_FLOOR`. Rocks stand on real ground wherever the camera goes;
  layout's farthest boulders are at z = -79, well inside. Standing geometry is only given up beyond 340 to 420 m.
- **Walls**: faint brick joints (`BRICKS` 0.12, `BRICK_SIZE` 0.95 x 0.42 m) on upright, plaster-coloured faces within
  reach of the yard's edge (`YARD_OFFSET`, `YARD_HALF`); upright is taken from the slope of the depth itself.
- **Rocks: why they were so red and bright.** Layout tints every boulder `[1.0, 0.5, 0.4]`, and the cliffs' top
  material is the pale orange sand texture: gain 1.5 x tint x a lit, flattened top gave near-clipped orange-red. The
  gain is now `0.95, 1.9, 2.6`, which with the tint comes to (0.95, 0.95, 1.04) on the texture: rust. Bottom rocks
  (179, 93, 66) against the picture's (194, 98, 77).
- **Other gains**: walls, posts, arch `1.15, 0.98, 0.80`. **Light**: sun x 3.9, ambient `[0.70, 0.61, 0.59]` (more
  and more neutral fill: the camera-facing wall faces are (193, 131, 90) against the picture's (199, 141, 107), under
  tops at about 204).
- Yard numbers in the pass: `GROUND_CENTER` (-1.6, 0, -56.1) (the pad), `TRACK_RADIUS` 9.5, `YARD_OFFSET` (1.6, 0.5),
  `YARD_HALF` (23.6, 18.0), `GATE_X` -2.3.

`moved_camera.png`: the same scene from 30 m to the left, 9 m up, fov 50, looking across the yard.

## Round five: final layout

Region table on the real project: 10.30 before, 8.56 after (luminance percentiles 11.3 to 9.5, mean colour 8.6 to 7.0).

- Yard constants from `layout/NOTES.md`: `GROUND_CENTER` (-1.68, 0, -56.19) (the pad), `YARD_OFFSET` (1.68, 0.97),
  `YARD_HALF` (23.9, 18.3) (to the walls' middle lines), `GATE_X` -3.81 and `BACK_GATES` (-8.0, 15.5) (from the yard's
  middle), `RIM_BACK` 60.3.
- Ground (`groundDetail`): blotches at three scales, streaks dragged round the pad, dark and pale flecks, an uneven
  pale apron round the pad and fans at the three gates, a darker band along both sides of the walls' feet, and tyre
  tracks as three off-centre, wobbly, broken arcs of changing width plus four wandering lanes through the gates.
  `TRACKS` 0.21, `DIRT` 0.085, `WORN` 0.09, `RIM` 0.20. Dirt material `[0.22, 0.058, 0.037]`.
- Walls: gain `1.06, 0.88, 0.78`; the brick joints are sparse marks now (one course stretch in five, one upright
  joint in seven), `BRICKS` 0.11.
- Gains: tower `1.25, 0.95, 1.5` (ochre, not lemon), station `1.4, 1.2, 1.2`, X-top crates `1.5, 1.36, 1.15`, huts
  and orange bins `0.98, 0.66, 0.62` (under clipping, so the lit side stays orange).
- Sun `[-0.44, -0.89, 0.12]` (63 degrees up: shadows about half an object's height, to the viewer's left and a
  little towards the camera).
- Backdrop: the side masses a stronger red.
