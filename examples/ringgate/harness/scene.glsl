// The harness's scene, shared by Buffer A (the camera) and the Image pass (keep in step with tools/make-scene.mjs).
// s&box space: inches, X forward, Y left, Z up. Quaternions are xyzw, as GameObject rotations.

#define SUN_DIR normalize(vec3(0.109889, -0.399596, 0.910081))
#define SUN_COL (vec3(1.0, 0.96, 0.9) * 2.7)
#define PLANET_DIR normalize(vec3(-0.55, 0.8, 0.25))

#define RING_R 100255.0                // the data's radius (2546.48 m) in inches
#define RING_HALF_W 6299.0             // half its width (160 m)

#define RING_A_POS vec3(0.0, 0.0, 100255.0)                // its floor's lowest point at the origin
#define RING_A_ROT vec4(0.0, 0.0, 0.0, 1.0)
#define RING_A_DAY 0.0                                       // stands still (the boxes sit on it)
#define RING_B_POS vec3(-300000.0, -1300000.0, 600000.0)    // 36 km off, tilted
#define RING_B_ROT vec4(0.504896, 0.183767, 0.288457, 0.792529)
#define RING_B_DAY 1200.0                                    // turns once in 20 minutes

// raster boxes standing in for meshes (centre, half size): one floating, one sunk into the land
#define BOX1_C vec3(1000.0, -160.0, 330.0)
#define BOX1_H vec3(60.0)
#define BOX2_C vec3(1500.0, 260.0, 200.0)
#define BOX2_H vec3(120.0)

vec3 quatRotate(vec4 q, vec3 v) {
    vec3 t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
}

vec4 quatMul(vec4 a, vec4 b) {
    return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}

vec4 quatAxisAngle(vec3 axis, float a) {
    return vec4(normalize(axis) * sin(a * 0.5), cos(a * 0.5));
}

// The rotation whose forward (X) is f and whose up (Z) is as near u as it can be
vec4 quatLookAt(vec3 f, vec3 u) {
    f = normalize(f);
    vec3 l = normalize(cross(u, f));
    u = cross(f, l);
    // columns X = f, Y = l, Z = u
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

// The preset views (keys 1-4): where, and which way
void presetView(int v, out vec3 eye, out vec4 rot) {
    if (v == 2) {
        // beside Ring A, 1.4 km past its edge, looking in over its wall at the land and the arch
        eye = vec3(-30000.0, 62000.0, 40000.0);
        rot = quatLookAt(vec3(30000.0, 0.0, 30000.0) - eye, vec3(0.0, 0.0, 1.0));
    } else if (v == 3) {
        // out in space, 30 km from Ring A and 50 from Ring B, both in view
        eye = vec3(300000.0, 600000.0, 1000000.0);
        rot = quatLookAt(mix(RING_A_POS, RING_B_POS, 0.45) - eye, vec3(0.0, 0.0, 1.0));
    } else if (v == 4) {
        // on Ring B's floor, along it (its up is tilted with it)
        eye = RING_B_POS + quatRotate(RING_B_ROT, vec3(-200.0, 0.0, -RING_R + 900.0));
        rot = quatMul(RING_B_ROT, quatAxisAngle(vec3(0.0, 1.0, 0.0), radians(-8.0)));
    } else {
        // on Ring A's floor, along it: the land curving up into the arch ahead
        eye = vec3(-200.0, 0.0, 300.0);
        rot = quatAxisAngle(vec3(0.0, 1.0, 0.0), radians(-8.0));
    }
}

// How far a point is from a ring's band (inches), and the ring's up there (towards its axis) if it is inside it
float ringDistance(vec3 p, vec3 pos, vec4 rot, out vec3 up, out bool inside) {
    vec4 inv = vec4(-rot.xyz, rot.w);
    vec3 l = quatRotate(inv, p - pos);
    vec2 radial = l.xz;
    float r = length(radial);
    float dAx = max(abs(l.y) - RING_HALF_W, 0.0);
    float dRad = r < RING_R ? RING_R - r : r - RING_R;
    up = quatRotate(rot, vec3(-radial.x, 0.0, -radial.y) / max(r, 1.0));
    inside = r < RING_R && r > 0.4 * RING_R && dAx < 2.0 * RING_HALF_W;
    return length(vec2(dAx, dRad));
}
