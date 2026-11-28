import fs from 'node:fs';

const definitions=[
  ['security','Security office'],['it','IT and equipment'],['west-lobby','West stair lobby'],
  ['pantry','Pantry and wash-up'],['kitchen','Kitchen'],['washrooms','Guest washrooms'],
  ['washroom-lobby','Washroom lobby'],['accessible','Accessible washroom'],['service','Service corridor'],
  ['poker','Poker salon'],['private-a','Private gaming A'],['private-b','Private gaming B'],
  ['north-gallery','North gallery'],['private-dining','Private dining'],['members','Members lounge'],
  ['restaurant','Restaurant'],['east-gallery','East gallery'],['cocktail','Cocktail lounge'],
  ['public-lobby','Public stair and lift lobby'],
];
export const upperRoomModules=[];
for(const [id,label]of definitions){
  const url=new URL('./casino-upper-rooms/'+id+'.mjs',import.meta.url);
  if(fs.existsSync(url))upperRoomModules.push({id,label,rooms:[label],...await import(url)});
}
export const upperRoomAssets=Object.assign({},...upperRoomModules.map(r=>r.assets));
for(const [key,spec]of Object.entries(upperRoomAssets)){
  const [source,options={}]=Array.isArray(spec)?spec:[spec];
  if(source==='casino:SM_Prop_Lights_10')upperRoomAssets[key]=[source,{...options,glow:'polygoncasino_emissive_01_a'}];
}
for(const r of upperRoomModules){
  upperRoomAssets['casino_upper_floor_'+r.id]=['casino:SM_Bld_Base_Floor_Combined_01',{snapGrid:[2.5,0,2.5],slots:{'*':{tex:r.finish.floor}}}];
  upperRoomAssets['casino_upper_wall_'+r.id]=['casino:SM_Bld_Base_Wall_01',{slots:{floor_07:{tex:r.finish.wall}}}];
}
