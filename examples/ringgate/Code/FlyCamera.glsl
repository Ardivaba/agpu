//@ title "Fly Camera"
//@ category "Ringgate"
//@ icon "flight"
//@ description "A free camera for big spaces: mouse looks (about the camera's own axes), W A S D fly, Space / Ctrl up and down, Q / E roll, Shift five times faster. Speed grows with the distance to the nearest thing, so it walks over a ring's land and crosses a star system in seconds. Inside a ring it levels itself to the ring's up and turns with it. Keys 1-9 jump to the View Points. With a Starfighter in the scene the camera is free only after Tab (then 1-9 jump to the View Points; in the ship 1 and 2 pick its weapons); Tab gives the view back to the ship."

#include "rg_common.glsl"
#include "rg_scene.glsl"
#include "wormhole.glsl"
#include "rg_throat.glsl"

[Property, Title("Slowest (in/s)")] float MinSpeed = 400.0;
[Property, Range(0, 2), Title("Speed per distance (1/s)")] float SpeedPerDistance = 0.25;
[Property, Range(1, 20), Title("Shift multiplier")] float FastMultiplier = 5.0;
[Property, Range(0.01, 1), Title("Sensitivity (deg per count)")] float Sensitivity = 0.12;
[Property, Range(30, 120), Title("Field of view (deg)")] float FieldOfView = 75.0;
[Property, Range(0, 9), Title("Start at view point")] int StartView = 0;

[State] vec3 Eye;
[State] vec4 Look;           // quaternion: forward X, left Y, up Z
[State] float Speed;
[State] bool Free;           // this camera has the view (else a Starfighter has it)
[State] uint Throat;         // in a wormhole mouth's sphere: that mouth (its side is l > 0), its exit, (l, n), and the
[State] uint ThroatExit;     // camera's forward and up as wormhole-space vectors (carried through the throat)
[State] float TL;
[State] vec3 TN;
[State] vec3 TF;
[State] vec3 TU;

bool jumpTo(int key)
{
    for (uint i = 0u; i < ViewPoint_Count(); i++) {
        uint e = ViewPoint_Get_Entity(i);
        if (ViewPoint_Get_Key(i) == key && ViewPoint_Get_Enabled(i)) {
            Eye = sgEntityPosition(e);
            Look = sgEntityRotation(e);
            Throat = 0u;
            return true;
        }
    }
    return false;
}

void OnStart()
{
    Eye = Position;
    Look = Rotation;
    Free = Starfighter_Count() == 0u;
    if (StartView > 0 && jumpTo(StartView)) Free = true;
}

// Inside a ring: which way its up is, its axis, its centre and how fast it turns
bool inRing(vec3 p, out vec3 up, out vec3 axis, out vec3 centre, out float spin)
{
    bool found = false;
    float best = 1e30;
    up = vec3(0.0, 0.0, 1.0);
    axis = vec3(0.0, 1.0, 0.0);
    centre = vec3(0.0);
    spin = 0.0;
    for (uint i = 0u; i < Ringworld_Count(); i++) {
        RgRing r = rgRing(i);
        if (r.unrolled) continue;                 // (laid out flat: nothing to level to)
        vec3 l = rgQuatRotate(rgQuatConj(r.q), p - r.C);
        float rr = length(l.xz);
        float R = RG_RING_R_IN * r.s;
        float dAx = max(abs(l.y) - RG_RING_HALF_W_IN * r.s, 0.0);
        float d = length(vec2(dAx, R - rr));
        if (rr < R && rr > 0.4 * R && dAx < 2.0 * RG_RING_HALF_W_IN * r.s && d < best) {
            best = d;
            found = true;
            up = rgQuatRotate(r.q, vec3(-l.x, 0.0, -l.z) / max(rr, 1.0));
            axis = r.A;
            centre = r.C;
            spin = r.spin;
        }
    }
    return found;
}

void OnUpdate()
{
    float dt = min(iTimeDelta, 0.1);
    // (a dev camera for one machine: a client in a multiplayer game leaves the view to its player)
    if (iNetRole == 2) { Free = false; return; }
    gView = rgLocalView();
    bool ship = Starfighter_Count() > 0u;
    uint mine = rgLocalShip();
    // (with a ship, keys 1-9 are the View Points only once Tab has freed the camera: in the ship 1 and 2 pick the weapons)
    if (!ship || Free) for (int k = 1; k <= 9; k++) if (sgKeyPressed(48 + k) > 0.5 && jumpTo(k)) Free = true;
    if (ship && sgKeyPressed(9) > 0.5) {
        // Tab: free the camera where the ship's view is, or give the view back to the ship
        Free = !Free;
        if (Free) {
            Eye = mine != SG_NONE ? Starfighter_Get_Cam(mine)[0].xyz : Eye;
            Look = mine != SG_NONE ? Starfighter_Get_Cam(mine)[1] : Look;
            Throat = 0u;
        }
    }
    if (!ship) Free = true;
    if (!Free) return;
    // in a throat the camera's frame is its wormhole-space one, seen from where it is
    vec4 rot = Throat != 0u ? rgQuatLook(rgRepToWorld(Throat, ThroatExit, TF, TL, TN), rgRepToWorld(Throat, ThroatExit, TU, TL, TN))
                            : normalize(Look);
    float sens = radians(Sensitivity);
    float rolling = sgKey(69) - sgKey(81);
    rot = rgQuatMul(rot, rgQuatAxisAngle(vec3(0.0, 0.0, 1.0), -iMouseDelta.x * sens));
    rot = rgQuatMul(rot, rgQuatAxisAngle(vec3(0.0, 1.0, 0.0), -iMouseDelta.y * sens));
    rot = rgQuatMul(rot, rgQuatAxisAngle(vec3(1.0, 0.0, 0.0), rolling * radians(70.0) * dt));
    vec3 f = rgQuatRotate(rot, vec3(1.0, 0.0, 0.0));
    vec3 l = rgQuatRotate(rot, vec3(0.0, 1.0, 0.0));
    vec3 u = rgQuatRotate(rot, vec3(0.0, 0.0, 1.0));

    Speed = max(rgNearestSurface(Eye) * SpeedPerDistance, MinSpeed) * (sgKeyDown(SG_KEY_SHIFT) ? FastMultiplier : 1.0);
    vec3 move = f * (sgKey(87) - sgKey(83)) + l * (sgKey(65) - sgKey(68)) + u * (sgKey(SG_KEY_SPACE) - sgKey(SG_KEY_CTRL));
    vec3 step = dot(move, move) > 0.0 ? normalize(move) * Speed * dt : vec3(0.0);
    if (Throat != 0u) {
        // through the wormhole's own space, carrying the frame; out of a mouth, back into the scene there
        vec3 tf = rgWorldToRep(Throat, ThroatExit, f, TL, TN);
        vec3 tu = rgWorldToRep(Throat, ThroatExit, u, TL, TN);
        vec3 tv = vec3(0.0);
        vec3 dX = rgWorldToRep(Throat, ThroatExit, step, TL, TN) / RG_UNIT;
        wMoveThrough(TL, TN, tf, tu, tv, dX, 4);
        TF = normalize(tf);
        TU = normalize(tu - dot(tu, TF) * TF);
        Eye = rgThroatPoint(Throat, ThroatExit, TL, TN);
        rot = rgQuatLook(rgRepToWorld(Throat, ThroatExit, TF, TL, TN), rgRepToWorld(Throat, ThroatExit, TU, TL, TN));
        if (abs(TL) > L_ESC) Throat = 0u;
    } else {
        Eye += step;
        if (rgEnterThroat(Eye, Throat, ThroatExit, TL, TN)) {
            TF = rgWorldToRep(Throat, ThroatExit, rgQuatRotate(rot, vec3(1.0, 0.0, 0.0)), TL, TN);
            TU = rgWorldToRep(Throat, ThroatExit, rgQuatRotate(rot, vec3(0.0, 0.0, 1.0)), TL, TN);
        }
    }

    vec3 ringUp, ringAxis, ringCentre;
    float ringSpin;
    if (Throat == 0u && inRing(Eye, ringUp, ringAxis, ringCentre, ringSpin)) {
        // level to the ring's up (unless rolling by hand), and turn with it as its air would carry you
        if (abs(rolling) < 0.5) {
            vec3 w = ringUp - f * dot(ringUp, f);
            if (dot(w, w) > 1e-6) {
                w = normalize(w);
                float ang = atan(dot(cross(u, w), f), dot(u, w));
                rot = rgQuatMul(rot, rgQuatAxisAngle(vec3(1.0, 0.0, 0.0), ang * min(dt * 3.0, 1.0)));
            }
        }
        if (ringSpin > 0.0) {
            vec4 turn = rgQuatAxisAngle(ringAxis, ringSpin * dt);
            Eye = ringCentre + rgQuatRotate(turn, Eye - ringCentre);
            rot = rgQuatMul(turn, rot);
        }
    }
    Look = normalize(rot);
    Position = Eye;
    Rotation = Look;
    sgSetCameraSbox(Eye, Look, FieldOfView, 4.0, 4.0e8);
}
