# Frame upload allocation regression

The upload ring's initial size accounts for authored passes and input uploads. Module compute dispatches also allocate per-dispatch uniforms. A one-pass, one-player game previously had room for only 140 such records after its six input uploads. Exhaustion silently bound an uninitialized dummy uniform buffer, corrupting both gameplay dispatches and the final presentation coordinates.

The allocator now appends reusable chunks to each frame slot. Existing buffers and their addresses remain valid for already-recorded commands. A slot resets its cursors only after its completion fence; teardown waits before releasing all chunks. Allocation failure is logged, affected commands are skipped, and rendering submits any valid recorded work before returning the error.

## CPU allocator/lifetime test

```powershell
node tests/uploadring/allocator.mjs
```

This compiles the actual allocator extracted from `frame.c`, with mocked buffer allocation. It checks marker preservation, stable addresses, three frame slots, eighteen frames, peak-capacity reuse, and injected allocation/mapping failure. Its checks remain enabled in optimized builds. An optional `--legacy-source <old-frame.c>` proves the old 140-record limit.

## Native GPU test

```powershell
node build.mjs --no-copy --build-dir tests/out/uploadring/build
node tests/uploadring/run.mjs --build tests/out/uploadring/build
```

Use an exclusive GPU test lane. `--build-only` builds the fixture without launching it. The test links against the specified build's objects and never installs binaries.

A test-only module repeatedly dispatches one small shader through the real `sg_game_dispatch` and `sg_game_dispatch_indirect` paths. Each invocation records its resolution, tick, frame, tick ordinal, and unique marker. The fixture verifies every record after all frames, plus the final red/blue image after each frame. It covers 0/1/3/4/64 ticks, repeated ring-slot reuse, two resizes, and four paused presentation-only frames. The one authored Image pass keeps the initial capacity small enough to reproduce the original failure.

For an untouched older native build, `--expect-overflow` requires both corrupted uniform records and image corruption while rejecting unrelated failures. The same fixture source links against either build without accessing the changed internal game layout.

Validated on RTX A4500, 2026-11-03:

| Check | Before | After |
| --- | ---: | ---: |
| Corrupted uniform records / 8,028 | 5,936 | 0 |
| Corrupted image frames | 8 | 0 |
| Checked image pixels | 87,272 | 87,272 |
| Vulkan validation errors | 0 | 0 |
| CPU marker records verified | — | 14,124 |

The full island scene independently reproduced the user's solid-grey frame at four ticks per rendered frame. With this fix, the identical stress case renders the terrain, ship and HUD; the one-tick control image is byte-identical before and after. Local evidence is under `tests/out/holy-grain/{upload-ring,grey-flash}`. `upload-ring/cpu-final` contains the final CPU proof; the earlier `cpu` folder includes a superseded harness-development run.
