// Directional spatial antialiasing over the display-ready scene. Keep this AFTER the scene's ACES/sRGB
// composite: HDR edge averages erase the wrong highlights. This is a spatial resolve, not temporal AA;
// proper motion vectors and history rejection remain necessary for subpixel stability during movement.
// Technique reference: https://developer.download.nvidia.com/assets/gamedev/files/sdk/11/FXAA_WhitePaper.pdf
float luminance(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 fetchScene(vec2 uv) { return textureLod(iChannel0, uv, 0.0).rgb; }

// The loading screen: this pass is the first program that exists, so while the game's own are still being created
// (iLoadDone of iLoadTotal) it paints the title's poster, the lockup where the title (Code/Menu.gsx) will put it, and
// a lift going down: the programs still to come on its display, a lamp lit for every floor passed.
// iChannel1 is tools/loading-plate.mjs's lettering (textures/loading.png), its pieces at twice their size.
#define LOADING_SCREEN_Y(v) (iResolution.y - (v))
#define LOADING_PLATE_Y(v) (1.0 - (v))
const vec3 NIGHT = vec3(0.043, 0.039, 0.078), INK = vec3(0.082, 0.063, 0.169), PANEL = vec3(0.169, 0.141, 0.322), CREAM = vec3(1.0, 0.957, 0.863);
const vec3 PINK = vec3(0.910, 0.251, 0.761), GOLD = vec3(1.0, 0.761, 0.031);
const vec2 LOCKUP = vec2(96.0, 56.0), PLATE = vec2(2048.0, 1536.0);

vec4 plate(vec2 at)
{
    if (at.x < 0.0 || at.y < 0.0 || at.x > PLATE.x || at.y > PLATE.y || textureSize(iChannel1, 0).x < 64) return vec4(0.0);
    return textureLod(iChannel1, vec2(at.x / PLATE.x, LOADING_PLATE_Y(at.y / PLATE.y)), 0.0);
}

void piece(inout vec3 c, vec2 at, vec2 where, vec4 cell)
{
    vec2 p = (at - where) * 2.0;
    if (p.x < 0.0 || p.y < 0.0 || p.x >= cell.z || p.y >= cell.w) return;
    vec4 ink = plate(cell.xy + p);
    c = mix(c, ink.rgb, ink.a);
}

float box(vec2 p, vec2 centre, vec2 extent, float corner)
{
    vec2 d = abs(p - centre) - extent + corner;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - corner;
}

float cover(float d) { return clamp(0.5 - d, 0.0, 1.0); }

float halftone(vec2 at, float size)
{
    if (size <= 0.0) return 0.0;
    vec2 cell = vec2(at.x / 22.0, at.y / 11.0);
    float row = floor(cell.y);
    vec2 centre = vec2((floor(cell.x - 0.5 * mod(row, 2.0)) + 0.5 + 0.5 * mod(row, 2.0)) * 22.0, (row + 0.5) * 11.0);
    return cover(distance(at, centre) - 10.5 * pow(size, 0.8));
}

int digitOf(int value, int place)
{
    for (int k = 0; k < place; k++) value /= 10;
    return value % 10;
}

vec3 loadingScreen(vec2 fragCoord, float done, float total)
{
    float scale = iResolution.y / 1080.0, wide = iResolution.x / scale;
    vec2 at = vec2(fragCoord.x, LOADING_SCREEN_Y(fragCoord.y)) / scale;
    vec3 c = mix(INK, NIGHT, clamp(at.y / 760.0, 0.0, 1.0));
    c = mix(c, PINK, 0.4 * halftone(at, 1.0 - at.y / 150.0));

    piece(c, at, LOCKUP + vec2(-22.0, 0.0), vec4(8.0, 8.0, 760.0, 280.0));
    const float LETTER[4] = float[4](0.0, 144.5, 289.0, 507.5);
    for (int k = 0; k < 4; k++) piece(c, at, LOCKUP + vec2(LETTER[k] - 5.0, 123.0 + 30.0 * float(k)), vec4(8.0 + 508.0 * float(k), 300.0, 500.0, 540.0));
    piece(c, at, LOCKUP + vec2(652.0, 338.0), vec4(8.0, 860.0, 300.0, 300.0));

    const vec2 DISPLAY = vec2(104.0, 640.0), SIZE = vec2(236.0, 156.0);
    vec2 middle = DISPLAY + SIZE * 0.5;
    c = mix(c, PINK, cover(box(at, middle + 10.0, SIZE * 0.5, 16.0)));
    c = mix(c, CREAM, cover(box(at, middle, SIZE * 0.5, 16.0)));
    c = mix(c, INK, cover(box(at, middle, SIZE * 0.5 - 4.0, 12.0)));
    c = mix(c, NIGHT, cover(box(at, middle, SIZE * 0.5 - 18.0, 8.0)));

    int left = clamp(int(total - done), 0, 999);
    vec2 cell = (at - (DISPLAY + vec2(28.0, 28.0))) / vec2(60.0, 100.0);
    if (cell.x >= 0.0 && cell.x < 3.0 && cell.y >= 0.0 && cell.y < 1.0) {
        int k = int(cell.x), digit = digitOf(left, 2 - k);
        bool leading = (k == 0 && left < 100) || (k == 1 && left < 10);
        float ink = plate(vec2(8.0 + 120.0 * (float(digit) + fract(cell.x)), 1180.0 + 200.0 * cell.y)).a;
        c = mix(c, leading ? PANEL : GOLD, ink * (leading ? 0.6 : 1.0));
    }

    const float LAMPS = 20.0, PITCH = 25.0;
    vec2 strip = at - vec2(DISPLAY.x + SIZE.x + 44.0, middle.y);
    float lamp = floor(strip.x / PITCH);
    if (lamp >= 0.0 && lamp < LAMPS && abs(strip.y) < 40.0) {
        float lit = floor(done / max(total, 1.0) * LAMPS);
        vec3 colour = lamp < lit ? GOLD : lamp == lit ? mix(PINK, CREAM, 0.5 + 0.5 * sin(iTime * 8.0)) : PANEL;
        c = mix(c, colour, cover(box(strip, vec2((lamp + 0.5) * PITCH - 3.5, 0.0), vec2(9.0, 32.0), 5.0)));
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
