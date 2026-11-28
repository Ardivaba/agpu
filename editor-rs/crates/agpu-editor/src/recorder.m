// The editor's window recorder: ScreenCaptureKit captures one window as the window server composites it (GPUI's
// layer and the game's Metal layer together, also while other windows cover it) and AVAssetWriter encodes H.264
// into an .mp4. A screenshot of the same window goes through SCScreenshotManager into a PNG.
//
// Everything here is asynchronous: the calls return at once, the work happens on ScreenCaptureKit's queues, and the
// editor polls agpu_rec_state() each frame. Screen Recording permission is checked by agpu_rec_permission() and asked
// for only by agpu_rec_request_permission(), which the editor calls on a person's click, never in a test run (it
// puts up the system's dialog and adds the launching app to the list in System Settings).
//
// The .mp4 is created when the first frame arrives (the writer is made then), and removed again when writing fails:
// a recording that never got a frame leaves no file behind.
#import <AVFoundation/AVFoundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include <stdatomic.h>

enum { REC_IDLE = 0, REC_STARTING = 1, REC_RECORDING = 2, REC_FINISHING = 3 };

static _Atomic int g_state = REC_IDLE;
static _Atomic unsigned long long g_frames = 0;
static _Atomic int g_shot = 0;   // 0 none, 1 in progress, 2 saved, -1 failed
static char g_error[512];
static char g_info[256];

static void set_error(NSString* text)
{
    snprintf(g_error, sizeof g_error, "%s", text.UTF8String ?: "error");
}

@interface AgpuRecorder : NSObject <SCStreamOutput, SCStreamDelegate>
@property(strong) SCStream* stream;
@property(strong) AVAssetWriter* writer;
@property(strong) AVAssetWriterInput* video;
@property(strong) NSURL* url;
@property size_t width;
@property size_t height;
@property int fps;
@property(strong) dispatch_queue_t queue;
@property BOOL sessionStarted;
@end

static AgpuRecorder* g_recorder;

@implementation AgpuRecorder
- (void)stream:(SCStream*)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type
{
    if (type != SCStreamOutputTypeScreen || atomic_load(&g_state) != REC_RECORDING || !CMSampleBufferIsValid(sample)) return;
    // only complete frames carry an image (an idle window sends status-only buffers)
    CFArrayRef attachments = CMSampleBufferGetSampleAttachmentsArray(sample, false);
    if (!attachments || CFArrayGetCount(attachments) == 0) return;
    NSDictionary* info = (__bridge NSDictionary*)CFArrayGetValueAtIndex(attachments, 0);
    if ([info[SCStreamFrameInfoStatus] integerValue] != SCFrameStatusComplete) return;
    if (!CMSampleBufferGetImageBuffer(sample)) return;
    if (!self.sessionStarted) {
        // the first frame: only now is the file made
        if (![self openWriter]) {
            [self.stream stopCaptureWithCompletionHandler:^(NSError* e) { (void)e; }];
            [self finish];
            return;
        }
        [self.writer startSessionAtSourceTime:CMSampleBufferGetPresentationTimeStamp(sample)];
        self.sessionStarted = YES;
    }
    if (self.video.readyForMoreMediaData && [self.video appendSampleBuffer:sample]) atomic_fetch_add(&g_frames, 1);
}

- (BOOL)openWriter
{
    NSError* e = nil;
    [[NSFileManager defaultManager] removeItemAtURL:self.url error:nil];
    self.writer = [[AVAssetWriter alloc] initWithURL:self.url fileType:AVFileTypeMPEG4 error:&e];
    if (!self.writer) { set_error(e.localizedDescription ?: @"the video file could not be made"); return NO; }
    size_t width = self.width, height = self.height;
    int fps = self.fps;
    NSDictionary* settings = @{
        AVVideoCodecKey : AVVideoCodecTypeH264,
        AVVideoWidthKey : @(width),
        AVVideoHeightKey : @(height),
        AVVideoCompressionPropertiesKey : @{ AVVideoAverageBitRateKey : @((NSInteger)(width * height * 4)), AVVideoExpectedSourceFrameRateKey : @(fps), AVVideoMaxKeyFrameIntervalKey : @(fps * 2) },
    };
    self.video = [AVAssetWriterInput assetWriterInputWithMediaType:AVMediaTypeVideo outputSettings:settings];
    self.video.expectsMediaDataInRealTime = YES;   // no transform: the file is upright
    [self.writer addInput:self.video];
    if (![self.writer startWriting]) {
        set_error(self.writer.error.localizedDescription ?: @"the video file could not be started");
        self.writer = nil;
        [[NSFileManager defaultManager] removeItemAtURL:self.url error:nil];
        return NO;
    }
    return YES;
}

- (void)stream:(SCStream*)stream didStopWithError:(NSError*)error
{
    set_error([NSString stringWithFormat:@"the capture stopped: %@", error.localizedDescription]);
    [self finish];
}

- (void)finish
{
    if (atomic_exchange(&g_state, REC_FINISHING) == REC_FINISHING) return;
    dispatch_async(self.queue, ^{
        if (self.sessionStarted && self.writer) {
            [self.video markAsFinished];
            [self.writer finishWritingWithCompletionHandler:^{
                if (self.writer.status == AVAssetWriterStatusFailed || atomic_load(&g_frames) == 0) {
                    set_error(self.writer.error.localizedDescription ?: @"no frame was written");
                    [[NSFileManager defaultManager] removeItemAtURL:self.url error:nil];
                }
                g_recorder = nil;
                atomic_store(&g_state, REC_IDLE);
            }];
        } else {
            if (self.writer) [self.writer cancelWriting];
            [[NSFileManager defaultManager] removeItemAtURL:self.url error:nil];
            if (!g_error[0]) set_error(@"no frame was captured");
            g_recorder = nil;
            atomic_store(&g_state, REC_IDLE);
        }
    });
}
@end

static void with_window(uint32_t window_id, void (^then)(SCWindow* window, NSString* error))
{
    [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:NO completionHandler:^(SCShareableContent* content, NSError* error) {
        if (error) { then(nil, error.localizedDescription); return; }
        for (SCWindow* w in content.windows)
            if (w.windowID == window_id) { then(w, nil); return; }
        then(nil, @"the editor's window is not in the list of shareable windows");
    }];
}

/* 1 when this process may capture the screen. Never prompts. */
int agpu_rec_permission(void) { return CGPreflightScreenCaptureAccess() ? 1 : 0; }
/* Asks macOS for the permission: its own dialog, and the launching app appears in System Settings' list. Only for a
   person's click. 1 when granted already (a grant made now counts after the editor restarts). */
int agpu_rec_request_permission(void) { return CGRequestScreenCaptureAccess() ? 1 : 0; }
int agpu_rec_state(void) { return atomic_load(&g_state); }
unsigned long long agpu_rec_frames(void) { return atomic_load(&g_frames); }
const char* agpu_rec_error(void) { return g_error; }
/* "WxH @ fps" of the running or last recording */
const char* agpu_rec_info(void) { return g_info; }
int agpu_rec_shot_state(void) { return atomic_load(&g_shot); }

/* Starts recording the window into an .mp4. Returns 0 when the start is under way (state goes to RECORDING, or back
   to IDLE with agpu_rec_error set). */
int agpu_rec_start(uint32_t window_id, const char* path, int fps)
{
    int idle = REC_IDLE;
    if (!atomic_compare_exchange_strong(&g_state, &idle, REC_STARTING)) return -1;
    g_error[0] = 0;
    atomic_store(&g_frames, 0);
    NSURL* url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
    with_window(window_id, ^(SCWindow* window, NSString* error) {
        if (!window) { set_error(error); atomic_store(&g_state, REC_IDLE); return; }
        SCContentFilter* filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:window];
        // the window in device pixels; H.264 wants even sizes
        CGFloat scale = filter.pointPixelScale > 0 ? filter.pointPixelScale : 2.0;
        size_t width = ((size_t)(window.frame.size.width * scale)) & ~(size_t)1;
        size_t height = ((size_t)(window.frame.size.height * scale)) & ~(size_t)1;
        SCStreamConfiguration* config = [SCStreamConfiguration new];
        config.width = width;
        config.height = height;
        config.minimumFrameInterval = CMTimeMake(1, fps);
        config.pixelFormat = kCVPixelFormatType_32BGRA;
        config.showsCursor = NO;
        config.queueDepth = 6;
        snprintf(g_info, sizeof g_info, "%zux%zu @ %d fps", width, height, fps);

        NSError* e = nil;
        AgpuRecorder* r = [AgpuRecorder new];
        r.queue = dispatch_queue_create("agpu.recorder", DISPATCH_QUEUE_SERIAL);
        r.url = url;
        r.width = width;
        r.height = height;
        r.fps = fps;
        r.stream = [[SCStream alloc] initWithFilter:filter configuration:config delegate:r];
        if (![r.stream addStreamOutput:r type:SCStreamOutputTypeScreen sampleHandlerQueue:r.queue error:&e]) {
            set_error(e.localizedDescription); atomic_store(&g_state, REC_IDLE); return;
        }
        g_recorder = r;
        [r.stream startCaptureWithCompletionHandler:^(NSError* start_error) {
            if (start_error) {
                set_error(start_error.localizedDescription);
                g_recorder = nil;
                atomic_store(&g_state, REC_IDLE);
            } else {
                atomic_store(&g_state, REC_RECORDING);
            }
        }];
    });
    return 0;
}

/* Stops and finishes the file; state returns to IDLE when it is written. */
void agpu_rec_stop(void)
{
    AgpuRecorder* r = g_recorder;
    if (!r || atomic_load(&g_state) != REC_RECORDING) return;
    [r.stream stopCaptureWithCompletionHandler:^(NSError* error) { (void)error; [r finish]; }];
}

/* A PNG of the window as composited. agpu_rec_shot_state: 1 while it is being made, 2 saved, -1 failed. */
int agpu_rec_screenshot(uint32_t window_id, const char* path)
{
    if (atomic_load(&g_shot) == 1) return -1;
    atomic_store(&g_shot, 1);
    NSURL* url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
    with_window(window_id, ^(SCWindow* window, NSString* error) {
        if (!window) { set_error(error); atomic_store(&g_shot, -1); return; }
        SCContentFilter* filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:window];
        CGFloat scale = filter.pointPixelScale > 0 ? filter.pointPixelScale : 2.0;
        SCStreamConfiguration* config = [SCStreamConfiguration new];
        config.width = (size_t)(window.frame.size.width * scale);
        config.height = (size_t)(window.frame.size.height * scale);
        config.showsCursor = NO;
        [SCScreenshotManager captureImageWithFilter:filter configuration:config completionHandler:^(CGImageRef image, NSError* e) {
            if (!image) { set_error(e.localizedDescription); atomic_store(&g_shot, -1); return; }
            CGImageDestinationRef out = CGImageDestinationCreateWithURL((__bridge CFURLRef)url, CFSTR("public.png"), 1, NULL);
            bool ok = false;
            if (out) { CGImageDestinationAddImage(out, image, NULL); ok = CGImageDestinationFinalize(out); CFRelease(out); }
            if (!ok) set_error(@"the PNG could not be written");
            atomic_store(&g_shot, ok ? 2 : -1);
        }];
    });
    return 0;
}

void agpu_rec_shot_clear(void) { atomic_store(&g_shot, 0); }
