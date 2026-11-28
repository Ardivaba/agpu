/*
 * dsp.c — FFT, band helpers, air absorption, PRNG, biquads and the graphic equaliser of the spatial renderer.
 */
#include "dsp.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define DSP_PI 3.14159265358979323846

/* ------------------------------------------------------------------ FFT
 * Complex radix-2 decimation in time over m = n / 2 points (bit-reversed input, iterative butterflies, split arrays),
 * and the usual real-input split: z[k] = x[2k] + i x[2k+1], X[k] = E[k] + W^k O[k] with E, O from Z[k] and
 * conj(Z[m - k]) (e.g. Oppenheim & Schafer, "Discrete-Time Signal Processing", 3rd ed., 9.3). */

int dsp_fft_init(dsp_fft* f, int n)
{
    memset(f, 0, sizeof *f);
    if (n < 4 || (n & (n - 1))) return 0;
    f->n = n;
    f->m = n / 2;
    while ((1 << f->log2m) < f->m) f->log2m++;
    f->tw_re = (float*)malloc(sizeof(float) * (size_t)(f->m / 2 + 1));
    f->tw_im = (float*)malloc(sizeof(float) * (size_t)(f->m / 2 + 1));
    f->rt_re = (float*)malloc(sizeof(float) * (size_t)(f->m + 1));
    f->rt_im = (float*)malloc(sizeof(float) * (size_t)(f->m + 1));
    f->rev = (int*)malloc(sizeof(int) * (size_t)f->m);
    if (!f->tw_re || !f->tw_im || !f->rt_re || !f->rt_im || !f->rev) { dsp_fft_free(f); return 0; }
    for (int k = 0; k <= f->m / 2; k++) {
        f->tw_re[k] = (float)cos(-2.0 * DSP_PI * k / f->m);
        f->tw_im[k] = (float)sin(-2.0 * DSP_PI * k / f->m);
    }
    for (int k = 0; k <= f->m; k++) {
        f->rt_re[k] = (float)cos(-2.0 * DSP_PI * k / f->n);
        f->rt_im[k] = (float)sin(-2.0 * DSP_PI * k / f->n);
    }
    for (int i = 0; i < f->m; i++) {
        int r = 0;
        for (int b = 0; b < f->log2m; b++) if (i & (1 << b)) r |= 1 << (f->log2m - 1 - b);
        f->rev[i] = r;
    }
    return 1;
}

void dsp_fft_free(dsp_fft* f)
{
    free(f->tw_re); free(f->tw_im); free(f->rt_re); free(f->rt_im); free(f->rev);
    memset(f, 0, sizeof *f);
}

/* in-place complex FFT of m points, input already bit-reversed */
static void cfft(const dsp_fft* f, float* re, float* im)
{
    const int m = f->m;
    /* first two stages as radix-4 butterflies (twiddles 1, -i) */
    if (m >= 4) {
        for (int i = 0; i < m; i += 4) {
            float a0r = re[i], a0i = im[i], a1r = re[i + 1], a1i = im[i + 1];
            float a2r = re[i + 2], a2i = im[i + 2], a3r = re[i + 3], a3i = im[i + 3];
            float s0r = a0r + a1r, s0i = a0i + a1i, d0r = a0r - a1r, d0i = a0i - a1i;
            float s1r = a2r + a3r, s1i = a2i + a3i, d1r = a2r - a3r, d1i = a2i - a3i;
            re[i] = s0r + s1r; im[i] = s0i + s1i;
            re[i + 2] = s0r - s1r; im[i + 2] = s0i - s1i;
            /* d1 * (-i) = (d1i, -d1r) */
            re[i + 1] = d0r + d1i; im[i + 1] = d0i - d1r;
            re[i + 3] = d0r - d1i; im[i + 3] = d0i + d1r;
        }
    }
    for (int len = 8; len <= m; len <<= 1) {
        const int half = len >> 1, step = m / len;
        for (int i = 0; i < m; i += len) {
            float* ar = re + i; float* ai = im + i;
            float* br = re + i + half; float* bi = im + i + half;
            for (int j = 0; j < half; j++) {
                const float wr = f->tw_re[j * step], wi = f->tw_im[j * step];
                const float tr = br[j] * wr - bi[j] * wi, ti = br[j] * wi + bi[j] * wr;
                br[j] = ar[j] - tr; bi[j] = ai[j] - ti;
                ar[j] += tr; ai[j] += ti;
            }
        }
    }
}

void dsp_rfft(const dsp_fft* f, const float* x, float* re, float* im, float* work)
{
    const int m = f->m;
    float* zr = work;
    float* zi = work + m;
    for (int i = 0; i < m; i++) { const int r = f->rev[i]; zr[r] = x[2 * i]; zi[r] = x[2 * i + 1]; }
    cfft(f, zr, zi);
    re[0] = zr[0] + zi[0]; im[0] = 0.0f;
    re[m] = zr[0] - zi[0]; im[m] = 0.0f;
    for (int k = 1; k < m; k++) {
        const float ar = zr[k], ai = zi[k], br = zr[m - k], bi = -zi[m - k];   /* Z[k], conj(Z[m-k]) */
        const float er = 0.5f * (ar + br), ei = 0.5f * (ai + bi);              /* E[k] */
        const float or_ = 0.5f * (ai - bi), oi = -0.5f * (ar - br);            /* O[k] = (Z - conj Z') / 2i */
        const float wr = f->rt_re[k], wi = f->rt_im[k];
        re[k] = er + or_ * wr - oi * wi;
        im[k] = ei + or_ * wi + oi * wr;
    }
}

void dsp_irfft(const dsp_fft* f, const float* re, const float* im, float* x, float* work)
{
    const int m = f->m;
    float* zr = work;
    float* zi = work + m;
    /* Z[k] = E[k] + i O[k], E = (X[k] + conj X[m-k]) / 2, O = (X[k] - conj X[m-k]) / 2 * W^-k; then the inverse FFT
       through the forward one: ifft(Z) = conj(fft(conj Z)) / m. */
    for (int k = 0; k < m; k++) {
        const float ar = re[k], ai = im[k], br = re[m - k], bi = -im[m - k];
        const float er = 0.5f * (ar + br), ei = 0.5f * (ai + bi);
        const float dr = 0.5f * (ar - br), di = 0.5f * (ai - bi);
        const float wr = f->rt_re[k], wi = -f->rt_im[k];                        /* W^-k */
        const float or_ = dr * wr - di * wi, oi = dr * wi + di * wr;
        const float Zr = er - oi, Zi = ei + or_;                                /* E + i O */
        const int r = f->rev[k];
        zr[r] = Zr; zi[r] = -Zi;                                                /* conj */
    }
    cfft(f, zr, zi);
    const float s = 1.0f / (float)m;
    for (int i = 0; i < m; i++) { x[2 * i] = zr[i] * s; x[2 * i + 1] = -zi[i] * s; }
}

void dsp_cmac(float* restrict acc_re, float* restrict acc_im, const float* restrict a_re, const float* restrict a_im,
              const float* restrict b_re, const float* restrict b_im, int k)
{
    for (int i = 0; i < k; i++) {
        acc_re[i] += a_re[i] * b_re[i] - a_im[i] * b_im[i];
        acc_im[i] += a_re[i] * b_im[i] + a_im[i] * b_re[i];
    }
}

void dsp_cmac4(float* restrict acc_re, float* restrict acc_im, int astride, const float* restrict a_re, const float* restrict a_im,
               const float* restrict b_re, const float* restrict b_im, int stride, int k)
{
    float* restrict r0 = acc_re; float* restrict r1 = acc_re + astride; float* restrict r2 = acc_re + 2 * astride; float* restrict r3 = acc_re + 3 * astride;
    float* restrict i0 = acc_im; float* restrict i1 = acc_im + astride; float* restrict i2 = acc_im + 2 * astride; float* restrict i3 = acc_im + 3 * astride;
    const float* restrict h0r = b_re; const float* restrict h1r = b_re + stride; const float* restrict h2r = b_re + 2 * stride; const float* restrict h3r = b_re + 3 * stride;
    const float* restrict h0i = b_im; const float* restrict h1i = b_im + stride; const float* restrict h2i = b_im + 2 * stride; const float* restrict h3i = b_im + 3 * stride;
    for (int i = 0; i < k; i++) {
        const float xr = a_re[i], xi = a_im[i];
        r0[i] += xr * h0r[i] - xi * h0i[i]; i0[i] += xr * h0i[i] + xi * h0r[i];
        r1[i] += xr * h1r[i] - xi * h1i[i]; i1[i] += xr * h1i[i] + xi * h1r[i];
        r2[i] += xr * h2r[i] - xi * h2i[i]; i2[i] += xr * h2i[i] + xi * h2r[i];
        r3[i] += xr * h3r[i] - xi * h3i[i]; i3[i] += xr * h3i[i] + xi * h3r[i];
    }
}

/* ------------------------------------------------------------------ bands, air */

float dsp_band_centre(int b) { return 62.5f * (float)(1 << b); }
float dsp_band_edge(int j) { return 62.5f * 1.41421356f * (float)(1 << j); }

/* ISO 9613-1:1993, eqs. (3)-(5) and Annex B for the saturation pressure: pure-tone attenuation coefficient. */
float dsp_air_db_per_m(int b)
{
    const double T = 293.15, T0 = 293.15, T01 = 273.16, rh = 50.0, pa_pr = 1.0;
    const double f = dsp_band_centre(b);
    const double psat = pow(10.0, -6.8346 * pow(T01 / T, 1.261) + 4.6151);
    const double h = rh * psat / pa_pr;
    const double frO = pa_pr * (24.0 + 4.04e4 * h * (0.02 + h) / (0.391 + h));
    const double frN = pa_pr * pow(T / T0, -0.5) * (9.0 + 280.0 * h * exp(-4.170 * (pow(T / T0, -1.0 / 3.0) - 1.0)));
    const double a = 8.686 * f * f * (1.84e-11 / pa_pr * sqrt(T / T0) +
        pow(T / T0, -2.5) * (0.01275 * exp(-2239.1 / T) / (frO + f * f / frO) + 0.1068 * exp(-3352.0 / T) / (frN + f * f / frN)));
    return (float)a;
}

/* ------------------------------------------------------------------ PRNG */

void dsp_rng_seed(dsp_rng* r, uint64_t seed, uint64_t stream)
{
    r->state = 0;
    r->inc = (stream << 1u) | 1u;
    dsp_rng_u32(r);
    r->state += seed;
    dsp_rng_u32(r);
}

uint32_t dsp_rng_u32(dsp_rng* r)
{
    uint64_t old = r->state;
    r->state = old * 6364136223846793005ULL + r->inc;
    uint32_t xs = (uint32_t)(((old >> 18u) ^ old) >> 27u);
    uint32_t rot = (uint32_t)(old >> 59u);
    return (xs >> rot) | (xs << ((-rot) & 31));
}

float dsp_rng_gauss(dsp_rng* r)
{
    double u1 = ((double)dsp_rng_u32(r) + 1.0) / 4294967297.0;
    double u2 = (double)dsp_rng_u32(r) / 4294967296.0;
    return (float)(sqrt(-2.0 * log(u1)) * cos(2.0 * DSP_PI * u2));
}

/* ------------------------------------------------------------------ biquads (R. Bristow-Johnson, "Audio EQ Cookbook") */

static void bq_norm(dsp_biquad* q, double b0, double b1, double b2, double a0, double a1, double a2)
{
    q->b0 = (float)(b0 / a0); q->b1 = (float)(b1 / a0); q->b2 = (float)(b2 / a0);
    q->a1 = (float)(a1 / a0); q->a2 = (float)(a2 / a0);
}

void dsp_bq_peak(dsp_biquad* q, float fs, float f0, float qq, float gain_db)
{
    const double A = pow(10.0, gain_db / 40.0), w = 2.0 * DSP_PI * f0 / fs, al = sin(w) / (2.0 * qq), c = cos(w);
    bq_norm(q, 1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A);
}

void dsp_bq_lowshelf(dsp_biquad* q, float fs, float f0, float gain_db)
{
    const double A = pow(10.0, gain_db / 40.0), w = 2.0 * DSP_PI * f0 / fs, c = cos(w), s = sin(w);
    const double al = s / 2.0 * sqrt(2.0), sa = 2.0 * sqrt(A) * al;   /* shelf slope S = 1 */
    bq_norm(q, A * ((A + 1) - (A - 1) * c + sa), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - sa),
            (A + 1) + (A - 1) * c + sa, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - sa);
}

void dsp_bq_highshelf(dsp_biquad* q, float fs, float f0, float gain_db)
{
    const double A = pow(10.0, gain_db / 40.0), w = 2.0 * DSP_PI * f0 / fs, c = cos(w), s = sin(w);
    const double al = s / 2.0 * sqrt(2.0), sa = 2.0 * sqrt(A) * al;
    bq_norm(q, A * ((A + 1) + (A - 1) * c + sa), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - sa),
            (A + 1) - (A - 1) * c + sa, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - sa);
}

float dsp_bq_db(const dsp_biquad* q, float fs, float f)
{
    const double w = 2.0 * DSP_PI * f / fs, c1 = cos(w), s1 = sin(w), c2 = cos(2 * w), s2 = sin(2 * w);
    const double nr = q->b0 + q->b1 * c1 + q->b2 * c2, ni = -(q->b1 * s1 + q->b2 * s2);
    const double dr = 1.0 + q->a1 * c1 + q->a2 * c2, di = -(q->a1 * s1 + q->a2 * s2);
    return (float)(10.0 * log10((nr * nr + ni * ni) / (dr * dr + di * di) + 1e-30));
}

/* ------------------------------------------------------------------ graphic equaliser */

static void geq_make(dsp_geq* g, float fs, const float cmd[DSP_BANDS])
{
    dsp_bq_lowshelf(&g->q[0], fs, dsp_band_edge(0), cmd[0]);
    for (int b = 1; b < DSP_BANDS - 1; b++) dsp_bq_peak(&g->q[b], fs, dsp_band_centre(b), 1.41f, cmd[b]);
    dsp_bq_highshelf(&g->q[DSP_BANDS - 1], fs, dsp_band_edge(DSP_BANDS - 2), cmd[DSP_BANDS - 1]);
}

float dsp_geq_db(const dsp_geq* g, float fs, float f)
{
    float db = 20.0f * log10f(g->gain > 1e-12f ? g->gain : 1e-12f);
    for (int b = 0; b < DSP_BANDS; b++) db += dsp_bq_db(&g->q[b], fs, f);
    return db;
}

/* solve A x = y (n <= 8) by Gaussian elimination with partial pivoting */
static void solve8(double A[DSP_BANDS][DSP_BANDS], double* y, int n)
{
    for (int c = 0; c < n; c++) {
        int p = c;
        for (int r = c + 1; r < n; r++) if (fabs(A[r][c]) > fabs(A[p][c])) p = r;
        if (p != c) { for (int k = 0; k < n; k++) { double t = A[c][k]; A[c][k] = A[p][k]; A[p][k] = t; } double t = y[c]; y[c] = y[p]; y[p] = t; }
        double d = A[c][c];
        if (fabs(d) < 1e-12) d = 1e-12;
        for (int r = c + 1; r < n; r++) {
            double k = A[r][c] / d;
            for (int j = c; j < n; j++) A[r][j] -= k * A[c][j];
            y[r] -= k * y[c];
        }
    }
    for (int c = n - 1; c >= 0; c--) {
        double s = y[c];
        for (int j = c + 1; j < n; j++) s -= A[c][j] * y[j];
        y[c] = s / (fabs(A[c][c]) < 1e-12 ? 1e-12 : A[c][c]);
    }
}

void dsp_geq_design(dsp_geq* g, float fs, const float target_db[DSP_BANDS])
{
    /* overall gain = the mean, the filters shape the rest */
    float mean = 0.0f;
    for (int b = 0; b < DSP_BANDS; b++) mean += target_db[b];
    mean /= DSP_BANDS;
    float want[DSP_BANDS], cmd[DSP_BANDS];
    for (int b = 0; b < DSP_BANDS; b++) { want[b] = target_db[b] - mean; cmd[b] = want[b]; }
    g->gain = powf(10.0f, mean / 20.0f);
    float freq[DSP_BANDS];
    for (int b = 0; b < DSP_BANDS; b++) freq[b] = dsp_band_centre(b);
    freq[0] = 50.0f;   /* inside the shelf's flat part */
    for (int it = 0; it < 2; it++) {
        /* interaction: response of filter j (at its command gain, or a 6 dB prototype if tiny) at frequency i, per dB */
        double B[DSP_BANDS][DSP_BANDS];
        double y[DSP_BANDS];
        for (int j = 0; j < DSP_BANDS; j++) {
            float proto = fabsf(cmd[j]) > 0.5f ? cmd[j] : 6.0f;
            dsp_biquad q;
            if (j == 0) dsp_bq_lowshelf(&q, fs, dsp_band_edge(0), proto);
            else if (j == DSP_BANDS - 1) dsp_bq_highshelf(&q, fs, dsp_band_edge(DSP_BANDS - 2), proto);
            else dsp_bq_peak(&q, fs, dsp_band_centre(j), 1.41f, proto);
            for (int i = 0; i < DSP_BANDS; i++) B[i][j] = dsp_bq_db(&q, fs, freq[i]) / proto;
        }
        for (int i = 0; i < DSP_BANDS; i++) y[i] = want[i];
        solve8(B, y, DSP_BANDS);
        for (int b = 0; b < DSP_BANDS; b++) {
            float v = (float)y[b];
            cmd[b] = v > 40.0f ? 40.0f : v < -60.0f ? -60.0f : v;
        }
    }
    geq_make(g, fs, cmd);
}
