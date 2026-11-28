/*
 * dsp_hrtf.c — the HRTF of the spatial renderer: SADIE II subject D2 (KEMAR), third_party/hrtf (Apache 2.0).
 *
 * The baked table holds minimum-phase HRIRs (96 taps) on a 10 x 10 degree grid and each ear's onset delay. Here they
 * become 257-bin spectra of the 512-point FFT the renderer filters with, each already delayed by DSP_HRTF_BASE samples
 * (room for the zero-phase band EQ in front of it, see spatial.c). Lookups interpolate the four surrounding grid
 * points bilinearly (minimum-phase responses interpolate without the comb filtering of raw, differently delayed ones;
 * the onsets interpolate as numbers and are applied as fractional delays).
 *
 * The order-1 Ambisonics -> binaural decoder is fitted to the same set: least squares over the grid (weighted by the
 * solid angle of each point) below 1.5 kHz, and magnitude least squares above (the phase of each bin taken from the
 * previous bin's fit), after Schoerkhuber, Zaunschirm & Hoeldrich, "Binaural rendering of Ambisonic signals via
 * magnitude least squares", DAGA 2018. Low orders cannot match the HRTF's phase at high frequencies; matching its
 * magnitude instead keeps the timbre and the level differences.
 */
#include "dsp_hrtf.h"
#include "../../third_party/hrtf/sadie_ii_d2.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define HPI 3.14159265358979323846

int dsp_hrtf_init(dsp_hrtf* h, const dsp_fft* f)
{
    memset(h, 0, sizeof *h);
    const int npts = SADIE_D2_ELS * SADIE_D2_AZS;
    h->re = (float*)calloc((size_t)npts * 2 * DSP_HRTF_K, sizeof(float));
    h->im = (float*)calloc((size_t)npts * 2 * DSP_HRTF_K, sizeof(float));
    h->delay = (float*)calloc((size_t)npts * 2, sizeof(float));
    float* x = (float*)calloc(DSP_HRTF_N, sizeof(float));
    float* w = (float*)calloc(DSP_HRTF_N, sizeof(float));
    if (!h->re || !h->im || !h->delay || !x || !w) { free(x); free(w); dsp_hrtf_free(h); return 0; }
    for (int p = 0; p < npts; p++)
        for (int e = 0; e < 2; e++) {
            memset(x, 0, sizeof(float) * DSP_HRTF_N);
            const short* t = sadie_d2_taps + ((size_t)p * 2 + (size_t)e) * SADIE_D2_TAPS;
            for (int i = 0; i < SADIE_D2_TAPS; i++) x[DSP_HRTF_BASE + i] = (float)t[i] * SADIE_D2_SCALE;
            dsp_rfft(f, x, h->re + ((size_t)p * 2 + e) * DSP_HRTF_K, h->im + ((size_t)p * 2 + e) * DSP_HRTF_K, w);
            h->delay[p * 2 + e] = sadie_d2_delay[p * 2 + e];
        }
    /* level: at low frequencies the head is nearly transparent, so the set is scaled to 0 dB there in the diffuse-field
       mean (bins 1..3, 94..281 Hz, weighted by solid angle). SADIE II D2 as published sits about 4 dB lower; without
       this a source straight ahead would be 4 dB quieter than on the legacy path. */
    double e = 0.0, wsum = 0.0;
    for (int i = 0; i < SADIE_D2_ELS; i++)
        for (int j = 0; j < SADIE_D2_AZS; j++) {
            const int p = i * SADIE_D2_AZS + j;
            const double wq = cos((-90.0 + i * SADIE_D2_EL_STEP) * HPI / 180.0) + 1e-3;
            for (int ear = 0; ear < 2; ear++)
                for (int k = 1; k <= 3; k++) {
                    const float r = h->re[((size_t)p * 2 + ear) * DSP_HRTF_K + k], q = h->im[((size_t)p * 2 + ear) * DSP_HRTF_K + k];
                    e += wq * (r * r + q * q);
                    wsum += wq;
                }
        }
    const float g = e > 0.0 ? (float)sqrt(wsum / e) : 1.0f;
    for (size_t i = 0; i < (size_t)npts * 2 * DSP_HRTF_K; i++) { h->re[i] *= g; h->im[i] *= g; }
    h->gain_db = 20.0f * log10f(g);
    free(x);
    free(w);
    return 1;
}

void dsp_hrtf_free(dsp_hrtf* h)
{
    free(h->re); free(h->im); free(h->delay);
    memset(h, 0, sizeof *h);
}

/* the grid: el index (el + 90) / 10, az index az / 10 (SOFA: counter-clockwise from the front, 90 = left) */
static void grid_at(float az_deg, float el_deg, int* i0, int* i1, int* j0, int* j1, float* fe, float* fa)
{
    if (el_deg > 90.0f) el_deg = 90.0f;
    if (el_deg < -90.0f) el_deg = -90.0f;
    float ge = (el_deg + 90.0f) / (float)SADIE_D2_EL_STEP;
    *i0 = (int)floorf(ge);
    if (*i0 >= SADIE_D2_ELS - 1) *i0 = SADIE_D2_ELS - 2;
    *i1 = *i0 + 1;
    *fe = ge - (float)*i0;
    az_deg = fmodf(az_deg, 360.0f);
    if (az_deg < 0.0f) az_deg += 360.0f;
    float ga = az_deg / (float)SADIE_D2_AZ_STEP;
    *j0 = (int)floorf(ga) % SADIE_D2_AZS;
    *j1 = (*j0 + 1) % SADIE_D2_AZS;
    *fa = ga - floorf(ga);
}

void dsp_hrtf_dir(float r, float u, float fw, float* az_deg, float* el_deg)
{
    float len = sqrtf(r * r + u * u + fw * fw);
    if (len < 1e-9f) { *az_deg = 0.0f; *el_deg = 0.0f; return; }
    *el_deg = (float)(asin(u / len) * 180.0 / HPI);
    *az_deg = (float)(atan2(-r, fw) * 180.0 / HPI);   /* left (-r) is +90 */
}

void dsp_hrtf_lookup(const dsp_hrtf* h, float az_deg, float el_deg, int ear, float* re, float* im, float* delay)
{
    int i0, i1, j0, j1;
    float fe, fa;
    grid_at(az_deg, el_deg, &i0, &i1, &j0, &j1, &fe, &fa);
    const int p[4] = { i0 * SADIE_D2_AZS + j0, i0 * SADIE_D2_AZS + j1, i1 * SADIE_D2_AZS + j0, i1 * SADIE_D2_AZS + j1 };
    const float wt[4] = { (1 - fe) * (1 - fa), (1 - fe) * fa, fe * (1 - fa), fe * fa };
    const float* r0 = h->re + ((size_t)p[0] * 2 + ear) * DSP_HRTF_K; const float* q0 = h->im + ((size_t)p[0] * 2 + ear) * DSP_HRTF_K;
    const float* r1 = h->re + ((size_t)p[1] * 2 + ear) * DSP_HRTF_K; const float* q1 = h->im + ((size_t)p[1] * 2 + ear) * DSP_HRTF_K;
    const float* r2 = h->re + ((size_t)p[2] * 2 + ear) * DSP_HRTF_K; const float* q2 = h->im + ((size_t)p[2] * 2 + ear) * DSP_HRTF_K;
    const float* r3 = h->re + ((size_t)p[3] * 2 + ear) * DSP_HRTF_K; const float* q3 = h->im + ((size_t)p[3] * 2 + ear) * DSP_HRTF_K;
    for (int k = 0; k < DSP_HRTF_K; k++) {
        re[k] = wt[0] * r0[k] + wt[1] * r1[k] + wt[2] * r2[k] + wt[3] * r3[k];
        im[k] = wt[0] * q0[k] + wt[1] * q1[k] + wt[2] * q2[k] + wt[3] * q3[k];
    }
    *delay = wt[0] * h->delay[p[0] * 2 + ear] + wt[1] * h->delay[p[1] * 2 + ear] + wt[2] * h->delay[p[2] * 2 + ear] +
             wt[3] * h->delay[p[3] * 2 + ear];
}

/* 4 x 4 symmetric solve */
static void solve4(double A[4][4], double* y)
{
    for (int c = 0; c < 4; c++) {
        int pv = c;
        for (int r = c + 1; r < 4; r++) if (fabs(A[r][c]) > fabs(A[pv][c])) pv = r;
        for (int k = 0; k < 4; k++) { double t = A[c][k]; A[c][k] = A[pv][k]; A[pv][k] = t; }
        double t = y[c]; y[c] = y[pv]; y[pv] = t;
        for (int r = c + 1; r < 4; r++) {
            double k = A[r][c] / A[c][c];
            for (int j = c; j < 4; j++) A[r][j] -= k * A[c][j];
            y[r] -= k * y[c];
        }
    }
    for (int c = 3; c >= 0; c--) {
        double s = y[c];
        for (int j = c + 1; j < 4; j++) s -= A[c][j] * y[j];
        y[c] = s / A[c][c];
    }
}

int dsp_hrtf_decoder(const dsp_hrtf* h, const dsp_fft* f, float* dre, float* dim)
{
    /* dre/dim: [ear][4 channels W R U F][K], the filter applied to each channel of the head-frame bus (SN3D: a plane
       wave s from unit direction d is W = s, R = s d.r, U = s d.u, F = s d.f). */
    const int npts = SADIE_D2_ELS * SADIE_D2_AZS;
    double* Y = (double*)malloc(sizeof(double) * (size_t)npts * 4);
    double* wq = (double*)malloc(sizeof(double) * (size_t)npts);
    double* hr = (double*)malloc(sizeof(double) * (size_t)npts * 2);   /* full HRTF of the bin (with its delay) */
    double* ph = (double*)malloc(sizeof(double) * (size_t)npts * 2);   /* MagLS phase per point */
    float* x = (float*)malloc(sizeof(float) * DSP_HRTF_N);
    float* w = (float*)malloc(sizeof(float) * DSP_HRTF_N);
    if (!Y || !wq || !hr || !ph || !x || !w) { free(Y); free(wq); free(hr); free(ph); free(x); free(w); return 0; }
    for (int i = 0; i < SADIE_D2_ELS; i++)
        for (int j = 0; j < SADIE_D2_AZS; j++) {
            const int p = i * SADIE_D2_AZS + j;
            const double el = (-90.0 + i * SADIE_D2_EL_STEP) * HPI / 180.0, az = j * SADIE_D2_AZ_STEP * HPI / 180.0;
            /* head frame: f = cos el cos az, left = cos el sin az (r = -left), u = sin el */
            Y[p * 4 + 0] = 1.0;
            Y[p * 4 + 1] = -cos(el) * sin(az);
            Y[p * 4 + 2] = sin(el);
            Y[p * 4 + 3] = cos(el) * cos(az);
            double band = cos(el) * (i == 0 || i == SADIE_D2_ELS - 1 ? 0.25 / SADIE_D2_AZS : 1.0);   /* poles: one point */
            wq[p] = band;
        }
    const double fc = 1500.0;
    for (int e = 0; e < 2; e++) {
        for (int k = 0; k < DSP_HRTF_K; k++) {
            const double freq = (double)k * 48000.0 / DSP_HRTF_N;
            /* each point's response at bin k, delay included (relative to the base delay already in the table) */
            for (int p = 0; p < npts; p++) {
                const float* r = h->re + ((size_t)p * 2 + e) * DSP_HRTF_K;
                const float* q = h->im + ((size_t)p * 2 + e) * DSP_HRTF_K;
                const double a = -2.0 * HPI * k * h->delay[p * 2 + e] / DSP_HRTF_N;
                const double c = cos(a), s = sin(a);
                double tr = r[k] * c - q[k] * s, ti = r[k] * s + q[k] * c;
                if (freq > fc && k > 0) {
                    /* magnitude least squares: the target's phase is the previous bin's fit */
                    double mag = sqrt(tr * tr + ti * ti);
                    tr = mag * cos(ph[p * 2]); ti = mag * sin(ph[p * 2]);
                }
                hr[p * 2] = tr; hr[p * 2 + 1] = ti;
            }
            double A[4][4] = { { 0 } }, br[4] = { 0 }, bi[4] = { 0 };
            for (int p = 0; p < npts; p++)
                for (int a = 0; a < 4; a++) {
                    for (int b = 0; b < 4; b++) A[a][b] += wq[p] * Y[p * 4 + a] * Y[p * 4 + b];
                    br[a] += wq[p] * Y[p * 4 + a] * hr[p * 2];
                    bi[a] += wq[p] * Y[p * 4 + a] * hr[p * 2 + 1];
                }
            double A2[4][4];
            memcpy(A2, A, sizeof A);
            solve4(A, br);
            solve4(A2, bi);
            for (int c = 0; c < 4; c++) {
                dre[(e * 4 + c) * DSP_HRTF_K + k] = (float)br[c];
                dim[(e * 4 + c) * DSP_HRTF_K + k] = (float)bi[c];
            }
            /* the fit's phase at every point, for the next bin */
            for (int p = 0; p < npts; p++) {
                double sr = 0, si = 0;
                for (int c = 0; c < 4; c++) { sr += Y[p * 4 + c] * br[c]; si += Y[p * 4 + c] * bi[c]; }
                ph[p * 2] = atan2(si, sr);
            }
        }
        /* keep each filter causal and inside the 257 taps overlap-save allows */
        for (int c = 0; c < 4; c++) {
            float* r = dre + (e * 4 + c) * DSP_HRTF_K;
            float* q = dim + (e * 4 + c) * DSP_HRTF_K;
            dsp_irfft(f, r, q, x, w);
            for (int i = 0; i < DSP_HRTF_N; i++) {
                float g = i < 240 ? 1.0f : i < 256 ? 0.5f + 0.5f * cosf((float)HPI * (float)(i - 240) / 16.0f) : 0.0f;
                x[i] *= g;
            }
            dsp_rfft(f, x, r, q, w);
        }
    }
    free(Y); free(wq); free(hr); free(ph); free(x); free(w);
    return 1;
}
