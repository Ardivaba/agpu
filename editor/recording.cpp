#include "recording.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <vector>

namespace {
using Clock=std::chrono::steady_clock;
void closeHandle(HANDLE& handle){if(handle&&handle!=INVALID_HANDLE_VALUE)CloseHandle(handle);handle=nullptr;}
std::wstring wide(const std::string& value){
    int count=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,value.c_str(),int(value.size()),nullptr,0);
    if(count<=0)return {};std::wstring result(size_t(count),L'\0');
    MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,value.c_str(),int(value.size()),result.data(),count);return result;
}
// Windows command-line quoting. No shell interprets filenames or arguments.
std::wstring quote(const std::wstring& value){
    std::wstring result=L"\"";size_t slashes=0;
    for(wchar_t c:value){if(c==L'\\'){++slashes;continue;}if(c==L'\"'){result.append(slashes*2+1,L'\\');result+=c;}else{result.append(slashes,L'\\');result+=c;}slashes=0;}
    result.append(slashes*2,L'\\');result+=L'\"';return result;
}
std::string tail(const std::filesystem::path& path){
    std::ifstream file(path,std::ios::binary);if(!file)return {};
    file.seekg(0,std::ios::end);auto size=file.tellg();file.seekg(std::max(std::streamoff(0),std::streamoff(size)-4096));
    return {std::istreambuf_iterator<char>(file),{}};
}
}

struct EditorRecording::Impl {
    EditorRecordingStatus state;
    HWND window=nullptr;
    HANDLE process=nullptr,job=nullptr,input=nullptr,progress=nullptr;
    std::filesystem::path executable,temporary,logFile;
    EditorRecordingPreset preset=EditorRecordingPreset::Compact;
    int width=0,height=0;
    int encoderStage=0; // NVENC, Media Foundation hardware, then libx264.
    bool stopping=false;
    std::string pendingProgress;
    Clock::time_point began{},stopBegan{};
    void close(){closeHandle(input);closeHandle(progress);closeHandle(process);closeHandle(job);}
    void fail(const std::string& message){state.recording=false;state.finalizing=false;state.error=message;state.message="Recording failed";}
    void parseProgress(){
        if(!progress)return;DWORD available=0;
        while(PeekNamedPipe(progress,nullptr,0,nullptr,&available,nullptr)&&available){
            char data[4096];DWORD count=0;if(!ReadFile(progress,data,std::min(DWORD(sizeof data),available),&count,nullptr)||!count)break;
            pendingProgress.append(data,count);size_t end;
            while((end=pendingProgress.find('\n'))!=std::string::npos){
                std::string line=pendingProgress.substr(0,end);pendingProgress.erase(0,end+1);
                auto equal=line.find('=');if(equal==std::string::npos)continue;
                const auto key=line.substr(0,equal),value=line.substr(equal+1);
                try{if(key=="frame")state.frames=std::stoull(value);else if(key=="out_time_us")state.seconds=std::max(0.,std::stod(value)/1000000.);else if(key=="total_size"&&value!="N/A")state.bytes=std::stoull(value);}catch(...){}
            }
            if(pendingProgress.size()>16384)pendingProgress.clear();
        }
        if(state.frames&&!stopping)state.message="Recording UI + game · video only";
    }
    bool launch(){
        const bool software=encoderStage==2,mediaFoundation=encoderStage==1;
        const bool high=preset==EditorRecordingPreset::High;const int fps=high?60:30;
        const std::string rate=high?"12M":"6M",maximum=high?"16M":"8M",buffer=high?"32M":"16M";
        std::string source="gfxcapture=hwnd="+std::to_string(reinterpret_cast<uintptr_t>(window))+":capture_cursor=1:capture_border=0:display_border=0:max_framerate="+std::to_string(fps)+":width="+std::to_string(width)+":height="+std::to_string(height)+":resize_mode=scale_aspect:dup_frames=1";
        source+=software?",hwdownload,format=bgra,format=yuv420p":mediaFoundation?",hwdownload,format=bgra,format=nv12":"";
        source+=",fps="+std::to_string(fps)+"[recorded]";
        std::vector<std::string> args={"-hide_banner","-loglevel","warning","-nostats","-stats_period","0.5","-y","-filter_complex",source,"-map","[recorded]","-an"};
        if(software)args.insert(args.end(),{"-c:v","libx264","-preset","veryfast","-crf",high?"21":"23","-threads","4","-pix_fmt","yuv420p"});
        else if(mediaFoundation)args.insert(args.end(),{"-c:v","h264_mf","-hw_encoding","1","-rate_control","cbr","-b:v",rate});
        else args.insert(args.end(),{"-c:v","h264_nvenc","-preset","p4","-tune","hq","-rc","vbr","-cq",high?"21":"23","-b:v",rate,"-rgb_mode","yuv420"});
        args.insert(args.end(),{"-maxrate:v",maximum,"-bufsize:v",buffer,"-profile:v",mediaFoundation?"100":"high","-g",std::to_string(fps*2),"-fps_mode","cfr",
            "-movflags","+frag_keyframe+empty_moov+default_base_moof","-progress","pipe:1",temporary.u8string()});
        std::wstring command=quote(executable.wstring());for(const auto&arg:args){command+=L' ';command+=quote(wide(arg));}
        SECURITY_ATTRIBUTES sa{sizeof sa,nullptr,TRUE};HANDLE childInput=nullptr,childOutput=nullptr,childLog=nullptr;
        auto cleanup=[&]{closeHandle(childInput);closeHandle(childOutput);closeHandle(childLog);};
        if(!CreatePipe(&childInput,&input,&sa,0)||!CreatePipe(&progress,&childOutput,&sa,0)){
            cleanup();close();fail("Cannot create recorder pipes.");return false;
        }
        SetHandleInformation(input,HANDLE_FLAG_INHERIT,0);SetHandleInformation(progress,HANDLE_FLAG_INHERIT,0);
        childLog=CreateFileW(logFile.c_str(),GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_WRITE,&sa,encoderStage?OPEN_ALWAYS:CREATE_ALWAYS,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(childLog==INVALID_HANDLE_VALUE){childLog=nullptr;cleanup();close();fail("Cannot create recorder log.");return false;}
        if(encoderStage)SetFilePointer(childLog,0,nullptr,FILE_END);
        job=CreateJobObjectW(nullptr,nullptr);
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if(!job||!SetInformationJobObject(job,JobObjectExtendedLimitInformation,&limits,sizeof limits)){cleanup();close();fail("Cannot create recorder process job.");return false;}
        SIZE_T attributeBytes=0;InitializeProcThreadAttributeList(nullptr,1,0,&attributeBytes);
        std::vector<unsigned char> attributeStorage(attributeBytes);
        STARTUPINFOEXW startup{};startup.StartupInfo.cb=sizeof startup;startup.StartupInfo.dwFlags=STARTF_USESTDHANDLES|STARTF_USESHOWWINDOW;
        startup.StartupInfo.wShowWindow=SW_HIDE;startup.StartupInfo.hStdInput=childInput;startup.StartupInfo.hStdOutput=childOutput;startup.StartupInfo.hStdError=childLog;
        startup.lpAttributeList=reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attributeStorage.data());
        if(!InitializeProcThreadAttributeList(startup.lpAttributeList,1,0,&attributeBytes)){cleanup();close();fail("Cannot initialize recorder handle inheritance.");return false;}
        HANDLE inherited[]={childInput,childOutput,childLog};
        bool attributes=UpdateProcThreadAttribute(startup.lpAttributeList,0,PROC_THREAD_ATTRIBUTE_HANDLE_LIST,inherited,sizeof inherited,nullptr,nullptr)!=FALSE;
        PROCESS_INFORMATION child{};
        const bool created=attributes&&CreateProcessW(executable.c_str(),command.data(),nullptr,nullptr,TRUE,
            CREATE_NO_WINDOW|CREATE_SUSPENDED|EXTENDED_STARTUPINFO_PRESENT,nullptr,nullptr,&startup.StartupInfo,&child);
        const DWORD launchError=GetLastError();DeleteProcThreadAttributeList(startup.lpAttributeList);cleanup();
        if(!created){close();fail("Cannot start FFmpeg (Windows error "+std::to_string(launchError)+").");return false;}
        process=child.hProcess;
        if(!AssignProcessToJobObject(job,process)){TerminateProcess(process,1);WaitForSingleObject(process,1000);CloseHandle(child.hThread);close();fail("Cannot contain recorder process in its cleanup job.");return false;}
        ResumeThread(child.hThread);CloseHandle(child.hThread);
        began=Clock::now();pendingProgress.clear();state.recording=true;state.finalizing=false;
        state.encoder=software?"H.264 (CPU fallback)":mediaFoundation?"H.264 (Media Foundation hardware)":"H.264 (NVIDIA NVENC)";
        state.message=software?"Starting CPU recording · video only":"Starting hardware window capture · video only";
        return true;
    }
    void finish(DWORD code){
        parseProgress();close();state.recording=false;state.finalizing=false;
        if(code!=0){fail("FFmpeg exited with code "+std::to_string(code)+". "+tail(logFile));return;}
        std::error_code ec;const auto bytes=std::filesystem::file_size(temporary,ec);
        if(ec||bytes<1024||state.frames==0){fail("No video frames were captured. "+tail(logFile));return;}
        const auto destination=std::filesystem::u8path(state.outputFile);
        // Do not overwrite an existing recording, including a file created by
        // another process while this recording was running.
        if(!MoveFileExW(temporary.c_str(),destination.c_str(),MOVEFILE_WRITE_THROUGH)){fail("Cannot finalize recording (Windows error "+std::to_string(GetLastError())+"). Partial recording: "+temporary.u8string());return;}
        state.bytes=bytes;state.message="Saved UI + game recording · video only";state.error.clear();
    }
};

EditorRecording::EditorRecording():impl(std::make_unique<Impl>()){}
EditorRecording::~EditorRecording(){
    stop();
    // Only application shutdown waits; normal Stop is polled without blocking.
    if(impl->process){DWORD wait=WaitForSingleObject(impl->process,15000);if(wait==WAIT_TIMEOUT)TerminateJobObject(impl->job,1);tick();}
    impl->close();
}
bool EditorRecording::start(HWND window,const std::string&repo,const std::string&outputFile,EditorRecordingPreset preset){
    if(impl->process)return false;
    impl->state={};impl->window=window;impl->preset=preset;impl->encoderStage=0;impl->stopping=false;
    impl->state.outputFile=outputFile;
    if(!IsWindow(window)){impl->fail("The editor window is unavailable.");return false;}
    impl->executable=std::filesystem::u8path(repo)/".toolchain/ffmpeg/bin/ffmpeg.exe";
    if(!std::filesystem::exists(impl->executable)){impl->fail("The bundled FFmpeg recorder is missing.");return false;}
    auto destination=std::filesystem::u8path(outputFile);std::error_code ec;
    if(outputFile.empty()||destination.extension()!=L".mp4"){impl->fail("Choose an .mp4 recording filename.");return false;}
    if(std::filesystem::exists(destination)){impl->fail("That recording already exists. Choose a new filename.");return false;}
    if(!destination.parent_path().empty())std::filesystem::create_directories(destination.parent_path(),ec);
    if(ec){impl->fail("Cannot create recording folder: "+ec.message());return false;}
    impl->temporary=std::filesystem::u8path(outputFile+".partial.mp4");impl->logFile=std::filesystem::u8path(outputFile+".ffmpeg.log");
    if(std::filesystem::exists(impl->temporary)){impl->fail("A partial recording already uses that filename. Choose a new filename.");return false;}
    RECT rect{};GetClientRect(window,&rect);const int w=rect.right-rect.left,h=rect.bottom-rect.top;
    if(w<2||h<2){impl->fail("Restore the editor window before recording.");return false;}
    const double scale=std::min({1.,1920./w,1080./h});
    impl->width=std::max(2,int(w*scale)/2*2);impl->height=std::max(2,int(h*scale)/2*2);
    return impl->launch();
}
void EditorRecording::stop(){
    if(!impl->process||impl->stopping)return;
    impl->stopping=true;impl->stopBegan=Clock::now();impl->state.recording=false;impl->state.finalizing=true;impl->state.message="Finalizing recording...";
    if(impl->input){DWORD written=0;WriteFile(impl->input,"q\n",2,&written,nullptr);closeHandle(impl->input);}
}
void EditorRecording::tick(){
    if(!impl->process)return;
    impl->parseProgress();
    if(WaitForSingleObject(impl->process,0)==WAIT_OBJECT_0){
        DWORD code=1;GetExitCodeProcess(impl->process,&code);
        if(code!=0&&impl->encoderStage<2&&!impl->stopping&&impl->state.frames==0&&IsWindow(impl->window)){
            impl->close();++impl->encoderStage;std::error_code ec;std::filesystem::remove(impl->temporary,ec);impl->launch();return;
        }
        impl->finish(code);return;
    }
    auto now=Clock::now();
    if(!impl->stopping&&!IsWindow(impl->window))stop();
    if(impl->stopping&&now-impl->stopBegan>std::chrono::seconds(15)){
        TerminateJobObject(impl->job,1);impl->fail("Recording did not finish within 15 seconds. Partial file: "+impl->temporary.u8string());impl->close();
    }else if(!impl->stopping&&impl->state.frames==0&&now-impl->began>std::chrono::seconds(20)){
        stop();impl->state.error="The editor window did not deliver capture frames. Restore it and try again.";
    }
}
const EditorRecordingStatus& EditorRecording::status()const{return impl->state;}
