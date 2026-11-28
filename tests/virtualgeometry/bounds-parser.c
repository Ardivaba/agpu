/* CPU-only parser/codegen regression tests. No scene, Vulkan context, or installed runtime is loaded. */
#include "components/comp.h"
#include "components/comp_gsharp.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Discovery/error-reporting services are irrelevant to parse_text and code generation. */
sg_result sg_fail(sg_result result, const char* format, ...) { (void)format; return result; }
const char* sg_process_tool_dir(void) { return NULL; }
sg_result comp_gsharp_discover_with_tools(const char* a,const char* b,const char* c,comp_file** d,uint32_t* e,uint32_t* f,sg_str* g)
{ (void)a;(void)b;(void)c;(void)d;(void)e;(void)f;(void)g;return SG_ERROR; }

static void check(bool condition,const char* name) { if(!condition) { fprintf(stderr,"FAIL %s\n",name); exit(1); } printf("PASS %s\n",name); }
static void write_shader(const char* directory,const char* name,const char* stage,const comp_file* f,int mode,char* code) {
    char path[2048]; snprintf(path,sizeof path,"%s/%s",directory,name);
    FILE* file=fopen(path,"wb"); check(file!=NULL,"create CPU shader fixture");
    fputs("#version 450\n#extension GL_GOOGLE_include_directive : require\n#extension GL_GOOGLE_cpp_style_line_directive : require\n#define SGPU 1\n#define SGPU_PLATFORM 1\n",file);
    fprintf(file,"#define %s 1\n",stage);
    fputs("layout(set=0,binding=0,std140) uniform TestFrame { vec3 iResolution; float iTime; float iTimeDelta; float iFrameRate; int iFrame; float iSampleRate; vec4 iMouse; vec4 iDate; vec4 sg_ChannelTime; vec4 sg_ChannelRes[4]; vec2 iMouseDelta; float iTickDelta; int iTick; int iPlayer; int iPlayerCount; int iNetRole; int iEditor; uvec4 sg_internal; float iTickAlpha; int iPlatform; };\n#include \"include/sgpu.glsl\"\n#include \"scene/sgpu_scene.glsl\"\n",file);
    comp_file* types[]={(comp_file*)f}; char* pre=comp_prefix_ex(types,1,0,mode); fputs(pre,file); free(pre);
    fputs(code,file); free(code);
    if(mode==COMP_PROG_MESH_BOUNDS) fputs("layout(local_size_x=64) in;\nvoid main() { mainCompute(gl_GlobalInvocationID); }\n",file);
    fclose(file);
}
int main(int argc,char** argv) {
    const char* source="[Property] Entity Body;\n"
        "float ProjectLighting(vec3 p,vec3 n) {\n"
        "#if defined(SG_COMP_MESH_FRAGMENT) && !defined(SG_COMP_MESH_SHADOW)\n"
        "return sunShadow(p,n);\n#else\nreturn 1.0;\n#endif\n}\n"
        "[Draw(Body,TwoSided)] SgGeometryBounds Envelope(SgGeometryBounds b) { b.radius += 1.0; return b; }\n"
        "[Draw(Body,TwoSided)] SgVertexOut Vertex(SgVertex v) { return sgProject(v.position); }\n"
        "[Draw(Body,TwoSided)] vec4 Pixel(SgSurface s) { if(sgIsDepthPass) return vec4(0); return vec4(ProjectLighting(s.position,s.normal)); }\n";
    comp_file f={0}; sg_str diag={0};
    check(comp_parse_text(source,"Probe","Probe.glsl",&f,&diag)==SG_OK,"bounds and vertex/pixel hooks share one target");
    int bm=-1,pm=-1,vm=-1;
    for(uint32_t i=0;i<f.method_count;i++) {
        if(f.methods[i].kind==COMP_METHOD_DRAW_BOUNDS) bm=(int)i;
        if(f.methods[i].kind==COMP_METHOD_DRAW_PIXEL) pm=(int)i;
        if(f.methods[i].kind==COMP_METHOD_DRAW_VERTEX) vm=(int)i;
    }
    check(bm>=0 && pm>=0 && f.methods[bm].two_sided && f.methods[bm].target_field==0,"bounds target and flags survive parser");
    char* code=comp_geometry_select_code(&f,0,bm,true);
    check(strstr(code,"return Envelope(source)")!=NULL,"selection invokes authored bounds"); free(code);
    code=comp_geometry_select_code(&f,0,-1,true);
    check(strstr(code,"source.valid = false")!=NULL,"missing deformation bounds fail open"); free(code);
    code=comp_mesh_depth_code(&f,0,pm);
    check(strstr(code,"Pixel(sg_s)") && !strstr(code,"out vec4 sg_outColor") && !strstr(code,"out uvec2 sg_outId"),"camera depth keeps cutout hook and omits colour attachments"); free(code);
    comp_file* types[]={&f}; code=comp_prefix_ex(types,1,0,COMP_PROG_MESH_BOUNDS);
    check(strstr(code,"scene/scene_vg_select.glsl")<strstr(code,"#define Body"),"selector declarations precede component field macros"); free(code);
    if(argc>1) {
        write_shader(argv[1],"component-select.comp","SGPU_COMPUTE",&f,COMP_PROG_MESH_BOUNDS,comp_geometry_select_code(&f,0,bm,true));
        write_shader(argv[1],"component-depth.frag","SGPU_FRAGMENT",&f,COMP_PROG_MESH_DEPTH,comp_mesh_depth_code(&f,0,pm));
        write_shader(argv[1],"component-vertex.vert","SGPU_FRAGMENT",&f,COMP_PROG_MESH_VERTEX,comp_mesh_vertex_code(&f,0,vm));
    }
    comp_file_free(&f); sg_str_free(&diag);
    const char* duplicate="[Draw] SgGeometryBounds One(SgGeometryBounds b) { return b; }\n[Draw] SgGeometryBounds Two(SgGeometryBounds b) { return b; }\n";
    check(comp_parse_text(duplicate,"Duplicate","Duplicate.glsl",&f,&diag)!=SG_OK && diag.data && strstr(diag.data,"bounds"),"duplicate bounds hooks rejected");
    comp_file_free(&f); sg_str_free(&diag);
    check(comp_parse_text("[Draw] float Wrong(SgGeometryBounds b) { return 0; }","Wrong","Wrong.glsl",&f,&diag)!=SG_OK,"bounds return type enforced");
    comp_file_free(&f); sg_str_free(&diag);
    return 0;
}
