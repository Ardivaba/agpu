// Shared by the Ringgate components: units, the mapping between s&box space and Ringgate's own, quaternions, noise.
//
// Ringgate's numbers are in its units: 1 unit = 10 m = 393.7 in. Its space is x right, y up, z forward (a shader
// camera's frame). An object's local s&box frame (X forward, Y left, Z up) maps to Ringgate's as
//   rg = (-local.y, local.z, local.x)      local = (rg.z, -rg.x, rg.y)
// so right, up and forward stay right, up and forward: the baked meshes and maps look as they did in Ringgate.

#ifndef RG_COMMON_GLSL
#define RG_COMMON_GLSL 1

#define RG_PI 3.14159265
#define RG_TAU 6.28318531
#define RG_UNIT 393.700787                 // inches per Ringgate unit (10 m)
#define RG_SKY_T 1e29                      // hitT of the sky (SpaceSky): at or beyond it is the far plane

vec3 rgFromLocal(vec3 l) {
    return vec3(-l.y, l.z, l.x);
}

vec3 rgToLocal(vec3 r) {
    return vec3(r.z, -r.x, r.y);
}

vec3 rgQuatRotate(vec4 q, vec3 v) {
    vec3 t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
}

vec4 rgQuatConj(vec4 q) {
    return vec4(-q.xyz, q.w);
}

vec4 rgQuatMul(vec4 a, vec4 b) {
    return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}

vec4 rgQuatAxisAngle(vec3 axis, float a) {
    return vec4(normalize(axis) * sin(a * 0.5), cos(a * 0.5));
}

// The s&box rotation whose forward (X) is f and whose up (Z) is as near u as it can be
vec4 rgQuatLook(vec3 f, vec3 u) {
    f = normalize(f);
    vec3 l = cross(u, f);
    l = dot(l, l) > 1e-10 ? normalize(l) : normalize(cross(abs(f.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0), f));
    u = cross(f, l);
    float tr = f.x + l.y + u.z;
    vec4 q;
    if (tr > 0.0) {
        float s = sqrt(tr + 1.0) * 2.0;
        q = vec4((l.z - u.y) / s, (u.x - f.z) / s, (f.y - l.x) / s, 0.25 * s);
    } else if (f.x > l.y && f.x > u.z) {
        float s = sqrt(1.0 + f.x - l.y - u.z) * 2.0;
        q = vec4(0.25 * s, (l.x + f.y) / s, (u.x + f.z) / s, (l.z - u.y) / s);
    } else if (l.y > u.z) {
        float s = sqrt(1.0 + l.y - f.x - u.z) * 2.0;
        q = vec4((l.x + f.y) / s, 0.25 * s, (u.y + l.z) / s, (u.x - f.z) / s);
    } else {
        float s = sqrt(1.0 + u.z - f.x - l.y) * 2.0;
        q = vec4((u.x + f.z) / s, (u.y + l.z) / s, 0.25 * s, (f.y - l.x) / s);
    }
    return normalize(q);
}

// A world point / direction in an object's own Ringgate frame (units), from its transform; and back
vec3 rgPointIn(vec3 p, vec3 pos, vec4 rot, float inchesPerUnit) {
    return rgFromLocal(rgQuatRotate(rgQuatConj(rot), p - pos)) / inchesPerUnit;
}

vec3 rgDirIn(vec3 d, vec4 rot) {
    return rgFromLocal(rgQuatRotate(rgQuatConj(rot), d));
}

vec3 rgPointOut(vec3 r, vec3 pos, vec4 rot, float inchesPerUnit) {
    return pos + rgQuatRotate(rot, rgToLocal(r)) * inchesPerUnit;
}

vec3 rgDirOut(vec3 r, vec4 rot) {
    return rgQuatRotate(rot, rgToLocal(r));
}

// The nearer crossing of a sphere ahead (0 if starting inside), -1 if none; tExit the far one
float rgSphere(vec3 ro, vec3 rd, vec3 c, float r, out float tExit) {
    vec3 oc = ro - c;
    float b = dot(oc, rd);
    float cc = dot(oc, oc) - r * r;
    float h = b * b - cc;
    tExit = -1.0;
    if (h < 0.0) return -1.0;
    h = sqrt(h);
    tExit = -b + h;
    if (tExit < 0.0) return -1.0;
    return max(-b - h, 0.0);
}

// ---------------------------------------------------------------- noise (standing in for Ringgate's noise texture)

vec3 rgHash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
}

float rgHashI(ivec3 c) {
    uint h = uint(c.x) * 1597334677u ^ uint(c.y) * 3812015801u ^ uint(c.z) * 2798796415u;
    h = (h ^ (h >> 16)) * 2246822519u;
    h ^= h >> 13;
    h *= 3266489917u;
    h ^= h >> 16;
    return float(h & 0xffffffu) / 16777215.0;
}

float rgNoise(vec3 x) {
    vec3 p = floor(x);
    vec3 f = x - p;
    f = f * f * (3.0 - 2.0 * f);
    ivec3 i = ivec3(p);
    float a = mix(mix(rgHashI(i), rgHashI(i + ivec3(1, 0, 0)), f.x),
                  mix(rgHashI(i + ivec3(0, 1, 0)), rgHashI(i + ivec3(1, 1, 0)), f.x), f.y);
    float b = mix(mix(rgHashI(i + ivec3(0, 0, 1)), rgHashI(i + ivec3(1, 0, 1)), f.x),
                  mix(rgHashI(i + ivec3(0, 1, 1)), rgHashI(i + ivec3(1, 1, 1)), f.x), f.y);
    return mix(a, b, f.z);
}

float rgFbm(vec3 p, int octaves) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 6; i++) {
        if (i >= octaves) break;
        v += a * rgNoise(p);
        p = p * 2.02 + vec3(1.7, 9.2, 4.3);
        a *= 0.5;
    }
    return v;
}

float rgCraters(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    float shade = 0.0;
    for (int z = -1; z <= 1; z++) {
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                vec3 g = vec3(float(x), float(y), float(z));
                vec3 h = rgHash33(i + g);
                float r = 0.18 + 0.22 * h.x;
                float k = length(g + h - f) / r;
                shade += k < 1.0 ? -0.3 * (1.0 - k * k) : 0.2 * exp(-pow((k - 1.08) / 0.1, 2.0));
            }
        }
    }
    return shade;
}

mat3 rgRotY(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
}

#endif
