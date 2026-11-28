#include "renderer.h"
#include <RmlUi/Core.h>
#include <RmlUi_Platform_Win32.h>
#include <cstdio>
#include <cstdlib>
#include <vector>
#define STB_IMAGE_WRITE_STATIC
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"

static void check(bool value, const char* message) {
    if (!value) { std::fprintf(stderr, "FAIL: %s\n", message); std::exit(1); }
}
int main(int argc, char** argv) {
    check(argc == 2, "pass a scratch output directory");
    const std::string scratch = argv[1];
    const unsigned char imagePixels[] = {255,0,0,128, 0,255,0,255, 0,0,255,255, 255,255,255,255};
    const std::string png = scratch + "/rgba-test.png";
    check(stbi_write_png(png.c_str(), 2, 2, 4, imagePixels, 8) != 0, "write test texture");
    ID3D11Device* device = nullptr;
    ID3D11DeviceContext* immediate = nullptr;
    D3D_FEATURE_LEVEL feature = D3D_FEATURE_LEVEL_11_0;
    check(SUCCEEDED(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_WARP, nullptr, 0, &feature, 1,
        D3D11_SDK_VERSION, &device, nullptr, &immediate)), "create CPU WARP device");
    D3D11_TEXTURE2D_DESC desc{};
    desc.Width = 320; desc.Height = 180; desc.MipLevels = desc.ArraySize = 1;
    desc.Format = DXGI_FORMAT_R8G8B8A8_UNORM; desc.SampleDesc.Count = 1;
    desc.BindFlags = D3D11_BIND_RENDER_TARGET;
    ID3D11Texture2D* targetTexture = nullptr;
    ID3D11RenderTargetView* target = nullptr;
    check(SUCCEEDED(device->CreateTexture2D(&desc, nullptr, &targetTexture)), "create offscreen texture");
    check(SUCCEEDED(device->CreateRenderTargetView(targetTexture, nullptr, &target)), "create offscreen target");
    {
        SystemInterface_Win32 system;
        EditorRmlRenderer renderer(device);
        Rml::SetSystemInterface(&system);
        Rml::SetRenderInterface(&renderer);
        check(Rml::Initialise(), "initialize RmlUi and FreeType");
        check(Rml::LoadFontFace("C:/Windows/Fonts/segoeui.ttf", "editor-test", Rml::Style::FontStyle::Normal), "load Windows font");
        auto* context = Rml::CreateContext("renderer-test", {320,180});
        check(context != nullptr, "create context");
        const std::string markup = R"(<rml><head><style>
            body { margin: 0; font-family: editor-test; font-size: 18px; color: white; }
            div { display: block; }
            #alpha { position: absolute; left: 16px; top: 16px; width: 64px; height: 40px; background-color: rgba(200,100,50,128); }
            #clip { position: absolute; left: 16px; top: 70px; width: 64px; height: 32px; overflow: hidden; }
            #child { width: 160px; height: 32px; background-color: #00ff00; }
            #rotated { position: absolute; left: 120px; top: 20px; width: 30px; height: 30px; background-color: blue; transform: rotate(20deg); }
            #caption { position: absolute; left: 12px; top: 125px; width: 200px; }
            img { position: absolute; left: 200px; top: 20px; width: 64px; height: 64px; }
        </style></head><body><div id="alpha"/><div id="clip"><div id="child"/></div><div id="rotated"/><div id="caption">RmlUi native text</div><img src=")" + png + R"("/></body></rml>)";
        auto* document = context->LoadDocumentFromMemory(markup);
        check(document != nullptr, "parse test document");
        document->Show();
        context->Update();
        renderer.Begin(target, 320, 180);
        context->Render();
        renderer.End();
        desc.BindFlags = 0; desc.Usage = D3D11_USAGE_STAGING; desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        ID3D11Texture2D* readback = nullptr;
        check(SUCCEEDED(device->CreateTexture2D(&desc, nullptr, &readback)), "create readback");
        immediate->CopyResource(readback, targetTexture);
        D3D11_MAPPED_SUBRESOURCE mapped{};
        check(SUCCEEDED(immediate->Map(readback, 0, D3D11_MAP_READ, 0, &mapped)), "map rendered image");
        auto pixel = [&](int x, int y) { return static_cast<unsigned char*>(mapped.pData) + y*mapped.RowPitch + x*4; };
        check(stbi_write_png((scratch+"/render-test.png").c_str(), 320, 180, 4, mapped.pData, int(mapped.RowPitch)) != 0, "save inspection output");
        check(pixel(300,170)[3] == 0, "unpainted viewport remains transparent");
        auto* alpha = pixel(40,30);
        check(alpha[0] >= 98 && alpha[0] <= 102 && alpha[1] >= 48 && alpha[1] <= 52 && alpha[3] >= 127 && alpha[3] <= 129, "premultiplied alpha survives final composite");
        check(pixel(40,85)[1] >= 250 && pixel(40,85)[3] >= 250, "scissored child renders inside its parent");
        check(pixel(90,85)[3] == 0, "scissored child is clipped outside its parent");
        check(pixel(135,35)[2] >= 250, "transformed box renders at expected center");
        auto* image = pixel(216,36);
        check(image[0] >= 124 && image[0] <= 136 && image[1] <= 9 && image[3] >= 124 && image[3] <= 138, "PNG loading orientation and premultiplied conversion");
        int glyphPixels = 0;
        for (int y=120; y<165; ++y) for (int x=10; x<180; ++x) if (pixel(x,y)[3]) ++glyphPixels;
        check(glyphPixels > 100, "FreeType text reaches the render target");
        immediate->Unmap(readback,0); readback->Release();
        document->Close(); Rml::RemoveContext("renderer-test"); Rml::Shutdown();
    }
    target->Release(); targetTexture->Release(); immediate->Release(); device->Release();
    std::puts("RmlUi WARP render: alpha, text, PNG, transforms, scissor PASS");
}
