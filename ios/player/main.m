/*
 * sgpu-player for iOS and iPadOS: runs the game shipped in the app bundle (<App>.app/game, baked: no compilers on a
 * phone) in a UIKit view whose layer is a CAMetalLayer (Vulkan on Metal through MoltenVK, linked in statically).
 * build.mjs --ios / --ios-sim / --ios-catalyst builds it; tools/ios/package.mjs makes the .app (docs/ios.md).
 *
 *   the loop        a CADisplayLink (the display's rate, ProMotion up to 120 Hz; project.json "sgpu.ios.fps" caps it)
 *   fingers         every UITouch to sg_input_touch (view pixels, bottom-left origin); the engine draws the on-screen
 *                   controls of project.json "sgpu.touch" and makes the first free finger the mouse
 *   keys            a hardware keyboard through UIPress (HID usage -> JavaScript key code, as the macOS player)
 *   text            sg_input_text_requested shows the soft keyboard (a hidden UIKeyInput view), typing -> sg_input_text
 *   motion          CoreMotion to sg_input_motion in screen axes, when project.json "sgpu.motion" is true
 *   the screen      safe area, scale and orientation to sg_view_set_display on every layout (rotation, split view)
 *   lifecycle       resign active / background: the display link stops and the game is suspended (audio stops, the
 *                   clock holds); active again: resumed. Memory warnings: sg_context_trim_memory
 *   files           the game is read from the bundle; everything the runtime writes goes to Library/Caches/sgpu (and
 *                   saves to Application Support) through sg_set_file_system: the signed bundle is never written
 *
 * Launch arguments (xcrun simctl launch <udid> <bundle id> ARGS, tools/ios/run.mjs): --scene NAME, --render-scale S
 * (view pixels per point; default the screen's, at most 2), --fps N, --screenshot FILE (written after --frames N frames,
 * relative paths under Documents), --quit-after N (frames, then exit: tests), --tools DIR (a development build with
 * compilers: Catalyst), --log-fps (one "SGPU_IOS {json}" line a second on stdout), --orientation portrait|landscape
 * (turns the interface at start), --rotate-at N (turns it to the other one at frame N: rotation tests),
 * --dump-components FILE (every component's record as JSON when --quit-after ends the run), --tap "F:X:Y;..." (a finger
 * down at frame F and up 4 frames later, X / Y as fractions of the view from its top left: tests press on-screen buttons).
 */
#import <UIKit/UIKit.h>
#import <QuartzCore/CAMetalLayer.h>
#import <CoreMotion/CoreMotion.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sgpu.h"

/* ------------------------------------------------------------------ options */

typedef struct options {
    char scene[256], screenshot[1024], tools[1024], orientation[16], dump[1024], taps[512];
    char join[256], name[64];      /* --join CODE|LINK|HOST[:PORT], --name (multiplayer) */
    int  host;                     /* --host [PORT]: 0 = no, else PORT + 1 (1 = the project's port) */
    double render_scale, fps;
    long long frames, quit_after, rotate_at;
    bool log_fps;
} options;

static options      g_opt = { .frames = 60 };
static sg_context*  g_ctx;
static sg_game*     g_game;
static sg_view*     g_view;
static bool         g_suspended;
/* the share of the screen's pixels each side the view renders (user event 1112 from the game's settings, project.json
   "sgpu.mobile.renderScale"; default: at most 2 pixels per point) */
static double       g_share;

static void log_cb(void* user, int32_t level, const char* message)
{
    (void)user;
    static const char* names[] = { "debug", "info", "warn", "error" };
    if (level <= SG_LOG_DEBUG) return;
    fprintf(stderr, "[sgpu %s] %s\n", names[level > 3 ? 3 : level], message);
}

static void parse_args(options* o)
{
    NSArray<NSString*>* args = NSProcessInfo.processInfo.arguments;
    for (NSUInteger i = 1; i < args.count; i++) {
        const char* a = args[i].UTF8String;
        const char* v = i + 1 < args.count ? args[i + 1].UTF8String : NULL;
#define STR(name, field) if (!strcmp(a, name) && v) { snprintf(o->field, sizeof o->field, "%s", v); i++; continue; }
        STR("--scene", scene) STR("--screenshot", screenshot) STR("--tools", tools) STR("--orientation", orientation) STR("--dump-components", dump) STR("--tap", taps)
        STR("--join", join) STR("--name", name)
#undef STR
        if (!strcmp(a, "--render-scale") && v) { o->render_scale = atof(v); i++; }
        else if (!strcmp(a, "--fps") && v) { o->fps = atof(v); i++; }
        else if (!strcmp(a, "--frames") && v) { o->frames = atoll(v); i++; }
        else if (!strcmp(a, "--quit-after") && v) { o->quit_after = atoll(v); i++; }
        else if (!strcmp(a, "--rotate-at") && v) { o->rotate_at = atoll(v); i++; }
        else if (!strcmp(a, "--log-fps")) o->log_fps = true;
        else if (!strcmp(a, "--host")) { int num = v && v[0] >= '0' && v[0] <= '9'; o->host = 1 + (num ? atoi(v) : 0); if (num) i++; }
    }
}

static NSString* dir_of(NSSearchPathDirectory which)
{
    NSURL* url = [NSFileManager.defaultManager URLsForDirectory:which inDomains:NSUserDomainMask].firstObject;
    return url.path ?: NSTemporaryDirectory();
}

/* ------------------------------------------------------------------ keys: UIKeyboardHIDUsage -> JavaScript key code */

static uint32_t js_key(long hid)
{
    if (hid >= 0x04 && hid <= 0x1D) return 'A' + (uint32_t)(hid - 0x04);                /* a..z */
    if (hid >= 0x1E && hid <= 0x26) return '1' + (uint32_t)(hid - 0x1E);                /* 1..9 */
    if (hid >= 0x3A && hid <= 0x45) return 112 + (uint32_t)(hid - 0x3A);                /* F1..F12 */
    static const struct { long hid; uint32_t js; } map[] = {
        { 0x27, '0' }, { 0x28, 13 }, { 0x29, 27 }, { 0x2A, 8 }, { 0x2B, 9 }, { 0x2C, 32 }, { 0x2D, 189 }, { 0x2E, 187 },
        { 0x2F, 219 }, { 0x30, 221 }, { 0x31, 220 }, { 0x33, 186 }, { 0x34, 222 }, { 0x35, 192 }, { 0x36, 188 },
        { 0x37, 190 }, { 0x38, 191 }, { 0x39, 20 }, { 0x49, 45 }, { 0x4A, 36 }, { 0x4B, 33 }, { 0x4C, 46 }, { 0x4D, 35 },
        { 0x4E, 34 }, { 0x4F, 39 }, { 0x50, 37 }, { 0x51, 40 }, { 0x52, 38 }, { 0x58, 13 },
        { 0xE0, 17 }, { 0xE1, 16 }, { 0xE2, 18 }, { 0xE3, 91 }, { 0xE4, 17 }, { 0xE5, 16 }, { 0xE6, 18 }, { 0xE7, 91 },
    };
    for (size_t i = 0; i < sizeof map / sizeof *map; i++) if (map[i].hid == hid) return map[i].js;
    return 0;
}

/* ------------------------------------------------------------------ views */

@interface SgMetalView : UIView
@end
@implementation SgMetalView
+ (Class)layerClass { return [CAMetalLayer class]; }
@end

/* The soft keyboard: first responder only while the game asks for text */
@interface SgTextInput : UIView <UIKeyInput>
@end
@implementation SgTextInput
- (BOOL)canBecomeFirstResponder { return YES; }
- (BOOL)hasText { return YES; }
- (void)insertText:(NSString*)text
{
    if (!g_game) return;
    if ([text isEqualToString:@"\n"]) { sg_input_key(g_game, 13, 1); sg_input_key(g_game, 13, 0); return; }
    sg_input_text(g_game, text.UTF8String);
}
- (void)deleteBackward { if (g_game) { sg_input_key(g_game, 8, 1); sg_input_key(g_game, 8, 0); } }
- (UITextAutocorrectionType)autocorrectionType { return UITextAutocorrectionTypeNo; }
- (UITextAutocapitalizationType)autocapitalizationType { return UITextAutocapitalizationTypeNone; }
@end

@interface SgViewController : UIViewController
@property (nonatomic, strong) CADisplayLink* link;
@property (nonatomic, strong) SgTextInput* text;
@property (nonatomic, strong) CMMotionManager* motion;
@property (nonatomic, strong) UIActivityIndicatorView* loading;
- (void)setRunning:(BOOL)running;
@end

@implementation SgViewController {
    CAMetalLayer* _layer;
    uint32_t _w, _h;
    CGFloat _scale;
    CFTimeInterval _last, _fps_t0;
    long long _frames, _fps_frames;
    UIInterfaceOrientationMask _orientations;
}

- (void)loadView
{
    SgMetalView* v = [[SgMetalView alloc] initWithFrame:UIScreen.mainScreen.bounds];
    v.multipleTouchEnabled = YES;
    v.backgroundColor = UIColor.blackColor;
    self.view = v;
    _layer = (CAMetalLayer*)v.layer;
    _layer.opaque = YES;
    _layer.framebufferOnly = NO;   /* sg_view_screenshot reads the swapchain image */
    self.text = [[SgTextInput alloc] initWithFrame:CGRectZero];
    [v addSubview:self.text];
    self.loading = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleLarge];
    self.loading.color = UIColor.whiteColor;
    self.loading.autoresizingMask = UIViewAutoresizingFlexibleLeftMargin | UIViewAutoresizingFlexibleRightMargin |
                                    UIViewAutoresizingFlexibleTopMargin | UIViewAutoresizingFlexibleBottomMargin;
    self.loading.center = CGPointMake(CGRectGetMidX(v.bounds), CGRectGetMidY(v.bounds));
    [self.loading startAnimating];
    [v addSubview:self.loading];
    _orientations = UIInterfaceOrientationMaskAll;
}

- (BOOL)prefersStatusBarHidden { return YES; }
- (BOOL)prefersHomeIndicatorAutoHidden { return YES; }
- (UIRectEdge)preferredScreenEdgesDeferringSystemGestures { return UIRectEdgeAll; }   /* edge swipes reach the game first */
- (UIInterfaceOrientationMask)supportedInterfaceOrientations { return _orientations; }
- (BOOL)canBecomeFirstResponder { return YES; }

/* the game did not load: say why on the screen (and end a test run) */
- (void)showError:(NSString*)why
{
    [self.loading removeFromSuperview];
    self.loading = nil;
    UILabel* label = [[UILabel alloc] initWithFrame:CGRectInset(self.view.bounds, 24, 48)];
    label.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    label.numberOfLines = 0;
    label.textColor = UIColor.whiteColor;
    label.font = [UIFont monospacedSystemFontOfSize:13 weight:UIFontWeightRegular];
    label.text = [@"The game could not start.\n\n" stringByAppendingString:why.length ? why : @"(no reason given)"];
    [self.view addSubview:label];
    if (g_opt.quit_after) { printf("SGPU_RESULT {\"error\":true}\n"); fflush(stdout); exit(1); }
}

/* the game finished loading (on a background queue: a cold start compiles every Metal pipeline, which can take
   longer than iOS lets an app take to launch): its settings, then the engine's view at the next layout */
- (void)gameReady
{
    /* the orientations are the bundle's (Info.plist UISupportedInterfaceOrientations, from project.json "sgpu.orientation"
       at packaging): UIKit intersects them with this controller's (all) */
    char v[64];
    if (g_game && sg_game_project_value(g_game, "sgpu.motion", v, sizeof v) && !strcmp(v, "true")) [self startMotion];
    if (g_game && sg_game_project_value(g_game, "sgpu.mobile.renderScale", v, sizeof v) && atof(v) > 0) g_share = MAX(0.25, MIN(1.0, atof(v)));
    /* the spinner stays over the view while the scene's pipelines are still being made (sg_game_loading: tick) */
    [self setNeedsUpdateOfSupportedInterfaceOrientations];
    [self.view setNeedsLayout];
    [self.view layoutIfNeeded];
}

- (void)viewDidAppear:(BOOL)animated
{
    [super viewDidAppear:animated];
    [self becomeFirstResponder];
    if (!strcmp(g_opt.orientation, "landscape")) [self turnTo:UIInterfaceOrientationMaskLandscape];
    else if (!strcmp(g_opt.orientation, "portrait")) [self turnTo:UIInterfaceOrientationMaskPortrait];
}

/* turn the interface (tests: --orientation, --rotate-at): what a person turning the phone does */
- (void)turnTo:(UIInterfaceOrientationMask)mask
{
#if !TARGET_OS_MACCATALYST
    _orientations = mask;
    [self setNeedsUpdateOfSupportedInterfaceOrientations];
    UIWindowScene* scene = self.view.window.windowScene;
    UIWindowSceneGeometryPreferencesIOS* pref = [[UIWindowSceneGeometryPreferencesIOS alloc] initWithInterfaceOrientations:mask];
    [scene requestGeometryUpdateWithPreferences:pref errorHandler:^(NSError* e) { fprintf(stderr, "sgpu-player: rotation: %s\n", e.localizedDescription.UTF8String); }];
#else
    (void)mask;
#endif
}

- (uint32_t)orientation
{
    UIInterfaceOrientation o = self.view.window.windowScene.interfaceOrientation;
    switch (o) {
    case UIInterfaceOrientationPortrait: return SG_ORIENTATION_PORTRAIT;
    case UIInterfaceOrientationPortraitUpsideDown: return SG_ORIENTATION_PORTRAIT_UPSIDE_DOWN;
    case UIInterfaceOrientationLandscapeLeft: return SG_ORIENTATION_LANDSCAPE_RIGHT;   /* UIKit's left: the home side left */
    case UIInterfaceOrientationLandscapeRight: return SG_ORIENTATION_LANDSCAPE;       /* home indicator on the right */
    default: return SG_ORIENTATION_UNKNOWN;
    }
}

/* the size, scale and safe area of the view; creates the engine's view the first time */
- (void)viewDidLayoutSubviews
{
    [super viewDidLayoutSubviews];
    if (!g_ctx || !g_game) return;
    UIScreen* screen = self.view.window.screen ?: UIScreen.mainScreen;
    CGFloat share = g_share > 0 ? g_share : MIN(1.0, 2.0 / screen.nativeScale);
    CGFloat scale = g_opt.render_scale > 0 ? g_opt.render_scale : screen.nativeScale * share;
    CGSize pts = self.view.bounds.size;
    uint32_t w = (uint32_t)(pts.width * scale), h = (uint32_t)(pts.height * scale);
    if (!w || !h) return;
    _layer.contentsScale = scale;
    _layer.drawableSize = CGSizeMake(w, h);
    if (!g_view) {
        if (sg_view_create_hwnd(g_ctx, (__bridge void*)_layer, w, h, &g_view) != SG_OK) {
            fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
            return;
        }
        if (g_opt.fps > 0) sg_view_set_frame_rate(g_view, (float)g_opt.fps);
    } else if (w != _w || h != _h) {
        sg_view_resize(g_view, w, h);
    }
    _w = w; _h = h; _scale = scale;
    UIEdgeInsets s = self.view.safeAreaInsets;
    sg_display_desc d = { .size = sizeof d, .width = w, .height = h, .scale = (float)scale,
        .safe_left = (float)(s.left * scale), .safe_top = (float)(s.top * scale), .safe_right = (float)(s.right * scale),
        .safe_bottom = (float)(s.bottom * scale), .orientation = [self orientation], .refresh_hz = (float)screen.maximumFramesPerSecond };
    const char* ds = getenv("SGPU_DISPLAY_SCALE");   /* A/B tests */
    if (ds && atof(ds) > 0) d.scale = (float)atof(ds);
    const char* dr = getenv("SGPU_DISPLAY_HZ");
    if (dr && dr[0]) d.refresh_hz = (float)atof(dr);
    const char* sd = getenv("SGPU_SET_DISPLAY");   /* 0: the engine is not told the display (A/B tests) */
    if (!(sd && sd[0] == '0')) sg_view_set_display(g_view, &d);
}

- (void)setRunning:(BOOL)running
{
    if (running && !self.link) {
        self.link = [CADisplayLink displayLinkWithTarget:self selector:@selector(tick:)];
        float max = (float)UIScreen.mainScreen.maximumFramesPerSecond;
        float want = g_opt.fps > 0 ? (float)g_opt.fps : max;
        self.link.preferredFrameRateRange = CAFrameRateRangeMake(MIN(30, want), want, want);
        [self.link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
        _last = CACurrentMediaTime();
    } else if (!running && self.link) {
        [self.link invalidate];
        self.link = nil;
    }
}

- (void)tick:(CADisplayLink*)link
{
    (void)link;
    if (!g_game || !g_view || g_suspended) return;
    CFTimeInterval now = CACurrentMediaTime();
    double dt = now - _last;
    _last = now;
    if (dt > 0.25) dt = 0.25;   /* a stall is not game time */

    /* the soft keyboard follows the game's wish */
    BOOL want_text = sg_input_text_requested(g_game) != 0;
    if (want_text && !self.text.isFirstResponder) [self.text becomeFirstResponder];
    else if (!want_text && self.text.isFirstResponder) [self becomeFirstResponder];

    /* what the game asks of its host */
    sg_event evs[64];
    uint32_t n = 0;
    while (sg_game_poll_events(g_game, evs, 64, &n) == SG_OK && n) {
        for (uint32_t i = 0; i < n; i++) {
            if (evs[i].type == 1110u) sg_game_set_time_scale(g_game, evs[i].x);   /* the game holds its own clock */
            else if (evs[i].type == 1112u && evs[i].x > 0) {                       /* its render scale setting */
                g_share = MAX(0.25, MIN(1.0, (double)evs[i].x));
                g_opt.render_scale = 0;
                [self.view setNeedsLayout];
                fprintf(stderr, "[sgpu info] render scale %.2f\n", g_share);
            }
            /* 1111 (quit): an iOS app does not end itself; the person leaves it with the home gesture */
        }
        if (n < 64) break;
    }
    /* the loading spinner, while pipelines are still being made */
    uint32_t done = 0, total = 0;
    bool loading = sg_game_loading(g_game, &done, &total) != 0;
    if (!loading && self.loading) { [self.loading removeFromSuperview]; self.loading = nil; }

    sg_game_update(g_game, dt);
    if (sg_game_render(g_game, g_view) != SG_OK) fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
    _frames++;
    if (g_opt.taps[0]) {   /* --tap: scripted fingers */
        for (const char* t = g_opt.taps; t && *t;) {
            long long f = 0; float fx = 0, fy = 0;
            if (sscanf(t, "%lld:%f:%f", &f, &fx, &fy) == 3 && (_frames == f || _frames == f + 4)) {
                float x = fx * (float)_w, y = (1.0f - fy) * (float)_h;
                sg_input_touch(g_game, 0x7a9ull + (uint64_t)f, _frames == f ? SG_TOUCH_BEGAN : SG_TOUCH_ENDED, x, y, 0, 0);
            }
            t = strchr(t, ';');
            if (t) t++;
        }
    }
    if (g_opt.rotate_at && _frames == g_opt.rotate_at) {
        uint32_t o = [self orientation];
        bool land = o == SG_ORIENTATION_LANDSCAPE || o == SG_ORIENTATION_LANDSCAPE_RIGHT;
        [self turnTo:land ? UIInterfaceOrientationMaskPortrait : UIInterfaceOrientationMaskLandscapeRight];
    }
    if (g_opt.screenshot[0] && _frames == g_opt.frames) {
        NSString* p = [NSString stringWithUTF8String:g_opt.screenshot];
        if (!p.isAbsolutePath) p = [dir_of(NSDocumentDirectory) stringByAppendingPathComponent:p];
        if (sg_view_screenshot(g_view, p.UTF8String) == SG_OK) printf("SGPU_IOS {\"screenshot\":\"%s\"}\n", p.UTF8String);
        else fprintf(stderr, "sgpu-player: screenshot: %s\n", sg_last_error());
    }
    if (g_opt.log_fps) {
        if (!_fps_t0) _fps_t0 = now;
        _fps_frames++;
        if (now - _fps_t0 >= 1.0) {
            sg_game_stats st = { .size = sizeof st };
            sg_game_get_stats(g_game, &st);
            printf("SGPU_IOS {\"fps\":%.1f,\"gpu_ms\":%.3f,\"width\":%u,\"height\":%u,\"orientation\":%u}\n",
                   _fps_frames / (now - _fps_t0), st.gpu_ms, _w, _h, [self orientation]);
            _fps_t0 = now; _fps_frames = 0;
        }
    }
    if (g_opt.quit_after && _frames >= g_opt.quit_after) {
        if (g_opt.dump[0]) {
            NSString* p = [NSString stringWithUTF8String:g_opt.dump];
            if (!p.isAbsolutePath) p = [dir_of(NSDocumentDirectory) stringByAppendingPathComponent:p];
            if (sg_game_dump_components(g_game, p.UTF8String) == SG_OK) printf("SGPU_IOS {\"dump\":\"%s\"}\n", p.UTF8String);
            else fprintf(stderr, "sgpu-player: --dump-components: %s\n", sg_last_error());
        }
        sg_game_stats st = { .size = sizeof st };
        sg_game_get_stats(g_game, &st);
        printf("SGPU_RESULT {\"device\":\"%s\",\"frames\":%llu,\"ticks\":%llu,\"time\":%.4f,\"gpu_ms\":%.3f}\n",
               sg_context_device_name(g_ctx), (unsigned long long)st.frame, (unsigned long long)st.tick, st.time, st.gpu_ms);
        fflush(stdout);
        exit(0);
    }
}

/* ---- fingers */

- (void)touches:(NSSet<UITouch*>*)touches phase:(int32_t)phase
{
    if (!g_game) return;
    CGFloat h = self.view.bounds.size.height;
    for (UITouch* t in touches) {
        CGPoint p = [t locationInView:self.view];
        float pressure = t.maximumPossibleForce > 0 ? (float)(t.force / t.maximumPossibleForce) : 0;
        sg_input_touch(g_game, (uint64_t)(uintptr_t)(__bridge void*)t, phase, (float)(p.x * _scale), (float)((h - p.y) * _scale),
                       pressure, (float)(t.majorRadius * _scale));
    }
}
- (void)touchesBegan:(NSSet<UITouch*>*)t withEvent:(UIEvent*)e { (void)e; [self touches:t phase:SG_TOUCH_BEGAN]; }
- (void)touchesMoved:(NSSet<UITouch*>*)t withEvent:(UIEvent*)e { (void)e; [self touches:t phase:SG_TOUCH_MOVED]; }
- (void)touchesEnded:(NSSet<UITouch*>*)t withEvent:(UIEvent*)e { (void)e; [self touches:t phase:SG_TOUCH_ENDED]; }
- (void)touchesCancelled:(NSSet<UITouch*>*)t withEvent:(UIEvent*)e { (void)e; [self touches:t phase:SG_TOUCH_CANCELLED]; }

/* ---- a hardware keyboard */

- (BOOL)presses:(NSSet<UIPress*>*)presses down:(int32_t)down
{
    BOOL used = NO;
    if (!g_game || self.text.isFirstResponder) return NO;   /* while typing, text goes through UIKeyInput */
    for (UIPress* p in presses) {
        if (!p.key) continue;
        uint32_t k = js_key((long)p.key.keyCode);
        if (!k) continue;
        sg_input_key(g_game, k, down);
        used = YES;
    }
    return used;
}
- (void)pressesBegan:(NSSet<UIPress*>*)p withEvent:(UIPressesEvent*)e { if (![self presses:p down:1]) [super pressesBegan:p withEvent:e]; }
- (void)pressesEnded:(NSSet<UIPress*>*)p withEvent:(UIPressesEvent*)e { if (![self presses:p down:0]) [super pressesEnded:p withEvent:e]; }
- (void)pressesCancelled:(NSSet<UIPress*>*)p withEvent:(UIPressesEvent*)e { if (![self presses:p down:0]) [super pressesCancelled:p withEvent:e]; }

/* ---- motion, turned from the device's axes (portrait) to the screen's */

- (void)startMotion
{
    self.motion = [CMMotionManager new];
    if (!self.motion.deviceMotionAvailable) return;
    self.motion.deviceMotionUpdateInterval = 1.0 / 60.0;
    __weak SgViewController* weak = self;
    [self.motion startDeviceMotionUpdatesToQueue:NSOperationQueue.mainQueue withHandler:^(CMDeviceMotion* m, NSError* err) {
        (void)err;
        SgViewController* me = weak;
        if (!m || !g_game || !me) return;
        uint32_t o = [me orientation];
        /* device axes: x right, y up (portrait), z out of the screen */
        void (^turn)(double, double, double, float*) = ^(double x, double y, double z, float* out) {
            switch (o) {
            case SG_ORIENTATION_LANDSCAPE: out[0] = (float)-y; out[1] = (float)x; break;        /* home on the right */
            case SG_ORIENTATION_LANDSCAPE_RIGHT: out[0] = (float)y; out[1] = (float)-x; break;
            case SG_ORIENTATION_PORTRAIT_UPSIDE_DOWN: out[0] = (float)-x; out[1] = (float)-y; break;
            default: out[0] = (float)x; out[1] = (float)y; break;
            }
            out[2] = (float)z;
        };
        const double g = 9.80665;
        sg_motion mo = { .size = sizeof mo, .flags = SG_MOTION_GRAVITY | SG_MOTION_ACCELERATION | SG_MOTION_ROTATION };
        turn(m.gravity.x * g, m.gravity.y * g, m.gravity.z * g, mo.gravity);
        turn(m.userAcceleration.x * g, m.userAcceleration.y * g, m.userAcceleration.z * g, mo.acceleration);
        turn(m.rotationRate.x, m.rotationRate.y, m.rotationRate.z, mo.rotation_rate);
        sg_input_motion(g_game, &mo);
    }];
}

@end

/* ------------------------------------------------------------------ the application */

@interface SgAppDelegate : UIResponder <UIApplicationDelegate>
@property (nonatomic, strong) UIWindow* window;
@property (nonatomic, strong) SgViewController* controller;
@end

@implementation SgAppDelegate

- (BOOL)application:(UIApplication*)app didFinishLaunchingWithOptions:(NSDictionary*)launch
{
    (void)app; (void)launch;
    setvbuf(stdout, NULL, _IOLBF, 0);
    parse_args(&g_opt);
    NSString* res = NSBundle.mainBundle.resourcePath;
    NSString* game = [res stringByAppendingPathComponent:@"game"];
    NSString* kernels = [res stringByAppendingPathComponent:@"sgpu-shaders/physics"];
    NSString* data = [dir_of(NSApplicationSupportDirectory) stringByAppendingPathComponent:NSBundle.mainBundle.bundleIdentifier ?: @"sgpu"];
    NSString* cache = [dir_of(NSCachesDirectory) stringByAppendingPathComponent:@"sgpu"];
    [NSFileManager.defaultManager createDirectoryAtPath:data withIntermediateDirectories:YES attributes:nil error:nil];
    [NSFileManager.defaultManager createDirectoryAtPath:cache withIntermediateDirectories:YES attributes:nil error:nil];

    /* reads come from the bundle, writes go to the caches: the signed bundle stays as it was signed */
    sg_file_system_desc fs = { .size = sizeof fs, .game_root = game.UTF8String, .data_dir = data.UTF8String,
                               .cache_dir = cache.UTF8String, .kernel_dir = kernels.UTF8String };
    if (sg_set_file_system(&fs) != SG_OK) fprintf(stderr, "sgpu-player: sg_set_file_system: %s\n", sg_last_error());
    setenv("SGPU_PHYSICS_SHADER_DIR", kernels.UTF8String, 0);

    /* the window comes with the scene (SgSceneDelegate: the UIScene life cycle, which iOS 27 requires) */
    self.controller = [SgViewController new];

    /* the load runs off the main thread: launching must return quickly (the launch watchdog), and the spinner turns */
    char* game_path = strdup(game.UTF8String);
    SgViewController* controller = self.controller;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        CFTimeInterval t0 = CACurrentMediaTime();
        sg_context* ctx = NULL;
        sg_game* loaded = NULL;   /* the globals are set on the main thread once the load is done */
        NSMutableString* why = [NSMutableString new];
        /* baked only (a phone has no compilers), unless --tools names a toolchain (a Catalyst development build) */
        sg_context_desc cd = { .size = sizeof cd, .flags = g_opt.tools[0] ? 0 : SG_CONTEXT_BAKED_ONLY, .log = log_cb,
            .tool_dir = g_opt.tools[0] ? g_opt.tools : NULL };
        char project_cache[1200];
        snprintf(project_cache, sizeof project_cache, "%s/.sgpu/cache", game_path);
        cd.cache_dir = project_cache;   /* the baked SPIR-V; sg_set_file_system sends writes under it to the caches folder */
        if (sg_context_create(&cd, &ctx) != SG_OK) {
            fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
            [why appendFormat:@"%s", sg_last_error()];
        } else {
            sg_game_desc gd = { .size = sizeof gd };
            if (sg_game_load_ex(ctx, game_path, &gd, NULL, &loaded) != SG_OK) {
                fprintf(stderr, "sgpu-player: %s\n", sg_last_error());
                [why appendFormat:@"%s", sg_last_error()];
                const char* d = loaded ? sg_game_diagnostics(loaded) : NULL;
                if (d && d[0]) { fprintf(stderr, "%s\n", d); [why appendFormat:@"\n%s", d]; }
                if (loaded) { sg_game_destroy(loaded); loaded = NULL; }
            } else {
                if (g_opt.scene[0] && sg_game_load_scene(loaded, g_opt.scene) != SG_OK) fprintf(stderr, "sgpu-player: --scene: %s\n", sg_last_error());
                if (g_opt.name[0]) sg_net_set_name(loaded, g_opt.name);
                if (g_opt.host) {
                    sg_net_room_desc rd = { .size = sizeof rd, .port = (uint16_t)(g_opt.host - 1) };
                    if (sg_net_host_room(loaded, &rd) != SG_OK) fprintf(stderr, "sgpu-player: --host: %s\n", sg_last_error());
                }
                if (g_opt.join[0] && sg_net_join(loaded, g_opt.join, 0) != SG_OK) fprintf(stderr, "sgpu-player: --join: %s\n", sg_last_error());
                const char* ts = getenv("SGPU_TOUCH_SCREEN");   /* 0: no on-screen controls (A/B tests) */
            sg_input_set_touch_screen(loaded, !(ts && ts[0] == '0'));
                char v[32];
                if (g_opt.fps <= 0 && sg_game_project_value(loaded, "sgpu.ios.fps", v, sizeof v)) g_opt.fps = atof(v);
                fprintf(stderr, "[sgpu info] %s on %s\n", sg_game_name(loaded), sg_context_device_name(ctx));
            }
        }

        free(game_path);
        fprintf(stderr, "[sgpu info] loaded in %.0f ms\n", (CACurrentMediaTime() - t0) * 1000.0);
        dispatch_async(dispatch_get_main_queue(), ^{
            g_ctx = ctx;
            g_game = loaded;
            if (!loaded) { [controller showError:why]; return; }
            [controller gameReady];
            if (!g_suspended) [controller setRunning:YES];
        });
    });
    return YES;
}

- (UISceneConfiguration*)application:(UIApplication*)app configurationForConnectingSceneSession:(UISceneSession*)session options:(UISceneConnectionOptions*)options
{
    (void)app; (void)options;
    UISceneConfiguration* c = [UISceneConfiguration configurationWithName:@"Default" sessionRole:session.role];
    c.delegateClass = NSClassFromString(@"SgSceneDelegate");
    return c;
}

/* the app leaves the screen (home, app switcher, a call): no frames, no sound, the clock holds */
- (void)applicationWillResignActive:(UIApplication*)app
{
    (void)app;
    [self.controller setRunning:NO];
    if (g_game) { sg_input_focus_lost(g_game); sg_game_set_suspended(g_game, 1); }
    g_suspended = true;
    fprintf(stderr, "[sgpu info] suspended\n");
}

- (void)applicationDidBecomeActive:(UIApplication*)app
{
    (void)app;
    if (!g_suspended) return;
    if (g_game) sg_game_set_suspended(g_game, 0);
    g_suspended = false;
    [self.controller setRunning:YES];
    fprintf(stderr, "[sgpu info] resumed\n");
}

- (void)applicationDidReceiveMemoryWarning:(UIApplication*)app
{
    (void)app;
    if (g_ctx) sg_context_trim_memory(g_ctx, 0);
    fprintf(stderr, "[sgpu info] memory warning\n");
}

- (void)applicationWillTerminate:(UIApplication*)app
{
    (void)app;
    [self.controller setRunning:NO];
    if (g_view) sg_view_destroy(g_view);
    if (g_game) sg_game_destroy(g_game);
    if (g_ctx) sg_context_destroy(g_ctx);
    g_view = NULL; g_game = NULL; g_ctx = NULL;
}

@end

/* The scene: the window on the screen, and the lifecycle (under the scene life cycle UIKit reports activity here) */
@interface SgSceneDelegate : UIResponder <UIWindowSceneDelegate>
@property (nonatomic, strong) UIWindow* window;
@end

@implementation SgSceneDelegate
- (SgAppDelegate*)app { return (SgAppDelegate*)UIApplication.sharedApplication.delegate; }
- (void)scene:(UIScene*)scene willConnectToSession:(UISceneSession*)session options:(UISceneConnectionOptions*)options
{
    (void)session; (void)options;
    if (![scene isKindOfClass:[UIWindowScene class]]) return;
    self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene*)scene];
    self.window.rootViewController = self.app.controller;
    [self.window makeKeyAndVisible];
}
- (void)sceneWillResignActive:(UIScene*)scene { (void)scene; [self.app applicationWillResignActive:UIApplication.sharedApplication]; }
- (void)sceneDidBecomeActive:(UIScene*)scene { (void)scene; [self.app applicationDidBecomeActive:UIApplication.sharedApplication]; }
@end

int main(int argc, char** argv)
{
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, NSStringFromClass([SgAppDelegate class]));
    }
}
