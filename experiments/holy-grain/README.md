# Holy Grain — experimental terrain light transport

This opt-in experiment preserves the latest coverage prototype. It is **not enabled in the main island project**. A 32×32 body-fixed terrain cache transfers diffuse sunlight and ship-searchlight color through a sparse visibility graph, with bounded feedback and retained lighting during tile changes. Earth keeps its existing lighting; the experimental field currently supports other solid bodies only.

Prepare a separate project from the current island source using Node.js (standard modules only):

```powershell
node experiments/holy-grain/prepare.mjs --out tests/out/holy-grain/my-test/project
```

`--out` must name a new directory. Optional `--source <island-project>` selects another compatible island checkout. The script copies source, configuration and orbital data; links the complete models/textures folders; applies the receiver overlay only if its surrounding code matches exactly once; and appends one component instance. It records source hashes in `holy-grain-prepare.json`. It does not delete files, compile shaders or launch the game. Keep the original asset folders available while testing the prepared project.

Use a compiler containing the `RemoteCallHelper` out/ref qualifier correction: the lighting receiver relies on a cross-component output parameter. The standalone player can open the generated `project.json` through its usual project-launch options. Set the scene component's `Active` property to `false` for an otherwise matched comparison.

Status and limits:

- The earlier `c8` prototype failed the visual goals: the daylight image became too dark, and its red-searchlight test had no visible receiving terrain inside the cache. The subsequent coverage version reached visible terrain, but matched full-scene captures still showed very little improvement. At 1600×900 on RTX A4500, the selected shaded daylight region gained only 0.85 display-luma codes for 0.642 ms extra GPU time; the night penumbra gained 0.20 codes for 2.570 ms extra. These are single profiled pairs, not a visual-upgrade or 120-FPS claim. Evidence is in ignored `tests/out/holy-grain/receiver-review/visual-review.md`.
- Math/transport tests and exact terrain-triangle visibility fixtures passed. Those checks do not prove the complete effect is artifact-free. Geometry is cached terrain, not arbitrary mesh or physics-collider geometry.
- Receiver interpolation retains a known narrow-ridge limitation: a four-corner interpolation can mix coplanar samples across a small intervening blocker. An attempted precomputed terrain-ceiling fix passed its analytic obstruction tests but retained only 15–19% of grains in the real scenes, effectively eliminating the lighting. It was rejected and removed. The original bilateral gather remains; no leak-free claim is made. The rejected snapshot and evidence remain under ignored `receiver-ceiling` and `receiver-review` output folders.
- Cache boundaries, changes of body and flight/projection transitions need further visual review. Cost and usefulness must be measured before any main-project integration.

The current revision also calculates outgoing reflected feedback once per grain, removes an unreachable home-terrain reduction kernel, and caches lamp visibility only while the exact ordered body-relative lamp endpoints and terrain generation stay unchanged. `ReuseLampVisibility=false` provides an always-trace control in the same compiled project. Cone/range skips remain unknown; brightness, color, cone and attenuation are evaluated every frame. Moving lamps invalidate visibility with no displacement tolerance. The cache adds 8 KiB; stationary savings do not imply faster tracing during flight.

Matched controls for revision `8872fcad` on RTX A4500 at 1600×900 measured 20.512 → 20.126 ms median GPU time with live orbits (0.386 ms saved), and 20.3575 → 18.579 ms with frozen orbits and unchanged endpoints (1.7785 ms saved). Each pair used 600 frames, 240 warmup frames, identical code and only the reuse toggle changed. Final images and compared lighting buffers were exact matches; the optimized frozen view also matches the preceding coverage prototype's image exactly. These are bounded profiled comparisons, not a general frame-rate guarantee. Live orbital motion changed the endpoint epoch 409 times and reduced reuse substantially.

A separate 540-frame replay with live orbits, flight, camera turns and lamp toggles passed Vulkan validation. All 449 recorded frames, the lossless final image and compared lighting/geometry buffers matched the always-trace control. The replay crossed a cache tile and exercised retained-cache blending. This establishes output preservation for that route; it does not resolve the original bilateral leakage or the weak visual contribution. Results and raw captures are under ignored `tests/out/holy-grain/receiver-review/optimized-*`.

`Sources` now contains outgoing direct light **plus reflected previous-iteration feedback**. Diagnostic replay must not add that feedback twice. `LampUnresolved` counts actual attempted queries, so caching changes its frequency. See [focused tests](tests/README.md) for source-extracted lamp-cache checks. Those CPU tests complement GPU validation and image comparisons; they do not replace them.

Only source, tests and documentation belong here; build products, screenshots and benchmark output remain under ignored test-output folders.
