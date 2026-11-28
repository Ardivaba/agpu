# Active ragdolls: the solver, the brain, the skin

GTA/RDR-tier active ragdolls on the GPU: a character that is not animated but balances, stumbles, steps, braces,
catches its fall, gets hit convincingly, gets up again and walks, because its muscles are controllers. Three GPU#
components in `examples/island-gs/Code/` share one data contract, one thread per ragdoll each, up to 512
ragdolls:

| Component | File | Order | Does |
|---|---|---|---|
| `RagdollBrain` | `RagdollBrain.gs` | -100 | Senses the body, runs the behaviours, writes joint targets and gains, impulses and attach requests. |
| `Ragdoll` (the solver) | `Ragdoll.gs` | 5 | Substepped XPBD over 21 capsules and 20 joints: joint pivots and limits, muscle effectors, contacts, attachments, self collision. |
| `RagdollSkin` | `RagdollSkin.gs` | 72 | Skins the citizen onto the parts, samples clip poses into `AnimTarget` for the brain's animPose. |

The reference architecture is Delirium Physics' documented behaviour catalogue (a Rust port of Euphoria, GPL-3.0; only
its documentation was read, nothing of its source: everything here is original, designed from the behaviour list and
from the biomechanics and control literature: ankle and hip strategies, capture point / extrapolated centre of mass,
stiffness scheduling, protective arm extension, SIMBICON-style gait). Where Delirium reaches for neural nets
(`getup.net`, `walk.net`) we use physical controllers: a progress-timed get-up state machine and a capture-point gait.

## The contract

Fixed, shared by the three components. `MaxRagdolls = 512`. Parts are indexed as Delirium's table:

| Index | Parts |
|---|---|
| 0 | pelvis (the root) |
| 1-3 | left thigh, shin, foot |
| 4-6 | right thigh, shin, foot |
| 7-10 | spine0 .. spine3 (10 is the chest) |
| 11-12 | neck, head |
| 13-16 | left clavicle, upper arm, lower arm, hand |
| 17-20 | right clavicle, upper arm, lower arm, hand |

Joint j joins `Parent(j)` to part j + 1: 0 left hip, 1 left knee, 2 left ankle, 3-5 the right leg, 6-9 the spine chain
(pelvis → spine0 → … → chest), 10 chest → neck, 11 neck → head, 12 chest → left clavicle, 13 left shoulder, 14 left
elbow, 15 left wrist, 16-19 the right arm. Parent table: `{0,1,2, 0,4,5, 0,7,8,9, 10,11, 10,13,14,15, 10,17,18,19}`.

Everything is in the scene body's chart: metres, +Y up (the chart is bent onto the planet by `PlanetSpace`; +Y is the
local up everywhere). Part frames: origin at the capsule centre, +Y along the capsule axis from the parent joint toward
the child joint. Quaternions are xyzw.

Solver buffers (`Scene.First<Ragdoll>()`), each `[Buffer]`:

| Buffer | Size | Meaning |
|---|---|---|
| `PartPosition`, `PartRotation`, `PartVelocity`, `PartAngular` | 512 × 21 `Vector4` | xyz metres; quaternion xyzw; m/s; rad/s. The brain reads these once per tick. |
| `JointTarget` | 512 × 20 `Vector4` | desired child rotation relative to the parent (xyzw); zero = the rest pose. |
| `JointGain` | 512 × 20 `Vector4` | x stiffness N·m/rad, y damping N·m·s/rad, z muscle (passive viscous) stiffness, w 0..1 enabled. |
| `Impulse` | 512 `Vector4` | xyz N·s applied to part w at the next step, then cleared. |
| `Alive` | 512 `int` | the slot is live. `Count` (`[Local] int`) is the slots in use. |

Solver messages the brain and gameplay use: `Spawn( chart, yaw )`, `Kill( r )`, `AddImpulse( r, part, impulse )`,
`Blast( chart, radius, impulse )`, `Drive( r, joint, target, gain )`, `Relax( r )`, `Attach( r, part, chartPoint,
strength )` (a critically damped spring to a point; resend to move it), `AttachTo( r, part, otherRagdoll, otherPart )`,
`Detach( r, part )`; `Pick( eye, dir, maxDistance )` returns (distance, ragdoll, part).

**How the brain's outputs reach the solver.** GPU# lets a component read another's buffers but never write them, so
the brain keeps its own `JointTarget`, `JointGain` and `Impulse` buffers (same sizes, same meaning) and the solver should
read them in its effector (`var brain = Scene.First<RagdollBrain>(); if ( brain.IsValid() ) target = brain.JointTarget[i]`),
falling back to its own buffers when there is no brain. Until that line exists in `Ragdoll.gs`, the brain's
`DriveByMessage` (default on) sends `Ragdoll.Drive` for every joint whose target or gain changed, up to `DriveBudget`
(3600) per tick, so the inbox (4096 per tick) never overflows: a standing crowd changes little, a brawl changes a lot and
the budget degrades gracefully (late joints get their update the next tick). Turn `DriveByMessage` off once the solver
reads the buffers. Impulses go through `Ragdoll.AddImpulse`, attaches through `Attach` / `Detach`; the `Attach`
buffer (4 slots × 2 `Vector4` per ragdoll: A = point xyz + strength, B = part, other ragdoll, other part, sent flag) is the
brain's record of what it holds.

Ground: `WalkableDeck.GroundOn( PlanetSpace.ActiveBody(), xz, feetHeight )`.

## The brain

`RagdollBrain` runs one GPU thread per ragdoll, once per fixed tick before the solver (`Order( -100 )`, the Tick stage;
`Count` copies the solver's). One think, in order:

1. **Read the pose** into `Pos` / `Rot` / `Vel` (21 parts).
2. **Rest capture** on the first live tick (and on `MsgCaptureRest`): the body is expected standing, arms at its sides.
   From that pose: the body scale (thigh-to-shin distance over 0.43 m), the facing (from the hips, the sign from the
   toes or `RestForward`), the standing pelvis height, the hip and shoulder offsets in the body frame, and per part
   `RestLocal[p] = conj( q_p ) * Q_body`: the body frame as that part carries it. Everything downstream is
   convention-free: a behaviour never needs to know which local axis of a thigh points where.
3. **Drain the message queue** (`Send` / `SendAt` write it, 8 per ragdoll per tick, applied in order).
4. **Sense** (`Sense`): centre of mass (anthropometric mass fractions of 75 kg) and its velocity, the extrapolated
   centre of mass `xcom = com + v / ω0` (ω0 = √(g / h)), both feet's contact and ground, the support polygon as an
   oriented box over the contact feet (half-extents along facing and right), the error `xcom − support` and its
   normalised size `N` (1 = the edge of the polygon), tilt, speed, kinetic energy, airborne / grounded.
5. **Automatic transitions**: a standing body that is down (tilt > 63° or pelvis below 45 % of its rest height) gives
   up (`FbBalanceLost`); a body in the air 0.35 s becomes a high fall; a fallen body with no reaction picks one through
   smartFall; a body down and still for 0.6 s is settled (`FbSettled`), relaxes, and with `AutoGetUp` gets up after
   1.6 s; shotRelax ramps the tone back.
6. **Default frames**: every part carries the pelvis's current body frame (= hold the rest pose relative to the pelvis).
7. **Behaviours**, each writing the parts it owns under the part mask (`Begin` resets it; `splitBody` confines a
   behaviour to a half): posture behaviours first (balance, walk, crawl, getUp, catchFall, highFall, rollDownStairs,
   rollUp, foetal, writhe, injuredOnGround, armHang, dangle, carried, dragged, yanked, buoyancy, shootDodge,
   fallOverWall, crushReaction; `Posture()` keeps them exclusive), then the overlays (pedal, windmill, collisions
   reaction, shot, flinch, brace, grab, pointArm, wave, spineTwist, breathe, headLook, activePose, hardConstraint,
   electrocute, stayUpright, the attached object).
8. **Finish**: joint j's target = `conj( parentDesired ) * childDesired` where `partDesired = Want[p] * conj( RestLocal[p] )`;
   gains = base stiffness × global × tone (per mask) × injury × the behaviours' multipliers, damping = 2·√(k·I) × the
   same (critical damping against the limb inertia table), muscle = 0.1 × damping; the impulse; the attaches; `Status`,
   `Flags`, `Com`, `Stance`, `Feedback`.

### The frame language

A behaviour thinks in **body-frame rotations about world axes**: `Bend( r, part, axis, angle )` rotates a part and
everything hanging from it about an axis of its parent's carried frame (x = right, y = up, z = forward; radians), i.e. a
joint rotation at that part's parent joint. Signs, with the right-handed triad R, U, F = R × U:

| Want | Call |
|---|---|
| hip flexion (thigh forward) | `Bend( thigh, (1,0,0), -θ )` |
| knee flexion | `Bend( shin, (1,0,0), +θ )` |
| trunk flexion forward | `Bend( spine k, (1,0,0), +θ )` (split over spine0..3) |
| trunk twist to the left | `Bend( spine k, (0,1,0), -θ )` |
| arm raised forward | `Bend( upper arm, (1,0,0), -θ )` |
| left arm abducted (out to the side) | `Bend( 14, (0,0,1), -θ )`; right arm `+θ` |
| elbow flexion | `Bend( lower arm, (1,0,0), -θ )` |
| chin tuck | `Bend( neck/head, (1,0,0), +θ )` |

`SetSubtree( part, frame )` sets a whole subtree to one world frame, `RotateSubtree` premultiplies one, `Blend` eases a
part toward a frame. Two-link inverse kinematics: `LegIk( side, hip, ankle, bendDir, scale )` and `ArmIk( side,
shoulder, wrist, bendDir, scale, straightness )` (`Chain2`: the middle joint on the bend side, hinge = the common
normal, frames by `QUpRight`). `FootFlat( side, s, toeDown )`. `LookAt( r, s, point, weight )` aims the neck and head.
Gains: `G( r, joint, stiffnessMul, dampingMul )`, `GMask( r, mask, ... )`.

### bodyBalance (the heart)

* **Ankle strategy** (small errors): the desired pelvis position is the current one shifted by `−(xcom − support)`
  (clamped to 0.3 m), at the standing height minus a crouch of `crouchGain × N` (absorbs pushes); both stance legs are
  solved by inverse kinematics from the desired hips to the planted ankles, with flat feet. The joint PDs on the planted
  legs produce the ankle and hip torques that move the body.
* **Hip strategy** (larger errors): the trunk flexes with the *velocity* term, `θ = 1.2 · vF / ω0` (forward sway →
  forward jack-knife, as Horak & Nashner), rolls with `−vR / ω0`; the head counter-rotates to stay level; the arms
  abduct with `N` (`armsOutOnPush`).
* **Stepping** when `N > 1` (the extrapolated com leaves the feet): the foot is the one on the side of a lateral error,
  else the one farther from `xcom`; the target is `xcom + ê · (0.1 + 0.08·min(N,3))` (an overshoot so the new polygon
  contains the capture point), kept on its own side of the stance foot (no crossing), clamped to 0.7 m ×
  `stepClampScale`; the swing is a smoothstep from the foot's position to the target with a `stepHeight` sine lift, over
  0.2–0.45 s; it plants when the foot is within 8 cm of the ground after 55 % of the swing. Up to `maxSteps` (6) before
  the quiet time (0.6 s inside the polygon) resets the budget.
* **Give up** (balance lost, `FbBalanceLost`): `N > balanceAbortThreshold` (2.2) while not stepping, tilt >
  `somersaultAngle` (60°), steps exhausted with `N > 1.2`, airborne too long, or a staggerFall's step count reached.
  Then smartFall picks the reaction.
* Gains: hips 1500, knees 1200, ankles 300 N·m/rad (× `legStiffness`, `bodyStiffness`), spine 800, neck 150, head 80,
  shoulders 400, elbows 250, wrists 30; the swing leg at 0.6×. Damping critical against the inertias
  `{2, 0.6, 0.05, …, 1.5 (spine), 0.35 (shoulder), 0.08 (elbow), 0.005 (wrist)}` kg·m², so the explicit-stability
  bound ω·dt < 2 holds at 1/60 s on every joint (the wrist is the tightest, ω·dt = 1.3).

### walk / run (`MsgWalk`, `MsgSteer`)

A SIMBICON-style finite-state gait: a stance leg and a swing leg, phase period 0.3–0.62 s walking, 0.26–0.4 s running
(speed > `runSpeed`, 2.6 m/s); the phase switches at the period or when the swing foot touches down after half of it.
The swing foot is placed at `com + v·T/2 + 0.15·(v − v_desired) + lateral ±0.11 m + forward 0.04 + 0.08·v` (Raibert's
neutral point plus velocity feedback), clamped to `0.45 + 0.2·v` m from the stance foot and kept on its own side; the
swing lifts `0.05 + 0.05·v` m plus the ground rise ahead (it steps over small obstacles). The stance leg holds the
pelvis at the standing height (lower when running) and pumps it along the heading by the speed error; the torso leans
`0.04 + 0.06·v`; the head stays level and turns toward the travel direction; the arms swing counter-phase, elbows bent
more when running; toe-off late in stance. Turning is rate limited (`turnRate` 2.5 rad/s). Speed ramps at 2.2 m/s²
(brakes at 3). `MsgSteer( r, (target xyz, speed) )` re-sent every tick walks to a chart point, slows within 1 m, stands
when within `arriveRadius` (0.6 m) (`FbArrived`) and hands over to bodyBalance; speed 0 stops. A walk that loses its
feet gives up to the fall reactions; a get-up that finishes with a steer target pending walks on.

### getUp (`MsgGetUp`, automatic after settling)

Progress-timed phases, each with its own target pose and gains, a timeout that retries the previous phase, and
`maxAttempts` (3) before it gives up into relax (`FbGetUpFailed`):

0. **Roll to the front** (if supine: belly up): trunk twist, the top arm swept across, the top knee pulled up, head
   turned; done when the belly faces down.
1. **Push up to all fours**: hands under the shoulders with the elbows extending, knees under the hips, shins back;
   done when the chest is above 0.42 m and the pelvis above 0.38 m.
2. **Kneel**: the front leg's foot comes forward and plants under its knee, the trunk rises, the front hand on the
   knee; done when that foot is in contact and the pelvis above 42 % of its rest height.
3. **Rise**: both legs extend through their inverse kinematics while the feet stay planted, the trunk straightens,
   arms forward for balance; done at 85 % of the rest height with the trunk within 23° of upright → bodyBalance (or
   the pending walk), `FbGetUpDone`.

### The other behaviours, in one line each

* **catchFall**: arms reach down along the fall direction (IK), knees bend, chin tucks (more for a backward fall), the
  trunk curls toward the fall; a hand within 12 cm of the ground braces (stiff, heavily damped, `FbBrace`).
* **highFall**: in the air upright facing the travel, arms out and flapping (`armAmplitude`, `armPeriod`), legs ready;
  the time to impact is ballistic; within `catchFallTime` of it: if the impact speed is under `crashOrLandCutOff`
  (6 m/s) land on the feet (feet under the com, deep knees, arms forward) and hand to balance (`FbLanded`), else crash
  into a roll-up (or a forward roll with `forwardRoll`) (`FbHighFall`).
* **rollDownStairs**: tucked (asymmetric), pumped along the slope or `customRollDir` by `forcemag` impulses, spread in
  the air with `spinWhenInAir`; hands over to catchFall when the rolling stops.
* **bodyRollUp / bodyFoetal**: the curled pose (hips 1.7, knees 2.0, arms wrapped, chin tucked) with asymmetry and
  `backTwist`; the roll-up adds `legPush` kicks while moving, `armReachAmount` along the travel and
  `useArmToSlowDown` (arms wide when the spin is over 4 rad/s).
* **bodyWrithe**: sinusoidal thrashing per limb group (`*Period`, `*Amplitude`), `rollOverFlag` biases the twist.
* **injuredOnGround**: the hands clutch the worst-injured limb, the body curls to that side, a small writhe.
* **upperBodyFlinch**: arms up in front of the face with the elbows tight, trunk turned away (or `turnTowards`),
  `backBendAmount`, the head ducks and turns away; a new hit restarts it.
* **shot**: the hit limb goes limp for the reaction (`loosenessAmount`), the trunk twists so the hit side moves with the
  bullet and buckles (hit from the front) or arches (from behind), the head looks at the wound, the near hand reaches
  for it (`reachForWound`) or both arms come up (`chickenArms`), the knees give (`crouching`), `fling` throws the arms;
  balance keeps running underneath, so the body staggers, steps and recovers, or falls into smartFall
  (`useCatchFallOnFall`). The limb is injured by `injuryAmount × configureBullets.injuryScale` (stays weak).
* **braceForImpact**: when a point or another ragdoll's part is within `braceDistance` or closing within 0.8 s, both
  hands go toward it, the trunk leans away, the head looks at it, `grabStrength` attaches the hands on contact.
* **grab**: hands reach two points (or another ragdoll's parts), attach within 14 cm (`FbGrabHolding`), pull up after
  `pullUpTime`, let go after `grabHoldMaxTimer` (`FbGrabReleased`); `FbGrabNotGrabbing` after 2 s without a hold.
* **headLook**: neck and head aim at a point (plus `vel` lead), yaw ±80° split 35/65 neck/head, pitch −46°..+52°.
* **pointArm**: an arm points at a target with `armStraightness` and a forearm `twist`.
* **leanInDirection / leanToPosition / leanTowardsObject**: shifts the balancer's support target by `leanAmount`
  (metres), or with `applyAsForce` pushes the chest with `leanAmount × m·g × 0.4`.
* **applyImpulse**: an impulse on a part through the brain.
* **armsWindmillAdaptive**: the arms circle, the direction and rate following the sway (`disableOnImpact` stops on a
  hand touching the ground).
* **pedalLegs**: the legs cycle at `angularSpeed` with `radius`, `backPedal` reverses, each leg switchable.
* **activePose / animPose / incomingTransforms / softKeyframe**: blend the held pose (`HoldPose`, set per joint with
  `SetPose` or captured from the current pose by activePose) or the skin's `AnimTarget` (animPose, incomingTransforms)
  into the masked joints with a weight (softKeyframe 0.3) and a stiffness.
* **hardConstraint**: the chosen parts (a part bitmask, default the hands) hold the captured pose rigidly, and are
  anchored where they are when `constrainTranslation` (attach slots 2 and 3).
* **defineAttachedObject**: a held mass stiffens the carrying limb (`1 + mass / 10`).
* **stayUpright**: a weak uprighting impulse on the chest against the tilt (the reference cheats the same way).
* **setStiffness / bodyRelax / shotRelax**: tone per mask (stiffness and damping multipliers; relax = 1 − relaxation/100,
  shotRelax ramps back over `relaxPeriod`); `stopAllBehaviours` clears everything.
* **electrocute**: jolts every `stunInterval` with `stunMag`, large ones every `largeMinTime..largeMaxTime`, per-limb
  bits, the body stiffening with each, `useTorques` adds random impulses.
* **injury**: a limb's amount (0..1, 0 heals) scales its gains by `1 − 0.9·amount`, permanently (`FbInjured`).
* **teeter**: an edge within `lookahead` with a drop over `dropHeight` forbids steps toward it, leans the support back
  by `leanBack`, extends the trunk (`FbTeeter`); a push too big over the edge gives up.
* **stumble**: a forced forward lean the feet must chase with quick short steps for `duration`.
* **staggerFall**: stagger, then give up after `steps` steps into the fall reactions.
* **smartFall**: pick highFall (drop over `highFallHeight`), rollUp (speed over `rollUpSpeed`) or catchFall (`FbSmartFall`).
* **balancerCollisionsReaction**: a chest jerk over `threshold` (25 m/s²) while standing starts a flinch away from the
  impact (`FbCollision`).
* **learnedCrawl**: a diagonal crawl (left hand + right knee, then the other pair) on hands and knees toward the walk
  target, the head up.
* **yanked / dragged / dangle / carried**: yanked = a jolt of flailing then the fall reactions; dragged (hand pulled to
  a point, re-sent every tick while held) = on the feet the balancer steps along and the arm reaches the grip, on the
  ground the body trails limp with the head lifted and the free arm reaching; dangle = both hands on a point, the body
  hangs, legs pedalling slowly; carried = limp with the head held up. The solver's attach carries the body; these are
  the reaction.
* **buoyancy**: the swim reaction (the solver supplies the buoyancy): below `waterLevel` the arms sweep, the legs
  kick alternately, the head stays up; in the shallows the balancer wades.
* **spineTwist**: hold a twist (and bend) of the spine, or twist toward a point.
* **wave**: an arm overhead waving for `duration`, stops itself.
* **breathe**: the chest rises and falls (`period`, `amplitude`).
* **splitBody**: names an upper-half and a lower-half behaviour; each is confined to its half.
* **shootDodge**: a dive (impulse sideways and up) stretched along the dive with both arms on the aim point, a landing
  catch (`FbDodgeLanded`).
* **armHang**: hang from a bar by both hands, legs loose.
* **crushReaction**: push the crushing point away with both arms (pumping), kick, head and trunk turned away.
* **fallOverWall**: lean over the point, reach, kick a leg up, `magOfForce` over the edge, then catchFall (`FbFallOverWall`).

## Messages

`RagdollBrain` (`Scene.First<RagdollBrain>()`):

```csharp
brain.Send( ragdoll, RagdollBrain.MsgShot, new Vector4( bulletDir, part ) );       // a message with four numbers
brain.SendAt( ragdoll, RagdollBrain.MsgHeadLook, point, new Vector4( 1, 0, 0, 0 ) ); // one with a chart point too
brain.Start( ragdoll, RagdollBrain.BWindmill ); brain.Stop( ragdoll, RagdollBrain.BWindmill );
brain.SetParam( ragdoll, RagdollBrain.PCfg, new Vector4( 1, 0.12f, 1, 2.2f ) );       // any parameter slot directly
brain.SetPose( ragdoll, joint, relativeQuaternion );                                // the held pose, one joint
```

Unless stated, `x` is start: 1 starts, 0 stops, −1 leaves the running state and only updates the parameters. Default
state on spawn: bodyBalance on. "pos" means the `SendAt` point.

| Id | Message | Param x y z w (and pos) |
|---|---|---|
| 1 | bodyBalance | start; stiffness mul; damping mul; armsOutOnPush. pos = headLookPos (turns useHeadLook on). Starting resets its parameters. |
| 2 | configureBalance | legStiffness; stepHeight (0.1 m); stepClampScale; balanceAbortThreshold (2.2). 0 keeps a value. |
| 3 | configureBalanceReset | — |
| 4 | stayUpright | start; stiffness (3); dampingScale (0.5) |
| 5 | setStiffness | stiffness mul (1 = nominal); damping mul; mask |
| 6 | bodyRelax | relaxation 0..100 (50); holdPose; damping; mask (one-shot) |
| 7 | shotRelax | relaxPeriod (2 s) |
| 8 | shot | xyz = bullet direction (unit, chart), w = hit part; pos = hit point (default the part's centre). Starts the reaction and injures the limb. |
| 9 | upperBodyFlinch / flinch | xyz = push direction, w = hit part; pos = where it came from. |
| 10 | catchFall | start; armsStiffness; torsoStiffness; legsStiffness |
| 11 | highFall | start; armsUp; catchfalltime; forwardRoll |
| 12 | rollDownStairs | start; forcemag (N); asymmetry; spinWhenInAir. pos = customRollDir. |
| 13 | braceForImpact | start; braceDistance; grabStrength; instanceIndex (other ragdoll, −1 none). pos = the object. |
| 14 | fallOverWall | start; magOfForce; bodyTwist. pos = fallOverPoint. |
| 15 | grab | mode: 1 start (pos = both hands' point, y useLeft, z useRight, w grabStrength), 0 stop, 2 set left point (pos), 3 set right point (pos), 4 grab another ragdoll (y instance, z partL, w partR). |
| 16 | headLook | start (2 = pos is the target's velocity); stiffness; alwaysLook. pos = the point. |
| 17 | pointArm | start; useLeftArm; armStraightness; twist. pos = target. |
| 18 / 19 / 20 | leanInDirection / leanToPosition / leanTowardsObject | pos = direction / position / body-frame offset; x leanAmount (0 clears), y applyAsForce. |
| 21 | applyImpulse | xyz N·s; w part |
| 22 | bodyFoetal | start; stiffness; asymmetry; mask |
| 23 | bodyRollUp | start; stiffness; legPush; armReachAmount |
| 24 | bodyWrithe | start; armStiffness; legStiffness; backStiffness |
| 25 | armsWindmill(Adaptive) | start; amplitude; period; armStiffness |
| 26 | pedalLegs | start; radius; angularSpeed; backPedal |
| 27 | activePose | start (y 0 captures the current pose, 1 uses the set one); z mask; w stiffness |
| 28 / 46 / 50 | incomingTransforms / animPose / softKeyframe | start; weight (softKeyframe 0.3); stiffness; mask. Source: the skin's AnimTarget (28, 46) or HoldPose (50). |
| 29 | defineAttachedObject | x partIndex; y objectMass. pos = worldPos. |
| 30 | stopAllBehaviours | — |
| 31 | electrocute | start; stunMag; stunInterval; limb bits (1 LA 2 RA 4 LL 8 RL 16 spine 32 neck) |
| 32 | hardConstraint | start (captures the pose); part bits; constrainOrientation; constrainTranslation |
| 33 | injury | x mask (2 LA, 3 RA, 4 LL, 5 RL, 6 spine, 7 neck); y amount 0..1 |
| 34 | teeter | start; lookahead; leanBack |
| 35 | stumble | start; duration; leanForward. pos = direction. |
| 36 | staggerFall | start; steps before the fall |
| 37 | smartFall | start (decides now); highFallHeight; rollUpSpeed |
| 38 | balancerCollisionsReaction | start; threshold (m/s²) |
| 39 | injuredOnGround | start; writhe amplitude |
| 40 | learnedCrawl | start; speed. pos = target. |
| 41 | yanked | xyz pull direction; w strength. pos = point. |
| 42 | dragged | xyz = the point the hand is pulled toward; w = 1 while held, 0 released. |
| 43 | dangle | start. pos = hang point. |
| 44 | carried | start. pos = carry point. |
| 45 | buoyancy | start; waterLevel (chart y); paddle; kick |
| 47 | spineTwist | start; twist (rad); bend. pos = twist toward it. |
| 48 | wave | start; arm (1 right); period; duration |
| 49 | breathe | start; period; amplitude |
| 51 | splitBody | start; upper behaviour bit; lower behaviour bit |
| 52 | shootDodge | xyz dive direction; w strength. pos = aim point. |
| 53 | armHang | start. pos = the bar. |
| 54 | crushReaction | start; w part. pos = the crushing point. |
| 55 | configureConstraints | x limit/stiffness scale; y enabled |
| 56 | configureBullets | x impulseScale; y injuryScale; z looseness |
| 57 | getUp | start; speed |
| 58 | walk | start; speed; heading (rad); runSpeed |
| 59 | steer | xyz target (chart); w speed (0 = stop and stand) |
| 60 | captureRest | — (recapture the rest pose on the next tick) |
| 61 | setFacing | xyz facing |
| 62 / 63 | stop / start | x behaviour bit |

Behaviour bits (`Start` / `Stop`, `Active`): `BBalance 0, BCatchFall 1, BHighFall 2, BRollDownStairs 3, BFlinch 4,
BBrace 5, BGrab 6, BShot 7, BWrithe 8, BWindmill 9, BPedal 10, BRollUp 11, BFoetal 12, BHeadLook 13, BPointArm 14,
BActivePose 15, BStayUpright 16, BElectrocute 17, BHardConstraint 18, BTeeter 19, BStumble 20, BStaggerFall 21,
BSmartFall 22, BCollisionsReaction 23, BInjuredOnGround 24, BCrawl 25, BYanked 26, BDragged 27, BDangle 28, BCarried
29, BBuoyancy 30, BSpineTwist 31, BWave 32, BBreathe 33, BSplitBody 34, BShootDodge 35, BArmHang 36, BCrushReaction
37, BGetUp 38, BWalk 39, BFallOverWall 40, BRelax 41, BShotRelax 42, BLean 43`.

Masks: `0 fb` whole body, `1 ub` upper body, `2 ul` left arm, `3 ur` right arm, `4 ll` left leg, `5 lr` right leg, `6
us` spine, `7 un` neck, `8 uk` spine and neck, `9 uw` wrists, `10 uc` clavicles, `11 lb` lower body, `12` arms, `13` legs.

### What others read

* `Feedback[r]` (bits, the events of the last think): `FbBalanceLost 1, FbCatchFall 2, FbShot 4, FbBrace 8, FbHighFall
  16, FbFallOverWall 32, FbGrabNotGrabbing 64, FbGrabHolding 128, FbGrabReleased 256, FbStepped 512, FbSettled 1024,
  FbGetUpDone 2048, FbArrived 4096, FbTeeter 8192, FbSmartFall 16384, FbInjured 32768, FbCollision 65536, FbLanded
  131072, FbDodgeLanded 262144, FbGetUpFailed 524288`.
* `Flags[r]`: `FlBalancing 1, FlFallen 2, FlSettled 4, FlRelaxing 8, FlCatchingFall 16, FlRolledUp 32, FlAwake 64,
  FlAirborne 128, FlGrounded 256, FlWalking 512, FlGettingUp 1024, FlStepping 2048, FlHoldingLeft 4096,
  FlHoldingRight 8192, FlCrawling 16384`.
* `Status[r]`: x state (0 none, 1 balancing, 2 stepping, 3 falling, 4 down, 5 getting up, 6 walking, 7 crawling, 8
  airborne), y balance error N, z com height, w speed. `Com[r]` (xyz, kinetic energy), `Stance[r]` (support centre,
  feet in contact).

### Parameter slots

`Param[r * 96 + slot]`, one `Vector4` per slot, defaults set at rest capture (`InitParams`); `SetParam` writes one.
The public `P*` constants name them: `PBal` (stiffness, damping, elbow, armsOutOnPush), `PBal2` (useHeadLook,
useBodyTurn, maxSteps, somersaultAngle), `PBalLook` (pos, on), `PCfg` (legStiffness, stepHeight, stepClampScale,
abortThreshold), `PCfg2` (taperKneeStrength, ankleStiffness, crouchGain, stepTime), `PUpright`, `PShot`
(bodyStiffness, reachForWound, useHeadLook, fling), `PShot2` (chickenArms, crouching, melee, looseness), `PShot3`
(useCatchFallOnFall, injuryAmount, reactTime, hitPart), `PShotHit` (point, time), `PShotDir` (dir, magnitude),
`PFlinch` (pos, stiffness), `PFlinch2` (damping, backBend, useLeft, useRight), `PFlinch3` (turnTowards, time, part,
duration), `PCatch`, `PHigh` (stiffness, damping, armAmplitude, armPeriod), `PHigh2` (armsUp, catchFallTime,
crashOrLandCutOff, forwardRoll), `PRoll`, `PRoll2`, `PRoll3`, `PBrace`, `PBrace2`, `PBrace3`, `PWall`, `PWall2`,
`PWall3`, `PGrab`..`PGrab4`, `PLook`, `PLook2`, `PPoint`, `PPoint2`, `PLean`, `PLean2`, `PFoetal`, `PFoetal2`,
`PRollUp`, `PRollUp2`, `PWrithe`..`PWrithe3`, `PWind`, `PWind2`, `PPedal`, `PPedal2`, `PPose`, `PAttObj`,
`PAttObj2`, `PElec`, `PElec2`, `PHard`, `PInjury` (LA, RA, LL, RL), `PInjury2` (spine, neck), `PTeeter`, `PStumble`,
`PSmart`, `PBuoy`, `PWave`, `PBreathe`, `PWalk` (speed, maxSpeed, turnRate, stepScale), `PWalkTo` (target,
arriveRadius), `PWalk2` (heading, targetMode, runSpeed), `PDodge`, `PDrag`, `PDrag2`, `PArmHang`, `PCrush`, `PCrawl`,
`PGetUp` (speed, maxAttempts), `PSpine`, `PColl`, `PInjGnd`, `PSplit`, `PCfgCons`, `PCfgBul`, `PSoftKey`, `PRelax`,
`PShotRelax`, `PStiff`. The exact x y z w of each is in `InitParams` and the message table above.

## Adding a behaviour

1. Give it a bit (`B<Name>`), a message id (`Msg<Name>`) and parameter slots (`P<Name>`, defaults in `InitParams`).
2. Handle the message in `Apply`: parameters into the slots, `StartStop` / `Posture` for the running state, timers
   into `State`.
3. Write `Run<Name>( int r, Sense s )`: build frames with `SetSubtree` / `Bend` / `LegIk` / `ArmIk` / `LookAt` and
   gains with `G` / `GMask`; use `MaskTo` for a mask parameter. Only the parts it owns; the rest keep what the
   posture wrote.
4. Call it from `RunBehaviours` in the right place (posture behaviours before overlays) with `Begin( r, B<Name> )`.
5. Report events with `Fb` and state with `Fl`; document the message here.

Rules of the road: one thread per ragdoll, so a behaviour reads `Pos` / `Rot` / `Vel` and writes `Want` / `GainWant` /
`State` for its own ragdoll only; no loops without a bound; radians inside, metres, chart space, +Y up; everything a
behaviour needs about the body is in `Sense`.

## The test

`RagdollBrain.TestPushTick` (−1 off): at that tick `TestPushRagdoll` takes `TestPushImpulse` N·s on `TestPushPart`
through the solver plus the shot reaction. The standing/push fixture: four ragdolls spawned at chart (30, 0, 50), the
review camera at (48, 60) looking at (24, 43), 600 frames at 1/60 s, a 300 N·s push on the chest at frame 300: the
ragdoll stands for 5 s, staggers, steps and recovers, or falls and catches itself.

Cost: the think is one thread per ragdoll; per tick it reads 63 `Vector4`s, runs the sense (five ground queries), the
active behaviours (each a few dozen quaternion products over at most 21 parts) and writes 40 `Vector4`s, plus the
`Drive` messages while `DriveByMessage` is on. With 512 ragdolls that is 512 threads of a few thousand instructions:
well under 0.1 ms of GPU per tick.
