/* One authored Image pass, many module dispatches: exercise frame-uniform storage beyond the initial ring.
   Uses only stable module/public APIs so the same fixture can link against the pre-fix native objects. */
#include "game/module.h"
#include "shadertoy/project.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_RECORDS 30000
#define WORDS 8
typedef struct probe_state { sg_pipeline pipeline; sg_buffer indirect; } probe_state;
static uint32_t expected[MAX_RECORDS][WORDS], count, tick_in_frame, frame_index;
static unsigned failures, mismatches, pixel_failures, checked_pixels;
static void logfn(void* user, int32_t level, const char* message) {
    (void)user; if (level >= SG_LOG_WARN) printf("[%d] %s\n", level, message);
}
#define CHECK(ok, ...) do { if (!(ok)) { printf("FAIL: "); printf(__VA_ARGS__); puts(""); failures++; } } while (0)
static sg_result create(sg_game* game, const cJSON* project, void** out) {
    probe_state* state = calloc(1, sizeof *state); if (!state) return SG_ERROR;
    *out = state;
    st_pass pass = { .kind = ST_PASS_COMPUTE, .local = {1,1,1} };
    strcpy(pass.name, "UploadProbe"); strcpy(pass.file, "UploadProbe.glsl");
    pass.code = "layout(push_constant) uniform ProbePush { uint index; } probe;\n"
        "void mainCompute(uvec3 id) {\n"
        " uint at = probe.index * 8u;\n"
        " sg_state[at+0u] = uint(iResolution.x); sg_state[at+1u] = uint(iResolution.y);\n"
        " sg_state[at+2u] = uint(iTick); sg_state[at+3u] = sg_internal.y;\n"
        " sg_state[at+4u] = sg_internal.z; sg_state[at+5u] = uint(iFrame);\n"
        " sg_state[at+6u] = 0x9e3779b9u ^ probe.index; sg_state[at+7u] = sg_internal.x;\n"
        "}\n";
    char* source = st_pass_source(sg_game_st_project(game), &pass, "");
    sg_spirv spv = {0}; char* diagnostics = NULL;
    sg_context* ctx = sg_game_context(game);
    sg_result r = sg_compile_glsl(ctx, source, "comp", "upload-probe", &spv, &diagnostics);
    if (diagnostics) { puts(diagnostics); free(diagnostics); } free(source);
    sg_binding_layout layout[SG_BINDING_MAX]; uint32_t n = game_binding_layout(project, layout, SG_BINDING_MAX);
    if (!r) r = sg_compute_pipeline_create(ctx, &spv, "main", layout, n, 4, &state->pipeline);
    sg_spirv_free(&spv);
    if (!r) r = sg_buffer_create(ctx, 16, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT, SG_MEM_GPU, &state->indirect);
    const uint32_t groups[4] = {1,1,1,0};
    if (!r) r = sg_immediate_upload(ctx, &state->indirect, 0, groups, sizeof groups);
    return r;
}
static void destroy(sg_game* game, void* data) {
    probe_state* state = data; sg_context* ctx = sg_game_context(game);
    sg_pipeline_destroy(ctx, &state->pipeline); sg_buffer_destroy(ctx, &state->indirect); free(state);
}
static void emit(sg_game* game, probe_state* state, VkCommandBuffer cmd, uint32_t tick, uint32_t is_tick, uint32_t ordinal, unsigned repeats) {
    uint32_t w, h; sg_game_render_size(game, &w, &h);
    for (unsigned i = 0; i < repeats; i++) {
        if (count >= MAX_RECORDS) { failures++; return; }
        uint32_t* e = expected[count]; e[0]=w; e[1]=h; e[2]=tick; e[3]=is_tick;
        e[4]=ordinal; e[5]=frame_index; e[6]=0x9e3779b9u ^ count; e[7]=0xffffu;
        if (i & 1) sg_game_dispatch_indirect(game, cmd, &state->pipeline, &count, 4, &state->indirect, 0);
        else sg_game_dispatch(game, cmd, &state->pipeline, &count, 4, 1, 1, 1);
        count++;
    }
}
static void begin_frame(sg_game* game, void* data, VkCommandBuffer cmd) {
    (void)data; (void)cmd; tick_in_frame=0;
    sg_game_stats stats={.size=sizeof stats}; sg_game_get_stats(game, &stats); frame_index=(uint32_t)stats.frame;
}
static void tick(sg_game* game, void* data, VkCommandBuffer cmd, uint64_t tick) {
    emit(game, data, cmd, (uint32_t)tick, 1, tick_in_frame++, 24);
}
static void frame(sg_game* game, void* data, VkCommandBuffer cmd) {
    emit(game, data, cmd, (uint32_t)sg_game_tick_index(game), 0, 0, 66);
}
static const sg_module module = { .name="upload-ring-probe", .order=1000, .create=create, .destroy=destroy,
    .begin_frame=begin_frame, .pre_tick=tick, .pre_frame=frame };

static void check_image(sg_view* view, uint32_t w, uint32_t h, unsigned frame) {
    uint8_t* pixels=malloc((size_t)w*h*4);
    if (sg_view_read_pixels(view, pixels, (size_t)w*h*4)) { failures++; free(pixels); return; }
    unsigned bad=0;
    /* Image uses only x, avoiding the engine's intentional vertical presentation flip. */
    for (uint32_t y=2; y<h-2; y++) for (uint32_t x=2; x<w-2; x++) {
        if (x > w/2-3 && x < w/2+3) continue;
        const uint8_t* p=pixels+((size_t)y*w+x)*4; bool left=x<w/2;
        bool ok=p[0]==(left?255:0) && p[1]==0 && p[2]==(left?0:255) && p[3]==255;
        bad+=!ok; checked_pixels++;
    }
    if (bad) { pixel_failures++; printf("IMAGE_MISMATCH frame=%u size=%ux%u bad=%u\n", frame,w,h,bad); }
    free(pixels);
}
int main(int argc, char** argv) {
    if (argc!=3) { fprintf(stderr,"usage: uploadring_test <tools> <fixture>\n"); return 2; }
    sg_module_register(&module);
    sg_context* ctx=NULL;
    sg_context_desc cd={.size=sizeof cd,.flags=SG_CONTEXT_VALIDATION|SG_CONTEXT_HEADLESS,.tool_dir=argv[1],.log=logfn};
    if (sg_context_create(&cd,&ctx)) { fprintf(stderr,"context: %s\n",sg_last_error()); return 1; }
    sg_game* game=NULL; sg_game_desc gd={.size=sizeof gd}; sg_result r=sg_game_load(ctx,argv[2],&gd,&game);
    CHECK(r==SG_OK,"load: %s",game?sg_game_diagnostics(game):sg_last_error());
    sg_view* view=NULL; uint32_t w=64,h=48;
    if (!r) CHECK(sg_view_create_offscreen(ctx,w,h,&view)==SG_OK,"offscreen view");
    const unsigned ticks[]={1,0,3,4,64,1,4,64,0,3,64,1,4,64,3,0,4,1};
    if (view) for (unsigned i=0;i<sizeof ticks/sizeof ticks[0];i++) {
        if (i==6 || i==12) { w=i==6?128:64; h=i==6?72:48; CHECK(sg_view_resize(view,w,h)==SG_OK,"resize"); }
        /* Paused stepping provides exact 64-tick bursts; the zero-tick cases still run ordinary frame callbacks. */
        sg_game_set_paused(game,ticks[i]!=0);
        if (ticks[i]) CHECK(sg_game_step(game,ticks[i])==SG_OK,"step");
        else CHECK(sg_game_update(game,0)==SG_OK,"zero-delta update");
        CHECK(sg_game_render(game,view)==SG_OK,"render %u",i);
        check_image(view,w,h,i);
    }
    if (game && view) {
        /* Download once after every frame: earlier records must survive later page growth and slot reuse. */
        uint32_t* found=malloc((size_t)count*WORDS*4);
        CHECK(sg_immediate_download(ctx,sg_game_state_buffer(game),0,found,(size_t)count*WORDS*4)==SG_OK,"probe download");
        for (unsigned i=0;i<count;i++) if (memcmp(found+i*WORDS,expected[i],WORDS*4)) {
            if (mismatches<4) printf("UNIFORM_MISMATCH record=%u size=%ux%u expected=%ux%u tick=%u/%u\n",i,
                found[i*WORDS],found[i*WORDS+1],expected[i][0],expected[i][1],found[i*WORDS+2],expected[i][2]);
            mismatches++;
        }
        free(found);
        /* Paused, no-step frames exercise presentation-only allocation and repeated slot reuse. */
        sg_game_set_paused(game,1);
        for (unsigned i=0;i<4;i++) { CHECK(sg_game_render(game,view)==SG_OK,"paused render"); check_image(view,w,h,18+i); }
    }
    if (view) sg_view_destroy(view); if (game) sg_game_destroy(game);
    uint32_t errors=sg_context_validation_error_count(ctx); CHECK(errors==0,"Vulkan validation errors: %u",errors);
    sg_context_destroy(ctx);
    printf("UPLOAD_RING_GPU {\"records\":%u,\"uniformMismatches\":%u,\"imageFailures\":%u,\"checkedPixels\":%u,\"validationErrors\":%u,\"otherFailures\":%u}\n",
        count,mismatches,pixel_failures,checked_pixels,errors,failures);
    return failures||mismatches||pixel_failures?1:0;
}
