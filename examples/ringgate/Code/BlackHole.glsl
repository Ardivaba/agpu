//@ title "Black Hole"
//@ category "Ringgate"
//@ icon "radio_button_checked"
//@ description "Gargantua: a black hole with its accretion disk. Rays that come within its Lens Radius are bent round it (and lost inside its horizon), pick up the disk's light, Doppler beamed, and go on along their bent path. The disk lies in the GameObject's local XY plane."

#include "rg_common.glsl"
#include "space_sky.glsl"

// Ringgate's numbers are in its units (10 m) times Scale.x; the hole's own scale (BH_SCALE units) sets its size
[Property, Title("Size (units)")] float HoleScale = 70.0;
[Property, Range(0.1, 2), Title("Horizon (x size)")] float Horizon = 0.55;
[Property, Title("Disk inner (x size)")] float DiskIn = 1.65;
[Property, Title("Disk outer (x size)")] float DiskOut = 6.2;
[Property, Title("Lens radius (units)")] float LensRadius = 600.0;
[Property, Range(0, 4)] float DiskBrightness = 1.0;
[Property, Range(0, 1), Title("Sky (0 Sol's, 1 Gargantua's)")] int SkyLook = 1;

// a point / direction of the hole's frame (units) in the disk's (x size): the disk lies in Ringgate's xz plane
vec4 accretion(vec3 p, vec3 d)
{
    vec3 q = p / HoleScale;
    float r = length(q.xz);
    if (r < DiskIn * 0.85 || r > DiskOut * 1.05) return vec4(0.0);
    float thick = 0.04 + 0.03 * (r - DiskIn);
    float vert = exp(-q.y * q.y / (thick * thick));
    if (vert < 0.01) return vec4(0.0);
    float radial = smoothstep(DiskIn * 0.9, DiskIn * 1.12, r) * (1.0 - smoothstep(DiskOut * 0.55, DiskOut, r));
    float ang = atan(q.z, q.x) + iTime * 1.2 * pow(r, -1.5);
    vec3 np = vec3(r * 2.6, cos(ang) * 2.4, sin(ang) * 2.4);
    float n = rgFbm(np + vec3(0.0, q.y * 5.0, 0.0), 4);
    float dens = vert * radial * smoothstep(0.2, 0.7, n) * (0.6 + 0.8 * rgNoise(np * 3.3 + 7.0));
    float x = clamp((r - DiskIn) / (DiskOut - DiskIn), 0.0, 1.0);
    vec3 c = mix(vec3(1.0, 0.92, 0.82) * 7.0, vec3(1.0, 0.62, 0.28) * 2.6, smoothstep(0.0, 0.4, x));
    c = mix(c, vec3(0.7, 0.25, 0.08) * 0.8, smoothstep(0.4, 1.0, x));
    vec3 tangent = vec3(-q.z, 0.0, q.x) / r;
    float beta = 0.35 * sqrt(DiskIn / r);
    float g = sqrt(1.0 - beta * beta) / (1.0 - beta * dot(tangent, -d));
    c *= g * g * g;
    return vec4(c * dens * 1.4 * DiskBrightness, dens * 3.0) / HoleScale;
}

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    float k = RG_UNIT * max(Scale.x, 1e-6);
    float tFar;
    float t0 = rgSphere(ro, rd, Position, LensRadius * k, tFar);
    if (t0 < 0.0 || t0 >= hitT || hitT < tFar) return false;
    // march the ray from where it enters the lens's sphere (units, the hole's frame), bending it as Ringgate does
    vec3 p = rgPointIn(ro + rd * t0, Position, Rotation, k);
    vec3 d = rgDirIn(rd, Rotation);
    float rs = Horizon * HoleScale;
    vec3 col = vec3(0.0);
    float trans = 1.0;
    bool captured = false;
    for (int i = 0; i < 260; i++) {
        float r = length(p);
        if (r < rs) { captured = true; break; }
        float dt = max(0.1 * r, 0.03 * HoleScale);
        vec3 q = p / HoleScale;
        float rq = length(q.xz);
        float slab = 0.16 + 0.1 * max(rq - DiskIn, 0.0);
        float dA = max(abs(q.y) - slab, rq - DiskOut * 1.05) * HoleScale;
        dt = min(dt, max(dA, (0.025 + 0.01 * rq) * HoleScale));
        vec4 acc = accretion(p + d * dt * 0.5, d);
        float tr = exp(-acc.a * dt);
        col += trans * acc.rgb * (acc.a > 1e-6 ? (1.0 - tr) / acc.a : dt);
        trans *= tr;
        if (trans < 0.01) break;
        vec3 hv = cross(p, d);
        d = normalize(d - 1.5 * rs * dot(hv, hv) * p / pow(r, 5.0) * dt);
        p += d * dt;
        if (dot(p, d) > 0.0 && length(p) > LensRadius) break;
    }
    vec3 d2 = rgDirOut(d, Rotation);
    // hardly bent and nothing picked up: leave the pixel to the straight ray
    if (!captured && trans > 0.999 && dot(d2, rd) > 0.99995) return false;
    hitT = tFar;
    color = col;
    if (captured || trans < 0.01) return true;
    // out of the lens along the bent ray: the rest of the scene (or, without continuation rays, the sky)
    vec3 o2 = rgPointOut(p, Position, Rotation, k);
    if (sgCanContinue) sgContinueRay(o2, d2, vec3(trans));
    else color += trans * skyRinggate(rgFromLocal(d2), sgPixelAngle, SkyLook == 0 ? 1.0 : -1.0) * 0.6;
    return true;
}
