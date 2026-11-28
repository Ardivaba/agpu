#include "sgpu.h"
#include <stdio.h>

/* Compile shader modules on the CPU without creating a Vulkan context or driver pipelines. */
int main(int argc, char** argv)
{
    if (argc != 3) return 2;
    char* diagnostics = NULL;
    sg_result result = sg_compile_project(argv[1], argv[2], &diagnostics);
    if (diagnostics) { puts(diagnostics); sg_free(diagnostics); }
    printf("CPU_PRECOMPILE_RESULT=%d\n", result);
    return result == SG_OK ? 0 : 1;
}
