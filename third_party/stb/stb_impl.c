/* Single translation unit with the stb implementations used by sgpu (stb_image for textures, stb_image_write
   for screenshots, stb_truetype for the text font). Compiled with warnings off by native/build.mjs. */
#define STB_IMAGE_IMPLEMENTATION
#define STBI_WINDOWS_UTF8
#define STBI_NO_STDIO_DEFAULT_IS_FINE
#include "stb_image.h"
#define STB_IMAGE_WRITE_IMPLEMENTATION
#define STBIW_WINDOWS_UTF8
#include "stb_image_write.h"
#define STB_TRUETYPE_IMPLEMENTATION
#include "stb_truetype.h"
