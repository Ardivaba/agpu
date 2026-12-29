/*
 * sgpu_net_ui.glsl — the session half of GPU#'s Network API (docs/multiplayer.md): this machine's view of the session
 * from the net region of the UI buffer (layout: sgpu_net.glsl's header comment). Display data only.
 */
#ifndef SGPU_NET_UI_GLSL
#define SGPU_NET_UI_GLSL 1

#include "sgpu_ui.glsl"
#include "sgpu_net.glsl"

#define SG_UI_OFF_NET   35u   /* header word: the net region's offset (0 = none) */
#define SG_UI_NET_WORDS 36u   /* header word: its size */
#define SG_NET_ROW      16u

uint sgNetW(uint i) { uint b = sg_ui[SG_UI_OFF_NET]; return b != 0u && i < sg_ui[SG_UI_NET_WORDS] ? sg_ui[b + i] : 0u; }

// ---- GPU-set words for the next Capture() (read back by the ui module; a few frames late)
void sgNetSetInputWord(int w, uint v) { uint b = sg_ui[SG_UI_OFF_NET]; if (b != 0u && w >= 0 && w < 8) sg_ui[b + 56u + uint(w)] = v; }
uint sgNetPendingWord(int w)          { return w >= 0 && w < 8 ? sgNetW(56u + uint(w)) : 0u; }

// ---- relevancy viewers (state sync, host): where each client looks from, set by game code each tick
void sgNetSetViewer(int slot, vec3 position)
{
    uint b = sg_ui[SG_UI_OFF_NET], v = sgNetW(14u);
    if (b == 0u || v == 0u || slot < 0) return;
    uint at = v + uint(slot) * 4u;
    if (at + 4u > sg_ui[SG_UI_NET_WORDS]) return;
    sg_ui[b + at] = floatBitsToUint(position.x); sg_ui[b + at + 1u] = floatBitsToUint(position.y);
    sg_ui[b + at + 2u] = floatBitsToUint(position.z); sg_ui[b + at + 3u] = 1u;
}
bool sgNetViewerOf(int slot, out vec3 position)
{
    uint v = sgNetW(14u);
    position = vec3(0.0);
    if (v == 0u || slot < 0) return false;
    uint at = v + uint(slot) * 4u;
    if (sgNetW(at + 3u) == 0u) return false;
    position = vec3(uintBitsToFloat(sgNetW(at)), uintBitsToFloat(sgNetW(at + 1u)), uintBitsToFloat(sgNetW(at + 2u)));
    return true;
}

// ---- how the line does: counted since the session began (net_api.c, header words 48 to 55). what: 0 ticks played, 1 how often the game was set
// back, 2 by how many ticks in all, 3 corrections, 4 pictures that showed an older tick than the one before, 5 frames held, 6 the farthest it was
// set back (ticks), 7 jitter (ms). 0 while nobody is connected
int  sgNetMeasured(int what) { return what >= 0 && what < 8 ? int(sgNetW(48u + uint(what))) : 0; }
// ---- a worse line than there is, to try the game with: what this machine sends comes later, and some of it never. slot < 0: to everybody
void sgNetSimulate(int slot, int ms, int jitter, float loss)
{
    sgEmit(1128u, uint(max(slot, -1) + 1), uint(clamp(ms, 0, 2000)) | (uint(clamp(jitter, 0, 2000)) << 16u), uint(clamp(loss, 0.0, 1.0) * 1000.0 + 0.5), vec4(0.0));
}

// ---- the join link's QR code (net_api.c encodes it; header word 15 = its offset: size, -, one bit a module)
int  sgNetQrSize() { uint q = sgNetW(15u); return q == 0u ? 0 : int(sgNetW(q)); }
bool sgNetQrDark(int x, int y)
{
    int n = sgNetQrSize();
    if (x < 0 || y < 0 || x >= n || y >= n) return false;
    uint k = uint(y * n + x);
    return ((sgNetW(sgNetW(15u) + 2u + (k >> 5u)) >> (k & 31u)) & 1u) != 0u;
}
/* draws it with the UI kit (inside Ui.Begin .. Ui.End): a white quiet zone and one box per run of dark modules */
void sgNetDrawQr(vec4 rect)
{
    int n = sgNetQrSize();
    if (n == 0) return;
    SgUiStyle s = sgUiStyleNone();
    s.bg = vec4(1.0);
    sgUiBox(rect, s);
    float side = min(rect.z, rect.w), m = side / float(n + 8);
    vec2 o = rect.xy + vec2(4.0 * m) + 0.5 * (rect.zw - vec2(side));
    s.bg = vec4(0.0, 0.0, 0.0, 1.0);
    for (int y = 0; y < n; y++)
    {
        int x = 0;
        while (x < n)
        {
            if (!sgNetQrDark(x, y)) { x++; continue; }
            int x0 = x;
            while (x < n && sgNetQrDark(x, y)) x++;
            sgUiBox(vec4(o.x + float(x0) * m, o.y + float(y) * m, float(x - x0) * m, m + 0.02), s);
        }
    }
}

// ---- text from the region
SgText sgNetText(uint at, uint len)
{
    SgText t = sgTextEmpty();
    len = min(len, 128u);
    for (uint i = 0u; i < len; i++) sgTextPut(t, (sgNetW(at + (i >> 2u)) >> ((i & 3u) * 8u)) & 0xFFu);
    return t;
}
uint sgNetPlayerRow(int slot) { return slot >= 0 && uint(slot) < sgNetW(5u) ? sgNetW(10u) + uint(slot) * SG_NET_ROW : 0xFFFFFFFFu; }
uint sgNetLanRow(int i)       { return i >= 0 && uint(i) < sgNetW(9u) ? sgNetW(11u) + uint(i) * SG_NET_ROW : 0xFFFFFFFFu; }

SgText sgNetPlayerName(int slot)
{
    uint r = sgNetPlayerRow(slot);
    if (r != 0xFFFFFFFFu && sgNetW(r + 6u) > 0u) return sgNetText(r + 8u, sgNetW(r + 6u));
    SgText t = sgTextLit(7u, uvec4(0x79616c50u, 0x20207265u, 0u, 0u));   /* "Player " + the slot's number */
    t.len = 7u;
    return sgTextCat(t, sgTextInt(slot + 1));
}
int   sgNetPlayerPlatform(int slot) { uint r = sgNetPlayerRow(slot); return r == 0xFFFFFFFFu ? 0 : int(sgNetW(r + 1u)); }
int   sgNetPlayerRtt(int slot)      { uint r = sgNetPlayerRow(slot); return r == 0xFFFFFFFFu ? 0 : int(sgNetW(r + 2u)); }
float sgNetPlayerLoss(int slot)     { uint r = sgNetPlayerRow(slot); return r == 0xFFFFFFFFu ? 0.0 : float(sgNetW(r + 3u)) / 10000.0; }
int   sgNetPlayerQuality(int slot)
{
    if (!sgNetConnected(slot)) return 0;
    int rtt = sgNetPlayerRtt(slot);
    float loss = sgNetPlayerLoss(slot);
    return (rtt < 60 && loss < 0.01) ? 3 : (rtt < 120 && loss < 0.05) ? 2 : (rtt < 250 && loss < 0.15) ? 1 : 0;
}

// ---- session
int  sgNetState()      { return int(sgNetW(0u)); }
int  sgNetFailReason() { return int(sgNetW(1u)); }
bool sgNetLanOnly()    { return (sgNetW(8u) & 1u) != 0u; }
uint sgNetCodeChar_(uint lo, uint hi, int i) { return i < 6 ? (lo >> (uint(i) * 5u)) & 31u : (hi >> (uint(i - 6) * 5u)) & 31u; }
uint sgNetAlphabet_(uint k) { return k < 8u ? 65u + k : k < 13u ? 66u + k : k < 24u ? 67u + k : 26u + k; }   /* ABCDEFGH JKLMN PQRSTUVWXYZ 23456789 */
int  sgNetRoomCodeLength() { return int((sgNetW(7u) >> 28u) & 15u); }
int  sgNetRoomCodeChar(int i) { return i >= 0 && i < sgNetRoomCodeLength() ? int(sgNetCodeChar_(sgNetW(6u), sgNetW(7u), i)) : 0; }
SgText sgNetCodeText_(uint lo, uint hi)
{
    SgText t = sgTextEmpty();
    int n = int((hi >> 28u) & 15u);
    for (int i = 0; i < n; i++) sgTextPut(t, sgNetAlphabet_(sgNetCodeChar_(lo, hi, i)));
    return t;
}
SgText sgNetRoomCodeText() { return sgNetCodeText_(sgNetW(6u), sgNetW(7u)); }
SgText sgNetJoinLinkText() { return sgNetText(16u, sgNetW(12u)); }

// ---- LAN list
int    sgNetLanCount()          { return int(sgNetW(9u)); }
SgText sgNetLanName(int i)      { uint r = sgNetLanRow(i); return r == 0xFFFFFFFFu ? sgTextEmpty() : sgNetText(r + 8u, sgNetW(r + 6u)); }
int    sgNetLanPlayers(int i)   { uint r = sgNetLanRow(i); return r == 0xFFFFFFFFu ? 0 : int(sgNetW(r)); }
int    sgNetLanMaxPlayers(int i){ uint r = sgNetLanRow(i); return r == 0xFFFFFFFFu ? 0 : int(sgNetW(r + 1u)); }
int    sgNetLanPlatform(int i)  { uint r = sgNetLanRow(i); return r == 0xFFFFFFFFu ? 0 : int(sgNetW(r + 2u)); }
int    sgNetLanState(int i)     { uint r = sgNetLanRow(i); return r == 0xFFFFFFFFu ? 0 : int(sgNetW(r + 5u)); }
SgText sgNetLanCode(int i)      { uint r = sgNetLanRow(i); return r == 0xFFFFFFFFu ? sgTextEmpty() : sgNetCodeText_(sgNetW(r + 3u), sgNetW(r + 4u)); }

// ---- requests (user events 1120..1127, src/net/net_api.c): never from a re-simulated tick (sgEmit drops those)
uint sgNetCharIndex_(uint c)
{
    if (c >= 97u && c <= 122u) c -= 32u;
    if (c >= 65u && c <= 72u) return c - 65u;          /* A..H */
    if (c >= 74u && c <= 78u) return c - 66u;          /* J..N */
    if (c >= 80u && c <= 90u) return c - 67u;          /* P..Z */
    if (c >= 50u && c <= 57u) return c - 26u;          /* 2..9 */
    if (c == 79u || c == 48u) return 0xFFu;            /* O / 0 are not used */
    return 0xFFu;
}
int sgNetCodeIndex(SgText code, int i) { uint k = i >= 0 ? sgNetCharIndex_(sgTextAt(code, uint(i))) : 0xFFu; return k == 0xFFu ? -1 : int(k); }
void sgNetJoinText(SgText code)
{
    uint lo = 0u, hi = 0u, n = 0u;
    for (uint i = 0u; i < code.len && n < 10u; i++)
    {
        uint k = sgNetCharIndex_(sgTextAt(code, i));
        if (k == 0xFFu) continue;                       /* spaces, dashes */
        if (n < 6u) lo |= k << (n * 5u); else hi |= k << ((n - 6u) * 5u);
        n++;
    }
    hi |= n << 28u;
    sgEmit(1121u, lo, hi, n, vec4(0.0));
}
void sgNetSetNameText(SgText name)
{
    uint w[3] = uint[3](0u, 0u, 0u);
    uint n = min(name.len, 12u);
    for (uint i = 0u; i < n; i++) w[i >> 2u] |= sgTextAt(name, i) << ((i & 3u) * 8u);
    sgEmit(1127u, w[0], w[1], w[2], vec4(float(n), 0.0, 0.0, 0.0));
}

#endif
