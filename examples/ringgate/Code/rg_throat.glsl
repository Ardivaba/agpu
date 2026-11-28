// Moving through a wormhole's throat (shared by the Starfighter and the Fly Camera): a point in a mouth's sphere is
// kept in the wormhole's own coordinates (l, n), with its frame as wormhole-space vectors carried by parallel transport
// (wormhole.glsl). `throat` is the mouth whose side is l > 0, `exitM` the mouth of the l < 0 side (its Exit).
// Needs rg_common.glsl, wormhole.glsl and the Wormhole Mouth component's accessors.

#ifndef RG_THROAT_GLSL
#define RG_THROAT_GLSL 1

// The mouth a point of the throat is measured from
void rgThroatMouth(uint throat, uint exitM, float l, out vec3 mp, out vec4 mr, out float mk)
{
    uint m = l > 0.0 || exitM == 0u ? throat : exitM;
    mp = sgEntityPosition(m);
    mr = sgEntityRotation(m);
    mk = RG_UNIT * max(sgEntityScale(m).x, 1e-6);
}

// A wormhole-space vector at (l, n) as a scene direction, and back
vec3 rgRepToWorld(uint throat, uint exitM, vec3 v, float l, vec3 n)
{
    vec3 mp; vec4 mr; float mk;
    rgThroatMouth(throat, exitM, l, mp, mr, mk);
    return rgDirOut(wSideVec(v, n, l), mr);
}

vec3 rgWorldToRep(uint throat, uint exitM, vec3 w, float l, vec3 n)
{
    vec3 mp; vec4 mr; float mk;
    rgThroatMouth(throat, exitM, l, mp, mr, mk);
    return wSideVec(rgDirIn(w, mr), n, l);
}

// Where (l, n) is in the scene
vec3 rgThroatPoint(uint throat, uint exitM, float l, vec3 n)
{
    vec3 mp; vec4 mr; float mk;
    rgThroatMouth(throat, exitM, l, mp, mr, mk);
    return rgPointOut(wSidePoint(n, l) * wR(l), mp, mr, mk);
}

// Inside a mouth's sphere? Then that mouth (its side l > 0), its exit, and the point's (l, n)
bool rgEnterThroat(vec3 p, out uint throat, out uint exitM, out float l, out vec3 n)
{
    throat = 0u;
    exitM = 0u;
    l = 0.0;
    n = vec3(1.0, 0.0, 0.0);
    for (uint i = 0u; i < WormholeMouth_Count(); i++) {
        uint e = WormholeMouth_Get_Entity(i);
        vec3 mp = sgEntityPosition(e);
        vec4 mr = sgEntityRotation(e);
        float mk = RG_UNIT * max(sgEntityScale(e).x, 1e-6);
        vec3 local = rgPointIn(p, mp, mr, mk);
        float r = length(local);
        if (r < rEsc() * 0.98 && r > 1e-3) {
            throat = e;
            exitM = WormholeMouth_Get_Exit(i);
            n = local / r;
            l = wInverse(r);
            return true;
        }
    }
    return false;
}

#endif
