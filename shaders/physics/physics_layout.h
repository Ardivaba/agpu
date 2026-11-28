/*
 * physics_layout.h — GPU physics ABI shared by the C host (src/physics) and the HLSL kernels
 * (shaders/physics/physics*.hlsl[i]). Plain #defines only, so it is valid C and HLSL. The gameplay GLSL include
 * (shaders/physics/sgpu_physics.glsl) mirrors these values; tests/physics checks that they match.
 *
 * Bump SGP_LAYOUT_VERSION whenever anything below changes meaning.
 *
 * Portions of the solver are a port of Box3D (c) 2026 Erin Catto, MIT License (see LICENSE-Box3D.txt).
 */
#ifndef SGPU_PHYSICS_LAYOUT_H
#define SGPU_PHYSICS_LAYOUT_H

#define SGP_LAYOUT_VERSION 1
#define SGP_NONE 0xFFFFFFFFu

/* ------------------------------------------------------------------ body record: 64 floats (16 vec4) */
#define SGP_BODY_FLOATS   64
#define BO_POS            0   /* xyz position of the centre of mass (= body origin; shapes are centred) */
#define BO_TYPE           3   /* SGP_TYPE_* as float */
#define BO_ROT            4   /* quaternion xyzw */
#define BO_VEL            8   /* xyz linear velocity (m/s) */
#define BO_SHAPE          11  /* SGP_SHAPE_* as float */
#define BO_ANGVEL         12  /* xyz angular velocity (rad/s, world) */
#define BO_SLEEP          15  /* steps spent below the sleep velocity; >= sleepSteps = asleep */
#define BO_DIMS           16  /* xyz shape params: sphere (r) capsule (r, half height) box (hx,hy,hz) mesh (mesh id) */
#define BO_FLAGS          19  /* uint bits SGP_BODY_* */
#define BO_DPOS           20  /* xyz substep position delta accumulator (solver internal) */
#define BO_INVMASS        23  /* 1/mass, 0 for static/kinematic */
#define BO_DROT           24  /* substep rotation delta quaternion (solver internal) */
#define BO_INVI           28  /* xyz local inverse inertia (principal axes) */
#define BO_GRAVSCALE      31
#define BO_INVIW0         32  /* xyz world inverse inertia column 0 */
#define BO_LINDAMP        35
#define BO_INVIW1         36  /* xyz column 1 */
#define BO_ANGDAMP        39
#define BO_INVIW2         40  /* xyz column 2 */
#define BO_FRICTION       43
#define BO_FORCE          44  /* xyz force accumulator (N), cleared every step */
#define BO_RESTITUTION    47
#define BO_TORQUE         48  /* xyz torque accumulator (N m), cleared every step */
#define BO_USER           51  /* uint user id (gameplay tag / scene entity id) */
#define BO_KTPOS          52  /* xyz kinematic target position (SGP_BODY_KTARGET) */
#define BO_ENTITY         55  /* uint scene / editor entity id (0 = none, e.g. GPU-spawned bodies) */
#define BO_KTROT          56  /* kinematic target rotation */
#define BO_RAGMASK        56  /* ragdoll parts (BO_GROUP has SGP_GROUP_RAGDOLL; they never have a kinematic target): 2 uints, bit q =
                                 never collides with part q of its own ragdoll (jointed, overlapping in the bind pose, listed) */
#define BO_GEN            60  /* uint generation, incremented on spawn/destroy */
#define BO_MESH           61  /* uint mesh id (shape mesh) */
#define BO_GROUP          62  /* uint collision group: bodies with the same nonzero group never collide */
#define BO_FILTER         63  /* uint category bits (low 16) | collide-mask bits (high 16) */

#define SGP_TYPE_FREE      (-1)
#define SGP_TYPE_STATIC    0
#define SGP_TYPE_KINEMATIC 1
#define SGP_TYPE_DYNAMIC   2

#define SGP_SHAPE_SPHERE  0
#define SGP_SHAPE_CAPSULE 1   /* along local Y */
#define SGP_SHAPE_BOX     2
#define SGP_SHAPE_MESH    3   /* static triangle mesh (BVH), dims.x = mesh id */
#define SGP_SHAPE_VOXEL   4   /* static voxel occupancy grid */
#define SGP_SHAPE_HULL    5   /* convex hull (dynamic ok), dims.x = hull id; body frame = hull principal frame */
#define SGP_SHAPE_COMPOUND 6  /* several child shapes (sphere/capsule/box/hull), dims.x = compound id; principal frame */

/* convex hull limits (hull buffer, binding SGP_B_HULLS) */
#define SGP_HULL_MAX_VERTS   32
#define SGP_HULL_MAX_FACES   64
#define SGP_HULL_MAX_EDGES   96
#define SGP_HULL_MAX_INDICES 256
#define SGP_HULL_MAX_POLY    16   /* vertices per face polygon kept for clipping */
#define SGP_HULL_RECORD_MAX  322  /* float4s per hull record at the limits: 2 + 32 verts + 64 planes + 64 ranges + 64 index + 96 edges */

#define SGP_BODY_HIDDEN   1u  /* renderer hint only */
#define SGP_BODY_KTARGET  2u  /* kinematic target pending: velocity derived this step, snapped + zeroed after */
#define SGP_BODY_NOSLEEP  4u  /* never sleeps */
#define SGP_BODY_BULLET   8u  /* continuous collision vs static geometry (phase 2) */
#define SGP_BODY_LOCK_LX  16u   /* axis locks (world axes, physics space): velocity components forced to 0 */
#define SGP_BODY_LOCK_LY  32u
#define SGP_BODY_LOCK_LZ  64u
#define SGP_BODY_LOCK_AX  128u
#define SGP_BODY_LOCK_AY  256u
#define SGP_BODY_LOCK_AZ  512u
#define SGP_BODY_EXPORT   1024u /* drive a scene instance: transform export with SGP_EXPORT_FLAGGED writes slot = user id */
#define SGP_BODY_RAGDOLL_OWNER 2048u /* set (and EXPORT cleared) on an instance's own body while that instance is a ragdoll:
                                        the ragdoll drives the instance, and its parts never collide with this body */

#define SGP_FILTER_DEFAULT 0xFFFF0001u   /* category 1, collides with everything */

/* ------------------------------------------------------------------ contact data */
#define MANIFOLD_STRIDE 24    /* [0..2] normal A->B (world) [3] point count (-1 unsupported) + 4 x (anchor xyz rel. A, separation, feature id) */
#define CON_STRIDE      96    /* see physics_solver.hlsli; points at 41 + k*12; [89] graph colour */
#define CON_COLOR       89
#define CON_OVF_SKIP    90    /* graph colour overflow: 1 = a body's overflow list was full, the pair sits this step out */
#define WARM_STRIDE     12
#define HASH_STRIDE     16
#define BODY_LIST_CAP   32    /* Jacobi: max contacts per body (adjacency list) */
#define COLOR_SLOTS     16    /* graph-colour Gauss-Seidel: contact colours */
#define JOINT_COLORS    8     /* joint colours (rest go to a serial overflow pass) */
#define JOINT_FLOATS    64
#define SGP_PAIR_SUB    0x80000000u   /* set on the A index of the 2nd mesh manifold of a pair */
#define SGP_SH_BODY_MASK      0x000FFFFFu  /* shape handle: body index */
#define SGP_SH_CHILD_SHIFT    20           /* | child index << 20 (compound children) */
#define SGP_SH_CHILD_MAX_MASK 63u
#define SGP_SH_CHILD          0x04000000u  /* handle refers to a compound child */
#define SGP_COMPOUND_MAX_CHILDREN 64

/* joint record (64 floats) */
#define JO_BODYA    0   /* uint */
#define JO_BODYB    1   /* uint */
#define JO_LOCALA   2   /* xyz anchor in A's local frame */
#define JO_LOCALB   5   /* xyz anchor in B's local frame */
#define JO_FRAMEA   8   /* quat: joint frame in A (x axis = twist axis) */
#define JO_FRAMEB   12  /* quat: joint frame in B */
#define JO_SWING    16  /* swing cone half angle about the frame's Y (rad), 0 = free; with JO_SWINGZ an ellipse */
#define JO_TWISTMIN 17
#define JO_TWISTMAX 18
#define JO_TWISTON  19  /* > 0.5 enables the twist limit */
#define JO_ACTIVE   20  /* > 0.5 active */
#define JO_BREAK    21  /* break when the anchor separation speed exceeds this (m/s); 0 = unbreakable */
#define JO_GENA     22  /* uint generation of A at creation */
#define JO_GENB     23  /* uint generation of B */
#define JO_COLOR    24  /* uint colour (internal) */
#define JO_USER     25  /* uint user id */
#define JO_IMPULSE  26  /* |linear impulse| of the last substep (read by gameplay for damage/sounds) */
#define JO_FLAGS    27  /* uint SGP_JOINT_* */
#define JO_SWINGZ   28  /* swing half angle about the frame's Z (rad); 0 = JO_SWING (a circular cone) */
#define JO_FRICTION 29  /* max friction torque (N m) against any relative rotation; 0 = none */
#define JO_DRIVE_HZ 30  /* angular drive toward JO_TARGET: frequency (Hz), 0 = no drive */
#define JO_DRIVE_ZETA 31 /* damping ratio */
#define JO_DRIVE_MAX 32 /* max drive torque (N m), 0 = unlimited */
#define JO_DRIVE_SCALE 33 /* runtime strength 0..1 (scales the max torque; 0 = off) */
#define JO_TARGET   34  /* quat: target rotation of frame B relative to frame A */
#define JO_ACC_LIN  38  /* xyz accumulated linear impulse of the substep (world; warm start) */
#define JO_ACC_SWING 41 /* accumulated swing impulses: (cone limit, 0) or, SGP_JOINT_HINGE, the two locked axes (Y, Z) */
#define JO_ACC_TWIST 43 /* accumulated twist limit impulses: lower, upper */
#define JO_ACC_FRICTION 45 /* xyz accumulated friction impulse (world) */
#define JO_ACC_DRIVE 48 /* xyz accumulated drive impulse (world) */
#define JO_BIAS_CAP 51  /* rad/s: how fast a violated angular limit is pushed back, growing to JOINT_MAX_BIAS (0 = that) */
#define SGP_JOINT_HINGE 1u     /* the swing is locked (two rows): the joint only turns about its X axis, within the twist limits */
/* SGP_CMD_JOINT_PARAMS arg bits: which groups the command sets */
#define SGP_JOINT_SET_LIMITS 1u /* a = (asfloat flags, swing Z, friction torque, unused), d.y = start bias cap (JO_BIAS_CAP) */
#define SGP_JOINT_SET_DRIVE  2u /* b = (hertz, damping ratio, max torque, unused) */
#define SGP_JOINT_SET_TARGET 4u /* c = target quaternion */
#define SGP_JOINT_SET_SCALE  8u /* d.x = drive strength */

/* ------------------------------------------------------------------ counters (uint, binding SGP_B_COUNTERS) */
#define SGC_PAIRS           0
#define SGC_GRID_OVERFLOW   1
#define SGC_PAIR_OVERFLOW   2
#define SGC_LARGE_COUNT     3
#define SGC_COLOR_OVERFLOW  4
#define SGC_LARGE_OVERFLOW  5
#define SGC_LIST_OVERFLOW   6
#define SGC_CONTACTS        7   /* pairs with >= 1 contact point */
#define SGC_COLOR_COUNT     8   /* 8..23 per-colour counts */
#define SGC_ALIVE           24
#define SGC_AWAKE           25
#define SGC_CMDS            26  /* commands applied by the last step */
#define SGC_CMD_DROPPED     27  /* commands dropped (queue full), cumulative */
#define SGC_QUERIES         28  /* queries executed by the last query pass */
#define SGC_JOINTS          29  /* active joints after the last colouring */
#define SGC_JOINT_OVERFLOW  30  /* joints in the serial overflow pass */
#define SGC_GRID_ENTRIES    31
#define SGC_JOINT_COLOR     32  /* 32..39 per joint-colour counts */
#define SGC_HWM             40  /* body slot high-water mark (bodies [0, HWM) may be alive; the ragdoll pool: SGC_RAG_HWM) */
#define SGC_STEP            41  /* steps simulated */
#define SGC_JOINT_DIRTY     42  /* nonzero: joints changed, recolour */
#define SGC_JOINT_HWM       43  /* joint slot high-water mark */
#define SGC_FREE_TOP        44  /* free-list stack size */
#define SGC_SPAWN_FAILED    45  /* cumulative */
#define SGC_QUERY_DROPPED   46  /* cumulative */
#define SGC_WAKES           47  /* region wakes queued this step */
#define SGC_ALLOC_LIMIT     48  /* nonzero: allocated spawns take slots below this - 1 (the ragdoll pool lives above) */
#define SGC_JOINT_LIMIT     49  /* nonzero: allocated joints take slots below this - 1 */
#define SGC_BUMP            50  /* with SGC_ALLOC_LIMIT: next never-used body slot below the pool */
#define SGC_JOINT_BUMP      51  /* with SGC_JOINT_LIMIT: next never-used joint slot */
#define SGC_RAG_FREE_TOP    52  /* ragdoll pool: free block stack size (stack at SCR_FREE + max_bodies) */
#define SGC_RAG_FAILED      53  /* ragdoll starts refused (no free block / command queue full), cumulative */
#define SGC_RAG_ACTIVE      54  /* active ragdolls */
#define SGC_RAG_HWM         55  /* ragdoll pool high-water mark: pool slots [ALLOC_LIMIT - 1, + RAG_HWM) may be alive. Kept
                                   out of SGC_HWM so a ragdoll doesn't lift every per-body pass for the rest of the session;
                                   CmdFinish shrinks it to the highest block in use. Per-body passes run HWM + RAG_HWM threads
                                   (physics_common.hlsli BodyAt) */
#define SGC_EV_ADDR_LO      56  /* contact events buffer device address (EventClear writes it; 0 = events off) */
#define SGC_EV_ADDR_HI      57
#define SGC_COLOR_LATE      58  /* graph colour: pairs the Jones-Plassmann rounds left (speculative round + overflow) */
#define SGC_COLOR_LIMIT     59  /* graph colour: the colour limit this step used (last = overflow colour) */
#define SGC_RAG_BLOCKS      60  /* ragdoll pool: blocks (0 = no pool) */
#define SGC_RAG_BLOCK_SIZE  61  /* ragdoll pool: body slots per block */
#define SGC_COUNT           64
/* entity id -> body map, appended to the counters buffer: [SGP_EMAP] = capacity (pow2 pairs), pairs (entity, body)
   from SGP_EMAP_PAIRS; entity 0 = empty. Built by the host on upload (scene / editor bodies). */
#define SGP_EMAP            64
#define SGP_EMAP_PAIRS      68

/* ------------------------------------------------------------------ contact events (sg_physics_set_contact_events)
 * One uint buffer, bound at SGP_B_EXPORT for the event kernels (EventClear, EventContacts, EventStops) and read by
 * gameplay through its device address (counters SGC_EV_ADDR_*). After each step it holds the step's touching body
 * pairs (one record per body pair, deduplicated over sub-manifolds), which of them started touching in this step, the
 * pairs that stopped, and a contact list per body. Start/stop compares with the previous step's pair table (two
 * tables, ping-pong by step parity). Pairs whose bodies both rest (static or asleep: the broadphase skips them) are
 * carried over, so sleeping stacks don't stop and start again. Body slots >= 65535 are not tracked.
 *   [0, SGP_EV_HEADER)   header EVH_*
 *   [EVH_O_TABLE]        2 x EVH_TABLE_CAP slots of SGP_EV_SLOT_WORDS (key = lo << 16 | hi, empty = ~0u)
 *   [EVH_O_CONTACTS]     EVH_CONTACT_CAP records of SGP_EV_CONTACT_WORDS
 *   [EVH_O_STOPS]        EVH_STOP_CAP records of SGP_EV_STOP_WORDS
 *   [EVH_O_HEADS]        EVH_BODY_CAP list heads (the body's first contact record, SGP_NONE = none) */
#define EVH_CONTACTS     0    /* touching body pairs this step (records written: min(count, cap)) */
#define EVH_STOPS        1    /* pairs that stopped touching this step */
#define EVH_OVERFLOW     2    /* cumulative: pairs that got no table slot, record or stop record */
#define EVH_STEP         3    /* steps recorded with events on */
#define EVH_CONTACT_CAP  4
#define EVH_STOP_CAP     5
#define EVH_TABLE_CAP    6    /* power of two */
#define EVH_BODY_CAP     7
#define EVH_O_TABLE      8    /* word offsets */
#define EVH_O_CONTACTS   9
#define EVH_O_STOPS      10
#define EVH_O_HEADS      11
#define EVH_STARTS       12   /* records flagged started this step */
#define SGP_EV_HEADER    16
#define SGP_EV_SLOT_WORDS    12   /* key, gens (lo << 16 | hi, low 16 bits each), entity lo, entity hi, point xyz, normal xyz, 2 pad */
#define SGP_EV_CONTACT_WORDS 16   /* body lo, body hi, entity lo, entity hi, point xyz (m), normal xyz (unit, lo -> hi),
                                     speed (approach speed along the normal at the step start, m/s, >= 0), impulse (the
                                     normal impulse the step applied, N s: normal mass x velocity change, summed over the points), flags (SGP_EV_STARTED), next lo, next hi, pad */
#define SGP_EV_STOP_WORDS    4    /* body lo, body hi, entity lo, entity hi */
#define SGP_EV_STARTED   1u
#define SGP_EV_PROBES    32

/* ------------------------------------------------------------------ indirect dispatch args (uint4 slots) */
#define SGA_PAIRS        0
#define SGA_CMDS         1
#define SGA_QUERIES      2   /* one workgroup per query */
#define SGA_JOINTS       3   /* over joint HWM */
#define SGA_BODIES       4   /* over body HWM */
#define SGA_RECOLOR_B    5   /* joint recolour: bodies, or 0 when clean */
#define SGA_RECOLOR_J    6   /* joint recolour: joints, or 0 when clean */
#define SGA_JOINT_OVF    7   /* 1 group if overflow joints exist */
#define SGA_COLOR        8   /* 8..23 contact colours */
#define SGA_JOINT_COLOR  24  /* 24..31 joint colours */
#define SGA_OVF_BODIES   32  /* graph colour: bodies while the overflow colour has contacts, else 0 */
#define SGA_COUNT        33

/* ------------------------------------------------------------------ scratch buffer (uint) */
#define SCR_BLOCKSUMS    0      /* scan block sums (<= 1024 blocks of 1024) */
#define SCR_LARGE        1024   /* large-body list (SGP_LARGE_CAP) */
#define SGP_LARGE_CAP    256
#define SCR_WAKE         1280   /* region-wake command indices this step (SGP_WAKE_CAP), count in SGC_WAKES */
#define SGP_WAKE_CAP     16
#define SCR_FREE         1296   /* free-slot stack (max_bodies entries), top in SGC_FREE_TOP */

#define SGP_LARGE_CELLS  64     /* bodies overlapping more hash-grid cells go to the brute-force large list */
#define SGP_SCAN_BLOCK   1024

/* ------------------------------------------------------------------ command queue (binding SGP_B_CMDS)
 * uint4 header (count, capacity, dropped, unused) followed by capacity commands of 6 x uint4 (96 bytes):
 *   head = (opcode, body, arg, user)  a b c d e = float4 payload (see README.md "Commands") */
#define SGP_CMD_WORDS4   6
#define SGP_CMD_NOP              0
#define SGP_CMD_SPAWN            1   /* body = slot or SGP_NONE (allocate); arg = type | shape<<4 | flags<<8 | group<<16 */
#define SGP_CMD_DESTROY          2
#define SGP_CMD_SET_TRANSFORM    3   /* a = position, b = rotation */
#define SGP_CMD_SET_VELOCITY     4   /* a = linear, b = angular */
#define SGP_CMD_APPLY_IMPULSE    5   /* a = impulse (N s), b.xyz = world point, b.w > 0.5 = at centre of mass */
#define SGP_CMD_APPLY_FORCE      6   /* a = force (N), b = point as above; acts for the next step */
#define SGP_CMD_SET_KINEMATIC    7   /* a = target position, b = target rotation (reached at the end of the step) */
#define SGP_CMD_CREATE_JOINT     8   /* body = joint slot or SGP_NONE; see README */
#define SGP_CMD_DESTROY_JOINT    9   /* body = joint slot */
#define SGP_CMD_SET_MATERIAL     10  /* a = (friction, restitution, gravity scale, linear damping), b.x = angular damping */
#define SGP_CMD_WAKE             11  /* body, or SGP_NONE = every body with position in [a.xyz, b.xyz] */
#define SGP_CMD_SET_TYPE         12  /* arg = SGP_TYPE_*; a.x = density for dynamic (0 = keep mass) */
#define SGP_CMD_SET_FILTER       13  /* arg = group, a.x = asfloat(filter) */
#define SGP_CMD_APPLY_TORQUE     14  /* a = torque (N m) for the next step */
#define SGP_CMD_APPLY_ANG_IMPULSE 15 /* a = angular impulse (N m s) */
#define SGP_CMD_SET_FLAGS        16  /* arg = flags to set, a.x = asfloat(flags to clear) */
#define SGP_CMD_RAGDOLL          17  /* body = scene instance slot, arg = SGP_RAGDOLL_*; a = impulse (a.w > 0.5: present),
                                        b = world point (b.w > 0.5: present), c.x = fade seconds (stop) / weight (blend).
                                        Consumed by the ragdoll kernels; CmdApply ignores it. */
#define SGP_CMD_JOINT_PARAMS     18  /* body = joint slot, arg = SGP_JOINT_SET_* bits; applied after the joints are created */
#define SGP_RAGDOLL_START  1u
#define SGP_RAGDOLL_STOP   2u
#define SGP_RAGDOLL_BLEND  3u
#define SGP_DESTROY_KEEP_SLOT 1u /* SGP_CMD_DESTROY arg: the slot is not returned to the free stack (ragdoll pool) */

/* ragdoll part collision group (BO_GROUP): RAGDOLL | SELF? | id << 14 | part << 7 | parent part (127 = none). Parts of
   one ragdoll never collide unless SELF is set; with SELF, the pairs in the parts' BO_RAGMASK still do not. */
#define SGP_GROUP_RAGDOLL  0x80000000u
#define SGP_GROUP_SELF     0x40000000u
#define SGP_GROUP_ID_MASK  0x3FFFC000u

/* ragdoll buffers (device addresses; src/physics/physics_ragdoll.c). Slot buffer, uint4 units: header, then
   RGS_WORDS4 per scene instance slot, then tracking (RGT_WORDS4 per slot x block size). */
#define RGH_ADDR0     0   /* (instances lo, hi, skins lo, hi) */
#define RGH_ADDR1     1   /* (joints lo, hi, pose lo, hi) */
#define RGH_ADDR2     2   /* (skeletons lo, hi, jointInfo lo, hi) */
#define RGH_INFO      3   /* (slot capacity, scene instance capacity, skeleton count, asfloat frame time) */
#define RGH_POOL      4   /* (body base, joint base, block size, block count) */
#define RGH_ADDR3     5   /* (ragdollPose lo, hi, animTarget lo, hi): animation as code (SG_SKIN_CODE); 0 = none */
#define RGH_ADDR4     6   /* (motion lo, hi, 0, 0): SgBoneMotion per palette entry (velocity.w = ragdoll weight,
                             position.w = drive strength); 0 = none */
#define RGH_WORDS4    8
#define RGS_WORDS4    6   /* (desc, block, state, 0) (reqStart, reqStop, reqBlend, reqImpulse) (impulse) (point, has)
                             (weight, fade rate, req fade, req weight) (follow offset) */
#define RGS_ACTIVE    1u
#define RGS_FADING    2u
#define RGT_WORDS4    4   /* tracking per slot part: (world position, tick time) (velocity, 0) (rotation) (angular velocity, 0) */
/* asset buffer, uint4 units: [0] (desc count, part base, joint base, map base); desc d at 1 + 2d:
   (part first, part count, joint first, joint count) (map first (uint words from map base * 4), map count, flags, skeleton);
   part = RGP_WORDS4 x uint4: (joint, parent part, shape, mass) (dims, friction) (joint->body position, linear damping)
   (joint->body rotation) (angular damping, restitution, gravity scale, flags) (no-collide mask lo, hi, inertia scale, 0);
   joint = RGJ_WORDS4 x uint4: (part a, part b, mode, swing) (anchor in a, twist min) (anchor in b, twist max) (frame a) (frame b)
   (SGP_JOINT_* flags, swing Z, friction torque, drive strength) (drive hertz, damping ratio, max torque, 0) (drive target) */
#define RGP_WORDS4    6
#define RGJ_WORDS4    8
#define RG_LOCAL_KICK 12.0 /* m/s: the most a hit's impulse changes the velocity of the part it lands on; the rest of the
                              impulse goes to the whole body by mass (a 137 N s hit on a 2 kg forearm is not 68 m/s) */
#define RG_MAX_PARTS 32    /* parts of a ragdoll whose start pose is projected onto the joint limits (RgSpawn) */
#define RG_SETTLE_BIAS 0.0 /* rad/s: > 0 = a starting ragdoll pushes violated limits back this slowly at first (x1.15 a substep); off: the start pose is projected onto the limits instead (RgSpawn), and a hard hit in the first ticks needs the full rate */
#define RG_MAX_ANGULAR 36.0 /* rad/s: ragdoll parts never spin faster (a limb at more than six turns a second is a solver error; docs/ragdolls.md: under 40) */
#define RGP_FIXED_SIZE 1u  /* part flag: hull / compound dims hold an id and do not scale */
#define RGD_SELF      1u   /* desc flag: self collision */

/* ------------------------------------------------------------------ queries (binding SGP_B_QUERIES)
 * uint4 header (count, capacity, dropped, unused) + capacity requests of 4 x uint4:
 *   head = (type, ignore body or SGP_NONE, category mask (0 = all), user)  a b c = float4 payload
 * results (binding SGP_B_QUERY_RESULTS): capacity records of 5 x uint4:
 *   head = (hit or overlap count, body, body user id, feature/triangle)  a = (point.xyz, fraction)
 *   b = (normal.xyz, distance)  c, d = up to 8 overlapping body ids (SGP_NONE padded) */
#define SGP_QUERY_WORDS4   4
#define SGP_RESULT_WORDS4  5
#define SGP_QUERY_RAYCAST        1   /* a = origin, max distance; b = direction */
#define SGP_QUERY_SPHERE_OVERLAP 2   /* a = centre, radius */
#define SGP_QUERY_BOX_OVERLAP    3   /* a = centre; b = half extents; c = rotation */
#define SGP_QUERY_SPHERE_CAST    4   /* a = origin, max distance; b = direction, radius */
#define SGP_QUERY_THREADS        128

/* ------------------------------------------------------------------ transform export formats */
#define SGP_EXPORT_POS_QUAT  0   /* words 0..2 position, 4..7 rotation (word 3 untouched): matches SgInstance */
#define SGP_EXPORT_MAT3X4    1   /* 3 row vec4s: [R*S | t] */
#define SGP_EXPORT_MAT4      2   /* column-major 4x4 */
#define SGP_EXPORT_SCALE     0x100u  /* flag: apply shape scale (sphere r, box h, capsule (r, hh+r, r)) */
#define SGP_EXPORT_BY_USER   0x200u  /* flag: destination index = body user id (skip SGP_NONE) */
#define SGP_EXPORT_SKIP_DEAD 0x400u  /* flag: leave destinations of free bodies untouched */
#define SGP_EXPORT_FLAGGED   0x800u  /* flag: only bodies with SGP_BODY_EXPORT (implies BY_USER); POS_QUAT then also writes
                                        word 3 = body index + 1 (SgInstance.position.w, sgSceneBody), 0 once destroyed */
#define SGP_EXPORT_ID_ONLY   0x1000u /* flag (with FLAGGED): write only word 3 (edit mode: transforms belong to the editor) */

/* ------------------------------------------------------------------ bindings (set 0, push descriptors) */
#define SGP_B_PARAMS        0   /* uniform */
#define SGP_B_BODIES        1
#define SGP_B_AABBS         2
#define SGP_B_GRID_COUNT    3
#define SGP_B_GRID_START    4
#define SGP_B_GRID_ENTRIES  5
#define SGP_B_PAIRS         6
#define SGP_B_COUNTERS      7
#define SGP_B_MANIFOLDS     8
#define SGP_B_CONSTRAINTS   9
#define SGP_B_COLOR_LIST    10
#define SGP_B_CONTRIB       11
#define SGP_B_BODY_MASK     12
#define SGP_B_HASH_KEYS     13
#define SGP_B_HASH_DATA     14
#define SGP_B_BODY_LIST     15
#define SGP_B_MESH_TRIS     16
#define SGP_B_MESH_NODES    17
#define SGP_B_MESH_INFO     18
#define SGP_B_JOINTS        19
#define SGP_B_JOINT_LISTS   20
#define SGP_B_CMDS          21
#define SGP_B_CMD_RESULTS   22
#define SGP_B_QUERIES       23
#define SGP_B_QUERY_RESULTS 24
#define SGP_B_SCRATCH       25
#define SGP_B_ARGS          26
#define SGP_B_EXPORT        27
#define SGP_B_VOXELS        28
#define SGP_B_BODY_EXTRA    29  /* 2 float4 per body: (entity->body offset position, broadphase mode), offset rotation */
#define SGP_B_HULLS         30  /* float4: [id] = uint4(base, verts, faces, edges); records at base (see physics_hull.hlsli) */
#define SGP_B_ISLANDS       31  /* uint [0, maxBodies) union-find parent, [maxBodies, 2 maxBodies) island min sleep counter */
#define SGP_B_COUNT         32

#endif
