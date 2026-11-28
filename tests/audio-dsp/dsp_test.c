/*
 * tests/audio-dsp/dsp_test.c — offline renders of the spatial renderer (src/audio/spatial.c) with analytic checks.
 * No device, no miniaudio: the renderer is driven directly, synchronously (deterministic). Run: node run.mjs
 *
 *   fft          rfft / irfft against a direct DFT
 *   rt60         late reverb: T60 per band set, measured back by Schroeder backward integration (T20 fit) per octave
 *   ir_rt60      IR synthesis + convolution + FDN from an exponentially decaying histogram: T60 measured back
 *   ir_level     the early IR's energy equals the histogram's energy (per band)
 *   doppler      a 1 kHz tone on a source approaching / receding at 20 m/s: measured f vs f c / (c -+ v)
 *   binaural     source at 90 degrees left: ITD from interaural cross-correlation, ILD broadband and high band
 *   clicks       IRs, gains and directions changing while a 500 Hz tone plays: no broadband transient
 *   determinism  two renders are bit-identical
 *   cpu          microseconds per 256-frame block at 1 / 16 / 64 sources, everything on
 * Writes WAVs of the renders to the out directory given as argv[1] (listening and audio-lab's harness).
 */
#include "../../src/audio/spatial_internal.h"
#include "../../src/audio/dsp.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define FS 48000
#define PI 3.14159265358979323846

static int g_fail = 0;
static const char* g_out = ".";

#define CHECK(cond, ...) do { if (cond) { printf("  ok    "); } else { printf("  FAIL  "); g_fail++; } printf(__VA_ARGS__); printf("\n"); } while (0)

static void wav_write(const char* name, const float* x, int frames, int ch)
{
    char path[1024];
    snprintf(path, sizeof path, "%s/%s", g_out, name);
    FILE* f = fopen(path, "wb");
    if (!f) return;
    uint32_t data = (uint32_t)frames * ch * 4, v;
    uint16_t w;
    fwrite("RIFF", 1, 4, f); v = 36 + data; fwrite(&v, 4, 1, f); fwrite("WAVEfmt ", 1, 8, f);
    v = 16; fwrite(&v, 4, 1, f); w = 3; fwrite(&w, 2, 1, f); w = (uint16_t)ch; fwrite(&w, 2, 1, f);
    v = FS; fwrite(&v, 4, 1, f); v = FS * ch * 4; fwrite(&v, 4, 1, f); w = (uint16_t)(ch * 4); fwrite(&w, 2, 1, f);
    w = 32; fwrite(&w, 2, 1, f); fwrite("data", 1, 4, f); fwrite(&data, 4, 1, f);
    fwrite(x, 4, (size_t)frames * ch, f);
    fclose(f);
}

/* ------------------------------------------------------------------ a little harness round the renderer */

typedef struct rig {
    sg_spatial* sp;
    double      now;
    float*      in[SG_SPATIAL_SOURCES];
} rig;

static int g_uniform = 0, g_speakers = 0;   /* rig options: uniform partitions only; 5.1 output */
static void rig_init(rig* r, int hrtf, float ir_s)
{
    memset(r, 0, sizeof *r);
    sg_spatial_config c = { .hrtf = hrtf, .ir_seconds = ir_s, .synchronous = 1, .fixed_budget = 1, .no_tail_level = g_uniform,
                            .speakers = g_speakers };
    r->sp = sg_spatial_create(&c);
    if (!r->sp) { printf("renderer creation failed\n"); exit(2); }
    for (int i = 0; i < SG_SPATIAL_SOURCES; i++) r->in[i] = NULL;
}

static void rig_free(rig* r)
{
    sg_spatial_destroy(r->sp);
    for (int i = 0; i < SG_SPATIAL_SOURCES; i++) free(r->in[i]);
}

/* render `frames` frames (in steps of `step` with sg_spatial_update between them, like game frames); src[i] = mono
   signal of source i (or NULL), read from offset at */
static int rig_ch(void) { return g_speakers == 6 ? 6 : 2; }
static void rig_render(rig* r, float* const* src, int at, int frames, int step, float* out)
{
    static float buf[SG_SPATIAL_SOURCES][2 * 4096];
    const float* ptr[SG_SPATIAL_SOURCES];
    for (int done = 0; done < frames; done += step) {
        int n = frames - done < step ? frames - done : step;
        for (int i = 0; i < SG_SPATIAL_SOURCES; i++) {
            ptr[i] = NULL;
            if (!src[i]) continue;
            for (int k = 0; k < n; k++) buf[i][k * 2] = buf[i][k * 2 + 1] = src[i][at + done + k];
            ptr[i] = buf[i];
        }
        sg_spatial_process(r->sp, ptr, (uint32_t)n, out + (size_t)done * rig_ch(), NULL);
        r->now += (double)n / FS;
        sg_spatial_update(r->sp, r->now);
    }
}

/* ------------------------------------------------------------------ analysis */

/* octave band-pass: three cascaded RBJ band-pass biquads at the band centre (Q = 1.41), causal and short-ringing
   like the filters of a sound level meter, so a loud early part does not leak over the tail (an FFT mask would) */
static void band_filter(const float* x, int n, int b, float* y)
{
    const double f0 = b == 0 ? 62.5 : dsp_band_centre(b), w = 2 * PI * f0 / FS, al = sin(w) / (2 * 1.41), c = cos(w);
    const double b0 = al / (1 + al), b2 = -al / (1 + al), a1 = -2 * c / (1 + al), a2 = (1 - al) / (1 + al);
    memcpy(y, x, sizeof(float) * (size_t)n);
    for (int s = 0; s < 3; s++) {
        double z1 = 0, z2 = 0;
        for (int i = 0; i < n; i++) {
            double in = y[i], out = b0 * in + z1;
            z1 = -a1 * out + z2;
            z2 = b2 * in - a2 * out;
            y[i] = (float)out;
        }
    }
}

/* Schroeder backward integration (Schroeder 1965) and a least-squares line through -5 .. -25 dB (T20, ISO 3382-1) */
static float schroeder_t60(const float* x, int n)
{
    double* e = malloc(sizeof(double) * (size_t)n);
    double acc = 0.0;
    for (int i = n - 1; i >= 0; i--) { acc += (double)x[i] * x[i]; e[i] = acc; }
    const double e0 = e[0];
    double sx = 0, sy = 0, sxx = 0, sxy = 0;
    int cnt = 0;
    for (int i = 0; i < n; i++) {
        double db = 10.0 * log10(e[i] / e0 + 1e-30);
        if (db > -5.0 || db < -25.0) continue;
        double t = (double)i / FS;
        sx += t; sy += db; sxx += t * t; sxy += t * db; cnt++;
    }
    free(e);
    if (cnt < 10) return 0.0f;
    double slope = (cnt * sxy - sx * sy) / (cnt * sxx - sx * sx);
    return slope < 0 ? (float)(-60.0 / slope) : 0.0f;
}

/* ------------------------------------------------------------------ tests */

static void test_fft(void)
{
    printf("fft\n");
    dsp_fft f;
    dsp_fft_init(&f, 512);
    float x[512], y[512], re[257], im[257], w[512];
    dsp_rng r;
    dsp_rng_seed(&r, 3, 1);
    for (int i = 0; i < 512; i++) x[i] = dsp_rng_gauss(&r);
    dsp_rfft(&f, x, re, im, w);
    double err = 0;
    for (int k = 0; k <= 256; k++) {
        double sr = 0, si = 0;
        for (int t = 0; t < 512; t++) { sr += x[t] * cos(-2 * PI * k * t / 512); si += x[t] * sin(-2 * PI * k * t / 512); }
        err = fmax(err, fabs(sr - re[k]) + fabs(si - im[k]));
    }
    dsp_irfft(&f, re, im, y, w);
    double err2 = 0;
    for (int i = 0; i < 512; i++) err2 = fmax(err2, fabs(y[i] - x[i]));
    CHECK(err < 1e-3, "rfft vs DFT max error %.2e", err);
    CHECK(err2 < 1e-5, "irfft(rfft(x)) max error %.2e", err2);
    dsp_fft_free(&f);
}

/* a source in front at distance d (head frame), with a histogram posted, simulating what acoustics sends */
static void post_histogram(rig* r, int idx, float dist, const float t60[8], float e_scale, float bins_s, int bins,
                           int directional, float* late_out)
{
    static float data[SG_SPATIAL_MAX_BINS * 32];
    float late[8];
    for (int b = 0; b < 8; b++) {
        /* energy density decaying at t60[b]: E(t) = A 10^(-6 t / T), from the direct arrival on */
        const double t_dir = dist / SG_SPATIAL_SPEED, k = 6.0 * log(10.0) / t60[b];
        double tail = 0.0;
        for (int j = 0; j < bins; j++) {
            double t0 = j * bins_s, t1 = t0 + bins_s;
            if (t1 <= t_dir) { for (int c = 0; c < 4; c++) data[(j * 8 + b) * 4 + c] = 0.0f; continue; }
            if (t0 < t_dir) t0 = t_dir;
            double e = e_scale * (exp(-k * (t0 - t_dir)) - exp(-k * (t1 - t_dir))) / k;
            float* d = &data[(j * 8 + b) * 4];
            d[0] = (float)e;
            /* half of it from +x (world), the rest diffuse */
            d[1] = 0.0f; d[2] = 0.0f; d[3] = directional ? (float)(0.5 * e) : 0.0f;
        }
        double tl = bins * bins_s - t_dir;
        tail = e_scale * exp(-k * tl) / k;
        late[b] = (float)tail;
    }
    sg_spatial_set_reflections(r->sp, (uint32_t)idx, 0, data, (uint32_t)bins, bins_s, late, r->now);
    if (late_out) memcpy(late_out, late, sizeof late);
}

static void test_rt60(void)
{
    printf("rt60 (late reverb alone: the FDN's per-band decay)\n");
    rig r;
    rig_init(&r, 0, 0.02f);   /* almost no convolution: the FDN carries the decay */
    const float t60[8] = { 2.0f, 1.8f, 1.6f, 1.4f, 1.2f, 1.0f, 0.8f, 0.5f };
    sg_spatial_set_reverb(r.sp, t60, NULL, 0.05f);
    const int n = FS * 4;
    float* x = calloc((size_t)n, sizeof(float));
    float* src[SG_SPATIAL_SOURCES] = { 0 };
    x[0] = 1.0f;
    src[0] = x;
    const float pos[3] = { 0, 0, 2.0f };
    sg_spatial_voice_begin(r.sp, 0, 0, 1, 1);
    sg_spatial_voice_set(r.sp, 0, pos, 0.5f, 0.0f, r.now);
    sg_spatial_path blocked = { 0 };
    blocked.length_m = 2.0f;
    sg_spatial_set_paths(r.sp, 0, 0, &blocked, 1);   /* no direct sound: only the late field is measured */
    for (int it = 0; it < 20; it++) sg_spatial_update(r.sp, r.now);   /* T60s settle (eased) */
    post_histogram(&r, 0, 2.0f, t60, 0.5f, 0.005f, 8, 0, NULL);
    sg_spatial_update(r.sp, r.now);
    float* out = calloc((size_t)n * 2, sizeof(float));
    rig_render(&r, src, 0, n, 800, out);
    wav_write("rt60_fdn.wav", out, n, 2);
    float* mono = malloc(sizeof(float) * n), *bf = malloc(sizeof(float) * n);
    for (int i = 0; i < n; i++) mono[i] = out[i * 2];
    for (int b = 1; b < 8; b++) {
        band_filter(mono, n, b, bf);
        float m = schroeder_t60(bf, n);
        CHECK(fabsf(m - t60[b]) < 0.1f * t60[b], "band %d (%5.0f Hz): T60 set %.2f s, measured %.2f s (%+.1f %%)", b,
              dsp_band_centre(b), t60[b], m, 100.0f * (m - t60[b]) / t60[b]);
    }
    free(x); free(out); free(mono); free(bf);
    rig_free(&r);
}

static double k6(float t60) { return 6.0 * log(10.0) / t60; }
static void test_ir(void)
{
    printf("ir_rt60 / ir_level (histogram -> IR synthesis -> convolution -> + late reverb; four sources, four noise draws)\n");
    rig r;
    rig_init(&r, 0, 0.2f);
    const float t60[8] = { 1.2f, 1.2f, 1.1f, 1.0f, 0.9f, 0.8f, 0.6f, 0.4f };
    sg_spatial_set_reverb(r.sp, t60, NULL, 0.05f);
    const int n = FS * 3;
    float* x = calloc((size_t)n, sizeof(float));
    float* src[SG_SPATIAL_SOURCES] = { 0 };
    float* sil = calloc((size_t)FS, sizeof(float));
    float* s0[SG_SPATIAL_SOURCES] = { 0 };
    x[0] = 1.0f;
    float late[8];
    /* four sources at 3, 6, 9, 12 m (the same level: falloff 1 / d), each with its histogram: four independent draws
       of the noise, and late-reverb inputs 9 ms apart, so the decay measured from their sum is the histograms', not one
       draw's (and not that of four coherent copies in the late reverb). The level check below uses source 0's window. */
    for (int k = 0; k < 4; k++) {
        const float d = 3.0f * (float)(k + 1);
        const float pos[3] = { 0, 0, d };
        src[k] = x;
        s0[k] = sil;
        sg_spatial_voice_begin(r.sp, (uint32_t)k, 0, 1, 1);
        /* blocked direct: only reflections + late sound */
        sg_spatial_voice_set(r.sp, (uint32_t)k, pos, 1.0f / d, 0.0f, r.now);
        sg_spatial_path none = { 0 };
        none.kind = 0; none.length_m = d;
        sg_spatial_set_paths(r.sp, (uint32_t)k, 0, &none, 1);
    }
    for (int it = 0; it < 20; it++) sg_spatial_update(r.sp, r.now);
    for (int k = 0; k < 4; k++) post_histogram(&r, k, 3.0f * (float)(k + 1), t60, 0.2f, 0.005f, 64, 0, k ? NULL : late);
    sg_spatial_update(r.sp, r.now);
    /* wait for the IR to be in (one epoch), then the impulse */
    float* tmp = calloc((size_t)FS * 2, sizeof(float));
    rig_render(&r, s0, 0, FS / 4, 800, tmp);
    float* out = calloc((size_t)n * 2, sizeof(float));
    rig_render(&r, src, 0, n, 800, out);
    wav_write("ir_rt60.wav", out, n, 2);
    { sg_spatial_stats st; sg_spatial_get_stats(r.sp, &st); printf("        (IRs built %llu, pool %u, convolved sources %u)\n", (unsigned long long)st.ir_built, st.ir_pool, st.conv_sources); }
    float* mono = malloc(sizeof(float) * n), *bf = malloc(sizeof(float) * n);
    for (int i = 0; i < n; i++) mono[i] = 0.5f * (out[i * 2] + out[i * 2 + 1]) * 2.0f;   /* W of the stereo decode */
    for (int b = 2; b < 8; b++) {
        band_filter(mono, n, b, bf);
        float m = schroeder_t60(bf, n);
        CHECK(fabsf(m - t60[b]) < 0.12f * t60[b], "band %d (%5.0f Hz): T60 %.2f s, measured %.2f s (%+.1f %%)", b,
              dsp_band_centre(b), t60[b], m, 100.0f * (m - t60[b]) / t60[b]);
    }
    /* level: energy in the early window (direct arrival + 256 latency + 64 base .. + 0.2 s) vs the histogram's.
       The source is scaled by falloff * max(d, 1) = 1, and the stereo decode of W is (L + R) = W. */
    {
        band_filter(mono, n, 4, bf);
        const int t_dir = (int)(3.0f / SG_SPATIAL_SPEED * FS) + 256 + 64;
        double e_out = 0.0;
        for (int i = t_dir; i < t_dir + (int)(0.18f * FS); i++) e_out += (double)bf[i] * bf[i];
        /* the histogram's energy over the same 0.18 s, band 4, times the band's share of a unit impulse */
        const double k = 6.0 * log(10.0) / t60[4];
        const double e_hist = 0.2 * (1.0 - exp(-k * 0.18)) / k;
        /* the band filter's share of a unit impulse's energy (its own noise bandwidth) */
        double share = 0.0;
        {
            float* imp = calloc((size_t)FS, sizeof(float)), *ib = calloc((size_t)FS, sizeof(float));
            imp[0] = 1.0f;
            band_filter(imp, FS, 4, ib);
            for (int i = 0; i < FS; i++) share += (double)ib[i] * ib[i];
            free(imp); free(ib);
        }
        /* the window is source 0's early part; sources 1..3 arrive 9, 18, 27 ms later with their own (equal) IRs, so
           the window holds source 0's 0.18 s and the others' first 0.171, 0.162, 0.153 s (about 3.2 x one source's) */
        double others = 0.0;
        for (int k = 1; k < 4; k++) others += (1.0 - exp(-k6(t60[4]) * (0.18 - 3.0 * k / SG_SPATIAL_SPEED))) / (1.0 - exp(-k6(t60[4]) * 0.18));
        double ratio = e_out / ((1.0 + others) * e_hist * share);
        CHECK(ratio > 0.7 && ratio < 1.4, "1 kHz band early energy: rendered / histogram = %.2f (%.1f dB)", ratio, 10 * log10(ratio));
    }
    free(x); free(out); free(mono); free(bf); free(sil); free(tmp);
    rig_free(&r);
}

/* instantaneous frequency of a near-sinusoid over [a, b) by zero crossings with linear interpolation */
static double freq_zc(const float* x, int stride, int a, int b)
{
    double first = -1, last = -1;
    int count = 0;
    for (int i = a + 1; i < b; i++) {
        float y0 = x[(i - 1) * stride], y1 = x[i * stride];
        if (y0 < 0 && y1 >= 0) {
            double t = (i - 1) + y0 / (y0 - y1);
            if (first < 0) first = t; else count++;
            last = t;
        }
    }
    return count > 0 ? count * (double)FS / (last - first) : 0.0;
}

static void test_doppler(void)
{
    printf("doppler (1 kHz tone, source passing at 20 m/s, 3 m to the side)\n");
    rig r;
    rig_init(&r, 1, 0.05f);
    const int n = FS * 8;
    float* x = malloc(sizeof(float) * n);
    for (int i = 0; i < n; i++) x[i] = 0.5f * (float)sin(2 * PI * 1000.0 * i / FS);
    float* src[SG_SPATIAL_SOURCES] = { 0 };
    src[0] = x;
    const float v = 20.0f, c = SG_SPATIAL_SPEED;
    float* out = calloc((size_t)n * 2, sizeof(float));
    sg_spatial_voice_begin(r.sp, 64, 0, 0, 1);
    const int step = FS / 60;
    for (int done = 0; done < n; done += step) {
        const double t = (double)done / FS;
        float pos[3] = { 3.0f, 0.0f, (float)(80.0 - v * t) };   /* from 80 m ahead to 80 m behind */
        sg_spatial_voice_set(r.sp, 64, pos, 1.0f, 0.0f, r.now);
        float* s2[SG_SPATIAL_SOURCES] = { 0 };
        s2[64] = x;
        rig_render(&r, s2, done, step < n - done ? step : n - done, step, out + (size_t)done * 2);
    }
    wav_write("doppler_flyby.wav", out, n, 2);
    /* approaching: around t = 1 s (source 60 m ahead), receding: around t = 7 s (60 m behind); radial speed ~ v cos */
    for (int k = 0; k < 2; k++) {
        const double tc = k ? 7.0 : 1.0;
        const double z = 80.0 - v * tc, d = sqrt(9.0 + z * z), vr = -v * z / d;   /* d(dist)/dt */
        const double want = 1000.0 * c / (c + vr);
        const double got = freq_zc(out, 2, (int)((tc - 0.25) * FS), (int)((tc + 0.25) * FS));
        CHECK(fabs(got - want) / want < 0.001, "%s: measured %.2f Hz, f c / (c + v_r) = %.2f Hz (%+.3f %%)",
              k ? "receding" : "approaching", got, want, 100.0 * (got - want) / want);
    }
    free(x); free(out);
    rig_free(&r);
}

static void test_binaural(void)
{
    printf("binaural (white noise, source 2 m to the left, 90 degrees)\n");
    rig r;
    rig_init(&r, 1, 0.05f);
    const int n = FS;
    float* x = malloc(sizeof(float) * n);
    dsp_rng g;
    dsp_rng_seed(&g, 9, 9);
    for (int i = 0; i < n; i++) x[i] = 0.2f * dsp_rng_gauss(&g);
    float* src[SG_SPATIAL_SOURCES] = { 0 };
    src[64] = x;
    sg_spatial_voice_begin(r.sp, 64, 0, 0, 1);
    const float pos[3] = { -2.0f, 0.0f, 0.0f };
    sg_spatial_voice_set(r.sp, 64, pos, 0.5f, 0.0f, r.now);
    sg_spatial_update(r.sp, r.now);
    float* out = calloc((size_t)n * 2, sizeof(float));
    rig_render(&r, src, 0, n, 800, out);
    wav_write("binaural_left90.wav", out, n, 2);
    /* ITD: lag of the interaural cross-correlation peak (both ears low-passed below 1.5 kHz) */
    const int a = FS / 4, len = FS / 2;
    float* L = malloc(sizeof(float) * n), *R = malloc(sizeof(float) * n), *t = malloc(sizeof(float) * n);
    for (int i = 0; i < n; i++) { L[i] = out[i * 2]; R[i] = out[i * 2 + 1]; }
    float* Ll = malloc(sizeof(float) * n), *Rl = malloc(sizeof(float) * n);
    memcpy(Ll, L, sizeof(float) * n); memcpy(Rl, R, sizeof(float) * n);
    for (int b = 0; b < 1; b++) { (void)t; }
    {
        /* low-pass by summing bands 0..4 (< 1.41 kHz) */
        float* acc1 = calloc((size_t)n, sizeof(float)), *acc2 = calloc((size_t)n, sizeof(float));
        for (int b = 1; b <= 4; b++) {
            band_filter(L, n, b, t); for (int i = 0; i < n; i++) acc1[i] += t[i];
            band_filter(R, n, b, t); for (int i = 0; i < n; i++) acc2[i] += t[i];
        }
        memcpy(Ll, acc1, sizeof(float) * n); memcpy(Rl, acc2, sizeof(float) * n);
        free(acc1); free(acc2);
    }
    double best = -1e30;
    int lag = 0;
    for (int l = -60; l <= 60; l++) {
        double s = 0;
        for (int i = a; i < a + len; i++) s += (double)Ll[i] * Rl[i + l];
        if (s > best) { best = s; lag = l; }
    }
    const double itd_ms = lag * 1000.0 / FS;
    CHECK(itd_ms > 0.55 && itd_ms < 0.85, "ITD %.3f ms (right ear later; KEMAR at 90 degrees: about 0.65-0.75 ms)", itd_ms);
    double el = 0, er = 0;
    for (int i = a; i < a + len; i++) { el += (double)L[i] * L[i]; er += (double)R[i] * R[i]; }
    const double ild = 10 * log10(el / er);
    CHECK(ild > 6.0 && ild < 25.0, "ILD broadband %.1f dB (left louder)", ild);
    band_filter(L, n, 6, t); el = 0; for (int i = a; i < a + len; i++) el += (double)t[i] * t[i];
    band_filter(R, n, 6, t); er = 0; for (int i = a; i < a + len; i++) er += (double)t[i] * t[i];
    const double ild4 = 10 * log10(el / er);
    CHECK(ild4 > 10.0 && ild4 < 35.0, "ILD 4 kHz band %.1f dB", ild4);
    band_filter(L, n, 2, t); el = 0; for (int i = a; i < a + len; i++) el += (double)t[i] * t[i];
    band_filter(R, n, 2, t); er = 0; for (int i = a; i < a + len; i++) er += (double)t[i] * t[i];
    const double ild250 = 10 * log10(el / er);
    CHECK(ild250 > 0.5 && ild250 < ild4, "ILD 250 Hz band %.1f dB (small at low frequencies)", ild250);
    free(x); free(out); free(L); free(R); free(t); free(Ll); free(Rl);
    rig_free(&r);
}

/* broadband transients: energy above 3 kHz of the output of a 500 Hz tone, in 2.67 ms windows */
static void hf_profile(const float* out, int n, double* worst_ratio, double* hf_db)
{
    float* L = malloc(sizeof(float) * n), *h = malloc(sizeof(float) * n), *t = malloc(sizeof(float) * n);
    for (int i = 0; i < n; i++) L[i] = out[i * 2];
    memset(h, 0, sizeof(float) * n);
    for (int b = 6; b < 8; b++) { band_filter(L, n, b, t); for (int i = 0; i < n; i++) h[i] += t[i]; }
    double tot = 0, peak = 0, sig = 0;
    int w = 128, cnt = 0;
    for (int s = FS / 2; s + w <= n - FS / 4; s += w) {
        double e = 0;
        for (int i = s; i < s + w; i++) e += (double)h[i] * h[i];
        tot += e; cnt++;
        if (e > peak) peak = e;
    }
    for (int i = FS / 2; i < n - FS / 4; i++) sig += (double)L[i] * L[i];
    *worst_ratio = peak / (tot / cnt + 1e-30);
    *hf_db = 10 * log10(peak / ((sig / (n - FS / 2 - FS / 4)) * w) + 1e-30);
    free(L); free(h); free(t);
}

static void test_clicks(void)
{
    printf("clicks (500 Hz tone; IRs swapped every 67 ms, occlusion toggling, the source jumping round the head)\n");
    rig r;
    rig_init(&r, 1, 0.15f);
    const float t60a[8] = { 1.5f, 1.5f, 1.4f, 1.3f, 1.2f, 1.0f, 0.8f, 0.6f }, t60b[8] = { 0.3f, 0.3f, 0.3f, 0.3f, 0.3f, 0.25f, 0.2f, 0.15f };
    sg_spatial_set_reverb(r.sp, t60a, NULL, 0.05f);
    const int n = FS * 4;
    float* x = malloc(sizeof(float) * n);
    for (int i = 0; i < n; i++) x[i] = 0.3f * (float)sin(2 * PI * 500.0 * i / FS);
    float* out = calloc((size_t)n * 2, sizeof(float));
    sg_spatial_voice_begin(r.sp, 0, 0, 1, 1);
    const int step = FS / 60;
    int frame = 0;
    for (int done = 0; done < n; done += step, frame++) {
        const double t = (double)done / FS;
        /* every 4 frames (67 ms) a different room; every 20 frames the wall closes / opens; every 30 frames the source
           jumps 120 degrees round the head */
        float ang = (float)((frame / 30) * 2.0944);
        float pos[3] = { 2.0f * sinf(ang), 0.0f, 2.0f * cosf(ang) };
        sg_spatial_voice_set(r.sp, 0, pos, 0.5f, 0.0f, r.now);
        sg_spatial_path p = { 0 };
        p.kind = 0; p.length_m = 2.0f;
        for (int b = 0; b < 8; b++) p.gain[b] = (frame / 20) % 2 ? 0.1f / (1.0f + b) : 1.0f;
        sg_spatial_path op = { 0 };
        op.kind = 1; op.length_m = 4.0f + 0.5f * (float)((frame / 20) % 2);
        op.dir[0] = 1.0f;
        for (int b = 0; b < 8; b++) op.gain[b] = 0.3f;
        sg_spatial_path both[2] = { p, op };
        sg_spatial_set_paths(r.sp, 0, 0, both, 2);
        if (frame % 4 == 0) post_histogram(&r, 0, 2.0f, (frame / 4) % 2 ? t60b : t60a, (frame / 4) % 2 ? 0.05f : 0.3f, 0.005f, 40, (frame / 4) % 2, NULL);
        if (frame % 15 == 0) sg_spatial_set_reverb(r.sp, (frame / 15) % 2 ? t60b : t60a, NULL, 0.05f);
        float* s2[SG_SPATIAL_SOURCES] = { 0 };
        s2[0] = x;
        (void)t;
        rig_render(&r, s2, done, step < n - done ? step : n - done, step, out + (size_t)done * 2);
    }
    wav_write("clicks_changes.wav", out, n, 2);
    double ratio, db;
    hf_profile(out, n, &ratio, &db);
    CHECK(db < -45.0, "worst 2.7 ms window above 3 kHz: %.1f dB below the tone (a click would be > -30 dB)", -(-db));
    printf("        (worst window %.1f x the mean HF window)\n", ratio);
    free(x); free(out);
    rig_free(&r);
}


/* two-level partitions vs uniform: the same histogram, the same output energy envelope per band (long IR) */
static void ir_render(int uniform, float ir_s, float** out_mono, int* frames)
{
    g_uniform = uniform;
    rig r;
    rig_init(&r, 0, ir_s);
    g_uniform = 0;
    const float t60[8] = { 1.2f, 1.2f, 1.1f, 1.0f, 0.9f, 0.8f, 0.6f, 0.4f };
    const int n = FS;
    float* x = calloc((size_t)n, sizeof(float));
    float* src[SG_SPATIAL_SOURCES] = { 0 };
    x[0] = 1.0f;
    src[0] = x;
    const float pos[3] = { 0, 0, 3.0f };
    sg_spatial_voice_begin(r.sp, 0, 0, 1, 1);
    sg_spatial_voice_set(r.sp, 0, pos, 1.0f / 3.0f, 0.0f, r.now);
    sg_spatial_path none = { 0 };
    none.length_m = 3.0f;
    sg_spatial_set_paths(r.sp, 0, 0, &none, 1);
    post_histogram(&r, 0, 3.0f, t60, 0.2f, 0.005f, 64, 1, NULL);
    sg_spatial_update(r.sp, r.now);
    float* sil = calloc((size_t)FS, sizeof(float));
    float* tmp = calloc((size_t)FS * 2, sizeof(float));
    float* s0[SG_SPATIAL_SOURCES] = { 0 };
    s0[0] = sil;
    rig_render(&r, s0, 0, FS / 4, 800, tmp);
    float* out = calloc((size_t)n * 2, sizeof(float));
    rig_render(&r, src, 0, n, 800, out);
    float* mono = malloc(sizeof(float) * n);
    for (int i = 0; i < n; i++) mono[i] = out[i * 2] + out[i * 2 + 1];
    *out_mono = mono;
    *frames = n;
    free(x); free(sil); free(tmp); free(out);
    rig_free(&r);
}

static void test_twolevel(void)
{
    printf("twolevel (0.32 s IR: 8 partitions of 256 + 13 of 1024, against 60 of 256)\n");
    float *a, *b;
    int n;
    ir_render(1, 0.32f, &a, &n);
    ir_render(0, 0.32f, &b, &n);
    wav_write("twolevel_uniform.wav", a, n, 1);
    wav_write("twolevel_split.wav", b, n, 1);
    float* fa = malloc(sizeof(float) * n), *fb = malloc(sizeof(float) * n);
    const int t0 = (int)(3.0f / SG_SPATIAL_SPEED * FS) + 320;
    double worst = 0.0;
    for (int band = 2; band < 8; band++) {
        band_filter(a, n, band, fa);
        band_filter(b, n, band, fb);
        for (int w = 0; w < 6; w++) {   /* 50 ms windows over the convolved 0.32 s */
            double ea = 0, eb = 0;
            for (int i = t0 + w * 2400; i < t0 + (w + 1) * 2400; i++) { ea += (double)fa[i] * fa[i]; eb += (double)fb[i] * fb[i]; }
            double d = fabs(10.0 * log10((eb + 1e-30) / (ea + 1e-30)));
            if (d > worst) worst = d;
        }
    }
    CHECK(worst < 1.5, "per band, per 50 ms window over the IR: largest level difference %.2f dB", worst);
    double num = 0, da = 0, db = 0;
    for (int i = t0; i < t0 + (int)(0.04f * FS); i++) { num += (double)a[i] * b[i]; da += (double)a[i] * a[i]; db += (double)b[i] * b[i]; }
    CHECK(num / sqrt(da * db + 1e-30) > 0.999, "the first 40 ms (the same 256-partitions in both) correlate %.5f", num / sqrt(da * db + 1e-30));
    free(a); free(b); free(fa); free(fb);
}

/* the late field with a direction (sh_weight): heard from there */
static void test_late_dir(void)
{
    printf("late_dir (late reverb arriving mostly from the listener's left, binaural)\n");
    double ild[2];
    for (int k = 0; k < 2; k++) {
        rig r;
        rig_init(&r, 1, 0.02f);
        const float t60[8] = { 1, 1, 1, 1, 1, 1, 1, 1 };
        /* world: identity listener (right +x, up +y, ahead -z): left is world -x; slots: [1] y, [2] z, [3] x */
        const float w[4] = { 1.0f, 0.0f, 0.0f, -0.8f };
        sg_spatial_set_reverb(r.sp, t60, k ? w : NULL, 0.05f);
        const int n = FS * 2;
        float* x = malloc(sizeof(float) * n);
        dsp_rng g;
        dsp_rng_seed(&g, 4, 4);
        for (int i = 0; i < n; i++) x[i] = 0.1f * dsp_rng_gauss(&g);
        float* src[SG_SPATIAL_SOURCES] = { 0 };
        src[0] = x;
        const float pos[3] = { 0, 0, 2.0f };
        sg_spatial_voice_begin(r.sp, 0, 0, 1, 1);
        sg_spatial_voice_set(r.sp, 0, pos, 0.5f, 0.0f, r.now);
        sg_spatial_path none = { 0 };
        none.length_m = 2.0f;
        sg_spatial_set_paths(r.sp, 0, 0, &none, 1);
        for (int it = 0; it < 40; it++) sg_spatial_update(r.sp, r.now);
        post_histogram(&r, 0, 2.0f, t60, 0.5f, 0.005f, 8, 0, NULL);
        float* out = calloc((size_t)n * 2, sizeof(float));
        rig_render(&r, src, 0, n, 800, out);
        double el = 0, er = 0;
        for (int i = FS / 2; i < n; i++) { el += (double)out[i * 2] * out[i * 2]; er += (double)out[i * 2 + 1] * out[i * 2 + 1]; }
        ild[k] = 10.0 * log10(el / er);
        free(x); free(out);
        rig_free(&r);
    }
    CHECK(fabs(ild[0]) < 1.0, "isotropic late field: left / right %.2f dB", ild[0]);
    CHECK(ild[1] > 3.0, "late field from the left (|v| = 0.8): left / right %.2f dB", ild[1]);
}

/* 5.1: paths panned to the right speakers, levels kept */
static void test_speakers(void)
{
    printf("speakers (5.1: a noise source at 0, 30, 70, 110, 180 and -30 degrees)\n");
    g_speakers = 6;
    static const char* names[6] = { "FL", "FR", "FC", "LFE", "SL", "SR" };
    const float az[6] = { 0, 30, 70, 110, 180, -30 };
    const int want[6] = { 2, 0, -1, 4, -1, 1 };
    for (int k = 0; k < 6; k++) {
        rig r;
        rig_init(&r, 0, 0.05f);
        const int n = FS / 2;
        float* x = malloc(sizeof(float) * n);
        dsp_rng g;
        dsp_rng_seed(&g, 2, 2);
        for (int i = 0; i < n; i++) x[i] = 0.1f * dsp_rng_gauss(&g);
        float* src[SG_SPATIAL_SOURCES] = { 0 };
        src[64] = x;
        const float a = az[k] * (float)PI / 180.0f;
        const float pos[3] = { -2.0f * sinf(a), 0.0f, 2.0f * cosf(a) };   /* azimuth counter-clockwise: left is -x */
        sg_spatial_voice_begin(r.sp, 64, 0, 0, 1);
        sg_spatial_voice_set(r.sp, 64, pos, 0.5f, 0.0f, r.now);
        float* out = calloc((size_t)n * 6, sizeof(float));
        rig_render(&r, src, 0, n, 800, out);
        double e[6] = { 0 }, tot = 0, in = 0;
        for (int i = FS / 8; i < n; i++) for (int c = 0; c < 6; c++) { e[c] += (double)out[i * 6 + c] * out[i * 6 + c]; }
        for (int i = FS / 8; i < n; i++) in += (double)x[i] * x[i] * 0.25;
        for (int c = 0; c < 6; c++) tot += e[c];
        int best = 0;
        for (int c = 1; c < 6; c++) if (e[c] > e[best]) best = c;
        char line[256];
        int at = 0;
        for (int c = 0; c < 6; c++) at += snprintf(line + at, sizeof line - (size_t)at, " %s %.0f%%", names[c], 100.0 * e[c] / (tot + 1e-30));
        const double pw = 10.0 * log10(tot / in);
        if (want[k] >= 0) CHECK(best == want[k] && e[best] / tot > 0.97 && fabs(pw) < 1.0, "%4.0f deg:%s (power %+.2f dB)", az[k], line, pw);
        else CHECK(e[3] < 1e-9 * tot && fabs(pw) < 1.0, "%4.0f deg:%s (power %+.2f dB, between two speakers)", az[k], line, pw);
        free(x); free(out);
        rig_free(&r);
    }
    g_speakers = 0;
}

static uint64_t render_hash(void)
{
    rig r;
    rig_init(&r, 1, 0.1f);
    const float t60[8] = { 1, 1, 1, 1, 1, 1, 1, 1 };
    sg_spatial_set_reverb(r.sp, t60, NULL, 0.05f);
    const int n = FS / 2;
    float* x = malloc(sizeof(float) * n);
    dsp_rng g;
    dsp_rng_seed(&g, 1, 1);
    for (int i = 0; i < n; i++) x[i] = 0.1f * dsp_rng_gauss(&g);
    float* src[SG_SPATIAL_SOURCES] = { 0 };
    src[0] = x;
    sg_spatial_voice_begin(r.sp, 0, 0, 1, 1);
    const float pos[3] = { 1, 0, 3 };
    sg_spatial_voice_set(r.sp, 0, pos, 0.3f, 0.0f, r.now);
    post_histogram(&r, 0, 3.2f, t60, 0.2f, 0.005f, 40, 1, NULL);
    float* out = calloc((size_t)n * 2, sizeof(float));
    rig_render(&r, src, 0, n, 800, out);
    uint64_t h = 1469598103934665603ull;
    const unsigned char* b = (const unsigned char*)out;
    for (size_t i = 0; i < (size_t)n * 8; i++) { h ^= b[i]; h *= 1099511628211ull; }
    free(x); free(out);
    rig_free(&r);
    return h;
}

static void test_determinism(void)
{
    printf("determinism\n");
    uint64_t a = render_hash(), b = render_hash();
    CHECK(a == b, "two renders: %016llx %016llx", (unsigned long long)a, (unsigned long long)b);
}

static void cpu_run(int sources, float ir_s, int hrtf)
{
    rig r;
    rig_init(&r, hrtf, ir_s);
    const float t60[8] = { 1.4f, 1.3f, 1.2f, 1.1f, 1.0f, 0.9f, 0.7f, 0.5f };
    sg_spatial_set_reverb(r.sp, t60, NULL, 0.05f);
    const int n = FS * 3;
    float* x = malloc(sizeof(float) * n);
    dsp_rng g;
    dsp_rng_seed(&g, 5, 5);
    for (int i = 0; i < n; i++) x[i] = 0.05f * dsp_rng_gauss(&g);
    float* src[SG_SPATIAL_SOURCES] = { 0 };
    for (int i = 0; i < sources; i++) { src[i] = x; sg_spatial_voice_begin(r.sp, (uint32_t)i, 0, 1, 1); }
    float* out = calloc((size_t)n * 2, sizeof(float));
    const int step = FS / 60;
    int frame = 0;
    sg_spatial_stats st0;
    for (int done = 0; done < n; done += step, frame++) {
        for (int i = 0; i < sources; i++) {
            float a = (float)i * 0.7f + (float)frame * 0.01f;
            float pos[3] = { 4.0f * sinf(a), 0.5f, 4.0f * cosf(a) + 1.0f };
            sg_spatial_voice_set(r.sp, (uint32_t)i, pos, 0.2f, 0.0f, r.now);
            sg_spatial_path p[2] = { { 0 } };
            p[0].kind = 0; p[0].length_m = 4.0f;
            for (int b = 0; b < 8; b++) p[0].gain[b] = 0.5f;
            p[1].kind = 1; p[1].length_m = 6.0f; p[1].dir[2] = 1.0f;
            for (int b = 0; b < 8; b++) p[1].gain[b] = 0.2f;
            sg_spatial_set_paths(r.sp, (uint32_t)i, 0, p, 2);
            if ((frame + i) % 4 == 0) post_histogram(&r, i, 4.0f, t60, 0.1f, 0.005f, 64, 1, NULL);   /* 15 Hz each */
        }
        if (frame == 30) sg_spatial_get_stats(r.sp, &st0);
        rig_render(&r, src, done, step < n - done ? step : n - done, step, out + (size_t)done * 2);
    }
    sg_spatial_stats st;
    sg_spatial_get_stats(r.sp, &st);
    const double avg = ((st.block_us_avg * st.blocks) - (st0.block_us_avg * st0.blocks)) / (double)(st.blocks - st0.blocks);
    const double period = 256.0 / FS * 1e6;
    printf("  %2d sources, IR %.2f s, %s: %7.1f us per block avg (%.1f %% of one core at 48 kHz), max %.1f us; %.2f us per "
           "source; IR build %.1f us avg (%.0f IRs/s on the builder = %.1f %% of a core)\n",
           sources, ir_s, hrtf ? "binaural" : "stereo", avg, 100.0 * avg / period, st.block_us_max, avg / (sources ? sources : 1),
           st.ir_us_avg, sources * 15.0, st.ir_us_avg * sources * 15.0 / 1e4);
    if (sources == 64 && ir_s <= 0.15f + 1e-6f && hrtf) CHECK(avg < 0.5 * period, "64 sources fit in half a core (%.0f %% of the block period)", 100.0 * avg / period);
    free(x); free(out);
    rig_free(&r);
}

static void test_cpu(void)
{
    printf("cpu\n");
    cpu_run(1, 0.15f, 1);
    cpu_run(16, 0.15f, 1);
    cpu_run(64, 0.15f, 1);
    cpu_run(64, 0.1f, 1);
    cpu_run(64, 0.2f, 1);
    cpu_run(64, 0.32f, 1);
    g_uniform = 1;
    printf("  (uniform partitions of 256 only, for comparison:)\n");
    cpu_run(64, 0.2f, 1);
    cpu_run(64, 0.32f, 1);
    g_uniform = 0;
    cpu_run(64, 0.15f, 0);
    g_speakers = 6;
    printf("  (5.1 output:)\n");
    cpu_run(64, 0.15f, 0);
    g_speakers = 0;
}

int main(int argc, char** argv)
{
    if (argc > 1) g_out = argv[1];
    const char* only = argc > 2 ? argv[2] : NULL;
#define RUN(name, fn) if (!only || !strcmp(only, name)) fn()
    RUN("fft", test_fft);
    RUN("rt60", test_rt60);
    RUN("ir", test_ir);
    RUN("doppler", test_doppler);
    RUN("binaural", test_binaural);
    RUN("clicks", test_clicks);
    RUN("determinism", test_determinism);
    RUN("twolevel", test_twolevel);
    RUN("late_dir", test_late_dir);
    RUN("speakers", test_speakers);
    RUN("cpu", test_cpu);
    printf(g_fail ? "%d FAILED\n" : "all passed\n", g_fail);
    return g_fail ? 1 : 0;
}
