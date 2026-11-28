// A ray traced ball lit by the scene's own lighting (sgLightingStandard: sun with the shadow map, point/spot lights,
// ambient, sky reflection, fog), the same code as the mesh ball next to it (forward.frag). s&box space (inches).
[Property] float Radius = 19.685;                       // 0.5 m
[Property, Color] vec3 Albedo = vec3(0.7, 0.25, 0.2);   // linear, = the mesh ball's material
[Property] float Roughness = 0.45;

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    vec3 oc = ro - Position;
    float b = dot(oc, rd);
    float h = b * b - (dot(oc, oc) - Radius * Radius);
    if (h < 0.0) return false;
    float t = -b - sqrt(h);
    if (t <= 0.0 || t >= hitT) return false;
    vec3 p = ro + rd * t;
    color = sgLightingStandard(sgSurface(p, p - Position, Albedo, Roughness, vec3(0.0))).rgb;
    hitT = t;
    return true;
}
