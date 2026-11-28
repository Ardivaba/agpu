/*
 * sgpu_draw.glsl — the [Draw] hook API of GPU components (src/components/README.md, "Draw hooks"). Included by every
 * generated component program after its prefix, so a file compiles the same way into each of them; the helpers do
 * real work only in the programs they belong to (mesh fragment, screen, render programs) and are stubs elsewhere.
 * Everything is in s&box space (inches, X forward, Y left, Z up).
 */
#ifndef SGPU_DRAW_GLSL
#define SGPU_DRAW_GLSL 1

/* GPU# pixel methods also appear in the component's compute/vertex source. Derivatives have no meaning in
   those programs, but their unused function bodies must parse without optional compute derivative extensions. */
#if defined(SG_COMP_MESH_FRAGMENT) || defined(SG_RENDER_PIXEL) || defined(SG_COMP_SCREEN)
#define sgDfdx(x) dFdx(x)
#define sgDfdy(x) dFdy(x)
#define sgFwidth(x) fwidth(x)
#else
#define sgDfdx(x) ((x) * 0.0)
#define sgDfdy(x) ((x) * 0.0)
#define sgFwidth(x) ((x) * 0.0)
#endif

/* a mesh vertex after skinning and the instance transform: world position, unit normal */
struct SgVertex { vec3 position; vec3 normal; vec2 uv; uint vertexId; };   /* vertexId: the index of the vertex in its mesh */
#define SgSkinnedVertex SgVertex
/* what a vertex hook returns: the world position (the engine projects it with the pass's camera or the sun's shadow
   matrix), normal and uv for the pixel stage */
struct SgVertexOut { vec3 position; vec3 normal; vec2 uv; };
/* Conservative geometry deformation hook. Identity/source intervals are inputs; only center/radius/error and
   valid/visible are consumed from the result. An invalid result always fails open. */
#ifndef SG_GEOMETRY_BOUNDS_DEFINED
#define SG_GEOMETRY_BOUNDS_DEFINED
struct SgGeometryBounds {
    vec3 center; float radius; float error; vec2 uvMin; vec2 uvMax;
    uint geometryId; uint elementId; bool isCluster; uint sourceMin; uint sourceMax; float maxUvEdge; bool valid; bool visible;
    float cullPad;   /* culling only (frustum, occlusion): motion the LOD must not see (UE5: WPO grows the bounds, never the LOD) */
};
#endif
/* a mesh pixel: material colour (texture and tint applied), world position, unit normal and view direction
   (surface towards the camera) */
struct SgSurface { vec3 position; vec3 normal; vec2 uv; vec3 albedo; float alpha; float roughness; float metalness; vec3 emissive; vec3 viewDir; };
/* a screen pixel after lighting: uv (0,0 bottom left), pixel coordinates, linear HDR colour, depth as distance from the
   camera (inches, 1e30 = sky), world position and view direction (camera towards the pixel) */
struct SgScreenPixel { vec2 uv; vec2 pixel; vec4 color; float depth; vec3 worldPos; vec3 viewDir; };

SgVertex _sgV;
bool _sgUnlit = false;
/* mesh pixel hooks: the pixel shows the mesh's outer side (false only on the back faces a [Draw(Field, TwoSided)]
   hook draws; true in every other program) */
bool sgFrontFacing = true;
/* The surface's screen gradients (Render.SurfaceDx/Dy, SurfaceUvDx/Dy): in a Deferred draw's resolve the gradients its
   capture recorded along the pixel's own triangle (never across a quad's other pixels), in other pixel programs the
   fragment's derivatives; zero where there are no fragments. Defined by the generated pixel program. */
#ifdef SG_COMP_MESH_FRAGMENT
vec3 sgSurfaceDx(); vec3 sgSurfaceDy(); vec2 sgSurfaceUvDx(); vec2 sgSurfaceUvDy();
#else
vec3 sgSurfaceDx() { return vec3(0.0); }
vec3 sgSurfaceDy() { return vec3(0.0); }
vec2 sgSurfaceUvDx() { return vec2(0.0); }
vec2 sgSurfaceUvDy() { return vec2(0.0); }
#endif
/* A compile-time constant: mesh shadow pixels evaluate coverage, not colour. */
#ifdef SG_COMP_MESH_SHADOW
const bool sgIsShadowPass = true;
#else
const bool sgIsShadowPass = false;
#endif
#if defined(SG_COMP_MESH_DEFORM)
const bool sgIsDepthPass = false;   /* the ray scene's deformed vertices: full geometry */
#elif defined(SG_COMP_MESH_VERTEX)
/* Uniform branch preserves one deformation vertex pipeline while skipping colour-only normal work. */
#define sgIsDepthPass (sg_dp.shadow != 0u || (sg_dp.pad & 1u) != 0u)
#elif defined(SG_COMP_MESH_SHADOW) || defined(SG_COMP_MESH_DEPTH)
const bool sgIsDepthPass = true;
#else
const bool sgIsDepthPass = false;
#endif
/* mesh pixel hooks: drop this pixel (no colour, no depth); a no-op in every other program */
#ifdef SG_COMP_MESH_FRAGMENT
#define sgDiscard() discard
#else
#define sgDiscard()
#endif
/* mesh pixel hooks: show view camera k (0..7, sgSetViewCameraSbox) through this pixel: return sgShowView(k). The
   renderer draws the scene from that camera into exactly the pixels marked this way (a direct view: screen resolution,
   no texture). The returned colour (black) is what is left where the view draws nothing, and what a view sees of a
   surface showing a view (no recursion). Marks only in mesh pixel hooks; elsewhere just black. */
uint _sgViewMark = 0u;
vec4 sgShowView(int k)
{
    if (k >= 0 && k < 8) _sgViewMark = uint(k) + 1u;
    return vec4(0.0, 0.0, 0.0, 1.0);
}
/* draws: true while a secondary view renders (a direct view's meshes, a texture view's whole render): e.g. a screen
   effect or HUD that shouldn't appear inside a camera feed */
#ifdef SG_COMP_RENDER_PROGRAM
bool sgInView() { return (sg_frame.counts.w & 32u) != 0u; }
#else
bool sgInView() { return false; }
#endif
/* the vertex at world position p (normal and uv unchanged) */
SgVertexOut sgProject(vec3 p) { return SgVertexOut(p, _sgV.normal, _sgV.uv); }
SgVertexOut sgProjectN(vec3 p, vec3 n) { return SgVertexOut(p, n, _sgV.uv); }

/* OnRenderPixel / traced [Draw]: the direction (s&box, unit) of the ray being drawn, set before each call */
vec3 _sgRayDir = vec3(0.0, 0.0, -1.0);
/* a surface to light (traced draws: from the hit; uv 0, alpha 1, metalness 0 unless given). viewDir: towards the
   viewer, i.e. against the ray in render programs (continuation rays included), towards the camera elsewhere. */
vec3 _sgViewDirAt(vec3 p)
{
#ifdef SG_RENDER_PIXEL
    return -_sgRayDir;
#else
    vec3 d = sgCameraPosSbox() - p;
    return dot(d, d) > 1e-12 ? normalize(d) : vec3(0.0, 0.0, 1.0);
#endif
}
SgSurface sgSurfaceM(vec3 position, vec3 normal, vec3 albedo, float roughness, float metalness, vec3 emissive)
{
    return SgSurface(position, normalize(normal), vec2(0.0), albedo, 1.0, roughness, metalness, emissive, _sgViewDirAt(position));
}
SgSurface sgSurface(vec3 position, vec3 normal, vec3 albedo, float roughness, vec3 emissive)
{
    return sgSurfaceM(position, normal, albedo, roughness, 0.0, emissive);
}

/* G-buffer (scene G-buffer mode): the surface a mesh pixel / traced pixel writes into the thin G-buffer (normal,
   roughness, metalness, albedo). By default the surface the program lit with sgLightingStandard (a mesh pixel: else the
   engine's own surface of the pixel; a traced pixel: else no surface, lit = 0); sgSetGBuffer replaces it (custom
   lighting). A no-op outside those programs. */
#ifdef SG_COMP_MESH_FRAGMENT
/* Mesh pixels pack the G-buffer surface when it is set (oct normal, roughness, metalness, albedo: 7 values) instead of
   holding a whole SgSurface (21 values) in registers until main writes the G-buffer at the end. The wrapper stores the
   engine's surface of the pixel first; a degenerate hook normal keeps the normal stored before it. */
vec4 _sgGPacked = vec4(0.5, 0.5, 1.0, 0.0);
vec3 _sgGAlbedo = vec3(0.0);
void _sgGStore(SgSurface s)
{
    vec3 n = sgDirFromSbox(s.normal);
    if (dot(n, n) > 1e-20) _sgGPacked.xy = sgOctEncode(normalize(n));
    _sgGPacked.zw = vec2(clamp(s.roughness, 0.0, 1.0), clamp(s.metalness, 0.0, 1.0));
    _sgGAlbedo = clamp(s.albedo, 0.0, 1.0);
}
void sgSetGBuffer(SgSurface s) { _sgGStore(s); }
#else
SgSurface _sgGSurface;
bool _sgGSurfaceSet = false;
void sgSetGBuffer(SgSurface s) { _sgGSurface = s; _sgGSurfaceSet = true; }
#endif

/* The scene's lighting (shaders/scene/scene_lighting.glsl, the same code as forward.frag) in mesh pixel hooks and in
   render programs (OnRenderPixel, traced [Draw]): the frame constants, the lights (sgpu_scene.glsl) and the sun's
   shadow map at binding 30 (the render programs' accumulation passes run after the shadow pass: prepare_lit) */
#ifdef SG_COMP_MESH_FRAGMENT
layout(set = 0, binding = 31) uniform sampler2DArray sg_materialTex;         /* base colour (BC1 sRGB), SgMaterial.texture */
layout(set = 0, binding = 33) uniform sampler2DArray sg_materialNormalTex;   /* normal maps (BC5: x, y in .xy), SgMaterial.normalTexture */
layout(set = 0, binding = 34) uniform sampler2DArray sg_materialOrmTex;      /* occlusion-roughness-metalness (BC1 linear), SgMaterial.ormTexture */
#define SG_HAS_MATERIAL_TEXTURES 1
vec4 _sgMaterialTexLod(int layer, vec2 uv) { return textureLod(sg_materialTex, vec3(uv, float(layer)), 0.0); }
#endif
/* the per-view G-buffer set (scene.h sg_scene_view_set_layout): screen passes and AfterOpaque kernels in G-buffer mode */
#ifdef SG_COMP_VIEW_SET
layout(set = 2, binding = 0) uniform sampler2D sg_viewNormal;      /* oct normal xy (internal space), roughness, metalness */
layout(set = 2, binding = 1) uniform sampler2D sg_viewAlbedo;      /* base colour (linear), a = lit */
layout(set = 2, binding = 2) uniform sampler2D sg_viewVelocity;    /* uv now - uv in the previous render */
layout(set = 2, binding = 3) uniform sampler2D sg_viewDepth;       /* reverse-Z */
layout(set = 2, binding = 4) uniform sampler2D sg_viewPrevColor;   /* the previous render's HDR (bilinear) */
layout(set = 2, binding = 5) uniform sampler2D sg_viewPrevDepth;   /* the previous render's reverse-Z depth */
#ifdef SG_COMP_AFTER_OPAQUE
layout(set = 2, binding = 6) uniform sampler2D sg_viewColor;       /* this render's lit opaque HDR */
#endif
#ifndef SG_HAS_MATERIAL_TEXTURES
layout(set = 2, binding = 7) uniform sampler2DArray sg_viewMaterials;
#define SG_HAS_MATERIAL_TEXTURES 1
vec4 _sgMaterialTexLod(int layer, vec2 uv) { return textureLod(sg_viewMaterials, vec3(uv, float(layer)), 0.0); }
#endif
#endif
/* AfterOpaque kernels read this render's sun shadow map too (binding 30, written before the opaque pass): volumetric
   light marches it per froxel (sunShadow(world, N), internal space). One #include for every program kind: the native
   include expander takes each file once, whatever #if surrounds it. */
#if (defined(SG_COMP_MESH_FRAGMENT) && !defined(SG_COMP_MESH_SHADOW)) || (defined(SG_RENDER_PIXEL) && defined(SGPU_SCENE_GLSL)) || (defined(SG_COMP_AFTER_OPAQUE) && defined(SGPU_SCENE_GLSL) && !defined(SG_SCENE_NO_BUFFERS))
#define SL_FRAME sg_frame
layout(set = 0, binding = 30) uniform sampler2D sg_shadowTex;
#define SL_SHADOW_MAP sg_shadowTex
#define SG_HAS_SUN_SHADOW 1
#include "scene/scene_lighting.glsl"
#endif
#if (defined(SG_COMP_MESH_FRAGMENT) && !defined(SG_COMP_MESH_SHADOW)) || (defined(SG_RENDER_PIXEL) && defined(SGPU_SCENE_GLSL))
/* the scene's own lighting of a surface (sun with shadows, lights, ambient, sky reflection, emissive, fog) */
vec4 sgLightingStandard(SgSurface s)
{
    sgSetGBuffer(s);   /* the G-buffer's surface */
    vec3 W = sgFromSbox(s.position), N = normalize(sgDirFromSbox(s.normal)), V = normalize(sgDirFromSbox(s.viewDir));
    vec3 col = _sgUnlit ? s.albedo : sceneShade(W, N, V, s.albedo, clamp(s.roughness, 0.03, 1.0), clamp(s.metalness, 0.0, 1.0));
    return vec4(sceneApplyFog(col + s.emissive, W), s.alpha);
}
#else
vec4 sgLightingStandard(SgSurface s) { sgSetGBuffer(s); return vec4(s.albedo + s.emissive, s.alpha); }
#endif

#ifdef SG_COMP_SCREEN
layout(set = 0, binding = 27) uniform sampler2D sg_sceneColorTex;   /* the lit HDR image (linear), bottom-up */
layout(set = 0, binding = 28) uniform sampler2D sg_sceneDepthTex;   /* reverse-Z depth */
vec4 sgSceneColor(vec2 uv) { return textureLod(sg_sceneColorTex, uv, 0.0); }
/* a cheap blur: 13 bilinear taps on a disk of radius `radius` pixels */
vec4 sgSceneColorBlur(vec2 uv, float radius)
{
    if (radius <= 0.5) return sgSceneColor(uv);
    vec2 px = radius / vec2(textureSize(sg_sceneColorTex, 0));
    vec4 c = sgSceneColor(uv) * 0.2;
    for (int i = 0; i < 12; i++) {
        float a = float(i) * 0.5235988 + (i % 2 == 0 ? 0.0 : 0.26);
        float r = (i % 2 == 0) ? 1.0 : 0.55;
        c += sgSceneColor(uv + vec2(cos(a), sin(a)) * px * r) * (0.8 / 12.0);
    }
    return c;
}
float _sgRawDepth(vec2 uv) { return textureLod(sg_sceneDepthTex, uv, 0.0).r; }
/* world position (s&box) of the surface seen at uv */
vec3 sgScreenWorldPos(vec2 uv)
{
    float z = max(_sgRawDepth(uv), 1e-7);
    vec4 w = sg_frame.invViewProj * vec4(uv * 2.0 - 1.0, z, 1.0);
    return sgToSbox(w.xyz / w.w);
}
/* distance from the camera (inches) of what is seen at uv, 1e30 for the sky */
float sgSceneDepth(vec2 uv)
{
    if (_sgRawDepth(uv) <= 0.0) return 1e30;
    return length(sgScreenWorldPos(uv) - sgToSbox(sg_frame.cameraPos.xyz));
}
#elif defined(SG_COMP_AFTER_OPAQUE) && defined(SG_COMP_VIEW_SET)
/* AfterOpaque kernels: the lit opaque image and its depth from the view set */
vec4 sgSceneColor(vec2 uv) { return textureLod(sg_viewColor, uv, 0.0); }
vec4 sgSceneColorBlur(vec2 uv, float radius)
{
    if (radius <= 0.5) return sgSceneColor(uv);
    vec2 px = radius / vec2(textureSize(sg_viewColor, 0));
    vec4 c = sgSceneColor(uv) * 0.2;
    for (int i = 0; i < 12; i++) {
        float a = float(i) * 0.5235988 + (i % 2 == 0 ? 0.0 : 0.26);
        float r = (i % 2 == 0) ? 1.0 : 0.55;
        c += sgSceneColor(uv + vec2(cos(a), sin(a)) * px * r) * (0.8 / 12.0);
    }
    return c;
}
float _sgRawDepth(vec2 uv) { return textureLod(sg_viewDepth, uv, 0.0).r; }
vec3 sgScreenWorldPos(vec2 uv)
{
    float z = max(_sgRawDepth(uv), 1e-7);
    vec4 w = sg_frame.invViewProj * vec4(uv * 2.0 - 1.0, z, 1.0);
    return sgToSbox(w.xyz / w.w);
}
float sgSceneDepth(vec2 uv)
{
    if (_sgRawDepth(uv) <= 0.0) return 1e30;
    return length(sgScreenWorldPos(uv) - sgToSbox(sg_frame.cameraPos.xyz));
}
#else
vec4 sgSceneColor(vec2 uv) { return vec4(0.0); }
vec4 sgSceneColorBlur(vec2 uv, float radius) { return vec4(0.0); }
vec3 sgScreenWorldPos(vec2 uv) { return vec3(0.0); }
float sgSceneDepth(vec2 uv) { return 1e30; }
#endif

/* ---- the thin G-buffer and the frame history (screen passes and AfterOpaque kernels in G-buffer mode; stubs elsewhere:
   normal 0, albedo 0, velocity 0, previous colour 0, previous depth 1e30). uv = (0,0) bottom left. */
#ifdef SG_COMP_VIEW_SET
bool _sgViewSky(vec2 uv) { return textureLod(sg_viewDepth, uv, 0.0).r <= 0.0; }
/* world normal (s&box, unit) of the surface at uv; 0 for the sky */
vec3 sgSceneNormal(vec2 uv) { return _sgViewSky(uv) ? vec3(0.0) : sgDirToSbox(sgOctDecode(textureLod(sg_viewNormal, uv, 0.0).xy)); }
float sgSceneRoughness(vec2 uv) { return textureLod(sg_viewNormal, uv, 0.0).z; }
float sgSceneMetalness(vec2 uv) { return textureLod(sg_viewNormal, uv, 0.0).w; }
/* base colour (linear), a = 1 lit surface (receives indirect light), 0 sky / unlit */
vec4 sgSceneAlbedo(vec2 uv) { return textureLod(sg_viewAlbedo, uv, 0.0); }
/* screen motion: uv now - uv of the same surface point in this view's previous render (the TAA jitter's step removed:
   frame.shadowConfig.zw, camera.comp) */
vec2 sgSceneVelocity(vec2 uv) { return textureLod(sg_viewVelocity, uv, 0.0).xy - sg_frame.shadowConfig.zw; }
vec2 sgScenePreviousUv(vec2 uv) { return uv - sgSceneVelocity(uv); }
/* the previous render's final HDR (linear, before tone mapping), bilinear */
vec4 sgScenePreviousColor(vec2 uv) { return textureLod(sg_viewPrevColor, uv, 0.0); }
float _sgPrevRawDepth(vec2 uv) { return textureLod(sg_viewPrevDepth, uv, 0.0).r; }
/* world position (s&box) of what the previous render saw at uv (its inverse view-projection) */
vec3 sgScenePreviousWorldPos(vec2 uv)
{
    float z = max(_sgPrevRawDepth(uv), 1e-7);
    vec4 w = sg_frame.prevInvViewProj * vec4(uv * 2.0 - 1.0, z, 1.0);
    return sgToSbox(w.xyz / w.w);
}
/* distance from the previous camera (inches) of what the previous render saw at uv, 1e30 for the sky */
float sgScenePreviousDepth(vec2 uv)
{
    if (_sgPrevRawDepth(uv) <= 0.0) return 1e30;
    return length(sgScenePreviousWorldPos(uv) - sgToSbox(sg_frame.prevCameraPos.xyz));
}
#else
vec3 sgSceneNormal(vec2 uv) { return vec3(0.0); }
float sgSceneRoughness(vec2 uv) { return 1.0; }
float sgSceneMetalness(vec2 uv) { return 0.0; }
vec4 sgSceneAlbedo(vec2 uv) { return vec4(0.0); }
vec2 sgSceneVelocity(vec2 uv) { return vec2(0.0); }
vec2 sgScenePreviousUv(vec2 uv) { return uv; }
vec4 sgScenePreviousColor(vec2 uv) { return vec4(0.0); }
vec3 sgScenePreviousWorldPos(vec2 uv) { return vec3(0.0); }
float sgScenePreviousDepth(vec2 uv) { return 1e30; }
#endif
/* the view and its history: render programs (mesh / traced / screen draws) and AfterOpaque kernels */
#if defined(SG_COMP_RENDER_PROGRAM) || defined(SG_COMP_AFTER_OPAQUE)
bool sgSceneHistoryValid() { return sg_frame.history.x > 0.5; }       /* the previous render of this view exists (same size) */
float sgSceneHistoryDelta() { return sg_frame.history.y; }            /* seconds since it */
vec3 sgPreviousCameraPosSbox() { return sgToSbox(sg_frame.prevCameraPos.xyz); }
/* screen uv of a world point (s&box) as the previous render projected it */
vec2 sgWorldToPreviousScreen(vec3 p) { vec4 c = sg_frame.prevViewProj * vec4(sgFromSbox(p), 1.0); return (c.xy / max(c.w, 1e-6)) * 0.5 + 0.5; }
vec2 sgSceneResolution() { return sg_frame.viewport.xy; }
/* the centre uv of pixel id = y * width + x (AfterOpaque per-pixel kernels) */
vec2 sgScenePixelUv(uint id) { uint w = max(uint(sg_frame.viewport.x), 1u); return (vec2(float(id % w), float(id / w)) + 0.5) * sg_frame.viewport.zw; }
#else
bool sgSceneHistoryValid() { return false; }
float sgSceneHistoryDelta() { return 0.0; }
vec3 sgPreviousCameraPosSbox() { return vec3(0.0); }
vec2 sgWorldToPreviousScreen(vec3 p) { return vec2(0.5); }
vec2 sgSceneResolution() { return vec2(1.0); }
vec2 sgScenePixelUv(uint id) { return vec2(0.5); }
#endif

#if defined(SG_COMP_RENDER_PROGRAM) || defined(SG_COMP_AFTER_OPAQUE)
/* screen uv (0,0 bottom left) of a world point, and the screen direction of a world direction at the view centre
   (render programs and AfterOpaque kernels: this render's camera) */
vec2 sgWorldToScreen(vec3 p) { vec4 c = sg_frame.viewProj * vec4(sgFromSbox(p), 1.0); return (c.xy / max(c.w, 1e-6)) * 0.5 + 0.5; }
vec2 sgWorldDirToScreen(vec3 d)
{
    vec3 v = mat3(sg_frame.view) * sgDirFromSbox(d);
    vec2 s = vec2(v.x * sg_frame.proj[0][0], v.y * sg_frame.proj[1][1]);
    return dot(s, s) > 1e-12 ? normalize(s) : vec2(0.0);
}
#else
vec2 sgWorldToScreen(vec3 p) { return vec2(0.5); }
vec2 sgWorldDirToScreen(vec3 d) { return vec2(0.0); }
#endif

#endif /* SGPU_DRAW_GLSL */
