//@ title "Pushover Player"
//@ category "Pushover"
//@ icon "person"
//@ description "A player avatar on a kinematic capsule: walk, run, jump, mouse look and the force gun, which shoves crates and other players. One per player slot."
#include "pushover_shared.glsl"

// [Owner]: the player slot that owns this avatar. On that player's client the [Predicted] fields below are simulated
// locally from its own input and not overwritten by the host's snapshots (no rubber-banding); every other field, and
// every other player's avatar, comes from the host.
[Property, Owner, Range(0, 7), Title("Player slot")] int Slot = 0;

[Property, Group("Movement"), Range(0, 1000), Title("Walk speed (in/s)")] float WalkSpeed = 275.0;
[Property, Group("Movement"), Range(0, 1000), Title("Run speed (in/s)")] float RunSpeed = 433.0;
[Property, Group("Movement"), Range(0, 1000), Title("Jump speed (in/s)")] float JumpSpeed = 256.0;
[Property, Group("Movement"), Range(0, 3000), Title("Gravity (in/s²)")] float Gravity = 709.0;
[Property, Group("Movement"), Title("Eye height (in)")] float EyeHeight = 63.0;
[Property, Group("Movement"), Title("Capsule centre height (in)")] float CentreHeight = 35.4;
[Property, Group("Movement"), Title("Fall-off height (in)")] float KillHeight = -472.0;
[Property, Group("Movement"), Title("Spawn ring radius (in)")] float SpawnRadius = 354.0;

[Property, Group("Look"), Range(0.01, 1), Title("Sensitivity (deg per count)")] float Sensitivity = 0.2;
[Property, Group("Look"), Range(40, 120), Title("Field of view (deg)")] float FieldOfView = 75.0;

[Property, Group("Force gun"), Range(0, 2000), Title("Push (in/s)")] float PushSpeed = 354.0;
[Property, Group("Force gun"), Range(0, 10), Title("Charged push multiplier")] float ChargeBonus = 2.5;
[Property, Group("Force gun"), Range(0, 5000), Title("Range (in)")] float PushRange = 1181.0;
[Property, Group("Force gun"), Range(0, 3), Title("Cooldown (s)")] float FireCooldown = 0.35;
[Property, Group("Force gun"), Range(0, 3000), Title("Player knockback (in/s)")] float KnockSpeed = 700.0;
[Property, Group("Force gun"), Range(0, 1000), Title("Player knock-up (in/s)")] float KnockLift = 220.0;
[Property, Group("Force gun"), Range(0, 10), Title("Knockback friction")] float KnockFriction = 2.5;

// predicted on the owner's client: view, movement, our own knockback bookkeeping, respawns and the force gun
[State, Predicted] float Yaw;          // degrees around Z
[State, Predicted] float Pitch;        // degrees, positive = up
[State, Predicted(Tolerance = 96)] vec3 Feet;   // feet position this tick (the host's wins if we drift > 96 in away)
[State, Predicted] vec3 PrevFeet;      // and last tick (the camera interpolates between them every frame)
[State, Predicted] float VelZ;
[State, Predicted] bool Grounded;
[State, Predicted] bool Spawned;
[State, Predicted] float CooldownLeft;
[State, Predicted] float Charge;       // 0..1 while the right mouse button is held
[State, Predicted] bool FirePending;   // a force gun ray is in flight (answered next tick)
[State, Predicted] vec3 FireDir;
[State, Predicted] float FireCharge;
[State, Predicted] float HitTime;      // iTime of the last hit (HUD hitmarker)
[State, Predicted] vec3 Knock;         // horizontal knockback velocity (in/s), decays with friction
[State, Predicted] int AppliedTick;    // last PendingTick applied (each knock once, on whichever machine simulates us)
[State, Predicted] int SeenRound;
// host-authoritative: written by the host or by other players
[State] int Score;
[State] bool Connected;     // set by the host (clients only know their own input)
[State] vec3 PendingKnock;  // written by whoever hit us: applied once on our own tick (no write races)
[State] int PendingTick;    // tick the pending knock was written
[State] uint LastHitBy;     // slot + 1 of who hit us last (a point for them if we fall off soon after)
[State] float LastHitTime;

// Query slots: three per player, read one tick after they're issued.
uint qGround() { return uint(Slot) * 3u + 0u; }
uint qWall()   { return uint(Slot) * 3u + 1u; }
uint qFire()   { return uint(Slot) * 3u + 2u; }

void spawn()
{
    float a = float(Slot) * 45.0 + 20.0;
    Feet = vec3(cos(radians(a)), sin(radians(a)), 0.0) * SpawnRadius;
    PrevFeet = Feet;
    Yaw = a + 180.0;          // face the centre
    Pitch = -10.0;
    VelZ = 0.0;
    Grounded = false;
    Spawned = true;
}

void OnFixedUpdate()
{
    SG_Input inp = sgInput(Slot);
    // the host knows every player's input; a client only its own, so it trusts the replicated flag for the others
    if (!poIsClient()) Connected = inp.connected;
    else if (Slot == iPlayer) Connected = true;
    if (!Connected || Body == SG_NONE) {
        if (Spawned && Body != SG_NONE && !poIsClient())   // park the avatar under the world while its slot is empty
            sgSetKinematicTargetSbox(Body, vec3(float(Slot) * 80.0 - 280.0, 0.0, -2000.0), vec4(0.0, 0.0, 0.0, 1.0));
        Spawned = false;
        sgSetEntityVisible(EntityId, false);
        return;
    }
    // other players on a client: the host simulates them; we show the replicated state and bodies
    if (poIsClient() && Slot != iPlayer) { sgSetEntityVisible(EntityId, true); return; }

    int round = poRound();
    if (round != SeenRound) { SeenRound = round; Score = 0; Spawned = false; }
    if (Spawned && Feet.z < KillHeight) {
        // knocked off: a point for whoever hit us in the last 5 seconds (during play)
        if (LastHitBy != 0u && iTime - LastHitTime < 5.0 && poPhase() == PO_PHASE_PLAY) {
            uint p = poFindPlayer(int(LastHitBy) - 1);
            if (p != SG_NONE) PushoverPlayer_Set_Score(p, PushoverPlayer_Get_Score(p) + 1);
            if (poHasRound()) { PushoverRound_Set_LastScorer(0u, LastHitBy); PushoverRound_Set_LastScoreTime(0u, iTime); }
            sgSound2D(PO_SND_SCORE, 0.7, 1.2);
        }
        LastHitBy = 0u;
        Spawned = false;
    }
    if (!Spawned) { spawn(); Knock = vec3(0.0); }

    // a knock someone gave us since our last tick
    if (PendingTick > AppliedTick) {
        AppliedTick = PendingTick;
        Knock += vec3(PendingKnock.xy, 0.0);
        VelZ = max(VelZ, 0.0) + PendingKnock.z;
        Grounded = false;
    }
    sgSetEntityVisible(EntityId, Slot != iPlayer);   // first person: hide our own avatar

    // Other machines' players turn here from their networked input; ours turns every frame in OnUpdate.
    if (Slot != iPlayer) {
        Yaw -= inp.mouseDelta.x * Sensitivity;
        Pitch = clamp(Pitch + inp.mouseDelta.y * Sensitivity, -85.0, 85.0);
    }

    float dt = iTickDelta;
    float yaw = Yaw, pitch = Pitch;

    // walk: W/S forward/back, A/D left/right (s&box: X forward, Y left), Shift runs
    vec3 fwd = vec3(cos(radians(yaw)), sin(radians(yaw)), 0.0);
    vec3 left = vec3(-fwd.y, fwd.x, 0.0);
    vec2 wish = vec2(0.0);
    if (sgPlayerKey(Slot, 87) > 0.5 || sgPlayerKey(Slot, SG_KEY_UP) > 0.5) wish.x += 1.0;
    if (sgPlayerKey(Slot, 83) > 0.5 || sgPlayerKey(Slot, SG_KEY_DOWN) > 0.5) wish.x -= 1.0;
    if (sgPlayerKey(Slot, 65) > 0.5 || sgPlayerKey(Slot, SG_KEY_LEFT) > 0.5) wish.y += 1.0;
    if (sgPlayerKey(Slot, 68) > 0.5 || sgPlayerKey(Slot, SG_KEY_RIGHT) > 0.5) wish.y -= 1.0;
    float speed = sgPlayerKey(Slot, SG_KEY_SHIFT) > 0.5 ? RunSpeed : WalkSpeed;
    vec3 move = dot(wish, wish) > 0.0 ? normalize(wish.x * fwd + wish.y * left) * speed * dt : vec3(0.0);

    // walls: last tick's probe along the move stops us at static geometry
    SgRayHit wall = sgRaycastResultSbox(qWall());
    if (wall.hit && wall.body != SG_NONE && sgBodyType(wall.body) == SG_BODY_STATIC && wall.distance < 20.0 + length(move))
        move -= wall.normal * min(dot(move, wall.normal), 0.0);

    // ground: last tick's probe straight down from the capsule centre
    SgRayHit ground = sgRaycastResultSbox(qGround());
    float groundZ = ground.hit ? ground.point.z : -1e9;
    VelZ -= Gravity * dt;
    Grounded = ground.hit && Feet.z <= groundZ + 2.0 && VelZ <= 0.0;
    if (Grounded) {
        VelZ = 0.0;
        Feet.z = groundZ;
        if (sgPlayerKeyPressed(Slot, SG_KEY_SPACE) > 0.5) { VelZ = JumpSpeed; Grounded = false; }
    }
    PrevFeet = Feet;
    Feet += move + Knock * dt;
    Knock *= exp(-KnockFriction * (Grounded ? 1.0 : 0.25) * dt);
    Feet.z += VelZ * dt;
    if (ground.hit && Feet.z < groundZ && VelZ <= 0.0) { Feet.z = groundZ; VelZ = 0.0; }

    vec3 centre = Feet + vec3(0.0, 0.0, CentreHeight);
    sgSetKinematicTargetSbox(Body, centre, sgRotationAxisAngle(vec3(0.0, 0.0, 1.0), yaw));
    sgRaycastAtSbox(qGround(), centre, vec3(0.0, 0.0, -1.0), 120.0, Body);
    sgRaycastAtSbox(qWall(), centre, length(move) > 1e-4 ? normalize(move) : fwd, 80.0, Body);

    // force gun: left mouse pushes, hold right mouse first to charge
    CooldownLeft = max(CooldownLeft - dt, 0.0);
    Charge = sgPlayerKey(Slot, SG_MOUSE_RIGHT) > 0.5 ? min(Charge + dt * 0.8, 1.0) : 0.0;
    vec3 eye = Feet + vec3(0.0, 0.0, EyeHeight);
    vec3 aim = poLookDir(yaw, pitch);

    if (FirePending) {   // last tick's shot has been answered
        FirePending = false;
        SgRayHit hit = sgRaycastResultSbox(qFire());
        uint victim = (hit.hit && hit.body != SG_NONE) ? PushoverPlayer_Find(sgBodyEntity(hit.body)) : SG_NONE;
        if (victim != SG_NONE && victim != ComponentIndex) {
            // hit another player: shove them (they apply it on their own tick)
            float k = 1.0 + ChargeBonus * FireCharge;
            vec3 flat_ = normalize(vec3(FireDir.xy, 0.0) + vec3(1e-4, 0.0, 0.0));
            PushoverPlayer_Set_PendingKnock(victim, vec3(flat_.xy * KnockSpeed * k, KnockLift * k));
            PushoverPlayer_Set_PendingTick(victim, iTick);
            PushoverPlayer_Set_LastHitBy(victim, uint(Slot) + 1u);
            PushoverPlayer_Set_LastHitTime(victim, iTime);
            HitTime = iTime;
            sgSoundAt(PO_SND_HIT, sgSboxToWorld(hit.point), 1.0, 0.7);
        } else if (hit.hit && hit.body != SG_NONE && sgBodyType(hit.body) == SG_BODY_DYNAMIC) {
            float push = PushSpeed * (1.0 + ChargeBonus * FireCharge);
            sgApplyImpulseSbox(hit.body, FireDir * push * max(sgBodyMass(hit.body), 0.01), hit.point);
            uint crate = PushoverCrate_Find(sgBodyEntity(hit.body));
            if (crate != SG_NONE) PushoverCrate_Set_LastPusher(crate, uint(Slot) + 1u);
            HitTime = iTime;
            sgSoundAt(PO_SND_HIT, sgSboxToWorld(hit.point), 0.8, 0.9 + 0.2 * poRand(uint(iTick) * 31u + uint(Slot)));
        }
    }
    if (sgPlayerKeyPressed(Slot, SG_MOUSE_LEFT) > 0.5 && CooldownLeft <= 0.0) {
        sgRaycastAtSbox(qFire(), eye, aim, PushRange, Body);
        FirePending = true;
        FireDir = aim;
        FireCharge = Charge;
        CooldownLeft = FireCooldown;
        Charge = 0.0;
        sgSoundAt(PO_SND_FIRE, sgSboxToWorld(eye), 0.5, 1.0);
    }

    if (Slot == iPlayer) sgListener(sgSboxToWorld(eye), sgSboxDirToWorld(aim));
}

// This machine's player: turn with the mouse and drive the camera every rendered frame, so look stays smooth at any
// refresh rate. The position blends the last two ticks (one tick of latency, no stepping).
void OnUpdate()
{
    if (Slot != iPlayer || !Spawned || Body == SG_NONE) return;
    // Yaw/Pitch are [Predicted]: on a client the host's snapshots don't overwrite them, so the view stays ours
    Yaw -= iMouseDelta.x * Sensitivity;
    Pitch = clamp(Pitch + iMouseDelta.y * Sensitivity, -85.0, 85.0);
    float yaw = Yaw, pitch = Pitch;
    float alpha = iTickAlpha;   // the renderer draws physics bodies between ticks by the same amount
    vec3 eye = mix(PrevFeet, Feet, alpha) + vec3(0.0, 0.0, EyeHeight);
    sgSetCameraSbox(eye, sgRotationLookAt(poLookDir(yaw, pitch)), FieldOfView, 2.0, 40000.0);
}
