/* comp_parse.c — component file parser: //@ metadata, [Attr] field declarations, lifecycle detection, default value
   evaluation, std430 layout, schema JSON and instance value IO. */
#include "comp.h"
#include "comp_cpu.h"
#include "comp_gsharp.h"

#include <ctype.h>
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define WIN32_LEAN_AND_MEAN
#include <windows.h>

const char* const comp_event_names[COMP_EV_COUNT] = { "OnStart", "OnFixedUpdate", "OnUpdate", "OnDestroy", "OnPhysicsStep", "OnAnimate" };

static const comp_type_info k_types[] = {
    { "float", "float", COMP_FLOAT, 1, 4, 4 },   { "int", "int", COMP_INT, 1, 4, 4 },
    { "uint", "uint", COMP_UINT, 1, 4, 4 },      { "bool", "bool", COMP_BOOL, 1, 4, 4 },
    { "vec2", "vec2", COMP_FLOAT, 2, 8, 8 },     { "vec3", "vec3", COMP_FLOAT, 3, 16, 12 },  { "vec4", "vec4", COMP_FLOAT, 4, 16, 16 },
    { "ivec2", "ivec2", COMP_INT, 2, 8, 8 },     { "ivec3", "ivec3", COMP_INT, 3, 16, 12 },  { "ivec4", "ivec4", COMP_INT, 4, 16, 16 },
    { "uvec2", "uvec2", COMP_UINT, 2, 8, 8 },    { "uvec3", "uvec3", COMP_UINT, 3, 16, 12 }, { "uvec4", "uvec4", COMP_UINT, 4, 16, 16 },
    { "mat4", "mat4", COMP_FLOAT, 16, 16, 64 },  { "Entity", "uint", COMP_UINT, 1, 4, 4 },
    { "ModelRenderer", "uint", COMP_UINT, 1, 4, 4 }, { "SkinnedModelRenderer", "uint", COMP_UINT, 1, 4, 4 },   /* Entity aliases (mesh draw hooks) */
    { "Texture", "uint", COMP_UINT, 1, 4, 4, COMP_TEX_IMAGE }, { "DataTexture", "uint", COMP_UINT, 1, 4, 4, COMP_TEX_DATA },
};

const comp_type_info* comp_find_type(const char* name)
{
    for (size_t i = 0; i < sizeof k_types / sizeof k_types[0]; i++) if (strcmp(k_types[i].name, name) == 0) return &k_types[i];
    return NULL;
}

static void diagf(sg_str* d, const char* rel, int line, const char* kind, const char* fmt, ...)
{
    if (!d) return;
    char msg[1024];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(msg, sizeof msg, fmt, ap);
    va_end(ap);
    sg_str_appendf(d, "%s:%d: %s: %s\n", rel, line, kind, msg);
}

static bool is_ident_start(char c) { return isalpha((unsigned char)c) || c == '_'; }
static bool is_ident(char c) { return isalnum((unsigned char)c) || c == '_'; }

/* ------------------------------------------------------------------ default value evaluator */

typedef struct eval_ctx { const char* p; const char* end; bool error; } eval_ctx;
typedef struct eval_val { double v[COMP_MAX_VALUES]; uint32_t n; } eval_val;

static void ev_ws(eval_ctx* e) { while (e->p < e->end && isspace((unsigned char)*e->p)) e->p++; }
static bool ev_eat(eval_ctx* e, char c) { ev_ws(e); if (e->p < e->end && *e->p == c) { e->p++; return true; } return false; }
static void ev_expr(eval_ctx* e, eval_val* out);

static void ev_binop(eval_val* a, const eval_val* b, char op, eval_ctx* e)
{
    if (a->n == 0 || b->n == 0) { e->error = true; return; }
    uint32_t n = a->n > b->n ? a->n : b->n;
    if ((a->n != n && a->n != 1) || (b->n != n && b->n != 1)) { e->error = true; return; }
    eval_val r = { .n = n };
    for (uint32_t i = 0; i < n; i++) {
        double x = a->v[a->n == 1 ? 0 : i], y = b->v[b->n == 1 ? 0 : i];
        r.v[i] = op == '+' ? x + y : op == '-' ? x - y : op == '*' ? x * y : (y != 0 ? x / y : 0);
    }
    *a = r;
}

static void ev_primary(eval_ctx* e, eval_val* out)
{
    ev_ws(e);
    out->n = 0;
    if (e->p >= e->end) { e->error = true; return; }
    char c = *e->p;
    if (c == '(') {
        e->p++;
        ev_expr(e, out);
        if (!ev_eat(e, ')')) e->error = true;
        return;
    }
    if (isdigit((unsigned char)c) || c == '.') {
        char* stop;
        double v = strtod(e->p, &stop);
        if (stop == e->p) { e->error = true; return; }
        e->p = stop;
        while (e->p < e->end && (*e->p == 'u' || *e->p == 'U' || *e->p == 'f' || *e->p == 'F' || *e->p == 'l' || *e->p == 'L')) e->p++;
        out->v[0] = v; out->n = 1;
        return;
    }
    if (is_ident_start(c)) {
        char id[32];
        size_t n = 0;
        while (e->p < e->end && is_ident(*e->p) && n < sizeof id - 1) id[n++] = *e->p++;
        id[n] = 0;
        if (strcmp(id, "true") == 0) { out->v[0] = 1; out->n = 1; return; }
        if (strcmp(id, "false") == 0) { out->v[0] = 0; out->n = 1; return; }
        if (strcmp(id, "PI") == 0 || strcmp(id, "M_PI") == 0) { out->v[0] = 3.14159265358979; out->n = 1; return; }
        /* type[N](...) array constructor */
        ev_ws(e);
        if (e->p < e->end && *e->p == '[') { while (e->p < e->end && *e->p != ']') e->p++; if (e->p < e->end) e->p++; }
        if (!ev_eat(e, '(')) { e->error = true; return; }
        eval_val acc = { 0 };
        if (!ev_eat(e, ')')) {
            for (;;) {
                eval_val a;
                ev_expr(e, &a);
                if (e->error) return;
                for (uint32_t i = 0; i < a.n && acc.n < COMP_MAX_VALUES; i++) acc.v[acc.n++] = a.v[i];
                if (ev_eat(e, ',')) continue;
                if (ev_eat(e, ')')) break;
                e->error = true;
                return;
            }
        }
        if (strcmp(id, "radians") == 0 && acc.n >= 1) { for (uint32_t i = 0; i < acc.n; i++) acc.v[i] *= 3.14159265358979 / 180.0; *out = acc; return; }
        if (strcmp(id, "degrees") == 0 && acc.n >= 1) { for (uint32_t i = 0; i < acc.n; i++) acc.v[i] *= 180.0 / 3.14159265358979; *out = acc; return; }
        const comp_type_info* t = comp_find_type(id);
        if (!t) { e->error = true; return; }   /* only constructors, radians() and degrees() are constant */
        if (acc.n == 1 && t->comps > 1) {
            /* broadcast (mat4(x) = diagonal) */
            double x = acc.v[0];
            acc.n = t->comps;
            for (uint32_t i = 0; i < t->comps; i++) acc.v[i] = t->comps == 16 ? ((i % 5) == 0 ? x : 0.0) : x;
        }
        if (t->base != COMP_FLOAT) for (uint32_t i = 0; i < acc.n; i++) acc.v[i] = t->base == COMP_BOOL ? (acc.v[i] != 0) : trunc(acc.v[i]);
        *out = acc;
        return;
    }
    e->error = true;
}

static void ev_unary(eval_ctx* e, eval_val* out)
{
    if (ev_eat(e, '-')) { ev_unary(e, out); for (uint32_t i = 0; i < out->n; i++) out->v[i] = -out->v[i]; return; }
    if (ev_eat(e, '+')) { ev_unary(e, out); return; }
    ev_primary(e, out);
}

static void ev_term(eval_ctx* e, eval_val* out)
{
    ev_unary(e, out);
    for (;;) {
        ev_ws(e);
        if (e->p < e->end && (*e->p == '*' || *e->p == '/')) {
            char op = *e->p++;
            eval_val b;
            ev_unary(e, &b);
            ev_binop(out, &b, op, e);
        } else return;
    }
}

static void ev_expr(eval_ctx* e, eval_val* out)
{
    ev_term(e, out);
    for (;;) {
        ev_ws(e);
        if (e->p < e->end && (*e->p == '+' || *e->p == '-')) {
            char op = *e->p++;
            eval_val b;
            ev_term(e, &b);
            ev_binop(out, &b, op, e);
        } else return;
    }
}

static bool eval_default(const char* text, comp_field* f)
{
    eval_ctx e = { text, text + strlen(text), false };
    eval_val v;
    ev_expr(&e, &v);
    ev_ws(&e);
    if (e.error || e.p != e.end || v.n == 0) return false;
    uint32_t need = f->def_count;
    if (v.n == 1 && need > 1) { for (uint32_t i = 0; i < need; i++) f->def[i] = v.v[0]; return true; }
    if (v.n != need) return false;
    for (uint32_t i = 0; i < need; i++) f->def[i] = v.v[i];
    return true;
}

/* ------------------------------------------------------------------ scanning */

typedef struct scan { char* s; size_t len, i; int line; } scan;

/* "//@ net rollback|sync|local|default [keeplocal] [rate=N] [radius=N] [relevance=Method]" */
static void parse_net_meta(comp_file* f, const char* v)
{
    char tok[96];
    while (*v) {
        while (*v == ' ' || *v == '\t') v++;
        size_t n = 0;
        while (*v && *v != ' ' && *v != '\t' && n < sizeof tok - 1) tok[n++] = *v++;
        tok[n] = 0;
        if (!n) break;
        if (strcmp(tok, "rollback") == 0) f->net_mode = COMP_NET_ROLLBACK;
        else if (strcmp(tok, "sync") == 0) f->net_mode = COMP_NET_SYNC;
        else if (strcmp(tok, "local") == 0) f->net_mode = COMP_NET_LOCAL;
        else if (strcmp(tok, "default") == 0) f->net_mode = COMP_NET_DEFAULT;
        else if (strcmp(tok, "keeplocal") == 0) f->net_keep_local = true;
        else if (strncmp(tok, "rate=", 5) == 0) f->net_rate = (float)atof(tok + 5);
        else if (strncmp(tok, "radius=", 7) == 0) f->net_radius = (float)atof(tok + 7);
        else if (strncmp(tok, "relevance=", 10) == 0) snprintf(f->net_relevance, sizeof f->net_relevance, "%s", tok + 10);
    }
}

/* Skips whitespace, comments and preprocessor lines; collects //@ metadata. */
static void skip_trivia(scan* sc, comp_file* f)
{
    while (sc->i < sc->len) {
        char c = sc->s[sc->i];
        if (c == '\n') { sc->line++; sc->i++; continue; }
        if (isspace((unsigned char)c)) { sc->i++; continue; }
        if (c == '/' && sc->i + 1 < sc->len && sc->s[sc->i + 1] == '/') {
            size_t st = sc->i;
            while (sc->i < sc->len && sc->s[sc->i] != '\n') sc->i++;
            if (f && sc->i - st > 3 && sc->s[st + 2] == '@') {
                char line[512];
                size_t n = sc->i - st - 3;
                if (n >= sizeof line) n = sizeof line - 1;
                memcpy(line, sc->s + st + 3, n);
                line[n] = 0;
                char key[32] = { 0 };
                const char* p = line;
                while (*p == ' ' || *p == '\t') p++;
                size_t k = 0;
                while (is_ident(*p) && k < sizeof key - 1) key[k++] = *p++;
                while (*p == ' ' || *p == '\t') p++;
                char val[256] = { 0 };
                if (*p == '"') { p++; size_t v = 0; while (*p && *p != '"' && v < sizeof val - 1) val[v++] = *p++; }
                else { size_t v = strlen(p); while (v && isspace((unsigned char)p[v - 1])) v--; if (v >= sizeof val) v = sizeof val - 1; memcpy(val, p, v); }
                if (strcmp(key, "title") == 0) snprintf(f->title, sizeof f->title, "%s", val);
                else if (strcmp(key, "category") == 0) snprintf(f->category, sizeof f->category, "%s", val);
                else if (strcmp(key, "icon") == 0) snprintf(f->icon, sizeof f->icon, "%s", val);
                else if (strcmp(key, "description") == 0) snprintf(f->description, sizeof f->description, "%s", val);
                else if (strcmp(key, "order") == 0) f->order = atoi(val);
                else if (strcmp(key, "cpu") == 0) f->cpu = true;
                else if (strcmp(key, "mixed") == 0) f->mixed = true;
                else if (strcmp(key, "net") == 0) parse_net_meta(f, val);
                else if (strcmp(key, "netinput") == 0) {
                    /* the whole line (the field list can be longer than val holds) */
                    size_t L = sc->i - st - 3, at = 0;
                    const char* raw = sc->s + st + 3;
                    while (at < L && (raw[at] == ' ' || raw[at] == '\t')) at++;
                    at += 8;   /* "netinput" */
                    while (at < L && (raw[at] == ' ' || raw[at] == '\t')) at++;
                    free(f->net_input);
                    f->net_input = malloc(L - at + 1);
                    if (f->net_input) {
                        memcpy(f->net_input, raw + at, L - at);
                        f->net_input[L - at] = 0;
                        const char* w = strstr(f->net_input, " words=");
                        const char* b = strstr(f->net_input, " bits=");
                        f->net_input_words = w ? (uint32_t)atoi(w + 7) : 0;
                        f->net_input_bits = b ? (uint32_t)atoi(b + 6) : 0;
                    }
                }
            }
            continue;
        }
        if (c == '/' && sc->i + 1 < sc->len && sc->s[sc->i + 1] == '*') {
            sc->i += 2;
            while (sc->i + 1 < sc->len && !(sc->s[sc->i] == '*' && sc->s[sc->i + 1] == '/')) { if (sc->s[sc->i] == '\n') sc->line++; sc->i++; }
            sc->i += 2;
            continue;
        }
        if (c == '#') {   /* preprocessor line (with continuations) */
            /* #line N ["file"]: the next line is line N (GPU#'s generated GLSL points its fields and functions at .gs lines) */
            size_t d = sc->i + 1;
            while (d < sc->len && (sc->s[d] == ' ' || sc->s[d] == '\t')) d++;
            if (d + 4 < sc->len && strncmp(sc->s + d, "line", 4) == 0 && (sc->s[d + 4] == ' ' || sc->s[d + 4] == '\t')) {
                int n = atoi(sc->s + d + 5);
                if (n > 0) sc->line = n - 1;
            }
            while (sc->i < sc->len && sc->s[sc->i] != '\n') {
                if (sc->s[sc->i] == '\\' && sc->i + 1 < sc->len && sc->s[sc->i + 1] == '\n') { sc->i++; sc->line++; }
                sc->i++;
            }
            continue;
        }
        return;
    }
}

static bool read_ident(scan* sc, char* out, size_t cap)
{
    if (sc->i >= sc->len || !is_ident_start(sc->s[sc->i])) return false;
    size_t n = 0;
    while (sc->i < sc->len && is_ident(sc->s[sc->i])) { if (n < cap - 1) out[n++] = sc->s[sc->i]; sc->i++; }
    out[n] = 0;
    return true;
}

static void blank(scan* sc, size_t from, size_t to)
{
    for (size_t k = from; k < to && k < sc->len; k++) if (sc->s[k] != '\n') sc->s[k] = ' ';
}

/* "[A, B(1, 2), C("x")]" starting at sc->i == '['. */
static bool parse_attrs(scan* sc, comp_field* fld, const char* rel, sg_str* diag)
{
    sc->i++;   /* [ */
    for (;;) {
        skip_trivia(sc, NULL);
        if (sc->i >= sc->len) return false;
        if (sc->s[sc->i] == ']') { sc->i++; return true; }
        if (sc->s[sc->i] == ',') { sc->i++; continue; }
        comp_attr a = { 0 };
        if (!read_ident(sc, a.name, sizeof a.name)) { diagf(diag, rel, sc->line, "error", "expected an attribute name"); return false; }
        skip_trivia(sc, NULL);
        if (sc->i < sc->len && sc->s[sc->i] == '(') {
            sc->i++;
            for (;;) {
                skip_trivia(sc, NULL);
                if (sc->i >= sc->len) return false;
                char c = sc->s[sc->i];
                if (c == ')') { sc->i++; break; }
                if (c == ',') { sc->i++; continue; }
                if (a.argc >= 4) { diagf(diag, rel, sc->line, "error", "too many arguments for attribute %s", a.name); return false; }
                char* dst = a.args[a.argc];
                size_t n = 0;
                if (c == '"') {
                    sc->i++;
                    while (sc->i < sc->len && sc->s[sc->i] != '"') {
                        char ch = sc->s[sc->i++];
                        if (ch == '\\' && sc->i < sc->len) ch = sc->s[sc->i++];
                        if (n < sizeof a.args[0] - 1) dst[n++] = ch;
                    }
                    sc->i++;
                    a.is_string[a.argc] = true;
                } else {
                    while (sc->i < sc->len && sc->s[sc->i] != ',' && sc->s[sc->i] != ')') { if (n < sizeof a.args[0] - 1) dst[n++] = sc->s[sc->i]; sc->i++; }
                    while (n && isspace((unsigned char)dst[n - 1])) n--;
                }
                dst[n] = 0;
                a.argc++;
            }
        }
        if (strcmp(a.name, "Owner") == 0) fld->owner = true;
        if (strcmp(a.name, "Cpu") == 0) fld->cpu_owned = true;
        if (strcmp(a.name, "Shape") == 0) fld->dim_count = 0;
        if (strcmp(a.name, "Predicted") == 0) {
            fld->predicted = true;
            /* Predicted(Tolerance = 50) or Predicted(50) */
            for (int k = 0; k < a.argc; k++) {
                const char* v = a.args[k];
                const char* eq = strchr(v, '=');
                if (eq) v = eq + 1;
                if (!a.is_string[k]) fld->tolerance = (float)atof(v);
            }
        }
        if (strcmp(a.name, "Shape") == 0) for (int k = 0; k < a.argc; k++) fld->dims[fld->dim_count++] = (uint32_t)strtoul(a.args[k], NULL, 10);
        if (strcmp(a.name, "Property") == 0) fld->property = true;
        else if (strcmp(a.name, "State") == 0) fld->state = true;
        else if (strcmp(a.name, "Local") == 0) fld->local = true;
        else if (strcmp(a.name, "Buffer") == 0) fld->buffer = true;
        else if (strcmp(a.name, "Shared") == 0) fld->shared = true;
        else if (strcmp(a.name, "Sync") == 0 || strcmp(a.name, "Net") == 0) { /* accepted (replicated by default) */ }
        else if (strcmp(a.name, "Interpolate") == 0) fld->interpolate = true;
        else if (strcmp(a.name, "FromOwner") == 0) fld->from_owner = true;
        else if (strcmp(a.name, "Reliable") == 0) fld->reliable = true;
        else if (strcmp(a.name, "NetHash") == 0) fld->net_hash = true;
        else if (strcmp(a.name, "SyncRate") == 0) fld->sync_rate = a.argc ? (float)atof(a.args[0]) : 0.0f;
        else {
            static const char* known[] = { "Range", "Step", "Color", "Title", "Group", "Description", "Hide", "ReadOnly", "Order", "Owner", "Predicted", "Cpu",
                                           "Shape", "Filter", "Wrap", "Message", "Rpc", "Draw", "Kernel", "Options",
                                           "Interpolate", "FromOwner", "Reliable", "NetHash", "SyncRate" };
            bool ok = false;
            for (size_t k = 0; k < sizeof known / sizeof known[0]; k++) if (strcmp(known[k], a.name) == 0) ok = true;
            if (!ok) diagf(diag, rel, sc->line, "warning", "unknown attribute '%s' (kept in the schema)", a.name);
        }
        if (fld->attr_count < COMP_MAX_ATTRS) fld->attrs[fld->attr_count++] = a;
    }
}

/* ------------------------------------------------------------------ attributed functions ([Message], [Rpc], [Draw]) */

static const comp_attr* find_attr(const comp_field* fld, const char* name)
{
    for (int a = 0; a < fld->attr_count; a++) if (strcmp(fld->attrs[a].name, name) == 0) return &fld->attrs[a];
    return NULL;
}

/* "To = Owner", "Rpc.Owner", "Owner" -> "Owner" */
static const char* attr_word(const char* v)
{
    const char* eq = strrchr(v, '=');
    if (eq) v = eq + 1;
    const char* dot = strrchr(v, '.');
    if (dot) v = dot + 1;
    while (*v == ' ' || *v == '\t') v++;
    return v;
}

/* sc->i at '(' of `ret name(params)` preceded by the attributes in attrs. Fills a method (or reports why not).
   Leaves sc->i unchanged. Returns false on error. */
static bool parse_method(const scan* sc, comp_file* f, const comp_field* attrs, const char* ret, const char* name, int line,
                         const char* rel, sg_str* diag)
{
    const comp_attr* msg = find_attr(attrs, "Message");
    const comp_attr* rpc = find_attr(attrs, "Rpc");
    const comp_attr* draw = find_attr(attrs, "Draw");
    const comp_attr* kern = find_attr(attrs, "Kernel");
    if (!msg && !rpc && !draw && !kern) {
        diagf(diag, rel, line, "error", "function '%s': attributes on a function must be [Message], [Rpc(...)], [Draw(...)] or [Kernel(...)]", name);
        return false;
    }
    if ((msg != NULL) + (rpc != NULL) + (draw != NULL) + (kern != NULL) > 1) {
        diagf(diag, rel, line, "error", "function '%s': only one of [Message], [Rpc], [Draw] and [Kernel]", name);
        return false;
    }
    if (f->method_count >= COMP_MAX_METHODS) { diagf(diag, rel, line, "error", "too many attributed functions (max %d)", COMP_MAX_METHODS); return false; }
    for (uint32_t k = 0; k < f->method_count; k++)
        if (strcmp(f->methods[k].name, name) == 0) { diagf(diag, rel, line, "error", "function '%s' declared twice (attributed functions can't be overloaded)", name); return false; }
    comp_method m;
    memset(&m, 0, sizeof m);
    snprintf(m.name, sizeof m.name, "%s", name);
    m.line = line;
    m.target_field = -1;
    /* parameters: [qualifiers] type name, ... up to the matching ')' */
    size_t i = sc->i + 1;
    int depth = 0;
    char ptext[COMP_MAX_PARAMS + 1][160];
    uint32_t pn = 0;
    size_t from = i;
    for (; i < sc->len; i++) {
        char c = sc->s[i];
        if (c == '(') depth++;
        else if (c == ')' && depth > 0) depth--;
        else if ((c == ',' || c == ')') && depth == 0) {
            size_t n = i - from;
            if (pn <= COMP_MAX_PARAMS) {
                if (n >= sizeof ptext[0]) n = sizeof ptext[0] - 1;
                memcpy(ptext[pn], sc->s + from, n);
                ptext[pn][n] = 0;
            }
            pn++;
            from = i + 1;
            if (c == ')') break;
        }
    }
    if (pn > COMP_MAX_PARAMS) { diagf(diag, rel, line, "error", "function '%s': too many parameters (max %d)", name, COMP_MAX_PARAMS); return false; }
    char ptype[COMP_MAX_PARAMS][48];
    bool pout[COMP_MAX_PARAMS];
    uint32_t np = 0;
    for (uint32_t k = 0; k < pn; k++) {
        /* tokens of one parameter */
        char words[6][COMP_NAME_MAX];
        int nw = 0;
        const char* p = ptext[k];
        while (*p && nw < 6) {
            while (*p && !is_ident_start(*p)) p++;
            if (!*p) break;
            size_t n = 0;
            while (is_ident(*p)) { if (n < COMP_NAME_MAX - 1) words[nw][n++] = *p; p++; }
            words[nw][n] = 0;
            nw++;
        }
        if (nw == 0) { if (pn == 1) break; diagf(diag, rel, line, "error", "function '%s': empty parameter", name); return false; }
        if (nw == 1 && strcmp(words[0], "void") == 0 && pn == 1) break;
        bool is_out = false;
        int w = 0;
        while (w < nw - 2 && (strcmp(words[w], "in") == 0 || strcmp(words[w], "const") == 0 || strcmp(words[w], "out") == 0 ||
                              strcmp(words[w], "inout") == 0 || strcmp(words[w], "highp") == 0 || strcmp(words[w], "mediump") == 0)) {
            if (words[w][0] == 'o' || words[w][2] == 'o') is_out = true;
            w++;
        }
        if (nw - w != 2) { diagf(diag, rel, line, "error", "function '%s': parameter %u should be 'type name'", name, k + 1); return false; }
        snprintf(ptype[np], sizeof ptype[np], "%s", words[w]);
        pout[np] = is_out;
        snprintf(m.params[np].name, sizeof m.params[np].name, "%s", words[w + 1]);
        np++;
    }
    m.param_count = np;
    if (kern) {
        /* [Kernel(Threads = n, Local = 64, Stage = Tick | AfterPhysics | Frame, Count = Field)]: Threads may come first
           without its name */
        m.kind = COMP_METHOD_KERNEL;
        m.local = 64;
        m.stage = COMP_STAGE_TICK;
        m.count_field = -1;
        if (strcmp(ret, "void") != 0) { diagf(diag, rel, line, "error", "[Kernel] '%s' must return void", name); return false; }
        if (np > 1 || (np == 1 && (pout[0] || (strcmp(ptype[0], "uint") != 0 && strcmp(ptype[0], "int") != 0)))) {
            diagf(diag, rel, line, "error", "[Kernel] '%s': takes no parameter or one 'uint id' (the thread index)", name);
            return false;
        }
        m.takes_id = np == 1;
        for (int a = 0; a < kern->argc; a++) {
            const char* arg = kern->args[a];
            const char* eq = strchr(arg, '=');
            char key[32] = { 0 };
            if (eq) {
                size_t n = 0;
                for (const char* q = arg; q < eq && n < sizeof key - 1; q++) if (!isspace((unsigned char)*q)) key[n++] = *q;
            } else snprintf(key, sizeof key, "%s", a == 0 ? "Threads" : "");
            const char* w = attr_word(arg);
            if (strcmp(key, "Threads") == 0 || strcmp(key, "Local") == 0) {
                char* end = NULL;
                unsigned long v = strtoul(w, &end, 0);
                while (end && (*end == 'u' || *end == 'U' || isspace((unsigned char)*end))) end++;
                if (!end || *end || (v == 0 && key[0] != 'T')) { diagf(diag, rel, line, "error", "[Kernel] '%s': %s must be a positive integer constant", name, key); return false; }
                if (key[0] == 'T') m.threads = (uint32_t)v; else m.local = (uint32_t)v;
            } else if (strcmp(key, "Stage") == 0 || strcmp(key, "Rate") == 0) {
                if (strcmp(w, "Tick") == 0 || strcmp(w, "BeforePhysics") == 0) m.stage = COMP_STAGE_TICK;
                else if (strcmp(w, "AfterPhysics") == 0) m.stage = COMP_STAGE_AFTER_PHYSICS;
                else if (strcmp(w, "Frame") == 0) m.stage = COMP_STAGE_FRAME;
                else if (strcmp(w, "AfterOpaque") == 0) m.stage = COMP_STAGE_AFTER_OPAQUE;
                else if (strcmp(w, "Prelude") == 0) m.stage = COMP_STAGE_PRELUDE;
                else { diagf(diag, rel, line, "error", "[Kernel] '%s': unknown stage '%s' (Tick, AfterPhysics, Frame or AfterOpaque)", name, w); return false; }
            } else if (strcmp(key, "Count") == 0) {
                snprintf(m.count_name, sizeof m.count_name, "%s", w);
            } else {
                diagf(diag, rel, line, "error", "[Kernel] '%s': unknown argument '%s' (Threads, Local, Stage, Count)", name, arg);
                return false;
            }
        }
        /* AfterOpaque without Threads (or Threads = 0): one thread per pixel of the view (comp_kernel_code) */
        if (!m.threads && m.stage != COMP_STAGE_AFTER_OPAQUE) { diagf(diag, rel, line, "error", "[Kernel] '%s' needs Threads = n (threads per instance)", name); return false; }
        if ((m.threads + m.local - 1) / m.local > 65535u) {
            diagf(diag, rel, line, "error", "[Kernel] '%s': %u threads in groups of %u is more than 65535 groups (raise Local)", name, m.threads, m.local);
            return false;
        }
        if (m.local > 1024 || (m.local & (m.local - 1))) { diagf(diag, rel, line, "error", "[Kernel] '%s': Local must be a power of two up to 1024", name); return false; }
        if (f->kernel_count >= COMP_MAX_KERNELS) { diagf(diag, rel, line, "error", "too many [Kernel] functions (max %d)", COMP_MAX_KERNELS); return false; }
        f->kernel_count++;
    } else if (msg || rpc) {
        m.kind = msg ? COMP_METHOD_MESSAGE : COMP_METHOD_RPC;
        if (strcmp(ret, "void") != 0) { diagf(diag, rel, line, "error", "%s '%s' must return void", msg ? "[Message]" : "[Rpc]", name); return false; }
        if (rpc) {
            m.rpc_to = COMP_RPC_ALL;
            if (rpc->argc > 0) {
                const char* to = attr_word(rpc->args[0]);
                if (strcmp(to, "All") == 0) m.rpc_to = COMP_RPC_ALL;
                else if (strcmp(to, "Owner") == 0) m.rpc_to = COMP_RPC_OWNER;
                else if (strcmp(to, "Others") == 0) m.rpc_to = COMP_RPC_OTHERS;
                else if (strcmp(to, "Host") == 0) m.rpc_to = COMP_RPC_HOST;
                else if (strcmp(to, "Unreliable") != 0) { diagf(diag, rel, line, "error", "[Rpc] '%s': unknown target '%s' (Owner, Others, All or Host)", name, to); return false; }
            }
            for (int k = 0; k < rpc->argc; k++) if (strcmp(attr_word(rpc->args[k]), "Unreliable") == 0) m.unreliable = true;
        }
        uint32_t words = 0;
        for (uint32_t k = 0; k < np; k++) {
            const comp_type_info* ti = comp_find_type(ptype[k]);
            if (!ti || ti->texture || ti->comps > 4 || pout[k]) {
                diagf(diag, rel, line, "error", "function '%s': parameter '%s' must be a value of float int uint bool vec2-4 ivec2-4 uvec2-4 or Entity", name, m.params[k].name);
                return false;
            }
            m.params[k].type = ti;
            m.params[k].word = words;
            words += ti->comps;
        }
        if (words > COMP_MSG_ARG_WORDS) {
            diagf(diag, rel, line, "error", "function '%s': its parameters take %u 32-bit words (max %d)", name, words, COMP_MSG_ARG_WORDS);
            return false;
        }
        m.arg_words = words;
        m.id = f->message_count++;
    } else {
        /* arguments: the target (an Entity field, or the screen stage) and the TwoSided flag, in any order */
        const char* arg = "";
        for (int a = 0; a < draw->argc; a++) {
            const char* w = attr_word(draw->args[a]);
            if (strncmp(draw->args[a], "TwoSided", 8) == 0) m.two_sided = strcmp(w, "false") != 0;
            else if (strncmp(draw->args[a], "Trace", 5) == 0) m.trace = strcmp(w, "false") != 0 ? 1 : -1;
            else if (strncmp(draw->args[a], "Deferred", 8) == 0) m.deferred = strcmp(w, "false") != 0;
            else if (!arg[0]) arg = w;
        }
        bool screen_stage = strcmp(arg, "AfterLighting") == 0 || strcmp(arg, "Lighting") == 0;
        if (strcmp(ret, "bool") == 0 && np == 4) {
            m.kind = COMP_METHOD_DRAW_RAY;
            f->has_draw_ray = true;
            f->has_render = true;
        } else if (np == 1 && (strcmp(ptype[0], "SgVertex") == 0 || strcmp(ptype[0], "SgSkinnedVertex") == 0)) {
            m.kind = COMP_METHOD_DRAW_VERTEX;
            if (strcmp(ret, "SgVertexOut") != 0) { diagf(diag, rel, line, "error", "[Draw] vertex function '%s' must return SgVertexOut (return sgProject(position))", name); return false; }
        } else if (np == 1 && strcmp(ptype[0], "SgSurface") == 0) {
            m.kind = COMP_METHOD_DRAW_PIXEL;
        } else if (np == 1 && strcmp(ptype[0], "SgGeometryBounds") == 0) {
            m.kind = COMP_METHOD_DRAW_BOUNDS;
            if (strcmp(ret, "SgGeometryBounds") != 0) { diagf(diag, rel, line, "error", "[Draw] bounds function '%s' must return SgGeometryBounds", name); return false; }
        } else if (np == 1 && strcmp(ptype[0], "SgScreenPixel") == 0) {
            m.kind = COMP_METHOD_DRAW_SCREEN;
            if (arg[0] && !screen_stage) { diagf(diag, rel, line, "error", "[Draw] screen function '%s': unknown stage '%s' (AfterLighting)", name, arg); return false; }
            f->has_screen = true;
        } else {
            diagf(diag, rel, line, "error", "[Draw] '%s': expected SgVertexOut F(SgVertex v), SgGeometryBounds F(SgGeometryBounds bounds), vec4 F(SgSurface s), vec4 F(SgScreenPixel px) or "
                  "bool F(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)", name);
            return false;
        }
        if (m.kind == COMP_METHOD_DRAW_PIXEL || m.kind == COMP_METHOD_DRAW_SCREEN) {
            if (strcmp(ret, "vec3") == 0) m.vec3_result = true;
            else if (strcmp(ret, "vec4") != 0) { diagf(diag, rel, line, "error", "[Draw] '%s' must return vec4 (or vec3): the linear colour", name); return false; }
        }
        if (m.kind == COMP_METHOD_DRAW_VERTEX || m.kind == COMP_METHOD_DRAW_PIXEL || m.kind == COMP_METHOD_DRAW_BOUNDS) {
            if (screen_stage) { diagf(diag, rel, line, "error", "[Draw] '%s': a mesh function names an Entity field, not a stage", name); return false; }
            snprintf(m.target, sizeof m.target, "%s", arg);
            f->has_mesh_draw = true;
        } else if (m.two_sided) {
            diagf(diag, rel, line, "warning", "[Draw] '%s': TwoSided only applies to mesh vertex / pixel functions", name);
        } else if (m.kind == COMP_METHOD_DRAW_RAY && arg[0]) {
            diagf(diag, rel, line, "warning", "[Draw] '%s': render-pixel functions take no argument ('%s' ignored)", name, arg);
        }
    }
    f->methods[f->method_count++] = m;
    return true;
}

static uint32_t align_up(uint32_t v, uint32_t a) { return (v + a - 1) / a * a; }

static void compute_layout(comp_file* f)
{
    uint32_t off = COMP_HEADER_BYTES, align = 4;
    uint32_t loff = 0, lalign = 4;
    uint64_t h = 1469598103934665603ull;
    uint64_t boff = 0, bh = 1469598103934665603ull;
    f->local_count = 0;
    f->shared_bytes = 0;
    for (uint32_t i = 0; i < f->field_count; i++) {
        comp_field* fl = &f->fields[i];
        uint32_t a = fl->type->align;
        if (fl->buffer || fl->shared) {
            /* std430 array stride (vec3: 16); [Buffer] fields 16-aligned within the instance's block */
            uint32_t es = align_up(fl->type->size, a);
            if (fl->type->comps == 3) es = 16;
            uint64_t bytes = (uint64_t)es * (fl->array_len ? fl->array_len : 1);
            fl->stride = es;
            fl->size = (uint32_t)(bytes > 0xFFFFFFFFull ? 0xFFFFFFFFull : bytes);
            if (fl->shared) { fl->offset = 0; f->shared_bytes += fl->size; continue; }
            boff = (boff + 15) & ~15ull;
            fl->offset = (uint32_t)boff;
            boff += bytes;
            char bkey[160];
            snprintf(bkey, sizeof bkey, "B%s:%s:%u:%u;", fl->name, fl->type->name, fl->array_len, fl->offset);
            bh = sg_hash64(bkey, strlen(bkey), bh);
            continue;
        }
        if (fl->local) {
            /* [Local]: its own std430 struct (SgCompL_<Type>), never part of the replicated instance */
            uint32_t ls = fl->array_len ? align_up(fl->type->size, a) : fl->type->size;
            if (fl->array_len && fl->type->comps == 3) ls = 16;
            loff = align_up(loff, a);
            fl->offset = loff;
            fl->stride = ls;
            fl->size = fl->array_len ? ls * fl->array_len : fl->type->size;
            loff += fl->size;
            if (a > lalign) lalign = a;
            f->local_count++;
            char lkey[160];
            snprintf(lkey, sizeof lkey, "L%s:%s:%u:%u;", fl->name, fl->type->name, fl->array_len, fl->offset);
            h = sg_hash64(lkey, strlen(lkey), h);
            continue;
        }
        uint32_t stride = fl->array_len ? align_up(fl->type->size, a) : fl->type->size;
        if (fl->array_len && fl->type->comps == 3) stride = 16;
        off = align_up(off, a);
        fl->offset = off;
        fl->stride = stride;
        fl->size = fl->array_len ? stride * fl->array_len : fl->type->size;
        off += fl->size;
        if (a > align) align = a;
        char key[160];
        snprintf(key, sizeof key, "%s:%s:%u:%u;", fl->name, fl->type->name, fl->array_len, fl->offset);
        h = sg_hash64(key, strlen(key), h);
    }
    f->struct_align = align;
    f->struct_size = align_up(off, align);
    f->local_size = f->local_count ? align_up(loff, lalign) : 0;
    f->layout_hash = h;
    f->buffer_size = boff ? (uint32_t)((boff + 255) & ~255ull) : 0;
    if (boff > 0xFFFFFF00ull) f->buffer_size = 0xFFFFFF00u;   /* (rejected in comp_parse_text) */
    f->buffer_hash = bh;
    /* owner prediction */
    f->owner_word = UINT32_MAX;
    f->hash_word = UINT32_MAX;
    f->predicted_words = 0;
    memset(f->predict_mask, 0, sizeof f->predict_mask);
    uint32_t words = f->struct_size / 4;
    for (uint32_t i = 0; i < f->field_count; i++) {
        comp_field* fl = &f->fields[i];
        if (fl->local || fl->buffer || fl->shared) continue;
        if (fl->owner && f->owner_word == UINT32_MAX) { f->owner_word = fl->offset / 4; f->owner_signed = fl->type->base == COMP_INT; }
        if (fl->net_hash && f->hash_word == UINT32_MAX && !fl->array_len && fl->type->comps == 1) f->hash_word = fl->offset / 4;
        if (!fl->predicted) continue;
        /* only the words the field's values occupy (not std430 padding inside arrays of vec3) */
        uint32_t elems = fl->array_len ? fl->array_len : 1;
        for (uint32_t e = 0; e < elems; e++)
            for (uint32_t c = 0; c < fl->type->comps; c++) {
                uint32_t w = (fl->offset + e * fl->stride + c * 4) / 4;
                if (w < words && w / 32 < sizeof f->predict_mask / 4 && !(f->predict_mask[w / 32] & (1u << (w % 32)))) {
                    f->predict_mask[w / 32] |= 1u << (w % 32);
                    f->predicted_words++;
                }
            }
    }
}

static sg_result parse_text(const char* text, const char* name, const char* rel, comp_file* f, sg_str* diag);

/* a line "//@ cpu" (or "//@ mixed") among the file's metadata comments */
static bool text_has_meta(const char* text, const char* word)
{
    size_t n = strlen(word);
    for (const char* p = strstr(text, "//@"); p; p = strstr(p + 3, "//@")) {
        const char* q = p + 3;
        while (*q == ' ' || *q == '\t') q++;
        if (strncmp(q, word, n) == 0 && !is_ident(q[n]) && (p == text || p[-1] == '\n')) return true;
    }
    return false;
}

/* the fields the CPU side adds are its own */
static void cpu_own_added_fields(comp_file* f, bool all)
{
    for (uint32_t i = 0; i < f->field_count; i++)
        if (all || strncmp(f->fields[i].name, "sgCpu", 5) == 0) f->fields[i].cpu_owned = true;
}

/* A CPU component (comp.h): what was parsed becomes its CPU side, and its GPU side keeps the fields and gets the few
   lines that apply the transform the CPU set. What only a shader can be is an error here. */
static sg_result cpu_split(comp_file* f, const char* rel, sg_str* diag)
{
    int errors = 0;
    const char* gpu_only = f->has_render ? "a render hook (OnRenderPixel / [Draw])" : f->has_audio ? "OnAudio" : f->has_particle ? "OnParticle"
                         : f->has_up ? "OnUpAt" : f->has_body_hook ? "OnPhysicsBody" : f->has_event[COMP_EV_PHYSICS] ? "OnPhysicsStep"
                         : f->has_collision[0] || f->has_collision[1] ? "collision events" : f->kernel_count ? "a [Kernel]"
                         : f->method_count ? "[Message] / [Rpc] / [Draw] functions" : f->has_textures ? "a Texture field"
                         : f->buffer_size ? "a [Buffer] field" : f->shared_bytes ? "a [Shared] field" : f->local_count ? "a [Local] field" : NULL;
    if (gpu_only) { diagf(diag, rel, 1, "error", "a CPU component can't have %s: that runs on the GPU (derive from GpuComponent, or from MixedComponent to have both)", gpu_only); errors++; }
    memcpy(f->cpu_event, f->has_event, sizeof f->cpu_event);
    memset(f->has_event, 0, sizeof f->has_event);
    f->cpu_code = f->code;
    sg_str gpu = { 0 };
    sg_str_append(&gpu, COMP_CPU_APPLY "void OnFixedUpdate() {}\n");
    f->has_event[COMP_EV_FIXED] = true;
    if (f->cpu_event[COMP_EV_UPDATE]) { sg_str_append(&gpu, "void OnUpdate() {}\n"); f->has_event[COMP_EV_UPDATE] = true; }
    f->code = sg_str_take(&gpu);
    f->method_count = f->message_count = 0;
    cpu_own_added_fields(f, true);
    return errors ? SG_ERROR_COMPILE : SG_OK;
}

/* A mixed component (comp.h): the file is both sides' code. The CPU side is found by its function names; the GPU
   side is what was parsed, plus the transform apply and an OnFixedUpdate (OnUpdate) to run it when it has none. */
static sg_result mixed_split(comp_file* f, const char* rel, sg_str* diag)
{
    (void)rel; (void)diag;
    f->cpu = true;
    for (int ev = 0; ev < COMP_EV_COUNT; ev++) {
        const char* name = ev == COMP_EV_START ? "OnCpuStart" : ev == COMP_EV_FIXED ? "OnCpuFixedUpdate" : ev == COMP_EV_UPDATE ? "OnCpuUpdate" : NULL;
        if (!name) continue;
        size_t n = strlen(name);
        for (const char* p = strstr(f->code, name); p && !f->cpu_event[ev]; p = strstr(p + n, name)) {
            const char* q = p + n;
            while (*q == ' ' || *q == '\t') q++;
            if (*q == '(' && (p == f->code || !is_ident(p[-1]))) f->cpu_event[ev] = true;
        }
    }
    f->cpu_code = sg_strdup(f->code);
    sg_str gpu = { 0 };
    sg_str_append(&gpu, f->code);
    sg_str_append(&gpu, "\n#ifndef SGPU_CPU\n" COMP_CPU_APPLY);
    if (!f->has_event[COMP_EV_FIXED]) { sg_str_append(&gpu, "void OnFixedUpdate() {}\n"); f->has_event[COMP_EV_FIXED] = true; }
    if (f->cpu_event[COMP_EV_UPDATE] && !f->has_event[COMP_EV_UPDATE]) { sg_str_append(&gpu, "void OnUpdate() {}\n"); f->has_event[COMP_EV_UPDATE] = true; }
    sg_str_append(&gpu, "#endif\n");
    free(f->code);
    f->code = sg_str_take(&gpu);
    cpu_own_added_fields(f, false);
    return f->cpu_code ? SG_OK : SG_ERROR;
}

/* ---- animation as code (shaders/components/sgpu_anim.glsl, docs/animation.md)
   A file with "SgPoseRef Animate(uint sk, float dt)" animates its GameObject's skinned mesh. The parser gives it the
   library (an #include in front, line numbers kept), the per-instance scratch the library works in ([Buffer] fields:
   poses, kept state, the debug record) and an OnAnimate that runs it. "//@ anim joints=N poses=M" sizes the scratch
   (defaults 96 and 8). A CPU component gets the wrapper only: its scratch is the host's (comp_cpu.c appends the
   library to the C++ source). */
#define COMP_ANIM_JOINTS 96u
#define COMP_ANIM_POSES 8u

static bool text_has_animate(const char* text)
{
    for (const char* p = strstr(text, "SgPoseRef"); p; p = strstr(p + 9, "SgPoseRef")) {
        if (p > text && is_ident(p[-1])) continue;
        const char* q = p + 9;
        if (is_ident(*q)) continue;
        while (*q == ' ' || *q == '\t' || *q == '\r' || *q == '\n') q++;
        if (strncmp(q, "Animate", 7) != 0 || is_ident(q[7])) continue;
        q += 7;
        while (*q == ' ' || *q == '\t') q++;
        if (*q == '(') return true;
    }
    return false;
}

/* "//@ anim joints=96 poses=8 rootmotion=1" (rootmotion: clips keep their root travel; default 0 = in place) */
static void anim_sizes(const char* text, uint32_t* joints, uint32_t* poses, bool* root_motion)
{
    *joints = COMP_ANIM_JOINTS; *poses = COMP_ANIM_POSES; *root_motion = false;
    for (const char* p = strstr(text, "//@"); p; p = strstr(p + 3, "//@")) {
        const char* q = p + 3;
        while (*q == ' ' || *q == '\t') q++;
        if (strncmp(q, "anim", 4) != 0 || is_ident(q[4])) continue;
        const char* e = strchr(q, '\n');
        size_t n = e ? (size_t)(e - q) : strlen(q);
        char line[200];
        if (n >= sizeof line) n = sizeof line - 1;
        memcpy(line, q, n); line[n] = 0;
        const char* j = strstr(line, "joints=");
        const char* k = strstr(line, "poses=");
        if (j) *joints = (uint32_t)strtoul(j + 7, NULL, 10);
        if (k) *poses = (uint32_t)strtoul(k + 6, NULL, 10);
        const char* m = strstr(line, "rootmotion=");
        if (m) *root_motion = strtoul(m + 11, NULL, 10) != 0;
    }
    if (*joints < 1) *joints = 1;
    if (*joints > 1024) *joints = 1024;
    if (*poses < 2) *poses = 2;
    if (*poses > 64) *poses = 64;
}

sg_result comp_parse_text(const char* text, const char* name, const char* rel, comp_file* f, sg_str* diag)
{
    bool mixed = text_has_meta(text, "mixed"), cpu = !mixed && text_has_meta(text, "cpu");
    bool anim = text_has_animate(text);
    if (!cpu && !mixed && !anim) return parse_text(text, name, rel, f, diag);
    uint32_t joints = 0, poses = 0;
    bool root_motion = false;
    sg_str with = { 0 };
    if (anim) {
        anim_sizes(text, &joints, &poses, &root_motion);
        /* (one line, then the file's own numbering again) */
        if (!cpu) sg_str_appendf(&with, "#define SG_ANIM_JOINTS %u\n#define SG_ANIM_POSES %u\n#include \"sgpu_anim.glsl\"\n#line 1\n", joints, poses);
    }
    sg_str_append(&with, text);
    if (cpu || mixed) sg_str_append(&with, COMP_CPU_FIELDS);
    if (anim && cpu)
        sg_str_appendf(&with, "\nvoid OnAnimate() { if (!saBegin(EntityId, iTimeDelta)) return; saSetup(%s, %u, %uu); saEnd(Animate(EntityId, saDelta())); }\n",
                       root_motion ? "true" : "false", poses, joints);
    else if (anim)
        sg_str_appendf(&with,
            "\n%s[Buffer] vec4 sgAnimScratch[%u];\n[Buffer] vec4 sgAnimKeep[%u];\n[Buffer] uint sgAnimDbg[512];\n"
            /* (compute programs only: gsc leaves Animate out of the graphics ones of a type that also draws) */
            "void OnAnimate() {\n#ifdef SGPU_COMPUTE\n if (!saBegin(_sgSlot, iTimeDelta)) return; saSetup(%s, %u, %uu); saEnd(Animate(_sgSlot, saDelta()));\n#endif\n}\n%s",
            mixed ? "#ifndef SGPU_CPU\n" : "", poses * joints * 3u, 4u + joints * 10u, root_motion ? "true" : "false", poses, joints, mixed ? "#endif\n" : "");
    if (!with.data) { memset(f, 0, sizeof *f); return sg_fail(SG_ERROR, "out of memory"); }
    sg_result r = parse_text(with.data, name, rel, f, diag);
    sg_str_free(&with);
    f->has_anim = anim;
    f->anim_joints = joints;
    f->anim_poses = poses;
    if (!cpu && !mixed) return r;
    f->cpu = true;
    f->mixed = mixed;
    sg_result sr = mixed ? mixed_split(f, rel, diag) : cpu_split(f, rel, diag);
    return r ? r : sr;
}

static sg_result parse_text(const char* text, const char* name, const char* rel, comp_file* f, sg_str* diag)
{
    memset(f, 0, sizeof *f);
    snprintf(f->name, sizeof f->name, "%s", name);
    snprintf(f->rel, sizeof f->rel, "%s", rel);
    bool ok_name = is_ident_start(name[0]);
    for (const char* p = name; *p; p++) if (!is_ident(*p)) ok_name = false;
    size_t len = strlen(text);
    char* s = malloc(len + 1);
    if (!s) return sg_fail(SG_ERROR, "out of memory");
    memcpy(s, text, len + 1);
    f->code = s;
    uint32_t field_cap = 32;   /* grows on demand up to COMP_MAX_FIELDS (a comp_field is ~8 KB) */
    f->fields = calloc(field_cap, sizeof *f->fields);
    f->methods = calloc(COMP_MAX_METHODS, sizeof *f->methods);
    if (!f->fields || !f->methods) return sg_fail(SG_ERROR, "out of memory");
    scan sc = { s, len, 0, 1 };
    int depth = 0;
    bool stmt_start = true;
    int errors = 0;
    while (sc.i < sc.len) {
        if (depth == 0 && stmt_start) skip_trivia(&sc, f);
        else {
            /* comments/strings must not confuse brace counting */
            char c = sc.s[sc.i];
            if (c == '/' && sc.i + 1 < sc.len && (sc.s[sc.i + 1] == '/' || sc.s[sc.i + 1] == '*')) { skip_trivia(&sc, NULL); continue; }
            if (c == '#' && (sc.i == 0 || sc.s[sc.i - 1] == '\n')) { skip_trivia(&sc, NULL); continue; }
        }
        if (sc.i >= sc.len) break;
        char c = sc.s[sc.i];
        if (c == '\n') { sc.line++; sc.i++; continue; }
        if (depth == 0 && stmt_start && c == '[') {
            /* [Attr...] type Name ([N])? (= default)? ; */
            size_t start = sc.i;
            int line = sc.line;
            /* (one place more than there may be fields: the head of a method is read into the place after the last one, too) */
            if (f->field_count >= field_cap) {
                uint32_t ncap = field_cap * 2 > COMP_MAX_FIELDS ? COMP_MAX_FIELDS + 1 : field_cap * 2;
                comp_field* nf = realloc(f->fields, (size_t)ncap * sizeof *nf);
                if (!nf) return sg_fail(SG_ERROR, "out of memory");
                memset(nf + field_cap, 0, (size_t)(ncap - field_cap) * sizeof *nf);
                f->fields = nf;
                field_cap = ncap;
            }
            comp_field* fl = &f->fields[f->field_count];
            memset(fl, 0, sizeof *fl);
            fl->line = line;
            if (!parse_attrs(&sc, fl, rel, diag)) { diagf(diag, rel, line, "error", "malformed attribute list"); errors++; break; }
            size_t attr_end = sc.i;
            int attr_line = sc.line;
            skip_trivia(&sc, NULL);
            char type[32] = { 0 };
            if (!read_ident(&sc, type, sizeof type)) { diagf(diag, rel, sc.line, "error", "expected a field type after the attributes"); errors++; break; }
            fl->type = comp_find_type(type);
            skip_trivia(&sc, NULL);
            if (!read_ident(&sc, fl->name, sizeof fl->name)) { diagf(diag, rel, sc.line, "error", "expected a field name after '%s'", type); errors++; break; }
            skip_trivia(&sc, NULL);
            if (sc.i < sc.len && sc.s[sc.i] == '(') {
                /* [Message] / [Rpc] / [Draw] function: only the attribute list is blanked, the function stays as written */
                if (!parse_method(&sc, f, fl, type, fl->name, line, rel, diag)) errors++;
                blank(&sc, start, attr_end);
                sc.i = attr_end;
                sc.line = attr_line;
                stmt_start = true;
                continue;
            }
            if (f->field_count >= COMP_MAX_FIELDS) {
                diagf(diag, rel, line, "error", "too many fields (max %d per component type, a GPU# base class's fields included)", COMP_MAX_FIELDS);
                errors++;
                break;
            }
            if (sc.i < sc.len && sc.s[sc.i] == '[') {
                sc.i++;
                fl->array_len = (uint32_t)strtoul(sc.s + sc.i, NULL, 10);
                while (sc.i < sc.len && sc.s[sc.i] != ']') sc.i++;
                sc.i++;
                if (fl->array_len == 0) { diagf(diag, rel, line, "error", "field '%s': array size must be a positive constant", fl->name); errors++; }
                skip_trivia(&sc, NULL);
            }
            size_t def_from = 0, def_to = 0;
            if (sc.i < sc.len && sc.s[sc.i] == '=') {
                sc.i++;
                def_from = sc.i;
                int pd = 0;
                while (sc.i < sc.len && !(pd == 0 && sc.s[sc.i] == ';')) {
                    if (sc.s[sc.i] == '(') pd++;
                    else if (sc.s[sc.i] == ')') pd--;
                    else if (sc.s[sc.i] == '\n') sc.line++;
                    sc.i++;
                }
                def_to = sc.i;
            }
            if (sc.i >= sc.len || sc.s[sc.i] != ';') { diagf(diag, rel, line, "error", "field '%s': expected ';'", fl->name); errors++; break; }
            sc.i++;
            if (!fl->type) { diagf(diag, rel, line, "error", "field '%s': unsupported type '%s' (float int uint bool vec2-4 ivec2-4 uvec2-4 mat4 Entity Texture DataTexture)", fl->name, type); errors++; }
            if (fl->buffer || fl->shared) {
                /* [Buffer] T Name[N]; (per instance, in the type's buffer blocks) / [Shared] T Name[N]; (workgroup memory) */
                const char* what = fl->buffer ? "[Buffer]" : "[Shared]";
                if (!fl->type) { diagf(diag, rel, line, "error", "field '%s': unsupported type '%s'", fl->name, type); errors++; }
                if (fl->buffer && fl->shared) { diagf(diag, rel, line, "error", "field '%s' can't be both [Buffer] and [Shared]", fl->name); errors++; }
                if (fl->property || fl->state || fl->local || fl->owner || fl->predicted) {
                    diagf(diag, rel, line, "error", "%s field '%s' can't also be [Property], [State], [Local], [Owner] or [Predicted]", what, fl->name);
                    errors++;
                }
                if (def_from) { diagf(diag, rel, line, "error", "%s field '%s' can't have a default (it starts zeroed)", what, fl->name); errors++; }
                if (fl->type && (fl->type->texture || strcmp(fl->type->glsl, "bool") == 0)) {
                    diagf(diag, rel, line, "error", "%s field '%s': use float int uint vec2-4 ivec2-4 uvec2-4 mat4 or Entity (bool and textures can't be)", what, fl->name);
                    errors++;
                }
                if (fl->buffer && !fl->array_len) { diagf(diag, rel, line, "error", "[Buffer] field '%s' must be an array: [Buffer] float %s[n];", fl->name, fl->name); errors++; }
                if (fl->type && (uint64_t)fl->type->comps * (fl->array_len ? fl->array_len : 1) > COMP_MAX_BUFFER_SCALARS) {
                    diagf(diag, rel, line, "error", "field '%s' is too large (max %u scalars)", fl->name, COMP_MAX_BUFFER_SCALARS);
                    errors++;
                }
                for (uint32_t k = 0; k < f->field_count; k++)
                    if (strcmp(f->fields[k].name, fl->name) == 0) { diagf(diag, rel, line, "error", "field '%s' declared twice", fl->name); errors++; }
                blank(&sc, start, sc.i);
                if (fl->type) f->field_count++;
                stmt_start = true;
                continue;
            }
            if (!fl->property && !fl->state && !fl->local) { diagf(diag, rel, line, "error", "field '%s' needs [Property], [State] or [Local]", fl->name); errors++; }
            if (fl->property && fl->state) diagf(diag, rel, line, "warning", "field '%s' is both [Property] and [State]; treated as a property", fl->name);
            if (fl->local && fl->property) { diagf(diag, rel, line, "error", "field '%s' can't be both [Local] and [Property] (a local field is per machine, not saved)", fl->name); errors++; }
            if (fl->local && fl->state) { diagf(diag, rel, line, "warning", "field '%s' is both [Local] and [State]; treated as local (not replicated)", fl->name); fl->state = false; }
            if (fl->local && (fl->owner || fl->predicted)) { diagf(diag, rel, line, "warning", "[Owner]/[Predicted] on [Local] field '%s' ignored", fl->name); fl->owner = fl->predicted = false; }
            {
                static const char* implicit[] = { "Position", "Rotation", "Scale", "Enabled", "EntityId", "ComponentIndex", "InstanceSlot" };
                for (size_t k = 0; k < sizeof implicit / sizeof implicit[0]; k++)
                    if (strcmp(fl->name, implicit[k]) == 0) { diagf(diag, rel, line, "error", "field '%s' hides the implicit member %s; rename it", fl->name, implicit[k]); errors++; }
            }
            for (uint32_t k = 0; k < f->field_count; k++)
                if (strcmp(f->fields[k].name, fl->name) == 0) { diagf(diag, rel, line, "error", "field '%s' declared twice", fl->name); errors++; }
            if (fl->type && fl->type->texture) {
                /* [Property] Texture Name = "path"; (a file path, resolved like project assets) */
                fl->def_count = 1;
                if (fl->array_len) { diagf(diag, rel, line, "error", "field '%s': arrays of %s aren't supported", fl->name, type); errors++; }
                if (!fl->property) { diagf(diag, rel, line, "error", "field '%s': a %s must be a [Property]", fl->name, type); errors++; }
                if (def_from) {
                    const char* a = sc.s + def_from;
                    const char* b = sc.s + def_to;
                    while (a < b && isspace((unsigned char)*a)) a++;
                    while (b > a && isspace((unsigned char)b[-1])) b--;
                    if (b - a >= 2 && *a == '"' && b[-1] == '"') {
                        size_t n = (size_t)(b - a - 2);
                        if (n >= sizeof fl->def_text) n = sizeof fl->def_text - 1;
                        memcpy(fl->def_text, a + 1, n);
                        fl->def_text[n] = 0;
                        fl->has_default = true;
                    } else {
                        diagf(diag, rel, line, "error", "field '%s': the default of a %s is a path in quotes (\"textures/x.png\")", fl->name, type);
                        errors++;
                    }
                }
                f->has_textures = true;
            } else if (fl->type) {
                fl->def_count = fl->type->comps * (fl->array_len ? fl->array_len : 1);
                if (fl->def_count > COMP_MAX_BIG_VALUES) {
                    diagf(diag, rel, line, "error", "field '%s' is too large (%u scalars, max %d)", fl->name, fl->def_count, COMP_MAX_BIG_VALUES);
                    errors++;
                } else if (fl->def_count > COMP_MAX_VALUES && (fl->property || def_from)) {
                    /* defaults are flattened into def[]; properties go through the inspector and the scene file */
                    diagf(diag, rel, line, "error", "field '%s' has %u scalars: a [Property] or a field with a default holds up to %d "
                          "(a [State] or [Local] array without a default up to %d, zero-initialised)", fl->name, fl->def_count,
                          COMP_MAX_VALUES, COMP_MAX_BIG_VALUES);
                    errors++;
                } else if (fl->def_count > COMP_MAX_VALUES) {
                    /* a big zero-initialised array: [State] ones are in every snapshot (delta-encoded against baselines,
                       so data that rarely changes costs little on the wire) */
                    if (fl->state && fl->def_count > 1024)
                        diagf(diag, rel, line, "warning", "[State] field '%s' replicates %u bytes per instance in every snapshot; "
                              "make it [Local] if only this machine needs it", fl->name, fl->def_count * 4u);
                } else if (def_from) {
                    size_t n = def_to - def_from;
                    if (n >= sizeof fl->def_text) n = sizeof fl->def_text - 1;
                    memcpy(fl->def_text, sc.s + def_from, n);
                    fl->def_text[n] = 0;
                    char* t = fl->def_text;
                    while (*t && isspace((unsigned char)*t)) t++;
                    memmove(fl->def_text, t, strlen(t) + 1);
                    size_t L = strlen(fl->def_text);
                    while (L && isspace((unsigned char)fl->def_text[L - 1])) fl->def_text[--L] = 0;
                    fl->has_default = eval_default(fl->def_text, fl);
                    if (!fl->has_default) {
                        diagf(diag, rel, line, "error", "field '%s': default '%s' is not a constant %s%s", fl->name, fl->def_text, type,
                              fl->array_len ? "[]" : "");
                        errors++;
                    }
                }
            }
            blank(&sc, start, sc.i);
            if (fl->type) f->field_count++;
            stmt_start = true;
            continue;
        }
        if (depth == 0 && stmt_start && is_ident_start(c)) {
            /* lifecycle: void OnX ( [void] ) */
            size_t save = sc.i;
            int save_line = sc.line;
            char w1[32], w2[48];
            bool w1_ok = read_ident(&sc, w1, sizeof w1);
            if (w1_ok && strcmp(w1, "vec2") == 0) {
                skip_trivia(&sc, NULL);
                if (read_ident(&sc, w2, sizeof w2) && strcmp(w2, "OnAudio") == 0) {
                    skip_trivia(&sc, NULL);
                    if (sc.i < sc.len && sc.s[sc.i] == '(') f->has_audio = true;
                }
            }
            if (w1_ok && strcmp(w1, "vec3") == 0) {
                skip_trivia(&sc, NULL);
                if (read_ident(&sc, w2, sizeof w2) && strcmp(w2, "OnUpAt") == 0) {
                    skip_trivia(&sc, NULL);
                    if (sc.i < sc.len && sc.s[sc.i] == '(') f->has_up = true;
                }
            }
            if (w1_ok && strcmp(w1, "bool") == 0) {
                skip_trivia(&sc, NULL);
                if (read_ident(&sc, w2, sizeof w2)) {
                    skip_trivia(&sc, NULL);
                    bool call = sc.i < sc.len && sc.s[sc.i] == '(';
                    if (call && strcmp(w2, "OnRenderPixel") == 0) { f->has_render = true; f->has_render_fn = true; }
                    if (call && strcmp(w2, "PhysicsBodyBounds") == 0) f->has_body_bounds = true;
                    if (call && strcmp(w2, "ShouldDraw") == 0) f->has_should_draw = true;
                    if (call && strcmp(w2, "TraceBounds") == 0) {
                        /* bool TraceBounds(out vec3 mins, out vec3 maxs) or bool TraceBounds(int part, out vec3, out vec3) */
                        size_t q = sc.i + 1;
                        while (q < sc.len && isspace((unsigned char)sc.s[q])) q++;
                        bool parts = (q + 4 <= sc.len && strncmp(sc.s + q, "int", 3) == 0 && isspace((unsigned char)sc.s[q + 3])) ||
                                     (q + 5 <= sc.len && strncmp(sc.s + q, "uint", 4) == 0 && isspace((unsigned char)sc.s[q + 4]));
                        if (f->has_trace_bounds && parts != f->trace_parts)
                            diagf(diag, rel, save_line, "warning", "TraceBounds: both forms defined; the (int part, ...) one is used");
                        f->has_trace_bounds = true;
                        f->trace_parts |= parts;
                    }
                }
            }
            if (w1_ok && strcmp(w1, "void") == 0) {
                skip_trivia(&sc, NULL);
                if (read_ident(&sc, w2, sizeof w2)) {
                    for (int ev = 0; ev < COMP_EV_COUNT; ev++) {
                        if (strcmp(w2, comp_event_names[ev]) != 0) continue;
                        skip_trivia(&sc, NULL);
                        if (sc.i < sc.len && sc.s[sc.i] == '(') {
                            size_t q = sc.i + 1;
                            while (q < sc.len && isspace((unsigned char)sc.s[q])) q++;
                            if (q + 4 <= sc.len && strncmp(sc.s + q, "void", 4) == 0) { q += 4; while (q < sc.len && isspace((unsigned char)sc.s[q])) q++; }
                            if (q < sc.len && sc.s[q] == ')') f->has_event[ev] = true;
                            else diagf(diag, rel, save_line, "error", "%s must take no parameters", w2);
                        }
                    }
                    /* void OnCollisionStart(SgCollision c) / OnCollisionStop(SgCollision c): delivered as messages */
                    for (int k = 0; k < 2; k++) {
                        if (strcmp(w2, k ? "OnCollisionStop" : "OnCollisionStart") != 0) continue;
                        skip_trivia(&sc, NULL);
                        if (sc.i < sc.len && sc.s[sc.i] == '(') f->has_collision[k] = true;
                    }
                    /* void OnParticle(inout SgParticle p): per particle of this GameObject's emitters (src/particles) */
                    if (strcmp(w2, "OnParticle") == 0) {
                        skip_trivia(&sc, NULL);
                        if (sc.i < sc.len && sc.s[sc.i] == '(') f->has_particle = true;
                    }
                    /* void OnPhysicsBody(uint body): per (dynamic body, instance) inside the solver's substeps */
                    if (strcmp(w2, "OnPhysicsBody") == 0) {
                        skip_trivia(&sc, NULL);
                        if (sc.i < sc.len && sc.s[sc.i] == '(') f->has_body_hook = true;
                    }
                }
            }
            sc.i = save;
            sc.line = save_line;
            stmt_start = false;
        }
        c = sc.s[sc.i];
        if (c == '{') { depth++; stmt_start = true; }
        else if (c == '}') { depth--; stmt_start = true; }
        else if (c == ';') stmt_start = true;
        else if (c == '"') { sc.i++; while (sc.i < sc.len && sc.s[sc.i] != '"') sc.i++; }
        else if (!isspace((unsigned char)c)) stmt_start = false;
        sc.i++;
    }
    /* [Owner] / [Predicted] rules */
    int owners = 0;
    bool any_predicted = false;
    for (uint32_t i = 0; i < f->field_count; i++) {
        comp_field* fl = &f->fields[i];
        if (fl->owner) {
            owners++;
            if (fl->array_len || fl->type->comps != 1 || (fl->type->base != COMP_INT && fl->type->base != COMP_UINT) || strcmp(fl->type->name, "Entity") == 0) {
                diagf(diag, rel, fl->line, "error", "[Owner] field '%s' must be a single int or uint (the owning player slot)", fl->name);
                errors++;
            }
            if (owners > 1) { diagf(diag, rel, fl->line, "error", "only one [Owner] field per component ('%s')", fl->name); errors++; }
            if (fl->predicted) diagf(diag, rel, fl->line, "warning", "[Owner] field '%s' can't be [Predicted]; ignored", fl->name), fl->predicted = false;
        }
        any_predicted |= fl->predicted;
    }
    if (any_predicted && !owners)
        for (uint32_t i = 0; i < f->field_count; i++)
            if (f->fields[i].predicted) { diagf(diag, rel, f->fields[i].line, "warning", "[Predicted] field '%s' has no effect without an [Owner] field", f->fields[i].name); break; }
    bool any_event = false;
    for (int ev = 0; ev < COMP_EV_COUNT; ev++) any_event |= f->has_event[ev];
    /* [Draw(Field)]: the field must be an Entity (the GameObject whose mesh is drawn); one vertex + one pixel hook per mesh */
    for (uint32_t k = 0; k < f->method_count; k++) {
        comp_method* m = &f->methods[k];
        if (m->kind != COMP_METHOD_DRAW_VERTEX && m->kind != COMP_METHOD_DRAW_PIXEL && m->kind != COMP_METHOD_DRAW_BOUNDS) continue;
        if (m->target[0]) {
            for (uint32_t q = 0; q < f->field_count; q++) if (strcmp(f->fields[q].name, m->target) == 0) m->target_field = (int)q;
            const comp_field* tf = m->target_field >= 0 ? &f->fields[m->target_field] : NULL;
            if (!tf) { diagf(diag, rel, m->line, "error", "[Draw(%s)] '%s': no field named '%s'", m->target, m->name, m->target); errors++; continue; }
            if (tf->array_len || tf->local || strcmp(tf->type->glsl, "uint") != 0 ||
                (strcmp(tf->type->name, "Entity") != 0 && strcmp(tf->type->name, "ModelRenderer") != 0 && strcmp(tf->type->name, "SkinnedModelRenderer") != 0)) {
                diagf(diag, rel, m->line, "error", "[Draw(%s)] '%s': '%s' must be an Entity field (the GameObject whose mesh is drawn)", m->target, m->name, m->target);
                errors++;
            }
        }
        for (uint32_t q = 0; q < k; q++)
            if (f->methods[q].kind == m->kind && strcmp(f->methods[q].target, m->target) == 0) {
                diagf(diag, rel, m->line, "error", "[Draw%s%s%s] '%s': this mesh already has a %s function ('%s')", m->target[0] ? "(" : "", m->target,
                      m->target[0] ? ")" : "", m->name, m->kind == COMP_METHOD_DRAW_VERTEX ? "vertex" : m->kind == COMP_METHOD_DRAW_BOUNDS ? "bounds" : "pixel", f->methods[q].name);
                errors++;
            }
    }
    for (uint32_t k = 0; k < f->method_count; k++)
        for (int ev = 0; ev < COMP_EV_COUNT; ev++)
            if (strcmp(f->methods[k].name, comp_event_names[ev]) == 0 || strcmp(f->methods[k].name, "OnRenderPixel") == 0) {
                diagf(diag, rel, f->methods[k].line, "error", "'%s' is a lifecycle function; it can't carry [Message]/[Rpc]/[Draw]", f->methods[k].name);
                errors++;
                break;
            }
    /* OnCollisionStart / OnCollisionStop: synthetic [Message]s (_sgCollisionStart(other entity, own body, other body,
       point, normal, speed, impulse) = 11 words, _sgCollisionStop(other, body, other body)) whose bodies build the
       SgCollision and call the user's function; the collide program (comp_collide_code) sends them from the physics
       step's contact events. Appended to the code, after the user's functions. */
    for (int k = 0; k < 2; k++) {
        if (!f->has_collision[k]) continue;
        if (f->method_count >= COMP_MAX_METHODS) { diagf(diag, rel, 1, "error", "too many attributed functions (max %d)", COMP_MAX_METHODS); errors++; break; }
        comp_method* m = &f->methods[f->method_count++];
        memset(m, 0, sizeof *m);
        snprintf(m->name, sizeof m->name, "%s", k ? "_sgCollisionStop" : "_sgCollisionStart");
        m->kind = COMP_METHOD_MESSAGE;
        m->synthetic = true;
        m->target_field = -1;
        static const char* pn[7] = { "sg_other", "sg_body", "sg_otherBody", "sg_point", "sg_normal", "sg_speed", "sg_impulse" };
        static const char* pt[7] = { "uint", "uint", "uint", "vec3", "vec3", "float", "float" };
        uint32_t np = k ? 3 : 7, words = 0;
        for (uint32_t q = 0; q < np; q++) {
            snprintf(m->params[q].name, sizeof m->params[q].name, "%s", pn[q]);
            m->params[q].type = comp_find_type(pt[q]);
            m->params[q].word = words;
            words += m->params[q].type->comps;
        }
        m->param_count = np;
        m->arg_words = words;
        m->id = f->message_count++;
        char wrap[640];
        if (k == 0)
            snprintf(wrap, sizeof wrap,
                "\n#if defined(SGPU_COMPUTE) && !defined(SG_COMP_AUDIO)\nvoid _sgCollisionStart(uint sg_other, uint sg_body, uint sg_otherBody, vec3 sg_point, vec3 sg_normal, float sg_speed, float sg_impulse)\n"
                "{ OnCollisionStart(sgCollision(EntityId, sg_body, sg_other, sg_otherBody, sg_point, sg_normal, sg_speed, sg_impulse)); }\n#endif\n");
        else
            snprintf(wrap, sizeof wrap,
                "\n#if defined(SGPU_COMPUTE) && !defined(SG_COMP_AUDIO)\nvoid _sgCollisionStop(uint sg_other, uint sg_body, uint sg_otherBody)\n"
                "{ OnCollisionStop(sgCollision(EntityId, sg_body, sg_other, sg_otherBody, vec3(0.0), vec3(0.0), 0.0, 0.0)); }\n#endif\n");
        size_t cl = strlen(f->code), wl = strlen(wrap);
        char* nc = realloc(f->code, cl + wl + 1);
        if (!nc) { errors++; break; }
        memcpy(nc + cl, wrap, wl + 1);
        f->code = nc;
    }
    /* a GameObject that shows or hides itself: straight to its own record (comp_codegen.c sgSetOwnVisible). In place,
       padded with blanks, so no line or column moves */
    if (f->code && f->code != f->cpu_code) {
        static const char any[] = "sgSetEntityVisible(EntityId,", own[] = "sgSetOwnVisible(";
        for (char* p = f->code; (p = strstr(p, any)) != NULL; p += sizeof any - 1) {
            memset(p, ' ', sizeof any - 1);
            memcpy(p, own, sizeof own - 1);
        }
    }
    /* [Kernel(Count = Field)]: an int / uint scalar field of the type (not [Shared] / [Buffer]) */
    for (uint32_t k = 0; k < f->method_count; k++) {
        comp_method* m = &f->methods[k];
        if (m->kind != COMP_METHOD_KERNEL || !m->count_name[0]) continue;
        for (uint32_t q = 0; q < f->field_count; q++) if (strcmp(f->fields[q].name, m->count_name) == 0) m->count_field = (int)q;
        const comp_field* cf = m->count_field >= 0 ? &f->fields[m->count_field] : NULL;
        if (!cf || cf->array_len || cf->buffer || cf->shared || cf->type->comps != 1 || (cf->type->base != COMP_INT && cf->type->base != COMP_UINT) || cf->type->texture) {
            diagf(diag, rel, m->line, "error", "[Kernel(Count = %s)] '%s': '%s' must be an int or uint field of the component", m->count_name, m->name, m->count_name);
            errors++;
        }
    }
    if (f->has_body_bounds && !f->has_body_hook)
        diagf(diag, rel, 1, "warning", "PhysicsBodyBounds has no effect without OnPhysicsBody");
    if (f->has_trace_bounds && !f->has_render)
        diagf(diag, rel, 1, "warning", "TraceBounds has no effect without OnRenderPixel or a [Draw] ray method");
    f->uses_barrier = strstr(text, "barrier(") != NULL || strstr(text, "Barrier(") != NULL;
    f->is_component = f->field_count > 0 || any_event || f->has_render || f->has_up || f->has_audio || f->has_particle || f->method_count > 0 ||
                      f->has_body_hook;
    f->continues = f->has_render && strstr(text, "sgContinueRay") != NULL;
    f->uses_opaque_depth = f->has_render && strstr(text, "sgOpaqueDistance") != NULL;
    f->uses_contacts = strstr(text, "sgContactFirst") != NULL || strstr(text, "sgContactCount") != NULL;
    {
        static const char* gb[] = { "sgSceneNormal", "sgSceneRoughness", "sgSceneMetalness", "sgSceneAlbedo", "sgSceneVelocity",
                                    "sgScenePrevious", "sgSceneHistory", "sgWorldToPreviousScreen", "sgPreviousCameraPos",
                                    "sgSceneGBuffer", "sgSetGBuffer", "AfterOpaque" };
        for (size_t i = 0; i < sizeof gb / sizeof gb[0]; i++) f->uses_gbuffer |= strstr(text, gb[i]) != NULL;
        f->uses_ray = strstr(text, "sgSceneTrace") != NULL || strstr(text, "sgSceneOccluded") != NULL;
    }
    if (f->is_component && !ok_name) { diagf(diag, rel, 1, "error", "component file name '%s' is not a valid identifier", name); errors++; }
    if (!f->title[0]) {
        /* "MyThing" -> "My Thing" */
        size_t n = 0;
        for (const char* p = f->name; *p && n < sizeof f->title - 2; p++) {
            if (p != f->name && isupper((unsigned char)*p) && islower((unsigned char)p[-1])) f->title[n++] = ' ';
            f->title[n++] = *p;
        }
        f->title[n] = 0;
    }
    compute_layout(f);
    if (f->shared_bytes > COMP_MAX_SHARED_BYTES) {
        diagf(diag, rel, 1, "error", "the [Shared] fields take %u bytes of workgroup memory (max %u)", f->shared_bytes, COMP_MAX_SHARED_BYTES);
        errors++;
    }
    {
        uint64_t total = 0;
        for (uint32_t i = 0; i < f->field_count; i++) if (f->fields[i].buffer) total += (uint64_t)f->fields[i].stride * f->fields[i].array_len;
        if (total > COMP_MAX_BUFFER_BYTES) {
            diagf(diag, rel, 1, "error", "the [Buffer] fields take %llu bytes per instance (max %llu)", (unsigned long long)total, (unsigned long long)COMP_MAX_BUFFER_BYTES);
            errors++;
        }
    }
    return errors ? SG_ERROR_COMPILE : SG_OK;
}

sg_result comp_parse_file(const char* path, const char* rel, comp_file* f, sg_str* diag)
{
    size_t size = 0;
    char* text = sg_read_file(path, &size);
    if (!text) { memset(f, 0, sizeof *f); return sg_fail(SG_ERROR_IO, "can't read %s", path); }
    char name[COMP_NAME_MAX];
    const char* base = path;
    for (const char* p = path; *p; p++) if (*p == '/' || *p == '\\') base = p + 1;
    snprintf(name, sizeof name, "%s", base);
    char* dot = strrchr(name, '.');
    if (dot) *dot = 0;
    sg_result r = comp_parse_text(text, name, rel, f, diag);
    free(text);
    snprintf(f->path, sizeof f->path, "%s", path);
    f->mtime = sg_file_mtime(path);
    return r;
}

void comp_file_free(comp_file* f)
{
    if (!f) return;
    free(f->cpu_code);
    free(f->net_input);
    free(f->fields);
    free(f->methods);
    free(f->code);
    memset(f, 0, sizeof *f);
}

void comp_files_free(comp_file* files, uint32_t count)
{
    for (uint32_t i = 0; i < count; i++) comp_file_free(&files[i]);
    free(files);
}

/* ------------------------------------------------------------------ schema */

static cJSON* value_json(const comp_field* f, const double* v)
{
    uint32_t comps = f->type->comps;
    uint32_t n = f->array_len ? f->array_len : 1;
    cJSON* outer = f->array_len ? cJSON_CreateArray() : NULL;
    for (uint32_t e = 0; e < n; e++) {
        const double* p = v + (size_t)e * comps;
        cJSON* item;
        if (comps == 1) item = f->type->base == COMP_BOOL ? cJSON_CreateBool(p[0] != 0) : cJSON_CreateNumber(p[0]);
        else {
            item = cJSON_CreateArray();
            for (uint32_t c = 0; c < comps; c++) cJSON_AddItemToArray(item, cJSON_CreateNumber(p[c]));
        }
        if (!outer) return item;
        cJSON_AddItemToArray(outer, item);
    }
    return outer;
}

cJSON* comp_schema(const comp_file* f)
{
    cJSON* o = cJSON_CreateObject();
    cJSON_AddStringToObject(o, "type", f->name);
    cJSON_AddStringToObject(o, "file", f->rel);
    cJSON_AddStringToObject(o, "title", f->title);
    cJSON_AddStringToObject(o, "category", f->category);
    cJSON_AddStringToObject(o, "icon", f->icon);
    cJSON_AddStringToObject(o, "description", f->description);
    cJSON_AddNumberToObject(o, "order", f->order);
    cJSON_AddStringToObject(o, "runs", f->mixed ? "mixed" : f->cpu ? "cpu" : "gpu");   /* where its code runs (engine2) */
    cJSON* ev = cJSON_AddArrayToObject(o, "events");
    for (int e = 0; e < COMP_EV_COUNT; e++) if (f->has_event[e]) cJSON_AddItemToArray(ev, cJSON_CreateString(comp_event_names[e]));
    if (f->has_render) cJSON_AddItemToArray(ev, cJSON_CreateString("OnRenderPixel"));
    if (f->has_up) cJSON_AddItemToArray(ev, cJSON_CreateString("OnUpAt"));
    if (f->has_audio) cJSON_AddItemToArray(ev, cJSON_CreateString("OnAudio"));
    if (f->has_particle) cJSON_AddItemToArray(ev, cJSON_CreateString("OnParticle"));
    if (f->has_collision[0]) cJSON_AddItemToArray(ev, cJSON_CreateString("OnCollisionStart"));
    if (f->has_collision[1]) cJSON_AddItemToArray(ev, cJSON_CreateString("OnCollisionStop"));
    if (f->has_body_hook) cJSON_AddItemToArray(ev, cJSON_CreateString("OnPhysicsBody"));
    if (f->local_size) cJSON_AddNumberToObject(o, "localSize", f->local_size);
    if (f->method_count) {
        static const char* kinds[] = { "", "message", "rpc", "vertex", "pixel", "renderPixel", "screen", "kernel", "bounds" };
        static const char* tos[] = { "All", "Owner", "Others", "Host" };
        cJSON* ms = cJSON_AddArrayToObject(o, "functions");   /* attributed: message, rpc, vertex, pixel, renderPixel, screen */
        for (uint32_t k = 0; k < f->method_count; k++) {
            const comp_method* m = &f->methods[k];
            if (m->synthetic) continue;
            cJSON* j = cJSON_CreateObject();
            cJSON_AddStringToObject(j, "name", m->name);
            cJSON_AddStringToObject(j, "kind", kinds[m->kind]);
            cJSON_AddNumberToObject(j, "line", m->line);
            if (m->kind == COMP_METHOD_RPC) cJSON_AddStringToObject(j, "to", tos[m->rpc_to]);
            if (m->kind == COMP_METHOD_KERNEL) {
                static const char* stages[] = { "Tick", "AfterPhysics", "Frame", "AfterOpaque", "Prelude" };
                cJSON_AddNumberToObject(j, "threads", m->threads);
                cJSON_AddNumberToObject(j, "local", m->local);
                cJSON_AddStringToObject(j, "stage", stages[m->stage]);
                if (m->count_name[0]) cJSON_AddStringToObject(j, "count", m->count_name);
            }
            if (m->kind == COMP_METHOD_MESSAGE || m->kind == COMP_METHOD_RPC) {
                cJSON_AddNumberToObject(j, "id", m->id);
                cJSON* ps = cJSON_AddArrayToObject(j, "params");
                for (uint32_t q = 0; q < m->param_count; q++) {
                    cJSON* pj = cJSON_CreateObject();
                    cJSON_AddStringToObject(pj, "name", m->params[q].name);
                    cJSON_AddStringToObject(pj, "type", m->params[q].type->name);
                    cJSON_AddItemToArray(ps, pj);
                }
            }
            if (m->kind == COMP_METHOD_DRAW_VERTEX || m->kind == COMP_METHOD_DRAW_PIXEL || m->kind == COMP_METHOD_DRAW_BOUNDS) cJSON_AddStringToObject(j, "target", m->target);
            if (m->kind == COMP_METHOD_DRAW_SCREEN) cJSON_AddStringToObject(j, "stage", "AfterLighting");
            cJSON_AddItemToArray(ms, j);
        }
    }
    cJSON_AddNumberToObject(o, "size", f->struct_size);
    if (f->owner_word != UINT32_MAX) cJSON_AddNumberToObject(o, "ownerWord", f->owner_word);
    /* networking (docs/multiplayer.md; the editor's Network inspector section) */
    {
        static const char* modes[] = { "default", "rollback", "sync", "local" };
        cJSON_AddStringToObject(o, "net", modes[f->net_mode & 3]);
        if (f->net_keep_local) cJSON_AddTrueToObject(o, "netKeepLocal");
        if (f->net_rate > 0) cJSON_AddNumberToObject(o, "netRate", f->net_rate);
        if (f->net_radius > 0) cJSON_AddNumberToObject(o, "netRadius", f->net_radius);
        if (f->net_relevance[0]) cJSON_AddStringToObject(o, "netRelevance", f->net_relevance);
        if (f->hash_word != UINT32_MAX) cJSON_AddNumberToObject(o, "hashWord", f->hash_word);
        for (uint32_t i = 0; i < f->field_count; i++)
            if (f->fields[i].owner && !f->fields[i].local) { cJSON_AddStringToObject(o, "owner", f->fields[i].name); break; }
        if (f->net_input) {
            /* "Cmd words=1 bits=6 fields=Keys:int:5,Fire:bool:1,Move:v2:8:-1:1" */
            cJSON* ni = cJSON_AddObjectToObject(o, "netInput");
            char name[COMP_NAME_MAX] = { 0 };
            size_t n = 0;
            while (f->net_input[n] && f->net_input[n] != ' ' && n < sizeof name - 1) { name[n] = f->net_input[n]; n++; }
            cJSON_AddStringToObject(ni, "name", name);
            cJSON_AddNumberToObject(ni, "words", f->net_input_words);
            cJSON_AddNumberToObject(ni, "bits", f->net_input_bits);
            cJSON* arr = cJSON_AddArrayToObject(ni, "fields");
            const char* fl = strstr(f->net_input, " fields=");
            uint32_t bit = 0;
            for (const char* p = fl ? fl + 8 : NULL; p && *p;) {
                const char* e = strchr(p, ',');
                size_t len = e ? (size_t)(e - p) : strlen(p);
                char part[160];
                if (len >= sizeof part) len = sizeof part - 1;
                memcpy(part, p, len);
                part[len] = 0;
                char* fs[5] = { part, NULL, NULL, NULL, NULL };
                int k = 1;
                for (char* c = part; *c && k < 5; c++) if (*c == ':') { *c = 0; fs[k++] = c + 1; }
                cJSON* fj = cJSON_CreateObject();
                cJSON_AddStringToObject(fj, "name", fs[0]);
                cJSON_AddStringToObject(fj, "type", fs[1] ? fs[1] : "");
                int bits = fs[2] ? atoi(fs[2]) : 32, comps = fs[1] && fs[1][0] == 'f' && fs[1][1] >= '2' && fs[1][1] <= '4' ? fs[1][1] - '0' : 1;
                cJSON_AddNumberToObject(fj, "bits", bits);
                cJSON_AddNumberToObject(fj, "offset", bit);
                if (fs[3] && fs[4]) { cJSON_AddNumberToObject(fj, "min", atof(fs[3])); cJSON_AddNumberToObject(fj, "max", atof(fs[4])); }
                cJSON_AddItemToArray(arr, fj);
                bit += (uint32_t)(bits * comps);
                p = e ? e + 1 : NULL;
            }
        }
    }
    if (f->predicted_words) {
        cJSON* m = cJSON_AddArrayToObject(o, "predictedMask");
        for (uint32_t w = 0; w < (f->struct_size / 4 + 31) / 32; w++)
            cJSON_AddItemToArray(m, cJSON_CreateNumber(w < sizeof f->predict_mask / 4 ? f->predict_mask[w] : 0));
    }
    cJSON* fields = cJSON_AddArrayToObject(o, "fields");
    cJSON* buffers = NULL;
    for (uint32_t i = 0; i < f->field_count; i++) {
        const comp_field* fl = &f->fields[i];
        if (fl->shared) continue;
        if (fl->buffer) {
            /* [Buffer] fields: GPU data, not values (no inspector, no defaults) */
            if (!buffers) buffers = cJSON_AddArrayToObject(o, "buffers");
            cJSON* b = cJSON_CreateObject();
            cJSON_AddStringToObject(b, "name", fl->name);
            cJSON_AddStringToObject(b, "type", fl->type->name);
            cJSON_AddNumberToObject(b, "array", fl->array_len);
            cJSON_AddNumberToObject(b, "line", fl->line);
            cJSON_AddItemToArray(buffers, b);
            continue;
        }
        cJSON* j = cJSON_CreateObject();
        cJSON_AddStringToObject(j, "name", fl->name);
        cJSON_AddStringToObject(j, "type", fl->type->name);
        cJSON_AddStringToObject(j, "glsl", fl->type->glsl);
        if (fl->array_len) cJSON_AddNumberToObject(j, "array", fl->array_len);
        cJSON_AddStringToObject(j, "kind", fl->property ? "property" : fl->local ? "local" : "state");
        if (fl->owner) cJSON_AddTrueToObject(j, "owner");
        if (fl->predicted) { cJSON_AddTrueToObject(j, "predicted"); if (fl->tolerance > 0) cJSON_AddNumberToObject(j, "tolerance", fl->tolerance); }
        if (!fl->local) {   /* "net": how it travels (absent = this machine only) */
            cJSON* nj = cJSON_AddObjectToObject(j, "net");
            cJSON_AddBoolToObject(nj, "sync", true);
            cJSON_AddBoolToObject(nj, "interpolate", fl->interpolate);
            cJSON_AddBoolToObject(nj, "fromOwner", fl->from_owner);
            cJSON_AddBoolToObject(nj, "predicted", fl->predicted);
            if (fl->reliable) cJSON_AddTrueToObject(nj, "reliable");
            if (fl->net_hash) cJSON_AddTrueToObject(nj, "hash");
            if (fl->sync_rate > 0) cJSON_AddNumberToObject(nj, "rate", fl->sync_rate);
        }
        if (fl->type->texture) cJSON_AddStringToObject(j, "default", fl->def_text);
        else if (fl->def_count > COMP_MAX_VALUES) {
            double* z = calloc(fl->def_count, sizeof *z);
            if (z) { cJSON_AddItemToObject(j, "default", value_json(fl, z)); free(z); }
        }
        else cJSON_AddItemToObject(j, "default", value_json(fl, fl->def));
        if (fl->def_text[0]) cJSON_AddStringToObject(j, "defaultText", fl->def_text);
        cJSON_AddNumberToObject(j, "offset", fl->offset);
        cJSON_AddNumberToObject(j, "line", fl->line);
        /* an enum field (GPU#): Options("Walk=0;Run=1", ...) -> "options": [{"name": "Walk", "value": 0}, ...] */
        cJSON* options = NULL;
        for (int a = 0; a < fl->attr_count; a++) {
            const comp_attr* at = &fl->attrs[a];
            if (strcmp(at->name, "Options") != 0) continue;
            if (!options) options = cJSON_AddArrayToObject(j, "options");
            for (int k = 0; k < at->argc; k++) {
                char buf[160];
                snprintf(buf, sizeof buf, "%s", at->args[k]);
                for (char* item = buf; item && *item;) {
                    char* next = strchr(item, ';');
                    if (next) *next++ = 0;
                    char* eq = strchr(item, '=');
                    cJSON* opt = cJSON_CreateObject();
                    if (eq) *eq = 0;
                    cJSON_AddStringToObject(opt, "name", item);
                    cJSON_AddNumberToObject(opt, "value", eq ? atof(eq + 1) : (double)cJSON_GetArraySize(options));
                    cJSON_AddItemToArray(options, opt);
                    item = next;
                }
            }
        }
        cJSON* attrs = cJSON_AddObjectToObject(j, "attributes");
        for (int a = 0; a < fl->attr_count; a++) {
            const comp_attr* at = &fl->attrs[a];
            if (strcmp(at->name, "Options") == 0) continue;
            if (at->argc == 0) { cJSON_AddTrueToObject(attrs, at->name); continue; }
            if (at->argc == 1) {
                if (at->is_string[0]) cJSON_AddStringToObject(attrs, at->name, at->args[0]);
                else cJSON_AddNumberToObject(attrs, at->name, atof(at->args[0]));
                continue;
            }
            cJSON* arr = cJSON_AddArrayToObject(attrs, at->name);
            for (int k = 0; k < at->argc; k++)
                cJSON_AddItemToArray(arr, at->is_string[k] ? cJSON_CreateString(at->args[k]) : cJSON_CreateNumber(atof(at->args[k])));
        }
        cJSON_AddItemToArray(fields, j);
    }
    return o;
}

/* ------------------------------------------------------------------ instance values */

static void store_scalar(const comp_field* f, uint8_t* dst, double v)
{
    switch (f->type->base) {
    case COMP_FLOAT: { float x = (float)v; memcpy(dst, &x, 4); break; }
    case COMP_INT:   { int32_t x = (int32_t)v; memcpy(dst, &x, 4); break; }
    case COMP_UINT:  { uint32_t x = v < 0 ? 0u : (uint32_t)v; memcpy(dst, &x, 4); break; }
    case COMP_BOOL:  { uint32_t x = v != 0 ? 1u : 0u; memcpy(dst, &x, 4); break; }
    }
}

static double load_scalar(const comp_field* f, const uint8_t* src)
{
    switch (f->type->base) {
    case COMP_FLOAT: { float x; memcpy(&x, src, 4); return x; }
    case COMP_INT:   { int32_t x; memcpy(&x, src, 4); return x; }
    default:         { uint32_t x; memcpy(&x, src, 4); return x; }
    }
}

/* element e, component c -> byte offset (mat4 columns are vec4s; vec3 elements of arrays have 16-byte stride) */
static uint32_t comp_offset(const comp_field* f, uint32_t e, uint32_t c) { return f->offset + e * f->stride + c * 4; }

static bool flatten(const cJSON* v, double* out, uint32_t* n, uint32_t cap)
{
    if (cJSON_IsNumber(v)) { if (*n >= cap) return false; out[(*n)++] = v->valuedouble; return true; }
    if (cJSON_IsBool(v)) { if (*n >= cap) return false; out[(*n)++] = cJSON_IsTrue(v) ? 1 : 0; return true; }
    if (cJSON_IsArray(v)) { const cJSON* e; cJSON_ArrayForEach(e, v) if (!flatten(e, out, n, cap)) return false; return true; }
    return false;
}

bool comp_write_value(const comp_field* f, const cJSON* value, uint8_t* inst, sg_str* diag, const char* where)
{
    if (f->type->texture) {
        /* the module maps paths to texture slots (comp_module.c); here only a raw slot number */
        uint32_t slot = cJSON_IsNumber(value) && value->valuedouble >= 0 ? (uint32_t)value->valuedouble : 0;
        memcpy(inst + f->offset, &slot, 4);
        return cJSON_IsNumber(value) || cJSON_IsString(value);
    }
    if (f->def_count > COMP_MAX_VALUES) {
        /* a big zero-initialised [State] / [Local] array: never a property, nothing to read from a scene */
        uint32_t comps = f->type->comps, count = f->array_len ? f->array_len : 1;
        for (uint32_t e = 0; e < count; e++)
            for (uint32_t c = 0; c < comps; c++) store_scalar(f, inst + comp_offset(f, e, c), 0.0);
        if (value && diag) sg_str_appendf(diag, "%s: warning: field '%s' (%u scalars) can't be set from a value; zeroed\n", where, f->name, f->def_count);
        return false;
    }
    double v[COMP_MAX_VALUES];
    uint32_t n = 0;
    if (value) {
        if (!flatten(value, v, &n, COMP_MAX_VALUES) || (n != f->def_count && n != 1)) {
            if (diag) sg_str_appendf(diag, "%s: warning: field '%s' expects %u value(s) of %s%s; default used\n", where, f->name,
                                     f->def_count, f->type->name, f->array_len ? "[]" : "");
            value = NULL;
        } else if (n == 1 && f->def_count > 1) {
            for (uint32_t i = 1; i < f->def_count; i++) v[i] = v[0];
            n = f->def_count;
        }
    }
    const double* src = value ? v : f->def;
    uint32_t comps = f->type->comps, count = f->array_len ? f->array_len : 1;
    for (uint32_t e = 0; e < count; e++)
        for (uint32_t c = 0; c < comps; c++) store_scalar(f, inst + comp_offset(f, e, c), src[e * comps + c]);
    return value != NULL;
}

cJSON* comp_read_value(const comp_field* f, const uint8_t* inst)
{
    double small[COMP_MAX_VALUES];
    double* v = f->def_count > COMP_MAX_VALUES ? malloc((size_t)f->def_count * sizeof *v) : small;
    if (!v) return cJSON_CreateNull();
    uint32_t comps = f->type->comps, count = f->array_len ? f->array_len : 1;
    for (uint32_t e = 0; e < count; e++)
        for (uint32_t c = 0; c < comps; c++) v[e * comps + c] = load_scalar(f, inst + comp_offset(f, e, c));
    cJSON* j = value_json(f, v);
    if (v != small) free(v);
    return j;
}

/* ------------------------------------------------------------------ discovery */

typedef struct file_list { char (*paths)[1024]; uint32_t count, cap; } file_list;

static void walk_glsl(const char* dir, file_list* fl)
{
    char pattern[1100];
    snprintf(pattern, sizeof pattern, "%s\\*", dir);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pattern, &fd);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        if (fd.cFileName[0] == '.') continue;
        char full[1024];
        snprintf(full, sizeof full, "%s/%s", dir, fd.cFileName);
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) { walk_glsl(full, fl); continue; }
        size_t L = strlen(fd.cFileName);
        if (L < 6 || _stricmp(fd.cFileName + L - 5, ".glsl") != 0) continue;
        if (fl->count == fl->cap) {
            uint32_t cap = fl->cap ? fl->cap * 2 : 16;
            void* p = realloc(fl->paths, (size_t)cap * sizeof *fl->paths);
            if (!p) break;
            fl->paths = p;
            fl->cap = cap;
        }
        snprintf(fl->paths[fl->count++], 1024, "%s", full);
    } while (FindNextFileA(h, &fd));
    FindClose(h);
}

static int cmp_name(const void* a, const void* b) { return strcmp(((const comp_file*)a)->name, ((const comp_file*)b)->name); }

uint32_t comp_type_rows(comp_file* const* types, uint32_t count)
{
    uint32_t rows = 0;
    for (uint32_t t = 0; t < count; t++) if (types[t]->type_id + 1 > rows) rows = types[t]->type_id + 1;
    return rows;
}

/* ------------------------------------------------------------------ stable type ids (comp.h COMP_TYPE_IDS_FILE)
 *
 * { "format": 1, "types": { "Name": id, ... } }, written sorted by id. Every name ever discovered keeps its entry
 * (tombstones), so ids never move or get reused. The file is only rewritten when a type was added (or a broken entry
 * repaired), atomically, and only after a discovery without errors: a type set missing the sources that failed to
 * compile must not claim ids. A read-only project (a shipped game) keeps the same assignment in memory. */
typedef struct type_id_entry { char name[COMP_NAME_MAX]; uint32_t id; } type_id_entry;

static int cmp_entry_id(const void* a, const void* b)
{
    const type_id_entry *x = a, *y = b;
    return x->id != y->id ? (x->id < y->id ? -1 : 1) : strcmp(x->name, y->name);
}

static sg_result assign_type_ids(const char* dir, const char* rel_prefix, comp_file* files, uint32_t n, bool persist, sg_str* diag)
{
    if (!n) return SG_OK;
    char path[1100], shown[700];
    snprintf(path, sizeof path, "%s/%s", dir, COMP_TYPE_IDS_FILE);
    snprintf(shown, sizeof shown, "%s%s", rel_prefix ? rel_prefix : "", COMP_TYPE_IDS_FILE);
    type_id_entry* known = NULL;
    uint32_t known_count = 0, known_cap = 0;
    bool dirty = false, writable = persist;
    size_t size = 0;
    char* text = sg_read_file(path, &size);
    if (text) {
        cJSON* root = cJSON_ParseWithLength(text, size);
        const cJSON* types = root ? cJSON_GetObjectItemCaseSensitive(root, "types") : NULL;
        if (!cJSON_IsObject(types)) {
            /* e.g. an unresolved merge: never overwrite it (other machines' ids are in there) */
            diagf(diag, shown, 1, "warning", "not a component id registry ({\"types\": {\"Name\": id}}); using the alphabetical "
                  "order without updating the file: fix it so every machine agrees on the ids");
            writable = false;
        }
        const cJSON* e;
        cJSON_ArrayForEach(e, types) {
            bool bad = !cJSON_IsNumber(e) || e->valuedouble < 0 || e->valuedouble >= COMP_MAX_TYPE_ID
                    || e->valuedouble != (double)(uint32_t)e->valuedouble || !e->string || strlen(e->string) >= COMP_NAME_MAX;
            for (uint32_t k = 0; !bad && k < known_count; k++)
                bad = known[k].id == (uint32_t)e->valuedouble || strcmp(known[k].name, e->string) == 0;
            if (bad) {
                diagf(diag, shown, 1, "warning", "component id entry '%s' is invalid or duplicates another id: the type gets a new id",
                      e->string ? e->string : "?");
                dirty = true;
                continue;
            }
            if (known_count == known_cap) {
                uint32_t cap = known_cap ? known_cap * 2 : 64;
                type_id_entry* q = realloc(known, cap * sizeof *known);
                if (!q) { cJSON_Delete(root); free(text); free(known); return sg_fail(SG_ERROR, "out of memory"); }
                known = q;
                known_cap = cap;
            }
            snprintf(known[known_count].name, COMP_NAME_MAX, "%s", e->string);
            known[known_count++].id = (uint32_t)e->valuedouble;
        }
        cJSON_Delete(root);
        free(text);
    } else dirty = true;
    /* known names keep their ids; new ones (files are sorted by name) are appended after the highest id */
    uint32_t next = 0;
    for (uint32_t k = 0; k < known_count; k++) if (known[k].id + 1 > next) next = known[k].id + 1;
    sg_result result = SG_OK;
    for (uint32_t t = 0; t < n; t++) {
        bool found = false;
        for (uint32_t k = 0; k < known_count && !found; k++)
            if (strcmp(known[k].name, files[t].name) == 0) { files[t].type_id = known[k].id; found = true; }
        if (found) continue;
        if (next >= COMP_MAX_TYPE_ID) {
            diagf(diag, shown, 1, "error", "more than %u component type ids: remove entries of deleted types from %s", COMP_MAX_TYPE_ID, COMP_TYPE_IDS_FILE);
            result = SG_ERROR_COMPILE;
            break;
        }
        if (known_count == known_cap) {
            uint32_t cap = known_cap ? known_cap * 2 : 64;
            type_id_entry* q = realloc(known, cap * sizeof *known);
            if (!q) { free(known); return sg_fail(SG_ERROR, "out of memory"); }
            known = q;
            known_cap = cap;
        }
        snprintf(known[known_count].name, COMP_NAME_MAX, "%s", files[t].name);
        known[known_count++].id = files[t].type_id = next++;
        dirty = true;
    }
    if (result == SG_OK && dirty && writable) {
        qsort(known, known_count, sizeof *known, cmp_entry_id);
        sg_str s = { 0 };
        sg_str_append(&s, "{\n  \"format\": 1,\n  \"about\": \"Stable GPU component type ids, append-only: keep this file with the sources. "
                          "Generated shaders address component storage by these ids.\",\n  \"types\": {");
        for (uint32_t k = 0; k < known_count; k++) sg_str_appendf(&s, "%s\n    \"%s\": %u", k ? "," : "", known[k].name, known[k].id);
        sg_str_append(&s, "\n  }\n}\n");
        /* best effort: a read-only (shipped) project assigns the same ids in memory */
        (void)sg_write_file_atomic(path, s.data, s.len);
        sg_str_free(&s);
    }
    free(known);
    return result;
}

sg_result comp_discover(const char* dir, const char* rel_prefix, comp_file** out, uint32_t* count, sg_str* diag)
{
    return comp_discover_with_tools(dir, rel_prefix, sg_process_tool_dir(), out, count, diag);
}

sg_result comp_discover_with_tools(const char* dir, const char* rel_prefix, const char* tool_dir,
                                   comp_file** out, uint32_t* count, sg_str* diag)
{
    *out = NULL;
    *count = 0;
    file_list fl = { 0 };
    walk_glsl(dir, &fl);
    comp_file* files = calloc(fl.count ? fl.count : 1, sizeof *files);
    if (!files) { free(fl.paths); return sg_fail(SG_ERROR, "out of memory"); }
    uint32_t n = 0;
    sg_result result = SG_OK;
    size_t dl = strlen(dir);
    for (uint32_t i = 0; i < fl.count; i++) {
        char rel[512];
        snprintf(rel, sizeof rel, "%s%s", rel_prefix, fl.paths[i] + dl + 1);
        for (char* p = rel; *p; p++) if (*p == '\\') *p = '/';
        comp_file f;
        sg_result r = comp_parse_file(fl.paths[i], rel, &f, diag);
        if (!f.is_component) { comp_file_free(&f); continue; }
        if (r) result = r;
        bool dup = false;
        for (uint32_t k = 0; k < n; k++)
            if (strcmp(files[k].name, f.name) == 0) { diagf(diag, rel, 1, "error", "component type '%s' also defined in %s", f.name, files[k].rel); dup = true; result = SG_ERROR_COMPILE; }
        if (dup) { comp_file_free(&f); continue; }
        files[n++] = f;
    }
    free(fl.paths);
    /* GPU# (.gs): the component files gsc generates for them (comp_gsharp.c) */
    uint32_t cap = fl.count ? fl.count : 1, first_gs = n;
    sg_result gr = comp_gsharp_discover_with_tools(dir, rel_prefix, tool_dir, &files, &n, &cap, diag);
    if (gr) result = gr;
    for (uint32_t i = first_gs; i < n; i++)
        for (uint32_t k = 0; k < i; k++)
            if (strcmp(files[k].name, files[i].name) == 0) {
                diagf(diag, files[i].rel, 1, "error", "component type '%s' also defined in %s", files[i].name, files[k].rel);
                result = SG_ERROR_COMPILE;
            }
    qsort(files, n, sizeof *files, cmp_name);
    sg_result ir = assign_type_ids(dir, rel_prefix, files, n, result == SG_OK, diag);
    if (ir) result = ir;
    *out = files;
    *count = n;
    return result;
}
