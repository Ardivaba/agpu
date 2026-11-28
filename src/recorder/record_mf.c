/* record_mf.c — Media Foundation sink writer for the video recorder. See record_mf.h. */
#if defined(_WIN32) && !defined(__EMSCRIPTEN__)

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#define COBJMACROS
#include <windows.h>
#include <initguid.h>   /* the MF GUIDs below are defined in this file (no mfuuid.lib) */
#include <mfapi.h>
#include <mfidl.h>
#include <mferror.h>
#include <mfreadwrite.h>
#include <mftransform.h>
#include <codecapi.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "record_mf.h"

/* ICodecAPI properties the H.264 encoder takes as SetInputMediaType encoding parameters */
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wmissing-braces"
static const GUID k_rate_control = { STATIC_CODECAPI_AVEncCommonRateControlMode };
static const GUID k_mean_bitrate = { STATIC_CODECAPI_AVEncCommonMeanBitRate };
static const GUID k_gop_size     = { STATIC_CODECAPI_AVEncMPVGOPSize };
static const GUID k_quality_speed = { STATIC_CODECAPI_AVEncCommonQualityVsSpeed };
#pragma GCC diagnostic pop

typedef HRESULT (WINAPI *pfn_MFStartup)(ULONG, DWORD);
typedef HRESULT (WINAPI *pfn_MFShutdown)(void);
typedef HRESULT (WINAPI *pfn_MFCreateAttributes)(IMFAttributes**, UINT32);
typedef HRESULT (WINAPI *pfn_MFCreateMediaType)(IMFMediaType**);
typedef HRESULT (WINAPI *pfn_MFCreateSample)(IMFSample**);
typedef HRESULT (WINAPI *pfn_MFCreateMemoryBuffer)(DWORD, IMFMediaBuffer**);
typedef HRESULT (WINAPI *pfn_MFCreateSinkWriterFromURL)(LPCWSTR, IMFByteStream*, IMFAttributes*, IMFSinkWriter**);
typedef HRESULT (WINAPI *pfn_MFCreateSourceReaderFromURL)(LPCWSTR, IMFAttributes*, IMFSourceReader**);

static struct {
    bool                          loaded, ok;
    pfn_MFStartup                 Startup;
    pfn_MFShutdown                Shutdown;
    pfn_MFCreateAttributes        CreateAttributes;
    pfn_MFCreateMediaType         CreateMediaType;
    pfn_MFCreateSample            CreateSample;
    pfn_MFCreateMemoryBuffer      CreateMemoryBuffer;
    pfn_MFCreateSinkWriterFromURL CreateSinkWriterFromURL;
    pfn_MFCreateSourceReaderFromURL CreateSourceReaderFromURL;
} mf;

struct rec_mf {
    IMFSinkWriter* writer;
    DWORD          video, audio;
    bool           has_audio, fragmented, com;
    uint32_t       width, height;
    char           encoder[128];
    wchar_t        path[1024];
};

static bool mf_load(void)
{
    if (mf.loaded) return mf.ok;
    mf.loaded = true;
    HMODULE plat = LoadLibraryW(L"mfplat.dll");
    HMODULE rw = LoadLibraryW(L"mfreadwrite.dll");
    if (!plat || !rw) return false;
#define GET(lib, name) (mf.name = (pfn_MF##name)(void*)GetProcAddress(lib, "MF" #name)) != NULL
    mf.ok = GET(plat, Startup) && GET(plat, Shutdown) && GET(plat, CreateAttributes) && GET(plat, CreateMediaType) &&
            GET(plat, CreateSample) && GET(plat, CreateMemoryBuffer) && GET(rw, CreateSinkWriterFromURL);
    mf.CreateSourceReaderFromURL = (pfn_MFCreateSourceReaderFromURL)(void*)GetProcAddress(rw, "MFCreateSourceReaderFromURL");
#undef GET
    return mf.ok;
}

static void set_err(char* err, size_t cap, const char* what, HRESULT hr)
{
    if (err && cap) snprintf(err, cap, "%s (0x%08lX)", what, (unsigned long)hr);
}

static UINT64 pack2(uint32_t hi, uint32_t lo) { return ((UINT64)hi << 32) | lo; }

/* colour description shared by the NV12 input and the H.264 output (written into the stream's VUI) */
static void set_color(IMFMediaType* t)
{
    IMFMediaType_SetUINT32(t, &MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709);
    IMFMediaType_SetUINT32(t, &MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235);
    IMFMediaType_SetUINT32(t, &MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709);
    IMFMediaType_SetUINT32(t, &MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709);
}

static HRESULT video_types(rec_mf* m, const rec_mf_desc* d, IMFMediaType** out_type, IMFMediaType** in_type)
{
    IMFMediaType *o = NULL, *i = NULL;
    HRESULT hr = mf.CreateMediaType(&o);
    if (SUCCEEDED(hr)) hr = mf.CreateMediaType(&i);
    if (FAILED(hr)) { if (o) IMFMediaType_Release(o); return hr; }
    IMFMediaType_SetGUID(o, &MF_MT_MAJOR_TYPE, &MFMediaType_Video);
    IMFMediaType_SetGUID(o, &MF_MT_SUBTYPE, &MFVideoFormat_H264);
    IMFMediaType_SetUINT32(o, &MF_MT_AVG_BITRATE, d->video_kbps * 1000u);
    IMFMediaType_SetUINT32(o, &MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    IMFMediaType_SetUINT64(o, &MF_MT_FRAME_SIZE, pack2(m->width, m->height));
    IMFMediaType_SetUINT64(o, &MF_MT_FRAME_RATE, pack2(d->fps, 1));
    IMFMediaType_SetUINT64(o, &MF_MT_PIXEL_ASPECT_RATIO, pack2(1, 1));
    IMFMediaType_SetUINT32(o, &MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High);
    set_color(o);

    IMFMediaType_SetGUID(i, &MF_MT_MAJOR_TYPE, &MFMediaType_Video);
    IMFMediaType_SetGUID(i, &MF_MT_SUBTYPE, &MFVideoFormat_NV12);
    IMFMediaType_SetUINT32(i, &MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    IMFMediaType_SetUINT64(i, &MF_MT_FRAME_SIZE, pack2(m->width, m->height));
    IMFMediaType_SetUINT64(i, &MF_MT_FRAME_RATE, pack2(d->fps, 1));
    IMFMediaType_SetUINT64(i, &MF_MT_PIXEL_ASPECT_RATIO, pack2(1, 1));
    IMFMediaType_SetUINT32(i, &MF_MT_DEFAULT_STRIDE, m->width);
    IMFMediaType_SetUINT32(i, &MF_MT_ALL_SAMPLES_INDEPENDENT, TRUE);
    set_color(i);
    *out_type = o;
    *in_type = i;
    return S_OK;
}

static HRESULT audio_types(const rec_mf_desc* d, IMFMediaType** out_type, IMFMediaType** in_type)
{
    IMFMediaType *o = NULL, *i = NULL;
    HRESULT hr = mf.CreateMediaType(&o);
    if (SUCCEEDED(hr)) hr = mf.CreateMediaType(&i);
    if (FAILED(hr)) { if (o) IMFMediaType_Release(o); return hr; }
    uint32_t kbps = d->audio_kbps;
    uint32_t bytes = kbps <= 96 ? 12000 : kbps <= 128 ? 16000 : kbps <= 160 ? 20000 : 24000;   /* the AAC encoder's rates */
    IMFMediaType_SetGUID(o, &MF_MT_MAJOR_TYPE, &MFMediaType_Audio);
    IMFMediaType_SetGUID(o, &MF_MT_SUBTYPE, &MFAudioFormat_AAC);
    IMFMediaType_SetUINT32(o, &MF_MT_AUDIO_BITS_PER_SAMPLE, 16);
    IMFMediaType_SetUINT32(o, &MF_MT_AUDIO_SAMPLES_PER_SECOND, 48000);
    IMFMediaType_SetUINT32(o, &MF_MT_AUDIO_NUM_CHANNELS, 2);
    IMFMediaType_SetUINT32(o, &MF_MT_AUDIO_AVG_BYTES_PER_SECOND, bytes);
    IMFMediaType_SetUINT32(o, &MF_MT_AAC_PAYLOAD_TYPE, 0);

    IMFMediaType_SetGUID(i, &MF_MT_MAJOR_TYPE, &MFMediaType_Audio);
    IMFMediaType_SetGUID(i, &MF_MT_SUBTYPE, &MFAudioFormat_PCM);
    IMFMediaType_SetUINT32(i, &MF_MT_AUDIO_BITS_PER_SAMPLE, 16);
    IMFMediaType_SetUINT32(i, &MF_MT_AUDIO_SAMPLES_PER_SECOND, 48000);
    IMFMediaType_SetUINT32(i, &MF_MT_AUDIO_NUM_CHANNELS, 2);
    IMFMediaType_SetUINT32(i, &MF_MT_AUDIO_BLOCK_ALIGNMENT, 4);
    IMFMediaType_SetUINT32(i, &MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 48000 * 4);
    *out_type = o;
    *in_type = i;
    return S_OK;
}

/* the name of the H.264 encoder the writer loaded (hardware MFTs carry a friendly name / hardware URL) */
static void find_encoder_name(rec_mf* m)
{
    IMFSinkWriterEx* ex = NULL;
    if (FAILED(IMFSinkWriter_QueryInterface(m->writer, &IID_IMFSinkWriterEx, (void**)&ex)) || !ex) return;
    for (DWORD k = 0; k < 8; k++) {
        GUID cat;
        IMFTransform* t = NULL;
        if (FAILED(IMFSinkWriterEx_GetTransformForStream(ex, m->video, k, &cat, &t)) || !t) break;
        if (IsEqualGUID(&cat, &MFT_CATEGORY_VIDEO_ENCODER)) {
            IMFAttributes* a = NULL;
            wchar_t name[128] = { 0 };
            bool hw = false;
            if (SUCCEEDED(IMFTransform_GetAttributes(t, &a)) && a) {
                UINT32 len = 0;
                if (FAILED(IMFAttributes_GetString(a, &MFT_FRIENDLY_NAME_Attribute, name, 128, &len))) name[0] = 0;
                UINT32 ulen = 0;
                hw = SUCCEEDED(IMFAttributes_GetStringLength(a, &MFT_ENUM_HARDWARE_URL_Attribute, &ulen));
                IMFAttributes_Release(a);
            }
            if (name[0]) WideCharToMultiByte(CP_UTF8, 0, name, -1, m->encoder, sizeof m->encoder, NULL, NULL);
            else snprintf(m->encoder, sizeof m->encoder, "%s", hw ? "hardware H.264 encoder" : "Microsoft H.264 encoder (software)");
        }
        IMFTransform_Release(t);
    }
    IMFSinkWriterEx_Release(ex);
}

static HRESULT try_open(rec_mf* m, const wchar_t* path, const rec_mf_desc* d, bool fragmented, bool hardware, const char** what)
{
    IMFAttributes* attr = NULL;
    HRESULT hr = mf.CreateAttributes(&attr, 4);
    *what = "MFCreateAttributes failed";
    if (FAILED(hr)) return hr;
    IMFAttributes_SetUINT32(attr, &MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, hardware ? TRUE : FALSE);
    IMFAttributes_SetGUID(attr, &MF_TRANSCODE_CONTAINERTYPE, fragmented ? &MFTranscodeContainerType_FMPEG4 : &MFTranscodeContainerType_MPEG4);
    *what = "can't create the MP4 writer";
    hr = mf.CreateSinkWriterFromURL(path, NULL, attr, &m->writer);
    IMFAttributes_Release(attr);
    if (FAILED(hr)) return hr;

    IMFMediaType *vo = NULL, *vi = NULL, *ao = NULL, *ai = NULL;
    *what = "no H.264 encoder for this size";
    hr = video_types(m, d, &vo, &vi);
    if (SUCCEEDED(hr)) hr = IMFSinkWriter_AddStream(m->writer, vo, &m->video);
    IMFAttributes* enc = NULL;
    if (SUCCEEDED(hr) && SUCCEEDED(mf.CreateAttributes(&enc, 4))) {
        /* unconstrained VBR around the mean bitrate (constant quality where the picture is still), 2 s GOP */
        IMFAttributes_SetUINT32(enc, &k_rate_control, eAVEncCommonRateControlMode_UnconstrainedVBR);
        IMFAttributes_SetUINT32(enc, &k_mean_bitrate, d->video_kbps * 1000u);
        IMFAttributes_SetUINT32(enc, &k_gop_size, d->fps * 2u);
        IMFAttributes_SetUINT32(enc, &k_quality_speed, 50);
    }
    if (SUCCEEDED(hr)) hr = IMFSinkWriter_SetInputMediaType(m->writer, m->video, vi, enc);
    if (enc) IMFAttributes_Release(enc);
    if (vo) IMFMediaType_Release(vo);
    if (vi) IMFMediaType_Release(vi);
    if (SUCCEEDED(hr) && d->audio) {
        *what = "no AAC encoder";
        HRESULT ah = audio_types(d, &ao, &ai);
        if (SUCCEEDED(ah)) ah = IMFSinkWriter_AddStream(m->writer, ao, &m->audio);
        if (SUCCEEDED(ah)) ah = IMFSinkWriter_SetInputMediaType(m->writer, m->audio, ai, NULL);
        if (ao) IMFMediaType_Release(ao);
        if (ai) IMFMediaType_Release(ai);
        m->has_audio = SUCCEEDED(ah);
        hr = ah;
    }
    if (SUCCEEDED(hr)) {
        *what = "the MP4 writer didn't start";
        hr = IMFSinkWriter_BeginWriting(m->writer);
    }
    if (FAILED(hr)) {
        IMFSinkWriter_Release(m->writer);
        m->writer = NULL;
        m->has_audio = false;
        DeleteFileW(path);
    }
    return hr;
}

rec_mf* rec_mf_open(const wchar_t* path, const rec_mf_desc* d, char* err, size_t err_cap)
{
    if (err && err_cap) err[0] = 0;
    if (!mf_load()) { if (err) snprintf(err, err_cap, "Media Foundation is not installed (Windows N: add the Media Feature Pack)"); return NULL; }
    rec_mf* m = calloc(1, sizeof *m);
    if (!m) return NULL;
    m->width = d->width & ~1u;
    m->height = d->height & ~1u;
    HRESULT hr = CoInitializeEx(NULL, COINIT_MULTITHREADED);
    m->com = SUCCEEDED(hr);
    hr = mf.Startup(MF_VERSION, MFSTARTUP_NOSOCKET);
    if (FAILED(hr)) {
        set_err(err, err_cap, "MFStartup failed", hr);
        if (m->com) CoUninitialize();
        free(m);
        return NULL;
    }
    /* fragmented MP4 first (a crash leaves a playable file), hardware encoder first */
    static const bool frag[4] = { true, true, false, false }, hw[4] = { true, false, true, false };
    const char* what = "";
    rec_mf_desc dd = *d;
    for (int pass = 0; pass < 2 && !m->writer; pass++) {
        if (pass == 1) { if (!dd.audio) break; dd.audio = false; }   /* no AAC encoder: video only */
        for (int k = 0; k < 4; k++) {
            hr = try_open(m, path, &dd, frag[k], hw[k], &what);
            if (SUCCEEDED(hr)) { m->fragmented = frag[k]; break; }
        }
    }
    if (!m->writer) {
        set_err(err, err_cap, what, hr);
        mf.Shutdown();
        if (m->com) CoUninitialize();
        free(m);
        return NULL;
    }
    find_encoder_name(m);
    _snwprintf(m->path, 1023, L"%ls", path);
    return m;
}

const char* rec_mf_encoder(rec_mf* m) { return m ? m->encoder : ""; }
bool rec_mf_fragmented(rec_mf* m) { return m && m->fragmented; }

void* rec_mf_video_sample(rec_mf* m, const uint8_t* src, uint32_t pitch)
{
    DWORD bytes = m->width * m->height * 3u / 2u;
    IMFMediaBuffer* buf = NULL;
    IMFSample* s = NULL;
    if (FAILED(mf.CreateMemoryBuffer(bytes, &buf))) return NULL;
    BYTE* p = NULL;
    if (FAILED(IMFMediaBuffer_Lock(buf, &p, NULL, NULL))) { IMFMediaBuffer_Release(buf); return NULL; }
    uint32_t rows = m->height + m->height / 2u;   /* Y rows, then UV rows: same pitch */
    if (pitch == m->width) memcpy(p, src, bytes);
    else for (uint32_t y = 0; y < rows; y++) memcpy(p + (size_t)y * m->width, src + (size_t)y * pitch, m->width);
    IMFMediaBuffer_Unlock(buf);
    IMFMediaBuffer_SetCurrentLength(buf, bytes);
    if (FAILED(mf.CreateSample(&s))) { IMFMediaBuffer_Release(buf); return NULL; }
    IMFSample_AddBuffer(s, buf);
    IMFMediaBuffer_Release(buf);
    return s;
}

void* rec_mf_dup_sample(rec_mf* m, void* sample)
{
    (void)m;
    IMFMediaBuffer* buf = NULL;
    IMFSample* s = NULL;
    if (!sample || FAILED(IMFSample_GetBufferByIndex((IMFSample*)sample, 0, &buf)) || !buf) return NULL;
    if (SUCCEEDED(mf.CreateSample(&s))) IMFSample_AddBuffer(s, buf);   /* the same pixels, never written to again */
    IMFMediaBuffer_Release(buf);
    return s;
}

void rec_mf_release_sample(void* sample)
{
    if (sample) IMFSample_Release((IMFSample*)sample);
}

bool rec_mf_write_video(rec_mf* m, void* sample, int64_t time, int64_t duration)
{
    IMFSample* s = (IMFSample*)sample;
    if (!s) return false;
    IMFSample_SetSampleTime(s, time);
    IMFSample_SetSampleDuration(s, duration);
    HRESULT hr = IMFSinkWriter_WriteSample(m->writer, m->video, s);
    IMFSample_Release(s);
    return SUCCEEDED(hr);
}

bool rec_mf_write_audio(rec_mf* m, const int16_t* pcm, uint32_t frames, int64_t time)
{
    if (!m->has_audio || !frames) return true;
    DWORD bytes = frames * 4u;
    IMFMediaBuffer* buf = NULL;
    IMFSample* s = NULL;
    if (FAILED(mf.CreateMemoryBuffer(bytes, &buf))) return false;
    BYTE* p = NULL;
    if (FAILED(IMFMediaBuffer_Lock(buf, &p, NULL, NULL))) { IMFMediaBuffer_Release(buf); return false; }
    memcpy(p, pcm, bytes);
    IMFMediaBuffer_Unlock(buf);
    IMFMediaBuffer_SetCurrentLength(buf, bytes);
    bool ok = SUCCEEDED(mf.CreateSample(&s));
    if (ok) {
        IMFSample_AddBuffer(s, buf);
        IMFSample_SetSampleTime(s, time);
        IMFSample_SetSampleDuration(s, (int64_t)frames * 10000000 / 48000);
        ok = SUCCEEDED(IMFSinkWriter_WriteSample(m->writer, m->audio, s));
        IMFSample_Release(s);
    }
    IMFMediaBuffer_Release(buf);
    return ok;
}

/* A copy of an H.264 sample with every unit behind a four-byte start code, and nothing said about where the units
   lie: the MP4 writer then finds them itself. (The reader hands out three- and four-byte start codes mixed, with a
   table of unit lengths the writer trusts and gets wrong.) Keeps the sample's times and key-frame mark. */
static IMFSample* even_start_codes(IMFSample* in)
{
    IMFMediaBuffer *src = NULL, *dst = NULL;
    IMFSample* made = NULL;
    BYTE *p = NULL, *q = NULL;
    DWORD len = 0;
    if (FAILED(IMFSample_ConvertToContiguousBuffer(in, &src)) || !src) return NULL;
    if (FAILED(IMFMediaBuffer_Lock(src, &p, NULL, &len))) { IMFMediaBuffer_Release(src); return NULL; }
    DWORD cap = len + len / 3u + 16u, n = 0, i = 0;
    if (SUCCEEDED(mf.CreateMemoryBuffer(cap, &dst)) && SUCCEEDED(IMFMediaBuffer_Lock(dst, &q, NULL, NULL))) {
        while (i + 3u <= len && !(p[i] == 0 && p[i + 1] == 0 && p[i + 2] == 1)) i++;
        while (i + 3u <= len) {
            DWORD begin = i + 3u, end = begin;
            while (end + 3u <= len && !(p[end] == 0 && p[end + 1] == 0 && p[end + 2] == 1)) end++;
            DWORD next = end + 3u <= len ? end : len, stop = next;
            if (next < len && stop > begin && p[stop - 1] == 0) stop--;
            DWORD size = stop - begin;
            if (size && n + 4u + size <= cap) {
                q[n] = 0; q[n + 1] = 0; q[n + 2] = 0; q[n + 3] = 1;
                memcpy(q + n + 4u, p + begin, size);
                n += 4u + size;
            }
            i = next;
        }
        IMFMediaBuffer_Unlock(dst);
        IMFMediaBuffer_SetCurrentLength(dst, n);
        if (n && SUCCEEDED(mf.CreateSample(&made))) {
            LONGLONG t = 0;
            DWORD flags = 0;
            UINT32 key = 0;
            UINT64 decode = 0;
            if (SUCCEEDED(IMFSample_GetUINT32(in, &MFSampleExtension_CleanPoint, &key))) IMFSample_SetUINT32(made, &MFSampleExtension_CleanPoint, key);
            if (SUCCEEDED(IMFSample_GetUINT64(in, &MFSampleExtension_DecodeTimestamp, &decode))) IMFSample_SetUINT64(made, &MFSampleExtension_DecodeTimestamp, decode);
            IMFSample_AddBuffer(made, dst);
            if (SUCCEEDED(IMFSample_GetSampleTime(in, &t))) IMFSample_SetSampleTime(made, t);
            if (SUCCEEDED(IMFSample_GetSampleDuration(in, &t))) IMFSample_SetSampleDuration(made, t);
            if (SUCCEEDED(IMFSample_GetSampleFlags(in, &flags))) IMFSample_SetSampleFlags(made, flags);
        }
    }
    if (dst) IMFMediaBuffer_Release(dst);
    IMFMediaBuffer_Unlock(src);
    IMFMediaBuffer_Release(src);
    return made;
}

/* Rewrites a finished recording as a plain MP4 with its index first (it starts playing before it has all arrived,
   and every player and site takes it), copying the encoded samples (nothing is encoded again). The recording itself is written
   fragmented so that a crash leaves a playable file; this runs once it is whole. False leaves the file as it was. */
static uint64_t be(const uint8_t* p, int bytes)
{
    uint64_t v = 0;
    for (int k = 0; k < bytes; k++) v = (v << 8) | p[k];
    return v;
}

static void put_be(uint8_t* p, int bytes, uint64_t v)
{
    for (int k = bytes - 1; k >= 0; k--) { p[k] = (uint8_t)v; v >>= 8; }
}

/* adds `by` to every chunk offset in the boxes of [p, p + size): false when a 32-bit offset would not hold it */
static bool shift_offsets(uint8_t* p, uint64_t size, uint64_t by)
{
    uint64_t at = 0;
    while (at + 8 <= size) {
        uint64_t len = be(p + at, 4), head = 8;
        const uint8_t* type = p + at + 4;
        if (len == 1 && at + 16 <= size) { len = be(p + at + 8, 8); head = 16; }
        if (len < head || at + len > size) return false;
        uint8_t* body = p + at + head;
        if (!memcmp(type, "stco", 4) || !memcmp(type, "co64", 4)) {
            int wide = type[0] == 'c' ? 8 : 4;
            if (len < head + 8) return false;
            uint64_t count = be(body + 4, 4);
            if (head + 8 + count * (uint64_t)wide > len) return false;
            for (uint64_t k = 0; k < count; k++) {
                uint8_t* entry = body + 8 + k * (uint64_t)wide;
                uint64_t moved = be(entry, wide) + by;
                if (wide == 4 && moved > 0xffffffffull) return false;
                put_be(entry, wide, moved);
            }
        } else if (!memcmp(type, "trak", 4) || !memcmp(type, "mdia", 4) || !memcmp(type, "minf", 4) || !memcmp(type, "stbl", 4)) {
            if (!shift_offsets(body, len - head, by)) return false;
        }
        at += len;
    }
    return true;
}

/* Copies the MP4 `from` to `to` with its index (moov) ahead of its samples (mdat), every chunk offset moved by the
   index's size. False (and no `to`) when the file is not a plain MP4 with the index at its end. */
static bool index_first(const wchar_t* from, const wchar_t* to)
{
    FILE* in = _wfopen(from, L"rb");
    if (!in) return false;
    FILE* out = NULL;
    uint8_t* moov = NULL;
    uint8_t* chunk = NULL;
    uint64_t at = 0, data = 0, index = 0, index_size = 0, whole = 0;
    bool seen_data = false, ok = false;
    _fseeki64(in, 0, SEEK_END);
    whole = (uint64_t)_ftelli64(in);
    while (at + 8 <= whole) {
        uint8_t h[16];
        _fseeki64(in, (long long)at, SEEK_SET);
        if (fread(h, 1, 8, in) != 8) break;
        uint64_t len = be(h, 4);
        if (len == 1) { if (fread(h + 8, 1, 8, in) != 8) break; len = be(h + 8, 8); }
        else if (len == 0) len = whole - at;
        if (len < 8 || at + len > whole) break;
        if (!memcmp(h + 4, "mdat", 4) && !seen_data) { seen_data = true; data = at; }
        if (!memcmp(h + 4, "moov", 4)) { index = at; index_size = len; }
        at += len;
    }
    if (seen_data && index_size && index > data && index + index_size == whole && index_size < (1ull << 31)) {
        moov = malloc((size_t)index_size);
        chunk = malloc(1u << 20);
        _fseeki64(in, (long long)index, SEEK_SET);
        if (moov && chunk && fread(moov, 1, (size_t)index_size, in) == index_size && shift_offsets(moov + 8, index_size - 8, index_size))
            out = _wfopen(to, L"wb");
    }
    if (out) {
        ok = true;
        _fseeki64(in, 0, SEEK_SET);
        for (int part = 0; part < 3 && ok; part++) {
            if (part == 1) { ok = fwrite(moov, 1, (size_t)index_size, out) == index_size; continue; }
            uint64_t left = part == 0 ? data : index - data;
            while (left && ok) {
                size_t want = left < (1u << 20) ? (size_t)left : (1u << 20);
                ok = fread(chunk, 1, want, in) == want && fwrite(chunk, 1, want, out) == want;
                left -= want;
            }
        }
        if (fclose(out) != 0) ok = false;
        if (!ok) DeleteFileW(to);
    }
    free(moov);
    free(chunk);
    fclose(in);
    return ok;
}

static bool faststart(const wchar_t* path)
{
    if (!mf.CreateSourceReaderFromURL) return false;
    wchar_t tmp[1100];
    _snwprintf(tmp, 1099, L"%ls.faststart.mp4", path);
    tmp[1099] = 0;
    IMFSourceReader* rd = NULL;
    IMFSinkWriter* wr = NULL;
    IMFAttributes* attr = NULL;
    if (FAILED(mf.CreateSourceReaderFromURL(path, NULL, &rd)) || !rd) return false;
    HRESULT hr = mf.CreateAttributes(&attr, 2);
    if (SUCCEEDED(hr)) {
        IMFAttributes_SetGUID(attr, &MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4);
        IMFAttributes_SetUINT32(attr, &MF_SINK_WRITER_DISABLE_THROTTLING, TRUE);
        hr = mf.CreateSinkWriterFromURL(tmp, NULL, attr, &wr);
        IMFAttributes_Release(attr);
    }
    DWORD to[4] = { 0 }, streams = 0, ended = 0;
    bool h264[4] = { false };
    for (DWORD k = 0; SUCCEEDED(hr) && k < 4; k++) {
        IMFMediaType* t = NULL;
        if (FAILED(IMFSourceReader_GetNativeMediaType(rd, k, 0, &t)) || !t) break;
        GUID kind;
        h264[k] = SUCCEEDED(IMFMediaType_GetGUID(t, &MF_MT_SUBTYPE, &kind)) && IsEqualGUID(&kind, &MFVideoFormat_H264);
        hr = IMFSinkWriter_AddStream(wr, t, &to[k]);
        if (SUCCEEDED(hr)) hr = IMFSinkWriter_SetInputMediaType(wr, to[k], t, NULL);
        if (SUCCEEDED(hr)) hr = IMFSourceReader_SetCurrentMediaType(rd, k, NULL, t);
        if (SUCCEEDED(hr)) hr = IMFSourceReader_SetStreamSelection(rd, k, TRUE);
        IMFMediaType_Release(t);
        streams++;
    }
    bool ok = SUCCEEDED(hr) && streams > 0 && SUCCEEDED(IMFSinkWriter_BeginWriting(wr));
    while (ok && ended < streams) {
        DWORD stream = 0, flags = 0;
        LONGLONG time = 0;
        IMFSample* sample = NULL;
        if (FAILED(IMFSourceReader_ReadSample(rd, (DWORD)MF_SOURCE_READER_ANY_STREAM, 0, &stream, &flags, &time, &sample))) { ok = false; break; }
        if (sample) {
            if (stream < 4 && h264[stream]) {
                IMFSample* plain = even_start_codes(sample);
                ok = plain && SUCCEEDED(IMFSinkWriter_WriteSample(wr, to[stream], plain));
                if (plain) IMFSample_Release(plain);
            } else if (stream < 4) ok = SUCCEEDED(IMFSinkWriter_WriteSample(wr, to[stream], sample));
            IMFSample_Release(sample);
        }
        if (flags & MF_SOURCE_READERF_ERROR) ok = false;
        if (flags & MF_SOURCE_READERF_ENDOFSTREAM) ended++;
    }
    if (wr) {
        if (ok) ok = SUCCEEDED(IMFSinkWriter_Finalize(wr));
        IMFSinkWriter_Release(wr);
    }
    IMFSourceReader_Release(rd);
    wchar_t led[1100];
    _snwprintf(led, 1099, L"%ls.index.mp4", path);
    led[1099] = 0;
    if (ok) ok = index_first(tmp, led);
    if (ok) ok = MoveFileExW(led, path, MOVEFILE_REPLACE_EXISTING) != 0;
    if (!ok) DeleteFileW(led);
    DeleteFileW(tmp);
    return ok;
}

bool rec_mf_close(rec_mf* m, char* err, size_t err_cap)
{
    if (!m) return false;
    bool ok = true;
    if (m->writer) {
        HRESULT hr = IMFSinkWriter_Finalize(m->writer);
        if (FAILED(hr)) { ok = false; set_err(err, err_cap, "finalizing the MP4 failed", hr); }
        IMFSinkWriter_Release(m->writer);
        if (ok) faststart(m->path);
    }
    mf.Shutdown();
    if (m->com) CoUninitialize();
    free(m);
    return ok;
}

#endif
