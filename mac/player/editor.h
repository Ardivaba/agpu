/*
 * editor.h — the player's in-game code editor (editor.m): the project's component files, edited while the game runs
 * and hot-reloaded on save, with what the engine makes of them (the GLSL generated from GPU#, the C++ of a CPU
 * component) on the right. F1, Control+T or Cmd+E shows and hides it, Cmd+S saves.
 */
#ifndef SGPU_MAC_EDITOR_H
#define SGPU_MAC_EDITOR_H

#import <Cocoa/Cocoa.h>
#include "sgpu.h"

/* project_dir: the project's folder. scale: frame pixels per point of the window (1, or the backing scale). */
void editor_create(NSWindow* window, NSView* game_view, const char* project_dir);
void editor_toggle(void);
bool editor_is_open(void);
/* Every frame before the game renders: keeps the picture of the editor in the frame (so recordings show it) and the
   right pane up to date. */
void editor_frame(sg_view* view, sg_game* game, double scale);
/* The runtime's log lines: errors and reload messages are shown under the code. */
void editor_log(int level, const char* message);
void editor_save(void);
/* Scripted edits for tests and demos: "FRAME:file:Name.gs;FRAME:replace:old=>new;FRAME:save". */
void editor_script(const char* script, long long frame);

#endif
