"""A Unity prefab (.prefab) as a plan for ONE model: which meshes of which model files stand where, wearing which
materials. The plan is carried out by `import-common` (its `assemble` for static prefabs, its FBX importer with the
skeleton for a skinned one); this file only reads Unity's YAML and does the coordinate work.

What is read: GameObjects and their Transforms (the whole hierarchy), MeshFilter + MeshRenderer pairs,
SkinnedMeshRenderers, LODGroups (only the first level is kept), prefab instances of model files and of other prefabs
of the package (with their position and material overrides), inactive objects and disabled renderers (left out).

What is not: scripts (MonoBehaviour), colliders, lights, particle systems, animators, Unity's built-in meshes
(cube, sphere...), meshes stored as Unity `.asset` files, and overrides other than transform and materials.
In a skinned prefab the static pieces are the character's rigid attachments: each names the objects above it, i.e. the
bone it hangs on.

Coordinates. Unity is left-handed, +Y up; the engine is right-handed, +Y up. Unity's FBX importer mirrors X when it
loads a model, so with S = diag(-1, 1, 1): a mesh vertex in Unity is S * (file scale * raw FBX vertex), and a point
placed by a Unity transform chain W lands, in the engine, at S * W * S * (file scale * raw vertex). The plan's matrix
for a mesh node is therefore S * W * S (the file scale is applied by `assemble`, times the .meta's globalScale).
"""
import math

import unity_yaml

MODEL_FORMATS = {"fbx", "obj", "dae", "blend", "3ds", "ply", "stl"}
IDENTITY = [[1.0, 0, 0, 0], [0, 1.0, 0, 0], [0, 0, 1.0, 0], [0, 0, 0, 1.0]]


def multiply(a, b):
    return [[sum(a[r][k] * b[k][c] for k in range(4)) for c in range(4)] for r in range(4)]


def trs(position, rotation, scale):
    """The 4 x 4 matrix (rows) of a Unity transform's local position, rotation (quaternion) and scale."""
    x, y, z, w = rotation
    n = math.sqrt(x * x + y * y + z * z + w * w) or 1.0
    x, y, z, w = x / n, y / n, z / n, w / n
    r = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
         [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
         [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
    return [[r[i][0] * scale[0], r[i][1] * scale[1], r[i][2] * scale[2], position[i]] for i in range(3)] + [[0, 0, 0, 1.0]]


def to_engine(matrix):
    """S * M * S with S = diag(-1, 1, 1): a Unity (left-handed) matrix as a right-handed one; column-major list of 16."""
    flipped = [[matrix[r][c] * (-1 if (r == 0) != (c == 0) and r < 3 or (r == 0) != (c == 0) and c < 3 else 1) for c in range(4)] for r in range(4)]
    return [flipped[r][c] for c in range(4) for r in range(4)]


def vec(value, keys, default):
    if not isinstance(value, dict):
        return list(default)
    return [float(value.get(k, d)) for k, d in zip(keys, default)]


def mesh_names(meta):
    """{file id: mesh name} from a model's .meta: `fileIDToRecycleName` (Unity up to 2018) or
    `internalIDToNameTable` (2019+, when the model was first imported by an older Unity)."""
    importer = meta.get("ModelImporter") if isinstance(meta, dict) else None
    names = {}
    if not isinstance(importer, dict):
        return names
    for key, value in (importer.get("fileIDToRecycleName") or {}).items():
        try:
            names[int(key)] = str(value)
        except (TypeError, ValueError):
            pass
    for entry in importer.get("internalIDToNameTable") or []:
        try:
            first = entry["first"]
            names[int(next(iter(first.values())))] = str(entry["second"])
        except (KeyError, TypeError, ValueError, StopIteration):
            pass
    return names


def global_scale(meta):
    importer = meta.get("ModelImporter") if isinstance(meta, dict) else None
    meshes = importer.get("meshes") if isinstance(importer, dict) else None
    try:
        return float(meshes.get("globalScale", 1.0)) if isinstance(meshes, dict) else 1.0
    except (TypeError, ValueError):
        return 1.0


def plan(text, lookup, parent=None, depth=0, warnings=None):
    """{"pieces": [{guid, node, matrix (16, column-major, right-handed), materials: [guid or None], scale, above: [names]}],
        "skinned": [{guid, node, materials: [guid or None]}], "warnings": [...]}

    `lookup(guid)` -> {"format", "name", "meta": parsed .meta or {}, "text": YAML text for a nested prefab} or None
    when the asset is not available."""
    warnings = [] if warnings is None else warnings
    out = {"pieces": [], "skinned": [], "warnings": warnings}
    objects = unity_yaml.load(text)
    by_id = {o.file_id: o for o in objects}
    parent = parent or IDENTITY

    transforms = {o.file_id: o for o in objects if o.kind in ("Transform", "RectTransform")}
    of_object = {unity_yaml.file_id(t.data.get("m_GameObject")): t for t in transforms.values()}
    worlds = {}

    def world(transform_id, guard=0):
        if transform_id not in worlds:
            transform = transforms.get(transform_id)
            if transform is None or guard > 256:
                return parent
            local = trs(vec(transform.data.get("m_LocalPosition"), "xyz", (0, 0, 0)),
                        vec(transform.data.get("m_LocalRotation"), "xyzw", (0, 0, 0, 1)),
                        vec(transform.data.get("m_LocalScale"), "xyz", (1, 1, 1)))
            father = unity_yaml.file_id(transform.data.get("m_Father"))
            worlds[transform_id] = multiply(world(father, guard + 1) if father in transforms else parent, local)
        return worlds[transform_id]

    def active(object_id, guard=0):
        """An object draws only when it and every ancestor are active."""
        game_object = by_id.get(object_id)
        if game_object is None:
            return True
        if int(game_object.data.get("m_IsActive", 1) or 0) == 0:
            return False
        transform = of_object.get(object_id)
        father = unity_yaml.file_id(transform.data.get("m_Father")) if transform else 0
        if father in transforms and guard < 256:
            return active(unity_yaml.file_id(transforms[father].data.get("m_GameObject")), guard + 1)
        return True

    # renderers of LOD levels after the first are other versions of the same thing
    lower = set()
    for group in (o for o in objects if o.kind == "LODGroup"):
        for level in (group.data.get("m_LODs") or [])[1:]:
            for entry in (level or {}).get("renderers") or []:
                lower.add(unity_yaml.file_id((entry or {}).get("renderer")))

    filters = {unity_yaml.file_id(o.data.get("m_GameObject")): o for o in objects if o.kind == "MeshFilter"}
    skipped = {"builtin": 0, "asset": 0, "missing": 0}

    def materials_of(renderer):
        return [unity_yaml.guid(m) for m in renderer.data.get("m_Materials") or []]

    def mesh_of(reference, object_name):
        """(guid, mesh node name) of a mesh reference into a model file, or None with the reason counted."""
        guid = unity_yaml.guid(reference)
        if guid is None:
            return None
        info = lookup(guid)
        if guid.startswith("0000000000000000") or info is None:
            skipped["builtin" if guid.startswith("0000000000000000") else "missing"] += 1
            return None
        if info["format"] not in MODEL_FORMATS:
            skipped["asset"] += 1
            return None
        names = mesh_names(info.get("meta") or {})
        return guid, names.get(unity_yaml.file_id(reference)) or object_name, global_scale(info.get("meta") or {})

    for renderer in objects:
        if renderer.kind not in ("MeshRenderer", "SkinnedMeshRenderer") or renderer.file_id in lower:
            continue
        object_id = unity_yaml.file_id(renderer.data.get("m_GameObject"))
        if int(renderer.data.get("m_Enabled", 1) or 0) == 0 or not active(object_id):
            continue
        game_object = by_id.get(object_id)
        object_name = str(game_object.data.get("m_Name", "")) if game_object else ""
        if renderer.kind == "MeshRenderer":
            mesh_filter = filters.get(object_id)
            found = mesh_of(mesh_filter.data.get("m_Mesh"), object_name) if mesh_filter else None
            if found:
                transform = of_object.get(object_id)
                # the objects above it, nearest first: in a character these are its bones (a helmet hangs on Head)
                above, walker = [], transform
                while walker is not None and len(above) < 64:
                    walker = transforms.get(unity_yaml.file_id(walker.data.get("m_Father")))
                    owner = by_id.get(unity_yaml.file_id(walker.data.get("m_GameObject"))) if walker is not None else None
                    if owner is not None:
                        above.append(str(owner.data.get("m_Name", "")))
                out["pieces"].append({"guid": found[0], "node": found[1], "scale": found[2],
                                      "matrix": to_engine(world(transform.file_id) if transform else parent),
                                      "materials": materials_of(renderer), "above": above})
        else:
            found = mesh_of(renderer.data.get("m_Mesh"), object_name)
            if found:
                out["skinned"].append({"guid": found[0], "node": found[1], "materials": materials_of(renderer)})

    # instances of model files and of other prefabs
    for instance in (o for o in objects if o.kind == "PrefabInstance"):
        modification = instance.data.get("m_Modification") or {}
        source = unity_yaml.guid(instance.data.get("m_SourcePrefab"))
        info = lookup(source) if source else None
        if info is None:
            skipped["missing"] += 1
            continue
        position, rotation, scale, overrides, root_target = [0, 0, 0], [0, 0, 0, 1], [1, 1, 1], {}, None
        for change in modification.get("m_Modifications") or []:
            path = str((change or {}).get("propertyPath", ""))
            target = unity_yaml.file_id(change.get("target"))
            head, _, axis = path.partition(".")
            try:
                if head in ("m_LocalPosition", "m_LocalRotation", "m_LocalScale") and axis in "xyzw" and axis:
                    if root_target is None:
                        root_target = target                 # the instance's root is the first transform it moves
                    if target == root_target:
                        {"m_LocalPosition": position, "m_LocalRotation": rotation, "m_LocalScale": scale}[head]["xyzw".index(axis)] = float(change.get("value", 0))
                elif path.startswith("m_Materials.Array.data["):
                    overrides[int(path[len("m_Materials.Array.data["):-1])] = unity_yaml.guid(change.get("objectReference"))
            except (TypeError, ValueError):
                continue
        above = unity_yaml.file_id(modification.get("m_TransformParent"))
        matrix = multiply(world(above) if above in transforms else parent, trs(position, rotation, scale))
        if info["format"] in MODEL_FORMATS:
            slots = [overrides.get(i) for i in range(max(overrides) + 1)] if overrides else []
            if (info.get("meta") or {}).get("ModelImporter", {}).get("animationType", 0) in (2, 3) and False:
                pass
            out["pieces"].append({"guid": source, "node": None, "scale": 1.0, "matrix": to_engine(matrix), "materials": slots})
        elif info["format"] == "unity.prefab" and info.get("text") and depth < 8:
            nested = plan(info["text"], lookup, matrix, depth + 1, warnings)
            out["pieces"] += nested["pieces"]
            out["skinned"] += nested["skinned"]
        else:
            skipped["missing"] += 1

    if skipped["builtin"]:
        warnings.append("%d renderer%s of Unity's built-in meshes (cube, sphere...) left out" % (skipped["builtin"], "" if skipped["builtin"] == 1 else "s"))
    if skipped["asset"]:
        warnings.append("%d mesh%s stored as Unity .asset files left out (only meshes of model files are read)" % (skipped["asset"], "" if skipped["asset"] == 1 else "es"))
    if skipped["missing"]:
        warnings.append("%d reference%s to assets that are not in the package left out" % (skipped["missing"], "" if skipped["missing"] == 1 else "s"))
    if depth == 0:
        kinds = {}
        for found in objects:
            if found.kind in ("MonoBehaviour", "BoxCollider", "MeshCollider", "SphereCollider", "CapsuleCollider", "Light", "ParticleSystem",
                              "Animator", "Rigidbody", "AudioSource", "Animation"):
                kinds[found.kind] = kinds.get(found.kind, 0) + 1
        if kinds:
            warnings.append("not converted: " + ", ".join("%d %s" % (n, k) for k, n in sorted(kinds.items())))
    return out
