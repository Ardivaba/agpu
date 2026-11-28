// Boat origins remain at the authored waterline. Physics uses a submerged hull
// box, while the ray scene retains the real walkable decks and cabin geometry.
export function buildHarbourBoats(world) {
  const {place,entity,scene}=world;
  function boat(key,x,z,yaw,size,mass,settings) {
    const c={type:'SyntyBoat',Docked:true,MountRange:3.2,BodyCenter:[0,.3,0],KeelDepth:.7,
      Draught:1,Keel:2.5,Planing:0,Lean:2,MaxSteer:28,SteerRate:24,
      MaxHealth:250,EnginePitch:.55,WakeWidth:1.7,ChaseDistance:16,ChaseHeight:6,
      HeadlightAt:[0,2,4],NavAt:[1.5,1.4,2],...settings};
    // No second visible hull/glass on the physics controller.
    entity({name:'Marina / '+key+' controller',position:[x,0,z],rotation:[0,Math.sin(yaw*Math.PI/360),0,Math.cos(yaw*Math.PI/360)],
      body:{type:'dynamic',shape:'box',size,center:c.BodyCenter,mass,friction:.5,restitution:.02,
        linear_damping:0,angular_damping:1.5,category:16385},components:[c]});
    const first=scene.entities.length;
    place(key,x,z,yaw,{y:0,name:'Marina / '+key+' hull'});
    // Transparent parts follow the same interpolated pose as the opaque hull.
    for(const e of scene.entities.slice(first))e.components=[{type:'SyntyVehiclePart',Part:5,Craft:2,Vehicle:c.Id}];
  }
  boat('sailboat',-151.2,35.25,0,[3,1.4,9.8],4000,{
    Id:7,Voice:28,CornerX:1.3,CornerZ:4.3,Stern:[0,-.4,-4.6],
    Thrust:18000,ReverseThrust:11000,TopSpeed:7,Righting:65000,RightingDamping:12000,YawDamping:15000,
    BoardingPoint:[1.5,.8,0],DockExit:[-148.1,1.3,35.25],ExitPoint:[.8,.9,-3.5],
    SeatEye:[0,2.1,-3.7],HeadlightAt:[0,1.4,4.5],NavAt:[1.4,1.2,2.5]});
  boat('party_boat',-161,35,0,[3.1,1.7,10.4],6500,{
    Id:4,Voice:26,BodyCenter:[0,.17,0],KeelDepth:.84,CornerX:1.4,CornerZ:4.5,Stern:[0,-.4,-4.9],
    Thrust:65000,ReverseThrust:23000,TopSpeed:12,Righting:100000,RightingDamping:19000,YawDamping:24000,
    BoardingPoint:[-1.6,1,0],DockExit:[-164.1,1.3,35],ExitPoint:[-.9,1.2,-3.5],SeatEye:[-.62,1.8,-.65]});
  boat('yacht',-160,12,90,[10,3,36],150000,{
    Id:5,Voice:18,BodyCenter:[0,.34,0],KeelDepth:1.16,Draught:1.4,CornerX:4.6,CornerZ:16,
    Stern:[0,-.6,-19.5],Thrust:900000,ReverseThrust:300000,TopSpeed:12,Lean:1,
    Righting:2500000,RightingDamping:500000,YawDamping:2500000,MaxSteer:25,SteerRate:14,
    WheelPivot:[0,5.93,1.73],WheelAxis:[0,0,1],WheelRatio:3,
    BoardingPoint:[-5.8,.49,-13.75],DockExit:[-173.75,1.3,24.8],ExitPoint:[-5,.55,-14],
    SeatEye:[0,6.75,.7],ChaseDistance:48,ChaseHeight:16,ChasePeriod:.9,EnginePitch:.4,WakeWidth:5,
    MaxHealth:600,BurnAt:[0,2.2,-8],HeadlightAt:[0,9.5,19.5],HeadlightTilt:8,HeadIntensity:34,HeadRange:70,
    NavAt:[5.6,3.6,10],NavRange:10});
  place('yacht_wheel',-158.27,12,90,{y:5.93,name:'Marina / yacht helm',
    components:[{type:'SyntyVehiclePart',Part:4,Craft:2,Vehicle:5}]});
}
