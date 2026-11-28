//@ title "Star"
//@ category "Ringgate"
//@ icon "wb_sunny"
//@ order 10
//@ description "A sun: a glowing sphere with granulation and spots, and the glare round it that rays passing near it pick up. Rings and planets name it as their Star to be lit from it."

#include "rg_common.glsl"

[Property, Title("Radius (in)")] float StarRadius = 59055.0;              // 150 units (1.5 km)
[Property, Color] vec3 Tint = vec3(1.0, 0.88, 0.70);
[Property, Range(0, 20)] float Intensity = 4.0;
[Property, Range(0, 4), Title("Glare")] float GlareStrength = 1.0;

vec3 starSurface(vec3 n, vec3 d)
{
    float mu = max(dot(n, -d), 0.0);
    vec3 q = rgRotY(iTime * 0.01) * rgDirIn(n, Rotation);
    float gran = rgFbm(q * 22.0 + vec3(0.0, iTime * 0.05, 0.0), 4);
    float spots = smoothstep(0.72, 0.8, rgFbm(q * 4.0 + 11.0, 3)) * smoothstep(0.7, 0.2, abs(q.y));
    vec3 c = Tint * (0.32 + 0.68 * sqrt(mu)) * (0.75 + 0.5 * gran) * (1.0 - 0.7 * spots);
    c = mix(c * vec3(1.0, 0.72, 0.48), c, sqrt(mu));
    return c * Intensity;
}

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    float R = StarRadius * max(Scale.x, 1e-6);
    bool drew = false;
    float tExit;
    float t = rgSphere(ro, rd, Position, R, tExit);
    if (t > 0.0 && t < hitT) {
        color = starSurface(normalize(ro + rd * t - Position), rd);
        hitT = t;
        drew = true;
    }
    // the glare: light scattered round the sun, along rays that pass it before meeting anything
    float tc = dot(Position - ro, rd);
    if (tc > 0.0 && tc < hitT) {
        float b = length(ro + rd * tc - Position);
        float ahead = smoothstep(0.0, 0.25 * length(ro - Position), tc);
        color += Tint * (0.5 * pow(R / max(b, R), 2.4) + 0.06 * exp(-b / (R * 6.0))) * ahead * GlareStrength;
        drew = true;
    }
    return drew;
}

// The editor's Surface Up camera: away from the centre, claimed near the surface and fading out over a few radii
vec3 OnUpAt(vec3 pos, out float weight)
{
    float R = StarRadius * max(Scale.x, 1e-6);
    vec3 q = pos - Position;
    weight = 1.0 - smoothstep(1.5 * R, 4.0 * R, length(q));
    return q;
}
