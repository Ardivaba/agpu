# World Builder

One panel that makes land, a town and its surfaces. Pick a shape, move a slider, watch the map; press **Build** and walk
around in it. **Surprise me** rolls everything.

The panel is a Python plugin. It conducts packages from five ecosystems, each doing what it is best at:

| step | language | packages |
|---|---|---|
| land carved by rivers, meshes | Python | Landlab, pydelatin, NumPy, SciPy, Shapely, Pillow |
| streets | TypeScript | gen-city |
| roofs | TypeScript | straight-skeleton (CGAL in WebAssembly) |
| trees | TypeScript | ez-tree |
| blocks, lots, pavements | C# | NetTopologySuite |
| what gets built where | Lua | LPeg, reading `Town.rules` |
| seamless surfaces | Rust | texture-synthesis, fastnoise-lite |

    ./setup.sh                                                          # once
    editor-rs/target/debug/agpu-editor examples/world-builder

`Town.rules` is yours to edit: house types, where they stand, their walls, roofs, windows and heights.

A build replaces only what the tool made (entities marked `generated`, files in `generated/`, which git ignores). Your
own entities stay, and unsaved edits are saved first. The sky, the sun, the scene camera and the player's start are set
by the build. Open the project in one editor at a time: two would write the same files.
