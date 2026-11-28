# writes skytest/scene.json: a stand-in for the compound (walls, tower, huts, crates, near rocks as boxes) with the
# camera and environment of LOOK.md / environment.json
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import json, math
D=AGPU+'/examples/frontier/out/compound/'
p=math.radians(-28.5); pos=[0,14.0,0]
cam={"position":pos,"target":[0,14.0+10*math.sin(p),-10*math.cos(p)],"fov":40,"near":0.1,"far":4000}
env=json.load(open(D+'environment.json'))['environment']
mats=[{"name":"dirt","color":[0.56,0.16,0.075,1],"roughness":0.95},{"name":"wall","color":[0.62,0.42,0.27,1],"roughness":0.9},
      {"name":"orange","color":[0.85,0.22,0.03,1],"roughness":0.7},{"name":"yellow","color":[0.85,0.55,0.08,1],"roughness":0.7},
      {"name":"cream","color":[0.70,0.62,0.50,1],"roughness":0.8},{"name":"rock","color":[0.55,0.13,0.07,1],"roughness":0.9}]
meshes=[{"name":"ground","primitive":"plane","size":[8000,8000]},{"name":"box","primitive":"box","size":[1,1,1]}]
E_=[{"id":1,"name":"Ground","mesh":"ground","material":"dirt","castShadows":False}]
def add(mat,pos,scale,shadow=True):
    e={"id":len(E_)+1,"mesh":"box","material":mat,"position":list(pos),"scale":list(scale)}
    if not shadow: e["castShadows"]=False
    E_.append(e)
zn,zf,xw,hw=-13.6,-35.5,14.0,2.4
add("wall",(0,hw/2,zf-0.4),(2*xw,hw,0.8)); add("wall",(0,hw/2,zn+0.4),(2*xw,hw,0.8)); add("wall",(-xw-0.4,hw/2,(zn+zf)/2),(0.8,hw,zf-zn)); add("wall",(xw+0.4,hw/2,(zn+zf)/2),(0.8,hw,zf-zn))
add("yellow",(-11.5,4,-33),(3.5,8,3.5)); add("cream",(2.5,2,-33.5),(8,4,4)); add("cream",(0,0.5,-24.5),(8,1,6.5))
add("orange",(-12,1.3,-19),(3.2,2.6,4.5)); add("orange",(11.5,1.3,-22),(3.2,2.6,4.5)); add("orange",(-9,1.1,-27),(3.4,2.2,2.2))
for (x,z) in [(-6,-20.5),(-4.6,-20),(-5.5,-21.8),(6,-17.5),(7.4,-17.2),(6.6,-18.8),(7.5,-27),(9,-26.5)]: add("cream",(x,0.6,z),(1.3,1.2,1.3))
add("cream",(10.5,1.5,-16),(0.2,3,0.2)); add("cream",(-10.5,1.5,-16),(0.2,3,0.2))
add("rock",(-30,6,-46),(18,12,14),False); add("rock",(-27,2.5,-30),(10,5,9),False); add("rock",(33,7,-44),(16,14,14),False); add("rock",(-15,1.2,-9.5),(9,2.4,5),False); add("rock",(17,1.2,-9.5),(8,2.4,5),False)
json.dump({"schema":1,"camera":cam,"environment":env,"materials":mats,"meshes":meshes,"entities":E_},open(D+'skytest/scene.json','w'),indent=1)
