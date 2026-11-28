/* Actual-source Sun lens readback: visibility beyond the depth reconstruction clamp,
   bright foreground blockers, exact disabled paths and preserved depth/entity targets. */
#include "scene/scene_internal.h"
#include "sgpu.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
sg_scene* sg_scene_module_get(sg_game* game);
static int failures;
#define CHECK(ok, ...) do {bool good=(ok);printf(good?"  ok   ":"  FAIL ");printf(__VA_ARGS__);puts("");if(!good)failures++;}while(0)
static void logfn(void* user,int32_t level,const char* message){(void)user;if(level>=SG_LOG_WARN)printf("[%d] %s\n",level,message);}
typedef struct pixels{uint16_t* hdr;uint32_t* ids;float* depth;size_t count;uint32_t width,height;}pixels;
static void release(pixels* p){free(p->hdr);free(p->ids);free(p->depth);memset(p,0,sizeof *p);}
static float half(uint16_t h){
 unsigned exponent=(h>>10)&31u,fraction=h&1023u;
 float value=exponent==31u?(fraction?NAN:INFINITY):exponent==0u?ldexpf((float)fraction,-24):ldexpf(1.f+(float)fraction/1024.f,(int)exponent-15);
 return(h&0x8000u)?-value:value;
}
static bool capture(sg_game* game,sg_view* view,pixels* p){
 for(int i=0;i<3;i++){sg_game_update(game,1./60.);if(sg_game_render(game,view)!=SG_OK)return false;}
 sg_scene* scene=sg_scene_module_get(game);const sg_scene_targets* t=sg_scene_get_targets(scene);if(!t)return false;
 p->width=t->width;p->height=t->height;p->count=(size_t)t->width*t->height;p->hdr=malloc(p->count*8);p->ids=malloc(p->count*8);p->depth=malloc(p->count*4);
 return p->hdr&&p->ids&&p->depth&&sg_scene_read_target(scene,t->hdr,p->hdr,p->count*8)==SG_OK&&sg_scene_read_target(scene,t->ids,p->ids,p->count*8)==SG_OK&&sg_scene_read_target(scene,t->depth,p->depth,p->count*4)==SG_OK;
}
static void set(sg_game* game,uint32_t id,const char* type,const char* member,const char* value){CHECK(sg_game_set_component_property(game,id,type,0,member,value)==SG_OK,"set %u:%s.%s=%s",id,type,member,value);}
static double compare_case(sg_game* game,sg_view* view,const char* name,int visible){
 double probe=0;
 pixels off={0},on={0};set(game,1,"WorldSunLens","SunFlareStrength","0");CHECK(capture(game,view,&off),"%s baseline readback",name);
 set(game,1,"WorldSunLens","SunFlareStrength","0.7");CHECK(capture(game,view,&on),"%s flare readback",name);
 if(off.hdr&&on.hdr&&off.count==on.count){
  unsigned changed=0,invalid=0,negative=0;double added=0;
  for(size_t i=0;i<off.count;i++){bool pixel=false;float x=((float)(i%off.width)+.5f)/off.width,y=((float)(i/off.width)+.5f)/off.height;bool in_probe=x>.68f&&x<.72f&&y>.48f&&y<.52f;for(int c=0;c<3;c++){float a=half(off.hdr[i*4+c]),b=half(on.hdr[i*4+c]);if(!isfinite(a)||!isfinite(b))invalid++;float d=b-a;if(d>0){pixel=true;added+=d;if(in_probe)probe+=d;}if(d<0)negative++;}if(pixel)changed++;}
  CHECK(invalid==0&&negative==0,"%s finite additive HDR (%u changed, %.7f total added)",name,changed,added);
  if(visible>=0)CHECK(visible?(changed>32&&added>1):(memcmp(off.hdr,on.hdr,off.count*8)==0),"%s %s",name,visible?"visible stellar flare":"exactly suppressed");
  CHECK(memcmp(off.ids,on.ids,off.count*8)==0&&memcmp(off.depth,on.depth,off.count*4)==0,"%s leaves entity IDs and depth bit-identical",name);
 }
 release(&off);release(&on);return probe;
}
static void verify(sg_game* game,sg_view* view){
 pixels bypass={0},disabled={0};set(game,1,"Weather","Bypass","true");CHECK(capture(game,view,&bypass),"bypass readback");
 set(game,1,"Weather","Bypass","false");CHECK(capture(game,view,&disabled),"strength-zero readback");
 CHECK(bypass.hdr&&disabled.hdr&&bypass.count==disabled.count&&memcmp(bypass.hdr,disabled.hdr,bypass.count*8)==0&&memcmp(bypass.ids,disabled.ids,bypass.count*8)==0&&memcmp(bypass.depth,disabled.depth,bypass.count*4)==0,"zero strength equals bypass in all HDR/depth/entity pixels");release(&bypass);release(&disabled);
 double clear=compare_case(game,view,"Sun at 1,000 km; surface beyond old depth clamp",true);
 set(game,3,"SunBlocker","Visible","true");compare_case(game,view,"bright near cockpit blocker",false);set(game,3,"SunBlocker","Visible","false");
 set(game,4,"SunBlocker","Visible","true");compare_case(game,view,"bright far moon blocker beyond old depth clamp",false);set(game,4,"SunBlocker","Visible","false");
 set(game,1,"Sky","Transmission","0");compare_case(game,view,"opaque cached cloud",false);set(game,1,"Sky","Transmission","1");
 set(game,1,"Weather","NightControl","1");compare_case(game,view,"night preset",false);set(game,1,"Weather","NightControl","0");
 set(game,2,"PlanetBody","Center","[0,0,1000000]");compare_case(game,view,"Sun behind the camera",false);
 set(game,2,"PlanetBody","Center","[2000000,0,-1000000]");compare_case(game,view,"Sun beyond screen edge",false);
 set(game,2,"PlanetBody","Center","[0,0,-1000000]");compare_case(game,view,"restored equal-depth stellar source",true);
 set(game,3,"SunBlocker","Visible","true");double last=clear,max_step=0;unsigned fractional=0;bool monotonic=true;
 for(int i=0;i<=48;i++){char value[32],label[80];snprintf(value,sizeof value,"%.6f",.4+i*.2/48);snprintf(label,sizeof label,"partial bright blocker %d/48",i);set(game,3,"SunBlocker","ScreenCut",value);double amount=compare_case(game,view,label,-1);double step=(last-amount)/fmax(clear,1e-10);if(step<-.025)monotonic=false;if(step>max_step)max_step=step;if(amount>clear*.05&&amount<clear*.95)fractional++;last=amount;}
 CHECK(clear>.001&&monotonic&&fractional>=3&&last<clear*.01,"partial visibility decreases through intermediate coverage; %u partial cases",fractional);
 CHECK(max_step<.27,"largest partial-edge visibility step %.4f (five-tap coverage bound 0.27)",max_step);
}
int main(int argc,char** argv){
 if(argc!=3){fprintf(stderr,"usage: sunlens_test <tools> <fixture>\n");return 2;}
 CHECK(isinf(half(0x7c00u))&&isinf(half(0xfc00u))&&half(0xfc00u)<0&&isnan(half(0x7e00u))&&half(1u)==ldexpf(1.f,-24),"HDR half decoder preserves infinity, NaN and subnormal values");
 sg_context* ctx=NULL;sg_context_desc cd={.size=sizeof cd,.flags=SG_CONTEXT_VALIDATION|SG_CONTEXT_HEADLESS,.tool_dir=argv[1],.log=logfn};
 if(sg_context_create(&cd,&ctx)){fprintf(stderr,"context: %s\n",sg_last_error());return 1;}
 sg_game* game=NULL;sg_game_desc gd={.size=sizeof gd};sg_result result=sg_game_load(ctx,argv[2],&gd,&game);CHECK(result==SG_OK,"load actual-source Sun lens fixture: %s",result?(game?sg_game_diagnostics(game):sg_last_error()):"OK");
 const char* diagnostics=game?sg_game_diagnostics(game):NULL;bool compiled=!diagnostics||!strstr(diagnostics,"error");CHECK(compiled,"component compilation diagnostics: %s",diagnostics?diagnostics:"");
 sg_view* view=NULL;if(result==SG_OK&&compiled){CHECK(sg_view_create_offscreen(ctx,384,216,&view)==SG_OK,"create HDR readback view");if(view)verify(game,view);}
 if(view)sg_view_destroy(view);if(game)sg_game_destroy(game);uint32_t errors=sg_context_validation_error_count(ctx);CHECK(errors==0,"Vulkan validation errors: %u",errors);sg_context_destroy(ctx);
 printf(failures?"FAILED (%d)\n":"PASS: Sun lens visibility/depth regression\n",failures);return failures?1:0;
}
