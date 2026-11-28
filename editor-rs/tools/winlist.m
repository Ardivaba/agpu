// winlist: on-screen windows from CGWindowList (id, layer, owner, bounds, name), and the screens.
//   winlist            every on-screen window
//   winlist --pid PID  the windows of one process (also off-screen ones): "id x y w h onscreen"
// Build: clang -fobjc-arc -framework Cocoa tools/winlist.m -o target/winlist
#import <Cocoa/Cocoa.h>
int main(int argc, char** argv)
{
    @autoreleasepool {
        long pid = argc > 2 && !strcmp(argv[1], "--pid") ? atol(argv[2]) : -1;
        CFArrayRef list = CGWindowListCopyWindowInfo(pid >= 0 ? kCGWindowListOptionAll : kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
        for (NSDictionary* w in (__bridge_transfer NSArray*)list) {
            if (pid >= 0 && [w[(id)kCGWindowOwnerPID] longValue] != pid) continue;
            CGRect r; CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)w[(id)kCGWindowBounds], &r);
            if (pid >= 0) { if (r.size.width < 50 || r.size.height < 50) continue;
                printf("%d %.0f %.0f %.0f %.0f %d\n", [w[(id)kCGWindowNumber] intValue], r.origin.x, r.origin.y, r.size.width, r.size.height, [w[(id)kCGWindowIsOnscreen] intValue]); continue; }
            printf("id=%d layer=%d owner=%s bounds=%.0f,%.0f %.0fx%.0f\n", [w[(id)kCGWindowNumber] intValue], [w[(id)kCGWindowLayer] intValue],
                   [w[(id)kCGWindowOwnerName] UTF8String], r.origin.x, r.origin.y, r.size.width, r.size.height);
        }
        if (pid < 0) for (NSScreen* s in NSScreen.screens) printf("screen %.0f,%.0f %.0fx%.0f scale=%.0f\n", s.frame.origin.x, s.frame.origin.y, s.frame.size.width, s.frame.size.height, s.backingScaleFactor);
    }
    return 0;
}
