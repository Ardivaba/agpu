# the yard roughly assembled from the pack's pieces (a loading test, not the layout)
import json, math
def qy(deg): a=math.radians(deg)/2; return [0,math.sin(a),0,math.cos(a)]
C="../../../compound/models/"; F="../../../models/"
sc={"schema":1,"camera":{"position":[0,26,44],"target":[0,0,2],"fov":38,"near":0.5,"far":3000},
 "environment":{"sky_top":[0.3,0.7,0.8],"sky_horizon":[0.9,0.75,0.6],"sun":{"direction":[0.5,-0.7,-0.4],"color":[1,0.95,0.85],"intensity":3},"ambient":[0.5,0.42,0.38],"shadows":{"distance":200}},
 "materials":[{"name":"dirt","color":[0.55,0.17,0.08,1],"roughness":0.95}],
 "meshes":[{"name":"ground","primitive":"plane","size":[2000,2000]}],"entities":[{"id":1,"mesh":"ground","material":"dirt"}]}
used={}
def add(path,pos,yaw=0,s=1):
    if path not in used: used[path]="m%d"%len(used); sc["meshes"].append({"name":used[path],"gltf":path})
    s=s if isinstance(s,list) else [s,s,s]
    sc["entities"].append({"id":len(sc["entities"])+1,"mesh":used[path],"position":pos,"rotation":qy(yaw),"scale":s})
W=1.6; hx,hz=25,17.5
for z,gates in ((-hz,(-10,10)),(hz,(0,))):
    x=-hx
    while x<hx:
        if any(abs(x+2.5-g)<2.6 for g in gates): add(C+"SM_Bld_Wall_Arch_01.glb",[x+2.5,0,z],0,[W,W,2.5*W])
        else: add(C+"SM_Bld_Wall_02.glb",[x+2.5,0,z],0,W)
        add(C+"SM_Bld_Wall_End_01_Plaster.glb",[x,0,z],0,W); x+=5
    add(C+"SM_Bld_Wall_End_01_Plaster.glb",[hx,0,z],0,W)
for x in (-hx,hx):
    z=-hz+2.5
    while z<hz: add(C+"SM_Bld_Wall_02.glb",[x,0,z],90,W); add(C+"SM_Bld_Wall_End_01_Plaster.glb",[x,0,z+2.5],0,W); z+=5
add(C+"SM_Bld_Tower_02_Alt03B_Yellow.glb",[-17,0,-10],0,0.5); add(C+"SM_Bld_Charging_Station_01_Alt01B.glb",[2,0,-11],0,0.75)
add(F+"SM_Bld_Pad_01.glb",[0,0,2],0,0.9); add(C+"SM_Bld_Pad_01_Insert_01.glb",[0,0,2],0,0.9)
add(C+"SM_Veh_Transport_02_Alt03A.glb",[-17,0,0],70,0.8); add(C+"SM_Bld_Tent_02.glb",[-21,0,9],0); add(C+"SM_Bld_Tent_02.glb",[20,0,3],-20)
for cx,cz in ((-11,9),(11,-3),(10,10)):
    add(C+"SM_Prop_Container_01_XTop.glb",[cx-1.5,0,cz-1],90,0.6); add(C+"SM_Prop_Container_01_XTop.glb",[cx-1.5,0.65,cz-1],90,0.6)
    add(C+"SM_Prop_Container_04.glb",[cx+0.3,0,cz+1.2],0,0.6); add(C+"SM_Prop_Container_07_Alt01B.glb",[cx+2.2,0,cz+0.6],90,0.6)
for x,z in ((-8,-15),(13,-15),(-18,14),(20,14),(-13,13)): add(F+"SM_Prop_Spot_Light_01.glb",[x,0,z],0 if z<0 else 180,1.5)
for i in range(5):
    add(F+"SM_Prop_Power_Pole_01.glb",[-24+i*12,0,-19.5])
    if i<4: add(C+"SM_Prop_Cable_1%d.glb"%(2+i),[-18+i*12,8.2,-19.5])
add(C+"SM_Env_Cliff_Flat_03.glb",[-24,0,-26],0,2.5); add(C+"SM_Env_Cliff_Flat_05.glb",[27,0,-27],40,2.5); add(C+"SM_Env_Cliff_02.glb",[-45,-8,-40],0,1.5); add(C+"SM_Env_Cliff_04.glb",[50,-8,-45],30,1.5)
add(F+"SM_Env_PlantNubs_02.glb",[-10,0,22],0,2.5); add(F+"SM_Env_PlantNubs_01.glb",[18,0,21],0,2.5); add(F+"SM_Env_Sand_Rock_01.glb",[4,0,14])
json.dump(sc,open("scene.json","w")); json.dump({"info":{"name":"compound hero test"},"sgpu":{"scene":"scene.json"}},open("project.json","w"))
