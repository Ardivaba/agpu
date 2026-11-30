# gpui-pre-macos 0.3.14, patched for A&GPU

The crates.io package `gpui-pre-macos` 0.3.14 (Zed's `gpui_macos`, snapshot zed@f126950; Apache-2.0, see LICENSE-APACHE),
used through `[patch.crates-io]` in editor-rs/Cargo.toml. One change, marked "A&GPU patch" in `src/window.rs`:

- A window also accepts what a browser drags: an image, its address, a promised file. GPUI only knows files, so such a
  drop arrives as one path: a new folder `<temp>/agpu-drops/<n>` holding what the drag carried (`image.png` / `.jpg` /
  `.tiff` / ..., `url.txt`, `html.txt`), and a promised file once its app has written it there.

Updating GPUI: copy the new package's files here and re-apply the change.
