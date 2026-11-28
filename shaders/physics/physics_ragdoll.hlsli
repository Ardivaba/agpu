/*
 * physics_ragdoll.hlsli — ragdolls of skinned scene instances, all on the GPU.
 *
 * The ragdoll buffers and the scene's skinning buffers are reached through buffer device addresses (the 32 push
 * descriptors are taken): Push.u = (slot buffer lo, hi, asset buffer lo, hi); the slot buffer header holds the
 * scene addresses (instances, skins, joints, pose, skeletons, jointInfo), rewritten by the host every tick/frame.
 * Layouts: physics_layout.h (RGH_*, RGS_*, RGP_*, RGJ_*) and src/physics/physics_ragdoll.c.
 *
 * Per tick, between CmdPrep and CmdApply:
 *   RagdollTrack     instances that could ragdoll: world position of every part (current GPU instance transform x
 *                    last rendered pose) and a smoothed velocity, on the tick clock (spawn velocities)
 *   RagdollCommands  SGP_CMD_RAGDOLL requests in the command queue → per-slot request words
 *   RagdollTick ×2   phase 0: blend / stop / fade / despawn (bodies destroyed in place, pool block pushed, the
 *                    instance's own body exports again)
 *                    phase 1: start → pops a pool block and appends spawn + filter + material + joint (+ impulse)
 *                    commands for that block's fixed slots, so the same step simulates the new ragdoll; the instance's
 *                    own body (character capsule) becomes RAGDOLL_OWNER: no export, no collision with the ragdoll
 * Per frame (before the scene renders):
 *   RagdollExport    active ragdolls: instance position follows the root body; joints[] (model space) =
 *                    blend(parent final × local pose, body × part offset, weight) for mapped joints, parent final ×
 *                    local pose for the others; the scene's pose pass leaves EXTERNAL instances alone.
 */
#ifndef SGPU_PHYSICS_RAGDOLL_HLSLI
#define SGPU_PHYSICS_RAGDOLL_HLSLI

#include "physics_cmd.hlsli"

#define RG_SKIN_SKINNED  1u
#define RG_SKIN_EXTERNAL 2u
#define RG_SKIN_RAGDOLL  8u
#define RG_SKIN_CODE    16u   /* an Animate function owns joints[] / pose[]: the export writes sg_skin_ragdollPose */
#define RG_MAX_JOINTS    256u

uint64_t RgAddr( uint lo, uint hi ) { return (uint64_t)lo | ( (uint64_t)hi << 32 ); }
uint4  RgLd( uint64_t base, uint i ) { return vk::RawBufferLoad<uint4>( base + (uint64_t)i * 16u, 16 ); }
float4 RgLdF( uint64_t base, uint i ) { return asfloat( vk::RawBufferLoad<uint4>( base + (uint64_t)i * 16u, 16 ) ); }
void   RgSt( uint64_t base, uint i, uint4 v ) { vk::RawBufferStore<uint4>( base + (uint64_t)i * 16u, v, 16 ); }
void   RgStF( uint64_t base, uint i, float4 v ) { vk::RawBufferStore<uint4>( base + (uint64_t)i * 16u, asuint( v ), 16 ); }
uint   RgLdU( uint64_t base, uint w ) { return vk::RawBufferLoad<uint>( base + (uint64_t)w * 4u, 4 ); }
void   RgStU( uint64_t base, uint w, uint v ) { vk::RawBufferStore<uint>( base + (uint64_t)w * 4u, v, 4 ); }

struct RgHdr
{
    uint64_t slots, asset, inst, skins, joints, pose, skels, jinfo, rpose, atarget, motion;
    uint slotCap, instCap, skelCount;
    float time;
    uint bodyBase, jointBase, blockSize, blockCount;
};

RgHdr RgHeader()
{
    RgHdr h;
    h.slots = RgAddr( Push.u.x, Push.u.y );
    h.asset = RgAddr( Push.u.z, Push.u.w );
    uint4 a0 = RgLd( h.slots, RGH_ADDR0 ), a1 = RgLd( h.slots, RGH_ADDR1 ), a2 = RgLd( h.slots, RGH_ADDR2 );
    uint4 inf = RgLd( h.slots, RGH_INFO ), pool = RgLd( h.slots, RGH_POOL );
    uint4 a3 = RgLd( h.slots, RGH_ADDR3 ), a4 = RgLd( h.slots, RGH_ADDR4 );
    h.rpose = RgAddr( a3.x, a3.y );
    h.atarget = RgAddr( a3.z, a3.w );
    h.motion = RgAddr( a4.x, a4.y );
    h.inst = RgAddr( a0.x, a0.y );
    h.skins = RgAddr( a0.z, a0.w );
    h.joints = RgAddr( a1.x, a1.y );
    h.pose = RgAddr( a1.z, a1.w );
    h.skels = RgAddr( a2.x, a2.y );
    h.jinfo = RgAddr( a2.z, a2.w );
    h.slotCap = inf.x;
    h.instCap = inf.y;
    h.skelCount = inf.z;
    h.time = asfloat( inf.w );
    h.bodyBase = pool.x;
    h.jointBase = pool.y;
    h.blockSize = pool.z;
    h.blockCount = pool.w;
    return h;
}

/* slot record: RGS_WORDS4 state words, then RGT_WORDS4 tracking words per part (block size parts) */
uint RgSlotRec( RgHdr h, uint slot ) { return RGH_WORDS4 + slot * ( RGS_WORDS4 + RGT_WORDS4 * h.blockSize ); }
uint RgTrackRec( RgHdr h, uint slot, uint part ) { return RgSlotRec( h, slot ) + RGS_WORDS4 + part * RGT_WORDS4; }

/* ------------------------------------------------------------------ transforms */
struct RgM
{
    float4 c0, c1, c2, c3;   /* column-major like GLSL mat4 */
};

RgM RgLoadM( uint64_t base, uint index )
{
    RgM m;
    m.c0 = RgLdF( base, index * 4u );
    m.c1 = RgLdF( base, index * 4u + 1u );
    m.c2 = RgLdF( base, index * 4u + 2u );
    m.c3 = RgLdF( base, index * 4u + 3u );
    return m;
}

void RgStoreM( uint64_t base, uint index, RgM m )
{
    RgStF( base, index * 4u, m.c0 );
    RgStF( base, index * 4u + 1u, m.c1 );
    RgStF( base, index * 4u + 2u, m.c2 );
    RgStF( base, index * 4u + 3u, m.c3 );
}

float4 RgMulV( RgM m, float4 v ) { return m.c0 * v.x + m.c1 * v.y + m.c2 * v.z + m.c3 * v.w; }

RgM RgMul( RgM a, RgM b )
{
    RgM r;
    r.c0 = RgMulV( a, b.c0 );
    r.c1 = RgMulV( a, b.c1 );
    r.c2 = RgMulV( a, b.c2 );
    r.c3 = RgMulV( a, b.c3 );
    return r;
}

RgM RgTRS( float3 t, float4 q, float3 s )
{
    RgM m;
    m.c0 = float4( B3RotateVector( q, float3( 1.0, 0.0, 0.0 ) ) * s.x, 0.0 );
    m.c1 = float4( B3RotateVector( q, float3( 0.0, 1.0, 0.0 ) ) * s.y, 0.0 );
    m.c2 = float4( B3RotateVector( q, float3( 0.0, 0.0, 1.0 ) ) * s.z, 0.0 );
    m.c3 = float4( t, 1.0 );
    return m;
}

/* rotation of orthonormal columns x, y, z */
float4 RgQuatFromCols( float3 x, float3 y, float3 z )
{
    float tr = x.x + y.y + z.z;
    float4 q;
    if ( tr > 0.0 )
    {
        float s = sqrt( tr + 1.0 ) * 2.0;
        q = float4( ( y.z - z.y ) / s, ( z.x - x.z ) / s, ( x.y - y.x ) / s, 0.25 * s );
    }
    else if ( x.x > y.y && x.x > z.z )
    {
        float s = sqrt( 1.0 + x.x - y.y - z.z ) * 2.0;
        q = float4( 0.25 * s, ( y.x + x.y ) / s, ( z.x + x.z ) / s, ( y.z - z.y ) / s );
    }
    else if ( y.y > z.z )
    {
        float s = sqrt( 1.0 + y.y - x.x - z.z ) * 2.0;
        q = float4( ( y.x + x.y ) / s, 0.25 * s, ( z.y + y.z ) / s, ( z.x - x.z ) / s );
    }
    else
    {
        float s = sqrt( 1.0 + z.z - x.x - y.y ) * 2.0;
        q = float4( ( z.x + x.z ) / s, ( z.y + y.z ) / s, 0.25 * s, ( x.y - y.x ) / s );
    }
    return B3NormalizeQuat( q );
}

/* rigid part of a matrix: translation, rotation, column scales */
void RgDecompose( RgM m, out float3 t, out float4 q, out float3 s )
{
    t = m.c3.xyz;
    s = float3( length( m.c0.xyz ), length( m.c1.xyz ), length( m.c2.xyz ) );
    float3 x = m.c0.xyz / max( s.x, 1e-12 ), y = m.c1.xyz / max( s.y, 1e-12 ), z = m.c2.xyz / max( s.z, 1e-12 );
    q = RgQuatFromCols( x, y, z );
}

float4 RgConj( float4 q ) { return float4( -q.xyz, q.w ); }

/* how far a shape reaches below its centre (sphere / capsule radius, smallest box half extent; hull / compound:
   inner radius when known) */
float RgShapeRadius( uint shape, float3 dims )
{
    if ( shape == SGP_SHAPE_SPHERE || shape == SGP_SHAPE_CAPSULE )
        return dims.x;
    if ( shape == SGP_SHAPE_BOX )
        return min( dims.x, min( dims.y, dims.z ) );
    return 0.0;
}

struct RgInst
{
    float3 pos;
    float4 rot;
    float  scale;   /* uniform (mean of xyz) */
};

RgInst RgLoadInst( RgHdr h, uint slot )
{
    RgInst i;
    float4 p = RgLdF( h.inst, slot * 4u );
    float4 r = RgLdF( h.inst, slot * 4u + 1u );
    float4 s = RgLdF( h.inst, slot * 4u + 2u );
    i.pos = p.xyz;
    i.rot = dot( r, r ) > 1e-12 ? B3NormalizeQuat( r ) : float4( 0.0, 0.0, 0.0, 1.0 );
    float sc = ( abs( s.x ) + abs( s.y ) + abs( s.z ) ) / 3.0;
    i.scale = sc > 1e-6 ? sc : 1.0;
    return i;
}

/* world transform of a part's body from the model-space joint matrix of the current pose */
void RgPartWorld( RgInst inst, RgM jm, float4 lp, float4 lq, out float3 bp, out float4 bq )
{
    float3 jt, js;
    float4 jq;
    RgDecompose( jm, jt, jq, js );
    float4 wq = B3MulQuat( inst.rot, jq );
    float3 wt = inst.pos + B3RotateVector( inst.rot, jt * inst.scale );
    bp = wt + B3RotateVector( wq, lp.xyz * inst.scale );
    bq = B3NormalizeQuat( B3MulQuat( wq, lq ) );
}

/* the instance's own physics body (SgInstance.position.w = body + 1, written by the scene body export), or SGP_NONE */
uint RgOwnerBody( RgHdr h, uint slot )
{
    uint w = RgLd( h.inst, slot * 4u ).w;
    if ( w == 0u || w > MaxBodies )
        return SGP_NONE;
    uint b = w - 1u;
    return IsAlive( b ) && BodyU( b, BO_USER ) == slot ? b : SGP_NONE;
}

void RgSetSkinFlags( RgHdr h, uint slot, uint set, uint clear )
{
    uint w = slot * 4u + 3u;
    RgStU( h.skins, w, ( RgLdU( h.skins, w ) | set ) & ~clear );
}

/* ------------------------------------------------------------------ command writing */
void RgCmd( uint k, uint4 head, float4 a, float4 b, float4 c, float4 d, float4 e )
{
    if ( k >= CmdCap )
        return;
    uint o = 1 + k * SGP_CMD_WORDS4;
    Cmds[o] = head;
    Cmds[o + 1] = asuint( a );
    Cmds[o + 2] = asuint( b );
    Cmds[o + 3] = asuint( c );
    Cmds[o + 4] = asuint( d );
    Cmds[o + 5] = asuint( e );
}

/* n consecutive queue entries, all or nothing: on overflow the entries that fit become NOPs */
bool RgReserve( uint n, out uint first )
{
    InterlockedAdd( Cmds[0].x, n, first );
    if ( first + n <= CmdCap )
        return true;
    float4 z = float4( 0.0, 0.0, 0.0, 0.0 );
    for ( uint k = first; k < min( first + n, CmdCap ); ++k )
        RgCmd( k, uint4( SGP_CMD_NOP, SGP_NONE, 0u, 0u ), z, z, z, z, z );
    InterlockedAdd( Cmds[0].z, n );
    return false;
}

/* ------------------------------------------------------------------ kernels */

/* one thread per queued command: ragdoll requests → the slot's request words (plain stores, last writer wins) */
[numthreads( 64, 1, 1 )]
void RagdollCommands( uint3 id : SV_DispatchThreadID )
{
    uint k = id.x;
    if ( k >= CmdCount() )
        return;
    uint4 hd = CmdHead( k );
    if ( hd.x != SGP_CMD_RAGDOLL )
        return;
    RgHdr h = RgHeader();
    uint slot = hd.y;
    if ( slot >= h.slotCap )
        return;
    uint rb = RgSlotRec( h, slot );
    if ( RgLd( h.slots, rb ).x == SGP_NONE )
        return;   /* this instance has no ragdoll */
    float4 a = CmdVec( k, 0 );
    float4 b = CmdVec( k, 1 );
    float4 c = CmdVec( k, 2 );
    uint w = ( rb + 1u ) * 4u;   /* request words */
    if ( hd.z == SGP_RAGDOLL_START )
    {
        RgStU( h.slots, w, 1u );
        if ( a.w > 0.5 )
        {
            RgStF( h.slots, rb + 2u, a );
            RgStF( h.slots, rb + 3u, b );
            RgStU( h.slots, w + 3u, 1u );
        }
    }
    else if ( hd.z == SGP_RAGDOLL_STOP )
    {
        RgStU( h.slots, w + 1u, 1u );
        RgStU( h.slots, ( rb + 4u ) * 4u + 2u, asuint( max( c.x, 0.0 ) ) );
    }
    else if ( hd.z == SGP_RAGDOLL_BLEND )
    {
        RgStU( h.slots, w + 2u, 1u );
        RgStU( h.slots, ( rb + 4u ) * 4u + 3u, asuint( saturate( c.x ) ) );
    }
}

void RgDespawn( RgHdr h, uint slot, uint rb, uint4 s0 )
{
    uint4 d0 = RgLd( h.asset, 1u + s0.x * 2u );
    uint np = min( d0.y, h.blockSize ), nj = min( d0.w, h.blockSize );
    uint owner = RgOwnerBody( h, slot );
    uint first;
    if ( !RgReserve( np + nj + 1u, first ) )
    {
        RgStU( h.slots, ( rb + 1u ) * 4u + 1u, 1u );   /* queue full: retry next tick */
        RgStU( h.slots, ( rb + 4u ) * 4u + 2u, 0u );
        return;
    }
    uint body0 = h.bodyBase + s0.y * h.blockSize, joint0 = h.jointBase + s0.y * h.blockSize;
    float4 z = float4( 0.0, 0.0, 0.0, 0.0 );
    for ( uint j = 0; j < nj; ++j )
        RgCmd( first + j, uint4( SGP_CMD_DESTROY_JOINT, joint0 + j, 0u, slot ), z, z, z, z, z );
    for ( uint p = 0; p < np; ++p )
        RgCmd( first + nj + p, uint4( SGP_CMD_DESTROY, body0 + p, SGP_DESTROY_KEEP_SLOT, slot ), z, z, z, z, z );
    /* the instance's own body drives the instance again */
    RgCmd( first + nj + np, owner != SGP_NONE ? uint4( SGP_CMD_SET_FLAGS, owner, SGP_BODY_EXPORT, slot ) : uint4( SGP_CMD_NOP, SGP_NONE, 0u, 0u ),
           float4( asfloat( SGP_BODY_RAGDOLL_OWNER ), 0.0, 0.0, 0.0 ), z, z, z, z );
    uint top;
    InterlockedAdd( BpCounters[SGC_RAG_FREE_TOP], 1u, top );
    if ( top < h.blockCount )
        Scratch[SCR_FREE + MaxBodies + top] = s0.y;
    InterlockedAdd( BpCounters[SGC_RAG_ACTIVE], 0xFFFFFFFFu );
    RgSt( h.slots, rb, uint4( s0.x, SGP_NONE, 0u, 0u ) );
    RgSetSkinFlags( h, slot, 0u, RG_SKIN_EXTERNAL | RG_SKIN_RAGDOLL );
}

bool RgSpawn( RgHdr h, uint slot, uint rb, uint desc, bool hasImp, float4 imp, float4 pt, float weight )
{
    if ( slot >= h.instCap )
        return false;
    uint4 sk = RgLd( h.skins, slot );   /* skeleton, palette, joint count, flags */
    uint4 d0 = RgLd( h.asset, 1u + desc * 2u ), d1 = RgLd( h.asset, 2u + desc * 2u );
    if ( ( sk.w & RG_SKIN_SKINNED ) == 0u || sk.x != d1.w || sk.x >= h.skelCount || sk.z == 0u )
        return false;
    uint np = min( d0.y, h.blockSize ), nj = min( d0.w, h.blockSize );
    if ( np == 0u )
        return false;
    uint4 ah = RgLd( h.asset, 0u );
    uint n = np * 3u + nj * 2u + ( hasImp ? 1u : 0u ) + 1u;
    uint owner = RgOwnerBody( h, slot );
    uint first;
    if ( !RgReserve( n, first ) )
        return false;
    /* pool block (pops only happen in this phase, pushes only in phase 0) */
    uint top;
    InterlockedAdd( BpCounters[SGC_RAG_FREE_TOP], 0xFFFFFFFFu, top );
    float4 z = float4( 0.0, 0.0, 0.0, 0.0 );
    if ( (int)top <= 0 || top > h.blockCount )
    {
        InterlockedAdd( BpCounters[SGC_RAG_FREE_TOP], 1u );
        for ( uint q = 0; q < n; ++q )
            RgCmd( first + q, uint4( SGP_CMD_NOP, SGP_NONE, 0u, 0u ), z, z, z, z, z );
        return false;
    }
    uint block = Scratch[SCR_FREE + MaxBodies + top - 1u];
    uint body0 = h.bodyBase + block * h.blockSize, joint0 = h.jointBase + block * h.blockSize;
    RgInst inst = RgLoadInst( h, slot );
    float s = inst.scale;
    uint selfc = ( d1.z & RGD_SELF ) != 0u ? SGP_GROUP_SELF : 0u;
    uint gid = ( ( block + 1u ) << 14 ) & SGP_GROUP_ID_MASK;
    float3 rootPos = inst.pos;
    float bottom = 1e30;
    uint nearest = 0u;
    float best = 1e30;
    uint c = first;
    /* the hit: with a point, the part nearest to it takes the impulse there (with its torque), up to RG_LOCAL_KICK of
       velocity change; the rest, or all of it without a point, moves the whole body (the same velocity change for
       every part) */
    float totalMass = 0.0, nearMass = 1.0;
    {
        for ( uint p = 0; p < np; ++p )
        {
            uint pr = ah.y + ( d0.x + p ) * RGP_WORDS4;
            uint4 p0 = RgLd( h.asset, pr );
            float4 p4 = RgLdF( h.asset, pr + 4u );
            float m = asfloat( p0.w );
            float pm = m > 0.0 ? m * ( ( asuint( p4.w ) & RGP_FIXED_SIZE ) != 0u ? 1.0 : s * s * s ) : 1.0;
            totalMass += pm;
            if ( pt.w > 0.5 )
            {
                RgM jm = RgLoadM( h.joints, sk.y + min( p0.x, sk.z - 1u ) );
                float3 bp;
                float4 bq;
                RgPartWorld( inst, jm, RgLdF( h.asset, pr + 2u ), RgLdF( h.asset, pr + 3u ), bp, bq );
                float dd = dot( bp - pt.xyz, bp - pt.xyz );
                if ( dd < best )
                {
                    best = dd;
                    nearest = p;
                    nearMass = pm;
                }
            }
        }
    }
    float3 localImp = float3( 0.0, 0.0, 0.0 ), bodyDv = float3( 0.0, 0.0, 0.0 );
    if ( hasImp )
    {
        float il = length( imp.xyz );
        float share = pt.w > 0.5 ? min( 1.0, nearMass * RG_LOCAL_KICK / max( il, 1e-6 ) ) : 0.0;
        localImp = imp.xyz * share;
        bodyDv = imp.xyz * ( 1.0 - share ) / max( totalMass, 1e-3 );
    }
    /* the animated pose projected onto the joint limits before the bodies exist: an animation can hold a joint
       outside the ragdoll's range (an idle knee 15 to 30 degrees off its hinge plane); started there, the solver
       snaps it back on the first tick, a visible pop. Parents first (parts are in breadth-first order): each part
       first follows its parent's correction (rigidly, about the parent's joint), then its own joint's relative
       rotation is clamped (twist into its range, swing into its ellipse, a hinge's swing to zero) about its anchor. */
#define RG_PROJECT_CONES false
    float3 cp[RG_MAX_PARTS];
    float4 cq[RG_MAX_PARTS];
    float4 dq[RG_MAX_PARTS];   /* each part's whole correction (its ancestors' and its own): x -> dq x + dt */
    float3 dt[RG_MAX_PARTS];
    uint npc = min( np, (uint)RG_MAX_PARTS );
    for ( uint p = 0; p < npc; ++p )
    {
        uint pr = ah.y + ( d0.x + p ) * RGP_WORDS4;
        uint4 p0 = RgLd( h.asset, pr );
        float3 ap;
        float4 aq;
        RgPartWorld( inst, RgLoadM( h.joints, sk.y + min( p0.x, sk.z - 1u ) ), RgLdF( h.asset, pr + 2u ), RgLdF( h.asset, pr + 3u ), ap, aq );
        cp[p] = ap;
        cq[p] = aq;
        dq[p] = float4( 0.0, 0.0, 0.0, 1.0 );
        dt[p] = float3( 0.0, 0.0, 0.0 );
        for ( uint j = 0; j < nj; ++j )
        {
            uint jr = ah.z + ( d0.z + j ) * RGJ_WORDS4;
            uint4 j0 = RgLd( h.asset, jr );
            if ( j0.y != p || j0.x >= p )
                continue;
            uint a = j0.x;
            /* follow the parent's correction */
            cp[p] = B3RotateVector( dq[a], cp[p] ) + dt[a];
            cq[p] = B3NormalizeQuat( B3MulQuat( dq[a], cq[p] ) );
            float4 j1 = RgLdF( h.asset, jr + 1u ), j2 = RgLdF( h.asset, jr + 2u ), j3 = RgLdF( h.asset, jr + 3u ), j4 = RgLdF( h.asset, jr + 4u ), j5 = RgLdF( h.asset, jr + 5u );
            float3 anchor = cp[a] + B3RotateVector( cq[a], j1.xyz * s );
            float4 qa = B3MulQuat( cq[a], j3 ), qb = B3MulQuat( cq[p], j4 );
            float4 rel = B3InvMulQuat( qa, qb );
            if ( rel.w < 0.0 )
                rel = -rel;
            float tl = sqrt( rel.x * rel.x + rel.w * rel.w );
            float4 tw = tl > 1e-6 ? float4( rel.x / tl, 0.0, 0.0, rel.w / tl ) : float4( 0.0, 0.0, 0.0, 1.0 );
            float4 sw = B3MulQuat( rel, float4( -tw.xyz, tw.w ) );
            float twist = 2.0 * atan2( tw.x, tw.w );
            /* (the twist range and the cone are not projected yet: only a hinge's swing, the case that popped) */
            bool hinge = ( asuint( j5.x ) & SGP_JOINT_HINGE ) != 0u;
            float swY = asfloat( j0.w ), swZ = j5.y > 0.0 ? j5.y : swY;
            if ( hinge )
                sw = float4( 0.0, 0.0, 0.0, 1.0 );
            else if ( RG_PROJECT_CONES && swY > 0.0 )
            {
                float sl = length( sw.yz ), sang = 2.0 * atan2( sl, sw.w );
                if ( sl > 1e-6 )
                {
                    float2 sv = sw.yz / sl * sang;
                    float g = ( sv.x / swY ) * ( sv.x / swY ) + ( sv.y / swZ ) * ( sv.y / swZ );
                    if ( g > 1.0 )
                    {
                        float na = sang / sqrt( g ), hs = sin( 0.5 * na ), hc = cos( 0.5 * na );
                        sw = float4( 0.0, sw.yz / sl * hs, hc );
                    }
                }
            }
            float h2 = sin( 0.5 * twist ), c2 = cos( 0.5 * twist );
            float4 nrel = B3MulQuat( sw, float4( h2, 0.0, 0.0, c2 ) );
            float4 nq = B3NormalizeQuat( B3MulQuat( B3MulQuat( qa, nrel ), RgConj( j4 ) ) );
            float4 d = B3NormalizeQuat( B3MulQuat( nq, RgConj( cq[p] ) ) );
            cq[p] = nq;
            cp[p] = anchor + B3RotateVector( d, cp[p] - anchor );
            dq[p] = B3NormalizeQuat( B3MulQuat( d, dq[a] ) );
            dt[p] = B3RotateVector( d, dt[a] ) + anchor - B3RotateVector( d, anchor );
            break;
        }
    }
    for ( uint p = 0; p < np; ++p )
    {
        uint pr = ah.y + ( d0.x + p ) * RGP_WORDS4;
        uint4 p0 = RgLd( h.asset, pr );
        float4 p1 = RgLdF( h.asset, pr + 1u ), p2 = RgLdF( h.asset, pr + 2u ), p3 = RgLdF( h.asset, pr + 3u ), p4 = RgLdF( h.asset, pr + 4u );
        RgM jm = RgLoadM( h.joints, sk.y + min( p0.x, sk.z - 1u ) );
        float3 bp;
        float4 bq;
        RgPartWorld( inst, jm, p2, p3, bp, bq );
        if ( p < npc )
        {
            bp = cp[p];
            bq = cq[p];
        }
        if ( p == 0u )
            rootPos = bp;
        /* velocity: the part's smoothed tracked velocity (RagdollTrack, tick clock), if the track is current */
        float3 v = float3( 0.0, 0.0, 0.0 ), av = float3( 0.0, 0.0, 0.0 );
        uint tr = RgTrackRec( h, slot, p );
        float4 t0 = RgLdF( h.slots, tr ), t1 = RgLdF( h.slots, tr + 1u );
        if ( t0.w > 0.0 && h.time - t0.w < 0.25 )
        {
            v = t1.xyz;
            float vl = length( v );
            if ( vl > 30.0 )
                v *= 30.0 / vl;
            av = RgLdF( h.slots, tr + 3u ).xyz;
            float al = length( av );
            if ( al > 20.0 )
                av *= 20.0 / al;
        }
        v += bodyDv;
        bool fixedSize = ( asuint( p4.w ) & RGP_FIXED_SIZE ) != 0u;
        float3 dims = fixedSize ? p1.xyz : p1.xyz * s;
        /* > 0: mass (kg, scales with the instance), < 0: -density */
        float mass = asfloat( p0.w );
        float massArg = mass > 0.0 ? -max( mass * ( fixedSize ? 1.0 : s * s * s ), 1e-3 ) : ( mass < 0.0 ? -mass : 985.0 );
        uint b = body0 + p;
        bottom = min( bottom, bp.y - ( fixedSize ? 0.0 : RgShapeRadius( p0.z, dims ) ) );
        uint arg = SGP_TYPE_DYNAMIC | ( p0.z << 4 );
        RgCmd( c++, uint4( SGP_CMD_SPAWN, b, arg, slot ), float4( bp, massArg ), bq, float4( dims, p1.w ),
               float4( v, p4.y ), float4( av, p4.z ) );
        uint parent = p0.y < 127u ? p0.y : 127u;
        uint group = SGP_GROUP_RAGDOLL | selfc | gid | ( ( p & 127u ) << 7 ) | parent;
        uint4 p5 = RgLd( h.asset, pr + 5u );
        RgCmd( c++, uint4( SGP_CMD_SET_FILTER, b, group, slot ), float4( asfloat( SGP_FILTER_DEFAULT ), asfloat( p5.x ), asfloat( p5.y ), max( asfloat( p5.z ), 1.0 ) ), z, z, z, z );
        RgCmd( c++, uint4( SGP_CMD_SET_MATERIAL, b, 0u, slot ), float4( p1.w, p4.y, p4.z, p2.w ), float4( p4.x, 0.0, 0.0, 0.0 ), z, z, z );
    }
    for ( uint j = 0; j < nj; ++j )
    {
        uint jr = ah.z + ( d0.z + j ) * RGJ_WORDS4;
        uint4 j0 = RgLd( h.asset, jr );
        float4 j1 = RgLdF( h.asset, jr + 1u ), j2 = RgLdF( h.asset, jr + 2u ), j3 = RgLdF( h.asset, jr + 3u ), j4 = RgLdF( h.asset, jr + 4u );
        uint A = body0 + min( j0.x, np - 1u ), B = body0 + min( j0.y, np - 1u );
        RgCmd( c++, uint4( SGP_CMD_CREATE_JOINT, joint0 + j, A, B ), float4( j1.xyz * s, asfloat( j0.w ) ), float4( j2.xyz * s, j1.w ),
               j3, j4, float4( j2.w, (float)( j0.z & 1u ), 0.0, asfloat( slot ) ) );
        /* hinge / ellipse / friction / drive (applied after the joint exists); torques scale with the instance (s^5:
           the same angular acceleration for the scaled parts) */
        float4 j5 = RgLdF( h.asset, jr + 5u ), j6 = RgLdF( h.asset, jr + 6u ), j7 = RgLdF( h.asset, jr + 7u );
        float ts = s * s * s * s * s;
        RgCmd( c++, uint4( SGP_CMD_JOINT_PARAMS, joint0 + j, SGP_JOINT_SET_LIMITS | SGP_JOINT_SET_DRIVE | SGP_JOINT_SET_TARGET | SGP_JOINT_SET_SCALE, slot ),
               float4( j5.x, j5.y, j5.z * ts, 0.0 ), float4( j6.x, j6.y, j6.z * ts, 0.0 ), j7, float4( j5.w, RG_SETTLE_BIAS, 0.0, 0.0 ), z );
    }
    /* the instance's own body (character capsule): stops driving the instance, and never touches its ragdoll */
    RgCmd( c++, owner != SGP_NONE ? uint4( SGP_CMD_SET_FLAGS, owner, SGP_BODY_RAGDOLL_OWNER, slot ) : uint4( SGP_CMD_NOP, SGP_NONE, 0u, 0u ),
           float4( asfloat( SGP_BODY_EXPORT ), 0.0, 0.0, 0.0 ), z, z, z, z );
    if ( hasImp )
    {
        bool atPoint = pt.w > 0.5;
        RgCmd( c++, atPoint ? uint4( SGP_CMD_APPLY_IMPULSE, body0 + nearest, 0u, slot ) : uint4( SGP_CMD_NOP, SGP_NONE, 0u, 0u ), float4( localImp, 0.0 ),
               float4( pt.xyz, 0.0 ), z, z, z );
    }
    InterlockedAdd( BpCounters[SGC_RAG_ACTIVE], 1u );
    RgSt( h.slots, rb, uint4( desc, block, RGS_ACTIVE, 0u ) );
    float4 w4 = RgLdF( h.slots, rb + 4u );
    RgStF( h.slots, rb + 4u, float4( weight, 0.0, w4.z, w4.w ) );
    /* the instance follows the root body horizontally and the lowest part vertically (it stays on the ground); an origin
       above the lowest part keeps its height (pelvis origins), one below it (airborne at the start: a jump, a run's
       stride) does not, so the recovered character stands on the ground */
    RgStF( h.slots, rb + 5u, float4( inst.pos.x - rootPos.x, max( inst.pos.y - bottom, 0.0 ), inst.pos.z - rootPos.z, 0.0 ) );
    RgSetSkinFlags( h, slot, RG_SKIN_EXTERNAL | RG_SKIN_RAGDOLL, 0u );
    return true;
}

/* one thread per scene instance slot. Push.v.x: 0 = stop/blend/fade, 1 = start, 2 = physics was reset (bodies gone) */
[numthreads( 64, 1, 1 )]
void RagdollTick( uint3 id : SV_DispatchThreadID )
{
    RgHdr h = RgHeader();
    uint slot = id.x;
    if ( slot >= h.slotCap )
        return;
    uint rb = RgSlotRec( h, slot );
    uint4 s0 = RgLd( h.slots, rb );
    if ( s0.x == SGP_NONE )
        return;
    uint4 rq = RgLd( h.slots, rb + 1u );
    bool active = ( s0.z & RGS_ACTIVE ) != 0u;
    uint phase = Push.v.x;
    if ( phase == 2u )
    {
        if ( active && slot < h.instCap )
            RgSetSkinFlags( h, slot, 0u, RG_SKIN_EXTERNAL | RG_SKIN_RAGDOLL );
        RgSt( h.slots, rb, uint4( s0.x, SGP_NONE, 0u, 0u ) );
        RgSt( h.slots, rb + 1u, uint4( 0u, 0u, 0u, 0u ) );
        RgStF( h.slots, rb + 4u, float4( 0.0, 0.0, 0.0, 1.0 ) );
        return;
    }
    if ( rq.x == 0u && rq.y == 0u && rq.z == 0u && ( s0.z & RGS_FADING ) == 0u )
        return;
    float4 w4 = RgLdF( h.slots, rb + 4u );   /* weight, fade rate, req fade, req weight */
    if ( phase == 0u )
    {
        uint state = s0.z;
        if ( rq.z != 0u )
        {
            w4.x = w4.w;
            state &= ~RGS_FADING;
        }
        bool despawn = false;
        if ( rq.y != 0u && active )
        {
            if ( w4.z > 0.0 )
            {
                state |= RGS_FADING;
                w4.y = max( w4.x, 1e-3 ) / w4.z;
            }
            else
                despawn = true;
        }
        if ( ( state & RGS_FADING ) != 0u && active && !despawn )
        {
            w4.x -= w4.y * StepDt;
            if ( w4.x <= 0.0 )
                despawn = true;
        }
        RgSt( h.slots, rb + 1u, uint4( rq.x, 0u, 0u, rq.w ) );
        if ( active && despawn )
        {
            RgStF( h.slots, rb + 4u, float4( 0.0, 0.0, 0.0, w4.w ) );
            RgDespawn( h, slot, rb, s0 );
        }
        else
        {
            if ( !active )
                state = 0u;
            RgSt( h.slots, rb, uint4( s0.x, s0.y, state, 0u ) );
            RgStF( h.slots, rb + 4u, w4 );
        }
        return;
    }
    /* phase 1: start */
    if ( rq.x == 0u )
        return;
    float4 imp = RgLdF( h.slots, rb + 2u );
    float4 pt = RgLdF( h.slots, rb + 3u );
    bool hasImp = rq.w != 0u && dot( imp.xyz, imp.xyz ) > 0.0;
    RgSt( h.slots, rb + 1u, uint4( 0u, rq.y, rq.z, 0u ) );
    if ( active )
    {
        /* already limp: cancel a fade-out, apply the impulse to the nearest part */
        RgSt( h.slots, rb, uint4( s0.x, s0.y, RGS_ACTIVE, 0u ) );
        RgStF( h.slots, rb + 4u, float4( 1.0, 0.0, w4.z, w4.w ) );
        if ( hasImp )
        {
            uint4 d0 = RgLd( h.asset, 1u + s0.x * 2u );
            uint np = min( d0.y, h.blockSize );
            uint body0 = h.bodyBase + s0.y * h.blockSize;
            uint nearest = 0u;
            float best = 1e30, totalMass = 0.0;
            for ( uint p = 0; p < np; ++p )
            {
                float im = BodyF( body0 + p, BO_INVMASS );
                totalMass += im > 0.0 ? 1.0 / im : 0.0;
                float3 d = LoadV3( body0 + p, BO_POS ) - pt.xyz;
                if ( pt.w > 0.5 && dot( d, d ) < best )
                {
                    best = dot( d, d );
                    nearest = p;
                }
            }
            float nim = BodyF( body0 + nearest, BO_INVMASS );
            float il = length( imp.xyz );
            float share = pt.w > 0.5 && nim > 0.0 ? min( 1.0, RG_LOCAL_KICK / ( nim * max( il, 1e-6 ) ) ) : 0.0;
            float3 dv = imp.xyz * ( 1.0 - share ) / max( totalMass, 1e-3 );
            uint first;
            float4 z = float4( 0.0, 0.0, 0.0, 0.0 );
            if ( RgReserve( np + 1u, first ) )
            {
                /* the same split as at the start: at the point up to RG_LOCAL_KICK, the rest to every part by mass */
                for ( uint q = 0; q < np; ++q )
                {
                    float qim = BodyF( body0 + q, BO_INVMASS );
                    RgCmd( first + q, qim > 0.0 ? uint4( SGP_CMD_APPLY_IMPULSE, body0 + q, 0u, slot ) : uint4( SGP_CMD_NOP, SGP_NONE, 0u, 0u ),
                           float4( dv / max( qim, 1e-9 ), 0.0 ), float4( 0.0, 0.0, 0.0, 1.0 ), z, z, z );
                }
                RgCmd( first + np, share > 0.0 ? uint4( SGP_CMD_APPLY_IMPULSE, body0 + nearest, 0u, slot ) : uint4( SGP_CMD_NOP, SGP_NONE, 0u, 0u ),
                       float4( imp.xyz * share, 0.0 ), float4( pt.xyz, 0.0 ), z, z, z );
            }
        }
        return;
    }
    if ( !RgSpawn( h, slot, rb, s0.x, hasImp, imp, pt, 1.0 ) )
        InterlockedAdd( BpCounters[SGC_RAG_FAILED], 1u );
}

/* per tick (before the ragdoll requests), one thread per slot: for instances that are not ragdolled, the world
   position of every part (current instance transform x last rendered pose) and a smoothed velocity (~80 ms). On the
   tick clock: the instance moves per tick while frames may come faster or slower, and a per-frame difference divided
   by frame time inflated or zeroed the velocity. Record: (position, tick time) (velocity, 0). */
/* A limp instance that animation as code blends (SG_SKIN_CODE, with the motion buffer): per part the bone's ragdoll
   weight (SgBoneMotion.velocity.w) and drive strength (position.w), this tick. Weight 0: the part follows the animation
   kinematically (its velocity is set to reach the animated pose by the end of the step; the joint to it keeps the
   simulated parts attached). Weight > 0 with a drive: its joint drives toward the animated relative rotation. */
void RgPartial( RgHdr h, uint slot, uint4 s0 )
{
    if ( h.motion == 0u || h.atarget == 0u )
        return;
    uint4 sk = RgLd( h.skins, slot );
    if ( ( sk.w & RG_SKIN_CODE ) == 0u || ( sk.w & RG_SKIN_SKINNED ) == 0u || sk.z == 0u )
        return;
    uint4 d0 = RgLd( h.asset, 1u + s0.x * 2u ), d1 = RgLd( h.asset, 2u + s0.x * 2u );
    if ( sk.x != d1.w )
        return;
    uint4 ah = RgLd( h.asset, 0u );
    RgInst inst = RgLoadInst( h, slot );
    uint np = min( d0.y, h.blockSize ), nj = min( d0.w, h.blockSize );
    uint body0 = h.bodyBase + s0.y * h.blockSize, joint0 = h.jointBase + s0.y * h.blockSize;
    float dt = max( P.step.y, 1e-4 );
    for ( uint p = 0; p < np; ++p )
    {
        uint pr = ah.y + ( d0.x + p ) * RGP_WORDS4;
        uint jn = min( RgLd( h.asset, pr ).x, sk.z - 1u );
        float wgt = RgLdF( h.motion, ( sk.y + jn ) * 2u + 1u ).w;
        uint b = body0 + p;
        if ( wgt > 0.0 || !IsAlive( b ) )
            continue;
        float3 bp;
        float4 bq;
        RgPartWorld( inst, RgLoadM( h.atarget, sk.y + jn ), RgLdF( h.asset, pr + 2u ), RgLdF( h.asset, pr + 3u ), bp, bq );
        float4 dq = B3MulQuat( bq, RgConj( LoadQ( b, BO_ROT ) ) );
        if ( dq.w < 0.0 )
            dq = -dq;
        float sl = length( dq.xyz );
        float3 w = sl > 1e-6 ? dq.xyz / sl * ( 2.0 * atan2( sl, dq.w ) / dt ) : float3( 0.0, 0.0, 0.0 );
        StoreV3( b, BO_VEL, ( bp - LoadV3( b, BO_POS ) ) / dt );
        StoreV3( b, BO_ANGVEL, w );
        WakeBody( b );
    }
    for ( uint j = 0; j < nj; ++j )
    {
        uint jr = ah.z + ( d0.z + j ) * RGJ_WORDS4;
        uint4 j0 = RgLd( h.asset, jr );
        uint pa = min( j0.x, np - 1u ), pb = min( j0.y, np - 1u );
        uint jo = ( joint0 + j ) * JOINT_FLOATS;
        if ( Joints[jo + JO_ACTIVE] <= 0.5 || Joints[jo + JO_DRIVE_HZ] <= 0.0 )
            continue;
        uint pra = ah.y + ( d0.x + pa ) * RGP_WORDS4, prb = ah.y + ( d0.x + pb ) * RGP_WORDS4;
        uint ja = min( RgLd( h.asset, pra ).x, sk.z - 1u ), jb = min( RgLd( h.asset, prb ).x, sk.z - 1u );
        float4 mb = RgLdF( h.motion, ( sk.y + jb ) * 2u ), vb = RgLdF( h.motion, ( sk.y + jb ) * 2u + 1u );
        float strength = vb.w > 0.0 ? saturate( mb.w ) : 0.0;
        Joints[jo + JO_DRIVE_SCALE] = strength;
        if ( strength <= 0.0 )
            continue;
        float3 pA, pB;
        float4 qA, qB;
        RgPartWorld( inst, RgLoadM( h.atarget, sk.y + ja ), RgLdF( h.asset, pra + 2u ), RgLdF( h.asset, pra + 3u ), pA, qA );
        RgPartWorld( inst, RgLoadM( h.atarget, sk.y + jb ), RgLdF( h.asset, prb + 2u ), RgLdF( h.asset, prb + 3u ), pB, qB );
        float4 fA = float4( Joints[jo + JO_FRAMEA], Joints[jo + JO_FRAMEA + 1], Joints[jo + JO_FRAMEA + 2], Joints[jo + JO_FRAMEA + 3] );
        float4 fB = float4( Joints[jo + JO_FRAMEB], Joints[jo + JO_FRAMEB + 1], Joints[jo + JO_FRAMEB + 2], Joints[jo + JO_FRAMEB + 3] );
        float4 t = B3NormalizeQuat( B3InvMulQuat( B3MulQuat( qA, fA ), B3MulQuat( qB, fB ) ) );
        Joints[jo + JO_TARGET] = t.x;
        Joints[jo + JO_TARGET + 1] = t.y;
        Joints[jo + JO_TARGET + 2] = t.z;
        Joints[jo + JO_TARGET + 3] = t.w;
    }
}

[numthreads( 64, 1, 1 )]
void RagdollTrack( uint3 id : SV_DispatchThreadID )
{
    RgHdr h = RgHeader();
    uint slot = id.x;
    if ( slot >= h.slotCap || slot >= h.instCap )
        return;
    uint4 s0 = RgLd( h.slots, RgSlotRec( h, slot ) );
    if ( s0.x == SGP_NONE )
        return;
    if ( ( s0.z & RGS_ACTIVE ) != 0u )
    {
        RgPartial( h, slot, s0 );
        return;
    }
    uint4 sk = RgLd( h.skins, slot );
    uint4 d0 = RgLd( h.asset, 1u + s0.x * 2u ), d1 = RgLd( h.asset, 2u + s0.x * 2u );
    if ( ( sk.w & RG_SKIN_SKINNED ) == 0u || sk.x != d1.w || sk.z == 0u )
        return;
    uint4 ah = RgLd( h.asset, 0u );
    RgInst inst = RgLoadInst( h, slot );
    uint np = min( d0.y, h.blockSize );
    for ( uint p = 0; p < np; ++p )
    {
        uint pr = ah.y + ( d0.x + p ) * RGP_WORDS4;
        uint jn = min( RgLd( h.asset, pr ).x, sk.z - 1u );
        float3 bp;
        float4 bq;
        RgPartWorld( inst, RgLoadM( h.joints, sk.y + jn ), RgLdF( h.asset, pr + 2u ), RgLdF( h.asset, pr + 3u ), bp, bq );
        uint tr = RgTrackRec( h, slot, p );
        float4 last = RgLdF( h.slots, tr );
        float dt = h.time - last.w;
        if ( dt <= 0.0 )
            continue;
        float3 v = float3( 0.0, 0.0, 0.0 ), av = float3( 0.0, 0.0, 0.0 );
        if ( last.w > 0.0 && dt < 0.25 )
        {
            float k = 1.0 - exp( -dt / 0.08 );
            v = lerp( RgLdF( h.slots, tr + 1u ).xyz, ( bp - last.xyz ) / dt, k );
            float4 lq = RgLdF( h.slots, tr + 2u );
            float4 dq = B3MulQuat( bq, RgConj( lq ) );
            if ( dq.w < 0.0 )
                dq = -dq;
            float sl = length( dq.xyz );
            float3 w = sl > 1e-6 ? dq.xyz / sl * ( 2.0 * atan2( sl, dq.w ) / dt ) : float3( 0.0, 0.0, 0.0 );
            av = lerp( RgLdF( h.slots, tr + 3u ).xyz, w, k );
        }
        RgStF( h.slots, tr, float4( bp, h.time ) );
        RgStF( h.slots, tr + 1u, float4( v, 0.0 ) );
        RgStF( h.slots, tr + 2u, bq );
        RgStF( h.slots, tr + 3u, float4( av, 0.0 ) );
    }
}

/* per frame, one thread per slot: active ragdolls → instance position + model-space joints */
[numthreads( 64, 1, 1 )]
void RagdollExport( uint3 id : SV_DispatchThreadID )
{
    RgHdr h = RgHeader();
    uint slot = id.x;
    if ( slot >= h.slotCap || slot >= h.instCap )
        return;
    uint rb = RgSlotRec( h, slot );
    uint4 s0 = RgLd( h.slots, rb );
    if ( s0.x == SGP_NONE || ( s0.z & RGS_ACTIVE ) == 0u )
        return;
    uint4 sk = RgLd( h.skins, slot );
    uint4 d0 = RgLd( h.asset, 1u + s0.x * 2u ), d1 = RgLd( h.asset, 2u + s0.x * 2u );
    if ( ( sk.w & RG_SKIN_SKINNED ) == 0u || sk.x != d1.w || sk.x >= h.skelCount )
        return;
    uint4 ah = RgLd( h.asset, 0u );
    float w = saturate( RgLdF( h.slots, rb + 4u ).x );
    float3 follow = RgLdF( h.slots, rb + 5u ).xyz;
    uint body0 = h.bodyBase + s0.y * h.blockSize;
    uint np = min( d0.y, h.blockSize );
    bool code = ( sk.w & RG_SKIN_CODE ) != 0u && h.rpose != 0u;
    if ( code && h.motion != 0u )
    {
        /* the instance follows the body only while its root part is simulated */
        uint rj = min( RgLd( h.asset, ah.y + d0.x * RGP_WORDS4 ).x, sk.z - 1u );
        if ( RgLdF( h.motion, ( sk.y + rj ) * 2u + 1u ).w <= 0.0 )
            follow = float3( 1e30, 1e30, 1e30 );
    }

    /* the instance follows the root body horizontally and the lowest part vertically (rotation and scale stay) */
    RgInst inst = RgLoadInst( h, slot );
    float3 rootPos = LoadV3( body0, BO_POS );
    float bottom = 1e30;
    for ( uint q = 0; q < np; ++q )
    {
        uint qb = body0 + q;
        uint shp = (uint)BodyShape( qb );
        float3 dm = LoadV3( qb, BO_DIMS );
        float rad = shp == SGP_SHAPE_HULL || shp == SGP_SHAPE_COMPOUND ? dm.y : RgShapeRadius( shp, dm );
        bottom = min( bottom, LoadV3( qb, BO_POS ).y - rad );
    }
    float3 np3 = float3( rootPos.x + follow.x, bottom + follow.y, rootPos.z + follow.z );
    if ( all( abs( np3 ) < 1e7 ) && follow.x < 1e29 )
    {
        float4 ip = RgLdF( h.inst, slot * 4u );
        RgStF( h.inst, slot * 4u, float4( np3, ip.w ) );
        inst.pos = np3;
    }
    float s = inst.scale;

    uint4 skel = RgLd( h.skels, sk.x * 5u );   /* jointFirst, jointCount */
    RgM root;
    root.c0 = RgLdF( h.skels, sk.x * 5u + 1u );
    root.c1 = RgLdF( h.skels, sk.x * 5u + 2u );
    root.c2 = RgLdF( h.skels, sk.x * 5u + 3u );
    root.c3 = RgLdF( h.skels, sk.x * 5u + 4u );
    uint nJoints = min( min( sk.z, skel.y ), RG_MAX_JOINTS );
    uint mapBase = ah.w * 4u + d1.x;
    if ( code )
    {
        /* animation as code owns joints[] / pose[]: the parts go to sg_skin_ragdollPose (model space, w = 1 where a
           joint has a part) and its Animate blends them in */
        for ( uint e = 0; e < nJoints; ++e )
        {
            uint part = e < d1.y ? RgLdU( h.asset, mapBase + e ) : SGP_NONE;
            float4 pos = float4( 0.0, 0.0, 0.0, 0.0 ), rot = float4( 0.0, 0.0, 0.0, 1.0 );
            if ( part < np )
            {
                uint prr = ah.y + ( d0.x + part ) * RGP_WORDS4;
                float4 lp = RgLdF( h.asset, prr + 2u ), lr = RgLdF( h.asset, prr + 3u );
                uint b = body0 + part;
                float4 jq = B3NormalizeQuat( B3MulQuat( LoadQ( b, BO_ROT ), RgConj( lr ) ) );
                float3 jp = LoadV3( b, BO_POS ) - B3RotateVector( jq, lp.xyz * s );
                pos = float4( B3InvRotateVector( inst.rot, jp - inst.pos ) / s, 1.0 );
                rot = B3InvMulQuat( inst.rot, jq );
            }
            RgStF( h.rpose, ( sk.y + e ) * 2u, pos );
            RgStF( h.rpose, ( sk.y + e ) * 2u + 1u, rot );
        }
        return;
    }
    for ( uint j = 0; j < nJoints; ++j )
    {
        int parent = (int)RgLd( h.jinfo, ( skel.x + j ) * 8u ).x;
        RgM pm = root;
        if ( parent >= 0 && (uint)parent < j )
            pm = RgLoadM( h.joints, sk.y + (uint)parent );
        uint pe = ( sk.y + j ) * 3u;
        float4 pt = RgLdF( h.pose, pe ), pr = RgLdF( h.pose, pe + 1u ), ps = RgLdF( h.pose, pe + 2u );
        float4 lq = dot( pr, pr ) > 1e-12 ? B3NormalizeQuat( pr ) : float4( 0.0, 0.0, 0.0, 1.0 );
        RgM am = RgMul( pm, RgTRS( pt.xyz, lq, ps.xyz ) );
        uint part = j < d1.y ? RgLdU( h.asset, mapBase + j ) : SGP_NONE;
        if ( part < np && w > 0.0 )
        {
            uint prr = ah.y + ( d0.x + part ) * RGP_WORDS4;
            float4 lp = RgLdF( h.asset, prr + 2u ), lr = RgLdF( h.asset, prr + 3u );
            uint b = body0 + part;
            float4 bq = LoadQ( b, BO_ROT );
            float3 bp = LoadV3( b, BO_POS );
            float4 jq = B3NormalizeQuat( B3MulQuat( bq, RgConj( lr ) ) );
            float3 jp = bp - B3RotateVector( jq, lp.xyz * s );
            float3 mt = B3InvRotateVector( inst.rot, jp - inst.pos ) / s;
            float4 mq = B3InvMulQuat( inst.rot, jq );
            float3 at, as;
            float4 aq;
            RgDecompose( am, at, aq, as );
            if ( dot( aq, mq ) < 0.0 )
                mq = -mq;
            float3 t = lerp( at, mt, w );
            float4 q = B3NormalizeQuat( lerp( aq, mq, w ) );
            am = RgTRS( t, q, as );
        }
        RgStoreM( h.joints, sk.y + j, am );
    }
}

#endif
