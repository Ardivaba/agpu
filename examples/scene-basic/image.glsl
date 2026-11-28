// Post effect over the GPU scene: vignette + subtle chromatic offset. iChannel0 = scene color (tonemapped),
// iChannel1 = scene depth (meters). Remove this pass (and the renderpass entry) to present the scene directly.
void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 uv = fragCoord / iResolution.xy;
    vec2 d = (uv - 0.5) * 0.004;
    vec3 col = vec3(texture(iChannel0, uv + d).r, texture(iChannel0, uv).g, texture(iChannel0, uv - d).b);
    float depth = texture(iChannel1, uv).r;
    col = mix(col, col * vec3(0.9, 0.95, 1.1), smoothstep(10.0, 60.0, depth));
    vec2 v = uv * (1.0 - uv.yx);
    col *= pow(v.x * v.y * 15.0, 0.18);
    fragColor = vec4(col, 1.0);
}
