//@ title "Test Portal"
// A spherical portal: rays entering it continue from the same point relative to Exit (continuation rays test).
[Property] float Size = 15.0;
[Property] vec3 Exit = vec3(0.0);
[Property, Color] vec3 Fallback = vec3(0.0, 0.0, 1.0);   // drawn where the ray can't continue (deepest level)

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    vec3 oc = ro - Position;
    float b = dot(oc, rd);
    float h = b * b - (dot(oc, oc) - Size * Size);
    if (h < 0.0) return false;
    float t = -b - sqrt(h);
    if (t <= 0.0 || t >= hitT) return false;
    hitT = t;
    if (sgCanContinue) { color = vec3(0.0); sgContinueRay(ro + rd * t - Position + Exit, rd, vec3(1.0)); }
    else color = Fallback;
    return true;
}
