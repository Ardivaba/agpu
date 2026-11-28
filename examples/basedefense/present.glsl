// Directional spatial antialiasing over the display-ready scene. Keep this AFTER the scene's ACES/sRGB
// composite: HDR edge averages erase the wrong highlights. This is a spatial resolve, not temporal AA;
// proper motion vectors and history rejection remain necessary for subpixel stability during movement.
// Technique reference: https://developer.download.nvidia.com/assets/gamedev/files/sdk/11/FXAA_WhitePaper.pdf
float luminance(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 fetchScene(vec2 uv) { return textureLod(iChannel0, uv, 0.0).rgb; }

// The loading screen: this pass is the first program that exists, so while the game's own are still being created
// (iLoadDone of iLoadTotal) it paints the cover's sheet, with the title where the cover will put it.
// iChannel1 is tools/loading-plate.mjs's lettering.
#define LOADING_SCREEN_Y(v) (iResolution.y - (v))
#define LOADING_PLATE_Y(v) (1.0 - (v))
const vec3 NAVY = vec3(0.031, 0.055, 0.102), INK = vec3(0.078, 0.137, 0.227), CREAM = vec3(0.957, 0.906, 0.776);
const vec3 RED = vec3(0.835, 0.251, 0.169), GOLD = vec3(0.965, 0.757, 0.173);

vec4 plate(vec2 at)
{
    if (at.x < 0.0 || at.y < 0.0 || at.x > 2048.0 || at.y > 1024.0) return vec4(0.0);
    return textureLod(iChannel1, vec2(at.x / 2048.0, LOADING_PLATE_Y(at.y / 1024.0)), 0.0);
}

float halftone(vec2 at, float size)
{
    if (size <= 0.0) return 0.0;
    vec2 turned = vec2(at.x + at.y, at.x - at.y) * 0.7071;
    float edge = min(size, 1.0) * 0.62;
    return 1.0 - smoothstep(edge - 0.07, edge + 0.07, length(fract(turned / 15.0) - 0.5));
}

int digitOf(int value, int place)
{
    for (int k = 0; k < place; k++) value /= 10;
    return value % 10;
}

int digitsIn(int value) { return value >= 1000 ? 4 : value >= 100 ? 3 : value >= 10 ? 2 : 1; }

vec3 loadingScreen(vec2 fragCoord, float done, float total)
{
    float scale = iResolution.y / 1080.0, wide = iResolution.x / scale;
    vec2 at = vec2(fragCoord.x, LOADING_SCREEN_Y(fragCoord.y)) / scale;
    vec3 c = mix(vec3(0.047, 0.082, 0.145), NAVY, clamp(at.y / 900.0 + at.x / wide * 0.35, 0.0, 1.0));
    c = mix(c, RED, 0.5 * halftone(at, 1.0 - at.y / 128.0));
    c = mix(c, vec3(0.36, 0.42, 0.52), 0.4 * halftone(at, 1.0 - distance(at, vec2(wide, 1080.0)) / 460.0));

    vec2 title = (at - vec2(117.5, 170.4)) * 2.0;
    if (title.y < 660.0) {
        vec4 shadow = plate(title - vec2(16.0, 18.0)), face = plate(title);
        c = mix(c, RED, shadow.r);
        c = mix(c, CREAM, shadow.g);
        c = mix(c, CREAM, face.r);
        c = mix(c, RED, face.g);
    }

    const float LEFT = 122.0, LONG = 620.0, ROW = 496.0;
    vec2 label = (at - vec2(LEFT, ROW)) * 2.0;
    if (label.y >= 0.0 && label.y < 60.0) c = mix(c, CREAM, 0.92 * plate(label + vec2(0.0, 600.0)).b);

    int have = int(done), all = int(total), haveDigits = digitsIn(have), allDigits = digitsIn(all), cells = haveDigits + 1 + allDigits;
    vec2 cell = (at - vec2(LEFT + LONG - float(cells) * 19.0, ROW - 6.0)) / vec2(19.0, 32.0);
    if (cell.x >= 0.0 && cell.x < float(cells) && cell.y >= 0.0 && cell.y < 1.0) {
        int k = int(cell.x);
        int glyph = k < haveDigits ? digitOf(have, haveDigits - 1 - k) : k == haveDigits ? 10 : digitOf(all, cells - 1 - k);
        float ink = plate(vec2((float(glyph) + 0.1 + 0.8 * fract(cell.x)) * 48.0, 700.0 + cell.y * 80.0)).r;
        c = mix(c, k < haveDigits ? GOLD : CREAM, ink * (k < haveDigits ? 1.0 : 0.7));
    }

    const float ROUNDS = 31.0;
    vec2 bar = at - vec2(LEFT, ROW + 46.0);
    float along = (bar.x + bar.y * 0.4) / (LONG / ROUNDS);
    if (bar.y >= 0.0 && bar.y < 22.0 && along >= 0.0 && along < ROUNDS && fract(along) < 0.7) {
        float round = floor(along), loaded = floor(done / max(total, 1.0) * ROUNDS);
        vec3 lit = round < loaded ? CREAM : round == loaded ? mix(RED, GOLD, 0.5 + 0.5 * sin(iTime * 7.0)) : INK;
        c = lit;
    }
    return c;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    if (iLoadTotal > 0.0) { fragColor = vec4(loadingScreen(fragCoord, iLoadDone, iLoadTotal), 1.0); return; }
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
    if (high - low < max(0.035, high * 0.1) || high - low > 0.42) {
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
