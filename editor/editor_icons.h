#pragma once
#include "imgui.h"
#include <string>
#include <filesystem>
// Official Lucide 1.70.0 glyphs. The complete license is in third_party/lucide/LICENSE.
// Include after the application's ui(float) logical-to-physical sizing helper.
enum class Icon { Save, Undo, Redo, Select, Move, Rotate, Scale, Snap, Focus, Play, Pause, Stop, Step, Sun, Moon, Maximize, Hierarchy, Inspector, Assets, Search, Folder, Box, Eye, EyeOff, Lock, Unlock, Copy, Trash, Star, Import, Settings, Gamepad, Plus, Close, Link, ChevronDown, Count };
static ImFont* editorIconFont=nullptr;
static void (*editorButtonSkin)(ImVec2,ImVec2,bool,bool,bool)=nullptr;
static bool (*editorIconSkin)(Icon,ImVec2,float,ImU32)=nullptr;
static const char* iconGlyph(Icon icon){
    static const char* glyphs[]={"",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    ""};
    return glyphs[static_cast<int>(icon)];
}
static bool loadEditorIcons(const std::string&repo,float pixelSize){
    static const ImWchar ranges[]={0xe061,0xe061,0xe06d,0xe06d,0xe09e,0xe09e,0xe0ac,0xe0ac,0xe0b2,0xe0b2,0xe0ba,0xe0ba,0xe0bb,0xe0bb,0xe0d7,0xe0d7,0xe0df,0xe0df,0xe102,0xe102,0xe10b,0xe10b,0xe10c,0xe10c,0xe112,0xe112,0xe11e,0xe11e,0xe129,0xe129,0xe12e,0xe12e,0xe13c,0xe13c,0xe13d,0xe13d,0xe14d,0xe14d,0xe151,0xe151,0xe160,0xe160,0xe167,0xe167,0xe176,0xe176,0xe178,0xe178,0xe18e,0xe18e,0xe1b2,0xe1b2,0xe1c3,0xe1c3,0xe245,0xe245,0xe29a,0xe29a,0xe2a0,0xe2a0,0xe2a1,0xe2a1,0xe2b5,0xe2b5,0xe2e5,0xe2e5,0xe2ea,0xe2ea,0xe2ec,0xe2ec,0xe408,0xe408,0};
    auto file=std::filesystem::path(repo)/"editor/third_party/lucide/lucide.ttf";
    if(!std::filesystem::exists(file)){editorIconFont=nullptr;return false;}
    ImFontConfig config;config.OversampleH=2;config.OversampleV=2;config.PixelSnapH=true;
    editorIconFont=ImGui::GetIO().Fonts->AddFontFromFileTTF(file.string().c_str(),pixelSize,&config,ranges);
    return editorIconFont!=nullptr;
}
static void drawIcon(Icon icon,ImVec2 position,float pixelSize,ImU32 color){
    if(editorIconSkin&&editorIconSkin(icon,position,pixelSize,color))return;
    if(editorIconFont)ImGui::GetWindowDrawList()->AddText(editorIconFont,pixelSize,position,color,iconGlyph(icon));
}
static bool iconButton(const char*id,Icon icon,const char*tooltip,bool active=false,ImVec2 size={0,0}){
    if(size.x<=0)size.x=ui(30);if(size.y<=0)size.y=ui(30);
    ImGui::PushID(id);if(active){ImGui::PushStyleColor(ImGuiCol_Button,ImVec4{.13f,.32f,.28f,1});ImGui::PushStyleColor(ImGuiCol_Text,ImVec4{.42f,.91f,.75f,1});}
    if(editorButtonSkin)for(auto color:{ImGuiCol_Button,ImGuiCol_ButtonHovered,ImGuiCol_ButtonActive})ImGui::PushStyleColor(color,ImVec4{0,0,0,0});
    auto p=ImGui::GetCursorScreenPos();bool hit=ImGui::Button("##icon",size);
    if(editorButtonSkin){ImGui::PopStyleColor(3);editorButtonSkin(p,size,ImGui::IsItemHovered(),active,ImGui::IsItemActive());}
    if(editorIconFont){float fontSize=ui(18);auto text=editorIconFont->CalcTextSizeA(fontSize,FLT_MAX,0,iconGlyph(icon));drawIcon(icon,{p.x+(size.x-text.x)*.5f,p.y+(size.y-text.y)*.5f},fontSize,active&&editorButtonSkin?IM_COL32(218,245,239,255):ImGui::GetColorU32(ImGuiCol_Text));}
    if(active)ImGui::PopStyleColor(2);
    if(tooltip&&ImGui::IsItemHovered(ImGuiHoveredFlags_DelayNormal)){ImGui::BeginTooltip();ImGui::TextUnformatted(tooltip);ImGui::EndTooltip();}
    ImGui::PopID();return hit;
}
