// A&GPU World Editor: CPU authoring UI around the actual native game viewport.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <windowsx.h>
#include <commdlg.h>
#include <shellapi.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <dcomp.h>
#include <dwmapi.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>
#include "imgui.h"
#include "imgui_internal.h"
#include "imgui_impl_win32.h"
#include "imgui_impl_dx11.h"
#include "editor_document.h"
#include "editor_assets.h"
#include "editor_viewport.h"
#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#define STBI_ONLY_JPEG
#include "stb_image.h"
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"

extern IMGUI_IMPL_API LRESULT ImGui_ImplWin32_WndProcHandler(HWND,UINT,WPARAM,LPARAM);
namespace fs=std::filesystem;
static ID3D11Device* device=nullptr;
static ID3D11DeviceContext* context=nullptr;
static IDXGISwapChain* swapchain=nullptr;
static IDCompositionDevice* composition=nullptr;
static IDCompositionTarget* compositionTarget=nullptr;
static IDCompositionVisual* compositionVisual=nullptr;
static ID3D11RenderTargetView* target=nullptr;
static HWND window=nullptr;
static bool closeRequested=false;
static const ImVec4 ink={.055f,.065f,.075f,1}, panel={.09f,.105f,.12f,.98f}, raised={.14f,.16f,.18f,1};
static const ImVec4 teal={.27f,.83f,.67f,1}, gold={.92f,.71f,.35f,1}, coral={.94f,.42f,.38f,1}, muted={.55f,.61f,.65f,1};
static ImFont* titleFont=nullptr;
static float dpiScale=1,uiZoom=1,uiScale=1;
static float ui(float logical){return logical*uiScale;}
#include "editor_icons.h"
static bool rebuildFonts=false,fullScreen=false;
static WINDOWPLACEMENT normalPlacement{sizeof(WINDOWPLACEMENT)};
static LONG_PTR normalStyle=0;
static WNDPROC worldWindowProc=nullptr;
static std::vector<ImVec4> uiHitRects;
static bool cursorOverUI(POINT p){for(auto&r:uiHitRects)if(p.x>=r.x&&p.y>=r.y&&p.x<r.z&&p.y<r.w)return true;return false;}
static void toggleFullScreen(){
    if(!fullScreen){normalStyle=GetWindowLongPtrW(window,GWL_STYLE);GetWindowPlacement(window,&normalPlacement);MONITORINFO info{sizeof info};GetMonitorInfoW(MonitorFromWindow(window,MONITOR_DEFAULTTONEAREST),&info);SetWindowLongPtrW(window,GWL_STYLE,normalStyle&~WS_OVERLAPPEDWINDOW);SetWindowPos(window,nullptr,info.rcMonitor.left,info.rcMonitor.top,info.rcMonitor.right-info.rcMonitor.left,info.rcMonitor.bottom-info.rcMonitor.top,SWP_NOZORDER|SWP_FRAMECHANGED);}
    else{SetWindowLongPtrW(window,GWL_STYLE,normalStyle);SetWindowPlacement(window,&normalPlacement);SetWindowPos(window,nullptr,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOZORDER|SWP_FRAMECHANGED);}fullScreen=!fullScreen;
}
static bool overlayWheel(short delta);
static void focusEditorUI();
static LRESULT CALLBACK worldInputProc(HWND h,UINT message,WPARAM wp,LPARAM lp){
    if(message==WM_NCHITTEST){POINT p{GET_X_LPARAM(lp),GET_Y_LPARAM(lp)};ScreenToClient(window,&p);if(cursorOverUI(p))return HTTRANSPARENT;}
    // Some mouse capture/activation paths bypass the normal hit-test walk.
    // Route those clicks explicitly so UI fields never send gameplay input.
    if(message==WM_LBUTTONDOWN||message==WM_LBUTTONUP||message==WM_RBUTTONDOWN||message==WM_RBUTTONUP||message==WM_MBUTTONDOWN||message==WM_MBUTTONUP){POINT p{GET_X_LPARAM(lp),GET_Y_LPARAM(lp)};MapWindowPoints(h,window,&p,1);if(cursorOverUI(p))return SendMessageW(window,message,wp,MAKELPARAM(p.x,p.y));}
    if(message==WM_MOUSEMOVE){POINT p{GET_X_LPARAM(lp),GET_Y_LPARAM(lp)};MapWindowPoints(h,window,&p,1);ImGui_ImplWin32_WndProcHandler(window,message,wp,MAKELPARAM(p.x,p.y));}
    if(message==WM_MOUSEWHEEL){POINT p{GET_X_LPARAM(lp),GET_Y_LPARAM(lp)};ScreenToClient(window,&p);if(cursorOverUI(p)){ImGui_ImplWin32_WndProcHandler(window,message,wp,lp);return 0;}if(overlayWheel(GET_WHEEL_DELTA_WPARAM(wp)))return 0;}
    return CallWindowProcW(worldWindowProc,h,message,wp,lp);
}

static std::string readFile(const fs::path& path){std::ifstream f(path,std::ios::binary);return {std::istreambuf_iterator<char>(f),{}};}
static std::string lower(std::string s){std::transform(s.begin(),s.end(),s.begin(),[](unsigned char c){return char(std::tolower(c));});return s;}
static bool contains(const std::string&s,const std::string&q){return lower(s).find(lower(q))!=std::string::npos;}
static uint32_t entityId(cJSON* e){return uint32_t(edNumber(e,"id"));}
static bool boolValue(cJSON* e,const char* key,bool fallback=false){auto*v=cJSON_GetObjectItemCaseSensitive(e,key);return v?cJSON_IsTrue(v):fallback;}
static void setBool(cJSON* e,const char* key,bool b){cJSON_DeleteItemFromObjectCaseSensitive(e,key);cJSON_AddBoolToObject(e,key,b);}
static void readVector(cJSON* e,const char* key,float*v,int n,float fallback=0){auto*a=cJSON_GetObjectItemCaseSensitive(e,key);for(int i=0;i<n;i++){auto*x=cJSON_GetArrayItem(a,i);v[i]=cJSON_IsNumber(x)?float(x->valuedouble):fallback;}}
static void quaternionEuler(const float*q,float*r){
    r[0]=std::atan2(2*(q[3]*q[0]+q[1]*q[2]),1-2*(q[0]*q[0]+q[1]*q[1]))*57.2957795f;
    r[1]=std::asin(std::clamp(2*(q[3]*q[1]-q[2]*q[0]),-1.f,1.f))*57.2957795f;
    r[2]=std::atan2(2*(q[3]*q[2]+q[0]*q[1]),1-2*(q[1]*q[1]+q[2]*q[2]))*57.2957795f;
}
static void eulerQuaternion(const float*r,float*q){
    float x=r[0]*.00872664626f,y=r[1]*.00872664626f,z=r[2]*.00872664626f;
    float cx=cosf(x),sx=sinf(x),cy=cosf(y),sy=sinf(y),cz=cosf(z),sz=sinf(z);
    q[0]=sx*cy*cz-cx*sy*sz;q[1]=cx*sy*cz+sx*cy*sz;q[2]=cx*cy*sz-sx*sy*cz;q[3]=cx*cy*cz+sx*sy*sz;
}
static void help(const char*text){if(ImGui::IsItemHovered(ImGuiHoveredFlags_DelayNormal)){ImGui::BeginTooltip();ImGui::PushTextWrapPos(360);ImGui::TextUnformatted(text);ImGui::PopTextWrapPos();ImGui::EndTooltip();}}
static void help(const std::string&text){help(text.c_str());}
static void label(const char*text){ImGui::TextColored(muted,"%s",text);}
static bool pill(const char*text,bool active=false,ImVec2 size={0,30}){if(active){ImGui::PushStyleColor(ImGuiCol_Button,{.12f,.39f,.36f,1});ImGui::PushStyleColor(ImGuiCol_Text,teal);}bool hit=ImGui::Button(text,size);if(active)ImGui::PopStyleColor(2);return hit;}

static void createTarget(){ID3D11Texture2D*back=nullptr;if(SUCCEEDED(swapchain->GetBuffer(0,IID_PPV_ARGS(&back)))){device->CreateRenderTargetView(back,nullptr,&target);back->Release();}}
static void destroyTarget(){if(target){target->Release();target=nullptr;}}
static bool createDevice(HWND hwnd){
    const D3D_FEATURE_LEVEL levels[]={D3D_FEATURE_LEVEL_11_0};D3D_FEATURE_LEVEL got;
    if(FAILED(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,levels,1,D3D11_SDK_VERSION,&device,&got,&context)))return false;
    IDXGIDevice* dxgi=nullptr;IDXGIAdapter* adapter=nullptr;IDXGIFactory2* factory=nullptr;
    device->QueryInterface(IID_PPV_ARGS(&dxgi));dxgi->GetAdapter(&adapter);adapter->GetParent(IID_PPV_ARGS(&factory));
    RECT rect;GetClientRect(hwnd,&rect);DXGI_SWAP_CHAIN_DESC1 sd{};sd.Width=std::max(1L,rect.right);sd.Height=std::max(1L,rect.bottom);sd.Format=DXGI_FORMAT_R8G8B8A8_UNORM;sd.SampleDesc.Count=1;sd.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;sd.BufferCount=2;sd.SwapEffect=DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;sd.Scaling=DXGI_SCALING_STRETCH;sd.AlphaMode=DXGI_ALPHA_MODE_PREMULTIPLIED;
    IDXGISwapChain1* composed=nullptr;HRESULT hr=factory->CreateSwapChainForComposition(device,&sd,nullptr,&composed);factory->Release();adapter->Release();if(FAILED(hr)){dxgi->Release();return false;}swapchain=composed;
    hr=DCompositionCreateDevice(dxgi,__uuidof(IDCompositionDevice),reinterpret_cast<void**>(&composition));dxgi->Release();if(FAILED(hr))return false;
    // TRUE puts CPU-authored UI above the Vulkan child HWND, with transparent holes.
    if(FAILED(composition->CreateTargetForHwnd(hwnd,TRUE,&compositionTarget))||FAILED(composition->CreateVisual(&compositionVisual)))return false;
    compositionVisual->SetContent(swapchain);compositionTarget->SetRoot(compositionVisual);composition->Commit();createTarget();return target!=nullptr;
}
static LRESULT WINAPI windowProc(HWND h,UINT msg,WPARAM wp,LPARAM lp){
    if(msg==WM_GETMINMAXINFO){auto*limits=reinterpret_cast<MINMAXINFO*>(lp);limits->ptMinTrackSize={800,600};return 0;}
    if(msg==WM_DPICHANGED){dpiScale=HIWORD(wp)/96.f;rebuildFonts=true;auto*r=reinterpret_cast<RECT*>(lp);if(!fullScreen)SetWindowPos(h,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER|SWP_NOACTIVATE);return 0;}
    if(msg==WM_LBUTTONDOWN||msg==WM_RBUTTONDOWN||msg==WM_MBUTTONDOWN)focusEditorUI();
    if(ImGui::GetCurrentContext()&&ImGui_ImplWin32_WndProcHandler(h,msg,wp,lp))return 1;
    if(msg==WM_SIZE&&device&&wp!=SIZE_MINIMIZED){context->OMSetRenderTargets(0,nullptr,nullptr);destroyTarget();swapchain->ResizeBuffers(0,LOWORD(lp),HIWORD(lp),DXGI_FORMAT_UNKNOWN,0);createTarget();return 0;}
    if(msg==WM_CLOSE){closeRequested=true;return 0;}
    if(msg==WM_DESTROY){PostQuitMessage(0);return 0;}
    if(msg==WM_SYSCOMMAND&&(wp&0xfff0)==SC_KEYMENU)return 0;
    return DefWindowProcW(h,msg,wp,lp);
}
static void theme(const std::string&repo){
    uiScale=std::clamp(dpiScale*uiZoom,.75f,3.f);ImGui::GetStyle()=ImGuiStyle{};auto&s=ImGui::GetStyle();
    s.WindowRounding=7;s.ChildRounding=4;s.FrameRounding=4;s.PopupRounding=6;s.GrabRounding=3;s.ScrollbarRounding=4;s.WindowPadding={12,10};s.FramePadding={7,5};s.ItemSpacing={6,6};s.ItemInnerSpacing={4,4};s.ScrollbarSize=11;s.WindowBorderSize=1;s.ChildBorderSize=0;s.FrameBorderSize=0;s.WindowMinSize={180,120};s.WindowTitleAlign={0,.5f};s.IndentSpacing=15;
    auto*c=s.Colors;c[ImGuiCol_Text]={.88f,.91f,.93f,1};c[ImGuiCol_TextDisabled]=muted;c[ImGuiCol_WindowBg]=panel;c[ImGuiCol_ChildBg]={0,0,0,0};c[ImGuiCol_PopupBg]={.11f,.13f,.15f,.99f};c[ImGuiCol_Border]={.25f,.29f,.32f,.55f};
    c[ImGuiCol_TitleBg]={.11f,.13f,.15f,1};c[ImGuiCol_TitleBgActive]={.13f,.16f,.18f,1};c[ImGuiCol_TitleBgCollapsed]={.1f,.12f,.14f,.94f};
    c[ImGuiCol_FrameBg]=raised;c[ImGuiCol_FrameBgHovered]={.19f,.23f,.25f,1};c[ImGuiCol_FrameBgActive]={.18f,.28f,.27f,1};c[ImGuiCol_Button]={.13f,.16f,.18f,1};c[ImGuiCol_ButtonHovered]={.2f,.26f,.28f,1};c[ImGuiCol_ButtonActive]={.14f,.35f,.30f,1};
    c[ImGuiCol_Header]={.16f,.21f,.23f,1};c[ImGuiCol_HeaderHovered]={.18f,.29f,.28f,1};c[ImGuiCol_HeaderActive]={.14f,.35f,.30f,1};c[ImGuiCol_CheckMark]=teal;c[ImGuiCol_SliderGrab]=teal;c[ImGuiCol_SliderGrabActive]=gold;c[ImGuiCol_Separator]={.24f,.28f,.31f,.7f};c[ImGuiCol_SeparatorHovered]=teal;c[ImGuiCol_SeparatorActive]=gold;c[ImGuiCol_ResizeGrip]={.2f,.5f,.45f,.25f};c[ImGuiCol_ResizeGripHovered]=teal;c[ImGuiCol_ResizeGripActive]=gold;c[ImGuiCol_TextSelectedBg]={.18f,.58f,.5f,.4f};c[ImGuiCol_NavCursor]=teal;
    s.ScaleAllSizes(uiScale);auto&io=ImGui::GetIO();io.ConfigFlags|=ImGuiConfigFlags_NavEnableKeyboard;io.ConfigWindowsMoveFromTitleBarOnly=true;io.FontGlobalScale=1;io.Fonts->Clear();ImFontConfig fc;fc.OversampleH=2;fc.OversampleV=2;
    if(fs::exists("C:/Windows/Fonts/segoeui.ttf"))io.Fonts->AddFontFromFileTTF("C:/Windows/Fonts/segoeui.ttf",ui(16),&fc);else{fc.SizePixels=ui(16);io.Fonts->AddFontDefault(&fc);}
    titleFont=nullptr;if(fs::exists("C:/Windows/Fonts/seguisb.ttf"))titleFont=io.Fonts->AddFontFromFileTTF("C:/Windows/Fonts/seguisb.ttf",ui(18),&fc);loadEditorIcons(repo,ui(18));
}
static void updateUIHitRegions(){
    uiHitRects.clear();auto*ctx=ImGui::GetCurrentContext();if(ctx->OpenPopupStack.Size){auto size=ImGui::GetIO().DisplaySize;uiHitRects.push_back({0,0,size.x,size.y});return;}for(auto*w:ctx->Windows)if(w->Active&&!w->Hidden&&!(w->Flags&ImGuiWindowFlags_NoMouseInputs)){auto r=w->OuterRectClipped;uiHitRects.push_back({r.Min.x,r.Min.y,r.Max.x,r.Max.y});}
}

struct Texture{ID3D11ShaderResourceView*view=nullptr;int w=0,h=0;};
struct TextureCache{
    std::map<std::string,Texture> items;
    ~TextureCache(){for(auto&it:items)if(it.second.view)it.second.view->Release();}
    Texture*get(const std::string&path){if(path.empty())return nullptr;auto it=items.find(path);if(it!=items.end())return &it->second;if(!fs::exists(path))return nullptr;
        int w,h,n;auto*p=stbi_load(path.c_str(),&w,&h,&n,4);if(!p)return nullptr;
        D3D11_TEXTURE2D_DESC d{};d.Width=w;d.Height=h;d.MipLevels=1;d.ArraySize=1;d.Format=DXGI_FORMAT_R8G8B8A8_UNORM;d.SampleDesc.Count=1;d.Usage=D3D11_USAGE_IMMUTABLE;d.BindFlags=D3D11_BIND_SHADER_RESOURCE;D3D11_SUBRESOURCE_DATA data{p,UINT(w*4),0};ID3D11Texture2D*t=nullptr;Texture result;result.w=w;result.h=h;
        if(SUCCEEDED(device->CreateTexture2D(&d,&data,&t))){device->CreateShaderResourceView(t,nullptr,&result.view);t->Release();}stbi_image_free(p);if(!result.view)return nullptr;return &items.emplace(path,result).first->second;
    }
};
#include "editor_skin.h"
struct Folder{std::map<std::string,Folder> children;std::vector<uint32_t> entities;};
struct App{
    EditorDocument doc;EditorViewport viewport;EditorAssets assets;TextureCache textures;
    std::string repo,notice,assetPack="All packs",assetCategory="All types",projectTitle="Palm Island",layoutPath;
    char hierarchySearch[180]{},assetSearch[180]{};
    bool done=false,showHelp=false,showConflicts=false,favoritesOnly=false,importedOnly=true,modal=false,dragPlacement=false,prefsRestored=false;
    bool showHierarchy=true,showInspector=true,showAssets=false,toolsVisible=true,layoutReset=false,showSettings=false;
    int surfaceMode=0,mountingAxis=0;float offset=.003f;bool alignSurface=true;
    float left=300,right=360,browser=390;int placing=-1,activeAsset=-1;float placementYaw=0,placementScale=1,burial=0;int physics=1;
    float toolbarBottom=0;ImVec2 vpStart{},vpSize{};Folder hierarchy;uint64_t hierarchyRevision=~uint64_t(0);int readyFrames=0;
    std::vector<size_t> visibleAssets;std::string assetFilterKey;bool filterDirty=true;
    cJSON* automation=nullptr;std::string screenshotPath,viewportScreenshotPath,reportPath,activeAssetId,placingAssetId;int limitFrames=0;
    float savedCamera[3]{};float savedYaw=0,savedPitch=0;bool hasSavedCamera=false;double nextPrefsSave=30;
    bool keyPrevious[256]{};double noticeUntil=0,readySince=0,uiWorkSeconds=0,presentSeconds=0;
    void toast(const std::string&text){notice=text;noticeUntil=ImGui::GetTime()+5;}
    bool key(int code){bool now=(GetAsyncKeyState(code)&0x8000)!=0,pressed=now&&!keyPrevious[code];keyPrevious[code]=now;return pressed;}
    void sync(){viewport.syncDocument();hierarchyRevision=~uint64_t(0);}
    void save(){if(doc.save())toast("Saved scene changes. Your generated island stays intact.");else{toast("Save failed: "+doc.error);if(!doc.conflicts.empty())showConflicts=true;}}
    void cancelPlacement(){placing=-1;placingAssetId.clear();viewport.placing=false;dragPlacement=false;viewport.clearPreview();}
    void chooseAsset(size_t index,bool place=false){activeAsset=int(index);activeAssetId=assets.items[index].id;if(place&&assets.items[index].imported){placing=int(index);placingAssetId=activeAssetId;viewport.placing=true;showAssets=false;keyPrevious[VK_LBUTTON]=true;viewport.releaseMouse();}}
    void tickAssets(){auto before=assets.revision;assets.tick();if(assets.revision==before)return;filterDirty=true;activeAsset=-1;placing=-1;for(size_t i=0;i<assets.items.size();i++){auto&asset=assets.items[i];if(asset.id==activeAssetId||(!activeAssetId.empty()&&asset.sourceAssetId==activeAssetId)){activeAsset=int(i);activeAssetId=asset.id;}if(asset.id==placingAssetId||(!placingAssetId.empty()&&asset.sourceAssetId==placingAssetId)){placing=int(i);placingAssetId=asset.id;}}if(placing<0)viewport.placing=false;}
    void select(uint32_t id,bool additive=false){if(!additive)viewport.selection.clear();auto&v=viewport.selection;auto it=std::find(v.begin(),v.end(),id);if(additive&&it!=v.end())v.erase(it);else if(it==v.end())v.push_back(id);}
    void duplicate(){if(viewport.selection.empty())return;doc.checkpoint("Duplicate selection");viewport.selection=doc.duplicate(viewport.selection);sync();toast("Duplicated selection");}
    void erase(){if(viewport.selection.empty())return;std::vector<uint32_t> deleting;for(auto id:viewport.selection)if(auto*e=doc.find(id))if(!boolValue(e,"editorLocked"))deleting.push_back(id);if(!doc.externalReferencers(deleting).empty()){toast("Other objects reference this selection. Select the whole assembly before deleting.");return;}doc.checkpoint("Delete selection");for(auto id:viewport.selection){auto*e=doc.find(id);if(e&&!boolValue(e,"editorLocked"))doc.remove(id);}viewport.selection.clear();sync();toast("Deleted selection");}
    void moveSelection(const float delta[3]){doc.checkpoint("Move selection");std::vector<EditorDocument::Transform> edits;for(auto id:viewport.selection){auto*e=doc.find(id);if(!e||boolValue(e,"editorLocked"))continue;float p[3];readVector(e,"position",p,3);for(int j=0;j<3;j++)p[j]+=delta[j];edits.push_back({id,{p,p+3},{},{}});}if(!doc.setTransforms(edits))toast(doc.error);sync();}
    void undo(){if(doc.undo()){sync();toast("Undo applied");}}
    void redo(){if(doc.redo()){sync();toast("Redo applied");}}
};
static App* activeApp=nullptr;
static void focusEditorUI(){if(activeApp){activeApp->viewport.setPlayerControl(false);activeApp->viewport.releaseMouse();}SetFocus(window);}
static bool overlayWheel(short delta){if(!activeApp||activeApp->placing<0)return false;activeApp->placementYaw+=delta>0?15.f:-15.f;return true;}

static void placeNativeViewport(App&a){RECT r;GetClientRect(window,&r);a.vpStart={0,0};a.vpSize={float(r.right),float(r.bottom)};a.viewport.setRect(0,0,r.right,r.bottom,a.viewport.ready());if(!worldWindowProc&&a.viewport.hwnd())worldWindowProc=reinterpret_cast<WNDPROC>(SetWindowLongPtrW(a.viewport.hwnd(),GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(worldInputProc)));}

static void beginPanel(const char*name,float x,float y,float w,float h){ImGui::SetNextWindowPos({x,y});ImGui::SetNextWindowSize({w,h});ImGui::Begin(name,nullptr,ImGuiWindowFlags_NoDecoration|ImGuiWindowFlags_NoMove|ImGuiWindowFlags_NoSavedSettings|ImGuiWindowFlags_NoBringToFrontOnFocus);}
static void heading(const char*name,const char*subtitle=nullptr){if(titleFont)ImGui::PushFont(titleFont);ImGui::TextUnformatted(name);if(titleFont)ImGui::PopFont();if(subtitle)ImGui::TextDisabled("%s",subtitle);ImGui::Spacing();}
static void setSelectedFlag(App&a,const char*key,bool value){a.doc.checkpoint(std::string(value?"Enable ":"Disable ")+key);for(auto id:a.viewport.selection)if(auto*e=a.doc.find(id))setBool(e,key,value);a.doc.changed();a.sync();}

static void loadPreferences(App&a){
    if(a.limitFrames)return;
    auto*p=cJSON_Parse(readFile(fs::path(a.doc.projectDir)/".sgpu/editor/preferences.json").c_str());if(!p)return;
    uiZoom=float(edNumber(p,"uiZoom",1));a.showHierarchy=boolValue(p,"showHierarchy",true);a.showInspector=boolValue(p,"showInspector",true);
    a.viewport.moveSnap=float(edNumber(p,"moveSnap",.25));a.viewport.flySpeed=float(edNumber(p,"flySpeed",12));a.viewport.snapping=boolValue(p,"snapping",true);a.viewport.selectAssembly=boolValue(p,"selectAssembly");
    a.savedYaw=float(edNumber(p,"yaw"));a.savedPitch=float(edNumber(p,"pitch"));a.hasSavedCamera=cJSON_IsArray(cJSON_GetObjectItemCaseSensitive(p,"camera"));readVector(p,"camera",a.savedCamera,3);cJSON_Delete(p);
}
static void savePreferences(App&a){
    if(a.limitFrames||!a.viewport.ready())return;
    auto*p=cJSON_CreateObject();cJSON_AddBoolToObject(p,"showHierarchy",a.showHierarchy);cJSON_AddBoolToObject(p,"showInspector",a.showInspector);cJSON_AddNumberToObject(p,"uiZoom",uiZoom);cJSON_AddNumberToObject(p,"hierarchyWidth",a.left);cJSON_AddNumberToObject(p,"inspectorWidth",a.right);cJSON_AddNumberToObject(p,"browserHeight",a.browser);
    cJSON_AddNumberToObject(p,"moveSnap",a.viewport.moveSnap);cJSON_AddNumberToObject(p,"flySpeed",a.viewport.flySpeed);cJSON_AddBoolToObject(p,"snapping",a.viewport.snapping);cJSON_AddBoolToObject(p,"selectAssembly",a.viewport.selectAssembly);
    float position[3],yaw,pitch;a.viewport.camera(position,yaw,pitch);cJSON_AddItemToObject(p,"camera",cJSON_CreateFloatArray(position,3));cJSON_AddNumberToObject(p,"yaw",yaw);cJSON_AddNumberToObject(p,"pitch",pitch);
    std::error_code ec;auto path=fs::path(a.doc.projectDir)/".sgpu/editor/preferences.json";fs::create_directories(path.parent_path(),ec);auto temp=path;temp+=".tmp";char*json=cJSON_Print(p);{std::ofstream file(temp);file<<json;}MoveFileExW(temp.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING);cJSON_free(json);cJSON_Delete(p);
}

static void openPalette(App&a){a.showAssets=!a.showAssets;if(a.showAssets){a.toolsVisible=true;a.viewport.setPlayerControl(false);a.viewport.releaseMouse();}}
static void toolbar(App&a,float w){
    bool captured=a.viewport.mode==EditorMode::Play&&a.viewport.playerControl();
    ImGui::SetNextWindowPos({ui(16),ui(12)},ImGuiCond_Always);
    float available=w-ui(32);ImGui::SetNextWindowSizeConstraints({ui(180),0},{available,ui(180)});
    ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding,{ui(16),ui(14)});
    ImGui::Begin("##command-strip",nullptr,ImGuiWindowFlags_NoDecoration|ImGuiWindowFlags_NoBackground|ImGuiWindowFlags_AlwaysAutoResize|ImGuiWindowFlags_NoSavedSettings|ImGuiWindowFlags_NoMove);skinWindow();
    auto next=[&](float width=30){if(ImGui::GetItemRectMax().x+ui(6)+ui(width)<ImGui::GetWindowPos().x+available-ui(16))ImGui::SameLine();};
    ImGui::AlignTextToFramePadding();ImGui::TextColored(teal,"A&GPU");next(66);
    if(a.viewport.mode==EditorMode::Play){
        if(skinTextButton("stop","Stop",{ui(66),ui(30)})){a.viewport.setMode(EditorMode::Edit);a.toolsVisible=true;}
        next();if(iconButton("pause",Icon::Pause,"Pause / resume simulation",a.viewport.paused))a.viewport.setPaused(!a.viewport.paused);
        next();if(iconButton("capture",Icon::Gamepad,"Control player / release cursor (Tab)",captured)){a.viewport.setPlayerControl(!captured);a.toolsVisible=captured;}
    }else if(skinTextButton("play","Play",{ui(66),ui(30)},true)){a.cancelPlacement();a.viewport.setMode(EditorMode::Play);a.viewport.setPlayerControl(true);a.toolsVisible=false;}
    if(a.toolsVisible){
        next();if(iconButton("save",Icon::Save,"Save (Ctrl+S)",a.doc.dirty))a.save();
        next();ImGui::BeginDisabled(a.doc.undoLabel().empty());if(iconButton("undo",Icon::Undo,"Undo (Ctrl+Z)"))a.undo();ImGui::EndDisabled();
        next();ImGui::BeginDisabled(a.doc.redoLabel().empty());if(iconButton("redo",Icon::Redo,"Redo (Ctrl+Y)"))a.redo();ImGui::EndDisabled();
        const Icon icons[]={Icon::Move,Icon::Rotate,Icon::Scale};const char*labels[]={"Move (W)","Rotate (E)","Scale (R)"};for(int i=0;i<3;i++){next();if(iconButton(labels[i],icons[i],labels[i],int(a.viewport.tool)==i))a.viewport.tool=EditorTool(i);}
        next();if(iconButton("snap",Icon::Snap,"Toggle grid snapping",a.viewport.snapping))a.viewport.snapping=!a.viewport.snapping;
        next();if(iconButton("focus",Icon::Focus,"Frame selection (F)"))a.viewport.focusSelection();
        next();if(iconButton("lighting",a.viewport.night?Icon::Moon:Icon::Sun,"Day / night",a.viewport.night))a.viewport.setNight(!a.viewport.night);
    }
    next(76);if(skinTextButton("assets","Assets",{ui(76),ui(30)},a.showAssets))openPalette(a);help("Asset palette (Q)");
    if(a.toolsVisible){
        next();if(iconButton("hierarchy",Icon::Hierarchy,"Scene hierarchy",a.showHierarchy))a.showHierarchy=!a.showHierarchy;
        next();if(iconButton("inspector",Icon::Inspector,"Inspector",a.showInspector))a.showInspector=!a.showInspector;
        next();if(iconButton("options",Icon::Settings,"Editor settings"))ImGui::OpenPopup("Editor settings");
    }
    next();if(iconButton("tools",Icon::Gamepad,"Show / hide authoring tools (Tab)",!a.toolsVisible)){a.toolsVisible=!a.toolsVisible;if(a.toolsVisible)a.viewport.setPlayerControl(false);}
    next();if(iconButton("fullscreen",Icon::Maximize,"Fullscreen (F11)",fullScreen))toggleFullScreen();
    if(ImGui::BeginPopup("Editor settings")){
        ImGui::TextDisabled("Interface");const float sizes[]={.8f,1.f,1.15f,1.3f};for(float v:sizes){std::string t=std::to_string(int(v*100))+"%";if(ImGui::MenuItem(t.c_str(),nullptr,std::abs(uiZoom-v)<.01f)){uiZoom=v;rebuildFonts=true;}}
        ImGui::Separator();ImGui::Checkbox("Local transform axes",&a.viewport.localAxes);ImGui::SetNextItemWidth(ui(100));ImGui::DragFloat("Move snap (m)",&a.viewport.moveSnap,.05f,.01f,10,"%.2f");ImGui::SetNextItemWidth(ui(100));ImGui::DragFloat("Rotate snap (deg)",&a.viewport.angleSnap,1,1,90,"%.0f");ImGui::Checkbox("Builder shortcuts during Play",&a.viewport.builderEnabled);
        if(ImGui::MenuItem("Reset panel layout")){a.layoutReset=true;a.showHierarchy=a.showInspector=true;ImGui::ClearIniSettings();}if(ImGui::MenuItem("Controls & help"))a.showHelp=true;ImGui::EndPopup();
    }
    a.toolbarBottom=ImGui::GetWindowPos().y+ImGui::GetCursorPosY()+ImGui::GetStyle().WindowPadding.y-ImGui::GetStyle().ItemSpacing.y;ImGui::End();ImGui::PopStyleVar();
}

#include "editor_panels.h"

static void sceneHUD(App&a,float w,float h){
    if(!a.viewport.ready()){
        ImGui::SetNextWindowPos({w*.5f,h*.5f},ImGuiCond_Always,{.5f,.5f});ImGui::SetNextWindowSize({std::min(ui(440),w-ui(30)),0});ImGui::Begin("Opening scene",nullptr,ImGuiWindowFlags_NoDecoration|ImGuiWindowFlags_AlwaysAutoResize|ImGuiWindowFlags_NoSavedSettings);heading(a.viewport.loading()?"Opening Palm Island":"Viewport unavailable");ImGui::TextWrapped("%s",a.viewport.loading()?a.viewport.status().c_str():a.viewport.error().c_str());ImGui::End();return;
    }
    if(a.viewport.playerControl()||a.placing>=0){auto*d=ImGui::GetBackgroundDrawList();ImVec2 c{w*.5f,h*.5f};d->AddCircle(c,ui(3),IM_COL32(255,255,255,220),12,ui(1));}
    std::string hint;if(a.placing>=0)hint="Click to place  |  Wheel rotate  |  Shift repeat  |  Esc cancel";else if(a.viewport.mode==EditorMode::Play)hint=a.viewport.playerControl()?"Tab tools  |  Q assets":"Tab control player  |  Q assets";
    if(!hint.empty()){ImGui::SetNextWindowPos({w*.5f,h-ui(16)},ImGuiCond_Always,{.5f,1});ImGui::SetNextWindowBgAlpha(.8f);ImGui::Begin("##context-hint",nullptr,ImGuiWindowFlags_NoDecoration|ImGuiWindowFlags_NoInputs|ImGuiWindowFlags_AlwaysAutoResize|ImGuiWindowFlags_NoSavedSettings);ImGui::TextDisabled("%s",hint.c_str());ImGui::End();}
    const std::string error=!a.doc.error.empty()?a.doc.error:a.viewport.error();
    if(!error.empty()||ImGui::GetTime()<a.noticeUntil||!a.doc.conflicts.empty()){
        ImGui::SetNextWindowPos({w*.5f,ui(14)},ImGuiCond_Always,{.5f,0});ImGui::SetNextWindowSizeConstraints({ui(200),0},{std::min(ui(520),w*.6f),ui(180)});ImGui::Begin("##notification",nullptr,ImGuiWindowFlags_NoDecoration|ImGuiWindowFlags_AlwaysAutoResize|ImGuiWindowFlags_NoSavedSettings);
        if(!a.doc.conflicts.empty()){if(ImGui::Button("Review scene conflicts"))a.showConflicts=true;}else ImGui::TextWrapped("%s",error.empty()?a.notice.c_str():error.c_str());ImGui::End();
    }
}

static void placementControls(App&a){
    bool left=(GetAsyncKeyState(VK_LBUTTON)&0x8000)!=0,pressed=left&&!a.keyPrevious[VK_LBUTTON],released=!left&&a.keyPrevious[VK_LBUTTON];a.keyPrevious[VK_LBUTTON]=left;
    if(a.placing<0||a.placing>=int(a.assets.items.size()))return;
    HWND foreground=GetForegroundWindow();if(foreground!=window&&!IsChild(window,foreground)){a.viewport.clearPreview();return;}
    POINT point;GetCursorPos(&point);ScreenToClient(window,&point);bool captured=a.viewport.playerControl();int x=captured?int(a.vpSize.x*.5f):point.x,y=captured?int(a.vpSize.y*.5f):point.y;
    bool inside=x>=0&&y>=0&&x<a.vpSize.x&&y<a.vpSize.y&&(captured||!cursorOverUI(point));
    if(inside&&a.viewport.ready()&&!a.modal){
        float hitPoint[3],normal[3];bool commit=(!a.dragPlacement&&pressed)||(a.dragPlacement&&released);bool hit=commit?a.viewport.surfaceAt(x,y,hitPoint,normal):a.viewport.surfaceAtAsync(x,y,hitPoint,normal);
        EditorPlacementPose pose;
        if(hit&&a.assets.calculateSurfacePose(size_t(a.placing),hitPoint,normal,pose,a.placementYaw,a.placementScale,a.offset,a.burial,EditorMountMode(a.surfaceMode),EditorMountAxis(a.mountingAxis))){
            auto&asset=a.assets.items[a.placing];a.viewport.previewAsset(asset.id,asset.partsJson,pose.position,pose.rotation,pose.scale,true);
            if(commit){auto placed=a.assets.placePose(a.doc,size_t(a.placing),pose,a.physics);if(placed.empty())a.toast(a.assets.error);else{a.viewport.selection=placed;a.sync();a.toast("Placed "+asset.name+" - Ctrl+Z to undo");}if(!(GetAsyncKeyState(VK_SHIFT)&0x8000)||a.dragPlacement)a.cancelPlacement();a.dragPlacement=false;}
        }else a.viewport.clearPreview();
    }else{a.viewport.clearPreview();if(a.dragPlacement&&released)a.cancelPlacement();}
}
static void shortcuts(App&a){
    bool down[256]{};for(int i:std::initializer_list<int>{'S','Z','Y','D','F','W','E','R','Q',VK_TAB,VK_SPACE,VK_DELETE,VK_ESCAPE,VK_F11})down[i]=a.key(i);
    HWND active=GetForegroundWindow();if(active!=window&&!IsChild(window,active))return;
    if(down[VK_F11])toggleFullScreen();
    if(ImGui::GetIO().WantTextInput)return;
    const bool builder=a.viewport.builderEnabled||a.viewport.mode!=EditorMode::Play;
    if(down[VK_ESCAPE]){if(a.placing>=0)a.cancelPlacement();else if(a.showAssets)a.showAssets=false;else{a.viewport.setPlayerControl(false);a.toolsVisible=true;}return;}
    if(a.modal)return;bool ctrl=(GetAsyncKeyState(VK_CONTROL)&0x8000)!=0;
    if(builder&&down[VK_TAB]){if(a.viewport.mode==EditorMode::Play){bool capture=!a.viewport.playerControl();a.showAssets=false;a.toolsVisible=!capture;a.viewport.setPlayerControl(capture);}else a.toolsVisible=!a.toolsVisible;}
    if(builder&&down['Q']&&!(GetAsyncKeyState(VK_RBUTTON)&0x8000)&&!ctrl)openPalette(a);
    if(down[VK_SPACE]&&(GetAsyncKeyState(VK_SHIFT)&0x8000)&&!a.viewport.playerControl())a.toolsVisible=!a.toolsVisible;
    if(a.viewport.playerControl())return;
    if(GetFocus()==a.viewport.hwnd())return;
    if(ctrl&&down['S'])a.save();if(ctrl&&down['Z']){if(GetAsyncKeyState(VK_SHIFT)&0x8000)a.redo();else a.undo();}if(ctrl&&down['Y'])a.redo();if(ctrl&&down['D'])a.duplicate();if(down[VK_DELETE])a.erase();if(down['F']&&!ctrl)a.viewport.focusSelection();
    if(!(GetAsyncKeyState(VK_RBUTTON)&0x8000)&&!ctrl){if(down['W'])a.viewport.tool=EditorTool::Move;if(down['E'])a.viewport.tool=EditorTool::Rotate;if(down['R'])a.viewport.tool=EditorTool::Scale;}
}
static void dialogs(App&a){
    if(a.showConflicts){ImGui::OpenPopup("Review source conflicts");a.showConflicts=false;a.viewport.releaseMouse();}
    ImGui::SetNextWindowSize({ui(620),ui(440)},ImGuiCond_Appearing);
    if(ImGui::BeginPopupModal("Review source conflicts",nullptr,ImGuiWindowFlags_NoResize)){
        heading("Keep your work safe","The generated island changed underneath these edits");
        ImGui::TextWrapped("These overrides could not be matched safely. Your other scene edits remain applied. Review the affected objects below before accepting the generated values.");
        ImGui::BeginChild("##conflicts",{0,-ui(105)},true);for(auto&conflict:a.doc.conflicts){ImGui::TextWrapped("%s",conflict.c_str());ImGui::Separator();}ImGui::EndChild();
        ImGui::TextWrapped("Accepting archives the original edit layer beside the project, keeps valid edits, and uses generated values for these conflicts. Save afterward to commit that decision.");
        if(pill("Accept generated values",true,{ui(220),ui(32)})){if(a.doc.resolveConflictsUseGenerated()){a.sync();a.toast("Conflict layer backed up. Review the scene and save when ready.");ImGui::CloseCurrentPopup();}else a.toast(a.doc.error);}ImGui::SameLine();if(pill("Keep reviewing",false,{ui(150),ui(32)}))ImGui::CloseCurrentPopup();ImGui::EndPopup();
    }
    if(a.showHelp){ImGui::OpenPopup("Controls");a.showHelp=false;}
    ImGui::SetNextWindowSize({ui(620),ui(580)},ImGuiCond_Appearing);
    if(ImGui::BeginPopupModal("Controls",nullptr,ImGuiWindowFlags_NoResize)){
        heading("Controls","A quick guide to A&GPU World Editor");
        if(ImGui::BeginTable("help-controls",2,ImGuiTableFlags_RowBg|ImGuiTableFlags_BordersInnerH)){const char*rows[][2]={{"RMB + WASD","Fly freely; Q/E down/up, Shift faster"},{"Mouse wheel","Flight speed / rotate placement preview"},{"Q","Open the asset palette"},{"Tab","Player control / editor tools"},{"F11","Fullscreen / windowed"},{"Alt + LMB","Orbit the selected object"},{"F","Frame the selection"},{"W / E / R","Move / rotate / scale handles"},{"Ctrl + click","Add or remove objects from selection"},{"Ctrl + D / Delete","Duplicate / delete selection"},{"Ctrl + Z / Ctrl + Y","Undo / redo authoring edits"},{"Ctrl + S","Save persistent scene changes"},{"Asset double-click","Choose an asset, then click a surface"},{"Shift while placing","Keep placing the same asset"},{"Escape","Cancel placement / release the mouse"}};for(auto&r:rows){ImGui::TableNextRow();ImGui::TableNextColumn();ImGui::TextColored(teal,"%s",r[0]);ImGui::TableNextColumn();ImGui::TextWrapped("%s",r[1]);}ImGui::EndTable();}
        ImGui::Spacing();ImGui::TextWrapped("Edit keeps objects where you place them. Walk previews the level at player height. Play runs the game in a temporary session; use Keep selected transforms only when you want to preserve a physics result.");ImGui::Spacing();ImGui::TextWrapped("Saving writes an authoring layer. Your changes survive procedural island rebuilds. Source conflicts are reported instead of silently deleting your work.");if(pill("Close",true,{-1,ui(36)}))ImGui::CloseCurrentPopup();ImGui::EndPopup();
    }
    if(closeRequested){a.viewport.releaseMouse();if(!a.doc.dirty)a.done=true;else ImGui::OpenPopup("Save your island changes?");closeRequested=false;}
    ImGui::SetNextWindowSize({ui(480),0},ImGuiCond_Appearing);
    if(ImGui::BeginPopupModal("Save your island changes?",nullptr,ImGuiWindowFlags_AlwaysAutoResize)){ImGui::TextWrapped("You have unsaved scene edits. Save them before closing, or discard this editing session.");ImGui::Spacing();if(pill("Save and close",true,{ui(140),ui(34)})){if(a.doc.save()){a.done=true;ImGui::CloseCurrentPopup();}else a.toast(a.doc.error);}ImGui::SameLine();if(pill("Discard",false,{ui(105),ui(34)})){a.done=true;ImGui::CloseCurrentPopup();}ImGui::SameLine();if(pill("Keep editing",false,{ui(120),ui(34)}))ImGui::CloseCurrentPopup();ImGui::EndPopup();}
}
// Read our own D3D target, then composite the Vulkan child. Independent of desktop occlusion.
static bool captureWindow(App&a,const std::string&path){
    ID3D11Texture2D*back=nullptr;if(FAILED(swapchain->GetBuffer(0,IID_PPV_ARGS(&back))))return false;
    D3D11_TEXTURE2D_DESC desc;back->GetDesc(&desc);desc.Usage=D3D11_USAGE_STAGING;desc.BindFlags=0;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;desc.MiscFlags=0;
    ID3D11Texture2D*copy=nullptr;if(FAILED(device->CreateTexture2D(&desc,nullptr,&copy))){back->Release();return false;}context->CopyResource(copy,back);back->Release();
    D3D11_MAPPED_SUBRESOURCE mapped{};if(FAILED(context->Map(copy,0,D3D11_MAP_READ,0,&mapped))){copy->Release();return false;}
    std::vector<unsigned char> pixels(size_t(desc.Width)*desc.Height*4);for(UINT y=0;y<desc.Height;y++)memcpy(pixels.data()+size_t(y)*desc.Width*4,(unsigned char*)mapped.pData+size_t(y)*mapped.RowPitch,desc.Width*4);context->Unmap(copy,0);copy->Release();
    bool ok=true;std::error_code ec;auto parent=fs::path(path).parent_path();if(!parent.empty())fs::create_directories(parent,ec);
    if(a.viewport.ready()){std::string childPath=a.viewportScreenshotPath.empty()?path+".viewport.tmp.png":a.viewportScreenshotPath;
        auto childParent=fs::path(childPath).parent_path();if(!childParent.empty())fs::create_directories(childParent,ec);ok=a.viewport.screenshot(childPath);
        int sw=0,sh=0,n=0;auto*child=ok?stbi_load(childPath.c_str(),&sw,&sh,&n,4):nullptr;
        if(child){for(UINT y=0;y<desc.Height;y++)for(UINT x=0;x<desc.Width;x++){auto*dst=pixels.data()+(size_t(y)*desc.Width+x)*4;auto*bg=child+(size_t(y*sh/desc.Height)*sw+x*sw/desc.Width)*4;float alpha=dst[3]/255.f;for(int k=0;k<3;k++)dst[k]=static_cast<unsigned char>(std::min(255.f,dst[k]+bg[k]*(1-alpha)));dst[3]=255;}stbi_image_free(child);}else ok=false;
        if(a.viewportScreenshotPath.empty())fs::remove(childPath,ec);
    }
    return stbi_write_png(path.c_str(),int(desc.Width),int(desc.Height),4,pixels.data(),int(desc.Width)*4)!=0&&ok;
}
static void automatedActions(App&a){
    if(!a.automation)return;
    for(auto*item=a.automation->child;item;item=item->next){
        if(int(edNumber(item,"frame"))!=a.readyFrames)continue;
        std::string action=edString(item,"action");
        if(action=="select")a.select(uint32_t(edNumber(item,"id")),boolValue(item,"additive"));
        else if(action=="select_asset"){a.viewport.selection.clear();auto*entities=cJSON_GetObjectItemCaseSensitive(a.doc.scene,"entities");for(auto*e=entities?entities->child:nullptr;e;e=e->next)if(std::string(edString(e,"editorAsset"))==edString(item,"asset"))a.viewport.selection.push_back(entityId(e));}
        else if(action=="translate"){float d[3];readVector(item,"delta",d,3);a.moveSelection(d);}
        else if(action=="duplicate")a.duplicate();
        else if(action=="delete")a.erase();
        else if(action=="undo")a.undo();
        else if(action=="redo")a.redo();
        else if(action=="save")a.save();
        else if(action=="focus")a.viewport.focusSelection();
        else if(action=="night")a.viewport.setNight(boolValue(item,"value"));
        else if(action=="mode"){std::string v=edString(item,"value");a.viewport.setMode(v=="play"?EditorMode::Play:v=="walk"?EditorMode::Walk:EditorMode::Edit);}
        else if(action=="player_control")a.viewport.setPlayerControl(boolValue(item,"value"));
        else if(action=="fullscreen"){if(fullScreen!=boolValue(item,"value"))toggleFullScreen();}
        else if(action=="tools")a.toolsVisible=boolValue(item,"value");
        else if(action=="palette"){if(a.showAssets!=boolValue(item,"value"))openPalette(a);}
        else if(action=="help")a.showHelp=true;
        else if(action=="search_assets"){snprintf(a.assetSearch,sizeof a.assetSearch,"%s",edString(item,"query"));}
        else if(action=="place"||action=="place_surface"||action=="preview_surface"){
            std::string id=edString(item,"asset");
            for(size_t i=0;i<a.assets.items.size();i++)if(a.assets.items[i].id==id){
                float p[3],normal[3];readVector(item,"position",p,3);readVector(item,"normal",normal,3);
                float yaw=float(edNumber(item,"yaw")),scale=float(edNumber(item,"scale",1)),burial=float(edNumber(item,"burial"));
                int physics=int(edNumber(item,"physics",1));
                if(action=="place")a.viewport.selection=a.assets.place(a.doc,i,p,yaw,scale,burial,physics);
                else{EditorPlacementPose pose;if(a.assets.calculateSurfacePose(i,p,normal,pose,yaw,scale,float(edNumber(item,"gap",.003)),burial,EditorMountMode(int(edNumber(item,"mountMode"))),EditorMountAxis(int(edNumber(item,"frontAxis"))))){
                    if(action=="preview_surface"){auto&asset=a.assets.items[i];a.viewport.previewAsset(asset.id,asset.partsJson,pose.position,pose.rotation,pose.scale,true);}
                    else a.viewport.selection=a.assets.placePose(a.doc,i,pose,physics);
                }}
                if(action!="preview_surface")a.sync();break;
            }
        }
        else if(action=="clear_preview")a.viewport.clearPreview();
        else if(action=="camera"){float p[3];readVector(item,"position",p,3);a.viewport.setCamera(p,float(edNumber(item,"yaw")),float(edNumber(item,"pitch")));}
    }
}

static void writeReport(App&a,bool screenshotOk){if(a.reportPath.empty())return;auto*r=cJSON_CreateObject();cJSON_AddBoolToObject(r,"ok",a.viewport.ready()&&a.viewport.validationErrors()==0&&a.doc.error.empty()&&screenshotOk);cJSON_AddNumberToObject(r,"frames",a.readyFrames);cJSON_AddNumberToObject(r,"runtimeFrames",double(a.viewport.frames()));cJSON_AddNumberToObject(r,"uiScale",uiScale);cJSON_AddNumberToObject(r,"dpiScale",dpiScale);cJSON_AddBoolToObject(r,"screenshotOk",screenshotOk);cJSON_AddBoolToObject(r,"night",a.viewport.night);cJSON_AddStringToObject(r,"mode",a.viewport.mode==EditorMode::Play?"play":a.viewport.mode==EditorMode::Walk?"walk":"edit");cJSON_AddStringToObject(r,"status",a.viewport.status().c_str());cJSON_AddStringToObject(r,"assetError",a.assets.error.c_str());cJSON_AddNumberToObject(r,"validationErrors",a.viewport.validationErrors());cJSON_AddNumberToObject(r,"entityCount",cJSON_GetArraySize(cJSON_GetObjectItemCaseSensitive(a.doc.scene,"entities")));cJSON_AddNumberToObject(r,"assetCount",double(a.assets.items.size()));cJSON_AddNumberToObject(r,"revision",double(a.doc.revision));cJSON_AddBoolToObject(r,"dirty",a.doc.dirty);cJSON_AddStringToObject(r,"project",a.doc.projectPath.c_str());cJSON_AddStringToObject(r,"layer",a.doc.layerPath.c_str());cJSON_AddStringToObject(r,"runtimeError",a.viewport.error().c_str());cJSON_AddStringToObject(r,"documentError",a.doc.error.c_str());cJSON_AddNumberToObject(r,"conflicts",double(a.doc.conflicts.size()));double readySeconds=std::max(.001,ImGui::GetTime()-a.readySince);cJSON_AddNumberToObject(r,"readySeconds",readySeconds);cJSON_AddNumberToObject(r,"uiFps",a.readyFrames/readySeconds);cJSON_AddNumberToObject(r,"uiWorkMilliseconds",a.uiWorkSeconds*1000/std::max(1,a.readyFrames));cJSON_AddNumberToObject(r,"presentMilliseconds",a.presentSeconds*1000/std::max(1,a.readyFrames));cJSON_AddNumberToObject(r,"gpuMilliseconds",a.viewport.gpuMilliseconds());cJSON_AddNumberToObject(r,"completedRenders",double(a.viewport.renderedFrames()));cJSON_AddNumberToObject(r,"runtimeFps",a.viewport.renderedFrames()/readySeconds);cJSON_AddNumberToObject(r,"renderWorkMilliseconds",a.viewport.renderSeconds()*1000/std::max(uint64_t(1),a.viewport.renderedFrames()));cJSON_AddNumberToObject(r,"frameMilliseconds",a.viewport.frameMilliseconds());cJSON_AddNumberToObject(r,"maxFrameMilliseconds",a.viewport.maxFrameMilliseconds());cJSON_AddBoolToObject(r,"paused",a.viewport.paused);cJSON_AddBoolToObject(r,"fullscreen",fullScreen);cJSON_AddBoolToObject(r,"playerControl",a.viewport.playerControl());cJSON_AddBoolToObject(r,"toolsVisible",a.toolsVisible);cJSON_AddBoolToObject(r,"paletteVisible",a.showAssets);RECT client{};GetClientRect(window,&client);float clientSize[]={float(client.right),float(client.bottom)};cJSON_AddItemToObject(r,"clientSize",cJSON_CreateFloatArray(clientSize,2));float worldRect[]={a.vpStart.x,a.vpStart.y,a.vpSize.x,a.vpSize.y};cJSON_AddItemToObject(r,"worldRect",cJSON_CreateFloatArray(worldRect,4));auto*panels=cJSON_AddArrayToObject(r,"panels");for(auto*w:ImGui::GetCurrentContext()->Windows)if(w->Active&&!w->Hidden&&!(w->Flags&ImGuiWindowFlags_ChildWindow)){auto*p=cJSON_CreateObject();cJSON_AddStringToObject(p,"name",w->Name);float rect[]={w->Pos.x,w->Pos.y,w->Size.x,w->Size.y};cJSON_AddItemToObject(p,"rect",cJSON_CreateFloatArray(rect,4));cJSON_AddItemToArray(panels,p);}auto*selection=cJSON_AddArrayToObject(r,"selection");for(auto id:a.viewport.selection)cJSON_AddItemToArray(selection,cJSON_CreateNumber(id));auto*selected=cJSON_AddArrayToObject(r,"selectedEntities");for(auto id:a.viewport.selection)if(auto*e=a.doc.find(id))cJSON_AddItemToArray(selected,cJSON_Duplicate(e,true));auto*conflicts=cJSON_AddArrayToObject(r,"conflictDetails");for(auto&conflict:a.doc.conflicts)cJSON_AddItemToArray(conflicts,cJSON_CreateString(conflict.c_str()));float camera[3],yaw,pitch;a.viewport.camera(camera,yaw,pitch);cJSON_AddItemToObject(r,"camera",cJSON_CreateFloatArray(camera,3));cJSON_AddNumberToObject(r,"yaw",yaw);cJSON_AddNumberToObject(r,"pitch",pitch);char*text=cJSON_Print(r);if(!fs::path(a.reportPath).parent_path().empty())fs::create_directories(fs::path(a.reportPath).parent_path());std::ofstream(a.reportPath)<<text<<'\n';cJSON_free(text);cJSON_Delete(r);}

int main(int argc,char**argv){
    // Match the supported Palm Island launcher even when starting the executable directly.
    auto defaultEnvironment=[](const char*key,const char*value){if(!std::getenv(key)){_putenv_s(key,value);SetEnvironmentVariableA(key,value);}};
    if(fs::exists("C:/w/gsc-skin/gsc.exe"))defaultEnvironment("SGPU_GSC","C:/w/gsc-skin/gsc.exe");
    defaultEnvironment("SGPU_KERNEL_INDIRECT","1");
    defaultEnvironment("SGPU_COMPILE_O_BUDGET_MS","0");
    // Vulkan creates its surface on a worker thread: thread-only DPI awareness
    // would virtualize that surface to half size on a 200% display.
    using SetProcessDpiContext=BOOL(WINAPI*)(HANDLE);
    auto setProcessDpi=reinterpret_cast<SetProcessDpiContext>(GetProcAddress(GetModuleHandleW(L"user32.dll"),"SetProcessDpiAwarenessContext"));
    if(setProcessDpi)setProcessDpi(reinterpret_cast<HANDLE>(-4));
    ImGui_ImplWin32_EnableDpiAwareness();std::string project,repo,screenshot,viewportScreenshot,report,automation;int frames=0,width=1600,height=1000;bool validation=false;
    for(int i=1;i<argc;i++){std::string s=argv[i];auto arg=[&](){return i+1<argc?std::string(argv[++i]):std::string();};if(s=="--project")project=arg();else if(s=="--repo")repo=arg();else if(s=="--screenshot")screenshot=arg();else if(s=="--viewport-screenshot")viewportScreenshot=arg();else if(s=="--report")report=arg();else if(s=="--automation")automation=arg();else if(s=="--frames")frames=std::stoi(arg());else if(s=="--width")width=std::stoi(arg());else if(s=="--height")height=std::stoi(arg());else if(s=="--validation")validation=true;else if(s=="--smoke-test"){frames=120;validation=true;}else if(s[0]!='-')project=s;}
    if(repo.empty()){wchar_t exe[MAX_PATH];GetModuleFileNameW(nullptr,exe,MAX_PATH);fs::path p=fs::path(exe).parent_path();for(int i=0;i<7;i++,p=p.parent_path())if(fs::exists(p/"include/sgpu.h")){repo=p.string();break;}}if(repo.empty())repo=fs::current_path().string();if(project.empty())project=(fs::path(repo)/"examples/palm-island/project.json").string();
    if(!frames){RECT work{};SystemParametersInfoW(SPI_GETWORKAREA,0,&work,0);float dpi=GetDpiForSystem()/96.f;width=std::min(int(width*dpi),int((work.right-work.left)*.95f));height=std::min(int(height*dpi),int((work.bottom-work.top)*.95f));}
    WNDCLASSEXW wc{sizeof(WNDCLASSEXW),CS_CLASSDC,windowProc,0,0,GetModuleHandleW(nullptr),nullptr,LoadCursor(nullptr,IDC_ARROW),nullptr,nullptr,L"SgpuWorldEditor",nullptr};RegisterClassExW(&wc);RECT desired{0,0,width,height};AdjustWindowRect(&desired,WS_OVERLAPPEDWINDOW,FALSE);window=CreateWindowExW(WS_EX_NOREDIRECTIONBITMAP,wc.lpszClassName,L"A&GPU World Editor - Palm Island",WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN,CW_USEDEFAULT,CW_USEDEFAULT,desired.right-desired.left,desired.bottom-desired.top,nullptr,nullptr,wc.hInstance,nullptr);if(!createDevice(window)){MessageBoxA(nullptr,"Could not create the editor interface device.","A&GPU Editor",MB_ICONERROR);return 1;}
    if(frames)SetWindowTextW(window,L"A&GPU Editor - Automated check (closes when finished)");
    BOOL dark=TRUE;DwmSetWindowAttribute(window,20,&dark,sizeof dark);ShowWindow(window,frames?SW_SHOWDEFAULT:SW_MAXIMIZE);UpdateWindow(window);IMGUI_CHECKVERSION();ImGui::CreateContext();dpiScale=GetDpiForWindow(window)/96.f;ImGui::GetIO().IniFilename=nullptr;theme(repo);ImGui_ImplWin32_Init(window);ImGui_ImplDX11_Init(device,context);
    int result=0;
    {
        App a;activeApp=&a;a.repo=repo;initEditorSkin(a.textures,repo);a.limitFrames=frames;a.screenshotPath=screenshot;a.viewportScreenshotPath=viewportScreenshot;a.reportPath=report;if(!automation.empty())a.automation=cJSON_Parse(readFile(automation).c_str());
        if(!a.doc.load(project)){MessageBoxA(window,a.doc.error.c_str(),"Could not open project",MB_ICONERROR);result=1;}else{
            a.projectTitle=fs::path(a.doc.projectDir).filename()=="palm-island"?"PALM ISLAND":fs::path(a.doc.projectDir).filename().string();a.assets.load(a.doc.projectDir,repo);loadPreferences(a);if(!a.limitFrames){a.layoutPath=(fs::path(a.doc.projectDir)/".sgpu/editor/overlay-layout.ini").string();ImGui::GetIO().IniFilename=a.layoutPath.c_str();ImGui::LoadIniSettingsFromDisk(a.layoutPath.c_str());}rebuildFonts=true;a.viewport.init(window,a.doc,repo,validation);auto previous=std::chrono::steady_clock::now(),began=previous;
            while(!a.done){MSG msg;while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);if(msg.message==WM_QUIT)a.done=true;}if(a.done)break;auto now=std::chrono::steady_clock::now();double dt=std::chrono::duration<double>(now-previous).count();previous=now;a.tickAssets();a.viewport.tick(dt);
                if(IsIconic(window)){Sleep(20);continue;}
                if(rebuildFonts){ImGui_ImplDX11_InvalidateDeviceObjects();theme(a.repo);rebuildFonts=false;}
                ImGui_ImplDX11_NewFrame();ImGui_ImplWin32_NewFrame();ImGui::NewFrame();auto display=ImGui::GetIO().DisplaySize;float w=display.x,h=display.y;
                a.modal=ImGui::IsPopupOpen(nullptr,ImGuiPopupFlags_AnyPopupId|ImGuiPopupFlags_AnyPopupLevel);
                toolbar(a,w);sceneHUD(a,w,h);
                if(a.toolsVisible){if(a.showHierarchy)hierarchyPanel(a,h);if(a.showInspector)inspectorPanel(a,w,h);}
                if(a.showAssets)browserPanel(a,w,h);
                dialogs(a);a.layoutReset=false;a.modal=ImGui::IsPopupOpen(nullptr,ImGuiPopupFlags_AnyPopupId|ImGuiPopupFlags_AnyPopupLevel);
                updateUIHitRegions();placeNativeViewport(a);shortcuts(a);placementControls(a);
                if(a.viewport.ready()){if(!a.prefsRestored){if(a.hasSavedCamera)a.viewport.setCamera(a.savedCamera,a.savedYaw,a.savedPitch);a.prefsRestored=true;}if(!a.readyFrames)a.readySince=ImGui::GetTime();automatedActions(a);a.readyFrames++;if(ImGui::GetTime()>a.nextPrefsSave){savePreferences(a);a.nextPrefsSave=ImGui::GetTime()+30;}}ImGui::Render();const float clear[4]={0,0,0,0};context->OMSetRenderTargets(1,&target,nullptr);context->ClearRenderTargetView(target,clear);ImGui_ImplDX11_RenderDrawData(ImGui::GetDrawData());if(a.limitFrames&&a.readyFrames>=a.limitFrames&&!a.screenshotPath.empty()){if(!captureWindow(a,a.screenshotPath))result=1;}auto beforePresent=std::chrono::steady_clock::now();swapchain->Present(1,0);auto afterPresent=std::chrono::steady_clock::now();if(a.viewport.ready()){a.uiWorkSeconds+=std::chrono::duration<double>(beforePresent-now).count();a.presentSeconds+=std::chrono::duration<double>(afterPresent-beforePresent).count();}
                // Composition presents may return immediately even with SyncInterval=1.
                // Bound CPU UI production so it cannot flood the GPU/worker queue.
                double uiFrameSeconds=std::chrono::duration<double>(afterPresent-now).count();if(uiFrameSeconds<1.0/60.0)Sleep(DWORD((1.0/60.0-uiFrameSeconds)*1000));
                if(a.limitFrames&&!a.viewport.loading()&&!a.viewport.ready()&&!a.viewport.error().empty()){result=1;break;}if(a.limitFrames&&a.readyFrames>=a.limitFrames)break;if(a.limitFrames&&std::chrono::duration<double>(now-began).count()>900){a.toast("Editor startup timed out");result=1;break;}
            }
            bool shot=result==0;if(!a.limitFrames&&!a.screenshotPath.empty())shot=captureWindow(a,a.screenshotPath);if(!a.viewportScreenshotPath.empty()&&a.screenshotPath.empty()){auto parent=fs::path(a.viewportScreenshotPath).parent_path();if(!parent.empty())fs::create_directories(parent);shot=a.viewport.screenshot(a.viewportScreenshotPath)&&shot;}savePreferences(a);if(!a.limitFrames&&!a.layoutPath.empty())ImGui::SaveIniSettingsToDisk(a.layoutPath.c_str());writeReport(a,shot);if(!a.viewport.ready()||a.viewport.validationErrors()||!shot)result=1;if(worldWindowProc&&a.viewport.hwnd()){SetWindowLongPtrW(a.viewport.hwnd(),GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(worldWindowProc));worldWindowProc=nullptr;}a.viewport.shutdown();a.assets.shutdown();
        }cJSON_Delete(a.automation);activeApp=nullptr;ImGui::GetIO().IniFilename=nullptr;
    }
    ImGui_ImplDX11_Shutdown();ImGui_ImplWin32_Shutdown();ImGui::DestroyContext();destroyTarget();if(compositionVisual)compositionVisual->Release();if(compositionTarget)compositionTarget->Release();if(composition)composition->Release();if(swapchain)swapchain->Release();if(context)context->Release();if(device)device->Release();DestroyWindow(window);UnregisterClassW(wc.lpszClassName,wc.hInstance);return result;
}
