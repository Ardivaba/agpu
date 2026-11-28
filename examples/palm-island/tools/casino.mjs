import { roundRoute } from './world.mjs';
import { casinoRooms } from './casino-room-set.mjs';
import { casinoRoomApi } from './casino-room-api.mjs';
import { finishCasinoWalls } from './casino-finishes.mjs';
import { installCasinoDoors,installCubicleDoors } from './casino-doors.mjs';
import { buildCasinoUpper } from './casino-upper.mjs';
import { buildCasinoExterior } from './casino-exterior.mjs';

// Ground-floor rooms following casino_Finals_033_0005 and the office closeup.
// All visible building surfaces are positioned Synty Casino modules.
export const casinoPlan = {
  phase: 'Furnished casino with hospitality floor and Sunset entrance court',
  floor: 5.2,
  bounds: [5,-35,45,-5],
  module: 2.5,
  rooms: [
    {name:'Cash counting',bounds:[5,-35,17.5,-25],finish:'count'},
    {name:'Manager and cashier office',bounds:[5,-25,17.5,-15],finish:'office'},
    {name:'Staff room',bounds:[5,-15,17.5,-10],finish:'office'},
    {name:'Washrooms',bounds:[5,-10,17.5,-5],finish:'service'},
    {name:'Staff corridor',bounds:[17.5,-35,20,-5],finish:'marble'},
    {name:'Vault and secure lobby',bounds:[20,-35,35,-22.5],finish:'vault'},
    {name:'Reception foyer',bounds:[20,-15,27.5,-5],finish:'marble'},
    {name:'Future stair and lift core',bounds:[37.5,-15,45,-5],finish:'service'},
    {name:'Gaming hall north',bounds:[35,-35,45,-22.5],finish:'gaming'},
    {name:'Gaming hall centre',bounds:[20,-22.5,45,-15],finish:'gaming'},
    {name:'Gaming hall south',bounds:[27.5,-15,37.5,-5],finish:'gaming'},
  ],
};

export function buildCasino(world) {
  const {place,catalog,entity}=world,base=casinoPlan.floor;
  const wallHalf=.1125,meshBody={type:'static',shape:'mesh'};
  const P=(key,x,z,y=base,yaw=0,extra={})=>{
    const e=place(key,x,z,yaw,{y,physics:false,name:'Casino / '+key,...extra});
    // Keep perpendicular module faces exact; rounded quaternions introduce
    // tiny overlaps along long tiled walls.
    e.rotation=[0,Math.sin(yaw*Math.PI/360),0,Math.cos(yaw*Math.PI/360)];
    return e;
  };
  world.pad('Casino estate formation',25,-18.75,44,36.5,base-.015,9);
  world.pad('Casino entrance terrace formation',25,6,44,24,base-.015,6);
  world.cover(5,-35,45,-5,base-.12);
  world.cover(20,-5,27.5,5,base-.12);
  world.cover(45,-20,47.5,-17.5,base-.12);
  world.path('Casino arrival drive',roundRoute([[-57,-10],[-35,-11],[-14,2],[2,19],[25,19],[44,19]],7),5.5,[.55,.53,.47,1]);
  world.path('Casino arrival drive turning court',[[40,base,19],[46,base,19]],12,[.55,.53,.47,1]);
  world.path('Casino beach garden walk',[[16.5,base,16],[16.5,base,19],[12,19]],3.2,[.69,.65,.53,1]);
  world.path('Casino headland garden walk',roundRoute([[44,19],[51,23],[59,42]],5),3,[.69,.65,.53,1]);
  world.path('Casino west garden approach',[[-19,-15],[-5,base,-18.75],[5,base,-18.75]],2.8,[.69,.65,.53,1]);
  world.path('Casino east garden exit',roundRoute([[45,-18.75],[50,-18.75],[50,12],[46,19]],3)
    .map(([x,z])=>z<-18?[x,base-.015,z]:[x,z]),2.8,[.69,.65,.53,1]);

  function floor(name,bounds,finish) {
    const [x0,z0,x1,z1]=bounds,key=finish.startsWith('casino_')?finish:'casino_layout_'+finish,a=catalog[key];
    const scale=[2.5/(a.max[0]-a.min[0]),1,2.5/(a.max[2]-a.min[2])];
    for(let x=x0;x<x1-.01;x+=2.5)for(let z=z0;z<z1-.01;z+=2.5)
      P(key,x-a.min[0]*scale[0],z-a.min[2]*scale[2],base-a.max[1],0,{scale,body:false,name:'Casino / '+name+' floor'});
  }
  if(casinoRooms.length!==10)throw Error('Expected a furnishing module for each of the ten casino rooms');
  for(const room of casinoPlan.rooms){
    const config=casinoRooms.find(r=>r.rooms.includes(room.name));
    floor(room.name,room.bounds,'casino_room_floor_'+config.id);
  }
  floor('Entrance apron',[20,-5,27.5,5],'casino_room_floor_foyer');
  floor('East exit landing',[45,-20,47.5,-17.5],'casino_room_floor_foyer');
  // Invisible support only. Combined Synty floor tiles supply the visible
  // thickness and underside, unlike the old single-plane tile assembly.
  for(const [name,x0,z0,x1,z1]of [['Ground floor',5,-35,45,-5],['Entrance apron',20,-5,27.5,5],['East exit landing',45,-20,47.5,-17.5]])
    entity({name:'Casino / '+name+' support',position:[(x0+x1)/2,base-.05,(z0+z1)/2],body:{type:'static',shape:'box',size:[x1-x0,.1,z1-z0],friction:.8}});

  // Axis H advances +X; V advances +Z. End modules fit adjoining wall faces;
  // ordinary walls and every door frame retain the source height/proportions.
  const openings=[];
  function run(name,axis,fixed,start,end,doors=[],key='casino_layout_wall') {
    const yaw=axis==='H'?0:-90;
    const emit=(asset,a,b)=>{
      const size=catalog[asset].max[0]-catalog[asset].min[0];
      return P(asset,axis==='H'?a:fixed,axis==='H'?fixed:a,base,yaw,{scale:[(b-a)/size,1,1],body:asset.includes('doorway')||asset.includes('double')||asset.includes('grille_entry')?meshBody:true,name:'Casino / '+name});
    };
    const solid=(a,b)=>{for(let p=a;p<b-.001;p+=2.5)emit(key,p,Math.min(p+2.5,b));};
    let cursor=start;
    for(const door of [...doors].sort((a,b)=>a.at-b.at)) {
      const lo=door.at-1.25,hi=door.at+1.25;
      if(lo<cursor-.0001||hi>end+.0001)throw new Error('Invalid opening: '+name);
      solid(cursor,lo);
      const e=emit(door.key||'casino_layout_doorway',lo,hi);
      openings.push({name:door.name,center:axis==='H'?[door.at,base,fixed]:[fixed,base,door.at],yaw,frame:e.id,asset:door.key||'casino_layout_doorway'});
      cursor=hi;
    }
    solid(cursor,end);
  }
  const double='casino_layout_double';
  // Sides own the exterior corners; front/back terminate on their faces.
  run('West exterior wall','V',5,-35-wallHalf,-5+wallHalf,[{at:-18.75,name:'West service exit',key:double}]);
  run('East exterior wall','V',45,-35-wallHalf,-5+wallHalf,[{at:-18.75,name:'East gaming exit',key:double}]);
  run('Rear exterior wall','H',-35,5+wallHalf,45-wallHalf);
  run('Front exterior wall','H',-5,5+wallHalf,45-wallHalf,[{at:23.75,name:'Main entrance',key:double}]);
  run('West corridor partition','V',17.5,-35+wallHalf,-5-wallHalf,[
    {at:-28.75,name:'Cash counting access'},
    {at:-18.75,name:'Manager office access'},
    {at:-12.5,name:'Staff room access'},
    {at:-7.5,name:'Washroom access'},
  ]);
  run('East corridor partition','V',20,-35+wallHalf,-5-wallHalf,[
    {at:-26.25,name:'Secure vault lobby access'},
    {at:-18.75,name:'Gaming staff access'},
    {at:-11.25,name:'Foyer staff access'},
  ]);
  for(const [name,z]of [['Counting and office divider',-25],['Office and staff divider',-15],['Staff and washroom divider',-10]])
    run(name,'H',z,5+wallHalf,17.5-wallHalf);

  // Vault cage with a clear secure lobby, matching the reference's grille.
  run('Vault east wall','V',35,-35+wallHalf,-22.5-wallHalf);
  run('Vault front wall','H',-22.5,20+wallHalf,35+wallHalf);
  run('Rear gaming room opening','H',-22.5,35+wallHalf,45-wallHalf,[{at:40,name:'Rear gaming access',key:double}]);
  run('Vault security grille','H',-27.5,20+wallHalf,35-wallHalf,[{at:23.75,name:'Vault cage access',key:'casino_layout_grille_entry'}],'casino_layout_grille');
  run('Foyer gaming partition','V',27.5,-15+wallHalf,-5-wallHalf,[{at:-8.75,name:'Foyer to gaming hall',key:double}]);
  run('Foyer rear wall','H',-15,20+wallHalf,27.5+wallHalf,[{at:23.75,name:'Foyer north gaming entrance',key:double}]);
  // Original stair/lift enclosure beside the foyer; the upper-floor module
  // installs the flights and cuts their opening through the ceiling slab.
  run('Future core west wall','V',37.5,-15+wallHalf,-5-wallHalf,[{at:-8.75,name:'Future stair core access',key:double}]);
  run('Future core rear wall','H',-15,37.5-wallHalf,45-wallHalf);
  world.casino={...casinoPlan,openings};
  finishCasinoWalls(world,casinoPlan);
  world.casino.roomDetails={};
  for(const room of casinoRooms)
    world.casino.roomDetails[room.id]={finish:room.finish,...room.build(world,casinoRoomApi(world,room.label))};
  installCasinoDoors(world);
  installCubicleDoors(world,world.casino.roomDetails.washrooms.cubicleDoors);
  buildCasinoUpper(world);
  buildCasinoExterior(world);
}
