# writes skytest/scene.json: a stand-in for the harvest layout (dunes, the crawler, figures and the truck as boxes)
# with the camera and environment of LOOK.md
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import json, math
pitch=3.2
cam={"position":[0,1.35,0],"target":[0,1.35+math.tan(math.radians(pitch))*10,-10],"fov":40,"near":0.1,"far":4000}
env={"sky_top":[0.05,0.80,0.80],"sky_horizon":[1.0,0.75,0.45],"sky_ground":[0.70,0.22,0.08],
 "sun":{"direction":[-0.68,-0.69,0.25],"color":[1.0,0.78,0.55],"intensity":3.8,"size":0.6,"shadows":True},
 "ambient":[0.42,0.24,0.20],"fog":{"color":[1.0,0.55,0.28],"density":0.0},
 "shadows":{"distance":60,"bias":0.05,"normalBias":0.04,"softness":1.5,"strength":1.0},
 "exposure":1.0,"bloom":{"enabled":True,"intensity":0.12,"threshold":1.0,"knee":0.5}}
mats=[{"name":"sand","color":[0.36,0.045,0.028,1],"roughness":0.95},{"name":"hull","color":[0.75,0.42,0.26,1],"roughness":0.8},
      {"name":"dark","color":[0.07,0.06,0.06,1],"roughness":0.6},{"name":"red","color":[0.50,0.05,0.04,1],"roughness":0.7},
      {"name":"suit","color":[0.30,0.14,0.09,1],"roughness":0.8},{"name":"rock","color":[0.45,0.2,0.12,1],"roughness":0.9}]
meshes=[{"name":"ground","primitive":"plane","size":[8000,8000]},{"name":"box","primitive":"box","size":[1,1,1]},
        {"name":"ball","primitive":"sphere","radius":0.5,"segments":10},{"name":"pill","primitive":"capsule","radius":0.28,"height":1.8}]
E_=[{"id":1,"name":"Ground","mesh":"ground","material":"sand"}]
def add(mesh,mat,pos,scale=(1,1,1),rot=None):
    e={"id":len(E_)+1,"mesh":mesh,"material":mat,"position":list(pos),"scale":list(scale)}
    if rot: e["rotation"]=rot
    E_.append(e)
def yaw(d): a=math.radians(d)/2; return [0,round(math.sin(a),5),0,round(math.cos(a),5)]
add("box","hull",(-2.5,3.6,-23),(12.5,4.6,7),yaw(-8)); add("box","hull",(-0.5,6.6,-23),(3.2,2.2,3),yaw(-8)); add("box","dark",(-2.5,0.8,-23),(12,1.6,6.5),yaw(-8))
for k in range(6): add("box","hull",(-5+1.3*k,0.8,-18.5),(0.25,1.7,1.4),[0.2588,0,0,0.9659])
add("box","red",(-3.5,1.2,-7.0),(1.1,2.4,0.9)); add("pill","suit",(-2.0,0.9,-7.7)); add("pill","suit",(-0.36,0.7,-10.5),(1,0.75,1)); add("pill","hull",(4.0,0.95,-15.0),(1,1.05,1)); add("ball","suit",(3.6,0.4,-8.5),(0.9,0.8,0.9))
add("box","dark",(32,2.5,-70),(9,4.8,5),yaw(12)); add("box","rock",(21,2.2,-58),(5,5,4),yaw(30)); add("box","rock",(4.6,2.5,-34),(0.9,6,0.9),yaw(20))
add("ball","sand",(-60,-93,-90),(200,200,200)); add("ball","sand",(-20,-296.5,-60),(600,600,600))
json.dump({"schema":1,"camera":cam,"environment":env,"materials":mats,"meshes":meshes,"entities":E_},open(AGPU+'/examples/frontier/out/harvest/skytest/scene.json','w'),indent=1)
