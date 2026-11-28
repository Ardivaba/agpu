import { buildMansionInteriors } from './mansion-interiors.mjs';
import { mansionDoors } from './mansion-doors.mjs';
import { mansionPalette } from './mansion-palette.mjs';
/** Casa Palma: room-led architecture and its pool garden. Metres, Y up.
 * Architectural repetition is deliberate: 2.5 m Synty bays, 3 m storeys,
 * 0.167 m stair risers, 2.5 m promenades and 1.8 m small-boat fingers.
 * Coordinates are authored against world.mjs's estate terrace and dredged bay.
 */
export function buildMansion(world) {
  const { place, box, path, catalog } = world;
  const door = mansionDoors(world);
  const { stone, trim:cream, plaster } = mansionPalette;
  const pale = [0.82, 0.79, 0.68, 1];
  const wood = [0.29, 0.16, 0.08, 1], dark = [0.12, 0.17, 0.17, 1];
  const meshBody = { type: 'static', shape: 'mesh' };
  const glass = { color:[.9,.97,1,1], opacity:.1, roughness:.06, metallic:0, translucent:true, twoSided:true };
  const P = (key, x, z, yaw = 0, y, extra = {}) => place(key, x, z, yaw,
    { ...(y === undefined ? {} : { y }), name: `estate / ${key}`, ...extra });
  const B = (name, x, y, z, sx, sy, sz, color = stone, extra = {}) =>
    box(`estate / ${name}`, [x, y, z], [sx, sy, sz], color, extra);
  const grounded = (key, x, z, yaw, floor, extra = {}) => {
    const s = extra.scale ?? 1, sy = Array.isArray(s) ? s[1] : s;
    return P(key, x, z, yaw, floor - catalog[key].min[1] * sy, extra);
  };
  // The source column includes its base and capital. Height ends exactly at the
  // slab soffit; a restrained width keeps engaged columns out of walking routes.
  const columns=new Set();
  function column(name,x,z,floor,height,width=1) {
    const signature=[x,z,floor].map(n=>n.toFixed(3)).join(',');
    if(columns.has(signature))return;columns.add(signature);
    const a=catalog.pillar_2,sy=height/(a.max[1]-a.min[1]);
    return P('pillar_2',x-(a.min[0]+a.max[0])/2*width,z-(a.min[2]+a.max[2])/2*width,0,floor-a.min[1]*sy,
      {scale:[width,sy,width],material:cream,body:true,name:'estate / '+name});
  }
  // Synty's profiled villa trim, fitted in runs no longer than the source bay.
  // Local +Z is the exposed side; reverse endpoints for the opposite wall face.
  function moulding(name,a,b,y,sy=.65,sz=.3) {
    const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
    if(length<.02)return;
    const yaw=Math.atan2(-dz,dx)*180/Math.PI,count=Math.ceil(length/2.5),span=length/count;
    for(let i=0;i<count;i++)P('villa_wall_2',a[0]+dx*i/count,a[1]+dz*i/count,yaw,y,
      {scale:[span/2.50000656,sy,sz],material:cream,body:false,name:'estate / '+name});
  }
  function portal(cx, cz, floor, bay, opening, yaw = 0) {
    const r = yaw * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    const part = (name, x, y, z, sx, sy, sz, color, extra = {}) =>
      B(name, cx + c*x + s*z, floor+y, cz - s*x + c*z, sx, sy, sz, color, { yaw, ...extra });
    const pier = (bay - opening) / 2, frame=[];
    for (const sign of [-1, 1]) {
      part('entrance stucco pier', sign*(opening/2 + pier/2), 1.5, 0, pier, 3, 0.23, plaster);
      frame.push(part('entrance limestone jamb', sign*(opening/2 + 0.075), 1.15, 0.06, 0.15, 2.3, 0.32, cream));

    }
    // The portal's +Z side faces outdoors; finish the room-side pier bases.
    for(const [lo,hi] of [[-bay/2,-opening/2-.15],[opening/2+.15,bay/2]]){
      const at=u=>[cx+c*u-s*.115,cz-s*u-c*.115];
      moulding('entrance skirting',at(hi),at(lo),floor+.12);
    }
    part('entrance stucco lintel', 0, 2.66, 0, opening, 0.68, 0.23, plaster);
    frame.push(part('entrance limestone head', 0, 2.32, 0.06, opening + 0.3, 0.16, 0.32, cream));
    part('entrance threshold', 0, 0.035, 0.12, opening + 0.3, 0.07, 0.65, cream);
    door('entrance '+cx+':'+floor,cx,cz,floor+.07,opening,2.17,yaw,1,true,true,true,frame);
  }
  const railPosts=new Set();
  function railPost(x,z,floor) {
    const key=[x,z,floor].map(n=>n.toFixed(4)).join(',');
    if(railPosts.has(key))return;
    railPosts.add(key);P('villa_railing_corner',x,z,0,floor);
  }
  function rail(x, z, count, yaw, floor, prefix = 'balcony') {
    const a = yaw * Math.PI / 180, dx = Math.cos(a), dz = -Math.sin(a);
    for (let i = 0; i < count; i++) P('villa_railing', x + dx * i * 2.5, z + dz * i * 2.5, yaw, floor,
      { name: `estate / ${prefix} trellis rail`, body: meshBody });
    for (let i = 0; i <= count; i++) railPost(x + dx * i * 2.5,z + dz * i * 2.5,floor);
  }
  function planter(x, z, floor, palm = false) {
    P('planter_2', x, z, 0, floor, { body: meshBody });
    P(palm ? 'palm_small_3' : 'bush_2', x, z, x * 13 % 360, floor + 0.62,
      { scale: palm ? 0.45 : 0.43, name: 'estate / planted terracotta pot' });
  }
  function dining(x, z, floor, yaw = 0) {
    P('table_outdoor', x, z, yaw, floor, { body: meshBody });
    // This Synty asset already includes two benches. Adding loose chairs would
    // occupy the benches and make this picnic group unusable.
    P('cocktail', x + 0.25, z + 0.4, 15, floor + 0.765);
    P('cocktail_2', x - 0.3, z - 0.45, 210, floor + 0.765);
  }
  function stairRun(name, x, z, width, depth, count, low, high, yaw = 0) {
    // Each tread is solid down to its landing; no hollow, unsupported steps.
    const a = yaw * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    for (let i = 0; i < count; i++) {
      const top = low + (high - low) * (i + 1) / count, d = (i + 0.5) * depth;
      B(`${name} tread ${i + 1}`, x + d * s, (low + top) / 2, z + d * c,
        width, top - low, depth + 0.012, pale, { yaw });
    }
  }

  // The house is an actual hollow building. Open bays lead into the ground floor,
  // a stairwell reaches the first floor, and the balcony is accessible from it.
  const x0 = -107.5, x1 = -87.5, z0 = -48, z1 = -35.5, base = 5.2;
  B('house foundation', -97.5, 5.02, -41.75, 20.5, 0.24, 13, stone);
  B('ground floor terrazzo', -97.5, 5.17, -41.75, 20, 0.06, 12.5, cream);
  // The 2.6 x 6.3 m stair opening is reserved along the north-west wall.
  B('upper floor main slab', -96.15, 8.08, -41.75, 17.3, 0.24, 12.5, cream);
  B('upper floor west landing', -106.15, 8.08, -36.95, 2.7, 0.24, 2.9, cream);
  B('upper floor stair head landing', -106.15, 8.08, -45.94, 2.7, 0.24, 4.12, cream);
  // Every facade bay is assigned to its room. S=solid, W=arched window,
  // H=high-sill window, V=privacy clerestory, D=framed entrance. Beds,
  // kitchen tall units, shower and mirror have real wall behind them.
  const elevations = [
    { name:'north', x:x0,z:z0,yaw:0, rows:['SSHSWWWS','HSWSSWHS'] },
    { name:'south', x:x1,z:z1,yaw:180, rows:['WSWDDWSW','WSWDWWWW'] },
    { name:'west', x:x0,z:z1,yaw:90, rows:['SSSSW','WSSSW'] },
    { name:'east', x:x1,z:z0,yaw:-90, rows:['SWDSW','VSSSW'] },
  ];
  for(const side of elevations)for(let storey=0;storey<2;storey++) {
    const y=base+storey*3, r=side.yaw*Math.PI/180;
    for(const [i,type] of [...side.rows[storey]].entries()) {
      const x=side.x+Math.cos(r)*i*2.5,z=side.z-Math.sin(r)*i*2.5;
      const cx=x+Math.cos(r)*1.25,cz=z-Math.sin(r)*1.25;
      if(type==='D')continue;
      if(type==='S')B(`${side.name} solid bay ${storey+1}:${i+1}`,cx,y+1.5,cz,2.5,3,.225,plaster,{yaw:side.yaw});
      else {
        const sill=type==='H'?1.1:type==='V'?1.75:0, scaleY=(3-sill)/catalog.win_d_yellow.max[1];
        if(sill)B(`${side.name} window sill wall ${storey+1}:${i+1}`,cx,y+sill/2,cz,2.5,sill,.225,plaster,{yaw:side.yaw});
        P('win_d_yellow',x,z,side.yaw,y+sill,{scale:[1,scaleY,1],body:true,cutMaterials:{glass},name:`estate / ${side.name} window ${storey+1}:${i+1}`,
          components:[{type:'PalmWindow',Center:[cx,y+sill+(3-sill)/2,cz],Normal:[Math.sin(r),0,Math.cos(r)],Width:2.5,Height:3-sill}]});
      }
      // No upper-floor skirting across the open stair void.
      const spans=side.name==='west'&&storey===1?[[0,2.9],[8.38,12.5]]:[[0,side.rows[storey].length*2.5]];
      for(const [start,end] of spans){
        const lo=Math.max(i*2.5,start),hi=Math.min((i+1)*2.5,end);
        const at=d=>[side.x+Math.cos(r)*d+Math.sin(r)*.1125,side.z-Math.sin(r)*d+Math.cos(r)*.1125];
        if(hi>lo)moulding(`${side.name} interior skirting ${storey+1}`,at(lo),at(hi),y+.12);
      }
    }
    const spans=side.name==='west'&&storey===0?[[0,2.9],[8.38,12.5]]:[[0,side.rows[storey].length*2.5]];
    for(const [lo,hi] of spans){
      const at=d=>[side.x+Math.cos(r)*d+Math.sin(r)*.1125,side.z-Math.sin(r)*d+Math.cos(r)*.1125];
      moulding(`${side.name} interior cornice ${storey+1}`,at(lo+.15),at(hi-.15),y+(storey===0?2.76:2.9)+.012-.0057428*.75,.75,.35);
    }
  }
  portal(-97.5, z1, base, 5, 2.6);
  portal(-96.25, z1, base + 3, 2.5, 1.7);
  portal(x1, -41.75, base, 2.5, 1.7, 90);
  // Corner pilasters and a continuous cream cornice give the house a legible
  // base, middle and roof instead of a monolithic stack of wall modules.
  for (const x of [x0, x1]) for (const z of [z0, z1]) {
    B('corner pilaster', x, 8.2, z, 0.3, 6, 0.3, cream);
    B('corner pilaster base', x, 5.45, z, 0.43, 0.5, 0.43, stone);
    for(let storey=0;storey<2;storey++)column('interior corner pilaster',x+(x===x0?.06:-.06),z+(z===z0?.06:-.06),base+storey*3,storey===0?2.76:2.9,.46);
  }
  for (const z of [z0 - 0.05, z1 + 0.05]) {
    B('first floor stringcourse', -97.5, 8.16, z, 20.3, 0.18, 0.28, cream);
    B('roof cornice', -97.5, 11.12, z, 20.5, 0.2, 0.42, cream);
  }
  for (const x of [x0 - 0.05, x1 + 0.05]) {
    B('first floor stringcourse', x, 8.16, -41.75, 0.28, 0.18, 12.32, cream);
    B('roof cornice', x, 11.12, -41.75, 0.42, 0.2, 12.18, cream);
  }
  stairRun('interior stair', -106.05, -37.4, 2.25, 0.36, 18, base, base + 3, 180);
  B('stair handrail', -104.82, 7.75, -40.65, 0.055, 0.065, 7.16, wood,
    { body: false, pitch: 25 });
  // Stair landing balustrade leaves the south approach and northern exit open.
  rail(-104.75, -38.4, 2, 90, 8.2, 'stairwell');
  P('villa_railing',-104.75,-43.4,90,8.2,{scale:[.192,1,1],body:true,name:'estate / stairwell landing rail'});
  railPost(-104.75,-43.88,8.2);
  for(const z of [-37.6,-39.4,-41.2,-43.7]) {
    const tread=base+Math.min(18,Math.ceil((-z-37.4)/.36))/6;
    B('stair handrail support',-104.82,tread+.47,z,.055,.94,.055,wood,{body:false});
  }
  B('garden balcony slab', -97.5, 8.08, -34.2, 20.6, 0.24, 2.6, cream);
  rail(-107.5, -32.9, 8, 0, 8.2);
  rail(-107.5, -32.9, 1, 90, 8.2);
  rail(-87.5, -35.4, 1, -90, 8.2);
  // Even structural bays, with a four-metre opening on the garden entrance axis.
  for(const x of [-107.3,-103.3,-99.3,-95.3,-91.3,-87.7])column('veranda Synty column',x,-33.25,base,2.76);
  for(const x of [-102.5,-95.1])column('arrival hall Synty column',x,-40.1,base,2.76,.9);
  // A hipped terracotta skirt surrounds a flat central roof. The source tiles
  // descend 1.5 m along +Z, so their pivots sit at the inner ridge, not the eave.
  const roof = 12.7;
  B('roof ceiling', -97.5, 11.15, -41.75, 20, 0.1, 12.5, cream);
  B('roof central cap', -97.5, roof - 0.08, -41.75, 15, 0.16, 7.5, [0.52, 0.24, 0.11, 1]);
  for (let i = 0; i < 6; i++) {
    P('villa_roof', x0 + 2.5 + i * 2.5, z1 - 2.5, 0, roof);
    P('villa_roof', x1 - 2.5 - i * 2.5, z0 + 2.5, 180, roof);
  }
  for (let i = 0; i < 3; i++) {
    P('villa_roof', x0 + 2.5, z0 + 2.5 + i * 2.5, -90, roof);
    P('villa_roof', x1 - 2.5, z1 - 2.5 - i * 2.5, 90, roof);
  }
  for (const [x, z, yaw] of [[x1 - 2.5, z1 - 2.5, 0], [x0 + 2.5, z1 - 2.5, -90], [x0 + 2.5, z0 + 2.5, 180], [x1 - 2.5, z0 + 2.5, 90]])
    P('villa_roof_corner', x, z, yaw, roof);
  P('villa_chimney', -103.5, -44, 0, roof - 0.1);
  // Domestic floor plan. The east-west arrival hall remains two metres clear,
  // and the western stair route is intentionally free of furniture on both floors.
  function partition(name, a, b, floor, doors = []) {
    const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz),ux=dx/length,uz=dz/length;
    const yaw=Math.atan2(-uz,ux)*180/Math.PI;
    const height=floor===base?2.77:2.91; // meet the actual slab soffit, no daylight slit
    const edge=(lo,hi,y,label)=>{
      // Trim returns stop at each doorway; no strip crosses the opening.
      if(hi-lo<.02)return;
      const at=(d,side)=>[a[0]+ux*d+uz*.07*side,a[1]+uz*d-ux*.07*side];
      moulding(`${name} ${label}`,at(lo,-1),at(hi,-1),y);
      moulding(`${name} ${label}`,at(hi,1),at(lo,1),y);
    };
    const segment=(lo,hi,y,h,label,color=plaster,thickness=.14)=>{
      if(hi-lo<.001)return;
      const d=(lo+hi)/2;
      return B(`${name} ${label}`,a[0]+ux*d,y,a[1]+uz*d,hi-lo,h,thickness,color,{yaw});
    };
    let from=0;
    for(const [center,width] of [...doors].sort((p,q)=>p[0]-q[0])) {
      const lo=center-width/2,hi=center+width/2;
      segment(from,lo,floor+height/2,height,'wall');
      segment(lo,hi,floor+(height+2.2)/2,height-2.2,'door lintel');
      const frame=[
        segment(lo-.035,lo+.035,floor+1.1,2.2,'door jamb',cream,.2),
        segment(hi-.035,hi+.035,floor+1.1,2.2,'door jamb',cream,.2),
        segment(lo,hi,floor+2.2,.07,'door head',cream,.2),
      ];
      edge(from,lo-.035,floor+.12,'skirting');
      const swing=name.includes('south')||name.includes('reading')||name.includes('dining separation')?-1:1;
      const tileRise=name==='upper north rooms'&&center===12.8?.028:0;
      door(name+' '+center,a[0]+ux*center,a[1]+uz*center,floor+tileRise,width-.07,2.165-tileRise,yaw,swing,false,width>1.5,false,frame);
      from=hi;
    }
    segment(from,length,floor+height/2,height,'wall');
    edge(from,length,floor+.12,'skirting');
    edge(.1,length-.1,floor+height-.0057428*.65,'cornice');
    for(const p of [a,b])column('partition end pilaster',p[0],p[1],floor,height,.46);
  }
  // Room divisions remain architecture; all furnishings come from Synty packs.
  partition('ground north rooms',[-103,-43.1],[-87.5,-43.1],base,[[2.6,1.2],[10.6,2.2]]);
  partition('kitchen stair separation',[-103,-47.88],[-103,-43.1],base);
  partition('kitchen dining separation',[-97.8,-47.88],[-97.8,-43.1],base,[[3.08,1.1]]);
  const upper=8.2;
  partition('upper north rooms',[-102.5,-42.2],[-87.5,-42.2],upper,[[4.2,1.2],[12.8,1.1]]);
  partition('upper bedroom landing wall',[-102.5,-47.88],[-102.5,-42.2],upper);
  partition('upper bathroom divider',[-92.4,-47.88],[-92.4,-42.2],upper);
  partition('upper south study wall',[-95.1,-40.1],[-87.5,-40.1],upper,[[2.1,1.1]]);
  partition('upper reading nook wall',[-102.5,-40.1],[-97.4,-40.1],upper,[[2.4,1.2]]);
  partition('upper reading west wall',[-102.5,-40.1],[-102.5,-35.5],upper);
  partition('upper balcony west wall',[-97.4,-40.1],[-97.4,-35.5],upper);
  partition('upper balcony east wall',[-95.1,-40.1],[-95.1,-35.5],upper);
  B('bathroom tiled floor',-89.97125,upper+.014,-45.07875,4.7175,.028,5.6175,[.66,.74,.69,1],{body:false});
  B('shower tray',-88.6,upper+.08,-47.05,1.45,.16,1.65,pale);
  B('shower privacy screen',-89.4,upper+1,-47.05,.12,2,1.65,cream);
  buildMansionInteriors(world);
  planter(-106, -34, base, true);
  planter(-89, -34, base, true);
  P('wall_light', -87.36, -42.9, 90, 7.1);
  P('wall_light', -87.36, -40.6, 90, 7.1);

  // Courtyard paving surrounds a recessed 14 x 11 m swimming pool. Keep a
  // continuous 2.5 m circulation strip around it and a generous veranda apron.
  B('terrace north apron', -99, 5.1, -30.5, 28, 0.2, 7, pale);
  // Complete the covered veranda up to the house: the garden apron starts at
  // Z=-34, leaving a 1.5 m bare strip beneath the balcony without this slab.
  B('veranda floor',-97.5,5.1,-34.75,20.6,.2,1.5,pale);
  B('veranda footing',-97.5,4.7,-34.75,20.48,.6,1.38,stone);
  B('terrace south apron', -99, 5.1, -13.5, 28, 0.2, 5, pale);
  B('terrace west promenade', -109.5, 5.1, -21.5, 7, 0.2, 11, pale);
  B('terrace east promenade', -88.5, 5.1, -21.5, 7, 0.2, 11, pale);
  // The final path grade lowers the south-east perimeter by up to 6.8 cm,
  // while the pool excavation also extends under parts of the apron. A solid
  // foundation ring supports the paving instead of leaving an exposed void.
  // Its top embeds 2 cm into the slab, and its outer faces sit 6 cm inboard.
  // The inner opening clears both the pool and its retaining walls by 6 cm.
  const terraceFootings=[
    [-112.94,-33.94,-85.06,-27.3],
    [-112.94,-15.7,-85.06,-11.06],
    [-112.94,-27.3,-106.3,-15.7],
    [-91.7,-27.3,-85.06,-15.7],
  ];
  for(const [i,[xa,za,xb,zb]] of terraceFootings.entries())
    B(`terrace foundation ${i+1}`,(xa+xb)/2,3.735,(za+zb)/2,xb-xa,2.57,zb-za,stone);
  const pavingInlays=[];
  function inlay(name,x,z,sx,sz,color) {
    let pieces=[[x-sx/2,z-sz/2,x+sx/2,z+sz/2]];
    for(const b of pavingInlays)pieces=pieces.flatMap(a=>{
      const l=Math.max(a[0],b[0]),t=Math.max(a[1],b[1]),r=Math.min(a[2],b[2]),d=Math.min(a[3],b[3]);
      if(l>=r||t>=d)return[a];
      return [[a[0],a[1],a[2],t],[a[0],d,a[2],a[3]],[a[0],t,l,d],[r,t,a[2],d]].filter(p=>p[2]-p[0]>.0001&&p[3]-p[1]>.0001);
    });
    for(const p of pieces)B(name,(p[0]+p[2])/2,5.204,(p[1]+p[3])/2,p[2]-p[0],.008,p[3]-p[1],color,{body:false});
    pavingInlays.push([x-sx/2,z-sz/2,x+sx/2,z+sz/2]);
  }
  // Sawn stone bands and generous paving modules distinguish walking routes
  // from the pool surround; these are flush inlays, not trip hazards.
  for (const z of [-32, -29, -14]) inlay('terrace transverse stone band', -99, z, 27.7, 0.08, stone);
  for (const x of [-111.5, -108.5, -89.5, -86.5]) inlay('terrace longitudinal stone band', x, -21.5, 0.07, 20.7, stone);
  for (const z of [-25, -22, -19, -16]) for (const x of [-109.5,-88.5])
    inlay('poolside paving joint', x, z, 6.7, 0.025, [0.64,0.61,0.53,1]);
  B('pool tiled floor', -99, 2.7, -21.5, 14, 0.2, 11, [0.13, 0.48, 0.54, 1]);
  for (const [x, z, sx, sz] of [[-106.12, -21.5, 0.24, 11.5], [-91.88, -21.5, 0.24, 11.5], [-99, -27.12, 14, 0.24], [-99, -15.88, 14, 0.24]]) {
    B('pool retaining wall', x, 3.9, z, sx, 2.6, sz, [0.48, 0.7, 0.68, 1]);
  }
  // Butt-jointed coping: long end stones own the corners. No coplanar overlaps.
  for(const z of [-27.12,-15.88])B('pool limestone end coping',-99,5.24,z,14.8,.14,.56,cream);
  for(const x of [-106.12,-91.88])B('pool limestone side coping',x,5.24,-21.5,.56,.14,10.68,cream);
  // A bounded GPU water pass leaves the basin open to the walker and physics.
  // An ordinary surface mesh would act as solid ground for Scene.Trace.
  world.entity({ name: 'estate / pool water', position: [-99, 5.025, -21.5], components: [{
    type: 'SyntySea', Level: 5.025, Bounded: true, Bounds: [-106,-27,-92,-16],
    Waves: 0.18, Reflection: 0.7, Caustics: 1.1, Absorb: [0.18,0.055,0.025], Visibility: 22,
    Refraction: 0.012,
    ShallowColor: [0.07,0.55,0.65,1], DeepColor: [0.03,0.3,0.48,1],
  }] });
  // A shallow entry stair occupies the north-east corner, away from swimmers.
  for (let i = 0; i < 12; i++) {
    const rise=(i+1)*.2;
    B('pool submerged entry step',-94,2.8+rise/2,-22.85-i*.35,2.4,rise,.35,[0.43,0.7,0.71,1]);
  }
  // A submerged rest bench supports the ladder's feet beside the deeper basin.
  B('pool ladder rest bench',-105.5,3.39,-18,1,1.18,2.2,[.43,.7,.71,1]);
  // Ladder depth is local X, not local Z. Its feet descend into the pool (+X)
  // and the upper handles land on the west coping rather than hanging sideways.
  P('pool_ladder', -106.12, -18, 180, 5.05, { body: meshBody });
  P('ring', -101.5, -20, 25, 5.035, { scale: 0.9 });
  P('beach_ball', -95.8, -23, 0, 5.24, { scale: 0.8 });
  for (const [x, z, yaw] of [[-110, -18.2, 90], [-110, -22, 90], [-110, -25.7, 90], [-87.6, -18.2, -90], [-87.6, -22, -90]])
    grounded('deck_chair', x, z, yaw, 5.2, { body: true, name:'estate / dry poolside sunlounger' });
  P('pool_chair',-100,-23,15,5.0,{name:'estate / floating pool inflatable'});
  P('umbrella_2', -111.25, -21, 12, 5.2);
  P('umbrella_3', -86.5, -20, -18, 5.2);
  P('smalltable',-111.2,-18.2,0,5.2,{scale:.55,body:true});
  P('towel', -111.2, -18.2, 0, 5.628, { scale: [0.35, 1, 0.22] });
  P('bag', -111.2, -17.3, 37, 5.2);
  P('cooler', -87.4, -23.5, -20, 5.2, { body: meshBody });
  dining(-89, -29.5, 5.2, 90);
  // Perimeter rails protect the drop; the east arrival and south garden exits
  // are openings, rather than railings accidentally placed across routes.
  rail(-113, -11, 9, 0, 5.2, 'pool garden');
  // Full-width openings connect the pavilion and its north approach. Rails
  // protect the remaining edge without fencing across either walking route.
  for(const z of [-27,-24.5,-19.5,-17,-14.5])rail(-113,z,1,-90,5.2,'pool west');
  P('villa_railing',-113,-12,-90,5.2,{scale:[.4,1,1],body:true,name:'estate / pool west end rail'});
  railPost(-113,-11,5.2);
  planter(-111.5, -12.5, 5.2, true);
  planter(-86.5, -12.5, 5.2, true);

  // A separate shaded dining pavilion looks west over the harbour. It is tied
  // to the villa courtyard by a broad terrace and an open garden passage.
  B('pavilion foundation', -118.75, 4.57, -19, 11.5, .94, 10, stone);
  B('pavilion floor', -118.75, 5.12, -19, 11.5, 0.16, 10, pale);
  P('pavilion', -119, -19, 0, 5.2, { body: meshBody });
  B('pavilion connection', -116.75, 5.1, -28.5, 7.5, 0.2, 3, pale);
  B('pavilion north walk', -119, 5.1, -25.5, 3, 0.2, 3, pale);
  dining(-119, -19, 5.2, 90);
  planter(-123, -22.1, 5.2, true);
  planter(-123, -15.9, 5.2, true);
  rail(-124.5, -24, 4, -90, 5.2, 'pavilion overlook');
  rail(-124.5, -14, 4, 0, 5.2, 'pavilion overlook');

  // Arrival court and planted edges. Open central space is a useful turning
  // court, not parking filler; the east opening connects to the island road.
  path('estate / arrival drive', [[-70, -35], [-77, -35], [-82, -40]], 5, [0.62, 0.59, 0.49, 1]);
  B('arrival court', -80.25, 5.06, -41, 10.5, 0.12, 13, stone);
  B('entry threshold', -86.25, 5.1, -41.75, 2.5, 0.2, 3.5, pale);
  for (const z of [-47.35,-34.65]) B('arrival court stone border', -80.25,5.125,z,10.2,0.01,0.18,cream,{body:false});
  for (const x of [-85.35,-75.15]) B('arrival court stone border', x,5.125,-41,0.18,0.01,12.52,cream,{body:false});
  for (const z of [-45,-42.5,-40,-37.5]) B('arrival paving joint',-80.25,5.125,z,10.02,0.01,0.03,pale,{body:false});
  grounded('planter_bench',-78.4,-42,0,5.12,{body:meshBody,name:'estate / shaded arrival bench'});
  P('palm_small_3',-78.4,-42,25,5.75,{scale:0.8,name:'estate / arrival court palm'});
  planter(-86.1,-44,5.12,true);
  planter(-86.1,-39.5,5.12,true);
  B('north arrival planting bed',-80.25,5.27,-47.5,10.5,0.3,0.95,cream);
  B('east arrival planting bed',-75,5.27,-43.8,0.95,0.3,7.4,cream);
  for(let i=0;i<4;i++) P('hedge_2',-85+i*2.5,-47.5,0,5.42);
  for(let i=0;i<3;i++) P('hedge_2',-75,-40.1-i*2.5,90,5.42);
  for (const [x, z, key, yaw, scale] of [
    [-113, -43, 'palm_2', 35, 0.82], [-120, -34, 'palm_4', 156, 0.78],
    [-80, -51, 'palm_1', 218, 0.85], [-73, -44, 'palm_small_2', 92, 0.85],
    [-78, -25, 'palm_4', 265, 0.78], [-83, -9, 'palm_1', 305, 0.85],
    [-116, -8, 'palm_small_2', 52, 0.9], [-123, -30, 'palm_small_3', 8, 0.9],
    [-109, -53, 'palm_small_2', 30, 0.8], [-94, -54, 'palm_3', 172, 0.72],
  ]) P(key, x, z, yaw, undefined, { scale });
  for (const [x, z, yaw] of [[-111,-48,23],[-112.5,-46,170],[-117,-31,55],[-118.3,-32.7,218],[-77,-50,89],[-74,-46,150],[-80,-23,9],[-81,-21.4,173],[-84,-8,51],[-116,-7,190],[-118,-8.4,255]])
    P('bush_2', x, z, yaw, undefined, { scale: 0.85 });
  for (let i = 0; i < 7; i++) P('hedge_2', -108 + i * 2.55, -51, 0);

  return { houseEntry: [-86.2,5.2,-41.75], courtyard: [-99,5.2,-30] };
}
