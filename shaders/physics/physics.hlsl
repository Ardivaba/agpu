/*
 * physics.hlsl — every kernel of the sgpu GPU rigid-body pipeline, one entry point per pass (compiled one
 * pipeline per entry so trivial passes don't pay the narrowphase's register pressure). Dispatch order and
 * buffer layouts: src/physics/README.md. Shared ABI: physics_layout.h.
 *
 * Port of the s&box GPU Box3D solver; Box3D (c) 2026 Erin Catto, MIT License (see LICENSE-Box3D.txt).
 */
#include "physics_common.hlsli"
#include "physics_integrate.hlsli"
#include "physics_collide.hlsli"
#include "physics_solver.hlsli"
#include "physics_cmd.hlsli"
#include "physics_query.hlsli"
#include "physics_ragdoll.hlsli"

#define TG 64

/* ================================================================== commands */

/* host-written commands / queries (staged in the ExportDst binding, Push.u.z records) appended to the GPU queues */
[numthreads( TG, 1, 1 )]
void CmdAppendHost( uint3 id : SV_DispatchThreadID )
{
    /* order-preserving: slot = current count + index; CmdPrep adds the batch size afterwards */
    if ( id.x >= Push.u.z )
        return;
    uint k = Cmds[0].x + id.x;
    if ( k >= CmdCap )
    {
        InterlockedAdd( Cmds[0].z, 1u );
        return;
    }
    [unroll]
    for ( uint w = 0; w < SGP_CMD_WORDS4; ++w )
    {
        uint s = ( id.x * SGP_CMD_WORDS4 + w ) * 4;
        Cmds[1 + k * SGP_CMD_WORDS4 + w] = uint4( ExportDst[s], ExportDst[s + 1], ExportDst[s + 2], ExportDst[s + 3] );
    }
}

[numthreads( TG, 1, 1 )]
void QueryAppendHost( uint3 id : SV_DispatchThreadID )
{
    if ( id.x >= Push.u.z )
        return;
    uint k = Queries[0].x + id.x;
    if ( k >= QueryCap )
    {
        InterlockedAdd( Queries[0].z, 1u );
        return;
    }
    [unroll]
    for ( uint w = 0; w < SGP_QUERY_WORDS4; ++w )
    {
        uint s = ( id.x * SGP_QUERY_WORDS4 + w ) * 4;
        Queries[1 + k * SGP_QUERY_WORDS4 + w] = uint4( ExportDst[s], ExportDst[s + 1], ExportDst[s + 2], ExportDst[s + 3] );
    }
}

/* 1 thread: indirect args for the command phases, bookkeeping */
[numthreads( 1, 1, 1 )]
void CmdPrep( uint3 id : SV_DispatchThreadID )
{
    Cmds[0].x = min( Cmds[0].x + Push.u.z, CmdCap + 1u );   /* host batch appended by CmdAppendHost */
    uint n = CmdCount();
    Args[SGA_CMDS * 4 + 0] = ( n + TG - 1 ) / TG;
    Args[SGA_CMDS * 4 + 1] = 1;
    Args[SGA_CMDS * 4 + 2] = 1;
    BpCounters[SGC_CMDS] = n;
    BpCounters[SGC_WAKES] = 0;
}

[numthreads( TG, 1, 1 )]
void CmdApply( uint3 id : SV_DispatchThreadID )
{
    if ( id.x < CmdCount() )
        ApplyCommand( id.x, Push.u.z );
}

/* per body: region wakes queued by commands */
[numthreads( TG, 1, 1 )]
void CmdWakeRegions( uint3 id : SV_DispatchThreadID )
{
    uint n = min( BpCounters[SGC_WAKES], (uint)SGP_WAKE_CAP );
    if ( n == 0 || id.x >= BodyThreads() )
        return;
    uint b = BodyAt( id.x );
    if ( !IsDynamic( b ) )
        return;
    float3 p = LoadV3( b, BO_POS );
    [loop]
    for ( uint i = 0; i < n; ++i )
    {
        uint k = Scratch[SCR_WAKE + i];
        float3 lo = CmdVec( k, 0 ).xyz;
        float3 hi = CmdVec( k, 1 ).xyz;
        if ( all( p >= min( lo, hi ) ) && all( p <= max( lo, hi ) ) )
            SetBodyF( b, BO_SLEEP, 0.0 );
    }
}

/* 1 thread: clear the queue, clamp allocators, write per-step indirect args */
[numthreads( 1, 1, 1 )]
void CmdFinish( uint3 id : SV_DispatchThreadID )
{
    BpCounters[SGC_CMD_DROPPED] += Cmds[0].z;
    Cmds[0] = uint4( 0u, CmdCap, 0u, Cmds[0].w + 1u );
    if ( (int)BpCounters[SGC_FREE_TOP] < 0 )
        BpCounters[SGC_FREE_TOP] = 0;
    if ( BpCounters[SGC_FREE_TOP] > MaxBodies )
        BpCounters[SGC_FREE_TOP] = MaxBodies;
    uint ragBase = RagBase();
    if ( BpCounters[SGC_HWM] > ragBase )
        BpCounters[SGC_HWM] = ragBase;
    if ( BpCounters[SGC_JOINT_HWM] > MaxJoints )
        BpCounters[SGC_JOINT_HWM] = MaxJoints;

    /* the ragdoll pool's used span shrinks back to the highest block in use (the free block stack holds the rest;
       this step's despawns and starts are already applied) */
    uint ragHwm = min( BpCounters[SGC_RAG_HWM], (uint)MaxBodies - ragBase );
    uint nblk = BpCounters[SGC_RAG_BLOCKS], bs = BpCounters[SGC_RAG_BLOCK_SIZE];
    if ( BpCounters[SGC_RAG_ACTIVE] == 0u || (int)BpCounters[SGC_RAG_ACTIVE] < 0 )
        ragHwm = 0u;
    else if ( nblk > 0u && nblk <= 256u )
    {
        uint freeMask[8] = { 0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u };
        uint top = min( BpCounters[SGC_RAG_FREE_TOP], nblk );
        [loop]
        for ( uint i = 0; i < top; ++i )
        {
            uint blk = Scratch[SCR_FREE + MaxBodies + i];
            if ( blk < nblk )
                freeMask[blk >> 5] |= 1u << ( blk & 31u );
        }
        uint used = 0u;
        [loop]
        for ( int w = 7; w >= 0 && used == 0u; --w )
        {
            uint m = ~freeMask[w];
            uint lo = (uint)w * 32u;
            if ( lo >= nblk )
                continue;
            if ( nblk - lo < 32u )
                m &= ( 1u << ( nblk - lo ) ) - 1u;
            if ( m != 0u )
                used = lo + firstbithigh( m ) + 1u;
        }
        ragHwm = min( ragHwm, used * bs );
    }
    BpCounters[SGC_RAG_HWM] = ragHwm;

    uint nb = BpCounters[SGC_HWM] + ragHwm;
    Args[SGA_BODIES * 4 + 0] = ( nb + TG - 1 ) / TG;
    Args[SGA_BODIES * 4 + 1] = 1;
    Args[SGA_BODIES * 4 + 2] = 1;
    uint nj = BpCounters[SGC_JOINT_HWM];
    Args[SGA_JOINTS * 4 + 0] = ( nj + TG - 1 ) / TG;
    Args[SGA_JOINTS * 4 + 1] = 1;
    Args[SGA_JOINTS * 4 + 2] = 1;
    bool dirty = BpCounters[SGC_JOINT_DIRTY] != 0u && nj > 0u;
    Args[SGA_RECOLOR_B * 4 + 0] = dirty ? ( max( nb, nj ) + TG - 1 ) / TG : 0u;
    Args[SGA_RECOLOR_B * 4 + 1] = 1;
    Args[SGA_RECOLOR_B * 4 + 2] = 1;
    Args[SGA_RECOLOR_J * 4 + 0] = dirty ? ( nj + TG - 1 ) / TG : 0u;
    Args[SGA_RECOLOR_J * 4 + 1] = 1;
    Args[SGA_RECOLOR_J * 4 + 2] = 1;
}

/* ================================================================== broadphase: hashed uniform grid, counting sort */

int3 CellCoord( float3 v )
{
    return (int3)floor( v * InvCellSize );
}

uint CellHash( int3 c )
{
    return ( ( (uint)c.x * 73856093u ) ^ ( (uint)c.y * 19349663u ) ^ ( (uint)c.z * 83492791u ) ) & ( GridCap - 1u );
}

void StoreAabb( uint b, float3 lo, float3 hi )
{
    uint k = b * 6;
    Aabbs[k] = lo.x;
    Aabbs[k + 1] = lo.y;
    Aabbs[k + 2] = lo.z;
    Aabbs[k + 3] = hi.x;
    Aabbs[k + 4] = hi.y;
    Aabbs[k + 5] = hi.z;
}

void LoadAabb( uint b, out float3 lo, out float3 hi )
{
    uint k = b * 6;
    lo = float3( Aabbs[k], Aabbs[k + 1], Aabbs[k + 2] );
    hi = float3( Aabbs[k + 3], Aabbs[k + 4], Aabbs[k + 5] );
}

float3 RotExtent( float4 q, float3 h )
{
    M3 r = B3MakeMatrixFromQuat( q );
    return float3(
        abs( r.cx.x ) * h.x + abs( r.cy.x ) * h.y + abs( r.cz.x ) * h.z,
        abs( r.cx.y ) * h.x + abs( r.cy.y ) * h.y + abs( r.cz.y ) * h.z,
        abs( r.cx.z ) * h.x + abs( r.cy.z ) * h.y + abs( r.cz.z ) * h.z );
}

/* fat AABB (+ inflate, + velocity sweep for moving bodies) as the source's BuildAabb; meshes use their BVH root */
void BuildAabb( uint b )
{
    float3 p = LoadV3( b, BO_POS );
    float4 q = LoadQ( b, BO_ROT );
    float shapeKind = BodyShape( b );
    float3 d = LoadV3( b, BO_DIMS );

    float3 c = p;
    float3 extent;
    if ( shapeKind == 2.0 )
    {
        extent = RotExtent( q, d );
    }
    else if ( shapeKind == 1.0 )
    {
        float3 axis = B3RotateVector( q, float3( 0.0, d.y, 0.0 ) );
        extent = abs( axis ) + d.x;
    }
    else if ( shapeKind == 3.0 )
    {
        uint4 info = MeshInfo[BodyU( b, BO_MESH )];
        float4 rlo = MeshNodes[info.x * 2];
        float4 rhi = MeshNodes[info.x * 2 + 1];
        float3 lc = 0.5 * ( rlo.xyz + rhi.xyz );
        c = p + B3RotateVector( q, lc );
        extent = RotExtent( q, 0.5 * ( rhi.xyz - rlo.xyz ) );
    }
    else if ( shapeKind == 6.0 )
    {
        float3 ulo = float3( 3.4e38, 3.4e38, 3.4e38 ), uhi = -ulo;
        uint nc = CompoundChildCount( b );
        [loop]
        for ( uint k = 0; k < nc; ++k )
        {
            float3 clo, chi;
            ShBounds( ShChild( b, k ), clo, chi );
            ulo = min( ulo, clo );
            uhi = max( uhi, chi );
        }
        c = 0.5 * ( ulo + uhi );
        extent = 0.5 * ( uhi - ulo );
    }
    else if ( shapeKind == 5.0 )
    {
        float3 blo, bhi;
        CvBounds( MakeConvex( b ), q, blo, bhi );
        c = p + 0.5 * ( blo + bhi );
        extent = 0.5 * ( bhi - blo );
    }
    else if ( shapeKind == 4.0 )
    {
        float3 size = float3( (float)VoxDimX, (float)VoxDimY, (float)VoxDimZ ) * VoxSize;
        c = VoxOrigin + 0.5 * size;
        extent = 0.5 * size;
    }
    else
    {
        extent = float3( d.x, d.x, d.x );
    }

    extent += AabbInflate;

    float3 lo = c - extent;
    float3 hi = c + extent;
    if ( BodyType( b ) >= 1.0 )
    {
        float3 travel = LoadV3( b, BO_VEL ) * StepDt;
        lo += min( travel, float3( 0.0, 0.0, 0.0 ) );
        hi += max( travel, float3( 0.0, 0.0, 0.0 ) );
    }
    StoreAabb( b, lo, hi );
}

/* dedupe: does an earlier cell of [c0, c1] (x fastest) hash to the same bucket? */
bool HashSeenBefore( int3 c0, int3 c1, int3 c, uint h )
{
    [loop]
    for ( int z = c0.z; z <= c.z; ++z )
    {
        [loop]
        for ( int y = c0.y; y <= c1.y; ++y )
        {
            [loop]
            for ( int x = c0.x; x <= c1.x; ++x )
            {
                if ( z == c.z && ( y > c.y || ( y == c.y && x >= c.x ) ) )
                    return false;
                if ( CellHash( int3( x, y, z ) ) == h )
                    return true;
            }
        }
    }
    return false;
}

/* 1 group: zero per-step counters */
[numthreads( TG, 1, 1 )]
void ResetCounters( uint3 id : SV_DispatchThreadID )
{
    uint i = id.x;
    if ( i < COLOR_SLOTS )
        BpCounters[SGC_COLOR_COUNT + i] = 0u;
    if ( i == 0 )
    {
        BpCounters[SGC_PAIRS] = 0u;
        BpCounters[SGC_GRID_OVERFLOW] = 0u;
        BpCounters[SGC_PAIR_OVERFLOW] = 0u;
        BpCounters[SGC_LARGE_COUNT] = 0u;
        BpCounters[SGC_COLOR_OVERFLOW] = 0u;
        BpCounters[SGC_LARGE_OVERFLOW] = 0u;
        BpCounters[SGC_LIST_OVERFLOW] = 0u;
        BpCounters[SGC_CONTACTS] = 0u;
        BpCounters[SGC_COLOR_LATE] = 0u;
        BpCounters[SGC_ALIVE] = 0u;
        BpCounters[SGC_AWAKE] = 0u;
        BpCounters[SGC_STEP] += 1u;
    }
}

/* per body: AABB, large-list or grid cell counts, per-step resets, alive/awake stats */
[numthreads( TG, 1, 1 )]
void BroadCount( uint3 id : SV_DispatchThreadID )
{
    if ( id.x >= BodyThreads() )
        return;
    uint b = BodyAt( id.x );
    BodyColorMask[b] = 0u;
    BodyList[b * BODY_LIST_CAP] = 0u;       /* graph colouring: the Jones-Plassmann round keys (COLOR_PRIO) */
    BodyList[b * BODY_LIST_CAP + 1] = 0u;

    bool alive = IsAlive( b );
    bool awake = alive && IsDynamic( b ) && !IsAsleep( b );
#ifdef SGPU_NO_WAVE   /* a GPU without subgroup operations (the iOS simulator): one atomic per lane */
    if ( alive ) InterlockedAdd( BpCounters[SGC_ALIVE], 1u );
    if ( awake ) InterlockedAdd( BpCounters[SGC_AWAKE], 1u );
#else
    uint na = WaveActiveCountBits( alive );
    uint nw = WaveActiveCountBits( awake );
    if ( WaveIsFirstLane() )
    {
        InterlockedAdd( BpCounters[SGC_ALIVE], na );
        InterlockedAdd( BpCounters[SGC_AWAKE], nw );
    }
#endif

    float4 extra = BodyExtra[b * 2];
    if ( !alive )
    {
        BodyExtra[b * 2] = float4( extra.xyz, 0.0 );
        StoreAabb( b, float3( 1e30, 1e30, 1e30 ), float3( -1e30, -1e30, -1e30 ) );
        return;
    }

    BuildAabb( b );
    float3 lo, hi;
    LoadAabb( b, lo, hi );
    int3 c0 = CellCoord( lo );
    int3 c1 = CellCoord( hi );
    float3 span = float3( c1 - c0 ) + 1.0;
    float cells = span.x * span.y * span.z;

    if ( cells > (float)SGP_LARGE_CELLS || BodyShape( b ) == 3.0 || BodyShape( b ) == 4.0 )   /* meshes, voxels */
    {
        uint slot;
        InterlockedAdd( BpCounters[SGC_LARGE_COUNT], 1u, slot );
        if ( slot < SGP_LARGE_CAP )
        {
            Scratch[SCR_LARGE + slot] = b;
            BodyExtra[b * 2] = float4( extra.xyz, 1.0 );
            return;
        }
        InterlockedOr( BpCounters[SGC_LARGE_OVERFLOW], 1u );
        if ( cells > 4096.0 )
        {
            BodyExtra[b * 2] = float4( extra.xyz, 2.0 );   /* dropped from the broadphase */
            return;
        }
    }

    BodyExtra[b * 2] = float4( extra.xyz, 0.0 );
    bool dedupe = cells <= (float)SGP_LARGE_CELLS;
    [loop]
    for ( int z = c0.z; z <= c1.z; ++z )
    {
        [loop]
        for ( int y = c0.y; y <= c1.y; ++y )
        {
            [loop]
            for ( int x = c0.x; x <= c1.x; ++x )
            {
                uint h = CellHash( int3( x, y, z ) );
                if ( dedupe && HashSeenBefore( c0, c1, int3( x, y, z ), h ) )
                    continue;
                InterlockedAdd( GridCount[h], 1u );
            }
        }
    }
}

/* exclusive scan of GridCount[0, GridCap) into GridStart: blocks of SGP_SCAN_BLOCK, 256 threads x 4 */
groupshared uint gs_scan[256];

uint BlockScan256( uint gi, uint v )
{
    gs_scan[gi] = v;
    GroupMemoryBarrierWithGroupSync();
    [unroll]
    for ( uint off = 1; off < 256; off <<= 1 )
    {
        uint add = gi >= off ? gs_scan[gi - off] : 0u;
        GroupMemoryBarrierWithGroupSync();
        gs_scan[gi] += add;
        GroupMemoryBarrierWithGroupSync();
    }
    return gs_scan[gi] - v;   /* exclusive */
}

[numthreads( 256, 1, 1 )]
void ScanBlocks( uint3 gid : SV_GroupID, uint3 gtid : SV_GroupThreadID )
{
    uint base = gid.x * SGP_SCAN_BLOCK + gtid.x * 4;
    uint v[4];
    uint sum = 0;
    [unroll]
    for ( int i = 0; i < 4; ++i )
    {
        v[i] = base + i < GridCap ? GridCount[base + i] : 0u;
        sum += v[i];
    }
    uint pre = BlockScan256( gtid.x, sum );
    [unroll]
    for ( int k = 0; k < 4; ++k )
    {
        if ( base + k < GridCap )
            GridStart[base + k] = pre;
        pre += v[k];
    }
    if ( gtid.x == 255 )
        Scratch[SCR_BLOCKSUMS + gid.x] = pre;
}

[numthreads( 256, 1, 1 )]
void ScanSums( uint3 gtid : SV_GroupThreadID )
{
    uint nblocks = ( GridCap + SGP_SCAN_BLOCK - 1 ) / SGP_SCAN_BLOCK;
    uint base = gtid.x * 4;
    uint v[4];
    uint sum = 0;
    [unroll]
    for ( int i = 0; i < 4; ++i )
    {
        v[i] = base + i < nblocks ? Scratch[SCR_BLOCKSUMS + base + i] : 0u;
        sum += v[i];
    }
    uint pre = BlockScan256( gtid.x, sum );
    [unroll]
    for ( int k = 0; k < 4; ++k )
    {
        if ( base + k < nblocks )
            Scratch[SCR_BLOCKSUMS + base + k] = pre;
        pre += v[k];
    }
    if ( gtid.x == 255 )
    {
        GridStart[GridCap] = pre;
        BpCounters[SGC_GRID_ENTRIES] = pre;
        if ( pre > EntryCap )
            InterlockedOr( BpCounters[SGC_GRID_OVERFLOW], 1u );
    }
}

[numthreads( 256, 1, 1 )]
void ScanAdd( uint3 id : SV_DispatchThreadID )
{
    uint i = id.x;
    if ( i < GridCap )
        GridStart[i] += Scratch[SCR_BLOCKSUMS + i / SGP_SCAN_BLOCK];
}

/* per body: scatter into GridEntries; counts count back down to zero (no clear pass needed next step) */
[numthreads( TG, 1, 1 )]
void BroadScatter( uint3 id : SV_DispatchThreadID )
{
    if ( id.x >= BodyThreads() )
        return;
    uint b = BodyAt( id.x );
    if ( !IsAlive( b ) || BodyExtra[b * 2].w != 0.0 )
        return;
    float3 lo, hi;
    LoadAabb( b, lo, hi );
    int3 c0 = CellCoord( lo );
    int3 c1 = CellCoord( hi );
    float3 span = float3( c1 - c0 ) + 1.0;
    bool dedupe = span.x * span.y * span.z <= (float)SGP_LARGE_CELLS;
    [loop]
    for ( int z = c0.z; z <= c1.z; ++z )
    {
        [loop]
        for ( int y = c0.y; y <= c1.y; ++y )
        {
            [loop]
            for ( int x = c0.x; x <= c1.x; ++x )
            {
                uint h = CellHash( int3( x, y, z ) );
                if ( dedupe && HashSeenBefore( c0, c1, int3( x, y, z ), h ) )
                    continue;
                uint old;
                InterlockedAdd( GridCount[h], 0xFFFFFFFFu, old );
                uint idx = GridStart[h] + old - 1u;
                if ( idx < EntryCap )
                    GridEntries[idx] = b;
            }
        }
    }
}

bool AabbOverlap( float3 loA, float3 hiA, float3 loB, float3 hiB )
{
    return !( loA.x > hiB.x || loB.x > hiA.x || loA.y > hiB.y || loB.y > hiA.y || loA.z > hiB.z || loB.z > hiA.z );
}

/* filtering: at least one side must be able to move; sleeping-vs-not-moving pairs are skipped; groups; masks */
bool ShouldCollide( uint i, uint j )
{
    float ti = BodyType( i );
    float tj = BodyType( j );
    if ( ti != 2.0 && tj != 2.0 )
        return false;
    bool restI = ti == 0.0 || ( ti == 2.0 && IsAsleep( i ) );
    bool restJ = tj == 0.0 || ( tj == 2.0 && IsAsleep( j ) );
    if ( restI && restJ )
        return false;
    uint gi = BodyU( i, BO_GROUP );
    uint gj = BodyU( j, BO_GROUP );
    if ( gi != 0u && gi == gj )
        return false;
    if ( ( ( gi | gj ) & SGP_GROUP_RAGDOLL ) != 0u && ( ( gi ^ gj ) & SGP_GROUP_RAGDOLL ) != 0u )
    {
        /* a ragdoll part never collides with its own instance's body (e.g. the character capsule driving the same scene
           instance: EXPORT or RAGDOLL_OWNER with user = instance slot, as the ragdoll parts' user) */
        uint part = ( gi & SGP_GROUP_RAGDOLL ) != 0u ? i : j;
        uint other = part == i ? j : i;
        if ( ( BodyU( other, BO_FLAGS ) & ( SGP_BODY_EXPORT | SGP_BODY_RAGDOLL_OWNER ) ) != 0u && BodyU( other, BO_USER ) == BodyU( part, BO_USER ) )
            return false;
    }
    if ( ( gi & gj & SGP_GROUP_RAGDOLL ) != 0u && ( ( gi ^ gj ) & SGP_GROUP_ID_MASK ) == 0u )
    {
        /* two parts of one ragdoll: never, or (self collision) unless the pair is in the parts' no-collide masks
           (jointed parts, parts that overlap in the bind pose, pairs the description lists) */
        if ( ( gi & SGP_GROUP_SELF ) == 0u )
            return false;
        uint pi = ( gi >> 7 ) & 127u, pj = ( gj >> 7 ) & 127u;
        if ( pj < 64u && ( BodyU( i, BO_RAGMASK + ( pj >> 5 ) ) & ( 1u << ( pj & 31u ) ) ) != 0u )
            return false;
        if ( pi < 64u && ( BodyU( j, BO_RAGMASK + ( pi >> 5 ) ) & ( 1u << ( pi & 31u ) ) ) != 0u )
            return false;
    }
    uint fi = BodyU( i, BO_FILTER );
    uint fj = BodyU( j, BO_FILTER );
    return ( ( fi & 0xFFFFu ) & ( fj >> 16 ) ) != 0u && ( ( fj & 0xFFFFu ) & ( fi >> 16 ) ) != 0u;
}

/* one shape pair (handles): canonical order = higher shape rank first, ties by handle; meshes get 2 manifolds */
void EmitShapePair( uint i, uint j )
{
    float si = ShapeRank( ShKind( i ) );
    float sj = ShapeRank( ShKind( j ) );
    uint a = i;
    uint b = j;
    if ( sj > si || ( sj == si && j < i ) )
    {
        a = j;
        b = i;
    }
    uint n = ShKind( a ) == 3.0 ? 2u : 1u;
    uint slot;
    InterlockedAdd( BpCounters[SGC_PAIRS], n, slot );
    [loop]
    for ( uint k = 0; k < n; ++k )
    {
        if ( slot + k < (uint)PairCap )
        {
            Pairs[( slot + k ) * 2] = a | ( k == 1u ? SGP_PAIR_SUB : 0u );
            Pairs[( slot + k ) * 2 + 1] = b;
        }
        else
        {
            InterlockedOr( BpCounters[SGC_PAIR_OVERFLOW], 1u );
        }
    }
}

/* body pair -> shape pairs: compounds fan out per child, culled by child bounding spheres (+ margin and travel) */
void EmitPair( uint i, uint j )
{
    bool ci = BodyShape( i ) == 6.0;
    bool cj = BodyShape( j ) == 6.0;
    if ( !ci && !cj )
    {
        EmitShapePair( i, j );
        return;
    }
    uint ni = ci ? CompoundChildCount( i ) : 1u;
    uint nj = cj ? CompoundChildCount( j ) : 1u;
    float margin = 2.0 * AabbInflate + ( length( LoadV3( i, BO_VEL ) ) + length( LoadV3( j, BO_VEL ) ) ) * StepDt;
    [loop]
    for ( uint ki = 0; ki < ni; ++ki )
    {
        uint hi = ci ? ShChild( i, ki ) : i;
        float ri = ShBoundRadius( hi );
        float3 pi = ShPos( hi );
        [loop]
        for ( uint kj = 0; kj < nj; ++kj )
        {
            uint hj = cj ? ShChild( j, kj ) : j;
            float rj = ShBoundRadius( hj );
            if ( ri < 1e29 && rj < 1e29 && length( ShPos( hj ) - pi ) > ri + rj + margin )
                continue;
            EmitShapePair( hi, hj );
        }
    }
}

[numthreads( TG, 1, 1 )]
void BroadPairs( uint3 id : SV_DispatchThreadID )
{
    if ( id.x >= BodyThreads() )
        return;
    uint i = BodyAt( id.x );
    if ( !IsAlive( i ) )
        return;
    float mode = BodyExtra[i * 2].w;
    if ( mode == 2.0 )
        return;

    float3 loI, hiI;
    LoadAabb( i, loI, hiI );
    bool largeI = mode == 1.0;

    uint nl = min( BpCounters[SGC_LARGE_COUNT], (uint)SGP_LARGE_CAP );
    [loop]
    for ( uint lk = 0; lk < nl; ++lk )
    {
        uint L = Scratch[SCR_LARGE + lk];
        if ( L == i || ( largeI && L < i ) )
            continue;
        float3 loL, hiL;
        LoadAabb( L, loL, hiL );
        if ( !AabbOverlap( loI, hiI, loL, hiL ) || !ShouldCollide( i, L ) )
            continue;
        EmitPair( i, L );
    }
    if ( largeI )
        return;
    /* only a body that can start a contact walks the grid: kinematic, or dynamic and awake. A static or sleeping
       body's pairs are all with such a body (ShouldCollide), which finds them from its own side; a static floor or
       wall spans many cells and walked them all every step for nothing (audio-showcase: 273 static boxes) */
    float tI = BodyType( i );
    if ( !( tI == 1.0 || ( tI == 2.0 && !IsAsleep( i ) ) ) )
        return;

    int3 c0 = CellCoord( loI );
    int3 c1 = CellCoord( hiI );
    [loop]
    for ( int z = c0.z; z <= c1.z; ++z )
    {
        [loop]
        for ( int y = c0.y; y <= c1.y; ++y )
        {
            [loop]
            for ( int x = c0.x; x <= c1.x; ++x )
            {
                uint h = CellHash( int3( x, y, z ) );
                uint s0 = GridStart[h];
                uint s1 = min( GridStart[h + 1], EntryCap );
                [loop]
                for ( uint s = s0; s < s1; ++s )
                {
                    uint j = GridEntries[s];
                    if ( j == i )
                        continue;
                    if ( j < i )
                    {
                        /* an active j found this pair itself */
                        float tJ = BodyType( j );
                        if ( tJ == 1.0 || ( tJ == 2.0 && !IsAsleep( j ) ) )
                            continue;
                    }
                    float3 loJ, hiJ;
                    LoadAabb( j, loJ, hiJ );
                    if ( !AabbOverlap( loI, hiI, loJ, hiJ ) )
                        continue;
                    int3 home = CellCoord( max( loI, loJ ) );
                    if ( home.x != x || home.y != y || home.z != z )
                        continue;
                    if ( !ShouldCollide( i, j ) )
                        continue;
                    EmitPair( i, j );
                }
            }
        }
    }
}

/* 1 thread: pair dispatch args */
[numthreads( 1, 1, 1 )]
void PairArgs( uint3 id : SV_DispatchThreadID )
{
    uint pc = PairCount;
    Args[SGA_PAIRS * 4 + 0] = ( pc + TG - 1 ) / TG;
    Args[SGA_PAIRS * 4 + 1] = 1;
    Args[SGA_PAIRS * 4 + 2] = 1;
}

/* ================================================================== narrowphase */
/* cls: a pair class (physics_collide.hlsli NP_*) or NP_ALL */
void NarrowphaseImpl( uint3 id, uint cls )
{
    uint p = id.x;
    bool touching = false;
    if ( p < PairCount && ( cls == NP_ALL || PairClass( PairHA( p ), PairHB( p ) ) == cls ) )
    {
        CollidePair( p, cls );
        int mc = (int)Manifolds[p * MANIFOLD_STRIDE + 3];
        touching = mc >= 1;

        if ( SleepEnable != 0 && touching )
        {
            uint pa = PairA( p );
            uint pb = PairB( p );
            float wakeTol = 9.0 * SleepVel * SleepVel;

            if ( IsAsleep( pa ) && !IsAsleep( pb ) )
            {
                float3 vb = LoadV3( pb, BO_VEL );
                if ( dot( vb, vb ) > wakeTol )
                    Bodies[pa * B3_STRIDE + BO_SLEEP] = 0.0;
            }

            if ( IsAsleep( pb ) && !IsAsleep( pa ) )
            {
                float3 va = LoadV3( pa, BO_VEL );
                if ( dot( va, va ) > wakeTol )
                    Bodies[pb * B3_STRIDE + BO_SLEEP] = 0.0;
            }

            float minSep = 0.0;
            [loop]
            for ( int mk = 0; mk < mc; ++mk )
                minSep = min( minSep, Manifolds[p * MANIFOLD_STRIDE + 4 + (uint)mk * 5 + 3] );

            if ( minSep < -0.15 )
            {
                if ( IsDynamic( pa ) )
                    Bodies[pa * B3_STRIDE + BO_SLEEP] = 0.0;
                if ( IsDynamic( pb ) )
                    Bodies[pb * B3_STRIDE + BO_SLEEP] = 0.0;
            }
        }
    }
#ifdef SGPU_NO_WAVE
    if ( touching ) InterlockedAdd( BpCounters[SGC_CONTACTS], 1u );
#else
    uint n = WaveActiveCountBits( touching );
    if ( WaveIsFirstLane() && n > 0 )
        InterlockedAdd( BpCounters[SGC_CONTACTS], n );
#endif
}

[numthreads( TG, 1, 1 )]
void Narrowphase( uint3 id : SV_DispatchThreadID ) { NarrowphaseImpl( id, NP_ALL ); }
/* the web build's per-class kernels (each runs over all pairs and takes its class) */
[numthreads( TG, 1, 1 )]
void NarrowphasePrim( uint3 id : SV_DispatchThreadID ) { NarrowphaseImpl( id, NP_PRIM ); }
[numthreads( TG, 1, 1 )]
void NarrowphaseHull( uint3 id : SV_DispatchThreadID ) { NarrowphaseImpl( id, NP_HULL ); }
[numthreads( TG, 1, 1 )]
void NarrowphaseMesh( uint3 id : SV_DispatchThreadID ) { NarrowphaseImpl( id, NP_MESH ); }
[numthreads( TG, 1, 1 )]
void NarrowphaseVox( uint3 id : SV_DispatchThreadID ) { NarrowphaseImpl( id, NP_VOX ); }

bool PairActive( uint p )
{
    return p < PairCount && (int)Manifolds[p * MANIFOLD_STRIDE + 3] >= 1;
}

/* ================================================================== islands (sleep together)
   Union-find over touching dynamic pairs and live joints (hook roots with atomicMin, then pointer jumping, a few
   rounds), then every island takes the minimum sleep counter of its members: a resting stack falls asleep as a
   whole, and one moving member keeps or wakes the whole island. */
uint IslandRoot( uint b )
{
    uint r = b;
    [loop]
    for ( int i = 0; i < 16; ++i )
    {
        uint pr = Islands[r];
        if ( pr == r )
            break;
        r = pr;
    }
    return r;
}

bool IslandMember( uint b ) { return IsDynamic( b ); }

[numthreads( TG, 1, 1 )]
void IslandInit( uint3 id : SV_DispatchThreadID )
{
    if ( id.x >= BodyThreads() )
        return;
    uint b = BodyAt( id.x );
    /* sleeping bodies keep the island links they had when they fell asleep (sleeping pairs are not generated), so
       waking any member reaches the whole island in one step */
    if ( !( IsDynamic( b ) && IsAsleep( b ) && BodyInRange( Islands[b] ) ) )
        Islands[b] = b;
    Islands[MaxBodies + b] = 0xFFFFFFFFu;
}

void IslandHookPair( uint a, uint b )
{
    if ( !IslandMember( a ) || !IslandMember( b ) )
        return;
    uint ra = IslandRoot( a );
    uint rb = IslandRoot( b );
    if ( ra == rb )
        return;
    InterlockedMin( Islands[max( ra, rb )], min( ra, rb ) );
}

[numthreads( TG, 1, 1 )]
void IslandHook( uint3 id : SV_DispatchThreadID )
{
    uint p = id.x;
    if ( p < PairCount && (int)Manifolds[p * MANIFOLD_STRIDE + 3] >= 1 )
        IslandHookPair( PairA( p ), PairB( p ) );
    if ( MaxJoints > 0u && p < BpCounters[SGC_JOINT_HWM] && JointLive( p ) )
        IslandHookPair( JointU( p, JO_BODYA ), JointU( p, JO_BODYB ) );
}

[numthreads( TG, 1, 1 )]
void IslandJump( uint3 id : SV_DispatchThreadID )
{
    if ( id.x < BodyThreads() )
    {
        uint b = BodyAt( id.x );
        Islands[b] = IslandRoot( b );
    }
}

[numthreads( TG, 1, 1 )]
void IslandMinSleep( uint3 id : SV_DispatchThreadID )
{
    if ( id.x >= BodyThreads() )
        return;
    uint b = BodyAt( id.x );
    if ( !IslandMember( b ) )
        return;
    float c = ( BodyU( b, BO_FLAGS ) & SGP_BODY_NOSLEEP ) != 0u ? 0.0 : BodyF( b, BO_SLEEP );
    InterlockedMin( Islands[MaxBodies + IslandRoot( b )], (uint)max( c, 0.0 ) );
}

[numthreads( TG, 1, 1 )]
void IslandApply( uint3 id : SV_DispatchThreadID )
{
    if ( id.x >= BodyThreads() )
        return;
    uint b = BodyAt( id.x );
    if ( !IslandMember( b ) )
        return;
    uint mn = Islands[MaxBodies + IslandRoot( b )];
    if ( mn != 0xFFFFFFFFu && (float)mn < BodyF( b, BO_SLEEP ) )
        SetBodyF( b, BO_SLEEP, (float)mn );
}

/* ================================================================== integration */
[numthreads( TG, 1, 1 )]
void IntegrateVelocitiesK( uint3 id : SV_DispatchThreadID )
{
    if ( id.x >= BodyThreads() )
        return;
    uint b = BodyAt( id.x );
    if ( IsDynamic( b ) && !IsAsleep( b ) )
        IntegrateVelocities( b );
}

[numthreads( TG, 1, 1 )]
void IntegratePositionsK( uint3 id : SV_DispatchThreadID )
{
    if ( id.x >= BodyThreads() )
        return;
    uint b = BodyAt( id.x );
    if ( IsDynamic( b ) && !IsAsleep( b ) )
    {
        ApplyLocks( b );
        IntegratePositions( b );
    }
    else if ( IsKinematic( b ) )
        IntegrateKinematic( b );
}

[numthreads( TG, 1, 1 )]
void Finalize( uint3 id : SV_DispatchThreadID )
{
    if ( id.x >= BodyThreads() )
        return;
    uint b = BodyAt( id.x );

    if ( IsKinematic( b ) )
    {
        FinalizeBody( b );
        uint flags = BodyU( b, BO_FLAGS );
        if ( ( flags & SGP_BODY_KTARGET ) != 0u )
        {
            /* one-shot target: land exactly on it and stop (re-send every tick to keep moving) */
            StoreV3( b, BO_POS, LoadV3( b, BO_KTPOS ) );
            StoreQ( b, BO_ROT, B3NormalizeQuat( LoadQ( b, BO_KTROT ) ) );
            StoreV3( b, BO_VEL, float3( 0.0, 0.0, 0.0 ) );
            StoreV3( b, BO_ANGVEL, float3( 0.0, 0.0, 0.0 ) );
            SetBodyU( b, BO_FLAGS, flags & ~SGP_BODY_KTARGET );
        }
        return;
    }

    if ( !IsDynamic( b ) || IsAsleep( b ) )
        return;

    FinalizeBody( b );
    ApplyLocks( b );

    if ( SleepEnable != 0 )
    {
        float3 sv = LoadV3( b, BO_VEL );
        float3 sw = LoadV3( b, BO_ANGVEL );
        float tol = SleepVel * SleepVel;
        bool noSleep = ( BodyU( b, BO_FLAGS ) & SGP_BODY_NOSLEEP ) != 0u;
        if ( !noSleep && dot( sv, sv ) < tol && dot( sw, sw ) < 4.0 * tol )
        {
            float c = Bodies[b * B3_STRIDE + BO_SLEEP] + 1.0;
            Bodies[b * B3_STRIDE + BO_SLEEP] = c;
            if ( c >= (float)SleepSteps )
            {
                StoreV3( b, BO_VEL, float3( 0.0, 0.0, 0.0 ) );
                StoreV3( b, BO_ANGVEL, float3( 0.0, 0.0, 0.0 ) );
            }
        }
        else
        {
            Bodies[b * B3_STRIDE + BO_SLEEP] = 0.0;
        }
    }
}

/* ================================================================== continuous collision (time of impact)
   After the substeps, before Finalize: a dynamic body whose step displacement exceeds half its inner radius (or that
   is flagged SGP_BODY_BULLET) sphere-casts its inner sphere along the displacement against static geometry (bodies
   in its grid cells and the large list: boxes, spheres, capsules, meshes, voxels). On a hit before the end it is
   moved to the time of impact and loses the velocity into the surface. Dynamic-vs-dynamic relies on speculative
   contacts and the velocity-swept AABBs. */
float InnerRadius( uint b )
{
    float s = BodyShape( b );
    float3 d = LoadV3( b, BO_DIMS );
    if ( s == 2.0 )
        return min( d.x, min( d.y, d.z ) );
    if ( s == 5.0 || s == 6.0 )
        return d.y;   /* hull / compound dims = (bounding radius, inner radius, 0) */
    return d.x;
}

void CcdTest( uint b, uint j, float3 o, float3 dir, float len, float r, float minT, inout float best, inout float3 bestN )
{
    if ( j == b || BodyType( j ) != 0.0 )
        return;
    uint gi = BodyU( b, BO_GROUP );
    if ( gi != 0u && gi == BodyU( j, BO_GROUP ) )
        return;
    float t = best;
    float3 n = float3( 0.0, 0.0, 0.0 );
    uint feat = 0;
    bool hit = BodyShape( j ) == 4.0 ? ( VoxOn != 0 && RayVoxels( o, dir, len + r, t, n ) && ( t = max( t - r, 0.0 ), true ) )
                                     : CastBody( j, o, dir, r, len, t, n, feat );
    /* only new surfaces the motion runs into: geometry the body already touches (hit within the cast's start offset +
       the speculative margin) is the contact solver's job, and stopping it there froze sliding / tumbling bodies
       (ragdoll limbs on slopes); grazing approaches are left to the speculative contacts too */
    if ( hit && t < best && t > minT && dot( dir, n ) < -0.2 )
    {
        best = t;
        bestN = n;
    }
}

/* single: one CcdTest call site (the web build's CcdClampWeb: the same candidates in the same order, the shape casts
   inlined once instead of twice, which halves what browsers' shader compilers chew on) */
void CcdClampImpl( uint3 id, bool single )
{
    if ( id.x >= BodyThreads() )
        return;
    uint b = BodyAt( id.x );
    if ( !IsDynamic( b ) || IsAsleep( b ) )
        return;
    float3 dp = LoadV3( b, BO_DPOS );
    float len = length( dp );
    float r = InnerRadius( b );
    bool bullet = ( BodyU( b, BO_FLAGS ) & SGP_BODY_BULLET ) != 0u;
    if ( len < 1e-6 || ( !bullet && len <= 0.5 * r ) )
        return;
    float3 o = LoadV3( b, BO_POS );
    float3 dir = dp / len;
    /* the cast starts slightly behind so a body already touching keeps its contact */
    float back = min( r * 0.5, 0.02 );
    float3 o2 = o - dir * back;
    float minT = back + B3_SPECULATIVE;
    float total = len + back;
    float best = total;
    float3 bestN = float3( 0.0, 0.0, 0.0 );

    uint nl = min( BpCounters[SGC_LARGE_COUNT], (uint)SGP_LARGE_CAP );
    float3 lo, hi;
    LoadAabb( b, lo, hi );
    int3 c0 = CellCoord( lo );
    int3 c1 = CellCoord( hi );
    float3 span = float3( c1 - c0 ) + 1.0;
    if ( single )
    {
        uint ncell = span.x * span.y * span.z <= 512.0 ? (uint)( span.x * span.y * span.z ) : 0u;
        uint sx = (uint)span.x, sy = (uint)span.y;
        uint k = 0u, cell = 0u, s = 0u, s1 = 0u;
        [loop]
        for ( ;; )
        {
            uint j;
            if ( k < nl )
            {
                j = Scratch[SCR_LARGE + k];
                ++k;
            }
            else
            {
                if ( s >= s1 )
                {
                    if ( cell >= ncell )
                        break;
                    uint h = CellHash( c0 + int3( cell % sx, ( cell / sx ) % sy, cell / ( sx * sy ) ) );
                    s = GridStart[h];
                    s1 = min( GridStart[h + 1], EntryCap );
                    ++cell;
                    continue;
                }
                j = GridEntries[s];
                ++s;
            }
            CcdTest( b, j, o2, dir, total, r, minT, best, bestN );
        }
    }
    else
    {
    [loop]
    for ( uint k = 0; k < nl; ++k )
        CcdTest( b, Scratch[SCR_LARGE + k], o2, dir, total, r, minT, best, bestN );
    }

    if ( !single && span.x * span.y * span.z <= 512.0 )
    {
        [loop]
        for ( int z = c0.z; z <= c1.z; ++z )
            [loop]
            for ( int y = c0.y; y <= c1.y; ++y )
                [loop]
                for ( int x = c0.x; x <= c1.x; ++x )
                {
                    uint h = CellHash( int3( x, y, z ) );
                    uint s1 = min( GridStart[h + 1], EntryCap );
                    [loop]
                    for ( uint s = GridStart[h]; s < s1; ++s )
                        CcdTest( b, GridEntries[s], o2, dir, total, r, minT, best, bestN );
                }
    }

    if ( best >= total )
        return;
    /* stop at the impact (minus slop) and drop the approaching velocity */
    float travel = max( best - back - B3_LINEAR_SLOP, 0.0 );
    StoreV3( b, BO_DPOS, dir * travel );
    float3 v = LoadV3( b, BO_VEL );
    float vn = dot( v, bestN );
    if ( vn < 0.0 )
    {
        float e = BodyF( b, BO_RESTITUTION );
        StoreV3( b, BO_VEL, v - ( 1.0 + e ) * vn * bestN );
    }
}

[numthreads( TG, 1, 1 )]
void CcdClamp( uint3 id : SV_DispatchThreadID ) { CcdClampImpl( id, false ); }
[numthreads( TG, 1, 1 )]
void CcdClampWeb( uint3 id : SV_DispatchThreadID ) { CcdClampImpl( id, true ); }

/* ================================================================== warm-start hash */
[numthreads( 256, 1, 1 )]
void HashClear( uint3 id : SV_DispatchThreadID )
{
    if ( id.x < (uint)HashCap )
        HashKeys[id.x] = HASH_EMPTY;
}

[numthreads( TG, 1, 1 )]
void HashStoreK( uint3 id : SV_DispatchThreadID )
{
    if ( PairActive( id.x ) )
        HashStore( id.x );
}

/* ================================================================== contact events (physics_layout.h "contact events")
   After the solve, only when sg_physics_set_contact_events turned them on. The events buffer is bound at SGP_B_EXPORT.
   Push.u.x = the current table (step parity), u.y/u.z = the buffer's device address (published in the counters). */
#define Events ExportDst

uint EvHash( uint key ) { return ( key * 2654435761u ) ^ ( key >> 13 ); }
uint EvTable( uint t ) { return Events[EVH_O_TABLE] + t * Events[EVH_TABLE_CAP] * SGP_EV_SLOT_WORDS; }
/* the broadphase skips pairs of two resting bodies (ShouldCollide): such a pair keeps touching */
bool EvRest( uint b ) { float t = BodyType( b ); return t == 0.0 || ( t == 2.0 && IsAsleep( b ) ); }
uint EvGens( uint lo, uint hi ) { return ( ( BodyU( lo, BO_GEN ) & 0xFFFFu ) << 16 ) | ( BodyU( hi, BO_GEN ) & 0xFFFFu ); }

/* key's slot in the table at word base, SGP_NONE if absent */
uint EvFind( uint base, uint key )
{
    uint mask = Events[EVH_TABLE_CAP] - 1u;
    uint h = EvHash( key );
    [loop]
    for ( uint k = 0; k < SGP_EV_PROBES; ++k )
    {
        uint s = ( h + k ) & mask;
        uint stored = Events[base + s * SGP_EV_SLOT_WORDS];
        if ( stored == key )
            return s;
        if ( stored == SGP_NONE )
            return SGP_NONE;
    }
    return SGP_NONE;
}

/* claims a slot for key: the slot, or SGP_NONE when another thread (sub-manifold of the same body pair) has it or the
   table is full (full = true) */
uint EvInsert( uint base, uint key, out bool full )
{
    full = false;
    uint mask = Events[EVH_TABLE_CAP] - 1u;
    uint h = EvHash( key );
    [loop]
    for ( uint k = 0; k < SGP_EV_PROBES; ++k )
    {
        uint s = ( h + k ) & mask;
        uint old;
        InterlockedCompareExchange( Events[base + s * SGP_EV_SLOT_WORDS], SGP_NONE, key, old );
        if ( old == SGP_NONE )
            return s;
        if ( old == key )
            return SGP_NONE;
    }
    full = true;
    return SGP_NONE;
}

/* a contact record for (lo, hi), linked into both bodies' lists */
void EvAppend( uint lo, uint hi, uint entLo, uint entHi, float3 pt, float3 n, float speed, float impulse, uint flags )
{
    uint idx;
    InterlockedAdd( Events[EVH_CONTACTS], 1u, idx );
    if ( idx >= Events[EVH_CONTACT_CAP] )
    {
        InterlockedAdd( Events[EVH_OVERFLOW], 1u );
        return;
    }
    uint o = Events[EVH_O_CONTACTS] + idx * SGP_EV_CONTACT_WORDS;
    Events[o] = lo;
    Events[o + 1] = hi;
    Events[o + 2] = entLo;
    Events[o + 3] = entHi;
    Events[o + 4] = asuint( pt.x );
    Events[o + 5] = asuint( pt.y );
    Events[o + 6] = asuint( pt.z );
    Events[o + 7] = asuint( n.x );
    Events[o + 8] = asuint( n.y );
    Events[o + 9] = asuint( n.z );
    Events[o + 10] = asuint( speed );
    Events[o + 11] = asuint( impulse );
    Events[o + 12] = flags;
    uint heads = Events[EVH_O_HEADS];
    uint nextLo, nextHi;
    InterlockedExchange( Events[heads + lo], idx, nextLo );
    InterlockedExchange( Events[heads + hi], idx, nextHi );
    Events[o + 13] = nextLo;
    Events[o + 14] = nextHi;
    Events[o + 15] = 0u;
    if ( ( flags & SGP_EV_STARTED ) != 0u )
        InterlockedAdd( Events[EVH_STARTS], 1u );
}

/* clears the current table and the list heads (dispatch over max(table cap, body cap)) */
[numthreads( TG, 1, 1 )]
void EventClear( uint3 id : SV_DispatchThreadID )
{
    uint i = id.x;
    if ( i < Events[EVH_TABLE_CAP] )
    {
        Events[EvTable( Push.u.x ) + i * SGP_EV_SLOT_WORDS] = SGP_NONE;
        Events[EvTable( Push.u.x ) + i * SGP_EV_SLOT_WORDS + 10] = SGP_NONE;   /* deterministic steps: the claiming pair */
    }
    if ( i < Events[EVH_BODY_CAP] )
        Events[Events[EVH_O_HEADS] + i] = SGP_NONE;
    if ( i == 0u )
    {
        Events[EVH_CONTACTS] = 0u;
        Events[EVH_STOPS] = 0u;
        Events[EVH_STARTS] = 0u;
        Events[EVH_STEP] = Events[EVH_STEP] + 1u;
        BpCounters[SGC_EV_ADDR_LO] = Push.u.y;
        BpCounters[SGC_EV_ADDR_HI] = Push.u.z;
    }
}

/* one thread per pair (indirect SGA_PAIRS): the first sub-manifold of a touching body pair claims its table slot and
   writes its record; started = not in the previous step's table (or a body slot was reused since) */
[numthreads( TG, 1, 1 )]
void EventContacts( uint3 id : SV_DispatchThreadID )
{
    uint p = id.x;
    if ( !PairActive( p ) )
        return;
    uint a = PairA( p );
    uint b = PairB( p );
    if ( a == b )
        return;
    uint lo = min( a, b );
    uint hi = max( a, b );
    if ( hi >= 0xFFFFu )
        return;
    uint key = ( lo << 16 ) | hi;
    uint cur = EvTable( Push.u.x );
    uint prev = EvTable( Push.u.x ^ 1u );
    bool full;
    uint s;
    if ( Push.u.w != 0u )
    {
        /* deterministic steps: EventClaim put the body pair's smallest pair index in the slot; only that pair writes */
        s = EvFind( cur, key );
        if ( s == SGP_NONE || Events[cur + s * SGP_EV_SLOT_WORDS + 10] != p )
            return;
    }
    else
    {
        s = EvInsert( cur, key, full );
        if ( s == SGP_NONE )
        {
            if ( full )
                InterlockedAdd( Events[EVH_OVERFLOW], 1u );
            return;
        }
    }
    uint gens = EvGens( lo, hi );
    uint ps = EvFind( prev, key );
    bool started = ps == SGP_NONE || Events[prev + ps * SGP_EV_SLOT_WORDS + 1] != gens;

    uint mo = p * MANIFOLD_STRIDE;
    uint co = p * CON_STRIDE;
    int n = min( (int)Manifolds[mo + 3], 4 );
    float3 nrm = float3( Manifolds[mo], Manifolds[mo + 1], Manifolds[mo + 2] );
    float3 anchor = float3( 0.0, 0.0, 0.0 );
    [loop]
    for ( int k = 0; k < n; ++k )
    {
        uint ko = mo + 4 + (uint)k * 5;
        anchor += float3( Manifolds[ko], Manifolds[ko + 1], Manifolds[ko + 2] );
    }
    /* the solver's points: the relative normal velocity at the step start (restitution's input) gives the impact speed;
       the impulse is what the step changed it by, times the point's normal mass (summed over the points) */
    float speed = 0.0;
    float impulse = 0.0;
    int cn = min( (int)Constraints[co + 3], 4 );
    float3 vA = LoadV3( a, BO_VEL );
    float3 wA = LoadV3( a, BO_ANGVEL );
    float3 vB = LoadV3( b, BO_VEL );
    float3 wB = LoadV3( b, BO_ANGVEL );
    if ( BodyType( a ) == 0.0 ) { vA = float3( 0.0, 0.0, 0.0 ); wA = vA; }
    if ( BodyType( b ) == 0.0 ) { vB = float3( 0.0, 0.0, 0.0 ); wB = vB; }
    [loop]
    for ( int k2 = 0; k2 < cn; ++k2 )
    {
        uint po = co + 41 + (uint)k2 * 12;
        float before = Constraints[po + 8];
        float3 rA = float3( Constraints[po], Constraints[po + 1], Constraints[po + 2] );
        float3 rB = float3( Constraints[po + 3], Constraints[po + 4], Constraints[po + 5] );
        float after = dot( nrm, ( vB + cross( wB, rB ) ) - ( vA + cross( wA, rA ) ) );
        speed = max( speed, -before );
        impulse += Constraints[po + 7] * max( after - before, 0.0 );
    }
    float3 pt = LoadV3( a, BO_POS ) + anchor / (float)max( n, 1 );
    if ( a != lo )
        nrm = -nrm;
    uint eLo = BodyU( lo, BO_ENTITY );
    uint eHi = BodyU( hi, BO_ENTITY );
    uint o = cur + s * SGP_EV_SLOT_WORDS;
    Events[o + 1] = gens;
    Events[o + 2] = eLo;
    Events[o + 3] = eHi;
    Events[o + 4] = asuint( pt.x );
    Events[o + 5] = asuint( pt.y );
    Events[o + 6] = asuint( pt.z );
    Events[o + 7] = asuint( nrm.x );
    Events[o + 8] = asuint( nrm.y );
    Events[o + 9] = asuint( nrm.z );
    EvAppend( lo, hi, eLo, eHi, pt, nrm, speed, max( impulse, 0.0 ), started ? SGP_EV_STARTED : 0u );
}

/* one thread per slot of the previous table: pairs missing from this step stopped touching, unless both bodies rest
   (carried over with their last contact) */
[numthreads( TG, 1, 1 )]
void EventStops( uint3 id : SV_DispatchThreadID )
{
    uint s = id.x;
    if ( s >= Events[EVH_TABLE_CAP] )
        return;
    uint cur = EvTable( Push.u.x );
    uint o = EvTable( Push.u.x ^ 1u ) + s * SGP_EV_SLOT_WORDS;
    uint key = Events[o];
    if ( key == SGP_NONE || EvFind( cur, key ) != SGP_NONE )
        return;
    uint lo = key >> 16;
    uint hi = key & 0xFFFFu;
    bool same = IsAlive( lo ) && IsAlive( hi ) && EvGens( lo, hi ) == Events[o + 1];
    if ( same && EvRest( lo ) && EvRest( hi ) )
    {
        bool full;
        uint t = EvInsert( cur, key, full );
        if ( t == SGP_NONE )
        {
            if ( full )
                InterlockedAdd( Events[EVH_OVERFLOW], 1u );
            return;
        }
        uint d = cur + t * SGP_EV_SLOT_WORDS;
        [loop]
        for ( uint k = 1; k < SGP_EV_SLOT_WORDS; ++k )
            Events[d + k] = Events[o + k];
        float3 pt = float3( asfloat( Events[o + 4] ), asfloat( Events[o + 5] ), asfloat( Events[o + 6] ) );
        float3 nrm = float3( asfloat( Events[o + 7] ), asfloat( Events[o + 8] ), asfloat( Events[o + 9] ) );
        EvAppend( lo, hi, Events[o + 2], Events[o + 3], pt, nrm, 0.0, 0.0, 0u );
        return;
    }
    uint idx;
    InterlockedAdd( Events[EVH_STOPS], 1u, idx );
    if ( idx >= Events[EVH_STOP_CAP] )
    {
        InterlockedAdd( Events[EVH_OVERFLOW], 1u );
        return;
    }
    uint r = Events[EVH_O_STOPS] + idx * SGP_EV_STOP_WORDS;
    Events[r] = lo;
    Events[r + 1] = hi;
    Events[r + 2] = Events[o + 2];
    Events[r + 3] = Events[o + 3];
}
#undef Events

/* ================================================================== Jacobi solver (default) */
[numthreads( TG, 1, 1 )]
void JacobiBodyList( uint3 id : SV_DispatchThreadID )
{
    if ( id.x < PairCount )
        BuildBodyList( id.x );
}

[numthreads( TG, 1, 1 )]
void JacobiPrepare( uint3 id : SV_DispatchThreadID )
{
    if ( PairActive( id.x ) )
    {
        HashLookupWarm( id.x );
        PrepareJacobi( id.x );
    }
}

[numthreads( TG, 1, 1 )]
void JacobiWarm( uint3 id : SV_DispatchThreadID )
{
    if ( PairActive( id.x ) )
    {
        if ( JacobiListed( id.x ) )
            WarmEmitJacobi( id.x );
        else
            EmitContrib( id.x, (float3)0, (float3)0, (float3)0, (float3)0 );
    }
}

[numthreads( TG, 1, 1 )]
void JacobiSolve( uint3 id : SV_DispatchThreadID )
{
    if ( PairActive( id.x ) )
    {
        if ( JacobiListed( id.x ) )
            SolveJacobi( id.x, UseBias != 0 );
        else
            EmitContrib( id.x, (float3)0, (float3)0, (float3)0, (float3)0 );
    }
}

[numthreads( TG, 1, 1 )]
void JacobiRestitution( uint3 id : SV_DispatchThreadID )
{
    if ( PairActive( id.x ) )
    {
        if ( JacobiListed( id.x ) )
            RestitutionJacobi( id.x );
        else
            EmitContrib( id.x, (float3)0, (float3)0, (float3)0, (float3)0 );
    }
}

[numthreads( TG, 1, 1 )]
void JacobiApply( uint3 id : SV_DispatchThreadID )
{
    if ( id.x < BodyThreads() )
        ApplyContrib( BodyAt( id.x ) );
}

/* ================================================================== graph-coloured Gauss-Seidel */
[numthreads( TG, 1, 1 )]
void ColorPropose( uint3 id : SV_DispatchThreadID )
{
    if ( id.x < PairCount )
        ColoringPropose( id.x );
}

[numthreads( TG, 1, 1 )]
void ColorRound( uint3 id : SV_DispatchThreadID )
{
    if ( id.x < PairCount )
        ColoringRound( id.x );
}

/* per pair after the rounds: active pairs that are still uncoloured go to the overflow colour (the last one) */
[numthreads( TG, 1, 1 )]
void ColorOverflow( uint3 id : SV_DispatchThreadID )
{
    uint p = id.x;
    if ( !PairActive( p ) || Constraints[p * CON_STRIDE + CON_COLOR] >= 0.0 )
        return;
    ColorToOverflow( p );
}

[numthreads( COLOR_SLOTS, 1, 1 )]
void ColorArgs( uint3 id : SV_DispatchThreadID )
{
    uint c = id.x;
    uint n = BpCounters[SGC_COLOR_COUNT + c];
    uint limit = clamp( Push.u.z, 2u, (uint)COLOR_SLOTS );
    bool jacobi = Push.u.w != 0u;
    if ( Push.u.x != 0u && c + 1u == limit && !jacobi )
    {
        /* deterministic steps: the overflow colour (solved serially, in list order) in pair order, whatever order the
           atomics appended it in (shell sort on this one thread: the overflow colour is small or the step is slow anyway) */
        uint base = c * (uint)SegCap;
        uint m = min( n, (uint)SegCap );
        [loop]
        for ( uint gap = m / 2u; gap > 0u; gap /= 2u )
        {
            [loop]
            for ( uint i = gap; i < m; ++i )
            {
                uint v = ColorList[base + i];
                uint j = i;
                [loop]
                while ( j >= gap && ColorList[base + j - gap] > v )
                {
                    ColorList[base + j] = ColorList[base + j - gap];
                    j -= gap;
                }
                ColorList[base + j] = v;
            }
        }
    }
    Args[( SGA_COLOR + c ) * 4 + 0] = c + 1u == limit && !jacobi ? min( n, 1u ) : c < limit ? ( n + TG - 1 ) / TG : 0u;
    Args[( SGA_COLOR + c ) * 4 + 1] = 1;
    Args[( SGA_COLOR + c ) * 4 + 2] = 1;
    if ( c == 0u )
        BpCounters[SGC_COLOR_LIMIT] = limit;
    if ( c == limit - 1u )
    {
        Args[SGA_OVF_BODIES * 4 + 0] = n > 0u && jacobi ? Args[SGA_BODIES * 4 + 0] : 0u;
        Args[SGA_OVF_BODIES * 4 + 1] = 1;
        Args[SGA_OVF_BODIES * 4 + 2] = 1;
    }
}

/* The overflow colour holds the pairs no parallel colour could take (dense piles, where a body touches more neighbours
   than there are colours). Like Box2D v3's overflow constraints it comes last, after the parallel colours, in one of two
   modes the host picks from recent steps (Push.u.w):
   - serial (0): one thread solves them in order, plain Gauss-Seidel; for the few strays of ordinary scenes;
   - Jacobi (1): one thread per pair with the mass split over each body's overflow contacts, contributions summed per
     body by GsOverflowApply; for piles, where a serial pass would take hundreds of milliseconds. The parallel colours
     stay Gauss-Seidel, so this is a block Gauss-Seidel whose last block is Jacobi. BodyColorMask (done once the
     colouring is) becomes the overflow degree and BodyList the per-body overflow contact list.
   A step whose overflow outgrows the serial mode is still correct, just slow; the host switches to Jacobi on the next. */
bool OverflowJacobi()
{
    return Push.u.w != 0u && BpCounters[SGC_COLOR_COUNT + clamp( Push.u.z, 2u, (uint)COLOR_SLOTS ) - 1u] > 0u;
}

[numthreads( TG, 1, 1 )]
void GsOverflowClear( uint3 id : SV_DispatchThreadID )
{
    if ( id.x < BodyThreads() && OverflowJacobi() )
        BodyColorMask[BodyAt( id.x )] = 0u;
}

[numthreads( TG, 1, 1 )]
void GsOverflowList( uint3 id : SV_DispatchThreadID )
{
    uint c = clamp( Push.u.z, 2u, (uint)COLOR_SLOTS ) - 1u;
    if ( id.x < BpCounters[SGC_COLOR_COUNT + c] && Push.u.w != 0u )
        BuildBodyList( ColorList[c * (uint)SegCap + id.x] );
}

[numthreads( TG, 1, 1 )]
void GsOverflowApply( uint3 id : SV_DispatchThreadID )
{
    if ( id.x < BodyThreads() && OverflowJacobi() )
        ApplyContrib( BodyAt( id.x ) );
}

bool IsOverflowPair( uint p )
{
    return Constraints[p * CON_STRIDE + CON_COLOR] == (float)( clamp( Push.u.z, 2u, (uint)COLOR_SLOTS ) - 1u );
}

[numthreads( TG, 1, 1 )]
void GsPrepare( uint3 id : SV_DispatchThreadID )
{
    if ( PairActive( id.x ) )
    {
        HashLookupWarm( id.x );
        if ( Push.u.w != 0u && IsOverflowPair( id.x ) )
            PrepareJacobi( id.x );
        else
            PrepareConstraint( id.x );
    }
}

/* colour slots 0..limit-2: one thread per pair, Gauss-Seidel; the last slot is the overflow colour: one thread in order
   (serial mode) or one thread per pair, Jacobi (Push.u.w = 1; GsOverflowApply sums the contributions right after) */
#define GS_KERNEL( NAME, CALL, JCALL )                                             \
    [numthreads( TG, 1, 1 )]                                                       \
    void NAME( uint3 id : SV_DispatchThreadID )                                    \
    {                                                                              \
        uint n = BpCounters[SGC_COLOR_COUNT + (uint)ColorSlot];                    \
        uint base = (uint)ColorSlot * (uint)SegCap;                                \
        if ( id.x >= n )                                                           \
            return;                                                                \
        uint p = ColorList[base + id.x];                                           \
        if ( ColorSlot != (int)clamp( Push.u.z, 2u, (uint)COLOR_SLOTS ) - 1 )      \
            CALL;                                                                  \
        else if ( Push.u.w == 0u )                                                 \
        {                                                                          \
            if ( id.x == 0 )                                                       \
                [loop] for ( uint i = 0; i < n; ++i ) { p = ColorList[base + i]; CALL; } \
        }                                                                          \
        else if ( JacobiListed( p ) )                                              \
            JCALL;                                                                 \
        else                                                                       \
            EmitContrib( p, (float3)0, (float3)0, (float3)0, (float3)0 );          \
    }

GS_KERNEL( GsWarm, WarmStartConstraint( p ), WarmEmitJacobi( p ) )
GS_KERNEL( GsSolve, SolveConstraint( p, UseBias != 0 ), SolveJacobi( p, UseBias != 0 ) )
GS_KERNEL( GsRestitution, RestitutionConstraint( p ), RestitutionJacobi( p ) )

/* ================================================================== joints: colouring (only when joints change) + solve */
/* JointLists layout: [c * MaxJoints + i] colour lists (JOINT_COLORS), then [JOINT_COLORS * MaxJoints + b] per-body
   colour masks, then the overflow list after the masks. */
uint JointMaskIndex( uint b ) { return JOINT_COLORS * MaxJoints + b; }
uint JointOverflowIndex( uint i ) { return JOINT_COLORS * MaxJoints + MaxBodies + i; }

[numthreads( TG, 1, 1 )]
void JointRecolorClear( uint3 id : SV_DispatchThreadID )
{
    uint i = id.x;
    if ( i < BodyThreads() )
        JointLists[JointMaskIndex( BodyAt( i ) )] = 0u;
    if ( i < MaxJoints )
        Joints[i * JOINT_FLOATS + JO_COLOR] = asfloat( SGP_NONE );
    if ( i < JOINT_COLORS )
        BpCounters[SGC_JOINT_COLOR + i] = 0u;
    if ( i == 0 )
    {
        BpCounters[SGC_JOINT_OVERFLOW] = 0u;
        BpCounters[SGC_JOINTS] = 0u;
    }
}

[numthreads( TG, 1, 1 )]
void JointColorRound( uint3 id : SV_DispatchThreadID )
{
    uint j = id.x;
    if ( j >= BpCounters[SGC_JOINT_HWM] || JointU( j, JO_COLOR ) != SGP_NONE || !JointLive( j ) )
        return;
    uint a = JointU( j, JO_BODYA );
    uint b = JointU( j, JO_BODYB );
    bool sa = BodyType( a ) != 0.0;   /* static bodies never conflict */
    bool sb = BodyType( b ) != 0.0;
    uint used = ( sa ? JointLists[JointMaskIndex( a )] : 0u ) | ( sb ? JointLists[JointMaskIndex( b )] : 0u );
    uint c = 0;
    while ( c < JOINT_COLORS && ( used & ( 1u << c ) ) != 0u )
        c++;
    if ( c >= JOINT_COLORS )
        return;   /* stays uncoloured; JointColorFinish moves it to the overflow list */
    uint bit = 1u << c;
    if ( sa )
    {
        uint oldA;
        InterlockedOr( JointLists[JointMaskIndex( a )], bit, oldA );
        if ( ( oldA & bit ) != 0u )
            return;
    }
    if ( sb )
    {
        uint oldB;
        InterlockedOr( JointLists[JointMaskIndex( b )], bit, oldB );
        if ( ( oldB & bit ) != 0u )
        {
            if ( sa )
                InterlockedAnd( JointLists[JointMaskIndex( a )], ~bit );
            return;
        }
    }
    Joints[j * JOINT_FLOATS + JO_COLOR] = asfloat( c );
    uint slot;
    InterlockedAdd( BpCounters[SGC_JOINT_COLOR + c], 1u, slot );
    JointLists[c * MaxJoints + slot] = j;
}

/* per joint after the rounds: uncoloured live joints -> overflow list */
[numthreads( TG, 1, 1 )]
void JointColorFinish( uint3 id : SV_DispatchThreadID )
{
    uint j = id.x;
    if ( j >= BpCounters[SGC_JOINT_HWM] || !JointLive( j ) )
        return;
    InterlockedAdd( BpCounters[SGC_JOINTS], 1u );
    if ( JointU( j, JO_COLOR ) != SGP_NONE )
        return;
    uint slot;
    InterlockedAdd( BpCounters[SGC_JOINT_OVERFLOW], 1u, slot );
    JointLists[JointOverflowIndex( slot )] = j;
}

/* 1 thread, every step: joint colour args (lists persist between recolours) */
[numthreads( 1, 1, 1 )]
void JointArgs( uint3 id : SV_DispatchThreadID )
{
    [unroll]
    for ( uint c = 0; c < JOINT_COLORS; ++c )
    {
        uint n = BpCounters[SGC_JOINT_COLOR + c];
        Args[( SGA_JOINT_COLOR + c ) * 4 + 0] = ( n + TG - 1 ) / TG;
        Args[( SGA_JOINT_COLOR + c ) * 4 + 1] = 1;
        Args[( SGA_JOINT_COLOR + c ) * 4 + 2] = 1;
    }
    Args[SGA_JOINT_OVF * 4 + 0] = BpCounters[SGC_JOINT_OVERFLOW] > 0u ? 1u : 0u;
    Args[SGA_JOINT_OVF * 4 + 1] = 1;
    Args[SGA_JOINT_OVF * 4 + 2] = 1;
    BpCounters[SGC_JOINT_DIRTY] = 0u;
}

/* per joint: wake a sleeping body when its partner moves */
[numthreads( TG, 1, 1 )]
void JointWake( uint3 id : SV_DispatchThreadID )
{
    uint j = id.x;
    if ( SleepEnable == 0 || j >= BpCounters[SGC_JOINT_HWM] || !JointLive( j ) )
        return;
    uint a = JointU( j, JO_BODYA );
    uint b = JointU( j, JO_BODYB );
    float wakeTol = 9.0 * SleepVel * SleepVel;
    if ( IsAsleep( a ) && IsMoving( b ) )
    {
        float3 v = LoadV3( b, BO_VEL );
        if ( dot( v, v ) > wakeTol )
            SetBodyF( a, BO_SLEEP, 0.0 );
    }
    if ( IsAsleep( b ) && IsMoving( a ) )
    {
        float3 v = LoadV3( a, BO_VEL );
        if ( dot( v, v ) > wakeTol )
            SetBodyF( b, BO_SLEEP, 0.0 );
    }
}

[numthreads( TG, 1, 1 )]
void JointSolveColor( uint3 id : SV_DispatchThreadID )
{
    uint c = (uint)ColorSlot;
    if ( id.x < BpCounters[SGC_JOINT_COLOR + c] )
        SolveJoint( JointLists[c * MaxJoints + id.x] );
}

[numthreads( 1, 1, 1 )]
void JointSolveOverflow( uint3 id : SV_DispatchThreadID )
{
    uint n = BpCounters[SGC_JOINT_OVERFLOW];
    [loop]
    for ( uint i = 0; i < n; ++i )
        SolveJoint( JointLists[JointOverflowIndex( i )] );
}

/* ================================================================== a small world's substep, fused
   A dispatch costs what a dispatch costs however little it does, and a substep is some thirty of them (a pass over every
   colour for the warm start, for each iteration, for the joints, for the relaxation). With a few dozen contacts nearly
   all of a step's time is that. These do the same passes in the same order in one dispatch of one group: its threads
   share a colour's pairs out among themselves (thread t takes every FUSED_THREADS-th from the t-th: within a colour the
   pairs share no body, as in the pass it replaces) and all of them meet at a barrier before the next colour begins, so
   what one colour wrote the next reads. The overflow colour and the overflow joints are one thread's, in order, as
   they were. The host records these instead of the passes when recent steps were small (physics.c, fused); they are
   right for any size, only no wider than one group.
   Push.u: x the iterations, y whether there are joints, z the colour limit. */
#define FUSED_THREADS 64

void FusedContacts( uint t, uint limit, uint what, bool biased )
{
    [loop]
    for ( uint c = 0; c < limit; ++c )
    {
        uint n = BpCounters[SGC_COLOR_COUNT + c];
        uint base = c * (uint)SegCap;
        bool serial = c + 1u == limit;
        if ( !serial || t == 0u )
        {
            [loop]
            for ( uint i = serial ? 0u : t; i < n; i += serial ? 1u : (uint)FUSED_THREADS )
            {
                uint p = ColorList[base + i];
                if ( what == 0u )
                    WarmStartConstraint( p );
                else if ( what == 1u )
                    SolveConstraint( p, biased );
                else
                    RestitutionConstraint( p );
            }
        }
        AllMemoryBarrierWithGroupSync();
    }
}

void FusedJoints( uint t, bool biased, bool warm )
{
    [loop]
    for ( uint c = 0; c < (uint)JOINT_COLORS; ++c )
    {
        uint n = BpCounters[SGC_JOINT_COLOR + c];
        [loop]
        for ( uint i = t; i < n; i += (uint)FUSED_THREADS )
            SolveJointBiased( JointLists[c * MaxJoints + i], biased, warm );
        AllMemoryBarrierWithGroupSync();
    }
    if ( t == 0u )
    {
        uint over = BpCounters[SGC_JOINT_OVERFLOW];
        [loop]
        for ( uint k = 0; k < over; ++k )
            SolveJointBiased( JointLists[JointOverflowIndex( k )], biased, warm );
    }
    AllMemoryBarrierWithGroupSync();
}

/* after the velocities are integrated: the warm start (contacts, then joints), then per iteration the joints and the
   contacts, biased */
[numthreads( FUSED_THREADS, 1, 1 )]
void GsFusedBias( uint3 id : SV_GroupThreadID )
{
    uint limit = clamp( Push.u.z, 2u, (uint)COLOR_SLOTS );
    FusedContacts( id.x, limit, 0u, false );
    if ( Push.u.y != 0u )
        FusedJoints( id.x, true, true );
    [loop]
    for ( uint it = 0; it < Push.u.x; ++it )
    {
        FusedContacts( id.x, limit, 1u, true );
        for ( uint jp = 0; jp < Push.u.y; ++jp )
            FusedJoints( id.x, true, false );
    }
}

/* after the positions are integrated: the relaxing iterations, contacts then joints */
[numthreads( FUSED_THREADS, 1, 1 )]
void GsFusedRelax( uint3 id : SV_GroupThreadID )
{
    uint limit = clamp( Push.u.z, 2u, (uint)COLOR_SLOTS );
    [loop]
    for ( uint it = 0; it < Push.u.x; ++it )
    {
        FusedContacts( id.x, limit, 1u, false );
        if ( Push.u.y != 0u )
            FusedJoints( id.x, false, false );
    }
}

/* after the last substep */
[numthreads( FUSED_THREADS, 1, 1 )]
void GsFusedRestitution( uint3 id : SV_GroupThreadID )
{
    FusedContacts( id.x, clamp( Push.u.z, 2u, (uint)COLOR_SLOTS ), 2u, false );
}

/* ================================================================== queries */
[numthreads( 1, 1, 1 )]
void QueryPrep( uint3 id : SV_DispatchThreadID )
{
    Queries[0].x = min( Queries[0].x + Push.u.z, QueryCap + 1u );   /* host batch appended by QueryAppendHost */
    uint n = min( Queries[0].x, QueryCap );
    Args[SGA_QUERIES * 4 + 0] = n;
    Args[SGA_QUERIES * 4 + 1] = 1;
    Args[SGA_QUERIES * 4 + 2] = 1;
    BpCounters[SGC_QUERIES] = n;
}

groupshared float gq_t[SGP_QUERY_THREADS];
groupshared uint gq_body[SGP_QUERY_THREADS];
groupshared float3 gq_n[SGP_QUERY_THREADS];
groupshared uint gq_feat[SGP_QUERY_THREADS];
groupshared uint gq_count;
groupshared uint gq_ids[8];
#define QUERY_MAX_CELLS 1024   /* ray cells walked before falling back to brute force */
#define QUERY_MAX_RANGE 4096   /* cells of an overlap / sphere-cast box before brute force */
groupshared uint gq_cells[QUERY_MAX_CELLS];
groupshared uint gq_ncells;
groupshared uint gq_brute;

/* one candidate body: filters, bounds, exact shape test; overlaps append (deduplicated by home cell when the
   candidate came from a grid cell: a body is counted only in the cell max(its lo, query lo) falls in) */
void QueryTestBody( uint body, uint type, bool cast, uint ignore, uint mask, float3 o, float3 d, float3 invD, float radius, float tmax,
                    float4 a, float4 b, float4 c, float3 qlo, float3 qhi, bool dedupe, int3 cell,
                    inout float bestT, inout uint bestBody, inout float3 bestN, inout uint bestFeat )
{
    if ( body == ignore || body >= (uint)MaxBodies || !BodyInRange( body ) || !IsAlive( body ) )
        return;
    if ( mask != 0u && ( BodyU( body, BO_FILTER ) & 0xFFFFu & mask ) == 0u )
        return;
    float3 lo, hi;
    LoadAabb( body, lo, hi );
    if ( !AabbOverlap( lo, hi, qlo, qhi ) )
        return;
    if ( dedupe )
    {
        int3 home = CellCoord( max( lo, qlo ) );
        if ( home.x != cell.x || home.y != cell.y || home.z != cell.z )
            return;
    }
    if ( cast )
    {
        float tn;
        if ( !RayAabb( o, invD, lo - radius, hi + radius, min( tmax, bestT ), tn ) )
            return;
        float t = min( bestT, tmax + 1e-6 );
        float3 n = float3( 0.0, 1.0, 0.0 );
        uint feat = 0;
        if ( CastBody( body, o, d, radius, tmax, t, n, feat ) && ( t < bestT || ( t == bestT && body < bestBody ) ) )
        {
            bestT = t;
            bestBody = body;
            bestN = n;
            bestFeat = feat;
        }
        return;
    }
    bool hit = type == SGP_QUERY_SPHERE_OVERLAP ? SphereOverlapBody( body, a.xyz, a.w )
                                                : BoxOverlapBody( body, a.xyz, b.xyz, B3NormalizeQuat( c ) );
    if ( hit )
    {
        uint slot;
        InterlockedAdd( gq_count, 1u, slot );
        if ( slot < 8 )
            gq_ids[slot] = body;
    }
}

/* QueryRun: one work group per query. `only` (0 = every type) restricts a variant to one kind of query: the web
   build dispatches QueryRunRay / QueryRunCast / QueryRunOverlap instead of the all-in-one kernel, which is too big for
   browsers' shader compilers (src/physics/physics.c record_queries). */
void QueryRunImpl( uint3 gid, uint3 gtid, uint only )
{
    uint q = gid.x;
    uint tid = gtid.x;
    uint4 head = Queries[1 + q * SGP_QUERY_WORDS4];
    float4 a = asfloat( Queries[1 + q * SGP_QUERY_WORDS4 + 1] );
    float4 b = asfloat( Queries[1 + q * SGP_QUERY_WORDS4 + 2] );
    float4 c = asfloat( Queries[1 + q * SGP_QUERY_WORDS4 + 3] );
    uint type = head.x;
    if ( only != 0u )
    {
        /* the overlap variant also writes the empty slots */
        bool mine = only == SGP_QUERY_SPHERE_OVERLAP ? ( type == SGP_QUERY_SPHERE_OVERLAP || type == SGP_QUERY_BOX_OVERLAP || type < SGP_QUERY_RAYCAST || type > SGP_QUERY_SPHERE_CAST ) : type == only;
        if ( !mine ) return;
    }
    /* a constant type lets the compiler drop the other kinds' code from the variant */
    if ( only == SGP_QUERY_RAYCAST || only == SGP_QUERY_SPHERE_CAST )
        type = only;
    uint ignore = head.y;
    uint ro0 = q * SGP_RESULT_WORDS4;
    if ( type < SGP_QUERY_RAYCAST || type > SGP_QUERY_SPHERE_CAST )
    {
        /* empty slot (explicit-slot writers leave gaps): no hit */
        if ( tid == 0 )
        {
            QueryResults[ro0] = uint4( 0u, SGP_NONE, SGP_NONE, 0u );
            QueryResults[ro0 + 1] = uint4( 0u, 0u, 0u, 0u );
            QueryResults[ro0 + 2] = uint4( 0u, 0u, 0u, 0u );
            QueryResults[ro0 + 3] = uint4( SGP_NONE, SGP_NONE, SGP_NONE, SGP_NONE );
            QueryResults[ro0 + 4] = uint4( SGP_NONE, SGP_NONE, SGP_NONE, SGP_NONE );
        }
        return;
    }
    uint mask = head.z;
    uint nb = BodyThreads();   /* brute-force candidates k < nb are BodyAt( k ) */

    bool cast = only == SGP_QUERY_SPHERE_OVERLAP ? false : ( type == SGP_QUERY_RAYCAST || type == SGP_QUERY_SPHERE_CAST );
    float3 o = a.xyz;
    float tmax = max( a.w, 0.0 );
    float3 d = b.xyz;
    float dl = length( d );
    d = dl > 1e-20 ? d / dl : float3( 0.0, -1.0, 0.0 );
    float radius = type == SGP_QUERY_SPHERE_CAST ? max( b.w, 0.0 ) : 0.0;

    /* query AABB for overlap culling */
    float3 qlo, qhi;
    if ( cast )
    {
        float3 e = o + d * tmax;
        qlo = min( o, e ) - radius;
        qhi = max( o, e ) + radius;
    }
    else if ( type == SGP_QUERY_SPHERE_OVERLAP )
    {
        qlo = a.xyz - a.w;
        qhi = a.xyz + a.w;
    }
    else
    {
        float3 e = RotExtent( B3NormalizeQuat( c ), b.xyz );
        qlo = a.xyz - e;
        qhi = a.xyz + e;
    }

    if ( tid == 0 )
        gq_count = 0;
    GroupMemoryBarrierWithGroupSync();

    float bestT = Q_INF;
    uint bestBody = SGP_NONE;
    float3 bestN = float3( 0.0, 0.0, 0.0 );
    uint bestFeat = 0;
    float3 invD = SafeInv( d );

    /* candidates from the broadphase grid (built by the last step / refresh) + the large list; brute force when the
       query covers too many cells */
    int3 c0 = CellCoord( qlo );
    int3 c1 = CellCoord( qhi );
    float3 span = float3( c1 - c0 ) + 1.0;
    float rangeCells = span.x * span.y * span.z;
    bool dda = cast && radius <= 0.0;
    if ( tid == 0 )
    {
        gq_ncells = 0;
        gq_brute = 0u;
        if ( dda )
        {
            /* Amanatides-Woo walk over the cells the ray crosses */
            int3 cc = CellCoord( o );
            int3 stp = int3( d.x >= 0.0 ? 1 : -1, d.y >= 0.0 ? 1 : -1, d.z >= 0.0 ? 1 : -1 );
            float3 nextB = ( float3( cc ) + float3( stp > 0 ) ) * CellSize;
            float3 tm = ( nextB - o ) * invD;
            float3 td = abs( CellSize * invD );
            float tc = 0.0;
            [loop]
            for ( uint k = 0; k < QUERY_MAX_CELLS + 1; ++k )
            {
                if ( k == QUERY_MAX_CELLS )
                {
                    gq_brute = 1u;
                    break;
                }
                gq_cells[k] = CellHash( cc );
                gq_ncells = k + 1;
                if ( tm.x < tm.y && tm.x < tm.z ) { tc = tm.x; tm.x += td.x; cc.x += stp.x; }
                else if ( tm.y < tm.z ) { tc = tm.y; tm.y += td.y; cc.y += stp.y; }
                else { tc = tm.z; tm.z += td.z; cc.z += stp.z; }
                if ( tc > tmax )
                    break;
            }
        }
        else if ( rangeCells > (float)QUERY_MAX_RANGE )
        {
            gq_brute = 1u;
        }
    }
    GroupMemoryBarrierWithGroupSync();

    if ( only != 0u )
    {
        /* the per-kind variants (web build): the same candidates in the same order through one call site, so the
           compiler inlines the shape tests once instead of four times */
        uint phase = gq_brute != 0u ? 0u : 1u;
        uint nl = min( BpCounters[SGC_LARGE_COUNT], (uint)SGP_LARGE_CAP );
        uint ncell = dda ? gq_ncells : (uint)rangeCells;
        uint sx = max( (uint)span.x, 1u ), sy = max( (uint)span.y, 1u );
        uint k = tid, s = 0u, s1 = 0u;
        int3 cell = int3( 0, 0, 0 );
        [loop]
        for ( ;; )
        {
            uint body;
            bool dedupe = false;
            if ( phase == 0u )
            {
                if ( k >= nb )
                    break;
                body = BodyAt( k );
                k += SGP_QUERY_THREADS;
            }
            else if ( phase == 1u )
            {
                if ( k >= nl )
                {
                    phase = 2u;
                    k = tid;
                    continue;
                }
                body = Scratch[SCR_LARGE + k];
                k += SGP_QUERY_THREADS;
            }
            else
            {
                if ( s >= s1 )
                {
                    if ( k >= ncell )
                        break;
                    uint hc;
                    if ( dda )
                        hc = gq_cells[k];
                    else
                    {
                        cell = c0 + int3( k % sx, ( k / sx ) % sy, k / ( sx * sy ) );
                        hc = CellHash( cell );
                    }
                    s = GridStart[hc];
                    s1 = min( GridStart[hc + 1], EntryCap );
                    k += SGP_QUERY_THREADS;
                    continue;
                }
                body = GridEntries[s];
                ++s;
                dedupe = !dda && !cast;
            }
            QueryTestBody( body, type, cast, ignore, mask, o, d, invD, radius, tmax, a, b, c, qlo, qhi, dedupe,
                           phase == 2u && !dda ? cell : int3( 0, 0, 0 ), bestT, bestBody, bestN, bestFeat );
        }
    }
    else if ( gq_brute != 0u )
    {
        [loop]
        for ( uint bk = tid; bk < nb; bk += SGP_QUERY_THREADS )
            QueryTestBody( BodyAt( bk ), type, cast, ignore, mask, o, d, invD, radius, tmax, a, b, c, qlo, qhi, false, int3( 0, 0, 0 ),
                           bestT, bestBody, bestN, bestFeat );
    }
    else
    {
        uint nl = min( BpCounters[SGC_LARGE_COUNT], (uint)SGP_LARGE_CAP );
        [loop]
        for ( uint k = tid; k < nl; k += SGP_QUERY_THREADS )
            QueryTestBody( Scratch[SCR_LARGE + k], type, cast, ignore, mask, o, d, invD, radius, tmax, a, b, c, qlo, qhi, false,
                           int3( 0, 0, 0 ), bestT, bestBody, bestN, bestFeat );
        if ( dda )
        {
            uint ncell = gq_ncells;
            [loop]
            for ( uint k2 = tid; k2 < ncell; k2 += SGP_QUERY_THREADS )
            {
                uint h = gq_cells[k2];
                uint s1 = min( GridStart[h + 1], EntryCap );
                [loop]
                for ( uint s = GridStart[h]; s < s1; ++s )
                    QueryTestBody( GridEntries[s], type, cast, ignore, mask, o, d, invD, radius, tmax, a, b, c, qlo, qhi, false,
                                   int3( 0, 0, 0 ), bestT, bestBody, bestN, bestFeat );
            }
        }
        else
        {
            uint sx = (uint)span.x, sy = (uint)span.y;
            uint ncell = (uint)rangeCells;
            [loop]
            for ( uint k3 = tid; k3 < ncell; k3 += SGP_QUERY_THREADS )
            {
                int3 cell = c0 + int3( k3 % sx, ( k3 / sx ) % sy, k3 / ( sx * sy ) );
                uint h = CellHash( cell );
                uint s1 = min( GridStart[h + 1], EntryCap );
                [loop]
                for ( uint s = GridStart[h]; s < s1; ++s )
                    QueryTestBody( GridEntries[s], type, cast, ignore, mask, o, d, invD, radius, tmax, a, b, c, qlo, qhi, !cast,
                                   cell, bestT, bestBody, bestN, bestFeat );
            }
        }
    }

    gq_t[tid] = bestT;
    gq_body[tid] = bestBody;
    gq_n[tid] = bestN;
    gq_feat[tid] = bestFeat;
    GroupMemoryBarrierWithGroupSync();

    [unroll]
    for ( uint s = SGP_QUERY_THREADS / 2; s > 0; s >>= 1 )
    {
        if ( tid < s )
        {
            bool take = gq_t[tid + s] < gq_t[tid] || ( gq_t[tid + s] == gq_t[tid] && gq_body[tid + s] < gq_body[tid] );
            if ( take )
            {
                gq_t[tid] = gq_t[tid + s];
                gq_body[tid] = gq_body[tid + s];
                gq_n[tid] = gq_n[tid + s];
                gq_feat[tid] = gq_feat[tid + s];
            }
        }
        GroupMemoryBarrierWithGroupSync();
    }

    if ( tid != 0 )
        return;

    /* consumed: an explicit slot not rewritten next tick answers "no hit" instead of repeating */
    Queries[1 + q * SGP_QUERY_WORDS4] = uint4( 0u, head.yzw );
    uint ro = q * SGP_RESULT_WORDS4;
    if ( cast )
    {
        uint hb = gq_body[0];
        bool hit = hb != SGP_NONE;
        float t = hit ? gq_t[0] : tmax;
        float3 pt = o + d * t;
        QueryResults[ro] = uint4( hit ? 1u : 0u, hb, hit ? BodyU( hb, BO_USER ) : SGP_NONE, gq_feat[0] );
        QueryResults[ro + 1] = asuint( float4( pt, tmax > 0.0 ? t / tmax : 0.0 ) );
        QueryResults[ro + 2] = asuint( float4( hit ? gq_n[0] : float3( 0.0, 0.0, 0.0 ), t ) );
        QueryResults[ro + 3] = uint4( SGP_NONE, SGP_NONE, SGP_NONE, SGP_NONE );
        QueryResults[ro + 4] = uint4( SGP_NONE, SGP_NONE, SGP_NONE, SGP_NONE );
    }
    else
    {
        uint n = gq_count;
        uint ids[8];
        [unroll]
        for ( uint k = 0; k < 8; ++k )
            ids[k] = k < n ? gq_ids[k] : SGP_NONE;
        QueryResults[ro] = uint4( n, ids[0], n > 0 ? BodyU( ids[0], BO_USER ) : SGP_NONE, 0u );
        QueryResults[ro + 1] = asuint( float4( a.xyz, 0.0 ) );
        QueryResults[ro + 2] = asuint( float4( 0.0, 0.0, 0.0, 0.0 ) );
        QueryResults[ro + 3] = uint4( ids[0], ids[1], ids[2], ids[3] );
        QueryResults[ro + 4] = uint4( ids[4], ids[5], ids[6], ids[7] );
    }
}

[numthreads( SGP_QUERY_THREADS, 1, 1 )]
void QueryRun( uint3 gid : SV_GroupID, uint3 gtid : SV_GroupThreadID ) { QueryRunImpl( gid, gtid, 0u ); }
[numthreads( SGP_QUERY_THREADS, 1, 1 )]
void QueryRunRay( uint3 gid : SV_GroupID, uint3 gtid : SV_GroupThreadID ) { QueryRunImpl( gid, gtid, SGP_QUERY_RAYCAST ); }
[numthreads( SGP_QUERY_THREADS, 1, 1 )]
void QueryRunCast( uint3 gid : SV_GroupID, uint3 gtid : SV_GroupThreadID ) { QueryRunImpl( gid, gtid, SGP_QUERY_SPHERE_CAST ); }
[numthreads( SGP_QUERY_THREADS, 1, 1 )]
void QueryRunOverlap( uint3 gid : SV_GroupID, uint3 gtid : SV_GroupThreadID ) { QueryRunImpl( gid, gtid, SGP_QUERY_SPHERE_OVERLAP ); }

/* 1 thread: the requests have been answered; the queue starts empty for the next writers */
[numthreads( 1, 1, 1 )]
void QueryFinish( uint3 id : SV_DispatchThreadID )
{
    BpCounters[SGC_QUERY_DROPPED] += Queries[0].z;
    Queries[0] = uint4( 0u, QueryCap, 0u, Queries[0].w + 1u );
}

/* ================================================================== transform export
   Push.u = (first body, count, format | flags, stride in words), Push.v.x = destination word offset,
   Push.v.y = destination index base. */
[numthreads( TG, 1, 1 )]
void ExportTransforms( uint3 id : SV_DispatchThreadID )
{
    uint i = id.x;
    if ( i >= Push.u.y )
        return;
    uint b = Push.u.x + i;
    if ( b >= MaxBodies )
        return;
    uint fmt = Push.u.z & 0xFFu;
    uint flags = Push.u.z & ~0xFFu;
    uint stride = Push.u.w;
    bool alive = IsAlive( b );
    if ( !alive && ( flags & SGP_EXPORT_SKIP_DEAD ) != 0u )
        return;

    bool flagged = ( flags & SGP_EXPORT_FLAGGED ) != 0u;
    if ( flagged && ( BodyU( b, BO_FLAGS ) & SGP_BODY_EXPORT ) == 0u )
        return;
    if ( flagged && !alive )
    {
        /* destroyed scene body: unlink the instance (the user id survives destruction) */
        uint du = BodyU( b, BO_USER );
        if ( du != SGP_NONE && ( Push.v.z == 0u || du < Push.v.z ) && ExportDst[Push.v.x + du * stride + 3] == b + 1u )
            ExportDst[Push.v.x + du * stride + 3] = 0u;
        return;
    }
    uint dst = Push.v.y + i;
    if ( ( flags & ( SGP_EXPORT_BY_USER | SGP_EXPORT_FLAGGED ) ) != 0u )
    {
        dst = BodyU( b, BO_USER );
        if ( dst == SGP_NONE || !alive )
            return;
    }
    if ( Push.v.z != 0u && dst >= Push.v.z )
        return;   /* destination capacity */
    uint o = Push.v.x + dst * stride;

    /* body = entity * offset (scene shape centre / axis): entity rot = body rot * conj(offset rot),
       entity pos = body pos - entity rot * offset pos */
    float4 offRot = BodyExtra[b * 2 + 1];
    float4 q = B3MulQuat( LoadQ( b, BO_ROT ), float4( -offRot.xyz, offRot.w ) );
    float3 p = LoadV3( b, BO_POS ) - B3RotateVector( q, BodyExtra[b * 2].xyz );
    float3 s = float3( 1.0, 1.0, 1.0 );
    if ( ( flags & SGP_EXPORT_SCALE ) != 0u )
    {
        float3 dims = LoadV3( b, BO_DIMS );
        float shape = BodyShape( b );
        if ( shape == 0.0 )
            s = dims.xxx;
        else if ( shape == 1.0 )
            s = float3( dims.x, dims.y + dims.x, dims.x );
        else if ( shape == 2.0 )
            s = dims;
    }
    if ( !alive )
        s = float3( 0.0, 0.0, 0.0 );

    if ( fmt == SGP_EXPORT_POS_QUAT )
    {
        if ( flagged )
            ExportDst[o + 3] = b + 1u;
        if ( ( flags & SGP_EXPORT_ID_ONLY ) != 0u )
            return;
        if ( flagged )
        {
            /* A body that says what its instance already says, to rounding, leaves the instance as it was authored.
               The way back from the body (a normalised rotation, a box's centre, a hull's principal frame) lands a
               few ulps from the scene file's transform, and a scene with static colliders then rendered a few
               pixels differently from the same scene without them. A body that moves is written as before. */
            float3 ip = float3( asfloat( ExportDst[o] ), asfloat( ExportDst[o + 1] ), asfloat( ExportDst[o + 2] ) );
            float4 iq = float4( asfloat( ExportDst[o + 4] ), asfloat( ExportDst[o + 5] ), asfloat( ExportDst[o + 6] ), asfloat( ExportDst[o + 7] ) );
            iq *= ( dot( iq, q ) < 0.0 ? -1.0 : 1.0 ) / max( length( iq ), 1e-20 );
            float3 dp = abs( ip - p );
            float4 dq = abs( iq - q );
            float tolerance = 4e-6 * max( 1.0, max( abs( p.x ), max( abs( p.y ), abs( p.z ) ) ) );
            if ( max( dp.x, max( dp.y, dp.z ) ) <= tolerance && max( max( dq.x, dq.y ), max( dq.z, dq.w ) ) <= 4e-6 )
                return;
        }
        ExportDst[o] = asuint( p.x );
        ExportDst[o + 1] = asuint( p.y );
        ExportDst[o + 2] = asuint( p.z );
        ExportDst[o + 4] = asuint( q.x );
        ExportDst[o + 5] = asuint( q.y );
        ExportDst[o + 6] = asuint( q.z );
        ExportDst[o + 7] = asuint( q.w );
        return;
    }

    M3 r = B3MakeMatrixFromQuat( q );
    float3 cx = r.cx * s.x;
    float3 cy = r.cy * s.y;
    float3 cz = r.cz * s.z;
    if ( fmt == SGP_EXPORT_MAT3X4 )
    {
        float4 r0 = float4( cx.x, cy.x, cz.x, p.x );
        float4 r1 = float4( cx.y, cy.y, cz.y, p.y );
        float4 r2 = float4( cx.z, cy.z, cz.z, p.z );
        [unroll]
        for ( int k = 0; k < 4; ++k )
        {
            ExportDst[o + k] = asuint( r0[k] );
            ExportDst[o + 4 + k] = asuint( r1[k] );
            ExportDst[o + 8 + k] = asuint( r2[k] );
        }
        return;
    }

    float m[16] = { cx.x, cx.y, cx.z, 0.0, cy.x, cy.y, cy.z, 0.0, cz.x, cz.y, cz.z, 0.0, p.x, p.y, p.z, 1.0 };
    [unroll]
    for ( int k2 = 0; k2 < 16; ++k2 )
        ExportDst[o + k2] = asuint( m[k2] );
}

/* ================================================================== deterministic steps (SG_PHYSICS_DETERMINISTIC)
   One compare-exchange step of an ascending bitonic sort of the pair list (physics.c records the network after
   BroadPairs): thread i compares with i ^ Push.u.x and keeps the smaller key below. Keys: (A without the sub-manifold
   bit, B, sub bit), so a mesh pair's two manifolds stay next to each other. Slots at or past the pair count are
   +infinity: never touched. */
uint2 PairSortKey( uint p ) { uint a = Pairs[p * 2]; return uint2( ( ( a & ~SGP_PAIR_SUB ) << 1 ) | ( a >> 31 ), Pairs[p * 2 + 1] ); }

[numthreads( 64, 1, 1 )]
void PairSort( uint3 id : SV_DispatchThreadID )
{
    uint i = id.x;
    uint l = i ^ Push.u.x;
    uint n = PairCount;
    if ( l <= i || l >= n )
        return;
    uint2 ki = PairSortKey( i ), kl = PairSortKey( l );
    if ( ki.x > kl.x || ( ki.x == kl.x && ki.y > kl.y ) )
    {
        uint a = Pairs[i * 2], b = Pairs[i * 2 + 1];
        Pairs[i * 2] = Pairs[l * 2];
        Pairs[i * 2 + 1] = Pairs[l * 2 + 1];
        Pairs[l * 2] = a;
        Pairs[l * 2 + 1] = b;
    }
}

/* The same network inside a workgroup (groupshared, no dispatch per step): blocks of PAIR_SORT_BLOCK pairs. Push.u.x = 0:
   sort each block completely (k = 2 .. BLOCK); else the network's step k > BLOCK, its masks below BLOCK (BLOCK/2 .. 1),
   after physics.c recorded the masks >= BLOCK as PairSort passes. Slots past the pair count load as +infinity and are
   never stored (they stay at the end: the sort is ascending). */
#define PAIR_SORT_BLOCK 512u   /* 256 threads (WebGPU's default workgroup limit), two pairs each */
groupshared uint SortA[PAIR_SORT_BLOCK];
groupshared uint SortB[PAIR_SORT_BLOCK];

uint2 SortKeyOf( uint a, uint b ) { return uint2( ( ( a & ~SGP_PAIR_SUB ) << 1 ) | ( a >> 31 ), b ); }

void SortExchange( uint i, uint l )
{
    uint2 ki = SortKeyOf( SortA[i], SortB[i] ), kl = SortKeyOf( SortA[l], SortB[l] );
    if ( ki.x > kl.x || ( ki.x == kl.x && ki.y > kl.y ) )
    {
        uint a = SortA[i], b = SortB[i];
        SortA[i] = SortA[l]; SortB[i] = SortB[l];
        SortA[l] = a; SortB[l] = b;
    }
}

[numthreads( 256, 1, 1 )]
void PairSortLocal( uint3 gid : SV_GroupID, uint3 tid : SV_GroupThreadID )
{
    uint base = gid.x * PAIR_SORT_BLOCK;
    uint n = PairCount;
    uint t = tid.x;
    [unroll]
    for ( uint h = 0; h < 2u; ++h )
    {
        uint e = t + h * 256u, g = base + e;
        SortA[e] = g < n ? Pairs[g * 2] : 0xFFFFFFFFu;
        SortB[e] = g < n ? Pairs[g * 2 + 1] : 0xFFFFFFFFu;
    }
    GroupMemoryBarrierWithGroupSync();
    uint kfirst = Push.u.x == 0u ? 2u : PAIR_SORT_BLOCK * 2u;   /* (k > BLOCK: only its half masks remain) */
    uint klast = Push.u.x == 0u ? PAIR_SORT_BLOCK : PAIR_SORT_BLOCK * 2u;
    [loop]
    for ( uint k = kfirst; k <= klast; k <<= 1 )
    {
        if ( Push.u.x == 0u )
        {
            /* the flip: pair t of the block's sub-blocks of k */
            uint half = k >> 1, blk = t / half, off = t % half;
            SortExchange( blk * k + off, blk * k + k - 1u - off );
            GroupMemoryBarrierWithGroupSync();
        }
        [loop]
        for ( uint j = ( Push.u.x == 0u ? k >> 2 : PAIR_SORT_BLOCK >> 1 ); j > 0u; j >>= 1 )
        {
            uint i = ( t / j ) * 2u * j + t % j;
            SortExchange( i, i + j );
            GroupMemoryBarrierWithGroupSync();
        }
    }
    [unroll]
    for ( uint h2 = 0; h2 < 2u; ++h2 )
    {
        uint e = t + h2 * 256u, g = base + e;
        if ( g < n )
        {
            Pairs[g * 2] = SortA[e];
            Pairs[g * 2 + 1] = SortB[e];
        }
    }
}

/* deterministic steps: one thread per pair, before EventContacts: the body pair's table slot (inserted by whichever pair
   gets there first) records the smallest pair index touching it, so the same sub-manifold writes the record every run */
[numthreads( TG, 1, 1 )]
void EventClaim( uint3 id : SV_DispatchThreadID )
{
    uint p = id.x;
    if ( !PairActive( p ) )
        return;
    uint a = PairA( p ), b = PairB( p );
    if ( a == b )
        return;
    uint lo = min( a, b ), hi = max( a, b );
    if ( hi >= 0xFFFFu )
        return;
    uint key = ( lo << 16 ) | hi;
    uint cur = EvTable( Push.u.x );
    bool full;
    uint s = EvInsert( cur, key, full );
    if ( s == SGP_NONE )
        s = EvFind( cur, key );
    if ( s == SGP_NONE )
    {
        if ( full )
            InterlockedAdd( ExportDst[EVH_OVERFLOW], 1u );
        return;
    }
    InterlockedMin( ExportDst[cur + s * SGP_EV_SLOT_WORDS + 10], p );
}

/* deterministic steps: the command queue is appended by many GPU threads in whatever order their atomics land. One
   workgroup sorts the commands by a hash of their whole record (identical records are interchangeable) and one thread
   applies them in that order (the queue's "last one wins" rules then hold in sorted order). Queues longer than the
   sort block apply the rest in queue order after the sorted part. Push.u.z = the phase (as CmdApply). */
#define CMD_SORT_BLOCK 1024u
groupshared uint CmdKeyHi[CMD_SORT_BLOCK];
groupshared uint CmdKeyLo[CMD_SORT_BLOCK];
groupshared uint CmdIdx[CMD_SORT_BLOCK];

void CmdSortExchange( uint i, uint l )
{
    if ( CmdKeyHi[i] > CmdKeyHi[l] || ( CmdKeyHi[i] == CmdKeyHi[l] && CmdKeyLo[i] > CmdKeyLo[l] ) )
    {
        uint h = CmdKeyHi[i], o = CmdKeyLo[i], x = CmdIdx[i];
        CmdKeyHi[i] = CmdKeyHi[l]; CmdKeyLo[i] = CmdKeyLo[l]; CmdIdx[i] = CmdIdx[l];
        CmdKeyHi[l] = h; CmdKeyLo[l] = o; CmdIdx[l] = x;
    }
}

[numthreads( 256, 1, 1 )]
void CmdApplyDet( uint3 tid : SV_GroupThreadID )
{
    uint n = CmdCount();
    uint m = min( n, CMD_SORT_BLOCK );
    uint t = tid.x;
    [loop]
    for ( uint e = t; e < CMD_SORT_BLOCK; e += 256u )
    {
        uint h1 = 2166136261u, h2 = 0x9747b28cu;
        if ( e < m )
        {
            [loop]
            for ( uint w = 0; w < SGP_CMD_WORDS4; ++w )
            {
                uint4 v = Cmds[1 + e * SGP_CMD_WORDS4 + w];
                h1 = ( h1 ^ v.x ) * 16777619u; h1 = ( h1 ^ v.y ) * 16777619u; h1 = ( h1 ^ v.z ) * 16777619u; h1 = ( h1 ^ v.w ) * 16777619u;
                h2 = ( h2 ^ ( v.x + 0x9E3779B9u ) ) * 0x85EBCA6Bu; h2 = ( h2 ^ ( v.y + 0x7F4A7C15u ) ) * 0x85EBCA6Bu;
                h2 = ( h2 ^ ( v.z + 0x94D049BBu ) ) * 0xC2B2AE35u; h2 = ( h2 ^ ( v.w + 0x2545F491u ) ) * 0xC2B2AE35u;
            }
            CmdKeyHi[e] = h1; CmdKeyLo[e] = h2;
        }
        else
        {
            CmdKeyHi[e] = 0xFFFFFFFFu; CmdKeyLo[e] = 0xFFFFFFFFu;
        }
        CmdIdx[e] = e;
    }
    GroupMemoryBarrierWithGroupSync();
    [loop]
    for ( uint k = 2; k <= CMD_SORT_BLOCK; k <<= 1 )
    {
        [loop]
        for ( uint q = t; q < CMD_SORT_BLOCK / 2u; q += 256u )
        {
            uint half = k >> 1, blk = q / half, off = q % half;
            CmdSortExchange( blk * k + off, blk * k + k - 1u - off );
        }
        GroupMemoryBarrierWithGroupSync();
        [loop]
        for ( uint j = k >> 2; j > 0u; j >>= 1 )
        {
            [loop]
            for ( uint q2 = t; q2 < CMD_SORT_BLOCK / 2u; q2 += 256u )
            {
                uint i = ( q2 / j ) * 2u * j + q2 % j;
                CmdSortExchange( i, i + j );
            }
            GroupMemoryBarrierWithGroupSync();
        }
    }
    if ( t != 0u )
        return;
    [loop]
    for ( uint i = 0; i < m; ++i )
        ApplyCommand( CmdIdx[i], Push.u.z );
    [loop]
    for ( uint r = m; r < n; ++r )
        ApplyCommand( r, Push.u.z );
}

/* rollback (physics_module.c): the warm-start table packed as (slot, key, 16 floats) records, used slots only, so a saved
   tick holds what the step stored rather than the table's capacity. Records at ExportDst[Push.v.x + 4 ..], their count at
   ExportDst[Push.v.x] (zeroed before HashPack). Order is the atomics'; positions travel with the records, so unpacking
   gives the table back bit for bit. */
[numthreads( TG, 1, 1 )]
void HashPack( uint3 id : SV_DispatchThreadID )
{
    uint s = id.x;
    if ( s >= (uint)HashCap )
        return;
    uint key = HashKeys[s];
    if ( key == 0xFFFFFFFFu )
        return;
    uint base = Push.v.x, i;
    InterlockedAdd( ExportDst[base], 1u, i );
    if ( i >= Push.v.y )
        return;
    uint o = base + 4u + i * 18u;
    ExportDst[o] = s;
    ExportDst[o + 1] = key;
    [unroll]
    for ( uint k = 0; k < 16u; ++k )
        ExportDst[o + 2 + k] = asuint( HashData[s * 16u + k] );
}

[numthreads( TG, 1, 1 )]
void HashUnpack( uint3 id : SV_DispatchThreadID )
{
    uint base = Push.v.x;
    uint n = min( ExportDst[base], Push.v.y );
    if ( id.x >= n )
        return;
    uint o = base + 4u + id.x * 18u;
    uint s = ExportDst[o];
    if ( s >= (uint)HashCap )
        return;
    HashKeys[s] = ExportDst[o + 1];
    [unroll]
    for ( uint k = 0; k < 16u; ++k )
        HashData[s * 16u + k] = asfloat( ExportDst[o + 2 + k] );
}
