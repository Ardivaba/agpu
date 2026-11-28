//@ title "Test Ball"
[Property] float Radius = 25.0;
[Property, Color] vec3 Tint = vec3(0.0, 0.8, 0.0);

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    vec3 oc = ro - Position;
    float b = dot(oc, rd);
    float h = b * b - (dot(oc, oc) - Radius * Radius);
    if (h < 0.0) return false;
    float t = -b - sqrt(h);
    if (t <= 0.0 || t >= hitT) return false;
    hitT = t;
    color = sgViewUnrolled ? vec3(0.8, 0.0, 0.0) : Tint;   // the editor's Unrolled view option (test)
    return true;
}
