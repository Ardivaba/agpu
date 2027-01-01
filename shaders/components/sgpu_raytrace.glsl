//@ray
/* (what stands between that mark and the one at the end isn't taken for a use of ray tracing: comp_codegen.c, uses_rays) */
/*
 * sgpu_raytrace.glsl — the scene's ray scene for GPU components (src/scene/README.md "Ray tracing", GPU# Scene.Trace).
 * Included by every generated component program after sgpu_draw.glsl. Real only when the program is compiled with
 * SG_RAY_QUERY (the project traces and the device has VK_KHR_ray_query: comp_codegen_options); otherwise every trace
 * misses (sgSceneRayTracing() is false). s&box space (inches, X forward, Y left, Z up) like the rest of the API.
 *
 * What is in the ray scene: every visible instance with a mesh (rigid meshes as authored, the instance transform as
 * drawn this render), virtual-geometry meshes through their retained source mesh, deformed meshes where a module
 * registered per-instance geometry (the components' [Draw(Trace = true)] vertex hooks). Skinned meshes only in bind
 * pose and only with SG_RAY_MASK_SKINNED. Not in it: traced draws (OnRenderPixel), particles, translucent materials
 * (rays pass through), screen effects.
 */
#ifndef SGPU_RAYTRACE_GLSL
#define SGPU_RAYTRACE_GLSL 1

#define SG_RAY_MASK_VISIBLE 1u   /* visible rigid geometry (Scene.Trace) */
#define SG_RAY_MASK_SHADOW  2u   /* shadow casters (Scene.Occluded) */
#define SG_RAY_MASK_SKINNED 4u   /* skinned meshes, traced in bind pose (opt-in) */

/* a hit: distance (inches) along the unit direction, world position, geometric normal facing against the ray,
   barycentrics of the triangle (vertex 1, vertex 2 weights), whether the front face was hit, the entity id and scene
   slot of the instance, the triangle index within its geometry (submesh), the geometry index, the scene material */
struct SgSceneHit { bool hit; float distance; vec3 position; vec3 normal; vec2 barycentrics; bool frontFace;
                    uint entity; uint instance; uint primitive; uint geometry; uint material; uint rayMesh; };
/* the hit's surface: interpolated uv and shading normal (world, s&box), material base colour (x texture where the
   program has the material textures: mesh pixels, screen passes, AfterOpaque kernels; else the factor) x tint,
   alpha, roughness, metalness, emissive */
struct SgSceneSurface { vec2 uv; vec3 normal; vec3 albedo; float alpha; float roughness; float metalness; vec3 emissive; };

SgSceneHit _sgRayNoHit()
{
    return SgSceneHit(false, 1e30, vec3(0.0), vec3(0.0, 0.0, 1.0), vec2(0.0), true, 0u, 0xFFFFFFFFu, 0u, 0u, 0u, 0u);
}

#if defined(SG_RAY_QUERY) && defined(SGPU_SCENE_GLSL) && !defined(SG_SCENE_NO_SKIN) && !defined(SG_SCENE_NO_BUFFERS)
#define SG_RAY_SCENE 1
struct SgRayMesh { uvec2 vertices; uvec2 indices; uint geomFirst; uint geomCount; uint flags; uint vertexCount; };
struct SgRayGeom { uint firstIndex; uint indexCount; uint material; uint flags; };
#define SG_RAY_MESH_WORLD 2u   /* SgRayMesh.flags: vertices already in world space (deformed geometry) */
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgRayMeshBuf { SgRayMesh d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgRayGeomBuf { SgRayGeom d[]; };
layout(buffer_reference, std430, buffer_reference_align = 4) readonly buffer SgRayU32 { uint d[]; };
layout(buffer_reference, std430, buffer_reference_align = 4) readonly buffer SgRayF32 { float d[]; };

bool sgSceneRayTracing() { return sg_ray_flags != 0u; }

/* the three vertex indices of a triangle (mesh-local) */
uvec3 _sgRayTri(SgRayMesh m, uint geometry, uint prim)
{
    SgRayGeom g = SgRayGeomBuf(sg_ray_geoms).d[m.geomFirst + geometry];
    uint b = g.firstIndex + prim * 3u;
    SgRayU32 ib = SgRayU32(m.indices);
    return uvec3(ib.d[b], ib.d[b + 1u], ib.d[b + 2u]);
}
/* vertex k of a mesh: position (k < 3 floats), normal, uv (8 floats per vertex) */
void _sgRayVertex(SgRayMesh m, uint v, out vec3 p, out vec3 n, out vec2 uv)
{
    SgRayF32 vb = SgRayF32(m.vertices);
    uint o = v * 8u;
    p = vec3(vb.d[o], vb.d[o + 1u], vb.d[o + 2u]);
    n = vec3(vb.d[o + 3u], vb.d[o + 4u], vb.d[o + 5u]);
    uv = vec2(vb.d[o + 6u], vb.d[o + 7u]);
}
uint _sgRayMaterial(uint slot, SgRayMesh m, uint geometry)
{
    uint mat = sg_instances[slot].material;
    if (mat == SG_NONE) mat = SgRayGeomBuf(sg_ray_geoms).d[m.geomFirst + geometry].material;
    uint n = uint(sg_materials.length());
    return mat < n ? mat : 0u;
}
float _sgRayAlpha(uint slot, uint mat, vec2 uv)
{
    SgMaterial sm = sg_materials[mat];
    float a = sm.color.a;
#ifdef SG_HAS_MATERIAL_TEXTURES
    if (sm.texture >= 0) a *= _sgMaterialTexLod(sm.texture, uv).a;
#endif
    uint tint = floatBitsToUint(sg_instances[slot].scale.w);
    if (tint != 0u) a *= unpackUnorm4x8(tint).a;
    return a;
}
/* candidate triangles of non-opaque instances: translucent materials let rays through, alpha-tested ones test 0.5 */
bool _sgRayCandidate(uint slot, uint rm, uint geometry, uint prim, vec2 bc)
{
    SgRayMesh m = SgRayMeshBuf(sg_ray_meshes).d[rm];
    uint mat = _sgRayMaterial(slot, m, geometry);
    uint fl = sg_materials[mat].flags;
    if ((fl & SG_MATERIAL_TRANSLUCENT) != 0u) return false;
    if ((fl & SG_MATERIAL_ALPHA_TEST) == 0u) return true;
    uvec3 t = _sgRayTri(m, geometry, prim);
    vec3 p, n; vec2 u0, u1, u2;
    _sgRayVertex(m, t.x, p, n, u0); _sgRayVertex(m, t.y, p, n, u1); _sgRayVertex(m, t.z, p, n, u2);
    vec2 uv = u0 * (1.0 - bc.x - bc.y) + u1 * bc.x + u2 * bc.y;
    return _sgRayAlpha(slot, mat, uv) >= 0.5;
}

/* internal space (meters, +Y up): origin, unit direction, max distance (m) */
SgSceneHit _sgRayTraceI(vec3 o, vec3 d, float tmax, uint mask, bool anyHit)
{
    SgSceneHit h = _sgRayNoHit();
    if (sg_ray_flags == 0u || !(tmax > 0.0)) return h;
    rayQueryEXT q;
    rayQueryInitializeEXT(q, accelerationStructureEXT(sg_ray_tlas), anyHit ? gl_RayFlagsTerminateOnFirstHitEXT : gl_RayFlagsNoneEXT,
                          mask & 0xFFu, o, 0.0, d, tmax);
    while (rayQueryProceedEXT(q)) {
        if (rayQueryGetIntersectionTypeEXT(q, false) != gl_RayQueryCandidateIntersectionTriangleEXT) continue;
        if (_sgRayCandidate(uint(rayQueryGetIntersectionInstanceCustomIndexEXT(q, false)),
                            uint(rayQueryGetIntersectionInstanceShaderBindingTableRecordOffsetEXT(q, false)),
                            uint(rayQueryGetIntersectionGeometryIndexEXT(q, false)), uint(rayQueryGetIntersectionPrimitiveIndexEXT(q, false)),
                            rayQueryGetIntersectionBarycentricsEXT(q, false)))
            rayQueryConfirmIntersectionEXT(q);
    }
    if (rayQueryGetIntersectionTypeEXT(q, true) != gl_RayQueryCommittedIntersectionTriangleEXT) return h;
    h.hit = true;
    h.distance = rayQueryGetIntersectionTEXT(q, true);
    h.position = o + d * h.distance;
    h.instance = uint(rayQueryGetIntersectionInstanceCustomIndexEXT(q, true));
    h.rayMesh = uint(rayQueryGetIntersectionInstanceShaderBindingTableRecordOffsetEXT(q, true));
    h.geometry = uint(rayQueryGetIntersectionGeometryIndexEXT(q, true));
    h.primitive = uint(rayQueryGetIntersectionPrimitiveIndexEXT(q, true));
    h.barycentrics = rayQueryGetIntersectionBarycentricsEXT(q, true);
    h.frontFace = rayQueryGetIntersectionFrontFaceEXT(q, true);
    if (anyHit) return h;
    SgRayMesh m = SgRayMeshBuf(sg_ray_meshes).d[h.rayMesh];
    uvec3 t = _sgRayTri(m, h.geometry, h.primitive);
    vec3 p0, p1, p2, n; vec2 uv;
    _sgRayVertex(m, t.x, p0, n, uv); _sgRayVertex(m, t.y, p1, n, uv); _sgRayVertex(m, t.z, p2, n, uv);
    mat4x3 o2w = rayQueryGetIntersectionObjectToWorldEXT(q, true);
    vec3 gn = cross(p1 - p0, p2 - p0);
    gn = transpose(inverse(mat3(o2w))) * gn;
    gn = dot(gn, gn) > 1e-30 ? normalize(gn) : -d;
    h.normal = dot(gn, d) > 0.0 ? -gn : gn;
    h.entity = sg_instances[h.instance].entityId;
    h.material = _sgRayMaterial(h.instance, m, h.geometry);
    return h;
}

/* the closest hit of a ray (s&box space: origin, direction, max distance in inches) in the given mask (SG_RAY_MASK_*) */
SgSceneHit sgSceneTraceMask(vec3 origin, vec3 direction, float maxDistance, uint mask)
{
    vec3 d = sgDirFromSbox(direction);
    float l = length(d);
    if (l < 1e-20) return _sgRayNoHit();
    SgSceneHit h = _sgRayTraceI(sgFromSbox(origin), d / l, maxDistance * SG_INCH, mask, false);
    if (!h.hit) return h;
    h.distance /= SG_INCH;
    h.position = sgToSbox(h.position);
    h.normal = sgDirToSbox(h.normal);
    return h;
}
SgSceneHit sgSceneTrace(vec3 origin, vec3 direction, float maxDistance) { return sgSceneTraceMask(origin, direction, maxDistance, SG_RAY_MASK_VISIBLE); }
/* any shadow caster between origin and origin + direction * maxDistance (inches) */
bool sgSceneOccluded(vec3 origin, vec3 direction, float maxDistance)
{
    vec3 d = sgDirFromSbox(direction);
    float l = length(d);
    if (l < 1e-20) return false;
    return _sgRayTraceI(sgFromSbox(origin), d / l, maxDistance * SG_INCH, SG_RAY_MASK_SHADOW, true).hit;
}
/* the surface at a hit of sgSceneTrace */
SgSceneSurface sgSceneHitSurface(SgSceneHit h)
{
    SgSceneSurface s = SgSceneSurface(vec2(0.0), h.normal, vec3(0.0), 1.0, 1.0, 0.0, vec3(0.0));
    if (!h.hit) return s;
    SgRayMesh m = SgRayMeshBuf(sg_ray_meshes).d[h.rayMesh];
    uvec3 t = _sgRayTri(m, h.geometry, h.primitive);
    vec3 p, n0, n1, n2; vec2 u0, u1, u2;
    _sgRayVertex(m, t.x, p, n0, u0); _sgRayVertex(m, t.y, p, n1, u1); _sgRayVertex(m, t.z, p, n2, u2);
    vec3 w = vec3(1.0 - h.barycentrics.x - h.barycentrics.y, h.barycentrics.x, h.barycentrics.y);
    s.uv = u0 * w.x + u1 * w.y + u2 * w.z;
    vec3 n = n0 * w.x + n1 * w.y + n2 * w.z;
    SgInstance inst = sg_instances[h.instance];
    if ((m.flags & SG_RAY_MESH_WORLD) == 0u) n = sgInstanceNormal(inst, n);
    n = dot(n, n) > 1e-20 ? normalize(sgDirToSbox(n)) : h.normal;
    s.normal = dot(n, h.normal) < 0.0 ? -n : n;   /* towards the ray's side, as the geometric normal */
    SgMaterial sm = sg_materials[h.material];
    vec4 base = sm.color;
#ifdef SG_HAS_MATERIAL_TEXTURES
    if (sm.texture >= 0) base *= _sgMaterialTexLod(sm.texture, s.uv);
#endif
    uint tint = floatBitsToUint(inst.scale.w);
    if (tint != 0u) base *= unpackUnorm4x8(tint);
    s.albedo = base.rgb;
    s.alpha = base.a;
    s.roughness = sm.roughness;
    s.metalness = sm.metallic;
    s.emissive = sm.emissive.rgb;
    return s;
}
#else
bool sgSceneRayTracing() { return false; }
SgSceneHit sgSceneTraceMask(vec3 origin, vec3 direction, float maxDistance, uint mask) { return _sgRayNoHit(); }
SgSceneHit sgSceneTrace(vec3 origin, vec3 direction, float maxDistance) { return _sgRayNoHit(); }
bool sgSceneOccluded(vec3 origin, vec3 direction, float maxDistance) { return false; }
SgSceneSurface sgSceneHitSurface(SgSceneHit h) { return SgSceneSurface(vec2(0.0), h.normal, vec3(0.0), 1.0, 1.0, 0.0, vec3(0.0)); }
#endif

#endif /* SGPU_RAYTRACE_GLSL */
//@ray-end
