// The starfighter's HUD and prompts (from Ringgate's Buffer B): a 3x5 pixel font, labels and numbers, the canopy HUD
// (boresight, flight path marker, pitch ladder, readouts, markers on the wormhole's mouth and the ring), prompts.
// Screen coordinates as Ringgate's: uv = (2 fragCoord - resolution) / resolution.y, y up.

#ifndef RG_HUD_GLSL
#define RG_HUD_GLSL 1

int glyph(int c)
{
    if (c == 48) return 31599;
    if (c == 49) return 11415;
    if (c == 50) return 29671;
    if (c == 51) return 29647;
    if (c == 52) return 23497;
    if (c == 53) return 31183;
    if (c == 54) return 31215;
    if (c == 55) return 29257;
    if (c == 56) return 31727;
    if (c == 57) return 31695;
    if (c == 65) return 11245;
    if (c == 66) return 27566;
    if (c == 67) return 14627;
    if (c == 68) return 27502;
    if (c == 69) return 31143;
    if (c == 70) return 31140;
    if (c == 71) return 14699;
    if (c == 72) return 23533;
    if (c == 73) return 29847;
    if (c == 74) return 4714;
    if (c == 75) return 23861;
    if (c == 76) return 18727;
    if (c == 77) return 24557;
    if (c == 78) return 27501;
    if (c == 79) return 11114;
    if (c == 80) return 27556;
    if (c == 82) return 27565;
    if (c == 83) return 14478;
    if (c == 84) return 29842;
    if (c == 85) return 23407;
    if (c == 86) return 23402;
    if (c == 87) return 23549;
    if (c == 88) return 23213;
    if (c == 89) return 23186;
    if (c == 90) return 29351;
    if (c == 46) return 2;
    if (c == 45) return 448;
    if (c == 47) return 4772;
    return 0;
}

float charPix(vec2 p, int c) {
    if (p.x < 0.0 || p.y < 0.0 || p.x >= 3.0 || p.y >= 5.0) return 0.0;
    int bits = glyph(c);
    int x = int(p.x);
    int row = int(p.y);
    return float((bits >> (row * 3 + (2 - x))) & 1);
}

// A short label, packed as up to 4 characters per int (first character in the low byte), up to 12
float label(vec2 uv, vec2 at, float px, int a, int b, int c3, int n) {
    vec2 p = (uv - at) / px;
    if (p.y < 0.0 || p.y >= 5.0 || p.x < 0.0) return 0.0;
    int i = int(p.x / 4.0);
    if (i >= n) return 0.0;
    int packed = i < 4 ? a : (i < 8 ? b : c3);
    int c = (packed >> ((i % 4) * 8)) & 255;
    return charPix(vec2(mod(p.x, 4.0), p.y), c);
}

float number(vec2 uv, vec2 at, float px, float v, int whole, int frac) {
    vec2 p = (uv - at) / px;
    if (p.y < 0.0 || p.y >= 5.0) return 0.0;
    int total = whole + (frac > 0 ? frac + 1 : 0) + (v < 0.0 ? 1 : 0);
    int i = total - 1 - int(floor(-p.x / 4.0));
    if (p.x > 0.0 || i < 0 || i >= total) return 0.0;
    vec2 cell = vec2(mod(p.x, 4.0), p.y);
    float a = abs(v);
    int c;
    int k = i - (v < 0.0 ? 1 : 0);
    if (v < 0.0 && i == 0) c = 45;
    else if (frac > 0 && k == whole) c = 46;
    else {
        int pos = k < whole ? whole - 1 - k : -(k - whole);
        float digit = mod(floor(a / pow(10.0, float(pos)) + 1e-4), 10.0);
        if (pos > 0 && a < pow(10.0, float(pos))) return 0.0;
        c = 48 + int(digit);
    }
    return charPix(cell, c);
}

float hudLine(float d, float w) {
    return 1.0 - smoothstep(w * 0.5, w, abs(d));
}


float prompt(vec2 uv, float px, int a, int b, int n) {
    return label(uv, vec2(-float(n) * 2.0 * px, -0.62), px, a, b, 0, n);
}


// The ship's HUD on the canopy glass: boresight, flight path marker, pitch ladder against the system's plane, readouts;
// diamonds on the wormhole's mouth and on the ring here, with their ranges
float hud(vec2 uv, vec2 suv, float focal, vec3 velShip, float speed, float g, float throttle, float near,
          float distThroat, float inB, vec3 fwdSys, vec3 upSys, vec3 rightSys, vec3 toMouthShip, float mouthDist,
          vec3 toRingShip, float ringDist) {
    float px = 0.0055;
    float w = 0.0035;
    float v = 0.0;
    float r = length(uv);
    v += hudLine(r - 0.022, w) * step(0.35, abs(normalize(uv + 1e-6).x) + 0.0);
    v += hudLine(uv.y, w) * step(0.03, abs(uv.x)) * step(abs(uv.x), 0.06);
    if (velShip.z > 0.05 && length(velShip) > 0.05) {
        vec2 fp = velShip.xy / velShip.z * focal;
        vec2 dp = uv - fp;
        v += hudLine(length(dp) - 0.016, w);
        v += hudLine(dp.y, w) * step(0.016, abs(dp.x)) * step(abs(dp.x), 0.04);
        v += hudLine(dp.x, w) * step(0.016, dp.y) * step(dp.y, 0.03);
    }
    vec2 upOnScreen = vec2(rightSys.y, upSys.y);
    vec2 eUp = length(upOnScreen) > 1e-4 ? normalize(upOnScreen) : vec2(0.0, 1.0);
    vec2 eRight = vec2(eUp.y, -eUp.x);
    vec2 lv = vec2(dot(uv, eRight), dot(uv, eUp));
    float pitchNow = asin(clamp(fwdSys.y, -1.0, 1.0));
    float base = floor(degrees(pitchNow) / 10.0);
    for (int i = -3; i <= 4; i++) {
        float rungDeg = (base + float(i)) * 10.0;
        if (abs(rungDeg) > 90.0) continue;
        float dy = radians(rungDeg) - pitchNow;
        if (abs(dy) > 1.2) continue;
        float y = focal * tan(dy);
        float ax = abs(lv.x);
        float onRung = hudLine(lv.y - y, w) * step(0.14, ax) * step(ax, 0.4);
        float dashed = rungDeg < 0.0 ? step(0.45, fract(ax * 22.0)) : 1.0;
        float horizon = rungDeg == 0.0 ? hudLine(lv.y - y, w) * step(0.06, ax) * step(ax, 0.55) : 0.0;
        float tick = hudLine(ax - 0.4, w) * step(0.0, (lv.y - y) * -sign(rungDeg + 0.001)) * step(abs(lv.y - y), 0.02);
        v += max(onRung * dashed, horizon) * 0.85 + tick * 0.6 * step(0.5, abs(rungDeg));
    }
    float x0 = -0.75;
    v += label(suv, vec2(x0, 0.10), px, 0x445053, 0, 0, 3);                 // SPD
    v += number(suv, vec2(x0 + 0.23, 0.02), px * 1.6, speed, 4, 1);
    v += label(suv, vec2(x0, -0.08), px, 0x524854, 0, 0, 3);                // THR
    v += step(x0, suv.x) * step(suv.x, x0 + 0.2 * clamp(throttle, 0.0, 1.0)) * step(-0.115, suv.y) * step(suv.y, -0.1) * 0.9;
    v += hudLine(suv.y + 0.1075, 0.003) * step(x0, suv.x) * step(suv.x, x0 + 0.2) * 0.4;
    float x1 = 0.52;
    v += label(suv, vec2(x1, 0.10), px, 0x47, 0, 0, 1);                     // G
    v += number(suv, vec2(x1 + 0.2, 0.02), px * 1.6, g, 2, 1);
    v += label(suv, vec2(x1, -0.08), px, 0x5241454e, 0, 0, 4);              // NEAR
    v += number(suv, vec2(x1 + 0.2, -0.16), px, near, 5, 0);
    float hdg = mod(degrees(atan(fwdSys.x, fwdSys.z)) + 360.0, 360.0);
    v += label(suv, vec2(-0.07, 0.42), px, 0x474448, 0, 0, 3);              // HDG
    v += number(suv, vec2(0.08, 0.42), px, hdg, 3, 0);
    v += label(suv, vec2(-0.15, -0.40), px, 0x47524147, 0x55544e41, 0x41, 9) * 0.9 * inB;          // GARGANTUA
    v += label(suv, vec2(-0.06, -0.40), px, 0x4c4f53, 0, 0, 3) * 0.9 * (1.0 - inB);               // SOL
    v += label(suv, vec2(-0.2, -0.47), px, 0x4f524854, 0x5441, 0, 6) * 0.7;                       // THROAT
    v += number(suv, vec2(0.14, -0.47), px, distThroat, 5, 1) * 0.7;
    if (toMouthShip.z > 0.0) {
        float show = smoothstep(L_ESC, L_ESC * 1.5, distThroat);
        vec2 m = toMouthShip.xy / toMouthShip.z * focal;
        vec2 dm = uv - m;
        v += hudLine(abs(dm.x) + abs(dm.y) - 0.035, w) * show;
        v += number(uv, m + vec2(0.11, -0.012), px, mouthDist, 5, 0) * 0.8 * show;
        v += label(uv, m + vec2(-0.012, 0.05), px, 0x4857, 0, 0, 2) * 0.8 * show;                  // WH
    }
    if (toRingShip.z > 0.0 && ringDist > 30.0) {
        vec2 m = toRingShip.xy / toRingShip.z * focal;
        vec2 dm = abs(uv - m);
        v += hudLine(max(dm.x, dm.y) - 0.03, w);
        v += number(uv, m + vec2(0.11, -0.012), px, ringDist, 5, 0) * 0.8;
        v += label(uv, m + vec2(-0.02, 0.045), px, 0x474e4952, 0, 0, 4) * 0.8;                      // RING
    }
    return clamp(v, 0.0, 1.0);
}

// The cockpit's screen: a radar, you in the middle, nose up; the star (or the black hole), planets, the wormhole's

#endif
