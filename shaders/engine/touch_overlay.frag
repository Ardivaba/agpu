#version 450
// The engine's on-screen touch controls (src/game/touch.c): a stick, buttons with labels, a menu button and, for tests
// and the editor's preview, dots where fingers are. Drawn over the presented view (top-left origin, view pixels) with
// premultiplied alpha. Shapes come from the CPU each frame; labels are 5x7 glyphs packed into the shape record.
layout(push_constant) uniform Push { vec2 size; vec2 pad; } pc;
struct Shape { vec4 geo; vec4 col; uvec4 g0; uvec4 g1; };   // geo: centre xy, radius, kind; col: pressed, alpha, glyph count
layout(set = 0, binding = 0, std140) uniform Overlay { uvec4 head; vec4 style; Shape s[24]; } ov;
layout(location = 0) out vec4 color;

// coverage of a disc / a ring edge, 1 px antialiased
float disc(float d, float r) { return clamp(r - d + 0.5, 0.0, 1.0); }

void over(inout vec4 acc, vec3 rgb, float a)
{
    acc.rgb = acc.rgb + (1.0 - acc.a) * rgb * a;
    acc.a = acc.a + (1.0 - acc.a) * a;
}

uint glyphRows(Shape s, int i, out uint hi)
{
    uvec4 v = i < 2 ? s.g0 : s.g1;
    int k = i & 1;
    hi = k == 0 ? v.y : v.w;
    return k == 0 ? v.x : v.z;
}

// 1 where the label's glyphs cover p (p relative to the centre)
float label(Shape s, vec2 p, float px)
{
    int n = int(s.col.z + 0.5);
    if (n <= 0) return 0.0;
    float w = float(n * 6 - 1) * px, h = 7.0 * px;
    vec2 q = p + vec2(w, h) * 0.5;
    if (q.x < 0.0 || q.y < 0.0 || q.x >= w || q.y >= h) return 0.0;
    int col = int(q.x / px), row = int(q.y / px);
    int gi = col / 6, gx = col - gi * 6;
    if (gx >= 5) return 0.0;
    uint hi;
    uint lo = glyphRows(s, gi, hi);
    uint bits = row < 6 ? (lo >> uint(row * 5)) & 31u : hi & 31u;
    return ((bits >> uint(4 - gx)) & 1u) != 0u ? 1.0 : 0.0;
}

void main()
{
    vec2 p = gl_FragCoord.xy;
    float sc = max(ov.style.y, 0.5);
    vec4 acc = vec4(0.0);
    int n = int(min(ov.head.x, 24u));
    // painter's order: later shapes on top (accumulate back to front: walk from the last)
    for (int i = n - 1; i >= 0; i--) {
        Shape s = ov.s[i];
        vec2 c = s.geo.xy;
        float r = s.geo.z;
        int kind = int(s.geo.w + 0.5);
        float pressed = s.col.x, alpha = s.col.y;
        vec2 d2 = p - c;
        float d = length(d2);
        if (d > r * 1.6 + 8.0) continue;
        vec4 layer = vec4(0.0);
        if (kind == 1) {            // stick base
            float bw = 2.0 * sc;
            over(layer, vec3(1.0), disc(abs(d - r + bw * 0.5), bw * 0.5) * 0.35);
            over(layer, vec3(1.0), disc(d, r) * (0.10 + 0.05 * pressed));
        } else if (kind == 2) {     // knob
            over(layer, vec3(1.0), disc(d, r) * (0.55 + 0.2 * pressed));
            over(layer, vec3(0.0), clamp(1.0 - (d - r) / (8.0 * sc), 0.0, 1.0) * step(r, d) * 0.25);
        } else if (kind == 3 || kind == 4) {   // button, main button
            bool main = kind == 4;
            float rr = r * (pressed > 0.5 ? 0.94 : 1.0);
            float bw = 2.0 * sc;
            vec3 fill = main ? vec3(1.0, 0.77, 0.0) : vec3(1.0);
            float fa = main ? mix(0.28, 0.6, pressed) : mix(0.12, 0.45, pressed);
            vec3 edge = main ? vec3(1.0, 0.84, 0.25) : vec3(1.0);
            float ea = main ? 0.8 : 0.4;
            float px = max(1.0, floor((main ? 2.6 : 2.2) * sc + 0.5));
            float lab = label(s, d2, px);
            float shadow = label(s, d2 - vec2(0.0, px * 0.5), px);
            over(layer, vec3(1.0), lab);
            over(layer, vec3(0.0), shadow * 0.6);
            over(layer, edge, disc(abs(d - rr + bw * 0.5), bw * 0.5) * ea);
            over(layer, fill, disc(d, rr) * fa);
        } else if (kind == 5) {     // menu: a rounded square with three bars
            vec2 q = abs(d2) - vec2(r - 10.0 * sc);
            float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 10.0 * sc;
            float inside = clamp(0.5 - sd, 0.0, 1.0);
            float border = clamp(0.5 - abs(sd + 0.5 * sc), 0.0, 1.0);
            float bars = 0.0;
            for (int b = -1; b <= 1; b++) {
                vec2 bq = abs(d2 - vec2(0.0, float(b) * 6.0 * sc)) - vec2(9.0 * sc, 1.2 * sc);
                bars = max(bars, clamp(0.5 - max(bq.x, bq.y), 0.0, 1.0));
            }
            over(layer, vec3(1.0), bars);
            over(layer, vec3(1.0), border * 0.35);
            over(layer, pressed > 0.5 ? vec3(1.0) : vec3(0.0), inside * 0.35);
        } else if (kind == 6) {     // a finger
            vec3 tint = pressed > 0.5 ? vec3(1.0, 0.6, 0.2) : vec3(0.3, 0.8, 1.0);
            over(layer, tint, disc(abs(d - r + 1.5 * sc), 1.5 * sc) * 0.9);
            over(layer, tint, disc(d, r) * 0.35);
        }
        layer *= alpha;
        // layer goes under what is already accumulated (we walk front to back)
        acc.rgb = acc.rgb + (1.0 - acc.a) * layer.rgb;
        acc.a = acc.a + (1.0 - acc.a) * layer.a;
    }
    color = acc * clamp(ov.style.x, 0.0, 1.0);
}
