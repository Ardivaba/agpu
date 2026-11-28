/*
 * record_avf.m — the video recorder's encoder on macOS: the interface of record_mf.h (Media Foundation on Windows)
 * on AVFoundation. An .mp4 with H.264 (VideoToolbox: the hardware encoder on Apple Silicon) and AAC-LC 48 kHz stereo,
 * written by an AVAssetWriter; the index is moved to the front when the file is finished (faststart). Also the
 * recorder's badge text (recorder.c overlay_render), drawn with CoreText where Windows uses GDI.
 * Every rec_mf_* call is made on the one thread that opened the writer (recorder.c's worker).
 */
#if defined(__APPLE__)

#import <AVFoundation/AVFoundation.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreText/CoreText.h>
#import <CoreVideo/CoreVideo.h>
#import <Foundation/Foundation.h>

#include "record_mf.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

struct rec_mf {
    void* writer;     /* AVAssetWriter, AVAssetWriterInput x2, AVAssetWriterInputPixelBufferAdaptor (retained bridges) */
    void* video;
    void* audio;
    void* adaptor;
    uint32_t width, height;
    bool started;
    CMAudioFormatDescriptionRef pcm_format;
};

static void set_err(char* err, size_t cap, NSString* what, NSError* e)
{
    if (!err || !cap) return;
    snprintf(err, cap, "%s%s%s", what.UTF8String, e ? ": " : "", e ? e.localizedDescription.UTF8String : "");
}

static NSString* path_string(const wchar_t* path)
{
    /* wchar_t is UTF-32 here */
    return [[NSString alloc] initWithBytes:path length:wcslen(path) * sizeof(wchar_t) encoding:NSUTF32LittleEndianStringEncoding];
}

rec_mf* rec_mf_open(const wchar_t* path, const rec_mf_desc* d, char* err, size_t err_cap)
{
    @autoreleasepool {
        NSString* p = path_string(path);
        if (!p) { set_err(err, err_cap, @"bad file name", nil); return NULL; }
        NSURL* url = [NSURL fileURLWithPath:p];
        [[NSFileManager defaultManager] createDirectoryAtURL:url.URLByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];
        [[NSFileManager defaultManager] removeItemAtURL:url error:nil];
        NSError* e = nil;
        AVAssetWriter* writer = [[AVAssetWriter alloc] initWithURL:url fileType:AVFileTypeMPEG4 error:&e];
        if (!writer) { set_err(err, err_cap, @"can't create the video file", e); return NULL; }
        writer.shouldOptimizeForNetworkUse = YES;   /* the index first: plays while it downloads */

        NSDictionary* compression = @{
            AVVideoAverageBitRateKey: @((NSUInteger)d->video_kbps * 1000),
            AVVideoExpectedSourceFrameRateKey: @(d->fps),
            AVVideoMaxKeyFrameIntervalKey: @(d->fps * 2),
            AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
            AVVideoAllowFrameReorderingKey: @NO,
        };
        NSDictionary* video_settings = @{
            AVVideoCodecKey: AVVideoCodecTypeH264,
            AVVideoWidthKey: @(d->width), AVVideoHeightKey: @(d->height),
            AVVideoCompressionPropertiesKey: compression,
            AVVideoColorPropertiesKey: @{
                AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
            },
        };
        AVAssetWriterInput* video = [[AVAssetWriterInput alloc] initWithMediaType:AVMediaTypeVideo outputSettings:video_settings];
        video.expectsMediaDataInRealTime = YES;
        NSDictionary* buffer_attrs = @{
            (id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange),
            (id)kCVPixelBufferWidthKey: @(d->width), (id)kCVPixelBufferHeightKey: @(d->height),
        };
        AVAssetWriterInputPixelBufferAdaptor* adaptor =
            [[AVAssetWriterInputPixelBufferAdaptor alloc] initWithAssetWriterInput:video sourcePixelBufferAttributes:buffer_attrs];
        if (![writer canAddInput:video]) { set_err(err, err_cap, @"the H.264 encoder refused this size or rate", nil); return NULL; }
        [writer addInput:video];

        AVAssetWriterInput* audio = nil;
        CMAudioFormatDescriptionRef pcm_format = NULL;
        if (d->audio) {
            AudioChannelLayout layout = { .mChannelLayoutTag = kAudioChannelLayoutTag_Stereo };
            NSDictionary* audio_settings = @{
                AVFormatIDKey: @(kAudioFormatMPEG4AAC), AVSampleRateKey: @48000, AVNumberOfChannelsKey: @2,
                AVEncoderBitRateKey: @((NSUInteger)d->audio_kbps * 1000),
                AVChannelLayoutKey: [NSData dataWithBytes:&layout length:sizeof layout],
            };
            audio = [[AVAssetWriterInput alloc] initWithMediaType:AVMediaTypeAudio outputSettings:audio_settings];
            audio.expectsMediaDataInRealTime = YES;
            if ([writer canAddInput:audio]) [writer addInput:audio]; else audio = nil;
            AudioStreamBasicDescription asbd = {
                .mSampleRate = 48000, .mFormatID = kAudioFormatLinearPCM,
                .mFormatFlags = kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked,
                .mBytesPerPacket = 4, .mFramesPerPacket = 1, .mBytesPerFrame = 4, .mChannelsPerFrame = 2, .mBitsPerChannel = 16,
            };
            CMAudioFormatDescriptionCreate(kCFAllocatorDefault, &asbd, sizeof layout, &layout, 0, NULL, NULL, &pcm_format);
        }
        if (![writer startWriting]) {
            set_err(err, err_cap, @"can't start writing the video", writer.error);
            if (pcm_format) CFRelease(pcm_format);
            return NULL;
        }
        rec_mf* mf = calloc(1, sizeof *mf);
        mf->writer = (__bridge_retained void*)writer;
        mf->video = (__bridge_retained void*)video;
        mf->adaptor = (__bridge_retained void*)adaptor;
        mf->audio = audio ? (__bridge_retained void*)audio : NULL;
        mf->pcm_format = pcm_format;
        mf->width = d->width;
        mf->height = d->height;
        return mf;
    }
}

const char* rec_mf_encoder(rec_mf* mf) { (void)mf; return "VideoToolbox H.264"; }
bool rec_mf_fragmented(rec_mf* mf) { (void)mf; return false; }

void* rec_mf_video_sample(rec_mf* mf, const uint8_t* src, uint32_t pitch)
{
    AVAssetWriterInputPixelBufferAdaptor* adaptor = (__bridge AVAssetWriterInputPixelBufferAdaptor*)mf->adaptor;
    CVPixelBufferRef pb = NULL;
    if (adaptor.pixelBufferPool) CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, adaptor.pixelBufferPool, &pb);
    if (!pb) {
        NSDictionary* attrs = @{ (id)kCVPixelBufferIOSurfacePropertiesKey: @{} };
        if (CVPixelBufferCreate(kCFAllocatorDefault, mf->width, mf->height, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
                                (__bridge CFDictionaryRef)attrs, &pb) != kCVReturnSuccess) return NULL;
    }
    CVPixelBufferLockBaseAddress(pb, 0);
    uint8_t* y = CVPixelBufferGetBaseAddressOfPlane(pb, 0);
    size_t ys = CVPixelBufferGetBytesPerRowOfPlane(pb, 0);
    uint8_t* uv = CVPixelBufferGetBaseAddressOfPlane(pb, 1);
    size_t uvs = CVPixelBufferGetBytesPerRowOfPlane(pb, 1);
    for (uint32_t row = 0; row < mf->height; row++) memcpy(y + row * ys, src + (size_t)row * pitch, mf->width);
    const uint8_t* src_uv = src + (size_t)mf->height * pitch;
    for (uint32_t row = 0; row < mf->height / 2; row++) memcpy(uv + row * uvs, src_uv + (size_t)row * pitch, mf->width);
    CVPixelBufferUnlockBaseAddress(pb, 0);
    return pb;
}

void rec_mf_release_sample(void* sample) { if (sample) CVPixelBufferRelease((CVPixelBufferRef)sample); }

void* rec_mf_dup_sample(rec_mf* mf, void* sample)
{
    (void)mf;
    return sample ? CVPixelBufferRetain((CVPixelBufferRef)sample) : NULL;
}

/* the encoder takes samples when it is ready for them; it catches up within a few milliseconds */
static bool wait_ready(AVAssetWriterInput* in)
{
    for (int i = 0; i < 2000 && !in.readyForMoreMediaData; i++) usleep(1000);
    return in.readyForMoreMediaData;
}

static void start_session(rec_mf* mf)
{
    if (mf->started) return;
    [(__bridge AVAssetWriter*)mf->writer startSessionAtSourceTime:kCMTimeZero];
    mf->started = true;
}

bool rec_mf_write_video(rec_mf* mf, void* sample, int64_t time, int64_t duration)
{
    (void)duration;
    @autoreleasepool {
        AVAssetWriter* writer = (__bridge AVAssetWriter*)mf->writer;
        AVAssetWriterInput* video = (__bridge AVAssetWriterInput*)mf->video;
        AVAssetWriterInputPixelBufferAdaptor* adaptor = (__bridge AVAssetWriterInputPixelBufferAdaptor*)mf->adaptor;
        bool ok = false;
        if (sample && writer.status == AVAssetWriterStatusWriting) {
            start_session(mf);
            if (wait_ready(video)) ok = [adaptor appendPixelBuffer:(CVPixelBufferRef)sample withPresentationTime:CMTimeMake(time, 10000000)];
        }
        rec_mf_release_sample(sample);
        return ok;
    }
}

bool rec_mf_write_audio(rec_mf* mf, const int16_t* pcm, uint32_t frames, int64_t time)
{
    if (!mf->audio || !mf->pcm_format || !frames) return true;
    @autoreleasepool {
        AVAssetWriter* writer = (__bridge AVAssetWriter*)mf->writer;
        AVAssetWriterInput* audio = (__bridge AVAssetWriterInput*)mf->audio;
        if (writer.status != AVAssetWriterStatusWriting) return false;
        start_session(mf);
        size_t bytes = (size_t)frames * 4;
        CMBlockBufferRef block = NULL;
        if (CMBlockBufferCreateWithMemoryBlock(kCFAllocatorDefault, NULL, bytes, kCFAllocatorDefault, NULL, 0, bytes, kCMBlockBufferAssureMemoryNowFlag, &block) != noErr)
            return false;
        CMBlockBufferReplaceDataBytes(pcm, block, 0, bytes);
        CMSampleBufferRef sb = NULL;
        /* 48 kHz: 100 ns units convert exactly (x 3 / 625) */
        CMTime pts = CMTimeMake(time * 3 / 625, 48000);
        OSStatus st = CMAudioSampleBufferCreateReadyWithPacketDescriptions(kCFAllocatorDefault, block, mf->pcm_format, frames, pts, NULL, &sb);
        CFRelease(block);
        if (st != noErr || !sb) return false;
        bool ok = wait_ready(audio) && [audio appendSampleBuffer:sb];
        CFRelease(sb);
        return ok;
    }
}

bool rec_mf_close(rec_mf* mf, char* err, size_t err_cap)
{
    if (!mf) return false;
    bool ok = false;
    @autoreleasepool {
        AVAssetWriter* writer = (__bridge_transfer AVAssetWriter*)mf->writer;
        AVAssetWriterInput* video = (__bridge_transfer AVAssetWriterInput*)mf->video;
        AVAssetWriterInput* audio = mf->audio ? (__bridge_transfer AVAssetWriterInput*)mf->audio : nil;
        AVAssetWriterInputPixelBufferAdaptor* adaptor = (__bridge_transfer AVAssetWriterInputPixelBufferAdaptor*)mf->adaptor;
        (void)adaptor;
        if (writer.status == AVAssetWriterStatusWriting && mf->started) {
            [video markAsFinished];
            [audio markAsFinished];
            dispatch_semaphore_t done = dispatch_semaphore_create(0);
            [writer finishWritingWithCompletionHandler:^{ dispatch_semaphore_signal(done); }];
            dispatch_semaphore_wait(done, DISPATCH_TIME_FOREVER);
            ok = writer.status == AVAssetWriterStatusCompleted;
            if (!ok) set_err(err, err_cap, @"the video file didn't finish", writer.error);
        } else {
            set_err(err, err_cap, mf->started ? @"the video encoder failed" : @"nothing was recorded", writer.error);
            [writer cancelWriting];
        }
    }
    if (mf->pcm_format) CFRelease(mf->pcm_format);
    free(mf);
    return ok;
}

/* ------------------------------------------------------------------ the badge (recorder.c overlay_render)
 * A dark rounded-less box with a coloured dot (shape 1) or pause bars (shape 2) and white text, as 0xAARRGGBB pixels,
 * row 0 at the top. "prefix\x1fpath": the whole line is shortened in its middle when it doesn't fit. */
bool rec_badge_render(const char* text, uint32_t dot, int shape, uint32_t view_w, uint32_t view_h, uint32_t max_w, uint32_t max_h,
                      uint32_t** out_pix, uint32_t* out_w, uint32_t* out_h)
{
    @autoreleasepool {
        int px = (int)(view_h / 45u);
        if (px < 14) px = 14;
        if (px > 30) px = 30;
        NSString* line = [[NSString stringWithUTF8String:text] stringByReplacingOccurrencesOfString:@"\x1f" withString:@""];
        if (!line) return false;
        CTFontRef font = CTFontCreateUIFontForLanguage(kCTFontUIFontEmphasizedSystem, px, NULL);
        CGColorRef white = CGColorCreateGenericRGB(0.94, 0.94, 0.94, 1);
        NSDictionary* attrs = @{ (id)kCTFontAttributeName: (__bridge id)font, (id)kCTForegroundColorAttributeName: (__bridge id)white };
        CFAttributedStringRef as = CFAttributedStringCreate(NULL, (__bridge CFStringRef)line, (__bridge CFDictionaryRef)attrs);
        CTLineRef full = CTLineCreateWithAttributedString(as);
        int pad = px * 2 / 3, dot_d = dot ? px * 2 / 3 : 0, gap = dot ? px / 2 : 0, bh = px * 2;
        int limit = (int)view_w - 2 * px;
        if (limit > (int)max_w) limit = (int)max_w;
        double text_w = CTLineGetTypographicBounds(full, NULL, NULL, NULL);
        int bw = pad + dot_d + gap + (int)ceil(text_w) + pad;
        if (bw > limit) bw = limit;
        bool ok = bw >= 8 && bh <= (int)max_h && limit >= 8;
        uint32_t* pix = ok ? calloc((size_t)bw * bh, 4) : NULL;
        if (pix) {
            CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
            CGContextRef cg = CGBitmapContextCreate(pix, bw, bh, 8, (size_t)bw * 4, cs, kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little);
            CGColorSpaceRelease(cs);
            if (cg) {
                CGContextSetRGBFillColor(cg, 0x16 / 255.0, 0x16 / 255.0, 0x16 / 255.0, 1);
                CGContextFillRect(cg, CGRectMake(0, 0, bw, bh));
                if (dot) {
                    CGContextSetRGBFillColor(cg, ((dot >> 16) & 255) / 255.0, ((dot >> 8) & 255) / 255.0, (dot & 255) / 255.0, 1);
                    CGFloat cx = pad + dot_d * 0.5, cy = bh * 0.5, rad = dot_d * 0.5;
                    if (shape == 2) {
                        CGFloat bar = rad * 0.66;
                        CGContextFillRect(cg, CGRectMake(cx - rad, cy - rad * 0.9, bar, rad * 1.8));
                        CGContextFillRect(cg, CGRectMake(cx + rad - bar, cy - rad * 0.9, bar, rad * 1.8));
                    } else CGContextFillEllipseInRect(cg, CGRectMake(cx - rad, cy - rad, dot_d, dot_d));
                }
                double room = bw - pad - (pad + dot_d + gap);
                CTLineRef shown = full;
                CTLineRef dots = NULL, cut = NULL;
                if (text_w > room) {
                    CFAttributedStringRef ell = CFAttributedStringCreate(NULL, CFSTR("…"), (__bridge CFDictionaryRef)attrs);
                    dots = CTLineCreateWithAttributedString(ell);
                    CFRelease(ell);
                    cut = CTLineCreateTruncatedLine(full, room, kCTLineTruncationMiddle, dots);
                    if (cut) shown = cut;
                }
                CGFloat ascent = 0, descent = 0;
                CTLineGetTypographicBounds(shown, &ascent, &descent, NULL);
                CGContextSetTextPosition(cg, pad + dot_d + gap, (bh - (ascent + descent)) * 0.5 + descent);
                CTLineDraw(shown, cg);
                if (cut) CFRelease(cut);
                if (dots) CFRelease(dots);
                CGContextRelease(cg);
                for (int i = 0; i < bw * bh; i++) pix[i] |= 0xFF000000u;
            } else { free(pix); pix = NULL; }
        }
        CFRelease(full);
        CFRelease(as);
        CGColorRelease(white);
        CFRelease(font);
        if (!pix) return false;
        *out_pix = pix;
        *out_w = (uint32_t)bw;
        *out_h = (uint32_t)bh;
        return true;
    }
}

#endif
