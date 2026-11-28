import { mansionPalette } from './mansion-palette.mjs';
import { rotatePoint } from './geometry.mjs';

// Fit the panel edges, not the handle extents. Source hinge pivots are not
// quite at X=0; keep the physics hinge at the measured edge of the panel.
const reveal=.003;
export function mansionDoors(world) {
  let slot=0;
  function leaf(name,x,z,bottom,width,height,yaw,sign,glazed,startOpen,hingeOffset){
    const key=glazed?'mansion_door_deco':'mansion_door_casino',a=world.catalog[key];
    const scale=[width/(a.max[0]-a.min[0]),height/(a.max[1]-a.min[1]),1];
    const r=yaw*Math.PI/180,right=[Math.cos(r),0,-Math.sin(r)];
    const origin=[x-right[0]*a.min[0]*scale[0],bottom-a.min[1]*scale[1],z-right[2]*a.min[0]*scale[0]];
    // The hinge axis lies on the opening-side face of the panel, while its
    // closed panel stays in the middle of the jamb. Offsetting the entire leaf
    // made it float outside the wall and only looked correct from the hall.
    const hinge=[x-Math.sin(r)*sign*hingeOffset,bottom+height/2,z-Math.cos(r)*sign*hingeOffset];
    const localHinge=[a.min[0]*scale[0],(a.min[1]+a.max[1])/2*scale[1],-sign*hingeOffset];
    const anchor=world.entity({name:`estate / ${name} hinge`,position:hinge,
      body:{type:'static',shape:'box',size:[.015,.015,.015],mask:0}});
    const first=world.scene.entities.length;
    const root=world.place(key,origin[0],origin[2],yaw,{y:origin[1],scale,physics:false,name:`estate / ${name} Synty door`,
      cutMaterials:{glass:{color:[.9,.97,1,1],opacity:.1,roughness:.06,metallic:0,translucent:true,twoSided:true}},
      // Inset collision slightly farther than the visual panel: the iterative
      // hinge solver has working clearance without visible oversized reveals.
      body:{type:'dynamic',shape:'box',size:[(width-.024)/scale[0],(height-.04)/scale[1],.055],
        center:[(a.min[0]+a.max[0])/2,(a.min[1]+a.max[1])/2,0],mass:22,friction:.55,angular_damping:1.8,linear_damping:.1},
      components:[{type:'PalmDoor',Anchor:anchor.id,JointSlot:slot++,Hinge:hinge,LocalHinge:localHinge,ClosedRight:right,Width:width,Height:height,OpenSign:sign,StartOpen:startOpen}]});
    for(const part of world.scene.entities.slice(first+1))part.components=[{type:'PalmPropPart',Root:root.id,Offset:[0,0,0]}];
    return root;
  }
  return function doorway(name,cx,cz,floor,width,height,yaw,sign=1,glazed=false,double=false,startOpen=false,frame=[]){
    const r=yaw*Math.PI/180,c=Math.cos(r),s=Math.sin(r);
    const at=(x,y,z)=>[cx+c*x+s*z,y,cz-s*x+c*z];
    if(frame.length!==3)throw new Error('Doorway needs its two actual jambs and head: '+name);
    const plane=frame.reduce((sum,e)=>sum+(e.position[0]-cx)*s+(e.position[2]-cz)*c,0)/frame.length;
    // Measured wooden panel faces (handles excluded): 37.8/55.8 mm from the
    // source centre. An axis just beyond that face clears the hinge jamb without
    // making the latch edges of narrow double leaves swing into each other.
    const hingeOffset=glazed?.058:.04;
    const bottom=floor+reveal,leafHeight=height-2*reveal;
    const leafWidth=double?(width-3*reveal)/2:width-2*reveal;
    const pair=[];
    for(let side=0;side<(double?2:1);side++){
      const x=(side===0?-1:1)*(width/2-reveal),p=at(x,bottom,plane);
      pair.push(leaf(name+(side?' right':''),p[0],p[2],bottom,leafWidth,leafHeight,yaw+side*180,sign*(side?-1:1),glazed,startOpen,hingeOffset));
    }
    // Real frame rebates overlap the three-millimetre reveals in projection.
    // Stops are finish geometry; jambs and hinge limits supply solid collision.
    const stopDepth=.035,stopZ=plane+sign*(glazed?.074:.056),trim=mansionPalette.trim;
    function stop(label,x,y,z,sx,sy,sz,color=trim){
      return world.box(`estate / ${name} ${label}`,at(x,y,z),[sx,sy,sz],color,{yaw,body:false});
    }
    for(const side of [-1,1])stop('rebated jamb stop',side*(width/2+.005),floor+height/2,stopZ,.03,height+.035,stopDepth);
    stop('rebated head stop',0,floor+height+.005,stopZ,width+.04,.03,stopDepth);
    function follower(root,label,local,size){
      const p=rotatePoint(local,root.rotation).map((v,i)=>v+root.position[i]);
      world.box(`estate / ${name} ${label}`,p,size,[.24,.16,.095,1],{yaw:2*Math.atan2(root.rotation[1],root.rotation[3])*180/Math.PI,body:false,
        components:[{type:'PalmPropPart',Root:root.id,Offset:local}]});
    }
    // Slender bottom sweeps follow the leaf; no raised sill across a room route.
    for(const root of pair){
      const d=root.components[0];
      follower(root,'door bottom seal',[d.LocalHinge[0]+leafWidth/2,d.LocalHinge[1]-leafHeight/2-.001,d.OpenSign*.046],[leafWidth,.012,.012]);
    }
    if(double){
      const root=pair[0],d=root.components[0];
      // An attached meeting stile covers the centred reveal. It follows the
      // left leaf and does not introduce a fixed mullion into the doorway.
      follower(root,'meeting stile',[d.LocalHinge[0]+leafWidth+.0015,d.LocalHinge[1],sign*(glazed?.065:.047)],[.024,leafHeight,.018]);
    }
    (world.doorways??=[]).push({name,cx,cz,floor,width,height,yaw,sign,glazed,pair:pair.map(e=>e.id),frame:frame.map(e=>e.id)});
    return pair;
  };
}
