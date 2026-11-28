# a rough placement of this scene's models (a loading test and a check of how figures and vehicles fit; not the layout)
import json, math, sys
def qy(deg): a=math.radians(deg)/2; return [0,math.sin(a),0,math.cos(a)]
def roty(p,deg):
    a=math.radians(deg); return [p[0]*math.cos(a)+p[2]*math.sin(a), p[1], -p[0]*math.sin(a)+p[2]*math.cos(a)]
O="../../models/"; F="../../../frontier/models/"
sc={"schema":1,"camera":{"position":[0,1.7,15],"target":[0.5,1.6,0],"fov":42,"near":0.1,"far":3000},
 "environment":{"sky_top":[0.25,0.75,0.8],"sky_horizon":[0.98,0.8,0.6],"sun":{"direction":[0.55,-0.5,-0.45],"color":[1,0.88,0.72],"intensity":3},"ambient":[0.55,0.38,0.3],
   "fog":{"color":[0.98,0.66,0.45],"density":0.004},"shadows":{"distance":150}},
 "materials":[{"name":"ground","color":[0.6,0.2,0.08,1],"roughness":0.95},
   {"name":"grass_red","texture":F+"textures/Grass_01.png","color":[0.45,0.08,0.05,1],"alphaTest":True,"twoSided":True}],
 "meshes":[{"name":"ground","primitive":"plane","size":[3000,3000]}],"entities":[{"id":1,"mesh":"ground","material":"ground"}]}
used={}
def add(path,pos,yaw=0,s=1,parent=None,**kw):
    """parent = (position, yaw): pos / yaw are then in that model's space"""
    if path not in used: used[path]="m%d"%len(used); sc["meshes"].append({"name":used[path],"gltf":path})
    if parent:
        pp,py=parent; pos=[a+b for a,b in zip(pp,roty(pos,py))]; yaw+=py
    e={"id":len(sc["entities"])+1,"name":path.split("/")[-1],"mesh":used[path],"position":pos,"rotation":qy(yaw),"scale":[s,s,s]}; e.update(kw); sc["entities"].append(e)
    return (pos,yaw)
trike=add(O+"SM_Veh_Bike_01_Alt03B.glb",[-4.2,0,3.5],-62)
add(O+"CHR_Rider_Trike.glb",[0.25,0,-2.75],8,parent=trike)
hover=add(O+"SM_Veh_Bike_02_Alt05B.glb",[4.2,0,0.5],78)
add(O+"CHR_Drifter_Lean.glb",[-0.6,0,-1.05],-105,parent=hover)
add(O+"CHR_Robot_Gunner.glb",[13.5,0,-3],-100,1.5)
add(O+"CHR_Robot_Walker.glb",[6,0,-16],-40,1.5)
truck=add(O+"SM_Veh_Transport_01_Alt03A.glb",[-17,0,-22],25)
add(O+"SM_Prop_Container_01_Alt03A.glb",[0,1.3,-0.75],0,parent=truck)
add(O+"CHR_Hand_Standing.glb",[-11.5,0,-19],175)
rig=add(F+"SM_Prop_Irrigator_01.glb",[20,0,-14],-90)          # tower at the right end, boom to the left
add(O+"SM_Prop_Irrigator_Extension_01.glb",[0,0,4.63],0,parent=rig)   # the extension continues the boom
add(F+"SM_Prop_Irrigator_02.glb",[-2,0,-45],-90)
add(O+"SM_Prop_Drone_04.glb",[-9,9,-30],30)
add(F+"SM_Env_PlantBulb_02_Orange.glb",[-9.5,-0.25,7],40,1.0)
add(F+"SM_Prop_Windmill_01_Alt04C.glb",[2,0,-70],10)
add(F+"SM_Env_Plant_Teeth_02_Red.glb",[10,0,2.5]); add(F+"SM_Env_Plant_Teeth_01.glb",[12.5,0,4])
add(F+"SM_Env_Grass_Clump_03.glb",[8,0,4],0,2,material="grass_red",castShadows=False)
add(F+"SM_Env_MountainRange_01.glb",[40,-3,-330],0,12)
if len(sys.argv)>1: sc["camera"]=json.loads(sys.argv[1])
json.dump(sc,open("scene.json","w"),indent=1); json.dump({"info":{"name":"outpost hero test"},"sgpu":{"scene":"scene.json"}},open("project.json","w"))
