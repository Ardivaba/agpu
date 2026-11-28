# Editor dependencies

Dear ImGui is vendored under `imgui/` from tag **v1.91.9b**, commit
`f5befd2d29e66809cd1110a152e375a7f1981f06`.
Source: https://github.com/ocornut/imgui
License: [MIT](imgui/LICENSE.txt).

Only the core library and Win32/D3D11 backends are included. The editor shell uses
D3D11 for its CPU-authored interface; the scene viewport uses the existing Vulkan
runtime through `sgpu.dll`. Native runtime cJSON and stb_image remain shared with
the rest of the repository.
