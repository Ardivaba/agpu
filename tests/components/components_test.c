/* components_test.c — GPU components: parser unit tests (fields, attributes, defaults, metadata, events, error lines),
   schema API, runtime on examples/components-basic (a project with only scene.json + Code/), OnDestroy through
   set_scene_json, compile-error line mapping, hot reload, OnRenderPixel and texture properties (examples/traced-sphere). Usage: components_test <native_dir> <out_dir> */
#include "components/comp.h"
#include "sgpu.h"
#include "particles/particles.h"
#include "core/spv_access.h"
#include "game/sched.h"

#include "stb_image.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#ifdef __APPLE__
#include "mac_shim.h"   /* CopyFileA, MoveFileA, SetFileTime ...: not in mac/compat */
#endif

static int g_fail = 0;
static char g_native[1024], g_out[1024];
#define CHECK(cond, ...) do { if (cond) { printf("  ok   "); printf(__VA_ARGS__); printf("\n"); } \
                              else { printf("  FAIL "); printf(__VA_ARGS__); printf("  (%s:%d)\n", __FILE__, __LINE__); g_fail++; } } while (0)

static void logfn(void* user, int32_t level, const char* msg)
{
    (void)user;
    if (level >= SG_LOG_WARN) printf("    [%s] %s\n", level == SG_LOG_WARN ? "warn" : "error", msg);
}

static const comp_field* field(const comp_file* f, const char* name)
{
    for (uint32_t i = 0; i < f->field_count; i++) if (strcmp(f->fields[i].name, name) == 0) return &f->fields[i];
    return NULL;
}

/* ------------------------------------------------------------------ parser */

static void test_parser(void)
{
    printf("parser\n");
    const char* src =
        "//@ title \"Spinning Thing\"\n"                                   /* 1 */
        "//@ category \"Motion\"\n"                                        /* 2 */
        "//@ icon \"rotate_right\"\n"                                      /* 3 */
        "//@ order 10\n"                                                   /* 4 */
        "#define HALF 0.5\n"                                               /* 5 */
        "[Property, Range(0, 720), Step(5), Title(\"Speed\")] float Speed = 90.0;\n"   /* 6 */
        "[Property] vec3 Axis = vec3(0.0, 1.0, 0.0);\n"                    /* 7 */
        "[Property, Color] vec4 Tint = vec4(1, 0.5, 0.25, 1);\n"           /* 8 */
        "[Property, Group(\"Advanced\"), Description(\"weights\")] float W[4] = float[4](1.0, 2.0, 3.0, 4.0);\n"  /* 9 */
        "[State] float Spun;\n"                                            /* 10 */
        "[Property] Entity Target;\n"                                      /* 11 */
        "[Property, Hide] int Mode = -2 * 3;\n"                            /* 12 */
        "[State] bool Flag = true;\n"                                      /* 13 */
        "[Property] mat4 M = mat4(2.0);\n"                                 /* 14 */
        "[Property] vec3 Arr[2] = vec3[2](vec3(1), vec3(2, 3, 4));\n"      /* 15 */
        "const float K = 2.0; /* [Property] float NotAField; */\n"         /* 16 */
        "float helper(float x) { return x * K; }\n"                        /* 17 */
        "void OnStart() { Spun = 0.0; }\n"                                 /* 18 */
        "void OnFixedUpdate(void)\n{\n    Spun += helper(Speed);\n    if (true) { float a[2]; a[0] = 1.0; }\n}\n"  /* 19..23 */
        "void OnUpdate() {}\n";                                            /* 24 */
    sg_str diag = { 0 };
    comp_file f;
    sg_result r = comp_parse_text(src, "Spinner", "Code/Spinner.glsl", &f, &diag);
    CHECK(r == SG_OK, "parse ok (%s)", diag.data ? diag.data : "");
    CHECK(f.is_component && f.field_count == 10, "10 fields (%u)", f.field_count);
    CHECK(strcmp(f.title, "Spinning Thing") == 0 && strcmp(f.category, "Motion") == 0 && strcmp(f.icon, "rotate_right") == 0 && f.order == 10,
          "metadata: '%s' '%s' '%s' %d", f.title, f.category, f.icon, f.order);
    CHECK(f.has_event[COMP_EV_START] && f.has_event[COMP_EV_FIXED] && f.has_event[COMP_EV_UPDATE] && !f.has_event[COMP_EV_DESTROY], "events");
    const comp_field* sp = field(&f, "Speed");
    CHECK(sp && sp->property && sp->def[0] == 90.0 && sp->attr_count == 4 && sp->line == 6, "Speed: property, default 90, 4 attrs, line %d", sp ? sp->line : -1);
    const comp_field* ax = field(&f, "Axis");
    CHECK(ax && ax->def[1] == 1.0 && ax->offset == 32, "Axis default (0,1,0), std430 offset %u (expected 32)", ax ? ax->offset : 0);
    const comp_field* w = field(&f, "W");
    CHECK(w && w->array_len == 4 && w->def[3] == 4.0 && w->stride == 4, "W[4] defaults + stride %u", w ? w->stride : 0);
    const comp_field* t = field(&f, "Target");
    CHECK(t && strcmp(t->type->glsl, "uint") == 0 && t->def[0] == 0, "Entity -> uint, default 0");
    const comp_field* mo = field(&f, "Mode");
    CHECK(mo && mo->def[0] == -6.0, "constant arithmetic default (-6): %g", mo ? mo->def[0] : 0);
    const comp_field* m = field(&f, "M");
    CHECK(m && m->def[0] == 2 && m->def[5] == 2 && m->def[1] == 0 && m->offset % 16 == 0, "mat4(2) diagonal, 16-aligned");
    const comp_field* arr = field(&f, "Arr");
    CHECK(arr && arr->stride == 16 && arr->def[3] == 2 && arr->def[5] == 4, "vec3[2]: stride 16, values flattened");
    CHECK(f.struct_size % 16 == 0, "struct size %u multiple of 16", f.struct_size);
    /* declarations blanked, line numbers preserved, everything else verbatim */
    int lines = 1;
    for (const char* p = f.code; *p; p++) lines += *p == '\n';
    CHECK(lines == 25 && strstr(f.code, "float Speed") == NULL && strstr(f.code, "Range(0, 720)") == NULL && strstr(f.code, "float helper(float x)") && strstr(f.code, "NotAField"),
          "code keeps %d lines, fields stripped, comments kept", lines);
    cJSON* schema = comp_schema(&f);
    char* js = cJSON_PrintUnformatted(schema);
    CHECK(js && strstr(js, "\"Range\":[0,720]") && strstr(js, "\"Title\":\"Speed\"") && strstr(js, "\"Color\":true") && strstr(js, "\"kind\":\"state\""),
          "schema JSON has attributes and kinds");
    free(js);
    cJSON_Delete(schema);
    comp_file_free(&f);
    sg_str_free(&diag);

    /* errors map to the user's lines */
    const char* bad =
        "// header\n"
        "[Property] float Ok = 1.0;\n"
        "[Property] double Bad = 2.0;\n"             /* 3: unsupported type */
        "[Property] float NoConst = sin(1.0) + Ok;\n" /* 4: not constant */
        "float Plain;\n"
        "[Range(0,1)] float NoKind;\n"               /* 6: needs Property/State */
        "void OnStart(int x) {}\n";                  /* 7: parameters */
    r = comp_parse_text(bad, "Bad", "Code/Bad.glsl", &f, &diag);
    CHECK(r == SG_ERROR_COMPILE, "bad file rejected");
    CHECK(diag.data && strstr(diag.data, "Code/Bad.glsl:3: error: field 'Bad': unsupported type 'double'"), "line 3: unsupported type");
    CHECK(diag.data && strstr(diag.data, "Code/Bad.glsl:4: error: field 'NoConst'"), "line 4: non-constant default");
    CHECK(diag.data && strstr(diag.data, "Code/Bad.glsl:6: error: field 'NoKind' needs [Property], [State] or [Local]"), "line 6: missing kind");
    CHECK(diag.data && strstr(diag.data, "Code/Bad.glsl:7: error: OnStart must take no parameters"), "line 7: lifecycle signature");
    printf("%s", diag.data ? diag.data : "");
    comp_file_free(&f);
    sg_str_free(&diag);

    /* owner prediction: [Owner] slot + [Predicted] words mask */
    const char* pred =
        "[Property, Owner] int Slot = 0;\n"            /* word 4 (after the 16-byte header) */
        "[State, Predicted] vec3 Feet;\n"              /* words 8,9,10 (vec3 aligned to 16) */
        "[State] float Other;\n"                       /* word 11 */
        "[State, Predicted(Tolerance = 50.0)] float Yaw;\n" /* word 12 */
        "void OnFixedUpdate() {}\n";
    r = comp_parse_text(pred, "Pred", "Code/Pred.glsl", &f, &diag);
    CHECK(r == SG_OK && f.owner_word == 4 && f.predict_mask[0] == ((1u << 8) | (1u << 9) | (1u << 10) | (1u << 12)) && f.predicted_words == 4 &&
          field(&f, "Yaw")->tolerance == 50.0f, "[Owner] word %u, [Predicted] mask 0x%x (%u words), tolerance", f.owner_word, f.predict_mask[0], f.predicted_words);
    comp_file_free(&f);
    sg_str_free(&diag);
    r = comp_parse_text("[Property, Owner] vec2 Bad;\n[State, Predicted] float A;\n[Property, Owner] int Two;\nvoid OnUpdate() {}\n", "PredBad", "Code/PredBad.glsl", &f, &diag);
    CHECK(r == SG_ERROR_COMPILE && strstr(diag.data, "Code/PredBad.glsl:1: error: [Owner] field 'Bad' must be a single int or uint") &&
          strstr(diag.data, "Code/PredBad.glsl:3: error: only one [Owner]"), "[Owner] rules enforced");
    comp_file_free(&f);
    sg_str_free(&diag);

    /* [Local] layout (own struct), [Message] / [Rpc] / [Draw] functions */
    const char* meth =
        "[State] float A;\n"
        "[Local] vec3 L;\n"
        "[Local] float M = 2.0;\n"
        "[Property] Entity Body;\n"
        "[Property, Owner] int Slot;\n"
        "[Message] void Damage(float amount, in vec3 from) { A -= amount; }\n"
        "[Rpc(To = Rpc.Owner)]\n"
        "void Flash(vec3 at, float s, bool b, ivec2 q) {}\n"
        "[Draw(Body)] SgVertexOut BodyVertex(SgSkinnedVertex v) { return sgProject(v.position); }\n"
        "[Draw(Body)] vec4 BodyPixel(SgSurface s) { return sgLightingStandard(s); }\n"
        "[Draw] bool Shield(vec3 ro, vec3 rd, inout float hitT, inout vec3 color) { return false; }\n"
        "[Draw(AfterLighting)] vec4 Screen(SgScreenPixel px) { return px.color; }\n";
    r = comp_parse_text(meth, "Meth", "Code/Meth.glsl", &f, &diag);
    CHECK(r == SG_OK && f.local_count == 2 && field(&f, "L")->offset == 0 && field(&f, "M")->offset == 12 && f.local_size == 16 &&
          field(&f, "Body")->offset == 20 && f.struct_size == 28, "[Local] fields in their own struct (local %u B, replicated %u B) %s",
          f.local_size, f.struct_size, diag.data ? diag.data : "");
    CHECK(f.method_count == 6 && f.message_count == 2 && f.methods[0].kind == COMP_METHOD_MESSAGE && f.methods[0].arg_words == 4 &&
          f.methods[1].kind == COMP_METHOD_RPC && f.methods[1].rpc_to == COMP_RPC_OWNER && f.methods[1].id == 1 && f.methods[1].arg_words == 7 &&
          f.methods[2].kind == COMP_METHOD_DRAW_VERTEX && f.methods[2].target_field == 3 && f.methods[3].kind == COMP_METHOD_DRAW_PIXEL &&
          f.methods[4].kind == COMP_METHOD_DRAW_RAY && f.has_render && !f.has_render_fn && f.methods[5].kind == COMP_METHOD_DRAW_SCREEN && f.has_screen,
          "attributed functions: message, rpc(Owner), vertex/pixel(Body), ray, screen");
    CHECK(f.code && strstr(f.code, "void Damage(float amount") && !strstr(f.code, "[Message]") && !strstr(f.code, "[Rpc"), "attributes blanked, functions kept");
    comp_file_free(&f);
    sg_str_free(&diag);
    const char* badm =
        "[Property] float P;\n"
        "[Message] float NotVoid() { return 1.0; }\n"   /* 2 */
        "[Message] void TooBig(mat4 m) {}\n"            /* 3 */
        "[Rpc(Somewhere)] void Where() {}\n"            /* 4 */
        "[Draw(P)] vec4 Pix(SgSurface s) { return vec4(0); }\n"   /* 5: not an Entity */
        "[Local, Property] float LP;\n"                 /* 6 */
        "[State] vec3 Position;\n"                      /* 7: hides an implicit member */
        "[Message] void Big(vec4 a, vec4 b, vec4 c) {}\n";   /* 8: 12 words */
    r = comp_parse_text(badm, "BadM", "Code/BadM.glsl", &f, &diag);
    CHECK(r == SG_ERROR_COMPILE && strstr(diag.data, "BadM.glsl:2: error: [Message] 'NotVoid' must return void") &&
          strstr(diag.data, "BadM.glsl:3: error: function 'TooBig': parameter 'm'") && strstr(diag.data, "BadM.glsl:4: error: [Rpc] 'Where': unknown target") &&
          strstr(diag.data, "BadM.glsl:5: error: [Draw(P)] 'Pix': 'P' must be an Entity field") && strstr(diag.data, "BadM.glsl:6: error: field 'LP' can't be both [Local] and [Property]") &&
          strstr(diag.data, "BadM.glsl:7: error: field 'Position' hides the implicit member") && strstr(diag.data, "BadM.glsl:8: error: function 'Big': its parameters take 12"),
          "attributed function / [Local] errors at their lines");
    printf("%s", diag.data ? diag.data : "");
    comp_file_free(&f);
    sg_str_free(&diag);

    /* shared include: no fields, no lifecycle -> not a component */
    r = comp_parse_text("#define X 1\nfloat util(float a) { return a; }\n", "Util", "Code/Util.glsl", &f, &diag);
    CHECK(r == SG_OK && !f.is_component, "plain GLSL file is not a component");
    comp_file_free(&f);
    sg_str_free(&diag);

    /* schema API (sgpu.h) */
    char path[1200];
    snprintf(path, sizeof path, "%s/examples/components-basic/Code/Motion/Rotator.glsl", g_native);
    char* json = NULL;
    r = sg_component_schema_json(path, &json);
    CHECK(r == SG_OK && json && strstr(json, "\"type\":\t\"Rotator\"") && strstr(json, "\"ok\":\ttrue"), "sg_component_schema_json(Rotator.glsl)");
    sg_free(json);
    snprintf(path, sizeof path, "%s/examples/components-basic/Code", g_native);
    r = sg_components_schema_json(path, &json);
    int n = 0;
    for (const char* p = json; p && (p = strstr(p, "\"isComponent\"")); p++) n++;
    cJSON* root = json ? cJSON_Parse(json) : NULL;
    int count = root ? cJSON_GetArraySize(cJSON_GetObjectItem(root, "components")) : 0;
    CHECK(r == SG_OK && count == 5, "sg_components_schema_json(Code): %d components (BeaconShared.glsl excluded)", count);
    cJSON_Delete(root);
    sg_free(json);
}

/* ------------------------------------------------------------------ runtime helpers */

static cJSON* scene_entity(cJSON* scene, uint32_t id)
{
    cJSON* e;
    cJSON_ArrayForEach(e, cJSON_GetObjectItem(scene, "entities"))
        if ((uint32_t)cJSON_GetNumberValue(cJSON_GetObjectItem(e, "id")) == id) return e;
    return NULL;
}
static float jf(cJSON* arr, int i) { return (float)cJSON_GetNumberValue(cJSON_GetArrayItem(arr, i)); }

static cJSON* get_scene(sg_game* g)
{
    char* s = NULL;
    if (sg_game_get_scene_json(g, &s) != SG_OK) return NULL;
    cJSON* j = cJSON_Parse(s);
    sg_free(s);
    return j;
}

static cJSON* dump(sg_game* g)
{
    char* s = sg_components_dump_json(g);
    cJSON* j = s ? cJSON_Parse(s) : NULL;
    free(s);
    return j;
}
static cJSON* find_inst(cJSON* d, const char* type, uint32_t entity)
{
    cJSON* o;
    cJSON_ArrayForEach(o, d)
        if (strcmp(cJSON_GetStringValue(cJSON_GetObjectItem(o, "type")), type) == 0 && (uint32_t)cJSON_GetNumberValue(cJSON_GetObjectItem(o, "entity")) == entity) return o;
    return NULL;
}

static void run_frames(sg_game* g, sg_view* v, int n)
{
    for (int i = 0; i < n; i++) { sg_game_update(g, 1.0 / 60.0); sg_game_render(g, v); }
}

static bool copy_tree(const char* from, const char* to)
{
    CreateDirectoryA(to, NULL);
    char pattern[1100];
    snprintf(pattern, sizeof pattern, "%s/*", from);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pattern, &fd);
    if (h == INVALID_HANDLE_VALUE) return false;
    do {
        if (fd.cFileName[0] == '.') continue;
        char a[1100], b[1100];
        snprintf(a, sizeof a, "%s/%s", from, fd.cFileName);
        snprintf(b, sizeof b, "%s/%s", to, fd.cFileName);
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) copy_tree(a, b);
        else CopyFileA(a, b, FALSE);
    } while (FindNextFileA(h, &fd));
    FindClose(h);
    return true;
}

static void write_text(const char* path, const char* text)
{
    FILE* f = fopen(path, "wb");
    if (f) { fwrite(text, 1, strlen(text), f); fclose(f); }
}

/* ------------------------------------------------------------------ runtime */

static void test_runtime(sg_context* ctx)
{
    printf("runtime: examples/components-basic (scene.json + Code/ only)\n");
    char dir[1200];
    snprintf(dir, sizeof dir, "%s/examples/components-basic", g_native);
    sg_game* g = NULL;
    sg_game_desc gd = { .size = sizeof gd };
    sg_result r = sg_game_load(ctx, dir, &gd, &g);
    CHECK(r == SG_OK, "load folder without project.json (%s)", r ? sg_last_error() : "");
    if (r) { if (g) printf("%s\n", sg_game_diagnostics(g)); sg_game_destroy(g); return; }
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, 800, 450, &v);
    cJSON* before = get_scene(g);
    run_frames(g, v, 90);
    sg_game_stats st = { .size = sizeof st };
    sg_game_get_stats(g, &st);
    printf("    %llu ticks, %llu frames\n", (unsigned long long)st.tick, (unsigned long long)st.frame);
    cJSON* after = get_scene(g);
    cJSON* d = dump(g);

    /* Rotator on the fan: spins around s&box Z = internal Y */
    cJSON* fan = scene_entity(after, 2);
    cJSON* fr = cJSON_GetObjectItem(fan, "rotation");
    CHECK(fabsf(jf(fr, 0)) < 1e-3f && fabsf(jf(fr, 2)) < 1e-3f && fabsf(jf(fr, 1)) > 0.2f,
          "fan rotated around the vertical (quat %.3f %.3f %.3f %.3f)", jf(fr, 0), jf(fr, 1), jf(fr, 2), jf(fr, 3));
    cJSON* rot = find_inst(d, "Rotator", 2);
    float spun = rot ? (float)cJSON_GetNumberValue(cJSON_GetObjectItem(rot, "Spun")) : 0;
    float expect = 180.0f * (float)st.tick / 60.0f;
    CHECK(rot && fabsf(spun - expect) < 1.0f && cJSON_IsTrue(cJSON_GetObjectItem(rot, "started")), "[State] Spun = %.1f deg (expected %.1f), OnStart ran", spun, expect);
    /* Bob: two components on one entity (Bobber + Rotator) */
    cJSON* bob0 = cJSON_GetObjectItem(scene_entity(before, 3), "position");
    cJSON* bob1 = cJSON_GetObjectItem(scene_entity(after, 3), "position");
    float t = (float)st.tick / 60.0f;
    float dy = jf(bob1, 1) - jf(bob0, 1), ey = 10.0f * 0.0254f * sinf((float)(st.tick - 1) / 60.0f * 0.5f * 6.2831853f);
    CHECK(fabsf(dy - ey) < 0.003f && fabsf(jf(bob1, 0) - jf(bob0, 0)) < 1e-4f, "Bobber moved along s&box Z = internal Y: %.4f m (expected %.4f, t=%.2f)", dy, ey, t);
    cJSON* bobrot = cJSON_GetObjectItem(scene_entity(after, 3), "rotation");
    CHECK(fabsf(jf(bobrot, 2)) > 0.05f && fabsf(jf(bobrot, 0)) < 1e-3f, "Bob also rotates around s&box X = internal -Z (quat z %.3f)", jf(bobrot, 2));
    /* Follower converges towards Bob + offset */
    cJSON* fol0 = cJSON_GetObjectItem(scene_entity(before, 4), "position");
    cJSON* fol1 = cJSON_GetObjectItem(scene_entity(after, 4), "position");
    float gx = jf(bob1, 0), gz = jf(bob1, 2);
    float d0 = hypotf(jf(fol0, 0) - gx, jf(fol0, 2) - gz), d1 = hypotf(jf(fol1, 0) - gx, jf(fol1, 2) - gz);
    CHECK(d1 < d0 * 0.3f && jf(fol1, 1) > jf(bob1, 1) + 0.5f, "Follower (Entity ref + Bobber_Get_Amplitude) closed in: %.2f -> %.2f m, above the target", d0, d1);
    /* Pulse (OnUpdate) */
    cJSON* ps = cJSON_GetObjectItem(scene_entity(after, 5), "scale");
    CHECK(fabsf(jf(ps, 0) - 1.0f) > 0.01f, "Pulse scaled the cube per frame (%.3f)", jf(ps, 0));
    /* live property edit while playing: the fan's Rotator goes to 360 deg/s, Spun keeps counting from where it was */
    r = sg_game_set_component_property(g, 2, "Rotator", 0, "Speed", "360");
    CHECK(r == SG_OK, "set_component_property(2, Rotator, Speed, 360) (%s)", r ? sg_last_error() : "");
    CHECK(sg_game_set_component_property(g, 2, "Rotator", 0, "Speed", "[1,2]") != SG_OK, "a value of the wrong shape is rejected");
    CHECK(sg_game_set_component_property(g, 2, "Rotator", 0, "Nope", "1") != SG_OK, "an unknown field is rejected");
    sg_game_stats st2 = { .size = sizeof st2 };
    sg_game_get_stats(g, &st2);
    uint64_t t0 = st2.tick;
    run_frames(g, v, 30);
    sg_game_get_stats(g, &st2);
    cJSON* d3 = dump(g);
    cJSON* rot3 = find_inst(d3, "Rotator", 2);
    float spun3 = rot3 ? (float)cJSON_GetNumberValue(cJSON_GetObjectItem(rot3, "Spun")) : 0;
    float expect3 = spun + 360.0f * (float)(st2.tick - t0) / 60.0f;
    CHECK(fabsf(spun3 - expect3) < 1.0f, "Spun %.1f after the edit (expected %.1f: [State] kept, new speed used)", spun3, expect3);
    /* one entity's values without waiting: request + poll (Bob = Bobber + Rotator), an entity without instances = [] */
    {
        char* vj = NULL;
        sg_result nothing = sg_game_component_values_poll(g, 3, &vj);
        sg_result rq = sg_game_component_values_request(g, 3);
        sg_result busy = sg_game_component_values_request(g, 3);
        sg_result pr = 1;
        int rounds = 0;
        for (; rounds < 20 && pr == 1; rounds++) { pr = sg_game_component_values_poll(g, 3, &vj); if (pr == 1) run_frames(g, v, 1); }
        cJSON* vals = vj ? cJSON_Parse(vj) : NULL;
        cJSON* vb = find_inst(vals, "Bobber", 3);
        cJSON* vr = find_inst(vals, "Rotator", 3);
        cJSON* runs = vr ? cJSON_GetObjectItem(vr, "runs") : NULL;
        CHECK(nothing == 1 && rq == SG_OK && (busy == 1 || busy == SG_OK) && pr == SG_OK && cJSON_GetArraySize(vals) == 2 && vb && vr &&
              cJSON_IsNumber(cJSON_GetObjectItem(vr, "Spun")) && cJSON_IsString(runs) && strcmp(runs->valuestring, "gpu") == 0 &&
              cJSON_IsTrue(cJSON_GetObjectItem(vr, "started")),
              "component_values request + poll for entity 3: %d instance(s) after %d poll(s): %s", vals ? cJSON_GetArraySize(vals) : -1, rounds, vj ? vj : "(none)");
        CHECK(sg_game_component_values_poll(g, 3, &vj) == 1, "a taken answer is not given twice");
        cJSON_Delete(vals);
        sg_free(vj);
        vj = NULL;
        rq = sg_game_component_values_request(g, 99999);
        pr = 1;
        for (int i = 0; i < 20 && pr == 1; i++) { pr = sg_game_component_values_poll(g, 99999, &vj); if (pr == 1) run_frames(g, v, 1); }
        CHECK(rq == SG_OK && pr == SG_OK && vj && strcmp(vj, "[]") == 0, "component_values of an entity without instances = %s", vj ? vj : "(none)");
        sg_free(vj);
    }
    /* sg_game_set_entity_components on an entity of the scene file (it used to do nothing there): the Pulse cube gets a
       Rotator next to its Pulse */
    {
        cJSON* ent5 = scene_entity(after, 5);
        cJSON* comps = cJSON_Duplicate(cJSON_GetObjectItem(ent5, "components"), 1);
        cJSON* rc = cJSON_CreateObject();
        cJSON_AddStringToObject(rc, "type", "Rotator");
        cJSON_AddNumberToObject(rc, "Speed", 90);
        cJSON_AddItemToArray(comps, rc);
        char* cj = cJSON_PrintUnformatted(comps);
        sg_result sr = sg_game_set_entity_components(g, 5, cj);
        free(cj);
        cJSON_Delete(comps);
        run_frames(g, v, 5);
        cJSON* d5 = dump(g);
        cJSON* r5 = find_inst(d5, "Rotator", 5);
        CHECK(sr == SG_OK && r5 && find_inst(d5, "Pulse", 5) && cJSON_GetNumberValue(cJSON_GetObjectItem(r5, "Speed")) == 90,
              "set_entity_components on a scene-file entity adds a Rotator to entity 5 (%s)", r5 ? "there" : "missing");
        cJSON_Delete(d5);
    }
    /* entity enabled: the fan off stops its Rotator (Spun holds), on again it spins on from there */
    {
        sg_result off = sg_game_set_entity_enabled(g, 2, 0);
        run_frames(g, v, 3);
        cJSON* a = dump(g);
        float s0 = (float)cJSON_GetNumberValue(cJSON_GetObjectItem(find_inst(a, "Rotator", 2), "Spun"));
        run_frames(g, v, 20);
        cJSON* b = dump(g);
        float s1 = (float)cJSON_GetNumberValue(cJSON_GetObjectItem(find_inst(b, "Rotator", 2), "Spun"));
        sg_result on = sg_game_set_entity_enabled(g, 2, 1);
        run_frames(g, v, 20);
        cJSON* c = dump(g);
        float s2 = (float)cJSON_GetNumberValue(cJSON_GetObjectItem(find_inst(c, "Rotator", 2), "Spun"));
        CHECK(off == SG_OK && on == SG_OK && s1 == s0 && s2 > s1 + 10.0f, "entity enabled: off holds Spun (%.1f -> %.1f), on spins on (%.1f)", s0, s1, s2);
        cJSON_Delete(a); cJSON_Delete(b); cJSON_Delete(c);
    }
    cJSON_Delete(d3);
    char* sj = NULL;
    sg_game_get_scene_json(g, &sj);
    CHECK(sj && strstr(sj, "\"Speed\":\t360"), "the scene document carries the edited value");
    sg_free(sj);
    cJSON_Delete(after);
    after = get_scene(g);
    spun = spun3;

    char png[1200];
    snprintf(png, sizeof png, "%s/components_basic.png", g_out);
    sg_view_screenshot(v, png);
    printf("    wrote %s\n", png);

    /* OnDestroy: remove the Beacon through set_scene_json */
    cJSON* edited = cJSON_Duplicate(after, 1);
    cJSON* ents = cJSON_GetObjectItem(edited, "entities");
    int idx = 0;
    cJSON* e;
    cJSON_ArrayForEach(e, ents) { if ((uint32_t)cJSON_GetNumberValue(cJSON_GetObjectItem(e, "id")) == 6) break; idx++; }
    cJSON_DeleteItemFromArray(ents, idx);
    /* and edit a property: the fan stops */
    cJSON* fan_comp = cJSON_GetArrayItem(cJSON_GetObjectItem(scene_entity(edited, 2), "components"), 0);
    cJSON_ReplaceItemInObject(fan_comp, "Speed", cJSON_CreateNumber(0));
    char* text = cJSON_PrintUnformatted(edited);
    r = sg_game_set_scene_json(g, text);
    CHECK(r == SG_OK, "set_scene_json without the Beacon (%s)", r ? sg_last_error() : "");
    free(text);
    cJSON_Delete(edited);
    bool got = false;
    uint32_t code = 0, ticks = 0;
    for (int i = 0; i < 10 && !got; i++) {
        run_frames(g, v, 1);
        sg_event evs[32];
        uint32_t n = 0;
        sg_game_poll_events(g, evs, 32, &n);
        for (uint32_t k = 0; k < n; k++) if (evs[k].type == SG_EVENT_USER + 1) { got = true; code = evs[k].a; ticks = evs[k].b; }
    }
    CHECK(got && code == 42 && ticks > 60, "OnDestroy event from the removed Beacon (code %u, %u ticks)", code, ticks);
    cJSON* d2 = dump(g);
    cJSON* rot2 = find_inst(d2, "Rotator", 2);
    float spun2 = rot2 ? (float)cJSON_GetNumberValue(cJSON_GetObjectItem(rot2, "Spun")) : -1;
    CHECK(rot2 && cJSON_GetNumberValue(cJSON_GetObjectItem(rot2, "Speed")) == 0 && spun2 >= spun,
          "property edit applied (Speed 0), [State] kept across set_scene_json (Spun %.1f)", spun2);
    cJSON_Delete(d2);
    cJSON_Delete(d);
    cJSON_Delete(before);
    cJSON_Delete(after);
    sg_view_destroy(v);
    sg_game_destroy(g);
}

/* ------------------------------------------------------------------ OnRenderPixel + texture properties */

static void test_render(sg_context* ctx)
{
    printf("render: examples/traced-sphere (OnRenderPixel, Texture, DataTexture)\n");
    /* parser */
    const char* src =
        "[Property, Wrap(\"clamp\")] Texture Atlas = \"tex/a.png\";\n"
        "[Property] DataTexture World;\n"
        "bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color) { return false; }\n";
    sg_str diag = { 0 };
    comp_file f;
    sg_result r = comp_parse_text(src, "Ring", "Code/Ring.glsl", &f, &diag);
    const comp_field* a = field(&f, "Atlas");
    const comp_field* w = field(&f, "World");
    CHECK(r == SG_OK && f.is_component && f.has_render && f.has_textures, "OnRenderPixel + texture fields parse (%s)", diag.data ? diag.data : "");
    CHECK(a && a->type->texture == COMP_TEX_IMAGE && strcmp(a->def_text, "tex/a.png") == 0 && w && w->type->texture == COMP_TEX_DATA && !w->def_text[0],
          "Texture default path, DataTexture without one");
    cJSON* schema = comp_schema(&f);
    char* sj = cJSON_PrintUnformatted(schema);
    CHECK(sj && strstr(sj, "\"OnRenderPixel\"") && strstr(sj, "\"default\":\"tex/a.png\"") && strstr(sj, "\"type\":\"DataTexture\""), "schema: event and texture fields");
    free(sj);
    cJSON_Delete(schema);
    comp_file_free(&f);
    sg_str_free(&diag);
    comp_file bad;
    sg_str bd = { 0 };
    r = comp_parse_text("[Property] Texture T = 3;\n[State] DataTexture D;\n", "Bad", "Code/Bad.glsl", &bad, &bd);
    CHECK(r != SG_OK && bd.data && strstr(bd.data, "Code/Bad.glsl:1:") && strstr(bd.data, "Code/Bad.glsl:2:"), "non-string texture default and [State] texture are errors");
    comp_file_free(&bad);
    sg_str_free(&bd);

    /* runtime: a traced sphere half inside a raster box */
    char dir[1200];
    snprintf(dir, sizeof dir, "%s/examples/traced-sphere", g_native);
    sg_game* g = NULL;
    sg_game_desc gd = { .size = sizeof gd };
    r = sg_game_load(ctx, dir, &gd, &g);
    CHECK(r == SG_OK, "load traced-sphere (%s)", r ? sg_last_error() : "");
    if (r) { if (g) printf("%s\n", sg_game_diagnostics(g)); sg_game_destroy(g); return; }
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, 640, 360, &v);
    run_frames(g, v, 10);
    uint32_t id_sphere = 0, id_box = 0, id_small = 0, id_sky = 1, id_inside = 0;
    sg_game_pick(g, v, 290, 180, &id_sphere);
    sg_game_pick(g, v, 425, 190, &id_box);
    sg_game_pick(g, v, 166, 264, &id_small);
    sg_game_pick(g, v, 320, 30, &id_sky);
    sg_game_pick(g, v, 365, 180, &id_inside);   /* where the box comes out of the sphere: the box is nearer there */
    CHECK(id_sphere == 3, "pick on the traced sphere = its entity (%u)", id_sphere);
    CHECK(id_box == 2, "pick on the raster box = 2 (%u)", id_box);
    CHECK(id_small == 4, "pick on the second instance = 4 (%u)", id_small);
    CHECK(id_sky == 0, "pick on the sky = 0 (%u)", id_sky);
    printf("    pick where box and sphere intersect: %u\n", id_inside);
    cJSON* d = dump(g);
    cJSON* s3 = find_inst(d, "TracedSphere", 3);
    cJSON* s4 = find_inst(d, "TracedSphere", 4);
    const char* pat = s3 ? cJSON_GetStringValue(cJSON_GetObjectItem(s3, "Pattern")) : NULL;
    const char* pal = s3 ? cJSON_GetStringValue(cJSON_GetObjectItem(s3, "Palette")) : NULL;
    const char* pat4 = s4 ? cJSON_GetStringValue(cJSON_GetObjectItem(s4, "Pattern")) : NULL;
    CHECK(pat && strstr(pat, "checker.png") && pal && strstr(pal, "palette.bin") && pat4 && !pat4[0],
          "texture properties resolved (%s, %s, empty = '%s')", pat ? pat : "-", pal ? pal : "-", pat4 ? pat4 : "-");
    cJSON* probe = cJSON_GetObjectItem(find_inst(d, "PaletteProbe", 2), "Sample");
    CHECK(probe && fabsf(jf(probe, 0) - 1.0f) < 1e-4f && fabsf(jf(probe, 1) - 0.55f) < 1e-4f && fabsf(jf(probe, 2) - 0.3f) < 1e-4f,
          "OnUpdate reads another type's DataTexture with sgTexture(T_Get_Palette(i)) (%.2f %.2f %.2f)", jf(probe, 0), jf(probe, 1), jf(probe, 2));
    cJSON_Delete(d);
    /* live edit of a texture property: same file -> same slot, a missing file -> stand-in, no failure */
    r = sg_game_set_component_property(g, 4, "TracedSphere", 0, "Pattern", "\"checker.png\"");
    run_frames(g, v, 2);
    d = dump(g);
    pat4 = cJSON_GetStringValue(cJSON_GetObjectItem(find_inst(d, "TracedSphere", 4), "Pattern"));
    CHECK(r == SG_OK && pat4 && strstr(pat4, "checker.png"), "set_component_property on a Texture (%s)", pat4 ? pat4 : "-");
    cJSON_Delete(d);
    r = sg_game_set_component_property(g, 4, "TracedSphere", 0, "Pattern", "\"missing/nothing.png\"");
    CHECK(r == SG_OK, "a missing texture file is a warning, not an error");
    char png[1200];
    snprintf(png, sizeof png, "%s/traced_sphere.png", g_out);
    run_frames(g, v, 2);
    sg_view_screenshot(v, png);
    printf("    wrote %s\n", png);
    sg_view_destroy(v);
    sg_game_destroy(g);
}

/* The editor's path: a scene-only game in edit mode (sg_game_create_scene + SG_WORLD_SBOX), the project's Code folder
   (sg_game_set_components_dir), a live entity with components (sg_game_set_entity_components), drawn by
   sg_game_render_view with an explicit s&box camera and picked per view. */
static void test_render_editor(sg_context* ctx)
{
    printf("render (editor edit mode): scene game + live entity components\n");
    sg_game* g = NULL;
    sg_result r = sg_game_create_scene(ctx, SG_GAME_EDITOR, &g);
    CHECK(r == SG_OK, "create scene game");
    if (r) return;
    sg_game_set_world_space(g, SG_WORLD_SBOX);
    char code[1200], assets[1200];
    snprintf(code, sizeof code, "%s/examples/traced-sphere/Code", g_native);
    snprintf(assets, sizeof assets, "%s/examples/traced-sphere", g_native);
    (void)assets;
    r = sg_game_set_components_dir(g, code, NULL);   /* textures resolve against the Code folder's parent */
    CHECK(r == SG_OK, "set_components_dir (%s)", r ? sg_last_error() : "");
    sg_entity_desc e = { .size = sizeof e, .id = 77, .mesh = UINT32_MAX, .material_override = UINT32_MAX,
                         .position = { 0, 0, 40 }, .rotation = { 0, 0, 0, 1 }, .scale = { 1, 1, 1 }, .flags = SG_ENTITY_VISIBLE };
    sg_scene_set_entities(g, &e, 1);
    r = sg_game_set_entity_components(g, 77, "[{\"type\":\"TracedSphere\",\"Radius\":24}]");
    CHECK(r == SG_OK, "set_entity_components (%s)", r ? sg_last_error() : "");
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, 320, 180, &v);
    /* camera at (-150, 0, 40) looking along +X (s&box forward), Z up; 90 deg horizontal fov */
    float view[16] = { 0, 0, -1, 0,   -1, 0, 0, 0,   0, 1, 0, 0,   0, -40, -150, 1 };
    float n = 1, z = 10000, sx = 1.0f, sy = sx * 320.0f / 180.0f;
    float proj[16] = { sx, 0, 0, 0,  0, sy, 0, 0,  0, 0, z / (n - z), -1,  0, 0, n * z / (n - z), 0 };
    uint32_t id_c = 0, id_edge = 0, id_out = 1;
    for (int i = 0; i < 3; i++) sg_game_render_view(g, v, view, proj, SG_RENDER_OUTLINE);
    sg_game_pick_view(g, v, 160, 90, &id_c);
    sg_game_pick_view(g, v, 160 + 30, 90, &id_edge);   /* radius 24 at 150 in: ~0.16 * 160 px = 25.6 px... */
    sg_game_pick_view(g, v, 160 + 40, 90, &id_out);
    CHECK(id_c == 77, "edit mode: the traced sphere draws and picks as its entity (%u)", id_c);
    cJSON* d = dump(g);
    const char* pat = cJSON_GetStringValue(cJSON_GetObjectItem(find_inst(d, "TracedSphere", 77), "Pattern"));
    CHECK(pat && strstr(pat, "traced-sphere/checker.png"), "edit mode: texture defaults resolve against the project folder (%s)", pat ? pat : "-");
    cJSON_Delete(d);
    printf("    pick 30 px right: %u, 40 px right: %u\n", id_edge, id_out);
    CHECK(id_out == 0, "edit mode: s&box scale 1 (sphere radius 24 in, nothing 40 px off centre)");
    /* move and rescale through the live API: Scale doubles the radius */
    float scale2[3] = { 2, 2, 2 };
    sg_game_set_entity_transform(g, 77, NULL, NULL, scale2);
    for (int i = 0; i < 3; i++) sg_game_render_view(g, v, view, proj, SG_RENDER_OUTLINE);
    sg_game_pick_view(g, v, 160 + 40, 90, &id_out);
    CHECK(id_out == 77, "edit mode: Scale 2 reaches the component (%u)", id_out);
    char png[1200];
    snprintf(png, sizeof png, "%s/traced_sphere_editor.png", g_out);
    sg_view_screenshot(v, png);
    printf("    wrote %s\n", png);
    /* Surface Up: OnUpAt of the sphere at the camera (async: the query runs in a render, the answer comes later) */
    {
        float side[3] = { 0, 50, 40 }, away[3] = { 0, 1000, 40 }, up[3] = { 0, 0, 0 };
        sg_result q = 1;
        for (int i = 0; i < 12 && q != SG_OK; i++) { q = sg_game_query_up(g, side, 0, up); sg_game_render_view(g, v, view, proj, 0); }
        for (int i = 0; i < 6; i++) { q = sg_game_query_up(g, side, 0, up); sg_game_render_view(g, v, view, proj, 0); }
        CHECK(q == SG_OK && up[1] > 0.99f, "Surface Up beside the sphere: away from its centre (%.2f %.2f %.2f)", up[0], up[1], up[2]);
        for (int i = 0; i < 8; i++) { q = sg_game_query_up(g, away, 0, up); sg_game_render_view(g, v, view, proj, 0); }
        CHECK(q == SG_OK && up[2] > 0.99f, "Surface Up far away: world Z (%.2f %.2f %.2f)", up[0], up[1], up[2]);
    }
    /* removing the components (or the entity) removes the drawing */
    sg_game_set_entity_components(g, 77, NULL);
    for (int i = 0; i < 3; i++) sg_game_render_view(g, v, view, proj, 0);
    sg_game_pick_view(g, v, 160, 90, &id_c);
    CHECK(id_c == 0, "components removed: nothing drawn (%u)", id_c);
    sg_view_destroy(v);
    sg_game_destroy(g);
}

/* reads an RGB pixel of a PNG (top-left origin) */
static bool png_pixel(const char* path, int x, int y, int rgb[3])
{
    int w, h, n;
    unsigned char* px = stbi_load(path, &w, &h, &n, 3);
    if (!px || x >= w || y >= h) { if (px) stbi_image_free(px); return false; }
    for (int c = 0; c < 3; c++) rgb[c] = px[(y * w + x) * 3 + c];
    stbi_image_free(px);
    return true;
}

static float jnum(cJSON* o, const char* k) { return o ? (float)cJSON_GetNumberValue(cJSON_GetObjectItem(o, k)) : -12345.0f; }

/* pixels of a PNG matching a predicate (0 = green, 1 = red, 2 = dark grey) */
static int png_count(const char* path, int kind)
{
    int w, h, n, count = 0;
    unsigned char* px = stbi_load(path, &w, &h, &n, 3);
    if (!px) return -1;
    for (int i = 0; i < w * h; i++) {
        int r = px[i * 3], g = px[i * 3 + 1], b = px[i * 3 + 2];
        if (kind == 0 && g > 150 && r < 40 && b < 40) count++;
        if (kind == 1 && r > 90 && r > 2 * g && r > 2 * b) count++;
        if (kind == 2 && r < 110 && abs(r - g) < 10 && abs(g - b) < 10) count++;
    }
    stbi_image_free(px);
    return count;
}

/* [Draw] mesh hooks (tests/components/draw): Glow scales its own ball in the vertex hook (shadow included) and paints
   it unlit from a [Property] x [Local]; Painter's [Draw(Body)] pixel hook lights the box red with sgLightingStandard. */
static void test_draw(sg_context* ctx)
{
    printf("draw hooks: [Draw] vertex/pixel on meshes (tests/components/draw)\n");
    char dir[1200];
    snprintf(dir, sizeof dir, "%s/tests/components/draw", g_native);
    sg_game* g = NULL;
    sg_game_desc gd = { .size = sizeof gd };
    sg_result r = sg_game_load(ctx, dir, &gd, &g);
    CHECK(r == SG_OK, "load draw (%s)", r ? (g ? sg_game_diagnostics(g) : sg_last_error()) : "");
    if (r) { sg_game_destroy(g); return; }
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, 640, 360, &v);
    run_frames(g, v, 4);
    char a[1200], b[1200];
    snprintf(a, sizeof a, "%s/draw_grow1.png", g_out);
    snprintf(b, sizeof b, "%s/draw_grow2.png", g_out);
    sg_view_screenshot(v, a);
    uint32_t id_ball = 0, id_box = 0;
    sg_game_pick(g, v, 283, 151, &id_ball);
    sg_game_pick(g, v, 415, 190, &id_box);
    CHECK(id_ball == 2 && id_box == 3, "custom-drawn meshes pick as their entities (ball %u, box %u)", id_ball, id_box);
    int green1 = png_count(a, 0), red1 = png_count(a, 1), dark1 = png_count(a, 2);
    CHECK(green1 > 2000, "pixel hook: the ball is the unlit Tint (%d green px)", green1);
    CHECK(red1 > 2000, "[Draw(Body)] pixel hook on another entity's mesh with sgLightingStandard (%d red px)", red1);
    CHECK(dark1 > 600, "custom-drawn meshes cast shadows (%d shadow px)", dark1);
    r = sg_game_set_component_property(g, 2, "Glow", 0, "Grow", "2");
    run_frames(g, v, 3);
    sg_view_screenshot(v, b);
    int green2 = png_count(b, 0), dark2 = png_count(b, 2);
    CHECK(r == SG_OK && green2 > green1 * 3, "vertex hook reads the field: Grow 2 = 4x the area (%d -> %d px)", green1, green2);
    CHECK(dark2 > dark1 + 1500, "the vertex hook applies in the shadow pass too (shadow %d -> %d px)", dark1, dark2);
    printf("    wrote %s, %s\n", a, b);
    sg_view_destroy(v);
    sg_game_destroy(g);
}

/* ---- traced lighting (tests/components/traced_light): a ray traced ball (OnRenderPixel + sgLightingStandard) and a
   mesh ball of the same material under a sun with shadows, a point light and fog. The balls swap places between two
   shots, so each place is seen once as a mesh and once traced: the same pixels (= the same normals) must match. */
typedef struct { float c[3], f[3], r[3], u[3], tx, ty; int w, h; } tl_cam;
static void v3sub(const float* a, const float* b, float* o) { for (int k = 0; k < 3; k++) o[k] = a[k] - b[k]; }
static float v3dot(const float* a, const float* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
static void v3normz(float* v) { float l = sqrtf(v3dot(v, v)); for (int k = 0; k < 3; k++) v[k] /= l; }
static void v3cross(const float* a, const float* b, float* o) { o[0] = a[1] * b[2] - a[2] * b[1]; o[1] = a[2] * b[0] - a[0] * b[2]; o[2] = a[0] * b[1] - a[1] * b[0]; }
static tl_cam tl_camera(const float* pos, const float* target, float fov_deg, int w, int h)
{
    tl_cam c = { .w = w, .h = h };
    static const float up[3] = { 0, 1, 0 };
    memcpy(c.c, pos, 12);
    v3sub(target, pos, c.f); v3normz(c.f);
    v3cross(c.f, up, c.r); v3normz(c.r);
    v3cross(c.r, c.f, c.u);
    c.ty = tanf(fov_deg * 0.5f * 3.14159265f / 180.0f);
    c.tx = c.ty * (float)w / (float)h;
    return c;
}
/* the pixel's view ray hits the sphere (centre, radius) facing the camera (n.v > minNoV)? (top-left pixel origin) */
static bool tl_hit(const tl_cam* c, int x, int y, const float* centre, float radius, float min_nov)
{
    float nx = ((float)x + 0.5f) / (float)c->w * 2.0f - 1.0f, ny = 1.0f - ((float)y + 0.5f) / (float)c->h * 2.0f;
    float d[3], oc[3];
    for (int k = 0; k < 3; k++) d[k] = c->f[k] + c->r[k] * nx * c->tx + c->u[k] * ny * c->ty;
    v3normz(d);
    v3sub(c->c, centre, oc);
    float b = v3dot(oc, d), hh = b * b - (v3dot(oc, oc) - radius * radius);
    if (hh < 0.0f) return false;
    float t = -b - sqrtf(hh), n[3];
    for (int k = 0; k < 3; k++) n[k] = (oc[k] + d[k] * t) / radius;
    return -v3dot(n, d) > min_nov;
}
static void tl_project(const tl_cam* c, const float* p, int* x, int* y)
{
    float d[3];
    v3sub(p, c->c, d);
    float z = v3dot(d, c->f);
    float sx = v3dot(d, c->r) / z / c->tx, sy = v3dot(d, c->u) / z / c->ty;
    *x = (int)((sx + 1.0f) * 0.5f * (float)c->w);
    *y = (int)((1.0f - sy) * 0.5f * (float)c->h);
}
static float tl_lum(const unsigned char* px, int w, int x, int y)
{
    const unsigned char* p = px + (y * w + x) * 3;
    return 0.2126f * p[0] + 0.7152f * p[1] + 0.0722f * p[2];
}
/* the ground around p (a 5x5 pixel box): mean luminance */
static float tl_lum_box(const unsigned char* px, int w, int x, int y)
{
    float s = 0;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) s += tl_lum(px, w, x + i, y + j);
    return s / 25.0f;
}
/* compares two shots over the sphere's pixels: mean / max abs channel difference, pixel count */
static int tl_compare(const tl_cam* c, const unsigned char* a, const unsigned char* b, const float* centre, float radius,
                      float* mean, int* maxd)
{
    double sum = 0;
    int n = 0, mx = 0;
    for (int y = 0; y < c->h; y++)
        for (int x = 0; x < c->w; x++) {
            if (!tl_hit(c, x, y, centre, radius, 0.25f)) continue;
            for (int k = 0; k < 3; k++) {
                int d = abs((int)a[(y * c->w + x) * 3 + k] - (int)b[(y * c->w + x) * 3 + k]);
                sum += d;
                if (d > mx) mx = d;
            }
            n++;
        }
    *mean = n ? (float)(sum / (3.0 * n)) : 1e9f;
    *maxd = mx;
    return n;
}

static void test_traced_light(sg_context* ctx)
{
    printf("traced lighting: sgLightingStandard in OnRenderPixel = the mesh's lighting (tests/components/traced_light)\n");
    char dir[1200];
    snprintf(dir, sizeof dir, "%s/tests/components/traced_light", g_native);
    sg_game* g = NULL;
    sg_game_desc gd = { .size = sizeof gd };
    sg_result r = sg_game_load(ctx, dir, &gd, &g);
    CHECK(r == SG_OK, "load traced_light (%s)", r ? (g ? sg_game_diagnostics(g) : sg_last_error()) : "");
    if (r) { sg_game_destroy(g); return; }
    const int W = 640, H = 360;
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, W, H, &v);
    static const float cam_pos[3] = { 0, 1.2f, 3.4f }, cam_target[3] = { 0, 0.6f, 0 };
    static const float A[3] = { -0.8f, 0.6f, 0 }, B[3] = { 0.8f, 0.6f, 0 }, bar[3] = { -0.49f, 1.56f, 0.53f }, away[3] = { 0, 50, 0 };
    tl_cam cam = tl_camera(cam_pos, cam_target, 50.0f, W, H);
    char shot[4][1200];
    unsigned char* img[4] = { 0 };
    for (int s = 0; s < 4; s++) {
        if (s == 1) {   /* swap: the traced ball at A, the mesh ball at B */
            sg_game_set_entity_transform(g, 2, B, NULL, NULL);
            sg_game_set_entity_transform(g, 3, A, NULL, NULL);
        }
        if (s == 2) sg_game_set_entity_transform(g, 4, away, NULL, NULL);   /* no bar: A's ball unshadowed */
        if (s == 3) {   /* swapped back, still no bar */
            sg_game_set_entity_transform(g, 2, A, NULL, NULL);
            sg_game_set_entity_transform(g, 3, B, NULL, NULL);
        }
        run_frames(g, v, s == 0 ? 6 : 3);
        snprintf(shot[s], sizeof shot[s], "%s/traced_light%d.png", g_out, s + 1);
        sg_view_screenshot(v, shot[s]);
        int w, h, n;
        img[s] = stbi_load(shot[s], &w, &h, &n, 3);
        if (!img[s] || w != W || h != H) { CHECK(false, "screenshot %s", shot[s]); goto done; }
    }
    {
        /* the camera model of the test = the renderer's (pick at the projected centres) */
        int ax, ay, bx, by;
        tl_project(&cam, A, &ax, &ay);
        tl_project(&cam, B, &bx, &by);
        uint32_t id_a = 0, id_b = 0;
        sg_game_pick(g, v, (uint32_t)ax, (uint32_t)ay, &id_a);
        sg_game_pick(g, v, (uint32_t)bx, (uint32_t)by, &id_b);
        CHECK(id_a == 2 && id_b == 3, "swapped back: mesh ball at A (%u), traced ball at B (%u)", id_a, id_b);
        /* the same place, mesh vs traced: the same normals per pixel, the same lighting code */
        float mean_a, mean_b;
        int max_a, max_b;
        int na = tl_compare(&cam, img[0], img[1], A, 0.5f, &mean_a, &max_a);
        int nb = tl_compare(&cam, img[0], img[1], B, 0.5f, &mean_b, &max_b);
        CHECK(na > 3000 && mean_a < 1.5f && max_a <= 24, "place A (shadowed by the bar, point light): mesh vs traced over %d px: mean %.2f, max %d (of 255)", na, mean_a, max_a);
        CHECK(nb > 3000 && mean_b < 1.5f && max_b <= 24, "place B (sun, fog): mesh vs traced over %d px: mean %.2f, max %d", nb, mean_b, max_b);
        na = tl_compare(&cam, img[3], img[2], A, 0.5f, &mean_a, &max_a);
        CHECK(na > 3000 && mean_a < 1.5f && max_a <= 24, "place A without the bar: mesh vs traced over %d px: mean %.2f, max %d", na, mean_a, max_a);
        /* the traced ball receives the bar's shadow: shot 2 (bar) vs shot 3 (no bar) at A */
        int shadowed = 0;
        for (int y = 0; y < H; y++)
            for (int x = 0; x < W; x++)
                if (tl_hit(&cam, x, y, A, 0.5f, 0.25f) && tl_lum(img[2], W, x, y) - tl_lum(img[1], W, x, y) > 25.0f) shadowed++;
        CHECK(shadowed > 300, "the traced ball receives a mesh's shadow (%d px darker with the bar)", shadowed);
        /* traced draws cast no shadow: the ground behind B (where the ball's shadow falls) in shot 1 (traced at B) is
           lit, in shot 2 (mesh at B) it is in shadow; the same at A the other way round */
        static const float sun[3] = { -0.45f, -0.8f, -0.4f };
        float sl = sqrtf(v3dot(sun, sun)), gb[3], ga[3];
        for (int k = 0; k < 3; k++) { gb[k] = B[k] + sun[k] / sl * (B[1] / (-sun[1] / sl)); ga[k] = A[k] + sun[k] / sl * (A[1] / (-sun[1] / sl)); }
        int gbx, gby, gax, gay;
        tl_project(&cam, gb, &gbx, &gby);
        tl_project(&cam, ga, &gax, &gay);
        float tb = tl_lum_box(img[0], W, gbx, gby), mb = tl_lum_box(img[1], W, gbx, gby);
        float ma = tl_lum_box(img[3], W, gax, gay), ta = tl_lum_box(img[2], W, gax, gay);   /* without the bar's shadow */
        CHECK(tb > mb + 15.0f && ta > ma + 15.0f, "traced balls cast no shadow, meshes do (ground behind B: traced %.0f vs mesh %.0f; A: %.0f vs %.0f)", tb, mb, ta, ma);
    }
    printf("    wrote %s .. %s\n", shot[0], shot[3]);
done:
    for (int s = 0; s < 4; s++) if (img[s]) stbi_image_free(img[s]);
    sg_view_destroy(v);
    sg_game_destroy(g);
}

/* [Draw(AfterLighting)] screen hooks (tests/components/screen): GroundTint reconstructs world positions from depth and
   tints the ground blue; Vignetting darkens the corners; the instance owned by player 1 must not run offline. */
static void test_screen(sg_context* ctx)
{
    printf("screen hooks: [Draw(AfterLighting)] (tests/components/screen)\n");
    char dir[1200];
    snprintf(dir, sizeof dir, "%s/tests/components/screen", g_native);
    sg_game* g = NULL;
    sg_game_desc gd = { .size = sizeof gd };
    sg_result r = sg_game_load(ctx, dir, &gd, &g);
    CHECK(r == SG_OK, "load screen (%s)", r ? (g ? sg_game_diagnostics(g) : sg_last_error()) : "");
    if (r) { sg_game_destroy(g); return; }
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, 640, 360, &v);
    run_frames(g, v, 4);
    char a[1200];
    snprintf(a, sizeof a, "%s/screen.png", g_out);
    sg_view_screenshot(v, a);
    int ground[3] = { 0 }, corner[3] = { 0 }, sky[3] = { 0 };
    png_pixel(a, 320, 300, ground);
    png_pixel(a, 4, 356, corner);
    png_pixel(a, 320, 20, sky);
    CHECK(ground[2] > ground[0] + 40 && ground[0] < 200, "world position from depth: the ground (s&box Z 0) is tinted blue (%d %d %d)", ground[0], ground[1], ground[2]);
    CHECK(sky[2] < sky[0] * 2 + 60 && !(sky[2] > sky[0] + 80 && sky[0] < 100), "the sky (depth 1e30) is not (%d %d %d)", sky[0], sky[1], sky[2]);
    CHECK(corner[0] + corner[1] + corner[2] < (ground[0] + ground[1] + ground[2]) / 3, "vignette darkens the corners (%d %d %d)", corner[0], corner[1], corner[2]);
    CHECK(ground[0] <= ground[1] + 12, "per-machine gating: player 1's instance (adds red) doesn't run offline (%d %d %d)", ground[0], ground[1], ground[2]);
    printf("    wrote %s\n", a);
    sg_view_destroy(v);
    sg_game_destroy(g);
}

/* OnPhysicsStep (tests/components/physics_step): the Floater's body gets 1.5 g of lift and a fixed s&box X velocity
   inside every solver substep; the Faller (no component) falls. */
static void test_physics_step(sg_context* ctx)
{
    printf("OnPhysicsStep (tests/components/physics_step)\n");
    char dir[1200];
    snprintf(dir, sizeof dir, "%s/tests/components/physics_step", g_native);
    sg_game* g = NULL;
    sg_game_desc gd = { .size = sizeof gd };
    sg_result r = sg_game_load(ctx, dir, &gd, &g);
    CHECK(r == SG_OK, "load physics_step (%s)", r ? (g ? sg_game_diagnostics(g) : sg_last_error()) : "");
    if (r) { sg_game_destroy(g); return; }
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, 320, 180, &v);
    run_frames(g, v, 60);
    sg_game_stats st = { .size = sizeof st };
    sg_game_get_stats(g, &st);
    cJSON* sc = get_scene(g);
    cJSON* fp = cJSON_GetObjectItem(scene_entity(sc, 2), "position");
    cJSON* gp = cJSON_GetObjectItem(scene_entity(sc, 3), "position");
    float t = (float)st.tick / 60.0f;
    /* s&box +X = internal -Z; 50 in/s */
    CHECK(fp && jf(fp, 1) > 1.3f, "lift inside the substeps: the floater rose (y %.2f m after %.2f s)", fp ? jf(fp, 1) : 0, t);
    CHECK(fp && fabsf(-jf(fp, 2) - 50.0f * 0.0254f * t) < 0.1f, "velocity set inside the substeps: drift %.3f m (expected %.3f)", fp ? -jf(fp, 2) : 0, 50.0f * 0.0254f * t);
    CHECK(gp && jf(gp, 1) < 0.5f, "the body without the component falls (y %.2f m)", gp ? jf(gp, 1) : 0);
    cJSON* d = dump(g);
    cJSON* fl = find_inst(d, "Floater", 2);
    CHECK(fl && jnum(fl, "Steps") >= 4.0f * (float)(st.tick - 2), "OnPhysicsStep ran every substep (%.0f calls, %llu ticks)", jnum(fl, "Steps"), (unsigned long long)st.tick);
    cJSON_Delete(d);
    cJSON_Delete(sc);
    sg_view_destroy(v);
    sg_game_destroy(g);
}

/* Continuation rays (tests/components/portal): camera -> Portal A -> Portal B -> Ball (green, two continuation levels);
   camera -> Portal D -> Portal E -> Portal F, which can't continue at the deepest level and draws its fallback (blue);
   Haze (order 10, non-blocking) dims the continuation behind it with sgAttenuateBehind. */
static void test_continuations(sg_context* ctx)
{
    printf("render: continuation rays (tests/components/portal)\n");
    char dir[1200];
    snprintf(dir, sizeof dir, "%s/tests/components/portal", g_native);
    sg_game* g = NULL;
    sg_game_desc gd = { .size = sizeof gd };
    sg_result r = sg_game_load(ctx, dir, &gd, &g);
    CHECK(r == SG_OK, "load portal (%s)", r ? sg_last_error() : "");
    if (r) { if (g) printf("%s\n", sg_game_diagnostics(g)); sg_game_destroy(g); return; }
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, 640, 360, &v);
    run_frames(g, v, 3);
    char png[1200];
    snprintf(png, sizeof png, "%s/portal.png", g_out);
    sg_view_screenshot(v, png);
    int l[3] = { 0 }, rr[3] = { 0 };
    png_pixel(png, 238, 180, l);
    png_pixel(png, 402, 180, rr);
    CHECK(l[1] > 150 && l[0] < 40 && l[2] < 40, "two continuation levels reach the ball (green %d %d %d)", l[0], l[1], l[2]);
    CHECK(rr[2] > 150 && rr[0] < 40 && rr[1] < 40, "the deepest level can't continue: fallback (blue %d %d %d)", rr[0], rr[1], rr[2]);
    uint32_t id = 0;
    sg_game_pick(g, v, 238, 180, &id);
    CHECK(id == 10, "depth and entity id stay the camera ray's (portal A = %u)", id);
    r = sg_game_set_component_property(g, 10, "Haze", 0, "Strength", "0.75");
    run_frames(g, v, 3);
    sg_view_screenshot(v, png);
    int l2[3] = { 0 };
    png_pixel(png, 238, 180, l2);
    CHECK(r == SG_OK && l2[1] < l[1] * 3 / 4 && l2[1] > 10, "sgAttenuateBehind dims the continuation (green %d -> %d)", l[1], l2[1]);
    printf("    wrote %s\n", png);
    /* the editor's Unrolled view option reaches OnRenderPixel (sgViewUnrolled): the test Ball draws red then */
    char upng[1200];
    snprintf(upng, sizeof upng, "%s/portal_unrolled.png", g_out);
    sg_game_render_view(g, v, NULL, NULL, SG_RENDER_GAME_CAMERA | SG_RENDER_UNROLLED);
    sg_view_screenshot(v, upng);
    int u[3] = { 0 };
    png_pixel(upng, 238, 180, u);
    CHECK(u[0] > 60 && u[1] < 40, "SG_RENDER_UNROLLED sets sgViewUnrolled (ball %d %d %d)", u[0], u[1], u[2]);
    sg_view_destroy(v);
    sg_game_destroy(g);
}

/* [Local] fields and [Message] functions (tests/components/messages) */
static void test_messages(sg_context* ctx)
{
    printf("messages + local fields (tests/components/messages)\n");
    char dir[1200];
    snprintf(dir, sizeof dir, "%s/tests/components/messages", g_native);
    sg_game* g = NULL;
    sg_game_desc gd = { .size = sizeof gd };
    sg_result r = sg_game_load(ctx, dir, &gd, &g);
    CHECK(r == SG_OK, "load messages (%s)", r ? (g ? sg_game_diagnostics(g) : sg_last_error()) : "");
    if (r) { sg_game_destroy(g); return; }
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, 320, 180, &v);
    run_frames(g, v, 40);
    sg_game_stats st = { .size = sizeof st };
    sg_game_get_stats(g, &st);
    cJSON* d = dump(g);
    cJSON* h = find_inst(d, "Health", 1);
    CHECK(h && jnum(h, "Hp") == 88.0f && jnum(h, "Hits") == 6.0f, "6 Damage messages from 2 senders applied (Hp %.1f, Hits %.0f)", jnum(h, "Hp"), jnum(h, "Hits"));
    CHECK(h && jnum(h, "Order") == 121212.0f, "per tick in sender order, every tick (Order %.0f)", jnum(h, "Order"));
    cJSON* lf = h ? cJSON_GetObjectItem(h, "LastFrom") : NULL;
    CHECK(lf && fabsf(jf(lf, 0) + 78.74f) < 0.05f, "vec3 argument (LastFrom.x %.2f = ShooterB in s&box inches)", lf ? jf(lf, 0) : 0);
    CHECK(h && fabsf(jnum(h, "LocalTicks") - (0.5f + (float)st.tick)) < 0.01f, "[Local] field defaulted and updated (%.1f after %llu ticks)",
          jnum(h, "LocalTicks"), (unsigned long long)st.tick);
    cJSON* la = h ? cJSON_GetObjectItem(h, "LocalArr") : NULL;
    CHECK(la && jf(la, 1) == 3.0f, "[Local] array field");
    cJSON* c = find_inst(d, "Counter", 1);
    CHECK(c && jnum(c, "Bumps") == 6.0f, "sends from message bodies arrive (Bumps %.0f)", jnum(c, "Bumps"));
    cJSON* sk = find_inst(d, "Sink", 5);
    CHECK(sk && jnum(sk, "Count") == 4096.0f && jnum(sk, "Last") == 4095.0f && jnum(sk, "Unordered") == 0.0f,
          "4096 of 5000 sends to one target, applied in send order (Count %.0f, Last %.0f, out of order %.0f)", jnum(sk, "Count"), jnum(sk, "Last"), jnum(sk, "Unordered"));
    cJSON* m = NULL;
    cJSON_ArrayForEach(m, d) if (strcmp(cJSON_GetStringValue(cJSON_GetObjectItem(m, "type")), "#messages") == 0) break;
    CHECK(m && jnum(m, "dropped") == 904.0f && jnum(m, "lost") == 2.0f, "dropped (inbox full) %.0f = 904, lost (no target) %.0f = 2", jnum(m, "dropped"), jnum(m, "lost"));
    cJSON_Delete(d);
    /* scene change: [Local] values survive the rebuild like [State] */
    char* sj = NULL;
    sg_game_get_scene_json(g, &sj);
    r = sj ? sg_game_set_scene_json(g, sj) : SG_ERROR;
    sg_free(sj);
    run_frames(g, v, 2);
    sg_game_get_stats(g, &st);
    d = dump(g);
    h = find_inst(d, "Health", 1);
    CHECK(r == SG_OK && h && fabsf(jnum(h, "LocalTicks") - (0.5f + (float)st.tick)) < 0.01f && jnum(h, "Hits") == 6.0f,
          "scene rebuild keeps [Local] (%.1f) and [State]", jnum(h, "LocalTicks"));
    CHECK(sg_game_set_component_property(g, 1, "Health", 0, "LocalTicks", "1") != SG_OK, "[Local] isn't a property (live edit rejected)");
    cJSON_Delete(d);
    sg_view_destroy(v);
    sg_game_destroy(g);
}

static void test_errors_and_reload(sg_context* ctx)
{
    printf("compile errors + hot reload\n");
    /* a component with a GLSL error on line 6 */
    char dir[1200], code_dir[1300], path[1400];
    snprintf(dir, sizeof dir, "%s/broken", g_out);
    CreateDirectoryA(dir, NULL);
    snprintf(code_dir, sizeof code_dir, "%s/Code", dir);
    CreateDirectoryA(code_dir, NULL);
    snprintf(path, sizeof path, "%s/scene.json", dir);
    write_text(path, "{\"schema\":1,\"meshes\":[{\"name\":\"c\",\"primitive\":\"box\"}],\"entities\":[{\"id\":1,\"mesh\":\"c\",\"components\":[{\"type\":\"Broken\"}]}]}");
    snprintf(path, sizeof path, "%s/Broken.glsl", code_dir);
    write_text(path, "// broken on purpose\n[Property] float Speed = 1.0;\n\nvoid OnFixedUpdate()\n{\n    Position.z += Speeed;\n}\n");
    sg_game* g = NULL;
    sg_game_desc gd = { .size = sizeof gd };
    sg_result r = sg_game_load(ctx, dir, &gd, &g);
    const char* diag = g ? sg_game_diagnostics(g) : sg_last_error();
    CHECK(diag && strstr(diag, "Code/Broken.glsl:6: error") && strstr(diag, "Speeed") && !strstr(diag, "Missing entry point"),
          "GLSL error reported at Code/Broken.glsl:6 (game diagnostics)");
    printf("    %s\n", diag ? diag : "");
    sg_game_destroy(g);

    /* hot reload: same layout -> instance values kept, new code runs */
    char rdir[1200];
    snprintf(rdir, sizeof rdir, "%s/reload", g_out);
    char src[1200];
    snprintf(src, sizeof src, "%s/examples/components-basic", g_native);
    copy_tree(src, rdir);
    g = NULL;
    r = sg_game_load(ctx, rdir, &gd, &g);
    CHECK(r == SG_OK, "load copy for hot reload");
    if (r) { sg_game_destroy(g); return; }
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, 320, 180, &v);
    run_frames(g, v, 30);
    cJSON* d = dump(g);
    float spun_a = (float)cJSON_GetNumberValue(cJSON_GetObjectItem(find_inst(d, "Rotator", 2), "Spun"));
    cJSON_Delete(d);
    snprintf(path, sizeof path, "%s/Code/Motion/Rotator.glsl", rdir);
    Sleep(20);
    write_text(path,
        "//@ title \"Rotator\"\n"
        "[Property, Range(0, 720)] float Speed = 90.0;\n"
        "[Property] vec3 Axis = vec3(0.0, 0.0, 1.0);\n"
        "[State] float Spun;\n"
        "void OnStart() { Spun = 0.0; }\n"
        "void OnFixedUpdate()\n"
        "{\n"
        "    float degrees = Speed * iTickDelta;\n"
        "    Rotation = sgRotationMul(sgRotationAxisAngle(Axis, degrees), Rotation);\n"
        "    Spun += 1000.0;   // changed code, same layout\n"
        "}\n");
    sg_game_update(g, 0.6);   /* the module polls every 0.5 s */
    sg_game_render(g, v);
    run_frames(g, v, 10);
    sg_game_stats st = { .size = sizeof st };
    d = dump(g);
    float spun_b = (float)cJSON_GetNumberValue(cJSON_GetObjectItem(find_inst(d, "Rotator", 2), "Spun"));
    cJSON_Delete(d);
    sg_game_get_stats(g, &st);
    CHECK(spun_b > spun_a + 5000.0f, "reloaded code runs and the old value is kept (%.1f -> %.1f)", spun_a, spun_b);
    sg_view_destroy(v);
    sg_game_destroy(g);
}

#include "particles/particles_test.h"
#include "source_stamp_test.h"

/* ---- dispatch scheduling: SPIR-V access summaries (core/spv_access.h) and batch levels (game/sched.h) */
static const sg_access_item* acc_find(const sg_access* a, uint8_t kind, uint32_t root, const char* l1, const char* l2)
{
    for (uint32_t i = 0; a && i < a->count; i++) {
        const sg_access_item* it = &a->items[i];
        if (it->kind == kind && it->root == root && it->l1 == (l1 ? sg_access_hash(l1) : 0u) && it->l2 == (l2 ? sg_access_hash(l2) : 0u)) return it;
    }
    return NULL;
}

static sg_access* acc_compile(const char* tools, const char* src, const char* stage)
{
    sg_spirv spv = { 0 };
    char* diag = NULL;
    char cache[1200];
    snprintf(cache, sizeof cache, "%s/access-cache", g_out);
    CreateDirectoryA(cache, NULL);
    sg_result r = sg_compile_glsl_ex(tools, cache, src, stage, "access", &spv, &diag);
    if (r) printf("  compile: %s\n", diag ? diag : sg_last_error());
    free(diag);
    sg_access* a = r ? NULL : sg_spv_access(spv.words, spv.bytes / 4);
    sg_spirv_free(&spv);
    return a;
}

static uint32_t g_rec_order[16], g_rec_count;
static void rec_node(void* user, VkCommandBuffer cmd, const void* payload) { (void)user; (void)cmd; g_rec_order[g_rec_count++] = *(const uint32_t*)payload; }

static void test_access(void)
{
    printf("dispatch scheduling\n");
    char tools[1200];
    snprintf(tools, sizeof tools, "%s/.toolchain", g_native);
    /* a component-like program: per-field instance accesses, a storage image whose slot is a field read inside a
       non-inlined helper, a private variable holding a slot, the scene records indexed by an instance's own slot */
    const char* src =
        "#version 460\n"
        "#extension GL_EXT_buffer_reference : require\n"
        "#extension GL_EXT_nonuniform_qualifier : require\n"
        "layout(local_size_x = 64) in;\n"
        "struct SgComp_T { uint _sgSlot; uint Map; float A; float B; };\n"
        "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgCompBuf_T { SgComp_T _sgD[]; };\n"
        "struct SgInstance { vec4 position; vec4 rotation; };\n"
        "layout(set = 0, binding = 16, std430) buffer Instances { SgInstance sg_instances[]; };\n"
        "layout(set = 1, binding = 0) uniform sampler2D sg_comp_tex[128];\n"
        "layout(set = 1, binding = 1, rgba32f) uniform image2D sg_comp_images[128];\n"
        "layout(push_constant) uniform P { SgCompBuf_T t; } pc;\n"
        "uint g_slot;\n"
        "uint mapSlot(uint i) { return pc.t._sgD[i].Map; }\n"
        "vec4 fetch(sampler2D s, ivec2 p) { return texelFetch(s, p, 0); }\n"
        "void main() {\n"
        "    uint i = gl_GlobalInvocationID.x;\n"
        "    g_slot = pc.t._sgD[i].Map;\n"
        "    float b = pc.t._sgD[i].B;\n"
        "    pc.t._sgD[i].A = b;\n"
        "    vec4 c = fetch(sg_comp_tex[nonuniformEXT(g_slot)], ivec2(i, 0));\n"
        "    imageStore(sg_comp_images[nonuniformEXT(mapSlot(i))], ivec2(i, 0), c);\n"
        "    uint s = pc.t._sgD[i]._sgSlot;\n"
        "    sg_instances[s].position.x += 1.0;\n"
        "}\n";
    const char* stages[2] = { "comp", "comp-O" };
    uint32_t root = sg_access_hash("SgCompBuf_T");
    for (int k = 0; k < 2; k++) {
        sg_access* a = acc_compile(tools, src, stages[k]);
        char text[4096];
        sg_access_describe(a, text, sizeof text);
        CHECK(a && !a->opaque, "%s: summary, not opaque (%s)", stages[k], text);
        const sg_access_item* w = acc_find(a, SG_ACC_MEM, root, "_sgD", "A");
        const sg_access_item* r = acc_find(a, SG_ACC_MEM, root, "_sgD", "B");
        CHECK(w && (w->flags & SG_ACC_WRITE) && r && r->flags == SG_ACC_READ, "%s: field A written, field B only read", stages[k]);
        const sg_access_item* img = NULL, *tex = NULL;
        for (uint32_t i = 0; a && i < a->count; i++) {
            if (a->items[i].kind == SG_ACC_IMAGE && a->items[i].root == (1u << 16 | 1u)) img = &a->items[i];
            if (a->items[i].kind == SG_ACC_IMAGE && a->items[i].root == (1u << 16 | 0u)) tex = &a->items[i];
        }
        CHECK(img && (img->flags & SG_ACC_WRITE) && img->slot_count == 1 && img->slots[0].root == root && img->slots[0].field == sg_access_hash("Map"),
              "%s: storage image slot traced through a helper's return to field Map", stages[k]);
        CHECK(tex && tex->flags == SG_ACC_READ && tex->slot_count == 1 && tex->slots[0].field == sg_access_hash("Map"),
              "%s: sampler passed to a function, slot traced through a private variable", stages[k]);
        const sg_access_item* inst = acc_find(a, SG_ACC_DESC, 16u, "sg_instances", "position");
        CHECK(inst && (inst->flags & SG_ACC_WRITE) && inst->slot_count == 1 && inst->slots[0].field == sg_access_hash("_sgSlot"),
              "%s: scene record indexed by the instance's own _sgSlot", stages[k]);
        free(a);
    }
    /* an access the analyzer cannot name: opaque */
    const char* raw =
        "#version 460\n"
        "#extension GL_EXT_buffer_reference : require\n"
        "#extension GL_EXT_buffer_reference_uvec2 : require\n"
        "layout(local_size_x = 64) in;\n"
        "layout(buffer_reference, std430) buffer Words { uint w[]; };\n"
        "layout(push_constant) uniform P { uvec2 a; uvec2 b; uint sel; } pc;\n"
        "void main() { Words x = Words(pc.a), y = Words(pc.b); Words z = pc.sel != 0u ? x : y; z.w[gl_GlobalInvocationID.x] = 1u; }\n";
    sg_access* o = acc_compile(tools, raw, "comp");
    CHECK(o && (o->opaque || o->count > 0), "pointer select: named by its block or opaque, never dropped");
    free(o);

    /* levels: W a | R b  ->  R a (after the write), W b (after the read); R c stays in level 0 */
    sg_sched* s = sg_sched_create();
    sg_sched_begin(s, NULL, VK_NULL_HANDLE);
    sg_sched_res wa = { 0, SG_ACC_WRITE, 0, 1, 0, 0 }, rb = { 0, SG_ACC_READ, 0, 2, 0, 0 }, ra = { 0, SG_ACC_READ, 0, 1, 0, 0 };
    sg_sched_res wb = { 0, SG_ACC_WRITE, 0, 2, 0, 0 }, rc = { 0, SG_ACC_READ, 0, 3, 0, 0 }, wa_part = { 0, SG_ACC_WRITE, 0, 1, 7, 0 };
    uint32_t ids[6] = { 0, 1, 2, 3, 4, 5 };
    g_rec_count = 0;
    sg_sched_add(s, rec_node, NULL, &ids[0], 4, "wa", false, &wa, 1, false);
    sg_sched_add(s, rec_node, NULL, &ids[1], 4, "rb", false, &rb, 1, false);
    sg_sched_add(s, rec_node, NULL, &ids[2], 4, "ra", false, &ra, 1, false);
    sg_sched_add(s, rec_node, NULL, &ids[3], 4, "wb", false, &wb, 1, false);
    sg_sched_add(s, rec_node, NULL, &ids[4], 4, "rc", false, &rc, 1, false);
    sg_sched_add(s, rec_node, NULL, &ids[5], 4, "wa.7", false, &wa_part, 1, false);   /* WAW on a part of a / WAR after ra */
    sg_sched_flush(s);
    bool order = g_rec_count == 6 && g_rec_order[0] == 0 && g_rec_order[1] == 1 && g_rec_order[2] == 4 && g_rec_order[3] == 2 && g_rec_order[4] == 3 && g_rec_order[5] == 5;
    CHECK(sg_sched_levels(s) == (sg_sched_enabled() ? 3u : 6u) && (order || !sg_sched_enabled()),
          "levels %u, order %u %u %u %u %u %u", sg_sched_levels(s), g_rec_order[0], g_rec_order[1], g_rec_order[2], g_rec_order[3], g_rec_order[4], g_rec_order[5]);
    sg_sched_destroy(s);
}

int main(int argc, char** argv)
{
    if (argc < 3) { fprintf(stderr, "usage: components_test <native_dir> <out_dir>\n"); return 2; }
    snprintf(g_native, sizeof g_native, "%s", argv[1]);
    snprintf(g_out, sizeof g_out, "%s", argv[2]);
    test_source_stamp();
    bool reload_only = argc > 3 && strcmp(argv[3], "--reload-only") == 0;
    if (!reload_only) test_parser();
    if (!reload_only) test_access();
    char tools[1200];
    snprintf(tools, sizeof tools, "%s/.toolchain", g_native);
    sg_context_desc cd = { .size = sizeof cd, .flags = SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS, .log = logfn, .tool_dir = tools };
    sg_context* ctx = NULL;
    if (sg_context_create(&cd, &ctx) != SG_OK) { fprintf(stderr, "context: %s\n", sg_last_error()); return 1; }
    if (!reload_only) {
        test_runtime(ctx);
        test_render(ctx);
        test_render_editor(ctx);
        test_continuations(ctx);
        test_messages(ctx);
        test_draw(ctx);
        test_traced_light(ctx);
        test_screen(ctx);
        test_physics_step(ctx);
        test_particles(ctx);
    }
    test_errors_and_reload(ctx);
    uint32_t verr = sg_context_validation_error_count(ctx);
    printf("validation errors: %u\n", verr);
    if (verr) g_fail++;
    sg_context_destroy(ctx);
    printf(g_fail ? "FAILED (%d)\n" : "all component tests passed\n", g_fail);
    return g_fail ? 1 : 0;
}
