# Cube explainer

The explainer scenes of The Cube showcase video, rendered by A&GPU itself, in the Cube's world and all in GPU#. They
aren't motion graphics: the rooms, the glass, the balls (real GPU physics), the camera, the lens and the sound are
GPU components, scripted by one clock so every beat lands on a fixed frame.

```
node examples/cube-explainer/tools/make-scenes.mjs        # writes premise/scene.json, models/, textures/
build/sgpu-player.exe examples/cube-explainer/premise --tools .toolchain
build/sgpu-player.exe examples/cube-explainer/premise --headless --frames 1110 --screenshots out 0 --tools .toolchain
```

## The premise (`premise/`)

Voice-over: *"Most engines run the game on the CPU, and mail every frame to the GPU. The mail is slow."* / *"So we
skipped the mail. The whole game lives on the GPU."*

Two Cube rooms joined by a long glass tube, the bus. The CPU room holds the game state, a heap of balls jammed against
the bus's mouth; they squeeze in one at a time (stretching, then popping through) and lurch along stop-and-go like
batches of mail, bunching up as each stop runs back down the queue. A packet sticks; the queue piles up behind it; the
glass cracks from there. Everything holds its breath, then the glass shatters on "skipped": shards fly (physics boxes),
the CPU room folds flat and burns away, the GPU room springs open into one big room, its ceiling opens four hatches
of light and hundreds of balls pour in, ringing the floor (`Well()`, as in the Cube) where they land. It ends on a
held beauty frame inside the big room.

### Beats

The director's clock (`Premise.Clock`, constants in `Code/Beats.gs`) starts at -2 s: two seconds of physics preroll
in which the jam forms. Record from frame 120; a beat at clock *t* is recorded frame `(2 + t) * 60`.

| Frame | Clock | Beat |
|---|---|---|
| 120 | 0 | the shot starts: the mouth of the bus, the CPU room's heap pressing into it |
| 204-231 | 1.4-1.85 | the bus hiccups (stops, lurches on) |
| 384 | 4.4 | the queue jams; a packet sticks (under "The mail is slow") |
| 462 | 5.7 | the glass starts cracking |
| 558 | 7.3 | the hold: everything freezes, the camera rests |
| **594** | **7.9** | **the break** (anchor "skipped" here) |
| 597 / 600 | 7.95 / 8.0 | the CPU room folds away / the GPU room grows into the big room, the camera swoops in |
| 621 / 627 | 8.35 / 8.45 | the CPU room's balls drop / the ceiling opens and the pour starts (to about frame 900, then a trickle) |
| 900-1104 | 13-16.4 | the beauty hold (the end card goes over it) |

With the Draft6 voice takes, line 1 at frame 138 and line 2 at frame 570 put "skipped" on the break.

### Code

| File | |
|---|---|
| `Code/Beats.gs` | the script: beat times, the rooms' and the bus's geometry, small helpers |
| `Code/Premise.gs` | the director: the bus's physics (`OnPhysicsStep`: glass, stop-and-go, the jam), the camera's one move (Hermite keys), the lights, the lens (`[Draw(After = Stage.Lighting)]`: the bus's glass and its cracks, the rooms' glass fronts, the Cube lattice in the fog, light shafts, depth of field, bloom, film) and the sound (`OnAudio`) |
| `Code/Chamber.gs` | a room: its walls (one grid mesh the vertex shader stretches, folds and sinks), the Cube's panels (seams, relief, stencilled serials), and the physics of the balls inside it (walls, the floor's `Well()`, the CPU room's pull towards the mouth) |
| `Code/Ball.gs` | a ball: squash and stretch through the mouth, an amber parcel in the bus, lit up when the GPU gets it; the pour's balls drop in on cue |
| `Code/Shard.gs` | a piece of the bus's glass: a physics box that bursts off the tube at the break, glints, and melts away |
| `tools/make-scenes.mjs` | writes `scene.json`, `models/chamber.obj` and the textures (`glyphs.png`: the Cube's stencil font with capitals; `grime.png`) |
