// What is inside a wormhole's throat, met along the bent rays (the Wormhole Mouth's geodesic march calls
// rgThroatStep on every step, wormhole.glsl's W_STEP_HOOK): each thing as the mouth being drawn measures it, at
// throat coordinates (l, n) with its frame (forward, up) as wormhole-space vectors, the throat taken as flat across
// its size. So a ship flying through is seen exactly where the light from it comes from: falling into the mouth,
// stretched round the throat, and out of the other mouth.
//
// Kinds: RG_TO_SHIP (the starfighter's mesh, rg_ship.glsl; p = (thrust, 0, 0, 0)), RG_TO_GLOW (a glowing capsule along
// forward, e.g. a bolt: p = (half length, radius, 0, 0), c its colour), RG_TO_MISSILE (ships.bin's mesh 3 and its motor's
// flare behind it: p = (burn, 0, 0, 0)). rgThroatCollect lists the other players' ships, then the weapons' bolts and
// missiles (rg_weapons_throat.glsl's rgWeaponsThroatObjects, through rgThroatPush; each thing's state kept as the
// ships keep theirs: Throat, ThroatExit, TL, TN, TF, TU).
//
// Include after rg_throat.glsl, rg_view.glsl and rg_ship.glsl.

#ifndef RG_THROAT_OBJECTS_GLSL
#define RG_THROAT_OBJECTS_GLSL 1

#define RG_TO_SHIP 0
#define RG_TO_GLOW 1
#define RG_TO_MISSILE 2
#define RG_TO_MAX 16

uint gToMouth = 0u;             // (the mouth being drawn, and its exit)
uint gToExitMouth = 0u;

int gToN = 0;
int gToKind[RG_TO_MAX];
float gToL[RG_TO_MAX];
vec3 gToN3[RG_TO_MAX];
vec3 gToF[RG_TO_MAX];
vec3 gToU[RG_TO_MAX];
vec3 gToLight[RG_TO_MAX];       // (ship: towards the light, ship space)
vec3 gToCol[RG_TO_MAX];         // (ship: the light's colour; glow: its colour)
vec4 gToP[RG_TO_MAX];
float gToPath = 0.0;            // how far the ray has come (units)
float gToStart = 0.0;           // how far the camera is from where the march starts (units): glows stay a pixel or more wide
bool gToHit = false;
vec3 gToHitCol = vec3(0.0);
vec3 gToGlow = vec3(0.0);       // light picked up on the way (exhausts, glowing things)

// Add a thing in the throat of the wormhole whose mouths are throat / exitM (as the thing measures it), for the mouth
// being drawn (mouth, its exit exitMouth); false if it is in another wormhole or the list is full
bool rgThroatAdd(uint mouth, uint exitMouth, int kind, uint throat, uint exitM, float l, vec3 n, vec3 f, vec3 u,
                 vec3 light, vec3 col, vec4 p)
{
    if (gToN >= RG_TO_MAX || throat == 0u) return false;
    if (throat != mouth && (throat != exitMouth || exitM != mouth)) return false;
    // (one entered from the other mouth is measured as this one measures it by rgThroatConvert, once for the list:
    // inlined at each call site here it would cost the mouth's march registers)
    gToKind[gToN] = throat != mouth ? -1 - kind : kind;
    gToL[gToN] = l;
    gToN3[gToN] = n;
    gToF[gToN] = f;
    gToU[gToN] = u;
    gToLight[gToN] = light;
    gToCol[gToN] = col;
    gToP[gToN] = p;
    gToN++;
    return true;
}

// A thing in its own throat coordinates (throat: the mouth whose side is l > 0, exitM the other; f, u wormhole-space
// vectors), for the mouth being drawn: kind 1 a bolt (param.rgb its colour, param.w its length; radius its core's),
// kind 2 a missile (param.x its motor's burn 0..1); extras past the list's size are dropped
void rgThroatPush(uint throat, uint exitM, float l, vec3 n, vec3 f, vec3 u, int kind, float radius, vec4 param)
{
    bool glow = kind == 1;
    rgThroatAdd(gToMouth, gToExitMouth, glow ? RG_TO_GLOW : RG_TO_MISSILE, throat, exitM, l, n, f, u,
                glow ? vec3(0.0) : vec3(0.0, 1.0, 0.0), glow ? param.rgb : vec3(1.0),
                glow ? vec4(param.w * 0.5, radius, 0.0, 0.0) : vec4(param.x, 0.0, 0.0, 0.0));
}

// The list as the mouth being drawn measures it: things that entered from the other mouth turned into this one's
// coordinates (the same point and frame), every frame orthonormal
void rgThroatConvert()
{
    for (int k = 0; k < RG_TO_MAX; k++) {
        if (k >= gToN) break;
        float l = gToL[k];
        vec3 n = gToN3[k];
        vec3 f = gToF[k];
        vec3 u = gToU[k];
        if (gToKind[k] < 0) {
            gToKind[k] = -1 - gToKind[k];
            vec3 fw = rgRepToWorld(gToExitMouth, gToMouth, f, l, n);
            vec3 uw = rgRepToWorld(gToExitMouth, gToMouth, u, l, n);
            l = -l;
            n = -n;
            f = rgWorldToRep(gToMouth, gToExitMouth, fw, l, n);
            u = rgWorldToRep(gToMouth, gToExitMouth, uw, l, n);
        }
        f = normalize(f);
        gToL[k] = l;
        gToN3[k] = n;
        gToF[k] = f;
        gToU[k] = normalize(u - f * dot(u, f));
    }
}

#include "rg_weapons_throat.glsl"

// The things in the throat for this pixel: the other players' ships (this machine's own is drawn by its Starfighter),
// then the weapons'
void rgThroatCollect(uint mouth, uint exitMouth)
{
    gToMouth = mouth;
    gToExitMouth = exitMouth;
    gToN = 0;
    gToPath = 0.0;
    gToHit = false;
    gToGlow = vec3(0.0);
    uint me = rgLocalShip();
    for (uint i = 0u; i < Starfighter_Count(); i++) {
        if (i == me || !Starfighter_Get_Connected(i) || Starfighter_Get_Mode(i) != 1) continue;
        if (rgShipDown(Starfighter_Get_Entity(i))) continue;
        gMeshSlot = Starfighter_Get_Meshes(i);
        rgThroatAdd(mouth, exitMouth, RG_TO_SHIP, Starfighter_Get_Throat(i), Starfighter_Get_ThroatExit(i),
                    Starfighter_Get_TL(i), Starfighter_Get_TN(i), Starfighter_Get_TF(i), Starfighter_Get_TU(i),
                    Starfighter_Get_LightShip(i), Starfighter_Get_LightCol(i),
                    vec4(clamp(Starfighter_Get_Spool(i).x * 0.4, 0.0, 1.0), 0.0, 0.0, 0.0));
    }
    rgWeaponsThroatObjects(mouth, exitMouth);
    rgThroatConvert();
}

// One step of a bent ray (from (l, phi) along p, b; h long, in the plane of e1, e2): the nearest thing on it, if any
bool rgThroatStep(float l, float phi, float p, float b, float h, vec3 e1, vec3 e2)
{
    if (gToN == 0) return false;
    float r = wR(l);
    vec3 n = cos(phi) * e1 + sin(phi) * e2;
    vec3 ephi = -sin(phi) * e1 + cos(phi) * e2;
    vec3 d = normalize(p * n + (b / r) * ephi);
    float best = 1e9;
    vec3 col = vec3(0.0);
    for (int k = 0; k < RG_TO_MAX; k++) {
        if (k >= gToN) break;
        // where the thing is from this point of the ray: along l, and round the throat at its radius
        vec3 ns = gToN3[k];
        float c = clamp(dot(n, ns), -1.0, 1.0);
        vec3 across = ns - n * c;
        float al = length(across);
        vec3 D = (gToL[k] - l) * n + (al > 1e-6 ? across / al * (acos(c) * r) : vec3(0.0));
        float reach = gToKind[k] == RG_TO_SHIP ? 2.4 : (gToKind[k] == RG_TO_MISSILE ? 0.6 : gToP[k].x + gToP[k].y * 4.0);
        float tc = clamp(dot(D, d), 0.0, h);
        if (length(D - d * tc) > reach) continue;           // (its bounding sphere misses this step)
        vec3 f = gToF[k];
        vec3 u = gToU[k];
        vec3 rt = normalize(cross(f, u));
        vec3 os = vec3(dot(-D, rt), dot(-D, u), dot(-D, f));
        vec3 ds = vec3(dot(d, rt), dot(d, u), dot(d, f));
        if (gToKind[k] == RG_TO_SHIP) {
            int tri;
            float t = meshHitAt(meshBase(0), os, ds, tri);
            bool hit = t >= 0.0 && t <= h * 1.05;
            if (gToP[k].x > 0.0) gToGlow += exhaust(os, ds, hit ? t : h, gToP[k].x);
            if (hit && t < best) {
                best = t;
                col = shadeMesh(tri, ds, gToLight[k], gToCol[k], vec3(0.075, 0.08, 0.1));
            }
        } else if (gToKind[k] == RG_TO_MISSILE) {
            int tri;
            float t = meshHitAt(meshBase(3), os, ds, tri);
            bool hit = t >= 0.0 && t <= h * 1.05;
            // its motor's flare, a hot point just behind it
            vec3 tail = vec3(0.0, 0.0, -0.12);
            // (counted on the step where the ray passes nearest it, as wide as a pixel or more)
            float tu = dot(tail - os, ds);
            if (tu >= 0.0 && tu < (hit ? t : h)) {
                float dist = length(os + ds * tu - tail);
                float w = max(0.03, sgPixelAngle * (gToStart + gToPath + tu) * 1.2);
                gToGlow += (vec3(1.0, 0.85, 0.6) * 3.0 * exp(-dist * dist / (w * w))
                         + vec3(1.0, 0.45, 0.15) * 1.2 * exp(-dist * dist / (w * w * 9.0))) * gToP[k].x;
            }
            if (hit && t < best) {
                best = t;
                col = shadeMesh(tri, ds, gToLight[k], gToCol[k], vec3(0.075, 0.08, 0.1));
            }
        } else {
            // a glowing capsule along forward: its glow by the ray's nearest approach to its axis, over this step
            float hl = gToP[k].x;
            float rad = gToP[k].y;
            vec3 a = vec3(0.0, 0.0, -hl);
            vec3 ax = vec3(0.0, 0.0, 2.0 * hl);
            vec3 w = os - a;
            float ud = dot(ax, ds);
            float uu = dot(ax, ax);
            float den = uu - ud * ud;
            float sj = den > 1e-8 ? clamp((dot(w, ax) - ud * dot(w, ds)) / den, 0.0, 1.0) : 0.5;
            // (counted on the step where the ray passes nearest it, at least a pixel wide: a bolt's core and glow)
            float tu = dot(a + ax * sj - os, ds);
            if (tu >= 0.0 && tu < h) {
                float dist = length(os + ds * tu - (a + ax * sj));
                float w = max(rad, sgPixelAngle * (gToStart + gToPath + tu) * 0.8);
                gToGlow += gToCol[k] * (exp(-dist * dist / (w * w * 0.25)) * 4.0 + exp(-dist * dist / (w * w * 4.0)) * 2.0);
            }
        }
    }
    if (best < 1e8) {
        gToHit = true;
        gToHitCol = col;
        gToPath += best;
        return true;
    }
    gToPath += h;
    return false;
}

#endif
