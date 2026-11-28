import fs from 'node:fs';

const definitions=[
  ['counting','Counting',['Cash counting']],
  ['office','Office',['Manager and cashier office']],
  ['staff','Staff',['Staff room']],
  ['washrooms','Washrooms',['Washrooms']],
  ['corridor','Corridor',['Staff corridor']],
  ['vault','Vault',['Vault and secure lobby']],
  ['foyer','Foyer',['Reception foyer']],
  ['core','Core',['Future stair and lift core']],
  ['gaming-north','Gaming north',['Gaming hall north']],
  ['gaming-main','Gaming main',['Gaming hall centre','Gaming hall south']],
];
export const casinoRooms=[];
for(const [id,label,rooms]of definitions){
  const url=new URL('./casino-rooms/'+id+'.mjs',import.meta.url);
  if(fs.existsSync(url))casinoRooms.push({id,label,rooms,...await import(url)});
}
export const roomAssets=Object.assign({},...casinoRooms.map(r=>r.assets));
for(const [key,spec]of Object.entries(roomAssets)){
  const [source,options={}]=Array.isArray(spec)?spec:[spec];
  if(source==='casino:SM_Prop_Lights_10')roomAssets[key]=[source,{...options,glow:'polygoncasino_emissive_01_a'}];
}
for(const r of casinoRooms){
  roomAssets['casino_room_floor_'+r.id]=['casino:SM_Bld_Base_Floor_Combined_01',{snapGrid:[2.5,0,2.5],slots:{'*':{tex:r.finish.floor}}}];
  roomAssets['casino_room_wall_'+r.id]=['casino:SM_Bld_Base_Wall_01',{slots:{floor_07:{tex:r.finish.wall}}}];
}
roomAssets.casino_door_large='casino:SM_Bld_Base_Door_Large_01';
roomAssets.casino_door_rebate='casino:SM_Bld_Wall_Trim_Mid_04';
roomAssets.casino_grille_leaf=['casino:SM_Bld_Bar_Wall_Door_01',{keep:'_Door_01_Door_01$',origin:[0,0,.014787]}];
roomAssets.casino_ceiling_slab=['casino:SM_Bld_Base_Floor_Combined_01',{snapGrid:[2.5,0,2.5],slots:{'*':{color:[.72,.68,.57,1],roughness:.9}}}];
