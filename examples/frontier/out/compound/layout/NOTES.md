# Compound layout: notes

**Camera (round six): position [0, 24.2, 0], pitch 0 (level), yaw 0 (down -Z), fov 27.0 (was 30.3), shift [0.0342, 1.5517]. Horizon row -200 of 725, vanishing column 666 of 1288. Focal length 1509.9 px at 725 rows (was 1338.9).**

## For the look pass

All in metres, ground y = 0, camera at x 0, z 0 looking down -Z. **The lens changed, so every z is 1.1277 times what it was; x, heights and every pixel position of the ground are unchanged.** A ground row r is now 36540 / (r + 200) m out.

- **Pad centre** (GROUND_CENTER): x -1.78, z -62.96. Pad yaw 36.7, scale 1.045.
- **Yard**: centre x 0.00, z -62.30; half extents 23.27 (x, at the far wall) by 20.19 (z).
- **Wall lines** (inner feet): far wall z -82.48 from x -23.27 to x 23.27, 3.5 m tall, 1.2 m thick (outer face z -83.8).
  Left wall from (-23.27, -82.48) to (-24.74, -46.34), right wall from (23.27, -82.48) to (22.61, -49.00) (x, z); they
  get lower towards the camera: 3.5 m at the far wall, 2.7 m (left) and 2.75 m (right) at their near ends. Near wall:
  middle z -42.11 (outer foot z -41.81), 1.86 m tall, 0.6 m thick, from x -15.79 to x 13.40; a chamfer wall from each
  end out to the side wall's near end.
- **Front gate** (GATE_X): block x -5.80 .. -1.84 (middle -3.82); the arch panel in it x -5.44 .. -2.20.
- **Farthest standing geometry** (distance from the camera on the ground / from the yard centre; farthest z):
  far cliff terraces 137.9 / 84.9 m, z -127.5; cacti 103.7 / 49.4, z -98.2; stones 102.7 / 44.4, z -100.0; walls
  87.3 / 32.6, z -83.8; poles 86.0, z -85.2; domed building 84.6, z -84.2; tower 82.9, z -80.8.
  **The old ground limit z = -116.5 is the same picture row as z = -131.4 now (x 1.1277)**: the terraces at z -127.5
  are inside it by the same margin in the picture as before. Boulder piles: origins z -39 .. -41 (front corners),
  z -76 .. -98 (back corners); terraces origins z -111 .. -122.
- **Sun.** Both huts are the same model, material and (no) tint. The left one reads paler only because the sun
  (direction [-0.44, -0.89, 0.12]) lights its camera-facing long side and leaves the right hut's in shade.
- Every rock keeps the entity tint [1.0, 0.5, 0.4, 1]. Wall faces are plaster-coloured and upright.

## Camera

- Level and shifted, so every upright is vertical in the frame, as drawn. `"camera": {"position": [0, 24.2, 0], "target": [0, 24.2, -10], "fov": 27.0, "near": 0.1, "far": 4000, "shift": [0.0342, 1.5517]}`.
- A ground row r is 36540 / (r + 200) m out: the far wall's inner foot (row 243) 82.5 m, the near wall's outer foot (row 674) 41.8 m.
  Pixels per metre at ground row r, across and up alike: (r + 200) / 24.2 (the lens does not enter).
- Scale: the eye is 24.2 m up (unchanged: it sets the size of everything, the lens only the depth).

### The lens (round six)

For this camera a ground point's x and every height follow from the picture, the eye height and the horizon row alone;
the lens only stretches depth: z = f * 24.2 / (row + 200). So the lens has to come from objects of known shape.

| Evidence | Says |
|---|---|
| Crate lids (`lensfit.py`): 8 clearly drawn lids, the stretch that squares each lid's front and back corner | median 1.24 over the 30.3 lens, i.e. fov 24.6; spread 1.0 to 2.2 (sd 0.34): the drawn lids are not parallelograms |
| Crate feet (three foot corners per crate, two of them often hidden) | median 1.77 (fov 17.4), sd 0.60: too soft to use |
| Edge fits with the lens free (`fitc.py`, mask 111101, two starts each: 30.3 and 18) | pad 29.6; right hut 27.6 and 27.7; left hut 26.3 and 30.6; rover 23.8 and 30.3; tower 21.4 and 29.5; dome 15.3 and 26.5 |
| Edge fits at fixed lenses, pose refitted (cost, px) | see below |

| Lens (fov) | pad | right hut | left hut | rover | tower | dome | sum |
|---|---|---|---|---|---|---|---|
| 30.3 | 1.94 | 2.07 | 2.45 | 2.04 | 2.47 | 2.26 | 13.23 |
| **27** | 1.97 | 2.05 | 2.44 | 1.99 | 2.45 | 2.17 | **13.07** |
| 24 | 2.07 | 2.18 | 2.52 | 1.97 | 2.45 | 2.14 | 13.33 |
| 21 | 2.21 | 2.36 | 2.68 | 1.93 | 2.42 | 2.11 | 13.71 |

- The pad-based 30.3 was close, not right: the joint best is 27 (depth x 1.128). The long lens the crate feet ask for
  (17 to 18) is ruled out by the huts and the pad: at 21 they already cost 0.3 more each, the right hut has to grow to
  1.035 and the pad to 1.07 at a yaw 8 degrees off, and by eye (`lens_hr.jpg`, `lens_hl.jpg`) a hut at 17.4 is
  visibly too short front to back (265 rows of crop against the drawn 325; at 30.3 it is 320).
- The pad at 27 fits honestly (cost 1.97, scale 1.025); it gets 1.045, no per-axis stretch.
- What it bought: the eight lids showed 33 % more depth than drawn (289 rows against 217), now 19 % more (258);
  the drawn lids' front corners average 111.5 degrees on the ground under 30.3 and 105.5 under 27 (`lids.py`). Dome box
  bottom +18 -> +13 px, tower +11 -> +8, front left stack top -11 -> -5, front right -12 -> -8.
- **The horizon stays at row -200.** It is the one row where the two drawn side walls are parallel: at -400 the yard
  would be 44 % wider at its near end than at the far wall. The other cues disagree with each other: the floodlights'
  size ratio back / front (0.67 to 0.69) asks for about -400, the walls' drawn heights (65 px far, 67 px near) for a
  horizon at infinity, the crates' widths (41 px in the back stack, 67 px in the front one) for about +40.
- **Still true.** The drawing draws its small objects from lower down than any one camera that fits the yard, the pad
  and the huts: crates, the tower's roof and the dome keep showing some more top than drawn (19 % on the lids).

## How to regenerate

`./render.sh [out.png] [width] [height]` runs `gen.py` (writes `../../../compound.json`, never hand-edit it) and renders.
All numbers are in `params.py`; `scene.py` builds the objects from them. Tools: `crops.sh dir` (reference | render |
blend crops of every object), `cmp.py` (side by side, blend), `grid.py` (gridded zoom for reading pixels), `fitc.py`
(edge fit of one object rendered alone), `ys.py` (one object at a row of yaws beside the reference: orientation by eye), `pairs.py before|after` (reference | ours
crops into `pairs/`), `poses.py` (several poses with blends), `sheet.py`
(any models through the scene's camera), `crates.py` (crate boxes as wires over the reference), `wire.py`,
`rockbox.py` (projected boxes of the rocks), `measure.py` -> `measure.txt`.
`scene.before_takeover.py` / `params.before_takeover.py` are the state before this pass.

## Fits, object by object

The table's poses are round six's (fov 27): positions and scales from the fixed-lens edge fits, yaws re-checked by eye
at the new lens (`ys_dome27`, `ys_tw27`, `ys_hr27`, `ys_hl27`: tower 34 of 28 / 34 / 40, dome 8 of 2 / 8 / 14 / 20 (the fit's
16 skews the door), right hut 12 of 6 / 11 / 16, left hut 3 of -4 / 1 / 6 / 11). The evidence column is round five's.

**Round five: orientation by eye.** The edge-fit cost (about 2 px for everything) does not tell yaws apart, so each
object's yaw was chosen from a contact sheet: the object alone at yaws in 15 degree steps beside the reference crop
(`ys.py` -> `ys_<tag>.jpg`), by which faces show and where its features sit. Before / after crop pairs (reference | ours)
of every object are in `pairs/`.

| Object | [column, row, yaw, scale] | Orientation evidence (sheet) | Changed? |
|---|---|---|---|
| Landing pad | 623.2, 380.4, 36.7, 1.045 | `ys_pad`: at 30 the ramp's edge is steeper than drawn (slope 1.3 against 1.0), at 45 flatter (0.75): 36-38. Orange unit at the left corner, ramp at the front right, back apex at the top middle, as drawn | no |
| Yellow tower | 284.1, 279.2, 34.0, 0.652 | `ys_tw`: only at 35 are the dish on the right edge, the red strip at the bottom left, the boxes and the door centre-right of the front face, and a narrow left face (about 15 %) all as drawn; at 20 the left face is gone and the dish hangs outside | no |
| Domed building | 721.0, 261.5, 8.5, 0.875, height x 0.90 | `ys_dome`: door square to the camera on the right, annex front left, tank behind left; at 0 the block's ribbed left wall is hidden, at 15 it is wider than drawn: about 8 | no |
| Rover | 248.6, 368.5, 59.0, 0.878 | `ys_rov`: at 60 three wheels show where drawn (left, front middle, right behind the cab), the body's panelled side to the left, the windscreen to the right; at 75 the third wheel is hidden, at 45 the cab covers the body | no |
| Right hut | 1155.5, 398.5, 12.0, 0.988 | `ys_hr`: drawn long side takes 55 % of the width, ridge slope 0.40; yaw 10 gives 50 % / 0.44, yaw 25 gives 70 % / 0.32; at 15 the door end came out narrower than drawn: 12 | yaw 9 -> 12 |
| Left hut | 82.1, 486.3, 3.0, 0.911 | `ys_hl`: door end to the camera at the lower left, strapped long side to the right, ridge up-right: yaw 0 to 5. The drawn door end is wider (58 % against 45 %) AND its ridge flatter than any single yaw gives (at 15 the door end fits and the ridge is far too steep): the drawing's lower viewpoint again | no |

Projected box minus the box read off the drawing (px; left, top, right, bottom; `measure.txt`). The projected box holds
steps, antennas and hidden parts, so it overstates: tower -2 -6 +9 +8, dome +7 +1 +2 +13, pad -2 +5 +4 -4,
rover -6 -12 -3 +2, left hut 0 -2 +1 +7, right hut -5 -1 +11 +6, crates back right +1 +2 -5 -4, front left +2 -5 -1 -1,
front right -1 -8 -3 -6, floodlights: top and foot rows within 4 px, columns within 8.

### Walls

Read off the drawing with `grid.py`. Residuals from `measure.py`:

- Far wall: inner foot row 243.0 (drawn 243), top front edge row 178.9 (drawn 177 to 178). 3.5 m, pillars 3.59 m.
- Left wall: top front edge against six drawn points, rows ours minus drawn: +4.8 -1.1 +5.1 0.0 -2.1 -0.8.
- Right wall: +0.1 +2.3 +4.7 -4.3 +6.7 -4.4.
- Near wall: outer foot row 674.0 (drawn 674), top outer edge row 607.0 (drawn 606); 0.6 m thick, which shows a top face 11 px deep (I read 10 to 12 px off the drawing, not 18 to 22).
- **One honest wall height does not fit.** The drawing keeps its walls about one height in pixels (65 to 75) from
  the far wall to the near one. Honest 3.5 m side walls were 22 px too high at the frame's left edge and 13 px at the
  right; a 3.5 m near wall would reach up to row 548 and hide the yard's front strip. What the drawing demands, and
  what is built: 3.5 m far wall, side walls stepping down at their pillars to 2.7 m, near wall and chamfers 1.86 m.
- The side walls each run between their own two measured foot points: both are turned about 2 degrees clockwise (seen
  from above) against the view, so the yard is a slight trapezoid.
- Pillars: plain plaster blocks (the wall piece), 2.5 % taller than the wall and 22 % thicker, at the drawn columns
  (front wall 436, 777, 989; far wall 350, 445, 600, 870, 1012; left wall 170, 105, 43; right wall 1160, 1215, 1272). The
  pack's post with its cap read as battlements and is gone.
- Gates: the pack's arch panel has a wider opening than drawn, so it takes 82 % of the drawn block and plain wall
  fills each side. The panel is thickened to the wall (the manifest's advice).

### Crates

Each crate is its own box: three foot corners and the top row are read off the drawing (`params.CRATES`). Every crate has
the same yaw, 32 degrees, as drawn (their separate least-squares yaws average 31); width and depth are set so both far
corners fall in their drawn columns, so the stacks are tidy and as wide as drawn. Because of the camera mismatch the far
corners miss their drawn rows: 1 to 7 px in the back right stack, 8 to 20 px front left, 7 to 15 px front right (ours
show more lid). Order as drawn: back right two cream behind, cream front left, grey front centre, orange right; front
left two cream behind, cream front left, orange front centre, grey right; front right two cream stacked left, cream
behind, grey front centre, orange right.

- Cream: `SM_Prop_Container_01`, the long cream container end-on to the camera with its plain door side up. Candidates
  were rendered from the scene's camera: its two other long sides carry big fans (the orange windmill of the X-top
  variant), and the fourth is the busy louvred side, so the door side is the plainest lid. A fan still shows, foreshortened,
  on each crate's left face, where the drawing has a dark panel. `SM_Prop_Crate_03` is plainer still but taupe with a
  black band, not cream.
- Grey: `SM_Prop_Container_07_Alt01B`, window side to the camera. Orange: `SM_Prop_Container_04`, SYNCOMM end on the face
  right of the near edge, as in all three drawn stacks.

### Floodlights, poles, cables

- Floodlights: yawed exactly at the camera so both heads are square to it; scaled to the drawn width, the near leg on
  the drawn foot row, the heads' top on the drawn top row.
- Poles: four as drawn, at columns 457, 624 (short, by the tank), 877 behind the far wall and 1112 inside the far right
  corner (ground row 266). I see no fifth pole in the drawing.
- Cables: 457 -> the tank's left side, the building's roof -> 877, 877 -> 1112; two clean strands each
  (`SM_Prop_Cable_15` / `_16`), stretched along the span only as far as possible: sag 1.05 / 0.45 / 1.15 m against the
  drawn 1.8 / 0.5 / 2.3 m, because stretching the sag thickens the strand.

### Rocks, cacti, stones

- Boulder piles (`params.MASSES`): each drawn mass is 3 or 4 of the pack's flat-topped blocks (`SM_Env_Cliff_Flat_01..03`),
  shallow front to back, each tilted its own way, the middle ones tallest; every block is sunk until its whole base rim is
  under the ground (nothing floats).
- Far cliffs (`params.TERRACES`): the same blocks, large, stepped up towards the frame's corners (the plain cliff columns
  are gone).
- Cacti: the pack's smallest nub clump (`SM_Env_PlantNubs_01`, a few slim columns), green tint, scaled to each drawn box;
  its orange twin stands inside it a little taller, so only the tips show yellow.
- Stones: 33 `SM_Env_Sand_Rock` clusters at spots read off the drawing.

## Cheats, all of them

1. Near wall and chamfers 1.86 m against the far wall's 3.5 m; side walls step down from 3.5 to 2.7 m towards the camera.
2. Domed building's height x 0.90.
3. Left hut scale 0.911 against the right hut's 0.988.
4. Crates: every crate scaled on each axis apart to its drawn box (the cream container is 2.2 x 2.2 x 4.1 m and is squashed
   to a near cube of about 2.2 x 1.5 x 1.8 m; the grey one is 2.2 x 2.2 x 3.5 m). Boxes grown 8 to 12 % over the fitted ones
   because the models' bodies are smaller than their bounding boxes.
5. Floodlights scaled apart in width and height.
6. Poles 1.7 times stouter than the pack's; cables stretched in span and sag.
7. Gate blocks: arch panel thickened, plain wall either side of it. Pillars are wall pieces, not the pack's post.
8. Boulders and cacti scaled on each axis apart; a second, orange cactus inside each green one for the tips.
9. The right chamfer is 1.3 m thick, the near wall 0.6 m and the left chamfer about 0.5 m: as drawn.

## What still differs, and why

- **Tops (camera).** Crates, tower roof, domed building and the floodlights' heads show more top than drawn. Not fixable by
  yaw or placement; tilting objects back would fix the picture and break the walkable scene, so it is not done.
- **Floodlight heads (model).** The heads face the camera, but the model's lamps are small and seen from above; the drawn
  ones are large hexagon clusters seen face-on.
- **Cream crates (model).** Plain lid instead of the drawn X-brace; a fan on the left face; no white light strip on the front.
- **Grey crates (model).** Cluttered top (handles, machinery) where the drawing has a flat hatch.
- **Rover (model).** Teal trim and dark glass where the drawing is orange and grey; pose and wheels as drawn.
- **Tower (model).** Squarer body: at the right yaw the roof ring reaches 11 px further right than drawn.
- **Huts (camera + light).** Left hut: door end narrower than drawn at the yaw that fits the ridge. Its paler colour is the sun.
- **Boulders (model).** Blocks with flat tops and upright sides; the drawn ones are wedges with sloping lit faces.
- **Arches (model).** The pack's arch is flatter than the drawn half-round one.
- **Cables.** Less sag than drawn (see above).
- **Small stones.** Placed by eye; the pack's stone clusters are smaller than the drawn stones.
