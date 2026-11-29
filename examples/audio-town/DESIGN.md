# Audio Town: the place

**Hollow Creek**, a small American town after the end, built from POLYGON Apocalypse (and its PolygonGeneric kit).
Survivors live in it: the diner is their saloon, the boarding house their dormitory (the landlady keeps the TV going),
the garage their workshop, and under the garage they dug into an old fallout bunker. The motel out on the meadow
road is shut (its rooms are closed boxes in the pack: scenery). One straight road runs through it all: in across the meadow from the
south, up Main Street, past the church into the quarry square, and into a tunnel in the hill. Every acoustic
demonstration of `examples/audio-showcase` is a real place here.

Coordinates: scene metres, x east, y up, **north = -z** (as every scene file). Street centre line x = 0.

## Map

```
                         north (-z)
         z -125 ┌───────┐  tunnel exit (daylight, a cut in the rock)
                │ROAD   │  5.2 m arched concrete tube, 40 m
                │TUNNEL │
         z -85  └──┬────┘  portal in the hillside        ~~~ hill (mountain + cliffs) ~~~
  QUARRY CLIFF ┃   │
  (echo wall,  ┃   QUARRY SQUARE (gravel, 70 x 40 m, open to the east)        water tower (14,-32)
  x -45, 14 m) ┃   │   clap spot (-22,-58): 23 m from the face
         z -40 ┃   │
      ┌────────┐   │   ┌───────────────────┐
      │ CHURCH │ ← │   │ CONTAINER WORKSHOP│  steel, 20 x 18 x 6 m
      │ 16x12  │   │   │ (generator)       │
 z -23└────────┘   │   └───────────────────┘ z -6        BUNKER (y -9, under street + workshop)
      path west    │                                      ┌──────────┐ common room 12 x 10
 z -14┌────────┐   │   ┌──────┐┌─────────┐                │ radio    │ (x 2..14, z -18..-8)
      │BOARDING│   │   │HOUSE ││GREENHSE │ z +2..+11      └────┬─────┘
      │ HOUSE  │ → │   │parlour│ glass    │                    │ corridor leg B, 34 m north-south (x 6..8.5)
      │ (TV)   │   │   └──────┘└─────────┘                    │
 z +15└────────┘   │   ┌──────────────────┐┌──────┐           │
      alley        │   │ GARAGE (AutoRepair) ││STAIR │  shaft  └──── leg A, 18 m east-west (z 26..28.5) ──┘
 z +20┌────────┐   │   │ bays face street   ││HOUSE │  12.5 m tall, down to y -9
      │ DINER  │ ← │   │ 24 x 16.5 x 7.7    ││8 x 8 │
 z +36└────────┘   │   └──────────────────┘└──────┘ z +40
  ════ town gate (barricades, junk walls) ═══ z +40 ═══
                   │
          MEADOW (grass, trees, birds, wind)       start: on the road at (1.5, 0, 62) looking north
                   │
         z +150    road in from the south
```

## The route (one walk, about six minutes)

Meadow (start, past the shut motel, the town ahead) → through the gate up Main Street → **Diner** (batwing doors) →
out, north along the sidewalk → **Boarding house**: the hall (the TV muffled through the office wall, then the hatch
slid open), the **bedroom**, its **bathroom** and **closet** → out, north → **Church** → out the west path → **Quarry square**: clap at the cliff → north into the
**road tunnel** (the car comes through) → back south → east side: **Container workshop** → **House parlour** (window
onto the street) → **Greenhouse** behind it → **Garage** → back door → **Stair house** and down the **shaft** →
**corridor** (leg A, round the corner, leg B) → **Bunker common room**. Back up the same way (one entrance: the
bunker is a dead end, as a bunker should be).

## The spaces

Sizes are interiors, width x length x height. "Demo" = which showcase demonstration it carries.

| place | where (x, z) | size | made of (acoustic) | floor | demo | listen for / why it is interesting |
|---|---|---|---|---|---|---|
| Meadow | z > +40 | open | grass, trees (foliage) | grass | open field | nearly dry: birds in two trees, wind, the car approaching and passing (Doppler), thunder far off |
| Main Street | x -7..+7, z -40..+40 | 14 m between facades, 80 m long | asphalt, concrete sidewalks, building fronts | asphalt / concrete | street canyon | a clap flutters between the two rows of facades; the car's pass is louder and longer than in the meadow |
| Diner | x -18..-7.5, z +20..+36 | 10.5 x 16 x 4.5 m | painted panel walls, big windows (glass), tile floor, booths (fabric) | tile | cyclable room (M), music source | the survivors' saloon: music (piano / radio on the counter), murmur and glasses; press M: concrete, wood, carpet, glass, metal |
| Boarding house hall | SM_Bld_House_01, west side, z ~-2..12 | 2.3 x 4.8 x 2.9 m + kitchen ell | plaster, floorboards | wood | window / hatch | the landlady's TV through the office wall (muffled), through the hatch when it slides open (bright), through the door |
| Landlady's office | | 4.8 x 4.8 x 2.9 m | plaster, a rug | wood | wall transmission | the TV, bright in here |
| Bedroom | | 4.9 x 3.1 x 2.9 m | plaster, curtains, a bed | carpet | dead room | dead and intimate; the TV two walls away |
| Bathroom | | 2.9 x 1.7 x 2.9 m | tile | tile | small bright room | short and ringing: dripping tap, extractor fan |
| Closet | | 1.8 x 1.7 x 2.9 m | clothes (fabric) | wood | tiny dead room | hardly any room at all |
| Church | x -24..-7.5, z -28..-16 | 12 x 16 x ~9 m (17 m steeple) | plaster, wood, stone floor, pews | stone | big reverberant hall | the longest reverb in town; the bell up in the steeple every 20 s; the organ / harmonium at the altar |
| Quarry square | x -45..+25, z -40..-85 | 70 x 45 m, one cliff | gravel, rock cliff 14 m tall on the west | gravel | outdoor echo wall | clap facing the cliff from (-22, -58): one echo 135 ms later from the cliff's side; thunder rolls off it |
| Road tunnel | x -2.6..+2.6, z -85..-125 | 5.2 x 40 x 3 m arched | concrete (rock outside) | asphalt | long tube | a long dense ring; the car rushing through (Doppler in a tube); open at both ends |
| Container workshop | x +8..+28, z -24..-6 | 20 x 18 x 6 m | steel container walls (metal), corrugated roof | steel | metal space | metallic and boomy; the generator droning, welding, an anvil / hammer; throw a ball |
| House parlour | x +8..+17, z +2..+11 | ~8 x 9 x 3 m | wood | wood | warm wooden room, window | piano or clock and kettle; the window to the street (E) lets the street in |
| Greenhouse | x +20..+28, z +2..+10 | 8 x 8 x 3.5 m | glass walls and roof | dirt / gravel | glass | rain / sprinkler on the glass, bright hard reflections |
| Garage | x +7.5..+24, z +16..+40 | 23.6 x 16.5 x 7 m | concrete block, roll doors (metal) | concrete | big hard workshop | compressor, air tools, the radio; bays open to the street |
| Stair house + shaft | x 24..32, z 22..30, y -9..+3.5 | 8 x 8 x 12.5 m | concrete | concrete | tall shaft / stairwell | flutter between the walls, the shaft ringing; clap at the top, the middle landing and the bottom |
| Bunker corridor | leg A x 6..24 z 26..28.5; leg B x 6..8.5 z -8..+26 | 2.5 x 18 + 34 m x 3 m | concrete | concrete | corridor round a corner | the common room's radio reaches you round the corner, from the corner; shut its door and it goes dull |
| Bunker common room | x 2..14, z -18..-8, y -9 | 12 x 10 x 3.2 m | concrete, pallet floor (wood), bunks (fabric) | wood | low concrete room | ventilation hum at the vent, a flickering tube's buzz, the radio |

**Doors** (hinged unless said): diner batwings (a pair), diner back door, boarding house front / side / back doors,
bedroom, bathroom, closet and office doors, church double door, house front, greenhouse, workshop (steel), garage back
door, bunker door at the top of the shaft (steel), the steel door at its bottom, common room door (steel).
**Windows**: the office hatch (a pane sliding up over a counter), the house parlour's window.

## How it is built

- `tools/make-scene.mjs` (tracked) builds `scenes/town.json` from tables like the box showcase: places, buildings
  (Synty prefabs placed with yaw), modular pieces laid on a 2.5 m grid (bunker walls, ceilings, floors, stairs, the
  PolygonGeneric walls, doors and windows), props, lights per space, sources (from sound's map), doors, switches,
  balls, the player. It also writes `tools/places.json` for play (places, boxes, spots, signs, doors, switches,
  route) and project.json's acoustic materials.
- Converted models live in the git-ignored `models/` (the assets teammate's import script rebuilds them from
  `~/Downloads/POLYGON_Apocalypse_Unity_2022_3_v1_19_4.unitypackage`).
- **Acoustic materials**: every entity gets an explicit `"acoustic"` (no guessing by name) from its place's table.
- **Acoustic proxies and colliders**: the detailed Synty buildings are drawn as they are; what sound and the walker
  meet are simple boxes per wall / floor / roof (the same box is the collider and the acoustic surface), built from
  the places' tables and checked against the pack's own `*_Collision.fbx` meshes. Small props carry no body and no
  acoustics unless they matter (bed, booths, pews, piano, generator).
- **Light**: day outside (high sun, sky); interiors lit by their own warm / cold point lights (tubes in the bunker,
  sodium in the tunnel).
