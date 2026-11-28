/* Actual HDR/entity/depth/shadow readback for mesh component submission order.
   Equal-depth winners must honor Order then name, while depth, cutouts and claim ownership stay intact. */
#include "scene/scene_internal.h"
#include "sgpu.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

sg_scene* sg_scene_module_get(sg_game* game);
static int failures;
#define CHECK(ok, ...) do { bool passed=(ok); printf(passed?"  ok   ":"  FAIL "); printf(__VA_ARGS__); puts(""); if(!passed) failures++; } while(0)
static void logfn(void* user,int32_t level,const char* message) { (void)user; if(level>=SG_LOG_WARN) printf("[%d] %s\n",level,message); }
static float half(uint16_t h) { float v=(h&0x7c00u)==0?ldexpf((float)(h&1023u),-24):ldexpf(1.0f+(float)(h&1023u)/1024.0f,(int)((h>>10)&31u)-15); return(h&0x8000u)?-v:v; }
typedef struct pixels { uint16_t* hdr; uint32_t* ids; float* depth; uint32_t w,h; } pixels;
static void release(pixels* p) { free(p->hdr);free(p->ids);free(p->depth);memset(p,0,sizeof *p); }
static bool read_pixels(sg_scene* scene,pixels* p) {
    const sg_scene_targets* t=sg_scene_get_targets(scene); if(!t)return false;
    p->w=t->width;p->h=t->height;size_t n=(size_t)p->w*p->h;
    p->hdr=malloc(n*8);p->ids=malloc(n*8);p->depth=malloc(n*4);
    return p->hdr&&p->ids&&p->depth&&sg_scene_read_target(scene,t->hdr,p->hdr,n*8)==SG_OK&&sg_scene_read_target(scene,t->ids,p->ids,n*8)==SG_OK&&sg_scene_read_target(scene,t->depth,p->depth,n*4)==SG_OK;
}
static bool frames(sg_game* game,sg_view* view) { for(int i=0;i<3;i++){sg_game_update(game,1.0/60.0);if(sg_game_render(game,view)!=SG_OK)return false;}return true; }
static void check_point(sg_scene* scene,const pixels* p,const float point[3],uint32_t expected_id,const float rgb[3],const char* label) {
    float v[16],projection[16],vp[16],world[4]={point[0],point[1],point[2],1},clip[4];
    sg_scene_get_camera(scene,v,projection);m4_mul(vp,projection,v);m4_transform(vp,world,clip);
    int x=(int)((clip[0]/clip[3]*.5f+.5f)*p->w),y=(int)((clip[1]/clip[3]*.5f+.5f)*p->h);float expected_depth=clip[2]/clip[3];
    unsigned bad=0;uint32_t found=0;
    for(int dy=-1;dy<=1;dy++)for(int dx=-1;dx<=1;dx++){
        if(x+dx<0||y+dy<0||x+dx>=(int)p->w||y+dy>=(int)p->h){bad++;continue;}
        size_t i=(size_t)(y+dy)*p->w+x+dx;found=p->ids[i*2];
        bool ok=found==expected_id&&fabsf(p->depth[i]-expected_depth)<1e-6f;
        for(int c=0;c<3;c++)ok&=fabsf(half(p->hdr[i*4+c])-rgb[c])<.002f;
        if(!ok)bad++;
    }
    CHECK(bad==0,"%s: entity/HDR/depth, expected %u found %u (%u bad)",label,expected_id,found,bad);
}
static float* read_shadow(sg_scene* scene,size_t* count) {
    *count=(size_t)scene->shadow.width*scene->shadow.height;
    float* data=malloc(*count*sizeof *data);if(!data)return NULL;
    if(sg_scene_read_target(scene,&scene->shadow,data,*count*sizeof *data)!=SG_OK){free(data);return NULL;}return data;
}
static void verify(sg_game* game,sg_view* view,bool ordered) {
    sg_scene* scene=sg_scene_module_get(game);pixels original={0},filled={0},restored={0};
    CHECK(frames(game,view)&&read_pixels(scene,&original),"read initial HDR, entity IDs and depth");
    if(!original.hdr||!original.ids||!original.depth)goto done;
    const float red[3]={4,.5f,.25f},green[3]={.25f,4,.5f},blue[3]={.25f,.5f,4},yellow[3]={4,4,.25f},pink[3]={4,.25f,4};
    const float a[3]={-2.2f,0,.1f},b[3]={-1.1f,0,.1f},c[3]={0,0,.5f},d[3]={1.4f,0,.5f},hole[3]={1.1f,0,.1f},claim[3]={2.2f,0,.1f};
    check_point(scene,&original,a,ordered?11:12,ordered?red:blue,"coplanar order overrides lexical variant order; Order wins alias conflict");
    check_point(scene,&original,b,22,green,"equal Order resolves by lexical type name");
    check_point(scene,&original,c,31,blue,"noncoplanar nearer surface wins despite earlier Order");
    check_point(scene,&original,d,41,yellow,"RenderOrder alias cutout keeps solid foreground");
    check_point(scene,&original,hole,42,blue,"cutout reveals the noncoplanar background");
    check_point(scene,&original,claim,51,pink,"multiple target hooks retain original variant claim ownership");
    size_t shadow_count=0,filled_count=0,restored_count=0;
    float* shadow=read_shadow(scene,&shadow_count);
    CHECK(shadow!=NULL,"read initial reverse-Z shadow target");
    CHECK(sg_game_set_component_property(game,41,"CutoutEarly",0,"Cutout","false")==SG_OK&&frames(game,view)&&read_pixels(scene,&filled),"fill cutout through live component property");
    if(filled.hdr){const float front[3]={1.1f,0,.5f};check_point(scene,&filled,front,41,yellow,"filled cutout writes foreground HDR/entity/depth");}
    float* filled_shadow=read_shadow(scene,&filled_count);unsigned shadow_changed=0,shadow_bad=0;
    if(shadow&&filled_shadow&&shadow_count==filled_count)for(size_t i=0;i<shadow_count;i++)if(shadow[i]!=filled_shadow[i]){shadow_changed++;if(!isfinite(filled_shadow[i])||filled_shadow[i]<shadow[i])shadow_bad++;}
    CHECK(shadow&&filled_shadow&&shadow_changed>8&&shadow_bad==0,"cutout also controls shadow coverage (%u changed, %u invalid/retreated)",shadow_changed,shadow_bad);
    CHECK(sg_game_set_component_property(game,41,"CutoutEarly",0,"Cutout","true")==SG_OK&&frames(game,view)&&read_pixels(scene,&restored),"restore cutout through live component property");
    float* restored_shadow=read_shadow(scene,&restored_count);
    size_t pixels_count=(size_t)original.w*original.h;
    CHECK(restored.hdr&&memcmp(original.hdr,restored.hdr,pixels_count*8)==0&&memcmp(original.ids,restored.ids,pixels_count*8)==0&&memcmp(original.depth,restored.depth,pixels_count*4)==0,"restoring cutout preserves all HDR/entity/depth pixels exactly");
    CHECK(shadow&&restored_shadow&&restored_count==shadow_count&&memcmp(shadow,restored_shadow,shadow_count*sizeof *shadow)==0,"restoring cutout preserves the entire shadow target exactly");
    free(shadow);free(filled_shadow);free(restored_shadow);
done:
    release(&original);release(&filled);release(&restored);
}
int main(int argc,char** argv) {
    if(argc!=4){fprintf(stderr,"usage: meshdraworder_test <tools> <fixture> <ordered|unsorted>\n");return 2;}
    sg_context* ctx=NULL;sg_context_desc cd={.size=sizeof cd,.flags=SG_CONTEXT_VALIDATION|SG_CONTEXT_HEADLESS,.tool_dir=argv[1],.log=logfn};
    if(sg_context_create(&cd,&ctx)){fprintf(stderr,"context: %s\n",sg_last_error());return 1;}
    sg_game* game=NULL;sg_game_desc gd={.size=sizeof gd};sg_result r=sg_game_load(ctx,argv[2],&gd,&game);
    CHECK(r==SG_OK,"load mesh draw-order fixture: %s",r?(game?sg_game_diagnostics(game):sg_last_error()):"OK");
    sg_view* view=NULL;if(r==SG_OK){CHECK(sg_view_create_offscreen(ctx,420,180,&view)==SG_OK,"create readback view");if(view)verify(game,view,strcmp(argv[3],"unsorted")!=0);}
    if(view)sg_view_destroy(view);if(game)sg_game_destroy(game);
    uint32_t errors=sg_context_validation_error_count(ctx);CHECK(errors==0,"Vulkan validation errors: %u",errors);sg_context_destroy(ctx);
    printf(failures?"FAILED (%d)\n":"PASS: mesh draw-order regression\n",failures);return failures?1:0;
}
