/* Force-included into every web build file: the MSVC/MinGW CRT names the runtime uses without windows.h. */
#ifndef SGPU_WEB_PRELUDE_H
#define SGPU_WEB_PRELUDE_H
#include <stdio.h>
#include <string.h>
#include <strings.h>
#define _stricmp strcasecmp
#define _strnicmp strncasecmp
#define _fseeki64 fseeko
#define _ftelli64 ftello
#define _strdup strdup
/* the Win32 names too: files that take windows.h only under _WIN32 still use its types in shared code */
#ifndef __ASSEMBLER__
#include "windows.h"
#endif
#endif
