# Document and persistence implementation

Completed and verified after restart, 2026-11-09.

## Authoring contract

- `scene.generated.json` is the generator baseline. `editor.scene.json` is the authoritative manual delta. `scene.json` is the materialized runtime scene.
- Persistent identity uses explicit `editorKey`, otherwise logical name and occurrence. Generated numeric ID changes are remapped through persistent IDs. Pose/mesh/name guards expose ambiguous repeated-name edits as conflicts.
- Entity metadata, unknown fields, collections, visibility/locking, resources and scene settings survive save/reopen and regeneration.
- C++ saves and JS generation use unique temporary files, replacement and backups. The edit layer is written before runtime materialization so reopening recovers an interrupted materialization. Saves refuse externally changed layer, baseline or runtime files. Generation verifies the edit layer did not change during validation.
- Resource overrides record their original definitions; regeneration conflicts preserve the generated resource and original manual layer.
- `resolveConflictsUseGenerated()` archives the original layer to a unique `.conflicts-*.bak`, keeps nonconflicting edits and accepts generated values where overrides were skipped. It marks the working document dirty; Save commits the resolution. External changes still require reload.
- `saveAs(path)` exports an edit layer only. It does not switch the active layer, materialize runtime files or mark unsaved edits clean. UI must call it **Export edit layer**. Protected project files cannot be export destinations.
- `setTransforms(vector<Transform>)` applies a group atomically, restoring every touched entity and dirty/revision state on rejection. It snapshots only touched entities, not the entire island. Each Transform holds an ID and optional position/rotation/scale vectors.
- Component-aware transforms update door hinges, window planes, lift origins, lamp directions, scaled prop attachment offsets, seat eyes and prop dimensions. Doors/windows remain upright; lifts support translation only. Selected play transforms use the same atomic component-aware path.
- Duplicate assemblies receive fresh persistent IDs, assembly keys, internal references and door hinge slots. Added door slots are reallocated if a new generator version occupies their saved slot. Duplicate selection IDs do not create duplicate copies.
- `externalReferencers(ids)` identifies entities outside a selection that hold known references into it, for safe deletion/replacement UI.
- A missing persistent reference becomes null with a conflict, never an unrelated entity that reused its old number.

## Validation

Run from repository root:

```
node editor/tests/run-document.mjs
```

This compiles C/C++ tests using the downloaded Zig toolchain and runs both C++ and JavaScript suites. Both PASS. Fixtures and executables stay under ignored `build/`.

Coverage includes undo/redo, assembly and joint duplication, reference remapping, unknown fields, metadata, resource conflicts, save/reopen, regeneration, selected play transforms, atomic group rejection, export isolation, external-file protection, conflict archives and resolution, lost reference safety, atomic generated files/backups, and layer changes during generation. Hook syntax and `git diff --check` also pass.

Use `-iquote third_party/cjson`, not `-I`: the directory's `VERSION` file otherwise shadows libc++ `<version>` on Windows.

## Scope

Reference fields currently cover every authored Palm Island GameObject property plus known native hierarchy/joint fields. Future component schemas introducing differently named entity references must extend the field set in C++ and JS together. Arbitrary integer properties deliberately are not remapped.

The parent agent owns actual Palm Island regeneration and full editor/runtime integration; it was notified that the authoring hooks are cleared for regeneration. No commits or island rebuild were performed by this document agent.
