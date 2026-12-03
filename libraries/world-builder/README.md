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

    "libraries": ["world-builder"]            in the agpu.json of your project, or switch it on in the Libraries panel

`examples/world-builder` is a project that uses it. Packages install themselves the first time, which takes a minute or two.

Copy `Town.rules` into your project to change it there: house types, where they stand, their walls, roofs, windows and heights.

A build replaces only what the tool made (entities marked `generatedBy`, files in `generated/world-builder/`, which git should ignore). Your
own entities stay, and one undo takes it back. The sky, the sun, the scene camera and the player's start are set
by the build. Open the project in one editor at a time: two would write the same files.
