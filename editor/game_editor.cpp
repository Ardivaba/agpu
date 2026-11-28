// The contextual world builder. UI layout and animation live in ui/*.rml/rcss.
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <dcomp.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <RmlUi/Core.h>
#include <RmlUi/Core/Elements/ElementFormControl.h>
#include <RmlUi_Platform_Win32.h>
#include "rmlui/renderer.h"
#include "rmlui/capture.h"
#include "editor_document.h"
#include "editor_assets.h"
#include "editor_lights.h"
#include "editor_viewport.h"
#include "recording.h"
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <memory>
#include <map>
#include <sstream>
#include <set>
#include <vector>

namespace fs=std::filesystem;
static HWND hostWindow=nullptr;
static ID3D11Device* uiDevice=nullptr;
static ID3D11DeviceContext* uiDeviceContext=nullptr;
static IDXGISwapChain* uiSwapchain=nullptr;
static ID3D11RenderTargetView* uiTarget=nullptr;
static IDCompositionDevice* compositionDevice=nullptr;
static IDCompositionTarget* compositionTarget=nullptr;
static IDCompositionVisual* compositionVisual=nullptr;
static WNDPROC childProcedure=nullptr;
static bool fullscreen=false;
static WINDOWPLACEMENT windowPlacement{sizeof(WINDOWPLACEMENT)};
static LONG_PTR windowStyle=0;
static int clientWidth=1600,clientHeight=1000;
static float density=1;
static unsigned uiErrors=0,uiWarnings=0;
struct BuilderSystem final:SystemInterface_Win32{bool LogMessage(Rml::Log::Type type,const Rml::String&message)override{if(type==Rml::Log::LT_ERROR)++uiErrors;if(type==Rml::Log::LT_WARNING)++uiWarnings;fprintf(stderr,"RmlUi: %s\n",message.c_str());return true;}};
static std::string readText(const fs::path&p){std::ifstream f(p,std::ios::binary);return {std::istreambuf_iterator<char>(f),{}};}
static std::string escape(std::string s){std::string out;for(char c:s){if(c=='&')out+="&amp;";else if(c=='<')out+="&lt;";else if(c=='>')out+="&gt;";else if(c=='\"')out+="&quot;";else out+=c;}return out;}
static std::string lower(std::string s){std::transform(s.begin(),s.end(),s.begin(),[](unsigned char c){return char(std::tolower(c));});return s;}
static int assetSearchScore(const std::string&query,const std::string&words){std::istringstream input(query);std::string token;int score=0;while(input>>token){auto direct=words.find(token);if(direct!=std::string::npos){score+=int(direct);continue;}size_t next=0,first=std::string::npos,last=0;for(char c:token){auto at=words.find(c,next);if(at==std::string::npos)return -1;if(first==std::string::npos)first=at;last=at;next=at+1;}score+=100+int(first)+int(last-first-token.size()+1)*4;}return score;}
static void vectorValue(const cJSON*e,const char*key,float*v,int n,float fallback=0){auto*a=cJSON_GetObjectItemCaseSensitive(e,key);for(int i=0;i<n;i++){auto*x=cJSON_GetArrayItem(a,i);v[i]=cJSON_IsNumber(x)?float(x->valuedouble):fallback;}}
static void createUiTarget(){ID3D11Texture2D*back=nullptr;if(SUCCEEDED(uiSwapchain->GetBuffer(0,IID_PPV_ARGS(&back)))){uiDevice->CreateRenderTargetView(back,nullptr,&uiTarget);back->Release();}}
static bool createUiDevice(){
    D3D_FEATURE_LEVEL level=D3D_FEATURE_LEVEL_11_0;
    if(FAILED(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,&level,1,D3D11_SDK_VERSION,&uiDevice,nullptr,&uiDeviceContext)))return false;
    IDXGIDevice* dxgi=nullptr;IDXGIAdapter* adapter=nullptr;IDXGIFactory2* factory=nullptr;
    uiDevice->QueryInterface(IID_PPV_ARGS(&dxgi));dxgi->GetAdapter(&adapter);adapter->GetParent(IID_PPV_ARGS(&factory));
    DXGI_SWAP_CHAIN_DESC1 desc{};desc.Width=clientWidth;desc.Height=clientHeight;desc.Format=DXGI_FORMAT_R8G8B8A8_UNORM;desc.SampleDesc.Count=1;desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;desc.BufferCount=2;desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;desc.Scaling=DXGI_SCALING_STRETCH;desc.AlphaMode=DXGI_ALPHA_MODE_PREMULTIPLIED;
    IDXGISwapChain1* chain=nullptr;HRESULT hr=factory->CreateSwapChainForComposition(uiDevice,&desc,nullptr,&chain);factory->Release();adapter->Release();if(FAILED(hr)){dxgi->Release();return false;}uiSwapchain=chain;
    hr=DCompositionCreateDevice(dxgi,__uuidof(IDCompositionDevice),reinterpret_cast<void**>(&compositionDevice));dxgi->Release();if(FAILED(hr))return false;
    if(FAILED(compositionDevice->CreateTargetForHwnd(hostWindow,TRUE,&compositionTarget))||FAILED(compositionDevice->CreateVisual(&compositionVisual)))return false;
    compositionVisual->SetContent(uiSwapchain);compositionTarget->SetRoot(compositionVisual);compositionDevice->Commit();createUiTarget();return uiTarget!=nullptr;
}
static void toggleFullscreen(){
    if(!fullscreen){windowStyle=GetWindowLongPtrW(hostWindow,GWL_STYLE);GetWindowPlacement(hostWindow,&windowPlacement);MONITORINFO info{sizeof info};GetMonitorInfoW(MonitorFromWindow(hostWindow,MONITOR_DEFAULTTONEAREST),&info);SetWindowLongPtrW(hostWindow,GWL_STYLE,windowStyle&~WS_OVERLAPPEDWINDOW);SetWindowPos(hostWindow,nullptr,info.rcMonitor.left,info.rcMonitor.top,info.rcMonitor.right-info.rcMonitor.left,info.rcMonitor.bottom-info.rcMonitor.top,SWP_NOZORDER|SWP_FRAMECHANGED);}
    else{SetWindowLongPtrW(hostWindow,GWL_STYLE,windowStyle);SetWindowPlacement(hostWindow,&windowPlacement);SetWindowPos(hostWindow,nullptr,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOZORDER|SWP_FRAMECHANGED);}fullscreen=!fullscreen;
}

enum class BuilderTool { Select,Move,Rotate,Scale,Place };
struct SurfaceVector { float x=0,y=0,z=0; SurfaceVector operator+(SurfaceVector b)const{return{x+b.x,y+b.y,z+b.z};} SurfaceVector operator-(SurfaceVector b)const{return{x-b.x,y-b.y,z-b.z};} SurfaceVector operator*(float s)const{return{x*s,y*s,z*s};} };
static SurfaceVector surfaceVector(const float*p){return{p[0],p[1],p[2]};}
static float surfaceDot(SurfaceVector a,SurfaceVector b){return a.x*b.x+a.y*b.y+a.z*b.z;}
static SurfaceVector surfaceCross(SurfaceVector a,SurfaceVector b){return{a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
static SurfaceVector surfaceUnit(SurfaceVector v){float n=std::sqrt(surfaceDot(v,v));return n>1e-6f?v*(1.f/n):SurfaceVector{0,1,0};}
using SurfaceRotation=std::array<float,4>;
static SurfaceRotation surfaceMultiply(SurfaceRotation a,SurfaceRotation b){return{a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]};}
static SurfaceVector surfaceRotate(SurfaceRotation q,SurfaceVector v){SurfaceVector axis{q[0],q[1],q[2]},t=surfaceCross(axis,v)*2.f;return v+t*q[3]+surfaceCross(axis,t);}
static SurfaceRotation surfaceAlignment(SurfaceVector a,SurfaceVector b){a=surfaceUnit(a);b=surfaceUnit(b);float d=std::clamp(surfaceDot(a,b),-1.f,1.f);auto c=surfaceCross(a,b);if(d<-.99999f){auto reference=std::abs(a.y)<.9f?SurfaceVector{0,1,0}:SurfaceVector{1,0,0};c=surfaceUnit(reference-a*surfaceDot(reference,a));return{c.x,c.y,c.z,0};}float s=std::sqrt(2.f*(1.f+d));return{c.x/s,c.y/s,c.z/s,s*.5f};}
struct WorldBuilder final : Rml::EventListener {
    EditorDocument scene;EditorAssets assets;EditorViewport world;
    EditorRecording recording;EditorRecordingPreset recordingPreset=EditorRecordingPreset::Compact;
    bool exitAfterRecording=false;std::string lastRecordingError;
    Rml::Context* context=nullptr;Rml::ElementDocument* ui=nullptr;
    TextInputMethodEditor_Win32 ime;
    std::string hintMarkup,paletteMarkup,repo,notice,query,category="All",pack="All packs",reportPath,activeAssetId,sceneQuery,screenshotPath,automationCapturePath;
    cJSON* automation=nullptr;bool screenshotOk=true;
    BuilderTool tool=BuilderTool::Select;
    bool automationOnly=false,initialized=false,done=false,palette=false,settings=false,advanced=false,exitPending=false;
    bool targetValid=false,placementArmed=false,carry=false,filterDirty=true,favoritesOnly=false,dragPlacement=false,wantsCapture=false,gizmoMode=false,mouseTransform=false;
    bool surfaceMode=false,surfacePrepared=false,surfaceTargetValid=false;
    bool surfaceUpright=false,surfaceTranslationOnly=false;
    bool quickPalette=false,quickPlacement=false;
    POINT dragPointer{};bool dragPointerKnown=false;
    std::string pressedAsset,pendingAssetImport;POINT assetPressPoint{};
    bool assetButtonDown=false,assetDragQueued=false,suppressAssetEvents=false;
    bool lightsOpen=false,lightPlacing=false,lightAdvanced=false;
    uint32_t lightEditingId=0,lightAttachTarget=0;
    EditorLights::Settings lightDraft;
    uint64_t lightRevision=0;
    bool automationShift=false,automationDispatch=false;
    uint64_t eligibilityRevision=~uint64_t(0);std::map<uint32_t,std::vector<uint32_t>> eligibilityCache;
    uint64_t markerRevision=~uint64_t(0);
    std::vector<cJSON*> lightEntities;
    struct LightMarker { uint32_t id; float x,y,distance; std::array<float,3> tint; bool selectable=true; };
    std::vector<LightMarker> lightMarkers;
    std::string markerMarkup;
    float surfaceOffset=0;
    SurfaceVector originalSurfaceNormal{0,1,0},surfaceCenter{};
    std::vector<SurfaceVector> surfaceCorners;
    int activeAsset=-1,page=0,scenePage=0,frameLimit=0,readyFrames=0;
    uint64_t catalogRevision=0;
    double noticeUntil=0,now=0,nextThumbnailRefresh=0,readyStart=0,uiWorkSeconds=0;
    float targetPoint[3]{},targetNormal[3]{0,1,0};uint32_t targetEntity=0,moveCandidate=0;
    float yaw=0,scale=1,gap=.003f,burial=0,carryDistance=3,carryYaw=0,carryScale=1,carryPitch=0,carryPivot[3]{},carryOffset[3]{},transformEye[3]{},transformYaw=0,transformPitch=0;int physics=1;
    std::vector<size_t> filtered;
    std::vector<EditorDocument::Transform> carryOriginal,carryPreview;
    std::vector<std::string> actions;
    std::vector<std::string> actionLog;
    Rml::Element* element(const char*id){return ui?ui->GetElementById(id):nullptr;}
    void text(const char*id,const std::string&value){if(auto*e=element(id)){auto safe=escape(value);if(e->GetInnerRML()!=safe)e->SetInnerRML(safe);}}
    void hint(std::initializer_list<std::pair<const char*,const char*>> parts){std::string markup;for(auto&part:parts)markup+="<span class=\"hint-item\"><span class=\"hint-key\">"+escape(part.first)+"</span><span class=\"hint-action\">"+escape(part.second)+"</span></span>";if(auto*e=element("context-hint"))if(hintMarkup!=markup){e->SetInnerRML(markup);hintMarkup=std::move(markup);}}
    void css(const char*name,bool on){if(ui)ui->SetClass(name,on);}
    std::string value(const char*id){auto*e=dynamic_cast<Rml::ElementFormControl*>(element(id));return e?e->GetValue():std::string{};}
    void toast(const std::string&message){notice=message;noticeUntil=now+4;text("toast",message);if(auto*e=element("toast"))e->SetClass("visible",true);}
    bool menuOpen()const{return palette||settings||advanced||lightsOpen||exitPending;}
    bool cursorMode()const{return gizmoMode&&world.mode!=EditorMode::Play;}
    bool overUiAt(POINT p)const{if(!context)return false;for(auto*e=context->GetElementAtPoint({float(p.x),float(p.y)});e&&e!=ui;e=e->GetParentNode())if(e->IsClassSet("interactive"))return true;return false;}
    bool overUi()const{return overUiAt(selectionPointer());}
    bool editable(uint32_t id)const{auto*e=scene.find(id);if(!e)return false;auto mesh=lower(edString(e,"mesh"));return !cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(e,"editorLocked"))&&mesh.find("terrain")==std::string::npos&&lower(edString(e,"name"))!="palm island ground";}
    bool shiftHeld()const{return automationOnly?automationShift:(GetKeyState(VK_SHIFT)&0x8000)!=0;}
    POINT selectionPointer()const{POINT p{clientWidth/2,clientHeight/2};if(cursorMode()){if(automationOnly&&dragPointerKnown)p=dragPointer;else{GetCursorPos(&p);ScreenToClient(hostWindow,&p);}}return p;}
    std::vector<uint32_t> eligibleSelection(uint32_t id){
        if(eligibilityRevision!=scene.revision){eligibilityCache.clear();eligibilityRevision=scene.revision;}
        if(auto found=eligibilityCache.find(id);found!=eligibilityCache.end())return found->second;
        auto&ids=eligibilityCache[id];if(!id||!editable(id))return {};
        ids=EditorLights::isLight(scene,id)?std::vector<uint32_t>{id}:scene.assembly(id);if(ids.empty())ids.push_back(id);
        for(auto n:ids)if(!editable(n)){ids.clear();break;}return ids;
    }
    uint32_t markerAt(int x,int y)const{uint32_t id=0;float nearest=14*density;for(const auto&m:lightMarkers){if(!m.selectable)continue;float d=std::hypot(m.x-x,m.y-y);if(d<nearest){nearest=d;id=m.id;}}return id;}
    void syncManipulation(){world.buildGizmos=cursorMode()&&!menuOpen()&&tool!=BuilderTool::Select&&tool!=BuilderTool::Place&&!world.selection.empty()&&std::all_of(world.selection.begin(),world.selection.end(),[&](uint32_t id){return editable(id);});world.placing=!world.buildGizmos;world.tool=tool==BuilderTool::Rotate?EditorTool::Rotate:tool==BuilderTool::Scale?EditorTool::Scale:EditorTool::Move;css("gizmo-mode",cursorMode());text("manipulation-label",gizmoMode?"Cursor":"FPS");}
    void selectAtPoint(POINT p){cancel();uint32_t id=markerAt(p.x,p.y);if(!id)id=world.pickEntity(p.x,p.y);auto ids=eligibleSelection(id);if(ids.empty()){toast(id?"Terrain or locked object - selection unchanged":"Aim at a prop or light to select it");return;}world.selection=ids;world.hoverSelection=ids;moveCandidate=id;targetValid=true;text("target-name",edString(scene.find(id),"name","Object"));}
    void selectAtAim(){selectAtPoint(selectionPointer());}
    void prepareSurface(){
        surfacePrepared=true;surfaceTargetValid=false;surfaceCorners.clear();surfaceOffset=0;originalSurfaceNormal={0,1,0};
        surfaceUpright=surfaceTranslationOnly=false;
        for(const auto&t:carryOriginal){
            auto*components=cJSON_GetObjectItemCaseSensitive(scene.find(t.id),"components");
            for(auto*part=components?components->child:nullptr;part;part=part->next){std::string type=edString(part,"type");surfaceUpright|=type=="PalmDoor"||type=="PalmWindow";surfaceTranslationOnly|=type=="PalmLift"||type=="PalmLiftPart";}
        }
        SurfaceVector lo{1e30f,1e30f,1e30f},hi{-1e30f,-1e30f,-1e30f};
        for(const auto&t:carryOriginal){float mn[3],mx[3];if(!world.entityBounds(t.id,mn,mx))continue;SurfaceRotation q{t.rotation[0],t.rotation[1],t.rotation[2],t.rotation[3]};
            for(int mask=0;mask<8;mask++){SurfaceVector v{(mask&1?mx[0]:mn[0])*t.scale[0],(mask&2?mx[1]:mn[1])*t.scale[1],(mask&4?mx[2]:mn[2])*t.scale[2]};v=surfaceRotate(q,v)+surfaceVector(t.position.data());surfaceCorners.push_back(v);lo={std::min(lo.x,v.x),std::min(lo.y,v.y),std::min(lo.z,v.z)};hi={std::max(hi.x,v.x),std::max(hi.y,v.y),std::max(hi.z,v.z)};}}
        if(surfaceCorners.empty())return;
        surfaceCenter=(lo+hi)*.5f;float reach=std::sqrt(surfaceDot(hi-lo,hi-lo))*.5f+3.f,best=1e30f;
        std::vector<SurfaceVector> directions{{0,-1,0},{0,0,-1},{0,0,1},{-1,0,0},{1,0,0},{0,1,0}};
        const auto&qv=carryOriginal.front().rotation;SurfaceRotation root{qv[0],qv[1],qv[2],qv[3]};for(int axis=0;axis<3;axis++)for(int sign:{-1,1}){SurfaceVector v{};if(axis==0)v.x=float(sign);if(axis==1)v.y=float(sign);if(axis==2)v.z=float(sign);directions.push_back(surfaceRotate(root,v));}
        // Measure signed support distance, not the distance from an arbitrary model pivot.
        // Negative distances preserve existing root burial; positive values preserve wall gaps.
        for(auto d:directions){float from[]={surfaceCenter.x,surfaceCenter.y,surfaceCenter.z},direction[]={d.x,d.y,d.z},point[3],normal[3];if(!world.selectionSurfaceRay(from,direction,reach,point,normal))continue;auto n=surfaceUnit(surfaceVector(normal));if(surfaceDot(n,d)>-.25f)continue;float offset=1e30f;auto hit=surfaceVector(point);for(auto v:surfaceCorners)offset=std::min(offset,surfaceDot(v-hit,n));float score=std::abs(offset);if(score<best){best=score;surfaceOffset=offset;originalSurfaceNormal=n;}}
        if(best>1.f){surfaceOffset=0;originalSurfaceNormal={0,1,0};}
    }
    bool previewSurface(bool synchronous=false){
        if(!surfacePrepared)prepareSurface();if(surfaceCorners.empty())return false;
        float point[3],normal[3];if(!world.selectionSurfaceAt(clientWidth/2,clientHeight/2,point,normal,synchronous)){surfaceTargetValid=false;return false;}
        auto n=surfaceUnit(surfaceVector(normal)),axis=n;auto alignment=surfaceAlignment(originalSurfaceNormal,n);
        // Preview the same legal transform that the document can commit. Doors
        // and window planes can follow walls in yaw, but cannot tip onto floors.
        if(surfaceUpright){
            axis={0,1,0};SurfaceVector from{originalSurfaceNormal.x,0,originalSurfaceNormal.z},to{n.x,0,n.z};alignment={0,0,0,1};
            if(surfaceDot(from,from)>1e-6f&&surfaceDot(to,to)>1e-6f){from=surfaceUnit(from);to=surfaceUnit(to);float a=std::atan2(surfaceCross(from,to).y,surfaceDot(from,to))*.5f;alignment={0,sinf(a),0,cosf(a)};}
        }
        float angle=carryYaw*.00872664626f;SurfaceRotation twist{axis.x*sinf(angle),axis.y*sinf(angle),axis.z*sinf(angle),cosf(angle)};auto rotation=surfaceMultiply(twist,alignment);
        if(surfaceTranslationOnly){rotation={0,0,0,1};carryScale=1;}
        auto pivot=surfaceVector(carryPivot),center=surfaceRotate(rotation,(surfaceCenter-pivot)*carryScale);float support=1e30f;for(auto v:surfaceCorners)support=std::min(support,surfaceDot(surfaceRotate(rotation,(v-pivot)*carryScale),n));
        auto tangent=center-n*surfaceDot(center,n);auto destination=surfaceVector(point)-tangent+n*(surfaceOffset-support);
        carryPreview=carryOriginal;for(auto&t:carryPreview){auto p=destination+surfaceRotate(rotation,(surfaceVector(t.position.data())-pivot)*carryScale);t.position={p.x,p.y,p.z};SurfaceRotation q{t.rotation[0],t.rotation[1],t.rotation[2],t.rotation[3]};q=surfaceMultiply(rotation,q);t.rotation.assign(q.begin(),q.end());for(auto&s:t.scale)s*=carryScale;}surfaceTargetValid=true;world.previewTransforms(carryPreview);return true;
    }
    bool beginManipulation(){if(world.selection.empty()){toast("Shift-click an object to select it first");return false;}carryOriginal.clear();for(auto id:world.selection){if(!editable(id)){toast("This selection is protected");return false;}auto*e=scene.find(id);float p[3],q[4],s[3];vectorValue(e,"position",p,3);vectorValue(e,"rotation",q,4);if(!cJSON_GetObjectItemCaseSensitive(e,"rotation"))q[3]=1;vectorValue(e,"scale",s,3,1);carryOriginal.push_back({id,{p,p+3},{q,q+4},{s,s+3}});}std::copy(carryOriginal.front().position.begin(),carryOriginal.front().position.end(),carryPivot);float eye[3],cy,cp;world.camera(eye,cy,cp);float distance=0;for(int i=0;i<3;i++)distance+=(carryPivot[i]-eye[i])*(carryPivot[i]-eye[i]);carryDistance=std::clamp(std::sqrt(distance),.75f,60.f);float y=cy*.01745329252f,p=cp*.01745329252f;float ray[]={sinf(y)*cosf(p),sinf(p),-cosf(y)*cosf(p)};for(int i=0;i<3;i++)carryOffset[i]=carryPivot[i]-eye[i]-ray[i]*carryDistance;carryYaw=0;carryPitch=0;carryScale=1;carry=true;surfacePrepared=false;surfaceTargetValid=false;if(surfaceMode&&tool==BuilderTool::Move)prepareSurface();refreshPreview();return true;}
    void commitManipulation(){if(mouseTransform){mouseTransform=false;world.resetPointerMotion();world.clearControllerInput();world.setCamera(transformEye,transformYaw,transformPitch);}if(!carry)return;if(surfaceMode&&tool==BuilderTool::Move&&!cursorMode()){if(!previewSurface(true)){toast("Aim at a supporting surface before applying, or Escape to cancel");return;}}else refreshPreview();scene.checkpoint("Transform selection");if(scene.setTransforms(carryPreview)){syncDocument();toast("Transform applied");}else toast(scene.error);world.clearTransformPreview();carry=false;carryOriginal.clear();carryPreview.clear();}

    void capture(){wantsCapture=!cursorMode();}
    void release(){wantsCapture=false;world.setPlayerControl(false);world.releaseMouse();SetFocus(hostWindow);}
    void updateClasses(){css("lights-open",lightsOpen);css("light-spot",lightDraft.spot);css("light-editing",lightEditingId!=0);css("light-attached",lightDraft.root!=0);css("light-has-selection",lightAttachTarget!=0);css("light-advanced-open",lightAdvanced);css("quick-palette",quickPalette);css("surface-enabled",surfaceMode);text("surface-mode-label",surfaceMode?"Surface":"Free");css("tool-select",tool==BuilderTool::Select);css("tool-rotate",tool==BuilderTool::Rotate);css("tool-scale",tool==BuilderTool::Scale);css("tool-move",tool==BuilderTool::Move);css("tool-place",tool==BuilderTool::Place);css("palette-open",palette);css("settings-open",settings||exitPending);css("advanced-open",advanced);css("cursor-released",menuOpen()||cursorMode());css("placing",placementArmed||carry);css("has-target",targetValid);auto*selected=world.selection.empty()?nullptr:scene.find(world.selection.front());css("has-world-selection",selected!=nullptr);text("target-name",selected?edString(selected,"name","Object"):"");if(auto*e=element("toast"))e->SetClass("visible",now<noticeUntil);css("dirty",scene.dirty);css("exit-pending",exitPending);css("testing",world.mode==EditorMode::Play);}
    void finishPlacement(){pendingAssetImport.clear();assetDragQueued=false;assetButtonDown=false;pressedAsset.clear();placementArmed=false;world.clearPreview();if(quickPlacement){quickPlacement=quickPalette=palette=false;tool=BuilderTool::Select;syncManipulation();}}
    void cancel(){
        bool pointerGesture=assetButtonDown||assetDragQueued||dragPlacement;
        if(pointerGesture){
            // RmlUi must also forget a pressed card when Escape/focus loss happens
            // before the physical release. That release must never become a click.
            suppressAssetEvents=true;if(context)context->ProcessMouseButtonUp(0,0);suppressAssetEvents=false;
            actions.erase(std::remove_if(actions.begin(),actions.end(),[](const std::string&a){return a.rfind("drag-asset:",0)==0||a.rfind("choose-asset:",0)==0||a=="drop-asset";}),actions.end());
            if(quickPalette){quickPlacement=true;palette=false;}
        }
        if(lightPlacing)tool=BuilderTool::Select;lightPlacing=false;world.clearLightMarker();
        if(mouseTransform){mouseTransform=false;world.resetPointerMotion();world.clearControllerInput();world.setCamera(transformEye,transformYaw,transformPitch);}
        if(carry){world.previewTransforms(carryOriginal);world.clearTransformPreview();carry=false;carryOriginal.clear();carryPreview.clear();}
        finishPlacement();if(dragPlacement){dragPlacement=false;if(GetCapture()==hostWindow)ReleaseCapture();capture();}css("asset-dragging",false);
    }
    void chooseTool(BuilderTool next){commitManipulation();cancel();if(world.mode==EditorMode::Play)world.setMode(EditorMode::Build);tool=next;moveCandidate=0;palette=settings=advanced=lightsOpen=false;syncManipulation();if(cursorMode())release();else capture();updateClasses();}
    void save(){commitManipulation();cancel();syncDocument();if(scene.save())toast("Island saved");else toast(scene.error);}
    void undo(){cancel();if(scene.undo()){syncDocument();if(lightsOpen)openLights();toast("Undo");}}
    void redo(){cancel();if(scene.redo()){syncDocument();if(lightsOpen)openLights();toast("Redo");}}
    fs::path recordingsFolder()const{wchar_t folder[MAX_PATH]{};if(SUCCEEDED(SHGetFolderPathW(nullptr,CSIDL_MYVIDEO,nullptr,SHGFP_TYPE_CURRENT,folder)))return fs::path(folder)/"A&GPU";return fs::path(scene.projectDir)/".sgpu/recordings";}
    void toggleRecording(){auto&state=recording.status();if(state.finalizing){toast("Finishing the recording");return;}if(state.recording){recording.stop();return;}auto directory=recordingsFolder();fs::create_directories(directory);SYSTEMTIME time;GetLocalTime(&time);char name[120];snprintf(name,sizeof name,"Palm-Island-%04d%02d%02d-%02d%02d%02d-%03d.mp4",time.wYear,time.wMonth,time.wDay,time.wHour,time.wMinute,time.wSecond,time.wMilliseconds);if(recording.start(hostWindow,repo,(directory/name).u8string(),recordingPreset))toast("Recording game and UI. Ctrl+Shift+R stops.");else toast(recording.status().error);}
    void finishExit(){if(recording.status().recording||recording.status().finalizing){recording.stop();exitAfterRecording=true;toast("Finishing recording before closing");}else done=true;}
    void syncDocument(){std::string error;if(!EditorLights::synchronizeAttachments(scene,error))toast(error);lightRevision=scene.revision;world.syncDocument();}
    void lightControls(std::ostringstream&html){html<<"<button class=\"settings-row\" data-action=\"open-lights\"><span>Lighting</span><span class=\"shortcut\">L</span></button>";}
    void lightStatus(const std::string&message){text("light-status",message);}
    void refreshLightPanel(){
        const std::array<float,3> presets[]={{1,.85f,.6f},{1,1,1},{.6f,.8f,1}};
        const char* presetIds[]={"light-warm","light-white","light-cool"};
        for(int p=0;p<3;p++){bool match=true;for(int n=0;n<3;n++)match=match&&std::abs(lightDraft.tint[n]-presets[p][n])<.001f;if(auto*e=element(presetIds[p]))e->SetClass("active",match);}
        auto set=[&](const char*id,float number){if(auto*e=dynamic_cast<Rml::ElementFormControl*>(element(id))){std::ostringstream v;v.precision(5);v<<number;e->SetValue(v.str());}};
        set("lp-intensity",lightDraft.intensity);set("lp-range",lightDraft.range);set("lp-angle",lightDraft.halfAngle);set("lp-radius",lightDraft.sourceRadius);
        set("lp-enabled",lightDraft.active?1:0);set("lp-shadows",lightDraft.shadows?1:0);set("lp-night-only",lightDraft.nightOnly?1:0);
        for(int n=0;n<3;n++){set((std::string("lp-tint-")+"xyz"[n]).c_str(),lightDraft.tint[n]);set((std::string("lp-offset-")+"xyz"[n]).c_str(),lightDraft.offset[n]);set((std::string("lp-direction-")+"xyz"[n]).c_str(),lightDraft.direction[n]);}
        text("light-panel-title",lightEditingId?"Edit light":"Add a light");text("light-parent-name",edString(scene.find(lightDraft.root),"name","Standalone light"));
        text("light-selection-name",edString(scene.find(lightAttachTarget),"name","select an object first"));
        if(auto*e=element("light-attach")){if(lightAttachTarget&&editable(lightAttachTarget))e->RemoveAttribute("disabled");else e->SetAttribute("disabled",true);}
    }
    bool readLightPanel(){
        auto next=lightDraft;
        try{auto number=[&](const char*id){auto input=value(id);size_t used=0;float n=std::stof(input,&used);if(used!=input.size()||!std::isfinite(n))throw 0;return n;};
            next.intensity=number("lp-intensity");next.range=number("lp-range");next.halfAngle=number("lp-angle");next.sourceRadius=number("lp-radius");
            next.active=value("lp-enabled")=="1";next.shadows=value("lp-shadows")=="1";next.nightOnly=value("lp-night-only")=="1";
            for(int n=0;n<3;n++){next.tint[n]=number((std::string("lp-tint-")+"xyz"[n]).c_str());next.offset[n]=number((std::string("lp-offset-")+"xyz"[n]).c_str());next.direction[n]=number((std::string("lp-direction-")+"xyz"[n]).c_str());}
        }catch(...){lightStatus("Enter valid numbers before continuing.");return false;}
        if(next.intensity<0||next.intensity>80||next.range<.1f||next.range>80){lightStatus("Brightness: 0–80. Reach: 0.1–80 m.");return false;}
        if(next.halfAngle<1||next.halfAngle>89||next.sourceRadius<0||next.sourceRadius>10){lightStatus("Half-angle: 1–89 degrees. Radius: 0–10 m.");return false;}
        for(float v:next.tint)if(v<0||v>1){lightStatus("Color channels must be between 0 and 1.");return false;}
        if(next.spot&&surfaceDot(surfaceVector(next.direction.data()),surfaceVector(next.direction.data()))<1e-10f){lightStatus("A spotlight needs a nonzero aim direction.");return false;}
        lightDraft=next;return true;
    }
    void openLights(bool fresh=false){
        commitManipulation();cancel();palette=settings=advanced=exitPending=false;lightsOpen=true;
        if(world.mode==EditorMode::Play)world.setMode(EditorMode::Build);
        lightEditingId=fresh?0:EditorLights::selectedLight(scene,world.selection);lightAttachTarget=0;lightAdvanced=false;
        for(auto id:world.selection)if(editable(id)&&!EditorLights::isLight(scene,id)){lightAttachTarget=id;break;}
        std::string error;lightDraft={};if(lightEditingId&&!EditorLights::read(scene,lightEditingId,lightDraft,error)){lightEditingId=0;toast(error);}
        if(lightEditingId&&lightDraft.root)lightAttachTarget=lightDraft.root;
        if(!lightEditingId&&lightAttachTarget){float mn[3],mx[3];if(world.entityBounds(lightAttachTarget,mn,mx)){lightDraft.offset={(mn[0]+mx[0])*.5f,(mn[1]+mx[1])*.5f,(mn[2]+mx[2])*.5f};auto*e=scene.find(lightAttachTarget);float s[3];vectorValue(e,"scale",s,3,1);lightDraft.offset[1]=mx[1]+.15f/std::max(.001f,s[1]);}}
        refreshLightPanel();lightStatus(lightEditingId?"Adjust this light, then apply your changes.":"Choose a look, then place it in the world.");if(!EditorLights::available(scene,error))lightStatus(error);
        syncManipulation();release();updateClasses();
    }
    bool previewLight(bool synchronous=false){
        if(!lightPlacing)return false;if(!aim(synchronous)){world.clearLightMarker();return false;}
        auto n=surfaceUnit(surfaceVector(targetNormal));lightDraft.position={targetPoint[0]+n.x*.2f,targetPoint[1]+n.y*.2f,targetPoint[2]+n.z*.2f};lightDraft.direction={n.x,n.y,n.z};
        world.previewLightMarker(lightDraft.position.data(),lightDraft.direction.data(),lightDraft.range,lightDraft.halfAngle,lightDraft.spot);return true;
    }
    void startLightPlacement(){if(!readLightPanel())return;std::string error;if(!EditorLights::available(scene,error)){lightStatus(error);return;}cancel();lightEditingId=0;lightDraft.root=0;lightsOpen=false;lightPlacing=true;tool=BuilderTool::Place;syncManipulation();if(cursorMode())release();else capture();previewLight(true);noticeUntil=0;}
    void commitLightPlacement(){if(!previewLight(true)){toast("Aim at a supporting surface for the light");return;}std::string error;auto id=EditorLights::create(scene,lightDraft,error);if(!id){toast(error);return;}lightPlacing=false;world.clearLightMarker();world.selection={id};syncDocument();tool=BuilderTool::Select;syncManipulation();toast("Light placed. Press L to adjust it.");}
    void attachLight(){if(!readLightPanel())return;if(!lightAttachTarget||!editable(lightAttachTarget)){lightStatus("Shift-click the prop to attach to first.");return;}auto next=lightDraft;next.root=lightAttachTarget;std::string error;auto id=EditorLights::create(scene,next,error);if(!id){lightStatus(error);return;}world.selection={id};syncDocument();lightEditingId=id;EditorLights::read(scene,id,lightDraft,error);refreshLightPanel();lightStatus("Attached. Move the prop and its light follows.");}
    void applyLightPanel(){if(!lightEditingId||!editable(lightEditingId)){lightStatus("Select an editable light first.");return;}if(!readLightPanel())return;std::string error;if(!EditorLights::update(scene,lightEditingId,lightDraft,error)){lightStatus(error);return;}syncDocument();refreshLightPanel();lightStatus("Light updated.");}
    void detachLight(){if(!lightEditingId||!lightDraft.root||!readLightPanel())return;auto next=lightDraft;auto*parent=scene.find(next.root);float rotation[4]{0,0,0,1},position[3],scale[3];vectorValue(parent,"position",position,3);vectorValue(parent,"scale",scale,3,1);if(cJSON_GetObjectItemCaseSensitive(parent,"rotation"))vectorValue(parent,"rotation",rotation,4);SurfaceRotation q{rotation[0],rotation[1],rotation[2],rotation[3]};auto offset=surfaceRotate(q,{next.offset[0]*scale[0],next.offset[1]*scale[1],next.offset[2]*scale[2]});next.position={position[0]+offset.x,position[1]+offset.y,position[2]+offset.z};auto direction=surfaceRotate(q,surfaceVector(next.direction.data()));next.direction={direction.x,direction.y,direction.z};next.root=0;std::string error;if(!EditorLights::update(scene,lightEditingId,next,error)){lightStatus(error);return;}lightDraft=next;syncDocument();refreshLightPanel();lightStatus("Detached. The light keeps its world position and aim.");}
    void updateLightMarkers(){
        bool show=world.ready()&&world.mode!=EditorMode::Play&&(lightsOpen||shiftHeld()||(!world.selection.empty()&&EditorLights::isLight(scene,world.selection.front())));
        lightMarkers.clear();
        if(show){if(markerRevision!=scene.revision){markerRevision=scene.revision;lightEntities.clear();auto*entities=cJSON_GetObjectItemCaseSensitive(scene.scene,"entities");for(auto*e=entities?entities->child:nullptr;e;e=e->next){auto*cs=cJSON_GetObjectItemCaseSensitive(e,"components");for(auto*c=cs?cs->child:nullptr;c;c=c->next)if(std::string(edString(c,"type"))=="SyntyLamp"){lightEntities.push_back(e);break;}}}
            float eye[3],yaw,pitch;world.camera(eye,yaw,pitch);for(auto*e:lightEntities){float p[3],x,y;vectorValue(e,"position",p,3);auto d=surfaceVector(p)-surfaceVector(eye);float distance=surfaceDot(d,d);if(distance>10000||!world.worldToScreen(p,x,y)||x<0||y<0||x>=clientWidth||y>=clientHeight)continue;std::array<float,3> tint{1,.85f,.6f};auto*cs=cJSON_GetObjectItemCaseSensitive(e,"components");for(auto*c=cs?cs->child:nullptr;c;c=c->next)if(std::string(edString(c,"type"))=="SyntyLamp"){vectorValue(c,"Tint",tint.data(),3,1);break;}lightMarkers.push_back({uint32_t(edNumber(e,"id")),x,y,distance,tint});}
            std::sort(lightMarkers.begin(),lightMarkers.end(),[](const auto&a,const auto&b){return a.distance<b.distance;});if(lightMarkers.size()>48)lightMarkers.resize(48);
            std::vector<EditorMarkerCandidate> candidates;
            for(const auto&m:lightMarkers){
                EditorMarkerCandidate candidate;candidate.id=m.id;auto*e=scene.find(m.id);vectorValue(e,"position",candidate.position.data(),3);
                auto*cs=cJSON_GetObjectItemCaseSensitive(e,"components");for(auto*c=cs?cs->child:nullptr;c;c=c->next)if(std::string(edString(c,"type"))=="PalmPropPart")candidate.attachedTo=uint32_t(edNumber(c,"Root"));
                candidates.push_back(candidate);
            }
            auto visible=world.visibleMarkerIdsAsync(candidates);
            for(auto&m:lightMarkers)m.selectable=std::find(visible.begin(),visible.end(),m.id)!=visible.end();
            lightMarkers.erase(std::remove_if(lightMarkers.begin(),lightMarkers.end(),[&](const LightMarker&m){
                bool selected=std::find(world.selection.begin(),world.selection.end(),m.id)!=world.selection.end();
                // Keep a selected handle visible during its own edit/rebuild,
                // while only verified visible markers can intercept selection.
                return (!m.selectable&&!selected)||(!shiftHeld()&&!lightsOpen&&!selected);
            }),lightMarkers.end());
        }
        auto pointer=selectionPointer();uint32_t hovered=shiftHeld()&&!menuOpen()?markerAt(pointer.x,pointer.y):0;
        if(shiftHeld()&&!menuOpen()&&!carry&&!lightPlacing&&!placementArmed&&!overUi()){if(!hovered)hovered=world.pickEntity(pointer.x,pointer.y);world.hoverSelection=eligibleSelection(hovered);}else world.hoverSelection.clear();
        std::ostringstream html;for(const auto&m:lightMarkers){bool selected=std::find(world.selection.begin(),world.selection.end(),m.id)!=world.selection.end();html<<"<span class=\"light-marker"<<(selected?" selected":"")<<(hovered==m.id?" hovered":"")<<"\" style=\"left:"<<m.x<<"px;top:"<<m.y<<"px;color:rgb("<<int(std::clamp(m.tint[0],0.f,1.f)*255)<<","<<int(std::clamp(m.tint[1],0.f,1.f)*255)<<","<<int(std::clamp(m.tint[2],0.f,1.f)*255)<<");\">&#xe1c2;</span>";}auto markup=html.str();if(markerMarkup!=markup){if(auto*e=element("light-markers"))e->SetInnerRML(markup);markerMarkup=std::move(markup);}
    }
    void refreshAdvanced(){
        if(!advanced)return;std::ostringstream html;html<<"<input id=\"scene-search\" type=\"text\" placeholder=\"Find objects in the scene\" value=\""<<escape(sceneQuery)<<"\"/>";
        html<<"<button data-action=\"search-scene\">Search</button><div class=\"scene-list\">";auto*entities=cJSON_GetObjectItemCaseSensitive(scene.scene,"entities");std::vector<cJSON*> matches;for(auto*e=entities?entities->child:nullptr;e;e=e->next)if(sceneQuery.empty()||lower(edString(e,"name")).find(lower(sceneQuery))!=std::string::npos)matches.push_back(e);scenePage=std::clamp(scenePage,0,std::max(0,int((matches.size()+29)/30)-1));for(size_t i=size_t(scenePage*30);i<matches.size()&&i<size_t(scenePage*30+30);i++){auto*e=matches[i];html<<"<button class=\"object-row\" data-action=\"object:"<<uint32_t(edNumber(e,"id"))<<"\">"<<escape(edString(e,"name","Object"))<<"</button>";}html<<"</div><div class=\"object-actions\"><button data-action=\"scene-prev\">Previous</button><span>"<<matches.size()<<" objects</span><button data-action=\"scene-next\">Next</button></div>";
        auto*selected=world.selection.empty()?nullptr:scene.find(world.selection.front());if(selected){html<<"<h1>"<<escape(edString(selected,"name","Object"))<<"</h1>";float p[3],q[4],s[3];vectorValue(selected,"position",p,3);vectorValue(selected,"rotation",q,4);if(!cJSON_GetObjectItemCaseSensitive(selected,"rotation"))q[3]=1;vectorValue(selected,"scale",s,3,1);float r[]={std::atan2(2*(q[3]*q[0]+q[1]*q[2]),1-2*(q[0]*q[0]+q[1]*q[1]))*57.2957795f,std::asin(std::clamp(2*(q[3]*q[1]-q[2]*q[0]),-1.f,1.f))*57.2957795f,std::atan2(2*(q[3]*q[2]+q[0]*q[1]),1-2*(q[1]*q[1]+q[2]*q[2]))*57.2957795f};
            html<<"<div class=\"transform-grid\"><div class=\"axis-labels\"><span></span><span>X</span><span>Y</span><span>Z</span></div>";const char*labels[]={"Position","Rotation","Scale"};const char*prefix[]={"t","r","s"};float*rows[]={p,r,s};for(int row=0;row<3;row++){html<<"<div class=\"transform-row\"><label>"<<labels[row]<<"</label>";for(int axis=0;axis<3;axis++)html<<"<input type=\"text\" id=\""<<prefix[row]<<"xyz"[axis]<<"\" value=\""<<rows[row][axis]<<"\"/>";html<<"</div>";}html<<"</div><div class=\"object-actions\"><button data-action=\"apply-transform\">Apply</button><button data-action=\"duplicate\">Duplicate</button><button data-action=\"delete\">Delete</button></div>";
        }lightControls(html);if(auto*e=element("advanced-content"))e->SetInnerRML(html.str());
    }
    void applyTransform(){if(world.selection.empty())return;if(!editable(world.selection.front())){toast("This object is protected");return;}float p[3],r[3],s[3];try{for(int i=0;i<3;i++){std::string axis(1,"xyz"[i]);p[i]=std::stof(value(("t"+axis).c_str()));r[i]=std::stof(value(("r"+axis).c_str()))*.00872664626f;s[i]=std::stof(value(("s"+axis).c_str()));if(!std::isfinite(p[i])||!std::isfinite(r[i])||!std::isfinite(s[i])||s[i]<=0)throw 0;}}catch(...){toast("Enter valid position, rotation and positive scale values");return;}float cx=cosf(r[0]),sx=sinf(r[0]),cy=cosf(r[1]),sy=sinf(r[1]),cz=cosf(r[2]),sz=sinf(r[2]);std::vector<float> q{sx*cy*cz-cx*sy*sz,cx*sy*cz+sx*cy*sz,cx*cy*sz-sx*sy*cz,cx*cy*cz+sx*sy*sz};scene.checkpoint("Change object transform");if(scene.setTransforms({{world.selection.front(),{p,p+3},q,{s,s+3}}})){syncDocument();toast("Transform applied");}else toast(scene.error);refreshAdvanced();}
    bool aim(bool synchronous=true){int x=clientWidth/2,y=clientHeight/2;if(dragPlacement||cursorMode()){POINT cursor;if(dragPlacement&&dragPointerKnown)cursor=dragPointer;else if(automationOnly&&dragPointerKnown)cursor=dragPointer;else{GetCursorPos(&cursor);ScreenToClient(hostWindow,&cursor);}x=cursor.x;y=cursor.y;if(x<0||y<0||x>=clientWidth||y>=clientHeight)return targetValid=false;}return targetValid=synchronous?world.surfaceAt(x,y,targetPoint,targetNormal,&targetEntity):world.surfaceAtAsync(x,y,targetPoint,targetNormal);}
    void openPalette(){cancel();quickPalette=false;css("quick-palette",false);if(auto*panel=element("asset-palette"))for(const char*property:{"left","top","right","bottom"})panel->RemoveProperty(property);commitManipulation();if(!targetValid&&!aim()) {toast("Aim at a wall, floor or object first");return;}palette=true;settings=advanced=lightsOpen=false;release();query.clear();if(auto*input=dynamic_cast<Rml::ElementFormControl*>(element("asset-search")))input->SetValue("");category="All";pack="All packs";for(const char*id:{"asset-category","asset-pack"})if(auto*e=dynamic_cast<Rml::ElementFormControl*>(element(id)))e->SetValue("");page=0;filterDirty=true;updateClasses();text("palette-title",targetNormal[1]>.65f?"Place on the ground":targetNormal[1]<-.65f?"Place on the ceiling":"Place on this wall");}
    void openQuickPaletteAt(POINT point){
        targetValid=world.surfaceAt(point.x,point.y,targetPoint,targetNormal,&targetEntity);openPalette();if(!palette)return;
        quickPalette=true;css("quick-palette",true);float margin=8*density,width=std::min(340*density,.94f*clientWidth),height=std::min(374*density,.88f*clientHeight);
        if(auto*panel=element("asset-palette")){panel->SetProperty("left",std::to_string(std::clamp(float(point.x),margin,std::max(margin,clientWidth-width-margin)))+"px");panel->SetProperty("top",std::to_string(std::clamp(float(point.y),margin,std::max(margin,clientHeight-height-margin)))+"px");panel->SetProperty("right","auto");panel->SetProperty("bottom","auto");}
        if(auto*search=element("asset-search"))search->Focus();
    }
    void openQuickPalette(){openQuickPaletteAt(selectionPointer());}
    void processClick(){
        if(!world.ready()||menuOpen()||world.mode==EditorMode::Play)return;
        if(lightPlacing){commitLightPlacement();return;}
        if(tool==BuilderTool::Select){toast("Shift-click to select an object, then choose Move, Rotate or Scale");return;}
        if(tool==BuilderTool::Place){
            if(!placementArmed){aim();openPalette();return;}
            if(!pendingAssetImport.empty()){toast("Preparing the asset; its preview will appear when ready");return;}
            if(!aim()){toast("No supporting surface here");return;}
            EditorPlacementPose pose;if(activeAsset<0||!assets.calculateSurfacePose(size_t(activeAsset),targetPoint,targetNormal,pose,yaw,scale,gap,burial))return;
            auto ids=assets.placePose(scene,size_t(activeAsset),pose,physics);if(ids.empty()){toast(assets.error);return;}world.selection=ids;syncDocument();toast("Placed "+assets.items[activeAsset].name);finishPlacement();return;
        }
        toast("Hold left click to adjust the selected object; release to apply");
    }

    void beginHeldTransform(){
        if(!world.ready()||menuOpen()||cursorMode()||world.mode==EditorMode::Play||carry)return;
        if(tool!=BuilderTool::Move&&tool!=BuilderTool::Rotate&&tool!=BuilderTool::Scale)return;
        if(!beginManipulation())return;
        // Carrying follows the camera. Rotate/scale consume mouse motion in place.
        if(tool!=BuilderTool::Move){world.camera(transformEye,transformYaw,transformPitch);mouseTransform=true;world.resetPointerMotion();world.clearControllerInput();world.setControllerInput({});}
    }
    void endHeldTransform(){
        if(!carry)return;
        commitManipulation();
        // A missed supporting surface must not leave an object attached to the
        // camera after the button is released. Restore the pre-drag transform.
        if(carry){cancel();toast("No supporting surface. Move cancelled.");}
    }

    void wheel(int steps){if(menuOpen()||cursorMode())return;bool scaling=(GetAsyncKeyState(VK_CONTROL)&0x8000)!=0;
        if(carry){if(tool==BuilderTool::Scale||scaling)carryScale=std::clamp(carryScale*std::pow(1.1f,float(steps)),.05f,20.f);else if(tool==BuilderTool::Rotate||(GetAsyncKeyState(VK_SHIFT)&0x8000))carryYaw+=steps*15;else if(!(surfaceMode&&tool==BuilderTool::Move))carryDistance=std::clamp(carryDistance+steps*.35f,.75f,60.f);}
        else if(placementArmed){if(scaling)scale=std::clamp(scale*std::pow(1.1f,float(steps)),.01f,100.f);else yaw+=steps*15;for(const auto&field:std::vector<std::pair<const char*,float>>{{"placement-scale",scale},{"placement-yaw",yaw}})if(auto*e=dynamic_cast<Rml::ElementFormControl*>(element(field.first)))e->SetValue(std::to_string(field.second));}
    }

    void refreshPreview(){
        if(menuOpen()||!world.ready()||world.mode==EditorMode::Play)return;
        if(lightPlacing){previewLight();return;}
        if(carry){if(surfaceMode&&tool==BuilderTool::Move&&!cursorMode()){previewSurface();return;}float camera[3],cy,cp;world.camera(camera,cy,cp);float y=cy*.01745329252f,p=cp*.01745329252f;float destination[]={camera[0]+sinf(y)*cosf(p)*carryDistance+carryOffset[0],camera[1]+sinf(p)*carryDistance+carryOffset[1],camera[2]-cosf(y)*cosf(p)*carryDistance+carryOffset[2]};if(tool!=BuilderTool::Move)std::copy(carryPivot,carryPivot+3,destination);float a=carryYaw*.01745329252f,c=cosf(a),s=sinf(a),half=a*.5f;carryPreview=carryOriginal;
            for(auto&t:carryPreview){float x=(t.position[0]-carryPivot[0])*carryScale,z=(t.position[2]-carryPivot[2])*carryScale;float pitch=carryPitch*.01745329252f,pc=cosf(pitch),ps=sinf(pitch),oy=(t.position[1]-carryPivot[1])*carryScale,ry=pc*oy-ps*z,rz=ps*oy+pc*z;t.position={destination[0]+c*x+s*rz,destination[1]+ry,destination[2]-s*x+c*rz};for(auto&axis:t.scale)axis*=carryScale;auto q=t.rotation;float sy=sinf(half),co=cosf(half),sp=sinf(pitch*.5f),cc=cosf(pitch*.5f),qx=co*sp,qy=sy*cc,qz=-sy*sp,qw=co*cc;t.rotation={qw*q[0]+qx*q[3]+qy*q[2]-qz*q[1],qw*q[1]-qx*q[2]+qy*q[3]+qz*q[0],qw*q[2]+qx*q[1]-qy*q[0]+qz*q[3],qw*q[3]-qx*q[0]-qy*q[1]-qz*q[2]};}world.previewTransforms(carryPreview);return;
        }
        if(placementArmed&&pendingAssetImport.empty()&&activeAsset>=0){if(!aim(false)){world.clearPreview();return;}EditorPlacementPose pose;if(assets.calculateSurfacePose(activeAsset,targetPoint,targetNormal,pose,yaw,scale,gap,burial)){auto&a=assets.items[activeAsset];world.previewAsset(a.id,a.partsJson,pose.position,pose.rotation,pose.scale);}}
    }
    void rebuildPalette(){
        if(!palette||assetButtonDown||assetDragQueued)return;
        if(catalogRevision!=assets.revision){catalogRevision=assets.revision;filterDirty=true;std::set<std::string> packs,categories;for(auto&a:assets.items){packs.insert(a.pack);categories.insert(a.category);}std::string packOptions="<option value=\"\">All packs</option>",categoryOptions="<option value=\"\">All types</option>";for(auto&p:packs)packOptions+="<option value=\""+escape(p)+"\">"+escape(p)+"</option>";for(auto&c:categories)categoryOptions+="<option value=\""+escape(c)+"\">"+escape(c)+"</option>";if(auto*e=element("asset-pack"))e->SetInnerRML(packOptions);if(auto*e=element("asset-category"))e->SetInnerRML(categoryOptions);}
        if(filterDirty){filtered.clear();std::string q=lower(query);for(size_t i=0;i<assets.items.size();i++){auto&a=assets.items[i];std::string words=lower(a.name+" "+a.category+" "+a.pack);if(favoritesOnly&&!a.favorite)continue;if(!q.empty()&&assetSearchScore(q,words)<0)continue;if(pack!="All packs"&&a.pack!=pack)continue;if(category!="All"&&lower(a.category).find(lower(category))==std::string::npos)continue;filtered.push_back(i);}if(!q.empty()){std::vector<int> scores(assets.items.size());for(auto i:filtered){auto&a=assets.items[i];scores[i]=assetSearchScore(q,lower(a.name+" "+a.category+" "+a.pack));}std::stable_sort(filtered.begin(),filtered.end(),[&](size_t a,size_t b){return scores[a]!=scores[b]?scores[a]<scores[b]:assets.items[a].imported&&!assets.items[b].imported;});}if(q.empty()&&std::abs(targetNormal[1])<.65f)std::stable_sort(filtered.begin(),filtered.end(),[&](size_t l,size_t r){auto rank=[&](size_t i){auto n=lower(assets.items[i].name);return n.find("clock")!=std::string::npos?0:n.find("picture")!=std::string::npos||n.find("wall")!=std::string::npos?1:2;};return rank(l)<rank(r);});page=std::clamp(page,0,std::max(0,int((filtered.size()+5)/6)-1));filterDirty=false;nextThumbnailRefresh=0;}
        if(now<nextThumbnailRefresh)return;nextThumbnailRefresh=now+.5;
        std::ostringstream grid;for(int slot=0;slot<6;slot++){size_t at=size_t(page*6+slot);if(at>=filtered.size())break;size_t index=filtered[at];auto&a=assets.items[index];assets.requestThumbnail(index);grid<<"<button class=\"asset-card"<<(int(index)==activeAsset?" selected":"")<<"\" data-action=\"asset:"<<escape(a.id)<<"\"><div class=\"asset-card-inner\">";if(!a.thumbnailPath.empty()&&fs::exists(a.thumbnailPath))grid<<"<img class=\"asset-thumbnail\" src=\""<<escape(fs::path(a.thumbnailPath).generic_string())<<"\"/>";else grid<<"<div class=\"asset-placeholder\">"<<(a.imported?"Preview":"Owned pack")<<"</div>";grid<<"<span class=\"asset-name\">"<<escape(a.name)<<"</span><span class=\"asset-type\">"<<escape(a.imported?a.category:a.pack)<<"</span></div></button>";}
        if(auto*e=element("asset-grid")){auto markup=grid.str();if(paletteMarkup!=markup){e->SetInnerRML(markup);paletteMarkup=std::move(markup);}}text("asset-count",std::to_string(filtered.size())+" assets");text("palette-page",std::to_string(page+1)+" / "+std::to_string(std::max(size_t(1),(filtered.size()+5)/6)));css("no-results",filtered.empty());if(auto*e=element("palette-prev")){if(page==0)e->SetAttribute("disabled",true);else e->RemoveAttribute("disabled");}if(auto*e=element("palette-next")){if(size_t((page+1)*6)>=filtered.size())e->SetAttribute("disabled",true);else e->RemoveAttribute("disabled");}
    }
    void updatePointer(int x,int y){
        dragPointer={x,y};dragPointerKnown=true;
        if(assetButtonDown&&!pressedAsset.empty()&&!assetDragQueued&&std::hypot(float(x-assetPressPoint.x),float(y-assetPressPoint.y))>=4*density){
            assetDragQueued=true;actions.push_back("drag-asset:"+pressedAsset);
        }
    }
    void startAssetPlacement(const std::string& id,bool dragging){
        if(!palette)return;
        selectAsset(id);if(activeAsset<0||assets.items[activeAsset].id!=id)return;
        if(world.mode==EditorMode::Play)world.setMode(EditorMode::Build);
        quickPlacement=quickPalette;palette=false;tool=BuilderTool::Place;placementArmed=true;
        dragPlacement=dragging;css("asset-inspect",false);css("asset-dragging",dragging);
        if(dragging){release();SetCapture(hostWindow);}else capture();
        if(!assets.items[activeAsset].imported){
            pendingAssetImport=id;world.clearPreview();assets.requestImport(size_t(activeAsset));
            text("drag-hint","Preparing "+assets.items[activeAsset].name+"...");toast("Preparing "+assets.items[activeAsset].name);
        }else{pendingAssetImport.clear();text("drag-hint","Release to place. Esc cancels.");}
    }
    void finishAssetImport(){
        if(pendingAssetImport.empty())return;
        for(size_t i=0;i<assets.items.size();i++)if(assets.items[i].imported&&assets.items[i].sourceAssetId==pendingAssetImport){
            auto id=assets.items[i].id;pendingAssetImport.clear();selectAsset(id);
            text("drag-hint","Release to place. Esc cancels.");toast("Asset ready");return;
        }
        if(!assets.importPending(pendingAssetImport)){auto error=assets.error;cancel();toast(error.empty()?"This asset could not be prepared":error);}
    }
    void selectAsset(const std::string&id){for(size_t i=0;i<assets.items.size();i++)if(assets.items[i].id==id){activeAsset=int(i);auto&a=assets.items[i];activeAssetId=a.id;text("selected-name",a.name);char sizeText[100];snprintf(sizeText,sizeof sizeText,"%.2f x %.2f x %.2f m",a.max[0]-a.min[0],a.max[1]-a.min[1],a.max[2]-a.min[2]);text("selected-dimensions",sizeText);if(auto*e=element("selected-preview"))e->SetAttribute("src",(!a.thumbnailPath.empty()&&fs::exists(a.thumbnailPath)?fs::path(a.thumbnailPath):fs::path(repo)/"editor/assets/modern-menus/ICON_ModernMenus_Crate_01_Stroke.png").generic_string());css("has-selection",true);css("asset-inspect",true);css("source-selected",!a.imported);text("selected-pack",a.pack);if(a.imported&&(palette||placementArmed)){EditorPlacementPose pose;if(assets.calculateSurfacePose(i,targetPoint,targetNormal,pose,yaw,scale,gap,burial))world.previewAsset(a.id,a.partsJson,pose.position,pose.rotation,pose.scale);}nextThumbnailRefresh=0;return;}}
    void action(const std::string&a){
        actionLog.push_back(a);
        if(a=="tool-walk"||a=="tool-select")chooseTool(BuilderTool::Select);else if(a=="tool-move")chooseTool(BuilderTool::Move);else if(a=="tool-place")chooseTool(BuilderTool::Place);else if(a=="tool-rotate")chooseTool(BuilderTool::Rotate);else if(a=="tool-scale")chooseTool(BuilderTool::Scale);else if(a=="select-object")selectAtAim();else if(a=="toggle-manipulation"){bool wasCursor=menuOpen()||cursorMode();commitManipulation();if(assetButtonDown||dragPlacement||assetDragQueued||!pendingAssetImport.empty()||lightPlacing)cancel();palette=settings=advanced=lightsOpen=exitPending=false;gizmoMode=!wasCursor;syncManipulation();if(cursorMode())release();else capture();}
        else if(a=="begin-transform")beginHeldTransform();else if(a=="end-transform")endHeldTransform();else if(a=="world-click")processClick();else if(a=="save")save();else if(a=="undo")undo();else if(a=="redo")redo();
        else if(a=="open-settings"){cancel();palette=advanced=lightsOpen=false;settings=true;release();}
        else if(a=="open-palette")openPalette();else if(a=="quick-palette")openQuickPalette();
        else if(a=="close-settings"||a=="resume"){settings=exitPending=lightsOpen=false;capture();}
        else if(a=="close-palette"){palette=false;world.clearPreview();capture();}
        else if(a=="palette-prev"){page=std::max(0,page-1);nextThumbnailRefresh=0;}
        else if(a=="palette-next"){page=std::min(std::max(0,int((filtered.size()+5)/6)-1),page+1);nextThumbnailRefresh=0;}
        else if(a.rfind("asset:",0)==0){if(quickPalette)startAssetPlacement(a.substr(6),false);else selectAsset(a.substr(6));}
        else if(a.rfind("choose-asset:",0)==0){if(palette)startAssetPlacement(a.substr(13),false);}
        else if(a.rfind("drag-asset:",0)==0){if(palette)startAssetPlacement(a.substr(11),true);}
        else if(a=="drop-asset"){
            assetDragQueued=assetButtonDown=false;pressedAsset.clear();
            if(dragPlacement){
                if(pendingAssetImport.empty())processClick();
                dragPlacement=false;if(GetCapture()==hostWindow)ReleaseCapture();css("asset-dragging",false);
                if(pendingAssetImport.empty())finishPlacement();else toast("Preparing the asset; click to place once the preview appears");
                capture();
            }
        }
        else if(a=="place-selected"&&activeAsset>=0)startAssetPlacement(assets.items[activeAsset].id,false);
        else if(a=="import-selected"&&activeAsset>=0){assets.requestImport(activeAsset);toast("Importing "+assets.items[activeAsset].name);}
        else if(a=="toggle-surface"){surfaceMode=!surfaceMode;if(carry){surfacePrepared=false;surfaceTargetValid=false;if(surfaceMode)prepareSurface();}updateClasses();}
        else if(a=="toggle-night")world.setNight(!world.night);
        else if(a=="toggle-fullscreen")toggleFullscreen();
        else if(a=="toggle-recording")toggleRecording();
        else if(a=="open-recordings"){auto folder=recordingsFolder();fs::create_directories(folder);ShellExecuteW(hostWindow,L"open",folder.c_str(),nullptr,nullptr,SW_SHOWNORMAL);}
        else if(a=="toggle-fly")world.setNavigation(world.navigation()==EditorNavigation::Walk?EditorNavigation::Fly:EditorNavigation::Walk);
        else if(a=="test-game"){cancel();settings=palette=advanced=lightsOpen=false;world.setMode(world.mode==EditorMode::Play?EditorMode::Build:EditorMode::Play);world.placing=world.mode!=EditorMode::Play;capture();}
        else if(a=="close-advanced"){advanced=false;capture();}
        else if(a=="toggle-advanced"){commitManipulation();cancel();advanced=!advanced;settings=palette=lightsOpen=false;if(advanced){release();refreshAdvanced();}else capture();}
        else if(a.rfind("object:",0)==0){uint32_t id=uint32_t(std::stoul(a.substr(7)));if(scene.find(id))world.selection={id};refreshAdvanced();}
        else if(a=="search-scene"){scenePage=0;refreshAdvanced();}
        else if(a=="scene-prev"){scenePage=std::max(0,scenePage-1);refreshAdvanced();}
        else if(a=="scene-next"){++scenePage;refreshAdvanced();}
        else if(a=="open-lights")openLights();
        else if(a=="light-new")openLights(true);
        else if(a=="close-lights"){lightsOpen=false;world.clearLightMarker();syncManipulation();if(cursorMode())release();else capture();}
        else if(a=="light-type-point"||a=="light-type-spot"){if(readLightPanel()){lightDraft.spot=a=="light-type-spot";refreshLightPanel();}}
        else if(a=="light-preset-warm"||a=="light-preset-white"||a=="light-preset-cool"){if(readLightPanel()){lightDraft.tint=a=="light-preset-warm"?std::array<float,3>{1,.85f,.6f}:a=="light-preset-cool"?std::array<float,3>{.6f,.8f,1}:std::array<float,3>{1,1,1};refreshLightPanel();}}
        else if(a=="toggle-light-advanced")lightAdvanced=!lightAdvanced;
        else if(a=="place-light")startLightPlacement();
        else if(a=="attach-light")attachLight();
        else if(a=="apply-light-panel")applyLightPanel();
        else if(a=="light-detach")detachLight();

        else if(a=="apply-transform")applyTransform();
        else if(a=="duplicate"&&!world.selection.empty()){if(!std::all_of(world.selection.begin(),world.selection.end(),[&](uint32_t id){return editable(id);})){toast("This selection is protected");return;}scene.checkpoint("Duplicate object");world.selection=scene.duplicate(world.selection);syncDocument();refreshAdvanced();}
        else if(a=="delete"&&!world.selection.empty()){auto ids=scene.assembly(world.selection.front());bool locked=false;for(auto id:ids)if(auto*e=scene.find(id))locked|=!editable(id);if(locked)toast("This object is locked");else if(!scene.externalReferencers(ids).empty())toast("Other objects reference this assembly");else{scene.checkpoint("Delete object");for(auto id:ids)scene.remove(id);world.selection.clear();syncDocument();refreshAdvanced();}}
        else if(a=="toggle-favorites"){favoritesOnly=!favoritesOnly;filterDirty=true;page=0;if(auto*e=element("asset-favorites"))e->SetClass("active",favoritesOnly);}
        else if(a=="favorite-selected"&&activeAsset>=0){assets.favorite(activeAsset,!assets.items[activeAsset].favorite);filterDirty=true;}
        else if(a=="exit"){commitManipulation();cancel();lightsOpen=advanced=palette=false;if(scene.dirty){exitPending=settings=true;release();text("exit-warning","Save your changes before leaving?");}else finishExit();}
        else if(a=="save-exit"){commitManipulation();cancel();if(scene.save())finishExit();else toast(scene.error);}
        else if(a=="discard-exit")finishExit();
        updateClasses();
    }
    void ProcessEvent(Rml::Event&event)override{
        if(event.GetType()=="mousedown"||event.GetType()=="mouseup"||event.GetType()=="click"){
            for(auto*e=event.GetTargetElement();e;e=e->GetParentNode()){
                std::string command=e->GetAttribute<Rml::String>("data-action","");if(command.empty())continue;
                if(e->HasAttribute("disabled"))return;
                if(command.rfind("asset:",0)==0){
                    if(suppressAssetEvents)return;
                    if(event.GetType()=="mousedown"){
                        if(event.GetParameter<int>("button",0)!=0||!palette)return;
                        pressedAsset=command.substr(6);assetPressPoint={event.GetParameter<int>("mouse_x",dragPointer.x),event.GetParameter<int>("mouse_y",dragPointer.y)};
                        assetButtonDown=true;assetDragQueued=false;return;
                    }
                    if(event.GetType()=="mouseup"){assetButtonDown=false;return;}
                    if(dragPlacement||assetDragQueued||!palette)return;
                    pressedAsset.clear();assetButtonDown=false;
                    if(quickPalette||!shiftHeld())command="choose-asset:"+command.substr(6);
                }else if(event.GetType()!="click")return;
                actions.push_back(command);event.StopPropagation();return;
            }
        }
        if(event.GetType()=="change"){auto id=event.GetTargetElement()->GetId();if(id=="record-quality"){recordingPreset=value("record-quality")=="high"?EditorRecordingPreset::High:EditorRecordingPreset::Compact;}else if(id=="scene-search"){sceneQuery=value("scene-search");}else if(id=="asset-search"){query=value("asset-search");page=0;filterDirty=true;}else if(id=="asset-pack"){pack=value("asset-pack");if(pack.empty())pack="All packs";page=0;filterDirty=true;}else if(id=="asset-category"){category=value("asset-category");if(category.empty())category="All";page=0;filterDirty=true;}else{try{if(id=="placement-yaw")yaw=std::stof(value("placement-yaw"));if(id=="placement-scale")scale=std::clamp(std::stof(value("placement-scale")),.01f,100.f);if(id=="placement-gap")gap=std::clamp(std::stof(value("placement-gap")),0.f,1.f);if(id=="placement-physics")physics=std::clamp(std::stoi(value("placement-physics")),0,2);}catch(...){}}}
    }
    void key(int key){
        bool ctrl=(GetKeyState(VK_CONTROL)&0x8000)!=0;
        if(ctrl&&key==VK_RETURN){toggleFullscreen();return;}
        if(ctrl&&(GetKeyState(VK_SHIFT)&0x8000)&&key=='R'){toggleRecording();return;}
        if(key==VK_ESCAPE){
            // Escape always relinquishes FPS capture, including failed/pending drags.
            world.cancelGizmoDrag();release();
            if(carry||placementArmed||assetButtonDown||dragPlacement||assetDragQueued||lightPlacing){cancel();gizmoMode=true;syncManipulation();release();}
            else if(menuOpen()){palette=settings=advanced=lightsOpen=exitPending=false;gizmoMode=true;syncManipulation();release();}
            else action("open-settings");
            return;
        }
        if(key==VK_TAB){if(assetButtonDown||dragPlacement||assetDragQueued||!pendingAssetImport.empty()||lightPlacing)cancel();action("toggle-manipulation");return;}
        if(menuOpen())return;
        if(ctrl){if(key=='S')save();if(key=='Z'){if(GetKeyState(VK_SHIFT)&0x8000)redo();else undo();}if(key=='Y')redo();return;}
        if(key=='1')chooseTool(BuilderTool::Select);if(key=='2')chooseTool(BuilderTool::Move);if(key=='3')chooseTool(BuilderTool::Rotate);if(key=='4')chooseTool(BuilderTool::Scale);if(key=='5')chooseTool(BuilderTool::Place);
        if(key=='B')action("toggle-surface");if(key=='Q'){aim();openPalette();}if(key=='F')world.setNavigation(world.navigation()==EditorNavigation::Walk?EditorNavigation::Fly:EditorNavigation::Walk);if(key=='I')action("toggle-advanced");if(key=='L')action("open-lights");
    }
    void probe(const std::string&path){auto*r=cJSON_CreateObject();cJSON_AddBoolToObject(r,"paletteVisible",palette);cJSON_AddBoolToObject(r,"lightsOpen",lightsOpen);cJSON_AddBoolToObject(r,"lightPlacing",lightPlacing);cJSON_AddNumberToObject(r,"lightEditingId",lightEditingId);cJSON_AddNumberToObject(r,"lightAttachTarget",lightAttachTarget);cJSON_AddNumberToObject(r,"lightMarkerCount",lightMarkers.size());cJSON_AddBoolToObject(r,"placementArmed",placementArmed);cJSON_AddBoolToObject(r,"quickPalette",quickPalette);cJSON_AddStringToObject(r,"pendingAssetImport",pendingAssetImport.c_str());cJSON_AddStringToObject(r,"selectedAssetId",activeAssetId.c_str());auto*hover=cJSON_AddArrayToObject(r,"hoverSelection");for(auto id:world.hoverSelection)cJSON_AddItemToArray(hover,cJSON_CreateNumber(id));cJSON_AddNumberToObject(r,"lightRoot",lightDraft.root);cJSON_AddItemToObject(r,"lightPosition",cJSON_CreateFloatArray(lightDraft.position.data(),3));cJSON_AddItemToObject(r,"lightDirection",cJSON_CreateFloatArray(lightDraft.direction.data(),3));cJSON_AddNumberToObject(r,"lightIntensity",lightDraft.intensity);cJSON_AddNumberToObject(r,"lightRange",lightDraft.range);cJSON_AddNumberToObject(r,"lightFlicker",lightDraft.flicker);cJSON_AddBoolToObject(r,"shiftHeld",shiftHeld());cJSON_AddBoolToObject(r,"dragPlacement",dragPlacement);cJSON_AddNumberToObject(r,"frame",readyFrames);cJSON_AddBoolToObject(r,"gizmoMode",gizmoMode);cJSON_AddBoolToObject(r,"mouseTransform",mouseTransform);cJSON_AddBoolToObject(r,"carrying",carry);if(!world.selection.empty()){float p[3];vectorValue(scene.find(world.selection.front()),"position",p,3);cJSON_AddItemToObject(r,"selectionPosition",cJSON_CreateFloatArray(p,3));}auto*selected=cJSON_AddArrayToObject(r,"selection");for(auto id:world.selection)cJSON_AddItemToArray(selected,cJSON_CreateNumber(id));cJSON_AddBoolToObject(r,"playerControl",world.playerControl());float eye[3],cy,cp;world.camera(eye,cy,cp);cJSON_AddNumberToObject(r,"yaw",cy);cJSON_AddNumberToObject(r,"pitch",cp);auto*items=cJSON_AddArrayToObject(r,"elements");auto add=[&](Rml::Element*e){if(!e)return;auto pos=e->GetAbsoluteOffset(Rml::BoxArea::Border),size=e->GetBox().GetSize(Rml::BoxArea::Border);auto*j=cJSON_CreateObject();cJSON_AddStringToObject(j,"id",e->GetId().c_str());cJSON_AddStringToObject(j,"action",e->GetAttribute<Rml::String>("data-action","").c_str());float rectangle[]={pos.x,pos.y,size.x,size.y};cJSON_AddItemToObject(j,"rect",cJSON_CreateFloatArray(rectangle,4));cJSON_AddItemToArray(items,j);};for(const char*id:{"toolbelt","asset-palette","asset-search","top-actions","record-button","light-panel","light-place","light-attach","light-apply","light-advanced-toggle"})add(element(id));Rml::ElementList cards;ui->GetElementsByClassName(cards,"asset-card");for(auto*e:cards)add(e);char*json=cJSON_Print(r);if(!fs::path(path).parent_path().empty())fs::create_directories(fs::path(path).parent_path());std::ofstream(path)<<json;cJSON_free(json);cJSON_Delete(r);}
    void automate(){if(!automation)return;for(auto*item=automation->child;item;item=item->next){if(int(edNumber(item,"frame"))!=readyFrames)continue;std::string command=edString(item,"action");if(command=="window-pointer"){
            POINT point{int(edNumber(item,"x")),int(edNumber(item,"y"))};std::string asset=edString(item,"asset");
            if(!asset.empty()){Rml::ElementList cards;ui->GetElementsByClassName(cards,"asset-card");for(auto*e:cards)if(e->GetAttribute<Rml::String>("data-action","")=="asset:"+asset){auto p=e->GetAbsoluteOffset(Rml::BoxArea::Border),s=e->GetBox().GetSize(Rml::BoxArea::Border);point={int(p.x+s.x*.5f),int(p.y+s.y*.5f)};break;}}
            auto kind=std::string(edString(item,"kind"));UINT message=kind=="down"?WM_LBUTTONDOWN:kind=="up"?WM_LBUTTONUP:kind=="right"?WM_RBUTTONDOWN:WM_MOUSEMOVE;
            automationDispatch=true;SendMessageW(std::string(edString(item,"window"))=="viewport"?world.hwnd():hostWindow,message,automationShift?MK_SHIFT:0,MAKELPARAM(point.x,point.y));automationDispatch=false;
        }else if(command=="select-assembly")world.selection=eligibleSelection(uint32_t(edNumber(item,"id")));else if(command=="runtime-probe"){std::ofstream(edString(item,"path"))<<world.runtimeScene();}else if(command=="key")key(int(edNumber(item,"key")));else if(command=="shift")automationShift=cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(item,"held"));else if(command=="probe")probe(edString(item,"path"));else if(command=="pointer-marker"){auto id=uint32_t(edNumber(item,"id"));for(const auto&m:lightMarkers)if(m.id==id){updatePointer(int(m.x),int(m.y));context->ProcessMouseMove(dragPointer.x,dragPointer.y,shiftHeld()?2:0);break;}}else if(command=="hover"){if(auto* e=element(edString(item,"id"))){auto p=e->GetAbsoluteOffset(Rml::BoxArea::Border),s=e->GetBox().GetSize(Rml::BoxArea::Border);context->ProcessMouseMove(int(p.x+s.x*.5f),int(p.y+s.y*.5f),0);}}else if(command=="pointer"){dragPointer={int(edNumber(item,"x")),int(edNumber(item,"y"))};std::string asset=edString(item,"asset");if(!asset.empty()){Rml::ElementList cards;ui->GetElementsByClassName(cards,"asset-card");for(auto*e:cards)if(e->GetAttribute<Rml::String>("data-action","")=="asset:"+asset){auto p=e->GetAbsoluteOffset(Rml::BoxArea::Border),s=e->GetBox().GetSize(Rml::BoxArea::Border);dragPointer={int(p.x+s.x*.5f),int(p.y+s.y*.5f)};break;}}updatePointer(dragPointer.x,dragPointer.y);context->ProcessMouseMove(dragPointer.x,dragPointer.y,int(edNumber(item,"modifiers")));}else if(command=="pointer-down")context->ProcessMouseButtonDown(0,int(edNumber(item,"modifiers")));else if(command=="pointer-up"){if(dragPlacement||assetDragQueued)actions.push_back("drop-asset");context->ProcessMouseButtonUp(0,int(edNumber(item,"modifiers")));assetButtonDown=false;}else if(command=="set-field"){if(auto*e=dynamic_cast<Rml::ElementFormControl*>(element(edString(item,"id"))))e->SetValue(edString(item,"value"));}else if(command=="capture"){if(std::string(edString(item,"when"))!="dragging"||dragPlacement)automationCapturePath=edString(item,"path");}else if(command=="camera"){float p[3];vectorValue(item,"position",p,3);world.setCamera(p,float(edNumber(item,"yaw")),float(edNumber(item,"pitch")));}else if(command=="surface"){vectorValue(item,"position",targetPoint,3);vectorValue(item,"normal",targetNormal,3);targetValid=true;}else if(command=="search_assets"){query=edString(item,"query");if(auto*e=dynamic_cast<Rml::ElementFormControl*>(element("asset-search")))e->SetValue(query);page=0;filterDirty=true;}else if(command=="controller"){EditorControllerInput input;input.forward=float(edNumber(item,"forward"));input.right=float(edNumber(item,"right"));input.vertical=float(edNumber(item,"vertical"));input.jump=cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(item,"jump"));input.run=cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(item,"run"));world.setControllerInput(input);}else if(command=="wheel")wheel(int(edNumber(item,"steps",1)));else action(command);}}
    void tick(double dt){
        recording.tick();auto&video=recording.status();css("recording",video.recording||video.finalizing);text("record-label",video.finalizing?"Finishing":video.recording?"Stop":"Record");char elapsed[32];snprintf(elapsed,sizeof elapsed,"%02d:%02d",int(video.seconds)/60,int(video.seconds)%60);text("record-time",elapsed);text("record-output",video.error.empty()?(video.message.empty()?"Video only - game and editor UI":video.message):video.error);if(!video.error.empty()&&lastRecordingError!=video.error){lastRecordingError=video.error;toast(video.error);}if(exitAfterRecording&&!video.recording&&!video.finalizing)done=true;
        now+=dt;auto previousCatalog=assets.revision;assets.tick();finishAssetImport();if(previousCatalog!=assets.revision&&!activeAssetId.empty()){activeAsset=-1;for(size_t i=0;i<assets.items.size();i++)if(assets.items[i].id==activeAssetId||assets.items[i].sourceAssetId==activeAssetId){selectAsset(assets.items[i].id);break;}}if(lightRevision!=scene.revision)syncDocument();world.tick(dt);
        if(world.ready()&&!initialized){initialized=true;readyStart=now;auto*camera=cJSON_GetObjectItemCaseSensitive(scene.scene,"camera");if(camera){float eye[3],target[3];vectorValue(camera,"position",eye,3);vectorValue(camera,"target",target,3);float dx=target[0]-eye[0],dy=target[1]-eye[1],dz=target[2]-eye[2],length=std::max(.001f,std::sqrt(dx*dx+dy*dy+dz*dz));world.setCamera(eye,std::atan2(dx,-dz)*57.2957795f,std::asin(dy/length)*57.2957795f);}world.setMode(EditorMode::Build);world.placing=true;if(!frameLimit&&!fullscreen)toggleFullscreen();capture();css("loading",false);}
        if(world.ready()){readyFrames++;automate();}auto pending=std::move(actions);actions.clear();for(auto&a:pending)action(a);
        // Capture only after the originating UI mouse-up and its capture cleanup.
        // Also restore look naturally after returning from another application.
        if(!automationOnly&&initialized&&!menuOpen()&&!cursorMode()&&!dragPlacement&&GetForegroundWindow()==hostWindow&&!(GetAsyncKeyState(VK_LBUTTON)&0x8000)&&!(GetAsyncKeyState(VK_RBUTTON)&0x8000)){if(wantsCapture||!world.playerControl()){world.setPlayerControl(true);wantsCapture=false;}}
        syncManipulation();rebuildPalette();refreshPreview();updateLightMarkers();updateClasses();
        text("status",scene.dirty?"Unsaved changes":"Saved");text("input-hint-text","Cursor / FPS");text("test-game-state",world.mode==EditorMode::Play?"On":"Off");text("night-state",world.night?"Night":"Day");text("advanced-state",advanced?"Open":"Closed");if(lightPlacing)hint({{"Click","Place light"},{"Esc","Cancel"}});else if(cursorMode())hint({{"Shift + click","Select"},{"Drag axis / center","Transform"},{"Ctrl","Snap"},{"Esc","Cancel"},{"RMB","Look / walk"},{"Tab","FPS"}});
        else if(carry&&tool==BuilderTool::Move&&surfaceMode)hint({{"Release","Set on surface"},{"Shift + wheel","Rotate"},{"Ctrl + wheel","Scale"},{"B","Free carry"},{"Esc","Cancel"}});
        else if(carry&&tool==BuilderTool::Move)hint({{"Release","Set down"},{"Wheel","Distance"},{"Shift + wheel","Rotate"},{"Ctrl + wheel","Scale"},{"Esc","Cancel"}});
        else if(carry)hint({{"Drag / wheel","Adjust"},{"Release","Apply"},{"Esc","Cancel"}});
        else if(placementArmed)hint({{"Click","Place"},{"Wheel","Rotate"},{"Ctrl + wheel","Scale"},{"Esc","Cancel"}});
        else if(tool==BuilderTool::Select)hint({{"Shift + click","Select"},{"2 / 3 / 4","Transform"},{"5","Place"},{"Tab","Cursor"}});
        else if(tool==BuilderTool::Move)hint({{"Shift + click","Select"},{"Hold left click","Carry"},{"Tab","Cursor"},{"I","Properties"}});
        else if(tool==BuilderTool::Rotate||tool==BuilderTool::Scale)hint({{"Hold left click","Adjust in place"},{"Tab","Cursor"}});
        else hint({{"Click surface","Choose an asset"},{"Tab","Cursor"}});

        if(!scene.error.empty())toast(scene.error);else if(!world.error().empty())toast(world.error());
    }
};
static WorldBuilder* builder=nullptr;
static bool toolKey(WPARAM key){return key==VK_ESCAPE||key==VK_TAB||key=='I'||key=='L'||key=='1'||key=='2'||key=='3'||key=='4'||key=='5'||key=='Q'||key=='B'||key=='F'||((GetKeyState(VK_CONTROL)&0x8000)&&(key=='S'||key=='Z'||key=='Y'||key==VK_RETURN||(key=='R'&&(GetKeyState(VK_SHIFT)&0x8000))));}
static LRESULT CALLBACK worldProcedure(HWND h,UINT message,WPARAM wp,LPARAM lp){
    if(builder){
        POINT eventPoint{int(short(LOWORD(lp))),int(short(HIWORD(lp)))};
        if(message==WM_MOUSEWHEEL||message==WM_NCHITTEST)ScreenToClient(hostWindow,&eventPoint);
        if(builder->automationOnly&&!builder->automationDispatch&&(message==WM_INPUT||(message>=WM_KEYFIRST&&message<=WM_KEYLAST)||(message>=WM_MOUSEFIRST&&message<=WM_MOUSELAST)))return DefWindowProcW(h,message,wp,lp);
        if(message==WM_MOUSEMOVE||message==WM_LBUTTONDOWN||message==WM_LBUTTONUP||message==WM_RBUTTONDOWN){builder->updatePointer(int(short(LOWORD(lp))),int(short(HIWORD(lp))));}
        if(message==WM_RBUTTONDOWN&&builder->shiftHeld()&&!builder->menuOpen()){builder->actionLog.push_back("quick-palette");builder->openQuickPaletteAt(builder->cursorMode()?POINT{int(short(LOWORD(lp))),int(short(HIWORD(lp)))}:POINT{clientWidth/2,clientHeight/2});return 0;}
        if(message==WM_LBUTTONUP&&(builder->dragPlacement||builder->assetDragQueued)){builder->actions.push_back("drop-asset");return 0;}
        if(builder->menuOpen()||(builder->cursorMode()&&builder->overUiAt(eventPoint)&&GetCapture()!=h)){
            if(message==WM_NCHITTEST)return HTTRANSPARENT;
            if(message>=WM_MOUSEFIRST&&message<=WM_MOUSELAST)return SendMessageW(hostWindow,message,wp,lp);
        }else if(builder->world.mode!=EditorMode::Play){
            if(message==WM_LBUTTONDOWN){if(builder->shiftHeld()){builder->selectAtPoint(builder->cursorMode()?POINT{int(short(LOWORD(lp))),int(short(HIWORD(lp)))}:POINT{clientWidth/2,clientHeight/2});return 0;}if(!builder->cursorMode()&&(builder->tool==BuilderTool::Move||builder->tool==BuilderTool::Rotate||builder->tool==BuilderTool::Scale)){builder->actions.push_back("begin-transform");return 0;}if(!builder->cursorMode()||builder->tool==BuilderTool::Select||builder->tool==BuilderTool::Place){builder->actions.push_back("world-click");return 0;}}
            // Always queue release: press and release can both arrive before the
            // next UI tick has processed begin-transform.
            if(message==WM_LBUTTONUP&&!builder->cursorMode()){builder->actions.push_back("end-transform");return 0;}
            if(message==WM_RBUTTONUP&&builder->cursorMode()){builder->world.setPlayerControl(false);builder->world.releaseMouse();return 0;}
            if(message==WM_MOUSEWHEEL){builder->wheel(GET_WHEEL_DELTA_WPARAM(wp)/WHEEL_DELTA);return 0;}
        }
        if(message==WM_KEYDOWN&&toolKey(wp)){if(!(lp&(1L<<30)))builder->key(int(wp));return 0;}
        if(message==WM_KEYUP&&toolKey(wp))return 0;
    }
    return CallWindowProcW(childProcedure,h,message,wp,lp);
}
static LRESULT CALLBACK hostProcedure(HWND h,UINT message,WPARAM wp,LPARAM lp){
    if(message==WM_SIZE&&wp!=SIZE_MINIMIZED){clientWidth=std::max(1,int(LOWORD(lp)));clientHeight=std::max(1,int(HIWORD(lp)));if(uiSwapchain){uiDeviceContext->OMSetRenderTargets(0,nullptr,nullptr);if(uiTarget)uiTarget->Release();uiTarget=nullptr;uiSwapchain->ResizeBuffers(0,clientWidth,clientHeight,DXGI_FORMAT_UNKNOWN,0);createUiTarget();}if(builder&&builder->context)builder->context->SetDimensions({clientWidth,clientHeight});return 0;}
    if(message==WM_DPICHANGED){density=HIWORD(wp)/96.f;if(builder&&builder->context)builder->context->SetDensityIndependentPixelRatio(density);auto*r=reinterpret_cast<RECT*>(lp);if(!fullscreen)SetWindowPos(h,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER);return 0;}
    if(message==WM_ACTIVATEAPP&&!wp&&builder&&builder->initialized){builder->cancel();builder->gizmoMode=true;builder->syncManipulation();builder->release();}
    if(message==WM_CLOSE){if(builder)builder->actions.push_back("exit");return 0;}
    if(message==WM_DESTROY){PostQuitMessage(0);return 0;}
    if(builder){
        if(builder->automationOnly&&!builder->automationDispatch&&((message>=WM_KEYFIRST&&message<=WM_KEYLAST)||(message>=WM_MOUSEFIRST&&message<=WM_MOUSELAST)))return DefWindowProcW(h,message,wp,lp);
        if(message==WM_MOUSEMOVE||message==WM_LBUTTONDOWN||message==WM_LBUTTONUP||message==WM_RBUTTONDOWN){builder->updatePointer(int(short(LOWORD(lp))),int(short(HIWORD(lp))));}
        if(message==WM_RBUTTONDOWN&&builder->shiftHeld()&&!builder->menuOpen()){builder->actionLog.push_back("quick-palette");builder->openQuickPaletteAt(builder->cursorMode()?POINT{int(short(LOWORD(lp))),int(short(HIWORD(lp)))}:POINT{clientWidth/2,clientHeight/2});return 0;}
        if(message==WM_LBUTTONUP&&(builder->dragPlacement||builder->assetDragQueued)){builder->actions.push_back("drop-asset");if(builder->context)RmlWin32::WindowProcedure(builder->context,builder->ime,h,message,wp,lp);return 0;}
        if(message>=WM_MOUSEFIRST&&message<=WM_MOUSELAST&&!builder->menuOpen()&&!builder->dragPlacement&&!builder->assetDragQueued&&builder->world.hwnd()){
            POINT point{int(short(LOWORD(lp))),int(short(HIWORD(lp)))};
            if(message==WM_MOUSEWHEEL)ScreenToClient(h,&point);
            if(!builder->overUiAt(point))return SendMessageW(builder->world.hwnd(),message,wp,lp);
        }
        if(message==WM_KEYDOWN&&(wp==VK_ESCAPE||wp==VK_TAB||((GetKeyState(VK_CONTROL)&0x8000)&&(wp==VK_RETURN||(wp=='R'&&(GetKeyState(VK_SHIFT)&0x8000))))||!builder->menuOpen())){if(!(lp&(1L<<30)))builder->key(int(wp));if(toolKey(wp))return 0;}
        if((builder->menuOpen()||builder->dragPlacement||builder->cursorMode())&&builder->context){if(message==WM_LBUTTONDOWN||message==WM_RBUTTONDOWN){builder->release();SetFocus(h);builder->context->ProcessMouseMove(int(short(LOWORD(lp))),int(short(HIWORD(lp))),RmlWin32::GetKeyModifierState());}if(!RmlWin32::WindowProcedure(builder->context,builder->ime,h,message,wp,lp))return 0;}
    }
    return DefWindowProcW(h,message,wp,lp);
}
static void report(WorldBuilder&a){if(a.reportPath.empty())return;auto*r=cJSON_CreateObject();cJSON_AddBoolToObject(r,"ok",a.world.ready()&&a.world.validationErrors()==0&&a.scene.error.empty()&&a.world.error().empty()&&uiErrors==0&&a.screenshotOk);cJSON_AddStringToObject(r,"frontend","RmlUi");cJSON_AddStringToObject(r,"recordingFile",a.recording.status().outputFile.c_str());cJSON_AddStringToObject(r,"recordingError",a.recording.status().error.c_str());cJSON_AddNumberToObject(r,"uiErrors",uiErrors);cJSON_AddNumberToObject(r,"uiWarnings",uiWarnings);cJSON_AddBoolToObject(r,"screenshotOk",a.screenshotOk);cJSON_AddNumberToObject(r,"dpiScale",density);cJSON_AddNumberToObject(r,"uiMilliseconds",a.uiWorkSeconds*1000/std::max(1,a.readyFrames));cJSON_AddBoolToObject(r,"controllerGrounded",a.world.controllerGrounded());cJSON_AddNumberToObject(r,"entityCount",cJSON_GetArraySize(cJSON_GetObjectItemCaseSensitive(a.scene.scene,"entities")));cJSON_AddItemToObject(r,"sceneEntities",cJSON_Duplicate(cJSON_GetObjectItemCaseSensitive(a.scene.scene,"entities"),true));auto*events=cJSON_AddArrayToObject(r,"actionLog");for(auto&e:a.actionLog)cJSON_AddItemToArray(events,cJSON_CreateString(e.c_str()));cJSON_AddNumberToObject(r,"frames",a.readyFrames);cJSON_AddNumberToObject(r,"completedRenders",double(a.world.renderedFrames()));cJSON_AddNumberToObject(r,"frameMilliseconds",a.world.frameMilliseconds());cJSON_AddNumberToObject(r,"gpuMilliseconds",a.world.gpuMilliseconds());cJSON_AddNumberToObject(r,"controllerQueryBatches",double(a.world.controllerQueryBatches()));cJSON_AddNumberToObject(r,"controllerQuerySeconds",a.world.controllerQuerySeconds());cJSON_AddNumberToObject(r,"controllerMilliseconds",a.world.controllerMilliseconds());cJSON_AddNumberToObject(r,"validationErrors",a.world.validationErrors());cJSON_AddStringToObject(r,"runtimeError",a.world.error().c_str());cJSON_AddStringToObject(r,"documentError",a.scene.error.c_str());cJSON_AddBoolToObject(r,"dirty",a.scene.dirty);cJSON_AddBoolToObject(r,"playerControl",a.world.playerControl());cJSON_AddBoolToObject(r,"gizmoMode",a.gizmoMode);cJSON_AddNumberToObject(r,"tool",int(a.tool));auto*selected=cJSON_AddArrayToObject(r,"selection");for(auto id:a.world.selection)cJSON_AddItemToArray(selected,cJSON_CreateNumber(id));cJSON_AddBoolToObject(r,"carrying",a.carry);cJSON_AddBoolToObject(r,"surfaceMode",a.surfaceMode);cJSON_AddBoolToObject(r,"surfaceTargetValid",a.surfaceTargetValid);cJSON_AddNumberToObject(r,"surfaceOffset",a.surfaceOffset);cJSON_AddNumberToObject(r,"moveCandidate",a.moveCandidate);cJSON_AddBoolToObject(r,"dragPlacement",a.dragPlacement);cJSON_AddBoolToObject(r,"paletteVisible",a.palette);cJSON_AddBoolToObject(r,"placementArmed",a.placementArmed);cJSON_AddStringToObject(r,"selectedAssetId",a.activeAssetId.c_str());cJSON_AddItemToObject(r,"targetPoint",cJSON_CreateFloatArray(a.targetPoint,3));cJSON_AddItemToObject(r,"targetNormal",cJSON_CreateFloatArray(a.targetNormal,3));cJSON_AddBoolToObject(r,"fullscreen",fullscreen);cJSON_AddStringToObject(r,"mode",a.world.mode==EditorMode::Play?"test-game":"build");float size[]={float(clientWidth),float(clientHeight)};cJSON_AddItemToObject(r,"clientSize",cJSON_CreateFloatArray(size,2));char*text=cJSON_Print(r);if(!fs::path(a.reportPath).parent_path().empty())fs::create_directories(fs::path(a.reportPath).parent_path());std::ofstream(a.reportPath)<<text;cJSON_free(text);cJSON_Delete(r);}
int main(int argc,char**argv){
    using DpiFn=BOOL(WINAPI*)(HANDLE);auto dpi=reinterpret_cast<DpiFn>(GetProcAddress(GetModuleHandleW(L"user32.dll"),"SetProcessDpiAwarenessContext"));if(dpi)dpi(reinterpret_cast<HANDLE>(-4));
    std::string repo=fs::current_path().string(),project,reportFile,automationFile,screenshotFile;int frameLimit=0;bool validation=false,automationOnly=false;
    for(int i=1;i<argc;i++){std::string arg=argv[i];auto value=[&](){return i+1<argc?std::string(argv[++i]):std::string{};};if(arg=="--repo")repo=value();else if(arg=="--project")project=value();else if(arg=="--frames")frameLimit=std::stoi(value());else if(arg=="--report")reportFile=value();else if(arg=="--automation")automationFile=value();else if(arg=="--screenshot")screenshotFile=value();else if(arg=="--width")clientWidth=std::stoi(value());else if(arg=="--height")clientHeight=std::stoi(value());else if(arg=="--validation")validation=true;else if(arg=="--ignore-user-input")automationOnly=true;}
    if(project.empty())project=(fs::path(repo)/"examples/palm-island/project.json").string();
    auto env=[](const char*name,const char*value){if(!getenv(name)){_putenv_s(name,value);SetEnvironmentVariableA(name,value);}};if(fs::exists("C:/w/gsc-skin/gsc.exe"))env("SGPU_GSC","C:/w/gsc-skin/gsc.exe");env("SGPU_PROGRESSIVE","0");env("SGPU_KERNEL_INDIRECT","1");env("SGPU_COMPILE_O_BUDGET_MS","0");
    WNDCLASSW cls{};cls.lpfnWndProc=hostProcedure;cls.hInstance=GetModuleHandleW(nullptr);cls.lpszClassName=L"SgpuContextBuilder";cls.hCursor=LoadCursor(nullptr,IDC_ARROW);RegisterClassW(&cls);RECT rect{0,0,clientWidth,clientHeight};AdjustWindowRect(&rect,WS_OVERLAPPEDWINDOW,FALSE);hostWindow=CreateWindowExW(WS_EX_NOREDIRECTIONBITMAP,cls.lpszClassName,frameLimit?L"A&GPU Builder - Automated check":L"A&GPU World Builder",WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN,CW_USEDEFAULT,CW_USEDEFAULT,rect.right-rect.left,rect.bottom-rect.top,nullptr,nullptr,cls.hInstance,nullptr);if(!createUiDevice())return 1;
    BOOL dark=TRUE;DwmSetWindowAttribute(hostWindow,20,&dark,sizeof dark);ShowWindow(hostWindow,automationOnly?SW_HIDE:SW_SHOW);density=GetDpiForWindow(hostWindow)/96.f;
    int result=0;
    {BuilderSystem system;system.SetWindow(hostWindow);EditorRmlRenderer renderer(uiDevice);Rml::SetSystemInterface(&system);Rml::SetRenderInterface(&renderer);if(!Rml::Initialise())return 1;Rml::LoadFontFace("C:/Windows/Fonts/segoeui.ttf");Rml::LoadFontFace("C:/Windows/Fonts/segoeuib.ttf");Rml::LoadFontFace((fs::path(repo)/"editor/third_party/lucide/lucide.ttf").string());
        WorldBuilder app;builder=&app;app.repo=repo;app.automationOnly=automationOnly;app.frameLimit=frameLimit;app.reportPath=reportFile;app.screenshotPath=screenshotFile;if(!automationFile.empty())app.automation=cJSON_Parse(readText(automationFile).c_str());Rml::SetTextInputHandler(&app.ime);app.context=Rml::CreateContext("world-builder",{clientWidth,clientHeight});app.context->SetDensityIndependentPixelRatio(density);app.ui=app.context->LoadDocument((fs::path(repo)/"editor/ui/editor.rml").string());
        if(!app.ui||!app.scene.load(project)){MessageBoxA(hostWindow,app.scene.error.empty()?"Could not load builder UI":app.scene.error.c_str(),"A&GPU World Builder",MB_ICONERROR);result=1;}
        else{app.ui->AddEventListener("click",&app);app.ui->AddEventListener("change",&app);app.ui->AddEventListener("mousedown",&app);app.ui->AddEventListener("mouseup",&app);app.ui->Show();app.assets.load(app.scene.projectDir,repo);app.world.init(hostWindow,app.scene,repo,validation);app.world.setPointerDeltaHandler([&app](float dx,float dy){
            if(!app.mouseTransform)return false;
            if(app.tool==BuilderTool::Rotate){app.carryYaw+=dx*.35f;app.carryPitch+=dy*.35f;}
            else app.carryScale=std::clamp(app.carryScale*std::exp(-dy*.01f),.05f,20.f);
            return true;
        });auto previous=std::chrono::steady_clock::now();
            while(!app.done){auto start=std::chrono::steady_clock::now();double dt=std::chrono::duration<double>(start-previous).count();previous=start;MSG msg;while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);if(msg.message==WM_QUIT)app.done=true;}if(app.done)break;
                if(IsIconic(hostWindow)){auto pending=std::move(app.actions);app.actions.clear();for(auto&a:pending)app.action(a);app.recording.tick();if(app.exitAfterRecording&&!app.recording.status().recording&&!app.recording.status().finalizing)app.done=true;if(app.exitPending)ShowWindow(hostWindow,SW_RESTORE);Sleep(20);continue;}app.world.setRect(0,0,clientWidth,clientHeight,app.world.ready());if(!childProcedure&&app.world.hwnd())childProcedure=reinterpret_cast<WNDPROC>(SetWindowLongPtrW(app.world.hwnd(),GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(worldProcedure)));
                app.tick(dt);auto uiStart=std::chrono::steady_clock::now();app.context->Update();renderer.Begin(uiTarget,clientWidth,clientHeight);app.context->Render();renderer.End();app.uiWorkSeconds+=std::chrono::duration<double>(std::chrono::steady_clock::now()-uiStart).count();if(!app.screenshotPath.empty()&&(app.done||(frameLimit&&app.readyFrames>=frameLimit))){std::string error;app.screenshotOk=captureUiWorld(uiDevice,uiDeviceContext,uiSwapchain,app.world,app.screenshotPath,&error);if(!app.screenshotOk)fprintf(stderr,"Capture: %s\n",error.c_str());}if(!app.automationCapturePath.empty()){std::string error;bool ok=captureUiWorld(uiDevice,uiDeviceContext,uiSwapchain,app.world,app.automationCapturePath,&error);app.screenshotOk=app.screenshotOk&&ok;if(!ok)fprintf(stderr,"Automation capture: %s\n",error.c_str());app.automationCapturePath.clear();}uiSwapchain->Present(1,0);
                if(frameLimit&&app.readyFrames>=frameLimit)break;if(frameLimit&&!app.world.loading()&&!app.world.ready()&&!app.world.error().empty()){result=1;break;}double elapsed=std::chrono::duration<double>(std::chrono::steady_clock::now()-start).count();if(elapsed<1./60.)Sleep(DWORD((1./60.-elapsed)*1000));
            }
            report(app);app.cancel();if(childProcedure&&app.world.hwnd()){SetWindowLongPtrW(app.world.hwnd(),GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(childProcedure));childProcedure=nullptr;}app.world.shutdown();app.assets.shutdown();
        }
        if(app.ui)app.ui->RemoveEventListener("click",&app);if(app.ui)app.ui->RemoveEventListener("change",&app);if(app.ui)app.ui->RemoveEventListener("mousedown",&app);if(app.ui)app.ui->RemoveEventListener("mouseup",&app);cJSON_Delete(app.automation);builder=nullptr;Rml::Shutdown();
    }
    if(uiTarget)uiTarget->Release();if(compositionVisual)compositionVisual->Release();if(compositionTarget)compositionTarget->Release();if(compositionDevice)compositionDevice->Release();if(uiSwapchain)uiSwapchain->Release();if(uiDeviceContext)uiDeviceContext->Release();if(uiDevice)uiDevice->Release();DestroyWindow(hostWindow);return result;
}
