/* touch.c — fingers, gestures, device motion, the on-screen keyboard request and the engine-drawn on-screen controls.
 * See touch.h for the block the GPU reads and docs/touch.md for the whole feature.
 *
 * A finger (sg_input_touch) lands on one owner when it begins and keeps it until it lifts:
 *   the stick      presses the stick's four keys past a third of its reach, and gives the analog value (Input.Stick);
 *   a button       holds its key while the finger stays down (the menu button likewise);
 *   the look area  (project.json "look") turns its drag into mouse motion (sg_input_mouse_delta: a first-person look),
 *                  and a short tap there clicks the left button;
 *   the game       everything else: Input.Touches, the gestures, and the first such finger is the mouse (iMouse + the
 *                  left button) unless the game reads touches or the project says "mouse": false.
 * The controls exist only while they are shown: sg_input_set_touch_screen(1) (a phone, the editor's mobile preview,
 * the player's --touch) with an "sgpu.touch" (or the web's "sgpu.web.touch") block in project.json.
 *
 * Edges (a finger began / ended, a tap, a swipe, a long press, a typed character) reach the frame passes once and the
 * tick passes once, like the keyboard's "pressed" row: two sets of accumulators, the tick one cleared only by a frame
 * that ran ticks. */
#include "game/game_internal.h"
#include "game/touch.h"
#include "sg_engine_shaders.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>   /* FindFirstFileA (POSIX: mac/compat, web: web/compat) */


int sg_ui_pointer_state(sg_game* game, uint32_t* now, uint32_t* snap, uint32_t* hot);   /* src/ui/ui_module.c */

#define SLOTS        16      /* live fingers plus lifted ones whose end hasn't been seen yet */
#define MAX_BUTTONS  6
#define MAX_SHAPES   24
#define TAP_TIME     0.30
#define DOUBLE_TIME  0.35
#define LONG_TIME    0.50
#define SWIPE_TIME   0.50
#define PUSH         0.34f   /* how far (0..1) the stick goes before a direction counts (web/js/touch.js) */

/* OWN_PENDING: a finger in the floating stick's zone while the UI decides (is interactive screen UI under it? then it
   is the game's, a tap on the UI; else the stick's) */
enum { OWN_GAME = 0, OWN_STICK, OWN_BUTTON, OWN_MENU, OWN_LOOK, OWN_PENDING };
/* the controls a game can hide (Input.SetTouchControls, GPU event 35: a = these bits, b = 1 show / 0 hide) */
enum { TC_STICK = 1, TC_BUTTONS = 2, TC_MENU = 4, TC_LOOK = 8 };

typedef struct tpoint {
    bool     used, lifted, cancelled, ended_done, long_fired;
    uint64_t os_id;
    uint32_t id, order;
    int      owner, button;
    float    x, y;            /* view pixels, bottom-left */
    float    sx, sy;          /* where it began */
    float    fx, fy;          /* where it was when the frame passes last saw it */
    float    tx, ty;          /* ... the tick passes */
    float    gx, gy;          /* ... the gesture step */
    float    pressure, radius, travel;
    double   t0, t_end;
    uint32_t pend_snap;      /* OWN_PENDING: the UI frame of the newest copy when it landed */
    uint64_t pend_frame;
    bool     seen_began[2], seen_end[2];
} tpoint;

typedef struct tbutton {
    char     label[8];
    uint32_t key;
    bool     main, down;
    float    cx, cy, r;       /* view pixels, top-left origin (drawing space) */
} tbutton;

typedef struct tacc {        /* what happened since the frame (0) / the tick (1) passes last looked */
    float tap[4], swipe[4], pan[4], pinch[4], pinchc[4], lp[4];
    bool  any_pan, any_pinch;
} tacc;

typedef struct sg_touch {
    /* the project's settings */
    const void* prog_seen;
    bool     has_cfg, stick_on, floating, look, menu_on, cfg_mouse, show_touches, always;
    int      reads_touches;             /* the game's code reads fingers (no mouse emulation then) */
    uint32_t stick_keys[4], menu_key;
    float    size, opacity, look_sens;
    tbutton  buttons[MAX_BUTTONS];
    uint32_t button_count;
    /* the host */
    bool     touch_screen, host_mouse;
    float    vw, vh, scale, safe[4];   /* left, top, right, bottom */
    /* fingers */
    tpoint   p[SLOTS];
    uint32_t next_id, next_order;
    int      primary;                   /* the finger that is the mouse, or -1 */
    int      mstate;                    /* 0 none, 1 moved there (press next frame), 2 pressed */
    uint64_t press_frame;               /* the press (mstate 1) / the release (2) waits for this frame */
    int      click;                     /* look-area tap: 1 press next frame, 2 release next frame */
    /* stick */
    float    stick_c[2], stick_knob[2], stick_v[2], stick_r, knob_r, reach;
    bool     stick_held[4];
    bool     menu_down;
    /* gestures */
    tacc     acc[2];
    double   last_tap_t;
    float    last_tap[2];
    uint32_t pair[2];
    float    pair_d0, pair_a0, pair_d, pair_a, pinch_total, rot_total;
    bool     pinch_active, pan_active;
    /* motion */
    float    motion[3][4];
    /* keyboard */
    bool     keyboard, ui_typing;
    bool     ui_modal;                  /* a modal UI is up (sg_game_ui_modal): the controls step aside */
    uint32_t hidden;                    /* TC_* the game has hidden */
    bool     release_shift;
    uint32_t text[64];
    uint32_t text_n;
    uint32_t typed;                     /* the character typed this frame */
    uint32_t release_key;
    /* the clock gestures are timed by: the game's frame time (deterministic under a fixed --dt), the wall clock while
       the game is paused; finger events are stamped with the time of the frame they arrive before */
    double   clock, wall_last;
    /* drawing */
    sg_pipeline pipe;
    bool     pipe_ok, pipe_failed;
} sg_touch;

static sg_touch* T(sg_game* g)
{
    if (!g) return NULL;
    if (!g->touch) {
        g->touch = calloc(1, sizeof(sg_touch));
        g->touch->primary = -1;
        g->touch->scale = 1;
        g->touch->cfg_mouse = true;
        g->touch->last_tap_t = -1e9;
    }
    return g->touch;
}

/* ------------------------------------------------------------------ settings */

/* Whether the game's own code reads fingers: then a finger isn't also the mouse. A look at the sources (GPU#, GLSL,
   GSX, C++) in the project folder and the folders under it, once per load. */
static bool file_mentions(const char* path)
{
    FILE* f = fopen(path, "rb");
    if (!f) return false;
    char buf[65536 + 1];
    size_t n = fread(buf, 1, sizeof buf - 1, f);
    fclose(f);
    buf[n] = 0;
    static const char* const names[] = { "sgTouch", "Input.Touches", "Input.Tap", "Input.Swipe", "Input.Pinch", "Input.Pan", "Input.LongPress", NULL };
    for (int i = 0; names[i]; i++) if (strstr(buf, names[i])) return true;
    return false;
}

static bool dir_mentions(const char* dir, int depth)
{
    char pattern[1100];
    snprintf(pattern, sizeof pattern, "%s/*", dir);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pattern, &fd);
    if (h == INVALID_HANDLE_VALUE) return false;
    bool found = false;
    do {
        const char* n = fd.cFileName;
        if (n[0] == '.') continue;
        char full[1100];
        snprintf(full, sizeof full, "%s/%s", dir, n);
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            if (depth > 0 && strcmp(n, "node_modules") && strcmp(n, "build") && strcmp(n, "out")) found = dir_mentions(full, depth - 1);
            continue;
        }
        const char* e = strrchr(n, '.');
        if (e && (!strcmp(e, ".gs") || !strcmp(e, ".glsl") || !strcmp(e, ".gsx") || !strcmp(e, ".cs") || !strcmp(e, ".hpp") || !strcmp(e, ".comp") || !strcmp(e, ".frag")))
            found = file_mentions(full);
    } while (!found && FindNextFileA(h, &fd));
    FindClose(h);
    return found;
}

/* An exported game says it at build time (tools/package.mjs writes <game>/.sgpu/touch.json {"readsTouches": bool}): its
   GPU# sources may not ship at all (baked to SPIR-V) and a phone's packed files can't be listed. -1: no such file. */
static int baked_reads_touches(const char* dir)
{
    char path[1100];
    snprintf(path, sizeof path, "%s/.sgpu/touch.json", dir);
    FILE* f = fopen(path, "rb");
    if (!f) return -1;
    char buf[512];
    size_t n = fread(buf, 1, sizeof buf - 1, f);
    fclose(f);
    buf[n] = 0;
    cJSON* j = cJSON_Parse(buf);
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(j, "readsTouches");
    int r = cJSON_IsBool(v) ? (cJSON_IsTrue(v) ? 1 : 0) : -1;
    cJSON_Delete(j);
    return r;
}

static uint32_t num(const cJSON* j, uint32_t fallback) { return cJSON_IsNumber(j) ? (uint32_t)j->valuedouble : fallback; }

static void read_settings(sg_game* g, sg_touch* t)
{
    const void* now = g->prog;
    if (t->prog_seen == now) return;
    t->prog_seen = now;
    t->has_cfg = t->stick_on = t->floating = t->look = t->menu_on = t->show_touches = t->always = false;
    t->reads_touches = 0;
    t->cfg_mouse = true;
    t->button_count = 0;
    t->size = 1; t->opacity = 1; t->look_sens = 1;
    if (!g->prog) return;
    const cJSON* root = g->prog->proj->json_doc;
    const cJSON* sg = cJSON_GetObjectItemCaseSensitive(root, "sgpu");
    const cJSON* c = cJSON_GetObjectItemCaseSensitive(sg, "touch");
    if (!c) c = cJSON_GetObjectItemCaseSensitive(cJSON_GetObjectItemCaseSensitive(sg, "web"), "touch");
    if (getenv("SGPU_TOUCH_SHOW")) t->show_touches = true;
    /* the game's own sources */
    char dir[ST_PATH];
    snprintf(dir, sizeof dir, "%s", g->prog->proj->path);
    char* slash = strrchr(dir, '/');
    char* back = strrchr(dir, '\\');
    if (back > slash) slash = back;
    if (slash) *slash = 0;
    t->reads_touches = baked_reads_touches(dir);
    if (t->reads_touches < 0) t->reads_touches = dir_mentions(dir, 2);
    if (!cJSON_IsObject(c)) return;
    t->has_cfg = true;
    const cJSON* stick = cJSON_GetObjectItemCaseSensitive(c, "stick");
    const cJSON* keys = cJSON_IsArray(stick) ? stick : cJSON_GetObjectItemCaseSensitive(stick, "keys");
    if (cJSON_IsArray(keys) && cJSON_GetArraySize(keys) == 4) {
        t->stick_on = true;
        for (int i = 0; i < 4; i++) t->stick_keys[i] = num(cJSON_GetArrayItem(keys, i), 0);
        const cJSON* mode = cJSON_GetObjectItemCaseSensitive(stick, "mode");
        t->floating = cJSON_IsString(mode) && !strcmp(mode->valuestring, "floating");
    }
    const cJSON* buttons = cJSON_GetObjectItemCaseSensitive(c, "buttons");
    const cJSON* b;
    cJSON_ArrayForEach(b, buttons) {
        if (t->button_count >= MAX_BUTTONS) break;
        tbutton* tb = &t->buttons[t->button_count++];
        memset(tb, 0, sizeof *tb);
        const cJSON* label = cJSON_GetObjectItemCaseSensitive(b, "label");
        snprintf(tb->label, sizeof tb->label, "%s", cJSON_IsString(label) ? label->valuestring : "");
        tb->key = num(cJSON_GetObjectItemCaseSensitive(b, "key"), 0);
        tb->main = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(b, "main"));
    }
    const cJSON* menu = cJSON_GetObjectItemCaseSensitive(c, "menu");
    if (cJSON_IsNumber(menu) && menu->valuedouble > 0) { t->menu_on = true; t->menu_key = (uint32_t)menu->valuedouble; }
    const cJSON* look = cJSON_GetObjectItemCaseSensitive(c, "look");
    if (cJSON_IsTrue(look) || cJSON_IsObject(look)) {
        t->look = true;
        const cJSON* s = cJSON_GetObjectItemCaseSensitive(look, "sensitivity");
        if (cJSON_IsNumber(s)) t->look_sens = (float)s->valuedouble;
    }
    const cJSON* pointer = cJSON_GetObjectItemCaseSensitive(c, "pointer");
    const cJSON* mouse = cJSON_GetObjectItemCaseSensitive(c, "mouse");
    if (cJSON_IsFalse(pointer) || cJSON_IsFalse(mouse)) t->cfg_mouse = false;
    if (cJSON_IsTrue(mouse)) t->reads_touches = 0;   /* "mouse": true keeps the emulation even for a game that reads touches */
    const cJSON* size = cJSON_GetObjectItemCaseSensitive(c, "size");
    if (cJSON_IsNumber(size) && size->valuedouble > 0.2 && size->valuedouble < 4) t->size = (float)size->valuedouble;
    const cJSON* op = cJSON_GetObjectItemCaseSensitive(c, "opacity");
    if (cJSON_IsNumber(op)) t->opacity = (float)op->valuedouble;
    if (cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(c, "showTouches"))) t->show_touches = true;
    const cJSON* show = cJSON_GetObjectItemCaseSensitive(c, "show");
    if (cJSON_IsString(show) && !strcmp(show->valuestring, "always")) t->always = true;
    if (cJSON_IsString(show) && !strcmp(show->valuestring, "never")) t->has_cfg = false;
}

/* (a host that does the finger-as-mouse itself, the web page, draws its own controls too: touch.js) */
static bool controls_shown(const sg_touch* t) { return t->has_cfg && !t->host_mouse && !t->ui_modal && (t->touch_screen || t->always); }
/* each control: shown, and not hidden by the game */
static bool stick_shown(const sg_touch* t) { return controls_shown(t) && t->stick_on && !(t->hidden & TC_STICK); }
static bool buttons_shown(const sg_touch* t) { return controls_shown(t) && !(t->hidden & TC_BUTTONS); }
static bool menu_shown(const sg_touch* t) { return controls_shown(t) && t->menu_on && !(t->hidden & TC_MENU); }
static bool look_on(const sg_touch* t) { return controls_shown(t) && t->look && !(t->hidden & TC_LOOK); }
static bool mouse_emulation(const sg_touch* t) { return t->cfg_mouse && !t->reads_touches && !t->host_mouse; }

/* ------------------------------------------------------------------ layout (view pixels, top-left origin) */

static void layout(sg_touch* t)
{
    float s = t->scale * t->size;
    bool compact = t->vh / (t->scale > 0 ? t->scale : 1) < 420.0f;
    float margin = (compact ? 12.0f : 22.0f) * s;
    t->stick_r = (compact ? 58.0f : 66.0f) * s;
    t->knob_r = (compact ? 26.0f : 29.0f) * s;
    t->reach = (compact ? 40.0f : 44.0f) * s;
    bool held = false;
    for (int i = 0; i < SLOTS; i++) if (t->p[i].used && !t->p[i].lifted && t->p[i].owner == OWN_STICK) held = true;
    if (!(t->floating && held)) {
        t->stick_c[0] = t->safe[0] + margin + t->stick_r;
        t->stick_c[1] = t->vh - t->safe[3] - margin - t->stick_r;
    }
    /* buttons right to left along the bottom; a button that would reach the stick (a phone in portrait) starts a row
       above the first */
    float right = t->vw - t->safe[2] - margin, x = right;
    float limit = t->stick_on ? t->safe[0] + margin + t->stick_r * 2.0f + 14.0f * s : t->safe[0] + margin;
    float base = t->vh - t->safe[3] - margin, row_h = 0;
    for (uint32_t i = 0; i < t->button_count; i++) {
        tbutton* b = &t->buttons[i];
        float d = (b->main ? (compact ? 80.0f : 92.0f) : (compact ? 56.0f : 64.0f)) * s;
        if (x - d < limit && x < right) { base -= row_h + 14.0f * s; x = right; row_h = 0; }
        b->r = d * 0.5f;
        b->cx = x - b->r;
        b->cy = base - b->r;
        x -= d + 14.0f * s;
        if (d > row_h) row_h = d;
    }
}

static void menu_rect(const sg_touch* t, float* cx, float* cy, float* half)
{
    float s = t->scale * t->size;
    *half = 22.0f * s;
    *cx = t->safe[0] + 12.0f * s + *half;
    *cy = t->safe[1] + 10.0f * s + *half;
}

/* the control under a new finger (x, y: view pixels, top-left) */
static int hit(sg_touch* t, float x, float y, int* button)
{
    *button = -1;
    if (!controls_shown(t)) return OWN_GAME;
    layout(t);
    for (uint32_t i = 0; i < (buttons_shown(t) ? t->button_count : 0); i++) {
        tbutton* b = &t->buttons[i];
        if (b->down) continue;
        float dx = x - b->cx, dy = y - b->cy;
        if (dx * dx + dy * dy < b->r * b->r * 1.32f) { *button = (int)i; return OWN_BUTTON; }
    }
    if (menu_shown(t) && !t->menu_down) {
        float cx, cy, h;
        menu_rect(t, &cx, &cy, &h);
        h += 8.0f * t->scale;
        if (fabsf(x - cx) < h && fabsf(y - cy) < h) return OWN_MENU;
    }
    bool stick_busy = false;
    for (int i = 0; i < SLOTS; i++) if (t->p[i].used && !t->p[i].lifted && t->p[i].owner == OWN_STICK) stick_busy = true;
    if (stick_shown(t) && !stick_busy) {
        if (t->floating) {
            /* the lower left: 40 % of the width, 55 % of the height; the UI has the first say (OWN_PENDING) */
            if (x < t->vw * 0.4f && y > t->vh * 0.45f) return OWN_PENDING;
        } else {
            float dx = x - t->stick_c[0], dy = y - t->stick_c[1];
            float r = t->stick_r * 1.5f;
            if (dx * dx + dy * dy < r * r) return OWN_STICK;
        }
    }
    if (look_on(t)) return OWN_LOOK;
    return OWN_GAME;
}

/* ------------------------------------------------------------------ the host's calls */

SG_API void sg_input_touch(sg_game* g, uint64_t id, int32_t phase, float x, float y, float pressure, float radius)
{
    sg_touch* t = T(g);
    if (!t) return;
    read_settings(g, t);
    tpoint* p = NULL;
    int index = -1;
    for (int i = 0; i < SLOTS; i++)
        if (t->p[i].used && !t->p[i].lifted && t->p[i].os_id == id) { p = &t->p[i]; index = i; break; }
    double now = t->clock;
    if (phase == SG_TOUCH_BEGAN) {
        if (p) { p->lifted = true; p->cancelled = true; p->t_end = now; }   /* a lost end: the old finger is cancelled */
        uint32_t live = 0;
        for (int i = 0; i < SLOTS; i++) if (t->p[i].used && !t->p[i].lifted) live++;
        if (live >= SG_TOUCH_MAX) return;
        index = -1;
        for (int i = 0; i < SLOTS && index < 0; i++) if (!t->p[i].used) index = i;
        if (index < 0) {   /* every slot holds a lifted finger whose end wasn't seen yet: drop the oldest */
            double oldest = 1e300;
            for (int i = 0; i < SLOTS; i++) if (t->p[i].lifted && t->p[i].t_end < oldest) { oldest = t->p[i].t_end; index = i; }
            if (index < 0) return;
        }
        p = &t->p[index];
        memset(p, 0, sizeof *p);
        p->used = true;
        p->os_id = id;
        p->id = ++t->next_id & 0xFFFFFu;
        p->order = ++t->next_order;
        p->x = p->sx = p->fx = p->tx = p->gx = x;
        p->y = p->sy = p->fy = p->ty = p->gy = y;
        p->pressure = pressure;
        p->radius = radius;
        p->t0 = now;
        p->owner = hit(t, x, t->vh - y, &p->button);
        if (p->owner == OWN_PENDING) {
            /* the pointer goes there (no press yet) and the UI says whether something of it is under the finger; without
               a UI, or while another finger is the mouse, the stick takes it at once */
            uint32_t now = 0, snap = 0, hot = 0;
            if (t->primary < 0 && mouse_emulation(t) && sg_ui_pointer_state(g, &now, &snap, &hot)) {
                p->pend_snap = now + 1;   /* the first UI frame that sees the pointer there */
                p->pend_frame = g->frame;
                sg_input_mouse_move(g, x, y);
            } else {
                p->owner = OWN_STICK;
                t->stick_c[0] = x; t->stick_c[1] = t->vh - y;
            }
        }
        if (p->owner == OWN_BUTTON) {
            t->buttons[p->button].down = true;
            sg_input_key(g, t->buttons[p->button].key, 1);
        } else if (p->owner == OWN_MENU) {
            t->menu_down = true;
            sg_input_key(g, t->menu_key, 1);
        } else if (p->owner == OWN_GAME && t->primary < 0 && mouse_emulation(t)) {
            t->primary = index;
            t->mstate = 1;
            t->press_frame = g->frame + 1;   /* the frame after the one that first shows the pointer there */
            sg_input_mouse_move(g, x, y);
        }
        return;
    }
    if (!p) return;
    p->x = x;
    p->y = y;
    if (pressure > 0) p->pressure = pressure;
    if (radius > 0) p->radius = radius;
    float d = sqrtf((x - p->sx) * (x - p->sx) + (y - p->sy) * (y - p->sy));
    if (d > p->travel) p->travel = d;
    if (index == t->primary) sg_input_mouse_move(g, x, y);
    if (phase == SG_TOUCH_ENDED || phase == SG_TOUCH_CANCELLED) {
        p->lifted = true;
        p->cancelled = phase == SG_TOUCH_CANCELLED;
        p->t_end = now;
        if (p->owner == OWN_BUTTON && p->button >= 0) { t->buttons[p->button].down = false; sg_input_key(g, t->buttons[p->button].key, 0); }
        if (p->owner == OWN_MENU) { t->menu_down = false; sg_input_key(g, t->menu_key, 0); }
    }
}

SG_API void sg_input_set_touch_screen(sg_game* g, int32_t on)
{
    sg_touch* t = T(g);
    if (t) t->touch_screen = on != 0;
}

SG_API void sg_input_motion(sg_game* g, const sg_motion* m)
{
    sg_touch* t = T(g);
    if (!t || !m) return;
    sg_motion v = { 0 };
    uint32_t n = m->size && m->size < sizeof v ? m->size : sizeof v;
    memcpy(&v, m, n);
    const float* src[3] = { v.gravity, v.acceleration, v.rotation_rate };
    for (int k = 0; k < 3; k++)
        if (v.flags & (1u << k)) { t->motion[k][0] = src[k][0]; t->motion[k][1] = src[k][1]; t->motion[k][2] = src[k][2]; t->motion[k][3] = 1; }
}

int sg_ui_text_focus(sg_game* game);   /* src/ui/ui_module.c */

/* the game asked (Input.ShowKeyboard), or a UI text field has the focus (it lets go on Enter / Escape / a tap elsewhere) */
static bool keyboard_wanted(sg_touch* t) { return t->keyboard || t->ui_typing; }

SG_API int32_t sg_input_text_requested(sg_game* g)
{
    sg_touch* t = T(g);
    if (!t) return 0;
    t->ui_typing = sg_ui_text_focus(g) != 0;
    return keyboard_wanted(t) ? 1 : 0;
}

SG_API void sg_input_text(sg_game* g, const char* s)
{
    sg_touch* t = T(g);
    if (!t || !s) return;
    const unsigned char* u = (const unsigned char*)s;
    while (*u) {
        uint32_t c = *u++;
        if (c >= 0xC0) {   /* UTF-8: the code point (2- and 3-byte forms; longer ones are skipped) */
            int more = c >= 0xF0 ? 3 : c >= 0xE0 ? 2 : 1;
            c &= more == 1 ? 0x1F : more == 2 ? 0x0F : 0x07;
            for (int i = 0; i < more && (*u & 0xC0) == 0x80; i++) c = (c << 6) | (*u++ & 0x3F);
        }
        if (t->text_n < 64) t->text[t->text_n++] = c;
    }
}

void sg_touch_keyboard_event(sg_game* g, uint32_t show) { sg_touch* t = T(g); if (t) t->keyboard = show != 0; }
void sg_touch_controls_event(sg_game* g, uint32_t mask, uint32_t show)
{
    sg_touch* t = T(g);
    if (!t) return;
    mask &= 15u;
    if (show) t->hidden &= ~mask; else t->hidden |= mask;
}
void sg_touch_set_host_mouse(sg_game* g, bool on) { sg_touch* t = T(g); if (t) t->host_mouse = on; }

void sg_touch_cancel_all(sg_game* g)
{
    sg_touch* t = g ? g->touch : NULL;
    if (!t) return;
    double now = t->clock;
    for (int i = 0; i < SLOTS; i++)
        if (t->p[i].used && !t->p[i].lifted) { t->p[i].lifted = true; t->p[i].cancelled = true; t->p[i].t_end = now; }
    for (uint32_t i = 0; i < t->button_count; i++) t->buttons[i].down = false;
    t->menu_down = false;
    for (int k = 0; k < 4; k++) t->stick_held[k] = false;
    t->stick_v[0] = t->stick_v[1] = 0;
    t->primary = -1;
    t->mstate = 0;
    t->click = 0;
}

void sg_touch_free(sg_game* g)
{
    if (!g || !g->touch) return;
    if (g->touch->pipe_ok) sg_pipeline_destroy(g->ctx, &g->touch->pipe);
    free(g->touch);
    g->touch = NULL;
}

/* ------------------------------------------------------------------ per frame */

static uint32_t char_key(uint32_t c)
{
    if (c >= 'a' && c <= 'z') return c - 32;
    if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == ' ') return c;
    switch (c) {
    case '\n': case '\r': return 13;
    case '\b': return 8;
    case '\t': return 9;
    case '.': return 190; case ',': return 188; case '-': return 189; case '=': return 187;
    case ';': return 186; case '/': return 191; case '\'': return 222; case '[': return 219; case ']': return 221;
    default: return 0;
    }
}

static float age(const tpoint* p, double now) { return (float)((p->lifted ? p->t_end : now) - p->t0); }

void sg_touch_frame(sg_game* g, sg_view* view)
{
    sg_touch* t = g->touch;
    if (!t) return;
    read_settings(g, t);
    if (view) {
        uint32_t w, h;
        sg_view_size(view, &w, &h);
        t->vw = (float)w; t->vh = (float)h;
        sg_display_desc d = { .size = sizeof d };
        if (sg_view_get_display(view, &d) && d.scale > 0) {
            t->scale = d.scale;
            t->safe[0] = d.safe_left; t->safe[1] = d.safe_top; t->safe[2] = d.safe_right; t->safe[3] = d.safe_bottom;
        } else {
            t->scale = 1;
            t->safe[0] = t->safe[1] = t->safe[2] = t->safe[3] = 0;
        }
        if (getenv("SGPU_TOUCH_SCALE")) t->scale = (float)atof(getenv("SGPU_TOUCH_SCALE"));
    }
    double wall = sg_time_seconds();
    double step = g->paused || !t->wall_last ? wall - t->wall_last : g->frame_dt;
    if (!t->wall_last || step < 0) step = 0;
    if (step > 0.25) step = 0.25;
    t->clock += step;
    t->wall_last = wall;
    double now = t->clock;
    float slop = 12.0f * t->scale;

    /* a typed character: one key press a frame (the key is let go the next frame) */
    if (t->release_key) { sg_input_key(g, t->release_key, 0); t->release_key = 0; }
    if (t->release_shift) { sg_input_key(g, 16, 0); t->release_shift = false; }
    t->ui_typing = sg_ui_text_focus(g) != 0;
    t->ui_modal = sg_game_ui_modal(g) != 0;
    /* fingers in the stick's zone: the UI's answer, two of its frames after the pointer went there */
    for (int i = 0; i < SLOTS; i++) {
        tpoint* p = &t->p[i];
        if (!p->used || p->owner != OWN_PENDING) continue;
        uint32_t now = 0, snap = 0, hot = 0;
        bool known = sg_ui_pointer_state(g, &now, &snap, &hot);
        if (known && snap < p->pend_snap && g->frame - p->pend_frame < 12 && !t->ui_modal) continue;   /* not yet */
        bool ui = t->ui_modal || (known && hot >= p->pend_snap);
        if (!ui && !p->lifted && stick_shown(t)) {
            p->owner = OWN_STICK;
            t->stick_c[0] = p->sx; t->stick_c[1] = t->vh - p->sy;
            continue;
        }
        /* the game's: a tap (or a drag) on the UI, or a tap that lifted before the answer with no UI there */
        p->owner = OWN_GAME;
        if (t->primary < 0 && mouse_emulation(t)) {
            t->primary = i;
            t->mstate = 1;
            t->press_frame = g->frame;   /* the pointer has been there for a frame already */
            sg_input_mouse_move(g, p->x, p->y);
        }
    }
    /* the controls step aside (a modal UI, the game hid them): their fingers let go */
    for (int i = 0; i < SLOTS; i++) {
        tpoint* p = &t->p[i];
        if (!p->used || p->lifted) continue;
        bool gone = (p->owner == OWN_STICK && !stick_shown(t)) || (p->owner == OWN_BUTTON && !buttons_shown(t))
                 || (p->owner == OWN_MENU && !menu_shown(t)) || (p->owner == OWN_LOOK && !look_on(t));
        if (!gone) continue;
        if (p->owner == OWN_BUTTON && p->button >= 0) { t->buttons[p->button].down = false; sg_input_key(g, t->buttons[p->button].key, 0); }
        if (p->owner == OWN_MENU) { t->menu_down = false; sg_input_key(g, t->menu_key, 0); }
        p->lifted = true; p->cancelled = true; p->t_end = t->clock; p->ended_done = true;
    }
    t->typed = 0;
    if (t->text_n) {
        uint32_t c = t->text[0];
        memmove(t->text, t->text + 1, (--t->text_n) * sizeof t->text[0]);
        t->typed = c;
        uint32_t k = char_key(c);
        bool shift = c >= 'A' && c <= 'Z';
        if (k) {
            if (shift) sg_input_key(g, 16, 1);
            sg_input_key(g, k, 1);
            t->release_key = k;
            t->release_shift = shift;   /* held through the frame that sees the key (UI text fields read Shift then) */
        }
        for (int a = 0; a < 2; a++) t->acc[a].lp[3] = (float)c;
    }

    /* the mouse emulation: the press a frame after the finger arrived (the game sees the pointer there first), the
       release a frame after the press at the earliest (a tap shorter than a frame still clicks) */
    if (t->primary >= 0) {
        tpoint* p = &t->p[t->primary];
        if (t->mstate == 1 && g->frame >= t->press_frame) { sg_input_mouse_button(g, 0, 1); t->mstate = 2; t->press_frame = g->frame + 1; }
        else if (t->mstate == 2 && p->lifted && g->frame >= t->press_frame) { sg_input_mouse_button(g, 0, 0); t->primary = -1; t->mstate = 0; }
    }
    if (t->click == 2) { sg_input_mouse_button(g, 0, 0); t->click = 0; }
    else if (t->click == 1) { sg_input_mouse_button(g, 0, 1); t->click = 2; }

    /* the stick, the look area */
    layout(t);
    bool stick_found = false;
    for (int i = 0; i < SLOTS; i++) {
        tpoint* p = &t->p[i];
        if (!p->used) continue;
        if (p->owner == OWN_STICK && !p->lifted) {
            stick_found = true;
            float dx = p->x - t->stick_c[0], dy = (t->vh - p->y) - t->stick_c[1];
            float d = sqrtf(dx * dx + dy * dy);
            if (d > t->reach) { dx *= t->reach / d; dy *= t->reach / d; }
            t->stick_knob[0] = dx; t->stick_knob[1] = dy;
            t->stick_v[0] = dx / t->reach; t->stick_v[1] = -dy / t->reach;   /* y up */
        }
        if (p->owner == OWN_LOOK) {
            float dx = p->x - p->gx, dy = p->y - p->gy;
            if (dx != 0 || dy != 0) sg_input_mouse_delta(g, dx * t->look_sens, -dy * t->look_sens);   /* raw mouse motion is y down */
            if (p->lifted && !p->ended_done && !p->cancelled && p->travel < slop && age(p, now) < TAP_TIME) {
                sg_input_mouse_move(g, p->x, p->y);   /* the pointer this frame, the press the next, the release after */
                t->click = 1;
            }
            if (p->lifted) p->ended_done = true;
        }
    }
    if (!stick_found) { t->stick_v[0] = t->stick_v[1] = 0; t->stick_knob[0] = t->stick_knob[1] = 0; }
    if (t->stick_on) {   /* (a hidden stick has no finger: its keys let go) */
        bool want[4] = { t->stick_v[1] > PUSH, t->stick_v[0] < -PUSH, t->stick_v[1] < -PUSH, t->stick_v[0] > PUSH };   /* up, left, down, right */
        for (int k = 0; k < 4; k++)
            if (want[k] != t->stick_held[k]) { t->stick_held[k] = want[k]; sg_input_key(g, t->stick_keys[k], want[k] ? 1 : 0); }
    }

    /* gestures, over the game's fingers */
    int live[SLOTS], nl = 0;
    for (int i = 0; i < SLOTS; i++) {
        tpoint* p = &t->p[i];
        if (!p->used || p->owner != OWN_GAME) continue;
        if (!p->lifted) {
            if (!p->long_fired && p->travel < slop && now - p->t0 > LONG_TIME) {
                p->long_fired = true;
                for (int a = 0; a < 2; a++) { t->acc[a].lp[0] = p->x; t->acc[a].lp[1] = p->y; t->acc[a].lp[2] = 1; }
            }
            live[nl++] = i;
        } else if (!p->ended_done) {
            p->ended_done = true;
            float dur = age(p, now);
            if (!p->cancelled && p->travel < slop && dur < TAP_TIME && !p->long_fired) {
                float ddx = p->x - t->last_tap[0], ddy = p->y - t->last_tap[1];
                bool dbl = now - t->last_tap_t < DOUBLE_TIME && ddx * ddx + ddy * ddy < (40 * t->scale) * (40 * t->scale);
                for (int a = 0; a < 2; a++) { t->acc[a].tap[0] = p->x; t->acc[a].tap[1] = p->y; t->acc[a].tap[2] = dbl ? 2.0f : 1.0f; }
                t->last_tap_t = dbl ? -1e9 : now;   /* a third tap starts over */
                t->last_tap[0] = p->x; t->last_tap[1] = p->y;
            }
            float ex = p->x - p->sx, ey = p->y - p->sy, el = sqrtf(ex * ex + ey * ey);
            if (!p->cancelled && el > 50.0f * t->scale && dur < SWIPE_TIME && dur > 0) {
                for (int a = 0; a < 2; a++) { t->acc[a].swipe[0] = ex / el; t->acc[a].swipe[1] = ey / el; t->acc[a].swipe[2] = el / dur; t->acc[a].swipe[3] = 1; }
            }
        }
    }
    /* sort the live ones by when they began */
    for (int a = 1; a < nl; a++)
        for (int b = a; b > 0 && t->p[live[b]].order < t->p[live[b - 1]].order; b--) { int s = live[b]; live[b] = live[b - 1]; live[b - 1] = s; }
    t->pan_active = false;
    if (nl == 1) {
        tpoint* p = &t->p[live[0]];
        if (p->travel >= slop) {
            t->pan_active = true;
            for (int a = 0; a < 2; a++) { t->acc[a].pan[0] += p->x - p->gx; t->acc[a].pan[1] += p->y - p->gy; t->acc[a].pan[2] = 1; t->acc[a].any_pan = true; }
        }
    }
    if (nl >= 2) {
        tpoint* p0 = &t->p[live[0]];
        tpoint* p1 = &t->p[live[1]];
        float dx = p1->x - p0->x, dy = p1->y - p0->y;
        float d = sqrtf(dx * dx + dy * dy), an = atan2f(dy, dx) * 57.29578f;
        if (t->pair[0] != p0->id || t->pair[1] != p1->id || !t->pinch_active) {
            t->pair[0] = p0->id; t->pair[1] = p1->id;
            t->pair_d0 = t->pair_d = d > 1 ? d : 1;
            t->pair_a0 = t->pair_a = an;
            t->pinch_total = 1; t->rot_total = 0;
            t->pinch_active = true;
        } else {
            float f = d > 1 ? d / t->pair_d : 1;
            float r = an - t->pair_a;
            if (r > 180) r -= 360;
            if (r < -180) r += 360;
            t->pair_d = d > 1 ? d : t->pair_d;
            t->pair_a = an;
            t->pinch_total = t->pair_d / t->pair_d0;
            t->rot_total += r;
            float mx = ((p0->x - p0->gx) + (p1->x - p1->gx)) * 0.5f, my = ((p0->y - p0->gy) + (p1->y - p1->gy)) * 0.5f;
            for (int a = 0; a < 2; a++) {
                t->acc[a].pinch[0] = (t->acc[a].any_pinch ? t->acc[a].pinch[0] : 1.0f) * f;
                t->acc[a].pinch[2] += r;
                t->acc[a].any_pinch = true;
                t->acc[a].pan[0] += mx; t->acc[a].pan[1] += my; t->acc[a].pan[2] = 2; t->acc[a].any_pan = true;
            }
            t->pan_active = true;
        }
        for (int a = 0; a < 2; a++) { t->acc[a].pinchc[0] = (p0->x + p1->x) * 0.5f; t->acc[a].pinchc[1] = (p0->y + p1->y) * 0.5f; }
    } else {
        t->pinch_active = false;
    }
    for (int i = 0; i < SLOTS; i++) if (t->p[i].used) { t->p[i].gx = t->p[i].x; t->p[i].gy = t->p[i].y; }

    /* control fingers that lifted are done with */
    for (int i = 0; i < SLOTS; i++)
        if (t->p[i].used && t->p[i].lifted && t->p[i].owner != OWN_GAME && t->p[i].owner != OWN_PENDING && i != t->primary) t->p[i].used = false;
}

void sg_touch_block(sg_game* g, int variant, float* out)
{
    memset(out, 0, SG_TOUCH_TEXELS * 4 * sizeof(float));
    sg_touch* t = g->touch;
    if (!t) return;
    float rw = (float)g->render_w, rh = (float)g->render_h;
    float kx = t->vw > 0 ? rw / t->vw : 1, ky = t->vh > 0 ? rh / t->vh : 1;
    int c = variant == 0 ? 0 : 1;
    const tacc* a = &t->acc[c];
    bool edges = variant != 2;
    double now = t->clock;
    /* the game's fingers, oldest first */
    int list[SLOTS], n = 0;
    for (int i = 0; i < SLOTS; i++) if (t->p[i].used && t->p[i].owner == OWN_GAME) list[n++] = i;
    for (int x = 1; x < n; x++)
        for (int y = x; y > 0 && t->p[list[y]].order < t->p[list[y - 1]].order; y--) { int s = list[y]; list[y] = list[y - 1]; list[y - 1] = s; }
    int shown = 0;
    for (int k = 0; k < n && shown < SG_TOUCH_MAX; k++) {
        const tpoint* p = &t->p[list[k]];
        int phase;
        if (!p->seen_began[c] && edges) phase = SG_TOUCH_BEGAN;
        else if (p->lifted) {
            if (p->seen_end[c]) continue;   /* (the tick passes of a frame without ticks: still to be seen) */
            phase = p->cancelled ? SG_TOUCH_CANCELLED : SG_TOUCH_ENDED;
        } else phase = SG_TOUCH_MOVED;
        float* o = out + (10 + 3 * shown) * 4;
        o[0] = p->x * kx; o[1] = p->y * ky; o[2] = (float)p->id; o[3] = (float)phase;
        o[4] = p->sx * kx; o[5] = p->sy * ky;
        if (variant == 0) { o[6] = (p->x - p->fx) * kx; o[7] = (p->y - p->fy) * ky; }
        else if (variant == 1) { o[6] = (p->x - p->tx) * kx; o[7] = (p->y - p->ty) * ky; }
        o[8] = p->pressure > 0 ? p->pressure : 1.0f; o[9] = p->radius * kx; o[10] = age(p, now);
        shown++;
    }
    uint32_t flags = (t->touch_screen ? 1u : 0u) | (controls_shown(t) ? 2u : 0u) | (mouse_emulation(t) ? 4u : 0u) | (t->keyboard ? 8u : 0u) | (t->ui_typing ? 16u : 0u)
                   | (t->hidden & 15u) << 5;   /* 32 stick, 64 buttons, 128 menu, 256 look: hidden by the game */
    out[0] = (float)shown; out[1] = (float)flags; out[2] = t->stick_v[0]; out[3] = t->stick_v[1];
    for (int k = 0; k < 3; k++) memcpy(out + (1 + k) * 4, t->motion[k], 16);
    if (edges) {
        out[16] = a->tap[0] * kx; out[17] = a->tap[1] * ky; out[18] = a->tap[2];
        memcpy(out + 20, a->swipe, 16);
        out[22] *= kx;
        out[36] = a->lp[0] * kx; out[37] = a->lp[1] * ky; out[38] = a->lp[2]; out[39] = a->lp[3];
        out[24] = a->pan[0] * kx; out[25] = a->pan[1] * ky;
        out[28] = a->any_pinch ? a->pinch[0] : 1.0f; out[30] = a->pinch[2];
    } else {
        out[28] = 1.0f;
    }
    out[26] = a->pan[2] > 0 ? a->pan[2] : (t->pan_active ? 1.0f : 0.0f); out[27] = t->pan_active ? 1.0f : 0.0f;
    out[29] = t->pinch_active ? t->pinch_total : 1.0f; out[31] = t->pinch_active ? 1.0f : 0.0f;
    out[32] = a->pinchc[0] * kx; out[33] = a->pinchc[1] * ky; out[34] = t->pinch_active ? t->rot_total : 0.0f;
}

void sg_touch_consumed(sg_game* g, bool ticks_ran)
{
    sg_touch* t = g->touch;
    if (!t) return;
    double now = t->clock;
    for (int i = 0; i < SLOTS; i++) {
        tpoint* p = &t->p[i];
        if (!p->used) continue;
        for (int c = 0; c < (ticks_ran ? 2 : 1); c++) {
            if (p->seen_began[c]) { if (p->lifted) p->seen_end[c] = true; }
            else p->seen_began[c] = true;
        }
        p->fx = p->x; p->fy = p->y;
        if (ticks_ran) { p->tx = p->x; p->ty = p->y; }
        if (p->owner == OWN_GAME && p->lifted && i != t->primary && ((p->seen_end[0] && p->seen_end[1]) || now - p->t_end > 1.0)) p->used = false;
    }
    float typed = t->acc[1].lp[3];
    memset(&t->acc[0], 0, sizeof t->acc[0]);
    if (ticks_ran) memset(&t->acc[1], 0, sizeof t->acc[1]);
    else t->acc[1].lp[3] = typed;
}

/* ------------------------------------------------------------------ the on-screen controls, drawn */

/* 5x7 glyphs, rows top to bottom, 5 bits each (the high bit the left column) */
static const struct { char c; uint8_t rows[7]; } k_font[] = {
    { 'A', { 14, 17, 17, 31, 17, 17, 17 } }, { 'B', { 30, 17, 17, 30, 17, 17, 30 } }, { 'C', { 14, 17, 16, 16, 16, 17, 14 } },
    { 'D', { 30, 17, 17, 17, 17, 17, 30 } }, { 'E', { 31, 16, 16, 30, 16, 16, 31 } }, { 'F', { 31, 16, 16, 30, 16, 16, 16 } },
    { 'G', { 14, 17, 16, 23, 17, 17, 15 } }, { 'H', { 17, 17, 17, 31, 17, 17, 17 } }, { 'I', { 14, 4, 4, 4, 4, 4, 14 } },
    { 'J', { 7, 2, 2, 2, 2, 18, 12 } },      { 'K', { 17, 18, 20, 24, 20, 18, 17 } }, { 'L', { 16, 16, 16, 16, 16, 16, 31 } },
    { 'M', { 17, 27, 21, 21, 17, 17, 17 } }, { 'N', { 17, 17, 25, 21, 19, 17, 17 } }, { 'O', { 14, 17, 17, 17, 17, 17, 14 } },
    { 'P', { 30, 17, 17, 30, 16, 16, 16 } }, { 'Q', { 14, 17, 17, 17, 21, 18, 13 } }, { 'R', { 30, 17, 17, 30, 20, 18, 17 } },
    { 'S', { 15, 16, 16, 14, 1, 1, 30 } },   { 'T', { 31, 4, 4, 4, 4, 4, 4 } },       { 'U', { 17, 17, 17, 17, 17, 17, 14 } },
    { 'V', { 17, 17, 17, 17, 17, 10, 4 } },  { 'W', { 17, 17, 17, 21, 21, 21, 10 } }, { 'X', { 17, 17, 10, 4, 10, 17, 17 } },
    { 'Y', { 17, 17, 17, 10, 4, 4, 4 } },    { 'Z', { 31, 1, 2, 4, 8, 16, 31 } },
    { '0', { 14, 17, 19, 21, 25, 17, 14 } }, { '1', { 4, 12, 4, 4, 4, 4, 14 } },      { '2', { 14, 17, 1, 2, 4, 8, 31 } },
    { '3', { 31, 2, 4, 2, 1, 17, 14 } },     { '4', { 2, 6, 10, 18, 31, 2, 2 } },     { '5', { 31, 16, 30, 1, 1, 17, 14 } },
    { '6', { 6, 8, 16, 30, 17, 17, 14 } },   { '7', { 31, 1, 2, 4, 8, 8, 8 } },       { '8', { 14, 17, 17, 14, 17, 17, 14 } },
    { '9', { 14, 17, 17, 15, 1, 2, 12 } },
    { '-', { 0, 0, 0, 31, 0, 0, 0 } },       { '+', { 0, 4, 4, 31, 4, 4, 0 } },       { '!', { 4, 4, 4, 4, 4, 0, 4 } },
    { '?', { 14, 17, 1, 2, 4, 0, 4 } },      { '.', { 0, 0, 0, 0, 0, 12, 12 } },      { '<', { 2, 4, 8, 16, 8, 4, 2 } },
    { '>', { 8, 4, 2, 1, 2, 4, 8 } },        { '^', { 4, 10, 17, 0, 0, 0, 0 } },      { '*', { 0, 4, 21, 14, 21, 4, 0 } },
    { '/', { 1, 1, 2, 4, 8, 16, 16 } },      { '#', { 10, 10, 31, 10, 31, 10, 10 } },
};

static void glyph(char c, uint32_t* lo, uint32_t* hi)
{
    *lo = *hi = 0;
    if (c >= 'a' && c <= 'z') c = (char)(c - 32);
    for (size_t i = 0; i < sizeof k_font / sizeof k_font[0]; i++)
        if (k_font[i].c == c) {
            for (int r = 0; r < 6; r++) *lo |= (uint32_t)k_font[i].rows[r] << (r * 5);
            *hi = k_font[i].rows[6];
            return;
        }
}

typedef struct shape { float geo[4]; float col[4]; uint32_t glyphs[8]; } shape;   /* 64 bytes */
typedef struct overlay { uint32_t count, pad[3]; float opacity, scale, pad2[2]; shape s[MAX_SHAPES]; } overlay;
_Static_assert(sizeof(overlay) == 32 + 64 * MAX_SHAPES, "touch overlay layout (touch_overlay.frag)");

enum { K_BASE = 1, K_KNOB = 2, K_BUTTON = 3, K_MAIN = 4, K_MENU = 5, K_DOT = 6 };

static shape* add(overlay* o, int kind, float cx, float cy, float r, float pressed)
{
    if (o->count >= MAX_SHAPES) return NULL;
    shape* s = &o->s[o->count++];
    memset(s, 0, sizeof *s);
    s->geo[0] = cx; s->geo[1] = cy; s->geo[2] = r; s->geo[3] = (float)kind;
    s->col[0] = pressed; s->col[1] = 1;
    return s;
}

uint32_t sg_touch_overlay_bytes(void) { return (uint32_t)sizeof(overlay); }

/* The shapes to draw this frame into dst (sg_touch_overlay_bytes), or 0: nothing to draw. */
uint32_t sg_touch_overlay(sg_game* g, void* dst)
{
    sg_touch* t = g->touch;
    if (!t) return 0;
    read_settings(g, t);
    bool controls = controls_shown(t);
    if (!controls && !t->show_touches) return 0;
    overlay* o = dst;
    memset(o, 0, sizeof *o);
    o->opacity = t->opacity;
    o->scale = t->scale * t->size;
    layout(t);
    if (controls) {
        if (stick_shown(t)) {
            bool held = t->stick_v[0] != 0 || t->stick_v[1] != 0;
            for (int i = 0; i < SLOTS; i++) if (t->p[i].used && !t->p[i].lifted && t->p[i].owner == OWN_STICK) held = true;
            shape* b = add(o, K_BASE, t->stick_c[0], t->stick_c[1], t->stick_r, held ? 1.0f : 0.0f);
            if (b && t->floating && !held) b->col[1] = 0.6f;
            add(o, K_KNOB, t->stick_c[0] + t->stick_knob[0], t->stick_c[1] + t->stick_knob[1], t->knob_r, held ? 1.0f : 0.0f);
        }
        for (uint32_t i = 0; i < (buttons_shown(t) ? t->button_count : 0); i++) {
            const tbutton* b = &t->buttons[i];
            shape* s = add(o, b->main ? K_MAIN : K_BUTTON, b->cx, b->cy, b->r, b->down ? 1.0f : 0.0f);
            if (!s) break;
            uint32_t n = 0;
            for (const char* c = b->label; *c && n < 4; c++, n++) glyph(*c, &s->glyphs[n * 2], &s->glyphs[n * 2 + 1]);
            s->col[2] = (float)n;
        }
        if (menu_shown(t)) {
            float cx, cy, h;
            menu_rect(t, &cx, &cy, &h);
            add(o, K_MENU, cx, cy, h, t->menu_down ? 1.0f : 0.0f);
        }
    }
    if (t->show_touches)
        for (int i = 0; i < SLOTS; i++)
            if (t->p[i].used && !t->p[i].lifted)
                add(o, K_DOT, t->p[i].x, t->vh - t->p[i].y, 18.0f * t->scale, t->p[i].owner == OWN_GAME ? 0.0f : 1.0f);
    return o->count;
}

sg_pipeline* sg_touch_pipeline(sg_game* g)
{
    sg_touch* t = g->touch;
    if (!t || t->pipe_failed) return NULL;
    if (t->pipe_ok) return &t->pipe;
    sg_spirv vs = { (uint32_t*)sg_spv_fullscreen_vert, sizeof sg_spv_fullscreen_vert };
    sg_spirv fs = { (uint32_t*)sg_spv_touch_overlay_frag, sizeof sg_spv_touch_overlay_frag };
    sg_binding_layout b = { 0, SG_BIND_UNIFORM_BUFFER };
    sg_graphics_desc d = {
        .vs = &vs, .fs = &fs, .bindings = &b, .binding_count = 1, .push_bytes = 16,
        .color_formats = { VK_FORMAT_R8G8B8A8_UNORM }, .color_count = 1,
        .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE, .blend_alpha = true, .blend_premultiplied = true,
    };
    if (sg_graphics_pipeline_create(g->ctx, &d, &t->pipe) != SG_OK) {
        sg_log(g->ctx, SG_LOG_ERROR, "touch overlay pipeline: %s", sg_last_error());
        t->pipe_failed = true;
        return NULL;
    }
    t->pipe_ok = true;
    return &t->pipe;
}
