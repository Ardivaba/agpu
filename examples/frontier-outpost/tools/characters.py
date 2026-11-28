# Posed characters of the POLYGON Sci-Fi Frontier pack as static GLB files.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --python examples/frontier-outpost/tools/characters.py -- \
#       [--out DIR] [--figures FILE] [--pack DIR] [figure ...]
#
# Reads tools/figures.json (next to this script) and writes ../models/<figure>.glb with the same conventions as the
# static models (it imports ../../frontier/tools/convert.py for the materials, the GLB patching and the texture copies):
# meters, +Y up, the figure faces +Z, its lowest point is on the ground (y = 0), one node, external textures.
# The figures are merged into ../models/models.json.
#
# A figure in figures.json:
#   "fbx":    the rigged file (PolygonSciFiFrontier_Characters, _BRCharacters, _MiniCharacters)
#   "body":   the mesh of that file to keep (a list keeps several: a robot and its rigged arm)
#   "atlas":  colourway of the body (01_A when absent); an attachment can have its own
#   "attach": [ { "fbx": "SM_Chr_Attach_Hat_01", "bone": "Head", "offset": [x, y, z], "rot": [[axis, deg], ...], "scale": s, "atlas": ".." } ]
#             The pack authors an attachment around the origin of the bone it hangs on, axes as the character's in the
#             T-pose, so it is moved to the bone's head, bound to that bone alone and posed with it. offset / rot adjust
#             it first, in the figure's space (meters; x = the figure's left, y = up, z = forward, as in the GLB).
#   "pose":   { bone: [[axis, degrees], ...] }  rotations about the figure's axes ("x" left, "y" up, "z" forward, as in
#             the GLB), applied in order about the bone's joint, relative to the T-pose and to the parent bone: a bone's
#             entry means the same whatever its parents do. Positive angles are right-handed about the axis.
#             A bone name may be a pattern ("*Finger_0?_L": every finger joint of the left hand).
#   "move":   { bone: [x, y, z] } translation of a bone in the figure's space (meters): Hips to squat or lean.
#   "what", "ref": texts for the manifest.

import bpy, sys, os, json, math
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.normpath(os.path.join(HERE, "..", "..", "frontier", "tools")))
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if "--" not in sys.argv: sys.argv.append("--")
if "--out" not in argv: sys.argv += ["--out", os.path.normpath(os.path.join(HERE, "..", "models"))]
FIGURES = os.path.join(HERE, "figures.json")
if "--figures" in argv:
    k = sys.argv.index("--figures"); FIGURES = sys.argv[k + 1]; del sys.argv[k:k + 2]
import convert as C

# GLB axes (x left, y up, z forward) -> Blender world (x, -z... ): glTF (x, y, z) = Blender (x, z, -y)
def to_blender(v): return Vector((v[0], -v[2], v[1]))
AXIS = {"x": Vector((1, 0, 0)), "y": Vector((0, 0, 1)), "z": Vector((0, -1, 0))}

def rotation(steps):
    m = Matrix.Identity(3)
    for axis, deg in steps: m = Matrix.Rotation(math.radians(deg), 3, AXIS[axis]) @ m
    return m

_mask = None
def skin_split(meshes):
    """faces whose UVs are in the pack's skin mask get a second material (same atlas, tinted by convert.SKIN)"""
    global _mask
    if _mask is None:
        _mask = C.read_pixels(os.path.join(C.PACK, "Textures", "Misc", "PolygonSciFiFrontier_01_SkinMask.png"))[..., 0]
    h, w = _mask.shape
    for o in meshes:
        me = o.data
        uv = me.uv_layers[0].data
        skin = None
        for poly in me.polygons:
            u = sum(uv[l].uv[0] for l in poly.loop_indices) / poly.loop_total
            v = sum(uv[l].uv[1] for l in poly.loop_indices) / poly.loop_total
            if _mask[min(h - 1, max(0, int((1.0 - v % 1.0) * h))), min(w - 1, max(0, int((u % 1.0) * w)))] > 127:
                if skin is None:
                    me.materials.append(C.material(me.materials[poly.material_index].name + "_Skin")); skin = len(me.materials) - 1
                poly.material_index = skin

def build(name, f):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=os.path.join(C.PACK, "FBX", f["fbx"] + ".fbx"))
    arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    arm.animation_data_clear()
    keep = f["body"] if isinstance(f["body"], list) else [f["body"]]
    meshes = []
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH": continue
        if o.name not in keep: bpy.data.objects.remove(o); continue
        o.data = o.data.copy()
        for ms in o.material_slots: ms.material = C.material("PolygonSciFiFrontier_" + f.get("atlas", "01_A"))
        meshes.append(o)
    if len(meshes) != len(keep): raise RuntimeError("%s: body meshes %s not all in %s" % (name, keep, f["fbx"]))
    skin_split(meshes)
    A = arm.matrix_world.copy()
    A3 = A.to_3x3().normalized()
    # attachments: static meshes, moved to their bone and bound to it
    for a in f.get("attach", []):
        before = set(bpy.context.scene.objects)
        bpy.ops.import_scene.fbx(filepath=os.path.join(C.PACK, "FBX", a["fbx"] + ".fbx"))
        new = [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"]
        slots_of = C.MATLIST.get(a["fbx"], {})
        bpy.ops.object.select_all(action="DESELECT")
        for o in new:
            slots = slots_of.get(o.name, [])
            o.data = o.data.copy()
            for k, ms in enumerate(o.material_slots):
                slot = slots[k] if k < len(slots) else "PolygonSciFiFrontier_01_A"
                atlas = a.get("atlas", f.get("atlas"))
                if atlas and slot == "PolygonSciFiFrontier_01_A": slot = "PolygonSciFiFrontier_" + atlas
                ms.material = C.material(slot)
            o.select_set(True)
        bpy.context.view_layer.objects.active = new[0]
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        if len(new) > 1: bpy.ops.object.join()
        o = bpy.context.view_layer.objects.active
        bone = arm.data.bones[a["bone"]]
        head = A @ bone.head_local
        R = rotation(a.get("rot", [])).to_4x4() @ Matrix.Scale(a.get("scale", 1.0), 4)
        o.data.transform(Matrix.Translation(head + to_blender(a.get("offset", [0, 0, 0]))) @ R)
        # into the armature's space, bound to the one bone
        o.data.transform(A.inverted())
        o.parent = arm
        o.matrix_parent_inverse = Matrix.Identity(4)
        o.matrix_basis = Matrix.Identity(4)
        g = o.vertex_groups.new(name=a["bone"])
        g.add(range(len(o.data.vertices)), 1.0, "REPLACE")
        mod = o.modifiers.new("Armature", "ARMATURE"); mod.object = arm
        meshes.append(o)
        for other in [x for x in bpy.context.scene.objects if x not in before and x != o]: bpy.data.objects.remove(other)
    # the pose
    import fnmatch
    posed = []
    for key, steps in f.get("pose", {}).items():   # a key may be a pattern: "*Finger_0?_L" curls every finger joint
        hits = [b.name for b in arm.pose.bones if fnmatch.fnmatchcase(b.name, key)]
        if not hits: raise RuntimeError("%s: no bone matches '%s'" % (name, key))
        posed += [(h, steps) for h in hits]
    for bname, steps in posed:
        pb = arm.pose.bones[bname]
        D = A3.inverted() @ rotation(steps) @ A3          # the rotation in the armature's space
        Rb = pb.bone.matrix_local.to_3x3()
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (Rb.inverted() @ D @ Rb).to_quaternion()
    bpy.context.view_layer.update()
    for bname, v in f.get("move", {}).items():
        pb = arm.pose.bones[bname]
        d = A3.inverted() @ to_blender(v) / A.to_scale()[0]   # armature units
        # along the bone's parent-space axes: undo the parent's posed rotation and the bone's rest rotation
        par = pb.parent.matrix.to_3x3() if pb.parent else Matrix.Identity(3)
        rest_local = (pb.parent.bone.matrix_local.to_3x3().inverted() @ pb.bone.matrix_local.to_3x3()) if pb.parent else pb.bone.matrix_local.to_3x3()
        pb.location = rest_local.inverted() @ (par.inverted() @ d)
    bpy.context.view_layer.update()
    for o in meshes:
        bpy.context.view_layer.objects.active = o
        for mod in list(o.modifiers):
            if mod.type == "ARMATURE": bpy.ops.object.modifier_apply(modifier=mod.name)
            else: o.modifiers.remove(mod)
        while len(o.data.uv_layers) > 1: o.data.uv_layers.remove(o.data.uv_layers[-1])
        while o.data.color_attributes: o.data.color_attributes.remove(o.data.color_attributes[0])
        o.vertex_groups.clear()
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(meshes) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name; o.data.name = name
    me = o.data
    if f.get("ground", True):
        z = min(v.co.z for v in me.vertices)
        for v in me.vertices: v.co.z -= z
    for other in list(bpy.context.scene.objects):
        if other != o: bpy.data.objects.remove(other)
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True)
    info = C.export(o, name, f["fbx"], None, None, Vector((0, 0, 0)), f.get("atlas"))
    info["figure"] = {k: f[k] for k in ("body", "attach", "what", "ref") if k in f}
    return info

def main():
    figures = json.load(open(FIGURES))
    names = [a for a in C.only if a in figures] or [n for n in figures if not n.startswith("_")]
    os.makedirs(C.OUT, exist_ok=True)
    index_path = os.path.join(C.OUT, "models.json")
    doc = json.load(open(index_path)) if os.path.exists(index_path) else {
        "pack": "POLYGON Sci-Fi Frontier (Synty Studios), source files v1", "units": "meters, +Y up (glTF)",
        "emissiveStrength": C.EMISSIVE, "triplanarTile": C.TRIPLANAR_TILE, "models": []}
    index = {m["name"]: m for m in doc["models"]}
    for n in names:
        try:
            index[n] = build(n, figures[n]); print("OK", n, index[n]["size"], index[n]["materials"])
        except Exception as e:
            import traceback; traceback.print_exc(); print("FAILED", n, e)
    C.copy_textures()
    doc["models"] = [index[k] for k in sorted(index)]
    json.dump(doc, open(index_path, "w"), indent=1)

main()
