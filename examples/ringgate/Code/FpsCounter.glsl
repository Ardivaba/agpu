//@ title "FPS Counter"
//@ category "Ringgate"
//@ icon "speed"
//@ order 100
//@ description "The frame rate, top right of the game view: 'nnn FPS' in a 3x5 pixel font, white with a dark shadow (as the original Ringgate's Image pass). Not drawn in the editor's Scene view."

[Property, Color] vec3 TextColor = vec3(1.0, 0.95, 0.8);
[Property, Range(0, 10), Title("Brightness (HDR, before the tone curve)")] float Brightness = 4.0;

// a 3x5 pixel font (digits, then F P S), each glyph 15 bits, top row first
float fpsGlyph(int g, vec2 p)
{
    if (p.x < 0.0 || p.y < 0.0 || p.x >= 3.0 || p.y >= 5.0) return 0.0;
    return float((g >> (int(p.y) * 3 + 2 - int(p.x))) & 1);
}

float fpsText(vec2 fc, vec2 res)
{
    const int G[13] = int[](31599, 11415, 29671, 29647, 23497, 31183, 31215, 29257, 31727, 31695, 31140, 27556, 31183);
    float s = max(2.0, floor(res.y / 240.0));
    int fps = min(int(iFrameRate + 0.5), 999);
    vec2 p = (fc - vec2(res.x - s * 28.0 - 14.0, res.y - s * 5.0 - 14.0)) / s;
    int slot = int(floor(p.x / 4.0));
    if (p.x < 0.0 || slot > 6) return 0.0;
    vec2 q = vec2(p.x - float(slot) * 4.0, p.y);
    int g = -1;
    if (slot < 3) {
        int div = slot == 0 ? 100 : (slot == 1 ? 10 : 1);
        if (fps >= div || slot == 2) g = G[(fps / div) % 10];
    } else if (slot >= 4) {
        g = G[6 + slot];
    }
    return g < 0 ? 0.0 : fpsGlyph(g, q);
}

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
#ifdef SGPU_FRAGMENT
    if (sgRayLevel != 0 || iEditor != 0) return false;
    vec2 res = iResolution.xy;
    vec2 fc = gl_FragCoord.xy;                     // (y up here, as Shadertoy's fragCoord: the scene pass flips its viewport)
    float s = max(2.0, floor(res.y / 240.0));
    float shadow = fpsText(fc + vec2(-s, s) * 0.5, res);
    float text = fpsText(fc, res);
    if (shadow + text <= 0.0) return false;
    color = mix(color, vec3(0.0), shadow * 0.6);
    color = mix(color, TextColor * Brightness, text);
    return true;
#else
    return false;
#endif
}
