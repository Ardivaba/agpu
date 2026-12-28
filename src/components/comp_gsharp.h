/*
 * comp_gsharp.h — GPU# (.gs) component sources: the GLSL the GPU# compiler (gsc) generates for them, cached by the
 * hash of the sources. See comp_gsharp.c and docs/gsharp.md.
 */
#ifndef SGPU_COMP_GSHARP_H
#define SGPU_COMP_GSHARP_H

#include "comp.h"

/* Appends the component files GPU# generates for the .gs files of code_dir to files[*n..] (capacity *cap, realloc'd).
   Each gets rel = the .gs file that declares it, path = that .gs file, mtime = the hash of all GPU# inputs (so any .gs
   change restamps them all). Returns SG_OK when there are no .gs files or they compiled, SG_ERROR_COMPILE with
   file:line:col diagnostics otherwise (also when there's no generated GLSL and no compiler). */
sg_result comp_gsharp_discover(const char* code_dir, const char* rel_prefix, comp_file** files, uint32_t* n, uint32_t* cap, sg_str* diag);
sg_result comp_gsharp_discover_with_tools(const char* code_dir, const char* rel_prefix, const char* tool_dir,
                                         comp_file** files, uint32_t* n, uint32_t* cap, sg_str* diag);

/* The name of the generated folder that belongs to the sources as they are on the disk now (thread-safe). */
bool comp_gsharp_key(const char* code_dir, const char* rel_prefix, char* out, size_t cap);

/* What the game code of code_dir says: names and contents of every source, whatever the time they were written. */
uint64_t comp_sources_hash(const char* code_dir, const char* but);

/* Cheap live-reload precheck of original source names, sizes and full-resolution write times, project/input settings,
   and the resolved compiler build. Never reads source/generated text or starts the compiler. False means metadata
   could not be collected reliably: callers must perform normal discovery instead of treating the tree as unchanged. */
bool comp_source_stamp(const char* code_dir, const char* rel_prefix, uint64_t* stamp);

/* Schema of the components a .gs / .gsx file declares (sg_component_schema_json for such a path). NULL for other paths. */
char* comp_gsharp_schema_json(const char* path);

/* Stops the persistent compiler process (process exit / tests). */
void comp_gsharp_shutdown(void);

#endif
