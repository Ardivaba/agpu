# blender-character.py: one skinned body of a Synty character FBX as a glb (tools/synty-character.mjs runs it).
#
#   blender -b --python blender-character.py -- <characters.fbx> <out.glb> <meshName>
#   blender -b --python blender-character.py -- <characters.fbx> --list
#
# The FBX holds one armature and many skinned bodies; the export keeps the armature and the named body alone, in a glb
# with the skin (joints, inverse bind matrices), positions, normals, uvs and weights, no animation and no images (the
# palette texture is wired by the node tool). Leaf ("_end") bones are dropped so every body shares the same rig.
import bpy, sys

argv = sys.argv[sys.argv.index("--") + 1:]
src = argv[0]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src, ignore_leaf_bones=True, automatic_bone_orientation=False)
if argv[1] == "--list":
    for o in bpy.data.objects:
        if o.type == 'MESH':
            print("MESH " + o.name + " verts=" + str(len(o.data.vertices)) + " materials=" + ",".join(m.name for m in o.data.materials if m))
    arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
    print("ARMATURE " + arm.name + " bones=" + str(len(arm.data.bones)))
    sys.exit(0)
out, name = argv[1], argv[2]
arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
keep = [o for o in bpy.data.objects if o.type == 'MESH' and o.name == name]
if not keep:
    raise SystemExit("no mesh named " + name)
for o in list(bpy.data.objects):
    if o.type == 'MESH' and o not in keep:
        bpy.data.objects.remove(o, do_unlink=True)
for o in bpy.data.objects:
    o.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_animations=False, export_skins=True,
                          export_yup=True, export_apply=True, export_materials='EXPORT', export_image_format='NONE')
