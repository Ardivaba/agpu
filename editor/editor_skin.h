#pragma once
// Owned Synty INTERFACE Modern Menus sprites. Include after TextureCache and editor_icons.h.
static TextureCache* editorSkinCache=nullptr;
static std::string editorSkinRoot;
static Texture* skinTexture(const char*file){return editorSkinCache?editorSkinCache->get((std::filesystem::path(editorSkinRoot)/file).string()):nullptr;}
static void skinNineSlice(const char*file,ImVec2 at,ImVec2 size,ImVec4 cuts,ImVec4 borders,ImVec4 tint){
    auto*texture=skinTexture(file);if(!texture||size.x<=0||size.y<=0)return;
    float left=std::min(borders.x,size.x*.45f),top=std::min(borders.y,size.y*.45f),right=std::min(borders.z,size.x*.45f),bottom=std::min(borders.w,size.y*.45f);
    float x[]={at.x,at.x+left,at.x+size.x-right,at.x+size.x},y[]={at.y,at.y+top,at.y+size.y-bottom,at.y+size.y};
    float u[]={0,cuts.x/texture->w,1-cuts.z/texture->w,1},v[]={0,cuts.y/texture->h,1-cuts.w/texture->h,1};
    auto*draw=ImGui::GetWindowDrawList();for(int row=0;row<3;row++)for(int column=0;column<3;column++)draw->AddImage((ImTextureID)(intptr_t)texture->view,{x[column],y[row]},{x[column+1],y[row+1]},{u[column],v[row]},{u[column+1],v[row+1]},ImGui::ColorConvertFloat4ToU32(tint));
}
// Draw commands retain their explicit IdxOffset. Reorder only outside tables/splitters.
// This puts an image behind the native widget's text without replacing its interaction.
static int skinCommandBoundary(){auto*draw=ImGui::GetWindowDrawList();draw->AddDrawCmd();return draw->CmdBuffer.Size-1;}
static void skinMoveBehind(int widgetStart,int backgroundStart){auto*draw=ImGui::GetWindowDrawList();draw->AddDrawCmd();int end=draw->CmdBuffer.Size-1;if(backgroundStart>widgetStart&&end>backgroundStart)std::rotate(draw->CmdBuffer.Data+widgetStart,draw->CmdBuffer.Data+backgroundStart,draw->CmdBuffer.Data+end);draw->AddDrawCmd();}
static void skinButtonFrame(ImVec2 at,ImVec2 size,bool hovered,bool selected,bool held){
    ImVec4 color=selected?ImVec4{.96f,.75f,.28f,1}:hovered?ImVec4{.31f,.60f,.67f,1}:ImVec4{.17f,.35f,.43f,1};if(held){color.x*=.82f;color.y*=.82f;color.z*=.82f;}
    skinNineSlice(selected?"SPR_ModernMenus_Button_08_Selected.png":"SPR_ModernMenus_Button_08.png",at,size,{64,48,64,32},{ui(9),ui(7),ui(9),ui(6)},color);
}
static void skinToolbarButtonFrame(ImVec2 at,ImVec2 size,bool hovered,bool selected,bool held){
    ImVec4 tint=selected?ImVec4{.24f,.56f,.59f,1}:hovered?ImVec4{.25f,.38f,.44f,1}:ImVec4{.13f,.23f,.29f,1};if(held){tint.x*=.8f;tint.y*=.8f;tint.z*=.8f;}
    skinNineSlice("SPR_ModernMenus_Button_06.png",at,size,{48,32,48,32},{ui(4),ui(4),ui(4),ui(4)},tint);
}
static bool skinIconImage(Icon icon,ImVec2 at,float size,ImU32 color){
    const char*file=nullptr;switch(icon){case Icon::Save:file="ICON_ModernMenus_Save_01_Stroke.png";break;case Icon::Settings:file="ICON_ModernMenus_Settings_01_Stroke.png";break;case Icon::Assets:case Icon::Box:file="ICON_ModernMenus_Crate_01_Stroke.png";break;case Icon::Play:file="ICON_ModernMenus_Play_01_Stroke.png";break;case Icon::Star:file="ICON_ModernMenus_Star_01_Stroke.png";break;case Icon::Close:file="ICON_ModernMenus_Cancel_01_Stroke.png";break;default:return false;}
    auto*texture=skinTexture(file);if(!texture)return false;ImGui::GetWindowDrawList()->AddImage((ImTextureID)(intptr_t)texture->view,at,{at.x+size,at.y+size},{0,0},{1,1},color);return true;
}
static void initEditorSkin(TextureCache&cache,const std::string&repo){editorSkinCache=&cache;editorSkinRoot=(std::filesystem::path(repo)/"editor/assets/modern-menus").string();editorButtonSkin=skinToolbarButtonFrame;editorIconSkin=skinIconImage;}
static void skinWindow(){
    auto*window=ImGui::GetCurrentWindow();auto*draw=window->DrawList;ImVec2 at=window->Pos,size=window->Size;int start=skinCommandBoundary();draw->PushClipRect(at,{at.x+size.x,at.y+size.y},false);
    if(window->Collapsed)skinButtonFrame(at,size,false,false,false);
    else{
        ImVec4 cuts{56,56,56,56},borders{ui(10),ui(10),ui(10),ui(10)};
        skinNineSlice("SPR_ModernMenus_Frame_Box_Small_04_Background.png",at,size,cuts,borders,{.055f,.11f,.15f,.97f});
        skinNineSlice("SPR_ModernMenus_Frame_Box_Small_04_Front.png",at,size,cuts,borders,{.34f,.53f,.60f,.85f});
    }draw->PopClipRect();skinMoveBehind(0,start);
}
static void skinCard(ImVec2 at,ImVec2 size,bool selected){
    ImVec4 cuts{56,56,56,56},borders{ui(10),ui(10),ui(10),ui(10)};
    skinNineSlice("SPR_ModernMenus_Frame_Box_Small_04_Background.png",at,size,cuts,borders,{.13f,.23f,.29f,.94f});
    skinNineSlice("SPR_ModernMenus_Frame_Box_Small_04_Front.png",at,size,cuts,borders,selected?ImVec4{1,.80f,.34f,1}:ImVec4{.48f,.72f,.80f,.96f});
}
static bool skinTextButton(const char*id,const char*text,ImVec2 size={0,0},bool selected=false){
    if(size.x<=0)size.x=ImGui::CalcTextSize(text).x+ui(28);if(size.y<=0)size.y=ui(30);ImGui::PushID(id);
    for(auto color:{ImGuiCol_Button,ImGuiCol_ButtonHovered,ImGuiCol_ButtonActive})ImGui::PushStyleColor(color,ImVec4{0,0,0,0});auto at=ImGui::GetCursorScreenPos();bool clicked=ImGui::Button("##action",size);ImGui::PopStyleColor(3);
    skinButtonFrame(at,size,ImGui::IsItemHovered(),selected,ImGui::IsItemActive());auto textSize=ImGui::CalcTextSize(text);auto textColor=selected?IM_COL32(19,42,49,255):ImGui::GetColorU32(ImGuiCol_Text);ImGui::GetWindowDrawList()->AddText({at.x+(size.x-textSize.x)*.5f,at.y+(size.y-textSize.y)*.5f-ui(1)},textColor,text);ImGui::PopID();return clicked;
}
static bool skinSectionHeader(const char*label,ImGuiTreeNodeFlags flags=0){
    ImGui::PushStyleColor(ImGuiCol_Header,ImVec4{.09f,.16f,.20f,.9f});ImGui::PushStyleColor(ImGuiCol_HeaderHovered,ImVec4{.14f,.25f,.28f,1});ImGui::PushStyleColor(ImGuiCol_HeaderActive,ImVec4{.16f,.30f,.31f,1});bool open=ImGui::CollapsingHeader(label,flags);ImGui::PopStyleColor(3);return open;
}
