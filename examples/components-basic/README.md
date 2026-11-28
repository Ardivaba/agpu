# components-basic

A project with no `project.json` and no hand-written passes: just `scene.json` and GPU components in `Code/`.

* `Code/Motion/Rotator.glsl`: `[Property]` speed/axis, `[State]` total, OnStart + OnFixedUpdate.
* `Code/Motion/Bobber.glsl`: bobs around its start position (`//@ order -10` runs it first).
* `Code/Follower.glsl`: an `Entity` reference, `sgEntityPosition`, and cross-component accessors (`Bobber_Has/Find/Get_Amplitude`).
* `Code/Pulse.glsl`: OnUpdate (per rendered frame) scaling.
* `Code/Beacon.glsl`: `#include`s shared code; OnDestroy emits a user event when the entity is removed.

Values are in s&box space (inches, Z up); `scene.json` itself is in the runtime's space (meters, Y up), as written by the editor exporter.
