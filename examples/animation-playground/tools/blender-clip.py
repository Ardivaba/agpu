# blender-clip.py: animation FBXs as glbs (tools/build-assets.mjs runs it; the same recipe as examples/synty/tools).
#
#   blender -b --python blender-clip.py -- <out dir> <a.fbx> [<b.fbx> ...]
#
# Synty's animation packs hold one clip per FBX on the Sidekick armature. Each is written as <out dir>/<name>.glb:
# the armature and the clip sampled on every frame, no mesh. Leaf ("_end") bones are dropped.
import bpy, sys, os

argv = sys.argv[sys.argv.index("--") + 1:]
out = argv[0]
os.makedirs(out, exist_ok=True)
for src in argv[1:]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=src, ignore_leaf_bones=True, automatic_bone_orientation=False)
    for o in [o for o in bpy.data.objects if o.type == 'MESH']:
        bpy.data.objects.remove(o, do_unlink=True)
    name = os.path.splitext(os.path.basename(src))[0]
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, name + ".glb"), export_format='GLB', export_animations=True, export_skins=True,
                              export_force_sampling=True, export_frame_step=1, export_optimize_animation_size=False, export_yup=True)
    print("CLIP " + name)
