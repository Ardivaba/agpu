# Component constant cache regression

Build the native runtime, then run `node tests/componentcache/run.mjs`. This default check compiles GLSL to SPIR-V on the CPU without creating a Vulkan context. Set `SGPU_TEST_NATIVE_BUILD` to an isolated build directory to test a private native DLL.

The fixture appends an unused component with a unique buffer length. Existing startup, update, buffer initialization and message dispatch programs must remain byte-identical. The aggregate message-link bounds check must change with the component count. Both unconditional type-ID constants and unconditional buffer-length constants caused this regression before their generation changed to macros.

With an exclusive GPU test lane, add `--gpu` to verify used type IDs, buffer lengths, buffer access and message delivery in both scenes. This launches two eight-frame headless validation runs. Results and compilation logs are written under `tests/out/componentcache`.

Acceptance on 2026-11-03 passed the CPU byte comparisons and both GPU variants using the isolated `terrain-refinement/cache-stable-build`. Both scenes reported type ID 1, buffer length 17, tail value 9 and delivered message total 7, with zero Vulkan validation errors. The tested DLL SHA-256 is `271dfa8da73534f978160307cb9ee77e4bcfba6c0c2f9fd88d831fb20765f2ca`; the recorded result is `tests/out/componentcache/results.json`.

This change preserves driver input across unused appended types; source cache keys still include the complete shared component schema. The initial rollout removes existing unused constants and therefore needs a one-time driver cache warmup. It does not stabilize IDs when a component is inserted before an existing type.
