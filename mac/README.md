# sgpu on macOS

The same C runtime as `sgpu.dll`, built with the system clang and running on Metal through MoltenVK.

```bash
brew install molten-vk vulkan-loader vulkan-headers glslang      # once (vulkan-validationlayers for --validation)
node build.mjs                                            # → build/libsgpu.dylib, build/sgpu-player
build/sgpu-player examples/topdown                 # a window; Cmd+Q quits, R reloads the project
build/sgpu-player examples/topdown --headless --frames 120 --screenshot out.png --validation
```

GPU# (`.gs`) needs the compiler built once with the .NET SDK: `dotnet build tools/gsharp/gsc/gsc.csproj -c Release`
(→ `build/gsharp/gsc`, found from the dylib; or `$SGPU_GSC`). The runtime starts it as `gsc --server`.

Physics needs `dxc` for its HLSL kernels, which Homebrew doesn't have: it is in the Vulkan SDK for macOS (`bin/dxc` and
`lib/libdxcompiler.dylib`). Put it at `.toolchain/dxc/bin/x64/dxc` (a link is fine; `build.mjs` links one it
finds through `$SGPU_DXC`, `$VULKAN_SDK` or the PATH). The first run compiles the kernels (about a minute); after that
they come from `~/Library/Caches/sgpu/spirv`.

| | |
|---|---|
| `compat/windows.h`, `compat/win32_posix.c` | the Win32 calls the runtime makes (files, threads, locks, time), on POSIX. `_WIN32` stays undefined, so code with a POSIX branch takes it |
| `compat/sgpu_posix_prelude.h` | the MSVC CRT names (`_stricmp`, ...), force-included |
| `player/main.m` | the player: a Cocoa window with a `CAMetalLayer`, keys as JavaScript key codes, the mouse, `--headless`, `--dump-components`, pointer lock (a click takes the mouse, Esc gives it back), the recorder keys |

## The code editor

F1, Control+T or Cmd+E opens an editor over the game (`player/editor.m`): the project's component files (`Code/*.gs`, `*.glsl`)
on the left, and on the right what the engine makes of the one shown, read from the project's caches: the GLSL gsc
generated from a GPU# class, or the C++ of a CPU component. Cmd+S saves; the components module hot-reloads the file
within half a second, keeping state, and its messages (reloaded, or compile errors at file:line, in which case the
previous version keeps running) appear under the code. Change `GpuComponent` to `CpuComponent`, save, and the right
pane goes from GLSL to C++ while the game runs on.

The views are AppKit's (typing, selection, undo, copy and paste, find are the system's), so they are not in the
frames the engine renders: a picture of the panel is taken about 15 times a second and handed to the view
(`sg_view_set_overlay`, sgpu.h), which copies it into every frame before it is shown and captured. Screenshots and
recordings (P / O) therefore show the editor. While it is open the keyboard and the mouse are the editor's, and the
game keeps running in the part of the window it leaves free. Tests and demos can drive it:
`--editor --editor-do "30:file:Spinner.gs;120:replace:CpuComponent=>GpuComponent;150:save"`.

What differs from Windows in the runtime itself (`src/`), all under `__APPLE__` or a runtime check:

- **Loader and surface** (`core/context.c`, `core/view.c`): the Vulkan loader is looked up (`$SGPU_VULKAN_LIB`, next to
  the dylib, Homebrew), `VK_KHR_portability_enumeration` / `VK_KHR_portability_subset` are asked for, and
  `sg_view_create_hwnd` takes the `CAMetalLayer*` as its window.
- **Descriptor sets instead of push descriptors** (`core/pipeline.c`): MoltenVK gives every push descriptor its own
  Metal slot and Metal has 31 buffer slots per stage, which the game-wide binding table doesn't fit. A bind allocates
  a set from a pool owned by the command buffer being recorded.
- **Draws with a GPU count** (`sg_cmd_draw_indexed_indirect_count`): Metal has none, so the lists are zeroed before a
  cull and `draw_cap` plain indirect draws run. Correct, and costs draw calls on big scenes.
- **"The GPU is done"** (`core/context.c`): a fence per submission stands in for the timeline semaphore, which
  MoltenVK signals before Metal lets go of the command buffer.
- **Destroying buffers** (`sg_defer_buffer_destroy`): MoltenVK marks every buffer that has a device address (all of
  ours) as used by every pass whose shader takes addresses, so no buffer may die while anything is on the GPU.
  Destroyed buffers wait, and the queue is drained once before the next submission: a short stall on frames that free
  buffers, none on the others.
- **Processes** (`core/files.c`, `components/comp_gsharp.c`): `posix_spawn`; tools have no `.exe` (`core/compile.c`).
- **Video recorder** (`recorder/record_avf.m`): the capture (`recorder/recorder.c`) is the Windows one; the encoder is an
  `AVAssetWriter` (H.264 High through VideoToolbox + AAC-LC 48 kHz, an .mp4 with its index first) in place of Media
  Foundation, and the REC / PAUSED / Saved badge is drawn with CoreText in place of GDI. P starts, pauses and resumes,
  O saves, into `~/Desktop/<Project>_YYYY-MM-DD_HH-MM-SS.mp4` (`sgpu.recorder` in project.json and `--record-dir` as on
  Windows). Not fragmented: a crash mid-recording loses the file. Headless: `--record-start F --record-stop F`.

Runs here, headless with validation: `classic`, `extension`, `topdown`, `scene-basic`, `scene-gltf`, `components-basic`,
`gsharp` (GPU#, traced draws, messages, physics), `pushover` (physics, 181 bodies), `cpu-components`, `frontier`.

Not there yet: the networking flags of the player, the ray-query
and virtual-geometry paths (untested), and the tests' `.exe` paths (`tests/cpu/run.mjs` is the one written for both).
