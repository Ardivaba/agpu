# Island

A tropical island running entirely on the GPU as Shadertoy-style passes (`project.json`):

| Pass | What |
|---|---|
| `game.glsl` (compute, tick) | The player (first person: walk, run, jump, swim), footprints, the weather cycle, palm placement, viewpoints. |
| `sand.glsl` (compute, tick) | A 2048 x 2048 grid of 2.5 cm cells around the player holding the sand's deformation: footprints pressed in with a rim, washed away by the swash and slowly by rain and wind. It lives in `sg_state` and wraps round as the player moves. |
| `ocean_a.glsl` / `ocean_b.glsl` (buffers A, B) | Two tileable cascades (233 m swell, 37 m chop) of lattice-locked Gerstner waves with deep-water dispersion; the surface's Jacobian seeds foam that lingers and trails. |
| `clouds.glsl` (buffer C, 960 x 540) | Volumetric clouds raymarched through a 650-1900 m layer of wind-advected noise, lit by the sun and sky; rain thickens and darkens them, lightning lights them. |
| `terrain.glsl` (buffer D) | The island's height (with shrub clumps) baked once into a 1024 x 1024 texture. |
| `image.glsl` | Raymarches the terrain, ocean and palms (SDF trunks and pinnate fronds bending with the wind and its gusts), then shades: refraction into a turquoise lagoon with caustics, sky and cloud reflections, light through wave crests and leaves, wet and dry sand with ripples and footprints, cloud and palm shadows, fog, rain streaks and drop rings. |

Controls: click to capture the mouse (or arrow keys to look), WASD, Shift to run, Space to jump; 1 clear, 2 windy,
3 storm, 4 automatic weather; V jumps between viewpoints. The player's recorder: P record/pause, O save.

The terrain uses scanned CC0 PBR materials from Poly Haven (4K, packed into two 8192 atlases; `terrain_pbr.glsl`):
dry beach ripples (`aerial_beach_01`, 30 m), sand grain close up (`dense_sand`, 1.8 m), wet sand
(`damp_beach_sand`, 2 m) and the jungle floor (`forest_leaves_02`, 3 m). They're not in git: fetch and pack them
once with `node examples/island/tools/fetch-textures.mjs` (~400 MB of downloads, needs the toolchain's
ffmpeg). The shading is physically based (GGX, Burley diffuse, sky irradiance and blurred reflections, a water film
in the swash), with parallax displacement near the eye (ripples, grains, footprints) and their own shadows.

Run: `build/sgpu-player.exe examples/island --tools <abs path to .toolchain>`.
