// The starfighter's meshes (ships.bin: the fighter, its cockpit, the joystick), traced in ship space (Ringgate units:
// x right, y up, z forward), and their flat shading. Shared by the Starfighter and the Wormhole Mouth (which meets
// ships inside its throat along the bent rays). Set gMeshSlot (the Meshes texture slot) first.

#ifndef RG_SHIP_GLSL
#define RG_SHIP_GLSL 1

uint gMeshSlot = 0u;     // (the meshes' texture slot, read once per pixel)

vec4 meshTexel(int i)
{
    return texelFetch(sgTexture(gMeshSlot), ivec2(i & 2047, i >> 11), 0);
}

int meshBase(int k)
{
    vec4 dir = meshTexel(0);
    if (float(k) >= dir.x) return 0;
    return int((k == 0 ? dir.y : (k == 1 ? dir.z : (k == 2 ? dir.w : meshTexel(1).x))) + 0.5);     // (3: the missile)
}

bool meshIsGlass(int tri)
{
    return meshTexel(tri).w < 0.0;
}

// The nearest triangle of mesh hierarchy `base` along o + d t (ship space): t, or -1; tri its first texel
float meshHitAt(int base, vec3 o, vec3 d, out int tri)
{
    tri = -1;
    if (base <= 0) return -1.0;
    vec4 head = meshTexel(base);
    float radius = head.z;
    float b = dot(o, d);
    float h = b * b - (dot(o, o) - radius * radius);
    if (h < 0.0) return -1.0;
    h = sqrt(h);
    if (-b + h < 0.0) return -1.0;
    float t0 = max(-b - h, 0.0);
    vec3 so = o + d * t0;
    int nodes = int(head.x + 0.5);
    int triStart = base + int(head.y + 0.5);
    vec3 inv = 1.0 / vec3(abs(d.x) > 1e-8 ? d.x : 1e-8, abs(d.y) > 1e-8 ? d.y : 1e-8, abs(d.z) > 1e-8 ? d.z : 1e-8);
    float best = 2.0 * h + 1e-3;
    int i = 0;
    for (int step = 0; step < 4096; step++) {
        if (i >= nodes) break;
        vec4 A = meshTexel(base + 1 + 2 * i);
        vec4 B = meshTexel(base + 2 + 2 * i);
        vec3 ta = (A.xyz - so) * inv;
        vec3 tb = (B.xyz - so) * inv;
        vec3 tn3 = min(ta, tb);
        vec3 tf3 = max(ta, tb);
        float tn = max(max(tn3.x, tn3.y), max(tn3.z, 0.0));
        float tf = min(min(tf3.x, tf3.y), tf3.z);
        if (tf < tn || tn > best) {
            i = int(A.w + 0.5);
            continue;
        }
        if (B.w >= 0.0) {
            int packed = int(B.w + 0.5);
            int first = packed / 16;
            int count = packed - first * 16;
            for (int k = 0; k < 8; k++) {
                if (k >= count) break;
                int ti = triStart + 3 * (first + k);
                vec3 v0 = meshTexel(ti).xyz;
                vec3 e1 = meshTexel(ti + 1).xyz;
                vec3 e2 = meshTexel(ti + 2).xyz;
                vec3 pv = cross(d, e2);
                float det = dot(e1, pv);
                if (abs(det) < 1e-10) continue;
                float id = 1.0 / det;
                vec3 tv = so - v0;
                float u = dot(tv, pv) * id;
                if (u < 0.0 || u > 1.0) continue;
                vec3 qv = cross(tv, e1);
                float v = dot(d, qv) * id;
                if (v < 0.0 || u + v > 1.0) continue;
                float t = dot(e2, qv) * id;
                if (t > 1e-5 && t < best) {
                    best = t;
                    tri = ti;
                }
            }
        }
        i++;
    }
    return tri < 0 ? -1.0 : t0 + best;
}

vec3 meshNormal(int tri, vec3 d)
{
    vec3 n = normalize(cross(meshTexel(tri + 1).xyz, meshTexel(tri + 2).xyz));
    return dot(n, d) > 0.0 ? -n : n;
}

// Flat shaded, as the model is meant to look: its palette colour, the light, a cool ambient, a little sheen
vec3 shadeMesh(int tri, vec3 d, vec3 L, vec3 sun, vec3 amb0)
{
    vec4 a = meshTexel(tri);
    vec4 b = meshTexel(tri + 1);
    vec4 c = meshTexel(tri + 2);
    vec3 n = normalize(cross(b.xyz, c.xyz));
    if (dot(n, d) > 0.0) n = -n;
    vec3 albedo = vec3(a.w < 0.0 ? -1.0 - a.w : a.w, b.w, c.w);
    float diff = max(dot(n, L), 0.0);
    float spec = pow(max(dot(n, normalize(L - d)), 0.0), 30.0);
    vec3 amb = amb0 * (0.65 + 0.35 * n.y) + amb0 * 0.5 * max(dot(n, -d), 0.0);
    return albedo * (diff * sun + amb) + spec * sun * 0.12;
}


// The engines' exhaust: a plume of glowing gas behind each, marched as a volume (shock diamonds, turbulence)
vec3 exhaust(vec3 o, vec3 d, float tMax, float thrust)
{
    vec3 col = vec3(0.0);
    float len = 0.14 + 0.85 * thrust;
    float rMax = 0.04 + 0.055 * thrust;
    for (int k = 0; k < 2; k++) {
        vec2 axisXY = vec2(k == 0 ? 0.275 : -0.275, 0.01);
        vec3 a = vec3(axisXY, -0.43);
        vec2 oc = o.xy - axisXY;
        float qa = dot(d.xy, d.xy);
        float qb = dot(oc, d.xy);
        float qc = dot(oc, oc) - rMax * rMax;
        float h = qb * qb - qa * qc;
        if (h < 0.0 || qa < 1e-8) continue;
        h = sqrt(h);
        float t0 = (-qb - h) / qa;
        float t1 = (-qb + h) / qa;
        float za = (a.z - o.z) / (abs(d.z) > 1e-6 ? d.z : 1e-6);
        float zb = (a.z - len - o.z) / (abs(d.z) > 1e-6 ? d.z : 1e-6);
        t0 = max(max(t0, min(za, zb)), 0.0);
        t1 = min(min(t1, max(za, zb)), tMax);
        if (t1 <= t0) continue;
        float dt = (t1 - t0) / 14.0;
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 14; i++) {
            vec3 p = o + d * (t0 + dt * (float(i) + 0.5)) - a;
            float along = -p.z;
            float u = along / len;
            if (u < 0.0 || u > 1.0) continue;
            float r = length(p.xy);
            float sigma = 0.012 + 0.045 * u * (0.5 + thrust);
            float body = exp(-r * r / (sigma * sigma)) * pow(1.0 - u, 1.6);
            float lambda = 0.06 + 0.05 * thrust;
            float diamond = pow(0.5 + 0.5 * cos(along / lambda * RG_TAU), 8.0) * exp(-r * r / (sigma * sigma * 0.15)) * (1.0 - u);
            float turb = 0.65 + 0.7 * rgNoise(vec3(p.xy * 60.0, along * 18.0 - iTime * 40.0));
            vec3 hot = mix(vec3(1.0, 0.92, 0.88) * 5.0, vec3(1.0, 0.32, 0.22) * 1.6, smoothstep(0.0, 0.35, u));
            hot = mix(hot, vec3(0.6, 0.08, 0.1) * 0.8, smoothstep(0.35, 1.0, u));
            sum += (hot * body * turb + vec3(1.0, 0.85, 0.8) * diamond * 3.0) * dt;
        }
        col += sum * (0.25 + 2.2 * thrust) * 12.0;
    }
    return col;
}

#endif
