#!/usr/bin/env python3
# Renders the real town scene with the look teammate's newest environment (out/town/environment.json) while town.json still
# has the old one: a shadow project of symlinks (out/town/r4/proj) with its own town.json. python3 shadow.py OUT.png
import json, os, subprocess, sys
R = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
P = os.path.join(R, "out", "town", "r4", "proj"); os.makedirs(P, exist_ok=True)
for n in os.listdir(R):
    if n in ("out", "town.json") or n.startswith("."): continue
    d = os.path.join(P, n)
    if not os.path.islink(d): os.symlink(os.path.join(R, n), d)
s = json.load(open(os.path.join(R, "town.json")))
env = json.load(open(os.path.join(R, "out", "town", "environment.json")))["environment"]
same = s["environment"] == env
s["environment"] = env
json.dump(s, open(os.path.join(P, "town.json"), "w"))
r = subprocess.run([os.path.join(R, "..", "..", "build", "sgpu-player"), P, "--scene", "town", "--headless", "--frames", "5", "--width", "1288", "--height", "725", "--screenshot", os.path.abspath(sys.argv[1])], capture_output=True, text=True)
print("town.json already has this environment" if same else "environment taken from out/town/environment.json", "| ambient", env["ambient"], "|", [l for l in (r.stdout + r.stderr).splitlines() if "SGPU_RESULT" in l][-1][-24:])
