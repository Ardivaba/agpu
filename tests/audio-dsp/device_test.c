/*
 * tests/audio-dsp/device_test.c — the renderer inside a real device callback, in real time, for minutes.
 *
 *   device_test <dir> <seconds> [sources]
 *
 * 64 voice-slot loops (noise and tones) moving round the listener, each a simulated source: paths at 30 Hz,
 * reflection histograms (64 bins) at 15 Hz, the late reverb at 4 Hz, all posted from this thread (the game thread) at
 * 60 Hz, like the acoustics module does. The device is SGPU_AUDIO_BACKEND=null (miniaudio's null device) or the
 * system default fed exact zeros (SGPU_AUDIO_SILENT=1): nothing is heard either way. Every device callback is timed
 * (sg_audio_device_stats): callbacks over 80 % / 100 % of their period, callbacks the device waited for, the
 * device's overload notifications, and the callback thread's scheduling. Pass: all four counts 0, real-time thread.
 */
#include "../../src/audio/audio.h"
#include "../../src/audio/spatial_internal.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static void write_wav(const char* p, const float* x, int n)
{
    FILE* f = fopen(p, "wb");
    uint32_t data = (uint32_t)n * 4, v;
    uint16_t w;
    fwrite("RIFF", 1, 4, f); v = 36 + data; fwrite(&v, 4, 1, f); fwrite("WAVEfmt ", 1, 8, f); v = 16; fwrite(&v, 4, 1, f);
    w = 3; fwrite(&w, 2, 1, f); w = 1; fwrite(&w, 2, 1, f); v = 48000; fwrite(&v, 4, 1, f); v = 48000 * 4; fwrite(&v, 4, 1, f);
    w = 4; fwrite(&w, 2, 1, f); w = 32; fwrite(&w, 2, 1, f); fwrite("data", 1, 4, f); fwrite(&data, 4, 1, f);
    fwrite(x, 4, (size_t)n, f);
    fclose(f);
}

static double now_s(void)
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (double)t.tv_sec + (double)t.tv_nsec * 1e-9;
}

int main(int argc, char** argv)
{
    const char* dir = argc > 1 ? argv[1] : ".";
    const double seconds = argc > 2 ? atof(argv[2]) : 180.0;
    const int nsrc = argc > 3 ? atoi(argv[3]) : 64;
    char p[1024];
    /* sounds: 2 s of noise, a 2 s chord */
    float* x = malloc(sizeof(float) * 96000);
    uint32_t r = 12345;
    for (int i = 0; i < 96000; i++) { r = r * 1664525u + 1013904223u; x[i] = 0.2f * ((float)(r >> 8) / 16777216.0f - 0.5f); }
    snprintf(p, sizeof p, "%s/dev_noise.wav", dir);
    write_wav(p, x, 96000);
    for (int i = 0; i < 96000; i++) x[i] = 0.1f * (float)(sin(2 * 3.14159265 * 220 * i / 48000.0) + sin(2 * 3.14159265 * 331 * i / 48000.0));
    snprintf(p, sizeof p, "%s/dev_chord.wav", dir);
    write_wav(p, x, 96000);
    free(x);
    static const char* sounds[3] = { NULL, "dev_noise.wav", "dev_chord.wav" };
    sg_audio_desc d = { 0 };
    d.base_dir = dir;
    d.sounds = sounds;
    d.sound_count = 3;
    d.unit_size = 1.0f / 0.0254f;
    d.voices = 64;
    d.acoustics = 1;
    d.hrtf = 1;
    d.preload = 1;
    sg_audio* a = NULL;
    if (sg_audio_create(&d, &a) != SG_OK || !sg_audio_is_live(a)) { printf("no device\n"); return 2; }
    sg_spatial* sp = sg_audio_spatial(a);
    if (!sp) { printf("no renderer\n"); return 2; }
    static float hist[64 * 32];
    const float t60[8] = { 1.4f, 1.3f, 1.2f, 1.1f, 1.0f, 0.9f, 0.7f, 0.5f };
    const float fwd[3] = { 0, 0, -1 }, up[3] = { 0, 1, 0 }, zero[3] = { 0, 0, 0 };
    const double t_start = now_s();
    double next = t_start, report = t_start + 10.0;
    uint64_t frame = 0;
    printf("device test: %d sources, %.0f s, backend %s\n", nsrc, seconds, getenv("SGPU_AUDIO_BACKEND") ? getenv("SGPU_AUDIO_BACKEND") : "default");
    while (now_s() - t_start < seconds) {
        const double t = (double)frame / 60.0;
        sg_spatial_set_listener(sp, zero, fwd, up, zero);
        for (int i = 0; i < nsrc; i++) {
            const float ang = (float)(i * 0.7 + t * 0.3 * (1 + i % 5)), rad = 2.0f + (float)(i % 13);
            sg_event e = { 0 };
            e.type = SG_AUDIO_EVENT_LOOP;
            e.a = (uint32_t)(1 + i % 2) | ((uint32_t)i << SG_AUDIO_SLOT_SHIFT);
            e.b = ((uint32_t)(400 / 4) << SG_AUDIO_RANGE_SHIFT) | SG_AUDIO_ACOUSTIC;
            e.x = rad * sinf(ang);
            e.y = 0.3f;
            e.z = rad * cosf(ang);
            e.w = 0.3f;
            sg_audio_event(a, &e);
            if ((frame + (uint64_t)i) % 2 == 0) {
                sg_spatial_path q[6] = { { 0 } };
                q[0].kind = 0; q[0].length_m = rad;
                for (int b = 0; b < 8; b++) q[0].gain[b] = 0.6f;
                q[1].kind = 1; q[1].length_m = rad + 3.0f; q[1].dir[0] = 1;
                for (int b = 0; b < 8; b++) q[1].gain[b] = 0.3f;
                for (int k = 2; k < 6; k++) {
                    q[k].kind = 2; q[k].length_m = rad + 2.0f * k; q[k].dir[k % 3] = 1;
                    for (int b = 0; b < 8; b++) q[k].gain[b] = 0.5f;
                }
                sg_spatial_set_paths(sp, (uint32_t)i, 0, q, 6);
            }
            if ((frame + (uint64_t)i) % 4 == 0) {
                for (int j = 0; j < 64; j++)
                    for (int b = 0; b < 8; b++) {
                        float e0 = 0.002f * expf(-(float)j * 0.005f * 13.8f / t60[b]) * (1.0f + 0.1f * sinf((float)(t + j)));
                        float* h = &hist[(j * 8 + b) * 4];
                        h[0] = e0; h[1] = 0.2f * e0; h[2] = 0.0f; h[3] = 0.3f * e0;
                    }
                float late[8];
                for (int b = 0; b < 8; b++) late[b] = 0.01f;
                sg_spatial_set_reflections(sp, (uint32_t)i, 0, hist, 64, 0.005f, late, t);
            }
        }
        if (frame % 15 == 0) sg_spatial_set_reverb(sp, t60, NULL, 0.05f);
        sg_audio_update(a, 1.0 / 60.0);
        frame++;
        next += 1.0 / 60.0;
        double wait = next - now_s();
        if (wait > 0) { struct timespec ts = { 0, (long)(wait * 1e9) }; nanosleep(&ts, NULL); }
        if (now_s() >= report) {
            sg_audio_device_stats st;
            sg_audio_device_stats_get(a, &st);
            printf("  %5.0f s: %llu callbacks of %.2f ms, avg %.3f ms, max %.3f ms; over 80 %% %u, over 100 %% %u, late %u, "
                   "overloads %u; renderer %.0f us avg / %.0f us max per block, %u sources, %u convolved (limit %u)\n",
                   now_s() - t_start, (unsigned long long)st.callbacks, st.period_ms, st.avg_ms, st.max_ms, st.over80, st.over100,
                   st.late, st.overloads, st.spatial_block_us_avg, st.spatial_block_us_max, st.spatial_sources,
                   st.spatial_conv_sources, st.spatial_conv_limit);
            fflush(stdout);
            report += 10.0;
        }
    }
    sg_audio_device_stats st;
    sg_audio_device_stats_get(a, &st);
    sg_audio_destroy(a);
    printf("backend %s, callback thread %s (time constraint: computation %.2f ms of %.2f ms)\n", st.backend,
           st.realtime == 2 ? "real-time (time-constraint)" : st.realtime == 1 ? "real-time (SCHED_FIFO/RR)" : "NORMAL priority",
           st.rt_computation_ms, st.rt_constraint_ms);
    printf("%llu callbacks, %.1f s of audio; avg %.3f ms, max %.3f ms of a %.2f ms period; over 80 %%: %u, over 100 %%: %u, "
           "late: %u, device overloads: %u\n",
           (unsigned long long)st.callbacks, (double)st.frames / 48000.0, st.avg_ms, st.max_ms, st.period_ms, st.over80, st.over100,
           st.late, st.overloads);
    /* "late" is a device's verdict only where the hardware drives the callback (Core Audio); miniaudio's null device
       paces itself with a sleeping timer, which oversleeps under load and then catches up: there it is reported, not
       judged */
    const int hw = strcmp(st.backend, "Null") != 0;
    const int ok = st.over80 == 0 && st.over100 == 0 && (!hw || st.late == 0) && st.overloads == 0 && st.realtime >= 1;
    printf(ok ? "PASS\n" : "FAIL\n");
    return ok ? 0 : 1;
}
