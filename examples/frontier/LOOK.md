# Frontier: the look

Everything that is not geometry is drawn by `image.glsl` over the scene: the sky gradient, the planet and its moon,
the clouds, the distance haze, the light wrap on silhouettes, the grade and the vignette. The scene only has to
light the models. All of it is fixed in the world: `image.glsl` rebuilds each pixel's view ray from the scene camera
(`sg_camera`: position, rotation, fov, far), so it follows whatever camera `scene.json` or gameplay sets.

## Paste into `scene.json`

```json
"camera": { "position": [0, 1.7, 0], "target": [0, 2.892, -10], "fov": 40, "near": 0.1, "far": 2000 },
"environment": {
  "sky_top": [0.02, 0.82, 0.80], "sky_horizon": [0.98, 0.74, 0.34], "sky_ground": [0.60, 0.20, 0.10],
  "sun": { "direction": [0.45, -0.85, -0.25], "color": [1.0, 0.85, 0.68], "intensity": 3.4, "size": 0.6, "shadows": true },
  "ambient": [0.46, 0.33, 0.31],
  "fog": { "color": [0.97, 0.48, 0.21], "density": 0.0 },
  "shadows": { "distance": 80, "bias": 0.05, "normalBias": 0.04, "softness": 2.5, "strength": 1.0 },
  "exposure": 1.0,
  "bloom": { "enabled": true, "intensity": 0.10, "threshold": 1.0, "knee": 0.5 }
}
```

Why each value:

- **camera fov 40, pitched 6.8 degrees up** (the `target` above is that pitch from `position`; move both together).
  The sky colours were sampled against this lens: it puts the horizon 66 % of the way down the frame (y = 480 of 724)
  and the top edge 26.8 degrees above the horizon, where the reference's teal ends. A wider lens shows more of the
  deeper teal above and a smaller planet. Position is free; only the heading and pitch frame the sky.
- **far 2000**: `image.glsl` treats depth >= far as sky, so far must be beyond the farthest mesa. An infinite far
  (`far <= 0`) works too.
- **sun direction `[0.45, -0.85, -0.25]`** (the way the light travels, for a camera looking down -Z): from high on the
  viewer's left and slightly behind the camera, 58 degrees above the horizon. In the reference the left-facing
  sides are lit, the right-facing sides are in shade (the hut's right wall, the spires), the faces towards the camera
  are still lit, and the ground shadows are short and fall to the right of each object and a little away from the
  viewer. Note that this is not "towards the viewer's left-front" as the brief said: the picture shows them going right.
- **sun colour `[1.0, 0.85, 0.68]` x 3.4**: warm late-afternoon light; with ACES at exposure 1 a lit red ground
  (albedo about `[0.50, 0.09, 0.04]`) lands on the reference's `(227, 107, 74)`.
- **ambient `[0.46, 0.33, 0.31]`**: bright and pinkish. The reference's shadows are about 40 % of the lit ground and
  stay red-brown, never grey or black.
- **fog density 0**: the haze is done in `image.glsl` so that it meets the drawn sky exactly. Scene fog would haze
  towards a colour the sky does not have. The colour is only there in case someone turns it on.
- **shadows softness 2.5, strength 1, distance 80**: the reference's shadows are soft blobs under the props; 80 m
  keeps the shadow map's texels small over the foreground where every shadow in the picture is.
- **exposure 1**: `image.glsl` was tuned on the scene colour at exposure 1 (default ACES tonemap; do not switch to AgX).
- **bloom on, 0.10 / threshold 1 / knee 0.5**: only the emissive strips (the tower's orange lights, the hut's green
  ones) go over 1, so only they glow. Give those materials an emissive around `[3, 0.9, 0.1]`; much more turns them white.
- **sky_top / sky_horizon / sky_ground**: never seen (the Image pass replaces every sky pixel); they only tint
  the scene's sky reflections on smooth materials, so they are set to the drawn sky's colours.

## Where things are in the sky

Directions are world directions (+Y up) for a camera that looks down **-Z**; azimuth is measured from -Z towards +X.

| what | azimuth | elevation | size | in the reference frame (1288 x 724) |
|---|---|---|---|---|
| planet | 16.3 deg right | 18.7 deg | radius 11.7 deg | centre (938, 140), radius 232 px: its top is cut by the frame |
| moon | 2.1 deg right | 18.2 deg | radius 4.1 deg | centre (680, 162), radius 72 px, over the planet's left limb |
| pink cloud bank | 21 to 47 deg left | 10 to 15.7 deg | | from the left edge to x = 265, y = 177 to 277 |
| pink puff | 32.9 deg right | 14 deg | | (1268, 190) |
| cream strips | all round | 3.5 to 10 deg | | the band above the mesas |
| horizon | | 0 | | y = 480 |

To match the key art, look down -Z from eye height with the camera block above: the planet then sits in the upper
right with the tower in front of its lower left, the moon above the gap between hut and tower.

If the layout faces another way, do not move the sky by hand: set `SKY_YAW_DEG` at the top of `image.glsl` to the
camera's heading (degrees from -Z towards +X) and turn the sun direction about +Y by the same angle.

## Knobs at the top of `image.glsl`

| constant | value | meaning |
|---|---|---|
| `SKY_YAW_DEG` | 0 | turns the whole sky about +Y |
| `SKY_PITCH_DEG` | 3.18 | lifts the sky to the laid-out camera (pitched 9.98 degrees up; the sky was drawn for 6.8) |
| `GRADE_GAMMA`, `GRADE_GAIN` | (0.851, 1.006, 1.067), (0.961, 1.158, 1.172) | per-channel curve over the geometry: red lifted in the mids, green and blue brighter at the top |
| `GRADE_CONTRAST` | 0.521 | an S-curve on top: deeper shaded sides, brighter lit faces |
| `GRADE_SATURATION` | 0.922 | |
| `GRADE_LIFT` | (0.060, 0.005, 0.051) | the art's blacks are a warm brown with some blue in it |
| `HAZE_DENSITY` | 0.0155 /m | beyond `HAZE_START`: 50 m is 46 % haze, 150 m is 89 % |
| `HAZE_START` | 10.3 m | nothing nearer is hazed |
| `HAZE_MAX` | 0.90 | the farthest mesas keep a silhouette |
| `HAZE_HEIGHT` | 0 | the fit found no thinning with height in the art |
| `HAZE_COLOR` | (260, 183, 123) | the far mesas' orange (red over 255: it clips, like the horizon) |
| `HAZE_SKY` | 0.35 | how much of the sky's colour at that height the haze takes on |
| `HAZE_SHADE`, `HAZE_SHADE_MID` | 0.35, 0.36 | the haze follows the brightness of what it covers, so far lit faces stay brighter than far shaded ones |
| `VIGNETTE` | 0.217 | fitted to the reference's bare sky |
| `WRAP` | 0.55 | sky light bleeding over silhouettes |
| `PLANET_DIR`, `PLANET_RADIUS`, `MOON_DIR`, `MOON_RADIUS` | | where and how big |
| `PLATE_FREQ`, `PLATE_BARE`, `PLATE_RED`, `PLATE_SEED` | 3.1, 0.10, 1.0 | the planet's chunks: how many per radius, share missing, their red against the disc's 0.78 |

## How the grade and haze were fitted

`out/dbg.sh` renders the laid-out scene without the pass and its depth; `out/tonefit2.py` then fits the grade and haze
so that the geometry's luminance percentiles (5/25/50/75/95) and mean colour agree with the reference in 14 bands:
five by distance, four by row, and the pod, turbine, tower and the two plant groups. `out/bands.py <render.png> -v`
prints the same table for any render. Statistics per band, not pixel differences: the layout is right to a few
pixels, and a per-pixel fit answers that misalignment by flattening the contrast.

The far ground's material in `out/layout/layout.py` went from `[0.50, 0.09, 0.04]` to `[0.27, 0.04, 0.025]` with it:
the art's ground 16 to 30 m out is a deep red (about 171, 70, 50), ours was a lit orange (218, 108, 62), and with that
one surface so bright the fit could only flatten everything else. The environment block is unchanged: stronger sun
and weaker ambient were tried (sun 4.6 and 5.8, ambient x0.8 and x0.65) and fitted no better.

## What the Image pass assumes

- `iChannel0` = `scene` (display-ready sRGB, tonemapped), `iChannel1` = `scene_depth` (view depth in meters, far for sky).
- The camera is the scene-file camera or a gameplay camera set with `sgSetCamera`. The editor's override camera
  (`sg_scene_set_camera` in edit mode) is not visible to a pass, so in the editor's free-fly view the sky would stay
  with the scene camera.
