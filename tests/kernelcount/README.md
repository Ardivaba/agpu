# Count dispatch elision

Large native component kernels with a `Count` field use a small GPU prepass to
skip their dispatch when every live instance has a zero count. Signed negatives
clamp to zero; unsigned values clamp to `Threads`. Active dispatch dimensions
remain unchanged, including `Kernel.GroupCount` and raw GLSL `gl_NumWorkGroups`.
Kernels with fewer than 256 workgroups retain the original direct path.

The prepass runs immediately before each eligible kernel. It sees lifecycle and
earlier kernel writes, handles State and Local fields, and preserves instance row
indices. The arguments stay on the GPU. Explicit barriers cover argument reads
before reuse and compute writes before the indirect read. Invalid metadata or
buffer allocation failure falls back to the original dispatch.

Build an isolated player, then coordinate the GPU lane before running:

```powershell
node build.mjs --build-dir tests/kernelcount/out/build --no-copy
node tests/kernelcount/run.mjs --prepare
node tests/kernelcount/run.mjs
```

The test compares all component states from direct and indirect execution with
an independent CPU oracle over 70 simultaneous instances. It covers zero,
negative, large unsigned and over-limit counts; activation by an earlier kernel;
tick and frame stages; disabled instances; Local fields; shared-memory partial
groups; unchanged GroupCount; and the unchanged small-kernel path. The only
maximum-count instance is beyond the reduction's first 64 lanes.

Set `SGPU_KERNEL_INDIRECT=0` to retain direct dispatch for performance A/B tests.
`SGPU_TEST_PLAYER` overrides the test's isolated player. Outputs are ignored under
`out/`; neither command deploys native binaries.
