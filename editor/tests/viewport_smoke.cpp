#include "editor_viewport.h"
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <chrono>
#include <cmath>
#include <map>

static bool frames(EditorViewport& viewport, int count){
    if(viewport.paused){for(int i=0;i<count;i++){viewport.tick(1.0/60.0);viewport.runtimeScene();Sleep(5);}viewport.tick(0);viewport.runtimeScene();return viewport.error().empty();}
    auto start=std::chrono::steady_clock::now();uint64_t last=viewport.frames();int advanced=0;
    while(advanced<count){viewport.tick(1.0/60.0);Sleep(5);auto now=viewport.frames();if(now!=last){last=now;++advanced;}if(std::chrono::steady_clock::now()-start>std::chrono::seconds(120))return false;}
    return true;
}
static std::map<std::string,std::filesystem::file_time_type> shaderCache(const std::filesystem::path& root){
    std::map<std::string,std::filesystem::file_time_type> result;
    if(std::filesystem::exists(root))for(const auto& entry:std::filesystem::recursive_directory_iterator(root))if(entry.is_regular_file()&&entry.path().extension()==".spv")result[entry.path().string()]=entry.last_write_time();
    return result;
}
static cJSON* component(cJSON* entity,const char* type){cJSON*c=nullptr;cJSON_ArrayForEach(c,cJSON_GetObjectItemCaseSensitive(entity,"components"))if(std::string(edString(c,"type"))==type)return c;return nullptr;}
static std::vector<float> runtimePosition(EditorViewport& viewport,uint32_t id){auto*root=cJSON_Parse(viewport.runtimeScene().c_str());std::vector<float>result;cJSON*e=nullptr;cJSON_ArrayForEach(e,cJSON_GetObjectItemCaseSensitive(root,"entities"))if((uint32_t)edNumber(e,"id")==id){auto*p=cJSON_GetObjectItemCaseSensitive(e,"position");for(int i=0;i<3;i++)result.push_back((float)cJSON_GetArrayItem(p,i)->valuedouble);}cJSON_Delete(root);return result;}
static void fixedFrames(EditorViewport&viewport,int count){for(int i=0;i<count;i++){viewport.tick(1.0/60);viewport.runtimeScene();}viewport.tick(0);viewport.runtimeScene();}
static bool markerVisibilityChecks(EditorViewport&viewport,EditorDocument&doc){
    auto baseline=doc.serialize();float previousCamera[3],previousYaw,previousPitch;viewport.camera(previousCamera,previousYaw,previousPitch);
    viewport.setMode(EditorMode::Edit);viewport.selection.clear();doc.checkpoint("Marker occlusion fixture");
    uint32_t wall=doc.add(cJSON_Parse(R"({"name":"Marker occlusion wall","mesh":"editor_input_probe","position":[700,50,700],"scale":[2,2,0.1],"body":{"type":"static","shape":"box","size":[2,2,2]}})"));
    auto marker=[&](const char*name,float z){auto*e=cJSON_CreateObject();cJSON_AddStringToObject(e,"name",name);float p[]={700,50,z};cJSON_AddItemToObject(e,"position",cJSON_CreateFloatArray(p,3));return doc.add(e);};
    uint32_t front=marker("Marker in front",704),behind=marker("Marker behind",696),behindParent=marker("Marker behind parent wall",696),endpoint=marker("Marker endpoint tolerance",700),mount=marker("Marker parent mounting lip",699.93f),noMount=marker("Marker separate behind lip",699.93f);
    std::vector<EditorMarkerCandidate> candidates{{front,{700,50,704},0},{behind,{700,50,696},0},{behindParent,{700,50,696},wall},{endpoint,{700,50,700},0},{mount,{700,50,699.93f},wall},{noMount,{700,50,699.93f},0}};
    float camera[]={700,50,710};viewport.setCamera(camera,0,0);viewport.syncDocument();fixedFrames(viewport,2);auto authored=doc.serialize();
    auto contains=[](const auto&ids,uint32_t id){return std::find(ids.begin(),ids.end(),id)!=ids.end();};
    auto waitFor=[&](uint32_t id){auto until=std::chrono::steady_clock::now()+std::chrono::seconds(5);std::vector<uint32_t> ids;do{fixedFrames(viewport,1);Sleep(20);ids=viewport.visibleMarkerIdsAsync(candidates);if(contains(ids,id))break;}while(std::chrono::steady_clock::now()<until);return ids;};
    bool initialHidden=viewport.visibleMarkerIdsAsync(candidates).empty();auto visible=waitFor(front);
    bool wallOcclusion=contains(visible,front)&&!contains(visible,behind)&&!contains(visible,behindParent);
    bool tolerance=contains(visible,endpoint)&&contains(visible,mount)&&!contains(visible,noMount);
    bool readOnly=doc.serialize()==authored;
    camera[0]+=.5f;viewport.setCamera(camera,0,0);bool cameraInvalidated=viewport.visibleMarkerIdsAsync(candidates).empty();visible=waitFor(front);cameraInvalidated=cameraInvalidated&&contains(visible,front);
    // A moved marker cannot inherit the visibility of its former position even
    // before the next batch; the document deliberately stays unchanged here.
    auto movedCandidate=candidates;movedCandidate[0].position[2]=696;bool positionInvalidated=!contains(viewport.visibleMarkerIdsAsync(movedCandidate),front);
    doc.changed();bool revisionInvalidated=viewport.visibleMarkerIdsAsync(candidates).empty();visible=waitFor(front);revisionInvalidated=revisionInvalidated&&contains(visible,front);
    doc.checkpoint("Move marker occluder");float movedWall[]={706,50,700};doc.setTransform(wall,movedWall,nullptr,nullptr);
    bool geometryInvalidated=viewport.visibleMarkerIdsAsync(candidates).empty();visible=waitFor(behind);bool movedOccluder=geometryInvalidated&&contains(visible,behind)&&contains(visible,behindParent)&&contains(visible,noMount);
    doc.undo();viewport.syncDocument();visible=waitFor(front);bool undoOccludes=contains(visible,front)&&!contains(visible,behind);
    doc.undo();viewport.syncDocument();viewport.setCamera(previousCamera,previousYaw,previousPitch);fixedFrames(viewport,2);bool restored=doc.serialize()==baseline;
    std::cout<<"marker_occlusion_initial_hidden="<<initialHidden<<" wall="<<wallOcclusion<<" endpoint_parent="<<tolerance<<" readonly="<<readOnly<<" camera_invalidated="<<cameraInvalidated<<" marker_invalidated="<<positionInvalidated<<" revision_invalidated="<<revisionInvalidated<<" moved_occluder="<<movedOccluder<<" undo="<<undoOccludes<<" restored="<<restored<<std::endl;
    return initialHidden&&wallOcclusion&&tolerance&&readOnly&&cameraInvalidated&&positionInvalidated&&revisionInvalidated&&movedOccluder&&undoOccludes&&restored;
}
static bool buildControllerChecks(EditorViewport&viewport,EditorDocument&doc){
    bool okay=true;auto original=doc.serialize();doc.checkpoint("Editor controller fixture");
    auto box=[&](const char*name,float x,float y,float z,float sx,float sy,float sz){auto*e=cJSON_Parse(R"({"mesh":"editor_input_probe","body":{"type":"static","shape":"box","size":[2,2,2]}})");cJSON_AddStringToObject(e,"name",name);float p[]={x,y,z},s[]={sx,sy,sz};cJSON_AddItemToObject(e,"position",cJSON_CreateFloatArray(p,3));cJSON_AddItemToObject(e,"scale",cJSON_CreateFloatArray(s,3));return doc.add(e);};
    box("Controller floor",600,-.1f,600,10,.1f,10);box("Controller step one",600,.1f,598.6f,1,.1f,.4f);box("Controller step two",600,.2f,597.8f,1,.2f,.4f);box("Controller step three",600,.3f,596.6f,1,.3f,.8f);
    uint32_t door=box("Controller closed door",604,1.5f,598,1.5f,1.5f,.05f);box("Controller low ceiling",608,2.4f,600,1,.1f,1);
    auto authored=doc.serialize();viewport.selection.clear();viewport.syncDocument();viewport.setMode(EditorMode::Build);float camera[]={600,1.62f,600};viewport.setCamera(camera,0,0);viewport.setNavigation(EditorNavigation::Walk);viewport.setPlayerControl(true);EditorControllerInput input;input.forward=1;viewport.setControllerInput(input);fixedFrames(viewport,45);float p[3],yaw,pitch;viewport.camera(p,yaw,pitch);bool stairs=p[2]<597&&p[1]>2.15f&&p[1]<2.3f;okay=okay&&stairs;std::cout<<"build_gpu_stairs="<<stairs<<" camera="<<p[0]<<","<<p[1]<<","<<p[2]<<std::endl;
    viewport.setControllerInput({});fixedFrames(viewport,2);auto idleQueries=viewport.controllerQueryBatches();fixedFrames(viewport,60);bool idleBudget=viewport.controllerQueryBatches()==idleQueries;okay=okay&&idleBudget;std::cout<<"build_idle_zero_queries="<<idleBudget<<std::endl;viewport.setControllerInput(input);camera[0]=604;viewport.setCamera(camera,0,0);fixedFrames(viewport,60);viewport.camera(p,yaw,pitch);bool blocked=p[2]>598.3f&&p[2]<598.6f;okay=okay&&blocked;std::cout<<"build_gpu_door_collision="<<blocked<<" z="<<p[2]<<std::endl;
    camera[0]=608;viewport.setCamera(camera,0,0);viewport.setControllerInput({});fixedFrames(viewport,2);input={};input.jump=true;viewport.setControllerInput(input);float peak=0;for(int i=0;i<45;i++){fixedFrames(viewport,1);viewport.camera(p,yaw,pitch);peak=std::max(peak,p[1]);}bool ceiling=peak>1.7f&&peak<2.16f&&viewport.controllerGrounded();okay=okay&&ceiling;std::cout<<"build_gpu_jump_ceiling="<<ceiling<<" peak="<<peak<<std::endl;
    for(UINT key:{UINT(VK_F1),UINT('E'),UINT('R'),UINT('V'),UINT('L')}){SendMessageW(viewport.hwnd(),WM_KEYDOWN,key,0);SendMessageW(viewport.hwnd(),WM_KEYUP,key,0);}SendMessageW(viewport.hwnd(),WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(0,0));SendMessageW(viewport.hwnd(),WM_LBUTTONUP,0,MAKELPARAM(0,0));fixedFrames(viewport,2);bool isolated=viewport.mode==EditorMode::Build&&doc.serialize()==authored;okay=okay&&isolated;std::cout<<"build_gameplay_keys_isolated="<<isolated<<std::endl;
    viewport.setNavigation(EditorNavigation::Fly);input={};input.vertical=1;viewport.setControllerInput(input);fixedFrames(viewport,20);viewport.camera(p,yaw,pitch);bool flew=p[1]>4.5f;okay=okay&&flew;std::cout<<"build_gpu_fly="<<flew<<std::endl;
    viewport.setControllerInput({});camera[0]=604;viewport.setCamera(camera,0,0);fixedFrames(viewport,3);viewport.setPlayerControl(false);auto documentBefore=doc.serialize();viewport.previewTransforms({{door,{607,1.5f,598},{},{}}});fixedFrames(viewport,3);uint32_t hit=0;float normal[3],point[3];bool colliderStayed=viewport.surfaceAt(480,300,point,normal,&hit)&&hit==door;auto preview=runtimePosition(viewport,door);bool transient=doc.serialize()==documentBefore&&preview.size()==3&&std::abs(preview[0]-607)<.001&&colliderStayed;okay=okay&&transient;std::cout<<"move_preview_transient_body_unchanged="<<transient<<std::endl;
    viewport.clearTransformPreview();fixedFrames(viewport,2);auto cancelled=runtimePosition(viewport,door);bool cancel=cancelled.size()==3&&std::abs(cancelled[0]-604)<.001;okay=okay&&cancel;std::cout<<"move_preview_cancel="<<cancel<<std::endl;
    doc.checkpoint("Commit contextual move");float moved[]={607,1.5f,598};doc.setTransform(door,moved,nullptr,nullptr);viewport.clearTransformPreview();viewport.syncDocument();fixedFrames(viewport,3);hit=0;viewport.surfaceAt(480,300,point,normal,&hit);bool committed=hit!=door;okay=okay&&committed;std::cout<<"move_commit_updates_collider="<<committed<<std::endl;doc.undo();viewport.syncDocument();fixedFrames(viewport,2);
    viewport.setMode(EditorMode::Edit);fixedFrames(viewport,3);doc.undo();viewport.syncDocument();fixedFrames(viewport,2);okay=okay&&doc.serialize()==original;return okay;
}
int main(int argc,char**argv){
    if(argc<4){std::cerr<<"viewport-smoke PROJECT REPO OUTPUT\n";return 2;}
    std::filesystem::create_directories(argv[3]);EditorDocument doc;if(!doc.load(argv[1])){std::cerr<<doc.error;return 2;}
    auto original=doc.serialize();EditorViewport viewport;
    bool input=argc>4&&std::string(argv[4])=="--input";HWND parent=nullptr;
    if(input){parent=CreateWindowExW(0,L"STATIC",L"Editor viewport test",WS_OVERLAPPEDWINDOW,0,0,960,600,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);viewport.init(parent,doc,argv[2],true);viewport.setRect(0,0,960,600,false);auto start=std::chrono::steady_clock::now();while(viewport.loading()){MSG msg;while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}Sleep(10);if(std::chrono::steady_clock::now()-start>std::chrono::seconds(180))return 3;}}
    else if(!viewport.initHeadless(doc,argv[2],960,600)){std::cerr<<viewport.error();return 3;}
    if(!viewport.ready()){std::cerr<<viewport.error();return 3;}
    if(input){ShowWindow(parent,SW_SHOWNORMAL);SetForegroundWindow(parent);viewport.setRect(0,0,960,600,true);if(GetAncestor(GetForegroundWindow(),GA_ROOT)!=parent){std::cerr<<"Input test needs foreground focus; no pointer capture attempted";return 3;}}
    bool okay=frames(viewport,12);std::cout<<"day frames="<<viewport.frames()<<" gpu_ms="<<viewport.gpuMilliseconds()<<" error="<<viewport.error()<<std::endl;
    okay=viewport.screenshot((std::filesystem::path(argv[3])/"day.png").string())&&okay;
    auto cacheBefore=shaderCache(std::filesystem::path(doc.projectDir)/".sgpu/spirv");
    viewport.setNight(true);okay=frames(viewport,6)&&okay;
    okay=viewport.screenshot((std::filesystem::path(argv[3])/"night.png").string())&&okay;
    uint32_t testId=0; cJSON* entity=nullptr;
    cJSON_ArrayForEach(entity,cJSON_GetObjectItemCaseSensitive(doc.scene,"entities"))if(component(entity,"SyntyLamp")){testId=(uint32_t)edNumber(entity,"id");break;}
    if(testId){doc.checkpoint("Smoke move lamp");auto*p=cJSON_GetObjectItemCaseSensitive(doc.find(testId),"position");float position[3]{};for(int i=0;i<3;i++)position[i]=(float)cJSON_GetArrayItem(p,i)->valuedouble;position[0]+=.75f;doc.setTransform(testId,position,nullptr,nullptr);viewport.selection={testId};viewport.syncDocument();okay=frames(viewport,4)&&okay;auto* runtime=cJSON_Parse(viewport.runtimeScene().c_str());bool matched=false;cJSON*e=nullptr;cJSON_ArrayForEach(e,cJSON_GetObjectItemCaseSensitive(runtime,"entities"))if((uint32_t)edNumber(e,"id")==testId){auto*rp=cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(e,"position"),0);matched=rp&&std::abs(rp->valuedouble-position[0])<.001;}okay=okay&&matched;cJSON_Delete(runtime);std::cout<<"live_transform="<<matched<<std::endl;doc.undo();viewport.syncDocument();}
    doc.checkpoint("Live authoring physics probe");
    cJSON_AddItemToArray(cJSON_GetObjectItemCaseSensitive(doc.scene,"meshes"),cJSON_Parse(R"({"name":"editor_live_probe","primitive":"box","size":[2,2,2]})"));
    uint32_t fallingId=doc.add(cJSON_Parse(R"({"name":"Live authoring falling probe","mesh":"editor_live_probe","position":[400,80,400],"body":{"type":"dynamic","shape":"box","size":[2,2,2],"mass":1}})"));
    viewport.syncDocument();frames(viewport,3);
    float camera[3]={65,32,60};viewport.setCamera(camera,-29,-20);viewport.setMode(EditorMode::Play);okay=frames(viewport,12)&&okay;
    auto* runtime=cJSON_Parse(viewport.runtimeScene().c_str());bool spawn=false;cJSON*e=nullptr;cJSON_ArrayForEach(e,cJSON_GetObjectItemCaseSensitive(runtime,"entities"))if(auto*c=component(e,"FlatWalker")){auto*p=cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(c,"Start"),0);spawn=p&&std::abs(p->valuedouble-camera[0])<.001;}
    cJSON_Delete(runtime);okay=okay&&spawn;std::cout<<"play_spawn="<<spawn<<" error="<<viewport.error()<<std::endl;
    okay=viewport.screenshot((std::filesystem::path(argv[3])/"play.png").string())&&okay;
    if(input){float start[3],yaw,pitch;viewport.camera(start,yaw,pitch);viewport.setPlayerControl(true);float capturedYaw=yaw,capturedPitch=pitch;frames(viewport,3);float capturedPosition[3];viewport.camera(capturedPosition,yaw,pitch);bool warpIgnored=std::abs(yaw-capturedYaw)<.01f&&std::abs(pitch-capturedPitch)<.01f;okay=okay&&warpIgnored;std::cout<<"capture_keeps_view="<<warpIgnored<<std::endl;SendMessageW(viewport.hwnd(),WM_KEYDOWN,'W',0);frames(viewport,12);SendMessageW(viewport.hwnd(),WM_KEYUP,'W',0);frames(viewport,3);float moved[3];viewport.camera(moved,yaw,pitch);bool walked=std::hypot(moved[0]-start[0],moved[2]-start[2])>.02f;SendMessageW(viewport.hwnd(),WM_KEYDOWN,VK_ESCAPE,0);bool stayed=viewport.mode==EditorMode::Play;viewport.setPlayerControl(false);okay=okay&&walked&&stayed&&!viewport.playerControl();std::cout<<"real_player_controls="<<walked<<" escape_does_not_stop="<<stayed<<std::endl;}
    viewport.setPaused(true);frames(viewport,4);
    auto fallingBefore=runtimePosition(viewport,fallingId);float beforeCamera[3],beforeYaw,beforePitch;viewport.camera(beforeCamera,beforeYaw,beforePitch);
    bool realCamera=std::abs(beforeCamera[1]-camera[1])>.001f;okay=okay&&realCamera;std::cout<<"actual_player_camera="<<realCamera<<" y="<<beforeCamera[1]<<std::endl;
    doc.checkpoint("Place while playing");
    uint32_t placedId=doc.add(cJSON_Parse(R"({"name":"Live placement probe","mesh":"editor_live_probe","position":[0,0,0],"body":{"type":"static","shape":"box","size":[2,2,2]}})"));
    float radians=3.141592654f/180,probePosition[3]={beforeCamera[0]+4*std::sin(beforeYaw*radians)*std::cos(beforePitch*radians),beforeCamera[1]+4*std::sin(beforePitch*radians),beforeCamera[2]-4*std::cos(beforeYaw*radians)*std::cos(beforePitch*radians)};
    doc.setTransform(placedId,probePosition,nullptr,nullptr);viewport.syncDocument();frames(viewport,5);
    float afterCamera[3],afterYaw,afterPitch;viewport.camera(afterCamera,afterYaw,afterPitch);
    bool preserved=runtimePosition(viewport,fallingId)==fallingBefore;for(int k=0;k<3;k++)preserved=preserved&&std::abs(beforeCamera[k]-afterCamera[k])<.001f;
    float surface[3],normal[3];uint32_t hit=0;bool liveCollider=viewport.surfaceAt(480,300,surface,normal,&hit)&&hit==placedId;
    okay=okay&&preserved&&liveCollider;std::cout<<"play_place_preserves_state="<<preserved<<" live_collider="<<liveCollider<<std::endl;
    doc.checkpoint("Delete while playing");doc.remove(placedId);viewport.syncDocument();frames(viewport,4);hit=0;viewport.surfaceAt(480,300,surface,normal,&hit);
    bool removed=hit!=placedId&&runtimePosition(viewport,fallingId)==fallingBefore;okay=okay&&removed;std::cout<<"play_delete_preserves_state="<<removed<<std::endl;
    doc.undo();viewport.syncDocument();frames(viewport,4);hit=0;bool restored=viewport.surfaceAt(480,300,surface,normal,&hit)&&hit==placedId&&runtimePosition(viewport,fallingId)==fallingBefore;
    okay=okay&&restored;std::cout<<"play_undo_restores_collider="<<restored<<std::endl;
    doc.undo();viewport.syncDocument();frames(viewport,3);
    viewport.setPaused(false);frames(viewport,10);auto fallingAfter=runtimePosition(viewport,fallingId);bool continued=fallingAfter.size()==3&&fallingBefore.size()==3&&fallingAfter[1]<fallingBefore[1]-.01f;
    okay=okay&&continued;std::cout<<"unrelated_body_continues="<<continued<<std::endl;
    viewport.setMode(EditorMode::Edit);okay=frames(viewport,8)&&okay;doc.undo();viewport.syncDocument();frames(viewport,3);okay=okay&&doc.serialize()==original;
    okay=viewport.screenshot((std::filesystem::path(argv[3])/"stopped.png").string())&&okay;
    if(input){
        auto inputBaseline=doc.serialize();doc.checkpoint("Create isolated interaction probe");
        cJSON_AddItemToArray(cJSON_GetObjectItemCaseSensitive(doc.scene,"meshes"),cJSON_Parse(R"({"name":"editor_input_probe","primitive":"box","size":[2,2,2]})"));
        uint32_t id=doc.add(cJSON_Parse(R"({"name":"Editor interaction test probe","mesh":"editor_input_probe","position":[400,50,400],"body":{"type":"static","shape":"box","size":[2,2,2]}})"));
        float pos[3]={400,50,410};viewport.setCamera(pos,0,0);viewport.selection.clear();viewport.setNight(false);viewport.syncDocument();okay=frames(viewport,8)&&okay;
        HWND child=viewport.hwnd();auto mouse=[child](UINT msg,int x,int y){SendMessageW(child,msg,msg==WM_LBUTTONUP?0:MK_LBUTTON,MAKELPARAM(x,y));};
        std::string previewGlb;cJSON*mesh=nullptr;cJSON_ArrayForEach(mesh,cJSON_GetObjectItemCaseSensitive(doc.scene,"meshes"))if(std::string(edString(mesh,"name")).find("chair")!=std::string::npos&&*edString(mesh,"gltf")){previewGlb=edString(mesh,"gltf");break;}
        if(!previewGlb.empty()){auto*parts=cJSON_CreateArray();auto*part=cJSON_CreateObject();cJSON_AddStringToObject(part,"glb",previewGlb.c_str());cJSON_AddItemToArray(parts,part);char*text=cJSON_PrintUnformatted(parts);float ghost[3]={400,50,405},q[4]={0,0,0,1},scale[3]={1,1,1};auto before=doc.serialize();viewport.previewAsset("test-chair",text,ghost,q,scale);cJSON_free(text);cJSON_Delete(parts);frames(viewport,4);viewport.screenshot((std::filesystem::path(argv[3])/"model-preview.png").string());bool clean=doc.serialize()==before&&viewport.runtimeScene().find("editor_asset_preview")==std::string::npos;okay=okay&&clean;std::cout<<"model_preview_transient="<<clean<<std::endl;}
        mouse(WM_LBUTTONDOWN,480,300);mouse(WM_LBUTTONUP,480,300);
        bool picked=viewport.selection.size()==1&&viewport.selection[0]==id;okay=okay&&picked;std::cout<<"pixel_pick="<<picked<<std::endl;
        float hit[3],normal[3];uint32_t hitId=0;bool collided=viewport.surfaceAt(480,300,hit,normal,&hitId)&&hitId==id;okay=okay&&collided;std::cout<<"authored_collider="<<collided<<std::endl;
        viewport.clearPreview();frames(viewport,2);
        for(auto tool:{EditorTool::Move,EditorTool::Rotate,EditorTool::Scale}){
            viewport.selection={id};viewport.tool=tool;frames(viewport,3);auto before=doc.serialize();
            mouse(WM_LBUTTONDOWN,532,300);mouse(WM_MOUSEMOVE,600,300);mouse(WM_LBUTTONUP,600,300);
            bool changed=doc.serialize()!=before;okay=okay&&changed;std::cout<<"gizmo_"<<(int)tool<<"="<<changed<<std::endl;
            if(tool==EditorTool::Move){viewport.syncDocument();frames(viewport,3);uint32_t movedHit=0;viewport.surfaceAt(480,300,hit,normal,&movedHit);bool updated=movedHit!=id;okay=okay&&updated;std::cout<<"moved_collider="<<updated<<std::endl;}
            if(changed)doc.undo();viewport.syncDocument();frames(viewport,3);
        }

        viewport.setNavigation(EditorNavigation::Fly);viewport.setMode(EditorMode::Build);viewport.setCamera(pos,0,0);viewport.buildGizmos=true;viewport.placing=false;viewport.setPlayerControl(false);frames(viewport,8);
        viewport.selection={id};auto buildBaseline=doc.serialize();
        mouse(WM_LBUTTONDOWN,100,100);mouse(WM_LBUTTONUP,100,100);
        bool stable=viewport.selection==std::vector<uint32_t>{id}&&doc.serialize()==buildBaseline;okay=okay&&stable;std::cout<<"build_gizmo_missed_handle_stable_selection="<<stable<<std::endl;
        viewport.tool=EditorTool::Scale;SendMessageW(child,WM_KEYDOWN,'W',0);SendMessageW(child,WM_KEYDOWN,VK_DELETE,0);bool safeKeys=viewport.tool==EditorTool::Scale&&doc.serialize()==buildBaseline;okay=okay&&safeKeys;std::cout<<"build_gizmo_host_keys_isolated="<<safeKeys<<std::endl;
        for(auto tool:{EditorTool::Move,EditorTool::Rotate,EditorTool::Scale}){
            viewport.selection={id};viewport.tool=tool;frames(viewport,3);auto before=doc.serialize();
            mouse(WM_LBUTTONDOWN,532,300);bool captured=GetCapture()==child;SendMessageW(child,WM_RBUTTONDOWN,MK_RBUTTON,MAKELPARAM(532,300));SendMessageW(child,WM_RBUTTONUP,0,MAKELPARAM(532,300));bool retained=GetCapture()==child&&!viewport.playerControl();mouse(WM_MOUSEMOVE,600,300);mouse(WM_LBUTTONUP,600,300);
            bool changed=doc.serialize()!=before;bool released=GetCapture()!=child;bool stable=viewport.selection==std::vector<uint32_t>{id};okay=okay&&changed&&captured&&retained&&released&&stable;std::cout<<"build_gizmo_"<<(int)tool<<"="<<changed<<" captured="<<captured<<" retained="<<retained<<" released="<<released<<" stable="<<stable<<std::endl;
            if(changed)doc.undo();viewport.syncDocument();frames(viewport,3);
        }
        // A preview must change on sub-snap mouse movements before mouse-up,
        // without touching document history, colliders, or serializing the island.
        auto runtimeTransform=[&](){auto*j=cJSON_Parse(viewport.runtimeScene().c_str());std::string result;for(auto*e=cJSON_GetObjectItemCaseSensitive(j,"entities")->child;e;e=e->next)if((uint32_t)edNumber(e,"id")==id){for(const char*field:{"position","rotation","scale"}){char*t=cJSON_PrintUnformatted(cJSON_GetObjectItemCaseSensitive(e,field));if(t){result+=t;cJSON_free(t);}}break;}cJSON_Delete(j);return result;};
        for(auto tool:{EditorTool::Move,EditorTool::Rotate,EditorTool::Scale}){
            viewport.tool=tool;frames(viewport,3);auto before=doc.serialize(),runtimeBefore=runtimeTransform();auto revision=doc.revision;
            mouse(WM_LBUTTONDOWN,480,300);mouse(WM_MOUSEMOVE,482,301);frames(viewport,3);
            bool first=viewport.gizmoDragging()&&doc.revision==revision&&runtimeTransform()!=runtimeBefore;auto firstPreview=runtimeTransform();
            mouse(WM_MOUSEMOVE,484,302);frames(viewport,3);bool second=doc.revision==revision&&runtimeTransform()!=firstPreview;
            viewport.screenshot((std::filesystem::path(argv[3])/("center-preview-"+std::to_string((int)tool)+".png")).string());
            mouse(WM_LBUTTONUP,484,302);frames(viewport,3);bool once=doc.revision==revision+1;doc.undo();viewport.syncDocument();frames(viewport,3);bool undone=doc.serialize()==before;
            okay=okay&&first&&second&&once&&undone;std::cout<<"continuous_center_"<<(int)tool<<"="<<first<<" next="<<second<<" one_commit="<<once<<" undo="<<undone<<std::endl;
        }
        viewport.tool=EditorTool::Move;frames(viewport,3);auto cancelBefore=doc.serialize(),cancelRuntime=runtimeTransform();
        mouse(WM_LBUTTONDOWN,480,300);auto dragStart=std::chrono::steady_clock::now();for(int i=1;i<=500;i++)mouse(WM_MOUSEMOVE,480+i%100,300+i%30);double dragMs=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-dragStart).count();frames(viewport,3);
        bool transient=doc.serialize()==cancelBefore&&runtimeTransform()!=cancelRuntime;bool cancelled=viewport.cancelGizmoDrag();frames(viewport,3);bool restored=doc.serialize()==cancelBefore&&runtimeTransform()==cancelRuntime;
        okay=okay&&transient&&cancelled&&restored;std::cout<<"drag_burst_preview="<<transient<<" cancel="<<restored<<" input_500_events_ms="<<dragMs<<std::endl;
        viewport.buildGizmos=false;viewport.tool=EditorTool::Move;frames(viewport,3);auto disabledBefore=doc.serialize();mouse(WM_LBUTTONDOWN,532,300);mouse(WM_MOUSEMOVE,600,300);mouse(WM_LBUTTONUP,600,300);bool disabled=doc.serialize()==disabledBefore;okay=okay&&disabled;std::cout<<"build_gizmo_opt_in="<<disabled<<std::endl;
        viewport.setMode(EditorMode::Edit);viewport.setNavigation(EditorNavigation::Walk);viewport.setCamera(pos,0,0);frames(viewport,4);
        doc.checkpoint("Moving simulation selection");cJSON_ReplaceItemInObjectCaseSensitive(doc.find(id),"body",cJSON_Parse(R"({"type":"dynamic","shape":"box","size":[2,2,2],"mass":1,"velocity":[3,0,0],"angular_velocity":[0,0.7,0]})"));doc.changed();viewport.syncDocument();viewport.setCamera(pos,0,0);viewport.setMode(EditorMode::Play);frames(viewport,30);viewport.setPaused(true);frames(viewport,5);auto simulated=runtimePosition(viewport,id);viewport.selection={id};viewport.tool=EditorTool::Move;frames(viewport,6);
        float cp[3],cy,ct;viewport.camera(cp,cy,ct);float distance=std::sqrt(std::pow(simulated[0]-cp[0],2)+std::pow(simulated[1]-cp[1],2)+std::pow(simulated[2]-cp[2],2));float gizmoLength=std::max(.35f,distance*.12f);float handle[3]={simulated[0]+gizmoLength*.85f,simulated[1],simulated[2]},screenX=0,screenY=0;bool projected=viewport.worldToScreen(handle,screenX,screenY);okay=okay&&projected;int hx=int(screenX),hy=int(screenY);
        auto beforeSelect=doc.serialize();mouse(WM_LBUTTONDOWN,hx,hy);mouse(WM_LBUTTONUP,hx,hy);bool passive=doc.serialize()==beforeSelect;okay=okay&&passive;std::cout<<"live_gizmo_selection_not_authored="<<passive<<std::endl;
        mouse(WM_LBUTTONDOWN,hx,hy);mouse(WM_MOUSEMOVE,hx+70,hy);mouse(WM_LBUTTONUP,hx+70,hy);auto*authoredPosition=cJSON_GetObjectItemCaseSensitive(doc.find(id),"position");bool liveDrag=std::abs(cJSON_GetArrayItem(authoredPosition,1)->valuedouble-simulated[1])<.001&&std::abs(cJSON_GetArrayItem(authoredPosition,0)->valuedouble-simulated[0])>.25;
        okay=okay&&liveDrag;std::cout<<"dynamic_gizmo_uses_live_pose="<<liveDrag<<" runtime_x="<<simulated[0]<<" authored_x="<<cJSON_GetArrayItem(authoredPosition,0)->valuedouble<<" runtime_y="<<simulated[1]<<" authored_y="<<cJSON_GetArrayItem(authoredPosition,1)->valuedouble<<std::endl;
        if(doc.serialize()!=beforeSelect)doc.undo();viewport.syncDocument();frames(viewport,3);viewport.setMode(EditorMode::Edit);frames(viewport,5);doc.undo();viewport.syncDocument();frames(viewport,4);
        doc.checkpoint("Add reference guard probe");auto*ref=cJSON_Parse(R"({"name":"Reference guard probe","components":[{"type":"PalmProp","Root":0}]})");auto*root=cJSON_GetObjectItemCaseSensitive(cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(ref,"components"),0),"Root");cJSON_SetNumberValue(root,id);doc.add(ref);viewport.selection={id};auto guardedBefore=doc.serialize();SendMessageW(child,WM_KEYDOWN,VK_DELETE,0);bool guarded=doc.serialize()==guardedBefore;okay=okay&&guarded;std::cout<<"referenced_delete="<<guarded<<std::endl;doc.undo();
        cJSON_AddBoolToObject(doc.find(id),"editorLocked",true);doc.changed();SendMessageW(child,WM_KEYDOWN,VK_DELETE,0);bool locked=doc.find(id)!=nullptr;okay=okay&&locked;std::cout<<"locked_delete="<<locked<<std::endl;
        okay=markerVisibilityChecks(viewport,doc)&&okay;
        okay=buildControllerChecks(viewport,doc)&&okay;
        while(doc.serialize()!=inputBaseline&&doc.undo()){}okay=okay&&doc.serialize()==inputBaseline;viewport.selection.clear();viewport.syncDocument();frames(viewport,3);
    }
    bool noCompile=shaderCache(std::filesystem::path(doc.projectDir)/".sgpu/spirv")==cacheBefore;okay=okay&&noCompile;std::cout<<"ordinary_edits_no_compile="<<noCompile<<std::endl;
    auto errors=viewport.validationErrors();okay=okay&&errors==0&&viewport.error().empty();
    std::ofstream report(std::filesystem::path(argv[3])/"report.json");report<<"{\"passed\":"<<(okay?"true":"false")<<",\"validationErrors\":"<<errors<<",\"noShaderCompilation\":"<<(noCompile?"true":"false")<<",\"playSpawn\":"<<(spawn?"true":"false")<<",\"documentRestored\":"<<(doc.serialize()==original?"true":"false")<<"}";
    std::cout<<"passed="<<okay<<" validation="<<errors<<" error="<<viewport.error()<<std::endl;viewport.shutdown();if(parent)DestroyWindow(parent);return okay?0:1;
}
