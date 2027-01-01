/* comp_codegen.c — GLSL generation for GPU components.
 *
 * A (type, event) program is an ordinary compute pass (st_pass_source) whose module GLSL is extended with:
 *   shared part   every type's SgComp_<T> struct, buffer reference and T_Has/T_Find/T_Get_/T_Set_ accessors
 *   prefix        the implicit members of `self` (Position, Rotation, Scale, Enabled, EntityId, Body, ComponentIndex)
 *                 and one macro per field mapping the bare name to this instance's storage
 * and whose pass code is the user's file (field declarations blanked, so line numbers match) plus the entry point.
 */
#include "comp.h"

#include <stdio.h>
#include <stdlib.h>
#include <ctype.h>
#include <string.h>

/* code generation options (comp.h comp_codegen_options): set by comp_module.c before it compiles a type set */
static bool g_cg_gbuffer, g_cg_ray, g_cg_gsx_deferred;
/* project.json "sgpu": {"ui": {"deferred": true}}: GSX trees are laid out and painted by the UI module's passes */
void comp_codegen_ui_deferred(bool on) { g_cg_gsx_deferred = on; }
void comp_codegen_options(bool gbuffer, bool ray_query) { g_cg_gbuffer = gbuffer; g_cg_ray = ray_query; }
bool comp_codegen_gbuffer(void) { return g_cg_gbuffer; }

static void field_decl(sg_str* s, const comp_field* f)
{
    if (f->array_len) sg_str_appendf(s, "    %s %s[%u];\n", f->type->glsl, f->name, f->array_len);
    else sg_str_appendf(s, "    %s %s;\n", f->type->glsl, f->name);
}

/* table entry k (0 instances, 1 map, 2 locals, 3 message heads) of type t: sgpu_components.glsl */
static uint32_t tab(uint32_t t, uint32_t k) { return 4 + 4 * t + k; }

/* packs / unpacks one message parameter into the record's argument words */
static void pack_param(sg_str* s, const comp_param* p)
{
    static const char* sw = "xyzw";
    for (uint32_t c = 0; c < p->type->comps; c++) {
        char v[96];
        if (p->type->comps == 1) snprintf(v, sizeof v, "%s", p->name); else snprintf(v, sizeof v, "%s.%c", p->name, sw[c]);
        const char* fmt = p->type->base == COMP_FLOAT ? "floatBitsToUint(%s)" : p->type->base == COMP_BOOL ? "((%s) ? 1u : 0u)" : "uint(%s)";
        char e[128];
        snprintf(e, sizeof e, fmt, v);
        sg_str_appendf(s, "    sg_a[%u] = %s;\n", p->word + c, e);
    }
}
static void unpack_param(sg_str* s, const comp_param* p)
{
    const char* g = p->type->glsl;
    const char* fmt = p->type->base == COMP_FLOAT ? "uintBitsToFloat(sg_a[%u])" : p->type->base == COMP_BOOL ? "(sg_a[%u] != 0u)" :
                      p->type->base == COMP_INT ? "int(sg_a[%u])" : "sg_a[%u]";
    if (p->type->comps > 1) sg_str_appendf(s, "%s(", g);
    for (uint32_t c = 0; c < p->type->comps; c++) {
        if (c) sg_str_append(s, ", ");
        sg_str_appendf(s, fmt, p->word + c);
    }
    if (p->type->comps > 1) sg_str_append(s, ")");
}

static const comp_field* owner_field(const comp_file* f)
{
    for (uint32_t i = 0; i < f->field_count; i++) if (f->fields[i].owner && !f->fields[i].local) return &f->fields[i];
    return NULL;
}

char* comp_shared_glsl(comp_file* const* types, uint32_t count)
{
    sg_str s = { 0 };
    sg_str_append(&s, "#include \"components/sgpu_components.glsl\"\n#define Entity uint\n#define ModelRenderer uint\n#define SkinnedModelRenderer uint\n");
    sg_str_appendf(&s, "#define SG_COMP_TYPE_COUNT %uu\n", comp_type_rows(types, count));
    for (uint32_t t = 0; t < count; t++) {
        const comp_file* f = types[t];
        const char* T = f->name;
        sg_str_appendf(&s, "// ---- component %s (%s)\n", T, f->rel);
        sg_str_appendf(&s, "struct SgComp_%s {\n    uint _sgEntity;\n    uint _sgSlot;\n    uint _sgFlags;\n    uint _sgUser;\n", T);
        for (uint32_t i = 0; i < f->field_count; i++) if (!f->fields[i].local && !f->fields[i].buffer && !f->fields[i].shared) field_decl(&s, &f->fields[i]);
        sg_str_appendf(&s, "};\n");
        sg_str_appendf(&s, "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgCompBuf_%s { SgComp_%s _sgD[]; };\n", T, T);
        /* Global const declarations survive glslang even when unused, changing SPIR-V IDs when an unrelated
           component is appended. Macros materialize the same uint literal only where it is referenced. */
        sg_str_appendf(&s, "#define SG_COMPTYPE_%s %uu\n", T, f->type_id);
        sg_str_appendf(&s, "SgCompBuf_%s %s_Buf() { return SgCompBuf_%s(sg_comp_table[%uu].xy); }\n", T, T, T, tab(f->type_id, 0));
        if (f->local_count) {
            /* [Local] fields: a second per-instance struct in its own buffer (never replicated) */
            sg_str_appendf(&s, "struct SgCompL_%s {\n", T);
            for (uint32_t i = 0; i < f->field_count; i++) if (f->fields[i].local) field_decl(&s, &f->fields[i]);
            sg_str_appendf(&s, "};\n");
            sg_str_appendf(&s, "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgCompLBuf_%s { SgCompL_%s _sgD[]; };\n", T, T);
            sg_str_appendf(&s, "SgCompLBuf_%s %s_LBuf() { return SgCompLBuf_%s(sg_comp_table[%uu].xy); }\n", T, T, T, tab(f->type_id, 2));
        }
        sg_str_appendf(&s, "uint %s_Count() { return sg_comp_table[%uu].z; }\n", T, tab(f->type_id, 0));
        sg_str_appendf(&s, "uint %s_Find(uint entity) { return sgCompFind(%uu, entity); }\n", T, f->type_id);
        sg_str_appendf(&s, "bool %s_Has(uint entity) { uint i = %s_Find(entity); return i != SG_NONE && (%s_Buf()._sgD[i]._sgFlags & SG_COMP_ALIVE) != 0u; }\n", T, T, T);
        /* T_Has on an index already resolved with T_Find (GPU#'s resolved references): the same test, no lookup */
        sg_str_appendf(&s, "bool %s_AliveAt(uint i) { return i != SG_NONE && (%s_Buf()._sgD[i]._sgFlags & SG_COMP_ALIVE) != 0u; }\n", T, T);
        sg_str_appendf(&s, "uint %s_Get_Entity(uint i) { return %s_Buf()._sgD[i]._sgEntity; }\n", T, T);
        sg_str_appendf(&s, "bool %s_Get_Enabled(uint i) { return (%s_Buf()._sgD[i]._sgFlags & SG_COMP_ENABLED) != 0u; }\n", T, T);
        sg_str_appendf(&s, "void %s_Set_Enabled(uint i, bool v) { if (v) %s_Buf()._sgD[i]._sgFlags |= SG_COMP_ENABLED; else %s_Buf()._sgD[i]._sgFlags &= ~SG_COMP_ENABLED; }\n", T, T, T);
        for (uint32_t i = 0; i < f->field_count; i++) {
            const comp_field* fl = &f->fields[i];
            const char* g = fl->type->glsl;
            const char* B = fl->local ? "LBuf" : "Buf";
            if (fl->shared) continue;   /* workgroup memory: the type's kernels only */
            if (fl->buffer) {
                /* [Buffer]: instance i's block = table entry 2's zw + i * buffer_size, the field at its offset in it;
                   T_B_F(i).d[k] is element k (T_Get_F_At / T_Set_F_At for other programs and hand-written passes) */
                sg_str_appendf(&s, "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgCompB_%s_%s { %s d[]; };\n", T, fl->name, g);
                sg_str_appendf(&s, "SgCompB_%s_%s %s_B_%s(uint i) { return SgCompB_%s_%s(sgCompAddr(sg_comp_table[%uu].zw, i, %uu, %uu)); }\n",
                               T, fl->name, T, fl->name, T, fl->name, tab(f->type_id, 2), f->buffer_size, fl->offset);
                sg_str_appendf(&s, "#define %s_%s_Length %uu\n", T, fl->name, fl->array_len);
                /* (element indices clamp to the array: past the end is the last element, never the next field or instance) */
                sg_str_appendf(&s, "%s %s_Get_%s_At(uint i, int k) { return %s_B_%s(i).d[min(uint(k), %uu)]; }\n", g, T, fl->name, T, fl->name, fl->array_len - 1);
                sg_str_appendf(&s, "void %s_Set_%s_At(uint i, int k, %s v) { %s_B_%s(i).d[min(uint(k), %uu)] = v; }\n", T, fl->name, g, T, fl->name, fl->array_len - 1);
                continue;
            }
            if (fl->array_len) {
                sg_str_appendf(&s, "%s[%u] %s_Get_%s(uint i) { return %s_%s()._sgD[i].%s; }\n", g, fl->array_len, T, fl->name, T, B, fl->name);
                sg_str_appendf(&s, "void %s_Set_%s(uint i, %s v[%u]) { %s_%s()._sgD[i].%s = v; }\n", T, fl->name, g, fl->array_len, T, B, fl->name);
                /* one element of another instance's array (GPU#: other.Field[k]) without copying the whole array */
                sg_str_appendf(&s, "%s %s_Get_%s_At(uint i, int k) { return %s_%s()._sgD[i].%s[min(uint(k), %uu)]; }\n", g, T, fl->name, T, B, fl->name, fl->array_len - 1);
            } else {
                sg_str_appendf(&s, "%s %s_Get_%s(uint i) { return %s_%s()._sgD[i].%s; }\n", g, T, fl->name, T, B, fl->name);
                sg_str_appendf(&s, "void %s_Set_%s(uint i, %s v) { %s_%s()._sgD[i].%s = v; }\n", T, fl->name, g, T, B, fl->name);
            }
        }
        /* [Message] / [Rpc]: T_Send_M(entity, args) appends a record (a no-op in render programs, which compile the same
           file); the body runs on the target instance before the next tick (comp_message_code) */
        for (uint32_t k = 0; k < f->method_count; k++) {
            const comp_method* m = &f->methods[k];
            if (m->kind != COMP_METHOD_MESSAGE && m->kind != COMP_METHOD_RPC) continue;
            sg_str_appendf(&s, "void %s_Send_%s(uint entity", T, m->name);
            for (uint32_t q = 0; q < m->param_count; q++) sg_str_appendf(&s, ", %s %s", m->params[q].type->glsl, m->params[q].name);
            sg_str_append(&s, ")\n{\n#ifndef SG_COMP_RENDER_PROGRAM\n    uint sg_a[11] = uint[11](0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u);\n");
            for (uint32_t q = 0; q < m->param_count; q++) pack_param(&s, &m->params[q]);
            uint32_t w0 = (f->type_id << 16) | m->id;
            if (m->kind == COMP_METHOD_MESSAGE) sg_str_appendf(&s, "    sgMsgPost(%uu, entity, sg_a);\n", w0);
            else {
                const comp_field* of = owner_field(f);
                if (m->rpc_to == COMP_RPC_OWNER && of)
                    sg_str_appendf(&s, "    uint sg_t = %s_Find(entity);\n    int sg_o = sg_t == SG_NONE ? -1 : int(%s_Buf()._sgD[sg_t].%s);\n", T, T, of->name);
                else sg_str_append(&s, "    int sg_o = -1;\n");
                sg_str_appendf(&s, "    sgRpcSend(%uu, sg_o, %uu, entity, sg_a);\n", (uint32_t)m->rpc_to | (m->unreliable ? 0x1000000u : 0u), w0);
            }
            sg_str_append(&s, "#endif\n}\n");
        }
        sg_str_appendf(&s, "// ---- end of component %s\n", T);
    }
    return sg_str_take(&s);
}

/* ------------------------------------------------------------------ dependency-scoped program sources
 *
 * Every program is assembled from all of comp_shared_glsl and its type's whole file; comp_prune_shared then keeps, of
 * the final (include-expanded) source, only what the program can reach:
 *   shared blocks   comp_shared_glsl's per-type declarations ("// ---- component T" .. "// ---- end of component T")
 *   items           GPU#'s top-level declarations ("//@item Name" up to the next item or "//@items-end": a struct, a
 *                   global constant, a function with its compute guard)
 * Roots are the names in everything else (engine and module GLSL, the prefix and its field macros, includes, the
 * generated entry point); a kept region keeps what it names, transitively. glslang drops uncalled functions anyway, so
 * the SPIR-V stays the same (only unused global constants, which glslang keeps, disappear), but the source, i.e. the
 * SPIR-V cache key, now changes only with what the program uses: no glslang rerun when an unrelated type is added, a
 * schema changes or another entry point's code is edited. A name refers to type T if it is one comp_shared_glsl
 * declares for T (SgComp_T, SgCompBuf_T, SgCompL_T, SgCompLBuf_T, SgCompB_T_F, SG_COMPTYPE_T, T_Buf, T_LBuf, T_Count,
 * T_Find, T_Has, T_AliveAt, T_Get_*, T_Set_*, T_B_*, T_Send_*, T_*_Length), to an item if it is the item's name. Comments are
 * skipped; otherwise the scan is textual and conservative: a false match (a local or member named like an item) only
 * keeps a region; token pasting (##) could build names no scan sees, so a source using it keeps everything. */
typedef struct prune_region {
    const char* name; size_t name_len;
    const char* begin; const char* end;
    bool item, used, scanned;
} prune_region;
typedef struct prune_set {
    prune_region* r; uint32_t n, cap;
    uint32_t* hash; uint32_t hash_cap;   /* (kind, name) -> region index + 1: items by name, shared blocks by type */
} prune_set;

/* what makes a program one that may trace (prefix_x, comp_prune_shared) */
#define RAY_LINES "#extension GL_EXT_ray_query : require\n#define SG_RAY_QUERY 1   /* the ray scene (components/sgpu_raytrace.glsl) */\n"
static bool ident_char(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_'; }

static uint32_t name_hash(const char* s, size_t len) { return (uint32_t)sg_hash64(s, len, 1469598103934665603ull); }

static int find_region(const prune_set* ps, bool item, const char* name, size_t len)
{
    if (!ps->hash_cap) return -1;
    for (uint32_t h = (name_hash(name, len) + item) & (ps->hash_cap - 1);; h = (h + 1) & (ps->hash_cap - 1)) {
        uint32_t v = ps->hash[h];
        if (!v) return -1;
        const prune_region* r = &ps->r[v - 1];
        if (r->item == item && r->name_len == len && memcmp(r->name, name, len) == 0) return (int)(v - 1);
    }
}
static int find_item(const prune_set* ps, const char* name, size_t len) { return find_region(ps, true, name, len); }
static int find_block(const prune_set* ps, const char* name, size_t len) { return find_region(ps, false, name, len); }

static bool starts(const char* s, size_t len, const char* prefix)
{
    size_t p = strlen(prefix);
    return len >= p && memcmp(s, prefix, p) == 0;
}

/* the shared block an identifier refers to (-1 = none) */
static int ident_block(const prune_set* ps, const char* id, size_t len)
{
    static const char* exact[] = { "SgComp_", "SgCompBuf_", "SgCompL_", "SgCompLBuf_", "SG_COMPTYPE_" };
    for (int k = 0; k < 5; k++)
        if (starts(id, len, exact[k])) {
            size_t p = strlen(exact[k]);
            int at = find_block(ps, id + p, len - p);
            if (at >= 0) return at;
        }
    size_t from = starts(id, len, "SgCompB_") ? 8 : 0;   /* SgCompB_T_F */
    for (size_t i = from + 1; i + 1 < len; i++) {
        if (id[i] != '_') continue;
        int at = find_block(ps, id + from, i - from);
        if (at < 0) continue;
        if (from) return at;
        const char* r = id + i + 1;
        size_t rl = len - i - 1;
        if ((rl == 3 && memcmp(r, "Buf", 3) == 0) || (rl == 4 && memcmp(r, "LBuf", 4) == 0) || (rl == 5 && memcmp(r, "Count", 5) == 0) ||
            (rl == 4 && memcmp(r, "Find", 4) == 0) || (rl == 3 && memcmp(r, "Has", 3) == 0) || (rl == 7 && memcmp(r, "AliveAt", 7) == 0) || starts(r, rl, "Get_") ||
            starts(r, rl, "Set_") || starts(r, rl, "B_") || starts(r, rl, "Send_") || (rl > 7 && memcmp(r + rl - 7, "_Length", 7) == 0))
            return at;
    }
    return -1;
}

/* marks the regions [from, to) names; *count_used: SG_COMP_TYPE_COUNT appears */
static void scan_idents(prune_set* ps, const char* from, const char* to, bool* count_used)
{
    const char* p = from;
    while (p < to) {
        if (p[0] == '/' && p + 1 < to && (p[1] == '/' || p[1] == '*')) {
            /* comments name things they don't use ("OnRenderPixel: the camera ray" in the prefix) */
            bool line = p[1] == '/';
            p += 2;
            while (p < to && (line ? *p != '\n' : !(p[0] == '*' && p + 1 < to && p[1] == '/'))) p++;
            if (!line && p < to) p += 2;
            continue;
        }
        if (!ident_char(*p)) { p++; continue; }
        if (*p >= '0' && *p <= '9') { while (p < to && ident_char(*p)) p++; continue; }   /* a number (1e5f), whole */
        const char* s = p;
        while (p < to && ident_char(*p)) p++;
        size_t len = (size_t)(p - s);
        if (len == 18 && memcmp(s, "SG_COMP_TYPE_COUNT", 18) == 0) { *count_used = true; continue; }
        int at = find_item(ps, s, len);
        if (at < 0) at = ident_block(ps, s, len);
        if (at >= 0) ps->r[at].used = true;
    }
}

static bool add_region(prune_set* ps, prune_region r)
{
    if (ps->n == ps->cap) {
        uint32_t cap = ps->cap ? ps->cap * 2 : 256;
        prune_region* q = realloc(ps->r, cap * sizeof *q);
        if (!q) return false;
        ps->r = q;
        ps->cap = cap;
    }
    ps->r[ps->n++] = r;
    return true;
}

static bool index_items(prune_set* ps)
{
    uint32_t cap = 16;
    while (cap < ps->n * 2 + 16) cap <<= 1;
    ps->hash = calloc(cap, sizeof *ps->hash);
    if (!ps->hash) return false;
    ps->hash_cap = cap;
    for (uint32_t i = 0; i < ps->n; i++) {
        const prune_region* r = &ps->r[i];
        uint32_t h = (name_hash(r->name, r->name_len) + r->item) & (cap - 1);
        bool dup = false;
        for (; ps->hash[h]; h = (h + 1) & (cap - 1)) {
            const prune_region* o = &ps->r[ps->hash[h] - 1];
            if (o->item == r->item && o->name_len == r->name_len && memcmp(o->name, r->name, o->name_len) == 0) { dup = true; break; }
        }
        /* a second region of one name (GLSL overloads, a repeated block) follows the first one's mark */
        if (!dup) ps->hash[h] = i + 1;
    }
    return true;
}

static char* prune_shared(char* source);
/* ray queries need GLSL 460 (GL_EXT_ray_query): only programs of projects that trace, on devices that can */
/* Does the program trace, or ask whether one can? Everything the ray library itself has to say stands between //@ray and //@ray-end and isn't looked at; any other mention counts, one in a comment too (then it only is
   compiled as if it did). */
static bool uses_rays(const char* source)
{
    const bool sounds = strstr(source, "#define SG_SOUND_OCCLUSION") != NULL;      /* (a sound with a place looks for what hides it then) */
    static const char* const names[] = { "sgSceneRayTracing", "sgSceneTrace", "sgSceneOccluded", "sgSceneHitSurface", "_sgRayTraceI", "rayQuery", "accelerationStructureEXT", "SG_RAY_",
                                         "sgSoundPathSbox_", "sgSoundAtSbox", "sgSoundLoopSbox", "sgSoundVoiceSbox", "sgSoundFollowSbox" };
    const size_t count = sizeof names / sizeof names[0] - (sounds ? 0 : 5);
    for (const char* p = source; *p; ) {
        if (strncmp(p, "//@ray\n", 7) == 0 || strncmp(p, "//@ray ", 7) == 0 || strncmp(p, "//@ray\r", 7) == 0) {
            const char* end = strstr(p, "//@ray-end");
            if (!end) return true;
            p = end + 10;
            continue;
        }
        if (!ident_char(*p)) { p++; continue; }
        for (size_t i = 0; i < count; i++) if (strncmp(p, names[i], strlen(names[i])) == 0) return true;
        while (ident_char(*p)) p++;
    }
    return false;
}

char* comp_prune_shared(char* source)
{
    source = prune_shared(source);
    if (!g_cg_ray || !source) return source;
    /* Only a program that traces is compiled for it. The line stood in every one, and a shipped game has each program under the text it was compiled from: on a card without ray tracing not one of them was found, and it
       couldn't start (found by reading, 1 January 2027; the packager compiles and checks both kinds now) */
    char* lines = strstr(source, RAY_LINES);
    if (lines) {
        const size_t len = sizeof RAY_LINES - 1;
        char* rest = lines + len;
        *lines = 0;
        const bool rays = uses_rays(source) || uses_rays(rest);
        *lines = RAY_LINES[0];
        if (!rays) { memmove(lines, rest, strlen(rest) + 1); return source; }
    }
    if (strncmp(source, "#version 450\n", 13) == 0) source[10] = '6';
    return source;
}

static char* prune_shared(char* source)
{
    static const char begin_tag[] = "// ---- component ", end_tag[] = "// ---- end of component ";
    static const char item_tag[] = "//@item ", items_end[] = "//@items-end";
    static const char count_tag[] = "#define SG_COMP_TYPE_COUNT ";
    if (!source || strstr(source, "##")) return source;
    prune_set ps = { 0 };
    const char* count_line = NULL;
    prune_region* open_item = NULL;   /* the item being collected (its end is the next marker) */
    bool ok = true;
    for (const char* p = source; *p && ok; ) {
        const char* e = strchr(p, '\n');
        const char* next = e ? e + 1 : p + strlen(p);
        if (open_item && (strncmp(p, item_tag, sizeof item_tag - 1) == 0 || strncmp(p, items_end, sizeof items_end - 1) == 0)) {
            open_item->end = p;
            open_item = NULL;
        }
        if (!count_line && strncmp(p, count_tag, sizeof count_tag - 1) == 0) count_line = p;
        if (strncmp(p, item_tag, sizeof item_tag - 1) == 0) {
            const char* name = p + sizeof item_tag - 1;
            size_t len = 0;
            while (ident_char(name[len])) len++;
            ok = len > 0 && add_region(&ps, (prune_region){ name, len, p, NULL, true, false, false });
            if (ok) open_item = &ps.r[ps.n - 1];
        } else if (!open_item && strncmp(p, begin_tag, sizeof begin_tag - 1) == 0) {
            const char* name = p + sizeof begin_tag - 1;
            size_t len = 0;
            while (ident_char(name[len])) len++;
            sg_str tag = { 0 };
            sg_str_append(&tag, end_tag);
            sg_str_appendn(&tag, name, len);
            sg_str_append(&tag, "\n");
            const char* end = strstr(next, tag.data);
            if (end) end += tag.len;
            sg_str_free(&tag);
            ok = end && len && add_region(&ps, (prune_region){ name, len, p, end, false, false, false });
            if (ok) { p = end; continue; }
        }
        p = next;
    }
    /* an item without its end marker: not GPU#'s file as generated (keep everything) */
    if (!ok || open_item || !ps.n || !index_items(&ps)) { free(ps.r); free(ps.hash); return source; }
    bool count_used = false;
    const char* at = source;
    for (uint32_t i = 0; i < ps.n; i++) {
        const char* to = ps.r[i].begin;
        if (count_line && count_line >= at && count_line < to) {   /* (its own definition doesn't count) */
            scan_idents(&ps, at, count_line, &count_used);
            const char* ce = strchr(count_line, '\n');
            at = ce ? ce + 1 : to;
        }
        scan_idents(&ps, at, to, &count_used);
        at = ps.r[i].end;
    }
    scan_idents(&ps, at, source + strlen(source), &count_used);
    /* closure: what kept regions name; a later region of a name follows the first one */
    for (bool grew = true; grew; ) {
        grew = false;
        for (uint32_t i = 0; i < ps.n; i++) {
            prune_region* r = &ps.r[i];
            if (!r->used) {
                int first = find_region(&ps, r->item, r->name, r->name_len);
                if (first >= 0 && ps.r[first].used) r->used = true;
            }
            if (!r->used || r->scanned) continue;
            r->scanned = grew = true;
            bool region_count = false;
            /* (an item's text starts after its marker line) */
            const char* body = r->item ? strchr(r->begin, '\n') : r->begin;
            scan_idents(&ps, body ? body : r->begin, r->end, &region_count);
            count_used |= region_count;
        }
    }
    sg_str s = { 0 };
    at = source;
    for (uint32_t i = 0; i < ps.n; i++) {
        const char* to = ps.r[i].begin;
        if (!count_used && count_line && count_line >= at && count_line < to) {
            sg_str_appendn(&s, at, (size_t)(count_line - at));
            const char* ce = strchr(count_line, '\n');
            at = ce ? ce + 1 : to;
        }
        sg_str_appendn(&s, at, (size_t)(to - at));
        if (ps.r[i].used) sg_str_appendn(&s, ps.r[i].begin, (size_t)(ps.r[i].end - ps.r[i].begin));
        at = ps.r[i].end;
    }
    sg_str_append(&s, at);
    free(ps.r);
    free(ps.hash);
    free(source);
    return sg_str_take(&s);
}

#define PREFIX_COMMON 1
#define PREFIX_SELF   2
static char* prefix_x(comp_file* const* types, uint32_t count, uint32_t self, int mode, int part, bool fused)
{
    /* part: PREFIX_COMMON | PREFIX_SELF (everything, in the usual order); a fused traced program (comp_render_fused_code)
       takes the common part once and each type's self part inside that type's region */
    sg_str junk = { 0 };
    bool render = mode != COMP_PROG_COMPUTE && mode != COMP_PROG_AUDIO && mode != COMP_PROG_KERNEL_VIEW && mode != COMP_PROG_MESH_DEFORM;
    /* the frame constants: render programs, AfterOpaque kernels (this render's camera, history) and deform kernels */
    bool frame_ubo = render || mode == COMP_PROG_KERNEL_VIEW || mode == COMP_PROG_MESH_DEFORM;
    sg_str s = { 0 };
    sg_str* C = (part & PREFIX_COMMON) ? &s : &junk;
    sg_str* SF = (part & PREFIX_SELF) ? &s : &junk;
    if (render) sg_str_append(C, "#define SG_COMP_RENDER_PROGRAM 1   /* graphics: message sends are no-ops */\n");
    if (g_cg_ray) sg_str_append(C, RAY_LINES);
    if (g_cg_gsx_deferred) sg_str_append(C, "#define SG_GSX_DEFERRED 1   /* sgGsxMount leaves the tree to the UI module's passes */\n");
    if (g_cg_gbuffer) sg_str_append(C, "#define SG_COMP_GBUFFER 1   /* the scene's G-buffer mode: mesh / traced draws write it */\n");
    if (mode == COMP_PROG_KERNEL_VIEW) sg_str_append(C, "#define SG_COMP_AFTER_OPAQUE 1   /* an AfterOpaque kernel */\n");
    if (mode == COMP_PROG_MESH_DEFORM) sg_str_append(C, "#define SG_COMP_MESH_DEFORM 1   /* a vertex hook run into the ray scene's vertices */\n"
                                                         "#define SG_COMP_MESH_VERTEX 1\n#define dFdx(x) ((x) * 0.0)\n#define dFdy(x) ((x) * 0.0)\n#define fwidth(x) ((x) * 0.0)\n");
    if (g_cg_gbuffer && (mode == COMP_PROG_SCREEN || mode == COMP_PROG_KERNEL_VIEW))
        sg_str_append(C, "#define SG_COMP_VIEW_SET 1   /* set 2: the view's G-buffer and history */\n");
    if (mode == COMP_PROG_MESH_VERTEX)
        /* the whole file compiles into the vertex program too: no derivatives there */
        sg_str_append(C, "#undef SGPU_FRAGMENT\n#define SGPU_VERTEX 1\n#define SG_COMP_MESH_VERTEX 1\n"
                          "#define dFdx(x) ((x) * 0.0)\n#define dFdy(x) ((x) * 0.0)\n#define fwidth(x) ((x) * 0.0)\n");
    if (mode == COMP_PROG_MESH_FRAGMENT || mode == COMP_PROG_MESH_SHADOW || mode == COMP_PROG_MESH_DEPTH) sg_str_append(C, "#define SG_COMP_MESH_FRAGMENT 1\n");
    if (mode == COMP_PROG_MESH_SHADOW) sg_str_append(C, "#define SG_COMP_MESH_SHADOW 1\n");
    if (mode == COMP_PROG_MESH_DEPTH) sg_str_append(C, "#define SG_COMP_MESH_DEPTH 1\n");
    if (mode == COMP_PROG_MESH_BOUNDS) sg_str_append(C, "#undef SGPU_FRAGMENT\n#define dFdx(x) ((x) * 0.0)\n#define dFdy(x) ((x) * 0.0)\n#define fwidth(x) ((x) * 0.0)\n");
    /* Include the selector before handwritten component field macros (e.g. radius or material) are declared. */
    if (mode == COMP_PROG_MESH_BOUNDS) sg_str_append(C, "#include \"scene/scene_vg_select.glsl\"\n");
    if (mode == COMP_PROG_SCREEN) sg_str_append(C, "#define SG_COMP_SCREEN 1\n");
    char* shared = comp_shared_glsl(types, count);
    sg_str_append(C, shared);
    free(shared);
    const comp_file* f = types[self];
    /* GPU#'s frame invariants (gsc Unit.FrameSlots): this type's fixed window of the frame user words, by stable type id */
    if (f->type_id < COMP_FRAME_USER_TYPES)
        sg_str_appendf(SF, "#define SG_FRAME_BASE_%s %uu\n#define SG_FRAME_USER_HALF %uu   /* the unrolled views' copy of the words */\n",
                       f->name, f->type_id * COMP_FRAME_USER_WORDS_PER_TYPE, COMP_FRAME_USER_TYPES * COMP_FRAME_USER_WORDS_PER_TYPE);
    bool body_field = false;   /* a field named Body (an Entity: the mesh to draw) shadows the implicit Body */
    for (uint32_t i = 0; i < f->field_count; i++) if (strcmp(f->fields[i].name, "Body") == 0) body_field = true;
    const char* T = f->name;
    sg_str_appendf(C, "// ---- implicit members of %s (this instance)\n", T);
    sg_str_append(C,
        "uint _sgIndex;\n"
        "uint _sgSlot;\n"
        "bool Enabled;\n"
        "vec3 Position;      /* s&box space: inches, X forward, Y left, Z up */\n"
        "vec4 Rotation;      /* quaternion xyzw */\n"
        "vec3 Scale;\n"
        "#define ComponentIndex _sgIndex\n"
        "#define InstanceSlot _sgSlot   /* this GameObject's scene instance slot (skinning: sgAnimPlay(InstanceSlot, ...)) */\n");
    sg_str_appendf(SF, "#define EntityId (%s_Buf()._sgD[_sgIndex]._sgEntity)\n", T);
    /* sgSetEntityVisible(EntityId, v), as comp_parse.c writes it: this GameObject's own record, known without looking
       for it in the entity map. And the scheduler sees whose record it is: through the map it could be anybody's, so
       every type that shows and hides itself waited for every other */
    sg_str_append(SF, "#define sgSetOwnVisible(v) (_sgSlot < uint(sg_instances.length()) ? (sg_instances[_sgSlot].flags = (v) ? sg_instances[_sgSlot].flags | SG_INSTANCE_VISIBLE"
                      " : sg_instances[_sgSlot].flags & ~SG_INSTANCE_VISIBLE) : 0u)\n");
    sg_str_append(C,
        "#ifdef SGPU_SCENE_GLSL\n"
        "uint _sgBody() { return _sgSlot == SG_NONE ? SG_NONE : sgSceneBody(_sgSlot); }\n"
        "#else\n"
        "uint _sgBody() { return SG_NONE; }\n"
        "#endif\n");
    if (!body_field) sg_str_append(SF, "#define Body _sgBody()\n");
    bool any_textures = false;
    for (uint32_t t = 0; t < count; t++) any_textures |= types[t]->has_textures;
    if (any_textures)
        sg_str_appendf(C,
            "#extension GL_EXT_nonuniform_qualifier : require\n"
            "layout(set = 1, binding = 0) uniform sampler2D sg_comp_textures[%u];   /* Texture / DataTexture properties */\n"
            "/* a texture slot (T_Get_<TextureField>(i)) as a sampler2D: texelFetch(sgTexture(slot), p, 0) */\n"
            "#define sgTexture(slot) sg_comp_textures[nonuniformEXT(slot)]\n",
            COMP_MAX_TEXTURES);
    /* every compute program writes "image:" textures: Frame/Tick kernels and AfterOpaque kernels (screen probes, froxels) */
    if (any_textures && (mode == COMP_PROG_COMPUTE || mode == COMP_PROG_KERNEL_VIEW))
        sg_str_appendf(C,
            /* the same slots, writable ("image:" textures, RGBA32F or RGBA16F: no format qualifier, which needs
               shaderStorageImageWriteWithoutFormat; kernels read them through binding 0) */
            "layout(set = 1, binding = 1) uniform writeonly image2D sg_comp_images[%u];\n"
            "#define sgImageStore(slot, p, v) imageStore(sg_comp_images[nonuniformEXT(slot)], (p), (v))\n",
            COMP_MAX_TEXTURES);
    else if (any_textures)
        sg_str_append(C, "#define sgImageStore(slot, p, v)   /* kernels only */\n");
    /* OnAudio programs read this instance's fields from a private copy blended from the previous block's values */
    bool audio = mode == COMP_PROG_AUDIO;
    if (audio) {
        sg_str_appendf(C, "SgComp_%s _sgAudioSelf;   /* OnAudio: this instance's fields, blended across the block */\n", T);
        /* float scalars and vectors ramp across the block; ints, bools, matrices, arrays and the owner slot don't
           (defined before the field macros, which would rename the members) */
        sg_str_appendf(C, "void _sgAudioBlendFields(SgComp_%s p, float b)\n{\n", T);
        for (uint32_t i = 0; i < f->field_count; i++) {
            const comp_field* fl = &f->fields[i];
            if (fl->local || fl->buffer || fl->shared || fl->array_len || fl->type->texture || fl->type->base != COMP_FLOAT || fl->owner) continue;
            if (strncmp(fl->type->glsl, "mat", 3) == 0) continue;
            sg_str_appendf(C, "    _sgAudioSelf.%s = mix(p.%s, _sgAudioSelf.%s, b);\n", fl->name, fl->name, fl->name);
        }
        sg_str_append(C, "}\n");
    }
    /* [Kernel] helpers: real in compute programs (kernels run there), inert stubs in graphics programs, which compile the
       same file (GPU# puts kernel-only code under #ifdef SGPU_COMPUTE) */
    bool compute = mode == COMP_PROG_COMPUTE || mode == COMP_PROG_AUDIO || mode == COMP_PROG_KERNEL_VIEW || mode == COMP_PROG_MESH_DEFORM;
    sg_str_append(C, "uint sgKernelCount = 0u;   /* [Kernel]: the threads that run for this instance (Threads, or its Count field) */\n");
    if (compute) sg_str_append(C,
        "#define sgLocalIndex gl_LocalInvocationIndex   /* [Kernel]: this thread within its workgroup */\n"
        "#define sgGroupIndex gl_WorkGroupID.x\n"
        "uint sgGroupSize = 64u;                         /* the kernel's Local (set by its entry point) */\n"
        "#define sgGroupCount gl_NumWorkGroups.x\n"
        "/* every thread of the workgroup waits here; their [Shared] and buffer writes before it are visible after it */\n"
        "#define sgBarrier() { groupMemoryBarrier(); barrier(); }\n");
    else sg_str_append(C,
        "#define sgLocalIndex 0u\n#define sgGroupIndex 0u\nuint sgGroupSize = 1u;\n#define sgGroupCount 1u\n#define sgBarrier()\n");
    for (uint32_t i = 0; i < f->field_count; i++) {
        const comp_field* fl = &f->fields[i];
        if (fl->shared) {
            /* workgroup memory in compute programs (a private array in graphics programs, where kernels don't run) */
            if (fl->array_len) sg_str_appendf(SF, "%s%s %s[%u];\n", compute ? "shared " : "", fl->type->glsl, fl->name, fl->array_len);
            else sg_str_appendf(SF, "%s%s %s;\n", compute ? "shared " : "", fl->type->glsl, fl->name);
            continue;
        }
        if (fl->buffer) { sg_str_appendf(SF, "#define %s %s_B_%s(_sgIndex).d\n", fl->name, T, fl->name); continue; }
        if (fl->type->texture) {
            /* the field's slot, for kernels storing into an "image:" texture (Texture.Store): a function defined before
               the field's macro, which would otherwise rename the member inside it */
            sg_str_appendf(SF, audio ? "uint _sgSlot_%s() { return _sgAudioSelf.%s; }\n" : "uint _sgSlot_%s() { return %s_Buf()._sgD[_sgIndex].%s; }\n",
                           fl->name, audio ? fl->name : T, fl->name);
            sg_str_appendf(SF, "#define %s_Slot _sgSlot_%s()\n", fl->name, fl->name);
            sg_str_appendf(SF, audio ? "#define %s sgTexture(_sgAudioSelf.%s)\n" : "#define %s sgTexture(%s_Buf()._sgD[_sgIndex].%s)\n",
                           fl->name, audio ? fl->name : T, fl->name);
        }
        else if (audio && !fl->local)
            sg_str_appendf(SF, "#define %s _sgAudioSelf.%s\n", fl->name, fl->name);
        else
            sg_str_appendf(SF, "#define %s %s_%s()._sgD[_sgIndex].%s\n", fl->name, T, fl->local ? "LBuf" : "Buf", fl->name);
    }
    /* OnRenderPixel continuation rays (the same declarations in compute programs, inert there) */
    sg_str_append(C,
        "int  sgRayLevel;       /* OnRenderPixel: 0 = the camera ray, 1.. = continuation rays */\n"
        "float sgOpaqueDistance = 1e30; /* optional camera-ray opaque mesh limit, in s&box units */\n"
        "bool sgCanContinue;    /* OnRenderPixel: sgContinueRay is honoured (not at the deepest level) */\n"
        "vec3 sgBehind;         /* OnRenderPixel: throughput of the continuation pending behind this pixel (0 if none) */\n"
        "bool _sgContReq;\n"
        "vec3 _sgContRo, _sgContRd, _sgContThr;\n"
        "/* pixel colour += throughput * (what every rendering component draws along ro2/rd2); call when returning true with\n"
        "   hitT lowered to your own surface (a lens, a portal). s&box space, rd2 normalized. */\n"
        "void sgContinueRay(vec3 ro2, vec3 rd2, vec3 throughput) { if (sgCanContinue) { _sgContReq = true; _sgContRo = ro2; _sgContRd = rd2; _sgContThr = throughput; } }\n"
        "/* something non-blocking in front (returning true without lowering hitT) dims the pending continuation */\n"
        "void sgAttenuateBehind(vec3 t) { sgBehind *= t; }\n");
    if (frame_ubo) {
        if (mode == COMP_PROG_RENDER_PIXEL) sg_str_append(C, "#define SG_RENDER_PIXEL 1\n");
        sg_str_append(C, "// ---- render programs: the scene's frame constants (internal space: meters, +Y up, reverse-Z)\n");
        /* Native include expansion is once-per-file, even for the deliberately unguarded frame field list.
           The selector already declares SgVgFrame from that list; reuse its layout instead of opening an
           empty second uniform block after the include expander drops the repeated fields. */
        if (mode == COMP_PROG_MESH_BOUNDS) sg_str_appendf(C,
            "layout(std140, set = 0, binding = %d) uniform SgSceneFrame { SgVgFrame sg_frame; };\n", COMP_BINDING_FRAME);
        else {
            sg_str_appendf(C,
                "layout(std140, set = 0, binding = %d) uniform SgSceneFrame {\n"
                "#include \"scene/scene_frame_fields.glsl\"\n"
                "    uvec4 sgFrameUser[%u];   /* the frame user words (sg_scene_set_frame_user): GPU#'s frame invariants */\n"
                "} sg_frame;\n", COMP_BINDING_FRAME, COMP_FRAME_USER_TYPES * COMP_FRAME_USER_WORDS_PER_TYPE / 4u);
            /* read from the uniform (constant) bank: frame invariants cost graphics programs no registers */
            sg_str_append(C, "#define SG_FRAME_USER 1\nuint sgFrameWord(uint o) { return sg_frame.sgFrameUser[o >> 2u][o & 3u]; }\n");
        }
        sg_str_append(C,
            "float sgPixelAngle;   /* angular size of a pixel (radians): 2 tan(fovY / 2) / viewport height */\n"
            "bool sgViewUnrolled;  /* the view asks components with a curved layout (rings) to draw their unrolled/flat layout */\n"
            "vec3 sgSunDirSbox() { return normalize(sgDirToSbox(sg_frame.sunDir.xyz)); }   /* towards the sun, s&box space */\n"
            "vec3 sgSunColor() { return sg_frame.sunColor.rgb; }                            /* linear, intensity included */\n"
            "vec3 sgCameraPosSbox() { return sgToSbox(sg_frame.cameraPos.xyz); }\n");
        /* buffer references here, not in the pass code: user code has `buffer` renamed in fragment programs */
        if (mode == COMP_PROG_RENDER_PIXEL) sg_str_append(C,
            "#extension GL_KHR_shader_subgroup_basic : require\n"
            "#extension GL_KHR_shader_subgroup_vote : require\n");
        /* a fused traced program (comp_render_fused_code) also gets the draw gate's address */
        if (mode == COMP_PROG_RENDER_PIXEL) sg_str_append(C, fused
            ? "layout(push_constant) uniform SgRenderPush { uvec2 acc; uint mode; uint pad; uvec2 args; uvec2 gate; } sg_rp;\n"
            : "layout(push_constant) uniform SgRenderPush { uvec2 acc; uint mode; uint pad; uvec2 args; } sg_rp;\n");
        /* a fused screen program (comp_screen_fused_code): the draw gate's address (0: every type draws) */
        if (mode == COMP_PROG_SCREEN && fused) sg_str_append(C,
            "layout(push_constant) uniform SgScreenFusedPush { uvec2 gate; uint pad0; uint pad1; } sg_sfp;\n"
            "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgScreenGate { uint v[]; };\n");
        if (mode == COMP_PROG_RENDER_PIXEL) sg_str_append(C,
            "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgArgs { uint v[]; };\n"
            "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgAccV4 { vec4 v[]; };\n"
            "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgAccU4 { uvec4 v[]; };\n");
        /* trace bounds (comp.h): the pixel's tile word (bit k: slot k draws here; bits 24..: the slot that starts the
           accumulators), behind the masks in the view's args buffer */
        if (mode == COMP_PROG_RENDER_PIXEL) sg_str_appendf(C,
            "uint sgTraceTile(ivec2 sg_q)\n{\n"
            "    uint sg_tx = (uint(sg_frame.viewport.x) + 15u) >> 4u, sg_ty = (uint(sg_frame.viewport.y) + 15u) >> 4u;\n"
            "    return SgArgs(sg_rp.args).v[%uu + 64u * ((sg_tx + 31u) >> 5u) * sg_ty + (uint(sg_q.y) >> 4u) * sg_tx + (uint(sg_q.x) >> 4u)];\n"
            "}\n",
            COMP_TRACE_BASE + COMP_TRACE_MASKS);
        if (mode == COMP_PROG_MESH_VERTEX || mode == COMP_PROG_MESH_FRAGMENT || mode == COMP_PROG_MESH_SHADOW || mode == COMP_PROG_MESH_DEPTH) sg_str_append(C,
            "layout(push_constant) uniform SgDrawPush { uvec2 vertices, skinverts, skinmats, skins, drawinfo, claims; uint shadow; uint pad; uvec2 drawaux, sourceids; } sg_dp;\n");
        if (mode == COMP_PROG_MESH_DEFORM) sg_str_append(C,
            /* comp_mesh_deform_code: one thread per (vertex, instance record) */
            "layout(push_constant) uniform SgDeformPush { uvec2 vertices, skinverts, skinmats, skins, records, out_vertices; uint count; uint pad; } sg_df;\n");
        if (mode == COMP_PROG_MESH_VERTEX || mode == COMP_PROG_MESH_FRAGMENT || mode == COMP_PROG_MESH_SHADOW || mode == COMP_PROG_MESH_DEPTH
            || mode == COMP_PROG_MESH_DEFORM) sg_str_append(C,
            "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgDrawF { float d[]; };\n"
            "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgDrawU { uint d[]; };\n"
            "layout(buffer_reference, std430, buffer_reference_align = 8) buffer SgDrawU2 { uvec2 d[]; };\n"
            "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgDrawU4 { uvec4 d[]; };\n"
            "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgDrawM4 { mat4 d[]; };\n"
            "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgDrawSkin { SgSkin d[]; };\n"
            "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgDrawInst { SgInstance d[]; };\n");
        if (g_cg_gbuffer && mode == COMP_PROG_MESH_VERTEX) sg_str_append(C,
            /* motion vectors: the vertex hook runs a second time at the previous render's time (iTime is this program's
               hook clock from here on; comp_mesh_vertex_code) */
            "float _sgRealTime() { return iTime; }\n"
            "float _sgHookTime = 0.0;\n"
            "#define iTime _sgHookTime\n");
    } else {
        /* the same file is compiled for the compute events: the render-only helpers exist there too (constants) */
        sg_str_append(C,
            "float sgPixelAngle;\n"
            "bool sgViewUnrolled = false;   /* OnUpAt programs set it from the editor view */\n"
            "vec3 sgSunDirSbox() { return vec3(0.0, 0.0, 1.0); }\n"
            "vec3 sgSunColor() { return vec3(0.0); }\n"
            "vec3 sgCameraPosSbox() { return vec3(0.0); }\n");
    }
    /* OnPhysicsStep: the body's state inside the solver's substep (s&box units; stubs in every other program) */
    sg_str_append(C,
        "float sgStepDelta = 0.0;   /* OnPhysicsStep: the substep length (seconds) */\n"
        "uint _sgStepBody = SG_NONE;\n"
        "#ifdef SG_COMP_PHYSICS_STEP\n"
        "layout(push_constant) uniform SgStepPush { uvec2 bodies; float h; uint substep; } sg_sp;\n"
        "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgStepBodies { vec4 d[]; };\n"
        "vec4 _sgStepGetB(uint body, uint k) { return SgStepBodies(sg_sp.bodies).d[body * 16u + k]; }\n"
        "void _sgStepSetB(uint body, uint k, vec3 v) { SgStepBodies b = SgStepBodies(sg_sp.bodies); uint i = body * 16u + k; b.d[i] = vec4(v, b.d[i].w); }\n"
        "vec4 _sgStepGet(uint k) { return _sgStepGetB(_sgStepBody, k); }\n"
        "void _sgStepSet(uint k, vec3 v) { _sgStepSetB(_sgStepBody, k, v); }\n"
        "/* any body by index in [0, sgStepBodyCount()) (force fields): write only bodies no other thread of the step writes */\n"
        "#if defined(SGPU_PHYSICS_GLSL) && !defined(SG_PHYS_NO_BUFFERS)\n"
        "uint sgStepBodyCount() { return sgBodyCount(); }\n"
        "/* every slot that may be alive, the ragdoll pool's parts included: for (t < sgStepAllBodyCount()) sgStepAllBody(t) */\n"
        "uint sgStepAllBodyCount() { return sgAllBodyCount(); }\n"
        "uint sgStepAllBody(uint t) { return sgAllBody(t); }\n"
        "#else\n"
        "uint sgStepBodyCount() { return 0u; }\n"
        "uint sgStepAllBodyCount() { return 0u; }\n"
        "uint sgStepAllBody(uint t) { return t; }\n"
        "#endif\n"
        "int sgStepBodyType(uint b) { return int(_sgStepGetB(b, 0u).w); }                            /* -1 free, 0 static, 1 kinematic, 2 dynamic */\n"
        "/* inside the step a body is at the step's start + the substeps' accumulated delta (applied when the step ends) */\n"
        "vec3 sgStepBodyPosition(uint b) { return sgToSbox(_sgStepGetB(b, 0u).xyz + _sgStepGetB(b, 5u).xyz); }\n"
        "vec3 sgStepBodyVelocity(uint b) { return sgDirToSbox(_sgStepGetB(b, 2u).xyz) / SG_INCH; }\n"
        "void sgStepBodySetVelocity(uint b, vec3 v) { _sgStepSetB(b, 2u, sgDirFromSbox(v) * SG_INCH); }\n"
        "vec3 sgStepBodyAngularVelocity(uint b) { return sgDirToSbox(_sgStepGetB(b, 3u).xyz); }\n"
        "void sgStepBodySetAngularVelocity(uint b, vec3 w) { _sgStepSetB(b, 3u, sgDirFromSbox(w)); }\n"
        "/* sphere / capsule radius, a box's largest half extent (inches) */\n"
        "float sgStepBodyRadius(uint b) { uint sh = uint(_sgStepGetB(b, 2u).w + 0.5); vec3 d = _sgStepGetB(b, 4u).xyz; return (sh == 2u ? max(d.x, max(d.y, d.z)) : sh <= 1u ? d.x : 0.0) / SG_INCH; }\n"
        "float sgStepBodyMass(uint b) { float im = _sgStepGetB(b, 5u).w; return im > 0.0 && sgStepBodyType(b) == 2 ? 1.0 / im : 0.0; }   /* dynamic only */\n"
        "uint sgStepBodyCategory(uint b) { return floatBitsToUint(_sgStepGetB(b, 15u).w) & 0xFFFFu; }   /* collision category bits */\n"
        "void sgStepBodyAddForce(uint b, vec3 f) { vec4 v = _sgStepGetB(b, 2u); _sgStepSetB(b, 2u, v.xyz + sgDirFromSbox(f) * SG_INCH * _sgStepGetB(b, 5u).w * sgStepDelta); }\n"
        "vec3 sgStepPosition() { return sgStepBodyPosition(_sgStepBody); }                          /* centre of mass, inches */\n"
        "vec3 sgStepVelocity() { return sgDirToSbox(_sgStepGet(2u).xyz) / SG_INCH; }                  /* inches / s */\n"
        "void sgStepSetVelocity(vec3 v) { _sgStepSet(2u, sgDirFromSbox(v) * SG_INCH); }\n"
        "vec3 sgStepAngularVelocity() { return sgDirToSbox(_sgStepGet(3u).xyz); }                    /* radians / s */\n"
        "void sgStepSetAngularVelocity(vec3 w) { _sgStepSet(3u, sgDirFromSbox(w)); }\n"
        "float sgStepMass() { float im = _sgStepGet(5u).w; return im > 0.0 ? 1.0 / im : 0.0; }       /* kg, 0 = static / kinematic */\n"
        "/* force (kg inch / s^2) for this substep: velocity += force / mass * h */\n"
        "void sgStepAddForce(vec3 f) { sgStepBodyAddForce(_sgStepBody, f); }\n"
        "#else\n"
        "uint sgStepBodyCount() { return 0u; }\n"
        "uint sgStepAllBodyCount() { return 0u; }\n"
        "uint sgStepAllBody(uint t) { return t; }\n"
        "int sgStepBodyType(uint b) { return -1; }\n"
        "vec3 sgStepBodyPosition(uint b) { return vec3(0.0); }\n"
        "vec3 sgStepBodyVelocity(uint b) { return vec3(0.0); }\n"
        "void sgStepBodySetVelocity(uint b, vec3 v) { }\n"
        "vec3 sgStepBodyAngularVelocity(uint b) { return vec3(0.0); }\n"
        "void sgStepBodySetAngularVelocity(uint b, vec3 w) { }\n"
        "float sgStepBodyRadius(uint b) { return 0.0; }\n"
        "float sgStepBodyMass(uint b) { return 0.0; }\n"
        "uint sgStepBodyCategory(uint b) { return 0u; }\n"
        "void sgStepBodyAddForce(uint b, vec3 f) { }\n"
        "vec3 sgStepPosition() { return vec3(0.0); }\n"
        "vec3 sgStepVelocity() { return vec3(0.0); }\n"
        "void sgStepSetVelocity(vec3 v) { }\n"
        "vec3 sgStepAngularVelocity() { return vec3(0.0); }\n"
        "void sgStepSetAngularVelocity(vec3 w) { }\n"
        "float sgStepMass() { return 0.0; }\n"
        "void sgStepAddForce(vec3 f) { }\n"
        "#endif\n");
    /* OnAudio helpers (stubs outside OnAudio programs, which compile the same file) */
    if (audio) sg_str_append(C, "#define SG_COMP_AUDIO 1\n");
    sg_str_append(C, "#include \"components/sgpu_audio.glsl\"\n");
    /* [Draw] hook types and helpers (stubs where they don't apply), the ray scene (stubs without SG_RAY_QUERY) */
    sg_str_append(C, "#include \"components/sgpu_draw.glsl\"\n");
    sg_str_append(C, "#include \"components/sgpu_raytrace.glsl\"\n");
    sg_str_free(&junk);
    return sg_str_take(&s);
}

static char* prefix(comp_file* const* types, uint32_t count, uint32_t self, int mode) { return prefix_x(types, count, self, mode, PREFIX_COMMON | PREFIX_SELF, false); }

char* comp_program_prefix(comp_file* const* types, uint32_t count, uint32_t self) { return prefix(types, count, self, COMP_PROG_COMPUTE); }
char* comp_render_prefix(comp_file* const* types, uint32_t count, uint32_t self) { return prefix(types, count, self, COMP_PROG_RENDER_PIXEL); }
char* comp_prefix_ex(comp_file* const* types, uint32_t count, uint32_t self, int mode) { return prefix(types, count, self, mode); }

/* OnAudio: one thread per sample of the block; each loops over the type's instances in index order (so an instance's
   control flow is uniform across the subgroup) and writes or adds the summed stereo sample to the output. Fields are a
   private copy (_sgAudioSelf) blended from the previous block's copy (push `prev`) to the current values, Position
   likewise from the aux record. The block's last sample writes each instance's next aux record (oscillator phases and
   frequencies, position, entity) and the listener into the other halves (sgpu_audio.glsl). */
char* comp_audio_code(const comp_file* f, uint32_t self)
{
    (void)self;
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated OnAudio)\"\n", T);
    sg_str_append(&s,
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    uint sg_s = sg_gid.x;\n"
        "    if (sg_s >= sg_ap.frames) return;\n"
        "    bool sg_last = sg_s + 1u == sg_ap.frames;\n"
        "    _sgAudioBegin(sg_s);\n"
        "    float sg_t = sg_ap.t0 + float(sg_s) / sg_ap.rate;\n");
    sg_str_appendf(&s,
        "    SgCompBuf_%s sg_b = %s_Buf();\n"
        "    SgCompBuf_%s sg_pb = SgCompBuf_%s(sg_ap.prev);\n"
        "    uint sg_n = %s_Count();\n", T, T, T, T, T);
    sg_str_append(&s,
        "    SgAudioAuxBuf sg_aux = SgAudioAuxBuf(sg_ap.aux);\n"
        "    uint sg_rd = sg_ap.side * sg_ap.capacity, sg_wr = (1u - sg_ap.side) * sg_ap.capacity;\n"
        "    bool sg_blend = (sg_ap.flags & SG_AUDIO_BLEND) != 0u;\n"
        "    bool sg_prev = sg_blend && (sg_ap.prev.x | sg_ap.prev.y) != 0u;\n"
        "    vec2 sg_acc = vec2(0.0);\n"
        "    for (uint sg_i = 0u; sg_i < sg_n; sg_i++) {\n"
        "        uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n"
        "        bool sg_on = (sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) == (SG_COMP_ALIVE | SG_COMP_ENABLED);\n");
    if (f->has_event[COMP_EV_START]) sg_str_append(&s, "        sg_on = sg_on && (sg_f & SG_COMP_STARTED) != 0u;\n");
    sg_str_append(&s,
        "        if (!sg_on) {\n"
        "            if (sg_last) sg_aux.v[sg_wr + sg_i].meta = uvec4(0u);\n"
        "            continue;\n"
        "        }\n"
        "        _sgIndex = sg_i;\n"
        "        _sgSlot = sg_b._sgD[sg_i]._sgSlot;\n"
        "        Enabled = true;\n"
        "#ifdef SGPU_SCENE_GLSL\n"
        "        bool sg_has = _sgSlot != SG_NONE && _sgSlot < uint(sg_instances.length());\n"
        "        vec3 sg_p0 = sg_has ? sgToSbox(sg_instances[_sgSlot].position.xyz) : vec3(0.0);\n"
        "        Rotation = sg_has ? sgQuatToSbox(sg_instances[_sgSlot].rotation) : vec4(0.0, 0.0, 0.0, 1.0);\n"
        "        Scale = sg_has ? sgScaleToSbox(sg_instances[_sgSlot].scale.xyz) : vec3(1.0);\n"
        "#else\n"
        "        vec3 sg_p0 = vec3(0.0); Rotation = vec4(0.0, 0.0, 0.0, 1.0); Scale = vec3(1.0);\n"
        "#endif\n"
        "        _sgAudioSelf = sg_b._sgD[sg_i];\n"
        "        SgAudioAux sg_x = sg_aux.v[sg_rd + sg_i];\n"
        "        bool sg_known = sg_blend && sg_x.meta.y != 0u && sg_x.meta.x == _sgAudioSelf._sgEntity;\n"
        "        Position = sg_known ? mix(sg_x.pos.xyz, sg_p0, _sgAudioBlend) : sg_p0;\n"
        "        if (sg_known && sg_prev && sg_pb._sgD[sg_i]._sgEntity == _sgAudioSelf._sgEntity)\n"
        "            _sgAudioBlendFields(sg_pb._sgD[sg_i], _sgAudioBlend);\n");
    sg_str_append(&s,
        "        _sgAudioOscLoad(sg_known ? sg_x.phase : vec4(0.0), sg_known ? sg_x.freq : vec4(-1.0));\n"
        "        vec2 sg_v = OnAudio(sg_t);\n"
        "        if (any(isnan(sg_v)) || any(isinf(sg_v))) sg_v = vec2(0.0);\n"
        "        sg_acc += sg_v;\n"
        "        if (sg_last) sg_aux.v[sg_wr + sg_i] = SgAudioAux(_sgAudioOscNextPhase(), _sgAudioOscNextFreq(), vec4(sg_p0, 0.0),\n"
        "                                                      uvec4(_sgAudioSelf._sgEntity, 1u, 0u, 0u));\n"
        "    }\n"
        "    if (sg_last) _sgAudioListenerStore();\n"
        "    SgAudioMix sg_m = SgAudioMix(sg_ap.mix);\n"
        "    vec2 sg_o = (sg_ap.flags & SG_AUDIO_FIRST) != 0u ? vec2(0.0) : sg_m.v[sg_s];\n"
        "    sg_m.v[sg_s] = clamp(sg_o + sg_acc, vec2(-8.0), vec2(8.0));\n"
        "}\n");
    return sg_str_take(&s);
}

/* Fragment program of a type's OnRenderPixel, drawn as a fullscreen triangle (see comp_module.c, "OnRenderPixel").
   Push constants: acc = per-view accumulator buffer (COMP_ACC_PLANES planes of one vec4 per pixel), mode = level
   (bits 0-1) | COMP_RP_* flags. Modes:
     DIRECT   the only pass (one rendering type, no continuations): trace, write hdr / ids / depth, discard if not drawn
     (none)   trace ray `level` for this type, starting from the accumulators (or from scratch with FIRST), store back
     RESOLVE  no tracing: composite the levels (deepest first) and write hdr / ids / depth */
_Static_assert(COMP_RP_UNROLLED == 64u, "the generated main tests mode bit 64 (sgViewUnrolled)");

static char* render_code(const comp_file* f, uint32_t self, bool resolve_only)
{
    (void)self;
    const char* T = f->name;
    sg_str s = { 0 };
    if (!resolve_only) sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated OnRenderPixel)\"\n", T);
    if (!resolve_only && f->uses_opaque_depth)
        sg_str_appendf(&s, "layout(set = 0, binding = %d) uniform sampler2D sg_opaqueDepth;\n", COMP_BINDING_SCENE_DEPTH);
    /* OnRenderPixel and every [Draw] bool F(ro, rd, hitT, color), in file order, threading hitT / colour */
    if (!resolve_only) {
        sg_str_append(&s, "bool _sgRenderAll(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)\n{\n    bool r = false;\n"
                          "    _sgRayDir = rd;   /* sgSurface's view direction */\n");
        if (f->has_render_fn) sg_str_append(&s, "    if (OnRenderPixel(ro, rd, hitT, color)) r = true;\n");
        for (uint32_t k = 0; k < f->method_count; k++)
            if (f->methods[k].kind == COMP_METHOD_DRAW_RAY) sg_str_appendf(&s, "    if (%s(ro, rd, hitT, color)) r = true;\n", f->methods[k].name);
        sg_str_append(&s, "    return r;\n}\n");
    }
    sg_str_appendf(&s,
        "layout(location = 0) out vec4 sg_outColor;\n"
        "layout(location = 1) out uvec2 sg_outId;\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "layout(location = 2) out vec4 sg_outNormal;    /* the thin G-buffer: the camera ray's surface */\n"
        "layout(location = 3) out vec4 sg_outAlbedo;\n"
        "layout(location = 4) out vec2 sg_outVelocity;\n"
        "#endif\n"
        "#define SG_RP_FIRST %uu\n#define SG_RP_DIRECT %uu\n#define SG_RP_RESOLVE %uu\n#define SG_RP_CONT %uu\n",
        COMP_RP_FIRST, COMP_RP_DIRECT, COMP_RP_RESOLVE, COMP_RP_CONT);
    /* G-buffer record of a pixel (uvec4): oct normal (internal space) unorm16x2, albedo + lit unorm8x4, roughness /
       metalness unorm16x2, 1 = a surface. The accumulator keeps it in plane COMP_ACC_GPLANE(_LITE). */
    sg_str_appendf(&s,
        "uvec4 _sgGPack(SgSurface g)\n{\n"
        "    vec3 n = sgDirFromSbox(g.normal);\n"
        "    n = dot(n, n) > 1e-20 ? normalize(n) : vec3(0.0, 1.0, 0.0);\n"
        "    return uvec4(packUnorm2x16(sgOctEncode(n)), packUnorm4x8(vec4(clamp(g.albedo, 0.0, 1.0), _sgUnlit ? 0.0 : 1.0)),\n"
        "                 packUnorm2x16(vec2(g.roughness, g.metalness)), 1u);\n"
        "}\n"
        "uint _sgGPlane() { return (sg_rp.mode & SG_RP_CONT) != 0u ? %uu : %uu; }\n",
        COMP_ACC_GPLANE, COMP_ACC_GPLANE_LITE);
    sg_str_append(&s,
        "uint sg_pix, sg_plane;\n"
        "vec4 sgAccGet(uint f) { return SgAccV4(sg_rp.acc).v[f * sg_plane + sg_pix]; }\n"
        "void sgAccSet(uint f, vec4 v) { SgAccV4(sg_rp.acc).v[f * sg_plane + sg_pix] = v; }\n"
        "void sg_write(vec3 roI, vec3 rd, float t, vec3 c, uint ent, uint fl, uvec4 g)\n"
        "{\n"
        "    if ((fl & 2u) == 0u) discard;\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "    sg_outNormal = g.w != 0u ? vec4(unpackUnorm2x16(g.x), unpackUnorm2x16(g.z)) : vec4(0.5, 0.5, 1.0, 0.0);\n"
        "    sg_outAlbedo = g.w != 0u ? unpackUnorm4x8(g.y) : vec4(0.0);\n"
        "    {   /* camera motion only: the hit (or the direction, beyond the far plane) as the previous render saw it */\n"
        "        vec3 sg_dI = sgDirFromSbox(rd);\n"
        "        vec4 pc = t < 1e29 ? sg_frame.prevViewProj * vec4(roI + sg_dI * (t * SG_INCH), 1.0) : sg_frame.prevViewProj * vec4(sg_dI, 0.0);\n"
        "        vec2 sg_cuv = gl_FragCoord.xy * sg_frame.viewport.zw;\n"
        "        sg_outVelocity = pc.w > 1e-6 ? sg_cuv - (pc.xy / pc.w * 0.5 + 0.5) : vec2(0.0);\n"
        "    }\n"
        "#endif\n"
        "    /* hitT -> the scene's reverse-Z depth; at or beyond the far plane (a sky) = 0. Perspective: camera relative\n"
        "       (the eye is the ray origin), so large world coordinates keep their precision */\n"
        "    float depth = 0.0;\n"
        "    if (t < 1e29) {\n"
        "        vec3 d = sgDirFromSbox(rd) * (t * SG_INCH);\n"
        "        bool persp = abs(sg_frame.proj[2][3]) > 0.5;\n"
        "        vec3 v = persp ? mat3(sg_frame.view) * d : (sg_frame.view * vec4(roI + d, 1.0)).xyz;\n"
        "        vec4 clip = sg_frame.proj * vec4(v, 1.0);\n"
        "        depth = clip.w > 0.0 ? clamp(clip.z / clip.w, 0.0, 1.0) : 0.0;\n"
        "    }\n"
        "    gl_FragDepth = depth;\n"
        "    sg_outColor = vec4(c, 1.0);\n"
        "    sg_outId = uvec2(ent, fl & 1u);\n"
        "}\n"
        "void main()\n{\n"
        /* Clamped: on an odd-sized target (a maximised window, 3024 x 1759) the last row / column of 2x2 quads has helper
           invocations at y = h / x = w, outside the target. They still load through the accumulator's address, and
           unclamped their index runs past the last plane, off the end of the buffer: a GPU page fault, device lost. */
        "    ivec2 sg_px = min(ivec2(gl_FragCoord.xy), ivec2(sg_frame.viewport.xy) - 1);\n"
        "    sg_pix = uint(sg_px.y) * uint(sg_frame.viewport.x) + uint(sg_px.x);\n"
        "    sg_plane = uint(sg_frame.viewport.x) * uint(sg_frame.viewport.y);\n"
        "    uint sg_level = sg_rp.mode & 3u;\n"
        "    bool sg_cont = (sg_rp.mode & SG_RP_CONT) != 0u;\n"
        "    vec2 sg_ndc = gl_FragCoord.xy * sg_frame.viewport.zw * 2.0 - 1.0;\n"
        "    /* the view ray, camera relative: view-space direction from the projection, rotated by the view (its 3x3 part is a\n"
        "       uniformly scaled rotation, so the transpose inverts it up to scale) */\n"
        "    mat4 sg_P = sg_frame.proj;\n"
        "    bool sg_persp = abs(sg_P[2][3]) > 0.5;\n"
        "    vec3 sg_dv = sg_persp ? vec3((sg_ndc.x + sg_P[2][0]) / sg_P[0][0], (sg_ndc.y + sg_P[2][1]) / sg_P[1][1], -1.0) : vec3(0.0, 0.0, -1.0);\n"
        "    vec3 sg_rdI = normalize(transpose(mat3(sg_frame.view)) * sg_dv);\n"
        "    vec3 sg_roI = sg_frame.cameraPos.xyz;\n"
        "    if (!sg_persp) { vec4 a = sg_frame.invViewProj * vec4(sg_ndc, 1.0, 1.0); sg_roI = a.xyz / a.w; }\n"
        "    vec3 sg_ro = sgToSbox(sg_roI);\n"
        "    vec3 sg_rd = sgDirToSbox(sg_rdI);\n"
        "    sgPixelAngle = 2.0 / (abs(sg_frame.proj[1][1]) * sg_frame.viewport.y);\n"
        "    sgViewUnrolled = (sg_rp.mode & 64u) != 0u;   /* COMP_RP_UNROLLED */\n");
    /* RESOLVE: c = c0 + t0 * (c1 + t1 * c2) where continuations are pending (id flags bits 2 and 3) */
    sg_str_append(&s,
        "    if ((sg_rp.mode & SG_RP_RESOLVE) != 0u) {\n"
        "        vec4 c0 = sgAccGet(0u);\n"
        "        uvec4 id = SgAccU4(sg_rp.acc).v[sg_plane + sg_pix];\n"
        "        vec3 col = c0.rgb;\n"
        "        if (sg_cont && (id.y & 4u) != 0u) {\n"
        "            vec3 c1 = sgAccGet(2u).rgb;\n"
        "            if ((id.y & 8u) != 0u) c1 += sgAccGet(9u).rgb * sgAccGet(3u).rgb;\n"
        "            col += sgAccGet(6u).rgb * c1;\n"
        "        }\n"
        "        uvec4 sg_gr = uvec4(0u);\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "        sg_gr = SgAccU4(sg_rp.acc).v[_sgGPlane() * sg_plane + sg_pix];\n"
        "#endif\n"
        "        sg_write(sg_roI, sg_rd, c0.a, col, id.x, id.y, sg_gr);\n"
        "        return;\n"
        "    }\n");
    if (resolve_only) {
        sg_str_append(&s, "}\n");
        return sg_str_take(&s);
    }
    /* trace bounds (comp.h): push pad = 1 + the type's slot while this render culls. The pixel's tile word says which
       types draw here and which one starts the accumulators (the first type that draws here: the types before it draw
       nothing, so it starts them exactly as the list's first type would have). The types before it and the types that
       don't draw here leave at once; where no type draws, the list's first type starts them (no instance runs) */
    sg_str_append(&s,
        "    bool sg_culled = false, sg_tbFirst = false, sg_tb = sg_rp.pad != 0u && sg_level == 0u;\n"
        "    if (sg_tb) {\n"
        "        uint sg_tw = sgTraceTile(sg_px), sg_slot = sg_rp.pad - 1u;\n"
        "        if (sg_slot < (sg_tw >> 24u)) return;\n"
        "        sg_tbFirst = sg_slot == (sg_tw >> 24u);\n"
        "        sg_culled = ((sg_tw >> sg_slot) & 1u) == 0u;\n"
        "        if (sg_culled && !sg_tbFirst) return;\n"
        "    }\n");
    if (f->uses_opaque_depth) sg_str_append(&s,
        "    if (sg_level == 0u) {\n"
        "        float rawDepth = texelFetch(sg_opaqueDepth, sg_px, 0).r;\n"
        "        if (rawDepth > 0.0) {\n"
        "            float vz = (mat3(sg_frame.view) * sg_rdI).z;\n"
        "            float denom = sg_persp ? -(rawDepth + sg_P[2][2]) * vz : sg_P[2][2] * vz;\n"
        "            if (abs(denom) > 1e-12) sgOpaqueDistance = max(0.0, (sg_persp ? sg_P[3][2] : rawDepth - 1.0) / denom / SG_INCH);\n"
        "        }\n"
        "    }\n");
    sg_str_append(&s,
        "    bool sg_first = sg_tb ? sg_tbFirst : (sg_rp.mode & (SG_RP_FIRST | SG_RP_DIRECT)) != 0u;\n"
        "    uint sg_cf = sg_level == 0u ? 0u : sg_level == 1u ? 2u : 3u;   /* colour plane of this level */\n"
        "    uint sg_of = sg_level == 0u ? 4u : 7u;                           /* its continuation planes (o, d, throughput) */\n"
        "    uint sg_pbit = sg_level == 0u ? 4u : 8u;                         /* id flag: a continuation from this level */\n"
        "    float sg_t = 1e30;\n"
        "    vec3 sg_c = vec3(0.0);\n"
        "    uint sg_ent = 0u, sg_fl = 0u;\n"
        "    bool sg_canc = sg_cont && sg_level < 2u;\n"
        "    /* flags (and entity) live in the id plane; a deeper level only runs where the level above left a continuation */\n"
        "    uvec4 sg_id = uvec4(0u);\n"
        "    if (sg_level > 0u || !sg_first) sg_id = SgAccU4(sg_rp.acc).v[sg_plane + sg_pix];\n"
        "    if (sg_level > 0u) {\n"
        "        if ((sg_id.y & (sg_level == 1u ? 4u : 8u)) == 0u) return;\n"
        "        sg_ro = sgAccGet(sg_level == 1u ? 4u : 7u).xyz;\n"
        "        sg_rd = sgAccGet(sg_level == 1u ? 5u : 8u).xyz;\n"
        "    }\n"
        "    sg_ent = sg_id.x;\n"
        "    sg_fl = sg_id.y;\n"
        "    if (sg_level == 1u && sg_first) sg_fl &= ~8u;   /* stale from an earlier frame */\n"
        "    bool sg_pend = sg_canc && (sg_fl & sg_pbit) != 0u && !sg_first;\n"
        "    vec3 sg_pro = vec3(0.0), sg_prd = vec3(0.0), sg_pthr = vec3(0.0);\n"
        "    if (!sg_first) {\n"
        "        vec4 pc = sgAccGet(sg_cf);\n"
        "        sg_c = pc.rgb; sg_t = pc.a;\n"
        "        if (sg_pend) { sg_pro = sgAccGet(sg_of).xyz; sg_prd = sgAccGet(sg_of + 1u).xyz; sg_pthr = sgAccGet(sg_of + 2u).rgb; }\n"
        "    }\n"
        "    bool sg_drawn = false, sg_contChanged = false;\n"
        "    uint sg_fl0 = sg_fl;\n"
        "    uint sg_ent0 = sg_ent;\n"
        "    uvec4 sg_g = uvec4(0u);   /* G-buffer record of the camera ray's nearest surface */\n"
        "    bool sg_gChanged = false;\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "    if (sg_level == 0u && !sg_first && (sg_rp.mode & SG_RP_DIRECT) == 0u) sg_g = SgAccU4(sg_rp.acc).v[_sgGPlane() * sg_plane + sg_pix];\n"
        "#endif\n");
    sg_str_appendf(&s,
        "    SgCompBuf_%s sg_b = %s_Buf();\n"
        "    uint sg_n = sg_culled ? 0u : %s_Count();\n", T, T, T);
    sg_str_append(&s,
        "    sgRayLevel = int(sg_level);\n"
        "    sgCanContinue = sg_canc;\n"
        "    for (uint sg_i = 0u; sg_i < sg_n; sg_i++) {\n"
        "        uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n"
        "        if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) continue;\n"
        "        _sgIndex = sg_i;\n"
        "        _sgSlot = sg_b._sgD[sg_i]._sgSlot;\n"
        "        Enabled = true;\n"
        "        bool sg_sel = false;\n"
        "#ifdef SGPU_SCENE_GLSL\n"
        "        bool sg_has = _sgSlot != SG_NONE && _sgSlot < uint(sg_instances.length());\n"
        "        Position = sg_has ? sgToSbox(sg_instances[_sgSlot].position.xyz) : vec3(0.0);\n"
        "        Rotation = sg_has ? sgQuatToSbox(sg_instances[_sgSlot].rotation) : vec4(0.0, 0.0, 0.0, 1.0);\n"
        "        Scale = sg_has ? sgScaleToSbox(sg_instances[_sgSlot].scale.xyz) : vec3(1.0);\n"
        "        sg_sel = sg_has && (sg_instances[_sgSlot].flags & SG_INSTANCE_SELECTED) != 0u;\n"
        "#else\n"
        "        Position = vec3(0.0); Rotation = vec4(0.0, 0.0, 0.0, 1.0); Scale = vec3(1.0);\n"
        "#endif\n"
        "        float sg_tt = sg_t;\n"
        "        vec3 sg_cc = sg_c;\n"
        "        sgBehind = sg_pend ? sg_pthr : vec3(0.0);\n"
        "        _sgContReq = false;\n"
        "        _sgGSurfaceSet = false;\n"
        "        if (_sgRenderAll(sg_ro, sg_rd, sg_tt, sg_cc)) {\n"
        "            sg_c = sg_cc;\n"
        "            sg_drawn = true;\n"
        "            if (sg_level == 0u) sg_fl |= 2u;\n"
        "            if (sg_tt < sg_t) {\n"
        "                sg_t = sg_tt;\n"
        "                if (sg_level == 0u) { sg_g = _sgGSurfaceSet ? _sgGPack(_sgGSurface) : uvec4(0u); sg_gChanged = true; }\n"
        "                if (sg_level == 0u) { sg_ent = EntityId; sg_fl = (sg_fl & ~1u) | (sg_sel ? 1u : 0u); }\n"
        "                if (sg_pend || _sgContReq) sg_contChanged = true;\n"
        "                sg_pend = _sgContReq;   /* a nearer surface replaces (or cancels) the pending continuation */\n"
        "                if (sg_pend) { sg_pro = _sgContRo; sg_prd = normalize(_sgContRd); sg_pthr = _sgContThr; }\n"
        "            } else if (sg_pend && sgBehind != sg_pthr) {\n"
        "                sg_pthr = sgBehind;\n"
        "                sg_contChanged = true;\n"
        "            }\n"
        "        }\n"
        "    }\n"
        "    if ((sg_rp.mode & SG_RP_DIRECT) != 0u) { sg_write(sg_roI, sg_rd, sg_t, sg_c, sg_ent, sg_fl, sg_g); return; }\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "    if (sg_level == 0u && (sg_gChanged || sg_first)) SgAccU4(sg_rp.acc).v[_sgGPlane() * sg_plane + sg_pix] = sg_g;\n"
        "#endif\n"
        "    /* write back only what changed (every pixel once per level, on the level's first type) */\n"
        "    if (sg_canc) sg_fl = sg_pend ? (sg_fl | sg_pbit) : (sg_fl & ~sg_pbit);\n"
        "    if (sg_drawn || sg_first) sgAccSet(sg_cf, vec4(sg_c, sg_t));\n"
        "    if (sg_fl != sg_fl0 || sg_ent != sg_ent0 || (sg_first && sg_level == 0u))\n"
        "        SgAccU4(sg_rp.acc).v[sg_plane + sg_pix] = uvec4(sg_ent, sg_fl, 0u, 0u);\n"
        "    if (sg_canc && sg_pend && (sg_contChanged || sg_first)) {\n"
        "        sgAccSet(sg_of, vec4(sg_pro, 1.0));\n"
        "        sgAccSet(sg_of + 1u, vec4(sg_prd, 0.0));\n"
        "        sgAccSet(sg_of + 2u, vec4(sg_pthr, 0.0));\n"
        "    }\n"
        "    /* the next level's draw (indirect: instance count 0 until some pixel continues) */\n"
        "    /* (helper lanes, e.g. along a trace bounds rect's diagonal, are left out: a helper elected would drop the store) */\n"
        "    if (sg_canc && !gl_HelperInvocation && subgroupAny(sg_pend) && subgroupElect()) atomicOr(SgArgs(sg_rp.args).v[sg_level * 4u + 1u], 1u);\n"
        "}\n");
    return sg_str_take(&s);
}

char* comp_render_code(const comp_file* f, uint32_t self) { return render_code(f, self, false); }

/* The accumulation path resolves only stored colour/depth/IDs, independent of every component's trace method. */
char* comp_render_resolve_code(const comp_file* f, uint32_t self) { return render_code(f, self, true); }

/* OnUpAt: one thread per instance; each writes vec4(normalize(up) * weight, weight) (zero when disabled or weightless)
   at dst[base + instance]. The editor sums them (comp_module.c, sg_game_query_up). */
char* comp_up_code(const comp_file* f, uint32_t self)
{
    (void)self;
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated OnUpAt)\"\n", T);
    sg_str_append(&s,
        "layout(push_constant) uniform SgUpPush { vec4 pos; uvec2 dst; uint base; uint flags; } sg_up;\n"
        "layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgUpOut { vec4 v[]; };\n"
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    uint sg_i = sg_gid.x;\n");
    sg_str_appendf(&s,
        "    if (sg_i >= %s_Count()) return;\n"
        "    SgCompBuf_%s sg_b = %s_Buf();\n", T, T, T);
    sg_str_append(&s,
        "    uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n"
        "    vec4 sg_r = vec4(0.0);\n"
        "    if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) == (SG_COMP_ALIVE | SG_COMP_ENABLED)) {\n"
        "        _sgIndex = sg_i;\n"
        "        _sgSlot = sg_b._sgD[sg_i]._sgSlot;\n"
        "        Enabled = true;\n"
        "#ifdef SGPU_SCENE_GLSL\n"
        "        bool sg_has = _sgSlot != SG_NONE && _sgSlot < uint(sg_instances.length());\n"
        "        Position = sg_has ? sgToSbox(sg_instances[_sgSlot].position.xyz) : vec3(0.0);\n"
        "        Rotation = sg_has ? sgQuatToSbox(sg_instances[_sgSlot].rotation) : vec4(0.0, 0.0, 0.0, 1.0);\n"
        "        Scale = sg_has ? sgScaleToSbox(sg_instances[_sgSlot].scale.xyz) : vec3(1.0);\n"
        "#else\n"
        "        Position = vec3(0.0); Rotation = vec4(0.0, 0.0, 0.0, 1.0); Scale = vec3(1.0);\n"
        "#endif\n"
        "        sgViewUnrolled = (sg_up.flags & 1u) != 0u;\n"
        "        float sg_w = 0.0;\n"
        "        vec3 sg_u = OnUpAt(sg_up.pos.xyz, sg_w);\n"
        "        sg_w = clamp(sg_w, 0.0, 1.0);\n"
        "        if (sg_w > 0.0 && dot(sg_u, sg_u) > 1e-20) sg_r = vec4(normalize(sg_u) * sg_w, sg_w);\n"
        "    }\n"
        "    SgUpOut(sg_up.dst).v[sg_up.base + sg_i] = sg_r;\n"
        "}\n");
    return sg_str_take(&s);
}

/* OnParticle (src/particles): one thread per particle pool slot. A live particle whose emitter's GameObject has an enabled
   instance of this type runs OnParticle(inout SgParticle) with that instance as `this` (fields read-only: thousands of
   particles share it), then is written back. The particle buffers come through push constants
   (shaders/particles/sgpu_particle_hook.glsl, included ahead of the user code; the program is compiled with
   SG_PARTICLE_HOOK_PROGRAM, so sgpu_particles.glsl leaves the real sgParticleFlock to it). */
char* comp_particle_code(const comp_file* f, uint32_t self)
{
    (void)self;
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, "#include \"particles/sgpu_particle_hook.glsl\"\n");
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated OnParticle)\"\n", T);
    sg_str_append(&s,
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    uint sg_pi = sg_gid.x;\n"
        "    if (sg_pi >= sg_ph.capacity) return;\n"
        "    SgParticle sg_p;\n"
        "    uint sg_ent;\n"
        "    if (!_sgpLoad(sg_pi, sg_p, sg_ent) || sg_ent == 0u) return;\n");
    sg_str_appendf(&s,
        "    uint sg_i = %s_Find(sg_ent);\n"
        "    if (sg_i == SG_NONE) return;\n"
        "    SgCompBuf_%s sg_b = %s_Buf();\n", T, T, T);
    sg_str_append(&s,
        "    uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n"
        "    if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) return;\n"
        "    _sgIndex = sg_i;\n"
        "    _sgSlot = sg_b._sgD[sg_i]._sgSlot;\n"
        "    Enabled = true;\n"
        "#ifdef SGPU_SCENE_GLSL\n"
        "    bool sg_has = _sgSlot != SG_NONE && _sgSlot < uint(sg_instances.length());\n"
        "    Position = sg_has ? sgToSbox(sg_instances[_sgSlot].position.xyz) : vec3(0.0);\n"
        "    Rotation = sg_has ? sgQuatToSbox(sg_instances[_sgSlot].rotation) : vec4(0.0, 0.0, 0.0, 1.0);\n"
        "    Scale = sg_has ? sgScaleToSbox(sg_instances[_sgSlot].scale.xyz) : vec3(1.0);\n"
        "#else\n"
        "    Position = vec3(0.0); Rotation = vec4(0.0, 0.0, 0.0, 1.0); Scale = vec3(1.0);\n"
        "#endif\n"
        "    OnParticle(sg_p);\n"
        "    _sgpStore(sg_pi, sg_p);\n"
        "}\n");
    return sg_str_take(&s);
}

/* ---- per-instance program scaffolding shared by the lifecycle, message and OnUpAt programs */

/* loads the implicit members of instance sg_i (the scene transform as sg_p0/sg_r0/sg_s0) and the sender context */
#define COMP_SEND_EVENT_KERNEL 8u   /* sends from a kernel (sgpu_components.glsl _sgSendEvent); seq = thread << 4 */
static void emit_load(sg_str* s, const comp_file* f, uint32_t self, uint32_t send_event)
{
    sg_str_append(s,
        "    _sgIndex = sg_i;\n"
        "    _sgSlot = sg_b._sgD[sg_i]._sgSlot;\n"
        "    Enabled = true;\n"
        "#ifdef SGPU_SCENE_GLSL\n"
        "    bool sg_has = _sgSlot != SG_NONE && _sgSlot < uint(sg_instances.length());\n"
        "    vec3 sg_p0 = sg_has ? sgToSbox(sg_instances[_sgSlot].position.xyz) : vec3(0.0);\n"
        "    vec4 sg_r0 = sg_has ? sgQuatToSbox(sg_instances[_sgSlot].rotation) : vec4(0.0, 0.0, 0.0, 1.0);\n"
        "    vec3 sg_s0 = sg_has ? sgScaleToSbox(sg_instances[_sgSlot].scale.xyz) : vec3(1.0);\n"
        "    Position = sg_p0; Rotation = sg_r0; Scale = sg_s0;\n"
        "#else\n"
        "    Position = vec3(0.0); Rotation = vec4(0.0, 0.0, 0.0, 1.0); Scale = vec3(1.0);\n"
        "#endif\n");
    const comp_field* of = owner_field(f);
    sg_str_appendf(s, "    _sgSendEvent = %uu; _sgSendType = %uu; _sgSendInst = sg_i; _sgSendSeq = 0u;\n", send_event, f->type_id);
    if (of) sg_str_appendf(s, "    _sgSendOwner = int(%s_Get_%s(sg_i));   /* (the bare field name is a macro here) */\n", f->name, of->name);
    else sg_str_append(s, "    _sgSendOwner = -1;\n");
    /* what a screen draws lies over the screens before it: its type's place in the order of execution (a kernel draws
       after all events, as it runs) */
    sg_str_appendf(s, "#ifdef SGPU_UI_GLSL\n    _sgUiRank = sg_comp_table[%uu].z%s;\n#endif\n", tab(f->type_id, 3), send_event == COMP_SEND_EVENT_KERNEL ? " + 0x8000u" : "");
}

/* the identifier word appears in code (not as part of a longer identifier) */
static bool mentions(const char* code, const char* word)
{
    size_t n = strlen(word);
    for (const char* p = code ? strstr(code, word) : NULL; p; p = strstr(p + 1, word)) {
        bool before = p > code && (isalnum((unsigned char)p[-1]) || p[-1] == '_');
        bool after = isalnum((unsigned char)p[n]) || p[n] == '_';
        if (!before && !after) return true;
    }
    return false;
}

/* writes back changed transforms and the enabled flag. A type whose code never names a transform member or Enabled
   leaves it as loaded, so that store is left out: the program's SPIR-V then shows no write the dispatch scheduler
   (src/game/sched.h) would have to order other programs after. */
static void emit_store(sg_str* s, const comp_file* f, int ev)
{
    bool position = mentions(f->code, "Position"), rotation = mentions(f->code, "Rotation"), scale = mentions(f->code, "Scale");
    if (position || rotation || scale) {
        sg_str_append(s, "#ifdef SGPU_SCENE_GLSL\n    if (sg_has) {\n");
        if (position) sg_str_append(s, "        if (any(notEqual(Position, sg_p0))) sg_instances[_sgSlot].position.xyz = sgFromSbox(Position);\n");
        if (rotation) sg_str_append(s, "        if (any(notEqual(Rotation, sg_r0))) sg_instances[_sgSlot].rotation = normalize(sgQuatFromSbox(Rotation));\n");
        if (scale) sg_str_append(s, "        if (any(notEqual(Scale, sg_s0))) sg_instances[_sgSlot].scale.xyz = sgScaleFromSbox(Scale);\n");
        sg_str_append(s, "    }\n#endif\n");
    }
    if (ev != COMP_EV_START && ev != COMP_EV_DESTROY && !mentions(f->code, "Enabled")) return;   /* the flags stay as they are */
    sg_str_append(s,
        "    uint sg_nf = sg_b._sgD[sg_i]._sgFlags;\n"
        "    if (!Enabled) sg_nf &= ~SG_COMP_ENABLED;\n");
    if (ev == COMP_EV_START) sg_str_append(s, "    sg_nf |= SG_COMP_STARTED;\n");
    if (ev == COMP_EV_DESTROY) sg_str_append(s, "    sg_nf = 0u;\n");
    sg_str_append(s, "    sg_b._sgD[sg_i]._sgFlags = sg_nf;\n");
}

char* comp_program_code(const comp_file* f, uint32_t self, int ev)
{
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated %s)\"\n", T, comp_event_names[ev]);
    sg_str_append(&s, "void mainCompute(uvec3 sg_gid)\n{\n");
    sg_str_appendf(&s, "    uint sg_i = sg_gid.x;\n    if (sg_i >= %s_Count()) return;\n", T);
    sg_str_appendf(&s, "    SgCompBuf_%s sg_b = %s_Buf();\n    uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n", T, T);
    switch (ev) {
    case COMP_EV_START:
        sg_str_append(&s, "    if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_STARTED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) return;\n");
        break;
    case COMP_EV_DESTROY:
        sg_str_append(&s, "    if ((sg_f & SG_COMP_DESTROY) == 0u) return;\n");
        break;
    default:
        sg_str_append(&s, "    if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) return;\n");
        if (f->has_event[COMP_EV_START]) sg_str_append(&s, "    if ((sg_f & SG_COMP_STARTED) == 0u) return;\n");
        break;
    }
    emit_load(&s, f, self, (uint32_t)ev);
    if (ev == COMP_EV_PHYSICS)
        sg_str_append(&s,
            "    _sgStepBody = _sgBody();   /* (the implicit Body; a field may shadow the name) */\n"
            "    if (_sgStepBody == SG_NONE) return;\n"
            "    sgStepDelta = sg_sp.h;\n");
    /* a CPU / mixed component: the transform its CPU side set this tick (frame) goes to the scene instance first */
    if (f->cpu && (ev == COMP_EV_FIXED || ev == COMP_EV_UPDATE)) sg_str_append(&s, "    sgCpuApply();\n");
    sg_str_appendf(&s, "    %s();\n", comp_event_names[ev]);
    emit_store(&s, f, ev);
    sg_str_append(&s, "}\n");
    return sg_str_take(&s);
}

/* ---- [Kernel] functions: one compute program per kernel, dispatched (ceil(Threads / Local), instances, 1). A workgroup
   belongs to one instance (gl_WorkGroupID.y), so its early returns are uniform: groups of dead, disabled or not yet
   started instances, and groups wholly past the live thread count (Count field), return before the call. Without
   barriers in the file each thread past the count returns too; with them every thread of a started group runs (the
   kernel checks id < sgKernelCount itself). Fields and [Buffer]s read and write this instance's storage directly
   (several threads writing one field race: the author's business, as in HLSL / GLSL); the transform is read only. */

#define COMP_SEND_EVENT_BODY   9u   /* sends from OnPhysicsBody; seq = body slot << 4 */

static void emit_live_check(sg_str* s, const comp_file* f)
{
    sg_str_append(s, "    if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) return;\n");
    if (f->has_event[COMP_EV_START]) sg_str_append(s, "    if ((sg_f & SG_COMP_STARTED) == 0u) return;\n");
}

char* comp_kernel_code(const comp_file* f, uint32_t self, uint32_t mi)
{
    const char* T = f->name;
    const comp_method* m = &f->methods[mi];
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated kernel %s)\"\n", T, m->name);
    sg_str_append(&s, "void mainCompute(uvec3 sg_gid)\n{\n    uint sg_i = gl_WorkGroupID.y;\n");
    sg_str_appendf(&s, "    if (sg_i >= %s_Count()) return;\n", T);
    sg_str_appendf(&s, "    SgCompBuf_%s sg_b = %s_Buf();\n    uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n", T, T);
    emit_live_check(&s, f);
    emit_load(&s, f, self, COMP_SEND_EVENT_KERNEL);
    sg_str_append(&s, "    _sgSendSeq = sg_gid.x << 4;\n");
    const comp_field* cf = m->count_field >= 0 ? &f->fields[m->count_field] : NULL;
    /* AfterOpaque without Threads: one thread per pixel of the view; the groups fold into z past 65535 */
    bool per_pixel = m->stage == COMP_STAGE_AFTER_OPAQUE && m->threads == 0;
    char limit[64];
    if (per_pixel) snprintf(limit, sizeof limit, "(uint(sg_frame.viewport.x) * uint(sg_frame.viewport.y))");
    else snprintf(limit, sizeof limit, "%uu", m->threads);
    if (!cf) sg_str_appendf(&s, "    uint sg_n = %s;\n", limit);
    else if (cf->type->base == COMP_INT) sg_str_appendf(&s, "    uint sg_n = min(uint(max(%s, 0)), %s);\n", cf->name, limit);
    else sg_str_appendf(&s, "    uint sg_n = min(%s, %s);\n", cf->name, limit);
    if (per_pixel) sg_str_append(&s, "    uint sg_group = gl_WorkGroupID.z * gl_NumWorkGroups.x + gl_WorkGroupID.x;\n");
    else sg_str_append(&s, "    uint sg_group = gl_WorkGroupID.x;\n");
    sg_str_appendf(&s,
        "    uint sg_tid = sg_group * %uu + gl_LocalInvocationIndex;\n"
        "    sgKernelCount = sg_n;\n"
        "    sgGroupSize = %uu;\n"
        "    if (sg_group * %uu >= sg_n) return;\n", m->local, m->local, m->local);
    if (!f->uses_barrier) sg_str_append(&s, "    if (sg_tid >= sg_n) return;\n");
    if (m->takes_id) sg_str_appendf(&s, "    %s(sg_tid);\n", m->name);
    else sg_str_appendf(&s, "    %s();\n", m->name);
    sg_str_append(&s, "}\n");
    return sg_str_take(&s);
}

/* A fresh reduction immediately before each Count-limited dispatch observes lifecycle and preceding kernel writes.
   Only all-zero work is elided: active dispatch dimensions stay fixed, preserving Kernel.GroupCount and raw GLSL
   gl_NumWorkGroups as well as gl_WorkGroupID.y instance mapping. The original entry point still applies each
   instance's own count and uniform early returns, including kernels with workgroup barriers. */
char* comp_kernel_args_code(void)
{
    static const char code[] =
        "#extension GL_EXT_buffer_reference : require\n"
        "#extension GL_EXT_buffer_reference_uvec2 : require\n"
        "layout(push_constant) uniform SgKernelArgsPush {\n"
        "    uvec2 instances; uvec2 counts; uvec2 args;\n"
        "    uint instanceStride; uint countStride; uint countOffset; uint count;\n"
        "    uint threads; uint localSize; uint requiredFlags; uint signedCount;\n"
        "} sg_ka;\n"
        "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgKernelWords { uint words[]; };\n"
        "shared uint sg_count_max[64];\n"
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    uint lane = gl_LocalInvocationIndex;\n"
        "    SgKernelWords instances = SgKernelWords(sg_ka.instances);\n"
        "    SgKernelWords counts = SgKernelWords(sg_ka.counts);\n"
        "    uint largest = 0u;\n"
        "    for (uint i = lane; i < sg_ka.count; i += 64u) {\n"
        "        uint flags = instances.words[i * sg_ka.instanceStride + 2u];\n"
        "        if ((flags & (sg_ka.requiredFlags | 8u)) != sg_ka.requiredFlags) continue;\n"
        "        uint n = counts.words[i * sg_ka.countStride + sg_ka.countOffset];\n"
        "        if (sg_ka.signedCount != 0u) n = uint(max(int(n), 0));\n"
        "        largest = max(largest, min(n, sg_ka.threads));\n"
        "    }\n"
        "    sg_count_max[lane] = largest;\n"
        "    barrier();\n"
        "    for (uint step = 32u; step > 0u; step >>= 1u) {\n"
        "        if (lane < step) sg_count_max[lane] = max(sg_count_max[lane], sg_count_max[lane + step]);\n"
        "        barrier();\n"
        "    }\n"
        "    if (lane == 0u) {\n"
        "        /* the dispatch covers the largest live count (every Count is a thread count), never the whole Threads: the\n"
        "           idle tail of every kernel whose instances use a fraction of their capacity cost milliseconds a frame */\n"
        "        uint n = min(sg_count_max[0], sg_ka.threads);\n"
        "        SgKernelWords args = SgKernelWords(sg_ka.args);\n"
        "        args.words[0] = n / sg_ka.localSize + uint(n % sg_ka.localSize != 0u);\n"
        "        args.words[1] = sg_ka.count; args.words[2] = 1u; args.words[3] = 0u;\n"
        "    }\n"
        "}\n";
    char* result = malloc(sizeof code);
    if (result) memcpy(result, code, sizeof code);
    return result;
}

/* ---- OnPhysicsBody: in the physics substep hook (after the type's OnPhysicsStep), one thread per (body slot, instance):
   a workgroup belongs to one instance, so PhysicsBodyBounds (if any, read-only on fields) is evaluated uniformly first:
   false skips the instance's whole dispatch row. Then free / static / kinematic slots and bodies outside the box return,
   and the hook runs with the body's slot: it writes that body only (no two threads of an instance share one; two
   instances whose boxes overlap both see a body inside both, the author's business). */
char* comp_body_code(const comp_file* f, uint32_t self)
{
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated OnPhysicsBody)\"\n", T);
    sg_str_append(&s, "void mainCompute(uvec3 sg_gid)\n{\n    uint sg_i = gl_WorkGroupID.y;\n");
    sg_str_appendf(&s, "    if (sg_i >= %s_Count()) return;\n", T);
    sg_str_appendf(&s, "    SgCompBuf_%s sg_b = %s_Buf();\n    uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n", T, T);
    emit_live_check(&s, f);
    emit_load(&s, f, self, COMP_SEND_EVENT_BODY);
    sg_str_append(&s,
        "    sgStepDelta = sg_sp.h;\n"
        "    _sgStepBody = _sgBody();   /* PhysicsStep.Velocity...: this GameObject's own body, as in OnPhysicsStep */\n");
    if (f->has_body_bounds) sg_str_append(&s, "    vec3 sg_lo, sg_hi;\n    if (!PhysicsBodyBounds(sg_lo, sg_hi)) return;\n");
    sg_str_append(&s,
        "    if (sg_gid.x >= sgStepAllBodyCount()) return;   /* thread t = live slot t, then the ragdoll pool's parts */\n"
        "    uint sg_body = sgStepAllBody(sg_gid.x);\n"
        "    if (sgStepBodyType(sg_body) != 2) return;\n");
    if (f->has_body_bounds) sg_str_append(&s,
        "    vec3 sg_p = sgStepBodyPosition(sg_body);\n"
        "    float sg_r = sgStepBodyRadius(sg_body);\n"
        "    if (any(lessThan(sg_p + sg_r, sg_lo)) || any(greaterThan(sg_p - sg_r, sg_hi))) return;\n");
    sg_str_append(&s,
        "    _sgSendSeq = sg_body << 4;\n"
        "    OnPhysicsBody(sg_body);\n"
        "}\n");
    return sg_str_take(&s);
}

/* ---- the draw gate: before rendering (per frame, play mode), one thread per instance of a type with screen or traced
   draws sets the type's gate words when the instance is alive, enabled and its ShouldDraw() (if any) says so. The args
   program then writes the indirect draw arguments of the passes (comp_module.c "draw gate"). */
char* comp_gate_code(const comp_file* f, uint32_t self)
{
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated draw gate)\"\n", T);
    sg_str_append(&s,
        "layout(push_constant) uniform SgGatePush { uvec2 gate; uint screen; uint traced; } sg_gp;\n"
        "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgGateWords { uint d[]; };\n"
        "void mainCompute(uvec3 sg_gid)\n{\n    uint sg_i = sg_gid.x;\n");
    sg_str_appendf(&s, "    if (sg_i >= %s_Count()) return;\n", T);
    sg_str_appendf(&s, "    SgCompBuf_%s sg_b = %s_Buf();\n    uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n", T, T);
    sg_str_append(&s, "    if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) return;\n");
    emit_load(&s, f, self, 2u);
    if (f->has_should_draw) sg_str_append(&s, "    if (!ShouldDraw()) return;\n");
    sg_str_append(&s,
        "    SgGateWords sg_w = SgGateWords(sg_gp.gate);\n"
        "    if (sg_gp.screen != SG_NONE) atomicOr(sg_w.d[sg_gp.screen], 1u);\n"
        "    if (sg_gp.traced != SG_NONE) atomicOr(sg_w.d[sg_gp.traced], 1u);\n"
        "}\n");
    return sg_str_take(&s);
}

/* gate buffer (uints): [0, 64) screen types' words, [64, 128) traced types' words, then the draw records (vertexCount 3,
   instanceCount, 0, 0): per screen type k at 128 + 8k the pass into the second image (reading the view's HDR image)
   and at +4 the pass back into the HDR image, drawn by the parity of the active types before it; at 640 the final copy
   back into the HDR image (an odd number of active passes); per traced type k at 644 + 4k its level-0 pass */
char* comp_gate_args_code(void)
{
    static const char code[] =
        "layout(push_constant) uniform SgGateArgsPush { uvec2 gate; uint screens; uint traced; } sg_ga;\n"
        "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgGateBuf { uint d[]; };\n"
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    if (sg_gid.x != 0u) return;\n"
        "    SgGateBuf g = SgGateBuf(sg_ga.gate);\n"
        "    uint par = 0u;\n"
        "    for (uint k = 0u; k < sg_ga.screens && k < 64u; k++) {\n"
        "        bool on = g.d[k] != 0u;\n"
        "        uint a = 128u + k * 8u;\n"
        "        g.d[a] = 3u; g.d[a + 1u] = (on && par == 0u) ? 1u : 0u; g.d[a + 2u] = 0u; g.d[a + 3u] = 0u;\n"
        "        g.d[a + 4u] = 3u; g.d[a + 5u] = (on && par == 1u) ? 1u : 0u; g.d[a + 6u] = 0u; g.d[a + 7u] = 0u;\n"
        "        if (on) par ^= 1u;\n"
        "    }\n"
        "    g.d[640u] = 3u; g.d[641u] = par; g.d[642u] = 0u; g.d[643u] = 0u;\n"
        "    for (uint k = 0u; k < sg_ga.traced && k < 64u; k++) {\n"
        "        uint a = 644u + k * 4u;\n"
        "        g.d[a] = 3u; g.d[a + 1u] = g.d[64u + k] != 0u ? 1u : 0u; g.d[a + 2u] = 0u; g.d[a + 3u] = 0u;\n"
        "    }\n"
        "}\n";
    char* r = malloc(sizeof code);
    if (r) memcpy(r, code, sizeof code);
    return r;
}

/* ---- trace bounds (comp.h): one workgroup of 64 per (instance, part) evaluates TraceBounds (every lane the same),
   projects the box with this render's camera and ORs its pixel rect's tiles into the type's mask, the lanes sharing the
   words. Conservative: the hull of the box clipped to the space in front of the eye, a pixel of margin on each side. */
char* comp_trace_bounds_code(const comp_file* f, uint32_t self)
{
    const char* T = f->name;
    uint32_t parts = f->trace_parts ? COMP_TRACE_PARTS : 1u;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated trace bounds)\"\n", T);
    sg_str_append(&s,
        "layout(push_constant) uniform SgTraceBoundsPush { uvec2 words; uint slot; uint flags; } sg_tb;\n"
        "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgTraceWords { uint d[]; };\n"
        "void _sgTraceRect(vec3 sg_lo, vec3 sg_hi)\n{\n"
        "    vec2 sg_vp = sg_frame.viewport.xy;\n"
        "    mat4 sg_P = sg_frame.proj;\n"
        "    bool sg_persp = abs(sg_P[2][3]) > 0.5;\n"
        "    vec2 sg_mn = vec2(1e30), sg_mx = vec2(-1e30);\n"
        "    bool sg_full = false;\n"
        "    vec4 sg_C[8];\n"
        "    uint sg_front = 0u;\n"
        "    for (uint sg_k = 0u; sg_k < 8u; sg_k++) {\n"
        "        vec3 sg_c = vec3((sg_k & 1u) != 0u ? sg_hi.x : sg_lo.x, (sg_k & 2u) != 0u ? sg_hi.y : sg_lo.y, (sg_k & 4u) != 0u ? sg_hi.z : sg_lo.z);\n"
        "        vec3 sg_p = sgFromSbox(sg_c);   /* internal metres; perspective: camera relative, like the passes' rays */\n"
        "        sg_C[sg_k] = sg_persp ? sg_P * vec4(mat3(sg_frame.view) * (sg_p - sg_frame.cameraPos.xyz), 1.0) : sg_frame.viewProj * vec4(sg_p, 1.0);\n"
        "        if (any(isnan(sg_C[sg_k])) || any(isinf(sg_C[sg_k]))) sg_full = true;\n"
        "        if (sg_C[sg_k].w > 1e-6) sg_front |= 1u << sg_k;\n"
        "    }\n"
        "    if (sg_front == 0u && !sg_full) return;   /* wholly behind the eye: camera rays (t > 0) never reach it */\n"
        "    /* the box clipped to the space in front of the eye: its corners there, and where its edges cross w = 1e-6 */\n"
        "    for (uint sg_k = 0u; sg_k < 8u && !sg_full; sg_k++) {\n"
        "        if ((sg_front & (1u << sg_k)) != 0u) { vec2 sg_q = sg_C[sg_k].xy / sg_C[sg_k].w; sg_mn = min(sg_mn, sg_q); sg_mx = max(sg_mx, sg_q); }\n"
        "        for (uint sg_e = 1u; sg_e < 8u; sg_e <<= 1u) {\n"
        "            uint sg_j = sg_k | sg_e;\n"
        "            if (sg_j == sg_k || ((sg_front >> sg_k) & 1u) == ((sg_front >> sg_j) & 1u)) continue;\n"
        "            vec4 sg_x = mix(sg_C[sg_k], sg_C[sg_j], (1e-6 - sg_C[sg_k].w) / (sg_C[sg_j].w - sg_C[sg_k].w));\n"
        "            vec2 sg_q = sg_x.xy / 1e-6;\n"
        "            sg_mn = min(sg_mn, sg_q); sg_mx = max(sg_mx, sg_q);\n"
        "        }\n"
        "    }\n"
        "    if (any(isnan(sg_mn)) || any(isnan(sg_mx))) sg_full = true;\n"
        "    sg_mn = (clamp(sg_mn, vec2(-1e6), vec2(1e6)) * 0.5 + 0.5) * sg_vp;   /* gl_FragCoord units */\n"
        "    sg_mx = (clamp(sg_mx, vec2(-1e6), vec2(1e6)) * 0.5 + 0.5) * sg_vp;\n"
        "    uvec4 sg_r = uvec4(0u, 0u, uvec2(sg_vp));\n"
        "    if (!sg_full) {\n"
        "        if (sg_mx.x < -1.0 || sg_mx.y < -1.0 || sg_mn.x > sg_vp.x + 1.0 || sg_mn.y > sg_vp.y + 1.0) return;   /* off screen */\n"
        "        vec2 sg_a = clamp(floor(sg_mn) - 1.0, vec2(0.0), sg_vp), sg_b = clamp(ceil(sg_mx) + 1.0, vec2(0.0), sg_vp);\n"
        "        sg_r = uvec4(uvec2(sg_a), uvec2(sg_b));\n"
        "        if (sg_r.x >= sg_r.z || sg_r.y >= sg_r.w) return;\n"
        "    }\n"
        "    /* tiles [t.x, t.z] x [t.y, t.w]; mask words: R per tile row */\n"
        "    uvec4 sg_t = uvec4(sg_r.xy >> 4u, (sg_r.zw - 1u) >> 4u);\n"
        "    uint sg_R = (((uint(sg_vp.x) + 15u) >> 4u) + 31u) >> 5u, sg_rows = (uint(sg_vp.y) + 15u) >> 4u;\n"
        "    uint sg_c0 = sg_t.x >> 5u, sg_cols = (sg_t.z >> 5u) - sg_c0 + 1u, sg_n = sg_cols * (sg_t.w - sg_t.y + 1u);\n"
        "    SgTraceWords sg_w = SgTraceWords(sg_tb.words);\n"
        "    for (uint sg_i = gl_LocalInvocationID.x; sg_i < sg_n; sg_i += 64u) {\n"
        "        uint sg_row = sg_t.y + sg_i / sg_cols, sg_col = sg_c0 + sg_i % sg_cols;\n"
        "        int sg_l0 = max(int(sg_t.x), int(sg_col * 32u)) - int(sg_col * 32u), sg_h0 = min(int(sg_t.z), int(sg_col * 32u) + 31) - int(sg_col * 32u);\n"
        "        uint sg_span = uint(sg_h0 - sg_l0 + 1);\n"
        "        atomicOr(sg_w.d[sg_tb.slot * sg_R * sg_rows + sg_row * sg_R + sg_col], (sg_span >= 32u ? 0xFFFFFFFFu : ((1u << sg_span) - 1u)) << uint(sg_l0));\n"
        "    }\n"
        "}\n");
    /* workgroup g = (instance, part): uniform control flow, every lane the same box */
    sg_str_appendf(&s,
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    uint sg_i = gl_WorkGroupID.x / %uu, sg_part = gl_WorkGroupID.x %% %uu;\n", parts, parts);
    sg_str_appendf(&s, "    if (sg_i >= %s_Count()) return;\n", T);
    sg_str_appendf(&s, "    SgCompBuf_%s sg_b = %s_Buf();\n    uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n", T, T);
    /* the passes draw every alive, enabled instance (started or not, whatever ShouldDraw says) */
    sg_str_append(&s, "    if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) return;\n");
    emit_load(&s, f, self, 2u);
    sg_str_append(&s,
        "    sgViewUnrolled = (sg_tb.flags & 1u) != 0u;\n"
        "    sgPixelAngle = 2.0 / (abs(sg_frame.proj[1][1]) * sg_frame.viewport.y);\n"
        "    sgRayLevel = 0;\n"
        "    sgCanContinue = false;\n"
        "    vec3 sg_lo = vec3(0.0), sg_hi = vec3(0.0);\n");
    if (f->trace_parts) sg_str_append(&s, "    if (!TraceBounds(int(sg_part), sg_lo, sg_hi)) return;\n");
    else sg_str_append(&s, "    if (!TraceBounds(sg_lo, sg_hi)) return;\n");
    sg_str_append(&s, "    if ((sg_tb.flags & 2u) == 0u) _sgTraceRect(sg_lo, sg_hi);   /* 2: SGPU_TRACE_BOUNDS=empty (measuring) */\n}\n");
    return sg_str_take(&s);
}

/* one thread per 16 x 16 tile: the tile word from the masks and the draw gate, and each slot's rect of the tiles its pass
   covers (comp.h); thread 0 also stores the view's size for the passes' vertex program */
char* comp_trace_tiles_code(void)
{
    sg_str s = { 0 };
    sg_str_appendf(&s,
        "#extension GL_KHR_shader_subgroup_basic : require\n"
        "#extension GL_KHR_shader_subgroup_vote : require\n"
        "#extension GL_KHR_shader_subgroup_arithmetic : require\n"
        "layout(push_constant) uniform SgTraceTilesPush { uvec2 words; uvec2 gate; uint n; uint size; } sg_tt;\n"
        "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgTraceWords { uint d[]; };\n"
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    uint sg_tx = ((sg_tt.size & 0xFFFFu) + 15u) >> 4u, sg_ty = ((sg_tt.size >> 16u) + 15u) >> 4u;\n"
        "    uint sg_tile = sg_gid.x;\n"
        "    bool sg_in = sg_tile < sg_tx * sg_ty;\n"
        "    uint sg_x = sg_tile %% sg_tx, sg_y = sg_tile / sg_tx, sg_R = (sg_tx + 31u) >> 5u;\n"
        "    SgTraceWords sg_w = SgTraceWords(sg_tt.words);\n"
        "    if (sg_tile == 0u) sg_w.d[0] = sg_tt.size;\n"
        "    uint sg_m = %uu + sg_y * sg_R + (sg_x >> 5u), sg_draw = 0u, sg_lead = 0xFFu;\n"
        "    for (uint sg_k = 0u; sg_k < sg_tt.n && sg_in; sg_k++)\n"
        "        /* it runs (the first type always, the others while the draw gate, if on, has their word set) and its tile is set */\n"
        "        if ((sg_k == 0u || sg_tt.gate == uvec2(0u) || SgTraceWords(sg_tt.gate).d[64u + sg_k] != 0u) &&\n"
        "            ((sg_w.d[sg_m + sg_k * sg_R * sg_ty] >> (sg_x & 31u)) & 1u) != 0u) {\n"
        "            sg_draw |= 1u << sg_k;\n"
        "            sg_lead = min(sg_lead, sg_k);\n"
        "        }\n"
        "    /* nobody draws here: the list's first type starts the accumulators */\n"
        "    if (sg_lead == 0xFFu) sg_lead = 0u;\n"
        "    if (sg_in) sg_w.d[%uu + 64u * sg_R * sg_ty + sg_tile] = sg_draw | (sg_lead << 24u);\n"
        "    /* the tiles each slot's pass runs on (it starts the accumulators, or draws after the type that does): their rect,\n"
        "       reduced over the subgroup, max(~x0), max(~y0), max(x1 + 1), max(y1 + 1) */\n"
        "    for (uint sg_k = 0u; sg_k < sg_tt.n; sg_k++) {\n"
        "        bool sg_on = sg_in && (sg_k == sg_lead || (sg_k > sg_lead && ((sg_draw >> sg_k) & 1u) != 0u));\n"
        "        if (!subgroupAny(sg_on)) continue;\n"
        "        uint sg_x0 = subgroupMax(sg_on ? ~sg_x : 0u), sg_y0 = subgroupMax(sg_on ? ~sg_y : 0u);\n"
        "        uint sg_x1 = subgroupMax(sg_on ? sg_x + 1u : 0u), sg_y1 = subgroupMax(sg_on ? sg_y + 1u : 0u);\n"
        "        if (subgroupElect()) {\n"
        "            uint sg_r = %uu + sg_k * 4u;\n"
        "            atomicMax(sg_w.d[sg_r], sg_x0); atomicMax(sg_w.d[sg_r + 1u], sg_y0);\n"
        "            atomicMax(sg_w.d[sg_r + 2u], sg_x1); atomicMax(sg_w.d[sg_r + 3u], sg_y1);\n"
        "        }\n"
        "    }\n"
        "}\n",
        COMP_TRACE_MASKS, COMP_TRACE_MASKS, COMP_TRACE_RECTS);
    return sg_str_take(&s);
}

/* The camera level pass's vertex program of a type with trace bounds on: push pad != 0 at level 0 draws six vertices,
   the rect of the tiles its pass runs on (two triangles); otherwise the fullscreen triangle (vertices 0..2). */
char* comp_trace_vertex_code(void)
{
    sg_str s = { 0 };
    sg_str_appendf(&s,
        "#version 450\n"
        "#extension GL_EXT_buffer_reference : require\n"
        "#extension GL_EXT_buffer_reference_uvec2 : require\n"
        "layout(push_constant) uniform SgRenderPush { uvec2 acc; uint mode; uint pad; uvec2 args; } sg_rp;\n"
        "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgArgs { uint v[]; };\n"
        "void main()\n{\n"
        "    uint i = uint(gl_VertexIndex);\n"
        "    if (sg_rp.pad == 0u || (sg_rp.mode & 3u) != 0u) {\n"
        "        gl_Position = i < 3u ? vec4(vec2((i << 1u) & 2u, i & 2u) * 2.0 - 1.0, 0.0, 1.0) : vec4(2.0, 2.0, 0.0, 1.0);\n"
        "        return;\n"
        "    }\n"
        "    SgArgs a = SgArgs(sg_rp.args);\n"
        "    uint size = a.v[%uu];\n"
        "    vec2 wh = vec2(size & 0xFFFFu, size >> 16u);\n"
        "    uint r = %uu + (sg_rp.pad - 1u) * 4u;\n"
        "    uvec2 lo = uvec2(~a.v[r], ~a.v[r + 1u]), hi = uvec2(a.v[r + 2u], a.v[r + 3u]);\n"
        "    if (lo.x >= hi.x || lo.y >= hi.y) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); return; }   /* runs nowhere */\n"
        "    const uvec2 corner[6] = uvec2[6](uvec2(0, 0), uvec2(1, 0), uvec2(0, 1), uvec2(1, 0), uvec2(1, 1), uvec2(0, 1));\n"
        "    uvec2 c = corner[min(i, 5u)];\n"
        "    vec2 p = min(vec2(mix(lo, hi, bvec2(c)) * 16u), wh) / wh;\n"
        "    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);\n"
        "}\n",
        COMP_TRACE_BASE, COMP_TRACE_BASE + COMP_TRACE_RECTS);
    return sg_str_take(&s);
}

/* ---- messages: the per-type apply program (one thread per instance of the type) */

#define COMP_SEND_EVENT_MESSAGE 4u   /* sends made inside a message body (sgpu_components.glsl _sgSendEvent) */

char* comp_message_code(const comp_file* f, uint32_t self)
{
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated messages)\"\n", T);
    /* record j of the applied inbox (j < capacity) or of the net records (j - capacity) */
    sg_str_append(&s,
        "uint sgMsgW(uint j, uint k)\n{\n"
        "    uvec4 g = sg_comp_table[1];\n"
        "    if (j < g.z) return SgCompMsgBuf(g.xy).w[j * SG_MSG_WORDS + k];\n"
        "    return SgCompMsgBuf(sg_comp_table[3].xy).w[(j - g.z) * SG_MSG_WORDS + k];\n"
        "}\n"
        "uint sgMsgNext(uint j) { uvec4 g = sg_comp_table[1]; return SgCompMsgBuf(g.xy).w[g.z * SG_MSG_WORDS + j]; }\n"
        /* (w2, w3, w4, j) lexicographic */
        "bool sgMsgLess(uvec4 a, uvec4 b)\n{\n"
        "    if (a.x != b.x) return a.x < b.x;\n"
        "    if (a.y != b.y) return a.y < b.y;\n"
        "    if (a.z != b.z) return a.z < b.z;\n"
        "    return a.w < b.w;\n"
        "}\n");
    sg_str_append(&s, "void sgMsgApply(uint sg_m, uint sg_a[11])\n{\n");
    for (uint32_t k = 0; k < f->method_count; k++) {
        const comp_method* m = &f->methods[k];
        if (m->kind != COMP_METHOD_MESSAGE && m->kind != COMP_METHOD_RPC) continue;
        sg_str_appendf(&s, "    if (sg_m == %uu) { %s(", m->id, m->name);
        for (uint32_t q = 0; q < m->param_count; q++) {
            if (q) sg_str_append(&s, ", ");
            unpack_param(&s, &m->params[q]);
        }
        sg_str_append(&s, "); return; }\n");
    }
    sg_str_append(&s, "}\n");
    sg_str_append(&s,
        "uvec4 sgMsgKey(uint j) { return uvec4(sgMsgW(j, 2u), sgMsgW(j, 3u), sgMsgW(j, 4u), j); }\n"
        "void sgMsgRun(uint j)\n{\n"
        "    uint sg_a[11];\n"
        "    for (uint k = 0u; k < 11u; k++) sg_a[k] = sgMsgW(j, 5u + k);\n"
        "    sgMsgApply(sgMsgW(j, 0u) & 0xFFFFu, sg_a);\n"
        "}\n");
    sg_str_append(&s, "void mainCompute(uvec3 sg_gid)\n{\n");
    sg_str_appendf(&s, "    uint sg_i = sg_gid.x;\n    if (sg_i >= %s_Count()) return;\n", T);
    sg_str_appendf(&s,
        "    SgCompHeads sg_h = SgCompHeads(sg_comp_table[%uu].xy);\n"
        "    uint sg_head = sg_h.d[sg_i];\n"
        "    if (sg_head == SG_NONE) return;\n"
        "    sg_h.d[sg_i] = SG_NONE;   /* empty for the next tick */\n", tab(f->type_id, 3));
    sg_str_appendf(&s, "    SgCompBuf_%s sg_b = %s_Buf();\n    uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n", T, T);
    sg_str_append(&s, "    if ((sg_f & (SG_COMP_ALIVE | SG_COMP_DESTROY)) != SG_COMP_ALIVE) return;\n");
    emit_load(&s, f, self, COMP_SEND_EVENT_MESSAGE);
    /* deterministic order whatever order the link pass built the list in. Short lists: repeatedly the smallest key above
       the last. Long ones: copied to scratch space after the next pointers (reserved with the inbox's scratch counter)
       and merge sorted there. */
    sg_str_append(&s,
        "    uint sg_k = 0u;\n"
        "    for (uint j = sg_head; j != SG_NONE && sg_k < 65536u; j = sgMsgNext(j)) sg_k++;\n"
        "    uvec4 sg_g = sg_comp_table[1];\n"
        "    SgCompMsgBuf sg_ib = SgCompMsgBuf(sg_g.xy);\n"
        "    uint sg_at = SG_NONE;\n"
        "    if (sg_k > 16u) {\n"
        "        sg_at = atomicAdd(sg_ib.pad, 2u * sg_k);\n"
        "        if (sg_at + 2u * sg_k > 4u * sg_g.z) sg_at = SG_NONE;   /* can't happen: lists hold at most 2 x capacity */\n"
        "    }\n"
        "    if (sg_at == SG_NONE) {\n"
        "        uvec4 sg_last = uvec4(0u);\n"
        "        bool sg_any = false;\n"
        "        for (uint sg_n = 0u; sg_n < sg_k; sg_n++) {\n"
        "            uint sg_best = SG_NONE;\n"
        "            uvec4 sg_bk = uvec4(0u);\n"
        "            for (uint j = sg_head; j != SG_NONE; j = sgMsgNext(j)) {\n"
        "                uvec4 k = sgMsgKey(j);\n"
        "                if (sg_any && !sgMsgLess(sg_last, k)) continue;\n"
        "                if (sg_best == SG_NONE || sgMsgLess(k, sg_bk)) { sg_best = j; sg_bk = k; }\n"
        "            }\n"
        "            if (sg_best == SG_NONE) break;\n"
        "            sgMsgRun(sg_best);\n"
        "            sg_last = sg_bk;\n"
        "            sg_any = true;\n"
        "        }\n"
        "    } else {\n"
        "        uint sg_src = sg_g.z * SG_MSG_WORDS + 2u * sg_g.z + sg_at, sg_dst = sg_src + sg_k;\n"
        "        uint sg_n = 0u;\n"
        "        for (uint j = sg_head; j != SG_NONE && sg_n < sg_k; j = sgMsgNext(j)) sg_ib.w[sg_src + sg_n++] = j;\n"
        "        for (uint sg_wd = 1u; sg_wd < sg_k; sg_wd *= 2u) {   /* bottom-up merge sort, ping-pong */\n"
        "            for (uint lo = 0u; lo < sg_k; lo += 2u * sg_wd) {\n"
        "                uint mid = min(lo + sg_wd, sg_k), hi = min(lo + 2u * sg_wd, sg_k), a = lo, b = mid;\n"
        "                for (uint o = lo; o < hi; o++) {\n"
        "                    uint x = a < mid ? sg_ib.w[sg_src + a] : SG_NONE, y = b < hi ? sg_ib.w[sg_src + b] : SG_NONE;\n"
        "                    bool takeA = y == SG_NONE || (x != SG_NONE && sgMsgLess(sgMsgKey(x), sgMsgKey(y)));\n"
        "                    sg_ib.w[sg_dst + o] = takeA ? x : y;\n"
        "                    if (takeA) a++; else b++;\n"
        "                }\n"
        "            }\n"
        "            uint t = sg_src; sg_src = sg_dst; sg_dst = t;\n"
        "        }\n"
        "        for (uint o = 0u; o < sg_k; o++) sgMsgRun(sg_ib.w[sg_src + o]);\n"
        "    }\n");
    emit_store(&s, f, -1);
    sg_str_append(&s, "}\n");
    return sg_str_take(&s);
}

/* The link program: one thread per record of the applied inbox and of the net records; each pushes itself onto its
   target instance's list (sg_comp_table[4+4t+3]). Records for unknown targets or types without messages are lost. */
char* comp_link_code(void)
{
    sg_str s = { 0 };
    sg_str_append(&s,
        "#line 1 \"components (generated message link)\"\n"
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    uint j = sg_gid.x;\n"
        "    uvec4 g = sg_comp_table[1];\n"
        "    if (g.z == 0u) return;\n"
        "    SgCompMsgBuf b = SgCompMsgBuf(g.xy);\n"
        "    uint w0, w1;\n"
        "    if (j < g.z) {\n"
        "        if (j >= min(b.count, g.z)) return;\n"
        "        w0 = b.w[j * SG_MSG_WORDS]; w1 = b.w[j * SG_MSG_WORDS + 1u];\n"
        "    } else {\n"
        "        uvec4 n = sg_comp_table[3];\n"
        "        if (j - g.z >= n.z) return;\n"
        "        SgCompMsgBuf r = SgCompMsgBuf(n.xy);\n"
        "        w0 = r.w[(j - g.z) * SG_MSG_WORDS]; w1 = r.w[(j - g.z) * SG_MSG_WORDS + 1u];\n"
        "    }\n"
        "    uint t = w0 >> 16;\n"
        "    uint inst = t < SG_COMP_TYPE_COUNT ? sgCompFind(t, w1) : SG_NONE;\n"
        "    uvec2 ha = t < SG_COMP_TYPE_COUNT ? sg_comp_table[SG_COMP_TABLE_BASE + 4u * t + 3u].xy : uvec2(0u);\n"
        "    if (inst == SG_NONE || (ha.x == 0u && ha.y == 0u)) { atomicAdd(b.lost, 1u); return; }\n"
        "    b.w[g.z * SG_MSG_WORDS + j] = atomicExchange(SgCompHeads(ha).d[inst], j);\n"
        "}\n");
    return sg_str_take(&s);
}

/* The collide program (comp_module.c "collisions"): one thread per contact record and per stop record of the last
   physics step (physics_layout.h "contact events", buffer address in the push constants). A record that started this
   step sends _sgCollisionStart to each side's GameObject, a stop record _sgCollisionStop, for every type with that
   callback whose instance is on the GameObject (T_Has). They are ordinary messages (sending event 7), applied with this
   tick's messages before OnFixedUpdate. Bodies without a GameObject (entity 0) receive nothing. */
char* comp_collide_code(comp_file* const* types, uint32_t count)
{
    sg_str s = { 0 };
    sg_str_append(&s,
        "#line 1 \"components (generated collisions)\"\n"
        "layout(push_constant) uniform SgCollidePush { uvec2 events; uint pad0; uint pad1; } sg_cp;\n"
        "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgCollideEv { uint w[]; };\n"
        "vec3 sgCollideVec(SgCollideEv e, uint o) { return vec3(uintBitsToFloat(e.w[o]), uintBitsToFloat(e.w[o + 1u]), uintBitsToFloat(e.w[o + 2u])); }\n"
        "void sgCollideSend(bool start, uint self, uint selfBody, uint other, uint otherBody, vec3 p, vec3 n, float speed, float impulse)\n{\n");
    for (uint32_t t = 0; t < count; t++) {
        const comp_file* f = types[t];
        if (f->has_collision[0])
            sg_str_appendf(&s, "    if (start && %s_Has(self)) %s_Send__sgCollisionStart(self, other, selfBody, otherBody, p, n, speed, impulse);\n", f->name, f->name);
        if (f->has_collision[1])
            sg_str_appendf(&s, "    if (!start && %s_Has(self)) %s_Send__sgCollisionStop(self, other, selfBody, otherBody);\n", f->name, f->name);
    }
    sg_str_append(&s,
        "}\n"
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    SgCollideEv e = SgCollideEv(sg_cp.events);\n"
        "    uint j = sg_gid.x;\n"
        "    uint nc = min(e.w[0], e.w[4]), ns = min(e.w[1], e.w[5]);   /* EVH_CONTACTS / CONTACT_CAP, EVH_STOPS / STOP_CAP */\n"
        "    _sgSendEvent = 7u; _sgSendType = 0xFFEu; _sgSendInst = j; _sgSendSeq = 0u; _sgSendOwner = -1;\n"
        "    if (j < nc) {\n"
        "        uint o = e.w[9] + j * 16u;\n"
        "        if ((e.w[o + 12u] & 1u) == 0u) return;   /* SGP_EV_STARTED */\n"
        "        uint lo = e.w[o], hi = e.w[o + 1u], elo = e.w[o + 2u], ehi = e.w[o + 3u];\n"
        "        vec3 pw = sgCollideVec(e, o + 4u), nw = sgCollideVec(e, o + 7u);\n"
        "        vec3 p = vec3(-pw.z, -pw.x, pw.y) / 0.0254, n = vec3(-nw.z, -nw.x, nw.y);   /* s&box space */\n"
        "        float speed = uintBitsToFloat(e.w[o + 10u]) / 0.0254, impulse = uintBitsToFloat(e.w[o + 11u]) / 0.0254;\n"
        "        if (elo != 0u) sgCollideSend(true, elo, lo, ehi, hi, p, n, speed, impulse);\n"
        "        if (ehi != 0u) sgCollideSend(true, ehi, hi, elo, lo, p, -n, speed, impulse);\n"
        "    } else if (j - nc < ns) {\n"
        "        uint r = e.w[10] + (j - nc) * 4u;\n"
        "        uint lo = e.w[r], hi = e.w[r + 1u], elo = e.w[r + 2u], ehi = e.w[r + 3u];\n"
        "        if (elo != 0u) sgCollideSend(false, elo, lo, ehi, hi, vec3(0.0), vec3(0.0), 0.0, 0.0);\n"
        "        if (ehi != 0u) sgCollideSend(false, ehi, hi, elo, lo, vec3(0.0), vec3(0.0), 0.0, 0.0);\n"
        "    }\n"
        "}\n");
    return sg_str_take(&s);
}

/* ---- [Draw(Field)] mesh hooks (comp_module.c "mesh draws", scene.h "custom mesh draws") */

/* one thread per instance: claims[slot of the drawn mesh] = variant << 24 | instance */
char* comp_claim_code(const comp_file* f, uint32_t self, int target_field)
{
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_appendf(&s, "#line 1 \"%s (generated draw claim)\"\n", T);
    sg_str_append(&s,
        "layout(push_constant) uniform SgClaimPush { uvec2 claims; uint variant; uint capacity; } sg_cp;\n"
        "layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgClaimBuf { uint d[]; };\n"
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    uint sg_i = sg_gid.x;\n");
    sg_str_appendf(&s, "    if (sg_i >= %s_Count()) return;\n    uint sg_f = %s_Buf()._sgD[sg_i]._sgFlags;\n", T, T);
    sg_str_append(&s, "    if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) return;\n");
    if (target_field >= 0)
        sg_str_appendf(&s,
            "    uint sg_e = %s_Get_%s(sg_i);\n"
            "#ifdef SGPU_SCENE_GLSL\n"
            "    uint sg_slot = sg_e == 0u ? SG_NONE : sgSceneFindEntity(sg_e);\n"
            "#else\n"
            "    uint sg_slot = SG_NONE;\n"
            "#endif\n", T, f->fields[target_field].name);
    else
        sg_str_appendf(&s, "    uint sg_slot = %s_Buf()._sgD[sg_i]._sgSlot;\n", T);
    sg_str_append(&s,
        "    if (sg_slot == SG_NONE || sg_slot >= sg_cp.capacity) return;\n"
        "    SgClaimBuf(sg_cp.claims).d[sg_slot] = (sg_cp.variant << 24) | sg_i;\n"
        "}\n");
    (void)self;
    return sg_str_take(&s);
}

/* the component instance's implicit members in a draw program (sg_i = instance) */
static void emit_draw_instance(sg_str* s, const char* T)
{
    sg_str_appendf(s, "    SgCompBuf_%s sg_b = %s_Buf();\n", T, T);
    sg_str_append(s,
        "    _sgIndex = sg_i;\n"
        "    _sgSlot = sg_b._sgD[sg_i]._sgSlot;\n"
        "    Enabled = true;\n"
        "    bool sg_has = _sgSlot != SG_NONE && _sgSlot < uint(sg_instances.length());\n"
		"    sgPixelAngle = 2.0 / (abs(sg_frame.proj[1][1]) * sg_frame.viewport.y);   /* same footprint in mesh vertex/pixel and traced draws */\n"
		"    sgViewUnrolled = (sg_frame.counts.w & 64u) != 0u;   /* SCENE_FLAG_UNROLLED, including mesh shadows */\n"
        "    Position = sg_has ? sgToSbox(sg_instances[_sgSlot].position.xyz) : vec3(0.0);\n"
        "    Rotation = sg_has ? sgQuatToSbox(sg_instances[_sgSlot].rotation) : vec4(0.0, 0.0, 0.0, 1.0);\n"
        "    Scale = sg_has ? sgScaleToSbox(sg_instances[_sgSlot].scale.xyz) : vec3(1.0);\n");
}

/* scan_idents over [from, to) as a graphics program compiles it (#ifdef SGPU_COMPUTE branches, such as the compute-side
   evaluation of a hoisted frame invariant, are skipped); true when one of the clock names appears */
static int scan_graphics(prune_set* ps, const char* from, const char* to)
{
    /* the motion run changes only iTime (#defined to _sgHookTime) and the instance: other clocks read the same */
    static const char* clock[] = { "iTime", "_sgHookTime" };
    static const char* instance[] = { "Position", "Rotation", "Scale" };   /* the implicit members (not .member) */
    int reads = 0;
    bool skip = false;
    int depth = 0;
    for (const char* line = from; line < to; ) {
        const char* e = memchr(line, '\n', (size_t)(to - line));
        const char* next = e ? e + 1 : to;
        const char* t = line;
        while (t < next && (*t == ' ' || *t == '\t')) t++;
        if (!skip && strncmp(t, "#ifdef SGPU_COMPUTE", 19) == 0) { skip = true; depth = 0; }
        else if (skip) {
            if (strncmp(t, "#if", 3) == 0) depth++;
            else if (strncmp(t, "#endif", 6) == 0) { if (depth) depth--; else skip = false; }
            else if (strncmp(t, "#else", 5) == 0 && !depth) skip = false;
        } else {
            bool count_used = false;
            scan_idents(ps, line, next, &count_used);
            for (const char* p = line; p < next; ) {
                if (p[0] == '/' && p + 1 < next && p[1] == '/') break;
                if (!ident_char(*p)) { p++; continue; }
                const char* s0 = p;
                while (p < next && ident_char(*p)) p++;
                size_t len = (size_t)(p - s0);
                bool member = s0 > line && s0[-1] == '.';
                for (size_t k = 0; k < sizeof clock / sizeof clock[0]; k++)
                    if (len == strlen(clock[k]) && memcmp(s0, clock[k], len) == 0) reads |= COMP_HOOK_CLOCK;
                for (size_t k = 0; k < sizeof instance / sizeof instance[0] && !member; k++)
                    if (len == strlen(instance[k]) && memcmp(s0, instance[k], len) == 0) reads |= COMP_HOOK_INSTANCE;
            }
        }
        line = next;
    }
    return reads;
}

/* The vertex hook's own use of its SgVertex parameter: anything but .vertexId / .uv (which the motion run keeps) reads
   the instance-transformed position or normal. */
static int hook_param_inputs(const prune_region* r)
{
    const char* sig = strstr(r->begin, "(SgVertex ");
    if (!sig || sig >= r->end) return COMP_HOOK_INSTANCE;
    const char* name = sig + 10;
    size_t len = 0;
    while (ident_char(name[len])) len++;
    if (!len) return COMP_HOOK_INSTANCE;
    for (const char* p = name + len; p < r->end; ) {
        if (!ident_char(*p)) { p++; continue; }
        const char* s0 = p;
        while (p < r->end && ident_char(*p)) p++;
        if ((size_t)(p - s0) != len || memcmp(s0, name, len) != 0 || (s0 > r->begin && s0[-1] == '.')) continue;
        if (strncmp(p, ".vertexId", 9) == 0 && !ident_char(p[9])) continue;
        if (strncmp(p, ".uv", 3) == 0 && !ident_char(p[3])) continue;
        return COMP_HOOK_INSTANCE;
    }
    return 0;
}

/* Which inputs of a vertex hook's motion-vector run differ from its current run: COMP_HOOK_CLOCK when the GPU# items it
   reaches (transitively, by name: prune_shared's conservative textual scan, as graphics programs compile) read iTime,
   COMP_HOOK_INSTANCE when they read the instance transform (Position / Rotation / Scale, or the vertex's position or
   normal). Anything unparseable reads both. */
int comp_hook_motion_inputs(const comp_file* f, int vm)
{
    static const char item_tag[] = "//@item ", items_end[] = "//@items-end";
    if (!f || !f->code || vm < 0 || (uint32_t)vm >= f->method_count || strstr(f->code, "##")) return COMP_HOOK_CLOCK | COMP_HOOK_INSTANCE;
    prune_set ps = { 0 };
    prune_region* open = NULL;
    bool ok = true;
    for (const char* p = f->code; *p && ok; ) {
        const char* e = strchr(p, '\n');
        const char* next = e ? e + 1 : p + strlen(p);
        bool tag = strncmp(p, item_tag, sizeof item_tag - 1) == 0, end = strncmp(p, items_end, sizeof items_end - 1) == 0;
        if (open && (tag || end)) { open->end = p; open = NULL; }
        if (tag) {
            const char* name = p + sizeof item_tag - 1;
            size_t len = 0;
            while (ident_char(name[len])) len++;
            ok = len > 0 && add_region(&ps, (prune_region){ name, len, p, NULL, true, false, false });
            if (ok) open = &ps.r[ps.n - 1];
        }
        p = next;
    }
    if (open) open->end = f->code + strlen(f->code);
    const char* hook = f->methods[vm].name;
    int root = ok && ps.n && index_items(&ps) ? find_item(&ps, hook, strlen(hook)) : -1;
    int reads = COMP_HOOK_CLOCK | COMP_HOOK_INSTANCE, found = 0;
    if (root >= 0) {
        found = hook_param_inputs(&ps.r[root]);
        ps.r[root].used = true;
        for (bool grew = true; grew; ) {
            grew = false;
            for (uint32_t i = 0; i < ps.n; i++) {
                prune_region* r = &ps.r[i];
                if (!r->used) { int first = find_region(&ps, true, r->name, r->name_len); if (first >= 0 && ps.r[first].used) r->used = true; }
                if (!r->used || r->scanned) continue;
                r->scanned = grew = true;
                const char* body = strchr(r->begin, '\n');
                found |= scan_graphics(&ps, body ? body : r->begin, r->end);
            }
        }
        reads = found;
    }
    free(ps.r);
    free(ps.hash);
    return reads;
}

/* A procedural grid tile's lattice point (scene_vg_gpu.h), from sg_code (tile code), sg_aux.y (edges), sg_T, sg_R and
   sg_l (template point): sets sg_uv, sg_sourceId, sg_p, sg_pp and sg_n. An edge whose neighbouring cut is k levels
   coarser snaps onto that lattice (nearest point; ties to the multiple of 2^(k+1), which the octahedral border mirror
   preserves), and the vertex then names the coarse lattice point: both sides evaluate the hook at bit-identical uv,
   level and index. The draw vertex program and the vertex-cache shade program share this text. */
#define COMP_GRID_SNAP \
    "            uint sg_lv = sg_code >> 28u;\n" \
    "            uvec2 sg_g = uvec2(sg_code & 0x3FFFu, (sg_code >> 14u) & 0x3FFFu) * sg_T + sg_l;\n" \
    "            uint sg_ku = sg_l.x == 0u ? sg_aux.y & 7u : sg_l.x == sg_T ? (sg_aux.y >> 3u) & 7u : 0u;\n" \
    "            uint sg_kv = sg_l.y == 0u ? (sg_aux.y >> 6u) & 7u : sg_l.y == sg_T ? (sg_aux.y >> 9u) & 7u : 0u;\n" \
    "            uint sg_k = max(sg_ku, sg_kv);\n" \
    "            if (sg_k > 0u) {\n" \
    "                uint sg_s = 1u << sg_k, sg_axis = sg_ku >= sg_kv ? 1u : 0u;\n" \
    "                uint sg_a = sg_g[sg_axis], sg_r = sg_a & (sg_s - 1u), sg_b = sg_a - sg_r;\n" \
    "                if (sg_r * 2u > sg_s || (sg_r * 2u == sg_s && ((sg_b >> sg_k) & 1u) != 0u)) sg_b += sg_s;\n" \
    "                if (sg_r != 0u) sg_g[sg_axis] = sg_b;\n" \
    "                sg_g >>= sg_k; sg_lv -= sg_k;\n" \
    "            }\n" \
    "            sg_uv = vec2(sg_g) / float((sg_R * sg_T) << sg_lv);\n" \
    "            sg_sourceId = (sg_lv << 28u) | (sg_g.y << 14u) | sg_g.x;\n" \
    "            sg_p = vec3(sg_uv.x * 2.0 - 1.0, 0.0, sg_uv.y * 2.0 - 1.0); sg_pp = sg_p; sg_n = vec3(0.0, 1.0, 0.0);\n"

char* comp_mesh_vertex_code(const comp_file* f, uint32_t self, int vm)
{
    (void)self;
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated draw vertex)\"\n", T);
    sg_str_append(&s,
        "layout(location = 0) out vec3 sg_vWorld;\n"
        "layout(location = 1) out vec3 sg_vNormal;\n"
        "layout(location = 2) out vec2 sg_vUV;\n"
        "layout(location = 3) flat out uvec4 sg_vIds;   /* instance slot, material, component instance */\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "layout(location = 4) out vec4 sg_vPrevClip;   /* where the previous render saw this vertex (motion vectors) */\n"
        "#endif\n"
        "invariant gl_Position;   /* the depth pre-pass and the draw pass rasterise bit-identical depths */\n"
        "void main()\n{\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "    _sgHookTime = _sgRealTime();\n"
        "#endif\n"
        "    uvec2 sg_di = SgDrawU2(sg_dp.drawinfo).d[gl_InstanceIndex];\n"
        "    uint sg_slot = sg_di.x;\n"
        "    uint sg_i = SgDrawU(sg_dp.claims).d[sg_slot] & 0xFFFFFFu;\n");
    emit_draw_instance(&s, T);
    sg_str_append(&s,
        "    SgInstance sg_inst = sg_instances[sg_slot];\n"
        "    uint sg_vi = uint(gl_VertexIndex);\n"
        "    SgDrawF sg_vb = SgDrawF(sg_dp.vertices);\n"
        "    uint sg_o = sg_vi * 8u;\n"
        "    vec3 sg_p = vec3(sg_vb.d[sg_o], sg_vb.d[sg_o + 1u], sg_vb.d[sg_o + 2u]);\n"
        "    vec3 sg_n = vec3(sg_vb.d[sg_o + 3u], sg_vb.d[sg_o + 4u], sg_vb.d[sg_o + 5u]);\n"
        "    vec2 sg_uv = vec2(sg_vb.d[sg_o + 6u], sg_vb.d[sg_o + 7u]);\n"
        "    vec3 sg_pp = sg_p;   /* G-buffer mode: the previous render's skinned position */\n"
        "    SgSkin sg_k = SgDrawSkin(sg_dp.skins).d[sg_slot];\n"
        "    if ((sg_k.flags & SG_SKIN_SKINNED) != 0u) {   /* as the scene's forward.vert */\n"
        "        uvec4 sv = SgDrawU4(sg_dp.skinverts).d[sg_vi];\n"
        "        uvec4 j = uvec4(sv.x & 0xFFFFu, sv.x >> 16, sv.y & 0xFFFFu, sv.y >> 16);\n"
        "        vec4 w = vec4(unpackUnorm2x16(sv.z), unpackUnorm2x16(sv.w));\n"
        "        j = min(j, uvec4(max(sg_k.jointCount, 1u) - 1u));\n"
        "        SgDrawM4 sm = SgDrawM4(sg_dp.skinmats);\n"
        "        mat4 m = sm.d[sg_k.palette + j.x] * w.x + sm.d[sg_k.palette + j.y] * w.y + sm.d[sg_k.palette + j.z] * w.z + sm.d[sg_k.palette + j.w] * w.w;\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "        if (any(notEqual(sg_frame.historyAddr.zw, uvec2(0u)))) {\n"
        "            SgDrawM4 pm = SgDrawM4(sg_frame.historyAddr.zw);\n"
        "            mat4 m0 = pm.d[sg_k.palette + j.x] * w.x + pm.d[sg_k.palette + j.y] * w.y + pm.d[sg_k.palette + j.z] * w.z + pm.d[sg_k.palette + j.w] * w.w;\n"
        "            sg_pp = (m0 * vec4(sg_pp, 1.0)).xyz;\n"
        "        } else sg_pp = (m * vec4(sg_pp, 1.0)).xyz;\n"
        "#endif\n"
        "        sg_p = (m * vec4(sg_p, 1.0)).xyz;\n"
        "        sg_n = mat3(m) * sg_n;\n"
        "    }\n"
        "    uint sg_sourceId = sg_inst.mesh < uint(sg_meshes.length()) ? sg_vi - uint(max(sg_meshes[sg_inst.mesh].vertexOffset, 0)) : sg_vi;\n"
        "    bool sg_cached = false; uint sg_co = 0u;   /* SG_VG_GRID_CACHED: this render's vertex cache holds the hook's result */\n"
        "    if (any(notEqual(sg_dp.drawaux, uvec2(0)))) {\n"
        "        uvec4 sg_aux = SgDrawU4(sg_dp.drawaux).d[gl_InstanceIndex];   /* z: a copied mesh's source-ID offset */\n"
        "        if (sg_aux.y != 0xffffffffu && (sg_aux.y & 0x80000000u) != 0u) {\n"
        /* Procedural grid tile (scene_vg_gpu.h). The template record holds the local lattice point, tile size and roots.
           A cached tile's aux.x is its vertex-cache slot (pool word; the header's first word is the tile code). */
        "            uint sg_T = uint(sg_p.z + 0.5), sg_R = uint(sg_n.x + 0.5);\n"
        "            uvec2 sg_l = uvec2(sg_p.xy + 0.5);\n"
        "            uint sg_code = sg_aux.x;\n"
        "            if ((sg_aux.y & 0x40000000u) != 0u) {\n"
        "                sg_code = SgDrawU(sg_dp.vertices).d[sg_aux.x]; sg_cached = true;\n"
        "                sg_co = sg_aux.x + 8u + (sg_l.y * (sg_T + 1u) + sg_l.x) * 8u;\n"
        "            }\n"
        COMP_GRID_SNAP
        "        } else sg_sourceId = sg_aux.z + (sg_aux.y == 0xffffffffu ? SgDrawU(sg_dp.sourceids).d[sg_vi] : SgDrawU(sg_dp.vertices).d[sg_aux.x + sg_vi - sg_aux.y]);\n"
        "    }\n"
        "    _sgV = SgVertex(sgToSbox(sgInstancePoint(sg_inst, sg_p)), normalize(sgDirToSbox(sgInstanceNormal(sg_inst, sg_n))), sg_uv, sg_sourceId);\n");
    if (vm >= 0) sg_str_appendf(&s,
        "    SgVertexOut sg_out;\n"
        "    if (sg_cached) sg_out = SgVertexOut(vec3(sg_vb.d[sg_co], sg_vb.d[sg_co + 1u], sg_vb.d[sg_co + 2u]),\n"
        "        vec3(sg_vb.d[sg_co + 3u], sg_vb.d[sg_co + 4u], sg_vb.d[sg_co + 5u]), vec2(sg_vb.d[sg_co + 6u], sg_vb.d[sg_co + 7u]));\n"
        "    else sg_out = %s(_sgV);\n", f->methods[vm].name);
    else sg_str_append(&s, "    SgVertexOut sg_out = SgVertexOut(_sgV.position, _sgV.normal, _sgV.uv);\n");
    /* motion vectors (G-buffer mode, camera passes): the hook again with the previous render's inputs: that render's
       drawn instance transform and skin matrices (per-view copies), its time (iTime - the time since it); fields are
       this render's (they don't keep history) */
    sg_str_append(&s,
        "#ifdef SG_COMP_GBUFFER\n"
        "    sg_vPrevClip = vec4(0.0);\n"
        "    if (sg_dp.shadow == 0u && (sg_dp.pad & 1u) == 0u && (sg_frame.counts.w & 128u) != 0u) {\n"
        "        SgInstance sg_pi = sg_inst;\n"
        "        if (any(notEqual(sg_frame.historyAddr.xy, uvec2(0u)))) {\n"
        "            SgInstance sg_q = SgDrawInst(sg_frame.historyAddr.xy).d[sg_slot];\n"
        "            if ((sg_q.flags & SG_INSTANCE_ALIVE) != 0u && sg_q.entityId == sg_inst.entityId && sg_q.mesh == sg_inst.mesh) sg_pi = sg_q;\n"
        "        }\n"
        "        SgVertexOut sg_po = sg_out;\n");
    /* The motion run differs from this one only in iTime and the instance (transform, skin). A hook that reads neither
       (comp_hook_motion_inputs) returns exactly sg_out again: static terrain and baked carriers skip the run. One that
       reads the instance but not the clock skips it while its instance and skin stayed put. */
    int inputs = vm < 0 ? COMP_HOOK_INSTANCE : comp_hook_motion_inputs(f, vm);
    const char* trace = getenv("SGPU_COMPILE_TRACE");
    if (trace && trace[0] == '1') fprintf(stderr, "[motion] %s.%s:%s%s\n", T, vm >= 0 ? f->methods[vm].name : "(none)",
                                          inputs & COMP_HOOK_CLOCK ? " clock" : "", inputs & COMP_HOOK_INSTANCE ? " instance" : (inputs ? "" : " none (motion run skipped)"));
    if (inputs & COMP_HOOK_CLOCK) sg_str_append(&s, "        bool sg_rigid = false;\n");
    else if (inputs & COMP_HOOK_INSTANCE)
        sg_str_append(&s,
            "        bool sg_rigid = (sg_dp.pad & 4u) == 0u && (sg_k.flags & SG_SKIN_SKINNED) == 0u && all(equal(sg_pi.position, sg_inst.position))\n"
            "            && all(equal(sg_pi.rotation, sg_inst.rotation)) && all(equal(sg_pi.scale.xyz, sg_inst.scale.xyz));\n");
    else sg_str_append(&s, "        bool sg_rigid = (sg_dp.pad & 4u) == 0u;\n");
    sg_str_append(&s,
        "        if (!sg_rigid) {\n"
        "            SgVertex sg_cur = _sgV;\n"
        "            _sgV = SgVertex(sgToSbox(sgInstancePoint(sg_pi, sg_pp)), normalize(sgDirToSbox(sgInstanceNormal(sg_pi, sg_n))), sg_uv, sg_sourceId);\n"
        "            vec3 sg_keepP = Position; vec4 sg_keepR = Rotation; vec3 sg_keepS = Scale;\n"
        "            Position = sgToSbox(sg_pi.position.xyz); Rotation = sgQuatToSbox(sg_pi.rotation); Scale = sgScaleToSbox(sg_pi.scale.xyz);\n"
        "            _sgHookTime = _sgRealTime() - sg_frame.history.y;\n");
    if (vm >= 0) sg_str_appendf(&s, "            sg_po = %s(_sgV);\n", f->methods[vm].name);
    else sg_str_append(&s, "            sg_po = SgVertexOut(_sgV.position, _sgV.normal, _sgV.uv);\n");
    sg_str_append(&s,
        "            _sgV = sg_cur; Position = sg_keepP; Rotation = sg_keepR; Scale = sg_keepS;\n"
        "            _sgHookTime = _sgRealTime();\n"
        "        }\n"
        "        sg_vPrevClip = sg_frame.prevViewProj * vec4(sgFromSbox(sg_po.position), 1.0);\n"
        "    }\n"
        "#endif\n");
    sg_str_append(&s,
        "    vec3 sg_w = sgFromSbox(sg_out.position);\n"
        "    sg_vWorld = sg_w;\n"
        "    sg_vNormal = sgDirFromSbox(sg_out.normal);\n"
        "    sg_vUV = sg_out.uv;\n"
        "    sg_vIds = uvec4(sg_slot, sg_di.y, sg_i, 0u);\n"
        "    gl_Position = (sg_dp.shadow != 0u ? sg_frame.shadowViewProj : sg_frame.viewProj) * vec4(sg_w, 1.0);\n"
        "}\n");
    return sg_str_take(&s);
}

/* [Draw(Field, Trace)]: the vertex hook in a compute program, one thread per (vertex, record), writing the deformed mesh in
   world space (internal: meters, +Y up; position, normal, uv) where the ray scene builds / refits its BLAS (scene.h
   sg_scene_ray_set_deformed). Records: uvec4 (slot, component instance, vertex count, first output vertex). */
char* comp_mesh_deform_code(const comp_file* f, uint32_t self, int vm)
{
    (void)self;
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated ray-scene deform)\"\n", T);
    sg_str_append(&s,
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    uint sg_r = gl_WorkGroupID.y;\n"
        "    if (sg_r >= sg_df.count) return;\n"
        "    uvec4 sg_rec = SgDrawU4(sg_df.records).d[sg_r * 2u];\n"
        "    uvec2 sg_src = SgDrawU4(sg_df.records).d[sg_r * 2u + 1u].xy;   /* virtual geometry: the ray scene's source copy */\n"
        "    uint sg_vi = sg_gid.x;\n"
        "    if (sg_vi >= sg_rec.z) return;\n"
        "    uint sg_slot = sg_rec.x;\n"
        "    uint sg_i = sg_rec.y;\n");
    emit_draw_instance(&s, T);
    sg_str_append(&s,
        "    SgInstance sg_inst = sg_instances[sg_slot];\n"
        "    uint sg_base = sg_inst.mesh < uint(sg_meshes.length()) ? uint(max(sg_meshes[sg_inst.mesh].vertexOffset, 0)) : 0u;\n"
        "    bool sg_own = any(notEqual(sg_src, uvec2(0u)));\n"
        "    uint sg_gv = sg_own ? sg_vi : sg_base + sg_vi;\n"
        "    SgDrawF sg_vb = SgDrawF(sg_own ? sg_src : sg_df.vertices);\n"
        "    uint sg_o = sg_gv * 8u;\n"
        "    vec3 sg_p = vec3(sg_vb.d[sg_o], sg_vb.d[sg_o + 1u], sg_vb.d[sg_o + 2u]);\n"
        "    vec3 sg_n = vec3(sg_vb.d[sg_o + 3u], sg_vb.d[sg_o + 4u], sg_vb.d[sg_o + 5u]);\n"
        "    vec2 sg_uv = vec2(sg_vb.d[sg_o + 6u], sg_vb.d[sg_o + 7u]);\n"
        "    SgSkin sg_k = SgDrawSkin(sg_df.skins).d[sg_slot];\n"
        "    if (!sg_own && (sg_k.flags & SG_SKIN_SKINNED) != 0u) {\n"
        "        uvec4 sv = SgDrawU4(sg_df.skinverts).d[sg_gv];\n"
        "        uvec4 j = uvec4(sv.x & 0xFFFFu, sv.x >> 16, sv.y & 0xFFFFu, sv.y >> 16);\n"
        "        vec4 w = vec4(unpackUnorm2x16(sv.z), unpackUnorm2x16(sv.w));\n"
        "        j = min(j, uvec4(max(sg_k.jointCount, 1u) - 1u));\n"
        "        SgDrawM4 sm = SgDrawM4(sg_df.skinmats);\n"
        "        mat4 m = sm.d[sg_k.palette + j.x] * w.x + sm.d[sg_k.palette + j.y] * w.y + sm.d[sg_k.palette + j.z] * w.z + sm.d[sg_k.palette + j.w] * w.w;\n"
        "        sg_p = (m * vec4(sg_p, 1.0)).xyz;\n"
        "        sg_n = mat3(m) * sg_n;\n"
        "    }\n"
        "    _sgV = SgVertex(sgToSbox(sgInstancePoint(sg_inst, sg_p)), normalize(sgDirToSbox(sgInstanceNormal(sg_inst, sg_n))), sg_uv, sg_vi);\n");
    if (vm >= 0) sg_str_appendf(&s, "    SgVertexOut sg_out = %s(_sgV);\n", f->methods[vm].name);
    else sg_str_append(&s, "    SgVertexOut sg_out = SgVertexOut(_sgV.position, _sgV.normal, _sgV.uv);\n");
    sg_str_append(&s,
        "    vec3 sg_w = sgFromSbox(sg_out.position);\n"
        "    vec3 sg_wn = sgDirFromSbox(sg_out.normal);\n"
        "    sg_wn = dot(sg_wn, sg_wn) > 1e-20 ? normalize(sg_wn) : vec3(0.0, 1.0, 0.0);\n"
        "    SgDrawF sg_ob = SgDrawF(sg_df.out_vertices);\n"
        "    uint sg_q = (sg_rec.w + sg_vi) * 8u;\n"
        "    sg_ob.d[sg_q] = sg_w.x; sg_ob.d[sg_q + 1u] = sg_w.y; sg_ob.d[sg_q + 2u] = sg_w.z;\n"
        "    sg_ob.d[sg_q + 3u] = sg_wn.x; sg_ob.d[sg_q + 4u] = sg_wn.y; sg_ob.d[sg_q + 5u] = sg_wn.z;\n"
        "    sg_ob.d[sg_q + 6u] = sg_out.uv.x; sg_ob.d[sg_q + 7u] = sg_out.uv.y;\n"
        "}\n");
    return sg_str_take(&s);
}

/* Virtual-geometry vertex cache (scene_vg_gpu.h, SG_VG_SELECT_SHADE): the vertex hook in compute, once per cached
   procedural tile vertex of this render, written where every pass's draw vertex program reads it (comp_mesh_vertex_code:
   the same lattice text, the same instance setup). SgDeformPush: records = this variant's queued slots, out_vertices =
   slot 0 in the page pool. Dispatch: SG_VG_VCACHE_GROUPS 64-thread groups per queued tile. */
char* comp_vg_shade_code(const comp_file* f, uint32_t self, int vm)
{
    (void)self;
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated virtual-geometry vertex cache)\"\n", T);
    sg_str_append(&s,
        "void mainCompute(uvec3 sg_gid)\n{\n"
        "    uint sg_li = (gl_WorkGroupID.x % 5u) * 64u + gl_LocalInvocationID.x;\n"
        "    SgDrawU sg_hd = SgDrawU(sg_df.out_vertices);\n"
        "    uint sg_h = SgDrawU(sg_df.records).d[gl_WorkGroupID.x / 5u] * (8u + 17u * 17u * 8u);\n"
        "    uint sg_T = sg_hd.d[sg_h + 5u], sg_R = sg_hd.d[sg_h + 6u], sg_side = sg_T + 1u;\n"
        "    if (sg_li >= sg_side * sg_side) return;\n"
        "    uint sg_code = sg_hd.d[sg_h], sg_slot = sg_hd.d[sg_h + 1u], sg_i = sg_hd.d[sg_h + 3u];\n"
        "    uvec2 sg_aux = uvec2(sg_code, sg_hd.d[sg_h + 2u]);\n"
        "    uvec2 sg_l = uvec2(sg_li % sg_side, sg_li / sg_side);\n");
    emit_draw_instance(&s, T);
    sg_str_append(&s,
        "    SgInstance sg_inst = sg_instances[sg_slot];\n"
        "    vec2 sg_uv; uint sg_sourceId; vec3 sg_p, sg_pp, sg_n;\n"
        "    {\n"
        COMP_GRID_SNAP
        "    }\n"
        "    _sgV = SgVertex(sgToSbox(sgInstancePoint(sg_inst, sg_p)), normalize(sgDirToSbox(sgInstanceNormal(sg_inst, sg_n))), sg_uv, sg_sourceId);\n");
    if (vm >= 0) sg_str_appendf(&s, "    SgVertexOut sg_out = %s(_sgV);\n", f->methods[vm].name);
    else sg_str_append(&s, "    SgVertexOut sg_out = SgVertexOut(_sgV.position, _sgV.normal, _sgV.uv);\n");
    sg_str_append(&s,
        "    SgDrawF sg_ob = SgDrawF(sg_df.out_vertices);\n"
        "    uint sg_q = sg_h + 8u + sg_li * 8u;\n"
        "    sg_ob.d[sg_q] = sg_out.position.x; sg_ob.d[sg_q + 1u] = sg_out.position.y; sg_ob.d[sg_q + 2u] = sg_out.position.z;\n"
        "    sg_ob.d[sg_q + 3u] = sg_out.normal.x; sg_ob.d[sg_q + 4u] = sg_out.normal.y; sg_ob.d[sg_q + 5u] = sg_out.normal.z;\n"
        "    sg_ob.d[sg_q + 6u] = sg_out.uv.x; sg_ob.d[sg_q + 7u] = sg_out.uv.y;\n"
        "}\n");
    return sg_str_take(&s);
}

/* defer: 0 a rasterised pixel program; 1 the [Draw(Deferred)] capture (depth_only: the hook's coverage, then the inputs);
   2 its resolve (a fullscreen pixel program reading the captured inputs of the pixels variant + 1 won) */
static char* mesh_fragment_code_ex(const comp_file* f, uint32_t self, int pm, bool shadow, bool depth_only, bool debug, int defer, uint32_t variant)
{
    (void)self;
    const char* T = f->name;
    sg_str s = { 0 };
    if (defer == 2) sg_str_append(&s, "#extension GL_KHR_shader_subgroup_quad : require\n");
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated draw pixel)\"\n", T);
    if (defer == 2) sg_str_append(&s,
        "vec3 sg_vWorld;\n"
        "vec3 sg_vNormal;\n"
        "vec2 sg_vUV;\n"
        "uvec4 sg_vIds;\n"
        "layout(set = 0, binding = 32) uniform usampler2DArray sg_captures;   /* comp.h COMP_BINDING_CAPTURE: one layer per word group */\n"
        "vec4 sg_captureF(ivec2 p, int layer) { return uintBitsToFloat(texelFetch(sg_captures, ivec3(p, layer), 0)); }\n");
    else sg_str_append(&s,
        "layout(location = 0) in vec3 sg_vWorld;\n"
        "layout(location = 1) in vec3 sg_vNormal;\n"
        "layout(location = 2) in vec2 sg_vUV;\n"
        "layout(location = 3) flat in uvec4 sg_vIds;\n");
    /* Render.SurfaceDx/Dy, SurfaceUvDx/Dy (sgpu_draw.glsl prototypes): the capture's triangle-plane gradients in the
       resolve (never a quad neighbour's), the fragment's own derivatives elsewhere; sbox units, as Surface.Position. */
    if (defer == 2) sg_str_append(&s,
        "vec3 sg_sdx = vec3(0.0), sg_sdy = vec3(0.0); vec2 sg_udx = vec2(0.0), sg_udy = vec2(0.0);\n"
        "vec3 sgSurfaceDx() { return sgDirToSbox(sg_sdx) / SG_INCH; }\n"
        "vec3 sgSurfaceDy() { return sgDirToSbox(sg_sdy) / SG_INCH; }\n"
        "vec2 sgSurfaceUvDx() { return sg_udx; }\n"
        "vec2 sgSurfaceUvDy() { return sg_udy; }\n");
    else sg_str_append(&s,
        "vec3 sgSurfaceDx() { return dFdx(sgToSbox(sg_vWorld)); }\n"
        "vec3 sgSurfaceDy() { return dFdy(sgToSbox(sg_vWorld)); }\n"
        "vec2 sgSurfaceUvDx() { return dFdx(sg_vUV); }\n"
        "vec2 sgSurfaceUvDy() { return dFdy(sg_vUV); }\n");
    if (defer == 1) sg_str_append(&s,
        "#ifdef SG_COMP_GBUFFER\n"
        "layout(location = 4) in vec4 sg_vPrevClip;\n"
        "#endif\n"
        "layout(location = 0) out uvec4 sg_capture0;\n"
        "layout(location = 1) out uvec4 sg_capture1;\n"
        "layout(location = 2) out uvec4 sg_capture2;\n"
        "layout(location = 3) out uvec4 sg_capture3;\n"
        "layout(location = 4) out uvec4 sg_capture4;\n"
        "layout(location = 5) out uvec4 sg_capture5;\n"
        "layout(location = 6) out uvec4 sg_capture6;\n"
        "layout(location = 7) out uvec4 sg_capture7;\n");
    if (!depth_only || debug) sg_str_append(&s,
        "layout(location = 0) out vec4 sg_outColor;\n"
        "layout(location = 1) out uvec2 sg_outId;\n");
    bool gbuffer = !depth_only && !debug;
    if (gbuffer && defer != 2) sg_str_append(&s,
        "#ifdef SG_COMP_GBUFFER\n"
        "layout(location = 4) in vec4 sg_vPrevClip;\n"
        "#endif\n");
    if (gbuffer) sg_str_append(&s,
        "#ifdef SG_COMP_GBUFFER\n"
        "layout(location = 2) out vec4 sg_outNormal;    /* the thin G-buffer (scene.h sg_scene_opaque_formats) */\n"
        "layout(location = 3) out vec4 sg_outAlbedo;\n"
        "layout(location = 4) out vec2 sg_outVelocity;\n"
        "#endif\n");
    sg_str_append(&s, "void main()\n{\n");
    /* the capture: the triangle-plane screen gradients, before any discard (helper lanes still in the quad) */
    if (defer == 1) sg_str_append(&s,
        "    vec2 sg_duvx = dFdx(sg_vUV), sg_duvy = dFdy(sg_vUV);\n"
        "    vec4 sg_gx4 = vec4(dFdx(sg_vWorld), sg_duvx.x), sg_gx5 = vec4(dFdy(sg_vWorld), sg_duvx.y);\n"
        "    vec4 sg_gx6 = vec4(dFdx(sg_vNormal), sg_duvy.x), sg_gx7 = vec4(dFdy(sg_vNormal), sg_duvy.y);\n");
    if (defer == 2) {
        /* The pixels this variant won, shaded in whole 2x2 quads: a lane it didn't win takes a won neighbour's inputs
           (horizontal, else vertical, else diagonal), like a helper lane, and drops its result at the end. */
        sg_str_appendf(&s,
            "    ivec2 sg_px = ivec2(gl_FragCoord.xy);\n"
            "    vec4 sg_c0 = sg_captureF(sg_px, 0), sg_c1 = sg_captureF(sg_px, 1);\n"
            "    uvec4 sg_c2 = texelFetch(sg_captures, ivec3(sg_px, 2), 0);\n"
            "    vec2 sg_c3 = sg_captureF(sg_px, 3).xy;\n"
            "    bool sg_own = (sg_c2.w & 255u) == %uu;\n"
            "    bool sg_ownH = subgroupQuadSwapHorizontal(sg_own), sg_ownV = subgroupQuadSwapVertical(sg_own), sg_ownD = subgroupQuadSwapDiagonal(sg_own);\n"
            "    if (!(sg_own || sg_ownH || sg_ownV || sg_ownD)) discard;   /* the whole quad */\n"
            "    vec4 sg_g4 = sg_captureF(sg_px, 4), sg_g5 = sg_captureF(sg_px, 5);\n"
            "    vec4 sg_g6 = sg_captureF(sg_px, 6), sg_g7 = sg_captureF(sg_px, 7);\n"
            "    vec4 sg_h0 = subgroupQuadSwapHorizontal(sg_c0), sg_h1 = subgroupQuadSwapHorizontal(sg_c1); uvec4 sg_h2 = subgroupQuadSwapHorizontal(sg_c2);\n"
            "    vec4 sg_v0 = subgroupQuadSwapVertical(sg_c0), sg_v1 = subgroupQuadSwapVertical(sg_c1); uvec4 sg_v2 = subgroupQuadSwapVertical(sg_c2);\n"
            "    vec4 sg_d0 = subgroupQuadSwapDiagonal(sg_c0), sg_d1 = subgroupQuadSwapDiagonal(sg_c1); uvec4 sg_d2 = subgroupQuadSwapDiagonal(sg_c2);\n"
            "    vec4 sg_h4 = subgroupQuadSwapHorizontal(sg_g4), sg_h5 = subgroupQuadSwapHorizontal(sg_g5), sg_h6 = subgroupQuadSwapHorizontal(sg_g6), sg_h7 = subgroupQuadSwapHorizontal(sg_g7);\n"
            "    vec4 sg_v4 = subgroupQuadSwapVertical(sg_g4), sg_v5 = subgroupQuadSwapVertical(sg_g5), sg_v6 = subgroupQuadSwapVertical(sg_g6), sg_v7 = subgroupQuadSwapVertical(sg_g7);\n"
            "    vec4 sg_d4 = subgroupQuadSwapDiagonal(sg_g4), sg_d5 = subgroupQuadSwapDiagonal(sg_g5), sg_d6 = subgroupQuadSwapDiagonal(sg_g6), sg_d7 = subgroupQuadSwapDiagonal(sg_g7);\n"
            "    if (!sg_own) {\n"
            "        /* the won neighbour's inputs moved along its triangle to this pixel: what its helper lane would see */\n"
            "        vec2 sg_o = vec2(0.0);\n"
            "        if (sg_ownH) { sg_c0 = sg_h0; sg_c1 = sg_h1; sg_c2 = sg_h2; sg_g4 = sg_h4; sg_g5 = sg_h5; sg_g6 = sg_h6; sg_g7 = sg_h7; sg_o = vec2((sg_px.x & 1) == 0 ? -1.0 : 1.0, 0.0); }\n"
            "        else if (sg_ownV) { sg_c0 = sg_v0; sg_c1 = sg_v1; sg_c2 = sg_v2; sg_g4 = sg_v4; sg_g5 = sg_v5; sg_g6 = sg_v6; sg_g7 = sg_v7; sg_o = vec2(0.0, (sg_px.y & 1) == 0 ? -1.0 : 1.0); }\n"
            "        else { sg_c0 = sg_d0; sg_c1 = sg_d1; sg_c2 = sg_d2; sg_g4 = sg_d4; sg_g5 = sg_d5; sg_g6 = sg_d6; sg_g7 = sg_d7; sg_o = vec2((sg_px.x & 1) == 0 ? -1.0 : 1.0, (sg_px.y & 1) == 0 ? -1.0 : 1.0); }\n"
            "        sg_c0 += vec4(sg_g4.xyz * sg_o.x + sg_g5.xyz * sg_o.y, sg_g4.w * sg_o.x + sg_g6.w * sg_o.y);\n"
            "        sg_c1 += vec4(sg_g6.xyz * sg_o.x + sg_g7.xyz * sg_o.y, sg_g5.w * sg_o.x + sg_g7.w * sg_o.y);\n"
            "    }\n"
            "    sg_vWorld = sg_c0.xyz; sg_vNormal = sg_c1.xyz; sg_vUV = vec2(sg_c0.w, sg_c1.w); sg_vIds = uvec4(sg_c2.xyz, 0u);\n"
            "    sg_sdx = sg_g4.xyz; sg_sdy = sg_g5.xyz; sg_udx = vec2(sg_g4.w, sg_g5.w); sg_udy = vec2(sg_g6.w, sg_g7.w);\n"
            "    uint sg_i = sg_vIds.z;\n"
            "    sgFrontFacing = (sg_c2.w & 256u) == 0u;   /* the captured gl_FrontFacing; the outer side is Vulkan's back face */\n",
            variant + 1u);
    } else sg_str_append(&s,
        "    uint sg_i = sg_vIds.z;\n"
        "    sgFrontFacing = !gl_FrontFacing;   /* the scene's winding: the outer side is Vulkan's back face (cull FRONT) */\n");
    emit_draw_instance(&s, T);
    if (debug) sg_str_append(&s, "    uvec4 sg_debug_record = sg_vg_debug_records[sg_vIds.y];\n");
    sg_str_append(&s,
        "    SgInstance sg_inst = sg_instances[sg_vIds.x];\n");
    sg_str_append(&s, debug
        ? "    SgMaterial sg_m = sg_materials[min(sg_debug_record.x, uint(sg_materials.length()) - 1u)];\n"
        : "    SgMaterial sg_m = sg_materials[min(sg_vIds.y, uint(sg_materials.length()) - 1u)];\n");
    sg_str_append(&s,
        "    vec4 sg_base = sg_m.color;\n"
        "    if (sg_m.texture >= 0) sg_base *= texture(sg_materialTex, vec3(sg_vUV, float(sg_m.texture)));\n"
        "    uint sg_tint = floatBitsToUint(sg_inst.scale.w);\n"
        "    if (sg_tint != 0u) sg_base *= unpackUnorm4x8(sg_tint);\n"
        "    if ((sg_m.flags & SG_MATERIAL_ALPHA_TEST) != 0u && sg_base.a < 0.5) discard;\n"
        "    vec3 sg_N = normalize(sg_vNormal);\n");
    sg_str_append(&s, shadow ? "    vec3 sg_V = normalize(sg_frame.sunDir.xyz);\n" : "    vec3 sg_V = normalize(sg_frame.cameraPos.xyz - sg_vWorld);\n");
    sg_str_append(&s,
        "    if ((sg_m.flags & SG_MATERIAL_TWO_SIDED) != 0u && dot(sg_N, sg_V) < 0.0) sg_N = -sg_N;\n"
        "    _sgUnlit = (sg_m.flags & SG_MATERIAL_UNLIT) != 0u;\n"
        "    float sg_rough = sg_m.roughness, sg_metal = sg_m.metallic;\n");
    /* The material's normal map perturbs the normal in a tangent frame from the surface's own screen gradients (the
       captured ones in a resolve, never a quad neighbour's); the ORM map scales roughness and metalness. Colour only. */
    if (!depth_only) sg_str_append(&s,
        "    if (sg_m.normalTexture >= 0) {\n"
        "        vec2 sg_tnxy = texture(sg_materialNormalTex, vec3(sg_vUV, float(sg_m.normalTexture))).xy * 2.0 - 1.0;   /* BC5: x, y; z rebuilt */\n"
        "        vec3 sg_tn = vec3(sg_tnxy, sqrt(max(1.0 - dot(sg_tnxy, sg_tnxy), 0.0)));\n"
        "        vec3 sg_dp1 = sgDirFromSbox(sgSurfaceDx()), sg_dp2 = sgDirFromSbox(sgSurfaceDy());\n"
        "        vec2 sg_du1 = sgSurfaceUvDx(), sg_du2 = sgSurfaceUvDy();\n"
        "        vec3 sg_dp2p = cross(sg_dp2, sg_N), sg_dp1p = cross(sg_N, sg_dp1);\n"
        "        vec3 sg_T = sg_dp2p * sg_du1.x + sg_dp1p * sg_du2.x, sg_B = sg_dp2p * sg_du1.y + sg_dp1p * sg_du2.y;\n"
        "        float sg_inv = inversesqrt(max(max(dot(sg_T, sg_T), dot(sg_B, sg_B)), 1e-20));\n"
        "        vec3 sg_Nm = normalize(sg_T * sg_inv * sg_tn.x + sg_B * sg_inv * sg_tn.y + sg_N * max(sg_tn.z, 0.1));\n"
        "        if (!any(isnan(sg_Nm))) sg_N = sg_Nm;\n"
        "    }\n"
        "    if (sg_m.ormTexture >= 0) { vec3 sg_orm = texture(sg_materialOrmTex, vec3(sg_vUV, float(sg_m.ormTexture))).xyz; sg_rough *= sg_orm.g; sg_metal *= sg_orm.b; }\n");
    /* the emissive factor, masked by the material's emissive map (self-illumination: signs, neon, lit windows) */
    sg_str_append(&s, "    vec3 sg_emis = sg_m.emissive.rgb;\n");
    if (!depth_only) sg_str_append(&s,
        "    if (sg_m.emissiveTexture >= 0) sg_emis *= texture(sg_materialTex, vec3(sg_vUV, float(sg_m.emissiveTexture))).rgb;\n");
    sg_str_append(&s,
        "    SgSurface sg_s = SgSurface(sgToSbox(sg_vWorld), sgDirToSbox(sg_N), sg_vUV, sg_base.rgb, sg_base.a,\n"
        "                               sg_rough, sg_metal, sg_emis, sgDirToSbox(sg_V));\n");
    /* the engine's surface into the packed G-buffer values now; the hook's sgLightingStandard / sgSetGBuffer replaces it */
    if (gbuffer) sg_str_append(&s, "#ifdef SG_COMP_GBUFFER\n    _sgGStore(sg_s);\n#endif\n");
    if (depth_only) {
        /* The hook's colour is unused; discard still determines coverage. Hooks can branch on the constant
           sgIsShadowPass after their cutouts to skip normal maps and lighting even without shader optimization. */
        if (pm >= 0) sg_str_appendf(&s, "    %s(sg_s);\n", f->methods[pm].name);
    } else if (pm >= 0) {
        if (f->methods[pm].vec3_result) sg_str_appendf(&s, "    vec4 sg_c = vec4(%s(sg_s), 1.0);\n", f->methods[pm].name);
        else sg_str_appendf(&s, "    vec4 sg_c = %s(sg_s);\n", f->methods[pm].name);
    } else sg_str_append(&s, "    vec4 sg_c = sgLightingStandard(sg_s);\n");
    if (debug) sg_str_append(&s, "    vec4 sg_c = vec4(sgVgDebugColor(sg_debug_record, sg_dp.pad >> 8u), 1.0);\n");
    if (!depth_only || debug) sg_str_append(&s,
        "    sg_outColor = vec4(sg_c.rgb, 1.0);\n"
        "    /* the instance read again here (its flat ids re-read), not held in registers through the hook */\n"
        "    sg_outId = uvec2(sg_instances[sg_vIds.x].entityId, ((sg_instances[sg_vIds.x].flags & SG_INSTANCE_SELECTED) != 0u ? 1u : 0u) | (_sgViewMark << 8));   /* sgShowView: a direct view's pixel */\n");
    /* the surface the hook lit (sgLightingStandard / sgSetGBuffer), else the engine's surface of the pixel */
    if (gbuffer) sg_str_appendf(&s,
        "#ifdef SG_COMP_GBUFFER\n"
        "    {\n"
        "        sg_outNormal = _sgGPacked;\n"
        "        sg_outAlbedo = vec4(_sgGAlbedo, _sgUnlit ? 0.0 : 1.0);\n"
        "        vec2 sg_cuv = gl_FragCoord.xy * sg_frame.viewport.zw;\n"
        "        sg_outVelocity = %s;\n"
        "    }\n"
        "#endif\n", defer == 2 ? "sg_c3" : "sg_vPrevClip.w > 1e-6 ? sg_cuv - (sg_vPrevClip.xy / sg_vPrevClip.w * 0.5 + 0.5) : vec2(0.0)");
    if (defer == 1) sg_str_appendf(&s,
        "    sg_capture0 = floatBitsToUint(vec4(sg_vWorld, sg_vUV.x));\n"
        "    sg_capture1 = floatBitsToUint(vec4(sg_vNormal, sg_vUV.y));\n"
        "    sg_capture2 = uvec4(sg_vIds.xyz, %uu | (gl_FrontFacing ? 256u : 0u));\n"
        "    sg_capture4 = floatBitsToUint(sg_gx4); sg_capture5 = floatBitsToUint(sg_gx5); sg_capture6 = floatBitsToUint(sg_gx6); sg_capture7 = floatBitsToUint(sg_gx7);\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "    vec2 sg_cuv = gl_FragCoord.xy * sg_frame.viewport.zw;\n"
        "    sg_capture3 = uvec4(floatBitsToUint(sg_vPrevClip.w > 1e-6 ? sg_cuv - (sg_vPrevClip.xy / sg_vPrevClip.w * 0.5 + 0.5) : vec2(0.0)), 0u, 0u);\n"
        "#else\n"
        "    sg_capture3 = uvec4(0u);\n"
        "#endif\n", variant + 1u);
    if (defer == 2) sg_str_append(&s, "    if (!sg_own) discard;   /* a quad's stand-in lane: only its derivatives were needed */\n");
    sg_str_append(&s, "}\n");
    return sg_str_take(&s);
}
static char* mesh_fragment_code(const comp_file* f, uint32_t self, int pm, bool shadow, bool depth_only, bool debug)
{
    return mesh_fragment_code_ex(f, self, pm, shadow, depth_only, debug, 0, 0);
}
/* The deferred resolve's vertex program: instance i = screen tile i (row-major, COMP_DEFER_TILE pixels), six vertices of
   its quad, collapsed to a point unless the capture marked the tile. push.shadow = width | height << 16 (SgDrawPush). */
char* comp_defer_tile_vertex_code(void)
{
    sg_str s = { 0 };
    sg_str_append(&s,
        "#version 450\n"
        "layout(push_constant) uniform SgDrawPush { uvec2 vertices, skinverts, skinmats, skins, drawinfo, claims; uint size; uint pad; uvec2 drawaux, sourceids; } sg_dp;\n"
        "layout(set = 0, binding = 40, std430) readonly buffer SgTileMask { uint sg_tileMask[]; };\n"
        "void main()\n{\n"
        "    uvec2 size = uvec2(sg_dp.size & 0xFFFFu, sg_dp.size >> 16);\n"
        "    uint tilesX = (size.x + 7u) / 8u;\n"
        "    uint tile = uint(gl_InstanceIndex);\n"
        "    if (sg_tileMask[tile] == 0u) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); return; }\n"
        "    const uvec2 corner[6] = uvec2[6](uvec2(0, 0), uvec2(1, 0), uvec2(0, 1), uvec2(1, 0), uvec2(1, 1), uvec2(0, 1));\n"
        "    vec2 p = vec2(min((uvec2(tile % tilesX, tile / tilesX) + corner[gl_VertexIndex]) * 8u, size)) / vec2(size);\n"
        "    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);\n"
        "}\n");
    return sg_str_take(&s);
}
/* One 8x8 workgroup per screen tile: the tile is marked when any of its pixels holds a captured surface (all = 1:
   every tile, the A/B whole-screen resolve). */
char* comp_defer_tile_mask_code(void)
{
    sg_str s = { 0 };
    sg_str_append(&s,
        "#version 450\n"
        "layout(local_size_x = 8, local_size_y = 8) in;\n"
        "layout(set = 0, binding = 0) uniform usampler2DArray captures;\n"
        "layout(set = 0, binding = 1, std430) writeonly buffer SgTileMask { uint mask[]; };\n"
        "layout(push_constant) uniform Push { uint width, height, all; } p;\n"
        "shared uint covered;\n"
        "void main()\n{\n"
        "    if (gl_LocalInvocationIndex == 0u) covered = p.all;\n"
        "    barrier();\n"
        "    uvec2 px = gl_GlobalInvocationID.xy;\n"
        "    if (px.x < p.width && px.y < p.height && (texelFetch(captures, ivec3(px, 2), 0).w & 255u) != 0u) covered = 1u;\n"
        "    barrier();\n"
        "    if (gl_LocalInvocationIndex == 0u) mask[gl_WorkGroupID.y * gl_NumWorkGroups.x + gl_WorkGroupID.x] = covered;\n"
        "}\n");
    return sg_str_take(&s);
}
char* comp_mesh_capture_code(const comp_file* f, uint32_t self, int pm, uint32_t variant)
{
    return mesh_fragment_code_ex(f, self, pm, false, true, false, 1, variant);
}
char* comp_mesh_resolve_code(const comp_file* f, uint32_t self, int pm, uint32_t variant)
{
    return mesh_fragment_code_ex(f, self, pm, false, false, false, 2, variant);
}

char* comp_mesh_fragment_code(const comp_file* f, uint32_t self, int pm, bool shadow)
{
    return mesh_fragment_code(f, self, pm, shadow, shadow, false);
}
char* comp_mesh_depth_code(const comp_file* f, uint32_t self, int pm)
{
    return mesh_fragment_code(f, self, pm, false, true, false);
}

char* comp_mesh_debug_code(const comp_file* f, uint32_t self, int pm)
{
    return mesh_fragment_code(f, self, pm, false, true, true);
}

char* comp_geometry_select_code(const comp_file* f, uint32_t self, int bm, bool deformed)
{
    (void)self;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated geometry bounds)\"\n", f->name);
    sg_str_append(&s,
        "SgGeometryBounds sgVgDeformBounds(uint instanceSlot, SgGeometryBounds source)\n{\n"
        "    uint sg_i = SgVgU(sg_vg.claims).d[instanceSlot] & 0xFFFFFFu;\n");
    emit_draw_instance(&s, f->name);
    if (bm >= 0) sg_str_appendf(&s, "    return %s(source);\n", f->methods[bm].name);
    else sg_str_append(&s, deformed ? "    source.valid = false; return source;\n" : "    return source;\n");
    sg_str_append(&s, "}\nvoid mainCompute(uvec3 sg_gid) { sgVgRun(); sgVgFinishTraverse(); }\n");
    return sg_str_take(&s);
}

/* ---- [Draw(AfterLighting)] screen hooks: one fullscreen fragment program per type that has them. Every enabled instance
   (index order) runs every screen function of the file (file order); each call's result is the next one's px.color.
   sgSceneColor / sgSceneDepth sample the image as it was before this type's pass (comp_module.c "screen hooks"). */
char* comp_screen_code(const comp_file* f, uint32_t self)
{
    (void)self;
    const char* T = f->name;
    sg_str s = { 0 };
    sg_str_append(&s, f->code);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    sg_str_appendf(&s, "#line 1 \"%s (generated screen)\"\n", T);
    sg_str_append(&s,
        "layout(location = 0) out vec4 sg_outColor;\n"
        "void main()\n{\n"
        "    ivec2 sg_px = ivec2(gl_FragCoord.xy);\n"
        "    SgScreenPixel px;\n"
        "    px.pixel = gl_FragCoord.xy;\n"
        "    px.uv = gl_FragCoord.xy * sg_frame.viewport.zw;\n"
        "    px.color = texelFetch(sg_sceneColorTex, sg_px, 0);\n"
        "    /* the view ray (as OnRenderPixel's): view-space direction from the projection, rotated by the view */\n"
        "    vec2 sg_ndc = px.uv * 2.0 - 1.0;\n"
        "    mat4 sg_P = sg_frame.proj;\n"
        "    bool sg_persp = abs(sg_P[2][3]) > 0.5;\n"
        "    vec3 sg_dv = sg_persp ? vec3((sg_ndc.x + sg_P[2][0]) / sg_P[0][0], (sg_ndc.y + sg_P[2][1]) / sg_P[1][1], -1.0) : vec3(0.0, 0.0, -1.0);\n"
        "    px.viewDir = sgDirToSbox(normalize(transpose(mat3(sg_frame.view)) * sg_dv));\n"
        "    float sg_raw = texelFetch(sg_sceneDepthTex, sg_px, 0).r;\n"
        "    vec3 sg_cam = sgToSbox(sg_frame.cameraPos.xyz);\n"
        "    if (sg_raw <= 0.0) { px.depth = 1e30; px.worldPos = sg_cam + px.viewDir * 1e30; }\n"
        "    else { px.worldPos = sgScreenWorldPos(px.uv); px.depth = length(px.worldPos - sg_cam); }\n"
        "    sgPixelAngle = 2.0 / (abs(sg_frame.proj[1][1]) * sg_frame.viewport.y);\n"
        "    sgViewUnrolled = (sg_frame.counts.w & 64u) != 0u;   /* SCENE_FLAG_UNROLLED */\n");
    sg_str_appendf(&s, "    SgCompBuf_%s sg_b = %s_Buf();\n    uint sg_n = %s_Count();\n", T, T, T);
    sg_str_append(&s,
        "    for (uint sg_i = 0u; sg_i < sg_n; sg_i++) {\n"
        "        uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n"
        "        if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) continue;\n"
        "        _sgIndex = sg_i;\n"
        "        _sgSlot = sg_b._sgD[sg_i]._sgSlot;\n"
        "        Enabled = true;\n"
        "#ifdef SGPU_SCENE_GLSL\n"
        "        bool sg_has = _sgSlot != SG_NONE && _sgSlot < uint(sg_instances.length());\n"
        "        Position = sg_has ? sgToSbox(sg_instances[_sgSlot].position.xyz) : vec3(0.0);\n"
        "        Rotation = sg_has ? sgQuatToSbox(sg_instances[_sgSlot].rotation) : vec4(0.0, 0.0, 0.0, 1.0);\n"
        "        Scale = sg_has ? sgScaleToSbox(sg_instances[_sgSlot].scale.xyz) : vec3(1.0);\n"
        "#else\n"
        "        Position = vec3(0.0); Rotation = vec4(0.0, 0.0, 0.0, 1.0); Scale = vec3(1.0);\n"
        "#endif\n");
    for (uint32_t k = 0; k < f->method_count; k++) {
        const comp_method* m = &f->methods[k];
        if (m->kind != COMP_METHOD_DRAW_SCREEN) continue;
        if (m->vec3_result) sg_str_appendf(&s, "        px.color = vec4(%s(px), px.color.a);\n", m->name);
        else sg_str_appendf(&s, "        px.color = %s(px);\n", m->name);
    }
    sg_str_append(&s,
        "    }\n"
        "    sg_outColor = px.color;\n"
        "}\n");
    return sg_str_take(&s);
}

/* ------------------------------------------------------------ fused traced programs
 *
 * One fragment program draws an accumulation level of every traced type (list, render order) in a single fullscreen
 * pass: the accumulator planes of the pixel are read once into registers ("the memory view"), each type runs exactly
 * the per-type pass body of render_code against that view (the first type with FIRST semantics, gated types skipped
 * like their gated draws), and the planes the separate passes would have written are stored once at the end with the
 * values they would have left. So the accumulator, the indirect args and the output are the same as with one pass per
 * type, without a pass, a barrier and an accumulator round trip per type.
 *
 * Each type's code sits in its own region: its self prefix (field macros, EntityId, Body, ...) and every //@item name
 * of its file renamed with #define NAME NAMEZfzJ, then #undef'd, so types with the same method, helper or field names
 * compile side by side. Types without //@item markers (hand-written GLSL) are not fused (NULL). */

/* every identifier the code declares at file scope: functions, globals and structs (a declaration's name follows another
   identifier, or `struct`, at brace and paren depth 0, before '(' ';' '=' '[' or '{'), plus the //@item names */
static uint32_t item_names(const char* code, char (*names)[COMP_NAME_MAX * 2], uint32_t cap)
{
    uint32_t n = 0;
#define ADD_NAME(q, len) do { \
        bool seen_ = false; \
        for (uint32_t i_ = 0; i_ < n && !seen_; i_++) seen_ = strlen(names[i_]) == (len) && strncmp(names[i_], (q), (len)) == 0; \
        if (!seen_) { if (n == cap) return UINT32_MAX; memcpy(names[n], (q), (len)); names[n][(len)] = 0; n++; } \
    } while (0)
    for (const char* p = code ? strstr(code, "//@item ") : NULL; p; p = strstr(p + 8, "//@item ")) {
        const char* q = p + 8;
        size_t len = 0;
        while ((isalnum((unsigned char)q[len]) || q[len] == '_') && len < COMP_NAME_MAX * 2 - 1) len++;
        if (len) ADD_NAME(q, len);
    }
    int depth = 0;
    const char* prev = NULL;   /* the previous identifier at depth 0 (NULL after punctuation) */
    size_t prev_len = 0;
    bool after_struct = false, line_start = true;
    for (const char* p = code; p && *p;) {
        char c = *p;
        if (c == '\n') { line_start = true; p++; continue; }
        if (c == ' ' || c == '\t' || c == '\r') { p++; continue; }
        if (line_start && c == '#') { while (*p && *p != '\n') p++; continue; }   /* preprocessor line */
        line_start = false;
        if (c == '/' && p[1] == '/') { while (*p && *p != '\n') p++; continue; }
        if (c == '/' && p[1] == '*') { const char* e = strstr(p + 2, "*/"); p = e ? e + 2 : p + strlen(p); continue; }
        if (isalpha((unsigned char)c) || c == '_') {
            const char* q = p;
            while (isalnum((unsigned char)*p) || *p == '_') p++;
            size_t len = (size_t)(p - q);
            if (depth == 0) {
                const char* r = p;
                while (*r == ' ' || *r == '\t' || *r == '\r' || *r == '\n') r++;
                bool decl_end = *r == '(' || *r == ';' || *r == '=' || *r == '[' || *r == '{';
                if (len < COMP_NAME_MAX * 2 && ((after_struct) || (prev && decl_end && !(prev_len == 6 && strncmp(prev, "return", 6) == 0))))
                    ADD_NAME(q, len);
                after_struct = len == 6 && strncmp(q, "struct", 6) == 0;
                prev = q;
                prev_len = len;
            }
            continue;
        }
        if (c == '{' || c == '(') depth++;
        else if (c == '}' || c == ')') { if (depth > 0) depth--; }
        if (depth == 0) { prev = NULL; after_struct = false; }
        p++;
    }
#undef ADD_NAME
    return n;
}

/* a region's renaming: every declared name -> <name>Zfz<j>, token by token (string literals untouched) */
typedef struct rename_set { const char (*names)[COMP_NAME_MAX * 2]; uint32_t* slot; uint32_t cap; } rename_set;

static uint32_t rename_hash(const char* p, size_t len) { return (uint32_t)sg_hash64(p, len, 1469598103934665603ull); }

static bool rename_init(rename_set* rs, const char (*names)[COMP_NAME_MAX * 2], uint32_t n)
{
    rs->names = names;
    rs->cap = 16;
    while (rs->cap < n * 2 + 16) rs->cap *= 2;
    rs->slot = calloc(rs->cap, sizeof *rs->slot);
    if (!rs->slot) return false;
    for (uint32_t i = 0; i < n; i++) {
        uint32_t h = rename_hash(names[i], strlen(names[i])) & (rs->cap - 1);
        while (rs->slot[h]) h = (h + 1) & (rs->cap - 1);
        rs->slot[h] = i + 1;
    }
    return true;
}

static void rename_free(rename_set* rs) { free(rs->slot); rs->slot = NULL; }

static bool rename_has(const rename_set* rs, const char* p, size_t len)
{
    for (uint32_t h = rename_hash(p, len) & (rs->cap - 1); rs->slot[h]; h = (h + 1) & (rs->cap - 1)) {
        const char* nm = rs->names[rs->slot[h] - 1];
        if (strlen(nm) == len && memcmp(nm, p, len) == 0) return true;
    }
    return false;
}

static void rename_append(sg_str* s, const char* code, const rename_set* rs, uint32_t j)
{
    char suffix[16];
    snprintf(suffix, sizeof suffix, "Zfz%u", j);
    const char* run = code;
    for (const char* p = code; p && *p;) {
        if (*p == '"') {   /* a string literal (#line / #include file names): kept */
            p++;
            while (*p && *p != '"' && *p != '\n') p++;
            if (*p == '"') p++;
            continue;
        }
        if (isalpha((unsigned char)*p) || *p == '_') {
            const char* q = p;
            while (isalnum((unsigned char)*p) || *p == '_') p++;
            if (rename_has(rs, q, (size_t)(p - q))) {
                sg_str_appendf(s, "%.*s", (int)(p - run), run);
                sg_str_append(s, suffix);
                run = p;
            }
            continue;
        }
        if (isdigit((unsigned char)*p)) { while (isalnum((unsigned char)*p) || *p == '_' || *p == '.') p++; continue; }
        p++;
    }
    if (run) sg_str_append(s, run);
}

bool comp_render_fusable(comp_file* const* types, const uint32_t* list, uint32_t n)
{
    if (n < 2 || n > COMP_FUSED_MAX) return false;
    for (uint32_t j = 0; j < n; j++) {
        const comp_file* f = types[list[j]];
        if (!f->code || !strstr(f->code, "//@item ")) return false;
    }
    return true;
}

char* comp_render_fused_prefix(comp_file* const* types, uint32_t count, const uint32_t* list, uint32_t n)
{
    if (!comp_render_fusable(types, list, n)) return NULL;
    return prefix_x(types, count, list[0], COMP_PROG_RENDER_PIXEL, PREFIX_COMMON, true);
}

char* comp_render_fused_code(comp_file* const* types, uint32_t count, const uint32_t* list, uint32_t n)
{
    return comp_render_fused_code_ex(types, count, list, n, 0);
}

char* comp_render_fused_code_ex(comp_file* const* types, uint32_t count, const uint32_t* list, uint32_t n, uint32_t base)
{
    if (!comp_render_fusable(types, list, n)) return NULL;
    bool any_depth = false;
    for (uint32_t j = 0; j < n; j++) any_depth |= types[list[j]]->uses_opaque_depth;
    sg_str s = { 0 };
    sg_str_append(&s, "#line 1 \"fused traced pass (generated)\"\n");
    if (any_depth) sg_str_appendf(&s, "layout(set = 0, binding = %d) uniform sampler2D sg_opaqueDepth;\n", COMP_BINDING_SCENE_DEPTH);
    sg_str_appendf(&s,
        "layout(location = 0) out vec4 sg_outColor;\n"
        "layout(location = 1) out uvec2 sg_outId;\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "layout(location = 2) out vec4 sg_outNormal;\n"
        "layout(location = 3) out vec4 sg_outAlbedo;\n"
        "layout(location = 4) out vec2 sg_outVelocity;\n"
        "#endif\n"
        "#define SG_RP_FIRST %uu\n#define SG_RP_DIRECT %uu\n#define SG_RP_RESOLVE %uu\n#define SG_RP_CONT %uu\n#define SG_RP_GATED %uu\n",
        COMP_RP_FIRST, COMP_RP_DIRECT, COMP_RP_RESOLVE, COMP_RP_CONT, COMP_RP_GATED);
    sg_str_appendf(&s,
        "uvec4 _sgGPack(SgSurface g)\n{\n"
        "    vec3 n = sgDirFromSbox(g.normal);\n"
        "    n = dot(n, n) > 1e-20 ? normalize(n) : vec3(0.0, 1.0, 0.0);\n"
        "    return uvec4(packUnorm2x16(sgOctEncode(n)), packUnorm4x8(vec4(clamp(g.albedo, 0.0, 1.0), _sgUnlit ? 0.0 : 1.0)),\n"
        "                 packUnorm2x16(vec2(g.roughness, g.metalness)), 1u);\n"
        "}\n"
        "uint _sgGPlane() { return (sg_rp.mode & SG_RP_CONT) != 0u ? %uu : %uu; }\n",
        COMP_ACC_GPLANE, COMP_ACC_GPLANE_LITE);
    /* the memory view: each plane read on first use, written in registers, stored once if a pass would have stored it */
    sg_str_append(&s,
        "uint sg_pix, sg_plane;\n"
        "vec4 sgAccGet(uint f) { return SgAccV4(sg_rp.acc).v[f * sg_plane + sg_pix]; }\n"
        "void sgAccSet(uint f, vec4 v) { SgAccV4(sg_rp.acc).v[f * sg_plane + sg_pix] = v; }\n"
        "uvec4 fz_id; bool fz_idR = false, fz_idW = false;\n"
        "vec4 fz_c; bool fz_cR = false, fz_cW = false; uint fz_cf;\n"
        "vec4 fz_o[3]; bool fz_oR = false, fz_oW = false; uint fz_of;\n"
        "uvec4 fz_g; bool fz_gR = false, fz_gW = false;\n"
        "bool fz_anyPend = false;\n"
        "uvec4 fzId() { if (!fz_idR) { fz_id = SgAccU4(sg_rp.acc).v[sg_plane + sg_pix]; fz_idR = true; } return fz_id; }\n"
        "void fzSetId(uvec4 v) { fz_id = v; fz_idR = true; fz_idW = true; }\n"
        "vec4 fzCf() { if (!fz_cR) { fz_c = sgAccGet(fz_cf); fz_cR = true; } return fz_c; }\n"
        "void fzSetCf(vec4 v) { fz_c = v; fz_cR = true; fz_cW = true; }\n"
        "void fzLoadO() { if (!fz_oR) { fz_o[0] = sgAccGet(fz_of); fz_o[1] = sgAccGet(fz_of + 1u); fz_o[2] = sgAccGet(fz_of + 2u); fz_oR = true; } }\n"
        "void fzSetO(vec4 a, vec4 b, vec4 c) { fz_o[0] = a; fz_o[1] = b; fz_o[2] = c; fz_oR = true; fz_oW = true; }\n"
        "uvec4 fzG() { if (!fz_gR) { fz_g = SgAccU4(sg_rp.acc).v[_sgGPlane() * sg_plane + sg_pix]; fz_gR = true; } return fz_g; }\n"
        "void fzSetG(uvec4 v) { fz_g = v; fz_gR = true; fz_gW = true; }\n"
        "float fz_pixelAngle, fz_opaque; bool fz_unrolled, fz_culled = false;\n");

    char (*names)[COMP_NAME_MAX * 2] = malloc(sizeof *names * 4096);
    if (!names) { sg_str_free(&s); return NULL; }
    for (uint32_t j = 0; j < n; j++) {
        const comp_file* f = types[list[j]];
        const char* T = f->name;
        uint32_t ni = item_names(f->code, names, 4096);
        if (ni == UINT32_MAX) { free(names); sg_str_free(&s); return NULL; }
        sg_str_appendf(&s, "// ---- fused region %u: %s\n", j, T);
        rename_set rs;
        if (!rename_init(&rs, names, ni)) { free(names); sg_str_free(&s); return NULL; }
        for (uint32_t i = 0; i < f->field_count; i++) {
            const comp_field* fl = &f->fields[i];
            if (fl->shared) sg_str_appendf(&s, "#define %s %sZfz%u\n", fl->name, fl->name, j);
            if (fl->type->texture) sg_str_appendf(&s, "#define _sgSlot_%s _sgSlot_%sZfz%u\n", fl->name, fl->name, j);
        }
        char* self = prefix_x(types, count, list[j], COMP_PROG_RENDER_PIXEL, PREFIX_SELF, true);
        sg_str_append(&s, self ? self : "");
        free(self);
        /* the type's code with each of its declared names (its //@item markers included, so the source pruner sees this
           region's items under their own names) renamed */
        rename_append(&s, f->code, &rs, j);
        if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
        sg_str_appendf(&s, "#line 1 \"%s (generated fused OnRenderPixel)\"\n", T);
        /* OnRenderPixel and every [Draw] bool F(ro, rd, hitT, color), in file order (render_code's _sgRenderAll) */
        sg_str all = { 0 };
        sg_str_appendf(&all, "bool _sgRenderAllZfz%u(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)\n{\n    bool r = false;\n"
                            "    _sgRayDir = rd;   /* sgSurface's view direction */\n", j);
        if (f->has_render_fn) sg_str_append(&all, "    if (OnRenderPixel(ro, rd, hitT, color)) r = true;\n");
        for (uint32_t k = 0; k < f->method_count; k++)
            if (f->methods[k].kind == COMP_METHOD_DRAW_RAY) sg_str_appendf(&all, "    if (%s(ro, rd, hitT, color)) r = true;\n", f->methods[k].name);
        sg_str_append(&all, "    return r;\n}\n");
        rename_append(&s, all.data, &rs, j);
        sg_str_free(&all);
        /* the per-type pass body of render_code against the memory view (globals reset to their program-start values) */
        sg_str_appendf(&s,
            "void _sgFzPassZfz%u(bool sg_first, uint sg_level, bool sg_canc, uint sg_pbit, vec3 sg_ro, vec3 sg_rd)\n{\n"
            "    sgOpaqueDistance = %s; _sgUnlit = false; sgFrontFacing = true; _sgViewMark = 0u;\n"
            "    sgPixelAngle = fz_pixelAngle; sgViewUnrolled = fz_unrolled;\n"
            "    float sg_t = 1e30;\n"
            "    vec3 sg_c = vec3(0.0);\n"
            "    uint sg_ent = 0u, sg_fl = 0u;\n"
            "    uvec4 sg_id = uvec4(0u);\n"
            "    if (sg_level > 0u || !sg_first) sg_id = fzId();\n"
            "    sg_ent = sg_id.x;\n"
            "    sg_fl = sg_id.y;\n"
            "    if (sg_level == 1u && sg_first) sg_fl &= ~8u;   /* stale from an earlier frame */\n"
            "    bool sg_pend = sg_canc && (sg_fl & sg_pbit) != 0u && !sg_first;\n"
            "    vec3 sg_pro = vec3(0.0), sg_prd = vec3(0.0), sg_pthr = vec3(0.0);\n"
            "    if (!sg_first) {\n"
            "        vec4 pc = fzCf();\n"
            "        sg_c = pc.rgb; sg_t = pc.a;\n"
            "        if (sg_pend) { fzLoadO(); sg_pro = fz_o[0].xyz; sg_prd = fz_o[1].xyz; sg_pthr = fz_o[2].rgb; }\n"
            "    }\n"
            "    bool sg_drawn = false, sg_contChanged = false;\n"
            "    uint sg_fl0 = sg_fl;\n"
            "    uint sg_ent0 = sg_ent;\n"
            "    uvec4 sg_g = uvec4(0u);\n"
            "    bool sg_gChanged = false;\n"
            "#ifdef SG_COMP_GBUFFER\n"
            "    if (sg_level == 0u && !sg_first) sg_g = fzG();\n"
            "#endif\n"
            "    SgCompBuf_%s sg_b = %s_Buf();\n"
            "    uint sg_n = fz_culled ? 0u : %s_Count();   /* trace bounds: the first type outside its tiles */\n",
            j, f->uses_opaque_depth ? "(sg_level == 0u ? fz_opaque : 1e30)" : "1e30", T, T, T);
        sg_str_appendf(&s,
            "    sgRayLevel = int(sg_level);\n"
            "    sgCanContinue = sg_canc;\n"
            "    for (uint sg_i = 0u; sg_i < sg_n; sg_i++) {\n"
            "        uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n"
            "        if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) continue;\n"
            "        _sgIndex = sg_i;\n"
            "        _sgSlot = sg_b._sgD[sg_i]._sgSlot;\n"
            "        Enabled = true;\n"
            "        bool sg_sel = false;\n"
            "#ifdef SGPU_SCENE_GLSL\n"
            "        bool sg_has = _sgSlot != SG_NONE && _sgSlot < uint(sg_instances.length());\n"
            "        Position = sg_has ? sgToSbox(sg_instances[_sgSlot].position.xyz) : vec3(0.0);\n"
            "        Rotation = sg_has ? sgQuatToSbox(sg_instances[_sgSlot].rotation) : vec4(0.0, 0.0, 0.0, 1.0);\n"
            "        Scale = sg_has ? sgScaleToSbox(sg_instances[_sgSlot].scale.xyz) : vec3(1.0);\n"
            "        sg_sel = sg_has && (sg_instances[_sgSlot].flags & SG_INSTANCE_SELECTED) != 0u;\n"
            "#else\n"
            "        Position = vec3(0.0); Rotation = vec4(0.0, 0.0, 0.0, 1.0); Scale = vec3(1.0);\n"
            "#endif\n"
            "        float sg_tt = sg_t;\n"
            "        vec3 sg_cc = sg_c;\n"
            "        sgBehind = sg_pend ? sg_pthr : vec3(0.0);\n"
            "        _sgContReq = false;\n"
            "        _sgGSurfaceSet = false;\n"
            "        if (_sgRenderAllZfz%u(sg_ro, sg_rd, sg_tt, sg_cc)) {\n"
            "            sg_c = sg_cc;\n"
            "            sg_drawn = true;\n"
            "            if (sg_level == 0u) sg_fl |= 2u;\n"
            "            if (sg_tt < sg_t) {\n"
            "                sg_t = sg_tt;\n"
            "                if (sg_level == 0u) { sg_g = _sgGSurfaceSet ? _sgGPack(_sgGSurface) : uvec4(0u); sg_gChanged = true; }\n"
            "                if (sg_level == 0u) { sg_ent = EntityId; sg_fl = (sg_fl & ~1u) | (sg_sel ? 1u : 0u); }\n"
            "                if (sg_pend || _sgContReq) sg_contChanged = true;\n"
            "                sg_pend = _sgContReq;   /* a nearer surface replaces (or cancels) the pending continuation */\n"
            "                if (sg_pend) { sg_pro = _sgContRo; sg_prd = normalize(_sgContRd); sg_pthr = _sgContThr; }\n"
            "            } else if (sg_pend && sgBehind != sg_pthr) {\n"
            "                sg_pthr = sgBehind;\n"
            "                sg_contChanged = true;\n"
            "            }\n"
            "        }\n"
            "    }\n"
            "#ifdef SG_COMP_GBUFFER\n"
            "    if (sg_level == 0u && (sg_gChanged || sg_first)) fzSetG(sg_g);\n"
            "#endif\n"
            "    if (sg_canc) sg_fl = sg_pend ? (sg_fl | sg_pbit) : (sg_fl & ~sg_pbit);\n"
            "    if (sg_drawn || sg_first) fzSetCf(vec4(sg_c, sg_t));\n"
            "    if (sg_fl != sg_fl0 || sg_ent != sg_ent0 || (sg_first && sg_level == 0u)) fzSetId(uvec4(sg_ent, sg_fl, 0u, 0u));\n"
            "    if (sg_canc && sg_pend && (sg_contChanged || sg_first)) fzSetO(vec4(sg_pro, 1.0), vec4(sg_prd, 0.0), vec4(sg_pthr, 0.0));\n"
            "    fz_anyPend = fz_anyPend || (sg_canc && sg_pend);\n"
            "}\n", j);
        /* close the region */
        rename_free(&rs);
        for (uint32_t i = 0; i < f->field_count; i++) {
            const comp_field* fl = &f->fields[i];
            sg_str_appendf(&s, "#undef %s\n", fl->name);
            if (fl->type->texture) sg_str_appendf(&s, "#undef _sgSlot_%s\n#undef %s_Slot\n", fl->name, fl->name);
        }
        sg_str_append(&s, "#undef EntityId\n#undef sgSetOwnVisible\n#undef Body\n#undef SG_FRAME_USER_HALF\n");
    }
    free(names);
    /* main: render_code's pixel / ray setup, the level's early-out, each type, then the stores */
    sg_str_append(&s,
        "void main()\n{\n"
        "    ivec2 sg_px = min(ivec2(gl_FragCoord.xy), ivec2(sg_frame.viewport.xy) - 1);\n"
        "    sg_pix = uint(sg_px.y) * uint(sg_frame.viewport.x) + uint(sg_px.x);\n"
        "    sg_plane = uint(sg_frame.viewport.x) * uint(sg_frame.viewport.y);\n"
        "    uint sg_level = sg_rp.mode & 3u;\n"
        "    bool sg_cont = (sg_rp.mode & SG_RP_CONT) != 0u;\n"
        "    vec2 sg_ndc = gl_FragCoord.xy * sg_frame.viewport.zw * 2.0 - 1.0;\n"
        "    mat4 sg_P = sg_frame.proj;\n"
        "    bool sg_persp = abs(sg_P[2][3]) > 0.5;\n"
        "    vec3 sg_dv = sg_persp ? vec3((sg_ndc.x + sg_P[2][0]) / sg_P[0][0], (sg_ndc.y + sg_P[2][1]) / sg_P[1][1], -1.0) : vec3(0.0, 0.0, -1.0);\n"
        "    vec3 sg_rdI = normalize(transpose(mat3(sg_frame.view)) * sg_dv);\n"
        "    vec3 sg_roI = sg_frame.cameraPos.xyz;\n"
        "    if (!sg_persp) { vec4 a = sg_frame.invViewProj * vec4(sg_ndc, 1.0, 1.0); sg_roI = a.xyz / a.w; }\n"
        "    vec3 sg_ro = sgToSbox(sg_roI);\n"
        "    vec3 sg_rd = sgDirToSbox(sg_rdI);\n"
        "    fz_pixelAngle = 2.0 / (abs(sg_frame.proj[1][1]) * sg_frame.viewport.y);\n"
        "    fz_unrolled = (sg_rp.mode & 64u) != 0u;   /* COMP_RP_UNROLLED */\n"
        "    fz_opaque = 1e30;\n");
    if (any_depth) sg_str_append(&s,
        "    if (sg_level == 0u) {\n"
        "        float rawDepth = texelFetch(sg_opaqueDepth, sg_px, 0).r;\n"
        "        if (rawDepth > 0.0) {\n"
        "            float vz = (mat3(sg_frame.view) * sg_rdI).z;\n"
        "            float denom = sg_persp ? -(rawDepth + sg_P[2][2]) * vz : sg_P[2][2] * vz;\n"
        "            if (abs(denom) > 1e-12) fz_opaque = max(0.0, (sg_persp ? sg_P[3][2] : rawDepth - 1.0) / denom / SG_INCH);\n"
        "        }\n"
        "    }\n");
    sg_str_append(&s,
        "    bool sg_firstMode = (sg_rp.mode & SG_RP_FIRST) != 0u;\n"
        "    fz_cf = sg_level == 0u ? 0u : sg_level == 1u ? 2u : 3u;   /* colour plane of this level */\n"
        "    fz_of = sg_level == 0u ? 4u : 7u;                           /* its continuation planes */\n"
        "    uint sg_pbit = sg_level == 0u ? 4u : 8u;\n"
        "    bool sg_canc = sg_cont && sg_level < 2u;\n"
        "    if (sg_level > 0u) {\n"
        "        if ((fzId().y & (sg_level == 1u ? 4u : 8u)) == 0u) return;\n"
        "        sg_ro = sgAccGet(sg_level == 1u ? 4u : 7u).xyz;\n"
        "        sg_rd = sgAccGet(sg_level == 1u ? 5u : 8u).xyz;\n"
        "    }\n"
        "    bool sg_gated = sg_level == 0u && (sg_rp.mode & SG_RP_GATED) != 0u;\n");
    /* trace bounds (render_code): push pad != 0 while this render culls at the camera level; the tile word's bit k says
       whether slot k draws at this pixel (the render list index: base + j). A region that doesn't is skipped, the list's
       first type still runs without instances (it starts the accumulators) */
    sg_str_append(&s, "    uint sg_tile = sg_rp.pad != 0u && sg_level == 0u ? sgTraceTile(sg_px) : 0xFFFFFFu;\n");
    for (uint32_t j = 0; j < n; j++) {
        /* the render list's first type starts the accumulators and is never gated (like its own pass); the others, in a
           group starting later too, skip at level 0 while their gate records say asleep */
        if (base + j == 0) {
            sg_str_append(&s, "    fz_culled = (sg_tile & 1u) == 0u;\n");
            sg_str_append(&s, "    _sgFzPassZfz0(sg_firstMode, sg_level, sg_canc, sg_pbit, sg_ro, sg_rd);\n");
            sg_str_append(&s, "    fz_culled = false;\n");
        } else sg_str_appendf(&s,
            "    if (((sg_tile >> %uu) & 1u) != 0u && (!sg_gated || SgArgs(sg_rp.gate).v[%uu] != 0u)) _sgFzPassZfz%u(false, sg_level, sg_canc, sg_pbit, sg_ro, sg_rd);\n",
            base + j, (644u + 4u * (base + j)) + 1u, j);
    }
    sg_str_append(&s,
        "    if (fz_idW) SgAccU4(sg_rp.acc).v[sg_plane + sg_pix] = fz_id;\n"
        "    if (fz_cW) sgAccSet(fz_cf, fz_c);\n"
        "    if (fz_oW) { sgAccSet(fz_of, fz_o[0]); sgAccSet(fz_of + 1u, fz_o[1]); sgAccSet(fz_of + 2u, fz_o[2]); }\n"
        "#ifdef SG_COMP_GBUFFER\n"
        "    if (fz_gW) SgAccU4(sg_rp.acc).v[_sgGPlane() * sg_plane + sg_pix] = fz_g;\n"
        "#endif\n"
        "    /* the next level's draw (indirect: instance count 0 until some pixel continues) */\n"
        "    if (sg_canc && subgroupAny(fz_anyPend) && subgroupElect()) atomicOr(SgArgs(sg_rp.args).v[sg_level * 4u + 1u], 1u);\n"
        "}\n");
    return sg_str_take(&s);
}

/* ------------------------------------------------------------ fused screen programs
 *
 * Adjacent [Draw(AfterLighting)] types in one fullscreen program: each type's screen loop (comp_screen_code's instance
 * loop, file order, px.color chaining) runs in its own region (the fused traced programs' renaming), in the screen
 * list's order, so px.color flows through them in registers instead of a full-screen HDR write, a barrier and a read
 * per type. The result is the chain the separate passes compute, as long as no member but the first samples the scene
 * colour at another pixel (sgSceneColor reads the image as it was before the group: comp_screen_reads_color types
 * start a group). A gated type (push gate != 0 and its gate word 0) is skipped, as its gated pass is. */
bool comp_screen_fusable(const comp_file* f) { return f && f->code && strstr(f->code, "//@item ") != NULL; }
bool comp_screen_reads_color(const comp_file* f) { return f && f->code && strstr(f->code, "sgSceneColor") != NULL; }

char* comp_screen_fused_prefix(comp_file* const* types, uint32_t count, const uint32_t* list, uint32_t n)
{
    if (n < 1) return NULL;
    return prefix_x(types, count, list[0], COMP_PROG_SCREEN, PREFIX_COMMON, true);
}

char* comp_screen_fused_code(comp_file* const* types, uint32_t count, const uint32_t* list, uint32_t n, uint32_t base)
{
    if (n < 1 || n > COMP_FUSED_MAX) return NULL;
    for (uint32_t j = 0; j < n; j++) if (!comp_screen_fusable(types[list[j]])) return NULL;
    sg_str s = { 0 };
    sg_str_append(&s, "#line 1 \"fused screen pass (generated)\"\nlayout(location = 0) out vec4 sg_outColor;\n");
    char (*names)[COMP_NAME_MAX * 2] = malloc(sizeof *names * 4096);
    if (!names) { sg_str_free(&s); return NULL; }
    for (uint32_t j = 0; j < n; j++) {
        const comp_file* f = types[list[j]];
        const char* T = f->name;
        uint32_t ni = item_names(f->code, names, 4096);
        if (ni == UINT32_MAX) { free(names); sg_str_free(&s); return NULL; }
        sg_str_appendf(&s, "// ---- fused screen region %u: %s\n", j, T);
        rename_set rs;
        if (!rename_init(&rs, names, ni)) { free(names); sg_str_free(&s); return NULL; }
        for (uint32_t i = 0; i < f->field_count; i++) {
            const comp_field* fl = &f->fields[i];
            if (fl->shared) sg_str_appendf(&s, "#define %s %sZfz%u\n", fl->name, fl->name, j);
            if (fl->type->texture) sg_str_appendf(&s, "#define _sgSlot_%s _sgSlot_%sZfz%u\n", fl->name, fl->name, j);
        }
        char* self = prefix_x(types, count, list[j], COMP_PROG_SCREEN, PREFIX_SELF, true);
        sg_str_append(&s, self ? self : "");
        free(self);
        rename_append(&s, f->code, &rs, j);
        if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
        sg_str_appendf(&s, "#line 1 \"%s (generated fused screen)\"\n", T);
        /* comp_screen_code's instance loop, its screen functions in file order */
        sg_str body = { 0 };
        sg_str_appendf(&body,
            "void _sgScreenAllZfz%u(inout SgScreenPixel px)\n{\n"
            "    SgCompBuf_%s sg_b = %s_Buf();\n    uint sg_n = %s_Count();\n"
            "    for (uint sg_i = 0u; sg_i < sg_n; sg_i++) {\n"
            "        uint sg_f = sg_b._sgD[sg_i]._sgFlags;\n"
            "        if ((sg_f & (SG_COMP_ALIVE | SG_COMP_ENABLED | SG_COMP_DESTROY)) != (SG_COMP_ALIVE | SG_COMP_ENABLED)) continue;\n"
            "        _sgIndex = sg_i;\n"
            "        _sgSlot = sg_b._sgD[sg_i]._sgSlot;\n"
            "        Enabled = true;\n"
            "#ifdef SGPU_SCENE_GLSL\n"
            "        bool sg_has = _sgSlot != SG_NONE && _sgSlot < uint(sg_instances.length());\n"
            "        Position = sg_has ? sgToSbox(sg_instances[_sgSlot].position.xyz) : vec3(0.0);\n"
            "        Rotation = sg_has ? sgQuatToSbox(sg_instances[_sgSlot].rotation) : vec4(0.0, 0.0, 0.0, 1.0);\n"
            "        Scale = sg_has ? sgScaleToSbox(sg_instances[_sgSlot].scale.xyz) : vec3(1.0);\n"
            "#else\n"
            "        Position = vec3(0.0); Rotation = vec4(0.0, 0.0, 0.0, 1.0); Scale = vec3(1.0);\n"
            "#endif\n", j, T, T, T);
        for (uint32_t k = 0; k < f->method_count; k++) {
            const comp_method* m = &f->methods[k];
            if (m->kind != COMP_METHOD_DRAW_SCREEN) continue;
            if (m->vec3_result) sg_str_appendf(&body, "        px.color = vec4(%s(px), px.color.a);\n", m->name);
            else sg_str_appendf(&body, "        px.color = %s(px);\n", m->name);
        }
        sg_str_append(&body, "    }\n}\n");
        rename_append(&s, body.data, &rs, j);
        sg_str_free(&body);
        rename_free(&rs);
        for (uint32_t i = 0; i < f->field_count; i++) {
            const comp_field* fl = &f->fields[i];
            sg_str_appendf(&s, "#undef %s\n", fl->name);
            if (fl->type->texture) sg_str_appendf(&s, "#undef _sgSlot_%s\n#undef %s_Slot\n", fl->name, fl->name);
        }
        sg_str_append(&s, "#undef EntityId\n#undef sgSetOwnVisible\n#undef Body\n#undef SG_FRAME_USER_HALF\n");
    }
    free(names);
    /* comp_screen_code's main: the pixel, then each region in list order (a gated-off type passes px.color through) */
    sg_str_append(&s,
        "void main()\n{\n"
        "    ivec2 sg_px = ivec2(gl_FragCoord.xy);\n"
        "    SgScreenPixel px;\n"
        "    px.pixel = gl_FragCoord.xy;\n"
        "    px.uv = gl_FragCoord.xy * sg_frame.viewport.zw;\n"
        "    px.color = texelFetch(sg_sceneColorTex, sg_px, 0);\n"
        "    vec2 sg_ndc = px.uv * 2.0 - 1.0;\n"
        "    mat4 sg_P = sg_frame.proj;\n"
        "    bool sg_persp = abs(sg_P[2][3]) > 0.5;\n"
        "    vec3 sg_dv = sg_persp ? vec3((sg_ndc.x + sg_P[2][0]) / sg_P[0][0], (sg_ndc.y + sg_P[2][1]) / sg_P[1][1], -1.0) : vec3(0.0, 0.0, -1.0);\n"
        "    px.viewDir = sgDirToSbox(normalize(transpose(mat3(sg_frame.view)) * sg_dv));\n"
        "    float sg_raw = texelFetch(sg_sceneDepthTex, sg_px, 0).r;\n"
        "    vec3 sg_cam = sgToSbox(sg_frame.cameraPos.xyz);\n"
        "    if (sg_raw <= 0.0) { px.depth = 1e30; px.worldPos = sg_cam + px.viewDir * 1e30; }\n"
        "    else { px.worldPos = sgScreenWorldPos(px.uv); px.depth = length(px.worldPos - sg_cam); }\n"
        "    sgPixelAngle = 2.0 / (abs(sg_frame.proj[1][1]) * sg_frame.viewport.y);\n"
        "    sgViewUnrolled = (sg_frame.counts.w & 64u) != 0u;   /* SCENE_FLAG_UNROLLED */\n"
        "    bool sg_gated = sg_sfp.gate != uvec2(0u);\n");
    for (uint32_t j = 0; j < n; j++)
        sg_str_appendf(&s, "    if (!sg_gated || SgScreenGate(sg_sfp.gate).v[%uu] != 0u) _sgScreenAllZfz%u(px);\n", base + j, j);
    sg_str_append(&s, "    sg_outColor = px.color;\n}\n");
    return sg_str_take(&s);
}
