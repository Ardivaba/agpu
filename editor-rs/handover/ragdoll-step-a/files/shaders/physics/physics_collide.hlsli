/*
 * physics_collide.hlsli — per-pair dispatch to the shape-pair collision routines (narrowphase + hulls).
 */
#ifndef SGPU_PHYSICS_COLLIDE_HLSLI
#define SGPU_PHYSICS_COLLIDE_HLSLI

#include "physics_narrow.hlsli"
#include "physics_hull.hlsli"

/* Pair classes: the web build runs one narrowphase kernel per class (NarrowphasePrim / Hull / Mesh / Vox: no trailing
   digits, which naga renames), because browsers' shader compilers take minutes over the all-in-one kernel; natively
   Narrowphase runs every class (cls 0). Every branch of CollideShapes is guarded by its class, so a class kernel only
   contains its own collision routines. */
#define NP_ALL  0u
#define NP_PRIM 1u   /* spheres, capsules, boxes */
#define NP_HULL 2u   /* convex hulls against primitives and hulls */
#define NP_MESH 3u   /* triangle meshes (A) */
#define NP_VOX  4u   /* voxel bodies (A) */
#define NP_IN( c ) ( cls == NP_ALL || cls == ( c ) )

uint PairClass( uint i, uint j )
{
    float kindI = ShKind( i );
    float kindJ = ShKind( j );
    if ( kindI == 4.0 )
        return NP_VOX;
    if ( kindI == 3.0 )
        return NP_MESH;
    if ( kindI == 5.0 || kindJ == 5.0 )
        return NP_HULL;
    return NP_PRIM;
}

/* Pairs are canonicalised by the broadphase so that ShapeRank(A) >= ShapeRank(B) (ties: lower index first), so the
   flip cases of the source never occur; they are kept for robustness. Mesh/voxel bodies are always A. */
void CollideShapes( uint p, uint i, uint j, bool sub, uint cls )
{

    uint mo = p * MANIFOLD_STRIDE;
    float kindI = ShKind( i );
    float kindJ = ShKind( j );

    if ( NP_IN( NP_PRIM ) && kindI == 0.0 && kindJ == 0.0 )
    {
        CollideSphereSphere( mo, i, j );
        return;
    }

    /* convex hulls (and hull-box) */
    if ( NP_IN( NP_HULL ) && kindI == 5.0 )
    {
        if ( kindJ == 0.0 )
            CollideConvexSphere( mo, i, j );
        else if ( kindJ == 1.0 )
            CollideConvexCapsule( mo, i, j );
        else
            CollideConvexConvex( mo, i, j );
        return;
    }
    if ( NP_IN( NP_MESH ) && kindI == 3.0 && kindJ == 5.0 )
    {
        CollideMeshConvex( mo, i, j, float3( 0.0, 0.0, 0.0 ), 0.0 );
        if ( sub && (int)Manifolds[mo + 3] >= 1 )
        {
            float3 n0 = float3( Manifolds[mo], Manifolds[mo + 1], Manifolds[mo + 2] );
            CollideMeshConvex( mo, i, j, n0, 1.0 );
        }
        return;
    }
    if ( NP_IN( NP_VOX ) && kindI == 4.0 && kindJ == 5.0 )
    {
        CollideVoxConvex( mo, j );
        return;
    }

    if ( NP_IN( NP_PRIM ) && kindI == 2.0 && kindJ == 0.0 )
    {
        CollideHullSphere( mo, i, j );
        return;
    }

    if ( NP_IN( NP_PRIM ) && kindI == 0.0 && kindJ == 2.0 )
    {
        CollideHullSphere( mo, j, i );
        FlipManifoldAB( mo, ShPos( j ) - ShPos( i ) );
        return;
    }

    if ( NP_IN( NP_PRIM ) && kindI == 2.0 && kindJ == 2.0 )
    {
        CollideHullHull( mo, i, j );
        return;
    }

    if ( NP_IN( NP_MESH ) && kindI == 3.0 && kindJ == 0.0 )
    {
        CollideMeshSphere( mo, i, j, float3( 0.0, 0.0, 0.0 ), 0.0 );
        if ( sub && (int)Manifolds[mo + 3] >= 1 )
        {
            float3 n0 = float3( Manifolds[mo], Manifolds[mo + 1], Manifolds[mo + 2] );
            CollideMeshSphere( mo, i, j, n0, 1.0 );
        }
        return;
    }

    if ( NP_IN( NP_MESH ) && kindI == 3.0 && kindJ == 2.0 )
    {
        CollideMeshHull( mo, i, j, float3( 0.0, 0.0, 0.0 ), 0.0 );
        if ( sub && (int)Manifolds[mo + 3] >= 1 )
        {
            float3 n0 = float3( Manifolds[mo], Manifolds[mo + 1], Manifolds[mo + 2] );
            CollideMeshHull( mo, i, j, n0, 1.0 );
        }
        return;
    }

    if ( NP_IN( NP_MESH ) && kindI == 3.0 && kindJ == 1.0 )
    {
        CollideMeshCapsule( mo, i, j, float3( 0.0, 0.0, 0.0 ), 0.0 );
        if ( sub && (int)Manifolds[mo + 3] >= 1 )
        {
            float3 n0 = float3( Manifolds[mo], Manifolds[mo + 1], Manifolds[mo + 2] );
            CollideMeshCapsule( mo, i, j, n0, 1.0 );
        }
        return;
    }

    if ( NP_IN( NP_PRIM ) && kindI == 1.0 && kindJ == 1.0 )
    {
        CollideCapsuleCapsule( mo, i, j );
        return;
    }

    if ( NP_IN( NP_PRIM ) && kindI == 1.0 && kindJ == 0.0 )
    {
        CollideCapsuleSphere( mo, i, j );
        return;
    }

    if ( NP_IN( NP_PRIM ) && kindI == 0.0 && kindJ == 1.0 )
    {
        CollideCapsuleSphere( mo, j, i );
        FlipManifoldAB( mo, ShPos( j ) - ShPos( i ) );
        return;
    }

    if ( NP_IN( NP_PRIM ) && kindI == 2.0 && kindJ == 1.0 )
    {
        CollideHullCapsule( mo, i, j );
        return;
    }

    if ( NP_IN( NP_PRIM ) && kindI == 1.0 && kindJ == 2.0 )
    {
        CollideHullCapsule( mo, j, i );
        FlipManifoldAB( mo, ShPos( j ) - ShPos( i ) );
        return;
    }

    if ( NP_IN( NP_VOX ) && kindI == 4.0 )
    {
        if ( kindJ == 0.0 )
            CollideVoxSphere( mo, j );
        else if ( kindJ == 1.0 )
            CollideVoxCapsule( mo, j );
        else if ( kindJ == 2.0 )
            CollideVoxHull( mo, j );
        else
            Manifolds[mo + 3] = 0.0;
        return;
    }

    Manifolds[mo + 3] = -1.0;
}


/* Shape pair of pair p. Manifold anchors come back relative to shape A's position; the solver wants them relative to
   body A's centre, which differs for compound children. */
void CollidePair( uint p, uint cls )
{
    Constraints[p * CON_STRIDE + CON_COLOR] = -1.0;
    uint i = PairHA( p );
    uint j = PairHB( p );
    CollideShapes( p, i, j, PairSub( p ), cls );
    if ( ShIsChild( i ) )
    {
        uint mo = p * MANIFOLD_STRIDE;
        int count = (int)Manifolds[mo + 3];
        float3 d = ShPos( i ) - LoadV3( ShBody( i ), BO_POS );
        [loop]
        for ( int n = 0; n < count; ++n )
        {
            uint ko = mo + 4 + (uint)n * 5;
            Manifolds[ko] += d.x;
            Manifolds[ko + 1] += d.y;
            Manifolds[ko + 2] += d.z;
        }
    }
}

#endif
