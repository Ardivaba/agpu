// [Draw(Body)]: the pixel hook of another GameObject's mesh (the box), lit by the scene's own lighting
[Property] Entity Body;
[Property, Color] vec3 Paint = vec3(1.0, 0.1, 0.1);

[Draw(Body)] vec4 BodyPixel(SgSurface s)
{
    vec4 lit = sgLightingStandard(SgSurface(s.position, s.normal, s.uv, Paint, 1.0, s.roughness, 0.0, vec3(0.0), s.viewDir));
    return lit;
}
