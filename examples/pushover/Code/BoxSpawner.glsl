//@ title "Box Spawner"
//@ category "Pushover"
//@ icon "add_box"
//@ description "Rains physics boxes onto the arena: each one is a GPU physics body with its own render instance, created on the GPU. Turn Rate up to see how many the GPU handles."
// s&box units: inches, Z up. Never stops: it keeps spawning at Rate. Boxes live in reserved physics body and scene
// instance slots (project.json "maxInstances" / "physics.maxBodies"); once every slot is in use, each new box reuses the
// oldest one, dropping it back in from the top. Boxes that fall off the world also drop back in.

[Property, Range(0, 20000), Title("Rate (boxes/s)")] float Rate = 1.0;
[Property, Group("Boxes"), Range(4, 60), Title("Min size (in)")] float MinSize = 12.0;
[Property, Group("Boxes"), Range(4, 60), Title("Max size (in)")] float MaxSize = 28.0;
[Property, Group("Boxes"), Range(10, 3000), Title("Density (kg/m³)")] float Density = 300.0;
[Property, Group("Spawn"), Title("Spread radius (in)")] float SpreadRadius = 400.0;
[Property, Group("Spawn"), Title("Fall-off height (in)")] float KillHeight = -800.0;
[Property, Group("Slots"), Title("First physics body slot")] int BodySlotBase = 512;
[Property, Group("Slots"), Title("First scene instance slot")] int InstanceSlotBase = 512;
[Property, Group("Slots"), Title("Mesh index (box)")] int MeshIndex = 0;
[Property, Group("Slots"), Title("Slots (must fit project.json limits)")] int SlotCount = 60000;

[State] float Pending;    // fractional boxes owed by Rate
[State] int Count;        // slots in use (grows to SlotCount)
[State] int Oldest;       // next slot to reuse once every slot is in use
[State] int Spawned;      // boxes spawned in total, ever
[State] int RecycleCursor;

#define SG_BODYF_EXPORT 1024u   // the body writes its transform into its scene instance (user id = slot)

uint spHash(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float spRand(uint seed) { return float(spHash(seed) & 0xFFFFFFu) / 16777216.0; }

vec3 spawnPoint(uint seed)
{
    float a = spRand(seed) * 6.2831853, r = sqrt(spRand(seed + 1u)) * SpreadRadius;
    return Position + vec3(cos(a) * r, sin(a) * r, spRand(seed + 2u) * 200.0);   // around and above this object
}

vec4 spinRotation(uint seed)
{
    vec4 q = vec4(spRand(seed) - 0.5, spRand(seed + 1u) - 0.5, spRand(seed + 2u) - 0.5, spRand(seed + 3u) - 0.5);
    return length(q) > 1e-4 ? normalize(q) : vec4(0.0, 0.0, 0.0, 1.0);
}

// The look of box i depends only on i, so every machine draws the host's boxes the same way.
float boxHalfMeters(uint i) { return mix(MinSize, MaxSize, spRand(i * 9781u + 17u)) * 0.5 * SG_INCH; }
vec3 boxColor(uint i)
{
    vec3 hue = clamp(abs(fract(spRand(i * 9781u + 28u) + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    return mix(vec3(0.9), hue, 0.8);
}
void makeInstance(uint i, vec3 pos, vec4 rot)
{
    uint slot = uint(InstanceSlotBase) + i;
    sg_instances[slot].position = vec4(pos, 0.0);
    sg_instances[slot].rotation = rot;
    sg_instances[slot].scale = vec4(vec3(2.0 * boxHalfMeters(i) / 1.27), uintBitsToFloat(packUnorm4x8(vec4(boxColor(i), 1.0))));
    sg_instances[slot].mesh = uint(MeshIndex);
    sg_instances[slot].material = SG_NONE;
    sg_instances[slot].entityId = 0u;
    sg_instances[slot].flags = SG_INSTANCE_ALIVE | SG_INSTANCE_VISIBLE | SG_INSTANCE_SHADOW | SG_INSTANCE_DYNAMIC;
}

void OnFixedUpdate()
{
    float dt = iTickDelta;
    if (iNetRole == 2) {
        // the host spawns and simulates; its bodies arrive with physics snapshots. Make the render instances for them
        // (512 checked per tick); physics then drives them like on the host.
        int checkN = min(Count, 512);
        uint cur = sg_state[3];
        for (int k = 0; k < checkN; k++) {
            uint i = (cur + uint(k)) % uint(max(Count, 1));
            uint body = uint(BodySlotBase) + i;
            if (sg_instances[uint(InstanceSlotBase) + i].flags == 0u && sgBodyAlive(body))
                makeInstance(i, sgBodyPosition(body), sgBodyRotation(body));
        }
        if (Count > 0) sg_state[3] = (cur + uint(checkN)) % uint(Count);
        return;
    }
    int cap = max(SlotCount, 1);

    // spawn Rate boxes per second (at most 512 per tick); new slots first, then reuse the oldest
    Pending = min(Pending + Rate * dt, 512.0);
    int n = int(Pending);
    int fresh = min(n, cap - Count);
    for (int k = 0; k < n; k++) {
        if (k >= fresh) {   // every slot is in use: drop the oldest box back in from the top
            uint ob = uint(BodySlotBase + Oldest);
            uint seed = uint(Spawned + k) * 2654435761u;
            sgSetTransformSbox(ob, spawnPoint(seed), spinRotation(seed + 7u));
            sgSetVelocitySbox(ob, vec3(0.0), vec3(0.0));
            sgWakeBody(ob);
            Oldest = (Oldest + 1) % cap;
            continue;
        }
        uint i = uint(Count + k);
        uint body = uint(BodySlotBase) + i, slot = uint(InstanceSlotBase) + i;
        uint seed = i * 9781u + 17u;
        vec3 pos = sgFromSbox(spawnPoint(seed + 3u));
        vec4 rot = spinRotation(seed + 7u);
        float halfM = boxHalfMeters(i);                                         // meters
        makeInstance(i, pos, rot);
        sgSpawnBodyEx(body, SG_BODY_DYNAMIC, SG_SHAPE_BOX, pos, rot, vec3(halfM), Density, 0.6, 0.05,
                      vec3(0.0), vec3(0.0), 1.0, 0u, 0u, slot);
        sgSetBodyFlags(body, SG_BODYF_EXPORT, 0u);
    }
    Count += fresh;
    Spawned += n;
    Pending -= float(n);

    // recycle: check 256 boxes per tick; any that fell off the world drops back in
    int check = min(Count, 256);
    for (int k = 0; k < check; k++) {
        int i = (RecycleCursor + k) % max(Count, 1);
        uint body = uint(BodySlotBase + i);
        if (!sgBodyAlive(body) || sgBodyPositionSbox(body).z >= KillHeight) continue;
        uint seed = uint(i) * 131u + uint(iTick);
        sgSetTransformSbox(body, spawnPoint(seed), spinRotation(seed + 7u));
        sgSetVelocitySbox(body, vec3(0.0), vec3(0.0));
        sgWakeBody(body);
    }
    if (Count > 0) RecycleCursor = (RecycleCursor + check) % Count;
}
