# a rough placement of the harvest models (a loading test and the source of the offsets in the manifest; not the layout)
import json, math, sys, os
def qy(deg): a=math.radians(deg)/2; return [0,math.sin(a),0,math.cos(a)]
def roty(p,deg):
    a=math.radians(deg); return [p[0]*math.cos(a)+p[2]*math.sin(a), p[1], -p[0]*math.sin(a)+p[2]*math.cos(a)]
H="../../../harvest/models/"; F="../../../models/"; O="../../../outpost/models/"; G="../../../harvest/ground/"
sc={"schema":1,"camera":{"position":[0,1.5,16],"target":[0.5,3.2,0],"fov":50,"near":0.1,"far":3000},
 "environment":{"sky_top":[0.25,0.75,0.8],"sky_horizon":[0.98,0.8,0.6],"sun":{"direction":[-0.55,-0.5,-0.35],"color":[1,0.88,0.72],"intensity":3},"ambient":[0.55,0.38,0.3],
   "fog":{"color":[0.98,0.62,0.42],"density":0.006},"shadows":{"distance":150}},
 "materials":[{"name":"sand","color":[0.75,0.16,0.07,1],"roughness":0.95}],
 "meshes":[{"name":"field","obj":G+"dunes_field.obj"}],"entities":[{"id":1,"mesh":"field","material":"sand"}]}
used={}
def add(path,pos,yaw=0,s=1,parent=None,**kw):
    if not os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)),path)): print("missing",path); return (pos,yaw)
    key="obj" if path.endswith(".obj") else "gltf"
    if path not in used: used[path]="m%d"%len(used); sc["meshes"].append({"name":used[path],key:path})
    if parent:
        pp,py=parent; pos=[a+b for a,b in zip(pp,roty(pos,py))]; yaw+=py
    e={"id":len(sc["entities"])+1,"name":path.split("/")[-1],"mesh":used[path],"position":pos,"rotation":qy(yaw),"scale":[s,s,s]}; e.update(kw); sc["entities"].append(e)
    return (pos,yaw)
cr=add(H+"SM_Veh_Harvester_01_Alt01C.glb",[0.5,0,-9],25)
add(G+"dune_ridge_b.obj",[2,0,9],8,material="sand"); add(G+"dune_ridge_a.obj",[-9,0,6],-15,material="sand")
add(H+"CHR_Mech_Carrier.glb",[-7.6,0,6.2],150,1.35)
add(H+"CHR_Scout_Rock.glb",[-5.2,0,6.6],20)
add(H+"CHR_Digger_Shovel.glb",[-0.2,0,5.0],-60)
add(H+"CHR_Robot_Blower.glb",[5.2,0,2.5],10)
add(H+"CHR_Alien_Crouch.glb",[7.0,0,7.0],-50)
add(H+"SM_Veh_Transport_02_Alt05B.glb",[22,0,-16],-110)
add(F+"SM_Prop_Weather_Balloon_Base_01.glb",[16,24,-40]); add(F+"SM_Prop_Weather_Balloon_01.glb",[16,24,-40])
add(F+"SM_Env_Rock_Pillar_05.glb",[12,-2,-40],0,0.35)
add(F+"SM_Env_Cliff_Flat_02.glb",[20,-0.5,-26],30,1.4); add(F+"SM_Env_Cliff_Flat_05.glb",[30,-1,-30],80,1.6)
add(F+"SM_Env_Sand_Rock_02.glb",[1.5,0,6.2],0,0.8)
add(F+"SM_Env_MountainRange_01.glb",[110,-3,-260],0,14); add(F+"SM_Env_MountainRange_03.glb",[-150,-3,-300],40,12)
if len(sys.argv)>1: sc["camera"]=json.loads(sys.argv[1])
json.dump(sc,open("scene.json","w"),indent=1); json.dump({"info":{"name":"harvest hero test"},"sgpu":{"scene":"scene.json"}},open("project.json","w"))
