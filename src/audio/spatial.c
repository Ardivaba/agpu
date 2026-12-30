/*
 * spatial.c — the acoustic renderer (spatial.h, src/audio/README.md "Spatial renderer"). Owner: audio-dsp.
 *
 * Per audio block of SP_B = 256 frames at 48 kHz:
 *
 *   per source i (an input bus: the voice's mono signal at 1 m, as the game levels it):
 *     delay line  <- x
 *     per path j (0 direct, 1..3 through openings):
 *        tracked delay d(t) (alpha-beta follower of the reported path length: Doppler is d'(t))
 *        ear streams  x_e(n) = line(n - d(n) - itd_e)          4-point Lagrange, e = left, right
 *        X_e = FFT512([previous 256 | these 256])               overlap-save
 *        F_e = EQ(band gains: path, falloff, air) * HRTF_e(direction, per-ear parallax near the head)
 *        ear_prev_e += X_e F_e(previous block);  ear_cur_e += X_e F_e(this block)
 *     early reflections: FDL_i <- X_left * level;  amb_c += sum_p FDL_i[p] H_i[p][c]   (order-1 IR, 4 channels,
 *                        uniformly partitioned, the source's IR crossfaded over an epoch when it changes)
 *     late send:         fdn_in += sigma_i x_left
 *   then, once for all sources:
 *     amb_c = IFFT(...) (steady + fading-out + fading-in, ramped), rotated world -> head
 *     + the FDN's four decorrelated outputs (late reverb, per-band decay)
 *     -> FFT, order-1 binaural (or stereo) decoder, into ear_prev / ear_cur
 *     ears = IFFT(ear_prev) (1 - ramp) + IFFT(ear_cur) ramp       every filter change crossfades over the block
 *
 * So inverse FFTs are shared by every source (20 per block in all) and a source costs two forward FFTs per path plus
 * the spectral multiply-adds of its IR. Nothing allocates, locks or waits on the audio thread: parameters arrive by
 * triple buffers, IRs are built elsewhere (a worker thread, or inline for a capture) and handed over by an atomic
 * pointer, retired ones go back through a single-producer ring.
 */
#include <stddef.h>
#include "spatial.h"
#include "spatial_internal.h"
#include "dsp.h"
#include "dsp_hrtf.h"

#include <math.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#include <windows.h>
#define SP_THREADS 1
#elif !defined(__EMSCRIPTEN__)
#include <pthread.h>
#include <time.h>
#define SP_THREADS 1
#else
#include <time.h>
#define SP_THREADS 0
#endif

#define SP_B        256
#define SP_N        512
#define SP_K        257
#define SP_FS       48000.0f
#define SP_PATHS    (1 + SP_OPENINGS)
#define SP_LINE     65536            /* delay line, frames (1.36 s: 470 m) */
#define SP_MASK     (SP_LINE - 1)
#define SP_MAXP     60               /* partitions of an IR at most (320 ms) */
#define SP_BANK_P   (2 * SP_MAXP)    /* noise bank segments */
#define SP_SPEC     8
/* two-level (non-uniform) partitioning: the first SP_HEAD partitions of 256 (FFT 512, 43 ms) per block, the rest in
   partitions of 1024 (FFT 2048) once every four blocks, its work spread over those four blocks by source, one window of
   latency hidden by the head (Gardner 1995; Garcia 2002; Wefers 2015 for the scheduling) */
#define SP_HEAD     8
#define SP_B2       1024
#define SP_N2       2048
#define SP_K2       1025
#define SP_MAXP2    13               /* (SP_MAXP * SP_B - SP_HEAD * SP_B) / SP_B2, rounded up */
#define SP_BANK2_P  30               /* noise bank segments of 1024 */
#define SP_CIN      4096             /* convolution input history per source (frames) */
#define SP_RETIRE   1024
#define SP_EQ_HALF  64               /* the band EQ's zero-phase impulse: +-64 taps */
#define FDN_N       16
#define SP_PI       3.14159265358979323846f

/* ------------------------------------------------------------------ triple buffer
 * Three slots; the writer fills `back`, then swaps it with `mid` (marking it fresh); the reader swaps `front` with a
 * fresh `mid`. Neither waits; the reader always gets the newest complete slot. */
typedef struct sp_tb { atomic_uint mid; unsigned back, front; } sp_tb;
static void tb_init(sp_tb* t) { atomic_init(&t->mid, 1u); t->back = 0; t->front = 2; }
static void tb_publish(sp_tb* t) { t->back = atomic_exchange(&t->mid, t->back | 4u) & 3u; }
static int tb_fetch(sp_tb* t)
{
    if (!(atomic_load(&t->mid) & 4u)) return 0;
    t->front = atomic_exchange(&t->mid, t->front) & 3u;
    return 1;
}

/* ------------------------------------------------------------------ what crosses to the audio thread */

typedef struct sp_pathp {
    float delay, rate;   /* seconds, seconds per second (as posted) */
    float dir[3];        /* head frame: right, up, ahead (unit) */
    float dist;          /* metres (near-field parallax of the direct path) */
    float g[8];          /* amplitude per band: path gain x falloff x air */
    int   on;
} sp_pathp;

typedef struct sp_params {
    uint32_t serial;     /* the voice (a new one resets the source) */
    uint32_t post;       /* counts publishes (a new target for the delay followers) */
    int      active;     /* a voice plays into this source */
    int      doppler;
    int      rank;       /* priority order (0 = most important) among the sources with reflections */
    sp_pathp p[SP_PATHS];
    float    conv_gain;  /* level scale s (falloff x max(d, 1)): the 1 m units of the IR -> the game's level */
    float    sigma;      /* late reverb send amplitude */
    float    sigma_early; /* what the early part would add to it: sent too while the source is shed (no IR) */
    float    legacy;     /* send to the legacy room reverb (no simulation results) */
} sp_params;

typedef struct sp_reverbp {
    dsp_geq  line_eq[FDN_N];
    dsp_geq  tone;
    float    wet;        /* 0 = no late reverb at all */
    int      predelay;   /* frames */
    float    rot[9];     /* world -> head rows: right, up, ahead (world x, y, z components) */
    float    dir[3];     /* the late field's mean direction of arrival (world), length = how directional (0..1) */
} sp_reverbp;

typedef struct sp_ir {
    uint32_t serial;
    int      parts;      /* head partitions of 256 */
    float*   re;         /* [parts][4][K] */
    float*   im;
    int      parts2;     /* tail partitions of 1024, from 2048 samples on */
    float*   re2;        /* [parts2][4][K2] */
    float*   im2;
    struct sp_ir* next;
} sp_ir;

typedef struct sp_job {
    uint32_t serial;
    uint32_t bins;
    float    bin_s;
    float    t_dir;      /* direct arrival (s from emission) */
    int      n_spec;
    sg_spatial_path spec[SP_SPEC];
    float    data[SG_SPATIAL_MAX_BINS * 8 * 4];
} sp_job;

typedef struct sp_open { float len, rate, dir[3], g[8]; double t; } sp_open;

/* ------------------------------------------------------------------ audio-thread state */

typedef struct sp_pathstate {
    float d, v;          /* delay (frames) and its rate (frames per frame) at the block start */
    float itd[2];        /* ear onsets used at the end of the last block */
    float hist[2][SP_B];
    float fp_re[2][SP_K], fp_im[2][SP_K];   /* last block's filters */
    int   live;
    int   tracked;       /* the delay follower has a value */
    uint32_t fpost;      /* the post the filters fp_* were made for (unchanged: no lookup, one multiply-add) */
    uint32_t post;       /* the post the follower last took a target from */
    uint32_t age;        /* blocks since that post */
} sp_pathstate;

typedef struct sp_src {
    float*   line;
    uint32_t w;
    uint32_t born;       /* write position of the current voice's first sample */
    uint32_t serial;
    uint32_t post;
    int      busy;       /* has input, or a tail still sounds */
    int      tail;       /* blocks of reflections still ringing after the voice */
    sp_pathstate path[SP_PATHS];
    /* reflections (acoustic sources only) */
    float*   fdl_re;     /* [SP_MAXP][K] */
    float*   fdl_im;
    int      fdl_at;
    sp_ir*   ir;
    sp_ir*   ir_old;     /* fading out during the epoch */
    sp_ir*   ir_next;    /* taken one window before the epoch starts (the tail is computed a window ahead) */
    int      has_next;
    float    cin[SP_CIN];            /* convolution input (time domain), indexed by the global sample clock */
    uint64_t cin_born;               /* first valid sample of cin after the source was idle */
    uint64_t last_block;
    float*   fdl2_re;    /* [SP_MAXP2][K2] */
    float*   fdl2_im;
    int      fdl2_at;
    int64_t  w2_last;    /* the last window pushed into fdl2 */
    int      fading;     /* this epoch: ir_old -> ir */
    int      drop;       /* the voice changed: fade the IR out at the next epoch */
    float    sigma, legacy;
    double   ns;         /* time spent on this source, last block */
} sp_src;

typedef struct sp_fdn {
    float*      line[FDN_N];
    int         len[FDN_N], at[FDN_N];
    dsp_bqstate st[FDN_N][8];
    dsp_bqstate tone[8];
    float*      pre;
    int         pre_len, pre_at;
    float       k1;      /* tail energy per output channel of a unit impulse at T60 = 1 s (calibrated) */
} sp_fdn;

struct sg_spatial {
    sg_spatial_config cfg;
    float    strength, strength_now;   /* sg_spatial_set_strength: wanted, and as it is now */
    dsp_fft  fft;
    dsp_hrtf hrtf;
    int      hrtf_ok;
    float*   dec_re;     /* [output channel][4][K] */
    float*   dec_im;
    float    basis[8][SP_K];         /* zero-phase band EQ basis (real), sums to 1 */
    float    basis_t[8][2 * SP_EQ_HALF + 1];
    float    base_re[SP_K], base_im[SP_K];   /* e^{-i w 64}: the base delay, stereo mode */
    float    air[8];                 /* dB per metre */

    /* parameters */
    sp_params  par[SG_SPATIAL_SOURCES][3];
    sp_tb      par_tb[SG_SPATIAL_SOURCES];
    sp_reverbp rev[3];
    sp_tb      rev_tb;
    sp_job*    job;                  /* [SG_SPATIAL_MAX_SOURCES][3] */
    sp_tb      job_tb[SG_SPATIAL_MAX_SOURCES];

    /* IR handover */
    _Atomic(sp_ir*) pending[SG_SPATIAL_MAX_SOURCES];
    sp_ir*     retire[SP_RETIRE];
    atomic_uint retire_w, retire_r;
    sp_ir*     free_irs;             /* builder only */
    int        ir_count;
    float*     bank_re;              /* noise bank [4 ch][band ranges][2 ramps][SP_BANK_P] */
    float*     bank_im;
    int        bank_k0[8], bank_len[8], bank_off[8], bank_tot;
    float*     synth_td;             /* builder scratch: [4][SP_MAXP * SP_B] */
    float      env_w[SP_MAXP + 1][8], env_m[SP_MAXP + 1][8][3], env_d[SP_MAXP + 1][8];
    float      synth_x[SP_N], synth_w[SP_N], synth_re[SP_K], synth_im[SP_K];
    dsp_fft    fft2;
    float*     bank2_re;             /* like bank_*, segments of 1024 as 2048-point spectra */
    float*     bank2_im;
    int        bank2_k0[8], bank2_len[8], bank2_off[8], bank2_tot;
    float      synth2_x[SP_N2], synth2_w[SP_N2], synth2_re[SP_K2], synth2_im[SP_K2];
    float      env2_w[SP_MAXP2 + 1][8], env2_m[SP_MAXP2 + 1][8][3], env2_d[SP_MAXP2 + 1][8];
    int        head, parts2;         /* the configured split */
    /* audio thread, tail */
    float      x2[SP_N2], w2[SP_N2], X2_re[SP_K2], X2_im[SP_K2];
    float      acc2_re[3][4][SP_K2], acc2_im[3][4][SP_K2];
    int        acc2_used[3];
    float      y2_next[3][4][SP_B2], y2_play[3][4][SP_B2];
    int        y2_next_used[3], y2_play_used[3];

    /* audio thread */
    sp_src     src[SG_SPATIAL_SOURCES];
    sp_fdn     fdn;
    float      in_fifo[SG_SPATIAL_SOURCES][SP_B];
    float      out_blk[SP_B * 6], leg_blk[SP_B * 2];
    int        nch;                  /* output channels: 2, or 6 (5.1: FL FR FC LFE SL SR) */
    float      spk_g[SG_SPATIAL_SOURCES][SP_PATHS][6];   /* 5.1: the panning gains of each path's last block */
    uint32_t   fill;
    uint64_t   blocks;
    int        epoch_pos;
    float      xl[SP_B], xr[SP_B], frame[SP_N], work[SP_N];
    float      X_re[2][SP_K], X_im[2][SP_K];
    float      F_re[SP_K], F_im[SP_K], eq[SP_K];
    float      ear_re[3][6][SP_K], ear_im[3][6][SP_K];       /* [prev / cur / both][ear or speaker] */
    float      amb_re[3][4][SP_K], amb_im[3][4][SP_K];       /* [steady/out/in][channel] */
    int        amb_used[3];
    float      stress_re[4][SP_K], stress_im[4][SP_K];   /* cfg.stress: a sum nobody hears */
    float      amb_hist[4][SP_B];
    float      amb_t[4][SP_B];
    float      fdn_in[SP_B], leg[SP_B];
    float      rot_prev[9];
    float      wet_now;
    int        conv_limit;
    float      load;
    sg_spatial_stats stats;
    double     load_ns_sum;

    /* game thread */
    struct sp_game {
        int      active, acoustic, doppler, flat;
        uint32_t serial, gen3;
        float    pos[3];               /* head frame metres */
        double   t_pos;
        float    dist, rate;
        int      have_pos;
        float    falloff, scale, legacy;
        int      have_paths;
        float    g0[8];
        int      n_open;
        sp_open  open[SP_OPENINGS];
        int      n_spec;
        sg_spatial_path spec[SP_SPEC];
        float    late[8], late_mean, early_mean;
        int      has_refl;
        uint32_t post;
        int      dirty;
        float    priority;
        float    wpos[3];              /* world position (metres), from the head frame and the listener pose */
        int      wpos_ok;              /* wpos was made with a listener pose that has not jumped since */
        double   t_end;                /* when its last voice ended */
        int      has_job;
        sp_job   last_job;             /* the last histogram posted, for a new voice here or nearby to start with */
    } g[SG_SPATIAL_SOURCES];
    float      room_late;              /* mean late energy of the sources with results (for those without yet) */
    double     now;
    float      lpos[3], lfwd[3], lup[3], lvel[3];
    float      rot[9];
    float      t60[8], t60_now[8];
    float      late_dir[3], late_dir_now[3];
    int        have_t60;
    /* the listener's own response (a source at the ears, acoustic slot 64): what a new voice starts from when no
       source near it has results yet (sg_spatial_set_room); room_ok is cleared when the listener jumps */
    sp_job     room_job;
    float      room_lat[8], room_late_mean, room_early_mean;
    int        room_ok;
    float      tone_db_now[8];
    int        tone_live;
    dsp_geq    line_eq[FDN_N];
    float      t60_eq[8];
    int        eq_ok;
    uint32_t   serial_next;

#if SP_THREADS
    atomic_int run;
    atomic_int wake;
#if defined(_WIN32)
    HANDLE     thread;
#else
    pthread_t  thread;
    pthread_mutex_t mu;
    pthread_cond_t  cv;
#endif
    int        thread_ok;
#endif
};

static int sp_trace(void);

/* ------------------------------------------------------------------ time */

static double sp_now_ns(void)
{
#if defined(_WIN32)
    LARGE_INTEGER f, c;
    QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&c);
    return (double)c.QuadPart * 1e9 / (double)f.QuadPart;
#else
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (double)t.tv_sec * 1e9 + (double)t.tv_nsec;
#endif
}

/* ------------------------------------------------------------------ setup: band basis, noise bank, FDN */

static void make_basis(sg_spatial* sp)
{
    /* ideal bands on the 512-point grid -> zero-phase impulse -> Hann window over +-64 taps -> spectrum. The bands
       sum to one before the window, so the windowed ones sum to a windowed unit impulse: exactly one again. */
    float re[SP_K], im[SP_K], x[SP_N];
    for (int b = 0; b < 8; b++) {
        float lo = b == 0 ? -1.0f : dsp_band_edge(b - 1), hi = b == 7 ? 1e9f : dsp_band_edge(b);
        for (int k = 0; k < SP_K; k++) {
            float f = (float)k * SP_FS / SP_N;
            re[k] = (f >= lo && f < hi) ? 1.0f : 0.0f;
            im[k] = 0.0f;
        }
        dsp_irfft(&sp->fft, re, im, x, sp->work);
        for (int n = 0; n < SP_N; n++) {
            int t = n <= SP_N / 2 ? n : n - SP_N;   /* signed lag */
            float w = abs(t) <= SP_EQ_HALF ? 0.5f + 0.5f * cosf(SP_PI * (float)t / (float)(SP_EQ_HALF + 1)) : 0.0f;
            x[n] *= w;
            if (abs(t) <= SP_EQ_HALF) sp->basis_t[b][t + SP_EQ_HALF] = x[n];
        }
        dsp_rfft(&sp->fft, x, re, im, sp->work);
        for (int k = 0; k < SP_K; k++) sp->basis[b][k] = re[k];
    }
    for (int k = 0; k < SP_K; k++) {
        float a = -2.0f * SP_PI * (float)k * (float)DSP_HRTF_BASE / SP_N;
        sp->base_re[k] = cosf(a);
        sp->base_im[k] = sinf(a);
    }
}

/* The noise bank of the IR synthesis: four independent white noises (one for W, three for the diffuse part of the
   first-order channels), each split into the 8 octave bands with ideal masks over a 32768-point FFT, cut into
   SP_BANK_P segments of 256 samples, each segment times a falling and a rising ramp, as 512-point spectra. A partition
   of an IR is then a weighted sum of bank spectra whose weights are the band envelopes at its two ends: the envelope
   is linear across the partition, exactly, and the IR needs no FFT of its own. Only the bins of each band's range
   (plus 12 either side for the leakage of the 256-sample cut) are kept. */
static int make_bank(sg_spatial* sp)
{
    const int L = 32768;
    dsp_fft big;
    if (!dsp_fft_init(&big, L)) return 0;
    float* noise = (float*)malloc(sizeof(float) * L);
    float* band = (float*)malloc(sizeof(float) * L);
    float* nre = (float*)malloc(sizeof(float) * (L / 2 + 1));
    float* nim = (float*)malloc(sizeof(float) * (L / 2 + 1));
    float* mre = (float*)malloc(sizeof(float) * (L / 2 + 1));
    float* mim = (float*)malloc(sizeof(float) * (L / 2 + 1));
    float* work = (float*)malloc(sizeof(float) * L);
    int ok = noise && band && nre && nim && mre && mim && work;
    int tot = 0;
    for (int b = 0; b < 8 && ok; b++) {
        float lo = b == 0 ? 0.0f : dsp_band_edge(b - 1), hi = b == 7 ? SP_FS / 2 : dsp_band_edge(b);
        int k0 = (int)floorf(lo * SP_N / SP_FS) - 12, k1 = (int)ceilf(hi * SP_N / SP_FS) + 12;
        if (k0 < 0) k0 = 0;
        if (k1 > SP_K - 1) k1 = SP_K - 1;
        sp->bank_k0[b] = k0;
        sp->bank_len[b] = k1 - k0 + 1;
        sp->bank_off[b] = tot;
        tot += sp->bank_len[b] * 2 * SP_BANK_P;
    }
    sp->bank_tot = tot;
    if (ok) {
        sp->bank_re = (float*)calloc((size_t)tot * 4, sizeof(float));
        sp->bank_im = (float*)calloc((size_t)tot * 4, sizeof(float));
        ok = sp->bank_re && sp->bank_im;
    }
    int tot2 = 0;
    for (int b = 0; b < 8 && ok; b++) {
        float lo = b == 0 ? 0.0f : dsp_band_edge(b - 1), hi = b == 7 ? SP_FS / 2 : dsp_band_edge(b);
        int k0 = (int)floorf(lo * SP_N2 / SP_FS) - 24, k1 = (int)ceilf(hi * SP_N2 / SP_FS) + 24;
        if (k0 < 0) k0 = 0;
        if (k1 > SP_K2 - 1) k1 = SP_K2 - 1;
        sp->bank2_k0[b] = k0;
        sp->bank2_len[b] = k1 - k0 + 1;
        sp->bank2_off[b] = tot2;
        tot2 += sp->bank2_len[b] * 2 * SP_BANK2_P;
    }
    sp->bank2_tot = tot2;
    if (ok) {
        sp->bank2_re = (float*)calloc((size_t)tot2 * 4, sizeof(float));
        sp->bank2_im = (float*)calloc((size_t)tot2 * 4, sizeof(float));
        ok = sp->bank2_re && sp->bank2_im;
    }
    dsp_rng rng;
    for (int c = 0; c < 4 && ok; c++) {
        dsp_rng_seed(&rng, 0x5EED0000u + (uint64_t)c, 7u);
        for (int i = 0; i < L; i++) noise[i] = dsp_rng_gauss(&rng);
        dsp_rfft(&big, noise, nre, nim, work);
        for (int b = 0; b < 8; b++) {
            float lo = b == 0 ? -1.0f : dsp_band_edge(b - 1), hi = b == 7 ? 1e9f : dsp_band_edge(b);
            for (int k = 0; k <= L / 2; k++) {
                float f = (float)k * SP_FS / (float)L;
                int in = f >= lo && f < hi;
                mre[k] = in ? nre[k] : 0.0f;
                mim[k] = in ? nim[k] : 0.0f;
            }
            dsp_irfft(&big, mre, mim, band, work);
            for (int s = 0; s < SP_BANK_P; s++)
                for (int ramp = 0; ramp < 2; ramp++) {
                    memset(sp->synth_x, 0, sizeof sp->synth_x);
                    for (int n = 0; n < SP_B; n++) {
                        float t = (float)n / (float)SP_B;
                        sp->synth_x[n] = band[s * SP_B + n] * (ramp ? t : 1.0f - t);
                    }
                    dsp_rfft(&sp->fft, sp->synth_x, sp->synth_re, sp->synth_im, sp->synth_w);
                    size_t at = (size_t)c * tot + sp->bank_off[b] + ((size_t)ramp * SP_BANK_P + s) * sp->bank_len[b];
                    memcpy(sp->bank_re + at, sp->synth_re + sp->bank_k0[b], sizeof(float) * sp->bank_len[b]);
                    memcpy(sp->bank_im + at, sp->synth_im + sp->bank_k0[b], sizeof(float) * sp->bank_len[b]);
                }
            /* the same noise in segments of 1024 for the tail */
            for (int s2 = 0; s2 < SP_BANK2_P; s2++)
                for (int ramp = 0; ramp < 2; ramp++) {
                    memset(sp->synth2_x, 0, sizeof sp->synth2_x);
                    for (int n = 0; n < SP_B2; n++) {
                        float t = (float)n / (float)SP_B2;
                        sp->synth2_x[n] = band[s2 * SP_B2 + n] * (ramp ? t : 1.0f - t);
                    }
                    dsp_rfft(&sp->fft2, sp->synth2_x, sp->synth2_re, sp->synth2_im, sp->synth2_w);
                    size_t at = (size_t)c * tot2 + sp->bank2_off[b] + ((size_t)ramp * SP_BANK2_P + s2) * sp->bank2_len[b];
                    memcpy(sp->bank2_re + at, sp->synth2_re + sp->bank2_k0[b], sizeof(float) * sp->bank2_len[b]);
                    memcpy(sp->bank2_im + at, sp->synth2_im + sp->bank2_k0[b], sizeof(float) * sp->bank2_len[b]);
                }
        }
    }
    free(noise); free(band); free(nre); free(nim); free(mre); free(mim); free(work);
    dsp_fft_free(&big);
    return ok;
}

static const int k_fdn_len[FDN_N] = { 1153, 1327, 1451, 1601, 1709, 1847, 1993, 2129, 2269, 2381, 2539, 2677, 2797, 2953, 3089, 3229 };

/* in-place fast Walsh-Hadamard transform of 16, scaled to stay orthogonal (x 1/4) */
static inline void fwht16(float* x)
{
    for (int h = 1; h < 16; h <<= 1)
        for (int i = 0; i < 16; i += h << 1)
            for (int j = i; j < i + h; j++) { float a = x[j], b = x[j + h]; x[j] = a + b; x[j + h] = a - b; }
    for (int i = 0; i < 16; i++) x[i] *= 0.25f;
}

/* output taps: four rows of the 16-point Hadamard (orthogonal to one another, so the outputs are decorrelated) */
static inline float had(int row, int col) { return (__builtin_popcount((unsigned)(row & col)) & 1) ? -0.25f : 0.25f; }
static const int k_fdn_rows[4] = { 3, 5, 10, 12 };

/* one FDN sample: in -> four outputs; eq: per-line attenuation filters (NULL = the flat gains g) */
static inline void fdn_tick(sp_fdn* f, const dsp_geq* eq, const float* g, float in, float out[4])
{
    float y[FDN_N];
    for (int i = 0; i < FDN_N; i++) {
        float v = f->line[i][f->at[i]];
        if (eq) {
            v *= eq[i].gain;
            for (int b = 0; b < 8; b++) v = dsp_bq_run(&eq[i].q[b], &f->st[i][b], v);
        } else v *= g[i];
        y[i] = v;
    }
    for (int c = 0; c < 4; c++) {
        float s = 0.0f;
        for (int i = 0; i < FDN_N; i++) s += had(k_fdn_rows[c], i) * y[i];
        out[c] = s;
    }
    fwht16(y);
    for (int i = 0; i < FDN_N; i++) {
        f->line[i][f->at[i]] = y[i] + 0.25f * in + 1e-25f;
        if (++f->at[i] == f->len[i]) f->at[i] = 0;
    }
}

static int fdn_init(sp_fdn* f)
{
    memset(f, 0, sizeof *f);
    for (int i = 0; i < FDN_N; i++) {
        f->len[i] = k_fdn_len[i];
        f->line[i] = (float*)calloc((size_t)f->len[i], sizeof(float));
        if (!f->line[i]) return 0;
    }
    f->pre_len = (int)(SP_FS * 0.4f);
    f->pre = (float*)calloc((size_t)f->pre_len, sizeof(float));
    if (!f->pre) return 0;
    /* calibrate: the tail energy of output 0 for a unit impulse with T60 = 1 s everywhere */
    float g[FDN_N], out[4];
    for (int i = 0; i < FDN_N; i++) g[i] = powf(10.0f, -3.0f * (float)f->len[i] / SP_FS);
    double e = 0.0;
    for (int n = 0; n < (int)(SP_FS * 4.0f); n++) {
        fdn_tick(f, NULL, g, n == 0 ? 1.0f : 0.0f, out);
        e += (double)out[0] * out[0];
    }
    const double q1 = pow(10.0, -6.0 / SP_FS);
    f->k1 = (float)(e * (1.0 - q1));
    for (int i = 0; i < FDN_N; i++) { memset(f->line[i], 0, sizeof(float) * (size_t)f->len[i]); f->at[i] = 0; }
    return 1;
}

static float fdn_energy(const sp_fdn* f, float t60)
{
    const double q = pow(10.0, -6.0 / (SP_FS * (t60 > 0.05f ? t60 : 0.05f)));
    return (float)(f->k1 / (1.0 - q));
}

/* ------------------------------------------------------------------ IR building (worker thread, or inline) */

static void retire_push(sg_spatial* sp, sp_ir* ir)
{
    if (!ir) return;
    unsigned w = atomic_load_explicit(&sp->retire_w, memory_order_relaxed);
    unsigned r = atomic_load_explicit(&sp->retire_r, memory_order_acquire);
    if (w - r >= SP_RETIRE) return;   /* cannot happen (at most four IRs per source exist); then it leaks */
    sp->retire[w % SP_RETIRE] = ir;
    atomic_store_explicit(&sp->retire_w, w + 1, memory_order_release);
}

static void retire_drain(sg_spatial* sp)
{
    unsigned r = atomic_load_explicit(&sp->retire_r, memory_order_relaxed);
    unsigned w = atomic_load_explicit(&sp->retire_w, memory_order_acquire);
    while (r != w) {
        sp_ir* ir = sp->retire[r % SP_RETIRE];
        ir->next = sp->free_irs;
        sp->free_irs = ir;
        r++;
    }
    atomic_store_explicit(&sp->retire_r, r, memory_order_release);
}

static sp_ir* ir_alloc(sg_spatial* sp)
{
    sp_ir* ir = sp->free_irs;
    if (ir) { sp->free_irs = ir->next; return ir; }
    ir = (sp_ir*)calloc(1, sizeof *ir);
    if (!ir) return NULL;
    size_t n = (size_t)sp->head * 4 * SP_K, n2 = (size_t)sp->parts2 * 4 * SP_K2;
    ir->re = (float*)calloc(n, sizeof(float));
    ir->im = (float*)calloc(n, sizeof(float));
    ir->re2 = n2 ? (float*)calloc(n2, sizeof(float)) : NULL;
    ir->im2 = n2 ? (float*)calloc(n2, sizeof(float)) : NULL;
    if (!ir->re || !ir->im || (n2 && (!ir->re2 || !ir->im2))) { free(ir->re); free(ir->im); free(ir->re2); free(ir->im2); free(ir); return NULL; }
    sp->ir_count++;
    return ir;
}

static void ir_free(sp_ir* ir)
{
    if (!ir) return;
    free(ir->re);
    free(ir->im);
    free(ir->re2);
    free(ir->im2);
    free(ir);
}

/* acc[k0..k0+len) += w * bank */
static inline void bank_add(float* restrict re, float* restrict im, const float* restrict br, const float* restrict bi, int len, float w)
{
    if (w == 0.0f) return;
    for (int k = 0; k < len; k++) { re[k] += w * br[k]; im[k] += w * bi[k]; }
}

/* IR of one histogram (sp_job) into ir: per partition and order-1 channel, from the noise bank and the specular taps.
   Channels W, X, Y, Z over the world axes. For each band and each partition end the histogram gives the energy
   density e (relative to the direct sound at 1 m, per sample) and the direction moments m = (E dx, E dy, E dz) / E:
     W = sqrt(e) n0,   X = sqrt(e) (m_x n0 + sqrt((1 - |m|^2) / 3) n_x), likewise Y, Z
   a plane wave where |m| = 1 (all of it from one direction), an isotropic diffuse field where m = 0, with the
   energy of each channel right in between (SN3D: a diffuse field has a third of W's energy in each of X, Y, Z). */
/* the band envelopes at time t (from emission): W amplitude, the plane-wave part along the mean direction, the
   diffuse part (see ir_build) */
static void env_at(const sp_job* j, float t, float aw[8], float am[8][3], float ad[8])
{
    const float bin_s = j->bin_s > 0.0f ? j->bin_s : 0.005f;
    const int bins = (int)j->bins;
    const float x = t / bin_s - 0.5f;   /* in bins, between centres */
    int j0 = (int)floorf(x);
    float fr = x - (float)j0;
    for (int b = 0; b < 8; b++) {
        float e = 0.0f, mv[3] = { 0, 0, 0 };
        for (int s = 0; s < 2; s++) {
            int jj = j0 + s;
            float wgt = s ? fr : 1.0f - fr;
            if (x < 0.0f) { jj = 0; wgt = s ? 0.0f : 1.0f; }
            if (jj < 0 || jj >= bins || wgt == 0.0f) continue;
            const float* d = j->data + ((size_t)jj * 8 + b) * 4;
            e += wgt * d[0];
            mv[0] += wgt * d[3]; mv[1] += wgt * d[1]; mv[2] += wgt * d[2];   /* world x, y, z */
        }
        if (t >= (float)bins * bin_s) e = 0.0f;
        float dens = e > 0.0f ? e / (bin_s * SP_FS) : 0.0f;
        float a = sqrtf(dens);
        float m2 = 0.0f, v[3] = { 0, 0, 0 };
        if (e > 1e-30f) for (int c = 0; c < 3; c++) { v[c] = mv[c] / e; m2 += v[c] * v[c]; }
        if (m2 > 1.0f) { float sc = 1.0f / sqrtf(m2); for (int c = 0; c < 3; c++) v[c] *= sc; m2 = 1.0f; }
        aw[b] = a;
        for (int c = 0; c < 3; c++) am[b][c] = a * v[c];
        ad[b] = a * sqrtf((1.0f - m2) / 3.0f);
    }
}

/* one partition (of either level) of all four channels from a noise bank: envelopes e0 at its start and e1 at its end */
static void bank_partition(float* hre, float* him, int K, const float* bre, const float* bim, int tot, const int* k0s,
                           const int* lens, const int* offs, int segs, int seg,
                           const float* aw0, const float (*am0)[3], const float* ad0, const float* aw1, const float (*am1)[3], const float* ad1)
{
    for (int b = 0; b < 8; b++) {
        const int k0 = k0s[b], len = lens[b];
        const size_t fall = offs[b] + (size_t)seg * len, rise = offs[b] + ((size_t)segs + seg) * len;
        float* wr = hre + k0;
        float* wi = him + k0;
        bank_add(wr, wi, bre + fall, bim + fall, len, aw0[b]);
        bank_add(wr, wi, bre + rise, bim + rise, len, aw1[b]);
        for (int c = 0; c < 3; c++) {
            float* xr = hre + (size_t)(1 + c) * K + k0;
            float* xi = him + (size_t)(1 + c) * K + k0;
            bank_add(xr, xi, bre + fall, bim + fall, len, am0[b][c]);
            bank_add(xr, xi, bre + rise, bim + rise, len, am1[b][c]);
            const size_t nc = (size_t)(1 + c) * tot;
            bank_add(xr, xi, bre + nc + fall, bim + nc + fall, len, ad0[b]);
            bank_add(xr, xi, bre + nc + rise, bim + nc + rise, len, ad1[b]);
        }
    }
}

static void ir_build(sg_spatial* sp, int index, const sp_job* j, sp_ir* ir)
{
    const int P = sp->head, P2 = sp->parts2;
    ir->serial = j->serial;
    ir->parts = P;
    ir->parts2 = P2;
    memset(ir->re, 0, sizeof(float) * (size_t)P * 4 * SP_K);
    memset(ir->im, 0, sizeof(float) * (size_t)P * 4 * SP_K);
    if (P2) { memset(ir->re2, 0, sizeof(float) * (size_t)P2 * 4 * SP_K2); memset(ir->im2, 0, sizeof(float) * (size_t)P2 * 4 * SP_K2); }
    /* where in the noise the IR is cut from (per source and voice, so sources do not share one room's grain); a
       multiple of 4 segments, so the tail's segments of 1024 continue the very same noise */
    int span = (SP_BANK_P - P) / 4, span2 = SP_BANK2_P - 2 - P2;
    if (span2 < span) span = span2;
    if (span < 1) span = 1;
    const int off = 4 * (int)(((uint32_t)index * 37u + j->serial * 11u) % (uint32_t)span);
    float (*aw)[8] = sp->env_w, (*ad)[8] = sp->env_d;
    float (*am)[8][3] = sp->env_m;
    for (int p = 0; p <= P; p++) env_at(j, j->t_dir + (float)(p * SP_B) / SP_FS, aw[p], am[p], ad[p]);
    for (int p = 0; p < P; p++)
        bank_partition(ir->re + (size_t)p * 4 * SP_K, ir->im + (size_t)p * 4 * SP_K, SP_K, sp->bank_re, sp->bank_im, sp->bank_tot,
                       sp->bank_k0, sp->bank_len, sp->bank_off, SP_BANK_P, off + p,
                       aw[p], (const float (*)[3])am[p], ad[p], aw[p + 1], (const float (*)[3])am[p + 1], ad[p + 1]);
    if (P2) {
        float (*bw)[8] = sp->env2_w, (*bd)[8] = sp->env2_d;
        float (*bm)[8][3] = sp->env2_m;
        for (int q = 0; q <= P2; q++) env_at(j, j->t_dir + (float)(P * SP_B + q * SP_B2) / SP_FS, bw[q], bm[q], bd[q]);
        const int off2 = (off * SP_B + P * SP_B) / SP_B2;
        for (int q = 0; q < P2; q++)
            bank_partition(ir->re2 + (size_t)q * 4 * SP_K2, ir->im2 + (size_t)q * 4 * SP_K2, SP_K2, sp->bank2_re, sp->bank2_im,
                           sp->bank2_tot, sp->bank2_k0, sp->bank2_len, sp->bank2_off, SP_BANK2_P, off2 + q,
                           bw[q], (const float (*)[3])bm[q], bd[q], bw[q + 1], (const float (*)[3])bm[q + 1], bd[q + 1]);
    }
    /* early specular reflections: band-filtered impulses at their own times, encoded in their direction */
    if (j->n_spec > 0) {
        const int T = P * SP_B + P2 * SP_B2;
        uint64_t dirty = 0;
        for (int c = 0; c < 4; c++) memset(sp->synth_td + (size_t)c * SP_MAXP * SP_B, 0, sizeof(float) * (size_t)T);
        for (int s = 0; s < j->n_spec; s++) {
            const sg_spatial_path* q = &j->spec[s];
            const float t_rel = q->length_m / SG_SPATIAL_SPEED - j->t_dir;
            const int n0 = (int)lroundf(t_rel * SP_FS);
            if (n0 < 0 || n0 >= T) continue;
            const float inv = 1.0f / (q->length_m > 1.0f ? q->length_m : 1.0f);
            float gb[8];
            for (int b = 0; b < 8; b++) gb[b] = q->gain[b] * inv * powf(10.0f, -sp->air[b] * q->length_m / 20.0f);
            const float enc[4] = { 1.0f, q->dir[0], q->dir[1], q->dir[2] };
            for (int t = -SP_EQ_HALF; t <= SP_EQ_HALF; t++) {
                const int n = n0 + t;
                if (n < 0 || n >= T) continue;
                float v = 0.0f;
                for (int b = 0; b < 8; b++) v += gb[b] * sp->basis_t[b][t + SP_EQ_HALF];
                for (int c = 0; c < 4; c++) sp->synth_td[(size_t)c * SP_MAXP * SP_B + n] += v * enc[c];
                dirty |= n < P * SP_B ? 1ull << (n / SP_B) : 1ull << (32 + (n - P * SP_B) / SP_B2);
            }
        }
        for (int p = 0; p < P; p++) {
            if (!(dirty & (1ull << p))) continue;
            for (int c = 0; c < 4; c++) {
                memset(sp->synth_x, 0, sizeof sp->synth_x);
                memcpy(sp->synth_x, sp->synth_td + (size_t)c * SP_MAXP * SP_B + (size_t)p * SP_B, sizeof(float) * SP_B);
                dsp_rfft(&sp->fft, sp->synth_x, sp->synth_re, sp->synth_im, sp->synth_w);
                float* hr = ir->re + ((size_t)p * 4 + c) * SP_K;
                float* hi = ir->im + ((size_t)p * 4 + c) * SP_K;
                for (int k = 0; k < SP_K; k++) { hr[k] += sp->synth_re[k]; hi[k] += sp->synth_im[k]; }
            }
        }
        for (int q = 0; q < P2; q++) {
            if (!(dirty & (1ull << (32 + q)))) continue;
            for (int c = 0; c < 4; c++) {
                memset(sp->synth2_x, 0, sizeof sp->synth2_x);
                memcpy(sp->synth2_x, sp->synth_td + (size_t)c * SP_MAXP * SP_B + (size_t)P * SP_B + (size_t)q * SP_B2, sizeof(float) * SP_B2);
                dsp_rfft(&sp->fft2, sp->synth2_x, sp->synth2_re, sp->synth2_im, sp->synth2_w);
                float* hr = ir->re2 + ((size_t)q * 4 + c) * SP_K2;
                float* hi = ir->im2 + ((size_t)q * 4 + c) * SP_K2;
                for (int k = 0; k < SP_K2; k++) { hr[k] += sp->synth2_re[k]; hi[k] += sp->synth2_im[k]; }
            }
        }
    }
}

/* SGPU_AUDIO_IR_DUMP=<dir>: every IR as built, as 32-bit float WAVs: src<i>_s<serial>_<n>.wav (4 channels, order-1
   ACN/SN3D over the world axes W, Y, Z, X, i.e. the simulation's layout, in the IR's own time: 0 = the direct sound's
   arrival) and src<i>_s<serial>_<n>_bin.wav (the same decoded to the two ears with the listener's pose at build). */
static void wav_put(const char* path, const float* x, int frames, int ch)
{
    FILE* f = fopen(path, "wb");
    if (!f) return;
    uint32_t data = (uint32_t)frames * (uint32_t)ch * 4u, v;
    uint16_t w;
    fwrite("RIFF", 1, 4, f); v = 36 + data; fwrite(&v, 4, 1, f); fwrite("WAVEfmt ", 1, 8, f);
    v = 16; fwrite(&v, 4, 1, f); w = 3; fwrite(&w, 2, 1, f); w = (uint16_t)ch; fwrite(&w, 2, 1, f);
    v = 48000; fwrite(&v, 4, 1, f); v = 48000u * (uint32_t)ch * 4u; fwrite(&v, 4, 1, f); w = (uint16_t)(ch * 4); fwrite(&w, 2, 1, f);
    w = 32; fwrite(&w, 2, 1, f); fwrite("data", 1, 4, f); fwrite(&data, 4, 1, f);
    fwrite(x, 4, (size_t)frames * (size_t)ch, f);
    fclose(f);
}

static void ir_dump(sg_spatial* sp, int index, const sp_ir* ir)
{
    static int checked = 0;
    static const char* dir = NULL;
    if (!checked) { dir = getenv("SGPU_AUDIO_IR_DUMP"); if (dir && !dir[0]) dir = NULL; checked = 1; }
    if (!dir) return;
    const int P = ir->parts, T = P * SP_B + ir->parts2 * SP_B2;
    float* amb = (float*)calloc((size_t)T * 4, sizeof(float));      /* [n][4] in our order W, X, Y, Z (world) */
    float* bin = (float*)calloc((size_t)(T + SP_N) * 2, sizeof(float));
    float* x2 = (float*)calloc(SP_N2, sizeof(float));
    float* w2 = (float*)calloc(SP_N2, sizeof(float));
    if (!amb || !bin || !x2 || !w2) { free(amb); free(bin); free(x2); free(w2); return; }
    float x[SP_N], w[SP_N];
    for (int p = 0; p < P; p++)
        for (int c = 0; c < 4; c++) {
            dsp_irfft(&sp->fft, ir->re + ((size_t)p * 4 + c) * SP_K, ir->im + ((size_t)p * 4 + c) * SP_K, x, w);
            for (int n = 0; n < SP_B; n++) amb[((size_t)p * SP_B + n) * 4 + c] = x[n];
        }
    for (int q = 0; q < ir->parts2; q++)
        for (int c = 0; c < 4; c++) {
            dsp_irfft(&sp->fft2, ir->re2 + ((size_t)q * 4 + c) * SP_K2, ir->im2 + ((size_t)q * 4 + c) * SP_K2, x2, w2);
            for (int n = 0; n < SP_B2; n++) amb[((size_t)P * SP_B + (size_t)q * SP_B2 + n) * 4 + c] = x2[n];
        }
    /* binaural: rotated to the head (W, R, U, F) and convolved with the decoder's impulse responses */
    const float* m = sp->rot;
    float dec[2][4][SP_N];
    for (int e = 0; e < 2; e++)
        for (int c = 0; c < 4; c++) dsp_irfft(&sp->fft, sp->dec_re + (e * 4 + c) * SP_K, sp->dec_im + (e * 4 + c) * SP_K, dec[e][c], w);
    for (int n = 0; n < T; n++) {
        const float* a = amb + (size_t)n * 4;
        const float h[4] = { a[0], m[0] * a[1] + m[1] * a[2] + m[2] * a[3], m[3] * a[1] + m[4] * a[2] + m[5] * a[3],
                             m[6] * a[1] + m[7] * a[2] + m[8] * a[3] };
        for (int e = 0; e < 2; e++)
            for (int c = 0; c < 4; c++) {
                if (h[c] == 0.0f) continue;
                for (int k = 0; k < SP_B + 64; k++) bin[((size_t)n + k) * 2 + e] += h[c] * dec[e][c][k];
            }
    }
    /* file channel order: ACN W, Y, Z, X over the world axes as (x, y, z) */
    float* out = (float*)malloc(sizeof(float) * (size_t)T * 4);
    if (out) for (int n = 0; n < T; n++) {
        out[n * 4 + 0] = amb[n * 4 + 0]; out[n * 4 + 1] = amb[n * 4 + 2]; out[n * 4 + 2] = amb[n * 4 + 3]; out[n * 4 + 3] = amb[n * 4 + 1];
    }
    static unsigned count = 0;
    char path[1024];
    snprintf(path, sizeof path, "%s/src%d_s%u_%u.wav", dir, index, ir->serial, count);
    if (out) wav_put(path, out, T, 4);
    snprintf(path, sizeof path, "%s/src%d_s%u_%u_bin.wav", dir, index, ir->serial, count);
    wav_put(path, bin, T + SP_B, 2);
    count++;
    free(out); free(amb); free(bin); free(x2); free(w2);
}

/* build every IR whose histogram changed; returns how many */
static int build_pending(sg_spatial* sp)
{
    int built = 0;
    retire_drain(sp);
    for (int i = 0; i < SG_SPATIAL_MAX_SOURCES; i++) {
        if (!tb_fetch(&sp->job_tb[i])) continue;
        const sp_job* j = &sp->job[i * 3 + sp->job_tb[i].front];
        sp_ir* ir = ir_alloc(sp);
        if (!ir) continue;
        double t0 = sp_now_ns();
        ir_build(sp, i, j, ir);
        double us = (sp_now_ns() - t0) / 1000.0;
        ir_dump(sp, i, ir);
        if (sp_trace()) fprintf(stderr, "[spatial] IR for source %d (voice %u): %d bins, direct %.1f ms, built in %.0f us\n", i, j->serial, (int)j->bins, j->t_dir * 1000.0f, us);
        sp->stats.ir_built++;
        sp->stats.ir_us_avg += (us - sp->stats.ir_us_avg) * (sp->stats.ir_built < 16 ? 1.0 / sp->stats.ir_built : 1.0 / 16.0);
        if (us > sp->stats.ir_us_max) sp->stats.ir_us_max = us;
        sp_ir* old = atomic_exchange(&sp->pending[i], ir);
        if (old) { old->next = sp->free_irs; sp->free_irs = old; }
        built++;
    }
    return built;
}

#if SP_THREADS
#if defined(_WIN32)
static DWORD WINAPI worker_main(LPVOID arg)
#else
static void* worker_main(void* arg)
#endif
{
    sg_spatial* sp = (sg_spatial*)arg;
    while (atomic_load(&sp->run)) {
#if defined(_WIN32)
        if (!atomic_exchange(&sp->wake, 0)) Sleep(2);
#else
        pthread_mutex_lock(&sp->mu);
        if (!atomic_load(&sp->wake)) {
            struct timespec ts;
            clock_gettime(CLOCK_REALTIME, &ts);
            ts.tv_nsec += 10 * 1000000;
            if (ts.tv_nsec >= 1000000000) { ts.tv_sec++; ts.tv_nsec -= 1000000000; }
            pthread_cond_timedwait(&sp->cv, &sp->mu, &ts);
        }
        atomic_store(&sp->wake, 0);
        pthread_mutex_unlock(&sp->mu);
#endif
        build_pending(sp);
    }
#if defined(_WIN32)
    return 0;
#else
    return NULL;
#endif
}

static void worker_wake(sg_spatial* sp)
{
    if (!sp->thread_ok) return;
#if defined(_WIN32)
    atomic_store(&sp->wake, 1);
#else
    pthread_mutex_lock(&sp->mu);
    atomic_store(&sp->wake, 1);
    pthread_cond_signal(&sp->cv);
    pthread_mutex_unlock(&sp->mu);
#endif
}
#endif

/* ------------------------------------------------------------------ 5.1 (ITU-R BS.775: L +30, R -30, C 0, Ls +110, Rs -110)
 * Paths are panned by pairwise amplitude panning between the two loudspeakers around their azimuth (Pulkki, "Virtual
 * sound source positioning using vector base amplitude panning", JAES 1997), power normalised; what comes from above
 * or below spreads over all five as its horizontal part shrinks. The order-1 bus is decoded the AllRAD way (Zotter &
 * Frank, "All-round ambisonic panning and decoding", JAES 2012) in the horizontal plane: a max-rE sampling decoder onto
 * a regular ring of 12 virtual loudspeakers, each panned onto the real five with the same pairwise panning. */
static const float k_spk_az[5] = { 30.0f, -30.0f, 0.0f, 110.0f, -110.0f };   /* channels FL FR FC SL SR */
static const int k_spk_ch[5] = { 0, 1, 2, 4, 5 };

static void vbap_az(float az_deg, float g[6])
{
    for (int c = 0; c < 6; c++) g[c] = 0.0f;
    /* the speakers round the circle, counter-clockwise: Rs -110, R -30, C 0, L 30, Ls 110 */
    static const int ring[5] = { 4, 1, 2, 0, 3 };
    float a = fmodf(az_deg, 360.0f);
    if (a > 180.0f) a -= 360.0f;
    if (a < -180.0f) a += 360.0f;
    for (int k = 0; k < 5; k++) {
        const int s0 = ring[k], s1 = ring[(k + 1) % 5];
        float a0 = k_spk_az[s0], a1 = k_spk_az[s1];
        if (a1 < a0) a1 += 360.0f;             /* the pair behind: Ls 110 .. Rs 250 */
        float x = a;
        if (x < a0) x += 360.0f;
        if (x < a0 || x > a1) continue;
        /* solve p = g0 l0 + g1 l1 in 2-D */
        const float r0 = a0 * SP_PI / 180.0f, r1 = a1 * SP_PI / 180.0f, rx = x * SP_PI / 180.0f;
        const float l0x = cosf(r0), l0y = sinf(r0), l1x = cosf(r1), l1y = sinf(r1), px = cosf(rx), py = sinf(rx);
        const float det = l0x * l1y - l0y * l1x;
        float g0 = (px * l1y - py * l1x) / det, g1 = (l0x * py - l0y * px) / det;
        if (g0 < 0.0f) g0 = 0.0f;
        if (g1 < 0.0f) g1 = 0.0f;
        const float n = sqrtf(g0 * g0 + g1 * g1);
        if (n > 1e-9f) { g0 /= n; g1 /= n; }
        g[k_spk_ch[s0]] = g0;
        g[k_spk_ch[s1]] = g1;
        return;
    }
}

/* head-frame direction -> the six channel gains (LFE 0) */
static void vbap_dir(float r, float u, float f, float g[6])
{
    const float len = sqrtf(r * r + u * u + f * f), h = sqrtf(r * r + f * f);
    if (len < 1e-9f) { for (int c = 0; c < 6; c++) g[c] = 0.0f; g[2] = 1.0f; return; }
    vbap_az(atan2f(-r, f) * 180.0f / SP_PI, g);
    const float hh = (h / len) * (h / len), spread = sqrtf((1.0f - hh) / 5.0f);
    for (int k = 0; k < 5; k++) {
        float* c = &g[k_spk_ch[k]];
        *c = sqrtf(hh * *c * *c + spread * spread);
    }
}

static void speaker_decoder(sg_spatial* sp)
{
    /* D[ch][c]: virtual ring j at 30 j degrees, s_j = (W + 2 a1 (R r_j + F f_j)) / 12 with a1 = cos(pi / 4) (max-rE,
       order 1 in 2-D), then pairwise panning of each s_j; scaled so a plane wave keeps its power */
    float D[6][4] = { { 0 } };
    const float a1 = 0.70710678f;
    for (int j = 0; j < 12; j++) {
        const float az = 30.0f * (float)j, ra = az * SP_PI / 180.0f;
        const float rj = -sinf(ra), fj = cosf(ra);
        float g[6];
        vbap_az(az, g);
        for (int ch = 0; ch < 6; ch++) {
            D[ch][0] += g[ch] / 12.0f;
            D[ch][1] += g[ch] * 2.0f * a1 * rj / 12.0f;
            D[ch][3] += g[ch] * 2.0f * a1 * fj / 12.0f;
        }
    }
    /* power of a frontal plane wave (W = 1, F = 1) */
    double pw = 0.0;
    for (int ch = 0; ch < 6; ch++) { double y = D[ch][0] + D[ch][3]; pw += y * y; }
    const float sc = pw > 0.0 ? (float)(1.0 / sqrt(pw)) : 1.0f;
    for (int ch = 0; ch < 6; ch++)
        for (int c = 0; c < 4; c++)
            for (int k = 0; k < SP_K; k++) {
                sp->dec_re[(ch * 4 + c) * SP_K + k] = D[ch][c] * sc * sp->base_re[k];
                sp->dec_im[(ch * 4 + c) * SP_K + k] = D[ch][c] * sc * sp->base_im[k];
            }
}

/* ------------------------------------------------------------------ create / destroy */

sg_spatial* sg_spatial_create(const sg_spatial_config* cfg)
{
    sg_spatial* sp = (sg_spatial*)calloc(1, sizeof *sp);
    if (!sp) return NULL;
    sp->cfg = *cfg;
    sp->strength = sp->strength_now = 1.0f;
    if (sp->cfg.ir_seconds <= 0.0f) sp->cfg.ir_seconds = 0.15f;
    int parts = (int)ceilf(sp->cfg.ir_seconds * SP_FS / SP_B);
    sp->cfg.ir_parts = parts < 2 ? 2 : parts > SP_MAXP ? SP_MAXP : parts;
    /* up to SP_HEAD partitions of 256, the rest of the IR in partitions of 1024 */
    sp->head = sp->cfg.ir_parts <= SP_HEAD ? sp->cfg.ir_parts : SP_HEAD;
    sp->parts2 = sp->cfg.ir_parts <= SP_HEAD ? 0 : (sp->cfg.ir_parts * SP_B - SP_HEAD * SP_B + SP_B2 - 1) / SP_B2;
    if (sp->cfg.no_tail_level) { sp->head = sp->cfg.ir_parts; sp->parts2 = 0; }
    if (sp->cfg.epoch_blocks <= 0) sp->cfg.epoch_blocks = 12;
    sp->cfg.epoch_blocks = (sp->cfg.epoch_blocks + 3) / 4 * 4;   /* epochs start on windows of the tail */
    if (sp->cfg.epoch_blocks < 8) sp->cfg.epoch_blocks = 8;
    int ok = dsp_fft_init(&sp->fft, SP_N) && dsp_fft_init(&sp->fft2, SP_N2);
    if (ok) make_basis(sp);
    sp->hrtf_ok = ok && dsp_hrtf_init(&sp->hrtf, &sp->fft);
    sp->dec_re = (float*)calloc(6 * 4 * SP_K, sizeof(float));
    sp->dec_im = (float*)calloc(6 * 4 * SP_K, sizeof(float));
    ok = ok && sp->dec_re && sp->dec_im;
    sp->nch = sp->cfg.speakers == 6 ? 6 : 2;
    if (sp->nch == 6) {
        sp->cfg.hrtf = 0;
        if (ok) speaker_decoder(sp);
    } else if (ok && sp->hrtf_ok && sp->cfg.hrtf) ok = dsp_hrtf_decoder(&sp->hrtf, &sp->fft, sp->dec_re, sp->dec_im);
    else if (ok) {
        /* stereo: virtual cardioids to the left and right: L = (W - R) / 2, R = (W + R) / 2, with the base delay */
        for (int k = 0; k < SP_K; k++) {
            sp->dec_re[(0 * 4 + 0) * SP_K + k] = 0.5f * sp->base_re[k]; sp->dec_im[(0 * 4 + 0) * SP_K + k] = 0.5f * sp->base_im[k];
            sp->dec_re[(0 * 4 + 1) * SP_K + k] = -0.5f * sp->base_re[k]; sp->dec_im[(0 * 4 + 1) * SP_K + k] = -0.5f * sp->base_im[k];
            sp->dec_re[(1 * 4 + 0) * SP_K + k] = 0.5f * sp->base_re[k]; sp->dec_im[(1 * 4 + 0) * SP_K + k] = 0.5f * sp->base_im[k];
            sp->dec_re[(1 * 4 + 1) * SP_K + k] = 0.5f * sp->base_re[k]; sp->dec_im[(1 * 4 + 1) * SP_K + k] = 0.5f * sp->base_im[k];
        }
    }
    if (!sp->hrtf_ok) sp->cfg.hrtf = 0;
    for (int b = 0; b < 8; b++) sp->air[b] = dsp_air_db_per_m(b);
    ok = ok && make_bank(sp);
    sp->synth_td = (float*)calloc((size_t)4 * SP_MAXP * SP_B, sizeof(float));
    sp->job = (sp_job*)calloc((size_t)SG_SPATIAL_MAX_SOURCES * 3, sizeof(sp_job));
    ok = ok && sp->synth_td && sp->job && fdn_init(&sp->fdn);
    for (int i = 0; i < SG_SPATIAL_SOURCES && ok; i++) {
        sp_src* s = &sp->src[i];
        s->line = (float*)calloc(SP_LINE, sizeof(float));
        ok = s->line != NULL;
        if (ok && i < SG_SPATIAL_MAX_SOURCES) {
            s->fdl_re = (float*)calloc((size_t)SP_MAXP * SP_K, sizeof(float));
            s->fdl_im = (float*)calloc((size_t)SP_MAXP * SP_K, sizeof(float));
            ok = s->fdl_re && s->fdl_im;
            if (ok && sp->parts2) {
                s->fdl2_re = (float*)calloc((size_t)SP_MAXP2 * SP_K2, sizeof(float));
                s->fdl2_im = (float*)calloc((size_t)SP_MAXP2 * SP_K2, sizeof(float));
                ok = s->fdl2_re && s->fdl2_im;
            }
            s->w2_last = -1000;
        }
        tb_init(&sp->par_tb[i]);
    }
    for (int i = 0; i < SG_SPATIAL_MAX_SOURCES; i++) { tb_init(&sp->job_tb[i]); atomic_init(&sp->pending[i], NULL); }
    tb_init(&sp->rev_tb);
    atomic_init(&sp->retire_w, 0u);
    atomic_init(&sp->retire_r, 0u);
    if (!ok) { sg_spatial_destroy(sp); return NULL; }
    /* identity pose: world x right, y up, -z ahead */
    sp->lfwd[2] = -1.0f; sp->lup[1] = 1.0f;
    const float rot[9] = { 1, 0, 0, 0, 1, 0, 0, 0, -1 };
    memcpy(sp->rot, rot, sizeof rot);
    memcpy(sp->rot_prev, rot, sizeof rot);
    for (int k = 0; k < 3; k++) memcpy(sp->rev[k].rot, rot, sizeof rot);
    for (int b = 0; b < 8; b++) { sp->t60[b] = sp->t60_now[b] = 0.5f; }
    /* slow start: convolutions are granted one at a time while the load stays low (fixed budget: all at once) */
    sp->conv_limit = sp->cfg.fixed_budget ? SG_SPATIAL_MAX_SOURCES : 8;
    sp->serial_next = 1;
#if SP_THREADS
    atomic_init(&sp->run, 0);
    atomic_init(&sp->wake, 0);
    if (!sp->cfg.synchronous) {
        atomic_store(&sp->run, 1);
#if defined(_WIN32)
        sp->thread = CreateThread(NULL, 0, worker_main, sp, 0, NULL);
        sp->thread_ok = sp->thread != NULL;
#else
        pthread_mutex_init(&sp->mu, NULL);
        pthread_cond_init(&sp->cv, NULL);
        sp->thread_ok = pthread_create(&sp->thread, NULL, worker_main, sp) == 0;
#endif
        if (!sp->thread_ok) atomic_store(&sp->run, 0);
    }
#endif
    return sp;
}

void sg_spatial_destroy(sg_spatial* sp)
{
    if (!sp) return;
#if SP_THREADS
    if (sp->thread_ok) {
        atomic_store(&sp->run, 0);
        worker_wake(sp);
#if defined(_WIN32)
        WaitForSingleObject(sp->thread, INFINITE);
        CloseHandle(sp->thread);
#else
        pthread_join(sp->thread, NULL);
        pthread_mutex_destroy(&sp->mu);
        pthread_cond_destroy(&sp->cv);
#endif
    }
#endif
    /* every IR is in exactly one place: a source (cur / old), pending, the retire ring or the free list */
    retire_drain(sp);
    for (int i = 0; i < SG_SPATIAL_SOURCES; i++) {
        sp_src* s = &sp->src[i];
        free(s->line);
        free(s->fdl_re);
        free(s->fdl_im);
        free(s->fdl2_re);
        free(s->fdl2_im);
        ir_free(s->ir_next);
        ir_free(s->ir);
        ir_free(s->ir_old);
        if (i < SG_SPATIAL_MAX_SOURCES) ir_free(atomic_exchange(&sp->pending[i], NULL));
    }
    while (sp->free_irs) { sp_ir* n = sp->free_irs->next; ir_free(sp->free_irs); sp->free_irs = n; }
    for (int i = 0; i < FDN_N; i++) free(sp->fdn.line[i]);
    free(sp->fdn.pre);
    free(sp->bank_re); free(sp->bank_im);
    free(sp->bank2_re); free(sp->bank2_im);
    dsp_fft_free(&sp->fft2);
    free(sp->synth_td);
    free(sp->job);
    free(sp->dec_re); free(sp->dec_im);
    dsp_hrtf_free(&sp->hrtf);
    dsp_fft_free(&sp->fft);
    free(sp);
}

/* ------------------------------------------------------------------ game thread: voices (audio.c) */

static void head_from_world(const sg_spatial* sp, const float w[3], float h[3])
{
    h[0] = sp->rot[0] * w[0] + sp->rot[1] * w[1] + sp->rot[2] * w[2];
    h[1] = sp->rot[3] * w[0] + sp->rot[4] * w[1] + sp->rot[5] * w[2];
    h[2] = sp->rot[6] * w[0] + sp->rot[7] * w[1] + sp->rot[8] * w[2];
}

static void world_of(const sg_spatial* sp, const float h[3], float w[3])
{
    for (int c = 0; c < 3; c++) w[c] = sp->lpos[c] + sp->rot[0 + c] * h[0] + sp->rot[3 + c] * h[1] + sp->rot[6 + c] * h[2];
}

static float dist3(const float* a, const float* b)
{
    const float x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2];
    return sqrtf(x * x + y * y + z * z);
}

uint32_t sg_spatial_voice_begin(sg_spatial* sp, uint32_t index, uint32_t gen3, int acoustic, int doppler)
{
    return sg_spatial_voice_begin_at(sp, index, gen3, acoustic, doppler, NULL);
}

/* The simulation answers a new voice two or three frames after it starts, and a one-shot (a click, a shot, a step) is
   often over by then: its room would never be heard. So a new voice starts with what is known: the same source's
   last results when it sounds again where it was (a voice slot repeating a sound: the IR is kept, only the
   generation changes), else a copy of the nearest recent source's last histogram (rebuilt for this one at once). */
uint32_t sg_spatial_voice_begin_at(sg_spatial* sp, uint32_t index, uint32_t gen3, int acoustic, int doppler, const float pos_head_m[3])
{
    if (!sp || index >= SG_SPATIAL_SOURCES) return 0;
    struct sp_game* g = &sp->g[index];
    float w[3] = { 0, 0, 0 };
    if (pos_head_m) world_of(sp, pos_head_m, w);
    acoustic = acoustic && index < SG_SPATIAL_MAX_SOURCES;
    if (pos_head_m && acoustic && g->acoustic && g->has_job && g->wpos_ok && (g->active || sp->now - g->t_end < 2.0) && dist3(g->wpos, w) < 2.0f) {
        g->active = 1;
        g->gen3 = gen3 & 7u;
        g->doppler = doppler;
        g->have_pos = 0;
        g->dirty = 1;
        if (sp_trace()) fprintf(stderr, "[spatial] voice %u: index %u again where it was (%.1f %.1f %.1f)\n", g->serial, index, w[0], w[1], w[2]);
        return g->serial;
    }
    int from = -1;
    if (pos_head_m && acoustic) {
        float best = 4.0f;
        for (int k = 0; k < SG_SPATIAL_MAX_SOURCES; k++) {
            const struct sp_game* o = &sp->g[k];
            if ((uint32_t)k == index || !o->has_job || !(o->active || sp->now - o->t_end < 5.0)) continue;
            /* not from a position worked out before the listener jumped: after a teleport a clap in the stone hall
               borrowed the bathroom fan's paths through three walls and was silent until its own results came */
            if (!o->wpos_ok) continue;
            const float d = dist3(o->wpos, w);
            if (d < best) { best = d; from = k; }
        }
    }
    memset(g, 0, sizeof *g);
    g->active = 1;
    g->acoustic = acoustic && index < SG_SPATIAL_MAX_SOURCES;
    g->gen3 = gen3 & 7u;
    g->doppler = doppler;
    g->serial = sp->serial_next++;
    for (int b = 0; b < 8; b++) g->g0[b] = 1.0f;
    g->falloff = 1.0f;
    g->scale = 1.0f;
    g->dirty = 1;
    if (pos_head_m) { memcpy(g->wpos, w, sizeof w); g->wpos_ok = 1; }
    if (sp_trace()) fprintf(stderr, "[spatial] voice %u: index %u at (%.1f %.1f %.1f), %s %d\n", g->serial, index, w[0], w[1], w[2], from >= 0 ? "borrows from" : "fresh", from);
    if (from < 0 && pos_head_m && g->acoustic && sp->room_ok) {
        /* nothing near has results: the room the listener stands in (its own response). A clap, a step or a shout
           near the player is in that room; one far off is heard through walls the direct path will find in two or
           three frames, but with the room's answer rather than bone dry meanwhile */
        sp_job* j = &sp->job[index * 3 + sp->job_tb[index].back];
        *j = sp->room_job;
        j->serial = g->serial;
        const float d = sqrtf(pos_head_m[0] * pos_head_m[0] + pos_head_m[1] * pos_head_m[1] + pos_head_m[2] * pos_head_m[2]);
        j->t_dir = d / SG_SPATIAL_SPEED;
        /* the room's answer is for a source 1 m from the ears; this one is d away, and the renderer scales every
           voice's IR by falloff x d (its histogram carries the physical 1 / d^2): without 1 / d^2 here a fresh sound
           30 m off rang 30 dB too loud */
        const float dd = d > 1.0f ? d : 1.0f, k2 = 1.0f / (dd * dd), k1 = 1.0f / dd;
        for (uint32_t i = 0; i < j->bins * 32; i++) j->data[i] *= k2;
        for (int k = 0; k < j->n_spec; k++) for (int b = 0; b < 8; b++) j->spec[k].gain[b] *= k1;
        tb_publish(&sp->job_tb[index]);
        g->last_job = *j;
        g->has_job = 1;
        g->n_spec = j->n_spec;   /* its echoes until its own paths come (set_reflections copies them into later jobs) */
        memcpy(g->spec, j->spec, sizeof(sg_spatial_path) * (size_t)j->n_spec);
        for (int b = 0; b < 8; b++) g->late[b] = sp->room_lat[b] * k2;
        g->late_mean = sp->room_late_mean * k2;
        g->early_mean = sp->room_early_mean * k2;
        g->has_refl = 1;
        if (sp_trace()) fprintf(stderr, "[spatial] voice %u: starts from the listener's room\n", g->serial);
#if SP_THREADS
        worker_wake(sp);
#endif
    }
    if (from >= 0) {
        const struct sp_game* o = &sp->g[from];
        sp_job* j = &sp->job[index * 3 + sp->job_tb[index].back];
        *j = o->last_job;
        j->serial = g->serial;
        const float d = sqrtf(pos_head_m[0] * pos_head_m[0] + pos_head_m[1] * pos_head_m[1] + pos_head_m[2] * pos_head_m[2]);
        j->t_dir = d / SG_SPATIAL_SPEED;
        tb_publish(&sp->job_tb[index]);
        g->last_job = *j;
        g->has_job = 1;
        /* and its paths: a source next to another is hidden by the same walls and heard through the same openings
           (without this a new one-shot plays free field for the two or three frames before its own results) */
        if (o->have_paths) {
            memcpy(g->g0, o->g0, sizeof g->g0);
            g->n_open = o->n_open;
            memcpy(g->open, o->open, sizeof g->open);
            for (int k = 0; k < g->n_open; k++) g->open[k].rate = 0.0f;
            g->n_spec = o->n_spec;
            memcpy(g->spec, o->spec, sizeof g->spec);
            g->have_paths = 1;
        }
        memcpy(g->late, o->late, sizeof g->late);
        g->late_mean = o->late_mean;
        g->early_mean = o->early_mean;
        g->has_refl = 1;
#if SP_THREADS
        worker_wake(sp);
#endif
    }
    return g->serial;
}

void sg_spatial_voice_set(sg_spatial* sp, uint32_t index, const float pos_head_m[3], float falloff, float legacy_send, double now)
{
    if (!sp || index >= SG_SPATIAL_SOURCES || !sp->g[index].active) return;
    struct sp_game* g = &sp->g[index];
    const float d = sqrtf(pos_head_m[0] * pos_head_m[0] + pos_head_m[1] * pos_head_m[1] + pos_head_m[2] * pos_head_m[2]);
    if (g->have_pos && now > g->t_pos + 1e-4) {
        /* the rate the path length changes at, from the records (smoothed: records come at 60 Hz, frames at 144) */
        float r = (float)((d - g->dist) / (now - g->t_pos));
        if (fabsf(d - g->dist) > 5.0f) r = 0.0f;   /* a jump, not a motion */
        g->rate += (r - g->rate) * 0.5f;
    } else if (!g->have_pos) g->rate = 0.0f;
    if (!g->have_pos || now > g->t_pos + 1e-4) { g->dist = d; g->t_pos = now; }
    memcpy(g->pos, pos_head_m, sizeof g->pos);
    world_of(sp, pos_head_m, g->wpos);
    g->wpos_ok = 1;
    g->have_pos = 1;
    g->falloff = falloff;
    g->scale = falloff * (d > 1.0f ? d : 1.0f);
    g->legacy = legacy_send;
    g->dirty = 1;
}

void sg_spatial_voice_end(sg_spatial* sp, uint32_t index)
{
    if (!sp || index >= SG_SPATIAL_SOURCES) return;
    sp->g[index].active = 0;
    sp->g[index].t_end = sp->now;
    sp->g[index].dirty = 1;
}

int sg_spatial_voice_live(sg_spatial* sp, uint32_t index, uint32_t serial)
{
    return sp && index < SG_SPATIAL_SOURCES && sp->g[index].active && sp->g[index].serial == serial;
}

/* ------------------------------------------------------------------ game thread: the simulation (acoustics) */

void sg_spatial_set_listener(sg_spatial* sp, const float pos[3], const float fwd[3], const float up[3], const float vel[3])
{
    if (!sp) return;
    float f[3] = { fwd[0], fwd[1], fwd[2] }, u[3] = { up[0], up[1], up[2] };
    float fl = sqrtf(f[0] * f[0] + f[1] * f[1] + f[2] * f[2]);
    if (fl < 1e-6f) return;
    for (int i = 0; i < 3; i++) f[i] /= fl;
    /* up made orthogonal to forward, right = forward x up (engine space is right-handed, +Y up) */
    float d = u[0] * f[0] + u[1] * f[1] + u[2] * f[2];
    for (int i = 0; i < 3; i++) u[i] -= d * f[i];
    float ul = sqrtf(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]);
    if (ul < 1e-6f) { u[0] = 0; u[1] = 1; u[2] = 0; ul = 1; }
    for (int i = 0; i < 3; i++) u[i] /= ul;
    float r[3] = { f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0] };
    const float rot[9] = { r[0], r[1], r[2], u[0], u[1], u[2], f[0], f[1], f[2] };
    /* the listener jumped (a teleport, a cut): the world positions worked out with the pose before it are wrong for
       records that came after the jump (records are head-relative and arrive every frame, the pose an update or two
       later), so nobody borrows from them until their next record (sg_spatial_voice_begin_at) */
    const float jx = pos[0] - sp->lpos[0], jy = pos[1] - sp->lpos[1], jz = pos[2] - sp->lpos[2];
    if (jx * jx + jy * jy + jz * jz > 4.0f) {
        for (int i = 0; i < SG_SPATIAL_SOURCES; i++) sp->g[i].wpos_ok = 0;
        sp->room_ok = 0;   /* the room answer is the old place's until the next sg_spatial_set_room */
    }
    memcpy(sp->rot, rot, sizeof rot);
    memcpy(sp->lpos, pos, sizeof sp->lpos);
    memcpy(sp->lfwd, f, sizeof sp->lfwd);
    memcpy(sp->lup, u, sizeof sp->lup);
    if (vel) memcpy(sp->lvel, vel, sizeof sp->lvel);
}

static int sp_trace(void)
{
    static int t = -1;
    if (t < 0) { const char* e = getenv("SGPU_AUDIO_TRACE"); t = e && e[0] == '1'; }
    return t;
}

/* is this post for the voice the index has now (or had last: the results of a one-shot that already ended still
   shape its tail and the next sound there)? */
static struct sp_game* game_src(sg_spatial* sp, uint32_t index, uint32_t gen)
{
    if (!sp || index >= SG_SPATIAL_MAX_SOURCES) return NULL;
    struct sp_game* g = &sp->g[index];
    if (!g->acoustic || (gen & 7u) != g->gen3) {
        if (sp_trace()) fprintf(stderr, "[spatial] post for %u gen %u ignored (%s, gen %u)\n", index, gen & 7u, g->acoustic ? "acoustic" : "not acoustic", g->gen3);
        return NULL;
    }
    return g;
}

void sg_spatial_set_paths(sg_spatial* sp, uint32_t index, uint32_t gen, const sg_spatial_path* paths, uint32_t n)
{
    struct sp_game* g = game_src(sp, index, gen);
    if (!g) return;
    g->have_paths = 1;
    for (int b = 0; b < 8; b++) g->g0[b] = 0.0f;   /* no kind 0: blocked */
    int no = 0, ns = 0;
    sp_open open_prev[SP_OPENINGS];
    int n_prev = g->n_open;
    memcpy(open_prev, g->open, sizeof open_prev);
    for (uint32_t i = 0; i < n && i < SG_SPATIAL_MAX_PATHS; i++) {
        const sg_spatial_path* q = &paths[i];
        if (q->kind == SG_SPATIAL_PATH_DIRECT) {
            for (int b = 0; b < 8; b++) g->g0[b] = q->gain[b] < 0.0f ? 0.0f : q->gain[b];
        } else if (q->kind == SG_SPATIAL_PATH_OPENING && no < SP_OPENINGS) {
            sp_open* o = &g->open[no];
            o->len = q->length_m;
            memcpy(o->dir, q->dir, sizeof o->dir);
            memcpy(o->g, q->gain, sizeof o->g);
            o->t = sp->now;
            o->rate = 0.0f;
            if (no < n_prev && fabsf(open_prev[no].len - q->length_m) < 3.0f && sp->now > open_prev[no].t + 1e-3)
                o->rate = open_prev[no].rate + ((float)((q->length_m - open_prev[no].len) / (sp->now - open_prev[no].t)) - open_prev[no].rate) * 0.5f;
            no++;
        } else if (q->kind == SG_SPATIAL_PATH_SPECULAR && ns < SP_SPEC) {
            g->spec[ns++] = *q;
        }
    }
    g->n_open = no;
    g->n_spec = ns;
    g->dirty = 1;
}

void sg_spatial_set_reflections(sg_spatial* sp, uint32_t index, uint32_t gen, const float* data, uint32_t bins,
                                float bin_s, const float late[8], double sim_time)
{
    (void)sim_time;
    struct sp_game* g = game_src(sp, index, gen);
    if (!g || !data) return;
    if (bins > SG_SPATIAL_MAX_BINS) bins = SG_SPATIAL_MAX_BINS;
    if (!(bin_s > 0.0f)) bin_s = 0.005f;
    sp_job* j = &sp->job[index * 3 + sp->job_tb[index].back];
    j->serial = g->serial;
    j->bins = bins;
    j->bin_s = bin_s;
    j->t_dir = g->dist / SG_SPATIAL_SPEED;
    j->n_spec = g->n_spec;
    memcpy(j->spec, g->spec, sizeof(sg_spatial_path) * (size_t)g->n_spec);
    memcpy(j->data, data, sizeof(float) * bins * 32);
    tb_publish(&sp->job_tb[index]);
    g->last_job = *j;
    g->has_job = 1;
    /* what the convolution does not cover goes to the late reverb: the given tail and the bins past the IR's end */
    const float end = j->t_dir + (float)(sp->head * SP_B + sp->parts2 * SP_B2) / SP_FS;
    float mean = 0.0f, early = 0.0f;
    for (int b = 0; b < 8; b++) {
        for (uint32_t k = 0; k < bins; k++) {
            float t0 = (float)k * bin_s, t1 = t0 + bin_s;
            float part = t1 <= end ? 1.0f : t0 >= end ? 0.0f : (end - t0) / bin_s;
            early += part * data[(k * 8 + b) * 4] / 8.0f;
        }
        float e = late ? late[b] : 0.0f;
        for (uint32_t k = 0; k < bins; k++) {
            float t0 = (float)k * bin_s, t1 = t0 + bin_s;
            float part = t1 <= end ? 0.0f : t0 >= end ? 1.0f : (t1 - end) / bin_s;
            e += part * data[(k * 8 + b) * 4];
        }
        g->late[b] = e > 0.0f ? e : 0.0f;
        mean += g->late[b] / 8.0f;
    }
    g->late_mean = mean;
    g->early_mean = early;
    g->has_refl = 1;
    g->dirty = 1;
#if SP_THREADS
    worker_wake(sp);
#endif
}

void sg_spatial_set_room(sg_spatial* sp, const float* data, uint32_t bins, float bin_s, const float late[8],
                         const sg_spatial_path* spec, uint32_t n_spec)
{
    if (!sp || !data) return;
    if (bins > SG_SPATIAL_MAX_BINS) bins = SG_SPATIAL_MAX_BINS;
    if (!(bin_s > 0.0f)) bin_s = 0.005f;
    sp_job* j = &sp->room_job;
    memset(j, 0, offsetof(sp_job, data));
    j->bins = bins;
    j->bin_s = bin_s;
    /* the listener's early echoes (a wall 22 m off: a clap comes back 128 ms later) */
    for (uint32_t k = 0; spec && k < n_spec && j->n_spec < SP_SPEC; k++)
        if (spec[k].kind == SG_SPATIAL_PATH_SPECULAR) j->spec[j->n_spec++] = spec[k];
    memcpy(j->data, data, sizeof(float) * bins * 32);
    /* the early / late split as sg_spatial_set_reflections makes it, for a source at the ears */
    const float end = (float)(sp->head * SP_B + sp->parts2 * SP_B2) / SP_FS;
    float mean = 0.0f, early = 0.0f;
    for (int b = 0; b < 8; b++) {
        float e = late ? late[b] : 0.0f;
        for (uint32_t k = 0; k < bins; k++) {
            float t0 = (float)k * bin_s, t1 = t0 + bin_s;
            float in = t1 <= end ? 1.0f : t0 >= end ? 0.0f : (end - t0) / bin_s;
            early += in * data[(k * 8 + b) * 4] / 8.0f;
            e += (1.0f - in) * data[(k * 8 + b) * 4];
        }
        sp->room_lat[b] = e > 0.0f ? e : 0.0f;
        mean += sp->room_lat[b] / 8.0f;
    }
    sp->room_late_mean = mean;
    sp->room_early_mean = early;
    sp->room_ok = early + mean > 0.0f;
}

void sg_spatial_set_reverb(sg_spatial* sp, const float t60[8], const float sh_weight[4], float mixing_time_s)
{
    (void)mixing_time_s;
    if (!sp || !t60) return;
    /* the late field's direction: the first-order moments over W (world y, z, x in the ACN slots), at most 1 */
    float v[3] = { 0, 0, 0 };
    if (sh_weight && sh_weight[0] > 1e-12f) {
        v[0] = sh_weight[3] / sh_weight[0]; v[1] = sh_weight[1] / sh_weight[0]; v[2] = sh_weight[2] / sh_weight[0];
        float l = sqrtf(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
        if (l > 1.0f) for (int c = 0; c < 3; c++) v[c] /= l;
    }
    memcpy(sp->late_dir, v, sizeof sp->late_dir);
    for (int b = 0; b < 8; b++) sp->t60[b] = t60[b] < 0.05f ? 0.05f : t60[b] > 20.0f ? 20.0f : t60[b];
    if (!sp->have_t60) memcpy(sp->t60_now, sp->t60, sizeof sp->t60);
    sp->have_t60 = 1;
}

void sg_spatial_set_strength(sg_spatial* sp, float strength, int at_once)
{
    if (!sp || !(strength >= 0.0f)) return;      /* (nor what isn't a number) */
    sp->strength = strength > 1.0f ? 1.0f : strength;
    if (at_once) sp->strength_now = sp->strength;
}
float sg_spatial_strength(const sg_spatial* sp) { return sp ? sp->strength_now : 1.0f; }

/* ------------------------------------------------------------------ game thread: once per frame */

void sg_spatial_update(sg_spatial* sp, double now)
{
    if (!sp) return;
    if (sp->strength_now != sp->strength) {
        /* (down within a tenth of a second, back within four: a room that steps aside for a sound that matters) */
        const float off = sp->strength - sp->strength_now, dt = (float)(now - sp->now);
        sp->strength_now = fabsf(off) < 1e-3f ? sp->strength : sp->strength_now + off * (1.0f - expf(-(dt > 0.0f ? dt : 0.0f) / (off < 0.0f ? 0.035f : 0.13f)));
    }
    const float strong = sp->strength_now;
    sp->now = now;
    /* priorities: the louder (scale^2 x late energy) the sooner a source keeps its convolution under load */
    int order[SG_SPATIAL_MAX_SOURCES], n = 0;
    for (int i = 0; i < SG_SPATIAL_MAX_SOURCES; i++) {
        struct sp_game* g = &sp->g[i];
        g->priority = g->active && g->has_refl ? g->scale * g->scale * (g->late_mean + 1e-6f) : 0.0f;
        order[n++] = i;
    }
    for (int a = 1; a < n; a++) {
        int v = order[a], b = a - 1;
        while (b >= 0 && sp->g[order[b]].priority < sp->g[v].priority) { order[b + 1] = order[b]; b--; }
        order[b + 1] = v;
    }
    int rank[SG_SPATIAL_MAX_SOURCES];
    for (int r = 0; r < n; r++) rank[order[r]] = r;
    /* the late field: per band, the sources' energies summed, the FDN's own energy taken out */
    double num[8] = { 0 }, den = 0.0, lsum = 0.0;
    int lcount = 0;
    for (int i = 0; i < SG_SPATIAL_MAX_SOURCES; i++) {
        struct sp_game* g = &sp->g[i];
        /* a voice that just ended still rings in the late reverb: it counts for a few seconds after */
        if (!g->has_refl || !(g->active || sp->now - g->t_end < 4.0)) continue;
        double s2 = (double)g->scale * g->scale;
        for (int b = 0; b < 8; b++) num[b] += s2 * g->late[b];
        den += s2 * g->late_mean;
        lsum += g->late_mean;
        lcount++;
    }
    if (lcount) sp->room_late = (float)(lsum / lcount);
    for (int i = 0; i < SG_SPATIAL_SOURCES; i++) {
        struct sp_game* g = &sp->g[i];
        if (!g->dirty && !(g->active && (i < SG_SPATIAL_MAX_SOURCES || sp->room_late > 0.0f))) continue;
        sp_params* p = &sp->par[i][sp->par_tb[i].back];
        memset(p, 0, sizeof *p);
        p->serial = g->serial;
        p->post = ++g->post;
        p->active = g->active;
        p->doppler = g->doppler;
        p->rank = i < SG_SPATIAL_MAX_SOURCES ? rank[i] : SG_SPATIAL_MAX_SOURCES;
        /* direct: the freshest record for delay, Doppler and direction, the simulation's gain */
        {
            sp_pathp* q = &p->p[0];
            const float d = g->dist > 0.05f ? g->dist : 0.05f;
            /* emission time, not reception: d(t) = r(t - d) / c gives d = r / (c + r') and d' = r' / (c + r'), so the
               pitch 1 - d' = c / (c + r') is the moving-source Doppler shift exactly */
            const float cr = SG_SPATIAL_SPEED + (g->doppler ? g->rate : 0.0f);
            q->delay = g->dist / cr;
            q->rate = g->rate / cr;
            for (int c = 0; c < 3; c++) q->dir[c] = g->pos[c] / d;
            if (g->dist < 1e-3f) { q->dir[0] = 0; q->dir[1] = 0; q->dir[2] = 1; }
            q->dist = g->dist;
            int any = 0;
            for (int b = 0; b < 8; b++) {
                /* (a wall that lets nothing through counts as 60 dB: a share of endless decibels would still be silence) */
                const float through = strong < 1.0f ? powf(g->g0[b] > 1e-3f ? g->g0[b] : 1e-3f, strong) : g->g0[b];
                q->g[b] = g->falloff * through * powf(10.0f, -sp->air[b] * g->dist / 20.0f);
                any |= q->g[b] > 1e-6f;
            }
            q->on = g->active && any;
        }
        for (int k = 0; k < g->n_open && k < SP_OPENINGS; k++) {
            sp_pathp* q = &p->p[1 + k];
            const float L = g->open[k].len;
            const float cr = SG_SPATIAL_SPEED + (g->doppler ? g->open[k].rate : 0.0f);
            q->delay = L / cr;
            q->rate = g->open[k].rate / cr;
            head_from_world(sp, g->open[k].dir, q->dir);
            q->dist = L;
            const float lvl = strong * g->scale / (L > 1.0f ? L : 1.0f);
            for (int b = 0; b < 8; b++) q->g[b] = lvl * g->open[k].g[b] * powf(10.0f, -sp->air[b] * L / 20.0f);
            q->on = g->active;
        }
        p->conv_gain = g->has_refl ? strong * g->scale : 0.0f;
        /* no results of its own (yet, or a renderer-local voice): the room's late field as the other sources hear it */
        p->sigma = g->active ? strong * g->scale * sqrtf(g->has_refl ? g->late_mean : sp->room_late) : 0.0f;
        p->sigma_early = g->active && g->has_refl ? strong * g->scale * sqrtf(g->early_mean) : 0.0f;
        p->legacy = g->active && !g->has_refl ? strong * g->legacy * g->falloff : 0.0f;
        tb_publish(&sp->par_tb[i]);
        g->dirty = 0;
    }
    /* the reverb: per-line attenuation for the T60s (eased: a T60 jump in a feedback loop would thump), the tone
       filter that gives the sources' per-band late energy */
    {
        sp_reverbp* r = &sp->rev[sp->rev_tb.back];
        int moved = !sp->eq_ok;
        for (int b = 0; b < 8; b++) {
            sp->t60_now[b] += (sp->t60[b] - sp->t60_now[b]) * 0.25f;
            moved |= fabsf(sp->t60_now[b] - sp->t60_eq[b]) > 1e-3f * sp->t60_eq[b];
        }
        if (moved) {
            /* redesigned only while the T60s move (16 equalisers: ~0.2 ms) */
            for (int i = 0; i < FDN_N; i++) {
                float db[8];
                for (int b = 0; b < 8; b++) db[b] = -60.0f * (float)sp->fdn.len[i] / (SP_FS * sp->t60_now[b]);
                dsp_geq_design(&sp->line_eq[i], SP_FS, db);
            }
            memcpy(sp->t60_eq, sp->t60_now, sizeof sp->t60_eq);
            sp->eq_ok = 1;
        }
        memcpy(r->line_eq, sp->line_eq, sizeof r->line_eq);
        float tone[8];
        for (int b = 0; b < 8; b++) {
            double want = den > 0.0 ? num[b] / den : 0.0;
            double e = want / fdn_energy(&sp->fdn, sp->t60_now[b]);
            /* eased (a coefficient step in front of a long tail is a thump); taken at once when the late field
               starts from nothing; held while no source sends to it */
            if (den <= 0.0) { tone[b] = sp->tone_db_now[b]; continue; }
            float db = e > 1e-12 ? (float)(10.0 * log10(e)) : -120.0f;
            if (!sp->tone_live) sp->tone_db_now[b] = db;
            else sp->tone_db_now[b] += (db - sp->tone_db_now[b]) * 0.3f;
            tone[b] = sp->tone_db_now[b];
        }
        dsp_geq_design(&r->tone, SP_FS, tone);
        sp->tone_live = den > 0.0;
        r->wet = sp->have_t60 && den > 0.0 ? 1.0f : 0.0f;
        int pre = (int)((float)(sp->head * SP_B + sp->parts2 * SP_B2) - 0.5f * 2200.0f);
        r->predelay = pre < 0 ? 0 : pre >= sp->fdn.pre_len ? sp->fdn.pre_len - 1 : pre;
        memcpy(r->rot, sp->rot, sizeof r->rot);
        for (int c = 0; c < 3; c++) { sp->late_dir_now[c] += (sp->late_dir[c] - sp->late_dir_now[c]) * 0.1f; r->dir[c] = sp->late_dir_now[c]; }
        tb_publish(&sp->rev_tb);
    }
    if (sp->cfg.synchronous) build_pending(sp);
}

/* ------------------------------------------------------------------ audio thread */

/* 4-point, 3rd-order Lagrange read at fractional delay `del` behind write position `pos` (the sample being produced) */
static inline float line_read(const float* line, uint32_t born, uint32_t pos, float del)
{
    /* pos is the sample index being produced (mod 2^32); the delay is subtracted in double so that indices of hours
       still resolve fractions; samples written before `born` (the voice's first) read as zero, so a new voice never
       hears the last one's tail without the line being cleared */
    const double fp = (double)pos - (double)del;
    const double fl = floor(fp);
    const float t = (float)(fp - fl);
    const uint32_t i = (uint32_t)(int64_t)fl;
    float ym1 = line[(i - 1) & SP_MASK], y0 = line[i & SP_MASK], y1 = line[(i + 1) & SP_MASK], y2 = line[(i + 2) & SP_MASK];
    if ((int32_t)(i - 1u - born) < 0) {
        if ((int32_t)(i - 1u - born) < 0) ym1 = 0.0f;
        if ((int32_t)(i - born) < 0) y0 = 0.0f;
        if ((int32_t)(i + 1u - born) < 0) y1 = 0.0f;
        if ((int32_t)(i + 2u - born) < 0) y2 = 0.0f;
    }
    const float c0 = y0;
    const float c1 = y1 - ym1 * (1.0f / 3.0f) - y0 * 0.5f - y2 * (1.0f / 6.0f);
    const float c2 = 0.5f * (ym1 + y1) - y0;
    const float c3 = (1.0f / 6.0f) * (y2 - ym1) + 0.5f * (y0 - y1);
    return ((c3 * t + c2) * t + c1) * t + c0;
}

/* the filter of one ear of one path: band EQ x HRTF (or the stereo pan), times a near-field level */
static void path_filter(sg_spatial* sp, const sp_pathp* q, int ear, int direct, float* itd)
{
    float r = q->dir[0], u = q->dir[1], f = q->dir[2];
    float gain = 1.0f;
    if (direct && q->dist < 3.0f) {
        /* near the head: each ear sees the source from its own place (acoustic parallax) and nearer or further */
        const float ex = ear == 0 ? -0.0875f : 0.0875f, d = q->dist > 0.15f ? q->dist : 0.15f;
        float vr = r * d - ex, vu = u * d, vf = f * d;
        float vl = sqrtf(vr * vr + vu * vu + vf * vf);
        r = vr; u = vu; f = vf;
        gain = d / (vl > 0.05f ? vl : 0.05f);
        gain = gain < 0.3f ? 0.3f : gain > 3.0f ? 3.0f : gain;
    }
    if (sp->cfg.hrtf) {
        float az, el;
        dsp_hrtf_dir(r, u, f, &az, &el);
        dsp_hrtf_lookup(&sp->hrtf, az, el, ear, sp->F_re, sp->F_im, itd);
    } else {
        /* the same law as the legacy path: miniaudio's pan (the far side down by |pan|), -3 dB straight behind */
        float len = sqrtf(r * r + u * u + f * f);
        float pan = len > 1e-6f ? r / len : 0.0f, behind = len > 1e-6f ? -f / len : 0.0f;
        float g = ear == 0 ? (pan > 0.0f ? 1.0f - pan : 1.0f) : (pan < 0.0f ? 1.0f + pan : 1.0f);
        if (behind > 0.0f) g *= 1.0f - 0.29f * behind;
        for (int k = 0; k < SP_K; k++) { sp->F_re[k] = g * sp->base_re[k]; sp->F_im[k] = g * sp->base_im[k]; }
        *itd = 0.0f;
    }
    for (int k = 0; k < SP_K; k++) { sp->F_re[k] *= sp->eq[k] * gain; sp->F_im[k] *= sp->eq[k] * gain; }
}

static void src_block(sg_spatial* sp, int i, const sp_params* P, const float* x)
{
    sp_src* s = &sp->src[i];
    const uint32_t base = s->w;
    for (int n = 0; n < SP_B; n++) s->line[(base + (uint32_t)n) & SP_MASK] = x[n];
    s->w += SP_B;
    if (s->w - s->born > (uint32_t)SP_LINE) s->born = s->w - (uint32_t)SP_LINE;   /* keep the difference small */
    int stream_done = 0;
    const int conv = i < SG_SPATIAL_MAX_SOURCES && s->fdl_re && (s->ir || s->ir_old || s->ir_next);
    for (int j = 0; j < SP_PATHS; j++) {
        sp_pathstate* ps = &s->path[j];
        const sp_pathp* q = &P->p[j];
        const int want = q->on;
        if (!want && !ps->live && !(j == 0 && (conv || P->sigma > 0.0f || P->legacy > 0.0f))) { ps->tracked = 0; continue; }
        /* the delay follower: alpha-beta on the reported delay, extrapolated by its rate since it was posted */
        if (ps->post != P->post) { ps->post = P->post; ps->age = 0; }
        ps->age++;
        float target = (q->delay + q->rate * (float)(ps->age * SP_B) / SP_FS) * SP_FS;
        float d0 = ps->d, d1, v = ps->v;
        if (!want && ps->tracked && (j > 0 || q->delay <= 0.0f)) target = d0 + v * SP_B;   /* fading out: keep going */
        int jump = 0;
        float d_old0 = d0, d_old1 = d0 + v * SP_B;
        if (!ps->tracked) {
            d0 = target; v = P->doppler ? q->rate : 0.0f; d1 = target + v * SP_B;
        } else {
            const float pred = d0 + v * SP_B, e = target - pred;
            if (fabsf(e) > 0.1f * SP_FS) { jump = 1; d0 = target; v = P->doppler ? q->rate : 0.0f; d1 = target + v * SP_B; }
            else if (P->doppler) {
                d1 = pred + 0.12f * e;
                v += 0.008f * e / SP_B;
                if (v > 0.5f) v = 0.5f;
                if (v < -0.5f) v = -0.5f;
            } else {
                /* no Doppler: the delay creeps (at most 0.2 % of real time, 3.5 cents) or jumps with a crossfade */
                if (fabsf(target - d0) > 0.02f * SP_FS) { jump = 1; d0 = target; d1 = target; }
                else { float st = target - d0, lim = 0.002f * SP_B; d1 = d0 + (st > lim ? lim : st < -lim ? -lim : st); }
                v = 0.0f;
            }
        }
        const float lo = 4.0f, hi = (float)(SP_LINE - 2 * SP_B - 64);
        if (d0 < lo) d0 = lo;
        if (d0 > hi) d0 = hi;
        if (d1 < lo) d1 = lo;
        if (d1 > hi) d1 = hi;
        ps->d = d1;
        ps->v = v;
        ps->tracked = 1;
        /* the filters stay as they were until the next post: no lookup, and one multiply-add into the static sum */
        const int same = sp->nch == 2 && want && ps->live && ps->fpost == P->post;
        /* the band EQ of the path */
        if (!same) for (int k = 0; k < SP_K; k++) {
            float e = 0.0f;
            for (int b = 0; b < 8; b++) e += q->g[b] * sp->basis[b][k];
            sp->eq[k] = want ? e : 0.0f;
        }
        if (sp->nch == 6) {
            /* 5.1: one stream at the path's delay; filter = EQ x base delay, times each speaker's gain */
            float* xs = sp->xl;
            for (int n = 0; n < SP_B; n++) {
                const float t = (float)n / SP_B;
                float y = line_read(s->line, s->born, base + (uint32_t)n, d0 + (d1 - d0) * t);
                if (jump) {
                    const float yo = line_read(s->line, s->born, base + (uint32_t)n, d_old0 + (d_old1 - d_old0) * t);
                    y = yo + (y - yo) * (t + 0.5f / SP_B);
                }
                xs[n] = y;
            }
            memcpy(sp->frame, ps->hist[0], sizeof(float) * SP_B);
            memcpy(sp->frame + SP_B, xs, sizeof(float) * SP_B);
            memcpy(ps->hist[0], xs, sizeof(float) * SP_B);
            dsp_rfft(&sp->fft, sp->frame, sp->X_re[0], sp->X_im[0], sp->work);
            float g6[6] = { 0 };
            if (want) vbap_dir(q->dir[0], q->dir[1], q->dir[2], g6);
            float* gp = sp->spk_g[i][j];
            if (want || ps->live) {
                /* Y = X EQ e^{-i w 64}: previous block's EQ (kept in fp_re[0]) and this one's */
                float* eqp = ps->fp_re[0];
                for (int k = 0; k < SP_K; k++) {
                    const float br = sp->base_re[k], bi = sp->base_im[k], xr = sp->X_re[0][k], xi = sp->X_im[0][k];
                    const float zr = xr * br - xi * bi, zi = xr * bi + xi * br;
                    const float pr = zr * eqp[k], pi = zi * eqp[k], cr = zr * sp->eq[k], ci = zi * sp->eq[k];
                    for (int ch = 0; ch < 6; ch++) {
                        if (gp[ch] != 0.0f) { sp->ear_re[0][ch][k] += gp[ch] * pr; sp->ear_im[0][ch][k] += gp[ch] * pi; }
                        if (g6[ch] != 0.0f) { sp->ear_re[1][ch][k] += g6[ch] * cr; sp->ear_im[1][ch][k] += g6[ch] * ci; }
                    }
                }
            }
            memcpy(ps->fp_re[0], sp->eq, sizeof sp->eq);
            memcpy(gp, g6, sizeof g6);
            ps->fpost = 0;
            ps->live = want;
            if (j == 0) stream_done = 1;
            continue;
        }
        const int ears = want || ps->live ? 2 : 1;
        for (int e = 0; e < ears; e++) {
            float itd = ps->itd[e];
            if (!same) path_filter(sp, q, e, j == 0, &itd);
            const float it0 = ps->live ? ps->itd[e] : itd, it1 = itd;
            ps->itd[e] = itd;
            float* xs = e ? sp->xr : sp->xl;
            for (int n = 0; n < SP_B; n++) {
                const float t = (float)n / SP_B;
                const float del = d0 + (d1 - d0) * t + it0 + (it1 - it0) * t;
                float y = line_read(s->line, s->born, base + (uint32_t)n, del);
                if (jump) {
                    const float yo = line_read(s->line, s->born, base + (uint32_t)n, d_old0 + (d_old1 - d_old0) * t + it0);
                    y = yo + (y - yo) * (t + 0.5f / SP_B);
                }
                xs[n] = y;
            }
            memcpy(sp->frame, ps->hist[e], sizeof(float) * SP_B);
            memcpy(sp->frame + SP_B, xs, sizeof(float) * SP_B);
            memcpy(ps->hist[e], xs, sizeof(float) * SP_B);
            dsp_rfft(&sp->fft, sp->frame, sp->X_re[e], sp->X_im[e], sp->work);
            if (same) {
                dsp_cmac(sp->ear_re[2][e], sp->ear_im[2][e], sp->X_re[e], sp->X_im[e], ps->fp_re[e], ps->fp_im[e], SP_K);
                continue;
            }
            if (want || ps->live) {
                dsp_cmac(sp->ear_re[0][e], sp->ear_im[0][e], sp->X_re[e], sp->X_im[e], ps->fp_re[e], ps->fp_im[e], SP_K);
                dsp_cmac(sp->ear_re[1][e], sp->ear_im[1][e], sp->X_re[e], sp->X_im[e], sp->F_re, sp->F_im, SP_K);
            }
            memcpy(ps->fp_re[e], sp->F_re, sizeof sp->F_re);
            memcpy(ps->fp_im[e], sp->F_im, sizeof sp->F_im);
        }
        ps->fpost = want ? P->post : 0;
        ps->live = want;
        if (j == 0) stream_done = 1;
    }
    /* reflections: the direct stream (left ear) at the source's level into the FDL, the IR's partitions on it */
    if (stream_done && conv) {
        const float gconv = P->conv_gain;
        float* fr = s->fdl_re + (size_t)s->fdl_at * SP_K;
        float* fi = s->fdl_im + (size_t)s->fdl_at * SP_K;
        for (int k = 0; k < SP_K; k++) { fr[k] = sp->X_re[0][k] * gconv; fi[k] = sp->X_im[0][k] * gconv; }
        const int limited = P->rank >= sp->conv_limit;
        for (int which = 0; which < 2; which++) {
            sp_ir* ir = which ? s->ir_old : s->ir;
            if (!ir || (limited && !s->fading)) continue;
            const int acc = s->fading ? (which ? 1 : 2) : 0;
            sp->amb_used[acc] = 1;
            for (int p = 0; p < ir->parts; p++) {
                const int slot = (s->fdl_at - p + SP_MAXP) % SP_MAXP;
                const float* xr = s->fdl_re + (size_t)slot * SP_K;
                const float* xi = s->fdl_im + (size_t)slot * SP_K;
                dsp_cmac4(sp->amb_re[acc][0], sp->amb_im[acc][0], SP_K, xr, xi, ir->re + (size_t)p * 4 * SP_K,
                          ir->im + (size_t)p * 4 * SP_K, SP_K, SP_K);
                for (int st = 0; st < sp->cfg.stress; st++)
                    dsp_cmac4(sp->stress_re[0], sp->stress_im[0], SP_K, xr, xi, ir->re + (size_t)p * 4 * SP_K,
                              ir->im + (size_t)p * 4 * SP_K, SP_K, SP_K);
            }
        }
        s->fdl_at = (s->fdl_at + 1) % SP_MAXP;
        /* the tail: the same input kept in the time domain; in this source's quarter of a window of four blocks, the
           last 2048 samples before the window into the tail's FDL, its partitions of 1024 on it, for the next window */
        if (sp->parts2 && s->fdl2_re) {
            const uint64_t g = sp->blocks * SP_B;
            if (s->last_block + 1 != sp->blocks) s->cin_born = g;   /* idle until now: nothing earlier counts */
            for (int n = 0; n < SP_B; n++) s->cin[(g + (uint64_t)n) & (SP_CIN - 1)] = sp->xl[n] * gconv;
            const int phase = (int)(sp->blocks & 3u);
            if (phase == (i & 3)) {
                const int64_t W = (int64_t)(sp->blocks >> 2);
                const uint64_t Tw = (uint64_t)W * SP_B2;
                for (int n = 0; n < SP_N2; n++) {
                    const int64_t at = (int64_t)Tw - SP_N2 + n;
                    sp->x2[n] = at >= 0 && (uint64_t)at >= s->cin_born ? s->cin[(uint64_t)at & (SP_CIN - 1)] : 0.0f;
                }
                /* windows this source missed (idle) are silence in the FDL */
                int64_t gap = W - s->w2_last;
                if (gap > SP_MAXP2) gap = SP_MAXP2;
                for (int64_t k = 1; k < gap; k++) {
                    s->fdl2_at = (s->fdl2_at + 1) % SP_MAXP2;
                    memset(s->fdl2_re + (size_t)s->fdl2_at * SP_K2, 0, sizeof(float) * SP_K2);
                    memset(s->fdl2_im + (size_t)s->fdl2_at * SP_K2, 0, sizeof(float) * SP_K2);
                }
                s->fdl2_at = (s->fdl2_at + 1) % SP_MAXP2;
                s->w2_last = W;
                dsp_rfft(&sp->fft2, sp->x2, s->fdl2_re + (size_t)s->fdl2_at * SP_K2, s->fdl2_im + (size_t)s->fdl2_at * SP_K2, sp->w2);
                /* the IRs the next window plays with: the next epoch's if it starts there */
                const int E = sp->cfg.epoch_blocks;
                const int next_epoch = (int)(((uint64_t)(W + 1) * 4) % (uint64_t)E) == 0;
                sp_ir* cur = s->ir;
                sp_ir* old = s->ir_old;
                int fading = s->fading;
                if (next_epoch) {
                    fading = s->has_next;
                    old = s->has_next ? s->ir : NULL;
                    cur = s->has_next ? s->ir_next : s->ir;
                }
                for (int which = 0; which < 2; which++) {
                    sp_ir* ir = which ? old : cur;
                    if (!ir || !ir->parts2 || (limited && !fading)) continue;
                    const int acc = fading ? (which ? 1 : 2) : 0;
                    sp->acc2_used[acc] = 1;
                    for (int q = 0; q < ir->parts2; q++) {
                        const int slot = (s->fdl2_at - q + SP_MAXP2) % SP_MAXP2;
                        dsp_cmac4(sp->acc2_re[acc][0], sp->acc2_im[acc][0], SP_K2, s->fdl2_re + (size_t)slot * SP_K2,
                                  s->fdl2_im + (size_t)slot * SP_K2, ir->re2 + (size_t)q * 4 * SP_K2, ir->im2 + (size_t)q * 4 * SP_K2,
                                  SP_K2, SP_K2);
                    }
                }
            }
        }
        s->last_block = sp->blocks;
    }
    /* late reverb and the legacy room: the same stream */
    if (stream_done) {
        /* a shed source (no IR) sends its early energy to the late reverb as well, so it is not just drier */
        const float s0 = s->sigma, s1 = conv || !s->fdl_re ? P->sigma : sqrtf(P->sigma * P->sigma + P->sigma_early * P->sigma_early);
        const float l0 = s->legacy, l1 = P->legacy;
        if (s0 > 0.0f || s1 > 0.0f)
            for (int n = 0; n < SP_B; n++) sp->fdn_in[n] += sp->xl[n] * (s0 + (s1 - s0) * (float)n / SP_B);
        if (l0 > 0.0f || l1 > 0.0f)
            for (int n = 0; n < SP_B; n++) sp->leg[n] += sp->xl[n] * (l0 + (l1 - l0) * (float)n / SP_B);
        s->sigma = s1;
        s->legacy = l1;
    }
}

static void run_block(sg_spatial* sp)
{
    const double t0 = sp_now_ns();
    memset(sp->ear_re, 0, sizeof sp->ear_re);
    memset(sp->ear_im, 0, sizeof sp->ear_im);
    memset(sp->amb_re, 0, sizeof sp->amb_re);
    memset(sp->amb_im, 0, sizeof sp->amb_im);
    memset(sp->amb_used, 0, sizeof sp->amb_used);
    memset(sp->fdn_in, 0, sizeof sp->fdn_in);
    memset(sp->leg, 0, sizeof sp->leg);
    tb_fetch(&sp->rev_tb);
    const sp_reverbp* R = &sp->rev[sp->rev_tb.front];

    /* parameters first: a new voice resets its source (and its IR fades out at the epoch below) */
    for (int i = 0; i < SG_SPATIAL_SOURCES; i++) {
        sp_src* s = &sp->src[i];
        const int fresh = tb_fetch(&sp->par_tb[i]);
        const sp_params* P = &sp->par[i][sp->par_tb[i].front];
        if (fresh && P->serial != s->serial) {
            /* nothing of the last voice is still on its way */
            s->born = s->w;   /* what is in the line from before reads as silence (no 256 KB clear on the audio thread) */
            for (int j = 0; j < SP_PATHS; j++) {
                sp_pathstate* ps = &s->path[j];
                ps->live = 0;
                ps->tracked = 0;
                memset(ps->hist, 0, sizeof ps->hist);
                memset(ps->fp_re, 0, sizeof ps->fp_re);
                memset(ps->fp_im, 0, sizeof ps->fp_im);
            }
            s->serial = P->serial;
            s->drop = 1;
        }
    }

    /* the epoch: IRs change only at its start, and crossfade over all of it. The next IR is taken a window (four
       blocks) earlier, because the tail of the convolution is computed a window ahead. */
    const int E = sp->cfg.epoch_blocks;
    if (sp->epoch_pos == E - 4) {
        for (int i = 0; i < SG_SPATIAL_MAX_SOURCES; i++) {
            sp_src* s = &sp->src[i];
            const sp_params* P = &sp->par[i][sp->par_tb[i].front];
            /* shed (under load, lowest priority first): no new IR is taken and the current one fades out, so the
               source stops costing convolution after one epoch; its new IRs wait (the newest stays pending) */
            const int shed = P->rank >= sp->conv_limit;
            sp_ir* nw = shed ? NULL : atomic_exchange(&sp->pending[i], NULL);
            if (nw && nw->serial != s->serial) { retire_push(sp, nw); nw = NULL; }
            if (s->has_next) { retire_push(sp, s->ir_next); s->ir_next = NULL; s->has_next = 0; }
            if (nw || ((s->drop || shed) && s->ir)) { s->ir_next = nw; s->has_next = 1; }
            s->drop = 0;
        }
    }
    if (sp->epoch_pos == 0) {
        for (int i = 0; i < SG_SPATIAL_MAX_SOURCES; i++) {
            sp_src* s = &sp->src[i];
            if (s->ir_old) { retire_push(sp, s->ir_old); s->ir_old = NULL; }
            s->fading = 0;
            if (s->has_next && s->ir_next && s->ir_next->serial != s->serial) { retire_push(sp, s->ir_next); s->ir_next = NULL; }
            if (s->has_next && sp_trace()) fprintf(stderr, "[spatial] block %llu: source %d IR %s\n", (unsigned long long)sp->blocks, i, s->ir_next ? "in" : "out");
            if (s->has_next) {
                s->ir_old = s->ir;
                s->ir = s->ir_next;
                s->ir_next = NULL;
                s->has_next = 0;
                s->fading = s->ir_old || s->ir;
            }
        }
        /* the tail's computation for this window ran with these same assignments (next_epoch in src_block) */
    }
    /* a source with no IR at all (a fresh one-shot on an idle source) takes its first one at once: waiting for the
       epoch and fading in over it left a clap with no early reflections for up to ~130 ms while the late reverb
       came in on time (the "hole, then a loud tail" in a tiled bathroom). Nothing plays through it yet, so there is
       nothing to crossfade; the tail of the window already computed misses it for at most one window. */
    for (int i = 0; i < SG_SPATIAL_MAX_SOURCES; i++) {
        sp_src* s = &sp->src[i];
        if (s->ir || s->ir_old || s->has_next || !s->fdl_re) continue;
        const sp_params* P = &sp->par[i][sp->par_tb[i].front];
        if (!P->active || P->rank >= sp->conv_limit) continue;
        sp_ir* nw = atomic_load(&sp->pending[i]);
        if (!nw || nw->serial != s->serial) continue;
        nw = atomic_exchange(&sp->pending[i], NULL);
        if (!nw) continue;
        if (nw->serial != s->serial) { retire_push(sp, nw); continue; }
        s->ir = nw;
        s->fading = 0;
        s->drop = 0;
        if (sp_trace()) fprintf(stderr, "[spatial] block %llu: source %d first IR at once\n", (unsigned long long)sp->blocks, i);
    }

    int active = 0, convs = 0;
    for (int i = 0; i < SG_SPATIAL_SOURCES; i++) {
        sp_src* s = &sp->src[i];
        const sp_params* P = &sp->par[i][sp->par_tb[i].front];
        int has_in = P->active;
        if (has_in) s->tail = sp->head + 4 * sp->parts2 + 8;
        else if (s->tail > 0) s->tail--;
        int ringing = s->tail > 0 || s->path[0].live;
        for (int j = 1; j < SP_PATHS; j++) ringing |= s->path[j].live;
        if (!has_in && !ringing && !s->ir_old) continue;
        const double ts = sp_now_ns();
        src_block(sp, i, P, sp->in_fifo[i]);
        s->ns = sp_now_ns() - ts;
        active++;
        convs += s->ir != NULL && P->rank < sp->conv_limit;
    }

    /* the reflections bus, world frame -> head frame */
    float* tmp = sp->frame;
    const float ramp_e0 = (float)(sp->epoch_pos * SP_B) / (float)(E * SP_B);
    memset(sp->amb_t, 0, sizeof sp->amb_t);
    if (sp->parts2) {
        const int phase = (int)(sp->blocks & 3u);
        if (phase == 0) {
            memcpy(sp->y2_play, sp->y2_next, sizeof sp->y2_play);
            memcpy(sp->y2_play_used, sp->y2_next_used, sizeof sp->y2_play_used);
            memset(sp->y2_next_used, 0, sizeof sp->y2_next_used);
        }
        for (int acc = 0; acc < 3; acc++) {
            if (!sp->y2_play_used[acc]) continue;
            for (int c = 0; c < 4; c++)
                for (int n = 0; n < SP_B; n++) {
                    float w = 1.0f;
                    if (acc) { const float r = ramp_e0 + (float)n / (float)(E * SP_B); w = acc == 2 ? r : 1.0f - r; }
                    sp->amb_t[c][n] += w * sp->y2_play[acc][c][phase * SP_B + n];
                }
        }
        if (phase == 3) {
            for (int acc = 0; acc < 3; acc++) {
                if (!sp->acc2_used[acc]) continue;
                for (int c = 0; c < 4; c++) {
                    dsp_irfft(&sp->fft2, sp->acc2_re[acc][c], sp->acc2_im[acc][c], sp->x2, sp->w2);
                    memcpy(sp->y2_next[acc][c], sp->x2 + SP_B2, sizeof(float) * SP_B2);
                }
                sp->y2_next_used[acc] = 1;
            }
            memset(sp->acc2_re, 0, sizeof sp->acc2_re);
            memset(sp->acc2_im, 0, sizeof sp->acc2_im);
            memset(sp->acc2_used, 0, sizeof sp->acc2_used);
        }
    }
    for (int acc = 0; acc < 3; acc++) {
        if (!sp->amb_used[acc]) continue;
        for (int c = 0; c < 4; c++) {
            dsp_irfft(&sp->fft, sp->amb_re[acc][c], sp->amb_im[acc][c], tmp, sp->work);
            for (int n = 0; n < SP_B; n++) {
                float w = 1.0f;
                if (acc) {
                    const float r = ramp_e0 + (float)n / (float)(E * SP_B);
                    w = acc == 2 ? r : 1.0f - r;
                }
                sp->amb_t[c][n] += w * tmp[SP_B + n];
            }
        }
    }
    float head[4][SP_B];
    for (int n = 0; n < SP_B; n++) {
        const float t = (float)n / SP_B;
        float m[9];
        for (int k = 0; k < 9; k++) m[k] = sp->rot_prev[k] + (R->rot[k] - sp->rot_prev[k]) * t;
        const float X = sp->amb_t[1][n], Y = sp->amb_t[2][n], Z = sp->amb_t[3][n];
        head[0][n] = sp->amb_t[0][n];
        head[1][n] = m[0] * X + m[1] * Y + m[2] * Z;
        head[2][n] = m[3] * X + m[4] * Y + m[5] * Z;
        head[3][n] = m[6] * X + m[7] * Y + m[8] * Z;
    }
    memcpy(sp->rot_prev, R->rot, sizeof sp->rot_prev);

    /* the late reverb, into the head-frame bus (isotropic: W, and a third of its energy in each first-order channel) */
    const float wet_to = R->wet;
    if (wet_to > 0.0f || sp->wet_now > 0.0f) {
        sp_fdn* f = &sp->fdn;
        /* the late field as the IR's diffuse model: along the mean direction v (head frame) coherent with W, the rest
           decorrelated, each first-order channel then has (v_c^2 + (1 - |v|^2) / 3) of W's energy */
        const float* m = R->rot;
        const float hv[3] = { m[0] * R->dir[0] + m[1] * R->dir[1] + m[2] * R->dir[2], m[3] * R->dir[0] + m[4] * R->dir[1] + m[5] * R->dir[2],
                              m[6] * R->dir[0] + m[7] * R->dir[1] + m[8] * R->dir[2] };
        const float v2 = hv[0] * hv[0] + hv[1] * hv[1] + hv[2] * hv[2];
        const float k3 = sqrtf((1.0f - (v2 < 1.0f ? v2 : 1.0f)) / 3.0f);
        for (int n = 0; n < SP_B; n++) {
            f->pre[f->pre_at] = sp->fdn_in[n];
            int at = f->pre_at - R->predelay;
            if (at < 0) at += f->pre_len;
            float u = f->pre[at] * R->tone.gain;
            if (++f->pre_at == f->pre_len) f->pre_at = 0;
            for (int b = 0; b < 8; b++) u = dsp_bq_run(&R->tone.q[b], &f->tone[b], u);
            float o[4];
            fdn_tick(f, R->line_eq, NULL, u, o);
            sp->wet_now += (wet_to - sp->wet_now) * 0.002f;
            const float w = sp->wet_now;
            head[0][n] += w * o[0];
            head[1][n] += w * (hv[0] * o[0] + k3 * o[1]);
            head[2][n] += w * (hv[1] * o[0] + k3 * o[2]);
            head[3][n] += w * (hv[2] * o[0] + k3 * o[3]);
        }
    }

    /* decode the bus to the ears (a static filter: into both the previous and this block's accumulators) */
    for (int c = 0; c < 4; c++) {
        memcpy(sp->frame, sp->amb_hist[c], sizeof(float) * SP_B);
        memcpy(sp->frame + SP_B, head[c], sizeof(float) * SP_B);
        memcpy(sp->amb_hist[c], head[c], sizeof(float) * SP_B);
        dsp_rfft(&sp->fft, sp->frame, sp->X_re[0], sp->X_im[0], sp->work);
        for (int e = 0; e < sp->nch; e++) {
            const float* dr = sp->dec_re + (e * 4 + c) * SP_K;
            const float* di = sp->dec_im + (e * 4 + c) * SP_K;
            dsp_cmac(sp->ear_re[2][e], sp->ear_im[2][e], sp->X_re[0], sp->X_im[0], dr, di, SP_K);
        }
    }
    const int nch = sp->nch;
    for (int e = 0; e < nch; e++) {
        float yp[SP_N], yc[SP_N], ys[SP_N];
        dsp_irfft(&sp->fft, sp->ear_re[0][e], sp->ear_im[0][e], yp, sp->work);
        dsp_irfft(&sp->fft, sp->ear_re[1][e], sp->ear_im[1][e], yc, sp->work);
        dsp_irfft(&sp->fft, sp->ear_re[2][e], sp->ear_im[2][e], ys, sp->work);
        for (int n = 0; n < SP_B; n++) {
            const float t = ((float)n + 0.5f) / SP_B;
            sp->out_blk[n * nch + e] = ys[SP_B + n] + yp[SP_B + n] + (yc[SP_B + n] - yp[SP_B + n]) * t;
        }
    }
    for (int n = 0; n < SP_B; n++) sp->leg_blk[n * 2] = sp->leg_blk[n * 2 + 1] = sp->leg[n];
    /* never a poisoned bus: a non-finite sample (a NaN from a degenerate input) would ring forever in the FDN's
       feedback and, summed into the master, silence every sound of the game. The block goes out silent and the
       recursive state (FDN lines and filters) starts again; FIR state (delay lines, partitions) washes out by itself */
    {
        float acc = 0.0f;
        for (int n = 0; n < SP_B * nch; n++) acc += sp->out_blk[n] * 0.0f;
        for (int n = 0; n < SP_B * 2; n++) acc += sp->leg_blk[n] * 0.0f;
        if (acc != acc) {
            memset(sp->out_blk, 0, sizeof(float) * SP_B * (size_t)nch);
            memset(sp->leg_blk, 0, sizeof(float) * SP_B * 2);
            sp_fdn* f = &sp->fdn;
            for (int i = 0; i < FDN_N; i++) memset(f->line[i], 0, sizeof(float) * (size_t)f->len[i]);
            memset(f->pre, 0, sizeof(float) * (size_t)f->pre_len);
            memset(f->st, 0, sizeof f->st);
            memset(f->tone, 0, sizeof f->tone);
            for (int i = 0; i < SG_SPATIAL_SOURCES; i++) {
                sp_src* q = &sp->src[i];
                if (q->line) memset(q->line, 0, sizeof(float) * SP_LINE);
                if (q->fdl_re) { memset(q->fdl_re, 0, sizeof(float) * SP_MAXP * SP_K); memset(q->fdl_im, 0, sizeof(float) * SP_MAXP * SP_K); }
                if (q->fdl2_re) { memset(q->fdl2_re, 0, sizeof(float) * SP_MAXP2 * SP_K2); memset(q->fdl2_im, 0, sizeof(float) * SP_MAXP2 * SP_K2); }
            }
            sp->stats.nan_resets++;
        }
    }

    sp->epoch_pos = (sp->epoch_pos + 1) % E;
    sp->blocks++;
    /* load: the share of a block's duration spent here; under load, fewer sources keep their convolution */
    const double ns = sp_now_ns() - t0;
    const double period = 1e9 * SP_B / SP_FS;
    const float load = (float)(ns / period);
    sp->load += (load - sp->load) * 0.05f;
    if (!sp->cfg.fixed_budget) {
        /* a block over 80 % of its time halves the convolutions at once; a smoothed load over half takes an eighth
           away; under 30 % one comes back every 8 blocks (a shed source fades out over one epoch, so this settles) */
        if (load > 0.8f) sp->conv_limit /= 2;
        else if (sp->load > 0.5f) sp->conv_limit -= sp->conv_limit / 8 > 1 ? sp->conv_limit / 8 : 1;
        else if (sp->load < 0.3f && (sp->blocks & 7u) == 0 && sp->conv_limit < SG_SPATIAL_MAX_SOURCES) sp->conv_limit++;
        if (sp->conv_limit < 0) sp->conv_limit = 0;
    }
    sp->stats.blocks++;
    sp->stats.block_us_last = ns / 1000.0;
    sp->load_ns_sum += ns;
    sp->stats.block_us_avg = sp->load_ns_sum / 1000.0 / (double)sp->stats.blocks;
    if (ns / 1000.0 > sp->stats.block_us_max) sp->stats.block_us_max = ns / 1000.0;
    sp->stats.load = sp->load;
    sp->stats.sources = (uint32_t)active;
    sp->stats.conv_sources = (uint32_t)convs;
    sp->stats.conv_limit = (uint32_t)sp->conv_limit;
}

void sg_spatial_process(sg_spatial* sp, const float* const* in, uint32_t frames, float* out, float* legacy_out)
{
    uint32_t done = 0;
    while (done < frames) {
        uint32_t n = SP_B - sp->fill;
        if (n > frames - done) n = frames - done;
        for (int i = 0; i < SG_SPATIAL_SOURCES; i++) {
            float* d = sp->in_fifo[i] + sp->fill;
            const float* x = in ? in[i] : NULL;
            if (!x) { memset(d, 0, sizeof(float) * n); continue; }
            x += (size_t)done * 2;
            for (uint32_t k = 0; k < n; k++) d[k] = 0.5f * (x[k * 2] + x[k * 2 + 1]);
        }
        memcpy(out + (size_t)done * sp->nch, sp->out_blk + (size_t)sp->fill * sp->nch, sizeof(float) * n * (size_t)sp->nch);
        if (legacy_out) memcpy(legacy_out + (size_t)done * 2, sp->leg_blk + (size_t)sp->fill * 2, sizeof(float) * n * 2);
        sp->fill += n;
        done += n;
        if (sp->fill == SP_B) { run_block(sp); sp->fill = 0; }
    }
}

void sg_spatial_get_stats(sg_spatial* sp, sg_spatial_stats* out)
{
    if (!sp || !out) return;
    *out = sp->stats;
    out->ir_pool = (uint32_t)sp->ir_count;
}

double sg_spatial_source_ns(sg_spatial* sp, uint32_t index)
{
    return sp && index < SG_SPATIAL_SOURCES ? sp->src[index].ns : 0.0;
}

void sg_spatial_set_conv_limit(sg_spatial* sp, int limit)
{
    if (sp) sp->conv_limit = limit;
}
