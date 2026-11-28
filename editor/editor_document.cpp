#include "editor_document.h"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <set>
#include <sstream>
#include <stdexcept>
#include <unordered_map>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#endif

namespace fs=std::filesystem;
namespace {
using J=cJSON;
J* get(const J* o,const char* k){return cJSON_GetObjectItemCaseSensitive(o,k);}
J* copy(const J* j){return j?cJSON_Duplicate(j,1):nullptr;}
std::string json(const J* j){if(!j)return "";char* p=cJSON_PrintUnformatted(j);std::string s=p?p:"";cJSON_free(p);return s;}
std::string pretty(const J* j){char* p=cJSON_Print(j);std::string s=p?p:"";cJSON_free(p);return s+"\n";}
bool eq(const J* a,const J* b){return (!a&&!b)||(a&&b&&cJSON_Compare(a,b,1));}
void put(J* o,const char* k,J* v){if(!v)return;cJSON_DeleteItemFromObjectCaseSensitive(o,k);cJSON_AddItemToObject(o,k,v);}
void str(J* o,const char* k,const std::string& v){put(o,k,cJSON_CreateString(v.c_str()));}
void num(J* o,const char* k,double v){put(o,k,cJSON_CreateNumber(v));}
std::string read(const fs::path& p){std::ifstream f(p,std::ios::binary);if(!f)throw std::runtime_error("Cannot read "+p.string());std::ostringstream s;s<<f.rdbuf();auto r=s.str();if(r.size()>=3&&(unsigned char)r[0]==0xef)r.erase(0,3);return r;}
J* parse(const std::string& s){J* j=cJSON_ParseWithOpts(s.c_str(),nullptr,1);if(!j)throw std::runtime_error("Invalid JSON document");return j;}
std::string id(const J* e){return edString(e,"editorId");}
uint32_t numberId(const J* e){return (uint32_t)edNumber(e,"id");}
void identities(J* scene){
    std::map<std::string,int> counts;std::set<std::string> seen;std::set<uint32_t> numbers;
    if(!cJSON_IsArray(get(scene,"entities")))throw std::runtime_error("Scene must contain an entities array");
    J* e=nullptr;cJSON_ArrayForEach(e,get(scene,"entities")){
        const auto n=edNumber(e,"id",-1);
        if(!std::isfinite(n)||n<0||n>4294967295.0||std::floor(n)!=n||!numbers.insert((uint32_t)n).second)throw std::runtime_error("Invalid or duplicate runtime entity ID");
        std::string logical=edString(e,"editorKey",edString(e,"name",edString(e,"mesh","Entity")));
        int occurrence=counts[logical]++;
        if(id(e).empty())str(e,"editorId","generated:"+logical+"#"+std::to_string(occurrence));
        if(!seen.insert(id(e)).second)throw std::runtime_error("Duplicate persistent editor identity: "+id(e));
    }
}
const std::set<std::string> refs={"Anchor","Root","Lift","Cabinet","Station","Target","Parent","Owner","Entity","GameObject","HeldObject","parent","parentId","entity","entityId","bodyA","bodyB","entityA","entityB","connectedBody"};
void remap(J* j,const std::map<uint32_t,uint32_t>& ids,const char* field="",std::vector<std::string>* conflicts=nullptr){
    if(cJSON_IsNumber(j)&&refs.count(field)){auto it=ids.find((uint32_t)j->valuedouble);if(it!=ids.end()){
        if(!it->second&&it->first&&conflicts)conflicts->push_back(std::string("Missing referenced object for ")+field+" (previous ID "+std::to_string(it->first)+")");
        cJSON_SetNumberValue(j,it->second);
    }return;}
    for(J* c=j?j->child:nullptr;c;c=c->next)remap(c,ids,c->string?c->string:field,conflicts);
}
bool sameIdentity(const J* e,const J* base){
    if(!base)return true;
    for(const char* k:{"position","mesh","name"})if(!eq(get(e,k),get(base,k)))return false;
    return true;
}
J* identity(const J* e){J* j=cJSON_CreateObject();for(const char* k:{"position","mesh","name"})if(get(e,k))put(j,k,copy(get(e,k)));return j;}
void patch(J* target,const J* change,const std::string& key,std::vector<std::string>& conflicts,const std::map<uint32_t,uint32_t>& ids){
    J* expected=copy(get(change,"base")),*values=copy(get(change,"set"));remap(expected,ids);remap(values,ids,"",&conflicts);
    std::set<std::string> keys;for(J* v=values?values->child:nullptr;v;v=v->next)keys.insert(v->string);
    J* v=nullptr;cJSON_ArrayForEach(v,get(change,"unset"))if(cJSON_IsString(v))keys.insert(v->valuestring);
    for(auto& k:keys){auto* old=get(expected,k.c_str()),*now=get(target,k.c_str()),*wanted=get(values,k.c_str());
        if(!eq(now,old)&&!eq(now,wanted)){conflicts.push_back(key+": generator also changed "+k);continue;}
        cJSON_DeleteItemFromObjectCaseSensitive(target,k.c_str());if(wanted)put(target,k.c_str(),copy(wanted));
    }
    cJSON_Delete(expected);cJSON_Delete(values);
}
J* delta(const J* base,const J* current,const std::set<std::string>& skip){
    J* change=cJSON_CreateObject(),*original=cJSON_CreateObject(),*set=cJSON_CreateObject(),*unset=cJSON_CreateArray();
    std::set<std::string> keys;for(const J* v=base?base->child:nullptr;v;v=v->next)keys.insert(v->string);for(const J* v=current?current->child:nullptr;v;v=v->next)keys.insert(v->string);
    bool any=false;for(auto& k:keys){if(skip.count(k))continue;auto* a=get(base,k.c_str()),*b=get(current,k.c_str());if(eq(a,b))continue;any=true;
        if(a)put(original,k.c_str(),copy(a));if(b)put(set,k.c_str(),copy(b));else cJSON_AddItemToArray(unset,cJSON_CreateString(k.c_str()));
    }
    if(!any){cJSON_Delete(change);cJSON_Delete(original);cJSON_Delete(set);cJSON_Delete(unset);return nullptr;}
    put(change,"base",original);put(change,"set",set);put(change,"unset",unset);return change;
}
void atomicWrite(const fs::path& path,const std::string& contents){
    if(!path.parent_path().empty())fs::create_directories(path.parent_path());
    fs::path tmp=path;tmp+="."+std::to_string(std::chrono::high_resolution_clock::now().time_since_epoch().count())+".tmp";
    {std::ofstream f(tmp,std::ios::binary|std::ios::trunc);if(!f)throw std::runtime_error("Cannot write "+tmp.string());f.write(contents.data(),(std::streamsize)contents.size());f.flush();if(!f)throw std::runtime_error("Write failed for "+tmp.string());}
    if(fs::exists(path)){auto backup=path;backup+=".bak";fs::copy_file(path,backup,fs::copy_options::overwrite_existing);}
#ifdef _WIN32
    if(!MoveFileExW(tmp.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))throw std::runtime_error("Could not replace "+path.string()+" (file may be open)");
#else
    fs::rename(tmp,path);
#endif
}
std::string manualId(){static std::atomic<uint64_t> serial{0};return "manual:"+std::to_string(std::chrono::high_resolution_clock::now().time_since_epoch().count())+"-"+std::to_string(++serial);}
J* array(const float* a,int n){J* j=cJSON_CreateArray();for(int i=0;i<n;i++)cJSON_AddItemToArray(j,cJSON_CreateNumber(a[i]));return j;}
struct V3{float x,y,z;V3 operator+(V3 b)const{return{x+b.x,y+b.y,z+b.z};}V3 operator-(V3 b)const{return{x-b.x,y-b.y,z-b.z};}V3 operator*(V3 b)const{return{x*b.x,y*b.y,z*b.z};}};
V3 vec(const J* j,V3 fallback={0,0,0}){if(!cJSON_IsArray(j)||cJSON_GetArraySize(j)<3)return fallback;return{(float)cJSON_GetArrayItem(j,0)->valuedouble,(float)cJSON_GetArrayItem(j,1)->valuedouble,(float)cJSON_GetArrayItem(j,2)->valuedouble};}
void setvec(J* j,const char* k,V3 v){float a[]={v.x,v.y,v.z};put(j,k,array(a,3));}
V3 rotate(const float q[4],V3 v){V3 u{q[0],q[1],q[2]};V3 t{2*(u.y*v.z-u.z*v.y),2*(u.z*v.x-u.x*v.z),2*(u.x*v.y-u.y*v.x)};return{v.x+q[3]*t.x+u.y*t.z-u.z*t.y,v.y+q[3]*t.y+u.z*t.x-u.x*t.z,v.z+q[3]*t.z+u.x*t.y-u.y*t.x};}
V3 normalized(V3 v){float n=std::sqrt(v.x*v.x+v.y*v.y+v.z*v.z);return n>1e-8f?V3{v.x/n,v.y/n,v.z/n}:V3{0,0,1};}
}

struct EditorDocument::Impl {
    J* base=nullptr;
    std::string scenePath,basePath,saved,layerDisk,baseDisk,sceneDisk;
    bool hadBase=false;
    uint32_t maxJoints=128;
    struct History{std::string text,label;};std::vector<History> undo,redo;
    ~Impl(){cJSON_Delete(base);}
};
EditorDocument::EditorDocument():impl(new Impl){}
EditorDocument::~EditorDocument(){cJSON_Delete(scene);delete impl;}

bool EditorDocument::load(const std::string& project){
    error.clear();conflicts.clear();
    try{
        fs::path p=fs::absolute(fs::u8path(project));if(fs::is_directory(p))p/="project.json";
        J* config=parse(read(p));auto* runtime=get(config,"sgpu");std::string relative=edString(runtime,"scene","scene.json");
        const uint32_t maxJoints=(uint32_t)edNumber(get(runtime,"physics"),"maxJoints",128);cJSON_Delete(config);
        fs::path sceneFile=p.parent_path()/fs::u8path(relative);if(!fs::exists(sceneFile))throw std::runtime_error("Scene file not found: "+sceneFile.string());
        fs::path baseline=sceneFile.parent_path()/(sceneFile.stem().string()+".generated.json");
        const bool hadBase=fs::exists(baseline);const auto baseDisk=read(hadBase?baseline:sceneFile);
        J* base=parse(baseDisk);identities(base);
        J* working=copy(base);std::string layerFile=(p.parent_path()/"editor.scene.json").string();
        std::string layerDisk;J* layer=nullptr;
        if(fs::exists(layerFile)){layerDisk=read(layerFile);layer=parse(layerDisk);if(edNumber(layer,"schema")!=1){cJSON_Delete(base);cJSON_Delete(working);cJSON_Delete(layer);throw std::runtime_error("Unsupported editor layer schema");}}
        if(layer){
            std::map<std::string,J*> byKey;std::map<std::string,uint32_t> byId;std::set<uint32_t> used;J* e=nullptr;
            cJSON_ArrayForEach(e,get(working,"entities")){byKey[id(e)]=e;byId[id(e)]=numberId(e);used.insert(numberId(e));}
            uint32_t next=1000000;std::vector<J*> added;
            std::set<uint32_t> jointSlots;J* component=nullptr;
            cJSON_ArrayForEach(e,get(working,"entities"))cJSON_ArrayForEach(component,get(e,"components"))if(std::string(edString(component,"type"))=="PalmDoor")jointSlots.insert((uint32_t)edNumber(component,"JointSlot"));
            cJSON_ArrayForEach(e,get(layer,"added")){
                if(id(e).empty()||byKey.count(id(e))){conflicts.push_back("Added identity already exists: "+id(e));continue;}
                J* a=copy(e);uint32_t n=numberId(a);while(used.count(next))next++;
                if(!n||used.count(n))num(a,"id",n=next++);used.insert(n);
                cJSON_ArrayForEach(component,get(a,"components"))if(std::string(edString(component,"type"))=="PalmDoor"){
                    uint32_t slot=(uint32_t)edNumber(component,"JointSlot");if(jointSlots.count(slot))for(slot=0;jointSlots.count(slot);slot++){}
                    if(slot>=maxJoints)conflicts.push_back("Door joint capacity exceeded: "+id(a));
                    num(component,"JointSlot",slot);jointSlots.insert(slot);
                }
                byKey[id(a)]=a;byId[id(a)]=n;added.push_back(a);cJSON_AddItemToArray(get(working,"entities"),a);
            }
            std::map<uint32_t,uint32_t> ids;
            for(J* r=get(layer,"referenceIds")?get(layer,"referenceIds")->child:nullptr;r;r=r->next)
                if(cJSON_IsString(r))ids[(uint32_t)std::stoul(r->string)]=byId.count(r->valuestring)?byId[r->valuestring]:0;
            for(auto* a:added)remap(a,ids,"",&conflicts);
            for(J* change=get(layer,"entities")?get(layer,"entities")->child:nullptr;change;change=change->next){
                auto found=byKey.find(change->string);if(found==byKey.end()){conflicts.push_back("Edited object no longer exists: "+std::string(change->string));continue;}
                if(!sameIdentity(found->second,get(change,"identity"))){conflicts.push_back("Generated object identity changed: "+std::string(change->string));continue;}
                patch(found->second,change,change->string,conflicts,ids);
            }
            cJSON_ArrayForEach(e,get(layer,"deleted")){
                std::string key=cJSON_IsString(e)?e->valuestring:id(e);auto f=byKey.find(key);if(f==byKey.end())continue;
                if(!sameIdentity(f->second,get(e,"base"))){conflicts.push_back("Deleted object identity changed: "+key);continue;}
                cJSON_Delete(cJSON_DetachItemViaPointer(get(working,"entities"),f->second));byKey.erase(f);
            }
            for(const char* kind:{"meshes","materials"}){
                auto* items=get(working,kind);if(!items){items=cJSON_CreateArray();put(working,kind,items);}
                cJSON_ArrayForEach(e,get(get(layer,"resources"),kind)){
                    J* old=nullptr;for(auto* a=items->child;a;a=a->next)if(std::string(edString(a,"name"))==edString(e,"name")){old=a;break;}
                    auto* expected=get(get(get(layer,"resourceBases"),kind),edString(e,"name"));
                    if(expected&&!eq(old,cJSON_IsNull(expected)?nullptr:expected)&&!eq(old,e)){
                        conflicts.push_back(std::string("Resource ")+kind+"/"+edString(e,"name")+": generator also changed definition");continue;
                    }
                    if(old)cJSON_Delete(cJSON_DetachItemViaPointer(items,old));cJSON_AddItemToArray(items,copy(e));
                }
            }
            if(get(layer,"scene"))patch(working,get(layer,"scene"),"Scene",conflicts,ids);cJSON_Delete(layer);
        }
        cJSON_Delete(scene);scene=working;cJSON_Delete(impl->base);impl->base=base;
        projectPath=p.string();projectDir=p.parent_path().string();layerPath=layerFile;impl->scenePath=sceneFile.string();impl->basePath=baseline.string();impl->layerDisk=layerDisk;impl->hadBase=hadBase;impl->baseDisk=baseDisk;impl->sceneDisk=read(sceneFile);
        impl->maxJoints=maxJoints;impl->saved=serialize();impl->undo.clear();impl->redo.clear();dirty=false;revision++;return true;
    }catch(const std::exception& e){error=e.what();return false;}
}

std::string EditorDocument::serializeLayer()const{
        J* layer=cJSON_CreateObject();num(layer,"schema",1);str(layer,"baseScene",fs::path(impl->basePath).filename().string());
        J* changes=cJSON_CreateObject(),*added=cJSON_CreateArray(),*deleted=cJSON_CreateArray(),*references=cJSON_CreateObject(),*resources=cJSON_CreateObject(),*resourceBases=cJSON_CreateObject();
        std::map<std::string,J*> baseline;J* e=nullptr;cJSON_ArrayForEach(e,get(impl->base,"entities"))baseline[id(e)]=e;
        std::set<std::string> present;
        cJSON_ArrayForEach(e,get(scene,"entities")){
            const auto key=id(e);if(key.empty()){cJSON_Delete(layer);throw std::runtime_error("Object has no persistent identity");}present.insert(key);
            str(references,std::to_string(numberId(e)).c_str(),key);
            auto old=baseline.find(key);
            if(old==baseline.end())cJSON_AddItemToArray(added,copy(e));
            else if(auto* change=delta(old->second,e,{"id","editorId"})){put(change,"identity",identity(old->second));put(changes,key.c_str(),change);}
        }
        for(auto& [key,e0]:baseline){if(!get(references,std::to_string(numberId(e0)).c_str()))str(references,std::to_string(numberId(e0)).c_str(),key);
            if(!present.count(key)){auto* d=cJSON_CreateObject();str(d,"editorId",key);put(d,"base",identity(e0));cJSON_AddItemToArray(deleted,d);}}
        for(const char* kind:{"meshes","materials"}){
            J* updates=cJSON_CreateArray(),*originalValues=cJSON_CreateObject();std::map<std::string,J*> originals;J* r=nullptr;cJSON_ArrayForEach(r,get(impl->base,kind))originals[edString(r,"name")]=r;
            cJSON_ArrayForEach(r,get(scene,kind)){auto found=originals.find(edString(r,"name"));if(found==originals.end()||!eq(found->second,r)){cJSON_AddItemToArray(updates,copy(r));put(originalValues,edString(r,"name"),found==originals.end()?cJSON_CreateNull():copy(found->second));}}
            put(resources,kind,updates);put(resourceBases,kind,originalValues);
        }
        put(layer,"entities",changes);put(layer,"added",added);put(layer,"deleted",deleted);put(layer,"referenceIds",references);put(layer,"resources",resources);put(layer,"resourceBases",resourceBases);
        if(auto* d=delta(impl->base,scene,{"entities","meshes","materials"}))put(layer,"scene",d);
        const auto text=pretty(layer);cJSON_Delete(layer);return text;
}
bool EditorDocument::save(){
    error.clear();
    if(!scene||!impl->base){error="No project is open";return false;}
    if(!conflicts.empty()){error="Resolve generator conflicts before saving; the original saved edits are preserved.";return false;}
    try{
        const std::string disk=fs::exists(layerPath)?read(layerPath):"";
        if(disk!=impl->layerDisk)throw std::runtime_error("The saved edit layer changed outside this editor. Reopen the project before saving.");
        if(fs::exists(impl->basePath)!=impl->hadBase || (impl->hadBase&&read(impl->basePath)!=impl->baseDisk))
            throw std::runtime_error("The generated scene changed outside this editor. Reopen the project before saving.");
        if(read(impl->scenePath)!=impl->sceneDisk)throw std::runtime_error("The runtime scene changed outside this editor. Reopen the project before saving.");
        std::set<uint32_t> jointSlots;J* entity=nullptr,*component=nullptr;
        cJSON_ArrayForEach(entity,get(scene,"entities"))cJSON_ArrayForEach(component,get(entity,"components"))if(std::string(edString(component,"type"))=="PalmDoor"){
            const auto slot=(uint32_t)edNumber(component,"JointSlot");
            if(slot>=impl->maxJoints||!jointSlots.insert(slot).second)throw std::runtime_error("Door joint capacity exceeded or duplicated. Remove the extra door assembly before saving.");
        }
        const auto text=serializeLayer();
        if(!impl->hadBase){const auto baseText=pretty(impl->base);atomicWrite(impl->basePath,baseText);impl->baseDisk=baseText;impl->hadBase=true;}
        atomicWrite(layerPath,text);impl->layerDisk=text;
        // The layer is authoritative. If materialization is interrupted, reopening
        // reconstructs it from the baseline and saved layer without losing edits.
        const auto sceneText=pretty(scene);atomicWrite(impl->scenePath,sceneText);impl->sceneDisk=sceneText;
        impl->saved=serialize();dirty=false;return true;
    }catch(const std::exception& e){error=e.what();return false;}
}
bool EditorDocument::saveAs(const std::string& layer){
    error.clear();
    if(!scene||!impl->base){error="No project is open";return false;}
    if(!conflicts.empty()){error="Resolve generator conflicts before exporting the edit layer.";return false;}
    try{
        const auto target=fs::absolute(fs::u8path(layer)).lexically_normal();
        for(const auto& protectedPath:{layerPath,impl->scenePath,impl->basePath,projectPath}){
            const auto original=fs::absolute(fs::u8path(protectedPath)).lexically_normal();
            if(target==original||(fs::exists(target)&&fs::exists(original)&&fs::equivalent(target,original)))
                throw std::runtime_error("Choose a separate export file. Use Save for the active project.");
        }
        atomicWrite(target,serializeLayer());return true;
    }catch(const std::exception& e){error=e.what();return false;}
}
bool EditorDocument::resolveConflictsUseGenerated(){
    error.clear();if(conflicts.empty())return true;
    try{
        if((fs::exists(layerPath)?read(layerPath):"")!=impl->layerDisk)
            throw std::runtime_error("The saved edit layer changed outside this editor. Reopen before resolving conflicts.");
        // Keep a permanent recovery copy: the ordinary .bak advances on each save.
        auto archive=fs::u8path(layerPath);archive+=".conflicts-"+std::to_string(std::chrono::high_resolution_clock::now().time_since_epoch().count())+".bak";
        atomicWrite(archive,impl->layerDisk);conflicts.clear();changed();return true;
    }catch(const std::exception& e){error=e.what();return false;}
}
void EditorDocument::checkpoint(const std::string& label){if(!scene)return;auto s=serialize();if(impl->undo.empty()||impl->undo.back().text!=s)impl->undo.push_back({s,label});impl->redo.clear();if(impl->undo.size()>100)impl->undo.erase(impl->undo.begin());}
bool EditorDocument::undo(){
    auto current=serialize();while(!impl->undo.empty()&&impl->undo.back().text==current)impl->undo.pop_back();if(impl->undo.empty())return false;
    auto h=impl->undo.back();impl->undo.pop_back();impl->redo.push_back({current,h.label});cJSON_Delete(scene);scene=parse(h.text);revision++;dirty=serialize()!=impl->saved;return true;
}
bool EditorDocument::redo(){if(impl->redo.empty())return false;auto h=impl->redo.back();impl->redo.pop_back();impl->undo.push_back({serialize(),h.label});cJSON_Delete(scene);scene=parse(h.text);revision++;dirty=serialize()!=impl->saved;return true;}
std::string EditorDocument::undoLabel()const{return impl->undo.empty()?"":impl->undo.back().label;}
std::string EditorDocument::redoLabel()const{return impl->redo.empty()?"":impl->redo.back().label;}
J* EditorDocument::find(uint32_t n)const{J* e=nullptr;cJSON_ArrayForEach(e,get(scene,"entities"))if(numberId(e)==n)return e;return nullptr;}
std::string EditorDocument::serialize()const{return json(scene);}
void EditorDocument::changed(){dirty=true;revision++;}
uint32_t EditorDocument::add(J* e){if(!scene||!e)return 0;uint32_t next=1000000;J* v=nullptr;cJSON_ArrayForEach(v,get(scene,"entities"))next=std::max(next,numberId(v)+1);num(e,"id",next);str(e,"editorId",manualId());cJSON_AddItemToArray(get(scene,"entities"),e);changed();return next;}
bool EditorDocument::remove(uint32_t n){auto* e=find(n);if(!e)return false;cJSON_Delete(cJSON_DetachItemViaPointer(get(scene,"entities"),e));changed();return true;}
std::vector<uint32_t> EditorDocument::duplicate(const std::vector<uint32_t>& ids){
    error.clear();std::set<uint32_t> jointSlots;J* entity=nullptr,*component=nullptr;
    cJSON_ArrayForEach(entity,get(scene,"entities"))cJSON_ArrayForEach(component,get(entity,"components"))if(std::string(edString(component,"type"))=="PalmDoor")jointSlots.insert((uint32_t)edNumber(component,"JointSlot"));
    std::vector<uint32_t> newSlots;std::set<uint32_t> inspected;
    for(auto n:ids)if(inspected.insert(n).second)cJSON_ArrayForEach(component,get(find(n),"components"))if(std::string(edString(component,"type"))=="PalmDoor"){
        uint32_t slot=0;while(jointSlots.count(slot))slot++;
        if(slot>=impl->maxJoints){error="No free door joints remain in this project's physics budget.";return {};}
        jointSlots.insert(slot);newSlots.push_back(slot);
    }
    size_t nextSlot=0;
    std::vector<uint32_t> result;std::map<uint32_t,uint32_t> mapping;std::vector<J*> copies;std::map<std::string,std::string> assemblies;
    std::set<uint32_t> visited;
    for(auto n:ids){if(!visited.insert(n).second)continue;auto* original=find(n);if(!original)continue;auto* e=copy(original);auto assemblyName=std::string(edString(e,"editorAssembly"));if(!assemblyName.empty()){if(!assemblies.count(assemblyName))assemblies[assemblyName]=manualId();str(e,"editorAssembly",assemblies[assemblyName]);}
        cJSON_ArrayForEach(component,get(e,"components"))if(std::string(edString(component,"type"))=="PalmDoor")num(component,"JointSlot",newSlots[nextSlot++]);
        str(e,"name",std::string(edString(e,"name","Object"))+" copy");auto fresh=add(e);mapping[n]=fresh;result.push_back(fresh);copies.push_back(e);}
    for(auto* e:copies)remap(e,mapping);return result;
}
std::vector<uint32_t> EditorDocument::assembly(uint32_t n)const{
    if(!find(n))return {};std::set<uint32_t> ids{n};const std::string group=edString(find(n),"editorAssembly");
    if(!group.empty()){J* e=nullptr;cJSON_ArrayForEach(e,get(scene,"entities"))if(group==edString(e,"editorAssembly"))ids.insert(numberId(e));}
    // Follow only physical source-assembly ownership. Station also binds the
    // original five slot cylinders to their cabinet and paired stool.
    bool progress=true;while(progress){progress=false;J* e=nullptr;cJSON_ArrayForEach(e,get(scene,"entities")){
        bool linked=ids.count(numberId(e));std::set<uint32_t> links;
        J* c=nullptr;cJSON_ArrayForEach(c,get(e,"components"))for(const char* field:{"Root","Anchor","Lift","Cabinet","Station"}){auto* v=get(c,field);if(cJSON_IsNumber(v)&&find((uint32_t)v->valuedouble))links.insert((uint32_t)v->valuedouble);}
        for(auto other:links)if(ids.count(other))linked=true;
        if(linked){if(ids.insert(numberId(e)).second)progress=true;for(auto other:links)if(ids.insert(other).second)progress=true;}
    }}return {ids.begin(),ids.end()};
}
std::vector<uint32_t> EditorDocument::externalReferencers(const std::vector<uint32_t>& targets)const{
    const std::set<uint32_t> selected(targets.begin(),targets.end());std::vector<uint32_t> result;
    std::function<bool(const J*,const char*)> references=[&](const J* j,const char* field){
        if(cJSON_IsNumber(j)&&refs.count(field)&&selected.count((uint32_t)j->valuedouble))return true;
        for(auto* c=j?j->child:nullptr;c;c=c->next)if(references(c,c->string?c->string:field))return true;
        return false;
    };
    J* e=nullptr;cJSON_ArrayForEach(e,get(scene,"entities"))if(!selected.count(numberId(e))&&references(e,""))result.push_back(numberId(e));
    return result;
}
void EditorDocument::setTransform(uint32_t n,const float* p,const float* r,const float* s){
    error.clear();auto* e=find(n);if(!e){error="The selected object no longer exists.";return;}
    for(auto pair:{std::pair<const float*,int>{p,3},{r,4},{s,3}})if(pair.first)for(int i=0;i<pair.second;i++)if(!std::isfinite(pair.first[i])){error="Transform values must be finite.";return;}
    const V3 oldP=vec(get(e,"position")),oldS=vec(get(e,"scale"),{1,1,1});
    if(oldS.x<=.00001f||oldS.y<=.00001f||oldS.z<=.00001f){error="The existing scale is invalid; repair the source transform first.";return;}
    const V3 newP=p?V3{p[0],p[1],p[2]}:oldP,newS=s?V3{s[0],s[1],s[2]}:oldS;
    if(newS.x<=.00001f||newS.y<=.00001f||newS.z<=.00001f){error="Scale must be positive; mirrored physics assemblies are not supported.";return;}
    float oldQ[4]={0,0,0,1},newQ[4]={0,0,0,1};auto* jq=get(e,"rotation");
    if(cJSON_IsArray(jq)&&cJSON_GetArraySize(jq)==4)for(int i=0;i<4;i++)oldQ[i]=(float)cJSON_GetArrayItem(jq,i)->valuedouble;
    double length=0;for(int i=0;i<4;i++){newQ[i]=r?r[i]:oldQ[i];length+=newQ[i]*newQ[i];}if(length<1e-12){error="Rotation must be a valid quaternion.";return;}for(auto& v:newQ)v/=(float)std::sqrt(length);
    float inverse[4]={-oldQ[0],-oldQ[1],-oldQ[2],oldQ[3]};
    const V3 ratio{newS.x/oldS.x,newS.y/oldS.y,newS.z/oldS.z};
    auto point=[&](V3 v){return newP+rotate(newQ,rotate(inverse,v-oldP)*ratio);};
    auto direction=[&](V3 v){return normalized(rotate(newQ,rotate(inverse,v)));};
    const V3 up=direction({0,1,0});bool rotated=false;for(int i=0;i<4;i++)rotated|=std::abs(newQ[i]-oldQ[i])>1e-6;
    const bool scaled=std::abs(ratio.x-1)+std::abs(ratio.y-1)+std::abs(ratio.z-1)>1e-5;
    J* c=nullptr;cJSON_ArrayForEach(c,get(e,"components")){
        const std::string type=edString(c,"type");
        if((type=="PalmLift"||type=="PalmLiftPart")&&(rotated||scaled)){error="The lift assembly supports translation only; its shaft and travel axis must remain aligned.";return;}
        if((type=="PalmDoor"||type=="PalmWindow")&&up.y<.9999f){error="Doors and window collision planes must remain upright; use yaw rotation.";return;}
    }
    cJSON_ArrayForEach(c,get(e,"components")){
        const std::string type=edString(c,"type");
        auto moveField=[&](const char* k){if(get(c,k))setvec(c,k,point(vec(get(c,k))));};
        auto turnField=[&](const char* k){if(get(c,k))setvec(c,k,direction(vec(get(c,k))));};
        if(type=="PalmDoor"){
            moveField("Hinge");turnField("ClosedRight");if(get(c,"LocalHinge"))setvec(c,"LocalHinge",vec(get(c,"LocalHinge"))*ratio);
            num(c,"Width",edNumber(c,"Width",1)*ratio.x);num(c,"Height",edNumber(c,"Height",1)*ratio.y);
        }else if(type=="PalmWindow"){
            moveField("Center");turnField("Normal");num(c,"Width",edNumber(c,"Width",2.5)*ratio.x);num(c,"Height",edNumber(c,"Height",3)*ratio.y);
        }else if(type=="PalmPropPart"&&get(c,"Offset"))setvec(c,"Offset",vec(get(c,"Offset"))*ratio);
        else if(type=="PalmLiftPart")moveField("Origin");
        else if(type=="PalmLift"){
            V3 d=newP-oldP;num(c,"Lower",edNumber(c,"Lower",5.2)+d.y);num(c,"Upper",edNumber(c,"Upper",8.306307)+d.y);
            num(c,"CenterX",edNumber(c,"CenterX",38.75)+d.x);num(c,"FrontZ",edNumber(c,"FrontZ",-12.69)+d.z);num(c,"BackZ",edNumber(c,"BackZ",-14.54)+d.z);
        }else if(type=="PalmCasinoStation"&&get(c,"EyeLocal")){auto eye=vec(get(c,"EyeLocal"));eye.y-=.75f;eye=eye*ratio;eye.y+=.75f;setvec(c,"EyeLocal",eye);}
        else if(type=="SyntyLamp")turnField("Direction");
        else if(type=="PalmProp"){
            if(get(c,"HalfHeight"))num(c,"HalfHeight",edNumber(c,"HalfHeight")*ratio.y);
            if(get(c,"PushRadius"))num(c,"PushRadius",edNumber(c,"PushRadius")*std::max(ratio.x,ratio.z));
        }
    }
    if(p)put(e,"position",array(p,3));if(r)put(e,"rotation",array(newQ,4));if(s)put(e,"scale",array(s,3));changed();
}
bool EditorDocument::setTransforms(const std::vector<Transform>& transforms){
    error.clear();if(!scene){error="No project is open";return false;}
    const auto previousRevision=revision;const bool wasDirty=dirty;std::map<uint32_t,J*> originals;
    for(const auto& t:transforms){
        if((!t.position.empty()&&t.position.size()!=3)||(!t.rotation.empty()&&t.rotation.size()!=4)||(!t.scale.empty()&&t.scale.size()!=3)){error="Invalid transform vector length.";break;}
        if(!find(t.id)){error="The selected object no longer exists.";break;}
        if(!originals.count(t.id))originals[t.id]=copy(find(t.id));
    }
    if(!error.empty()){for(auto& [id,j]:originals)cJSON_Delete(j);return false;}
    // Snapshot only touched entities, so dragging does not serialize the island.
    for(const auto& t:transforms){
        setTransform(t.id,t.position.empty()?nullptr:t.position.data(),t.rotation.empty()?nullptr:t.rotation.data(),t.scale.empty()?nullptr:t.scale.data());
        if(!error.empty()){
            for(auto& [id,j]:originals)cJSON_ReplaceItemViaPointer(get(scene,"entities"),find(id),j);
            revision=previousRevision;dirty=wasDirty;return false;
        }
    }
    bool any=false;for(auto& [id,j]:originals){any|=!eq(j,find(id));cJSON_Delete(j);}
    revision=previousRevision+(any?1:0);dirty=wasDirty||any;return true;
}
bool EditorDocument::applyRuntimeTransforms(const char* runtimeJson,const std::vector<uint32_t>& ids){
    J* runtime=cJSON_Parse(runtimeJson);if(!runtime){error="Invalid runtime scene";return false;}
    std::set<uint32_t> selected(ids.begin(),ids.end());std::vector<Transform> transforms;
    J* e=nullptr;cJSON_ArrayForEach(e,get(runtime,"entities")){
        auto* target=find(numberId(e));if(!target||!selected.count(numberId(e)))continue;
        Transform t{numberId(e),{},{},{}};
        for(auto pair:{std::pair<const char*,std::vector<float>*>{"position",&t.position},{"rotation",&t.rotation},{"scale",&t.scale}}){
            auto* value=get(e,pair.first);if(!value||eq(value,get(target,pair.first)))continue;
            if(!cJSON_IsArray(value)){cJSON_Delete(runtime);error="Invalid runtime transform";return false;}
            for(auto* v=value->child;v;v=v->next){if(!cJSON_IsNumber(v)){cJSON_Delete(runtime);error="Invalid runtime transform";return false;}pair.second->push_back((float)v->valuedouble);}
        }
        if(!t.position.empty()||!t.rotation.empty()||!t.scale.empty())transforms.push_back(t);
    }
    cJSON_Delete(runtime);if(transforms.empty())return false;
    checkpoint("Apply selected play transforms");return setTransforms(transforms);
}
