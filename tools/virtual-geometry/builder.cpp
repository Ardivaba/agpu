// Offline SGVG builder. No Vulkan/device or game runtime dependency.
#include "../../src/scene/scene_vg_format.h"
#include "../../third_party/meshoptimizer/src/meshoptimizer.h"
#define CLUSTERLOD_IMPLEMENTATION
#include "../../third_party/meshoptimizer/clusterlod.h"
#include <algorithm>
#include <array>
#include <cfloat>
#include <fstream>
#include <iostream>
#include <numeric>
#include <stdexcept>
#include <unordered_map>
#include <vector>

using Bytes=std::vector<uint8_t>;
struct Vertex { float p[3], n[3], uv[2]; };
struct InputHeader { uint32_t magic,version,vertices,indices,submeshes,reserved[3]; };
struct Submesh { uint32_t first,count; int32_t material; uint32_t source; };
struct TempCluster { std::vector<uint32_t> indices; uint32_t refined,material; float sphere[4]; };
struct TempGroup { uint32_t depth; bool terminal; float sphere[4],error; std::vector<TempCluster> clusters; };
struct Build {
    std::vector<Vertex> vertices; std::vector<uint32_t> indices; std::vector<Submesh> submeshes;
    std::vector<TempGroup> temp; uint32_t material=0;
    std::vector<sg_vg_group> groups; std::vector<sg_vg_cluster> clusters;
    std::vector<sg_vg_page> pages; std::vector<Bytes> payloads;
    std::vector<sg_vg_node> nodes; std::vector<sg_vg_level> levels;
    std::vector<uint32_t> refs,roots;
};
static void require(bool value,const char* text) { if(!value) throw std::runtime_error(text); }
static Bytes read(const char* path) {
    std::ifstream f(path,std::ios::binary|std::ios::ate); require(bool(f),"cannot open input");
    auto n=f.tellg(); require(n>=0 && uint64_t(n)<=SIZE_MAX,"invalid input size");
    Bytes b(static_cast<size_t>(n)); f.seekg(0); if(n) f.read(reinterpret_cast<char*>(b.data()),n); require(bool(f),"cannot read input"); return b;
}
static void write(const char* path,const Bytes& b) { std::ofstream f(path,std::ios::binary|std::ios::trunc); require(bool(f),"cannot open output"); f.write(reinterpret_cast<const char*>(b.data()),b.size()); require(bool(f),"cannot write output"); }
static uint32_t align32(uint32_t n) { return (n+31u)&~31u; }
static void uvReset(float* b) { b[0]=b[1]=FLT_MAX;b[2]=b[3]=-FLT_MAX; }
static void uvAdd(float* a,const float* b) { a[0]=std::min(a[0],b[0]);a[1]=std::min(a[1],b[1]);a[2]=std::max(a[2],b[2]);a[3]=std::max(a[3],b[3]); }
static float edge(const Vertex&a,const Vertex&b) { return std::hypot(a.uv[0]-b.uv[0],a.uv[1]-b.uv[1]); }
static void sphere(const Build& b,const std::vector<uint32_t>& indices,float* dest) {
    meshopt_Bounds bound=meshopt_computeClusterBounds(indices.data(),indices.size(),b.vertices[0].p,b.vertices.size(),sizeof(Vertex));
    std::copy(bound.center,bound.center+3,dest); dest[3]=bound.radius;
}
static int outputGroup(void* context,clodGroup group,const clodCluster* clusters,size_t count) {
    auto& b=*static_cast<Build*>(context); require(count>0 && count<=8,"meshoptimizer group exceeds page contract");
    TempGroup g{};g.depth=group.depth;g.terminal=group.simplified.error==FLT_MAX;g.error=g.terminal?0:group.simplified.error;
    std::copy(group.simplified.center,group.simplified.center+3,g.sphere);g.sphere[3]=group.simplified.radius;
    for(size_t i=0;i<count;i++) { TempCluster c{};c.indices.assign(clusters[i].indices,clusters[i].indices+clusters[i].index_count);c.refined=clusters[i].refined<0?SG_VG_NONE:uint32_t(clusters[i].refined);c.material=b.material;sphere(b,c.indices,c.sphere);g.clusters.push_back(std::move(c)); }
    b.temp.push_back(std::move(g));return int(b.temp.size()-1);
}
static void preserve(Build& b,const Submesh& s) {
    TempGroup g{};g.terminal=true;TempCluster c{};c.refined=SG_VG_NONE;c.material=b.material;
    std::vector<uint32_t> unique;
    auto flushCluster=[&] { if(c.indices.empty())return; sphere(b,c.indices,c.sphere);g.clusters.push_back(std::move(c));c={};c.refined=SG_VG_NONE;c.material=b.material;unique.clear(); };
    auto flushGroup=[&] { if(g.clusters.empty())return;std::vector<uint32_t> all;for(const auto& x:g.clusters)all.insert(all.end(),x.indices.begin(),x.indices.end());sphere(b,all,g.sphere);b.temp.push_back(std::move(g));g={};g.terminal=true; };
    for(uint32_t t=s.first;t<s.first+s.count;t+=3) {
        auto next=unique;for(unsigned j=0;j<3;j++)if(std::find(next.begin(),next.end(),b.indices[t+j])==next.end())next.push_back(b.indices[t+j]);
        if(next.size()>128 || c.indices.size()==384) {flushCluster();if(g.clusters.size()==8)flushGroup();next.clear();for(unsigned j=0;j<3;j++)if(std::find(next.begin(),next.end(),b.indices[t+j])==next.end())next.push_back(b.indices[t+j]);}
        unique=std::move(next);c.indices.insert(c.indices.end(),b.indices.begin()+t,b.indices.begin()+t+3);
    }
    flushCluster();flushGroup();
}
static void loadInput(Build& b,const Bytes& bytes) {
    require(bytes.size()>=sizeof(InputHeader),"truncated canonical input");InputHeader h;memcpy(&h,bytes.data(),sizeof(h));
    require(h.magic==0x49475653 && h.version==1 && h.vertices && h.indices && h.indices%3==0 && h.submeshes,"invalid canonical input header");
    uint64_t expected=sizeof(h)+uint64_t(h.vertices)*32+uint64_t(h.indices)*4+uint64_t(h.submeshes)*16;require(expected==bytes.size(),"invalid canonical input length");
    size_t at=sizeof(h);b.vertices.resize(h.vertices);memcpy(b.vertices.data(),bytes.data()+at,h.vertices*size_t(32));at+=h.vertices*size_t(32);
    b.indices.resize(h.indices);memcpy(b.indices.data(),bytes.data()+at,h.indices*size_t(4));at+=h.indices*size_t(4);
    b.submeshes.resize(h.submeshes);memcpy(b.submeshes.data(),bytes.data()+at,h.submeshes*size_t(16));
    for(const auto& v:b.vertices)for(int k=0;k<8;k++)require(std::isfinite(reinterpret_cast<const float*>(&v)[k]),"nonfinite source vertex");
    for(uint32_t i:b.indices)require(i<h.vertices,"source index outside vertex array");
    uint32_t next=0;for(const auto&s:b.submeshes){require(s.first==next && s.count && s.count%3==0 && uint64_t(s.first)+s.count<=h.indices,"submeshes must cover all triangles once in source order");next+=s.count;}require(next==h.indices,"incomplete submesh coverage");
}
static void hierarchy(Build& b,bool keep,bool foliage) {
    std::vector<unsigned int> remap(b.vertices.size());meshopt_generatePositionRemap(remap.data(),b.vertices[0].p,b.vertices.size(),sizeof(Vertex));
    std::vector<unsigned char> locks(b.vertices.size(),0);
    std::vector<uint32_t> owners(b.vertices.size(),SG_VG_NONE);
    // Lock all copies of shared material boundaries. Full attribute seams remain topologically separate.
    for(uint32_t slot=0;slot<b.submeshes.size();slot++) {const auto&s=b.submeshes[slot];for(uint32_t j=s.first;j<s.first+s.count;j++){uint32_t p=remap[b.indices[j]];if(owners[p]!=SG_VG_NONE && owners[p]!=slot)locks[p]=meshopt_SimplifyVertex_Lock;owners[p]=slot;}}
    // Partition locks alone do not preserve the original open silhouette: at the
    // terminal level a rectangular sheet can otherwise collapse into a triangle.
    // Count geometric edges, welding only for this boundary test, so attribute
    // splits on a closed hard-surface mesh do not disable all simplification.
    // Foliage (--foliage): cards are open sheets by construction. Their silhouettes are not preserved: coarse levels may
    // merge and drop cards (permissive, then sloppy simplification), which is what distant leaves need.
    for(const auto&s:b.submeshes){
        if(foliage)break;
        std::unordered_map<uint64_t,uint32_t> incidence;
        for(uint32_t t=s.first;t<s.first+s.count;t+=3)for(unsigned edge=0;edge<3;edge++){
            uint32_t a=remap[b.indices[t+edge]],c=remap[b.indices[t+(edge+1)%3]];if(a==c)continue;
            uint64_t key=(uint64_t(std::min(a,c))<<32)|std::max(a,c);incidence[key]++;
        }
        for(const auto&entry:incidence)if(entry.second!=2){locks[uint32_t(entry.first>>32)]=meshopt_SimplifyVertex_Lock;locks[uint32_t(entry.first)]=meshopt_SimplifyVertex_Lock;}
    }
    for(size_t i=0;i<locks.size();i++)locks[i]|=locks[remap[i]];
    for(b.material=0;b.material<b.submeshes.size();b.material++) {
        const auto&s=b.submeshes[b.material];if(keep){preserve(b,s);continue;}
        clodConfig config=clodDefaultConfig(128);config.max_vertices=128;config.partition_size=6;config.partition_sort=true;config.partition_spatial=true;
        config.simplify_error_merge_previous=1;config.simplify_error_merge_additive=1;config.simplify_error_edge_limit=0;
        config.simplify_permissive=foliage;config.simplify_fallback_permissive=foliage;config.simplify_fallback_sloppy=foliage;config.simplify_dilate_borders=false;
        config.simplify_preserve_folds=true;config.simplify_error_clamped=true;
        float weights[5]={.2f,.2f,.2f,.5f,.5f};clodMesh mesh{};mesh.indices=b.indices.data()+s.first;mesh.index_count=s.count;mesh.vertex_count=b.vertices.size();
        mesh.vertex_positions=b.vertices[0].p;mesh.vertex_positions_stride=32;mesh.vertex_attributes=b.vertices[0].n;mesh.vertex_attributes_stride=32;mesh.attribute_count=5;mesh.attribute_weights=weights;mesh.vertex_lock=locks.data();mesh.attribute_protect_mask=31;
        clodBuild(config,mesh,&b,outputGroup);
    }
    require(!b.temp.empty(),"empty generated hierarchy");
}
static void pack(Build& b) {
    std::vector<uint32_t> order(b.temp.size()),remap(b.temp.size());std::iota(order.begin(),order.end(),0);
    std::stable_sort(order.begin(),order.end(),[&](uint32_t a,uint32_t c){return b.temp[a].depth<b.temp[c].depth;});
    for(uint32_t i=0;i<order.size();i++)remap[order[i]]=i;
    b.groups.resize(order.size());b.pages.resize(order.size());b.payloads.resize(order.size());
    std::vector<std::vector<uint32_t>> parents(order.size());
    for(uint32_t gi=0;gi<order.size();gi++) {
        const auto&t=b.temp[order[gi]];auto&g=b.groups[gi];std::copy(t.sphere,t.sphere+4,g.sphere);g.error=t.error;g.depth=t.depth;g.flags=t.terminal?SG_VG_GROUP_TERMINAL:0;g.first_cluster=uint32_t(b.clusters.size());g.cluster_count=uint32_t(t.clusters.size());g.first_page=gi;g.page_count=1;g.source_min=SG_VG_NONE;uvReset(g.uv_bounds);
        auto&page=b.pages[gi];page.stored_bytes=page.decoded_bytes=65536;page.first_group=gi;page.group_count=1;page.flags=t.terminal?SG_VG_PAGE_PINNED:0;
        if(t.terminal)b.roots.push_back(gi);
        auto&data=b.payloads[gi];data.resize(65536,0);uint32_t cursor=0;
        for(const auto&tc:t.clusters) {
            sg_vg_cluster c{};std::copy(tc.sphere,tc.sphere+4,c.sphere);c.cone[3]=-1;c.group=gi;c.refined_group=tc.refined==SG_VG_NONE?SG_VG_NONE:remap[tc.refined];c.page=gi;c.material_slot=tc.material;c.source_min=SG_VG_NONE;uvReset(c.uv_bounds);
            std::array<uint32_t,128> originals{};std::array<unsigned char,384> local{};
            c.vertex_count=uint32_t(clodLocalIndices(originals.data(),local.data(),tc.indices.data(),tc.indices.size()));c.index_count=uint32_t(tc.indices.size());require(c.vertex_count<=128 && c.index_count<=384,"cluster overflow");
            c.vertex_offset=align32(cursor);c.index_offset=c.vertex_offset+c.vertex_count*32;c.original_id_offset=c.index_offset+c.index_count*4;cursor=c.original_id_offset+c.vertex_count*4;require(cursor<=65536,"group does not fit page");
            for(uint32_t v=0;v<c.vertex_count;v++){const Vertex&src=b.vertices[originals[v]];memcpy(data.data()+c.vertex_offset+v*32,&src,32);memcpy(data.data()+c.original_id_offset+v*4,&originals[v],4);float uv[4]={src.uv[0],src.uv[1],src.uv[0],src.uv[1]};uvAdd(c.uv_bounds,uv);c.source_min=std::min(c.source_min,originals[v]);c.source_max=std::max(c.source_max,originals[v]);}
            for(uint32_t j=0;j<c.index_count;j++){uint32_t index=local[j];memcpy(data.data()+c.index_offset+j*4,&index,4);}
            for(size_t j=0;j<tc.indices.size();j+=3)for(unsigned k=0;k<3;k++)c.max_uv_edge=std::max(c.max_uv_edge,edge(b.vertices[tc.indices[j+k]],b.vertices[tc.indices[j+(k+1)%3]]));
            if(c.refined_group!=SG_VG_NONE){require(c.refined_group<gi,"unordered refinement DAG");auto&r=b.groups[c.refined_group];parents[c.refined_group].push_back(gi);uvAdd(c.uv_bounds,r.uv_bounds);c.source_min=std::min(c.source_min,r.source_min);c.source_max=std::max(c.source_max,r.source_max);c.max_uv_edge=std::max(c.max_uv_edge,r.max_uv_edge);g.error=std::max(g.error,r.error);}
            uvAdd(g.uv_bounds,c.uv_bounds);g.source_min=std::min(g.source_min,c.source_min);g.source_max=std::max(g.source_max,c.source_max);g.max_uv_edge=std::max(g.max_uv_edge,c.max_uv_edge);b.clusters.push_back(c);
        }
        page.crc32=sg_vg_crc32(data.data(),data.size());
    }
    for(uint32_t i=0;i<b.groups.size();i++){auto&p=parents[i];std::sort(p.begin(),p.end());p.erase(std::unique(p.begin(),p.end()),p.end());auto&g=b.groups[i];g.parent_first=uint32_t(b.refs.size());g.parent_count=uint32_t(p.size());b.refs.insert(b.refs.end(),p.begin(),p.end());g.dependency_first=uint32_t(b.refs.size());g.dependency_count=uint32_t(p.size());for(uint32_t parent:p)b.refs.push_back(b.groups[parent].first_page);}
}
static void nodeBounds(Build& b,sg_vg_node& n,const std::vector<uint32_t>& ids) {
    float lo[3]={FLT_MAX,FLT_MAX,FLT_MAX},hi[3]={-FLT_MAX,-FLT_MAX,-FLT_MAX};uvReset(n.uv_bounds);n.source_min=SG_VG_NONE;
    for(uint32_t id:ids){auto&g=b.groups[id];for(int k=0;k<3;k++){lo[k]=std::min(lo[k],g.sphere[k]-g.sphere[3]);hi[k]=std::max(hi[k],g.sphere[k]+g.sphere[3]);}n.error=std::max(n.error,g.error);n.flags|=g.flags&SG_VG_GROUP_TERMINAL;uvAdd(n.uv_bounds,g.uv_bounds);n.source_min=std::min(n.source_min,g.source_min);n.source_max=std::max(n.source_max,g.source_max);n.max_uv_edge=std::max(n.max_uv_edge,g.max_uv_edge);}
    for(int k=0;k<3;k++)n.sphere[k]=(lo[k]+hi[k])*.5f;
    for(uint32_t id:ids){auto&g=b.groups[id];float dx=g.sphere[0]-n.sphere[0],dy=g.sphere[1]-n.sphere[1],dz=g.sphere[2]-n.sphere[2];n.sphere[3]=std::max(n.sphere[3],std::sqrt(dx*dx+dy*dy+dz*dz)+g.sphere[3]);}
    n.sphere[3]=std::nextafter(n.sphere[3],FLT_MAX);
}
static void buildNode(Build& b,uint32_t index,std::vector<uint32_t> ids,uint32_t level) {
    sg_vg_node n{};n.group=SG_VG_NONE;n.level=level;nodeBounds(b,n,ids);
    if(ids.size()==1)n.group=ids[0];
    else {
        float lo[3]={FLT_MAX,FLT_MAX,FLT_MAX},hi[3]={-FLT_MAX,-FLT_MAX,-FLT_MAX};for(uint32_t id:ids)for(int k=0;k<3;k++){lo[k]=std::min(lo[k],b.groups[id].sphere[k]);hi[k]=std::max(hi[k],b.groups[id].sphere[k]);}
        int axis=0;for(int k=1;k<3;k++)if(hi[k]-lo[k]>hi[axis]-lo[axis])axis=k;
        std::stable_sort(ids.begin(),ids.end(),[&](uint32_t a,uint32_t c){return b.groups[a].sphere[axis]<b.groups[c].sphere[axis];});
        n.child_count=uint32_t(std::min(size_t(4),ids.size()));n.first_child=uint32_t(b.nodes.size());b.nodes.resize(b.nodes.size()+n.child_count);
        for(uint32_t j=0;j<n.child_count;j++){size_t first=ids.size()*j/n.child_count,end=ids.size()*(j+1)/n.child_count;buildNode(b,n.first_child+j,std::vector<uint32_t>(ids.begin()+first,ids.begin()+end),level);}
    }
    b.nodes[index]=n;
}
template<class T> static uint64_t append(Bytes& bytes,const std::vector<T>& v) {bytes.resize((bytes.size()+31)&~size_t(31),0);uint64_t at=bytes.size();require(v.size()<=(SIZE_MAX-bytes.size())/sizeof(T),"directory size overflow");bytes.resize(bytes.size()+v.size()*sizeof(T));if(!v.empty())memcpy(bytes.data()+at,v.data(),v.size()*sizeof(T));return at;}
static void fromHex(uint8_t* bytes,const char* text) {require(strlen(text)==64,"hash must have64 hex digits");for(int i=0;i<32;i++){unsigned v=0;for(int j=0;j<2;j++){char c=text[i*2+j];require((c>='0'&&c<='9')||(c>='a'&&c<='f'),"invalid hash");v=v*16+unsigned(c<='9'?c-'0':c-'a'+10);}bytes[i]=uint8_t(v);}}
static bool validate(const Bytes& bytes) {
    char error[240];require(sg_vg_validate_directory(bytes.data(),bytes.size(),bytes.size(),error,sizeof(error)),error);
    const auto*h=reinterpret_cast<const sg_vg_header*>(bytes.data());const auto*p=reinterpret_cast<const sg_vg_page*>(bytes.data()+h->pages_offset);const auto*c=reinterpret_cast<const sg_vg_cluster*>(bytes.data()+h->clusters_offset);
    for(uint32_t i=0;i<h->page_count;i++)require(sg_vg_validate_page(&p[i],bytes.data()+p[i].file_offset,65536),"page CRC mismatch");
    for(uint32_t i=0;i<h->cluster_count;i++){const auto&x=c[i];const uint8_t*page=bytes.data()+p[x.page].file_offset;for(uint32_t k=0;k<x.vertex_count;k++){Vertex v;memcpy(&v,page+x.vertex_offset+k*32,32);for(int j=0;j<8;j++)require(std::isfinite(reinterpret_cast<float*>(&v)[j]),"nonfinite page vertex");uint32_t id;memcpy(&id,page+x.original_id_offset+k*4,4);require(id>=x.source_min && id<=x.source_max,"original vertex ID outside source bounds");}for(uint32_t k=0;k<x.index_count;k++){uint32_t id;memcpy(&id,page+x.index_offset+k*4,4);require(id<x.vertex_count,"page triangle index out of range");}}
    return true;
}
int main(int argc,char**argv) {try {
    if(argc==3 && std::string(argv[1])=="--validate"){auto bytes=read(argv[2]);validate(bytes);std::cout<<"SGVG valid\n";return 0;}
    if(argc==5 && std::string(argv[1])=="--proxy"){
        // A trace proxy: the source welded by position across every material and attribute split (so the simplifier can
        // collapse across them), simplified toward ratio of its triangles within half a metre, then sloppily when
        // topology stops it short. SGVP: {magic,version,vertices,indices,reserved[4]} + P3/N3/UV2 vertices + uint32 indices.
        Build b;auto input=read(argv[2]);loadInput(b,input);float ratio=std::stof(argv[4]);require(ratio>0&&ratio<=1,"ratio must be in (0,1]");
        size_t n=b.vertices.size();std::vector<float> pos(n*3);for(size_t i=0;i<n;i++)for(int k=0;k<3;k++)pos[i*3+k]=b.vertices[i].p[k];
        std::vector<unsigned> remap(n);size_t unique=meshopt_generateVertexRemap(remap.data(),b.indices.data(),b.indices.size(),pos.data(),n,12);
        std::vector<unsigned> idx(b.indices.size());meshopt_remapIndexBuffer(idx.data(),b.indices.data(),b.indices.size(),remap.data());
        std::vector<Vertex> verts(unique);meshopt_remapVertexBuffer(verts.data(),b.vertices.data(),n,sizeof(Vertex),remap.data());
        std::vector<float> upos(unique*3);for(size_t i=0;i<unique;i++)for(int k=0;k<3;k++)upos[i*3+k]=verts[i].p[k];
        // Each proxy triangle keeps a material: the sgvi submeshes carry the material ordinal per source triangle; a unique
        // vertex owns the ordinal of the first source triangle on it, and a proxy triangle takes its vertices' majority.
        std::vector<int32_t> owner(unique,-1);
        for(const auto&sm:b.submeshes)for(uint32_t j=sm.first;j<sm.first+sm.count;j++){uint32_t u=remap[b.indices[j]];if(owner[u]<0)owner[u]=sm.material;}
        size_t target=std::max<size_t>(3,size_t(double(idx.size())*ratio)/3*3);
        std::vector<uint32_t> ranges;   // {first index, index count, material ordinal} per group
        std::vector<unsigned> out(idx.size());float err=0;
        size_t count=meshopt_simplify(out.data(),idx.data(),idx.size(),upos.data(),unique,12,target,0.5f,meshopt_SimplifyErrorAbsolute|meshopt_SimplifyPrune,&err);
        if(count>target*3/2){std::vector<unsigned> sloppy(count);float e2=0;size_t c2=meshopt_simplifySloppy(sloppy.data(),out.data(),count,upos.data(),unique,12,nullptr,target,FLT_MAX,&e2);if(c2>=3&&c2<count){sloppy.resize(c2);out.swap(sloppy);count=c2;err=std::max(err,e2);}}
        out.resize(count);
        // group the proxy triangles by material (stable), remembering each group's range
        {
            size_t tris=count/3;std::vector<int32_t> tmat(tris);
            for(size_t t=0;t<tris;t++){int32_t a=owner[out[t*3]],c=owner[out[t*3+1]],d=owner[out[t*3+2]];tmat[t]=(c==d)?c:a;if(tmat[t]<0)tmat[t]=std::max(a,std::max(c,d));tmat[t]=std::min(tmat[t],255);}   // 256 geometries per BLAS
            std::vector<size_t> order(tris);std::iota(order.begin(),order.end(),0);std::stable_sort(order.begin(),order.end(),[&](size_t x,size_t y){return tmat[x]<tmat[y];});
            std::vector<unsigned> sorted(count);for(size_t t=0;t<tris;t++)for(int k=0;k<3;k++)sorted[t*3+k]=out[order[t]*3+k];
            out.swap(sorted);
            for(size_t t=0;t<tris;){size_t e=t;while(e<tris&&tmat[order[e]]==tmat[order[t]])e++;ranges.push_back(uint32_t(t*3));ranges.push_back(uint32_t((e-t)*3));ranges.push_back(uint32_t(std::max(tmat[order[t]],0)));t=e;}
        }
        std::vector<unsigned> fetch(unique);size_t packed=meshopt_optimizeVertexFetchRemap(fetch.data(),out.data(),count,unique);
        std::vector<Vertex> final(packed);meshopt_remapVertexBuffer(final.data(),verts.data(),unique,sizeof(Vertex),fetch.data());
        std::vector<unsigned> indices(count);meshopt_remapIndexBuffer(indices.data(),out.data(),count,fetch.data());
        Bytes file(32,0);uint32_t h[8]={0x50564753u,2,uint32_t(packed),uint32_t(count),uint32_t(ranges.size()/3),0,0,0};memcpy(file.data(),h,32);
        append(file,final);append(file,indices);append(file,ranges);write(argv[3],file);
        std::cout<<"{\"vertices\":"<<packed<<",\"indices\":"<<count<<",\"sourceTriangles\":"<<b.indices.size()/3<<",\"error\":"<<err<<"}\n";return 0;
    }
    require(argc==6,"usage: builder input.sgvi output.sgvg source-sha256 settings-sha256 mode(0|1 keep topology|2 foliage)");
    Build b;auto input=read(argv[1]);loadInput(b,input);bool keep=std::string(argv[5])=="1",foliage=std::string(argv[5])=="2";hierarchy(b,keep,foliage);pack(b);
    for(uint32_t first=0;first<b.groups.size();){uint32_t end=first+1,depth=b.groups[first].depth;while(end<b.groups.size() && b.groups[end].depth==depth)end++;require(depth==b.levels.size(),"hierarchy has missing LOD level");uint32_t root=uint32_t(b.nodes.size());b.nodes.emplace_back();std::vector<uint32_t> ids(end-first);std::iota(ids.begin(),ids.end(),first);buildNode(b,root,std::move(ids),depth);b.levels.push_back({root,depth,first,end-first});first=end;}
    sg_vg_header h{};h.source_vertex_count=uint32_t(b.vertices.size());memcpy(h.magic,SG_VG_MAGIC,8);h.version=1;h.header_bytes=256;h.page_bytes=65536;h.flags=keep?SG_VG_PRESERVE_TOPOLOGY:0;h.vertex_bytes=32;h.max_vertices=128;h.max_triangles=128;h.max_group_clusters=8;h.group_count=uint32_t(b.groups.size());h.cluster_count=uint32_t(b.clusters.size());h.page_count=uint32_t(b.pages.size());h.root_count=uint32_t(b.roots.size());h.ref_count=uint32_t(b.refs.size());h.node_count=uint32_t(b.nodes.size());h.level_count=uint32_t(b.levels.size());h.material_count=uint32_t(b.submeshes.size());fromHex(h.source_hash,argv[3]);fromHex(h.settings_hash,argv[4]);
    for(int k=0;k<3;k++){h.bounds_min[k]=FLT_MAX;h.bounds_max[k]=-FLT_MAX;for(const auto&v:b.vertices){h.bounds_min[k]=std::min(h.bounds_min[k],v.p[k]);h.bounds_max[k]=std::max(h.bounds_max[k],v.p[k]);}}
    std::vector<sg_vg_material_slot> materials;for(const auto&s:b.submeshes)materials.push_back({s.source,s.material,0,0});
    Bytes file(sizeof(h),0);h.groups_offset=append(file,b.groups);h.clusters_offset=append(file,b.clusters);h.pages_offset=append(file,b.pages);h.roots_offset=append(file,b.roots);h.refs_offset=append(file,b.refs);h.nodes_offset=append(file,b.nodes);h.levels_offset=append(file,b.levels);h.materials_offset=append(file,materials);file.resize((file.size()+31)&~size_t(31),0);h.payload_offset=file.size();
    for(uint32_t i=0;i<b.pages.size();i++){b.pages[i].file_offset=file.size();file.insert(file.end(),b.payloads[i].begin(),b.payloads[i].end());}h.file_bytes=file.size();memcpy(file.data(),&h,sizeof(h));memcpy(file.data()+h.pages_offset,b.pages.data(),b.pages.size()*sizeof(sg_vg_page));validate(file);write(argv[2],file);
    std::cout<<"{\"groups\":"<<h.group_count<<",\"clusters\":"<<h.cluster_count<<",\"pages\":"<<h.page_count<<",\"roots\":"<<h.root_count<<",\"levels\":"<<h.level_count<<",\"bytes\":"<<h.file_bytes<<"}\n";
    return 0;
} catch(const std::exception&e){std::cerr<<"SGVG: "<<e.what()<<"\n";return 1;} }
