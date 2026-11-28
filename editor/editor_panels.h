// Movable authoring tools drawn over the full-size game. Included after App/helpers.
#include <unordered_map>
static std::string shortObjectName(const std::string&name){auto at=name.rfind(" / ");return at==std::string::npos?name:name.substr(at+3);}
static std::string fitLabel(std::string text,float width){if(ImGui::CalcTextSize(text.c_str()).x<=width)return text;while(!text.empty()&&ImGui::CalcTextSize((text+"...").c_str()).x>width){size_t cut=text.size()-1;while(cut>0&&(static_cast<unsigned char>(text[cut])&0xc0)==0x80)--cut;text.resize(cut);}return text+"...";}
static std::string propertyLabel(const std::string&key){std::string text;for(size_t i=0;i<key.size();i++){unsigned char c=key[i];if(c=='_'){text+=' ';continue;}if(i&&std::isupper(c)&&std::islower(static_cast<unsigned char>(key[i-1])))text+=' ';text+=char(c);}if(!text.empty())text[0]=char(std::toupper(static_cast<unsigned char>(text[0])));return text;}
static bool overlayWindow(App&a,const char*name,bool&visible,ImVec2 position,ImVec2 size,ImVec2 minimum){
    auto display=ImGui::GetIO().DisplaySize;float margin=ui(8);ImVec2 maximum{std::max(ui(180),display.x-margin*2),std::max(ui(160),display.y-ui(80))};
    size.x=std::min(size.x,maximum.x);size.y=std::min(size.y,maximum.y);minimum.x=std::min(minimum.x,maximum.x);minimum.y=std::min(minimum.y,maximum.y);
    position.x=std::clamp(position.x,margin,std::max(margin,display.x-size.x-margin));position.y=std::clamp(position.y,ui(64),std::max(ui(64),display.y-size.y-margin));
    ImGuiCond cond=a.layoutReset?ImGuiCond_Always:ImGuiCond_FirstUseEver;
    ImGui::SetNextWindowPos(position,cond);ImGui::SetNextWindowSize(size,cond);ImGui::SetNextWindowSizeConstraints(minimum,maximum);
    for(auto color:{ImGuiCol_TitleBg,ImGuiCol_TitleBgActive,ImGuiCol_TitleBgCollapsed})ImGui::PushStyleColor(color,ImVec4{0,0,0,0});
    ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding,{ui(16),ui(16)});ImGui::PushStyleVar(ImGuiStyleVar_FramePadding,{ui(8),ui(6)});bool expanded=ImGui::Begin(name,&visible,ImGuiWindowFlags_NoFocusOnAppearing|ImGuiWindowFlags_NoBackground);ImGui::PopStyleVar(2);ImGui::PopStyleColor(3);skinWindow();
    auto actual=ImGui::GetWindowPos(),extent=ImGui::GetWindowSize();ImVec2 clamped{std::clamp(actual.x,margin,std::max(margin,display.x-extent.x-margin)),std::clamp(actual.y,ui(64),std::max(ui(64),display.y-extent.y-margin))};
    if(clamped.x!=actual.x||clamped.y!=actual.y)ImGui::SetWindowPos(clamped);
    return expanded;
}
static std::unordered_map<uint32_t,cJSON*> panelEntityIndex;
static uint64_t panelEntityRevision=~uint64_t(0);
static cJSON* panelFind(App&a,uint32_t id){
    if(panelEntityRevision!=a.doc.revision){panelEntityIndex.clear();auto*entities=cJSON_GetObjectItemCaseSensitive(a.doc.scene,"entities");for(auto*e=entities?entities->child:nullptr;e;e=e->next)panelEntityIndex[entityId(e)]=e;panelEntityRevision=a.doc.revision;}
    auto found=panelEntityIndex.find(id);return found==panelEntityIndex.end()?nullptr:found->second;
}
static void buildHierarchy(App&a){
    if(a.hierarchyRevision==a.doc.revision)return;a.hierarchy={};auto*entities=cJSON_GetObjectItemCaseSensitive(a.doc.scene,"entities");
    for(auto*e=entities?entities->child:nullptr;e;e=e->next){std::string name=edString(e,"name","Unnamed object");Folder*folder=&a.hierarchy;if(name.find(" / ")==std::string::npos)folder=&folder->children["Loose objects"];size_t at=0,next;while((next=name.find(" / ",at))!=std::string::npos){folder=&folder->children[name.substr(at,next-at)];at=next+3;}folder->entities.push_back(entityId(e));}a.hierarchyRevision=a.doc.revision;
}
static std::vector<uint32_t> previousHierarchyRows,currentHierarchyRows;
static uint32_t hierarchyAnchor=0;
static void entityRow(App&a,uint32_t id,bool full=false){
    auto*e=panelFind(a,id);if(!e)return;std::string path=edString(e,"name","Unnamed object"),name=shortObjectName(path);
    bool selected=std::find(a.viewport.selection.begin(),a.viewport.selection.end(),id)!=a.viewport.selection.end(),locked=boolValue(e,"editorLocked"),visible=boolValue(e,"visible",true);
    ImGui::PushID(int(id));auto at=ImGui::GetCursorScreenPos();float width=ImGui::GetContentRegionAvail().x;
    if(ImGui::Selectable("##object",selected,ImGuiSelectableFlags_AllowDoubleClick,{0,ui(25)})){
        auto&io=ImGui::GetIO();auto first=std::find(previousHierarchyRows.begin(),previousHierarchyRows.end(),hierarchyAnchor),last=std::find(previousHierarchyRows.begin(),previousHierarchyRows.end(),id);
        if(io.KeyShift&&first!=previousHierarchyRows.end()&&last!=previousHierarchyRows.end()){if(first>last)std::swap(first,last);if(!io.KeyCtrl)a.viewport.selection.clear();for(auto it=first;it<=last;++it)if(std::find(a.viewport.selection.begin(),a.viewport.selection.end(),*it)==a.viewport.selection.end())a.viewport.selection.push_back(*it);}else{a.select(id,io.KeyCtrl);hierarchyAnchor=id;}
        if(ImGui::IsMouseDoubleClicked(0))a.viewport.focusSelection();
    }
    ImU32 color=ImGui::GetColorU32(visible?ImGuiCol_Text:ImGuiCol_TextDisabled);drawIcon(locked?Icon::Lock:visible?Icon::Box:Icon::EyeOff,{at.x+ui(2),at.y+ui(4)},ui(16),color);
    ImGui::GetWindowDrawList()->AddText({at.x+ui(25),at.y+ui(4)},color,fitLabel(name,width-ui(28)).c_str());help(path);
    if(ImGui::BeginPopupContextItem("object-actions")){if(!selected)a.select(id);if(ImGui::MenuItem("Focus","F"))a.viewport.focusSelection();if(ImGui::MenuItem("Select assembly"))a.viewport.selection=a.doc.assembly(id);if(ImGui::MenuItem("Duplicate","Ctrl+D"))a.duplicate();if(ImGui::MenuItem(visible?"Hide":"Show"))setSelectedFlag(a,"visible",!visible);if(ImGui::MenuItem(locked?"Unlock":"Lock"))setSelectedFlag(a,"editorLocked",!locked);ImGui::Separator();if(ImGui::MenuItem("Delete","Delete",false,!locked))a.erase();ImGui::EndPopup();}ImGui::PopID();
}
static void folderRows(App&a,Folder&folder,const std::string&prefix="",int depth=0){
    for(auto&[name,child]:folder.children){ImGui::PushID((prefix+name).c_str());bool open=ImGui::TreeNodeEx(name.c_str(),ImGuiTreeNodeFlags_SpanAvailWidth|(depth==0?ImGuiTreeNodeFlags_DefaultOpen:0));
        if(ImGui::BeginPopupContextItem("folder-actions")){if(ImGui::MenuItem("Select folder contents")){a.viewport.selection.clear();std::vector<Folder*>pending{&child};while(!pending.empty()){auto*f=pending.back();pending.pop_back();a.viewport.selection.insert(a.viewport.selection.end(),f->entities.begin(),f->entities.end());for(auto&c:f->children)pending.push_back(&c.second);}}ImGui::EndPopup();}
        if(open){folderRows(a,child,prefix+name+"/",depth+1);ImGui::TreePop();}ImGui::PopID();
    }currentHierarchyRows.insert(currentHierarchyRows.end(),folder.entities.begin(),folder.entities.end());ImGuiListClipper clip;clip.Begin(int(folder.entities.size()),ui(25)+ImGui::GetStyle().ItemSpacing.y);while(clip.Step())for(int i=clip.DisplayStart;i<clip.DisplayEnd;i++)entityRow(a,folder.entities[i]);
}
static void hierarchyPanel(App&a,float h){
    if(!a.showHierarchy)return;if(!overlayWindow(a,"Scene###hierarchy",a.showHierarchy,{ui(16),std::max(ui(88),a.toolbarBottom+ui(12))},{ui(240),std::min(ui(620),h-std::max(ui(88),a.toolbarBottom+ui(12))-ui(32))},{ui(220),ui(280)})){ImGui::End();return;}
    ImGui::SetNextItemWidth(-1);ImGui::InputTextWithHint("##find-object","Search objects",a.hierarchySearch,sizeof a.hierarchySearch);
    ImGui::Checkbox("Select assemblies",&a.viewport.selectAssembly);help("Select the complete imported asset, including its mesh parts and physics root.");ImGui::Separator();
    float footer=ui(30)+ImGui::GetTextLineHeight()+ImGui::GetStyle().ItemSpacing.y*4+ui(3);
    ImGui::BeginChild("##object-list",{0,std::max(ui(24),ImGui::GetContentRegionAvail().y-footer)},false);buildHierarchy(a);currentHierarchyRows.clear();
    if(*a.hierarchySearch){static std::vector<uint32_t> matches;static std::string search;static uint64_t revision=~uint64_t(0);if(search!=a.hierarchySearch||revision!=a.doc.revision){matches.clear();auto*entities=cJSON_GetObjectItemCaseSensitive(a.doc.scene,"entities");for(auto*e=entities?entities->child:nullptr;e;e=e->next)if(contains(edString(e,"name"),a.hierarchySearch))matches.push_back(entityId(e));search=a.hierarchySearch;revision=a.doc.revision;}currentHierarchyRows=matches;ImGuiListClipper clip;clip.Begin(int(matches.size()),ui(25)+ImGui::GetStyle().ItemSpacing.y);while(clip.Step())for(int i=clip.DisplayStart;i<clip.DisplayEnd;i++)entityRow(a,matches[i],true);}else folderRows(a,a.hierarchy);
    previousHierarchyRows=currentHierarchyRows;ImGui::EndChild();ImGui::Separator();ImGui::TextDisabled("%zu selected / %d objects",a.viewport.selection.size(),cJSON_GetArraySize(cJSON_GetObjectItemCaseSensitive(a.doc.scene,"entities")));
    ImGui::BeginDisabled(a.viewport.selection.empty());if(iconButton("duplicate",Icon::Copy,"Duplicate selection (Ctrl+D)"))a.duplicate();ImGui::SameLine();if(iconButton("delete",Icon::Trash,"Delete selection"))a.erase();ImGui::SameLine();if(iconButton("focus",Icon::Focus,"Focus selection (F)"))a.viewport.focusSelection();ImGui::EndDisabled();ImGui::End();
}

static bool fieldWidget(App&a,cJSON*parent,cJSON*value,const std::string&key,int depth=0){
    bool modified=false;ImGui::PushID(key.c_str());ImGui::SetNextItemWidth(-1);
    auto keyLower=lower(key);auto*reference=cJSON_IsNumber(value)&&(keyLower.find("entity")!=std::string::npos||keyLower=="root"||keyLower=="controller"||keyLower=="vehicle")?a.doc.find(uint32_t(value->valuedouble)):nullptr;
    if(reference){label(propertyLabel(key).c_str());std::string name=shortObjectName(edString(reference,"name","Object"))+"  #"+std::to_string(entityId(reference));if(ImGui::Button(fitLabel(name,ImGui::GetContentRegionAvail().x-ui(20)).c_str(),{-1,ui(28)}))a.select(entityId(reference));help(edString(reference,"name"));}
    else if(cJSON_IsNumber(value)){float v=float(value->valuedouble);label(propertyLabel(key).c_str());bool hit=ImGui::DragFloat("##value",&v,.05f,0,0,"%.4g");if(ImGui::IsItemActivated())a.doc.checkpoint("Change "+key);if(hit){cJSON_SetNumberValue(value,v);modified=true;}}
    else if(cJSON_IsBool(value)){bool v=cJSON_IsTrue(value);bool hit=ImGui::Checkbox(propertyLabel(key).c_str(),&v);if(hit){a.doc.checkpoint("Change "+key);setBool(parent,key.c_str(),v);modified=true;}}
    else if(cJSON_IsString(value)){char b[1024];snprintf(b,sizeof b,"%s",value->valuestring);label(propertyLabel(key).c_str());bool hit=ImGui::InputText("##value",b,sizeof b);if(ImGui::IsItemActivated())a.doc.checkpoint("Change "+key);if(hit){cJSON_SetValuestring(value,b);modified=true;}}
    else if(cJSON_IsArray(value)&&cJSON_GetArraySize(value)<=4&&cJSON_IsNumber(value->child)){int n=cJSON_GetArraySize(value);float v[4]{};for(int i=0;i<n;i++)v[i]=float(cJSON_GetArrayItem(value,i)->valuedouble);label(propertyLabel(key).c_str());bool color=contains(key,"color")||contains(key,"tint");bool hit=color&&n==4?ImGui::ColorEdit4("##value",v,ImGuiColorEditFlags_Float):color&&n==3?ImGui::ColorEdit3("##value",v,ImGuiColorEditFlags_Float):ImGui::DragScalarN("##value",ImGuiDataType_Float,v,n,.025f,nullptr,nullptr,"%.3f");if(ImGui::IsItemActivated())a.doc.checkpoint("Change "+key);if(hit){for(int i=0;i<n;i++)cJSON_SetNumberValue(cJSON_GetArrayItem(value,i),v[i]);modified=true;}}
    else if((cJSON_IsObject(value)||cJSON_IsArray(value))&&depth<5){if(ImGui::TreeNodeEx(propertyLabel(key).c_str(),ImGuiTreeNodeFlags_SpanAvailWidth)){int i=0;for(auto*v=value->child;v;){auto*next=v->next;modified|=fieldWidget(a,value,v,v->string?v->string:std::to_string(i++),depth+1);v=next;}ImGui::TreePop();}}
    ImGui::PopID();return modified;
}

static bool transformRow(App&a,const char*name,float*value,float speed,const char*format,float minimum=0,float maximum=0){
    bool changed=false;ImGui::PushID(name);ImGui::TableNextRow();ImGui::TableSetColumnIndex(0);ImGui::AlignTextToFramePadding();ImGui::TextUnformatted(name);
    for(int axis=0;axis<3;axis++){ImGui::TableSetColumnIndex(axis+1);ImGui::PushID(axis);ImGui::SetNextItemWidth(-1);bool hit=ImGui::DragFloat("##axis",&value[axis],speed,minimum,maximum,format);if(ImGui::IsItemActivated())a.doc.checkpoint(std::string("Change ")+name);changed|=hit;ImGui::PopID();}ImGui::PopID();return changed;
}
static void inspectorPanel(App&a,float w,float h){
    if(!a.showInspector)return;if(!overlayWindow(a,"Inspector###inspector",a.showInspector,{w-ui(336),std::max(ui(88),a.toolbarBottom+ui(12))},{ui(320),std::min(ui(650),h-std::max(ui(88),a.toolbarBottom+ui(12))-ui(32))},{ui(300),ui(300)})){ImGui::End();return;}
    a.viewport.selection.erase(std::remove_if(a.viewport.selection.begin(),a.viewport.selection.end(),[&](uint32_t id){return !a.doc.find(id);}),a.viewport.selection.end());
    if(a.viewport.selection.empty()){ImGui::TextDisabled("Nothing selected");ImGui::Spacing();ImGui::TextWrapped("Click an object in the world or Scene panel to edit it.");if(skinTextButton("browse","Browse assets",{0,ui(28)}))a.showAssets=true;ImGui::End();return;}
    auto*e=a.doc.find(a.viewport.selection.front());std::string fullName=edString(e,"name","Unnamed object"),leaf=shortObjectName(fullName);auto slash=fullName.rfind(" / ");std::string prefix=slash==std::string::npos?"":fullName.substr(0,slash+3);
    if(!prefix.empty()){ImGui::TextDisabled("%s",fitLabel(prefix.substr(0,prefix.size()-3),ImGui::GetContentRegionAvail().x).c_str());help(fullName);}
    bool locked=boolValue(e,"editorLocked"),shown=boolValue(e,"visible",true);char name[512];snprintf(name,sizeof name,"%s",leaf.c_str());ImGui::SetNextItemWidth(-1);bool renamed=ImGui::InputText("##name",name,sizeof name);help(fullName);if(ImGui::IsItemActivated())a.doc.checkpoint("Rename object");if(renamed){cJSON_ReplaceItemInObjectCaseSensitive(e,"name",cJSON_CreateString((prefix+name).c_str()));a.doc.changed();a.sync();}
    ImGui::TextDisabled("%zu selected  /  #%u",a.viewport.selection.size(),entityId(e));
    if(iconButton("visible",shown?Icon::Eye:Icon::EyeOff,shown?"Hide selection":"Show selection",shown))setSelectedFlag(a,"visible",!shown);ImGui::SameLine();if(iconButton("locked",locked?Icon::Lock:Icon::Unlock,locked?"Unlock selection":"Lock selection",locked))setSelectedFlag(a,"editorLocked",!locked);ImGui::SameLine();if(iconButton("focus",Icon::Focus,"Focus selection (F)"))a.viewport.focusSelection();ImGui::SameLine();if(iconButton("duplicate",Icon::Copy,"Duplicate selection (Ctrl+D)"))a.duplicate();ImGui::SameLine();if(iconButton("delete",Icon::Trash,"Delete selection"))a.erase();
    if(a.viewport.selection.empty()){ImGui::End();return;}e=a.doc.find(a.viewport.selection.front());if(!e){ImGui::End();return;}locked=boolValue(e,"editorLocked");ImGui::Separator();
    if(a.viewport.mode==EditorMode::Play){if(ImGui::SmallButton("Capture simulated transforms")){if(a.viewport.applySelectedRuntimeTransforms())a.toast("Selected runtime transforms captured");else a.toast(a.doc.error);}help("Preserve physics movement for only the selected objects. Deliberate builder edits already persist when Play stops.");}
    ImGui::BeginDisabled(locked);
    if(skinSectionHeader("Transform",ImGuiTreeNodeFlags_DefaultOpen)){
        float position[3],scale[3],rotation[4],angles[3];readVector(e,"position",position,3);readVector(e,"scale",scale,3,1);readVector(e,"rotation",rotation,4);if(!cJSON_GetObjectItemCaseSensitive(e,"rotation"))rotation[3]=1;quaternionEuler(rotation,angles);float before[3];std::copy(position,position+3,before);
        bool moved=false,rotated=false,scaled=false;
        if(ImGui::BeginTable("##transform-grid",4,ImGuiTableFlags_SizingStretchSame|ImGuiTableFlags_NoPadOuterX)){
            ImGui::TableSetupColumn("Property",ImGuiTableColumnFlags_WidthFixed,ui(60));for(const char*axis:{"X","Y","Z"})ImGui::TableSetupColumn(axis,ImGuiTableColumnFlags_WidthStretch);
            ImGui::TableNextRow();const char*axes[]={"X","Y","Z"};const ImVec4 colors[]={coral,teal,{.4f,.7f,1.f,1.f}};for(int axis=0;axis<3;axis++){ImGui::TableSetColumnIndex(axis+1);ImGui::TextColored(colors[axis],"%s",axes[axis]);}
            moved=transformRow(a,"Position",position,.025f,"%.3f");rotated=transformRow(a,"Rotation",angles,.5f,"%.1f");scaled=transformRow(a,"Scale",scale,.01f,"%.3f",.001f,1000);ImGui::EndTable();
        }
        if(moved||rotated||scaled){if(rotated)eulerQuaternion(angles,rotation);std::vector<EditorDocument::Transform> edits;for(auto id:a.viewport.selection){auto*item=a.doc.find(id);if(!item||boolValue(item,"editorLocked"))continue;EditorDocument::Transform edit{id,{},{},{}};if(moved){float other[3];readVector(item,"position",other,3);for(int k=0;k<3;k++)other[k]+=position[k]-before[k];edit.position={other,other+3};}if(rotated)edit.rotation={rotation,rotation+4};if(scaled)edit.scale={scale,scale+3};edits.push_back(std::move(edit));}if(!a.doc.setTransforms(edits))a.toast(a.doc.error);a.sync();}
        if(skinTextButton("drop","Drop to ground",{0,ui(28)})){if(!a.viewport.dropSelection(a.burial))a.toast("No supporting surface below selection");}help("Ground the selection using actual model bounds. The sink setting can bury roots.");ImGui::SameLine();ImGui::SetNextItemWidth(std::max(ui(55),ImGui::GetContentRegionAvail().x));ImGui::DragFloat("##sink",&a.burial,.01f,-5,5,"Sink %.2f m");
    }
    e=a.doc.find(a.viewport.selection.front());
    if(skinSectionHeader("Appearance",ImGuiTreeNodeFlags_DefaultOpen)){auto mesh=std::string(edString(e,"mesh","No mesh"));ImGui::TextDisabled("%s",fitLabel(mesh,ImGui::GetContentRegionAvail().x).c_str());help(mesh);bool changed=false;for(const char*key:{"material","tint","castShadows"})if(auto*value=cJSON_GetObjectItemCaseSensitive(e,key))changed|=fieldWidget(a,e,value,key);if(changed){a.doc.changed();a.sync();}}
    if(skinSectionHeader("Physics")){auto*body=cJSON_GetObjectItemCaseSensitive(e,"body");if(body){const char*type=edString(body,"type","static");const char*types[]={"static","dynamic","kinematic"};const char*labels[]={"Static scenery","Dynamic prop","Kinematic"};int current=strcmp(type,"dynamic")==0?1:strcmp(type,"kinematic")==0?2:0;ImGui::SetNextItemWidth(-1);if(ImGui::Combo("##motion",&current,labels,3)){a.doc.checkpoint("Change physics motion");cJSON_ReplaceItemInObjectCaseSensitive(body,"type",cJSON_CreateString(types[current]));a.doc.changed();a.sync();}bool changed=false;for(auto*value=body->child;value;){auto*next=value->next;if(value->string&&strcmp(value->string,"type"))changed|=fieldWidget(a,body,value,value->string);value=next;}if(changed){a.doc.changed();a.sync();}}else ImGui::TextWrapped("No physics body. Choose Static or Dynamic when placing an asset.");}
    if(skinSectionHeader("Components")){auto*components=cJSON_GetObjectItemCaseSensitive(e,"components");int i=0;for(auto*c=components?components->child:nullptr;c;c=c->next){ImGui::PushID(i++);if(ImGui::TreeNodeEx(edString(c,"type","Component"),ImGuiTreeNodeFlags_SpanAvailWidth)){bool changed=false;for(auto*value=c->child;value;){auto*next=value->next;if(value->string&&strcmp(value->string,"type"))changed|=fieldWidget(a,c,value,value->string);value=next;}if(changed){a.doc.changed();a.sync();}ImGui::TreePop();}ImGui::PopID();}if(!components||!components->child)ImGui::TextDisabled("No gameplay components");}
    ImGui::EndDisabled();ImGui::End();
}

static void updateAssetFilter(App&a){
    std::string key=std::string(a.assetSearch)+"|"+a.assetPack+"|"+a.assetCategory+(a.favoritesOnly?"F":"A")+(a.importedOnly?"I":"O")+std::to_string(a.assets.revision);if(!a.filterDirty&&key==a.assetFilterKey)return;
    a.assetFilterKey=key;a.filterDirty=false;a.visibleAssets.clear();for(size_t i=0;i<a.assets.items.size();i++){auto&asset=a.assets.items[i];if(a.importedOnly&&!asset.imported)continue;if(a.favoritesOnly&&!asset.favorite)continue;if(a.assetPack!="All packs"&&asset.pack!=a.assetPack)continue;if(a.assetCategory!="All types"&&asset.category!=a.assetCategory)continue;if(!contains(asset.name+" "+asset.id+" "+asset.category+" "+asset.pack,a.assetSearch))continue;a.visibleAssets.push_back(i);}
}
static float assetCardHeight(){return ui(88)+ImGui::GetTextLineHeight()*2+ui(20);}
static void beginAssetPlacement(App&a,size_t index){a.chooseAsset(index,true);a.showAssets=false;a.toast("Aim at a surface and click to place. Escape cancels.");}
static void assetCard(App&a,size_t index,float width){
    auto&asset=a.assets.items[index];ImGui::PushID(asset.id.c_str());bool selected=a.activeAsset==int(index);auto start=ImGui::GetCursorScreenPos();ImVec2 size{width,assetCardHeight()};auto*draw=ImGui::GetWindowDrawList();
    skinCard(start,size,selected);
    bool hit=ImGui::InvisibleButton("##card",size);if(hit)a.chooseAsset(index);
    if(ImGui::IsItemHovered()&&ImGui::IsMouseDoubleClicked(0)){if(asset.imported)beginAssetPlacement(a,index);else{a.assets.requestImport(index);a.toast("Importing "+asset.name);}}
    if(asset.imported&&ImGui::BeginDragDropSource()){ImGui::SetDragDropPayload("SYNTY_ASSET",&index,sizeof index);ImGui::TextUnformatted(asset.name.c_str());a.chooseAsset(index,true);a.dragPlacement=true;ImGui::EndDragDropSource();}
    if(ImGui::IsItemHovered(ImGuiHoveredFlags_DelayNormal)){ImGui::BeginTooltip();ImGui::TextUnformatted(asset.name.c_str());ImGui::TextDisabled("%s / %s",asset.pack.c_str(),asset.category.c_str());ImGui::Text("%.2f x %.2f x %.2f m",asset.max[0]-asset.min[0],asset.max[1]-asset.min[1],asset.max[2]-asset.min[2]);ImGui::TextUnformatted(asset.imported?"Double-click to place":"Double-click to import");ImGui::EndTooltip();}
    a.assets.requestThumbnail(index);auto*texture=a.textures.get(asset.thumbnailPath);float imageHeight=ui(88);
    if(texture){float fit=std::min((width-ui(12))/texture->w,(imageHeight-ui(8))/texture->h);ImVec2 minimum{start.x+(width-texture->w*fit)*.5f,start.y+(imageHeight-texture->h*fit)*.5f};draw->AddImage((ImTextureID)(intptr_t)texture->view,minimum,{minimum.x+texture->w*fit,minimum.y+texture->h*fit});}
    else drawIcon(Icon::Box,{start.x+(width-ui(32))*.5f,start.y+ui(26)},ui(32),ImGui::GetColorU32(ImGuiCol_TextDisabled));
    float textX=start.x+ui(7),textY=start.y+imageHeight+ui(3);draw->PushClipRect(start,{start.x+size.x,start.y+size.y},true);
    draw->AddText({textX,textY},ImGui::GetColorU32(ImGuiCol_Text),fitLabel(asset.name,width-ui(14)).c_str());
    draw->AddText({textX,textY+ImGui::GetTextLineHeight()+ui(3)},ImGui::GetColorU32(ImGuiCol_TextDisabled),fitLabel(asset.imported?asset.category:"Owned source",width-ui(14)).c_str());draw->PopClipRect();
    if(asset.favorite)drawIcon(Icon::Star,{start.x+width-ui(23),start.y+ui(5)},ui(16),ImGui::ColorConvertFloat4ToU32(gold));ImGui::PopID();
}
static void assetGrid(App&a,float height){
    ImGui::BeginChild("##asset-grid",{0,std::max(ui(80),height)},false);float gap=ImGui::GetStyle().ItemSpacing.x;float available=ImGui::GetContentRegionAvail().x;int columns=std::max(1,int((available+gap)/(ui(126)+gap)));float cardWidth=(available-gap*(columns-1))/columns;int rows=(int(a.visibleAssets.size())+columns-1)/columns;
    ImGuiListClipper clip;clip.Begin(rows,assetCardHeight()+ImGui::GetStyle().ItemSpacing.y);while(clip.Step())for(int row=clip.DisplayStart;row<clip.DisplayEnd;row++){for(int column=0;column<columns;column++){int index=row*columns+column;if(index>=int(a.visibleAssets.size()))break;if(column)ImGui::SameLine();assetCard(a,a.visibleAssets[index],cardWidth);}}
    if(a.visibleAssets.empty()){ImGui::TextWrapped("No matching assets.");if(ImGui::Button("Clear filters")){a.assetSearch[0]=0;a.assetPack="All packs";a.assetCategory="All types";a.favoritesOnly=false;a.filterDirty=true;}ImGui::TextWrapped("Turn off Imported to search every owned source pack.");}ImGui::EndChild();
}
static void placementSettings(App&a){
    if(a.activeAsset<0||a.activeAsset>=int(a.assets.items.size()))return;auto&asset=a.assets.items[a.activeAsset];ImGui::TextWrapped("%s",asset.name.c_str());ImGui::TextDisabled("%.2f x %.2f x %.2f m",asset.max[0]-asset.min[0],asset.max[1]-asset.min[1],asset.max[2]-asset.min[2]);
    if(asset.imported){if(skinTextButton("place","Place",{ui(84),ui(30)},true))beginAssetPlacement(a,size_t(a.activeAsset));ImGui::SameLine();ImGui::BeginDisabled(a.viewport.selection.empty());if(iconButton("replace",Icon::Box,"Replace the selected asset, preserving placement")){if(a.assets.replace(a.doc,a.viewport.selection.front(),a.activeAsset)){a.sync();a.toast("Asset replaced");}else a.toast(a.assets.error);}ImGui::EndDisabled();}
    else if(skinTextButton("import","Import",{ui(84),ui(30)},true)){a.assets.requestImport(a.activeAsset);a.toast("Importing "+asset.name);}
    ImGui::SameLine();if(iconButton("favorite",Icon::Star,asset.favorite?"Remove favorite":"Add favorite",asset.favorite)){a.assets.favorite(a.activeAsset,!asset.favorite);a.filterDirty=true;}
    if(!asset.imported){ImGui::TextWrapped("This source belongs to an owned Synty pack. Import it to create the project model and preview.");return;}
    ImGui::Separator();
    if(ImGui::BeginTable("##placement-properties",2,ImGuiTableFlags_SizingStretchProp|ImGuiTableFlags_NoPadOuterX)){
        ImGui::TableSetupColumn("Property",ImGuiTableColumnFlags_WidthFixed,ui(76));ImGui::TableSetupColumn("Value",ImGuiTableColumnFlags_WidthStretch);
        auto row=[&](const char*name){ImGui::TableNextRow();ImGui::TableSetColumnIndex(0);ImGui::AlignTextToFramePadding();ImGui::TextUnformatted(name);ImGui::TableSetColumnIndex(1);ImGui::SetNextItemWidth(-1);};
        row("Surface");const char*surfaces[]={"Automatic","Floor","Wall","Ceiling"};ImGui::Combo("##surface",&a.surfaceMode,surfaces,4);help("Automatic follows the surface you point at. Wall keeps the asset upright with its back against the wall.");
        row("Rotation");ImGui::DragFloat("##yaw",&a.placementYaw,1,-360,360,"%.0f deg");help("Rotation in the mounting plane. Zero keeps a wall prop upright.");
        row("Scale");ImGui::DragFloat("##scale",&a.placementScale,.01f,.01f,100,"%.2f");
        row("Gap");ImGui::DragFloat("##offset",&a.offset,.001f,0,1,"%.3f m");help("Small clearance between the back of the model and its supporting surface.");
        row("Sink");ImGui::DragFloat("##burial",&a.burial,.01f,-5,5,"%.2f m");help("Positive values sink floor props into the ground, useful for tree roots.");
        row("Physics");const char*physics[]={"None","Static","Dynamic"};ImGui::Combo("##physics",&a.physics,physics,3);
        row("Front axis");const char*axes[]={"Automatic","+Z","-Z","+X","-X","+Y","-Y"};ImGui::Combo("##front",&a.mountingAxis,axes,7);help("Choose the model's visible front if an asset faces the wrong way on a wall.");
        ImGui::EndTable();
    }
}
static void browserPanel(App&a,float w,float h){
    if(!a.showAssets)return;float width=std::min(ui(1000),w-ui(32)),height=std::min(ui(420),h-ui(100));
    if(!overlayWindow(a,"Assets###assets",a.showAssets,{(w-width)*.5f,h-height-ui(16)},{width,height},{ui(440),ui(300)})){ImGui::End();return;}
    ImGui::SetNextItemWidth(std::max(ui(100),ImGui::GetContentRegionAvail().x-ui(38)));ImGui::InputTextWithHint("##asset-search","Search assets: clock, chair, palm...",a.assetSearch,sizeof a.assetSearch);ImGui::SameLine();if(iconButton("clear-search",Icon::Close,"Clear search")){a.assetSearch[0]=0;a.filterDirty=true;}
    static std::set<std::string>packs,categories;static uint64_t packRevision=~uint64_t(0);static bool importedFilter=false;if(packRevision!=a.assets.revision||importedFilter!=a.importedOnly){packs.clear();categories.clear();for(auto&asset:a.assets.items)if(!a.importedOnly||asset.imported){packs.insert(asset.pack);categories.insert(asset.category);}packRevision=a.assets.revision;importedFilter=a.importedOnly;}
    if(ImGui::BeginTable("##asset-filters",4,ImGuiTableFlags_SizingStretchProp|ImGuiTableFlags_NoPadOuterX)){
        ImGui::TableSetupColumn("Pack",ImGuiTableColumnFlags_WidthStretch);ImGui::TableSetupColumn("Category",ImGuiTableColumnFlags_WidthStretch);ImGui::TableSetupColumn("Imported",ImGuiTableColumnFlags_WidthFixed,ui(96));ImGui::TableSetupColumn("Favorites",ImGuiTableColumnFlags_WidthFixed,ui(30));
        ImGui::TableNextRow();ImGui::TableNextColumn();ImGui::SetNextItemWidth(-1);if(ImGui::BeginCombo("##pack",a.assetPack.c_str())){if(ImGui::Selectable("All packs",a.assetPack=="All packs"))a.assetPack="All packs";for(auto&pack:packs)if(ImGui::Selectable(pack.c_str(),a.assetPack==pack))a.assetPack=pack;ImGui::EndCombo();}
        ImGui::TableNextColumn();ImGui::SetNextItemWidth(-1);if(ImGui::BeginCombo("##category",a.assetCategory.c_str())){if(ImGui::Selectable("All types",a.assetCategory=="All types"))a.assetCategory="All types";for(auto&type:categories)if(ImGui::Selectable(type.c_str(),a.assetCategory==type))a.assetCategory=type;ImGui::EndCombo();}
        ImGui::TableNextColumn();ImGui::Checkbox("Imported",&a.importedOnly);help("Turn off to browse every owned Synty source pack.");ImGui::TableNextColumn();if(iconButton("favorites",Icon::Star,"Show favorites",a.favoritesOnly))a.favoritesOnly=!a.favoritesOnly;ImGui::EndTable();
    }
    updateAssetFilter(a);bool selected=a.activeAsset>=0&&a.activeAsset<int(a.assets.items.size());float bodyHeight=std::max(ui(100),ImGui::GetContentRegionAvail().y-ImGui::GetTextLineHeight()-ImGui::GetStyle().ItemSpacing.y*2);
    if(selected&&ImGui::GetContentRegionAvail().x>=ui(720)){
        if(ImGui::BeginTable("##asset-workspace",2,ImGuiTableFlags_Resizable|ImGuiTableFlags_SizingStretchProp|ImGuiTableFlags_NoPadOuterX)){
            ImGui::TableSetupColumn("Models",ImGuiTableColumnFlags_WidthStretch);ImGui::TableSetupColumn("Placement",ImGuiTableColumnFlags_WidthFixed,ui(260));ImGui::TableNextRow();ImGui::TableNextColumn();assetGrid(a,bodyHeight);ImGui::TableNextColumn();ImGui::BeginChild("##placement-details",{0,bodyHeight},true);placementSettings(a);ImGui::EndChild();ImGui::EndTable();
        }
    }else if(selected){float details=std::max(ui(100),bodyHeight*.42f);assetGrid(a,bodyHeight-details-ImGui::GetStyle().ItemSpacing.y);ImGui::BeginChild("##placement-details",{0,details},true);placementSettings(a);ImGui::EndChild();}
    else assetGrid(a,bodyHeight);
    ImGui::TextDisabled("%zu results  /  Double-click to place or import",a.visibleAssets.size());ImGui::End();
}
