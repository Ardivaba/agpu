// A step body's draught for the sea's buoyancy (SyntyBuoyancy): how far its shape reaches down from its centre, in
// inches. A sphere's or a capsule's radius; a box's vertical half extent as it is turned in the world (its three half
// extents weighed by how much of each axis points up), not its largest half extent, which the engine's
// sgStepBodyRadius gives: the quad bike's hull is 2.2 m long and 0.6 m high, and with the long side as its draught
// the bike floated on dry sand. The step record is the solver's (physics_layout.h: k = 1 the rotation, 2 the shape,
// 4 the dims); outside the solver's step kernels the function is a stub like the engine's own accessors.
#ifdef SG_COMP_PHYSICS_STEP
float sgSyntyStepDraught(uint b)
{
    uint sh = uint(_sgStepGetB(b, 2u).w + 0.5);
    vec3 d = _sgStepGetB(b, 4u).xyz;
    if (sh != 2u) return (sh <= 1u ? d.x : 0.0) / SG_INCH;
    vec4 q = _sgStepGetB(b, 1u);
    // the world up in the body's frame: the rotation's inverse on (0, 1, 0)
    vec3 up = vec3(2.0 * (q.x * q.y - q.w * q.z), 1.0 - 2.0 * (q.x * q.x + q.z * q.z), 2.0 * (q.y * q.z + q.w * q.x));
    return dot(abs(up), d) / SG_INCH;
}
#else
float sgSyntyStepDraught(uint b) { return 0.0; }
#endif
