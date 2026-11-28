import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys; sys.path.insert(0, AGPU+"/examples/frontier/tools/town"); from pick import pick
T="town/models/"; M="models/"; C="compound/models/"
which=sys.argv[1:]
def go(n,*a,**k):
    if not which or n in which: pick(n,*a,**k)
shop=[(T+"SM_Bld_House_01_Alt03A.glb",(0,0,0),0,1.0),(T+"SM_Prop_Sign_04_Neon.glb",(-0.5,5.6,-1.8),0,0.9),
 (T+"SM_Bld_Tent_02_Insert_02_Alt03C.glb",(4.2,0.6,-2.4),0,(1.5,1.1,1.0)),
 (T+"SM_Bld_Bar_Table_01_Alt02B.glb",(2.6,0,3.0),0,1.0),(T+"SM_Bld_Bar_Table_End_01_Alt02B.glb",(2.6,0,3.0),0,1.0),
 (T+"SM_Bld_Bar_Center_01_Alt05B.glb",(3.2,-0.3,3.6),0,0.85),(T+"SM_Prop_Cantina_Slug_L_01_Roast.glb",(3.2,1.95,3.6),0,0.6),
 (T+"SM_Prop_Chair_Stool_01.glb",(2.2,0,4.9),0,1),(T+"SM_Prop_Chair_Stool_01.glb",(3.2,0,5.0),0,1),(T+"SM_Prop_Chair_Stool_01.glb",(4.2,0,4.8),0,1),
 (T+"SM_Prop_Poster_01_Tex03.glb",(-2.2,2.6,1.9),0,0.8),(T+"SM_Prop_Poster_03_Tex05.glb",(-3.0,1.3,2.1),0,0.8),(T+"SM_Prop_Board_01_Insert_02.glb",(-3.3,2.7,1.8),0,1.0),
 (C+"SM_Prop_Container_07_Alt01B.glb",(-3.5,0,5.5),60,0.6),(C+"SM_Prop_Container_04.glb",(-1.2,0,6.6),-20,0.6),(M+"SM_Env_PlantNubs_02_Orange.glb",(0.6,0,7.2),0,1.3,(1.9,1.25,0.25,1)),
 (M+"SM_Bld_Plinth_01.glb",(0.5,-0.3,3.4),0,1.0),(M+"SM_Bld_Plinth_01.glb",(3.2,-0.3,5.6),10,1.0),
 (T+"SM_Prop_Power_Pole_01_Brown.glb",(-5.5,0,7.5),0,1.0)]
go("shop_dressed",(0,0,860,941),shop,az=-28,el=4,fov=38,zoom=1.25,h=800)
go("mid",(600,200,1000,560),[(C+"SM_Bld_Wall_Arch_01.glb",(-1.25,0,0),0,(1.6,1.6,6)),(C+"SM_Bld_Wall_End_01_Plaster.glb",(4,0,0),0,1.6),(T+"SM_Prop_Power_Pole_03_Brown.glb",(-4,0,-1),0,1),(T+"SM_Prop_Power_Pole_02_Brown.glb",(7,0,-1),0,1),(T+"SM_Prop_Sign_07.glb",(1.5,5,-1),0,2.0),(T+"SM_Bld_Alcove_01.glb",(10,0,0),0,1.5)],az=-20,el=3)
go("light",(1520,340,1672,520),[(M+"SM_Prop_Spot_Light_01.glb",(0,0,0),20,1.5)],az=0,el=-3,h=500)
go("cliffs",(1250,0,1672,460),[(T+"SM_Env_Cliff_01.glb",(0,23.6,0),0,1),(T+"SM_Env_Cliff_02.glb",(18,23.6,2),0,1),(T+"SM_Env_Cliff_03.glb",(36,20,0),0,1),(T+"SM_Env_Cliff_Ramp_01.glb",(10,6,25),0,(1,0.5,1)),(T+"SM_Env_Rock_Pillar_02.glb",(-22,0,0),0,1),(T+"SM_Env_Cliff_Flat_03.glb",(0,1.6,45),0,1.5),(T+"SM_Env_Cliff_Flat_01.glb",(8,1.2,46),30,1.5)],az=-15,el=3)
