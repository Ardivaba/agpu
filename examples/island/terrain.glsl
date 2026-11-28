// The island's height baked once into a 2048 x 2048 texture over [-320, 320]^2 m (0.31 m texels), so the renderer
// samples a texture instead of re-evaluating the noise. r = ground height, g = vegetation (soil and grass instead of
// sand), b, a = the height's slope dh/dx, dh/dz (filtered smoothly, so the hills shade without facets).

void mainImage(out vec4 o, in vec2 fc)
{
    if (iFrame > 3) { o = texelFetch(iChannel0, ivec2(fc), 0); return; }   // baked: keep it
    vec2 p = (fc / 2048.0 - 0.5) * 2.0 * TERR_EXT;
    float h0 = islandHeight(p);
    float e = 0.2;
    float hx = islandHeight(p + vec2(e, 0.0)) - islandHeight(p - vec2(e, 0.0));
    float hz = islandHeight(p + vec2(0.0, e)) - islandHeight(p - vec2(0.0, e));
    o = vec4(h0, vegMask(p, h0), hx / (2.0 * e), hz / (2.0 * e));
}
