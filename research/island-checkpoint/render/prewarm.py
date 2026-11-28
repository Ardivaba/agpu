"""CPU-only prewarming through the fixed exported API. Run from any working directory."""
import ctypes, os, pathlib, shutil, sys
native = pathlib.Path(__file__).resolve().parents[3]
fixture = pathlib.Path(sys.argv[1]).resolve()
player = pathlib.Path(os.environ.get("SGPU_TEST_PLAYER", str(native / "build/sgpu-player.exe")))
os.environ.setdefault("SGPU_GSC", str(native / "build/gsharp/gsc.exe"))
os.add_dll_directory(str(player.parent))
api = ctypes.CDLL(str(player.with_name("sgpu.dll")))
api.sg_compile_project.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.POINTER(ctypes.c_void_p)]
api.sg_compile_project.restype = ctypes.c_int
api.sg_free.argtypes = [ctypes.c_void_p]
cache = fixture / ".sgpu/cache"
shared = native / "tests/lighting/out/shared-spv"
cache.mkdir(parents=True, exist_ok=True)
shared.mkdir(parents=True, exist_ok=True)
for file in shared.glob("*.spv"):
    target = cache / file.name
    if not target.exists(): shutil.copyfile(file, target)
diagnostics = ctypes.c_void_p()
result = api.sg_compile_project(str(fixture).encode(), str(native / ".toolchain").encode(), ctypes.byref(diagnostics))
if diagnostics.value:
    print(ctypes.string_at(diagnostics).decode("utf8", errors="replace"))
    api.sg_free(diagnostics)
if result: raise SystemExit(result)
if "--copy-shared" in sys.argv:
    for file in cache.glob("*.spv"):
        target = shared / file.name
        if not target.exists(): shutil.copyfile(file, target)
print("CPU precompile PASS; no Vulkan context created.")
