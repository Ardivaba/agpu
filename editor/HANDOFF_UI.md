# UI restart handoff (historical)

The notes below describe the initial pre-restart checkpoint. The editor now builds
and runs; see [README.md](README.md) and [RESUME.md](RESUME.md) for current usage and
verification. The resumed UI work added DPI-aware Synty styling, responsive fit
sizing, stable import identities, conflict handling, placement controls, colored
axis inputs, preserved preferences and composited screenshot/report automation.

Implementation saved in `main.cpp`, standalone build in `build.mjs`, pinned Dear
ImGui v1.91.9b (commit in `third_party/README.md`) vendored with license.

Implemented CPU Win32/D3D11 shell hosting native Vulkan child viewport, teal/gold
dark theme, hierarchy folders/search/multiselect/context actions, TRS inspector,
generic component/material/physics editing, visibility/locking, asset browser with
thumbnail cache and clipped/filterable grid, owned-source import buttons,
favorite/replace/place actions, placement preview and mouse placement, tool/mode
toolbar, undo/redo/save, unsaved-close dialog, help, resizing panel splitters.

CLI: `--project PATH --repo PATH --frames N --screenshot PATH --report PATH`,
`--validation`, `--width/--height`, `--smoke-test` (120 frames), and
`--automation FILE` JSON array `{frame,action,...}` with select/translate/duplicate/
delete/undo/redo/save/focus/night/mode/search_assets/place/camera actions. Frame
counter starts after native viewport ready. Screenshot captures full client area.

One build attempted, failed because Windows libc++ `<version>` resolved to stb's
`VERSION` metadata file. Both cJSON and stb includes now use `-iquote`; no rebuild
has been run after this fix because Shadow is restarting. All actual C++ compiler
errors may not yet have surfaced. Next: `node editor/build.mjs`, fix remaining
compile errors, link against freshly built native runtime, run actual UI captures
and automated editing checks. No editor executable has been successfully built or
visually reviewed yet.

Viewport shortcuts are handled by viewport child HWND; main skips duplicate global
shortcut actions when child has focus. `previewBounds` uses adjusted lower-bound
origin. The viewport agent owns the corresponding implementation. UI assumes
EditorAssets::requestImport exists (root added it).

Known follow-ups: expose placement scale/yaw/physics controls (fields exist), display
authoring conflicts in UI, persistent UI camera/layout preferences, check native
child clipping/popup behaviour, test all round-trip actions, and screenshot review.
Current main UI uses fixed default font sizes; high-DPI refinement remains.
