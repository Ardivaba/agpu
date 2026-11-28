# libraries/

The official A&GPU libraries: asset sources and importers that live outside the editor's core, each a folder a
project names in its `agpu.json` (`"libraries": { "<name>": "path:../../libraries/<name>" }`). Design:
`docs/libraries-and-asset-sources.md`; contract: `editor-rs/CONTRACT.md`, "Asset sources and importers (v0.1)".

| library | what | language, packages | state |
|---|---|---|---|
| `agpu-sources-folder` | a directory on disk as a source; the reference implementation of the contract | Python: Pillow | done; conformance 19/19 |
| `agpu-importers-common` | models (glTF, GLB, OBJ, FBX, PLY, STL, OFF; characters with skeleton, clips, retargeting, modular parts) to .glb; textures to PNG / JPEG; sounds to WAV / MP3 / FLAC; `.mtl` to scene materials | Python: trimesh, numpy, Pillow, soundfile; ufbx (C) | done; conformance 147 passed, 10 skipped |
| `agpu-unitypackage` | `.unitypackage` as a source (GUID dependencies, Unity's previews), Unity materials and prefabs (static and skinned, with attachments) | Python: PyYAML | done; conformance 29 passed, 1 skipped; `.anim` clips not built |
| `agpu-web-sources` | Poly Haven (CC0) as a source: browse, search, thumbnails, cached and rate-limited fetch, licence and credit carried through | TypeScript on Node: p-queue | done; 13 offline tests; conformance 20/20 against the live site |
| `agpu-unreal` | Unreal assets: a finding on CUE4Parse and a probe tool; **not a source yet** | C#: CUE4Parse | finding written; plugin not built |

`tools/drive.py`: a script of service calls against one plugin's real host over the bus protocol (handles kept).
`tools/shoot.py`: a picture of .glb files taken by the engine itself, headless, clips frozen at a chosen time.

Every heavy command (package installs, builds, tests that start hosts or the engine) goes through the team's build
lock: `lockf -k editor-rs/.build.lock <command>`.
