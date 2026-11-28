# The Cube

A lattice of shifting cube rooms in the spirit of the film *Cube*. Each room has a hatch in the centre of every face.
Some rooms are safe, some sweep a laser grid through themselves, and some turn their gravity sideways or upside down.
Left click punches a bouncy hole in any wall, floor or ceiling. All of it, gameplay, physics, rendering, screen
effects, sound and networking, comes from one GPU# script, [`Code/Cube.gs`](Code/Cube.gs). A small player controller,
[`Code/Prisoner.gs`](Code/Prisoner.gs), sits next to it, and the laser grid dices him ([`Code/Gib.gs`](Code/Gib.gs)).
There is no C# game code, no hand-written GLSL and no CPU work per frame: every room is one GPU thread.

```
build/sgpu-player.exe examples/cube --tools .toolchain
build/sgpu-player.exe examples/cube --tools .toolchain --host 27045        # 1-4 players
build/sgpu-player.exe examples/cube --tools .toolchain --join 127.0.0.1:27045
```

| Input | |
|---|---|
| Mouse | look (the view rolls onto whatever is "down" in your room) |
| W A S D, Shift | move, run |
| Space | jump; facing a wall hatch, climb into it |
| Left mouse | punch a bouncy hole where you aim (`[Rpc]` to everyone) |
| Right mouse | bang on the wall: the room's Danger rises (`[Rpc(Host)]`) |
| E | pull the lever: your room slides into a free neighbouring cell, and you ride along (`[Rpc(Host)]`) |
| F | spectator camera: the view stays where it is (mouse still looks around) and you watch yourself; F again to return |
| V | third person: watch Terry from behind |
| H | hide your own body (with F or V; others still see you) |

## One float, everywhere

`Danger` is a single `[State] float` per room, in GPU memory. It rises while prisoners are inside and falls when the
room is empty. Everything reads that same value, without copies and without the CPU in between:

| Where | What Danger (and the room's other state) does |
|---|---|
| `OnFixedUpdate` (gameplay) | counts the prisoners inside (`Scene.All<Prisoner>()`), raises Danger, fires the laser at 1, turns the gravity rooms (down → weightless → sideways → up), slides rooms, opens and shuts hatches, sends `[Message] Damage` |
| `OnPhysicsStep` (inside the GPU solver) | every ball in the room gets the room's `Gravity` plus a Danger² rattle; the walls themselves are `Push()`, an analytic membrane the balls bounce off (`PhysicsStep.Body( i )`) |
| `[Draw]` vertex | the walls breathe toward nearby prisoners as Danger rises; the hatch doors slide open; the holes sink and ring |
| `[Draw]` pixel | etched seams and veins glow in the room colour and pulse with the heartbeat, turning red with Danger; stencilled serial numbers; hatch lights |
| `[Draw]` ray traced | the laser grid: a plane swept by `Laser`, cut by `Cut()`, the same function that decides who dies |
| `[Draw]` screen | for the room you are in (`[Local] Presence`): chromatic aberration, scanlines, vignette and bloom pumped by Danger and the heartbeat, plus a lens round the newest hole |
| `OnUpdate` | moves and recolours the room's real point light (`Scene.SetLight`), which lights the balls and the players |
| `OnAudio` | the room's hum is pitched by Danger, the laser whines, the heartbeat thumps, a hole boings at a pitch set by its depth |
| networking | `[State]` replicates host to clients, `[Rpc]` carries clicks, levers and bangs; 1-4 players see the same lasers, gravity, shifts and holes |

The bouncy holes come down to one function, `Well( p, later )`, which gives how deep the wall at `p` has sunk. The vertex
shader draws it. `Push()` makes it the collision surface for balls and players, and its change over a substep is
the trampoline that launches them. Its slope pulls balls into the funnel. The screen lens and the boing read it too.
Like a real drumskin, the wall is held by its frame (`Held`): it stays put along the room's edges and round each
hatch, so a funnel never tears away from the corners or the hatch tunnels, and the walls bend without any extra
geometry behind them. Where a deep hole sinks through the gap between two rooms, the neighbour's outer shell gives
way (`Swallowed`, a per-pixel discard), so you always look into the bottom of the funnel. A room also owns that hollow
(`Contains`, `InHollow`): a ball or a prisoner riding a deep funnel down past the edge of its cell is still pushed back
up by its own room instead of dropping out of the lattice.

## Diced

The prisoners are Terry, the s&box citizen (`models/citizen.glb`, animated on the GPU: idle, eight-way walk and run, jump,
fall). Walk into a laser room and wait: when the sheet passes through you, the grid's wires cut you along their own
lattice (`Cube.Dice`, 6 in). The camera eases out of your head to face you, standing whole against the sheet for a
moment (`Prisoner.Hold`, 0.55 s) with the grid glowing across your body where the wires went through. Then the pieces
slide apart along the cuts, gravity takes them, and you fall apart into GPU physics cubes.

* **The cut** (host, `Prisoner.Dice`): the pose freezes, Terry's bones become 21 capsules (`Code/Terry.gs`, fitted to
  the mesh): a signed distance field of his body. Every lattice cell with flesh in it is a piece; cells in the grid's
  gap, where no wire passed, stay together as one chunk (`Cut()` decides, the same function that draws the lasers and
  picks who dies).
* **The pieces** (`Code/Gib.gs`): each prisoner has a pool of hidden Gib GameObjects with the citizen mesh. Piece k
  copies the dead body's pose (`CopyPose`), samples the SDF in its cell for the flesh's bounds and spawns a dynamic box
  of that size from the GPU (`Physics.SpawnBox`), with the body's velocity, the cut opening up and a little spin. Its
  mesh draw is the frozen body moved by the box and clipped to the cell: the vertex method collapses triangles far from
  it, the pixel method discards the rest, and it is `TwoSided`: a back face seen through the cut is capped where the
  view ray enters the cell, with what is inside the nearest bone's capsule there (marrow, bone, meat, fat; skull and
  brain), seared hot by the laser. Seventy-odd pieces cost about 1 ms at 1080p, drawing and skin contacts together.
* **The room**: the pieces land on the same skin the walls are drawn with. `Corners()` takes the skin under a box as a
  plane (three samples of `Skin()`, now and a substep ago: height, slope and speed) and gives each corner in it the
  contact the balls get, at that corner: a rising hole bulge throws the pieces and tips them over, a sinking one
  swallows them, the walls' throb (`Throb()`, drawn by `Walls` and felt in `Push`) nudges them. The room's clock drops
  to a fifth for about 2 s (`TimeScale`: `OnPhysicsStep` scales the velocities and forces of everything in the room, and
  the skin, the laser and its whine run on the same slowed `Clock`), and its light turns into a cold work light so you
  can see what is left.
* **You**: the screen sears, drains and says DICED (SLICED when the cells are slices); the pieces burn away and you
  respawn at home after 6.5 s.
* **Networking**: the host decides the death and the cut; the pieces are ordinary physics bodies, so every machine sees
  the same cubes in the same places.

## Live edits

Edit `Code/Cube.gs` while the game runs and save: GPU# recompiles in the background, and the rooms keep their state
(Danger, holes, positions) across the reload.

| Change | Before | After | You see |
|---|---|---|---|
| Gravity | `static readonly Vector3 Down = new Vector3( 0, 0, -1 );` | `... new Vector3( 0, 0, 1 );` | every ball and every player falls to the ceiling, and the view rolls over |
| Holes ring forever | `sunk += (drum + ripple) * MathF.Exp( -1.2f * a );` | `... MathF.Exp( -0.05f * a );` | every hole made so far erupts again and keeps flinging balls |
| Holes punch | `float drum = 70 * MathF.Sin( 8 * a ) ...` | `float drum = -70 * ...` | new holes bulge out first and launch whatever sits on them |
| Palette | `Color Glow() => Color.Lerp( Tint, Color.Red, Danger * Danger ) * Pulse;` | `Color Glow() => Color.Lerp( Color.Cyan, Color.Magenta, Danger ) * Pulse;` | every room, its seams, its stencils and its light change colour |
| Slices | `public static readonly Vector3 Dice = new Vector3( 6, 6, 6 );` | `... new Vector3( 80, 80, 6 );` | the grid turns into horizontal lasers, and the next prisoner it catches is SLICED like a deli roll instead of diced |
| Laser pattern | `float box = MathF.Max( MathF.Abs( d.x ), MathF.Abs( d.y ) );` | `float box = MathF.Sin( d.x * 2 ) * MathF.Sin( d.y * 2 ) + 1;` | the sweeping grid becomes a checkerboard, and the kill zone changes with it |
| Horror | `var split = c * (0.002f + 0.02f * dread * (1 + beat));` | `var split = c * (0.06f + ...` | heavy chromatic split over the whole screen |
| Hum | `float hum = Audio.Oscillator( 0, 46 + 60 * Danger );` | `... 220 + 600 * Danger );` | (audio) the room's drone jumps up by octaves |

## Files

| File | |
|---|---|
| `Code/Cube.gs` | the room: everything above |
| `Code/Prisoner.gs` | first-person player (Terry): gravity in any direction, collision through `Cube.Push`, climbing into hatches, animation, respawning, `[Predicted]` movement, `[Message] Damage` and `Sliced` (the cut), the death camera and screen, an F spectator camera and a V third-person camera (`[Local]`) |
| `Code/Gib.gs` | one piece of a diced prisoner: a GPU-spawned box, the frozen body clipped to its cell, the capped cut |
| `Code/Terry.gs` | Terry's bones as capsules (an SDF), his clothes and his insides |
| `models/citizen.glb` | the s&box citizen (`models/citizen/citizen.vmdl`) with its locomotion clips, as the editor exports it |
| `tools/make-scene.mjs` | writes `scene.json` (the runtime scene), `Assets/scenes/cube.scene` (the editor scene), `models/room.obj` (one room: an 8 in wall grid so the walls can follow `Well()`, tunnels, shell, hatch doors) and `textures/` |
| `project.json`, `cube.sbproj` | 60 Hz, 4 players, replicates components and physics (port 27045); no world gravity, the rooms supply it |
| `gsharp.csproj`, `.vscode/` | IDE completion and GPU# diagnostics (the game itself is compiled by gsc at runtime) |

The rooms collide with nothing in the physics engine (`"mask": 0`). Their walls exist only as `Cube.Push`, so a wall
can be a trampoline. The balls are spheres, which keeps the membrane contact simple; the pieces of the dead are boxes,
whose eight corners each meet the membrane (`Corners`).
