import { buildMansion } from './mansion.mjs';
import { buildHarbourBoats } from './harbour-boats.mjs';

/** Casa Palma and the working west harbour. All dimensions are metres, Y up.
 * Architectural repetition is deliberate: 2.5 m Synty bays, 3 m storeys,
 * 0.167 m stair risers, 2.5 m promenades and 1.8 m small-boat fingers.
 * Coordinates are authored against world.mjs's estate terrace and dredged bay.
 */
export function buildEstate(world) {
  buildMansion(world);
  const { place, box, path, catalog, height } = world;
  const stone = [0.76, 0.68, 0.52, 1], cream = [0.94, 0.85, 0.67, 1];
  const pale = [0.82, 0.79, 0.68, 1], ochre = [0.88, 0.72, 0.38, 1];
  const wood = [0.29, 0.16, 0.08, 1], dark = [0.12, 0.17, 0.17, 1];
  const meshBody = { type: 'static', shape: 'mesh' };
  // Measured horizontal plank triangles, not the asset AABB: the latter's
  // max Y belongs to the raised mooring cleats, 14.8 cm above the timber.
  const plankY = 0.03936269134283066, pontoonBottom = -0.647610397;
  const deckBody = { type: 'static', shape: 'box', size: [2.5, plankY-pontoonBottom, 2.5], center: [1.25, (plankY+pontoonBottom)/2, 1.25] };
  const P = (key, x, z, yaw = 0, y, extra = {}) => place(key, x, z, yaw,
    { ...(y === undefined ? {} : { y }), name: `estate / ${key}`, ...extra });
  const B = (name, x, y, z, sx, sy, sz, color = stone, extra = {}) =>
    box(`estate / ${name}`, [x, y, z], [sx, sy, sz], color, extra);
  const grounded = (key, x, z, yaw, floor, extra = {}) => {
    const s = extra.scale ?? 1, sy = Array.isArray(s) ? s[1] : s;
    return P(key, x, z, yaw, floor - catalog[key].min[1] * sy, extra);
  };
  function mooring(name, a, b) {
    const d = b.map((v, i) => v - a[i]), length = Math.hypot(...d), n = d.map(v => v / length);
    const q = [-n[1], n[0], 0, 1 + n[2]], ql = Math.hypot(...q);
    const rope = box(`estate / ${name}`, a.map((v, i) => (v + b[i]) / 2), [0.045, 0.045, length],
      [0.58, 0.49, 0.31, 1], { body: false });
    rope.rotation = q.map(v => v / ql);
    return rope;
  }
  function drivenPile(name,x,z,top,width=.3) {
    // The dredged bay is not a uniform five metres deep. Every pile reaches
    // the actual bed at its own location, instead of ending visibly in water.
    const bottom=height(x,z)-.75;
    B(name,x,(top+bottom)/2,z,width,top-bottom,width,wood);
  }
  function gangway(name,a,b,width,thickness=.14) {
    const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],length=Math.hypot(dx,dy,dz);
    const yaw=Math.atan2(dx,dz),pitch=-Math.atan2(dy,Math.hypot(dx,dz));
    // a/b describe the walkable top endpoints. The box's long local Z axis
    // follows the slope; its top is offset along the ramp's surface normal.
    const up=[Math.sin(yaw)*Math.sin(pitch),Math.cos(pitch),Math.cos(yaw)*Math.sin(pitch)];
    return box(`estate / ${name}`,a.map((v,i)=>(v+b[i])/2-up[i]*thickness/2),[width,thickness,length],wood,
      {yaw:yaw*180/Math.PI,pitch:pitch*180/Math.PI});
  }
  // Harbour arrival: a small stone quay with a chandlery, benches, unloading
  // space, and a sloping gangway. Nothing is placed in its 3 m walking route.
  // The retaining wall ends at the paving underside, not its exposed top.
  // Cut terrain and path ribbons beneath the cap so all three cannot flicker.
  world.cover(-119.7,8.7,-104.3,41.3,1.78);
  B('quay retaining structure', -112, -1.57, 25, 15, 6.86, 32, [0.4, 0.43, 0.4, 1]);
  B('quay limestone deck', -112, 1.93, 25, 15.4, 0.14, 32.6, pale);
  // The arrival court now meets this deck directly; no buried path ribbon.
  grounded('beach_shop_3', -109.5, 12, 180, 2.0, { name: 'estate / harbour chandlery', body: meshBody });
  P('bin_2', -109.7, 16, 90, 2, { body: meshBody });
  P('pier_bench', -116.3, 17.5, 90, 2, { body: meshBody });
  P('pier_bench', -116.3, 33, 90, 2, { body: meshBody });
  P('pier_lamp', -118.3, 11.5, 90, 2);
  P('pier_lamp', -118.3, 39, 90, 2);
  P('crate', -108.3, 19.1, 5, 2);
  P('crate', -109.3, 19.2, -8, 2);
  P('crate', -108.8, 19.3, 2, 2.353);
  // The delivery stack stays outside the garden-to-quay pedestrian route.
  P('barrel_r2', -112.5, 18.7, 15, 2, {body:meshBody});
  P('barrel_r2', -112.5, 19.8, -30, 2, {body:meshBody});
  B('quay lifesaving equipment post',-118.5,2.85,28.9,.12,1.7,.12,cream);
  B('quay rescue buoy hook',-118.61,3.3,28.9,.18,.035,.035,dark,{body:false});
  P('rescue_buoy', -118.56, 28.9, 0, 3.05, { roll: 90, name: 'estate / mounted quay rescue buoy' });
  for (const z of [13, 19.5, 31, 37.5]) P('bollard_1', -118.5, z, 0, 2, { scale: 0.55, body: meshBody });
  // A continuous west guard has one clear opening for the main gangway.
  for(const [start,count]of [[8.75,6],[26.25,6]]){
    for(let i=0;i<count;i++)P('dock_rail',-119.45,start+i*2.5,-90,2,{body:meshBody,name:'estate / quay water edge guard'});
    for(let i=0;i<=count;i++)P('dock_post',-119.45,start+i*2.5,-90,2,{body:meshBody,name:'estate / quay guard post'});
  }

  const deck = 1.25, pierY = deck - plankY;
  // Source cleats lie along local X edges. Turn the main-pier tiles so those
  // edges become its water-facing sides, clearing the entire centre walkway.
  // The yacht gate uses the single-cleat tile with its cleat on the south edge.
  for (let x = -175; x < -129; x += 2.5) {
    if(x===-175)
      P('dock_floor_2', x+2.5, 23.75, -90, pierY, { name: 'estate / main timber pier yacht gate', body: deckBody });
    else
      P('dock_floor', x, 26.25, 90, pierY, { name: 'estate / main timber pier', body: deckBody });
  }
  // Endpoints meet the last pier module and the stone quay exactly. The old
  // ten-metre ramp overlapped the timber by two metres, creating a raised lip.
  gangway('accessible harbour gangway',[-127.5,deck,25],[-119.65,2,25],2.5,.18);
  for(const z of [23.85,26.15]) {
    mooring('gangway handrail',[-127.5,deck+1,z],[-119.65,3,z]);
    for(const x of [-127.45,-123.6,-119.7]) {
      const y=deck+.75*(x+127.5)/7.85;
      B('gangway rail upright',x,y+.5,z,.065,1,.065,cream);
    }
  }
  // Piles are embedded in the local bed, with a visible cap above deck.
  for (const x of [-174.7,-164.7,-154.7,-144.7,-134.7]) for (const z of [23.9,26.1]) {
    drivenPile('driven timber pier pile',x,z,2.1);
    B('pier pile cap', x, 2.13, z, 0.4, 0.1, 0.4, dark);
  }
  // One north-side boarding gate is aligned with the yacht's actual stern
  // swim platform. Its midship side is hull, not a walkable boarding area.
  const mainRailPosts=new Set();
  for (let x = -175; x < -130; x += 2.5) {
    if (x===-175)continue;
    P('dock_rail', x, 23.75, 0, deck, { body: meshBody });
    mainRailPosts.add(x);mainRailPosts.add(x+2.5);
  }
  for(const x of mainRailPosts)P('dock_post',x,23.75,0,deck,{body:meshBody,name:'estate / supported main pier guard'});
  P('pier_lamp', -172.7, 24.1, 90, deck);
  P('pier_lamp', -152.7, 24.1, 90, deck);
  P('pier_lamp', -132.7, 24.1, 90, deck);

  // Small boats get 6.5-8 m berths: 3.5 m hulls, fenders, and room to step off.
  for (const x of [-140.5, -149, -165]) {
    for (let z = 26.25; z < 43.7; z += 2.5)
      P('dock_floor_2', x, z, 0, pierY, { scale: [0.72, 1, 1], name: 'estate / 1.8m berth finger', body: deckBody });
    for (const z of [29,36.5,43.5]) {
      drivenPile('berth piling',x+(x===-165?.15:1.65),z,2.1,.26);
      // Cleats belong on the boat-facing edge; lines never cross the walking
      // strip to a bollard on the opposite side of the finger.
      P('bollard_1', x+(x===-165?1.65:.15), z - 0.4, 0, deck, { scale: 0.42, body: meshBody });
    }
  }
  // Tender dismount feet land at x=-141.15 near water level. This recessed
  // boarding shelf catches them, then three 0.225 m risers reach the finger.
  // Its outer edge stays 0.5 m clear of the tender's starboard hull.
  B('tender low boarding shelf', -141.3, 0.25, 34, 0.5, 0.2, 1.8, wood);
  for(let i=0;i<3;i++) {
    const top=0.575+i*0.225;
    B('tender boarding stair', -140.95+i*0.2, (top-0.15)/2, 34, 0.21, top+0.15, 1.8, wood);
  }
  for(const z of [33.15,34.85]) {
    drivenPile('tender landing support',-141.3,z,.15,.14);
    B('tender boarding handhold',-140.55,1.65,z,0.07,1.2,0.07,cream);
  }
  // The first berth at [-143.25,34] belongs to the playable RIB in main.mjs.
  buildHarbourBoats(world);
  // Actual yacht triangles put the stern swim platform at Y=.470, extending
  // through Z=18.1. This gangway reaches that surface with no swim gap.
  const yachtAccessStart=world.scene.entities.length;
  gangway('yacht stern boarding gangway',[-173.75,.49,17.8],[-173.75,deck,23.75],1.8,.14);
  for(const x of [-174.57,-172.93]) {
    mooring('yacht gangway handrail',[x,1.49,17.8],[x,deck+1,23.75]);
    for(const z of [18,20.8,23.55]) {
      const y=.49+(deck-.49)*(z-17.8)/5.95;
      B('yacht gangway rail upright',x,y+.5,z,.055,1,.055,cream);
    }
  }
  // The shore gangway is stowed before casting off. Its rails retract with it.
  for(const e of world.scene.entities.slice(yachtAccessStart)) {
    delete e.body;
    e.components=[{type:'PalmMooring',Boat:5}];
  }
  for (const [x,z] of [[-174.9,23.8],[-147,24]])
    P('bollard_1', x, z, 0, deck, { scale: 0.45, body: meshBody });
  const line=(id,name,a,b)=>{mooring(name,a,b).components=[{type:'PalmMooring',Boat:id}];};
  line(5,'yacht stern line', [-179, .9, 17.5], [-174.9, 1.65, 23.8]);
  line(5,'yacht bow line', [-147, 1.8, 16.2], [-147, 1.65, 24]);
  line(7,'sailboat bow line', [-149.8, 0.9, 39], [-148.85, 1.6, 43.1]);
  line(7,'sailboat stern line', [-149.8, 0.9, 31], [-148.85, 1.6, 28.6]);
  line(4,'excursion boat bow line', [-162.6, 1.1, 39.5], [-163.35, 1.6, 43.1]);
  line(4,'excursion boat stern line', [-162.6, 1.1, 31], [-163.35, 1.6, 28.6]);
  // Fenders sit between the hull and timber, never halfway through either.
  for (const [x,z,edge] of [[-140.65,31.5,-140.5],[-140.65,38,-140.5],[-149.15,31.5,-149],[-149.15,38,-149],[-163.05,31.5,-163.2],[-163.05,38,-163.2]]) {
    B('rubber berth fender', x, 0.6, z, 0.22, 0.9, 0.24, dark, { body: false });
    mooring('fender suspension',[x,1.04,z],[edge,deck+.04,z]);
  }

  // The garden-to-quay walk is a separate pedestrian approach, with no vehicle
  // road terminating on a narrow dock. Terrain follows its long gentle descent.
  path('estate / harbour garden walk', [[-84,-12],[-91,-3],[-100,4],[-105,10],[-106,24]], 2.6, [0.72,0.67,0.55,1]);
  for (const [x,z,yaw] of [[-97.5,8,70],[-98,43.5,225],[-108,44,140]]) {
    P('palm_small_2', x, z, yaw, undefined, { scale: 0.85 });
    P('bush_1', x + 1.5, z + 0.7, yaw + 35, undefined, { scale: 0.85 });
  }
  return {
    houseEntry: [-86.2, 5.2, -41.75], courtyard: [-99, 5.2, -30],
    harbourEntry: [-100, 2, 25], pierEnd: [-174, 1.25, 25],
    viewpoints: { mansion: [-72, 13, -9], harbour: [-185, 18, 60] },
  };
}
