#include "renderer.h"
#include <RmlUi/Core.h>
#include <RmlUi/Core/ElementText.h>
#include <RmlUi/Core/FontEngineInterface.h>
#include <RmlUi_Platform_Win32.h>
#include <TransformState.h>
#include <algorithm>
#include <array>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <vector>
#define STB_IMAGE_WRITE_STATIC
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"

struct TestSystem final : SystemInterface_Win32 {
    double now = 0;
    int warnings = 0;
    double GetElapsedTime() override { return now; }
    bool LogMessage(Rml::Log::Type type, const Rml::String& message) override {
        if (type <= Rml::Log::LT_WARNING) { ++warnings; std::fprintf(stderr, "RmlUi: %s\n", message.c_str()); }
        return true;
    }
};
static void check(bool value, const char* message) { if (!value) { std::fprintf(stderr,"FAIL: %s\n",message); std::exit(1); } }
static std::array<float,4> boundsOf(Rml::Element* element) {
    auto p=element->GetAbsoluteOffset(Rml::BoxArea::Border),s=element->GetBox().GetSize(Rml::BoxArea::Border);
    const auto* state=element->GetTransformState();const auto* matrix=state?state->GetTransform():nullptr;
    std::array<float,4> box{1e20f,1e20f,-1e20f,-1e20f};
    for(int i=0;i<4;++i){Rml::Vector4f point{p.x+(i&1?s.x:0),p.y+(i&2?s.y:0),0,1};if(matrix)point=*matrix*point;auto v=point.PerspectiveDivide();box[0]=std::min(box[0],v.x);box[1]=std::min(box[1],v.y);box[2]=std::max(box[2],v.x);box[3]=std::max(box[3],v.y);}
    return box;
}
int main(int argc,char**argv) {
    check(argc==3,"pass editor directory and scratch directory");
    std::string editor=argv[1],scratch=argv[2];
    ID3D11Device* device=nullptr;ID3D11DeviceContext* immediate=nullptr;
    D3D_FEATURE_LEVEL feature=D3D_FEATURE_LEVEL_11_0;
    check(SUCCEEDED(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_WARP,nullptr,0,&feature,1,D3D11_SDK_VERSION,&device,nullptr,&immediate)),"WARP device");
    {
        TestSystem system;EditorRmlRenderer renderer(device);
        Rml::SetSystemInterface(&system);Rml::SetRenderInterface(&renderer);check(Rml::Initialise(),"RmlUi init");
        check(Rml::LoadFontFace("C:/Windows/Fonts/segoeui.ttf"),"regular font");
        check(Rml::LoadFontFace("C:/Windows/Fonts/segoeuib.ttf"),"bold font");
        check(Rml::LoadFontFace(editor+"/third_party/lucide/lucide.ttf"),"Lucide icon font");
        int layoutFailures=0;
        struct UiCase { int width,height;float density;const char* mode;const char* tool="select";bool selected=true;const char* hover=nullptr; };
        std::vector<UiCase> samples{{1600,1000,1,"palette"},{3200,2000,2,"palette"},{1280,720,1,"palette"},{1280,850,2,"palette"},{1280,850,2,"quick"},{2400,1500,2,"quick"}};
        for(auto size:std::vector<Rml::Vector2i>{{1280,850},{1600,1000},{2400,1500}})for(const char* mode:{"fps","cursor"})for(const char* tool:{"select","move","rotate","scale","place"})samples.push_back({size.x,size.y,2,mode,tool});
        samples.push_back({1280,850,2,"fps","select",false});
        for(const char* id:{"tool-select","tool-move","tool-rotate","tool-scale","tool-place","manipulation-button","surface-button","save-button","undo-button","redo-button","properties-button","lights-button","record-button","settings-button"})samples.push_back({std::string(id)=="undo-button"||std::string(id)=="redo-button"?1600:1280,850,2,"cursor","move",true,id});
        for(auto size:std::vector<Rml::Vector2i>{{1280,850},{1600,1000},{2400,1500}})for(const char* mode:{"light-point","light-spot","light-edit","light-advanced"})samples.push_back({size.x,size.y,2,mode});
        for(const auto& sample:samples) {
            int width=sample.width,height=sample.height;float density=sample.density;bool quickCase=std::string(sample.mode)=="quick",paletteCase=std::string(sample.mode)=="palette"||quickCase,lightCase=std::string(sample.mode).find("light-")==0,cursorCase=std::string(sample.mode)=="cursor"||lightCase;
            auto* context=Rml::CreateContext("ui-test",{width,height});context->SetDensityIndependentPixelRatio(density);
            auto* document=context->LoadDocument(editor+"/ui/editor.rml");check(document!=nullptr,"editor RML loads");
            document->Show();context->Update();
            auto* body=document->GetElementById("editor");if(!body)body=document;
            // Exercise the same live class/text replacement used when toggling FPS->Cursor and changing tools.
            body->SetClassNames("tool-select");document->GetElementById("manipulation-label")->SetInnerRML("FPS");context->Update();
            body->SetClassNames(paletteCase?"cursor-released tool-place palette-open has-selection asset-inspect":std::string("tool-")+sample.tool+(cursorCase?" gizmo-mode cursor-released":""));
            if(quickCase){body->SetClass("quick-palette",true);auto* p=document->GetElementById("asset-palette");p->SetProperty("left",std::to_string(width-std::min(340*density,width*.94f)-8*density)+"px");p->SetProperty("top",std::to_string(height-std::min(374*density,height*.88f)-8*density)+"px");p->SetProperty("right","auto");}
            if(lightCase){body->SetClass("lights-open",true);body->SetClass("light-spot",std::string(sample.mode)!="light-point");body->SetClass("light-editing",std::string(sample.mode)=="light-edit"||std::string(sample.mode)=="light-advanced");body->SetClass("light-attached",true);body->SetClass("light-has-selection",true);body->SetClass("light-advanced-open",std::string(sample.mode)=="light-advanced");document->GetElementById("light-attach")->RemoveAttribute("disabled");document->GetElementById("light-selection-name")->SetInnerRML("Mansion entrance wall lamp");document->GetElementById("light-parent-name")->SetInnerRML("Mansion entrance wall lamp");if(body->IsClassSet("light-editing"))document->GetElementById("light-panel-title")->SetInnerRML("Edit light");}
            document->GetElementById("manipulation-label")->SetInnerRML(cursorCase?"Cursor":"FPS");
            if(!paletteCase){body->SetClass("has-target",true);body->SetClass("has-world-selection",sample.selected);document->GetElementById("target-name")->SetInnerRML(sample.selected?"Mansion entrance door":"");auto* toast=document->GetElementById("toast");toast->SetInnerRML("Saved changes to Palm Island.");toast->SetClass("visible",true);}
            document->GetElementById("context-hint")->SetInnerRML("<span class=\"hint-item\"><span class=\"hint-key\">Shift+click</span><span class=\"hint-action\">Select</span></span><span class=\"hint-item\"><span class=\"hint-key\">Drag</span><span class=\"hint-action\">Transform</span></span><span class=\"hint-item\"><span class=\"hint-key\">Tab</span><span class=\"hint-action\">Cursor</span></span>");
            document->GetElementById("selected-name")->SetInnerRML("Wall clock");
            document->GetElementById("selected-dimensions")->SetInnerRML("W 0.39 · H 0.37 · D 0.05 m");
            document->GetElementById("selected-pack")->SetInnerRML("POLYGON Office");
            document->GetElementById("selected-preview")->SetAttribute("src",editor+"/assets/modern-menus/ICON_ModernMenus_Crate_01_Stroke.png");
            std::string cards;
            for(int i=0;i<6;++i)cards+="<button class=\"asset-card"+std::string(i==0?" selected":"")+"\"><div class=\"asset-card-inner\"><img class=\"asset-thumbnail\" src=\""+editor+"/assets/modern-menus/ICON_ModernMenus_Crate_01_Stroke.png\"/><span class=\"asset-name\">Synty asset "+std::to_string(i+1)+"</span><span class=\"asset-type\">Props</span></div></button>";
            document->GetElementById("asset-grid")->SetInnerRML(cards);
            context->Update();system.now+=.25;context->Update();
            if(std::string(sample.mode)=="light-advanced"){auto* scroll=document->GetElementById("light-panel-scroll");scroll->SetScrollTop(scroll->GetScrollHeight());context->Update();}
            D3D11_TEXTURE2D_DESC desc{};desc.Width=width;desc.Height=height;desc.MipLevels=desc.ArraySize=1;desc.Format=DXGI_FORMAT_R8G8B8A8_UNORM;desc.SampleDesc.Count=1;desc.BindFlags=D3D11_BIND_RENDER_TARGET;
            ID3D11Texture2D* texture=nullptr;ID3D11RenderTargetView* target=nullptr;
            check(SUCCEEDED(device->CreateTexture2D(&desc,nullptr,&texture)),"UI texture");check(SUCCEEDED(device->CreateRenderTargetView(texture,nullptr,&target)),"UI target");
            renderer.Begin(target,width,height);context->Render();renderer.End();
            if(sample.hover){auto b=boundsOf(document->GetElementById(sample.hover));context->ProcessMouseMove(int((b[0]+b[2])*.5f),int((b[1]+b[3])*.5f),0);context->Update();system.now+=.3;context->Update();renderer.Begin(target,width,height);context->Render();renderer.End();}
            // Accumulated CSS transforms are updated during Render, not Update.
            std::string stem=scratch+"/editor-ui-"+(sample.hover?std::string("hover-")+sample.hover+"-":quickCase?std::string("quick-"):paletteCase?std::string():std::string(sample.mode)+"-"+sample.tool+(sample.selected?"-":"-empty-"))+std::to_string(width)+"x"+std::to_string(height);
            std::ofstream bounds(stem+".txt");int invalid=0;
            for(const char* id:{"project-status","top-actions","toolbelt","asset-palette","asset-search","asset-grid","palette-footer","selected-name","place-selected","placement-yaw","placement-scale","placement-gap","placement-physics"}) {
                auto* e=document->GetElementById(id);check(e!=nullptr,id);auto b=boundsOf(e);
                bounds<<id<<' '<<b[0]<<' '<<b[1]<<' '<<b[2]-b[0]<<' '<<b[3]-b[1]<<" visible="<<e->IsVisible(true)<<'\n';
                // Content inside scroll areas may extend beyond the viewport by design.
                std::string key=id;bool fixed=key=="project-status"||key=="top-actions"||key=="toolbelt"||key=="asset-palette"||key=="asset-search"||key=="palette-footer";
                if(fixed&&e->IsVisible(true)&&(b[0]<-.5f||b[1]<-.5f||b[2]>width+.5f||b[3]>height+.5f||b[2]<=b[0]||b[3]<=b[1]))++invalid;
            }
            if(paletteCase){auto palette=boundsOf(document->GetElementById("asset-palette")),footer=boundsOf(document->GetElementById("palette-footer"));
            if(footer[0]<palette[0]-.5f||footer[1]<palette[1]-.5f||footer[2]>palette[2]+.5f||footer[3]>palette[3]+.5f){++invalid;bounds<<"Footer exceeds its panel\n";}
            auto* contentElement=document->GetElementById("palette-content");auto* settingsElement=document->GetElementById("selection-settings");
            check(contentElement&&settingsElement,"palette content and selection settings exist");
            auto content=boundsOf(contentElement),settings=boundsOf(settingsElement),place=boundsOf(document->GetElementById("place-selected"));
            bounds<<"palette-content height="<<content[3]-content[1]<<" selection-settings height="<<settings[3]-settings[1]<<" density="<<density<<'\n';
            if(content[3]-content[1]<200*density-.5f){++invalid;bounds<<"Palette content is too short for usable browsing\n";}
            if(!quickCase&&settings[3]-settings[1]<100*density-.5f){++invalid;bounds<<"Selection settings are too short\n";}
            if(!quickCase&&place[1]<settings[3]-.5f){++invalid;bounds<<"Place button overlaps settings\n";}}
            else if(lightCase) {
                auto panel=boundsOf(document->GetElementById("light-panel")),footer=boundsOf(document->GetElementById("light-panel-footer")),scroll=boundsOf(document->GetElementById("light-panel-scroll"));
                if(panel[0]<0||panel[1]<0||panel[2]>width||panel[3]>height){++invalid;bounds<<"Light panel exceeds viewport\n";}
                if(footer[0]<panel[0]||footer[1]<panel[1]||footer[2]>panel[2]||footer[3]>panel[3]||scroll[3]>footer[1]+1){++invalid;bounds<<"Light footer exceeds panel or overlaps scroll region\n";}
                if(scroll[3]-scroll[1]<110*density){++invalid;bounds<<"Light settings viewport is too short\n";}
                for(const char* id:{"light-panel","light-panel-scroll","light-panel-footer","light-point","light-spot","lp-intensity","lp-range","light-place","light-attach","light-apply","lp-night-only","light-detach"}){auto* e=document->GetElementById(id);auto b=boundsOf(e);bounds<<id<<' '<<b[0]<<' '<<b[1]<<' '<<b[2]-b[0]<<' '<<b[3]-b[1]<<" visible="<<e->IsVisible(true)<<'\n';if((std::string(id)=="light-place"||std::string(id)=="light-attach"||std::string(id)=="light-apply")&&e->IsVisible(true)&&(b[0]<footer[0]-.5f||b[1]<footer[1]-.5f||b[2]>footer[2]+.5f||b[3]>footer[3]+.5f)){++invalid;bounds<<"Light action exceeds footer\n";}}
                bool editing=body->IsClassSet("light-editing");if(document->GetElementById("light-apply")->IsVisible(true)!=editing||document->GetElementById("light-place")->IsVisible(true)==editing){++invalid;bounds<<"Light create/edit actions have incorrect visibility\n";}
                if(std::string(sample.mode)=="light-point"){auto b=boundsOf(document->GetElementById("light-advanced-toggle"));if(b[3]>scroll[3]+1){++invalid;bounds<<"Basic point controls require scrolling\n";}}
                for(const char* id:{"light-place","light-attach","light-apply"}){auto* button=document->GetElementById(id);if(!button->IsVisible(true))continue;auto bb=boundsOf(button);for(int i=0;i<button->GetNumChildren();++i){auto* label=button->GetChild(i);auto lb=boundsOf(label);if(lb[2]-lb[0]<1||lb[3]-lb[1]<1||lb[0]<bb[0]-1||lb[1]<bb[1]-1||lb[2]>bb[2]+1||lb[3]>bb[3]+1){++invalid;bounds<<"Light action label is empty or exceeds button\n";}}}
                if(std::string(sample.mode)=="light-advanced"){auto b=boundsOf(document->GetElementById("light-detach"));if(b[1]<scroll[1]||b[3]>scroll[3]+1){++invalid;bounds<<"Last advanced light control cannot be scrolled into view\n";}}
            }
            else {
                auto* strip=document->GetElementById("unified-tools");auto stripBounds=boundsOf(strip);
                std::vector<Rml::Element*> pending{strip};
                while(!pending.empty()) { auto* parent=pending.back();pending.pop_back();auto pb=boundsOf(parent);
                    for(int i=0;i<parent->GetNumChildren();++i) { auto* child=parent->GetChild(i);if(!child->IsVisible(true)||child->IsClassSet("button-tip"))continue;
                        auto cb=boundsOf(child);bounds<<"toolbar "<<child->GetTagName()<<'#'<<child->GetId()<<' '<<cb[0]<<' '<<cb[1]<<' '<<cb[2]-cb[0]<<' '<<cb[3]-cb[1]<<'\n';
                        if(cb[0]<pb[0]-1||cb[1]<pb[1]-1||cb[2]>pb[2]+1||cb[3]>pb[3]+1){++invalid;bounds<<"Toolbar child exceeds parent: "<<child->GetTagName()<<'#'<<child->GetId()<<" parent="<<parent->GetTagName()<<'#'<<parent->GetId()<<'\n';}
                        pending.push_back(child);
                    }
                }
                if(stripBounds[0]<0||stripBounds[1]<0||stripBounds[2]>width||stripBounds[3]>height){++invalid;bounds<<"Toolbar exceeds viewport\n";}
                for(const char* id:{"tool-select","tool-move","tool-rotate","tool-scale","tool-place","manipulation-button"}) {auto b=boundsOf(document->GetElementById(id));if(b[2]-b[0]<28*density||b[3]-b[1]<24*density){++invalid;bounds<<"Toolbar control too small: "<<id<<'\n';}}
                auto* hint=document->GetElementById("context-hint");if(hint->IsVisible(true)){auto hb=boundsOf(hint);if(hb[0]<0||hb[2]>width||hb[1]<stripBounds[3]){++invalid;bounds<<"Context hint exceeds viewport or overlaps toolbar\n";}for(int i=0;i<hint->GetNumChildren();i++){auto b=boundsOf(hint->GetChild(i));if(b[0]<hb[0]-1||b[1]<hb[1]-1||b[2]>hb[2]+1||b[3]>hb[3]+1){++invalid;bounds<<"Hint item exceeds its container\n";}}}
                auto* feedback=document->GetElementById("feedback");float feedbackBottom=stripBounds[3];for(int i=0;i<feedback->GetNumChildren();i++){auto* child=feedback->GetChild(i);if(!child->IsVisible(true))continue;auto b=boundsOf(child);if(b[0]<0||b[2]>width||b[1]<feedbackBottom-.5f||b[3]>height){++invalid;bounds<<"Feedback overlaps previous row or viewport\n";}feedbackBottom=b[3];}
                if(!sample.selected&&document->GetElementById("target-name")->IsVisible(true)){++invalid;bounds<<"Empty world target label must not reserve a visible box\n";}
                if(sample.hover){auto* button=document->GetElementById(sample.hover);Rml::Element* tip=nullptr;for(int i=0;i<button->GetNumChildren();i++)if(button->GetChild(i)->IsClassSet("button-tip"))tip=button->GetChild(i);check(tip&&tip->IsVisible(true),"real mouse hover makes tooltip visible");auto tb=boundsOf(tip);bounds<<"tooltip "<<sample.hover<<' '<<tb[0]<<' '<<tb[1]<<' '<<tb[2]-tb[0]<<' '<<tb[3]-tb[1]<<'\n';if(tb[0]<0||tb[1]<0||tb[2]>width||tb[3]>height){++invalid;bounds<<"Tooltip exceeds viewport\n";}std::vector<Rml::Element*> inside{tip};while(!inside.empty()){auto* p=inside.back();inside.pop_back();auto pb=boundsOf(p);for(int i=0;i<p->GetNumChildren();i++){auto* child=p->GetChild(i);if(!child->IsVisible(true))continue;auto cb=boundsOf(child);if(cb[0]<pb[0]-1||cb[1]<pb[1]-1||cb[2]>pb[2]+1||cb[3]>pb[3]+1){++invalid;bounds<<"Tooltip text exceeds background: "<<child->GetTagName()<<'\n';}if(child->GetTagName()=="#text"){auto* text=static_cast<Rml::ElementText*>(child);auto offset=text->GetAbsoluteOffset();auto metrics=Rml::GetFontEngineInterface()->GetFontMetrics(text->GetFontFaceHandle());for(const auto& line:text->GetLines()){float left=offset.x+line.position.x,top=offset.y+line.position.y-metrics.ascent,right=left+line.width,bottom=offset.y+line.position.y+metrics.descent;if(left<tb[0]-1||top<tb[1]-1||right>tb[2]+1||bottom>tb[3]+1){++invalid;bounds<<"Tooltip rendered glyphs exceed background\n";}}}inside.push_back(child);}}}
            }
            layoutFailures+=invalid;
            bounds<<"outOfViewport="<<invalid<<" warnings="<<system.warnings<<'\n';bounds.close();
            desc.BindFlags=0;desc.Usage=D3D11_USAGE_STAGING;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;ID3D11Texture2D* readback=nullptr;
            check(SUCCEEDED(device->CreateTexture2D(&desc,nullptr,&readback)),"UI readback");immediate->CopyResource(readback,texture);
            D3D11_MAPPED_SUBRESOURCE mapped{};check(SUCCEEDED(immediate->Map(readback,0,D3D11_MAP_READ,0,&mapped)),"UI map");
            check(stbi_write_png((stem+".png").c_str(),width,height,4,mapped.pData,int(mapped.RowPitch))!=0,"UI screenshot");
            immediate->Unmap(readback,0);readback->Release();target->Release();texture->Release();
            document->Close();Rml::RemoveContext("ui-test");
            std::printf("%s %s %dx%d density %.0f: layoutFailures=%d warnings=%d\n",sample.mode,sample.tool,width,height,density,invalid,system.warnings);
        }
        Rml::Shutdown();
        check(system.warnings==0,"editor stylesheet/DOM warnings");
        check(layoutFailures==0,"editor panels and footer remain within their bounds");
    }
    immediate->Release();device->Release();
}
