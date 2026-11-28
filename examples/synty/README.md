# Palm City Beach (Synty)

The A&GPU engine aimed at one art style: every 3D asset is a Synty POLYGON asset. This project is the base scene of
that direction: POLYGON Palm City's beach as Synty's own screenshot composes it (the lifeguard tower, the sun beds and
the stereo, the surfboards on the fence, the quad bike, the palms, the super yacht in the bay, the cloud ring), a flat
world lit by one sun and the sky, walked in first person.

Why Synty only: a palette-textured, low-poly, instanced world lets the renderer spend everything on light, shadow and
scale instead of material generality. The island's planet, ocean, terrain and biome systems stay in `island-gs`; this
project takes the island's shared code only where it is flat-world ready (the walker, the ragdolls next).

## Files

| Path | What |
|---|---|
| `project.json`, `scene.json`, `present.glsl` | The project, the generated scene, the FXAA present pass |
| `project-alley.json`, `scene-alley.json` | The night alley: the second scene the same script writes (below) |
| `project-street.json`, `scene-street.json` | The night street: three blocks, 76 buildings, 325 lamps, the scale test (below) |
| `Code/SyntySea.gs` | The sea: the water level drawn per pixel against the beach (shallow and deep colours, foam, waves, reflection) |
| `Code/Flat.gs` | The flat world: the island's `PlanetSpace` / `WalkableDeck` / `Isl` signatures with their flat branches only, so shared code is copied unchanged |
| `Code/FlatWalker.gs` | First-person walker (WASD, Shift, Space, mouse) on the ray scene's ground |
| `tools/palm-city.mjs` | The importer and scene composer (below) |
| `tools/palm-city-ragdolls.mjs` | The scene's ragdoll block: the island's solver, brain and 128 figures with the Synty characters as their skin |
| `tools/synty-character.mjs`, `tools/blender-character.py` | The Palm City characters as the ragdoll skin (below) |
| `models/palmcity/` | The converted assets and their textures (committed: a project decision, as the island's biomes); `.cache/` is the converter's FBX cache (ignored) |
| `models/synty-chr/` | `palmcity.glb`: the character rig, 13 bodies as nodes and the citizen's 61 clips retargeted; `palmcity.json` the manifest; `textures/` the tinted palettes; `.src/` the Blender exports (ignored) |
| `ragdoll/` | The ragdoll data: `synty-build`, `synty-skin`, `synty-joints` (.bin + .json, from the tool) for the Synty rig; the citizen's set and the learned get-up / walk nets beside them |

## The pipeline

```
node examples/synty/tools/palm-city.mjs [--source-dir <Downloads>] [--only <asset>] [--scene-only]
node examples/synty/tools/palm-city.mjs --catalog SM_Prop_Deck_Chair_01 SM_Bld_Dock_Railing_01@B ...
```

The source pack (`POLYGON_Palm_City_SourceFiles_v3`, owned, read in place from Downloads) is converted with the
island's pinned ufbx extractor: each FBX becomes one glb with a primitive per material slot. The pack's
`MaterialList` names every slot's texture (the palette atlases `PolygonPalmCity_0N_A/B/C`, plaster, roof tiles, leaf
and bark cut-outs); the FBX materials still carry the pack's working title (Sunshine City) and older texture names,
which the importer aliases. Textures are copied beside the models at the engine's 1024 texture size (tga to png,
alpha kept). Slots the Synty shaders compose rather than texture (wood, plaster, glass, lit) get flat colours. Palm
slots are split into fronds and trunk by each triangle's uv centroid in the leaf texture's alpha; every alpha cut-out
slot (fronds, flowers, chain link) goes to its own glb, and the scene gives it an alpha-tested, two-sided material.
`SM_X@B` converts with the B palette.

Three more owned packs feed the sea floor, read in place the same way: `realm:` (POLYGON Pirate Realm v2), `pirate:`
(POLYGON Pirate Pack v5) and `jungle:` (POLYGON Nature Biomes Tropical Jungle v3); an asset spec names its pack
(`realm:SM_Env_Coral_01`, the default is `palmcity:`), `--catalog realm:SM_Prop_Fish_01 jungle:SM_Prop_Coral_05` looks at
candidates. Their material lists differ (the pirate packs write `Slot: Name` with an `Albedo: file.png` line, the Nature
Biomes lists the shader's maps: `_Leaf_Texture`, `_Trunk_Texture`, `_Triplanar_Texture_Side`); one parser reads them all,
and a texture resolves by the listed file, the slot's name, the pack's alias (the Realm's rocks name `Generic_Dirt`, which
no pack ships: `Rock_Wall_01`; its untextured `SeaCave_Triplanar` slot: the cave wall; the chest handles' `Generic_01_A`:
the palette; a wreck's `ShipSails` custom shader: the torn `Sails_03`), then by the name's tokens inside a shipped stem,
every substitution printed. A Nature Biomes tree slot (a leaf and a different trunk texture) is split by the leaf's alpha
as the palms are. Units: the Realm and the Jungle are metres; the Pirate Pack's legacy files label centimetres but hold
metre-sized coordinates (the island's 100x correction, applied per pack), except its v5 creatures (`SM_Shark_01`,
`SM_Fish_01`), which are metres already. An asset's `scale` is baked into its vertices, so `catalog.json`'s bounds show
the placed size: the Realm's fish are market props (0.6 to 2 m, each species scaled to a school's 0.5 m), the Jungle's
corals and starfish table-top pieces (x3, x2), the Realm's wrecks galleon-sized (a 30 m section, 37 m standing masts:
x0.5 with the masts dropped, a fallen mast placed on its own). Textures of the other packs are copied as
`<pack>_<stem>.png` (sand, grass and palm bark exist in two packs). The turtle (`Turtle_Rig_01`) is skinned: not converted.

The beach is a generated heightfield: the water's edge (sand at y 0, the sea's level) runs diagonally away from the
walker's start, 1.6 m to its right and 0.8 m further out per metre ahead, dunes rise behind it, and a low sand spit
crosses the bay in front of the yacht. The sea is the `SyntySea` component (`Code/SyntySea.gs`), drawn per pixel
against the beach. The layout is written in the script in metres (+Y up, the walker looks along +X, the sea to its
right); `place(asset, x, z, yaw, options)` seats an asset on the sand (`y`, `lift`, `pitch`, `roll`, `scale`,
`material`, `shadows`). The yaw turns a model's local +X to (cos yaw, 0, -sin yaw) and its local +Z to
(sin yaw, 0, cos yaw); a dock railing panel extends 2.5 m along its local +X from its pivot post. Asset options:
`slots` overrides a material slot ({ tex | color, tint, roughness }), `paint` repaints palette cells by uv rectangle
(the pink lifeguard hut is the beach shop repainted), `drop` skips nodes by regex, `@B`/`@C` pick a palette variant.
The walker's `FieldOfView` is the vertical angle; the screenshot's low, wide shot is eye 0.8 m, pitch 9 up, 60.

### The sea floor

Past the water's edge the bed keeps the edge's own slope for 4 m, then falls to a reef shelf (-1.5 m at 10 m out, -3 m
at 25 m, rippled by low noise), drops between 25 and 34 m into a channel 9.5 to 12 m deep (a gentle trench crossing the
bay in front of the spit, deepest at its middle) and rises past 58 m back to the old -4 m floor by 80 m; the edge line,
the dunes and the far shore are as they were, and the spit's cone stops at the shelf so the channel runs clear in front
of it. The script dresses it with `place()` (y = the bed) from a seeded generator, the same bay every run; a point is
(x, d), d metres out from the edge at x. On the shelf: 14 coral clusters round rock bases (the Realm's reef chunks and
the Jungle's corals mixed), loose corals, seaweed and starfish scattered, the Realm's small wreck lying off the spit's end
with its ribs breaking the surface, a rowboat and scatter beside it. In the channel: a kelp forest (Kelp_Group and Kelp_01
stems, 7 to 10 m tall, dead kelp lying between), the Realm's large wreck broken in four sections along the channel with
two masts fallen beside it, nets draped on the hull, chests, skeletons, anchors, barrels, bottles, a cannon and its
balls spilled round it, the Pirate Pack's old wreck at the far end; the channel's walls are the pirate packs' large and
basalt rocks and the Jungle's cliff down the drop and up the far rise, a sea stack and a rock arch beyond. The fish are
entities for `SyntyFish` (`Code/SyntyFish.gs`, the lead's schooling component: `School`, `Speed` m/s, `Radius` m round
the spawn, `YawOffset` from the catalog's bounds so a species swims nose-first): six schools of 10 to 16 fish of one species each (the Realm's Fish_02..06 and the Pirate Pack's fish) over
the shelf and in the channel, two sharks cruising the channel (School 10, 11), an eel in the wreck (12), the giant fish
deep (13). The Realm's turtle rig is skinned and stays out.

### The night alley

`scene-alley.json` / `project-alley.json` (the same script writes both scenes) is Synty's back-alley shot at night:
brick-textured wall planes with the pack's graffiti and poster decals (alpha-tested planes a few centimetres off the
wall), the chain-link fence with the DANGER sign across the back, the dumpster, the trash bags, the burning barrel,
neon on the left wall, a purple wall light on the right, a sodium street lamp at the mouth, a wet floor. The night
is a dim blue moon, a navy sky, low ambient and the scene's `lights` (point and spot), which the composer turns into
`SyntyLamp` entities. A wall-mounted sign, poster or light has its back at its local z = 0 and its face toward local
+z (`catalog.json` bounds), so it stands on the left wall (z -2.75, normal +z) with yaw 0 and on the right wall with
yaw 180, its back a centimetre off the wall. The alley carries the beach's ragdoll block with a crowd of three.

### The night street

`scene-street.json` / `project-street.json` (the same script's third scene) is three blocks of Palm City at night,
built to stress the engine at scale: a main street along +x (the road z -6..6, the kerbed sidewalks out to the
facade line |z| 10) crossed by three side streets (centred x -6, 56 and 118, blocks reaching |z| 40), eight blocks
of 76 buildings, the sand and the sea past the far end with a lighthouse on the shore, and 335 lamps. Each building
is a box body of its colour with the wall kit hung on its street faces: the kit has no plain wall, its walls are the
window and door panels (2.5 x 3 m, along local +x, front at -z), so a building is `floors x modules` panels, a
cornice over the ground floor, a parapet (`SM_Bld_Roof_Edge_*`) on the roof line, awnings, a neon and a blade or
marquee sign on a shop, balconies on flats, a rooftop sign or a lit billboard on some tall ones, corner columns
where two faces meet. The attachments (awnings, trims, deco signs, balconies, wall lights) project along their local
+z, so they take the wall's yaw + 180 and a pivot at the module's far end. The wall pieces are coloured through
their plaster slots (`win_a_pink_lit`: a Deco_Wall_Window_02 in pink with the glass slot a warm emissive at
`KHR_materials_emissive_strength` 2.5; `_lit` dropped for dark glass; shop fronts are always lit). The road kit:
`SM_Env_Sidewalk_Edge_01` is a 2.5 m tile whose kerb face is at local z 2.2 with a gutter strip beyond, placed
2.2 m back from the kerb line at the kerb's height (0.15); `SM_Env_Sidewalk_Corner_01` rounds its (+x, +z)
corner; the road itself is a plane of the pack's `Road_Grey_01` with the markings as flat strips. The cars run
along their local z (yaw 90 noses them along +x). The pack has no road straights, no plain walls and no flashlight.

The lamps (`lights`, turned into `SyntyLamp`s): a sodium street lamp every 11 m on both sidewalks of every street
(spot 14, range 12, a 55 degree cone, the arm over the road), a neon on every shop (8 to 14, range 6 to 9), a warm lamp
in every lit window of the lower floors on the street faces (2.2, range 3.5, no shadow), the headlights of the
cars just parked (two spots, range 7), the strings of lights across the street, the door and billboard lights,
the lighthouse's beam back along the street (range 60). The composer bins the lamps as the lamp pass does (4 m
cells, a lamp in every cell its range square touches, twelve slots a cell) and prints the fullest cells: the
sodium lamps alone put six in a cell between them (range 12 both sides), so about 4% of the cells run over the
twelve slots and drop lamps; sixteen slots would clear it. The walker starts on the first corner's north
pavement looking down the street, a quad parked at the kerb beside it and the motorbike in the next gap along, both
nosed out toward the road (V rides them; the road, the cross streets, the two main sidewalks, every building box and
every parked car (a static box of its catalog bounds) are physics bodies, so they drive the street and stop at a
facade or a parked car instead of passing through it);
a sedan (SM_Veh_Sedan_01, Id 5) parked in the near lane a little down the street: Code/SyntyVehicle.gs sized to a car
(1.3 t, the quad's wheel model and Pacejka tyres, 30 m/s, a steering wheel that turns six times the rudder angle, its
glass see-through), V drives it, C the chase rig or the driver's seat, and a full set of lights through the lamp
grid: L the headlights, the tail lights with them, flaring under the brakes, white reverse lights while backing, amber
indicators on the left and right arrows (both for hazards), blinking; its glass at night is smoky with a faint glow of
the sky (opacity 0.6, a small emissive), because with no sun to put a highlight on a pane and the lamp grid not
lighting the translucent pass, the day scene's pale pane vanished and the car looked windowless; the vehicle packs whatever is lit each tick
and SyntyLights binds them after the hand light; the crowd point is that pavement and `RagdollPlay.GroupSize` is 24, so Y drops
a big group (nobody at start, as everywhere).

`--catalog` renders named assets in a row for a look at candidates (writes `scene-catalog.json` and
`project-catalog.json`, ignored by git).

### The characters

```
node examples/synty/tools/synty-character.mjs [--source-dir <Downloads>] [--blender <blender.exe>] [--bodies Surfer_Male_01,...]
```

`PalmCityCharacters.fbx` holds one humanoid armature and 22 skinned bodies. Blender (`tools/blender-character.py`,
Blender 5.2) exports each chosen body as a skinned glb into `models/synty-chr/.src`; the tool then renames Synty's bones
to the citizen's (`Hips` -> `pelvis`, `Shoulder` -> `arm_upper`, ...), rebuilds the rig scale-free in metres (Y up,
facing +Z, the left hand at +X: the frame the island's `ragdoll-lib.mjs` wants), turns the arm chain from the T-pose to
the citizen's A-pose and re-skins the bodies to it (the ragdoll's rest targets and Delirium's limit windows are
relative to the bind pose), retargets every clip of `models/citizen/citizen.glb` onto the rig (the engine plays clips
by index, so the 61 clips keep their order: world-space rotation deltas with a rest alignment per bone, the pelvis
translation by the hip-height ratio, 30 Hz) and writes `models/synty-chr/palmcity.glb` (the rig, each body under its
own node, the clips once) with `ragdoll/synty-build`, `synty-skin` and `synty-joints`. Synty leaves skin and hair white
in the palette and tints them in their shader through `Textures/Misc/Skin_01_Mask.png` / `Hair_01_Mask.png`; the tool
bakes three tinted palette variants (fair, tan, dark) and gives the bodies one each in turn.

### The ATV

The quad bike behind the fence drives: `Code/SyntyVehicle.gs` on the quad's entity, which is a dynamic box in the scene
(the hull between the tyres, 1.1 x 0.6 x 2.2 m, 320 kg with the rider, its centre 0.5 m up so the mass sits low). V next
to it rides it, W/S throttle and brake (S at rest reverses), A/D steer, Space the handbrake, C the camera (the chase
rig or the seat), L the lights, V steps off to its left; the engine note is the battlefield motorcycle's idle loop
(`sounds/atv_idle.wav`, the start `atv_start.wav`, listed in project.json `sgpu.events.sounds`), pitched by the
rear wheels' spin and the throttle with some inertia, run up over half a second on mounting and wound down over two
seconds on dismounting (the revs sag, the note sinks and fades); the walker (`FlatWalker`) gets `Mount` / `Dismount` messages
and skips its own movement and camera while it rides. The chase rig is a critically damped spring (`ChasePeriod`)
on a point over the hull and on the camera's seat behind it, yaw from the hull alone (never its pitch or roll, so the
suspension's dips and the bumps never reach the view), hanging back and widening with speed, the mouse orbiting it,
kept out of the sand and walls by the ray scene; first person is the rider's eye over the seat (`SeatEye`), the mouse
looking round from the nose, the hull's lean felt at half (`SeatLean`). The quad is in parts, the FBX's own nodes
(`tools/palm-city.mjs`: `keep` picks a node, `origin` makes it turn about its own pivot): the hull, one wheel (the
front left serves all four; the right ones turn round to face out, their spin the other way) and the handlebars, each
its own entity with `Code/SyntyVehiclePart.gs` (the hull too: the body entity's own mesh, drawn from the physics
export, shook against the parts at speed, so it stays hidden), which takes its place and rotation from the one pose
the vehicle snapshots in its tick, so nothing moves against anything else: the
wheels spin with their hubs, the fronts steer, each sits where its ray met the ground (the suspension shows), the bars
turn about the stem's leaning axis (`StemTilt`). The lights: two headlight beams and a red tail light the lamp grid
binds after the hand light (`SyntyLights`), so they get shadows, the wet-road reflections and the glow in the air;
the hand light stays in the pocket while riding.

### The golf cart

`SM_Veh_Golf_Cart_01` (Id 6 of `SyntyVehicle`), on the flat sand west of the start and at the street's kerb in the gap
between the supercar and the sedan: the quad's class sized to a cart (450 kg with the rider, a 1.3 x 0.9 x 2.8 m box,
wheels of 0.315 m on a 2.1 m wheelbase and a 1.12 m track, 260 N m at the rear wheels to 8 m/s, 35 degrees of steering),
with its windscreen see-through, headlights and tail lights on L (no indicators, no reverse lights, as the real thing),
the steering wheel turning four times the road wheels. Its note is the battlefield golf cart's electric motor loop
(`sounds/cart_motor.wav`, sound 4), which is what gave `SyntyVehicle` its `EngineSound`, `StartSound` and `Voice`
properties (the cart has no starter, voice 16). It also found a bug: every four-wheeler cast its wheel rays into the
same four physics query slots, so two on one beach read each other's hits (the cart sat with no wheel on the ground);
the slots are four per vehicle by its Id now. `SyntyTrails` stamps fourteen wheels.

### The dune buggy

`SM_Veh_Buggy_01` (Id 7 of `SyntyVehicle`), on the sand further west, nosed toward the dunes, and at the street's kerb
past the sedan: the quad's class sized to a buggy (700 kg with the rider, big 0.385 m wheels on a 2.4 m wheelbase and
a 1.76 m track, a quarter metre of suspension travel, 900 N m at the rear to 25 m/s, 32 degrees of steering that
narrows to 10 at speed, a soft anti-roll so it leans and lifts a wheel over the dunes), headlights, tail, brake and
reverse lights on L, the steering wheel turning five times the road wheels, and the quad's engine loop pitched down
(voice 12). `SyntyTrails` stamps eighteen wheels now, the beach's four four-wheelers and the bike.

### The pickup

`SM_Veh_Pickup_01` (Id 8 of `SyntyVehicle`), on the sand at the far west of the beach and at the street's kerb in the
long gap before the third cross street: the quad's class sized to a truck (2.2 t, 0.515 m wheels on a 4.3 m wheelbase
and a 2.04 m track, four-wheel drive with 3200 N m to 32 m/s, 32 degrees of steering narrowing to 8), the full set of
lights (head, tail, brake, reverse, indicators), the steering wheel at six times the road wheels, the quad's loop at
0.6 of its pitch (voice 10). Its door glass is the pack's Glass_01 slot and cuts to the see-through material like
the car's, but its cab glass is a plain painted node, so that node is cut out as its own part and drawn with the glass
material, riding the hull like the rest. `SyntyTrails` stamps twenty-two wheels now.

### The APC

The first asset from a second pack: the heavy APC of Synty's POLYGON Military (`SM_Veh_APC_Heavy_01`, read in place
from its own source folder like the sea floor's packs; its material list reads like Palm City's and its atlases are
the pack's Land_Vehicles pages, copied as `mil_*`). Id 9 of `SyntyVehicle`, on the sand at the far west end of the
beach and in the second cross street's southern arm of the night scene: 12 t on eight wheels, the outer four the
raycast suspension's and the inner four drawn riding them (`InnerFrontAxle` / `InnerRearAxle`), four-wheel drive with
14 kN m to 22 m/s, a slow heavy steer, headlights, tail, brake and reverse lights, the battlefield tank's engine loop
(sound 6, voice 8). The turret (`Turret`): V in, and the mouse aims as it orbits the chase camera; the turret turns
about its ring toward where the camera looks at 60 degrees a second and the cannon elevates to the camera's pitch
between -8 and 25 at 40, the pack's turret-rotation loop under it while it moves; the left mouse button or F fires
every 1.2 s: a hitscan shell from the muzzle (read the tick after), a muzzle flash and a flash at the hit through the
lamp grid, a scorch stamped on the ground by `SyntyTrails` (its last source, a 2.8 m disc), the pack's APC shot
(sound 5) and a 6 kN s recoil at the gun that rocks the hull. The parts: the hull, eight wheels (6..9 the inner
ones), the turret (10) and the gun (11), the gun's pivot swung with the turret.

### The tank

The Military pack's main battle tank (`SM_Veh_Tank_USA_01`, Id 10): `Code/SyntyTank.gs`, beyond the APC at the far
west end of the beach and in the third cross street's southern arm of the night scene. A tracked vehicle needs its
own physics: the hull (55 t, a 3.6 x 1.5 x 7.8 m box) rides fourteen raycast bogies, seven a side under the road
wheels, each a spring and damper, and its two tracks drive it by skid steering, the way a tank really turns. W/S set
both tracks' speed (18 m/s forward, 8 back, ramped at 5 m/s^2), A/D set them apart (3 m/s at a standstill, which is
a pivot in its own length with the inside track reversing, 1.6 at speed), Space brakes both. Each bogie's ground
force follows its track's slip against the ground under it (saturating at the ground's grip), the whole track's
thrust capped by the engine's 1.1 MW over the track speed, and a track's resistance sideways is near total, so the
yaw comes from the two tracks' thrust against that resistance and the tank drifts a little on sand. The turret and
the cannon are the APC's: the turret turns toward the camera's look at 40 degrees a second, the gun elevates between
-9 and 20 at 30, the left mouse button or F fires every 3 s with a 40 kN s recoil that rocks the hull on its bogies,
a muzzle flash that lights the street, a flash at the hit and a scorch; the battlefield tank's shot and idle loop
(sounds 8 and 9, voice 4). The tracks leave their own marks: `SyntyTrails` keeps a half width per wheel source now
(a tyre's 12 cm, a track's 32 cm) and stamps each track's front and rear bogie. Drawn parts (Craft 6): the hull
with its tracks and reactive armour, fourteen road wheels riding their bogies and spinning with their track, the
idlers and sprockets spinning in place, the turret with its hatches, the barrel. The track belts themselves stay
still (a rigid mesh; scrolling them is for later). C is the commander's hatch, which looks where the mouse looks.

### The jet ski

`Code/SyntyJetSki.gs`, afloat in the shallows off the start (`SM_Veh_Jetski_01`, split into the hull and the
handlebars as the quad is): one rigid body the sea's buoyancy carries, driven every tick by its own water forces:
the jet's thrust at the stern along the steered nose (the stern swings round the steering, as a jet does; reverse
weaker), a keel that sheds the sideways velocity so the hull carves, planing lift that raises it with speed, a
righting spring and damper on roll and pitch toward a lean into the turn, yaw damping, the sea's own drag. Out of the
water it is a box on the sand. V next to it (wading, swimming or on the sand) mounts, W/S throttle and reverse, A/D
steer, C the camera (the chase rig, kept above the water, or the seat), V steps off to its left. The engine note is
the quad's loop pitched higher, run up and wound down the same way; the wake is foam the sea draws from the trails
map where the stern has been (`SyntyTrails.WakeAt`, marks flagged by a height of 1000+, fading over `WakeFade`).
Jet skis carry no headlights, so it has none.

### The motorbike

The fast one (`SM_Veh_Motorbike_01`, Id 6): `Code/SyntyBike.gs`, next to the quad on the beach and a few metres on
from it on the street. One rigid body (a 0.4 x 0.8 x 2.6 m box, 220 kg with the rider) on two raycast wheels in line,
the quad's tyre on each (Pacejka's Magic Formula, relaxed slips, the implicit spin), the rear driven (520 N m fading
toward 42 m/s), the front steered about the steering head's raked axis (the model's fork: up and back at 40 degrees),
28 degrees at a crawl narrowing to 5 at top speed. A bike has no width to stand on, so every tick a righting torque
about its nose axis drives its roll to the lean the turn asks for, atan( v^2 / ( R g ) ) with R the turning radius of
the wheelbase and the steering angle, signed into the turn, up to 45 degrees and upright when stopped, and damps the
roll rate; off the ground only the damping. That is the rider's balance, not a kinematic orientation: the body still
pitches on its springs, slides its tyres, and falls over nothing. Yaw is damped a little so the long body doesn't
weave. Riding as the quad: V mounts within 2.5 m, W/S throttle and brake (S at rest a walking reverse), A/D steer,
Space the rear brake locked (a slide), C the chase rig or the seat (the seat's camera leans with the bike, mostly),
L the headlight with the tail light, flaring under the brakes, the arrow keys the indicators, V steps off to the
left. The drawn parts (`SyntyVehiclePart`, Craft 3): the body, the front wheel on its hub swung about the head with
the steering and dropped along the fork with its spring, the rear wheel on its hub, the bars and the shock turning
about the head, all from the tick's pose through the engine's `TickAlpha`. The wheels leave tracks (`SyntyTrails`
now stamps ten wheels: every four-wheeler's and every bike's), the lamps go through the lamp grid like the car's,
and the engine note is the quad's loop pitched up by 1.3.

Three things the bike taught every vehicle. A V press between two crafts in range mounted both in the same tick (each
read the walker's flag before the other's mount had landed): every craft now checks `MountFree` first, no craft of
any kind already ridden and none in its own range nearer the rider's feet (a tie to the lower Id). The seat camera's
eye was eased in world space, so at speed it trailed its target by the speed over the ease rate, over a metre at
20 m/s, behind the rear axle and inside the body mesh, which is back-face culled from inside: the body vanished at a
speed threshold. The eye's offset from the hull is eased now, never its position. The chase rig's two critically
damped springs trailed a hull moving at v by 2 v / w each, five metres at 20 m/s and eleven flat out, the bike a dot
far ahead; both springs are fed the hull's velocity times that trail (`HullVel`), so they sit on their targets at any
steady speed and still smooth the transients, and the rig restarts behind the hull when the camera toggles. The
street's shore past the road's end is a static mesh body too, so a bike flat out off the end lands on the sand instead
of falling through it to the sea and sitting in the ground.

### The bicycle

The pack has no plain bicycle; its e-bike (`SM_Veh_E_Bike_01`, a bicycle with a motor in the frame) is the bicycle,
Id 7 of `SyntyBike`, on the sand just behind the start and on the night street's north pavement a few metres along.
The motorbike's class sized to it: 95 kg with the rider, 0.39 m wheels on a 1.29 m wheelbase, a fork raked 20
degrees, 60 N m at the rear wheel to 9 m/s (the motor's), 40 degrees of steering at a walk narrowing to a degree and
a half at speed, a 35 degree lean with the righting rate scaled to the light frame, five centimetres of suspension,
and it is silent (`SyntyBike` got `EngineSound`, `StartSound` and `Voice`, -1 for none). The pedals: the crank
turns with the rear wheel at 0.45 turns per wheel turn (`CrankRatio`) and the two pedals orbit it staying level, the
left one the right one turned round. A small lamp ahead and a red one behind on L.

### Why the bikes flipped in fast turns, and what fixed it

Riding either bike up to speed and turning flipped it. Headless at 29 m/s on the sand it reproduced: half a second
into the turn the front wheel stopped dead, the hull went a metre into the air nose down and tumbled. Four things,
found one at a time. The hull box reached from the mass centre down to the wheels' hubs, so leaned past about 28
degrees its lower front corner dug into the sand at 29 m/s, stopped the nose and threw the bike; with no lean the
same turn was perfectly stable, and a slower lean only delayed the launch, which is what gave it away. The box is
the frame above the wheels now (its bottom half a metre up), clear of the ground at full lean; it is there for walls
and cars, the wheels meet the ground. The lean controller snapped the hull to its target lean in a tenth of a second,
which sweeps the contact patches sideways faster than the tyres follow and trips the bike over them (a highside), so
the lean the turn asks for ramps at a rider's pace (`LeanTargetRate`, 70 degrees a second). The wheels were rays,
and the terrain mesh's facet edges at speed are steps a ray reads in one tick, which the damper turned into kicks:
the wheels are sphere casts of the tyre's radius now (they roll over the edges the way a tyre does, the contact a
radius down the hit normal from the sphere's centre the cast reports) and the damper's velocity is capped. In the air
the righting is off, as it was: with no wheel on the ground the rider has nothing to balance against, so a hop lands
however it took off, and a bike thrown off a ripple at full lean can land on its side. The bicycle's five centimetres of
travel had it on its bump stops over the smallest ripple (twelve now), its righting rate is scaled to its light frame
(the motorbike's number was weaker than gravity on 95 kg), and its lean is a third gentler at 23 degrees. The bars
and front wheel draw a handlebar input of up to 12 degrees on top of the physical steer at speed, since a bike corners
at a degree or two of steer, which read as no steering at all. Verified: both bikes through hard turns at full lean,
the motorbike at 21 to 29 m/s left and right on the sand and the street, upright with both wheels down until the test
lanes ran out of road.

### The shells: projectiles, explosions, the shockwave, gun smoke, sounds

The APC's and the tank's cannons used to fire a hitscan with a flash at each end. They fire shells now, and
`Code/SyntyShells.gs` (one instance a scene) flies them and does everything a shell does. A gun hands over a shot
(`ShotSeq`, the muzzle, the gun's direction, its hull's velocity, `ShellSpeed`: the tank's round leaves at 320 m/s,
the APC's at 450; the APC's autocannon fires five rounds a second while the button is held, the tank's gun one every three seconds; up to 32 shells fly at once) and the shell flies under gravity and drag, cast tick by tick on its own query slot (the first
segment ignores the gun's own hull, since the APC's muzzle sits inside its box), and drawn as a tracer: one streak
particle a tick, emitted with the shell's velocity so it rides with it. Where it lands (a hit, or crossing the sea's
level) it bursts. The explosion is the scene's GPU particles, emitters the generator places (`shellEntities`, ids
40-53, all Rate 0 with a Reserve for bursts from code): a fireball (additive, white-hot to orange to a dark red
fade), a smoke column (lit, turbulent, six to eight seconds), a ring of dust rolling out along the ground (the ring
shape's outward direction turned to the hit normal), sparks (velocity-stretched, bouncing off what the camera saw)
and debris, with sizes and counts for the tank's round and a smaller set for the APC's 30 mm. On water a burst of
spray particles and a plume the shells' own screen pass draws (a noisy column rising and falling over two seconds),
plus foam on the trails map. Particles over water needed an engine change: the scene's render hooks got a
`post_late` phase that runs after every module's screen-space passes, and the particles draw there, so the sea pass
(and the lamps, the volumetrics, the trails) no longer paint over sprites, which carry no depth. The launchers run
build86 for it. The
shockwave is a screen pass after the lighting and the water: an expanding sphere (2.4 blast radii, a 0.14 s time
constant) whose rim bends the picture radially where the view ray grazes it, applied as a colour difference so it
holds at night, with a faint brightening of the rim and a heat shimmer over the fireball for a second and a half.
The blast's light is a lamp in the night grid (street-lamp scale: the grid's falloff is a window, not inverse
square, so a hundred was a whiteout), decaying over a second. The push: every ridden craft within reach takes an
impulse through its own body handle (which wakes it where it is parked; the solver skips forces on sleeping
bodies), the loose props take a force over three ticks in the per-body physics hook (the crafts' bodies carry
category bit 14 so they are not pushed twice), the ragdolls get `Ragdoll.Blast`, and the walker is shoved
(`FlatWalker.Shove`), all falling off linearly to the blast's radius (9 m and 40 kN s for the tank, 4.5 and 9 for
the APC). The camera shakes (`SyntyShells.Shake`, added by every camera: the walker's and every craft's) and the
blast's sound plays when the wave reaches the listener, both delayed by the distance over the speed of sound, with
a kick for the gunner's own shot. The guns: a muzzle flash sprite (small, since the APC's gunner sits beside the
muzzle), a burst of gun smoke along the barrel, wisps from the muzzle for two and a half seconds after, and the
tank's loader ramming the next round a second after the shot (`tank_reload`). Sounds 10-12: the battlefield
project's explosion for the APC's round, the Apache's long explosion for the tank's, the reload. Scorches are
stamped by the shells now with a radius (the trails' stamp covers a patch four times wider for them, darkest at the
centre). Switches in the effects panel: shell tracers, explosions, shockwave, gun smoke, blast shake.

### The supercar

The pack's supercar (`SM_Veh_Supercar_01`), Id 2 of `SyntyVehicle`, on the sand between the bicycle and the golf
cart and stopped in the street's far lane past the second cross street, nose toward the start. The sedan's class
tuned to it: 1.4 t low on stiff springs (12 cm of travel, a firm anti-roll bar), rear-wheel drive with 2.8 kN m at
the wheels to 55 m/s, grippy tyres, 30 degrees of steering at a crawl narrowing to 5 at speed, a high engine note
(the loop pitched up; it shares the sedan's voice, since the two are never driven at once), the full set of lights,
the doors' and windscreen's glass see-through. Its rear wheels are larger than the front, so the car class got
`RearWheelRadius` (0 keeps one size): the rear hubs sit higher by the difference, the rear tyres roll and grip at
their own radius, and the drawn wheels are the pack's front and rear meshes about their own hubs.

### Damage and wrecks

Every craft takes damage, on one contract shared by all seven classes (`SyntyVehicle`, `SyntyTank`, `SyntyBike`,
`SyntyBoat`, `SyntyJetSki`, `SyntyHeli`, `SyntyPlane`): `MaxHealth` (the bicycle 30, the motorbike 50, the golf cart
60, the jet ski 60, the quad 70, the buggy 90, the supercar 110, the sedan 120, the RIB 150, the pickup 160, the
floatplane and the power boat 200, the helicopter 250, the APC 450, the yacht 600, the tank 1000), `BurnAt`,
`RespawnSeconds`, and a `Damage` count raised by a `Hurt` message. `SyntyShells` hurts: a shell striking a craft's body
does 600 (the tank's round) or 70 (the APC's), a blast does 350 or 45 at its centre falling off linearly to its
radius, so a tank round kills anything but the tank and the yacht outright. A crash hurts too: a craft's own jolt over
`CrashJolt` (80 m/s^2, eight g) does `CrashDamage` (0.3) a unit, so a car into a wall at speed, a helicopter into the
ground or a tank ramming a car all count. Past half its health a craft smokes from its engine bay, past four fifths it
burns: `SyntyShells` emits the smoke and the flames and carries the flickering orange lamp for every burning craft
(their `Burning` and `BurnPos`), and the paint darkens and dulls with the damage: `Code/SyntyVehicleSoot.gs` is on
every opaque piece of every craft (the generator's `addSoot`, never on the glass, since a surface shader draws its
mesh opaque; each piece gets its own copy of the component array, which is what had made the supercar's, the
pickup's and the sedan's glass opaque) and shades the part's pixels from its craft's damage share, black once dead. Death: the rider is thrown out, the lights go off, the craft goes dead to V,
and `SyntyShells` sets off a blast at its centre (the tank's and the yacht's a big one, the rest the small kind), which
shoves and hurts whatever stands next to it, so a packed car park goes up in a chain. A dead bike falls over (its
righting is off), a dead helicopter's rotor winds down and its collective drops so it falls out of the sky, a dead
plane's throttle dies and it glides down, a dead boat drifts. The APC and the tank swap to the wrecks the
Military pack ships (part 12 of the vehicle parts: shown dead, every other part hidden); the Palm City cars have no
wrecks, so they sit burnt black on their wheels. A wreck burns for twenty seconds and smokes until it respawns where
it started after `RespawnSeconds` (30), whole again. The vehicle fire has its switch in the effects panel.

### The rider in the seat

Every craft has a rider: `Code/SyntyRider.gs` on a skinned Palm City character (the bodies cycle through the pack's
thirteen), one per craft on both maps (the generator's `addRiders` and its `riderPoses` table). The figure is posed
every frame from the pack's seated clip (the standing idle for the hatches and the yacht's helm), its hips on the
craft's seat, its torso leaned as the craft asks, its head turned where the rider looks, and its limbs solved: the
arms by a two-bone solve onto the grips (points in a control part's frame, so the hands turn with the wheel, the bars,
the sticks or the hatch ring), the legs onto the pedals or the floor (the bicycle's feet ride the turning pedals,
parts 7 and 8), the hands and feet aimed along the grip and the floor. Every joint is written in world space with
`SkinnedModelRenderer.SetJoint` from the hull's drawn pose, so the figure never lags the hull. Seats and feet are model
metres from the model's origin like the seat eyes and the pivots (the component takes the body centre off), hands are
metres from the part's pivot. Shown while the walker rides and the chase camera looks (hidden in the seat view, where
the head would sit in the lens); `Preview` shows it in an empty seat for the pose checks. When the craft dies the
figure is thrown as the engine's ragdoll (`Ragdoll` with the blast's shove) and lies there until the craft is ridden
again, when it is back in the seat. Checked craft by craft with a long lens from the driver's side and from the chase
camera: the cars at the wheel with the feet on the pedals, the bikes and the jet ski leaned over the bars, the quad on
its footboards, the tank's commander and the APC's driver standing in their hatches, the pilots in the cockpit and the
helmsmen at the wheel.

### The jet

The Military pack's jet fighter (`SM_Veh_Jet_01`, Id 11): `Code/SyntyJet.gs`, parked at the east end of the sand's flat
back strip on the beach with 190 m of beach ahead of its nose, and at the east end of the main street in the night
scene, which is its runway. The floatplane's stability-derivative model with a fighter's numbers (a short wing of 50
m^2 on a 12.4 m span with a steep lift slope, a 22 degree stall, strong roll, a drag rise past 180 m/s) and a turbofan
whose thrust holds with speed, 170 kN at full throttle, the afterburner past four fifths of it with a longer flame and
a brighter glow at the nozzle. On the ground it rides a tricycle gear of three raycast wheels with springs and dampers,
the nose wheel steered by the pedals, the mains braked by Space; the mass centre sits just ahead of the mains so the
stabilators can lift the nose at about 55 m/s, and the wing carries it off the sand at 65, some 160 m down the beach.
W/S the throttle, A/D the rudder and the nose wheel, the mouse the stick (mouse up is nose down, mouse right rolls
right), the left mouse button or F the cannon: a 20 mm round every 0.09 s at 700 m/s, the small kind of `SyntyShells`
shell with the small blast where it lands. C is the chase rig or the cockpit, L the landing light, the nav lights and
the strobe, V in and out by the left wing root. Drawn parts (Craft 7): the airframe with its gear struts, pods and
see-through canopy, the stabilators pitching with the stick, the flaps on each wing rolling with it, the twin rudders,
the stick itself, the three wheels spinning and steering, and the pack's wreck (part 12) once it is dead; the pilot
sits in the cockpit with a hand on the stick and the other on the throttle, feet on the pedals. The engine note is the
battlefield project's jet loop (sound 13) on the floatplane's voice, loaded by the throttle and the airspeed. The
same damage contract as every craft (300 health), its tyre marks on the sand. The pack's wing flaps are named L on
the +X wing's far side, so the generator maps them by side. The input script's mouse y is the engine's inverse: a
positive dy pulls the nose up in the headless runs.

### The inventory

Tab opens the inventory (`Code/SyntyInventory.gsx` with `Code/inventory.css`, entity 19 on the three maps): the first
screen of the game written in GSX (docs/gsx.md), a grid inventory in the manner of Tarkov. Three columns: the loadout
(the weapon in the hands and the magazine in its well, what is carried in kilograms), the backpack (8 x 6 cells) and
what is nearby (6 x 7). An item takes the cells of its kind (a rifle 4 x 2, a rifle magazine 1 x 2, rounds one cell) and
is moved by dragging: a green outline shows the cells it would land on, a red one that it does not fit. Dropped on a
stack of its kind it joins it; rounds dropped on a magazine that takes them are pressed in one at a time
(`LoadSeconds` each, the magazine and the stack lit while it lasts, stopped by moving either); a magazine dropped on the
well of a weapon that takes it is fitted; a weapon taken out of the hands brings its magazine along. The right button
opens a menu on an item: unload a magazine's rounds, split a stack in two, put it down or take it. The pointer on an
item names it. Items are records in five arrays of 48 (kind, container, cell, count); the kinds (name, cells, stack,
what it takes, weight, where its icon is) are tables in the component; the icons are one atlas,
`textures/items.png`, rendered from the packs' models by `tools/make-item-icons.mjs` (a small software rasteriser over
the converted glb files: each model turned, fitted to its cells, lit and edged). The walker stands still while it is open (`FlatWalker`
reads `Open`), Tab or Escape close it. The third column is the crate the walker stands at
(`Code/SyntyStash.gs` on a Military pack crate: its container's index and what it is filled with, ammunition, weapons,
supplies or a bit of everything; three or four on every map), empty away from one; the HUD says when one is in reach.
Every craft has stowage too, shown the same way when the walker stands at it on foot: a car's trunk (6 x 5 cells), a
bike's saddlebags (3 x 2), the tank's stowage, a boat's hold, the jet ski's seat locker, the cabins of the helicopter and
the plane, the jet's cockpit (2 x 2); some start with something aboard. What is carried weighs: over 12 kg the walker
slows and jumps lower, at 30 kg it no longer runs.

### The gun and the HUD

The weapon in the inventory's hands is the one the walker holds (`Code/SyntyGun.gs`, entity 20): the left button
fires it from the magazine fitted in the inventory (the rifle while it is held, 630 rounds a minute; the pistol once a
press), the right button aims (the weapon comes to the eye, the view narrows, the spread closes), R swaps the fitted
magazine for the fullest one of the backpack (2.3 s for the rifle, 1.5 s for the pistol). An empty magazine has to be
filled by hand in the inventory. A shot is a count the others read: `SyntyShells` flies the bullet as a shell of kind
2 (a ray a tick, gravity, a tracer; sparks and dust where it strikes, spray off the sea, a push on the body it hits,
9 damage to a craft), `SyntyInventory` takes the round out of the magazine, `RagdollPlay` gives the ragdoll under the
crosshair the bullet it used to get from R (armed, the left button no longer punches), `FlatWalker` climbs with the
recoil. `Code/SyntyGunModel.gs` draws the pack's pistol and rifle at the hold point the gun computes (sway with the
steps, the kick, the dip of a reload). `Code/SyntyHud.gsx` with `Code/hud.css` (entity 21) is the HUD: the crosshair
(its ticks open with the recoil, gone while aiming), the weapon with the rounds in its magazine and in the spare ones,
the reload's bar, and the prompt at a crate. The panel (F1) has switches for the bullet impacts and the HUD. The four
sounds are synthesised by `tools/make-gun-sounds.mjs`.

### How a weapon feels

`SyntyGun` hangs the weapon on springs from its hold point (`KickSpring`): a shot throws it back and its muzzle up
(`KickBack`, `KickUp`, a random twist) and it is home in a fifth of a second. It lags behind the look (`Lag`), leans
into a strafe, swings in a figure of eight with the steps (`Swing`), drops across the body into a carry while running
(a shot or the aim brings it back up), dips on a landing, breathes at rest, comes up from below when it is taken in
hand, and goes through a reload in three movements: tilted, down for the magazine (which is out of the weapon in
between), home with the slide racked, each with its jolt. The view takes part of every shot (`Punch`, a spring: up and
back, a little roll, a breath of field of view; `FlatWalker` adds it to its camera with the steps' head bob) and keeps
a little of the climb (`Climb`). `SyntyShells` lights the muzzle for two ticks (the weapon and the walls near it),
throws the casing to the right (emitter 38: it falls and bounces) and notes a bullet that struck a body for the HUD's
hit marker. The pistol is the pack's three models about one origin (frame, slide, magazine: `SyntyGunModel.Part`); its
slide goes back with every shot and its magazine is drawn while one is fitted. F1 has "Gun flash and casings".

Page Down and Page Up go to the next and the previous map (`sgpu.switch` in project.json names the manifests; the
player starts itself again on the chosen one).

### First-person arms

Where `models/viewmodel` holds them, the pistol and the rifle are drawn as view models: human arms holding a USP and
an M4, one skinned mesh each with the clips of s&box's first-person rigs (`tools/sbox-cloud` fetches, converts
and merges them; they are Facepunch's assets, built locally and not in the repository). `Code/SyntyViewModel.gs` plays
deploy, idle, fire, reload (timed to the gun's reload) and the ironsights pose, with the recoil laid over hip and aim,
and puts the rig at the eye with the gun's loose motion on top. Without the folder the weapons are the pack's bare
models, as before.

### The people talk

`Code/SyntyVoices.gs` (entity 28) gives the town's people (the ragdolls) a voice each of four and has them speak where
they stand: a greeting when the walker first comes close, small talk, a nervous word when aimed at, a shout at
gunfire, a cry by where a shot lands (a leg, the groin, the body, an arm or a hand), pleading while they lie wounded,
horror at a death near them, relief when it has been quiet. A hit and a death cut in; the rest waits its turn. The
nearest line is the HUD's subtitle. `tools/make-voices.mjs` holds the lines (twelve situations, three variants) and
speaks them with ElevenLabs into `sounds/voice` (144 files), writing `Code/SyntyLines.gs`: text, lengths, and how open
the mouth is through each line (from the loudness), by which `RagdollFigure` drops the jaw of the speaker (the packs'
faces have no bones or shapes: the vertices under the mouth's line of the head move). `RagdollPlay` puts four people
a few steps ahead of where the walker starts, notes where a shot landed for the voices, and adds to the hit by where
it landed: a leg is knocked from under them, a hit low in the body folds them over it, an arm is thrown back.

### Staying alive

`Code/SyntyVitals.gs` (entity 39) is the walker's condition: health (a blast takes up to 60 or 160 of it by distance, a
fall faster than 9 m/s 7 a m/s over; at none the walker is back at its start, whole), stamina (running spends it,
twice as fast under a full load; at none the walker is winded and walks until a quarter is back), water and food
(25 and 45 minutes at rest; under a fifth of either the stamina comes back at less than half the rate, at none the
health goes). The inventory's right click uses things: a syringe gives 45 health back over three seconds, a soda 45
water, a can 40 food, and with a craft's stowage shown the pliers take a third of its damage back (`Repair` on all
eight craft classes; not on a wreck), the column saying what condition it is in. The HUD draws the four bars and
reddens the screen on a hit and under 30 health; the inventory has them in its Condition panel.

Away from a crate and a craft the third column is the ground: what is dragged there (or "Put down") lies in a bag
(`Code/SyntyPile.gs`, the Military pack's backpack) where the walker stood, one of eight piles, found again by standing
at it; a pile emptied is gone. Riding, the column is the stowage of the craft ridden.

### The helicopter

`SM_Veh_Helicopter_01` (Id 7), on the flat sand behind the tower and set down in the third cross street of the
night scene: `Code/SyntyHeli.gs`. Battlefield's controls: W/S the collective up and down, A/D the pedals, the mouse
the cyclic (mouse up is nose down, mouse right rolls right), C the chase rig or the pilot's seat (the view fixed to
the hull: the mouse is the stick), L the lights (a landing light ahead and down, red and green navigation lights, a
white strobe on the tail), V in within 4 m and out to the left. The cabin is a dynamic box (2.4 x 2.4 x 7 m, 1.6 t)
whose centre sits under the rotor hub; the rotor spools up over about six seconds after mounting and gates
everything. Its thrust is 1.35 times the weight at full collective and full rotor speed (the speed squared), along the
disc's axis, the hull's up tilted by the stick up to 7 degrees, applied at the hub 2.1 m above the mass centre: a tilt
both pulls the craft along and pitches or rolls the hull the physical way, and a hinge-offset control moment on top
gives it bite, faded as the hull nears the blades' flapping rate limit (60 degrees a second in pitch, 70 in roll). The
rotor's inflow trims the thrust as it climbs and feeds it as it sinks (3% per m/s), so the vertical speed settles at
about 9 m/s up at full collective instead of running away, and S bleeds the collective at a quarter a second. The
mouse is deliberately slow: 1400 counts for full pitch, 2800 for full roll (the thin cabin has little roll inertia).
Hands off the stick the cyclic centres and the rates damp out, so the attitude holds where it was left; past 25
degrees of bank or pitch the loaded disc's flapback pulls it back; left on its own the craft levels itself, the
collective bleeds off and the rotor winds down. What we studied in the battlefield project's `Helicopter.cs` and kept:
the spool gating, lift along the hull's up, torques not kinematics, the rate-limited cyclic, flapback beyond a trim
window, auto-level when empty, the collective easing toward a hover hands off. What it lacked and this one has:
ground effect (a quarter more thrust at the skids, gone a rotor radius up), translational lift (a tenth more once the
disc flies into clean air at speed), the main rotor's torque reaction yawing the nose under power with the tail rotor
trimming most of it out, the tail fin weathervaning the nose into the airflow, quadratic drag by axis (a slippery
nose, a slab of a side, a disc of a top), a disc that unloads as it banks past knife edge, the hull's own inertia (from
the box) sizing every control and damping torque so the feel holds at any mass, a service ceiling at 60 m where the air
thins (the beach's cloud ring was raised to 66..100 m above it: its blobs are solid and hide a craft inside them), and
no arcade shove. Drawn parts (Craft 4): the body with its doors, joysticks and see-through glass, the main rotor
spinning about the mast, the tail rotor about its hub, the two cockpit sticks leaning with the cyclic (forward for
nose down, right for roll right), from the tick's pose through TickAlpha. The engine note is the
battlefield littlebird's rotor loop (`sounds/heli_rotor.wav`, sound 2), winding up with the blades and loaded by the
collective. The chase rig sits 17 m back and 6 m up, led by the hull's velocity like the others, its clearance trace
starting above the disc and ignoring the craft's own 9 m reach.

### The floatplane

`SM_Veh_Plane_01` (Id 8), afloat off the start with its nose along the bay: `Code/SyntyPlane.gs`, a real aeroplane
on real floats, so it takes off from and lands on the water the way the real thing does. Battlefield's controls: W/S
the throttle, A/D the rudder (the floats' water rudders below taxiing speed, the fin's rudder in the air), the mouse
the stick (mouse up nose down, mouse right rolls right; it centres slowly, so a pull is held by holding the mouse),
C the chase rig or the pilot's seat, L the lights (a landing light under the wing, red and green wingtip lights, a
white tail light with a strobe), V in within 4 m and out onto the left float. The body is a slab of a box about the
floats (3.8 x 0.5 x 7.8 m, 1.1 t) with collision category bit 15 set, which `SyntyBuoyancy` skips: the sea's generic
buoyancy (every body floats at 40% of its height, dragged at 2.5 of its speed a second) would never let a floatplane
reach flying speed, so this one floats itself.

The air, the way a light aeroplane is modelled in the textbooks: a stability-derivative model in the standard
body axes (x along the nose, y out the right wing, z down), the lift, drag and side force and the roll, pitch and
yaw moments as coefficients in the angle of attack, the sideslip, the three rates and the three deflections, every
force and moment at the mass centre, with Nelson's general aviation set (Flight Stability and Automatic Control,
appendix B: CL-alpha 4.41, Cm-alpha -0.613, Cm-q -19.7 with the alpha-dot term folded in, Cm-delta-e -1.122,
Cn-beta 0.0587, Cl-beta -0.0923, Cl-p -0.484, Cn-r -0.0937, Cl-delta-a 0.229 with its adverse yaw, Cn-delta-r
-0.0645, and the rest) over this airframe's 16 m^2 and 13.6 m span. That is what makes it fly like the real thing:
the pitch stiffness holds an angle of attack and the trim sets a speed, the weathercock and the dihedral hold the
nose into the wind and level the wings, every rate is damped, and the phugoid swaps speed for height slowly. Our
first cut (discrete wing, tail and fin surfaces about a mass centre that sat down at the floats) was twitchy and
could not be stalled; this one can: past 16 degrees the lift eases into a flat plate's over 12 degrees, the drag
grows with the stalled wing, and a stall-break moment drops the nose, so a full back stick at full power stalls it,
drops a wing and leaves it to recover in a dive (the test did exactly that). The propeller's thrust along the nose,
200 kW over the airspeed and 7 kN standing still, and the engine's torque rolling it a touch. It flies off at about
38 m/s and stalls at 24. The water. Four points on the floats, each float's bow and stern, each carrying a
quarter of the floats' plan area: hydrostatic lift by their depth (the plane sits 0.23 m in at rest, and the spread
of the points rights it in roll and pitch, which is also why the nose can't be raised much until the floats unload),
heave damping, planing lift on the forebody by their speed squared and their depth, and the step: as the floats
plane the water leaves the afterbody, so the stern points' lift and drag fade to a quarter by 18 m/s and the bow's
planing lift trims the nose up by itself, which is how a floatplane rotates onto the step and lets the wing take the
weight (with both ends wetted it sat pinned at zero angle of attack and 47 m/s, never flying), skin and form drag along the keel and a keel's
worth of resistance sideways, so it tracks and weathercocks on the water, and the water rudders. A landing is the
same in reverse: throttle back, glide down, flare onto the floats. Its wake is the fourth `SyntyTrails` keeps. Drawn
parts (Craft 5): the body with its floats, doors and see-through glass, the propeller, the two ailerons, two
elevators and the rudder swinging with the controls, the two yokes turning with the roll. The engine note is the
battlefield Spitfire's loop (`sounds/plane_engine.wav`, sound 3), loaded by the throttle, pitched up with the airspeed.

### The boats

`Code/SyntyBoat.gs`, the jet ski's water model sized to a hull and parametrised (the corner springs at the hull's own
corners, the thrust at its stern, its own pitch of the engine loop, its wake's width): two of them in the bay. The
lifeguard RIB (`SM_Veh_RIB_Boat_01`, Id 3) a little along the shallows from the jet ski: its outboard motor is a part
that swings with the steering about the transom clamp (to the side it pushes from), its propeller a part on the
motor that spins with the throttle, its wheel turns on its own axis. The power boat (`SM_Veh_Power_Boat_01`, Id 4),
a ten-metre cabin cruiser moored fourteen metres out: four tonnes, the helm wheel turning about its hub (four turns
of wheel per turn of rudder), the roof riding with the hull, its windows see-through (a translucent slot goes to its
own glb like the cut-outs and the scene gives it a glossy glass material, opacity 0.32); swim out to it and press V within 4.5 m. Both: W/S
throttle and reverse, A/D steer, C the chase rig or the helm, L the lights (a white searchlight beam ahead with
shadows, the red port and green starboard navigation lights, through the lamp grid like every lamp), V steps off to
port. The wakes are foam on the sea like the jet ski's, wider (`SyntyTrails` keeps four wakes). The super yacht
(`SM_Veh_Super_Yacht_01`, Id 5) is the third boat: a 41 m displacement hull of 150 t (a 10 x 3 x 36 m box the sea's
buoyancy carries 1.2 m deep), moored on the open shelf west of the start with its bow to the open sea, since a hull
that long grounds on the bay's reef shelf (it did, on the first mooring); reach it on the jet ski or the RIB and
press V within 22 m of its middle. Its band of windows and its door panes are see-through glass, the helm wheel on the
bridge turns about its hub, a searchlight and the navigation lights on L, a 5 m wide wake, 900 kN of thrust to 12 m/s
and a rudder that takes 14 degrees a second. Its hull is modelled about its waterline rather than its keel, so
`SyntyBoat` got `KeelDepth` (1.16 m here): the thrust's "how wet is the hull" test reads the keel, not the origin,
or the yacht sat afloat with no drive. Its engine voice is slot 18 (`Voice`), the slots past 31 being out of reach. The engine note is
the quad's loop at each boat's pitch (`EnginePitch`), run up on mounting and wound down on stepping off; the
battlefield project has no boat sounds to borrow.

What we studied first. The battlefield project's `VehicleController` (its `code/Vehicles/`) is a raycast car on
s&box's Rigidbody: swept-sphere suspension traces from each wheel's rest centre, springs auto-sized from the mass so a
car rests at a set fraction of its travel (with the static load shares solved from the wheel layout, so a car whose
mass centre sits off the wheelbase's middle doesn't settle pitched and creep), a progressive bump stop, and the force
pushed along the suspension axis rather than the ground normal (smoother on rough ground). Those are good and we kept
them. Its tyre is not a tyre: lateral grip cancels a fixed share of the sideways speed each step, drive is a raw force,
brakes and the handbrake cancel speed, all clamped to a multiple of the spring load; it fakes anti-roll by applying the
grip force up near the mass centre, needs a hill-hold hack to stop creeping and a ground-scrape hack to stop the hull
launching. The motorcycle sets its orientation kinematically. None of it has slip, so nothing drifts, spins up on sand or
loses the rear under the handbrake for a physical reason.

The model here, from the web research: per wheel a physics ray down the chassis' up axis from the top of the travel
(answered the next tick; the hit plane is carried to this tick, so the spring sees the ground with no latency), a
spring and damper along that axis at the hub (rate from the mass and the rest fraction, damping 0.6 of critical, the
last fifth of the travel a stiff bump stop), the force at the hub; the tyre's force at the contact point from Pacejka's
Magic Formula y = D sin( C atan( B x - E ( B x - atan( B x ) ) ) ) with D = grip x load: the slip ratio (the wheel's
spin against the ground speed under it, B 10, C 1.65, E 0.97) gives the longitudinal force, the slip angle (the
sliding direction against the wheel's heading, in radians, B 8, C 1.3, E 0.97) the lateral one, and the two are
combined by normalising each slip by its curve's peak into one slip vector, reading each curve at that vector's length
and splitting the force along it, so the total stays inside the friction circle (a braking tyre loses its cornering,
as it should). The slips are relaxed over a tyre length (0.3 m of rolling) and measured against at least 1.5 m/s of
ground speed, which is what holds the model still at a standstill instead of chattering, and each wheel's spin is
integrated implicitly against the tyre curve's slope so the stiff wheel/tyre loop can't blow up at 60 Hz (a 1.2 kg m^2
wheel against a 12 kN per unit slip tyre explodes explicitly within a tick). The engine is a CVT-like curve, 420 N m at
the rear axle fading as the cube of the speed share toward 16 m/s, the rear pair coupled like a limited slip, brakes
500 N m a wheel and never flipping a wheel's spin within a tick, the handbrake 1500 N m on the rears (they lock, the
fronts keep rolling: a drift). The fronts steer with Ackermann's split (the inner wheel sharper), 32 degrees at a crawl
narrowing to 12 at top speed; an anti-roll bar on each axle lifts the more compressed side; air drag and rolling
resistance are real forces. No wheel colliders, no velocity cancelling, no torque fakes.

The sea's buoyancy got a real draught with it: `SyntyBuoyancy` used the engine's step-body radius, which for a box is
its largest half extent, so the 2.2 m hull floated on dry sand (half its weight was lift). `Code/synty_step.glsl`
reads the box's rotated vertical half extent from the solver's record instead (a sphere's radius as before).

Headless, 8 s of throttle with a right turn: the quad crossed 54 m of beach, was at 9.5 m/s and still slowing when the
rider stepped off, the four loads sum to the weight at rest (3156 N against 3139), braking puts 1170 N on each front
and 440 on each rear and locks only the rears; the camera, the mount and the dismount all as described. The component
costs 0.1 ms a frame. Sources: Edy's Pacejka 94 parameters guide (edy.es/dev/docs/pacejka-94-parameters-explained-a-
comprehensive-guide, the simplified four-coefficient form and its surface table), x-engineer.org's longitudinal tyre
model (the slip ratio's definitions and a load-dependent curve), Pacejka's Magic Formula on Wikipedia, openvd's tyre
page (the formula and the slip angle wrap), the Space Dust Racing UE4 arcade vehicle physics tour (youtube LG1CtlFRmpU:
raycast springs instead of wheel colliders), DigitalRune's and jMonkeyEngine's raycast-car notes, and the gamedev.net
and Roblox threads on Pacejka in raycast cars (units, the low-speed divide, a single chassis body).

## The sea and the lights

- `Code/SyntySea.gs`: the sea as translucent water, a screen pass after the lamps. On every pixel whose view ray
  crosses the water level before the surface the screen holds, what lies under (the bed, the coral, the fish, a
  wading ragdoll, a floating ball) shows through water that absorbs per metre of the ray's run under it (`Absorb`,
  the red first: turquoise shallows, deep blue), with the sun's caustics playing on the bed (`SeaWaves.Caustic`, a
  moving cellular pattern that fades with depth), the waves' Fresnel reflection of the sky and the sun's glitter on
  the surface, a foam band, a lace and a bright line along the water's edge, crest foam near the shore. Under the
  water (the walker swims when its feet are 1.1 m under `SeaLevel`: the look direction, Space up, Ctrl down, a slow
  drift up) the whole view fogs by distance (`Visibility`), the surface shows from below with the sky through it
  and goes dark past the critical angle (total internal reflection), the caustics light the bed. `SeaWaves` (the
  normal from four travelling sines, the noise, the caustic) is shared with the reflections pass. Properties: Level,
  ShallowColor, DeepColor, Absorb, FoamDepth, Waves, Reflection, Caustics, Visibility. 0.3 ms at 1080p. The waterline:
  which side a pixel is on is decided at the lens (the pixel's point on the near plane, 10 cm out) against the wave
  field's height read half a metre ahead along the pixel's own direction, so when the eye bobs through the surface
  the line across the screen is the waves' own (the swell lifts it, the short waves bend it), not one switch for the
  whole frame. Along it: the view just under the line refracts (bent down and wobbling, fading over 2 cm), a soft
  bright rim (`Meniscus`) with a dark rim under it where the water is thinnest at the lens, a thin film above it.
- `Code/SyntyBuoyancy.gs`: the sea's buoyancy on every dynamic body, a force field inside the physics solver
  (`OnPhysicsBody`, one thread per body and substep): the share of the body's sphere under the bobbing level lifts it
  against its weight so it floats with `Float` of its height under (0.4: a beach ball rides high), the water drags it
  (`Drag`), the level bobs with the waves (`Bob`) so floating things rock. The beach ball, the ring and the cooler
  are dynamic bodies (`dynamic()` in the script: a sphere or a box from the catalog's bounds, a mass); the beach and
  the alley's floor are static mesh bodies so dropped things land. The beach is 135,200 triangles and the physics
  module's default mesh capacity is 65,536: a mesh over it is skipped without a word (the body creation fails and the
  entity is left out, nothing logged), and everything falls through the sand. The projects' `sgpu.physics` block sets
  `maxMeshTriangles` 262144.
- `Code/SyntyCarry.gs`: E picks up the physics body near the crosshair within `Reach` 3.5 m (a sphere cast of
  `GrabRadius` from the eye, answered the next tick) and holds it `HoldDistance` ahead of the camera by steering its
  velocity every tick (it still collides and floats); E again drops it, one toggle a press. The ragdolls' grab keeps
  E for ragdoll parts. The ball lives on the flat sand behind the fence with damping: on the edge's slope a sphere
  rolls into the sea by itself (no rolling resistance), and the physics bodies only start once the module's kernels
  are loaded, about two seconds in, when every dynamic prop drops from its spawn height.
- `Code/SyntyFish.gs`: a fish swims round its spawn in a school: every fish of a `School` follows the same drifting
  centre (a slow loop, no neighbour queries) at its own turning offset, turns smoothly, holds a lane between the bed
  (one ray down every ten ticks, cast from under the model's `Belly` so the fish never meets itself: the script writes
  it from the catalog's bounds) and `Level` - 0.4, wiggles at the swimming rate; `Speed`, `Radius`, `YawOffset`. The
  Synty creatures' nose is their local +Z (the cars' too); the camera rotation puts s&box forward, local -Z, along
  its direction, so the component looks the other way to swim nose first. Sharks, the eel and the giant fish are
  schools of one.
- `Code/SyntyLights.gs`: `SyntyLamp` entities (Tint, Intensity, Range, a spot's Direction and Cone, Flicker, Shadows)
  binned by 8 m cell round the camera each frame by `SyntyLights`, then one screen pass after the scene's lighting
  adds the cell's lamps to every lit pixel from the thin G-buffer: a smooth-window falloff, a GGX highlight, a ray
  query to the lamp for the shadow (it stops `LampClearance` 0.3 m short of the lamp, so a tube, a bulb in a shade or
  a flame in a barrel is not shadowed by its own fixture), a flame's flicker. The scene composer turns a scene's
  `lights` (point, spot) into lamps; the engine's own light list stays empty (unshadowed, evaluated per pixel for
  every light). Six lamps cost 0.6 ms at 1080p. A `Color` property in scene JSON reads four components
  (`[r, g, b, 1]`); three leave the default. The palette's emissive atlases ride with their slots (neon, lit
  windows): `forward.frag` samples a material's emissive map (build83+).
- `Code/SyntyFlashlight.gs`: the walker's hand light, the Synty phone held out in view with its torch on (the pack has
  no flashlight): a spot the lamp pass shades like every lamp, L toggles it (StartOn, Tint, Intensity, Range, Cone,
  HandOffset, Tilt).
- `Code/SyntyWaterReflections.gs`: screen-space reflections on every glossy, near-level pixel (the sea, the alley's wet
  asphalt at roughness 0.15): the reflected view ray marched through the screen's depth (48 steps to 80 m), the met
  surface's lit colour mixed in by Fresnel; a wet floor mirrors less than the sea.
- `Code/SyntyAmbientOcclusion.gs`: eight hemisphere samples against the screen's depth, temporal, 0.4 ms at 1080p.
- `Code/SyntyVolumetrics.gs`: the lamps' light in the air, on a froxel grid (the island's VolumetricLight's
  structure): a 160 x 90 x 32 grid on the view's frustum, exponential slices from `Near` to `Range` (40 m). Per
  froxel (an AfterOpaque kernel, the sample point jittered inside it by a Halton sequence and blended with the
  previous frame's reprojected grid, `TemporalBlend`): the in-scatter of the lamps of the lamp grid's cell there, the
  lamp's window falloff, cone and flicker as on surfaces, falling with the square of the distance so the glow sits at
  the fixture, a Henyey-Greenstein phase (`Anisotropy`) toward the lamp, one shadow ray for the brightest shadowed lamp,
  and the haze's density (`Density` per metre at the ground, thinning above `HazeTop`). A second kernel integrates each
  column front to back (energy-conserving in-scatter per slice, the running transmittance); the screen pass adds the
  in-scatter at each pixel's depth with two bilinear taps. Glowing cones under the street lamps, halos round the
  neon, the lighthouse beam, the barrel fire's warmth in the air. Street at 1080p: the two kernels 0.17 ms, the apply
  inside the fused screen pass. The first version marched every pixel (20 steps, a shadow ray per lamp) and cost
  6.9 ms there; the froxels are forty times cheaper for the same look.
- `Code/SyntyTrails.gs`: trails on the ground. A 2048 x 2048 map of 3 cm texels rides with the world on a torus (a
  texel holds its cell's key and is read only while the key matches, so nothing from 60 m away shows through); every
  frame a kernel stamps each source's run since the last tick as a capsule into it: the quad's wheel contacts (a tread
  of lugs across the track, a crown), the walker's feet (an oval every 0.7 m, left and right of the line, from
  `FlatWalker`'s stride), keeping the deepest mark, the time of the latest and the ground's height. A screen pass after
  the ambient occlusion reads the map under every near-level pixel at the ground's height: on the beach (`Surface` 0)
  the sand darkens where it is pressed and its track edges take the sun (an emboss from the map's slope); on the
  asphalt (1) a wet mark darkens the road and fades over `WetFade` seconds, a skid (the tyre slipping past half its
  peak) is darker and lasts four times longer.
- `Code/SyntyEffects.gs`: the effects panel. F1 opens a list of every screen effect with a switch (the sea, its
  waterline and caustics, the lamps and their shadows, the volumetric light, ambient occlusion, reflections) and the
  frame time; the mouse clicks the switches (the player frees the cursor while the panel is open), arrows or Tab
  move, Enter or Space flip, F1 or Escape close; the walker stands still while it is
  open. Every pass reads its switch there (`Scene.First<SyntyEffects>()`) first. The rule from here on: a new
  effect gets a switch in the panel the day it lands, so any look can be compared against its absence in play.
- The ragdoll crowds start empty: T spawns one, Y a ring, F makes them follow, click punches, R shoots, E grabs, G blasts.
- Night values that read well: a dim blue moon (sun intensity 0.12 to 0.15), sky navy, ambient about 0.03, a fixed
  exposure 0.2 (auto exposure lifts the night to daylight), bloom on; a fire lamp 18 range 9 flicker 0.8, a sodium
  street spot 30 range 16 cone 0.4, a neon 14 range 9.

## Running it

The desktop shortcuts "Palm City Beach (A&GPU)" and "Palm City Alley (A&GPU)" (tests/out/standalone/
launch-palmcity.ps1, launch-palmalley.ps1, launch-palmstreet.ps1 for the street: player build85, the optimiser unbudgeted), or:

```
SGPU_KERNEL_INDIRECT=1 SGPU_COMPILE_O_BUDGET_MS=0 <build>/sgpu-player.exe examples/synty/project.json --tools .toolchain
```

Keys: WASD and the mouse, Shift runs, Space jumps (swimming: Space up, Ctrl down), L the hand light, V next to the
quad rides it (W/S, A/D, Space the handbrake, V steps off), E picks a
physics body up and drops it (a ragdoll part when the crosshair is on one), T spawns a ragdoll, Y a ring, F makes
them follow, click punches, R shoots, G blasts.

On build85 the first frame comes in 0.35 s cold (the physics kernels load off the first frame, every type goes live
as its pipeline lands; the ragdoll brain's kernels take the driver about 90 s cold, 60 to 130 s per big kernel, and
join when done). On an RTX A4500 at 1600x900: the beach with the sea floor and the fish 3.7 to 4.0 ms a frame, the
alley 4.5 ms, the street 5.3 ms (325 lamps; 6.2 ms at 1080p), all without a crowd; the ragdoll crowd adds the
solver's step (1.9 ms for a few, 8.5 ms for 60: one thread per ragdoll, so its latency is the floor).

## Next

The solver's step parallel across joints (big crowds at the same latency); the Synty characters' idle and walk polish
on the ragdolls (the clips are the citizen's, retargeted); the drop's 1 m grid reads as pleats under water (a finer
grid on the slope); the wreck field's barrels and bottles as floating bodies; cumulus clouds; the Synty-only renderer
work: palette materials, instanced meshes.
