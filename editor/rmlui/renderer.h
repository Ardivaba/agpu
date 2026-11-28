#pragma once
#include <RmlUi_Renderer_DX11.h>

// Official RmlUi DX11 rendering on the editor's existing immediate context.
// The target must use premultiplied alpha (the DirectComposition swapchain does).
class EditorRmlRenderer final : public RenderInterface_DX11 {
public:
    explicit EditorRmlRenderer(ID3D11Device* device);
    ~EditorRmlRenderer() override;
    // Clears to transparent, sets the pixel viewport and starts the RmlUi layer.
    // Pair with End after Context::Render. Does not present the swapchain.
    void Begin(ID3D11RenderTargetView* target, int pixelWidth, int pixelHeight);
    void End();
    Rml::TextureHandle LoadTexture(Rml::Vector2i& dimensions, const Rml::String& source) override;
private:
    ID3D11DeviceContext* context_ = nullptr;
    ID3D11RenderTargetView* target_ = nullptr;
};
