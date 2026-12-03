# Real Place

Name a street, a village or an island, look at it on the map, press **Build** and walk through it.

    "libraries": ["real-place"]            in the agpu.json of your project, or switch it on in the Libraries panel

`examples/real-place` is a project that uses it. Packages install themselves the first time, which takes a minute or two.

| step | language | packages |
|---|---|---|
| place, ground, houses, meshes | Python | pyproj, Shapely, NumPy, SciPy, pydelatin, mapbox-earcut, Pillow |
| reading the map, the sun, roofs, trees | TypeScript | osmtogeojson, suncalc, straight-skeleton, ez-tree |
| sound footprints, street surfaces | C# | NetTopologySuite |
| what the map doesn't say | Lua | LPeg, reading `Place.rules` |
| seamless surfaces | Rust | texture-synthesis, fastnoise-lite |

The map is OpenStreetMap's: © OpenStreetMap contributors (ODbL, https://www.openstreetmap.org/copyright), found through
Nominatim and fetched from public Overpass servers, which are sometimes slow or busy. Every answer is kept in `.sgpu/`.
The ground is laser-scanned (1 m) in Estonia: elevation data, Republic of Estonia Land and Spatial Development Board.
Elsewhere it comes from Mapzen / Tilezen terrain tiles, about 30 m coarse. A build writes `generated/real-place/credits.txt`.

What is mapped differs a lot from place to place. Heights, roofs, colours and most trees are guessed where the map is
silent; copy `Place.rules` into your project to change it there. `generated/` stays out of git, so don't commit a scene with a place in it.
