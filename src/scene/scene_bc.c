/* scene_bc.c — block compression of the scene's material textures on the CPU.
 *
 * BC1: a range fit (the block's colours projected on their principal axis, the extremes as endpoints) followed by two
 * least-squares endpoint refinements against the chosen indices. Base colour blocks with a transparent texel (alpha
 * < 128) use the 3-colour mode with punch-through alpha. BC4/BC5: min/max endpoints in the 8-level mode with the same
 * least-squares refinement per channel. Mips are built from the RGBA source (base colour in linear light), so every
 * level is encoded from real pixels, never from decoded blocks. */
#include "scene_bc.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <pthread.h>
#include <unistd.h>
#include <time.h>
#endif

/* ------------------------------------------------------------------ sizes */

uint32_t scene_bc_block_bytes(int kind) { return kind == SCENE_BC_NORMAL ? 16u : 8u; }

uint32_t scene_bc_mip_count(uint32_t size)
{
    uint32_t n = 1;
    while (size > 1) { size >>= 1; n++; }
    return n;
}

size_t scene_bc_mip_bytes(int kind, uint32_t size, uint32_t mip)
{
    uint32_t s = size >> mip;
    if (!s) s = 1;
    uint32_t blocks = (s + 3) / 4;
    return (size_t)blocks * blocks * scene_bc_block_bytes(kind);
}

size_t scene_bc_chain_bytes(int kind, uint32_t size)
{
    size_t total = 0;
    for (uint32_t m = 0, n = scene_bc_mip_count(size); m < n; m++) total += scene_bc_mip_bytes(kind, size, m);
    return total;
}

/* ------------------------------------------------------------------ sRGB tables */

static float    g_srgb_to_lin[256];
static uint8_t  g_lin_to_srgb[4096];
static volatile int g_lut_ready;

static void lut_init(void)
{
    if (g_lut_ready) return;
    for (int i = 0; i < 256; i++) {
        float c = (float)i / 255.0f;
        g_srgb_to_lin[i] = c <= 0.04045f ? c / 12.92f : powf((c + 0.055f) / 1.055f, 2.4f);
    }
    for (int j = 0; j < 4096; j++) {
        float l = ((float)j + 0.5f) / 4096.0f;
        float s = l <= 0.0031308f ? l * 12.92f : 1.055f * powf(l, 1.0f / 2.4f) - 0.055f;
        int v = (int)(s * 255.0f + 0.5f);
        g_lin_to_srgb[j] = (uint8_t)(v < 0 ? 0 : v > 255 ? 255 : v);
    }
    g_lut_ready = 1;
}

/* ------------------------------------------------------------------ resampling + mips */

uint8_t* scene_bc_resample_rgba(const uint8_t* src, int w, int h, uint32_t N)
{
    uint8_t* dst = malloc((size_t)N * N * 4);
    if (!dst) return NULL;
    /* box filter when shrinking, bilinear when growing. Row 0 = top of the file, so uv (0,0) is the top-left
       corner (glTF convention). */
    for (uint32_t y = 0; y < N; y++) {
        float sy0 = (float)y * h / N, sy1 = (float)(y + 1) * h / N;
        for (uint32_t x = 0; x < N; x++) {
            float sx0 = (float)x * w / N, sx1 = (float)(x + 1) * w / N;
            float acc[4] = { 0, 0, 0, 0 };
            int ix0 = (int)sx0, ix1 = (int)ceilf(sx1), iy0 = (int)sy0, iy1 = (int)ceilf(sy1);
            if (ix1 - ix0 <= 1 && iy1 - iy0 <= 1) {
                /* bilinear */
                float fx = ((float)x + 0.5f) * w / N - 0.5f, fy = ((float)y + 0.5f) * h / N - 0.5f;
                int x0 = (int)floorf(fx), y0 = (int)floorf(fy);
                float tx = fx - x0, ty = fy - y0;
                for (int k = 0; k < 4; k++) {
                    int xa = x0 < 0 ? 0 : x0 >= w ? w - 1 : x0, xb = x0 + 1 >= w ? w - 1 : x0 + 1 < 0 ? 0 : x0 + 1;
                    int ya = y0 < 0 ? 0 : y0 >= h ? h - 1 : y0, yb = y0 + 1 >= h ? h - 1 : y0 + 1 < 0 ? 0 : y0 + 1;
                    float a = src[((size_t)ya * w + xa) * 4 + k], bb = src[((size_t)ya * w + xb) * 4 + k];
                    float c = src[((size_t)yb * w + xa) * 4 + k], d = src[((size_t)yb * w + xb) * 4 + k];
                    acc[k] = (a + (bb - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
                }
            } else {
                int n = 0;
                for (int yy = iy0; yy < iy1 && yy < h; yy++)
                    for (int xx = ix0; xx < ix1 && xx < w; xx++) {
                        for (int k = 0; k < 4; k++) acc[k] += src[((size_t)yy * w + xx) * 4 + k];
                        n++;
                    }
                if (n) for (int k = 0; k < 4; k++) acc[k] /= (float)n;
            }
            for (int k = 0; k < 4; k++) dst[((size_t)y * N + x) * 4 + k] = (uint8_t)(acc[k] + 0.5f);
        }
    }
    return dst;
}

/* the next level of an n x n RGBA8 image (n even): 2x2 box, base colour in linear light */
static void downsample(int kind, const uint8_t* src, uint32_t n, uint8_t* dst)
{
    uint32_t h = n / 2;
    for (uint32_t y = 0; y < h; y++) {
        const uint8_t* r0 = src + (size_t)(2 * y) * n * 4;
        const uint8_t* r1 = r0 + (size_t)n * 4;
        uint8_t* d = dst + (size_t)y * h * 4;
        for (uint32_t x = 0; x < h; x++, r0 += 8, r1 += 8, d += 4) {
            if (kind == SCENE_BC_COLOR) {
                for (int k = 0; k < 3; k++) {
                    float l = (g_srgb_to_lin[r0[k]] + g_srgb_to_lin[r0[4 + k]] + g_srgb_to_lin[r1[k]] + g_srgb_to_lin[r1[4 + k]]) * 0.25f;
                    int j = (int)(l * 4096.0f);
                    d[k] = g_lin_to_srgb[j < 0 ? 0 : j > 4095 ? 4095 : j];
                }
                d[3] = (uint8_t)(((uint32_t)r0[3] + r0[7] + r1[3] + r1[7] + 2) >> 2);
            } else {
                for (int k = 0; k < 4; k++) d[k] = (uint8_t)(((uint32_t)r0[k] + r0[4 + k] + r1[k] + r1[4 + k] + 2) >> 2);
            }
        }
    }
}

/* ------------------------------------------------------------------ BC1 */

static inline uint16_t pack565(const float* c)
{
    int r = (int)(c[0] * (31.0f / 255.0f) + 0.5f), g = (int)(c[1] * (63.0f / 255.0f) + 0.5f), b = (int)(c[2] * (31.0f / 255.0f) + 0.5f);
    r = r < 0 ? 0 : r > 31 ? 31 : r;
    g = g < 0 ? 0 : g > 63 ? 63 : g;
    b = b < 0 ? 0 : b > 31 ? 31 : b;
    return (uint16_t)((r << 11) | (g << 5) | b);
}

static inline void unpack565(uint16_t c, float* out)
{
    int r = c >> 11, g = (c >> 5) & 63, b = c & 31;
    out[0] = (float)((r << 3) | (r >> 2));
    out[1] = (float)((g << 2) | (g >> 4));
    out[2] = (float)((b << 3) | (b >> 2));
}

static inline float dist2(const float* a, const float* b)
{
    float dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
    return dr * dr + dg * dg + db * db;
}

/* indices + error of the block against the palette of (c0, c1); palette_n = 4 (opaque) or 3 (punch-through) */
static float bc1_fit(const float px[16][4], const bool* opaque, uint16_t c0, uint16_t c1, int palette_n, uint8_t* idx)
{
    float p0[3], p1[3], pal[4][3];
    unpack565(c0, p0);
    unpack565(c1, p1);
    memcpy(pal[0], p0, sizeof p0);
    memcpy(pal[1], p1, sizeof p1);
    if (palette_n == 4) {
        for (int k = 0; k < 3; k++) { pal[2][k] = (2.0f * p0[k] + p1[k]) / 3.0f; pal[3][k] = (p0[k] + 2.0f * p1[k]) / 3.0f; }
    } else {
        for (int k = 0; k < 3; k++) pal[2][k] = (p0[k] + p1[k]) * 0.5f;
    }
    float err = 0;
    for (int i = 0; i < 16; i++) {
        if (!opaque[i]) { idx[i] = 3; continue; }
        float best = dist2(px[i], pal[0]);
        int bi = 0;
        for (int j = 1; j < palette_n; j++) {
            float d = dist2(px[i], pal[j]);
            if (d < best) { best = d; bi = j; }
        }
        idx[i] = (uint8_t)bi;
        err += best;
    }
    return err;
}

static void bc1_encode_block(const float px[16][4], bool alpha_mode, uint8_t* out)
{
    bool opaque[16];
    int n = 0;
    for (int i = 0; i < 16; i++) { opaque[i] = !alpha_mode || px[i][3] >= 128.0f; n += opaque[i]; }
    if (n == 0) {
        /* every texel transparent: 3-colour mode (c0 <= c1), index 3 everywhere */
        out[0] = out[1] = out[2] = out[3] = 0;
        out[4] = out[5] = out[6] = out[7] = 0xff;
        return;
    }
    const int palette_n = n == 16 ? 4 : 3;
    /* principal axis of the opaque colours */
    float mean[3] = { 0, 0, 0 };
    for (int i = 0; i < 16; i++) if (opaque[i]) for (int k = 0; k < 3; k++) mean[k] += px[i][k];
    for (int k = 0; k < 3; k++) mean[k] /= (float)n;
    float cov[6] = { 0, 0, 0, 0, 0, 0 };   /* rr rg rb gg gb bb */
    for (int i = 0; i < 16; i++) {
        if (!opaque[i]) continue;
        float r = px[i][0] - mean[0], g = px[i][1] - mean[1], b = px[i][2] - mean[2];
        cov[0] += r * r; cov[1] += r * g; cov[2] += r * b; cov[3] += g * g; cov[4] += g * b; cov[5] += b * b;
    }
    float axis[3] = { 1.0f, 1.0f, 1.0f };
    for (int it = 0; it < 8; it++) {
        float r = cov[0] * axis[0] + cov[1] * axis[1] + cov[2] * axis[2];
        float g = cov[1] * axis[0] + cov[3] * axis[1] + cov[4] * axis[2];
        float b = cov[2] * axis[0] + cov[4] * axis[1] + cov[5] * axis[2];
        float m = fabsf(r) > fabsf(g) ? fabsf(r) : fabsf(g);
        if (fabsf(b) > m) m = fabsf(b);
        if (m < 1e-6f) break;
        axis[0] = r / m; axis[1] = g / m; axis[2] = b / m;
    }
    float len = sqrtf(axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2]);
    if (len < 1e-6f) { axis[0] = axis[1] = axis[2] = 0.57735f; len = 1.0f; }
    for (int k = 0; k < 3; k++) axis[k] /= len;
    float tmin = 1e30f, tmax = -1e30f;
    for (int i = 0; i < 16; i++) {
        if (!opaque[i]) continue;
        float t = (px[i][0] - mean[0]) * axis[0] + (px[i][1] - mean[1]) * axis[1] + (px[i][2] - mean[2]) * axis[2];
        if (t < tmin) tmin = t;
        if (t > tmax) tmax = t;
    }
    float e0[3], e1[3];
    for (int k = 0; k < 3; k++) {
        e0[k] = mean[k] + axis[k] * tmin;
        e1[k] = mean[k] + axis[k] * tmax;
    }
    uint16_t c0 = pack565(e0), c1 = pack565(e1);
    uint8_t idx[16], best_idx[16];
    uint16_t best_c0 = c0, best_c1 = c1;
    float best_err = 1e30f;
    static const float w4[4] = { 0.0f, 1.0f, 1.0f / 3.0f, 2.0f / 3.0f }, w3[4] = { 0.0f, 1.0f, 0.5f, 0.0f };
    const float* w = palette_n == 4 ? w4 : w3;
    for (int it = 0; it < 3; it++) {
        float err = bc1_fit(px, opaque, c0, c1, palette_n, idx);
        if (err < best_err) { best_err = err; best_c0 = c0; best_c1 = c1; memcpy(best_idx, idx, 16); }
        else break;
        if (it == 2 || err == 0.0f) break;
        /* least squares endpoints for these indices */
        float A = 0, B = 0, C = 0, r0[3] = { 0, 0, 0 }, r1[3] = { 0, 0, 0 };
        for (int i = 0; i < 16; i++) {
            if (!opaque[i]) continue;
            float wi = w[idx[i]], ui = 1.0f - wi;
            A += ui * ui; B += ui * wi; C += wi * wi;
            for (int k = 0; k < 3; k++) { r0[k] += ui * px[i][k]; r1[k] += wi * px[i][k]; }
        }
        float det = A * C - B * B;
        if (fabsf(det) < 1e-4f) break;
        for (int k = 0; k < 3; k++) {
            e0[k] = (C * r0[k] - B * r1[k]) / det;
            e1[k] = (A * r1[k] - B * r0[k]) / det;
        }
        uint16_t n0 = pack565(e0), n1 = pack565(e1);
        if (n0 == c0 && n1 == c1) break;
        c0 = n0; c1 = n1;
    }
    c0 = best_c0; c1 = best_c1;
    memcpy(idx, best_idx, 16);
    if (palette_n == 4) {
        if (c0 < c1) { uint16_t t = c0; c0 = c1; c1 = t; for (int i = 0; i < 16; i++) idx[i] ^= 1; }
        else if (c0 == c1) { for (int i = 0; i < 16; i++) idx[i] = 0; }   /* the hardware's 3-colour mode: index 3 would be transparent */
    } else {
        if (c0 > c1) { uint16_t t = c0; c0 = c1; c1 = t; for (int i = 0; i < 16; i++) if (idx[i] < 2) idx[i] ^= 1; }
    }
    out[0] = (uint8_t)(c0 & 0xff); out[1] = (uint8_t)(c0 >> 8);
    out[2] = (uint8_t)(c1 & 0xff); out[3] = (uint8_t)(c1 >> 8);
    for (int y = 0; y < 4; y++) out[4 + y] = (uint8_t)(idx[y * 4] | (idx[y * 4 + 1] << 2) | (idx[y * 4 + 2] << 4) | (idx[y * 4 + 3] << 6));
}

/* ------------------------------------------------------------------ BC4 / BC5 */

/* indices + error of 16 values against the 8-level palette of (c0 > c1) */
static float bc4_fit(const float* v, int c0, int c1, uint8_t* idx)
{
    float pal[8];
    pal[0] = (float)c0; pal[1] = (float)c1;
    for (int j = 1; j <= 6; j++) pal[1 + j] = ((float)(7 - j) * c0 + (float)j * c1) / 7.0f;
    float err = 0;
    for (int i = 0; i < 16; i++) {
        float best = fabsf(v[i] - pal[0]);
        int bi = 0;
        for (int j = 1; j < 8; j++) {
            float d = fabsf(v[i] - pal[j]);
            if (d < best) { best = d; bi = j; }
        }
        idx[i] = (uint8_t)bi;
        err += best * best;
    }
    return err;
}

static void bc4_encode_block(const float* v, uint8_t* out)
{
    float mn = v[0], mx = v[0];
    for (int i = 1; i < 16; i++) { if (v[i] < mn) mn = v[i]; if (v[i] > mx) mx = v[i]; }
    int c0 = (int)(mx + 0.5f), c1 = (int)(mn + 0.5f);
    if (c0 <= c1) {
        out[0] = out[1] = (uint8_t)c0;
        memset(out + 2, 0, 6);
        return;
    }
    /* the index weights: w = fraction of c1 */
    static const float w8[8] = { 0.0f, 1.0f, 1.0f / 7, 2.0f / 7, 3.0f / 7, 4.0f / 7, 5.0f / 7, 6.0f / 7 };
    uint8_t idx[16], best_idx[16];
    int best_c0 = c0, best_c1 = c1;
    float best_err = 1e30f;
    for (int it = 0; it < 3; it++) {
        float err = bc4_fit(v, c0, c1, idx);
        if (err < best_err) { best_err = err; best_c0 = c0; best_c1 = c1; memcpy(best_idx, idx, 16); }
        else break;
        if (it == 2 || err == 0.0f) break;
        float A = 0, B = 0, C = 0, r0 = 0, r1 = 0;
        for (int i = 0; i < 16; i++) {
            float wi = w8[idx[i]], ui = 1.0f - wi;
            A += ui * ui; B += ui * wi; C += wi * wi; r0 += ui * v[i]; r1 += wi * v[i];
        }
        float det = A * C - B * B;
        if (fabsf(det) < 1e-4f) break;
        int n0 = (int)((C * r0 - B * r1) / det + 0.5f), n1 = (int)((A * r1 - B * r0) / det + 0.5f);
        n0 = n0 < 0 ? 0 : n0 > 255 ? 255 : n0;
        n1 = n1 < 0 ? 0 : n1 > 255 ? 255 : n1;
        if (n0 <= n1 || (n0 == c0 && n1 == c1)) break;
        c0 = n0; c1 = n1;
    }
    out[0] = (uint8_t)best_c0; out[1] = (uint8_t)best_c1;
    uint64_t bits = 0;
    for (int i = 0; i < 16; i++) bits |= (uint64_t)best_idx[i] << (3 * i);
    for (int k = 0; k < 6; k++) out[2 + k] = (uint8_t)(bits >> (8 * k));
}

/* ------------------------------------------------------------------ levels + chains */

void scene_bc_encode_level(int kind, const uint8_t* rgba, uint32_t size, uint8_t* out)
{
    uint32_t blocks = (size + 3) / 4, bb = scene_bc_block_bytes(kind);
    for (uint32_t by = 0; by < blocks; by++) {
        for (uint32_t bx = 0; bx < blocks; bx++) {
            float px[16][4];
            for (uint32_t y = 0; y < 4; y++) {
                uint32_t sy = by * 4 + y; if (sy >= size) sy = size - 1;
                for (uint32_t x = 0; x < 4; x++) {
                    uint32_t sx = bx * 4 + x; if (sx >= size) sx = size - 1;
                    const uint8_t* p = rgba + ((size_t)sy * size + sx) * 4;
                    px[y * 4 + x][0] = p[0]; px[y * 4 + x][1] = p[1]; px[y * 4 + x][2] = p[2]; px[y * 4 + x][3] = p[3];
                }
            }
            uint8_t* o = out + ((size_t)by * blocks + bx) * bb;
            if (kind == SCENE_BC_NORMAL) {
                float r[16], g[16];
                for (int i = 0; i < 16; i++) { r[i] = px[i][0]; g[i] = px[i][1]; }
                bc4_encode_block(r, o);
                bc4_encode_block(g, o + 8);
            } else {
                bc1_encode_block(px, kind == SCENE_BC_COLOR, o);
            }
        }
    }
}

/* The y convention of a normal map by height integration on a <= 256-square box-filtered copy of (x, y): h_x
   integrates -(x - 128) along the rows (no convention involved), h_y integrates (y - 128) down the columns, the
   OpenGL (green up) reading. Both high-passed, their correlation's sign is the convention: > 0 OpenGL, < 0 DirectX
   (the sign checked on synthetic maps of raised bricks). 0 when the map has no say (flat x, no structure). */
static float normal_y_convention(const uint8_t* xy, int w, int h)
{
    int step = 1;
    while (w / step > 256 || h / step > 256) step *= 2;
    int sw = w / step, sh = h / step;
    if (sw < 16 || sh < 16) return 0;
    float* hx = malloc((size_t)sw * sh * sizeof(float) * 4);
    if (!hx) return 0;
    float *hy = hx + (size_t)sw * sh, *ax = hy + (size_t)sw * sh, *ay = ax + (size_t)sw * sh;
    /* box-filtered x, y (as deviations from 128) into ax, ay for the moment */
    for (int y = 0; y < sh; y++)
        for (int x = 0; x < sw; x++) {
            float sx = 0, sy = 0;
            for (int yy = 0; yy < step; yy++)
                for (int xx = 0; xx < step; xx++) {
                    const uint8_t* p = xy + (((size_t)(y * step + yy)) * w + (size_t)(x * step + xx)) * 4;
                    sx += (float)p[0] - 128.0f;
                    sy += (float)p[1] - 128.0f;
                }
            ax[y * sw + x] = sx / (float)(step * step);
            ay[y * sw + x] = sy / (float)(step * step);
        }
    for (int y = 0; y < sh; y++) { float acc = 0; for (int x = 0; x < sw; x++) { acc -= ax[y * sw + x]; hx[y * sw + x] = acc; } }
    for (int x = 0; x < sw; x++) { float acc = 0; for (int y = 0; y < sh; y++) { acc += ay[y * sw + x]; hy[y * sw + x] = acc; } }
    /* high-pass along each integration axis (a 17-sample box), then the correlation */
    const int R = 8;
    double sxy = 0, sxx = 0, syy = 0;
    for (int y = 0; y < sh; y++)
        for (int x = 0; x < sw; x++) {
            float s = 0; int n = 0;
            for (int d = -R; d <= R; d++) { int xx = x + d; if (xx >= 0 && xx < sw) { s += hx[y * sw + xx]; n++; } }
            ax[y * sw + x] = hx[y * sw + x] - s / (float)n;
            s = 0; n = 0;
            for (int d = -R; d <= R; d++) { int yy = y + d; if (yy >= 0 && yy < sh) { s += hy[yy * sw + x]; n++; } }
            ay[y * sw + x] = hy[y * sw + x] - s / (float)n;
        }
    for (int i = 0; i < sw * sh; i++) { sxy += (double)ax[i] * ay[i]; sxx += (double)ax[i] * ax[i]; syy += (double)ay[i] * ay[i]; }
    free(hx);
    return sxx > 0 && syy > 0 ? (float)(sxy / sqrt(sxx * syy)) : 0.0f;
}

/* The normal map as (x, y) in RG with y along +v (green down, the DirectX reading: the pixel programs' cotangent
   frame takes B along +v, so a green-up (OpenGL) map is flipped). Source 2 exports two families: (x, y, z) in RGB,
   and a y-only family with R ~ 0 and B constant 128 whose G is the y channel (x lost: flat). The convention is
   read from the map itself (normal_y_convention); SCENE_BC_FLIP_Y is the fallback when it has no say. */
static uint8_t* normal_xy(uint32_t flags, const uint8_t* rgba, int w, int h)
{
    size_t n = (size_t)w * h;
    uint64_t sum[3] = { 0, 0, 0 };
    uint8_t lo[3] = { 255, 255, 255 }, hi[3] = { 0, 0, 0 };
    uint32_t count = 0;
    size_t step = n > 65536 ? n / 65536 : 1;
    for (size_t i = 0; i < n; i += step, count++)
        for (int k = 0; k < 3; k++) {
            uint8_t v = rgba[i * 4 + k];
            sum[k] += v;
            if (v < lo[k]) lo[k] = v;
            if (v > hi[k]) hi[k] = v;
        }
    uint32_t mean[3] = { 0, 0, 0 };
    if (count) for (int k = 0; k < 3; k++) mean[k] = (uint32_t)(sum[k] / count);
    bool y_only = mean[0] < 12 && mean[1] >= 96 && mean[1] <= 160;
    int xs = y_only ? (hi[2] - lo[2] > 8 ? 2 : -1) : 0, ys = 1;
    uint8_t* out = malloc(n * 4);
    if (!out) return NULL;
    for (size_t i = 0; i < n; i++) {
        out[i * 4 + 0] = xs < 0 ? 128 : rgba[i * 4 + xs];
        out[i * 4 + 1] = rgba[i * 4 + ys];
        out[i * 4 + 2] = 255;
        out[i * 4 + 3] = 255;
    }
    float conv = xs < 0 ? 0.0f : normal_y_convention(out, w, h);
    bool flip = conv > 0.03f ? true : conv < -0.03f ? false : (flags & SCENE_BC_FLIP_Y) != 0;
    if (flip) for (size_t i = 0; i < n; i++) out[i * 4 + 1] = (uint8_t)(255 - out[i * 4 + 1]);
    return out;
}

bool scene_bc_encode_image(int kind, uint32_t flags, const uint8_t* rgba, int w, int h, uint32_t size, uint8_t* out)
{
    lut_init();
    uint8_t* xy = NULL;
    if (kind == SCENE_BC_NORMAL) {
        xy = normal_xy(flags, rgba, w, h);
        if (!xy) return false;
        rgba = xy;
    }
    uint8_t* level = scene_bc_resample_rgba(rgba, w, h, size);
    free(xy);
    if (!level) return false;
    uint32_t n = size;
    size_t off = 0;
    for (uint32_t m = 0, mips = scene_bc_mip_count(size); m < mips; m++) {
        scene_bc_encode_level(kind, level, n, out + off);
        off += scene_bc_mip_bytes(kind, size, m);
        if (n > 1) {
            uint8_t* next = malloc((size_t)(n / 2) * (n / 2) * 4);
            if (!next) { free(level); return false; }
            downsample(kind, level, n, next);
            free(level);
            level = next;
            n /= 2;
        }
    }
    free(level);
    return true;
}

/* ------------------------------------------------------------------ threads + time */

typedef struct pf_ctx {
    uint32_t count;
#ifdef _WIN32
    volatile LONG next;
#else
    volatile uint32_t next;
#endif
    void (*fn)(void*, uint32_t);
    void* user;
} pf_ctx;

static void pf_run(pf_ctx* c)
{
    for (;;) {
#ifdef _WIN32
        uint32_t i = (uint32_t)InterlockedIncrement(&c->next) - 1u;
#else
        uint32_t i = __atomic_fetch_add(&c->next, 1u, __ATOMIC_SEQ_CST);
#endif
        if (i >= c->count) break;
        c->fn(c->user, i);
    }
}

#ifdef _WIN32
static DWORD WINAPI pf_thread(void* p) { pf_run(p); return 0; }
#else
static void* pf_thread(void* p) { pf_run(p); return NULL; }
#endif

void scene_bc_parallel_for(uint32_t count, void (*fn)(void* user, uint32_t index), void* user)
{
    lut_init();
    if (!count) return;
    uint32_t threads;
#ifdef _WIN32
    SYSTEM_INFO si;
    GetSystemInfo(&si);
    threads = si.dwNumberOfProcessors ? si.dwNumberOfProcessors : 1;
#else
    long n = sysconf(_SC_NPROCESSORS_ONLN);
    threads = n > 0 ? (uint32_t)n : 1;
#endif
    if (threads > 32) threads = 32;
    if (threads > count) threads = count;
    pf_ctx c = { count, 0, fn, user };
    uint32_t spawned = 0;
#ifdef _WIN32
    HANDLE h[32];
    for (uint32_t t = 1; t < threads; t++) {
        h[spawned] = CreateThread(NULL, 0, pf_thread, &c, 0, NULL);
        if (h[spawned]) spawned++;
    }
    pf_run(&c);
    if (spawned) WaitForMultipleObjects((DWORD)spawned, h, TRUE, INFINITE);
    for (uint32_t t = 0; t < spawned; t++) CloseHandle(h[t]);
#else
    pthread_t h[32];
    for (uint32_t t = 1; t < threads; t++)
        if (pthread_create(&h[spawned], NULL, pf_thread, &c) == 0) spawned++;
    pf_run(&c);
    for (uint32_t t = 0; t < spawned; t++) pthread_join(h[t], NULL);
#endif
}

double scene_bc_now_ms(void)
{
#ifdef _WIN32
    LARGE_INTEGER f, t;
    QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart * 1000.0 / (double)f.QuadPart;
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1e6;
#endif
}
