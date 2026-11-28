# Ship render interpolation

Near a solid body, the flight controller follows a curved path. Linear interpolation between two valid physical
poses can cut through the body: at 14,049 m/s, the test's near-Mercury pose loses 13.43 m at its midpoint.
The ship now uses spherical direction interpolation with interpolated radius, blending back to linear motion
over the same altitude interval as physical flight assistance. U/editor projection overrides do not change it.
Physics, input, velocity and collision integration remain unchanged; the camera, hull and searchlights share
the resulting display pose.

`node tests/shipinterpolation/run.mjs` prepares a tiny GPU fixture containing the actual source helper.
Use `--run` or `--run-only` with an exclusive GPU lane. It checks all 32 catalogue sizes, exact endpoints,
stationary and linear paths, ascent, origin offsets, blend weights, tiny angles, antipodal and zero-radius cases.
Its independent double-precision oracle uses the sine-weight spherical formula. Antipodal endpoints have no
unique shortest arc; the implementation chooses a stable plane. Endpoints alone cannot encode extra complete
revolutions within a single physics tick.

The 231-case GPU run passed on the RTX A4500 with no validation errors. Maximum relative radial error was
2.683e-7 and relative arc-position error 6.030e-7. The old linear midpoint lost 13.431 m in the representative
fast-flight case. This isolates interpolation correctness; complete-game moving-camera checks are separate.
Evidence is kept locally under `tests/out/ship-interpolation/probe/`.

## Full-game fractional-tick integration

`node tests/shipinterpolation/flight.mjs` prepares an unmodified complete project snapshot with models and
textures linked to the source assets. It starts from the gallery's validated Mercury bootstrap and uses native
typed state/input overrides: 55 m above the mean radius, tangent velocity 14,049 m/s, N+W held, frozen orbits,
60 Hz physics and 120 Hz render updates. This altitude clears Mercury's terrain envelope while retaining full
surface assistance. Use `--run` for preparation and execution, or `--run-only` to execute an existing plan after
acquiring the GPU lane. `--source`, `--out`, `--player` and `--cache` select paths; each run needs a fresh output.

The 121-render-frame/60-tick run passed at 960x540 on the RTX A4500, with complete assets and zero Vulkan
validation errors. The actual native `[Local]` display fields are read back after `OnUpdate`. Inverting the
normalized forward blend independently recovered alpha `0.4999999984`; the position was then compared with a
double-precision sine-weight arc oracle. At the final 18,291 m/s speed, the old chord would sink **20.900 m**.
Actual display-position error was **0.0000254 m**, and radius error **0.0000132 m** (5 mm tolerance).
Full assistance remained active; no collision or pose workaround was needed. Physical endpoint altitudes were
54.560/54.553 m; this test preserves those actual simulation endpoints rather than asserting constant physical
altitude. The screenshot was inspected, but this short run is a hookup check, not a terrain-motion or frame-rate
benchmark. Original arguments, source/binary identities, logs, state and image are saved under
`tests/out/ship-interpolation/flight/`.
