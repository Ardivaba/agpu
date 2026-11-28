/* Readback acceptance against the complete native renderer. Never substitutes a CPU LOD selector.
 * Source-reference bypass uses the same original asset, G# hooks, view and material pipeline. */
#include "scene/scene_internal.h"
#include "scene/scene_vg.h"
#include "scene/scene_vg_gpu.h"
#include "sgpu.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>
sg_scene* sg_scene_module_get(sg_game* game);
static unsigned failures;
static unsigned component_errors;
#define CHECK(v,...) do{bool passed=(v);printf(passed?"ok ":"FAIL ");printf(__VA_ARGS__);puts("");if(!passed)failures++;}while(0)
typedef struct capture {uint32_t w,h;uint16_t* hdr;uint32_t* ids;float* depth;float* shadow;size_t shadow_count;} capture;
static void logfn(void* user,int32_t level,const char* message){(void)user;if(level>=SG_LOG_WARN)printf("[%d] %s\n",level,message);if(level>=SG_LOG_ERROR&&(strstr(message,"module components:")||strstr(message,"components: reload failed")))component_errors++;}
static float half(uint16_t h){if((h&0x7c00u)==0x7c00u)return(h&1023u)?NAN:((h&0x8000u)?-INFINITY:INFINITY);float v=(h&0x7c00u)==0?ldexpf((float)(h&1023u),-24):ldexpf(1.0f+(float)(h&1023u)/1024.0f,(int)((h>>10)&31u)-15);return(h&0x8000u)?-v:v;}
static void release(capture* p){free(p->hdr);free(p->ids);free(p->depth);free(p->shadow);memset(p,0,sizeof(*p));}
static bool grab(sg_scene* scene,const void* key,capture* p){
 const sg_scene_targets* t=key?sg_scene_get_view_targets(scene,key):sg_scene_get_targets(scene);if(!t)return false;
 p->w=t->width;p->h=t->height;size_t n=(size_t)p->w*p->h;p->hdr=malloc(n*8);p->ids=malloc(n*8);p->depth=malloc(n*4);
 if(!p->hdr||!p->ids||!p->depth)return false;
 if(sg_scene_read_target(scene,t->hdr,p->hdr,n*8)||sg_scene_read_target(scene,t->ids,p->ids,n*8)||sg_scene_read_target(scene,t->depth,p->depth,n*4))return false;
 if(scene->shadow.image){p->shadow_count=(size_t)scene->shadow.width*scene->shadow.height;p->shadow=malloc(p->shadow_count*4);if(!p->shadow||sg_scene_read_target(scene,&scene->shadow,p->shadow,p->shadow_count*4))return false;}
 return true;
}
static void camera(sg_scene* scene,float x,float distance){float eye[3]={x,distance,distance},target[3]={x,0,0};sg_scene_set_camera_lookat(scene,eye,target,60,.1f,600);
 // Gameplay's scene module clears editor overrides every frame. Drive its actual
 // GPU camera, preserving the authored look-down45degree rotation.
 gpu_camera state;CHECK(sg_immediate_download(scene->ctx,&scene->camera_gpu,0,&state,sizeof(state))==SG_OK,"read gameplay camera");state.position[0]=x;state.position[1]=distance;state.position[2]=distance;state.position[3]=1;state.params[0]=60;state.params[1]=.1f;state.params[2]=600;CHECK(sg_immediate_upload(scene->ctx,&scene->camera_gpu,0,&state,sizeof(state))==SG_OK,"set gameplay camera");}
static bool frame(sg_game* game,sg_view* view){return sg_game_update(game,1.0/60.0)==SG_OK&&sg_game_render(game,view)==SG_OK;}
static void observed_camera(sg_scene*scene,float x,float distance){gpu_camera state;scene_frame frame_data;CHECK(sg_immediate_download(scene->ctx,&scene->camera_gpu,0,&state,sizeof(state))==SG_OK&&sg_immediate_download(scene->ctx,&scene->frame_ubo,0,&frame_data,sizeof(frame_data))==SG_OK,"read camera observation");CHECK(state.position[3]>0&&fabsf(state.position[0]-x)<.001f&&fabsf(state.position[1]-distance)<.001f&&fabsf(state.position[2]-distance)<.001f,"actual GPU camera matches requested pose (%.3f %.3f %.3f,enabled%.1f)",state.position[0],state.position[1],state.position[2],state.position[3]);printf("VG_TEST_CAMERA {\"gpu\":[%.6g,%.6g,%.6g],\"frame\":[%.6g,%.6g,%.6g]}\n",state.position[0],state.position[1],state.position[2],frame_data.camera_pos[0],frame_data.camera_pos[1],frame_data.camera_pos[2]);}
static void telemetry(sg_scene* scene,const char* name){scene_vg_stats s;scene_vg_get_stats(scene,&s);printf("VG_TEST_STATS {\"stage\":\"%s\",\"pool\":%u,\"pinned\":%u,\"resident\":%u,\"requests\":%u,\"uploads\":%u,\"evictions\":%u,\"ioErrors\":%u,\"requestOverflows\":%u,\"retired\":%u,\"completedSerial\":%llu,\"reusedSerial\":%llu,\"gpuEpoch\":%u,\"triangles\":%u,\"candidates\":%u,\"fallbackInstances\":%u,\"overflow\":%u,\"draws\":%u,\"pass0Candidates\":%u,\"revealed\":%u,\"occlusionRejects\":%u}\n",name,s.pool_slots,s.pinned_pages,s.resident_pages,s.page_requests,s.page_uploads,s.page_evictions,s.io_errors,s.request_overflows,s.retired_slots,(unsigned long long)s.completed_serial,(unsigned long long)s.last_reused_serial,s.gpu_epoch,s.gpu[0],s.gpu[1],s.gpu[2],s.gpu[3],s.gpu[4],s.gpu[5],s.gpu[6],s.gpu[7]);}
static bool frames(sg_game* game,sg_view* view,unsigned count){
 sg_scene* scene=sg_scene_module_get(game);
 for(unsigned i=0;i<count;i++){if(!frame(game,view)||component_errors)return false;scene_vg_stats s;scene_vg_get_stats(scene,&s);if(s.io_errors||s.resident_pages>s.pool_slots||s.last_reused_serial>s.completed_serial){telemetry(scene,"invariant-failure");CHECK(false,"streamer error/budget/fence invariant at frame%u",i);return false;}}
 return true;
}
static void dump_bytes(const char*out,const char*label,const char*part,const void*bytes,size_t size){char file[2048];snprintf(file,sizeof(file),"%s/%s-%s.bin",out,label,part);FILE*f=fopen(file,"wb");CHECK(f&&fwrite(bytes,1,size,f)==size,"write diagnostic %s/%s",label,part);if(f)fclose(f);}
static void diagnostics(sg_scene*scene,const capture*p,const char*out,const char*label){
 if(!p->hdr)return;size_t n=(size_t)p->w*p->h;dump_bytes(out,label,"hdr-f16",p->hdr,n*8);dump_bytes(out,label,"ids-u32",p->ids,n*8);dump_bytes(out,label,"depth-f32",p->depth,n*4);if(p->shadow)dump_bytes(out,label,"shadow-f32",p->shadow,p->shadow_count*4);
 scene_frame frame_data;CHECK(sg_immediate_download(scene->ctx,&scene->frame_ubo,0,&frame_data,sizeof(frame_data))==SG_OK,"read frame constants");dump_bytes(out,label,"frame",&frame_data,sizeof(frame_data));
 sg_scene_draw_data dd;bool vg=sg_scene_get_virtual_draw_data(scene,&dd);if(!vg)sg_scene_get_draw_data(scene,&dd);sg_bind bindings[2]={{.binding=9,.buffer=&scene->draws},{.binding=10,.buffer=&scene->counts}};if(vg)scene_vg_bindings(scene,bindings,2);sg_buffer*cb=bindings[1].buffer,*db=bindings[0].buffer;uint32_t lists=(uint32_t)(cb->size/4),*counts=calloc(lists,4);
 if(counts&&sg_immediate_download(scene->ctx,cb,0,counts,(size_t)lists*4)==SG_OK){dump_bytes(out,label,"draw-counts",counts,(size_t)lists*4);for(uint32_t list=0;list<lists;list++)if(counts[list]){uint32_t count=counts[list]>dd.draw_cap?dd.draw_cap:counts[list];VkDrawIndexedIndirectCommand*commands=calloc(count,sizeof(*commands));if(commands&&sg_immediate_download(scene->ctx,db,(uint64_t)list*dd.draw_cap*20,commands,(size_t)count*20)==SG_OK){uint64_t triangles=0;for(uint32_t i=0;i<count;i++)triangles+=(uint64_t)commands[i].indexCount*commands[i].instanceCount/3;printf("VG_TEST_DRAW_LIST {\"capture\":\"%s\",\"list\":%u,\"draws\":%u,\"triangles\":%llu}\n",label,list,count,(unsigned long long)triangles);char part[64];snprintf(part,sizeof(part),"list-%u",list);dump_bytes(out,label,part,commands,(size_t)count*20);}free(commands);}}
 free(counts);printf("VG_TEST_CAPTURE {\"capture\":\"%s\",\"width\":%u,\"height\":%u,\"shadowWidth\":%u,\"shadowHeight\":%u,\"frameBytes\":%llu}\n",label,p->w,p->h,scene->shadow.width,scene->shadow.height,(unsigned long long)sizeof(frame_data));
}
static void compare(const capture* expected,const capture* actual,bool exact,const char* label){
 CHECK(expected->w==actual->w&&expected->h==actual->h,"%s dimensions",label);if(expected->w!=actual->w||expected->h!=actual->h)return;
 size_t n=(size_t)expected->w*expected->h,covered=0,holes=0,ids=0,depth=0,hdr=0;double depth_sum=0,hdr_sum=0;float depth_max=0,hdr_max=0;
 for(size_t i=0;i<n;i++){
  if(expected->ids[i*2]!=actual->ids[i*2])ids++;
  float dd=fabsf(expected->depth[i]-actual->depth[i]);depth_sum+=dd;if(dd>depth_max)depth_max=dd;if(!isfinite(actual->depth[i])||dd>1e-6f)depth++;
  bool bad_hdr=false;for(int k=0;k<3;k++){float d=fabsf(half(expected->hdr[i*4+k])-half(actual->hdr[i*4+k]));hdr_sum+=d;if(d>hdr_max)hdr_max=d;if(!isfinite(half(actual->hdr[i*4+k]))||d>.004f)bad_hdr=true;}if(bad_hdr)hdr++;
 }
 // Erode the reference's entity coverage by8pixels. Coarse terrain can move silhouettes;
 // this interior must still be covered by that same physical mesh, even under overflow.
 const unsigned margin=exact?0:8;
 for(uint32_t y=margin;y+margin<expected->h;y++)for(uint32_t x=margin;x+margin<expected->w;x++){
  size_t i=(size_t)y*expected->w+x;uint32_t id=expected->ids[i*2];if(id!=11&&id!=12)continue;bool interior=true;
  for(int dy=-(int)margin;dy<=(int)margin;dy+=4)for(int dx=-(int)margin;dx<=(int)margin;dx+=4)if(expected->ids[((size_t)(y+dy)*expected->w+x+dx)*2]!=id)interior=false;
  if(interior){covered++;if(actual->ids[i*2]!=id)holes++;}
 }
 CHECK(covered>(exact?32u:500u)&&holes==0,"%s complete interior (%llu samples,%llu holes)",label,(unsigned long long)covered,(unsigned long long)holes);
 if(exact){CHECK(ids==0&&depth==0&&hdr==0,"%s source parity (ids%llu depth%llu hdr%llu)",label,(unsigned long long)ids,(unsigned long long)depth,(unsigned long long)hdr);
  size_t shadow_bad=0,shadow_coverage=0;double shadow_sum=0,shadow_square=0;float shadow_max=0;bool same=expected->shadow&&actual->shadow&&expected->shadow_count==actual->shadow_count;
  if(same)for(size_t i=0;i<expected->shadow_count;i++){float d=fabsf(expected->shadow[i]-actual->shadow[i]);shadow_sum+=d;shadow_square+=(double)d*d;if(d>shadow_max)shadow_max=d;if((expected->shadow[i]==0)!=(actual->shadow[i]==0))shadow_coverage++;if(!isfinite(actual->shadow[i])||d>1e-6f)shadow_bad++;}
  CHECK(same&&shadow_bad==0,"%s shadow source parity (%llu differences)",label,(unsigned long long)shadow_bad);
  printf("VG_TEST_DIFF {\"label\":\"%s\",\"depthMax\":%.9g,\"depthMean\":%.9g,\"hdrMax\":%.9g,\"hdrMean\":%.9g,\"shadowMax\":%.9g,\"shadowMean\":%.9g,\"shadowRms\":%.9g,\"shadowCoverageChanged\":%llu}\n",label,depth_max,depth_sum/n,hdr_max,hdr_sum/(n*3),shadow_max,same?shadow_sum/expected->shadow_count:0,same?sqrt(shadow_square/expected->shadow_count):0,(unsigned long long)shadow_coverage);
 }
}
static sg_game* load(sg_context*ctx,sg_view*view,const char* project,bool reference){
 _putenv_s("SGPU_VG_DISABLE",reference?"1":"");SetEnvironmentVariableA("SGPU_VG_DISABLE",reference?"1":NULL);sg_game* game=NULL;sg_game_desc gd={.size=sizeof(gd)};
 unsigned before=component_errors;sg_result result=sg_game_load(ctx,project,&gd,&game);if(result!=SG_OK){printf("VG_TEST_LOAD_FAILURE %s\n",game?sg_game_diagnostics(game):sg_last_error());if(game)sg_game_destroy(game);return NULL;}if(component_errors!=before){printf("VG_TEST_COMPONENT_FAILURE Refusing an incomplete shader-hook baseline\n");sg_game_destroy(game);return NULL;}if(reference){scene_vg_stats stats;scene_vg_get_stats(sg_scene_module_get(game),&stats);CHECK(stats.pinned_pages==0,"reference bypass has zero virtual roots");if(stats.pinned_pages){sg_game_destroy(game);return NULL;}}if(!frame(game,view)||component_errors){CHECK(false,"prime game modules before setting camera");sg_game_destroy(game);return NULL;}return game;
}
static void screenshot(sg_view* view,const char* output,const char* name){char file[2048];snprintf(file,sizeof(file),"%s/%s.png",output,name);CHECK(sg_view_screenshot(view,file)==SG_OK,"screenshot %s",name);}
static char* read_source(const char* file){FILE*f=fopen(file,"rb");if(!f)return NULL;if(fseek(f,0,SEEK_END)){fclose(f);return NULL;}long length=ftell(f);if(length<0||fseek(f,0,SEEK_SET)){fclose(f);return NULL;}char*text=malloc((size_t)length+1);if(text&&fread(text,1,(size_t)length,f)==(size_t)length)text[length]=0;else{free(text);text=NULL;}fclose(f);return text;}
static bool write_source(const char* file,const char* text){FILE*f=fopen(file,"wb");if(!f)return false;bool ok=fwrite(text,1,strlen(text),f)==strlen(text);return fclose(f)==0&&ok;}
static char* replace_text(const char*original,const char*needle,const char*replacement){const char*at=strstr(original,needle);if(!at)return NULL;size_t prefix=(size_t)(at-original),size=strlen(original)+strlen(replacement)-strlen(needle)+1;char*result=malloc(size);if(!result)return NULL;memcpy(result,original,prefix);strcpy(result+prefix,replacement);strcpy(result+prefix+strlen(replacement),at+strlen(needle));return result;}
static bool atomic_copy_revision(const char*source,const char*destination){char temporary[2048];snprintf(temporary,sizeof(temporary),"%s.new",destination);if(!CopyFileA(source,temporary,FALSE))return false;HANDLE file=CreateFileA(temporary,FILE_WRITE_ATTRIBUTES,0,NULL,OPEN_EXISTING,0,NULL);if(file==INVALID_HANDLE_VALUE)return false;FILETIME now;GetSystemTimeAsFileTime(&now);bool stamped=SetFileTime(file,NULL,NULL,&now);CloseHandle(file);return stamped&&MoveFileExA(temporary,destination,MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH);}
static void asset_reload(sg_game*game,sg_view*view,const char*project,const capture*baseline){
 char file[2048];snprintf(file,sizeof(file),"%s/scene.json",project);char*original=read_source(file);CHECK(original!=NULL,"read mesh descriptor for transactional reload");if(!original)return;
 const char*needle="../assets/dense-a.sgvg";char*broken=replace_text(original,needle,"reload-bad.sgvg");CHECK(broken!=NULL,"locate virtual asset descriptor");if(!broken){free(original);return;}
 scene_vg_stats initial;scene_vg_get_stats(sg_scene_module_get(game),&initial);
 bool edited=write_source(file,broken);CHECK(edited,"point descriptor at truncated SGVG");if(edited){sg_result r=sg_scene_load_file(sg_scene_module_get(game),file);CHECK(r!=SG_OK,"invalid replacement must report failure");sg_scene*scene=sg_scene_module_get(game);camera(scene,0,80);capture kept={0};CHECK(frames(game,view,8)&&grab(scene,NULL,&kept),"render old asset after rejected replacement");if(kept.hdr)compare(baseline,&kept,true,"rejected asset keeps previous complete geometry");release(&kept);}
 free(broken);
 for(int round=0;round<6;round++){
  char*revision=replace_text(original,needle,round%2?"reload-b.sgvg":"reload-a.sgvg");bool changed=revision&&write_source(file,revision);free(revision);CHECK(changed,"publish valid descriptor revision%u",round);if(!changed)break;
  sg_result r=sg_scene_load_file(sg_scene_module_get(game),file);CHECK(r==SG_OK,"replace resident asset revision%u: %s",round,r?sg_game_diagnostics(game):"ok");if(r!=SG_OK)break;
  sg_scene*scene=sg_scene_module_get(game);camera(scene,0,80);
  // Each replacement starts at its complete roots; geometric tolerance only while
  // demand restores leaves. No frame may have holes in the object's interior.
  for(int step=0;step<6;step++){capture transient={0};CHECK(frames(game,view,1)&&grab(scene,NULL,&transient),"replacement frame %u/%u",round,step);if(transient.hdr)compare(baseline,&transient,false,"replacement always has a complete cut");release(&transient);}
  capture ready={0};CHECK(frames(game,view,320)&&grab(scene,NULL,&ready),"settle replacement revision%u",round);if(ready.hdr)compare(baseline,&ready,true,"replacement returns to original finest cut");release(&ready);telemetry(scene,"asset-reloaded");scene_vg_stats current;scene_vg_get_stats(scene,&current);CHECK(current.pinned_pages==initial.pinned_pages&&current.resident_pages<=initial.resident_pages+2,"old roots and resident pages reclaimed (%u pinned,%u resident)",current.pinned_pages,current.resident_pages);
 }
 // Change content at an unchanged path and unchanged scene descriptor. A source
 // fingerprint must notice this; a no-op reload cannot pass the depth assertion.
 char*same=replace_text(original,needle,"reload-a.sgvg");if(same&&write_source(file,same)&&sg_scene_load_file(sg_scene_module_get(game),file)==SG_OK){
  sg_scene*scene=sg_scene_module_get(game);camera(scene,0,80);CHECK(frames(game,view,320),"settle stable-path original");char source[2048],destination[2048];snprintf(source,sizeof(source),"%s/../assets/dense-b.sgvg",project);snprintf(destination,sizeof(destination),"%s/reload-a.sgvg",project);
  CHECK(atomic_copy_revision(source,destination),"atomically replace geometry at the same file path");sg_result result=sg_scene_load_file(scene,file);CHECK(result==SG_OK,"explicit scene reload detects asset timestamp change");capture changed={0};camera(scene,0,80);CHECK(frames(game,view,320)&&grab(scene,NULL,&changed),"capture changed content at stable path");size_t different=0;if(changed.depth)for(size_t i=0;i<(size_t)baseline->w*baseline->h;i++)if(fabsf(changed.depth[i]-baseline->depth[i])>1e-6f)different++;CHECK(different>100,"same-path reload changes actual geometry (%llu pixels)",(unsigned long long)different);release(&changed);
  snprintf(source,sizeof(source),"%s/../assets/dense-a.sgvg",project);CHECK(atomic_copy_revision(source,destination),"restore original same-path asset bytes");CHECK(sg_scene_load_file(scene,file)==SG_OK,"reload same-path original geometry");camera(scene,0,80);capture restored_geometry={0};CHECK(frames(game,view,320)&&grab(scene,NULL,&restored_geometry),"capture restored same-path geometry");if(restored_geometry.hdr)compare(baseline,&restored_geometry,true,"same-path source restoration");release(&restored_geometry);
 }else CHECK(false,"load stable-path descriptor");free(same);
 bool restored=write_source(file,original);CHECK(restored,"restore original asset descriptor");if(restored){CHECK(sg_scene_load_file(sg_scene_module_get(game),file)==SG_OK,"reload original asset descriptor");sg_scene*scene=sg_scene_module_get(game);camera(scene,0,80);CHECK(frames(game,view,320),"settle final original asset");}
 free(original);
}
static void hot_reload(sg_game*game,sg_view*view,const char*project,const capture*baseline){
 char file[2048];snprintf(file,sizeof(file),"%s/Code/FixtureShade.gs",project);char*original=read_source(file);CHECK(original!=NULL,"read hot reload source");if(!original)return;
 const char*marker="CodeLift=0f",*at=strstr(original,marker),*replacement="CodeLift=39.37f";CHECK(at!=NULL,"find controlled source change");if(!at){free(original);return;}
 size_t prefix=(size_t)(at-original),size=strlen(original)+strlen(replacement)-strlen(marker)+1;char*changed=malloc(size);if(!changed){CHECK(false,"allocate edited source");free(original);return;}
 memcpy(changed,original,prefix);strcpy(changed+prefix,replacement);strcpy(changed+prefix+strlen(replacement),at+strlen(marker));
 bool edited=write_source(file,changed);CHECK(edited,"edit G# vertex and bounds functions together");
 if(edited){sg_result result=sg_game_reload(game);CHECK(result==SG_OK,"hot reload changed G# functions: %s",result?sg_game_diagnostics(game):"ok");if(result==SG_OK){sg_scene*scene=sg_scene_module_get(game);camera(scene,0,80);capture moved={0};CHECK(frames(game,view,160)&&grab(scene,NULL,&moved),"capture source-changing hot reload");size_t different=0;if(moved.depth)for(size_t i=0;i<(size_t)baseline->w*baseline->h;i++)if(fabsf(moved.depth[i]-baseline->depth[i])>1e-6f)different++;CHECK(different>100,"hot-reloaded vertex deformation is visible (%llu pixels)",(unsigned long long)different);release(&moved);}}
 // Always restore source, including failed compilation, so reruns have identical inputs.
 bool restored=write_source(file,original);CHECK(restored,"restore original G# source");if(restored){sg_result result=sg_game_reload(game);CHECK(result==SG_OK,"reload restored G# source");if(result==SG_OK){sg_scene*scene=sg_scene_module_get(game);camera(scene,0,80);capture shot={0};CHECK(frames(game,view,160)&&grab(scene,NULL,&shot),"capture restored shader/page state");if(shot.hdr)compare(baseline,&shot,true,"hot reload source restore");release(&shot);}}
 free(changed);free(original);
}
static void exact_case(sg_context*ctx,sg_view*view,const char*project,const char*out,bool lifecycle,bool source,bool alpha){
 capture baseline={0},actual={0},secondary_baseline={0};float secondary_vm[16]={0},secondary_pm[16]={0};sg_game* reference=load(ctx,view,project,true);CHECK(reference!=NULL,"load original source reference");if(!reference)return;
 camera(sg_scene_module_get(reference),0,source?28:80);CHECK(frames(reference,view,8)&&grab(sg_scene_module_get(reference),NULL,&baseline),"capture original HDR/IDs/depth/shadow");diagnostics(sg_scene_module_get(reference),&baseline,out,"reference");screenshot(view,out,"reference");
 if(lifecycle){sg_scene*rs=sg_scene_module_get(reference);scene_frame rf;CHECK(sg_immediate_download(rs->ctx,&rs->frame_ubo,0,&rf,sizeof(rf))==SG_OK,"read actual GPU reference camera matrices");memcpy(secondary_vm,rf.view,64);memcpy(secondary_pm,rf.proj,64);sg_view*rv=NULL;CHECK(sg_view_create_offscreen(ctx,640,360,&rv)==SG_OK,"create explicit source reference view");if(rv){CHECK(sg_game_render_view(reference,rv,secondary_vm,secondary_pm,0)==SG_OK&&grab(rs,rv,&secondary_baseline),"capture explicit source camera and shadow fitting");sg_game_release_view(reference,rv);sg_view_destroy(rv);}}
 sg_game_destroy(reference);
 sg_game* game=load(ctx,view,project,false);CHECK(game!=NULL,"load virtual geometry");if(!game){release(&baseline);return;}sg_scene* scene=sg_scene_module_get(game);camera(scene,0,source?28:80);
 CHECK(frames(game,view,320)&&grab(scene,NULL,&actual),"stream and capture exact virtual cut");telemetry(scene,"exact");diagnostics(scene,&actual,out,"virtual");if(actual.hdr&&baseline.hdr)compare(&baseline,&actual,true,"LOD0 / original source IDs");screenshot(view,out,"virtual");
 scene_vg_stats stats;scene_vg_get_stats(scene,&stats);CHECK(stats.pinned_pages>0&&stats.resident_pages>=stats.pinned_pages,"virtual geometry attached and roots resident");CHECK(stats.gpu_epoch>0&&stats.gpu[SG_VG_STAT_TRIANGLES]==(source?8192u:131072u),"zero error selects every original triangle (%u)",stats.gpu[SG_VG_STAT_TRIANGLES]);CHECK(stats.gpu[SG_VG_STAT_OVERFLOW]==0,"unconstrained exact cut has no overflow");
 if(alpha){
  capture filled={0},restored={0};CHECK(sg_game_set_component_property(game,11,"FixtureShade",0,"Cutout","false")==SG_OK&&frames(game,view,8)&&grab(scene,NULL,&filled),"fill alpha holes through live property");
  size_t changed=0,shadow_changed=0;if(filled.ids&&actual.ids)for(size_t i=0;i<(size_t)actual.w*actual.h;i++)if(filled.ids[i*2]!=actual.ids[i*2])changed++;
  if(filled.shadow&&actual.shadow&&filled.shadow_count==actual.shadow_count)for(size_t i=0;i<actual.shadow_count;i++)if(fabsf(filled.shadow[i]-actual.shadow[i])>1e-6f)shadow_changed++;
  CHECK(changed>100&&shadow_changed>8,"alpha cutouts affect color/depth and shadows (%llu pixels,%llu shadow texels)",(unsigned long long)changed,(unsigned long long)shadow_changed);
  CHECK(sg_game_set_component_property(game,11,"FixtureShade",0,"Cutout","true")==SG_OK&&frames(game,view,8)&&grab(scene,NULL,&restored),"restore alpha holes");if(restored.hdr)compare(&baseline,&restored,true,"restored alpha/shadows");release(&filled);release(&restored);
 }
 if(lifecycle){
  release(&actual);CHECK(sg_view_resize(view,800,450)==SG_OK&&frames(game,view,4)&&sg_view_resize(view,640,360)==SG_OK&&frames(game,view,8)&&grab(scene,NULL,&actual),"resize and restore");if(actual.hdr)compare(&baseline,&actual,true,"resize restore");
  release(&actual);CHECK(sg_game_reset(game)==SG_OK&&frame(game,view),"reset and prime game while pages are resident");scene=sg_scene_module_get(game);camera(scene,0,80);CHECK(frames(game,view,160)&&grab(scene,NULL,&actual),"capture after reset");if(actual.hdr)compare(&baseline,&actual,true,"reset restore");
  release(&actual);CHECK(sg_game_reload(game)==SG_OK,"reload project with resident pages");scene=sg_scene_module_get(game);camera(scene,0,80);CHECK(frames(game,view,160)&&grab(scene,NULL,&actual),"capture after reload");if(actual.hdr)compare(&baseline,&actual,true,"reload restore");
  sg_view* secondary=NULL;CHECK(sg_view_create_offscreen(ctx,640,360,&secondary)==SG_OK,"secondary view create");if(secondary){CHECK(sg_game_render_view(game,secondary,secondary_vm,secondary_pm,0)==SG_OK,"render independent secondary view with matching matrices");capture second={0};CHECK(grab(scene,secondary,&second),"secondary HDR/IDs/depth readback");if(second.hdr&&secondary_baseline.hdr)compare(&secondary_baseline,&second,true,"explicit source versus virtual secondary view");release(&second);sg_game_release_view(game,secondary);sg_view_destroy(secondary);}
  hot_reload(game,view,project,&baseline);
  asset_reload(game,view,project,&baseline);
 }
 release(&baseline);release(&actual);release(&secondary_baseline);sg_game_destroy(game);
}
static void lod_case(sg_context*ctx,sg_view*view,const char*project,const char*out){
 sg_game*game=load(ctx,view,project,false);CHECK(game!=NULL,"load LOD fixture");if(!game)return;sg_scene*scene=sg_scene_module_get(game);
 camera(scene,0,60);CHECK(frames(game,view,280),"near-camera demand settling");observed_camera(scene,0,60);telemetry(scene,"near");screenshot(view,out,"near");
 scene_vg_stats near_stats,far_stats;scene_vg_get_stats(scene,&near_stats);
 camera(scene,0,300);CHECK(frames(game,view,120),"far-camera demand settling");observed_camera(scene,0,300);telemetry(scene,"far");screenshot(view,out,"far");scene_vg_get_stats(scene,&far_stats);
 CHECK(near_stats.gpu_epoch>0&&far_stats.gpu_epoch>near_stats.gpu_epoch,"fresh GPU LOD feedback");CHECK(far_stats.gpu[0]>0&&near_stats.gpu[0]>far_stats.gpu[0]*2u,"distance reduces selected triangles by more than2x (%u to%u)",near_stats.gpu[0],far_stats.gpu[0]);sg_game_destroy(game);
}
static void pressure_case(sg_context*ctx,sg_view*view,const char*project,const char*out,bool overflow){
 capture references[2]={{0},{0}};sg_game* reference=load(ctx,view,project,true);CHECK(reference!=NULL,"load pressure source reference");if(!reference)return;
 for(int side=0;side<(overflow?1:2);side++){camera(sg_scene_module_get(reference),overflow?0:(side?-48:48),overflow?80:26);CHECK(frames(reference,view,6)&&grab(sg_scene_module_get(reference),NULL,&references[side]),"capture pressure reference%u",side);}sg_game_destroy(reference);
 sg_game*game=load(ctx,view,project,false);CHECK(game!=NULL,"load constrained pool");if(!game)goto finish;sg_scene*scene=sg_scene_module_get(game);
 uint32_t overflow_seen=0,fallback_seen=0;
 for(int trip=0;trip<(overflow?1:4);trip++){
  int side=trip&1;camera(scene,overflow?0:(side?-48:48),overflow?80:26);
  bool first_sample=true;
  for(int frame_index=0;frame_index<240;frame_index++){
   if(!frames(game,view,1)){CHECK(false,"pressure frame%u/%u",trip,frame_index);break;}
   scene_vg_stats stats;scene_vg_get_stats(scene,&stats);
   overflow_seen|=stats.gpu[SG_VG_STAT_OVERFLOW];if(stats.gpu[SG_VG_STAT_FALLBACK_INSTANCES]>fallback_seen)fallback_seen=stats.gpu[SG_VG_STAT_FALLBACK_INSTANCES];
   if(stats.resident_pages>=stats.pinned_pages&&(first_sample||frame_index%30==0)){capture shot={0};CHECK(grab(scene,NULL,&shot),"pressure readback");if(first_sample){observed_camera(scene,overflow?0:(side?-48:48),overflow?80:26);telemetry(scene,"first-pressure-frame");if(trip==0){diagnostics(scene,&shot,out,"pressure-first");screenshot(view,out,"pressure-first");}first_sample=false;}if(shot.hdr&&references[side].hdr)compare(&references[side],&shot,false,"complete cut under pressure/reveal");release(&shot);}
  }
  telemetry(scene,overflow?"overflow":"budget-switch");
 }
 scene_vg_stats stats;scene_vg_get_stats(scene,&stats);CHECK(stats.page_requests>0&&stats.page_uploads>=stats.pinned_pages,"GPU requested pages and native uploaded roots");
 if(!overflow){CHECK(stats.page_evictions>0&&stats.last_reused_serial>0,"budget forces eviction and fence-retired slot reuse");CHECK(stats.resident_pages<=stats.pool_slots&&stats.last_reused_serial<=stats.completed_serial,"bounded memory and fence-safe reuse");}
 else CHECK(overflow_seen!=0&&fallback_seen>0,"actual GPU capacity overflow uses complete pinned cut (flags%u,instances%u)",overflow_seen,fallback_seen);
 screenshot(view,out,overflow?"overflow":"budget");sg_game_destroy(game);
finish:for(int i=0;i<2;i++)release(&references[i]);
}
static void occlusion_case(sg_context*ctx,sg_view*view,const char*project,const char*out){
 capture baseline={0};sg_game*reference=load(ctx,view,project,true);CHECK(reference!=NULL,"load rapid-reveal source reference");if(!reference)return;camera(sg_scene_module_get(reference),0,80);CHECK(frames(reference,view,8)&&grab(sg_scene_module_get(reference),NULL,&baseline),"capture unobstructed source");sg_game_destroy(reference);
 sg_game*game=load(ctx,view,project,false);CHECK(game!=NULL,"load rapid-reveal virtual geometry");if(!game){release(&baseline);return;}sg_scene*scene=sg_scene_module_get(game);camera(scene,0,80);CHECK(frames(game,view,320),"preload exact visible cut");
 uint32_t rejected=0,revealed=0;
 for(int trip=0;trip<3;trip++){
  CHECK(sg_game_set_component_property(game,40,"FixtureOccluder",0,"Hidden","false")==SG_OK&&frames(game,view,12),"occlude previously visible geometry");scene_vg_stats s;scene_vg_get_stats(scene,&s);if(s.gpu[SG_VG_STAT_OCCLUSION_REJECTS]>rejected)rejected=s.gpu[SG_VG_STAT_OCCLUSION_REJECTS];telemetry(scene,"occluded");
  capture blocked={0};CHECK(grab(scene,NULL,&blocked),"read occluder coverage");size_t occluder_pixels=0;if(blocked.ids)for(size_t i=0;i<(size_t)blocked.w*blocked.h;i++)if(blocked.ids[i*2]==40)occluder_pixels++;CHECK(occluder_pixels>500,"test occluder actually covers camera (%llu pixels)",(unsigned long long)occluder_pixels);release(&blocked);
  CHECK(sg_game_set_component_property(game,40,"FixtureOccluder",0,"Hidden","true")==SG_OK&&frames(game,view,1),"remove occluder in one frame");capture first={0};CHECK(grab(scene,NULL,&first),"capture first revealed frame");if(first.hdr&&baseline.hdr)compare(&baseline,&first,true,"same-frame two-pass reveal");release(&first);
  for(int i=0;i<8;i++){CHECK(frames(game,view,1),"poll asynchronous reveal feedback");scene_vg_get_stats(scene,&s);if(s.gpu[SG_VG_STAT_REVEALED_CANDIDATES]>revealed)revealed=s.gpu[SG_VG_STAT_REVEALED_CANDIDATES];}
  telemetry(scene,"revealed");
 }
 CHECK(rejected>0&&revealed>0,"real HiZ rejection and second-pass recovery observed (%u rejected,%u revealed)",rejected,revealed);screenshot(view,out,"revealed");release(&baseline);sg_game_destroy(game);
}
#include "reload_regressions.inl"
int main(int argc,char**argv){
 if(argc!=5){fprintf(stderr,"usage: runtime_test tools project output mode\n");return 2;}
 sg_context*ctx=NULL;sg_context_desc cd={.size=sizeof(cd),.flags=SG_CONTEXT_VALIDATION|SG_CONTEXT_HEADLESS,.tool_dir=argv[1],.log=logfn};
 if(sg_context_create(&cd,&ctx)){fprintf(stderr,"context: %s\n",sg_last_error());return 1;}
 sg_view*view=NULL;CHECK(sg_view_create_offscreen(ctx,640,360,&view)==SG_OK,"headless readback view");
 if(view){if(!strcmp(argv[4],"reload-regressions"))reload_regressions_case(ctx,view,argv[2],argv[3]);else if(!strcmp(argv[4],"budget")||!strcmp(argv[4],"overflow"))pressure_case(ctx,view,argv[2],argv[3],!strcmp(argv[4],"overflow"));else if(!strcmp(argv[4],"lod"))lod_case(ctx,view,argv[2],argv[3]);else if(!strcmp(argv[4],"occlusion"))occlusion_case(ctx,view,argv[2],argv[3]);else exact_case(ctx,view,argv[2],argv[3],!strcmp(argv[4],"lifecycle"),!strcmp(argv[4],"source-index"),!strcmp(argv[4],"alpha"));sg_view_destroy(view);}
 uint32_t validation=sg_context_validation_error_count(ctx);CHECK(validation==0,"Vulkan validation errors%u",validation);CHECK(component_errors==0,"component compilation errors%u",component_errors);sg_context_destroy(ctx);
 printf("VG_TEST_RESULT {\"ok\":%s,\"failures\":%u,\"validationErrors\":%u,\"componentErrors\":%u}\n",failures?"false":"true",failures,validation,component_errors);return failures?1:0;
}
