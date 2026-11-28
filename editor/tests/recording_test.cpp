#include "recording.h"
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <string>

static LRESULT CALLBACK captureWindow(HWND window,UINT message,WPARAM wp,LPARAM lp){
    if(message==WM_PAINT){PAINTSTRUCT paint;HDC dc=BeginPaint(window,&paint);RECT rect;GetClientRect(window,&rect);HBRUSH brush=CreateSolidBrush(RGB(20,100,180));FillRect(dc,&rect,brush);DeleteObject(brush);SetBkMode(dc,TRANSPARENT);SetTextColor(dc,RGB(255,255,255));DrawTextW(dc,L"A&GPU owned recording test: blue source",-1,&rect,DT_CENTER|DT_VCENTER|DT_SINGLELINE);EndPaint(window,&paint);return 0;}
    if(message==WM_CLOSE){DestroyWindow(window);return 0;}return DefWindowProcW(window,message,wp,lp);
}
int main(int argc,char**argv){
    if(argc!=4){std::fprintf(stderr,"recording_test REPO OUTPUT.mp4 compact|high\n");return 2;}
    SetProcessDPIAware();WNDCLASSW type{};type.lpfnWndProc=captureWindow;type.hInstance=GetModuleHandleW(nullptr);type.lpszClassName=L"SgpuOwnedRecordingTest";RegisterClassW(&type);
    RECT desired{0,0,640,360};AdjustWindowRect(&desired,WS_OVERLAPPEDWINDOW,FALSE);
    HWND source=CreateWindowW(type.lpszClassName,L"A&GPU recording test",WS_OVERLAPPEDWINDOW,120,120,desired.right-desired.left,desired.bottom-desired.top,nullptr,nullptr,type.hInstance,nullptr);
    ShowWindow(source,SW_SHOWNOACTIVATE);UpdateWindow(source);
    WNDCLASSW coverType{};coverType.lpfnWndProc=DefWindowProcW;coverType.hInstance=type.hInstance;coverType.lpszClassName=L"SgpuOwnedRecordingOccluder";HBRUSH red=CreateSolidBrush(RGB(240,0,0));coverType.hbrBackground=red;RegisterClassW(&coverType);
    HWND cover=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE,coverType.lpszClassName,L"Owned red occluder",WS_POPUP,120,120,680,420,nullptr,nullptr,type.hInstance,nullptr);
    EditorRecording recorder;auto preset=std::string(argv[3])=="high"?EditorRecordingPreset::High:EditorRecordingPreset::Compact;
    if(!recorder.start(source,argv[1],argv[2],preset)){std::fprintf(stderr,"%s\n",recorder.status().error.c_str());return 1;}
    auto start=std::chrono::steady_clock::now();bool stopped=false,covered=false;
    while(true){MSG message;while(PeekMessageW(&message,nullptr,0,0,PM_REMOVE)){TranslateMessage(&message);DispatchMessageW(&message);}recorder.tick();double elapsed=std::chrono::duration<double>(std::chrono::steady_clock::now()-start).count();
        if(recorder.status().frames>15&&!covered){ShowWindow(cover,SW_SHOWNOACTIVATE);SetWindowPos(cover,HWND_TOP,120,120,680,420,SWP_NOACTIVATE);covered=true;}
        if(recorder.status().seconds>=3&&!stopped){recorder.stop();stopped=true;}
        if(stopped&&!recorder.status().finalizing)break;
        if(!recorder.status().recording&&!recorder.status().finalizing)break;
        if(elapsed>35){recorder.stop();std::fprintf(stderr,"Timed out: %s\n",recorder.status().error.c_str());break;}
        InvalidateRect(source,nullptr,FALSE);Sleep(5);
    }
    const auto state=recorder.status();DestroyWindow(cover);DestroyWindow(source);UnregisterClassW(coverType.lpszClassName,type.hInstance);DeleteObject(red);UnregisterClassW(type.lpszClassName,type.hInstance);
    std::printf("encoder=%s frames=%llu seconds=%.3f bytes=%llu error=%s\n",state.encoder.c_str(),(unsigned long long)state.frames,state.seconds,(unsigned long long)state.bytes,state.error.c_str());
    return !state.error.empty()||!std::filesystem::exists(std::filesystem::u8path(argv[2]))?1:0;
}
