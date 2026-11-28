# Handover: SDK 0.2.0 (sdk2 = abbf7a0f29a501c7d; took over from sdk and its three sub-teammates)

## sdk2: state per language (top = newest; trust only what is marked verified)

Helpers: `handover/sdk-scripts/deploy.sh <eco> <lang> <files...>` (hello deploy, temp name + rename),
`play_components.sh <eco> <lang> <scratch project>` (components view headless, saves only in the scratch copy).
polish2 added `slider` `width` (v0.2): in all seven SDKs. All seven SDK 0.2 surfaces done; sources-in-seven has README.md + setup.sh. Not re-run at the end (lead: stop sweeping): the swatches e2e through test.py (its conformance passed).

| language | state |
|---|---|
| Python | VERIFIED 28 Nov (verify_py.sh): SDK tests 15 OK, pack-source assets conformance 29/0, bus conformance 15/15, driver 70/0, components view headless OK (setComponent / addComponent / removeComponent / save). Deployed to polyglot-editor. Open: toml-importer e2e.json (needs rust tar-source). |
| Node | VERIFIED 28 Nov: `npm run check` clean, `npm test` 18/18 (README blocks type-checked and run), driver 70/0 (`driver.py --eco node`, now with the npm-pack source), bus conformance 15/15, components view headless OK, examples/sources-in-seven/Editor/node/npm-pack: assets conformance 20/0 and test.py e2e 7/7 (tar pinned 7.5.24: 7.4.3 was deprecated with known vulnerabilities). Deployed. |
| .NET | VERIFIED 28 Nov: SDK tests 14/14 (`dotnet run --project sdk/dotnet/tests`; README C# blocks = tests/readme/Block*.cs, compiled, compared, loaded), bus conformance 15/15, `drive.py --eco dotnet --no-dependency` 66/66 (new v0.1 cases: components view, library id, nupkg source), components view headless OK, examples/sources-in-seven/Editor/dotnet/nupkg-source: assets conformance 20/0, e2e 7/7 (NuGet.Packaging 7.3.1 + System.Security.Cryptography.Pkcs 10.0.14: older ones carry advisories). Fixed: Wire.Num read int-backed JsonValues as 0. Slider `.Width()`. Deployed. |
| Rust | VERIFIED 28 Nov: `cargo test -j 4` in sdk/rust: 15 integration (tests/sdk.rs, README blocks = examples/*.rs, compared and loaded through the harness) + 2 unit + 3 doc; bus conformance 15/15; `hosts/rust/test/drive.py rust` 60/60 (v0.1 cases added: components view, library id, tar source built and called; stale pre-shared-counter expectations fixed); components view headless OK; examples/sources-in-seven/Editor/rust/tar-source (tar 0.4.46): assets conformance 19/0, e2e 7/7; python/toml-importer e2e through it 7/7. Deployed. |
| Go | VERIFIED 28 Nov: `go vet ./...` clean, `go test ./...` all green (editor_test.go: wrappers, sources, importers, jobs/cancel; ui builders; 4 README examples = examples/*/main.go each with a test through the new public Harness); bus conformance 15/15; `drive.py go` 60/60; components view headless OK; examples/sources-in-seven/Editor/go/zip-source (+ Editor/go/go.work): assets conformance 19/0, e2e 8/8 (obj + mtl sidecar). go.mod requires agpu.dev/editor v0.2.0. Deployed. |
| JVM | VERIFIED 28 Nov: `sh sdk/jvm/tests/run.sh` 14/14 (javac only; README java blocks = tests/readme/**, compiled, compared, loaded), bus conformance hello-jvm 15/15, `drive.py --eco jvm --no-dependency` 66/66 (v0.1 cases + jar source; stale flat-state and Gson-use expectations fixed), `hosts/jvm/test/kotlin.py` 11/11 (Kotlin: section + badge + vector + value and scene.isDirty), components view headless OK, examples/sources-in-seven/Editor/jvm/jar-source: assets conformance 20/0, e2e 7/7. Fixed on the way: callJob forwards a cancel that arrives as an interrupt. Plugin.render is no longer abstract. Deployed (build.gradle.kts asks for SDK 0.2.0). |
| Lua | VERIFIED 28 Nov: `lua sdk/lua/tests/test_sdk.lua` 14/14 (README lua blocks run with their checks), bus conformance hello-lua 15/15, `driver.py --eco lua` 70/0 (with the swatches source), components view headless OK, examples/sources-in-seven/Editor/lua/swatches: assets conformance 19/0. Jobs are coroutines resumed by poll; agpu.null added (host json writes it). Rockspec now agpu-editor-0.2-1. Deployed. |

# (old) Handover: sdk (agent ad7b4d19a45b62072)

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
