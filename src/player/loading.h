#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <windows.h>

/* The page a game shows while it is being loaded, before it can draw anything itself (loading.c). */
bool ld_read(const char* project);                                   /* does the project give one? "sgpu": { "loading": { ... } } */
void ld_where(bool whole, uint32_t width, uint32_t height);          /* how the game's window will begin */
RECT ld_place(void);                                                 /* where the page lies: where the game's window is, or will be */
void ld_window(HWND game);                                           /* the game's window is there */
LRESULT CALLBACK ld_proc(HWND h, UINT m, WPARAM w, LPARAM l);        /* the page's window */
