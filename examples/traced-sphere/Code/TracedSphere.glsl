//@ title "Traced Sphere"
//@ category "Rendering"
//@ icon "circle"
//@ description "A ray traced sphere drawn by OnRenderPixel: depth tested against meshes, pickable, textured, lit like a mesh"

// s&box space: inches, X forward, Y left, Z up
[Property, Range(1, 500)] float Radius = 30.0;
[Property, Range(0, 360)] float Spin = 30.0;                  // degrees per second around Z (play mode)
[Property, Wrap("repeat")] Texture Pattern = "checker.png";   // RGBA8, mipmapped
[Property] DataTexture Palette = "palette.bin";               // RGBA32F: texel 0 = tint

void OnUpdate()
{
    Rotation = sgRotationMul(sgRotationAxisAngle(vec3(0.0, 0.0, 1.0), Spin * iTimeDelta), Rotation);
}

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    float r = Radius * max(Scale.x, max(Scale.y, Scale.z));
    vec3 oc = ro - Position;
    float b = dot(oc, rd);
    float h = b * b - (dot(oc, oc) - r * r);
    if (h < 0.0) return false;
    float t = -b - sqrt(h);
    if (t <= 0.0 || t >= hitT) return false;
    vec3 n = normalize(oc + rd * t);
    vec3 local = sgRotate(vec4(-Rotation.xyz, Rotation.w), n);   // the sphere's own frame, so the pattern turns with it
    vec2 uv = vec2(atan(local.y, local.x) / 6.2831853 + 0.5, acos(clamp(local.z, -1.0, 1.0)) / 3.1415927);
    float lod = log2(max(sgPixelAngle * t * 64.0 * 4.0 / (6.2831853 * r), 1e-6));   // texels per pixel along u
    vec3 albedo = textureLod(Pattern, uv * vec2(4.0, 2.0), max(lod, 0.0)).rgb * texelFetch(Palette, ivec2(0, 0), 0).rgb;
    // the scene's lighting, as meshes get it: sun with the shadow map (the box shadows the sphere), lights, ambient, fog
    color = sgLightingStandard(sgSurface(ro + rd * t, n, albedo, 0.6, vec3(0.0))).rgb;
    hitT = t;
    return true;
}

// The editor's Surface Up camera: near the sphere, "up" points away from its centre (fading out from 2 to 6 radii)
vec3 OnUpAt(vec3 pos, out float weight)
{
    float r = Radius * max(Scale.x, max(Scale.y, Scale.z));
    vec3 d = pos - Position;
    weight = 1.0 - smoothstep(2.0 * r, 6.0 * r, length(d));
    return d;
}
