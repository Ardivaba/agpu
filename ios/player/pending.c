/*
 * Weak stand-ins for the mobile entry points of sgpu.h that teammates are still landing in the runtime (input: touch,
 * motion, text; mobile-runtime: suspend, display, frame rate, memory). The runtime's own (strong) definitions win the
 * link as soon as they exist, so this file can stay until every one of them is in, then go. Until then a finger is the
 * mouse, as the web build's touch layer does.
 */
#include "sgpu.h"

#define WEAK __attribute__((weak))

static uint64_t g_mouse_finger;
static int      g_mouse_down;

WEAK void sg_input_touch(sg_game* game, uint64_t id, int32_t phase, float x, float y, float pressure, float radius)
{
    (void)pressure; (void)radius;
    if (phase == SG_TOUCH_BEGAN && !g_mouse_down) { g_mouse_finger = id; g_mouse_down = 1; sg_input_mouse_move(game, x, y); sg_input_mouse_button(game, 0, 1); return; }
    if (!g_mouse_down || id != g_mouse_finger) return;
    sg_input_mouse_move(game, x, y);
    if (phase == SG_TOUCH_ENDED || phase == SG_TOUCH_CANCELLED) { sg_input_mouse_button(game, 0, 0); g_mouse_down = 0; }
}
WEAK void      sg_input_set_touch_screen(sg_game* game, int32_t on) { (void)game; (void)on; }
WEAK void      sg_input_motion(sg_game* game, const sg_motion* motion) { (void)game; (void)motion; }
WEAK int32_t   sg_input_text_requested(sg_game* game) { (void)game; return 0; }
WEAK void      sg_input_text(sg_game* game, const char* utf8) { (void)game; (void)utf8; }
WEAK sg_result sg_game_set_suspended(sg_game* game, int32_t suspended) { (void)game; (void)suspended; return SG_OK; }
WEAK sg_result sg_context_trim_memory(sg_context* ctx, int32_t level) { (void)ctx; (void)level; return SG_OK; }
WEAK sg_result sg_view_set_display(sg_view* view, const sg_display_desc* desc) { (void)view; (void)desc; return SG_OK; }
WEAK sg_result sg_view_set_frame_rate(sg_view* view, float hz) { (void)view; (void)hz; return SG_OK; }
