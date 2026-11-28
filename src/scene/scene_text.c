/* Text with the built-in font (sg_game_set_overlay_text): Roboto, embedded (scene_font.gen.h), turned into a signed
   distance field atlas with stb_truetype the first time any text is drawn (once per process; every scene uploads the
   same pixels). Labels are laid out here on the CPU - they're editor overlays and change with the camera anyway - as
   glyph records in the overlay vertex buffer, after the overlay's own vertices, and drawn by overlay.vert/.frag as
   primitive 3: four 16-byte records per glyph,
     r0  anchor (world, internal space; or view pixels)     colour
     r1  glyph corner offset (pixels, or a world vector)    uv0 (unorm16 x2)
     r2  right edge (pixels, or a world vector)             uv1 (unorm16 x2)
     r3  down edge (pixels, or a world vector)              outline colour
   The SDF gives sharp edges at any size and the outline for free; bold is the same field with the edge moved out. */
#include "scene_internal.h"
#include "stb_truetype.h"
#include "scene_font.gen.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define FONT_EM      40.0f   /* glyphs are rendered into the atlas at this em size (pixels) */
#define FONT_PAD     6       /* distance field spread, atlas texels on each side of the outline */
#define FONT_ONEDGE  128
#define FONT_ATLAS_W 1024u
#define FONT_DIST_SCALE ((float)FONT_ONEDGE / (float)FONT_PAD)   /* field value per texel of distance (0..255) */

typedef struct font_glyph {
    uint32_t cp;
    int      index;                 /* stb glyph index (kerning) */
    float    adv;                   /* em pixels */
    float    x0, y0, x1, y1;        /* bitmap box relative to the pen on the baseline, y down, em pixels */
    uint32_t uv0, uv1;              /* unorm16 x2 */
} font_glyph;

static struct {
    int            state;           /* 0 not built yet, 1 built, -1 failed */
    stbtt_fontinfo info;
    float          scale, ascent, descent, gap;   /* em pixels (descent positive) */
    uint32_t       w, h;
    uint8_t*       pixels;
    font_glyph*    glyphs;          /* sorted by codepoint */
    uint32_t       count;
} g_font;

/* beyond ASCII and Latin-1: dashes, quotes, bullet, ellipsis, euro, arrows, minus, trademark, replacement */
static const uint32_t k_extra[] = { 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2026, 0x20AC,
                                    0x2190, 0x2191, 0x2192, 0x2193, 0x2212, 0x2122, 0xFFFD };

static uint32_t pack_unorm16x2(float a, float b)
{
    uint32_t x = (uint32_t)lroundf(fminf(fmaxf(a, 0.0f), 1.0f) * 65535.0f);
    uint32_t y = (uint32_t)lroundf(fminf(fmaxf(b, 0.0f), 1.0f) * 65535.0f);
    return x | (y << 16);
}

static bool font_build(sg_context* ctx)
{
    if (g_font.state) return g_font.state > 0;
    g_font.state = -1;
    double t0 = sg_time_seconds();

    if (!stbtt_InitFont(&g_font.info, g_scene_font, stbtt_GetFontOffsetForIndex(g_scene_font, 0))) {
        sg_log(ctx, SG_LOG_WARN, "text: the built-in font didn't load");
        return false;
    }
    stbtt_fontinfo* f = &g_font.info;
    g_font.scale = stbtt_ScaleForMappingEmToPixels(f, FONT_EM);
    int asc, desc, gap;
    stbtt_GetFontVMetrics(f, &asc, &desc, &gap);
    g_font.ascent = (float)asc * g_font.scale;
    g_font.descent = (float)-desc * g_font.scale;
    g_font.gap = (float)gap * g_font.scale;

    uint32_t cps[95 + 96 + sizeof k_extra / sizeof k_extra[0]], n = 0;
    for (uint32_t c = 32; c < 127; c++) cps[n++] = c;
    for (uint32_t c = 160; c < 256; c++) cps[n++] = c;
    for (size_t i = 0; i < sizeof k_extra / sizeof k_extra[0]; i++) cps[n++] = k_extra[i];

    font_glyph* glyphs = calloc(n, sizeof *glyphs);
    uint8_t** bitmaps = calloc(n, sizeof *bitmaps);
    int* bw = calloc(n, sizeof *bw);
    int* bh = calloc(n, sizeof *bh);
    int* px = calloc(n, sizeof *px);
    int* py = calloc(n, sizeof *py);
    if (!glyphs || !bitmaps || !bw || !bh || !px || !py) goto fail;

    /* render, then shelf-pack (1 texel gap) */
    uint32_t count = 0, x = 0, y = 0, row = 0;
    for (uint32_t i = 0; i < n; i++) {
        int index = stbtt_FindGlyphIndex(f, (int)cps[i]);
        if (!index && cps[i] != 32) continue;
        font_glyph* g = &glyphs[count];
        g->cp = cps[i];
        g->index = index;
        int adv, lsb;
        stbtt_GetGlyphHMetrics(f, index, &adv, &lsb);
        g->adv = (float)adv * g_font.scale;
        int w = 0, h = 0, xo = 0, yo = 0;
        uint8_t* bmp = stbtt_GetGlyphSDF(f, g_font.scale, index, FONT_PAD, FONT_ONEDGE, FONT_DIST_SCALE, &w, &h, &xo, &yo);
        if (bmp && w > 0 && h > 0) {
            if (x + (uint32_t)w + 1 > FONT_ATLAS_W) { x = 0; y += row + 1; row = 0; }
            bitmaps[count] = bmp; bw[count] = w; bh[count] = h; px[count] = (int)x; py[count] = (int)y;
            g->x0 = (float)xo; g->y0 = (float)yo; g->x1 = (float)(xo + w); g->y1 = (float)(yo + h);
            x += (uint32_t)w + 1;
            if ((uint32_t)h > row) row = (uint32_t)h;
        } else if (bmp) {
            stbtt_FreeSDF(bmp, NULL);
        }
        count++;
    }
    uint32_t height = 64;
    while (height < y + row + 1) height *= 2;

    uint8_t* pixels = calloc((size_t)FONT_ATLAS_W * height, 1);
    if (!pixels) goto fail;
    for (uint32_t i = 0; i < count; i++) {
        if (!bitmaps[i]) continue;
        for (int r = 0; r < bh[i]; r++) memcpy(pixels + (size_t)(py[i] + r) * FONT_ATLAS_W + px[i], bitmaps[i] + (size_t)r * bw[i], (size_t)bw[i]);
        glyphs[i].uv0 = pack_unorm16x2((float)px[i] / FONT_ATLAS_W, (float)py[i] / (float)height);
        glyphs[i].uv1 = pack_unorm16x2((float)(px[i] + bw[i]) / FONT_ATLAS_W, (float)(py[i] + bh[i]) / (float)height);
        stbtt_FreeSDF(bitmaps[i], NULL);
    }

    g_font.glyphs = glyphs;
    g_font.count = count;
    g_font.pixels = pixels;
    g_font.w = FONT_ATLAS_W;
    g_font.h = height;
    g_font.state = 1;
    free(bitmaps); free(bw); free(bh); free(px); free(py);
    sg_log(ctx, SG_LOG_INFO, "text: font atlas %ux%u, %u glyphs in %.0f ms", FONT_ATLAS_W, height, count, (sg_time_seconds() - t0) * 1000.0);
    return true;

fail:
    free(glyphs); free(bitmaps); free(bw); free(bh); free(px); free(py);
    sg_log(ctx, SG_LOG_WARN, "text: out of memory building the font atlas");
    return false;
}

static const font_glyph* font_glyph_get(uint32_t cp)
{
    uint32_t lo = 0, hi = g_font.count;
    while (lo < hi) {
        uint32_t mid = (lo + hi) / 2;
        if (g_font.glyphs[mid].cp < cp) lo = mid + 1;
        else hi = mid;
    }
    if (lo < g_font.count && g_font.glyphs[lo].cp == cp) return &g_font.glyphs[lo];
    if (cp < 32 || cp == 0xFFFD || cp == '?') return NULL;
    const font_glyph* r = font_glyph_get(0xFFFD);
    return r ? r : font_glyph_get('?');
}

/* next codepoint of UTF-8 text (invalid bytes become U+FFFD) */
static uint32_t utf8_next(const unsigned char** p)
{
    const unsigned char* s = *p;
    uint32_t c = *s++;
    int extra = c >= 0xF0 ? 3 : c >= 0xE0 ? 2 : c >= 0xC0 ? 1 : 0;
    if (c >= 0x80 && !extra) { *p = s; return 0xFFFD; }
    if (extra) c &= 0x3Fu >> extra;
    for (int i = 0; i < extra; i++) {
        if ((*s & 0xC0) != 0x80) { *p = s; return 0xFFFD; }
        c = (c << 6) | (*s++ & 0x3Fu);
    }
    *p = s;
    return c;
}

static float kern(const font_glyph* a, const font_glyph* b)
{
    return a && b ? (float)stbtt_GetGlyphKernAdvance(&g_font.info, a->index, b->index) * g_font.scale : 0.0f;
}

/* width of each line (em pixels) and the line count */
static uint32_t measure_lines(const char* text, float* widths, uint32_t max_lines, float* widest)
{
    uint32_t lines = 1;
    float w = 0.0f;
    *widest = 0.0f;
    const font_glyph* prev = NULL;
    const unsigned char* p = (const unsigned char*)text;
    while (*p) {
        uint32_t c = utf8_next(&p);
        if (c == '\n') {
            if (lines <= max_lines && widths) widths[lines - 1] = w;
            if (w > *widest) *widest = w;
            w = 0.0f; prev = NULL; lines++;
            continue;
        }
        if (c == '\r') continue;
        const font_glyph* g = font_glyph_get(c == '\t' ? ' ' : c);
        if (!g) continue;
        w += kern(prev, g) + g->adv * (c == '\t' ? 4.0f : 1.0f);
        prev = g;
    }
    if (lines <= max_lines && widths) widths[lines - 1] = w;
    if (w > *widest) *widest = w;
    return lines;
}

SG_API void sg_text_measure(const char* text, float font_size, float* out_width, float* out_height)
{
    float w = 0.0f, h = 0.0f;
    if (text && font_build(NULL)) {
        float k = font_size / FONT_EM, widest;
        uint32_t lines = measure_lines(text, NULL, 0, &widest);
        w = widest * k;
        h = (float)lines * (g_font.ascent + g_font.descent + g_font.gap) * k - g_font.gap * k;
    }
    if (out_width) *out_width = w;
    if (out_height) *out_height = h;
}

static bool grow(void** p, uint32_t* cap, uint32_t need, size_t elem)
{
    if (need <= *cap) return true;
    uint32_t c = *cap ? *cap : 256;
    while (c < need) c *= 2;
    void* q = realloc(*p, (size_t)c * elem);
    if (!q) return false;
    *p = q;
    *cap = c;
    return true;
}

/* lay out one item, appending glyph records; returns the number of glyphs */
static uint32_t layout_item(sg_scene* s, const scene_text_item* t)
{
    float lw[256];
    float widest;
    uint32_t lines = measure_lines(t->text, lw, 256, &widest);
    float k = t->size / FONT_EM;
    float line_h = g_font.ascent + g_font.descent + g_font.gap;
    float block_h = (float)lines * line_h - g_font.gap;
    uint32_t halign = (t->flags >> 8) & 3u, valign = (t->flags >> 10) & 3u;
    float fx = halign == 1 ? 0.5f : halign == 2 ? 1.0f : 0.0f;
    float fy = valign == 1 ? 0.5f : valign == 2 ? 1.0f : 0.0f;
    float bx = -widest * fx, by = -block_h * fy;   /* block top-left, em pixels from the anchor */
    bool world = (t->flags & SG_TEXT_WORLD_PLANE) != 0;
    float ca = cosf(t->angle * 3.14159265f / 180.0f), sa = sinf(t->angle * 3.14159265f / 180.0f);

    uint32_t emitted = 0, line = 0;
    float pen = bx + (widest - (lines ? lw[0] : 0.0f)) * fx, base = by + g_font.ascent;
    const font_glyph* prev = NULL;
    const unsigned char* p = (const unsigned char*)t->text;
    while (*p) {
        uint32_t c = utf8_next(&p);
        if (c == '\n') {
            line++;
            pen = bx + (widest - (line < 256 ? lw[line] : widest)) * fx;
            base += line_h;
            prev = NULL;
            continue;
        }
        if (c == '\r') continue;
        const font_glyph* g = font_glyph_get(c == '\t' ? ' ' : c);
        if (!g) continue;
        pen += kern(prev, g);
        prev = g;
        if (g->x1 > g->x0 && c != ' ' && c != '\t') {
            if (!grow((void**)&s->text_verts, &s->text_vcap, s->text_vcount + 4, sizeof(gpu_overlay_vertex))) break;
            /* corner and edges in em pixels (x right, y down), then to pixels / world */
            float cx = (pen + g->x0) * k + t->offset[0], cy = (base + g->y0) * k + t->offset[1];
            float ex = (g->x1 - g->x0) * k, ey = (g->y1 - g->y0) * k;
            gpu_overlay_vertex* v = s->text_verts + s->text_vcount;
            memcpy(v[0].position, t->position, 12);
            v[0].color = t->color;
            if (world) {
                for (int a = 0; a < 3; a++) {
                    v[1].position[a] = t->axis_x[a] * cx + t->axis_y[a] * cy;
                    v[2].position[a] = t->axis_x[a] * ex;
                    v[3].position[a] = t->axis_y[a] * ey;
                }
            } else {
                /* rotated clockwise on screen (y down) */
                v[1].position[0] = cx * ca - cy * sa; v[1].position[1] = cx * sa + cy * ca; v[1].position[2] = 0.0f;
                v[2].position[0] = ex * ca;           v[2].position[1] = ex * sa;           v[2].position[2] = 0.0f;
                v[3].position[0] = -ey * sa;          v[3].position[1] = ey * ca;           v[3].position[2] = 0.0f;
            }
            v[1].color = g->uv0;
            v[2].color = g->uv1;
            v[3].color = t->outline_color;
            s->text_vcount += 4;
            emitted++;
        }
        pen += g->adv * (c == '\t' ? 4.0f : 1.0f);
    }
    return emitted;
}

sg_result scene_text_set(sg_scene* s, const scene_text_item* items, uint32_t count)
{
    s->text_vcount = 0;
    s->text_bcount = 0;
    s->overlay_dirty = true;
    if (!count) return SG_OK;
    if (!font_build(s->ctx)) return sg_fail(SG_ERROR, "text: the built-in font isn't available");
    sg_result r = scene_text_font_upload(s);
    if (r) return r;

    for (uint32_t i = 0; i < count; i++) {
        const scene_text_item* t = &items[i];
        if (!t->text || !t->text[0] || !(t->size > 0.0f)) continue;
        uint32_t first = s->text_vcount;
        uint32_t glyphs = layout_item(s, t);
        if (!glyphs) continue;
        if (!grow((void**)&s->text_batches, &s->text_bcap, s->text_bcount + 1, sizeof(scene_overlay_batch))) return sg_fail(SG_ERROR, "out of memory");

        /* outline width and boldness as distance field values (one atlas texel of distance = FONT_DIST_SCALE / 255) */
        float k = t->size / FONT_EM;
        float per_texel = FONT_DIST_SCALE / 255.0f;
        float outline = t->outline > 0.0f ? fminf(t->outline / k * per_texel, 0.45f) : 0.0f;
        float weight = t->weight > 0.0f ? t->weight : 400.0f;
        float bold = fminf(fmaxf((weight - 400.0f) / 300.0f, -1.0f), 1.5f) * 0.6f * per_texel;
        s->text_batches[s->text_bcount++] = (scene_overlay_batch){
            .primitive = 3, .first = first, .count = glyphs * 4,
            .flags = t->flags & (SG_OVERLAY_ON_TOP | SG_TEXT_SCREEN | SG_TEXT_WORLD_PLANE),
            .width = bold, .bias = 0.0f, .texture = -1, .sprite_size = outline,
        };
    }
    return SG_OK;
}

sg_result scene_text_font_upload(sg_scene* s)
{
    if (s->font_ready) return SG_OK;
    if (!font_build(s->ctx)) return SG_OK;   /* keeps the 1x1 placeholder */
    sg_image img;
    sg_image_desc d = { .width = g_font.w, .height = g_font.h, .depth = 1, .mips = 0, .layers = 1,
                        .format = VK_FORMAT_R8_UNORM, .view_type = VK_IMAGE_VIEW_TYPE_2D };
    sg_result r = sg_image_create(s->ctx, &d, &img);
    if (r) return r;
    r = sg_immediate_image_upload(s->ctx, &img, g_font.pixels, (VkDeviceSize)g_font.w * g_font.h, true);
    if (r) { sg_image_destroy(s->ctx, &img); return r; }
    scene_retire_image(s, &s->font_img);
    s->font_img = img;
    s->font_ready = true;
    return SG_OK;
}

/* The embedded font file (Roboto Regular, TrueType) for other text renderers (the ui module's atlas). */
const unsigned char* sg_builtin_font_ttf(uint32_t* size)
{
    if (size) *size = g_scene_font_size;
    return g_scene_font;
}

sg_result scene_text_init(sg_scene* s)
{
    /* a 1x1 placeholder until the first text (most games never draw any) */
    sg_image_desc d = { .width = 1, .height = 1, .depth = 1, .mips = 1, .layers = 1,
                        .format = VK_FORMAT_R8_UNORM, .view_type = VK_IMAGE_VIEW_TYPE_2D };
    sg_result r = sg_image_create(s->ctx, &d, &s->font_img);
    if (r) return r;
    uint8_t zero = 0;
    return sg_immediate_image_upload(s->ctx, &s->font_img, &zero, 1, false);
}

void scene_text_destroy(sg_scene* s)
{
    sg_image_destroy(s->ctx, &s->font_img);
    free(s->text_verts);
    free(s->text_batches);
    s->text_verts = NULL;
    s->text_batches = NULL;
    s->text_vcount = s->text_vcap = s->text_bcount = s->text_bcap = 0;
}
