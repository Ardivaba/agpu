/*
 * dsp.h — signal-processing building blocks of the spatial renderer (spatial.c). Pure C, no miniaudio, no allocation
 * after init: everything here may run on the audio thread once created.
 */
#ifndef SGPU_DSP_H
#define SGPU_DSP_H

#include <stdint.h>

/* Real FFT of a power-of-two size n (complex FFT of n / 2 points, split real / imaginary arrays of n / 2 + 1 bins). */
typedef struct dsp_fft {
    int    n, m, log2m;
    float* tw_re;   /* m / 2 twiddles of the complex FFT: exp(-2 pi i k / m) */
    float* tw_im;
    float* rt_re;   /* m + 1 twiddles of the real split: exp(-2 pi i k / n) */
    float* rt_im;
    int*   rev;     /* bit reversal of m */
} dsp_fft;

int  dsp_fft_init(dsp_fft* f, int n);
void dsp_fft_free(dsp_fft* f);
/* x[n] -> re[n/2+1], im[n/2+1]. work: n floats. */
void dsp_rfft(const dsp_fft* f, const float* x, float* re, float* im, float* work);
/* re, im [n/2+1] -> x[n], scaled by 1/n (so irfft(rfft(x)) = x). work: n floats. re/im are not modified. */
void dsp_irfft(const dsp_fft* f, const float* re, const float* im, float* x, float* work);

/* acc_c += a * b_c for four channels c at once (b_c = b + c * stride, acc_c = acc + c * astride): one pass over a */
void dsp_cmac4(float* acc_re, float* acc_im, int astride, const float* a_re, const float* a_im, const float* b_re,
               const float* b_im, int stride, int k);
/* acc += a * b over k complex bins (split arrays) */
void dsp_cmac(float* acc_re, float* acc_im, const float* a_re, const float* a_im, const float* b_re, const float* b_im, int k);

/* Octave bands: centres 62.5 * 2^b, edges fc / sqrt2, fc * sqrt2 (band 0 from 0 Hz, band 7 to Nyquist). */
#define DSP_BANDS 8
float dsp_band_centre(int b);
float dsp_band_edge(int j);   /* edge between band j and j + 1, j = 0..6 */

/* Air absorption, dB per metre, at the band's centre frequency: ISO 9613-1 (20 C, 50 % RH, 101.325 kPa). */
float dsp_air_db_per_m(int b);

/* Small deterministic PRNG (PCG32, O'Neill 2014). */
typedef struct dsp_rng { uint64_t state, inc; } dsp_rng;
void     dsp_rng_seed(dsp_rng* r, uint64_t seed, uint64_t stream);
uint32_t dsp_rng_u32(dsp_rng* r);
float    dsp_rng_gauss(dsp_rng* r);   /* N(0, 1), Box-Muller */

/* Biquad (transposed direct form II), RBJ cookbook designs. */
typedef struct dsp_biquad { float b0, b1, b2, a1, a2; } dsp_biquad;
typedef struct dsp_bqstate { float z1, z2; } dsp_bqstate;
void  dsp_bq_peak(dsp_biquad* q, float fs, float f0, float q_, float gain_db);
void  dsp_bq_lowshelf(dsp_biquad* q, float fs, float f0, float gain_db);
void  dsp_bq_highshelf(dsp_biquad* q, float fs, float f0, float gain_db);
float dsp_bq_db(const dsp_biquad* q, float fs, float f);   /* magnitude response in dB at f */
static inline float dsp_bq_run(const dsp_biquad* q, dsp_bqstate* s, float x)
{
    float y = q->b0 * x + s->z1;
    s->z1 = q->b1 * x - q->a1 * y + s->z2;
    s->z2 = q->b2 * x - q->a2 * y;
    return y;
}

/* An 8-band graphic equaliser: low shelf at the band 0/1 edge, peaks at the centres of bands 1..6, high shelf at the
   band 6/7 edge. dsp_geq_design solves the command gains for the wanted dB per band at the band centres (one
   interaction-matrix least-squares step and one refinement; after Valimaki & Liski, "Accurate cascade graphic
   equalizer", IEEE SPL 2017). */
typedef struct dsp_geq { dsp_biquad q[DSP_BANDS]; float gain; } dsp_geq;
void dsp_geq_design(dsp_geq* g, float fs, const float target_db[DSP_BANDS]);
float dsp_geq_db(const dsp_geq* g, float fs, float f);

#endif
