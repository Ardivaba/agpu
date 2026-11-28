# Writes the rigged, animated fixture of the model importer with Blender (4.1), our own content (CC0):
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --python tests/make_rig_fixture.py
#
#   fixture/worm.fbx       a 1.5 m square column ("Worm", 28 vertices) skinned to three bones in a chain
#                          (Base, Mid, Tip) with smooth weights, and two takes: Wave (1 s) and Bend (0.5 s)
#   fixture/worm_nod.fbx   the same armature without the mesh, one take: Nod. An "animation-only" FBX, the way
#                          asset packs ship clips apart from the character
#
# Blender writes what packs in the wild contain: binary FBX 7.4, centimetre units with a scale on the armature,
# +Z-up authoring converted on export, bones along their local +Y.
import math
import os
import sys

import bmesh
import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "Editor", "python", "common-importers", "fixture")


def build(with_mesh):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 30
    armature = bpy.data.armatures.new("Rig")
    rig = bpy.data.objects.new("Rig", armature)
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    parent = None
    for index, name in enumerate(("Base", "Mid", "Tip")):
        bone = armature.edit_bones.new(name)
        bone.head = (0, 0, index * 0.5)
        bone.tail = (0, 0, index * 0.5 + 0.5)
        if parent:
            bone.parent = parent
            bone.use_connect = True
        parent = bone
    bpy.ops.object.mode_set(mode="OBJECT")
    if with_mesh:
        mesh = bpy.data.meshes.new("Worm")
        bm = bmesh.new()
        rings = [[bm.verts.new((x * 0.1, y * 0.1, z * 0.25)) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))] for z in range(7)]
        for lower, upper in zip(rings, rings[1:]):
            for i in range(4):
                bm.faces.new((lower[i], lower[(i + 1) % 4], upper[(i + 1) % 4], upper[i]))
        bm.faces.new(reversed(rings[0]))
        bm.faces.new(rings[-1])
        uv = bm.loops.layers.uv.new("UVMap")
        for face in bm.faces:
            for loop in face.loops:
                loop[uv].uv = ((loop.vert.co.x + loop.vert.co.y) * 2.5 + 0.5, loop.vert.co.z / 1.5)
        bm.to_mesh(mesh)
        bm.free()
        worm = bpy.data.objects.new("Worm", mesh)
        scene.collection.objects.link(worm)
        material = bpy.data.materials.new("Skin")
        material.diffuse_color = (0.9, 0.35, 0.3, 1)
        mesh.materials.append(material)
        groups = [worm.vertex_groups.new(name=name) for name in ("Base", "Mid", "Tip")]
        for vertex in mesh.vertices:
            along = vertex.co.z / 0.5 - 0.5                      # 0 at the middle of Base, 1 of Mid, 2 of Tip
            for index, group in enumerate(groups):
                weight = max(0.0, 1.0 - abs(along - index))
                if index == 0 and along < 0 or index == 2 and along > 2:
                    weight = 1.0
                if weight > 0:
                    group.add([vertex.index], weight, "REPLACE")
        worm.parent = rig
        worm.modifiers.new("Armature", "ARMATURE").object = rig

    def action(name, frames, keys):
        made = bpy.data.actions.new(name)
        rig.animation_data_create()
        rig.animation_data.action = made
        for bone, axis, values in keys:
            pose = rig.pose.bones[bone]
            pose.rotation_mode = "XYZ"
            for step, degrees in enumerate(values):
                pose.rotation_euler = (0, 0, 0)
                pose.rotation_euler[axis] = math.radians(degrees)
                pose.keyframe_insert("rotation_euler", index=axis, frame=1 + step * frames // (len(values) - 1))
            pose.rotation_euler = (0, 0, 0)
        made.use_fake_user = True
        return made

    if with_mesh:
        action("Wave", 30, [("Mid", 0, [0, 40, -40, 0]), ("Tip", 0, [0, -30, 30, 0])])
        action("Bend", 15, [("Mid", 2, [0, 45]), ("Tip", 2, [0, 45])])
        scene.frame_end = 31
    else:
        action("Nod", 20, [("Tip", 0, [0, 70, 0])])
        scene.frame_end = 21
    bpy.ops.export_scene.fbx(filepath=os.path.join(OUT, "worm.fbx" if with_mesh else "worm_nod.fbx"),
                             object_types={"ARMATURE", "MESH"} if with_mesh else {"ARMATURE"},
                             add_leaf_bones=False, bake_anim=True, bake_anim_use_all_actions=True,
                             bake_anim_use_nla_strips=False, bake_anim_simplify_factor=0.0, path_mode="STRIP")


build(True)
build(False)
