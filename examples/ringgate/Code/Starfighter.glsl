//@ title "Starfighter"
//@ category "Ringgate"
//@ icon "rocket_launch"
//@ order 5
//@ description "Ringgate's starfighter and its pilot. You start on foot on the Start Ring beside the ship. On foot: mouse looks, W A S D walk, Shift runs, Space jumps (hold: jetpack), F by the ship gets in. Flying: mouse pitches (inverted) and rolls, A / D yaw, Q / E roll, W / S thrust, Space / Ctrl up / down, Shift afterburner, C cockpit or chase view, F low over a ring's land sets down and gets out. Fly through a Wormhole Mouth to its Exit. Backspace starts again. The GameObject follows the ship."

// The ship flies as in Ringgate (from Wormhole Between Stars): velocity is a vector in space, thrust pushes along the
// ship's axes, a light flight assist brings it to rest, turning has inertia, and its speed follows the room around it
// (slow by a ring's ground, fast across a system). In a wormhole mouth's sphere it moves in the wormhole's own
// coordinates (l, n) with its frame carried by parallel transport, so flying through the throat is seamless. On foot
// you walk as in Ring World, on the flat strip the ring is bent from (its baked data), so the ring's turning carries you.
// Ringgate's units: 1 = 10 m = 393.7 in; ship space is x right, y up, z forward (the fighter is about 1.5 long).

#include "rg_common.glsl"
#include "wormhole.glsl"
#include "rg_scene.glsl"
#include "rg_hud.glsl"
#include "rg_throat.glsl"

[Property, Title("Ship meshes")] DataTexture Meshes = "Assets/ringdata/ships.bin";
[Property, Title("Start ring")] Entity StartRing;
[Property, Title("Start (metres along the ring)")] float StartAlong = 1000.0;
[Property, Title("Start flying at (optional)")] Entity StartFlyingAt;
[Property, Range(0.01, 1), Title("Sensitivity (deg per count)")] float Sensitivity = 0.12;
// [Owner]: the player slot this ship and pilot belong to (0 = the host, or the only player). One Starfighter per slot;
// a slot nobody plays is parked out of sight. On its player's client the [Predicted] fields are simulated there from
// its own input and kept over the host's snapshots; every other machine shows what the host simulates.
[Property, Owner, Range(0, 7), Title("Player slot")] int Slot = 0;

[State] bool Connected;                   // someone plays this slot (the host's word)
[State, Predicted] float Clock;           // the game's clock (rg_view.glsl): the host's, followed by each client
[State, Predicted] vec4 View[4];          // this player's view (U; rg_view.glsl): (kind, theta, u, spin), u0, e1, e2
[State, Predicted] uint ViewTarget;       // and the ring or planet it lays out
[State, Predicted] int Mode;              // 0 to start, 1 flying, 2 on foot
[State, Predicted] float ModeTime;
[State, Predicted] vec3 ShipPos;          // inches (in space; in a throat, worked out from the wormhole coordinates)
[State, Predicted] vec3 ShipFwd;
[State, Predicted] vec3 ShipUp;
[State, Predicted] vec3 ShipVel;          // units per second
[State, Predicted] uint Throat;           // in a mouth's sphere: that mouth (its side is l > 0), else 0
[State, Predicted] uint ThroatExit;       // and its exit (the l < 0 side)
[State, Predicted] float TL;
[State, Predicted] vec3 TN;
[State, Predicted] vec3 TF;
[State, Predicted] vec3 TU;
[State, Predicted] vec3 TV;
[State, Predicted] vec3 Turn;             // yaw, pitch, roll rates
[State, Predicted] vec2 Spool;            // main engines, lift jets
[State, Predicted] vec2 MouseRate;
[State, Predicted] vec3 AngAccel;
[State, Predicted] vec3 CamLag;
[State, Predicted] vec3 CamLagV;
[State, Predicted] vec3 HeadPos;
[State, Predicted] vec3 HeadV;
[State, Predicted] float Blend;           // 0 cockpit, 1 chase
[State, Predicted] float Room;            // units of room around the ship
[State, Predicted] uint ParkRing;         // the ring the ship stands on (entity), and where: x, height, along (metres), yaw
[State, Predicted] vec4 Park;
[State, Predicted] bool ParkPlanet;       // the ship stands on a Terrain Planet (ParkRing is that planet): Park.xyz in its
[State, Predicted] vec3 ParkNose;         // frame (metres), ParkNose which way its nose points there
[State, Predicted] bool FootPlanet;       // on foot on a Terrain Planet (FootRing is that planet): Feet in its frame
[State, Predicted] vec3 Heading;          // (metres), Heading the way you face along its ground, YawPitch.y your pitch
[State, Predicted] uint FootRing;         // on foot: the ring, your feet (x, height, along; metres), on the ground
[State, Predicted] vec3 Feet;
[State, Predicted] bool OnGround;
[State, Predicted] vec3 FootVel;
[State, Predicted] vec2 YawPitch;
[State, Predicted] vec2 Gait;            // metres walked, jetpack on (the pilot's gait)
[State, Predicted] vec4 Travel;           // fast travel: on, when it began, how long it takes, where along you were
[State, Predicted] vec4 TravelFrom;       // from (ring space at your foot then, metres), how high the hop
[State, Predicted] vec3 TravelTo;
[State, Predicted] vec4 Prev[4];          // the last tick's ShipPos, ShipFwd, ShipUp, Feet (frames go between the two)
[State, Predicted] float GLoad;
[State, Predicted] vec3 LightShip;        // towards the light, in ship space; its colour
[State, Predicted] vec3 LightCol;
[State, Predicted] int UnrollPrompt;      // 1 U UNROLL, 2 U ROLL UP
[State, Predicted] int Prompt;            // at the bottom of the view: 0 nothing, 1 F: LAND, 2 DESCEND, 3 F: BOARD
[State, Predicted] vec4 Hud[7];           // the HUD (HudF ... below)
[State] float StateTime;                  // the clock the ship's and pilot's state is at (it is carried on from there)
[Local] float LocalNow;                   // another machine's player: this machine's clock for it, smooth
[Local] vec4 Track[8];                    // and where it was shown the last two ticks: ShipPos, ShipFwd, ShipUp, Feet
[State] vec4 Cam[5];                      // this machine's camera, each frame (CamEye ... below)
[State] vec4 Av[3];                       // where this machine shows the pilot, each frame (AvPos ... below)

#define HudF Hud[0].xyz           // the ship's axes against the ground (near a ring) or the system's axes
#define HudU Hud[1].xyz
#define HudR Hud[2].xyz
#define HudVel Hud[3].xyz         // velocity in ship space (units per second)
#define HudMouth Hud[4]           // the nearest wormhole mouth in ship space, its distance (units)
#define HudRing Hud[5]            // the nearest ring's band in ship space, its distance (units)
#define HudThroat Hud[6].xy       // how far the throat is (units), 1 by Gargantua
#define CamEye Cam[0].xyz         // the camera (inches), its rotation, the eye in ship space (units), fov
#define CamFov Cam[0].w
#define CamRot Cam[1]
#define CamLocal Cam[2].xyz
#define CamShipF Cam[3].xyz       // the ship's forward and up as the camera sees them (carried through a throat to it)
#define CamShipU Cam[4].xyz
#define PrevShipPos Prev[0].xyz
#define PrevShipFwd Prev[1].xyz
#define PrevShipUp Prev[2].xyz
#define PrevFeet Prev[3].xyz
#define AvPos Av[0].xyz           // the pilot's feet in the scene (inches), up, facing; gait phase, speed, jetpack
#define AvUp Av[1].xyz
#define AvFwd Av[2].xyz
#define AvStride Av[0].w
#define AvSpeed Av[1].w
#define AvJet Av[2].w

// This player's input (the host has every player's, a client its own), as each tick has it; the clock this tick (or
// frame); the mouse as the flight stick, and for looking round on foot (this machine's own player looks every frame
// instead, in OnUpdate, so it is 0 in its ticks)
float gClock = 0.0;
vec2 gStick = vec2(0.0);
vec2 gLook = vec2(0.0);
bool gSnap = false;            // (the ship or the pilot jumped this tick: frames don't go between the two)

float inKey(int code) { return sgPlayerKey(Slot, code); }
bool inDown(int code) { return sgPlayerKey(Slot, code) > 0.5; }
float inPressed(int code) { return sgPlayerKeyPressed(Slot, code); }
float inToggled(int code) { return sgPlayerKeyToggled(Slot, code); }

#define RW_M_WALK 41
#define EYE 1.62
#define RADIUS 0.4
#define STEP_UP 0.6
#define GRAVITY 2.2
#define JET_ACCEL 6.6            // jetpack thrust while Space is held (three times gravity)
#define JET_MAX_UP 9.0           // fastest climb on the jetpack
#define BOARD_DIST 14.0          // how near the ship (metres) you must be to get in
#define LAND_HEIGHT 45.0         // how low over the ground (metres) the ship must be to set down
#define SHIP_GROUND 0.33         // how high the ship's middle stands over the ground, landed (units)
#define COCKPIT_EYE vec3(0.0, 0.112, 0.055)
#define CHASE_EYE vec3(0.0, 0.72, -3.1)
#define CHASE_LOOK vec3(0.0, 0.1, 1.6)
#define VIEW_TIME 1.15
#define ROOM_CAP 250.0
#define CHASE_LAG vec3(0.18, 0.2, 0.28)
#define CHASE_SPRING 5.0
#define HEAD_GAIN 0.006
#define HEAD_MAX 0.02
#define HEAD_SPRING 7.0
#define HEAD_DAMPING 0.55
#define HEAD_LAG vec3(0.35, 0.35, 0.25)

// the ring whose data the walking and landing read
uint gRingTex = 0u;
uint gRingAtlas = 0u;
#define RW_TEXEL(i) texelFetch(sgTexture(gRingTex), ivec2((i) & 2047, (i) >> 11), 0)
#define RW_ATLAS(uv, lod) textureLod(sgTexture(gRingAtlas), uv, lod)
#include "ringworld_trace.glsl"
#include "planet_trace.glsl"

void useRing(uint i)
{
    gRingTex = Ringworld_Get_World(i);
    gRingAtlas = Ringworld_Get_Atlas(i);
}

uint ringOf(uint entity)
{
    uint i = entity != 0u ? Ringworld_Find(entity) : SG_NONE;
    return i == SG_NONE && Ringworld_Count() > 0u ? 0u : i;
}

#include "rg_ship.glsl"
#include "rg_weapons.glsl"            // (rgShipDown: shot down, by its Weapons)

mat3 rotXm(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 rotZm(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }

#define STICK_PIVOT vec3(0.0, -0.0195, 0.152)

mat3 stickFrame(vec3 turn)
{
    vec3 a = turn / vec3(0.52, 0.8, 1.25);
    return rotZm(-0.35 * clamp(a.z, -1.0, 1.0)) * rotXm(-0.35 * clamp(a.y, -1.0, 1.0)) * rgRotY(0.3 * clamp(a.x, -1.0, 1.0));
}

// ---------------------------------------------------------------- the throat: wormhole coordinates <-> the scene

// (the shared mapping, rg_throat.glsl, for this ship's throat)
vec3 repToWorld(vec3 v, float l, vec3 n)
{
    return rgRepToWorld(Throat, ThroatExit, v, l, n);
}

vec3 worldToRep(vec3 w, float l, vec3 n)
{
    return rgWorldToRep(Throat, ThroatExit, w, l, n);
}

vec3 throatPoint(float l, vec3 n)
{
    return rgThroatPoint(Throat, ThroatExit, l, n);
}

// ---------------------------------------------------------------- on foot (as Ring World's Buffer A)

float groundUnderFrom(vec3 p, float up, float depth, out bool found)
{
    RwHit h;
    found = rwTraceWorld(p + vec3(0.0, up, 0.0), vec3(0.0, -1.0, 0.0), up + depth, RW_M_WALK, false, h);
    return found ? p.y + up - h.t : -1e9;
}

vec3 slide(vec3 p, vec3 d)
{
    for (int pass = 0; pass < 2; pass++) {
        float len = length(d);
        if (len < 1e-5) break;
        vec3 dir = d / len;
        bool blocked = false;
        vec3 wall = vec3(0.0);
        float nearest = len + RADIUS;
        for (int k = 0; k < 2; k++) {
            RwHit h;
            vec3 from = p + vec3(0.0, k == 0 ? STEP_UP + 0.05 : 1.3, 0.0);
            if (rwTraceWorld(from, dir, len + RADIUS, RW_M_WALK, false, h) && h.t < nearest) {
                vec3 n = rwHitNormal(h);
                if (abs(n.y) < 0.7) {
                    nearest = h.t;
                    wall = normalize(vec3(n.x, 0.0, n.z) + 1e-5);
                    if (dot(wall, dir) > 0.0) wall = -wall;
                    blocked = true;
                }
            }
        }
        if (!blocked) return p + d;
        float go = max(nearest - RADIUS, 0.0);
        p += dir * go;
        d = d - dir * go;
        d -= wall * dot(d, wall);
    }
    return p;
}

// Where the ship would stand on ring i at (x, along): on whatever is under it, clear of it by its clearance
float parkHeight(float x, float z)
{
    float ground = max(rwMapAt(0, x, z).a, rwWater());
    bool found;
    float g = groundUnderFrom(vec3(x, ground, z), 80.0, 60.0, found);
    return (found ? g : ground) + SHIP_GROUND * 10.0;
}

// Your feet beside the parked ship (to its right and a little ahead), on the ground
void stepOut()
{
    float a = Park.w;
    vec3 p = vec3(Park.x, 0.0, Park.z) + vec3(cos(a), 0.0, -sin(a)) * 7.0 + vec3(sin(a), 0.0, cos(a)) * 2.0;
    p.z = rwWrapZ(p.z);
    p.x = clamp(p.x, -rwWidth() * 0.5 + 6.0, rwWidth() * 0.5 - 6.0);
    bool found;
    float g = groundUnderFrom(p, 60.0, 200.0, found);
    p.y = found ? g : max(rwMapAt(0, p.x, p.z).a, rwWater());
    Feet = p;
    FootVel = vec3(0.0);
    YawPitch = vec2(a - 0.6, 0.05);
    Travel = vec4(0.0);
    OnGround = true;
}

// Fast travel: where the middle of the view meets the land (stepping along the ray, straight in ring space at your
// foot), and the way there (a chord across the ring, a hop over the trees, bowing round the axis on long trips)
bool aimAt(vec3 eye, vec3 rd, out vec3 target)
{
    float r0 = rwR();
    float z0 = eye.z;
    vec3 ro = vec3(eye.x, eye.y, 0.0);
    vec2 o = vec2(ro.z, r0 - ro.y);
    vec2 d = vec2(rd.z, -rd.y);
    float a = dot(d, d);
    float b = dot(o, d);
    float c = dot(o, o) - r0 * r0;
    float disc = b * b - a * c;
    if (a < 1e-8 || disc < 0.0) return false;
    float tEnd = (-b + sqrt(disc)) / a;
    float water = rwWater();
    float tPrev = 0.0;
    for (int i = 1; i <= 160; i++) {
        float f = float(i) / 160.0;
        float t = tEnd * f * f;
        vec3 w = rwRingToWorld(ro + rd * t, z0);
        if (abs(w.x) > rwWidth() * 0.5) return false;
        if (w.y <= max(rwMapAt(0, w.x, w.z).a, water)) {
            float lo = tPrev;
            float hi = t;
            for (int k = 0; k < 10; k++) {
                float mid = 0.5 * (lo + hi);
                vec3 m = rwRingToWorld(ro + rd * mid, z0);
                if (m.y <= max(rwMapAt(0, m.x, m.z).a, water)) hi = mid;
                else lo = mid;
            }
            vec3 hitW = rwRingToWorld(ro + rd * hi, z0);
            hitW.y = max(rwMapAt(0, hitW.x, hitW.z).a, water) + 1.0;
            hitW.x = clamp(hitW.x, -rwWidth() * 0.5 + 4.0, rwWidth() * 0.5 - 4.0);
            target = rwWorldToRing(hitW, z0);
            return true;
        }
        tPrev = t;
    }
    return false;
}

vec3 travelAt(vec3 from, vec3 to, float hop, float s)
{
    float e = s * s * (3.0 - 2.0 * s);
    vec3 mid = 0.5 * (from + to);
    vec2 toAxis = vec2(rwR() - mid.y, -mid.z);
    float dAxis = length(toAxis);
    vec2 cyz = (to - from).yz;
    vec3 up = dAxis > 1.0 ? vec3(0.0, toAxis) / dAxis : normalize(vec3(0.0, -cyz.y, cyz.x) + vec3(0.0, 1e-4, 0.0));
    float lift = hop * smoothstep(1300.0, 1900.0, dAxis) - max(700.0 - dAxis, 0.0);
    return mix(from, to, e) + up * lift * 4.0 * e * (1.0 - e);
}

void walk(float dt)
{
    float water = rwWater();
    float yaw = YawPitch.x;
    float pitch = YawPitch.y;
    float sens = radians(Sensitivity);
    if (inPressed(2) > 0.5) {
        // right click: fast travel to what is in the middle of the view
        vec3 look = vec3(cos(pitch) * sin(yaw), sin(pitch), cos(pitch) * cos(yaw));
        vec3 target;
        if (aimAt(vec3(Feet.x, Feet.y + EYE, Feet.z), look, target)) {
            vec3 from = vec3(Feet.x, Feet.y, 0.0);
            float chord = length(target - from);
            Travel = vec4(1.0, gClock, clamp(2.0 + chord / 900.0, 2.5, 7.5), Feet.z);
            TravelFrom = vec4(from, clamp(chord * 0.12, 10.0, 260.0));
            TravelTo = target;
        }
    }
    if (Travel.x > 0.5) {
        float s = clamp((gClock - Travel.y) / Travel.z, 0.0, 1.0);
        vec3 p = travelAt(TravelFrom.xyz, TravelTo, TravelFrom.w, s);
        vec3 w = rwRingToWorld(p, Travel.w);
        Feet = vec3(w.x, w.y, rwWrapZ(w.z));
        float th = atan(p.z, rwR() - p.y);
        vec3 toT = TravelTo - p;
        vec3 dl = length(toT) > 1.0 ? rwDirToWorld(normalize(toT), th) : vec3(sin(yaw), 0.0, cos(yaw));
        float yawT = atan(dl.x, dl.z);
        float pitchT = mix(asin(clamp(dl.y, -1.0, 1.0)), 0.05, smoothstep(0.8, 1.0, s));
        float kk = 1.0 - exp(-dt * 5.0);
        yaw += atan(sin(yawT - yaw), cos(yawT - yaw)) * kk + gLook.x * sens;
        pitch = clamp(mix(pitch, pitchT, kk) + gLook.y * sens, -1.55, 1.55);
        FootVel = vec3(0.0);
        OnGround = false;
        if (s >= 1.0) {
            Travel.x = 0.0;
            bool found;
            float g = groundUnderFrom(Feet, 40.0, 120.0, found);
            if (found) Feet.y = g;
            OnGround = true;
        }
        YawPitch = vec2(yaw, pitch);
        return;
    }
    yaw += gLook.x * sens + (inKey(39) - inKey(37)) * dt * 1.8;
    pitch = clamp(pitch + gLook.y * sens + (inKey(38) - inKey(40)) * dt * 1.4, -1.55, 1.55);
    vec3 fwd = vec3(sin(yaw), 0.0, cos(yaw));
    vec3 right = vec3(cos(yaw), 0.0, -sin(yaw));
    vec2 move = vec2(inKey(68) - inKey(65), inKey(87) - inKey(83));
    bool run = inDown(SG_KEY_SHIFT);
    vec3 pos = Feet;
    vec3 vel = FootVel;
    bool found;
    float ground = groundUnderFrom(pos, STEP_UP, 80.0, found);
    float depth = water - ground;
    float wade = clamp(depth / 1.1, 0.0, 1.0);
    bool swimming = depth > 1.35;
    float speed = (run ? 34.0 : 3.4) * mix(1.0, 0.45, wade) * (swimming ? 0.7 : 1.0);
    vec3 want = fwd * move.y + right * move.x;
    if (length(want) > 1.0) want = normalize(want);
    want *= speed;
    bool jet = inDown(SG_KEY_SPACE) && !swimming;       // jetpack: hold Space to fly up, steer in the air
    float grip = OnGround || swimming ? 10.0 : (jet ? 4.0 : 1.5);
    vel.xz = mix(vel.xz, want.xz, 1.0 - exp(-dt * grip));
    if (OnGround && inPressed(SG_KEY_SPACE) > 0.5 && !swimming) vel.y = 4.8 * mix(1.0, 0.6, wade);
    if (jet) vel.y = min(vel.y + JET_ACCEL * dt, JET_MAX_UP);
    float stepLen = length(vel.xz) * dt;
    pos = slide(pos, vec3(vel.x, 0.0, vel.z) * dt);
    vel.y -= GRAVITY * dt;
    pos.y += vel.y * dt;
    float probe = max(STEP_UP, stepLen * 1.2);
    ground = groundUnderFrom(pos, probe, 80.0, found);
    bool was = OnGround;
    OnGround = false;
    if (found && pos.y <= ground + 0.02) {
        pos.y = ground;
        vel.y = max(vel.y, 0.0);
        OnGround = true;
    } else if (found && was && vel.y <= 0.0 && pos.y - ground < max(0.45, stepLen * 1.2)) {
        pos.y = ground;
        vel.y = 0.0;
        OnGround = true;
    }
    if (found && water - ground > 1.35 && pos.y < water - 1.3) {
        pos.y = mix(pos.y, water - 1.3, 1.0 - exp(-dt * 6.0));
        vel.y = max(vel.y, 0.0);
        OnGround = true;
    }
    if (!found && pos.y < -60.0) {
        pos.y = 60.0;
        vel = vec3(0.0);
    }
    pos.x = clamp(pos.x, -rwWidth() * 0.5 + 1.0, rwWidth() * 0.5 - 1.0);
    pos.z = rwWrapZ(pos.z);
    Gait = vec2(Gait.x + (OnGround ? stepLen : 0.0), jet && !OnGround ? 1.0 : 0.0);
    Feet = pos;
    FootVel = vel;
    YawPitch = vec2(yaw, pitch);
}

// ---------------------------------------------------------------- on foot on a Terrain Planet (as Ringgate's row 3)
//
// The planet is a real sphere: you walk in its own turning frame (metres), down is towards its centre, and the way you
// face is a direction along the ground, carried along as you go.

// Planets and the pieces of one blown apart: index i < PL_CHUNK a Terrain Planet, PL_CHUNK + c Planet Chunk c (in the
// chunk's own frame, the planet's old one carried with it: the ground only where the chunk is, gPlCut)
#define PL_CHUNK 1000u

uint chunkPlanet(uint c)
{
    uint pe = PlanetChunk_Get_Planet(c);
    uint pi = pe != 0u ? TerrainPlanet_Find(pe) : SG_NONE;
    return pi == SG_NONE ? 0u : pi;
}

uint plEntity(uint i)
{
    return i >= PL_CHUNK ? PlanetChunk_Get_Entity(i - PL_CHUNK) : TerrainPlanet_Get_Entity(i);
}

// (there now: a whole planet, or a chunk of one in pieces)
bool plLive(uint i)
{
    return i >= PL_CHUNK ? !rgPlanetWhole(chunkPlanet(i - PL_CHUNK)) : rgPlanetWhole(i);
}

uint plCount()
{
    return TerrainPlanet_Count() + PlanetChunk_Count();
}

uint plAt(uint n)
{
    uint t = TerrainPlanet_Count();
    return n < t ? n : PL_CHUNK + (n - t);
}

void usePlanet(uint i)
{
    uint pi = i >= PL_CHUNK ? chunkPlanet(i - PL_CHUNK) : i;
    gRingTex = TerrainPlanet_Get_World(pi);
    gRingAtlas = TerrainPlanet_Get_Atlas(pi);
    gPlCut = i >= PL_CHUNK ? int(i - PL_CHUNK) : -1;
}

// The planet went to pieces under you (or under the parked ship): the piece where you stand (its frame is the planet's
// as it was then), else the planet still
uint chunkUnder(uint e, vec3 p)
{
    uint pi = e != 0u ? TerrainPlanet_Find(e) : SG_NONE;
    if (pi == SG_NONE || rgPlanetWhole(pi)) return e;
    uint best = e;
    float bestD = 1e30;
    for (uint c = 0u; c < PlanetChunk_Count(); c++) {
        if (PlanetChunk_Get_Planet(c) != e) continue;
        if (plInCut(c, p)) return PlanetChunk_Get_Entity(c);
        float d = length(PlanetChunk_Get_Centroid(c).xyz - p);
        if (d < bestD) {
            bestD = d;
            best = PlanetChunk_Get_Entity(c);
        }
    }
    return best;
}

uint planetOf(uint entity)
{
    uint c = entity != 0u ? PlanetChunk_Find(entity) : SG_NONE;
    if (c != SG_NONE) return PL_CHUNK + c;
    uint i = entity != 0u ? TerrainPlanet_Find(entity) : SG_NONE;
    return i == SG_NONE && TerrainPlanet_Count() > 0u ? 0u : i;
}

// Planet i laid out flat in the view rings and planets are placed by (gView)
bool planetUnrolled(uint i)
{
    if (i >= PL_CHUNK) return false;
    return gView.kind == 2 && gView.target == TerrainPlanet_Get_Entity(i);
}

// How far the planet has turned (held still while it is unrolled)
float planetSpin(uint i)
{
    if (i >= PL_CHUNK) return 0.0;
    if (planetUnrolled(i)) return gView.spin;
    float day = TerrainPlanet_Get_DayLength(i);
    return day > 0.0 ? gClock * RG_TAU / day : 0.0;
}

// Unrolled (U), the planet is flattened round a point (planet_trace.glsl): its map, and where the map lies in the
// scene (its origin, the sea-level point under the centre, and its axes there)
PlFlat planetFlat(uint i, out vec3 O, out vec3 Xw, out vec3 Uw, out vec3 Zw, out float k)
{
    PlFlat m = PlFlat(gView.u0, gView.e1, gView.e2);
    uint e = TerrainPlanet_Get_Entity(i);
    vec4 rot = sgEntityRotation(e);
    float sc = max(sgEntityScale(e).x, 1e-6);
    float sp = gView.spin;
    O = plFrameOut(m.u0 * plR(), sgEntityPosition(e), rot, sc, sp);
    Xw = plDirOut(m.e1, rot, sp);
    Uw = plDirOut(m.u0, rot, sp);
    Zw = plDirOut(m.e2, rot, sp);
    k = 0.0254 / sc;
    return m;
}

// A scene point in the planet's frame (metres), and back; on the sphere, or through its map when it is unrolled
vec3 planetIn(uint i, vec3 p)
{
    uint e = plEntity(i);
    if (planetUnrolled(i)) {
        vec3 O, Xw, Uw, Zw;
        float k;
        PlFlat m = planetFlat(i, O, Xw, Uw, Zw, k);
        vec3 q = (p - O) * k;
        return plFlatToSphere(m, plR(), vec3(dot(q, Xw), dot(q, Uw), dot(q, Zw)));
    }
    return plFrameIn(p, sgEntityPosition(e), sgEntityRotation(e), sgEntityScale(e).x, planetSpin(i));
}

vec3 planetOut(uint i, vec3 p)
{
    uint e = plEntity(i);
    if (planetUnrolled(i)) {
        vec3 O, Xw, Uw, Zw;
        float k;
        PlFlat m = planetFlat(i, O, Xw, Uw, Zw, k);
        vec3 f = plSphereToFlat(m, plR(), p);
        return O + (Xw * f.x + Uw * f.y + Zw * f.z) / k;
    }
    return plFrameOut(p, sgEntityPosition(e), sgEntityRotation(e), sgEntityScale(e).x, planetSpin(i));
}

// A scene direction at scene point P in the planet's frame, and a planet-frame direction at its point p in the scene
vec3 planetDirIn(uint i, vec3 P, vec3 d)
{
    if (planetUnrolled(i)) {
        vec3 O, Xw, Uw, Zw;
        float k;
        PlFlat m = planetFlat(i, O, Xw, Uw, Zw, k);
        return plVecToSphere(m, planetIn(i, P), vec3(dot(d, Xw), dot(d, Uw), dot(d, Zw)));
    }
    return plDirIn(d, sgEntityRotation(plEntity(i)), planetSpin(i));
}

vec3 planetDirOut(uint i, vec3 p, vec3 v)
{
    if (planetUnrolled(i)) {
        vec3 O, Xw, Uw, Zw;
        float k;
        PlFlat m = planetFlat(i, O, Xw, Uw, Zw, k);
        vec3 f = plVecToFlat(m, p, v);
        return Xw * f.x + Uw * f.y + Zw * f.z;
    }
    return plDirOut(v, sgEntityRotation(plEntity(i)), planetSpin(i));
}

// How fast the ground at planet point p moves through the scene (inches per second; 0 while unrolled)
vec3 planetGroundVel(uint i, vec3 p)
{
    if (i >= PL_CHUNK) {
        // a chunk: how its body moves there
        uint body = sgEntityBody(plEntity(i));
        if (body == SG_NONE) return vec3(0.0);
        return sgBodyVelocitySbox(body) + cross(sgBodyAngularVelocitySbox(body), planetOut(i, p) - sgBodyPositionSbox(body));
    }
    float day = TerrainPlanet_Get_DayLength(i);
    if (day <= 0.0 || planetUnrolled(i)) return vec3(0.0);
    uint e = TerrainPlanet_Get_Entity(i);
    vec3 pos = sgEntityPosition(e);
    vec4 rot = sgEntityRotation(e);
    float sc = sgEntityScale(e).x;
    float sp = planetSpin(i);
    float da = 1e-3;
    return (plFrameOut(p, pos, rot, sc, sp + da) - plFrameOut(p, pos, rot, sc, sp)) * (RG_TAU / day / da);
}

// The ground's radius under p: the terrain, or a thing under you (a roof, a rock), looked for from up above
float planetGroundUnder(vec3 p, float up, float depth, out bool found)
{
    vec3 u = normalize(p);
    float terrain = plR() + (plOnCut(u) ? plGround(u) : -1e6);
    RwHit h;
    found = plTraceThings(p + u * up, -u, up + depth, RW_M_WALK, false, h);
    float thing = found ? length(p + u * (up - h.t)) : -1e9;
    found = found || terrain >= length(p) - depth;
    return max(terrain, thing);
}

// Move along the ground by d from p, stopping at walls (rays at knee and chest height) and sliding along them
vec3 planetSlide(vec3 p, vec3 d)
{
    vec3 u = normalize(p);
    for (int pass = 0; pass < 2; pass++) {
        float len = length(d);
        if (len < 1e-5) break;
        vec3 dir = d / len;
        bool blocked = false;
        vec3 wall = vec3(0.0);
        float nearest = len + RADIUS;
        for (int k = 0; k < 2; k++) {
            RwHit h;
            vec3 from = p + u * (k == 0 ? STEP_UP + 0.05 : 1.3);
            if (plTraceThings(from, dir, len + RADIUS, RW_M_WALK, false, h) && h.t < nearest) {
                vec3 n = plThingNormal(h);
                if (abs(dot(n, u)) < 0.7) {
                    nearest = h.t;
                    wall = normalize(n - u * dot(n, u) + 1e-5);
                    if (dot(wall, dir) > 0.0) wall = -wall;
                    blocked = true;
                }
            }
        }
        if (!blocked) return p + d;
        float go = max(nearest - RADIUS, 0.0);
        p += dir * go;
        d = d - dir * go;
        d -= wall * dot(d, wall);
    }
    return p;
}

// Fast travel on the planet: where the middle of the view (from the eye p, along d; its frame, metres) meets its
// ground or sea within 4 km
bool aimAtPlanet(vec3 p, vec3 d, out vec3 target)
{
    float R = plR();
    float t = 0.0;
    float tPrev = 0.0;
    for (int i = 0; i < 160; i++) {
        vec3 q = p + d * t;
        float r = length(q);
        float above = r - (R + plFloor(q / r));
        if (above < 0.0) {
            float lo = tPrev;
            float hi = t;
            for (int k = 0; k < 10; k++) {
                float mid = 0.5 * (lo + hi);
                vec3 m = p + d * mid;
                float rm = length(m);
                if (rm - (R + plFloor(m / rm)) < 0.0) hi = mid;
                else lo = mid;
            }
            vec3 u = normalize(p + d * hi);
            target = u * (R + plFloor(u) + 1.0);
            return t > 2.0;
        }
        tPrev = t;
        t += clamp(above * 0.5, 0.5 + t * 0.002, 50.0);
        if (t > 4000.0) break;
    }
    return false;
}

// On the way there: a hop over the ground round the sphere (higher on longer trips)
vec3 travelAtPlanet(vec3 from, vec3 to, float hop, float s)
{
    float e = s * s * (3.0 - 2.0 * s);
    vec3 a = normalize(from);
    vec3 b = normalize(to);
    float ang = acos(clamp(dot(a, b), -1.0, 1.0));
    vec3 u = ang > 1e-5 ? (sin((1.0 - e) * ang) * a + sin(e * ang) * b) / sin(ang) : a;
    return normalize(u) * (mix(length(from), length(to), e) + hop * 4.0 * e * (1.0 - e));
}

void walkPlanet(float dt)
{
    float R = plR();
    if (inPressed(2) > 0.5 && Travel.x < 0.5) {
        // right click: fast travel to what is in the middle of the view
        vec3 u0 = normalize(Feet);
        vec3 look = Heading * cos(YawPitch.y) + u0 * sin(YawPitch.y);
        vec3 target;
        if (aimAtPlanet(Feet + u0 * EYE, look, target)) {
            float chord = length(target - Feet);
            Travel = vec4(1.0, gClock, clamp(2.0 + chord / 900.0, 2.5, 7.5), 0.0);
            TravelFrom = vec4(Feet, clamp(chord * 0.12, 10.0, 260.0));
            TravelTo = target;
        }
    }
    if (Travel.x > 0.5) {
        float s = clamp((gClock - Travel.y) / Travel.z, 0.0, 1.0);
        vec3 p = travelAtPlanet(TravelFrom.xyz, TravelTo, TravelFrom.w, s);
        vec3 u = normalize(p);
        vec3 toT = TravelTo - p;
        toT -= u * dot(toT, u);
        // facing the way there, the view easing back to level as you come down
        float kk = 1.0 - exp(-dt * 5.0);
        vec3 h = Heading - u * dot(Heading, u);
        if (length(toT) > 1.0) h = mix(normalize(h + 1e-6), normalize(toT), kk);
        Heading = normalize(h - u * dot(h, u) + 1e-6);
        YawPitch.y = mix(YawPitch.y, mix(-0.35, 0.05, smoothstep(0.7, 1.0, s)), kk);
        Feet = p;
        FootVel = vec3(0.0);
        OnGround = false;
        if (s >= 1.0) {
            Travel.x = 0.0;
            bool found;
            float g = planetGroundUnder(p, 40.0, 120.0, found);
            Feet = u * max(found ? g : R + plFloor(u), R - 1.3);
            OnGround = true;
        }
        return;
    }
    vec3 pos = Feet;
    vec3 vel = FootVel;
    vec3 heading = Heading;
    float pitch = YawPitch.y;
    float sens = radians(Sensitivity);
    vec3 u = normalize(pos);
    vec3 right = normalize(cross(u, heading));
    float turnA = gLook.x * sens + (inKey(39) - inKey(37)) * dt * 1.8;
    heading = normalize(heading * cos(turnA) + right * sin(turnA));
    right = normalize(cross(u, heading));
    pitch = clamp(pitch + gLook.y * sens + (inKey(38) - inKey(40)) * dt * 1.4, -1.55, 1.55);
    vec2 move = vec2(inKey(68) - inKey(65), inKey(87) - inKey(83));
    bool run = inDown(SG_KEY_SHIFT);
    float depth = plOnCut(u) ? -plGround(u) : 0.0;
    float wade = clamp(depth / 1.1, 0.0, 1.0);
    bool swimming = depth > 1.35;
    float speed = (run ? 34.0 : 3.4) * mix(1.0, 0.45, wade) * (swimming ? 0.7 : 1.0);
    vec3 want = heading * move.y + right * move.x;
    if (length(want) > 1.0) want = normalize(want);
    want *= speed;
    float vUp = dot(vel, u);
    vec3 vt = vel - u * vUp;
    bool jet = inDown(SG_KEY_SPACE) && !swimming;   // jetpack: hold Space to fly up, steer while in the air
    float grip = OnGround || swimming ? 10.0 : (jet ? 4.0 : 1.5);
    vt = mix(vt, want, 1.0 - exp(-dt * grip));
    if (OnGround && inPressed(SG_KEY_SPACE) > 0.5 && !swimming) vUp = 4.8 * mix(1.0, 0.6, wade);
    if (jet) vUp = min(vUp + JET_ACCEL * dt, JET_MAX_UP);
    float stepLen = length(vt) * dt;
    pos = planetSlide(pos, vt * dt);
    if (plOnCut(normalize(pos))) vUp -= GRAVITY * dt;         // (off the edge of a chunk: no gravity)
    u = normalize(pos);
    pos += u * vUp * dt;
    float probe = max(STEP_UP, stepLen * 1.2);
    bool found;
    float g = planetGroundUnder(pos, probe, 80.0, found);
    float rr = length(pos);
    bool was = OnGround;
    OnGround = false;
    if (found && rr <= g + 0.02) {
        pos = u * g;
        vUp = max(vUp, 0.0);
        OnGround = true;
    } else if (found && was && vUp <= 0.0 && rr - g < max(0.45, stepLen * 1.2)) {
        pos = u * g;
        vUp = 0.0;
        OnGround = true;
    }
    // deep water: float at its surface
    if (swimming && length(pos) < R - 1.3) {
        pos = u * mix(length(pos), R - 1.3, 1.0 - exp(-dt * 6.0));
        vUp = max(vUp, 0.0);
        OnGround = true;
    }
    Gait = vec2(Gait.x + (OnGround ? stepLen : 0.0), jet && !OnGround ? 1.0 : 0.0);
    Feet = pos;
    FootVel = vt + u * vUp;
    u = normalize(pos);
    Heading = normalize(heading - u * dot(heading, u) + 1e-6);
    YawPitch.y = pitch;
}

// Beside the ship on the planet: to its right and a little ahead, facing along it, turned towards it
void stepOutPlanet()
{
    float R = plR();
    vec3 u = normalize(Park.xyz);
    vec3 nose = ParkNose;
    vec3 right = normalize(cross(u, nose));
    vec3 p = Park.xyz + right * 7.0 + nose * 2.0;
    u = normalize(p);
    bool found;
    float g = planetGroundUnder(u * (R + plFloor(u)), 60.0, 200.0, found);
    Feet = u * max(g, R - 1.3);
    FootVel = vec3(0.0);
    vec3 h = normalize(nose * cos(0.6) - right * sin(0.6));
    Heading = normalize(h - u * dot(h, u));
    YawPitch = vec2(0.0, 0.05);
    OnGround = true;
    Travel = vec4(0.0);
}

// Low over a planet's ground? Then where the ship would stand there (its frame), and its nose along the ground
bool canLandPlanet(out uint planetE, out vec3 park, out vec3 nose)
{
    planetE = 0u;
    park = vec3(0.0);
    nose = vec3(0.0, 0.0, 1.0);
    if (Throat != 0u) return false;
    for (uint n = 0u; n < plCount(); n++) {
        uint i = plAt(n);
        if (!plLive(i)) continue;
        usePlanet(i);
        vec3 p = planetIn(i, ShipPos);
        vec3 u = normalize(p);
        float ground = plFloor(u);
        float alt = length(p) - plR() - ground;
        if (alt < -5.0 || alt > LAND_HEIGHT) continue;
        vec3 f = planetDirIn(i, ShipPos, ShipFwd);
        f = f - u * dot(f, u);
        nose = length(f) > 1e-3 ? normalize(f) : normalize(cross(u, vec3(0.0, 0.0, 1.0)));
        bool found;
        float g = planetGroundUnder(u * (plR() + ground), 80.0, 40.0, found);
        park = u * (max(g, plR()) + SHIP_GROUND * 10.0);
        planetE = plEntity(i);
        return true;
    }
    return false;
}

// ---------------------------------------------------------------- flying

void rotateShip(inout vec3 fwd, inout vec3 up, vec3 turn, float dt)
{
    vec3 right = normalize(cross(fwd, up));
    float yaw = turn.x * dt;
    float pitch = turn.y * dt;
    float roll = turn.z * dt;
    fwd = normalize(fwd * cos(yaw) + right * sin(yaw));
    right = normalize(cross(fwd, up));
    vec3 f2 = normalize(fwd * cos(pitch) + up * sin(pitch));
    up = normalize(up * cos(pitch) - fwd * sin(pitch));
    fwd = f2;
    right = normalize(cross(fwd, up));
    up = normalize(up * cos(roll) + right * sin(roll));
}

// The ship standing on its parked spot, lifting off: in space, level, nose where it was left, moving with the ground
void takeOff()
{
    if (ParkPlanet) {
        // off the planet's ground, moving with it as it turns
        uint pi = planetOf(ParkRing);
        usePlanet(pi);
        ShipPos = planetOut(pi, Park.xyz);
        ShipFwd = normalize(planetDirOut(pi, Park.xyz, ParkNose));
        ShipUp = normalize(planetDirOut(pi, Park.xyz, normalize(Park.xyz)));
        ShipVel = planetGroundVel(pi, Park.xyz) / RG_UNIT;
        Throat = 0u;
        Turn = vec3(0.0);
        Spool = vec2(0.0);
        MouseRate = vec2(0.0);
        AngAccel = vec3(0.0);
        CamLag = vec3(0.0);
        CamLagV = vec3(0.0);
        HeadPos = vec3(0.0);
        HeadV = vec3(0.0);
        Room = 1.0;
        return;
    }
    uint i = ringOf(ParkRing);
    useRing(i);
    RgRing r = rgRing(i);
    float theta;
    ShipPos = rgRingWorld(r, rwR(), Park.xyz, gClock, theta);
    vec3 X, U, F;
    rgRingFrame(r, theta, X, U, F);
    ShipFwd = normalize(X * sin(Park.w) + F * cos(Park.w));
    ShipUp = U;
    ShipVel = F * r.spin * (rwR() - Park.y) / 10.0;
    Throat = 0u;
    Turn = vec3(0.0);
    Spool = vec2(0.0);
    MouseRate = vec2(0.0);
    AngAccel = vec3(0.0);
    CamLag = vec3(0.0);
    CamLagV = vec3(0.0);
    HeadPos = vec3(0.0);
    HeadV = vec3(0.0);
    Room = 1.0;
}

// Low over a ring's land? Then where the ship would stand there (its ring and spot), true
bool canLand(out uint ringE, out vec4 park)
{
    ringE = 0u;
    park = vec4(0.0);
    if (Throat != 0u) return false;
    for (uint i = 0u; i < Ringworld_Count(); i++) {
        useRing(i);
        RgRing r = rgRing(i);
        float theta;
        vec3 c = rgRingCoords(r, rwR(), rwL(), ShipPos, gClock, theta);
        if (abs(c.x) > rwWidth() * 0.5 - 12.0) continue;
        float ground = max(rwMapAt(0, c.x, c.z).a, rwWater());
        if (c.y < ground - 5.0 || c.y > ground + LAND_HEIGHT) continue;
        vec3 X, U, F;
        rgRingFrame(r, theta, X, U, F);
        float yaw = atan(dot(ShipFwd, X), dot(ShipFwd, F));
        park = vec4(c.x, parkHeight(c.x, c.z), c.z, yaw);
        ringE = r.e;
        return true;
    }
    return false;
}

void fly(float dt)
{
    // the ship's frame and velocity as scene vectors (in a throat, mapped from the wormhole's coordinates)
    vec3 fwd = Throat != 0u ? repToWorld(TF, TL, TN) : ShipFwd;
    vec3 up = Throat != 0u ? repToWorld(TU, TL, TN) : ShipUp;
    vec3 vel = Throat != 0u ? repToWorld(TV, TL, TN) : ShipVel;

    // turning: the mouse is a stick (pitch inverted, roll), A / D yaw, Q / E roll, arrows too
    float dtRaw = max(dt, 0.004);
    vec2 rawRate = vec2(-gStick.y * 0.12, gStick.x * 0.16) * (Sensitivity / 0.12) / dtRaw * 0.01;
    MouseRate = mix(MouseRate, rawRate, 1.0 - exp(-dt * 6.0));
    vec3 wantTurn = vec3(0.0, MouseRate);
    wantTurn += vec3(inKey(68) - inKey(65), inKey(40) - inKey(38), (inKey(69) - inKey(81)) + (inKey(39) - inKey(37))) * vec3(0.45, 0.6, 1.0);
    wantTurn = clamp(wantTurn, -vec3(0.52, 0.8, 1.25), vec3(0.52, 0.8, 1.25));
    vec3 turnBefore = Turn;
    Turn = mix(Turn, wantTurn, 1.0 - exp(-dt * 2.2));
    AngAccel = mix(AngAccel, (Turn - turnBefore) / max(dt, 1e-3), 1.0 - exp(-dt * 3.0));
    rotateShip(fwd, up, Turn, dt);
    CamLagV += (CHASE_SPRING * CHASE_SPRING * (-Turn * CHASE_LAG - CamLag) - 2.0 * CHASE_SPRING * CamLagV) * dt;
    CamLag += CamLagV * dt;

    // thrust: speed follows the room around
    Room = Throat != 0u ? max(wR(TL) - RHO, 0.0) + 0.3 * RHO : rgNearestSurface(ShipPos) / RG_UNIT;
    float cruise = 0.6 + 0.45 * min(Room, ROOM_CAP);
    float burner = 1.0 + 3.0 * inKey(SG_KEY_SHIFT);
    vec3 command = vec3(0.0, inKey(SG_KEY_SPACE) - inKey(SG_KEY_CTRL), inKey(87) - inKey(83) * 0.6);
    float wantMain = command.z * burner;
    Spool.x = mix(Spool.x, wantMain, 1.0 - exp(-dt * (abs(wantMain) > abs(Spool.x) ? 1.8 : 3.0)));
    Spool.y = mix(Spool.y, command.y, 1.0 - exp(-dt * 4.0));
    vec3 accel = (fwd * Spool.x + up * Spool.y * 0.5) * cruise * 0.8;
    accel -= vel * 0.8 * (1.0 - 0.6 * min(abs(Spool.x), 1.0));
    vel += accel * dt;
    GLoad = mix(GLoad, length(accel) * 1.6 / 9.81, 1.0 - exp(-dt * 5.0));
    {
        vec3 rgt = normalize(cross(fwd, up));
        vec3 aShip = vec3(dot(accel, rgt), dot(accel, up), dot(accel, fwd)) / cruise;
        vec3 headWant = clamp(-aShip * HEAD_GAIN, -vec3(HEAD_MAX), vec3(HEAD_MAX));
        HeadV += (HEAD_SPRING * HEAD_SPRING * (headWant - HeadPos) - 2.0 * HEAD_DAMPING * HEAD_SPRING * HeadV) * dt;
        HeadPos += HeadV * dt;
    }

    if (Throat != 0u) {
        // through the wormhole's own space, carrying the frame
        TF = worldToRep(fwd, TL, TN);
        TU = worldToRep(up, TL, TN);
        TV = worldToRep(vel, TL, TN);
        wMoveThrough(TL, TN, TF, TU, TV, TV * dt, 4);
        if (abs(TL) > L_ESC) {
            // out of a mouth: back into ordinary space there
            fwd = repToWorld(TF, TL, TN);
            up = repToWorld(TU, TL, TN);
            vel = repToWorld(TV, TL, TN);
            ShipPos = throatPoint(TL, TN);
            Throat = 0u;
        }
    } else {
        ShipPos += vel * dt * RG_UNIT;
        // into a mouth's sphere: measure from it, in its coordinates
        if (rgEnterThroat(ShipPos, Throat, ThroatExit, TL, TN)) {
            TF = worldToRep(fwd, TL, TN);
            TU = worldToRep(up, TL, TN);
            TV = worldToRep(vel, TL, TN);
        }
    }

    if (Throat == 0u) {
        // a ring's ground holds the ship up: low over it, it can't sink below its clearance (it slides along)
        for (uint i = 0u; i < Ringworld_Count(); i++) {
            useRing(i);
            RgRing r = rgRing(i);
            float theta;
            vec3 c = rgRingCoords(r, rwR(), rwL(), ShipPos, gClock, theta);
            if (abs(c.x) >= rwWidth() * 0.5) continue;
            float floorH = max(rwMapAt(0, c.x, c.z).a, rwWater()) + SHIP_GROUND * 10.0;
            if (c.y < floorH && c.y > -20.0) {
                vec3 X, U, F;
                rgRingFrame(r, theta, X, U, F);
                vel -= U * min(dot(vel, U), 0.0);
                ShipPos += U * (floorH - c.y) / r.k;
            }
        }
        // ... and so does a Terrain Planet's (its ground, or its sea), or a piece of one in pieces (just under its land)
        for (uint n = 0u; n < plCount(); n++) {
            uint i = plAt(n);
            if (!plLive(i)) continue;
            usePlanet(i);
            vec3 p = planetIn(i, ShipPos);
            vec3 u = normalize(p);
            float floorR = plR() + plFloor(u) + SHIP_GROUND * 10.0;
            if (length(p) < floorR && (i < PL_CHUNK || length(p) > floorR - 150.0)) {
                vec3 uW = normalize(planetDirOut(i, u * floorR, u));
                vel -= uW * min(dot(vel, uW), 0.0);
                ShipPos = planetOut(i, u * floorR);
            }
        }
        // and the planets' surfaces
        for (uint i = 0u; i < Planet_Count(); i++) {
            uint e = Planet_Get_Entity(i);
            vec3 c = sgEntityPosition(e);
            float R = Planet_Get_PlanetRadius(i) * sgEntityScale(e).x + SHIP_GROUND * RG_UNIT;
            vec3 to = ShipPos - c;
            float d = length(to);
            if (d < R && d > 1e-3) {
                vec3 n = to / d;
                ShipPos = c + n * R;
                vel -= n * min(dot(vel, n), 0.0);
            }
        }
        ShipFwd = normalize(fwd);
        ShipUp = normalize(up - dot(up, ShipFwd) * ShipFwd);
        ShipVel = vel;
    } else {
        TF = normalize(TF);
        TU = normalize(TU - dot(TU, TF) * TF);
        ShipPos = throatPoint(TL, TN);
        ShipFwd = repToWorld(TF, TL, TN);
        ShipUp = repToWorld(TU, TL, TN);
        ShipVel = repToWorld(TV, TL, TN);
    }
}

// The camera for a view blend b (0 cockpit, 1 chase), eased: it rises out of the cockpit and swings round behind
void viewCamera(float b, out vec3 eye, out vec3 look, out float focal)
{
    float e = b * b * (3.0 - 2.0 * b);
    e = e * e * (3.0 - 2.0 * e);
    vec3 lift = vec3(0.0, 0.9, -0.6);
    vec3 a = mix(COCKPIT_EYE, lift, e);
    vec3 c = mix(lift, CHASE_EYE, e);
    eye = mix(a, c, e);
    look = normalize(mix(vec3(0.0, 0.0, 1.0), normalize(CHASE_LOOK - CHASE_EYE), e));
    focal = mix(1.6, 1.45, e);
}

vec3 chaseTurn(vec3 v, vec3 a)
{
    vec3 c = cos(a);
    vec3 s = sin(a);
    v = vec3(v.x * c.z + v.y * s.z, v.y * c.z - v.x * s.z, v.z);
    v = vec3(v.x, v.y * c.y + v.z * s.y, v.z * c.y - v.y * s.y);
    v = vec3(v.x * c.x + v.z * s.x, v.y, v.z * c.x - v.x * s.x);
    return v;
}

bool freeCamera()
{
    if (iNetRole == 2) return false;          // (the Fly Camera is the host's only)
    for (uint i = 0u; i < FlyCamera_Count(); i++)
        if (FlyCamera_Get_Enabled(i) && FlyCamera_Get_Free(i)) return true;
    return false;
}

// The light on the ship: towards the nearest star; in a throat, each side's star blended across it (as Ringgate's
// lightAt), so nothing jumps as the ship goes through
void shipLight()
{
    vec3 col;
    vec3 Lw = rgLightAt(ShipPos, col);
    if (Mode == 1 && Throat != 0u) {
        uint mb = ThroatExit != 0u ? ThroatExit : Throat;
        vec3 pa = sgEntityPosition(Throat);
        vec3 pb = sgEntityPosition(mb);
        vec3 colA, colB;
        vec3 dA = rgLightAt(TL > L_ESC ? ShipPos : pa, colA);
        vec3 dB = rgLightAt(TL < -L_ESC ? ShipPos : pb, colB);
        vec3 LA = rgDirIn(dA, sgEntityRotation(Throat));
        vec3 LB = wSideVec(rgDirIn(dB, sgEntityRotation(mb)), TN, -1.0);
        float w = smoothstep(-L_ESC, L_ESC, TL);
        vec3 m = mix(LB, LA, w);
        float k = length(m);
        col = mix(colB, colA, w) * k;
        Lw = repToWorld(k > 1e-4 ? m / k : LA, TL, TN);
    }
    vec3 r = normalize(cross(ShipFwd, ShipUp));
    LightShip = vec3(dot(Lw, r), dot(Lw, ShipUp), dot(Lw, ShipFwd));
    LightCol = col;
}

// In a throat, the system's axes (what the pitch ladder stands on) as wormhole-space vectors, turned from the exit
// side's to the entry side's across it (as Ringgate's hudAxesRep), so the ladder turns smoothly as the ship goes through
void hudAxesRep(out vec3 E, out vec3 U, out vec3 N)
{
    vec3 Ew = rgToLocal(vec3(1.0, 0.0, 0.0));
    vec3 Uw = rgToLocal(vec3(0.0, 1.0, 0.0));
    vec3 Nw = rgToLocal(vec3(0.0, 0.0, 1.0));
    uint mb = ThroatExit != 0u ? ThroatExit : Throat;
    vec4 qa = sgEntityRotation(Throat);
    vec4 qb = sgEntityRotation(mb);
    vec3 EA = rgDirIn(Ew, qa);
    vec3 UA = rgDirIn(Uw, qa);
    vec3 NA = rgDirIn(Nw, qa);
    vec3 EB = wSideVec(rgDirIn(Ew, qb), TN, -1.0);
    vec3 UB = wSideVec(rgDirIn(Uw, qb), TN, -1.0);
    vec3 NB = wSideVec(rgDirIn(Nw, qb), TN, -1.0);
    float w = smoothstep(-L_ESC, L_ESC, TL);
    vec3 axis = cross(EB, EA) + cross(UB, UA) + cross(NB, NA);
    float ang = acos(clamp((dot(EA, EB) + dot(UA, UB) + dot(NA, NB) - 1.0) * 0.5, -1.0, 1.0));
    if (w >= 1.0 || (length(axis) < 1e-5 && w >= 0.5)) {
        E = EA; U = UA; N = NA;
    } else if (w <= 0.0 || length(axis) < 1e-5) {
        E = EB; U = UB; N = NB;
    } else {
        axis = normalize(axis);
        float a = ang * w;
        E = wRotateAbout(EB, axis, a);
        U = wRotateAbout(UB, axis, a);
        N = wRotateAbout(NB, axis, a);
    }
}

// What the HUD shows, worked out once a frame; and the prompt at the bottom of the view
void hudUpdate()
{
    vec3 f = ShipFwd;
    vec3 u = ShipUp;
    vec3 r = normalize(cross(f, u));
    HudVel = vec3(dot(ShipVel, r), dot(ShipVel, u), dot(ShipVel, f));
    // the pitch ladder stands on the system's plane (Ringgate's y up), or near a ring on its ground
    vec3 E = rgToLocal(vec3(1.0, 0.0, 0.0));
    vec3 U = rgToLocal(vec3(0.0, 1.0, 0.0));
    vec3 N = rgToLocal(vec3(0.0, 0.0, 1.0));
    float ringBest = 1e30;
    vec3 ringPt = ShipPos;
    Prompt = 0;
    for (uint i = 0u; i < Ringworld_Count(); i++) {
        useRing(i);
        RgRing rr = rgRing(i);
        float theta;
        vec3 c = rgRingCoords(rr, rwR(), rwL(), ShipPos, gClock, theta);
        float dAx = max(abs(c.x) - rwWidth() * 0.5, 0.0);
        float dist = length(vec2(dAx, max(c.y < 0.0 ? -c.y - RW_HULL : c.y, 0.0))) / 10.0;
        if (dist < ringBest) {
            ringBest = dist;
            vec3 q = ShipPos - rr.C;
            vec3 rad = q - rr.A * dot(q, rr.A);
            ringPt = rr.C + (length(rad) > 1.0 ? normalize(rad) : rr.E0) * rwR() / rr.k;
            if (dist < 250.0) {
                vec3 X, RU, F;
                rgRingFrame(rr, theta, X, RU, F);
                E = X;
                U = RU;
                N = F;
            }
        }
        if (Throat == 0u && abs(c.x) < rwWidth() * 0.5 - 12.0) {
            float over = c.y - max(rwMapAt(0, c.x, c.z).a, rwWater());
            if (over > -5.0 && over < LAND_HEIGHT) Prompt = 1;
            else if (over >= LAND_HEIGHT && over < 400.0 && Prompt == 0) Prompt = 2;
        }
    }
    if (Throat != 0u) {
        // in a throat: the ship's axes and the system's, all as wormhole-space vectors
        hudAxesRep(E, U, N);
        f = TF;
        u = TU;
        r = worldToRep(r, TL, TN);
    }
    for (uint n = 0u; n < plCount(); n++) {
        if (Throat != 0u) break;
        uint i = plAt(n);
        if (!plLive(i)) continue;
        usePlanet(i);
        vec3 p = planetIn(i, ShipPos);
        float over = length(p) - plR() - plFloor(normalize(p));
        if (over > -5.0 && over < LAND_HEIGHT) Prompt = 1;
        else if (over >= LAND_HEIGHT && over < 400.0 && Prompt == 0) Prompt = 2;
    }
    HudF = vec3(dot(f, E), dot(f, U), dot(f, N));
    HudU = vec3(dot(u, E), dot(u, U), dot(u, N));
    HudR = vec3(dot(r, E), dot(r, U), dot(r, N));
    f = ShipFwd;
    u = ShipUp;
    r = normalize(cross(f, u));
    vec3 tr = ringPt - ShipPos;
    HudRing = vec4(dot(tr, r), dot(tr, u), dot(tr, f), ringBest);
    // the nearest mouth (in its throat: how far along l)
    float mBest = 1e30;
    vec3 tm = vec3(0.0, 0.0, -1.0);
    for (uint i = 0u; i < WormholeMouth_Count(); i++) {
        vec3 to = sgEntityPosition(WormholeMouth_Get_Entity(i)) - ShipPos;
        float dd = length(to) / RG_UNIT;
        if (dd < mBest) { mBest = dd; tm = to; }
    }
    HudMouth = vec4(dot(tm, r), dot(tm, u), dot(tm, f), max(mBest - RHO, 0.0));
    HudThroat.x = Throat != 0u ? abs(TL) : max(mBest - rEsc() + L_ESC, L_ESC);
    vec3 sc;
    rgLightAt(ShipPos, sc);
    HudThroat.y = sc.r > sc.b * 1.5 ? 1.0 : 0.0;      // (lit orange: by Gargantua)
}

// ---------------------------------------------------------------- U: a ring laid out flat
//
// U lays the ring you are on (or flying in, within 3 km of its band) out flat, or rolls it back up. Its strip lies along
// the ring's frame under you, so the land under you stays where it is and the curve straightens out round you. On foot
// nothing else changes: you walk the flat world either way. Flying, the ship is carried over, its motion over the
// ground kept. In open space U does nothing. It is this player's view (View, rg_view.glsl): every machine shows the
// scene as its own player's view has it, and the other players where that view puts them.

// This player's view; setting it also makes it the one things are placed by (gView)
RgView myView()
{
    return rgViewOf(View, ViewTarget);
}

void setView(RgView v)
{
    View[0] = vec4(float(v.kind), v.theta, v.u, v.spin);
    View[1] = vec4(v.u0, gClock);
    View[2] = vec4(v.e1, 0.0);
    View[3] = vec4(v.e2, 0.0);
    ViewTarget = v.target;
    gView = v;
    gSnap = true;
}

uint unrollTarget()
{
    if (gView.kind == 1) return ringOf(gView.target);
    if (Mode == 2) return FootPlanet ? SG_NONE : ringOf(FootRing);
    if (Mode == 1 && Throat == 0u) {
        uint best = SG_NONE;
        float bd = 300.0 * RG_UNIT;
        for (uint k = 0u; k < Ringworld_Count(); k++) {
            RgRing r = rgRing(k);
            vec3 l = rgQuatRotate(rgQuatConj(r.q), ShipPos - r.C);
            float dAx = max(abs(l.y) - RG_RING_HALF_W_IN * r.s, 0.0);
            float d = length(vec2(dAx, RG_RING_R_IN * r.s - length(l.xz)));
            if (d < bd) { bd = d; best = k; }
        }
        return best;
    }
    return SG_NONE;
}

// The planet to lay out (or roll up) with U: the one unrolled, else the one you walk on or fly within 3 km of
uint unrollTargetPlanet()
{
    if (gView.kind == 2) return planetOf(gView.target);
    if (Mode == 2) return FootPlanet && planetOf(FootRing) < PL_CHUNK ? planetOf(FootRing) : SG_NONE;   // (not on a piece)
    if (Mode == 1 && Throat == 0u) {
        for (uint k = 0u; k < TerrainPlanet_Count(); k++) {
            if (!rgPlanetWhole(k)) continue;        // (in pieces: nothing to lay out)
            usePlanet(k);
            if (length(planetIn(k, ShipPos)) - plR() < 3000.0) return k;
        }
    }
    return SG_NONE;
}

// U on a planet: flatten it round the point under you (the map's axes along the way you face), or roll it back up.
// You and the ship stay in the planet's own frame on foot, so nothing moves under you; flying, the ship is carried
// over with its motion over the ground.
void toggleUnrollPlanet(uint i)
{
    usePlanet(i);
    bool unrolling = !planetUnrolled(i);
    bool ship = Mode == 1;
    vec3 p = vec3(0.0, 1.0, 0.0);
    vec3 fS = vec3(0.0);
    vec3 uS = vec3(0.0);
    vec3 vS = vec3(0.0);
    if (ship) {
        p = planetIn(i, ShipPos);
        fS = planetDirIn(i, ShipPos, ShipFwd);
        uS = planetDirIn(i, ShipPos, ShipUp);
        vS = planetDirIn(i, ShipPos, ShipVel - planetGroundVel(i, p) / RG_UNIT);
    }
    if (unrolling) {
        vec3 u0 = normalize(ship ? p : Feet);
        vec3 h = ship ? fS : Heading;
        h = h - u0 * dot(h, u0);
        vec3 e1 = dot(h, h) > 1e-8 ? normalize(h) : normalize(cross(u0, abs(u0.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0)));
        setView(RgView(2, TerrainPlanet_Get_Entity(i), 0.0, 0.0, u0, e1, cross(e1, u0), planetSpin(i), 0.0));
    } else {
        RgView up = gView;            // (rolled back up, keeping what it laid out: it is seen rolling up)
        up.kind = 0;
        setView(up);
    }
    if (ship) {
        ShipPos = planetOut(i, p);
        ShipFwd = normalize(planetDirOut(i, p, fS));
        ShipUp = normalize(planetDirOut(i, p, uS));
        ShipVel = planetDirOut(i, p, vS) + planetGroundVel(i, p) / RG_UNIT;
    }
}

void toggleUnroll()
{
    uint i = unrollTarget();
    if (i == SG_NONE) return;
    useRing(i);
    float R = rwR();
    float L = rwL();
    RgRing before = rgRing(i);
    bool unrolling = !before.unrolled;
    RgRing curved = rgRingCurved(before);
    bool ship = Mode == 1;
    // the ship in the flat world's terms, its frame and its motion over the ground there
    float theta = 0.0;
    vec3 c = vec3(0.0);
    vec3 fC = vec3(0.0, 0.0, 1.0);
    vec3 uC = vec3(0.0, 1.0, 0.0);
    vec3 vC = vec3(0.0);
    if (ship) {
        c = rgRingCoords(before, R, L, ShipPos, gClock, theta);
        vec3 X, U, F;
        rgRingFrame(before, theta, X, U, F);
        fC = vec3(dot(ShipFwd, X), dot(ShipFwd, U), dot(ShipFwd, F));
        uC = vec3(dot(ShipUp, X), dot(ShipUp, U), dot(ShipUp, F));
        vC = vec3(dot(ShipVel, X), dot(ShipVel, U), dot(ShipVel, F));
        if (unrolling) vC.z -= curved.spin * (R - c.y) / 10.0;
    }
    if (unrolling) {
        float th = ship ? theta : Feet.z / R + curved.spin * gClock;
        float uAt = ship ? c.z : Feet.z;
        setView(RgView(1, before.e, th, uAt, vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 1.0), 0.0, 0.0));
    } else {
        RgView up = gView;
        up.kind = 0;
        setView(up);
    }
    if (ship) {
        RgRing after = rgRing(i);
        ShipPos = rgRingWorld(after, R, c, gClock, theta);
        vec3 X, U, F;
        rgRingFrame(after, theta, X, U, F);
        if (!unrolling) vC.z += after.spin * (R - c.y) / 10.0;
        ShipFwd = normalize(X * fC.x + U * fC.y + F * fC.z);
        ShipUp = normalize(X * uC.x + U * uC.y + F * uC.z);
        ShipVel = X * vC.x + U * vC.y + F * vC.z;
    }
}

// ---------------------------------------------------------------- one view's scene in another's
//
// What one player's view places somewhere, another's may place elsewhere (a ring laid out flat, a planet flattened):
// a point as view v has it, in the scene rolled up, and back, through the flat world of the ring or planet v lays out
// (elsewhere the two are the same). So each machine shows the other players where its own view has them.

vec3 viewToScene(RgView v, vec3 P)
{
    RgView keep = gView;
    vec3 Q = P;
    if (v.kind == 1) {
        uint i = ringOf(v.target);
        useRing(i);
        gView = v;
        float th;
        vec3 c = rgRingCoords(rgRing(i), rwR(), rwL(), P, gClock, th);
        if (abs(c.x) < 3000.0 && c.y > -3000.0 && c.y < 0.9 * rwR()) {
            gView = rgViewNone();
            Q = rgRingWorld(rgRing(i), rwR(), c, gClock, th);
        }
    } else if (v.kind == 2) {
        uint i = planetOf(v.target);
        usePlanet(i);
        gView = v;
        vec3 O, Xw, Uw, Zw;
        float k;
        PlFlat m = planetFlat(i, O, Xw, Uw, Zw, k);
        vec3 q = (P - O) * k;
        vec3 f = vec3(dot(q, Xw), dot(q, Uw), dot(q, Zw));
        if (length(f.xz) < RG_PI * plR() * 0.98 && abs(f.y) < 3000.0) {
            vec3 sp = plFlatToSphere(m, plR(), f);
            gView = rgViewNone();
            Q = planetOut(i, sp);
        }
    }
    gView = keep;
    return Q;
}

vec3 sceneToView(RgView v, vec3 P)
{
    RgView keep = gView;
    vec3 Q = P;
    if (v.kind == 1) {
        uint i = ringOf(v.target);
        useRing(i);
        gView = rgViewNone();
        float th;
        vec3 c = rgRingCoords(rgRing(i), rwR(), rwL(), P, gClock, th);
        if (abs(c.x) < 3000.0 && c.y > -3000.0 && c.y < 0.9 * rwR()) {
            gView = v;
            Q = rgRingWorld(rgRing(i), rwR(), c, gClock, th);
        }
    } else if (v.kind == 2) {
        uint i = planetOf(v.target);
        usePlanet(i);
        gView = rgViewNone();
        vec3 sp = planetIn(i, P);
        if (length(sp) - plR() < 3000.0) {
            gView = v;
            Q = planetOut(i, sp);
        }
    }
    gView = keep;
    return Q;
}

// A frame (point, forward, up) as view a has it, as view b has it
void mapFrame(RgView a, RgView b, inout vec3 P, inout vec3 F, inout vec3 U)
{
    if (rgSameView(a, b)) return;
    vec3 P2 = sceneToView(b, viewToScene(a, P));
    vec3 F2 = sceneToView(b, viewToScene(a, P + F * 100.0)) - P2;
    vec3 U2 = sceneToView(b, viewToScene(a, P + U * 100.0)) - P2;
    P = P2;
    F = normalize(F2);
    U = normalize(U2 - F * dot(U2, F));
}

// ---------------------------------------------------------------- a client's player, for the host
//
// A client is authoritative for its own player: it simulates it from its own input (every frame of its look, every
// tick of its moves) and sends the host what it did, every tick (the [Rpc(Host)]s below, applied on the host before
// its tick). The host only carries it on between them (deadReckon) and shows it to everyone, so every machine has the
// same player where its owner has it, a little later. (The host's own input record of a player can merge or miss
// ticks, so simulating it there again would drift.) Flags: Mode (2 bits), on the planet, parked on the planet, on the
// ground, fast travelling, jetpack burning.

[Rpc(Host)] void SyncFoot(int flags, vec3 feet, vec3 footVel, vec2 yawPitch, float gait, float stamp)
{
    StateTime = stamp;
    FootRing = uint(flags) >> 8u;
    Mode = flags & 3;
    FootPlanet = (flags & 4) != 0;
    ParkPlanet = (flags & 8) != 0;
    OnGround = (flags & 16) != 0;
    Travel.x = (flags & 32) != 0 ? 1.0 : 0.0;
    Gait = vec2(gait, (flags & 64) != 0 ? 1.0 : 0.0);
    Feet = feet;
    FootVel = footVel;
    YawPitch = yawPitch;
}

[Rpc(Host)] void SyncPark(vec3 heading, uint parkRing, vec4 park, vec3 parkNose)
{
    Heading = heading;
    ParkRing = parkRing;
    Park = park;
    ParkNose = parkNose;
}

[Rpc(Host)] void SyncShip(vec3 pos, vec3 fwd, vec3 up, vec2 spool)
{
    ShipPos = pos;
    ShipFwd = fwd;
    ShipUp = up;
    Spool = spool;
}

[Rpc(Host)] void SyncFlight(vec3 vel, vec3 turn, vec3 angAccel, uint throat, uint throatExit)
{
    ShipVel = vel;
    Turn = turn;
    AngAccel = angAccel;
    Throat = throat;
    ThroatExit = throatExit;
}

[Rpc(Host)] void SyncThroat(float tl, vec3 tn, vec3 tf, vec3 tu, float blend)
{
    TL = tl;
    TN = tn;
    TF = tf;
    TU = tu;
    Blend = blend;
}

[Rpc(Host)] void SyncThroatV(vec3 tv)
{
    TV = tv;
}

[Rpc(Host)] void SyncView(vec4 v0, vec4 v1, uint target)
{
    View[0] = v0;
    View[1] = v1;
    ViewTarget = target;
}

[Rpc(Host)] void SyncView2(vec4 v2, vec4 v3)
{
    View[2] = v2;
    View[3] = v3;
}

// Shot down and back (from this player's Weapons, on its own machine): start again at the gate next tick, the ship
// parked, the pilot beside it (spawn)
[Message] void Respawn()
{
    Mode = 0;
}

// (this client's player, after its tick: what the host needs to show it)
void sendSync()
{
    int flags = Mode | (FootPlanet ? 4 : 0) | (ParkPlanet ? 8 : 0) | (OnGround ? 16 : 0) | (Travel.x > 0.5 ? 32 : 0)
              | (Gait.y > 0.5 ? 64 : 0) | int(FootRing << 8u);
    Starfighter_Send_SyncFoot(EntityId, flags, Feet, FootVel, YawPitch, Gait.x, StateTime);
    if (Mode == 1) {
        Starfighter_Send_SyncShip(EntityId, ShipPos, ShipFwd, ShipUp, Spool);
        Starfighter_Send_SyncFlight(EntityId, ShipVel, Turn, AngAccel, Throat, ThroatExit);
        if (Throat != 0u) {
            Starfighter_Send_SyncThroat(EntityId, TL, TN, TF, TU, Blend);
            Starfighter_Send_SyncThroatV(EntityId, TV);
        }
    }
    // (what changes seldom, a few times a second)
    if (iTick % 10 == 0 || gSnap) {
        Starfighter_Send_SyncPark(EntityId, Heading, ParkRing, Park, ParkNose);
        Starfighter_Send_SyncView(EntityId, View[0], View[1], ViewTarget);
        Starfighter_Send_SyncView2(EntityId, View[2], View[3]);
    } else if (FootPlanet && Mode == 2) {
        Starfighter_Send_SyncPark(EntityId, Heading, ParkRing, Park, ParkNose);
    }
}

// ---------------------------------------------------------------- every tick

// Start (again): on foot on the start ring, the ship standing beside you, nothing laid out. The players' ships stand
// side by side across the ring (slot 0 where the only player's does), each pilot to the right of their ship.
void spawn()
{
    setView(rgViewNone());
    float side = float((Slot + 1) / 2) * ((Slot & 1) == 1 ? 1.0 : -1.0) * 32.0;
    uint i = ringOf(StartRing);
    useRing(i);
    ParkRing = Ringworld_Get_Entity(i);
    FootRing = ParkRing;
    Park = vec4(clamp(-9.0 + side, -rwWidth() * 0.5 + 12.0, rwWidth() * 0.5 - 12.0), 0.0, rwWrapZ(StartAlong + 7.0), 0.0);
    Park.y = parkHeight(Park.x, Park.z);
    ParkPlanet = false;
    FootPlanet = false;
    Feet = vec3(Park.x + 9.0, 0.0, rwWrapZ(StartAlong));
    bool found;
    float g = groundUnderFrom(Feet, 60.0, 200.0, found);
    Feet.y = found ? g : max(rwMapAt(0, Feet.x, Feet.z).a, rwWater());
    FootVel = vec3(0.0);
    YawPitch = vec2(-0.55, 0.05);
    Gait = vec2(0.0);
    Travel = vec4(0.0);
    OnGround = true;
    Mode = 2;
    ModeTime = gClock;
    Blend = 1.0;
    Throat = 0u;
    if (StartFlyingAt != 0u) {
        // or flying, where that GameObject is, facing its way (the ship still stands parked on the ring)
        vec4 q = sgEntityRotation(StartFlyingAt);
        ShipPos = sgEntityPosition(StartFlyingAt) - rgQuatRotate(q, vec3(0.0, 1.0, 0.0)) * side * 39.37;
        ShipFwd = rgQuatRotate(q, vec3(1.0, 0.0, 0.0));
        ShipUp = rgQuatRotate(q, vec3(0.0, 0.0, 1.0));
        ShipVel = vec3(0.0);
        Turn = vec3(0.0);
        Spool = vec2(0.0);
        Room = 1.0;
        Mode = 1;
    }
    gSnap = true;
}

// One tick of this player: start, get in and out, U, fly or walk, the parked ship, the light and the HUD
void simulate(float dt)
{
    // the planet went to pieces under you (or the parked ship): from now on you are on the piece you stood on
    if (FootPlanet) FootRing = chunkUnder(FootRing, Feet);
    if (ParkPlanet) ParkRing = chunkUnder(ParkRing, Park.xyz);
    // (shot down: no controls, the wreck coasts until its Weapons brings the player back: Respawn)
    bool controls = (Slot != iPlayer || !freeCamera()) && !rgShipDown(EntityId);
    if (Mode == 0 || (controls && inPressed(8) > 0.5)) {
        spawn();
    } else if (controls && inPressed(70) > 0.5 && gClock - ModeTime > 0.5) {
        if (Mode == 1) {
            uint ringE;
            vec4 park;
            uint planetE;
            vec3 pPark;
            vec3 pNose;
            if (canLandPlanet(planetE, pPark, pNose)) {
                ParkRing = planetE;
                FootRing = planetE;
                ParkPlanet = true;
                FootPlanet = true;
                Park = vec4(pPark, 0.0);
                ParkNose = pNose;
                usePlanet(planetOf(planetE));
                stepOutPlanet();
                Mode = 2;
                ModeTime = gClock;
                gSnap = true;
            } else if (canLand(ringE, park)) {
                ParkRing = ringE;
                FootRing = ringE;
                ParkPlanet = false;
                FootPlanet = false;
                Park = park;
                useRing(ringOf(ringE));
                stepOut();
                Mode = 2;
                ModeTime = gClock;
                gSnap = true;
            }
        } else if (FootPlanet && ParkPlanet && FootRing == ParkRing) {
            if (length(Feet + normalize(Feet) - Park.xyz) < BOARD_DIST) {
                takeOff();
                Mode = 1;
                ModeTime = gClock;
                gSnap = true;
            }
        } else if (!FootPlanet && !ParkPlanet && FootRing == ParkRing) {
            useRing(ringOf(FootRing));
            float dz = Feet.z - Park.z;
            dz -= rwL() * floor(dz / rwL() + 0.5);
            if (length(vec3(Feet.x - Park.x, (Feet.y + 1.0) - Park.y, dz)) < BOARD_DIST) {
                takeOff();
                Mode = 1;
                ModeTime = gClock;
                gSnap = true;
            }
        }
    }

    if (controls && inPressed(85) > 0.5) {
        // (a ring first: the one laid out, or the one you are on or in; else a planet)
        uint pt = unrollTargetPlanet();
        if (gView.kind != 2 && (gView.kind == 1 || unrollTarget() != SG_NONE)) toggleUnroll();
        else if (pt != SG_NONE) toggleUnrollPlanet(pt);
    }
    UnrollPrompt = 0;
    if (controls) UnrollPrompt = gView.kind != 0 ? 2 : (unrollTarget() != SG_NONE || unrollTargetPlanet() != SG_NONE ? 1 : 0);

    if (Mode == 1) {
        if (controls) fly(dt);
        else {
            // (the free camera has the controls: the ship coasts)
            if (Throat == 0u) ShipPos += ShipVel * dt * RG_UNIT;
        }
    } else if (ParkPlanet) {
        uint i = planetOf(ParkRing);
        usePlanet(i);
        if (controls && FootPlanet) walkPlanet(dt);
        // the parked ship turns with the planet
        ShipPos = planetOut(i, Park.xyz);
        ShipFwd = normalize(planetDirOut(i, Park.xyz, ParkNose));
        ShipUp = normalize(planetDirOut(i, Park.xyz, normalize(Park.xyz)));
        ShipVel = vec3(0.0);
    } else {
        uint i = ringOf(FootRing);
        useRing(i);
        if (controls) walk(dt);
        // the parked ship turns with its ring
        uint pi = ringOf(ParkRing);
        useRing(pi);
        RgRing pr = rgRing(pi);
        float theta;
        ShipPos = rgRingWorld(pr, rwR(), Park.xyz, gClock, theta);
        vec3 X, U, F;
        rgRingFrame(pr, theta, X, U, F);
        ShipFwd = normalize(X * sin(Park.w) + F * cos(Park.w));
        ShipUp = U;
        ShipVel = vec3(0.0);
    }
    shipLight();
    if (Mode == 1) hudUpdate();
    else {
        // on foot by the ship: say how to get in
        Prompt = 0;
        if (FootPlanet && ParkPlanet && FootRing == ParkRing) {
            if (length(Feet + normalize(Feet) - Park.xyz) < BOARD_DIST) Prompt = 3;
        } else if (!FootPlanet && !ParkPlanet && FootRing == ParkRing) {
            useRing(ringOf(FootRing));
            float dz = Feet.z - Park.z;
            dz -= rwL() * floor(dz / rwL() + 0.5);
            if (length(vec3(Feet.x - Park.x, (Feet.y + 1.0) - Park.y, dz)) < BOARD_DIST) Prompt = 3;
        }
    }

    // the view glides towards whichever C has chosen
    float target = inToggled(67) > 0.5 ? 0.0 : 1.0;
    Blend = clamp(Blend + sign(target - Blend) * dt / VIEW_TIME, 0.0, 1.0);
    if (abs(target - Blend) < dt / VIEW_TIME) Blend = target;
}

// Another machine's player, between the host's snapshots: carried on as it was going
void deadReckon(float dt)
{
    if (Mode == 1 && Throat != 0u) {
        // through the wormhole's own space, as fly() carries it, and out of a mouth back into the scene there
        wMoveThrough(TL, TN, TF, TU, TV, TV * dt, 4);
        TF = normalize(TF);
        TU = normalize(TU - dot(TU, TF) * TF);
        ShipPos = throatPoint(TL, TN);
        ShipFwd = repToWorld(TF, TL, TN);
        ShipUp = repToWorld(TU, TL, TN);
        ShipVel = repToWorld(TV, TL, TN);
        if (abs(TL) > L_ESC) Throat = 0u;
    } else if (Mode == 1) {
        ShipPos += ShipVel * dt * RG_UNIT;
        vec3 f = ShipFwd;
        vec3 u = ShipUp;
        rotateShip(f, u, Turn, dt);
        ShipFwd = f;
        ShipUp = u;
        // into a mouth's sphere: on in its coordinates
        if (rgEnterThroat(ShipPos, Throat, ThroatExit, TL, TN)) {
            TF = worldToRep(ShipFwd, TL, TN);
            TU = worldToRep(ShipUp, TL, TN);
            TV = worldToRep(ShipVel, TL, TN);
        }
    } else if (Mode == 2 && Travel.x < 0.5) {
        Feet += FootVel * dt;
        Gait.x += length(FootVel.xz) * dt;
    }
    if (Mode == 1) shipLight();                 // (its light, blended across a throat, as its owner has it)
}

void OnFixedUpdate()
{
    float dt = iTickDelta;
    bool client = iNetRole == 2;
    bool joining = client && iPlayerCount < 2;     // (a client until the host has given it its slot)
    SG_Input inp = sgInput(Slot);
    // the host knows who plays each slot; a client knows it plays its own
    if (!client) Connected = inp.connected;
    else if (Slot == iPlayer && !joining) Connected = true;
    // the clock: the host's goes on; a client's player follows the host's (slot 0's, as its snapshots have it)
    Clock += dt;
    if (client && Slot == iPlayer && !joining) {
        for (uint k = 0u; k < Starfighter_Count(); k++) {
            if (Starfighter_Get_Slot(k) != 0) continue;
            float e = Starfighter_Get_Clock(k) - Clock;
            Clock = abs(e) > 1.0 ? Clock + e : Clock + e * 0.05;
        }
    }
    if (!Connected || Ringworld_Count() == 0u) {
        Mode = 0;
        return;
    }
    if (Slot != iPlayer || joining) {
        // another machine's player: the host has it from its owner (sendSync), a client from the host's snapshots,
        // each as it was at StateTime. Both carry it on from there to this machine's clock for it (LocalNow, smooth),
        // so it moves evenly however the updates arrive.
        LocalNow += dt;
        float e = Clock - LocalNow;
        LocalNow += abs(e) > 1.0 ? e : e * 0.05;
        vec3 goingS = Track[4].xyz * 2.0 - Track[0].xyz;
        vec3 goingF = Track[7].xyz * 2.0 - Track[3].xyz;
        Track[0] = Track[4];
        Track[1] = Track[5];
        Track[2] = Track[6];
        Track[3] = Track[7];
        deadReckon(clamp(LocalNow - StateTime, -0.1, 0.5));
        StateTime = LocalNow;
        // shown: where it was going (the last step again), eased towards where it is now, so an update that
        // corrects it (it sped up, it turned) does not jerk it; a jump (a throat crossed, a mode changed) is taken
        Track[4] = vec4(length(goingS - ShipPos) < 20000.0 ? mix(goingS, ShipPos, 0.3) : ShipPos, 0.0);
        Track[5] = vec4(ShipFwd, 0.0);
        Track[6] = vec4(ShipUp, 0.0);
        Track[7] = vec4(length(goingF - Feet) < 20.0 ? mix(goingF, Feet, 0.3) : Feet, 0.0);
        if (length(Track[4].xyz - Track[0].xyz) > 40000.0) Track[0] = Track[4];
        if (length(Track[7].xyz - Track[3].xyz) > 50.0) Track[3] = Track[7];
        return;
    }
    gClock = Clock;
    gView = myView();
    gStick = inp.mouseDelta;
    gLook = Slot == iPlayer ? vec2(0.0) : inp.mouseDelta;
    gSnap = false;
    vec3 pp = ShipPos;
    vec3 pf = ShipFwd;
    vec3 pu = ShipUp;
    vec3 pfe = Feet;
    uint throatBefore = Throat;
    simulate(dt);
    if (gSnap || Throat != throatBefore) {
        pp = ShipPos;
        pf = ShipFwd;
        pu = ShipUp;
        pfe = Feet;
    }
    PrevShipPos = pp;
    PrevShipFwd = pf;
    PrevShipUp = pu;
    PrevFeet = pfe;
    StateTime = Clock;
    if (client) sendSync();
}

// ---------------------------------------------------------------- every frame

// Where this machine shows the ship and the pilot: between the last two ticks, as its own player's view has them
void display(float a)
{
    // (this machine's player between its last two ticks; another's between the last two it was shown at)
    bool remote = Slot != iPlayer || (iNetRole == 2 && iPlayerCount < 2);
    vec3 p0 = remote ? Track[0].xyz : PrevShipPos;
    vec3 p1 = remote ? Track[4].xyz : ShipPos;
    vec3 f0 = remote ? Track[1].xyz : PrevShipFwd;
    vec3 f1 = remote ? Track[5].xyz : ShipFwd;
    vec3 u0 = remote ? Track[2].xyz : PrevShipUp;
    vec3 u1 = remote ? Track[6].xyz : ShipUp;
    vec3 e0 = remote ? Track[3].xyz : PrevFeet;
    vec3 e1 = remote ? Track[7].xyz : Feet;
    if (dot(f1, f1) < 0.5) {               // (not tracked yet)
        p0 = p1 = ShipPos;
        f0 = f1 = ShipFwd;
        u0 = u1 = ShipUp;
        e0 = e1 = Feet;
    }
    vec3 P;
    vec3 F;
    vec3 U;
    if (Mode == 1) {
        P = Throat != 0u ? p1 : mix(p0, p1, a);
        F = normalize(mix(f0, f1, a));
        U = normalize(mix(u0, u1, a));
        if (Throat == 0u) mapFrame(myView(), gView, P, F, U);
    } else if (ParkPlanet) {
        uint i = planetOf(ParkRing);
        usePlanet(i);
        P = planetOut(i, Park.xyz);
        F = normalize(planetDirOut(i, Park.xyz, ParkNose));
        U = normalize(planetDirOut(i, Park.xyz, normalize(Park.xyz)));
    } else {
        uint i = ringOf(ParkRing);
        useRing(i);
        float theta;
        RgRing r = rgRing(i);
        P = rgRingWorld(r, rwR(), Park.xyz, gClock, theta);
        vec3 X;
        rgRingFrame(r, theta, X, U, F);
        F = normalize(X * sin(Park.w) + F * cos(Park.w));
    }
    Position = P;
    Rotation = rgQuatLook(F, normalize(U - F * dot(U, F)));
    if (Mode != 2) return;
    // the pilot
    vec3 fe = Feet;
    if (FootPlanet) {
        fe = mix(e0, e1, a);
        uint i = planetOf(FootRing);
        usePlanet(i);
        vec3 u = normalize(fe);
        AvPos = planetOut(i, fe);
        AvUp = normalize(planetDirOut(i, fe, u));
        AvFwd = normalize(planetDirOut(i, fe, Heading - u * dot(Heading, u)));
    } else {
        uint i = ringOf(FootRing);
        useRing(i);
        float dz = e1.z - e0.z;
        dz -= rwL() * floor(dz / rwL() + 0.5);
        fe = vec3(mix(e0.xy, e1.xy, a), e1.z - dz * (1.0 - a));
        RgRing r = rgRing(i);
        float theta;
        AvPos = rgRingWorld(r, rwR(), fe, gClock, theta);
        vec3 X, RU, RF;
        rgRingFrame(r, theta, X, RU, RF);
        AvUp = RU;
        AvFwd = normalize(X * sin(YawPitch.x) + RF * cos(YawPitch.x));
    }
    AvStride = Gait.x;
    AvSpeed = FootPlanet ? length(FootVel - normalize(Feet) * dot(FootVel, normalize(Feet))) : length(FootVel.xz);
    AvJet = Gait.y;
}

// This machine's player's camera, from what display() placed (between the last two ticks)
void camera(float a)
{
    vec3 eyeW;
    vec3 lookW;
    vec3 upW;
    float focal;
    vec3 shipF = rgQuatRotate(Rotation, vec3(1.0, 0.0, 0.0));
    vec3 shipU = rgQuatRotate(Rotation, vec3(0.0, 0.0, 1.0));
    if (Mode == 1) {
        vec3 eye;
        vec3 look;
        viewCamera(Blend, eye, look, focal);
        float inCockpit = 1.0 - smoothstep(0.0, 0.3, Blend);
        eye += HeadPos * inCockpit;
        float chase = smoothstep(0.3, 1.0, Blend);
        float spool = clamp(Spool.x, -0.6, 4.0);
        float burn = max(spool - 1.0, 0.0) / 3.0;
        eye += vec3(0.0, -Spool.y * 0.14, -spool * 0.2) * chase;
        vec3 camUp = vec3(0.0, 1.0, 0.0);
        vec3 lagLook = CamLag * vec3(1.3, 1.3, 1.0) * chase + CamLag * HEAD_LAG * inCockpit;
        eye = chaseTurn(eye, CamLag * chase);
        look = chaseTurn(look, lagLook);
        camUp = chaseTurn(camUp, lagLook);
        focal /= 1.0 + 0.12 * burn * chase;
        CamLocal = eye;
        // ship space (x right, y up, z forward) -> the scene, from where the ship is
        vec3 sf = shipF;
        vec3 su = shipU;
        vec3 sr = normalize(cross(sf, su));
        vec3 offset = (sr * eye.x + su * eye.y + sf * eye.z);
        if (Throat != 0u) {
            // the camera stands where that offset takes it through the throat's curved space
            float l = TL;
            vec3 n = TN;
            vec3 f = TF;
            vec3 u = TU;
            vec3 v = TV;
            vec3 dX = worldToRep(sr, TL, TN) * eye.x + TU * eye.y + TF * eye.z;
            wMoveThrough(l, n, f, u, v, dX, 6);
            eyeW = throatPoint(l, n);
            sf = repToWorld(f, l, n);
            su = repToWorld(u, l, n);
            sr = normalize(cross(sf, su));
        } else {
            eyeW = Position + offset * RG_UNIT;
        }
        CamShipF = sf;
        CamShipU = su;
        lookW = normalize(sr * look.x + su * look.y + sf * look.z);
        upW = normalize(sr * camUp.x + su * camUp.y + sf * camUp.z);
    } else {
        float pitch = YawPitch.y;
        vec3 f = AvFwd;
        eyeW = AvPos + AvUp * (EYE / 0.0254);
        lookW = normalize(f * cos(pitch) + AvUp * sin(pitch));
        vec3 rightW = normalize(cross(lookW, AvUp));
        upW = normalize(cross(rightW, lookW));
        focal = 1.25;
        CamLocal = rgPointIn(eyeW, Position, Rotation, RG_UNIT);
        CamShipF = shipF;
        CamShipU = shipU;
    }
    CamEye = eyeW;
    CamRot = rgQuatLook(lookW, upW);
    CamFov = degrees(2.0 * atan(1.0 / focal));
    sgSetCameraSbox(CamEye, CamRot, CamFov, 2.0, 4.0e8);
}

void OnUpdate()
{
    if (!Connected || Mode == 0 || Ringworld_Count() == 0u) return;
    gClock = rgFrameClock();
    gView = rgLocalView();
    bool mine = Slot == iPlayer && !(iNetRole == 2 && iPlayerCount < 2);
    if (mine && Mode == 2 && !freeCamera()) {
        // this machine's player looks round every frame (its ticks leave the mouse to this)
        float sens = radians(Sensitivity);
        if (FootPlanet) {
            vec3 u = normalize(Feet);
            vec3 right = normalize(cross(u, Heading));
            float turnA = iMouseDelta.x * sens;
            Heading = normalize(Heading * cos(turnA) + right * sin(turnA));
        } else {
            YawPitch.x += iMouseDelta.x * sens;
        }
        YawPitch.y = clamp(YawPitch.y + iMouseDelta.y * sens, -1.55, 1.55);
    }
    float a = clamp(iTickAlpha, 0.0, 1.0);
    display(a);
    if (mine && !freeCamera()) camera(a);
}

// ---------------------------------------------------------------- the pilot, as the other players see it
//
// A flight-suited figure traced as a distance field in its own frame (metres: feet at the origin, y up, z the way it
// faces, x to its left): helmet and gold visor, suit with orange shoulders, gloves and boots, the jetpack on its back.
// Its legs and arms swing with its gait (metres walked), and the jetpack burns while it climbs on it.

vec3 gPose;                    // the gait: swing phase, how much (0 standing, 1 running), in the air

float pSegment(vec3 p, vec3 a, vec3 b, float r)
{
    vec3 pa = p - a;
    vec3 ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h) - r;
}

float pBox(vec3 p, vec3 b, float r)
{
    vec3 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

void pUnion(inout float d, inout int part, float e, int id)
{
    if (e < d) {
        d = e;
        part = id;
    }
}

// The figure's distance at p, and which part is nearest: 0 suit, 1 helmet, 2 visor, 3 jetpack, 4 gloves and boots,
// 5 the suit's orange
float pilotSdf(vec3 p, out int part)
{
    float ph = gPose.x;
    float amt = gPose.y;
    float air = gPose.z;
    p.y -= abs(cos(ph)) * 0.035 * amt * (1.0 - air);
    float d = 1e9;
    part = 0;
    for (int s = 0; s < 2; s++) {
        float side = s == 0 ? 1.0 : -1.0;
        float sw = sin(ph) * side * mix(0.45, 0.75, amt) * amt * (1.0 - air);
        float bend = max(-sin(ph * side + 0.6 * side), 0.0) * 1.1 * amt * (1.0 - air) + air * (side > 0.0 ? 0.9 : 0.3);
        vec3 hip = vec3(0.1 * side, 0.92, 0.0);
        float a = sw + air * (side > 0.0 ? 0.45 : -0.1);
        vec3 knee = hip + vec3(0.0, -cos(a), sin(a)) * 0.45;
        float a2 = a - bend;
        vec3 foot = knee + vec3(0.0, -cos(a2), sin(a2)) * 0.42;
        pUnion(d, part, pSegment(p, hip, knee, 0.08), 0);
        pUnion(d, part, pSegment(p, knee, foot + vec3(0.0, 0.06, 0.0), 0.07), 0);
        pUnion(d, part, pBox(p - foot - vec3(0.0, 0.03, 0.05), vec3(0.045, 0.035, 0.1), 0.025), 4);
        float b = -sin(ph) * side * 0.55 * amt * (1.0 - air) + air * 0.5;
        vec3 sh = vec3(0.22 * side, 1.37, 0.0);
        vec3 el = sh + vec3(0.05 * side, -cos(b), sin(b)) * 0.29;
        float b2 = b + 0.25 + 0.7 * amt;
        vec3 ha = el + vec3(0.0, -cos(b2), sin(b2)) * 0.25;
        pUnion(d, part, pSegment(p, sh, el, 0.06), 0);
        pUnion(d, part, pSegment(p, el, ha, 0.055), 0);
        pUnion(d, part, length(p - ha - vec3(0.0, -0.03, 0.0)) - 0.06, 4);
        pUnion(d, part, length(p - sh - vec3(0.01 * side, 0.02, 0.0)) - 0.085, 5);
    }
    float torso = pSegment(p, vec3(0.0, 1.0, 0.0), vec3(0.0, 1.34, 0.0), 0.165);
    torso = min(torso, pBox(p - vec3(0.0, 0.94, 0.0), vec3(0.12, 0.07, 0.07), 0.05));
    pUnion(d, part, torso, 0);
    pUnion(d, part, pSegment(p, vec3(0.0, 1.4, 0.0), vec3(0.0, 1.5, 0.01), 0.065), 0);
    pUnion(d, part, length(p - vec3(0.0, 1.62, 0.01)) - 0.15, 1);
    // the visor: a flattened bulge on the helmet's front
    pUnion(d, part, length((p - vec3(0.0, 1.625, 0.045)) * vec3(1.0, 1.55, 1.0)) / 1.55 - 0.087, 2);
    // the jetpack and its two nozzles
    pUnion(d, part, pBox(p - vec3(0.0, 1.2, -0.22), vec3(0.13, 0.17, 0.05), 0.04), 3);
    for (int s = 0; s < 2; s++) {
        float x = s == 0 ? 0.075 : -0.075;
        pUnion(d, part, pSegment(p, vec3(x, 1.0, -0.23), vec3(x, 0.93, -0.24), 0.04), 3);
    }
    return d;
}

// The pilot along a ray (inches) up to tMax: where it hits (inches, or -1) and its colour; the jetpack's flame, added
// either way
float pilotPixel(vec3 ro, vec3 rd, float tMax, out vec3 col, out vec3 glow)
{
    col = vec3(0.0);
    glow = vec3(0.0);
    vec3 up = AvUp;
    vec3 fw = normalize(AvFwd - up * dot(AvFwd, up));
    vec3 lf = cross(up, fw);
    float k = 0.0254;                               // metres per inch
    vec3 q = (ro - AvPos) * k;
    vec3 o = vec3(dot(q, lf), dot(q, up), dot(q, fw));
    vec3 d = vec3(dot(rd, lf), dot(rd, up), dot(rd, fw));
    // its bounding sphere
    vec3 c = o - vec3(0.0, 0.95, 0.0);
    float b = dot(c, d);
    float h = b * b - (dot(c, c) - 1.1 * 1.1);
    if (h < 0.0) return -1.0;
    h = sqrt(h);
    float t0 = max(-b - h, 0.0);
    float t1 = min(-b + h, tMax * k);
    if (t1 <= t0) return -1.0;
    gPose = vec3(AvStride / 1.55 * RG_PI, clamp(AvSpeed / 6.0, 0.0, 1.0), AvJet);
    if (AvJet > 0.5) {
        // the flame: two hot jets down from the nozzles
        for (int s = 0; s < 2; s++) {
            vec3 a = vec3(s == 0 ? 0.075 : -0.075, 0.9, -0.24);
            vec3 u = vec3(0.0, -0.55, -0.04);
            vec3 w = o - a;
            float uu = dot(u, u);
            float ud = dot(u, d);
            float den = uu - ud * ud;
            float sj = den > 1e-6 ? clamp((dot(w, u) - ud * dot(w, d)) / den, 0.0, 1.0) : 0.0;
            float tr = max(dot(a + u * sj - o, d), 0.0);
            if (tr > t1 + 1.0) continue;
            float dist = length(o + d * tr - (a + u * sj));
            float r = 0.025 + 0.06 * sj;
            float flick = 0.8 + 0.2 * sin(iTime * 60.0 + float(s) * 2.0);
            glow += mix(vec3(1.0, 0.9, 0.7) * 4.0, vec3(1.0, 0.35, 0.1), sj) * exp(-dist * dist / (r * r)) * (1.0 - sj) * flick;
        }
    }
    float t = t0;
    int part = 0;
    bool hit = false;
    for (int i = 0; i < 72; i++) {
        float dd = pilotSdf(o + d * t, part);
        if (dd < 0.0015 + t * 0.0004) {
            hit = true;
            break;
        }
        t += dd * 0.9;
        if (t > t1) break;
    }
    if (!hit) return -1.0;
    vec3 p = o + d * t;
    vec2 e = vec2(0.0015, -0.0015);
    int pp;
    vec3 n = normalize(e.xyy * pilotSdf(p + e.xyy, pp) + e.yyx * pilotSdf(p + e.yyx, pp)
                     + e.yxy * pilotSdf(p + e.yxy, pp) + e.xxx * pilotSdf(p + e.xxx, pp));
    vec3 lightCol;
    vec3 Lw = rgLightAt(AvPos, lightCol);
    vec3 L = vec3(dot(Lw, lf), dot(Lw, up), dot(Lw, fw));
    vec3 albedo = vec3(0.72, 0.73, 0.76);
    float shine = 0.15;
    float rough = 24.0;
    if (part == 1) { albedo = vec3(0.88, 0.89, 0.9); shine = 0.4; rough = 60.0; }
    if (part == 3) { albedo = vec3(0.16, 0.17, 0.19); shine = 0.35; rough = 40.0; }
    if (part == 4) albedo = vec3(0.07, 0.07, 0.08);
    if (part == 5) albedo = vec3(0.95, 0.42, 0.1);
    // (a stripe of orange down the suit's sides)
    if (part == 0 && abs(abs(p.x) - 0.15) < 0.02 && p.y > 0.9 && p.y < 1.35) albedo = vec3(0.95, 0.42, 0.1);
    float diff = max(dot(n, L), 0.0);
    vec3 amb = vec3(0.075, 0.08, 0.1) * (0.7 + 0.3 * n.y) * 1.6;
    vec3 hlf = normalize(L - d);
    col = albedo * (diff * lightCol * 0.6 + amb) + lightCol * pow(max(dot(n, hlf), 0.0), rough) * shine * diff;
    if (part == 2) {
        // the visor: gold, dark, mirroring the light
        float fres = 0.25 + 0.75 * pow(1.0 - max(dot(n, -d), 0.0), 3.0);
        vec3 refl = reflect(d, n);
        col = vec3(0.04, 0.03, 0.015) + vec3(1.0, 0.72, 0.3) * (0.12 * fres + lightCol * pow(max(dot(refl, L), 0.0), 80.0) * 1.5);
    }
    return t / k;
}

// The other players' marks: their slot over them, and how far they are when far, wherever they are in the view
float playerMark(vec3 rd, vec3 camEye, vec4 camRot, float fov, out vec3 tint)
{
    tint = vec3(1.0);
    vec3 cf = rgQuatRotate(camRot, vec3(1.0, 0.0, 0.0));
    vec3 cl = rgQuatRotate(camRot, vec3(0.0, 1.0, 0.0));
    vec3 cu = rgQuatRotate(camRot, vec3(0.0, 0.0, 1.0));
    vec3 M = Mode == 2 ? AvPos + AvUp * (2.15 / 0.0254) : Position + rgQuatRotate(Rotation, vec3(0.0, 0.0, 1.0)) * (3.5 / 0.0254);
    vec3 toM = M - camEye;
    float dist = length(toM) * 0.0254;
    float mz = dot(toM, cf);
    float fz = dot(rd, cf);
    if (mz <= 0.0 || fz <= 1e-4) return 0.0;
    float tf = tan(radians(fov) * 0.5);
    vec2 uv = vec2(dot(rd, -cl), dot(rd, cu)) / fz / tf;
    vec2 uvM = vec2(dot(toM, -cl), dot(toM, cu)) / mz / tf;
    float px = 0.008;
    float v = label(uv, uvM + vec2(-4.0 * px, px * 1.5), px, 0x3050 + ((Slot + 1) << 8), 0, 0, 2);
    // a small arrow under it
    vec2 a = (uv - uvM) / px;
    if (a.y < 0.5 && a.y > -2.0 && abs(a.x) < (a.y + 2.0) * 0.6) v = 1.0;
    if (dist > 60.0) v = max(v, number(uv, uvM + vec2(-6.0 * px, px * 7.5), px * 0.8, dist, 5, 0) * 0.8);
    float hue = float(Slot) * 0.785;
    tint = 0.55 + 0.45 * cos(vec3(0.0, 2.1, 4.2) + hue);
    return clamp(v, 0.0, 1.0);
}

// ---------------------------------------------------------------- attitude thrusters, space dust (as Ringgate's)

// Brief faint wisps of cold gas from the jets that fire for the turn being made (ship space)
float rcsPuff(vec3 o, vec3 d, float tMax, vec3 at, vec3 dir, float power)
{
    if (power < 0.01) return 0.0;
    float len = 0.025 + 0.06 * power;
    vec3 w0 = o - at;
    float bb = dot(d, dir);
    float dd = dot(d, w0);
    float ee = dot(dir, w0);
    float denom = max(1.0 - bb * bb, 1e-5);
    float sp = clamp((ee - bb * dd) / denom, 0.0, len);
    vec3 pp = at + dir * sp;
    float t = dot(pp - o, d);
    if (t < 0.0 || t > tMax) return 0.0;
    float dist = length(o + d * t - pp);
    float s = sp / len;
    float w = 0.0025 + 0.3 * sp;
    float mist = exp(-dist * dist / (w * w)) * (1.0 - s) * (1.0 - s) * (0.0035 / w);
    float flicker = 0.85 + 0.15 * sin(iTime * 47.0 + at.x * 31.0 + at.z * 17.0);
    return mist * power * flicker;
}

vec3 rcs(vec3 o, vec3 d, float tMax, float scale)
{
    if (scale <= 0.0) return vec3(0.0);
    vec3 p = sign(AngAccel) * smoothstep(0.12, 1.2, abs(AngAccel));
    float yaw = p.x;
    float pitch = p.y;
    float roll = p.z;
    float v = 0.0;
    v += rcsPuff(o, d, tMax, vec3(0.0, -0.16, 0.7), vec3(0.0, -1.0, 0.0), pitch);
    v += rcsPuff(o, d, tMax, vec3(0.0, -0.06, 0.7), vec3(0.0, 1.0, 0.0), -pitch);
    v += rcsPuff(o, d, tMax, vec3(0.0, 0.02, -0.72), vec3(0.0, 1.0, 0.0), pitch);
    v += rcsPuff(o, d, tMax, vec3(0.0, -0.18, -0.72), vec3(0.0, -1.0, 0.0), -pitch);
    v += rcsPuff(o, d, tMax, vec3(-0.06, -0.11, 0.7), vec3(-1.0, 0.0, 0.0), yaw);
    v += rcsPuff(o, d, tMax, vec3(0.06, -0.11, 0.7), vec3(1.0, 0.0, 0.0), -yaw);
    v += rcsPuff(o, d, tMax, vec3(0.13, -0.08, -0.72), vec3(1.0, 0.0, 0.0), yaw);
    v += rcsPuff(o, d, tMax, vec3(-0.13, -0.08, -0.72), vec3(-1.0, 0.0, 0.0), -yaw);
    v += rcsPuff(o, d, tMax, vec3(1.1, 0.27, -0.35), vec3(0.0, 1.0, 0.0), roll);
    v += rcsPuff(o, d, tMax, vec3(-1.1, 0.19, -0.35), vec3(0.0, -1.0, 0.0), roll);
    v += rcsPuff(o, d, tMax, vec3(1.1, 0.19, -0.35), vec3(0.0, -1.0, 0.0), -roll);
    v += rcsPuff(o, d, tMax, vec3(-1.1, 0.27, -0.35), vec3(0.0, 1.0, 0.0), -roll);
    return vec3(0.75, 0.82, 0.9) * v * 0.22 * scale;
}

vec3 dustHash(vec3 p)
{
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
}

// Space dust: sparse motes fixed in space near the camera (o, d in units), showing speed and drift where nothing
// else is near
vec3 spaceDust(vec3 o, vec3 d, float tMax, float pixel)
{
    vec3 col = vec3(0.0);
    float cell = 2.5;
    vec3 p = o / cell;
    vec3 i = floor(p);
    vec3 stepDir = sign(d);
    vec3 tDelta = abs(1.0 / max(abs(d), vec3(1e-6)));
    vec3 tNext = (i + max(stepDir, 0.0) - p) / (d + vec3(1e-9));
    tNext = max(tNext, vec3(0.0));
    for (int k = 0; k < 18; k++) {
        vec3 h = dustHash(i + 71.3);
        if (h.x < 0.35) {
            vec3 mote = (i + 0.2 + 0.6 * dustHash(i + 5.1)) * cell;
            float t = dot(mote - o, d);
            if (t > 0.05 && t < tMax) {
                float dist = length(o + d * t - mote);
                float w = max(0.004, pixel * t * 0.8);
                col += vec3(0.85, 0.82, 0.78) * (0.004 / w) * (0.004 / w) * exp(-dist * dist / (w * w)) * smoothstep(40.0, 10.0, t) * 0.6;
            }
        }
        if (tNext.x < tNext.y && tNext.x < tNext.z) { i.x += stepDir.x; tNext.x += tDelta.x; }
        else if (tNext.y < tNext.z) { i.y += stepDir.y; tNext.y += tDelta.y; }
        else { i.z += stepDir.z; tNext.z += tDelta.z; }
    }
    return col;
}

// ---------------------------------------------------------------- the cockpit's screen: the radar
//
// You in the middle, nose up; the stars (or the black hole), planets, the wormhole's mouths, the rings, the walkable
// planet and the other players, on one logarithmic scale out to 8000 units (as Ringgate's)

#define RADAR_C vec3(-0.01965, 0.05495, 0.20105)
#define RADAR_UP normalize(vec3(0.0, 0.0101, 0.0033))
#define RADAR_HALF 0.0052

float radarRange(float dist)
{
    return clamp(log(1.0 + dist / 20.0) / log(1.0 + 8000.0 / 20.0), 0.0, 0.97);
}

float pixMark(vec2 s, vec2 at, float px, int kind)
{
    vec2 g = floor((s - at) / px + 0.5);
    float ax = abs(g.x);
    float ay = abs(g.y);
    if (ax > 6.0 || ay > 6.0) return 0.0;
    bool on = false;
    if (kind == 0) on = ax + ay <= 1.0;
    else if (kind == 1) on = (ax <= 2.0 && ay == 0.0) || (ay <= 2.0 && ax == 0.0) || (ax == ay && ax <= 1.0);
    else if (kind == 2) on = (max(ax, ay) == 2.0 && !(ax == 2.0 && ay == 2.0)) || (ax == 0.0 && ay == 0.0);
    else if (kind == 3) on = max(ax, ay) == 2.0 && !(ax == 2.0 && ay == 2.0);
    else if (kind == 4) on = max(ax, ay) == 3.0;
    else if (kind == 5) on = abs(length(g) - 2.5) < 0.75;
    else if (kind == 7) on = ax + ay <= 2.0 && ax + ay >= 1.0;
    else on = (g.y == 2.0 && ax == 0.0) || (g.y == 1.0 && ax <= 1.0) || (g.y == 0.0 && ax <= 2.0) || (g.y == -1.0 && ax == 2.0);
    return on ? 1.0 : 0.0;
}

// One thing on the radar (where, kind, name), into marks
void radarBody(inout vec3 marks, vec2 s, float px, vec3 where, int kind, int name, int letters, vec3 tint)
{
    vec3 r = rgQuatRotate(Rotation, vec3(0.0, -1.0, 0.0));
    vec3 u = rgQuatRotate(Rotation, vec3(0.0, 0.0, 1.0));
    vec3 f = rgQuatRotate(Rotation, vec3(1.0, 0.0, 0.0));
    vec3 rel = (where - Position) / RG_UNIT;
    float dist = length(rel);
    if (dist > 9000.0) return;                      // (another system's)
    vec2 lxz = vec2(dot(rel, r), dot(rel, f));
    vec2 at = length(lxz) > 1e-4 ? normalize(lxz) * radarRange(dist) : vec2(0.0);
    if (length(s - at) > 0.3) return;
    float mark = pixMark(s, at, px, kind);
    float txt = name != 0 ? label(s, at + vec2(px * 4.0, -px * 2.0), px, name, 0, 0, letters) : 0.0;
    marks = max(marks, tint * clamp(mark + txt * 0.85, 0.0, 1.0));
}

// The screen at s (-1..1 across), pw its pixel's size there
vec3 radar(vec2 s, float pw)
{
    float r = length(s);
    if (r > 1.0) return vec3(0.0);
    vec3 green = vec3(0.15, 0.85, 0.45);
    vec3 c = vec3(0.0, 0.035, 0.022);
    float ring = 1.0 - smoothstep(pw * 0.6, pw * 1.6, min(abs(r - 1.0 / 3.0), abs(r - 2.0 / 3.0)));
    float rim = 1.0 - smoothstep(pw * 1.0, pw * 2.2, abs(r - 0.985));
    float cross2 = (1.0 - smoothstep(pw * 0.5, pw * 1.3, min(abs(s.x), abs(s.y)))) * step(r, 0.98);
    c += green * (0.35 * ring + 0.18 * cross2) + vec3(0.3, 1.0, 0.6) * rim * 0.8;
    float sweep = mod(iTime * 1.6, RG_TAU);
    float behind = mod(sweep - mod(atan(s.x, s.y), RG_TAU), RG_TAU);
    c += vec3(0.1, 0.8, 0.35) * exp(-behind * 3.0) * 0.15 * step(r, 0.98);
    float px = 0.0125;
    vec3 marks = vec3(0.0);
    for (uint i = 0u; i < Star_Count(); i++)
        radarBody(marks, s, px, sgEntityPosition(Star_Get_Entity(i)), 1, 0x4E5553, 3, vec3(1.0, 0.85, 0.3));            // SUN
    for (uint i = 0u; i < BlackHole_Count(); i++)
        radarBody(marks, s, px, sgEntityPosition(BlackHole_Get_Entity(i)), 2, 0x4842, 2, vec3(1.0, 0.55, 0.2));          // BH
    for (uint i = 0u; i < WormholeMouth_Count(); i++)
        radarBody(marks, s, px, sgEntityPosition(WormholeMouth_Get_Entity(i)), 3, 0x4857, 2, vec3(0.3, 0.9, 1.0));       // WH
    for (uint i = 0u; i < Planet_Count(); i++) {
        int k = Planet_Get_Kind(i);
        int name = k == 0 ? 0x52454D : (k == 1 ? 0x524145 : (k == 3 ? 0x52414D : (k == 4 ? 0x50554A : (k == 5 ? 0x544153
                 : (k == 6 ? 0x4C494D : (k == 7 ? 0x4E414D : (k == 8 ? 0x4D4445 : 0)))))));                                 // MER EAR MAR JUP SAT MIL MAN EDM
        radarBody(marks, s, px, sgEntityPosition(Planet_Get_Entity(i)), 0, name, 3, vec3(0.35, 1.0, 0.55));
    }
    for (uint i = 0u; i < TerrainPlanet_Count(); i++)
        if (rgPlanetWhole(i)) radarBody(marks, s, px, sgEntityPosition(TerrainPlanet_Get_Entity(i)), 5, 0x4E4C50, 3, vec3(0.5, 0.8, 1.0));    // PLN
    for (uint i = 0u; i < Ringworld_Count(); i++)
        radarBody(marks, s, px, sgEntityPosition(Ringworld_Get_Entity(i)), 4, 0x474E4952, 4, vec3(0.9, 1.0, 0.4));      // RING
    for (uint i = 0u; i < Starfighter_Count(); i++) {
        int sl = Starfighter_Get_Slot(i);
        if (sl == Slot || !Starfighter_Get_Connected(i) || Starfighter_Get_Mode(i) == 0) continue;
        vec3 at = Starfighter_Get_Mode(i) == 2 ? Starfighter_Get_Av(i)[0].xyz : sgEntityPosition(Starfighter_Get_Entity(i));
        radarBody(marks, s, px, at, 7, 0x3050 + ((sl + 1) << 8), 2, 0.55 + 0.45 * cos(vec3(0.0, 2.1, 4.2) + float(sl) * 0.785));
    }
    c += marks;
    c = mix(c, vec3(1.0), pixMark(s, vec2(0.0), px, 6));
    return c;
}

// ---------------------------------------------------------------- drawing the ship (and the cockpit, from inside)

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    if (Mode == 0 || !Connected) return false;
    bool mine = Slot == iPlayer;
    // (another player's ship in a wormhole's throat is the Wormhole Mouth's to draw, along its bent rays)
    bool inThroat = !mine && Mode == 1 && Throat != 0u;
    // (shot down: the ship is gone, its Weapons draws it blowing up)
    bool down = Mode == 1 && rgShipDown(EntityId);
    bool hidden = inThroat || down;
    gMeshSlot = Starfighter_Get_Meshes(ComponentIndex);
    float k = RG_UNIT;
    vec3 o = rgPointIn(ro, Position, Rotation, k);
    vec3 d = rgDirIn(rd, Rotation);
    // the camera's own view: the ray from its exact eye in ship space, along the ship's frame as the camera sees it
    // (no jitter far from the origin, and right through a wormhole's throat, where the ship may be on the other side)
    bool own = mine && sgRayLevel == 0 && length(ro - CamEye) < 20.0;
    bool cockpit = own && Mode == 1 && Blend < 0.5 && !down;
    if (own) {
        vec3 r = normalize(cross(CamShipF, CamShipU));
        o = CamLocal;
        d = vec3(dot(rd, r), dot(rd, CamShipU), dot(rd, CamShipF));
    }
    vec3 sunCol = LightCol;
    vec3 L = LightShip;
    vec3 amb = vec3(0.075, 0.08, 0.1);
    bool drew = false;
    float tMax = hitT / k;
    if (cockpit && meshBase(1) > 0) {
        int tri;
        float tc = meshHitAt(meshBase(1), o, d, tri);
        int stri;
        mat3 sf = stickFrame(Turn);
        mat3 si = transpose(sf);
        vec3 ds = si * d;
        float ts = meshHitAt(meshBase(2), STICK_PIVOT + si * (o - STICK_PIVOT), ds, stri);
        bool stick = ts >= 0.0 && (tc < 0.0 || ts < tc);
        if (stick) { tc = ts; tri = stri; }
        if (tc >= 0.0 && tc < tMax) {
            if (!stick && meshIsGlass(tri)) {
                // the canopy: what is beyond, a little tinted, the sky's reflection at grazing angles
                vec3 gN = meshNormal(tri, d);
                float fres = 0.04 + 0.96 * pow(1.0 - abs(dot(gN, d)), 5.0);
                vec3 refl = reflect(d, gN);
                vec3 env = mix(vec3(0.02, 0.025, 0.035), vec3(0.08, 0.09, 0.11), refl.y * 0.5 + 0.5) + sunCol * pow(max(dot(refl, L), 0.0), 200.0) * 3.0;
                float slant = 1.0 - abs(dot(gN, d));
                color = mix(color * vec3(0.86, 0.92, 0.96) * (1.0 - fres) + env * fres, vec3(0.025, 0.035, 0.045), 0.05 + 0.12 * slant * slant);
                // the HUD on the glass
                float hudFade = 1.0 - smoothstep(0.25, 0.7, Blend);
                vec3 P = o + d * tc;
                vec3 rel = P - COCKPIT_EYE;
                vec3 relEye = P - o;
                if (hudFade > 0.0 && rel.z > 0.02 && relEye.z > 1e-4) {
                    vec2 huv = relEye.xy / relEye.z * 1.15;
                    vec2 suv = vec2(atan(rel.x, rel.z), atan(rel.y, length(rel.xz))) * 1.6;
                    float h = hud(huv, suv, 1.15, HudVel, length(HudVel), GLoad, clamp(max(Spool.x, 0.0) / 4.0, 0.0, 1.0), Room,
                                  HudThroat.x, HudThroat.y, HudF, HudU, HudR, HudMouth.xyz, HudMouth.w, HudRing.xyz, HudRing.w);
                    color += vec3(0.35, 1.0, 0.62) * h * hudFade * 1.4;
                }
                drew = true;
            } else {
                color = stick ? shadeMesh(tri, ds, si * L, sunCol, amb) : shadeMesh(tri, d, L, sunCol, amb);
                if (!stick) {
                    // the middle screen: the radar
                    vec3 rel = o + d * tc - RADAR_C;
                    vec2 q = vec2(rel.x, dot(rel, RADAR_UP));
                    if (abs(q.x) < RADAR_HALF && abs(q.y) < RADAR_HALF && abs(dot(rel, cross(vec3(1.0, 0.0, 0.0), RADAR_UP))) < 0.002)
                        color = radar(q / RADAR_HALF * 0.98, sgPixelAngle * tc / RADAR_HALF);
                }
                hitT = tc * k;
                return true;
            }
        }
    } else if (!hidden) {
        int tri;
        float t = meshHitAt(meshBase(0), o, d, tri);
        if (t >= 0.0 && t < tMax) {
            color = shadeMesh(tri, d, L, sunCol, amb);
            hitT = t * k;
            tMax = t;
            drew = true;
        }
    }
    if (Mode == 1 && !hidden) {
        float thrust = clamp(Spool.x * 0.4, 0.0, 1.0);
        vec3 ex = exhaust(o, d, tMax, thrust) + rcs(o, d, tMax, own ? smoothstep(0.35, 0.6, Blend) : 1.0);
        if (own) {
            // space dust round the camera, where nothing is near
            float dustAmount = smoothstep(30.0, 80.0, Room);
            if (dustAmount > 0.0) ex += spaceDust(ro / RG_UNIT, rd, hitT / RG_UNIT, sgPixelAngle) * dustAmount;
        }
        if (dot(ex, vec3(1.0)) > 1e-5) {
            color += ex;
            drew = true;
        }
    }
    // the view's own overlays: from outside a few readouts, and the prompts
    if (own) {
        vec3 cf = rgQuatRotate(CamRot, vec3(1.0, 0.0, 0.0));
        vec3 cl = rgQuatRotate(CamRot, vec3(0.0, 1.0, 0.0));
        vec3 cu = rgQuatRotate(CamRot, vec3(0.0, 0.0, 1.0));
        float fz = dot(rd, cf);
        if (fz > 1e-4) {
            vec2 uv = vec2(dot(rd, -cl), dot(rd, cu)) / fz / tan(radians(CamFov) * 0.5);
            float v = 0.0;
            if (Mode == 1) {
                float chaseView = smoothstep(0.5, 0.9, Blend);
                float px = 0.006;
                vec2 at = vec2(-iResolution.x / max(iResolution.y, 1.0) + 0.08, 0.88);
                float readout = label(uv, at, px, 0x445053, 0, 0, 3) + number(uv, at + vec2(0.36, 0.0), px, length(ShipVel) * 10.0, 5, 0)
                              + label(uv, at + vec2(0.4, 0.0), px, 0x532F4D, 0, 0, 3)
                              + (HudThroat.y < 0.5 ? label(uv, at - vec2(0.0, 0.06), px, 0x4c4f53, 0, 0, 3)
                                                   : label(uv, at - vec2(0.0, 0.06), px, 0x47524147, 0x55544e41, 0x41, 9));
                v = clamp(readout, 0.0, 1.0) * chaseView;
                color += vec3(0.35, 1.0, 0.62) * v;
            }
            float p = 0.0;
            if (Prompt == 1) p = prompt(uv, 0.012, 0x4C202046, 0x444E41, 7) * 0.9;          // F: LAND
            if (Prompt == 2) p = prompt(uv, 0.01, 0x43534544, 0x444E45, 7) * 0.7;           // DESCEND
            if (Prompt == 3) p = prompt(uv, 0.012, 0x42202046, 0x4452414F, 8) * 0.9;        // F: BOARD
            color = mix(color, Prompt == 2 ? vec3(0.8, 1.0, 0.85) : vec3(1.0, 0.95, 0.8), p);
            // and whether U lays a ring out flat or rolls it back up
            float pu = 0.0;
            if (UnrollPrompt == 1) pu = label(uv, vec2(-16.0 * 0.008, -0.72), 0.008, 0x4E552055, 0x4C4C4F52, 0, 8);                 // U UNROLL
            if (UnrollPrompt == 2) pu = label(uv, vec2(-18.0 * 0.008, -0.72), 0.008, 0x4F522055, 0x55204C4C, 0x50, 9);           // U ROLL UP
            color = mix(color, vec3(0.8, 1.0, 0.85), pu * 0.75);
            if (v > 0.0 || p > 0.0 || pu > 0.0) drew = true;
        }
    }
    // on foot: the crosshair
    if (own && Mode == 2) {
        vec3 f = rgQuatRotate(CamRot, vec3(1.0, 0.0, 0.0));
        float r = acos(clamp(dot(rd, f), -1.0, 1.0)) / max(sgPixelAngle, 1e-6);
        float mark = max(smoothstep(1.2, 0.0, abs(r - 9.0)), smoothstep(2.6, 1.4, r)) * 0.7;
        if (mark > 0.0) {
            color = mix(color, vec3(1.0), mark);
            drew = true;
        }
    }
    if (!mine) {
        // another player: their pilot on foot, and their mark
        if (Mode == 2) {
            vec3 pc;
            vec3 glow;
            float tp = pilotPixel(ro, rd, hitT, pc, glow);
            if (tp > 0.0) {
                color = pc;
                hitT = tp;
                drew = true;
            }
            if (dot(glow, vec3(1.0)) > 1e-4) {
                color += glow;
                drew = true;
            }
        }
        uint me = rgLocalShip();
        if (sgRayLevel == 0 && me != SG_NONE && !freeCamera()) {
            vec4 cam[5] = Starfighter_Get_Cam(me);
            if (length(ro - cam[0].xyz) < 20.0) {
                vec3 tint;
                float m = playerMark(rd, cam[0].xyz, cam[1], cam[0].w, tint);
                if (m > 0.0) {
                    color = mix(color, tint, m * 0.9);
                    drew = true;
                }
            }
        }
    }
    return drew;
}
