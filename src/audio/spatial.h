/*
 * spatial.h — the acoustic renderer: turns the GPU acoustic simulation (src/audio/acoustics*, docs/audio-design.md)
 * into sound. Owner: audio-dsp. See src/audio/README.md "Spatial renderer".
 *
 * One miniaudio node on the engine's endpoint. Positional voices of a project with "sgpu.audio.acoustics" on play into
 * it instead of a pan + strip: per source a propagation delay line (Doppler falls out of the delay change), the direct
 * path and up to three paths through openings rendered binaurally (HRTF, SADIE II KEMAR) with per-band EQ (8 octave
 * bands: transmission, diffraction, air absorption), the early reflections convolved with an order-1 ambisonic IR
 * synthesised from the simulation's energy histograms (uniformly partitioned FFT convolution), and a shared late reverb
 * (16-line feedback delay network with per-band decay) for the tail. Fixed 256-frame blocks at 48 kHz.
 *
 * Real-time rules: the audio thread never allocates, locks or waits. Every parameter crosses by a triple buffer per
 * source (the writer fills the spare slot and swaps it in; the reader takes the newest when it starts a block).
 *
 * Threads: the sg_spatial_set_* calls are for ONE producer thread (the game thread). sg_spatial_process is the audio
 * thread (or the game thread for a capture, which then runs everything synchronously: bit-identical renders).
 */
#ifndef SGPU_SPATIAL_H
#define SGPU_SPATIAL_H

#include <stdint.h>

typedef struct sg_spatial sg_spatial;
struct sg_audio;

#define SG_SPATIAL_BANDS        8      /* octaves 62.5, 125, 250, 500, 1k, 2k, 4k, 8k Hz; edges fc / sqrt2 .. fc * sqrt2 */
#define SG_SPATIAL_MAX_SOURCES  64     /* acoustic index 0..63 */
#define SG_SPATIAL_MAX_PATHS    12     /* per source: kind 0 (1), kind 1 (up to 3 rendered), kind 2 (up to 8) */
#define SG_SPATIAL_MAX_BINS     64     /* reflection histogram bins (5 ms each: 320 ms) */
#define SG_SPATIAL_BLOCK        256u   /* frames per audio block (5.33 ms at 48 kHz) */
#define SG_SPATIAL_RATE         48000u
#define SG_SPATIAL_SPEED        343.0f /* m/s */

enum {
    SG_SPATIAL_PATH_DIRECT   = 0,   /* straight line source -> listener, gain = transmission through what is crossed */
    SG_SPATIAL_PATH_OPENING  = 1,   /* round / through an opening: length of the bent path, dir from the opening */
    SG_SPATIAL_PATH_SPECULAR = 2,   /* early specular reflection (image source): rendered as a discrete echo */
};

typedef struct sg_spatial_path {
    float    length_m;   /* source -> listener along the path, metres */
    float    dir[3];     /* arrival direction at the listener, unit, engine world space: FROM the listener TOWARDS
                            where the sound appears to come from */
    float    gain[8];    /* amplitude per band: transmission, diffraction, wall losses, directivity. NOT 1/r and NOT
                            air absorption: the renderer applies both from length_m */
    uint32_t kind;       /* SG_SPATIAL_PATH_* */
} sg_spatial_path;

/* The renderer of an sg_audio (audio.c), NULL when acoustics are off for the project or there is no engine. */
sg_spatial* sg_audio_spatial(struct sg_audio* audio);

/* The listener pose the simulation used (engine world space, metres, +Y up); directions in the calls below are
   rotated into the head with it. */
void sg_spatial_set_listener(sg_spatial* sp, const float pos[3], const float fwd[3], const float up[3], const float vel[3]);

/* Paths of acoustic source `index` (0..63) for the voice that index had at frame `gen`. Kind 0: only its gain is used
   (delay, Doppler and direction come from the freshest sound record). Up to SG_SPATIAL_MAX_PATHS. */
void sg_spatial_set_paths(sg_spatial* sp, uint32_t index, uint32_t gen, const sg_spatial_path* paths, uint32_t n);

/* Reflected energy of source `index`: data = [bins][8 bands][4] floats, order-1 energy moments, ACN order / SN3D with
   the ENGINE WORLD axes taken as (x, y, z): [0] = E, [1] = E * d.y, [2] = E * d.z, [3] = E * d.x, d = arrival direction
   (from the listener towards where the energy comes from, world space). bin_s seconds per bin (5 ms), time from
   emission, energy relative to the source's energy at 1 m (a ray at r metres adds 1 / r^2 to [0]). late[8]: energy
   beyond the last bin, per band. */
void sg_spatial_set_reflections(sg_spatial* sp, uint32_t index, uint32_t gen, const float* data, uint32_t bins,
                                float bin_s, const float late[8], double sim_time);

/* The listener's own response (a source at the listener; same layout and units as sg_spatial_set_reflections):
   what a new voice starts from when no source near it has results yet, so a one-shot is in the room from its first
   sample instead of dry until its own results arrive. Forgotten when the listener jumps (> 2 m) until the next call. */
void sg_spatial_set_room(sg_spatial* sp, const float* data, uint32_t bins, float bin_s, const float late[8],
                         const sg_spatial_path* spec, uint32_t n_spec);   /* + its early echoes (kind 2, up to 8) */
/* The listener region's late reverb: per-band T60 (s), optional order-1 direction weights (the same four as above,
   normalised so [0] = 1; NULL = isotropic), and the mixing time (s) where the late field begins. */
void sg_spatial_set_reverb(sg_spatial* sp, const float t60[8], const float sh_weight[4], float mixing_time_s);

#endif
