/* SGVG v1. All disk integers/floats are little endian. No pointers or runtime resource IDs.
 * Geometry pages are independently addressable; every group and cluster is complete in one page.
 * Bounds/error are object-space. UV bounds conservatively include refined descendants.
 * A cluster G->R is a coarse replacement member for finer group R. R depends on ALL coarser
 * owner groups G, not merely one parent. Terminal groups form a forest and their pages stay pinned.
 * Material slots index the companion manifest, never the runtime material table.
 */
#ifndef SG_SCENE_VG_FORMAT_H
#define SG_SCENE_VG_FORMAT_H
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <string.h>
#include <math.h>
#include <stdio.h>
#define SG_VG_VERSION 1u
#define SG_VG_PAGE_BYTES 65536u
#define SG_VG_VERTEX_BYTES 32u
#define SG_VG_MAX_VERTICES 128u
#define SG_VG_MAX_TRIANGLES 128u
#define SG_VG_MAX_GROUP_CLUSTERS 8u
#define SG_VG_NONE UINT32_MAX
#define SG_VG_GROUP_TERMINAL 1u
#define SG_VG_PAGE_PINNED 1u
#define SG_VG_NODE_TERMINAL 1u /* node contains at least one terminal group */
#define SG_VG_PRESERVE_TOPOLOGY 1u
#define SG_VG_MAGIC "SGVG\r\n\032\n"

typedef struct sg_vg_header {
    char magic[8];
    uint32_t version, header_bytes, page_bytes, flags;
    uint32_t vertex_bytes, max_vertices, max_triangles, max_group_clusters;
    uint32_t group_count, cluster_count, page_count, root_count;
    uint32_t ref_count, node_count, level_count, material_count;
    uint64_t file_bytes;
    uint64_t groups_offset, clusters_offset, pages_offset, roots_offset, refs_offset;
    uint64_t nodes_offset, levels_offset, materials_offset, payload_offset;
    uint8_t source_hash[32], settings_hash[32];
    float bounds_min[3], bounds_max[3];
    uint32_t source_vertex_count; /* complete canonical source count, including unused trailing vertices */
    uint32_t reserved[3];
} sg_vg_header;

typedef struct sg_vg_group {
    float sphere[4];              /* common simplification sphere, NEVER the tight cluster sphere */
    float error;                 /* accumulated monotonic error; terminal flag means unbounded */
    uint32_t depth, flags, first_cluster;
    uint32_t cluster_count, first_page, page_count, parent_first;
    uint32_t parent_count, dependency_first, dependency_count, reserved;
    float uv_bounds[4];           /* minU,minV,maxU,maxV */
    uint32_t source_min, source_max;
    float max_uv_edge;
    uint32_t reserved_tail;
} sg_vg_group;

typedef struct sg_vg_cluster {
    float sphere[4], cone[4];     /* tight culling sphere; cone.w=-1 means cone disabled */
    uint32_t group, refined_group, page, vertex_offset;
    uint32_t index_offset, original_id_offset, vertex_count, index_count;
    uint32_t material_slot, flags, reserved[6];
    float uv_bounds[4];
    uint32_t source_min, source_max;
    float max_uv_edge;
    uint32_t reserved_tail;
} sg_vg_cluster;

typedef struct sg_vg_page {
    uint64_t file_offset;
    uint32_t stored_bytes, decoded_bytes, crc32, flags; /* v1 raw codec: stored == decoded == 65536 */
    uint32_t first_group, group_count;
} sg_vg_page;

typedef struct sg_vg_node {
    float sphere[4], error;
    uint32_t group, first_child, child_count; /* leaf: group != NONE; internal: contiguous children */
    uint32_t flags, level, reserved[2];
    float uv_bounds[4];
    uint32_t source_min, source_max;
    float max_uv_edge;
    uint32_t reserved_tail;
} sg_vg_node;

typedef struct sg_vg_level { uint32_t root_node, depth, first_group, group_count; } sg_vg_level;
typedef struct sg_vg_material_slot { uint32_t source_submesh; int32_t source_material; uint32_t flags, reserved; } sg_vg_material_slot;

#ifdef __cplusplus
#define SG_VG_ASSERT static_assert
#else
#define SG_VG_ASSERT _Static_assert
#endif
SG_VG_ASSERT(sizeof(sg_vg_header) == 256, "SGVG header ABI");
SG_VG_ASSERT(offsetof(sg_vg_header, file_bytes) == 72, "SGVG offsets ABI");
SG_VG_ASSERT(offsetof(sg_vg_header, source_hash) == 152, "SGVG hashes ABI");
SG_VG_ASSERT(offsetof(sg_vg_header, source_vertex_count) == 240, "SGVG source vertex count ABI");
SG_VG_ASSERT(sizeof(sg_vg_group) == 96 && offsetof(sg_vg_group, uv_bounds) == 64, "SGVG group ABI");
SG_VG_ASSERT(sizeof(sg_vg_cluster) == 128 && offsetof(sg_vg_cluster, uv_bounds) == 96, "SGVG cluster ABI");
SG_VG_ASSERT(sizeof(sg_vg_page) == 32, "SGVG page ABI");
SG_VG_ASSERT(sizeof(sg_vg_node) == 80 && offsetof(sg_vg_node, uv_bounds) == 48, "SGVG node ABI");
SG_VG_ASSERT(sizeof(sg_vg_level) == 16 && sizeof(sg_vg_material_slot) == 16, "SGVG table ABI");
#undef SG_VG_ASSERT

static inline bool sg_vg_fail(char* reason, size_t size, const char* text)
{ if (reason && size) snprintf(reason, size, "%s", text); return false; }
static inline bool sg_vg_range(uint64_t offset, uint64_t count, uint64_t stride, uint64_t limit)
{ return offset <= limit && stride && count <= (limit - offset) / stride; }
static inline bool sg_vg_sphere_valid(const float s[4])
{ return isfinite(s[0]) && isfinite(s[1]) && isfinite(s[2]) && isfinite(s[3]) && s[3] >= 0; }
static inline bool sg_vg_uv_valid(const float b[4])
{ return isfinite(b[0]) && isfinite(b[1]) && isfinite(b[2]) && isfinite(b[3]) && b[0] <= b[2] && b[1] <= b[3]; }
static inline uint32_t sg_vg_crc32(const void* bytes, size_t size)
{
    const uint8_t* data = (const uint8_t*)bytes; uint32_t crc = UINT32_MAX;
    for (size_t i = 0; i < size; i++) { crc ^= data[i]; for (int b = 0; b < 8; b++) crc = (crc >> 1) ^ (0xedb88320u & (0u - (crc & 1u))); }
    return ~crc;
}
/* Validate before allocating/reading tables. Integer arithmetic is overflow-safe. */
static inline bool sg_vg_validate_header(const sg_vg_header* h, uint64_t file_bytes, char* reason, size_t size)
{
    if (!h || memcmp(h->magic, SG_VG_MAGIC, 8) || h->version != SG_VG_VERSION || h->header_bytes != sizeof(*h)) return sg_vg_fail(reason,size,"unsupported SGVG header");
    if (h->file_bytes != file_bytes || h->page_bytes != SG_VG_PAGE_BYTES || h->vertex_bytes != 32 || (h->flags&~SG_VG_PRESERVE_TOPOLOGY) || h->max_vertices != 128 || h->max_triangles != 128 || h->max_group_clusters != 8) return sg_vg_fail(reason,size,"invalid SGVG sizes/flags");
    if (!h->group_count || !h->cluster_count || !h->page_count || !h->root_count || !h->node_count || !h->level_count || !h->material_count || !h->source_vertex_count) return sg_vg_fail(reason,size,"empty SGVG hierarchy/source");
    const uint64_t offsets[] = {h->groups_offset,h->clusters_offset,h->pages_offset,h->roots_offset,h->refs_offset,h->nodes_offset,h->levels_offset,h->materials_offset,h->payload_offset};
    const uint64_t counts[] = {h->group_count,h->cluster_count,h->page_count,h->root_count,h->ref_count,h->node_count,h->level_count,h->material_count,h->page_count};
    const uint64_t strides[] = {96,128,32,4,4,80,16,16,65536};
    uint64_t end = sizeof(*h);
    for (unsigned i=0;i<9;i++) {
        if ((offsets[i]&31u) || offsets[i]<end || !sg_vg_range(offsets[i],counts[i],strides[i],file_bytes)) return sg_vg_fail(reason,size,"invalid or overlapping SGVG table");
        end=offsets[i]+counts[i]*strides[i];
    }
    if (end != file_bytes) return sg_vg_fail(reason,size,"SGVG trailing/truncated payload");
    for (int i=0;i<3;i++) if (!isfinite(h->bounds_min[i]) || !isfinite(h->bounds_max[i]) || h->bounds_min[i]>h->bounds_max[i]) return sg_vg_fail(reason,size,"invalid SGVG bounds");
    for (int i=0;i<3;i++) if(h->reserved[i]) return sg_vg_fail(reason,size,"invalid SGVG reserved field");
    return true;
}
/* `bytes` includes only the resident directory; page contents are validated individually on I/O. */
static inline bool sg_vg_validate_directory(const void* bytes, size_t loaded_bytes, uint64_t file_bytes, char* reason, size_t size)
{
    if (!bytes || loaded_bytes<sizeof(sg_vg_header)) return sg_vg_fail(reason,size,"truncated SGVG header");
    const sg_vg_header* h=(const sg_vg_header*)bytes;
    if (!sg_vg_validate_header(h,file_bytes,reason,size)) return false;
    if (h->payload_offset>loaded_bytes) return sg_vg_fail(reason,size,"truncated SGVG directory");
    const uint8_t* base=(const uint8_t*)bytes;
    const sg_vg_group* groups=(const sg_vg_group*)(base+h->groups_offset);
    const sg_vg_cluster* clusters=(const sg_vg_cluster*)(base+h->clusters_offset);
    const sg_vg_page* pages=(const sg_vg_page*)(base+h->pages_offset);
    const uint32_t* roots=(const uint32_t*)(base+h->roots_offset), *refs=(const uint32_t*)(base+h->refs_offset);
    const sg_vg_node* nodes=(const sg_vg_node*)(base+h->nodes_offset);
    const sg_vg_level* levels=(const sg_vg_level*)(base+h->levels_offset);
    uint32_t next_cluster=0, terminals=0;
    for(uint32_t i=0;i<h->group_count;i++) {
        const sg_vg_group* g=&groups[i];
        if (!sg_vg_sphere_valid(g->sphere) || !sg_vg_uv_valid(g->uv_bounds) || !isfinite(g->error) || g->error<0 || (g->flags&~SG_VG_GROUP_TERMINAL) || g->reserved || g->source_min>g->source_max || g->source_max>=h->source_vertex_count || !isfinite(g->max_uv_edge) || g->max_uv_edge<0 || g->reserved_tail) return sg_vg_fail(reason,size,"invalid SGVG group bounds/error");
        if (g->first_cluster!=next_cluster || !g->cluster_count || g->cluster_count>8 || !sg_vg_range(g->first_cluster,g->cluster_count,1,h->cluster_count) || g->first_page>=h->page_count || g->page_count!=1 || !sg_vg_range(g->parent_first,g->parent_count,1,h->ref_count) || !sg_vg_range(g->dependency_first,g->dependency_count,1,h->ref_count)) return sg_vg_fail(reason,size,"invalid SGVG group range");
        next_cluster+=g->cluster_count;
        if (g->flags&SG_VG_GROUP_TERMINAL) { terminals++; if (g->parent_count || !(pages[g->first_page].flags&SG_VG_PAGE_PINNED)) return sg_vg_fail(reason,size,"unpinned SGVG terminal group"); }
        else if (!g->parent_count) return sg_vg_fail(reason,size,"orphan SGVG nonterminal group");
        if(g->dependency_count!=g->parent_count) return sg_vg_fail(reason,size,"incomplete SGVG dependency closure");
        for(uint32_t j=0;j<g->parent_count;j++) {
            uint32_t p=refs[g->parent_first+j];
            if(p>=h->group_count || (j && p<=refs[g->parent_first+j-1]) || groups[p].depth<=g->depth || (!(groups[p].flags&SG_VG_GROUP_TERMINAL) && groups[p].error<g->error)) return sg_vg_fail(reason,size,"invalid/cyclic SGVG parent or nonmonotonic error");
            if(refs[g->dependency_first+j]!=groups[p].first_page) return sg_vg_fail(reason,size,"incorrect SGVG dependency page");
        }
        for(uint32_t j=0;j<g->dependency_count;j++) if(refs[g->dependency_first+j]>=h->page_count) return sg_vg_fail(reason,size,"invalid SGVG dependency page");
    }
    if(next_cluster!=h->cluster_count || terminals!=h->root_count) return sg_vg_fail(reason,size,"incomplete SGVG terminal forest");
    for(uint32_t i=0;i<h->root_count;i++) {
        if(roots[i]>=h->group_count || !(groups[roots[i]].flags&SG_VG_GROUP_TERMINAL) || (i && roots[i]<=roots[i-1])) return sg_vg_fail(reason,size,"invalid SGVG root list");
    }
    for(uint32_t i=0;i<h->page_count;i++) {
        const sg_vg_page* p=&pages[i];
        if(p->file_offset!=h->payload_offset+(uint64_t)i*65536 || p->stored_bytes!=65536 || p->decoded_bytes!=65536 || (p->flags&~SG_VG_PAGE_PINNED) || p->group_count!=1 || p->first_group>=h->group_count || groups[p->first_group].first_page!=i) return sg_vg_fail(reason,size,"invalid SGVG page");
    }
    for(uint32_t i=0;i<h->cluster_count;i++) {
        const sg_vg_cluster* c=&clusters[i];
        if(c->group>=h->group_count || c->page>=h->page_count || c->material_slot>=h->material_count || c->flags || !sg_vg_sphere_valid(c->sphere) || !sg_vg_uv_valid(c->uv_bounds) || c->source_min>c->source_max || c->source_max>=h->source_vertex_count || !isfinite(c->max_uv_edge) || c->max_uv_edge<0 || c->reserved_tail) return sg_vg_fail(reason,size,"invalid SGVG cluster");
        const sg_vg_group* g=&groups[c->group];
        if(i<g->first_cluster || i-g->first_cluster>=g->cluster_count || c->page!=g->first_page || !c->vertex_count || c->vertex_count>128 || !c->index_count || c->index_count>384 || c->index_count%3 || (c->vertex_offset&31) || (c->index_offset&3) || (c->original_id_offset&3) || !sg_vg_range(c->vertex_offset,c->vertex_count,32,65536) || !sg_vg_range(c->index_offset,c->index_count,4,65536) || !sg_vg_range(c->original_id_offset,c->vertex_count,4,65536)) return sg_vg_fail(reason,size,"invalid SGVG cluster payload range");
        if(c->index_offset<c->vertex_offset+c->vertex_count*32 || c->original_id_offset<c->index_offset+c->index_count*4 || (i>g->first_cluster && c->vertex_offset<clusters[i-1].original_id_offset+clusters[i-1].vertex_count*4)) return sg_vg_fail(reason,size,"overlapping SGVG cluster streams");
        if(c->source_min<g->source_min || c->source_max>g->source_max || c->max_uv_edge>g->max_uv_edge) return sg_vg_fail(reason,size,"nonconservative SGVG group source bounds");
        if(c->refined_group!=SG_VG_NONE) {
            if(c->refined_group>=h->group_count || groups[c->refined_group].depth>=g->depth) return sg_vg_fail(reason,size,"invalid SGVG refinement");
            const sg_vg_group* r=&groups[c->refined_group]; bool found=false;
            for(uint32_t j=0;j<r->parent_count;j++) if(refs[r->parent_first+j]==c->group) found=true;
            if(!found) return sg_vg_fail(reason,size,"missing SGVG coarser dependency");
        }
        for(int j=0;j<4;j++) if(!isfinite(c->cone[j])) return sg_vg_fail(reason,size,"invalid SGVG cone");
        for(int j=0;j<6;j++) if(c->reserved[j]) return sg_vg_fail(reason,size,"invalid SGVG cluster reserved field");
    }
    for(uint32_t i=0;i<h->node_count;i++) {
        const sg_vg_node* n=&nodes[i];
        if(!sg_vg_sphere_valid(n->sphere) || !sg_vg_uv_valid(n->uv_bounds) || !isfinite(n->error) || n->error<0 || n->level>=h->level_count || (n->flags&~SG_VG_NODE_TERMINAL) || n->reserved[0] || n->reserved[1] || n->source_min>n->source_max || n->source_max>=h->source_vertex_count || !isfinite(n->max_uv_edge) || n->max_uv_edge<0 || n->reserved_tail) return sg_vg_fail(reason,size,"invalid SGVG BVH node");
        if(n->group!=SG_VG_NONE) { if(n->group>=h->group_count || n->child_count || groups[n->group].depth!=n->level) return sg_vg_fail(reason,size,"invalid SGVG BVH leaf"); }
        else if(!n->child_count || n->child_count>4 || n->first_child<=i || !sg_vg_range(n->first_child,n->child_count,1,h->node_count)) return sg_vg_fail(reason,size,"invalid/cyclic SGVG BVH child range");
        if(n->group==SG_VG_NONE) for(uint32_t j=0;j<n->child_count;j++) {
            const sg_vg_node* child=&nodes[n->first_child+j];
            if(child->level!=n->level || child->error>n->error || child->source_min<n->source_min || child->source_max>n->source_max || child->max_uv_edge>n->max_uv_edge || ((child->flags&SG_VG_NODE_TERMINAL) && !(n->flags&SG_VG_NODE_TERMINAL))) return sg_vg_fail(reason,size,"nonconservative SGVG BVH child");
        }
    }
    for(uint32_t i=0;i<h->level_count;i++) if(levels[i].depth!=i || levels[i].root_node>=h->node_count || nodes[levels[i].root_node].level!=i || !levels[i].group_count || !sg_vg_range(levels[i].first_group,levels[i].group_count,1,h->group_count)) return sg_vg_fail(reason,size,"invalid SGVG LOD level");
    return true;
}
static inline bool sg_vg_validate_page(const sg_vg_page* page, const void* bytes, size_t size)
{ return page && bytes && size==page->decoded_bytes && sg_vg_crc32(bytes,size)==page->crc32; }
#endif
