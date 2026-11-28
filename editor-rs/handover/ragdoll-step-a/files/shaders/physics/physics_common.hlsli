/*
 * physics_common.hlsli — bindings, parameters, math and body accessors for the sgpu GPU physics kernels.
 *
 * Port of the s&box "GPU Box3D" solver (gpu_b3_solver_cs.shader) to standalone DXC -spirv HLSL. The math and
 * solver follow Box3D by Erin Catto: Copyright (c) 2026 Erin Catto, MIT License (see LICENSE-Box3D.txt).
 */
#ifndef SGPU_PHYSICS_COMMON_HLSLI
#define SGPU_PHYSICS_COMMON_HLSLI

#include "physics_layout.h"

/* ------------------------------------------------------------------ parameters (std140, float4/uint4 only)
   Keep in sync with sgp_params in src/physics/physics.c (static size check there). */
struct PhysParams
{
    uint4  counts0;     /* x maxBodies, y pairCap, z warmHashCap (pow2), w gridCap (pow2) */
    uint4  counts1;     /* x entryCap, y maxJoints, z cmdCap, w queryCap */
    uint4  counts2;     /* x sleepEnable, y sleepSteps, z meshCount, w solverMode (0 jacobi, 1 graph colour) */
    uint4  counts3;     /* x maxTris, y maxHulls (compound table offset in the hull buffer), z voxOn, w substeps */
    float4 gravity;     /* xyz gravity, w h (substep dt) */
    float4 step;        /* x invH, y dt (full step), z maxLinearSpeed, w maxAngularSpeed */
    float4 grid;        /* x cellSize, y invCellSize, z aabbInflate, w sleepVel */
    float4 contactSoft; /* xyz (biasRate, massScale, impulseScale), w contactSpeed */
    float4 staticSoft;  /* xyz, w restitutionThreshold */
    float4 jointSoft;   /* xyz, w unused */
    float4 vox0;        /* xyz voxel grid origin, w voxel size */
    uint4  vox1;        /* xyz voxel grid dims, w unused */
    float4 misc;        /* x linear slop, y speculative distance, z time, w unused */
};

[[vk::binding(SGP_B_PARAMS, 0)]] ConstantBuffer<PhysParams> P;

struct PhysPush
{
    uint4 u;            /* x useBias, y colour slot, z/w kernel specific */
    uint4 v;            /* kernel specific (export: dst offset, stride ...) */
};
[[vk::push_constant]] PhysPush Push;

[[vk::binding(SGP_B_BODIES, 0)]]        RWStructuredBuffer<float> Bodies;
[[vk::binding(SGP_B_AABBS, 0)]]         RWStructuredBuffer<float> Aabbs;
[[vk::binding(SGP_B_GRID_COUNT, 0)]]    RWStructuredBuffer<uint>  GridCount;
[[vk::binding(SGP_B_GRID_START, 0)]]    RWStructuredBuffer<uint>  GridStart;
[[vk::binding(SGP_B_GRID_ENTRIES, 0)]]  RWStructuredBuffer<uint>  GridEntries;
[[vk::binding(SGP_B_PAIRS, 0)]]         RWStructuredBuffer<uint>  Pairs;
[[vk::binding(SGP_B_COUNTERS, 0)]]      RWStructuredBuffer<uint>  BpCounters;
[[vk::binding(SGP_B_MANIFOLDS, 0)]]     RWStructuredBuffer<float> Manifolds;
[[vk::binding(SGP_B_CONSTRAINTS, 0)]]   RWStructuredBuffer<float> Constraints;
[[vk::binding(SGP_B_COLOR_LIST, 0)]]    RWStructuredBuffer<uint>  ColorList;
[[vk::binding(SGP_B_CONTRIB, 0)]]       RWStructuredBuffer<float> WarmImpulses;
[[vk::binding(SGP_B_BODY_MASK, 0)]]     RWStructuredBuffer<uint>  BodyColorMask;
[[vk::binding(SGP_B_HASH_KEYS, 0)]]     RWStructuredBuffer<uint>  HashKeys;
[[vk::binding(SGP_B_HASH_DATA, 0)]]     RWStructuredBuffer<float> HashData;
[[vk::binding(SGP_B_BODY_LIST, 0)]]     RWStructuredBuffer<uint>  BodyList;
[[vk::binding(SGP_B_MESH_TRIS, 0)]]     RWStructuredBuffer<float> MeshTris;     /* 9 floats per triangle (mesh local) */
[[vk::binding(SGP_B_MESH_NODES, 0)]]    RWStructuredBuffer<float4> MeshNodes;   /* 2 float4 per node: lo|first, hi|count */
[[vk::binding(SGP_B_MESH_INFO, 0)]]     RWStructuredBuffer<uint4> MeshInfo;     /* (nodeOffset, triOffset, triCount, nodeCount) */
[[vk::binding(SGP_B_JOINTS, 0)]]        RWStructuredBuffer<float> Joints;
[[vk::binding(SGP_B_JOINT_LISTS, 0)]]   RWStructuredBuffer<uint>  JointLists;
[[vk::binding(SGP_B_CMDS, 0)]]          RWStructuredBuffer<uint4> Cmds;
[[vk::binding(SGP_B_CMD_RESULTS, 0)]]   RWStructuredBuffer<uint4> CmdResults;
[[vk::binding(SGP_B_QUERIES, 0)]]       RWStructuredBuffer<uint4> Queries;
[[vk::binding(SGP_B_QUERY_RESULTS, 0)]] RWStructuredBuffer<uint4> QueryResults;
[[vk::binding(SGP_B_SCRATCH, 0)]]       RWStructuredBuffer<uint>  Scratch;
[[vk::binding(SGP_B_ARGS, 0)]]          RWStructuredBuffer<uint>  Args;
[[vk::binding(SGP_B_EXPORT, 0)]]        RWStructuredBuffer<uint>  ExportDst;
[[vk::binding(SGP_B_VOXELS, 0)]]        RWStructuredBuffer<uint>  Voxels;
[[vk::binding(SGP_B_BODY_EXTRA, 0)]]    RWStructuredBuffer<float4> BodyExtra;
[[vk::binding(SGP_B_HULLS, 0)]]         RWStructuredBuffer<float4> Hulls;
[[vk::binding(SGP_B_ISLANDS, 0)]]       RWStructuredBuffer<uint>   Islands;

/* ------------------------------------------------------------------ parameter names used by the ported code */
#define MaxBodies            ( P.counts0.x )
#define PairCap              ( (int)P.counts0.y )
#define HashCap              ( (int)P.counts0.z )
#define GridCap              ( P.counts0.w )
#define EntryCap             ( P.counts1.x )
#define MaxJoints            ( P.counts1.y )
#define CmdCap               ( P.counts1.z )
#define QueryCap             ( P.counts1.w )
#define SleepEnable          ( (int)P.counts2.x )
#define SleepSteps           ( (int)P.counts2.y )
#define MeshCount            ( P.counts2.z )
#define MaxTris              ( P.counts3.x )
#define VoxOn                ( (int)P.counts3.z )
#define Gravity              ( P.gravity.xyz )
#define H                    ( P.gravity.w )
#define InvH                 ( P.step.x )
#define StepDt               ( P.step.y )
#define MaxLinearSpeed       ( P.step.z )
#define MaxAngularSpeed      ( P.step.w )
#define CellSize             ( P.grid.x )
#define InvCellSize          ( P.grid.y )
#define AabbInflate          ( P.grid.z )
#define SleepVel             ( P.grid.w )
#define ContactSoft          ( P.contactSoft.xyz )
#define ContactSpeed         ( P.contactSoft.w )
#define StaticSoft           ( P.staticSoft.xyz )
#define RestitutionThreshold ( P.staticSoft.w )
#define JointSoft            ( P.jointSoft.xyz )
#define VoxOrigin            ( P.vox0.xyz )
#define VoxSize              ( P.vox0.w )
#define VoxDimX              ( (int)P.vox1.x )
#define VoxDimY              ( (int)P.vox1.y )
#define VoxDimZ              ( (int)P.vox1.z )
#define UseBias              ( (int)Push.u.x )
#define ColorSlot            ( (int)Push.u.y )
#define SegCap               PairCap
#define BodyCount            ( (int)BpCounters[SGC_HWM] )   /* live bodies [0, HWM), the ragdoll pool not included */

/* Per-body passes run BodyThreads() threads: thread t < HWM is body t, the rest walk the ragdoll pool's used span
   [RagBase, RagBase + RAG_HWM) (SGC_RAG_HWM: a ragdoll no longer lifts the HWM over the whole pool). */
uint RagBase()
{
    uint lim = BpCounters[SGC_ALLOC_LIMIT];
    return lim != 0u ? min( lim - 1u, (uint)MaxBodies ) : (uint)MaxBodies;
}
uint BodyThreads() { return BpCounters[SGC_HWM] + BpCounters[SGC_RAG_HWM]; }
uint BodyAt( uint t )
{
    uint h = BpCounters[SGC_HWM];
    return t < h ? t : RagBase() + ( t - h );
}
/* a slot a per-body pass covers (may be alive) */
bool BodyInRange( uint b ) { return b < BpCounters[SGC_HWM] || ( b - RagBase() ) < BpCounters[SGC_RAG_HWM]; }
#define PairCount            ( min( BpCounters[SGC_PAIRS], (uint)PairCap ) )

#define B3_STRIDE 64
#define B3_FLT_MIN 1.17549435e-38
#define B3_FLT_EPSILON 1.19209290e-7
#define B3_LINEAR_SLOP 0.005
#define B3_SPECULATIVE ( 4.0 * 0.005 )

/* pair words hold shape handles: body index (low 20 bits) | child index << 20 | SGP_SH_CHILD for compound children;
   the 2nd manifold of a (mesh, shape) pair carries SGP_PAIR_SUB on the A word. PairA/PairB give bodies. */
uint PairA( uint p ) { return Pairs[p * 2] & SGP_SH_BODY_MASK; }
uint PairB( uint p ) { return Pairs[p * 2 + 1] & SGP_SH_BODY_MASK; }
uint PairHA( uint p ) { return Pairs[p * 2] & ~SGP_PAIR_SUB; }
uint PairHB( uint p ) { return Pairs[p * 2 + 1]; }
bool PairSub( uint p ) { return ( Pairs[p * 2] & SGP_PAIR_SUB ) != 0u; }

/* ------------------------------------------------------------------ math (Box3D math_functions.h port) */
struct M3
{
    float3 cx;
    float3 cy;
    float3 cz;
};

float3 LoadV3( uint b, uint o )
{
    uint k = b * B3_STRIDE + o;
    return float3( Bodies[k], Bodies[k + 1], Bodies[k + 2] );
}

void StoreV3( uint b, uint o, float3 v )
{
    uint k = b * B3_STRIDE + o;
    Bodies[k] = v.x;
    Bodies[k + 1] = v.y;
    Bodies[k + 2] = v.z;
}

float4 LoadQ( uint b, uint o )
{
    uint k = b * B3_STRIDE + o;
    return float4( Bodies[k], Bodies[k + 1], Bodies[k + 2], Bodies[k + 3] );
}

void StoreQ( uint b, uint o, float4 q )
{
    uint k = b * B3_STRIDE + o;
    Bodies[k] = q.x;
    Bodies[k + 1] = q.y;
    Bodies[k + 2] = q.z;
    Bodies[k + 3] = q.w;
}

float BodyF( uint b, uint o ) { return Bodies[b * B3_STRIDE + o]; }
uint  BodyU( uint b, uint o ) { return asuint( Bodies[b * B3_STRIDE + o] ); }
void  SetBodyF( uint b, uint o, float v ) { Bodies[b * B3_STRIDE + o] = v; }
void  SetBodyU( uint b, uint o, uint v ) { Bodies[b * B3_STRIDE + o] = asfloat( v ); }
float BodyType( uint b ) { return Bodies[b * B3_STRIDE + BO_TYPE]; }
float BodyShape( uint b ) { return Bodies[b * B3_STRIDE + BO_SHAPE]; }
/* pair ordering rank: sphere 0, capsule 1, box 2, hull 3, mesh 4, voxel 5 (higher rank is pair side A) */
float ShapeRank( float s ) { return s == 5.0 ? 3.0 : ( s == 3.0 ? 4.0 : ( s == 4.0 ? 5.0 : s ) ); }

/* world inverse inertia: three columns at vec4 boundaries (w holds other fields) */
M3 LoadInvIW( uint b )
{
    M3 m;
    m.cx = LoadV3( b, BO_INVIW0 );
    m.cy = LoadV3( b, BO_INVIW1 );
    m.cz = LoadV3( b, BO_INVIW2 );
    return m;
}

void StoreInvIW( uint b, M3 m )
{
    StoreV3( b, BO_INVIW0, m.cx );
    StoreV3( b, BO_INVIW1, m.cy );
    StoreV3( b, BO_INVIW2, m.cz );
}

/* local inverse inertia (principal axes, diagonal) */
M3 LoadInvILocal( uint b )
{
    float3 d = LoadV3( b, BO_INVI );
    M3 m;
    m.cx = float3( d.x, 0.0, 0.0 );
    m.cy = float3( 0.0, d.y, 0.0 );
    m.cz = float3( 0.0, 0.0, d.z );
    return m;
}

float3 B3RotateVector( float4 q, float3 v )
{
    float3 t1 = cross( q.xyz, v );
    float3 t2 = t1 + q.w * v;
    float3 t3 = cross( q.xyz, t2 );
    return v + 2.0 * t3;
}

float3 B3InvRotateVector( float4 q, float3 v )
{
    float3 t1 = cross( q.xyz, v );
    float3 t2 = t1 - q.w * v;
    float3 t3 = cross( q.xyz, t2 );
    return v + 2.0 * t3;
}

float4 B3MulQuat( float4 q1, float4 q2 )
{
    float3 t1 = cross( q1.xyz, q2.xyz );
    float3 t2 = t1 + q1.w * q2.xyz;
    float3 t3 = t2 + q2.w * q1.xyz;
    return float4( t3, q1.w * q2.w - dot( q1.xyz, q2.xyz ) );
}

float4 B3InvMulQuat( float4 q1, float4 q2 )
{
    float3 t1 = cross( q2.xyz, q1.xyz );
    float3 t2 = t1 + q1.w * q2.xyz;
    float3 t3 = t2 - q2.w * q1.xyz;
    return float4( t3, q1.w * q2.w + dot( q1.xyz, q2.xyz ) );
}

float4 B3NormalizeQuat( float4 q )
{
    float lengthSq = dot( q, q );
    if ( lengthSq > 1000.0 * B3_FLT_MIN )
    {
        float s = 1.0 / sqrt( lengthSq );
        return s * q;
    }

    return float4( 0.0, 0.0, 0.0, 1.0 );
}

float4 B3IntegrateRotation( float4 q1, float3 dr )
{
    float4 qd = float4( 0.5 * dr, 0.0 );
    qd = B3MulQuat( qd, q1 );
    return B3NormalizeQuat( q1 + qd );
}

float B3Det( M3 m )
{
    return dot( m.cx, cross( m.cy, m.cz ) );
}

float3 B3MulMV( M3 m, float3 a )
{
    return m.cx * a.x + m.cy * a.y + m.cz * a.z;
}

M3 B3MulMM( M3 a, M3 b )
{
    M3 o;
    o.cx = B3MulMV( a, b.cx );
    o.cy = B3MulMV( a, b.cy );
    o.cz = B3MulMV( a, b.cz );
    return o;
}

M3 B3Transpose( M3 m )
{
    M3 o;
    o.cx = float3( m.cx.x, m.cy.x, m.cz.x );
    o.cy = float3( m.cx.y, m.cy.y, m.cz.y );
    o.cz = float3( m.cx.z, m.cy.z, m.cz.z );
    return o;
}

M3 B3InvertMatrix( M3 m )
{
    M3 o;
    o.cx = float3( 0.0, 0.0, 0.0 );
    o.cy = float3( 0.0, 0.0, 0.0 );
    o.cz = float3( 0.0, 0.0, 0.0 );

    float det = B3Det( m );
    if ( abs( det ) > 1000.0 * B3_FLT_MIN )
    {
        float invDet = 1.0 / det;
        o.cx = invDet * cross( m.cy, m.cz );
        o.cy = invDet * cross( m.cz, m.cx );
        o.cz = invDet * cross( m.cx, m.cy );
        o = B3Transpose( o );
    }

    return o;
}

float3 B3Solve3( M3 m, float3 a )
{
    float det = B3Det( m );
    if ( abs( det ) > 1000.0 * B3_FLT_MIN )
    {
        float invDet = 1.0 / det;
        float3 sx = cross( m.cy, m.cz );
        float3 sy = cross( m.cz, m.cx );
        float3 sz = cross( m.cx, m.cy );
        return float3( invDet * dot( sx, a ), invDet * dot( sy, a ), invDet * dot( sz, a ) );
    }

    return float3( 0.0, 0.0, 0.0 );
}

M3 B3MakeMatrixFromQuat( float4 q )
{
    float xx = q.x * q.x;
    float yy = q.y * q.y;
    float zz = q.z * q.z;
    float xy = q.x * q.y;
    float xz = q.x * q.z;
    float xw = q.x * q.w;
    float yz = q.y * q.z;
    float yw = q.y * q.w;
    float zw = q.z * q.w;

    M3 m;
    m.cx = float3( 1.0 - 2.0 * ( yy + zz ), 2.0 * ( xy + zw ), 2.0 * ( xz - yw ) );
    m.cy = float3( 2.0 * ( xy - zw ), 1.0 - 2.0 * ( xx + zz ), 2.0 * ( yz + xw ) );
    m.cz = float3( 2.0 * ( xz + yw ), 2.0 * ( yz - xw ), 1.0 - 2.0 * ( xx + yy ) );
    return m;
}

float3 B3NormalizeV( float3 a )
{
    float lengthSquared = a.x * a.x + a.y * a.y + a.z * a.z;
    if ( lengthSquared > 1000.0 * B3_FLT_MIN )
    {
        float s = 1.0 / sqrt( lengthSquared );
        return float3( s * a.x, s * a.y, s * a.z );
    }

    return float3( 0.0, 0.0, 0.0 );
}

M3 AddM3( M3 a, M3 b )
{
    M3 o;
    o.cx = a.cx + b.cx;
    o.cy = a.cy + b.cy;
    o.cz = a.cz + b.cz;
    return o;
}

float3 SafeInv( float3 d )
{
    float3 s = select( d >= 0.0, float3( 1e-20, 1e-20, 1e-20 ), float3( -1e-20, -1e-20, -1e-20 ) );
    return 1.0 / select( abs( d ) > 1e-20, d, s );
}

/* ------------------------------------------------------------------ shape handles (a body, or one child of a compound)
   Compound records live in the hull buffer: table Hulls[MaxHulls + id] = uint4(base, children, 0, 0); record
   [base] (volume, bounding radius, inner radius, 0), [base + 1] unit-density principal inertia, then per child
   3 float4: (pos.xyz, asfloat(kind)), rotation, (dims.xyz, asfloat(hull id)), all in the body frame. */
#define MaxHulls ( P.counts3.y )
uint ShBody( uint h ) { return h & SGP_SH_BODY_MASK; }
bool ShIsChild( uint h ) { return ( h & SGP_SH_CHILD ) != 0u; }
uint ShChildRec( uint h )
{
    uint b = h & SGP_SH_BODY_MASK;
    uint4 t = asuint( Hulls[MaxHulls + asuint( Bodies[b * B3_STRIDE + BO_MESH] )] );
    return t.x + 2u + 3u * ( ( h >> SGP_SH_CHILD_SHIFT ) & SGP_SH_CHILD_MAX_MASK );
}
uint CompoundChildCount( uint b ) { return asuint( Hulls[MaxHulls + asuint( Bodies[b * B3_STRIDE + BO_MESH] )] ).y; }
uint ShChild( uint b, uint k ) { return b | ( k << SGP_SH_CHILD_SHIFT ) | SGP_SH_CHILD; }
uint CompoundRecord( uint id ) { return asuint( Hulls[MaxHulls + id] ).x; }

float3 ShPos( uint h )
{
    uint b = h & SGP_SH_BODY_MASK;
    float3 p = float3( Bodies[b * B3_STRIDE + BO_POS], Bodies[b * B3_STRIDE + BO_POS + 1], Bodies[b * B3_STRIDE + BO_POS + 2] );
    if ( !ShIsChild( h ) )
        return p;
    float4 q = float4( Bodies[b * B3_STRIDE + BO_ROT], Bodies[b * B3_STRIDE + BO_ROT + 1], Bodies[b * B3_STRIDE + BO_ROT + 2], Bodies[b * B3_STRIDE + BO_ROT + 3] );
    float3 cp = Hulls[ShChildRec( h )].xyz;
    float3 t1 = cross( q.xyz, cp );
    float3 t2 = t1 + q.w * cp;
    return p + cp + 2.0 * cross( q.xyz, t2 );
}

float4 ShRot( uint h )
{
    uint b = h & SGP_SH_BODY_MASK;
    float4 q = float4( Bodies[b * B3_STRIDE + BO_ROT], Bodies[b * B3_STRIDE + BO_ROT + 1], Bodies[b * B3_STRIDE + BO_ROT + 2], Bodies[b * B3_STRIDE + BO_ROT + 3] );
    if ( !ShIsChild( h ) )
        return q;
    float4 c = Hulls[ShChildRec( h ) + 1];
    float3 t1 = cross( q.xyz, c.xyz );
    return float4( t1 + q.w * c.xyz + c.w * q.xyz, q.w * c.w - dot( q.xyz, c.xyz ) );
}

float ShKind( uint h )
{
    if ( !ShIsChild( h ) )
        return Bodies[( h & SGP_SH_BODY_MASK ) * B3_STRIDE + BO_SHAPE];
    return (float)asuint( Hulls[ShChildRec( h )].w );
}

float3 ShDims( uint h )
{
    uint b = h & SGP_SH_BODY_MASK;
    if ( !ShIsChild( h ) )
        return float3( Bodies[b * B3_STRIDE + BO_DIMS], Bodies[b * B3_STRIDE + BO_DIMS + 1], Bodies[b * B3_STRIDE + BO_DIMS + 2] );
    return Hulls[ShChildRec( h ) + 2].xyz;
}

uint ShMeshId( uint h )
{
    if ( !ShIsChild( h ) )
        return asuint( Bodies[( h & SGP_SH_BODY_MASK ) * B3_STRIDE + BO_MESH] );
    return asuint( Hulls[ShChildRec( h ) + 2].w );
}

/* ------------------------------------------------------------------ body state */
bool IsAsleep( uint b )
{
    return SleepEnable != 0 && Bodies[b * B3_STRIDE + BO_SLEEP] >= (float)SleepSteps;
}

bool IsDynamic( uint b ) { return Bodies[b * B3_STRIDE + BO_TYPE] == 2.0; }
bool IsKinematic( uint b ) { return Bodies[b * B3_STRIDE + BO_TYPE] == 1.0; }
bool IsAlive( uint b ) { return Bodies[b * B3_STRIDE + BO_TYPE] >= 0.0; }

/* moves during the step (its deltaPosition/deltaRotation are meaningful) */
bool IsMoving( uint b )
{
    float t = Bodies[b * B3_STRIDE + BO_TYPE];
    return t == 1.0 || ( t == 2.0 && !IsAsleep( b ) );
}

/* Float atomic add through compare-exchange on a uint alias of the body buffer (DXC -spirv has no float CAS;
   aliasing one storage buffer binding with two element types is legal SPIR-V/Vulkan). */
[[vk::binding(SGP_B_BODIES, 0)]] RWStructuredBuffer<uint> BodiesU;

void AtomicAddBodyF( uint idx, float v )
{
    if ( v == 0.0 )
        return;
    uint cur = BodiesU[idx];
    [loop]
    for ( int i = 0; i < 64; ++i )
    {
        uint want = asuint( asfloat( cur ) + v );
        uint orig;
        InterlockedCompareExchange( BodiesU[idx], cur, want, orig );
        if ( orig == cur )
            return;
        cur = orig;
    }
}

#endif
