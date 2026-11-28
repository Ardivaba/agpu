// Space backdrop shared by the SpaceSky GPU component and the test harness: the galaxy's band and core, a nebula,
// stars sized to the pixel, the sun's disc and glare, and a banded gas giant (its texture a tile of the ring atlas).
// From Ringgate's Buffer B (sky) and Ring World's (planet). Directions are s&box world space (X forward, Y left, Z up).
//
// The includer may define SKY_TEX(uv, lod) (vec4, textureLod of the atlas holding the planet's texture) before
// including this file; without it the planet is plain bands.
// Everything here is prefixed sky / SKY_ so it can share a shader with other components.

#define SKY_PI 3.14159265

vec3 skyHash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
}

float skyHashI(ivec3 c) {
    uint h = uint(c.x) * 1597334677u ^ uint(c.y) * 3812015801u ^ uint(c.z) * 2798796415u;
    h = (h ^ (h >> 16)) * 2246822519u;
    h ^= h >> 13;
    h *= 3266489917u;
    h ^= h >> 16;
    return float(h & 0xffffffu) / 16777215.0;
}

float skyNoise3(vec3 x) {
    vec3 p = floor(x);
    vec3 f = x - p;
    f = f * f * (3.0 - 2.0 * f);
    ivec3 i = ivec3(p);
    float a = mix(mix(skyHashI(i), skyHashI(i + ivec3(1, 0, 0)), f.x),
                  mix(skyHashI(i + ivec3(0, 1, 0)), skyHashI(i + ivec3(1, 1, 0)), f.x), f.y);
    float b = mix(mix(skyHashI(i + ivec3(0, 0, 1)), skyHashI(i + ivec3(1, 0, 1)), f.x),
                  mix(skyHashI(i + ivec3(0, 1, 1)), skyHashI(i + ivec3(1, 1, 1)), f.x), f.y);
    return mix(a, b, f.z);
}

float skyFbm(vec3 p, int octaves) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 6; i++) {
        if (i >= octaves) break;
        v += a * skyNoise3(p);
        p = p * 2.02 + vec3(1.7, 9.2, 4.3);
        a *= 0.5;
    }
    return v;
}

vec3 skyStarLayer(vec3 d, float scale, float chance, float seed, float pixel) {
    vec3 p = d * scale;
    vec3 cell = floor(p);
    vec3 hc = skyHash33(cell * 1.731 + seed);
    if (hc.z > chance) return vec3(0.0);
    vec3 at = skyHash33(cell + 17.3 + seed) * 0.5 + 0.25;
    float dist = length(fract(p) - at);
    float bright = min(pow(1.0 - hc.z / chance, 3.0) * 4.0 + 0.15, 1.6);
    vec3 tint = mix(vec3(1.0, 0.72, 0.48), vec3(0.72, 0.84, 1.0), hc.x);
    float w2 = max(0.012, pow(pixel * scale * 0.9, 2.0));
    return tint * bright * (0.012 / w2) * exp(-dist * dist / w2);
}

// The galaxy: its band round the pole, a brighter core, dust lanes, a blue nebula and a dark cloud
vec3 skyGalaxy(vec3 d, float pixel, vec3 pole, vec3 coreDir) {
    float g = dot(d, pole);
    float band = exp(-g * g / 0.03);
    float core = pow(max(dot(d, coreDir), 0.0), 6.0);
    float glow = skyFbm(d * 5.0, 5);
    float dust = smoothstep(0.45, 0.7, skyFbm(d * 13.0 + 4.0, 4)) * exp(-g * g / 0.004);
    vec3 col = vec3(0.55, 0.5, 0.45) * band * (0.3 + glow) * (1.0 - 0.8 * dust) * (0.25 + 1.2 * core) * 0.07;
    float wisps = skyFbm(d * 7.0 + 2.0, 5);
    vec3 nbDir = normalize(cross(pole, coreDir) * 0.8 + coreDir * -0.4 + pole * 0.3);
    float nb = smoothstep(0.93, 0.99, dot(d, nbDir));
    col += mix(vec3(0.12, 0.25, 0.6), vec3(0.6, 0.75, 1.0), smoothstep(0.5, 0.75, wisps)) * nb * pow(wisps, 1.5) * 0.12;
    float dark = smoothstep(0.9, 0.97, dot(d, normalize(-coreDir + pole * 0.4))) * smoothstep(0.4, 0.6, skyFbm(d * 11.0, 4));
    col *= 1.0 - 0.85 * dark;
    col += skyStarLayer(d, 140.0, 0.02 + 0.08 * band, 0.0, pixel) * 0.7 + skyStarLayer(d, 60.0, 0.012, 3.0, pixel);
    return col;
}

// The sun: its disc (angular radius discR), a glare round it
vec3 skySun(vec3 d, vec3 sunDir, vec3 sunCol, float discR, float pixel) {
    float c = dot(d, sunDir);
    float ang = acos(clamp(c, -1.0, 1.0));
    float disc = smoothstep(discR + pixel, discR - pixel, ang);
    float s = max(c, 0.0);
    return sunCol * (disc * 25.0 + pow(s, 600.0) * 1.5 + pow(s, 40.0) * 0.08);
}

// The gas giant: a sphere `size` radians in angular radius in direction dir, banded, lit by the sun, its air a rim on
// the lit side. rgb colour, a coverage.
vec4 skyPlanet(vec3 d, vec3 dir, float size, vec3 sunDir, vec3 sunCol, vec4 uvRect, float time) {
    float c = dot(d, dir);
    if (c < cos(size)) return vec4(0.0);
    float s = sin(size);
    vec3 t = normalize(cross(dir, abs(dir.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
    vec3 b = cross(dir, t);
    vec2 q = vec2(dot(d, t), dot(d, b)) / s;
    float r2 = dot(q, q);
    if (r2 > 1.0) return vec4(0.0);
    vec3 n = t * q.x + b * q.y - dir * sqrt(1.0 - r2);
    vec3 axis = normalize(b + t * 0.25);
    float lat = asin(clamp(dot(n, axis), -1.0, 1.0));
    vec3 eq = normalize(n - axis * dot(n, axis));
    float lon = atan(dot(eq, t), dot(eq, -dir)) + time * 0.004;
    vec2 uv01 = vec2(fract(lon / (2.0 * SKY_PI) + 0.5), 0.5 - lat / SKY_PI);
#ifdef SKY_TEX
    vec3 alb = pow(SKY_TEX(uvRect.xy + uv01 * uvRect.zw, 1.0).rgb, vec3(2.2));
#else
    float bands = skyFbm(vec3(uv01.y * 18.0, uv01.x * 2.0, 0.5), 4);
    vec3 alb = mix(vec3(0.55, 0.42, 0.3), vec3(0.85, 0.75, 0.6), bands);
#endif
    float ndl = dot(n, sunDir);
    vec3 col = alb * (max(ndl, 0.0) * sunCol * 0.8 + 0.015);
    col += vec3(0.35, 0.55, 0.9) * pow(1.0 - sqrt(1.0 - r2), 3.0) * max(ndl + 0.2, 0.0) * 1.2;
    return vec4(col, smoothstep(1.0, 0.985, r2));
}

// Ringgate's sky (its Buffer B `sky`): the galaxy seen from two places 108,000 units apart, its band at a different tilt
// from each, each with its own nebula. d in Ringgate's frame (x right, y up, z forward: rgFromLocal of an s&box
// direction); sys > 0 Sol's system, else Gargantua's.
vec3 skyRinggate(vec3 d, float pixel, float sys) {
    vec3 pole = sys > 0.0 ? normalize(vec3(0.3, 0.85, -0.42)) : normalize(vec3(-0.5, 0.7, 0.5));
    vec3 coreDir = sys > 0.0 ? normalize(vec3(-0.75, 0.2, -0.62)) : normalize(vec3(0.8, 0.25, 0.55));
    float g = dot(d, pole);
    float band = exp(-g * g / 0.03);
    float core = pow(max(dot(d, coreDir), 0.0), 6.0) * (sys > 0.0 ? 1.0 : 1.8);
    float glow = skyFbm(d * 5.0, 5);
    float dust = smoothstep(0.45, 0.7, skyFbm(d * 13.0 + 4.0, 4)) * exp(-g * g / 0.004);
    vec3 col = vec3(0.55, 0.5, 0.45) * band * (0.3 + glow) * (1.0 - 0.8 * dust) * (0.25 + 1.2 * core) * 0.35;
    float wisps = skyFbm(d * 7.0 + (sys > 0.0 ? 2.0 : 13.0), 5);
    if (sys > 0.0) {
        float nb = smoothstep(0.86, 0.98, dot(d, normalize(vec3(0.62, 0.35, 0.7))));
        col += mix(vec3(0.12, 0.25, 0.6), vec3(0.6, 0.75, 1.0), smoothstep(0.5, 0.75, wisps)) * nb * pow(wisps, 1.5) * 0.6;
        float dark = smoothstep(0.9, 0.97, dot(d, normalize(vec3(-0.4, 0.55, -0.73)))) * smoothstep(0.4, 0.6, skyFbm(d * 11.0, 4));
        col *= 1.0 - 0.85 * dark;
    } else {
        float nb = smoothstep(0.82, 0.97, dot(d, normalize(vec3(-0.55, 0.15, 0.82))));
        col += mix(vec3(0.6, 0.12, 0.1), vec3(0.2, 0.3, 0.6), smoothstep(0.45, 0.7, wisps)) * nb * pow(wisps, 2.0) * 0.7;
    }
    float seed = sys > 0.0 ? 0.0 : 21.0;
    col += skyStarLayer(d, 140.0, 0.10 + 0.25 * band, seed, pixel) + skyStarLayer(d, 60.0, 0.05, seed + 3.0, pixel) * 1.4;
    return col;
}
