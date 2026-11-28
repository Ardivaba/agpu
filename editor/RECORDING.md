# Record the builder and game together

In the RmlUi builder, **Ctrl+Shift+R** or the Record button starts/stops recording.
Choose Compact or High quality in Options before starting. Recording remains
available while the game captures the mouse and while a panel has typing focus;
no function key is required. **Open recordings** opens Windows Videos/A&GPU.

`EditorRecording` records the builder's parent HWND through FFmpeg's
Windows.Graphics.Capture (`gfxcapture`) source. The Windows compositor supplies
the Vulkan child and DirectComposition UI together. It captures that window even
when another application covers it; it never substitutes a desktop rectangle.
Recording is video-only, so unrelated applications' audio is not included.

```cpp
#include "recording.h"
EditorRecording recording;
recording.start(window, repo, outputMp4, EditorRecordingPreset::Compact);
// Each UI update:
recording.tick();
const auto& status = recording.status();
// Stop button:
recording.stop();
```

Compile `recording.cpp` into the host target. Existing Windows system libraries
are sufficient. No FFmpeg headers or import library are needed. The bundled
`.toolchain/ffmpeg/bin/ffmpeg.exe` must provide `gfxcapture` and the selected
encoder. The inspected bundle is `N-128212-g17a4a474f4-20261030` and includes them.

| Preset | Maximum canvas | Frame rate | NVENC target / peak | VBV buffer |
| --- | --- | --- | --- | --- |
| Compact | 1920×1080 | 30 | 6 / 8 Mbps | 16 Mb |
| High | 1920×1080 | 60 | 12 / 16 Mbps | 32 Mb |

Canvas dimensions preserve the initial client aspect ratio, use even dimensions,
and never upscale a smaller window. Subsequent window resizes fit that canvas
without changing the encoded video dimensions. Compact averages about 45 MB per
minute at its target bitrate; static menus can be much smaller. High's target is
about 90 MB per minute. These are bitrate estimates, not guaranteed file sizes.

The preferred encoder is hardware H.264 NVENC, with bounded VBR and a quality
target. If it fails before producing frames, the module retries Windows Media
Foundation hardware H.264 with constrained bitrate. WGC still scales on the GPU;
frames are downloaded and converted to NV12 before the hardware encoder. This
avoids a driver-specific NV12 texture allocation failure in FFmpeg's
`scale_d3d11` path. If that encoder also fails, the final fallback is libx264 CRF
23 (Compact) or 21 (High), `veryfast`, four CPU threads and the same bitrate
ceiling. `status.encoder` identifies the actual path.

The inspected machine's driver exposes NVENC API 12.2, whereas the bundled
FFmpeg needs 13.1. Both presets were verified using the intermediate **Media
Foundation hardware** encoder on that machine; CPU fallback was verified
separately before the hardware fallback was added.

Start and Stop return immediately. Poll during recording and finalization.
`recording` includes encoder startup; `frames > 0` confirms video has arrived.
`finalizing` remains true while FFmpeg flushes. The status also exposes seconds,
bytes, output filename, error and a short display message. Do not let the host
shut down its window/device before requesting Stop. The recorder destructor
allows a bounded graceful flush during application shutdown.

The child is hidden and launched directly, without a shell, inside a
kill-on-close Windows Job. Only stdin, progress stdout and its diagnostic file
are inherited. Stop sends `q` through stdin; a stalled finalization is terminated
after 15 seconds. Fragmented MP4 is written to `OUTPUT.mp4.partial.mp4`, then
renamed when successfully finalized. Existing recordings are never overwritten.
A failed or interrupted partial file is retained for recovery, along with
`OUTPUT.mp4.ffmpeg.log`. The process Job prevents an orphan recorder after the
editor exits.

Restoring a minimized window is necessary for fresh visual frames; no desktop
capture fallback is used. WGC repeats the last frame when the source does not
deliver an update. The host should display the video-only status and expose
Stop while finalization is pending.

## Validation

```powershell
node editor/tests/run-recording.mjs --compile-only
node editor/tests/run-recording.mjs
```

The full test needs the coordinated GPU test slot. It creates its own blue source
window, records it, then fully covers it with an owned red window. FFprobe checks
H.264, the requested frame rate, dimensions and absence of audio. Decoded pixels
must remain blue under occlusion. Both presets also verify graceful finalization
and bounded file sizes. Artifacts remain under ignored
`build/editor/recording-test-*`.

The screenshot helper is separate: `rmlui/capture.h/.cpp` reads the existing D3D
overlay and native viewport directly, then composites them into a PNG. Call
`captureUiWorld` after `EditorRmlRenderer::End` and before swapchain Present.
It does not launch a recorder and does not rely on desktop visibility.

Primary implementation references:
[FFmpeg gfxcapture documentation](https://ffmpeg.org/ffmpeg-filters.html#gfxcapture),
[FFmpeg gfxcapture source/options](https://github.com/FFmpeg/FFmpeg/blob/master/libavfilter/vsrc_gfxcapture.c),
[FFmpeg NVENC H.264 options](https://github.com/FFmpeg/FFmpeg/blob/master/libavcodec/nvenc_h264.c),
[FFmpeg Media Foundation encoder](https://github.com/FFmpeg/FFmpeg/blob/master/libavcodec/mfenc.c).
