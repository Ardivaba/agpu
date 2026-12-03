// The editor's window recorder. Built in by default: the editor captures what it draws itself, so macOS asks for no
// permission at all (handover/recorder.md).
//
// - GPUI's frame: GPUI's Metal renderer is patched (vendor/gpui-pre-apple, metal_renderer.rs `set_frame_hook`) to
//   call agpu_rec_frame_hook with each window frame's command buffer before it is presented. The composite is encoded
//   into that same command buffer, so it runs after GPUI's render and before the frame is shown: no CPU readback, no
//   race, also while other windows cover the editor.
// - The game views (Game, Scene): their CAMetalLayers are AgpuCaptureLayer (agpu_capture_layer_new), which keeps the
//   latest presented drawable (complete on the GPU, and not reused while held) and keeps framebufferOnly off so the
//   drawable can be sampled. GPUI composites native views beneath its own layer, which is transparent where they
//   show; the composite does the same: window background, then each view in its on-screen rectangle (clipped to its
//   container, back to front), then GPUI's frame over them (premultiplied), so popups and prompts stay on top.
// - Video: the composite goes into an IOSurface-backed CVPixelBuffer from the AVAssetWriter adaptor's pool (H.264,
//   .mp4). Sound: the engine's process-wide tap of the final mix (sg_audio_set_tap) into an AAC track; both carry
//   timestamps of the host clock.
// - Screenshot: the same composite into one pixel buffer, written as a PNG.
//
// ScreenCaptureKit stays as the fallback (the setting `record_with_screencapturekit`), the only path that needs the
// Screen Recording permission. Everything is asynchronous; the editor polls agpu_rec_state() each frame.
#import <AVFoundation/AVFoundation.h>
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreVideo/CoreVideo.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <Metal/Metal.h>
#import <QuartzCore/QuartzCore.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include <mach/mach_time.h>
#include <os/lock.h>
#include <stdatomic.h>
#include "sgpu.h"   // sg_audio_set_tap

enum { REC_IDLE = 0, REC_STARTING = 1, REC_RECORDING = 2, REC_FINISHING = 3 };

static _Atomic int g_state = REC_IDLE;
static _Atomic unsigned long long g_frames = 0;
static _Atomic unsigned long long g_audio_frames = 0;
static _Atomic int g_shot = 0;   // 0 none, 1 in progress, 2 saved, -1 failed
static char g_error[512];
static char g_info[256];

static void set_error(NSString* text)
{
    snprintf(g_error, sizeof g_error, "%s", text.UTF8String ?: "error");
}

// ------------------------------------------------------------------------------------------- the game views' layers

@interface AgpuCaptureLayer : CAMetalLayer
@end

@implementation AgpuCaptureLayer {
    os_unfair_lock _lock;
    id<CAMetalDrawable> _held;   // the newest drawable that was presented (or dropped): its frame is complete
    unsigned long long _heldSeq, _seq;
}
- (void)setFramebufferOnly:(BOOL)value
{
    (void)value;   // MoltenVK asks for YES (its swapchain has no transfer-source usage); the recorder samples it
    [super setFramebufferOnly:NO];
}
- (id<CAMetalDrawable>)nextDrawable
{
    id<CAMetalDrawable> d = [super nextDrawable];
    if (!d) return d;
    os_unfair_lock_lock(&_lock);
    unsigned long long seq = ++_seq;
    os_unfair_lock_unlock(&_lock);
    __weak AgpuCaptureLayer* weakSelf = self;
    [d addPresentedHandler:^(id<MTLDrawable> drawable) {
        AgpuCaptureLayer* layer = weakSelf;
        if (!layer) return;
        os_unfair_lock_lock(&layer->_lock);
        if (seq > layer->_heldSeq) { layer->_held = (id<CAMetalDrawable>)drawable; layer->_heldSeq = seq; }
        os_unfair_lock_unlock(&layer->_lock);
    }];
    return d;
}
- (id<CAMetalDrawable>)heldDrawable
{
    os_unfair_lock_lock(&_lock);
    id<CAMetalDrawable> d = _held;
    os_unfair_lock_unlock(&_lock);
    return d;
}
@end

/* A CAMetalLayer for a game view (+1 retained): what the engine presents into it can be recorded. */
void* agpu_capture_layer_new(void)
{
    AgpuCaptureLayer* layer = [AgpuCaptureLayer layer];
    return (__bridge_retained void*)layer;
}

// The Game view's layer, and whether the running recording is of the game alone (main thread).
static __weak AgpuCaptureLayer* g_game_layer;
static BOOL g_game_only, g_game_next;
void agpu_rec_set_game_layer(void* layer) { g_game_layer = (__bridge AgpuCaptureLayer*)layer; }
void agpu_rec_next_is_game(int on) { g_game_next = on != 0; }

// ------------------------------------------------------------------------------------------------- the composite

static NSString* const kShaders = @"#include <metal_stdlib>\n"
    "using namespace metal;\n"
    "struct U { float4 rect; uint srgb; uint opaque; };\n"
    "struct V { float4 pos [[position]]; float2 uv; };\n"
    "vertex V vs(uint vid [[vertex_id]], constant U& u [[buffer(0)]]) {\n"
    "  float2 c = float2(vid & 1, vid >> 1);\n"
    "  V o; o.pos = float4(mix(u.rect.x, u.rect.z, c.x), mix(u.rect.y, u.rect.w, c.y), 0, 1); o.uv = c; return o; }\n"
    "fragment float4 fs(V i [[stage_in]], texture2d<float> t [[texture(0)]], constant U& u [[buffer(0)]]) {\n"
    "  constexpr sampler s(filter::linear, address::clamp_to_edge);\n"
    "  float4 c = t.sample(s, i.uv);\n"
    "  if (u.srgb != 0) { float3 l = c.rgb; c.rgb = select(1.055 * pow(l, 1.0 / 2.4) - 0.055, l * 12.92, l <= 0.0031308); }\n"
    "  if (u.opaque != 0) c.a = 1.0;\n"
    "  return c; }\n";

typedef struct { float rect[4]; uint32_t srgb, opaque; } Uniforms;

static id<MTLDevice> g_device;
static id<MTLRenderPipelineState> g_opaque_pipe, g_over_pipe;
static CVMetalTextureCacheRef g_cache;

static BOOL ensure_pipelines(id<MTLDevice> device)
{
    if (g_device == device && g_opaque_pipe) return YES;
    NSError* e = nil;
    id<MTLLibrary> lib = [device newLibraryWithSource:kShaders options:nil error:&e];
    if (!lib) { set_error([NSString stringWithFormat:@"the recorder's shaders: %@", e.localizedDescription]); return NO; }
    MTLRenderPipelineDescriptor* d = [MTLRenderPipelineDescriptor new];
    d.vertexFunction = [lib newFunctionWithName:@"vs"];
    d.fragmentFunction = [lib newFunctionWithName:@"fs"];
    d.colorAttachments[0].pixelFormat = MTLPixelFormatBGRA8Unorm;
    g_opaque_pipe = [device newRenderPipelineStateWithDescriptor:d error:&e];
    d.colorAttachments[0].blendingEnabled = YES;   // GPUI's frame is premultiplied (transparent over native views)
    d.colorAttachments[0].sourceRGBBlendFactor = MTLBlendFactorOne;
    d.colorAttachments[0].sourceAlphaBlendFactor = MTLBlendFactorOne;
    d.colorAttachments[0].destinationRGBBlendFactor = MTLBlendFactorOneMinusSourceAlpha;
    d.colorAttachments[0].destinationAlphaBlendFactor = MTLBlendFactorOneMinusSourceAlpha;
    g_over_pipe = [device newRenderPipelineStateWithDescriptor:d error:&e];
    if (!g_opaque_pipe || !g_over_pipe) { set_error(@"the recorder's pipelines could not be made"); return NO; }
    if (g_cache) CFRelease(g_cache);
    g_cache = NULL;
    CVMetalTextureCacheCreate(NULL, NULL, device, NULL, &g_cache);
    g_device = device;
    return g_cache != NULL;
}

static BOOL is_srgb(MTLPixelFormat f)
{
    return f == MTLPixelFormatBGRA8Unorm_sRGB || f == MTLPixelFormatRGBA8Unorm_sRGB;
}

/* Encodes the window's composite into `target` (in `cmd`). `keep` collects what must live until the GPU is done. */
static void encode_composite(id<MTLCommandBuffer> cmd, id<MTLTexture> ui, CAMetalLayer* uiLayer, id<MTLTexture> target, NSMutableArray* keep)
{
    NSView* gpuiView = [uiLayer.delegate isKindOfClass:[NSView class]] ? (NSView*)uiLayer.delegate : nil;
    double W = target.width, H = target.height;
    double sw = ui.width, sh = ui.height;
    // the window's own colour shows where nothing is drawn (GPUI's native views ask for theirs)
    MTLClearColor clear = MTLClearColorMake(0, 0, 0, 1);
    NSColor* bg = [gpuiView.window.backgroundColor colorUsingColorSpace:[NSColorSpace sRGBColorSpace]];
    if (bg) clear = MTLClearColorMake(bg.redComponent, bg.greenComponent, bg.blueComponent, 1);

    MTLRenderPassDescriptor* pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = target;
    pass.colorAttachments[0].loadAction = MTLLoadActionClear;
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    pass.colorAttachments[0].clearColor = clear;
    id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:pass];
    // GPUI's pixels -> the target's (a resize while recording stretches to the file's size)
    double fx = W / sw, fy = H / sh;
    double ptScale = (gpuiView && gpuiView.bounds.size.width > 0) ? sw / gpuiView.bounds.size.width : 2.0;
    BOOL flipped = gpuiView.isFlipped;
    double viewH = gpuiView.bounds.size.height;
    // a rect of the GPUI view (points) -> target pixels, top left origin
    void (^toPixels)(NSRect, double*) = ^(NSRect r, double* out) {
        double top = flipped ? r.origin.y : viewH - r.origin.y - r.size.height;
        out[0] = r.origin.x * ptScale * fx;
        out[1] = top * ptScale * fy;
        out[2] = (r.origin.x + r.size.width) * ptScale * fx;
        out[3] = (top + r.size.height) * ptScale * fy;
    };
    void (^draw)(id<MTLTexture>, const double*, BOOL) = ^(id<MTLTexture> tex, const double* px, BOOL opaque) {
        Uniforms u = { { (float)(px[0] / W * 2 - 1), (float)(1 - px[1] / H * 2), (float)(px[2] / W * 2 - 1), (float)(1 - px[3] / H * 2) }, is_srgb(tex.pixelFormat) ? 1u : 0u, opaque ? 1u : 0u };
        [enc setVertexBytes:&u length:sizeof u atIndex:0];
        [enc setFragmentBytes:&u length:sizeof u atIndex:0];
        [enc setFragmentTexture:tex atIndex:0];
        [enc drawPrimitives:MTLPrimitiveTypeTriangleStrip vertexStart:0 vertexCount:4];
    };

    // the native views GPUI composites beneath itself: siblings of its view, back to front
    [enc setRenderPipelineState:g_opaque_pipe];
    for (NSView* container in gpuiView.superview.subviews) {
        if (container == gpuiView || container.hidden) continue;
        NSView* view = container.subviews.firstObject;
        if (!view || view.hidden || ![view.layer isKindOfClass:[AgpuCaptureLayer class]]) continue;
        id<CAMetalDrawable> held = [(AgpuCaptureLayer*)view.layer heldDrawable];
        if (!held) continue;
        double vis[4], all[4];
        toPixels([container convertRect:container.bounds toView:gpuiView], vis);
        toPixels([view convertRect:view.bounds toView:gpuiView], all);
        double x0 = fmax(0, floor(vis[0])), y0 = fmax(0, floor(vis[1])), x1 = fmin(W, ceil(vis[2])), y1 = fmin(H, ceil(vis[3]));
        if (x1 <= x0 || y1 <= y0) continue;
        [enc setScissorRect:(MTLScissorRect){ (NSUInteger)x0, (NSUInteger)y0, (NSUInteger)(x1 - x0), (NSUInteger)(y1 - y0) }];
        draw(held.texture, all, YES);
        [keep addObject:held];   // not reused by the layer while the GPU reads it
    }
    [enc setScissorRect:(MTLScissorRect){ 0, 0, (NSUInteger)W, (NSUInteger)H }];
    // GPUI's frame over everything
    [enc setRenderPipelineState:g_over_pipe];
    double whole[4] = { 0, 0, W, H };
    draw(ui, whole, NO);
    [enc endEncoding];
}

/* The game's own picture, nothing of the editor: all of it into `target`, its shape kept (bars after a resize). */
static void encode_game(id<MTLCommandBuffer> cmd, id<CAMetalDrawable> held, id<MTLTexture> target, NSMutableArray* keep)
{
    MTLRenderPassDescriptor* pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = target;
    pass.colorAttachments[0].loadAction = MTLLoadActionClear;
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 1);
    id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:pass];
    double k = fmin((double)target.width / held.texture.width, (double)target.height / held.texture.height);
    float x = (float)(k * held.texture.width / target.width), y = (float)(k * held.texture.height / target.height);
    Uniforms u = { { -x, y, x, -y }, is_srgb(held.texture.pixelFormat) ? 1u : 0u, 1u };
    [enc setRenderPipelineState:g_opaque_pipe];
    [enc setVertexBytes:&u length:sizeof u atIndex:0];
    [enc setFragmentBytes:&u length:sizeof u atIndex:0];
    [enc setFragmentTexture:held.texture atIndex:0];
    [enc drawPrimitives:MTLPrimitiveTypeTriangleStrip vertexStart:0 vertexCount:4];
    [enc endEncoding];
    [keep addObject:held];
}

static id<MTLTexture> texture_of(CVPixelBufferRef pb, NSMutableArray* keep)
{
    CVMetalTextureRef t = NULL;
    if (CVMetalTextureCacheCreateTextureFromImage(NULL, g_cache, pb, NULL, MTLPixelFormatBGRA8Unorm, CVPixelBufferGetWidth(pb), CVPixelBufferGetHeight(pb), 0, &t) != kCVReturnSuccess || !t)
        return nil;
    [keep addObject:(__bridge_transfer id)t];
    return CVMetalTextureGetTexture(t);
}

static CMTime host_now(void)
{
    return CMClockGetTime(CMClockGetHostTimeClock());
}

// ------------------------------------------------------------------------------------------- the built-in recorder

@interface AgpuBuiltin : NSObject
@property(strong) NSURL* url;
@property int fps;
@property uint32_t windowId;
@property(strong) dispatch_queue_t queue;
@property(strong) AVAssetWriter* writer;
@property(strong) AVAssetWriterInput* video;
@property(strong) AVAssetWriterInput* audio;
@property(strong) AVAssetWriterInputPixelBufferAdaptor* adaptor;
@property size_t width, height;
@property BOOL sessionStarted;   // the queue's
@property BOOL closed;           // the queue's: no more samples
@property CMTime lastFrame;      // main thread
@property BOOL opened;           // main thread: the writer is made
@property CMTime audioAnchor;    // the audio thread's
@property long long audioCount;
@property BOOL audioAnchored;
@property CMAudioFormatDescriptionRef audioFormat;
@property(strong) NSMutableArray* pending;   // the queue's: sound before the first video frame
@property CMTime sessionStart;               // the queue's
@property BOOL audioStarted;                 // the queue's
@end

/* `duration` of silence at `at` in the format of `format` (interleaved stereo float), NULL when there is none. */
static CMSampleBufferRef silence_buffer(CMFormatDescriptionRef format, CMTime at, CMTime duration)
{
    const AudioStreamBasicDescription* asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format);
    if (!asbd || CMTimeGetSeconds(duration) < 0.001) return NULL;
    CMItemCount frames = (CMItemCount)(CMTimeGetSeconds(duration) * asbd->mSampleRate);
    size_t bytes = (size_t)frames * asbd->mBytesPerFrame;
    if (frames <= 0 || bytes == 0) return NULL;
    CMBlockBufferRef block = NULL;
    if (CMBlockBufferCreateWithMemoryBlock(NULL, NULL, bytes, NULL, NULL, 0, bytes, kCMBlockBufferAssureMemoryNowFlag, &block) != kCMBlockBufferNoErr) return NULL;
    CMBlockBufferFillDataBytes(0, block, 0, bytes);
    CMSampleBufferRef sample = NULL;
    CMAudioSampleBufferCreateReadyWithPacketDescriptions(NULL, block, format, frames, at, NULL, &sample);
    CFRelease(block);
    return sample;
}

static AgpuBuiltin* g_builtin;   // set and cleared on the main thread (the hook reads it there)
static _Atomic(void*) g_audio_target;   // the audio thread's view of it (g_builtin owns it)

@implementation AgpuBuiltin
- (BOOL)openWithWidth:(size_t)width height:(size_t)height
{
    NSError* e = nil;
    [[NSFileManager defaultManager] removeItemAtURL:self.url error:nil];
    self.writer = [[AVAssetWriter alloc] initWithURL:self.url fileType:AVFileTypeMPEG4 error:&e];
    if (!self.writer) { set_error(e.localizedDescription ?: @"the video file could not be made"); return NO; }
    self.width = width;
    self.height = height;
    int fps = self.fps;
    NSDictionary* settings = @{
        AVVideoCodecKey : AVVideoCodecTypeH264,
        AVVideoWidthKey : @(width),
        AVVideoHeightKey : @(height),
        AVVideoColorPropertiesKey : @{ AVVideoColorPrimariesKey : AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey : AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey : AVVideoYCbCrMatrix_ITU_R_709_2 },
        AVVideoCompressionPropertiesKey : @{ AVVideoAverageBitRateKey : @((NSInteger)(width * height * 4)), AVVideoExpectedSourceFrameRateKey : @(fps), AVVideoMaxKeyFrameIntervalKey : @(fps * 2), AVVideoProfileLevelKey : AVVideoProfileLevelH264HighAutoLevel },
    };
    self.video = [AVAssetWriterInput assetWriterInputWithMediaType:AVMediaTypeVideo outputSettings:settings];
    self.video.expectsMediaDataInRealTime = YES;   // no transform: the file is upright
    self.adaptor = [AVAssetWriterInputPixelBufferAdaptor assetWriterInputPixelBufferAdaptorWithAssetWriterInput:self.video sourcePixelBufferAttributes:@{
        (id)kCVPixelBufferPixelFormatTypeKey : @(kCVPixelFormatType_32BGRA),
        (id)kCVPixelBufferWidthKey : @(width),
        (id)kCVPixelBufferHeightKey : @(height),
        (id)kCVPixelBufferMetalCompatibilityKey : @YES,
        (id)kCVPixelBufferIOSurfacePropertiesKey : @{},
    }];
    [self.writer addInput:self.video];
    AudioChannelLayout stereo = { .mChannelLayoutTag = kAudioChannelLayoutTag_Stereo };
    self.audio = [AVAssetWriterInput assetWriterInputWithMediaType:AVMediaTypeAudio outputSettings:@{
        AVFormatIDKey : @(kAudioFormatMPEG4AAC),
        AVSampleRateKey : @48000,
        AVNumberOfChannelsKey : @2,
        AVEncoderBitRateKey : @192000,
        AVChannelLayoutKey : [NSData dataWithBytes:&stereo length:sizeof stereo],
    }];
    self.audio.expectsMediaDataInRealTime = YES;
    if ([self.writer canAddInput:self.audio]) [self.writer addInput:self.audio];
    else self.audio = nil;
    if (![self.writer startWriting]) {
        set_error(self.writer.error.localizedDescription ?: @"the video file could not be started");
        self.writer = nil;
        [[NSFileManager defaultManager] removeItemAtURL:self.url error:nil];
        return NO;
    }
    snprintf(g_info, sizeof g_info, "%zux%zu @ %d fps, built in%s", width, height, fps, self.audio ? ", with sound" : "");
    return YES;
}

/* Main thread, in GPUI's frame: one frame of the composite into the file. */
- (void)frame:(id<MTLCommandBuffer>)cmd ui:(id<MTLTexture>)ui layer:(CAMetalLayer*)layer
{
    CMTime now = host_now();
    // at most `fps` frames a second (GPUI draws at the display's rate)
    if (self.opened && CMTimeGetSeconds(CMTimeSubtract(now, self.lastFrame)) < 1.0 / self.fps - 0.002) return;
    id<CAMetalDrawable> game = g_game_only ? [g_game_layer heldDrawable] : nil;
    if (g_game_only && !game) return;   // the Game view has shown nothing yet
    if (!self.opened) {
        NSUInteger w = game ? game.texture.width : ui.width, h = game ? game.texture.height : ui.height;
        if (![self openWithWidth:w & ~(NSUInteger)1 height:h & ~(NSUInteger)1]) { [self finish]; return; }
        self.opened = YES;
    }
    if (!self.adaptor.pixelBufferPool) return;
    CVPixelBufferRef pb = NULL;
    if (CVPixelBufferPoolCreatePixelBuffer(NULL, self.adaptor.pixelBufferPool, &pb) != kCVReturnSuccess || !pb) return;
    self.lastFrame = now;
    NSMutableArray* keep = [NSMutableArray array];
    id<MTLTexture> target = texture_of(pb, keep);
    if (!target) { CVPixelBufferRelease(pb); return; }
    if (game) encode_game(cmd, game, target, keep);
    else encode_composite(cmd, ui, layer, target, keep);
    [cmd addCompletedHandler:^(id<MTLCommandBuffer> done) {
        (void)keep;
        BOOL ok = done.status == MTLCommandBufferStatusCompleted;
        dispatch_async(self.queue, ^{
            if (ok && !self.closed) {
                if (!self.sessionStarted) [self startSession:now];
                if (self.video.readyForMoreMediaData && [self.adaptor appendPixelBuffer:pb withPresentationTime:now]) atomic_fetch_add(&g_frames, 1);
            }
            CVPixelBufferRelease(pb);
        });
    }];
}

/* The audio thread: one block of the final mix. */
- (void)audio:(const float*)stereo frames:(uint32_t)frames rate:(uint32_t)rate
{
    if (!self.audio || frames == 0 || rate == 0) return;
    CMTime now = host_now();
    // the samples' clock, anchored to the host clock at the first block and again after a gap or a drift
    CMTime expected = CMTimeAdd(self.audioAnchor, CMTimeMake(self.audioCount, (int32_t)rate));
    if (!self.audioAnchored || fabs(CMTimeGetSeconds(CMTimeSubtract(now, expected))) > 0.1) {
        self.audioAnchor = now;
        self.audioCount = 0;
        self.audioAnchored = YES;
        expected = now;
    }
    self.audioCount += frames;
    if (!self.audioFormat || CMAudioFormatDescriptionGetStreamBasicDescription(self.audioFormat)->mSampleRate != rate) {
        AudioStreamBasicDescription asbd = { .mSampleRate = rate, .mFormatID = kAudioFormatLinearPCM, .mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
            .mBytesPerPacket = 8, .mFramesPerPacket = 1, .mBytesPerFrame = 8, .mChannelsPerFrame = 2, .mBitsPerChannel = 32 };
        CMAudioFormatDescriptionRef f = NULL;
        CMAudioFormatDescriptionCreate(NULL, &asbd, 0, NULL, 0, NULL, NULL, &f);
        if (self.audioFormat) CFRelease(self.audioFormat);
        self.audioFormat = f;
        if (!f) return;
    }
    size_t bytes = (size_t)frames * 8;
    CMBlockBufferRef block = NULL;
    if (CMBlockBufferCreateWithMemoryBlock(NULL, NULL, bytes, NULL, NULL, 0, bytes, kCMBlockBufferAssureMemoryNowFlag, &block) != kCMBlockBufferNoErr) return;
    CMBlockBufferReplaceDataBytes(stereo, block, 0, bytes);
    CMSampleBufferRef sample = NULL;
    OSStatus s = CMAudioSampleBufferCreateReadyWithPacketDescriptions(NULL, block, self.audioFormat, frames, expected, NULL, &sample);
    CFRelease(block);
    if (s != noErr || !sample) return;
    dispatch_async(self.queue, ^{
        if (self.closed) { CFRelease(sample); return; }
        if (!self.sessionStarted) {
            // before the first video frame: kept (the last 2 s), so the sound starts exactly with the picture
            [self.pending addObject:(__bridge_transfer id)sample];
            while (self.pending.count > 200) [self.pending removeObjectAtIndex:0];
            return;
        }
        [self appendAudio:sample];
        CFRelease(sample);
    });
}

/* The queue: one block of sound into the file. */
- (void)appendAudio:(CMSampleBufferRef)sample
{
    if (!self.audioStarted) {
        // the sound starts with the picture: silence from the first video frame to the first block after it
        self.audioStarted = YES;
        CMTime gap = CMTimeSubtract(CMSampleBufferGetPresentationTimeStamp(sample), self.sessionStart);
        CMSampleBufferRef silence = silence_buffer(CMSampleBufferGetFormatDescription(sample), self.sessionStart, gap);
        if (silence) {
            if (self.audio.readyForMoreMediaData) [self.audio appendSampleBuffer:silence];
            CFRelease(silence);
        }
    }
    if (self.audio.readyForMoreMediaData && [self.audio appendSampleBuffer:sample])
        atomic_fetch_add(&g_audio_frames, (unsigned long long)CMSampleBufferGetNumSamples(sample));
}

/* The queue: the first video frame at `start` begins the file; the sound kept so far joins it from there. Blocks that
   end before `start` are left out; the one that straddles it goes in whole and the writer trims it to `start` (the
   session's start is the edit list's start), so sound and picture begin on the same host time. */
- (void)startSession:(CMTime)start
{
    [self.writer startSessionAtSourceTime:start];
    self.sessionStart = start;
    self.sessionStarted = YES;
    for (id object in self.pending) {
        CMSampleBufferRef sample = (__bridge CMSampleBufferRef)object;
        CMTime end = CMTimeAdd(CMSampleBufferGetPresentationTimeStamp(sample), CMSampleBufferGetDuration(sample));
        if (CMTimeCompare(end, start) > 0) [self appendAudio:sample];
    }
    [self.pending removeAllObjects];
}

- (void)finish
{
    if (atomic_exchange(&g_state, REC_FINISHING) == REC_FINISHING) return;
    atomic_store(&g_audio_target, NULL);
    sg_audio_set_tap(NULL, NULL);   // returns once no tap call is in flight
    if (g_builtin == self) g_builtin = nil;
    // the frames already on the GPU land on the queue first: their handlers run before a later block
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC), self.queue, ^{
        self.closed = YES;
        [self.pending removeAllObjects];
        if (self.sessionStarted && self.writer) {
            [self.video markAsFinished];
            [self.audio markAsFinished];
            [self.writer finishWritingWithCompletionHandler:^{
                if (self.writer.status == AVAssetWriterStatusFailed || atomic_load(&g_frames) == 0) {
                    set_error(self.writer.error.localizedDescription ?: @"no frame was written");
                    [[NSFileManager defaultManager] removeItemAtURL:self.url error:nil];
                }
                if (self.audioFormat) CFRelease(self.audioFormat);
                atomic_store(&g_state, REC_IDLE);
            }];
        } else {
            if (self.writer) [self.writer cancelWriting];
            [[NSFileManager defaultManager] removeItemAtURL:self.url error:nil];
            if (!g_error[0]) set_error(@"no frame was drawn");
            atomic_store(&g_state, REC_IDLE);
        }
    });
}
@end

static void audio_tap(void* user, const float* stereo, uint32_t frames, uint32_t sample_rate)
{
    (void)user;
    AgpuBuiltin* r = (__bridge AgpuBuiltin*)atomic_load(&g_audio_target);
    if (r) [r audio:stereo frames:frames rate:sample_rate];
}

// Screenshots waiting for the next frame (main thread): slot 0 the camera button / editor.screenshot, slot 1 the
// project list's picture (welcome.rs), each with its own state so neither consumes the other's result.
// state: 0 none, 1 in progress, 2 saved, -1 failed
static _Atomic int g_thumb = 0;
static _Atomic int* const g_shot_state[2] = { &g_shot, &g_thumb };
static NSURL* g_shot_url[2];
static uint32_t g_shot_window[2];

static void write_png(CVPixelBufferRef pb, NSURL* url, _Atomic int* state)
{
    CVPixelBufferLockBaseAddress(pb, kCVPixelBufferLock_ReadOnly);
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef bitmap = CGBitmapContextCreate(CVPixelBufferGetBaseAddress(pb), CVPixelBufferGetWidth(pb), CVPixelBufferGetHeight(pb), 8, CVPixelBufferGetBytesPerRow(pb), space, kCGBitmapByteOrder32Little | kCGImageAlphaNoneSkipFirst);
    CGImageRef image = bitmap ? CGBitmapContextCreateImage(bitmap) : NULL;
    bool ok = false;
    if (image) {
        CGImageDestinationRef out = CGImageDestinationCreateWithURL((__bridge CFURLRef)url, CFSTR("public.png"), 1, NULL);
        if (out) { CGImageDestinationAddImage(out, image, NULL); ok = CGImageDestinationFinalize(out); CFRelease(out); }
        CGImageRelease(image);
    }
    if (bitmap) CGContextRelease(bitmap);
    CGColorSpaceRelease(space);
    CVPixelBufferUnlockBaseAddress(pb, kCVPixelBufferLock_ReadOnly);
    if (!ok) set_error(@"the PNG could not be written");
    atomic_store(state, ok ? 2 : -1);
}

static uint32_t window_of(CAMetalLayer* layer)
{
    NSView* view = [layer.delegate isKindOfClass:[NSView class]] ? (NSView*)layer.delegate : nil;
    return (uint32_t)view.window.windowNumber;
}

/* This frame's composite into a PNG (written off the main thread once the GPU is done). */
static void take_shot(id<MTLCommandBuffer> cmd, id<MTLTexture> ui, CAMetalLayer* uiLayer, NSURL* url, _Atomic int* state)
{
    CVPixelBufferRef pb = NULL;
    NSDictionary* attrs = @{ (id)kCVPixelBufferMetalCompatibilityKey : @YES, (id)kCVPixelBufferIOSurfacePropertiesKey : @{} };
    if (CVPixelBufferCreate(NULL, ui.width, ui.height, kCVPixelFormatType_32BGRA, (__bridge CFDictionaryRef)attrs, &pb) != kCVReturnSuccess) {
        set_error(@"no buffer for the screenshot");
        atomic_store(state, -1);
        return;
    }
    NSMutableArray* keep = [NSMutableArray array];
    id<MTLTexture> target = texture_of(pb, keep);
    if (!target) { CVPixelBufferRelease(pb); set_error(@"no texture for the screenshot"); atomic_store(state, -1); return; }
    encode_composite(cmd, ui, uiLayer, target, keep);
    [cmd addCompletedHandler:^(id<MTLCommandBuffer> done) {
        (void)keep;
        BOOL ok = done.status == MTLCommandBufferStatusCompleted;
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
            if (ok) write_png(pb, url, state);
            else { set_error(@"the frame failed on the GPU"); atomic_store(state, -1); }
            CVPixelBufferRelease(pb);
        });
    }];
}

/* GPUI's frame hook (vendor/gpui-pre-apple): every window frame, rendered and not yet committed. Main thread. */
void agpu_rec_frame_hook(void* command_buffer, void* texture, void* layer)
{
    if (!g_builtin && !g_shot_url[0] && !g_shot_url[1]) return;
    @autoreleasepool {
        id<MTLCommandBuffer> cmd = (__bridge id<MTLCommandBuffer>)command_buffer;
        id<MTLTexture> ui = (__bridge id<MTLTexture>)texture;
        CAMetalLayer* uiLayer = (__bridge CAMetalLayer*)layer;
        uint32_t window = window_of(uiLayer);
        if (!ensure_pipelines(cmd.device)) return;
        AgpuBuiltin* r = g_builtin;
        if (r && (!r.windowId || r.windowId == window) && atomic_load(&g_state) == REC_RECORDING) [r frame:cmd ui:ui layer:uiLayer];
        for (int slot = 0; slot < 2; slot++) {
            if (!g_shot_url[slot] || (g_shot_window[slot] && g_shot_window[slot] != window)) continue;
            NSURL* url = g_shot_url[slot];
            g_shot_url[slot] = nil;
            take_shot(cmd, ui, uiLayer, url, g_shot_state[slot]);
        }
    }
}

// ------------------------------------------------------------------------------- ScreenCaptureKit (the fallback)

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
    self.video.expectsMediaDataInRealTime = YES;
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

static int sck_start(uint32_t window_id, NSURL* url, int fps)
{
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
        snprintf(g_info, sizeof g_info, "%zux%zu @ %d fps, ScreenCaptureKit", width, height, fps);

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

static int sck_screenshot(uint32_t window_id, NSURL* url)
{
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

// ------------------------------------------------------------------------------------------------------- the API

/* 1 when this process may capture the screen (only the ScreenCaptureKit fallback needs it). Never prompts. */
int agpu_rec_permission(void) { return CGPreflightScreenCaptureAccess() ? 1 : 0; }
/* Asks macOS for the permission (its dialog). Only for a person's click with the fallback chosen. */
int agpu_rec_request_permission(void) { return CGRequestScreenCaptureAccess() ? 1 : 0; }
int agpu_rec_state(void) { return atomic_load(&g_state); }
unsigned long long agpu_rec_frames(void) { return atomic_load(&g_frames); }
unsigned long long agpu_rec_audio_frames(void) { return atomic_load(&g_audio_frames); }
const char* agpu_rec_error(void) { return g_error; }
/* "WxH @ fps, ..." of the running or last recording */
const char* agpu_rec_info(void) { return g_info; }
int agpu_rec_shot_state(void) { return atomic_load(&g_shot); }

/* Starts recording the window into an .mp4: built in (use_sck 0, main thread) or through ScreenCaptureKit. Returns 0
   when the start is under way (state goes to RECORDING, or back to IDLE with agpu_rec_error set). */
int agpu_rec_start(uint32_t window_id, const char* path, int fps, int use_sck)
{
    if (g_game_next) use_sck = 0;   /* the game alone is always taken from its own layer */
    int idle = REC_IDLE;
    if (!atomic_compare_exchange_strong(&g_state, &idle, REC_STARTING)) return -1;
    g_game_only = g_game_next;
    g_error[0] = 0;
    g_info[0] = 0;
    atomic_store(&g_frames, 0);
    atomic_store(&g_audio_frames, 0);
    NSURL* url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
    if (use_sck) return sck_start(window_id, url, fps);
    AgpuBuiltin* r = [AgpuBuiltin new];
    r.queue = dispatch_queue_create("agpu.recorder", DISPATCH_QUEUE_SERIAL);
    r.url = url;
    r.fps = fps > 0 ? fps : 60;
    r.windowId = window_id;
    r.pending = [NSMutableArray array];
    // the file is made now, at the size of GPUI's drawable (its view fills the content view), so the first frame
    // does not wait for it; without the window, at the first frame
    NSWindow* window = window_id && !g_game_only ? [NSApp windowWithWindowNumber:window_id] : nil;
    if (window) {
        CGFloat scale = window.backingScaleFactor > 0 ? window.backingScaleFactor : 2.0;
        NSSize size = window.contentView.bounds.size;
        if (![r openWithWidth:((size_t)(size.width * scale)) & ~(size_t)1 height:((size_t)(size.height * scale)) & ~(size_t)1]) {
            atomic_store(&g_state, REC_IDLE);
            return 0;
        }
        r.opened = YES;
    }
    g_builtin = r;
    atomic_store(&g_audio_target, (__bridge void*)r);
    sg_audio_set_tap(audio_tap, NULL);
    atomic_store(&g_state, REC_RECORDING);   // the file is made at the first frame
    return 0;
}

/* Stops and finishes the file; state returns to IDLE when it is written. */
void agpu_rec_stop(void)
{
    if (atomic_load(&g_state) != REC_RECORDING) return;
    AgpuBuiltin* builtin = g_builtin;   // a strong reference: finish clears g_builtin
    if (builtin) { [builtin finish]; return; }
    AgpuRecorder* r = g_recorder;
    if (r) [r.stream stopCaptureWithCompletionHandler:^(NSError* error) { (void)error; [r finish]; }];
}

/* A PNG of the window: built in (the next frame's composite, main thread) or through ScreenCaptureKit.
   agpu_rec_shot_state: 1 while it is being made, 2 saved, -1 failed. */
int agpu_rec_screenshot(uint32_t window_id, const char* path, int use_sck)
{
    if (atomic_load(&g_shot) == 1) return -1;
    atomic_store(&g_shot, 1);
    NSURL* url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
    if (use_sck) return sck_screenshot(window_id, url);
    g_shot_url[0] = url;
    g_shot_window[0] = window_id;
    return 0;
}

void agpu_rec_shot_clear(void) { atomic_store(&g_shot, 0); }

/* The project list's picture: a built-in screenshot with its own state (never ScreenCaptureKit, never a permission).
   Main thread. agpu_rec_thumb_state: 1 in progress, 2 saved, -1 failed; any thread may read it. */
int agpu_rec_thumbnail(uint32_t window_id, const char* path)
{
    if (atomic_load(&g_thumb) == 1) return -1;
    atomic_store(&g_thumb, 1);
    g_shot_url[1] = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
    g_shot_window[1] = window_id;
    return 0;
}
int agpu_rec_thumb_state(void) { return atomic_load(&g_thumb); }
void agpu_rec_thumb_clear(void) { atomic_store(&g_thumb, 0); }
