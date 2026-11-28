# Handover: sdk-script (Node, then Lua) to SDK 0.2.0

Brief: `handover/sdk-brief.md`. Coordinator: sdk = `ad7b4d19a45b62072`. Rules: no agents, every heavy command through
`lockf -k .build.lock perl -e 'alarm 300; exec @ARGV' ...`, edit only sdk/node, sdk/lua, hosts/node, hosts/lua, the
two hello plugins (+ deployed copies in examples/polyglot-editor) and examples/sources-in-seven/Editor/{node,lua}.

## STATE RIGHT NOW (top = most urgent)

**BROKEN MID-STEP: the Node SDK does not load.** `sdk/node/src/plugin.ts` imports `./assets.ts`, which is not written
yet. Until it exists the node host fails for every plugin. Next step is writing it.

## Node: done (written, NOT yet run or type-checked)

- `sdk/node/src/errors.ts` (new): `BusError`, `ErrorCode` incl. `cancelled`, `ERROR_CODES`.
- `sdk/node/src/ui.ts`: all v0.1 builders (`section badge vector color picker value spacer item option`), new props
  on v0 nodes, event kind `toggle` (`onToggle`), JSX intrinsic elements. Options are an object after the main props.
- `sdk/node/src/plugin.ts`: SDK_VERSION 0.2.0, topic constants + `Topics` payload types, typed scene / assets /
  commands wrappers, `ComponentRef` (`at`, `of`; bare number = index, bare string = type), `callJob`,
  `plugin.project / projectPath / cacheDir / library / localId`, `plugin.source / importer`, `_loaded()` (the host
  must call it after setup: prints missing plugin.json entries), handlers collected from a section's `header`.

## Node: next, in order

1. `sdk/node/src/assets.ts`: port of `sdk/python/agpu/assets.py`. Must export what plugin.ts imports:
   `registerSource, registerImporter, report, AssetsState, Importer, ImporterDefinition, Job, Source,
   SourceDefinition`, plus `Jobs Session ImportJob Dep Cancelled item license folder typeOf formatOf browse page CC0
   declarations missing merge SOURCE_METHODS IMPORTER_METHODS`. Decisions: jobs are promises, `quick` in ms (1500);
   cancel = AbortController (`job.signal`), `job.check()`, `job.pause()` (yield to the event loop, then check);
   hooks sync or async; source = class extending `Source` or plain object (`Object.assign(new Source(), literal)`);
   importer hook is `import(job)`, `importFile` accepted. Trap: Node fs errors carry `code: "ENOENT"`: map
   ENOENT / ENOTDIR to the `missing` code, only the protocol's own codes pass through as they are.
   Start the file with `/// <reference types="node" />` (plugins have `"types": []`).
2. `sdk/node/src/index.ts`: export `assets` namespace, the new types and constants.
3. `sdk/node/package.json`: version 0.2.0, devDependencies `@types/node` (pinned) and `yaml` 2.6.1 (README test);
   `npm install` under the lock; `npm run check`.
4. `hosts/node/host.mjs` + `runtime.mjs`: pass `host.init`'s `project` to the worker (`workerData.project`) and to
   `new Plugin({id, manifest, dir, project})`; call `plugin._loaded()` after setup. Checked for `/` in ids: only
   the Worker `name` uses the id (fine); nothing builds a file name from it.
5. Tests `sdk/node/tests/sdk.test.ts` (`node --test`), porting `sdk/python/tests/test_sdk.py`; README `ts` blocks
   extracted, type-checked with tsc and run.
6. `sdk/node/README.md`, `hosts/node/README.md`.
7. hello-node `components` view (as hello-python), conformance 15/15, deploy to
   `examples/polyglot-editor/Editor/node/hello-node` (deployed copy was identical to master when checked).
8. Host driver for the new surface: `hosts/node/tests/v01.mjs` (+ a probe plugin with a library-style id).
   `hosts/python/tests/driver.py` is shared and NOT ours to edit.
9. Example `examples/sources-in-seven/Editor/node/npm-pack` (kind `npm-pack`, `file:.tgz`, npm package `tar`),
   `e2e.json`, `agpu-assets conformance`.
10. Message sdk, then Lua (same list; jobs are coroutines; example kind `swatches`, `file:.gpl`).

## Lua: nothing started.

## Scratch

Nothing worth keeping in the scratchpad yet.
