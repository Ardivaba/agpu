/* soundroom.m — see soundroom.h */
#import "soundroom.h"
#import <QuartzCore/QuartzCore.h>
#import <WebKit/WebKit.h>

static NSWindow* g_window;
static NSView* g_view;
static WKWebView* g_page;
static NSTask* g_server;
static NSString *g_project, *g_script;
static sg_game* g_game;
static bool g_open, g_live, g_ready;
static CFTimeInterval g_told;

static void to_page(NSString* script) { [g_page evaluateJavaScript:script completionHandler:nil]; }

static void tell_heard(void)
{
    static sg_heard heard[1024];
    double now = 0;
    uint32_t n = sg_game_sounds_heard(g_game, 30.0, heard, 1024, &now);
    NSMutableString* s = [NSMutableString stringWithFormat:@"soundroom.heard({now:%.3f,list:[", now];
    for (uint32_t i = 0; i < n; i++)
        [s appendFormat:@"{sound:%u,flags:%u,from:%.3f,to:%.3f,volume:%.3f,pitch:%.3f},", heard[i].sound, heard[i].flags, heard[i].from, heard[i].to, heard[i].volume, heard[i].pitch];
    [s appendFormat:@"]},%s)", g_live ? "true" : "false"];
    to_page(s);
    g_told = CACurrentMediaTime();
}

static void set_live(bool live)
{
    g_live = live;
    sg_game_set_suspended(g_game, g_open && !live);
}

@interface SgRoom : NSObject <WKScriptMessageHandler, WKNavigationDelegate>
@end
@implementation SgRoom
- (void)userContentController:(WKUserContentController*)c didReceiveScriptMessage:(WKScriptMessage*)message
{
    (void)c;
    NSDictionary* m = [message.body isKindOfClass:[NSDictionary class]] ? message.body : nil;
    if (m[@"ready"]) { g_ready = true; tell_heard(); }
    else if (m[@"close"] && g_open) soundroom_toggle();
    else if (m[@"live"]) { set_live([m[@"live"] boolValue]); tell_heard(); }
    else if (m[@"swap"] && [m[@"path"] isKindOfClass:[NSString class]]) {
        if (sg_game_sound_replace(g_game, [m[@"swap"] unsignedIntValue], [m[@"path"] fileSystemRepresentation]) != SG_OK) fprintf(stderr, "[warn] sound room: %s\n", sg_last_error());
    }
}
/* only its own page */
- (void)webView:(WKWebView*)w decidePolicyForNavigationAction:(WKNavigationAction*)a decisionHandler:(void (^)(WKNavigationActionPolicy))decide
{
    (void)w;
    decide([a.request.URL.host isEqualToString:@"127.0.0.1"] || [a.request.URL.scheme isEqualToString:@"about"] ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView*)w didFailProvisionalNavigation:(WKNavigation*)n withError:(NSError*)e { (void)w; (void)n; fprintf(stderr, "[warn] sound room: %s\n", e.localizedDescription.UTF8String); }
@end
static SgRoom* g_room;

static void show_text(NSString* text)
{
    [g_page loadHTMLString:[NSString stringWithFormat:@"<body style='background:rgba(9,14,20,.93);color:#e6e2d6;font:15px -apple-system;padding:40px;white-space:pre-wrap'>%@", text] baseURL:nil];
}

static void start_server(void)
{
    g_ready = false;
    show_text(@"The sound room opens…");
    g_server = [NSTask new];
    g_server.executableURL = [NSURL fileURLWithPath:@"/usr/bin/env"];
    g_server.arguments = @[ @"node", g_script, g_project ];
    NSMutableDictionary* env = [NSProcessInfo.processInfo.environment mutableCopy];
    env[@"SOUNDROOM_CHILD"] = @"1";
    env[@"PATH"] = [NSString stringWithFormat:@"%@:/opt/homebrew/bin:/usr/local/bin:%@/.local/bin", env[@"PATH"] ?: @"/usr/bin:/bin", NSHomeDirectory()];
    g_server.environment = env;
    g_server.standardInput = [NSPipe pipe];      /* closed when the player is gone: then the server ends */
    NSPipe* out = [NSPipe pipe];
    g_server.standardOutput = out;
    __block NSMutableString* said = [NSMutableString string];
    out.fileHandleForReading.readabilityHandler = ^(NSFileHandle* h) {
        NSData* d = h.availableData;
        if (!d.length) { h.readabilityHandler = nil; return; }
        NSString* t = [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding];
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!said) return;
            [said appendString:t ?: @""];
            NSRange at = [said rangeOfString:@"SOUNDROOM http"], end = [said rangeOfString:@"\n"];
            if (at.location == NSNotFound || end.location == NSNotFound || end.location < at.location) return;
            NSUInteger from = at.location + 10;
            [g_page loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:[said substringWithRange:NSMakeRange(from, end.location - from)]]]];
            said = nil;
        });
    };
    g_server.terminationHandler = ^(NSTask* t) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (t != g_server) return;
            g_server = nil;
            g_ready = false;
            show_text(@"The sound room's helper ended. Close this with F10 and open it again.\n\nIt needs Node (the command \"node\"); what went wrong stands in the game's log.");
        });
    };
    NSError* error = nil;
    if (![g_server launchAndReturnError:&error]) { g_server = nil; show_text(error.localizedDescription); }
}

void soundroom_create(NSWindow* window, NSView* game_view, const char* project_dir, sg_game* game)
{
    g_window = window;
    g_view = game_view;
    g_game = game;
    g_project = [[NSURL fileURLWithPath:[NSString stringWithUTF8String:project_dir]] path];
    NSString* beside = [[NSProcessInfo.processInfo.arguments[0] stringByResolvingSymlinksInPath] stringByDeletingLastPathComponent];
    if (NSBundle.mainBundle.executablePath) beside = [[NSBundle.mainBundle.executablePath stringByResolvingSymlinksInPath] stringByDeletingLastPathComponent];
    g_script = [[beside stringByDeletingLastPathComponent] stringByAppendingPathComponent:@"tools/soundroom/server.mjs"];
    char first[16];
    if (![NSFileManager.defaultManager fileExistsAtPath:g_script] || !sg_game_project_value(game, "sgpu.events.sounds.0", first, sizeof first)) g_script = nil;
}

bool soundroom_here(void) { return g_script != nil; }
bool soundroom_is_open(void) { return g_open; }
bool soundroom_pauses(void) { return g_open && !g_live; }

void soundroom_toggle(void)
{
    if (!g_script) return;
    if (!g_page) {
        WKWebViewConfiguration* c = [WKWebViewConfiguration new];
        c.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
        g_room = [SgRoom new];
        [c.userContentController addScriptMessageHandler:g_room name:@"soundroom"];
        g_page = [[WKWebView alloc] initWithFrame:g_view.superview.bounds configuration:c];
        g_page.navigationDelegate = g_room;
        g_page.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        g_page.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
        [g_page setValue:@NO forKey:@"drawsBackground"];      /* the game shows through a little */
        g_page.hidden = YES;
        [g_view.superview addSubview:g_page positioned:NSWindowAbove relativeTo:nil];
    }
    g_open = !g_open;
    g_page.hidden = !g_open;
    if (g_open) {
        g_page.frame = g_view.superview.bounds;
        sg_input_focus_lost(g_game);
        /* with others in the game it can't stand still for one: it goes on, and the list with it */
        sg_net_info net = { .size = sizeof net };
        set_live(sg_net_get_info(g_game, &net) == SG_OK && net.role && net.player_count > 1);
        if (!g_server) start_server(); else if (g_ready) tell_heard();
        [g_window makeFirstResponder:g_page];
    } else {
        if (g_ready) to_page(@"soundroom.hidden()");
        set_live(false);
        [g_window makeFirstResponder:g_view];
    }
    [g_window invalidateCursorRectsForView:g_view];
}

void soundroom_frame(void)
{
    if (g_open && g_live && g_ready && CACurrentMediaTime() - g_told > 0.25) tell_heard();
    /* tests: SGPU_SOUNDROOM_SHOT=file.png, a picture of the page four seconds after it was filled and the script in SGPU_SOUNDROOM_DO was run in it */
    static CFTimeInterval at;
    const char* shot = getenv("SGPU_SOUNDROOM_SHOT");
    if (!shot || !g_ready || at < 0) return;
    if (!at) { at = CACurrentMediaTime(); if (getenv("SGPU_SOUNDROOM_DO")) to_page([NSString stringWithUTF8String:getenv("SGPU_SOUNDROOM_DO")]); }
    if (CACurrentMediaTime() - at < 4) return;
    at = -1;
    NSString* file = [NSString stringWithUTF8String:shot];
    [g_page takeSnapshotWithConfiguration:nil completionHandler:^(NSImage* image, NSError* e) {
        if (!image) { fprintf(stderr, "[warn] sound room: %s\n", e.localizedDescription.UTF8String); return; }
        NSBitmapImageRep* rep = [NSBitmapImageRep imageRepWithData:image.TIFFRepresentation];
        [[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:file atomically:YES];
    }];
}

void soundroom_end(void)
{
    NSTask* t = g_server;
    g_server = nil;
    [t terminate];
}
