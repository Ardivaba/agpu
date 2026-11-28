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
#endif
