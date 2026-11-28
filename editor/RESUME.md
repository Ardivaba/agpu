# Synty World Editor — current handoff

Branch: `feature/synty-world-editor`, created from `synty` at `93756029a`.
The restart checkpoint was `ff08dcfe5`; implementation resumed after the restart.

## Current implementation

The standalone editor builds and opens Palm Island using the actual native Vulkan
renderer inside a CPU Win32/ImGui/D3D11 interface. The desktop shortcut is
`Palm Island Editor.lnk`. Source and usage are documented in [README.md](README.md).

Implemented: hierarchy and inspector, Synty catalog browsing and thumbnails,
owned-source import, multipart placement and replacement, dynamic props,
move/rotate/scale gizmos, snapping, assembly selection, grounded placement,
undo/redo, optional persistent save, conflict handling, free flight, walking,
day/night, play/pause/step and authored-scene restoration.

The editor now follows Shadow's world-first direction: the game occupies the full
client area and movable hierarchy/inspector/palette windows overlay it through a
transparent DirectComposition swapchain above the Vulkan child. Tab switches
player capture/tools, Q opens assets, F11 toggles borderless fullscreen. The Synty
INTERFACE Modern Menus skin uses original selected sprites with nine-slice borders,
plus Synty pictograms and Lucide fallbacks. See DESIGN.md and MODERN_MENUS.md.

Placement supports floors, walls and ceilings with exact model backing bounds,
front-axis override, gap, burial and a real translucent model preview. The Office
clock is imported as editor_cca0db62f983b861. Play authoring patches only affected
colliders and preserves unrelated live transforms and body state; Stop keeps
intentional authoring edits, while simulation movement remains runtime-only.

Text, widget coordinates and native child rectangles use physical pixels with
OS DPI scaling (200% on this workstation). No internal ImGui event-queue or draw
vertex rescaling is used. Actual desktop composition must be checked as well as
the deterministic alpha-composited screenshot when changing this architecture.

## Verification

- Native runtime and editor builds passed with the downloaded Zig toolchain.
- Document C++ and generator JS tests passed, including external-file protection,
  reference remapping, atomic group changes, conflict archives and export semantics.
- Asset tests passed: bounds/burial, multipart physics, reference guards, safe
  replacement via a visual child, collision preservation and undo.
- Actual editor integration passed placement, transforms, duplicate, undo/redo,
  save/reopen, play isolation and generated-ID changes on a disposable project.
- Embedded Win32 viewport harness passed actual pixel picking and gizmo drags for
  move/rotate/scale, collider updates, locked deletion, play spawn and stop restore.
- Day/night screenshots inspected. Zero Vulkan validation errors in the harness.
  Ordinary edits/mode changes did not change shader-cache timestamps.
- An actual Casino source import verified exact FBX selection, output mesh,
  atomic catalog backup and retention of unrelated entries in a disposable project.
- Palm Island regenerated: 5,714 entities, 622 meshes, 2,150 bodies, 59 door joints.
  Comparing to the previous scene while ignoring editor metadata found zero
  gameplay/geometry/material changes. Clean generated baseline is now tracked.
- Managed SboxBuild build/test/format checks were attempted but cannot run because
  this workstation has no .NET SDK. The standalone editor uses native tooling.

## Important implementation details

- All native context calls belong to the viewport worker thread. UI owns the
  document; queued scene snapshots and transform updates synchronize the runtime.
- Native edit preview allowlists visual callbacks, updates the GPU camera before
  them, and leaves physics/gameplay stopped. Play is explicit.
- `scene.generated.json` is the generator baseline; `editor.scene.json` records
  intentional changes; `scene.json` is the materialized runtime scene. Never replace
  the authoring layer with a runtime snapshot.
- Compiler: `C:/w/gsc-skin/gsc.exe` on this workstation. Launcher and direct editor
  supply defaults if `SGPU_GSC` is unset. Direct executable must update both CRT
  and Win32 environment, because native compiler discovery uses `getenv`.
- C++ includes for cJSON and stb must use `-iquote`, not `-I`: their `VERSION`
  files shadow libc++ `<version>` on case-insensitive Windows.
- Catalog reload can change order without changing count. The UI keys caches on
  catalog revision and uses stable source IDs across owned-asset imports.
- Source folders default-ignore unknown extensions. `editor/.gitignore`
  explicitly allows C++ and PowerShell; confirm new files are tracked.
- Keep screenshots, binary output, caches and temporary fixtures under ignored
  `build/` or per-project `.sgpu/`.

See per-module `HANDOFF_*.md` for deeper engineering details and the test runners
under `tests/` for reproducible checks. Shadow authorized subagents and expects
completed work committed/pushed on this branch.
