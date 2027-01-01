/*
 * sgpu_ui.glsl — the GPU UI kit and GPU# text values (docs/gsharp.md "UI", src/ui/README.md).
 *
 * GPU# code gets this file whenever it uses Ui.* or a string; hand-written GLSL components can #include it too.
 *
 * Text values: SgText is GPU#'s `string` — up to 128 Latin-1 characters held by value (no heap), built from literals
 * (sgTextLit, emitted by the compiler), concatenated (sgTextCat) and formatted (sgTextInt, sgTextFixed, sgTextTime...).
 *
 * UI: immediate mode, run from a component's OnUpdate (one GPU thread per instance). Every call lays out, hit-tests
 * against the mouse and keyboard focus, and appends draw records to the UI buffer (binding 25, the ui module,
 * src/ui/ui_module.c): boxes and images are records; text is a run that the module's text kernel (ui_text.comp)
 * expands into glyph records, in the order they were made. The module draws screen records after tonemapping (exact
 * sRGB colours) and world records (panels in 3D) into the lit image with depth. Interaction state (hot, active,
 * focus, transitions, text fields) lives in a context record per (component instance, space) in the same buffer, so
 * it survives frames without any field of the component; the component keeps the values (slider positions...).
 *
 * Coordinates: UI units, top-left origin, y down (s&box / CSS). A screen is 1080 units tall by default; a world panel
 * is `size` units with `scale` inches per unit. Rects are vec4(x, y, width, height). Colours are sRGB with alpha.
 */
#ifndef SGPU_UI_GLSL
#define SGPU_UI_GLSL 1
#ifndef SG_GSX_ENGINE
#include "sgpu_gsharp.glsl"
#endif

/* ================================================================ text values (GPU# string) */

#define SG_TEXT_MAX 128u
struct SgText { uint len; uvec4 c[8]; };

SgText sgTextLit(uint n, uvec4 a) { return SgText(n, uvec4[8](a, uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u))); }
SgText sgTextLit(uint n, uvec4 a, uvec4 b) { return SgText(n, uvec4[8](a, b, uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u))); }
SgText sgTextLit(uint n, uvec4 a, uvec4 b, uvec4 c) { return SgText(n, uvec4[8](a, b, c, uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u))); }
SgText sgTextLit(uint n, uvec4 a, uvec4 b, uvec4 c, uvec4 d) { return SgText(n, uvec4[8](a, b, c, d, uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u))); }
SgText sgTextLit(uint n, uvec4 a, uvec4 b, uvec4 c, uvec4 d, uvec4 e) { return SgText(n, uvec4[8](a, b, c, d, e, uvec4(0u), uvec4(0u), uvec4(0u))); }
SgText sgTextLit(uint n, uvec4 a, uvec4 b, uvec4 c, uvec4 d, uvec4 e, uvec4 f) { return SgText(n, uvec4[8](a, b, c, d, e, f, uvec4(0u), uvec4(0u))); }
SgText sgTextLit(uint n, uvec4 a, uvec4 b, uvec4 c, uvec4 d, uvec4 e, uvec4 f, uvec4 g) { return SgText(n, uvec4[8](a, b, c, d, e, f, g, uvec4(0u))); }
SgText sgTextLit(uint n, uvec4 a, uvec4 b, uvec4 c, uvec4 d, uvec4 e, uvec4 f, uvec4 g, uvec4 h) { return SgText(n, uvec4[8](a, b, c, d, e, f, g, h)); }
/* An array that is indexed by a variable lives in the driver's scratch memory, a text parameter in every place its
   function is called from. So what reads a text character by character puts it here first: one array a program. (Copying
   a whole text needs no scratch.) Only for a loop that calls nothing with a text of its own. And what writes characters
   into a text does it in the second one and copies that back: one place to read and one to write, for the whole program.
   A card sets scratch aside for all its lanes at once, as much as the neediest program wants: one screen with 50 such
   arrays held 826 MB of an RX 9070 XT (docs/memory.md). Word w is four characters, w < 32. Two macros and no functions:
   a driver copies a function into every place that calls it. */
SgText _sgTextRead, _sgTextInto;
#define SG_TEXT_WORD(W) _sgTextRead.c[((W) >> 2u) & 7u][(W) & 3u]
#define SG_TEXT_OR(W, V) _sgTextInto.c[((W) >> 2u) & 7u][(W) & 3u] |= (V)
SgText sgTextEmpty() { return sgTextLit(0u, uvec4(0u)); }

uint sgTextAt(SgText t, uint i) { if (i >= t.len) return 0u; _sgTextRead = t; return (SG_TEXT_WORD(i >> 2u) >> ((i & 3u) * 8u)) & 0xFFu; }
int  sgTextLength(SgText t) { return int(t.len); }
/* sixteen letters in four numbers, the first in the lowest byte; the first 0 ends it (GPU# Format.Letters: a name that is kept in fields) */
SgText sgTextLetters(int a, int b, int c, int d)
{
    uvec4 w = uvec4(a, b, c, d);
    uint n = 0u;
    while (n < 16u && ((w[n >> 2u] >> ((n & 3u) * 8u)) & 0xFFu) != 0u) n++;
    for (uint i = 0u; i < 4u; i++) w[i] &= n >= 4u * i + 4u ? 0xFFFFFFFFu : n <= 4u * i ? 0u : (1u << ((n - 4u * i) * 8u)) - 1u;
    return sgTextLit(n, w);
}
void sgTextPut(inout SgText t, uint ch)
{
    if (t.len >= SG_TEXT_MAX) return;
    uint i = t.len;
    _sgTextInto = t;
    SG_TEXT_OR(i >> 2u, (ch & 0xFFu) << ((i & 3u) * 8u));
    t = _sgTextInto;
    t.len = i + 1u;
}
SgText sgTextChar(uint ch) { SgText t = sgTextEmpty(); sgTextPut(t, ch); return t; }
/* word at a time: b's words shifted into place after a's last character (chars past the end are zero) */
SgText sgTextCat(SgText a, SgText b)
{
    uint L = a.len, n = min(b.len, SG_TEXT_MAX - L);
    if (n == 0u) return a;
    uint shift = (L & 3u) * 8u, w0 = L >> 2u;
    _sgTextRead = b; _sgTextInto = a;
    for (uint w = 0u; w < (n + 3u) >> 2u; w++) {
        uint v = SG_TEXT_WORD(w);
        if (w * 4u + 4u > n) v &= 0xFFFFFFFFu >> ((w * 4u + 4u - n) * 8u);   /* only n characters of b */
        uint d = w0 + w;
        SG_TEXT_OR(d, v << shift);
        if (shift != 0u && d + 1u < 32u) SG_TEXT_OR(d + 1u, v >> (32u - shift));
    }
    a = _sgTextInto;
    a.len = L + n;
    return a;
}
SgText sgTextSub(SgText t, int start, int count)
{
    SgText r = sgTextEmpty();
    for (int i = max(start, 0); i < start + count && i < int(t.len); i++) sgTextPut(r, sgTextAt(t, uint(i)));
    return r;
}
SgText sgTextUpper(SgText t)
{
    SgText r = sgTextEmpty();
    for (uint i = 0u; i < t.len; i++) { uint c = sgTextAt(t, i); sgTextPut(r, (c >= 97u && c <= 122u) ? c - 32u : c); }
    return r;
}
bool sgTextEquals(SgText a, SgText b)
{
    if (a.len != b.len) return false;
    _sgTextRead = a; _sgTextInto = b;
    for (int i = 0; i < 8; i++) if (_sgTextRead.c[i] != _sgTextInto.c[i]) return false;
    return true;
}

/* unsigned digits, at least minDigits, with a thousands separator every 3 digits when sep != 0 */
void sgTextPutUint_(inout SgText t, uint v, int minDigits, uint sep)
{
    int digits = 1;
    for (uint x = v / 10u; x > 0u; x /= 10u) digits++;
    digits = max(digits, min(minDigits, 10));
    for (int d = digits - 1; d >= 0; d--) {
        uint p = 1u;
        for (int k = 0; k < d; k++) p *= 10u;
        sgTextPut(t, 48u + (v / p) % 10u);
        if (sep != 0u && d > 0 && d % 3 == 0) sgTextPut(t, sep);
    }
}
SgText sgTextIntPad(int v, int minDigits)
{
    SgText t = sgTextEmpty();
    if (v < 0) sgTextPut(t, 45u);
    sgTextPutUint_(t, v < 0 ? uint(-(v + 1)) + 1u : uint(v), minDigits, 0u);
    return t;
}
SgText sgTextInt(int v) { return sgTextIntPad(v, 1); }
SgText sgTextUint(uint v) { SgText t = sgTextEmpty(); sgTextPutUint_(t, v, 1, 0u); return t; }
SgText sgTextIntSep(int v)
{
    SgText t = sgTextEmpty();
    if (v < 0) sgTextPut(t, 45u);
    sgTextPutUint_(t, v < 0 ? uint(-(v + 1)) + 1u : uint(v), 1, 44u);
    return t;
}
SgText sgTextBool(bool b) { return b ? sgTextLit(4u, uvec4(0x65757254u, 0u, 0u, 0u)) : sgTextLit(5u, uvec4(0x736c6146u, 0x65u, 0u, 0u)); }
/* fixed point (C# "F<n>"), separators for "N<n>" */
SgText sgTextFixedEx_(float v, int decimals, uint sep)
{
    SgText t = sgTextEmpty();
    if (isnan(v)) return sgTextLit(3u, uvec4(0x4e614eu, 0u, 0u, 0u));
    decimals = clamp(decimals, 0, 6);
    float scale = 1.0;
    for (int k = 0; k < decimals; k++) scale *= 10.0;
    float a = min(abs(v), 4.0e9);
    float whole = floor(a);
    float frac = floor((a - whole) * scale + 0.5);
    if (frac >= scale) { whole += 1.0; frac = 0.0; }
    if (v < 0.0 && (whole > 0.0 || frac > 0.0)) sgTextPut(t, 45u);
    sgTextPutUint_(t, uint(whole), 1, sep);
    if (decimals > 0) { sgTextPut(t, 46u); sgTextPutUint_(t, uint(frac), decimals, 0u); }
    return t;
}
SgText sgTextFixed(float v, int decimals) { return sgTextFixedEx_(v, decimals, 0u); }
SgText sgTextNumber(float v, int decimals) { return sgTextFixedEx_(v, decimals, 44u); }
/* C#'s default float formatting, close enough for a HUD: up to 4 decimals, trailing zeros dropped */
SgText sgTextFloat(float v)
{
    SgText t = sgTextFixed(v, 4);
    uint n = t.len;
    bool dot = false;
    for (uint i = 0u; i < n; i++) dot = dot || sgTextAt(t, i) == 46u;
    if (!dot) return t;
    while (n > 0u && sgTextAt(t, n - 1u) == 48u) n--;
    if (n > 0u && sgTextAt(t, n - 1u) == 46u) n--;
    return sgTextSub(t, 0, int(n));
}
SgText sgTextPercent(float v, int decimals) { SgText t = sgTextFixed(v * 100.0, decimals); sgTextPut(t, 37u); return t; }
/* seconds as m:ss (h:mm:ss from an hour), and m:ss.cc */
SgText sgTextTime(float seconds)
{
    int s = int(floor(max(seconds, 0.0)));
    SgText t = sgTextEmpty();
    if (s >= 3600) { sgTextPutUint_(t, uint(s / 3600), 1, 0u); sgTextPut(t, 58u); sgTextPutUint_(t, uint((s / 60) % 60), 2, 0u); }
    else sgTextPutUint_(t, uint(s / 60), 1, 0u);
    sgTextPut(t, 58u);
    sgTextPutUint_(t, uint(s % 60), 2, 0u);
    return t;
}
SgText sgTextTimeMs(float seconds)
{
    float a = max(seconds, 0.0);
    SgText t = sgTextTime(a);
    sgTextPut(t, 46u);
    sgTextPutUint_(t, uint(floor(fract(a) * 100.0)), 2, 0u);
    return t;
}
SgText sgTextPadLeft(SgText t, int width, uint ch)
{
    if (int(t.len) >= width) return t;
    SgText r = sgTextEmpty();
    for (int i = int(t.len); i < width; i++) sgTextPut(r, ch);
    return sgTextCat(r, t);
}

/* the first count characters (a typewriter: sgTextReveal(t, seconds * 30.0)) */
SgText sgTextReveal(SgText t, float count) { return sgTextSub(t, 0, int(clamp(count, 0.0, float(t.len)))); }
/* the first count words, with the spaces between them (word-timed subtitles) */
SgText sgTextWords(SgText t, int count)
{
    int words = 0;
    bool inWord = false;
    for (uint i = 0u; i < t.len; i++) {
        bool space = sgTextAt(t, i) == 32u || sgTextAt(t, i) == 10u;
        if (!space && !inWord) { if (words == count) return sgTextSub(t, 0, int(i)); words++; }
        inWord = !space;
    }
    return t;
}
int sgTextWordCount(SgText t)
{
    int n = 0;
    bool w = false;
    for (uint i = 0u; i < t.len; i++) { bool sp = sgTextAt(t, i) == 32u || sgTextAt(t, i) == 10u; if (!sp && !w) n++; w = !sp; }
    return n;
}

/* ================================================================ the UI buffer (src/ui/ui_module.c) */

#ifndef SG_UI_BINDING
#define SG_UI_BINDING 25
#endif
layout(set = 0, binding = SG_UI_BINDING, std430) buffer SgUiBuffer { uint sg_ui[]; };

/* header words: keep in step with ui_module.c and ui.vert / ui_text.comp */
#define SG_UI_SDRAW     0u    /* screen records: indirect draw (vertexCount = 6 x records, 1, 0, 0) */
#define SG_UI_WDRAW     4u    /* world records */
#define SG_UI_SCAP      8u
#define SG_UI_WCAP      9u
#define SG_UI_CTXCAP    10u
#define SG_UI_PANELS    11u   /* world panels this frame (atomic) */
#define SG_UI_PANELCAP  12u
#define SG_UI_FRAME     13u
#define SG_UI_FONTS     14u
#define SG_UI_DROPPED   15u   /* records/runs that didn't fit this frame */
#define SG_UI_MOUSE     16u   /* x, y: render pixels from the top left */
#define SG_UI_MFLAGS    18u   /* bit 0 pointer locked, bit 1 the pointer is over the view, bit 2 the UI draws the pointer */
#define SG_UI_WHEEL     19u   /* notches the wheel turned this frame (a float; positive away from the user) */
#define SG_UI_SIZE      20u   /* render width, height the layout uses */
#define SG_UI_RUNS      22u   /* text runs this frame (atomic) */
#define SG_UI_RUNCAP    23u
#define SG_UI_OFF_GLYPH 24u
#define SG_UI_OFF_CTX   25u
#define SG_UI_OFF_PANEL 26u
#define SG_UI_OFF_SPRIM 27u
#define SG_UI_OFF_WPRIM 28u
#define SG_UI_OFF_RUN   29u
#define SG_UI_CTX_WORDS 256u
#define SG_UI_KBD_OWNER 33u     /* the context key that has the keyboard (arrows, Tab, Enter, Escape) */
#define SG_UI_KBD_FRAME 34u     /* the frame its owner last ran */
#define SG_UI_BLOCKS    40u   /* blocks of records reserved this frame (atomic) */
#define SG_UI_KBD_CLAIM 41u   /* who asks for the keyboard this frame (atomicMax; ui_order.comp decides) */
#define SG_UI_OFF_BLOCK 42u   /* the blocks: 3 words each (whose, first record, how many) */
#define SG_UI_OFF_ORDER 43u   /* the records in the order they are drawn: the screen's, then the world's */
#define SG_UI_BLOCKCAP  44u   /* 45, 46: how many records the two orders have */
#define SG_UI_SCREEN_HOT 32u   /* the frame screen UI was last under the pointer (not rewritten by the header) */

/* record kinds (ui.frag) */
#define SG_UI_BOX    1u
#define SG_UI_SHADOW 2u
#define SG_UI_GLYPH  3u
#define SG_UI_IMAGE  4u
#define SG_UI_GRADIENT 0x100u   /* box flag: bg -> bg2 from top to bottom */
#define SG_UI_FEED     0x200u   /* image flag: a view feed (linear HDR, bottom-up): flipped and tonemapped */
#define SG_UI_TURNED   0x400u   /* image flag: its part of the texture is shown turned a quarter clockwise */

/* text alignment (UiStyle.Align / TextAlign) */
#define SG_UI_LEFT   0
#define SG_UI_CENTER 1
#define SG_UI_RIGHT  2
#define SG_UI_TOP    0
#define SG_UI_MIDDLE 4
#define SG_UI_BOTTOM 8
#define SG_UI_WRAP   16

float sgUiF_(uint i) { return uintBitsToFloat(sg_ui[i]); }
bool  sgUiOn_() { return sg_ui.length() >= 64 && sg_ui[SG_UI_SCAP] > 0u; }
uint  sgUiPack_(vec4 c) { return packUnorm4x8(clamp(c, 0.0, 1.0)); }

/* ================================================================ styles */

struct SgUiStyle {
    vec4  bg;            /* background (sRGB, alpha) */
    vec4  bg2;           /* gradient bottom colour (gradient = 1) */
    vec4  border;
    vec4  text;
    vec4  shadow;
    vec4  padding;       /* left, top, right, bottom */
    vec2  shadowOffset;
    float radius;
    float borderWidth;
    float shadowBlur;
    float fontSize;      /* UI units (the em) */
    float weight;        /* 0 regular .. 1 bold (the distance field's edge moves out) */
    float opacity;
    int   font;          /* project.json sgpu.ui.fonts index + 1; 0 = the built-in font */
    int   align;         /* SG_UI_LEFT/CENTER/RIGHT | TOP/MIDDLE/BOTTOM | WRAP */
    float lineHeight;    /* in ems */
    float gradient;      /* unused: a gradient is on when bg2.a > 0 */
    vec4  outline;       /* text outline colour (outlineWidth > 0) */
    vec4  textShadow;    /* text drop shadow colour (alpha > 0) */
    vec2  textShadowOffset;
    float outlineWidth;  /* UI units around the glyphs */
    float textShadowBlur;/* UI units */
    float tracking;      /* extra space between letters, UI units */
};

SgUiStyle sgUiStyleNone()
{
    SgUiStyle s;
    s.bg = vec4(0.0); s.bg2 = vec4(0.0); s.border = vec4(0.0); s.text = vec4(1.0); s.shadow = vec4(0.0); s.padding = vec4(0.0);
    s.shadowOffset = vec2(0.0); s.radius = 0.0; s.borderWidth = 0.0; s.shadowBlur = 0.0; s.fontSize = 28.0; s.weight = 0.0;
    s.opacity = 1.0; s.font = 0; s.align = SG_UI_LEFT | SG_UI_MIDDLE; s.lineHeight = 1.25; s.gradient = 0.0;
    s.outline = vec4(0.0); s.textShadow = vec4(0.0); s.textShadowOffset = vec2(0.0); s.outlineWidth = 0.0; s.textShadowBlur = 0.0;
    s.tracking = 0.0;
    return s;
}
/* subtitles: white on anything (a dark outline and a soft shadow), centred at the bottom, wrapped */
SgUiStyle sgUiStyleSubtitle()
{
    SgUiStyle s = sgUiStyleNone();
    s.fontSize = 36.0; s.weight = 0.35;
    s.outline = vec4(0.0, 0.0, 0.0, 0.85); s.outlineWidth = 2.5;
    s.textShadow = vec4(0.0, 0.0, 0.0, 0.6); s.textShadowOffset = vec2(0.0, 3.0); s.textShadowBlur = 6.0;
    s.align = SG_UI_CENTER | SG_UI_BOTTOM | SG_UI_WRAP;
    s.lineHeight = 1.3;
    return s;
}
/* title cards and signs: big, bold, spaced out, a soft shadow */
SgUiStyle sgUiStyleTitle()
{
    SgUiStyle s = sgUiStyleNone();
    s.fontSize = 84.0; s.weight = 1.0; s.tracking = 6.0;
    s.textShadow = vec4(0.0, 0.0, 0.0, 0.55); s.textShadowOffset = vec2(0.0, 4.0); s.textShadowBlur = 10.0;
    s.align = SG_UI_CENTER | SG_UI_MIDDLE;
    return s;
}
SgUiStyle sgUiStyleText() { return sgUiStyleNone(); }
SgUiStyle sgUiStylePanel()
{
    SgUiStyle s = sgUiStyleNone();
    s.bg = vec4(0.07, 0.08, 0.11, 0.86);
    s.border = vec4(1.0, 1.0, 1.0, 0.08);
    s.borderWidth = 1.0;
    s.radius = 14.0;
    s.shadow = vec4(0.0, 0.0, 0.0, 0.45);
    s.shadowBlur = 24.0;
    s.shadowOffset = vec2(0.0, 6.0);
    s.padding = vec4(24.0);
    s.align = SG_UI_LEFT | SG_UI_TOP;
    return s;
}
SgUiStyle sgUiStyleButton()
{
    SgUiStyle s = sgUiStyleNone();
    s.bg = vec4(0.16, 0.18, 0.23, 0.95);
    s.border = vec4(1.0, 1.0, 1.0, 0.10);
    s.borderWidth = 1.0;
    s.radius = 10.0;
    s.padding = vec4(22.0, 10.0, 22.0, 10.0);
    s.weight = 0.5;
    s.align = SG_UI_CENTER | SG_UI_MIDDLE;
    return s;
}
SgUiStyle sgUiStyleFontSize(SgUiStyle s, float size) { s.fontSize = size; return s; }

/* ================================================================ rects: vec4(x, y, width, height) */

vec4 sgRect(float x, float y, float w, float h) { return vec4(x, y, w, h); }
bool sgRectContains(vec4 r, vec2 p) { return p.x >= r.x && p.y >= r.y && p.x < r.x + r.z && p.y < r.y + r.w; }
vec4 sgRectShrink(vec4 r, float l, float t, float rr, float b) { return vec4(r.x + l, r.y + t, max(r.z - l - rr, 0.0), max(r.w - t - b, 0.0)); }
vec4 sgRectShrink(vec4 r, float a) { return sgRectShrink(r, a, a, a, a); }
vec4 sgRectGrow(vec4 r, float a) { return vec4(r.xy - a, r.zw + 2.0 * a); }
vec2 sgRectCenter(vec4 r) { return r.xy + r.zw * 0.5; }
/* a size placed in a parent: anchor (0..1, 0..1) is both the parent's point and the child's pivot (0,0 top left,
   0.5,0.5 centred, 1,0 top right), offset in units */
vec4 sgRectAnchor(vec4 parent, vec2 anchor, vec2 size, vec2 offset) { return vec4(parent.xy + (parent.zw - size) * anchor + offset, size); }
vec4 sgRectTakeLeft(vec4 r, float w)   { return vec4(r.x, r.y, min(w, r.z), r.w); }
vec4 sgRectTakeRight(vec4 r, float w)  { w = min(w, r.z); return vec4(r.x + r.z - w, r.y, w, r.w); }
vec4 sgRectTakeTop(vec4 r, float h)    { return vec4(r.x, r.y, r.z, min(h, r.w)); }
vec4 sgRectTakeBottom(vec4 r, float h) { h = min(h, r.w); return vec4(r.x, r.y + r.w - h, r.z, h); }
vec4 sgRectSkipLeft(vec4 r, float w)   { w = min(w, r.z); return vec4(r.x + w, r.y, r.z - w, r.w); }
vec4 sgRectSkipRight(vec4 r, float w)  { return vec4(r.x, r.y, max(r.z - w, 0.0), r.w); }
vec4 sgRectSkipTop(vec4 r, float h)    { h = min(h, r.w); return vec4(r.x, r.y + h, r.z, r.w - h); }
vec4 sgRectSkipBottom(vec4 r, float h) { return vec4(r.x, r.y, r.z, max(r.w - h, 0.0)); }
/* cell i of n equal columns / rows with a gap */
vec4 sgRectColumn(vec4 r, int i, int n, float gap) { float w = (r.z - gap * float(n - 1)) / float(n); return vec4(r.x + float(i) * (w + gap), r.y, w, r.w); }
vec4 sgRectRow(vec4 r, int i, int n, float gap) { float h = (r.w - gap * float(n - 1)) / float(n); return vec4(r.x, r.y + float(i) * (h + gap), r.z, h); }
/* columns of the given widths from the left (x0 .. x0 + w, relative to r.x) */
vec4 sgRectSpan(vec4 r, float x0, float w) { return vec4(r.x + x0, r.y, w, r.w); }

/* ================================================================ per-thread state */

struct SgUiState {
    bool  on;
    uint  ctx;            /* word offset of the context record, 0 = none */
    uint  panel;          /* 0 = screen, k + 1 = world panel k */
    float scale;          /* target units per UI unit */
    vec2  size;           /* the space, UI units */
    vec4  safe;           /* the part of it a phone's notch, corners and home indicator leave free (x, y, w, h; UI units) */
    vec2  mouse;
    bool  mouseOk, down, pressed, released;
    uint  seed, seq, nextId, key;
    bool  kbd;            /* this context has the keyboard */
    uint  hot, hotNext, activeId;
    uint  focusSeq, focus, focusCount, modalBase, modalStart;
    bool  nav, accept, back, modalLast;
    int   navX;
    uint  textFocus;
    vec4  clip;           /* x0, y0, x1, y1 in UI units */
    float opacity;
    vec4  accent;
    uint  rNext, rEnd;    /* records reserved for this thread (a chunk: one atomic per 32 records) */
    uint  kNext, kEnd;    /* text runs reserved */
    int   depth;
    vec4  lr[8];          /* layout stack: rect, cursor, kind (0 column, 1 row), gap */
    float lc[8];
    int   lk[8];
    float lg[8];
};
SgUiState _sgUi;
/* where this program's type stands in the order of execution (comp_codegen.c emit_load): what a later one draws lies
   over what an earlier one drew, whichever ran first on the card */
uint _sgUiRank = 0u;

/* A UI in parts (GPU#: a big OnUpdate whose last calls draw whole screens is split by the compiler into the event and
   one [Kernel(Stage = Frame)] program per screen, so no one GPU program is huge: some drivers take minutes on a 200 KB
   module): the event stashes the thread's UI state into a [Local] array of the instance, the part's kernel takes it
   back and carries on where the event stopped, in the same frame, with the same context, reservations and layout. */
#define SG_UI_STASH_WORDS 128
void sgUiPack_(out uint w[SG_UI_STASH_WORDS])
{
    for (int j = 0; j < SG_UI_STASH_WORDS; j++) w[j] = 0u;
    w[0] = _sgUi.on ? 1u : 0u;
    w[1] = _sgUi.ctx;
    w[2] = _sgUi.panel;
    w[3] = floatBitsToUint(_sgUi.scale);
    for (int j = 0; j < 2; j++) w[4 + j] = floatBitsToUint(_sgUi.size[j]);
    for (int j = 0; j < 4; j++) w[6 + j] = floatBitsToUint(_sgUi.safe[j]);
    for (int j = 0; j < 2; j++) w[10 + j] = floatBitsToUint(_sgUi.mouse[j]);
    w[12] = _sgUi.mouseOk ? 1u : 0u;
    w[13] = _sgUi.down ? 1u : 0u;
    w[14] = _sgUi.pressed ? 1u : 0u;
    w[15] = _sgUi.released ? 1u : 0u;
    w[16] = _sgUi.seed;
    w[17] = _sgUi.seq;
    w[18] = _sgUi.nextId;
    w[19] = _sgUi.key;
    w[20] = _sgUi.kbd ? 1u : 0u;
    w[21] = _sgUi.hot;
    w[22] = _sgUi.hotNext;
    w[23] = _sgUi.activeId;
    w[24] = _sgUi.focusSeq;
    w[25] = _sgUi.focus;
    w[26] = _sgUi.focusCount;
    w[27] = _sgUi.modalBase;
    w[28] = _sgUi.modalStart;
    w[29] = _sgUi.nav ? 1u : 0u;
    w[30] = _sgUi.accept ? 1u : 0u;
    w[31] = _sgUi.back ? 1u : 0u;
    w[32] = _sgUi.modalLast ? 1u : 0u;
    w[33] = uint(_sgUi.navX);
    w[34] = _sgUi.textFocus;
    for (int j = 0; j < 4; j++) w[35 + j] = floatBitsToUint(_sgUi.clip[j]);
    w[39] = floatBitsToUint(_sgUi.opacity);
    for (int j = 0; j < 4; j++) w[40 + j] = floatBitsToUint(_sgUi.accent[j]);
    w[44] = _sgUi.rNext;
    w[45] = _sgUi.rEnd;
    w[46] = _sgUi.kNext;
    w[47] = _sgUi.kEnd;
    w[48] = uint(_sgUi.depth);
    for (int j = 0; j < 8; j++) { for (int c = 0; c < 4; c++) w[49 + j * 4 + c] = floatBitsToUint(_sgUi.lr[j][c]); w[81 + j] = floatBitsToUint(_sgUi.lc[j]); w[89 + j] = uint(_sgUi.lk[j]); w[97 + j] = floatBitsToUint(_sgUi.lg[j]); }
}
void sgUiUnpack_(uint w[SG_UI_STASH_WORDS])
{
    _sgUi.on = w[0] != 0u;
    _sgUi.ctx = w[1];
    _sgUi.panel = w[2];
    _sgUi.scale = uintBitsToFloat(w[3]);
    for (int j = 0; j < 2; j++) _sgUi.size[j] = uintBitsToFloat(w[4 + j]);
    for (int j = 0; j < 4; j++) _sgUi.safe[j] = uintBitsToFloat(w[6 + j]);
    for (int j = 0; j < 2; j++) _sgUi.mouse[j] = uintBitsToFloat(w[10 + j]);
    _sgUi.mouseOk = w[12] != 0u;
    _sgUi.down = w[13] != 0u;
    _sgUi.pressed = w[14] != 0u;
    _sgUi.released = w[15] != 0u;
    _sgUi.seed = w[16];
    _sgUi.seq = w[17];
    _sgUi.nextId = w[18];
    _sgUi.key = w[19];
    _sgUi.kbd = w[20] != 0u;
    _sgUi.hot = w[21];
    _sgUi.hotNext = w[22];
    _sgUi.activeId = w[23];
    _sgUi.focusSeq = w[24];
    _sgUi.focus = w[25];
    _sgUi.focusCount = w[26];
    _sgUi.modalBase = w[27];
    _sgUi.modalStart = w[28];
    _sgUi.nav = w[29] != 0u;
    _sgUi.accept = w[30] != 0u;
    _sgUi.back = w[31] != 0u;
    _sgUi.modalLast = w[32] != 0u;
    _sgUi.navX = int(w[33]);
    _sgUi.textFocus = w[34];
    for (int j = 0; j < 4; j++) _sgUi.clip[j] = uintBitsToFloat(w[35 + j]);
    _sgUi.opacity = uintBitsToFloat(w[39]);
    for (int j = 0; j < 4; j++) _sgUi.accent[j] = uintBitsToFloat(w[40 + j]);
    _sgUi.rNext = w[44];
    _sgUi.rEnd = w[45];
    _sgUi.kNext = w[46];
    _sgUi.kEnd = w[47];
    _sgUi.depth = int(w[48]);
    for (int j = 0; j < 8; j++) { for (int c = 0; c < 4; c++) _sgUi.lr[j][c] = uintBitsToFloat(w[49 + j * 4 + c]); _sgUi.lc[j] = uintBitsToFloat(w[81 + j]); _sgUi.lk[j] = int(w[89 + j]); _sgUi.lg[j] = uintBitsToFloat(w[97 + j]); }
}
#define SG_UI_STASH_SAVE(A) { uint sgw_[SG_UI_STASH_WORDS]; sgUiPack_(sgw_); for (int sgi_ = 0; sgi_ < SG_UI_STASH_WORDS; sgi_++) A[sgi_] = sgw_[sgi_]; }
#define SG_UI_STASH_LOAD(A) { uint sgw_[SG_UI_STASH_WORDS]; for (int sgi_ = 0; sgi_ < SG_UI_STASH_WORDS; sgi_++) sgw_[sgi_] = A[sgi_]; sgUiUnpack_(sgw_); }

/* the context record of key: found, claimed (atomically: instances run in parallel) or a stale one taken over */
uint sgUiContext_(uint key)
{
    key = max(key, 1u);
    uint cap = sg_ui[SG_UI_CTXCAP], base = sg_ui[SG_UI_OFF_CTX], frame = sg_ui[SG_UI_FRAME];
    if (cap == 0u) return 0u;
    uint h = (key * 2654435761u) % cap;
    for (uint n = 0u; n < cap; n++) {
        uint at = base + ((h + n) % cap) * SG_UI_CTX_WORDS;
        uint k = sg_ui[at];
        if (k == key) return at;
        if (k == 0u) {
            uint prev = atomicCompSwap(sg_ui[at], 0u, key);
            if (prev == key) return at;
            if (prev == 0u) {
                for (uint w = 1u; w < SG_UI_CTX_WORDS; w++) sg_ui[at + w] = 0u;
                sg_ui[at + 1u] = frame;
                return at;
            }
        }
    }
    for (uint n = 0u; n < cap; n++) {
        uint at = base + ((h + n) % cap) * SG_UI_CTX_WORDS;
        uint k = sg_ui[at];
        if (frame - sg_ui[at + 1u] > 600u && atomicCompSwap(sg_ui[at], k, key) == k) {
            for (uint w = 1u; w < SG_UI_CTX_WORDS; w++) sg_ui[at + w] = 0u;
            sg_ui[at + 1u] = frame;
            return at;
        }
    }
    return 0u;
}

void sgUiReset_(float scale, vec2 size)
{
    _sgUi.on = false; _sgUi.ctx = 0u; _sgUi.panel = 0u; _sgUi.scale = scale; _sgUi.size = size; _sgUi.safe = vec4(0.0, 0.0, size);
    _sgUi.mouse = vec2(-1e6); _sgUi.mouseOk = false; _sgUi.down = false; _sgUi.pressed = false; _sgUi.released = false;
    _sgUi.seed = 0u; _sgUi.seq = 0u; _sgUi.nextId = 0u; _sgUi.hot = 0u; _sgUi.hotNext = 0u; _sgUi.activeId = 0u;
    _sgUi.focusSeq = 0u; _sgUi.focus = 0u; _sgUi.focusCount = 0u; _sgUi.modalBase = 0u; _sgUi.modalStart = 0xFFFFFFFFu;
    _sgUi.nav = false; _sgUi.accept = false; _sgUi.back = false; _sgUi.modalLast = false; _sgUi.navX = 0;
    _sgUi.textFocus = 0u; _sgUi.clip = vec4(-1e9, -1e9, 1e9, 1e9); _sgUi.opacity = 1.0;
    _sgUi.accent = vec4(0.25, 0.58, 1.0, 1.0); _sgUi.depth = 0;
    _sgUi.rNext = 0u; _sgUi.rEnd = 0u; _sgUi.kNext = 0u; _sgUi.kEnd = 0u;
}

/* loads the context and this frame's input; mouse = the pointer in UI units, ok = usable */
void sgUiLoad_(uint key, vec2 mouse, bool ok)
{
    _sgUi.on = sgUiOn_();
    if (!_sgUi.on) return;
    uint c = sgUiContext_(key);
    _sgUi.ctx = c;
    _sgUi.seed = key * 0x9E3779B1u;
    _sgUi.key = max(key, 1u);
    /* one context has the keyboard: world panels never; a screen context when nobody else has it (claimed in sgUiEnd) */
    uint owner = sg_ui[SG_UI_KBD_OWNER];
    bool stale = sg_ui[SG_UI_FRAME] - sg_ui[SG_UI_KBD_FRAME] > 2u;
    _sgUi.kbd = _sgUi.panel == 0u && (owner == 0u || owner == _sgUi.key || stale);
    _sgUi.mouse = mouse;
    _sgUi.mouseOk = ok;
    _sgUi.down = sgKeyDown(1);
    _sgUi.pressed = sgKeyPressed(1) > 0.5;
    if (c == 0u) return;
    uint flags = sg_ui[c + 6u];
    bool prevDown = (sg_ui[c + 7u] & 1u) != 0u;
    _sgUi.released = (prevDown || _sgUi.pressed) && !_sgUi.down;
    _sgUi.hot = sg_ui[c + 2u];
    _sgUi.activeId = sg_ui[c + 3u];
    _sgUi.focus = sg_ui[c + 4u];
    _sgUi.focusCount = sg_ui[c + 5u];
    _sgUi.nav = (flags & 1u) != 0u;
    _sgUi.modalLast = (flags & 4u) != 0u;
    _sgUi.modalBase = sg_ui[c + 11u];
    _sgUi.textFocus = sg_ui[c + 10u];
    vec2 prevMouse = vec2(uintBitsToFloat(sg_ui[c + 8u]), uintBitsToFloat(sg_ui[c + 9u]));
    bool typing = _sgUi.textFocus != 0u;

    /* keyboard navigation: arrows / Tab move the focus, Enter / Space press, Escape / Backspace = back */
    bool shift = sgKeyDown(16);
    int dir = 0;
    if (!_sgUi.kbd) typing = true;   /* no keyboard: no navigation keys */
    if (!typing) {
        if (sgKeyPressed(40) > 0.5) dir = 1;
        if (sgKeyPressed(38) > 0.5) dir = -1;
    }
    if (_sgUi.kbd && sgKeyPressed(9) > 0.5) dir = shift ? -1 : 1;
    uint lo = _sgUi.modalLast ? _sgUi.modalBase : 0u;
    uint count = _sgUi.focusCount;
    if (dir != 0 && count > lo) {
        if (!_sgUi.nav) _sgUi.nav = true;
        else {
            uint span = count - lo;
            uint at = clamp(_sgUi.focus, lo, count - 1u) - lo;
            _sgUi.focus = lo + (at + span + uint(dir + int(span))) % span;
        }
        if (_sgUi.focus < lo || _sgUi.focus >= count) _sgUi.focus = lo;
    }
    if (ok && (distance(mouse, prevMouse) > 1.5 || _sgUi.pressed)) _sgUi.nav = false;
    if (_sgUi.nav && !typing) _sgUi.navX = (sgKeyPressed(39) > 0.5 ? 1 : 0) - (sgKeyPressed(37) > 0.5 ? 1 : 0);
    _sgUi.accept = _sgUi.nav && !typing && (sgKeyPressed(13) > 0.5 || sgKeyPressed(32) > 0.5);
    _sgUi.back = _sgUi.kbd && _sgUi.textFocus == 0u && (sgKeyPressed(27) > 0.5 || sgKeyPressed(8) > 0.5);
    sg_ui[c + 1u] = sg_ui[SG_UI_FRAME];
}

/* Screen space, `unitsTall` UI units from top to bottom (1080 by default, so layouts scale with the window). */
void sgUiBegin(uint key, float unitsTall)
{
    vec2 res = sg_ui.length() >= 64 ? vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u)) : vec2(0.0);
    if (res.x <= 0.0 || res.y <= 0.0) res = max(iResolution.xy, vec2(1.0));
    float scale = res.y / max(unitsTall, 1.0);
    sgUiReset_(scale, res / scale);
#ifdef SGPU_SAFE_AREA
    /* the safe area (sgpu.h sg_view_set_display: iSafeArea, insets in render pixels): Ui.Screen and the top-level layout
       keep out of a phone's notch and home indicator; Ui.FullScreen is still the whole screen */
    {
        vec2 k = res / max(iResolution.xy, vec2(1.0)) / scale;
        vec4 ins = max(iSafeArea, vec4(0.0)) * vec4(k.x, k.y, k.x, k.y);
        _sgUi.safe = vec4(ins.x, ins.y, max(_sgUi.size.x - ins.x - ins.z, 1.0), max(_sgUi.size.y - ins.y - ins.w, 1.0));
    }
#endif
    if (!sgUiOn_()) return;
    uint mf = sg_ui[SG_UI_MFLAGS];
    vec2 m = vec2(sgUiF_(SG_UI_MOUSE), sgUiF_(SG_UI_MOUSE + 1u)) / scale;
    sgUiLoad_(key, m, (mf & 1u) == 0u && (mf & 2u) != 0u);
}
void sgUiBegin(uint key) { sgUiBegin(key, 1080.0); }

/* the camera ray through a pointer at render pixel p (top left origin), s&box space */
#ifdef SGPU_SCENE_GLSL
void sgUiCameraRay_(vec2 p, out vec3 o, out vec3 d)
{
    vec2 res = vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u));
    if (res.x <= 0.0) res = max(iResolution.xy, vec2(1.0));
    vec4 q = sgCameraRotationSbox();
    o = sgCameraPositionSbox();
    float t = tan(radians(sgCameraFov()) * 0.5);
    vec2 ndc = vec2(p.x / res.x * 2.0 - 1.0, 1.0 - p.y / res.y * 2.0);
    d = normalize(sgForward(q) - sgLeft(q) * ndc.x * t * (res.x / res.y) + sgUp(q) * ndc.y * t);
}
/* a world point (s&box space) to screen UI units (1080 tall): xy, z = 1 when in front of the camera */
vec3 sgUiWorldToScreen(vec3 p, float unitsTall)
{
    vec2 res = sg_ui.length() >= 64 ? vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u)) : vec2(0.0);
    if (res.x <= 0.0) res = max(iResolution.xy, vec2(1.0));
    vec4 q = sgCameraRotationSbox();
    vec3 v = p - sgCameraPositionSbox();
    float z = dot(v, sgForward(q));
    if (z <= 0.001) return vec3(-1e6, -1e6, 0.0);
    float t = tan(radians(sgCameraFov()) * 0.5);
    vec2 ndc = vec2(dot(v, -sgLeft(q)) / (z * t * (res.x / res.y)), dot(v, sgUp(q)) / (z * t));
    vec2 px = vec2((ndc.x + 1.0) * 0.5 * res.x, (1.0 - ndc.y) * 0.5 * res.y);
    return vec3(px * (unitsTall / res.y), 1.0);
}
#endif

/* A world panel: `size` UI units, `scale` inches per unit, centred on pos, readable from in front of it (along the
   rotation's Forward, its text running along Left). The pointer is the mouse (or the screen centre while the pointer
   is locked) cast into the world; widgets react when it is over the panel's front. */
void sgUiBeginWorld(uint key, vec3 pos, vec4 rot, vec2 size, float scale)
{
    sgUiReset_(1.0, size);
    if (!sgUiOn_()) return;
#ifdef SGPU_SCENE_GLSL
    uint k = atomicAdd(sg_ui[SG_UI_PANELS], 1u);
    if (k >= sg_ui[SG_UI_PANELCAP]) return;
    vec3 ax = sgLeft(rot) * scale, ay = -sgUp(rot) * scale, n = sgForward(rot);
    vec3 corner = pos - ax * (size.x * 0.5) - ay * (size.y * 0.5);
    uint at = sg_ui[SG_UI_OFF_PANEL] + k * 16u;
    vec3 c = sgFromSbox(corner), x = sgFromSbox(ax), y = sgFromSbox(ay), nn = sgFromSbox(n) / SG_INCH;
    sg_ui[at + 0u] = floatBitsToUint(c.x); sg_ui[at + 1u] = floatBitsToUint(c.y); sg_ui[at + 2u] = floatBitsToUint(c.z);
    sg_ui[at + 3u] = floatBitsToUint(x.x); sg_ui[at + 4u] = floatBitsToUint(x.y); sg_ui[at + 5u] = floatBitsToUint(x.z);
    sg_ui[at + 6u] = floatBitsToUint(y.x); sg_ui[at + 7u] = floatBitsToUint(y.y); sg_ui[at + 8u] = floatBitsToUint(y.z);
    sg_ui[at + 9u] = floatBitsToUint(nn.x); sg_ui[at + 10u] = floatBitsToUint(nn.y); sg_ui[at + 11u] = floatBitsToUint(nn.z);
    sg_ui[at + 12u] = floatBitsToUint(size.x); sg_ui[at + 13u] = floatBitsToUint(size.y);
    sg_ui[at + 14u] = EntityId; sg_ui[at + 15u] = 0u;
    _sgUi.panel = k + 1u;
    _sgUi.clip = vec4(0.0, 0.0, size);
    /* the pointer on the panel */
    uint mf = sg_ui[SG_UI_MFLAGS];
    bool locked = (mf & 1u) != 0u;
    vec2 res = vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u));
    vec2 p = locked ? res * 0.5 : vec2(sgUiF_(SG_UI_MOUSE), sgUiF_(SG_UI_MOUSE + 1u));
    vec3 o, d;
    sgUiCameraRay_(p, o, d);
    float dn = dot(d, n);
    vec2 m = vec2(-1e6);
    bool ok = false;
    if (dn < -1e-4) {
        float t = dot(corner - o, n) / dn;
        vec3 h = o + d * t - corner;
        m = vec2(dot(h, ax), dot(h, ay)) / (scale * scale);
        /* screen UI under the pointer (last frame) covers the world */
        bool covered = sg_ui[SG_UI_FRAME] - sg_ui[SG_UI_SCREEN_HOT] <= 1u;
        ok = !covered && t > 0.0 && (locked || (mf & 2u) != 0u) && m.x >= 0.0 && m.y >= 0.0 && m.x < size.x && m.y < size.y;
    }
    sgUiLoad_(key ^ 0x5bd1e995u, m, ok);
#endif
}

#ifndef SG_GSX_ENGINE
void sgUiBeginWorldT(uint key, SgTransform t, vec2 size, float scale) { sgUiBeginWorld(key, t.position, t.rotation, size, scale); }
#endif

/* records and runs are reserved in chunks (one atomic each, instead of one per record): what a chunk has left at the
   end is written empty */
void sgUiFlush_()
{
    if (!_sgUi.on) return;
    bool world = _sgUi.panel != 0u;
    uint cap = sg_ui[world ? SG_UI_WCAP : SG_UI_SCAP], base = sg_ui[world ? SG_UI_OFF_WPRIM : SG_UI_OFF_SPRIM];
    for (uint i = _sgUi.rNext; i < min(_sgUi.rEnd, cap); i++) sg_ui[base + i * 16u + 10u] = 0u;
    uint kcap = sg_ui[SG_UI_RUNCAP], kbase = sg_ui[SG_UI_OFF_RUN];
    for (uint k = _sgUi.kNext; k < min(_sgUi.kEnd, kcap); k++) { sg_ui[kbase + k * 64u + 1u] = 0u; sg_ui[kbase + k * 64u + 17u] = 0u; }
    _sgUi.rNext = _sgUi.rEnd = 0u;
    _sgUi.kNext = _sgUi.kEnd = 0u;
}
/* notes that `count` records from `first` on are this program's (ui_order.comp puts them in their place) */
void sgUiBlockOf_(bool world, uint rank, uint first, uint count)
{
    uint b = atomicAdd(sg_ui[SG_UI_BLOCKS], 1u);
    if (b >= sg_ui[SG_UI_BLOCKCAP]) { atomicAdd(sg_ui[SG_UI_DROPPED], 1u); return; }
    uint at = sg_ui[SG_UI_OFF_BLOCK] + b * 3u;
    sg_ui[at] = (rank & 0x7FFFFFFFu) | (world ? 0x80000000u : 0u);
    sg_ui[at + 1u] = first;
    sg_ui[at + 2u] = count;
}
/* n consecutive records (in drawing order), or 0xFFFFFFFF when the list is full */
uint sgUiAlloc_(uint n)
{
    bool world = _sgUi.panel != 0u;
    if (_sgUi.rNext + n > _sgUi.rEnd) {
        uint cap = sg_ui[world ? SG_UI_WCAP : SG_UI_SCAP], base = sg_ui[world ? SG_UI_OFF_WPRIM : SG_UI_OFF_SPRIM];
        for (uint i = _sgUi.rNext; i < min(_sgUi.rEnd, cap); i++) sg_ui[base + i * 16u + 10u] = 0u;
        uint want = max(n, 32u);
        uint first = atomicAdd(sg_ui[world ? SG_UI_WDRAW : SG_UI_SDRAW], 6u * want) / 6u;
        sgUiBlockOf_(world, _sgUiRank, first, want);
        _sgUi.rNext = first;
        _sgUi.rEnd = first + want;
    }
    uint i = _sgUi.rNext;
    _sgUi.rNext += n;
    if (i + n > sg_ui[world ? SG_UI_WCAP : SG_UI_SCAP]) { atomicAdd(sg_ui[SG_UI_DROPPED], 1u); return 0xFFFFFFFFu; }
    return i;
}
uint sgUiAllocRun_()
{
    if (_sgUi.kNext >= _sgUi.kEnd) {
        uint first = atomicAdd(sg_ui[SG_UI_RUNS], 8u);
        _sgUi.kNext = first;
        _sgUi.kEnd = first + 8u;
    }
    uint k = _sgUi.kNext++;
    if (k >= sg_ui[SG_UI_RUNCAP]) { atomicAdd(sg_ui[SG_UI_DROPPED], 1u); return 0xFFFFFFFFu; }
    return k;
}

/* stores the context for the next frame */
void sgUiFill(vec4 r, vec4 color, float radius);
void sgUiEnd()
{
    bool modal = _sgUi.modalStart != 0xFFFFFFFFu;
    /* the pointer, drawn here when the host keeps the mouse captured under a menu: an arrow with its tip on the spot */
    if (_sgUi.on && _sgUi.ctx != 0u && _sgUi.panel == 0u && modal && _sgUi.mouseOk && (sg_ui[SG_UI_MFLAGS] & 4u) != 0u) {
        _sgUi.clip = vec4(-1e9, -1e9, 1e9, 1e9); _sgUi.opacity = 1.0;
        vec2 m = _sgUi.mouse;
        for (int pass = 0; pass < 2; pass++) {
            float grow = pass == 0 ? 1.6 : 0.0;
            vec4 col = pass == 0 ? vec4(0.03, 0.04, 0.05, 0.95) : vec4(1.0);
            for (int i = 0; i < 12; i++) {
                float y = float(i) * 2.0;
                float w = i < 9 ? 2.0 + y * 0.72 : max(2.0, (18.0 - y) * 1.9);
                sgUiFill(vec4(m.x - grow, m.y + y - grow, w + grow * 2.0, 2.0 + grow * 2.0), col, 0.0);
            }
        }
    }
    sgUiFlush_();
    uint c = _sgUi.ctx;
    if (!_sgUi.on || c == 0u) { _sgUi.on = false; return; }
    sg_ui[c + 2u] = _sgUi.mouseOk ? _sgUi.hotNext : 0u;
    if (_sgUi.panel == 0u && _sgUi.mouseOk && _sgUi.hotNext != 0u) sg_ui[SG_UI_SCREEN_HOT] = sg_ui[SG_UI_FRAME];
    sg_ui[c + 3u] = _sgUi.down ? _sgUi.activeId : 0u;
    sg_ui[c + 4u] = _sgUi.focus;
    sg_ui[c + 5u] = _sgUi.focusSeq;
    if (_sgUi.panel == 0u && _sgUi.focusSeq > 0u) {
        uint owner = sg_ui[SG_UI_KBD_OWNER];
        bool stale = sg_ui[SG_UI_FRAME] - sg_ui[SG_UI_KBD_FRAME] > 2u;
        /* (the screens run at the same time, so they only ask: the last modal one gets it, else the first that wants it
           while nobody has it. ui_order.comp) */
        if (modal || owner == 0u || stale)
            atomicMax(sg_ui[SG_UI_KBD_CLAIM], (modal ? 0x80000000u | (min(_sgUiRank, 0xFFFFu) << 8u) : 0x40000000u | ((0xFFFFu - min(_sgUiRank, 0xFFFFu)) << 8u)) | ((c - sg_ui[SG_UI_OFF_CTX]) / SG_UI_CTX_WORDS));
        if (owner == _sgUi.key) sg_ui[SG_UI_KBD_FRAME] = sg_ui[SG_UI_FRAME];
    }
    sg_ui[c + 6u] = (_sgUi.nav ? 1u : 0u) | (_sgUi.textFocus != 0u ? 2u : 0u) | (modal ? 4u : 0u);
    sg_ui[c + 7u] = _sgUi.down ? 1u : 0u;
    sg_ui[c + 8u] = floatBitsToUint(_sgUi.mouse.x);
    sg_ui[c + 9u] = floatBitsToUint(_sgUi.mouse.y);
    sg_ui[c + 10u] = _sgUi.textFocus;
    sg_ui[c + 11u] = modal ? _sgUi.modalStart : 0u;
    _sgUi.on = false;
}

/* ================================================================ drawing records */

/* one record; r and clip in UI units (x0, y0, x1, y1); c2 = the second colour word (packed) */
void sgUiRecordRaw_(vec4 r, uint kind, vec4 col, uint c2, float f0, float f1, uint u0, uint u1)
{
    if (!_sgUi.on) return;
    bool world = _sgUi.panel != 0u;
    uint i = sgUiAlloc_(1u);
    if (i == 0xFFFFFFFFu) return;
    uint at = sg_ui[world ? SG_UI_OFF_WPRIM : SG_UI_OFF_SPRIM] + i * 16u;
    float s = _sgUi.scale;
    vec4 rr = r * s, cc = _sgUi.clip * s;
    col.a *= _sgUi.opacity;
    sg_ui[at + 0u] = floatBitsToUint(rr.x); sg_ui[at + 1u] = floatBitsToUint(rr.y);
    sg_ui[at + 2u] = floatBitsToUint(rr.z); sg_ui[at + 3u] = floatBitsToUint(rr.w);
    sg_ui[at + 4u] = floatBitsToUint(cc.x); sg_ui[at + 5u] = floatBitsToUint(cc.y);
    sg_ui[at + 6u] = floatBitsToUint(cc.z); sg_ui[at + 7u] = floatBitsToUint(cc.w);
    sg_ui[at + 8u] = sgUiPack_(col); sg_ui[at + 9u] = c2;
    sg_ui[at + 10u] = kind;
    sg_ui[at + 11u] = floatBitsToUint(f0 * s); sg_ui[at + 12u] = floatBitsToUint(f1 * s);
    sg_ui[at + 13u] = u0; sg_ui[at + 14u] = u1;
    sg_ui[at + 15u] = _sgUi.panel;
}
void sgUiRecord_(vec4 r, uint kind, vec4 col, vec4 col2, float f0, float f1, uint u0, uint u1)
{
    col2.a *= _sgUi.opacity;
    sgUiRecordRaw_(r, kind, col, sgUiPack_(col2), f0, f1, u0, u1);
}

vec4 sgUiEdges_(vec4 r) { return vec4(r.xy, r.xy + r.zw); }

/* a styled box: shadow, background (or gradient), border; no interaction */
void sgUiBox(vec4 r, SgUiStyle s)
{
    float o = _sgUi.opacity;
    _sgUi.opacity *= s.opacity;
    if (s.shadow.a > 0.0 && s.shadowBlur >= 0.0) {
        vec4 e = sgUiEdges_(r) + vec4(s.shadowOffset, s.shadowOffset) + vec4(-s.shadowBlur, -s.shadowBlur, s.shadowBlur, s.shadowBlur);
        sgUiRecord_(e, SG_UI_SHADOW, s.shadow, vec4(0.0), s.radius + s.shadowBlur, max(s.shadowBlur, 0.5), 0u, 0u);
    }
    if (s.bg.a > 0.0 || (s.bg2.a > 0.0) || (s.border.a > 0.0 && s.borderWidth > 0.0))
        sgUiRecord_(sgUiEdges_(r), SG_UI_BOX | (s.bg2.a > 0.0 ? SG_UI_GRADIENT : 0u), s.bg, s.bg2.a > 0.0 ? s.bg2 : s.border,
                    s.radius, s.borderWidth, s.bg2.a > 0.0 ? sgUiPack_(s.border) : 0u, 0u);
    _sgUi.opacity = o;
}
void sgUiFill(vec4 r, vec4 color, float radius)
{
    sgUiRecord_(sgUiEdges_(r), SG_UI_BOX, color, vec4(0.0), radius, 0.0, 0u, 0u);
}
/* an outline only */
void sgUiOutline(vec4 r, vec4 color, float width, float radius)
{
    sgUiRecord_(sgUiEdges_(r), SG_UI_BOX, vec4(0.0), color, radius, width, 0u, 0u);
}
/* ---------------------------------------------------------------- text */

/* advance of a single line of text, UI units */
float sgUiTextWidth(SgText t, int font, float size)
{
    if (!sgUiOn_()) return float(t.len) * size * 0.55;
    uint fonts = sg_ui[SG_UI_FONTS];
    uint f = uint(clamp(font, 0, int(max(fonts, 1u)) - 1));
    uint base = sg_ui[SG_UI_OFF_GLYPH] + f * 256u * 8u;
    float w = 0.0;
    _sgTextRead = t;
    for (uint i = 0u; i < t.len; i++) w += uintBitsToFloat(sg_ui[base + ((_sgTextRead.c[(i >> 4u) & 7u][(i >> 2u) & 3u] >> ((i & 3u) * 8u)) & 0xFFu) * 8u + 6u]);
    return w * size;
}
vec2 sgUiMeasure(SgText t, SgUiStyle s)
{
    return vec2(sgUiTextWidth(t, s.font, s.fontSize) + s.tracking * float(max(int(t.len) - 1, 0)), s.fontSize * s.lineHeight) + s.padding.xy + s.padding.zw;
}

/* a text run in a rect (x, y, w, h): aligned, wrapped with SG_UI_WRAP; glyph records are reserved here, in order,
   and filled by the module's text kernel */
void sgUiTextRun_(vec4 r, SgText t, SgUiStyle s, bool shadow);
void sgUiText(vec4 r, SgText t, SgUiStyle s)
{
    if (!_sgUi.on || t.len == 0u) return;
    /* the shadow, then the text: a loop, so the run is in every caller once and not twice (a HUD's compile time is mostly this). The bound is read from the buffer
       (always 2): a compiler that knew it would write the run out twice again */
    int end = 2 + int(sg_ui[SG_UI_FONTS] >> 31u);
    for (int k = s.textShadow.a > 0.0 ? 0 : 1; k < end; k++)
        sgUiTextRun_(k == 0 ? vec4(r.xy + s.textShadowOffset, r.zw) : r, t, s, k == 0);
}
/* responsive text: the style's font size, or smaller so the text fits on one line in r's width (a title on a phone in
   portrait); sgUiTextFit draws it. minSize keeps it readable (then it is clipped as plain text would be). */
float sgUiFitFontSize(vec4 r, SgText t, SgUiStyle s, float minSize)
{
    vec2 m = sgUiMeasure(t, s);
    float room = r.z - s.padding.x - s.padding.z, used = m.x - s.padding.x - s.padding.z;
    if (used <= room || used <= 0.0) return s.fontSize;
    return max(s.fontSize * room / used, minSize);
}
void sgUiTextFit(vec4 r, SgText t, SgUiStyle s, float minSize)
{
    s.fontSize = sgUiFitFontSize(r, t, s, minSize);
    sgUiText(r, t, s);
}
void sgUiTextRun_(vec4 r, SgText t, SgUiStyle s, bool shadow)
{
    vec4 col = shadow ? s.textShadow : s.text;
    col.a *= _sgUi.opacity * s.opacity;
    if (col.a <= 0.0) return;
    bool world = _sgUi.panel != 0u;
    uint n = t.len;
    uint first = sgUiAlloc_(n);
    uint base = sg_ui[world ? SG_UI_OFF_WPRIM : SG_UI_OFF_SPRIM];
    if (first == 0xFFFFFFFFu) return;
    uint k = sgUiAllocRun_();
    if (k == 0xFFFFFFFFu) {
        for (uint i = 0u; i < n; i++) sg_ui[base + (first + i) * 16u + 10u] = 0u;
        return;
    }
    float sc = _sgUi.scale;
    vec4 inner = sgRectShrink(r, s.padding.x, s.padding.y, s.padding.z, s.padding.w) * sc;
    vec4 cl = _sgUi.clip * sc;
    uint at = sg_ui[SG_UI_OFF_RUN] + k * 64u;
    sg_ui[at + 0u] = base + first * 16u;
    sg_ui[at + 1u] = n;
    sg_ui[at + 2u] = uint(clamp(s.font, 0, int(max(sg_ui[SG_UI_FONTS], 1u)) - 1));
    sg_ui[at + 3u] = uint(s.align);
    sg_ui[at + 4u] = floatBitsToUint(inner.x); sg_ui[at + 5u] = floatBitsToUint(inner.y);
    sg_ui[at + 6u] = floatBitsToUint(inner.z); sg_ui[at + 7u] = floatBitsToUint(inner.w);
    sg_ui[at + 8u] = floatBitsToUint(cl.x); sg_ui[at + 9u] = floatBitsToUint(cl.y);
    sg_ui[at + 10u] = floatBitsToUint(cl.z); sg_ui[at + 11u] = floatBitsToUint(cl.w);
    sg_ui[at + 12u] = sgUiPack_(col);
    sg_ui[at + 13u] = floatBitsToUint(s.fontSize * sc);
    sg_ui[at + 14u] = floatBitsToUint(s.weight);
    sg_ui[at + 15u] = floatBitsToUint(s.lineHeight);
    sg_ui[at + 16u] = _sgUi.panel;
    sg_ui[at + 17u] = n;
    _sgTextRead = t;
    for (uint w = 0u; w < 32u; w++) sg_ui[at + 18u + w] = _sgTextRead.c[w >> 2u][w & 3u];
    /* outline width and shadow blur in the distance field's units: the field falls 0.5 over the font's spread (the
       font record's word 4, in ems) */
    uint fr = sg_ui[SG_UI_OFF_GLYPH] + sg_ui[at + 2u] * 256u * 8u;
    float perEm = 0.5 / max(sgUiF_(fr + 4u), 1e-3);
    float em = max(s.fontSize, 1e-3);
    vec4 oc = s.outline;
    oc.a *= _sgUi.opacity * s.opacity;
    sg_ui[at + 50u] = shadow ? 0u : sgUiPack_(oc);
    sg_ui[at + 51u] = floatBitsToUint(shadow || s.outlineWidth <= 0.0 ? 0.0 : min(s.outlineWidth / em * perEm, 0.45));
    sg_ui[at + 52u] = floatBitsToUint(shadow ? min((s.textShadowBlur + s.outlineWidth) / em * perEm, 0.45) : 0.0);
    sg_ui[at + 53u] = floatBitsToUint(s.tracking * sc);
}

/* ================================================================ layout */

void sgUiBeginLayout_(vec4 r, int kind, float gap)
{
    int d = min(_sgUi.depth, 7);
    _sgUi.lr[d] = r; _sgUi.lc[d] = 0.0; _sgUi.lk[d] = kind; _sgUi.lg[d] = gap;
    _sgUi.depth = d + 1;
}
void sgUiBeginColumn(vec4 r, float gap) { sgUiBeginLayout_(r, 0, gap); }
void sgUiBeginRow(vec4 r, float gap) { sgUiBeginLayout_(r, 1, gap); }
void sgUiEndLayout() { _sgUi.depth = max(_sgUi.depth - 1, 0); }
/* the space left in the current layout (the whole space without one) */
vec4 sgUiRemaining()
{
    if (_sgUi.depth == 0) return _sgUi.safe;
    int d = _sgUi.depth - 1;
    vec4 r = _sgUi.lr[d];
    return _sgUi.lk[d] == 0 ? sgRectSkipTop(r, _sgUi.lc[d]) : sgRectSkipLeft(r, _sgUi.lc[d]);
}
/* the next rect of the current layout: `size` tall in a column, wide in a row (<= 0: the rest) */
vec4 sgUiNext(float size)
{
    if (_sgUi.depth == 0) return _sgUi.safe;
    int d = _sgUi.depth - 1;
    vec4 rest = sgUiRemaining();
    vec4 r;
    if (_sgUi.lk[d] == 0) { r = sgRectTakeTop(rest, size > 0.0 ? size : rest.w); _sgUi.lc[d] += r.w + _sgUi.lg[d]; }
    else { r = sgRectTakeLeft(rest, size > 0.0 ? size : rest.z); _sgUi.lc[d] += r.z + _sgUi.lg[d]; }
    return r;
}
void sgUiSpace(float size) { if (_sgUi.depth > 0) _sgUi.lc[_sgUi.depth - 1] += size; }
/* the next rect sized for a text with a style: a line tall in a column, text wide in a row */
vec4 sgUiNextFor(SgText t, SgUiStyle s)
{
    vec2 m = sgUiMeasure(t, s);
    bool row = _sgUi.depth > 0 && _sgUi.lk[_sgUi.depth - 1] == 1;
    return sgUiNext(row ? m.x : m.y);
}

/* ================================================================ interaction */

uint sgUiId_()
{
    _sgUi.seq++;
    if (_sgUi.nextId != 0u) { uint i = _sgUi.nextId; _sgUi.nextId = 0u; return i; }
    return _sgUi.seed ^ (_sgUi.seq * 0x85EBCA6Bu);
}
void sgUiSetId(int id) { _sgUi.nextId = uint(id) * 0xC2B2AE35u + 1u; }

bool sgUiInClip_(vec2 p) { return p.x >= _sgUi.clip.x && p.y >= _sgUi.clip.y && p.x < _sgUi.clip.z && p.y < _sgUi.clip.w; }

/* bit 0 hovered, 1 held, 2 clicked, 3 focused (keyboard) */
uint sgUiInteract_(uint id, vec4 r, bool focusable)
{
    if (!_sgUi.on) return 0u;
    bool blocked = false;
    uint fi = 0xFFFFFFFFu;
    if (focusable) {
        fi = _sgUi.focusSeq++;
        blocked = _sgUi.modalLast && fi < _sgUi.modalBase;
    }
    bool inside = _sgUi.mouseOk && sgUiInClip_(_sgUi.mouse) && sgRectContains(r, _sgUi.mouse);
    if (inside) _sgUi.hotNext = id;
    bool hovered = !blocked && inside && _sgUi.hot == id;
    if (hovered && _sgUi.pressed) _sgUi.activeId = id;
    bool held = _sgUi.activeId == id && _sgUi.down;
    bool clicked = _sgUi.activeId == id && _sgUi.released && inside && !blocked;
    bool focused = focusable && !blocked && _sgUi.nav && fi == _sgUi.focus;
    if (focused && _sgUi.accept) clicked = true;
    if (clicked && !_sgUi.nav && focusable) { _sgUi.focus = fi; if (_sgUi.panel == 0u) { sg_ui[SG_UI_KBD_OWNER] = _sgUi.key; sg_ui[SG_UI_KBD_FRAME] = sg_ui[SG_UI_FRAME]; } }
    return (hovered ? 1u : 0u) | (held ? 2u : 0u) | (clicked ? 4u : 0u) | (focused ? 8u : 0u);
}

/* A smoothed value per widget id (hover glows, knobs, panels sliding in): approaches target at rate per second. */
float sgUiAnim(uint id, float target, float rate)
{
    uint c = _sgUi.ctx;
    if (!_sgUi.on || c == 0u) return target;
    /* 16 slots, two probes at the id's hash (a miss takes the staler of the two) */
    uint frame = sg_ui[SG_UI_FRAME];
    uint base = c + 16u, h = (id * 2654435761u) >> 28u, h2 = (h + 1u) & 15u;
    uint id1 = sg_ui[base + h * 3u], id2 = sg_ui[base + h2 * 3u];
    uint slot = id1 == id ? h : id2 == id ? h2 : 0xFFFFFFFFu;
    uint oldest = (frame - sg_ui[base + h * 3u + 2u]) >= (frame - sg_ui[base + h2 * 3u + 2u]) ? h : h2;
    float v = target;
    if (slot != 0xFFFFFFFFu && id != 0u) {
        v = uintBitsToFloat(sg_ui[base + slot * 3u + 1u]);
        v = mix(v, target, 1.0 - exp(-rate * max(iTimeDelta, 0.0)));
        if (abs(v - target) < 1e-4) v = target;
    } else slot = oldest;
    uint at = base + slot * 3u;
    sg_ui[at] = id; sg_ui[at + 1u] = floatBitsToUint(v); sg_ui[at + 2u] = frame;
    return v;
}
float sgUiAnimate(int key, float target, float rate) { return sgUiAnim(_sgUi.seed ^ (uint(key) * 0x27D4EB2Fu + 7u), target, rate); }

vec4 sgUiLighten_(vec4 c, float k) { return vec4(mix(c.rgb, vec3(1.0), k), c.a); }
vec4 sgUiDarken_(vec4 c, float k) { return vec4(c.rgb * (1.0 - k), c.a); }

void sgUiFocusRing_(vec4 r, float radius, float glow)
{
    if (glow <= 0.01) return;
    vec4 a = _sgUi.accent;
    sgUiRecord_(sgUiEdges_(sgRectGrow(r, 3.0)), SG_UI_BOX, vec4(0.0), vec4(a.rgb, a.a * glow), radius + 3.0, 2.0, 0u, 0u);
}

/* ================================================================ widgets */

/* a box that blocks the mouse for what is drawn under it */
void sgUiPanel(vec4 r, SgUiStyle s)
{
    sgUiBox(r, s);
    uint id = sgUiId_();
    if (_sgUi.on && _sgUi.mouseOk && sgUiInClip_(_sgUi.mouse) && sgRectContains(r, _sgUi.mouse)) {
        _sgUi.hotNext = id;
        if (_sgUi.pressed && _sgUi.hot == id) _sgUi.activeId = id;
    }
}
/* a panel whose padded inside becomes a column layout */
void sgUiBeginPanel(vec4 r, SgUiStyle s, float gap)
{
    sgUiPanel(r, s);
    sgUiBeginColumn(sgRectShrink(r, s.padding.x, s.padding.y, s.padding.z, s.padding.w), gap);
}
void sgUiEndPanel() { sgUiEndLayout(); }
/* everything after this (to the end of the frame's UI) is modal: keyboard focus stays inside it, the mouse doesn't
   reach what was drawn before; draw a full-screen dim panel first to block clicks */
void sgUiBeginModal() { if (_sgUi.modalStart == 0xFFFFFFFFu) _sgUi.modalStart = _sgUi.focusSeq; }

/* clipping (scroll areas, lists): records outside the rect are cut; nested clips intersect */
vec4 sgUiPushClip(vec4 r)
{
    vec4 old = _sgUi.clip;
    vec4 e = sgUiEdges_(r);
    _sgUi.clip = vec4(max(old.xy, e.xy), min(old.zw, e.zw));
    return old;
}
void sgUiSetClip(vec4 edges) { _sgUi.clip = edges; }
void sgUiSetOpacity(float o) { _sgUi.opacity = clamp(o, 0.0, 1.0); }

bool sgUiButtonEx(vec4 r, SgText label, SgUiStyle s, bool selected)
{
    uint id = sgUiId_();
    uint st = sgUiInteract_(id, r, true);
    float hover = sgUiAnim(id, (st & 1u) != 0u ? 1.0 : 0.0, 14.0);
    float press = sgUiAnim(id ^ 0x1234567u, (st & 2u) != 0u ? 1.0 : 0.0, 30.0);
    float focus = sgUiAnim(id ^ 0x7654321u, (st & 8u) != 0u ? 1.0 : 0.0, 16.0);
    SgUiStyle b = s;
    if (selected) { b.bg = vec4(_sgUi.accent.rgb, max(b.bg.a, 0.9)); b.border = vec4(sgUiLighten_(_sgUi.accent, 0.3).rgb, 0.8); }
    b.bg = sgUiDarken_(sgUiLighten_(b.bg, 0.14 * max(hover, focus)), 0.18 * press);
    b.border.a = max(b.border.a, 0.35 * hover);
    sgUiBox(r, b);
    sgUiFocusRing_(r, s.radius, focus);
    sgUiText(r, label, b);
    return (st & 4u) != 0u;
}
bool sgUiButton(vec4 r, SgText label, SgUiStyle s) { return sgUiButtonEx(r, label, s, false); }
bool sgUiButton(vec4 r, SgText label) { return sgUiButtonEx(r, label, sgUiStyleButton(), false); }
bool sgUiButtonAuto(SgText label) { SgUiStyle s = sgUiStyleButton(); return sgUiButtonEx(sgUiNextFor(label, s), label, s, false); }

/* a list row / tab: highlighted when selected, hover and focus like a button; returns clicked */
bool sgUiSelectable(vec4 r, SgText label, bool selected)
{
    SgUiStyle s = sgUiStyleButton();
    s.bg = vec4(1.0, 1.0, 1.0, 0.0);
    s.border = vec4(0.0);
    s.borderWidth = 0.0;
    s.radius = 8.0;
    s.padding = vec4(16.0, 6.0, 16.0, 6.0);
    s.weight = selected ? 0.6 : 0.3;
    s.align = SG_UI_LEFT | SG_UI_MIDDLE;
    uint id = sgUiId_();
    uint st = sgUiInteract_(id, r, true);
    float hover = sgUiAnim(id, (st & 1u) != 0u ? 1.0 : 0.0, 14.0);
    float focus = sgUiAnim(id ^ 0x7654321u, (st & 8u) != 0u ? 1.0 : 0.0, 16.0);
    float sel = sgUiAnim(id ^ 0x5a5a5a5u, selected ? 1.0 : 0.0, 12.0);
    s.bg = mix(vec4(1.0, 1.0, 1.0, 0.07 * max(hover, focus)), vec4(_sgUi.accent.rgb, 0.85), sel);
    sgUiBox(r, s);
    sgUiFocusRing_(r, s.radius, focus);
    sgUiText(r, label, s);
    return (st & 4u) != 0u;
}

/* a switch; returns the new value */
bool sgUiToggleEx(vec4 r, SgText label, bool value)
{
    uint id = sgUiId_();
    uint st = sgUiInteract_(id, r, true);
    if ((st & 4u) != 0u) value = !value;
    if ((st & 8u) != 0u && _sgUi.navX != 0) value = _sgUi.navX > 0;
    float on = sgUiAnim(id, value ? 1.0 : 0.0, 16.0);
    float hover = sgUiAnim(id ^ 0x1234567u, (st & 1u) != 0u ? 1.0 : 0.0, 14.0);
    float focus = sgUiAnim(id ^ 0x7654321u, (st & 8u) != 0u ? 1.0 : 0.0, 16.0);
    float h = min(r.w * 0.62, 34.0), w = h * 1.8;
    vec4 track = vec4(r.x + r.z - w, r.y + (r.w - h) * 0.5, w, h);
    if (label.len > 0u) {
        SgUiStyle ts = sgUiStyleText();
        ts.text = vec4(vec3(0.92), 1.0);
        sgUiText(sgRectSkipRight(r, w + 12.0), label, ts);
    } else track.x = r.x;
    vec4 off = vec4(0.30, 0.33, 0.40, 1.0);
    sgUiFill(track, sgUiLighten_(mix(off, _sgUi.accent, on), 0.12 * hover), h * 0.5);
    float k = h - 6.0;
    sgUiFill(vec4(track.x + 3.0 + (w - k - 6.0) * on, track.y + 3.0, k, k), vec4(1.0), k * 0.5);
    sgUiFocusRing_(track, h * 0.5, focus);
    return value;
}
bool sgUiToggle(vec4 r, bool value) { return sgUiToggleEx(r, sgTextEmpty(), value); }

/* a horizontal slider; returns the new value (step 0 = continuous; arrows move by step or 5%) */
float sgUiSliderEx(vec4 r, float value, float lo, float hi, float step)
{
    uint id = sgUiId_();
    uint st = sgUiInteract_(id, r, true);
    float span = hi - lo;
    float h = 8.0, knob = min(r.w, 26.0);
    vec4 track = vec4(r.x + knob * 0.5, r.y + (r.w - h) * 0.5, max(r.z - knob, 1.0), h);
    if ((st & 2u) != 0u && span != 0.0) value = lo + clamp((_sgUi.mouse.x - track.x) / track.z, 0.0, 1.0) * span;
    if ((st & 8u) != 0u && _sgUi.navX != 0) value += float(_sgUi.navX) * (step > 0.0 ? step : span * 0.05);
    if (step > 0.0) value = lo + floor((value - lo) / step + 0.5) * step;
    value = span >= 0.0 ? clamp(value, lo, hi) : clamp(value, hi, lo);
    float t = span != 0.0 ? clamp((value - lo) / span, 0.0, 1.0) : 0.0;
    float shown = sgUiAnim(id ^ 0x2468aceu, t, (st & 2u) != 0u ? 60.0 : 18.0);
    float hover = sgUiAnim(id, (st & 3u) != 0u ? 1.0 : 0.0, 14.0);
    float focus = sgUiAnim(id ^ 0x7654321u, (st & 8u) != 0u ? 1.0 : 0.0, 16.0);
    sgUiFill(track, vec4(1.0, 1.0, 1.0, 0.14), h * 0.5);
    sgUiFill(vec4(track.xy, track.z * shown, h), _sgUi.accent, h * 0.5);
    float kx = track.x + track.z * shown - knob * 0.5;
    sgUiFill(vec4(kx, r.y + (r.w - knob) * 0.5 + 2.0, knob, knob), vec4(0.0, 0.0, 0.0, 0.35), knob * 0.5);
    sgUiFill(vec4(kx, r.y + (r.w - knob) * 0.5, knob, knob), sgUiLighten_(vec4(0.92, 0.94, 0.98, 1.0), hover * 0.5), knob * 0.5);
    sgUiFocusRing_(vec4(kx, r.y + (r.w - knob) * 0.5, knob, knob), knob * 0.5, focus);
    return value;
}
float sgUiSlider(vec4 r, float value, float lo, float hi) { return sgUiSliderEx(r, value, lo, hi, 0.0); }
/* label on the left, slider, the value on the right */
float sgUiSliderLabeled(vec4 r, SgText label, float value, float lo, float hi, float step, int decimals)
{
    SgUiStyle ts = sgUiStyleText();
    ts.text = vec4(vec3(0.92), 1.0);
    float lw = r.z * 0.38, vw = 90.0;
    sgUiTextFit(sgRectTakeLeft(r, lw - 8.0), label, ts, 14.0);   /* a narrow panel (a phone in portrait): the label shrinks to fit */
    value = sgUiSliderEx(vec4(r.x + lw, r.y, r.z - lw - vw, r.w), value, lo, hi, step);
    ts.align = SG_UI_RIGHT | SG_UI_MIDDLE;
    ts.text = vec4(vec3(0.75), 1.0);
    sgUiText(sgRectTakeRight(r, vw), sgTextFixed(value, decimals), ts);
    return value;
}

/* a progress / health bar */
void sgUiProgress(vec4 r, float fraction, vec4 fill, vec4 back, float radius)
{
    sgUiFill(r, back, radius);
    float f = clamp(fraction, 0.0, 1.0);
    if (f > 0.0) sgUiFill(vec4(r.xy, max(r.z * f, radius * 2.0 * f), r.w), fill, radius);
}

void sgUiProgressBar(vec4 r, float fraction, vec4 fill) { sgUiProgress(r, fraction, fill, vec4(1.0, 1.0, 1.0, 0.12), min(r.w * 0.5, 8.0)); }

/* a texture (a Texture property's slot, "view:k" feeds too) in a rect, tinted, rounded; uv rect (u0, v0, u1, v1):
   (0, 1, 1, 0) flips a bottom-up image */
void sgUiImage(vec4 r, uint slot, vec4 tint, float radius, vec4 uv)
{
    sgUiRecordRaw_(sgUiEdges_(r), SG_UI_IMAGE, tint, packHalf2x16(uv.zw), radius, 0.0, slot, packHalf2x16(uv.xy));
}
/* a camera feed (a "view:k" Texture: linear HDR, bottom-up), upright and tonemapped like the screen */
void sgUiFeed(vec4 r, uint slot, vec4 tint, float radius)
{
    sgUiRecordRaw_(sgUiEdges_(r), SG_UI_IMAGE | SG_UI_FEED, tint, packHalf2x16(vec2(1.0, 0.0)), radius, 0.0, slot, packHalf2x16(vec2(0.0, 1.0)));
}
void sgUiImage(vec4 r, uint slot) { sgUiImage(r, slot, vec4(1.0), 0.0, vec4(0.0, 0.0, 1.0, 1.0)); }

/* a single-line text field; the text lives in the context (4 fields of 32 characters per context), returned every
   frame; click or Enter to type, Enter / Escape / Tab / a click elsewhere to stop */
SgText sgUiTextEntry(vec4 r, SgText placeholder, SgUiStyle s)
{
    uint id = sgUiId_();
    uint st = sgUiInteract_(id, r, true);
    uint c = _sgUi.ctx;
    SgText t = sgTextEmpty();
    if (!_sgUi.on || c == 0u) { sgUiBox(r, s); return t; }
    uint frame = sg_ui[SG_UI_FRAME];
    uint slot = 0xFFFFFFFFu, oldest = 0u, age = 0u;
    for (uint i = 0u; i < 4u; i++) {
        uint at = c + 64u + i * 12u;
        if (sg_ui[at] == id) { slot = i; break; }
        uint a = sg_ui[at] == 0u ? 0xFFFFFFFFu : frame - sg_ui[at + 10u];
        if (a >= age) { age = a; oldest = i; }
    }
    if (slot == 0xFFFFFFFFu) {
        slot = oldest;
        uint at = c + 64u + slot * 12u;
        sg_ui[at] = id;
        for (uint w = 1u; w < 12u; w++) sg_ui[at + w] = 0u;
    }
    uint at = c + 64u + slot * 12u;
    t.len = min(sg_ui[at + 1u], 32u);
    { uint o = at + 2u; t.c[0] = uvec4(sg_ui[o], sg_ui[o + 1u], sg_ui[o + 2u], sg_ui[o + 3u]); t.c[1] = uvec4(sg_ui[o + 4u], sg_ui[o + 5u], sg_ui[o + 6u], sg_ui[o + 7u]); }
    bool editing = _sgUi.textFocus == id;
    if ((st & 4u) != 0u) { editing = true; _sgUi.textFocus = id; }
    else if (editing && _sgUi.pressed && (st & 1u) == 0u) { editing = false; _sgUi.textFocus = 0u; }
    if (editing && _sgUi.kbd) {
        if (sgKeyPressed(13) > 0.5 || sgKeyPressed(27) > 0.5 || sgKeyPressed(9) > 0.5) { editing = false; _sgUi.textFocus = 0u; }
        else {
            bool shift = sgKeyDown(16);
            if (sgKeyPressed(8) > 0.5 && t.len > 0u) t = sgTextSub(t, 0, int(t.len) - 1);
            for (uint k = 32u; k < 223u; k++) {
                if (sgKeyPressed(int(k)) < 0.5 || t.len >= 32u) continue;
                uint ch = 0u;
                if (k == 32u) ch = 32u;
                else if (k >= 65u && k <= 90u) ch = shift ? k : k + 32u;
                else if (k >= 48u && k <= 57u) ch = shift ? uint[10](41u, 33u, 64u, 35u, 36u, 37u, 94u, 38u, 42u, 40u)[k - 48u] : k;
                else if (k == 189u) ch = shift ? 95u : 45u;
                else if (k == 190u) ch = shift ? 62u : 46u;
                else if (k == 188u) ch = shift ? 60u : 44u;
                else if (k == 191u) ch = shift ? 63u : 47u;
                else if (k == 186u) ch = shift ? 58u : 59u;
                else if (k == 187u) ch = shift ? 43u : 61u;
                else if (k == 222u) ch = shift ? 34u : 39u;
                if (ch != 0u) sgTextPut(t, ch);
            }
        }
    }
    sg_ui[at + 1u] = t.len;
    _sgTextRead = t;
    for (uint w = 0u; w < 8u; w++) sg_ui[at + 2u + w] = SG_TEXT_WORD(w);
    sg_ui[at + 10u] = frame;
    float focus = sgUiAnim(id ^ 0x7654321u, editing || (st & 8u) != 0u ? 1.0 : 0.0, 16.0);
    SgUiStyle b = s;
    b.border = mix(b.border, _sgUi.accent, focus);
    sgUiBox(r, b);
    SgUiStyle ts = b;
    if (t.len == 0u && !editing) { ts.text.a *= 0.45; sgUiText(r, placeholder, ts); }
    else {
        SgText shown = t;
        if (editing && fract(iTime * 1.6) < 0.6) sgTextPut(shown, 124u);
        sgUiText(r, shown, ts);
    }
    return t;
}
SgUiStyle sgUiStyleField()
{
    SgUiStyle s = sgUiStyleButton();
    s.bg = vec4(0.04, 0.05, 0.07, 0.9);
    s.border = vec4(1.0, 1.0, 1.0, 0.16);
    s.weight = 0.0;
    s.padding = vec4(14.0, 6.0, 14.0, 6.0);
    s.align = SG_UI_LEFT | SG_UI_MIDDLE;
    return s;
}

/* ---------------------------------------------------------------- the same in the next rect of the layout */
void   sgUiTextAuto(SgText t, SgUiStyle s) { sgUiText(sgUiNextFor(t, s), t, s); }
bool   sgUiSelectableAuto(SgText label, bool selected) { return sgUiSelectable(sgUiNext(48.0), label, selected); }
bool   sgUiToggleAuto(SgText label, bool value) { return sgUiToggleEx(sgUiNext(48.0), label, value); }
float  sgUiSliderAuto(SgText label, float value, float lo, float hi, float step, int decimals) { return sgUiSliderLabeled(sgUiNext(48.0), label, value, lo, hi, step, decimals); }
SgText sgUiTextEntryAuto(SgText placeholder) { return sgUiTextEntry(sgUiNext(52.0), placeholder, sgUiStyleField()); }

/* ---------------------------------------------------------------- subtitles and title cards */
/* a subtitle at the bottom centre of the screen (wrapped at 1400 units); opacity 0..1 for fades */
void sgUiSubtitle(SgText t, float opacity, SgUiStyle s)
{
    float o = _sgUi.opacity;
    _sgUi.opacity *= clamp(opacity, 0.0, 1.0);
    float w = min(_sgUi.size.x - 120.0, 1400.0);
    sgUiText(vec4((_sgUi.size.x - w) * 0.5, 0.0, w, _sgUi.size.y - 110.0), t, s);
    _sgUi.opacity = o;
}
/* a title card: a title and a smaller line under it, centred across the screen at height y; opacity for fades */
void sgUiTitleCard(SgText title, SgText line, float y, float opacity, SgUiStyle s)
{
    float o = _sgUi.opacity;
    _sgUi.opacity *= clamp(opacity, 0.0, 1.0);
    /* a narrow screen (a phone in portrait): the title shrinks to fit the width, the line wraps */
    float big = s.fontSize;
    s.fontSize = sgUiFitFontSize(vec4(40.0, 0.0, _sgUi.size.x - 80.0, 1.0), title, s, 28.0);
    float h = s.fontSize * 1.3;
    sgUiText(vec4(0.0, y - h * 0.5, _sgUi.size.x, h), title, s);
    SgUiStyle l = s;
    l.fontSize = big * 0.36; l.weight = 0.2; l.tracking = s.tracking * 0.5; l.text.a *= 0.8;
    l.align |= SG_UI_WRAP;
    sgUiText(vec4(40.0, y + h * 0.5, _sgUi.size.x - 80.0, l.fontSize * 3.4), line, l);
    _sgUi.opacity = o;
}

/* ---------------------------------------------------------------- state for game code */
vec4  sgUiScreen() { return _sgUi.safe; }                     /* the safe area of the screen (all of it on a desktop) */
vec4  sgUiFullScreen() { return vec4(0.0, 0.0, _sgUi.size); }   /* the whole screen, under the notch too (backgrounds) */
vec2  sgUiMouse() { return _sgUi.mouse; }
bool  sgUiMouseOver(vec4 r) { return _sgUi.on && _sgUi.mouseOk && sgRectContains(r, _sgUi.mouse); }
float sgUiWheel() { return sgUiOn_() ? sgUiF_(SG_UI_WHEEL) : 0.0; }                          /* notches this frame */
bool  sgUiPointerLocked() { return sgUiOn_() && (sg_ui[SG_UI_MFLAGS] & 1u) != 0u; }          /* the game holds the pointer */
bool  sgUiBack() { return _sgUi.back; }
bool  sgUiTyping() { return _sgUi.textFocus != 0u; }
bool  sgUiKeyboardNav() { return _sgUi.nav; }
/* the mouse over any UI drawn last frame (game code: don't shoot through a menu) */
bool  sgUiHovered() { return _sgUi.hot != 0u; }
void  sgUiSetAccent(vec4 c) { _sgUi.accent = c; }
vec4  sgUiAccent() { return _sgUi.accent; }

#endif
