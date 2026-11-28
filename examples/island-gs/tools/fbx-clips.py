# blender -b --python examples/island-gs/tools/fbx-clips.py -- <inDir> <outDir>
# Every animation FBX of a folder (the citizen's 310, FBX 7.7 with the skeleton and one take each) to a glb with that
# one animation on the skeleton's bone names (no mesh): metres, Y up, as the glTF exporter writes it.
import bpy, os, sys

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
in_dir, out_dir = argv[0], argv[1]
os.makedirs(out_dir, exist_ok=True)
files = sorted(f for f in os.listdir(in_dir) if f.lower().endswith('.fbx'))
done, failed = 0, []
for f in files:
    name = os.path.splitext(f)[0].replace('Citizen@', '')
    out = os.path.join(out_dir, name + '.glb')
    if os.path.exists(out):
        done += 1
        continue
    bpy.ops.wm.read_factory_settings(use_empty=True)
    try:
        bpy.ops.import_scene.fbx(filepath=os.path.join(in_dir, f), automatic_bone_orientation=False, use_anim=True, ignore_leaf_bones=False)
        # one action per file: name it after the file so the glb's animation carries the clip name
        for ob in bpy.data.objects:
            if ob.animation_data and ob.animation_data.action:
                ob.animation_data.action.name = name
        bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_animations=True, export_skins=True,
                                  export_apply=False, export_materials='NONE', export_yup=True,
                                  export_force_sampling=True, export_frame_range=False, export_anim_single_armature=True,
                                  export_nla_strips=False, export_optimize_animation_size=False)
        done += 1
    except Exception as e:
        failed.append(f + ': ' + str(e)[:120])
print('clips: %d written, %d failed' % (done, len(failed)))
for x in failed[:10]:
    print('  ' + x)
