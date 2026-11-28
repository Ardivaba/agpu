/*
 * record_mf.h — the video recorder's encoder: an .mp4 (H.264 High + AAC-LC) written by a Media Foundation sink
 * writer. mfplat.dll / mfreadwrite.dll are loaded at runtime (Windows "N" editions ship without them: recording then
 * fails with a message, the DLL still loads). Every call is made on the one thread that opened the writer.
 */
#ifndef SGPU_RECORD_MF_H
#define SGPU_RECORD_MF_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <wchar.h>

typedef struct rec_mf rec_mf;

typedef struct rec_mf_desc {
    uint32_t width, height;   /* even */
    uint32_t fps;
    uint32_t video_kbps;
    uint32_t audio_kbps;      /* 96, 128, 160 or 192 */
    bool     audio;           /* add an AAC stream (48 kHz stereo, 16-bit PCM in) */
} rec_mf_desc;

/* Opens path for writing (fragmented MP4 when MF can, else plain MP4; the hardware encoder when MF has one, else
   software). NULL + err on failure. Initializes COM (MTA) and MF on the calling thread. */
rec_mf*     rec_mf_open(const wchar_t* path, const rec_mf_desc* desc, char* err, size_t err_cap);
const char* rec_mf_encoder(rec_mf* mf);      /* the H.264 encoder's name, "" when MF doesn't say */
bool        rec_mf_fragmented(rec_mf* mf);
/* A video sample holding one NV12 frame copied from src (Y rows of `pitch` bytes, then the UV rows), or NULL. */
void*       rec_mf_video_sample(rec_mf* mf, const uint8_t* src, uint32_t pitch);
/* Writes and releases a sample from rec_mf_video_sample. Times in 100 ns units. */
bool        rec_mf_write_video(rec_mf* mf, void* sample, int64_t time, int64_t duration);
void        rec_mf_release_sample(void* sample);
/* A new sample sharing the frame of `sample` (a repeated frame, for a constant frame rate), or NULL. */
void*       rec_mf_dup_sample(rec_mf* mf, void* sample);
/* Interleaved stereo 16-bit PCM at 48 kHz. */
bool        rec_mf_write_audio(rec_mf* mf, const int16_t* pcm, uint32_t frames, int64_t time);
/* Finalizes the file, rewrites it as a plain MP4 with its index first (faststart) and releases everything (also on
   failure). */
bool        rec_mf_close(rec_mf* mf, char* err, size_t err_cap);

#endif
