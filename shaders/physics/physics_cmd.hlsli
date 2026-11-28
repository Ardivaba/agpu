/*
 * physics_cmd.hlsli — GPU command queue: gameplay shaders append commands (sgpu_physics.glsl) and these kernels
 * apply them at the start of the next step, in phases so conflicting kinds never race:
 *   1 destroy body / destroy joint (and replacing sets register their winner)     2a spawn into an explicit slot     2b spawn into an allocated slot
 *   3 set transform / velocity / kinematic target / material / type / filter / flags, wake, create joint
 *   4 impulses, forces, torques (float atomic adds)
 * Replacing sets on one body: the last in queue order wins (SetWinnerSlot); phase 4 accumulates.
 */
#ifndef SGPU_PHYSICS_CMD_HLSLI
#define SGPU_PHYSICS_CMD_HLSLI

#include "physics_common.hlsli"

#define CMD_PHASE_DESTROY  1
#define CMD_PHASE_SPAWN_AT 2
#define CMD_PHASE_SPAWN    3
#define CMD_PHASE_SET      4
#define CMD_PHASE_ADD      5

uint CmdCount() { return min( Cmds[0].x, CmdCap ); }
uint4 CmdHead( uint k ) { return Cmds[1 + k * SGP_CMD_WORDS4]; }
float4 CmdVec( uint k, uint i ) { return asfloat( Cmds[1 + k * SGP_CMD_WORDS4 + 1 + i] ); }

uint CmdPhase( uint op, uint body )
{
    if ( op == SGP_CMD_DESTROY || op == SGP_CMD_DESTROY_JOINT )
        return CMD_PHASE_DESTROY;
    if ( op == SGP_CMD_SPAWN )
        return body == SGP_NONE ? CMD_PHASE_SPAWN : CMD_PHASE_SPAWN_AT;
    if ( op == SGP_CMD_APPLY_IMPULSE || op == SGP_CMD_APPLY_FORCE || op == SGP_CMD_APPLY_TORQUE || op == SGP_CMD_APPLY_ANG_IMPULSE )
        return CMD_PHASE_ADD;
    if ( op == SGP_CMD_JOINT_PARAMS )
        return CMD_PHASE_ADD;   /* after the set phase, where the joints of this step are created */
    if ( op == SGP_CMD_NOP || op >= SGP_CMD_RAGDOLL )
        return 0;   /* ragdoll requests are consumed by the ragdoll kernels */
    return CMD_PHASE_SET;
}

/* ------------------------------------------------------------------ mass properties (as GpuPhysicsRain SetupBody) */
float ShapeVolume( uint shape, float3 d )
{
    if ( shape == SGP_SHAPE_BOX )
        return 8.0 * d.x * d.y * d.z;
    if ( shape == SGP_SHAPE_CAPSULE )
        return 3.14159265 * d.x * d.x * ( 2.0 * d.y ) + ( 4.0 / 3.0 ) * 3.14159265 * d.x * d.x * d.x;
    if ( shape == SGP_SHAPE_SPHERE )
        return ( 4.0 / 3.0 ) * 3.14159265 * d.x * d.x * d.x;
    return 0.0;
}

/* unit-density principal inertia */
float3 ShapeInertia( uint shape, float3 d )
{
    if ( shape == SGP_SHAPE_BOX )
    {
        float m = 8.0 * d.x * d.y * d.z;
        return float3( m / 3.0 * ( d.y * d.y + d.z * d.z ), m / 3.0 * ( d.x * d.x + d.z * d.z ), m / 3.0 * ( d.x * d.x + d.y * d.y ) );
    }
    if ( shape == SGP_SHAPE_CAPSULE )
    {
        float r = d.x;
        float hh = d.y;
        float len = 2.0 * hh;
        float mCyl = 3.14159265 * r * r * len;
        float mSph = ( 4.0 / 3.0 ) * 3.14159265 * r * r * r;
        float perp = mCyl * ( len * len / 12.0 + r * r / 4.0 ) + mSph * ( 0.4 * r * r + hh * hh + 0.375 * len * r );
        float axial = mCyl * ( r * r / 2.0 ) + mSph * ( 0.4 * r * r );
        return float3( perp, axial, perp );
    }
    float ms = ( 4.0 / 3.0 ) * 3.14159265 * d.x * d.x * d.x;
    float i = 0.4 * ms * d.x * d.x;
    return float3( i, i, i );
}

/* (re)computes invMass, inverse inertia (local + world) for the current type/shape/dims. densityOrNegMass:
   > 0 density (kg/m^3), < 0 = -mass (kg), 0 = keep the current mass (or 1000 kg/m^3 if none). */
void SetMassProperties( uint b, float densityOrNegMass )
{
    float type = BodyType( b );
    uint shape = (uint)BodyShape( b );
    float3 d = LoadV3( b, BO_DIMS );
    if ( type != 2.0 || shape == SGP_SHAPE_MESH || shape == SGP_SHAPE_VOXEL )
    {
        SetBodyF( b, BO_INVMASS, 0.0 );
        StoreV3( b, BO_INVI, float3( 0.0, 0.0, 0.0 ) );
        M3 z;
        z.cx = float3( 0.0, 0.0, 0.0 );
        z.cy = z.cx;
        z.cz = z.cx;
        StoreInvIW( b, z );
        return;
    }

    float vol = max( ShapeVolume( shape, d ), 1e-12 );
    float3 unitI = ShapeInertia( shape, d );
    if ( shape == SGP_SHAPE_HULL || shape == SGP_SHAPE_COMPOUND )
    {
        uint rec = shape == SGP_SHAPE_HULL ? asuint( Hulls[BodyU( b, BO_MESH )] ).x : CompoundRecord( BodyU( b, BO_MESH ) );
        vol = max( Hulls[rec].x, 1e-12 );
        unitI = Hulls[rec + 1].xyz;
    }
    float density = 1000.0;
    if ( densityOrNegMass > 0.0 )
        density = densityOrNegMass;
    else if ( densityOrNegMass < 0.0 )
        density = -densityOrNegMass / vol;
    else if ( BodyF( b, BO_INVMASS ) > 0.0 )
        density = 1.0 / ( BodyF( b, BO_INVMASS ) * vol );

    float mass = density * vol;
    float3 inertia = density * unitI;
    SetBodyF( b, BO_INVMASS, 1.0 / mass );
    float3 invI = float3( 1.0 / max( inertia.x, 1e-20 ), 1.0 / max( inertia.y, 1e-20 ), 1.0 / max( inertia.z, 1e-20 ) );
    StoreV3( b, BO_INVI, invI );

    M3 r = B3MakeMatrixFromQuat( LoadQ( b, BO_ROT ) );
    StoreInvIW( b, B3MulMM( B3MulMM( r, LoadInvILocal( b ) ), B3Transpose( r ) ) );
}

void RefreshWorldInertia( uint b )
{
    if ( !IsDynamic( b ) )
        return;
    M3 r = B3MakeMatrixFromQuat( LoadQ( b, BO_ROT ) );
    StoreInvIW( b, B3MulMM( B3MulMM( r, LoadInvILocal( b ) ), B3Transpose( r ) ) );
}

void WakeBody( uint b )
{
    if ( IsDynamic( b ) )
        SetBodyF( b, BO_SLEEP, 0.0 );
}

void InitBody( uint b, uint k )
{
    uint4 h = CmdHead( k );
    float4 a = CmdVec( k, 0 );
    float4 q = CmdVec( k, 1 );
    float4 c = CmdVec( k, 2 );
    float4 d = CmdVec( k, 3 );
    float4 e = CmdVec( k, 4 );

    uint type = h.z & 15u;
    uint shape = ( h.z >> 4 ) & 15u;
    uint flags = ( h.z >> 8 ) & 255u;
    uint group = h.z >> 16;
    if ( type > 2u )
        type = 2u;
    if ( shape == SGP_SHAPE_MESH || shape == SGP_SHAPE_VOXEL )
        type = 0u;   /* mesh / voxel shapes are static */

    uint gen = BodyU( b, BO_GEN ) + 1u;
    uint bo = b * B3_STRIDE;
    [unroll]
    for ( int i = 0; i < 64; ++i )
        Bodies[bo + i] = 0.0;

    float4 rot = B3NormalizeQuat( q );
    if ( dot( q, q ) < 1e-12 )
        rot = float4( 0.0, 0.0, 0.0, 1.0 );

    StoreV3( b, BO_POS, a.xyz );
    StoreQ( b, BO_ROT, rot );
    StoreQ( b, BO_DROT, float4( 0.0, 0.0, 0.0, 1.0 ) );
    SetBodyF( b, BO_SHAPE, (float)shape );
    if ( shape == SGP_SHAPE_MESH )
    {
        SetBodyU( b, BO_MESH, (uint)c.x );
        StoreV3( b, BO_DIMS, float3( c.x, 0.0, 0.0 ) );
    }
    else if ( shape == SGP_SHAPE_COMPOUND )
    {
        /* dims.x = compound id; the body frame is the compound's principal frame */
        uint cid = (uint)c.x;
        SetBodyU( b, BO_MESH, cid );
        float4 hdr = Hulls[CompoundRecord( cid )];
        StoreV3( b, BO_DIMS, float3( hdr.y, hdr.z, 0.0 ) );
    }
    else if ( shape == SGP_SHAPE_HULL )
    {
        /* dims.x = hull id; the body frame is the hull's principal frame */
        uint hid = (uint)c.x;
        SetBodyU( b, BO_MESH, hid );
        float4 hdr = Hulls[asuint( Hulls[hid] ).x];
        StoreV3( b, BO_DIMS, float3( hdr.z, hdr.y, 0.0 ) );
    }
    else
    {
        StoreV3( b, BO_DIMS, max( c.xyz, float3( 1e-4, 1e-4, 1e-4 ) ) );
    }
    SetBodyU( b, BO_FLAGS, flags & ~SGP_BODY_KTARGET );
    SetBodyF( b, BO_FRICTION, c.w );
    SetBodyF( b, BO_RESTITUTION, d.w );
    SetBodyF( b, BO_GRAVSCALE, e.w );
    SetBodyU( b, BO_USER, h.w );
    SetBodyU( b, BO_GEN, gen );
    SetBodyU( b, BO_GROUP, group );
    SetBodyU( b, BO_FILTER, SGP_FILTER_DEFAULT );
    SetBodyF( b, BO_TYPE, (float)type );
    if ( type != 0u )
    {
        StoreV3( b, BO_VEL, d.xyz );
        StoreV3( b, BO_ANGVEL, e.xyz );
    }
    BodyExtra[b * 2] = float4( 0.0, 0.0, 0.0, 0.0 );
    BodyExtra[b * 2 + 1] = float4( 0.0, 0.0, 0.0, 1.0 );
    SetMassProperties( b, a.w );
}

/* ------------------------------------------------------------------ allocation */
uint PopFreeSlot()
{
    [loop]
    for ( int attempt = 0; attempt < 8; ++attempt )
    {
        uint old;
        InterlockedAdd( BpCounters[SGC_FREE_TOP], 0xFFFFFFFFu, old );
        if ( (int)old <= 0 || old > MaxBodies )
            break;   /* empty (counter is clamped back in CmdFinish) */
        uint b = Scratch[SCR_FREE + old - 1u];
        if ( b >= MaxBodies )
            continue;
        uint orig;
        InterlockedCompareExchange( BodiesU[b * B3_STRIDE + BO_TYPE], asuint( -1.0 ), asuint( -2.0 ), orig );
        if ( orig == asuint( -1.0 ) )
            return b;
    }

    uint slot;
    uint lim = BpCounters[SGC_ALLOC_LIMIT];
    if ( lim != 0u )
    {
        /* a ragdoll pool sits above lim: bump a separate counter below lim */
        InterlockedAdd( BpCounters[SGC_BUMP], 1u, slot );
        if ( slot < min( lim - 1u, MaxBodies ) )
            return slot;
        InterlockedAdd( BpCounters[SGC_BUMP], 0xFFFFFFFFu );
        return SGP_NONE;
    }

    /* bump allocate past the high-water mark */
    InterlockedAdd( BpCounters[SGC_HWM], 1u, slot );
    if ( slot < MaxBodies )
        return slot;
    InterlockedAdd( BpCounters[SGC_HWM], 0xFFFFFFFFu );
    return SGP_NONE;
}

void PushFreeSlot( uint b )
{
    uint slot;
    InterlockedAdd( BpCounters[SGC_FREE_TOP], 1u, slot );
    if ( slot < MaxBodies )
        Scratch[SCR_FREE + slot] = b;
}

/* ------------------------------------------------------------------ joints */
void InitJoint( uint j, uint k )
{
    uint4 h = CmdHead( k );
    float4 a = CmdVec( k, 0 );
    float4 bb = CmdVec( k, 1 );
    float4 fa = CmdVec( k, 2 );
    float4 fb = CmdVec( k, 3 );
    float4 e = CmdVec( k, 4 );
    uint A = h.z;
    uint B = h.w;
    uint jo = j * JOINT_FLOATS;
    [unroll]
    for ( int i = 0; i < JOINT_FLOATS; ++i )
        Joints[jo + i] = 0.0;
    if ( A >= MaxBodies || B >= MaxBodies || A == B )
        return;

    uint mode = (uint)e.y;
    float3 lA = a.xyz;
    float3 lB = bb.xyz;
    float4 qA = B3NormalizeQuat( fa );
    float4 qB = B3NormalizeQuat( fb );
    if ( ( mode & 2u ) != 0u )
    {
        /* world anchor a.xyz and world joint frame fa */
        float4 rA = LoadQ( A, BO_ROT );
        float4 rB = LoadQ( B, BO_ROT );
        lA = B3InvRotateVector( rA, a.xyz - LoadV3( A, BO_POS ) );
        lB = B3InvRotateVector( rB, a.xyz - LoadV3( B, BO_POS ) );
        qA = B3InvMulQuat( rA, qA );
        qB = B3InvMulQuat( rB, B3NormalizeQuat( fa ) );
    }

    Joints[jo + JO_BODYA] = asfloat( A );
    Joints[jo + JO_BODYB] = asfloat( B );
    Joints[jo + JO_LOCALA] = lA.x;
    Joints[jo + JO_LOCALA + 1] = lA.y;
    Joints[jo + JO_LOCALA + 2] = lA.z;
    Joints[jo + JO_LOCALB] = lB.x;
    Joints[jo + JO_LOCALB + 1] = lB.y;
    Joints[jo + JO_LOCALB + 2] = lB.z;
    Joints[jo + JO_FRAMEA] = qA.x;
    Joints[jo + JO_FRAMEA + 1] = qA.y;
    Joints[jo + JO_FRAMEA + 2] = qA.z;
    Joints[jo + JO_FRAMEA + 3] = qA.w;
    Joints[jo + JO_FRAMEB] = qB.x;
    Joints[jo + JO_FRAMEB + 1] = qB.y;
    Joints[jo + JO_FRAMEB + 2] = qB.z;
    Joints[jo + JO_FRAMEB + 3] = qB.w;
    Joints[jo + JO_SWING] = a.w;
    Joints[jo + JO_TWISTMIN] = bb.w;
    Joints[jo + JO_TWISTMAX] = e.x;
    Joints[jo + JO_TWISTON] = ( mode & 1u ) != 0u ? 1.0 : 0.0;
    Joints[jo + JO_BREAK] = e.z;
    Joints[jo + JO_GENA] = asfloat( BodyU( A, BO_GEN ) );
    Joints[jo + JO_GENB] = asfloat( BodyU( B, BO_GEN ) );
    Joints[jo + JO_USER] = e.w;
    Joints[jo + JO_DRIVE_SCALE] = 1.0;
    Joints[jo + JO_TARGET + 3] = 1.0;
    Joints[jo + JO_ACTIVE] = 1.0;
    WakeBody( A );
    WakeBody( B );
}

/* ------------------------------------------------------------------ apply */
/* Replacing sets (transform, velocity, kinematic target, material, type, filter) on one body in one step: the last
   command in queue order wins, deterministically. During the destroy phase each such command raises its body's winner
   word (scratch SCR_FREE + 2 * MaxBodies + slot * MaxBodies + body, k + 1, atomic max); in the set phase only the
   command whose k + 1 is stored applies (and clears it for the next step). -1: not a replacing set. */
int SetWinnerSlot( uint op )
{
    if ( op == SGP_CMD_SET_TRANSFORM ) return 0;
    if ( op == SGP_CMD_SET_VELOCITY ) return 1;
    if ( op == SGP_CMD_SET_KINEMATIC ) return 2;
    if ( op == SGP_CMD_SET_MATERIAL ) return 3;
    if ( op == SGP_CMD_SET_TYPE ) return 4;
    if ( op == SGP_CMD_SET_FILTER ) return 5;
    return -1;
}
uint SetWinnerWord( int slot, uint b ) { return SCR_FREE + 2u * (uint)MaxBodies + (uint)slot * (uint)MaxBodies + b; }

/* Commands carry the GameObject's transform; the body is entity * offset (BodyExtra: the shape centre / principal frame
   of boxes with a centre, hulls and compounds), the inverse of what ExportTransforms does. */
void EntityToBody( uint b, inout float3 p, inout float4 r )
{
    float3 offPos = BodyExtra[b * 2].xyz;
    float4 offRot = BodyExtra[b * 2 + 1];
    p = p + B3RotateVector( r, offPos );
    r = B3NormalizeQuat( B3MulQuat( r, offRot ) );
}

void ApplyCommand( uint k, uint phase )
{
    uint4 h = CmdHead( k );
    uint op = h.x;
    int win = SetWinnerSlot( op );
    if ( phase == CMD_PHASE_DESTROY && win >= 0 && h.y < (uint)MaxBodies )
        InterlockedMax( Scratch[SetWinnerWord( win, h.y )], k + 1u );
    if ( CmdPhase( op, h.y ) != phase )
        return;

    uint b = h.y;
    float4 a = CmdVec( k, 0 );
    float4 v1 = CmdVec( k, 1 );
    if ( win >= 0 && b < (uint)MaxBodies )
    {
        uint w = SetWinnerWord( win, b );
        if ( Scratch[w] != k + 1u )
            return;   /* a later command for this body and kind wins */
        Scratch[w] = 0u;
    }

    if ( op == SGP_CMD_SPAWN )
    {
        if ( phase == CMD_PHASE_SPAWN )
            b = PopFreeSlot();
        if ( b >= MaxBodies )
        {
            InterlockedAdd( BpCounters[SGC_SPAWN_FAILED], 1u );
            CmdResults[k] = uint4( SGP_NONE, 0u, op, h.w );
            return;
        }
        InitBody( b, k );
        /* the ragdoll pool has its own high-water mark (SGC_RAG_HWM), so a ragdoll doesn't lift the live bodies' */
        uint ragBase = RagBase();
        if ( b >= ragBase )
            InterlockedMax( BpCounters[SGC_RAG_HWM], b - ragBase + 1u );
        else
            InterlockedMax( BpCounters[SGC_HWM], b + 1u );
        CmdResults[k] = uint4( b, BodyU( b, BO_GEN ), op, h.w );
        return;
    }

    if ( op == SGP_CMD_CREATE_JOINT )
    {
        uint j = b;
        uint jlim = BpCounters[SGC_JOINT_LIMIT];
        if ( j == SGP_NONE && jlim != 0u )
        {
            InterlockedAdd( BpCounters[SGC_JOINT_BUMP], 1u, j );
            if ( j >= jlim - 1u )
                j = SGP_NONE;
        }
        else if ( j == SGP_NONE )
            InterlockedAdd( BpCounters[SGC_JOINT_HWM], 1u, j );
        if ( j >= MaxJoints )
        {
            CmdResults[k] = uint4( SGP_NONE, 0u, op, asuint( CmdVec( k, 4 ).w ) );
            return;
        }
        InterlockedMax( BpCounters[SGC_JOINT_HWM], j + 1u );
        InitJoint( j, k );
        BpCounters[SGC_JOINT_DIRTY] = 1u;
        CmdResults[k] = uint4( j, 0u, op, asuint( CmdVec( k, 4 ).w ) );
        return;
    }

    if ( op == SGP_CMD_DESTROY_JOINT )
    {
        if ( b < MaxJoints )
        {
            Joints[b * JOINT_FLOATS + JO_ACTIVE] = 0.0;
            BpCounters[SGC_JOINT_DIRTY] = 1u;
        }
        CmdResults[k] = uint4( b, 0u, op, h.w );
        return;
    }

    if ( op == SGP_CMD_JOINT_PARAMS )
    {
        if ( b < MaxJoints && Joints[b * JOINT_FLOATS + JO_ACTIVE] > 0.5 )
        {
            uint jo = b * JOINT_FLOATS;
            float4 c2 = CmdVec( k, 2 );
            float4 c3 = CmdVec( k, 3 );
            if ( ( h.z & SGP_JOINT_SET_LIMITS ) != 0u )
            {
                Joints[jo + JO_FLAGS] = a.x;
                Joints[jo + JO_SWINGZ] = a.y;
                Joints[jo + JO_FRICTION] = a.z;
                Joints[jo + JO_BIAS_CAP] = max( c3.y, 0.0 );   /* > 0: limits ease in from this rate (ragdoll start) */
            }
            if ( ( h.z & SGP_JOINT_SET_DRIVE ) != 0u )
            {
                Joints[jo + JO_DRIVE_HZ] = v1.x;
                Joints[jo + JO_DRIVE_ZETA] = v1.y;
                Joints[jo + JO_DRIVE_MAX] = v1.z;
            }
            if ( ( h.z & SGP_JOINT_SET_TARGET ) != 0u && dot( c2, c2 ) > 1e-12 )
            {
                float4 q = B3NormalizeQuat( c2 );
                Joints[jo + JO_TARGET] = q.x;
                Joints[jo + JO_TARGET + 1] = q.y;
                Joints[jo + JO_TARGET + 2] = q.z;
                Joints[jo + JO_TARGET + 3] = q.w;
            }
            if ( ( h.z & SGP_JOINT_SET_SCALE ) != 0u )
                Joints[jo + JO_DRIVE_SCALE] = saturate( c3.x );
        }
        return;
    }

    if ( op == SGP_CMD_WAKE && b == SGP_NONE )
    {
        /* region wake: queued for the per-body WakeRegions pass */
        uint slot;
        InterlockedAdd( BpCounters[SGC_WAKES], 1u, slot );
        if ( slot < SGP_WAKE_CAP )
            Scratch[SCR_WAKE + slot] = k;
        return;
    }

    if ( b >= MaxBodies || !IsAlive( b ) )
        return;

    if ( op == SGP_CMD_DESTROY )
    {
        SetBodyF( b, BO_TYPE, -1.0 );
        SetBodyU( b, BO_GEN, BodyU( b, BO_GEN ) + 1u );
        StoreV3( b, BO_VEL, float3( 0.0, 0.0, 0.0 ) );
        StoreV3( b, BO_ANGVEL, float3( 0.0, 0.0, 0.0 ) );
        if ( h.z != SGP_DESTROY_KEEP_SLOT )
            PushFreeSlot( b );
        CmdResults[k] = uint4( b, 0u, op, h.w );
        return;
    }

    if ( op == SGP_CMD_SET_TRANSFORM )
    {
        float3 tp = a.xyz;
        float4 tq = dot( v1, v1 ) > 1e-12 ? B3NormalizeQuat( v1 ) : float4( 0.0, 0.0, 0.0, 1.0 );
        EntityToBody( b, tp, tq );
        StoreV3( b, BO_POS, tp );
        StoreQ( b, BO_ROT, tq );
        RefreshWorldInertia( b );
        WakeBody( b );
        return;
    }

    if ( op == SGP_CMD_SET_VELOCITY )
    {
        if ( BodyType( b ) != 0.0 )
        {
            StoreV3( b, BO_VEL, a.xyz );
            StoreV3( b, BO_ANGVEL, v1.xyz );
            WakeBody( b );
        }
        return;
    }

    if ( op == SGP_CMD_SET_KINEMATIC )
    {
        /* velocity that reaches the target at the end of this step; Finalize snaps exactly and zeroes it */
        float3 p = LoadV3( b, BO_POS );
        float4 q = LoadQ( b, BO_ROT );
        float4 offRot = BodyExtra[b * 2 + 1];
        float4 et = dot( v1, v1 ) > 1e-12 ? B3NormalizeQuat( v1 ) : B3MulQuat( q, float4( -offRot.xyz, offRot.w ) );
        float3 tpos = a.xyz;
        EntityToBody( b, tpos, et );   /* the GameObject's target -> the body's */
        a.xyz = tpos;
        float4 qt = et;
        if ( dot( qt, q ) < 0.0 )
            qt = -qt;
        float4 dq = B3MulQuat( qt, float4( -q.xyz, q.w ) );
        float s = length( dq.xyz );
        float angle = 2.0 * atan2( s, dq.w );
        float3 w = s > 1e-9 ? dq.xyz * ( angle / ( s * StepDt ) ) : float3( 0.0, 0.0, 0.0 );
        StoreV3( b, BO_VEL, ( a.xyz - p ) / StepDt );
        StoreV3( b, BO_ANGVEL, w );
        StoreV3( b, BO_KTPOS, a.xyz );
        StoreQ( b, BO_KTROT, qt );
        SetBodyU( b, BO_FLAGS, BodyU( b, BO_FLAGS ) | SGP_BODY_KTARGET );
        return;
    }

    if ( op == SGP_CMD_SET_MATERIAL )
    {
        SetBodyF( b, BO_FRICTION, a.x );
        SetBodyF( b, BO_RESTITUTION, a.y );
        SetBodyF( b, BO_GRAVSCALE, a.z );
        SetBodyF( b, BO_LINDAMP, a.w );
        SetBodyF( b, BO_ANGDAMP, v1.x );
        WakeBody( b );
        return;
    }

    if ( op == SGP_CMD_WAKE )
    {
        WakeBody( b );
        return;
    }

    if ( op == SGP_CMD_SET_TYPE )
    {
        uint t = min( h.z, 2u );
        if ( BodyShape( b ) == (float)SGP_SHAPE_MESH || BodyShape( b ) == (float)SGP_SHAPE_VOXEL )
            t = 0u;
        SetBodyF( b, BO_TYPE, (float)t );
        if ( t == 0u )
        {
            StoreV3( b, BO_VEL, float3( 0.0, 0.0, 0.0 ) );
            StoreV3( b, BO_ANGVEL, float3( 0.0, 0.0, 0.0 ) );
        }
        SetBodyF( b, BO_SLEEP, 0.0 );
        SetMassProperties( b, a.x );
        return;
    }

    if ( op == SGP_CMD_SET_FILTER )
    {
        SetBodyU( b, BO_GROUP, h.z );
        SetBodyU( b, BO_FILTER, asuint( a.x ) );
        if ( a.w > 0.5 && ( h.z & SGP_GROUP_RAGDOLL ) != 0u )
        {
            /* a ragdoll part's no-collide mask (a.y, a.z) */
            SetBodyU( b, BO_RAGMASK, asuint( a.y ) );
            SetBodyU( b, BO_RAGMASK + 1, asuint( a.z ) );
            if ( a.w > 1.0 )
            {
                /* a.w = inertia scale: light end parts (hands, feet, forearms) get the rotational inertia of a heavier
                   part (Strunk; Jolt's Ragdoll::Stabilize), which keeps their joints within limits through an impact */
                StoreV3( b, BO_INVI, LoadV3( b, BO_INVI ) / min( a.w, 8.0 ) );
                RefreshWorldInertia( b );
            }
        }
        return;
    }

    if ( op == SGP_CMD_SET_FLAGS )
    {
        uint f = ( BodyU( b, BO_FLAGS ) | ( h.z & ~SGP_BODY_KTARGET ) ) & ~( asuint( a.x ) & ~SGP_BODY_KTARGET );
        SetBodyU( b, BO_FLAGS, f );
        return;
    }

    /* phase 4: additive, atomic */
    if ( !IsDynamic( b ) )
        return;

    uint bo = b * B3_STRIDE;
    if ( op == SGP_CMD_APPLY_IMPULSE )
    {
        float invMass = BodyF( b, BO_INVMASS );
        float3 dv = invMass * a.xyz;
        AtomicAddBodyF( bo + BO_VEL, dv.x );
        AtomicAddBodyF( bo + BO_VEL + 1, dv.y );
        AtomicAddBodyF( bo + BO_VEL + 2, dv.z );
        if ( v1.w < 0.5 )
        {
            float3 r = v1.xyz - LoadV3( b, BO_POS );
            float3 dw = B3MulMV( LoadInvIW( b ), cross( r, a.xyz ) );
            AtomicAddBodyF( bo + BO_ANGVEL, dw.x );
            AtomicAddBodyF( bo + BO_ANGVEL + 1, dw.y );
            AtomicAddBodyF( bo + BO_ANGVEL + 2, dw.z );
        }
        WakeBody( b );
        return;
    }

    if ( op == SGP_CMD_APPLY_ANG_IMPULSE )
    {
        float3 dw = B3MulMV( LoadInvIW( b ), a.xyz );
        AtomicAddBodyF( bo + BO_ANGVEL, dw.x );
        AtomicAddBodyF( bo + BO_ANGVEL + 1, dw.y );
        AtomicAddBodyF( bo + BO_ANGVEL + 2, dw.z );
        WakeBody( b );
        return;
    }

    if ( op == SGP_CMD_APPLY_FORCE )
    {
        AtomicAddBodyF( bo + BO_FORCE, a.x );
        AtomicAddBodyF( bo + BO_FORCE + 1, a.y );
        AtomicAddBodyF( bo + BO_FORCE + 2, a.z );
        if ( v1.w < 0.5 )
        {
            float3 t = cross( v1.xyz - LoadV3( b, BO_POS ), a.xyz );
            AtomicAddBodyF( bo + BO_TORQUE, t.x );
            AtomicAddBodyF( bo + BO_TORQUE + 1, t.y );
            AtomicAddBodyF( bo + BO_TORQUE + 2, t.z );
        }
        WakeBody( b );
        return;
    }

    if ( op == SGP_CMD_APPLY_TORQUE )
    {
        AtomicAddBodyF( bo + BO_TORQUE, a.x );
        AtomicAddBodyF( bo + BO_TORQUE + 1, a.y );
        AtomicAddBodyF( bo + BO_TORQUE + 2, a.z );
        WakeBody( b );
        return;
    }
}

#endif
