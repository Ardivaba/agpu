/* touch.h — fingers, gestures, device motion, the on-screen keyboard request and the engine-drawn on-screen controls
 * (docs/touch.md). The public entry points are in sgpu.h (sg_input_touch, sg_input_set_touch_screen, sg_input_motion,
 * sg_input_text_requested, sg_input_text); this is what the rest of src/game calls.
 *
 * What the GPU sees: the touch block, SG_TOUCH_TEXELS RGBA32F texels in the local player's input row of sg_players
 * (row 4p+3, texels SG_TOUCH_TEXEL0..), read by shaders/include/sgpu.glsl sgTouch* and by CPU components through
 * comp_cpu_frame.touch (shaders/components/sgpu_cpu.hpp). Layout (k = texel index inside the block):
 *   0  count, flags (1 touch screen, 2 controls shown, 4 mouse emulation, 8 the game asked for the keyboard, 16 a UI text field has the focus, 32/64/128/256 the game hid the stick / buttons / menu / look area), stick x, stick y (-1..1, y up)
 *   1  gravity xyz (m/s^2, screen axes), valid      2  acceleration xyz, valid      3  rotation rate xyz (rad/s), valid
 *   4  tap: x, y, taps (0 none this frame, 1 single, 2 double), -
 *   5  swipe: direction x, y (unit, y up), speed (px/s), happened
 *   6  pan: delta x, y (px, y up), fingers, active
 *   7  pinch: factor this frame, scale since it began, rotation this frame (degrees, counter-clockwise), active
 *   8  pinch centre x, y, rotation since it began, -
 *   9  long press x, y, happened, typed character (0 none)
 *   10 + 3i (i < 10): touch i: (x, y, id, phase) (start x, start y, delta x, delta y) (pressure, radius, age s, -)
 * Positions are render pixels with a bottom-left origin, like iMouse. */
#ifndef SGPU_GAME_TOUCH_H
#define SGPU_GAME_TOUCH_H

#include <stdbool.h>
#include <stdint.h>
#include "core/gpu.h"

#define SG_TOUCH_TEXEL0  2
#define SG_TOUCH_TEXELS  40

/* Start of a rendered frame (before update_mouse): reads the view's size and display, runs the controls' keys, the
   mouse emulation, the gestures, the typed-character queue. */
void sg_touch_frame(sg_game* g, sg_view* view);
/* The block for one of the three input variants (0 frame, 1 first tick of the frame, 2 later ticks), in render pixels:
   out = SG_TOUCH_TEXELS * 4 floats. */
void sg_touch_block(sg_game* g, int variant, float* out);
/* After a rendered frame: the frame's consumers have seen it, and the ticks' when ticks ran. */
void sg_touch_consumed(sg_game* g, bool ticks_ran);
/* The on-screen controls: the uniform block (sg_touch_overlay_bytes) for shaders/engine/touch_overlay.frag, filled into
   dst; returns the shape count (0: nothing to draw). Drawn by frame.c present() with sg_touch_pipeline, after the
   present draw, blended over the view (push: view width, height). */
uint32_t     sg_touch_overlay_bytes(void);
uint32_t     sg_touch_overlay(sg_game* g, void* dst);
sg_pipeline* sg_touch_pipeline(sg_game* g);
/* GPU event 34 (sgShowKeyboard): a = 1 show, 0 hide. */
void sg_touch_keyboard_event(sg_game* g, uint32_t show);
/* GPU event 35 (sgSetTouchControls): a = controls (1 stick, 2 buttons, 4 menu, 8 look area), b = 1 show / 0 hide. */
void sg_touch_controls_event(sg_game* g, uint32_t mask, uint32_t show);
/* Every finger cancelled, every key the controls hold released (sg_input_focus_lost). */
void sg_touch_cancel_all(sg_game* g);
void sg_touch_free(sg_game* g);
/* A host that does the finger-as-mouse and draws the on-screen controls itself (the web's touch.js): the engine's
   emulation and its controls stay off; fingers still reach the game. */
void sg_touch_set_host_mouse(sg_game* g, bool host_does_it);

#endif
