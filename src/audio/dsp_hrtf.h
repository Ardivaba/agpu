/*
 * dsp_hrtf.h — HRTF lookups and the order-1 Ambisonics -> binaural decoder (dsp_hrtf.c).
 */
#ifndef SGPU_DSP_HRTF_H
#define SGPU_DSP_HRTF_H

#include "dsp.h"

#define DSP_HRTF_N    512   /* the renderer's FFT size */
#define DSP_HRTF_K    257
#define DSP_HRTF_BASE 64    /* samples of delay built into every spectrum (room for the zero-phase EQ before it) */

typedef struct dsp_hrtf {
    float* re;     /* [point][ear][K] */
    float* im;
    float* delay;  /* [point][ear] onset in samples */
    float  gain_db; /* level normalisation applied to the published set (0 dB diffuse-field mean below 300 Hz) */
} dsp_hrtf;

int  dsp_hrtf_init(dsp_hrtf* h, const dsp_fft* f512);
void dsp_hrtf_free(dsp_hrtf* h);
/* head-frame direction (r right, u up, f ahead) -> SOFA azimuth (counter-clockwise, 90 = left) and elevation */
void dsp_hrtf_dir(float r, float u, float f, float* az_deg, float* el_deg);
/* ear 0 left, 1 right: the interpolated minimum-phase spectrum (with the base delay) and the ear's onset delay */
void dsp_hrtf_lookup(const dsp_hrtf* h, float az_deg, float el_deg, int ear, float* re, float* im, float* delay);
/* dre / dim: [2 ears][4 channels W R U F][K] */
int  dsp_hrtf_decoder(const dsp_hrtf* h, const dsp_fft* f512, float* dre, float* dim);

#endif
