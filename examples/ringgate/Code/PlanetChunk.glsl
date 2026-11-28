//@ title "Planet Chunk"
//@ category "Ringgate"
//@ icon "broken_image"
//@ description "One piece of the walkable planet's fracture (tools/planet-chunks.mjs, baked by make-scene.mjs): a Voronoi cell of its ball, which the shattered Terrain Planet draws where the chunk is (planet_chunks.glsl: its own data traced in the chunk's frame clipped to its planes, its cut faces rock, molten and glowing when fresh). Its rigid body (a convex hull) lies still and unseen until the planet shatters (TerrainPlanet.Shatter); then it is put where the turning planet has it and flies apart with the others, spinning gently. Pilots and ships land and walk on it in its frame (Starfighter), the planet's old down kept."

#include "rg_common.glsl"
#include "rg_view.glsl"

[Property, Title("Planet (cut from)")] Entity Planet;
[Property, Range(0, 24)] int PlaneCount = 0;
[Property, Title("Cut planes (planet frame: n, d)")] vec4 Planes[16];       // n . x <= d (metres, the planet's data frame)
[Property, Title("Cut planes 17-24")] vec4 Planes2[8];
[Property, Title("Centroid, radius (metres)")] vec4 Centroid;
[State] bool Launched;                                                     // set flying (once the planet shattered)
[Local] float BrokeAt = -1.0;                                              // (each frame: when its planet went to pieces, -1 whole; which)
[Local] int PlanetIndex = -1;

#include "planet_look.glsl"
#include "planet_chunks.glsl"


// The planet this chunk is cut from, and when it shattered (-1 not yet)
uint chPlanet(out float shattered)
{
    uint pi = Planet != 0u ? TerrainPlanet_Find(Planet) : SG_NONE;
    shattered = pi != SG_NONE ? TerrainPlanet_Get_Broken(pi).x : -1.0;
    return pi;
}

// Where the planet's frame stands now (its turn at the clock), as an s&box rotation
vec4 chPlanetFrame(uint pi, float clock, out vec3 pos)
{
    uint pe = TerrainPlanet_Get_Entity(pi);
    pos = sgEntityPosition(pe);
    vec4 rot = sgEntityRotation(pe);
    float day = TerrainPlanet_Get_DayLength(pi);
    float spin = day > 0.0 ? clock * RG_TAU / day : 0.0;
    return rgQuatLook(plDirOut(vec3(0.0, 0.0, 1.0), rot, spin), plDirOut(vec3(0.0, 1.0, 0.0), rot, spin));
}

float chHash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }

void OnFixedUpdate()
{
    float shattered;
    uint pi = chPlanet(shattered);
    if (pi == SG_NONE || Body == SG_NONE) return;
    float now = rgClock();
    // (whole, it lies still, asleep and unseen: the planet draws itself. A tick before the players step onto the
    // pieces, Starfighter's chunkUnder, they are put where the turning planet has them and set flying)
    if (shattered < 0.0 || now < shattered - 0.03) {
        Launched = false;
        return;
    }
    if (Launched) return;
    Launched = true;
    vec3 pos;
    vec4 q = chPlanetFrame(pi, shattered, pos);
    // (the body's origin is its centre of mass, offset in the GameObject's frame)
    vec4 er = normalize(Rotation);
    vec3 offP = rgQuatRotate(rgQuatConj(er), sgBodyPositionSbox(Body) - Position);
    vec4 offR = rgQuatMul(rgQuatConj(er), sgBodyRotationSbox(Body));
    sgSetTransformSbox(Body, pos + rgQuatRotate(q, offP), normalize(rgQuatMul(q, offR)));
    // the planet goes to pieces: flying out from the blast (the nearer, the faster), turning slowly
    vec4 blast = TerrainPlanet_Get_Blast(pi);              // (where it was hit, planet frame; how hard)
    vec3 c = Centroid.xyz;
    vec3 out_ = normalize(c + 1e-3);
    float near = 1.0 - clamp(length(c - blast.xyz) / (2.6 * 1300.0), 0.0, 1.0);
    float h = chHash(float(EntityId) * 1.37);
    float speed = (8.0 + 22.0 * near * near + 6.0 * h) * max(blast.w, 0.3);          // metres a second
    vec3 spinAxis = normalize(vec3(chHash(float(EntityId) * 3.1) - 0.5, chHash(float(EntityId) * 5.7) - 0.5, chHash(float(EntityId) * 7.3) - 0.5));
    float spinRate = 0.01 + 0.04 * chHash(float(EntityId) * 9.1);   // radians a second
    vec3 vW = plDirOut(out_, q, 0.0) * (speed / 0.0254);
    vec3 wW = plDirOut(spinAxis, q, 0.0) * spinRate;
    sgSetBodyType(Body, 2, 0.0);                       // (dynamic)
    sgSetVelocitySbox(Body, vW, wW);
}

void OnUpdate()
{
    float shattered;
    uint pi = chPlanet(shattered);
    BrokeAt = shattered;
    PlanetIndex = pi == SG_NONE ? -1 : int(pi);
}

// Once its planet is in pieces: this chunk where it has flown (planet_chunks.glsl). Before, nothing (decided from this
// instance's own fields, so the whole planet costs nothing more)
bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    if (BrokeAt < 0.0 || rgFrameClock() < BrokeAt || PlanetIndex < 0) return false;
    uint pi = uint(PlanetIndex);
    gWorldSlot = TerrainPlanet_Get_World(pi);
    gAtlasSlot = TerrainPlanet_Get_Atlas(pi);
    if (rwW(0).x < 0.5) return false;
    uint te = TerrainPlanet_Get_Entity(pi);
    uint star = TerrainPlanet_Get_Star(pi);
    gChSunW = star != 0u ? normalize(sgEntityPosition(star) - sgEntityPosition(te)) : vec3(0.0, 0.0, 1.0);
    gPSunCol = TerrainPlanet_Get_SunColor(pi) * TerrainPlanet_Get_SunIntensity(pi);
    rwPixel = sgPixelAngle;
    return chunkPixel(pi, BrokeAt, ro, rd, hitT, color);
}
