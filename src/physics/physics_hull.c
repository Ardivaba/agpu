/*
 * physics_hull.c — CPU convex hull builder for hull shapes (asset preparation at upload, not simulation).
 *
 * Incremental quickhull over welded points, adding the farthest outside point first and stopping at
 * SGP_HULL_MAX_VERTS vertices (the result is the best inner approximation with that many vertices). Coplanar triangles
 * are merged into convex polygons, an edge list (v0, v1, face0, face1) is built for SAT, and the mass properties
 * (volume, centroid, inertia tensor) are computed from the tetrahedra. The hull is then expressed in its principal
 * frame (origin = centroid, axes = inertia eigenvectors) so the GPU body keeps a diagonal local inertia; the
 * centroid and principal rotation are returned so the caller can place the body.
 */
#include "physics_internal.h"

#include <float.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

typedef struct v3 { double x, y, z; } v3;
static v3 vsub(v3 a, v3 b) { return (v3){ a.x - b.x, a.y - b.y, a.z - b.z }; }
static v3 vadd(v3 a, v3 b) { return (v3){ a.x + b.x, a.y + b.y, a.z + b.z }; }
static v3 vscale(v3 a, double s) { return (v3){ a.x * s, a.y * s, a.z * s }; }
static double vdot(v3 a, v3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static v3 vcross(v3 a, v3 b) { return (v3){ a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x }; }
static double vlen(v3 a) { return sqrt(vdot(a, a)); }
static v3 vnorm(v3 a) { double l = vlen(a); return l > 1e-300 ? vscale(a, 1.0 / l) : (v3){ 0, 0, 0 }; }

typedef struct tri { int v[3]; v3 n; double d; bool alive; } tri;

typedef struct qh {
    v3*  p;     int np;
    tri* t;     int nt, ct;
    int* hull;  int nh;          /* hull vertex indices */
    double eps;
} qh;

static void add_tri(qh* q, int a, int b, int c)
{
    if (q->nt == q->ct) { q->ct = q->ct ? q->ct * 2 : 64; q->t = realloc(q->t, (size_t)q->ct * sizeof(tri)); }
    tri* t = &q->t[q->nt++];
    t->v[0] = a; t->v[1] = b; t->v[2] = c;
    t->n = vnorm(vcross(vsub(q->p[b], q->p[a]), vsub(q->p[c], q->p[a])));
    t->d = vdot(t->n, q->p[a]);
    t->alive = true;
}

static bool in_hull(qh* q, int v) { for (int i = 0; i < q->nh; i++) if (q->hull[i] == v) return true; return false; }

/* builds the triangle hull; returns false for degenerate (flat / point) inputs */
static bool quickhull(qh* q, int max_verts)
{
    /* initial tetrahedron: extreme pair, farthest from the line, farthest from the plane */
    int i0 = 0, i1 = 0;
    for (int i = 1; i < q->np; i++) { if (q->p[i].x < q->p[i0].x) i0 = i; if (q->p[i].x > q->p[i1].x) i1 = i; }
    double best = -1;
    for (int i = 0; i < q->np; i++) for (int j = i + 1; j < q->np; j++) {
        double d = vlen(vsub(q->p[i], q->p[j]));
        if (d > best) { best = d; i0 = i; i1 = j; }
        if (q->np > 400) break;   /* large clouds: the x extremes are good enough */
    }
    v3 ab = vsub(q->p[i1], q->p[i0]);
    int i2 = -1; best = q->eps;
    for (int i = 0; i < q->np; i++) {
        double d = vlen(vcross(ab, vsub(q->p[i], q->p[i0])));
        if (d > best) { best = d; i2 = i; }
    }
    if (i2 < 0) return false;
    v3 n = vnorm(vcross(ab, vsub(q->p[i2], q->p[i0])));
    int i3 = -1; best = q->eps;
    for (int i = 0; i < q->np; i++) {
        double d = fabs(vdot(n, vsub(q->p[i], q->p[i0])));
        if (d > best) { best = d; i3 = i; }
    }
    if (i3 < 0) return false;
    if (vdot(n, vsub(q->p[i3], q->p[i0])) > 0) { int t = i1; i1 = i2; i2 = t; }   /* i3 below the base */
    add_tri(q, i0, i1, i2);
    add_tri(q, i0, i3, i1);
    add_tri(q, i1, i3, i2);
    add_tri(q, i2, i3, i0);
    q->hull[q->nh++] = i0; q->hull[q->nh++] = i1; q->hull[q->nh++] = i2; q->hull[q->nh++] = i3;

    int* horizon = malloc((size_t)q->np * 64 * sizeof(int));
    while (q->nh < max_verts) {
        /* farthest outside point */
        int far = -1; double fd = q->eps;
        for (int i = 0; i < q->np; i++) {
            if (in_hull(q, i)) continue;
            double md = -DBL_MAX;
            for (int k = 0; k < q->nt; k++) if (q->t[k].alive) { double d = vdot(q->t[k].n, q->p[i]) - q->t[k].d; if (d > md) md = d; }
            if (md > fd) { fd = md; far = i; }
        }
        if (far < 0) break;
        /* visible faces -> horizon edges (edges of visible faces whose twin is on a hidden face) */
        int nh = 0;
        for (int k = 0; k < q->nt; k++) {
            tri* t = &q->t[k];
            if (!t->alive || vdot(t->n, q->p[far]) - t->d <= q->eps) continue;
            for (int e = 0; e < 3; e++) {
                int a = t->v[e], b = t->v[(e + 1) % 3];
                bool twin_visible = false;
                for (int k2 = 0; k2 < q->nt && !twin_visible; k2++) {
                    tri* u = &q->t[k2];
                    if (!u->alive || k2 == k || vdot(u->n, q->p[far]) - u->d <= q->eps) continue;
                    for (int f = 0; f < 3; f++) if (u->v[f] == b && u->v[(f + 1) % 3] == a) { twin_visible = true; break; }
                }
                if (!twin_visible && nh < q->np * 32) { horizon[nh * 2] = a; horizon[nh * 2 + 1] = b; nh++; }
            }
        }
        for (int k = 0; k < q->nt; k++) if (q->t[k].alive && vdot(q->t[k].n, q->p[far]) - q->t[k].d > q->eps) q->t[k].alive = false;
        for (int e = 0; e < nh; e++) add_tri(q, horizon[e * 2], horizon[e * 2 + 1], far);
        q->hull[q->nh++] = far;
    }
    free(horizon);
    return true;
}

/* Jacobi eigen decomposition of a symmetric 3x3: columns of V are eigenvectors */
static void eigen3(double a[3][3], double w[3], double V[3][3])
{
    for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) V[i][j] = i == j;
    for (int sweep = 0; sweep < 50; sweep++) {
        double off = fabs(a[0][1]) + fabs(a[0][2]) + fabs(a[1][2]);
        if (off < 1e-18) break;
        for (int p = 0; p < 2; p++) for (int r = p + 1; r < 3; r++) {
            if (fabs(a[p][r]) < 1e-300) continue;
            double th = 0.5 * atan2(2 * a[p][r], a[r][r] - a[p][p]);
            double c = cos(th), s = sin(th);
            for (int k = 0; k < 3; k++) {   /* A = J^T A J */
                double akp = a[k][p], akr = a[k][r];
                a[k][p] = c * akp - s * akr;
                a[k][r] = s * akp + c * akr;
            }
            for (int k = 0; k < 3; k++) {
                double apk = a[p][k], ark = a[r][k];
                a[p][k] = c * apk - s * ark;
                a[r][k] = s * apk + c * ark;
            }
            for (int k = 0; k < 3; k++) {
                double vkp = V[k][p], vkr = V[k][r];
                V[k][p] = c * vkp - s * vkr;
                V[k][r] = s * vkp + c * vkr;
            }
        }
    }
    for (int i = 0; i < 3; i++) w[i] = a[i][i];
}

static void mat_to_quat(double m[3][3], float q[4])   /* columns = axes */
{
    double tr = m[0][0] + m[1][1] + m[2][2], x, y, z, w;
    if (tr > 0) { double s = sqrt(tr + 1.0) * 2; w = 0.25 * s; x = (m[2][1] - m[1][2]) / s; y = (m[0][2] - m[2][0]) / s; z = (m[1][0] - m[0][1]) / s; }
    else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { double s = sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2; w = (m[2][1] - m[1][2]) / s; x = 0.25 * s; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s; }
    else if (m[1][1] > m[2][2]) { double s = sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2; w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = 0.25 * s; z = (m[1][2] + m[2][1]) / s; }
    else { double s = sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2; w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = 0.25 * s; }
    double l = sqrt(x * x + y * y + z * z + w * w);
    q[0] = (float)(x / l); q[1] = (float)(y / l); q[2] = (float)(z / l); q[3] = (float)(w / l);
}

sg_result sgp_hull_build(const float* points, uint32_t count, uint32_t stride, sgp_hull* out)
{
    memset(out, 0, sizeof *out);
    if (count < 4 || !points) return sg_fail(SG_ERROR_INVALID_ARG, "physics: a hull needs at least 4 points");
    if (stride < 3) stride = 3;
    qh q = { 0 };
    q.p = malloc((size_t)count * sizeof(v3));
    q.hull = malloc((size_t)(SGP_HULL_MAX_VERTS + 4) * sizeof(int));
    if (!q.p || !q.hull) { free(q.p); free(q.hull); return sg_fail(SG_ERROR, "physics: out of memory"); }
    /* weld */
    v3 lo = { DBL_MAX, DBL_MAX, DBL_MAX }, hi = { -DBL_MAX, -DBL_MAX, -DBL_MAX };
    for (uint32_t i = 0; i < count; i++) {
        const float* s = &points[(size_t)i * stride];
        lo.x = fmin(lo.x, s[0]); lo.y = fmin(lo.y, s[1]); lo.z = fmin(lo.z, s[2]);
        hi.x = fmax(hi.x, s[0]); hi.y = fmax(hi.y, s[1]); hi.z = fmax(hi.z, s[2]);
    }
    double size = vlen(vsub(hi, lo));
    double weld = size * 1e-4;
    q.eps = size * 1e-6 + 1e-9;
    for (uint32_t i = 0; i < count; i++) {
        const float* s = &points[(size_t)i * stride];
        v3 p = { s[0], s[1], s[2] };
        bool dup = false;
        for (int k = 0; k < q.np && !dup; k++) if (vlen(vsub(q.p[k], p)) < weld) dup = true;
        if (!dup) q.p[q.np++] = p;
        if (q.np > 2048) break;   /* enough samples for a <= 32 vertex hull */
    }
    sg_result res = SG_OK;
    if (q.np < 4 || !quickhull(&q, SGP_HULL_MAX_VERTS)) { res = sg_fail(SG_ERROR_INVALID_ARG, "physics: hull points are flat or degenerate"); goto done; }

    /* mass properties from tetrahedra (reference point = first hull vertex) */
    {
        v3 r = q.p[q.hull[0]];
        double vol = 0;
        v3 cen = { 0, 0, 0 };
        double cov[3][3] = { { 0 } };
        for (int k = 0; k < q.nt; k++) {
            tri* t = &q.t[k];
            if (!t->alive) continue;
            v3 a = vsub(q.p[t->v[0]], r), b = vsub(q.p[t->v[1]], r), c = vsub(q.p[t->v[2]], r);
            double det = vdot(a, vcross(b, c));
            vol += det / 6.0;
            cen = vadd(cen, vscale(vadd(vadd(a, b), c), det / 24.0));
            /* covariance of a tetrahedron (origin, a, b, c): det/120 * (sum v v^T + (sum v)(sum v)^T) */
            double pa[3] = { a.x, a.y, a.z }, pb[3] = { b.x, b.y, b.z }, pc[3] = { c.x, c.y, c.z };
            for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) {
                double s = pa[i] * pa[j] + pb[i] * pb[j] + pc[i] * pc[j] + (pa[i] + pb[i] + pc[i]) * (pa[j] + pb[j] + pc[j]);
                cov[i][j] += det / 120.0 * s;
            }
        }
        if (vol <= 1e-12) { res = sg_fail(SG_ERROR_INVALID_ARG, "physics: hull has no volume"); goto done; }
        cen = vscale(cen, 1.0 / vol);
        /* covariance about the centroid, then inertia I = tr(C) E - C (unit density) */
        double cc[3] = { cen.x, cen.y, cen.z };
        for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) cov[i][j] -= vol * cc[i] * cc[j];
        double tr = cov[0][0] + cov[1][1] + cov[2][2];
        double I[3][3];
        for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) I[i][j] = (i == j ? tr : 0) - cov[i][j];
        double w[3], V[3][3];
        eigen3(I, w, V);
        /* right-handed principal frame */
        v3 c0 = { V[0][0], V[1][0], V[2][0] }, c1 = { V[0][1], V[1][1], V[2][1] }, c2 = vcross(c0, c1);
        V[0][2] = c2.x; V[1][2] = c2.y; V[2][2] = c2.z;
        v3 centroid = vadd(r, cen);
        out->centroid[0] = (float)centroid.x; out->centroid[1] = (float)centroid.y; out->centroid[2] = (float)centroid.z;
        mat_to_quat(V, out->rotation);
        out->volume = (float)vol;
        for (int i = 0; i < 3; i++) out->inertia[i] = (float)fmax(w[i], 1e-12);

        /* hull vertices in the principal frame */
        int remap[SGP_HULL_MAX_VERTS + 4];
        out->vert_count = (uint32_t)q.nh;
        for (int i = 0; i < q.nh; i++) {
            v3 d = vsub(q.p[q.hull[i]], centroid);
            out->verts[i * 3 + 0] = (float)(V[0][0] * d.x + V[1][0] * d.y + V[2][0] * d.z);
            out->verts[i * 3 + 1] = (float)(V[0][1] * d.x + V[1][1] * d.y + V[2][1] * d.z);
            out->verts[i * 3 + 2] = (float)(V[0][2] * d.x + V[1][2] * d.y + V[2][2] * d.z);
        }
        /* point index -> hull vertex index */
        int* pmap = malloc((size_t)q.np * sizeof(int));
        for (int i = 0; i < q.np; i++) pmap[i] = -1;
        for (int i = 0; i < q.nh; i++) pmap[q.hull[i]] = i;
        (void)remap;

        /* faces: merge coplanar triangles (same plane within tolerance) into polygons */
        double ptol = size * 1e-4 + 1e-7;
        int tri_face[4096];
        int ntri = 0;
        int alive_idx[4096];
        for (int k = 0; k < q.nt && ntri < 4096; k++) if (q.t[k].alive) { alive_idx[ntri] = k; tri_face[ntri] = -1; ntri++; }
        uint32_t nf = 0, ni = 0;
        for (int a = 0; a < ntri; a++) {
            if (tri_face[a] >= 0) continue;
            if (nf >= SGP_HULL_MAX_FACES) { res = sg_fail(SG_ERROR, "physics: hull has too many faces"); free(pmap); goto done; }
            tri* ta = &q.t[alive_idx[a]];
            tri_face[a] = (int)nf;
            for (int b = a + 1; b < ntri; b++) {
                tri* tb = &q.t[alive_idx[b]];
                if (tri_face[b] < 0 && vdot(ta->n, tb->n) > 1.0 - 1e-6 && fabs(ta->d - tb->d) < ptol) tri_face[b] = (int)nf;
            }
            /* polygon = hull vertices of the merged triangles, sorted by angle around the face centre */
            int vs[SGP_HULL_MAX_VERTS];
            int nv = 0;
            for (int b = 0; b < ntri; b++) {
                if (tri_face[b] != (int)nf) continue;
                for (int e = 0; e < 3; e++) {
                    int hv = pmap[q.t[alive_idx[b]].v[e]];
                    bool have = false;
                    for (int k = 0; k < nv; k++) if (vs[k] == hv) have = true;
                    if (!have && nv < SGP_HULL_MAX_VERTS && hv >= 0) vs[nv++] = hv;
                }
            }
            /* face normal in the principal frame */
            v3 nw = ta->n;
            v3 nl = { V[0][0] * nw.x + V[1][0] * nw.y + V[2][0] * nw.z, V[0][1] * nw.x + V[1][1] * nw.y + V[2][1] * nw.z,
                      V[0][2] * nw.x + V[1][2] * nw.y + V[2][2] * nw.z };
            v3 fc = { 0, 0, 0 };
            for (int k = 0; k < nv; k++) fc = vadd(fc, (v3){ out->verts[vs[k] * 3], out->verts[vs[k] * 3 + 1], out->verts[vs[k] * 3 + 2] });
            fc = vscale(fc, 1.0 / nv);
            v3 u = vnorm(vsub((v3){ out->verts[vs[0] * 3], out->verts[vs[0] * 3 + 1], out->verts[vs[0] * 3 + 2] }, fc));
            v3 vv = vcross(nl, u);
            double ang[SGP_HULL_MAX_VERTS];
            for (int k = 0; k < nv; k++) {
                v3 d = vsub((v3){ out->verts[vs[k] * 3], out->verts[vs[k] * 3 + 1], out->verts[vs[k] * 3 + 2] }, fc);
                ang[k] = atan2(vdot(d, vv), vdot(d, u));
            }
            for (int x = 1; x < nv; x++) for (int y = x; y > 0 && ang[y] < ang[y - 1]; y--) {
                double ta2 = ang[y]; ang[y] = ang[y - 1]; ang[y - 1] = ta2;
                int tv = vs[y]; vs[y] = vs[y - 1]; vs[y - 1] = tv;
            }
            if (ni + (uint32_t)nv > SGP_HULL_MAX_INDICES) { res = sg_fail(SG_ERROR, "physics: hull faces too complex"); free(pmap); goto done; }
            out->planes[nf * 4 + 0] = (float)nl.x; out->planes[nf * 4 + 1] = (float)nl.y; out->planes[nf * 4 + 2] = (float)nl.z;
            out->planes[nf * 4 + 3] = (float)vdot(nl, (v3){ out->verts[vs[0] * 3], out->verts[vs[0] * 3 + 1], out->verts[vs[0] * 3 + 2] });
            out->face_first[nf] = ni;
            out->face_count[nf] = (uint32_t)nv;
            for (int k = 0; k < nv; k++) out->indices[ni++] = (uint32_t)vs[k];
            nf++;
        }
        out->face_count_total = nf;
        out->index_count = ni;
        /* edges: each polygon edge once, with both faces */
        uint32_t ne = 0;
        for (uint32_t f = 0; f < nf; f++) for (uint32_t k = 0; k < out->face_count[f]; k++) {
            uint32_t a = out->indices[out->face_first[f] + k], b = out->indices[out->face_first[f] + (k + 1) % out->face_count[f]];
            bool have = false;
            for (uint32_t e = 0; e < ne; e++) {
                if (out->edges[e * 4] == b && out->edges[e * 4 + 1] == a) { out->edges[e * 4 + 3] = f; have = true; break; }
                if (out->edges[e * 4] == a && out->edges[e * 4 + 1] == b) { have = true; break; }
            }
            if (!have) {
                if (ne >= SGP_HULL_MAX_EDGES) { res = sg_fail(SG_ERROR, "physics: hull has too many edges"); free(pmap); goto done; }
                out->edges[ne * 4] = a; out->edges[ne * 4 + 1] = b; out->edges[ne * 4 + 2] = f; out->edges[ne * 4 + 3] = f;
                ne++;
            }
        }
        out->edge_count = ne;
        /* inner radius (largest sphere at the origin), bounding radius */
        float inner = FLT_MAX, bound = 0;
        for (uint32_t f = 0; f < nf; f++) inner = fminf(inner, out->planes[f * 4 + 3]);
        for (uint32_t i = 0; i < out->vert_count; i++) bound = fmaxf(bound, sqrtf(out->verts[i * 3] * out->verts[i * 3] + out->verts[i * 3 + 1] * out->verts[i * 3 + 1] + out->verts[i * 3 + 2] * out->verts[i * 3 + 2]));
        out->inner_radius = fmaxf(inner, 1e-4f);
        out->bound_radius = bound;
        free(pmap);
    }
done:
    free(q.p);
    free(q.t);
    free(q.hull);
    return res;
}
