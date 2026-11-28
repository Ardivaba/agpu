//@ title "Wormhole Mouth"
//@ category "Ringgate"
//@ icon "blur_circular"
//@ description "One mouth of Interstellar's wormhole (the Dneg metric of James, von Tunzelmann, Franklin and Thorne, 2015). Rays that enter its sphere follow the wormhole's geodesics and come out of its Exit mouth, wherever that is in the scene, or back out of this one. Give each mouth the other as its Exit."

#include "rg_common.glsl"
#include "space_sky.glsl"

[Property, Title("Exit (the other mouth)")] Entity Exit;
[Property, Range(0, 1), Title("Sky beyond the exit (0 Sol's, 1 Gargantua's)")] int ExitLook = 1;

// What is inside the throat (other players' ships, rg_throat_objects.glsl) is met along the bent rays, step by step
bool rgThroatStep(float l, float phi, float p, float b, float h, vec3 e1, vec3 e2);
#define W_STEP_HOOK rgThroatStep
#include "wormhole.glsl"
#include "rg_throat.glsl"
#include "rg_view.glsl"
#include "rg_ship.glsl"
#include "rg_throat_objects.glsl"

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    float k = RG_UNIT * max(Scale.x, 1e-6);            // inches per wormhole unit
    float tFar;
    float t0 = rgSphere(ro, rd, Position, rEsc() * k, tFar);
    if (t0 < 0.0 || t0 >= hitT) return false;
    // something already drawn inside the mouth's sphere (a ship flying through): it stays in front
    if (hitT < tFar) return false;
    // the ray in the mouth's frame, entering (or starting inside) the sphere; this mouth's side is +l
    vec3 xl = rgPointIn(ro + rd * t0, Position, Rotation, k);
    vec3 dl = rgDirIn(rd, Rotation);
    float r = max(length(xl), RHO);
    vec3 ne = normalize(xl);
    float l = t0 > 0.0 ? L_ESC : wInverse(r);
    float radial = dot(dl, ne);
    vec3 across = dl - radial * ne;
    float b = wR(l) * length(across);
    vec3 e2 = length(across) > 1e-6 ? normalize(across) : normalize(cross(ne, vec3(0.31, 0.77, 0.56)));
    float side;
    vec3 xo;
    vec3 dOut;
    float hitIn = hitT;
    vec3 colorIn = color;
    hitT = tFar;
    color = vec3(0.0);
    rgThroatCollect(EntityId, Exit);
    gToStart = max(t0, 0.0) / k;
    bool escaped = wormhole(l, radial, b, ne, e2, side, xo, dOut);
    color = gToGlow;                                   // (the glow of what the ray passed: exhausts, bolts)
    if (gToHit) {
        // a thing in the throat (another player's ship), along the bent ray
        color += gToHitCol;
        hitT = t0 + gToPath * k;
        return true;
    }
    if (!escaped) return true;        // trapped in the throat: dark
    // out of the exit mouth (side -1), or back out of this one
    bool through = side < 0.0 && Exit != 0u;
    vec3 mp = through ? sgEntityPosition(Exit) : Position;
    vec4 mr = through ? sgEntityRotation(Exit) : Rotation;
    float mk = through ? RG_UNIT * max(sgEntityScale(Exit).x, 1e-6) : k;
    // (out of the exit: its frame turned antipodal, see wormhole.glsl; wormhole() gives Ringgate's reflected exit)
    vec3 d2 = rgDirOut(through ? -dOut : dOut, mr);
    vec3 o2 = rgPointOut(through ? -xo : xo, mp, mr, mk) + d2 * (0.05 * mk);
    // hardly bent, back out of this mouth: leave the pixel to the straight ray (what is inside the sphere stays seen)
    if (!through && dot(d2, rd) > 0.99995 && dot(gToGlow, vec3(1.0)) < 1e-5) {
        hitT = hitIn;
        color = colorIn;
        return false;
    }
    if (sgCanContinue) sgContinueRay(o2, d2, vec3(1.0));       // what the ray meets beyond the exit
    else color += skyRinggate(rgFromLocal(d2), sgPixelAngle, (through ? ExitLook : 1 - ExitLook) == 0 ? 1.0 : -1.0) * 0.6;
    return true;
}
