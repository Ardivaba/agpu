/*
 * sgpu-player for macOS — runs an A&GPU project in a Cocoa window (Vulkan on Metal through MoltenVK), or headless
 * into an offscreen view for tests. The sibling of src/player/main.c (Windows).
 *
 * Multiplayer: --host [PORT] hosts a room (UDP for native peers, browser signalling + WebRTC on the same port, LAN
 * announce) and prints its join code; --join CODE|LINK|HOST[:PORT] joins; --name NAME. A dedicated server is
 * `sgpu-player <project> --headless --host --realtime --frames 0` (0 = run until killed). --event-log FILE writes every
 * event (headless) as "frame type a b c x y z w".
 *
 *   sgpu-player [project_dir_or_json] [--width W --height H] [--fullscreen] [--validation]
 *               [--headless --frames N --dt seconds --screenshot out.png] [--input "F:KEY:DOWN;..."] [--scene NAME]
 *               [--assets-root DIR] [--tools DIR] [--cache DIR] [--pixels] [--dump-components FILE]
 *
 * The window renders at point size (a 1280x720 window is 1280x720 pixels, scaled up by the display on Retina);
 * --pixels renders every device pixel. A click in the window takes the mouse (the cursor hides and the game gets raw
 * motion: mouse look), Esc gives it back; --no-pointer-lock keeps the cursor. R reloads the project (hot reload after
 * an edit), Cmd+Q or closing the window quits. P records the window with its sound to an .mp4 on the Desktop (again:
 * pause / resume), O saves it; the top right shows REC / PAUSED / Saved. Headless: --record-start F / --record-stop F
 * record frames on the --dt clock, --record-dir chooses the folder.
 * F10 pauses the game and opens the sound room over it (soundroom.m, --sound-room N: at frame N).
 * F1, Control+T or Cmd+E opens the code editor over the game (editor.m): the project's component files with what the engine
 * generates from them beside, Cmd+S saves and hot-reloads. It is part of the frame, so recordings show it. Keys reach the game as JavaScript key codes, the mouse with a bottom-left origin, as on Windows.
 *
 * Shader compilers: --tools, $SGPU_TOOL_DIR, or .toolchain above the executable (build.mjs links
 * Homebrew's glslang there; not Homebrew's bin folder itself, whose gsc is Ghostscript, not the GPU# compiler). A
 * shipped game has none and runs from its SPIR-V cache.
 * Headless mode prints one line "SGPU_RESULT {json}" like the Windows player.
 */
#import <Cocoa/Cocoa.h>
#import <QuartzCore/CAMetalLayer.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include "sgpu.h"
#import "editor.h"
#import "soundroom.h"

/* kind: 0 a key, 1 raw mouse motion, 2 the pointer (top-left view px), 3 a finger, 4 gravity (device motion), 5 text */
typedef struct key_action { uint64_t frame; uint32_t key; int down; bool motion; float dx, dy; int kind; uint32_t id; int phase; float gz; char text[24]; } key_action;

typedef struct options {
    char project[1024], assets_root[1024], tools[1024], cache[1024], screenshot[1024], input[65536], dump[1024], anim_debug[1100], record_dir[1024], editor_do[2048], shots[1024], scene[256];
    long long record_start, record_stop;   /* headless: frames, -1 = not asked for */
    struct { long long frame; char target[1024], source[1024]; } edits[8];   /* --edit-at FRAME:TARGET=SOURCE */
    int edit_count;
    uint32_t width, height;
    uint64_t frames;
    double dt;
    bool headless, validation, fullscreen, pixels, no_lock, editor, background, touch;
    long long sound_room;          /* --sound-room N: opens it at frame N (tests) */
    float display_scale, safe[4];
    uint32_t orientation;          /* --orientation: SG_ORIENTATION_* */
    long long suspend_at, suspend_frames;   /* --suspend-at F[:N]: suspended before frame F for N frames (headless) */
    bool baked;                    /* --baked: SG_CONTEXT_BAKED_ONLY */
    char data_dir[1024];           /* --data-dir: sg_set_file_system(game_root = the project, data_dir = this) */
    float frame_rate;              /* --frame-rate HZ: sg_view_set_frame_rate */
    bool realtime;          /* --realtime: headless frame f starts at f * dt wall seconds (--pace S: every S seconds) */
    double pace;
    long long quit_after;   /* a window: frames to run, then (a screenshot and) quit; 0 = until closed */
    int  host_port;         /* --host [PORT]: -1 = don't host, 0 = the project's port */
    char join[512], name[64], event_log[1024];
    int  signal_port;       /* --signal [PORT]: run the signalling server only (no game) */
    char cert[1024], key[1024];
} options;

static sg_context* g_ctx;
static sg_game*    g_game;
static sg_view*    g_view;
static bool        g_running = true;
static void set_lock(bool on);
static void toggle_editor(void);

static void log_cb(void* user, int32_t level, const char* message)
{
    (void)user;
    static const char* names[] = { "debug", "info", "warn", "error" };
    if (level <= SG_LOG_DEBUG) return;
    fprintf(stderr, "[sgpu %s] %s\n", names[level > 3 ? 3 : level], message);
    editor_log(level, message);
}

static bool exists(const char* p) { struct stat st; return stat(p, &st) == 0; }

static void usage(void)
{
    printf("sgpu-player [project_dir_or_json] [--width W --height H] [--fullscreen] [--validation] [--pixels]\n"
           "            [--headless --frames N --dt seconds --screenshot out.png] [--input \"F:KEY:DOWN;F:m:DX:DY;F:p:X:Y;F:T:ID:b|m|e|c:X:Y;F:g:GX:GY:GZ;F:t:TEXT;...\"] [--scene NAME]\n"
           "            [--touch] [--display-scale S | --scale S] [--safe-area L,T,R,B] [--orientation portrait|landscape|...]\n"
           "            [--suspend-at FRAME[:FRAMES]] [--baked] [--data-dir DIR] [--frame-rate HZ]   (phones: docs/mobile.md)\n"
           "            [--realtime | --pace SECONDS]   (headless: frames keep wall-clock pace)  [--audio-capture out.wav]\n"
           "            [--assets-root DIR] [--tools DIR] [--cache DIR]\n"
           "            [--host [PORT] | --join CODE|LINK|HOST[:PORT]] [--name NAME] [--event-log FILE]   (multiplayer; --frames 0 = forever)\n"
           "sgpu-player --signal [PORT] [--cert cert.pem --key key.pem]   (the self-hostable signalling server only)\n");
}

static bool parse_args(options* o, int argc, char** argv)
{
    o->width = 1280; o->height = 720; o->frames = 60; o->dt = 1.0 / 60.0;
    o->record_start = o->record_stop = -1;
    o->suspend_at = -1;
    o->host_port = -1;
    for (int i = 1; i < argc; i++) {
        const char* a = argv[i];
        const char* v = i + 1 < argc ? argv[i + 1] : NULL;
#define STR(name, field) if (!strcmp(a, name)) { if (!v) return false; snprintf(o->field, sizeof o->field, "%s", v); i++; continue; }
        STR("--assets-root", assets_root) STR("--tools", tools) STR("--cache", cache) STR("--screenshot", screenshot) STR("--input", input) STR("--dump-components", dump) STR("--anim-debug", anim_debug) STR("--record-dir", record_dir) STR("--editor-do", editor_do) STR("--screenshots", shots) STR("--scene", scene)
#undef STR
        if (!strcmp(a, "--width")) { if (!v) return false; o->width = (uint32_t)atoi(v); i++; }
        else if (!strcmp(a, "--height")) { if (!v) return false; o->height = (uint32_t)atoi(v); i++; }
        else if (!strcmp(a, "--frames")) { if (!v) return false; o->frames = strtoull(v, NULL, 10); i++; }
        else if (!strcmp(a, "--dt")) { if (!v) return false; o->dt = atof(v); i++; }
        else if (!strcmp(a, "--edit-at")) {
            /* a scripted "save" (hot reload tests): before frame FRAME, TARGET gets the contents of SOURCE */
            if (!v || o->edit_count >= 8) return false;
            const char* colon = strchr(v, ':');
            const char* eq = colon ? strchr(colon, '=') : NULL;
            if (!eq) return false;
            o->edits[o->edit_count].frame = atoll(v);
            snprintf(o->edits[o->edit_count].target, sizeof o->edits[0].target, "%.*s", (int)(eq - colon - 1), colon + 1);
            snprintf(o->edits[o->edit_count].source, sizeof o->edits[0].source, "%s", eq + 1);
            o->edit_count++;
            i++;
        }
        else if (!strcmp(a, "--record-kbps")) { if (!v) return false; setenv("SGPU_RECORD_KBPS", v, 1); i++; }
        else if (!strcmp(a, "--record-start")) { if (!v) return false; o->record_start = atoll(v); i++; }
        else if (!strcmp(a, "--record-stop")) { if (!v) return false; o->record_stop = atoll(v); i++; }
        else if (!strcmp(a, "--headless")) o->headless = true;
        else if (!strcmp(a, "--realtime")) o->realtime = true;
        else if (!strcmp(a, "--audio-capture")) { if (!v) return false; setenv("SGPU_AUDIO_CAPTURE", v, 1); i++; }   /* the mix into a WAV on the game clock (audio_module.c) */
        else if (!strcmp(a, "--pace")) { if (!v) return false; o->pace = atof(v); o->realtime = o->pace > 0; i++; }
        else if (!strcmp(a, "--validation")) o->validation = true;
        else if (!strcmp(a, "--fullscreen")) o->fullscreen = true;
        else if (!strcmp(a, "--touch")) o->touch = true;   /* a touch screen: the engine's on-screen controls (docs/touch.md) */
        else if (!strcmp(a, "--display-scale") || !strcmp(a, "--scale")) { if (!v) return false; o->display_scale = (float)atof(v); i++; }
        else if (!strcmp(a, "--orientation")) {
            if (!v) return false;
            o->orientation = !strcmp(v, "portrait") ? SG_ORIENTATION_PORTRAIT : !strcmp(v, "landscape") ? SG_ORIENTATION_LANDSCAPE
                           : !strcmp(v, "portrait-upside-down") ? SG_ORIENTATION_PORTRAIT_UPSIDE_DOWN : !strcmp(v, "landscape-right") ? SG_ORIENTATION_LANDSCAPE_RIGHT
                           : (uint32_t)atoi(v);
            i++;
        }
        else if (!strcmp(a, "--suspend-at")) {
            if (!v) return false;
            o->suspend_at = atoll(v);
            const char* c = strchr(v, ':');
            o->suspend_frames = c ? atoll(c + 1) : 30;
            i++;
        }
        else if (!strcmp(a, "--baked")) o->baked = true;
        else if (!strcmp(a, "--data-dir")) { if (!v) return false; snprintf(o->data_dir, sizeof o->data_dir, "%s", v); i++; }
        else if (!strcmp(a, "--frame-rate")) { if (!v) return false; o->frame_rate = (float)atof(v); i++; }
        else if (!strcmp(a, "--safe-area")) { if (!v) return false; sscanf(v, "%f,%f,%f,%f", &o->safe[0], &o->safe[1], &o->safe[2], &o->safe[3]); i++; }
        else if (!strcmp(a, "--pixels")) o->pixels = true;
        else if (!strcmp(a, "--no-pointer-lock")) o->no_lock = true;
        else if (!strcmp(a, "--sound-room")) { if (!v) return false; o->sound_room = atoll(v); i++; }
        else if (!strcmp(a, "--editor")) o->editor = true;            /* open the code editor at start */
        else if (!strcmp(a, "--background")) o->background = true;    /* don't take the keyboard focus (tests) */
        else if (!strcmp(a, "--quit-after")) { if (!v) return false; o->quit_after = atoll(v); i++; }
        else if (!strcmp(a, "--host")) { o->host_port = 0; if (v && v[0] >= '0' && v[0] <= '9') { o->host_port = atoi(v); i++; } }
        else if (!strcmp(a, "--room")) { if (o->host_port < 0) o->host_port = 0; if (v && v[0] != '-') i++; }   /* --room [CODE]: hosting a room (codes are addresses) */
        else if (!strcmp(a, "--join")) { if (!v) return false; snprintf(o->join, sizeof o->join, "%s", v); i++; }
        else if (!strcmp(a, "--name")) { if (!v) return false; snprintf(o->name, sizeof o->name, "%s", v); i++; }
        else if (!strcmp(a, "--event-log")) { if (!v) return false; snprintf(o->event_log, sizeof o->event_log, "%s", v); i++; }
        else if (!strcmp(a, "--signal")) { o->signal_port = 27100; if (v && v[0] >= '0' && v[0] <= '9') { o->signal_port = atoi(v); i++; } }
        else if (!strcmp(a, "--cert")) { if (!v) return false; snprintf(o->cert, sizeof o->cert, "%s", v); i++; }
        else if (!strcmp(a, "--key")) { if (!v) return false; snprintf(o->key, sizeof o->key, "%s", v); i++; }
        else if (!strcmp(a, "--help") || !strcmp(a, "-h")) return false;
        else if (a[0] == '-') { fprintf(stderr, "unknown option %s\n", a); return false; }
        else snprintf(o->project, sizeof o->project, "%s", a);
    }
    return o->width > 0 && o->height > 0 && o->dt > 0;
}

static void exe_dir(char* out, size_t cap)
{
    char raw[1024], real[1024];
    uint32_t n = sizeof raw;
    out[0] = 0;
    if (_NSGetExecutablePath(raw, &n) != 0) return;
    if (!realpath(raw, real)) snprintf(real, sizeof real, "%s", raw);
    char* s = strrchr(real, '/');
    if (s) *s = 0;
    snprintf(out, cap, "%s", real);
}

static void find_tools(options* o)
{
    if (o->tools[0]) return;
    const char* env = getenv("SGPU_TOOL_DIR");
    if (env && env[0]) { snprintf(o->tools, sizeof o->tools, "%s", env); return; }
    char dir[1024], p[1200];
    exe_dir(dir, sizeof dir);
    for (int up = 0; up < 4 && dir[0]; up++) {
        snprintf(p, sizeof p, "%s/.toolchain/glslang/bin/glslang", dir);
        if (exists(p)) { snprintf(o->tools, sizeof o->tools, "%s/.toolchain", dir); return; }
        char* s = strrchr(dir, '/');
        if (!s) break;
        *s = 0;
    }
}

/* "F:KEY:DOWN;..." (frame, JS key code, 1 = down / 0 = up) and "F:m:DX:DY" (raw mouse motion), as the Windows player's
   --input */
static int parse_input(const char* s, key_action* out, int max)
{
    int n = 0;
    while (*s && n < max) {
        unsigned long long f; unsigned key; int down; float dx, dy;
        unsigned id; char ph; float x, y, z;
        if (sscanf(s, "%llu:m:%f:%f", &f, &dx, &dy) == 3) out[n++] = (key_action){ .frame = f, .motion = true, .dx = dx, .dy = dy, .kind = 1 };   /* raw mouse motion */
        else if (sscanf(s, "%llu:p:%f:%f", &f, &dx, &dy) == 3) out[n++] = (key_action){ .frame = f, .dx = dx, .dy = dy, .kind = 2 };     /* the pointer, top-left px */
        /* a finger: F:T:ID:PHASE:X:Y, PHASE b(egan) m(oved) e(nded) c(ancelled) or 0-3, X Y view pixels from the top left */
        else if (sscanf(s, "%llu:T:%u:%c:%f:%f", &f, &id, &ph, &x, &y) == 5)
            out[n++] = (key_action){ .frame = f, .kind = 3, .id = id, .dx = x, .dy = y,
                                     .phase = ph == 'b' ? 0 : ph == 'm' ? 1 : ph == 'e' ? 2 : ph == 'c' ? 3 : ph - '0' };
        else if (sscanf(s, "%llu:g:%f:%f:%f", &f, &x, &y, &z) == 4) out[n++] = (key_action){ .frame = f, .kind = 4, .dx = x, .dy = y, .gz = z };   /* gravity, m/s^2 screen axes */
        else if (sscanf(s, "%llu:t:", &f) == 1 && strstr(s, ":t:") && strstr(s, ":t:") < (strchr(s, ';') ? strchr(s, ';') : s + strlen(s))) {   /* typed text up to the next ';' */
            key_action k = { .frame = f, .kind = 5 };
            const char* b = strstr(s, ":t:") + 3;
            size_t len = strcspn(b, ";");
            snprintf(k.text, sizeof k.text, "%.*s", (int)(len < sizeof k.text - 1 ? len : sizeof k.text - 1), b);
            out[n++] = k;
        }
        else if (sscanf(s, "%llu:%u:%d", &f, &key, &down) == 3) out[n++] = (key_action){ f, key, down };
        else { char word[8];   /* F:KEY:down / F:KEY:up, as the Windows player takes */
            if (sscanf(s, "%llu:%u:%7[a-z]", &f, &key, word) == 3 && (!strcmp(word, "down") || !strcmp(word, "up"))) out[n++] = (key_action){ f, key, word[0] == 'd' }; }
        s = strchr(s, ';');
        if (!s) break;
        s++;
    }
    return n;
}

/* macOS virtual key code (kVK_*, layout independent) -> JavaScript keyCode, as Shadertoy's keyboard texture */
static uint32_t js_key(unsigned short vk)
{
    static const struct { unsigned short vk; uint32_t js; } map[] = {
        { 0, 'A' }, { 1, 'S' }, { 2, 'D' }, { 3, 'F' }, { 4, 'H' }, { 5, 'G' }, { 6, 'Z' }, { 7, 'X' }, { 8, 'C' }, { 9, 'V' },
        { 11, 'B' }, { 12, 'Q' }, { 13, 'W' }, { 14, 'E' }, { 15, 'R' }, { 16, 'Y' }, { 17, 'T' }, { 18, '1' }, { 19, '2' },
        { 20, '3' }, { 21, '4' }, { 22, '6' }, { 23, '5' }, { 24, 187 }, { 25, '9' }, { 26, '7' }, { 27, 189 }, { 28, '8' },
        { 29, '0' }, { 30, 221 }, { 31, 'O' }, { 32, 'U' }, { 33, 219 }, { 34, 'I' }, { 35, 'P' }, { 36, 13 }, { 37, 'L' },
        { 38, 'J' }, { 39, 222 }, { 40, 'K' }, { 41, 186 }, { 42, 220 }, { 43, 188 }, { 44, 191 }, { 45, 'N' }, { 46, 'M' },
        { 47, 190 }, { 48, 9 }, { 49, 32 }, { 50, 192 }, { 51, 8 }, { 53, 27 }, { 55, 91 }, { 56, 16 }, { 57, 20 }, { 58, 18 },
        { 59, 17 }, { 60, 16 }, { 61, 18 }, { 62, 17 }, { 117, 46 }, { 115, 36 }, { 119, 35 }, { 116, 33 }, { 121, 34 },
        { 122, 112 }, { 120, 113 }, { 99, 114 }, { 118, 115 }, { 96, 116 }, { 97, 117 }, { 98, 118 }, { 100, 119 },
        { 101, 120 }, { 109, 121 }, { 103, 122 }, { 111, 123 }, { 123, 37 }, { 126, 38 }, { 124, 39 }, { 125, 40 },
    };
    for (size_t i = 0; i < sizeof map / sizeof *map; i++)
        if (map[i].vk == vk) return map[i].js;
    return 0;
}

/* ------------------------------------------------------------------ video recorder
 * P (project.json "sgpu.recorder.key") starts recording what the window shows, with its sound, into
 * <Desktop>/<Project>_YYYY-MM-DD_HH-MM-SS.mp4 ("sgpu.recorder.dir" or --record-dir elsewhere), then pauses and resumes
 * it: the file is a clean cut of the recorded parts. O ("sgpu.recorder.saveKey") saves it. The presses are the
 * recorder's, not the game's (with Cmd / Ctrl / Option held they are the game's). As on Windows (src/player/main.c). */
static uint32_t g_rec_key = 'P', g_save_key = 'O';
static char     g_rec_dir[1024];

static uint32_t key_by_name(const char* s)
{
    if (!s || !s[0] || !strcasecmp(s, "none") || !strcasecmp(s, "off")) return 0;
    if (!s[1] && isalnum((unsigned char)s[0])) return (uint32_t)toupper((unsigned char)s[0]);
    if ((s[0] == 'F' || s[0] == 'f') && atoi(s + 1) >= 1 && atoi(s + 1) <= 24) return 111u + (uint32_t)atoi(s + 1);
    return 0;
}

static void recorder_setup(const options* o)
{
    char v[1024];
    if (sg_game_project_value(g_game, "sgpu.recorder.key", v, sizeof v)) g_rec_key = key_by_name(v);
    if (sg_game_project_value(g_game, "sgpu.recorder.saveKey", v, sizeof v)) g_save_key = key_by_name(v);
    if (g_save_key == g_rec_key) g_save_key = 0;
    if (sg_game_project_value(g_game, "sgpu.recorder.enabled", v, sizeof v) && !strcmp(v, "false")) g_rec_key = g_save_key = 0;
    if (o->record_dir[0]) snprintf(g_rec_dir, sizeof g_rec_dir, "%s", o->record_dir);
    else if (sg_game_project_value(g_game, "sgpu.recorder.dir", v, sizeof v) && v[0]) {
        /* "~/Movies" and absolute folders as they are; a relative one is the project's */
        if (v[0] == '~') snprintf(g_rec_dir, sizeof g_rec_dir, "%s%s", NSHomeDirectory().UTF8String, v + 1);
        else if (v[0] == '/') snprintf(g_rec_dir, sizeof g_rec_dir, "%s", v);
        else {
            char base[1024];
            snprintf(base, sizeof base, "%s", o->project);
            size_t n = strlen(base);
            if (n > 5 && !strcasecmp(base + n - 5, ".json")) { char* s = strrchr(base, '/'); if (s) *s = 0; else snprintf(base, sizeof base, "."); }
            snprintf(g_rec_dir, sizeof g_rec_dir, "%s/%s", base, v);
        }
    } else {
        NSString* desktop = NSSearchPathForDirectoriesInDomains(NSDesktopDirectory, NSUserDomainMask, YES).firstObject;
        snprintf(g_rec_dir, sizeof g_rec_dir, "%s", desktop ? desktop.UTF8String : NSHomeDirectory().UTF8String);
    }
}

static bool recording(bool* paused)
{
    sg_record_status st = { .size = sizeof st };
    bool on = g_view && sg_view_record_status(g_view, &st) == SG_OK && st.recording;
    if (paused) *paused = on && st.paused;
    return on;
}

/* P: start, or pause / resume the running recording */
static void recorder_toggle(const options* o)
{
    if (!g_view) return;
    bool paused = false;
    if (recording(&paused)) { sg_view_record_pause(g_view, paused ? 0 : 1); return; }
    char name[128];
    const char* gn = sg_game_name(g_game);
    snprintf(name, sizeof name, "%s", gn && gn[0] ? gn : "A&GPU");
    for (char* c = name; *c; c++) if (strchr("<>:\"/\\|?*", *c) || (unsigned char)*c < 32) *c = '_';
    time_t now = time(NULL);
    struct tm t;
    localtime_r(&now, &t);
    char path[1300];
    for (int n = 1; n < 100; n++) {
        char suffix[16] = "";
        if (n > 1) snprintf(suffix, sizeof suffix, "_%d", n);
        snprintf(path, sizeof path, "%s/%s_%04d-%02d-%02d_%02d-%02d-%02d%s.mp4", g_rec_dir, name, t.tm_year + 1900, t.tm_mon + 1, t.tm_mday,
                 t.tm_hour, t.tm_min, t.tm_sec, suffix);
        if (!exists(path)) break;
    }
    /* headless: every frame is one --dt of video and none is dropped; a window records the wall clock */
    sg_record_desc d = { .size = sizeof d, .path = path, .flags = o->headless ? SG_RECORD_NO_DROP : 0, .fixed_dt = o->headless ? o->dt : 0 };
    /* --record-kbps N or SGPU_RECORD_KBPS=N: the video bitrate (0 / unset = the recorder's own choice) */
    const char* kb = getenv("SGPU_RECORD_KBPS");
    if (kb && atoi(kb) > 0) d.video_kbps = (uint32_t)atoi(kb);
    if (sg_view_record_start(g_view, &d) != SG_OK) fprintf(stderr, "sgpu-player: recording failed: %s\n", sg_last_error());
}

static void print_record_status(void)
{
    sg_record_status st = { .size = sizeof st };
    if (sg_view_record_status(g_view, &st) != SG_OK || !st.path[0]) return;
    printf("SGPU_RECORD {\"path\":\"%s\",\"seconds\":%.3f,\"frames\":%llu,\"presented\":%llu,\"duplicated\":%llu,\"dropped\":%llu,\"bytes\":%llu,\"encoder\":\"%s\",\"stop_reason\":%d,\"error\":\"%s\"}\n",
           st.path, st.seconds, (unsigned long long)st.frames, (unsigned long long)st.presented, (unsigned long long)st.duplicated,
           (unsigned long long)st.dropped, (unsigned long long)st.bytes, st.encoder, st.stop_reason, st.error);
}

/* O: stop and save (a window finishes the file in the background and shows "Saved: ..."; headless waits for it) */
static void recorder_stop(const options* o, bool wait)
{
    if (!recording(NULL)) return;
    sg_view_record_stop(g_view, wait || o->headless);
    if (o->headless) print_record_status();
}

static int load_game(options* o, uint32_t ctx_flags)
{
    /* --data-dir: the project is a read-only game root, as on a phone or in a signed .app (nothing written inside it) */
    if (o->data_dir[0]) {
        char root[1024];
        snprintf(root, sizeof root, "%s", o->project);
        size_t n = strlen(root);
        if (n > 5 && !strcasecmp(root + n - 5, ".json")) { char* sl = strrchr(root, '/'); if (sl) *sl = 0; }
        sg_file_system_desc fs = { .size = sizeof fs, .game_root = root, .data_dir = o->data_dir };
        if (sg_set_file_system(&fs) != SG_OK) { fprintf(stderr, "sgpu-player: --data-dir: %s\n", sg_last_error()); return 1; }
    }
    if (o->baked) ctx_flags |= SG_CONTEXT_BAKED_ONLY;
    sg_context_desc cd = {
        .size = sizeof cd, .flags = ctx_flags | (o->validation ? SG_CONTEXT_VALIDATION : 0), .log = log_cb,
        .tool_dir = o->tools[0] ? o->tools : NULL, .cache_dir = o->cache[0] ? o->cache : NULL,
    };
    if (sg_context_create(&cd, &g_ctx) != SG_OK) { fprintf(stderr, "sgpu-player: %s\n", sg_last_error()); return 1; }
    sg_game_desc gd = { .size = sizeof gd };
    sg_result r = sg_game_load_ex(g_ctx, o->project, &gd, o->assets_root[0] ? o->assets_root : NULL, &g_game);
    if (r != SG_OK) {
        fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
        const char* d = g_game ? sg_game_diagnostics(g_game) : NULL;
        if (d && d[0]) fprintf(stderr, "%s\n", d);
        return 1;
    }
    /* --scene NAME: start in that scene of the project (sgpu.scenes) instead of its first */
    if (o->scene[0] && sg_game_load_scene(g_game, o->scene) != SG_OK) fprintf(stderr, "sgpu-player: --scene: %s\n", sg_last_error());
    /* multiplayer */
    if (o->name[0]) sg_net_set_name(g_game, o->name);
    if (o->host_port >= 0) {
        sg_net_room_desc rd = { .size = sizeof rd, .port = (uint16_t)o->host_port, .name = o->name[0] ? o->name : NULL };
        if (sg_net_host_room(g_game, &rd) != SG_OK) { fprintf(stderr, "sgpu-player: --host: %s\n", sg_last_error()); return 1; }
    }
    if (o->join[0] && sg_net_join(g_game, o->join, 0) != SG_OK) { fprintf(stderr, "sgpu-player: --join: %s\n", sg_last_error()); return 1; }
    return 0;
}

/* once per frame: the room's code when it is known, every event into --event-log */
static void net_frame(const options* o, uint64_t frame, FILE* elog)
{
    static bool announced;
    if (o->host_port >= 0 && !announced) {
        sg_net_info info = { .size = sizeof info };
        if (sg_net_get_info(g_game, &info) == SG_OK && info.address[0]) {
            announced = true;
            printf("SGPU_ROOM {\"code\":\"%s\",\"address\":\"%s\",\"link\":\"%s\",\"web\":%d,\"lan_only\":%d}\n", info.code, info.address, info.link,
                   (info.flags & SG_NET_INFO_WEB) ? 1 : 0, (info.flags & SG_NET_INFO_LAN_ONLY) ? 1 : 0);
            fflush(stdout);
        }
    }
    if (!elog) return;
    sg_event evs[256];
    uint32_t n = 0;
    while (sg_game_poll_events(g_game, evs, 256, &n) == SG_OK && n) {
        for (uint32_t i = 0; i < n; i++)
            fprintf(elog, "%llu %u %u %u %u %g %g %g %g\n", (unsigned long long)frame, evs[i].type, evs[i].a, evs[i].b, evs[i].c, evs[i].x, evs[i].y, evs[i].z, evs[i].w);
        if (n < 256) break;
    }
}

static void unload(void)
{
    if (g_view) sg_view_destroy(g_view);
    if (g_game) sg_game_destroy(g_game);
    if (g_ctx) sg_context_destroy(g_ctx);
    g_view = NULL; g_game = NULL; g_ctx = NULL;
}

/* the --input actions that aren't keys: the pointer, fingers, gravity, text (view pixels from the top left) */
static void scripted_input(const key_action* k, uint32_t view_h)
{
    if (k->kind == 2) sg_input_mouse_move(g_game, k->dx, (float)view_h - k->dy);
    else if (k->kind == 3) sg_input_touch(g_game, k->id, k->phase, k->dx, (float)view_h - k->dy, 0, 0);
    else if (k->kind == 4) {
        sg_motion m = { .size = sizeof m, .flags = SG_MOTION_GRAVITY, .gravity = { k->dx, k->dy, k->gz } };
        sg_input_motion(g_game, &m);
    } else if (k->kind == 5) sg_input_text(g_game, k->text);
}

/* --touch, --display-scale, --safe-area: a phone's screen on this Mac (tests, the look of the on-screen controls) */
static void apply_device(const options* o)
{
    if (o->touch) sg_input_set_touch_screen(g_game, 1);
    if (o->display_scale > 0 || o->safe[0] || o->safe[1] || o->safe[2] || o->safe[3] || o->orientation) {
        sg_display_desc d = { .size = sizeof d, .scale = o->display_scale > 0 ? o->display_scale : 1,
                              .safe_left = o->safe[0], .safe_top = o->safe[1], .safe_right = o->safe[2], .safe_bottom = o->safe[3],
                              .orientation = o->orientation };
        sg_view_set_display(g_view, &d);
    }
    if (o->frame_rate > 0) sg_view_set_frame_rate(g_view, o->frame_rate);
}

static int run_headless(options* o)
{
    /* a headless recording needs the mix rendered on the game clock (a headless context has no device, so the
       recorder's tap would only ever see silence): a capture into /dev/null unless --audio-capture, as the Windows player */
    if (o->record_start >= 0 && !(getenv("SGPU_AUDIO_CAPTURE") && getenv("SGPU_AUDIO_CAPTURE")[0])) setenv("SGPU_AUDIO_CAPTURE", "/dev/null", 1);
    if (o->host_port >= 0 && !getenv("SGPU_NET_PLATFORM")) setenv("SGPU_NET_PLATFORM", "headless", 1);   /* a dedicated host */
    if (load_game(o, SG_CONTEXT_HEADLESS)) { unload(); return 1; }
    if (sg_view_create_offscreen(g_ctx, o->width, o->height, &g_view) != SG_OK) {
        fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
        unload();
        return 1;
    }
    apply_device(o);
    static key_action actions[4096];
    int action_count = parse_input(o->input, actions, 4096);
    int code = 0;
    recorder_setup(o);
    struct timespec start;
    clock_gettime(CLOCK_MONOTONIC, &start);
    FILE* elog = o->event_log[0] ? fopen(o->event_log, "w") : NULL;
    if (o->event_log[0] && !elog) fprintf(stderr, "sgpu-player: can't write --event-log %s\n", o->event_log);
    if (o->frames == 0 && (o->host_port >= 0 || o->join[0])) o->frames = UINT64_MAX;   /* a dedicated server: until killed */
    for (uint64_t frame = 0; frame < o->frames; frame++) {
        if (o->realtime) {   /* wall-clock pace, as the Windows player: frames never run ahead of the clock */
            for (;;) {
                struct timespec now;
                clock_gettime(CLOCK_MONOTONIC, &now);
                double t = (double)(now.tv_sec - start.tv_sec) + (double)(now.tv_nsec - start.tv_nsec) * 1e-9;
                double due = (double)frame * (o->pace > 0 ? o->pace : o->dt) - t;
                if (due <= 0) break;
                usleep(due > 0.002 ? (useconds_t)(due * 1e6) - 1000 : 200);
            }
        }
        for (int e = 0; e < o->edit_count; e++) {
            if (o->edits[e].frame != (long long)frame) continue;
            NSData* data = [NSData dataWithContentsOfFile:[NSString stringWithUTF8String:o->edits[e].source]];
            if (!data || ![data writeToFile:[NSString stringWithUTF8String:o->edits[e].target] atomically:YES])
                fprintf(stderr, "sgpu-player: --edit-at: can't copy %s to %s\n", o->edits[e].source, o->edits[e].target);
        }
        if ((long long)frame == o->record_start) recorder_toggle(o);
        if ((long long)frame == o->record_stop) recorder_stop(o, true);
        for (int i = 0; i < action_count; i++)
            if (actions[i].frame == frame) {
                if (actions[i].motion) sg_input_mouse_delta(g_game, actions[i].dx, actions[i].dy);
                else if (actions[i].kind >= 2) scripted_input(&actions[i], o->height);
                else if (actions[i].key >= 1000 && actions[i].key <= 1002) sg_input_mouse_button(g_game, (int)actions[i].key - 1000, actions[i].down);   /* mouse buttons, as the Windows player */
                else if (g_rec_key && actions[i].key == g_rec_key) { if (actions[i].down) recorder_toggle(o); }
                else if (g_save_key && actions[i].key == g_save_key) { if (actions[i].down) recorder_stop(o, true); }
                else sg_input_key(g_game, actions[i].key, actions[i].down);
            }
        /* --suspend-at F[:N]: the app goes to the background before frame F and comes back N frames later; the frames
           in between still call update and render (as a host that keeps its loop), which must do nothing */
        if (o->suspend_at >= 0 && (long long)frame == o->suspend_at) {
            sg_game_stats st = { .size = sizeof st };
            sg_game_get_stats(g_game, &st);
            sg_game_set_suspended(g_game, 1);
            printf("SGPU_SUSPEND {\"frame\":%llu,\"game_frame\":%llu,\"tick\":%llu,\"time\":%.4f}\n", (unsigned long long)frame,
                   (unsigned long long)st.frame, (unsigned long long)st.tick, st.time);
        }
        if (o->suspend_at >= 0 && (long long)frame == o->suspend_at + o->suspend_frames) {
            sg_game_stats st = { .size = sizeof st };
            sg_game_get_stats(g_game, &st);
            printf("SGPU_RESUME {\"frame\":%llu,\"game_frame\":%llu,\"tick\":%llu,\"time\":%.4f,\"suspended\":%d}\n", (unsigned long long)frame,
                   (unsigned long long)st.frame, (unsigned long long)st.tick, st.time, sg_game_suspended(g_game));
            sg_game_set_suspended(g_game, 0);
        }
        sg_game_update(g_game, o->dt);
        net_frame(o, frame, elog);
        if (sg_game_render(g_game, g_view) != SG_OK) { fprintf(stderr, "sgpu-player: %s\n", sg_last_error()); code = 1; break; }
        /* --screenshots PREFIX, headless: one picture every 30 frames (the editor's multiplayer strip shows the newest) */
        if (o->shots[0] && frame && frame % 30 == 0) {
            char shot[1100];
            snprintf(shot, sizeof shot, "%s%03llu.png", o->shots, (unsigned long long)(frame / 30) % 1000);
            sg_view_screenshot(g_view, shot);
        }
        if (o->touch) {   /* what a phone's host does with the keyboard request, logged (tests) */
            static int shown = 0;
            int want = sg_input_text_requested(g_game);
            if (want != shown) { shown = want; printf("sgpu-player: frame %llu: on-screen keyboard %s\n", (unsigned long long)frame, want ? "shown" : "hidden"); }
        }
    }
    recorder_stop(o, true);
    if (elog) fclose(elog);
    if (!code && o->screenshot[0] && sg_view_screenshot(g_view, o->screenshot) != SG_OK) {
        fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
        code = 1;
    }
    if (!code && o->dump[0] && sg_game_dump_components(g_game, o->dump) != SG_OK) {
        fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
        code = 1;
    }
    /* --anim-debug ENTITY:FILE : the animation debug data of one entity after the run (sgpu.h sg_game_anim_debug_*),
       with what each call took: {"json":{...},"skeleton":{...},"bones":[8 floats per joint],"ms":{"json":..,"bones":..}} */
    if (!code && o->anim_debug[0] && strchr(o->anim_debug, ':')) {
        uint32_t entity = (uint32_t)strtoul(o->anim_debug, NULL, 10);
        const char* path = strchr(o->anim_debug, ':') + 1;
        char *json = NULL, *skeleton = NULL;
        static float bones[1024 * 8];
        uint32_t count = 0;
        CFAbsoluteTime t0 = CFAbsoluteTimeGetCurrent();
        sg_result r1 = sg_game_anim_debug_json(g_game, entity, &json);
        CFAbsoluteTime t1 = CFAbsoluteTimeGetCurrent();
        sg_result r2 = sg_game_anim_debug_bones(g_game, entity, bones, 1024, &count);
        CFAbsoluteTime t2 = CFAbsoluteTimeGetCurrent();
        sg_game_anim_debug_skeleton_json(g_game, entity, &skeleton);
        FILE* f = fopen(path, "w");
        if (f) {
            fprintf(f, "{\"json\":%s,\"skeleton\":%s,\"bones\":[", r1 == SG_OK && json ? json : "null", skeleton ? skeleton : "null");
            for (uint32_t i = 0; r2 == SG_OK && i < count * 8; i++) fprintf(f, "%s%.6g", i ? "," : "", bones[i]);
            fprintf(f, "],\"ms\":{\"json\":%.3f,\"bones\":%.3f}", (t1 - t0) * 1000.0, (t2 - t1) * 1000.0);
            /* the same through request / poll (no wait): "async":{"json","bones","ms":{"request","poll","landed"},"polls"} */
            char* ajson = NULL;
            static float abones[1024 * 8];
            uint32_t acount = 0, polls = 0;
            CFAbsoluteTime a0 = CFAbsoluteTimeGetCurrent();
            sg_result ar = sg_game_anim_debug_request(g_game, entity);
            CFAbsoluteTime a1 = CFAbsoluteTimeGetCurrent(), a2 = a1;
            double poll_ms = 0;
            sg_result ap = 1;
            while (ar == SG_OK && ap == 1 && CFAbsoluteTimeGetCurrent() - a1 < 2.0) {
                CFAbsoluteTime p0 = CFAbsoluteTimeGetCurrent();
                ap = sg_game_anim_debug_poll(g_game, entity, &ajson, abones, 1024, &acount);
                a2 = CFAbsoluteTimeGetCurrent();
                poll_ms = (a2 - p0) * 1000.0;
                polls++;
                if (ap == 1) usleep(200);
            }
            fprintf(f, ",\"async\":{\"json\":%s,\"bones\":[", ap == SG_OK && ajson ? ajson : "null");
            for (uint32_t i = 0; ap == SG_OK && i < acount * 8; i++) fprintf(f, "%s%.6g", i ? "," : "", abones[i]);
            fprintf(f, "],\"ms\":{\"request\":%.3f,\"poll\":%.3f,\"landed\":%.3f},\"polls\":%u}}\n",
                    (a1 - a0) * 1000.0, poll_ms, (a2 - a0) * 1000.0, polls);
            sg_free(ajson);
            fclose(f);
        }
        sg_free(json);
        sg_free(skeleton);
    }
    sg_game_stats st = { .size = sizeof st };
    sg_game_get_stats(g_game, &st);
    uint32_t errors = sg_context_validation_error_count(g_ctx);
    printf("SGPU_RESULT {\"device\":\"%s\",\"frames\":%llu,\"ticks\":%llu,\"time\":%.4f,\"gpu_ms\":%.3f,\"validation_errors\":%u}\n",
           sg_context_device_name(g_ctx), (unsigned long long)st.frame, (unsigned long long)st.tick, st.time, st.gpu_ms, errors);
    unload();
    return code ? code : errors ? 3 : 0;
}

/* ------------------------------------------------------------------ window */

/* The project's own pointers (docs/player-cursors.md; Windows: src/player/cursors.c), as true system cursors. */
enum { CURSORS_MOST = 32 };
static struct { NSImage* image; float x, y, size, w, h; } g_cursors[CURSORS_MOST];
static int g_cursor_count, g_cursor_want = -1, g_cursor_on = -1;
static CFTimeInterval g_cursor_told;      /* 0.15 s without a word from the game: the arrow */
static CGFloat g_cursor_rows;             /* the view's height the made one is for */
static NSCursor* g_cursor_made;

static float cursor_number(int i, const char* key, float other)
{
    char path[80], v[40];
    snprintf(path, sizeof path, "sgpu.cursors.%d.%s", i, key);
    return sg_game_project_value(g_game, path, v, sizeof v) ? (float)atof(v) : other;
}

static void cursors_load(const char* dir)
{
    for (int i = 0; i < CURSORS_MOST; i++) {
        char path[80], file[400], full[1500];
        snprintf(path, sizeof path, "sgpu.cursors.%d.file", i);
        if (!sg_game_project_value(g_game, path, file, sizeof file)) break;
        g_cursor_count = i + 1;
        snprintf(full, sizeof full, "%s/%s", dir, file);
        NSData* data = [NSData dataWithContentsOfFile:[NSString stringWithUTF8String:full]];
        NSBitmapImageRep* rep = data ? [NSBitmapImageRep imageRepWithData:data] : nil;
        if (!rep || rep.pixelsWide < 1 || rep.pixelsHigh < 1) { fprintf(stderr, "[warn] cursors: %s can't be read: the arrow stands in for it\n", file); continue; }
        g_cursors[i].w = (float)rep.pixelsWide; g_cursors[i].h = (float)rep.pixelsHigh;
        g_cursors[i].x = cursor_number(i, "x", 0); g_cursors[i].y = cursor_number(i, "y", 0);
        g_cursors[i].size = fminf(fmaxf(cursor_number(i, "size", 32), 8), 128);
        g_cursors[i].image = [[NSImage alloc] initWithSize:NSMakeSize(g_cursors[i].w, g_cursors[i].h)];
        [g_cursors[i].image addRepresentation:rep];
    }
}

static NSCursor* cursor_now(NSView* view)
{
    if (g_cursor_on < 0) return [NSCursor arrowCursor];
    CGFloat rows = view.bounds.size.height;
    if (g_cursor_made && g_cursor_rows == rows) return g_cursor_made;
    CGFloat wide = g_cursors[g_cursor_on].size * fmax(rows / 1080.0, 0.6), k = wide / g_cursors[g_cursor_on].w;
    NSImage* image = [g_cursors[g_cursor_on].image copy];
    image.size = NSMakeSize(wide, g_cursors[g_cursor_on].h * k);
    g_cursor_made = [[NSCursor alloc] initWithImage:image hotSpot:NSMakePoint(g_cursors[g_cursor_on].x * k, g_cursors[g_cursor_on].y * k)];
    g_cursor_rows = rows;
    return g_cursor_made;
}

@interface SgView : NSView
@end
@implementation SgView
- (BOOL)wantsUpdateLayer { return YES; }
- (CALayer*)makeBackingLayer { return [CAMetalLayer layer]; }
- (BOOL)acceptsFirstResponder { return YES; }
- (void)resetCursorRects { if (soundroom_is_open()) return; if (g_cursor_count) [self addCursorRect:self.bounds cursor:cursor_now(self)]; else [super resetCursorRects]; }
- (BOOL)acceptsFirstMouse:(NSEvent*)e { (void)e; return YES; }
@end

@interface SgDelegate : NSObject <NSWindowDelegate, NSApplicationDelegate>
@end
@implementation SgDelegate
- (void)windowWillClose:(NSNotification*)n { (void)n; fprintf(stderr, "[sgpu info] window closed\n"); g_running = false; }
- (void)windowDidResignKey:(NSNotification*)n { (void)n; set_lock(false); if (g_game) sg_input_focus_lost(g_game); }
/* minimized: what a phone does in the background (sgpu.h sg_game_set_suspended): no frames, the audio device stopped */
- (void)windowDidMiniaturize:(NSNotification*)n { (void)n; if (g_game) sg_game_set_suspended(g_game, 1); }
- (void)windowDidDeminiaturize:(NSNotification*)n { (void)n; if (g_game && !soundroom_pauses()) sg_game_set_suspended(g_game, 0); }
- (void)toggleEditor:(id)sender { (void)sender; toggle_editor(); }
- (void)saveEditor:(id)sender { (void)sender; editor_save(); }
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication*)a { (void)a; fprintf(stderr, "[sgpu info] quit requested\n"); g_running = false; return NSTerminateCancel; }
@end

/* Pointer lock: the cursor is hidden and held where it is while the mouse keeps sending motion (iMouseDelta), so a
   camera can turn without the cursor reaching a screen edge. A click in the window takes it, Esc gives it back. */
static bool g_locked;
static void set_lock(bool on)
{
    if (on == g_locked) return;
    g_locked = on;
    CGAssociateMouseAndMouseCursorPosition(on ? false : true);
    if (on) [NSCursor hide]; else [NSCursor unhide];
    if (g_game) sg_input_set_pointer_lock(g_game, on ? 1 : 0);
}

/* F1 / Cmd+E: the code editor over the game (editor.m). While it is open the keyboard and the mouse are its own. */
static void toggle_editor(void)
{
    if (!editor_is_open()) { set_lock(false); if (g_game) sg_input_focus_lost(g_game); }
    editor_toggle();
}

static void menu_bar(NSString* name, id target)
{
    NSMenu* bar = [NSMenu new];
    NSMenuItem* app_item = [NSMenuItem new];
    [bar addItem:app_item];
    NSMenu* app_menu = [NSMenu new];
    [app_menu addItemWithTitle:[@"Quit " stringByAppendingString:name] action:@selector(terminate:) keyEquivalent:@"q"];
    app_item.submenu = app_menu;
    /* the editor: its own commands, and the Edit menu whose shortcuts the text views answer */
    NSMenuItem* code_item = [NSMenuItem new];
    [bar addItem:code_item];
    NSMenu* code = [[NSMenu alloc] initWithTitle:@"Code"];
    [[code addItemWithTitle:@"Show / Hide Editor" action:@selector(toggleEditor:) keyEquivalent:@"e"] setTarget:target];
    [[code addItemWithTitle:@"Save and Hot-reload" action:@selector(saveEditor:) keyEquivalent:@"s"] setTarget:target];
    code_item.submenu = code;
    NSMenuItem* edit_item = [NSMenuItem new];
    [bar addItem:edit_item];
    NSMenu* edit = [[NSMenu alloc] initWithTitle:@"Edit"];
    [edit addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit addItem:[NSMenuItem separatorItem]];
    [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSMenuItem* find = [edit addItemWithTitle:@"Find..." action:@selector(performFindPanelAction:) keyEquivalent:@"f"];
    find.tag = NSFindPanelActionShowFindPanel;
    edit_item.submenu = edit;
    NSApp.mainMenu = bar;
}

/* shift / control / option / command arrive as flag changes, not key events */
static void modifiers(NSEventModifierFlags now)
{
    static NSEventModifierFlags before;
    static const struct { NSEventModifierFlags flag; uint32_t js; } mods[] = {
        { NSEventModifierFlagShift, 16 }, { NSEventModifierFlagControl, 17 }, { NSEventModifierFlagOption, 18 },
        { NSEventModifierFlagCommand, 91 }, { NSEventModifierFlagCapsLock, 20 },
    };
    for (size_t i = 0; i < sizeof mods / sizeof *mods; i++)
        if ((now ^ before) & mods[i].flag) sg_input_key(g_game, mods[i].js, (now & mods[i].flag) != 0);
    before = now;
}

static int run_window(options* o)
{
    @autoreleasepool {
        [NSApplication sharedApplication];
        /* --background (tests): no Dock icon, never the key window: nobody's typing lands in it */
        [NSApp setActivationPolicy:o->background ? NSApplicationActivationPolicyAccessory : NSApplicationActivationPolicyRegular];
        SgDelegate* delegate = [SgDelegate new];
        NSApp.delegate = delegate;

        NSRect frame = NSMakeRect(0, 0, o->width, o->height);
        NSWindowStyleMask style = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable;
        NSWindow* window = [[NSWindow alloc] initWithContentRect:frame styleMask:style backing:NSBackingStoreBuffered defer:NO];
        window.releasedWhenClosed = NO;
        window.delegate = delegate;
        /* a plain container holds the game's Metal view and, over it, the editor's panel: AppKit views inside a view
           whose layer is a CAMetalLayer make AppKit manage that layer's contents, and the game stops showing */
        NSView* container = [[NSView alloc] initWithFrame:frame];
        container.wantsLayer = YES;
        container.autoresizesSubviews = YES;
        SgView* view = [[SgView alloc] initWithFrame:container.bounds];
        view.wantsLayer = YES;
        view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        [container addSubview:view];
        window.contentView = container;
        [window makeFirstResponder:view];
        window.acceptsMouseMovedEvents = YES;
        [window center];
        CAMetalLayer* layer = (CAMetalLayer*)view.layer;
        layer.opaque = YES;
        /* point-size pixels are stretched without smoothing unless every device pixel is rendered */
        layer.magnificationFilter = kCAFilterNearest;

        if (load_game(o, 0)) { unload(); return 1; }
        NSString* name = [NSString stringWithUTF8String:sg_game_name(g_game)];
        if (!name.length) name = @"A&GPU";
        window.title = [name stringByAppendingString:@" — A&GPU"];
        menu_bar(name, delegate);
        {
            char dir[1024];
            snprintf(dir, sizeof dir, "%s", o->project);
            size_t n = strlen(dir);
            if (n > 5 && !strcasecmp(dir + n - 5, ".json")) { char* sl = strrchr(dir, '/'); if (sl) *sl = 0; else snprintf(dir, sizeof dir, "."); }
            editor_create(window, view, dir);
            soundroom_create(window, view, dir, g_game);
            cursors_load(dir);
            /* "pointerLock": false: a game played with the cursor, no click takes the mouse */
            char lock[16];
            if (sg_game_project_value(g_game, "sgpu.pointerLock", lock, sizeof lock) && !strcmp(lock, "false")) o->no_lock = true;
        }

        CGFloat scale = o->pixels ? window.backingScaleFactor : 1.0;
        layer.contentsScale = scale;
        uint32_t w = (uint32_t)(view.bounds.size.width * scale), h = (uint32_t)(view.bounds.size.height * scale);
        layer.drawableSize = CGSizeMake(w, h);
        if (sg_view_create_hwnd(g_ctx, (__bridge void*)layer, w, h, &g_view) != SG_OK) {
            fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
            unload();
            return 1;
        }
        apply_device(o);

        recorder_setup(o);
        if (o->background) [window orderBack:nil]; else [window makeKeyAndOrderFront:nil];
        if (o->fullscreen) [window toggleFullScreen:nil];
        [NSApp finishLaunching];
        if (!o->background) [NSApp activateIgnoringOtherApps:YES];
        if (o->editor) toggle_editor();
        long long frames_run = 0;

        CFTimeInterval last = CACurrentMediaTime();
        int code = 0;
        uint32_t rec_key_down = 0;
        while (g_running) {
            @autoreleasepool {
                NSEvent* e;
                while ((e = [NSApp nextEventMatchingMask:NSEventMaskAny untilDate:nil inMode:NSDefaultRunLoopMode dequeue:YES])) {
                    bool to_game = e.window == window && !(e.modifierFlags & NSEventModifierFlagCommand);
                    /* F1 or Control+T: the editor (Cmd+E from the menu too). Not typing keys, so they work while it is open */
                    bool editor_key = e.type == NSEventTypeKeyDown || e.type == NSEventTypeKeyUp
                        ? (e.keyCode == 122 || (e.keyCode == 17 /* T */ && (e.modifierFlags & NSEventModifierFlagControl) &&
                                                !(e.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagOption)))) : false;
                    if (soundroom_here() && !editor_is_open() && (e.type == NSEventTypeKeyDown || e.type == NSEventTypeKeyUp) && e.keyCode == 109 /* F10 */) {
                        if (e.type == NSEventTypeKeyDown && !e.isARepeat) { set_lock(false); soundroom_toggle(); }
                        continue;
                    }
                    if (soundroom_is_open()) { [NSApp sendEvent:e]; continue; }   /* its page has the keyboard and the mouse */
                    if (editor_key) { if (e.type == NSEventTypeKeyDown && !e.isARepeat) toggle_editor(); continue; }
                    if (editor_is_open()) {
                        /* the editor has the keyboard and the mouse: the events are AppKit's, none are the game's */
                        [NSApp sendEvent:e];
                        continue;
                    }
                    switch (e.type) {
                    case NSEventTypeKeyDown:
                        if (!to_game) break;
                        if (e.keyCode == 53 /* Esc */ && g_locked) { set_lock(false); continue; }
                        {
                            /* the recorder's keys (not with Control / Option held: then they are the game's) */
                            uint32_t k = js_key(e.keyCode);
                            bool plain = !(e.modifierFlags & (NSEventModifierFlagControl | NSEventModifierFlagOption));
                            if (plain && k && ((g_rec_key && k == g_rec_key) || (g_save_key && k == g_save_key))) {
                                if (!e.isARepeat) { if (k == g_rec_key) recorder_toggle(o); else recorder_stop(o, false); }
                                rec_key_down = k;
                                continue;
                            }
                        }
                        if (!e.isARepeat) {
                            if (e.keyCode == 15 /* R */ && sg_game_reload(g_game) != SG_OK) {
                                fprintf(stderr, "sgpu-player: reload: %s\n%s\n", sg_last_error(), sg_game_diagnostics(g_game));
                            }
                            sg_input_key(g_game, js_key(e.keyCode), 1);
                        }
                        continue;   /* not to AppKit: an unhandled key beeps */
                    case NSEventTypeKeyUp:
                        if (rec_key_down && js_key(e.keyCode) == rec_key_down) { rec_key_down = 0; continue; }   /* its press was the recorder's */
                        if (to_game) { sg_input_key(g_game, js_key(e.keyCode), 0); continue; }
                        break;
                    case NSEventTypeFlagsChanged:
                        modifiers(e.modifierFlags);
                        break;
                    case NSEventTypeMouseMoved: case NSEventTypeLeftMouseDragged: case NSEventTypeRightMouseDragged: case NSEventTypeOtherMouseDragged:
                        sg_input_mouse_delta(g_game, (float)(e.deltaX * scale), (float)(e.deltaY * scale));
                        break;
                    case NSEventTypeLeftMouseDown: case NSEventTypeLeftMouseUp:
                    case NSEventTypeRightMouseDown: case NSEventTypeRightMouseUp:
                    case NSEventTypeOtherMouseDown: case NSEventTypeOtherMouseUp: {
                        NSPoint p = [view convertPoint:e.locationInWindow fromView:nil];
                        bool up = e.type == NSEventTypeLeftMouseUp || e.type == NSEventTypeRightMouseUp || e.type == NSEventTypeOtherMouseUp;
                        if (!up && (e.window != window || !NSPointInRect(p, view.bounds))) break;   /* (a button let go outside is let go) */
                        bool down = e.type == NSEventTypeLeftMouseDown || e.type == NSEventTypeRightMouseDown || e.type == NSEventTypeOtherMouseDown;
                        if (down && !g_locked && !o->no_lock) { set_lock(true); break; }   /* the click that takes the mouse isn't the game's */
                        int button = e.buttonNumber == 0 ? 0 : e.buttonNumber == 1 ? 1 : 2;
                        sg_input_mouse_move(g_game, (float)(p.x * scale), (float)(p.y * scale));
                        sg_input_mouse_button(g_game, button, down);
                        break;
                    }
                    case NSEventTypeScrollWheel:
                        if (e.window == window) sg_input_mouse_wheel(g_game, (float)(e.hasPreciseScrollingDeltas ? e.scrollingDeltaY / 40.0 : e.scrollingDeltaY));
                        break;
                    default: break;
                    }
                    [NSApp sendEvent:e];
                }
                if (!g_running) break;

                /* Cocoa's view origin is bottom-left already, as iMouse wants */
                NSPoint m = [view convertPoint:window.mouseLocationOutsideOfEventStream fromView:nil];
                if (!g_locked && !editor_is_open() && !soundroom_is_open() && NSPointInRect(m, view.bounds)) sg_input_mouse_move(g_game, (float)(m.x * scale), (float)(m.y * scale));

                scale = o->pixels ? window.backingScaleFactor : 1.0;
                uint32_t nw = (uint32_t)(view.bounds.size.width * scale), nh = (uint32_t)(view.bounds.size.height * scale);
                if ((nw != w || nh != h) && nw && nh) {
                    w = nw; h = nh;
                    layer.contentsScale = scale;
                    layer.drawableSize = CGSizeMake(w, h);
                    sg_view_resize(g_view, w, h);
                }

                CFTimeInterval now = CACurrentMediaTime();
                double dt = now - last;
                last = now;
                if (dt > 0.25) dt = 0.25;   /* a stall (resize, debugger) is not game time */
                {
                    static long long shown;
                    if (o->sound_room && ++shown == o->sound_room && soundroom_here() && !soundroom_is_open()) soundroom_toggle();
                }
                soundroom_frame();
                if (soundroom_pauses()) { [NSThread sleepForTimeInterval:0.008]; continue; }
                if (window.miniaturized || !window.visible) { [NSThread sleepForTimeInterval:0.05]; continue; }
                {   /* --input in a window too (tests of the live device path: keys by frame, as headless) */
                    static key_action wactions[4096];
                    static int wcount = -1;
                    if (wcount < 0) wcount = parse_input(o->input, wactions, 4096);
                    for (int i = 0; i < wcount; i++)
                        if ((long long)wactions[i].frame == frames_run) {
                            if (wactions[i].motion) sg_input_mouse_delta(g_game, wactions[i].dx, wactions[i].dy);
                            else if (wactions[i].kind >= 2) scripted_input(&wactions[i], (uint32_t)(view.bounds.size.height * scale));
                            else sg_input_key(g_game, wactions[i].key, wactions[i].down);
                        }
                }
                if (frames_run == o->record_start) recorder_toggle(o);        /* tests: what P and O do */
                if (frames_run == o->record_stop) recorder_stop(o, true);
                editor_script(o->editor_do, frames_run);
                editor_frame(g_view, g_game, scale);
                if (o->shots[0] && frames_run && frames_run % 60 == 0) {   /* --screenshots PREFIX: one a second (tests) */
                    char shot[1100];
                    snprintf(shot, sizeof shot, "%s%03lld.png", o->shots, frames_run / 60);
                    sg_view_screenshot(g_view, shot);
                }
                sg_game_update(g_game, dt);
                net_frame(o, 0, NULL);
                {   /* what the game says to its player (src/player/main.c): to end, the whole screen, which pointer */
                    sg_event evs[256];
                    uint32_t n = 0;
                    while (sg_game_poll_events(g_game, evs, 256, &n) == SG_OK && n) {
                        for (uint32_t i = 0; i < n; i++) {
                            if (evs[i].type == 1111u) g_running = false;
                            else if (evs[i].type == 1114u) { if (((window.styleMask & NSWindowStyleMaskFullScreen) != 0) != (evs[i].a != 0)) [window toggleFullScreen:nil]; }
                            else if (evs[i].type == 1118u) { g_cursor_want = (int)evs[i].a; g_cursor_told = CACurrentMediaTime(); }
                        }
                        if (n < 256) break;
                    }
                    int on = g_cursor_want >= 0 && g_cursor_want < g_cursor_count && g_cursors[g_cursor_want].image && CACurrentMediaTime() - g_cursor_told < 0.15 ? g_cursor_want : -1;
                    if (g_cursor_count && (on != g_cursor_on || (g_cursor_made && g_cursor_rows != view.bounds.size.height))) {
                        g_cursor_on = on;
                        g_cursor_made = nil;
                        [window invalidateCursorRectsForView:view];
                        if (!g_locked && !editor_is_open() && !soundroom_is_open() && window.isKeyWindow && NSPointInRect(m, view.bounds)) [cursor_now(view) set];
                    }
                }
                if (o->quit_after && ++frames_run >= o->quit_after) g_running = false;
                if (sg_game_render(g_game, g_view) != SG_OK) {   /* FIFO present paces the loop */
                    fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
                    code = 1;
                    break;
                }
            }
        }
        set_lock(false);
        soundroom_end();
        if (recording(NULL)) sg_view_record_stop(g_view, 1);   /* closing the window saves what was recorded */
        if (!code && o->screenshot[0] && sg_view_screenshot(g_view, o->screenshot) != SG_OK) fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
        unload();
        return code;
    }
}

int main(int argc, char** argv)
{
    options o;
    memset(&o, 0, sizeof o);
    if (!parse_args(&o, argc, argv)) { usage(); return 2; }
    /* --signal [PORT] [--cert F --key F]: the self-hostable signalling server, nothing else (docs/multiplayer.md) */
    if (o.signal_port) {
        double secs = o.frames && o.frames != 60 ? (double)o.frames * o.dt : 0;   /* --frames N bounds it (tests) */
        if (sg_net_signal_serve((uint16_t)o.signal_port, o.cert[0] ? o.cert : NULL, o.key[0] ? o.key : NULL, secs, NULL) != SG_OK) {
            fprintf(stderr, "sgpu-player: --signal: %s\n", sg_last_error());
            return 1;
        }
        return 0;
    }
    if (!o.project[0]) {
        char dir[1024];
        exe_dir(dir, sizeof dir);
        snprintf(o.project, sizeof o.project, "%s/game", dir);   /* a published game */
    }
    find_tools(&o);
    /* A game inside a .app (tools/package.mjs) never writes into the bundle, whose signature would break: the bundle's
       game folder is a read-only root and what a run makes (pipelines.bin, autotune, any SPIR-V) goes to
       ~/Library/Application Support/<bundle id> (sgpu.h sg_set_file_system). SGPU_DATA_DIR names another folder;
       SGPU_DATA_DIR=0 writes into the game folder as before (the packager's compile step, which fills the bundle). */
    if (!o.data_dir[0]) {
        const char* env = getenv("SGPU_DATA_DIR");
        if (env && env[0] && strcmp(env, "0") != 0) snprintf(o.data_dir, sizeof o.data_dir, "%s", env);
        else if (!(env && !strcmp(env, "0"))) {
            NSBundle* b = [NSBundle mainBundle];
            NSString* res = [b resourcePath];
            NSString* bid = [b bundleIdentifier];
            /* (realpath, not stringByResolvingSymlinksInPath: that one drops /private from /private/tmp/...) */
            char real[1024], rreal[1024];
            if (bid && res && [[b bundlePath] hasSuffix:@".app"] && realpath(o.project, real) && realpath([res UTF8String], rreal) &&
                !strncmp(real, rreal, strlen(rreal))) {
                NSArray* dirs = NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES);
                if (dirs.count) snprintf(o.data_dir, sizeof o.data_dir, "%s/%s", [dirs[0] UTF8String], [bid UTF8String]);
            }
        }
    }
    if (!o.cache[0]) {
        /* <project>/.sgpu/cache: where the passes' SPIR-V goes anyway, and what lets module kernels (physics) be cached */
        char dir[1024];
        snprintf(dir, sizeof dir, "%s", o.project);
        size_t n = strlen(dir);
        if (n > 5 && !strcasecmp(dir + n - 5, ".json")) { char* s = strrchr(dir, '/'); if (s) *s = 0; else snprintf(dir, sizeof dir, "."); }
        snprintf(o.cache, sizeof o.cache, "%s/.sgpu/cache", dir);
    }
    if (o.validation && !getenv("SGPU_VALIDATION_EXEC")) {
        /* Homebrew's validation layer manifest names its library without a folder, and dyld only reads its search
           paths when a process starts: start again with Homebrew's lib folder as a fallback path */
        const char* libs[] = { "/opt/homebrew/lib", "/usr/local/lib" };
        for (int i = 0; i < 2; i++) {
            char p[1200];
            snprintf(p, sizeof p, "%s/libVkLayer_khronos_validation.dylib", libs[i]);
            if (!exists(p)) continue;
            const char* old = getenv("DYLD_FALLBACK_LIBRARY_PATH");
            snprintf(p, sizeof p, "%s%s%s:/usr/local/lib:/usr/lib", old ? old : "", old ? ":" : "", libs[i]);
            setenv("DYLD_FALLBACK_LIBRARY_PATH", p, 1);
            setenv("SGPU_VALIDATION_EXEC", "1", 1);
            char self[1024];
            uint32_t n = sizeof self;
            if (_NSGetExecutablePath(self, &n) == 0) execv(self, argv);
            break;
        }
    }
    return o.headless ? run_headless(&o) : run_window(&o);
}
