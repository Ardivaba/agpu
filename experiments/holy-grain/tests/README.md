# Lamp visibility cache

```sh
node experiments/holy-grain/tests/lamp-cache.mjs
```

This CPU test extracts the actual `RefreshLampKey`, `SameLampEndpoint`, `LampIrradiance`, and per-grain reset logic. An uncached reference reads current light endpoints independently; a small analytic blocker supplies deterministic visibility to both paths. The test compares 69,126 RGB values through source movement, single-ULP changes, body/geometry changes, floating-origin rebases, lamp disappearance, brightness/color/power changes, epoch wrap while on and off, and newly contributing cone/range/backface cases. It also checks that the bypass retraces both lamps. Current result: zero RGB error. Use `--prepare-only` to generate C# without compiling. Requires Node and a .NET 10 SDK. The command uses the repository SDK when present, otherwise `dotnet` on PATH; `DOTNET_EXE` can select another SDK. It does not launch the game or use the GPU. Outputs stay under ignored `tests/out/holy-grain/lamp-cache-proof/`.

The production key uses exact body-relative endpoints, body identity and geometry generation, with no movement tolerance. A grain records a known result only after tracing; a skipped cone/range/backface test remains unknown. Turning or recoloring a stationary light still recomputes irradiance. `ReuseLampVisibility=false` provides an otherwise identical always-trace control. Repeated visibility work can disappear while endpoints are stationary; this makes no performance claim for continuous flight. This fixture tests cache semantics, not the terrain traversal or GPU scheduling.

Diagnostics reflect the optimization: `Sources` contains outgoing radiance including the previous iteration's reflected feedback, rather than direct illumination alone. `LampUnresolved` counts actual trace attempts, so repeated reuse does not repeatedly increment that counter.
