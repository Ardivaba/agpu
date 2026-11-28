#version 450
#extension GL_GOOGLE_include_directive : require
/* Editor ground grid on the y = 0 plane (ray traced per pixel, writes gl_FragDepth so it is depth tested
   against the scene). Drawn in the overlay pass with alpha blending, depth write off. */
#include "scene_common.glsl"

layout(location = 0) in vec2 vNdc;
layout(location = 0) out vec4 outColor;

float gridLine(vec2 p, float cell) {
    vec2 g = p / cell;
    vec2 w = fwidth(g);
    vec2 l = abs(fract(g - 0.5) - 0.5) / max(w, vec2(1e-5));
    return 1.0 - min(min(l.x, l.y), 1.0);
}

void main() {
    vec4 a = frame.invViewProj * vec4(vNdc, 1.0, 1.0);   /* near plane (reverse-Z) */
    vec4 b = frame.invViewProj * vec4(vNdc, 0.5, 1.0);
    vec3 ro = a.xyz / a.w;
    vec3 rd = b.xyz / b.w - ro;
    if (abs(rd.y) < 1e-6) discard;
    float t = -ro.y / rd.y;
    if (t <= 0.0) discard;
    vec3 p = ro + rd * t;
    vec4 clip = frame.viewProj * vec4(p, 1.0);
    float z = clip.z / clip.w;
    if (z < 0.0 || z > 1.0) discard;
    /* always lose to real geometry lying on the grid plane: the depth written is that of a point 0.05% further along
       the view ray (reverse-Z: smaller = farther), so coplanar surfaces win the GREATER_OR_EQUAL test cleanly */
    vec4 pushed = frame.viewProj * vec4(ro + rd * (t * 1.0005), 1.0);
    gl_FragDepth = clamp(pushed.z / pushed.w, 0.0, 1.0);

    float cell = frame.grid.x;
    float minor = gridLine(p.xz, cell);
    float major = gridLine(p.xz, cell * abs(frame.grid.y));
    float dist = length(p - frame.cameraPos.xyz);
    float fade = 1.0 - clamp(dist / frame.grid.z, 0.0, 1.0);
    vec3 col = vec3(0.55);
    float alpha = max(minor * 0.25, major * 0.6);
    /* axes: internal X red / Z blue; s&box space (grid.y < 0): s&box X (internal -Z) red, s&box Y (internal -X) green */
    vec2 w = fwidth(p.xz);
    bool sbox = frame.grid.y < 0.0;
    if (abs(p.z) < w.y * 1.5) { col = sbox ? vec3(0.2, 0.8, 0.25) : vec3(0.9, 0.2, 0.2); alpha = 0.9; }
    if (abs(p.x) < w.x * 1.5) { col = sbox ? vec3(0.9, 0.2, 0.2) : vec3(0.2, 0.4, 0.95); alpha = 0.9; }
    alpha *= fade;
    if (alpha <= 0.002) discard;
    outColor = vec4(col, alpha);
}
