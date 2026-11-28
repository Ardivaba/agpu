// A ray traced ball (OnRenderPixel). Two rendering types make the components accumulate per pixel (comp_module.c
// render_prepare_lit): the buffer the resize test (tests/run.mjs resize) exercises at odd view sizes.
[Property] float Radius = 15.0;   // inches
[Property, Color] vec3 Albedo = vec3(0.85,0.15,0.1);

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    vec3 oc = ro - Position;
    float b = dot(oc, rd);
    float h = b * b - (dot(oc, oc) - Radius * Radius);
    if (h < 0.0) return false;
    float t = -b - sqrt(h);
    if (t <= 0.0 || t >= hitT) return false;
    vec3 p = ro + rd * t;
    color = sgLightingStandard(sgSurface(p, p - Position, Albedo, 0.5, vec3(0.0))).rgb;
    hitT = t;
    return true;
}
