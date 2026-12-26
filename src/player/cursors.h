/* cursors.h — the project's own mouse pointers (cursors.c). */
#ifndef SGPU_PLAYER_CURSORS_H
#define SGPU_PLAYER_CURSORS_H
#include <windows.h>
#include <stdbool.h>
#include "sgpu.h"
void cu_init(sg_game* game, const char* project_dir);     /* "sgpu": { "cursors": [ { "file", "x", "y", "size" } ] } */
void cu_event(const sg_event* e);                          /* 1118 (GPU# Ui.Cursor): which one this frame wants, -1 the arrow */
void cu_frame(HWND hwnd);                                  /* once a frame, after its events */
HCURSOR cu_now(HWND hwnd);                                 /* for WM_SETCURSOR over the view: never NULL */
int cu_shown(void);                                        /* the number of the one that is on, -1 the arrow */
#endif
