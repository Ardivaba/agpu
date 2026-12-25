/* The project's own mouse pointers ("sgpu.cursors"), for the hosts that show them (include/sgpu.h sg_game_cursor). */
#include "game/game_internal.h"

#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "stb_image.h"

SG_API sg_result sg_game_cursor(sg_game* game, uint32_t index, uint32_t px, sg_cursor* out)
{
    if (!game || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_cursor: null argument");
    memset(out, 0, sizeof *out);
    char path[1200];
    sg_path_join(path, sizeof path, sg_game_project_dir(game), "project.json");
    char* text = sg_read_file(path, NULL);
    cJSON* root = text ? cJSON_Parse(text) : NULL;
    free(text);
    const cJSON* list = cJSON_GetObjectItemCaseSensitive(cJSON_GetObjectItemCaseSensitive(root, "sgpu"), "cursors");
    const cJSON* c = cJSON_IsArray(list) ? cJSON_GetArrayItem(list, (int)index) : NULL;
    const cJSON* file = cJSON_GetObjectItemCaseSensitive(c, "file");
    if (!cJSON_IsString(file)) { cJSON_Delete(root); return sg_fail(SG_ERROR_INVALID_ARG, "no cursor %u", index); }
    const cJSON* size = cJSON_GetObjectItemCaseSensitive(c, "size");
    const cJSON* hot = cJSON_GetObjectItemCaseSensitive(c, "hot");
    const cJSON* down = cJSON_GetObjectItemCaseSensitive(c, "down");
    out->size = cJSON_IsNumber(size) ? (float)size->valuedouble : 32.0f;
    out->down = cJSON_IsNumber(down) ? down->valueint : (int32_t)index;
    if (cJSON_IsArray(hot) && cJSON_GetArraySize(hot) == 2)
        for (int k = 0; k < 2; k++) out->hot[k] = (float)cJSON_GetArrayItem(hot, k)->valuedouble;
    sg_path_join(path, sizeof path, sg_game_project_dir(game), file->valuestring);
    cJSON_Delete(root);
    size_t bytes = 0;
    char* data = sg_read_file(path, &bytes);
    int w = 0, h = 0, n = 0;
    stbi_uc* img = data ? stbi_load_from_memory((const stbi_uc*)data, (int)bytes, &w, &h, &n, 4) : NULL;
    free(data);
    if (!img) return sg_fail(SG_ERROR_IO, "cursor %u: can't read %s", index, path);
    uint32_t oh = px ? px : (uint32_t)h, ow = px ? (uint32_t)((float)w * (float)px / (float)h + 0.5f) : (uint32_t)w;
    if (!ow) ow = 1;
    out->rgba = malloc((size_t)ow * oh * 4);
    if (!out->rgba) { stbi_image_free(img); return sg_fail(SG_ERROR, "out of memory"); }
    /* each pixel is the mean of what it covers, weighed by how solid that is */
    for (uint32_t y = 0; y < oh; y++)
        for (uint32_t x = 0; x < ow; x++) {
            int x0 = (int)((uint64_t)x * (uint32_t)w / ow), x1 = (int)((uint64_t)(x + 1) * (uint32_t)w / ow);
            int y0 = (int)((uint64_t)y * (uint32_t)h / oh), y1 = (int)((uint64_t)(y + 1) * (uint32_t)h / oh);
            if (x1 <= x0) x1 = x0 + 1;
            if (y1 <= y0) y1 = y0 + 1;
            uint64_t sum[3] = { 0 }, a = 0;
            for (int q = y0; q < y1; q++)
                for (int p = x0; p < x1; p++) {
                    const stbi_uc* s = img + ((size_t)q * (size_t)w + (size_t)p) * 4;
                    for (int k = 0; k < 3; k++) sum[k] += (uint64_t)s[k] * s[3];
                    a += s[3];
                }
            uint8_t* d = out->rgba + ((size_t)y * ow + x) * 4;
            for (int k = 0; k < 3; k++) d[k] = a ? (uint8_t)(sum[k] / a) : 0;
            d[3] = (uint8_t)(a / (uint64_t)((x1 - x0) * (y1 - y0)));
        }
    out->hot[0] *= (float)ow / (float)w;
    out->hot[1] *= (float)oh / (float)h;
    out->width = ow;
    out->height = oh;
    stbi_image_free(img);
    return SG_OK;
}
