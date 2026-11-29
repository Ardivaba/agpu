/* texfmt.c — texture formats a device may not sample. Phones (Adreno, Mali, PowerVR; Apple GPUs before the A14 class
 * in MoltenVK) have no BC (DXT) sampling: there the runtime keeps every BC path as it is (the encoders, the on-disk
 * caches, the shipped files) and decodes the blocks to plain texels on the way to the GPU, so a game looks the same
 * everywhere (the BC quality included) at 4 (BC5: 2) bytes per texel instead of 0.5 / 1. See docs/mobile.md. */
#include "core.h"

#include <string.h>

static void rgb565(uint16_t c, int* r, int* g, int* b)
{
    *r = ((c >> 11) & 31) * 255 / 31;
    *g = ((c >> 5) & 63) * 255 / 63;
    *b = (c & 31) * 255 / 31;
}

/* one BC1 block into 16 RGBA8 texels (row-major 4x4) */
static void bc1_block(const uint8_t* b, uint8_t out[64])
{
    uint16_t c0 = (uint16_t)(b[0] | (b[1] << 8)), c1 = (uint16_t)(b[2] | (b[3] << 8));
    int p[4][4];
    rgb565(c0, &p[0][0], &p[0][1], &p[0][2]);
    rgb565(c1, &p[1][0], &p[1][1], &p[1][2]);
    p[0][3] = p[1][3] = 255;
    if (c0 > c1) {
        for (int k = 0; k < 3; k++) { p[2][k] = (2 * p[0][k] + p[1][k] + 1) / 3; p[3][k] = (p[0][k] + 2 * p[1][k] + 1) / 3; }
        p[2][3] = p[3][3] = 255;
    } else {
        for (int k = 0; k < 3; k++) { p[2][k] = (p[0][k] + p[1][k]) / 2; p[3][k] = 0; }
        p[2][3] = 255; p[3][3] = 0;   /* punch-through alpha */
    }
    uint32_t idx = (uint32_t)b[4] | ((uint32_t)b[5] << 8) | ((uint32_t)b[6] << 16) | ((uint32_t)b[7] << 24);
    for (int i = 0; i < 16; i++) {
        const int* c = p[(idx >> (2 * i)) & 3];
        for (int k = 0; k < 4; k++) out[i * 4 + k] = (uint8_t)c[k];
    }
}

/* one BC4 (unorm) channel block into 16 bytes */
static void bc4_block(const uint8_t* b, uint8_t out[16])
{
    int a0 = b[0], a1 = b[1], p[8];
    p[0] = a0; p[1] = a1;
    if (a0 > a1) for (int i = 1; i < 7; i++) p[i + 1] = ((7 - i) * a0 + i * a1 + 3) / 7;
    else { for (int i = 1; i < 5; i++) p[i + 1] = ((5 - i) * a0 + i * a1 + 2) / 5; p[6] = 0; p[7] = 255; }
    uint64_t bits = 0;
    for (int i = 0; i < 6; i++) bits |= (uint64_t)b[2 + i] << (8 * i);
    for (int i = 0; i < 16; i++) out[i] = (uint8_t)p[(bits >> (3 * i)) & 7];
}

bool sg_format_is_bc(VkFormat f)
{
    return f >= VK_FORMAT_BC1_RGB_UNORM_BLOCK && f <= VK_FORMAT_BC7_SRGB_BLOCK;
}

VkFormat sg_bc_fallback_format(VkFormat f)
{
    switch (f) {
    case VK_FORMAT_BC1_RGB_SRGB_BLOCK: case VK_FORMAT_BC1_RGBA_SRGB_BLOCK: return VK_FORMAT_R8G8B8A8_SRGB;
    case VK_FORMAT_BC5_UNORM_BLOCK: return VK_FORMAT_R8G8_UNORM;
    case VK_FORMAT_BC4_UNORM_BLOCK: return VK_FORMAT_R8_UNORM;
    default: return VK_FORMAT_R8G8B8A8_UNORM;
    }
}

uint32_t sg_bc_fallback_texel_bytes(VkFormat f)
{
    VkFormat o = sg_bc_fallback_format(f);
    return o == VK_FORMAT_R8G8_UNORM ? 2 : o == VK_FORMAT_R8_UNORM ? 1 : 4;
}

bool sg_bc_decode(VkFormat f, const void* blocks, uint32_t w, uint32_t h, void* out)
{
    const uint8_t* src = blocks;
    uint8_t* dst = out;
    const uint32_t bw = (w + 3) / 4, bh = (h + 3) / 4, tb = sg_bc_fallback_texel_bytes(f);
    for (uint32_t by = 0; by < bh; by++)
        for (uint32_t bx = 0; bx < bw; bx++) {
            uint8_t px[64];   /* 16 texels of up to 4 bytes */
            switch (f) {
            case VK_FORMAT_BC1_RGB_UNORM_BLOCK: case VK_FORMAT_BC1_RGB_SRGB_BLOCK:
                bc1_block(src, px);
                for (int i = 0; i < 16; i++) px[i * 4 + 3] = 255;   /* BC1 RGB: no alpha */
                src += 8; break;
            case VK_FORMAT_BC1_RGBA_UNORM_BLOCK: case VK_FORMAT_BC1_RGBA_SRGB_BLOCK:
                bc1_block(src, px); src += 8; break;
            case VK_FORMAT_BC4_UNORM_BLOCK:
                bc4_block(src, px); src += 8; break;
            case VK_FORMAT_BC5_UNORM_BLOCK: {
                uint8_t r[16], g[16];
                bc4_block(src, r); bc4_block(src + 8, g);
                for (int i = 0; i < 16; i++) { px[i * 2] = r[i]; px[i * 2 + 1] = g[i]; }
                src += 16; break;
            }
            default: return false;   /* BC2/3/6/7 are not made by the runtime */
            }
            for (uint32_t y = 0; y < 4; y++) {
                uint32_t ty = by * 4 + y;
                if (ty >= h) break;
                for (uint32_t x = 0; x < 4; x++) {
                    uint32_t tx = bx * 4 + x;
                    if (tx >= w) break;
                    memcpy(dst + ((size_t)ty * w + tx) * tb, px + (y * 4 + x) * tb, tb);
                }
            }
        }
    return true;
}

bool sg_bc_supported(sg_context* ctx) { return ctx && ctx->core->bc_textures; }

/* ------------------------------------------------------------------ BC1 -> ASTC 4x4 (phones with ASTC, no BC)
 * Both formats are 4x4 blocks, so the conversion is block for block and cheap enough to run at upload, on the phone, from
 * the same BC caches every platform has: no export step, no second cache. A BC1 block is two 5:6:5 colours and a
 * 2-bit index per texel; an ASTC block with one partition, LDR RGB direct endpoints (CEM 8) at 8 bits and a 4x4 grid of
 * 2-bit weights says the same thing: ASTC's weights 0, 21, 43, 64 (of 64) are BC1's 0, 1/3, 2/3, 1 to within half a
 * percent. Each texel takes the weight nearest its decoded colour, so every BC1 mode is covered. A block with
 * transparent texels (BC1 punch-through alpha) uses two weight planes (alpha the second, CEM 12 RGBA endpoints) at
 * 1 bit each: alpha stays exact, the colour snaps to the nearer endpoint. Bit layout: Khronos Data Format spec, ASTC. */

static void put_bits(uint8_t b[16], uint32_t at, uint32_t n, uint32_t v)
{
    for (uint32_t i = 0; i < n; i++) if ((v >> i) & 1u) b[(at + i) >> 3] |= (uint8_t)(1u << ((at + i) & 7));
}

static void astc_from_texels(const uint8_t px[64], const int e[2][3], uint8_t out[16])
{
    memset(out, 0, 16);
    bool punch = false;
    for (int i = 0; i < 16; i++) if (px[i * 4 + 3] < 128) punch = true;
    int c0[3] = { e[0][0], e[0][1], e[0][2] }, c1[3] = { e[1][0], e[1][1], e[1][2] };
    /* the decoder swaps (and blue-contracts) endpoints whose second colour sums lower: order them */
    bool swap = c1[0] + c1[1] + c1[2] < c0[0] + c0[1] + c0[2];
    if (swap) for (int k = 0; k < 3; k++) { int t = c0[k]; c0[k] = c1[k]; c1[k] = t; }
    if (!punch) {
        /* block mode: 4x4 grid, 2-bit weights (R = 4, H = 0), one plane: bits R1 (0) = 0, R2 (1) = 1, R0 (4) = 0, A (6:5) = 2 */
        put_bits(out, 0, 11, 0x042);
        put_bits(out, 11, 2, 0);       /* one partition */
        put_bits(out, 13, 4, 8);       /* CEM 8: LDR RGB direct */
        const int v[6] = { c0[0], c1[0], c0[1], c1[1], c0[2], c1[2] };
        for (int k = 0; k < 6; k++) put_bits(out, 17 + 8 * k, 8, (uint32_t)v[k]);
        static const int w64[4] = { 0, 21, 43, 64 };
        for (int t = 0; t < 16; t++) {
            int best = 0, best_err = 1 << 30;
            for (int q = 0; q < 4; q++) {
                int err = 0;
                for (int k = 0; k < 3; k++) { int c = (c0[k] * (64 - w64[q]) + c1[k] * w64[q] + 32) >> 6, d = c - px[t * 4 + k]; err += d * d; }
                if (err < best_err) { best_err = err; best = q; }
            }
            /* weights from the top of the block down, each value's low bit first */
            put_bits(out, 127 - 2 * t, 1, (uint32_t)best & 1u);
            put_bits(out, 126 - 2 * t, 1, (uint32_t)best >> 1);
        }
    } else {
        /* dual plane, 4x4 grid, 1-bit weights (R = 2, H = 0): R1 (0) = 1, R2 (1) = 0, A (6:5) = 2, D (10) = 1 */
        put_bits(out, 0, 11, 0x441);
        put_bits(out, 11, 2, 0);
        put_bits(out, 13, 4, 12);      /* CEM 12: LDR RGBA direct */
        const int v[8] = { c0[0], c1[0], c0[1], c1[1], c0[2], c1[2], 0, 255 };
        for (int k = 0; k < 8; k++) put_bits(out, 17 + 8 * k, 8, (uint32_t)v[k]);
        put_bits(out, 94, 2, 3);       /* colour component selector: the second plane is alpha (just below the weights) */
        for (int t = 0; t < 16; t++) {
            int d0 = 0, d1 = 0;
            for (int k = 0; k < 3; k++) { int a = c0[k] - px[t * 4 + k], b = c1[k] - px[t * 4 + k]; d0 += a * a; d1 += b * b; }
            put_bits(out, 127 - 2 * t, 1, d1 < d0 ? 1u : 0u);              /* plane 1: colour */
            put_bits(out, 126 - 2 * t, 1, px[t * 4 + 3] >= 128 ? 1u : 0u);  /* plane 2: alpha */
        }
    }
}

bool sg_bc1_to_astc(const void* blocks, uint32_t w, uint32_t h, void* out)
{
    const uint8_t* src = blocks;
    uint8_t* dst = out;
    const uint32_t n = ((w + 3) / 4) * ((h + 3) / 4);
    for (uint32_t i = 0; i < n; i++, src += 8, dst += 16) {
        uint8_t px[64];
        bc1_block(src, px);
        uint16_t c0 = (uint16_t)(src[0] | (src[1] << 8)), c1 = (uint16_t)(src[2] | (src[3] << 8));
        int e[2][3];
        rgb565(c0, &e[0][0], &e[0][1], &e[0][2]);
        rgb565(c1, &e[1][0], &e[1][1], &e[1][2]);
        astc_from_texels(px, (const int (*)[3])e, dst);
    }
    return true;
}

VkFormat sg_bc_astc_format(VkFormat f)
{
    switch (f) {
    case VK_FORMAT_BC1_RGB_SRGB_BLOCK: case VK_FORMAT_BC1_RGBA_SRGB_BLOCK: return VK_FORMAT_ASTC_4x4_SRGB_BLOCK;
    case VK_FORMAT_BC1_RGB_UNORM_BLOCK: case VK_FORMAT_BC1_RGBA_UNORM_BLOCK: return VK_FORMAT_ASTC_4x4_UNORM_BLOCK;
    default: return VK_FORMAT_UNDEFINED;   /* BC4/BC5 (normal maps): decoded instead */
    }
}

bool sg_astc_supported(sg_context* ctx) { return ctx && ctx->core->astc_textures; }
