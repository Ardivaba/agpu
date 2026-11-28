#include "editor_viewport.h"
#include "editor_pointer.h"
#include "sgpu.h"
#include <windowsx.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <chrono>
#include <deque>
#include <filesystem>
#include <fstream>
#include <functional>
#include <future>
#include <map>
#include <mutex>
#include <sstream>
#include <thread>
#include <unordered_map>

namespace {
constexpr float pi = 3.14159265359f;
struct V { float x=0,y=0,z=0; float* data(){return &x;} const float* data()const{return &x;} };
V operator+(V a,V b){return {a.x+b.x,a.y+b.y,a.z+b.z};}
V operator-(V a,V b){return {a.x-b.x,a.y-b.y,a.z-b.z};}
V operator*(V a,float s){return {a.x*s,a.y*s,a.z*s};}
float dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
V cross(V a,V b){return {a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
float length(V a){return std::sqrt(dot(a,a));}
V norm(V a){float l=length(a);return l>.000001f?a*(1.f/l):V{};}
using Q=std::array<float,4>;
Q qm(Q a,Q b){return {a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]};}
Q qa(V a,float degrees){a=norm(a);float r=degrees*pi/360.f,s=std::sin(r);return {a.x*s,a.y*s,a.z*s,std::cos(r)};}
V qr(Q q,V p){V a{q[0],q[1],q[2]};return p+cross(a,p)*(2*q[3])+cross(a,cross(a,p))*2;}
V vec(const cJSON* e,const char* name,V def={}){auto* a=cJSON_GetObjectItemCaseSensitive(e,name);if(!cJSON_IsArray(a)||cJSON_GetArraySize(a)<3)return def;return {(float)cJSON_GetArrayItem(a,0)->valuedouble,(float)cJSON_GetArrayItem(a,1)->valuedouble,(float)cJSON_GetArrayItem(a,2)->valuedouble};}
Q quat(const cJSON* e){Q q{0,0,0,1};auto*a=cJSON_GetObjectItemCaseSensitive(e,"rotation");if(cJSON_IsArray(a)&&cJSON_GetArraySize(a)>=4)for(int i=0;i<4;i++)q[i]=(float)cJSON_GetArrayItem(a,i)->valuedouble;return q;}
std::string print(const cJSON* j){char*p=cJSON_PrintUnformatted(j);std::string s=p?p:"null";cJSON_free(p);return s;}
std::string read(const std::filesystem::path&p){std::ifstream f(p,std::ios::binary);return {std::istreambuf_iterator<char>(f),std::istreambuf_iterator<char>()};}
bool same(const cJSON*a,const cJSON*b){return (!a&&!b)||(a&&b&&cJSON_Compare(a,b,1));}
float snapped(float f,float step,bool on){return on&&step>.000001f?std::round(f/step)*step:f;}
struct Bounds{V lo{-.5f,-.5f,-.5f},hi{.5f,.5f,.5f};};
struct Pose{uint32_t id;V p,s;Q q;};
}

struct EditorViewport::Impl {
    EditorViewport* owner;
    EditorDocument* doc=nullptr;
    HWND child=nullptr,parent=nullptr;
    std::string repo;
    std::thread worker;
    std::mutex surfaceMutex;
    std::atomic<bool> surfacePending{false};
    bool surfaceValid=false; sg_physics_hit surfaceResult{};
    std::mutex queueMutex,statusMutex;
    std::condition_variable wake;
    std::deque<std::function<void()>> jobs;
    bool quitting=false;
    std::atomic<bool> isReady{false},isLoading{false},framePending{false};
    std::atomic<uint32_t> validation{0};
    std::atomic<uint64_t> frameCount{0};
    std::atomic<double> gpuMs{0};
    std::atomic<uint64_t> completedFrames{0};
    std::atomic<double> renderTotal{0},frameMean{0},frameMax{0};
    std::array<double,120> frameIntervals{};uint32_t frameSamples=0,frameSampleIndex=0;
    std::chrono::steady_clock::time_point lastRender{};
    double pendingDt=0;
    std::string statusText="Choose a project",errorText;
    sg_context* ctx=nullptr;sg_game* game=nullptr;sg_view* view=nullptr;
    cJSON* mirror=nullptr;
    uint32_t nightEntity=0,walkerEntity=0;
    bool physicsDirty=false,headless=false,visible=true,previewNight=false;
    bool pointerLocked=false, playerCaptured=false, playing=false;
    EditorPointerMotion pointerMotion;
    std::function<bool(float,float)> pointerDeltaHandler;
    std::atomic<bool> markerVisibilityPending{false};
    std::mutex markerVisibilityMutex;
    std::vector<EditorMarkerCandidate> visibleMarkers;
    V markerVisibilityOrigin{};uint64_t markerVisibilityRevision=~0ull;
    std::chrono::steady_clock::time_point markerVisibilityTime{},markerVisibilityScheduled{};
    EditorController controller;
    EditorNavigation navigationMode=EditorNavigation::Walk;
    EditorControllerInput controllerInput{};
    bool externalControllerInput=false;std::array<bool,256> controllerKeys{};
    struct ControllerSnapshot { EditorControllerVector eye;float yaw=0,pitch=0;bool grounded=false;uint64_t generation=~0ull; } controllerSnapshot;
    std::mutex controllerMutex;uint64_t controllerGeneration=0;
    std::atomic<bool> controllerOnFloor{false};
    std::atomic<uint64_t> controllerBatches{0};
    std::atomic<double> controllerQueryTotal{0},controllerMs{0};
    std::mutex transformPreviewMutex;std::vector<EditorDocument::Transform> transformPreview;
    std::vector<uint32_t> transformPreviewIds;bool transformPreviewPending=false;
    std::mutex cameraMutex; sg_render_camera latestCamera{}; bool liveCamera=false;
    V liveForward{},liveRight{},liveUp{};float fieldOfView=65;
    int width=1280,height=720,renderWidth=0,renderHeight=0;
    int childX=0,childY=0;bool childRectSet=false,childShown=false;
    uint64_t syncedRevision=~0ull;
    bool initialNightApplied=false;
    std::string boundsSignature;
    V eye{65,32,60};float yaw=-29.f,pitch=-20.f;
    V orbit{23,5,-15};float orbitDistance=75;
    bool rightMouse=false,middleMouse=false,leftMouse=false,orbiting=false,dragging=false;
    POINT lastMouse{},dragMouse{};
    V dragOrigin{},dragAxis{};float dragStart=0,gizmoLength=3;
    int dragAxisIndex=-1;
    std::vector<Pose> dragPoses;
    std::vector<EditorDocument::Transform> dragChanges;
    std::unordered_map<uint32_t,Pose> previewPoses;
    EditorTool dragTool=EditorTool::Move;
    V dragRight{},dragUp{},dragForward{};float dragUnits=0,dragRadius=1;
    int hoverHandle=-1;
    std::atomic<bool> selectionSurfacePending{false};
    std::mutex selectionSurfaceMutex;sg_physics_hit selectionSurfaceHit{};bool selectionSurfaceValid=false;std::vector<uint32_t> selectionSurfaceIds;
    bool dragCommitted=false;
    std::unordered_map<uint32_t,Pose> livePoses;
    std::mutex poseMutex; std::vector<Pose> poseResult;
    std::vector<uint32_t> poseSelection, poseResultSelection;
    std::atomic<bool> posePending{false};
    uint64_t poseRevision=~0ull,poseResultRevision=~0ull;
    uint64_t poseGeneration=0,poseResultGeneration=~0ull;
    double poseElapsed=1;
    std::unordered_map<std::string,Bounds> meshBounds;
    std::vector<sg_line> previewLines;
    bool lightMarkerVisible=false,lightMarkerSpot=false;
    V lightMarkerPosition{},lightMarkerDirection{0,-1,0};float lightMarkerRange=8,lightMarkerAngle=30;
    std::string previewKey, previewParts; std::array<float,10> previewPose{}; bool previewValid = false;
    std::vector<uint32_t> lastSelection;
    std::vector<sg_line> currentLines;
    std::array<float,16> viewMatrix{},projMatrix{};
    explicit Impl(EditorViewport*o):owner(o){}
    void status(const std::string&s){std::lock_guard<std::mutex> l(statusMutex);statusText=s;}
    void fail(const std::string&s){std::lock_guard<std::mutex> l(statusMutex);errorText=s;statusText=s;}
    static void log(void*u,int32_t level,const char*s){auto*p=(Impl*)u;if(level>=SG_LOG_WARN){std::lock_guard<std::mutex>l(p->statusMutex);if(level==SG_LOG_ERROR)p->errorText=s;}else if(p->isLoading)p->status(s);}
    void post(std::function<void()>f){{std::lock_guard<std::mutex>l(queueMutex);jobs.push_back(std::move(f));}wake.notify_one();}
    template<class F> auto call(F f)->decltype(f()){
        using R=decltype(f());if(std::this_thread::get_id()==worker.get_id())return f();
        auto task=std::make_shared<std::packaged_task<R()>>(std::move(f));auto future=task->get_future();post([task]{(*task)();});return future.get();
    }
    void start(){worker=std::thread([this]{for(;;){std::function<void()>f;{std::unique_lock<std::mutex>l(queueMutex);wake.wait(l,[this]{return quitting||!jobs.empty();});if(quitting&&jobs.empty())break;f=std::move(jobs.front());jobs.pop_front();}f();}});}
    void stop(){if(worker.joinable()){call([this]{if(game){if(view)sg_game_release_view(game,view);sg_game_destroy(game);game=nullptr;}if(view){sg_view_destroy(view);view=nullptr;}if(ctx){sg_context_destroy(ctx);ctx=nullptr;}cJSON_Delete(mirror);mirror=nullptr;});{std::lock_guard<std::mutex>l(queueMutex);quitting=true;}wake.notify_all();worker.join();}isReady=false;isLoading=false;}
    void loadBounds(){
        boundsSignature=print(cJSON_GetObjectItemCaseSensitive(doc->scene,"meshes"));meshBounds.clear();auto*s=cJSON_Parse(read(std::filesystem::path(doc->projectDir)/"models/palmcity/catalog.json").c_str());
        cJSON*asset=nullptr;cJSON_ArrayForEach(asset,s){Bounds b{vec(asset,"min",{-.5f,0,-.5f}),vec(asset,"max",{.5f,1,.5f})};auto*parts=cJSON_GetObjectItemCaseSensitive(asset,"parts");cJSON*part=nullptr;cJSON_ArrayForEach(part,parts){std::string key=std::filesystem::path(edString(part,"glb")).stem().string();meshBounds[key]=b;}if(asset->string)meshBounds[asset->string]=b;}cJSON_Delete(s);
        cJSON*meshes=cJSON_GetObjectItemCaseSensitive(doc->scene,"meshes"),*m=nullptr;
        cJSON_ArrayForEach(m,meshes){std::string name=edString(m,"name");if(meshBounds.count(name))continue;std::string gltf=edString(m,"gltf");auto file=std::filesystem::path(doc->projectDir)/gltf;if(gltf.empty()||!std::filesystem::exists(file))continue;
            std::ifstream f(file,std::ios::binary);uint32_t head[5]{};f.read((char*)head,sizeof head);if(head[0]!=0x46546c67||head[3]>2000000)continue;std::string text(head[3],'\0');f.read(text.data(),text.size());auto*j=cJSON_Parse(text.c_str());if(!j)continue;
            auto*acc=cJSON_GetObjectItemCaseSensitive(j,"accessors");auto*gm=cJSON_GetObjectItemCaseSensitive(j,"meshes");Bounds b{{1e20f,1e20f,1e20f},{-1e20f,-1e20f,-1e20f}};bool found=false;cJSON*mm=nullptr;cJSON_ArrayForEach(mm,gm){cJSON*pr=nullptr;cJSON_ArrayForEach(pr,cJSON_GetObjectItemCaseSensitive(mm,"primitives")){int ix=(int)edNumber(cJSON_GetObjectItemCaseSensitive(pr,"attributes"),"POSITION",-1);auto*a=cJSON_GetArrayItem(acc,ix);if(!cJSON_GetObjectItemCaseSensitive(a,"min"))continue;V lo=vec(a,"min"),hi=vec(a,"max");for(int k=0;k<3;k++){b.lo.data()[k]=std::min(b.lo.data()[k],lo.data()[k]);b.hi.data()[k]=std::max(b.hi.data()[k],hi.data()[k]);}found=true;}}if(found)meshBounds[name]=b;cJSON_Delete(j);
        }
    }
    Bounds bounds(const cJSON*e)const{auto i=meshBounds.find(edString(e,"mesh"));if(i!=meshBounds.end())return i->second;auto*b=cJSON_GetObjectItemCaseSensitive(e,"body");V size=vec(b,"size",{1,1,1}),center=vec(b,"center");return {center-size*.5f,center+size*.5f};}
    Pose pose(const cJSON*e)const{uint32_t id=(uint32_t)edNumber(e,"id");auto preview=previewPoses.find(id);if(preview!=previewPoses.end())return preview->second;if(owner->mode==EditorMode::Play){auto it=livePoses.find(id);if(it!=livePoses.end())return it->second;}return {id,vec(e,"position"),vec(e,"scale",{1,1,1}),quat(e)};}
    std::vector<Pose> samplePoses(const std::vector<uint32_t>&ids){
        std::vector<Pose> result;if(!game||ids.empty())return result;
        std::vector<sg_entity_pose> poses(ids.size());for(auto&p:poses)p.size=sizeof p;
        if(sg_game_get_entity_poses(game,ids.data(),(uint32_t)ids.size(),poses.data())!=SG_OK)return result;
        for(auto&p:poses)if(p.valid)result.push_back({p.id,{p.position[0],p.position[1],p.position[2]},{p.scale[0],p.scale[1],p.scale[2]},{p.rotation[0],p.rotation[1],p.rotation[2],p.rotation[3]}});
        return result;
    }
    void refreshSelectedPoses(){
        if(owner->mode!=EditorMode::Play||owner->selection.empty())return;
        auto ids=owner->selection;auto poses=call([this,ids]{return samplePoses(ids);});
        livePoses.clear();for(auto&p:poses)livePoses[p.id]=p;poseRevision=doc->revision;
        poseSelection=ids;poseElapsed=0;
        {std::lock_guard<std::mutex>lock(poseMutex);poseResultRevision=~0ull;}
    }
    void updateSelectedPoses(double dt){
        if(owner->mode!=EditorMode::Play||playerCaptured||owner->selection.empty()){livePoses.clear();poseSelection.clear();poseElapsed=1;return;}
        if(dragging)return;
        if(poseRevision!=doc->revision){livePoses.clear();poseElapsed=1;}
        {std::lock_guard<std::mutex>lock(poseMutex);if(poseResultGeneration==poseGeneration&&poseResultRevision==doc->revision&&poseResultSelection==owner->selection){livePoses.clear();for(auto&p:poseResult)livePoses[p.id]=p;poseRevision=poseResultRevision;poseResultRevision=~0ull;}}
        poseElapsed+=dt;if((poseSelection!=owner->selection||poseElapsed>=1.0/15.0)&&!posePending.exchange(true)){
            auto ids=owner->selection;auto revision=doc->revision,generation=poseGeneration;poseSelection=ids;poseElapsed=0;
            post([this,ids,revision,generation]{auto poses=samplePoses(ids);{std::lock_guard<std::mutex>lock(poseMutex);poseResult=std::move(poses);poseResultSelection=ids;poseResultRevision=revision;poseResultGeneration=generation;}posePending=false;});
        }
    }
    Bounds worldBounds(const cJSON*e)const{auto b=bounds(e);auto at=pose(e);V p=at.p,s=at.s;Q q=at.q;Bounds w{{1e20f,1e20f,1e20f},{-1e20f,-1e20f,-1e20f}};for(int i=0;i<8;i++){V v{(i&1?b.hi.x:b.lo.x)*s.x,(i&2?b.hi.y:b.lo.y)*s.y,(i&4?b.hi.z:b.lo.z)*s.z};v=p+qr(q,v);for(int k=0;k<3;k++){w.lo.data()[k]=std::min(w.lo.data()[k],v.data()[k]);w.hi.data()[k]=std::max(w.hi.data()[k],v.data()[k]);}}return w;}
    V forward()const{if(owner->mode==EditorMode::Play&&liveCamera)return liveForward;float y=yaw*pi/180,p=pitch*pi/180;return {std::sin(y)*std::cos(p),std::sin(p),-std::cos(y)*std::cos(p)};}
    V right()const{if(owner->mode==EditorMode::Play&&liveCamera)return liveRight;return norm(cross(forward(),{0,1,0}));}
    V up()const{if(owner->mode==EditorMode::Play&&liveCamera)return liveUp;return cross(right(),forward());}
    void matrices(){V f=forward(),r=right(),u=up();viewMatrix={r.x,u.x,-f.x,0,r.y,u.y,-f.y,0,r.z,u.z,-f.z,0,-dot(r,eye),-dot(u,eye),dot(f,eye),1};float sy=1.f/std::tan(fieldOfView*pi/360),aspect=(float)width/std::max(1,height);projMatrix={sy/aspect,0,0,0,0,sy,0,0,0,0,0,-1,0,0,.03f,0};}
    V ray(int x,int y)const{float sy=std::tan(fieldOfView*pi/360),aspect=(float)width/std::max(1,height);return norm(forward()+right()*(((float)x/width*2-1)*sy*aspect)+up()*((1-(float)y/height*2)*sy));}
    bool project(V p,float&x,float&y)const{V d=p-eye;float z=dot(d,forward());if(z<.02f)return false;float sy=std::tan(fieldOfView*pi/360);x=width*.5f+dot(d,right())/z/sy*height*.5f;y=height*.5f-dot(d,up())/z/sy*height*.5f;return true;}
    V pivot()const{if(owner->selection.empty())return orbit;V c{};int n=0;for(auto id:owner->selection)if(auto*e=doc->find(id)){auto b=worldBounds(e);c=c+(b.lo+b.hi)*.5f;n++;}return n?c*(1.f/n):orbit;}
    V axis(int i)const{V a{};a.data()[i]=1;if(owner->localAxes&&!owner->selection.empty())if(auto*e=doc->find(owner->selection[0]))a=qr(pose(e).q,a);return a;}
    void line(std::vector<sg_line>&ls,V a,V b,uint32_t color){sg_line l{};std::copy(a.data(),a.data()+3,l.a);std::copy(b.data(),b.data()+3,l.b);l.color_a=l.color_b=color;ls.push_back(l);}
    void box(std::vector<sg_line>&ls,const Bounds&b,V p,Q q,V s,uint32_t col){V corners[8];for(int i=0;i<8;i++)corners[i]=p+qr(q,{(i&1?b.hi.x:b.lo.x)*s.x,(i&2?b.hi.y:b.lo.y)*s.y,(i&4?b.hi.z:b.lo.z)*s.z});for(int i=0;i<8;i++)for(int k=0;k<3;k++)if(!(i&(1<<k)))line(ls,corners[i],corners[i|(1<<k)],col);}
    float dpi()const{return child?GetDpiForWindow(child)/96.f:1.f;}
    float pixelUnits(V p)const{return 2*std::max(.05f,dot(p-eye,forward()))*std::tan(fieldOfView*pi/360)/std::max(1,height);}
    void gizmoShape(std::vector<sg_gizmo_desc>& gs,uint32_t shape,V at,V x,V y,V z,uint32_t color){
        sg_gizmo_desc g{};g.size=sizeof g;g.shape=shape;g.flags=SG_GIZMO_ON_TOP;
        for(int k=0;k<3;k++){g.transform[k]=x.data()[k];g.transform[4+k]=y.data()[k];g.transform[8+k]=z.data()[k];g.transform[12+k]=at.data()[k];}g.transform[15]=1;
        for(int k=0;k<4;k++)g.color[k]=float((color>>(k*8))&255)/255;gs.push_back(g);
    }
    void gizmoStroke(std::vector<sg_gizmo_desc>&gs,V a,V b,float width,uint32_t color){V z=b-a,n=norm(z),x=norm(cross(std::abs(n.y)>.9f?V{1,0,0}:V{0,1,0},n))*width;gizmoShape(gs,SG_GIZMO_CYLINDER,a,x,cross(n,x),z,color);}
    void hoverBox(std::vector<sg_gizmo_desc>&gs,const Bounds&b,V p,Q q,V scale){
        V corners[8];for(int i=0;i<8;i++)corners[i]=p+qr(q,{(i&1?b.hi.x:b.lo.x)*scale.x,(i&2?b.hi.y:b.lo.y)*scale.y,(i&4?b.hi.z:b.lo.z)*scale.z});
        for(int i=0;i<8;i++)for(int k=0;k<3;k++)if(!(i&(1<<k))){V a=corners[i],end=corners[i|(1<<k)];if(length(end-a)>.00001f)gizmoStroke(gs,a,end,2*pixelUnits((a+end)*.5f)*dpi(),0xff69dfff);}
    }
    void lightMarker(std::vector<sg_gizmo_desc>&gs){
        if(!lightMarkerVisible)return;
        V p=lightMarkerPosition;float unit=pixelUnits(p)*dpi();uint32_t color=0xff8eeaff;
        gizmoShape(gs,SG_GIZMO_SPHERE,p,{11*unit,0,0},{0,11*unit,0},{0,0,11*unit},color);
        for(int n=0;n<8;n++){float a=n*pi/4;V v=right()*std::cos(a)+up()*std::sin(a);gizmoStroke(gs,p+v*(9*unit),p+v*(14*unit),1.6f*unit,color);}
        if(!lightMarkerSpot)return;
        V d=lightMarkerDirection,b=norm(cross(std::abs(d.y)>.9f?V{1,0,0}:V{0,1,0},d)),c=cross(d,b);
        // Compact direction guide. The actual range remains editable separately;
        // a huge always-on-top range sphere would obscure the working surface.
        float reach=std::min(lightMarkerRange,72*unit),radius=std::min(reach*.85f,reach*std::tan(lightMarkerAngle*pi/180));
        V end=p+d*reach;
        for(int n=0;n<24;n++){float a=n*2*pi/24,next=(n+1)*2*pi/24;V rim=end+(b*std::cos(a)+c*std::sin(a))*radius;gizmoStroke(gs,rim,end+(b*std::cos(next)+c*std::sin(next))*radius,1.4f*unit,color);if(n%6==0)gizmoStroke(gs,p,rim,1.4f*unit,color);}
    }
    int hitHandle(int x,int y){
        if(owner->selection.empty())return -1;V p=pivot();float px,py;if(!project(p,px,py))return -1;float density=dpi();
        if(std::abs(x-px)<=11*density&&std::abs(y-py)<=11*density)return 3;
        float best=9*density;int chosen=-1;
        auto segment=[&](V a,V b,int i){float ax,ay,bx,by;if(!project(a,ax,ay)||!project(b,bx,by))return;float dx=bx-ax,dy=by-ay,l=dx*dx+dy*dy;if(l<1)return;float t=std::clamp(((x-ax)*dx+(y-ay)*dy)/l,0.f,1.f),d=std::hypot(ax+t*dx-x,ay+t*dy-y);if(d<best){best=d;chosen=i;}};
        for(int i=0;i<3;i++)if(owner->tool==EditorTool::Rotate){V a=axis((i+1)%3),b=axis((i+2)%3);for(int k=0;k<96;k++){float t=k*2*pi/96,u=(k+1)*2*pi/96;segment(p+(a*std::cos(t)+b*std::sin(t))*gizmoLength,p+(a*std::cos(u)+b*std::sin(u))*gizmoLength,i);}}
        else segment(p+axis(i)*(gizmoLength*.22f),p+axis(i)*gizmoLength,i);
        return chosen;
    }
    void overlay(){std::vector<sg_line>ls=previewLines;std::vector<sg_gizmo_desc>gs;if(owner->mode!=EditorMode::Play||!playerCaptured){for(auto id:owner->selection)if(auto*e=doc->find(id)){auto at=pose(e);box(ls,bounds(e),at.p,at.q,at.s,0xff71eec5);}for(auto id:owner->hoverSelection)if(auto*e=doc->find(id)){auto at=pose(e);hoverBox(gs,bounds(e),at.p,at.q,at.s);}
        if(!owner->selection.empty()&&!owner->placing&&(owner->mode!=EditorMode::Build||(owner->buildGizmos&&!owner->playerControl()))){
            V p=pivot();float unit=pixelUnits(p)*dpi();if(!dragging)gizmoLength=92*unit;uint32_t colors[]={0xff6e72ff,0xff97db80,0xffffb870};
            for(int i=0;i<3;i++){uint32_t col=(dragging?dragAxisIndex:hoverHandle)==i?0xff7eeaff:colors[i];V a=axis(i),end=p+a*gizmoLength;
                if(owner->tool==EditorTool::Rotate){V b=axis((i+1)%3),c=axis((i+2)%3);for(int k=0;k<96;k++){float t=k*2*pi/96,u=(k+1)*2*pi/96;gizmoStroke(gs,p+(b*std::cos(t)+c*std::sin(t))*gizmoLength,p+(b*std::cos(u)+c*std::sin(u))*gizmoLength,3*unit,col);}}
                else{gizmoStroke(gs,p+a*(12*unit),end,4*unit,col);V tangent=norm(cross(std::abs(a.y)>.9f?V{1,0,0}:V{0,1,0},a)),bit=cross(a,tangent);gizmoShape(gs,owner->tool==EditorTool::Scale?SG_GIZMO_BOX:SG_GIZMO_CONE,end,tangent*(13*unit),bit*(13*unit),a*(18*unit),col);}
            }
            uint32_t center=(dragging?dragAxisIndex:hoverHandle)==3?0xff7eeaff:0xffe8f4f4;
            gizmoShape(gs,SG_GIZMO_BOX,p,right()*(16*unit),up()*(16*unit),forward()*(2*unit),center);
        }}
        lightMarker(gs);post([this,ls=std::move(ls),gs=std::move(gs)]{if(!game)return;sg_game_set_lines(game,ls.data(),(uint32_t)ls.size());sg_game_set_gizmos(game,gs.data(),(uint32_t)gs.size());});
    }
    bool rayHit(V origin,V dir,float distance,sg_physics_hit&hit,uint32_t ignore=0){if(!isReady)return false;return call([this,origin,dir,distance,ignore,&hit]{if(physicsDirty){sg_game_sync_scene_physics(game);physicsDirty=false;}hit={};hit.size=sizeof hit;return sg_game_raycast_ex(game,origin.data(),dir.data(),distance,0,ignore,SG_WORLD_SGPU,&hit)==SG_OK&&hit.hit;});}
    bool selectionHit(V origin,V direction,float distance,const std::vector<uint32_t>& ignored,sg_physics_hit& hit){
        direction=norm(direction);if(length(direction)<.5f||distance<=0)return false;
        if(physicsDirty){sg_game_sync_scene_physics(game);physicsDirty=false;}
        uint32_t ignore=ignored.empty()?0:ignored.front();float remaining=distance;
        for(size_t attempt=0;attempt<std::min(size_t(128),ignored.size()*4+8);attempt++){
            hit={};hit.size=sizeof hit;if(sg_game_raycast_ex(game,origin.data(),direction.data(),remaining,0,ignore,SG_WORLD_SGPU,&hit)!=SG_OK||!hit.hit)return false;
            if(std::find(ignored.begin(),ignored.end(),hit.entity_id)==ignored.end())return true;
            float advance=std::max(.001f,hit.distance+.001f);origin=origin+direction*advance;remaining-=advance;if(remaining<=0)return false;ignore=hit.entity_id;
        }return false;
    }
    void controllerQueries(const EditorControllerCast*casts,uint32_t count,EditorControllerHit*hits){
        std::vector<sg_physics_cast> requests(count);std::vector<sg_physics_hit> answers(count);
        for(uint32_t n=0;n<count;n++){auto&c=casts[n];auto&r=requests[n];r.size=sizeof r;r.origin[0]=c.origin.x;r.origin[1]=c.origin.y;r.origin[2]=c.origin.z;r.direction[0]=c.direction.x;r.direction[1]=c.direction.y;r.direction[2]=c.direction.z;r.distance=c.distance;r.radius=c.radius;answers[n].size=sizeof answers[n];}
        auto began=std::chrono::steady_clock::now();auto result=sg_game_raycast_batch(game,requests.data(),count,SG_WORLD_SGPU,answers.data());++controllerBatches;controllerQueryTotal=controllerQueryTotal.load()+std::chrono::duration<double>(std::chrono::steady_clock::now()-began).count();if(result!=SG_OK){fail(sg_last_error());return;}
        for(uint32_t n=0;n<count;n++){auto&a=answers[n];hits[n]={a.hit!=0,a.distance,{a.normal[0],a.normal[1],a.normal[2]},a.entity_id};}
    }
    std::array<float,16> controllerView()const{auto e=controller.eye();float y=controller.yaw()*pi/180,p=controller.pitch()*pi/180;V f{std::sin(y)*std::cos(p),std::sin(p),-std::cos(y)*std::cos(p)},r=norm(cross(f,{0,1,0})),u=cross(r,f),eye{e.x,e.y,e.z};return {r.x,u.x,-f.x,0,r.y,u.y,-f.y,0,r.z,u.z,-f.z,0,-dot(r,eye),-dot(u,eye),dot(f,eye),1};}
    void initialLoad(const std::string&project,const std::string&scene,bool validationOn,int initialWidth,int initialHeight){
        status("Opening native renderer...");std::string tools=(std::filesystem::path(repo)/".toolchain").string(),cache=(std::filesystem::path(project).parent_path()/".sgpu/spirv").string();
        sg_context_desc cd{};cd.size=sizeof cd;cd.flags=(validationOn?SG_CONTEXT_VALIDATION:0)|(headless?SG_CONTEXT_HEADLESS:0);cd.log=log;cd.log_user=this;cd.tool_dir=tools.c_str();cd.cache_dir=cache.c_str();
        if(sg_context_create(&cd,&ctx)!=SG_OK){fail(sg_last_error());isLoading=false;return;}
        sg_game_desc gd{};gd.size=sizeof gd;gd.flags=SG_GAME_EDITOR;
        if(sg_game_load(ctx,project.c_str(),&gd,&game)!=SG_OK){fail(game?sg_game_diagnostics(game):sg_last_error());isLoading=false;return;}
        if(sg_game_set_scene_json(game,scene.c_str())!=SG_OK){fail(sg_last_error());isLoading=false;return;}
        mirror=cJSON_Parse(scene.c_str());discoverComponents();sg_game_set_editor_preview_types(game,"SyntyLights,SyntyVolumetrics");sg_game_sync_scene_physics(game);
        sg_result r=headless?sg_view_create_offscreen(ctx,initialWidth,initialHeight,&view):sg_view_create_hwnd(ctx,child,initialWidth,initialHeight,&view);
        if(r!=SG_OK){fail(sg_last_error());isLoading=false;return;}renderWidth=initialWidth;renderHeight=initialHeight;sg_view_set_vsync(view,0);sg_game_set_paused(game,0);isReady=true;isLoading=false;status("Ready — right mouse to fly, click to select");
    }
    void discoverComponents(){nightEntity=walkerEntity=0;cJSON*e=nullptr;cJSON_ArrayForEach(e,cJSON_GetObjectItemCaseSensitive(mirror,"entities")){cJSON*c=nullptr;cJSON_ArrayForEach(c,cJSON_GetObjectItemCaseSensitive(e,"components")){std::string t=edString(c,"type");if(t=="PalmNight")nightEntity=(uint32_t)edNumber(e,"id");if(t=="FlatWalker")walkerEntity=(uint32_t)edNumber(e,"id");}}}
    void applyNight(){if(nightEntity){sg_game_set_component_property(game,nightEntity,"PalmNight",0,"StartNight",previewNight?"true":"false");sg_game_set_component_property(game,nightEntity,"PalmNight",0,"Night",previewNight?"1":"0");sg_game_set_component_property(game,nightEntity,"PalmNight",0,"Blend",previewNight?"1":"0");}}
    void sync(const std::string&text){
        if(!game)return;auto*next=cJSON_Parse(text.c_str());if(!next)return;bool full=!mirror;
        for(const char*k:{"meshes","materials","environment","lights"})if(!same(cJSON_GetObjectItemCaseSensitive(next,k),cJSON_GetObjectItemCaseSensitive(mirror,k)))full=true;
        auto*oldEntities=cJSON_GetObjectItemCaseSensitive(mirror,"entities"),*entities=cJSON_GetObjectItemCaseSensitive(next,"entities");if(cJSON_GetArraySize(oldEntities)!=cJSON_GetArraySize(entities))full=true;
        std::unordered_map<uint32_t,cJSON*>old; cJSON*e=nullptr;cJSON_ArrayForEach(e,oldEntities)old[(uint32_t)edNumber(e,"id")]=e;
        if(!full)cJSON_ArrayForEach(e,entities){auto it=old.find((uint32_t)edNumber(e,"id"));if(it==old.end()){full=true;break;}for(const char*k:{"mesh","material","body","visible","castShadows","tint"})if(!same(cJSON_GetObjectItemCaseSensitive(e,k),cJSON_GetObjectItemCaseSensitive(it->second,k))){full=true;break;}if(full)break;}
        std::vector<uint32_t> bodyChanges;
        std::unordered_map<uint32_t,cJSON*> upcoming;cJSON_ArrayForEach(e,entities){uint32_t id=(uint32_t)edNumber(e,"id");upcoming[id]=e;auto it=old.find(id);bool changed=it==old.end();if(!changed)for(const char*k:{"position","rotation","scale","body","mesh"})if(!same(cJSON_GetObjectItemCaseSensitive(e,k),cJSON_GetObjectItemCaseSensitive(it->second,k)))changed=true;if(changed)bodyChanges.push_back(id);}
        for(auto&entry:old)if(!upcoming.count(entry.first))bodyChanges.push_back(entry.first);
        if(full){
            cJSON* merged=cJSON_Duplicate(next,true);
            if(playing){
                char* liveText=nullptr;
                if(sg_game_get_scene_json(game,&liveText)!=SG_OK){cJSON_Delete(merged);cJSON_Delete(next);fail(sg_last_error());return;}
                cJSON* live=cJSON_Parse(liveText);sg_free(liveText);std::unordered_map<uint32_t,cJSON*> runtime;
                cJSON*le=nullptr;cJSON_ArrayForEach(le,cJSON_GetObjectItemCaseSensitive(live,"entities"))runtime[(uint32_t)edNumber(le,"id")]=le;
                cJSON_ArrayForEach(le,cJSON_GetObjectItemCaseSensitive(merged,"entities")){
                    uint32_t id=(uint32_t)edNumber(le,"id");auto before=old.find(id),now=runtime.find(id);if(before==old.end()||now==runtime.end())continue;
                    for(const char*k:{"position","rotation","scale"})if(same(cJSON_GetObjectItemCaseSensitive(le,k),cJSON_GetObjectItemCaseSensitive(before->second,k))){auto*v=cJSON_GetObjectItemCaseSensitive(now->second,k);if(v){cJSON_DeleteItemFromObjectCaseSensitive(le,k);cJSON_AddItemToObject(le,k,cJSON_Duplicate(v,true));}}
                }
                cJSON_Delete(live);
            }
            auto mergedText=print(merged);cJSON_Delete(merged);
            if(sg_game_set_scene_json(game,mergedText.c_str())!=SG_OK){fail(sg_last_error());cJSON_Delete(next);return;}
        }
        else cJSON_ArrayForEach(e,entities){
            uint32_t id=(uint32_t)edNumber(e,"id");auto*before=old[id];
            if(!same(cJSON_GetObjectItemCaseSensitive(e,"position"),cJSON_GetObjectItemCaseSensitive(before,"position"))||!same(cJSON_GetObjectItemCaseSensitive(e,"rotation"),cJSON_GetObjectItemCaseSensitive(before,"rotation"))||!same(cJSON_GetObjectItemCaseSensitive(e,"scale"),cJSON_GetObjectItemCaseSensitive(before,"scale"))){V p=vec(e,"position"),s=vec(e,"scale",{1,1,1});Q q=quat(e);if(sg_game_set_entity_transform(game,id,p.data(),q.data(),s.data())!=SG_OK)fail(sg_last_error());}
            auto*bc=cJSON_GetObjectItemCaseSensitive(before,"components"),*nc=cJSON_GetObjectItemCaseSensitive(e,"components");
            if(!same(bc,nc)){
                bool replace=cJSON_GetArraySize(bc)!=cJSON_GetArraySize(nc);std::unordered_map<std::string,uint32_t>ordinals;
                if(!replace)for(int j=0;j<cJSON_GetArraySize(nc);j++){auto*n=cJSON_GetArrayItem(nc,j),*b=cJSON_GetArrayItem(bc,j);std::string type=edString(n,"type");uint32_t ordinal=ordinals[type]++;if(type!=edString(b,"type")){replace=true;break;}
                    cJSON*f=nullptr;cJSON_ArrayForEach(f,b)if(f->string&&!cJSON_GetObjectItemCaseSensitive(n,f->string)){replace=true;break;}
                    if(replace)break;cJSON_ArrayForEach(f,n){if(!f->string||std::string(f->string)=="type"||same(f,cJSON_GetObjectItemCaseSensitive(b,f->string)))continue;auto value=print(f);if(sg_game_set_component_property(game,id,type.c_str(),ordinal,f->string,value.c_str())!=SG_OK){replace=true;break;}}if(replace)break;
                }
                if(replace){auto json=nc?print(nc):"[]";if(sg_game_set_entity_components(game,id,json.c_str())!=SG_OK)fail(sg_last_error());}
            }
        }
        if(!bodyChanges.empty()&&sg_game_patch_scene_physics(game,bodyChanges.data(),(uint32_t)bodyChanges.size())!=SG_OK)fail(sg_last_error());
        if(!bodyChanges.empty())controller.invalidateSupport();
        physicsDirty=false;cJSON_Delete(mirror);mirror=next;discoverComponents();if(!playing)applyNight();
    }
    void beginDrag(int x,int y){
        if(owner->selection.empty()||owner->placing)return;int chosen=hitHandle(x,y);if(chosen<0)return;
        refreshSelectedPoses();dragOrigin=pivot();dragAxisIndex=chosen;dragAxis=chosen<3?axis(chosen):forward();dragTool=owner->tool;
        dragRight=right();dragUp=up();dragForward=forward();dragUnits=pixelUnits(dragOrigin);dragRadius=gizmoLength;dragMouse={x,y};dragCommitted=false;dragChanges.clear();dragPoses.clear();
        for(auto id:owner->selection)if(auto*e=doc->find(id))if(!cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(e,"editorLocked")))dragPoses.push_back(pose(e));
        if(dragPoses.empty())return;dragging=true;SetCapture(child);
    }
    void drag(int x,int y){
        if(!dragging)return;float px,py;if(!project(dragOrigin,px,py))return;float dx=float(x-dragMouse.x),dy=float(y-dragMouse.y),density=dpi();
        bool snap=owner->mode==EditorMode::Build?(GetKeyState(VK_CONTROL)&0x8000)!=0:owner->snapping&&!(GetKeyState(VK_MENU)&0x8000);
        float amount=0;if(dragAxisIndex<3){float ex,ey;if(!project(dragOrigin+dragAxis*dragRadius,ex,ey))return;float sx=ex-px,sy=ey-py,l=std::hypot(sx,sy);if(l<1)l=1;amount=(dx*sx+dy*sy)/l;}
        V displacement{};Q rotation{0,0,0,1};float factor=1;
        if(dragTool==EditorTool::Move){if(dragAxisIndex==3)displacement=dragRight*snapped(dx*dragUnits,owner->moveSnap,snap)+dragUp*snapped(-dy*dragUnits,owner->moveSnap,snap);
            else {float ex,ey;project(dragOrigin+dragAxis*dragRadius,ex,ey);float pixels=std::max(1.f,std::hypot(ex-px,ey-py));displacement=dragAxis*snapped(amount*dragRadius/pixels,owner->moveSnap,snap);}}
        else if(dragTool==EditorTool::Rotate){if(dragAxisIndex==3){rotation=qm(qa(dragUp,snapped(dx*.5f/density,owner->angleSnap,snap)),qa(dragRight,snapped(dy*.5f/density,owner->angleSnap,snap)));}
            else {float angle=(dx-dy)*.5f/density;float startX=dragMouse.x-px,startY=dragMouse.y-py,endX=x-px,endY=y-py;if(std::abs(dot(dragAxis,dragForward))>.3f)angle=std::atan2(startX*endY-startY*endX,startX*endX+startY*endY)*180/pi*(dot(dragAxis,dragForward)>0?1:-1);rotation=qa(dragAxis,snapped(angle,owner->angleSnap,snap));}}
        else factor=std::max(.01f,snapped(dragAxisIndex==3?std::exp(-dy*.01f/density):1+amount*.01f/density,owner->scaleSnap,snap));
        bool moved=false;std::vector<EditorDocument::Transform> changes;
        for(auto&p:dragPoses){V at=p.p,s=p.s;Q q=p.q;if(dragTool==EditorTool::Move)at=at+displacement;
            else if(dragTool==EditorTool::Rotate){q=qm(rotation,p.q);at=dragOrigin+qr(rotation,p.p-dragOrigin);}
            else if(dragAxisIndex==3){s=s*factor;at=dragOrigin+(p.p-dragOrigin)*factor;}
            else{s.data()[dragAxisIndex]*=factor;V offset=p.p-dragOrigin;at=at+dragAxis*(dot(offset,dragAxis)*(factor-1));}
            moved|=length(at-p.p)>1e-6f||length(s-p.s)>1e-6f||q!=p.q;changes.push_back({p.id,{at.x,at.y,at.z},{q[0],q[1],q[2],q[3]},{s.x,s.y,s.z}});
        }
        if(owner->mode==EditorMode::Play){if(!moved&&!dragCommitted)return;if(!dragCommitted)doc->checkpoint("Transform selection");if(doc->setTransforms(changes)){dragCommitted=true;owner->syncDocument();}}
        else{dragCommitted=moved;dragChanges=changes;owner->previewTransforms(changes);}
    }
    void endDrag(bool commit=true){
        if(!dragging)return;dragging=false;
        if(owner->mode!=EditorMode::Play){if(commit&&dragCommitted&&!dragChanges.empty()){doc->checkpoint("Transform selection");if(doc->setTransforms(dragChanges))owner->syncDocument();}owner->clearTransformPreview();}
        dragChanges.clear();dragPoses.clear();poseElapsed=1;{std::lock_guard<std::mutex>lock(poseMutex);poseResultRevision=~0ull;}if(GetCapture()==child)ReleaseCapture();
        post([this]{if(game&&physicsDirty){sg_game_sync_scene_physics(game);physicsDirty=false;}});
    }
    void select(int x,int y){if(!isReady)return;uint32_t id=call([this,x,y]{uint32_t n=0;sg_game_pick(game,view,(uint32_t)std::max(0,x),(uint32_t)std::max(0,y),&n);return n;});auto*e=doc->find(id);if(e&&cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(e,"editorLocked")))return;bool ctrl=(GetKeyState(VK_CONTROL)&0x8000)!=0;if(!ctrl)owner->selection.clear();if(!e)return;auto ids=owner->selectAssembly?doc->assembly(id):std::vector<uint32_t>{id};for(auto n:ids){auto it=std::find(owner->selection.begin(),owner->selection.end(),n);if(ctrl&&it!=owner->selection.end())owner->selection.erase(it);else if(it==owner->selection.end())owner->selection.push_back(n);}refreshSelectedPoses();}
    void confinePointer(){if(!child||!IsWindowVisible(child))return;RECT r;GetClientRect(child,&r);POINT a{r.left,r.top},b{r.right,r.bottom};ClientToScreen(child,&a);ClientToScreen(child,&b);r={a.x,a.y,b.x,b.y};ClipCursor(&r);}
    bool pointerForeground()const{return child&&GetAncestor(GetForegroundWindow(),GA_ROOT)==GetAncestor(child,GA_ROOT);}
    // Never warp on capture, motion, or release. In particular, recentering an
    // absolute remote pointer creates a feedback loop that can spin the camera.
    void lockPointer(){if(pointerLocked||!child||!pointerForeground())return;GetCursorPos(&lastMouse);ScreenToClient(child,&lastMouse);pointerLocked=true;pointerMotion.begin(GetTickCount());SetCursor(nullptr);}
    void unlockPointer(){pointerMotion.end();if(!pointerLocked)return;pointerLocked=false;ClipCursor(nullptr);SetCursor(LoadCursor(nullptr,IDC_ARROW));}
    void pointerDelta(EditorPointerMotion::Delta d){
        if(d.x==0&&d.y==0)return;
        if(pointerDeltaHandler&&pointerDeltaHandler(d.x,d.y))return;
        float precision=(GetKeyState(VK_MENU)&0x8000)?.2f:1.f;
        if(owner->mode==EditorMode::Build){if(!externalControllerInput){controllerInput.lookYawDegrees+=d.x*.18f*precision;controllerInput.lookPitchDegrees-=d.y*.18f*precision;}}
        else if(owner->playerControl())post([this,d]{if(game)sg_input_mouse_delta(game,d.x,d.y);});
        else if(rightMouse){yaw+=d.x*.18f*precision;pitch=std::clamp(pitch-d.y*.18f*precision,-89.f,89.f);}
    }
    static LRESULT CALLBACK windowProc(HWND h,UINT msg,WPARAM w,LPARAM l){auto*p=(Impl*)GetWindowLongPtrW(h,GWLP_USERDATA);if(msg==WM_NCCREATE){p=(Impl*)((CREATESTRUCTW*)l)->lpCreateParams;SetWindowLongPtrW(h,GWLP_USERDATA,(LONG_PTR)p);}if(!p)return DefWindowProcW(h,msg,w,l);auto&o=*p->owner;int x=GET_X_LPARAM(l),y=GET_Y_LPARAM(l);
        switch(msg){
        case WM_INPUT:{RAWINPUT input{};UINT bytes=sizeof input;if(p->pointerLocked&&p->pointerForeground()&&GetRawInputData((HRAWINPUT)l,RID_INPUT,&input,&bytes,sizeof(RAWINPUTHEADER))!=UINT(-1)&&input.header.dwType==RIM_TYPEMOUSE){
            const auto&m=input.data.mouse;uint32_t time=uint32_t(GetMessageTime());uintptr_t device=reinterpret_cast<uintptr_t>(input.header.hDevice);
            if(m.usFlags&MOUSE_MOVE_ABSOLUTE){
                ClipCursor(nullptr);bool virtualDesktop=(m.usFlags&MOUSE_VIRTUAL_DESKTOP)!=0;
                EditorPointerMotion::Desktop desktop{virtualDesktop?GetSystemMetrics(SM_XVIRTUALSCREEN):0,virtualDesktop?GetSystemMetrics(SM_YVIRTUALSCREEN):0,GetSystemMetrics(virtualDesktop?SM_CXVIRTUALSCREEN:SM_CXSCREEN),GetSystemMetrics(virtualDesktop?SM_CYVIRTUALSCREEN:SM_CYSCREEN)};
                p->pointerDelta(p->pointerMotion.absolute(m.lLastX,m.lLastY,device,desktop,time));
            }else{p->confinePointer();p->pointerDelta(p->pointerMotion.relative(m.lLastX,m.lLastY,device,time));}}
            // Foreground WM_INPUT always reaches DefWindowProc for cleanup.
            break;}
        case WM_ERASEBKGND:return 1;
        case WM_SETFOCUS:return 0;
        case WM_SETCURSOR:if(p->pointerLocked){SetCursor(nullptr);return TRUE;}break;
        case WM_CAPTURECHANGED:if((HWND)l!=h){p->endDrag(false);o.releaseMouse();}return 0;
        case WM_KILLFOCUS:p->endDrag(false);o.releaseMouse();return 0;
        case WM_RBUTTONDOWN:if(p->dragging)return 0;if(o.mode==EditorMode::Play||o.mode==EditorMode::Build){o.setPlayerControl(true);return 0;}p->rightMouse=true;p->lastMouse={x,y};SetFocus(h);SetCapture(h);p->lockPointer();return 0;
        case WM_MBUTTONDOWN:if(o.mode==EditorMode::Build)return 0;p->middleMouse=true;p->lastMouse={x,y};SetFocus(h);SetCapture(h);return 0;
        case WM_RBUTTONUP:if(p->dragging||o.playerControl())return 0;p->rightMouse=false;p->unlockPointer();ReleaseCapture();return 0;
        case WM_MBUTTONUP:if(o.mode==EditorMode::Build)return 0;p->middleMouse=false;ReleaseCapture();return 0;
        case WM_LBUTTONDOWN:SetFocus(h);p->leftMouse=true;p->lastMouse={x,y};if(o.placing)return 0;if(o.mode==EditorMode::Build){if(o.buildGizmos&&!o.playerControl())p->beginDrag(x,y);return 0;}if(o.playerControl()){p->post([p]{if(p->game)sg_input_mouse_button(p->game,0,1);});return 0;}if(GetKeyState(VK_MENU)&0x8000){p->orbiting=true;p->orbit=p->pivot();p->orbitDistance=std::max(.1f,length(p->orbit-p->eye));SetCapture(h);return 0;}p->beginDrag(x,y);if(!p->dragging)p->select(x,y);return 0;
        case WM_LBUTTONUP:p->leftMouse=false;p->orbiting=false;if(o.mode==EditorMode::Build){p->endDrag();return 0;}if(o.playerControl()){if(!o.placing)p->post([p]{if(p->game)sg_input_mouse_button(p->game,0,0);});return 0;}p->endDrag();ReleaseCapture();return 0;
        case WM_MOUSEMOVE:{float dx=(float)(x-p->lastMouse.x),dy=(float)(y-p->lastMouse.y);p->lastMouse={x,y};if(p->pointerLocked){if(p->pointerForeground())p->pointerDelta(p->pointerMotion.legacy(x,y,uint32_t(GetMessageTime())));return 0;}if(o.playerControl())return 0;if(!p->dragging)p->hoverHandle=(!o.placing&&(o.mode!=EditorMode::Build||o.buildGizmos))?p->hitHandle(x,y):-1;if(p->dragging)p->drag(x,y);else if(o.mode!=EditorMode::Play&&(p->rightMouse||p->orbiting)){p->yaw+=dx*.18f;p->pitch=std::clamp(p->pitch-dy*.18f,-89.f,89.f);if(p->orbiting)p->eye=p->orbit-p->forward()*p->orbitDistance;}else if(o.mode!=EditorMode::Play&&p->middleMouse){float speed=std::max(.005f,length(p->pivot()-p->eye)*.0015f);p->eye=p->eye+p->right()*(-dx*speed)+p->up()*(dy*speed);}return 0;}
        case WM_MOUSEWHEEL:if(o.mode==EditorMode::Play||o.mode==EditorMode::Build)return 0;if(p->rightMouse)o.flySpeed=std::clamp(o.flySpeed*(GET_WHEEL_DELTA_WPARAM(w)>0?1.2f:.8333f),.1f,500.f);else p->eye=p->eye+p->forward()*(GET_WHEEL_DELTA_WPARAM(w)/120.f*std::max(.5f,length(p->pivot()-p->eye)*.1f));return 0;
        case WM_KEYDOWN:case WM_KEYUP:{bool down=msg==WM_KEYDOWN;if(w==VK_F11||((o.builderEnabled||o.mode==EditorMode::Build)&&(w==VK_TAB||w==VK_ESCAPE||w=='Q')))return 0;if(o.mode==EditorMode::Build){if(o.playerControl()&&w<256)p->controllerKeys[w]=down;return 0;}if(o.playerControl()){uint32_t key=(uint32_t)w;p->post([p,key,down]{if(p->game)sg_input_key(p->game,key,down);});return 0;}if(!down||(l&(1u<<30)))return 0;if(p->rightMouse&&w!=VK_ESCAPE)return 0;bool ctrl=GetKeyState(VK_CONTROL)&0x8000;if(w==VK_ESCAPE){o.placing=false;o.clearPreview();o.releaseMouse();}else if(ctrl&&w=='S')p->doc->save();else if(ctrl&&w=='Z'){if(GetKeyState(VK_SHIFT)&0x8000)p->doc->redo();else p->doc->undo();o.syncDocument();}else if(ctrl&&w=='Y'){p->doc->redo();o.syncDocument();}else if(ctrl&&w=='D'){p->doc->checkpoint("Duplicate selection");o.selection=p->doc->duplicate(o.selection);o.syncDocument();}else if(w==VK_DELETE){std::vector<uint32_t> deleting;for(auto id:o.selection)if(auto*e=p->doc->find(id))if(!cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(e,"editorLocked")))deleting.push_back(id);if(!p->doc->externalReferencers(deleting).empty()){p->status("Other objects reference this selection. Select the whole assembly before deleting.");return 0;}if(!deleting.empty()){p->doc->checkpoint("Delete selection");for(auto id:deleting)p->doc->remove(id);o.selection.erase(std::remove_if(o.selection.begin(),o.selection.end(),[p](uint32_t id){return !p->doc->find(id);}),o.selection.end());o.syncDocument();}}else if(w=='F')o.focusSelection();else if(w==VK_END)o.dropSelection();else if(!p->rightMouse&&w=='W')o.tool=EditorTool::Move;else if(!p->rightMouse&&w=='E')o.tool=EditorTool::Rotate;else if(!p->rightMouse&&w=='R')o.tool=EditorTool::Scale;return 0;}
        }return DefWindowProcW(h,msg,w,l);
    }
};

EditorViewport::EditorViewport():impl(new Impl(this)){}
EditorViewport::~EditorViewport(){shutdown();delete impl;}
bool EditorViewport::init(HWND parent,EditorDocument&document,const std::string&repo,bool validation){
    shutdown();impl->doc=&document;impl->repo=repo;impl->parent=parent;impl->quitting=false;impl->headless=false;
    WNDCLASSW wc{};wc.lpfnWndProc=Impl::windowProc;wc.hInstance=GetModuleHandleW(nullptr);wc.lpszClassName=L"SgpuWorldEditorViewport";wc.hCursor=LoadCursor(nullptr,IDC_ARROW);RegisterClassW(&wc);
    impl->child=CreateWindowExW(0,wc.lpszClassName,L"Native world viewport",WS_CHILD|WS_CLIPSIBLINGS|WS_CLIPCHILDREN,0,0,impl->width,impl->height,parent,nullptr,wc.hInstance,impl);
    if(!impl->child){impl->fail("Could not create Vulkan viewport window");return false;}RAWINPUTDEVICE mouse{0x01,0x02,0,impl->child};RegisterRawInputDevices(&mouse,1,sizeof mouse);impl->loadBounds();impl->isLoading=true;impl->start();std::string project=document.projectPath,scene=document.serialize();int w=impl->width,h=impl->height;impl->post([this,project,scene,validation,w,h]{impl->initialLoad(project,scene,validation,w,h);});return true;
}
bool EditorViewport::initHeadless(EditorDocument&document,const std::string&repo,int w,int h){shutdown();impl->doc=&document;impl->repo=repo;impl->headless=true;impl->width=w;impl->height=h;impl->quitting=false;impl->loadBounds();impl->isLoading=true;impl->start();auto project=document.projectPath,scene=document.serialize();impl->call([this,project,scene,w,h]{impl->initialLoad(project,scene,true,w,h);});return ready();}
void EditorViewport::shutdown(){releaseMouse();impl->stop();if(impl->child){DestroyWindow(impl->child);impl->child=nullptr;}impl->syncedRevision=~0ull;impl->frameCount=0;impl->completedFrames=0;impl->renderTotal=0;impl->frameMean=0;impl->frameMax=0;impl->frameSamples=impl->frameSampleIndex=0;impl->lastRender={};impl->pendingDt=0;impl->childRectSet=impl->childShown=false;impl->validation=0;impl->framePending=false;impl->initialNightApplied=false;impl->surfaceValid=false;impl->lightMarkerVisible=false;impl->markerVisibilityPending=false;impl->visibleMarkers.clear();impl->markerVisibilityRevision=~0ull;impl->markerVisibilityTime=impl->markerVisibilityScheduled={};hoverSelection.clear();mode=EditorMode::Edit;{std::lock_guard<std::mutex>lock(impl->statusMutex);impl->errorText.clear();}}
bool EditorViewport::ready()const{return impl->isReady;}
bool EditorViewport::loading()const{return impl->isLoading;}
std::string EditorViewport::status()const{std::lock_guard<std::mutex>l(impl->statusMutex);return impl->statusText;}
std::string EditorViewport::error()const{std::lock_guard<std::mutex>l(impl->statusMutex);return impl->errorText;}
void EditorViewport::setRect(int x,int y,int w,int h,bool visible){w=std::max(1,w);h=std::max(1,h);bool changed=!impl->childRectSet||impl->childX!=x||impl->childY!=y||impl->width!=w||impl->height!=h;impl->visible=visible;impl->width=w;impl->height=h;if(impl->child){if(changed){SetWindowPos(impl->child,nullptr,x,y,w,h,SWP_NOACTIVATE|SWP_NOZORDER);impl->childX=x;impl->childY=y;impl->childRectSet=true;}bool shown=visible&&ready();if(shown!=impl->childShown){ShowWindow(impl->child,shown?SW_SHOWNA:SW_HIDE);impl->childShown=shown;}}}
void EditorViewport::tick(double dt){if(!ready())return;
    if(mode==EditorMode::Play){std::lock_guard<std::mutex>lock(impl->cameraMutex);auto&c=impl->latestCamera;if(c.valid){impl->eye={c.position[0],c.position[1],c.position[2]};impl->liveForward={-c.view[2],-c.view[6],-c.view[10]};impl->liveRight={c.view[0],c.view[4],c.view[8]};impl->liveUp={c.view[1],c.view[5],c.view[9]};impl->yaw=std::atan2(impl->liveForward.x,-impl->liveForward.z)*180/pi;impl->pitch=std::asin(std::clamp(impl->liveForward.y,-1.f,1.f))*180/pi;impl->fieldOfView=c.field_of_view;impl->liveCamera=true;}}
    else{impl->liveCamera=false;impl->fieldOfView=65;if(mode==EditorMode::Build){std::lock_guard<std::mutex>lock(impl->controllerMutex);auto&c=impl->controllerSnapshot;if(c.generation==impl->controllerGeneration){impl->eye={c.eye.x,c.eye.y,c.eye.z};impl->yaw=c.yaw;impl->pitch=c.pitch;}}}if(!impl->initialNightApplied){setNight(night);impl->initialNightApplied=true;}dt=std::max(0.0,dt);impl->pendingDt+=dt;if(impl->doc->revision!=impl->syncedRevision)syncDocument();selection.erase(std::remove_if(selection.begin(),selection.end(),[this](uint32_t id){return !impl->doc->find(id);}),selection.end());
    bool keyboard=impl->child&&GetFocus()==impl->child;if(mode!=EditorMode::Play&&mode!=EditorMode::Build&&keyboard&&(impl->rightMouse||mode==EditorMode::Walk)){
        auto key=[](int k){return (GetAsyncKeyState(k)&0x8000)?1.f:0.f;};float speed=flySpeed*(key(VK_SHIFT)?3.f:1.f)*(float)dt;V f=impl->forward(),r=impl->right();if(mode==EditorMode::Walk){f.y=0;f=norm(f);speed=std::min(flySpeed,6.f)*(key(VK_SHIFT)?2.f:1.f)*(float)dt;}V delta=f*(key('W')-key('S'))+r*(key('D')-key('A'));if(mode==EditorMode::Edit)delta.y+=key('E')-key('Q');if(length(delta)>0){delta=norm(delta)*speed;if(mode==EditorMode::Walk){sg_physics_hit hit{};if(impl->rayHit(impl->eye+V{0,-.6f,0},norm(delta),length(delta)+.3f,hit))delta=delta*std::clamp((hit.distance-.3f)/std::max(.001f,length(delta)),0.f,1.f);}impl->eye=impl->eye+delta;}}
    if(mode==EditorMode::Walk){sg_physics_hit hit{};V from=impl->eye+V{0,.5f,0};if(impl->rayHit(from,{0,-1,0},20,hit))impl->eye.y=hit.point[1]+1.7f;}
    impl->updateSelectedPoses(dt);if(impl->framePending.exchange(true))return;dt=impl->pendingDt;impl->pendingDt=0;impl->matrices();impl->overlay();auto v=impl->viewMatrix,p=impl->projMatrix;int width=impl->width,height=impl->height;EditorMode m=mode;bool isPaused=paused,authoring=!playerControl();EditorControllerInput actions{};if(mode==EditorMode::Build&&playerControl()){actions=impl->controllerInput;if(!impl->externalControllerInput){auto key=[this](int n){return impl->controllerKeys[n]?1.f:0.f;};actions.forward=key('W')-key('S');actions.right=key('D')-key('A');actions.vertical=key(VK_SPACE)-key(VK_CONTROL);actions.jump=key(VK_SPACE)>0;actions.run=key(VK_SHIFT)>0;}}impl->controllerInput.lookYawDegrees=impl->controllerInput.lookPitchDegrees=0;auto controllerGeneration=impl->controllerGeneration;
    impl->post([this,dt,v,p,width,height,m,isPaused,authoring,actions,controllerGeneration]{auto*i=impl;if(!i->game||!i->view){i->framePending=false;return;}auto renderBegin=std::chrono::steady_clock::now();if(i->renderWidth!=width||i->renderHeight!=height){sg_view_resize(i->view,width,height);i->renderWidth=width;i->renderHeight=height;}sg_game_set_authoring_overlay(i->game,authoring);if(m==EditorMode::Build){auto controllerBegin=std::chrono::steady_clock::now();i->controller.tick(dt,actions,[i](const EditorControllerCast*c,uint32_t n,EditorControllerHit*h){i->controllerQueries(c,n,h);});i->controllerMs=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-controllerBegin).count();auto view=i->controllerView();sg_game_set_editor_camera(i->game,view.data(),p.data());}else if(m!=EditorMode::Play)sg_game_set_editor_camera(i->game,v.data(),p.data());sg_game_set_paused(i->game,m==EditorMode::Play&&isPaused);sg_result r=sg_game_update(i->game,dt);if(r==SG_OK)r=sg_game_render(i->game,i->view);if(r!=SG_OK)i->fail(sg_last_error());
        sg_render_camera camera{};camera.size=sizeof camera;if(sg_game_get_render_camera(i->game,&camera)==SG_OK&&camera.valid){std::lock_guard<std::mutex>lock(i->cameraMutex);i->latestCamera=camera;}sg_game_stats s{};s.size=sizeof s;sg_game_get_stats(i->game,&s);if(m==EditorMode::Build){std::lock_guard<std::mutex>lock(i->controllerMutex);i->controllerSnapshot={i->controller.eye(),i->controller.yaw(),i->controller.pitch(),i->controller.grounded(),controllerGeneration};i->controllerOnFloor=i->controller.grounded();}i->frameCount=s.frame;i->gpuMs=s.gpu_ms;i->validation=sg_context_validation_error_count(i->ctx);auto renderEnd=std::chrono::steady_clock::now();i->renderTotal=i->renderTotal.load()+std::chrono::duration<double>(renderEnd-renderBegin).count();++i->completedFrames;if(i->lastRender.time_since_epoch().count()){i->frameIntervals[i->frameSampleIndex++%i->frameIntervals.size()]=std::chrono::duration<double,std::milli>(renderEnd-i->lastRender).count();i->frameSamples=std::min(uint32_t(i->frameIntervals.size()),i->frameSamples+1);double total=0,maximum=0;for(uint32_t n=0;n<i->frameSamples;n++){total+=i->frameIntervals[n];maximum=std::max(maximum,i->frameIntervals[n]);}i->frameMean=total/i->frameSamples;i->frameMax=maximum;}i->lastRender=renderEnd;i->framePending=false;});
}
void EditorViewport::syncDocument(){if(!ready())return;impl->syncedRevision=impl->doc->revision;if(impl->boundsSignature!=print(cJSON_GetObjectItemCaseSensitive(impl->doc->scene,"meshes")))impl->loadBounds();auto text=impl->doc->serialize();impl->post([this,text]{impl->sync(text);});}
void EditorViewport::focus(const std::vector<uint32_t>&ids){Bounds all{{1e20f,1e20f,1e20f},{-1e20f,-1e20f,-1e20f}};bool found=false;for(auto id:ids)if(auto*e=impl->doc->find(id)){auto b=impl->worldBounds(e);for(int k=0;k<3;k++){all.lo.data()[k]=std::min(all.lo.data()[k],b.lo.data()[k]);all.hi.data()[k]=std::max(all.hi.data()[k],b.hi.data()[k]);}found=true;}if(!found)return;impl->orbit=(all.lo+all.hi)*.5f;impl->orbitDistance=std::clamp(length(all.hi-all.lo)*1.25f,1.f,350.f);impl->eye=impl->orbit-impl->forward()*impl->orbitDistance;}
void EditorViewport::focusSelection(){focus(selection);}
void EditorViewport::setMode(EditorMode m){if(mode==m)return;releaseMouse();++impl->poseGeneration;impl->livePoses.clear();impl->poseRevision=~0ull;impl->poseSelection.clear();{std::lock_guard<std::mutex>lock(impl->poseMutex);impl->poseResultRevision=~0ull;}if(!ready())return;auto scene=impl->doc->serialize();V pos=impl->eye;float y=180.f-impl->yaw,p=impl->pitch;mode=m;paused=false;++impl->controllerGeneration;bool nightState=night;auto navigation=impl->navigationMode;impl->post([this,m,scene,pos,y,p,nightState,navigation]{auto*i=impl;if(m==EditorMode::Build){i->controller.setNavigation(navigation);i->controller.teleportEye({pos.x,pos.y,pos.z},180.f-y,p);}i->playing=m==EditorMode::Play;i->previewNight=nightState;sg_input_focus_lost(i->game);sg_game_set_playing(i->game,0);sg_game_set_scene_json(i->game,scene.c_str());sg_game_sync_scene_physics(i->game);sg_game_reset(i->game);sg_game_set_editor_preview_types(i->game,"SyntyLights,SyntyVolumetrics");if(m==EditorMode::Play){if(i->walkerEntity){std::ostringstream start;start<<'['<<pos.x<<','<<pos.y-1.62f<<','<<pos.z<<']';sg_game_set_component_property(i->game,i->walkerEntity,"FlatWalker",0,"Start",start.str().c_str());sg_game_set_component_property(i->game,i->walkerEntity,"FlatWalker",0,"StartYaw",std::to_string(y).c_str());sg_game_set_component_property(i->game,i->walkerEntity,"FlatWalker",0,"StartPitch",std::to_string(p).c_str());}sg_game_set_playing(i->game,1);}if(i->nightEntity){sg_game_set_component_property(i->game,i->nightEntity,"PalmNight",0,"StartNight",nightState?"true":"false");sg_game_set_component_property(i->game,i->nightEntity,"PalmNight",0,"Night",nightState?"1":"0");sg_game_set_component_property(i->game,i->nightEntity,"PalmNight",0,"Blend",nightState?"1":"0");}i->physicsDirty=false;});impl->syncedRevision=~0ull;}
void EditorViewport::setPlayerControl(bool captured){
    if(captured&&mode!=EditorMode::Play&&mode!=EditorMode::Build)return;
    if(!captured){releaseMouse();return;}
    if(impl->playerCaptured)return;
    releaseMouse();
    if(impl->child){if(!impl->pointerForeground())return;SetFocus(impl->child);SetCapture(impl->child);if(GetCapture()!=impl->child)return;impl->playerCaptured=true;impl->lockPointer();}
    else if(impl->headless)impl->playerCaptured=true;
}
void EditorViewport::setPointerDeltaHandler(std::function<bool(float,float)> handler){impl->pointerDeltaHandler=std::move(handler);resetPointerMotion();}
void EditorViewport::resetPointerMotion(){impl->pointerMotion.reset(GetTickCount());impl->controllerInput.lookYawDegrees=impl->controllerInput.lookPitchDegrees=0;}
bool EditorViewport::playerControl()const{return (mode==EditorMode::Play||mode==EditorMode::Build)&&impl->playerCaptured;}
void EditorViewport::setNight(bool n){night=n;if(ready())impl->post([this,n]{auto*i=impl;i->previewNight=n;if(i->nightEntity){sg_game_set_component_property(i->game,i->nightEntity,"PalmNight",0,"Night",n?"1":"0");sg_game_set_component_property(i->game,i->nightEntity,"PalmNight",0,"Blend",n?"1":"0");sg_game_set_component_property(i->game,i->nightEntity,"PalmNight",0,"StartNight",n?"true":"false");}});}
void EditorViewport::setPaused(bool p){paused=p;}
void EditorViewport::step(){if(ready())impl->post([this]{sg_game_step(impl->game,1);});}
void EditorViewport::releaseMouse(){impl->externalControllerInput=false;impl->controllerKeys.fill(false);impl->controllerInput={};impl->playerCaptured=false;impl->unlockPointer();impl->rightMouse=impl->middleMouse=impl->leftMouse=impl->orbiting=false;impl->endDrag();if(GetCapture()==impl->child)ReleaseCapture();if(ready())impl->post([this]{sg_input_focus_lost(impl->game);});}
bool EditorViewport::screenshot(const std::string&p){return ready()&&impl->call([this,p]{return sg_view_screenshot(impl->view,p.c_str())==SG_OK;});}
std::string EditorViewport::runtimeScene(){if(!ready())return {};return impl->call([this]{char*p=nullptr;if(sg_game_get_scene_json(impl->game,&p)!=SG_OK)return std::string{};std::string text=p?p:"";sg_free(p);return text;});}
bool EditorViewport::applySelectedRuntimeTransforms(){if(!ready()||selection.empty())return false;auto s=runtimeScene();impl->doc->checkpoint("Apply selected play transforms");return impl->doc->applyRuntimeTransforms(s.c_str(),selection);}
bool EditorViewport::surfaceAt(int x,int y,float p[3],float n[3],uint32_t*entity){if(!ready())return false;sg_physics_hit hit{};if(!impl->rayHit(impl->eye,impl->ray(x,y),2000,hit)){V d=impl->ray(x,y);if(std::abs(d.y)<.0001f||-impl->eye.y/d.y<0)return false;V at=impl->eye+d*(-impl->eye.y/d.y);std::copy(at.data(),at.data()+3,p);n[0]=0;n[1]=1;n[2]=0;if(entity)*entity=0;return true;}std::copy(hit.point,hit.point+3,p);std::copy(hit.normal,hit.normal+3,n);if(entity)*entity=hit.entity_id;return true;}
bool EditorViewport::surfaceAtAsync(int x,int y,float p[3],float n[3]){
    if(!ready())return false;
    if(!impl->surfacePending.exchange(true)){
        V origin=impl->eye,direction=impl->ray(x,y);
        impl->post([this,origin,direction]{
            sg_physics_hit hit{};bool valid=impl->rayHit(origin,direction,2000,hit);
            if(!valid&&std::abs(direction.y)>.0001f&&-origin.y/direction.y>=0){V at=origin+direction*(-origin.y/direction.y);std::copy(at.data(),at.data()+3,hit.point);hit.normal[0]=hit.normal[2]=0;hit.normal[1]=1;valid=true;}
            {std::lock_guard<std::mutex>l(impl->surfaceMutex);impl->surfaceResult=hit;impl->surfaceValid=valid;}
            impl->surfacePending=false;
        });
    }
    std::lock_guard<std::mutex>l(impl->surfaceMutex);if(!impl->surfaceValid)return false;
    std::copy(impl->surfaceResult.point,impl->surfaceResult.point+3,p);std::copy(impl->surfaceResult.normal,impl->surfaceResult.normal+3,n);return true;
}
bool EditorViewport::centerSurface(float p[3],float n[3]){return surfaceAt(impl->width/2,impl->height/2,p,n);}
bool EditorViewport::dropSelection(float burial){
    if(!ready()||selection.empty()||playerControl())return false;
    impl->refreshSelectedPoses();
    // Ground the group by its lowest support, retaining all authored relative offsets.
    Bounds group{{1e20f,1e20f,1e20f},{-1e20f,-1e20f,-1e20f}};std::vector<uint32_t> movable;
    for(auto id:selection)if(auto*e=impl->doc->find(id)){if(cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(e,"editorLocked")))continue;movable.push_back(id);auto b=impl->worldBounds(e);for(int k=0;k<3;k++){group.lo.data()[k]=std::min(group.lo.data()[k],b.lo.data()[k]);group.hi.data()[k]=std::max(group.hi.data()[k],b.hi.data()[k]);}}
    if(movable.empty())return false;
    V origin{(group.lo.x+group.hi.x)*.5f,group.lo.y+.2f,(group.lo.z+group.hi.z)*.5f};sg_physics_hit hit{};
    bool found=false;for(size_t attempt=0;attempt<=movable.size();attempt++){
        if(!impl->rayHit(origin,{0,-1,0},500,hit,movable.size()==1?movable[0]:0))break;
        if(std::find(movable.begin(),movable.end(),hit.entity_id)==movable.end()){found=true;break;}
        origin.y=hit.point[1]-.01f;
    }
    if(!found)return false;
    float dy=hit.point[1]-group.lo.y-burial;std::vector<EditorDocument::Transform>changes;
    for(auto id:movable){auto at=impl->pose(impl->doc->find(id));auto p=at.p;changes.push_back({id,{p.x,p.y+dy,p.z},{at.q[0],at.q[1],at.q[2],at.q[3]},{at.s.x,at.s.y,at.s.z}});}
    impl->doc->checkpoint("Ground selection");if(!impl->doc->setTransforms(changes))return false;syncDocument();return true;
}
void EditorViewport::placeSelectionAtCursor(int x,int y,float burial,bool align){float point[3],normal[3];if(selection.empty()||!surfaceAt(x,y,point,normal))return;impl->refreshSelectedPoses();V center=impl->pivot(),at{point[0],point[1],point[2]};float lo=1e20f;for(auto id:selection)if(auto*e=impl->doc->find(id))lo=std::min(lo,impl->worldBounds(e).lo.y);V delta=at-center;delta.y=point[1]-lo-burial;impl->doc->checkpoint("Place selection");std::vector<EditorDocument::Transform> changes;for(auto id:selection)if(auto*e=impl->doc->find(id)){if(cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(e,"editorLocked")))continue;auto at=impl->pose(e);V p=at.p+delta;Q q=at.q;if(align){V n{normal[0],normal[1],normal[2]},axis=cross({0,1,0},n);if(length(axis)>.0001f)q=qm(qa(axis,std::acos(std::clamp(n.y,-1.f,1.f))*180/pi),q);}changes.push_back({id,{p.x,p.y,p.z},{q[0],q[1],q[2],q[3]}, {at.s.x,at.s.y,at.s.z}});}if(impl->doc->setTransforms(changes))syncDocument();}
void EditorViewport::previewBounds(const float p[3],const float lo[3],const float hi[3],float yaw,float scale,bool valid){impl->previewLines.clear();impl->box(impl->previewLines,{{lo[0],lo[1],lo[2]},{hi[0],hi[1],hi[2]}},{p[0],p[1],p[2]},qa({0,1,0},yaw),{scale,scale,scale},valid?0xff71eec5:0xff6e72ff);}
void EditorViewport::previewBounds(const float p[3],const float lo[3],const float hi[3],const float quaternion[4],float scale,bool valid){impl->previewLines.clear();impl->box(impl->previewLines,{{lo[0],lo[1],lo[2]},{hi[0],hi[1],hi[2]}},{p[0],p[1],p[2]},{quaternion[0],quaternion[1],quaternion[2],quaternion[3]},{scale,scale,scale},valid?0xff71eec5:0xff6e72ff);}
void EditorViewport::clearPreview(){impl->previewLines.clear();if(impl->previewKey.empty())return;impl->previewKey.clear();impl->previewParts.clear();impl->post([this]{if(impl->game)sg_game_set_asset_preview(impl->game,nullptr,nullptr,nullptr,nullptr,0);});}
void EditorViewport::previewAsset(const std::string& key,const std::string& parts,const float p[3],const float q[4],const float s[3],bool valid){
    if(!ready()||key.empty()||parts.empty()){clearPreview();return;}
    std::array<float,10> pose{};std::copy(p,p+3,pose.begin());std::copy(q,q+4,pose.begin()+3);std::copy(s,s+3,pose.begin()+7);
    if(impl->previewKey==key&&impl->previewParts==parts&&impl->previewPose==pose&&impl->previewValid==valid)return;
    impl->previewKey=key;impl->previewParts=parts;impl->previewPose=pose;impl->previewValid=valid;
    impl->post([this,parts,pose,valid]{if(impl->game&&sg_game_set_asset_preview(impl->game,parts.c_str(),pose.data(),pose.data()+3,pose.data()+7,valid)!=SG_OK)impl->fail(sg_last_error());});
}
void EditorViewport::setCamera(const float p[3],float y,float t){impl->eye={p[0],p[1],p[2]};impl->yaw=y;impl->pitch=std::clamp(t,-89.f,89.f);if(mode==EditorMode::Build&&ready()){++impl->controllerGeneration;EditorControllerVector eye{p[0],p[1],p[2]};impl->post([this,eye,y,t]{impl->controller.teleportEye(eye,y,t);});}}
void EditorViewport::camera(float p[3],float&y,float&t)const{std::copy(impl->eye.data(),impl->eye.data()+3,p);y=impl->yaw;t=impl->pitch;}
HWND EditorViewport::hwnd()const{return impl->child;}
uint32_t EditorViewport::validationErrors()const{return impl->validation;}
double EditorViewport::gpuMilliseconds()const{return impl->gpuMs;}
uint64_t EditorViewport::frames()const{return impl->frameCount;}

uint64_t EditorViewport::renderedFrames()const{return impl->completedFrames;}
double EditorViewport::renderSeconds()const{return impl->renderTotal;}
double EditorViewport::frameMilliseconds()const{return impl->frameMean;}
double EditorViewport::maxFrameMilliseconds()const{return impl->frameMax;}
bool EditorViewport::worldToScreen(const float p[3],float&x,float&y)const{return impl->project({p[0],p[1],p[2]},x,y);}
void EditorViewport::setControllerInput(const EditorControllerInput& input){
    impl->externalControllerInput=true;
    auto unit=[](float n){return std::isfinite(n)?std::clamp(n,-1.f,1.f):0.f;};
    impl->controllerInput.forward=unit(input.forward);impl->controllerInput.right=unit(input.right);impl->controllerInput.vertical=unit(input.vertical);
    impl->controllerInput.jump=input.jump;impl->controllerInput.run=input.run;
    if(std::isfinite(input.lookYawDegrees))impl->controllerInput.lookYawDegrees+=input.lookYawDegrees;
    if(std::isfinite(input.lookPitchDegrees))impl->controllerInput.lookPitchDegrees+=input.lookPitchDegrees;
}
void EditorViewport::clearControllerInput(){impl->externalControllerInput=false;impl->controllerInput={};impl->controllerKeys.fill(false);}
void EditorViewport::setNavigation(EditorNavigation navigation){impl->navigationMode=navigation;if(ready())impl->post([this,navigation]{impl->controller.setNavigation(navigation);});}
EditorNavigation EditorViewport::navigation()const{return impl->navigationMode;}
bool EditorViewport::controllerGrounded()const{return impl->controllerOnFloor;}
uint64_t EditorViewport::controllerQueryBatches()const{return impl->controllerBatches;}
double EditorViewport::controllerQuerySeconds()const{return impl->controllerQueryTotal;}
double EditorViewport::controllerMilliseconds()const{return impl->controllerMs;}
uint32_t EditorViewport::pickEntity(int x,int y){if(!ready())return 0;return impl->call([this,x,y]{uint32_t id=0;sg_game_pick(impl->game,impl->view,(uint32_t)std::max(0,x),(uint32_t)std::max(0,y),&id);return id;});}
void EditorViewport::previewLightMarker(const float position[3],const float direction[3],float range,float halfAngleDegrees,bool spot){impl->lightMarkerVisible=true;impl->lightMarkerPosition={position[0],position[1],position[2]};impl->lightMarkerDirection=norm({direction[0],direction[1],direction[2]});if(length(impl->lightMarkerDirection)<.5f)impl->lightMarkerDirection={0,-1,0};impl->lightMarkerRange=std::max(.01f,range);impl->lightMarkerAngle=std::clamp(halfAngleDegrees,1.f,85.f);impl->lightMarkerSpot=spot;}
void EditorViewport::clearLightMarker(){impl->lightMarkerVisible=false;}
std::vector<uint32_t> EditorViewport::visibleMarkerIdsAsync(const std::vector<EditorMarkerCandidate>& candidates){
    if(!ready()||candidates.empty())return {};
    auto now=std::chrono::steady_clock::now();V origin=impl->eye;uint64_t revision=impl->doc->revision;
    if(now-impl->markerVisibilityScheduled>=std::chrono::milliseconds(100)&&!impl->markerVisibilityPending.exchange(true)){
        impl->markerVisibilityScheduled=now;
        if(revision!=impl->syncedRevision)syncDocument();
        std::vector<EditorMarkerCandidate> batch(candidates.begin(),candidates.begin()+std::min(size_t(64),candidates.size()));
        impl->post([this,batch=std::move(batch),origin,revision]{auto*i=impl;
            if(i->physicsDirty){sg_game_sync_scene_physics(i->game);i->physicsDirty=false;}
            std::vector<sg_physics_cast> casts;std::vector<EditorMarkerCandidate> queried,visible;std::vector<float> distances;
            for(const auto&marker:batch){
                V p{marker.position[0],marker.position[1],marker.position[2]},delta=p-origin;float distance=length(delta);
                if(!marker.id||!std::isfinite(distance))continue;
                if(distance<=.15f){visible.push_back(marker);continue;}
                auto direction=delta*(1.f/distance);sg_physics_cast cast{};cast.size=sizeof cast;
                std::copy(origin.data(),origin.data()+3,cast.origin);std::copy(direction.data(),direction.data()+3,cast.direction);
                cast.distance=distance-.15f;cast.ignore_entity=marker.id;casts.push_back(cast);queried.push_back(marker);distances.push_back(distance);
            }
            std::vector<sg_physics_hit> hits(casts.size());for(auto&hit:hits)hit.size=sizeof hit;
            if(!casts.empty()&&sg_game_raycast_batch(i->game,casts.data(),uint32_t(casts.size()),SG_WORLD_SGPU,hits.data())==SG_OK){
                for(size_t n=0;n<hits.size();n++){const auto&hit=hits[n];const auto&marker=queried[n];
                    // The light's parent may be a wall or ceiling: never ignore
                    // that whole collider. Only tolerate its tiny mounting lip.
                    if(!hit.hit||(marker.attachedTo&&hit.entity_id==marker.attachedTo&&hit.distance>=distances[n]-.2f))visible.push_back(marker);
                }
            }
            {std::lock_guard<std::mutex>lock(i->markerVisibilityMutex);i->visibleMarkers=std::move(visible);i->markerVisibilityOrigin=origin;i->markerVisibilityRevision=revision;i->markerVisibilityTime=std::chrono::steady_clock::now();}
            i->markerVisibilityPending=false;
        });
    }
    std::vector<uint32_t> ids;std::lock_guard<std::mutex>lock(impl->markerVisibilityMutex);
    if(impl->markerVisibilityRevision!=revision||length(origin-impl->markerVisibilityOrigin)>.05f||now-impl->markerVisibilityTime>std::chrono::milliseconds(300))return ids;
    for(const auto&marker:candidates)for(const auto&known:impl->visibleMarkers)if(marker.id==known.id&&marker.attachedTo==known.attachedTo){V delta{marker.position[0]-known.position[0],marker.position[1]-known.position[1],marker.position[2]-known.position[2]};if(length(delta)<.01f)ids.push_back(marker.id);break;}
    return ids;
}
void EditorViewport::previewTransforms(const std::vector<EditorDocument::Transform>& transforms){
    if(!ready())return;std::vector<EditorDocument::Transform> valid;
    for(auto&t:transforms)if(auto*e=impl->doc->find(t.id))if(!cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(e,"editorLocked"))){
        if((t.position.empty()||t.position.size()==3)&&(t.rotation.empty()||t.rotation.size()==4)&&(t.scale.empty()||t.scale.size()==3)){
            valid.push_back(t);impl->previewPoses[t.id]={t.id,t.position.empty()?vec(e,"position"):V{t.position[0],t.position[1],t.position[2]},t.scale.empty()?vec(e,"scale",{1,1,1}):V{t.scale[0],t.scale[1],t.scale[2]},t.rotation.empty()?quat(e):Q{t.rotation[0],t.rotation[1],t.rotation[2],t.rotation[3]}};if(std::find(impl->transformPreviewIds.begin(),impl->transformPreviewIds.end(),t.id)==impl->transformPreviewIds.end())impl->transformPreviewIds.push_back(t.id);
        }
    }
    bool post=false;{std::lock_guard<std::mutex>lock(impl->transformPreviewMutex);for(auto&t:valid){auto it=std::find_if(impl->transformPreview.begin(),impl->transformPreview.end(),[&](const auto&p){return p.id==t.id;});if(it==impl->transformPreview.end())impl->transformPreview.push_back(std::move(t));else{if(!t.position.empty())it->position=std::move(t.position);if(!t.rotation.empty())it->rotation=std::move(t.rotation);if(!t.scale.empty())it->scale=std::move(t.scale);}}if(!impl->transformPreviewPending){impl->transformPreviewPending=true;post=true;}}
    if(post)impl->post([this]{std::vector<EditorDocument::Transform> changes;{std::lock_guard<std::mutex>lock(impl->transformPreviewMutex);changes.swap(impl->transformPreview);impl->transformPreviewPending=false;}if(!impl->game)return;for(auto&t:changes)sg_game_set_entity_transform(impl->game,t.id,t.position.empty()?nullptr:t.position.data(),t.rotation.empty()?nullptr:t.rotation.data(),t.scale.empty()?nullptr:t.scale.data());});
}
void EditorViewport::clearTransformPreview(){
    impl->previewPoses.clear();
    if(!ready()){impl->transformPreviewIds.clear();return;}
    std::vector<EditorDocument::Transform> restore;
    for(auto id:impl->transformPreviewIds)if(auto*e=impl->doc->find(id)){auto p=vec(e,"position"),s=vec(e,"scale",{1,1,1});auto q=quat(e);restore.push_back({id,{p.x,p.y,p.z},{q[0],q[1],q[2],q[3]},{s.x,s.y,s.z}});}
    impl->transformPreviewIds.clear();{std::lock_guard<std::mutex>lock(impl->transformPreviewMutex);impl->transformPreview.clear();}
    impl->post([this,restore]{if(impl->game)for(auto&t:restore)sg_game_set_entity_transform(impl->game,t.id,t.position.data(),t.rotation.data(),t.scale.data());});
}

bool EditorViewport::gizmoDragging()const{return impl->dragging;}
bool EditorViewport::cancelGizmoDrag(){if(!impl->dragging)return false;impl->endDrag(false);return true;}
bool EditorViewport::entityBounds(uint32_t id,float minimum[3],float maximum[3])const{auto*e=impl->doc?impl->doc->find(id):nullptr;if(!e)return false;auto b=impl->bounds(e);std::copy(b.lo.data(),b.lo.data()+3,minimum);std::copy(b.hi.data(),b.hi.data()+3,maximum);return true;}
bool EditorViewport::selectionSurfaceRay(const float origin[3],const float direction[3],float distance,float point[3],float normal[3]){
    if(!ready())return false;V o{origin[0],origin[1],origin[2]},d{direction[0],direction[1],direction[2]};auto ids=selection;
    sg_physics_hit hit{};bool valid=impl->call([this,o,d,distance,ids,&hit]{return impl->selectionHit(o,d,distance,ids,hit);});if(valid){std::copy(hit.point,hit.point+3,point);std::copy(hit.normal,hit.normal+3,normal);}return valid;
}
bool EditorViewport::selectionSurfaceAt(int x,int y,float point[3],float normal[3],bool synchronous){
    if(!ready())return false;V o=impl->eye,d=impl->ray(x,y);auto ids=selection;
    if(synchronous)return selectionSurfaceRay(o.data(),d.data(),2000,point,normal);
    if(!impl->selectionSurfacePending.exchange(true))impl->post([this,o,d,ids]{sg_physics_hit hit{};bool valid=impl->selectionHit(o,d,2000,ids,hit);{std::lock_guard<std::mutex>lock(impl->selectionSurfaceMutex);impl->selectionSurfaceHit=hit;impl->selectionSurfaceValid=valid;impl->selectionSurfaceIds=ids;}impl->selectionSurfacePending=false;});
    std::lock_guard<std::mutex>lock(impl->selectionSurfaceMutex);if(!impl->selectionSurfaceValid||impl->selectionSurfaceIds!=ids)return false;std::copy(impl->selectionSurfaceHit.point,impl->selectionSurfaceHit.point+3,point);std::copy(impl->selectionSurfaceHit.normal,impl->selectionSurfaceHit.normal+3,normal);return true;
}
