# RmlUi native editor integration

This adapter draws RmlUi onto the editor's existing D3D11/DirectComposition
overlay. The Vulkan game viewport remains independent. It does not create a
second window, swapchain, game renderer or graphics device.

## Build

```powershell
node editor/rmlui/build.mjs
node editor/rmlui/tests/run.mjs
node editor/rmlui/tests/run.mjs --ui
```

The first build downloads official source archives into ignored
`.toolchain/rmlui`, verifies their pinned SHA-256 digests, and compiles them
using the existing Zig toolchain. No CMake, system compiler, FreeType installation
or new DLL is needed. Objects and the static archive live in ignored
`build/editor/rmlui`. Subsequent builds reuse unchanged objects.

The exact downloads and hashes are recorded in `build.mjs`:

- [RmlUi 6.3](https://github.com/mikke89/RmlUi/releases/tag/6.3), Core, default
  FreeType font engine, official DX11 renderer and official Win32 platform helper.
- [FreeType 2.13.3](https://github.com/freetype/freetype/tree/VER-2-13-3), static
  font rasterizer with its bundled compression support. Optional system PNG,
  Brotli, HarfBuzz and bzip2 dependencies are not enabled.

The integration script exports:

```js
import {ensureRmlUi} from './rmlui/build.mjs';
const rml = await ensureRmlUi();
// Add rml.includeFlags to every C++ unit that includes RmlUi headers.
// Add rml.linkInputs and rml.systemLibraries to the final executable link.
```

The returned archive already includes `renderer.cpp` and the two official
backend units; do not compile those a second time. Public compile flags include
`RMLUI_STATIC_LIB` and `NDEBUG` to match the library configuration. The helper
also returns the upstream source root and writes `integration.json` next to the
archive for build inspection. Build dependencies before compiling consumers.

## Host API

```cpp
#include "rmlui/renderer.h"
#include <RmlUi/Core.h>
#include <RmlUi_Platform_Win32.h>

SystemInterface_Win32 system;
system.SetWindow(editorWindow);
EditorRmlRenderer renderer(existingD3D11Device);
Rml::SetSystemInterface(&system);
Rml::SetRenderInterface(&renderer);
Rml::Initialise();
Rml::LoadFontFace(fontPath);
Rml::Context* ui = Rml::CreateContext("editor", {pixelWidth, pixelHeight});
ui->SetDensityIndependentPixelRatio(dpiScale);

// Each visible frame, on the D3D immediate-context owner thread:
ui->SetDimensions({pixelWidth, pixelHeight}); // Only necessary after resize.
ui->Update();
renderer.Begin(existingRenderTarget, pixelWidth, pixelHeight);
ui->Render();
renderer.End();
// Present the host's existing composition swapchain here.

// Before destroying renderer/system or their device:
Rml::RemoveContext("editor");
Rml::Shutdown();
```

Check initialization and font-loading results in production. Construction requires
the `ID3D11Device1` interface supplied by current Windows D3D11 devices; the wrapper
throws a descriptive exception if unavailable. The official backend retrieves
the device's existing immediate context. Calls must remain on its owner thread.

`Begin` clears the supplied target to transparent black and sets the physical
pixel viewport. The target must use premultiplied alpha; the existing composition
swapchain does. `End` clears residual clipping before the final full-viewport
composition and restores the upstream renderer's saved graphics state. Pair
every Begin with End, including frames with no visible documents. Do not call
the upstream `Clear` method: it clears to opaque black.

PNG/JPEG files load through RmlUi's FileInterface, so document-relative paths and
custom file interfaces work. The adapter converts decoded straight RGBA to
premultiplied RGBA exactly once. Generated font textures are already
premultiplied and use the upstream implementation directly. Private stb decoder
symbols avoid collisions with the host's existing decoder implementation.

The upstream DX11 implementation supplies geometry, textures, transforms,
scissors, rounded clip masks, layers, gradients and filters. It uses a cached
2×MSAA intermediate layer and a final composition pass. Blur/filter passes only
run when requested by document styles; the editor should favor ordinary fills,
borders and opacity transitions for frequent controls.

## Input and fonts

The compiled official `RmlUi_Platform_Win32.h` helper provides clipboard,
cursors, timing and keyboard activation through `SystemInterface_Win32`.
`RmlWin32::ConvertKey` and `GetKeyModifierState` support explicit host routing.
For complete text input, including IME, use `TextInputMethodEditor_Win32` with
`RmlWin32::WindowProcedure` and register the text-input handler before Initialise.
The host remains responsible for routing input to either the UI or captured
gameplay and for keeping input coordinates in the same physical pixels as the
RmlUi context. RCSS `dp` units respect the density ratio.

Load a suitable installed or redistributable font explicitly. The Synty source
pack's `Sprites/Fonts` folder only contains a gradient PNG, not a font. The
rendering test uses Windows' installed Segoe UI; no Windows font is copied into
the repository.

## Validation

`tests/run.mjs` builds and runs an offscreen D3D WARP CPU test; it does not launch
another Vulkan scene or compete for GPU time. Pixel assertions cover transparent
viewport holes, premultiplied panel opacity, PNG orientation and alpha,
transforms, overflow clipping and FreeType glyph output. Its inspection image is
`build/editor/rmlui/render-test.png`.

The optional `--ui` test loads the actual `ui/editor.rml`, populates six asset
cards, advances visibility transitions, and captures 1600×1000 at density 1,
3200×2000 at density 2, 1280×720 at density 1, and 1280×850 at density 2. It rejects
stylesheet warnings, fixed panels/footer outside their bounds, and browsing or
placement settings areas too short to use. Screenshots and transformed bounds
are written as `editor-ui-WIDTHxHEIGHT.png` and `.txt` beside the renderer test.

Retain the notices in `licenses/` when distributing the editor. RmlUi and its
container dependencies use MIT; FreeType is used under the FreeType Project
License. Portions of this software are copyright © 2024 The FreeType Project
(https://www.freetype.org). All rights reserved.
Complete upstream sources and their notices remain in the bootstrap cache.
