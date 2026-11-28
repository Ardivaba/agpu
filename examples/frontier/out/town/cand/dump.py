import bpy,sys,os
P=os.path.expanduser("~/Downloads/POLYGON_Sci_Fi_Frontier_SourceFiles_v1/FBX/")
for n in sys.argv[sys.argv.index("--")+1:]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=P+n+".fbx")
    for o in bpy.context.scene.objects:
        bb=[o.matrix_world@__import__('mathutils').Vector(c) for c in o.bound_box] if o.type=="MESH" else []
        mn=[round(min(v[i] for v in bb),2) for i in range(3)] if bb else None; mx=[round(max(v[i] for v in bb),2) for i in range(3)] if bb else None
        print("OBJ",n,o.name,o.type,"parent",o.parent.name if o.parent else None,"loc",[round(v,2) for v in o.matrix_world.translation],"rot",[round(v,2) for v in o.matrix_world.to_euler()],mn,mx)
