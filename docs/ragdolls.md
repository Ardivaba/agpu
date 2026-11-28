# Ragdolls: what a good one is, and how to set one up here

A practical guide for humanoid ragdolls in A&GPU: the numbers to start from, the reasons behind them, how we measure a
ragdoll, and the list a ragdoll has to pass. The engine side is described in `src/physics/README.md` ("Ragdolls") and
the description format in the header of `src/physics/physics_ragdoll.c`; the measuring harness is `tests/ragdoll/`.
Numbers quoted from other engines were read in their sources or documentation (list at the end); where a statement is
our own practice and not something a source says, it is marked "ours".

## 1. The short version

A ragdoll looks wrong for a small number of reasons, in this order of how often they are the cause:

1. **Joints that are not the joint.** A knee or an elbow is a hinge with one range (0 to about 130 degrees, never
   backwards). A ball joint with a symmetric cone there is what "bones folding into each other" looks like. Hips and
   shoulders are cones, but not centred on the bind pose: a hip goes 100 degrees forward and 20 back.
2. **Missing parts.** A limb with no body keeps playing its animation while the rest falls.
3. **No self-collision.** Arms pass through the chest, legs through each other.
4. **Soft or late limits.** A limit that works as a weak spring lets a 100 N s hit fold the joint first and pull it back
   after; the eye sees the fold.
5. **Wrong masses.** A 3 kg pelvis under a 137 N s impulse leaves at 44 m/s. Light bodies between heavy ones also make
   an iterative solver stretch the chain.
6. **No muscle tone.** With frictionless joints the body is a sack: limbs keep swinging, the head rolls, nothing
   settles. With too much damping it is a mannequin sinking through syrup. Joint friction (a torque, not body damping)
   is the control for this.
7. **The switch.** Starting the bodies at rest when the character was running, applying the hit at the root instead of
   where it landed, or snapping back to the animation.

## 2. Parts

Shipped setups use 11 bodies (Unity's wizard, Bullet's and Box2D's samples), 12 (Jolt's procedural sample) up to 23
(Jolt's `Human.tof`, with clavicles, four spine and three neck bodies). We use **16**: pelvis, lower spine, chest,
head (with the neck), and per side upper arm, forearm, hand, thigh, shank, foot. Hands and feet are worth their cost:
without them wrists and ankles keep the animated pose and the feet do not lie on the ground. Clavicles, twist bones,
fingers, toes and face bones get no body; they follow their parent.

Shapes (Catto, Diablo 3): spheres and capsules, and fat ones: rotational inertia grows faster with size than with
mass, and thin light bodies are what a solver handles worst. Neighbouring shapes should overlap a little at the joint
(a gap means a small inertia and a place for things to wedge in). Ours: limbs are capsules along the bone, fitted to
the skinned mesh (radius = the 75th percentile of the distance of the part's vertices to the bone line, so armour
spikes do not set the size); the three torso parts are capsules lying across the body, left to right, which gives a
lying body a flat front and back to rest on; the head is a sphere plus a neck capsule; a foot is a box with its bottom
on the sole, so a foot lies flat.

Masses: fractions of the body mass after Dempster (as tabulated by Winter). De Leva's 1996 adjustment mainly moves
mass from the trunk to the thighs (0.14 each); either is fine, what matters is that the trunk is heavy and the ends
are light, but not too light.

| part | Dempster fraction | used (80 kg) | centre of mass from the proximal end |
|---|---|---|---|
| head + neck | 0.081 | 6.4 kg | at the head |
| chest (thorax) | 0.216 | 17.1 kg | 0.82 |
| lower spine (abdomen) | 0.139 | 11.0 kg | 0.44 |
| pelvis | 0.142 | 11.2 kg | 0.105 |
| upper arm | 0.028 | 2.2 kg | 0.436 |
| forearm | 0.016 | 1.3 kg | 0.430 |
| hand | 0.006 | 1.0 kg (raised) | 0.506 |
| thigh | 0.100 | 7.9 kg | 0.433 |
| shank | 0.0465 | 3.7 kg | 0.433 |
| foot | 0.0145 | 1.15 kg (raised) | 0.50 |

No part is lighter than 1.25 % of the total (ours). The reason is the solver, not anatomy: an iterative solver "cannot
converge large forces on small bodies" (Catto); Unity's guidance is that a 2:1 ratio between jointed bodies is fine and
10:1 jitters, PhysX says to stay under 10, and Jolt's `Ragdoll::Stabilize` clamps parent-to-child mass ratios to
0.8 to 1.2 and raises a parent's inertia to at least the sum of its children's (after Strunk: low inertia, not low mass,
is what breaks solvers, and inertia can be raised 2 to 4 times before anyone notices). Our largest jointed ratio is
chest to upper arm, 7.7:1. Unity's wizard goes much further and makes every limb 6 to 9 % of the body.

## 3. Joints: the reference table

Anatomical ranges (CDC normal joint range of motion study, ages 20 to 44, and a clinical evaluation chart for the
joints the study does not cover), next to what shipped setups use and what we use. Games stay inside anatomy for
reasons the sources give directly: "joint limits may need to be tuned to avoid squatting. Dead guys should not be
sitting on their knees!" (Catto); a limp body has no muscles holding the extremes, so the full range reads as broken;
and very narrow or very elliptical cones jitter (PhysX; Unity: a limited axis below 5 to 15 degrees should be locked
instead).

| joint | anatomical range (degrees) | others | here: type and limits |
|---|---|---|---|
| lower spine (pelvis to spine) | whole back: flexion 90, extension 25, side bend 25 | Unity one joint: twist -20..20, swing 10; Jolt Human, 4 joints of 27..36 / 21..26 / twist 21..25 | cone, centre 5 forward: swingZ 20 (flexion 25 / extension 15), swingY 12, twist -10..10 |
| chest (spine to chest) | (part of the above) | | cone, centre 7 forward: swingZ 22 (flexion 29 / extension 15), swingY 15, twist -18..18 |
| neck (chest to head) | flexion 50, extension 60, side bend 45, rotation 80 | Unity head: -40..25, swing 25; Jolt head 45 / 38 / twist 29 on top of three neck joints of about 30 | cone, centre 5 forward: swingZ 35 (flexion 40 / extension 30), swingY 30, twist -50..50 |
| shoulder | flexion 170, extension 50, abduction 150 to 180, adduction 30 | Unity: twist -70..10, swing 50; Jolt Human 64 / 51 / twist 79; Bullet cone 90 / 90 | cone centred 30 forward of straight out to the side: swingZ 75 (105 across the chest, 45 behind), swingY 85 (up / down), twist -60..60 |
| elbow | flexion 145 to 150, extension 0 (1 to 5 hyper) | Unity hinge 0..90; Bullet hinge 0..90; Jolt 66 / 25 | **hinge** 0..135, zero = straight arm |
| wrist | flexion 60, extension 60, radial 20, ulnar 30; forearm pronation 77 to 82, supination 85 to 90 | Jolt 63 / 38 / twist 53 | cone along the forearm: swingZ 55, swingY 20, twist -40..40 (the twist stands in for forearm rotation) |
| hip | flexion 100 (chart) to 130 (CDC), extension 17 to 30, abduction 40, adduction 20 | Unity: -20..70, swing 30; Jolt 45 / 34 / twist 33; Box2D -9..72 | cone centred 40 forward and 5 out of the standing leg: swingZ 60 (flexion 100 / extension 20), swingY 35 (abduction 40 / adduction 30), twist -25..25 |
| knee | flexion 138 to 150, extension 0 (1 to 2 hyper) | Unity hinge 0..80; Bullet 0..90; Box2D 3.6..90 | **hinge** 0..120, zero = straight leg |
| ankle | dorsiflexion 13 to 20, plantar flexion 40 to 62, inversion 30, eversion 20 | Jolt 60 / 28 / twist 19 | **hinge** -20..40 (dorsiflexion negative), zero = the standing foot |

In the engine's description terms (`"joints"` of a ragdoll description):

- `"type": "hinge"` turns about the joint frame's **Z** axis between `"min"` and `"max"`; `"type": "cone"` (a ball
  with limits) twists about the frame's **X** axis between `"twistMin"` and `"twistMax"` and swings inside an ellipse
  with half angles `"swingY"` (rotation about the frame's Y) and `"swingZ"` (about Z).
- The angles are the rotation of `frame2` (fixed in the child part) relative to `frame1` (fixed in the parent part).
  **Zero is where the two frames coincide, not the bind pose.** That is how one symmetric cone gives an asymmetric
  anatomical range: `frame1`'s X points at the middle of the range (a hip: 40 degrees forward of the standing leg),
  `frame2`'s X along the bone as bound. A hinge's `frame1` has its X along the parent bone and `frame2` along the
  child bone, so 0 is the straight limb even when the character is bound with slightly bent knees or elbows.
- Sign conventions for a rig with +Y up, +Z forward, left at +X (UE mannequin, Synty Sidekick): knee and ankle hinge
  axis = +X on both legs (flexion positive); elbow axis = -Y on the left arm and +Y on the right in a T-pose with the
  palms down. For cones we put the frame's Z on the flexion axis (X for spine, neck and hips; Y for T-pose
  shoulders; Z for wrists), so swingZ is always flexion / extension.
- `"friction"` per joint is a maximum friction torque in N m (as Jolt's `mMaxFrictionTorque`): section 4.

`tools/ragdoll/humanoid-ragdoll.mjs` holds this table and writes a description for any humanoid .glb whose bones it
can name (UE / Sidekick, Mixamo and Unity humanoid names):

```
node tools/ragdoll/humanoid-ragdoll.mjs <character.glb> [more on the same rig ...] --out <ragdoll.json> [--mass 80] [--print]
```

## 4. Tuning values

| setting | value here | why, and what others use |
|---|---|---|
| substeps | 4 at 60 Hz | Box2D v3's soft-step solver and its ragdoll sample run 4 substeps at 60 Hz; PhysX defaults to 4 position iterations, Rapier 4, Jolt 10 velocity + 2 position, Bullet 10; Unity suggests 10 to 20 for a jittering ragdoll. Two substeps (the playground's old setting) is under every one of them. |
| limits | hard: accumulated impulses, warm started, restitution 0 | a soft limit is a spring that lets the joint through first; Unity's limit spring 0 = hard is its default |
| joint friction torque | hips 9, lower spine and chest 12, knees 6, neck 4, shoulders 4, elbows 3, ankles 2, wrists 0.8 N m | Jolt's Human: 2.5 to 5 N m on every joint; Box2D's human scales friction by joint. This is the "muscle tone": limbs stop swinging in a second or two instead of never, and a pile comes to rest |
| body damping | linear 0.05, angular 0.5 | Jolt and PhysX 0.05 / 0.05, Bullet's ragdoll 0.05 / 0.85. Strunk: do not use body damping to fix a solver; so damping stays low and tone comes from joint friction |
| surface friction | 0.8 | cloth and armour on ground; low friction makes bodies slide like on ice after a hit |
| max angular velocity | 40 rad/s | Jolt 47, Unity 50, PhysX 100 (50 for articulation links); a limb spinning faster than 6 turns a second is always an error |
| max depenetration speed | 3 m/s | Box2D's contact speed 3 m/s; Unity's advice for ragdolls that spawn overlapping: lower it, otherwise the first frame fires parts apart |
| self-collision | on, except jointed pairs and pairs that overlap in the bind pose | Jolt `DisableParentChildCollisions`; Catto: overlapping siblings (thick thighs) that collide fight the joints and make the body "jitter and propel across the ground" |
| sleep | under 0.05 m/s for 0.5 s | Jolt: 0.03 m/s for 0.5 s; Bullet's ragdoll: 0.8 s |
| drive toward the animation pose | off when limp; 4 to 8 Hz, damping ratio 1 for a powered phase | Box2D's ragdoll sample: joint spring 5 Hz, ratio 0.5; Jolt's Human motors: 20 Hz. Keep the frequency under half the substep rate |

Mass-independent units (frequency and damping ratio for drives, a torque for friction) are deliberate: the same
numbers work for a 50 kg and a 120 kg character.

## 5. The switch from animation, hits, and getting up

- **Keep the momentum.** Every part starts with the linear and angular velocity its bone had in the animation: the
  finite difference of the last two poses ("make sure the quaternions have the same polarity", Catto). A runner who
  is hit keeps running speed in the legs; a ragdoll that starts at rest drops straight down like a cut puppet.
- **Hit where it landed.** The impulse goes to the part nearest the contact point, at the point, so it also turns the
  body (Catto: apply at the closest point on the shape). An impulse at the root's centre gives the same slide for a
  hit in the head and one in the shin.
- **Scale the reaction to the hit** (ours, after the tiers shipped games show: Catto's partial ragdolls, the physical
  animation of Jedi: Fallen Order, Uncharted 4's physics layer over animation):

  | impulse on an 80 kg body | reaction |
  |---|---|
  | under 25 N s | additive flinch in the animation, no physics |
  | 25 to 70 N s | partial ragdoll: the upper body simulated and driven back to the animation, the legs keep animating; recovers in about 0.6 s |
  | over 70 N s, or any hit that takes the centre of mass outside the feet | full ragdoll |

- **A short powered phase.** For the first 0.3 s of a fall the joints are driven toward the animation pose with
  falling strength, so the body does not collapse on the spot the instant it is hit; if the engine has drives, a
  protective pose (arms toward the fall direction, chin to the chest) can be the target. Jedi: Fallen Order used
  joint motors, per-body velocities or a constraint to the animation target for the same purpose, and switched to a
  free ragdoll when the hip was too far from its target.
- **Settle, do not time.** The body is "down" when its fastest part has stayed under 0.15 m/s for 0.4 s, with a time
  limit as a fallback; a fixed timer either stands a tumbling body up or leaves a resting one lying.
- **Get up from the pose it is in.** Read the chest's facing (up = on the back, down = on the front), turn the
  character to the line from pelvis to head, plant the root under the pelvis, and blend from the resting pose into the
  get-up clip with an inertial blend (Bollo's inertialization: the difference to the last shown pose decays, no
  cross-fade of two clips) over 0.3 to 0.5 s. Feet are re-planted by the foot IK.
- **Piles.** Bodies collide with each other part by part; the capsule the character walks with is parked while it is
  limp.

## 6. Failure modes

| what is seen | usual cause | fix |
|---|---|---|
| knees / elbows bend backwards or sideways | ball joint, or limits measured from the bind pose | hinge with the range from the straight limb (section 3) |
| limbs through the torso, legs through each other | no self-collision | self-collision on for non-adjacent parts |
| jitter while lying, the body creeps over the ground | jointed or bind-overlapping parts collide; too few iterations; limit cones under 5 degrees | exclude those pairs; 4 substeps; lock an axis instead of a tiny limit |
| joints pull apart (stretching) | high mass ratio, a hard hit on a light part, too few iterations | minimum part mass, raise the parent's inertia, more substeps; engines also use projection, shock propagation or reduced-coordinate articulations (PhysX, Rapier multibodies: no joint error by design) |
| "spaghetti": everything flops for seconds | no joint friction | friction torques (section 4) |
| "mannequin": falls like a statue, lands stiff | body damping or drives too strong | damping back to 0.05 / 0.5, drive off after the powered phase |
| explodes when it starts | parts start inside the world or each other | cap the depenetration speed; move the whole ragdoll out of the ground before the first step (Catto: rays along the bones from the pelvis) |
| launched across the room by a hit | whole impulse on one light part | impulse on the hit part with real masses; cap part speed |
| feet or hands sunk in the floor | no body for them, or the shape is smaller than the mesh | foot boxes and hand capsules fitted to the mesh |
| twisted forearm / thigh skin ("candy wrapper") | twist bones not following | twist bones stay unmapped and follow the limb part |
| pop when standing up | cross-fade from the ragdoll pose with the root somewhere else | align the root to the pelvis first, inertial blend |
| sits on its heels, kneels upright | knee and hip ranges too wide | knee to 120, hip flexion to 100 |

## 7. Acceptance: what a ragdoll has to pass

Measured by `tests/ragdoll/` (section 8) over the scenario set, on the rendered skeleton, against the table of section 3
(not against the ragdoll's own limits, so a description cannot pass by being loose):

1. Every body part of the character is simulated: no bone above the wrists and ankles keeps the animation.
2. Knee and elbow: never more than 5 degrees past straight, never more than 8 degrees of sideways bend; at rest 2.
3. Every other joint within 5 degrees of its range in motion (10 for one tick at an impact), 2 at rest.
4. Joint anchors: gap under 2 cm in motion, under 5 mm at rest.
5. Self-penetration of non-adjacent parts under 3 cm in motion and 1.5 cm at rest; no limb through the torso.
6. Penetration into the world under 3 cm in motion, 1 cm at rest; nothing resting under the ground.
7. Energy never rises above its value after the last impulse by more than 2 %; no non-finite value.
8. Part speed under 15 m/s for hits up to 150 N s; angular speed under 40 rad/s.
9. At rest within 4 s of a drop or a hit on flat ground, 6 s on stairs, 8 s in a pile; once at rest it stays at rest.
10. The switch: the mean part velocity in the first tick is within 10 % of the animation's.
11. Pictures: the contact sheet of every scenario looked at by a person or an agent: reads as a body falling, no
    frame with an impossible pose.

## 8. Measuring

```
editor-rs/tools/slot perl -e 'alarm 420; exec @ARGV' node tests/ragdoll/score.mjs [--generated | --authored <ragdoll.json>] [scenario ...]
```

runs the scenarios headless (drop in T-pose, mid-run and upside down; pushes from the front, back and side at 40, 120
and 300 N s; a 20 kg crate at head, chest and leg; stairs; hanging by one hand; a pile), writes per-tick CSV files
and contact sheets under `tests/ragdoll/out/<scenario>/`, and prints one score table. The licensed characters are
used when present; otherwise the run uses the self-made fixture humanoid (`tests/ragdoll/fixture/humanoid.glb`, written
by `tests/ragdoll/make-fixture.mjs`: a T-pose rig with the Sidekick bone names, clavicles, fingers, twist bones and an IK
helper, boxes for flesh). `RAGDOLL_ENGINE=build/ragdoll-before` runs the same scenarios on the frozen engine from before
the rework (before / after tables).

The regression test is `tests/ragdoll/run.mjs` (drop, push, a 2-substep hit; on the fixture always, on the soldier when
present): it checks the solver's own numbers (parts, limit violation in motion and at rest, anchor gap, speeds, energy,
time to rest).

## Sources

Anatomy and anthropometry
- CDC, Normal Joint Range of Motion Study (Soucie et al. 2010): https://archive.cdc.gov/www_cdc_gov/ncbddd/jointROM/index.html
- Washington DSHS, Range of Joint Motion Evaluation Chart (13-585A): https://www.dshs.wa.gov/sites/default/files/forms/pdf/13-585a.pdf
- Dempster's segment table as adapted by Winter, transcribed by BMClab: https://raw.githubusercontent.com/BMClab/BMC/master/data/BSP_DempsterWinter.txt
- de Leva 1996, same repository: https://raw.githubusercontent.com/BMClab/BMC/master/data/BSPmale_ZdeLeva.txt

Engines
- Unity, RagdollBuilder.cs (the Ragdoll Wizard): https://raw.githubusercontent.com/Unity-Technologies/UnityCsReference/master/Editor/Modules/PhysicsEditor/RagdollBuilder.cs
- Unity, Joint and Ragdoll stability: https://docs.unity.com/en-us/engine/current/manual/physics-section/physics-overview/ragdoll/ragdoll-stability
- Unity, Character Joint: https://docs.unity.com/en-us/engine/current/manual/physics-section/physics-overview/joints-section/class-character-joint
- Unreal, Physics Constraint Reference (soft limits, projection, shock propagation): https://dev.epicgames.com/documentation/en-us/unreal-engine/physics-constraint-reference-in-unreal-engine
- PhysX 5, Rigid Body Dynamics, Joints, Articulations: https://nvidia-omniverse.github.io/PhysX/physx/5.4.1/docs/RigidBodyDynamics.html , https://nvidia-omniverse.github.io/PhysX/physx/5.4.1/docs/Joints.html , https://nvidia-omniverse.github.io/PhysX/physx/5.4.1/docs/Articulations.html
- Havok, How Havok's constraint solver works: https://www.havok.com/blog/how-havoks-constraint-solver-works-pgs-baumgarte/
- Oliver Strunk, Stop my Constraints from Blowing Up: https://storage.googleapis.com/google-code-archive-downloads/v2/code.google.com/box2d/Strunk_Oliver_Stop_My_Constraints_From_Blowing_Up.pdf
- Bullet, btConeTwistConstraint.h and the ragdolls of BenchmarkDemo.cpp: https://raw.githubusercontent.com/bulletphysics/bullet3/master/src/BulletDynamics/ConstraintSolver/btConeTwistConstraint.h , https://raw.githubusercontent.com/bulletphysics/bullet3/master/examples/Benchmarks/BenchmarkDemo.cpp
- Jolt Physics, SwingTwistConstraint.h, Ragdoll.h / Ragdoll.cpp (Stabilize), RagdollLoader.cpp, Assets/Human.tof: https://github.com/jrouwe/JoltPhysics
- Rapier, joint constraints (impulse joints and multibody joints): https://rapier.rs/docs/user_guides/rust/joint_constraints
- Box2D v3, shared/human.c and the ragdoll sample: https://raw.githubusercontent.com/erincatto/box2d/main/shared/human.c , https://raw.githubusercontent.com/erincatto/box2d/main/samples/sample_joints.cpp
- Erin Catto, Solver2D (soft step): https://box2d.org/posts/2024/02/solver2d/

Feel
- Erin Catto, Diablo 3 Ragdolls, GDC 2012 (shapes, masses, initial velocities, impulses, partial ragdolls, sleeping): https://box2d.org/files/ErinCatto_Ragdolls_GDC2012.pdf
- Game Developer on Bartlomiej Waszak's GDC 2020 talk, physical animation in Jedi: Fallen Order: https://gamedeveloper.com/programming/leveraging-physical-animation-to-sell-force-powers-in-i-jedi-fallen-order-i-
- Michal Mach, Physics Animation in Uncharted 4, GDC 2017 (abstract only read): https://www.gdcvault.com/play/1024087/Physics-Animation-in-Uncharted-4
- David Bollo, Inertialization, GDC 2018 (abstract only read): https://www.gdcvault.com/play/1025165/Inertialization-High-Performance-Animation-Transitions
- David Rosen, An Indie Approach to Procedural Animation, GDC 2014 (abstract only read): https://gdcvault.com/play/1020049/Animation-Bootcamp-An-Indie-Approach

Not found at a primary source, so not relied on above: the behaviour lists of NaturalMotion's Euphoria (GTA IV, Red
Dead Redemption), and how Gang Beasts, Human Fall Flat and Totally Accurate Battle Simulator drive their characters.
The reaction tiers, the settle rule and the get-up procedure of section 5 are our design, to be judged in the ragdoll
lab of `examples/animation-playground`.
