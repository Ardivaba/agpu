/*
 * sgpu-player for Android: a NativeActivity (android_native_app_glue, no Java) that runs the game packed into the APK.
 *
 * The APK (tools/android/apk.mjs) carries the game under assets/: game/ (the project with its baked .sgpu/cache: SPIR-V,
 * the GLSL gsc generated; no compilers on a phone), sgpu-shaders/physics/<kernel>.spv, sgpu-files.txt (every asset path: an
 * AAssetDir lists no folders) and sgpu-build.txt (the build id). The first start (and the first after an update)
 * extracts them into <internal files>/sgpu/, which then also holds everything the runtime writes (pipeline cache,
 * autotune decisions, saves). The game runs from there.
 *
 * Lifecycle: the context and the game are made once (the first window) and live as long as the activity; a window
 * (surface) gets a view, losing it (home, screen off, another app) destroys the view; pause holds the game (clock,
 * audio); rotation and multi-window resize the view. Back is Escape to the game; a long press of Back leaves.
 * Touch: sg_input_touch (input teammate's API) when the runtime has it, else the first finger is the mouse.
 * Keyboard (hardware / emulator): JavaScript key codes, as the desktop players.
 *
 * Tests and tools start it with extras (am start ... --es args "..."):
 *   --scene NAME   --frames N (quit after N frames)   --screenshot F:NAME.png (into <files>/shots/; several, ';')
 *   --input "F:KEY:DOWN;..." (keys by frame, as the desktop players)   --touch "F:ID:PHASE:X:Y;..." (top-left px)
 *   --dt S (a fixed game step per frame instead of the wall clock: deterministic tests)
 *   --pause-at F:SECONDS (simulates onPause/onResume: suspends for SECONDS at frame F)
 *   --dump-components NAME (the components' values when --frames ends, into <files>/shots/NAME)
 *   --env NAME=VALUE (an environment variable for the runtime, e.g. SGPU_DUMP_SOURCES=<dir>)   --no-vfs
 * Logs go to logcat with the tag "sgpu" (stdout and stderr too), and one line "SGPU_RESULT {json}" when --frames ends.
 */
#include <android/asset_manager.h>
#include <android/configuration.h>
#include <android/input.h>
#include <android/keycodes.h>
#include <android/log.h>
#include <android/native_activity.h>
#include <android/native_window.h>
#include <android/sensor.h>
#include <android_native_app_glue.h>
#include <jni.h>

#include <errno.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include "sgpu.h"

#define TAG "sgpu"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

/* The mobile API of the runtime (sgpu.h), linked weakly: the player still runs on a runtime that does not have one of
   them yet (the fallbacks below), so the platform work and the runtime work land independently. */
#pragma weak sg_input_touch
#pragma weak sg_input_set_touch_screen
#pragma weak sg_game_set_suspended
#pragma weak sg_view_set_display
#pragma weak sg_set_file_system
#pragma weak sg_context_trim_memory
#pragma weak sg_view_surface_lost
#pragma weak sg_view_surface_recreated
#pragma weak sg_input_motion
#pragma weak sg_input_text
#pragma weak sg_input_text_requested

/* ------------------------------------------------------------------ state */

typedef struct shot { long long frame; char name[128]; } shot;
typedef struct key_action { long long frame; uint32_t key; int down; } key_action;
typedef struct touch_action { long long frame; int id, phase; float x, y; } touch_action;

typedef struct player {
    struct android_app* app;
    sg_context* ctx;
    sg_game*    game;
    sg_view*    view;
    ANativeWindow* window;
    uint32_t    w, h;
    bool        resumed, focused, failed, quit;
    bool        suspended;          /* what the game was last told */
    bool        surface_lost;       /* the view lives on without a window (sg_view_surface_lost) */
    bool        no_vfs;             /* --no-vfs: run from the extracted folder without sg_set_file_system */
    char        root[1024];         /* <files>/sgpu */
    char        project[1100], shots_dir[1100];
    char        build[64];          /* the APK's build stamp (assets/sgpu-build.txt) */
    /* the test extras */
    char        scene[256];
    char        net_join[256], net_name[64];   /* --join CODE|LINK|HOST[:PORT], --name (multiplayer) */
    int         net_host;                      /* --host [PORT]: 0 = no, else PORT + 1 (1 = the project's port) */
    char        dump[128];          /* --dump-components NAME: the components' values at --frames' end, into <files>/shots/ */
    long long   frames;             /* 0 = run until closed */
    double      dt;                 /* 0 = wall clock */
    shot        shots[32]; int shot_count;
    key_action  keys[512]; int key_count;
    touch_action touches[512]; int touch_count;
    long long   pause_at; double pause_seconds;
    long long   frame;
    double      last;
    int         mouse_finger;       /* the pointer id that is the mouse (fallback without sg_input_touch), -1 none */
    long long   back_down_at;
    int32_t     density;            /* the configuration's (game thread copy) */
    ARect       content;            /* the content rect (game thread copy) */
    bool        geometry_dirty;     /* (game thread copy) */
    bool        seen_resumed;
    int         insets[4];          /* (game thread copies of g_sync's) */
    int         rotation;
    bool        keyboard;           /* the soft keyboard is up (the game asked: sg_input_text_requested) */       /* the resumed state the game thread last acted on */
    float       render_scale;       /* view pixels per window pixel (<= 1; the compositor scales the picture up) */
    float       arg_scale;          /* --render-scale (0: project.json sgpu.mobile.renderScale, else automatic) */
    uint32_t    win_w, win_h;       /* the window's own size in pixels */
} player;

enum { EV_TOUCH, EV_MOUSE_MOVE, EV_MOUSE_BUTTON, EV_WHEEL, EV_KEY, EV_FOCUS_LOST, EV_TRIM, EV_MOTION, EV_TEXT };
typedef struct input_event {
    int type, id, phase; float x, y, pressure, radius; uint32_t key; int down;
    float m[9];        /* EV_MOTION: gravity, acceleration, rotation rate (screen axes); id = SG_MOTION_* flags */
    char text[8];      /* EV_TEXT: one character, UTF-8 */
} input_event;
#define EVENT_CAP 1024

static struct {
    pthread_mutex_t mu;
    pthread_cond_t  cv;
    ANativeWindow*  window;           /* the window the game may use (NULL: none) */
    bool            window_in_use;    /* the game thread holds `window` (a view presents into it) */
    bool            resumed, destroy, game_done;
    bool            geometry_dirty;   /* the window changed size (rotation, split screen): the game thread re-reads it */
    int32_t         density;
    ARect           content;
    int             insets[4];        /* cutout and system bars (window pixels: left, top, right, bottom), from WindowInsets */
    int             rotation;         /* Display.getRotation (0..3: 0, 90, 180, 270 degrees) */
    bool            want_motion;      /* the game reads device motion: the sensors run while resumed */
    bool            keyboard;         /* the soft keyboard is up */
    input_event     ev[EVENT_CAP];
    int             ev_count;
} g_sync = { .mu = PTHREAD_MUTEX_INITIALIZER, .cv = PTHREAD_COND_INITIALIZER };

static double now_s(void)
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (double)t.tv_sec + (double)t.tv_nsec * 1e-9;
}

static void log_cb(void* user, int32_t level, const char* message)
{
    (void)user;
    int prio = level >= SG_LOG_ERROR ? ANDROID_LOG_ERROR : level == SG_LOG_WARN ? ANDROID_LOG_WARN : level == SG_LOG_INFO ? ANDROID_LOG_INFO : ANDROID_LOG_DEBUG;
    __android_log_write(prio, TAG, message);
}

/* stdout / stderr (the runtime's fprintf's, the SGPU_RESULT line) into logcat */
static int g_pipe[2] = { -1, -1 };
static void* pipe_reader(void* arg)
{
    (void)arg;
    char buf[4096];
    size_t have = 0;
    for (;;) {
        ssize_t n = read(g_pipe[0], buf + have, sizeof buf - 1 - have);
        if (n <= 0) break;
        have += (size_t)n;
        buf[have] = 0;
        char* start = buf;
        char* nl;
        while ((nl = strchr(start, '\n'))) {
            *nl = 0;
            if (*start) __android_log_write(ANDROID_LOG_INFO, TAG, start);
            start = nl + 1;
        }
        have = strlen(start);
        if (have == sizeof buf - 1) { __android_log_write(ANDROID_LOG_INFO, TAG, start); have = 0; }
        else memmove(buf, start, have);
    }
    return NULL;
}
static void redirect_stdio(void)
{
    if (g_pipe[0] >= 0) return;
    setvbuf(stdout, NULL, _IOLBF, 0);
    setvbuf(stderr, NULL, _IONBF, 0);
    if (pipe(g_pipe) != 0) return;
    dup2(g_pipe[1], 1);
    dup2(g_pipe[1], 2);
    pthread_t t;
    pthread_create(&t, NULL, pipe_reader, NULL);
    pthread_detach(t);
}

/* ------------------------------------------------------------------ JNI: Wi-Fi multicast lock (LAN discovery) */

/* Wi-Fi drivers drop multicast (and on some devices broadcast) while no app holds a MulticastLock: LAN games
   (src/net/net_lan.c broadcast, src/net/net_mdns.c mDNS) need one. Held for the app's life; the system releases it on
   exit. Needs CHANGE_WIFI_MULTICAST_STATE (tools/android/apk.mjs). Called on the activity's thread with g_env. */
static void multicast_lock(struct android_app* app, JNIEnv* env)
{
    if (!env) return;
    jobject act = app->activity->clazz;
    jclass acls = (*env)->GetObjectClass(env, act);
    jmethodID get_ctx = (*env)->GetMethodID(env, acls, "getApplicationContext", "()Landroid/content/Context;");
    jobject ctx = get_ctx ? (*env)->CallObjectMethod(env, act, get_ctx) : NULL;
    jobject wifi = NULL;
    if (ctx) {
        jclass ccls = (*env)->GetObjectClass(env, ctx);
        jmethodID gss = (*env)->GetMethodID(env, ccls, "getSystemService", "(Ljava/lang/String;)Ljava/lang/Object;");
        jstring name = (*env)->NewStringUTF(env, "wifi");
        wifi = gss ? (*env)->CallObjectMethod(env, ctx, gss, name) : NULL;
        (*env)->DeleteLocalRef(env, name);
        (*env)->DeleteLocalRef(env, ccls);
    }
    if (wifi && !(*env)->ExceptionCheck(env)) {
        jclass wcls = (*env)->GetObjectClass(env, wifi);
        jmethodID create = (*env)->GetMethodID(env, wcls, "createMulticastLock", "(Ljava/lang/String;)Landroid/net/wifi/WifiManager$MulticastLock;");
        jstring tag = (*env)->NewStringUTF(env, "sgpu-lan");
        jobject lock = create ? (*env)->CallObjectMethod(env, wifi, create, tag) : NULL;
        if (lock && !(*env)->ExceptionCheck(env)) {
            jclass lcls = (*env)->GetObjectClass(env, lock);
            jmethodID acquire = (*env)->GetMethodID(env, lcls, "acquire", "()V");
            if (acquire) (*env)->CallVoidMethod(env, lock, acquire);
            if (!(*env)->ExceptionCheck(env)) { (*env)->NewGlobalRef(env, lock); LOGI("Wi-Fi multicast lock held (LAN discovery)"); }
            (*env)->DeleteLocalRef(env, lcls);
        }
        (*env)->DeleteLocalRef(env, tag);
        (*env)->DeleteLocalRef(env, wcls);
    }
    if ((*env)->ExceptionCheck(env)) { (*env)->ExceptionClear(env); LOGW("no Wi-Fi multicast lock: LAN lists may stay empty"); }
    (*env)->DeleteLocalRef(env, acls);
}

/* ------------------------------------------------------------------ JNI: the intent's "args" extra */

static bool intent_args(struct android_app* app, char* out, size_t cap)
{
    out[0] = 0;
    JavaVM* vm = app->activity->vm;
    JNIEnv* env = NULL;
    if ((*vm)->AttachCurrentThread(vm, &env, NULL) != JNI_OK || !env) return false;
    jobject activity = app->activity->clazz;
    jclass acls = (*env)->GetObjectClass(env, activity);
    jmethodID get_intent = (*env)->GetMethodID(env, acls, "getIntent", "()Landroid/content/Intent;");
    jobject intent = get_intent ? (*env)->CallObjectMethod(env, activity, get_intent) : NULL;
    if (intent) {
        jclass icls = (*env)->GetObjectClass(env, intent);
        jmethodID get_extra = (*env)->GetMethodID(env, icls, "getStringExtra", "(Ljava/lang/String;)Ljava/lang/String;");
        jstring key = (*env)->NewStringUTF(env, "args");
        jstring val = get_extra ? (jstring)(*env)->CallObjectMethod(env, intent, get_extra, key) : NULL;
        if (val) {
            const char* s = (*env)->GetStringUTFChars(env, val, NULL);
            if (s) { snprintf(out, cap, "%s", s); (*env)->ReleaseStringUTFChars(env, val, s); }
            (*env)->DeleteLocalRef(env, val);
        }
        (*env)->DeleteLocalRef(env, key);
        (*env)->DeleteLocalRef(env, icls);
        (*env)->DeleteLocalRef(env, intent);
    }
    if ((*env)->ExceptionCheck(env)) (*env)->ExceptionClear(env);
    (*env)->DeleteLocalRef(env, acls);
    (*vm)->DetachCurrentThread(vm);
    return out[0] != 0;
}

/* ------------------------------------------------------------------ the extras */

static void parse_args(player* p, const char* args)
{
    /* split on spaces, with "..." quoting */
    char buf[8192];
    snprintf(buf, sizeof buf, "%s", args);
    char* argv[64];
    int argc = 0;
    for (char* s = buf; *s && argc < 64;) {
        while (*s == ' ') s++;
        if (!*s) break;
        if (*s == '"') { argv[argc++] = ++s; while (*s && *s != '"') s++; }
        else { argv[argc++] = s; while (*s && *s != ' ') s++; }
        if (*s) *s++ = 0;
    }
    for (int i = 0; i < argc; i++) {
        const char* a = argv[i];
        const char* v = i + 1 < argc ? argv[i + 1] : NULL;
        if (!strcmp(a, "--no-vfs")) { p->no_vfs = true; continue; }
        if (!strcmp(a, "--host")) { int num = v && v[0] >= '0' && v[0] <= '9'; p->net_host = 1 + (num ? atoi(v) : 0); if (num) i++; continue; }
        if (!v) break;
        if (!strcmp(a, "--env")) {   /* --env NAME=VALUE: the runtime's SGPU_* switches (tests, diagnosis) */
            char kv[512];
            snprintf(kv, sizeof kv, "%s", v);
            char* eq = strchr(kv, '=');
            if (eq) { *eq = 0; setenv(kv, eq + 1, 1); }
            i++;
        } else if (!strcmp(a, "--render-scale")) { p->arg_scale = (float)atof(v); i++; }
        else if (!strcmp(a, "--dump-components")) { snprintf(p->dump, sizeof p->dump, "%s", v); i++; }
        else if (!strcmp(a, "--scene")) { snprintf(p->scene, sizeof p->scene, "%s", v); i++; }
        else if (!strcmp(a, "--join")) { snprintf(p->net_join, sizeof p->net_join, "%s", v); i++; }
        else if (!strcmp(a, "--name")) { snprintf(p->net_name, sizeof p->net_name, "%s", v); i++; }

        else if (!strcmp(a, "--frames")) { p->frames = atoll(v); i++; }
        else if (!strcmp(a, "--dt")) { p->dt = atof(v); i++; }
        else if (!strcmp(a, "--pause-at")) { sscanf(v, "%lld:%lf", &p->pause_at, &p->pause_seconds); i++; }
        else if (!strcmp(a, "--screenshot")) {
            for (const char* s = v; *s && p->shot_count < 32;) {
                shot* sh = &p->shots[p->shot_count];
                char name[128] = { 0 };
                if (sscanf(s, "%lld:%127[^;]", &sh->frame, name) == 2) { snprintf(sh->name, sizeof sh->name, "%s", name); p->shot_count++; }
                s = strchr(s, ';');
                if (!s) break;
                s++;
            }
            i++;
        } else if (!strcmp(a, "--input")) {
            for (const char* s = v; *s && p->key_count < 512;) {
                long long f; unsigned k; int d;
                if (sscanf(s, "%lld:%u:%d", &f, &k, &d) == 3) p->keys[p->key_count++] = (key_action){ f, k, d };
                s = strchr(s, ';');
                if (!s) break;
                s++;
            }
            i++;
        } else if (!strcmp(a, "--touch")) {
            for (const char* s = v; *s && p->touch_count < 512;) {
                touch_action t;
                if (sscanf(s, "%lld:%d:%d:%f:%f", &t.frame, &t.id, &t.phase, &t.x, &t.y) == 5) p->touches[p->touch_count++] = t;
                s = strchr(s, ';');
                if (!s) break;
                s++;
            }
            i++;
        }
    }
}

/* ------------------------------------------------------------------ the game's files: APK assets -> internal storage */

static int mkdirs(const char* path)
{
    char p[1100];
    snprintf(p, sizeof p, "%s", path);
    for (char* s = p + 1; *s; s++) {
        if (*s != '/') continue;
        *s = 0;
        if (mkdir(p, 0755) != 0 && errno != EEXIST) return -1;
        *s = '/';
    }
    return mkdir(p, 0755) != 0 && errno != EEXIST ? -1 : 0;
}

static char* asset_text(AAssetManager* am, const char* name, size_t* size)
{
    AAsset* a = AAssetManager_open(am, name, AASSET_MODE_BUFFER);
    if (!a) return NULL;
    off_t n = AAsset_getLength(a);
    char* text = malloc((size_t)n + 1);
    if (text && AAsset_read(a, text, (size_t)n) != n) { free(text); text = NULL; }
    if (text) text[n] = 0;
    AAsset_close(a);
    if (size) *size = (size_t)n;
    return text;
}

static bool read_file_text(const char* path, char* out, size_t cap)
{
    FILE* f = fopen(path, "rb");
    if (!f) return false;
    size_t n = fread(out, 1, cap - 1, f);
    fclose(f);
    out[n] = 0;
    return true;
}

/* rm -r */
static void remove_tree(const char* path)
{
    char cmd[1200];
    snprintf(cmd, sizeof cmd, "rm -rf '%s'", path);
    if (system(cmd) != 0) LOGW("could not remove %s", path);
}

static bool extract_game(player* p)
{
    AAssetManager* am = p->app->activity->assetManager;
    const char* files_dir = p->app->activity->internalDataPath;
    snprintf(p->root, sizeof p->root, "%s/sgpu", files_dir);
    snprintf(p->project, sizeof p->project, "%s/game", p->root);
    snprintf(p->shots_dir, sizeof p->shots_dir, "%s/shots", files_dir);
    mkdirs(p->shots_dir);
    char* build = asset_text(am, "sgpu-build.txt", NULL);
    if (!build) { LOGE("the APK has no assets/sgpu-build.txt: not an A&GPU game package"); return false; }
    snprintf(p->build, sizeof p->build, "%s", build);
    char stamp_path[1200], have[256] = { 0 };
    snprintf(stamp_path, sizeof stamp_path, "%s/.build", p->root);
    if (read_file_text(stamp_path, have, sizeof have) && !strcmp(have, build)) {
        LOGI("game files: up to date (build %s)", build);
        free(build);
        return true;
    }
    /* a new build: everything the previous one extracted goes, except what the runtime wrote that is still valid for
       the same device (the pipeline cache is keyed by the driver itself) */
    double t0 = now_s();
    remove_tree(p->root);
    mkdirs(p->root);
    size_t list_size = 0;
    char* list = asset_text(am, "sgpu-files.txt", &list_size);
    if (!list) { LOGE("the APK has no assets/sgpu-files.txt"); free(build); return false; }
    size_t files = 0, bytes = 0;
    static char buf[1 << 16];
    for (char* line = list; line && *line;) {
        char* nl = strchr(line, '\n');
        if (nl) *nl = 0;
        if (*line) {
            /* "<asset path>\t<path>" where aapt2 needed another name (".sgpu" is stored as "dot-sgpu") */
            char* target = strchr(line, '\t');
            if (target) *target++ = 0; else target = line;
            char to[2048];
            snprintf(to, sizeof to, "%s/%s", p->root, target);
            char dir[2048];
            snprintf(dir, sizeof dir, "%s", to);
            char* slash = strrchr(dir, '/');
            if (slash) { *slash = 0; mkdirs(dir); }
            AAsset* a = AAssetManager_open(am, line, AASSET_MODE_STREAMING);
            FILE* f = a ? fopen(to, "wb") : NULL;
            if (!a || !f) {
                LOGE("extract %s: %s", line, a ? strerror(errno) : "not in the APK");
                if (a) AAsset_close(a);
                free(list); free(build);
                return false;
            }
            int n;
            while ((n = AAsset_read(a, buf, sizeof buf)) > 0) { fwrite(buf, 1, (size_t)n, f); bytes += (size_t)n; }
            fclose(f);
            AAsset_close(a);
            files++;
        }
        line = nl ? nl + 1 : NULL;
    }
    free(list);
    FILE* f = fopen(stamp_path, "wb");
    if (f) { fputs(build, f); fclose(f); }
    LOGI("game files: extracted %zu files (%.1f MB) in %.2f s (build %s)", files, bytes / 1048576.0, now_s() - t0, build);
    free(build);
    return true;
}

/* ------------------------------------------------------------------ the game */

static bool load(player* p)
{
    char kernels[1200];
    snprintf(kernels, sizeof kernels, "%s/sgpu-shaders/physics", p->root);
    setenv("SGPU_PHYSICS_SHADER_DIR", kernels, 1);   /* physics.c: the baked kernels (no dxc here) */
    setenv("SGPU_SHARED_CACHE", "0", 1);             /* no machine-wide SPIR-V cache: the game's own is the baked one */
    setenv("HOME", p->app->activity->internalDataPath, 0);
    setenv("TMPDIR", p->app->activity->internalDataPath, 0);
    char cache[1200], data[1200];
    snprintf(cache, sizeof cache, "%s/.sgpu/cache", p->project);
    snprintf(data, sizeof data, "%s/data", p->app->activity->internalDataPath);
    sg_context_desc cd = { .size = sizeof cd, .log = log_cb, .tool_dir = NULL, .cache_dir = cache };
    if (sg_set_file_system && !p->no_vfs) {
        /* the extracted game is read-only from here on; saves, the pipeline cache and autotune go to <files>/data */
        sg_file_system_desc fs = { .size = sizeof fs, .game_root = p->project, .data_dir = data, .kernel_dir = kernels,
                                  .version = p->build };   /* a new build starts from a clean overlay */
        if (sg_set_file_system(&fs) != SG_OK) LOGW("sg_set_file_system: %s", sg_last_error());
        else { cd.cache_dir = NULL; LOGI("files: game %s, data %s", p->project, data); }
    }
    cd.flags |= SG_CONTEXT_BAKED_ONLY;   /* never a compiler on a phone: what is not baked fails with a list */
    if (sg_context_create(&cd, &p->ctx) != SG_OK) { LOGE("sg_context_create: %s", sg_last_error()); return false; }
    LOGI("device: %s", sg_context_device_name(p->ctx));
    sg_game_desc gd = { .size = sizeof gd };
    sg_result r = sg_game_load(p->ctx, p->project, &gd, &p->game);
    if (r != SG_OK) {
        LOGE("sg_game_load: %s", sg_last_error());
        const char* d = p->game ? sg_game_diagnostics(p->game) : NULL;
        if (d && d[0]) LOGE("%s", d);
        return false;
    }
    if (p->scene[0] && sg_game_load_scene(p->game, p->scene) != SG_OK) LOGW("--scene %s: %s", p->scene, sg_last_error());
    if (p->net_name[0]) sg_net_set_name(p->game, p->net_name);
    if (p->net_host) {
        sg_net_room_desc rd = { .size = sizeof rd, .port = (uint16_t)(p->net_host - 1) };
        if (sg_net_host_room(p->game, &rd) != SG_OK) LOGW("--host: %s", sg_last_error());
    }
    if (p->net_join[0] && sg_net_join(p->game, p->net_join, 0) != SG_OK) LOGW("--join %s: %s", p->net_join, sg_last_error());
    if (sg_input_set_touch_screen) sg_input_set_touch_screen(p->game, 1);
    LOGI("game: %s", sg_game_name(p->game));
    /* the render scale: --render-scale, project.json "sgpu": { "mobile": { "renderScale": 0.75 } } (1 = every pixel),
       or automatic (0): the long side at most 1600 pixels. A phone's 2400x1080 at full size is 2.6 M pixels a frame
       for a picture nobody can tell from 1600x720 at arm's length; the compositor scales it up for free. */
    char v[64];
    if (p->arg_scale > 0) p->render_scale = p->arg_scale;
    else if (sg_game_project_value(p->game, "sgpu.mobile.renderScale", v, sizeof v) && atof(v) > 0) p->render_scale = (float)atof(v);
    if (p->render_scale > 1.0f) p->render_scale = 1.0f;
    /* device motion: when the game's code reads it (the export's .sgpu/touch.json "readsMotion"), or project.json
       "sgpu": { "motion": true } */
    bool motion = sg_game_project_value(p->game, "sgpu.motion", v, sizeof v) && !strcmp(v, "true");
    {
        char tj[1200], text[512] = { 0 };
        snprintf(tj, sizeof tj, "%s/.sgpu/touch.json", p->project);
        if (read_file_text(tj, text, sizeof text) && strstr(text, "\"readsMotion\":true")) motion = true;
    }
    if (motion) {
        pthread_mutex_lock(&g_sync.mu);
        g_sync.want_motion = true;
        pthread_mutex_unlock(&g_sync.mu);
        ALooper_wake(p->app->looper);
        LOGI("the game reads device motion: sensors on while resumed");
    }
    return true;
}

static void set_suspended(player* p, bool on)
{
    if (!p->game || p->suspended == on) return;
    p->suspended = on;
    if (sg_game_set_suspended) sg_game_set_suspended(p->game, on ? 1 : 0);
    else sg_game_set_paused(p->game, on ? 1 : 0);
    if (on) sg_input_focus_lost(p->game);
    LOGI("%s", on ? "suspended" : "resumed");
}

/* what the screen is: density, the part of the window not under system bars or a cutout, the orientation */
static void display_update(player* p)
{
    if (!p->view || !sg_view_set_display) return;
    int32_t density = p->density;
    if (density <= 0 || density == ACONFIGURATION_DENSITY_ANY) density = 160;
    float k = p->win_w ? (float)p->w / (float)p->win_w : 1.0f;   /* view pixels per window pixel */
    sg_display_desc d = { .size = sizeof d, .width = p->w, .height = p->h, .scale = (float)density / 160.0f * k };
    /* the safe area: what the content rect leaves out, and the cutout and system bars (WindowInsets), whichever is more */
    int in[4] = { p->insets[0], p->insets[1], p->insets[2], p->insets[3] };
    ARect r = p->content;
    if (r.right > r.left && r.bottom > r.top) {
        int c[4] = { r.left, r.top, (int)p->win_w - r.right, (int)p->win_h - r.bottom };
        for (int i = 0; i < 4; i++) if (c[i] > in[i]) in[i] = c[i];
    }
    d.safe_left = (float)in[0] * k;
    d.safe_top = (float)in[1] * k;
    d.safe_right = (float)in[2] * k;
    d.safe_bottom = (float)in[3] * k;
    /* the orientation as the screen is seen: Display.getRotation 90 = the device turned counter-clockwise (its top to
       the left: landscape with the home side on the right, SG_ORIENTATION_LANDSCAPE), 270 the other way */
    static const uint32_t by_rotation[4] = { SG_ORIENTATION_PORTRAIT, SG_ORIENTATION_LANDSCAPE, SG_ORIENTATION_PORTRAIT_UPSIDE_DOWN, SG_ORIENTATION_LANDSCAPE_RIGHT };
    d.orientation = p->rotation >= 0 && p->rotation < 4 && (p->w > p->h) == (p->rotation & 1) ? by_rotation[p->rotation]
                  : p->w > p->h ? SG_ORIENTATION_LANDSCAPE : SG_ORIENTATION_PORTRAIT;
    sg_view_set_display(p->view, &d);
    LOGI("display: %ux%u scale %.2f safe %.0f %.0f %.0f %.0f %s", p->w, p->h, d.scale, d.safe_left, d.safe_top, d.safe_right, d.safe_bottom,
         d.orientation == SG_ORIENTATION_LANDSCAPE ? "landscape" : "portrait");
}

/* the window's size and the size the game renders at (ANativeWindow_setBuffersGeometry: the buffers get that size and
   the compositor scales them to the window). Returns true when the view size changed. */
static bool apply_geometry(player* p)
{
    ANativeWindow_setBuffersGeometry(p->window, 0, 0, 0);   /* back to the window's own size, to read it */
    uint32_t ww = (uint32_t)ANativeWindow_getWidth(p->window), wh = (uint32_t)ANativeWindow_getHeight(p->window);
    if (!ww || !wh) return false;
    float s = p->render_scale;
    if (s <= 0) { uint32_t lng = ww > wh ? ww : wh; s = lng > 1600 ? 1600.0f / (float)lng : 1.0f; }
    if (s < 0.25f) s = 0.25f;
    uint32_t w = (uint32_t)((float)ww * s + 0.5f), h = (uint32_t)((float)wh * s + 0.5f);
    if (w != ww || h != wh) ANativeWindow_setBuffersGeometry(p->window, (int32_t)w, (int32_t)h, 0);
    bool changed = w != p->w || h != p->h;
    p->win_w = ww; p->win_h = wh; p->w = w; p->h = h;
    if (changed) LOGI("render: %ux%u for a %ux%u window (scale %.2f)", w, h, ww, wh, s);
    return changed;
}

static void view_create(player* p)
{
    if (!p->window || p->failed || !p->ctx) return;
    apply_geometry(p);
    if (p->view && p->surface_lost) {
        /* the same view on the new window: the game's per-view targets stay */
        if (sg_view_surface_recreated(p->view, p->window, p->w, p->h) == SG_OK) {
            p->surface_lost = false;
            LOGI("view: %ux%u (surface recreated)", p->w, p->h);
            display_update(p);
            p->last = now_s();
            return;
        }
        LOGW("sg_view_surface_recreated: %s; a new view", sg_last_error());
        sg_view_destroy(p->view);
        p->view = NULL;
        p->surface_lost = false;
    }
    if (p->view) return;
    if (sg_view_create_hwnd(p->ctx, p->window, p->w, p->h, &p->view) != SG_OK) {
        LOGE("sg_view_create_hwnd: %s", sg_last_error());
        p->view = NULL;
        return;
    }
    LOGI("view: %ux%u", p->w, p->h);
    display_update(p);
    p->last = now_s();
}

/* the window is going away: keep the view without a surface where the runtime can, else destroy it */
static void view_lose(player* p)
{
    if (p->view && !p->surface_lost) {
        set_suspended(p, true);   /* waits for the GPU: nothing presents into the window any more */
        if (sg_view_surface_lost && sg_view_surface_recreated && sg_view_surface_lost(p->view) == SG_OK) {
            p->surface_lost = true;
            LOGI("surface lost (the view stays)");
        } else {
            sg_view_destroy(p->view);
            p->view = NULL;
            LOGI("view destroyed (the window went away)");
        }
    }
    p->window = NULL;
    pthread_mutex_lock(&g_sync.mu);
    g_sync.window_in_use = false;
    pthread_cond_broadcast(&g_sync.cv);
    pthread_mutex_unlock(&g_sync.mu);
}

static void view_destroy(player* p)
{
    if (!p->view) return;
    sg_view_destroy(p->view);
    p->view = NULL;
    LOGI("view destroyed (the window went away)");
}

static void unload(player* p)
{
    view_destroy(p);
    if (p->game) sg_game_destroy(p->game);
    if (p->ctx) sg_context_destroy(p->ctx);
    p->game = NULL;
    p->ctx = NULL;
}

/* ------------------------------------------------------------------ input */

/* Android key code -> JavaScript keyCode (Shadertoy's keyboard texture) */
static uint32_t js_key(int32_t k)
{
    if (k >= AKEYCODE_A && k <= AKEYCODE_Z) return 'A' + (uint32_t)(k - AKEYCODE_A);
    if (k >= AKEYCODE_0 && k <= AKEYCODE_9) return '0' + (uint32_t)(k - AKEYCODE_0);
    if (k >= AKEYCODE_F1 && k <= AKEYCODE_F12) return 112 + (uint32_t)(k - AKEYCODE_F1);
    if (k >= AKEYCODE_NUMPAD_0 && k <= AKEYCODE_NUMPAD_9) return 96 + (uint32_t)(k - AKEYCODE_NUMPAD_0);
    switch (k) {
    case AKEYCODE_DPAD_LEFT: return 37;
    case AKEYCODE_DPAD_UP: return 38;
    case AKEYCODE_DPAD_RIGHT: return 39;
    case AKEYCODE_DPAD_DOWN: return 40;
    case AKEYCODE_DPAD_CENTER: case AKEYCODE_ENTER: case AKEYCODE_NUMPAD_ENTER: return 13;
    case AKEYCODE_SPACE: return 32;
    case AKEYCODE_TAB: return 9;
    case AKEYCODE_DEL: return 8;
    case AKEYCODE_FORWARD_DEL: return 46;
    case AKEYCODE_ESCAPE: case AKEYCODE_BACK: return 27;
    case AKEYCODE_SHIFT_LEFT: case AKEYCODE_SHIFT_RIGHT: return 16;
    case AKEYCODE_CTRL_LEFT: case AKEYCODE_CTRL_RIGHT: return 17;
    case AKEYCODE_ALT_LEFT: case AKEYCODE_ALT_RIGHT: return 18;
    case AKEYCODE_META_LEFT: case AKEYCODE_META_RIGHT: return 91;
    case AKEYCODE_CAPS_LOCK: return 20;
    case AKEYCODE_MOVE_HOME: return 36;
    case AKEYCODE_MOVE_END: return 35;
    case AKEYCODE_PAGE_UP: return 33;
    case AKEYCODE_PAGE_DOWN: return 34;
    case AKEYCODE_INSERT: return 45;
    case AKEYCODE_COMMA: return 188;
    case AKEYCODE_PERIOD: return 190;
    case AKEYCODE_MINUS: return 189;
    case AKEYCODE_EQUALS: return 187;
    case AKEYCODE_SEMICOLON: return 186;
    case AKEYCODE_APOSTROPHE: return 222;
    case AKEYCODE_SLASH: return 191;
    case AKEYCODE_BACKSLASH: return 220;
    case AKEYCODE_LEFT_BRACKET: return 219;
    case AKEYCODE_RIGHT_BRACKET: return 221;
    case AKEYCODE_GRAVE: return 192;
    /* gamepad: the keys a keyboard game already reads */
    case AKEYCODE_BUTTON_A: return 32;
    case AKEYCODE_BUTTON_B: return 27;
    case AKEYCODE_BUTTON_X: return 'E';
    case AKEYCODE_BUTTON_Y: return 'Q';
    case AKEYCODE_BUTTON_START: return 13;
    default: return 0;
    }
}

/* one finger: the engine's touch API, or (without it) the first finger as the mouse. x, y: window pixels from the top
   left (Android's), sent bottom-left as iMouse */
static void touch(player* p, int id, int phase, float x, float y, float pressure, float radius)
{
    if (!p->game) return;
    if (p->win_w && p->win_w != p->w) { float k = (float)p->w / (float)p->win_w; x *= k; y *= k; radius *= k; }
    float gy = (float)p->h - y;
    if (sg_input_touch) { sg_input_touch(p->game, (uint64_t)id, phase, x, gy, pressure, radius); return; }
    if (phase == SG_TOUCH_BEGAN && p->mouse_finger < 0) {
        p->mouse_finger = id;
        sg_input_mouse_move(p->game, x, gy);
        sg_input_mouse_button(p->game, 0, 1);
    } else if (id == p->mouse_finger) {
        sg_input_mouse_move(p->game, x, gy);
        if (phase == SG_TOUCH_ENDED || phase == SG_TOUCH_CANCELLED) { sg_input_mouse_button(p->game, 0, 0); p->mouse_finger = -1; }
    }
}

/* ------------------------------------------------------------------ two threads
 * The activity's thread (android_main) only pumps the looper: input, lifecycle. The game runs on a thread of its own
 * (load, frames), so a long load or a slow frame never leaves input waiting (Android's "isn't responding" after 5 s).
 * They meet in g_sync: input becomes queued events, the window and the resumed state are shared, and losing the
 * window waits until the game thread has let go of it (the swapchain presents into it). */

static void push_event(input_event e)
{
    pthread_mutex_lock(&g_sync.mu);
    if (g_sync.ev_count < EVENT_CAP) g_sync.ev[g_sync.ev_count++] = e;
    pthread_cond_broadcast(&g_sync.cv);
    pthread_mutex_unlock(&g_sync.mu);
}

static void apply_event(player* p, const input_event* e)
{
    if (!p->game) return;
    switch (e->type) {
    case EV_TOUCH: touch(p, e->id, e->phase, e->x, e->y, e->pressure, e->radius); break;
    case EV_MOUSE_MOVE: {
        float k = p->win_w ? (float)p->w / (float)p->win_w : 1.0f;
        sg_input_mouse_move(p->game, e->x * k, (float)p->h - e->y * k);
        break;
    }
    case EV_MOUSE_BUTTON: sg_input_mouse_button(p->game, e->id, e->down); break;
    case EV_WHEEL: sg_input_mouse_wheel(p->game, e->x); break;
    case EV_KEY: sg_input_key(p->game, e->key, e->down); break;
    case EV_FOCUS_LOST: sg_input_focus_lost(p->game); break;
    case EV_TRIM: if (p->ctx && sg_context_trim_memory) sg_context_trim_memory(p->ctx, 1); break;
    case EV_MOTION:
        if (sg_input_motion) {
            sg_motion m = { .size = sizeof m, .flags = (uint32_t)e->id };
            memcpy(m.gravity, e->m, 12); memcpy(m.acceleration, e->m + 3, 12); memcpy(m.rotation_rate, e->m + 6, 12);
            sg_input_motion(p->game, &m);
        }
        break;
    case EV_TEXT: if (sg_input_text) sg_input_text(p->game, e->text); break;
    default: break;
    }
}

/* ------------------------------------------------------------------ the activity thread's JNI: insets, rotation, characters
 * NativeActivity has no Java of ours, so what only the framework knows comes through JNI on the activity thread (attached
 * once in android_main): the display cutout and system bars (WindowInsets), the display rotation (for the sensors' axes),
 * and the character a key makes (KeyEvent.getUnicodeChar: the soft keyboard sends key events to a NativeActivity). */
static JNIEnv* g_env;

static jobject call_obj(jobject o, const char* name, const char* sig)
{
    if (!o) return NULL;
    jclass c = (*g_env)->GetObjectClass(g_env, o);
    jmethodID m = (*g_env)->GetMethodID(g_env, c, name, sig);
    jobject r = m ? (*g_env)->CallObjectMethod(g_env, o, m) : NULL;
    (*g_env)->DeleteLocalRef(g_env, c);
    if ((*g_env)->ExceptionCheck(g_env)) { (*g_env)->ExceptionClear(g_env); return NULL; }
    return r;
}

static int call_int(jobject o, const char* name)
{
    if (!o) return 0;
    jclass c = (*g_env)->GetObjectClass(g_env, o);
    jmethodID m = (*g_env)->GetMethodID(g_env, c, name, "()I");
    int r = m ? (*g_env)->CallIntMethod(g_env, o, m) : 0;
    (*g_env)->DeleteLocalRef(g_env, c);
    if ((*g_env)->ExceptionCheck(g_env)) { (*g_env)->ExceptionClear(g_env); return 0; }
    return r;
}

/* (activity thread, g_sync locked by the caller) */
static void query_screen(struct android_app* app)
{
    if (!g_env) return;
    jobject act = app->activity->clazz;
    jobject wm = call_obj(act, "getWindowManager", "()Landroid/view/WindowManager;");
    jobject disp = call_obj(wm, "getDefaultDisplay", "()Landroid/view/Display;");
    if (disp) g_sync.rotation = call_int(disp, "getRotation") & 3;
    jobject win = call_obj(act, "getWindow", "()Landroid/view/Window;");
    jobject decor = call_obj(win, "getDecorView", "()Landroid/view/View;");
    jobject ins = call_obj(decor, "getRootWindowInsets", "()Landroid/view/WindowInsets;");
    if (ins) {
        int in[4] = { call_int(ins, "getSystemWindowInsetLeft"), call_int(ins, "getSystemWindowInsetTop"),
                      call_int(ins, "getSystemWindowInsetRight"), call_int(ins, "getSystemWindowInsetBottom") };
        jobject cut = call_obj(ins, "getDisplayCutout", "()Landroid/view/DisplayCutout;");
        if (cut) {
            int c[4] = { call_int(cut, "getSafeInsetLeft"), call_int(cut, "getSafeInsetTop"), call_int(cut, "getSafeInsetRight"), call_int(cut, "getSafeInsetBottom") };
            for (int i = 0; i < 4; i++) if (c[i] > in[i]) in[i] = c[i];
            (*g_env)->DeleteLocalRef(g_env, cut);
        }
        if (memcmp(in, g_sync.insets, sizeof in)) {
            memcpy(g_sync.insets, in, sizeof in);
            g_sync.geometry_dirty = true;
            LOGI("insets: %d %d %d %d (cutout, system bars), rotation %d", in[0], in[1], in[2], in[3], g_sync.rotation * 90);
        }
        (*g_env)->DeleteLocalRef(g_env, ins);
    }
    jobject refs[] = { wm, disp, win, decor };
    for (int i = 0; i < 4; i++) if (refs[i]) (*g_env)->DeleteLocalRef(g_env, refs[i]);
}

/* The soft keyboard. ANativeActivity_showSoftInput asks InputMethodManager.showSoftInput for NativeActivity's content
   view, which is no text editor, and current Android ignores it; toggleSoftInput (SHOW_FORCED) still shows a keyboard
   for the focused window. Tracked here so a toggle never hides one the player didn't show. (activity thread) */
static bool g_ime_shown;
static double g_ime_at;

/* is the soft keyboard on screen (WindowInsets.isVisible(Type.ime()), API 30); -1 when unknown */
static int ime_visible(struct android_app* app)
{
    if (!g_env) return -1;
    static jclass type_cls;
    static jmethodID ime_m;
    if (!type_cls) {
        jclass c = (*g_env)->FindClass(g_env, "android/view/WindowInsets$Type");
        if (!c) { (*g_env)->ExceptionClear(g_env); return -1; }
        type_cls = (*g_env)->NewGlobalRef(g_env, c);
        (*g_env)->DeleteLocalRef(g_env, c);
        ime_m = (*g_env)->GetStaticMethodID(g_env, type_cls, "ime", "()I");
    }
    if (!ime_m) return -1;
    int mask = (*g_env)->CallStaticIntMethod(g_env, type_cls, ime_m);
    jobject win = call_obj(app->activity->clazz, "getWindow", "()Landroid/view/Window;");
    jobject decor = call_obj(win, "getDecorView", "()Landroid/view/View;");
    jobject ins = call_obj(decor, "getRootWindowInsets", "()Landroid/view/WindowInsets;");
    int r = -1;
    if (ins) {
        jclass ic = (*g_env)->GetObjectClass(g_env, ins);
        jmethodID vis = (*g_env)->GetMethodID(g_env, ic, "isVisible", "(I)Z");
        if (vis) r = (*g_env)->CallBooleanMethod(g_env, ins, vis, mask) ? 1 : 0;
        if ((*g_env)->ExceptionCheck(g_env)) { (*g_env)->ExceptionClear(g_env); r = -1; }
        (*g_env)->DeleteLocalRef(g_env, ic);
        (*g_env)->DeleteLocalRef(g_env, ins);
    }
    if (win) (*g_env)->DeleteLocalRef(g_env, win);
    if (decor) (*g_env)->DeleteLocalRef(g_env, decor);
    return r;
}

static void ime_show(struct android_app* app, bool show)
{
    /* the keyboard as it is (the system hides it on a rotation, the user with Back): asked again when it differs from
       what the game wants, at most twice a second */
    int vis = ime_visible(app);
    if (vis >= 0) g_ime_shown = vis == 1;
    if (show == g_ime_shown || now_s() - g_ime_at < 0.5) return;
    g_ime_at = now_s();
    g_ime_shown = show;
    if (show) ANativeActivity_showSoftInput(app->activity, ANATIVEACTIVITY_SHOW_SOFT_INPUT_FORCED);
    else ANativeActivity_hideSoftInput(app->activity, 0);
    if (!g_env) return;
    jstring name = (*g_env)->NewStringUTF(g_env, "input_method");
    jclass ac = (*g_env)->GetObjectClass(g_env, app->activity->clazz);
    jmethodID gs = (*g_env)->GetMethodID(g_env, ac, "getSystemService", "(Ljava/lang/String;)Ljava/lang/Object;");
    jobject imm = gs ? (*g_env)->CallObjectMethod(g_env, app->activity->clazz, gs, name) : NULL;
    if (imm) {
        jclass ic = (*g_env)->GetObjectClass(g_env, imm);
        if (show) {
            jmethodID t = (*g_env)->GetMethodID(g_env, ic, "toggleSoftInput", "(II)V");
            if (t) (*g_env)->CallVoidMethod(g_env, imm, t, 2 /* SHOW_FORCED */, 0);
        } else {
            jobject win = call_obj(app->activity->clazz, "getWindow", "()Landroid/view/Window;");
            jobject decor = call_obj(win, "getDecorView", "()Landroid/view/View;");
            jobject token = call_obj(decor, "getWindowToken", "()Landroid/os/IBinder;");
            jmethodID h = (*g_env)->GetMethodID(g_env, ic, "hideSoftInputFromWindow", "(Landroid/os/IBinder;I)Z");
            if (h && token) (*g_env)->CallBooleanMethod(g_env, imm, h, token, 0);
            jobject refs[] = { win, decor, token };
            for (int i = 0; i < 3; i++) if (refs[i]) (*g_env)->DeleteLocalRef(g_env, refs[i]);
        }
        (*g_env)->DeleteLocalRef(g_env, ic);
        (*g_env)->DeleteLocalRef(g_env, imm);
    }
    if ((*g_env)->ExceptionCheck(g_env)) { (*g_env)->ExceptionDescribe(g_env); (*g_env)->ExceptionClear(g_env); }
    (*g_env)->DeleteLocalRef(g_env, ac);
    (*g_env)->DeleteLocalRef(g_env, name);
}

/* the character a key event makes (0: none) */
static uint32_t key_char(AInputEvent* e)
{
    if (!g_env) return 0;
    static jclass cls;
    static jmethodID ctor, get;
    if (!cls) {
        jclass c = (*g_env)->FindClass(g_env, "android/view/KeyEvent");
        if (!c) { (*g_env)->ExceptionClear(g_env); return 0; }
        cls = (*g_env)->NewGlobalRef(g_env, c);
        (*g_env)->DeleteLocalRef(g_env, c);
        ctor = (*g_env)->GetMethodID(g_env, cls, "<init>", "(II)V");
        get = (*g_env)->GetMethodID(g_env, cls, "getUnicodeChar", "(I)I");
    }
    if (!ctor || !get) return 0;
    jobject k = (*g_env)->NewObject(g_env, cls, ctor, AKeyEvent_getAction(e), AKeyEvent_getKeyCode(e));
    if (!k) { (*g_env)->ExceptionClear(g_env); return 0; }
    int ch = (*g_env)->CallIntMethod(g_env, k, get, AKeyEvent_getMetaState(e));
    (*g_env)->DeleteLocalRef(g_env, k);
    if ((*g_env)->ExceptionCheck(g_env)) { (*g_env)->ExceptionClear(g_env); return 0; }
    return ch > 0 && !(ch & 0x80000000) ? (uint32_t)ch : 0;
}

static void utf8(uint32_t c, char* out)
{
    if (c < 0x80) { out[0] = (char)c; out[1] = 0; }
    else if (c < 0x800) { out[0] = (char)(0xC0 | (c >> 6)); out[1] = (char)(0x80 | (c & 0x3F)); out[2] = 0; }
    else if (c < 0x10000) { out[0] = (char)(0xE0 | (c >> 12)); out[1] = (char)(0x80 | ((c >> 6) & 0x3F)); out[2] = (char)(0x80 | (c & 0x3F)); out[3] = 0; }
    else { out[0] = (char)(0xF0 | (c >> 18)); out[1] = (char)(0x80 | ((c >> 12) & 0x3F)); out[2] = (char)(0x80 | ((c >> 6) & 0x3F)); out[3] = (char)(0x80 | (c & 0x3F)); out[4] = 0; }
}

/* ------------------------------------------------------------------ device motion (the activity thread's looper)
 * Gravity, linear acceleration and the gyroscope when the game reads motion (touch.json readsMotion, or project.json
 * "sgpu": { "motion": true }), on while resumed. Android's axes are the device's natural ones with gravity pointing up
 * (the reaction); the engine wants the screen's axes with gravity pointing down (as iOS): turned by Display.getRotation
 * and negated. Without a gravity sensor, the accelerometer low-passed is the gravity. */
#define LOOPER_ID_SENSORS LOOPER_ID_USER
static ASensorManager*    g_sensors;
static ASensorEventQueue* g_sensor_queue;
static const ASensor     *g_s_gravity, *g_s_linear, *g_s_accel, *g_s_gyro;
static bool               g_sensors_on;
static float              g_motion[9];
static uint32_t           g_motion_flags;

static void sensors_init(struct android_app* app)
{
    g_sensors = ASensorManager_getInstanceForPackage(NULL);
    if (!g_sensors) return;
    g_s_gravity = ASensorManager_getDefaultSensor(g_sensors, ASENSOR_TYPE_GRAVITY);
    g_s_linear = ASensorManager_getDefaultSensor(g_sensors, ASENSOR_TYPE_LINEAR_ACCELERATION);
    g_s_accel = ASensorManager_getDefaultSensor(g_sensors, ASENSOR_TYPE_ACCELEROMETER);
    g_s_gyro = ASensorManager_getDefaultSensor(g_sensors, ASENSOR_TYPE_GYROSCOPE);
    g_sensor_queue = ASensorManager_createEventQueue(g_sensors, app->looper, LOOPER_ID_SENSORS, NULL, NULL);
}

static void sensors_enable(bool on)
{
    if (!g_sensor_queue || on == g_sensors_on) return;
    g_sensors_on = on;
    const ASensor* list[] = { g_s_gravity, g_s_linear, g_s_accel, g_s_gyro };
    for (int i = 0; i < 4; i++) {
        if (!list[i]) continue;
        if (on) { ASensorEventQueue_enableSensor(g_sensor_queue, list[i]); ASensorEventQueue_setEventRate(g_sensor_queue, list[i], 16667); }
        else ASensorEventQueue_disableSensor(g_sensor_queue, list[i]);
    }
    LOGI("motion sensors %s (gravity %s, accelerometer %s, gyroscope %s)", on ? "on" : "off", g_s_gravity ? "yes" : "no", g_s_accel ? "yes" : "no", g_s_gyro ? "yes" : "no");
}

/* device axes -> screen axes for the display rotation */
static void to_screen(const float* v, int rotation, float* out)
{
    float x = v[0], y = v[1];
    switch (rotation & 3) {
    case 1: out[0] = -y; out[1] = x; break;
    case 2: out[0] = -x; out[1] = -y; break;
    case 3: out[0] = y; out[1] = -x; break;
    default: out[0] = x; out[1] = y; break;
    }
    out[2] = v[2];
}

static void sensors_read(void)
{
    ASensorEvent ev[16];
    ssize_t n;
    bool any = false;
    int rot;
    pthread_mutex_lock(&g_sync.mu);
    rot = g_sync.rotation;
    pthread_mutex_unlock(&g_sync.mu);
    while ((n = ASensorEventQueue_getEvents(g_sensor_queue, ev, 16)) > 0) {
        for (ssize_t i = 0; i < n; i++) {
            float v[3];
            switch (ev[i].type) {
            case ASENSOR_TYPE_GRAVITY:
                to_screen(ev[i].vector.v, rot, v);
                for (int k = 0; k < 3; k++) g_motion[k] = -v[k];
                g_motion_flags |= SG_MOTION_GRAVITY; any = true; break;
            case ASENSOR_TYPE_LINEAR_ACCELERATION:
                to_screen(ev[i].vector.v, rot, v);
                for (int k = 0; k < 3; k++) g_motion[3 + k] = -v[k];
                g_motion_flags |= SG_MOTION_ACCELERATION; any = true; break;
            case ASENSOR_TYPE_ACCELEROMETER:
                if (g_s_gravity && g_s_linear) break;
                to_screen(ev[i].vector.v, rot, v);
                for (int k = 0; k < 3; k++) {
                    float g = g_motion_flags & SG_MOTION_GRAVITY ? g_motion[k] * 0.9f + -v[k] * 0.1f : -v[k];   /* low pass */
                    g_motion[k] = g;
                    g_motion[3 + k] = -v[k] - g;
                }
                g_motion_flags |= SG_MOTION_GRAVITY | SG_MOTION_ACCELERATION; any = true; break;
            case ASENSOR_TYPE_GYROSCOPE:
                to_screen(ev[i].vector.v, rot, v);
                memcpy(g_motion + 6, v, sizeof v);
                g_motion_flags |= SG_MOTION_ROTATION; any = true; break;
            default: break;
            }
        }
    }
    if (any) {
        input_event e = { .type = EV_MOTION, .id = (int)g_motion_flags };
        memcpy(e.m, g_motion, sizeof e.m);
        pthread_mutex_lock(&g_sync.mu);
        /* one motion event in the queue at a time: the newest replaces it */
        int at = -1;
        for (int i = 0; i < g_sync.ev_count; i++) if (g_sync.ev[i].type == EV_MOTION) at = i;
        if (at >= 0) g_sync.ev[at] = e;
        else if (g_sync.ev_count < EVENT_CAP) g_sync.ev[g_sync.ev_count++] = e;
        pthread_cond_broadcast(&g_sync.cv);
        pthread_mutex_unlock(&g_sync.mu);
    }
}

/* (the activity's thread) */
static int32_t on_input(struct android_app* app, AInputEvent* e)
{
    player* p = (player*)app->userData;
    int32_t type = AInputEvent_getType(e);
    if (type == AINPUT_EVENT_TYPE_MOTION) {
        int32_t src = AInputEvent_getSource(e);
        int32_t action = AMotionEvent_getAction(e);
        int32_t kind = action & AMOTION_EVENT_ACTION_MASK;
        size_t index = (size_t)((action & AMOTION_EVENT_ACTION_POINTER_INDEX_MASK) >> AMOTION_EVENT_ACTION_POINTER_INDEX_SHIFT);
        if ((src & AINPUT_SOURCE_MOUSE) == AINPUT_SOURCE_MOUSE && !sg_input_touch) {
            /* a real mouse (emulator, Chromebook, DeX) */
            push_event((input_event){ .type = EV_MOUSE_MOVE, .x = AMotionEvent_getX(e, 0), .y = AMotionEvent_getY(e, 0) });
            if (kind == AMOTION_EVENT_ACTION_DOWN || kind == AMOTION_EVENT_ACTION_UP)
                push_event((input_event){ .type = EV_MOUSE_BUTTON, .id = 0, .down = kind == AMOTION_EVENT_ACTION_DOWN });
            if (kind == AMOTION_EVENT_ACTION_SCROLL) push_event((input_event){ .type = EV_WHEEL, .x = AMotionEvent_getAxisValue(e, AMOTION_EVENT_AXIS_VSCROLL, 0) });
            return 1;
        }
#define FINGER(i, ph) push_event((input_event){ .type = EV_TOUCH, .id = AMotionEvent_getPointerId(e, i), .phase = (ph), .x = AMotionEvent_getX(e, i), \
                                                .y = AMotionEvent_getY(e, i), .pressure = AMotionEvent_getPressure(e, i), .radius = AMotionEvent_getTouchMajor(e, i) * 0.5f })
        switch (kind) {
        case AMOTION_EVENT_ACTION_DOWN: case AMOTION_EVENT_ACTION_POINTER_DOWN: FINGER(index, SG_TOUCH_BEGAN); break;
        case AMOTION_EVENT_ACTION_UP: case AMOTION_EVENT_ACTION_POINTER_UP: FINGER(index, SG_TOUCH_ENDED); break;
        case AMOTION_EVENT_ACTION_MOVE: for (size_t i = 0; i < AMotionEvent_getPointerCount(e); i++) FINGER(i, SG_TOUCH_MOVED); break;
        case AMOTION_EVENT_ACTION_CANCEL: for (size_t i = 0; i < AMotionEvent_getPointerCount(e); i++) FINGER(i, SG_TOUCH_CANCELLED); break;
        default: return 0;
        }
#undef FINGER
        return 1;
    }
    if (type == AINPUT_EVENT_TYPE_KEY) {
        int32_t code = AKeyEvent_getKeyCode(e), action = AKeyEvent_getAction(e);
        if (code == AKEYCODE_VOLUME_UP || code == AKEYCODE_VOLUME_DOWN || code == AKEYCODE_VOLUME_MUTE) return 0;   /* the system's */
        if (code == AKEYCODE_BACK) {
            /* Back: Escape to the game (menus, pause); held for half a second: leave the game */
            if (action == AKEY_EVENT_ACTION_DOWN && AKeyEvent_getRepeatCount(e) == 0) {
                p->back_down_at = AKeyEvent_getDownTime(e);
                push_event((input_event){ .type = EV_KEY, .key = 27, .down = 1 });
            } else if (action == AKEY_EVENT_ACTION_DOWN && (AKeyEvent_getEventTime(e) - p->back_down_at) > 500000000LL) {
                if (p->back_down_at) {
                    p->back_down_at = 0;
                    push_event((input_event){ .type = EV_KEY, .key = 27, .down = 0 });
                    LOGI("back held: leaving");
                    ANativeActivity_finish(app->activity);
                }
            } else if (action == AKEY_EVENT_ACTION_UP) push_event((input_event){ .type = EV_KEY, .key = 27, .down = 0 });
            return 1;
        }
        /* the soft keyboard is up: printable keys are text (sg_input_text), Backspace and Enter stay keys */
        pthread_mutex_lock(&g_sync.mu);
        bool typing = g_sync.keyboard;
        pthread_mutex_unlock(&g_sync.mu);
        if (typing && code != AKEYCODE_DEL && code != AKEYCODE_ENTER && code != AKEYCODE_ESCAPE) {
            uint32_t ch = action == AKEY_EVENT_ACTION_DOWN ? key_char(e) : 0;
            if (ch >= 0x20) {
                input_event t = { .type = EV_TEXT };
                utf8(ch, t.text);
                push_event(t);
                return 1;
            }
            if (action == AKEY_EVENT_ACTION_UP && key_char(e) >= 0x20) return 1;
        }
        uint32_t k = js_key(code);
        if (!k) return 0;
        if (action == AKEY_EVENT_ACTION_DOWN && AKeyEvent_getRepeatCount(e) == 0) push_event((input_event){ .type = EV_KEY, .key = k, .down = 1 });
        else if (action == AKEY_EVENT_ACTION_UP) push_event((input_event){ .type = EV_KEY, .key = k, .down = 0 });
        return 1;
    }
    return 0;
}

/* (the activity's thread) */
static void on_cmd(struct android_app* app, int32_t cmd)
{
    pthread_mutex_lock(&g_sync.mu);
    switch (cmd) {
    case APP_CMD_INIT_WINDOW:
        g_sync.window = app->window;
        query_screen(app);
        break;
    case APP_CMD_TERM_WINDOW:
        /* the window goes when this returns: wait until the game thread has let go of it */
        g_sync.window = NULL;
        pthread_cond_broadcast(&g_sync.cv);
        while (g_sync.window_in_use && !g_sync.game_done) pthread_cond_wait(&g_sync.cv, &g_sync.mu);
        break;
    case APP_CMD_CONFIG_CHANGED: case APP_CMD_CONTENT_RECT_CHANGED: case APP_CMD_WINDOW_RESIZED:
        g_sync.geometry_dirty = true;
        g_sync.density = app->config ? AConfiguration_getDensity(app->config) : 0;
        g_sync.content = app->contentRect;
        query_screen(app);
        break;
    case APP_CMD_LOST_FOCUS:
        if (g_sync.ev_count < EVENT_CAP) g_sync.ev[g_sync.ev_count++] = (input_event){ .type = EV_FOCUS_LOST };
        break;
    case APP_CMD_RESUME: g_sync.resumed = true; LOGI("onResume"); if (g_sync.want_motion) sensors_enable(true); break;
    case APP_CMD_PAUSE: g_sync.resumed = false; LOGI("onPause"); sensors_enable(false); break;
    case APP_CMD_LOW_MEMORY:
        LOGW("low memory");
        if (g_sync.ev_count < EVENT_CAP) g_sync.ev[g_sync.ev_count++] = (input_event){ .type = EV_TRIM };
        break;
    case APP_CMD_DESTROY: LOGI("onDestroy"); break;
    default: break;
    }
    pthread_cond_broadcast(&g_sync.cv);
    pthread_mutex_unlock(&g_sync.mu);
}

static void screenshot(player* p, const char* name)
{
    char path[1400];
    snprintf(path, sizeof path, "%s/%s", p->shots_dir, name);
    if (sg_view_screenshot(p->view, path) == SG_OK) LOGI("screenshot: %s", path);
    else LOGE("screenshot %s: %s", path, sg_last_error());
}

static void frame(player* p)
{
    /* rotation, split screen, a new window size (told by the activity thread: geometry_dirty) */
    if (p->geometry_dirty) {
        p->geometry_dirty = false;
        if (apply_geometry(p)) {
            sg_view_resize(p->view, p->w, p->h);
            LOGI("view: %ux%u", p->w, p->h);
        }
        display_update(p);
    }
    for (int i = 0; i < p->key_count; i++)
        if (p->keys[i].frame == p->frame) sg_input_key(p->game, p->keys[i].key, p->keys[i].down);
    for (int i = 0; i < p->touch_count; i++)
        if (p->touches[i].frame == p->frame) touch(p, p->touches[i].id, p->touches[i].phase, p->touches[i].x, p->touches[i].y, 1.0f, 0.0f);
    double t = now_s();
    double dt = p->dt > 0 ? p->dt : t - p->last;
    p->last = t;
    if (dt > 0.25) dt = 0.25;   /* a stall is not game time */
    sg_game_update(p->game, dt);
    if (sg_game_render(p->game, p->view) != SG_OK) {
        LOGE("render: %s", sg_last_error());
        p->failed = true;
        return;
    }
    /* the soft keyboard: up while the game asks for text (GPU# Input.ShowKeyboard, a focused UI text field) */
    bool want_kb = sg_input_text_requested && sg_input_text_requested(p->game) != 0;
    if (want_kb != p->keyboard) {
        p->keyboard = want_kb;
        pthread_mutex_lock(&g_sync.mu);
        g_sync.keyboard = want_kb;
        pthread_mutex_unlock(&g_sync.mu);
        ALooper_wake(p->app->looper);   /* the activity thread shows or hides it (JNI there) */
        LOGI("soft keyboard %s", want_kb ? "shown" : "hidden");
    }
    sg_event evs[256];
    uint32_t n;
    while (sg_game_poll_events(p->game, evs, 256, &n) == SG_OK && n) {
        for (uint32_t i = 0; i < n; i++) {
            if (evs[i].type == 1110u) sg_game_set_time_scale(p->game, evs[i].x);      /* the game holds its own clock */
            else if (evs[i].type == 1111u) p->quit = true;                            /* the game asks to quit */
            else if (evs[i].type == 1112u && evs[i].x >= 0.25f && evs[i].x <= 1.0f && evs[i].x != p->render_scale) {
                p->render_scale = evs[i].x;                                            /* the game's render scale (its settings) */
                p->geometry_dirty = true;                                              /* applied at the next frame */
            }
        }
    }
    p->frame++;
    for (int i = 0; i < p->shot_count; i++) if (p->shots[i].frame == p->frame) screenshot(p, p->shots[i].name);
    if (p->frame % 600 == 0) {
        sg_game_stats st = { .size = sizeof st };
        sg_game_get_stats(p->game, &st);
        LOGI("frame %lld: %ux%u, gpu %.2f ms, %u bodies", p->frame, p->w, p->h, st.gpu_ms, st.body_count);
    }
    if (p->frames && p->frame >= p->frames) {
        sg_game_stats st = { .size = sizeof st };
        sg_game_get_stats(p->game, &st);
        printf("SGPU_RESULT {\"device\":\"%s\",\"frames\":%llu,\"ticks\":%llu,\"time\":%.4f,\"gpu_ms\":%.3f,\"bodies\":%u,\"width\":%u,\"height\":%u}\n",
               sg_context_device_name(p->ctx), (unsigned long long)st.frame, (unsigned long long)st.tick, st.time, st.gpu_ms, st.body_count, p->w, p->h);
        fflush(stdout);
        if (p->dump[0]) {
            char path[1400];
            snprintf(path, sizeof path, "%s/%s", p->shots_dir, p->dump);
            if (sg_game_dump_components(p->game, path) == SG_OK) LOGI("components dumped: %s", path);
            else LOGE("--dump-components: %s", sg_last_error());
        }
        p->quit = true;
    }
}

/* the game thread: load, then frames while there is a window and the activity is resumed */
static void* game_main(void* arg)
{
    player* p = (player*)arg;
    if (!extract_game(p) || !load(p)) p->failed = true;
    double pause_until = 0;
    static input_event evs[EVENT_CAP];
    bool finishing = false;
    for (;;) {
        if ((p->quit || p->failed) && !finishing) { finishing = true; LOGI("finishing"); ANativeActivity_finish(p->app->activity); }
        pthread_mutex_lock(&g_sync.mu);
        for (;;) {
            bool want = g_sync.destroy || g_sync.ev_count || g_sync.window != p->window || g_sync.resumed != p->seen_resumed || g_sync.geometry_dirty;
            bool live = !p->failed && !p->quit && g_sync.resumed && p->window && p->view && !p->surface_lost && now_s() >= pause_until;
            if (want || live) break;
            if (pause_until > 0) {
                struct timespec ts;
                clock_gettime(CLOCK_REALTIME, &ts);
                ts.tv_nsec += 50000000L;
                if (ts.tv_nsec >= 1000000000L) { ts.tv_sec++; ts.tv_nsec -= 1000000000L; }
                pthread_cond_timedwait(&g_sync.cv, &g_sync.mu, &ts);
                if (now_s() >= pause_until) break;
            } else pthread_cond_wait(&g_sync.cv, &g_sync.mu);
        }
        if (g_sync.destroy) { pthread_mutex_unlock(&g_sync.mu); break; }
        ANativeWindow* window = g_sync.window;
        bool resumed = g_sync.resumed;
        p->seen_resumed = resumed;
        int n = g_sync.ev_count;
        memcpy(evs, g_sync.ev, (size_t)n * sizeof *evs);
        g_sync.ev_count = 0;
        p->density = g_sync.density;
        p->content = g_sync.content;
        memcpy(p->insets, g_sync.insets, sizeof p->insets);
        p->rotation = g_sync.rotation;
        if (g_sync.geometry_dirty) { g_sync.geometry_dirty = false; p->geometry_dirty = true; }
        if (window && !p->failed) g_sync.window_in_use = true;   /* claimed before the lock goes: TERM_WINDOW waits for it */
        pthread_mutex_unlock(&g_sync.mu);

        for (int i = 0; i < n; i++) apply_event(p, &evs[i]);
        if (!resumed) set_suspended(p, true);
        if (window != p->window) {
            if (p->window) view_lose(p);
            p->window = window;
            if (!window || p->failed) {
                pthread_mutex_lock(&g_sync.mu);
                g_sync.window_in_use = false;
                pthread_cond_broadcast(&g_sync.cv);
                pthread_mutex_unlock(&g_sync.mu);
            } else view_create(p);
        }
        if (pause_until > 0 && now_s() >= pause_until) { pause_until = 0; LOGI("--pause-at: resuming"); p->last = now_s(); }
        bool live = !p->failed && !p->quit && resumed && p->window && p->view && !p->surface_lost && now_s() >= pause_until;
        if (!live) continue;
        if (p->suspended) { set_suspended(p, false); p->last = now_s(); }
        if (p->pause_at >= 0 && p->frame == p->pause_at) {
            /* the test of onPause/onResume without a person: suspend, keep the view, wait, resume */
            p->pause_at = -1;
            set_suspended(p, true);
            pause_until = now_s() + p->pause_seconds;
            continue;
        }
        frame(p);
    }
    unload(p);
    pthread_mutex_lock(&g_sync.mu);
    g_sync.game_done = true;
    g_sync.window_in_use = false;
    pthread_cond_broadcast(&g_sync.cv);
    pthread_mutex_unlock(&g_sync.mu);
    return NULL;
}

void android_main(struct android_app* app)
{
    redirect_stdio();
    static player pl;
    memset(&pl, 0, sizeof pl);
    player* p = &pl;
    p->app = app;
    p->mouse_finger = -1;
    p->pause_at = -1;
    p->suspended = true;   /* until the first resumed frame */
    app->userData = p;
    app->onAppCmd = on_cmd;
    app->onInputEvent = on_input;
    pthread_mutex_lock(&g_sync.mu);
    g_sync.window = NULL;
    g_sync.window_in_use = g_sync.resumed = g_sync.destroy = g_sync.game_done = false;
    g_sync.ev_count = 0;
    g_sync.density = app->config ? AConfiguration_getDensity(app->config) : 0;
    pthread_mutex_unlock(&g_sync.mu);
    char args[8192];
    if (intent_args(app, args, sizeof args)) { LOGI("args: %s", args); parse_args(p, args); }
    LOGI("A&GPU player started (%s)", app->activity->internalDataPath);

    if ((*app->activity->vm)->AttachCurrentThread(app->activity->vm, &g_env, NULL) != JNI_OK) g_env = NULL;
    multicast_lock(app, g_env);
    sensors_init(app);
    pthread_mutex_lock(&g_sync.mu);
    query_screen(app);
    pthread_mutex_unlock(&g_sync.mu);
    pthread_t game;
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setstacksize(&attr, 8u << 20);   /* the runtime keeps big frames on the stack in places */
    pthread_create(&game, &attr, game_main, p);
    pthread_attr_destroy(&attr);

    bool kb_poll = false;   /* the keyboard is wanted or up: look at it every 250 ms */
    while (!app->destroyRequested) {
        int events;
        struct android_poll_source* source;
        int id = ALooper_pollOnce(kb_poll ? 250 : -1, NULL, &events, (void**)&source);
        if (id >= 0 && source) source->process(app, source);
        if (id == LOOPER_ID_SENSORS && g_sensor_queue) sensors_read();
        /* the game thread found that the game reads motion (it wakes the looper) */
        pthread_mutex_lock(&g_sync.mu);
        bool motion = g_sync.want_motion && g_sync.resumed;
        bool kb = g_sync.keyboard && g_sync.resumed;
        pthread_mutex_unlock(&g_sync.mu);
        if (kb || g_ime_shown) ime_show(app, kb);
        kb_poll = kb || g_ime_shown;
        if (motion != g_sensors_on) sensors_enable(motion);
    }
    sensors_enable(false);
    if (g_sensor_queue) ASensorManager_destroyEventQueue(g_sensors, g_sensor_queue);
    g_sensor_queue = NULL;
    pthread_mutex_lock(&g_sync.mu);
    g_sync.destroy = true;
    pthread_cond_broadcast(&g_sync.cv);
    pthread_mutex_unlock(&g_sync.mu);
    pthread_join(game, NULL);
    if (g_env) { (*app->activity->vm)->DetachCurrentThread(app->activity->vm); g_env = NULL; }
    LOGI("A&GPU player stopped");
}
