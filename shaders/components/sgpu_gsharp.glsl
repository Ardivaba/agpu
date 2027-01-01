/*
 * sgpu_gsharp.glsl — s&box-style math and gameplay helpers for component code (s&box space: inches, X forward,
 * Y left, Z up; angles in degrees, pitch positive = down as in s&box).
 *
 * GPU# (.gs components, tools/gsharp) maps its Vector3/Rotation/Angles/Transform/Intersect/Camera/Time API onto
 * these functions, and hand-written GLSL components can use them too:  #include "sgpu_gsharp.glsl"
 * Needs sgpu_components.glsl (included by every component program before the component's code).
 */
#ifndef SGPU_GSHARP_GLSL
#define SGPU_GSHARP_GLSL

/* ---------------------------------------------------------------- angles / rotations */

/* s&box Rotation.From(Angles): yaw around Z, then pitch around Y (positive = nose down), then roll around X */
vec4 sgAnglesToRotation(vec3 pitchYawRoll)
{
    vec3 h = radians(pitchYawRoll) * 0.5;
    float sp = sin(h.x), cp = cos(h.x), sy = sin(h.y), cy = cos(h.y), sr = sin(h.z), cr = cos(h.z);
    float srcp = sr * cp, crsp = cr * sp, crcp = cr * cp, srsp = sr * sp;
    return vec4(srcp * cy - crsp * sy, crsp * cy + srcp * sy, crcp * sy - srsp * cy, crcp * cy + srsp * sy);
}

/* s&box Rotation.Angles(): (pitch, yaw, roll) in degrees */
vec3 sgRotationToAngles(vec4 q)
{
    float x = q.x, y = q.y, z = q.z, w = q.w;
    float sp = 2.0 * (w * y - z * x);
    float pitch = abs(sp) >= 1.0 ? sign(sp) * 90.0 : degrees(asin(sp));
    float yaw = degrees(atan(2.0 * (w * z + x * y), 1.0 - 2.0 * (y * y + z * z)));
    float roll = degrees(atan(2.0 * (w * x + y * z), 1.0 - 2.0 * (x * x + y * y)));
    return vec3(pitch, yaw, roll);
}

vec4 sgRotationInverse(vec4 q) { return vec4(-q.xyz, q.w); }
vec4 sgRotationFromYaw(float degrees_) { return vec4(0.0, 0.0, sin(radians(degrees_) * 0.5), cos(radians(degrees_) * 0.5)); }
vec4 sgRotationFromPitch(float degrees_) { return vec4(0.0, sin(radians(degrees_) * 0.5), 0.0, cos(radians(degrees_) * 0.5)); }
vec4 sgRotationFromRoll(float degrees_) { return vec4(sin(radians(degrees_) * 0.5), 0.0, 0.0, cos(radians(degrees_) * 0.5)); }

/* normalized lerp / slerp of unit quaternions (shortest arc) */
vec4 sgRotationLerp(vec4 a, vec4 b, float t)
{
    if (dot(a, b) < 0.0) b = -b;
    return normalize(mix(a, b, t));
}
vec4 sgRotationSlerp(vec4 a, vec4 b, float t)
{
    float c = dot(a, b);
    if (c < 0.0) { b = -b; c = -c; }
    if (c > 0.9995) return normalize(mix(a, b, t));
    float th = acos(clamp(c, -1.0, 1.0));
    return (a * sin((1.0 - t) * th) + b * sin(t * th)) / sin(th);
}

/* a unit vector perpendicular to v */
vec3 sgPerpendicular(vec3 v)
{
    vec3 a = abs(v.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    return normalize(cross(v, a));
}

vec3 sgClampLength(vec3 v, float maxLength)
{
    float l = length(v);
    return l > maxLength && l > 0.0 ? v * (maxLength / l) : v;
}

/* ---------------------------------------------------------------- transforms */

struct SgTransform { vec3 position; vec4 rotation; vec3 scale; };

SgTransform sgTransform(vec3 p, vec4 r, vec3 s) { return SgTransform(p, r, s); }
SgTransform sgEntityTransform(uint entity) { return SgTransform(sgEntityPosition(entity), sgEntityRotation(entity), sgEntityScale(entity)); }
vec3 sgTransformPointToWorld(SgTransform t, vec3 p) { return t.position + sgRotate(t.rotation, p * t.scale); }
vec3 sgTransformPointToLocal(SgTransform t, vec3 p) { return sgRotate(sgRotationInverse(t.rotation), p - t.position) / t.scale; }
vec3 sgTransformNormalToWorld(SgTransform t, vec3 n) { return sgRotate(t.rotation, n); }
vec3 sgTransformNormalToLocal(SgTransform t, vec3 n) { return sgRotate(sgRotationInverse(t.rotation), n); }

/* ---------------------------------------------------------------- rays and intersections */

struct SgRay { vec3 position; vec3 forward; };
//@ray
/* GPU# Scene.Trace(Ray, maxDistance): the ray scene (sgpu_raytrace.glsl) */
SgSceneHit sgSceneTraceRay(SgRay r, float maxDistance) { return sgSceneTrace(r.position, r.forward, maxDistance); }
//@ray-end

/* Ray (o, d: unit) against a sphere: hit when the line meets it in front of o (or o is inside); near < 0 inside. */
struct SgSphereHit { bool hit; float near; float far; vec3 point; vec3 normal; };
SgSphereHit sgIntersectSphere(vec3 o, vec3 d, vec3 center, float radius)
{
    SgSphereHit r;
    vec3 oc = o - center;
    float b = dot(oc, d);
    float h = b * b - (dot(oc, oc) - radius * radius);
    r.hit = h >= 0.0;
    float s = sqrt(max(h, 0.0));
    r.near = -b - s;
    r.far = -b + s;
    r.hit = r.hit && r.far > 0.0;
    r.point = o + d * r.near;
    r.normal = radius > 0.0 ? (r.point - center) / radius : vec3(0.0, 0.0, 1.0);
    return r;
}

/* Ray against a plane (point, normal): distance along d, or -1 when parallel / behind */
float sgIntersectPlane(vec3 o, vec3 d, vec3 point, vec3 normal)
{
    float den = dot(d, normal);
    if (abs(den) < 1e-8) return -1.0;
    float t = dot(point - o, normal) / den;
    return t >= 0.0 ? t : -1.0;
}

/* ---------------------------------------------------------------- time */

/* s&box Time.Delta: the tick length in tick work (OnStart/OnFixedUpdate), the frame time otherwise */
float sgDeltaTime() { return sgIsTick() ? iTickDelta : iTimeDelta; }

/* ---------------------------------------------------------------- input */

/* -1..1 move from four keys (forward/back on X, left/right on Y), as s&box Input.AnalogMove */
vec3 sgAnalogMove(int p, int forward, int back, int left, int right)
{
    return vec3(sgPlayerKey(p, forward) - sgPlayerKey(p, back), sgPlayerKey(p, left) - sgPlayerKey(p, right), 0.0);
}
/* mouse look as s&box Angles (pitch positive = down), 0.15 degrees per count: this machine's mouse in frame work,
   the player's networked mouse delta in tick work */
vec3 sgLookDelta(int p)
{
    vec2 d = (!sgIsTick() && p == iPlayer) ? iMouseDelta : sgInput(p).mouseDelta;
    return vec3(-d.y, -d.x, 0.0) * 0.15;
}

/* ---------------------------------------------------------------- camera (the game camera the GPU drives) */

#ifdef SGPU_SCENE_GLSL
void sgCameraDefaults_()
{
    if (sg_camera.position.w > 0.5) return;
    sg_camera.rotation = vec4(0.0, 0.0, 0.0, 1.0);
    sg_camera.params.xyz = vec3(70.0, 2.0 * SG_INCH, 0.0);
    sg_camera.position.w = 1.0;
}
void sgSetCameraPositionSbox(vec3 p) { sgCameraDefaults_(); sg_camera.position.xyz = sgFromSbox(p); }
void sgSetCameraRotationSbox(vec4 q) { sgCameraDefaults_(); sg_camera.rotation = normalize(sgQuatFromSbox(q)); }
void sgSetCameraFovSbox(float fovDeg) { sgCameraDefaults_(); sg_camera.params.x = fovDeg; }
void sgSetCameraRangeSbox(float znear, float zfar) { sgCameraDefaults_(); sg_camera.params.yz = vec2(znear, zfar) * SG_INCH; }
#if defined(SG_RENDER_PIXEL) || defined(SG_COMP_MESH_VERTEX) || defined(SG_COMP_MESH_FRAGMENT) || defined(SG_COMP_SCREEN)
vec3 sgCameraPositionSbox() { return sgCameraPosSbox(); }
#else
vec3 sgCameraPositionSbox() { return sgToSbox(sg_camera.position.xyz); }
#endif
vec4 sgCameraRotationSbox() { return sgQuatToSbox(sg_camera.rotation); }
float sgCameraFov() { return sg_camera.params.x; }

/* ---------------------------------------------------------------- view cameras (secondary views, k = 0..7)
   Camera.View( k ) in GPU#: a second camera the renderer draws the scene from, into the pixels that surfaces showing it
   mark (sgShowView(k), direct) or into the texture "view:k" (a Texture property). s&box space like the game camera;
   setting any part enables it. Set it every frame (OnUpdate) from the component that owns it. */
void sgViewDefaults_(int k)
{
    if (k < 0 || k >= SG_SCENE_VIEWS || sg_views[k].position.w > 0.5) return;
    sg_views[k].rotation = vec4(0.0, 0.0, 0.0, 1.0);
    sg_views[k].params = vec4(70.0, 2.0 * SG_INCH, 0.0, 0.0);
    sg_views[k].position.w = 1.0;
}
void sgSetViewCameraSbox(int k, vec3 eye, vec4 rot, float fovDeg, float znear, float zfar)
{
    sgSetViewCamera(k, sgFromSbox(eye), normalize(sgQuatFromSbox(rot)), fovDeg, znear * SG_INCH, zfar * SG_INCH);
}
void sgSetViewPositionSbox(int k, vec3 p) { sgViewDefaults_(k); if (k >= 0 && k < SG_SCENE_VIEWS) sg_views[k].position.xyz = sgFromSbox(p); }
void sgSetViewRotationSbox(int k, vec4 q) { sgViewDefaults_(k); if (k >= 0 && k < SG_SCENE_VIEWS) sg_views[k].rotation = normalize(sgQuatFromSbox(q)); }
void sgSetViewFovSbox(int k, float fovDeg) { sgViewDefaults_(k); if (k >= 0 && k < SG_SCENE_VIEWS) sg_views[k].params.x = fovDeg; }
void sgSetViewRangeSbox(int k, float znear, float zfar) { sgViewDefaults_(k); if (k >= 0 && k < SG_SCENE_VIEWS) sg_views[k].params.yz = vec2(znear, zfar) * SG_INCH; }
/* portals: nothing between the view's eye and this plane (through p, normal n towards what the view shows) is drawn */
void sgSetViewClipPlaneSbox(int k, vec3 p, vec3 n) { sgSetViewClipPlane(k, sgFromSbox(p), sgDirFromSbox(n)); }
/* monitors: a direct view fits its whole image to this world rectangle (centre, half extents to the image's right and top;
   the view's aspect follows the rectangle). Without it a direct view is a window (portals). */
void sgSetViewScreenSbox(int k, vec3 center, vec3 halfRight, vec3 halfUp)
{
    sgSetViewScreen(k, sgFromSbox(center), sgDirFromSbox(halfRight) * SG_INCH, sgDirFromSbox(halfUp) * SG_INCH);
}
vec3 sgViewPositionSbox(int k) { return k >= 0 && k < SG_SCENE_VIEWS ? sgToSbox(sg_views[k].position.xyz) : vec3(0.0); }
vec4 sgViewRotationSbox(int k) { return k >= 0 && k < SG_SCENE_VIEWS ? sgQuatToSbox(sg_views[k].rotation) : vec4(0.0, 0.0, 0.0, 1.0); }
float sgViewFov(int k) { return k >= 0 && k < SG_SCENE_VIEWS ? sg_views[k].params.x : 0.0; }
bool sgViewEnabled(int k) { return k >= 0 && k < SG_SCENE_VIEWS && sg_views[k].position.w > 0.5; }

/* ---------------------------------------------------------------- scene lights (the scene file's "lights", by index)
   Moves / recolours light i (s&box space: inches; color = linear rgb, brighter than 1 for intensity). The scene uploads its lights only
   when the scene file changes, so the GPU's values stay until then. Indices past the scene's lights are ignored. */
void sgSetLightSbox(int i, vec3 pos, vec4 color, float range)
{
    if (i < 0 || i >= sg_lights.length()) return;
    sg_lights[i].position = vec4(sgFromSbox(pos), range * SG_INCH);
    sg_lights[i].color = vec4(color.rgb, 1.0);
}
#endif

/* ---------------------------------------------------------------- sounds (Sound.PlayAt / Loop / Loop2D / PlayVoice / Stop)
   World positions (s&box space, inches) go to the player in listener space from the game camera (x right, y up, z ahead,
   inches), so the host tracks no listener. range (inches, 0 = none): a plain audio file is full within range / 20, then
   falls off as (range / 20) / d and is gone at range (a .sound file's own falloff curve wins); sources past it aren't
   sent. Voice slots: the audio module (src/audio/audio_module.c, "sgpu.events.voices"). */
#ifdef SG_EVENT_SOUND_LOOP
vec3 sgSoundListenerSbox(vec3 p)
{
#ifdef SGPU_SCENE_GLSL
    vec3 d = p - sgCameraPositionSbox();
    vec4 q = sgCameraRotationSbox();
#else
    vec3 d = p;
    vec4 q = vec4(0.0, 0.0, 0.0, 1.0);
#endif
    return vec3(-dot(d, sgRotate(q, vec3(0.0, 1.0, 0.0))), dot(d, sgRotate(q, vec3(0.0, 0.0, 1.0))), dot(d, sgRotate(q, vec3(1.0, 0.0, 0.0))));
}
/* Acoustics.SetEar: what the acoustics carry is heard from p, upright, turned as the camera is (src/audio/audio.h) */
#ifdef SG_EVENT_ACOUSTIC_EAR
void sgAcousticEarSbox(vec3 p)
{
    vec3 l = sgSoundListenerSbox(p);
#ifdef SGPU_SCENE_GLSL
    vec4 q = sgCameraRotationSbox();
#else
    vec4 q = vec4(0.0, 0.0, 0.0, 1.0);
#endif
    vec3 up = vec3(-sgRotate(q, vec3(0.0, 1.0, 0.0)).z, sgRotate(q, vec3(0.0, 0.0, 1.0)).z, sgRotate(q, vec3(1.0, 0.0, 0.0)).z);
    sgEmit(SG_EVENT_ACOUSTIC_EAR, floatBitsToUint(l.x), floatBitsToUint(l.y), floatBitsToUint(l.z), vec4(up, 0.0));
}
#endif
bool sgSoundAudible_(vec3 l, float range) { return range <= 0.0 || dot(l, l) < range * range; }
/* How a source at p reaches the camera (src/audio/audio.h), into sg_sound_hidden and sg_sound_bounce.

   Hidden: how much of it the camera cannot see, 0 (in the open) .. 1 (wholly behind something). Five rays from the
   camera: to the source and to four points a foot round it, so that a door's edge hides it by parts; each that ends
   short of it is a fifth. What a ray meets within "own" of the source is the source's own shell and hides nothing (an
   engine under its bonnet, a machine in its cabinet): 4% of the sound's range, 0.6 m at least and 3 m at most. Nothing
   within 0.8 m of the camera hides anything either (what the camera itself holds, the cab it sits in). Glass does not
   (the ray scene lets rays through what is translucent), nor do people (skinned meshes are not in it).

   Bounce: how much of it comes round by a reflection, 0 .. 1. Six rays out from the camera, at right angles to one
   another and turned another way every time; from where each lands, one more to the source: the share that see it.
   A source round a corner, or in the next room with the door open, is hidden and yet heard by this.

   And the six tell the room: what they met, and how far off, goes to the audio as they are traced (sgSoundRoom): it
   makes the reverb of them. 0 and nothing sent where the project does not trace or has "sgpu.audio.occlusion": false. */
//@ray
void sgSoundPathSbox_(vec3 p, float range)
{
    sg_sound_hidden = 0.0;
    sg_sound_bounce = 0.0;
#if defined(SG_RAY_SCENE) && defined(SG_SOUND_OCCLUSION)
    vec3 eye = sgCameraPositionSbox();
    float own = clamp(range * 0.04, 24.0, 118.0), skip = 32.0;
    vec3 line = p - eye;
    float far = length(line);
    if (far >= own + skip + 4.0) {
        vec3 along = line / far, side = sgPerpendicular(along), over = cross(side, along);
        for (int k = 0; k < 5; k++) {
            vec3 ray = p + (k == 1 ? side : k == 2 ? -side : k == 3 ? over : k == 4 ? -over : vec3(0.0)) * 12.0 - eye;
            float reach = length(ray);
            vec3 dir = ray / reach;
            SgSceneHit h = sgSceneTrace(eye + dir * skip, dir, reach - skip);
            if (h.hit && h.distance < reach - skip - own) sg_sound_hidden += 0.2;
        }
    }
    /* three axes turned about the vertical and tipped, by where the source is and when: their six ends */
    float turn = fract(sin(dot(p, vec3(12.9898, 78.233, 37.719)) + iTime * 61.7) * 43758.5453) * 6.2831853;
    float tip = fract(sin(dot(p, vec3(39.346, 11.135, 83.155)) + iTime * 37.3) * 24634.6345) * 1.5707963;
    vec3 ax = vec3(cos(turn), sin(turn), 0.0), ay = vec3(-sin(turn), cos(turn), 0.0), az = vec3(0.0, 0.0, 1.0);
    ay = ay * cos(tip) + az * sin(tip);
    az = cross(ax, ay);
    float met = 0.0, metres = 0.0, seen = 0.0;
    for (int k = 0; k < 6; k++) {
        vec3 d = (k < 2 ? ax : k < 4 ? ay : az) * ((k & 1) == 0 ? 1.0 : -1.0);
        SgSceneHit h = sgSceneTrace(eye, d, 2400.0);
        if (!h.hit) continue;
        met += 1.0;
        metres += h.distance * 0.0254;
        vec3 from = h.position + h.normal * 2.0, to = p - from;
        float reach = length(to);
        if (reach < own + 2.0) { seen += 1.0; continue; }
        SgSceneHit b = sgSceneTrace(from, to / reach, reach);
        if (!b.hit || b.distance > reach - own) seen += 1.0;
    }
    sg_sound_bounce = seen / 6.0;
    sgSoundRoom(6.0, met, metres);
#endif
}
void sgSoundAtSbox(int id, vec3 p, float volume, float pitch, float range)
{
    vec3 l = sgSoundListenerSbox(p);
    if (!sgSoundAudible_(l, range)) return;
    sgSoundPathSbox_(p, range);
    sgSoundRange(id, l, volume, pitch, range);
    sg_sound_hidden = 0.0;
    sg_sound_bounce = 0.0;
}
void sgSoundLoopSbox(int slot, int id, vec3 p, float volume, float pitch, float range)
{
    vec3 l = sgSoundListenerSbox(p);
    bool audible = sgSoundAudible_(l, range) && volume > 0.0;
    if (audible) sgSoundPathSbox_(p, range);
    sgSoundLoop(slot, id, l, audible ? volume : 0.0, pitch, range);   /* out of range: stop */
    sg_sound_hidden = 0.0;
    sg_sound_bounce = 0.0;
}
void sgSoundVoiceSbox(int slot, int id, vec3 p, float volume, float pitch, float range)
{
    vec3 l = sgSoundListenerSbox(p);
    if (!sgSoundAudible_(l, range)) return;
    sgSoundPathSbox_(p, range);
    sgSoundInSlot(slot, id, l, volume, pitch, range, false);
    sg_sound_hidden = 0.0;
    sg_sound_bounce = 0.0;
}
/* Sound.Follow: voice slot's one-shot comes from p now. A one-shot is what it was when it began; one of some length
   (a line being said) is followed with this every tick while it sounds, as its source or the camera moves: how far
   off it is and to which side, what hides it and what comes round. range: as it was played (past it nothing is traced). */
void sgSoundFollowSbox(int slot, vec3 p, float range)
{
    vec3 l = sgSoundListenerSbox(p);
    if (sgSoundAudible_(l, range)) sgSoundPathSbox_(p, range);
    sgSoundFollow(slot, l);
    sg_sound_hidden = 0.0;
    sg_sound_bounce = 0.0;
}
/* and at this volume now (what a game makes of where the listener looks, or of anything else that changes as a line is said) */
void sgSoundFollowSbox(int slot, vec3 p, float range, float volume)
{
    vec3 l = sgSoundListenerSbox(p);
    if (sgSoundAudible_(l, range)) sgSoundPathSbox_(p, range);
    sgSoundFollow(slot, l, volume);
    sg_sound_hidden = 0.0;
    sg_sound_bounce = 0.0;
}
//@ray-end
void sgSoundVoice2D(int slot, int id, float volume, float pitch) { sgSoundInSlot(slot, id, vec3(0.0), volume, pitch, 0.0, true); }
#endif

/* ---------------------------------------------------------------- moving GameObjects */

/* Moves a GameObject to pos/rot (s&box space): through its kinematic body when it has one (it arrives at the next
   physics step), else directly. The kinematic target is the GameObject's transform: the physics command adds the body's
   offset from it itself (EntityToBody in physics_cmd.hlsli, e.g. a capsule centred above the feet), so nothing is
   added here (adding it here as well left the entity one "center" away from where it was sent). */
void sgMoveEntitySbox(uint entity, vec3 pos, vec4 rot)
{
#if defined(SGPU_PHYSICS_GLSL) && !defined(SG_PHYS_NO_BUFFERS)
    uint b = sgEntityBody(entity);
    if (b != SG_NONE) {
        sgSetKinematicTargetSbox(b, pos, rot);
        return;
    }
#endif
    sgSetEntityPosition(entity, pos);
    sgSetEntityRotation(entity, rot);
}

/* ---------------------------------------------------------------- animation */

#ifdef SGPU_SCENE_GLSL
struct SgJointPoseSbox { vec3 t; vec4 r; vec3 s; };
/* The clip of an instance's skeleton whose name hashes to nameHash (FNV-1a 32 of the clip name, e.g. "walk_n"), or
   SG_NONE. Clip names come from the scene's meshes (SG_CLIP_NAME_HASHES, generated with the SG_CLIP_* ids). */
uint sgAnimFindClip(uint slot, uint nameHash)
{
#ifdef SG_CLIP_NAME_HASHES
    const uint h[] = SG_CLIP_NAME_HASHES;
    uint sk = sgSkinOf(slot).skeleton;
    for (uint i = 0u; i < uint(h.length()) && i < sg_skin_clipCount; i++)
        if (h[i] == nameHash && SgClipBuf(sg_skin_clips).d[i].skeleton == sk) return i;
#endif
    return SG_NONE;
}
/* Crossfade to a clip by name hash unless it is already playing (a no-op when the skeleton has no such clip). */
void sgAnimPlayNamed(uint slot, uint nameHash, float speed, bool loop, float fadeSeconds)
{
    uint clip = sgAnimFindClip(slot, nameHash);
    if (clip != SG_NONE && sgAnimClip(slot) != clip) sgAnimPlay(slot, clip, speed, loop, fadeSeconds);
}
/* ---- bones for everyone (docs/animation.md, "Reading bones"): a bone of any skinned entity by name hash (FNV-1a 32
   of the joint name; GPU# writes it for Bones.World(entity, "hand_r")). The joints are the ones the entity's Animate
   committed this frame (Animate runs before every OnUpdate), or the engine's pose pass built at the last render. */
#ifndef SG_BONE_XF
#define SG_BONE_XF
struct SgBoneXf { vec3 position; vec4 rotation; };   /* world, s&box units */
#endif
vec4 _sgMatQuat(mat3 r)
{
    float tr = r[0][0] + r[1][1] + r[2][2];
    vec4 q;
    if (tr > 0.0) { float s = sqrt(tr + 1.0) * 2.0; q = vec4((r[1][2] - r[2][1]) / s, (r[2][0] - r[0][2]) / s, (r[0][1] - r[1][0]) / s, 0.25 * s); }
    else if (r[0][0] > r[1][1] && r[0][0] > r[2][2]) { float s = sqrt(1.0 + r[0][0] - r[1][1] - r[2][2]) * 2.0; q = vec4(0.25 * s, (r[1][0] + r[0][1]) / s, (r[2][0] + r[0][2]) / s, (r[1][2] - r[2][1]) / s); }
    else if (r[1][1] > r[2][2]) { float s = sqrt(1.0 + r[1][1] - r[0][0] - r[2][2]) * 2.0; q = vec4((r[1][0] + r[0][1]) / s, 0.25 * s, (r[2][1] + r[1][2]) / s, (r[2][0] - r[0][2]) / s); }
    else { float s = sqrt(1.0 + r[2][2] - r[0][0] - r[1][1]) * 2.0; q = vec4((r[2][0] + r[0][2]) / s, (r[2][1] + r[1][2]) / s, 0.25 * s, (r[0][1] - r[1][0]) / s); }
    return normalize(q);
}
/* the joint of the skinned instance in slot whose name hashes to nameHash, or SG_NONE */
uint saSlotBone(uint sgSlot_, uint nameHash)
{
    if (sgSlot_ >= sg_skin_capacity) return SG_NONE;
    SgSkin k = sgSkinOf(sgSlot_);
    if ((k.flags & SG_SKIN_SKINNED) == 0u || k.skeleton >= sg_skin_skeletonCount) return SG_NONE;
    uint first = SgSkeletonBuf(sg_skin_skeletons).d[k.skeleton].jointFirst;
    SgJointInfoBuf jb = SgJointInfoBuf(sg_skin_jointInfo);
    for (uint j = 0u; j < k.jointCount; j++) if (jb.d[first + j].nameHash == nameHash) return j;
    return SG_NONE;
}
bool saBoneExists(uint entity, uint nameHash) { return saSlotBone(sgEntitySlot(entity), nameHash) != SG_NONE; }
/* where the bone is in the world: position and rotation (the entity's own transform for an unknown bone) */
SgBoneXf saBoneWorldAt(uint sgSlot_, uint sgJoint_)
{
    if (sgSlot_ >= uint(sg_instances.length())) return SgBoneXf(vec3(0.0), vec4(0.0, 0.0, 0.0, 1.0));
    SgInstance inst = sg_instances[sgSlot_];
    if (sgJoint_ >= sgJointCount(sgSlot_)) return SgBoneXf(sgToSbox(inst.position.xyz), sgQuatToSbox(inst.rotation));
    mat4 m = sgJointModel(sgSlot_, sgJoint_);
    mat3 r = mat3(normalize(m[0].xyz), normalize(m[1].xyz), normalize(m[2].xyz));
    return SgBoneXf(sgToSbox(sgInstancePoint(inst, m[3].xyz)), sgQuatToSbox(sgQuatMul(inst.rotation, _sgMatQuat(r))));
}
SgBoneXf saBoneWorld(uint entity, uint nameHash)
{
    uint slot = sgEntitySlot(entity);
    return saBoneWorldAt(slot, saSlotBone(slot, nameHash));
}
/* how fast the bone moves in the world (inches per second), entity motion included: from the last two Animate
   commits of the entity (zero for an entity no Animate drives) */
vec3 saBoneVelocityAt(uint sgSlot_, uint sgJoint_)
{
    if (sgSlot_ >= sg_skin_capacity || sgJoint_ >= sgJointCount(sgSlot_)) return vec3(0.0);
    return sgDirToSbox(SgBoneMotionBuf(sg_skin_motion).d[sgSkinOf(sgSlot_).palette + sgJoint_].velocity.xyz) / SG_INCH;
}
vec3 saBoneVelocity(uint entity, uint nameHash)
{
    uint slot = sgEntitySlot(entity);
    return saBoneVelocityAt(slot, saSlotBone(slot, nameHash));
}
/* a clip of any skinned entity by name (outside Animate too; Clips.Length / Duration): its looping length (s), or the
   duration with duration = true; 0 for an unknown clip or an entity without a skin. Same lookup as sk.Clip: the
   entity's skeleton or one with the same rig. */
float saClipLengthOf(uint entity, uint nameHash, bool duration)
{
    uint slot = sgEntitySlot(entity);
    if (slot >= sg_skin_capacity) return 0.0;
    SgSkin k = sgSkinOf(slot);
    if ((k.flags & SG_SKIN_SKINNED) == 0u || k.skeleton >= sg_skin_skeletonCount) return 0.0;
    SgSkeletonBuf sb = SgSkeletonBuf(sg_skin_skeletons);
    uint rig = sb.d[k.skeleton].rig;
    SgClipBuf cb = SgClipBuf(sg_skin_clips);
    for (uint c = 0u; c < sg_skin_clipCount; c++) {
        SgClip x = cb.d[c];
        if (x.nameHash != nameHash || x.frameCount == 0u) continue;
        if (x.skeleton != k.skeleton && (x.skeleton >= sg_skin_skeletonCount || sb.d[x.skeleton].rig != rig)) continue;
        if (!duration && (x.flags & 4u) != 0u && x.fps > 0.0) return float(x.frameCount) / x.fps;
        return x.duration;
    }
    return 0.0;
}
/* World position (s&box space) of joint j (SG_JOINT_<mesh>_<joint>) of the skinned instance in slot, in the pose of
   the last render. */
vec3 sgJointPositionSbox(uint sgSlot_, uint sgJoint_)
{
    if (sgSlot_ >= uint(sg_instances.length()) || sgJoint_ >= sgJointCount(sgSlot_)) return vec3(0.0);
    return sgToSbox(sgInstancePoint(sg_instances[sgSlot_], sgJointModel(sgSlot_, sgJoint_)[3].xyz));
}
/* Freezes the skinned instance in slot "to" in the pose the one in "from" showed at the last render (same skeleton):
   copies every joint's local TRS, stops to's playback and releases joints set with sgSetJointModel. A one-off copy:
   the instances move independently afterwards (gibs, statues, a ghost of a player). */
void sgCopyPose(uint sgFrom_, uint sgTo_)
{
    if (sgFrom_ >= sg_skin_capacity || sgTo_ >= sg_skin_capacity) return;
    uint n = min(sgJointCount(sgFrom_), sgJointCount(sgTo_));
    for (uint j = 0u; j < n; j++) {
        SgPose p = sgJointLocal(sgFrom_, j);
        sgSetJointLocal(sgTo_, j, p.t.xyz, p.r, p.s.xyz);
    }
    sgAnimStop(sgTo_);
    sgReleaseJoints(sgTo_);
}
/* Gameplay-driven poses (ragdolls, procedural animation): a joint's model-space transform written from its world
   transform (s&box space: inches, the entity's current transform taken off) or from a model-space one (s&box axes,
   inches, relative to the entity). The pose pass leaves driven joints alone until sgReleaseJoints: drive every joint
   of the skeleton, children don't follow their parents. */
void sgSetJointWorldSbox(uint sgSlot_, uint sgJoint_, vec3 p, vec4 r)
{
    if (sgSlot_ >= uint(sg_instances.length())) return;
    SgInstance inst = sg_instances[sgSlot_];
    vec4 inv = sgQuatConjugate(normalize(inst.rotation));
    vec3 lp = sgQuatRotate(inv, sgFromSbox(p) - inst.position.xyz) / max(inst.scale.xyz, vec3(1e-6));
    vec4 lq = sgQuatMul(inv, normalize(sgQuatFromSbox(r)));
    vec3 x = sgQuatRotate(lq, vec3(1.0, 0.0, 0.0)), y = sgQuatRotate(lq, vec3(0.0, 1.0, 0.0)), z = sgQuatRotate(lq, vec3(0.0, 0.0, 1.0));
    sgSetJointModel(sgSlot_, sgJoint_, mat4(vec4(x, 0.0), vec4(y, 0.0), vec4(z, 0.0), vec4(lp, 1.0)));
}
void sgSetJointModelSbox(uint sgSlot_, uint sgJoint_, vec3 p, vec4 r)
{
    vec3 lp = sgDirFromSbox(p) * SG_INCH;
    vec4 lq = normalize(sgQuatFromSbox(r));
    vec3 x = sgQuatRotate(lq, vec3(1.0, 0.0, 0.0)), y = sgQuatRotate(lq, vec3(0.0, 1.0, 0.0)), z = sgQuatRotate(lq, vec3(0.0, 0.0, 1.0));
    sgSetJointModel(sgSlot_, sgJoint_, mat4(vec4(x, 0.0), vec4(y, 0.0), vec4(z, 0.0), vec4(lp, 1.0)));
}
/* a joint's local TRS in s&box space (parent space; inches, s&box axes): the rest pose, a clip's pose at a time */
SgJointPoseSbox sgJointPoseToSbox(SgPose p) { return SgJointPoseSbox(sgDirToSbox(p.t.xyz) / SG_INCH, sgQuatToSbox(p.r), p.s.xyz); }
SgJointPoseSbox sgJointRestSbox(uint sgSlot_, uint sgJoint_) { return sgJointPoseToSbox(sgJointRest(sgSlot_, sgJoint_)); }
SgJointPoseSbox sgClipSampleSbox(uint sgClip_, uint sgJoint_, float t, bool loop) { return sgJointPoseToSbox(sgClipSample(sgClip_, sgJoint_, t, loop)); }
#endif

/* ---------------------------------------------------------------- render helpers */

/* the scene's sky gradient towards dir (s&box space); black outside render programs */
vec3 sgSkyColorSbox(vec3 dir)
{
#ifdef SG_RENDER_PIXEL
    vec3 rd = normalize(sgDirFromSbox(dir));
    float y = rd.y;
    vec3 col;
    if (y >= 0.0) col = mix(sg_frame.skyHorizon.rgb, sg_frame.skyZenith.rgb, pow(clamp(y, 0.0, 1.0), 0.5));
    else          col = mix(sg_frame.skyHorizon.rgb, sg_frame.skyGround.rgb, clamp(-y * 4.0, 0.0, 1.0));
    col *= sg_frame.skyZenith.w;
    float sd = dot(rd, sg_frame.sunDir.xyz);
    col += sg_frame.sunColor.rgb * 0.02 * pow(max(sd, 0.0), 64.0);
    return col;
#else
    return vec3(0.0);
#endif
}

#endif /* SGPU_GSHARP_GLSL */
