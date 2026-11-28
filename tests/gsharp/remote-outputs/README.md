# Cross-component output regression

Run from the repository root after building the native player and G# compiler:

```powershell
node tests/gsharp/remote-outputs/run.mjs
node tests/gsharp/remote-outputs/run.mjs --gsc path/to/private/gsc.exe
```

`--prepare-only` compiles without starting Vulkan. `--player` and `--out` override the player and artifact directory. Generated files, logs and results default to ignored `tests/out/gsharp-remote-outputs`.

The three-frame GPU fixture calls another component's instance methods through a real component handle. It verifies scalar/vector `out` and `ref` updates, independent return-value controls, and missing-receiver behavior: default return/out values and unchanged ref inputs. The emitted wrappers must retain `out`/`inout` qualifiers. Vulkan validation is enabled, and compiler/runtime/source hashes are checked before and after execution.

This catches the wrapper bug that let a donor return the correct result while silently losing writable arguments. Tests that call extracted method bodies directly cannot cover that boundary. No rendered scene, asset pack or timing threshold is involved.
