// Interstellar's wormhole (the Dneg metric of James, von Tunzelmann, Franklin and Thorne, "Visualizing Interstellar's
// Wormhole", Am. J. Phys. 83, 486, 2015), as Ringgate has it: shared by the Wormhole Mouth (rays through the throat)
// and the Starfighter (flying through it).
//     ds^2 = -dt^2 + dl^2 + r(l)^2 (dtheta^2 + sin^2(theta) dphi^2)
//     r(l) = rho                                    |l| <= a
//     r(l) = rho + M (x atan x - ln(1 + x^2) / 2)   outside, x = 2 (|l| - a) / (pi M)
// A mouth's own side is l > 0. Units are Ringgate's (10 m) times the mouth's scale.

#ifndef RG_WORMHOLE_GLSL
#define RG_WORMHOLE_GLSL 1

#define RHO 6.0                         // throat radius
#define WA (0.01 * RHO)                 // half length of the throat's cylinder
#define WM (0.05 * RHO)                 // the "mass": how wide the band of strong lensing is
#define L_ESC (WA + 100.0 * WM)         // beyond this |l| space is flat within 1%

float wX(float l) {
    return max(abs(l) - WA, 0.0) * 2.0 / (RG_PI * WM);
}

float wR(float l) {
    float x = wX(l);
    return RHO + WM * (x * atan(x) - 0.5 * log(1.0 + x * x));
}

float wRp(float l) {
    float s = l < 0.0 ? -1.0 : 1.0;
    return s * (2.0 / RG_PI) * atan(wX(l));
}

float rEsc() {
    return wR(L_ESC);
}

float wInverse(float r) {
    float l = WA + max(r - RHO, 0.0) + WM;
    for (int i = 0; i < 12; i++) {
        l -= (wR(l) - r) / max(wRp(l), 0.05);
        l = max(l, WA);
    }
    return l;
}

// Follow a ray's geodesic through the wormhole until it escapes from one mouth or the other (RK4 on l, phi, p)
bool wormhole(float l, float p, float b, vec3 e1, vec3 e2, out float side, out vec3 xOut, out vec3 dOut) {
    float phi = 0.0;
    bool escaped = false;
    for (int i = 0; i < 300; i++) {
        if (abs(l) > L_ESC && p * l > 0.0) { escaped = true; break; }
        float h = 0.075 * max(abs(l) - WA, 0.0) + 0.015 * RHO;
#ifdef W_STEP_HOOK
        // (what the ray meets on this step, l, phi, p to l + h p ...: W_STEP_HOOK true stops it there)
        if (W_STEP_HOOK(l, phi, p, b, h, e1, e2)) {
            side = 0.0;
            xOut = vec3(0.0);
            dOut = vec3(0.0);
            return false;
        }
#endif
        float r1 = wR(l);
        float k1l = p;
        float k1f = b / (r1 * r1);
        float k1p = b * b * wRp(l) / (r1 * r1 * r1);
        float l2 = l + 0.5 * h * k1l;
        float p2 = p + 0.5 * h * k1p;
        float r2 = wR(l2);
        float k2l = p2;
        float k2f = b / (r2 * r2);
        float k2p = b * b * wRp(l2) / (r2 * r2 * r2);
        float l3 = l + 0.5 * h * k2l;
        float p3 = p + 0.5 * h * k2p;
        float r3 = wR(l3);
        float k3l = p3;
        float k3f = b / (r3 * r3);
        float k3p = b * b * wRp(l3) / (r3 * r3 * r3);
        float l4 = l + h * k3l;
        float p4 = p + h * k3p;
        float r4 = wR(l4);
        float k4l = p4;
        float k4f = b / (r4 * r4);
        float k4p = b * b * wRp(l4) / (r4 * r4 * r4);
        l += h * (k1l + 2.0 * k2l + 2.0 * k3l + k4l) / 6.0;
        phi += h * (k1f + 2.0 * k2f + 2.0 * k3f + k4f) / 6.0;
        p += h * (k1p + 2.0 * k2p + 2.0 * k3p + k4p) / 6.0;
    }
    side = l > 0.0 ? 1.0 : -1.0;
    float r = wR(l);
    vec3 er = cos(phi) * e1 + sin(phi) * e2;
    vec3 ephi = -sin(phi) * e1 + cos(phi) * e2;
    xOut = er * r;
    dOut = normalize(er * (p * side) + ephi * (b / r));
    return escaped;
}

// ---------------------------------------------------------------- how the two mouths are glued
//
// A point of the wormhole (l, n) is, seen from the mouth whose side it is on, at n * r(l) in that mouth's own frame
// (Ringgate's axes): on the l > 0 side the entry mouth's, on the l < 0 side the exit mouth's, there turned antipodal
// (-n). A vector there (its component along +l times n, plus the part across) maps to that mouth's frame as itself on
// the l > 0 side and, on the l < 0 side, as a half turn about n (v -> 2 (v.n) n - v: radial reversed, across turned
// round). Both maps are proper rotations, so going through does not mirror the universe. (Ringgate maps the l < 0
// side with a reflection, v - 2 (v.n) n, which its own camera, living in these coordinates, never notices; a scene
// camera is a rotation, and would see the view flip as it crosses.) Each map is its own inverse.

vec3 wSidePoint(vec3 n, float l) {
    return l > 0.0 ? n : -n;
}

vec3 wSideVec(vec3 v, vec3 n, float l) {
    return l > 0.0 ? v : 2.0 * dot(v, n) * n - v;
}

// ---------------------------------------------------------------- moving through curved space (the ship)

vec3 wRotateAbout(vec3 v, vec3 k, float a) {
    float c = cos(a);
    float s = sin(a);
    return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

// Carry vector v (component along +l times n, plus the part across) along a sideways step: n turns about axis k by
// angle ang; the r'(l) / r(l) terms are parallel transport
vec3 wTransportStep(vec3 v, vec3 n, vec3 nNew, vec3 k, float ang, vec3 dxHat, vec3 dxHatNew, float ds, float l) {
    float vl = dot(v, n);
    vec3 vt = v - vl * n;
    vec3 vtNew = wRotateAbout(vt, k, ang);
    float curv = wRp(l) / wR(l) * ds;
    float vlNew = vl + curv * dot(vt, dxHat);
    vtNew -= curv * vl * dxHatNew;
    return vlNew * nNew + vtNew;
}

// Move a point (l, n) by dX (wormhole coordinates), carrying the vectors f, u and v with it
void wMoveThrough(inout float l, inout vec3 n, inout vec3 f, inout vec3 u, inout vec3 v, vec3 dX, int steps) {
    vec3 d = dX / float(steps);
    for (int i = 0; i < 8; i++) {
        if (i >= steps) break;
        float dl = dot(d, n);
        vec3 dx = d - dl * n;
        float ds = length(dx);
        if (ds > 1e-7) {
            float ang = ds / wR(l);
            vec3 k = normalize(cross(n, dx));
            vec3 dxHat = dx / ds;
            vec3 nNew = wRotateAbout(n, k, ang);
            vec3 dxHatNew = wRotateAbout(dxHat, k, ang);
            f = wTransportStep(f, n, nNew, k, ang, dxHat, dxHatNew, ds, l);
            u = wTransportStep(u, n, nNew, k, ang, dxHat, dxHatNew, ds, l);
            d = wTransportStep(d, n, nNew, k, ang, dxHat, dxHatNew, ds, l);
            v = wTransportStep(v, n, nNew, k, ang, dxHat, dxHatNew, ds, l);
            n = normalize(nNew);
        }
        l += dl;
    }
}

#endif
