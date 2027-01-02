/* textures.c — channel textures (see textures.h). */
#include "shadertoy/textures.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "stb_image.h"

#ifdef __APPLE__
#include <TargetConditionals.h>
#endif
#if !defined(__EMSCRIPTEN__) && !defined(__ANDROID__) && !(defined(__APPLE__) && TARGET_OS_IPHONE)
#define ST_BC7_TWINS 1      /* a desktop: a picture's .dds beside it is taken in its place (bc7_twin) */
#endif

void st_noise_rgba(uint8_t* data, int size, bool gray)
{
    uint32_t state = 0x9E3779B9u ^ (uint32_t)size ^ (gray ? 0x51ED27u : 0u);
#define NEXT_BYTE() (state ^= state << 13, state ^= state >> 17, state ^= state << 5, (uint8_t)(state >> 24))
    for (int i = 0; i < size * size; i++) {
        int o = i * 4;
        if (gray) {
            uint8_t v = NEXT_BYTE();
            data[o] = v; data[o + 1] = v; data[o + 2] = v; data[o + 3] = 255;
        } else {
            data[o] = NEXT_BYTE();
            data[o + 1] = 0;
            data[o + 2] = NEXT_BYTE();
            data[o + 3] = 0;
        }
    }
    if (!gray) {
        /* green(p) = red(p - (37, 17)), alpha(p) = blue(p - (37, 17)), wrapping (iq's 3D value noise relies on it) */
        for (int y = 0; y < size; y++)
            for (int x = 0; x < size; x++) {
                int sx = ((x - 37) % size + size) % size;
                int sy = ((y - 17) % size + size) % size;
                int o = (y * size + x) * 4, s = (sy * size + sx) * 4;
                data[o + 1] = data[s];
                data[o + 3] = data[s + 2];
            }
    }
}

void st_noise_volume(uint8_t* data, int size, bool gray)
{
    uint32_t state = 0x2545F491u ^ (uint32_t)size ^ (gray ? 0x51ED27u : 0u);
    size_t n = (size_t)size * size * size * 4;
    for (size_t i = 0; i < n; i += 4) {
        for (int c = 0; c < 4; c++) data[i + c] = NEXT_BYTE();
        if (gray) { data[i + 1] = data[i]; data[i + 2] = data[i]; data[i + 3] = 255; }
    }
#undef NEXT_BYTE
}

bool st_texture_never_flipped(const char* path)
{
    return path && (_strnicmp(path, "noise:", 6) == 0 || _strnicmp(path, "data:", 5) == 0 || _strnicmp(path, "noise3d:", 8) == 0);
}

static sg_result make_image(sg_context* ctx, sg_image* img, uint32_t w, uint32_t h, uint32_t d, uint32_t layers,
                            VkFormat format, VkImageViewType vt, uint32_t mips, const void* data, size_t bytes)
{
    sg_image_desc desc = { .width = w, .height = h, .depth = d, .mips = mips, .layers = layers, .format = format, .view_type = vt };
    sg_result r = sg_image_create(ctx, &desc, img);
    if (r) return r;
    r = sg_immediate_image_upload(ctx, img, data, bytes, mips != 1);
    if (r) sg_image_destroy(ctx, img);
    return r;
}

sg_image* st_texture_black(sg_context* ctx, st_texture_cache* c, st_source kind)
{
    if (!c->blacks_ready) {
        uint8_t px[6 * 4];
        for (int i = 0; i < 6; i++) { px[i * 4] = 0; px[i * 4 + 1] = 0; px[i * 4 + 2] = 0; px[i * 4 + 3] = 255; }
        make_image(ctx, &c->black2d, 1, 1, 1, 1, VK_FORMAT_R8G8B8A8_UNORM, VK_IMAGE_VIEW_TYPE_2D, 1, px, 4);
        make_image(ctx, &c->black_cube, 1, 1, 1, 6, VK_FORMAT_R8G8B8A8_UNORM, VK_IMAGE_VIEW_TYPE_CUBE, 1, px, 24);
        make_image(ctx, &c->black3d, 1, 1, 1, 1, VK_FORMAT_R8G8B8A8_UNORM, VK_IMAGE_VIEW_TYPE_3D, 1, px, 4);
        c->blacks_ready = true;
    }
    if (kind == ST_CH_CUBEMAP) return &c->black_cube;
    if (kind == ST_CH_VOLUME) return &c->black3d;
    return &c->black2d;
}

static sg_result load_data_texture(sg_context* ctx, const char* file, sg_image* img, sg_str* diag, const char* shown)
{
    size_t size = 0;
    char* bytes = sg_read_file(file, &size);
    if (!bytes) { sg_str_appendf(diag, "%s:0: warning: data texture \"%s\" wasn't found (black)\n", shown, file); return SG_ERROR_IO; }
    int32_t w = 0, h = 0;
    if (size >= 8) { memcpy(&w, bytes, 4); memcpy(&h, bytes + 4, 4); }
    size_t length = (size_t)(w > 0 ? w : 0) * (size_t)(h > 0 ? h : 0) * 16;
    if (size < 8 || w < 1 || h < 1 || w > 16384 || h > 16384 || size < 8 + length) {
        sg_str_appendf(diag, "%s:0: warning: data texture \"%s\" isn't width, height and RGBA floats (black)\n", shown, file);
        free(bytes);
        return SG_ERROR_IO;
    }
    sg_result r = make_image(ctx, img, (uint32_t)w, (uint32_t)h, 1, 1, VK_FORMAT_R32G32B32A32_SFLOAT, VK_IMAGE_VIEW_TYPE_2D, 1, bytes + 8, length);
    free(bytes);
    return r;
}

/* Shadertoy cubemaps: the path is face 0 (+X); faces 1..5 (-X, +Y, -Y, +Z, -Z) are the same name with _1 .. _5
   before the extension ("/media/a/xyz.jpg", "/media/a/xyz_1.jpg", ...). All faces square and the same size. */
static sg_result load_cubemap(sg_context* ctx, const st_project* p, const char* path, bool flip, sg_image* img, sg_str* diag, const char* shown)
{
    uint8_t* faces[6] = { 0 };
    int size = 0;
    sg_result r = SG_OK;
    for (int f = 0; f < 6 && r == SG_OK; f++) {
        char name[ST_PATH], file[ST_PATH];
        if (f == 0) snprintf(name, sizeof name, "%s", path);
        else {
            const char* dot = strrchr(path, '.');
            const char* slash = strrchr(path, '/');
            if (!dot || (slash && dot < slash)) dot = path + strlen(path);
            snprintf(name, sizeof name, "%.*s_%d%s", (int)(dot - path), path, f, dot);
        }
        if (!p || !st_resolve_path(p, name, file, sizeof file)) snprintf(file, sizeof file, "%s", name);
        size_t bytes = 0;
        char* data = sg_read_file(file, &bytes);
        int w = 0, h = 0, n = 0;
        stbi_uc* px = data ? stbi_load_from_memory((const stbi_uc*)data, (int)bytes, &w, &h, &n, 4) : NULL;
        free(data);
        if (!px || w != h || (f > 0 && w != size)) {
            sg_str_appendf(diag, "%s:0: warning: cubemap face \"%s\" %s (black cubemap)\n", shown, file,
                           !px ? "wasn't found or isn't an image" : "isn't square or doesn't match face 0");
            if (px) stbi_image_free(px);
            r = SG_ERROR_IO;
            break;
        }
        size = w;
        if (flip) {
            size_t row = (size_t)w * 4;
            uint8_t* tmp = malloc(row);
            for (int y = 0; y < h / 2; y++) {
                memcpy(tmp, px + (size_t)y * row, row);
                memcpy(px + (size_t)y * row, px + (size_t)(h - 1 - y) * row, row);
                memcpy(px + (size_t)(h - 1 - y) * row, tmp, row);
            }
            free(tmp);
        }
        faces[f] = px;
    }
    if (r == SG_OK) {
        size_t face = (size_t)size * size * 4;
        uint8_t* all = malloc(face * 6);
        for (int f = 0; f < 6; f++) memcpy(all + face * f, faces[f], face);
        r = make_image(ctx, img, (uint32_t)size, (uint32_t)size, 1, 6, VK_FORMAT_R8G8B8A8_UNORM, VK_IMAGE_VIEW_TYPE_CUBE, 0, all, face * 6);
        free(all);
    }
    for (int f = 0; f < 6; f++) if (faces[f]) stbi_image_free(faces[f]);
    return r;
}

/* Is it a whole .dds of BC7 blocks (a DX10 header, UNORM, one flat picture with any number of levels; tools/bc7.c writes
   them)? d: its first DDS_DX10 bytes, size: the file's. */
enum { DDS_DX10 = 148 };
static uint32_t le32(const uint8_t* p) { return p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }
static bool bc7_header(const uint8_t* d, uint64_t size, uint32_t* w, uint32_t* h, uint32_t* mips)
{
    if (size < DDS_DX10 || memcmp(d, "DDS ", 4) != 0 || memcmp(d + 84, "DX10", 4) != 0 || le32(d + 128) != 98 || le32(d + 132) != 3 || le32(d + 140) != 1) return false;
    *h = le32(d + 12); *w = le32(d + 16); *mips = le32(d + 28) ? le32(d + 28) : 1;
    if (*w < 1 || *h < 1 || *w > 16384 || *h > 16384 || *mips > 15 || !((*w > *h ? *w : *h) >> (*mips - 1))) return false;
    uint64_t need = DDS_DX10;
    for (uint32_t m = 0; m < *mips; m++) need += sg_bc7_level_bytes(*w, *h, m);
    return size >= need;
}
static sg_result bc7_image(sg_context* ctx, sg_image* img, const char* bytes, size_t size, uint32_t w, uint32_t h, uint32_t mips)
{
    sg_image_desc desc = { .width = w, .height = h, .depth = 1, .mips = mips, .layers = 1, .format = VK_FORMAT_BC7_UNORM_BLOCK, .view_type = VK_IMAGE_VIEW_TYPE_2D };
    sg_result r = sg_image_create(ctx, &desc, img);
    if (r) return r;
    r = sg_immediate_image_upload(ctx, img, bytes + DDS_DX10, size - DDS_DX10, false);
    if (r) sg_image_destroy(ctx, img);
    return r;
}

#ifdef ST_BC7_TWINS
/* art/cards.dds beside art/cards.png: the same picture as BC7 with its levels, a quarter of the memory and nothing to unpack.
   Taken only if it was made from just this .png. tools/bc7.c writes into the header which one that was: "PNG1", its size and
   its last 32 bytes, where a .png has the checksums of all its points (times of files say nothing after an installation).
   Without that mark it mustn't be older than the .png. SGPU_RAW_SHEETS=1: always the .png, for comparing. */
static bool bc7_twin(sg_context* ctx, const char* png, sg_image* img)
{
    const char* raw = getenv("SGPU_RAW_SHEETS");
    size_t n = strlen(png);
    char file[ST_PATH];
    uint8_t d[DDS_DX10], head[24], tail[32];
    uint64_t size = 0, png_size = 0;
    uint32_t w, h, mips;
    if ((raw && raw[0] == '1') || !sg_bc_supported(ctx) || n < 5 || n >= sizeof file || _stricmp(png + n - 4, ".png") != 0) return false;
    snprintf(file, sizeof file, "%.*s.dds", (int)(n - 4), png);
    if (!sg_file_exists(file) || !sg_file_ends(file, d, sizeof d, NULL, 0, &size) || !bc7_header(d, size, &w, &h, &mips)) return false;
    if (!sg_file_ends(png, head, sizeof head, tail, sizeof tail, &png_size)) return false;
    const bool marked = memcmp(d + 32, "PNG1", 4) == 0;
    const uint32_t pw = (uint32_t)head[16] << 24 | (uint32_t)head[17] << 16 | (uint32_t)head[18] << 8 | head[19];
    const uint32_t ph = (uint32_t)head[20] << 24 | (uint32_t)head[21] << 16 | (uint32_t)head[22] << 8 | head[23];
    const char* why = pw != w || ph != h ? "has another size" : marked ? (le32(d + 36) != (uint32_t)png_size || memcmp(d + 40, tail, sizeof tail) != 0 ? "was made from another picture" : NULL)
                    : sg_file_mtime(file) < sg_file_mtime(png) ? "is older" : NULL;
    if (!why && ((w > h ? w : h) >> mips)) why = "has fewer levels";      /* (the .png would get them all) */
    if (why) { sg_log(ctx, SG_LOG_WARN, "%s %s than its .png: the .png is taken", file, why); return false; }
    size_t got = 0;
    char* bytes = sg_read_file(file, &got);
    sg_result r = bytes && got == size ? bc7_image(ctx, img, bytes, got, w, h, mips) : SG_ERROR_IO;
    free(bytes);
    if (r == SG_OK) sg_log(ctx, SG_LOG_INFO, "%s (BC7, %ux%u, %u levels) in place of its .png", file, w, h, mips);
    return r == SG_OK;
}
#endif

static sg_result load_image_file(sg_context* ctx, const char* file, bool flip, sg_image* img, sg_str* diag, const char* shown)
{
#ifdef ST_BC7_TWINS
    if (!flip && bc7_twin(ctx, file, img)) return SG_OK;
#endif
    size_t size = 0;
    char* bytes = sg_read_file(file, &size);
    if (!bytes) { sg_str_appendf(diag, "%s:0: warning: texture \"%s\" wasn't found (black)\n", shown, file); return SG_ERROR_IO; }
    int w = 0, h = 0, n = 0;
    stbi_set_flip_vertically_on_load_thread(0);
    stbi_uc* px = stbi_load_from_memory((const stbi_uc*)bytes, (int)size, &w, &h, &n, 4);
    free(bytes);
    if (!px) {
        sg_str_appendf(diag, "%s:0: warning: can't decode \"%s\": %s (black)\n", shown, file, stbi_failure_reason());
        return SG_ERROR_IO;
    }
    /* Shadertoy's vflip: GL textures have v = 0 at the bottom, so images are uploaded upside down. Our textures use
       the same convention (row 0 = v 0), so flip when the channel asks for it. */
    if (flip) {
        size_t row = (size_t)w * 4;
        uint8_t* tmp = malloc(row);
        for (int y = 0; y < h / 2; y++) {
            memcpy(tmp, px + (size_t)y * row, row);
            memcpy(px + (size_t)y * row, px + (size_t)(h - 1 - y) * row, row);
            memcpy(px + (size_t)(h - 1 - y) * row, tmp, row);
        }
        free(tmp);
    }
    sg_result r = make_image(ctx, img, (uint32_t)w, (uint32_t)h, 1, 1, VK_FORMAT_R8G8B8A8_UNORM, VK_IMAGE_VIEW_TYPE_2D, 0, px, (size_t)w * h * 4);
    stbi_image_free(px);
    return r;
}

/* A .dds of one BC1 (DXT1) level: stays compressed on the GPU, an eighth of RGBA8 and no mips. For big flipbook
   sheets (a tutorial film), which are only ever magnified. Or one of BC7 with all its levels (tools/bc7.c), for devices that
   sample it: named by its .png (bc7_twin) it works everywhere. */
static sg_result load_dds_file(sg_context* ctx, const char* file, sg_image* img, sg_str* diag, const char* shown)
{
    size_t size = 0;
    char* bytes = sg_read_file(file, &size);
    if (!bytes) { sg_str_appendf(diag, "%s:0: warning: texture \"%s\" wasn't found (black)\n", shown, file); return SG_ERROR_IO; }
    uint32_t h = 0, w = 0;
    if (size >= 128) { memcpy(&h, bytes + 12, 4); memcpy(&w, bytes + 16, 4); }
    uint32_t mips = 0;
    if (bc7_header((const uint8_t*)bytes, size, &w, &h, &mips)) {
        sg_result r = sg_bc_supported(ctx) ? bc7_image(ctx, img, bytes, size, w, h, mips) : SG_ERROR;
        if (r) sg_str_appendf(diag, "%s:0: warning: this device can't take \"%s\" (BC7): name its .png instead (black)\n", shown, file);
        free(bytes);
        return r;
    }
    size_t length = (size_t)((w + 3) / 4) * ((h + 3) / 4) * 8;
    if (size < 128 || memcmp(bytes, "DDS ", 4) != 0 || memcmp(bytes + 84, "DXT1", 4) != 0 || w < 1 || h < 1 || w > 16384 || h > 16384 || size < 128 + length) {
        sg_str_appendf(diag, "%s:0: warning: \"%s\" isn't a BC1 (DXT1) or BC7 .dds (black)\n", shown, file);
        free(bytes);
        return SG_ERROR_IO;
    }
    sg_result r;
    if (sg_bc_supported(ctx)) r = make_image(ctx, img, w, h, 1, 1, VK_FORMAT_BC1_RGB_UNORM_BLOCK, VK_IMAGE_VIEW_TYPE_2D, 1, bytes + 128, length);
    else if (sg_astc_supported(ctx)) {   /* a phone with ASTC: the same blocks as ASTC 4x4 (texfmt.c) */
        uint8_t* a = malloc(length * 2);
        r = a && sg_bc1_to_astc(bytes + 128, w, h, a)
          ? make_image(ctx, img, w, h, 1, 1, VK_FORMAT_ASTC_4x4_UNORM_BLOCK, VK_IMAGE_VIEW_TYPE_2D, 1, a, length * 2)
          : sg_fail(SG_ERROR, "out of memory");
        free(a);
    } else {   /* a phone: no BC sampling, the same texels decoded (texfmt.c) */
        uint8_t* px = malloc((size_t)w * h * 4);
        r = px && sg_bc_decode(VK_FORMAT_BC1_RGB_UNORM_BLOCK, bytes + 128, w, h, px)
          ? make_image(ctx, img, w, h, 1, 1, VK_FORMAT_R8G8B8A8_UNORM, VK_IMAGE_VIEW_TYPE_2D, 1, px, (size_t)w * h * 4)
          : sg_fail(SG_ERROR, "out of memory");
        free(px);
    }
    free(bytes);
    return r;
}

static int parse_size(const char* path, int def, int max)
{
    /* "noise:rgba:256" → 256 */
    const char* a = strchr(path, ':');
    const char* b = a ? strchr(a + 1, ':') : NULL;
    int v = b ? atoi(b + 1) : 0;
    if (v < 1) v = def;
    return v > max ? max : v;
}

static bool cache_add(st_texture_cache* c, const char* key, const sg_image* img)
{
    if (c->count == c->cap) {
        uint32_t cap = c->cap ? c->cap * 2 : 8;
        st_texture** items = realloc(c->items, cap * sizeof *items);
        if (!items) return false;
        c->items = items;
        c->cap = cap;
    }
    st_texture* t = calloc(1, sizeof *t);
    if (!t) return false;
    snprintf(t->key, sizeof t->key, "%s", key);
    t->image = *img;
    c->items[c->count++] = t;
    return true;
}

sg_image* st_texture_get(sg_context* ctx, st_texture_cache* c, const st_project* p, const st_channel* ch, sg_str* diag)
{
    if (ch->source == ST_CH_CUBEMAP) {
        /* shadertoy.com media can't be fetched: black (the s&box runtime shows its sky instead) */
        if (!ch->path[0] || ch->path[0] == '/') return st_texture_black(ctx, c, ST_CH_CUBEMAP);
        char key[ST_PATH + 16];
        snprintf(key, sizeof key, "cube:%s|%d", ch->path, ch->vflip ? 1 : 0);
        for (uint32_t i = 0; i < c->count; i++)
            if (strcmp(c->items[i]->key, key) == 0) return &c->items[i]->image;
        const char* shown = p ? (strrchr(p->path, '/') ? strrchr(p->path, '/') + 1 : p->path) : "project";
        sg_image img = { 0 };
        if (load_cubemap(ctx, p, ch->path, ch->vflip, &img, diag, shown) != SG_OK) return st_texture_black(ctx, c, ST_CH_CUBEMAP);
        return cache_add(c, key, &img) ? &c->items[c->count - 1]->image : (sg_image_destroy(ctx, &img), st_texture_black(ctx, c, ST_CH_CUBEMAP));
    }
    const char* path = ch->path[0] ? ch->path : (ch->source == ST_CH_VOLUME ? "noise3d:rgba:32" : "noise:rgba:256");
    if (ch->source == ST_CH_VOLUME && _strnicmp(path, "noise3d:", 8) != 0) path = "noise3d:rgba:32";
    /* shadertoy.com media can't be fetched; noise is what people sample most */
    if (_strnicmp(path, "/media/", 7) == 0 || _strnicmp(path, "/presets/", 9) == 0) path = "noise:rgba:256";
    bool flip = ch->vflip && !st_texture_never_flipped(path);
    char key[ST_PATH + 16];
    snprintf(key, sizeof key, "%s|%d", path, flip ? 1 : 0);
    for (uint32_t i = 0; i < c->count; i++)
        if (strcmp(c->items[i]->key, key) == 0) return &c->items[i]->image;

    const char* shown = p ? (strrchr(p->path, '/') ? strrchr(p->path, '/') + 1 : p->path) : "project";
    sg_image img = { 0 };
    sg_result r = SG_ERROR;
    if (_strnicmp(path, "noise3d:", 8) == 0) {
        bool gray = _strnicmp(path + 8, "gray", 4) == 0;
        int size = parse_size(path, 32, 256);
        size_t bytes = (size_t)size * size * size * 4;
        uint8_t* data = malloc(bytes);
        st_noise_volume(data, size, gray);
        r = make_image(ctx, &img, (uint32_t)size, (uint32_t)size, (uint32_t)size, 1, VK_FORMAT_R8G8B8A8_UNORM, VK_IMAGE_VIEW_TYPE_3D, 1, data, bytes);
        free(data);
    } else if (_strnicmp(path, "noise:", 6) == 0) {
        bool gray = _strnicmp(path + 6, "gray", 4) == 0;
        int size = parse_size(path, 256, 4096);
        size_t bytes = (size_t)size * size * 4;
        uint8_t* data = malloc(bytes);
        st_noise_rgba(data, size, gray);
        r = make_image(ctx, &img, (uint32_t)size, (uint32_t)size, 1, 1, VK_FORMAT_R8G8B8A8_UNORM, VK_IMAGE_VIEW_TYPE_2D, 0, data, bytes);
        free(data);
    } else if (_strnicmp(path, "data:", 5) == 0) {
        char file[ST_PATH];
        if (!p || !st_resolve_path(p, path + 5, file, sizeof file)) snprintf(file, sizeof file, "%s", path + 5);
        r = load_data_texture(ctx, file, &img, diag, shown);
    } else {
        char file[ST_PATH];
        if (!p || !st_resolve_path(p, path, file, sizeof file)) snprintf(file, sizeof file, "%s", path);
        size_t len = strlen(file);
        r = len > 4 && _stricmp(file + len - 4, ".dds") == 0 ? load_dds_file(ctx, file, &img, diag, shown) : load_image_file(ctx, file, flip, &img, diag, shown);
    }
    if (r != SG_OK) return st_texture_black(ctx, c, ch->source);
    if (c->count == c->cap) {
        c->cap = c->cap ? c->cap * 2 : 8;
        st_texture** items = realloc(c->items, c->cap * sizeof *items);
        if (!items) { sg_image_destroy(ctx, &img); return st_texture_black(ctx, c, ch->source); }
        c->items = items;
    }
    st_texture* t = calloc(1, sizeof *t);
    c->items[c->count++] = t;
    snprintf(t->key, sizeof t->key, "%s", key);
    t->image = img;
    return &t->image;
}

bool st_texture_forget(st_texture_cache* c, const st_channel* ch, sg_image* out)
{
    char key[ST_PATH + 16];
    bool flip = ch->vflip && !st_texture_never_flipped(ch->path);
    snprintf(key, sizeof key, "%s|%d", ch->path, flip ? 1 : 0);
    for (uint32_t i = 0; i < c->count; i++) {
        if (strcmp(c->items[i]->key, key) != 0) continue;
        *out = c->items[i]->image;
        free(c->items[i]);
        c->items[i] = c->items[--c->count];
        return true;
    }
    return false;
}

void st_texture_cache_clear(sg_context* ctx, st_texture_cache* c, bool keep_blacks)
{
    for (uint32_t i = 0; i < c->count; i++) { sg_image_destroy(ctx, &c->items[i]->image); free(c->items[i]); }
    free(c->items);
    c->items = NULL;
    c->count = c->cap = 0;
    if (!keep_blacks && c->blacks_ready) {
        sg_image_destroy(ctx, &c->black2d);
        sg_image_destroy(ctx, &c->black_cube);
        sg_image_destroy(ctx, &c->black3d);
        c->blacks_ready = false;
    }
}
