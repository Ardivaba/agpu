import path from 'node:path';
import { ROOT } from './world.mjs';
import { readGeometry,rotatePoint,transformPoint } from './geometry.mjs';

const reveal=.003;
const yawQuat=yaw=>[0,Math.sin(yaw*Math.PI/360),0,Math.cos(yaw*Math.PI/360)];
export function casinoAperture(key){
  const g=readGeometry(path.join(ROOT,'models/palmcity/'+key+'.glb')),v=g.vertices;
  const xmin=Math.min(...v.map(p=>p[0])),xmax=Math.max(...v.map(p=>p[0])),mid=(xmin+xmax)/2;
  const centre=v.filter(p=>Math.abs(p[2])<.001),feet=centre.filter(p=>Math.abs(p[1])<.001);
  if(feet.length){
    const left=Math.max(...feet.filter(p=>p[0]<mid).map(p=>p[0])),right=Math.min(...feet.filter(p=>p[0]>mid).map(p=>p[0]));
    const top=Math.min(...centre.filter(p=>p[1]>.5&&Math.abs(p[0]-left)<.001).map(p=>p[1]));
    if(!Number.isFinite(top)||right-left<.5)throw Error('Cannot measure door aperture '+key);
    return {left,right,bottom:0,top};
  }
  // Grille entry: measure the empty horizontal span at handle height.
  const crossings=[];
  for(const p of g.primitives)for(let i=0;i<p.indices.length;i+=3){
    const t=p.indices.slice(i,i+3).map(j=>p.positions.slice(j*3,j*3+3));
    for(let j=0;j<3;j++){
      const a=t[j],b=t[(j+1)%3];if((a[1]-1)*(b[1]-1)>0||Math.abs(a[1]-b[1])<1e-8)continue;
      const u=(1-a[1])/(b[1]-a[1]);crossings.push(a[0]+u*(b[0]-a[0]));
    }
  }
  const left=Math.max(...crossings.filter(x=>x<mid)),right=Math.min(...crossings.filter(x=>x>mid));
  const top=Math.min(...v.filter(p=>p[0]>=left-.00001&&p[0]<=right+.00001&&p[1]>.5).map(p=>p[1]));
  return {left,right,bottom:.02,top};
}

export function installCasinoDoors(world,options={}){
  const {scene,catalog}=world,installed=[];
  let slot=1+Math.max(-1,...scene.entities.flatMap(e=>(e.components||[]).filter(c=>c.type==='PalmDoor').map(c=>c.JointSlot)));
  // The two foyer-to-gaming arches are deliberately open public circulation.
  const passages=new Set(options.passages||['Foyer to gaming hall','Foyer north gaming entrance']);
  const prefix=options.prefix||'Casino / Door / ';
  function trim(name,center,size,yaw,root){
    const a=catalog.casino_door_rebate,scale=size.map((v,i)=>v/(a.max[i]-a.min[i])),q=yawQuat(yaw);
    const offset=rotatePoint(a.max.map((v,i)=>(v+a.min[i])/2*scale[i]),q),origin=center.map((v,i)=>v-offset[i]);
    const local=root?rotatePoint(origin.map((v,i)=>v-root.position[i]),[0,-root.rotation[1],0,root.rotation[3]]):null;
    const e=world.place('casino_door_rebate',origin[0],origin[2],yaw,{y:origin[1],scale,physics:false,body:false,name,
      material:{color:[.19,.125,.075,1],roughness:.8},...(root?{components:[{type:'PalmPropPart',Root:root.id,Offset:local}]}:{})});
    e.position=origin;e.rotation=q;return e;
  }
  for(const opening of options.openings||world.casino.openings){
    if(opening.window||passages.has(opening.name))continue;
    const frame=scene.entities.find(e=>e.id===opening.frame),key=opening.asset;
    const gate=key==='casino_layout_grille_entry',ap=casinoAperture(key);
    const leafKey=gate?'casino_grille_leaf':key==='casino_layout_double'?'casino_door_large':'mansion_door_casino';
    const source=catalog[leafKey],sx=frame.scale[0],sy=frame.scale[1];
    const center=transformPoint([(ap.left+ap.right)/2,ap.bottom,0],frame),width=(ap.right-ap.left)*sx,height=(ap.top-ap.bottom)*sy;
    const double=key==='casino_layout_double',count=double?2:1;
    const yaw=opening.yaw,r=yaw*Math.PI/180,c=Math.cos(r),s=Math.sin(r);
    // The public stair doors swing into the gaming hall, leaving the route
    // between the flight and the lift clear on the stair side.
    const sign=options.signs?.[opening.name]??(['Cash counting access','Manager office access','Staff room access','Washroom access','Future stair core access'].includes(opening.name)?-1:1);
    const at=(x,y,z)=>[center[0]+c*x+s*z,center[1]+y,center[2]-s*x+c*z];
    // The gate's hinge ornament extends past its structural stile. Preserve
    // its native panel dimensions instead of stretching that ornament to fit.
    const panelMin=gate ? .758029297 : source.min[0],panelMax=source.max[0];
    const leafWidth=gate?panelMax-panelMin:(width-(count+1)*reveal)/count,leafHeight=gate?source.max[1]-source.min[1]:height-2*reveal;
    const pair=[],seals=[],startOpen=['Main entrance','West service exit','East gaming exit'].includes(opening.name);
    for(let side=0;side<count;side++){
      const leafYaw=yaw+side*180,q=yawQuat(leafYaw),leafSign=sign*(side?-1:1),a=leafYaw*Math.PI/180;
      const right=[Math.cos(a),0,-Math.sin(a)],normal=[Math.sin(a),0,Math.cos(a)];
      const scale=[gate?1:leafWidth/(source.max[0]-source.min[0]),gate?1:leafHeight/(source.max[1]-source.min[1]),1];
      const edge=at(gate?-leafWidth/2:(side?1:-1)*(width/2-reveal),gate?source.min[1]-ap.bottom:reveal,0);
      const origin=edge.map((v,i)=>v-right[i]*panelMin*scale[0]);origin[1]-=source.min[1]*scale[1];
      const hingeOffset=.04,hinge=edge.map((v,i)=>v-normal[i]*leafSign*hingeOffset);hinge[1]+=leafHeight/2;
      const name=prefix+opening.name+(double?(side?' right':' left'):'');
      const anchor=world.entity({name:name+' hinge',position:hinge,body:{type:'static',shape:'box',size:[.015,.015,.015],mask:0}});
      const localHinge=[panelMin*scale[0],(source.min[1]+source.max[1])/2*scale[1],-leafSign*hingeOffset];
      const root=world.place(leafKey,origin[0],origin[2],leafYaw,{y:origin[1],scale,physics:false,name,
        body:{type:'dynamic',shape:'box',size:[(leafWidth-.024)/scale[0],(leafHeight-.04)/scale[1],.055],center:[(panelMin+panelMax)/2,(source.min[1]+source.max[1])/2,0],mass:gate?30:22,friction:.55,angular_damping:1.8,linear_damping:.1},
        components:[{type:'PalmDoor',Anchor:anchor.id,JointSlot:slot++,Hinge:hinge,LocalHinge:localHinge,ClosedRight:right,Width:leafWidth,Height:leafHeight,OpenSign:leafSign,StartOpen:startOpen}]});
      root.position=origin;root.rotation=q;pair.push(root.id);
      if(!gate){
        const bottom=[localHinge[0]+leafWidth/2,source.min[1]*scale[1]-.001,leafSign*.046];
        seals.push(trim(name+' bottom sweep',rotatePoint(bottom,q).map((v,i)=>v+origin[i]),[leafWidth,.014,.014],leafYaw,root).id);
        if(double&&side===0){
          const meet=[localHinge[0]+leafWidth+.0015,localHinge[1]-.004,leafSign*.047];
          seals.push(trim(name+' meeting stile',rotatePoint(meet,q).map((v,i)=>v+origin[i]),[.026,leafHeight+.014,.02],leafYaw,root).id);
        }
      }
    }
    if(!gate){
      // Butt the vertical mouldings into the head's underside. Overlapping
      // complete profiles would leave coincident decorated corner faces.
      // Exterior upper escape landings expose the sill from below. Continue
      // their jamb stops into the slab so oblique light cannot pass underneath
      // the rebate at its bottom corner. The visible head joint stays fixed;
      // no extra coplanar threshold is laid over the floor finish.
      const sillEmbed=/escape stair/i.test(opening.name)?.09:.02;
      for(const side of [-1,1])seals.push(trim(prefix+opening.name+' jamb rebate',at(side*(width/2+.003),(height-.017-sillEmbed)/2,sign*.056),[.04,height-.017+sillEmbed,.04],yaw).id);
      seals.push(trim(prefix+opening.name+' head rebate',at(0,height+.003,sign*.056),[width+.04,.04,.04],yaw).id);
    }
    installed.push({name:opening.name,frame:frame.id,asset:key,center,width,height,yaw,gate,startOpen,leaves:pair,seals});
  }
  (options.target||world.casino).doors=installed;
  return installed;
}

export function installCubicleDoors(world,doors,target=world.casino,prefix='Casino / Door / '){
  const {scene,catalog}=world;
  let slot=1+Math.max(-1,...scene.entities.flatMap(e=>(e.components||[]).filter(c=>c.type==='PalmDoor').map(c=>c.JointSlot)));
  for(const d of doors){
    const leaf=scene.entities.find(e=>e.id===d.entity),a=catalog[d.key],sign=1,hingeOffset=.04;
    const localHinge=[0,(a.min[1]+a.max[1])/2,sign*hingeOffset],hinge=d.closedOrigin.map((v,i)=>v+localHinge[i]);
    const anchor=world.entity({name:prefix+d.name+' hinge',position:hinge,body:{type:'static',shape:'box',size:[.015,.015,.015],mask:0}});
    leaf.position=d.closedOrigin;leaf.rotation=yawQuat(d.closedYaw);
    leaf.body={type:'dynamic',shape:'box',size:[d.width-.024,d.height-.04,.045],center:[(a.min[0]+a.max[0])/2,(a.min[1]+a.max[1])/2,0],mass:12,friction:.55,angular_damping:1.8,linear_damping:.1};
    leaf.components=[{type:'PalmDoor',Anchor:anchor.id,JointSlot:slot++,Hinge:hinge,LocalHinge:localHinge,ClosedRight:[-1,0,0],Width:d.width,Height:d.height,OpenSign:sign,SpanSign:-1,StartOpen:true}];
  }
  target.cubicleDoors=doors;
}
