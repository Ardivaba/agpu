"""Lays the listening set out in a folder (the Desktop's "A&GPU audio listening"): one folder per scenario with the
same moment through each system, the pictures, and a README saying what to listen for. Headphones for the binaural
files. Every file is the capture (32-bit float, 48 kHz) brought to one loudness (RMS -24 dBFS): the raw captures are in tests/audio-lab/out/.
"""
import os
import shutil

import scenarios

LABEL = {
    "old": "A-old-system.wav",
    "new": "B-new-binaural.wav",
    "new-stereo": "C-new-stereo.wav",
    "steam": "D-steam-audio-reference.wav",
}

LISTEN_FOR = {
    "shoebox-speech": "The room itself: the new system should put you in a small plaster room (short bright tail), the old one is dry.",
    "shoebox-small-speech": "A cupboard-sized room: very short, boxy.",
    "shoebox-large-speech": "A big plaster room: a longer tail, the voice further away.",
    "corridor-speech": "Hard concrete: a long ringing tail along the corridor, flutter between the walls.",
    "bedroom-speech": "Soft furnishings: almost dry, intimate, no tail to speak of.",
    "hall-speech": "A stone nave: seconds of tail, every syllable smeared into the next.",
    "materials-concrete-speech": "Same room as the next two, concrete: bright and long.",
    "materials-wood-speech": "Same room, wood: warmer, shorter; the lows linger more than the highs.",
    "materials-curtain-speech": "Same room, curtains: dead, dark, close.",
    "door": "Speech in the next room. 0-4 s door shut: a muffled thud through the wall. 4-8 s door open: clear, from the door. After 8.6 s it shuts: your own room's reverb (~2 s) rings out, then muffled again. 11-15 s window open: clear from the window's side. Open vs shut: 36 dB here, 40 dB in Steam Audio's reference.",
    "lcorridor-speech": "Speech round a right-hand corner: it should come from the corner ahead and a little right, not from through the wall at your right.",
    "courtyard": "Claps outdoors: one clean echo from the left about a sixth of a second later.",
    "flyby": "A car passing at 90 km/h: the pitch drops as it passes, it moves from left to right.",
    "flyby-tone": "The same pass with a 1 kHz tone: 1079 Hz coming, 932 Hz going.",
}


TARGET_DB = -24.0


def matched(src, dst):
    """the capture at a common loudness (RMS -24 dBFS, peaks kept under 0.98): so A/B compares the sound, not the level"""
    import numpy as np
    import measure as M
    x, rate = M.read_wav(src)
    rms = float(np.sqrt((x ** 2).mean()))
    if rms <= 1e-9:
        M.write_wav(dst, x, rate)
        return
    g = 10 ** (TARGET_DB / 20) / rms
    peak = float(np.abs(x).max()) * g
    if peak > 0.98:
        g *= 0.98 / peak
    M.write_wav(dst, x * g, rate)


def lay_out(dest, out, report):
    os.makedirs(dest, exist_ok=True)
    pics = os.path.join(out, "pictures")
    lines = ["# A&GPU audio listening set", "",
             "Each folder is one scene of examples/audio-lab heard through each system. Headphones (binaural files are",
             "made for them). Every file is brought to the same loudness (RMS -24 dBFS) so you compare the sound, not the level;", "the raw captures are in tests/audio-lab/out/<system>/.", "",
             "- A-old-system: what the engine did before the acoustic simulation (on this Mac: dry, panned, distance only).",
             "- B-new-binaural: the acoustic simulation, binaural (HRTF).",
             "- C-new-stereo: the same, plain stereo.",
             "- D-steam-audio-reference: the same scene through Steam Audio (if present), as the bar to clear.", "",
             "Pictures: *-spectrogram.png (time vs frequency), *-decay.png (energy decay per octave band: steeper = shorter",
             "reverb), *-doppler.png, *-echo.png. Numbers: report.md.", ""]
    n = 0
    for s in scenarios.S:
        if s["kind"] not in ("listen", "door", "echo", "doppler") and not s["name"].endswith("-speech"):
            continue
        srcs = {v: os.path.join(out, v, s["name"] + ".wav") for v in LABEL}
        if not any(os.path.exists(p) for p in srcs.values()):
            continue
        n += 1
        d = os.path.join(dest, f"{n:02d} {s['name']}")
        os.makedirs(d, exist_ok=True)
        for v, p in srcs.items():
            if os.path.exists(p):
                matched(p, os.path.join(d, LABEL[v]))
        if os.path.isdir(pics):
            base = s["name"][:-7] if s["name"].endswith("-speech") else s["name"]
            for f in os.listdir(pics):
                for stem in {s["name"], base}:
                    rest = f[len(stem) + 1:] if f.startswith(stem + "-") else ""
                    if rest.split("-")[0].split(".")[0] in ("old", "new", "steam", "view"):
                        shutil.copyfile(os.path.join(pics, f), os.path.join(d, f))
        lines.append(f"## {n:02d} {s['name']}")
        lines.append("")
        lines.append(LISTEN_FOR.get(s["name"], s.get("what", "")))
        lines.append("")
    if os.path.exists(os.path.join(out, "report.md")):
        shutil.copyfile(os.path.join(out, "report.md"), os.path.join(dest, "report.md"))
    with open(os.path.join(dest, "README.md"), "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"listening set: {dest} ({n} folders)")
