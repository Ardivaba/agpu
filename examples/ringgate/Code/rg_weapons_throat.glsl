// The weapons' side of the wormhole's lens (Weapons*.gs): bolts and missiles inside a mouth's sphere are pushed to the
// mouth tracer's list of things in the throat (rg_throat_objects.glsl's rgThroatPush), which meets them along the bent
// rays; their Weapons draws them straight only out in space. Included by rg_throat_objects.glsl after its push function.

#ifndef RG_WEAPONS_THROAT_GLSL
#define RG_WEAPONS_THROAT_GLSL 1

#include "rg_weapons.glsl"

// Push this frame's bolts and missiles that are inside the throat of `mouth` (its exit `exitMouth`): bolts as glowing
// capsules (red this machine's player's, green the others'), missiles as their mesh with the motor's flare. (Array
// elements are read straight from the instance buffer, Weapons_LBuf(): a T_Get_ of a whole array would be copied into
// registers, and this runs in the mouth's march, where registers are precious.)
void rgWeaponsThroatObjects(uint mouth, uint exitMouth)
{
    for (uint i = 0u; i < Weapons_Count(); i++) {
        if (Weapons_Get_ThroatCount(i) == 0 || !Weapons_Get_Enabled(i)) continue;     // (most of the time: none)
        vec3 tint = Weapons_Get_Slot(i) == iPlayer ? vec3(1.0, 0.25, 0.15) : vec3(0.3, 1.0, 0.35);
        for (int k = 0; k < 10; k++) {
            vec4 v = Weapons_LBuf()._sgD[i].BoltV[k];
            if (v.w < 1.5 || v.w > 2.5) continue;
            vec3 f = normalize(Weapons_LBuf()._sgD[i].BoltF[k].xyz);
            vec3 u = abs(f.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
            rgThroatPush(Weapons_LBuf()._sgD[i].BoltTh[k], Weapons_LBuf()._sgD[i].BoltEx[k], Weapons_LBuf()._sgD[i].BoltP[k].w,
                         Weapons_LBuf()._sgD[i].BoltN[k].xyz, f, u - f * dot(u, f), 1, 0.05, vec4(tint, 3.0));
        }
        for (int k = 0; k < 4; k++) {
            vec4 v = Weapons_LBuf()._sgD[i].MisV[k];
            if (v.w < 1.5 || v.w > 2.5) continue;
            vec4 n = Weapons_LBuf()._sgD[i].MisN[k];
            float burn = smoothstep(0.3, 0.4, rgFrameClock() - n.w);
            rgThroatPush(Weapons_LBuf()._sgD[i].MisTh[k], Weapons_LBuf()._sgD[i].MisEx[k], Weapons_LBuf()._sgD[i].MisP[k].w, n.xyz,
                         Weapons_LBuf()._sgD[i].MisF[k].xyz, Weapons_LBuf()._sgD[i].MisU[k].xyz, 2, 0.3, vec4(burn, 0.0, 0.0, 0.0));
        }
    }
}

#endif
