# writes out/test/scene.json: a throwaway stand-in for the outpost layout (flats, dunes, mountains, three rigs, a
# drone, a hauler, riders and bikes as boxes) with the environment and camera LOOK.md recommends
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../.."))   # the repository root
import json, math, random
random.seed(5)
pitch=1.04
cam={"position":[0,1.95,0],"target":[0,1.95+math.tan(math.radians(pitch))*10,-10],"fov":40,"near":0.1,"far":4000}
def nrm(v):
    l=math.sqrt(sum(c*c for c in v)); return [round(c/l,4) for c in v]
env={
 "sky_top":[0.10,0.85,0.82],"sky_horizon":[1.0,0.72,0.40],"sky_ground":[0.70,0.28,0.10],
 "sun":{"direction":nrm([0.66,-0.67,0.33]),"color":[1.0,0.80,0.58],"intensity":3.6,"size":0.6,"shadows":True},
 "ambient":[0.50,0.30,0.24],
 "fog":{"color":[1.0,0.60,0.30],"density":0.0},
 "shadows":{"distance":70,"bias":0.05,"normalBias":0.04,"softness":2.0,"strength":1.0},
 "exposure":1.0,
 "bloom":{"enabled":True,"intensity":0.10,"threshold":1.0,"knee":0.5}}
mats=[{"name":"sand","color":[0.66,0.135,0.035,1],"roughness":0.95},
      {"name":"redsand","color":[0.33,0.035,0.02,1],"roughness":0.95},
      {"name":"grass","color":[0.42,0.26,0.05,1],"roughness":0.95},
      {"name":"rock","color":[0.62,0.26,0.12,1],"roughness":0.9},
      {"name":"rust","color":[0.55,0.10,0.06,1],"roughness":0.7},
      {"name":"dark","color":[0.06,0.05,0.05,1],"roughness":0.6},
      {"name":"coat","color":[0.30,0.07,0.05,1],"roughness":0.8},
      {"name":"metal","color":[0.45,0.30,0.22,1],"roughness":0.6}]
meshes=[{"name":"ground","primitive":"plane","size":[8000,8000]},
        {"name":"patch","primitive":"plane","size":[1,1]},
        {"name":"box","primitive":"box","size":[1,1,1]},
        {"name":"ball","primitive":"sphere","radius":0.5,"segments":10},
        {"name":"pill","primitive":"capsule","radius":0.28,"height":1.8},
        {"name":"drum","primitive":"cylinder","radius":0.5,"height":1}]
E_=[{"id":1,"name":"Ground","mesh":"ground","material":"sand"}]
def add(mesh,mat,pos,scale=(1,1,1),rot=None,shadow=True):
    e={"id":len(E_)+1,"mesh":mesh,"material":mat,"position":list(pos),"scale":list(scale)}
    if rot: e["rotation"]=rot
    if not shadow: e["castShadows"]=False
    E_.append(e)
def yaw(d): a=math.radians(d)/2; return [0,round(math.sin(a),5),0,round(math.cos(a),5)]
# ground tiers: a deep red band across the middle left and the near left corner, grass towards the rigs
add("patch","redsand",(-16,0.02,-13),(30,1,5),yaw(8),False); add("patch","redsand",(-9,0.02,-3.5),(12,1,6),yaw(-20),False)
add("patch","grass",(14,0.02,-24),(34,1,14),yaw(4),False)
# riders, trike, bike, hauler
add("box","rust",(-5.0,0.75,-9.6),(4.4,1.3,1.1),yaw(6)); add("drum","dark",(-3.6,0.6,-9.0),(1.2,0.5,1.2),[0.7071,0,0,0.7071])
add("pill","coat",(-2.6,0.9,-8.9)); add("pill","coat",(0.9,0.9,-13.4)); add("box","dark",(2.6,0.5,-13.0),(4.6,0.9,1.2),yaw(-4))
add("pill","metal",(17.5,0.9,-21)); add("pill","coat",(-22,0.9,-46)); add("box","rust",(-30,1.7,-48),(7,3.2,3.2),yaw(10))
# rigs: bar, posts
for (ax,bx,z) in [(5.4,15.0,-32.0),(-6.0,4.5,-90.0),(-38.0,-28.0,-190.0)]:
    add("box","rust",((ax+bx)/2,1.95,z),(bx-ax,0.22,0.3)); add("box","metal",((ax+bx)/2,2.9,z),(bx-ax,0.1,0.1))
    for x in (ax,(ax+bx)/2,bx): add("box","rust",(x,1.0,z),(0.25,2.0,0.25))
# drone
add("box","rust",(-19.2,10.2,-60),(3.2,0.8,2.2),yaw(15))
# dunes and mountains
add("ball","sand",(-16,-57.6,-74),(120,120,120)); add("ball","sand",(-70,-196,-140),(400,400,400))
for (x,z,r,h) in [(-420,-1500,520,150),(-120,-1100,330,105),(60,-1700,480,90),(330,-1250,420,190),(650,-1400,500,120),(-800,-1500,500,110),(190,-700,150,34),(-260,-800,200,40)]:
    add("ball","rock",(x,h-r*0.5 if False else h-r, z),(2*r,2*r,2*r))
for k in range(30):
    add("ball","rock" if k%3 else "redsand",(random.uniform(-14,14),0.1,random.uniform(-4,-22)),(0.5,0.3,0.4))
json.dump({"schema":1,"camera":cam,"environment":env,"materials":mats,"meshes":meshes,"entities":E_},open(AGPU+'/examples/frontier-outpost/out/test/scene.json','w'),indent=1)
