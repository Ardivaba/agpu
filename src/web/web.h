/*
 * web.h — web pages drawn into textures (the "web" module, src/web/README.md).
 *
 * A Texture property whose value is "web:<width>x<height>:<url>" is a live web page: Chromium (CEF, windowless)
 * renders it, the module uploads each new frame into an image that every component program samples like any texture,
 * and GPU code drives the page with SG_EVENT_WEB events (sgpu.glsl sgWebPointer / sgWebWheel / sgWebFocus / sgWebNav /
 * sgWebShow; GPU# Web.*). While a page has the keyboard (sgWebFocus) the host's keys go to it, not to the game.
 *
 * Windows with .toolchain/cef only (node tools/fetch-toolchain.mjs --cef); elsewhere a "web:" texture is the black
 * stand-in with a warning.
 */
#ifndef SGPU_WEB_H
#define SGPU_WEB_H

#include "core/gpu.h"

/* The image of a "web:" texture spec for a component texture slot (the page is made on its first event). The image
   stays in SHADER_READ_ONLY_OPTIMAL and belongs to the web module. NULL with a message in err when there is none. */
sg_image* sg_web_texture(sg_game* game, const char* spec, uint32_t slot, char* err, size_t err_cap);
/* A key from the host (JavaScript key code = Windows virtual key). Returns 1 when a page has the keyboard and took it
   (the game doesn't see it). */
int sg_web_key(sg_game* game, uint32_t key_code, int down);
/* The host window lost the focus: pages give the keyboard back. */
void sg_web_focus_lost(sg_game* game);

#endif
