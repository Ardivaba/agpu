/*
 * sgpu-web-helper.exe — Chromium's other processes (renderer, GPU, network, ...) for the web module (src/web).
 * CEF starts this exe with a --type=... command line; it loads libcef.dll from its own folder and hands over.
 * Built by build.mjs into build/cef/ next to libcef.dll (not part of sgpu.dll).
 */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include "include/cef_api_hash.h"
#include "include/capi/cef_app_capi.h"

typedef const char* (*pfn_api_hash)(int, int);
typedef int (*pfn_execute_process)(const cef_main_args_t*, cef_app_t*, void*);

int WINAPI WinMain(HINSTANCE instance, HINSTANCE prev, LPSTR cmd, int show)
{
    (void)prev; (void)cmd; (void)show;
    HMODULE lib = LoadLibraryW(L"libcef.dll");
    if (!lib) return 1;
    pfn_api_hash api_hash = (pfn_api_hash)(void*)GetProcAddress(lib, "cef_api_hash");
    pfn_execute_process execute = (pfn_execute_process)(void*)GetProcAddress(lib, "cef_execute_process");
    if (!api_hash || !execute) return 1;
    api_hash(CEF_API_VERSION, 0);
    cef_main_args_t args = { instance };
    return execute(&args, NULL, NULL);
}
