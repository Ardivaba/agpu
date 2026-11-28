# gpui-pre-apple 0.3.14, patched for A&GPU

This is the crates.io package `gpui-pre-apple` 0.3.14 (Zed's `gpui_apple`, snapshot zed@f126950; Apache-2.0, see
LICENSE-APACHE), used through `[patch.crates-io]` in editor-rs/Cargo.toml. One change, marked "A&GPU patch" in
`src/metal_renderer.rs`:

- `FrameHook` / `set_frame_hook`, and a call in `MetalRenderer::draw` after the frame is rendered and before it is
  presented, with the frame's command buffer, the drawable's texture and the window's CAMetalLayer.

Why: the editor records and screenshots its own window without macOS's Screen Recording permission
(editor-rs/handover/recorder.md). The hook lets the recorder encode its copy into GPUI's own command buffer, so it
gets exactly the presented frame, in order, with no CPU readback. On macOS 14+ GPUI takes drawables from a
CAMetalDisplayLink, so intercepting `nextDrawable` would not see them.

Updating GPUI: copy the new package's files here and re-apply the change (about 30 lines).
