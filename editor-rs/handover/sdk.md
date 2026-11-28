# Handover: sdk (agent ad7b4d19a45b62072)

Task (from the lead): bring all seven SDKs to bus protocol v0.1 (SDK 0.2.0): v0.1 UI builders, typed wrappers for
every v0.1 editor method / topic, first-class asset source + importer helpers, library awareness
(`<library>/<plugin id>`), `plugin.project` / `cache_dir`, one example source per language in
`examples/sources-in-seven`, a `components` view in every hello plugin, docs with tested examples.

The specification is CONTRACT.md, section **"SDK 0.2: the v0.1 surface in every SDK"** (I wrote it). The reference
implementation is Python. The brief the three sub-teammates work from is `handover/sdk-brief.md` (a copy; the one
they were given is in the scratchpad).

## Who does what

| who | agent id | scope | handover file |
|---|---|---|---|
| sdk (me) | ad7b4d19a45b62072 | Python SDK + host, the spec, examples/sources-in-seven scaffolding + `test.py`, final check, CONTRACT Status | this file |
| sdk-script | a196472fd66fc93cd | node, then lua | handover/sdk-node-lua.md |
| sdk-managed | a1d7537dd79dc6790 | dotnet, then jvm (+ Kotlin) | handover/sdk-dotnet-jvm.md |
| sdk-compiled | ad322e7a330c4cb8b | rust, then go | handover/sdk-rust-go.md |

Lead's rules for them: no agents of their own; edits only under sdk/, hosts/, the hello plugins (master + the
polyglot-editor copy) and examples/sources-in-seven/Editor/<eco>; every heavy command through
`lockf -k editor-rs/.build.lock perl -e 'alarm N; exec @ARGV' <cmd>`; no daemon / host left running; no window.
I must run their conformance myself at the end and tell the lead when each pair lands.
Other contacts: importers a078e914d4755e24a (answered what was painful: all in the Python helper; wants the helper
offered as a later optional migration, keeps raw plugins until then), polish a6e279733fca11fe0 (may add UI
vocabulary: every SDK keeps a raw-node escape), lead `main`.

## Done (Python)

- `sdk/python/agpu/ui.py`: v0.1 builders (`section badge vector color picker value spacer item option`) and the
  new props on v0 nodes. `_plugin.py`: scene / assets / commands wrappers, `call_job`, topic constants,
  `plugin.project / project_path / cache_dir / library / local_id`, `plugin.source / importer`, handlers found in
  a section's `header`. `assets.py`: `Source`, `Importer`, `Session`, `Job`, `ImportJob`, `Dep`, `Jobs`, `item`,
  `license`, `CC0`, `browse`, `page`, `declarations`, `missing`, `merge`. `__main__.py`:
  `python3 -m agpu manifest <plugin folder> [--write]`. SDK_VERSION 0.2.0 (pyproject too).
- `hosts/python/host.py`: takes `project` from `host.init`, prints the plugin.json report after a load
  (`agpu.assets.report`), module name keeps `/` of a library id distinct.
- `hosts/python/demo/hello-python`: second view `components`, capability `scene.write` (NOT yet deployed to
  examples/polyglot-editor: deploy only after bus conformance is 15/15; complete file, temp name + rename).
- `sdk/python/README.md`: surface table, components panel, "Write an asset source in 20 lines", "Write an
  importer"; every python block is run by the test.
- `sdk/python/tests/test_sdk.py` (15 tests, 1 s, no host): `python3 sdk/python/tests/test_sdk.py` -> OK.
- `sdk/python/tests/project/Editor/python/pack-source`: the helper as a real plugin (source `sdk-pack` + importer
  `upper`, a slow item that goes pending), plugin.json written by the generator.
- `examples/sources-in-seven`: scene.json, agpu.json, .gitignore, Editor/.gitignore, `test.py` (reads each
  plugin's `e2e.json`: conformance, then mount / browse / import / status / unmount on the project itself, restoring
  agpu.json and removing Assets/ + assets.lock afterwards), `Editor/python/toml-importer` (tomli 2.0.1 pinned;
  `agpu-assets conformance` 11 passed, 0 failed).

## Verify (one locked command; a copy of the script is handover/sdk-scripts/verify_py.sh)

    lockf -k .build.lock perl -e 'alarm 500; exec @ARGV' sh handover/sdk-scripts/verify_py.sh

It runs: the manifest check, the SDK tests, `agpu-assets conformance` of pack-source, `agpu-bus conformance
hosts/python/demo/hello-python` (must stay 15/15), `hosts/python/tests/driver.py --eco python`, and an
`agpu-bus play` of hello-python on a scratch project. First full run was in flight when this file was written:
results are appended under "Log" below as they come.

## Next, in order

1. Read the verify log; fix what fails; deploy hello-python (main.py, plugin.json) to
   `examples/polyglot-editor/Editor/python/hello-python/` (compare first: the deployed copy must equal the old
   master apart from my change).
2. Python driver cases for the new surface in `hosts/python/tests/driver.py` (a v0.1 node round trip with a
   `toggle` event, a v0.1 scene call, a source call, a plugin id with `/`): not written yet.
3. `examples/sources-in-seven/Editor/python/toml-importer/e2e.json`: `{"source": "rust/<the tar plugin folder>",
   "mount": "toml-from-tar", "import": "config/settings.toml", "expect": ["config/settings.json"]}` once the Rust
   tar source exists (its fixture carries `config/settings.toml`).
4. `examples/sources-in-seven/README.md` + `setup.sh` (not written yet; setup = each e2e.json's `setup` commands,
   `test.py --setup` runs them).
5. As each pair reports: run its conformance myself (`agpu-bus conformance hosts/<eco>/demo/hello-<lang>`,
   `agpu-assets conformance examples/sources-in-seven/Editor/<eco>/<plugin>`, then
   `lockf ... python3 examples/sources-in-seven/test.py`), message the lead per pair.
6. CONTRACT.md Status line(s) for sdk; final table to the lead (language x UI nodes, scene methods, assets, source
   helper, importer helper, example passing conformance). `cargo test -j 4 -p agpu-bus` must stay green (nothing in
   crates/ was touched by me).
7. Offer the Python helper to importers (a078e914d4755e24a) once the three suites of the official plugins could
   run on it: not to be rewritten by me.

## Decisions and why

- Per-plugin cache dir = `<project>/.sgpu/plugins/<plugin id>/` (`.sgpu` is already git-ignored; each `/` part of a
  library id is a folder).
- Handles are not saved across a hot reload: the contract says the registry opens again on `not-found`, and
  importers asked for "reopen rather than serialise".
- Every source / importer service always offers `poll` + `cancel`; all work runs through `Jobs` (thread, 1.5 s
  quick window), so plugin.json must list both: the SDK prints the missing entries on load.
- Importer hook is `import_file` (`import` is a keyword in Python and Java); languages where `import` is a legal
  method name may use it.
- `commands.run(id, args...)` joins the arguments to the id with spaces (that is what the hub and ops.rs take).
- The hello `components` view is a second view (bus conformance uses the first view only).

## Traps

- The build lock queue is long (13 agents): a command "hanging" is waiting for the lock.
- A shell hook refuses long inline heredocs ("could not inspect this command"): write scripts to a file, run them.
- `format_of(".txt")` style names: extension-only names need care (fixed in `ImportJob.write`).
- examples/polyglot-editor is open in the developer's editor and hot-reloads: never click `save` there from
  `agpu-bus play`, never leave a half-written file.

## Log
