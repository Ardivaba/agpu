/*
 * editor.m — the player's in-game code editor. See editor.h.
 *
 * The editor is real AppKit text views over the game view (so typing, selection, undo, copy and paste are the
 * system's), on the left two thirds of the window: the component's source, and beside it what the engine makes of it,
 * read from the project's caches: the GLSL gsc generated from a GPU# class (.sgpu/cache/gsharp/<hash>/<Type>.glsl),
 * or, for a CPU component, the C++ compiled into the project's library (.sgpu/cache/cpu/<hash>/game.cpp).
 *
 * AppKit views are not in the frames the engine renders, so a recording would not have them. A picture of the panel
 * is therefore taken a few times a second and handed to the view (sg_view_set_overlay), which copies it into every
 * frame under the real views: the screen shows the sharp ones, the video shows the picture.
 *
 * Saving writes the file; the components module sees the change within half a second and hot-reloads it, keeping
 * state. Its messages (reloaded, compile errors at file:line) are shown under the code.
 */
#import "editor.h"

#include <stdio.h>
#include <string.h>
#include <sys/stat.h>

static NSWindow*      g_window;
static NSView*        g_game_view;
static NSView*        g_panel;
static NSPopUpButton* g_files;
static NSTextField*   g_status;
static NSTextField*   g_out_title;
static NSTextView*    g_src;
static NSTextView*    g_out;
static NSTextView*    g_log;
static NSString*      g_project;
static NSString*      g_code_dir;
static NSString*      g_file;                 /* absolute path of the file being edited */
static NSMutableDictionary<NSString*, NSString*>* g_unsaved;   /* edits of files that are not the shown one */
static NSMutableArray<NSString*>* g_log_lines;
static NSObject*      g_log_lock;
static bool           g_open, g_dirty, g_log_changed, g_overlay_set, g_loading;
static NSString*      g_out_key = @"";
static NSString*      g_saved_text = @"";     /* the shown file as it is on disk */
static CFTimeInterval g_last_shot, g_last_poll, g_last_frame;
/* sliding in and out: 0 = away past the left edge, 1 = in place; g_open is where it is going */
static double         g_slide;
static const double   SLIDE_SECONDS = 0.32;
static uint8_t*       g_shot;                 /* the last picture of the panel, and its size in frame pixels */
static NSInteger      g_shot_w, g_shot_h;
static id             g_delegate;

static const CGFloat BAR_H = 30, LOG_H = 74, PANEL_PART = 0.62, SRC_PART = 0.56;

static NSColor* rgb(int hex) { return [NSColor colorWithSRGBRed:((hex >> 16) & 255) / 255.0 green:((hex >> 8) & 255) / 255.0 blue:(hex & 255) / 255.0 alpha:1]; }
static NSFont* code_font(void) { return [NSFont monospacedSystemFontOfSize:12 weight:NSFontWeightRegular]; }

/* ------------------------------------------------------------------ colours */

static void paint(NSTextStorage* ts, NSString* pattern, NSColor* colour, NSRegularExpressionOptions opts, bool bold)
{
    NSRegularExpression* re = [NSRegularExpression regularExpressionWithPattern:pattern options:opts error:nil];
    NSString* s = ts.string;
    [re enumerateMatchesInString:s options:0 range:NSMakeRange(0, s.length) usingBlock:^(NSTextCheckingResult* m, NSMatchingFlags f, BOOL* stop) {
        (void)f; (void)stop;
        [ts addAttribute:NSForegroundColorAttributeName value:colour range:m.range];
        if (bold) [ts addAttribute:NSFontAttributeName value:[NSFont monospacedSystemFontOfSize:12 weight:NSFontWeightBold] range:m.range];
    }];
}

/* C#, GLSL and C++ are close enough for one set of rules */
static void highlight(NSTextView* tv)
{
    NSTextStorage* ts = tv.textStorage;
    NSRange all = NSMakeRange(0, ts.length);
    [ts beginEditing];
    /* tabs four characters wide, as the sources are written */
    NSMutableParagraphStyle* para = [NSMutableParagraphStyle new];
    para.tabStops = @[];
    para.defaultTabInterval = 4 * [@" " sizeWithAttributes:@{ NSFontAttributeName: code_font() }].width;
    [ts setAttributes:@{ NSFontAttributeName: code_font(), NSForegroundColorAttributeName: rgb(0xD4D4D4), NSParagraphStyleAttributeName: para } range:all];
    paint(ts, @"\\b(public|private|protected|sealed|static|override|virtual|abstract|class|struct|enum|namespace|using|new|return|if|else|for|foreach|while|do|"
              @"switch|case|break|continue|default|const|in|out|inout|ref|var|true|false|null|this|base|extern|inline|typedef|define|undef|ifdef|ifndef|endif|"
              @"include|line|thread_local|get|set)\\b", rgb(0x569CD6), 0, false);
    paint(ts, @"\\b(void|bool|int|uint|float|double|string|char|vec2|vec3|vec4|ivec2|ivec3|ivec4|uvec2|uvec3|uvec4|mat3|mat4|sampler2D|Vector2|Vector3|"
              @"Vector4|Rotation|Angles|Color|Transform|GameObject|Rigidbody|Texture|MathF|Time|Input|Camera|Scene|Sound|Physics|unsigned|uint32_t|"
              @"sg_bool32|SgCpuFrame)\\b", rgb(0x4EC9B0), 0, false);
    paint(ts, @"\\b\\d[\\w.]*\\b", rgb(0xB5CEA8), 0, false);
    paint(ts, @"\\[(Property|State|Local|Title|Category|Icon|Range|Message|Rpc|Draw|Kernel|Buffer|Shared|Owner|Predicted|Order|Size|Description|Glsl)[^\\]\\n]*\\]",
          rgb(0xDCDCAA), 0, false);
    paint(ts, @"^[ \\t]*#[^\\n]*", rgb(0xC586C0), NSRegularExpressionAnchorsMatchLines, false);
    paint(ts, @"\\b(GpuComponent|CpuComponent|MixedComponent)\\b", rgb(0xFFB454), 0, true);
    paint(ts, @"\"(\\\\.|[^\"\\\\\\n])*\"", rgb(0xCE9178), 0, false);
    paint(ts, @"//[^\\n]*", rgb(0x6A9955), 0, false);
    paint(ts, @"/\\*.*?\\*/", rgb(0x6A9955), NSRegularExpressionDotMatchesLineSeparators, false);
    paint(ts, @"^// =+ [^\\n]*", rgb(0xFFB454), NSRegularExpressionAnchorsMatchLines, true);   /* the one word this editor is here to change */   /* the two sides of a mixed component, over the comment colour */
    [ts endEditing];
}

/* ------------------------------------------------------------------ what the engine made of the file */

static NSString* newest_subdir(NSString* dir, NSString* must_have)
{
    NSFileManager* fm = [NSFileManager defaultManager];
    NSString* best = nil;
    NSDate* best_date = nil;
    for (NSString* name in [fm contentsOfDirectoryAtPath:dir error:nil]) {
        NSString* sub = [dir stringByAppendingPathComponent:name];
        NSString* probe = [sub stringByAppendingPathComponent:must_have];
        NSDate* d = [fm attributesOfItemAtPath:probe error:nil][NSFileModificationDate];
        if (d && (!best_date || [d compare:best_date] == NSOrderedDescending)) { best = sub; best_date = d; }
    }
    return best;
}

/* For reading: without the markers that are only for the compiler (#line, //@item, the guards that keep gameplay
   code out of draw programs), and, for a mixed component, with one side's code only: side 1 keeps what is under
   #ifdef SGPU_CPU and drops what is under #ifndef SGPU_CPU, side 2 the other way round, side 0 keeps everything. */
static NSString* tidy_side(NSString* code, int side)
{
    NSMutableArray* keep = [NSMutableArray array];
    NSMutableArray<NSNumber*>* stack = [NSMutableArray array];   /* per open #if: 1 = shown, 0 = hidden, 2 = a directive that stays */
    bool blank = false;
    for (NSString* line in [code componentsSeparatedByString:@"\n"]) {
        NSString* t = [line stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
        bool hidden = false;
        for (NSNumber* n in stack) if (n.intValue == 0) hidden = true;
        if ([t hasPrefix:@"#if"]) {
            bool cpu_if = [t isEqualToString:@"#ifdef SGPU_CPU"], gpu_if = [t isEqualToString:@"#ifndef SGPU_CPU"];
            bool compute = [t hasPrefix:@"#ifdef SGPU_COMPUTE"] || [t hasPrefix:@"#if defined(SGPU_COMPUTE)"];
            if (cpu_if || gpu_if) { [stack addObject:@(side == 0 || (cpu_if ? side == 1 : side == 2) ? 1 : 0)]; continue; }
            if (compute) { [stack addObject:@1]; continue; }
            [stack addObject:@2];
        } else if ([t hasPrefix:@"#endif"]) {
            int top = stack.count ? stack.lastObject.intValue : 2;
            if (stack.count) [stack removeLastObject];
            if (top != 2) continue;
        }
        if (hidden) continue;
        if ([t hasPrefix:@"#line"] || [t hasPrefix:@"//@item"] || [t hasPrefix:@"#undef"] || [t hasPrefix:@"#include \"sgpu_gsharp"]) continue;
        if (!t.length) { if (blank) continue; blank = true; } else blank = false;
        [keep addObject:line];
    }
    return [keep componentsJoinedByString:@"\n"];
}
static NSString* tidy(NSString* code) { return tidy_side(code, 0); }

/* a type's part of the CPU library's source */
static NSString* cpp_part(NSString* cpp, NSString* type)
{
    NSString* open = [NSString stringWithFormat:@"namespace sgc_%@ {", type];
    NSRange a = cpp ? [cpp rangeOfString:open] : NSMakeRange(NSNotFound, 0);
    if (a.location == NSNotFound) return nil;
    NSRange rest = NSMakeRange(a.location, cpp.length - a.location);
    NSRange b = [cpp rangeOfString:@"\n// ----------------------------------------------------------------" options:0 range:rest];
    return [cpp substringWithRange:NSMakeRange(a.location, (b.location == NSNotFound ? cpp.length : b.location) - a.location)];
}

static NSArray<NSString*>* types_of(NSString* path, NSString* text)
{
    if ([path.pathExtension isEqualToString:@"glsl"]) return @[ path.lastPathComponent.stringByDeletingPathExtension ];
    NSMutableArray* out = [NSMutableArray array];
    NSRegularExpression* re = [NSRegularExpression regularExpressionWithPattern:@"\\bclass\\s+(\\w+)\\s*:" options:0 error:nil];
    for (NSTextCheckingResult* m in [re matchesInString:text options:0 range:NSMakeRange(0, text.length)]) [out addObject:[text substringWithRange:[m rangeAtIndex:1]]];
    return out;
}

/* the right pane for the shown file, from the caches as they are now; *title gets its heading */
static NSString* output_text(NSString** title)
{
    *title = @"";
    if (!g_file) return @"";
    NSString* saved = [NSString stringWithContentsOfFile:g_file encoding:NSUTF8StringEncoding error:nil] ?: @"";
    bool gs = [g_file.pathExtension isEqualToString:@"gs"];
    NSString* cache = [g_project stringByAppendingPathComponent:@".sgpu/cache"];
    NSString* gs_dir = newest_subdir([cache stringByAppendingPathComponent:@"gsharp"], @"manifest.json");
    NSString* cpu_dir = newest_subdir([cache stringByAppendingPathComponent:@"cpu"], @"game.cpp");
    NSString* cpp = cpu_dir ? [NSString stringWithContentsOfFile:[cpu_dir stringByAppendingPathComponent:@"game.cpp"] encoding:NSUTF8StringEncoding error:nil] : nil;
    NSMutableString* out = [NSMutableString string];
    bool any_cpu = false, any_gpu = false;
    for (NSString* type in types_of(g_file, saved)) {
        NSString* glsl = gs ? (gs_dir ? [NSString stringWithContentsOfFile:[gs_dir stringByAppendingPathComponent:[type stringByAppendingString:@".glsl"]] encoding:NSUTF8StringEncoding error:nil] : nil) : saved;
        if (!glsl) continue;   /* an abstract base class, or not compiled yet */
        bool mixed = [glsl rangeOfString:@"//@ mixed"].location != NSNotFound;
        bool cpu = !mixed && [glsl rangeOfString:@"//@ cpu"].location != NSNotFound;
        if (mixed) {
            /* both sides of one class: what goes to the GPU, then what goes to the CPU */
            any_cpu = any_gpu = true;
            NSString* part = cpp_part(cpp, type);
            [out appendFormat:@"// ================= GPU side of %@: GLSL =================\n// Compiled to SPIR-V. It reads the [Cpu] fields the CPU side wrote this tick.\n\n%@\n\n", type, tidy_side(glsl, 2)];
            if (part) [out appendFormat:@"// ================= CPU side of %@: C++ =================\n// Compiled into the game's library. The fields are the same record the GPU has:\n// the [Cpu] ones are uploaded each tick, the rest are read back a few frames late.\n\n%@\n\n", type, tidy_side(part, 1)];
            else [out appendFormat:@"// ================= CPU side of %@: C++ =================\n// being compiled...\n\n", type];
        } else if (cpu) {
            any_cpu = true;
            NSString* part = cpp_part(cpp, type);
            if (!part) { [out appendFormat:@"// %@: a CPU component; its C++ is being compiled...\n\n", type]; continue; }
            [out appendFormat:@"// %@ runs on the CPU: this C++ is compiled into the game's library.\n// Its fields sit in the record the GPU reads too.\n\n%@\n\n", type, tidy(part)];
        } else {
            any_gpu = true;
            if (gs) [out appendFormat:@"// %@ runs on the GPU: this GLSL is generated from the GPU# class\n// and compiled to SPIR-V, one program per lifecycle function.\n\n%@\n\n", type, tidy(glsl)];
            else [out appendFormat:@"// %@ runs on the GPU: the file is GLSL already, and is compiled\n// to SPIR-V as it is, one program per lifecycle function.\n", type];
        }
    }
    if (!out.length) [out appendString:@"// Nothing generated for this file yet (a base class, shared code, or it has errors: see below)."];
    *title = any_cpu && any_gpu ? @"Generated GLSL (GPU side) + C++ (CPU side)" : any_cpu ? @"Generated C++  ·  runs on the CPU" : any_gpu ? @"Generated GLSL  ·  runs on the GPU" : @"Generated code";
    return out;
}

static void refresh_output(bool force)
{
    NSString* cache = [g_project stringByAppendingPathComponent:@".sgpu/cache"];
    NSString* key = [NSString stringWithFormat:@"%@|%@|%@", g_file,
                     newest_subdir([cache stringByAppendingPathComponent:@"gsharp"], @"manifest.json"),
                     newest_subdir([cache stringByAppendingPathComponent:@"cpu"], @"game.cpp")];
    if (!force && [key isEqualToString:g_out_key]) return;
    g_out_key = key;
    NSString* title = nil;
    NSString* text = output_text(&title);
    if (![g_out.string isEqualToString:text]) { g_out.string = text; highlight(g_out); }
    g_out_title.stringValue = title;
}

/* ------------------------------------------------------------------ files */

static void set_status(void)
{
    if (!g_file) { g_status.stringValue = @"no Code folder in this project"; return; }
    g_status.stringValue = g_dirty ? @"● edited  ·  Cmd+S saves and hot-reloads" : @"saved  ·  Ctrl+T closes";
    g_status.textColor = g_dirty ? rgb(0xFFB454) : rgb(0x8A8A8A);
}

static void show_file(NSString* path)
{
    if (g_file && g_dirty) g_unsaved[g_file] = [g_src.string copy];
    g_file = path;
    NSString* text = g_unsaved[path] ?: [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil] ?: @"";
    g_saved_text = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil] ?: @"";
    g_dirty = g_unsaved[path] != nil && ![g_unsaved[path] isEqualToString:g_saved_text];
    [g_unsaved removeObjectForKey:path];
    g_loading = true;
    g_src.string = text;
    highlight(g_src);
    g_loading = false;
    [g_src scrollRangeToVisible:NSMakeRange(0, 0)];
    set_status();
    refresh_output(true);
}

static void list_files(void)
{
    [g_files removeAllItems];
    NSFileManager* fm = [NSFileManager defaultManager];
    NSMutableArray* found = [NSMutableArray array];
    for (NSString* rel in [fm enumeratorAtPath:g_code_dir]) {
        NSString* ext = rel.pathExtension;
        if ([rel.lastPathComponent hasPrefix:@"."]) continue;
        if ([ext isEqualToString:@"gs"] || [ext isEqualToString:@"glsl"]) [found addObject:rel];
    }
    /* GPU# classes first (they are what this editor is for), then the GLSL components */
    [found sortUsingComparator:^NSComparisonResult(NSString* a, NSString* b) {
        bool ga = [a.pathExtension isEqualToString:@"gs"], gb = [b.pathExtension isEqualToString:@"gs"];
        if (ga != gb) return ga ? NSOrderedAscending : NSOrderedDescending;
        return [a caseInsensitiveCompare:b];
    }];
    for (NSString* rel in found) {
        [g_files addItemWithTitle:rel];
        g_files.lastItem.representedObject = [g_code_dir stringByAppendingPathComponent:rel];
    }
}

void editor_save(void)
{
    if (!g_open || !g_file) return;
    NSError* e = nil;
    if (![g_src.string writeToFile:g_file atomically:YES encoding:NSUTF8StringEncoding error:&e]) {
        editor_log(3, [NSString stringWithFormat:@"can't save %@: %@", g_file.lastPathComponent, e.localizedDescription].UTF8String);
        return;
    }
    g_dirty = false;
    g_saved_text = [g_src.string copy];
    @synchronized (g_log_lock) { [g_log_lines removeAllObjects]; g_log_changed = true; }
    set_status();
    g_status.stringValue = @"saved  ·  reloading...";
}

@interface SgEditorTarget : NSObject <NSTextViewDelegate>
@end
@implementation SgEditorTarget
- (void)pick:(NSPopUpButton*)sender { NSString* p = sender.selectedItem.representedObject; if (p && ![p isEqualToString:g_file]) show_file(p); [g_window makeFirstResponder:g_src]; }
- (void)textDidChange:(NSNotification*)n
{
    (void)n;
    if (g_loading) return;
    g_dirty = ![g_src.string isEqualToString:g_saved_text];
    NSRange sel = g_src.selectedRange;
    highlight(g_src);
    g_src.selectedRange = sel;
    set_status();
}
@end

/* ------------------------------------------------------------------ the panel */

static NSTextView* code_view(NSRect frame, bool editable, NSScrollView** scroll_out)
{
    NSScrollView* scroll = [[NSScrollView alloc] initWithFrame:frame];
    scroll.hasVerticalScroller = YES;
    scroll.hasHorizontalScroller = NO;
    scroll.drawsBackground = YES;
    scroll.backgroundColor = rgb(editable ? 0x1E1E1E : 0x181818);
    scroll.scrollerStyle = NSScrollerStyleOverlay;
    NSTextView* tv = [[NSTextView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, frame.size.height)];
    tv.minSize = NSMakeSize(0, frame.size.height);
    tv.maxSize = NSMakeSize(FLT_MAX, FLT_MAX);
    tv.verticallyResizable = YES;
    tv.horizontallyResizable = NO;
    tv.autoresizingMask = NSViewWidthSizable;
    tv.textContainer.widthTracksTextView = YES;
    tv.textContainerInset = NSMakeSize(8, 8);
    tv.editable = editable;
    tv.selectable = YES;
    tv.richText = NO;
    tv.allowsUndo = editable;
    tv.font = code_font();
    tv.textColor = rgb(0xD4D4D4);
    tv.backgroundColor = scroll.backgroundColor;
    tv.insertionPointColor = NSColor.whiteColor;
    tv.automaticQuoteSubstitutionEnabled = NO;
    tv.automaticDashSubstitutionEnabled = NO;
    tv.automaticTextReplacementEnabled = NO;
    tv.automaticSpellingCorrectionEnabled = NO;
    tv.continuousSpellCheckingEnabled = NO;
    tv.grammarCheckingEnabled = NO;
    tv.smartInsertDeleteEnabled = NO;
    tv.usesFindBar = editable;
    scroll.documentView = tv;
    *scroll_out = scroll;
    return tv;
}

static NSTextField* label(NSRect frame, NSColor* colour, CGFloat size)
{
    NSTextField* f = [[NSTextField alloc] initWithFrame:frame];
    f.editable = NO;
    f.selectable = NO;
    f.bordered = NO;
    f.drawsBackground = NO;
    f.textColor = colour;
    f.font = [NSFont systemFontOfSize:size weight:NSFontWeightMedium];
    f.lineBreakMode = NSLineBreakByTruncatingTail;
    return f;
}

@interface SgEditorPanel : NSView
@end
@implementation SgEditorPanel
- (BOOL)isFlipped { return YES; }   /* top-left origin: the bar on top */
@end

static void layout(void)
{
    NSRect b = g_game_view.frame;
    CGFloat w = floor(b.size.width * PANEL_PART), h = b.size.height;
    /* eased: it arrives decelerating and leaves accelerating (a cubic either way) */
    double t = g_slide < 0 ? 0 : g_slide > 1 ? 1 : g_slide;
    double eased = g_open ? 1.0 - (1.0 - t) * (1.0 - t) * (1.0 - t) : t * t * t;
    g_panel.frame = NSMakeRect(b.origin.x - round((1.0 - eased) * w), b.origin.y, w, h);
    CGFloat src_w = floor(w * SRC_PART), body_h = h - BAR_H - LOG_H;
    g_files.frame = NSMakeRect(8, 3, 240, BAR_H - 6);
    g_status.frame = NSMakeRect(256, 7, src_w - 264, 16);
    g_out_title.frame = NSMakeRect(src_w + 10, 7, w - src_w - 18, 16);
    g_src.enclosingScrollView.frame = NSMakeRect(0, BAR_H, src_w, body_h);
    g_out.enclosingScrollView.frame = NSMakeRect(src_w + 1, BAR_H, w - src_w - 1, body_h);
    g_log.enclosingScrollView.frame = NSMakeRect(0, BAR_H + body_h + 1, w, LOG_H - 1);
}

void editor_create(NSWindow* window, NSView* game_view, const char* project_dir)
{
    g_window = window;
    g_game_view = game_view;
    g_project = [NSString stringWithUTF8String:project_dir];
    g_code_dir = [g_project stringByAppendingPathComponent:@"Code"];
    g_unsaved = [NSMutableDictionary dictionary];
    g_log_lines = [NSMutableArray array];
    g_log_lock = [NSObject new];
    SgEditorTarget* target = [SgEditorTarget new];
    g_delegate = target;

    g_panel = [[SgEditorPanel alloc] initWithFrame:NSMakeRect(0, 0, 100, 100)];
    g_panel.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    /* its background is the layer's colour, not a drawRect: (a view that draws, over a Metal view, had AppKit paint
       that fill across the whole window's backing, hiding the game beside the panel) */
    g_panel.wantsLayer = YES;
    g_panel.layer.backgroundColor = rgb(0x252526).CGColor;
    g_panel.layer.masksToBounds = YES;
    g_panel.hidden = YES;
    g_files = [[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:NO];
    g_files.font = [NSFont systemFontOfSize:12];
    g_files.target = target;
    g_files.action = @selector(pick:);
    g_status = label(NSZeroRect, rgb(0x8A8A8A), 11);
    g_out_title = label(NSZeroRect, rgb(0xFFB454), 11);
    NSScrollView *s1, *s2, *s3;
    g_src = code_view(NSMakeRect(0, 0, 100, 100), true, &s1);
    g_src.delegate = target;
    g_out = code_view(NSMakeRect(0, 0, 100, 100), false, &s2);
    g_log = code_view(NSMakeRect(0, 0, 100, 100), false, &s3);
    g_log.textContainerInset = NSMakeSize(8, 5);
    g_log.backgroundColor = s3.backgroundColor = rgb(0x1B1B1C);
    for (NSView* v in @[ g_files, g_status, g_out_title, s1, s2, s3 ]) [g_panel addSubview:v];
    /* over the game view, as its sibling (main.m: never inside the Metal view) */
    [g_game_view.superview addSubview:g_panel positioned:NSWindowAbove relativeTo:g_game_view];
    list_files();
}

bool editor_is_open(void) { return g_open; }

void editor_toggle(void)
{
    if (!g_panel) return;
    g_open = !g_open;
    if (g_open) {
        g_panel.hidden = NO;
        layout();
        list_files();
        NSString* want = g_file;
        NSInteger at = -1;
        for (NSInteger i = 0; i < g_files.numberOfItems; i++) if ([[g_files itemAtIndex:i].representedObject isEqualToString:want]) at = i;
        if (at < 0 && g_files.numberOfItems) { at = 0; g_file = nil; }
        if (at >= 0) { [g_files selectItemAtIndex:at]; if (!g_file) show_file([g_files itemAtIndex:at].representedObject); }
        set_status();
        refresh_output(true);
        [g_window makeFirstResponder:g_src];
        g_last_shot = 0;
    } else {
        [g_window makeFirstResponder:g_game_view];
    }
}

void editor_log(int level, const char* message)
{
    if (!g_log_lock || !message) return;
    /* what a save leads to: the reload, and errors at file:line */
    bool error = level >= 3 || strstr(message, "error") != NULL;
    bool reload = strstr(message, "reloaded") != NULL || strstr(message, "CPU components ready") != NULL;
    if (!error && !reload) return;
    NSString* line = [NSString stringWithUTF8String:message];
    if (!line) return;
    @synchronized (g_log_lock) {
        for (NSString* part in [line componentsSeparatedByString:@"\n"]) if (part.length) [g_log_lines addObject:[NSString stringWithFormat:@"%@%@", error ? @"" : @"✓ ", part]];
        while (g_log_lines.count > 40) [g_log_lines removeObjectAtIndex:0];
        g_log_changed = true;
    }
}

void editor_frame(sg_view* view, sg_game* game, double scale)
{
    (void)game;
    if (!g_panel) return;
    CFTimeInterval now = CACurrentMediaTime();
    double dt = g_last_frame ? now - g_last_frame : 0;
    g_last_frame = now;
    if (dt > 0.1) dt = 0.1;
    bool moving = g_open ? g_slide < 1 : g_slide > 0;
    if (moving) g_slide += (g_open ? dt : -dt) / SLIDE_SECONDS;
    if (g_slide > 1) g_slide = 1;
    if (g_slide < 0) g_slide = 0;
    if (!g_open && g_slide <= 0) {
        /* gone */
        if (!g_panel.hidden) g_panel.hidden = YES;
        if (g_overlay_set) { sg_view_set_overlay(view, NULL, 0, 0, 0, 0); g_overlay_set = false; }
        return;
    }
    NSSize want = NSMakeSize(floor(g_game_view.frame.size.width * PANEL_PART), g_game_view.frame.size.height);
    if (moving || !NSEqualSizes(g_panel.frame.size, want)) layout();
    bool log_changed = false;
    @synchronized (g_log_lock) {
        if (g_log_changed) {
            g_log_changed = false;
            log_changed = true;
            NSString* text = [g_log_lines componentsJoinedByString:@"\n"];
            g_log.string = text;
            bool bad = [text rangeOfString:@"error"].location != NSNotFound;
            g_log.textColor = bad ? rgb(0xF48771) : rgb(0x89D185);
            [g_log scrollRangeToVisible:NSMakeRange(text.length, 0)];
            if (!g_dirty && g_log_lines.count) { g_status.stringValue = bad ? @"saved  ·  errors below (old version runs)" : @"saved  ·  reloaded"; g_status.textColor = bad ? rgb(0xF48771) : rgb(0x89D185); }
        }
    }
    if (g_open && (now - g_last_poll > 0.4 || log_changed)) { g_last_poll = now; refresh_output(false); }

    /* A picture of the panel for the frame (and so for recordings), at the frame's resolution, about 15 times a second.
       From the layer tree, not through AppKit's display machinery, which is for the screen. */
    NSRect b = g_panel.bounds;
    NSInteger w = (NSInteger)(b.size.width * scale), h = (NSInteger)(b.size.height * scale);
    if (w < 8 || h < 8) return;
    if (!g_shot || w != g_shot_w || h != g_shot_h || now - g_last_shot >= 1.0 / 15.0) {
        size_t bytes = (size_t)w * (size_t)h * 4;
        uint8_t* pix = calloc(1, bytes);
        CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
        CGContextRef cg = pix ? CGBitmapContextCreate(pix, (size_t)w, (size_t)h, 8, (size_t)w * 4, cs, kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big) : NULL;
        CGColorSpaceRelease(cs);
        if (cg) {
            CGContextScaleCTM(cg, scale, scale);
            /* the bitmap's first row is the top, and so is the first row of this flipped view's layer: no flip unless
               AppKit says the layer's geometry is */
            if (g_panel.layer.geometryFlipped) { CGContextTranslateCTM(cg, 0, b.size.height); CGContextScaleCTM(cg, 1, -1); }
            [g_panel.layer renderInContext:cg];
            CGContextRelease(cg);
            for (size_t i = 3; i < bytes; i += 4) pix[i] = 255;
            free(g_shot);
            g_shot = pix;
            g_shot_w = w;
            g_shot_h = h;
            g_last_shot = now;
        } else free(pix);
    }
    /* where the panel is now (it slides): the frame's copy moves with the real one */
    int32_t x = (int32_t)lround((g_panel.frame.origin.x - g_game_view.frame.origin.x) * scale);
    if (g_shot && sg_view_set_overlay(view, g_shot, (uint32_t)g_shot_w, (uint32_t)g_shot_h, x, 0) == SG_OK) g_overlay_set = true;
}

/* ------------------------------------------------------------------ scripted edits (tests, demos)
 * "FRAME:toggle;FRAME:file:Name.gs;FRAME:replace:old=>new;FRAME:save": what a person would do in the editor, through the same
 * code: pick a file, change its text, save. */
void editor_script(const char* script, long long frame)
{
    if (!script || !script[0]) return;
    for (NSString* step in [[NSString stringWithUTF8String:script] componentsSeparatedByString:@";"]) {
        NSArray<NSString*>* p = [step componentsSeparatedByString:@":"];
        if (p.count < 2 || p[0].longLongValue != frame) continue;
        if ([p[1] isEqualToString:@"toggle"]) { editor_toggle(); continue; }
        if (!g_open) continue;
        NSString* arg = p.count > 2 ? [[p subarrayWithRange:NSMakeRange(2, p.count - 2)] componentsJoinedByString:@":"] : @"";
        if ([p[1] isEqualToString:@"file"]) {
            for (NSInteger i = 0; i < g_files.numberOfItems; i++)
                if ([[g_files itemAtIndex:i].title isEqualToString:arg]) { [g_files selectItemAtIndex:i]; show_file([g_files itemAtIndex:i].representedObject); }
        } else if ([p[1] isEqualToString:@"replace"]) {
            NSArray<NSString*>* ab = [arg componentsSeparatedByString:@"=>"];
            NSRange r = ab.count == 2 ? [g_src.string rangeOfString:ab[0]] : NSMakeRange(NSNotFound, 0);
            if (r.location != NSNotFound && [g_src shouldChangeTextInRange:r replacementString:ab[1]]) {
                [g_src replaceCharactersInRange:r withString:ab[1]];
                [g_src didChangeText];
            }
        } else if ([p[1] isEqualToString:@"save"]) editor_save();
    }
}
