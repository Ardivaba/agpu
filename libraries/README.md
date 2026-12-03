# libraries/

The libraries that ship with A&GPU. A project names what it uses in its `agpu.json` (`"libraries": ["<name>", ...]`);
your own go in `~/.agpu/libraries`, and win over a shipped one of the same name. Design:
`docs/libraries-and-asset-sources.md`; contract: `editor-rs/CONTRACT.md`, "Asset sources and importers (v0.1)".

| tool | what |
|---|---|
| `world-builder` | land, a town and its surfaces from one panel (five languages) |
| `real-place` | name a street, a village or an island and walk through it |
| `material-lab` | drop a picture on something: it becomes a material |
| `walker` | a player that walks (game code, used by the two above) |
| `hello-library` | the smallest example of everything a library can hold |

Asset sources and importers:

| library | what | language, packages | state |
|---|---|---|---|
| `agpu-sources-folder` | a directory on disk as a source; the reference implementation of the contract | Python: Pillow | done; conformance 19/19 |
| `agpu-importers-common` | models (glTF, GLB, OBJ, FBX, PLY, STL, OFF; characters with skeleton, clips, retargeting, modular parts) to .glb; textures to PNG / JPEG; sounds to WAV / MP3 / FLAC / OGG Vorbis; `.mtl` to scene materials | Python: trimesh, numpy, Pillow, soundfile; ufbx (C) | done; conformance 147 passed, 10 skipped |
| `agpu-unitypackage` | `.unitypackage` as a source (GUID dependencies, Unity's previews), Unity materials and prefabs (static and skinned, with attachments) | Python: PyYAML | done; generic `.anim` clips to `.clips.glb`; conformance 30 passed, 2 skipped; 20 tests |
| `agpu-web-sources` | Poly Haven and ambientCG (CC0) as sources: browse, search, thumbnails, cached and rate-limited fetch, licence and credit carried through | TypeScript on Node: p-queue | done; 20 offline tests; conformance 37/37 against both live sites |
| `agpu-unreal` | Unreal Engine 5 uncooked projects (folder, .uproject, .zip) as a source: skeletal meshes (skinned), static meshes (MeshDescription), textures (open Oodle decoder), material instances, animations (sequencer keys) | C#: CUE4Parse, OodleSharp (MIT) | done on the developer's UE 5.3 pack, incl. character Blueprints with attachments and materials from parent defaults; conformance 41 passed, 4 skipped; pipeline 17 checks; cooked packs untested |

`tools/drive.py`: a script of service calls against one plugin's real host over the bus protocol (handles kept).
`tools/shoot.py`: a picture of .glb files taken by the engine itself, headless, clips frozen at a chosen time.

Every heavy command (package installs, builds, tests that start hosts or the engine) goes through the team's build
lock: `lockf -k editor-rs/.build.lock <command>`.
