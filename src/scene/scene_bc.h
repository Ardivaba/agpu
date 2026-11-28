/* scene_bc.h — CPU block compression of the scene's material textures: BC1 (base colour, ORM) and BC5 (normal maps)
   with their full mip chains, built at load from the decoded image and cached on disk (scene_mesh.c). */
#ifndef SGPU_SCENE_BC_H
#define SGPU_SCENE_BC_H

#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

enum {
    SCENE_BC_COLOR  = 0,   /* BC1 RGBA, sRGB, 1-bit alpha (punch-through): base colour */
    SCENE_BC_NORMAL = 1,   /* BC5 unorm: tangent-space normal x, y (z rebuilt in the shader) */
    SCENE_BC_DATA   = 2,   /* BC1 RGB, linear: occlusion-roughness-metalness */
};

uint32_t scene_bc_block_bytes(int kind);                               /* 8 (BC1) or 16 (BC5) */
uint32_t scene_bc_mip_count(uint32_t size);                            /* size .. 1 */
size_t   scene_bc_mip_bytes(int kind, uint32_t size, uint32_t mip);    /* the blocks of one level */
size_t   scene_bc_chain_bytes(int kind, uint32_t size);                /* every level, mip 0 first */

/* Resamples src (w x h RGBA8, row 0 = top) to size x size (box filter when shrinking, bilinear when growing). */
uint8_t* scene_bc_resample_rgba(const uint8_t* src, int w, int h, uint32_t size);
/* Normal maps are stored as (x, y) with y along +v (green down, DirectX: the pixel programs' cotangent frame). The
   encoder reads each map's convention from its own structure (height integration, scene_bc.c) and flips green-up
   maps; SCENE_BC_FLIP_Y is the fallback for a map that has no say (flip it). Source 2 exports a second family with
   only the y channel (R ~ 0, B constant): its x is flat. */
#define SCENE_BC_FLIP_Y 1u
/* Resamples src to size x size, builds the mip chain (base colour: box filter in linear light; data maps: plain
   averages) and encodes every level into out (scene_bc_chain_bytes(kind, size) bytes, mip 0 first). */
bool     scene_bc_encode_image(int kind, uint32_t flags, const uint8_t* rgba, int w, int h, uint32_t size, uint8_t* out);
/* Encodes one size x size RGBA8 level into out (scene_bc_mip_bytes(kind, size, 0) bytes). */
void     scene_bc_encode_level(int kind, const uint8_t* rgba, uint32_t size, uint8_t* out);

/* fn(user, index) for every index < count on up to the machine's cores (the caller's thread included); returns when
   every call completed. */
void     scene_bc_parallel_for(uint32_t count, void (*fn)(void* user, uint32_t index), void* user);
double   scene_bc_now_ms(void);

#endif
