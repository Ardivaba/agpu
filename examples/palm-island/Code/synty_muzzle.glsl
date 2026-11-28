/* synty_muzzle.glsl — where the pistol's view model has its muzzle (SyntyGunModel.gs: what is on the muzzle is put on
   the rig's own bone for it, so it goes where the rig's clips take the weapon). */
#ifndef SYNTY_MUZZLE_GLSL
#define SYNTY_MUZZLE_GLSL

#if defined(SG_JOINT_vm_pistol_silencer)
uint smJoint() { return SG_JOINT_vm_pistol_silencer; }
#else
uint smJoint() { return SG_NONE; }
#endif

/* a point of joint j's own space, in the space of the skinned instance in slot (the engine's axes and units, before the
   instance is turned and put anywhere): the pose is the last render's, the instance's place is the caller's own */
vec3 smLocal(uint slot, uint j, vec3 point)
{
    if (slot >= uint(sg_instances.length()) || j >= sgJointCount(slot)) return vec3(0.0);
    return sgDirToSbox((sgJointModel(slot, j) * vec4(point, 1.0)).xyz * sg_instances[slot].scale.xyz) / SG_INCH;
}

#endif
