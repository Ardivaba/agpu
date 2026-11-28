// Linked into the WebAssembly build of glslang's command-line compiler (tools/web/build-glslang.mjs).
//
// A glslang process spends most of its time building the built-in symbol tables of the GLSL version and stage it is
// asked for (~200 ms as WebAssembly), which a command-line run does once and then exits. The page runs main() many
// times in one instance (web/js/tools.js puts the memory back before each run), so the tables are built once
// here, before that memory is saved: sgpu_glslang_warm() holds a reference on the process state for good (main()'s own
// InitializeProcess / FinalizeProcess pairs then never free the tables) and parses an empty shader of every stage and
// version the runtime generates, with the settings of "-V --target-env vulkan1.3". A run of another version or stage
// builds its table as usual; it is only slower.
#include "glslang/Public/ShaderLang.h"
#include "glslang/Public/ResourceLimits.h"
#include <string>

extern "C" int sgpu_glslang_warm()
{
    glslang::InitializeProcess();
    const EShLanguage stages[] = { EShLangCompute, EShLangFragment, EShLangVertex };
    const int versions[] = { 450, 460 };
    int ok = 0;
    for (int version : versions) {
        for (EShLanguage stage : stages) {
            const std::string text = "#version " + std::to_string(version) + "\nvoid main() {}\n";
            const char* source = text.c_str();
            glslang::TShader shader(stage);
            shader.setStrings(&source, 1);
            shader.setEnvInput(glslang::EShSourceGlsl, stage, glslang::EShClientVulkan, 100);
            shader.setEnvClient(glslang::EShClientVulkan, glslang::EShTargetVulkan_1_3);
            shader.setEnvTarget(glslang::EShTargetSpv, glslang::EShTargetSpv_1_6);
            if (shader.parse(GetDefaultResources(), 110, false, (EShMessages)(EShMsgSpvRules | EShMsgVulkanRules))) ok++;
        }
    }
    return ok;
}
