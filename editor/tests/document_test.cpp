#include "../editor_document.h"
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <stdexcept>
namespace fs=std::filesystem;
static void require(bool ok,const char* what){if(!ok)throw std::runtime_error(what);}
static void write(const fs::path& p,const std::string& s){std::ofstream f(p);f<<s;}
static std::string read(const fs::path& p){std::ifstream f(p);return {std::istreambuf_iterator<char>(f),{}};}
static cJSON* get(cJSON* o,const char* k){return cJSON_GetObjectItemCaseSensitive(o,k);}
static float y(cJSON* e){return (float)cJSON_GetArrayItem(get(e,"position"),1)->valuedouble;}
int main(int argc,char** argv){try{
    require(argc>1,"fixture directory argument required");const fs::path dir=fs::absolute(argv[1]);fs::create_directories(dir);
    write(dir/"project.json",R"({"sgpu":{"scene":"scene.json"}})");
    write(dir/"scene.json",R"({"schema":1,"futureExtension":{"keep":true},"meshes":[{"name":"chair","primitive":"box"}],"materials":[],"entities":[{"id":10,"name":"Door anchor","position":[0,0,0]},{"id":11,"name":"Door leaf","mesh":"chair","position":[1,0,0],"rotation":[0,0,0,1],"scale":[1,1,1],"components":[{"type":"PalmDoor","Anchor":10,"Hinge":[0,1,0],"LocalHinge":[-1,1,0],"ClosedRight":[1,0,0],"Width":2,"Height":3}]},{"id":12,"name":"Chair","mesh":"chair","position":[3,0,0],"custom":{"foo":42}},{"id":13,"name":"Disposable","mesh":"chair","position":[4,0,0]}]})");
    EditorDocument d;require(d.load(dir.string()),d.error.c_str());require(!d.dirty,"fresh document dirty");
    require(d.externalReferencers({10})==std::vector<uint32_t>{11},"external reference scan missing door");
    require(d.externalReferencers({10,11}).empty(),"assembly reports internal reference as external");
    d.checkpoint("Move chair");float p[]={3,2,0};d.setTransform(12,p,nullptr,nullptr);require(y(d.find(12))==2,"move not applied");require(d.undo(),"undo failed");require(y(d.find(12))==0&&!d.dirty,"undo did not restore clean baseline");require(d.redo(),"redo failed");require(y(d.find(12))==2,"redo position wrong");
    cJSON_AddBoolToObject(d.find(12),"editorLocked",true);cJSON_AddStringToObject(d.find(12),"editorCollection","Terrace");
    cJSON_AddStringToObject(d.find(10),"editorAssembly","door-set");cJSON_AddStringToObject(d.find(11),"editorAssembly","door-set");d.changed();
    d.checkpoint("Duplicate door");auto copied=d.duplicate({10,11,10});require(copied.size()==2,"duplicate assembly must deduplicate selection");
    require(std::string(edString(d.find(copied[0]),"editorAssembly"))==edString(d.find(copied[1]),"editorAssembly"),"duplicate parts lost grouping");
    require(std::string(edString(d.find(copied[0]),"editorAssembly"))!="door-set","duplicate shares original assembly");
    cJSON* leaf=nullptr;for(auto i:copied)if(get(d.find(i),"components"))leaf=d.find(i);require(leaf,"duplicate leaf missing");
    auto* component=cJSON_GetArrayItem(get(leaf,"components"),0);require(edNumber(component,"Anchor")==copied[0],"duplicate reference not remapped");
    require(edNumber(component,"JointSlot")==1,"duplicate door reused original hinge joint");
    d.checkpoint("Delete object");require(d.remove(13),"remove failed");require(!d.find(13),"delete remained");
    auto* resources=get(d.scene,"meshes");cJSON_AddItemToArray(resources,cJSON_Parse(R"({"name":"new","gltf":"new.glb"})"));d.changed();
    require(d.save(),d.error.c_str());require(!d.dirty,"save remained dirty");require(fs::exists(dir/"scene.generated.json"),"missing baseline file");
    const auto saved=d.serialize();EditorDocument reopened;require(reopened.load(dir.string()),reopened.error.c_str());
    require(cJSON_Compare(d.scene,reopened.scene,1),"save/reopen changed scene");require(edNumber(get(reopened.find(12),"custom"),"foo")==42,"unknown property lost");
    require(cJSON_IsTrue(get(reopened.find(12),"editorLocked"))&&std::string(edString(reopened.find(12),"editorCollection"))=="Terrace","saved authoring metadata lost");
    require(get(reopened.scene,"futureExtension"),"unknown root metadata lost");require(cJSON_GetArraySize(get(reopened.scene,"meshes"))==2,"new mesh lost");
    // Rebuild renumbers runtime IDs and inserts an unrelated object. Persistent
    // keys retain edits, deletions, custom resources and references to anchors.
    auto* base=cJSON_Parse(read(dir/"scene.generated.json").c_str());cJSON* e=nullptr;
    cJSON_ArrayForEach(e,get(base,"entities")){auto* n=get(e,"id");cJSON_SetNumberValue(n,n->valuedouble+500);auto* c=cJSON_GetArrayItem(get(e,"components"),0);if(c&&get(c,"Anchor"))cJSON_SetNumberValue(get(c,"Anchor"),510);}
    cJSON_AddItemToArray(get(base,"entities"),cJSON_Parse(R"({"id":600,"name":"New unrelated object","editorId":"generated:New unrelated object#0","position":[0,0,0]})"));
    char* text=cJSON_Print(base);write(dir/"scene.generated.json",text);cJSON_free(text);cJSON_Delete(base);
    require(reopened.load(dir.string()),reopened.error.c_str());require(reopened.conflicts.empty(),"unrelated rebuild produced conflict");require(y(reopened.find(512))==2,"rebuild lost chair move");require(!reopened.find(513),"rebuild lost deletion");require(reopened.find(600),"rebuild lost new generated object");
    require(reopened.save(),reopened.error.c_str());
    // Selected play-mode application ignores all other physically moved objects.
    auto* runtime=cJSON_Duplicate(reopened.scene,1);cJSON_ArrayForEach(e,get(runtime,"entities")){auto* a=get(e,"position");if(a)cJSON_SetNumberValue(cJSON_GetArrayItem(a,1),9);}
    text=cJSON_PrintUnformatted(runtime);require(reopened.applyRuntimeTransforms(text,{512}),"selected play transform failed");cJSON_free(text);cJSON_Delete(runtime);
    require(y(reopened.find(512))==9&&y(reopened.find(510))==0,"play apply touched unselected object");require(reopened.undo(),"play transform undo failed");
    // Pose-aware component changes keep analytic doors/windows with their mesh.
    float doorP[]={2,0,0};reopened.setTransform(511,doorP,nullptr,nullptr);component=cJSON_GetArrayItem(get(reopened.find(511),"components"),0);
    require(std::abs(cJSON_GetArrayItem(get(component,"Hinge"),0)->valuedouble-1)<1e-5,"door hinge did not translate");
    float pitch[]={.70710678f,0,0,.70710678f};auto before=reopened.serialize();reopened.setTransform(511,nullptr,pitch,nullptr);require(reopened.serialize()==before&&!reopened.error.empty(),"unsupported tilted door was allowed");
    const auto revision=reopened.revision;const bool dirty=reopened.dirty;
    require(!reopened.setTransforms({{512,{8,8,8},{},{}},{511,{}, {pitch[0],pitch[1],pitch[2],pitch[3]}, {}}}),"group allowed unsupported member");
    require(reopened.serialize()==before&&reopened.revision==revision&&reopened.dirty==dirty,"failed group transform was not atomic");
    require(!reopened.setTransforms({{512,{1,2},{},{}}})&&reopened.serialize()==before,"invalid vector accepted");
    const auto activeLayer=reopened.layerPath,layerBefore=read(dir/"editor.scene.json"),runtimeBefore=read(dir/"scene.json");
    require(reopened.saveAs((dir/"export.json").string()),reopened.error.c_str());
    require(reopened.layerPath==activeLayer&&reopened.dirty==dirty,"export switched layer or marked document clean");
    require(read(dir/"editor.scene.json")==layerBefore&&read(dir/"scene.json")==runtimeBefore,"export mutated project files");
    require(!reopened.saveAs((dir/"project.json").string()),"export allowed overwriting project config");
    // External edits must not be overwritten.
    write(dir/"editor.scene.json",read(dir/"editor.scene.json")+"\n");require(!reopened.save(),"external edit was overwritten");
    require(reopened.load(dir.string()),reopened.error.c_str());
    // Repeated-name/position identity divergence must refuse ambiguous edits.
    base=cJSON_Parse(read(dir/"scene.generated.json").c_str());cJSON_ArrayForEach(e,get(base,"entities"))if(edNumber(e,"id")==512)cJSON_SetNumberValue(cJSON_GetArrayItem(get(e,"position"),0),99);
    text=cJSON_Print(base);write(dir/"scene.generated.json",text);cJSON_free(text);cJSON_Delete(base);
    require(reopened.load(dir.string()),reopened.error.c_str());require(!reopened.conflicts.empty(),"generator identity conflict not detected");require(!reopened.save(),"conflicted edits were overwritten");
    const auto conflictedLayer=read(dir/"editor.scene.json");require(reopened.resolveConflictsUseGenerated(),reopened.error.c_str());
    require(reopened.conflicts.empty()&&reopened.dirty,"resolution did not clear conflict and mark dirty");
    bool archived=false;for(const auto& entry:fs::directory_iterator(dir))if(entry.path().filename().string().find(".conflicts-")!=std::string::npos){require(read(entry.path())==conflictedLayer,"conflict archive changed saved edits");archived=true;}
    require(archived,"conflict resolution did not archive original edits");require(reopened.save(),reopened.error.c_str());
    require(reopened.load(dir.string())&&reopened.conflicts.empty(),"resolution did not survive reopen");
    write(dir/"scene.generated.json",read(dir/"scene.generated.json")+"\n");require(!reopened.save(),"stale generator baseline was overwritten");
    // An absent persistent target must never bind an old number reused by another entity.
    const auto refsDir=dir/"references";fs::create_directories(refsDir);write(refsDir/"project.json",R"({"sgpu":{"scene":"scene.json"}})");
    write(refsDir/"scene.json",R"({"entities":[{"id":10,"name":"New unrelated","editorId":"generated:New#0"}],"meshes":[{"name":"wall","gltf":"new.glb"}],"materials":[]})");
    write(refsDir/"editor.scene.json",R"({"schema":1,"referenceIds":{"10":"generated:Missing#0"},"added":[{"id":1000000,"editorId":"manual:ref","components":[{"type":"PalmDoor","Anchor":10}]}],"resources":{"meshes":[{"name":"wall","gltf":"override.glb"}]},"resourceBases":{"meshes":{"wall":{"name":"wall","gltf":"old.glb"}}}})");
    EditorDocument missing;require(missing.load(refsDir.string()),missing.error.c_str());require(missing.conflicts.size()==2,"missing reference and resource conflicts not detected");
    require(edNumber(cJSON_GetArrayItem(get(missing.find(1000000),"components"),0),"Anchor")==0,"lost reference bound unrelated entity");
    require(std::string(edString(cJSON_GetArrayItem(get(missing.scene,"meshes"),0),"gltf"))=="new.glb","resource conflict overwrote generated resource");
    std::cout<<"EDITOR_DOCUMENT_TEST: PASS (undo/redo, references, resources, save/reopen, regeneration, play isolation, assembly transforms, conflicts)\n";
    return 0;
}catch(const std::exception& e){std::cerr<<"EDITOR_DOCUMENT_TEST: FAIL "<<e.what()<<"\n";return 1;}}
