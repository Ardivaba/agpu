/*
 * tests/audio-dsp/integration_test.c — the renderer through sg_audio (audio.c + miniaudio), capture only, no device.
 *
 *   slot_clicks   a voice slot's one-shot of a 2 ms click, every second: every one is heard, on the legacy path and
 *                 through the renderer (the legacy strip lost the first period of every shot after the first)
 *   flood         an ambience loop (300 Hz) while 8 one-shots start every frame (~200 footsteps at once, as the
 *                 animation playground's crowd): the loop must stay audible all the way (it once went silent after 3.5 s)
 *   flyby         a looping 1 kHz tone on a voice slot passing at 20 m/s, 3 m aside, records at 60 Hz:
 *                 measured pitch vs c / (c + v_r), approaching and receding, through the whole engine path
 */
#include "../../src/audio/audio.h"
#include "../../src/audio/spatial_internal.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int g_fail = 0;
#define CHECK(cond, ...) do { if (cond) printf("  ok    "); else { printf("  FAIL  "); g_fail++; } printf(__VA_ARGS__); printf("\n"); } while (0)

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

static float* read_capture(const char* p, long* frames)
{
    FILE* f = fopen(p, "rb");
    if (!f) { *frames = 0; return NULL; }
    fseek(f, 0, SEEK_END);
    long n = (ftell(f) - 44) / 8;
    fseek(f, 44, SEEK_SET);
    float* x = malloc((size_t)n * 8);
    *frames = (long)fread(x, 8, (size_t)n, f);
    fclose(f);
    return x;
}

static int g_speakers = 0;
static sg_audio* open_audio(const char* dir, const char* cap, int acoustics)
{
    static const char* sounds[4] = { NULL, "click.wav", "tone1k.wav", "tone300.wav" };
    sg_audio_desc d = { 0 };
    d.base_dir = dir;
    d.sounds = sounds;
    d.sound_count = 4;
    d.unit_size = 1.0f / 0.0254f;   /* positions in metres */
    d.capture_path = cap;
    d.voices = 8;
    d.acoustics = acoustics;
    d.hrtf = 1;
    d.speakers = g_speakers;
    sg_audio* a = NULL;
    if (sg_audio_create(&d, &a) != SG_OK) { printf("sg_audio_create failed\n"); exit(2); }
    return a;
}

static void test_slot_clicks(const char* dir)
{
    printf("slot_clicks\n");
    for (int ac = 0; ac < 2; ac++) {
        char cap[1024];
        snprintf(cap, sizeof cap, "%s/slot_clicks_%s.wav", dir, ac ? "renderer" : "legacy");
        sg_audio* a = open_audio(dir, cap, ac);
        for (int f = 0; f < 60 * 5; f++) {
            if (f % 60 == 10) {
                sg_event e = { 0 };
                e.type = SG_EVENT_SOUND;
                e.a = 1u;
                e.b = SG_AUDIO_SLOT | ((uint32_t)(40 / 4) << SG_AUDIO_RANGE_SHIFT);
                e.z = 2.0f;
                e.w = 1.0f;
                sg_audio_event(a, &e);
            }
            sg_audio_update(a, 1.0 / 60);
        }
        sg_audio_destroy(a);
        long n;
        float* x = read_capture(cap, &n);
        int heard = 0;
        float first = 0, last = 0;
        for (int s = 0; s < 5; s++) {
            float pk = 0;
            for (long i = s * 48000L; i < (s + 1) * 48000L && i < n; i++) pk = fmaxf(pk, fmaxf(fabsf(x[i * 2]), fabsf(x[i * 2 + 1])));
            heard += pk > 0.05f;
            if (s == 0) first = pk;
            last = pk;
        }
        CHECK(heard == 5, "%s: %d of 5 clicks heard (first peak %.3f, last %.3f)", ac ? "renderer" : "legacy", heard, first, last);
        free(x);
    }
}

static double freq_zc(const float* x, long a, long b)
{
    double first = -1, last = -1;
    int count = 0;
    for (long i = a + 1; i < b; i++) {
        float y0 = x[(i - 1) * 2] + x[(i - 1) * 2 + 1], y1 = x[i * 2] + x[i * 2 + 1];
        if (y0 < 0 && y1 >= 0) {
            double t = (double)(i - 1) + y0 / (y0 - y1);
            if (first < 0) first = t; else count++;
            last = t;
        }
    }
    return count > 0 ? count * 48000.0 / (last - first) : 0.0;
}

static void test_flyby(const char* dir)
{
    printf("flyby (whole engine path: a voice-slot loop, records at 60 Hz)\n");
    char cap[1024];
    snprintf(cap, sizeof cap, "%s/flyby_engine.wav", dir);
    sg_audio* a = open_audio(dir, cap, 1);
    const float v = 20.0f, c = SG_SPATIAL_SPEED;
    const int frames = 60 * 8;
    for (int f = 0; f < frames; f++) {
        const double t = f / 60.0;
        sg_event e = { 0 };
        e.type = SG_AUDIO_EVENT_LOOP;
        e.a = 2u | (1u << SG_AUDIO_SLOT_SHIFT);
        e.b = (uint32_t)(1000 / 4) << SG_AUDIO_RANGE_SHIFT;
        e.x = 3.0f;
        e.z = (float)(80.0 - v * t);
        e.w = 1.0f;
        sg_audio_event(a, &e);
        sg_audio_update(a, 1.0 / 60);
    }
    sg_audio_destroy(a);
    long n;
    float* x = read_capture(cap, &n);
    for (int k = 0; k < 2; k++) {
        const double tc = k ? 7.0 : 1.5;
        /* what is heard at tc left the source at te = tc - d(te) / c; its radial speed then */
        double te = tc;
        for (int it = 0; it < 20; it++) { double z = 80.0 - v * te; te = tc - sqrt(9.0 + z * z) / c - 320.0 / 48000.0; }
        const double z = 80.0 - v * te, d = sqrt(9.0 + z * z), vr = -v * z / d;
        const double want = 1000.0 * c / (c + vr);
        const double got = freq_zc(x, (long)((tc - 0.2) * 48000), (long)((tc + 0.2) * 48000));
        CHECK(fabs(got - want) / want < 0.002, "%s: %.2f Hz, c / (c + v_r) gives %.2f Hz (%+.3f %%)", k ? "receding" : "approaching",
              got, want, 100.0 * (got - want) / want);
    }
    free(x);
}

/* 5.1 through the engine: a positional loop at the left rear lands on SL; a flat one-shot on the front pair */
static void test_speakers(const char* dir)
{
    printf("speakers (5.1 capture through sg_audio)\n");
    char cap[1024];
    snprintf(cap, sizeof cap, "%s/speakers51.wav", dir);
    g_speakers = 6;
    sg_audio* a = open_audio(dir, cap, 1);
    g_speakers = 0;
    for (int f = 0; f < 60; f++) {
        sg_event e = { 0 };
        e.type = SG_AUDIO_EVENT_LOOP;
        e.a = 2u | (1u << SG_AUDIO_SLOT_SHIFT);
        e.b = (uint32_t)(1000 / 4) << SG_AUDIO_RANGE_SHIFT;
        e.x = -3.0f * sinf(110.0f * 3.14159265f / 180.0f);
        e.z = 3.0f * cosf(110.0f * 3.14159265f / 180.0f);
        e.w = 1.0f;
        sg_audio_event(a, &e);
        if (f == 70) { }
        sg_audio_update(a, 1.0 / 60);
    }
    sg_event fl = { 0 };
    fl.type = SG_EVENT_SOUND;
    fl.a = 2u;
    fl.b = SG_AUDIO_FLAT;
    fl.w = 1.0f;
    sg_audio_event(a, &fl);
    sg_event stop = { 0 };
    stop.type = SG_AUDIO_EVENT_STOP;
    stop.a = 1;
    stop.w = 0.01f;
    sg_audio_event(a, &stop);
    for (int f = 0; f < 30; f++) sg_audio_update(a, 1.0 / 60);
    sg_audio_destroy(a);
    FILE* fp = fopen(cap, "rb");
    fseek(fp, 0, SEEK_END);
    long n = (ftell(fp) - 44) / 24;
    fseek(fp, 44, SEEK_SET);
    float* x = malloc((size_t)n * 24);
    n = (long)fread(x, 24, (size_t)n, fp);
    fclose(fp);
    double e1[6] = { 0 }, e2[6] = { 0 };
    for (long i = 24000; i < 48000 && i < n; i++) for (int c = 0; c < 6; c++) e1[c] += (double)x[i * 6 + c] * x[i * 6 + c];
    for (long i = 63000; i < 72000 && i < n; i++) for (int c = 0; c < 6; c++) e2[c] += (double)x[i * 6 + c] * x[i * 6 + c];
    double t1 = 0, t2 = 0;
    for (int c = 0; c < 6; c++) { t1 += e1[c]; t2 += e2[c]; }
    CHECK(n >= 72000 && e1[4] / t1 > 0.95, "a loop at 110 degrees left: %.0f %% of its energy on SL (FL %.0f %%, SR %.0f %%)", 100 * e1[4] / t1,
          100 * e1[0] / t1, 100 * e1[5] / t1);
    CHECK((e2[0] + e2[1]) / t2 > 0.999, "a flat one-shot: %.2f %% on the front pair", 100 * (e2[0] + e2[1]) / t2);
    free(x);
}

static double goertzel(const float* x, long a, long b, double f)
{
    double w = 2.0 * 3.14159265358979 * f / 48000.0, c = 2.0 * cos(w), s1 = 0, s2 = 0;
    for (long i = a; i < b; i++) { double s0 = (x[i * 2] + x[i * 2 + 1]) + c * s1 - s2; s2 = s1; s1 = s0; }
    double p = s1 * s1 + s2 * s2 - c * s1 * s2;
    return sqrt(p > 0 ? p : 0) / (double)(b - a);
}

static void test_flood(const char* dir)
{
    printf("flood (8 one-shots a frame for 8 s under an ambience loop)\n");
    for (int ac = 0; ac < 2; ac++) {
        char cap[1024];
        snprintf(cap, sizeof cap, "%s/flood_%s.wav", dir, ac ? "renderer" : "legacy");
        sg_audio* a = open_audio(dir, cap, ac);
        uint32_t rng = 12345;
        for (int f = 0; f < 60 * 8; f++) {
            sg_event l = { 0 };
            l.type = SG_AUDIO_EVENT_LOOP;
            l.a = 3u | (1u << SG_AUDIO_SLOT_SHIFT);
            l.b = (uint32_t)(1000 / 4) << SG_AUDIO_RANGE_SHIFT;
            l.z = 2.0f;
            l.w = 0.5f;
            sg_audio_event(a, &l);
            for (int k = 0; k < 8; k++) {
                sg_event e = { 0 };
                e.type = SG_EVENT_SOUND;
                e.a = 2u;
                e.b = (uint32_t)(60 / 4) << SG_AUDIO_RANGE_SHIFT;
                rng = rng * 1664525u + 1013904223u; e.x = (float)((rng >> 8) % 2000) / 100.0f - 10.0f;
                rng = rng * 1664525u + 1013904223u; e.z = (float)((rng >> 8) % 2000) / 100.0f - 10.0f;
                e.w = 0.3f;
                sg_audio_event(a, &e);
            }
            sg_audio_update(a, 1.0 / 60);
        }
        sg_audio_destroy(a);
        long n;
        float* x = read_capture(cap, &n);
        double first = 0, worst = 1e9;
        int nan = 0;
        for (long i = 0; i < n * 2; i++) nan += x[i] != x[i];
        for (int s = 1; s < 8; s++) {
            double g = goertzel(x, s * 48000L, (s + 1) * 48000L < n ? (s + 1) * 48000L : n, 300.0);
            if (s == 1) first = g;
            if (g < worst) worst = g;
        }
        CHECK(!nan && worst > first * 0.25, "%s: ambience at 300 Hz, second 1 %.4f, weakest second %.4f, NaN samples %d", ac ? "renderer" : "legacy", first, worst, nan);
        free(x);
    }
}

int main(int argc, char** argv)
{
    const char* dir = argc > 1 ? argv[1] : ".";
    char p[1024];
    float* s = calloc(4800, sizeof(float));
    s[96] = 0.7f;
    snprintf(p, sizeof p, "%s/click.wav", dir);
    write_wav(p, s, 4800);
    free(s);
    float* t = malloc(sizeof(float) * 48000);
    for (int i = 0; i < 48000; i++) t[i] = 0.5f * (float)sin(2.0 * 3.14159265358979 * 1000.0 * i / 48000.0);
    snprintf(p, sizeof p, "%s/tone1k.wav", dir);
    write_wav(p, t, 48000);
    for (int i = 0; i < 48000; i++) t[i] = 0.5f * (float)sin(2.0 * 3.14159265358979 * 300.0 * i / 48000.0);
    snprintf(p, sizeof p, "%s/tone300.wav", dir);
    write_wav(p, t, 48000);
    free(t);
    if (argc > 2 && !strcmp(argv[2], "flood")) { test_flood(dir); return g_fail ? 1 : 0; }
    test_slot_clicks(dir);
    test_flyby(dir);
    test_speakers(dir);
    test_flood(dir);
    printf(g_fail ? "%d FAILED\n" : "all passed\n", g_fail);
    return g_fail ? 1 : 0;
}
