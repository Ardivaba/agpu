# GPU port of Delirium Physics (branch `delirium`, GPL-3.0)

The ragdolls on this branch are a port of Delirium Physics (a Rust reconstruction of GTA IV's Euphoria,
GPL-3.0-only) to the GPU in G#. The port follows the reference's modules; this file is the contract between the
layers while they are ported in parallel.

## Licence

Code under `examples/island-gs/Code/Ragdoll*.gs` and the files this document names are derived from Delirium
Physics and are GPL-3.0-only (the developer's decision, 2026-11-07). They cannot be merged into MIT A&GPU without
relicensing or a rewrite.

## The numbers

Delirium reads ~1095 constants through `kv!(N)` at runtime from the player's GTAIV.exe. None ship. We reconstruct
them into `ragdoll/kv.json` (slot -> value, provenance, confidence) from: GTA V's public Euphoria message definitions
(message parameter defaults), the body layout (structural integers), Delirium's own kind-0 slots in `kv.map`, and
inference from use. Ported code names each constant `Kv.S<N>` (or a named const with the slot in a comment) so a
value can be traced back to the reference.

## Layers and owners

| Layer | Reference | G# | Owner |
|---|---|---|---|
| Physics core: articulated solver, joints, limits, soft limits, muscles, contacts, integration | `artic.rs`, `ragdoll.rs` (step/begin/middle/end, muscles, soft_limits, limits, limit_rows, contacts), `rigid.rs`, `sphere.rs` | `Ragdoll.gs` | physics teammate |
| Joint model of the citizen: joint frames, per-axis limits, mirroring, default strengths | the game's character asset (`nm_asset`), `nmrs.rs` JointDef | `tools/ragdoll-build.mjs` -> `ragdoll/citizen-joints.bin` | coordinator |
| Character and effectors: desired angles, set_stiffness, targets(), rigid() drive, oppose_gravity | `nmrs.rs`, `nmdbm.rs` oppose_gravity | `RagdollBrain.gs` | coordinator |
| Dynamic balancer and bodyBalance | `nmdbm.rs`, `nmbb.rs` | `RagdollBrain.gs` | coordinator |
| Behaviours, tasks, learned controllers, animation poses | `nm*.rs`, `extras*.rs`, `*task.rs`, `learned.rs` | `RagdollBrain.gs`, `RagdollSkin.gs` | after the core |

## Data contract

Parts and joints are Delirium's: 21 parts, 20 joints; joint j joins `Parent(j)` to part `j + 1` (0 L hip, 1 L knee,
2 L ankle, 3 R hip, 4 R knee, 5 R ankle, 6..9 spine, 10 neck, 11 head, 12..15 L clavicle/shoulder/elbow/wrist,
16..19 right). World: the body chart, metres, **Y up** (Delirium is Z up: port with an explicit `up` vector).

### `ragdoll/citizen-joints.bin` (data texture: int32 width, int32 height, RGBA32F texels; one row)

Header texel 0: (7332, 2, 20, 8) (version 2). Then 8 texels per joint j (texel 1 + j * 8 + k), then the part section:
2 texels per part k at texel 161 + k * 2: the bind (zero pose) world rotation (xyzw), then the bind centre (xyz) and
mass (w). Ball-joint rage frames are centred on the limits' mid (`nmrs::rage_frames`: the parent frame turned by
`rotation([0, mid lean1, mid lean2])`, the child by `rotation([-mid twist, 0, 0])`), so the bind pose reads effector
angle 0; a hinge's parent frame has X along the upper bone, so 0 is the straight limb.

| k | contents |
|---|---|
| 0 | rage_parent: the joint frame in the parent part's local frame (quaternion xyzw) |
| 1 | rage_child: the joint frame in the child part's local frame (quaternion xyzw) |
| 2 | limits lean1 (lo, hi), lean2 (lo, hi), radians |
| 3 | twist (lo, hi), flags (bit0 hinge (one degree of freedom), bit1..3 flip lean1/lean2/twist), max torque lean |
| 4 | max torque twist, default strength, default damping, default muscle stiffness |
| 5 | pivot in the parent's frame (xyz), 0 |
| 6 | pivot in the child's frame (xyz), 0 |
| 7 | reserved |

Joint angles follow Delirium's `nmrs::angles` / `rotation`: the joint frame's Z is the twist axis (along the child
bone at rest), lean1 is a rotation about the frame's Y, lean2 about -X. A hinge's angle is lean1. Left and right
frames are mirrors, so code multiplies lean2 and twist by `side` (+1 left, -1 right) exactly as the reference does.

### Drive: `RagdollBrain` buffers the solver reads every substep (Delirium's `Drive` / `Rigid`)

| buffer | size | contents |
|---|---|---|
| `DriveTarget` | 512 x 20 | xyz target angles (lean1, lean2, twist) relative to the limits' mid (`targets()`), w blend |
| `DriveGain` | 512 x 20 | x strength, y damping (acceleration units: `rigid()`), z max lean torque, w max twist torque |
| `DriveSoft` | 512 x 20 x 3 | per axis: x stiffness, y damping, z angle (relative to the mid, flipped), w code: 0 off, else dir (+-1) x (1, or 2 when velocity scaled) |
| `PartTorque` | 512 x 21 | xyz external torque on the part (oppose_gravity and behaviours), w 0 |
| `PartForce` | 512 x 21 | xyz external force on the part, w 0 |
| `DriveMisc` | 512 | x lift, yzw accel |
| `DriveOn` | 512 | 1 when the agent drives (the rigid path), 0 limp |

The solver keeps its own state and exposes, unchanged: `Count`, `Alive`, `PartPosition`, `PartRotation`,
`PartVelocity`, `PartAngular`, `Spawn`, `Pick`, `AddImpulse`, `Attach`, `AttachTo`, `Detach`, `Blast`, plus per part
contact flags (`Touch`, Delirium's `touch` bits) that the balancer reads.

### Extra drive buffer

`PartImpulse` (512 x 21): xyz impulse at the part's centre, applied once on the next step (Delirium's
`Ragdoll::impulse`, e.g. `nmdbm::stabilise`). The brain zeroes PartTorque / PartForce / PartImpulse at the start of
every think and accumulates into them.

## The brain's API for behaviour ports (`partial class RagdollBrain`, one thread per ragdoll `r`)

Each behaviour module is its own file `Code/RagdollB<Name>.gs` (`partial class RagdollBrain`, GPL header), with its
state in its own `[Buffer]`s packed per ragdoll, a `<Name>Activate/Deactivate/Tick( int r, ... )` matching the
reference's functions, and its call placed in `Behave()` (RagdollBrain.gs) in the reference's order.

| Reference | Port |
|---|---|
| `ch.eff[j].desired` | `Desired(r, j)` / `SetDesired(r, j, v)` / `DesiredK` / `SetDesiredK(r, j, k, x)` |
| `strength`, `damping`, `muscle_stiffness`, `oppose_gravity`, `injury` | `Strength/SetStrength`, `Damping/SetDamping`, `MuscleStiffness/SetMuscleStiffness`, `OpposeGravity/SetOpposeGravity`, `Injury/SetInjury` |
| `Effector::set_stiffness`, `set_relaxation`, `reset`, `blend_to_zero`, soft limits | `EffSetStiffness(r, j, s, d, ms or -1)`, `EffSetRelaxation`, `EffReset`, `EffBlendToZero`, `EffSetSoftLimit`, `EffSoftOff` |
| `Character::set_stiffness(s, d, "mask")`, `mask()`, `set_relative`, `limits` | `SetStiffnessMask(r, s, d, MaskXx, ms)`, `MaskJoints(MaskXx)` (bits), `SetRelative`, `EffLimits(j, k)` |
| `ch.actual(j)` | `Actual(r, j)` / `ActualK(r, j, k)` (read once per think) |
| `ch.random()` | `CharRandom(r)` |
| `ch.up`, `ch.busy`, `ch.stabilise`, `ch.support` | `CharUp(r)`, `CharBusy(r, side)` (CharFlags.xy), `SetCharStabilise`, `CharSupport/SetCharSupport` |
| `b.part(k)`, `b.pmat(k)` | `PartOf(r, k)` (link frames, see `LinkA/LinkB`) |
| `b.eff3(j)`, `b.eff1(j)`, `b.joint_pos(j)`, `b.snap(up)`, `b.limb` | `Eff3Of`, `Eff1Of`, `JointPos`, `SnapOf(r, up)`, `LimbOf` |
| `b.doll.touch[k]`, `motion(k)`, `com()`, `kinetic()`, `mass()` | `Touch(r, k)`, `PVel/PAng`, `ComOf`, `KineticOf`, `BodyMass()`, `PartMass(k)` |
| `limb_ik` / `leg_ik`, `nrmrs::angles` / `rotation`, `arc`, `rotvec_quat` | `LegIk`, `MrpAngles` / `MrpRotation`, `Arc`, `RotvecQuat` (+ `QMul/QConj/QRot/QAxis/VNorm/Shz/Sat/ClampLength`) |
| `out.torque(k, v)`, `out.force(k, v)`, `out.impulse` | `AddPartTorque`, `AddPartForce`, `AddPartImpulse` |
| joint groups `HIP()[i]` ... | `Hip(i)`, `Knee(i)`, `Ankle(i)`, `ShoulderOf(i)`, `ElbowOf(i)`, `WristOf(i)`, `ClavicleOf(i)`, `SpineJ(k)`, `Neck0/Neck1`, `JointParent/JointChild` |
| `kv!(N)` | `KvN` (float), `KiN` (int), `KuN` (uint), generated into RagdollKv.gs from ragdoll/kv.json |
| the room's get-up (`rise_sides`, `musc_rise`), fall.rs `lies_on_ragdoll`, getup.rs `made` / `get_up_rate` | `RagdollXRise.gs`: `GuActive(r)` (a get-up runs: drives that take the legs stand down), `MsgGetUp` (57; p.x 1 starts now), `MsgGetUpStop` (66), `AutoGetUp`; the key poses `GuKeys` in effector angles |
| the walk: `playerctl::control` / `frame` (the stick's push on the pelvis, kv191 x kv118 x mass, and "bodyBalance useBodyTurn useHeadLook headLookPos"), learned.rs `walk_input` (every second step) and `start_walk_balance` (maxSteps kv61) | `RagdollXLocomotion.gs`: `MsgWalk` (58; SendAt: the target, p.x the stick deflection 0..1, 0 stops), `WalkInput` after the queue drain, `WalkArrive`; there is no walk behaviour: the balancer's steps under the push are the walk, bodyBalance's turn faces it |
| learned.rs `walk_config` / `tune_walk` (the walk net's four actions: leg stiffness, step height, step clamp, muscle stiffness, applied every step by `drive_walk`) | `WalkConfig(r, act)` every walk tick with the constant `WalkTune` (1, 1, 1, 1) in place of the net (`walk.net` has no port); measured on the beach at full stick: the balancer's default tuning stands against a half stick and falls after 2 steps at more, the tuned one walks at 0.5 m/s for 10 s and stops |
| `nm/locomotion_drive.rs` (`set_locomotion_drive`, `take_locomotion_drive`, `apply_locomotion_drive`, `stabilise_on`) | `LocoDrive`, `ApplyLocomotionDrive`, `LocoRecovering`, `StabiliseOn`; fed by nothing yet (the room feeds it from its learned walk, `engine_drive`) |

World up is `WorldUp()` (chart Y). Delirium's world (Z up, the character facing -Y) maps to the chart as
x = x, y = -z, z = y: a literal `Vec3::Z` is `WorldUp()`, and any other literal world axis needs that mapping.

## Health, damage and death (`RagdollBHealth.gs`)

| Reference | Port |
|---|---|
| `ped::Health` (START kv15 = 200), INJURED_BELOW kv26, the room's FATAL kv79 | `HealthState[r]`: x health, y armour, z state (0 standing, 1 injured, 2 fatal, 3 dead), w last loss; `HpHealth(r)`, `HpDead(r)`, `HpNoGetUp(r)` (health < kv79: the room's and the SDK's get-up gate) |
| `ped::damage` / `scale` / `instant` / `bone_share` | `PedDamage(r, amount, DtXx, part, sure, nonLethal, dir, hasDir)`; the game sends `MsgDamage` (76): p = (amount, DtXx, part, flags 1 player / 2 non-lethal), at = the hit's direction |
| `doll.contact` (`bump::ContactRecord`, ragdoll.rs middle) | `Ragdoll.ContactRec[r]`: strongest, sum, component, recorded; cleared each tick, read the next |
| `bump::damage` (world impacts, the > kv31 m drop) | `HpBumpDamage`, applied as FALL damage in `HpTick` (top of ThinkMessages) |
| `fall.rs` pick / knocks_down / death_clip | `HealthHit[r]`: kind, Outcome flags, group (react / KO / floor), quarter, or the death clip id once dead |
| the room's death (shot_frame) and its dead gate | `HpDie`: taskStop, stopAllBehaviours, bodyRelax kv79; `HpDrops` refuses every other message; `MsgRevive` (77) |
