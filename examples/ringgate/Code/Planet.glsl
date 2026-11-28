//@ title "Planet"
//@ category "Ringgate"
//@ icon "public"
//@ description "A ray traced planet in one of Ringgate's looks, lit by its Star. Its pole is the GameObject's local Z (Saturn's rings lie round it)."

#include "rg_common.glsl"

// 0 Mercury, 1 Earth, 2 the Moon, 3 Mars, 4 Jupiter, 5 Saturn (with rings), 6 Miller's, 7 Mann's, 8 Edmunds'
[Property, Range(0, 8)] int Kind = 1;
[Property, Title("Radius (in)")] float PlanetRadius = 2520.0;             // the Earth's 6.4 units
[Property, Title("Star (lights it)")] Entity Star;
[Property, Color] vec3 SunColor = vec3(1.0, 1.0, 1.0);
[Property, Range(0, 5)] float SunIntensity = 1.3;
[Property, Range(0, 2), Title("Spin (rad/s)")] float SpinRate = 0.02;

vec3 planetLight(vec3 x)
{
    vec3 s = Star != 0u ? sgEntityPosition(Star) : Position + vec3(1e9, 0.0, 0.0);
    return normalize(s - x);
}

// Saturn's rings at a point of their plane: how much they cover, from rr = distance from the centre / radius
float saturnRingAlpha(float rr)
{
    if (rr < 1.24 || rr > 2.27) return 0.0;
    float band = 0.35 + 0.65 * rgNoise(vec3(rr * 70.0, 1.3, 2.7)) * (0.55 + 0.45 * rgNoise(vec3(rr * 15.0, 4.1, 0.2)));
    band *= smoothstep(0.012, 0.035, abs(rr - 1.95));
    band *= rr < 1.52 ? 0.3 : 1.0;
    return band * 0.85 * smoothstep(1.24, 1.28, rr) * smoothstep(2.27, 2.2, rr);
}

// The surface at unit normal n (s&box world), seen along d, sunlit from L (lit: shadowed fraction)
vec3 planetSurface(vec3 n, vec3 d, vec3 L, float lit)
{
    vec3 nl = rgDirIn(n, Rotation);                  // its own frame (Ringgate's axes: y is the pole)
    vec3 q = rgRotY(iTime * SpinRate + float(Kind)) * nl;
    float ndl = dot(n, L);
    vec3 sun = SunColor * SunIntensity;
    vec3 albedo;
    float wrap = 0.0;
    vec3 extra = vec3(0.0);
    vec3 air = vec3(0.0);
    float airK = 0.5;
    if (Kind == 0) {
        albedo = mix(vec3(0.36, 0.33, 0.30), vec3(0.62, 0.58, 0.52), rgFbm(q * 3.0, 4));
        albedo *= 1.0 + rgCraters(q * 5.0) + rgCraters(q * 13.0 + 7.0) * 0.6;
    } else if (Kind == 2) {
        float maria = smoothstep(0.5, 0.6, rgFbm(q * 1.6 + 2.0, 4));
        albedo = mix(vec3(0.60, 0.59, 0.57), vec3(0.30, 0.29, 0.28), maria);
        albedo *= 1.0 + rgCraters(q * 4.0) + rgCraters(q * 11.0 + 3.0) * 0.6;
    } else if (Kind == 3) {
        float dark = smoothstep(0.45, 0.65, rgFbm(q * 2.2 + 5.0, 5));
        albedo = mix(vec3(0.76, 0.38, 0.18), vec3(0.38, 0.19, 0.11), dark);
        albedo *= 1.0 + rgCraters(q * 6.0) * 0.4;
        albedo = mix(albedo, vec3(0.95, 0.93, 0.9), smoothstep(0.84, 0.9, abs(q.y) + (rgNoise(q * 8.0) - 0.5) * 0.06));
        air = vec3(0.8, 0.5, 0.35) * 0.3;
    } else if (Kind == 1) {
        float cont = rgFbm(q * 1.8 + 3.1, 5);
        float land = smoothstep(0.5, 0.53, cont);
        float lat = abs(q.y);
        vec3 ground = mix(vec3(0.1, 0.2, 0.06), vec3(0.5, 0.4, 0.24), smoothstep(0.12, 0.3, lat) * smoothstep(0.45, 0.3, lat) * smoothstep(0.4, 0.6, rgNoise(q * 5.0)));
        albedo = mix(vec3(0.01, 0.05, 0.15), ground, land);
        albedo = mix(albedo, vec3(0.9, 0.93, 0.97), smoothstep(0.8, 0.86, lat));
        float cloud = smoothstep(0.52, 0.66, rgFbm(rgRotY(iTime * 0.01) * q * 4.0 + 8.0, 6));
        albedo = mix(albedo, vec3(0.95), cloud * 0.85);
        extra += vec3(1.0, 0.9, 0.75) * pow(max(dot(reflect(d, n), L), 0.0), 60.0) * (1.0 - land) * (1.0 - cloud) * 1.5 * lit;
        extra += vec3(1.0, 0.7, 0.35) * smoothstep(0.82, 0.95, rgNoise(q * 60.0)) * land * (1.0 - cloud) * smoothstep(0.0, -0.2, ndl) * 0.5;
        air = vec3(0.3, 0.55, 1.0);
    } else if (Kind == 4) {
        float lat = q.y + (rgFbm(q * vec3(3.0, 14.0, 3.0) + vec3(iTime * 0.01, 0.0, 0.0), 4) - 0.5) * 0.08;
        float b = 0.5 + 0.5 * sin(lat * 19.0 + 0.7 * sin(lat * 47.0));
        albedo = mix(vec3(0.62, 0.40, 0.25), vec3(0.94, 0.86, 0.72), smoothstep(0.3, 0.7, b));
        vec2 spot = vec2(atan(q.z, q.x) - 1.0, (q.y + 0.38) * 3.0);
        albedo = mix(albedo, vec3(0.75, 0.32, 0.2), smoothstep(0.32, 0.2, length(spot * vec2(1.0, 1.6))));
        wrap = 0.15;
        air = vec3(1.0, 0.7, 0.4);
    } else if (Kind == 5) {
        float lat = nl.y + (rgFbm(nl * vec3(3.0, 12.0, 3.0), 3) - 0.5) * 0.04;
        float b = 0.5 + 0.5 * sin(lat * 26.0 + 0.6 * sin(lat * 63.0));
        albedo = mix(vec3(0.66, 0.50, 0.30), vec3(0.88, 0.78, 0.56), b);
        albedo = mix(albedo, vec3(0.55, 0.62, 0.68), smoothstep(0.82, 0.97, abs(nl.y)));
        wrap = 0.15;
        air = vec3(1.0, 0.85, 0.55);
    } else if (Kind == 6) {
        float swell = sin(dot(q, normalize(vec3(0.3, 0.2, 1.0))) * 14.0 - iTime * 0.4 + rgFbm(q * 3.0, 3) * 3.0);
        float crest = smoothstep(0.94, 0.995, swell) * smoothstep(0.35, 0.6, rgFbm(q * 6.0 + 1.0, 3));
        albedo = mix(vec3(0.05, 0.22, 0.28), vec3(0.15, 0.38, 0.42), rgFbm(q * 9.0, 4));
        albedo = mix(albedo, vec3(0.75, 0.82, 0.85), crest * 0.5);
        float cloud = smoothstep(0.55, 0.72, rgFbm(q * 5.0 + 3.0, 5));
        albedo = mix(albedo, vec3(0.95), cloud * 0.85);
        extra += sun * pow(max(dot(reflect(d, n), L), 0.0), 60.0) * (1.0 - cloud) * 1.2 * lit;
        air = vec3(0.4, 0.6, 0.9);
        airK = 0.6;
    } else if (Kind == 7) {
        float ice = rgFbm(q * 3.0 + 4.0, 5);
        float cracks = smoothstep(0.03, 0.0, abs(rgFbm(q * 7.0, 4) - 0.5));
        albedo = mix(vec3(0.62, 0.72, 0.82), vec3(0.95, 0.97, 1.0), smoothstep(0.35, 0.7, ice));
        albedo *= 1.0 - 0.5 * cracks;
        air = vec3(0.6, 0.75, 1.0) * 0.5;
        airK = 0.6;
    } else {
        float dunes = 0.5 + 0.5 * sin(dot(q, normalize(vec3(1.0, 0.3, 0.2))) * 60.0 + rgFbm(q * 4.0, 4) * 6.0);
        float rock = smoothstep(0.55, 0.7, rgFbm(q * 3.0 + 9.0, 5));
        albedo = mix(vec3(0.72, 0.56, 0.38), vec3(0.6, 0.45, 0.3), dunes * 0.5);
        albedo = mix(albedo, vec3(0.3, 0.26, 0.22), rock);
        albedo = mix(albedo, vec3(0.25, 0.32, 0.18), smoothstep(0.6, 0.75, rgFbm(q * 2.0 + 1.0, 4)) * 0.5);
        air = vec3(0.9, 0.7, 0.5) * 0.6;
        airK = 0.6;
    }
    float diff = max((ndl + wrap) / (1.0 + wrap), 0.0) * lit;
    vec3 col = albedo * diff * sun + albedo * 0.004 + extra;
    float rim = pow(1.0 - max(dot(n, -d), 0.0), Kind >= 6 ? 3.0 : 2.5);
    col += air * rim * max(ndl + 0.3, 0.0) * airK;
    return col;
}

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    float R = PlanetRadius * max(Scale.x, 1e-6);
    vec3 axis = rgQuatRotate(Rotation, vec3(0.0, 0.0, 1.0));
    float tExit;
    float ts = rgSphere(ro, rd, Position, R, tExit);
    bool sphere = ts > 0.0 && ts < hitT;
    // Saturn's rings: where the ray crosses their plane
    float tr = -1.0;
    float alpha = 0.0;
    if (Kind == 5) {
        float den = dot(rd, axis);
        if (abs(den) > 1e-6) {
            tr = dot(Position - ro, axis) / den;
            if (tr > 0.0 && tr < hitT && (!sphere || tr < ts)) alpha = saturnRingAlpha(length(ro + rd * tr - Position) / R);
        }
    }
    if (!sphere && alpha <= 0.0) return false;
    if (sphere) {
        vec3 x = ro + rd * ts;
        vec3 n = normalize(x - Position);
        vec3 L = planetLight(x);
        float lit = 1.0;
        if (Kind == 5) {
            // the rings' shadow on the planet
            float den = dot(L, axis);
            float tl = abs(den) > 1e-6 ? dot(Position - x, axis) / den : -1.0;
            if (tl > 0.0) lit = 1.0 - 0.85 * saturnRingAlpha(length(x + L * tl - Position) / R);
        }
        color = planetSurface(n, rd, L, lit);
        hitT = ts;
    }
    if (alpha > 0.0) {
        vec3 xr = ro + rd * tr;
        vec3 L = planetLight(xr);
        float e;
        float shadow = rgSphere(xr, L, Position, R, e) > 0.0 ? 0.04 : 1.0;
        float lit = (0.3 + 0.7 * abs(dot(axis, L))) * shadow;
        vec3 c = (vec3(0.80, 0.72, 0.60) * lit * 0.9 + vec3(1.0, 0.88, 0.70) * pow(max(dot(rd, L), 0.0), 10.0) * lit) * SunColor * SunIntensity / 1.3;
        color = mix(color, c, alpha);
        if (alpha > 0.5) hitT = min(hitT, tr);
    }
    return true;
}

// The editor's Surface Up camera: away from the centre, claimed near the surface and fading out over a few radii
vec3 OnUpAt(vec3 pos, out float weight)
{
    float R = PlanetRadius * max(Scale.x, 1e-6);
    vec3 q = pos - Position;
    weight = 1.0 - smoothstep(1.5 * R, 4.0 * R, length(q));
    return q;
}
