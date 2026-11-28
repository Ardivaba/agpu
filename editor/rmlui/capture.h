#pragma once
#include <d3d11.h>
#include <dxgi.h>
#include <string>

class EditorViewport;

// Call after renderer.End(), before Present(), on the UI immediate-context
// thread. Reads both renderers directly; desktop occlusion does not affect it.
bool captureUiWorld(ID3D11Device* device, ID3D11DeviceContext* context,
    IDXGISwapChain* swapchain, EditorViewport& world, const std::string& path,
    std::string* error = nullptr);
