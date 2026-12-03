/* fbx_extract: FBX -> triangle soup for the A&GPU model importer, on ufbx (MIT, https://github.com/ufbx/ufbx).
 *
 *   fbx_extract <in.fbx> <out dir> [--lods] [--local | --rig]
 *
 * --local: nothing is baked or converted: each part's vertices stay in its node's own space, in the file's axes and
 * units (what a Unity prefab's transforms expect; the caller places the parts itself).
 *
 * Derived from the extractor the repository's Synty scripts use (examples/island-gs/tools/synty-set.mjs,
 * EXTRACT_SOURCE), with the same ufbx commit: static geometry, every node's transform baked, converted to metres,
 * +Y up, right-handed (what the scene loader expects), one part per node and material slot. Differences: vertices go
 * to a binary file instead of JSON text, embedded textures are written out, more of the material is reported, and
 * LOD / collision nodes are skipped unless --lods.
 *
 * --rig: for characters. Everything is converted to metres, +Y up with ufbx's "modify geometry" conversion (no scale
 * left on any node, translations in metres). Besides vertices.bin (each mesh in its bind space) it writes
 * <out dir>/skin.bin (per vertex 4 x uint32 node index + 4 x float32 weight, the four strongest influences,
 * normalised; a mesh without a skin is bound to its own node), <out dir>/anim.bin (float32 keys of every take baked
 * at 30 Hz: translation and scale keys are time x y z, rotation keys time x y z w) and, in the JSON, every node
 * (name, parent, local transform, world matrix, the inverse bind matrix of nodes a skin cluster uses) and every take.
 *
 * Writes <out dir>/vertices.bin: 8 little-endian float32 per vertex (position xyz, normal xyz, uv with v pointing
 * down as glTF wants), three vertices per triangle, parts one after another; <out dir>/texture<N>.bin for each
 * texture embedded in the file; and one JSON object on stdout describing materials, parts and what was left out.
 */
#include "ufbx.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void string(ufbx_string s)
{
    putchar('"');
    for (size_t i = 0; i < s.length; i++) {
        unsigned char c = (unsigned char)s.data[i];
        if (c == '"' || c == '\\') { putchar('\\'); putchar(c); }
        else if (c < 32) printf("\\u%04x", c);
        else putchar(c);
    }
    putchar('"');
}

static ufbx_texture* file_texture(ufbx_texture* t)
{
    if (t && t->file_textures.count) t = t->file_textures.data[0];
    return t;
}

/* "name": {"file": "<name in the FBX>", "embedded": <index or -1>} */
static void texture(const char* key, ufbx_texture* t)
{
    t = file_texture(t);
    printf(",\"%s\":", key);
    if (!t) { printf("null"); return; }
    printf("{\"file\":"); string(t->relative_filename.length ? t->relative_filename : t->filename);
    printf(",\"embedded\":%d}", t->content.size ? (int)t->typed_id : -1);
}

/* a 3 x 4 ufbx matrix as the 16 numbers of a column-major 4 x 4 */
static void matrix(const ufbx_matrix* m)
{
    printf("[%.9g,%.9g,%.9g,0,%.9g,%.9g,%.9g,0,%.9g,%.9g,%.9g,0,%.9g,%.9g,%.9g,1]", m->m00, m->m10, m->m20, m->m01, m->m11, m->m21,
           m->m02, m->m12, m->m22, m->m03, m->m13, m->m23);
}

static int skipped(ufbx_node* n)
{
    for (; n; n = n->parent) {
        const char* s = n->name.data;
        if (strstr(s, "_LOD1") || strstr(s, "_LOD2") || strstr(s, "_LOD3") || strstr(s, "_LOD4") || strstr(s, "_LOD5") ||
            strstr(s, "Collision") || strstr(s, "UCX_") || strstr(s, "UBX_") || strstr(s, "UCP_") || strstr(s, "USP_")) return 1;
    }
    return 0;
}

int main(int argc, char** argv)
{
    if (argc < 3) { fprintf(stderr, "usage: fbx_extract <in.fbx> <out dir> [--lods]\n"); return 2; }
    int lods = 0, local = 0, rig = 0;
    for (int i = 3; i < argc; i++) { if (!strcmp(argv[i], "--lods")) lods = 1; else if (!strcmp(argv[i], "--local")) local = 1; else if (!strcmp(argv[i], "--rig")) rig = 1; }
    ufbx_load_opts opts = { 0 };
    if (!local) { opts.target_axes = ufbx_axes_right_handed_y_up; opts.target_unit_meters = 1.0f; }
    if (rig) opts.space_conversion = UFBX_SPACE_CONVERSION_MODIFY_GEOMETRY;
    opts.generate_missing_normals = true;
    // --local is what a Unity prefab's MeshFilter references: Unity bakes a node's rotation / scaling pivots into its
    // mesh (the node's origin moves to the pivot). Synty's Apocalypse buildings (Church_01, House_03) are authored with
    // the geometry 50-130 m away and a pivot at the footprint: without this they land that far off in the prefab.
    if (local) opts.pivot_handling = UFBX_PIVOT_HANDLING_ADJUST_TO_PIVOT;
    ufbx_error error;
    ufbx_scene* s = ufbx_load_file(argv[1], &opts, &error);
    if (!s) { char msg[1024]; ufbx_format_error(msg, sizeof msg, &error); fprintf(stderr, "%s\n", msg); return 1; }

    char path[4096];
    snprintf(path, sizeof path, "%s/vertices.bin", argv[2]);
    FILE* out = fopen(path, "wb");
    if (!out) { fprintf(stderr, "can't write %s\n", path); return 1; }
    FILE* skin_out = NULL;
    if (rig) {
        snprintf(path, sizeof path, "%s/skin.bin", argv[2]);
        skin_out = fopen(path, "wb");
        if (!skin_out) { fprintf(stderr, "can't write %s\n", path); return 1; }
    }

    printf("{\"sourceUnitMeters\":%.9g,\"skins\":%u,\"animations\":%u,\"blendShapes\":%u,\"materials\":[",
           s->settings.unit_meters, (unsigned)s->skin_deformers.count, (unsigned)s->anim_stacks.count, (unsigned)s->blend_deformers.count);
    for (size_t i = 0; i < s->materials.count; i++) {
        ufbx_material* m = s->materials.data[i];
        if (i) putchar(',');
        printf("{\"name\":"); string(m->name);
        ufbx_vec3 c = m->pbr.base_color.has_value ? m->pbr.base_color.value_vec3 : m->fbx.diffuse_color.value_vec3;
        if (!m->pbr.base_color.has_value && !m->fbx.diffuse_color.has_value) { c.x = c.y = c.z = 0.8; }
        printf(",\"color\":[%.9g,%.9g,%.9g]", c.x, c.y, c.z);
        ufbx_vec3 e = m->pbr.emission_color.value_vec3;
        double ef = m->pbr.emission_factor.has_value ? m->pbr.emission_factor.value_real : 0.0;
        printf(",\"emissive\":[%.9g,%.9g,%.9g]", e.x * ef, e.y * ef, e.z * ef);
        printf(",\"roughness\":%.9g,\"metallic\":%.9g,\"opacity\":%.9g",
               m->pbr.roughness.has_value ? m->pbr.roughness.value_real : 0.8,
               m->pbr.metalness.has_value ? m->pbr.metalness.value_real : 0.0,
               m->pbr.opacity.has_value ? m->pbr.opacity.value_real : 1.0);
        texture("albedo", m->pbr.base_color.texture ? m->pbr.base_color.texture : m->fbx.diffuse_color.texture);
        texture("normal", m->pbr.normal_map.texture ? m->pbr.normal_map.texture : m->fbx.normal_map.texture);
        putchar('}');
    }
    printf("],\"textures\":[");
    int tfirst = 1;
    for (size_t i = 0; i < s->textures.count; i++) {
        ufbx_texture* t = s->textures.data[i];
        if (!t->content.size) continue;
        snprintf(path, sizeof path, "%s/texture%u.bin", argv[2], (unsigned)t->typed_id);
        FILE* tf = fopen(path, "wb");
        if (!tf) continue;
        fwrite(t->content.data, 1, t->content.size, tf);
        fclose(tf);
        if (!tfirst) putchar(',');
        tfirst = 0;
        printf("%u", (unsigned)t->typed_id);
    }
    printf("],\"parts\":[");
    int first = 1;
    unsigned long long written = 0, skippedNodes = 0;
    for (size_t ni = 0; ni < s->nodes.count; ni++) {
        ufbx_node* n = s->nodes.data[ni];
        ufbx_mesh* m = n->mesh;
        if (!m) continue;
        if (!lods && skipped(n)) { skippedNodes++; continue; }
        ufbx_matrix to = local ? n->geometry_to_node : n->geometry_to_world;
        ufbx_skin_deformer* skin = rig && m->skin_deformers.count ? m->skin_deformers.data[0] : NULL;
        ufbx_matrix nm = ufbx_matrix_for_normals(&to);
        size_t cap = m->max_face_triangles * 3;
        uint32_t* tri = malloc(cap * sizeof(uint32_t));
        if (!tri) continue;
        for (size_t pi = 0; pi < m->material_parts.count; pi++) {
            ufbx_mesh_part* p = &m->material_parts.data[pi];
            if (!p->num_triangles) continue;
            ufbx_material* mat = p->index < n->materials.count ? n->materials.data[p->index] : NULL;
            ufbx_texture* tex = mat ? file_texture(mat->pbr.base_color.texture ? mat->pbr.base_color.texture : mat->fbx.diffuse_color.texture) : NULL;
            unsigned long long start = written;
            for (size_t fi = 0; fi < p->face_indices.count; fi++) {
                ufbx_face face = m->faces.data[p->face_indices.data[fi]];
                uint32_t nt = ufbx_triangulate_face(tri, cap, m, face);
                for (uint32_t vi = 0; vi < nt * 3; vi++) {
                    uint32_t ix = tri[vi];
                    ufbx_vec3 pos = ufbx_transform_position(&to, ufbx_get_vertex_vec3(&m->vertex_position, ix));
                    ufbx_vec3 nor = ufbx_transform_direction(&nm, ufbx_get_vertex_vec3(&m->vertex_normal, ix));
                    double len = sqrt(nor.x * nor.x + nor.y * nor.y + nor.z * nor.z);
                    if (len > 1e-20) { nor.x /= len; nor.y /= len; nor.z /= len; }
                    ufbx_vec2 uv = { 0 };
                    if (m->vertex_uv.exists) uv = ufbx_get_vertex_vec2(&m->vertex_uv, ix);
                    if (tex && tex->has_uv_transform) { ufbx_vec3 q = { uv.x, uv.y, 0 }; q = ufbx_transform_position(&tex->uv_to_texture, q); uv.x = q.x; uv.y = q.y; }
                    float v[8] = { (float)pos.x, (float)pos.y, (float)pos.z, (float)nor.x, (float)nor.y, (float)nor.z, (float)uv.x, (float)(1.0 - uv.y) };
                    fwrite(v, sizeof(float), 8, out);
                    if (skin_out) {
                        uint32_t joints[4] = { n->typed_id, 0, 0, 0 };
                        float weights[4] = { 1, 0, 0, 0 };
                        if (skin) {
                            uint32_t vertex = m->vertex_indices.data[ix];
                            if (vertex < skin->vertices.count) {
                                ufbx_skin_vertex sv = skin->vertices.data[vertex];
                                float sum = 0;
                                uint32_t count = sv.num_weights < 4 ? sv.num_weights : 4;      /* sorted by decreasing weight */
                                for (uint32_t w = 0; w < count; w++) {
                                    ufbx_skin_weight sw = skin->weights.data[sv.weight_begin + w];
                                    ufbx_skin_cluster* cl = skin->clusters.data[sw.cluster_index];
                                    joints[w] = cl->bone_node ? cl->bone_node->typed_id : n->typed_id;
                                    weights[w] = (float)sw.weight;
                                    sum += weights[w];
                                }
                                if (count && sum > 0) for (uint32_t w = 0; w < 4; w++) weights[w] = w < count ? weights[w] / sum : 0;
                                else { joints[0] = n->typed_id; weights[0] = 1; }
                            }
                        }
                        fwrite(joints, sizeof(uint32_t), 4, skin_out);
                        fwrite(weights, sizeof(float), 4, skin_out);
                    }
                    written++;
                }
            }
            if (!first) putchar(',');
            first = 0;
            printf("{\"node\":"); string(n->name);
            printf(",\"mesh\":"); string(m->name);
            printf(",\"material\":%d,\"slot\":%u,\"first\":%llu,\"count\":%llu,\"nodeIndex\":%u,\"skinned\":%s}", mat ? (int)mat->typed_id : -1, (unsigned)p->index, start, written - start, (unsigned)n->typed_id, skin ? "true" : "false");
        }
        free(tri);
    }
    printf("],\"skippedNodes\":%llu", skippedNodes);
    fclose(out);
    if (rig) {
        fclose(skin_out);
        /* every node: the skeleton is chosen by the caller (the nodes skins use, their ancestors, the bones) */
        printf(",\"nodes\":[");
        for (size_t ni = 0; ni < s->nodes.count; ni++) {
            ufbx_node* n = s->nodes.data[ni];
            ufbx_transform t = n->local_transform;
            if (ni) putchar(',');
            printf("{\"name\":"); string(n->name);
            printf(",\"parent\":%d,\"bone\":%s,\"mesh\":%s", n->parent ? (int)n->parent->typed_id : -1, n->bone ? "true" : "false", n->mesh ? "true" : "false");
            printf(",\"t\":[%.9g,%.9g,%.9g],\"r\":[%.9g,%.9g,%.9g,%.9g],\"s\":[%.9g,%.9g,%.9g]", t.translation.x, t.translation.y, t.translation.z,
                   t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w, t.scale.x, t.scale.y, t.scale.z);
            /* the rotation the node has when its own rotation is zero (its joint orient): the rig's neutral pose,
               the reference a clip is read against when it is put on another rig */
            ufbx_vec3 zero3 = { 0, 0, 0 };
            ufbx_quat orient = ufbx_euler_to_quat(ufbx_find_vec3(&n->props, "PreRotation", zero3), UFBX_ROTATION_ORDER_XYZ);
            ufbx_quat zero = ufbx_quat_mul(ufbx_quat_mul(n->adjust_pre_rotation, orient), n->adjust_post_rotation);
            printf(",\"zero\":[%.9g,%.9g,%.9g,%.9g]", zero.x, zero.y, zero.z, zero.w);
            printf(",\"world\":"); matrix(&n->node_to_world);
            /* model -> joint at bind time, from the first skin cluster that uses this node as its bone */
            int bound = 0;
            for (size_t ci = 0; ci < s->skin_clusters.count && !bound; ci++) {
                ufbx_skin_cluster* cl = s->skin_clusters.data[ci];
                if (cl->bone_node != n) continue;
                ufbx_node* owner = NULL;
                for (size_t di = 0; di < s->skin_deformers.count && !owner; di++) {
                    ufbx_skin_deformer* d = s->skin_deformers.data[di];
                    for (size_t k = 0; k < d->clusters.count && !owner; k++)
                        if (d->clusters.data[k] == cl) {
                            for (size_t mi = 0; mi < s->meshes.count && !owner; mi++) {
                                ufbx_mesh* mesh = s->meshes.data[mi];
                                for (size_t q = 0; q < mesh->skin_deformers.count; q++)
                                    if (mesh->skin_deformers.data[q] == d && mesh->instances.count) { owner = mesh->instances.data[0]; break; }
                            }
                        }
                }
                if (!owner) continue;
                ufbx_matrix from_model = ufbx_matrix_invert(&owner->geometry_to_world);
                ufbx_matrix bind = ufbx_matrix_mul(&cl->geometry_to_bone, &from_model);
                printf(",\"inverseBind\":"); matrix(&bind);
                bound = 1;
            }
            putchar('}');
        }
        printf("],\"takes\":[");
        snprintf(path, sizeof path, "%s/anim.bin", argv[2]);
        FILE* anim_out = fopen(path, "wb");
        unsigned long long floats = 0;
        for (size_t ai = 0; anim_out && ai < s->anim_stacks.count; ai++) {
            ufbx_anim_stack* stack = s->anim_stacks.data[ai];
            ufbx_bake_opts bake = { 0 };
            bake.resample_rate = 30.0;
            ufbx_error bake_error;
            ufbx_baked_anim* baked = ufbx_bake_anim(s, stack->anim, &bake, &bake_error);
            if (ai) putchar(',');
            printf("{\"name\":"); string(stack->name);
            if (!baked) { printf(",\"error\":true,\"nodes\":[]}"); continue; }
            printf(",\"begin\":%.9g,\"duration\":%.9g,\"nodes\":[", baked->playback_time_begin, baked->playback_duration);
            for (size_t bi = 0; bi < baked->nodes.count; bi++) {
                ufbx_baked_node* bn = &baked->nodes.data[bi];
                if (bi) putchar(',');
                printf("{\"node\":%u", (unsigned)bn->typed_id);
                printf(",\"t\":[%llu,%u,%d]", floats, (unsigned)bn->translation_keys.count, bn->constant_translation ? 1 : 0);
                for (size_t k = 0; k < bn->translation_keys.count; k++) {
                    ufbx_baked_vec3 key = bn->translation_keys.data[k];
                    float v[4] = { (float)key.time, (float)key.value.x, (float)key.value.y, (float)key.value.z };
                    fwrite(v, sizeof(float), 4, anim_out); floats += 4;
                }
                printf(",\"r\":[%llu,%u,%d]", floats, (unsigned)bn->rotation_keys.count, bn->constant_rotation ? 1 : 0);
                for (size_t k = 0; k < bn->rotation_keys.count; k++) {
                    ufbx_baked_quat key = bn->rotation_keys.data[k];
                    float v[5] = { (float)key.time, (float)key.value.x, (float)key.value.y, (float)key.value.z, (float)key.value.w };
                    fwrite(v, sizeof(float), 5, anim_out); floats += 5;
                }
                printf(",\"s\":[%llu,%u,%d]}", floats, (unsigned)bn->scale_keys.count, bn->constant_scale ? 1 : 0);
                for (size_t k = 0; k < bn->scale_keys.count; k++) {
                    ufbx_baked_vec3 key = bn->scale_keys.data[k];
                    float v[4] = { (float)key.time, (float)key.value.x, (float)key.value.y, (float)key.value.z };
                    fwrite(v, sizeof(float), 4, anim_out); floats += 4;
                }
            }
            printf("]}");
            ufbx_free_baked_anim(baked);
        }
        if (anim_out) fclose(anim_out);
        putchar(']');
    }
    printf("}\n");
    ufbx_free_scene(s);
    return 0;
}
