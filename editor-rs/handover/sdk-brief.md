# Brief: bring one pair of SDKs to protocol v0.1 (SDK 0.2.0)

You are a teammate of **sdk** (agent id `ad7b4d19a45b62072`), who works for the lead on the A&GPU editor at
`/Users/ardivaba/workspace/agpu/editor-rs`. The editor loads plugins from seven ecosystems, each in a host process
speaking a JSON bus protocol. The SDKs were written for protocol v0; the protocol grew (v0.1). sdk has finished the
Python SDK as the reference; your job is the same work for the two languages named in your task message.

## Read first (in this order, only these)

1. `editor-rs/CONTRACT.md`: "Rules for everyone", "Bus protocol v0" with "Protocol v0.1 additions" and "UI vocabulary
   v0.1 additions", "Libraries" (plugin ids), "Asset sources and importers (v0.1)" (the whole section), and
   **"SDK 0.2: the v0.1 surface in every SDK"**: that section is your specification. Keep its names, in your
   language's casing and idiom.
2. The reference implementation: `sdk/python/agpu/assets.py` (source / importer / jobs helper; port its behaviour
   exactly: the same defaults, the same error codes, the same type table `_BY_TYPE`), `sdk/python/agpu/_plugin.py`
   (editor wrappers, `project`, `cache_dir`, `library`, `call_job`), `sdk/python/agpu/ui.py` (v0.1 builders),
   `sdk/python/tests/test_sdk.py` (what is tested: port these cases), `sdk/python/README.md` (the doc sections to
   mirror), `hosts/python/demo/hello-python/main.py` + `plugin.json` (the `components` view every hello plugin gets),
   `examples/sources-in-seven/Editor/python/toml-importer/` (the shape of an example plugin).
3. Your two SDKs, hosts, hello plugins, driver tests and READMEs (`sdk/<lang>`, `hosts/<eco>`), and
   `crates/agpu-bus/README.md` + `crates/agpu-assets/README.md` for the command lines.

## What to deliver, per language

1. **UI builders** for every v0.1 node and prop, typed where the language has types, with the handler conventions
   the SDK already has (plus the new event kind `toggle`). A section's `header` holds nodes too: handlers in it
   must be found.
2. **Editor wrappers** for every v0.1 method and topic (the spec section lists them), errors as the SDK's BusError
   (the code `cancelled` exists now too). Typed results where the language has types (records / structs /
   interfaces for component, component type, field, asset entry, dirty state, save result), with a raw JSON escape.
3. **Source and importer helpers** as specified: an author writes only `kind` + `items` + `fetch_item` (or the
   overrides) and gets a contract-keeping service with `open list describe thumbnail fetch close poll cancel`;
   `id` + `formats` + `import_file` for an importer with `probe import poll cancel`. Handles, paging, query, types,
   folders with counts, licence helper, cache files, progress, pending jobs, cancel with clean-up, error mapping,
   and the plugin.json check (print the missing entries as JSON to the host log when the plugin loads; a
   `declarations` function that returns them).
4. **Plugin accessors**: `project`, `project_path`, `cache_dir`, `library`, `local_id`. Check the SDK and the host
   for anything that assumes a plugin id has no `/` (file names, module names, class loaders, build folders, log
   prefixes, per-plugin host keys) and fix what you find; say what you checked.
5. **Version**: the SDK is 0.2.0 everywhere it says a version (package files, `host.init`'s `sdk`).
6. **hello plugin**: add the second view `components` to `hosts/<eco>/demo/hello-<lang>` exactly as hello-python
   has it (same node ids, same behaviour, capabilities `scene.read` + `scene.write`, title
   "Components (<Lang>)", dock right). The `main` view, the counter / shout behaviour and the topics `hello/count`
   / `hello/shout` must stay as they are. `agpu-bus conformance hosts/<eco>/demo/hello-<lang>` must stay 15/15.
   Then deploy it to `/Users/ardivaba/workspace/agpu/examples/polyglot-editor/Editor/<eco>/hello-<lang>/`: only the
   changed source and manifest files, each as a complete file written under a temporary name in the same folder
   and renamed over the old one (the developer's editor hot-reloads that project: never leave a half-written
   file, never touch its other files, never delete build output there). Compare before you copy: if the deployed
   copy differs from the master in ways you did not make, do not overwrite: report it. Verify headless with e.g.
   `target/debug/agpu-bus play ../examples/polyglot-editor 'hello-<lang>/main/entities:select:2' wait:300 show`
   and an event on the components view (`hello-<lang>/components/c0.<Field>:change:5`), reading the tree back.
   IMPORTANT: `agpu-bus run / play` on polyglot-editor edits nothing on disk unless a plugin calls `scene.save`:
   never click `save` there. Use a scratch copy of the project for anything that saves.
7. **Example source** in `/Users/ardivaba/workspace/agpu/examples/sources-in-seven/Editor/<eco>/<plugin>/` (the
   project exists; add only your plugin folder and, for Rust / Go, the SDK glue files as in
   `examples/polyglot-editor/Editor/rust/.cargo/config.toml` and `Editor/go/go.work`): a tiny real asset source
   written with your helper (the kind is named in your task message), using a real third-party package of the
   ecosystem where one helps, pinned with the ecosystem's lock file as the hello plugin does. Ship a small
   fixture inside the plugin folder and name it in `conformance` of the `assetSources` entry. It must pass
   `target/debug/agpu-assets conformance <plugin dir>` with no FAIL, and work end to end on a scratch copy of the
   project (`agpu-assets source add <copy> <kind> <location> <id>`, `source browse`, `asset import <copy> <id>
   <item id>`, the produced file exists under `Assets/<id>/`). Beside plugin.json write `e2e.json`:
   `{"kind": "...", "location": "<relative to the plugin folder>", "mount": "<id to mount as>", "import": "<item id>",
   "expect": ["<produced file, relative to Assets/<mount>/>"], "setup": ["<shell command run in the plugin folder
   to install its packages, if any>"]}`: sdk's test script reads it. Do not edit the project's README, setup.sh,
   agpu.json, scene.json or other languages' folders.
8. **Tests**: the SDK's own test file(s) covering builders, wrapper wire shapes, the source and importer helper
   (jobs, cancel, errors) the way `sdk/python/tests/test_sdk.py` does, runnable with one command written in the
   README; **README examples are extracted and compiled / run by that test** (a components view, "write an asset
   source in N lines", "write an importer": mirror the three sections of `sdk/python/README.md`), so they cannot
   rot. The host's driver test stays green and gets cases for the new surface (at least: a v0.1 node round trip
   with a `toggle` event, one v0.1 scene call, a source service call, a library-style plugin id containing `/`).
9. **README**: `sdk/<lang>/README.md` updated (0.2.0, the surface table, the three sections above), and
   `hosts/<eco>/README.md` where the host changed.

## Rules (non-negotiable)

- The developer is using this machine. At most ONE heavy process across the whole team: every build, test,
  package install, bus or host run goes through the lock with a time cap, e.g.
  `lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock perl -e 'alarm 300; exec @ARGV' <command>`
  (first-time dotnet / Gradle / cargo builds can take minutes: use a larger cap for those, build once, then test).
  cargo `-j 4`; Gradle `--no-daemon`. Never run things in parallel or in the background on purpose; leave nothing
  running. A command that waits long is waiting for the lock: that is normal, other teammates hold it.
  Run dotnet / jvm conformance as ONE locked command without `AGPU_BUILD_LOCK` (the hosts build inside).
- Never open a window, never start the GUI editor (`agpu-editor`). Never kill a process you did not start; no
  `pkill` by name.
- Do not edit `crates/agpu-editor`, `/Users/ardivaba/workspace/agpu/src`, `include/`, `crates/agpu-bus`,
  `crates/agpu-assets`, `CONTRACT.md`, `sdk/python`, `hosts/python`, the other four languages' folders, or
  `libraries/`. If the protocol or a crate has a gap that blocks you, tell sdk (SendMessage to
  `ad7b4d19a45b62072`) and work around it meanwhile.
- Never restore, revert or overwrite a file you did not change yourself; other teammates and the developer are
  editing this tree. No `git checkout`, `git stash`, `git restore`, `git clean`. No commits, no pushes.
- Network: package registries only (npm, PyPI, NuGet, Maven Central, crates.io, Go proxy, LuaRocks); no personal
  details in any request. Homebrew installs only if truly needed, under the lock; say what you installed.
- Shell: a hook inspects every command; long inline heredocs may be refused ("could not inspect this command").
  Write files with the Write / Edit tools and keep shell commands short.
- Scratch files go in your own folder under
  `/private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/scratchpad/`.
- Binaries are built: `target/debug/agpu-bus`, `target/debug/agpu-assets` (run from `editor-rs/`). Do not rebuild
  them unless they are missing.

## Order of work and reporting

Do the first language completely (SDK, tests, README, hello view + conformance + deploy, example source +
conformance + end to end), then the second. Build first, then test and fix in one pass. When a language reaches
the new surface, send sdk one short message (SendMessage to `ad7b4d19a45b62072`): what is in, the exact commands
that verify it and their results (counts), what is missing. Your final answer: per language a row (UI nodes,
scene methods, assets, source helper, importer helper, example passing conformance: yes / no + numbers), the
verification commands, files changed, what you checked for `/` in plugin ids, anything you installed, and
anything not done, stated plainly. You may ask the original owners questions by SendMessage: script hosts
(node / python / lua) `a7b0eca7beb37fb40`, managed (dotnet / jvm) `aff87a44fb0cee00f`, compiled (rust / go)
`aba157579c3b40490`.
