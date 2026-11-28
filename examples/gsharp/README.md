# GPU# example

A small playable scene written entirely in GPU# (`Code/*.gs`, C# that compiles to GPU components; see
[`docs/gsharp.md`](../../docs/gsharp.md)). There is no GLSL in `Code/` and no C# game code.

```
build/sgpu-player.exe examples/gsharp --tools .toolchain
```

| Input | |
|---|---|
| Mouse | look |
| W A S D | move (relative to the view) |
| Shift | run |
| Space | jump |

| Component | Shows |
|---|---|
| `Runner` | a player: kinematic capsule, ground raycast, camera, `[Message]` Damage / Heal / Boost, `[Predicted]` state, a ray traced body (`[Draw]` with `in Ray`) |
| `Pickup` | an abstract base class: fields, an abstract property, a `[Message]` Collect, a traced orb |
| `HealthPack`, `Booster` | concrete pickups: overrides, `base.OnFixedUpdate()`, messages back to the runner |
| `Collector` | `foreach` over `Scene.All<Runner>()` × `Scene.All<Pickup>()` (one loop per concrete pickup type), reads others' computed properties, sends messages |
| `Hazard` | a pulsing ring that damages runners inside it (messages) and draws itself on the ground |
| `BlackHole`, `WormholeMouth` | the user's design sketches: ray marched lensing with continuation rays (`Render.ContinueRay`), textures, component references (`Exit`) |
| `Sky` | the sky for continuation rays, which see only rendering components |

`gsharp.csproj` and `.vscode/settings.json` are for editors (completion and C# errors against
`build/gsharp/GSharp.Api.dll`); the game itself is compiled by the runtime through gsc. `tools/make-noise.mjs`
writes the black hole's disk noise texture. `node tests/gsharp/run.mjs example` runs it headless and checks
the messages arrive.
