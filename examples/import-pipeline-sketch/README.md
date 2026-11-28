# Import pipeline (a sketch, not a runnable project)

What editor code looks like when four ecosystems work on one task. **This does not run**: the packages it imports
(`gltf-forge`, `meshcut`, `hullwright`, `AtlasSharp`, `Bc7.Net`, `assetlint`) are made up, and a few SDK calls it uses
(`plugin.project`, `cx.project()`, the `files.*` capabilities, `files.reveal`) are not in the SDKs yet. The shape is
real: the plugins, their `plugin.json`, services, topics and panels follow `editor-rs/CONTRACT.md`, and
`examples/polyglot-editor` is the working version of the same mechanism with seven small plugins.

The task: one "Import" button that turns a `.glb` into a game-ready character.

    Editor/python/import-character    the conductor: the panel, the order of the steps, the checks      PyPI
    Editor/node/gltf-reader           reads the file: meshes, materials, skeleton                        npm
    Editor/rust/mesh-baker            LODs and a collision hull, one mesh per core                       crates.io
    Editor/dotnet/texture-packer      all textures into one compressed atlas, UVs rewritten              NuGet

    Python ── gltf-reader.read ─────▶ TypeScript      "what is in this file?"
           ── mesh-baker.bake ──────▶ Rust            "three LODs and a hull, please"
           ◀─ mesh-baker.progress ──                   (a topic, while it works)
           ── texture-packer.pack ──▶ C#              "one atlas for all of it"
           ── scene.set ────────────▶ the editor       "put it on the selected entity"

Start with `Editor/python/import-character/main.py`: the whole pipeline reads top to bottom in one function.

Three things the sketch shows on purpose:

- **Nobody knows anybody's language.** Python calls `editor.call("mesh-baker", "bake", ...)`; that the answer comes
  from a Rust process is the editor's business.
- **Files for big data, messages for small.** Calls carry JSON. Vertex buffers and textures are written to
  `.cache/import/` by whoever makes them, and only the paths travel.
- **Errors cross languages.** A `BusError` raised in the Rust plugin arrives in Python as an exception with the same
  code and message.
