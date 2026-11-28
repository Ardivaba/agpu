# Citizen

Third-person citizens, entirely on the GPU: walk, run, crouch, jump and ragdoll, animated with the citizen model's
own clips. One GPU component, `Code/CitizenController.glsl`, does all of it; there is no C# game code.

Open `citizen.sbproj` in the A&GPU editor and press Play.

| Input | |
|---|---|
| Mouse | look |
| W A S D | walk (8-way clips: strafing and backpedalling have their own animations) |
| Shift | run |
| Ctrl | crouch |
| Space | jump |
| V | first / third person |
| R | ragdoll; the citizen gets up where the body came to rest. A hard landing ragdolls too |

## How it works

Each citizen is an ordinary s&box GameObject: a `SkinnedModelRenderer` with `models/citizen/citizen.vmdl`, a
`CapsuleCollider`, a `Rigidbody` with motion disabled (a kinematic body the component moves) and the
`CitizenController` GPU component. Every tick, on the GPU, the component:

- moves the capsule with `sgSetKinematicTargetSbox`, finding the floor with a raycast straight down and walls with two
  sphere casts along the move (knees and head height), so it slides along walls and climbs anything lower than
  `StepHeight`. Query results arrive the next tick, which is why the casts look a little ahead;
- picks a clip from the citizen's locomotion set (`idle`, `walk_*`, `run_*`, `crouch_walk_*`, `jump_*`, `fall`) and
  crossfades to it with `sgAnimPlay`. The clip ids are compile-time constants (`SG_CLIP_citizen_<clip>`) generated from
  the scene's meshes; `Code/citizen_clips.glsl` gives them short names;
- on R or a hard landing calls `sgRagdollStartSbox`, which builds the ragdoll from the model's physics bodies and
  joints. While ragdolled, the capsule ignores its own ragdoll and the GameObject follows the pelvis; `sgRagdollStop`
  blends back to animation.

`OnUpdate` turns the view with the mouse and places the camera every rendered frame.

## Multiplayer

The scene has four citizens for player slots 0 to 3 (`[Property, Owner] int Slot`). The host simulates everyone from
their networked input and replicates components and physics; a client predicts its own citizen's movement and view
(`[State, Predicted]`) and animates the others from their replicated velocity. Empty slots are parked under the floor.
Ragdolls are simulated by the host and reach clients through physics replication.

## Running without the editor

The citizen mesh and its animations are converted from the s&box model when you press Play, into `.sgpu/play/`
(not checked in). After one Play, `project.json` runs in the standalone player too:

```
build/sgpu-player.exe examples/citizen
```

`tools/make-scene.mjs` regenerates `Assets/scenes/citizen.scene`.
