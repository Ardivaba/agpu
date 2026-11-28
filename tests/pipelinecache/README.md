# Pipeline cache persistence regression

Run `node tests/pipelinecache/run.mjs` on Windows after installing the native toolchain.

This CPU-only test compiles the real core context, compute/graphics pipeline wrappers, and file writer into a
small executable. Vulkan entry points are replaced by a deterministic in-memory cache. It never initializes
the Vulkan loader, creates a real device, submits GPU work, or accesses a game's cache.

It verifies first-pipeline and periodic checkpoints, compute and graphics coverage, shutdown flushing,
failed-pipeline handling, bounded incomplete-snapshot retries, dirty-state preservation after snapshot and
replacement failures, malformed/incompatible cache rejection, and operation without a cache directory.
An event-controlled two-thread case verifies that a pipeline completed while a snapshot is being saved
remains pending for the next checkpoint.
The runner also force-terminates its own checkpoint child and starts a second child, which verifies that
the saved bytes are supplied to cache creation before normal shutdown could have run.

Outputs are isolated under ignored `out/run-*` directories. These tests verify persistence and cache-loading
behavior; they do not measure actual driver cache-hit rates or warm-start compilation time.
