"""Steam Audio reference renders of the audio lab's scenarios (test-only; nothing of Steam Audio enters the repository).

    python3 tests/audio-lab/steam/render.py --out tests/audio-lab/out/steam [--only shoebox,door]   (each scenario takes a lock slot)

Setup (once, ~180 MB, into $TMPDIR): the official Steam Audio 4.8.1 SDK release (Apache-2.0) from
github.com/ValveSoftware/steam-audio, and render.c compiled against it:

    mkdir -p $TMPDIR/steam-audio/dl && cd $TMPDIR/steam-audio/dl && \
      gh release download v4.8.1 -R ValveSoftware/steam-audio -p steamaudio_4.8.1.zip && \
      mkdir -p ../sdk && cd ../sdk && unzip -q ../dl/steamaudio_4.8.1.zip
    (this script compiles render.c into $TMPDIR/steam-audio/bin/render when it is missing)

Each scenario's scene comes from the same builder the engine's scene files do (examples/audio-lab/tools/
make_scenes.mjs); this file plays the lab's components (LabSource's schedule, LabDoor, LabMover) in Python, frame by
frame, and hands Steam Audio the boxes as triangles with the acoustic materials of src/audio/acoustics_materials.c
collapsed onto Steam Audio's three bands (400 Hz, 2.5 kHz, 15 kHz), so both systems hear the same rooms.
Settings: 16384 rays, 32 bounces, IR as long as the scenario's click interval (4..15 s), ambisonics order 2, reflections re-simulated every 4
frames of 1024 samples, volumetric occlusion, frequency-dependent transmission, default HRTF.
"""
import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
LABT = os.path.dirname(HERE)
ROOT = os.path.abspath(os.path.join(LABT, "..", ".."))
sys.path.insert(0, LABT)
import measure as M  # noqa: E402
import scenarios  # noqa: E402

TMP = os.environ.get("TMPDIR", tempfile.gettempdir())
SDK = os.path.join(TMP, "steam-audio", "sdk", "steamaudio")
BIN = os.path.join(TMP, "steam-audio", "bin", "render")
RATE, FRAME, INCH = 48000, 1024, 0.0254
SOUNDS = ["click", "sweep", "burst", "clap", "speech", "engine", "tone1k", "tone250"]


def ensure_binary():
    if os.path.exists(BIN):
        return True
    if not os.path.exists(os.path.join(SDK, "include", "phonon.h")):
        print("steam: the Steam Audio SDK is not in $TMPDIR/steam-audio/sdk (see this file's docstring): skipped")
        return False
    os.makedirs(os.path.dirname(BIN), exist_ok=True)
    lib = os.path.join(SDK, "lib", "osx")
    subprocess.run(["clang", "-O2", "-std=c11", "-I" + os.path.join(SDK, "include"), os.path.join(HERE, "render.c"),
                    "-L" + lib, "-lphonon", "-Wl,-rpath," + lib, "-o", BIN], check=True)
    return True


def acoustic_table():
    """name -> (a400, a2500, a15k, scattering, t400, t2500, t15k) from k_defs[] of src/audio/acoustics_materials.c"""
    src = open(os.path.join(ROOT, "src", "audio", "acoustics_materials.c")).read()
    out = {}
    row = re.compile(r'\{\s*"(\w+)",\s*"[^"]*",\s*\{([^}]*)\},\s*\{([^}]*)\},\s*\{([^}]*)\}\s*\}')
    for name, a, s, r in row.findall(src):
        a = [float(v.strip().rstrip("f")) for v in a.split(",")]          # 125 250 500 1k 2k 4k
        s = [float(v.strip().rstrip("f")) for v in s.split(",")]          # low mid high
        r = [float(v.strip().rstrip("f")) for v in r.split(",")]          # dB, 62.5 .. 8k
        # R is the whole wall's; Steam Audio multiplies a transmission per surface crossed (a wall has two faces), so
        # each face gets the fourth root of the wall's energy fraction (the amplitude product of two faces = the wall's)
        t = [10 ** (-x / 40) for x in r]   # its direct effect applies the product as an amplitude gain
        out[name] = (float(np.mean(a[0:3])), float(np.mean(a[3:6])), a[5], s[1],
                     float(np.mean(t[1:5])), float(np.mean(t[5:7])), t[7])
    return out


def build_scene(s):
    script = ("import { buildScene } from " + json.dumps("file://" + os.path.join(ROOT, "examples", "audio-lab", "tools", "make_scenes.mjs")) +
              "; process.stdout.write(JSON.stringify(buildScene(" + json.dumps(s["scene"]) + ", " + json.dumps(s["opts"]) + ")));")
    return json.loads(subprocess.run(["node", "--input-type=module", "-e", script], check=True, capture_output=True, text=True).stdout)


def sbox_to_scene(v):
    return np.array([-v[1], v[2], -v[0]]) * INCH


def yaw_matrix(deg):
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])  # about +Y (= s&box +Z), right-handed


def quat_matrix(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def smoothstep(x):
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


def door_pose(e, c, t):
    """LabDoor at time t: (position, rotation matrix)"""
    tt = t
    if c.get("Period", 0) > 0:
        tt = tt - math.floor(tt / c["Period"]) * c["Period"]
    sw = c.get("Swing", 0.6)
    open_ = min(max((tt - c.get("OpenAt", 4)) / sw, 0), 1) * min(max(1 - (tt - c.get("CloseAt", 8)) / sw, 0), 1)
    open_ = smoothstep(open_)
    pos0 = np.array(e["position"], dtype=float)
    R0 = quat_matrix(e.get("rotation", [0, 0, 0, 1]))
    turn = yaw_matrix(c.get("OpenAngle", 95) * open_)
    hinge = pos0 + R0 @ sbox_to_scene(c.get("Hinge", [0, 18, 0]))
    axis = sbox_to_scene(c.get("SlideAxis", [0, 0, 1]))
    axis = axis / (np.linalg.norm(axis) or 1)
    centre = hinge + turn @ (pos0 - hinge) + axis * c.get("Slide", 0) * INCH * open_
    return centre, turn @ R0


def mover_pos(e, c, t):
    d = sbox_to_scene(c.get("Direction", [0, 1, 0]))
    d = d / np.linalg.norm(d)
    metres = max(t - c.get("StartAt", 0.5), 0) * c.get("Speed", 25)
    metres = min(metres, c.get("Distance", 300))
    return np.array(e["position"], dtype=float) + d * metres


BOX = np.array([[x, y, z] for x in (-0.5, 0.5) for y in (-0.5, 0.5) for z in (-0.5, 0.5)])
# 12 triangles, counter-clockwise seen from outside
FACES = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]


def geometry(scene, t, mat_index):
    verts, tris = [], []
    for e in scene["entities"]:
        if e.get("mesh") != "box":
            continue
        comps = {c["type"]: c for c in e.get("components", [])}
        if "LabMover" in comps:
            continue   # the car: the source rides inside it (our engine ignores a source's own shell; Steam Audio would seal it in)
        pos = np.array(e["position"], dtype=float)
        R = quat_matrix(e.get("rotation", [0, 0, 0, 1]))
        if "LabDoor" in comps:
            pos, R = door_pose(e, comps["LabDoor"], t)
        elif "LabMover" in comps:
            pos = mover_pos(e, comps["LabMover"], t)
        scale = np.array(e.get("scale", [1, 1, 1]), dtype=float)
        base = len(verts)
        for v in BOX:
            verts.append(pos + R @ (v * scale))
        m = mat_index(e.get("acoustic") or e.get("material"))
        for a, b, c, d in FACES:
            tris.append((base + a, base + b, base + c, m))
            tris.append((base + a, base + c, base + d, m))
    return verts, tris


def dry_signal(s, seconds, sources):
    """the source's sound as LabSource plays it: one-shots every Interval from Delay, or a loop from Delay"""
    n = int(seconds * RATE)
    out = np.zeros(n)
    snd = os.path.join(ROOT, "examples", "audio-lab", "sounds", SOUNDS[sources["SoundIndex"]] + ".wav")
    x, _ = M.read_wav(snd)
    x = x[:, 0] * sources.get("Volume", 1)
    delay = sources.get("Delay", 0.5)
    if sources.get("Looping"):
        k = int(delay * RATE)
        while k < n:
            m = min(len(x), n - k)
            out[k:k + m] += x[:m]
            k += len(x)
    else:
        interval, count, k = sources.get("Interval", 2), sources.get("Count", 0), 0
        while True:
            t0 = delay + k * interval
            if t0 >= seconds or (count and k >= count):
                break
            a = int(t0 * RATE)
            m = min(len(x), n - a)
            out[a:a + m] += x[:m]
            k += 1
    return out


def render(s, outdir, table):
    scene = build_scene(s)
    names = list(table.keys())
    mats = [table[n] for n in names]

    def mat_index(name):
        return names.index(name) if name in names else names.index("generic")

    src = next(e for e in scene["entities"] if any(c["type"] == "LabSource" for c in e.get("components", [])))
    lab = next(c for c in src["components"] if c["type"] == "LabSource")
    mover = next((c for c in src["components"] if c["type"] == "LabMover"), None)
    seconds = s["seconds"]
    nframes = int(seconds * RATE) // FRAME
    dynamic = any(c["type"] in ("LabDoor", "LabMover") for e in scene["entities"] if e.get("mesh") == "box" for c in e.get("components", []))
    snaps, last = [], None
    for f in range(nframes if dynamic else 1):
        verts, tris = geometry(scene, f * FRAME / RATE, mat_index)
        key = np.round(np.array(verts), 3).tobytes()
        if key != last:
            snaps.append((f, verts, tris))
            last = key
    track = [mover_pos(src, mover, f * FRAME / RATE) if mover else np.array(src["position"], dtype=float) for f in range(nframes)]
    cam = scene["camera"]
    lp = np.array(cam["position"], dtype=float)
    la = np.array(cam["target"], dtype=float) - lp
    os.makedirs(outdir, exist_ok=True)
    dry = os.path.join(outdir, s["name"] + ".dry.wav")
    M.write_wav(dry, dry_signal(s, seconds, lab))
    desc = os.path.join(outdir, s["name"] + ".steam.txt")
    duration = min(max(4.0, s.get("interval", 4.0)), 15.0)
    with open(desc, "w") as f:
        f.write(f"rate {RATE} frame {FRAME} seconds {seconds} order 2 rays 16384 bounces 32 duration {duration} update 4\n")
        f.write("listener {:.4f} {:.4f} {:.4f} {:.4f} {:.4f} {:.4f}\n".format(*lp, *la))
        f.write(f"materials {len(mats)}\n")
        for m in mats:
            f.write(" ".join(f"{v:.5f}" for v in m) + "\n")
        f.write(f"snapshots {len(snaps)}\n")
        for first, verts, tris in snaps:
            f.write(f"snap {first} {len(verts)} {len(tris)}\n")
            for v in verts:
                f.write(f"{v[0]:.4f} {v[1]:.4f} {v[2]:.4f}\n")
            for t in tris:
                f.write(f"{t[0]} {t[1]} {t[2]} {t[3]}\n")
        f.write(f"track {len(track)}\n")
        for p in track:
            f.write(f"{p[0]:.4f} {p[1]:.4f} {p[2]:.4f}\n")
        f.write(f"dry {dry}\nout {os.path.join(outdir, s['name'] + '.wav')}\n")
    slot = os.path.join(ROOT, "editor-rs", "tools", "slot")   # one slot of the team's lock per scenario
    r = subprocess.run([slot, "perl", "-e", "alarm 300; exec @ARGV", BIN, desc], capture_output=True, text=True)
    print(f"  steam      {s['name']:22s} exit {r.returncode} {r.stderr.strip()[-160:]}", flush=True)
    os.remove(dry)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(LABT, "out", "steam"))
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    if not ensure_binary():
        return
    table = acoustic_table()
    for s in scenarios.S:
        if a.only and s["name"] not in a.only.split(","):
            continue
        render(s, a.out, table)


if __name__ == "__main__":
    main()
