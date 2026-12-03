#!/usr/bin/env python3
"""Plays a project without a window or a sound and shows what happened.

  play.py <project> shots 250,420,735 [--input "60:32:1;64:32:0"] [--out sheet.png]   a picture at each frame, on one sheet (needs Pillow)
  play.py <project> state 600,1500 --fields Run.Mode,Run.Hearts,Rider.Speed            components' fields at each frame
  play.py <project> profile [720]                                                      GPU time per pass, at 1600 x 900

Every frame count is a run of its own from the start. --input is "frame:key code:1 down / 0 up;...". Work on what a
person has open only through a copy: a run writes the project's .sgpu/cache."""
import argparse
import json
import os
import subprocess
import sys
import tempfile

ENGINE = os.path.abspath(os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", "..", ".."))
a = argparse.ArgumentParser(usage=__doc__)
a.add_argument("project")
a.add_argument("what", choices=["shots", "state", "profile"])
a.add_argument("frames", nargs="?", default="720")
a.add_argument("--input", default="")
a.add_argument("--fields", default="")
a.add_argument("--out", default="sheet.png")
a.add_argument("--limit", type=int, default=300, help="seconds a run may take")
o = a.parse_args()
work = tempfile.mkdtemp(prefix="agpu-play-")


def run(frames, size, *more, **env):
    cmd = [os.path.join(ENGINE, "build", "sgpu-player"), o.project, "--headless", "--frames", str(frames), "--width", str(size[0]), "--height", str(size[1]),
           "--tools", os.path.join(ENGINE, ".toolchain"), *more] + (["--input", o.input] if o.input else [])
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=o.limit, env=dict(os.environ, SGPU_AUDIO_BACKEND="null", SGPU_AUDIO_SILENT="1", **env))
    text = p.stdout + p.stderr
    bad = [l for l in text.splitlines() if "error" in l.lower() and "warning:" not in l and "validation_errors\":0" not in l]
    print("\n".join(bad[:12] or [l[:160] for l in text.splitlines() if "SGPU_RESULT" in l]), flush=True)
    if p.returncode or bad or "SGPU_RESULT" not in text:
        print(text[-1500:] if not bad else "", file=sys.stderr)
        sys.exit(1)
    return text


def component(d, name):
    """The first record of a type anywhere in the dump."""
    if isinstance(d, dict):
        if name in d:
            return d[name]
        if d.get("type") == name:
            return d
        d = list(d.values())
    for v in d if isinstance(d, list) else ():
        r = component(v, name) if isinstance(v, (dict, list)) else None
        if r is not None:
            return r


def field(d, name):
    if isinstance(d, dict):
        if name in d:
            return d[name]
        d = list(d.values())
    for v in d if isinstance(d, list) else ():
        r = field(v, name) if isinstance(v, (dict, list)) else None
        if r is not None:
            return r


frames = [int(f) for f in o.frames.split(",")]
if o.what == "shots":
    from PIL import Image
    made = []
    for f in frames:
        path = os.path.join(work, "%d.png" % f)
        run(f, (1600, 900), "--screenshot", path)
        made.append(Image.open(path).convert("RGB").resize((1000, 562)))
    wide = min(2, len(made))
    sheet = Image.new("RGB", (1000 * wide, 562 * ((len(made) + wide - 1) // wide)))
    for i, im in enumerate(made):
        sheet.paste(im, (i % wide * 1000, i // wide * 562))
    sheet.save(o.out)
    print(os.path.abspath(o.out))
elif o.what == "state":
    for f in frames:
        path = os.path.join(work, "state.json")
        run(f, (320, 180), "--dump-components", path)
        dump = json.load(open(path))
        print(f, {n: field(component(dump, n.split(".")[0]), n.split(".")[1]) for n in o.fields.split(",") if "." in n}, flush=True)
else:
    text = run(frames[0] + 1, (1600, 900), SGPU_GPU_PROFILE="1")
    rows = [json.loads(l[l.index("{"):]) for l in text.splitlines() if "SGPU_PROFILE" in l]
    last = [r for r in rows if r["frame_end"] == rows[-1]["frame_end"]]
    for r in last:
        if "gpu_ms" in r:
            print("%6.2f ms a frame" % r["gpu_ms"])
    for r in sorted((r for r in last if "scope" in r), key=lambda r: -r["self_ms"])[:14]:
        print("%6.2f %s" % (r["self_ms"], r["scope"]))
