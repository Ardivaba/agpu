#include "renderer.h"
#include <RmlUi/Core/Core.h>
#include <RmlUi/Core/FileInterface.h>
#include <RmlUi/Core/Log.h>
#include <limits>
#include <stdexcept>
#include <vector>

// Private decoder symbols keep this adapter independent of the host's stb use.
#define STB_IMAGE_STATIC
#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#define STBI_ONLY_JPEG
#include "stb_image.h"

namespace {
ID3D11Device* checkedDevice(ID3D11Device* device) {
    ID3D11Device1* modern = nullptr;
    if (!device || FAILED(device->QueryInterface(__uuidof(ID3D11Device1), reinterpret_cast<void**>(&modern))))
        throw std::runtime_error("RmlUi requires a Direct3D 11.1 device interface.");
    modern->Release();
    return device;
}
}

EditorRmlRenderer::EditorRmlRenderer(ID3D11Device* device) : RenderInterface_DX11(checkedDevice(device)) {
    device->GetImmediateContext(&context_);
}
EditorRmlRenderer::~EditorRmlRenderer() {
    if (target_) target_->Release();
    if (context_) context_->Release();
}
void EditorRmlRenderer::Begin(ID3D11RenderTargetView* target, int width, int height) {
    if (target_ || !target || width < 1 || height < 1)
        throw std::invalid_argument("RmlUi Begin requires a target, positive dimensions and a matching End.");
    target_ = target;
    target_->AddRef();
    const float transparent[4] = {};
    context_->ClearRenderTargetView(target_, transparent);
    SetViewport(width, height);
    BeginFrame();
}
void EditorRmlRenderer::End() {
    if (!target_) return;
    // Scissors and stencil must not clip the final full-viewport composite.
    EnableClipMask(false);
    EnableScissorRegion(false);
    EndFrame(target_);
    target_->Release();
    target_ = nullptr;
}
Rml::TextureHandle EditorRmlRenderer::LoadTexture(Rml::Vector2i& dimensions, const Rml::String& source) {
    auto* file = Rml::GetFileInterface();
    Rml::FileHandle handle = file->Open(source);
    if (!handle) {
        Rml::Log::Message(Rml::Log::LT_WARNING, "Cannot open UI texture: %s", source.c_str());
        return 0;
    }
    file->Seek(handle, 0, SEEK_END);
    const size_t length = file->Tell(handle);
    file->Seek(handle, 0, SEEK_SET);
    if (!length || length > size_t(std::numeric_limits<int>::max())) { file->Close(handle); return 0; }
    std::vector<Rml::byte> encoded(length);
    const size_t read = file->Read(encoded.data(), length, handle);
    file->Close(handle);
    if (read != length) return 0;
    int width = 0, height = 0, channels = 0;
    stbi_uc* pixels = stbi_load_from_memory(encoded.data(), int(encoded.size()), &width, &height, &channels, 4);
    if (!pixels) {
        Rml::Log::Message(Rml::Log::LT_WARNING, "Cannot decode UI texture %s: %s", source.c_str(), stbi_failure_reason());
        return 0;
    }
    // Files use straight RGBA. RmlUi's generated textures, vertices and renderer
    // use premultiplied RGBA; only decoded files require this conversion.
    const size_t count = size_t(width) * size_t(height);
    for (size_t i = 0; i < count; ++i)
        for (int c = 0; c < 3; ++c) pixels[i*4+c] = Rml::byte((unsigned(pixels[i*4+c])*pixels[i*4+3]+127)/255);
    dimensions = {width, height};
    auto texture = GenerateTexture({pixels, count*4}, dimensions);
    stbi_image_free(pixels);
    return texture;
}
