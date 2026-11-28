# audio-dsp handover

Owner: audio-dsp (the spatial renderer: turning the acoustic simulation into sound). Teammates: acoustics (GPU
simulation, owns docs/audio-design.md), audio-lab (materials, GPU#/editor, test scenes, measurements).

## 29 Nov: change by audio-showcase (see audio-showcase.md)

* `sg_spatial_voice_begin_at`: no borrowing from voices whose `wpos` was worked out with a listener pose from before a
  jump (`wpos_ok`, cleared in `sg_spatial_set_listener` on a move over 2 m; set again by the voice's next record). A
  clap after a teleport borrowed a far source's occluded paths and was silent. The trace logs each new voice's borrow.

## What exists

| File | What |
|---|---|
| `src/audio/spatial.h` | API for the simulation: `sg_audio_spatial`, `sg_spatial_set_listener / set_paths / set_reflections / set_reverb` (agreed with acoustics, docs/audio-design.md "Interface") |
| `src/audio/spatial_internal.h` | API for audio.c and tests: config, stats, voices (`sg_spatial_voice_begin/set/end`), `sg_spatial_update`, `sg_spatial_process` |
| `src/audio/spatial.c` | the renderer: delay lines + Doppler, per-band EQ, HRTF per path, order-1 IR synthesis (noise bank), partitioned convolution with epoch crossfades, 16-line FDN late reverb, order-1 binaural decode, IR builder thread, IR dump |
| `src/audio/dsp.{h,c}` | real FFT, complex MAC, octave bands, ISO 9613-1 air absorption, PCG32, RBJ biquads, 8-band graphic EQ |
| `src/audio/dsp_hrtf.{h,c}` | SADIE II D2 lookups (bilinear, min-phase + onsets) and the MagLS order-1 binaural decoder |
| `third_party/hrtf/` | `sadie_ii_d2.h` (baked), Apache 2.0 `LICENSE`, `README.md` (source, citation, changes) |
| `tools/audio/bake_hrtf.py` | regenerates the HRTF table from the SOFA file (needs h5py + numpy, build machine only) |
| `tests/audio-dsp/` | `dsp_test.c` + `run.mjs`: offline renders with analytic checks |
| `src/audio/audio.c` | integration: positional voices into the renderer node when `"sgpu.audio.acoustics"` is on |

## How to build / test

```
/Users/ardivaba/workspace/agpu/editor-rs/tools/slot perl -e 'alarm 300; exec @ARGV' node tests/audio-dsp/run.mjs [test]
```
(compiles dsp_test.c with the renderer sources and runs it; WAVs land in tests/audio-dsp/out/.) Tests: fft, rt60, ir,
doppler, binaural, clicks, determinism, cpu.

## Numbers (M1 Pro, 2026-11-28)

* FDN T60 per octave 125 Hz..4 kHz within 1.5 % of the set value (Schroeder T20), 8 kHz +5.6 %.
* histogram -> IR -> convolution + FDN: T60 within 10 %, early energy rendered / histogram 1.01.
* Doppler, 20 m/s flyby at 1 kHz: +0.001 % approaching, +0.002 % receding vs c / (c + v_r).
* binaural 90 deg: ITD 0.81 ms, ILD 16.8 dB broadband / 18.4 dB at 4 kHz / 4.6 dB at 250 Hz.
* clicks: worst 2.7 ms window above 3 kHz -49.6 dB under the tone while IRs, gains, directions and T60s change.
* CPU per 256-frame block (5.33 ms), everything on: 1 src 88 us, 16 src 500 us (9 %), 64 src 1.88 ms (35 %) at
  0.15 s IR; 0.10 s 28 %, 0.20 s 42 %, 0.32 s 55 %. IR build 40 us (960/s at 64 sources: 3.8 % of a core, worker).

## Decisions

* CPU convolution, not GPU: the GPU block path adds >= 1 frame of latency and frame-time jitter to every block; the
  whole renderer is 35 % of one core at 64 sources with 150 ms IRs. Inverse FFTs are shared by all sources (summed in
  the frequency domain), so a source costs 2 forward FFTs per path plus its IR's multiply-adds.
* Order 1 Ambisonics for reflections and late reverb (4 channels), direct + opening paths straight through HRTF (no
  Ambisonics smearing of the sound that matters most for localisation). Order 2 would cost 9/4 the MACs.
* Kind-2 specular echoes are folded into the per-source IR (exact times, band EQ, direction), not their own delay taps.
* Doppler from the delay line, delay at emission time (d = r / (c + r')): exact moving-source pitch.

## Round 2 (lead: prove no dropouts on the real device path; long IRs, late direction, 5.1)

* sg_audio opens its own output device (audio.c `device_open`, engine gets `pDevice`) and times every callback;
  `sg_audio_device_stats_get` (audio.h). `SGPU_AUDIO_BACKEND=null` (miniaudio null device), `SGPU_AUDIO_SILENT=1`
  (exact zeros to a real device). `tests/audio-dsp/device_test.c` + `device_run.sh` run 64 simulated sources
  for minutes with all 10 cores busy-looped: results in "Numbers (round 2)".
* Two-level partitions (spatial.c SP_HEAD / SP_B2): 8 x 256 then 1024s computed a window ahead, spread by source over
  the window's four blocks; the next IR is taken 4 blocks before the epoch so the tail switches with the head.
  `no_tail_level` in the config for A/B. Test `twolevel`: 0.10 dB max difference to uniform.
* Late field direction from sh_weight (coherent along v, diffuse rest). Test `late_dir`.
* 5.1 output: engine 6 channels, upmix node for the stereo graph, VBAP + AllRAD in the renderer, N-channel limiter,
  6-channel capture, stereo downmix for the recorder tap. Tests `speakers` (offline) and integration `speakers`.
* Fixes: delay-line read position in double (float lost the fraction after 2^24 samples = 5.8 min: pitch
  artefacts in long sessions); a new voice no longer clears 256 KB on the audio thread (birth marker).
* NEON: the MAC loops are auto-vectorised (checked in the assembly: fmla .4s); no hand intrinsics needed.

## Numbers (round 2, M1 Pro, 2026-11-28)

* Real device, Core Audio, default output fed exact zeros (SGPU_AUDIO_SILENT=1), 64 simulated sources (paths 30 Hz,
  64-bin histograms 15 Hz, reverb 4 Hz), callback thread time-constraint scheduled (computation 10 ms of 10 ms):
  - all 10 cores busy-looped + the team's jobs: 24006 callbacks / 240 s, avg 3.73 ms, max 4.67 ms of a 10 ms period;
    over 80 %: 0, over 100 %: 0, late: 0, device overloads: 0.
  - 8x synthetic convolution load (SGPU_AUDIO_SPATIAL_STRESS=8), team load average 9.7-16 on 10 cores: shedding
    settled at 20-22 convolved sources; 18005 callbacks / 180 s, avg 3.61 ms, max 4.64 ms; 0 / 0 / 0 / 0. (Before the
    fix, shed sources kept convolving while their IRs crossfaded: 1444 callbacks over 80 %; now a shed source's IR fades
    out in one epoch and its early energy goes to the late reverb.)
* Null device (miniaudio, SCHED_FIFO thread), 20 s smoke, all cores loaded: max 4.93 ms of 10 ms, 0 over 80 %.
* CPU per block at 64 sources (offline, shared machine): 0.15 s 1.84 ms (34 %), 0.20 s 2.07 ms (39 %, uniform 2.44),
  0.32 s 2.35 ms (44 %, uniform 3.42 ms / 64 %); 5.1 output 1.68 ms.
* Tests all green: fft, rt60, ir (four noise draws: T60 within 10 %, early energy +0.2 dB), doppler, binaural,
  clicks (-51.5 dB), determinism, twolevel (0.10 dB), late_dir (0.04 dB isotropic, 6.5 dB from the left), speakers,
  integration (slot clicks, engine flyby +0.000 %, 5.1 capture: 100 % on SL at 110 deg, flat on the front pair).

## Live game path (round 3)

* Acoustics on by default with "sgpu.events.sounds" + a scene (audio_module.c), "acoustics": false turns it off.
* Fixes found in the live audio-lab scenes: posts for a voice that already ended were dropped (short one-shots never
  got their room); a new voice where the index's last one was keeps its results (only gen changes), elsewhere it
  starts from the nearest recent source's histogram; sources without results use the room's mean late energy; the
  late reverb keeps ringing 4 s after a voice ends (it was cut when the last voice stopped). `SGPU_AUDIO_TRACE=1`
  logs IR builds / installs and ignored posts.
* A new voice also borrows the nearest source's paths (kind 0 gain, openings, echoes), not only its histogram:
  unslotted one-shots get a new index each and used to play free-field for 2-3 frames (lcorridor: first arrival from
  through the wall). After the fix the clicks' first 4 ms are within +-0.7 dB L/R (round the corner).
* Door scene (12 s capture, new build): door closed -50 dB, open -20 dB, closed again back to -50 dB after the tail;
  legacy path constant -24 dB (no occlusion on this Mac).

## Open / next

* audio.c integration: built into libsgpu; `tests/audio-dsp/integration_test.c` drives sg_audio with a capture (slot
  clicks on both paths, a voice-slot flyby through the whole engine path). First player run of a scratch copy of
  examples/audio-lab (flyby, `"acoustics": {...}`): 360 frames, renders, engine pitch up 6 % approaching, arrival later
  by the propagation delay. Simulated reflections arrive once acoustics' AC_HAVE_SPATIAL = 1 is built.
* Fixed (legacy path): voice-slot one-shots of a short click were silent after the slot's first: the slot strip was a
  non-continuous miniaudio node with two output buses and lost the first period of each new sound. Strips and the
  room reverb are MA_NODE_FLAG_CONTINUOUS_PROCESSING now (the room also rings out after the last sound).
* HRTF level: SADIE II D2 is normalised to 0 dB diffuse-field mean below 300 Hz (it is published ~4 dB lower).
