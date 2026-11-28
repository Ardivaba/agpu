#include "capture.h"
#include "../editor_viewport.h"
#include <algorithm>
#include <atomic>
#include <cstring>
#include <filesystem>
#include <limits>
#include <memory>
#include <vector>

#define STB_IMAGE_STATIC
#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#include "stb_image.h"
#define STB_IMAGE_WRITE_STATIC
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"

namespace {
template<class T> struct ComRelease { void operator()(T* p) const { if(p)p->Release(); } };
template<class T> using Com = std::unique_ptr<T,ComRelease<T>>;
struct ScratchFile {
    std::filesystem::path path;
    ~ScratchFile(){std::error_code ec;std::filesystem::remove(path,ec);}
};
bool failCapture(std::string* error,const std::string& message){if(error)*error=message;return false;}
}

bool captureUiWorld(ID3D11Device* device, ID3D11DeviceContext* context,
    IDXGISwapChain* swapchain, EditorViewport& world, const std::string& output,
    std::string* error) {
    if(error)error->clear();
    if(!device||!context||!swapchain||output.empty())return failCapture(error,"Missing screenshot device, swapchain or path.");
    if(!world.ready())return failCapture(error,"The native world is not ready for capture.");
    ID3D11Texture2D* rawBack=nullptr;
    if(FAILED(swapchain->GetBuffer(0,IID_PPV_ARGS(&rawBack))))return failCapture(error,"Cannot read the UI swapchain.");
    Com<ID3D11Texture2D> back(rawBack);
    D3D11_TEXTURE2D_DESC desc{};back->GetDesc(&desc);
    const bool bgra=desc.Format==DXGI_FORMAT_B8G8R8A8_UNORM||desc.Format==DXGI_FORMAT_B8G8R8A8_UNORM_SRGB;
    const bool rgba=desc.Format==DXGI_FORMAT_R8G8B8A8_UNORM||desc.Format==DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
    if((!bgra&&!rgba)||desc.SampleDesc.Count!=1||!desc.Width||!desc.Height||desc.Width>UINT(std::numeric_limits<int>::max()/4))
        return failCapture(error,"Unsupported screenshot target format or dimensions.");
    desc.Usage=D3D11_USAGE_STAGING;desc.BindFlags=0;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;desc.MiscFlags=0;
    ID3D11Texture2D* rawReadback=nullptr;
    if(FAILED(device->CreateTexture2D(&desc,nullptr,&rawReadback)))return failCapture(error,"Cannot allocate the UI screenshot readback.");
    Com<ID3D11Texture2D> readback(rawReadback);
    context->CopyResource(readback.get(),back.get());
    D3D11_MAPPED_SUBRESOURCE mapped{};
    if(FAILED(context->Map(readback.get(),0,D3D11_MAP_READ,0,&mapped)))return failCapture(error,"Cannot map the UI screenshot readback.");
    std::vector<unsigned char> pixels;
    try{pixels.resize(size_t(desc.Width)*desc.Height*4);}catch(...){context->Unmap(readback.get(),0);return failCapture(error,"Not enough memory for the screenshot.");}
    for(UINT y=0;y<desc.Height;++y)std::memcpy(pixels.data()+size_t(y)*desc.Width*4,static_cast<const unsigned char*>(mapped.pData)+size_t(y)*mapped.RowPitch,size_t(desc.Width)*4);
    context->Unmap(readback.get(),0);
    if(bgra)for(size_t i=0;i<pixels.size();i+=4)std::swap(pixels[i],pixels[i+2]);

    std::error_code ec;const auto destination=std::filesystem::u8path(output);
    if(!destination.parent_path().empty())std::filesystem::create_directories(destination.parent_path(),ec);
    if(ec)return failCapture(error,"Cannot create screenshot folder: "+ec.message());
    static std::atomic<uint64_t> sequence{0};
    const auto suffix="."+std::to_string(GetCurrentProcessId())+"."+std::to_string(sequence++);
    ScratchFile nativeShot{std::filesystem::u8path(output+suffix+".world.tmp.png")};
    ScratchFile composedShot{std::filesystem::u8path(output+suffix+".composite.tmp.png")};
    if(!world.screenshot(nativeShot.path.u8string()))return failCapture(error,"The native world screenshot failed.");
    int worldWidth=0,worldHeight=0,channels=0;
    std::unique_ptr<unsigned char,decltype(&stbi_image_free)> worldPixels(stbi_load(nativeShot.path.u8string().c_str(),&worldWidth,&worldHeight,&channels,4),stbi_image_free);
    if(!worldPixels||worldWidth<1||worldHeight<1)return failCapture(error,"Cannot decode the native world screenshot.");
    for(UINT y=0;y<desc.Height;++y)for(UINT x=0;x<desc.Width;++x){
        auto* ui=pixels.data()+(size_t(y)*desc.Width+x)*4;
        const size_t sourceY=size_t(y)*size_t(worldHeight)/desc.Height,sourceX=size_t(x)*size_t(worldWidth)/desc.Width;
        const auto* scene=worldPixels.get()+(sourceY*size_t(worldWidth)+sourceX)*4;
        const unsigned inverseAlpha=255-ui[3];
        // UI RGB is already multiplied by alpha. Multiplying it a second time
        // produces dark edges on text, translucent panels and Synty sprites.
        for(int c=0;c<3;++c)ui[c]=static_cast<unsigned char>(std::min(255u,unsigned(ui[c])+(unsigned(scene[c])*inverseAlpha+127)/255));
        ui[3]=255;
    }
    if(!stbi_write_png(composedShot.path.u8string().c_str(),int(desc.Width),int(desc.Height),4,pixels.data(),int(desc.Width)*4))
        return failCapture(error,"Cannot write the composed screenshot.");
    if(!MoveFileExW(composedShot.path.c_str(),destination.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))
        return failCapture(error,"Cannot replace the screenshot file (Windows error "+std::to_string(GetLastError())+").");
    return true;
}
