#!/usr/bin/env python3
"""Runs agpu-editor in the background (no focus, behind every window) and takes window-only screenshots.

  tools/shoot.py OUT_PREFIX SECONDS[,SECONDS...] -- [agpu-editor arguments]

Each screenshot is OUT_PREFIX-<seconds>.png, taken with `screencapture -l <window id>` that many seconds after the
window appeared. The editor's own --script must quit it; this script kills it if it is still there 8 s after the last
shot. Prints the editor's AGPU_RESULT line and whether the frontmost application changed while it ran.

A project under the repository's examples/ (or none: the default project) is opened with --read-only unless the
editor's arguments say --writable.

AGPU_SHOOT_EDITS="SECONDS|FILE|FROM|TO;;..." edits files while the editor runs (hot reload evidence): at SECONDS the
first FROM in FILE becomes TO.
"""
import os, subprocess, sys, time

here = os.path.dirname(os.path.abspath(__file__))
exe = os.path.join(here, "..", "target", "debug", "agpu-editor")
split = sys.argv.index("--")
prefix, times = sys.argv[1], [float(t) for t in sys.argv[2].split(",")]
args = sys.argv[split + 1:]

# A project under the repository's examples/ is opened read-only (a stray pointer event on the test window must not
# end up in a shipped example; edits still apply in memory). The editor's default project is one of them. Pass
# --writable among the editor's arguments, or run on a copy, to let scene.save write.
def shipped(arguments):
    examples = os.path.realpath(os.path.join(here, "..", "..", "examples"))
    project, skip = None, False
    for i, a in enumerate(arguments):
        if skip:
            skip = False
        elif a == "--project":
            project = arguments[i + 1] if i + 1 < len(arguments) else None
            break
        elif a in ("--mode", "--size", "--origin", "--script", "--scene"):
            skip = True
        elif not a.startswith("-"):
            project = a
            break
    return project is None or os.path.realpath(project).startswith(examples + os.sep)

if "--writable" not in args and "--read-only" not in args and shipped(args):
    args = ["--read-only"] + args
    print("shoot: the project is a shipped example: opened --read-only")

def front():
    r = subprocess.run(["osascript", "-e", 'tell application "System Events" to get name of first process whose frontmost is true'], capture_output=True, text=True)
    return r.stdout.strip()

before = front()
log = open(prefix + ".log", "w")
p = subprocess.Popen([exe, "--background"] + args, stdout=subprocess.PIPE, stderr=log, text=True)
window = None
lines = []
try:
    for line in p.stdout:
        lines.append(line)
        if line.startswith("AGPU_WINDOW"):
            window = line.split()[1]
            break
    start = time.time()
    fronts = set()
    edits = [e.split("|") for e in os.environ.get("AGPU_SHOOT_EDITS", "").split(";;") if e]
    timeline = sorted([(t, None) for t in times] + [(float(e[0]), e) for e in edits], key=lambda x: x[0])
    for t, edit in timeline:
        time.sleep(max(0, start + t - time.time()))
        if edit:
            text = open(edit[1]).read()
            assert edit[2] in text, edit
            open(edit[1], "w").write(text.replace(edit[2], edit[3], 1))
            print(f"edit at {t:g} s: {os.path.basename(edit[1])}: {edit[2]!r} -> {edit[3]!r}")
            continue
        fronts.add(front())
        shot = f"{prefix}-{t:g}.png"
        r = subprocess.run(["screencapture", "-x", "-o", "-l", window, shot], capture_output=True, text=True)
        print(f"shot {shot}: {'ok' if r.returncode == 0 and os.path.exists(shot) else 'FAILED ' + r.stderr.strip()}")
    try:
        out, _ = p.communicate(timeout=8)
        lines.append(out)
    except subprocess.TimeoutExpired:
        print("the editor did not quit: killed")
finally:
    if p.poll() is None:
        p.kill()
fronts.add(front())
for line in "".join(lines).splitlines():
    if line.startswith("AGPU_"):
        print(line)
print(f"frontmost application before: {before!r}; seen while running: {sorted(fronts)}")
print("exit code", p.returncode)
