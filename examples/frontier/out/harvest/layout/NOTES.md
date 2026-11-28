# Harvest layout: notes

**Camera (final): pitch 2.91 degrees up, yaw 0 (looks down -Z), fov 40, eye 1.62 m above the figures' ground.**
For the sky pass: SKY_PITCH_DEG = pitch minus the estimate in LOOK.md (3.2) = -0.29; SKY_YAW_DEG = 0. Horizon row 412.6 of 724.

- Position [0.0, 1.62, 0.0], target [0.0, 2.12767, -9.98711]. FPS Camera: EyeHeight 64.425 in, StartPitch -2.91, StartYaw 0, FieldOfView 40.
- How: `crawlerfit4.py` renders the crawler alone in the player at each trial pose and matches the Canny edges of that
  render (interior edges included) with the reference's, both ways. Free: camera pitch, lens, and the crawler's pose
  (column, distance, yaw, height, its own pitch and roll). Three starts at fov 40 / 50 / 57 all lock on; fov 40 has the
  lowest cost (2.86 against 3.42 and 3.50), so the lens stays 40. Outline-only fits did not converge here.
- Crawler: [471.98, 20.051, 32.65, -1.161, 2.38, -1.53] (pixel column, distance m, yaw, origin height relative to the eye, pitch nose-down, roll). It stands on a
  rise, 0.46 m above the figures' level, nose 2.4 degrees down.
- Eye height: the feet of the woman, the red robot and the thin robot are 1.62 to 1.64 m under the eye; that level is y = 0.
  The digger stands 0.12 m lower, the alien 0.57 m lower, the truck 0.47 m lower.
- Ground: `terrain_gen.py` writes `harvest/ground/layout_terrain.obj` (240 m square, 2 m facets) through those heights;
  `terrain.py` queries it. Regenerate: `python3 terrain_gen.py && ./render.sh`.
- Fits per object: `fit4.py` (edges of a player render), `figfit.py` (outline); numbers in `params.py`; `measure.py` -> `measure.txt`.
