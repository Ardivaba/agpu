// Directional spatial antialiasing over the display-ready scene. Keep this AFTER the scene's ACES/sRGB
// composite: HDR edge averages erase the wrong highlights. This is a spatial resolve, not temporal AA;
// proper motion vectors and history rejection remain necessary for subpixel stability during movement.
// Technique reference: https://developer.download.nvidia.com/assets/gamedev/files/sdk/11/FXAA_WhitePaper.pdf
float luminance(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 fetchScene(vec2 uv) { return textureLod(iChannel0, uv, 0.0).rgb; }

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 pixel = 1.0 / iResolution.xy;
    vec2 uv = fragCoord * pixel;
    vec3 centre = fetchScene(uv);
    float middle = luminance(centre);
    float nw = luminance(fetchScene(uv + vec2(-1.0, 1.0) * pixel));
    float ne = luminance(fetchScene(uv + vec2(1.0, 1.0) * pixel));
    float sw = luminance(fetchScene(uv + vec2(-1.0, -1.0) * pixel));
    float se = luminance(fetchScene(uv + vec2(1.0, -1.0) * pixel));
    float low = min(middle, min(min(nw, ne), min(sw, se)));
    float high = max(middle, max(max(nw, ne), max(sw, se)));
    if (high - low < max(0.035, high * 0.1)) {
        fragColor = vec4(centre, 1.0);
        return;
    }
    // Follow the local edge, limiting the footprint to preserve painted surface detail.
    vec2 along = vec2(sw + se - nw - ne, nw + sw - ne - se);
    float regularizer = max((nw + ne + sw + se) * 0.03125, 0.0078125);
    along = clamp(along / (min(abs(along.x), abs(along.y)) + regularizer), -6.0, 6.0) * pixel;
    vec3 inner = (fetchScene(uv - along / 6.0) + fetchScene(uv + along / 6.0)) * 0.5;
    vec3 wide = inner * 0.5 + (fetchScene(uv - along * 0.5) + fetchScene(uv + along * 0.5)) * 0.25;
    float resolved = luminance(wide);
    fragColor = vec4(resolved < low || resolved > high ? inner : wide, 1.0);
}
