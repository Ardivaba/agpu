"""Unity `.anim` clips (AnimationClip, text serialisation) -> a rig dump for `import-common.rig` -> `<name>.clips.glb`.

Generic clips only: curves on transforms named by their path below the animated object (`Root/Hips/Spine_01`):
`m_RotationCurves` (quaternions), `m_EulerCurves` (degrees, Unity's Z-X-Y order), `m_PositionCurves`,
`m_ScaleCurves`, and `m_FloatCurves` / `m_EditorCurves` on `m_LocalPosition.x`, `localEulerAnglesRaw.y`... when
the clip keeps its curves that way. Humanoid clips animate muscles (`RootT.x`, `Spine Front-Back`...) and cannot be
converted without Unity's retargeter: refused with that reason. Legacy and generic clips read alike.

Every curve is sampled at 30 Hz with Unity's Hermite interpolation (each key's value and in / out slope; a constant
step where a slope is infinite), quaternion components one by one and normalised, as Unity does. Unity is
left-handed: with S = diag(-1, 1, 1) a position (x, y, z) becomes (-x, y, z) and a rotation (x, y, z, w) becomes
(x, -y, -z, w). The clip names its bones by path, so the common importers bind it to a character by path (Synty rigs
repeat finger names per hand) and retarget across rigs where the joints differ.
"""
import json
import math
import os
import struct

import unity_yaml

RATE = 30.0
HUMANOID = ("RootT.", "RootQ.", "MotionT.", "MotionQ.", " Front-Back", " Left-Right", " Twist Left-Right", " Stretch",
            " Close", " Open", " In-Out", " Down-Up", "LeftHandT.", "RightHandT.", "LeftFootT.", "RightFootT.")


class AnimError(Exception):
    pass


def _keys(curve):
    keys = []
    for key in (curve or {}).get("m_Curve") or []:
        keys.append((float(key.get("time", 0.0)), key.get("value"), key.get("inSlope"), key.get("outSlope")))
    keys.sort(key=lambda k: k[0])
    return keys


def _component(value, axis):
    if isinstance(value, dict):
        return float(value.get(axis, 0.0))
    return float(value or 0.0)


def _slope(slope, axis):
    value = _component(slope, axis) if slope is not None else 0.0
    return value if math.isfinite(value) else math.inf


def _sample(keys, axis, time):
    """The value of one component at `time`: Hermite between the two keys around it, held outside them."""
    if not keys:
        return 0.0
    if time <= keys[0][0]:
        return _component(keys[0][1], axis)
    if time >= keys[-1][0]:
        return _component(keys[-1][1], axis)
    for (t0, v0, _, out0), (t1, v1, in1, _) in zip(keys, keys[1:]):
        if t0 <= time <= t1:
            a, b = _component(v0, axis), _component(v1, axis)
            m0, m1 = _slope(out0, axis), _slope(in1, axis)
            span = t1 - t0
            if span <= 0:
                return b
            if math.isinf(m0) or math.isinf(m1):
                return a                                     # a stepped key
            s = (time - t0) / span
            s2, s3 = s * s, s * s * s
            return (2 * s3 - 3 * s2 + 1) * a + (s3 - 2 * s2 + s) * span * m0 + (-2 * s3 + 3 * s2) * b + (s3 - s2) * span * m1
    return _component(keys[-1][1], axis)


def _euler(x, y, z):
    """Unity's Quaternion.Euler (degrees): rotation about Z, then X, then Y, as (x, y, z, w)."""
    def axis(ax, angle):
        half = math.radians(angle) / 2
        s = math.sin(half)
        return (ax[0] * s, ax[1] * s, ax[2] * s, math.cos(half))

    def mul(a, b):                                           # a * b: b first, then a
        ax, ay, az, aw = a
        bx, by, bz, bw = b
        return (aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz)
    return mul(axis((0, 1, 0), y), mul(axis((1, 0, 0), x), axis((0, 0, 1), z)))


def read(text):
    """The clip of a .anim: {name, duration, loop, tracks: {path: {"t": keys, "r": keys, "e": keys, "s": keys,
    "f": {attribute: keys}}}}. Raises AnimError for a humanoid clip or a file without a clip."""
    clips = [o for o in unity_yaml.load(text) if o.kind == "AnimationClip"]
    if not clips:
        raise AnimError("no AnimationClip in the file")
    data = clips[0].data
    tracks = {}

    def track(path):
        return tracks.setdefault(path or "", {"t": [], "r": [], "e": [], "s": [], "f": {}})
    for field, key in (("m_RotationCurves", "r"), ("m_EulerCurves", "e"), ("m_PositionCurves", "t"), ("m_ScaleCurves", "s")):
        for entry in data.get(field) or []:
            keys = _keys(entry.get("curve"))
            if keys:
                track(entry.get("path"))[key] = keys
    humanoid = []
    for field in ("m_FloatCurves", "m_EditorCurves"):
        for entry in data.get(field) or []:
            attribute = str(entry.get("attribute") or "")
            if any(marker in attribute for marker in HUMANOID):
                humanoid.append(attribute)
                continue
            if attribute.startswith(("m_LocalPosition.", "m_LocalRotation.", "localEulerAnglesRaw.", "localEulerAngles.", "m_LocalScale.")):
                keys = _keys(entry.get("curve"))
                if keys:
                    track(entry.get("path"))["f"].setdefault(attribute, keys)
    if humanoid and not any(t["t"] or t["r"] or t["e"] or t["s"] or t["f"] for t in tracks.values()):
        raise AnimError("a Humanoid clip (it animates muscles such as %s): it cannot be converted without Unity's retargeter; "
                        "use the take in the FBX it came from" % ", ".join(sorted(set(humanoid))[:3]))
    settings = data.get("m_AnimationClipSettings") or {}
    times = [k[0] for t in tracks.values() for keys in (t["t"], t["r"], t["e"], t["s"], *t["f"].values()) for k in keys]
    start = float(settings.get("m_StartTime", min(times) if times else 0.0) or 0.0)
    stop = float(settings.get("m_StopTime", max(times) if times else 0.0) or (max(times) if times else 0.0))
    return {"name": str(data.get("m_Name") or "clip"), "start": start, "duration": max(0.0, stop - start),
            "loop": bool(settings.get("m_LoopTime", 0)), "tracks": tracks, "humanoid": sorted(set(humanoid))}


def _from_floats(floats, prefix, time, default):
    keys = [floats.get(prefix + axis) for axis in "xyzw"[:len(default)]]
    if not any(keys):
        return None
    return [(_sample(k, None, time) if k else default[i]) for i, k in enumerate(keys)]


def write_dump(clip, folder, name):
    """A rig dump (meta.json, anim.bin, empty vertices.bin / skin.bin) that `import-common.rig` turns into a clips file.
    Nodes: one per path segment under a root; each node's rest transform is its first frame."""
    paths = sorted(p for p in clip["tracks"] if p)
    nodes = [{"name": "", "parent": -1, "bone": False, "mesh": False, "t": [0, 0, 0], "r": [0, 0, 0, 1], "s": [1, 1, 1],
              "world": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]}]
    index = {"": 0}
    for path in paths:
        parts = path.split("/")
        for depth in range(1, len(parts) + 1):
            sub = "/".join(parts[:depth])
            if sub not in index:
                index[sub] = len(nodes)
                nodes.append({"name": parts[depth - 1], "parent": index["/".join(parts[:depth - 1])], "bone": True, "mesh": False,
                              "t": [0, 0, 0], "r": [0, 0, 0, 1], "s": [1, 1, 1], "world": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]})
    frames = max(1, int(round(clip["duration"] * RATE))) + 1
    grid = [clip["start"] + i / RATE for i in range(frames)]
    floats, take = [], []
    for path in paths:
        track = clip["tracks"][path]
        entry = {"node": index[path]}

        def emit(key, width, values):
            offset = len(floats)
            for i, value in enumerate(values):
                floats.append(grid[i] - clip["start"])
                floats.extend(value)
            entry[key] = [offset, len(values), 1 if len(values) == 1 else 0]
        positions = []
        for time in grid:
            p = [_sample(track["t"], a, time) for a in "xyz"] if track["t"] else _from_floats(track["f"], "m_LocalPosition.", time, [0, 0, 0])
            if p is None:
                break
            positions.append([-p[0], p[1], p[2]])
        if positions:
            emit("t", 4, positions)
            nodes[index[path]]["t"] = positions[0]
        rotations = []
        for time in grid:
            if track["r"]:
                q = [_sample(track["r"], a, time) for a in "xyzw"]
            elif track["e"]:
                q = list(_euler(*[_sample(track["e"], a, time) for a in "xyz"]))
            else:
                q = _from_floats(track["f"], "m_LocalRotation.", time, [0, 0, 0, 1])
                if q is None:
                    e = _from_floats(track["f"], "localEulerAnglesRaw.", time, [0, 0, 0]) or _from_floats(track["f"], "localEulerAngles.", time, [0, 0, 0])
                    q = list(_euler(*e)) if e else None
            if q is None:
                break
            length = math.sqrt(sum(c * c for c in q)) or 1.0
            rotations.append([q[0] / length, -q[1] / length, -q[2] / length, q[3] / length])
        if rotations:
            emit("r", 5, rotations)
            nodes[index[path]]["r"] = rotations[0]
        scales = []
        for time in grid:
            s = [_sample(track["s"], a, time) for a in "xyz"] if track["s"] else _from_floats(track["f"], "m_LocalScale.", time, [1, 1, 1])
            if s is None:
                break
            scales.append(s)
        if scales:
            emit("s", 4, scales)
        for key in ("t", "r", "s"):
            entry.setdefault(key, [len(floats), 0, 0])
        if positions or rotations or scales:
            take.append(entry)
    if not take:
        raise AnimError("the clip animates no transform")
    meta = {"sourceUnitMeters": 1, "skins": 0, "animations": 1, "blendShapes": 0, "materials": [], "textures": [], "parts": [],
            "skippedNodes": 0, "nodes": nodes, "takes": [{"name": name, "begin": 0.0, "duration": clip["duration"], "nodes": take}]}
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f)
    with open(os.path.join(folder, "anim.bin"), "wb") as f:
        f.write(struct.pack("<%df" % len(floats), *floats))
    for empty in ("vertices.bin", "skin.bin"):
        open(os.path.join(folder, empty), "wb").close()
    return {"tracks": len(take), "frames": frames, "nodes": len(nodes) - 1}
