# tests/audio-lab: rendering and measuring the acoustics

Renders every scenario of `scenarios.py` (scenes of examples/audio-lab with options) headless to WAV with each audio
system, measures the captures, draws what was measured, and lays out the listening set. Python 3.9 + numpy, scipy,
matplotlib (the conda install on the team's Mac has them). Every player run takes one slot of the team's lock (editor-rs/tools/slot) for itself.

```bash
python3 tests/audio-lab/run.py                                   # render old, new, new-stereo; measure; report
python3 tests/audio-lab/run.py --only shoebox,door --variants old
python3 tests/audio-lab/run.py --no-render                       # measure what is there
python3 tests/audio-lab/steam/render.py      (each scenario takes a slot itself)   # Steam Audio reference
python3 tests/audio-lab/run.py --no-render --variants old,new,new-stereo,steam --listening "$HOME/Desktop/A&GPU audio listening"
```

Output in `out/` (not committed): `<variant>/<scenario>.wav`, `<variant>/<scenario>.acoustics.json` (the simulation's
own report, `SGPU_AUDIO_REPORT`), `report.json`, `report.md`, `pictures/` (spectrograms, energy decay curves per band,
Doppler tracks, echo envelopes).

## What is measured (measure.py)

| | how |
|---|---|
| EDT, T20, T30 per octave band (62.5 Hz .. 8 kHz) | the response to a one-sample click, band-filtered (Butterworth octaves), Schroeder backward integration with the noise floor (last 10%) subtracted and the integral truncated where the decay meets it; least squares over 0..-10, -5..-25, -5..-35 dB (ISO 3382-1). Median over the clicks of a run. |
| DRR, C50, C80 | energy within ±2.5 ms of the direct peak vs the rest; before/after 50 and 80 ms |
| arrival direction | ITD by GCC-PHAT over the first 4 ms (Woodworth spherical head, 8.75 cm, for an azimuth) and ILD; a pan-only stereo mix shows ITD 0 and only ILD |
| echo | the envelope's strongest peak 80..400 ms after a clap; its ITD/ILD |
| Doppler | STFT peak track (8192 window, parabolic interpolation) of the 1 kHz tone along the pass vs f c / (c + v_radial) |
| door / window | level and spectral centroid per phase (closed, door open, closed, window open) and per band |

Self-test (synthetic exponential decay, RT60 1.2 s, -80 dB noise floor): T30 1.21-1.23 s in all eight bands, ITD of a
20-sample delay exactly 417 µs.

## Variants

* `old`: `"sgpu.audio.acoustics": false`. On this Mac (no ray query) the old system's occlusion, bounce and room
  estimate never run: it is dry, panned and attenuated by distance.
* `new` / `new-stereo`: the acoustic simulation at quality high, binaural / plain stereo.
* `steam`: Steam Audio 4.8.1 (the official open-source release, Apache-2.0), downloaded into `$TMPDIR/steam-audio`
  and never vendored; `steam/render.c` drives it (direct with volumetric occlusion and frequency-dependent
  transmission, real-time convolution reflections 16384 rays x 32 bounces, ambisonics order 2, default HRTF),
  `steam/render.py` feeds it the same scenes, schedules and moving geometry, with our acoustic materials collapsed onto
  its three bands. Steam Audio has no Doppler, and its pathing (sound through openings) needs baked probes: not used.
