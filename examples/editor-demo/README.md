# A&GPU editor demo

Open `demo.sbproj` in the A&GPU editor. The startup scene `Assets/scenes/demo.scene` is an ordinary s&box scene
(Main Camera, Sun, a ground plane, boxes, a sphere) whose behaviour comes from GPU components in `Code/`:

| Component | On | What |
|---|---|---|
| `Code/CubeController.glsl` | Player | WASD / arrows to move, Space to jump. `[Property]` Speed, JumpSpeed, Gravity (in/s, in/s²), `[State]` Velocity, Grounded |
| `Code/Spinner.glsl` | Spinner A/B/C | spins around an axis (deg/s) |
| `Code/Bobber.glsl` | Bobber | bobs around its start position |
| `Code/FollowCamera.glsl` | Main Camera | follows the Player (`Entity` reference) and drives the game camera while playing |

Everything is in s&box units and axes (inches, X forward, Y left, Z up). Press Play: the scene is exported and runs on
sgpu with keyboard input; in edit mode components don't run (like s&box components).

`scene.json` is the same scene in the runtime format (what the exporter writes on Play), so the demo also runs without
the editor:

    sgpu-player examples/editor-demo --tools .toolchain

Both files are generated from one description: `node examples/editor-demo/tools/make-scene.mjs`.
