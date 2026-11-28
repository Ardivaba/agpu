# Solar HUD regression

The fixture copies actual `WorldNavigationHud.gs`, `RinggateHud.gs`, `RinggateRaster.gs`, `SolarHudCatalog.gs` and the
exact Ringgate glyph atlas. It extracts the production
rigid frame, unit conversion and camera orientation helpers. Minimal fixed bodies and a deterministic camera
replace orbital motion and terrain; the actual HUD selects targets, projects through `Ui.WorldToScreen` in
`OnUpdate`, fades its own fields, and draws its Ringgate labels in the actual screen draw callback.

```powershell
node tests/solarhud/run.mjs --prepare-only
node tests/solarhud/run.mjs
# Select a built native runtime/compiler or one scenario:
node tests/solarhud/run.mjs --compiler path/to/gsc.exe --player path/to/sgpu-player.exe --case overview-held
```

Preparation CPU-compiles the isolated fixture without launching a player. `--source-project <directory>`
selects another source; production island is the default. The default executable is
`build/sgpu-player.exe`, with `build/gsharp/gsc.exe` as compiler.
`SGPU_GSC` and `SGPU_TEST_PLAYER` are also supported.
The runner refuses GPU execution while another
standalone exists and has no automatic cold-compilation timeout. Source hashes and scenario oracles are saved
under a fresh directory in `tests/out/solar-hud` (`--out` overrides it). It does not change a live project or its scene.

Seven aim scenarios cover a forward Mars name and 900 m surface range; a body behind the camera; Moon blocking
Mars; the same occluder inactive; a translated/rotated flat frame with a known off-centre target; unknown orbit
fallback; and acquisition, near-tie hysteresis, decisive reselection and fading after turning backwards. The
expected IDs and distances come from explicit poses, not a second implementation of target scoring.

Ten further scenarios exercise the actual GPU UI overview: a matching aim reference, RMB held, RMB released,
disk intersections at all four viewport edges, a corner that passes the individual side planes but misses the
viewport, a sphere whose corner is visible, camera inside a body, no bodies, a translated/rotated flat frame,
and catalogues of 32, 64 and 256 aligned bodies. The last three vary instance count without changing shader
source. Input uses the real mouse-button event path (`1001`), not a synthetic held property.

The GPU probe checks unique body IDs, every panel pair for overlap, viewport bounds, visible dimmed bodies,
physical ranges, metre/km/Mm/Gm/Tm thresholds, and the 8,192-record ceiling. The 256-body case deliberately
exceeds available screen slots and must report the exact overflow. Release must clear all overview records
immediately while the current aim target remains acquired. Its final PNG must equal the matching aim-only
reference byte for byte. The rotated-frame anchor is independently calculated from its explicit camera basis.

Assertions use the actual component dumps, including packed name/type decoding, range and projected position.
The 640-by-360 screenshots must contain the green HUD glyphs/brackets. This verifies draw execution, not visual
quality. Position/projection tolerances allow float32 roundoff in the translated frame. The suite does not
claim coverage of orbital scheduling, terrain occlusion, arbitrary aspect ratios or full-world performance.
Generate and self-check all 38 glyph masks with `node examples/island-gs/tools/build-ringgate-atlas.mjs`.
