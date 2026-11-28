#include "editor_lights.h"
#include <algorithm>
#include <cmath>
#include <filesystem>
#include <functional>
#include <map>
#include <set>

namespace EditorLights {
namespace {
using V = std::array<float,3>;
using Q = std::array<float,4>;
constexpr float pi = 3.14159265358979323846f;
cJSON* get(const cJSON* o, const char* key) { return cJSON_GetObjectItemCaseSensitive(o,key); }
cJSON* component(const cJSON* e, const char* type) {
    cJSON* c=nullptr;
    cJSON_ArrayForEach(c,get(e,"components")) if(std::string(edString(c,"type"))==type) return c;
    return nullptr;
}
void put(cJSON* o,const char* key,cJSON* value) {
    if(get(o,key)) cJSON_ReplaceItemInObjectCaseSensitive(o,key,value);
    else cJSON_AddItemToObject(o,key,value);
}
void vector(cJSON* o,const char* key,const V& value) { put(o,key,cJSON_CreateFloatArray(value.data(),3)); }
void number(cJSON* o,const char* key,float value) { put(o,key,cJSON_CreateNumber(value)); }
void boolean(cJSON* o,const char* key,bool value) { put(o,key,cJSON_CreateBool(value)); }
V getVector(const cJSON* o,const char* key,V fallback={0,0,0}) {
    auto* a=get(o,key);
    if(!cJSON_IsArray(a)||cJSON_GetArraySize(a)<3) return fallback;
    for(int n=0;n<3;n++) fallback[n]=float(cJSON_GetArrayItem(a,n)->valuedouble);
    return fallback;
}
bool flag(const cJSON* o,const char* key,bool fallback) {
    auto* v=get(o,key);return cJSON_IsBool(v)?cJSON_IsTrue(v):fallback;
}
Q rotation(const cJSON* e) {
    Q q{0,0,0,1};auto* a=get(e,"rotation");
    if(cJSON_IsArray(a)&&cJSON_GetArraySize(a)==4) for(int n=0;n<4;n++)q[n]=float(cJSON_GetArrayItem(a,n)->valuedouble);
    float length=0;for(float v:q)length+=v*v;
    if(length<1e-12f||!std::isfinite(length))return {0,0,0,1};
    for(float&v:q)v/=std::sqrt(length);return q;
}
V rotate(const Q& q,const V& v) {
    V t{2*(q[1]*v[2]-q[2]*v[1]),2*(q[2]*v[0]-q[0]*v[2]),2*(q[0]*v[1]-q[1]*v[0])};
    return {v[0]+q[3]*t[0]+q[1]*t[2]-q[2]*t[1],v[1]+q[3]*t[1]+q[2]*t[0]-q[0]*t[2],v[2]+q[3]*t[2]+q[0]*t[1]-q[1]*t[0]};
}
V normalized(V v) {float length=0;for(float x:v)length+=x*x;if(length<1e-12f)return {0,-1,0};for(float&x:v)x/=std::sqrt(length);return v;}
bool finite(const V& value) {for(float v:value)if(!std::isfinite(v))return false;return true;}
bool inRange(float v,float low,float high) {return std::isfinite(v)&&v>=low&&v<=high;}
bool attachmentTypeAvailable(const EditorDocument& doc) {
    cJSON* e=nullptr;cJSON_ArrayForEach(e,get(doc.scene,"entities"))if(component(e,"PalmPropPart"))return true;
    return !doc.projectDir.empty()&&std::filesystem::exists(std::filesystem::path(doc.projectDir)/"Code/PalmProp.gs");
}
bool validate(const EditorDocument& doc,uint32_t id,const Settings& s,std::string& error) {
    error.clear();
    if(!available(doc,error))return false;
    if(!finite(s.position)||!finite(s.offset)||!finite(s.direction)||!finite(s.tint))error="Light position, offset, direction and color must be finite.";
    else if(!inRange(s.intensity,0,80)||!inRange(s.range,.1f,80))error="Intensity must be 0–80 and range must be 0.1–80 metres.";
    else if(!inRange(s.halfAngle,1,89)||!inRange(s.sourceRadius,0,10)||!inRange(s.flicker,0,1))error="Half-angle must be 1–89 degrees, source radius 0–10 metres and flicker 0–1.";
    else for(float v:s.tint)if(!inRange(v,0,1))error="RGB color values must be between 0 and 1.";
    if(!error.empty())return false;
    if(s.spot){float len=0;for(float v:s.direction)len+=v*v;if(len<1e-12f){error="A spotlight needs a nonzero direction.";return false;}}
    if(!s.root)return true;
    auto* root=doc.find(s.root);
    if(!root){error="The light's parent no longer exists.";return false;}
    if(s.root==id){error="A light cannot attach to itself.";return false;}
    if(cJSON_IsTrue(get(root,"editorLocked"))){error="Unlock the parent before attaching or changing its light.";return false;}
    if(!attachmentTypeAvailable(doc)){error="This project does not contain the PalmPropPart attachment component.";return false;}
    const V scale=getVector(root,"scale",{1,1,1});
    if(!finite(scale)||scale[0]<=0||scale[1]<=0||scale[2]<=0){error="The light's parent needs a finite positive scale.";return false;}
    std::set<uint32_t> visited{id};uint32_t ancestor=s.root;
    while(ancestor){if(!visited.insert(ancestor).second){error="Light attachment would create a parent cycle.";return false;}auto* part=component(doc.find(ancestor),"PalmPropPart");ancestor=uint32_t(edNumber(part,"Root"));}
    return true;
}
void configure(cJSON* e,const EditorDocument& doc,const Settings& s,const cJSON* resolvedRoot=nullptr) {
    auto* cs=get(e,"components");if(!cs){cs=cJSON_CreateArray();cJSON_AddItemToObject(e,"components",cs);}
    auto* lamp=component(e,"SyntyLamp");if(!lamp){lamp=cJSON_CreateObject();cJSON_AddStringToObject(lamp,"type","SyntyLamp");cJSON_AddItemToArray(cs,lamp);}
    boolean(lamp,"Active",s.active);boolean(lamp,"NightOnly",s.nightOnly);boolean(lamp,"Shadows",s.shadows);
    number(lamp,"Intensity",s.intensity);number(lamp,"Range",s.range);number(lamp,"SourceRadius",s.sourceRadius);number(lamp,"Flicker",s.flicker);
    float tint[4]={s.tint[0],s.tint[1],s.tint[2],1};put(lamp,"Tint",cJSON_CreateFloatArray(tint,4));
    number(lamp,"Cone",s.spot?std::cos(s.halfAngle*pi/180):0);
    V direction=s.spot?normalized(s.direction):V{0,0,0};
    auto* part=component(e,"PalmPropPart");
    if(s.root){
        if(!part){part=cJSON_CreateObject();cJSON_AddStringToObject(part,"type","PalmPropPart");cJSON_AddItemToArray(cs,part);}
        auto* root=resolvedRoot?resolvedRoot:doc.find(s.root);Q q=rotation(root);V offset=s.offset,scale=getVector(root,"scale",{1,1,1});for(int n=0;n<3;n++)offset[n]*=scale[n];
        put(part,"Root",cJSON_CreateNumber(s.root));vector(part,"Offset",offset);
        V at=getVector(root,"position"),rotated=rotate(q,offset);for(int n=0;n<3;n++)at[n]+=rotated[n];vector(e,"position",at);put(e,"rotation",cJSON_CreateFloatArray(q.data(),4));
        direction=rotate(q,direction);
        auto* metadata=cJSON_CreateObject();vector(metadata,"localOffset",s.offset);vector(metadata,"localDirection",normalized(s.direction));put(e,"editorLight",metadata);
    }else{
        if(part)cJSON_Delete(cJSON_DetachItemViaPointer(cs,part));
        cJSON_DeleteItemFromObjectCaseSensitive(e,"editorLight");vector(e,"position",s.position);
    }
    vector(lamp,"Direction",direction);
}
bool close(const cJSON* a,const cJSON* b) {
    if(cJSON_IsNumber(a)&&cJSON_IsNumber(b))return std::abs(a->valuedouble-b->valuedouble)<1e-6;
    if((cJSON_IsArray(a)&&cJSON_IsArray(b))||(cJSON_IsObject(a)&&cJSON_IsObject(b))){
        if(cJSON_GetArraySize(a)!=cJSON_GetArraySize(b))return false;
        auto* x=a->child;auto*y=b->child;for(;x&&y;x=x->next,y=y->next)if((x->string?x->string:std::string{})!=(y->string?y->string:std::string{})||!close(x,y))return false;
        return !x&&!y;
    }
    return cJSON_Compare(a,b,true);
}
}
bool available(const EditorDocument& doc,std::string& reason) {
    reason.clear();cJSON* e=nullptr;cJSON_ArrayForEach(e,get(doc.scene,"entities"))if(component(e,"SyntyLights"))return true;
    reason="This project needs the SyntyLights renderer before adding Synty lights.";return false;
}
bool isLight(const EditorDocument& doc,uint32_t id) {return component(doc.find(id),"SyntyLamp")!=nullptr;}
uint32_t selectedLight(const EditorDocument& doc,const std::vector<uint32_t>& selection) {
    for(auto id:selection)if(isLight(doc,id))return id;
    std::set<uint32_t> selected(selection.begin(),selection.end());cJSON* e=nullptr;
    cJSON_ArrayForEach(e,get(doc.scene,"entities"))if(component(e,"SyntyLamp")&&selected.count(uint32_t(edNumber(component(e,"PalmPropPart"),"Root"))))return uint32_t(edNumber(e,"id"));
    return 0;
}
bool read(const EditorDocument& doc,uint32_t id,Settings& s,std::string& error) {
    error.clear();auto* e=doc.find(id);auto* lamp=component(e,"SyntyLamp");if(!lamp){error="Select a Synty light.";return false;}
    s={};s.position=getVector(e,"position");s.direction=getVector(lamp,"Direction",{0,-1,0});s.tint=getVector(lamp,"Tint",{1,.85f,.6f});
    s.intensity=float(edNumber(lamp,"Intensity",6));s.range=float(edNumber(lamp,"Range",10));s.sourceRadius=float(edNumber(lamp,"SourceRadius",.16));s.flicker=float(edNumber(lamp,"Flicker"));
    s.active=flag(lamp,"Active",true);s.nightOnly=flag(lamp,"NightOnly",false);s.shadows=flag(lamp,"Shadows",true);
    float cone=float(edNumber(lamp,"Cone"));s.spot=cone>0;s.halfAngle=s.spot?std::acos(std::clamp(cone,0.f,1.f))*180/pi:35;
    auto* part=component(e,"PalmPropPart");s.root=uint32_t(edNumber(part,"Root"));
    if(s.root){
        auto* root=doc.find(s.root);if(!root){error="The light's parent no longer exists.";return false;}
        auto* metadata=get(e,"editorLight");s.offset=getVector(part,"Offset");V scale=getVector(root,"scale",{1,1,1});for(int n=0;n<3;n++)if(std::abs(scale[n])>1e-8f)s.offset[n]/=scale[n];
        Q q=rotation(root);for(int n=0;n<3;n++)q[n]=-q[n];s.direction=rotate(q,s.direction);
        if(metadata){s.offset=getVector(metadata,"localOffset",s.offset);s.direction=getVector(metadata,"localDirection",s.direction);}
    }
    if(!s.spot)s.direction={0,-1,0};return true;
}
uint32_t create(EditorDocument& doc,const Settings& s,std::string& error) {
    if(!validate(doc,0,s,error))return 0;
    int lamps=0;cJSON* item=nullptr;cJSON_ArrayForEach(item,get(doc.scene,"entities"))lamps+=component(item,"SyntyLamp")!=nullptr;
    if(lamps>=2048){error="The Synty lighting system supports up to 2048 lamps.";return 0;}
    auto* e=cJSON_CreateObject();cJSON_AddStringToObject(e,"name",s.spot?"Spot light":"Point light");configure(e,doc,s);
    doc.checkpoint(s.spot?"Add spot light":"Add point light");return doc.add(e);
}
bool update(EditorDocument& doc,uint32_t id,const Settings& s,std::string& error) {
    auto* e=doc.find(id);if(!component(e,"SyntyLamp")){error="Select a Synty light.";return false;}
    if(cJSON_IsTrue(get(e,"editorLocked"))){error="Unlock the light before editing it.";return false;}
    if(!validate(doc,id,s,error))return false;
    auto* next=cJSON_Duplicate(e,true);configure(next,doc,s);
    if(close(e,next)){cJSON_Delete(next);return true;}
    doc.checkpoint("Edit light");cJSON_ReplaceItemViaPointer(get(doc.scene,"entities"),e,next);doc.changed();return true;
}
bool synchronizeAttachments(EditorDocument& doc,std::string& error) {
    error.clear();std::map<uint32_t,cJSON*> originals,resolved;std::set<uint32_t> resolving;cJSON* e=nullptr;
    // Resolve nested editor lights in dependency order without modifying the real
    // document until every root has been checked. Authoring scenes normally use
    // a prop as root; cyclic attachments are rejected by create/update.
    cJSON_ArrayForEach(e,get(doc.scene,"entities"))if(get(e,"editorLight")&&component(e,"SyntyLamp")&&component(e,"PalmPropPart"))originals[uint32_t(edNumber(e,"id"))]=e;
    std::function<cJSON*(uint32_t)> resolve=[&](uint32_t id)->cJSON*{
        if(resolved.count(id))return resolved[id];
        if(!originals.count(id))return doc.find(id);
        if(!resolving.insert(id).second){error="Light attachments contain a parent cycle.";return nullptr;}
        Settings s;if(!read(doc,id,s,error))return nullptr;
        auto* root=resolve(s.root);if(!root){if(error.empty())error="The light's parent no longer exists.";return nullptr;}
        auto scale=getVector(root,"scale",{1,1,1});if(!finite(scale)||scale[0]<=0||scale[1]<=0||scale[2]<=0){error="The light's parent needs a finite positive scale.";return nullptr;}
        auto* next=cJSON_Duplicate(originals[id],true);configure(next,doc,s,root);resolving.erase(id);return resolved[id]=next;
    };
    for(auto& entry:originals)if(!resolve(entry.first)){for(auto& p:resolved)cJSON_Delete(p.second);return false;}
    bool changed=false;
    for(auto& p:resolved){if(close(originals[p.first],p.second))cJSON_Delete(p.second);else{cJSON_ReplaceItemViaPointer(get(doc.scene,"entities"),originals[p.first],p.second);changed=true;}}
    if(changed)doc.changed();return true;
}
}
