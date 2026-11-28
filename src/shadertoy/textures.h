/*
 * textures.h — what non-buffer channels read, byte-exact with the s&box runtime (ShadertoyTextures.cs):
 * generated noise ("noise:rgba:256", "noise:gray:64"), volume noise ("noise3d:rgba:32"), float data files
 * ("data:file.bin": int32 width, int32 height, then width*height RGBA float32 texels, row by row), images
 * (png/jpg via stb_image, flipped on upload when the channel's vflip is on) and black stand-ins.
 */
#ifndef SGPU_SHADERTOY_TEXTURES_H
#define SGPU_SHADERTOY_TEXTURES_H

#include "shadertoy/project.h"

typedef struct st_texture {
    char     key[ST_PATH + 16];   /* path + "|flip" */
    sg_image image;
} st_texture;

typedef struct st_texture_cache {
    st_texture** items;   /* individually allocated: returned sg_image pointers stay valid */
    uint32_t    count, cap;
    sg_image    black2d, black_cube, black3d;
    bool        blacks_ready;
} st_texture_cache;

/* Noise bytes exactly as ShadertoyTextures.Noise (size*size*4). */
void st_noise_rgba(uint8_t* data, int size, bool gray);
void st_noise_volume(uint8_t* data, int size, bool gray);

/* Returns the image for a channel (loads it on first use). Never NULL: falls back to black with a warning in diag. */
sg_image* st_texture_get(sg_context* ctx, st_texture_cache* cache, const st_project* p, const st_channel* ch, sg_str* diag);
sg_image* st_texture_black(sg_context* ctx, st_texture_cache* cache, st_source kind);
void      st_texture_cache_clear(sg_context* ctx, st_texture_cache* cache, bool keep_blacks);
/* Takes a file texture out of the cache (the channel as st_texture_get got it), so the next st_texture_get reads the
   file again. The image is NOT destroyed: true = *out is the caller's to destroy once no frame uses it. */
bool      st_texture_forget(st_texture_cache* cache, const st_channel* ch, sg_image* out);

/* Data and generated textures are never flipped (the s&box runtime's IsGeneratedNoise). */
bool st_texture_never_flipped(const char* path);

#endif
