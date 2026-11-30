/*
 * net_qr.c — QR codes for join links (docs/multiplayer.md "Sessions and rooms"): byte mode, error correction level M,
 * versions 1..10 (up to 213 bytes). A C port of the editor's encoder (editor-rs/crates/agpu-editor/src/qr.rs): Reed-Solomon
 * over GF(256)/0x11D, the 8 masks scored by the standard penalty, BCH format and version bits. The ui module shows the
 * room's link with it (Network.DrawQr, net_api.c fills the bitmap into the UI buffer's net region).
 */
#include "net/net_qr.h"

#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

/* per version: total codewords, EC codewords per block, blocks in group 1, data codewords per group-1 block, blocks in group 2 */
static const int k_table[10][5] = {
    { 26, 10, 1, 16, 0 }, { 44, 16, 1, 28, 0 }, { 70, 26, 1, 44, 0 }, { 100, 18, 2, 32, 0 }, { 134, 24, 2, 43, 0 },
    { 172, 16, 4, 27, 0 }, { 196, 18, 4, 31, 0 }, { 242, 22, 2, 38, 2 }, { 292, 22, 3, 36, 2 }, { 346, 26, 4, 43, 1 },
};
static const int k_align[10][4] = { { 0 }, { 6, 18 }, { 6, 22 }, { 6, 26 }, { 6, 30 }, { 6, 34 }, { 6, 22, 38 }, { 6, 24, 42 }, { 6, 26, 46 }, { 6, 28, 50 } };
static const int k_align_n[10] = { 0, 2, 2, 2, 2, 2, 3, 3, 3, 3 };

typedef struct grid { int size; uint8_t dark[SG_NET_QR_MAX * SG_NET_QR_MAX], func[SG_NET_QR_MAX * SG_NET_QR_MAX]; } grid;

static uint8_t gf_mul(uint8_t x, uint8_t y)
{
    uint8_t z = 0;
    while (y) {
        if (y & 1) z ^= x;
        uint8_t carry = x & 0x80;
        x = (uint8_t)(x << 1);
        if (carry) x ^= 0x1D;
        y >>= 1;
    }
    return z;
}

static void rs_divisor(int degree, uint8_t* out)
{
    memset(out, 0, (size_t)degree);
    out[degree - 1] = 1;
    uint8_t root = 1;
    for (int i = 0; i < degree; i++) {
        for (int j = 0; j < degree; j++) {
            out[j] = gf_mul(out[j], root);
            if (j + 1 < degree) out[j] ^= out[j + 1];
        }
        root = gf_mul(root, 2);
    }
}

static void rs_remainder(const uint8_t* data, int n, const uint8_t* div, int degree, uint8_t* out)
{
    memset(out, 0, (size_t)degree);
    for (int i = 0; i < n; i++) {
        uint8_t factor = data[i] ^ out[0];
        memmove(out, out + 1, (size_t)degree - 1);
        out[degree - 1] = 0;
        for (int k = 0; k < degree; k++) out[k] ^= gf_mul(div[k], factor);
    }
}

static void gset(grid* g, int x, int y, bool dark) { int i = y * g->size + x; g->dark[i] = dark; g->func[i] = 1; }
static bool gget(const grid* g, int x, int y) { return g->dark[y * g->size + x] != 0; }

static void finder(grid* g, int cx, int cy)
{
    for (int dy = -4; dy <= 4; dy++)
        for (int dx = -4; dx <= 4; dx++) {
            int x = cx + dx, y = cy + dy;
            if (x < 0 || y < 0 || x >= g->size || y >= g->size) continue;
            int d = abs(dx) > abs(dy) ? abs(dx) : abs(dy);
            gset(g, x, y, d != 2 && d != 4);
        }
}

static void format(grid* g, uint32_t mask)
{
    uint32_t data = mask, rem = data;   /* level M = 00 */
    for (int i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    uint32_t bits = ((data << 10) | rem) ^ 0x5412;
    int s = g->size;
#define BIT(i) (((bits >> (i)) & 1u) != 0)
    for (int i = 0; i <= 5; i++) gset(g, 8, i, BIT(i));
    gset(g, 8, 7, BIT(6));
    gset(g, 8, 8, BIT(7));
    gset(g, 7, 8, BIT(8));
    for (int i = 9; i < 15; i++) gset(g, 14 - i, 8, BIT(i));
    for (int i = 0; i < 8; i++) gset(g, s - 1 - i, 8, BIT(i));
    for (int i = 8; i < 15; i++) gset(g, 8, s - 15 + i, BIT(i));
#undef BIT
    gset(g, 8, s - 8, true);
}

static bool mask_bit(uint32_t mask, int x, int y)
{
    switch (mask) {
    case 0: return (x + y) % 2 == 0;
    case 1: return y % 2 == 0;
    case 2: return x % 3 == 0;
    case 3: return (x + y) % 3 == 0;
    case 4: return (x / 3 + y / 2) % 2 == 0;
    case 5: return x * y % 2 + x * y % 3 == 0;
    case 6: return (x * y % 2 + x * y % 3) % 2 == 0;
    default: return ((x + y) % 2 + x * y % 3) % 2 == 0;
    }
}

static uint32_t penalty(const grid* g)
{
    int s = g->size;
    uint32_t score = 0;
    for (int hz = 0; hz < 2; hz++)
        for (int a = 0; a < s; a++) {
#define AT(b) (hz ? gget(g, (b), a) : gget(g, a, (b)))
            int run = 1;
            for (int b = 1; b < s; b++) {
                if (AT(b) == AT(b - 1)) { run++; if (run == 5) score += 3; else if (run > 5) score += 1; }
                else run = 1;
            }
            for (int b = 0; b + 10 < s; b++) {
                bool w[11];
                for (int k = 0; k < 11; k++) w[k] = AT(b + k);
                static const bool core[7] = { 1, 0, 1, 1, 1, 0, 1 };
                bool c1 = true, c2 = true;
                for (int k = 0; k < 7; k++) { if (w[4 + k] != core[k]) c1 = false; if (w[k] != core[k]) c2 = false; }
                if (c1 && !w[0] && !w[1] && !w[2] && !w[3]) score += 40;
                if (c2 && !w[7] && !w[8] && !w[9] && !w[10]) score += 40;
            }
#undef AT
        }
    for (int y = 0; y + 1 < s; y++)
        for (int x = 0; x + 1 < s; x++) {
            bool c = gget(g, x, y);
            if (c == gget(g, x + 1, y) && c == gget(g, x, y + 1) && c == gget(g, x + 1, y + 1)) score += 3;
        }
    int dark = 0, total = s * s;
    for (int i = 0; i < total; i++) dark += g->dark[i] ? 1 : 0;
    int diff = abs(dark * 20 - total * 10);
    int k = (diff + total - 1) / total - 1;
    return score + (uint32_t)(k > 0 ? k : 0) * 10;
}

static void apply_mask(grid* g, uint32_t mask)
{
    for (int y = 0; y < g->size; y++)
        for (int x = 0; x < g->size; x++) {
            int k = y * g->size + x;
            if (!g->func[k] && mask_bit(mask, x, y)) g->dark[k] ^= 1;
        }
}

int sg_net_qr_encode(const char* text, uint8_t* modules)
{
    if (!text || !modules) return 0;
    size_t len = strlen(text);
    int version = 0;
    for (int v = 1; v <= 10; v++) {
        const int* e = k_table[v - 1];
        int data_cw = e[0] - e[1] * (e[2] + e[4]);
        int count_bits = v < 10 ? 8 : 16;
        if (4 + count_bits + (int)len * 8 <= data_cw * 8) { version = v; break; }
    }
    if (!version) return 0;
    const int* e = k_table[version - 1];
    int total = e[0], ec = e[1], g1 = e[2], d1 = e[3], g2 = e[4];
    int data_cw = total - ec * (g1 + g2);
    uint8_t data[400] = { 0 };
    int nbits = 0;
#define PUT(value, n) do { for (int i_ = (n) - 1; i_ >= 0; i_--) { if (((uint32_t)(value) >> i_) & 1u) data[nbits >> 3] |= (uint8_t)(0x80 >> (nbits & 7)); nbits++; } } while (0)
    PUT(4, 4);
    PUT(len, version < 10 ? 8 : 16);
    for (size_t i = 0; i < len; i++) PUT((uint8_t)text[i], 8);
    int capacity = data_cw * 8, term = capacity - nbits < 4 ? capacity - nbits : 4;
    PUT(0, term);
    PUT(0, (8 - nbits % 8) % 8);
#undef PUT
    for (int n = nbits / 8, alt = 0; n < data_cw; n++, alt ^= 1) data[n] = alt ? 0x11 : 0xEC;
    uint8_t div[32], code[400];
    rs_divisor(ec, div);
    int blocks = g1 + g2, at = 0, nc = 0;
    uint8_t checks[8][32];
    int starts[8], lens[8];
    for (int b = 0; b < blocks; b++) {
        int n = b < g1 ? d1 : d1 + 1;
        starts[b] = at; lens[b] = n;
        rs_remainder(data + at, n, div, ec, checks[b]);
        at += n;
    }
    for (int i = 0; i <= d1; i++)
        for (int b = 0; b < blocks; b++) if (i < lens[b]) code[nc++] = data[starts[b] + i];
    for (int i = 0; i < ec; i++)
        for (int b = 0; b < blocks; b++) code[nc++] = checks[b][i];

    static grid g;   /* (one encode at a time: the game thread) */
    memset(&g, 0, sizeof g);
    int size = version * 4 + 17;
    g.size = size;
    for (int i = 0; i < size; i++) { gset(&g, 6, i, i % 2 == 0); gset(&g, i, 6, i % 2 == 0); }
    finder(&g, 3, 3);
    finder(&g, size - 4, 3);
    finder(&g, 3, size - 4);
    int na = k_align_n[version - 1];
    for (int i = 0; i < na; i++)
        for (int j = 0; j < na; j++) {
            if ((i == 0 && j == 0) || (i == 0 && j == na - 1) || (i == na - 1 && j == 0)) continue;
            int ax = k_align[version - 1][j], ay = k_align[version - 1][i];
            for (int dy = -2; dy <= 2; dy++)
                for (int dx = -2; dx <= 2; dx++) gset(&g, ax + dx, ay + dy, (abs(dx) > abs(dy) ? abs(dx) : abs(dy)) != 1);
        }
    format(&g, 0);
    if (version >= 7) {
        uint32_t rem = (uint32_t)version;
        for (int i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1F25);
        uint32_t vbits = ((uint32_t)version << 12) | rem;
        for (int i = 0; i < 18; i++) {
            bool bit = ((vbits >> i) & 1u) != 0;
            int a = size - 11 + i % 3, b = i / 3;
            gset(&g, a, b, bit);
            gset(&g, b, a, bit);
        }
    }
    int i = 0;
    for (int right = size - 1; right >= 1; right -= 2) {
        if (right == 6) right = 5;
        for (int vert = 0; vert < size; vert++)
            for (int j = 0; j < 2; j++) {
                int x = right - j;
                bool upward = ((right + 1) & 2) == 0;
                int y = upward ? size - 1 - vert : vert;
                int k = y * size + x;
                if (!g.func[k] && i < nc * 8) { g.dark[k] = (code[i >> 3] >> (7 - (i & 7))) & 1; i++; }
            }
    }
    uint32_t best = UINT32_MAX, best_mask = 0;
    for (uint32_t mask = 0; mask < 8; mask++) {
        apply_mask(&g, mask);
        format(&g, mask);
        uint32_t p = penalty(&g);
        if (p < best) { best = p; best_mask = mask; }
        apply_mask(&g, mask);
    }
    apply_mask(&g, best_mask);
    format(&g, best_mask);
    memcpy(modules, g.dark, (size_t)size * size);
    return size;
}
