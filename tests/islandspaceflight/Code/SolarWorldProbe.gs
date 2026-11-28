using static Sandbox.Gpu.Glsl;

// @SOLAR_POSITION@

// @...@ markers are replaced by exact current production excerpts by solar-world.mjs.
public static class SolarFixture
{
 public static float Radius(int i) => i==0?1.26510585f:i==1?17.038119f:i==3?14200f:1300f;
 public static Vector3 Inherited => new Vector3(17.5f,-6.25f,3.75f);
 public static Vector3 Delta => new Vector3(10.75f,-2.5f,3.25f);
 public static Vector3 PreviousOffset => new Vector3(-.25f,.5f,-.75f);
 public static Vector3 DisplayOffset => new Vector3(.75f,-.5f,.25f);
}

// Controlled ephemeris publisher only. The actual PlanetBody reads this in its own update.
[Order(-1000)]
public sealed class SolarSystem : GpuComponent
{
 // @SOLAR_MATH@
 [State] public Vector3Int OriginSector=new Vector3Int(18000,-2000,4000);
 [State] public Vector3 OriginOffset;
 [State] public bool Running=true;
 [State] public bool Ready;
 [State] public int ShiftTick=-1;
 [State] public int TrackCount=7;
 [State] public int Steps;
 [State] public Vector3 RebaseDelta;
 [State] public Vector3 AccumulatedRebase;
 [State] public Vector3 SunCenter=new Vector3(100000f,20000f,30000f);
 [State] public Vector3 ObserverSunDirection=new Vector3(0f,1f,0f);
 [State] public bool HasSun;
 [Buffer(7)] public Vector3Int[] AbsoluteSector;
 [Buffer(7)] public Vector3[] AbsoluteOffset;
 public Vector3 LocalCenter(int index) => new Vector3(31f+index*256f,-SolarFixture.Radius(index)+40f,-17f)+SolarFixture.Delta*Steps-AccumulatedRebase;
 public Vector3 PhysicalDelta(int index) => SolarFixture.Delta;
 protected override void OnFixedUpdate()
 {
  RebaseDelta=Steps%2==0?Vector3.Zero:new Vector3(1024f,-2048f,3072f)*((Steps/2)%2==0?1f:-1f);
  AccumulatedRebase+=RebaseDelta;
  var cells=RebaseDelta/1024f;OriginSector+=new Vector3Int((int)cells.x,(int)cells.y,(int)cells.z);
  Steps++; Ready=true; ShiftTick=Time.Tick;
  for(int i=0;i<7;i++){AbsoluteSector[i]=new Vector3Int(18000,-2000,4000);AbsoluteOffset[i]=Vector3.Zero;}
 }
}

[Order(-30)]
public sealed class IslandPlanet : GpuComponent
{
 [Property] public float FlatAltitude {get;set;}=160f;
 [Property] public float GlobeAltitude {get;set;}=1000f;
 [State] public Vector3 FrameCenter;
 [State] public Vector3 PreviousCenter;
 // @METRICS@
 protected override void OnFixedUpdate()
 {
  if(Cases>=12)return;
  var body=PlanetSpace.FindBody(103); var before=body.PreviousCenter+SolarWorld.Rebase();
  FrameCenter=before;PreviousCenter=before+new Vector3(-7f,-8f,-9f);
  // @PLANET_FRAME@
  Check(FrameCenter,body.PreviousCenter);
  Check(PreviousCenter,body.PreviousCenter+new Vector3(-7f,-8f,-9f));
  if(Cases>0)NegativeControl=max(NegativeControl,(FrameCenter-body.Center).Length);
  Cases++;
 }
}

public sealed class IslandShip : GpuComponent
{
 [Property] public int Scenario {get;set;}
 [Property] public int BodyIndex {get;set;}
 [State] public bool Ready;
 [State] public bool Piloting;
 [State] public int LastSolarTick=-1;
 [State] public GameObject BodyObject;
 [State] public Vector3 FlightPosition;
 [State] public Vector3 PreviousPosition;
 [State] public Vector3 DisplayPosition;
 [State] public Vector3 LandedCanonicalFeet;
 [State] public Vector3 BodyCenter;
 [State] public Vector3 OrbitalVelocity;
 [State] public Vector3 Velocity;
 [State] public float FastBoost;
 const float Clearance=3.3f;
 // @METRICS@
 // @SHIP_APPLY@
 protected override void OnFixedUpdate()
 {
  if(Cases>=12)return;
  var body=PlanetSpace.FindBody(Scenario==6?105:BodyIndex+101);
  // Expected levels derive directly from the catalogue scale, never from the helper under test.
  float levelScale=body.OrbitIndex<0||body.SafeRadius()>=1300f?1f:body.SafeRadius()/1300f;
  var low=new Vector3(0f,body.SafeRadius()+3f*levelScale,0f);
  float altitude=(Scenario==2||Scenario==3||Scenario==7?2000f:Scenario==4?580f:3f)*levelScale;
  var offset=new Vector3(0f,body.SafeRadius()+altitude,0f);
  var old=body.PreviousCenter+SolarWorld.Rebase();
  Ready=Scenario!=5;Piloting=Scenario!=0;FastBoost=Scenario==3?40f:1f;
  BodyObject=Scenario==7?GameObject.None:body.GameObject;
  FlightPosition=old+offset;PreviousPosition=FlightPosition+SolarFixture.PreviousOffset;
  DisplayPosition=FlightPosition+SolarFixture.DisplayOffset;LandedCanonicalFeet=old+low;
  BodyCenter=old;OrbitalVelocity=SolarFixture.Inherited;Velocity=new Vector3(4f,5f,6f);LastSolarTick=-1;
  var carry=Scenario==0||Scenario==1?body.CenterDelta:Scenario==4?(SolarFixture.Inherited*Time.Delta+body.CenterDelta)*.5f:SolarFixture.Inherited*Time.Delta;
  var expected=Ready?body.PreviousCenter+offset+carry:old+offset;
  if(Ready)Check(SolarWorld.ShipObserver(this),expected);
  ApplySolarFrame();ApplySolarFrame();
  Check(FlightPosition,expected);Check(PreviousPosition,expected+SolarFixture.PreviousOffset);
  Check(DisplayPosition,expected+SolarFixture.DisplayOffset);
  Check(LandedCanonicalFeet,(Ready?body.PreviousCenter:old)+low+(Ready&&Scenario!=7?body.CenterDelta:Vector3.Zero));
  Check(BodyCenter,Ready?body.PreviousCenter+(Scenario!=7?body.CenterDelta:Vector3.Zero):old);
  Check(Velocity,new Vector3(4f,5f,6f));Check(OrbitalVelocity*Time.Delta,Ready?carry:SolarFixture.Inherited*Time.Delta);
  if(Ready)Check(SolarWorld.ShipObserver(this),expected);
  if(Scenario==0||Scenario==1)Check(FlightPosition-body.Center,low);
  if(Scenario==3)NegativeControl=max(NegativeControl,(SolarFixture.Inherited*Time.Delta*39f).Length);
  Cases++;
 }
}

public sealed class IslandPlayer : GpuComponent
{
 [Property] public int Scenario {get;set;}
 [Property] public int BodyIndex {get;set;}
 [State] public bool CanonicalReady;
 [State] public int BodyId;
 [State] public int LastSolarTick=-1;
 [State] public Vector3 CanonicalFeet;
 // @METRICS@
 // @PLAYER_APPLY@
 protected override void OnFixedUpdate()
 {
  if(Cases>=12)return;
  var body=PlanetSpace.FindBody(BodyIndex+101);var low=new Vector3(0f,body.SafeRadius()+.125f,0f);
  var old=body.PreviousCenter+SolarWorld.Rebase();CanonicalReady=Scenario!=1;
  BodyId=Scenario==2?999:Scenario==3?106:body.BodyId;CanonicalFeet=old+low;LastSolarTick=-1;
  var expected=(CanonicalReady?body.PreviousCenter:old)+low+(Scenario==0?body.CenterDelta:Vector3.Zero);
  if(CanonicalReady)Check(SolarWorld.PlayerObserver(this),expected);
  ApplySolarFrame();ApplySolarFrame();Check(CanonicalFeet,expected);
  if(CanonicalReady)Check(SolarWorld.PlayerObserver(this),expected);
  if(Scenario==0)Check(CanonicalFeet-body.Center,low);
  Cases++;
 }
}

public sealed class NuclearWarhead : GpuComponent
{
 [Property] public int Scenario {get;set;}
 [Property] public int BodyIndex {get;set;}
 [State] public int Stage;
 [State] public GameObject BodyObject;
 [State] public Vector3 FlightPoint;
 // @METRICS@
 protected override void OnFixedUpdate()
 {
  if(Cases>=12)return;
  var body=PlanetSpace.FindBody(BodyIndex+101);var low=new Vector3(0f,body.SafeRadius()+3f,0f);
  var old=body.PreviousCenter+SolarWorld.Rebase();Stage=Scenario==0?0:Scenario==1?1:2;
  BodyObject=Scenario==3?GameObject.None:body.GameObject;FlightPoint=old+low;
  // @WARHEAD_FRAME@
  Check(FlightPoint,(Scenario==0?old:body.PreviousCenter)+low+(Scenario==2?body.CenterDelta:Vector3.Zero));
  if(Scenario==1)NegativeControl=max(NegativeControl,(FlightPoint-(body.Center+low)).Length);
  Cases++;
 }
}

// Read-only collection after all actors; no cross-component writes or queued setup messages.
[Order(1000)]
public sealed class SolarWorldProbe : GpuComponent
{
 [Property] public float FarOrigin {get;set;}=16777216f;
 [Property] public float FarRebase {get;set;}=16777216f;
 [Property] public float SmallCarry {get;set;}=.125f;
 [State] public int SweepChecks;
 [State] public int SweepFailures;
 [State] public float SweepMaximumError;
 [State] public float PrecisionError;
 [State] public float NaivePrecisionError;
 void Sweep(Vector3 start,Vector3 move,float radius,bool expectedHit,float expectedFraction)
 {
  float fraction;bool hit=SolarWorld.SweepSphere(start,move,radius,out fraction);SweepChecks++;
  float error=hit&&expectedHit?abs(fraction-expectedFraction):0f;
  SweepMaximumError=max(SweepMaximumError,error);
  if(hit!=expectedHit||error>.00001f)SweepFailures++;
 }
 void CheckSweeps()
 {
  if(SweepChecks>0)return;
  Sweep(new Vector3(5f,0f,0f),new Vector3(-10f,0f,0f),2f,true,.3f);
  Sweep(new Vector3(5f,3f,0f),new Vector3(-10f,0f,0f),2f,false,0f);
  Sweep(new Vector3(5f,0f,0f),new Vector3(10f,0f,0f),2f,false,0f);
  Sweep(new Vector3(1f,0f,0f),new Vector3(-10f,0f,0f),2f,false,0f);
  PrecisionError=abs(((FarOrigin-FarRebase)+SmallCarry)-SmallCarry);
  NaivePrecisionError=abs((FarOrigin+(SmallCarry-FarRebase))-SmallCarry);
 }
 [State] public int Cases;
 [State] public int Checks;
 [State] public int Failures;
 [State] public int Invalid;
 [State] public int ActorCount;
 [State] public float MaximumPositionError;
 [State] public float MaximumBoostCarryDifference;
 [State] public float FrameNegativeControl;
 [State] public float WarheadNegativeControl;
 [State] public float BoostNegativeControl;
 void Collect(int cases,int checks,int failures,int invalid,float error)
 {Cases=min(Cases,cases);Checks+=checks;Failures+=failures;Invalid+=invalid;MaximumPositionError=max(MaximumPositionError,error);ActorCount++;}
 protected override void OnFixedUpdate()
 {
  CheckSweeps();
  Cases=12;Checks=0;Failures=0;Invalid=0;ActorCount=0;MaximumPositionError=0f;
  foreach(var planet in Scene.All<IslandPlanet>()){Collect(planet.Cases,planet.Checks,planet.Failures,planet.Invalid,planet.MaximumError);FrameNegativeControl=planet.NegativeControl;}
  foreach(var ship in Scene.All<IslandShip>())
  {
   Collect(ship.Cases,ship.Checks,ship.Failures,ship.Invalid,ship.MaximumError);
   if(ship.Scenario==3){BoostNegativeControl=max(BoostNegativeControl,ship.NegativeControl);
    foreach(var baseline in Scene.All<IslandShip>())if(baseline.BodyIndex==ship.BodyIndex&&baseline.Scenario==2)
     MaximumBoostCarryDifference=max(MaximumBoostCarryDifference,(ship.FlightPosition-baseline.FlightPosition).Length);}
  }
  foreach(var player in Scene.All<IslandPlayer>())Collect(player.Cases,player.Checks,player.Failures,player.Invalid,player.MaximumError);
  foreach(var warhead in Scene.All<NuclearWarhead>()){Collect(warhead.Cases,warhead.Checks,warhead.Failures,warhead.Invalid,warhead.MaximumError);WarheadNegativeControl=max(WarheadNegativeControl,warhead.NegativeControl);}
 }
}
