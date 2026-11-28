# Handover: SDK 0.2 for Rust and Go (agent sdk-compiled; coordinates with sdk = ad7b4d19a45b62072)

Brief: `handover/sdk-brief.md`. Languages: Rust first (`sdk/rust`, `hosts/rust`), then Go (`sdk/go`, `hosts/go`).
Rules that bite: every build / test through `lockf -k .build.lock perl -e 'alarm N; exec @ARGV' ...`, cargo `-j 4`,
no agents, edit only sdk/{rust,go}, hosts/{rust,go}, the hello plugins (master + deployed copy in
`../examples/polyglot-editor/Editor/{rust,go}/hello-*`, atomic rename, compare first) and
`../examples/sources-in-seven/Editor/{rust,go}`.

## State (updated at each milestone)

- Rust `src/ui.rs`: v0.1 builders written (section badge vector color picker value spacer, item / option,
  modifiers, `From<Value> for Node`, `ui::indexed(id, prefix)`). NOT YET COMPILED.
- Everything else: not started. Go: not started.

## Design decided (Rust)

- `serde` gets the `derive` feature in the SDK itself (api.rs already used derives and only compiled because
  plugins turned the feature on).
- `BusError`: the blanket `From<E: Error + 'static>` stays; inside it an `io::Error` of kind NotFound maps to
  `not-found` (a separate `From<io::Error>` would conflict with the blanket impl). `Display` added.
- Handlers stay registered on the plugin by id. New: `on_toggle`, `on_prefix(prefix, f)` (ids made at run time,
  after exact ids, before the `on_event` fallback), `ui::indexed("c3.Speed", "c") -> (3, "Speed")`.
- `api.rs`: `Component` (`From<usize>`, `From<&str>`, `at`, `of`), typed structs with `raw: Value`
  (`ComponentInfo`, `ComponentType`, `Field`, `AssetEntry`, `AssetList`, `DirtyState`, `SaveResult`), `NewEntity`
  builder, `assets()`, `commands().run_with`, `call_job`, topic constants + payload structs.
- `assets.rs` (new): port of `sdk/python/agpu/assets.py`. `trait Source` / `trait Importer` (default methods),
  `Session` with the author's state as `Box<dyn Any + Send>` (`set / get / get_mut`), `Jobs` / `Job` (thread,
  `Arc` cancel flag; `progress` only records, `check()?` returns the `cancelled` error), a `not-found` from the
  `open` hook becomes `unavailable`. `Plugin::source(x)`, `Plugin::importer(x)`, `Plugin::declarations()`, the
  plugin.json check printed at `host.init`.
- `testing` harness (public): `plugin.harness(id)` plays the editor in memory (answers table, `render`, `event`,
  `call`, `notify`, `sent`), used by the SDK tests and by plugin authors.
- README examples are real files `sdk/rust/examples/*.rs` (with `test = true`); a test compares each README block
  with its file, so the README text is exactly the compiled and run code. Same idea for Go
  (`sdk/go/examples/<name>/main.go` + `main_test.go`).
- hello-rust must depend on `agpu-editor-sdk = "0.2"` (the `[patch]` only applies when the version matches).

## Example sources

- Rust: `../examples/sources-in-seven/Editor/rust/tar-source/` (kind `tar`, `file:.tar`, crate `tar`), fixture
  `fixture/pack.tar` with `config/settings.toml`, a .png, a .txt in two folders; `e2e.json` beside plugin.json.
- Go: `../examples/sources-in-seven/Editor/go/zip-source/` (kind `zip`, `file:.zip`, archive/zip).
