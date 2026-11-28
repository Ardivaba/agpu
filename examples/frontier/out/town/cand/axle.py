import bpy,os
from mathutils import Vector
P=os.path.expanduser("~/Downloads/POLYGON_Sci_Fi_Frontier_SourceFiles_v1/FBX/")
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=P+"SM_Prop_Crane_01.fbx")
for o in bpy.context.scene.objects:
    vs=[o.matrix_world@v.co for v in o.data.vertices]
    if o.name.endswith("Arm_01"):
        ax=[v for v in vs if abs(v.x)>0.8]
        print("AXLE y(up)",min(v.z for v in ax),max(v.z for v in ax),"z",min(-v.y for v in ax),max(-v.y for v in ax))
    if o.name.endswith("Arm_03"):
        top=[v for v in vs if v.z>6.9]
        print("HEAD x",min(v.x for v in top),max(v.x for v in top),"z",min(-v.y for v in top),max(-v.y for v in top),"y",min(v.z for v in top),max(v.z for v in top))
    print("PART",o.name,"z(glb)",min(-v.y for v in vs),max(-v.y for v in vs),"y",min(v.z for v in vs),max(v.z for v in vs))
