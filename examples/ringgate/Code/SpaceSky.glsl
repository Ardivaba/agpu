//@ title "Space Sky"
//@ category "Ringgate"
//@ icon "auto_awesome"
//@ order -10
//@ description "The galaxy behind everything: its band, core, dust, a nebula and stars, drawn at the far plane. With a Radius it is the sky only for views from within that distance of its GameObject (one per star system: rays coming out of a wormhole get the other system's sky)."

#include "rg_common.glsl"
#include "space_sky.glsl"

[Property, Range(0, 1), Title("Look (0 Sol's, 1 Gargantua's)")] int Look = 0;
[Property, Range(0, 2)] float Brightness = 0.6;
[Property, Title("Radius (in, 0 = everywhere)")] float Radius = 0.0;

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    if (hitT < RG_SKY_T) return false;
    if (Radius > 0.0 && length(ro - Position) > Radius * max(Scale.x, 1e-6)) return false;
    // (the galaxy in Ringgate's frame, turned with this GameObject)
    vec3 d = rgDirIn(rd, Rotation);
    vec3 band = skyRinggate(d, sgPixelAngle, Look == 0 ? 1.0 : -1.0);
    color = band * Brightness;
    hitT = RG_SKY_T;
    return true;
}
