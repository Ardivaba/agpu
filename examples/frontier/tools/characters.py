# Posed characters of the POLYGON Sci-Fi Frontier pack as static GLB files.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --python examples/frontier/tools/characters.py -- \
#       --out DIR --figures FILE [--pack DIR] [figure ...]
#
# Reads a figures file (tools/harvest/figures.json) and writes DIR/<figure>.glb with the same conventions as the
# static models (it imports convert.py, next to it, for the materials, the GLB patching and the texture copies):
# meters, +Y up, the figure faces +Z, the body's lowest point is on the ground (y = 0), one node, external textures.
# The figures are merged into DIR/models.json.
#
# A figure in figures.json:
#   "fbx":    the rigged file (PolygonSciFiFrontier_Characters, _BRCharacters, _MiniCharacters)
#   "body":   the mesh of that file to keep (a list keeps several: a robot and its rigged arm)
#   "atlas":  colourway of the body (01_A when absent); an attachment can have its own
#   "attach": [ { "fbx": "SM_Chr_Attach_Hat_01", "bone": "Head", "offset": [x, y, z], "rot": [[axis, deg], ...], "scale": s, "atlas": ".." } ]
#             The pack authors an attachment around the origin of the bone it hangs on, axes as the character's in the
#             T-pose, so it is moved to the bone's head, bound to that bone alone and posed with it. offset / rot adjust
#             it first, in the figure's space (meters; x = the figure's left, y = up, z = forward, as in the GLB).
#             "material": a slot name of convert.py instead of the pack's (Triplanar_Sand_Orange_01 for ore),
#             "suffix": a tint suffix of convert.SKINS added to its material ("_HairDark": the pack's hair is white).
#   "pose":   { bone: [[axis, degrees], ...] }  rotations about the figure's axes ("x" left, "y" up, "z" forward, as in
#             the GLB), applied in order about the bone's joint, relative to the T-pose and to the parent bone: a bone's
#             entry means the same whatever its parents do. Positive angles are right-handed about the axis.
#             A bone name may be a pattern ("*Finger_0?_L": every finger joint of the left hand). ["s", k] scales the
#             bone and what hangs on it (a larger head).
#   "move":   { bone: [x, y, z] } translation of a bone in the figure's space (meters): Hips to squat or lean.
#   "slim":   [ { "mesh", "axis": [y, z], "from": x0, "full": x1, "factor": k } ] thins (k < 1) or thickens a T-pose arm about
#             its axis, growing from |x| = x0 to full effect at x1 (and with "until", "fade": back to none between them);  "recolor": [ { "mesh", "from", "to", "atlas" | "material" } ] gives the
#             faces whose centre has from <= |x| < to (and ymin <= height < ymax) another colourway
#   "atlases": { mesh: atlas } when the body meshes differ;  an attachment may be { "box": [x, y, z], "material": "Flat_Green" }
#   "skin":   suffix of the skin material: "_Skin" (default), "_SkinGrey", "_SkinBrown" (convert.SKINS)
#   "what", "ref": texts for the manifest.

import bpy, sys, os, json, math
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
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
    for axis, deg in steps:
        if axis != "s": m = Matrix.Rotation(math.radians(deg), 3, AXIS[axis]) @ m   # ["s", k] is a bone's scale (pose only)
    return m

def reshape(meshes, f, A):
    """"slim" and "recolor" of a figure: edits of the body meshes in the T-pose, in the figure's space (meters)"""
    Ai = A.inverted()
    for r in f.get("slim", []):      # thinner limbs: scale about an axis along X (the arms of the T-pose)
        y0, z0 = r["axis"]           # the axis: height y and forward z
        for o in meshes:
            if o.name != r["mesh"]: continue
            for v in o.data.vertices:
                w = A @ v.co                                   # Blender world: x, -z forward, y up -> (x, z_fwd = -w.y, y_up = w.z)
                t = max(0.0, min(1.0, (abs(w.x) - r["from"]) / max(1e-6, r["full"] - r["from"])))
                if "until" in r:   # the effect fades out again between |x| = until and fade (a bulge: a bigger shoulder pod)
                    t *= 1.0 - max(0.0, min(1.0, (abs(w.x) - r["until"]) / max(1e-6, r["fade"] - r["until"])))
                k = 1.0 + (r["factor"] - 1.0) * t
                w.z = y0 + (w.z - y0) * k; w.y = -z0 + (w.y + z0) * k
                v.co = Ai @ w
    for r in f.get("recolor", []):   # faces whose centre has from <= |x| < to get another atlas (or a Flat_ material)
        for o in meshes:
            if o.name != r["mesh"]: continue
            me = o.data
            mat = C.material(r["material"] if "material" in r else "PolygonSciFiFrontier_" + r["atlas"])
            me.materials.append(mat); k = len(me.materials) - 1
            for poly in me.polygons:
                c = A @ poly.center
                if r.get("from", 0.0) <= abs(c.x) < r.get("to", 1e9) and r.get("ymin", -1e9) <= c.z < r.get("ymax", 1e9): poly.material_index = k

_mask = None
def skin_split(meshes, suffix="_Skin"):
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
                    me.materials.append(C.material(me.materials[poly.material_index].name + suffix)); skin = len(me.materials) - 1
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
        atlas = f.get("atlases", {}).get(o.name, f.get("atlas", "01_A"))   # "atlases": { mesh: atlas } for a body in two colourways
        for ms in o.material_slots: ms.material = C.material("PolygonSciFiFrontier_" + atlas)
        meshes.append(o)
    if len(meshes) != len(keep): raise RuntimeError("%s: body meshes %s not all in %s" % (name, keep, f["fbx"]))
    skin_split(meshes, f.get("skin", "_Skin"))
    nbody = len(meshes)
    reshape(meshes, f, arm.matrix_world.copy())
    A = arm.matrix_world.copy()
    A3 = A.to_3x3().normalized()
    # attachments: static meshes, moved to their bone and bound to it
    for a in f.get("attach", []):
        before = set(bpy.context.scene.objects)
        if "box" in a:   # a plain box [x, y, z] m (figure axes) with a Flat_ material of convert.py: a colour accent
            bpy.ops.mesh.primitive_cube_add(size=1.0)
            b = bpy.context.view_layer.objects.active
            b.scale = (a["box"][0], a["box"][2], a["box"][1])
            b.data.materials.append(C.material(a["material"]))
            new = []
            bpy.ops.object.select_all(action="DESELECT"); b.select_set(True)
        else:
            bpy.ops.import_scene.fbx(filepath=os.path.join(C.PACK, "FBX", a["fbx"] + ".fbx"))
            new = [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"]
            b = new[0]
        slots_of = C.MATLIST.get(a.get("fbx", ""), {})
        if new: bpy.ops.object.select_all(action="DESELECT")
        for o in new:
            slots = slots_of.get(o.name, [])
            o.data = o.data.copy()
            for k, ms in enumerate(o.material_slots):
                slot = slots[k] if k < len(slots) else "PolygonSciFiFrontier_01_A"
                atlas = a.get("atlas", f.get("atlas"))
                if atlas and slot == "PolygonSciFiFrontier_01_A": slot = "PolygonSciFiFrontier_" + atlas
                ms.material = C.material(a.get("material", slot) + a.get("suffix", ""))
            o.select_set(True)
        bpy.context.view_layer.objects.active = b
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        if len(new) > 1: bpy.ops.object.join()
        o = bpy.context.view_layer.objects.active
        C.triplanar(o.data)   # rocks and ore: top / side split and box UVs, as the static models
        bone = arm.data.bones[a["bone"]]
        head = A @ bone.head_local
        sc = a.get("scale", 1.0)   # a number, or [x, y, z] in the figure's axes (a squashed bin)
        sc = [sc, sc, sc] if isinstance(sc, (int, float)) else sc
        R = rotation(a.get("rot", [])).to_4x4() @ Matrix.Diagonal((sc[0], sc[2], sc[1], 1.0))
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
        for axis, k in steps:
            if axis == "s": pb.scale = (k, k, k)
    bpy.context.view_layer.update()
    for bname, v in f.get("move", {}).items():
        pb = arm.pose.bones[bname]
        d = A3.inverted() @ to_blender(v) / A.to_scale()[0]   # armature units
        # along the bone's parent-space axes: undo the parent's posed rotation and the bone's rest rotation
        par = pb.parent.matrix.to_3x3() if pb.parent else Matrix.Identity(3)
        rest_local = (pb.parent.bone.matrix_local.to_3x3().inverted() @ pb.bone.matrix_local.to_3x3()) if pb.parent else pb.bone.matrix_local.to_3x3()
        pb.location = rest_local.inverted() @ (par.inverted() @ d)
    bpy.context.view_layer.update()
    # where the feet ended up (the ankle joints), for whoever places the figure on uneven ground
    feet = {}
    for side in ("L", "R"):
        pb = arm.pose.bones.get("Ankle_" + side) or arm.pose.bones.get("foot_" + side.lower())
        if pb: feet[side] = A @ pb.head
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
    # the ground is under the BODY's lowest point: a shovel blade or a gun may reach below it
    body_low = min(v.co.z for b in meshes[:nbody] for v in b.data.vertices)
    if len(meshes) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name; o.data.name = name
    me = o.data
    z = 0.0
    if f.get("ground", True):
        z = body_low
        for v in me.vertices: v.co.z -= z
    for other in list(bpy.context.scene.objects):
        if other != o: bpy.data.objects.remove(other)
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True)
    info = C.export(o, name, f["fbx"], None, None, Vector((0, 0, 0)), f.get("atlas"))
    info["figure"] = {k: f[k] for k in ("body", "attach", "what", "ref", "scale_note") if k in f}
    # ankles in the GLB's axes (x left, y up, z forward); the soles are on y = 0 under them
    info["feet"] = {k: [round(p.x, 3), round(p.z - z, 3), round(-p.y, 3)] for k, p in feet.items()}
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
