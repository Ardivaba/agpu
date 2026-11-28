import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys; sys.path.insert(0, AGPU+"/examples/frontier/tools/town"); from pick import pick
T="town/models/"
which=sys.argv[1:]
def go(n,*a,**k):
    if not which or n in which: pick(n,*a,**k)
go("tower",(900,0,1280,580),[(T+"SM_Bld_Cantina_01_Alt02B.glb",(0,0,0),20,1.0)],az=0,el=2)
go("shop",(0,230,860,941),[(T+"SM_Bld_House_01_Alt03A.glb",(0,0,0),-35,1.0)],az=0,el=5)
go("vehicle",(1280,400,1672,720),[(T+"SM_Veh_Harvester_01.glb",(0,0,0),55,1.0)],az=0,el=8)
go("crane",(1230,180,1520,480),[(T+"SM_Prop_Crane_01_Raised_Alt02B.glb",(0,0,0),-70,1.0),(T+"SM_Prop_Crane_Claw_01_Short.glb",(-8.3*0.94,6.55,8.3*0.342),-70,1.0)],az=0,el=3)
M="models/"; C="compound/models/"; O="outpost/models/"
go("tower_sign",(900,0,1280,580),[(T+"SM_Bld_Cantina_01_Alt02B.glb",(0,0,0),0,1.0),(T+"SM_Prop_Sign_02_Alt02B.glb",(-3.5,6.0,9.5),0,2.2)],az=8,el=2)
go("sign",(330,0,640,300),[(T+"SM_Prop_Sign_04_Alt05A.glb",(0,0,0),0,1.0),(T+"SM_Prop_Sign_04_Alt03C.glb",(6,0,0),0,1.0)],az=-25,el=-8,h=500,w=900)
go("stall",(420,480,820,760),[(T+"SM_Bld_Bar_Table_01_Alt02B.glb",(0,0,0),0,1.0),(T+"SM_Bld_Bar_Table_End_01_Alt02B.glb",(0,0,0),0,1.0),(T+"SM_Bld_Bar_Center_01_Alt05B.glb",(0.6,-0.35,0.6),0,0.8),
   (T+"SM_Prop_Cantina_Slug_L_01_Roast.glb",(0.6,1.15,0.6),0,0.7),(T+"SM_Prop_Chair_Stool_01.glb",(0.3,0,2.0),0,1),(T+"SM_Prop_Chair_Stool_01.glb",(1.2,0,2.1),0,1),(T+"SM_Prop_Chair_Stool_01.glb",(2.1,0,1.9),0,1)],az=-25,el=10)
go("bikes",(740,500,1040,860),[(T+"SM_Veh_Bike_01_Alt02B.glb",(0,0,0),90,1.0),(T+"SM_Veh_Bike_02_Alt04B.glb",(0,0,-6),-70,1.0)],az=0,el=12)
go("hut",(1130,400,1360,620),[(T+"SM_Bld_Pod_01_Alt03B.glb",(0,0,0),0,1.0),(T+"SM_Bld_Pod_01_Insert_01_Alt01B.glb",(0,0,0),0,1.0)],az=-35,el=6)
go("poles",(600,0,1000,560),[(T+"SM_Prop_Power_Pole_01_Brown.glb",(-3,0,0),0,1.0),(T+"SM_Prop_Power_Pole_02_Brown.glb",(0,0,0),0,1.0),(T+"SM_Prop_Power_Pole_03_Brown.glb",(3,0,0),0,1.0),(T+"SM_Prop_Sign_07.glb",(6,0,0),0,1.0)],az=0,el=3)
go("crates",(150,700,700,941),[(C+"SM_Prop_Container_07_Alt01B.glb",(0,0,0),20,0.6),(C+"SM_Prop_Container_04.glb",(2.4,0,0.6),-15,0.6),(M+"SM_Env_PlantNubs_02_Orange.glb",(4.2,0,1.0),0,1.3,(1.9,1.25,0.25,1)),(M+"SM_Env_PlantNubs_02.glb",(5.6,0,1.0),0,1.3,(2.2,1.5,0.2,1)),(M+"SM_Env_Tree_Fingers_01.glb",(6.8,0,1.2),0,0.25)],az=0,el=18)
