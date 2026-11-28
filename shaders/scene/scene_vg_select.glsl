/* Shared selector for rigid meshes and component-generated G# bounds variants. GPU breadth-first traversal uses
 * dispatch boundaries for publication: no global spinlocks or cross-workgroup forward-progress assumptions.
 * The provisional raster is depth-only. After correction, capacity is checked before committing a coherent cut.
 */
#include "scene_vg_types.glsl"

bool sgVgAddress(uvec2 a) { return any(notEqual(a,uvec2(0))); }
/* Dual-view selection: the view of the work item / candidate being processed (0 camera, 1 shadow). */
uint sg_vgView = 0u;
/* Copied SGVG meshes (scene_vg_gpu.h): the copy of the work item being processed (0 for every other mesh). */
uint sg_vgCopy = 0u;
bool sgVgDual() { return (sg_vg.flags & 64u) != 0u; }
bool sgVgShadow() { return sgVgDual() ? sg_vgView != 0u : (sg_vg.flags & 2u) != 0u; }
uvec2 sgVgShadowSize() { return sgVgDual() ? uvec2(sg_vg.shadow_width,sg_vg.shadow_height) : uvec2(sg_vg.width,sg_vg.height); }
uint sgVgViewTag() { return sgVgDual() && sg_vgView != 0u ? (1u<<30u) : 0u; }
bool sgVgStats() { return (sg_vgp.pass==1u || (sg_vg.flags&128u)!=0u) && !sgVgShadow() && sgVgAddress(sg_vg.stats); }
uint sgVgVariant(uint slot) {
    uint v = sgVgAddress(sg_vg.claims) ? SgVgU(sg_vg.claims).d[slot] >> 24u : 0u;
    return v <= sg_vg.variant_count ? v : 0u;
}
bool sgVgInstanceReady(uint slot, out SgVgInstance inst, out SgVgMesh mesh) {
    if(slot >= sg_vg.instance_capacity) return false;
    inst = SgVgInstances(sg_vg.instances).d[slot];
    uint need = sgVgShadow() ? 7u : 3u;
    if((inst.flags & need) != need || inst.mesh >= sg_vg.mesh_count) return false;
    if((sg_vg.flags & 8u) != 0u && (inst.flags & 32u) != 0u) return false;
    mesh = SgVgMeshes(sg_vg.meshes).d[inst.mesh];
    if((mesh.flags & SG_VG_PROCEDURAL)!=0u) return mesh.level_count>0u && mesh.node_count>0u && mesh.root_count>0u;
    return sgVgAddress(mesh.groups) && mesh.group_count > 0u;
}
vec3 sgVgRotate(vec4 q, vec3 p) { return p + 2.0 * cross(q.xyz, cross(q.xyz,p) + q.w*p); }
vec3 sgVgToSbox(vec3 p) { return vec3(-p.z,-p.x,p.y)/SG_VG_INCH; }
vec3 sgVgFromSbox(vec3 p) { return vec3(-p.y,p.z,-p.x)*SG_VG_INCH; }

SgGeometryBounds sgVgBounds(uint slot, uint element, bool cluster, vec4 sphere, float error, vec4 uv,
                            uint sourceMin, uint sourceMax, float maxUvEdge) {
    SgVgInstance inst = SgVgInstances(sg_vg.instances).d[slot];
    float scale = max(abs(inst.scale.x),max(abs(inst.scale.y),abs(inst.scale.z)));
    SgGeometryBounds b;
    b.center = sgVgToSbox(inst.position.xyz + sgVgRotate(inst.rotation,sphere.xyz*inst.scale.xyz));
    b.radius = sphere.w*scale/SG_VG_INCH; b.error = error*scale/SG_VG_INCH;
    b.uvMin=uv.xy; b.uvMax=uv.zw; b.geometryId=inst.mesh; b.elementId=element; b.isCluster=cluster;
    b.sourceMin=sourceMin; b.sourceMax=sourceMax; b.maxUvEdge=maxUvEdge; b.valid=true; b.visible=true; b.cullPad=0.0;
    b=sgVgDeformBounds(slot,b);
    b.valid=b.valid && !any(isnan(b.center)) && !any(isinf(b.center)) && !isnan(b.radius) && !isinf(b.radius)
        && !isnan(b.error) && !isinf(b.error) && b.radius>=0.0 && b.error>=0.0
        && !isnan(b.cullPad) && !isinf(b.cullPad) && b.cullPad>=0.0;
    b.center=sgVgFromSbox(b.center); b.radius*=SG_VG_INCH; b.error*=SG_VG_INCH; b.cullPad*=SG_VG_INCH;
    return b;
}
/* ---- procedural grid tiles (scene_vg_gpu.h): an implicit quadtree; the G# bounds hook supplies sphere/error. */
uint sgVgTileCode(uint level,uint x,uint y) { return (level<<28u)|(y<<14u)|x; }
/* ---- procedural tile vertex cache (scene_vg_gpu.h): one vertex-hook run per distinct tile and render. */
uint sgVgCacheKey(uint slot,uint code,uint edges) {
    uint h=slot*0x9E3779B1u^code; h^=h>>16u; h*=0x85EBCA6Bu; h^=edges*0xC2B2AE35u+0x27D4EB2Fu; h^=h>>13u; h*=0xC2B2AE35u; h^=h>>16u;
    return h|1u;
}
bool sgVgCacheable(uint slot,SgVgMesh mesh,uint variant) {
    return sgVgAddress(sg_vg.vcache) && mesh.node_count<=SG_VG_VCACHE_MAX_TILE && variant<SG_VG_VCACHE_VARIANTS
        && SgVgU(sg_vg.vcache).d[variant*4u+3u]!=0u;
}
/* COUNT: the first candidate of a key takes a slot and queues it for its variant's SHADE dispatch. */
void sgVgCacheInsert(uint slot,SgVgMesh mesh,uint code,uint edges) {
    uint variant=sgVgVariant(slot);
    if(!sgVgCacheable(slot,mesh,variant)) return;
    uint key=sgVgCacheKey(slot,code,edges), mask=sg_vg.vcache_buckets-1u;
    for(uint p=0u;p<SG_VG_VCACHE_PROBES;p++) {
        uint b=(key+p)&mask, prev=atomicCompSwap(SgVgU(sg_vg.vcache_keys).d[b],0u,key);
        if(prev==key) return;   /* already this render's (a 32-bit hash collision is caught by EMIT's header check) */
        if(prev!=0u) continue;
        uint s=atomicAdd(SgVgU(sg_vg.vcache).d[SG_VG_VCACHE_VARIANTS*4u],1u);
        SgVgU(sg_vg.vcache_keys).d[sg_vg.vcache_buckets+b]=s<sg_vg.vcache_capacity?s:SG_VG_INVALID;
        if(s>=sg_vg.vcache_capacity) return;
        uint h=s*SG_VG_VCACHE_SLOT_WORDS;
        SgVgU pool=SgVgU(sg_vg.vcache_pool);
        pool.d[h]=code; pool.d[h+1u]=slot; pool.d[h+2u]=edges; pool.d[h+3u]=SgVgU(sg_vg.claims).d[slot]&0xFFFFFFu;
        pool.d[h+4u]=key; pool.d[h+5u]=mesh.node_count; pool.d[h+6u]=mesh.root_count; pool.d[h+7u]=variant;
        uint e=atomicAdd(SgVgU(sg_vg.vcache).d[variant*4u],SG_VG_VCACHE_GROUPS)/SG_VG_VCACHE_GROUPS;
        SgVgU(sg_vg.vcache_lists).d[variant*sg_vg.vcache_capacity+e]=s;
        if(sgVgAddress(sg_vg.stats)) atomicAdd(SgVgU(sg_vg.stats).d[13],1u);
        return;
    }
}
/* EMIT: the key's slot as a pool word offset, or SG_VG_INVALID (not cached: the vertex program runs the hook). */
uint sgVgCacheFind(uint slot,SgVgMesh mesh,uint code,uint edges) {
    if(!sgVgCacheable(slot,mesh,sgVgVariant(slot))) return SG_VG_INVALID;
    uint key=sgVgCacheKey(slot,code,edges), mask=sg_vg.vcache_buckets-1u;
    for(uint p=0u;p<SG_VG_VCACHE_PROBES;p++) {
        uint b=(key+p)&mask, k=SgVgU(sg_vg.vcache_keys).d[b];
        if(k==0u) return SG_VG_INVALID;
        if(k!=key) continue;
        uint s=SgVgU(sg_vg.vcache_keys).d[sg_vg.vcache_buckets+b];
        if(s>=sg_vg.vcache_capacity) return SG_VG_INVALID;
        uint h=s*SG_VG_VCACHE_SLOT_WORDS;
        SgVgU pool=SgVgU(sg_vg.vcache_pool);
        if(pool.d[h]!=code || pool.d[h+1u]!=slot || pool.d[h+2u]!=edges) return SG_VG_INVALID;
        return sg_vg.vcache_base+h;
    }
    return SG_VG_INVALID;
}
/* ---- One bounds call site. The G# bounds hook (sgVgDeformBounds) is inlined wherever it is called, and it can be large
   (the planet hooks sample geography and caches): every selection stage that bounds things (SG_VG_SELECT_TRAVERSE,
   TILE_EDGES, FALLBACK) runs as a small state machine around this one call (sgVgRunBounds). The geometry programs
   had nine copies of the hook (10k+ instructions, minutes of driver compile time), and a traversal round lasted as
   long as the cold code path of its longest lane. */
const uint SG_VG_REQ_TILE=1u, SG_VG_REQ_GROUP=2u, SG_VG_REQ_CLUSTER=3u, SG_VG_REQ_NODE=4u;
SgGeometryBounds sgVgRequestBounds(uint type,uint slot,uint element,SgVgMesh mesh) {
    vec4 sphere, uv; float error, edge; uint smin, smax; bool cluster=false;
    if(type==SG_VG_REQ_TILE) {
        uint level=element>>28u, x=element&0x3FFFu, y=(element>>14u)&0x3FFFu;
        float n=float(mesh.root_count<<level), cells=n*float(mesh.node_count);
        uv=vec4(float(x),float(y),float(x+1u),float(y+1u))/n;
        /* Without a hook the grid is the mesh-local plane (2u-1, 0, 2v-1); its error is a nominal cell size. */
        sphere=vec4(uv.x+uv.z-1.0,0.0,uv.y+uv.w-1.0,1.41421356/n*1.0001);
        error=2.0/cells; smin=level; smax=mesh.level_count-1u; edge=1.0/cells;
    } else if(type==SG_VG_REQ_CLUSTER) {
        SgVgCluster c=SgVgClusters(mesh.clusters).d[element];
        sphere=c.sphere; error=0.0; uv=c.uv_bounds; smin=c.source_min; smax=c.source_max; edge=c.max_uv_edge; cluster=true;
    } else if(type==SG_VG_REQ_GROUP) {
        SgVgGroup g=SgVgGroups(mesh.groups).d[element];
        sphere=g.sphere; error=g.error; uv=g.uv_bounds; smin=g.source_min; smax=g.source_max; edge=g.max_uv_edge;
    } else {
        SgVgNode node=SgVgNodes(mesh.nodes).d[element];
        sphere=node.sphere; error=node.error; uv=node.uv_bounds; smin=node.source_min; smax=node.source_max; edge=node.max_uv_edge;
    }
    if(type!=SG_VG_REQ_TILE) { smin+=sg_vgCopy*mesh.copy_stride; smax+=sg_vgCopy*mesh.copy_stride; }
    SgGeometryBounds b=sgVgBounds(slot,element,cluster,sphere,error,uv,smin,smax,edge);
    /* No size cull in any pass (UE5 has none): a copy casts its shadow at any distance, at the shadow map's one-texel
       LOD (sgVgErrorPixels), so a far plant is a few coarse clusters, never an absent shadow. */
    return b;
}
/* UE5's GetProjectedEdgeScales (NaniteCullingCommon.ush), x: the smallest depth-times-cosine any point of the sphere has
   in the camera's view, so error / x is the largest size the error can project to anywhere on screen (the periphery
   gets the same 1 px as the centre; the Euclidean distance under-refined it by up to 1/cos^2 of the view angle). A
   sphere wholly behind the near plane (only a shadow cut ever asks) keeps its distance: UE's 0 would refine it fully. */
float sgVgEdgeScale(SgVgFrame f, vec3 c, float r) {
    float zNear=max(sg_vg.near_clip,1e-5);
    vec3 o=c-f.cameraPos.xyz;
    float d2=dot(o,o);
    float Z=(f.viewProj*vec4(c,1.0)).w;
    if(Z+r<=zNear || f.proj[3][3]>=1.0) return max(sqrt(d2)-r,zNear);
    float x2=max(d2-Z*Z,0.0), X=sqrt(x2);
    float dt2=d2-r*r, dt=sqrt(max(dt2,0.0));
    float Ty=(-r*X+dt*Z)/max(d2,1e-20);
    float H=zNear-Z;
    if(dt2<0.0 || Ty*dt<zNear) { float Tx=X+sqrt(max(r*r-H*H,0.0)); Ty=zNear*inversesqrt(Tx*Tx+zNear*zNear); }
    return max(Z-r,zNear)*Ty;
}
float sgVgErrorPixels(SgGeometryBounds b) {
    if(!b.valid) return 1e30;
    SgVgFrame f=SgVgFrameBuffer(sg_vg.frame).d;
    if(sgVgShadow()) {
        float sx=length(vec3(f.shadowViewProj[0][0],f.shadowViewProj[1][0],f.shadowViewProj[2][0]));
        float sy=length(vec3(f.shadowViewProj[0][1],f.shadowViewProj[1][1],f.shadowViewProj[2][1]));
        uvec2 size=sgVgShadowSize();
        return b.error*0.5*max(sx*float(size.x),sy*float(size.y));
    }
    return b.error*abs(f.proj[1][1])*float(sg_vg.height)*0.5/max(sgVgEdgeScale(f,b.center,b.radius),1e-6);
}
bool sgVgFrustum(SgGeometryBounds b) {
    if(!b.valid) return true;
    if(!b.visible) return false;
    SgVgFrame f=SgVgFrameBuffer(sg_vg.frame).d;
    for(int i=0;i<6;i++) {
        vec4 plane=sgVgShadow()?f.shadowFrustum[i]:f.frustum[i];
        if(dot(plane.xyz,b.center)+plane.w < -(b.radius+b.cullPad)) return false;
    }
    return true;
}
bool sgVgOccluded(SgGeometryBounds b) {
    if(!b.valid || sgVgShadow() || (sg_vg.flags & 4u)==0u || sg_vg.hiz_mips==0u) return false;
    if(sg_vgp.pass==0u && (sg_vg.flags & 1u)==0u) return false;
    mat4 matrix=sg_vgp.pass==0u?sg_vg.previous_view_proj:SgVgFrameBuffer(sg_vg.frame).d.viewProj;
    vec2 low=vec2(1e30), high=vec2(-1e30); float nearest=0.0;
    float cull=b.radius+b.cullPad;
    for(int i=0;i<8;i++) {
        vec3 corner=b.center+vec3((i&1)==0?-cull:cull,(i&2)==0?-cull:cull,(i&4)==0?-cull:cull);
        vec4 p=matrix*vec4(corner,1.0);
        if(p.w<=1e-5 || p.z>=p.w) return false;
        vec3 ndc=p.xyz/p.w; low=min(low,ndc.xy); high=max(high,ndc.xy); nearest=max(nearest,ndc.z);
    }
    /* Outside old viewport is unknown, not occluded. Current frustum was tested separately. */
    if(any(lessThan(low,vec2(-1))) || any(greaterThan(high,vec2(1)))) return false;
    /* One pixel of outward rounding absorbs projection/raster edge precision. Expanding beyond the old
       viewport means unknown coverage, never permission to clamp away potentially visible geometry. */
    vec2 margin=1.0/vec2(max(sg_vg.width,1u),max(sg_vg.height,1u));
    low=low*0.5+0.5-margin; high=high*0.5+0.5+margin;
    if(any(lessThan(low,vec2(0))) || any(greaterThan(high,vec2(1)))) return false;
    float pixels=max((high.x-low.x)*float(sg_vg.width),(high.y-low.y)*float(sg_vg.height));
    int mip=int(clamp(ceil(log2(max(pixels,1.0))),0.0,float(sg_vg.hiz_mips-1u)));
    ivec2 size=max((sg_vgp.pass==0u?textureSize(sgVgHizPrevious,0):textureSize(sgVgHizCurrent,0))>>mip,ivec2(1));
    ivec2 a=clamp(ivec2(floor(low*vec2(size))),ivec2(0),size-1);
    ivec2 z=clamp(ivec2(floor(high*vec2(size))),ivec2(0),size-1);
    float farthest=1.0;
    for(int y=0;y<2;y++) for(int x=0;x<2;x++) {
        ivec2 p=ivec2(x==0?a.x:z.x,y==0?a.y:z.y);
        float d=sg_vgp.pass==0u?texelFetch(sgVgHizPrevious,p,mip).r:texelFetch(sgVgHizCurrent,p,mip).r;
        farthest=min(farthest,d);
    }
    return nearest < farthest-max(sg_vg.occlusion_bias,0.0);
}
/* The refine decision of one tile. Neighbour edges re-evaluate exactly this predicate on the neighbour's ancestors.
   Tiles measure error against the camera in every view: the shadow view then casts from the very cut the camera
   draws (only its frustum differs), so a surface never shadows itself from a different LOD. */
bool sgVgTileRefine(SgGeometryBounds b,uint level,SgVgMesh mesh) {
    if(level+1u>=mesh.level_count) return false;
    if(!b.valid) return true;
    if(!b.visible || !sgVgFrustum(b)) return false;
    SgVgFrame f=SgVgFrameBuffer(sg_vg.frame).d;
    float pixels=b.error*abs(f.proj[1][1])*f.viewport.y*0.5/max(sgVgEdgeScale(f,b.center,b.radius),1e-6);
    return pixels>max(sg_vg.error_pixels,0.0);
}
void sgVgOverflow(uint slot,uint reason) {
    atomicOr(SgVgCounterBuffer(sg_vg.counters).d.overflow,reason);
    if(slot<sg_vg.instance_capacity && atomicOr(SgVgU(sg_vg.fallbacks).d[slot],1u)==0u)
        atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.fallback_count,1u);
}
/* Overflow is contained per instance. Every capacity that drops an item (queue, tile queue, reject, candidate, the
   traversal sentinel, an incomplete seeded chain) marks the instance the item belonged to, so only that instance falls
   back to its level-0 / pinned cut; every other instance still has its complete cut and draws it. Before, any overflow
   anywhere (23 field-instance meshes seeding up to 32768 copies x levels of roots each, seen from altitude) replaced
   every instance of the view with its fallback: the planet became its level-0 tile (16x16 cells for the whole globe)
   and the terrain vanished. Only a draw-list overflow (COMMIT, no instance) still drops every instance. */
const uint SG_VG_OVERFLOW_GLOBAL=8u;
bool sgVgFallen(uint slot) {
    uint overflow=SgVgCounterBuffer(sg_vg.counters).d.overflow;
    if(overflow==0u) return false;
    if((overflow&SG_VG_OVERFLOW_GLOBAL)!=0u || slot>=sg_vg.instance_capacity) return true;
    return SgVgU(sg_vg.fallbacks).d[slot]!=0u;
}
bool sgVgGlobalOverflow() { return (SgVgCounterBuffer(sg_vg.counters).d.overflow&SG_VG_OVERFLOW_GLOBAL)!=0u; }
void sgVgRequest(uint globalGroup) {
    if(globalGroup>=sg_vg.group_count) return;
    uint bit=1u<<(globalGroup&31u);
    if((atomicOr(SgVgU(sg_vg.request_bits).d[globalGroup>>5u],bit)&bit)!=0u) return;
    uint at=atomicAdd(SgVgU(sg_vg.requests).d[0],1u);
    if(at<sg_vg.request_capacity) SgVgU(sg_vg.requests).d[4u+at]=globalGroup;
    else atomicOr(SgVgU(sg_vg.requests).d[1],1u);
}
uint sgVgResident(SgVgMesh mesh,uint group) {
    if(group>=mesh.group_count || mesh.group_base+group>=sg_vg.group_count) return 0u;
    uint slot=SgVgU(sg_vg.group_resident).d[mesh.group_base+group];
    return slot>0u && slot<=sg_vg.slot_count ? slot : 0u;
}
void sgVgUse(uint slot) { if(slot>0u && slot<=sg_vg.slot_count) atomicMax(SgVgU(sg_vg.slot_used_epoch).d[slot-1u],sg_vg.epoch); }
/* The *At writers store into a slot already reserved (one atomic for several outputs of a thread). */
void sgVgQueueAt(uint at,SgVgWork work,uint queue) {
    work.kind|=sgVgViewTag();
    if(at<sg_vg.queue_capacity) SgVgWorks(queue==0u?sg_vg.queue0:sg_vg.queue1).d[at]=work;
    else sgVgOverflow(work.instance_slot,1u);
}
void sgVgQueue(SgVgWork work,uint queue) {
    sgVgQueueAt(atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.queue_count[queue],1u),work,queue);
}
/* Procedural tiles have their own queue, after the cluster queue in each queue buffer (scene_vg_render.inl sizes it):
   SG_VG_TILE_LANES lanes take one tile, cluster work one lane per item. */
const uint SG_VG_TILE_LANES=16u;
uint sgVgTileCapacity() { return sg_vg.queue_capacity/4u; }
void sgVgQueueTileAt(uint at,SgVgWork work,uint queue) {
    work.kind|=sgVgViewTag();
    if(at<sgVgTileCapacity()) SgVgWorks(queue==0u?sg_vg.queue0:sg_vg.queue1).d[sg_vg.queue_capacity+at]=work;
    else sgVgOverflow(work.instance_slot,1u);
}
void sgVgQueueTile(SgVgWork work,uint queue) {
    sgVgQueueTileAt(atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.tile_count[queue],1u),work,queue);
}
void sgVgRejectAt(uint at,SgVgWork work) {
    if(at<sg_vg.reject_capacity) SgVgWorks(sg_vg.rejects).d[at]=work;
    else sgVgOverflow(work.instance_slot,2u);
}
void sgVgReject(SgVgWork work) {
    if(sg_vgp.pass!=0u) return;
    sgVgRejectAt(atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.reject_count,1u),work);
}
/* Distance bucket for front-to-back emission: 1.5 buckets per octave from 5 cm. Shadow views keep one bucket. */
uint sgVgDistanceBucket(SgGeometryBounds b) {
    if(sgVgShadow() || !b.valid) return 0u;
    SgVgFrame f=SgVgFrameBuffer(sg_vg.frame).d;
    float d=max(length(b.center-f.cameraPos.xyz)-b.radius,0.05);
    return uint(clamp(log2(d/0.05)*1.5,0.0,float(SG_VG_SORT_BUCKETS-1u)));
}
void sgVgCandidateAt(uint at,uint slot,uint cluster,uint debugFlags,uint tag) {
    debugFlags|=sgVgViewTag()!=0u?(1u<<16u):0u;
    if(at<sg_vg.candidate_capacity) SgVgCandidates(sg_vg.candidates).d[at]=SgVgCandidate(slot,cluster,debugFlags,tag);
    else sgVgOverflow(slot,4u);
}
void sgVgCandidateTagged(uint slot,uint cluster,uint debugFlags,uint tag) {
    sgVgCandidateAt(atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.candidate_count,1u),slot,cluster,debugFlags,tag);
}
void sgVgCandidate(uint slot,uint cluster,uint debugFlags) { sgVgCandidateTagged(slot,cluster,debugFlags,0u); }
/* ---- Incremental cut. Which tiles a view draws is a pure function of tile and camera, so the previous render's leaf
   partition (every tile where traversal stopped: drawn, culled or rejected; per view kind) seeds this one. A seed
   decides its whole ancestor chain and itself in one round, one lane per tile (SG_VG_WORK_TILE_SEED): it merges into
   its first stopping ancestor (emitted by the seed at that ancestor's low corner), stays, or splits. Any partition
   gives exactly the full traversal's cut, so the tile-edge stitching is unchanged. Instances whose tag (mesh and grid
   shape) differs, an incomplete previous cut or a camera jump seed the roots instead. */
uint sgVgCutKind() { return sgVgShadow()?1u:0u; }
uint sgVgCutTag(SgVgInstance inst,SgVgMesh mesh) { return ((inst.mesh*0x9e3779b9u)^(mesh.root_count<<20u)^(mesh.level_count<<14u)^mesh.node_count)|1u; }
uint sgVgCutEntry(uint i) { return SG_VG_CUT_HEADER+sg_vg.cut_stride+2u*i; }
vec3 sgVgCutForward() { mat4 v=SgVgFrameBuffer(sg_vg.frame).d.view; return -vec3(v[0][2],v[1][2],v[2][2]); }
/* The previous cut of this view kind, if complete and taken from a nearby camera (a jump seeds the roots). */
bool sgVgCutUsableKind(uint k) {
    uvec2 r=sg_vg.cut_read[k];
    if(!sgVgAddress(r) || SgVgU(r).d[1]!=1u) return false;
    SgVgU c=SgVgU(r);
    vec3 p=uintBitsToFloat(uvec3(c.d[2],c.d[3],c.d[4])), fw=uintBitsToFloat(uvec3(c.d[5],c.d[6],c.d[7]));
    SgVgFrame f=SgVgFrameBuffer(sg_vg.frame).d;
    return length(p-f.cameraPos.xyz)<=64.0 && dot(fw,sgVgCutForward())>=0.5;
}
bool sgVgCutUsable() { return sgVgCutUsableKind(sgVgCutKind()); }
bool sgVgCutMatches(uint slot,SgVgInstance inst,SgVgMesh mesh) {
    return sgVgCutUsable() && SgVgU(sg_vg.cut_read[sgVgCutKind()]).d[SG_VG_CUT_HEADER+slot]==sgVgCutTag(inst,mesh);
}
/* A leaf of this selection's first pass: the next render's seed. */
void sgVgCutRecord(uint slot,uint code) {
    uvec2 w=sg_vg.cut_write[sgVgCutKind()];
    if(sg_vgp.pass!=0u || !sgVgAddress(w)) return;
    uint at=atomicAdd(SgVgU(w).d[0],1u);
    if(at<sg_vg.cut_capacity) { SgVgU(w).d[sgVgCutEntry(at)]=slot; SgVgU(w).d[sgVgCutEntry(at)+1u]=code; }
}
/* A selected tile: occlusion-tested like a cluster; its edge record travels with the reject to the corrective pass. */
void sgVgTestTileKnown(uint slot,uint code,uint edges,SgGeometryBounds b,uint debugFlags,bool occluded) {
    if(occluded) { sgVgReject(SgVgWork(slot,code,3u|(edges<<8u),0u)); return; }
    sgVgCandidateTagged(slot,code,debugFlags|(sgVgDistanceBucket(b)<<8u),SG_VG_PROCEDURAL|edges);
}
void sgVgTestTile(uint slot,uint code,uint edges,SgGeometryBounds b,uint debugFlags) { sgVgTestTileKnown(slot,code,edges,b,debugFlags,sgVgOccluded(b)); }
void sgVgTestClusterKnown(uint slot,uint cluster,SgVgMesh mesh,uint debugFlags,SgGeometryBounds b) {
    SgVgCluster c=SgVgClusters(mesh.clusters).d[cluster];
    if(!sgVgFrustum(b)) return;
    if(sgVgOccluded(b)) { sgVgReject(SgVgWork(slot,cluster,1u|(sg_vgCopy<<SG_VG_COPY_SHIFT),debugFlags)); return; }
    sgVgUse(sgVgResident(mesh,c.group)); sgVgCandidateTagged(slot,cluster,debugFlags|(sgVgDistanceBucket(b)<<8u),sg_vgCopy);
}
uint sgVgMaterial(uint slot,SgVgMesh mesh,uint materialSlot) {
    SgVgInstance inst=SgVgInstances(sg_vg.instances).d[slot];
    return inst.material!=SG_VG_INVALID?inst.material:SgVgU(mesh.material_map).d[materialSlot];
}
uint sgVgList(uint slot,uint material) {
    uint variant=sgVgVariant(slot);
    if(variant>0u) return 4u+2u*(variant-1u)+(sgVgShadow()?1u:0u);
    uint flags=SgVgMaterials(sg_vg.materials).d[material].flags;
    if(sgVgShadow()) return (flags&4u)!=0u?SG_VG_INVALID:3u;
    return (flags&4u)!=0u?2u:((flags&8u)!=0u?1u:0u);
}
bool sgVgOwnList(uint list) { if(sgVgDual()) return true; return sgVgShadow()?(list==3u || (list>=5u && (list&1u)!=0u)):(list<3u || (list>=4u && (list&1u)==0u)); }
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgVgAux { uvec4 d[]; };
void sgVgDrawSorted(uint slot,uint material,uint firstIndex,uint indexCount,uint vertexOffset,uvec4 aux,uvec3 debugRecord,uint bucket) {
    uint list=sgVgList(slot,material); if(list==SG_VG_INVALID) return;
    uint at=atomicAdd(SgVgU(sg_vg.draw_counts).d[list],1u);
    /* Sorted emission: the scanned bucket cursor gives the slot; draw_counts still totals the list. */
    if(bucket!=SG_VG_INVALID && sgVgAddress(sg_vg.sort_buckets)) at=atomicAdd(SgVgU(sg_vg.sort_buckets).d[list*SG_VG_SORT_BUCKETS+bucket],1u);
    if(at>=sg_vg.draw_capacity) { sgVgOverflow(slot,8u); return; } /* count-before-commit normally makes this impossible */
    uint d=list*sg_vg.draw_capacity+at, word=d*5u;
    SgVgU(sg_vg.draws).d[word]=indexCount; SgVgU(sg_vg.draws).d[word+1u]=1u;
    SgVgU(sg_vg.draws).d[word+2u]=firstIndex; SgVgU(sg_vg.draws).d[word+3u]=vertexOffset; SgVgU(sg_vg.draws).d[word+4u]=d;
    SgVgU2(sg_vg.draw_info).d[d]=uvec2(slot,material); SgVgAux(sg_vg.draw_aux).d[d]=aux;
    if(sgVgAddress(sg_vg.reserved_address)) {
        uvec2 info=SgVgU2(sg_vg.reserved_address).d[0], records=SgVgU2(sg_vg.reserved_address).d[1];
        SgVgU2(info).d[d]=uvec2(slot,d);
        SgVgU2(records).d[d*2u]=uvec2(material,debugRecord.x);
        SgVgU2(records).d[d*2u+1u]=debugRecord.yz;
    }
    if(sgVgStats()) {
        atomicAdd(SgVgU(sg_vg.stats).d[0],indexCount/3u); atomicAdd(SgVgU(sg_vg.stats).d[4],1u);
        atomicOr(SgVgU(sg_vg.stats).d[8],1u<<sgVgVariant(slot));
    }
}
void sgVgDraw(uint slot,uint material,uint firstIndex,uint indexCount,uint vertexOffset,uvec4 aux,uvec3 debugRecord) {
    sgVgDrawSorted(slot,material,firstIndex,indexCount,vertexOffset,aux,debugRecord,SG_VG_INVALID);
}
/* TRAVERSE level advance without a SETUP dispatch: every workgroup of every select program counts itself out; the
   last one (all of this level's appends are then complete) writes the next level's arguments and resets its output
   count. A plain atomic tally, no waiting, so no cross-workgroup forward-progress assumption. An empty level launches
   no groups and leaves the zero arguments its predecessor wrote, which stay correct for every later level. */
uint sgVgTraverseGroups(uint count,uint tiles) { return (count+63u)/64u+(tiles*SG_VG_TILE_LANES+63u)/64u; }
void sgVgFinishTraverse() {
    if(sg_vgp.stage!=3u) return;
    barrier();
    if(gl_LocalInvocationIndex!=0u) return;
    memoryBarrierBuffer();
    uint groups=SgVgCounterBuffer(sg_vg.counters).d.dispatch_x;
    uint done=atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.traverse_done,1u)+1u;
    if(done!=groups*max(sg_vg.select_programs,1u)) return;
    memoryBarrierBuffer();
    uint next=(sg_vgp.level+1u)&1u;
    uint count=min(atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.queue_count[next],0u),sg_vg.queue_capacity);
    uint tiles=min(atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.tile_count[next],0u),sgVgTileCapacity());
    /* The deepest level is the overflow sentinel: work queued past it marks its instances, as a sentinel dispatch would. */
    if(sg_vgp.level+1u>=sg_vg.max_depth) {
        SgVgWorks q=SgVgWorks(next==0u?sg_vg.queue0:sg_vg.queue1);
        for(uint i=0u;i<count;i++) sgVgOverflow(q.d[i].instance_slot,16u);
        for(uint i=0u;i<tiles;i++) sgVgOverflow(q.d[sg_vg.queue_capacity+i].instance_slot,16u);
        count=0u; tiles=0u;
    }
    SgVgCounterBuffer(sg_vg.counters).d.queue_count[next^1u]=0u;
    SgVgCounterBuffer(sg_vg.counters).d.tile_count[next^1u]=0u;
    SgVgCounterBuffer(sg_vg.counters).d.traverse_done=0u;
    SgVgCounterBuffer(sg_vg.counters).d.dispatch_x=sgVgTraverseGroups(count,tiles);
    SgVgCounterBuffer(sg_vg.counters).d.dispatch_y=1u; SgVgCounterBuffer(sg_vg.counters).d.dispatch_z=1u;
}
/* The copies of a copied mesh that are live this frame: the count its component published in the instance's flag
   bits 16..31 (GameObject.VirtualCopies: count + 1; 0 = not published, every copy), at most the mesh's copies. Only
   these are seeded and fall back, so a mesh can carry tens of thousands of copies and pay only for the ones in use
   (FieldInstances: every visible instance draws, no cap; UE5's instance culling feeds Nanite the same way). */
uint sgVgLiveCopies(SgVgInstance inst, SgVgMesh mesh) {
    uint published=inst.flags>>16u;
    return published==0u ? max(mesh.copies,1u) : min(published-1u, max(mesh.copies,1u));
}
/* One instance's SEED (roots) for the current view. */
/* SGVG roots are queued by the whole workgroup: a copied mesh has copies x levels roots (thousands), so each lane's
   count is scanned in shared memory and the 64 lanes write the group's roots together (one reservation per group). */
shared uint sg_vgSeedFirst[64], sg_vgSeedLevels[64], sg_vgSeedTotal, sg_vgSeedBase;
shared uvec2 sg_vgSeedAddress[64];
void sgVgSeed(uint id) {
    SgVgInstance inst; SgVgMesh mesh;
    uint lane=gl_LocalInvocationIndex, n=0u;
    if(sgVgInstanceReady(id,inst,mesh) && sgVgVariant(id)==sg_vgp.variant) {
        if((mesh.flags&SG_VG_PROCEDURAL)!=0u) {
            uvec2 w=sg_vg.cut_write[sgVgCutKind()];
            if(sgVgAddress(w)) SgVgU(w).d[SG_VG_CUT_HEADER+id]=sgVgCutTag(inst,mesh);
            /* its previous leaves seed it (sgVgCutSeed) */
            if(!sgVgCutMatches(id,inst,mesh))
                for(uint r=0u;r<mesh.root_count*mesh.root_count;r++) sgVgQueueTile(SgVgWork(id,sgVgTileCode(0u,r%mesh.root_count,r/mesh.root_count),2u,0u),0u);
        } else n=mesh.level_count*sgVgLiveCopies(inst,mesh);
    }
    sg_vgSeedFirst[lane]=n; sg_vgSeedLevels[lane]=max(mesh.level_count,1u); sg_vgSeedAddress[lane]=n!=0u?mesh.levels:uvec2(0u);
    barrier();
    if(lane==0u) {
        uint sum=0u;
        for(uint i=0u;i<64u;i++) { uint c=sg_vgSeedFirst[i]; sg_vgSeedFirst[i]=sum; sum+=c; }
        sg_vgSeedTotal=sum; sg_vgSeedBase=sum!=0u?atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.queue_count[0],sum):0u;
    }
    barrier();
    uint total=sg_vgSeedTotal, base=sg_vgSeedBase, owner=0u;
    for(uint k=lane;k<total;k+=64u) {
        while(owner<63u && sg_vgSeedFirst[owner+1u]<=k) owner++;   /* lanes with no roots repeat their predecessor's start */
        uint local=k-sg_vgSeedFirst[owner], levels=sg_vgSeedLevels[owner];
        uint slot=id-lane+owner;   /* a group's lanes are consecutive instance slots */
        sgVgQueueAt(base+k,SgVgWork(slot,SgVgLevels(sg_vgSeedAddress[owner]).d[local%levels].root_node,(local/levels)<<SG_VG_COPY_SHIFT,0u),0u);
    }
    barrier();   /* the shared scan is reused by the next view */
}
/* The previous cut's leaves of every instance whose tag still matches (variant 0, grid-stride over the entries). */
void sgVgCutSeed(uint id) {
    if(!sgVgCutUsable()) return;
    SgVgU r=SgVgU(sg_vg.cut_read[sgVgCutKind()]);
    uint n=min(r.d[0],sg_vg.cut_capacity), stride=gl_NumWorkGroups.x*64u, seeded=0u;   /* every select program has 64-lane groups */
    for(uint e=id;e<n;e+=stride) {
        uint slot=r.d[sgVgCutEntry(e)], code=r.d[sgVgCutEntry(e)+1u];
        SgVgInstance inst; SgVgMesh mesh;
        if(!sgVgInstanceReady(slot,inst,mesh) || (mesh.flags&SG_VG_PROCEDURAL)==0u || r.d[SG_VG_CUT_HEADER+slot]!=sgVgCutTag(inst,mesh)) continue;
        /* one lane per decision: t itself, and its ancestors of which it is the low-corner leaf */
        uint level=code>>28u, x=code&0x3FFFu, y=(code>>14u)&0x3FFFu, z=min(uint(findLSB(x|y|(1u<<level))),level);
        uint q=atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.queue_count[0],1u+z);
        sgVgQueueAt(q,SgVgWork(slot,code,SG_VG_WORK_TILE_SEED,e+sgVgCutKind()*sg_vg.cut_capacity),0u);
        for(uint i=1u;i<=z;i++) sgVgQueueAt(q+i,SgVgWork(slot,sgVgTileCode(level-i,x>>i,y>>i),SG_VG_WORK_TILE_SEED,SG_VG_INVALID),0u);
        seeded++;
    }
    if(seeded!=0u && !sgVgShadow() && sgVgAddress(sg_vg.stats)) atomicAdd(SgVgU(sg_vg.stats).d[15],seeded);
}
const uint SG_VG_P_DONE=0u, SG_VG_P_EDGE=1u, SG_VG_P_FB_VIEW=2u, SG_VG_P_FB_TILE=3u, SG_VG_P_FB_GROUP=4u, SG_VG_P_TILE_TEST=5u,
    SG_VG_P_TILE_STEP=6u, SG_VG_P_CLUSTER=7u, SG_VG_P_NODE=8u, SG_VG_P_GROUP=9u, SG_VG_P_GROUP_LOOP=10u, SG_VG_P_FINER=11u,
    SG_VG_P_SEED=12u;
/* One traversal decision about a reached tile: 0 refine (its children are reached), 1 draw, 2 culled, 3 refine but
   occluded (rejected to the corrective pass). Every stage that decides tiles decides them here. */
const uint SG_VG_TILE_REFINE=0u, SG_VG_TILE_DRAW=1u, SG_VG_TILE_CULLED=2u, SG_VG_TILE_OCCLUDED=3u;
uint sgVgTileDecide(SgGeometryBounds b,uint level,SgVgMesh mesh,out bool occluded) {
    occluded=false;
    if((b.valid && !b.visible) || !sgVgFrustum(b)) return SG_VG_TILE_CULLED;
    bool refine=sgVgTileRefine(b,level,mesh); occluded=sgVgOccluded(b);
    return !refine?SG_VG_TILE_DRAW:occluded?SG_VG_TILE_OCCLUDED:SG_VG_TILE_REFINE;
}
/* A tile where traversal stops: draw (or reject) it and record it in the cut. */
void sgVgTileStop(uint slot,uint code,uint decision,SgGeometryBounds b,bool occluded) {
    if(decision==SG_VG_TILE_DRAW) sgVgTestTileKnown(slot,code,0u,b,0u,occluded);
    else if(decision==SG_VG_TILE_OCCLUDED) sgVgReject(SgVgWork(slot,code,2u,0u));
    sgVgCutRecord(slot,code);
}
/* SG_VG_WORK_TILE_SEED decide (TRAVERSE round 0, one lane per decision): every tile of the previous trees is decided
   once. A leaf t decides itself (into its entry's word) and the ancestors of which it is the low-corner leaf (each
   ancestor has exactly one), into the decision table. SG_VG_SELECT_CUT_RESOLVE then reads the chains. A decision word:
   bits 0-1 the decision, bit 2 occluded, bits 3-7 the distance bucket. */
uint sgVgCutValue(uint decision,bool occluded,SgGeometryBounds b) { return decision|(occluded?4u:0u)|(sgVgDistanceBucket(b)<<3u); }
uint sgVgCutHash(uint key,uint code) { uint h=(key*0x9e3779b9u)^(code*0x85ebca6bu); h^=h>>15u; h*=0x2c1b3c6du; h^=h>>12u; return h&sg_vg.cut_hash; }
uint sgVgCutDecisionWord(uint entry) { return SG_VG_CUT_HEADER+4u*(sg_vg.cut_hash+1u)+entry; }
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgVgU4 { uvec4 d[]; };
bool sgVgCutInsert(uint slot,uint code,uint value) {
    SgVgU t=SgVgU(sg_vg.cut_table); uint key=slot|(sgVgCutKind()<<31u), h=sgVgCutHash(key,code);
    for(uint p=0u;p<128u;p++) {
        uint at=SG_VG_CUT_HEADER+4u*h, stamp=t.d[at];
        /* a stale slot is claimed by swapping in this selection's stamp; on a lost race the slot is probed again */
        if(stamp!=sg_vg.cut_stamp && atomicCompSwap(t.d[at],stamp,sg_vg.cut_stamp)==stamp) {
            t.d[at+1u]=key; t.d[at+2u]=code; t.d[at+3u]=value; return true;
        }
        if(t.d[at]==sg_vg.cut_stamp) h=(h+1u)&sg_vg.cut_hash;
    }
    return false;
}
uint sgVgCutLookup(uint slot,uint code) {
    SgVgU t=SgVgU(sg_vg.cut_table); uint key=slot|(sgVgCutKind()<<31u), h=sgVgCutHash(key,code);
    uvec4 first=SgVgU4(sg_vg.cut_table).d[SG_VG_CUT_HEADER/4u+h];
    if(first.x==sg_vg.cut_stamp && first.y==key && first.z==code) return first.w;
    if(first.x!=sg_vg.cut_stamp) return SG_VG_INVALID;
    h=(h+1u)&sg_vg.cut_hash;
    for(uint p=1u;p<128u;p++,h=(h+1u)&sg_vg.cut_hash) {
        uint at=SG_VG_CUT_HEADER+4u*h;
        if(t.d[at]!=sg_vg.cut_stamp) break;
        if(t.d[at+1u]==key && t.d[at+2u]==code) return t.d[at+3u];
    }
    return SG_VG_INVALID;
}
/* A stopped tile from its decision word: draw (or reject) it and record it in the cut, as sgVgTileStop does. */
void sgVgCutStop(uint slot,uint code,uint value) {
    uint decision=value&3u;
    if(decision==SG_VG_TILE_DRAW) {
        if((value&4u)!=0u) sgVgReject(SgVgWork(slot,code,3u,0u));
        else sgVgCandidateTagged(slot,code,((value>>3u)&31u)<<8u,SG_VG_PROCEDURAL);
    } else if(decision==SG_VG_TILE_OCCLUDED) sgVgReject(SgVgWork(slot,code,2u,0u));
    sgVgCutRecord(slot,code);
}
/* SG_VG_SELECT_CUT_RESOLVE (engine program, one lane per seeded entry, between rounds 0 and 1): t merges into (or
   stays as) its first stopping ancestor, which that ancestor's low-corner leaf emits, or splits: its children continue
   in round 1 (they are a reached partition of t). The last group rewrites round 1's arguments. */
void sgVgCutResolve(uint id) {
    SgVgU t=SgVgU(sg_vg.cut_table);
    uint n0=t.d[5], total=t.d[6];
    if(id<total) {
        uint k=id<n0?0u:1u, e=id<n0?id:id-n0, entry=e+k*sg_vg.cut_capacity;
        sg_vgView=sgVgDual()?k:0u;
        SgVgU r=SgVgU(sg_vg.cut_read[k]);
        uint slot=r.d[sgVgCutEntry(e)], code=r.d[sgVgCutEntry(e)+1u];
        SgVgInstance inst; SgVgMesh mesh;
        if(sgVgInstanceReady(slot,inst,mesh) && (mesh.flags&SG_VG_PROCEDURAL)!=0u && r.d[SG_VG_CUT_HEADER+slot]==sgVgCutTag(inst,mesh)) {
            uint level=code>>28u, x=code&0x3FFFu, y=(code>>14u)&0x3FFFu, m=level, value=t.d[sgVgCutDecisionWord(entry)];
            bool missing=false;
            /* every level's lookup is independent (no early exit), so their loads overlap */
            for(uint j=0u;j<15u;j++) if(j<level) {
                uint v=sgVgCutLookup(slot,sgVgTileCode(j,x>>(level-j),y>>(level-j)));
                missing=missing || v==SG_VG_INVALID;
                if(j<m && (v&3u)!=SG_VG_TILE_REFINE) { m=j; value=v; }
            }
            if(missing) sgVgOverflow(slot,16u);
            else if(m<level) {
                if(((x|y)&((1u<<(level-m))-1u))==0u) sgVgCutStop(slot,sgVgTileCode(m,x>>(level-m),y>>(level-m)),value);
            } else if((value&3u)!=SG_VG_TILE_REFINE) sgVgCutStop(slot,code,value);
            else if(sg_vg.max_depth<=1u) sgVgOverflow(slot,16u);
            else {
                /* t refines: its children continue in round 1 */
                uint q=atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.tile_count[1],4u);
                for(uint c=0u;c<4u;c++) sgVgQueueTileAt(q+c,SgVgWork(slot,sgVgTileCode(level+1u,x*2u+(c&1u),y*2u+(c>>1u)),2u,0u),1u);
            }
        }
    }
    barrier();
    if(gl_LocalInvocationIndex!=0u) return;
    memoryBarrierBuffer();
    if(atomicAdd(t.d[4],1u)+1u!=t.d[0]) return;
    memoryBarrierBuffer();
    uint count=min(atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.queue_count[1],0u),sg_vg.queue_capacity);
    uint tiles=min(atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.tile_count[1],0u),sgVgTileCapacity());
    SgVgCounterBuffer(sg_vg.counters).d.dispatch_x=sg_vg.max_depth>1u?sgVgTraverseGroups(count,tiles):0u;
}
void sgVgEdgeDone(uint candidate,uint e,uint k,uint maxK) {
    k=min(k,maxK);
    if(k!=0u && !sgVgShadow() && sgVgAddress(sg_vg.stats)) atomicAdd(SgVgU(sg_vg.stats).d[12],1u);
    if(k!=0u) atomicOr(SgVgCandidates(sg_vg.candidates).d[candidate].reserved1,k<<(3u*e));
}
/* TRAVERSE (one work item), TILE_EDGES (one candidate edge) and FALLBACK (one instance) around sgVgRequestBounds. Each
   iteration: advance the state to the next element it needs bounded (or finish), bound it, consume the result. */
void sgVgRunBounds(uint id,uint stage) {
    uint phase=SG_VG_P_DONE, slot=0u, element=0u, kind=0u, debugFlags=0u, i=0u, j=0u, k=0u, n=0u;
    uint group=0u, cluster=0u, finer=0u, read=sg_vgp.level&1u, lane=0u, candidate=0u, e=0u;
    uint level=0u, x=0u, y=0u, nx=0u, ny=0u, kx=0u, ky=0u, gx=0u, gy=0u, maxK=0u, seed=0u;
    bool flag=false, inGroup=false, stats=false;
    SgVgInstance inst; SgVgMesh mesh;
    SgVgWork work=SgVgWork(0u,0u,0u,0u);
    sg_vgCopy=0u;
    if(stage==11u) {
        /* One edge of a drawn tile: how many levels coarser the neighbouring cut is. Walk the neighbour's ancestors below
           the deepest ancestor it shares with this tile; the first unrefined one is drawn. Finer neighbours stitch to us
           instead. Candidates are complete for this pass; earlier passes' tiles already hold their (identical) edges. */
        if(sgVgGlobalOverflow()) return;
        uint total=min(SgVgCounterBuffer(sg_vg.counters).d.candidate_count,sg_vg.candidate_capacity);
        candidate=id>>2u; e=id&3u;
        if(candidate>=total || (sg_vgp.pass!=0u && candidate<SgVgCounterBuffer(sg_vg.counters).d.pass0_count)) return;
        SgVgCandidate c=SgVgCandidates(sg_vg.candidates).d[candidate];
        sg_vgView=(c.reserved0>>16u)&1u;
        if((c.reserved1&SG_VG_PROCEDURAL)==0u || sgVgVariant(c.instance_slot)!=sg_vgp.variant || sgVgFallen(c.instance_slot)) return;
        if(!sgVgInstanceReady(c.instance_slot,inst,mesh) || (mesh.flags&SG_VG_PROCEDURAL)==0u) return;
        if((sg_vg.flags&32u)!=0u) return;
        slot=c.instance_slot; element=c.cluster;
        level=element>>28u; x=element&0x3FFFu; y=(element>>14u)&0x3FFFu;
        int side=int(mesh.root_count<<level), ix=int(x)+(e==0u?-1:e==1u?1:0), iy=int(y)+(e==2u?-1:e==3u?1:0);
        /* Mirrored identification of the square's border (octahedral fold): (-u,1-v), (2-u,1-v), (1-u,-v), (1-u,2-v). */
        if(ix<0) { ix=0; iy=side-1-iy; } else if(ix>=side) { ix=side-1; iy=side-1-iy; }
        else if(iy<0) { iy=0; ix=side-1-ix; } else if(iy>=side) { iy=side-1; ix=side-1-ix; }
        nx=uint(ix); ny=uint(iy); maxK=uint(findMSB(mesh.node_count));
        phase=SG_VG_P_EDGE;
    } else if(stage==6u) {
        slot=id; phase=SG_VG_P_FB_VIEW;
    } else {
        /* Cluster work one lane per item, then procedural tiles SG_VG_TILE_LANES lanes per item (sgVgTraverseGroups). */
        uint count=min(SgVgCounterBuffer(sg_vg.counters).d.queue_count[read],sg_vg.queue_capacity);
        uint clusterLanes=(count+63u)/64u*64u;
        SgVgWorks queue=SgVgWorks(read==0u?sg_vg.queue0:sg_vg.queue1);
        if(id<clusterLanes) { if(id>=count) return; work=queue.d[id]; }
        else {
            uint t=id-clusterLanes, item=t/SG_VG_TILE_LANES;
            lane=t%SG_VG_TILE_LANES;
            if(item>=min(SgVgCounterBuffer(sg_vg.counters).d.tile_count[read],sgVgTileCapacity())) return;
            work=queue.d[sg_vg.queue_capacity+item];
        }
        sg_vgView=(work.kind>>30u)&1u; work.kind&=~(1u<<30u);
        if(!sgVgInstanceReady(work.instance_slot,inst,mesh) || sgVgVariant(work.instance_slot)!=sg_vgp.variant) return;
        if(sg_vgp.level>=sg_vg.max_depth) { if(lane==0u) sgVgOverflow(work.instance_slot,16u); return; }
        slot=work.instance_slot; element=work.element; kind=work.kind;
        if((mesh.flags&SG_VG_PROCEDURAL)==0u) {
            sg_vgCopy=(kind>>SG_VG_COPY_SHIFT)&SG_VG_COPY_MASK; kind&=0xFFu;
            if(sg_vgCopy>=max(mesh.copies,1u)) return;
        }
        if(kind==1u) { cluster=element; debugFlags=work.reserved; phase=SG_VG_P_CLUSTER; }
        else if((kind&0xFFu)==3u) phase=SG_VG_P_TILE_TEST;
        else if(kind==2u) {
            /* Three quadtree levels per traversal level: each level costs a barrier'd round of every variant's dispatch,
               and a round lasts as long as its longest lane. Lane j decides the tile, child j/4 and grandchild j (the
               tile and child identically on the lanes sharing them; one of them writes) and queues the grandchild's
               children. */
            level=element>>28u;
            uint c=lane>>2u, g=lane&3u;
            kx=(element&0x3FFFu)*2u+(c&1u); ky=((element>>14u)&0x3FFFu)*2u+(c>>1u);
            gx=kx*2u+(g&1u); gy=ky*2u+(g>>1u);
            stats=!sgVgShadow() && sgVgAddress(sg_vg.stats);
            n=min(3u,mesh.level_count-min(level,mesh.level_count));
            phase=SG_VG_P_TILE_STEP;
        } else if(kind==SG_VG_WORK_TILE_SEED) {
            /* one decision of a previous tree (cluster queue, one lane): a seed leaf (reserved = its entry) or an ancestor */
            j=element>>28u;
            if(j>=mesh.level_count || max(element&0x3FFFu,(element>>14u)&0x3FFFu)>=(mesh.root_count<<j)) { sgVgOverflow(slot,16u); return; }
            seed=element; stats=!sgVgShadow() && sgVgAddress(sg_vg.stats);
            phase=SG_VG_P_SEED;
        } else {
            if(element>=mesh.node_count) { sgVgOverflow(slot,16u); return; }
            phase=SG_VG_P_NODE;
        }
    }
    for(uint guard=0u;guard<4096u;guard++) {
        /* advance: the next element to bound, or done */
        uint request=0u, target=0u;
        for(uint step=0u;step<65536u && request==0u && phase!=SG_VG_P_DONE;step++) {
            if(phase==SG_VG_P_EDGE) {
                while(j<level && all(equal(uvec2(nx,ny)>>(level-j),uvec2(x,y)>>(level-j)))) j++;   /* a shared, refined ancestor */
                if(j>=level) { sgVgEdgeDone(candidate,e,k,maxK); phase=SG_VG_P_DONE; continue; }
                target=sgVgTileCode(j,nx>>(level-j),ny>>(level-j));
                /* a tile this render's traversal decided: its decision word answers without bounding it again */
                uint known=sgVgAddress(sg_vg.cut_table)?sgVgCutLookup(slot,target):SG_VG_INVALID;
                if(known==SG_VG_INVALID) { request=SG_VG_REQ_TILE; continue; }
                if((known&3u)==SG_VG_TILE_CULLED) { sgVgEdgeDone(candidate,e,k,maxK); phase=SG_VG_P_DONE; }
                else if((known&3u)==SG_VG_TILE_DRAW) { k=level-j; sgVgEdgeDone(candidate,e,k,maxK); phase=SG_VG_P_DONE; }
                else j++;
            } else if(phase==SG_VG_P_FB_VIEW) {
                /* FALLBACK on overflow, per view: the complete level-0 cut of a grid, the pinned roots of a package */
                if(j>=(sgVgDual()?2u:1u)) { phase=SG_VG_P_DONE; continue; }
                sg_vgView=j;
                bool overflow=sgVgFallen(slot);
                if(!sgVgInstanceReady(slot,inst,mesh) || sgVgVariant(slot)!=sg_vgp.variant) j++;
                else if((mesh.flags&SG_VG_PROCEDURAL)!=0u) { if(!overflow || sgVgVariant(slot)==0u) j++; else { flag=false; i=0u; phase=SG_VG_P_FB_TILE; } }
                else if(!overflow || !sgVgAddress(mesh.fallback_ranges)) j++;
                else { flag=false; i=0u; phase=SG_VG_P_FB_GROUP; }
            } else if(phase==SG_VG_P_FB_TILE) {
                if(i>=mesh.root_count*mesh.root_count) { j++; phase=SG_VG_P_FB_VIEW; }
                else { request=SG_VG_REQ_TILE; target=sgVgTileCode(0u,i%mesh.root_count,i/mesh.root_count); }
            } else if(phase==SG_VG_P_FB_GROUP) {
                if(i<mesh.root_count) { request=SG_VG_REQ_GROUP; target=SgVgU(mesh.roots).d[i]; continue; }
                if(flag || mesh.copies>0u) {
                    if(sgVgStats()) atomicAdd(SgVgU(sg_vg.stats).d[2],1u);
                    for(uint copy=0u;copy<sgVgLiveCopies(inst,mesh);copy++) for(uint m=0u;m<mesh.material_count;m++) {
                        uvec2 range=SgVgU2(mesh.fallback_ranges).d[m];
                        if(range.y>0u) sgVgDraw(slot,sgVgMaterial(slot,mesh,m),range.x,range.y,0u,uvec4(0u,SG_VG_INVALID,copy*mesh.copy_stride,0u),
                            uvec3(inst.mesh*0x9e3779b9u+0x80000000u+m,mesh.level_count-1u,1u|4u));
                    }
                }
                j++; phase=SG_VG_P_FB_VIEW;
            } else if(phase==SG_VG_P_TILE_TEST || phase==SG_VG_P_SEED) { request=SG_VG_REQ_TILE; target=phase==SG_VG_P_SEED?seed:element; }
            else if(phase==SG_VG_P_TILE_STEP) {
                if(i<n) { request=SG_VG_REQ_TILE; target=i==0u?element:i==1u?sgVgTileCode(level+1u,kx,ky):sgVgTileCode(level+2u,gx,gy); continue; }
                if(n==3u) {
                    /* The grandchild refines and is visible: its four children start the next traversal level. */
                    uint q=atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.tile_count[read^1u],4u);
                    for(uint c=0u;c<4u;c++) sgVgQueueTileAt(q+c,SgVgWork(slot,sgVgTileCode(level+3u,gx*2u+(c&1u),gy*2u+(c>>1u)),2u,0u),read^1u);
                }
                phase=SG_VG_P_DONE;
            } else if(phase==SG_VG_P_CLUSTER) {
                if(cluster<mesh.cluster_count) { request=SG_VG_REQ_CLUSTER; target=cluster; continue; }
                sgVgOverflow(slot,16u);
                if(inGroup) { i++; phase=SG_VG_P_GROUP_LOOP; } else phase=SG_VG_P_DONE;
            } else if(phase==SG_VG_P_NODE) { request=SG_VG_REQ_NODE; target=element; }
            else if(phase==SG_VG_P_GROUP) {
                if(group<mesh.group_count) { request=SG_VG_REQ_GROUP; target=group; } else { sgVgOverflow(slot,16u); phase=SG_VG_P_DONE; }
            } else if(phase==SG_VG_P_GROUP_LOOP) {
                SgVgGroup g=SgVgGroups(mesh.groups).d[group];
                if(i>=g.cluster_count) { phase=SG_VG_P_DONE; continue; }
                cluster=g.first_cluster+i; inGroup=true;
                SgVgCluster c=SgVgClusters(mesh.clusters).d[cluster];
                debugFlags=(g.flags&1u)!=0u?4u:0u;
                if(c.refined_group!=SG_VG_INVALID) { finer=c.refined_group; phase=SG_VG_P_FINER; } else phase=SG_VG_P_CLUSTER;
            } else if(phase==SG_VG_P_FINER) { request=SG_VG_REQ_GROUP; target=finer; }
            else phase=SG_VG_P_DONE;
        }
        if(request==0u) break;
        SgGeometryBounds b=sgVgRequestBounds(request,slot,target,mesh);
        /* consume */
        bool culled=(b.valid && !b.visible) || !sgVgFrustum(b);
        if(phase==SG_VG_P_EDGE) {
            if(b.valid && (!b.visible || !sgVgFrustum(b))) { sgVgEdgeDone(candidate,e,k,maxK); phase=SG_VG_P_DONE; continue; }   /* nothing is drawn there: keep the full edge */
            if(!sgVgShadow() && sgVgAddress(sg_vg.stats)) atomicAdd(SgVgU(sg_vg.stats).d[10],1u);
            if(!sgVgTileRefine(b,j,mesh)) { k=level-j; sgVgEdgeDone(candidate,e,k,maxK); phase=SG_VG_P_DONE; continue; }
            j++;
        } else if(phase==SG_VG_P_FB_TILE) {
            if(!culled) {
                if(!flag && sgVgStats()) atomicAdd(SgVgU(sg_vg.stats).d[2],1u);
                flag=true;
                uvec2 tile=SgVgU2(mesh.fallback_ranges).d[0];
                sgVgDraw(slot,sgVgMaterial(slot,mesh,0u),tile.x,tile.y,mesh.cluster_count,uvec4(target,SG_VG_PROCEDURAL,0u,0u),
                    uvec3(inst.mesh*0x9e3779b9u+0x80000000u+i,0u,1u|4u));
            }
            i++;
        } else if(phase==SG_VG_P_FB_GROUP) {
            if(sgVgFrustum(b)) flag=true;
            sgVgUse(sgVgResident(mesh,target));
            i++;
        } else if(phase==SG_VG_P_TILE_TEST) {
            if(!culled) sgVgTestTile(slot,element,kind>>8u,b,0u);
            phase=SG_VG_P_DONE;
        } else if(phase==SG_VG_P_TILE_STEP) {
            bool owner=i==2u || (i==1u ? (lane&3u)==0u : lane==0u), occluded;
            if(stats && owner) atomicAdd(SgVgU(sg_vg.stats).d[9],1u);
            uint decision=sgVgTileDecide(b,level+i,mesh,occluded);
            if(owner && sgVgAddress(sg_vg.cut_table)) sgVgCutInsert(slot,target,sgVgCutValue(decision,occluded,b));
            if(decision!=SG_VG_TILE_REFINE) { if(owner) sgVgTileStop(slot,target,decision,b,occluded); phase=SG_VG_P_DONE; continue; }
            i++;
        } else if(phase==SG_VG_P_SEED) {
            if(stats) atomicAdd(SgVgU(sg_vg.stats).d[9],1u);
            bool occluded; uint value=sgVgCutValue(sgVgTileDecide(b,j,mesh,occluded),occluded,b);
            /* a seed's resolve needs every decision; TILE_EDGES only uses them where present */
            if(!sgVgCutInsert(slot,target,value)) sgVgOverflow(slot,1u);
            if(work.reserved!=SG_VG_INVALID) SgVgU(sg_vg.cut_table).d[sgVgCutDecisionWord(work.reserved)]=value;
            phase=SG_VG_P_DONE;
        } else if(phase==SG_VG_P_CLUSTER) {
            sgVgTestClusterKnown(slot,cluster,mesh,debugFlags,b);
            if(inGroup) { i++; phase=SG_VG_P_GROUP_LOOP; } else phase=SG_VG_P_DONE;
        } else if(phase==SG_VG_P_NODE) {
            SgVgNode node=SgVgNodes(mesh.nodes).d[element];
            phase=SG_VG_P_DONE;
            if(!sgVgFrustum(b)) continue;
            if(sg_vg.error_pixels>0.0 && (node.flags&1u)==0u && sgVgErrorPixels(b)<=sg_vg.error_pixels) continue;
            if(sgVgOccluded(b)) { sgVgReject(work); continue; }
            if(node.group!=SG_VG_INVALID) { group=node.group; phase=SG_VG_P_GROUP; }
            else for(uint child=0u;child<node.child_count;child++) sgVgQueue(SgVgWork(slot,node.first_child+child,sg_vgCopy<<SG_VG_COPY_SHIFT,0u),read^1u);
        } else if(phase==SG_VG_P_GROUP) {
            SgVgGroup g=SgVgGroups(mesh.groups).d[group];
            phase=SG_VG_P_DONE;
            if(b.valid && !b.visible) continue;
            if(sg_vg.error_pixels>0.0 && (g.flags&1u)==0u && sgVgErrorPixels(b)<=sg_vg.error_pixels) continue;
            if(sgVgResident(mesh,group)==0u) { sgVgRequest(mesh.group_base+group); continue; }
            i=0u; phase=SG_VG_P_GROUP_LOOP;
        } else if(phase==SG_VG_P_FINER) {
            if(b.valid && !b.visible) { i++; phase=SG_VG_P_GROUP_LOOP; continue; }
            phase=SG_VG_P_CLUSTER;
            if(sg_vg.error_pixels<=0.0 || sgVgErrorPixels(b)>sg_vg.error_pixels) {
                uint childResident=sgVgResident(mesh,finer);
                if(childResident!=0u) { sgVgUse(childResident); i++; phase=SG_VG_P_GROUP_LOOP; continue; }
                sgVgRequest(mesh.group_base+finer);
                debugFlags|=2u;
            }
        }
    }
}
void sgVgRun() {
    sg_vg=SgVgRootBuffer(sg_vgp.root).d;
    uint id=gl_GlobalInvocationID.x, stage=sg_vgp.stage;
    if(stage==10u) {
        if(id!=0u || sg_vgp.variant!=0u) return;
        uint target=sg_vgp.level, count=0u;
        uint overflow=SgVgCounterBuffer(sg_vg.counters).d.overflow;
        if(target==4u) {
            /* POST_SEED's first invocation also initializes the next traversal and pass0 count.
               It must run even if the old HiZ rejected nothing. Its rejects append to emptied queues. */
            count=max(1u,min(SgVgCounterBuffer(sg_vg.counters).d.reject_count,sg_vg.reject_capacity));
            SgVgCounterBuffer(sg_vg.counters).d.queue_count[0]=0u;
            SgVgCounterBuffer(sg_vg.counters).d.tile_count[0]=0u;
        } else if(target==5u || target==7u) {
            if((overflow&SG_VG_OVERFLOW_GLOBAL)==0u) count=min(SgVgCounterBuffer(sg_vg.counters).d.candidate_count,sg_vg.candidate_capacity);
        } else if(target==6u && overflow!=0u) count=sg_vg.instance_capacity;
        else if(target==11u && (overflow&SG_VG_OVERFLOW_GLOBAL)==0u) count=min(SgVgCounterBuffer(sg_vg.counters).d.candidate_count,sg_vg.candidate_capacity)*4u;
        SgVgCounterBuffer(sg_vg.counters).d.dispatch_x=(count+63u)/64u;
        SgVgCounterBuffer(sg_vg.counters).d.dispatch_y=1u;
        SgVgCounterBuffer(sg_vg.counters).d.dispatch_z=1u;
        return;
    }
    if(stage==6u && sg_vgp.pass==0u && sg_vgp.variant==0u && id<sg_vg.instance_capacity && sgVgFallen(id))
        for(uint k=0u;k<2u;k++) if(sgVgAddress(sg_vg.cut_write[k]) && id<sg_vg.cut_stride) SgVgU(sg_vg.cut_write[k]).d[SG_VG_CUT_HEADER+id]=0u;
    if(stage==11u || stage==6u || stage==3u) { sgVgRunBounds(id,stage); return; }
    if(stage==14u) { sgVgCutResolve(id); return; }
    if(stage==9u) {
        if(sg_vgp.variant==0u && id==0u) {
            /* Traversal is complete: candidate count and overflow are final for TILE_EDGES and COUNT. */
            uint overflow=SgVgCounterBuffer(sg_vg.counters).d.overflow, total=min(SgVgCounterBuffer(sg_vg.counters).d.candidate_count,sg_vg.candidate_capacity);
            bool committed=(overflow&SG_VG_OVERFLOW_GLOBAL)==0u;
            SgVgCounterBuffer(sg_vg.counters).d.edges_args=uvec4(committed?(total*4u+63u)/64u:0u,1u,1u,0u);
            SgVgCounterBuffer(sg_vg.counters).d.count_args=uvec4(committed?(total+63u)/64u:0u,1u,1u,0u);
            /* A recorded cut is the next render's seed only if it is a complete partition. An instance that overflowed
               loses its own entries' tag in FALLBACK (it seeds its roots next render); the others keep theirs. */
            for(uint k=0u;k<2u;k++) if(sg_vgp.pass==0u && sgVgAddress(sg_vg.cut_write[k]))
                SgVgU(sg_vg.cut_write[k]).d[1]=committed && SgVgU(sg_vg.cut_write[k]).d[0]<=sg_vg.cut_capacity?1u:0u;
        }
        if(sg_vgp.variant==0u && id<4u+2u*sg_vg.variant_count && sgVgOwnList(id)) SgVgU(sg_vg.draw_counts).d[id]=0u;
        /* This selection's shade lists start empty; keys and slots persist through the render (scene_vg_select). */
        if(sg_vgp.variant==0u && id<SG_VG_VCACHE_VARIANTS && sgVgAddress(sg_vg.vcache)) SgVgU(sg_vg.vcache).d[id*4u]=0u;
        uint list=id/SG_VG_SORT_BUCKETS;
        if(sg_vgp.variant==0u && sgVgAddress(sg_vg.sort_buckets) && list<4u+2u*sg_vg.variant_count && sgVgOwnList(list)) SgVgU(sg_vg.sort_buckets).d[id]=0u;
        return;
    }
    if(stage==12u) {
        /* After COMMIT: exclusive scan of each owned list's distance buckets into scatter cursors. */
        if(sg_vgp.variant!=0u || !sgVgAddress(sg_vg.sort_buckets) || id>=4u+2u*sg_vg.variant_count || !sgVgOwnList(id)) return;
        uint sum=0u;
        for(uint b=0u;b<SG_VG_SORT_BUCKETS;b++) { uint n=SgVgU(sg_vg.sort_buckets).d[id*SG_VG_SORT_BUCKETS+b]; SgVgU(sg_vg.sort_buckets).d[id*SG_VG_SORT_BUCKETS+b]=sum; sum+=n; }
        return;
    }
    if(stage==0u) {
        if(sg_vgp.variant!=0u) return;
        if(id<12u) SgVgU(sg_vg.counters).d[id]=0u;
        if(id<2u) SgVgCounterBuffer(sg_vg.counters).d.tile_count[id]=0u;
        if(id<sg_vg.instance_capacity) SgVgU(sg_vg.fallbacks).d[id]=0u;
        if(id<4u+2u*sg_vg.variant_count && sgVgOwnList(id)) SgVgU(sg_vg.draw_counts).d[id]=0u;
        /* the cuts this selection records start empty, stamped with the camera they are taken from */
        for(uint k=0u;k<2u;k++) if(sgVgAddress(sg_vg.cut_write[k])) {
            SgVgU w=SgVgU(sg_vg.cut_write[k]);
            if(id<sg_vg.cut_stride) w.d[SG_VG_CUT_HEADER+id]=0u;
            if(id==0u) {
                uvec3 p=floatBitsToUint(SgVgFrameBuffer(sg_vg.frame).d.cameraPos.xyz), fw=floatBitsToUint(sgVgCutForward());
                w.d[0]=0u; w.d[1]=0u; w.d[2]=p.x; w.d[3]=p.y; w.d[4]=p.z; w.d[5]=fw.x; w.d[6]=fw.y; w.d[7]=fw.z;
            }
        }
        return;
    }
    if(stage==2u) {
        if(id!=0u || sg_vgp.variant!=0u) return;
        uint read=sg_vgp.level&1u, count=min(SgVgCounterBuffer(sg_vg.counters).d.queue_count[read],sg_vg.queue_capacity);
        uint tiles=min(SgVgCounterBuffer(sg_vg.counters).d.tile_count[read],sgVgTileCapacity());
        SgVgCounterBuffer(sg_vg.counters).d.queue_count[read^1u]=0u;
        SgVgCounterBuffer(sg_vg.counters).d.tile_count[read^1u]=0u;
        SgVgCounterBuffer(sg_vg.counters).d.traverse_done=0u;
        SgVgCounterBuffer(sg_vg.counters).d.dispatch_x=sgVgTraverseGroups(count,tiles);
        SgVgCounterBuffer(sg_vg.counters).d.dispatch_y=1u; SgVgCounterBuffer(sg_vg.counters).d.dispatch_z=1u;
        /* CUT_RESOLVE arguments: one lane per seeded entry of each usable cut (camera kind first) */
        if(sgVgAddress(sg_vg.cut_table)) {
            uint n[2];
            for(uint k=0u;k<2u;k++) n[k]=sgVgCutUsableKind(k)?min(SgVgU(sg_vg.cut_read[k]).d[0],sg_vg.cut_capacity):0u;
            SgVgU t=SgVgU(sg_vg.cut_table);
            t.d[0]=(n[0]+n[1]+63u)/64u; t.d[1]=1u; t.d[2]=1u; t.d[4]=0u; t.d[5]=n[0]; t.d[6]=n[0]+n[1];
        }
        return;
    }
    if(stage==4u) {
        if(sg_vgp.variant!=0u) return;
        uint count=min(SgVgCounterBuffer(sg_vg.counters).d.reject_count,sg_vg.reject_capacity);
        if(id<count) {
            /* Rejected refined tiles continue in the tile queue; everything else (clusters, nodes, drawn tiles) one lane each. */
            SgVgWork work=SgVgWorks(sg_vg.rejects).d[id];
            if(work.kind==2u) sgVgQueueTileAt(atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.tile_count[0],1u),work,0u);
            else sgVgQueueAt(atomicAdd(SgVgCounterBuffer(sg_vg.counters).d.queue_count[0],1u),work,0u);
        }
        if(id==0u) {
            SgVgCounterBuffer(sg_vg.counters).d.queue_count[1]=0u;
            SgVgCounterBuffer(sg_vg.counters).d.tile_count[1]=0u;
            SgVgCounterBuffer(sg_vg.counters).d.pass0_count=SgVgCounterBuffer(sg_vg.counters).d.candidate_count;
        }
        return;
    }
    if(stage==15u) {
        /* GATE: a second row of draw counts after the lists' own, read by the pre-pass's fallback redraw: the lists'
           counts when the selection overflowed (the pinned fallback cut must replace the dropped seeded depth), else 0.
           A count of 0 walks no indirect draws, where a predicated-off draw still cost the command processor its
           whole list every frame (measured 0.5 ms a frame at 1080p on the island). */
        if(id!=0u || sg_vgp.variant!=0u) return;
        uint lists=4u+2u*sg_vg.variant_count, overflow=SgVgCounterBuffer(sg_vg.counters).d.overflow;
        for(uint list=0u;list<lists;list++) SgVgU(sg_vg.draw_counts).d[lists+list]=overflow!=0u?SgVgU(sg_vg.draw_counts).d[list]:0u;
        return;
    }
    if(stage==8u) {
        if(id!=0u || sg_vgp.variant!=0u) return;
        for(uint list=0u;list<4u+2u*sg_vg.variant_count;list++) if(sgVgOwnList(list)) {
            if(SgVgU(sg_vg.draw_counts).d[list]>sg_vg.draw_capacity) sgVgOverflow(SG_VG_INVALID,8u);
            SgVgU(sg_vg.draw_counts).d[list]=0u;
        }
        if(sgVgStats()) {
            atomicAdd(SgVgU(sg_vg.stats).d[1],SgVgCounterBuffer(sg_vg.counters).d.candidate_count);
            atomicOr(SgVgU(sg_vg.stats).d[3],SgVgCounterBuffer(sg_vg.counters).d.overflow);
            /* Without a corrective pass (SG_VG_FINAL_CUT on pass 0) every candidate is a pass-0 one. */
            uint pass0=sg_vgp.pass==0u?SgVgCounterBuffer(sg_vg.counters).d.candidate_count:SgVgCounterBuffer(sg_vg.counters).d.pass0_count;
            atomicAdd(SgVgU(sg_vg.stats).d[5],pass0);
            atomicAdd(SgVgU(sg_vg.stats).d[6],SgVgCounterBuffer(sg_vg.counters).d.candidate_count-pass0);
            atomicAdd(SgVgU(sg_vg.stats).d[7],SgVgCounterBuffer(sg_vg.counters).d.reject_count);
        }
        /* The former SORT_PREFIX and DISPATCH stages: scatter cursors, then EMIT and FALLBACK arguments. */
        if(sgVgAddress(sg_vg.sort_buckets)) for(uint list=0u;list<4u+2u*sg_vg.variant_count;list++) if(sgVgOwnList(list)) {
            uint sum=0u;
            for(uint b=0u;b<SG_VG_SORT_BUCKETS;b++) { uint n=SgVgU(sg_vg.sort_buckets).d[list*SG_VG_SORT_BUCKETS+b]; SgVgU(sg_vg.sort_buckets).d[list*SG_VG_SORT_BUCKETS+b]=sum; sum+=n; }
        }
        uint overflow=SgVgCounterBuffer(sg_vg.counters).d.overflow, total=min(SgVgCounterBuffer(sg_vg.counters).d.candidate_count,sg_vg.candidate_capacity);
        SgVgCounterBuffer(sg_vg.counters).d.count_args=uvec4((overflow&SG_VG_OVERFLOW_GLOBAL)==0u?(total+63u)/64u:0u,1u,1u,0u);
        SgVgCounterBuffer(sg_vg.counters).d.fallback_args=uvec4(overflow!=0u?(sg_vg.instance_capacity+63u)/64u:0u,1u,1u,0u);
        SgVgCounterBuffer(sg_vg.counters).d.unseed_args=uvec4(overflow!=0u?3u:0u,1u,0u,0u);
        return;
    }
    if(stage==5u || stage==7u) {
        if(sg_vgp.variant!=0u || sgVgGlobalOverflow()) return;
        uint total=min(SgVgCounterBuffer(sg_vg.counters).d.candidate_count,sg_vg.candidate_capacity);
        if(id>=total) return;
        SgVgCandidate candidate=SgVgCandidates(sg_vg.candidates).d[id];
        /* an instance that overflowed draws its fallback instead (sgVgFallen) */
        if(sgVgFallen(candidate.instance_slot)) return;
        uint view=(candidate.reserved0>>16u)&1u;
        if(sgVgDual()) sg_vgView=view;
        else if(view!=0u) return;   /* the dual pass's shadow cut: already emitted and drawn */
        /* With fallen instances FALLBACK appends to the same lists in the same barrier, so both take plain appends (the
           cursors COMMIT scanned cover only the counted candidates); front-to-back order returns with the next selection. */
        uint bucket=SgVgCounterBuffer(sg_vg.counters).d.overflow!=0u?SG_VG_INVALID:(candidate.reserved0>>8u)&(SG_VG_SORT_BUCKETS-1u);
        SgVgInstance inst; SgVgMesh mesh;
        if(!sgVgInstanceReady(candidate.instance_slot,inst,mesh)) return;
        if((candidate.reserved1&SG_VG_PROCEDURAL)!=0u) {
            /* Procedural tiles need their component's vertex hook; the native forward program cannot place them. */
            if((mesh.flags&SG_VG_PROCEDURAL)==0u || sgVgVariant(candidate.instance_slot)==0u) return;
            uint material=sgVgMaterial(candidate.instance_slot,mesh,0u), list=sgVgList(candidate.instance_slot,material);
            if(list==SG_VG_INVALID) return;
            uint edges=candidate.reserved1&0xFFFu;
            if(stage==7u) {
                atomicAdd(SgVgU(sg_vg.draw_counts).d[list],1u); if(sgVgAddress(sg_vg.sort_buckets)) atomicAdd(SgVgU(sg_vg.sort_buckets).d[list*SG_VG_SORT_BUCKETS+bucket],1u);
                sgVgCacheInsert(candidate.instance_slot,mesh,candidate.cluster,edges);
                return;
            }
            if(sgVgStats()) atomicAdd(SgVgU(sg_vg.stats).d[11],1u);
            uvec2 tile=SgVgU2(mesh.fallback_ranges).d[0];
            uint cached=sgVgCacheFind(candidate.instance_slot,mesh,candidate.cluster,edges);
            if(cached!=SG_VG_INVALID && sgVgStats()) atomicAdd(SgVgU(sg_vg.stats).d[14],1u);
            sgVgDrawSorted(candidate.instance_slot,material,tile.x,tile.y,mesh.cluster_count,
                cached!=SG_VG_INVALID?uvec4(cached,SG_VG_PROCEDURAL|SG_VG_GRID_CACHED|edges,0u,0u):uvec4(candidate.cluster,SG_VG_PROCEDURAL|edges,0u,0u),
                uvec3(inst.mesh*0x9e3779b9u+candidate.cluster*0x85ebca6bu,candidate.cluster>>28u,candidate.reserved0&0xFFu),bucket);
            return;
        }
        SgVgCluster c=SgVgClusters(mesh.clusters).d[candidate.cluster];
        uint resident=sgVgResident(mesh,c.group); if(resident==0u) { sgVgOverflow(candidate.instance_slot,16u); return; }
        uint material=sgVgMaterial(candidate.instance_slot,mesh,c.material_slot), list=sgVgList(candidate.instance_slot,material);
        if(list==SG_VG_INVALID) return;
        if(stage==7u) { atomicAdd(SgVgU(sg_vg.draw_counts).d[list],1u); if(sgVgAddress(sg_vg.sort_buckets)) atomicAdd(SgVgU(sg_vg.sort_buckets).d[list*SG_VG_SORT_BUCKETS+bucket],1u); return; }
        uint base=(resident-1u)*65536u;
        uvec3 debugRecord=uvec3(0u);
        if(sgVgAddress(sg_vg.reserved_address)) {
            SgVgGroup group=SgVgGroups(mesh.groups).d[c.group];
            debugRecord=uvec3(inst.mesh*0x9e3779b9u+candidate.cluster,group.depth,candidate.reserved0&0xFFu);
        }
        sgVgDrawSorted(candidate.instance_slot,material,(base+c.index_offset)/4u,c.index_count,(base+c.vertex_offset)/32u,
            uvec4((base+c.original_id_offset)/4u,(base+c.vertex_offset)/32u,min(candidate.reserved1,max(mesh.copies,1u)-1u)*mesh.copy_stride,0u),debugRecord,bucket);
        return;
    }
    if(stage==1u) {
        for(uint view=0u;view<(sgVgDual()?2u:1u);view++) { sg_vgView=view; sgVgSeed(id); if(sg_vgp.variant==0u) sgVgCutSeed(id); }
        return;
    }
}
