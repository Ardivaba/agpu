# Recorder: built-in window recording (29 Nov)

The developer: "When I try to record why does it keep asking for Mac screen recording permissions, it should be
built in." + "Make sure sound gets recorded too." Done: Record / screenshot no longer use ScreenCaptureKit by default
and never touch the Screen Recording permission. The .mp4 has the game's sound.

## How it works
- `vendor/gpui-pre-apple` (PATCHED.md there says what and why; LICENSE-APACHE kept) is crates.io gpui-pre-apple 0.3.14 plus one patch in `src/metal_renderer.rs`
  (`FrameHook`, `set_frame_hook`, the call in `MetalRenderer::draw` before present). Wired by `[patch.crates-io]` in the
  workspace Cargo.toml; `vendor` is excluded from the workspace. Bumping gpui: re-copy the new crate and re-apply the
  ~30 lines (search "A&GPU patch"). Why a patch and not a swizzle: GPUI on macOS 14+ gets drawables from a
  CAMetalDisplayLink (no nextDrawable to intercept) and presents with presentDrawable: on its own command buffer; the
  hook puts our copy in that same command buffer, after the render and before present: exact frame, ordered, no race.
- `recorder.rs install()` (main.rs, before the app runs) sets the hook to `agpu_rec_frame_hook` (recorder.m). It
  returns at once unless a recording or a screenshot is pending.
- Game views: `scene_view.rs Surface::new` makes the layer with `recorder::capture_layer()` (`AgpuCaptureLayer`):
  forces framebufferOnly NO (MoltenVK asks YES: the swapchain has no transfer-src usage) and keeps the newest drawable
  whose presented handler ran (so its GPU work is complete, and holding it stops the layer from reusing it).
- Composite (`encode_composite`): clear to the window's background colour, each native-view container (siblings of
  GPUI's view, back to front, clipped by scissor to the container) with its held drawable, then GPUI's texture with
  premultiplied over. sRGB-format sources are re-encoded in the shader. Target: a BGRA IOSurface pixel buffer from the
  AVAssetWriterInputPixelBufferAdaptor pool; appended on the recorder's queue when the command buffer completes.
- Sound: `sg_audio_set_tap` (declared in include/sgpu.h since 29 Nov, matching src/audio/audio.h; build.rs passes
  -I include). Blocks become LPCM CMSampleBuffers stamped host-clock anchor + samples/rate (re-anchored after a gap or
  > 100 ms drift) into an AAC input. Alignment: the writer is opened at Record (window content size x backing scale),
  blocks before the first video frame wait in `pending` (2 s), on the first frame those ending after it are appended
  (the straddling one is trimmed by the session start), and silence pads up to the first block when there is a gap.
  Measured: both streams start at 0.000; Play->Pause at 0.870 s, first clap at 1.409 s with Delay 0.5 s.
  Note: libsgpu's own recorder uses the same process-wide tap; the editor never runs both.
- Fallback: the old ScreenCaptureKit code (sck_start / sck_screenshot) behind `recorder::use_screencapturekit()`
  (`record_with_screencapturekit` in `project::data_dir()/settings.json`, `AGPU_RECORD_SCREENCAPTUREKIT=1`, palette
  `editor.record-source`). The permission check / prompt / modal only run with it on (`recorder::ready()`).

## Verified (one run each, background window, covered)
polyglot-editor: 4.86 s, 263 frames, 3000x1842, no rotation; frame shows UI + Scene view moving, colours right.
audio-lab --scene flyby: aac 48 kHz stereo, mean -15 dB. Screenshot PNG 3000x1842, UI + viewport. Logs say
"recorder: built in (no screen recording permission needed)". Scratch: AGPU_RECORD_DIR in the session scratchpad.

- Project list picture: welcome.rs take_thumbnail asks `recorder::thumbnail` (screenshot slot 1, separate from the
  camera button's slot 0) and waits for it on a thread (`wait_thumbnail`).

## Open
- Title bar / traffic lights are not in the frame (AppKit draws them outside GPUI's view).
- A resize during a recording stretches to the first size. No pause / resume.
