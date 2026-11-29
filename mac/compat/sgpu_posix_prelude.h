/* Force-included into every macOS build file: the MSVC/MinGW CRT names the runtime uses without windows.h. */
#ifndef SGPU_POSIX_PRELUDE_H
#define SGPU_POSIX_PRELUDE_H
#include <stdio.h>
#include <string.h>
#include <strings.h>
#define _stricmp strcasecmp
#define _strnicmp strncasecmp
#define _fseeki64 fseeko
#define _ftelli64 ftello
#define _strdup strdup
/* fopen of the runtime's own sources (SGPU_BUILD) through its file map (sg_set_file_system: a read-only game root with
   a writable overlay; src/core/vfs.c, served in win32_posix.c) */
#if defined(SGPU_BUILD)
__attribute__((visibility("default"))) FILE* sg_compat_fopen(const char* path, const char* mode);
#define fopen sg_compat_fopen
#endif
#endif
