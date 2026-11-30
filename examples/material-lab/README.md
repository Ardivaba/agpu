# Material Lab

Drag a picture from Finder or a web page onto something in the Scene view: a board, the floor, a wall, the things on the
plinths. It becomes a seamless material with bumps and shine, and the panel shows it with what can be changed.

    ./setup.sh                                                          # once
    editor-rs/target/debug/agpu-editor examples/material-lab

| step | language | packages |
|---|---|---|
| reading pictures (also HEIC, WebP, AVIF) | Python | Pillow, pillow-heif |
| even light, invisible seams, bumps, shine | Python | OpenCV, NumPy |
| growing a new surface out of a picture ("Grow") | Rust | texture-synthesis |

Bumps and shine are guesses from the picture's light and dark. "Auto" keeps a picture that already repeats and blends the
edges of one that doesn't. Select a thing to see its material; "Made so far" puts one on another thing.

What you drop is kept in `Materials/`, which git ignores: a picture from the web may belong to somebody.
