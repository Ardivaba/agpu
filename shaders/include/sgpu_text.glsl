// sgpu_text.glsl — bitmap text for HUDs and debug overlays in any pass (fragment or compute).
// Glyphs: font8x8_basic by Daniel Hepper, based on the IBM public domain VGA font (public domain), ASCII 32..126.
//
// Coordinates are Shadertoy fragCoord pixels (origin bottom-left). `origin` is the bottom-left corner of the first
// character cell, `px` the size of one font pixel in screen pixels (a character cell is 8px x 8px). Every function
// returns coverage in [0, 1]; combine with col = mix(col, textColor, coverage).
//
//   float c = sgPrintInt(fragCoord, vec2(20.0, 20.0), 3.0, score, 3);
//   const int title[] = int[](83, 38, 71, 80, 85);          // "A&GPU"
//   float t = 0.0; SG_PRINT(t, fragCoord, vec2(20.0, 60.0), 4.0, title);
//
// Characters are plain ints (ASCII codes); 'A' = 65, '0' = 48, ' ' = 32.
#ifndef SGPU_TEXT_GLSL
#define SGPU_TEXT_GLSL 1

const uint SG_FONT[190] = uint[](
    0x00000000u, 0x00000000u, 0x183c3c18u, 0x00180018u, 0x00003636u, 0x00000000u, 0x367f3636u, 0x0036367fu,
    0x1e033e0cu, 0x000c1f30u, 0x18336300u, 0x0063660cu, 0x6e1c361cu, 0x006e333bu, 0x00030606u, 0x00000000u,
    0x06060c18u, 0x00180c06u, 0x18180c06u, 0x00060c18u, 0xff3c6600u, 0x0000663cu, 0x3f0c0c00u, 0x00000c0cu,
    0x00000000u, 0x060c0c00u, 0x3f000000u, 0x00000000u, 0x00000000u, 0x000c0c00u, 0x0c183060u, 0x00010306u,
    0x7b73633eu, 0x003e676fu, 0x0c0c0e0cu, 0x003f0c0cu, 0x1c30331eu, 0x003f3306u, 0x1c30331eu, 0x001e3330u,
    0x33363c38u, 0x0078307fu, 0x301f033fu, 0x001e3330u, 0x1f03061cu, 0x001e3333u, 0x1830333fu, 0x000c0c0cu,
    0x1e33331eu, 0x001e3333u, 0x3e33331eu, 0x000e1830u, 0x000c0c00u, 0x000c0c00u, 0x000c0c00u, 0x060c0c00u,
    0x03060c18u, 0x00180c06u, 0x003f0000u, 0x00003f00u, 0x30180c06u, 0x00060c18u, 0x1830331eu, 0x000c000cu,
    0x7b7b633eu, 0x001e037bu, 0x33331e0cu, 0x0033333fu, 0x3e66663fu, 0x003f6666u, 0x0303663cu, 0x003c6603u,
    0x6666361fu, 0x001f3666u, 0x1e16467fu, 0x007f4616u, 0x1e16467fu, 0x000f0616u, 0x0303663cu, 0x007c6673u,
    0x3f333333u, 0x00333333u, 0x0c0c0c1eu, 0x001e0c0cu, 0x30303078u, 0x001e3333u, 0x1e366667u, 0x00676636u,
    0x0606060fu, 0x007f6646u, 0x7f7f7763u, 0x0063636bu, 0x7b6f6763u, 0x00636373u, 0x6363361cu, 0x001c3663u,
    0x3e66663fu, 0x000f0606u, 0x3333331eu, 0x00381e3bu, 0x3e66663fu, 0x00676636u, 0x0e07331eu, 0x001e3338u,
    0x0c0c2d3fu, 0x001e0c0cu, 0x33333333u, 0x003f3333u, 0x33333333u, 0x000c1e33u, 0x6b636363u, 0x0063777fu,
    0x1c366363u, 0x0063361cu, 0x1e333333u, 0x001e0c0cu, 0x1831637fu, 0x007f664cu, 0x0606061eu, 0x001e0606u,
    0x180c0603u, 0x00406030u, 0x1818181eu, 0x001e1818u, 0x63361c08u, 0x00000000u, 0x00000000u, 0xff000000u,
    0x00180c0cu, 0x00000000u, 0x301e0000u, 0x006e333eu, 0x3e060607u, 0x003b6666u, 0x331e0000u, 0x001e3303u,
    0x3e303038u, 0x006e3333u, 0x331e0000u, 0x001e033fu, 0x0f06361cu, 0x000f0606u, 0x336e0000u, 0x1f303e33u,
    0x6e360607u, 0x00676666u, 0x0c0e000cu, 0x001e0c0cu, 0x30300030u, 0x1e333330u, 0x36660607u, 0x0067361eu,
    0x0c0c0c0eu, 0x001e0c0cu, 0x7f330000u, 0x00636b7fu, 0x331f0000u, 0x00333333u, 0x331e0000u, 0x001e3333u,
    0x663b0000u, 0x0f063e66u, 0x336e0000u, 0x78303e33u, 0x6e3b0000u, 0x000f0666u, 0x033e0000u, 0x001f301eu,
    0x0c3e0c08u, 0x00182c0cu, 0x33330000u, 0x006e3333u, 0x33330000u, 0x000c1e33u, 0x6b630000u, 0x00367f7fu,
    0x36630000u, 0x0063361cu, 0x33330000u, 0x1f303e33u, 0x193f0000u, 0x003f260cu, 0x070c0c38u, 0x00380c0cu,
    0x00181818u, 0x00181818u, 0x380c0c07u, 0x00070c0cu, 0x00003b6eu, 0x00000000u
);

// Pixel (x, y) of glyph `ch`, with (0, 0) the top-left pixel of the 8x8 cell.
float sgGlyphPixel(int ch, ivec2 p)
{
    if (ch < 32 || ch > 126 || p.x < 0 || p.y < 0 || p.x > 7 || p.y > 7) return 0.0;
    uint word = SG_FONT[(ch - 32) * 2 + (p.y >> 2)];
    uint row = (word >> uint((p.y & 3) * 8)) & 0xFFu;
    return float((row >> uint(p.x)) & 1u);
}

float sgChar(vec2 fragCoord, vec2 origin, float px, int ch)
{
    vec2 q = (fragCoord - origin) / px;
    if (q.x < 0.0 || q.y < 0.0 || q.x >= 8.0 || q.y >= 8.0) return 0.0;
    return sgGlyphPixel(ch, ivec2(int(q.x), 7 - int(q.y)));
}

// Advance between characters, in screen pixels.
float sgCharAdvance(float px) { return 8.0 * px; }

// Non-negative or negative integer, at least `minDigits` digits (zero padded). Up to 10 digits.
float sgPrintInt(vec2 fragCoord, vec2 origin, float px, int value, int minDigits)
{
    vec2 q = (fragCoord - origin) / px;
    if (q.y < 0.0 || q.y >= 8.0 || q.x < 0.0) return 0.0;
    bool neg = value < 0;
    uint v = uint(neg ? -value : value);
    int digits = 1;
    for (uint t = v / 10u; t > 0u; t /= 10u) digits++;
    digits = max(digits, minDigits);
    int total = digits + (neg ? 1 : 0);
    int cell = int(q.x / 8.0);
    if (cell >= total) return 0.0;
    int ch;
    if (neg && cell == 0) ch = 45;
    else {
        int place = total - 1 - cell;
        uint d = v;
        for (int i = 0; i < place; i++) d /= 10u;
        ch = 48 + int(d % 10u);
    }
    return sgChar(fragCoord, origin + vec2(float(cell) * 8.0 * px, 0.0), px, ch);
}

// Fixed-point number with `decimals` digits after the point.
float sgPrintFloat(vec2 fragCoord, vec2 origin, float px, float value, int decimals)
{
    decimals = clamp(decimals, 0, 6);
    float scale = pow(10.0, float(decimals));
    int whole = int(abs(value));
    int frac = int(round((abs(value) - float(whole)) * scale));
    if (float(frac) >= scale) { whole += 1; frac = 0; }
    float c = 0.0;
    vec2 o = origin;
    if (value < 0.0) { c = max(c, sgChar(fragCoord, o, px, 45)); o.x += 8.0 * px; }
    c = max(c, sgPrintInt(fragCoord, o, px, whole, 1));
    int wd = 1;
    for (int t = whole / 10; t > 0; t /= 10) wd++;
    o.x += float(wd) * 8.0 * px;
    if (decimals > 0) {
        c = max(c, sgChar(fragCoord, o, px, 46));
        o.x += 8.0 * px;
        c = max(c, sgPrintInt(fragCoord, o, px, frac, decimals));
    }
    return c;
}

// Prints a constant int array of ASCII codes: SG_PRINT(coverage, fragCoord, origin, px, array)
#define SG_PRINT(COV, FRAG, ORIGIN, PX, ARR)     for (int sg_i_ = 0; sg_i_ < (ARR).length(); sg_i_++)         COV = max(COV, sgChar(FRAG, (ORIGIN) + vec2(float(sg_i_) * 8.0 * (PX), 0.0), PX, (ARR)[sg_i_]))

// Soft drop shadow helper: coverage of the same text offset by one font pixel down-right.
#define SG_SHADOW_OFFSET(PX) vec2((PX), -(PX))

#endif
