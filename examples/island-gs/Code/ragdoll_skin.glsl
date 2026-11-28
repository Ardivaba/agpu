/* ragdoll_skin.glsl — what RagdollSkin.gs needs from the engine in the engine's own space (metres, the glb's axes):
   joint writes as translation + quaternion, clip samples, the instance's mesh (LOD switching). The s&box-space API
   for everyone else is SkinnedModelRenderer.SetJoint / JointRest and Anim.Sample (docs/gsharp.md). */
#ifndef RAGDOLL_SKIN_GLSL
#define RAGDOLL_SKIN_GLSL

uint rsInstanceMesh(uint slot) { return slot < uint(sg_instances.length()) ? sg_instances[slot].mesh : SG_NONE; }
void rsClipSample(uint clip, uint j, float t, bool loop, out vec3 pos, out vec4 rot) { SgPose p = sgClipSample(clip, j, t, loop); pos = p.t.xyz; rot = p.r; }
vec4 rsQuatToSbox(vec4 q) { return sgQuatToSbox(q); }

#ifndef SG_SCENE_READONLY_INSTANCES
/* a joint's model-space transform (relative to the instance) from a translation and a unit quaternion */
void rsSetJoint(uint slot, uint j, vec3 t, vec4 r)
{
    vec3 x = sgQuatRotate(r, vec3(1.0, 0.0, 0.0)), y = sgQuatRotate(r, vec3(0.0, 1.0, 0.0)), z = sgQuatRotate(r, vec3(0.0, 0.0, 1.0));
    sgSetJointModel(slot, j, mat4(vec4(x, 0.0), vec4(y, 0.0), vec4(z, 0.0), vec4(t, 1.0)));
}
void rsSetInstanceMesh(uint slot, uint mesh) { if (slot < uint(sg_instances.length()) && mesh != SG_NONE) sg_instances[slot].mesh = mesh; }
#else
void rsSetJoint(uint slot, uint j, vec3 t, vec4 r) { }
void rsSetInstanceMesh(uint slot, uint mesh) { }
#endif

#endif
