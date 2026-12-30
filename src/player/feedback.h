/*
 * feedback.h: the player's feedback window (docs/player-feedback.md). The game holds itself still and draws the window;
 * the text fields, the players' texts and pictures over the network, and the file on the host's Desktop are here.
 */
#ifndef SGPU_PLAYER_FEEDBACK_H
#define SGPU_PLAYER_FEEDBACK_H

#include <windows.h>
#include <stdbool.h>
#include "sgpu.h"

/* hwnd NULL: no window (headless). Then it works only with SGPU_FEEDBACK_DIR set, and types what SGPU_FEEDBACK_SCRIPT says. */
void fb_init(sg_game* game, HWND hwnd, const char* project_dir);
/* GPU user events FB_EVENT_FIRST .. FB_EVENT_LAST */
enum { FB_EVENT_FIRST = 1140, FB_EVENT_LAST = 1149 };
void fb_event(const sg_event* e, sg_view* view, uint32_t width, uint32_t height);
/* once a frame, after the events */
/* A message of another player's feedback window (main.c reads them all). */
void fb_message(uint32_t from, const uint8_t* m, uint32_t len);
void fb_frame(void);
/* the game's window got a key or a letter while the feedback window is up: true = not for the game */
bool fb_key(UINT msg, WPARAM wp, LPARAM lp);
/* the game's window was clicked: the text field has the keyboard again */
void fb_refocus(void);
/* for the board beside it (board.c): files of the feedback folder, the game's font, a picture of the view (JPEG) */
char* fb_read(const wchar_t* name, size_t* n);                                  /* malloc'd, a 0 behind it; NULL: not there */
bool fb_write(const wchar_t* name, const void* bytes, size_t n);
bool fb_path(const wchar_t* name, wchar_t out[1300]);                              /* where that lies, its folder is there; false: there is no feedback folder */
FILETIME fb_when(const wchar_t* name);                                          /* written last; 0: not there */
const wchar_t* fb_face(void);
const wchar_t* fb_face_of(int kind);                                    /* 0 the texts', 1 the bold one's (with FW_BOLD), 2 for headings */
uint8_t* fb_shot(sg_view* view, uint32_t width, uint32_t height, size_t* n);    /* malloc'd */
/* before the game goes: what isn't written yet */
void fb_stop(void);

#endif
