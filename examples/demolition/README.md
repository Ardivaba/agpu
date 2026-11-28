# Demolition

Bring old structures down safely: a brick chimney, a three-span bridge, a tower block and a factory hall, built from
boxes that are rigid bodies in the GPU physics engine. Pick which charges go off and how long apart, detonate, and the
solver does the rest: nothing about a collapse is scripted.

```bash
build/sgpu-player examples/demolition                 # a window
build/sgpu-player examples/demolition --scene tower   # chimney | bridge | tower | factory, and <name>-big
node tests/demolition/run.mjs                                # stands, collapses, the three sides agree, no work without a blast
node tests/demolition/web.mjs                                # the same detonation in headless Chrome: fps per side and detail
node examples/demolition/tools/measure.mjs                   # natively: ms per frame of the blast and of the collapse, per side and detail
node examples/demolition/tools/make-scenes.mjs               # the levels again (generated, then settled in the engine)
node examples/demolition/tools/make-variants.mjs             # variants/BlastSensor.{gpu,cpu,mixed}.gs
```

Keys: `1`-`6` arm or disarm a charge group, `-` / `=` the delay between groups, `J` `K` `L` the blast detail, `Space` detonates, `R` resets, `7` `8`
`9` `0` load the levels, `B` switches between the small and the big build of a level. The mouse looks, `W A S D` fly,
`Q` / `E` down / up, `Shift` faster, the arrow keys circle the structure, `F` returns to the start view.

## What is real

* **The structures** are rigid bodies (`"body"` in the scene files, boxes; a roof truss is one compound body of three
  boxes). Masonry is held by weight and friction only. Concrete and steel members are tied by `Weld` entities:
  breakable ball joints of the physics engine, several side by side for a stiff connection. A weld breaks when its two
  anchor points part faster than its break speed (2.5 to 4 m/s here) or get half a metre apart: the engine's rule, a
  speed, not a force. Steel members are drawn as solid boxes and weigh a tenth of one (I-sections).
* **The levels start at rest.** The solver's contacts are springs, so a tall stack comes to rest lower than it is
  drawn (the 30 m chimney by 0.38 m at the top). `make-scenes.mjs` runs every level in the engine for 15 s and saves
  the loose pieces as they came to rest. The test then requires 20 s without a piece moving 5 cm.
* **A blast** is worked out per piece, per tick, only while charges are sounding. Each of a piece's six faces is cut
  into Detail x Detail patches (`J` `K` `L`: 2, 4 or 8 along an edge; 4 is the default: 96 patches a piece). For every
  patch and every sounding charge, twice (the charge and its mirror image under the ground, which is how a hard ground
  reflects a blast), the pressure pulse on the patch is evaluated: it arrives after distance / 340 m/s, follows the
  Friedlander waveform `P (1 - t/T) exp(-2 t/T)` (a push for T, then a weaker suction until 4 T), acts along the
  face's normal by how squarely the face looks at the charge, and is integrated exactly over the tick. The patches
  add up to a net impulse and a twist about the centre, so a piece hit off-centre tumbles. Scale: W kg at d metres
  gives a patch `Gain * W / (d^3 + 0.125)` kPa s over the push. It is a game model: T is stretched to 0.2 s so that 60
  ticks a second resolve the wave, nothing shields anything, and there is no air simulation. The chimney's default cut
  (5 holes) on 720 bricks is 691 200 pulses a tick at the default detail; nothing is computed before the detonation
  or after the last suction (`Demolition.Work` counts the pulses; the test checks both).
  A piece whose hardest-hit face has taken more blast than its strength is **broken up: its body leaves the solver**
  and it is no longer drawn (its welds are cut). That is how a cut takes a wedge out of a chimney. There are no
  fragment bodies, no dust and no sound.
* **The score** is counted on the GPU from the pieces: the share more than a metre from where they stood, less twice
  the share lying outside the green zone, less 5 for every piece that touched something protected. "Touched" is the
  physics engine's own contact list of the piece's body (`Physics.Contacts`: `BlastBody.Struck`), or the piece's bounds
  overlapping the protected box (`BlastBody.Touched`): the list holds 2048 touching pairs a step, so in a big collapse
  a contact can be missing from it. On the tower block the two agree piece for piece.

## Where the code runs

The rigid-body solver runs on the GPU, always. What can move is the per-piece blast logic:

| | |
|---|---|
| `Code/BlastSensor.gs` | one on every piece: reads the keys, works out what every sounding charge does to its piece this tick (see "A blast" above), writes `Impulse`, `Twist`, `Damage`, `Broken`. It uses only its own fields, the clock and the keys, so it is a `GpuComponent` or, with that one word changed, a `CpuComponent`. |
| `variants/BlastSensor.mixed.gs` | the same maths as a `MixedComponent`: on the CPU side, with a GPU side that reports the rigid body's position and speed into fields the CPU side reads a frame or two late (so the blast is measured from where physics has the piece), and shades the piece by its damage. Made from the source by `tools/make-variants.mjs`. |
| `Code/BlastBody.gs` | always GPU: applies the sensor's impulse and twist to the rigid body, removes a broken piece, keeps the piece's score flags. |
| `Code/Weld.gs` | always GPU: makes its joint, cuts it when a member it ties is broken. |
| `Code/Demolition.gs` | one per level: camera, level keys, score, the text, the physics engine's counters. |
| `Code/Protected.gs`, `ChargeMarker.gs`, `Follow.gs` | what must not be hit (a box and its kind); the charge markers; the drawn members of a compound body. |

A CPU component cannot call physics or read another component today. That is why the plain CPU build measures from
where a piece stood when the level began, and why the Mixed build's GPU side reports the body to its CPU side.

## Limits

`project.json`: 2560 bodies, 2048 joints, 16384 physics commands a tick (every piece in a blast sends one impulse
command a tick for 12 ticks). The biggest level is the big chimney: 1920 pieces. A level has at most 16 charge points
in 6 groups (they travel in every sensor's own properties: 64 numbers).
