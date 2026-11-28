# sources-in-seven

One small asset source per language, each written with its SDK's helper (SDK 0.2: `plugin.source` /
`Assets.Source` / `editor.Source` ...), and an importer in Python. Every one passes `agpu-assets conformance` and
works end to end through the `agpu-assets` command line (CONTRACT.md, "Asset sources and importers (v0.1)").

| plugin | language | kind / importer | location | made with |
|---|---|---|---|---|
| `Editor/node/npm-pack` | TypeScript | `npm-pack` | an npm package tarball (`file:.tgz`) | `tar` from npm |
| `Editor/python/toml-importer` | Python | importer `toml` (TOML to JSON) | (imports `config/settings.toml` from the Rust tar source) | `tomli` from PyPI |
| `Editor/lua/swatches` | Lua | `swatches` | a GIMP palette (`file:.gpl`): each colour a texture, written as a PNG | plain Lua |
| `Editor/dotnet/nupkg-source` | C# | `nupkg` | a NuGet package (`file:.nupkg`) | `NuGet.Packaging` from NuGet |
| `Editor/jvm/jar-source` | Java | `jar` | the resources of a Java archive (`file:.jar`) | `java.util.jar` |
| `Editor/rust/tar-source` | Rust | `tar` | a tar archive (`file:.tar`), fetched in one pass | `tar` from crates.io |
| `Editor/go/zip-source` | Go | `zip` | a zip archive (`file:.zip`); a model's `.mtl` comes as its sidecar | `archive/zip`, `go-humanize` |

Each plugin ships its fixture (`fixture/`, with the script that made it) and names it in the `conformance` member
of its `assetSources` entry, and has an `e2e.json` beside its plugin.json: what to mount, which item to import, which
files that must produce, and the commands that install its packages.

## Run it

From this folder, through the team's build lock (one heavy thing at a time):

```sh
lockf -k ../../editor-rs/.build.lock sh setup.sh                 # once: every plugin's packages, from its lock file
lockf -k ../../editor-rs/.build.lock python3 test.py              # all of them; --only <eco or plugin>, --verbose
```

`test.py` runs, per plugin: `agpu-assets conformance <plugin>`, then on this very project `source add` (the mount),
`source browse`, `asset import` of one item, checks the produced files under `Assets/<mount>/`, `asset status`, and
`source remove --purge`. It puts `agpu.json`, `Assets/` and `assets.lock` back as they were. The hosts' drivers call
the same sources directly as the registry does (`hosts/python/tests/driver.py`, `hosts/dotnet/test/drive.py`,
`hosts/rust/test/drive.py`).

By hand, e.g. the tar source:

```sh
T=../../editor-rs/target/debug/agpu-assets
$T conformance Editor/rust/tar-source
$T source add . tar Editor/rust/tar-source/fixture/pack.tar my-pack
$T source browse . my-pack
$T asset import . my-pack textures/wood.png          # -> Assets/my-pack/textures/wood.png
$T source remove . my-pack --purge --force
```
