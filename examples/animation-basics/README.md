# Animation basics

Animation as code ([docs/animation.md](../../docs/animation.md)): no animation graph, a component function builds the
pose.

- `Code/FoxAnimator.gs`: `Animate` samples the fox's clips, blends walk and run by `Speed`, lays the Survey clip over
  the neck through a bone mask, switches between standing and moving with inertial blending (the state machine is
  one `int` field), turns the head to the ball, plants the front paw on whatever a physics ray finds under it (a
  step in this scene) and gives the tail three spring bones. Change the base class to `CpuComponent` and `Animate`
  runs on the CPU.
- `Code/BoneSparks.gs`: a component on the ball, not on the fox. Every frame it reads the fox's tail tip of that
  same frame (`Bones.World`, `Bones.Velocity`) and leaves a particle trail there; where the ball hits the ground it
  bursts sparks from `OnCollisionStart`.

```
build/sgpu-player examples/animation-basics
build/sgpu-player examples/animation-basics --headless --frames 200 --dt 0.016666 --screenshot fox.png --anim-debug 10:debug.json
node tests/animation/run.mjs example
```

`--anim-debug 10:debug.json` writes what the editor's Animation debugger reads for entity 10 (the fox): the calls of
its last `Animate` as a tree with clips, times and weights, the IK targets, and its bones in the world.

The fox is the Khronos glTF sample model (`models/Fox.LICENSE.md`).
