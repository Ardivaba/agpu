"""The audio lab's scenarios: which scene (examples/audio-lab/tools/make_scenes.mjs) with which options, how long, and
what is measured. Each has a `kind`:

  ir        repeated clicks: the response to each is an impulse response; RT (EDT/T20/T30) per octave band, DRR, C50/C80
            and the arrival direction are measured on each and averaged
  listen    the same room with speech (or the engine) for the ear: rendered, pictured (spectrogram), not measured
  door      speech in room B, the door and the window opening and closing: level and brightness per phase
  echo      claps in the courtyard: the echo's delay, level and direction
  doppler   the flyby with a 1 kHz tone: the pitch coming and going against f c / (c -+ v)
  direction the L corridor with clicks: where the first sound comes from

`expect` is what physics says (Sabine/Eyring estimates are in the report, computed from the room's own numbers).
"""

SOUND = {"click": 0, "sweep": 1, "burst": 2, "clap": 3, "speech": 4, "engine": 5, "tone1k": 6, "tone250": 7}

S = []


def add(name, scene, kind, seconds, opts=None, **extra):
    S.append(dict(name=name, scene=scene, kind=kind, seconds=seconds, opts=opts or {}, **extra))


# rooms: impulse responses (3 clicks, 3 s apart; the hall 8 s apart) and the same rooms with speech
# (name, scene, options, what, (width, height, depth, material) of a one-material box for Sabine / Eyring, or None)
ROOMS = [
    ("shoebox-small", "shoebox", dict(width=3, depth=4, height=2.5), "a 3 x 4 x 2.5 m plaster box", (3, 2.5, 4, "plaster")),
    ("shoebox", "shoebox", dict(), "a 6 x 8 x 3 m plaster box", (6, 3, 8, "plaster")),
    ("shoebox-large", "shoebox", dict(width=14, depth=20, height=6), "a 14 x 20 x 6 m plaster box", (14, 6, 20, "plaster")),
    ("corridor", "corridor", dict(), "a 30 m bare concrete corridor", (2.4, 3, 30, "concrete")),
    ("bedroom", "bedroom", dict(), "a furnished carpeted bedroom with curtains", None),
    ("hall", "hall", dict(), "a 24 x 22 x 60 m stone hall", (24, 22, 60, "stone")),
    ("materials-concrete", "materials", dict(material="concrete"), "7 x 5 x 3 m, all concrete", (7, 3, 5, "concrete")),
    ("materials-wood", "materials", dict(material="wood"), "7 x 5 x 3 m, all wood", (7, 3, 5, "wood")),
    ("materials-curtain", "materials", dict(material="curtain"), "7 x 5 x 3 m, all curtains", (7, 3, 5, "curtain")),
]
for name, scene, opts, what, box in ROOMS:
    # the measurement window is the interval: long enough for 25 dB of the slowest band's decay by Eyring (box)
    interval = 4.0
    if box:
        import measure as _m
        an = _m.analytic(box)
        if an:
            interval = min(max(4.0, round(max(an["eyring"]) * 0.6)), 15.0)
    clicks = 2 if interval > 8 else 3
    add(name, scene, "ir", 0.5 + interval * clicks, dict(opts, signal=SOUND["click"], interval=interval, slot=-1), what=what, interval=interval, clicks=clicks, box=box)
    add(name + "-speech", scene, "listen", 7.0, dict(opts, signal=SOUND["speech"], interval=3.2), what=what + ", speech")

add("door", "door", "door", 17.0, dict(signal=SOUND["speech"]),
    what="speech in the next room: door opens 4-8 s, window opens 11-15 s",
    phases=[("closed", 1.0, 3.9), ("door open", 5.0, 7.9), ("closed again", 9.0, 10.9), ("window open", 12.2, 14.9), ("closed at the end", 16.0, 17.0)])
add("lcorridor", "lcorridor", "direction", 6.5, dict(signal=SOUND["click"], looping=False, slot=-1),
    what="clicks round a right-hand corner: should arrive from ~10 deg right (the corner), not ~59 deg (through the walls)",
    expect_corner_deg=10, expect_direct_deg=59)
add("lcorridor-speech", "lcorridor", "listen", 7.0, dict(signal=SOUND["speech"]), what="speech round the corner")
add("courtyard", "courtyard", "echo", 6.5, dict(signal=SOUND["clap"], interval=2),
    what="claps 3 m ahead, one wall 30 m to the left: an echo ~175 ms later from the left",
    expect_echo_ms=(((60.0 ** 2 + 3.0 ** 2) ** 0.5) - 3.0) / 343.0 * 1000.0)
add("flyby-tone", "flyby", "doppler", 13.0, dict(signal=SOUND["tone1k"]),
    what="a 1 kHz tone passing at 25 m/s, 6 m off: 1079 Hz coming, 932 Hz going", speed=25.0, f0=1000.0)
add("flyby", "flyby", "listen", 13.0, dict(signal=SOUND["engine"]), what="a car engine passing at 25 m/s (90 km/h)")


def by_name():
    return {s["name"]: s for s in S}
