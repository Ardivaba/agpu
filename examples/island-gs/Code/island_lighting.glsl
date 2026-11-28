#ifndef ISLAND_LIGHTING_GLSL
#define ISLAND_LIGHTING_GLSL

// Positions and normals are in the renderer's native island space (metres, Y up).
// The shadow map exists after the sun pass, in mesh pixels and traced draws only.
float islandMeshShadow(vec3 position, vec3 normal)
{
#if (defined(SG_COMP_MESH_FRAGMENT) && !defined(SG_COMP_MESH_SHADOW)) || (defined(SG_RENDER_PIXEL) && defined(SGPU_SCENE_GLSL))
    return sunShadow(position, normal);
#else
    return 1.0;
#endif
}

#endif
