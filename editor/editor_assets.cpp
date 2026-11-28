#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include "editor_assets.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <set>
#include <unordered_map>
#include <limits>
namespace fs = std::filesystem;
namespace {
std::string read(const fs::path& p) { std::ifstream f(p, std::ios::binary); return {std::istreambuf_iterator<char>(f), {}}; }
std::string dump(const cJSON* j) { char* s=cJSON_PrintUnformatted(j); std::string r=s?s:""; cJSON_free(s); return r; }
std::string lower(std::string s) { for(char& c:s)c=(char)tolower((unsigned char)c);return s; }
std::string label(std::string s) { for(const char* p:{"SM_Prop_","SM_Bld_","SM_Env_","SM_Veh_","SM_"})if(s.rfind(p,0)==0){s=s.substr(strlen(p));break;} std::replace(s.begin(),s.end(),'_',' ');return s; }
std::string category(const std::string& name) {
    auto s=lower(name);
    if(s.find("carpet")!=std::string::npos||s.find("rug_")!=std::string::npos)return "Props";
    if(s.find("door")!=std::string::npos||s.find("window")!=std::string::npos)return "Doors & windows";
    for(auto p:{std::pair<const char*,const char*>{"chair","Furniture"},{"sofa","Furniture"},{"table","Furniture"},{"bench","Furniture"},{"bed","Furniture"},{"cabinet","Furniture"},{"palm","Vegetation"},{"tree","Vegetation"},{"plant","Vegetation"},{"grass","Vegetation"},{"wall","Architecture"},{"floor","Architecture"},{"door","Doors & windows"},{"window","Doors & windows"},{"light","Lighting"},{"lamp","Lighting"},{"car","Vehicles"},{"boat","Vehicles"},{"ship","Vehicles"}})
        if(s.find(p.first)!=std::string::npos)return p.second;
    return "Props";
}
std::string packAlias(const std::string& pack) {
    auto s=lower(pack);for(auto p:{std::pair<const char*,const char*>{"palm-city","palmcity"},{"casino","casino"},{"coffee-shop","coffee"},{"office","office"},{"pirate-realm","realm"},{"pirate-pack","pirate"},{"military","military"},{"tropical-jungle","jungle"}})if(s.find(p.first)!=std::string::npos)return p.second;return s;
}
void array(cJSON* o,const char* key,const float* v,int n) { auto* a=cJSON_CreateArray();for(int i=0;i<n;i++)cJSON_AddItemToArray(a,cJSON_CreateNumber(v[i]));cJSON_DeleteItemFromObjectCaseSensitive(o,key);cJSON_AddItemToObject(o,key,a); }
void str(cJSON* o,const char* key,const std::string& s){cJSON_DeleteItemFromObjectCaseSensitive(o,key);cJSON_AddStringToObject(o,key,s.c_str());}
struct Vec {
    float x,y,z;
    Vec operator+(Vec b)const{return{x+b.x,y+b.y,z+b.z};}
    Vec operator-(Vec b)const{return{x-b.x,y-b.y,z-b.z};}
    Vec operator*(float n)const{return{x*n,y*n,z*n};}
};
float dot(Vec a,Vec b){return a.x*b.x+a.y*b.y+a.z*b.z;}
Vec cross(Vec a,Vec b){return{a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
Vec unit(Vec v){return v*(1.f/std::sqrt(dot(v,v)));}
using Quat=std::array<float,4>;
Vec rotated(const float* q,Vec v){Vec u{q[0],q[1],q[2]},t=cross(u,v)*2;return v+t*q[3]+cross(u,t);}
Quat multiply(const Quat& a,const Quat& b){return{
    a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],
    a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
    a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],
    a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]};}
Vec mountFront(EditorMountAxis axis){switch(axis){
    case EditorMountAxis::NegativeZ:return{0,0,-1};case EditorMountAxis::PositiveX:return{1,0,0};
    case EditorMountAxis::NegativeX:return{-1,0,0};case EditorMountAxis::PositiveY:return{0,1,0};
    case EditorMountAxis::NegativeY:return{0,-1,0};default:return{0,0,1};}}
EditorMountAxis mountAxis(const std::string& value){
    if(value=="-z")return EditorMountAxis::NegativeZ;if(value=="+x")return EditorMountAxis::PositiveX;
    if(value=="-x")return EditorMountAxis::NegativeX;if(value=="+y")return EditorMountAxis::PositiveY;
    if(value=="-y")return EditorMountAxis::NegativeY;return EditorMountAxis::PositiveZ;
}
Quat mountingRotation(Vec front,Vec normal){
    Vec localUp=std::abs(front.y)>.99f?Vec{0,0,-1}:Vec{0,1,0};
    Vec right=cross(localUp,front);
    Vec up=Vec{0,1,0}-normal*normal.y;
    if(dot(up,up)<1e-8f)up=Vec{0,0,-1}-normal*dot(Vec{0,0,-1},normal);
    up=unit(up);Vec targetRight=unit(cross(up,normal));up=cross(normal,targetRight);
    const float source[3][3]={{right.x,localUp.x,front.x},{right.y,localUp.y,front.y},{right.z,localUp.z,front.z}};
    const float target[3][3]={{targetRight.x,up.x,normal.x},{targetRight.y,up.y,normal.y},{targetRight.z,up.z,normal.z}};
    float m[3][3]{};for(int row=0;row<3;row++)for(int col=0;col<3;col++)for(int k=0;k<3;k++)m[row][col]+=target[row][k]*source[col][k];
    Quat q{};float trace=m[0][0]+m[1][1]+m[2][2];
    if(trace>0){float t=std::sqrt(trace+1)*2;q={ (m[2][1]-m[1][2])/t,(m[0][2]-m[2][0])/t,(m[1][0]-m[0][1])/t,t*.25f };}
    else{int i=m[0][0]>m[1][1]?0:1;if(m[2][2]>m[i][i])i=2;int j=(i+1)%3,k=(i+2)%3;
        float t=std::sqrt(std::max(0.f,1+m[i][i]-m[j][j]-m[k][k]))*2;
        q[i]=t*.25f;q[j]=(m[j][i]+m[i][j])/t;q[k]=(m[k][i]+m[i][k])/t;q[3]=(m[k][j]-m[j][k])/t;
    }
    float length=0;for(float n:q)length+=n*n;for(float& n:q)n/=std::sqrt(length);return q;
}
float supportY(const EditorAsset& asset,const float rotation[4],const float scale[3]) {
    const float x=rotation[0],y=rotation[1],z=rotation[2],w=rotation[3];
    const float row[3]={2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x)};
    float bottom=0;
    for(int k=0;k<3;k++)bottom+=row[k]*scale[k]*(row[k]*scale[k]>=0?asset.min[k]:asset.max[k]);
    return bottom;
}
std::wstring wide(const std::string& s) { int n=MultiByteToWideChar(CP_UTF8,0,s.c_str(),-1,nullptr,0);std::wstring r(n,L'\0');MultiByteToWideChar(CP_UTF8,0,s.c_str(),-1,r.data(),n);if(n)r.pop_back();return r; }
std::wstring quote(const std::string& s) { std::wstring r=L"\"";int slash=0;for(wchar_t c:wide(s)){if(c==L'\\'){slash++;continue;}if(c==L'\"'){r.append(slash*2+1,L'\\');r+=c;}else{r.append(slash,L'\\');r+=c;}slash=0;}r.append(slash*2,L'\\');return r+L"\""; }
struct Worker { HANDLE process=nullptr;std::string importing, log;std::set<std::string> attempted;std::vector<std::string> imports; };
bool launch(Worker& w,const std::string& script,const std::vector<std::string>& args,const std::string& logfile) {
    wchar_t exe[MAX_PATH];if(!SearchPathW(nullptr,L"node.exe",nullptr,MAX_PATH,exe,nullptr))return false;
    std::wstring cmd=L"\""+std::wstring(exe)+L"\" "+quote(script);for(auto& a:args)cmd+=L" "+quote(a);
    SECURITY_ATTRIBUTES sa{sizeof(sa),nullptr,TRUE};HANDLE log=CreateFileW(wide(logfile).c_str(),GENERIC_WRITE,FILE_SHARE_READ,&sa,CREATE_ALWAYS,FILE_ATTRIBUTE_NORMAL,nullptr);
    STARTUPINFOW si{};si.cb=sizeof(si);si.dwFlags=STARTF_USESTDHANDLES|STARTF_USESHOWWINDOW;si.wShowWindow=SW_HIDE;si.hStdOutput=si.hStdError=log;si.hStdInput=GetStdHandle(STD_INPUT_HANDLE);PROCESS_INFORMATION pi{};
    BOOL ok=CreateProcessW(exe,cmd.data(),nullptr,nullptr,TRUE,CREATE_NO_WINDOW,nullptr,nullptr,&si,&pi);if(log!=INVALID_HANDLE_VALUE)CloseHandle(log);
    if(!ok)return false;CloseHandle(pi.hThread);w.process=pi.hProcess;w.log=logfile;return true;
}
}

bool EditorAssets::load(const std::string& project,const std::string& repo) {
    projectDir=project;repoDir=repo;items.clear();error.clear();++revision;
    if(!worker)worker=new Worker;
    fs::create_directories(fs::path(projectDir)/".sgpu/editor/thumbnails");
    auto* catalog=cJSON_Parse(read(fs::path(projectDir)/"models/palmcity/catalog.json").c_str());
    std::set<std::string> favorites;auto* prefs=cJSON_Parse(read(fs::path(projectDir)/".sgpu/editor/favorites.json").c_str());
    for(auto* p=prefs?prefs->child:nullptr;p;p=p->next)if(cJSON_IsString(p))favorites.insert(p->valuestring);cJSON_Delete(prefs);
    std::set<std::string> originals;
    for(auto* p=catalog?catalog->child:nullptr;p;p=p->next){
        EditorAsset a;a.id=p->string;a.sourceAssetId=edString(p,"sourceAssetId");a.source=edString(p,"original",p->string);a.name=label(a.source);a.pack=edString(p,"sourcePack",edString(p,"pack","palmcity"));a.category=category(a.source);
        a.mountAxis=mountAxis(edString(cJSON_GetObjectItemCaseSensitive(p,"editorPlacement"),"frontAxis","+z"));
        a.partsJson=dump(cJSON_GetObjectItemCaseSensitive(p,"parts"));a.imported=true;a.favorite=favorites.count(a.id)>0||(!a.sourceAssetId.empty()&&favorites.count(a.sourceAssetId)>0);
        auto* lo=cJSON_GetObjectItemCaseSensitive(p,"min");auto* hi=cJSON_GetObjectItemCaseSensitive(p,"max");for(int k=0;k<3;k++){auto* l=cJSON_GetArrayItem(lo,k);auto* h=cJSON_GetArrayItem(hi,k);if(l&&h){a.min[k]=(float)l->valuedouble;a.max[k]=(float)h->valuedouble;}}
        a.thumbnailPath=(fs::path(projectDir)/".sgpu/editor/thumbnails"/(a.id+".png")).string();originals.insert(packAlias(a.pack)+":"+lower(a.source));items.push_back(std::move(a));
    }cJSON_Delete(catalog);
    auto* owned=cJSON_Parse(read(fs::path(repoDir)/"tools/synty-assets/catalog.json").c_str());auto* list=cJSON_GetObjectItemCaseSensitive(owned,"assets");
    for(auto* p=list?list->child:nullptr;p;p=p->next){
        if(std::string(edString(p,"kind"))!="model")continue;
        EditorAsset a;a.source=edString(p,"name");if(originals.count(packAlias(edString(p,"pack"))+":"+lower(a.source)))continue;
        a.id=edString(p,"id");a.sourceAssetId=a.id;a.name=label(a.source);a.pack=edString(p,"pack");a.category=edString(p,"category","Props");a.favorite=favorites.count(a.id)>0;items.push_back(std::move(a));
    }cJSON_Delete(owned);
    std::stable_sort(items.begin(),items.end(),[](auto& a,auto& b){if(a.imported!=b.imported)return a.imported;return a.name<b.name;});
    status=std::to_string(items.size())+" assets in library";return !items.empty();
}

bool EditorAssets::calculateSurfacePose(size_t index,const float point[3],const float normal[3],EditorPlacementPose& pose,float yaw,float scale,float gap,float burial,EditorMountMode mode,EditorMountAxis axis){
    error.clear();if(index>=items.size()||!items[index].imported){error="Import this asset before placing it.";return false;}
    if(!std::isfinite(scale)||scale<=0||!std::isfinite(yaw)||!std::isfinite(gap)||!std::isfinite(burial)){error="Placement values must be finite, with a positive scale.";return false;}
    const auto& asset=items[index];
    for(int k=0;k<3;k++)if(!std::isfinite(point[k])||!std::isfinite(normal[k])||!std::isfinite(asset.min[k])||!std::isfinite(asset.max[k])||asset.min[k]>asset.max[k]){error="The surface or asset bounds are invalid.";return false;}
    Vec n{normal[0],normal[1],normal[2]};if(!std::isfinite(dot(n,n))||dot(n,n)<1e-10f){error="Aim at a valid supporting surface.";return false;}n=unit(n);
    if(mode==EditorMountMode::Auto)mode=n.y>.65f?EditorMountMode::Floor:n.y<-.65f?EditorMountMode::Ceiling:EditorMountMode::Wall;
    if(mode==EditorMountMode::Floor&&n.y<.001f){error="Floor mounting needs an upward-facing surface. Use Wall for this surface.";return false;}
    if(mode==EditorMountMode::Ceiling&&n.y>-.001f){error="Ceiling mounting needs a downward-facing surface. Use Wall for this surface.";return false;}
    if(mode!=EditorMountMode::Floor&&mode!=EditorMountMode::Wall&&mode!=EditorMountMode::Ceiling){error="Unknown mounting mode.";return false;}
    if(axis==EditorMountAxis::Auto)axis=asset.mountAxis;
    const float angle=std::remainder(yaw,360.f)*.00872664626f;
    Quat q{0,std::sin(angle),0,std::cos(angle)};
    if(mode==EditorMountMode::Wall){Quat turn{n.x*std::sin(angle),n.y*std::sin(angle),n.z*std::sin(angle),std::cos(angle)};q=multiply(turn,mountingRotation(mountFront(axis),n));}
    float support=std::numeric_limits<float>::infinity();
    for(int i=0;i<8;i++){Vec vertex{(i&1?asset.max[0]:asset.min[0])*scale,(i&2?asset.max[1]:asset.min[1])*scale,(i&4?asset.max[2]:asset.min[2])*scale};support=std::min(support,dot(n,rotated(q.data(),vertex)));}
    Vec position{point[0],point[1],point[2]};
    if(mode==EditorMountMode::Wall){
        Vec center=rotated(q.data(),{(asset.min[0]+asset.max[0])*.5f*scale,(asset.min[1]+asset.max[1])*.5f*scale,(asset.min[2]+asset.max[2])*.5f*scale});
        position=position-(center-n*dot(center,n))+n*(gap-burial-support);
    }else position.y+=(gap-burial-support)/n.y;
    EditorPlacementPose result;result.mountMode=mode;result.mountAxis=axis;
    result.position[0]=position.x;result.position[1]=position.y;result.position[2]=position.z;
    std::copy(q.begin(),q.end(),result.rotation);std::fill(result.scale,result.scale+3,scale);
    for(float value:result.position)if(!std::isfinite(value)){error="Placement dimensions exceed the supported range.";return false;}
    pose=result;return true;
}

std::vector<uint32_t> EditorAssets::place(EditorDocument& doc,size_t index,const float point[3],float yaw,float scale,float burial,int physics){
    const float up[3]={0,1,0};return placeSurface(doc,index,point,up,yaw,scale,0,burial,physics,EditorMountMode::Floor);
}
std::vector<uint32_t> EditorAssets::placeSurface(EditorDocument& doc,size_t index,const float point[3],const float normal[3],float yaw,float scale,float gap,float burial,int physics,EditorMountMode mode,EditorMountAxis axis){
    EditorPlacementPose pose;if(!calculateSurfacePose(index,point,normal,pose,yaw,scale,gap,burial,mode,axis))return {};return placePose(doc,index,pose,physics);
}
std::vector<uint32_t> EditorAssets::placePose(EditorDocument& doc,size_t index,const EditorPlacementPose& pose,int physics) {
    std::vector<uint32_t> ids;if(index>=items.size()||!items[index].imported)return ids;
    if(!doc.scene){error="Open a scene before placing an asset.";return ids;}
    for(int k=0;k<3;k++)if(!std::isfinite(pose.position[k])||!std::isfinite(pose.scale[k])||pose.scale[k]<=0){error="Placement values must be finite, with positive scales.";return ids;}
    float q[4],length=0;for(int k=0;k<4;k++){if(!std::isfinite(pose.rotation[k])){error="Placement rotation is invalid.";return ids;}q[k]=pose.rotation[k];length+=q[k]*q[k];}
    if(length<1e-10f||!std::isfinite(length)){error="Placement rotation is invalid.";return ids;}for(float& value:q)value/=std::sqrt(length);
    const float* at=pose.position;const float* sc=pose.scale;
    auto& a=items[index];auto* parts=cJSON_Parse(a.partsJson.c_str());
    if(!cJSON_IsArray(parts)||!cJSON_GetArraySize(parts)){cJSON_Delete(parts);error="This asset has no imported model parts.";return ids;}
    for(auto* p=parts->child;p;p=p->next)if(!*edString(p,"glb")||!fs::exists(fs::path(projectDir)/edString(p,"glb"))){cJSON_Delete(parts);error="An imported model file is missing. Import this asset again before placing it.";return ids;}
    Vec halfExtents{};
    for(int i=0;i<8;i++){Vec v=rotated(q,{(i&1?1.f:-1.f)*(a.max[0]-a.min[0])*.5f*sc[0],(i&2?1.f:-1.f)*(a.max[1]-a.min[1])*.5f*sc[1],(i&4?1.f:-1.f)*(a.max[2]-a.min[2])*.5f*sc[2]});halfExtents.x=std::max(halfExtents.x,std::abs(v.x));halfExtents.y=std::max(halfExtents.y,std::abs(v.y));halfExtents.z=std::max(halfExtents.z,std::abs(v.z));}
    error.clear();
    doc.checkpoint("Place "+a.name);
    auto* meshes=cJSON_GetObjectItemCaseSensitive(doc.scene,"meshes");if(!meshes){meshes=cJSON_CreateArray();cJSON_AddItemToObject(doc.scene,"meshes",meshes);}
    auto* materials=cJSON_GetObjectItemCaseSensitive(doc.scene,"materials");if(!materials){materials=cJSON_CreateArray();cJSON_AddItemToObject(doc.scene,"materials",materials);}
    std::string assembly;
    for(auto* p=parts->child;p;p=p->next){
        std::string glb=edString(p,"glb"),mesh=fs::path(glb).stem().string(),cut=edString(p,"cut");if(glb.empty())continue;
        bool found=false;for(auto* m=meshes->child;m;m=m->next)if(mesh==edString(m,"name")){found=true;break;}
        if(!found){auto* m=cJSON_CreateObject();cJSON_AddStringToObject(m,"name",mesh.c_str());cJSON_AddStringToObject(m,"gltf",glb.c_str());cJSON_AddItemToArray(meshes,m);}
        auto* e=cJSON_CreateObject();str(e,"name","Placed / "+a.name);str(e,"mesh",mesh);str(e,"editorAsset",a.id);array(e,"position",at,3);array(e,"rotation",q,4);array(e,"scale",sc,3);cJSON_AddBoolToObject(e,"castShadows",cut!="glass");
        if(!cut.empty()){
            std::string mat="cut_"+cut;bool has=false;for(auto* m=materials->child;m;m=m->next)if(mat==edString(m,"name"))has=true;
            if(!has){auto* m=cJSON_CreateObject();str(m,"name",mat);cJSON_AddBoolToObject(m,"twoSided",true);if(cut=="glass"){float col[4]={.62f,.82f,.92f,1};array(m,"color",col,4);cJSON_AddNumberToObject(m,"opacity",.32);cJSON_AddNumberToObject(m,"roughness",.04);cJSON_AddBoolToObject(m,"translucent",true);}else{str(m,"texture","models/palmcity/textures/"+cut+".png");cJSON_AddBoolToObject(m,"alphaTest",true);}cJSON_AddItemToArray(materials,m);}str(e,"material",mat);
        }
        if(ids.empty()&&physics){auto* b=cJSON_CreateObject();str(b,"type",physics==2?"dynamic":"static");str(b,"shape","box");float size[3],center[3];for(int k=0;k<3;k++){size[k]=std::max(.01f,a.max[k]-a.min[k]);center[k]=(a.max[k]+a.min[k])*.5f;}array(b,"size",size,3);array(b,"center",center,3);cJSON_AddNumberToObject(b,"friction",.65);if(physics==2)cJSON_AddNumberToObject(b,"mass",5);cJSON_AddItemToObject(e,"body",b);}
        if(ids.empty()&&physics==2&&fs::exists(fs::path(projectDir)/"Code/PalmProp.gs")){auto* cs=cJSON_CreateArray();auto* prop=cJSON_CreateObject();str(prop,"type","PalmProp");cJSON_AddNumberToObject(prop,"PushRadius",std::max(halfExtents.x,halfExtents.z));cJSON_AddNumberToObject(prop,"HalfHeight",halfExtents.y);cJSON_AddItemToArray(cs,prop);cJSON_AddItemToObject(e,"components",cs);}
        if(!ids.empty()&&physics==2&&fs::exists(fs::path(projectDir)/"Code/PalmProp.gs")){auto* c=cJSON_CreateArray();auto* part=cJSON_CreateObject();str(part,"type","PalmPropPart");cJSON_AddNumberToObject(part,"Root",ids[0]);float zero[3]={};array(part,"Offset",zero,3);cJSON_AddItemToArray(c,part);cJSON_AddItemToObject(e,"components",c);}
        uint32_t id=doc.add(e);ids.push_back(id);if(assembly.empty())assembly=std::string("placed:")+edString(doc.find(id),"editorId");str(doc.find(id),"editorAssembly",assembly);
    }
    cJSON_Delete(parts);doc.changed();status="Placed "+a.name;return ids;
}

bool EditorAssets::replace(EditorDocument& doc,uint32_t id,size_t index) {
    auto* e=doc.find(id);if(!e||index>=items.size()||!items[index].imported)return false;
    auto group=doc.assembly(id);if(group.empty())group.push_back(id);
    for(auto member:group){auto* part=doc.find(member);
        if(cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(part,"editorLocked"))){error="Unlock this assembly before replacing it.";return false;}
        if(cJSON_GetArraySize(cJSON_GetObjectItemCaseSensitive(part,"components"))>0){error="This assembly has gameplay components. Place the replacement separately to preserve its wiring.";return false;}
    }
    if(!doc.externalReferencers(group).empty()){error="Other scene objects reference this assembly. Place the replacement separately to preserve its wiring.";return false;}
    auto* source=e;
    for(auto member:group)if(auto* candidate=doc.find(member))if(cJSON_GetObjectItemCaseSensitive(candidate,"body")){source=candidate;break;}
    auto* old=cJSON_Duplicate(source,1);
    float p[3]={},q[4]={0,0,0,1},s[3]={1,1,1};for(int k=0;k<3;k++){auto* v=cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(old,"position"),k);if(v)p[k]=(float)v->valuedouble;v=cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(old,"scale"),k);if(v)s[k]=(float)v->valuedouble;}for(int k=0;k<4;k++){auto* v=cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(old,"rotation"),k);if(v)q[k]=(float)v->valuedouble;}
    auto* body=cJSON_GetObjectItemCaseSensitive(old,"body");int physics=body?(std::string(edString(body,"type"))=="dynamic"?2:1):0;
    std::string previousAsset=edString(old,"editorAsset");
    for(const auto& candidate:items)if(candidate.imported&&candidate.id==previousAsset){p[1]+=supportY(candidate,q,s)-supportY(items[index],q,s);break;}
    auto added=place(doc,index,p,0,1,0,physics);
    if(added.empty()){cJSON_Delete(old);return false;}
    for(auto n:added){auto* dst=doc.find(n);array(dst,"position",p,3);array(dst,"rotation",q,4);array(dst,"scale",s,3);}
    for(auto n:group)doc.remove(n);cJSON_Delete(old);doc.changed();return !added.empty();
}
void EditorAssets::saveFavorites(){auto* a=cJSON_CreateArray();for(auto& i:items)if(i.favorite)cJSON_AddItemToArray(a,cJSON_CreateString(i.id.c_str()));std::ofstream(fs::path(projectDir)/".sgpu/editor/favorites.json")<<dump(a);cJSON_Delete(a);}
void EditorAssets::favorite(size_t i,bool value){if(i<items.size()){items[i].favorite=value;saveFavorites();}}
void EditorAssets::requestThumbnail(size_t i){if(i>=items.size()||!items[i].imported||fs::exists(items[i].thumbnailPath))return;auto* w=(Worker*)worker;if(w&&w->attempted.count(items[i].id))return;if(std::find(thumbnails.begin(),thumbnails.end(),items[i].id)==thumbnails.end())thumbnails.push_back(items[i].id);}
void EditorAssets::requestImport(size_t i){
    if(i>=items.size()||items[i].imported)return;
    auto* w=(Worker*)worker;if(!w)return;
    const auto& key=items[i].id;
    if(w->importing==key||std::find(w->imports.begin(),w->imports.end(),key)!=w->imports.end())return;
    w->imports.push_back(key);status="Queued import: "+items[i].name;tick();
}
bool EditorAssets::importPending(const std::string& key)const{
    auto* w=(Worker*)worker;return w&&(w->importing==key||std::find(w->imports.begin(),w->imports.end(),key)!=w->imports.end());
}
void EditorAssets::tick(){
    auto* w=(Worker*)worker;if(!w)return;
    if(w->process){DWORD code=STILL_ACTIVE;GetExitCodeProcess(w->process,&code);if(code==STILL_ACTIVE)return;CloseHandle(w->process);w->process=nullptr;if(code){error=read(w->log);if(error.size()>2000)error=error.substr(error.size()-2000);status="Asset task failed — see details";}else if(!w->importing.empty()){w->importing.clear();thumbnails.clear();load(projectDir,repoDir);status="Asset imported. Search its name to place it.";}else status="Preview ready";w->importing.clear();}
    if(!w->imports.empty()){
        w->importing=w->imports.front();w->imports.erase(w->imports.begin());
        auto log=(fs::path(projectDir)/".sgpu/editor/import.log").string();
        error.clear();
        if(!launch(*w,(fs::path(repoDir)/"editor/tools/asset-worker.mjs").string(),{"import",projectDir,w->importing},log)){error="Could not start Node.js for asset import";w->importing.clear();}
        else status="Importing "+w->importing;
        return;
    }
    if(!thumbnails.empty()){auto key=thumbnails.front();thumbnails.erase(thumbnails.begin());w->attempted.insert(key);auto log=(fs::path(projectDir)/".sgpu/editor/thumbnail.log").string();if(!launch(*w,(fs::path(repoDir)/"editor/tools/asset-worker.mjs").string(),{"thumbnail",projectDir,key},log))error="Node.js is required to generate asset previews";}
}
void EditorAssets::shutdown(){auto* w=(Worker*)worker;if(w){if(w->process)CloseHandle(w->process);delete w;}worker=nullptr;}
