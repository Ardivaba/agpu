//@ title "Citizen Controller"
//@ category "Player"
//@ icon "directions_walk"
//@ description "A third-person citizen: walk, run, crouch, jump, mouse look, animated with the citizen's clips on the GPU, ragdolls on a hard landing (or R). Put it on a citizen with a SkinnedModelRenderer, a CapsuleCollider and a kinematic Rigidbody."
// s&box units: inches, X forward, Y left, Z up. Everything runs on the GPU: movement on a kinematic capsule, animation
// picked from the citizen's locomotion clips and played by the GPU animation module, ragdolls by GPU physics.

#include "citizen_clips.glsl"

[Property, Owner, Range(0, 7), Title("Player slot")] int Slot = 0;

[Property, Group("Movement"), Range(0, 600), Title("Walk speed (in/s)")] float WalkSpeed = 110.0;
[Property, Group("Movement"), Range(0, 800), Title("Run speed (in/s)")] float RunSpeed = 260.0;
[Property, Group("Movement"), Range(0, 400), Title("Crouch speed (in/s)")] float CrouchSpeed = 80.0;
[Property, Group("Movement"), Range(0, 1000), Title("Jump speed (in/s)")] float JumpSpeed = 300.0;
[Property, Group("Movement"), Range(0, 3000), Title("Gravity (in/s²)")] float Gravity = 800.0;
[Property, Group("Movement"), Range(1, 30)] float Acceleration = 10.0;
[Property, Group("Movement"), Title("Capsule centre height (in)")] float CentreHeight = 36.0;
[Property, Group("Movement"), Title("Capsule radius (in)")] float Radius = 15.0;
[Property, Group("Movement"), Range(0, 40), Title("Step height (in)")] float StepHeight = 18.0;

[Property, Group("Camera"), Range(0.01, 1), Title("Sensitivity (deg per count)")] float Sensitivity = 0.15;
[Property, Group("Camera"), Range(40, 120), Title("Field of view (deg)")] float FieldOfView = 75.0;
[Property, Group("Camera"), Range(0, 400), Title("Distance (in)")] float CameraDistance = 130.0;
[Property, Group("Camera"), Title("Eye height (in)")] float EyeHeight = 64.0;

[Property, Group("Animation"), Title("Walk clip speed (in/s)")] float WalkClipSpeed = 90.0;
[Property, Group("Animation"), Title("Run clip speed (in/s)")] float RunClipSpeed = 240.0;
[Property, Group("Animation"), Title("Crouch clip speed (in/s)")] float CrouchClipSpeed = 60.0;
[Property, Group("Animation"), Range(0, 1), Title("Crossfade (s)")] float Fade = 0.2;

[Property, Group("Ragdoll"), Title("Landing speed that ragdolls (in/s)")] float RagdollLandingSpeed = 1100.0;
[Property, Group("Ragdoll"), Range(0.5, 10), Title("Time on the floor (s)")] float RagdollTime = 3.0;

[State, Predicted(Tolerance = 64)] vec3 Feet;   // the owner's client predicts its own movement and view; the host
                                                // corrects it when it is far off (spawning, a client joining)
[State, Predicted] vec3 PrevFeet;
[State, Predicted] vec3 Velocity;
[State, Predicted] float Yaw;       // degrees around Z
[State, Predicted] float Pitch;     // degrees, positive = up
[State, Predicted] bool Grounded;
[State] float AirTime;
[State] float LandLeft;             // the landing clip is playing
[State] bool Crouched;
[State] bool FirstPerson;
[State] bool Ragdolled;
[State] float RagdollLeft;
[State] bool Started;
[State] bool Connected;             // the host's word on whether this slot has a player
[State] bool Spawned;
[State] vec3 Spawn;                 // where the citizen was placed in the scene

const uint WALK[8]   = uint[](CLIP_WALK_N, CLIP_WALK_NE, CLIP_WALK_E, CLIP_WALK_SE, CLIP_WALK_S, CLIP_WALK_SW, CLIP_WALK_W, CLIP_WALK_NW);
const uint RUN[8]    = uint[](CLIP_RUN_N, CLIP_RUN_NE, CLIP_RUN_E, CLIP_RUN_SE, CLIP_RUN_S, CLIP_RUN_SW, CLIP_RUN_W, CLIP_RUN_NW);
const uint CROUCH[8] = uint[](CLIP_CROUCH_WALK_N, CLIP_CROUCH_WALK_NE, CLIP_CROUCH_WALK_E, CLIP_CROUCH_WALK_SE,
                              CLIP_CROUCH_WALK_S, CLIP_CROUCH_WALK_SW, CLIP_CROUCH_WALK_W, CLIP_CROUCH_WALK_NW);

uint qGround() { return 96u + uint(Slot); }
uint qWall(int k) { return 104u + uint(k) * 8u + uint(Slot); }   // k 0 = knees (above the step height), 1 = head
float wallHeight(int k) { return k == 0 ? StepHeight + Radius : CentreHeight * 2.0 - Radius; }
uint skinSlot() { return sgEntitySlot(EntityId); }
vec3 forwardOf(float yaw) { return vec3(cos(radians(yaw)), sin(radians(yaw)), 0.0); }
vec3 aimOf(float yaw, float pitch) { float y = radians(yaw), p = radians(pitch); return vec3(cos(p) * cos(y), cos(p) * sin(y), sin(p)); }

// Crossfade to a clip unless it is already playing. The playing clip comes from the GPU animation state, not from
// a component field, so a client animates other players' citizens from their replicated movement too.
void play(uint clip, float speed, bool loop)
{
    if (sgAnimClip(skinSlot()) != clip) sgAnimPlay(skinSlot(), clip, speed, loop, Fade);
}

// The 8-way sector of a local move direction: 0 n (forward), 1 ne, 2 e (right), 3 se, 4 s, 5 sw, 6 w (left), 7 nw.
int sector(vec2 localForwardRight)
{
    float a = degrees(atan(localForwardRight.y, localForwardRight.x));   // 0 = forward, +90 = right
    return int(mod(round(a / 45.0), 8.0));
}

void pickAnimation(float dt)
{
    vec3 fwd = forwardOf(Yaw);
    vec3 right = vec3(fwd.y, -fwd.x, 0.0);
    vec2 v = vec2(dot(Velocity, fwd), dot(Velocity, right));
    float speed = length(v);

    if (!Grounded) {
        if (Velocity.z > 0.0 && AirTime < 0.3) play(CLIP_JUMP_START, 1.0, false);
        else play(Velocity.z < -500.0 ? CLIP_FALL : CLIP_JUMP_LOOP, 1.0, true);
        return;
    }
    if (LandLeft > 0.0) { play(CLIP_JUMP_LAND, 1.0, false); return; }
    if (speed < 12.0) { play(Crouched ? CLIP_CROUCH_IDLE : CLIP_IDLE, 1.0, true); return; }

    int s = sector(v);
    if (Crouched) play(CROUCH[s], clamp(speed / CrouchClipSpeed, 0.6, 1.8), true);
    else if (speed > (WalkSpeed + RunSpeed) * 0.5) play(RUN[s], clamp(speed / RunClipSpeed, 0.6, 1.8), true);
    else play(WALK[s], clamp(speed / WalkClipSpeed, 0.6, 1.8), true);
}

void OnStart()
{
    Spawn = Position;
    Feet = Position;
    PrevFeet = Feet;
    vec3 f = sgForward(Rotation);
    Yaw = degrees(atan(f.y, f.x));
    Pitch = -10.0;
    Started = true;
}

void spawn()
{
    Feet = Spawn;
    PrevFeet = Feet;
    Velocity = vec3(0.0);
    Grounded = false;
    Ragdolled = false;
    if (Body != SG_NONE) sgSetTransformSbox(Body, Feet + vec3(0.0, 0.0, CentreHeight), sgRotationAxisAngle(vec3(0.0, 0.0, 1.0), Yaw));
    Spawned = true;
}

void OnFixedUpdate()
{
    float dt = iTickDelta;
    SG_Input inp = sgInput(Slot);
    bool client = iNetRole == 2;

    // multiplayer: one citizen per player slot. The host knows every player's input; a client only its own, so it
    // trusts the replicated flag for the others. Slot 0 is the host (or the only player) and is always there.
    if (!client) Connected = inp.connected || Slot == 0;
    else if (Slot == iPlayer) Connected = true;
    if (!Connected) {
        if (Spawned && Body != SG_NONE && !client)   // park the empty slot's capsule under the world
            sgSetKinematicTargetSbox(Body, Spawn - vec3(0.0, 0.0, 4000.0), vec4(0.0, 0.0, 0.0, 1.0));
        Spawned = false;
        sgSetEntityVisible(EntityId, false);
        return;
    }
    // other players on a client: the host simulates them; animate them from their replicated movement
    // other players on a client: the host simulates them and sends where they are 20 times a second. In between,
    // keep them going the way they were (the next snapshot corrects it), so they move every tick instead of in steps.
    if (client && Slot != iPlayer) {
        sgSetEntityVisible(EntityId, true);
        if (!Ragdolled) {
            Feet += Velocity * dt;
            if (Body != SG_NONE) sgSetKinematicTargetSbox(Body, Feet + vec3(0.0, 0.0, CentreHeight), sgRotationAxisAngle(vec3(0.0, 0.0, 1.0), Yaw));
            pickAnimation(dt);
        }
        return;
    }
    if (!Spawned) spawn();
    if (Slot != iPlayer) {
        sgSetEntityVisible(EntityId, true);
        Yaw -= inp.mouseDelta.x * Sensitivity;   // other machines' players turn from their networked mouse input
        Pitch = clamp(Pitch + inp.mouseDelta.y * Sensitivity, -80.0, 80.0);
    }

    // ragdoll: lie there for a while, then get back up where the body ended up. While ragdolled the capsule ignores
    // its own ragdoll and Position follows the pelvis, so the ground under the pelvis is where the citizen stands up.
    if (Ragdolled) {
        RagdollLeft -= dt;
        if (Body != SG_NONE) sgRaycastAtSbox(qGround(), Position + vec3(0.0, 0.0, 48.0), vec3(0.0, 0.0, -1.0), 160.0, Body);
        if (RagdollLeft <= 0.0) {
            SgRayHit g = sgRaycastResultSbox(qGround());
            Ragdolled = false;
            Feet = vec3(Position.xy, g.hit ? g.point.z : Position.z - 8.0);
            PrevFeet = Feet;
            Velocity = vec3(0.0);
            vec4 facing = sgRotationAxisAngle(vec3(0.0, 0.0, 1.0), Yaw);
            if (Body != SG_NONE) sgSetTransformSbox(Body, Feet + vec3(0.0, 0.0, CentreHeight), facing);
            sgRagdollStop(skinSlot(), 0.4);
            sgAnimPlay(skinSlot(), Crouched ? CLIP_CROUCH_IDLE : CLIP_IDLE, 1.0, true, Fade);
        }
        return;
    }
    if (sgPlayerKeyPressed(Slot, 82) > 0.5) {   // R: go limp on purpose
        Ragdolled = true;
        RagdollLeft = RagdollTime;
        sgRagdollStartSbox(skinSlot(), Velocity * 0.1 + vec3(0.0, 0.0, 50.0));
        return;
    }

    // walk (W/S/A/D relative to the view), Shift runs, Ctrl crouches, Space jumps, V toggles first person
    vec3 fwd = forwardOf(Yaw);
    vec3 left = vec3(-fwd.y, fwd.x, 0.0);
    vec2 wish = vec2(0.0);
    if (sgPlayerKey(Slot, 87) > 0.5) wish.x += 1.0;
    if (sgPlayerKey(Slot, 83) > 0.5) wish.x -= 1.0;
    if (sgPlayerKey(Slot, 65) > 0.5) wish.y += 1.0;
    if (sgPlayerKey(Slot, 68) > 0.5) wish.y -= 1.0;
    Crouched = sgPlayerKey(Slot, SG_KEY_CTRL) > 0.5;
    if (sgPlayerKeyPressed(Slot, 86) > 0.5) FirstPerson = !FirstPerson;
    float speed = Crouched ? CrouchSpeed : (sgPlayerKey(Slot, SG_KEY_SHIFT) > 0.5 ? RunSpeed : WalkSpeed);
    vec3 target = dot(wish, wish) > 0.0 ? normalize(wish.x * fwd + wish.y * left) * speed : vec3(0.0);
    float k = 1.0 - exp(-Acceleration * dt * (Grounded ? 1.0 : 0.3));
    Velocity.xy = mix(Velocity.xy, target.xy, k);

    // ground: last tick's probe straight down from the capsule centre
    SgRayHit ground = sgRaycastResultSbox(qGround());
    // only step up onto things lower than the step height: anything taller is a wall the casts below deal with
    if (ground.hit && ground.point.z > Feet.z + StepHeight) { if (Grounded) ground.point.z = Feet.z; else ground.hit = false; }
    float groundZ = ground.hit ? ground.point.z : Position.z - 1e6;
    bool wasGrounded = Grounded;
    float landingSpeed = -Velocity.z;
    Velocity.z -= Gravity * dt;
    Grounded = ground.hit && Feet.z <= groundZ + 2.0 && Velocity.z <= 0.0;
    if (Grounded) {
        if (!wasGrounded && AirTime > 0.2) {
            LandLeft = 0.25;
            if (landingSpeed > RagdollLandingSpeed) {   // a hard landing knocks the citizen out
                Ragdolled = true;
                RagdollLeft = RagdollTime;
                sgRagdollStartSbox(skinSlot(), vec3(Velocity.xy, -landingSpeed) * 0.05);
                return;
            }
        }
        Velocity.z = 0.0;
        Feet.z = groundZ;
        AirTime = 0.0;
        if (sgPlayerKeyPressed(Slot, SG_KEY_SPACE) > 0.5 && !Crouched) { Velocity.z = JumpSpeed; Grounded = false; }
    } else {
        AirTime += dt;
    }
    LandLeft = max(LandLeft - dt, 0.0);

    // walls: last tick's sphere casts along the move (static and kinematic bodies block; dynamic ones get pushed)
    for (int k = 0; k < 2; k++) {
        SgRayHit wall = sgRaycastResultSbox(qWall(k));
        if (!wall.hit || sgBodyType(wall.body) == SG_BODY_DYNAMIC) continue;
        vec3 n = normalize(vec3(wall.normal.xy, 0.0) + vec3(1e-6, 0.0, 0.0));
        float into = -dot(Velocity.xy, n.xy);
        if (into <= 0.0) continue;
        // room left: the cast's free distance, minus how far the citizen moved towards the wall since it was sent
        float room = max(wall.distance - max(-dot(Feet.xy - PrevFeet.xy, n.xy), 0.0) - 0.5, 0.0);
        float allowed = room / dt;
        if (into > allowed) Velocity.xy += n.xy * (into - allowed);
    }

    PrevFeet = Feet;
    Feet += Velocity * dt;
    if (ground.hit && Feet.z < groundZ && Velocity.z <= 0.0) { Feet.z = groundZ; Velocity.z = 0.0; }

    // face the view direction (the 8-way clips handle strafing and backpedalling)
    vec4 facing = sgRotationAxisAngle(vec3(0.0, 0.0, 1.0), Yaw);
    vec3 centre = Feet + vec3(0.0, 0.0, CentreHeight);
    if (Body != SG_NONE) {
        sgSetKinematicTargetSbox(Body, centre, facing);
        sgRaycastAtSbox(qGround(), centre, vec3(0.0, 0.0, -1.0), CentreHeight + 60.0, Body);
        float moveLen = length(Velocity.xy) * dt;
        vec3 moveDir = moveLen > 1e-4 ? vec3(Velocity.xy / (moveLen / dt), 0.0) : forwardOf(Yaw);
        for (int k = 0; k < 2; k++)
            sgSphereCastAtSbox(qWall(k), Feet + vec3(0.0, 0.0, wallHeight(k)), moveDir, moveLen * 3.0 + 8.0, Radius - 1.0, Body);
    } else {
        Position = Feet;
        Rotation = facing;
    }

    pickAnimation(dt);
}

// This machine's citizen: mouse look and the camera every rendered frame (smooth at any refresh rate).
void OnUpdate()
{
    if (Slot != iPlayer || !Started) return;
    Yaw -= iMouseDelta.x * Sensitivity;
    Pitch = clamp(Pitch + iMouseDelta.y * Sensitivity, -80.0, 80.0);

    vec3 aim = aimOf(Yaw, Pitch);
    vec3 focus;
    if (Ragdolled) {
        // follow the ragdoll (Position tracks its pelvis)
        focus = Position + vec3(0.0, 0.0, 24.0);
    } else {
        // between the last two ticks, by the same amount the renderer blends the citizen's body
        focus = mix(PrevFeet, Feet, iTickAlpha) + vec3(0.0, 0.0, Crouched ? EyeHeight * 0.65 : EyeHeight);
    }
    bool fp = FirstPerson && !Ragdolled;
    sgSetEntityVisible(EntityId, !fp);
    vec3 right = vec3(aim.y, -aim.x, 0.0);
    vec3 eye = fp ? focus : focus - aim * CameraDistance + normalize(right + vec3(1e-4)) * 18.0;
    sgSetCameraSbox(eye, sgRotationLookAt(aim), FieldOfView, 2.0, 40000.0);
}
