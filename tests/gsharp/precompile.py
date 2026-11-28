"""Cold GPU# -> GLSL -> SPIR-V via sg_compile_project, without creating a Vulkan context."""
import ctypes
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

native = Path(__file__).resolve().parents[2]
player = Path(sys.argv[1]).resolve()
root = native / "tests/gsharp/out" / ("precompile-" + str(os.getpid()))
root.mkdir(parents=True)
fixture = root / "project"
(fixture / "Code").mkdir(parents=True)
(fixture / "project.json").write_text(json.dumps({"renderpass": [{"type": "image", "name": "Image", "file": "image.glsl"}], "sgpu": {"scene": "scene.json", "components": "Code"}}))
(fixture / "image.glsl").write_text("void mainImage(out vec4 color, in vec2 p) { color = vec4(float(ColdCompile_Count())); }\n")
(fixture / "scene.json").write_text(json.dumps({"schema": 1, "entities": [{"id": 1, "components": [{"type": "ColdCompile"}]}]}))
source = fixture / "Code/ColdCompile.gs"
source.write_text("public sealed class ColdCompile : GpuComponent { [State] public float Value; protected override void OnUpdate() { Value += 1f; } }\n")

# Both compilers live under the explicit argument, not a previous context or environment setting.
tools = root / "tools"
(tools / "gsharp").mkdir(parents=True)
for file in (native / "build/gsharp").iterdir():
    if file.suffix in (".exe", ".dll", ".json"):
        shutil.copy2(file, tools / "gsharp" / file.name)
glslang = next((native / ".toolchain/glslang").rglob("glslang.exe"))
shutil.copy2(glslang, tools / "glslang.exe")
os.environ.pop("SGPU_GSC", None)
os.environ.pop("SGPU_TOOL_DIR", None)
os.add_dll_directory(str(player.parent))
api = ctypes.CDLL(str(player.with_name("sgpu.dll")))
api.sg_compile_project.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.POINTER(ctypes.c_void_p)]
api.sg_compile_project.restype = ctypes.c_int
api.sg_free.argtypes = [ctypes.c_void_p]
results = []


def check(name, condition, detail=""):
    results.append({"name": name, "ok": bool(condition), "detail": detail})
    print(("ok   " if condition else "FAIL ") + name + (": " + detail if detail else ""), flush=True)
    if not condition:
        raise AssertionError(name + ": " + detail)


def compile_with(tool_path):
    diagnostics = ctypes.c_void_p()
    result = api.sg_compile_project(str(fixture).encode(), str(tool_path).encode() if tool_path else None, ctypes.byref(diagnostics))
    text = ctypes.string_at(diagnostics).decode("utf8", errors="replace") if diagnostics.value else ""
    if diagnostics.value:
        api.sg_free(diagnostics)
    return result, text


started = time.monotonic()
try:
    code, text = compile_with(None)
    check("cold cache without tools reports missing generated GPU#", code != 0 and "no generated GLSL" in text, text.strip())
    code, text = compile_with(tools)
    check("explicit tools compile cold GPU# without a context", code == 0, text.strip())
    cache = fixture / ".sgpu/cache"
    check("component programs and an accessor-reading Image pass compile", len(list(cache.glob("*.spv"))) > 0)
    entries = list((cache / "gsharp").glob("*/manifest.json"))
    check("GPU# generated cache includes a compiler identity", len(entries) == 1 and entries[0].with_name("compiler.stamp").exists())
    query = f"@(Get-CimInstance Win32_Process -Filter \"Name='gsc.exe'\" | Where-Object ParentProcessId -eq {os.getpid()} | Select-Object -ExpandProperty ExecutablePath) | ConvertTo-Json -Compress"
    children = subprocess.check_output(["powershell.exe", "-NoProfile", "-Command", query], text=True, creationflags=subprocess.CREATE_NO_WINDOW).strip()
    paths = json.loads(children) if children else []
    if isinstance(paths, str):
        paths = [paths]
    check("compiler was resolved from the explicit tool directory", str(tools / "gsharp/gsc.exe").lower() in [str(p).lower() for p in paths])
    code, text = compile_with(None)
    check("warmed project compiles from cache without tools", code == 0, text.strip())
    source.write_text(source.read_text() + "\n// changed source must not reuse generated GLSL\n")
    code, text = compile_with(None)
    check("explicit tools do not leak into later cache-only calls", code != 0 and "no generated GLSL" in text, text.strip())
    code, text = compile_with(tools)
    check("explicit tools compile a changed source into a fresh cache", code == 0 and len(list((cache / "gsharp").glob("*/manifest.json"))) == 2, text.strip())
    source.write_text("public sealed class ColdCompile : GpuComponent { [State] public float Value BROKEN }\n")
    code, text = compile_with(tools)
    check("compiler errors retain their GPU# source location", code != 0 and "ColdCompile.gs" in text and "error" in text.lower(), text.strip())
finally:
    (root / "results.json").write_text(json.dumps({"player": str(player), "cpuOnly": True, "elapsedSeconds": time.monotonic() - started, "results": results}, indent=2))

print(f"PASS: {len(results)} CPU-only precompile checks; no Vulkan context or player process created.", flush=True)
