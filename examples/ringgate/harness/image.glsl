// Ringworld harness - Image: what the engine does for the scene's rendering components, as one Shadertoy pass. For
// each pixel it builds the view ray in s&box space (inches, X forward, Y left, Z up) from the camera in Buffer A, runs
// SpaceSky (order -10) then each Ringworld instance (order 0) exactly as the components call them
// (Code/space_sky.glsl, Code/ringworld_trace.glsl), then raster boxes (analytic boxes standing in for meshes, depth
// tested against hitT), then tone.
// iChannel0 = ring A's data, iChannel1 = ring B's, iChannel2 = the atlas (Assets/ringdata: tools/fetch-data.mjs),
// iChannel3 = Buffer A (the camera).

#include "scene.glsl"

int gRingSel = 0;

vec4 harnessTexel(int i) {
    ivec2 p = ivec2(i & 2047, i >> 11);
    return gRingSel == 0 ? texelFetch(iChannel0, p, 0) : texelFetch(iChannel1, p, 0);
}

#define RW_TEXEL(i) harnessTexel(i)
#define RW_ATLAS(uv, lod) textureLod(iChannel2, uv, lod)
#define SKY_TEX(uv, lod) textureLod(iChannel2, uv, lod)
#include "../Code/ringworld_trace.glsl"
#include "../Code/space_sky.glsl"

#define FOV 75.0

float boxHit(vec3 ro, vec3 rd, vec3 c, vec3 h, out vec3 n) {
    vec3 inv = 1.0 / rd;
    vec3 t0 = (c - h - ro) * inv;
    vec3 t1 = (c + h - ro) * inv;
    vec3 tn = min(t0, t1);
    vec3 tf = max(t0, t1);
    float a = max(max(tn.x, tn.y), tn.z);
    float b = min(min(tf.x, tf.y), tf.z);
    n = -sign(rd) * step(tn.yzx, tn.xyz) * step(tn.zxy, tn.xyz);
    return b >= max(a, 0.0) ? a : -1.0;
}

void rasterBox(vec3 ro, vec3 rd, vec3 c, vec3 h, vec3 alb, float hitT, inout float depth, inout vec3 color) {
    vec3 n;
    float t = boxHit(ro, rd, c, h, n);
    if (t > 0.0 && t < hitT && t < depth) {
        depth = t;
        color = alb * (max(dot(n, SUN_DIR), 0.0) * SUN_COL + vec3(0.2, 0.25, 0.32) * (0.6 + 0.4 * n.z));
    }
}

vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    vec4 s0 = texelFetch(iChannel3, ivec2(0, 0), 0);
    vec3 eye;
    vec4 rot;
    if (s0.w > 0.5) {
        eye = s0.xyz;
        rot = normalize(texelFetch(iChannel3, ivec2(1, 0), 0));
    } else {
        presetView(1, eye, rot);
    }
    vec3 fwd = quatRotate(rot, vec3(1.0, 0.0, 0.0));
    vec3 left = quatRotate(rot, vec3(0.0, 1.0, 0.0));
    vec3 up = quatRotate(rot, vec3(0.0, 0.0, 1.0));
    float th = tan(radians(FOV) * 0.5);
    vec2 uv = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
    vec3 rd = normalize(fwd + (-left * uv.x + up * uv.y) * th);
    float pixelAngle = 2.0 * th / iResolution.y;

    float hitT = 1e30;
    vec3 color = vec3(0.0);
    // SpaceSky (order -10): at the far plane
    {
        vec3 c = skyGalaxy(rd, pixelAngle, normalize(vec3(0.3, -0.42, 0.85)), normalize(vec3(-0.75, -0.62, 0.2)));
        c += skySun(rd, SUN_DIR, SUN_COL, 0.0047, pixelAngle);
        vec4 pl = skyPlanet(rd, PLANET_DIR, 0.22, SUN_DIR, SUN_COL, vec4(0.75, 0.75, 0.25, 0.25), iTime);
        color = mix(c, pl.rgb, pl.a);
        hitT = 1e29;
    }
    // Ringworld instances (order 0)
    gRingSel = 0;
    rwRenderPixel(eye, rd, hitT, color, RING_A_POS, RING_A_ROT, 1.0, RING_A_DAY, iTime, SUN_DIR, SUN_COL, pixelAngle);
    gRingSel = 1;
    rwRenderPixel(eye, rd, hitT, color, RING_B_POS, RING_B_ROT, 1.0, RING_B_DAY, iTime, SUN_DIR, SUN_COL, pixelAngle);
    // raster meshes: depth tested against what the components drew
    float depth = 1e30;
    rasterBox(eye, rd, BOX1_C, BOX1_H, vec3(0.75, 0.12, 0.08), hitT, depth, color);
    rasterBox(eye, rd, BOX2_C, BOX2_H, vec3(0.08, 0.25, 0.7), hitT, depth, color);

    vec3 col = aces(color * 1.1);
    col = pow(col, vec3(1.0 / 2.2));
    // a small crosshair
    float r = length(fragCoord - 0.5 * iResolution.xy) / (iResolution.y / 1080.0);
    col = mix(col, vec3(1.0), smoothstep(2.4, 1.2, r) * 0.6);
    fragColor = vec4(col, 1.0);
}
