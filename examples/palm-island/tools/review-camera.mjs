import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';
const views={
  'casino-exterior':[[23.75,8.5,31],[23.75,10,0],50],
  'casino-exterior-high':[[63,34,45],[23.75,7,-9],58],
  'casino-arrival':[[87,28,42],[34,5,-1],60],
  'casino-dropoff':[[22,8,29],[10,7,16],70],
  'casino-parking':[[78,12,15],[62,5,0],72],
  'casino-deliveries':[[-18,10,-9],[-3,5,-20],72],
  'casino-upper-poker':[[30.9,9.93,-26.2],[23.7,9.45,-32],85],
  'casino-upper-kitchen':[[16.2,9.93,-16.5],[8.3,9.4,-23],82],
  'casino-upper-security':[[11.4,9.93,-30.8],[7.3,9.5,-33.7],80],
  'casino-upper-it':[[16.4,9.93,-30.8],[13.5,9.5,-33.5],85],
  'casino-upper-washrooms':[[11.6,9.93,-12.5],[7,9.3,-9],85],
  'casino-upper-accessible':[[16.4,9.93,-7.3],[13.4,9.2,-7],85],
  'casino-upper-private-a':[[38.9,9.93,-26.2],[34.6,9.5,-31.5],82],
  'casino-upper-private-b':[[43.8,9.93,-26.3],[41.9,9.5,-32],80],
  'casino-upper-private-dining':[[26.4,9.93,-16.1],[22.4,9.3,-20],86],
  'casino-upper-members':[[33.6,9.93,-18.7],[29.3,9.3,-19.6],85],
  'casino-upper-cocktail':[[38.6,9.93,-18.9],[42.5,9.5,-19],90],
  'casino-upper-pantry':[[16.6,9.93,-25.65],[7,9.35,-27.0],82],
  'casino-upper-west-lobby':[[16.1,9.93,-28.4],[5.4,9.7,-28.75],78],
  'casino-upper-washroom-lobby':[[16.6,9.93,-11.3],[13.7,9.35,-14.1],85],
  'casino-upper-service':[[18.75,9.93,-7],[18.75,9.93,-32],76],
  'casino-upper-north-gallery':[[43.7,9.93,-23.75],[21.0,9.93,-23.75],76],
  'casino-upper-public-lobby':[[43.9,9.93,-6.2],[38.7,9.7,-13.4],82],
  'harbour-arrival':[[-73,12,44],[-100,2,26],66],
  'harbour-court':[[-85,3.65,26],[-107,3.2,29],76],
  'door-kitchen-room':[[-99.1,6.5,-46],[-100.4,6.3,-43.1],70],
  'door-dining-room':[[-94.4,6.5,-45.6],[-92.4,6.3,-43.1],70],
  casino:[[57,43,23],[25,5.2,-20],55],
  'casino-plan':[[25,64,-19.95],[25,5.2,-20],48],
  'casino-entry':[[23.75,6.82,1],[23.75,6.7,-12],78],
  'casino-hall':[[29,6.82,-17],[40,6.8,-20],85],
  'casino-corridor':[[18.75,6.82,-7],[18.75,6.82,-31],72],
  'casino-vault':[[23.75,6.82,-24],[27,6.8,-32],82],
  'casino-office':[[15.8,6.82,-18.5],[11,6.4,-22.5],78],
  'casino-counting':[[16,6.82,-27],[10.5,6.2,-32],80],
  'casino-staff':[[16,6.82,-12.5],[9,6.3,-12.7],82],
  'casino-washrooms':[[15.8,6.82,-7.5],[8.5,6.4,-7.5],85],
  'casino-foyer':[[23.75,6.82,-6.6],[25,6.6,-12.7],80],
  'casino-billiards':[[40,6.82,-24.4],[40,6.2,-30.5],82],
  'casino-core':[[38.3,6.82,-8.75],[42,6.5,-12],78],
  'casino-upper':[[56,39,13],[25,8.3,-20],52],
  'casino-upper-plan':[[25,66,-19.95],[25,8.3,-20],48],
  'casino-upper-gallery':[[36.25,9.93,-6.5],[36.25,9.93,-26],78],
  'casino-upper-dining':[[33.3,9.93,-8],[23,9.8,-12],80],
  'casino-stair':[[38.15,6.82,-6.1],[42,7.2,-10.3],88],
  'casino-west-stair':[[-9,11,-23],[2,6.8,-31],70],
  'ground-beach':[[-33,4.2,92],[-23,1,73],72],
  'ground-junction':[[-61,8,22],[-65,3,3],72],
  'ground-headland':[[106,9,78],[121,5,52],72],
  'ground-marina':[[-124,6,48],[-112,2,21],72],
  'ground-north':[[25,8,-119],[5,3,-130],72],
  'door-dining':[[-92.4,6.82,-40.8],[-92.4,6.5,-43.1],72],
  'door-bedroom':[[-98.3,9.82,-40.9],[-98.3,9.4,-42.2],72],
  'entrance-hall':[[-88.6,6.82,-41.75],[-100,6.6,-40.8],82],
  veranda:[[-110,6.82,-30.8],[-96,6.7,-34],70],
  'upper-corridor':[[-103.4,9.82,-41.15],[-90,9.6,-41.15],76],
  overview:[[215,250,290],[-5,0,-12],48],
  coast:[[-84,4.5,118],[8,4,92],62],
  mansion:[[-64,15,-4],[-100,7,-33],55],
  marina:[[-182,20,64],[-143,2,24],58],
  lighthouse:[[96,13,86],[125,17,45],60],
  lounge:[[-94,6.82,-41.75],[-92,6.3,-37.8],70],
  bedroom:[[-98,9.82,-40.9],[-97.8,9.2,-46.3],70],
  kitchen:[[-98.3,6.82,-43.9],[-101,6.25,-46.6],78],
  dining:[[-95.7,6.82,-43.9],[-91.3,6.05,-45.8],75],
  bathroom:[[-91.5,9.82,-43.1],[-88.4,9.3,-46.1],78],
  study:[[-94,9.82,-39.3],[-90.1,9.05,-37.5],78],
  reading:[[-100.1,9.82,-39.7],[-100,8.9,-36.8],78],
  pool:[[-109,6.8,-29],[-99,4.9,-21],65],
  'pool-underwater':[[-99,4.65,-22],[-96,4.7,-20],75],
};
const requested=process.argv[2]||'overview',night=requested.startsWith('night-');
const name=night?requested.slice(6):requested;
const extraViews=path.join(ROOT,'.sgpu/review/cameras.json');
if(fs.existsSync(extraViews))Object.assign(views,JSON.parse(fs.readFileSync(extraViews,'utf8')));
const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json'),'utf8'));
if(['casino','casino-plan'].includes(name))scene.entities=scene.entities.filter(e=>!e.name?.startsWith('Casino / Ceiling /')&&!e.name?.startsWith('Casino / Upper /')&&!e.name?.startsWith('Casino / Exterior /'));
if(['casino-upper','casino-upper-plan'].includes(name))scene.entities=scene.entities.filter(e=>!e.name?.startsWith('Casino / Upper / Roof /')&&!e.name?.startsWith('Casino / Exterior /'));
if(['casino','casino-plan','casino-upper','casino-upper-plan'].includes(name))scene.entities=scene.entities.filter(e=>!e.name?.startsWith('Casino / Arrival /'));
if(night)scene.entities.find(e=>e.id===9000).components[0].StartNight=true;
if(name!=='arrival'){
  const v=views[name];if(!v)throw new Error('Unknown view '+name);
  scene.camera={position:v[0],target:v[1],fov:v[2],near:.05,far:3000};
  scene.entities.find(e=>e.id===10).components[0].Mounted=1;
}
const project=JSON.parse(fs.readFileSync(path.join(ROOT,'project.json'),'utf8'));
project.sgpu.scene='scene-review.json';
fs.writeFileSync(path.join(ROOT,'scene-review.json'),JSON.stringify(scene));
fs.writeFileSync(path.join(ROOT,'project-review.json'),JSON.stringify(project));
