"""Characters: an FBX with a skeleton and animation takes into a skinned .glb the runtime animates on the GPU.

What the runtime wants (src/scene/scene_mesh.c): ONE skin per model; per vertex JOINTS_0 / WEIGHTS_0 (four
influences); the skin's joints as nodes with their rest pose, and inverse bind matrices; vertices in bind (model)
space; every animation of the SAME file that moves one of the joints becomes a clip, found by its name
(`"animation": { "clip": "Walk" }` on an entity) and resampled at 30 Hz.

So this module writes: the skeleton as glTF nodes in metres (the FBX reader bakes units and axes into geometry and
translations, so no node carries a scale and clips from other files of the same pack fit by bone name), the chosen
meshes welded with their four strongest weights, and each take as a named glTF animation with linear keys at 30 Hz.

Clips kept apart from the character (asset packs ship animation-only FBX files) are merged in by bone name: the
importer option `clips` names them. An animation-only FBX imported alone becomes `<name>.clips.glb` (skeleton and
animations, no mesh), which a later character import can name in `clips` too.
"""
import fnmatch
import os
import re

import numpy

import glb

GENERIC_TAKES = {"", "take 001", "take001", "mixamo.com", "default take", "default", "unreal take", "armature|armatureaction",
                 "animation", "anim"}
EPSILON = 1e-5


class RigError(Exception):
    pass


def animated(meta):
    """True when some take of the file really moves a node (FBX files often carry an empty default take)."""
    return any(not (channel[2] or channel[1] < 2) for take in meta.get("takes", []) for node in take["nodes"]
               for channel in (node["t"], node["r"], node["s"]))


def take_name(raw, fallback):
    """'Rig|Wave' -> 'Wave'; the names exporters give when nobody chose one -> the file's name."""
    name = str(raw).rsplit("|", 1)[-1].strip()
    return fallback if name.lower() in GENERIC_TAKES or str(raw).strip().lower() in GENERIC_TAKES else name


def clips_of(meta, keys, fallback):
    """The takes of one extracted FBX as clips:
    [{name, duration, channels: [{"node": index in this file, "path": [names from the top node down to the animated
    one], "t": (times, values), "r": ..., "s": ...}]}]. The path is what lets a clip find its bones in another
    file's skeleton when names repeat (both hands of a rig often have a "Finger_01")."""
    clips = []
    takes = meta.get("takes", [])
    nodes = meta["nodes"]

    def path_of(index):
        path = []
        while index > 0:
            path.append(nodes[index]["name"])
            index = nodes[index]["parent"]
        return path[::-1]

    skeleton = [{"name": n["name"], "parent": n["parent"], "t": n["t"], "r": n["r"], "zero": n.get("zero")} for n in nodes]
    for take in takes:
        channels = []
        # time 0 of the clip is its first key: files whose keys start at frame 1 or 2 would else get a dead lead-in
        firsts = [float(keys[entry[key][0]]) for entry in take["nodes"] for key in ("t", "r", "s") if entry[key][1] > 1 and not entry[key][2]]
        begin = min(firsts) if firsts else float(take.get("begin", 0.0))
        last = 0.0
        for entry in take["nodes"]:
            node = meta["nodes"][entry["node"]]
            found = {}
            for key, width in (("t", 4), ("r", 5), ("s", 4)):
                offset, count, constant = entry[key]
                if not count:
                    continue
                data = keys[offset:offset + count * width].reshape(count, width)
                values = data[:, 1:]
                if constant or count == 1:
                    values = values[:1]
                    if numpy.allclose(values[0], node[key], atol=EPSILON):
                        continue                              # it only repeats the rest pose
                    times = numpy.zeros(1, dtype="f4")
                else:
                    times = (data[:, 0] - begin).clip(min=0.0)
                    last = max(last, float(times[-1]))
                found[key] = (times.astype("f4"), values.astype("f4"))
            if found:
                channels.append(dict(found, node=entry["node"], path=path_of(entry["node"])))
        if channels:
            name = take_name(take["name"], fallback if len(takes) == 1 else "%s %d" % (fallback, len(clips) + 1))
            clips.append({"name": name, "duration": last or float(take.get("duration", 0.0)), "channels": channels, "skeleton": skeleton})
    return clips


def clips_of_glb(path):
    """The animations of a .glb this module wrote (`<name>.clips.glb`, or a character), as clips keyed by node name."""
    document, buffers, _ = glb.read(path)
    blob = buffers[0] if buffers else b""

    def floats(index, width):
        accessor = document["accessors"][index]
        view = document["bufferViews"][accessor["bufferView"]]
        if accessor.get("componentType") != 5126:
            raise RigError("%s: animation data that is not float32 is not read" % os.path.basename(path))
        start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        return numpy.frombuffer(blob, dtype="<f4", count=accessor["count"] * width, offset=start).reshape(-1, width)

    keys = {"translation": ("t", 3), "rotation": ("r", 4), "scale": ("s", 3)}
    parents = {child: index for index, node in enumerate(document.get("nodes", [])) for child in node.get("children", [])}

    def path_of(index):
        path = []
        while index is not None:
            path.append(document["nodes"][index].get("name", ""))
            index = parents.get(index)
        return path[::-1]

    # the skeleton as this module wrote it (node extras carry each joint's zero-rotation orientation), for retargeting
    skeleton = None
    if all("zero" in node.get("extras", {}) for node in document.get("nodes", []) if "mesh" not in node):
        skeleton = [{"name": node.get("name", ""), "parent": parents.get(i, -1), "t": node.get("translation", [0, 0, 0]),
                     "r": node.get("rotation", [0, 0, 0, 1]), "zero": node.get("extras", {}).get("zero")}
                    for i, node in enumerate(document.get("nodes", []))]
    clips = []
    for index, animation in enumerate(document.get("animations", [])):
        channels, duration = {}, 0.0
        for channel in animation.get("channels", []):
            target = channel.get("target", {})
            if target.get("path") not in keys or "node" not in target:
                continue
            sampler = animation["samplers"][channel["sampler"]]
            if sampler.get("interpolation", "LINEAR") == "CUBICSPLINE":
                raise RigError("%s: cubic spline clips are not merged" % os.path.basename(path))
            key, width = keys[target["path"]]
            times = floats(sampler["input"], 1).ravel()
            channels.setdefault(target["node"], {"path": path_of(target["node"]), "node": target["node"]})[key] = (times.copy(), floats(sampler["output"], width).copy())
            duration = max(duration, float(times.max()) if len(times) else 0.0)
        if channels:
            clips.append({"name": animation.get("name") or "anim%d" % index, "duration": duration, "channels": list(channels.values()),
                          "skeleton": skeleton})
    return clips


def _matrices(quaternions):
    """(..., 4) quaternions x y z w -> (..., 3, 3) rotation matrices."""
    q = numpy.asarray(quaternions, dtype=float)
    q = q / numpy.maximum(numpy.linalg.norm(q, axis=-1, keepdims=True), 1e-12)
    x, y, z, w = q[..., 0], q[..., 1], q[..., 2], q[..., 3]
    return numpy.stack([numpy.stack([1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], -1),
                        numpy.stack([2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], -1),
                        numpy.stack([2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)], -1)], -2)


def _quaternions(m):
    """(..., 3, 3) rotation matrices -> (..., 4) quaternions x y z w."""
    m = numpy.asarray(m, dtype=float)
    w = numpy.sqrt(numpy.maximum(0, 1 + m[..., 0, 0] + m[..., 1, 1] + m[..., 2, 2])) / 2
    x = numpy.copysign(numpy.sqrt(numpy.maximum(0, 1 + m[..., 0, 0] - m[..., 1, 1] - m[..., 2, 2])) / 2, m[..., 2, 1] - m[..., 1, 2])
    y = numpy.copysign(numpy.sqrt(numpy.maximum(0, 1 - m[..., 0, 0] + m[..., 1, 1] - m[..., 2, 2])) / 2, m[..., 0, 2] - m[..., 2, 0])
    z = numpy.copysign(numpy.sqrt(numpy.maximum(0, 1 - m[..., 0, 0] - m[..., 1, 1] + m[..., 2, 2])) / 2, m[..., 1, 0] - m[..., 0, 1])
    return numpy.stack([x, y, z, w], -1)


def _resample(times, values, grid, rotation):
    """Keys onto a time grid, linearly (quaternions: neighbours brought to one side first, renormalised after)."""
    values = numpy.array(values, dtype=float)
    if len(times) == 1:
        return numpy.repeat(values[:1], len(grid), axis=0)
    if rotation:
        flips = numpy.sign(numpy.sum(values[1:] * values[:-1], axis=1))
        flips[flips == 0] = 1
        values[1:] *= numpy.cumprod(flips)[:, None]
    out = numpy.stack([numpy.interp(grid, times, values[:, k]) for k in range(values.shape[1])], axis=1)
    return out / numpy.maximum(numpy.linalg.norm(out, axis=1, keepdims=True), 1e-12) if rotation else out


def _retarget(clip, nodes, order, joint_of, find):
    """A clip made on another file's skeleton, fitted to this one: (channels naming this file's nodes, note), or
    (None, note) when the clip can be taken as it is.

    Two skeletons with the same bone names can still hold their bones differently: each joint has its own axes
    (its joint orient), and a rotation copied between joints with different axes turns the wrong way. So the clip
    is read in world space against the pose both rigs share, the T-pose: for the clip's file that is every joint at
    zero rotation (animation files carry no bind pose, but rigs are built so that zero is the T-pose); for this file
    it is the bind pose. Each frame: world rotation of the source joint, times the inverse of its T-pose world
    rotation, applied to this skeleton's T-pose world rotation; then back to rotations local to this skeleton.
    Translations (hips, root motion) follow in world space, scaled by the ratio of the two skeletons' heights."""
    source = clip["skeleton"]
    memo = {}

    # which joint of this skeleton each source node is
    target_of = {}
    roots = [i for i, n in enumerate(source) if n["parent"] < 0]
    for index, node in enumerate(source):
        if node["zero"] is None:
            return None, None
        path, walker = [], index
        while walker >= 0 and not (walker in roots and source[walker]["name"] == ""):
            path.append(source[walker]["name"])
            walker = source[walker]["parent"]
        joint = find(path[::-1], memo) if path else None
        if joint is not None and joint not in target_of.values():
            target_of[index] = joint
    if not target_of:
        return None, None
    zero_local = _matrices([n["zero"] for n in source])
    same = True
    for index, joint in target_of.items():
        other = nodes[order[joint]].get("zero")
        if other is None:
            continue
        difference = zero_local[index].T @ _matrices(other)
        if numpy.degrees(numpy.arccos(numpy.clip((numpy.trace(difference) - 1) / 2, -1, 1))) > 2.0:
            same = False
            break
    if same:
        return None, None                                       # the same rig: local rotations fit as they are
    if any(not numpy.allclose(numpy.abs(nodes[n]["s"]), 1, atol=1e-3) for n in order):
        return None, "made on a differently built skeleton, and this one has scaled bones: taken as it is (poses may be wrong)"

    count = len(source)
    grid = numpy.arange(0, max(1, int(round(clip["duration"] * 30))) + 1) / 30.0
    frames = len(grid)
    animated = {c["node"]: c for c in clip["channels"] if c.get("node") is not None}
    # source: T-pose (zero rotations) and every frame, in world space
    zero_world, zero_position = numpy.zeros((count, 3, 3)), numpy.zeros((count, 3))
    world, position = numpy.zeros((count, frames, 3, 3)), numpy.zeros((count, frames, 3))
    moves = set()
    for index, node in enumerate(source):                       # parents come first in both files
        channel = animated.get(index, {})
        local = _matrices(_resample(*channel["r"], grid, True)) if "r" in channel else numpy.repeat(_matrices(node["r"])[None], frames, axis=0)
        offset = _resample(*channel["t"], grid, False) if "t" in channel else numpy.repeat(numpy.array(node["t"], dtype=float)[None], frames, axis=0)
        if "t" in channel and len(channel["t"][0]) > 1:
            moves.add(index)
        parent = node["parent"]
        if parent < 0:
            zero_world[index], zero_position[index] = zero_local[index], node["t"]
            world[index], position[index] = local, offset
        else:
            zero_world[index] = zero_world[parent] @ zero_local[index]
            zero_position[index] = zero_position[parent] + zero_world[parent] @ numpy.array(node["t"], dtype=float)
            world[index] = world[parent] @ local
            position[index] = position[parent] + numpy.einsum("fij,fj->fi", world[parent], offset)
    # this skeleton: its T-pose is its bind pose (what the skin was made in), else where the node stands
    joints = len(order)
    rest_world, rest_position = numpy.zeros((joints, 3, 3)), numpy.zeros((joints, 3))
    for j, node in enumerate(order):
        bind = nodes[node].get("inverseBind")
        matrix = numpy.linalg.inv(numpy.array(bind, dtype=float).reshape(4, 4).T) if bind is not None else numpy.array(nodes[node]["world"], dtype=float).reshape(4, 4).T
        rotation = matrix[:3, :3] / numpy.maximum(numpy.linalg.norm(matrix[:3, :3], axis=0, keepdims=True), 1e-12)
        rest_world[j], rest_position[j] = rotation, matrix[:3, 3]
    source_of = {joint: index for index, joint in target_of.items()}
    top_source = max(zero_position[i][1] for i in target_of)
    top_target = max(rest_position[j][1] for j in source_of)
    scale = top_target / top_source if top_source > 1e-6 else 1.0
    out_world, out_position = numpy.zeros((joints, frames, 3, 3)), numpy.zeros((joints, frames, 3))
    channels = []
    for j, node in enumerate(order):
        parent = joint_of.get(nodes[node]["parent"])
        parent_world = out_world[parent] if parent is not None else numpy.repeat(numpy.identity(3)[None], frames, axis=0)
        parent_position = out_position[parent] if parent is not None else numpy.zeros((frames, 3))
        parent_rest = rest_world[parent] if parent is not None else numpy.identity(3)
        parent_rest_position = rest_position[parent] if parent is not None else numpy.zeros(3)
        rest_offset = parent_rest.T @ (rest_position[j] - parent_rest_position)         # this joint in its parent, at the T-pose
        index = source_of.get(j)
        found = {"node": node}
        if index is None:
            out_world[j] = parent_world @ (parent_rest.T @ rest_world[j])               # holds its T-pose in its parent
            out_position[j] = parent_position + numpy.einsum("fij,j->fi", parent_world, rest_offset)
        else:
            out_world[j] = world[index] @ (zero_world[index].T @ rest_world[j])
            local = numpy.einsum("fji,fjk->fik", parent_world, out_world[j])
            found["r"] = (grid.astype("f4"), _quaternions(local).astype("f4"))
            if index in moves:
                out_position[j] = rest_position[j] + scale * (position[index] - zero_position[index])
                found["t"] = (grid.astype("f4"), numpy.einsum("fji,fj->fi", parent_world, out_position[j] - parent_position).astype("f4"))
            else:
                out_position[j] = parent_position + numpy.einsum("fij,j->fi", parent_world, rest_offset)
                found["t"] = (numpy.zeros(1, dtype="f4"), rest_offset[None].astype("f4"))
        if len(found) > 1:
            channels.append(found)
    return channels, None


class _Bin:
    """The binary chunk of a .glb being written, with its bufferViews and accessors."""

    def __init__(self):
        self.blob = bytearray()
        self.views = []
        self.accessors = []

    def add(self, array, kind, component, target=None, bounds=False):
        array = numpy.ascontiguousarray(array)
        self.blob.extend(b"\0" * (-len(self.blob) % 4))
        view = {"buffer": 0, "byteOffset": len(self.blob), "byteLength": array.nbytes}
        if target:
            view["target"] = target
        self.views.append(view)
        self.blob.extend(array.tobytes())
        accessor = {"bufferView": len(self.views) - 1, "componentType": component, "count": len(array), "type": kind}
        if bounds:
            flat = array.reshape(len(array), -1)
            accessor["min"] = [float(v) for v in flat.min(axis=0)]
            accessor["max"] = [float(v) for v in flat.max(axis=0)]
        self.accessors.append(accessor)
        return len(self.accessors) - 1


def build(meta, vertices, joints, weights, materials, part_materials, name, generator, clips, patterns=None, others=(), skeleton=None, attachments=()):
    """(document, buffers, images, warnings, details) for glb.pack.

    meta / vertices / joints / weights: what `fbx_extract --rig` gave (models._fbx_read). materials: glb.build's
    material dicts; part_materials: FBX material index -> index into `materials`. clips: from clips_of / clips_of_glb,
    the file's own first. patterns: mesh node names to keep (fnmatch), None = all. others: more skinned files made
    on the same skeleton whose meshes join this one (a character sold as separate body and outfit parts):
    [{"meta", "vertices", "materials": {FBX material index: index into `materials`}, "label"}]; their bones are found
    in this file's skeleton by name and place, and a bone this skeleton lacks hands its vertices to the bone above.
    skeleton: {"fold": [name patterns], "drop": [name patterns], "order": "file" | "name"}: bones to fold onto the
    bone above them (their vertices follow it: an outfit's own dangling bones), helper bones to leave out when no
    vertex hangs on them (IK targets), and whether joints are written in the file's order or by depth, then name (so
    that every character put together from parts of one rig has the same joints in the same order).
    attachments: rigid things that ride on one bone (a helmet on the head): [{"vertices": (n, 8) in the model's
    bind space, "bones": [names, the nearest wished first], "material": index or None, "label"}]."""
    warnings = []
    nodes = meta["nodes"]
    parts = meta["parts"]
    if patterns:
        wanted = [p.lower() for p in patterns]
        parts = [p for p in parts if any(fnmatch.fnmatchcase(p["node"].lower(), w) for w in wanted)]
        if not parts and meta["parts"]:
            raise RigError("no mesh matches %s; the file has: %s" % (", ".join(patterns), ", ".join(sorted({p["node"] for p in meta["parts"]})[:40])))
    # ---- which nodes are the skeleton: what the kept vertices use, the bones, what clips move; and their ancestors
    keep = set()
    for part in parts:
        span = slice(part["first"], part["first"] + part["count"])
        keep.update(int(j) for j in numpy.unique(joints[span][weights[span] > 0]))
    keep.update(i for i, node in enumerate(nodes) if node["bone"])
    # what the file's own takes move joins the skeleton too (a prop's animated node is not a "bone" in the file)
    keep.update(c["node"] for clip in clips if clip.get("own") for c in clip["channels"] if c.get("node") is not None and not nodes[c["node"]]["mesh"])
    for index in list(keep):
        parent = nodes[index]["parent"]
        while parent > 0:                                      # node 0 is the file's root: not a joint
            keep.add(parent)
            parent = nodes[parent]["parent"]
    keep.discard(0)
    skeleton = skeleton or {}
    fold_patterns = [str(p).lower() for p in skeleton.get("fold") or []]
    drop_patterns = [str(p).lower() for p in skeleton.get("drop") or []]
    matches = lambda index, patterns: any(fnmatch.fnmatchcase(nodes[index]["name"].lower(), p) for p in patterns)
    used = set()
    for part in parts:
        span = slice(part["first"], part["first"] + part["count"])
        used.update(int(j) for j in numpy.unique(joints[span][weights[span] > 0]))
    gone = {n for n in keep if matches(n, fold_patterns) or (matches(n, drop_patterns) and n not in used)}
    changed = True
    while changed:                                              # a bone stays when a bone below it stays
        changed = False
        for n in sorted(keep - gone):
            if nodes[n]["parent"] in gone:
                gone.discard(nodes[n]["parent"])
                changed = True
    kept_used = sorted(nodes[n]["name"] for n in keep - gone if matches(n, drop_patterns))
    if kept_used:
        warnings.append("bones matching %s kept because vertices or other bones hang on them: %s" % (", ".join(skeleton.get("drop")), ", ".join(kept_used[:6])))
    keep -= gone

    def depth(index):
        d = 0
        while nodes[index]["parent"] > 0:
            index = nodes[index]["parent"]
            d += 1
        return d
    # ufbx lists parents before children; by depth then name is parents-first too, and the same for every file of a rig
    order = sorted(keep, key=lambda n: (depth(n), nodes[n]["name"], n)) if skeleton.get("order") == "name" else sorted(keep)
    if not order:
        raise RigError("the file has no skeleton")
    joint_of = {node: j for j, node in enumerate(order)}
    for n in sorted(gone):                                      # what hung on a folded bone hangs on the bone above
        above = nodes[n]["parent"]
        while above > 0 and above not in joint_of:
            above = nodes[above]["parent"]
        joint_of[n] = joint_of.get(above, 0)
    folded = gone

    out = _Bin()
    gltf_nodes = []
    for node in order:
        source = nodes[node]
        entry = {"name": source["name"]}
        if not numpy.allclose(source["t"], 0, atol=1e-9):
            entry["translation"] = [float(v) for v in source["t"]]
        if not numpy.allclose(source["r"], [0, 0, 0, 1], atol=1e-9):
            entry["rotation"] = [float(v) for v in source["r"]]
        if not numpy.allclose(source["s"], 1, atol=1e-9):
            entry["scale"] = [float(v) for v in source["s"]]
        if source.get("zero") is not None:
            entry["extras"] = {"zero": [float(v) for v in source["zero"]]}
        children = [joint_of[c] for c in order if nodes[c]["parent"] == node]            # `order` holds kept bones only
        if children:
            entry["children"] = children
        gltf_nodes.append(entry)
    kept = set(order)
    roots = [joint_of[n] for n in order if nodes[n]["parent"] not in kept]
    scaled = [nodes[n]["name"] for n in order if not numpy.allclose(numpy.abs(nodes[n]["s"]), 1, atol=1e-3)]
    if scaled:
        warnings.append("bones with a scale in their rest pose (%s%s): check the result" % (", ".join(scaled[:4]), "..." if len(scaled) > 4 else ""))

    document = {"asset": {"version": "2.0", "generator": generator}, "scene": 0, "nodes": gltf_nodes}
    images = []
    details = {"joints": len(order), "clips": []}

    # ---- finding another file's bones in this skeleton (clips and parts made elsewhere): by name, and where a name repeats (or the other file's exporter made it unique: Finger_01_1,
    # "Finger_01 1", Finger_01.001) by the bone above it.
    named = {}
    for j, node in enumerate(order):
        named.setdefault(nodes[node]["name"], []).append(j)
    parent_joint = {j: joint_of.get(nodes[node]["parent"]) if nodes[node]["parent"] in kept else None for j, node in enumerate(order)}

    def find(path, memo):
        """The joint a clip's node path lands on, or None."""
        key = tuple(path)
        if key in memo:
            return memo[key]
        memo[key] = None
        if not path:
            return None
        name = path[-1]
        candidates = named.get(name)
        if not candidates:
            base = re.sub(r"[ _.]\d+$", "", name)
            candidates = named.get(base) if base != name else None
        if candidates and len(candidates) == 1:
            memo[key] = candidates[0]
        elif candidates:
            above = None
            for cut in range(len(path) - 1, 0, -1):             # the nearest node above that found its joint
                above = find(path[:cut], memo)
                if above is not None:
                    break
            for candidate in candidates:
                walker = parent_joint.get(candidate)
                while walker is not None and walker != above:
                    walker = parent_joint.get(walker)
                if walker == above and above is not None:
                    memo[key] = candidate
                    break
        return memo[key]

    # ---- the mesh: one primitive per material, vertices welded with their weights
    if parts or others or attachments:
        # when the skeleton comes from a file without a skin (an animation file with every bone of the rig), the
        # parts' skin clusters say where each bone stood when the meshes were bound
        borrowed = {}
        for other in others:
            memo = {}
            for index, node in enumerate(other["meta"]["nodes"]):
                if node.get("inverseBind") is None:
                    continue
                path, up = [], index
                while up > 0:
                    path.append(other["meta"]["nodes"][up]["name"])
                    up = other["meta"]["nodes"][up]["parent"]
                joint = find(path[::-1], memo)
                if joint is not None:
                    borrowed.setdefault(joint, node["inverseBind"])
        inverse = numpy.zeros((len(order), 16), dtype="f4")
        for j, node in enumerate(order):
            source = nodes[node]
            matrix = source.get("inverseBind")
            if matrix is None:                                  # no skin cluster of this file names it
                matrix = borrowed.get(j)                        # ... but a part's does: the bind pose is the part's
            if matrix is None:                                  # nobody's: bound where it stands
                matrix = numpy.linalg.inv(numpy.array(source["world"], dtype=float).reshape(4, 4).T).T.ravel()
            inverse[j] = matrix
        groups = {}
        for part in parts:
            span = slice(part["first"], part["first"] + part["count"] - part["count"] % 3)
            local = numpy.vectorize(lambda n: joint_of.get(int(n), 0), otypes=[float])(joints[span])
            local[weights[span] <= 0] = 0
            groups.setdefault(part_materials.get(part["material"]), []).append(
                numpy.concatenate([vertices[span], local, weights[span]], axis=1))
        for other in others:
            theirs = other["meta"]["nodes"]
            memo, lost = {}, set()

            def joint_for(index):
                """This skeleton's joint for a node of the other file: its own, else the nearest one above it."""
                walker = index
                while walker > 0:
                    path, up = [], walker
                    while up > 0:
                        path.append(theirs[up]["name"])
                        up = theirs[up]["parent"]
                    found = find(path[::-1], memo)
                    if found is not None:
                        return found
                    if not any(fnmatch.fnmatchcase(theirs[walker]["name"].lower(), p) for p in fold_patterns + drop_patterns):
                        lost.add(theirs[walker]["name"])
                    walker = theirs[walker]["parent"]
                return 0
            used = set()                                        # only the bones the other file's vertices hang on matter
            for part in other["meta"]["parts"]:
                span = slice(part["first"], part["first"] + part["count"])
                used.update(int(j) for j in numpy.unique(other["meta"]["joints"][span][other["meta"]["weights"][span] > 0]))
            table = numpy.zeros(len(theirs))
            for index in used:
                table[index] = joint_for(index)
            for part in other["meta"]["parts"]:
                span = slice(part["first"], part["first"] + part["count"] - part["count"] % 3)
                local = table[other["meta"]["joints"][span]]
                local[other["meta"]["weights"][span] <= 0] = 0
                groups.setdefault(other["materials"].get(part["material"]), []).append(
                    numpy.concatenate([other["vertices"][span], local, other["meta"]["weights"][span]], axis=1))
            if lost:
                warnings.append("%s: %d bone%s not in this skeleton (%s%s): their vertices follow the bone above"
                                % (other["label"], len(lost), "" if len(lost) == 1 else "s", ", ".join(sorted(lost)[:4]), "..." if len(lost) > 4 else ""))
        for attachment in attachments:
            joint = next((named[b][0] for b in attachment["bones"] if b in named), None)
            if joint is None:
                warnings.append("%s: none of the bones it hangs on (%s) is in the skeleton: bound to the root" % (attachment["label"], ", ".join(attachment["bones"][:3])))
                joint = 0
            rows = len(attachment["vertices"]) - len(attachment["vertices"]) % 3
            skin = numpy.zeros((rows, 8))
            skin[:, 0], skin[:, 4] = joint, 1.0
            groups.setdefault(attachment["material"], []).append(numpy.concatenate([attachment["vertices"][:rows], skin], axis=1))
        primitives = []
        for material, chunks in groups.items():
            soup = numpy.concatenate(chunks).astype("f4")
            welded, indices = numpy.unique(soup, axis=0, return_inverse=True)
            indices = indices.ravel()
            attributes = {
                "POSITION": out.add(welded[:, 0:3], "VEC3", 5126, 34962, bounds=True),
                "NORMAL": out.add(welded[:, 3:6], "VEC3", 5126, 34962),
                "TEXCOORD_0": out.add(welded[:, 6:8], "VEC2", 5126, 34962),
                "JOINTS_0": out.add(welded[:, 8:12].astype("<u2"), "VEC4", 5123, 34962),
                "WEIGHTS_0": out.add(welded[:, 12:16], "VEC4", 5126, 34962)}
            wide = len(welded) > 65535
            primitive = {"attributes": attributes,
                         "indices": out.add(indices.astype("<u4" if wide else "<u2"), "SCALAR", 5125 if wide else 5123, 34963)}
            if material is not None:
                primitive["material"] = material
            primitives.append(primitive)
        document["meshes"] = [{"name": name, "primitives": primitives}]
        document["skins"] = [{"name": name, "joints": list(range(len(order))),
                              "inverseBindMatrices": out.add(inverse, "MAT4", 5126)}]
        if len(roots) == 1:
            document["skins"][0]["skeleton"] = roots[0]
        gltf_nodes.append({"name": name, "mesh": 0, "skin": 0})
        roots = roots + [len(gltf_nodes) - 1]

        if materials:
            # glb.build knows how a material dict becomes a glTF material; a dummy triangle is the price of asking it
            dressed, _, images = glb.build([{"positions": [0, 0, 0, 1, 0, 0, 0, 1, 0], "indices": [0, 1, 2]}], materials, generator)
            for key in ("materials", "images", "textures", "samplers", "extensionsUsed"):
                if key in dressed:
                    document[key] = dressed[key]
    document["scenes"] = [{"nodes": roots}]

    animations, seen = [], set()
    for clip in clips:
        samplers, channels, unknown, memo, taken = [], [], 0, {}, set()
        if not clip.get("own") and clip.get("skeleton"):
            fitted, note = _retarget(clip, nodes, order, joint_of, find)
            if note:
                warnings.append("clip '%s': %s" % (clip["name"], note))
            if fitted is not None:
                clip = dict(clip, channels=fitted, own=True)     # its channels now name this skeleton's nodes
        for found in clip["channels"]:
            joint = (joint_of.get(found["node"]) if found["node"] not in folded else None) if clip.get("own") else find(found["path"], memo)
            if joint is None or joint in taken:
                unknown += 1
                continue
            taken.add(joint)
            for key, path in (("t", "translation"), ("r", "rotation"), ("s", "scale")):
                if key not in found:
                    continue
                times, values = found[key]
                if key == "r":                                  # unit quaternions, neighbours on the same side
                    values = values / numpy.maximum(numpy.linalg.norm(values, axis=1, keepdims=True), 1e-12)
                    flips = numpy.sign(numpy.sum(values[1:] * values[:-1], axis=1))
                    flips[flips == 0] = 1
                    values[1:] *= numpy.cumprod(flips)[:, None]
                samplers.append({"input": out.add(times.astype("f4"), "SCALAR", 5126, bounds=True),
                                 "output": out.add(values.astype("f4"), "VEC4" if key == "r" else "VEC3", 5126),
                                 "interpolation": "LINEAR"})
                channels.append({"sampler": len(samplers) - 1, "target": {"node": joint, "path": path}})
        if not channels:
            warnings.append("clip '%s' moves no bone of this skeleton: left out" % clip["name"])
            continue
        if unknown:
            warnings.append("clip '%s': %d animated node%s not in this skeleton, ignored" % (clip["name"], unknown, "" if unknown == 1 else "s"))
        unique, n = clip["name"], 2
        while unique in seen:
            unique = "%s %d" % (clip["name"], n)
            n += 1
        seen.add(unique)
        animations.append({"name": unique, "samplers": samplers, "channels": channels})
        details["clips"].append({"name": unique, "seconds": round(clip["duration"], 3), "channels": len(channels)})
    if animations:
        document["animations"] = animations
    document["bufferViews"] = out.views
    document["accessors"] = out.accessors
    document["buffers"] = [{"byteLength": len(out.blob)}]
    return document, [bytes(out.blob)], images, warnings, details
