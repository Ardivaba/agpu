#include "editor_controller.h"
#include <algorithm>
#include <cmath>
#include <array>
#include <vector>

namespace {
using V=EditorControllerVector;
constexpr float pi=3.14159265358979323846f;
V add(V a,V b){return {a.x+b.x,a.y+b.y,a.z+b.z};}
V sub(V a,V b){return {a.x-b.x,a.y-b.y,a.z-b.z};}
V mul(V a,float b){return {a.x*b,a.y*b,a.z*b};}
float dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
float length(V a){return std::sqrt(dot(a,a));}
V normal(V a){float l=length(a);return l>1e-7f?mul(a,1/l):V{};}
}

void EditorController::teleportEye(V eye,float yaw,float pitch){at=eye;at.y-=settings.eyeHeight;yawDegrees=yaw;pitchDegrees=std::clamp(pitch,-89.f,89.f);verticalSpeed=0;onFloor=false;jumpWasDown=false;}
void EditorController::setNavigation(EditorNavigation mode){if(navigationMode!=mode){navigationMode=mode;verticalSpeed=0;onFloor=false;jumpWasDown=false;}}
void EditorController::invalidateSupport(){onFloor=false;lastContactNormal={};}
V EditorController::eye()const{return {at.x,at.y+settings.eyeHeight,at.z};}

EditorControllerHit EditorController::sweep(V position,V movement,const EditorControllerQueries& queries)const{
    float distance=length(movement);EditorControllerHit nearest{};
    if(distance<1e-7f||!queries)return nearest;
    V direction=mul(movement,1/distance);
    // Overlapping sphere sweeps cover a standing human envelope. Interior spheres
    // conservatively cover the gaps; end caps retain the authored body radius.
    constexpr uint32_t count=7;std::array<EditorControllerCast,count> casts{};std::array<EditorControllerHit,count> hits{};
    float span=std::max(0.f,settings.height-2*settings.radius),spacing=span/(count-1);
    for(uint32_t i=0;i<count;i++){
        float radius=(i==0||i==count-1)?settings.radius:std::sqrt(settings.radius*settings.radius+spacing*spacing*.25f);
        casts[i]={{position.x,position.y+settings.radius+i*spacing+settings.skin,position.z},direction,distance+settings.skin,radius};
    }
    queries(casts.data(),count,hits.data());
    for(auto&h:hits)if(h.hit&&h.distance>=0&&dot(h.normal,direction)<-1e-5f&&(!nearest.hit||h.distance<nearest.distance))nearest=h;
    return nearest;
}

bool EditorController::floor(V position,float distance,const EditorControllerQueries& queries,V& groundedAt)const{
    if(!queries)return false;
    EditorControllerCast cast{{position.x,position.y+settings.radius+settings.skin,position.z},{0,-1,0},distance+settings.skin,settings.radius};
    EditorControllerHit hit{};queries(&cast,1,&hit);
    if(!hit.hit||hit.normal.y<std::cos(settings.slopeDegrees*pi/180.f)||hit.distance>cast.distance)return false;
    groundedAt=position;groundedAt.y=cast.origin.y-hit.distance-settings.radius;return true;
}

void EditorController::walk(float dt,const EditorControllerInput& input,bool jump,const EditorControllerQueries& sourceQueries){
    float yaw=yawDegrees*pi/180.f;V wish{std::sin(yaw)*input.forward+std::cos(yaw)*input.right,0,-std::cos(yaw)*input.forward+std::sin(yaw)*input.right};
    if(length(wish)>1)wish=normal(wish);
    // Build's collision world is static until an authored edit invalidates support.
    // A stationary grounded camera needs no GPU work at all.
    if(onFloor&&!jump&&length(wish)<1e-7f)return;
    V predictedMove=mul(wish,(input.run?settings.runSpeed:settings.walkSpeed)*dt),target=add(at,predictedMove);
    std::vector<EditorControllerCast> prefetched;
    auto same=[](const EditorControllerCast&a,const EditorControllerCast&b){return length(sub(a.origin,b.origin))<1e-5f&&length(sub(a.direction,b.direction))<1e-5f&&std::abs(a.distance-b.distance)<1e-5f&&std::abs(a.radius-b.radius)<1e-5f;};
    auto addQuery=[&](EditorControllerCast c){for(auto&q:prefetched)if(same(c,q))return;prefetched.push_back(c);};
    auto addFloor=[&](V p,float distance){addQuery({{p.x,p.y+settings.radius+settings.skin,p.z},{0,-1,0},distance+settings.skin,settings.radius});};
    auto addSweep=[&](V p,V movement){float distance=length(movement);if(distance<1e-7f)return;float spacing=std::max(0.f,settings.height-2*settings.radius)/6;V direction=mul(movement,1/distance);for(int i=0;i<7;i++){float radius=(i==0||i==6)?settings.radius:std::sqrt(settings.radius*settings.radius+spacing*spacing*.25f);addQuery({{p.x,p.y+settings.radius+i*spacing+settings.skin,p.z},direction,distance+settings.skin,radius});}};
    addFloor(at,onFloor?settings.snapDistance:.04f);addFloor(at,settings.snapDistance);
    addSweep(at,predictedMove);addFloor(target,onFloor?settings.snapDistance:.04f);addFloor(target,settings.snapDistance);
    if(length(predictedMove)>1e-7f&&onFloor){V rise{0,settings.stepHeight,0};addSweep(at,rise);addSweep(add(at,rise),predictedMove);addFloor(add(target,rise),settings.stepHeight+settings.snapDistance);}
    if(length(lastContactNormal)>0){V slide=sub(predictedMove,mul(lastContactNormal,std::min(0.f,dot(predictedMove,lastContactNormal))));addSweep(at,slide);addFloor(add(at,slide),settings.snapDistance);}
    float predictedVelocity=(jump?settings.jumpSpeed:verticalSpeed)-(onFloor&&!jump?0:settings.gravity*dt);
    V fall{0,predictedVelocity*dt,0};addSweep(at,fall);addSweep(target,fall);addFloor(add(at,fall),.04f);addFloor(add(target,fall),.04f);
    std::vector<EditorControllerHit> cached(prefetched.size());if(sourceQueries&&!prefetched.empty())sourceQueries(prefetched.data(),(uint32_t)prefetched.size(),cached.data());
    EditorControllerQueries queries=[&](const EditorControllerCast*casts,uint32_t count,EditorControllerHit*hits){
        std::vector<EditorControllerCast> missing;std::vector<uint32_t> indices;
        for(uint32_t i=0;i<count;i++){bool found=false;for(size_t k=0;k<prefetched.size();k++)if(same(casts[i],prefetched[k])){hits[i]=cached[k];found=true;break;}if(!found){missing.push_back(casts[i]);indices.push_back(i);}}
        if(!missing.empty()){std::vector<EditorControllerHit> answers(missing.size());if(sourceQueries)sourceQueries(missing.data(),(uint32_t)missing.size(),answers.data());for(size_t k=0;k<missing.size();k++){hits[indices[k]]=answers[k];prefetched.push_back(missing[k]);cached.push_back(answers[k]);}}
    };
    V snap;bool wasGrounded=onFloor;
    if(verticalSpeed<=0&&floor(at,onFloor?settings.snapDistance:.04f,queries,snap)){at=snap;onFloor=true;verticalSpeed=0;}else onFloor=false;
    if(jump&&onFloor){verticalSpeed=settings.jumpSpeed;onFloor=false;}
    bool canStep=onFloor&&!jump;V movement=mul(wish,(input.run?settings.runSpeed:settings.walkSpeed)*dt);
    for(int iteration=0;iteration<4&&length(movement)>1e-6f;iteration++){
        float distance=length(movement);V direction=mul(movement,1/distance);auto hit=sweep(at,movement,queries);
        if(!hit.hit||hit.distance>=distance+settings.skin){at=add(at,movement);break;}
        lastContactNormal=hit.normal;
        if(iteration==0&&canStep&&settings.stepHeight>0&&hit.normal.y<std::cos(settings.slopeDegrees*pi/180.f)){
            V rise{0,settings.stepHeight,0};auto ceiling=sweep(at,rise,queries);
            if(!ceiling.hit||ceiling.distance>=settings.stepHeight+settings.skin){
                V raised=add(at,rise);auto across=sweep(raised,movement,queries);V landed;
                if((!across.hit||across.distance>=distance+settings.skin)&&floor(add(raised,movement),settings.stepHeight+settings.snapDistance,queries,landed)){
                    at=landed;onFloor=true;movement={};break;
                }
            }
        }
        float allowed=std::min(distance,std::max(0.f,hit.distance-settings.skin));at=add(at,mul(direction,allowed));movement=sub(movement,mul(direction,allowed));
        V n=hit.normal;
        if(n.y>0&&n.y<std::cos(settings.slopeDegrees*pi/180.f))n=normal({n.x,0,n.z});
        movement=sub(movement,mul(n,std::min(0.f,dot(movement,n))));
    }
    if(!onFloor)verticalSpeed-=settings.gravity*dt;
    float dy=verticalSpeed*dt;
    bool landed=false;
    if(std::abs(dy)>1e-7f){auto hit=sweep(at,{0,dy,0},queries);float distance=std::abs(dy);
        if(hit.hit&&hit.distance<distance+settings.skin){at.y+=(dy>0?1.f:-1.f)*std::max(0.f,hit.distance-settings.skin);if(dy<0&&hit.normal.y>=std::cos(settings.slopeDegrees*pi/180.f)){onFloor=true;landed=true;}verticalSpeed=0;}
        else at.y+=dy;
    }
    if(landed)return;
    if(verticalSpeed<=0&&floor(at,(onFloor||wasGrounded)?settings.snapDistance:.04f,queries,snap)){at=snap;onFloor=true;verticalSpeed=0;}
    else if(verticalSpeed<=0)onFloor=false;
}

void EditorController::tick(double elapsed,const EditorControllerInput& input,const EditorControllerQueries& queries){
    yawDegrees+=input.lookYawDegrees;pitchDegrees=std::clamp(pitchDegrees+input.lookPitchDegrees,-89.f,89.f);
    bool jump=input.jump&&!jumpWasDown;jumpWasDown=input.jump;
    if(!(elapsed>0))return;
    float total=(float)std::min(elapsed,.25);
    if(navigationMode==EditorNavigation::Fly){
        float yaw=yawDegrees*pi/180,pitch=pitchDegrees*pi/180;V movement{std::sin(yaw)*std::cos(pitch)*input.forward+std::cos(yaw)*input.right,std::sin(pitch)*input.forward+input.vertical,-std::cos(yaw)*std::cos(pitch)*input.forward+std::sin(yaw)*input.right};
        if(length(movement)>1)movement=normal(movement);at=add(at,mul(movement,settings.flySpeed*(input.run?3.f:1.f)*total));onFloor=false;return;
    }
    // Sweeps test the entire displacement; fixed substeps would multiply blocking
    // GPU roundtrips and make a delayed frame cause an even slower next frame.
    walk(total,input,jump,queries);
}
