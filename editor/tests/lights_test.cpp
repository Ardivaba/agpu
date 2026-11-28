#include "../editor_lights.h"
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <stdexcept>
namespace fs=std::filesystem;
static void require(bool value,const char* message){if(!value)throw std::runtime_error(message);}
static cJSON* get(const cJSON* o,const char* key){return cJSON_GetObjectItemCaseSensitive(o,key);}
static cJSON* component(const cJSON* e,const char* type){cJSON*c=nullptr;cJSON_ArrayForEach(c,get(e,"components"))if(std::string(edString(c,"type"))==type)return c;return nullptr;}
static void vectorNear(const cJSON* o,const char* field,std::initializer_list<float> expected){auto*v=get(o,field);require(cJSON_IsArray(v),field);int n=0;for(float x:expected){auto*a=cJSON_GetArrayItem(v,n++);if(!a||std::abs(a->valuedouble-x)>.0001)throw std::runtime_error(std::string(field)+" mismatch at "+std::to_string(n-1));}}
static bool contains(const std::vector<uint32_t>& ids,uint32_t id){for(auto n:ids)if(n==id)return true;return false;}
int main(int argc,char**argv){try{
    require(argc>1,"Fixture directory required");fs::path folder=fs::absolute(argv[1]);fs::create_directories(folder);
    std::ofstream(folder/"project.json")<<R"({"sgpu":{"scene":"scene.json"}})";
    std::ofstream(folder/"scene.json")<<R"({"schema":1,"meshes":[],"materials":[],"entities":[
      {"id":1,"name":"Lights system","components":[{"type":"SyntyLights"}]},
      {"id":10,"name":"Lamp furniture","position":[10,2,20],"rotation":[0,0.7071067812,0,0.7071067812],"scale":[2,3,4]},
      {"id":11,"name":"Existing prop piece","position":[10,2,20],"components":[{"type":"PalmPropPart","Root":10,"Offset":[0,0,0]}]},
      {"id":12,"name":"Locked furniture","editorLocked":true,"position":[0,0,0]}
    ]})";
    EditorDocument doc;std::string error;require(doc.load(folder.string()),doc.error.c_str());require(EditorLights::available(doc,error),error.c_str());auto baseline=doc.serialize();
    EditorLights::Settings point;point.position={3,4,5};uint32_t pointId=EditorLights::create(doc,point,error);require(pointId,error.c_str());require(EditorLights::isLight(doc,pointId),"Point light not recognized");
    auto* lamp=component(doc.find(pointId),"SyntyLamp");vectorNear(doc.find(pointId),"position",{3,4,5});vectorNear(lamp,"Direction",{0,0,0});vectorNear(lamp,"Tint",{1,.85f,.6f,1});require(edNumber(lamp,"Cone")==0,"Point light has spot cone");require(!get(doc.find(pointId),"body")&&!get(doc.find(pointId),"mesh"),"Light created arbitrary geometry or collider");
    require(doc.undo(),"Create undo failed");require(doc.serialize()==baseline,"Create undo changed baseline");require(doc.redo(),"Create redo failed");require(doc.find(pointId),"Create redo lost ID");
    EditorLights::Settings spot;spot.spot=true;spot.root=10;spot.offset={1,2,3};spot.direction={0,0,-2};spot.halfAngle=30;spot.range=22;spot.intensity=7;spot.nightOnly=true;spot.shadows=false;
    uint32_t spotId=EditorLights::create(doc,spot,error);require(spotId,error.c_str());
    lamp=component(doc.find(spotId),"SyntyLamp");vectorNear(doc.find(spotId),"position",{22,8,18});vectorNear(lamp,"Direction",{-1,0,0});vectorNear(component(doc.find(spotId),"PalmPropPart"),"Offset",{2,6,12});require(std::abs(edNumber(lamp,"Cone")-std::cos(3.141592653589793/6))<.0001,"Wrong spot cone convention");
    require(cJSON_IsTrue(get(lamp,"NightOnly"))&&cJSON_IsFalse(get(lamp,"Shadows")),"Light flags incorrect");require(contains(doc.assembly(10),spotId),"Attachment missing from root assembly");require(contains(doc.externalReferencers({10}),spotId),"Attachment Root not recognized as reference");require(EditorLights::selectedLight(doc,{10})==spotId,"Attached light unavailable from parent selection");require(EditorLights::selectedLight(doc,{pointId,10})==pointId,"Explicit light selection not preferred");
    EditorLights::Settings read;require(EditorLights::read(doc,spotId,read,error),error.c_str());require(read.root==10&&read.spot,"Read light type/root wrong");require(std::abs(read.offset[2]-3)<.0001&&std::abs(read.direction[2]+1)<.0001,"Read lost local units");
    auto unchanged=doc.serialize();auto revision=doc.revision;require(EditorLights::synchronizeAttachments(doc,error),error.c_str());require(doc.serialize()==unchanged&&doc.revision==revision,"Idle synchronization dirtied document");
    doc.checkpoint("Move parent only");float position[]={20,5,30},rotation[]={0,1,0,0},scale[]={4,6,8};doc.setTransform(10,position,rotation,scale);require(doc.error.empty(),doc.error.c_str());require(EditorLights::synchronizeAttachments(doc,error),error.c_str());
    vectorNear(doc.find(spotId),"position",{16,17,6});vectorNear(component(doc.find(spotId),"PalmPropPart"),"Offset",{4,12,24});vectorNear(component(doc.find(spotId),"SyntyLamp"),"Direction",{0,0,1});
    require(doc.undo(),"Parent undo failed");require(doc.serialize()==unchanged,"Parent and attachment did not undo together");require(doc.redo(),"Parent redo failed");require(EditorLights::synchronizeAttachments(doc,error),error.c_str());vectorNear(doc.find(spotId),"position",{16,17,6});
    // The normal assembly tool scales every part and its PalmPropPart.Offset.
    // Reconciliation uses canonical local units rather than applying that scale twice.
    doc.checkpoint("Scale assembly");require(doc.setTransforms({{10,{},{},{8,12,16}},{spotId,{12,29,-18},{},{2,2,2}}}),doc.error.c_str());require(EditorLights::synchronizeAttachments(doc,error),error.c_str());vectorNear(component(doc.find(spotId),"PalmPropPart"),"Offset",{8,24,48});vectorNear(doc.find(spotId),"position",{12,29,-18});require(doc.undo(),"Assembly undo failed");
    // Validate before checkpoint or mutation; bad user input cannot consume undo.
    unchanged=doc.serialize();auto undoLabel=doc.undoLabel();revision=doc.revision;auto invalid=spot;invalid.range=std::numeric_limits<float>::quiet_NaN();require(!EditorLights::update(doc,spotId,invalid,error),"NaN accepted");require(!error.empty()&&doc.serialize()==unchanged&&doc.revision==revision&&doc.undoLabel()==undoLabel,"Invalid update mutated history");
    invalid=spot;invalid.root=12;require(!EditorLights::create(doc,invalid,error),"Attached to locked object");invalid.root=spotId;require(!EditorLights::update(doc,spotId,invalid,error),"Self attachment accepted");invalid=spot;invalid.direction={0,0,0};require(!EditorLights::update(doc,spotId,invalid,error),"Zero spot direction accepted");
    require(EditorLights::read(doc,spotId,read,error),error.c_str());read.offset={-.5f,1,0};read.tint={.2f,.5f,1};read.intensity=12;require(EditorLights::update(doc,spotId,read,error),error.c_str());vectorNear(doc.find(spotId),"position",{22,11,30});vectorNear(component(doc.find(spotId),"PalmPropPart"),"Offset",{-2,6,0});
    // Nested parent lights are evaluated in dependency order, with cycle rejection.
    EditorLights::Settings nested; nested.root=spotId;nested.offset={0,1,0};uint32_t nestedId=EditorLights::create(doc,nested,error);require(nestedId,error.c_str());auto cycle=read;cycle.root=nestedId;require(!EditorLights::update(doc,spotId,cycle,error),"Parent cycle accepted");
    doc.checkpoint("Move nested parent");position[0]=25;doc.setTransform(10,position,nullptr,nullptr);require(EditorLights::synchronizeAttachments(doc,error),error.c_str());vectorNear(doc.find(spotId),"position",{27,11,30});vectorNear(doc.find(nestedId),"position",{27,12,30});
    // Duplicate references must point at the duplicated root, never the original.
    doc.checkpoint("Duplicate lit furniture");auto copies=doc.duplicate(doc.assembly(10));uint32_t copiedParent=0,copiedLamp=0;for(auto id:copies){if(std::string(edString(doc.find(id),"name"))=="Lamp furniture copy")copiedParent=id;if(component(doc.find(id),"SyntyLamp")&&get(doc.find(id),"editorLight")&&edNumber(component(doc.find(id),"PalmPropPart"),"Root")!=spotId)copiedLamp=id;}require(copiedParent&&copiedLamp,"Duplicate missing lamp or root");require(contains(copies,uint32_t(edNumber(component(doc.find(copiedLamp),"PalmPropPart"),"Root"))),"Duplicate kept old attachment root");require(EditorLights::synchronizeAttachments(doc,error),error.c_str());
    require(doc.save(),doc.error.c_str());EditorDocument reopened;require(reopened.load(folder.string()),reopened.error.c_str());require(cJSON_Compare(doc.scene,reopened.scene,true),"Light save/reopen changed data");auto saved=reopened.serialize();require(EditorLights::synchronizeAttachments(reopened,error),error.c_str());require(saved==reopened.serialize(),"Reload sync changed offsets");
    require(EditorLights::read(reopened,spotId,read,error),error.c_str());read.root=0;read.direction={0,0,1};require(EditorLights::update(reopened,spotId,read,error),error.c_str());require(!component(reopened.find(spotId),"PalmPropPart")&&!get(reopened.find(spotId),"editorLight"),"Detach left attachment behind");vectorNear(component(reopened.find(spotId),"SyntyLamp"),"Direction",{0,0,1});
    EditorDocument unsupported;unsupported.scene=cJSON_Parse(R"({"entities":[]})");require(!EditorLights::create(unsupported,point,error)&&!unsupported.dirty,"Unsupported renderer accepted light");
    std::cout<<"EDITOR_LIGHTS: PASS (point/spot schema, local offsets, parent TRS, assembly scaling, nested follow, cycle/invalid-input rejection, undo/redo, duplication, save/reopen, detach)\n";
    return 0;
}catch(const std::exception& e){std::cerr<<"EDITOR_LIGHTS: FAIL: "<<e.what()<<"\n";return 1;}}
