/* bc7.c — a picture with transparency as BC7, with its mip levels, for the card: a quarter of RGBA8.
 *
 *   zig cc -O2 -mcpu=x86_64_v3 -I third_party/stb tools/bc7.c -o bc7        (or any C11 compiler; -lm -lpthread elsewhere)
 *   bc7 in.png out.dds [--threads N]     encodes (at most 4 threads) and says how far the blocks are from the picture
 *   bc7 --check in.png in.dds            only the last part
 *   bc7 --decode in.dds LEVEL out.png    one level as a picture, by the decoder below
 *   bc7 --levels in.png LEVEL out.png    one level as it is before encoding
 *   bc7 --every out.dds out.png          blocks of random bits in every mode and how they decode, to hold against another decoder
 *
 * The .dds lies beside its .png under the same name, and the runtime takes it in the .png's place where the device samples
 * BC7 (src/shadertoy/textures.c). So that a .dds of an older picture is never shown, its header says which .png it was made
 * from: "PNG1", the .png's size and its last 32 bytes (a .png ends with checksums of all its points) at byte 32. Times of
 * files say nothing after an installation.
 *
 * Levels: what the card's own blit with a linear filter makes (the mean of four points while the size is even), but the
 * colour is weighted by alpha: points nobody sees lend theirs to nobody. Straight alpha, UNORM, no gamma: as the .png.
 *
 * Encoder: all eight modes. For each block lines through its points (principal axis, and the corners of their box) are
 * laid, the ends rounded with every choice of the lowest bits, the points shared out, the ends refitted by least squares until nothing
 * gets better, then each end moved by single steps. Of the 64 divisions into two or three regions those are tried that leave the
 * least beside their own lines. The colour's error counts as much as the point is visible; beside visible points the
 * invisible ones count a little, for the card filters between them. Alpha 0 stays 0 exactly. */
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#include "stb_image.h"
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <pthread.h>
#endif

/* ------------------------------------------------------------------ the format */

typedef struct { int regions, part_bits, rot_bits, swap_bit, colour, alpha, own_p, shared_p, ib, ib2; } mode_t7;
static const mode_t7 MODES[8] = {
    { 3, 4, 0, 0, 4, 0, 1, 0, 3, 0 }, { 2, 6, 0, 0, 6, 0, 0, 1, 3, 0 }, { 3, 6, 0, 0, 5, 0, 0, 0, 2, 0 }, { 2, 6, 0, 0, 7, 0, 1, 0, 2, 0 },
    { 1, 0, 2, 1, 5, 6, 0, 0, 2, 3 }, { 1, 0, 2, 0, 7, 8, 0, 0, 2, 2 }, { 1, 0, 0, 0, 7, 7, 1, 0, 4, 0 }, { 2, 6, 0, 0, 5, 5, 1, 0, 2, 0 },
};
static const int STEPS[5][16] = { { 0 }, { 0 }, { 0, 21, 43, 64 }, { 0, 9, 18, 27, 37, 46, 55, 64 }, { 0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64 } };

/* which region each of the 16 points belongs to, row by row */
static const char* const TWO[64] = {
    "0011001100110011", "0001000100010001", "0111011101110111", "0001001100110111", "0000000100010011", "0011011101111111", "0001001101111111", "0000000100110111",
    "0000000000010011", "0011011111111111", "0000000101111111", "0000000000010111", "0001011111111111", "0000000011111111", "0000111111111111", "0000000000001111",
    "0000100011101111", "0111000100000000", "0000000010001110", "0111001100010000", "0011000100000000", "0000100011001110", "0000000010001100", "0111001100110001",
    "0011000100010000", "0000100010001100", "0110011001100110", "0011011001101100", "0001011111101000", "0000111111110000", "0111000110001110", "0011100110011100",
    "0101010101010101", "0000111100001111", "0101101001011010", "0011001111001100", "0011110000111100", "0101010110101010", "0110100101101001", "0101101010100101",
    "0111001111001110", "0001001111001000", "0011001001001100", "0011101111011100", "0110100110010110", "0011110011000011", "0110011010011001", "0000011001100000",
    "0100111001000000", "0010011100100000", "0000001001110010", "0000010011100100", "0110110010010011", "0011011011001001", "0110001110011100", "0011100111000110",
    "0110110011001001", "0110001100111001", "0111111010000001", "0001100011100111", "0000111100110011", "0011001111110000", "0010001011101110", "0100010001110111",
};
static const char* const THREE[64] = {
    "0011001102212222", "0001001122112221", "0000200122112211", "0222002200110111", "0000000011221122", "0011001100220022", "0022002211111111", "0011001122112211",
    "0000000011112222", "0000111111112222", "0000111122222222", "0012001200120012", "0112011201120112", "0122012201220122", "0011011211221222", "0011200122002220",
    "0001001101121122", "0111001120012200", "0000112211221122", "0022002200221111", "0111011102220222", "0001000122212221", "0000001101220122", "0000110022102210",
    "0122012200110000", "0012001211222222", "0110122112210110", "0000011012211221", "0022110211020022", "0110011020022222", "0011012201220011", "0000200022112221",
    "0000000211221222", "0222002200120011", "0011001200220222", "0120012001200120", "0000111122220000", "0120120120120120", "0120201212010120", "0011220011220011",
    "0011112222000011", "0101010122222222", "0000000021212121", "0022112200221122", "0022001100220011", "0220122102201221", "0101222222220101", "0000212121212121",
    "0101010101012222", "0222011102220111", "0002111200021112", "0000211221122112", "0222011101110222", "0002111211120002", "0110011001102222", "0000000021122112",
    "0110011022222222", "0022001100110022", "0022112211220022", "0000000000002112", "0002000100020001", "0222122202221222", "0101222222222222", "0111201122012220",
};
/* the point of each further region whose index is written without its highest bit */
static const uint8_t ANCHOR2[64] = { 15,15,15,15,15,15,15,15, 15,15,15,15,15,15,15,15, 15,2,8,2,2,8,8,15, 2,8,2,2,8,8,2,2, 15,15,6,8,2,8,15,15, 2,8,2,2,2,15,15,6, 6,2,6,8,15,15,2,2, 15,15,15,15,15,2,2,15 };
static const uint8_t ANCHOR3[2][64] = {
    { 3,3,15,15,8,3,15,15, 8,8,6,6,6,5,3,3, 3,3,8,15,3,3,6,10, 5,8,8,6,8,5,15,15, 8,15,3,5,6,10,8,15, 15,3,15,5,15,15,15,15, 3,15,5,5,5,8,5,10, 5,10,8,13,15,12,3,3 },
    { 15,8,8,3,15,15,3,8, 15,15,15,15,15,15,15,8, 15,8,15,3,15,8,15,8, 3,15,6,10,15,15,10,8, 15,3,15,10,10,8,9,10, 6,15,8,15,3,6,6,8, 15,3,15,15,15,15,15,15, 15,15,15,15,3,15,15,8 },
};
static int region_of(int regions, int part, int i) { return regions == 1 ? 0 : (regions == 2 ? TWO : THREE)[part][i] - '0'; }
static int anchor_of(int regions, int part, int r) { return r == 0 ? 0 : regions == 2 ? ANCHOR2[part] : ANCHOR3[r - 1][part]; }
static int widen(int v, int n) { v <<= 8 - n; return v | v >> n; }   /* n bits as 8, the upper ones again below */

typedef struct { const uint8_t* b; int at; } reader;
static int take(reader* r, int n)
{
    int v = 0;
    for (int i = 0; i < n; i++, r->at++) v |= (r->b[r->at >> 3] >> (r->at & 7) & 1) << i;
    return v;
}
/* one block as 16 points, by the specification (Khronos Data Format, BC7) */
static void decode_block(const uint8_t in[16], uint8_t out[16][4])
{
    int m = 0;
    while (m < 8 && !(in[0] >> m & 1)) m++;
    if (m == 8) { memset(out, 0, 64); return; }
    const mode_t7* M = &MODES[m];
    reader r = { in, m + 1 };
    int part = take(&r, M->part_bits), rot = take(&r, M->rot_bits), swap = take(&r, M->swap_bit), e[3][2][4];
    for (int c = 0; c < 4; c++) for (int s = 0; s < M->regions; s++) for (int k = 0; k < 2; k++) e[s][k][c] = take(&r, c < 3 ? M->colour : M->alpha);
    int cn = M->colour, an = M->alpha;
    if (M->own_p || M->shared_p) {
        for (int s = 0; s < M->regions; s++) {
            int p0 = take(&r, 1), p1 = M->shared_p ? p0 : take(&r, 1);
            for (int c = 0; c < 4; c++) { e[s][0][c] = e[s][0][c] << 1 | p0; e[s][1][c] = e[s][1][c] << 1 | p1; }
        }
        cn++; if (an) an++;
    }
    for (int s = 0; s < M->regions; s++) for (int k = 0; k < 2; k++) for (int c = 0; c < 4; c++) e[s][k][c] = c < 3 ? widen(e[s][k][c], cn) : an ? widen(e[s][k][c], an) : 255;
    int first[16], second[16] = { 0 };
    for (int i = 0; i < 16; i++) first[i] = take(&r, M->ib - (i == anchor_of(M->regions, part, region_of(M->regions, part, i))));
    if (M->ib2) for (int i = 0; i < 16; i++) second[i] = take(&r, M->ib2 - (i == 0));
    for (int i = 0; i < 16; i++) {
        int s = region_of(M->regions, part, i), wc = STEPS[M->ib][first[i]], wa = wc;
        if (M->ib2) { wa = STEPS[M->ib2][second[i]]; if (swap) { int t = wc; wc = wa; wa = t; } }
        for (int c = 0; c < 4; c++) { int w = c < 3 ? wc : wa; out[i][c] = (uint8_t)((e[s][0][c] * (64 - w) + e[s][1][c] * w + 32) >> 6); }
        if (rot) { uint8_t t = out[i][3]; out[i][3] = out[i][rot - 1]; out[i][rot - 1] = t; }
    }
}

/* ------------------------------------------------------------------ lines through points */

#define ALPHA_COUNTS 1.2f      /* alpha beside one colour channel; four times that where a point is wholly opaque: it shall stay so */
#define NEVER 30000.0f         /* an invisible point that gets visible */
typedef struct { float x[4][16], w[4][16], soft[4][16]; bool opaque, clear; } block;      /* (soft: w without NEVER, for the axes) */
typedef struct { int c0, nc, bits, p, ib; } line_kind;                                  /* p: 0 none, 1 one for each end, 2 one for both; bits with it */
typedef struct { int e[2][4]; uint8_t idx[16]; float err; } line;
static uint8_t CLOSEST[9][3][256];      /* the code of n bits nearest to a value; with the lowest bit 0, 1, any */
static uint8_t SOLID[256][2];        /* two ends of 7 bits whose first step between (21 of 64) is exactly this value */

static void tables(void)
{
    for (int n = 4; n <= 8; n++) for (int p = 0; p < 3; p++) for (int v = 0; v < 256; v++) {
        int best = 1 << 20;
        for (int c = 0; c < 1 << n; c++) if (p == 2 || (c & 1) == p) { int d = abs(widen(c, n) - v); if (d < best) { best = d; CLOSEST[n][p][v] = (uint8_t)c; } }
    }
    for (int v = 0; v < 256; v++) {
        int best = 1 << 20;
        for (int a = 0; a < 128; a++) for (int b = 0; b < 128; b++) {
            int x = widen(a, 7), y = widen(b, 7), d = abs(((x * 43 + y * 21 + 32) >> 6) - v) * 1000 + abs(x - y);
            if (d < best) { best = d; SOLID[v][0] = (uint8_t)a; SOLID[v][1] = (uint8_t)b; }
        }
    }
}

/* shares the points out to the steps of a line: the error, and each point's step */
static float share(const block* b, const float w[4][16], const line_kind* k, const int e[2][4], uint8_t idx[16])
{
    float best[16], at[16];
    for (int i = 0; i < 16; i++) { best[i] = 1e30f; at[i] = 0; }
    for (int s = 0; s < 1 << k->ib; s++) {
        float d[16] = { 0 };
        const int q = STEPS[k->ib][s];
        for (int c = k->c0; c < k->c0 + k->nc; c++) {
            const float v = (float)((widen(e[0][c], k->bits) * (64 - q) + widen(e[1][c], k->bits) * q + 32) >> 6);
            for (int i = 0; i < 16; i++) { float t = b->x[c][i] - v; d[i] += w[c][i] * t * t; }
        }
        const float sf = (float)s;
        for (int i = 0; i < 16; i++) { at[i] = d[i] < best[i] ? sf : at[i]; best[i] = d[i] < best[i] ? d[i] : best[i]; }
    }
    float sum = 0;
    for (int i = 0; i < 16; i++) { sum += best[i]; idx[i] = (uint8_t)at[i]; }
    return sum;
}

/* the points' principal axis, and the corners of their box, as two first guesses; gives back what lies beside the axis */
static float axis(const block* b, const float* mask, int c0, int nc, float guess[2][2][4])
{
    float mean[4] = { 0 }, y[4][16], C[4][4], trace = 0;
    for (int c = c0; c < c0 + nc; c++) {
        float s = 0, n = 0;
        for (int i = 0; i < 16; i++) { float w = b->soft[c][i] * mask[i]; s += w * b->x[c][i]; n += w; }
        mean[c] = n > 0 ? s / n : 0;
        for (int i = 0; i < 16; i++) y[c][i] = sqrtf(b->soft[c][i] * mask[i]) * (b->x[c][i] - mean[c]);
    }
    int big = c0;
    for (int c = c0; c < c0 + nc; c++) for (int d = c0; d <= c; d++) {
        float s = 0;
        for (int i = 0; i < 16; i++) s += y[c][i] * y[d][i];
        C[c][d] = C[d][c] = s;
        if (c == d) { trace += s; if (s > C[big][big]) big = c; }
    }
    float v[4] = { 0 }, length = 0;
    for (int c = c0; c < c0 + nc; c++) v[c] = C[big][c];
    for (int it = 0; it < 6; it++) {
        float n[4] = { 0 }, l = 0;
        for (int c = c0; c < c0 + nc; c++) { for (int d = c0; d < c0 + nc; d++) n[c] += C[c][d] * v[d]; l += n[c] * n[c]; }
        if (l < 1e-12f) break;
        l = 1 / sqrtf(l);
        for (int c = c0; c < c0 + nc; c++) v[c] = n[c] * l;
    }
    for (int c = c0; c < c0 + nc; c++) { float s = 0; for (int d = c0; d < c0 + nc; d++) s += C[c][d] * v[d]; length += s * v[c]; }
    if (!guess) return trace - length;
    float lo = 1e9f, hi = -1e9f, box[2][4];
    for (int c = 0; c < 4; c++) { box[0][c] = 1e9f; box[1][c] = -1e9f; }
    for (int i = 0; i < 16; i++) {
        float t = 0, n = 0;
        for (int c = c0; c < c0 + nc; c++) { t += v[c] * (b->x[c][i] - mean[c]); n += b->soft[c][i]; }
        if (mask[i] == 0 || n == 0) continue;
        if (t < lo) lo = t;
        if (t > hi) hi = t;
        for (int c = c0; c < c0 + nc; c++) if (b->soft[c][i] > 0) { float x = b->x[c][i]; if (x < box[0][c]) box[0][c] = x; if (x > box[1][c]) box[1][c] = x; }
    }
    for (int c = c0; c < c0 + nc; c++) {
        bool none = hi < lo || box[1][c] < box[0][c], turned = C[big][c] < 0;
        guess[0][0][c] = none ? mean[c] : mean[c] + v[c] * lo;
        guess[0][1][c] = none ? mean[c] : mean[c] + v[c] * hi;
        guess[1][0][c] = none ? mean[c] : box[turned][c];
        guess[1][1][c] = none ? mean[c] : box[!turned][c];
    }
    return trace - length;
}

/* the ends that fit best to the points as they are shared out now */
static void refit(const block* b, const float w[4][16], const line_kind* k, const uint8_t idx[16], float f[2][4])
{
    for (int c = k->c0; c < k->c0 + k->nc; c++) {
        double A = 0, B = 0, C = 0, P = 0, Q = 0;
        for (int i = 0; i < 16; i++) {
            double t = STEPS[k->ib][idx[i]] / 64.0, u = 1 - t, n = w[c][i], x = b->x[c][i];
            A += n * u * u; B += n * u * t; C += n * t * t; P += n * u * x; Q += n * t * x;
        }
        double det = A * C - B * B;
        if (det < 1e-7 * (A + C) * (A + C) || det <= 0) continue;
        f[0][c] = (float)((C * P - B * Q) / det);
        f[1][c] = (float)((A * Q - B * P) / det);
    }
}
static int whole(float v) { return v <= 0 ? 0 : v >= 255 ? 255 : (int)(v + 0.5f); }

static float lay(const block* b, const float* mask, const line_kind* k, line* out)
{
    float w[4][16], guess[2][2][4];
    for (int c = k->c0; c < k->c0 + k->nc; c++) for (int i = 0; i < 16; i++) w[c][i] = b->w[c][i] * mask[i];
    axis(b, mask, k->c0, k->nc, guess);
    out->err = 1e30f;
    const bool ones = k->nc == 4 && b->opaque;      /* (alpha 255 needs a 1 in both) */
    for (int g = 0; g < 3; g++) {      /* from the axis, from it with the ends half a step further in, from the corners */
        if (g == 2 && k->nc == 1) break;
        float f[2][4], last = 1e30f;
        memcpy(f, guess[g == 2], sizeof f);
        if (g == 1) for (int c = k->c0; c < k->c0 + k->nc; c++) { float d = (f[1][c] - f[0][c]) * 0.5f / ((1 << k->ib) - 1); f[0][c] += d; f[1][c] -= d; }
        for (int it = 0; it < 8; it++) {
            line now = { .err = 1e30f };
            for (int p = 0; p < (k->p == 1 ? 4 : k->p == 2 ? 2 : 1); p++) {
                if (ones && p != 3) continue;
                const int p0 = k->p == 0 ? 2 : p & 1, p1 = k->p == 0 ? 2 : k->p == 2 ? p & 1 : p >> 1;
                line l = { 0 };
                for (int c = k->c0; c < k->c0 + k->nc; c++) { l.e[0][c] = CLOSEST[k->bits][p0][whole(f[0][c])]; l.e[1][c] = CLOSEST[k->bits][p1][whole(f[1][c])]; }
                l.err = share(b, (const float (*)[16])w, k, (const int (*)[4])l.e, l.idx);
                if (l.err < now.err) now = l;
            }
            if (now.err < out->err) *out = now;
            if (now.err >= last) break;
            last = now.err;
            refit(b, (const float (*)[16])w, k, now.idx, f);
        }
    }
    const int step = k->p ? 2 : 1, top = (1 << k->bits) - 1;
    for (int round = 0; round < 4 && out->err > 0; round++) {
        bool better = false;
        for (int c = k->c0; c < k->c0 + k->nc; c++) for (int t = 0; t < 6; t++) {      /* one end, the other, both */
            line l = *out;
            const int d = t & 1 ? step : -step;
            if (t < 4) l.e[t >> 1][c] += d; else { l.e[0][c] += d; l.e[1][c] += d; }
            if (l.e[0][c] < 0 || l.e[1][c] < 0 || l.e[0][c] > top || l.e[1][c] > top) continue;
            l.err = share(b, (const float (*)[16])w, k, (const int (*)[4])l.e, l.idx);
            if (l.err < out->err) { *out = l; better = true; }
        }
        if (!better) break;
    }
    return out->err;
}

/* ------------------------------------------------------------------ one block */

typedef struct { uint8_t* b; int at; } writer;
static void put(writer* w, int v, int n) { for (int i = 0; i < n; i++, w->at++) w->b[w->at >> 3] |= (uint8_t)((v >> i & 1) << (w->at & 7)); }

static void write_block(int m, int part, int rot, int swap, line* l, line* scalar, uint8_t out[16])
{
    const mode_t7* M = &MODES[m];
    const int vb = swap ? M->ib2 : M->ib, sb = swap ? M->ib : M->ib2;
    memset(out, 0, 16);
    for (int r = 0; r < M->regions + (scalar != NULL); r++) {      /* the anchors' highest bits are 0: else the line is turned round */
        line* t = r < M->regions ? &l[r] : scalar;
        const int ib = r < M->regions ? vb : sb, a = r < M->regions ? anchor_of(M->regions, part, r) : 0;
        if (!(t->idx[a] >> (ib - 1))) continue;
        for (int c = 0; c < 4; c++) { int x = t->e[0][c]; t->e[0][c] = t->e[1][c]; t->e[1][c] = x; }
        for (int i = 0; i < 16; i++) t->idx[i] = (uint8_t)((1 << ib) - 1 - t->idx[i]);
    }
    writer w = { out, 0 };
    put(&w, 1 << m, m + 1); put(&w, part, M->part_bits); put(&w, rot, M->rot_bits); put(&w, swap, M->swap_bit);
    const int p = M->own_p || M->shared_p;
    for (int c = 0; c < (M->alpha ? 4 : 3); c++) for (int r = 0; r < M->regions; r++) for (int k = 0; k < 2; k++)
        put(&w, (c == 3 && scalar ? scalar : &l[r])->e[k][c] >> p, c < 3 ? M->colour : M->alpha);
    if (p) for (int r = 0; r < M->regions; r++) { put(&w, l[r].e[0][0] & 1, 1); if (M->own_p) put(&w, l[r].e[1][0] & 1, 1); }
    const line* first = scalar && swap ? scalar : NULL;
    for (int i = 0; i < 16; i++) {
        int r = region_of(M->regions, part, i);
        put(&w, (first ? first : &l[r])->idx[i], M->ib - (i == anchor_of(M->regions, part, r)));
    }
    if (scalar) for (int i = 0; i < 16; i++) put(&w, (swap ? &l[0] : scalar)->idx[i], M->ib2 - (i == 0));
}

typedef struct { float err; uint8_t out[16]; } choice;
static void offer(const block* b, choice* best, float err, int m, int part, int rot, int swap, line* l, line* scalar)
{
    if (err >= best->err) return;
    uint8_t out[16], px[16][4];
    write_block(m, part, rot, swap, l, scalar, out);
    decode_block(out, px);      /* what the card will make of it, not what was meant */
    err = 0;
    for (int i = 0; i < 16; i++) {
        if (b->x[3][i] == 0 && px[i][3]) return;
        for (int c = 0; c < 4; c++) { float d = b->x[c][i] - px[i][c]; err += b->w[c][i] * d * d; }
    }
    if (err < best->err) { best->err = err; memcpy(best->out, out, 16); }
}

static const float ALL[16] = { 1,1,1,1, 1,1,1,1, 1,1,1,1, 1,1,1,1 };

static void regions(const block* b, choice* best, int count, const int* modes, int nmodes, int tries)
{
    float beside[64]; int order[64]; float mask[3][16];
    const int nc = b->opaque ? 3 : 4;
    for (int p = 0; p < 64; p++) {
        memset(mask, 0, sizeof mask);
        for (int i = 0; i < 16; i++) mask[region_of(count, p, i)][i] = 1;
        beside[p] = 0;
        for (int r = 0; r < count; r++) beside[p] += axis(b, mask[r], 0, nc, NULL);
        int at = p;
        while (at > 0 && beside[order[at - 1]] > beside[p]) { order[at] = order[at - 1]; at--; }
        order[at] = p;
    }
    for (int n = 0; n < nmodes; n++) {
        const mode_t7* M = &MODES[modes[n]];
        const line_kind k = { 0, nc, M->colour + (M->own_p || M->shared_p), M->own_p ? 1 : M->shared_p ? 2 : 0, M->ib };
        for (int t = 0, tried = 0; t < 64 && tried < tries; t++) {
            const int p = order[t];
            if (p >= 1 << M->part_bits) continue;
            tried++;
            if (beside[p] >= best->err) break;      /* (finer steps than any line has would still be worse) */
            memset(mask, 0, sizeof mask);
            for (int i = 0; i < 16; i++) mask[region_of(count, p, i)][i] = 1;
            line l[3];
            float err = 0;
            for (int r = 0; r < count && err < best->err; r++) err += lay(b, mask[r], &k, &l[r]);
            offer(b, best, err, modes[n], p, 0, 0, l, NULL);
        }
    }
}

static void encode_block(const block* b, uint8_t out[16])
{
    choice best = { .err = 1e30f };
    bool solid = true;
    for (int i = 1; i < 16; i++) for (int c = 0; c < 4; c++) if (b->x[c][i] != b->x[c][0]) solid = false;
    if (solid || b->clear) {
        line l = { 0 }, s = { 0 };
        for (int c = 0; c < 3; c++) {
            float mean = 0;
            for (int i = 0; i < 16; i++) mean += b->x[c][i] / 16;
            for (int k = 0; k < 2; k++) l.e[k][c] = SOLID[whole(mean)][k];
        }
        memset(l.idx, 1, 16);
        s.e[0][3] = s.e[1][3] = (int)b->x[3][0];
        write_block(5, 0, 0, 0, &l, &s, out);
        return;
    }
    const float enough = 5.0f;      /* of 16 points: nobody tells that from nothing (58 dB) */
    line l[3], s;
    /* mode 5 without refitting alpha: keeps 0 as 0 in any case */
    for (int rot = 0; rot < 4; rot++) {
        block t;
        const block* q = b;
        if (rot) {
            t = *b;
            memcpy(t.x[3], b->x[rot - 1], 64); memcpy(t.x[rot - 1], b->x[3], 64);
            memcpy(t.w[3], b->w[rot - 1], 64); memcpy(t.w[rot - 1], b->w[3], 64);
            memcpy(t.soft[3], b->soft[rot - 1], 64); memcpy(t.soft[rot - 1], b->soft[3], 64);
            t.opaque = false;
            q = &t;
        }
        const line_kind c5 = { 0, 3, 7, 0, 2 }, a5 = { 3, 1, 8, 0, 2 };
        float e = lay(q, ALL, &c5, &l[0]);
        if (!rot) {
            line plain = { 0 };
            float lo = 255, hi = 0;
            for (int i = 0; i < 16; i++) { if (b->x[3][i] < lo) lo = b->x[3][i]; if (b->x[3][i] > hi) hi = b->x[3][i]; }
            plain.e[0][3] = (int)lo; plain.e[1][3] = (int)hi;
            float pe = share(b, b->w, &a5, (const int (*)[4])plain.e, plain.idx);
            line same = l[0];
            offer(b, &best, e + pe, 5, 0, 0, 0, &same, &plain);
        }
        if (e < best.err) { e += lay(q, ALL, &a5, &s); offer(b, &best, e, 5, 0, rot, 0, &l[0], &s); }
        for (int swap = 0; swap < 2; swap++) {
            const line_kind c4 = { 0, 3, 5, 0, swap ? 3 : 2 }, a4 = { 3, 1, 6, 0, swap ? 2 : 3 };
            e = lay(q, ALL, &c4, &l[0]);
            if (e < best.err) { e += lay(q, ALL, &a4, &s); offer(b, &best, e, 4, 0, rot, swap, &l[0], &s); }
        }
        if (!rot) {
            const line_kind k6 = { 0, 4, 8, 1, 4 };
            e = lay(b, ALL, &k6, &l[0]);
            offer(b, &best, e, 6, 0, 0, 0, l, NULL);
            if (best.err < enough) break;
        }
    }
    if (best.err >= enough) {
        if (b->opaque) {
            regions(b, &best, 2, (const int[]){ 1, 3 }, 2, 20);
            if (best.err >= enough * 4) regions(b, &best, 3, (const int[]){ 0, 2 }, 2, 12);
        } else regions(b, &best, 2, (const int[]){ 7 }, 1, 24);
    }
    memcpy(out, best.out, 16);
}

/* ------------------------------------------------------------------ pictures, levels */

typedef struct { int w, h; uint8_t* px; } picture;
typedef struct { int n; picture l[16]; } chain;

static picture smaller(picture a)
{
    picture b = { a.w > 1 ? a.w / 2 : 1, a.h > 1 ? a.h / 2 : 1, NULL };
    b.px = malloc((size_t)b.w * b.h * 4);
    for (int y = 0; y < b.h; y++) for (int x = 0; x < b.w; x++) {
        /* the linear filter at the middle of the smaller point (vkCmdBlitImage2) */
        float u = (x + 0.5f) * a.w / b.w - 0.5f, v = (y + 0.5f) * a.h / b.h - 0.5f, fx = u - floorf(u), fy = v - floorf(v);
        int x0 = (int)floorf(u), y0 = (int)floorf(v), x1 = x0 + 1, y1 = y0 + 1;
        if (x0 < 0) x0 = 0;
        if (y0 < 0) y0 = 0;
        if (x1 >= a.w) x1 = a.w - 1;
        if (y1 >= a.h) y1 = a.h - 1;
        const uint8_t* p[4] = { a.px + ((size_t)y0 * a.w + x0) * 4, a.px + ((size_t)y0 * a.w + x1) * 4, a.px + ((size_t)y1 * a.w + x0) * 4, a.px + ((size_t)y1 * a.w + x1) * 4 };
        const float n[4] = { (1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy };
        float alpha = 0, seen[3] = { 0 }, plain[3] = { 0 };
        for (int k = 0; k < 4; k++) { alpha += n[k] * p[k][3]; for (int c = 0; c < 3; c++) { seen[c] += n[k] * p[k][3] * p[k][c]; plain[c] += n[k] * p[k][c]; } }
        uint8_t* o = b.px + ((size_t)y * b.w + x) * 4;
        for (int c = 0; c < 3; c++) o[c] = (uint8_t)whole(alpha > 0 ? seen[c] / alpha : plain[c]);
        o[3] = (uint8_t)whole(alpha);
    }
    return b;
}
static bool open_png(const char* file, chain* c)
{
    int n;
    c->l[0].px = stbi_load(file, &c->l[0].w, &c->l[0].h, &n, 4);
    if (!c->l[0].px) { fprintf(stderr, "%s: %s\n", file, stbi_failure_reason()); return false; }
    for (c->n = 1; c->l[c->n - 1].w > 1 || c->l[c->n - 1].h > 1; c->n++) c->l[c->n] = smaller(c->l[c->n - 1]);
    return true;
}
static size_t level_bytes(int w, int h) { return (size_t)((w + 3) / 4) * ((h + 3) / 4) * 16; }

static void gather(const picture* p, int bx, int by, block* b)
{
    b->opaque = b->clear = true;
    for (int i = 0; i < 16; i++) {
        int x = bx * 4 + i % 4, y = by * 4 + i / 4;
        if (x >= p->w) x = p->w - 1;
        if (y >= p->h) y = p->h - 1;
        const uint8_t* q = p->px + ((size_t)y * p->w + x) * 4;
        float seen = q[3] / 255.0f;
        if (!q[3]) for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
            int nx = x + dx, ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < p->w && ny < p->h && p->px[((size_t)ny * p->w + nx) * 4 + 3]) seen = 0.06f;
        }
        for (int c = 0; c < 3; c++) { b->x[c][i] = q[c]; b->w[c][i] = b->soft[c][i] = seen; }
        b->x[3][i] = q[3];
        b->soft[3][i] = ALPHA_COUNTS;
        b->w[3][i] = q[3] == 0 ? NEVER : q[3] == 255 ? 4 * ALPHA_COUNTS : ALPHA_COUNTS;
        if (q[3] != 255) b->opaque = false;
        if (q[3] || seen > 0) b->clear = false;
    }
    if (b->opaque) for (int i = 0; i < 16; i++) b->w[3][i] = NEVER;      /* wholly opaque stays so */
}

static struct { const picture* p; uint8_t* out; volatile long row; } job;
static long next_row(void)
{
#ifdef _WIN32
    return InterlockedIncrement(&job.row) - 1;
#else
    return __sync_fetch_and_add(&job.row, 1);
#endif
}
#ifdef _WIN32
static DWORD WINAPI work(void* unused)
#else
static void* work(void* unused)
#endif
{
    (void)unused;
    const int bw = (job.p->w + 3) / 4, bh = (job.p->h + 3) / 4;
    for (long y; (y = next_row()) < bh;)
        for (int x = 0; x < bw; x++) { block b; gather(job.p, x, (int)y, &b); encode_block(&b, job.out + ((size_t)y * bw + x) * 16); }
    return 0;
}
static void encode_level(const picture* p, uint8_t* out, int threads)
{
    job.p = p; job.out = out; job.row = 0;
#ifdef _WIN32
    HANDLE t[4];
    for (int i = 1; i < threads; i++) t[i] = CreateThread(NULL, 0, work, NULL, 0, NULL);
    work(NULL);
    for (int i = 1; i < threads; i++) if (t[i]) { WaitForSingleObject(t[i], INFINITE); CloseHandle(t[i]); }
#else
    pthread_t t[4];
    bool on[4] = { 0 };
    for (int i = 1; i < threads; i++) on[i] = pthread_create(&t[i], NULL, work, NULL) == 0;
    work(NULL);
    for (int i = 1; i < threads; i++) if (on[i]) pthread_join(t[i], NULL);
#endif
}
static picture decode_level(const uint8_t* in, int w, int h)
{
    picture p = { w, h, malloc((size_t)w * h * 4) };
    const int bw = (w + 3) / 4;
    for (int by = 0; by < (h + 3) / 4; by++) for (int bx = 0; bx < bw; bx++) {
        uint8_t px[16][4];
        decode_block(in + ((size_t)by * bw + bx) * 16, px);
        for (int i = 0; i < 16; i++) { int x = bx * 4 + i % 4, y = by * 4 + i / 4; if (x < w && y < h) memcpy(p.px + ((size_t)y * w + x) * 4, px[i], 4); }
    }
    return p;
}

/* ------------------------------------------------------------------ the file */

static uint8_t* read_file(const char* name, size_t* size)
{
    FILE* f = fopen(name, "rb");
    if (!f) { fprintf(stderr, "can't read %s\n", name); return NULL; }
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    uint8_t* d = malloc((size_t)n + 1);
    *size = fread(d, 1, (size_t)n, f);
    fclose(f);
    return d;
}
static void le(uint8_t* p, uint32_t v) { for (int i = 0; i < 4; i++) p[i] = (uint8_t)(v >> (8 * i)); }
static uint32_t from(const uint8_t* p) { return p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }

enum { HEAD = 148 };      /* "DDS ", 124 bytes, 20 more for DX10 */
static bool write_dds(const char* name, int w, int h, int mips, const uint8_t* blocks, size_t bytes, const char* png)
{
    uint8_t d[HEAD] = "DDS ";
    le(d + 4, 124); le(d + 8, 0x1 | 0x2 | 0x4 | 0x1000 | 0x20000 | 0x80000); le(d + 12, (uint32_t)h); le(d + 16, (uint32_t)w);
    le(d + 20, (uint32_t)level_bytes(w, h)); le(d + 28, (uint32_t)mips);
    if (png) {      /* which .png this is */
        size_t n = 0;
        uint8_t* p = read_file(png, &n);
        if (!p || n < 32) { free(p); return false; }
        memcpy(d + 32, "PNG1", 4); le(d + 36, (uint32_t)n); memcpy(d + 40, p + n - 32, 32);
        free(p);
    }
    le(d + 76, 32); le(d + 80, 4); memcpy(d + 84, "DX10", 4);
    le(d + 108, 0x1000 | 0x400000 | 8);
    le(d + 128, 98); le(d + 132, 3); le(d + 140, 1);      /* BC7_UNORM, a flat picture, one of it */
    FILE* f = fopen(name, "wb");
    bool ok = f && fwrite(d, 1, HEAD, f) == HEAD && fwrite(blocks, 1, bytes, f) == bytes;
    if (f && fclose(f)) ok = false;
    if (!ok) fprintf(stderr, "can't write %s\n", name);
    return ok;
}
static uint8_t* read_dds(const char* name, int* w, int* h, int* mips)
{
    size_t n = 0, need = HEAD;
    uint8_t* d = read_file(name, &n);
    if (!d) return NULL;
    bool ok = n > HEAD && !memcmp(d, "DDS ", 4) && !memcmp(d + 84, "DX10", 4) && from(d + 128) == 98;
    if (ok) {
        *h = (int)from(d + 12); *w = (int)from(d + 16); *mips = (int)from(d + 28);
        ok = *w > 0 && *h > 0 && *w <= 16384 && *h <= 16384 && *mips > 0 && *mips < 16;
        for (int m = 0; ok && m < *mips; m++) need += level_bytes(*w >> m ? *w >> m : 1, *h >> m ? *h >> m : 1);
    }
    if (!ok || n < need) { fprintf(stderr, "%s isn't a whole BC7 .dds\n", name); free(d); return NULL; }
    return d;
}

/* ------------------------------------------------------------------ how far off */

typedef struct { float err, colour, alpha; int level, x, y, mode; } spot;
static double db(double sum, double n) { return n <= 0 || sum <= 0 ? 99.0 : 10 * log10(255.0 * 255.0 * n / sum); }
static void judge(const chain* c, const uint8_t* blocks)
{
    spot worst[20] = { 0 };
    long used[9] = { 0 }, lost = 0, dark = 0, dark_off[4] = { 0 };
    const uint8_t* at = blocks;
    for (int m = 0; m < c->n; m++) {
        const picture* a = &c->l[m];
        picture b = decode_level(at, a->w, a->h);
        double cs = 0, cn = 0, as = 0;
        const int bw = (a->w + 3) / 4;
        for (int by = 0; by < (a->h + 3) / 4; by++) for (int bx = 0; bx < bw; bx++) {
            double bc = 0, bn = 0, ba = 0;
            int lo[3] = { 255, 255, 255 }, hi[3] = { 0 }, off = 0, visible = 0, points = 0;
            for (int i = 0; i < 16; i++) {
                int x = bx * 4 + i % 4, y = by * 4 + i / 4;
                if (x >= a->w || y >= a->h) continue;
                const uint8_t *p = a->px + ((size_t)y * a->w + x) * 4, *q = b.px + ((size_t)y * a->w + x) * 4;
                double s = p[3] / 255.0, d = 0;
                for (int k = 0; k < 3; k++) { int e = p[k] - q[k]; d += e * e; if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; if (abs(e) > off) off = abs(e); }
                bc += s * d; bn += s * 3; ba += (p[3] - q[3]) * (p[3] - q[3]);
                if (!p[3] && q[3]) lost++;
                visible += p[3] == 255; points++;
            }
            cs += bc; cn += bn; as += ba;
            const uint8_t* block_at = at + ((size_t)by * bw + bx) * 16;
            int mode = 0;
            while (mode < 8 && !(block_at[0] >> mode & 1)) mode++;
            if (m == 0) {
                used[mode]++;
                if (visible == 16 && hi[0] < 80 && hi[1] < 80 && hi[2] < 80 && hi[0] - lo[0] < 10 && hi[1] - lo[1] < 10 && hi[2] - lo[2] < 10) { dark++; dark_off[off > 3 ? 3 : off]++; }
            }
            spot s = { (float)(bc + ba), (float)sqrt(bn > 0 ? bc / bn : 0), (float)sqrt(ba / (points ? points : 1)), m, bx * 4, by * 4, mode };
            if (m < 3 && s.err > worst[19].err) { int k = 19; while (k > 0 && worst[k - 1].err < s.err) { worst[k] = worst[k - 1]; k--; } worst[k] = s; }
        }
        if (m < 3) printf("level %d  %4dx%-4d  colour %.2f dB  alpha %.2f dB\n", m, a->w, a->h, db(cs, cn), db(as, (double)a->w * a->h));
        at += level_bytes(a->w, a->h);
        free(b.px);
    }
    printf("modes 0-7:"); for (int i = 0; i < 8; i++) printf(" %ld", used[i]);
    printf("\ninvisible points that became visible: %ld\n", lost);
    printf("smooth dark blocks (opaque, all below 80, less than 10 apart): %ld, the largest error in them 0: %ld, 1: %ld, 2: %ld, 3 and more: %ld\n", dark, dark_off[0], dark_off[1], dark_off[2], dark_off[3]);
    for (int i = 0; i < 20; i++) printf("worst %2d  level %d  at %4d,%-4d  colour off by %.1f  alpha by %.1f  mode %d\n", i + 1, worst[i].level, worst[i].x, worst[i].y, worst[i].colour, worst[i].alpha, worst[i].mode);
}

static double seconds(void) { struct timespec t; timespec_get(&t, TIME_UTC); return t.tv_sec + t.tv_nsec * 1e-9; }

int main(int argc, char** argv)
{
    tables();
    if (argc == 4 && !strcmp(argv[1], "--check")) {
        chain c;
        int w, h, n;
        uint8_t* d = read_dds(argv[3], &w, &h, &n);
        if (!d || !open_png(argv[2], &c)) return 1;
        if (w != c.l[0].w || h != c.l[0].h || n != c.n) { fprintf(stderr, "another size than the picture\n"); return 1; }
        judge(&c, d + HEAD);
        return 0;
    }
    if (argc == 5 && !strcmp(argv[1], "--decode")) {
        int w, h, n, m = atoi(argv[3]);
        uint8_t* d = read_dds(argv[2], &w, &h, &n);
        if (!d || m < 0 || m >= n) return 1;
        const uint8_t* at = d + HEAD;
        for (int i = 0; i < m; i++) { at += level_bytes(w, h); w = w > 1 ? w / 2 : 1; h = h > 1 ? h / 2 : 1; }
        picture p = decode_level(at, w, h);
        return !stbi_write_png(argv[4], w, h, 4, p.px, w * 4);
    }
    if (argc == 5 && !strcmp(argv[1], "--levels")) {
        chain c;
        int m = atoi(argv[3]);
        if (!open_png(argv[2], &c) || m < 0 || m >= c.n) return 1;
        return !stbi_write_png(argv[4], c.l[m].w, c.l[m].h, 4, c.l[m].px, c.l[m].w * 4);
    }
    if (argc == 4 && !strcmp(argv[1], "--every")) {
        static uint8_t d[64 * 128 * 16];      /* 512 x 256 points: 1,024 blocks of each mode */
        uint32_t s = 2463534242u;
        for (size_t i = 0; i < sizeof d; i++) { s ^= s << 13; s ^= s >> 17; s ^= s << 5; d[i] = (uint8_t)(s >> 24); }
        for (size_t i = 0; i < sizeof d / 16; i++) { int m = (int)(i % 8); d[i * 16] = (uint8_t)((d[i * 16] & ~((2 << m) - 1)) | 1 << m); }
        picture p = decode_level(d, 512, 256);
        return !(write_dds(argv[2], 512, 256, 1, d, sizeof d, NULL) && stbi_write_png(argv[3], 512, 256, 4, p.px, 512 * 4));
    }
    int threads = 4;
    if (argc == 5 && !strcmp(argv[3], "--threads")) { threads = atoi(argv[4]); argc = 3; }
    if (argc != 3 || argv[1][0] == '-') { fprintf(stderr, "bc7 in.png out.dds [--threads N]  |  --check in.png in.dds  |  --decode in.dds LEVEL out.png  |  --levels in.png LEVEL out.png  |  --every out.dds out.png\n"); return 2; }
    if (threads < 1) threads = 1;
    if (threads > 4) threads = 4;
    chain c;
    if (!open_png(argv[1], &c)) return 1;
    size_t bytes = 0;
    for (int m = 0; m < c.n; m++) bytes += level_bytes(c.l[m].w, c.l[m].h);
    uint8_t* out = malloc(bytes);
    double began = seconds();
    uint8_t* at = out;
    for (int m = 0; m < c.n; m++) { encode_level(&c.l[m], at, threads); at += level_bytes(c.l[m].w, c.l[m].h); }
    printf("%s: %dx%d, %d levels, %.1f MB instead of %.1f, %.0f s with %d threads\n", argv[2], c.l[0].w, c.l[0].h, c.n, bytes / 1048576.0, bytes * 4 / 1048576.0, seconds() - began, threads);
    if (!write_dds(argv[2], c.l[0].w, c.l[0].h, c.n, out, bytes, argv[1])) return 1;
    judge(&c, out);
    return 0;
}
