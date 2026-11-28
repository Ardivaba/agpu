# HRTF: SADIE II, subject D2 (KEMAR)

`sadie_ii_d2.h` is derived from the **SADIE II database** (Spatial Audio for Domestic Interactive Entertainment),
AudioLab, Department of Electronic Engineering, University of York: subject D2, a KEMAR 45BC head and torso, 8802
directions at 1.2 m, 48 kHz, 256-tap diffuse-field equalised HRIRs (`D2_48K_24bit_256tap_FIR_SOFA.sofa` from
`D2_HRIR_SOFA.zip`, https://zenodo.org/records/12092466, linked from
https://www.york.ac.uk/sadie-project/database.html).

Licence: **Apache License 2.0** (`LICENSE` in this folder), as stated in the SOFA file's `License` attribute:
"Copyright 2018, University of York, Licensed under the Apache License, Version 2.0".

Required citation (the database asks that the original be referenced whenever it is used):
C. Armstrong, L. Thresh, D. Murphy, G. Kearney, "A Perceptual Evaluation of Individual and Non-Individual HRTFs: A
Case Study of the SADIE II Database", Applied Sciences 8(11), 2029, 2018. doi:10.3390/app8112029

Changes made (NOTICE, Apache 2.0 section 4b): regular 10 x 10 degree grid (nearest measured direction, at most 5
degrees away), minimum phase, truncated to 96 taps with a 16-tap fade (at least 99.4 % of each response's energy
kept), per-ear onset delays extracted, 16-bit quantisation. Regenerate with `tools/audio/bake_hrtf.py` (needs h5py and
numpy on the build machine only).
