#include "../editor_assets.h"
#include <filesystem>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <cmath>
#include <array>
#include <limits>
namespace fs=std::filesystem;
static void check(bool value,const char* message){if(!value)throw std::runtime_error(message);}
static cJSON* get(cJSON* value,const char* field){return cJSON_GetObjectItemCaseSensitive(value,field);}
using Vector=std::array<double,3>;
static Vector turn(const float* q,Vector v){
    const double x=q[0],y=q[1],z=q[2],w=q[3];
    return{(1-2*y*y-2*z*z)*v[0]+2*(x*y-z*w)*v[1]+2*(x*z+y*w)*v[2],
        2*(x*y+z*w)*v[0]+(1-2*x*x-2*z*z)*v[1]+2*(y*z-x*w)*v[2],
        2*(x*z-y*w)*v[0]+2*(y*z+x*w)*v[1]+(1-2*x*x-2*y*y)*v[2]};
}
static void checkSupport(const EditorAsset& asset,const EditorPlacementPose& pose,const float* point,const float* normal,double offset,bool centered){
    const double len=std::sqrt(normal[0]*normal[0]+normal[1]*normal[1]+normal[2]*normal[2]);
    double closest=1e30;for(int i=0;i<8;i++){
        auto v=turn(pose.rotation,{(i&1?asset.max[0]:asset.min[0])*pose.scale[0],(i&2?asset.max[1]:asset.min[1])*pose.scale[1],(i&4?asset.max[2]:asset.min[2])*pose.scale[2]});
        double d=0;for(int k=0;k<3;k++)d+=(v[k]+pose.position[k]-point[k])*normal[k]/len;closest=std::min(closest,d);
    }check(std::abs(closest-offset)<.00002,"model backing does not touch the requested offset plane");
    if(centered){auto center=turn(pose.rotation,{(asset.min[0]+asset.max[0])*.5*pose.scale[0],(asset.min[1]+asset.max[1])*.5*pose.scale[1],(asset.min[2]+asset.max[2])*.5*pose.scale[2]});
        double d=0;for(int k=0;k<3;k++){center[k]+=pose.position[k]-point[k];d+=center[k]*normal[k]/len;}
        for(int k=0;k<3;k++)check(std::abs(center[k]-d*normal[k]/len)<.00002,"wall prop is not centered on the aimed point");
    }
}
int main(int argc,char** argv){try{
    check(argc>1,"fixture directory missing");const auto root=fs::absolute(argv[1]);fs::create_directories(root/"Code");
    std::ofstream(root/"project.json")<<R"({"sgpu":{"scene":"scene.json"}})";
    std::ofstream(root/"scene.json")<<R"({"schema":1,"meshes":[],"materials":[],"entities":[]})";
    std::ofstream(root/"part.glb")<<"placement fixture";std::ofstream(root/"glass.glb")<<"placement fixture";
    std::ofstream(root/"Code/PalmProp.gs")<<"fixture";
    EditorDocument doc;check(doc.load(root.string()),doc.error.c_str());
    EditorAssets assets;assets.projectDir=root.string();EditorAsset original;original.id="fixture";original.name="Test chair";original.imported=true;
    original.min[0]=-.5f;original.min[1]=-.2f;original.min[2]=-.5f;original.max[0]=.5f;original.max[1]=1;original.max[2]=.5f;
    original.partsJson=R"([{"glb":"part.glb"},{"glb":"glass.glb","cut":"glass"}])";assets.items.push_back(original);
    auto replacement=original;replacement.id="replacement";replacement.min[1]=-.8f;replacement.partsJson=R"([{"glb":"part.glb"}])";assets.items.push_back(replacement);
    float ground[3]={4,3,2};auto ids=assets.place(doc,0,ground,90,2,.25f,1);check(ids.size()==2,"compound placement lost parts");
    check(std::abs(cJSON_GetArrayItem(get(doc.find(ids[0]),"position"),1)->valuedouble-3.15)<.0001,"scaled burial failed");
    check(get(doc.find(ids[0]),"body")&&!get(doc.find(ids[1]),"body"),"compound static collider duplicated");
    check(doc.assembly(ids[0]).size()==2,"compound grouping missing");
    auto before=doc.serialize();assets.items[1].partsJson=R"([{"glb":"missing.glb"}])";
    check(!assets.replace(doc,ids[0],1)&&doc.serialize()==before,"failed replacement deleted source");assets.items[1].partsJson=replacement.partsJson;
    auto* wire=cJSON_Parse(R"({"name":"External wire","components":[{"type":"PalmPropPart","Root":0}]})");
    cJSON_SetNumberValue(get(cJSON_GetArrayItem(get(wire,"components"),0),"Root"),ids[0]);auto external=doc.add(wire);
    before=doc.serialize();check(!assets.replace(doc,ids[0],1)&&doc.serialize()==before,"replacement broke external reference");doc.remove(external);
    check(assets.replace(doc,ids[1],1),assets.error.c_str());check(!doc.find(ids[0])&&!doc.find(ids[1]),"replacement left old assembly");
    auto* entity=cJSON_GetArrayItem(get(doc.scene,"entities"),0);
    check(get(entity,"body"),"replacement via visual child lost assembly collision");
    check(std::abs(cJSON_GetArrayItem(get(entity,"position"),1)->valuedouble-4.35)<.0001,"replacement did not retain supporting surface");
    check(doc.undo(),"replacement undo failed");check(doc.find(ids[0])&&doc.find(ids[1]),"undo did not restore source assembly");
    auto dynamic=assets.place(doc,0,ground,0,1,0,2);check(dynamic.size()==2,"dynamic placement failed");
    check(std::string(edString(get(doc.find(dynamic[0]),"body"),"type"))=="dynamic","dynamic body lost");
    auto* part=cJSON_GetArrayItem(get(doc.find(dynamic[1]),"components"),0);check(edNumber(part,"Root")==dynamic[0],"dynamic visual part not wired");
    // Source-measured Office clock: front +Z, backing Z=0, center-mounted pivot.
    EditorAsset clock=original;clock.id="clock";clock.name="Office clock";
    clock.min[0]=-.195647488f;clock.min[1]=-.18607193f;clock.min[2]=0;
    clock.max[0]=.195647469f;clock.max[1]=.186071949f;clock.max[2]=.0541722775f;assets.items.push_back(clock);
    const float aim[3]={7,1.8f,-9};EditorPlacementPose pose;
    const float normals[][3]={{0,0,1},{0,0,-1},{1,0,0},{-1,0,0},{.6f,0,.8f},{.6f,.3f,.74161985f}};
    for(const auto& normal:normals){
        check(assets.calculateSurfacePose(2,aim,normal,pose,0,1.7f),assets.error.c_str());
        check(pose.mountMode==EditorMountMode::Wall,"auto did not select wall mounting");checkSupport(clock,pose,aim,normal,.003,true);
        auto front=turn(pose.rotation,{0,0,1}),up=turn(pose.rotation,{0,1,0});
        for(int k=0;k<3;k++)check(std::abs(front[k]-normal[k])<.00002,"clock face points into or across wall");
        const double upLen=std::sqrt(1-normal[1]*normal[1]);for(int k=0;k<3;k++)check(std::abs(up[k]-((k==1?1.:0.)-normal[k]*normal[1])/upLen)<.00002,"clock lost upright frame on tilted wall");
        check(assets.calculateSurfacePose(2,aim,normal,pose,90,2,.004f,.001f),assets.error.c_str());checkSupport(clock,pose,aim,normal,.003,true);
        front=turn(pose.rotation,{0,0,1});for(int k=0;k<3;k++)check(std::abs(front[k]-normal[k])<.00002,"in-plane rotation broke wall alignment");
    }
    const float wall[3]={0,0,1};
    for(auto axis:{EditorMountAxis::NegativeZ,EditorMountAxis::PositiveX,EditorMountAxis::NegativeX,EditorMountAxis::PositiveY,EditorMountAxis::NegativeY}){
        check(assets.calculateSurfacePose(2,aim,wall,pose,0,1,.003f,0,EditorMountMode::Wall,axis),assets.error.c_str());checkSupport(clock,pose,aim,wall,.003,true);
        Vector front=axis==EditorMountAxis::NegativeZ?Vector{0,0,-1}:axis==EditorMountAxis::PositiveX?Vector{1,0,0}:axis==EditorMountAxis::NegativeX?Vector{-1,0,0}:axis==EditorMountAxis::PositiveY?Vector{0,1,0}:Vector{0,-1,0};
        front=turn(pose.rotation,front);check(std::abs(front[2]-1)<.00002,"mount axis override did not face outward");
    }
    const float floor[3]={0,1,0},slope[3]={.4f,.91651514f,0},ceiling[3]={0,-1,0};
    check(assets.calculateSurfacePose(0,ground,floor,pose,90,2,0,.25f),assets.error.c_str());check(std::abs(pose.position[1]-3.15f)<.00002,"floor support changed legacy burial behavior");checkSupport(original,pose,ground,floor,-.25,false);
    check(assets.calculateSurfacePose(0,ground,slope,pose,32,1,.002f),assets.error.c_str());checkSupport(original,pose,ground,slope,.002,false);check(std::abs(turn(pose.rotation,{0,1,0})[1]-1)<.00002,"floor prop tilted with terrain");
    check(assets.calculateSurfacePose(0,ground,ceiling,pose,17,1,.002f),assets.error.c_str());check(pose.mountMode==EditorMountMode::Ceiling,"auto did not select ceiling mounting");checkSupport(original,pose,ground,ceiling,.002,false);check(std::abs(turn(pose.rotation,{0,1,0})[1]-1)<.00002,"ceiling prop was turned upside down");
    check(assets.calculateSurfacePose(2,aim,floor,pose,0,1,.003f,0,EditorMountMode::Wall),assets.error.c_str());checkSupport(clock,pose,aim,floor,.003,true);
    check(!assets.calculateSurfacePose(2,aim,wall,pose,0,1,0,0,EditorMountMode::Floor),"floor mode accepted vertical support");
    const float invalid[3]={0,0,0};check(!assets.calculateSurfacePose(2,aim,invalid,pose),"zero normal accepted");
    check(assets.calculateSurfacePose(2,aim,normals[4],pose,27,1.3f),assets.error.c_str());
    before=doc.serialize();auto mounted=assets.placePose(doc,2,pose,1);check(mounted.size()==2,"mounted assembly lost visual parts");
    for(auto id:mounted)for(int k=0;k<4;k++)check(std::abs(cJSON_GetArrayItem(get(doc.find(id),"rotation"),k)->valuedouble-pose.rotation[k])<.00001,"committed model differs from preview rotation");
    check(doc.undo()&&doc.serialize()==before,"wall placement did not undo atomically");check(doc.redo(),"wall placement redo failed");
    EditorPlacementPose arbitrary;arbitrary.position[1]=4;arbitrary.rotation[0]=.70710678f;arbitrary.rotation[3]=.70710678f;
    arbitrary.scale[0]=2;arbitrary.scale[1]=3;arbitrary.scale[2]=4;
    auto tilted=assets.placePose(doc,0,arbitrary,2);check(tilted.size()==2,"arbitrary dynamic compound placement failed");
    auto* prop=cJSON_GetArrayItem(get(doc.find(tilted[0]),"components"),0);
    check(std::abs(edNumber(prop,"HalfHeight")-2)<.00002,"rotated nonuniform dynamic bounds are wrong");
    check(cJSON_Compare(get(doc.find(tilted[0]),"rotation"),get(doc.find(tilted[1]),"rotation"),1),"compound children do not share arbitrary root rotation");
    check(doc.save(),doc.error.c_str());EditorDocument reopened;check(reopened.load(root.string()),reopened.error.c_str());check(cJSON_Compare(doc.scene,reopened.scene,1),"wall placement did not survive save/reopen");
    const auto saved=doc.serialize();pose.rotation[0]=std::numeric_limits<float>::quiet_NaN();check(assets.placePose(doc,2,pose,1).empty()&&doc.serialize()==saved,"invalid pose mutated document");
    fs::create_directories(root/"models/palmcity");
    std::ofstream(root/"models/palmcity/catalog.json")<<R"({"mount-test":{"original":"Picture","parts":[{"glb":"part.glb"}],"min":[-1,-2,0],"max":[1,2,0.1],"editorPlacement":{"frontAxis":"-x"}}})";
    EditorAssets configured;check(configured.load(root.string(),root.string()),"mount metadata catalog failed to load");check(configured.items.front().mountAxis==EditorMountAxis::NegativeX,"catalog mounting axis metadata was ignored");configured.shutdown();
    std::cout<<"EDITOR_ASSETS: PASS (floor/wall/ceiling support, source axes, tilted planes, arbitrary poses, multipart physics, replacement, undo/save)\n";return 0;
}catch(const std::exception& e){std::cerr<<"EDITOR_ASSETS: FAIL "<<e.what()<<'\n';return 1;}}
