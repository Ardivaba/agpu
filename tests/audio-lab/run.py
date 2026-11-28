"""The audio lab harness: render every scenario of scenarios.py headless to WAV with each audio system, measure them,
draw what was measured, and lay out the listening set.

    python3 tests/audio-lab/run.py                      # everything: render, measure, pictures, report
    python3 tests/audio-lab/run.py --only shoebox,door  # some scenarios
    python3 tests/audio-lab/run.py --variants old,new   # some systems (old, new, new-stereo, steam)
    python3 tests/audio-lab/run.py --no-render          # measure what is already rendered
    python3 tests/audio-lab/run.py --listening "~/Desktop/A&GPU audio listening"   # also copy the A/B set there

Variants:
  old         "sgpu.audio.acoustics": false: today's path_shape + Freeverb (on a Mac without ray queries the old
              system's occlusion and room estimate never run: it is dry, panned and attenuated)
  new         the acoustic simulation, quality "high", binaural (SGPU_AUDIO_HRTF=1)
  new-stereo  the same, decoded to plain stereo (SGPU_AUDIO_HRTF=0)
  steam       Steam Audio (phonon) through tests/audio-lab/steam/ (a test-only tool built outside the repository):
              rendered by steam/render.py when its library is present, else skipped

Every player run takes one slot of the team's lock (editor-rs/tools/slot) for itself and gives it back: never one long hold. Output: tests/audio-lab/out/
(<variant>/<scenario>.wav, report.json, report.md, pictures/).
"""
import argparse
import json
import math
import os
import shutil
import subprocess
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)
import measure as M  # noqa: E402
import scenarios  # noqa: E402

LAB = os.path.join(ROOT, "examples", "audio-lab")
PLAYER = os.path.join(ROOT, "build", "sgpu-player")
TOOLS = os.path.join(ROOT, ".toolchain")
SLOT = os.path.join(ROOT, "editor-rs", "tools", "slot")   # the team's lock: one of three slots per step
OUT = os.path.join(HERE, "out")

VARIANTS = {
    "old": dict(audio={"acoustics": False}, env={"SGPU_AUDIO_ACOUSTICS": "0"}),
    "new": dict(audio={"acoustics": {"quality": "high"}}, env={"SGPU_AUDIO_ACOUSTICS": "1", "SGPU_AUDIO_HRTF": "1"}),
    "new-stereo": dict(audio={"acoustics": {"quality": "high"}}, env={"SGPU_AUDIO_ACOUSTICS": "1", "SGPU_AUDIO_HRTF": "0"}),
}


def log(*a):
    print(*a, flush=True)


def build_scenes(dest, items):
    """write each scenario's scene (make_scenes.mjs buildScene(scene, opts)) to dest/<name>.json"""
    os.makedirs(dest, exist_ok=True)
    spec = json.dumps([[s["name"], s["scene"], s["opts"]] for s in items])
    script = (
        "import fs from 'node:fs'; import { buildScene } from " + json.dumps("file://" + os.path.join(LAB, "tools", "make_scenes.mjs")) + ";"
        "for (const [name, scene, opts] of " + spec + ") fs.writeFileSync(" + json.dumps(dest) + " + '/' + name + '.json', JSON.stringify(buildScene(scene, opts), null, 1));"
    )
    subprocess.run(["node", "--input-type=module", "-e", script], check=True)


def make_project(variant, items):
    """a copy of the lab with this variant's audio settings and every scenario as a scene of its own"""
    proj = os.path.join(OUT, "projects", variant)
    if os.path.isdir(proj):
        shutil.rmtree(proj)
    shutil.copytree(LAB, proj, ignore=shutil.ignore_patterns("scenes", ".sgpu", "out"))
    build_scenes(os.path.join(proj, "scenes"), items)
    with open(os.path.join(proj, "project.json")) as f:
        p = json.load(f)
    p["sgpu"]["scenes"] = {s["name"]: f"scenes/{s['name']}.json" for s in items}
    p["sgpu"]["scene"] = items[0]["name"]
    p["sgpu"]["audio"] = VARIANTS[variant]["audio"]
    with open(os.path.join(proj, "project.json"), "w") as f:
        json.dump(p, f, indent=1)
    return proj


def render(variant, proj, s, shots):
    out = os.path.join(OUT, variant)
    os.makedirs(out, exist_ok=True)
    wav = os.path.join(out, s["name"] + ".wav")
    frames = int(round(s["seconds"] * 60))
    cmd = [PLAYER, proj, "--headless", "--frames", str(frames), "--dt", "0.0166666667", "--width", "480", "--height", "270",
           "--scene", s["name"], "--audio-capture", wav, "--tools", TOOLS]
    if shots:
        os.makedirs(os.path.join(OUT, "pictures"), exist_ok=True)
        cmd += ["--screenshot", os.path.join(OUT, "pictures", s["name"] + "-view.png")]
    env = dict(os.environ, **VARIANTS[variant]["env"])
    report = os.path.join(out, s["name"] + ".acoustics.json")
    env["SGPU_AUDIO_REPORT"] = report
    if s["kind"] == "ir" and variant != "old":
        # the IRs audio-dsp builds (time 0 = the direct arrival): compared with the captured response
        irdir = os.path.join(out, "ir", s["name"])
        shutil.rmtree(irdir, ignore_errors=True)
        os.makedirs(irdir, exist_ok=True)
        env["SGPU_AUDIO_IR_DUMP"] = irdir
    t0 = time.time()
    r = subprocess.run([SLOT, "perl", "-e", "alarm 300; exec @ARGV"] + cmd, env=env, capture_output=True, text=True)
    res = [l for l in r.stdout.splitlines() if l.startswith("SGPU_RESULT")]
    log(f"  {variant:10s} {s['name']:22s} {time.time() - t0:5.1f} s  exit {r.returncode}  {res[0][12:] if res else r.stderr[-300:]}")
    return wav if os.path.exists(wav) else None


# ------------------------------------------------------------------ measuring


def mono(x):
    return x.mean(axis=1)


def clicks(s):
    """the times the scenario's one-shots were sent (LabSource: Delay 0.5, then every Interval)"""
    return [0.5 + k * s["interval"] for k in range(s["clicks"])]


def measure_ir(s, x, rate):
    m = mono(x)
    per = []
    for t in clicks(s):
        o = M.onset(m, rate, t, -40)
        if o is None or o / rate > t + 0.5:
            continue
        n = int((s["interval"] - 0.1) * rate)
        a = max(0, o - int(0.001 * rate))
        ir = m[a: a + n]
        per.append(dict(onset=o / rate, latency_ms=(o / rate - t) * 1000, rt=M.rt_per_band(ir, rate), drr=M.drr(ir, rate),
                        dir=M.direction(x[a: a + n, 0], x[a: a + n, 1], rate), ir=ir))
    if not per:
        return dict(ok=False, why="no click found in the capture")
    rt = []
    for b in range(len(M.BANDS)):
        row = {"band": M.BANDS[b]}
        for key in ("edt", "t20", "t30"):
            v = [p["rt"][b][key] for p in per if p["rt"][b][key]]
            row[key] = float(np.median(v)) if v else None
        row["range_db"] = float(np.median([p["rt"][b]["range_db"] for p in per]))
        rt.append(row)
    return dict(ok=True, clicks=len(per), rt=rt,
                drr_db=float(np.median([p["drr"]["drr_db"] for p in per])),
                c50_db=float(np.median([p["drr"]["c50_db"] for p in per])),
                c80_db=float(np.median([p["drr"]["c80_db"] for p in per])),
                dir=per[0]["dir"], latency_ms=per[0]["latency_ms"], _ir=per[0]["ir"])


def measure_door(s, x, rate):
    m = mono(x)
    rows = []
    for name, t0, t1 in s["phases"]:
        rows.append(dict(phase=name, rms_db=M.rms_db(m, rate, t0, t1), centroid_hz=M.centroid(m, rate, t0, t1),
                         bands_db=M.band_levels(m, rate, t0, t1)))
    base = rows[0]["rms_db"]
    for r in rows:
        r["vs_closed_db"] = r["rms_db"] - base if r["rms_db"] is not None and base is not None else None
    return dict(ok=True, phases=rows)


def measure_echo(s, x, rate):
    m = mono(x)
    t = 0.5 + s["opts"].get("interval", 2)  # the second clap (the first may meet a cold start)
    o = M.onset(m, rate, t - 0.05, -30)
    if o is None:
        return dict(ok=False, why="no clap")
    seg = x[o: o + int(0.6 * rate)]
    e = (seg ** 2).sum(axis=1)
    win = int(0.002 * rate)
    env = np.convolve(e, np.ones(win) / win, mode="same")
    direct = env[: int(0.02 * rate)].max()
    lo, hi = int(0.08 * rate), int(0.4 * rate)
    k = lo + int(np.argmax(env[lo:hi]))
    echo = env[k]
    # the echo's direction: ITD/ILD of a window round its peak
    a = max(0, k - int(0.004 * rate))
    d = M.direction(seg[a: a + int(0.02 * rate), 0], seg[a: a + int(0.02 * rate), 1], rate)
    return dict(ok=True, echo_ms=k / rate * 1000, expect_ms=s["expect_echo_ms"], echo_vs_direct_db=10 * math.log10(max(echo, 1e-30) / max(direct, 1e-30)),
                echo_dir=d, direct_dir=M.direction(seg[:, 0], seg[:, 1], rate), _env=env)


def measure_doppler(s, x, rate):
    m = mono(x)
    t, f, lvl = M.frequency_track(m, rate, fmin=600, fmax=1600)
    ok = lvl > lvl.max() - 40
    t, f, lvl = t[ok], f[ok], lvl[ok]
    if t.size < 10:
        return dict(ok=False, why="no tone")
    v, f0 = s["speed"], s["f0"]
    # theory along the pass: car from x = -150 at t = 0.5, 6 m off
    ts = t
    xs = -150 + v * np.clip(ts - 0.5, 0, None)
    vr = v * xs / np.sqrt(xs ** 2 + 36.0)  # > 0: going away
    theory = f0 * M.C / (M.C + vr)
    coming = (xs < -40)
    going = (xs > 40)
    return dict(ok=True, coming_hz=float(np.median(f[coming])) if coming.any() else None,
                going_hz=float(np.median(f[going])) if going.any() else None,
                expect_coming_hz=f0 * M.C / (M.C - v), expect_going_hz=f0 * M.C / (M.C + v),
                rms_error_hz=float(np.sqrt(np.mean((f - theory) ** 2))), _track=(t, f, theory))


def measure_direction(s, x, rate):
    m = mono(x)
    # the second click (2.5 s): the very first sound of a game plays before any simulation result exists (dry)
    o = M.onset(m, rate, 2.45, -40)
    if o is None:
        return dict(ok=False, why="no click")
    d = M.direction(x[o - 48: o + 4800, 0], x[o - 48: o + 4800, 1], rate)
    return dict(ok=True, dir=d, expect_corner_deg=s["expect_corner_deg"], expect_direct_deg=s["expect_direct_deg"],
                level_db=M.rms_db(m, rate, o / rate, o / rate + 0.1))


def measure_ir_dump(d):
    """the last binaural IR audio-dsp built for the scenario's source (SGPU_AUDIO_IR_DUMP): the same numbers as the
    captured response, so a gap between 'the IR as built' and 'what reached the mix' shows"""
    if not os.path.isdir(d):
        return None
    files = sorted(f for f in os.listdir(d) if f.endswith("_bin.wav"))
    if not files:
        return None
    x, rate = M.read_wav(os.path.join(d, files[-1]))
    ir = x.mean(axis=1)
    o = M.onset(ir, rate, 0, -40) or 0
    ir = ir[max(0, o - int(0.001 * rate)):]
    rt = M.rt_per_band(ir, rate)
    return dict(file=files[-1], count=len(files), seconds=len(ir) / rate, t20=[b["t20"] for b in rt], edt=[b["edt"] for b in rt], drr_db=M.drr(ir, rate)["drr_db"])


MEASURE = {"ir": measure_ir, "door": measure_door, "echo": measure_echo, "doppler": measure_doppler, "direction": measure_direction}


# ------------------------------------------------------------------ pictures


def pictures(s, variant, x, rate, res):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from scipy import signal as sig

    d = os.path.join(OUT, "pictures")
    os.makedirs(d, exist_ok=True)
    m = mono(x)
    fig, ax = plt.subplots(figsize=(10, 3.6))
    f, t, S = sig.spectrogram(m, rate, nperseg=1024, noverlap=768)
    ax.pcolormesh(t, f, 10 * np.log10(S + 1e-14), shading="auto", vmin=-130, vmax=-40, cmap="magma")
    ax.set_yscale("symlog", linthresh=500)
    ax.set_ylim(40, 20000)
    ax.set_xlabel("s")
    ax.set_ylabel("Hz")
    ax.set_title(f"{s['name']} - {variant}: spectrogram")
    fig.tight_layout()
    fig.savefig(os.path.join(d, f"{s['name']}-{variant}-spectrogram.png"), dpi=90)
    plt.close(fig)
    if s["kind"] == "ir" and res.get("ok"):
        ir = res["_ir"]
        fig, ax = plt.subplots(figsize=(8, 4))
        for b, fc in enumerate(M.BANDS):
            y = sig.sosfilt(M.octave_sos(fc, rate), ir)
            edc = M.schroeder(y)
            ax.plot(np.arange(len(edc)) / rate, edc, label=f"{fc:g} Hz", lw=1)
        ax.set_ylim(-70, 2)
        ax.set_xlabel("s")
        ax.set_ylabel("dB")
        ax.grid(alpha=0.3)
        ax.legend(fontsize=7, ncol=2)
        ax.set_title(f"{s['name']} - {variant}: energy decay per octave band (Schroeder)")
        fig.tight_layout()
        fig.savefig(os.path.join(d, f"{s['name']}-{variant}-decay.png"), dpi=90)
        plt.close(fig)
    if s["kind"] == "doppler" and res.get("ok"):
        t, f, th = res["_track"]
        fig, ax = plt.subplots(figsize=(8, 3.5))
        ax.plot(t, th, "k--", lw=1, label="theory f c / (c + v_radial)")
        ax.plot(t, f, lw=1.5, label="measured")
        ax.set_xlabel("s")
        ax.set_ylabel("Hz")
        ax.legend()
        ax.grid(alpha=0.3)
        ax.set_title(f"{s['name']} - {variant}: pitch of the 1 kHz tone")
        fig.tight_layout()
        fig.savefig(os.path.join(d, f"{s['name']}-{variant}-doppler.png"), dpi=90)
        plt.close(fig)
    if s["kind"] == "echo" and res.get("ok"):
        env = res["_env"]
        fig, ax = plt.subplots(figsize=(8, 3.2))
        ax.plot(np.arange(len(env)) / rate * 1000, 10 * np.log10(env / env.max() + 1e-12), lw=1)
        ax.axvline(res["expect_ms"], color="k", ls="--", lw=1, label="expected echo")
        ax.set_ylim(-70, 2)
        ax.set_xlabel("ms after the clap")
        ax.set_ylabel("dB")
        ax.legend()
        ax.grid(alpha=0.3)
        ax.set_title(f"{s['name']} - {variant}: envelope")
        fig.tight_layout()
        fig.savefig(os.path.join(d, f"{s['name']}-{variant}-echo.png"), dpi=90)
        plt.close(fig)


# ------------------------------------------------------------------ the report


def fmt(v, p=2):
    return "-" if v is None else f"{v:.{p}f}"


def report_md(results):
    lines = ["# Audio lab measurements", "", f"Rendered {time.strftime('%Y-%m-%d %H:%M')}; bands are octave bands (Hz).", ""]
    for name, per in results.items():
        s = scenarios.by_name()[name]
        lines += [f"## {name}", "", s.get("what", ""), ""]
        for variant, r in per.items():
            if not r.get("ok"):
                lines.append(f"- **{variant}**: {r.get('why', 'not measured')}")
                continue
            if s["kind"] == "ir" and variant == next(iter(per)):
                an = M.analytic(s.get("box"))
                if an:
                    lines.append(f"- *physics* (V {an['V']:.0f} m3, S {an['S']:.0f} m2, the runtime's material table, air at 20 C / 50 %): Sabine {' / '.join(fmt(v) for v in an['sabine'])} s; Eyring {' / '.join(fmt(v) for v in an['eyring'])} s")
            if s["kind"] == "ir" and r["drr_db"] > 60:
                lines.append(f"- **{variant}**: dry: no reverberation at all (DRR {fmt(r['drr_db'], 0)} dB; the decay numbers are the octave filters' own ringing); direct sound ITD {fmt(r['dir']['itd_us'], 0)} us, ILD {fmt(r['dir']['ild_db'], 1)} dB")
                continue
            if s["kind"] == "ir":
                t = " / ".join(fmt(b["t30"] or b["t20"]) for b in r["rt"])
                e = " / ".join(fmt(b["edt"]) for b in r["rt"])
                if r.get("ir_dump"):
                    dmp = r["ir_dump"]
                    lines.append(f"  - {variant} IR as built ({dmp['count']} dumped, last {dmp['seconds']:.2f} s): T20 {' / '.join(fmt(v) for v in dmp['t20'])} s, DRR {fmt(dmp['drr_db'], 1)} dB")
                lines.append(f"- **{variant}**: T30 (T20 where short) {t} s; EDT {e} s; DRR {fmt(r['drr_db'], 1)} dB, C50 {fmt(r['c50_db'], 1)} dB, C80 {fmt(r['c80_db'], 1)} dB; direct sound ITD {fmt(r['dir']['itd_us'], 0)} us, ILD {fmt(r['dir']['ild_db'], 1)} dB")
            elif s["kind"] == "door":
                lines.append(f"- **{variant}**: " + "; ".join(f"{p['phase']} {fmt(p['vs_closed_db'], 1)} dB, centroid {fmt(p['centroid_hz'], 0)} Hz" for p in r["phases"]))
            elif s["kind"] == "echo" and r["echo_vs_direct_db"] < -80:
                lines.append(f"- **{variant}**: no echo at all (nothing within 80 dB of the clap 80..400 ms after it)")
            elif s["kind"] == "echo":
                lines.append(f"- **{variant}**: echo at {fmt(r['echo_ms'], 1)} ms (expected {fmt(r['expect_ms'], 1)}), {fmt(r['echo_vs_direct_db'], 1)} dB under the direct sound, echo ILD {fmt(r['echo_dir']['ild_db'] if r['echo_dir'] else None, 1)} dB / ITD {fmt(r['echo_dir']['itd_us'] if r['echo_dir'] else None, 0)} us")
            elif s["kind"] == "doppler":
                lines.append(f"- **{variant}**: coming {fmt(r['coming_hz'], 1)} Hz (theory {fmt(r['expect_coming_hz'], 1)}), going {fmt(r['going_hz'], 1)} Hz (theory {fmt(r['expect_going_hz'], 1)}), rms error along the pass {fmt(r['rms_error_hz'], 1)} Hz")
            elif s["kind"] == "direction":
                d = r["dir"]
                lines.append(f"- **{variant}**: first sound ITD {fmt(d['itd_us'], 0)} us -> {fmt(d['azimuth_itd_deg'], 0)} deg, ILD {fmt(d['ild_db'], 1)} dB (corner {s['expect_corner_deg']} deg right, source {s['expect_direct_deg']} deg right); level {fmt(r['level_db'], 1)} dBFS")
        lines.append("")
    return "\n".join(lines)


def strip(o):
    if isinstance(o, dict):
        return {k: strip(v) for k, v in o.items() if not k.startswith("_")}
    if isinstance(o, list):
        return [strip(v) for v in o]
    return o


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--variants", default="old,new,new-stereo")
    ap.add_argument("--no-render", action="store_true")
    ap.add_argument("--no-pictures", action="store_true")
    ap.add_argument("--listening", default="")
    a = ap.parse_args()
    items = [s for s in scenarios.S if not a.only or s["name"] in a.only.split(",")]
    variants = [v for v in a.variants.split(",") if v]
    os.makedirs(OUT, exist_ok=True)
    if not a.no_render:
        for i, v in enumerate(variants):
            if v == "steam":
                steam = os.path.join(HERE, "steam", "render.py")
                subprocess.run([sys.executable, steam, "--out", os.path.join(OUT, "steam"), "--only", ",".join(s["name"] for s in items)])
                continue
            proj = make_project(v, items)
            log(f"{v}: {len(items)} scenarios")
            for s in items:
                render(v, proj, s, shots=(i == 0))
    results = {}
    old = {}
    rp = os.path.join(OUT, "report.json")
    if os.path.exists(rp):
        with open(rp) as f:
            old = json.load(f)
    for s in items:
        per = {}
        for v in variants:
            wav = os.path.join(OUT, v, s["name"] + ".wav")
            if not os.path.exists(wav):
                per[v] = dict(ok=False, why="not rendered")
                continue
            x, rate = M.read_wav(wav)
            fn = MEASURE.get(s["kind"])
            r = fn(s, x, rate) if fn else dict(ok=True, rms_db=M.rms_db(mono(x), rate, 0, s["seconds"]))
            if s["kind"] == "ir" and r.get("ok"):
                r["ir_dump"] = measure_ir_dump(os.path.join(OUT, v, "ir", s["name"]))
            if not a.no_pictures:
                pictures(s, v, x, rate, r)
            per[v] = r
        results[s["name"]] = per
    old.update(strip(results))
    with open(rp, "w") as f:
        json.dump(old, f, indent=1)
    with open(os.path.join(OUT, "report.md"), "w") as f:
        f.write(report_md({k: old[k] for k in [s["name"] for s in scenarios.S] if k in old}))
    log(f"report: {os.path.join(OUT, 'report.md')}")
    if a.listening:
        import listening
        listening.lay_out(os.path.expanduser(a.listening), OUT, old)


if __name__ == "__main__":
    main()
