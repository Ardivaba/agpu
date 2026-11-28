# Ringgate

Ringgate (from `../shaders/Showcase/ringgate`) rebuilt as an A&GPU scene: every body in it is a GameObject with a GPU
component that draws itself with `OnRenderPixel`, so you can move, turn, scale and add them in the editor. Sol and its
planets with Ring A, a wormhole whose other mouth is by Gargantua (a black hole with its accretion disk), Gargantua's
planets with Ring B, two skies, and the starfighter you fly between them, land on a ring and step out of.

## The data

The rings, the planet and the ship are baked from Synty's POLYGON Sci-Fi packs (licensed to the project owner) and are
committed in `Assets/ringdata/` (each file under 100 MB, as GitHub requires). To regenerate them,
`tools/fetch-data.mjs` cuts them out of the shaders repo's `Assets/shadertoy/ringgate.bin` (after a new bake there):

```
node examples/ringgate/tools/fetch-data.mjs [path/to/shaders]     # default: ../shaders next to this repo
```

| File | What |
|---|---|
| `ring_a.bin`, `ring_b.bin` | the two rings (RGBA32F data textures, 2048 wide): models, BVHs, map, biomes |
| `ships.bin` | the fighter, its cockpit and joystick |
| `planet.bin` | the walkable planet by Gargantua |
| `ringworld_atlas.png` | the texture atlas of the rings' models |

To bake them from the Synty packs instead, see the comment at the top of `fetch-data.mjs`.

## Running

```
build/sgpu-player.exe examples/ringgate            # project.json + scene.json + Code/
node examples/ringgate/tools/package.mjs [out]              # a standalone folder (exe, dll, SPIR-V cache, data)
```

In the editor, open `ringgate.sbproj` (scene `Assets/scenes/ringgate.scene`) and press Play.

**Multiplayer** (up to 8): `sgpu-player.exe examples/ringgate --host` on one machine, `--join <address>` on the
others (UDP port 27020, `project.json`'s `sgpu.net`); the packaged folder has `host.bat` and `join.bat`. Each player
has a Starfighter GameObject of their own (`Slot` 0-7; slot 0 is the host, or the only player, so one player plays as
before), and the players start side by side by Ring A's gate, ships parked next to each other, each pilot beside their
ship. Each machine simulates its own player from its own input (`[State, Predicted]`, kept over the snapshots); a
client sends the host what its player did every tick (`[Rpc(Host)] Sync*`, stamped with the shared clock), and the host
shows it to everyone (`"replicate": ["components"]`, 20 Hz). Every machine carries the other players on from the
clock their state is at to its own (through a wormhole's throat too), easing small corrections, so they move evenly
however updates arrive. Everything is per player: flying, the throat, landing, walking and the jetpack, fast travel, boarding,
the HUD and the camera (only this machine's player's). U is a per-player view: each machine shows its own player's
rings and planet laid out or not, and the other players where its own view puts them. Other players show as their
ships and, on foot, as a traced pilot in a flight suit (helmet, gold visor, jetpack, its legs and arms swinging as it
walks, the jetpack burning as it flies on it), with their slot over them (P1-P8) and how far they are. A slot nobody
plays is parked out of sight. The rings and the planet turn by a shared clock (the host's), so they stand the same on
every machine. The Fly Camera is the host's only.

| On foot | | Flying | |
|---|---|---|---|
| Mouse | look | Mouse | pitch (inverted) and roll |
| W A S D | walk | A / D, Q / E | yaw, roll |
| Shift | run | W / S | thrust forward / reverse |
| Space | jump; hold for the jetpack | Space / Ctrl | lift up / down |
| F by the ship | get in | Shift | afterburner |
| Right click | fast travel to what is in the crosshair | | |
| U | lay the ring (or the planet) out flat / roll it back up | U (within 3 km of a ring or the planet) | the same |
| | | C | cockpit or chase view |
| | | F low over a ring's land | set down and get out |
| | | Left mouse | fire the laser cannons (held), or launch a missile |
| | | 1 / 2 | guns / missiles |
| | | Right mouse (hold, missiles) | lock on to another player's ship |
| | | X | flares |
| | | 3 | the planet buster |
| K | break the nearest planet (testing) | K | the same |

Backspace starts again. U lays the ring you are on (or flying in) out flat under you: the land under you stays where it
is and the curve straightens out round you, so you walk or fly the ring's flat strip as it is in the data; U again
rolls it back up. On the planet U flattens it round the point under you (an azimuthal equidistant map: the ground
under you stays in place, distances and directions from you are kept, and the curve straightens out to the horizon in
every direction; it ends at the antipode). Either way it straightens out (and curls back up) over half a second: the
ring bends round a wider and wider circle through the land under you, the planet round a bigger and bigger sphere
touching it there, its air fading, until it lies flat (`rgViewBend`, Ringworld's `bentPixel`, TerrainPlanet's
`flatPixel`). An FPS counter shows top right (`FpsCounter`). Tab frees the camera where the ship's view is (the
host's only), and gives the view back to the ship; while it is free, keys 1-9 jump it to the View Points (in the ship
1 and 2 pick the weapons).

## The fight

Wormhole Between Stars' dogfight, between the players (no AI pilots), in GPU# (`Code/Weapons*.gs`, one `Weapons` on
each Starfighter's GameObject). In flight left mouse fires the laser cannons (the fighter's two lower gun spars) in turn every 0.16 s: bolts
fly at 780 units/s on top of the ship's velocity for 1.2 s (a glowing streak along the nose, a muzzle flash), 20 off
the hull each (five bring a ship down). 2 picks the missiles (six, 1 the guns): hold right mouse and the seeker's ring
takes the ship nearest its middle, slews after it, shrinks and locks after 2.2 s; a click launches one, which drops
clear, lights its motor (flame, a smoke trail of its real path that spreads and fades) and turns after its target
as hard as the lock was good, up to 300 units/s, with a 3.5-unit proximity fuse: 50 off the hull, less further out
in the blast. X drops a burst of five flares (six bursts): every missile already coming for you takes them for you
and bursts among them harmlessly; too early, before it is launched, and they do nothing; the seeker that locked you
keeps its lock. Shot down, the ship blows up (flash, fireball, shock shell, burning debris; the wreck coasts unseen,
no controls) and five seconds later you are back at the gate on foot beside your parked ship (`Starfighter.Respawn`,
the same start as Backspace). Landing repairs and rearms.

The HUD (`WeaponsHud.gs`, a screen-space draw of this machine's player): the weapon picked with missiles and flares
left and the hull (bottom left), every player's kills and deaths (top right), the seeker's ring and the lock diamond,
for the guns a lead pipper and a bracket on the ship nearest the nose, hit markers round the ship you hit (white for
the guns, orange HIT for a missile, red KILL), and the warnings: LOCK (amber, flashing quicker as someone's lock on you
builds, a diamond closing in round them), LOCKED, MISSILE with a red triangle on each missile coming for you (an arrow
round the middle when it's off the view), a red flash round the edges when you are hit, SHOT DOWN BY P2 / BACK IN 4.
The sound (`WeaponsAudio.gs`, procedural `OnAudio`, positioned from this machine's camera): your cannons' zaps, the
others' where they fired, the missiles' motors following them, explosions, flare pops, a tick for your hits, a thump
when you are hit, your seeker beeping quicker and higher as the lock builds (a trill once locked) and the warning tone
(locking on you; a missile coming, faster the closer).

Bolts and missiles fly through the wormhole like the ships: inside a mouth's sphere they are kept in the wormhole's
own coordinates (rg_throat.glsl's stepping, called from GPU# through `[GlslBuiltins]`), and the mouth meets them along
its bent rays (`rg_weapons_throat.glsl` pushes them to `rg_throat_objects.glsl`'s list; out in space `Weapons` traces
them itself, the missile its ships.bin mesh, continuation rays included, so what flies in the other system shows
through the mouth).

**Multiplayer**, as the ships: each player's machine is authoritative for its own shots. It fires and simulates them
and tells the others (`[Rpc(Others)]`: a bolt fired, a flare burst, a missile's state 20 times a second, a missile
going off, a ship blowing up), each stamped with the shared clock, so every machine flies them on from when they
happened. The shooter's machine decides what its shots hit, against the ships as it shows them, and sends each hit to
the victim's machine (`[Rpc(Owner)] TakeHit`), which applies it once to its own hull (ignoring hits while down, and
missiles its flares had fooled, judged on its own clock) and on a kill credits the shooter (`[Rpc(Owner)]
CreditKill`); hull, kills, deaths and the seeker go to the host (`[Rpc(Host)] SyncState`) and from there to everyone.

Testing: `RG_START='View 4: The wormhole' RG_TEST_DUEL=30 node tools/make-scene.mjs` starts everyone flying by the
wormhole with slot 1 30 units ahead, nose to nose with slot 0 (then run make-scene again without them).

## The planet in pieces

The walkable planet by Gargantua can be blown apart: 3 picks the planet buster (one each life, a missile that flies
straight on; it goes off on any planet's ground, and the buster breaks the planet it hits), and K breaks the nearest
planet within 8 km (testing). Either asks the host (`[Rpc(Host)] TerrainPlanet.Shatter`), whose `Broken` time and
`Blast` point every machine gets.

The fracture is baked by `make-scene.mjs` (`tools/planet-chunks.mjs`, the same every time): a Voronoi fracture of the
planet's ball into 34 convex chunks (30 wedges with land on top, 4 in the core, all cut faces), each a GameObject with
a `PlanetChunk` (its cut planes in the planet's data frame, at most 24; its centroid and radius) and a convex-hull
rigid body (32 points of its boundary, `"shape": "hull"` in scene.json; GPU physics, replicated from the host with the
rest of the physics: project.json `"replicate": ["components", "physics"]`). Until the planet breaks the chunks lie
still and unseen (each pixel only reads one field of each). When it breaks, each is put where the turning planet has it
and set flying (dynamic, no gravity): out from the blast, faster the nearer, turning slowly. No new terrain data: each
chunk is drawn by tracing the planet's own data (`planet_look.glsl`, shared with TerrainPlanet) in its own frame,
clipped to its cell (`planet_chunks.glsl`): its ground, things and sea where the cell has them (no air, it is gone), and
where a ray enters the cell inside the rock, a cut face: rock in strata, darker deeper, the core molten, the fresh cuts
glowing in veins that cool over a minute (water standing where the cut went through the sea). The Terrain Planet
then draws only the flash, a shell of dust spreading and thinning, and 48 hot rocks flung out and cooling (GPU
particles in the shader, `shatterFx`).

Pilots and ships stay on the piece they were on (Starfighter's `chunkUnder`, `PL_CHUNK` planet indices): they walk,
fly the jetpack, land and board in the chunk's frame, which is the planet's old frame carried by the chunk, so the
old down (towards the planet's centre in chunk coordinates) is kept and the walking code is the planet's. The ground is
only where the chunk is (`plOnCut`, `plFloor`): off its edge there is no floor, and no gravity either. Ships land on
any chunk under them (F, as on the planet), and slide along a chunk's land as along the planet's.

## The scene

`tools/make-scene.mjs` writes `scene.json` (runtime, internal space) and `Assets/scenes/ringgate.scene` (s&box) from
Ringgate's own numbers. Ringgate's unit is 10 m (393.7 in); its x right, y up, z forward is s&box (z, -x, y), so right,
up and forward stay so and the baked data looks as it did. System A (Sol) is centred on the origin, system B
(Gargantua) 12,000 units (120 km) off in Ringgate's direction to it: Ringgate has it 107,600 units away, which would
leave floats with inches of jitter. The systems are joined only through the wormhole.

## Components (`Code/`)

| Component | Order | Properties | What |
|---|---|---|---|
| `Ringworld` | 0 | `World` (DataTexture), `Atlas`, `DayLength`, `Star` (Entity), `SunDirection`, `SunColor`, `SunIntensity` | A ring world from its data: near the camera its land traced through its models along the ray bent round the ring, further off its map, walls, hull and air (`ringworld_trace.glsl`). |
| `Planet` | 0 | `Kind` (0-8), `PlanetRadius`, `Star`, `SunColor`, `SunIntensity`, `SpinRate` | Ringgate's nine planets: Mercury, Earth, Moon, Mars, Jupiter, Saturn (rings, ring shadow), Miller's, Mann's, Edmunds'. |
| `Star` | 10 | `StarRadius`, `Tint`, `Intensity`, `GlareStrength` | A sun (granulation, spots) and the glare round it. |
| `BlackHole` | 0 | `HoleScale`, `Horizon`, `DiskIn`, `DiskOut`, `LensRadius`, `DiskBrightness`, `SkyLook` | Gargantua: rays within the lens radius are bent round it, pick up the Doppler-beamed disk and go on. |
| `WormholeMouth` | 0 | `Exit` (Entity), `ExitLook` | One mouth of Interstellar's wormhole (Dneg metric): rays through its throat come out of its Exit. |
| `TerrainPlanet` | 0 | `World`, `Atlas`, `DayLength`, `Star`, `SunColor`, `SunIntensity` | The walkable planet by Gargantua (`planet.bin`): its ground marched near the camera, its things traced, its map, sea and air far off; spin axis local Z. The Starfighter lands on it (F low over its ground) and you walk round it. It can be blown to pieces (`Shatter`, see The planet in pieces). |
| `FpsCounter` | 100 | `TextColor`, `Brightness` | The frame rate, top right of the game view. |
| `SpaceSky` | -10 | `Look` (0 Sol's, 1 Gargantua's), `Brightness`, `Radius` | The galaxy at the far plane; with a Radius only for views from near it (one per system). |
| `Starfighter` | 5 | `Meshes`, `StartRing`, `StartAlong`, `StartFlyingAt`, `Sensitivity`, `Slot` | One player's ship and pilot: flight, the throat, landing, walking (see controls), their view (U); simulated each tick from that player's input. The local player's drives the camera. One per player slot. |
| `FlyCamera` | 0 | `MinSpeed`, `SpeedPerDistance`, `FastMultiplier`, `Sensitivity`, `FieldOfView`, `StartView` | A free camera for big spaces. |
| `ViewPoint` | 0 | `Key` | A place the Fly Camera jumps to. |
| `PlanetChunk` | 0 | `Planet`, `PlaneCount`, `Planes`, `Planes2`, `Centroid` (baked) | One piece of the walkable planet's fracture: lies still until the planet breaks, then flies apart (its hull body) and draws itself (see The planet in pieces). |
| `Weapons` (GPU#) | 20 | `Slot` | One player's guns, missiles, flares, hull and score (see The fight): their shots flying and drawn, the HUD, the sound. One per Starfighter (same GameObject, same Slot). |

Shared code: `planet_trace.glsl` (the planet's data), `rg_throat.glsl` (moving through a throat), `rg_common.glsl` (units, Ringgate ↔ s&box mapping, noise), `rg_hud.glsl` (font, HUD), `rg_scene.glsl` (the rings' frames, nearest
surface, light, through the cross-type accessors), `wormhole.glsl` (the metric, geodesics, parallel transport),
`ringworld_trace.glsl`, `space_sky.glsl`, `rg_throat_objects.glsl` (what is inside a throat, met along the mouth's bent
rays), `rg_weapons.glsl` / `rg_weapons_throat.glsl` / `rg_planet_hit.glsl` (the weapons' GLSL: the missile mesh, the light, who
is shot down, their bolts and missiles in a throat, missiles meeting the planet), `planet_look.glsl` (the walkable planet's
look, shared by TerrainPlanet and its chunks), `planet_chunks.glsl` (a chunk drawing itself).

**Unrolled.** The editor Scene view's Unrolled toggle (`sgViewUnrolled`) draws each ring as its flat strip, centred on
the ring's lowest point, along local +X, and the Terrain Planet as its six cube-map faces laid out flat as a cross in
its local XY plane (the band +z, +x, -z, -x along local X, -y above +z, +y below), each face a flat landscape with
its heights standing up along local Z: close up its ground triangles, sea, trees, rocks and buildings are traced as on the
sphere (the ray in pieces mapped back onto it), lit as if the sun stood over each face; from far off, the map. In play the U key does the same under the player: it is the player's view (`View` on
their Starfighter, `rg_view.glsl`), which this machine's rings and planet are drawn by and each player's ship is placed by
(`rg_scene.glsl`'s ring placement follows `gView`), so walking, landing and flying work on the strip.

**Ring placement.** A ring stands up like a wheel round its GameObject's local Y axis, centred on the GameObject. Its
lowest point is at local -Z, where the land faces +Z, runs along +X and spans left/right. Its size is the data's
(16 km round, 320 m wide, 100 m walls) times `Scale.x`. It turns about its axis once every `DayLength` seconds.

**Lenses.** The wormhole and Gargantua use the engine's continuation rays (`sgContinueRay`): a lens draws what it adds
(the disk's light) and hands the pixel on along the bent ray, which every rendering component then traces again.
Objects inside a lens's sphere are drawn straight (they win over the lens). A ring's air in front of a lens dims what
is seen through it (`sgAttenuateBehind`).

## Harness

`harness/` is a plain Shadertoy-style project that calls the same tracer (two rings, the sky, analytic boxes depth
tested against them) with a fly camera; `tools/harness-shots.mjs` renders its preset views and
`tools/package-harness.mjs` packages it standalone.

## Ringgate's extras

All of the original is in: the canopy HUD, the cockpit's radar screen (its middle screen: the stars, the black hole,
the planets, the mouths, the rings, the walkable planet and the other players on Ringgate's logarithmic scale), the
chase view's readouts, the prompts, the attitude thrusters' puffs of cold gas as the ship turns, space dust round the
camera away from the rings, fast travel on the rings and on the planet (right click on foot: a hop to where the
crosshair meets the ground), and the sound. The sound is `sound.glsl`, a 48x1 Buffer A pass that writes the audio's
slot rows (`project.json`'s `"events"`, as Ringgate's) from the Starfighters: per player a loop for the ship's engines
(following the spool, the afterburner and the lift jets, as the original) and one for the jetpack while it burns; this
machine's own heard flat, the other players' where they are (`Assets/sounds`, from the shaders repo's spacedogs set).
