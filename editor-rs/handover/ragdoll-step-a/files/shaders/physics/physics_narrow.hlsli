/*
 * physics_narrow.hlsli — narrowphase: GJK pnt/box, sphere, capsule, box SAT with clipping + manifold reduction,
 * static triangle meshes (BVH) and voxel grids. Ported from the s&box GPU Box3D solver; algorithms follow Box3D
 * (distance.c, manifold.c, hull.c) by Erin Catto, MIT License (see LICENSE-Box3D.txt).
 *
 * Manifold (MANIFOLD_STRIDE floats per pair): [0..2] world normal A->B, [3] pnt count (-1 unsupported, 0 none),
 * then 4 points x 5 floats: anchor (relative to A origin, world orientation), separation, feature id (asfloat).
 */
#ifndef SGPU_PHYSICS_NARROW_HLSLI
#define SGPU_PHYSICS_NARROW_HLSLI

#include "physics_common.hlsli"

float B3Stp( float3 a, float3 b, float3 c )
{
    return dot( a, cross( b, c ) );
}

float3 B3BaryEdge( float3 a, float3 b )
{
    float3 ab = b - a;
    return float3( dot( b, ab ), -dot( a, ab ), dot( ab, ab ) );
}

float4 B3BaryTri( float3 a, float3 b, float3 c )
{
    float3 ab = b - a;
    float3 ac = c - a;
    float3 bXC = cross( b, c );
    float3 cXA = cross( c, a );
    float3 aXB = cross( a, b );
    float3 abXAc = cross( ab, ac );
    return float4( dot( bXC, abXAc ), dot( cXA, abXAc ), dot( aXB, abXAc ), dot( abXAc, abXAc ) );
}

struct SxV
{
    float3 wA;
    float3 wB;
    float3 w;
    float a;
    int indexA;
    int indexB;
};

struct Sx
{
    SxV v[4];
    int count;
};

bool B3SolveSimplex2( inout Sx s )
{
    float3 a = s.v[0].w;
    float3 b = s.v[1].w;
    float3 ab = b - a;
    float divisor = dot( ab, ab );
    float u = dot( b, ab );
    float v = -dot( a, ab );

    if ( v <= 0.0 )
    {
        s.count = 1;
        s.v[0].a = 1.0;
        return true;
    }

    if ( u <= 0.0 )
    {
        s.count = 1;
        s.v[0] = s.v[1];
        s.v[0].a = 1.0;
        return true;
    }

    if ( divisor <= 0.0 )
        return false;

    float denominator = 1.0 / divisor;
    s.v[0].a = denominator * u;
    s.v[1].a = denominator * v;
    return true;
}

bool B3SolveSimplex3( inout Sx s )
{
    SxV v1 = s.v[0];
    SxV v2 = s.v[1];
    SxV v3 = s.v[2];

    float3 wAB = B3BaryEdge( v1.w, v2.w );
    float3 wBC = B3BaryEdge( v2.w, v3.w );
    float3 wCA = B3BaryEdge( v3.w, v1.w );

    if ( wAB.y <= 0.0 && wCA.x <= 0.0 )
    {
        s.count = 1;
        s.v[0] = v1;
        s.v[0].a = 1.0;
        return true;
    }

    if ( wBC.y <= 0.0 && wAB.x <= 0.0 )
    {
        s.count = 1;
        s.v[0] = v2;
        s.v[0].a = 1.0;
        return true;
    }

    if ( wCA.y <= 0.0 && wBC.x <= 0.0 )
    {
        s.count = 1;
        s.v[0] = v3;
        s.v[0].a = 1.0;
        return true;
    }

    float4 wABC = B3BaryTri( v1.w, v2.w, v3.w );

    if ( wABC.z <= 0.0 && wAB.x > 0.0 && wAB.y > 0.0 )
    {
        s.count = 2;
        s.v[0] = v1;
        s.v[1] = v2;

        float divisor = wAB.z;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wAB.x / divisor;
        s.v[1].a = wAB.y / divisor;
        return true;
    }

    if ( wABC.x <= 0.0 && wBC.x > 0.0 && wBC.y > 0.0 )
    {
        s.count = 2;
        s.v[0] = v2;
        s.v[1] = v3;

        float divisor = wBC.z;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wBC.x / divisor;
        s.v[1].a = wBC.y / divisor;
        return true;
    }

    if ( wABC.y <= 0.0 && wCA.x > 0.0 && wCA.y > 0.0 )
    {
        s.count = 2;
        s.v[0] = v3;
        s.v[1] = v1;

        float divisor = wCA.z;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wCA.x / divisor;
        s.v[1].a = wCA.y / divisor;
        return true;
    }

    float divisor = wABC.w;
    if ( divisor <= 0.0 )
        return false;

    s.v[0].a = wABC.x / divisor;
    s.v[1].a = wABC.y / divisor;
    s.v[2].a = wABC.z / divisor;
    return true;
}

bool B3SolveSimplex4( inout Sx s )
{
    SxV vertexA = s.v[0];
    SxV vertexB = s.v[1];
    SxV vertexC = s.v[2];
    SxV vertexD = s.v[3];

    float3 wAB = B3BaryEdge( vertexA.w, vertexB.w );
    float3 wAC = B3BaryEdge( vertexA.w, vertexC.w );
    float3 wAD = B3BaryEdge( vertexA.w, vertexD.w );
    float3 wBC = B3BaryEdge( vertexB.w, vertexC.w );
    float3 wCD = B3BaryEdge( vertexC.w, vertexD.w );
    float3 wDB = B3BaryEdge( vertexD.w, vertexB.w );

    if ( wAB.y <= 0.0 && wAC.y <= 0.0 && wAD.y <= 0.0 )
    {
        s.count = 1;
        s.v[0] = vertexA;
        s.v[0].a = 1.0;
        return true;
    }

    if ( wAB.x <= 0.0 && wDB.x <= 0.0 && wBC.y <= 0.0 )
    {
        s.count = 1;
        s.v[0] = vertexB;
        s.v[0].a = 1.0;
        return true;
    }

    if ( wAC.x <= 0.0 && wBC.x <= 0.0 && wCD.y <= 0.0 )
    {
        s.count = 1;
        s.v[0] = vertexC;
        s.v[0].a = 1.0;
        return true;
    }

    if ( wAD.x <= 0.0 && wCD.x <= 0.0 && wDB.y <= 0.0 )
    {
        s.count = 1;
        s.v[0] = vertexD;
        s.v[0].a = 1.0;
        return true;
    }

    float4 wACB = B3BaryTri( vertexA.w, vertexC.w, vertexB.w );
    float4 wABD = B3BaryTri( vertexA.w, vertexB.w, vertexD.w );
    float4 wADC = B3BaryTri( vertexA.w, vertexD.w, vertexC.w );
    float4 wBCD = B3BaryTri( vertexB.w, vertexC.w, vertexD.w );

    if ( wABD.z <= 0.0 && wACB.y <= 0.0 && wAB.x > 0.0 && wAB.y > 0.0 )
    {
        s.count = 2;
        s.v[0] = vertexA;
        s.v[1] = vertexB;

        float divisor = wAB.z;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wAB.x / divisor;
        s.v[1].a = wAB.y / divisor;
        return true;
    }

    if ( wACB.z <= 0.0 && wADC.y <= 0.0 && wAC.x > 0.0 && wAC.y > 0.0 )
    {
        s.count = 2;
        s.v[0] = vertexA;
        s.v[1] = vertexC;

        float divisor = wAC.z;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wAC.x / divisor;
        s.v[1].a = wAC.y / divisor;
        return true;
    }

    if ( wADC.z <= 0.0 && wABD.y <= 0.0 && wAD.x > 0.0 && wAD.y > 0.0 )
    {
        s.count = 2;
        s.v[0] = vertexA;
        s.v[1] = vertexD;

        float divisor = wAD.z;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wAD.x / divisor;
        s.v[1].a = wAD.y / divisor;
        return true;
    }

    if ( wACB.x <= 0.0 && wBCD.z <= 0.0 && wBC.x > 0.0 && wBC.y > 0.0 )
    {
        s.count = 2;
        s.v[0] = vertexB;
        s.v[1] = vertexC;

        float divisor = wBC.z;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wBC.x / divisor;
        s.v[1].a = wBC.y / divisor;
        return true;
    }

    if ( wADC.x <= 0.0 && wBCD.x <= 0.0 && wCD.x > 0.0 && wCD.y > 0.0 )
    {
        s.count = 2;
        s.v[0] = vertexC;
        s.v[1] = vertexD;

        float divisor = wCD.z;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wCD.x / divisor;
        s.v[1].a = wCD.y / divisor;
        return true;
    }

    if ( wABD.x <= 0.0 && wBCD.y <= 0.0 && wDB.x > 0.0 && wDB.y > 0.0 )
    {
        s.count = 2;
        s.v[0] = vertexD;
        s.v[1] = vertexB;

        float divisor = wDB.z;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wDB.x / divisor;
        s.v[1].a = wDB.y / divisor;
        return true;
    }

    float wABCD[5];
    {
        float3 a = vertexA.w;
        float3 b = vertexB.w;
        float3 c = vertexC.w;
        float3 d = vertexD.w;
        float3 ab = b - a;
        float3 ac = c - a;
        float3 ad = d - a;
        float divisor = B3Stp( ab, ac, ad );
        float sgn = divisor < 0.0 ? -1.0 : 1.0;
        wABCD[0] = sgn * B3Stp( b, c, d );
        wABCD[1] = sgn * B3Stp( a, d, c );
        wABCD[2] = sgn * B3Stp( a, b, d );
        wABCD[3] = sgn * B3Stp( a, c, b );
        wABCD[4] = sgn * divisor;
    }

    if ( wABCD[3] < 0.0 && wACB.x > 0.0 && wACB.y > 0.0 && wACB.z > 0.0 )
    {
        s.count = 3;
        s.v[0] = vertexA;
        s.v[1] = vertexC;
        s.v[2] = vertexB;

        float divisor = wACB.w;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wACB.x / divisor;
        s.v[1].a = wACB.y / divisor;
        s.v[2].a = wACB.z / divisor;
        return true;
    }

    if ( wABCD[2] < 0.0 && wABD.x > 0.0 && wABD.y > 0.0 && wABD.z > 0.0 )
    {
        s.count = 3;
        s.v[0] = vertexA;
        s.v[1] = vertexB;
        s.v[2] = vertexD;

        float divisor = wABD.w;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wABD.x / divisor;
        s.v[1].a = wABD.y / divisor;
        s.v[2].a = wABD.z / divisor;
        return true;
    }

    if ( wABCD[1] < 0.0 && wADC.x > 0.0 && wADC.y > 0.0 && wADC.z > 0.0 )
    {
        s.count = 3;
        s.v[0] = vertexA;
        s.v[1] = vertexD;
        s.v[2] = vertexC;

        float divisor = wADC.w;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wADC.x / divisor;
        s.v[1].a = wADC.y / divisor;
        s.v[2].a = wADC.z / divisor;
        return true;
    }

    if ( wABCD[0] < 0.0 && wBCD.x > 0.0 && wBCD.y > 0.0 && wBCD.z > 0.0 )
    {
        s.count = 3;
        s.v[0] = vertexB;
        s.v[1] = vertexC;
        s.v[2] = vertexD;

        float divisor = wBCD.w;
        if ( divisor <= 0.0 )
            return false;

        s.v[0].a = wBCD.x / divisor;
        s.v[1].a = wBCD.y / divisor;
        s.v[2].a = wBCD.z / divisor;
        return true;
    }

    float divisor4 = wABCD[4];
    if ( divisor4 <= 0.0 )
        return false;

    s.v[0].a = wABCD[0] / divisor4;
    s.v[1].a = wABCD[1] / divisor4;
    s.v[2].a = wABCD[2] / divisor4;
    s.v[3].a = wABCD[3] / divisor4;
    return true;
}

float3 B3Blend2V( float s, float3 a, float t, float3 b )
{
    return float3( s * a.x + t * b.x, s * a.y + t * b.y, s * a.z + t * b.z );
}

float3 B3Blend3V( float s, float3 a, float t, float3 b, float u, float3 c )
{
    return float3( s * a.x + t * b.x + u * c.x, s * a.y + t * b.y + u * c.y, s * a.z + t * b.z + u * c.z );
}

void B3Witness( Sx s, out float3 pointA, out float3 pointB )
{
    if ( s.count == 1 )
    {
        pointA = s.v[0].wA;
        pointB = s.v[0].wB;
    }
    else if ( s.count == 2 )
    {
        pointA = B3Blend2V( s.v[0].a, s.v[0].wA, s.v[1].a, s.v[1].wA );
        pointB = B3Blend2V( s.v[0].a, s.v[0].wB, s.v[1].a, s.v[1].wB );
    }
    else if ( s.count == 3 )
    {
        pointA = B3Blend3V( s.v[0].a, s.v[0].wA, s.v[1].a, s.v[1].wA, s.v[2].a, s.v[2].wA );
        pointB = B3Blend3V( s.v[0].a, s.v[0].wB, s.v[1].a, s.v[1].wB, s.v[2].a, s.v[2].wB );
    }
    else
    {
        float3 sum = B3Blend2V( s.v[0].a, s.v[0].wA, s.v[1].a, s.v[1].wA ) +
            B3Blend2V( s.v[2].a, s.v[2].wA, s.v[3].a, s.v[3].wA );
        pointA = sum;
        pointB = sum;
    }
}

int BoxSupport( float3 hv[8], float3 axis )
{
    float3 origin = hv[0];
    int maxIndex = 0;
    float maxProjection = 0.0;

    [loop]
    for ( int index = 1; index < 8; ++index )
    {
        float projection = dot( axis, hv[index] - origin );
        if ( projection > maxProjection )
        {
            maxIndex = index;
            maxProjection = projection;
        }
    }

    return maxIndex;
}

void B3PointHullGjk( float3 hv[8], float3 center, out float3 pointA, out float3 pointB, out float dist )
{
    Sx s;
    s.count = 1;
    s.v[0].indexA = 0;
    s.v[0].indexB = 0;
    s.v[0].wA = hv[0];
    s.v[0].wB = center;
    s.v[0].w = center - hv[0];
    s.v[0].a = 0.0;
    s.v[1] = s.v[0];
    s.v[2] = s.v[0];
    s.v[3] = s.v[0];

    Sx backup = s;
    float distanceSq = 3.402823466e38;
    float3 normal = float3( 0.0, 0.0, 0.0 );

    pointA = float3( 0.0, 0.0, 0.0 );
    pointB = float3( 0.0, 0.0, 0.0 );
    dist = 0.0;

    [loop]
    for ( int iteration = 0; iteration < 32; ++iteration )
    {
        bool solved = false;
        if ( s.count == 1 )
        {
            s.v[0].a = 1.0;
            solved = true;
        }
        else if ( s.count == 2 )
            solved = B3SolveSimplex2( s );
        else if ( s.count == 3 )
            solved = B3SolveSimplex3( s );
        else
            solved = B3SolveSimplex4( s );

        if ( !solved )
        {
            s = backup;
            break;
        }

        if ( s.count == 4 )
        {
            B3Witness( s, pointA, pointB );
            return;
        }

        float oldDistanceSq = distanceSq;
        float3 closestPoint = float3( 0.0, 0.0, 0.0 );
        if ( s.count == 1 )
            closestPoint = s.v[0].w;
        else if ( s.count == 2 )
            closestPoint = B3Blend2V( s.v[0].a, s.v[0].w, s.v[1].a, s.v[1].w );
        else
            closestPoint = B3Blend3V( s.v[0].a, s.v[0].w, s.v[1].a, s.v[1].w, s.v[2].a, s.v[2].w );

        distanceSq = dot( closestPoint, closestPoint );
        if ( distanceSq >= oldDistanceSq )
        {
            s = backup;
            break;
        }

        float3 searchDirection = float3( 0.0, 0.0, 0.0 );
        if ( s.count == 1 )
        {
            searchDirection = -s.v[0].w;
        }
        else if ( s.count == 2 )
        {
            float3 ab = s.v[1].w - s.v[0].w;
            searchDirection = cross( cross( ab, -s.v[0].w ), ab );
        }
        else
        {
            float3 ab = s.v[1].w - s.v[0].w;
            float3 ac = s.v[2].w - s.v[0].w;
            float3 n = cross( ab, ac );
            searchDirection = dot( n, s.v[0].w ) < 0.0 ? n : -n;
        }

        if ( dot( searchDirection, searchDirection ) < 1000.0 * B3_FLT_MIN )
        {
            B3Witness( s, pointA, pointB );
            return;
        }

        normal = -searchDirection;

        int indexA = BoxSupport( hv, -searchDirection );
        float3 supportA = hv[indexA];
        int indexB = 0;
        float3 supportB = center;

        backup = s;

        bool duplicate = false;
        [loop]
        for ( int i = 0; i < s.count; ++i )
        {
            if ( s.v[i].indexA == indexA && s.v[i].indexB == indexB )
            {
                duplicate = true;
                break;
            }
        }

        if ( duplicate )
            break;

        s.v[s.count].indexA = indexA;
        s.v[s.count].indexB = indexB;
        s.v[s.count].wA = supportA;
        s.v[s.count].wB = supportB;
        s.v[s.count].w = supportB - supportA;
        s.count += 1;
    }

    normal = B3NormalizeV( normal );
    if ( !( abs( 1.0 - dot( normal, normal ) ) < 100.0 * B3_FLT_EPSILON ) )
    {
        pointA = float3( 0.0, 0.0, 0.0 );
        pointB = float3( 0.0, 0.0, 0.0 );
        dist = 0.0;
        return;
    }

    B3Witness( s, pointA, pointB );
    float3 d = pointB - pointA;
    dist = sqrt( dot( d, d ) );
}

void WriteManifold1( uint mo, float3 normalLocal, float3 pointLocal, float separation, float4 qA )
{
    M3 matrixA = B3MakeMatrixFromQuat( qA );
    float3 normalWorld = B3MulMV( matrixA, normalLocal );
    float3 anchorA = B3MulMV( matrixA, pointLocal );

    Manifolds[mo] = normalWorld.x;
    Manifolds[mo + 1] = normalWorld.y;
    Manifolds[mo + 2] = normalWorld.z;
    Manifolds[mo + 3] = 1.0;
    Manifolds[mo + 4] = anchorA.x;
    Manifolds[mo + 5] = anchorA.y;
    Manifolds[mo + 6] = anchorA.z;
    Manifolds[mo + 7] = separation;
    Manifolds[mo + 8] = 0.0;
}

void CollideSphereSphere( uint mo, uint a, uint b )
{
    float3 pA = ShPos( a );
    float4 qA = ShRot( a );
    float3 pB = ShPos( b );
    float4 qB = ShRot( b );
    float radiusA = ShDims( a ).x;
    float radiusB = ShDims( b ).x;

    float3 btp = B3InvRotateVector( qA, pB - pA );

    float3 center1 = float3( 0.0, 0.0, 0.0 );
    float3 center2 = btp;

    float totalRadius = radiusA + radiusB;
    float3 offset = center2 - center1;
    float distanceSq = dot( offset, offset );

    float specR = totalRadius + 4.0 * 0.005; /* speculative, as Box3D b3CollideSpheres */
    if ( distanceSq > specR * specR )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    float3 normal = float3( 0.0, 1.0, 0.0 );
    float distance = sqrt( distanceSq );
    if ( distance * distance > 1000.0 * B3_FLT_MIN )
        normal = ( 1.0 / distance ) * offset;

    float3 pnt = 0.5 * ( ( ( center1 + radiusA * normal ) + center2 ) - radiusB * normal );
    float separation = distance - totalRadius;

    WriteManifold1( mo, normal, pnt, separation, qA );
}

void CollideHullSphere( uint mo, uint a, uint b )
{
    float3 pA = ShPos( a );
    float4 qA = ShRot( a );
    float3 pB = ShPos( b );
    float4 qB = ShRot( b );
    float radiusB = ShDims( b ).x;

    float minH = 0.2 * 0.005;
    float3 h = max( float3( minH, minH, minH ), float3( ShDims( a ).x, ShDims( a ).y, ShDims( a ).z ) );

    float3 hv[8];
    hv[0] = float3( h.x, h.y, h.z );
    hv[1] = float3( -h.x, h.y, h.z );
    hv[2] = float3( -h.x, -h.y, h.z );
    hv[3] = float3( h.x, -h.y, h.z );
    hv[4] = float3( h.x, h.y, -h.z );
    hv[5] = float3( -h.x, h.y, -h.z );
    hv[6] = float3( -h.x, -h.y, -h.z );
    hv[7] = float3( h.x, -h.y, -h.z );

    float3 btp = B3InvRotateVector( qA, pB - pA );
    float3 center = btp;

    float3 pointA;
    float3 pointB;
    float dist;
    B3PointHullGjk( hv, center, pointA, pointB, dist );

    float speculativeDistance = 4.0 * 0.005;
    float radius = 0.0 + radiusB;

    if ( dist > radius + speculativeDistance )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    if ( dist > 100.0 * B3_FLT_EPSILON )
    {
        float3 normal = B3NormalizeV( pointB - pointA );
        float3 cA = center + ( 0.0 - dot( center - pointA, normal ) ) * normal;
        float3 cB = center - radiusB * normal;
        float3 pnt = float3(
            0.5 * cA.x + 0.5 * cB.x,
            0.5 * cA.y + 0.5 * cB.y,
            0.5 * cA.z + 0.5 * cB.z );
        float separation = dist - radius;
        WriteManifold1( mo, normal, pnt, separation, qA );
    }
    else
    {
        float3 pn[6];
        float po[6];
        pn[0] = float3( -1.0, 0.0, 0.0 );
        po[0] = h.x;
        pn[1] = float3( 1.0, 0.0, 0.0 );
        po[1] = h.x;
        pn[2] = float3( 0.0, -1.0, 0.0 );
        po[2] = h.y;
        pn[3] = float3( 0.0, 1.0, 0.0 );
        po[3] = h.y;
        pn[4] = float3( 0.0, 0.0, -1.0 );
        po[4] = h.z;
        pn[5] = float3( 0.0, 0.0, 1.0 );
        po[5] = h.z;

        int bestIndex = -1;
        float bestDistance = -3.402823466e38;

        [loop]
        for ( int index = 0; index < 6; ++index )
        {
            float distance = dot( pn[index], center ) - po[index];
            if ( distance > bestDistance )
            {
                bestIndex = index;
                bestDistance = distance;
            }
        }

        float3 normal = pn[bestIndex];
        float3 cA = center + ( 0.0 - dot( center - pointA, normal ) ) * normal;
        float3 cB = center - radiusB * normal;
        float3 pnt = float3(
            0.5 * cA.x + 0.5 * cB.x,
            0.5 * cA.y + 0.5 * cB.y,
            0.5 * cA.z + 0.5 * cB.z );
        float separation = bestDistance - radius;
        WriteManifold1( mo, normal, pnt, separation, qA );
    }
}

void SegSegClosest( float3 p1, float3 q1, float3 p2, float3 q2, out float3 c1, out float3 c2 )
{
    float3 d1 = q1 - p1;
    float3 d2 = q2 - p2;
    float3 r = p1 - p2;
    float a = dot( d1, d1 );
    float e = dot( d2, d2 );
    float f = dot( d2, r );
    float s = 0.0;
    float t = 0.0;

    if ( a <= 1e-9 && e <= 1e-9 )
    {
        c1 = p1;
        c2 = p2;
        return;
    }

    if ( a <= 1e-9 )
    {
        t = clamp( f / e, 0.0, 1.0 );
    }
    else
    {
        float c = dot( d1, r );
        if ( e <= 1e-9 )
        {
            s = clamp( -c / a, 0.0, 1.0 );
        }
        else
        {
            float b = dot( d1, d2 );
            float denom = a * e - b * b;
            if ( denom > 1e-9 )
                s = clamp( ( b * f - c * e ) / denom, 0.0, 1.0 );

            t = ( b * s + f ) / e;
            if ( t < 0.0 )
            {
                t = 0.0;
                s = clamp( -c / a, 0.0, 1.0 );
            }
            else if ( t > 1.0 )
            {
                t = 1.0;
                s = clamp( ( b - c ) / a, 0.0, 1.0 );
            }
        }
    }

    c1 = p1 + d1 * s;
    c2 = p2 + d2 * t;
}

void CollideCapsuleSphere( uint mo, uint a, uint b )
{
    float3 pA = ShPos( a );
    float4 qA = ShRot( a );
    float3 pB = ShPos( b );
    float radiusA = ShDims( a ).x;
    float hA = ShDims( a ).y;
    float radiusB = ShDims( b ).x;

    float3 btp = B3InvRotateVector( qA, pB - pA );
    float3 onSeg = float3( 0.0, clamp( btp.y, -hA, hA ), 0.0 );

    float totalRadius = radiusA + radiusB;
    float spec = 4.0 * 0.005;
    float3 offset = btp - onSeg;
    float distanceSq = dot( offset, offset );

    if ( distanceSq > ( totalRadius + spec ) * ( totalRadius + spec ) )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    float3 normal = float3( 1.0, 0.0, 0.0 );
    float distance = sqrt( distanceSq );
    if ( distance * distance > 1000.0 * B3_FLT_MIN )
        normal = ( 1.0 / distance ) * offset;

    float3 pnt = 0.5 * ( ( onSeg + radiusA * normal ) + ( btp - radiusB * normal ) );
    WriteManifold1( mo, normal, pnt, distance - totalRadius, qA );
}

void CollideCapsuleCapsule( uint mo, uint a, uint b )
{
    float3 pA = ShPos( a );
    float4 qA = ShRot( a );
    float3 pB = ShPos( b );
    float4 qB = ShRot( b );
    float radiusA = ShDims( a ).x;
    float hA = ShDims( a ).y;
    float radiusB = ShDims( b ).x;
    float hB = ShDims( b ).y;

    float3 btp = B3InvRotateVector( qA, pB - pA );
    float4 btq = B3InvMulQuat( qA, qB );
    float3 axisB = B3RotateVector( btq, float3( 0.0, hB, 0.0 ) );

    float3 c1;
    float3 c2;
    SegSegClosest( float3( 0.0, -hA, 0.0 ), float3( 0.0, hA, 0.0 ), btp - axisB, btp + axisB, c1, c2 );

    float totalRadius = radiusA + radiusB;
    float spec = 4.0 * 0.005;
    float3 offset = c2 - c1;
    float distanceSq = dot( offset, offset );

    if ( distanceSq > ( totalRadius + spec ) * ( totalRadius + spec ) )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    float3 normal = float3( 1.0, 0.0, 0.0 );
    float distance = sqrt( distanceSq );
    if ( distance * distance > 1000.0 * B3_FLT_MIN )
        normal = ( 1.0 / distance ) * offset;

    float3 pnt = 0.5 * ( ( c1 + radiusA * normal ) + ( c2 - radiusB * normal ) );
    WriteManifold1( mo, normal, pnt, distance - totalRadius, qA );
}

void CollideHullCapsule( uint mo, uint a, uint b )
{
    float3 pA = ShPos( a );
    float4 qA = ShRot( a );
    float3 pB = ShPos( b );
    float4 qB = ShRot( b );
    float radiusB = ShDims( b ).x;
    float hB = ShDims( b ).y;

    float minH = 0.2 * 0.005;
    float3 h = max( float3( minH, minH, minH ), float3( ShDims( a ).x, ShDims( a ).y, ShDims( a ).z ) );

    float3 hv[8];
    hv[0] = float3( h.x, h.y, h.z );
    hv[1] = float3( -h.x, h.y, h.z );
    hv[2] = float3( -h.x, -h.y, h.z );
    hv[3] = float3( h.x, -h.y, h.z );
    hv[4] = float3( h.x, h.y, -h.z );
    hv[5] = float3( -h.x, h.y, -h.z );
    hv[6] = float3( -h.x, -h.y, -h.z );
    hv[7] = float3( h.x, -h.y, -h.z );

    float3 btp = B3InvRotateVector( qA, pB - pA );
    float4 btq = B3InvMulQuat( qA, qB );
    float3 axisB = B3RotateVector( btq, float3( 0.0, hB, 0.0 ) );

    float spec = 4.0 * 0.005;

    float3 samples[3];
    samples[0] = btp - axisB;
    samples[1] = btp;
    samples[2] = btp + axisB;

    float3 nrm[3];
    float3 pts[3];
    float seps[3];
    bool ok[3];

    [loop]
    for ( int k = 0; k < 3; ++k )
    {
        ok[k] = false;
        float3 center = samples[k];

        float3 pointA;
        float3 pointB;
        float dist;
        B3PointHullGjk( hv, center, pointA, pointB, dist );

        if ( dist > radiusB + spec )
            continue;

        float3 normal;
        if ( dist > 100.0 * B3_FLT_EPSILON )
        {
            normal = B3NormalizeV( pointB - pointA );
            float3 cA = center + ( 0.0 - dot( center - pointA, normal ) ) * normal;
            float3 cB = center - radiusB * normal;
            pts[k] = 0.5 * ( cA + cB );
            seps[k] = dist - radiusB;
            nrm[k] = normal;
            ok[k] = true;
        }
        else
        {
            float3 pn[6];
            float po[6];
            pn[0] = float3( -1.0, 0.0, 0.0 );
            po[0] = h.x;
            pn[1] = float3( 1.0, 0.0, 0.0 );
            po[1] = h.x;
            pn[2] = float3( 0.0, -1.0, 0.0 );
            po[2] = h.y;
            pn[3] = float3( 0.0, 1.0, 0.0 );
            po[3] = h.y;
            pn[4] = float3( 0.0, 0.0, -1.0 );
            po[4] = h.z;
            pn[5] = float3( 0.0, 0.0, 1.0 );
            po[5] = h.z;

            int bestIndex = 0;
            float bestDistance = -3.402823466e38;

            [loop]
            for ( int f = 0; f < 6; ++f )
            {
                float d2 = dot( pn[f], center ) - po[f];
                if ( d2 > bestDistance )
                {
                    bestIndex = f;
                    bestDistance = d2;
                }
            }

            normal = pn[bestIndex];
            float3 cB = center - radiusB * normal;
            pts[k] = cB;
            seps[k] = bestDistance - radiusB;
            nrm[k] = normal;
            ok[k] = true;
        }
    }

    int deep = -1;
    float deepSep = 1e9;

    [unroll]
    for ( int k1 = 0; k1 < 3; ++k1 )
    {
        if ( ok[k1] && seps[k1] < deepSep )
        {
            deepSep = seps[k1];
            deep = k1;
        }
    }

    if ( deep < 0 )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    M3 matrixA = B3MakeMatrixFromQuat( qA );
    float3 normalWorld = B3MulMV( matrixA, nrm[deep] );

    Manifolds[mo] = normalWorld.x;
    Manifolds[mo + 1] = normalWorld.y;
    Manifolds[mo + 2] = normalWorld.z;

    int count = 0;

    [loop]
    for ( int k2 = 0; k2 < 3 && count < 2; ++k2 )
    {
        if ( !ok[k2] )
            continue;
        if ( k2 != deep && dot( nrm[k2], nrm[deep] ) < 0.9 )
            continue;
        if ( k2 == 1 && deep != 1 )
            continue;

        float3 anchor = B3MulMV( matrixA, pts[k2] );
        uint ko = mo + 4 + (uint)count * 5;
        Manifolds[ko] = anchor.x;
        Manifolds[ko + 1] = anchor.y;
        Manifolds[ko + 2] = anchor.z;
        Manifolds[ko + 3] = seps[k2];
        Manifolds[ko + 4] = asfloat( (uint)k2 );
        count++;
    }

    Manifolds[mo + 3] = (float)count;
}

static const uint4 BOX_EDGES[24] =
{
    uint4( 2, 1, 2, 0 ), uint4( 17, 0, 1, 5 ), uint4( 4, 3, 1, 0 ), uint4( 20, 2, 5, 3 ),
    uint4( 6, 5, 5, 0 ), uint4( 23, 4, 6, 4 ), uint4( 0, 7, 6, 0 ), uint4( 18, 6, 2, 2 ),
    uint4( 10, 9, 0, 1 ), uint4( 21, 8, 3, 5 ), uint4( 12, 11, 3, 1 ), uint4( 16, 10, 7, 2 ),
    uint4( 14, 13, 7, 1 ), uint4( 19, 12, 4, 4 ), uint4( 8, 15, 4, 1 ), uint4( 22, 14, 0, 3 ),
    uint4( 7, 17, 3, 2 ), uint4( 9, 16, 2, 5 ), uint4( 11, 19, 6, 2 ), uint4( 5, 18, 7, 4 ),
    uint4( 15, 21, 1, 3 ), uint4( 1, 20, 0, 5 ), uint4( 3, 23, 4, 3 ), uint4( 13, 22, 5, 4 )
};

static const uint BOX_VERT_EDGE[8] = { 8, 1, 0, 9, 13, 3, 5, 11 };
static const uint BOX_FACE_EDGE[6] = { 0, 8, 16, 20, 19, 21 };

struct HullBox
{
    float3 v[8];
    float3 pn[6];
    float po[6];
};

HullBox MakeHullBox( uint b )
{
    float minH = 0.2 * 0.005;
    float3 h = max( float3( minH, minH, minH ), float3( ShDims( b ).x, ShDims( b ).y, ShDims( b ).z ) );

    HullBox hb;
    hb.v[0] = float3( h.x, h.y, h.z );
    hb.v[1] = float3( -h.x, h.y, h.z );
    hb.v[2] = float3( -h.x, -h.y, h.z );
    hb.v[3] = float3( h.x, -h.y, h.z );
    hb.v[4] = float3( h.x, h.y, -h.z );
    hb.v[5] = float3( -h.x, h.y, -h.z );
    hb.v[6] = float3( -h.x, -h.y, -h.z );
    hb.v[7] = float3( h.x, -h.y, -h.z );
    hb.pn[0] = float3( -1.0, 0.0, 0.0 );
    hb.po[0] = h.x;
    hb.pn[1] = float3( 1.0, 0.0, 0.0 );
    hb.po[1] = h.x;
    hb.pn[2] = float3( 0.0, -1.0, 0.0 );
    hb.po[2] = h.y;
    hb.pn[3] = float3( 0.0, 1.0, 0.0 );
    hb.po[3] = h.y;
    hb.pn[4] = float3( 0.0, 0.0, -1.0 );
    hb.po[4] = h.z;
    hb.pn[5] = float3( 0.0, 0.0, 1.0 );
    hb.po[5] = h.z;
    return hb;
}

float3 HullExtents( HullBox hb )
{
    return hb.v[0];
}

struct CV
{
    float3 position;
    float separation;
    uint pair;
};

struct LMPoint
{
    float3 pnt;
    float separation;
    uint pair;
};

struct LManifold
{
    float3 normal;
    int count;
    LMPoint pts[4];
};

uint FlipPairU( uint p )
{
    uint o1 = ( p >> 24 ) & 255u;
    uint i1 = ( p >> 16 ) & 255u;
    uint o2 = ( p >> 8 ) & 255u;
    uint i2 = p & 255u;
    return ( ( 1u - o2 ) << 24 ) | ( i2 << 16 ) | ( ( 1u - o1 ) << 8 ) | i1;
}

int HullSupportBiased( HullBox hb, float3 direction, float bias, out float support )
{
    int minIndex = 0;
    float minValue = 1.0e9;

    [loop]
    for ( int i = 0; i < 8; ++i )
    {
        float d = direction.z * hb.v[i].z + ( direction.y * hb.v[i].y + direction.x * hb.v[i].x );
        float value = bias - d;
        if ( value < minValue )
        {
            minIndex = i;
            minValue = value;
        }
    }

    support = direction.x * hb.v[minIndex].x + direction.y * hb.v[minIndex].y + direction.z * hb.v[minIndex].z;
    return minIndex;
}

int FindIncidentFace( HullBox inc, float3 refNormal, int vertexIndex )
{
    uint startEdge = BOX_VERT_EDGE[vertexIndex];
    int minEdgeIndex = 0;
    float minEdgeProjection = 3.402823466e38;
    float3 edgeOrigin = inc.v[vertexIndex];

    uint e = startEdge;

    [loop]
    for ( int guard = 0; guard < 8; ++guard )
    {
        uint twinIdx = BOX_EDGES[e].y;
        float3 twinOrigin = inc.v[BOX_EDGES[twinIdx].z];
        float3 axis = B3NormalizeV( twinOrigin - edgeOrigin );
        float edgeProjection = abs( dot( axis, refNormal ) );
        if ( edgeProjection < minEdgeProjection )
        {
            minEdgeIndex = (int)e;
            minEdgeProjection = edgeProjection;
        }

        e = BOX_EDGES[twinIdx].x;
        if ( e == startEdge )
            break;
    }

    uint f1 = BOX_EDGES[minEdgeIndex].w;
    uint f2 = BOX_EDGES[BOX_EDGES[minEdgeIndex].y].w;
    return dot( inc.pn[f1], refNormal ) < dot( inc.pn[f2], refNormal ) ? (int)f1 : (int)f2;
}

void LineDistance( float3 p1, float3 d1, float3 p2, float3 d2, out float3 point1, out float3 point2, out float fraction1, out float fraction2 )
{
    float a11 = dot( d1, d1 );
    float a12 = -dot( d1, d2 );
    float a21 = dot( d2, d1 );
    float a22 = -dot( d2, d2 );

    float3 w = p1 - p2;
    float b1 = -dot( d1, w );
    float b2 = -dot( d2, w );

    float det = a11 * a22 - a12 * a21;
    if ( det * det < 1000.0 * B3_FLT_MIN )
    {
        float s1p = dot( p2 - p1, d1 ) / dot( d1, d1 );
        point1 = p1 + s1p * d1;
        fraction1 = s1p;
        point2 = p2;
        fraction2 = 0.0;
        return;
    }

    float s1 = ( a22 * b1 - a12 * b2 ) / det;
    float s2 = ( a11 * b2 - a21 * b1 ) / det;
    point1 = p1 + s1 * d1;
    fraction1 = s1;
    point2 = p2 + s2 * d2;
    fraction2 = s2;
}

float3 B3ArbitraryPerp( float3 v )
{
    float3 p;
    if ( v.x < -0.5 || 0.5 < v.x )
    {
        float a = 0.67;
        float b = -0.42;
        p = float3( a * v.y + b * v.z, -a * v.x, -b * v.x );
    }
    else if ( v.y < -0.5 || 0.5 < v.y )
    {
        float a = 0.67;
        float c = -0.42;
        p = float3( a * v.y, -a * v.x + c * v.z, -c * v.y );
    }
    else
    {
        float a = 0.67;
        float b = -0.42;
        p = float3( a * v.z, b * v.z, -a * v.x - b * v.y );
    }

    return B3NormalizeV( p );
}

void ReduceManifold( inout LManifold m, inout LMPoint points[16], int count )
{
    if ( count <= 4 )
    {
        [loop]
        for ( int i = 0; i < count; ++i )
            m.pts[i] = points[i];
        m.count = count;
        return;
    }

    float3 normal = m.normal;
    float speculativeDistance = 4.0 * 0.005;
    float tolSqr = speculativeDistance * speculativeDistance;
    float bias = 0.95;

    int bestIndex = -1;
    float bestScore = -3.402823466e38;

    float3 searchDirection = B3ArbitraryPerp( normal );

    [loop]
    for ( int i0 = 0; i0 < count; ++i0 )
    {
        if ( points[i0].separation > speculativeDistance )
            continue;

        float score = -points[i0].separation + dot( searchDirection, points[i0].pnt );
        if ( bias * score > bestScore )
        {
            bestIndex = i0;
            bestScore = score;
        }
    }

    if ( bestIndex < 0 )
    {
        m.count = 0;
        return;
    }

    m.pts[0] = points[bestIndex];
    m.count = 1;
    points[bestIndex] = points[count - 1];
    count -= 1;

    float3 a = m.pts[0].pnt;

    bestScore = 0.0;
    bestIndex = -1;

    [loop]
    for ( int i1 = 0; i1 < count; ++i1 )
    {
        float3 d = points[i1].pnt - a;
        float3 vv = d - dot( d, normal ) * normal;
        float distanceSquared = dot( vv, vv );
        float separation = max( 0.0, -points[i1].separation );
        float score = distanceSquared + 4.0 * separation * separation;
        if ( bias * score > bestScore )
        {
            bestScore = score;
            bestIndex = i1;
        }
    }

    if ( bestScore < tolSqr )
        return;

    m.pts[1] = points[bestIndex];
    m.count = 2;
    points[bestIndex] = points[count - 1];
    count -= 1;

    float3 b = m.pts[1].pnt;

    bestScore = tolSqr;
    bestIndex = -1;
    float bestSignedArea = 0.0;
    float3 ba = b - a;

    [loop]
    for ( int i2 = 0; i2 < count; ++i2 )
    {
        float signedArea = dot( normal, cross( ba, points[i2].pnt - a ) );
        float score = abs( signedArea );
        if ( bias * score >= bestScore )
        {
            bestScore = score;
            bestIndex = i2;
            bestSignedArea = signedArea;
        }
    }

    if ( bestIndex < 0 )
        return;

    m.pts[2] = points[bestIndex];
    m.count = 3;
    points[bestIndex] = points[count - 1];
    count -= 1;

    float3 c = m.pts[2].pnt;

    bestScore = tolSqr;
    bestIndex = -1;
    float sgn = bestSignedArea < 0.0 ? -1.0 : 1.0;

    [loop]
    for ( int i3 = 0; i3 < count; ++i3 )
    {
        float3 pp = points[i3].pnt;
        float u1 = sgn * dot( normal, cross( pp - a, ba ) );
        float u2 = sgn * dot( normal, cross( pp - b, c - b ) );
        float u3 = sgn * dot( normal, cross( pp - c, a - c ) );
        float score = max( u1, max( u2, u3 ) );

        if ( bias * score > bestScore )
        {
            bestScore = score;
            bestIndex = i3;
        }
    }

    if ( bestIndex >= 0 )
    {
        m.pts[m.count] = points[bestIndex];
        m.count += 1;
    }
}

bool BuildFaceContact( out LManifold m, HullBox refH, HullBox incH, float4 xfq, float3 xfp, int refFace, int incVertex, out float minSeparation )
{
    m.normal = float3( 0.0, 0.0, 0.0 );
    m.count = 0;
    LMPoint zeroPt;
    zeroPt.pnt = float3( 0.0, 0.0, 0.0 );
    zeroPt.separation = 0.0;
    zeroPt.pair = 0u;
    m.pts[0] = zeroPt;
    m.pts[1] = zeroPt;
    m.pts[2] = zeroPt;
    m.pts[3] = zeroPt;
    minSeparation = 0.0;

    float3 refN = refH.pn[refFace];
    float refO = refH.po[refFace];

    float3 refNormalInB = B3InvRotateVector( xfq, refN );
    int incFace = FindIncidentFace( incH, refNormalInB, incVertex );

    CV buf1[16];
    CV buf2[16];

    M3 matrix = B3MakeMatrixFromQuat( xfq );
    uint startInc = BOX_FACE_EDGE[incFace];
    uint e = startInc;
    int pointCount = 0;

    [loop]
    for ( int guard = 0; guard < 8; ++guard )
    {
        uint nextE = BOX_EDGES[e].x;
        float3 pos = B3MulMV( matrix, incH.v[BOX_EDGES[nextE].z] ) + xfp;
        buf1[pointCount].position = pos;
        buf1[pointCount].separation = dot( refN, pos ) - refO;
        buf1[pointCount].pair = ( 1u << 24 ) | ( e << 16 ) | ( 1u << 8 ) | nextE;
        pointCount += 1;
        e = nextE;
        if ( e == startInc )
            break;
    }

    uint startRef = BOX_FACE_EDGE[refFace];
    uint edgeIndex = startRef;

    [loop]
    for ( int side = 0; side < 8; ++side )
    {
        uint nextEdgeIndex = BOX_EDGES[edgeIndex].x;
        float3 vertex1 = refH.v[BOX_EDGES[edgeIndex].z];
        float3 vertex2 = refH.v[BOX_EDGES[nextEdgeIndex].z];
        float3 tangent = B3NormalizeV( vertex2 - vertex1 );
        float3 binormal = cross( tangent, refN );
        float clipO = dot( binormal, vertex1 );

        CV vertexP = buf1[pointCount - 1];
        float distance1 = dot( binormal, vertexP.position ) - clipO;
        int outCount = 0;

        [loop]
        for ( int index = 0; index < pointCount; ++index )
        {
            CV vertex2c = buf1[index];
            float distance2 = dot( binormal, vertex2c.position ) - clipO;

            if ( distance1 <= 0.0 && distance2 <= 0.0 )
            {
                buf2[outCount] = vertex2c;
                outCount += 1;
            }
            else if ( distance1 <= 0.0 && distance2 > 0.0 )
            {
                float fraction = distance1 / ( distance1 - distance2 );
                float3 position = vertexP.position + fraction * ( vertex2c.position - vertexP.position );
                CV vtx;
                vtx.position = position;
                vtx.separation = dot( refN, position ) - refO;
                vtx.pair = ( vertex2c.pair & 0xFFFF0000u ) | edgeIndex;
                buf2[outCount] = vtx;
                outCount += 1;
            }
            else if ( distance2 <= 0.0 && distance1 > 0.0 )
            {
                float fraction = distance1 / ( distance1 - distance2 );
                float3 position = vertexP.position + fraction * ( vertex2c.position - vertexP.position );
                CV vtx;
                vtx.position = position;
                vtx.separation = dot( refN, position ) - refO;
                vtx.pair = ( edgeIndex << 16 ) | ( vertexP.pair & 0x0000FFFFu );
                buf2[outCount] = vtx;
                outCount += 1;

                buf2[outCount] = vertex2c;
                outCount += 1;
            }

            vertexP = vertex2c;
            distance1 = distance2;
        }

        pointCount = outCount;

        [loop]
        for ( int k = 0; k < pointCount; ++k )
            buf1[k] = buf2[k];

        if ( pointCount < 3 )
            return false;

        edgeIndex = nextEdgeIndex;
        if ( edgeIndex == startRef )
            break;
    }

    LMPoint points[16];
    float minSep = 3.402823466e38;

    m.normal = refN;

    [loop]
    for ( int i = 0; i < pointCount; ++i )
    {
        points[i].pnt = buf1[i].position - ( 0.5 * buf1[i].separation ) * refN;
        points[i].separation = buf1[i].separation;
        points[i].pair = buf1[i].pair;
        minSep = min( minSep, buf1[i].separation );
    }

    if ( minSep >= 4.0 * 0.005 )
        return false;

    ReduceManifold( m, points, pointCount );

    minSeparation = minSep;
    return true;
}

bool BuildEdgeContact( out LManifold m, HullBox hA, HullBox hB, float4 btq, float3 btp, float3 axisNormal, int indexA, int indexB )
{
    m.normal = float3( 0.0, 0.0, 0.0 );
    m.count = 0;
    LMPoint zeroPt;
    zeroPt.pnt = float3( 0.0, 0.0, 0.0 );
    zeroPt.separation = 0.0;
    zeroPt.pair = 0u;
    m.pts[0] = zeroPt;
    m.pts[1] = zeroPt;
    m.pts[2] = zeroPt;
    m.pts[3] = zeroPt;

    float3 pA = hA.v[BOX_EDGES[indexA].z];
    float3 qA = hA.v[BOX_EDGES[BOX_EDGES[indexA].y].z];
    float3 eA = qA - pA;

    float3 pB = B3RotateVector( btq, hB.v[BOX_EDGES[indexB].z] ) + btp;
    float3 qB = B3RotateVector( btq, hB.v[BOX_EDGES[BOX_EDGES[indexB].y].z] ) + btp;
    float3 eB = qB - pB;

    float3 point1;
    float3 point2;
    float fraction1;
    float fraction2;
    LineDistance( pA, eA, pB, eB, point1, point2, fraction1, fraction2 );

    if ( !( 0.0 <= fraction1 && fraction1 <= 1.0 && 0.0 <= fraction2 && fraction2 <= 1.0 ) )
        return false;

    float separation = dot( axisNormal, point2 - point1 );
    float3 pnt = 0.5 * ( point1 + point2 );

    m.normal = axisNormal;
    m.count = 1;
    m.pts[0].pnt = pnt;
    m.pts[0].separation = separation;
    m.pts[0].pair = ( (uint)indexA << 16 ) | ( 1u << 8 ) | (uint)indexB;
    return true;
}

void CollideHullHull( uint mo, uint a, uint b )
{
    float3 pAw = ShPos( a );
    float4 qAw = ShRot( a );
    float3 pBw = ShPos( b );
    float4 qBw = ShRot( b );

    HullBox hA = MakeHullBox( a );
    HullBox hB = MakeHullBox( b );

    float4 btq = B3InvMulQuat( qAw, qBw );
    float3 btp = B3InvRotateVector( qAw, pBw - pAw );

    M3 R = B3MakeMatrixFromQuat( btq );
    M3 invR = B3Transpose( R );

    float speculativeDistance = 4.0 * 0.005;
    float linearSlop = 0.005;

    float faceASep = -3.402823466e38;
    int faceAIndexA = -1;
    int faceAIndexB = -1;
    float3 faceANormal = float3( 0.0, 0.0, 0.0 );

    float faceBSep = -3.402823466e38;
    int faceBIndexA = -1;
    int faceBIndexB = -1;
    float3 faceBNormal = float3( 0.0, 0.0, 0.0 );

    float edgeSep = -3.402823466e38;
    int edgeIndexA = -1;
    int edgeIndexB = -1;
    float3 edgeNormal = float3( 0.0, 0.0, 0.0 );

    float3 hBExt = HullExtents( hB );
    float3 cB = float3( 0.0, 0.0, 0.0 );

    [loop]
    for ( int fa = 0; fa < 6; ++fa )
    {
        float3 n = hA.pn[fa];
        float3 direction = -B3MulMV( invR, n );
        float planeSeparation = dot( n, btp ) - hA.po[fa];
        float biasB = dot( direction, cB ) + 1.0625 * dot( abs( direction ), hBExt );
        float support;
        int vertexIndex = HullSupportBiased( hB, direction, biasB, support );
        float separation = planeSeparation - support;
        if ( separation > faceASep )
        {
            faceANormal = n;
            faceASep = separation;
            faceAIndexA = fa;
            faceAIndexB = vertexIndex;
            if ( separation > speculativeDistance )
            {
                Manifolds[mo + 3] = 0.0;
                return;
            }
        }
    }

    float3 hAExt = HullExtents( hA );
    float3 cA = float3( 0.0, 0.0, 0.0 );

    [loop]
    for ( int fb = 0; fb < 6; ++fb )
    {
        float3 n = hB.pn[fb];
        float3 direction = -B3MulMV( R, n );
        float planeSeparation = dot( direction, btp ) - hB.po[fb];
        float biasA = dot( direction, cA ) + 1.0625 * dot( abs( direction ), hAExt );
        float support;
        int vertexIndex = HullSupportBiased( hA, direction, biasA, support );
        float separation = planeSeparation - support;
        if ( separation > faceBSep )
        {
            faceBNormal = direction;
            faceBSep = separation;
            faceBIndexA = vertexIndex;
            faceBIndexB = fb;
            if ( separation > speculativeDistance )
            {
                Manifolds[mo + 3] = 0.0;
                return;
            }
        }
    }

    float3 bFN[6];
    [loop]
    for ( int f = 0; f < 6; ++f )
        bFN[f] = -B3MulMV( R, hB.pn[f] );

    float3 bW[8];
    [loop]
    for ( int vtx = 0; vtx < 8; ++vtx )
        bW[vtx] = -( B3MulMV( R, hB.v[vtx] ) + btp );

    float EPS = -0.0001;
    float squaredTol = 0.005 * 0.005;

    [loop]
    for ( int jj = 0; jj < 12; ++jj )
    {
        uint be = (uint)( 2 * jj );
        uint bt = BOX_EDGES[be].y;
        float3 C = bFN[BOX_EDGES[be].w];
        float3 D = bFN[BOX_EDGES[bt].w];
        float3 bv0 = bW[BOX_EDGES[be].z];
        float3 DC = bW[BOX_EDGES[bt].z] - bW[BOX_EDGES[be].z];

        [loop]
        for ( int ii = 0; ii < 12; ++ii )
        {
            uint ae = (uint)( 2 * ii );
            uint at = BOX_EDGES[ae].y;
            float3 aN0 = hA.pn[BOX_EDGES[ae].w];
            float3 aN1 = hA.pn[BOX_EDGES[at].w];
            float3 av0 = hA.v[BOX_EDGES[ae].z];
            float3 aD = hA.v[BOX_EDGES[at].z] - av0;
            float aTol = squaredTol * ( aD.x * aD.x + aD.y * aD.y + aD.z * aD.z );

            float CBA = C.x * aD.x + ( C.y * aD.y + C.z * aD.z );
            float DBA = D.x * aD.x + ( D.y * aD.y + D.z * aD.z );
            if ( CBA * DBA >= EPS )
                continue;

            float ADC = aN0.x * DC.x + ( aN0.y * DC.y + aN0.z * DC.z );
            float BDC = aN1.x * DC.x + ( aN1.y * DC.y + aN1.z * DC.z );
            if ( ADC * BDC >= EPS || CBA * BDC >= EPS )
                continue;

            float maxCD = max( CBA * CBA, DBA * DBA );
            if ( maxCD <= aTol )
                continue;

            float t = -CBA / ( DBA - CBA );

            float nx = C.x + t * ( D.x - C.x );
            float ny = C.y + t * ( D.y - C.y );
            float nz = C.z + t * ( D.z - C.z );
            float len2 = nx * nx + ( ny * ny + nz * nz );
            float inv = 1.0 / sqrt( len2 );
            nx *= inv;
            ny *= inv;
            nz *= inv;

            float sx = av0.x + bv0.x;
            float sy = av0.y + bv0.y;
            float sz = av0.z + bv0.z;

            float separation = -( sx * nx + ( sy * ny + sz * nz ) );
            if ( separation > edgeSep )
            {
                edgeNormal = float3( nx, ny, nz );
                edgeSep = separation;
                edgeIndexA = 2 * ii;
                edgeIndexB = 2 * jj;

                if ( separation > speculativeDistance )
                {
                    Manifolds[mo + 3] = 0.0;
                    return;
                }
            }
        }
    }

    LManifold m;
    float clipSeparation = 0.0;
    bool touching = false;

    if ( faceASep > faceBSep )
    {
        touching = BuildFaceContact( m, hA, hB, btq, btp, faceAIndexA, faceAIndexB, clipSeparation );
    }
    else
    {
        float4 atbq = float4( -btq.x, -btq.y, -btq.z, btq.w );
        float3 atbp = B3InvRotateVector( btq, -btp );
        touching = BuildFaceContact( m, hB, hA, atbq, atbp, faceBIndexB, faceBIndexA, clipSeparation );

        if ( touching )
        {
            M3 matBtoA = B3MakeMatrixFromQuat( btq );
            m.normal = -B3MulMV( matBtoA, m.normal );

            [loop]
            for ( int i = 0; i < m.count; ++i )
            {
                m.pts[i].pnt = B3MulMV( matBtoA, m.pts[i].pnt ) + btp;
                m.pts[i].pair = FlipPairU( m.pts[i].pair );
            }
        }
    }

    if ( !touching )
    {
        m.count = 0;
        clipSeparation = 0.0;
    }

    if ( edgeIndexA >= 0 && ( m.count == 0 || edgeSep > clipSeparation + linearSlop ) )
    {
        LManifold em;
        bool edgeTouching = BuildEdgeContact( em, hA, hB, btq, btp, edgeNormal, edgeIndexA, edgeIndexB );
        if ( edgeTouching && em.count == 1 )
            m = em;
    }

    if ( m.count == 0 )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    M3 matrixA = B3MakeMatrixFromQuat( qAw );
    float3 normalWorld = B3MulMV( matrixA, m.normal );

    Manifolds[mo] = normalWorld.x;
    Manifolds[mo + 1] = normalWorld.y;
    Manifolds[mo + 2] = normalWorld.z;
    Manifolds[mo + 3] = (float)m.count;

    [loop]
    for ( int i = 0; i < m.count; ++i )
    {
        float3 anchorA = B3MulMV( matrixA, m.pts[i].pnt );
        uint k = mo + 4 + (uint)i * 5;
        Manifolds[k] = anchorA.x;
        Manifolds[k + 1] = anchorA.y;
        Manifolds[k + 2] = anchorA.z;
        Manifolds[k + 3] = m.pts[i].separation;
        Manifolds[k + 4] = asfloat( m.pts[i].pair );
    }
}

float3 ClosestPtPointTriangle( float3 p, float3 a, float3 b, float3 c )
{
    float3 ab = b - a;
    float3 ac = c - a;
    float3 ap = p - a;
    float d1 = dot( ab, ap );
    float d2 = dot( ac, ap );
    if ( d1 <= 0.0 && d2 <= 0.0 )
        return a;

    float3 bp = p - b;
    float d3 = dot( ab, bp );
    float d4 = dot( ac, bp );
    if ( d3 >= 0.0 && d4 <= d3 )
        return b;

    float vc = d1 * d4 - d3 * d2;
    if ( vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 )
        return a + ( d1 / ( d1 - d3 ) ) * ab;

    float3 cp = p - c;
    float d5 = dot( ab, cp );
    float d6 = dot( ac, cp );
    if ( d6 >= 0.0 && d5 <= d6 )
        return c;

    float vb = d5 * d2 - d1 * d6;
    if ( vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 )
        return a + ( d2 / ( d2 - d6 ) ) * ac;

    float va = d3 * d6 - d5 * d4;
    if ( va <= 0.0 && ( d4 - d3 ) >= 0.0 && ( d5 - d6 ) >= 0.0 )
        return b + ( ( d4 - d3 ) / ( ( d4 - d3 ) + ( d5 - d6 ) ) ) * ( c - b );

    float denom = 1.0 / ( va + vb + vc );
    float v = vb * denom;
    float w = vc * denom;
    return a + v * ab + w * ac;
}

/* ------------------------------------------------------------------ static triangle meshes (BVH)
   The source scanned triangles rasterised into the broadphase grid. Here every mesh has its own BVH (built on
   the CPU at upload: nodes of 2 float4, lo.xyz|first and hi.xyz|count, count > 0 = leaf over triangles
   [first, first+count), else children first and first+1). Contacts are computed in the mesh's local frame and
   written relative to the mesh body origin in world orientation, like every other manifold. */
#define BVH_STACK 32

struct MeshFrame
{
    float3 p;
    float4 q;
    uint nodeBase;
    uint triBase;
};

MeshFrame LoadMeshFrame( uint m )
{
    MeshFrame f;
    f.p = ShPos( m );
    f.q = ShRot( m );
    uint id = ShMeshId( m );
    uint4 info = MeshInfo[id];
    f.nodeBase = info.x;
    f.triBase = info.y;
    return f;
}

/* world AABB -> mesh local AABB */
void MeshLocalBox( MeshFrame f, float3 lo, float3 hi, out float3 llo, out float3 lhi )
{
    float3 c = 0.5 * ( lo + hi );
    float3 e = 0.5 * ( hi - lo );
    M3 r = B3MakeMatrixFromQuat( f.q );
    float3 cl = B3InvRotateVector( f.q, c - f.p );
    float3 el = float3(
        abs( r.cx.x ) * e.x + abs( r.cx.y ) * e.y + abs( r.cx.z ) * e.z,
        abs( r.cy.x ) * e.x + abs( r.cy.y ) * e.y + abs( r.cy.z ) * e.z,
        abs( r.cz.x ) * e.x + abs( r.cz.y ) * e.y + abs( r.cz.z ) * e.z );
    llo = cl - el;
    lhi = cl + el;
}

void LoadTri( MeshFrame f, uint t, out float3 ta, out float3 tb, out float3 tc )
{
    uint to = ( f.triBase + t ) * 9u;
    ta = float3( MeshTris[to], MeshTris[to + 1], MeshTris[to + 2] );
    tb = float3( MeshTris[to + 3], MeshTris[to + 4], MeshTris[to + 5] );
    tc = float3( MeshTris[to + 6], MeshTris[to + 7], MeshTris[to + 8] );
}

/* BVH traversal state: call BvhNext until it returns false; t is the next triangle overlapping [qlo, qhi] */
struct BvhIter
{
    uint stack[BVH_STACK];
    int sp;
    uint leafT;
    uint leafEnd;
};

void BvhBegin( inout BvhIter it )
{
    it.sp = 1;
    it.stack[0] = 0;
    it.leafT = 0;
    it.leafEnd = 0;
}

bool BvhNext( inout BvhIter it, MeshFrame f, float3 qlo, float3 qhi, out uint t )
{
    t = 0;
    [loop]
    while ( true )
    {
        if ( it.leafT < it.leafEnd )
        {
            t = it.leafT;
            it.leafT += 1;
            return true;
        }

        if ( it.sp == 0 )
            return false;

        it.sp -= 1;
        uint n = it.stack[it.sp];
        float4 nlo = MeshNodes[( f.nodeBase + n ) * 2];
        float4 nhi = MeshNodes[( f.nodeBase + n ) * 2 + 1];
        if ( qlo.x > nhi.x || qlo.y > nhi.y || qlo.z > nhi.z || nlo.x > qhi.x || nlo.y > qhi.y || nlo.z > qhi.z )
            continue;

        uint first = asuint( nlo.w );
        uint count = asuint( nhi.w );
        if ( count > 0 )
        {
            it.leafT = first;
            it.leafEnd = first + count;
        }
        else if ( it.sp + 2 <= BVH_STACK )
        {
            it.stack[it.sp] = first + 1;
            it.stack[it.sp + 1] = first;
            it.sp += 2;
        }
    }
    return false;
}

void WriteMeshPoint( uint mo, int k, MeshFrame f, float3 pointLocal, float sep, uint feature )
{
    float3 anchor = B3RotateVector( f.q, pointLocal );
    uint ko = mo + 4 + (uint)k * 5;
    Manifolds[ko] = anchor.x;
    Manifolds[ko + 1] = anchor.y;
    Manifolds[ko + 2] = anchor.z;
    Manifolds[ko + 3] = sep;
    Manifolds[ko + 4] = asfloat( feature );
}

void WriteMeshNormal( uint mo, MeshFrame f, float3 normalLocal )
{
    float3 n = B3RotateVector( f.q, normalLocal );
    Manifolds[mo] = n.x;
    Manifolds[mo + 1] = n.y;
    Manifolds[mo + 2] = n.z;
}

void CollideMeshSphere( uint mo, uint m, uint b, float3 excludeN, float excludeOn )
{
    MeshFrame f = LoadMeshFrame( m );
    float3 pB = B3InvRotateVector( f.q, ShPos( b ) - f.p );
    float3 exN = B3InvRotateVector( f.q, excludeN );
    float radius = ShDims( b ).x;
    float speculativeDistance = 4.0 * 0.005;
    float3 vel = LoadV3( ShBody( b ), BO_VEL );
    float window = speculativeDistance + min( sqrt( dot( vel, vel ) ) * StepDt, 6.0 );

    uint kb = ShBody( b ) * 6;
    float3 qlo, qhi;
    MeshLocalBox( f, float3( Aabbs[kb], Aabbs[kb + 1], Aabbs[kb + 2] ), float3( Aabbs[kb + 3], Aabbs[kb + 4], Aabbs[kb + 5] ), qlo, qhi );

    float bestSep = window;
    float3 bestPoint = float3( 0.0, 0.0, 0.0 );
    float3 bestNormal = float3( 0.0, 1.0, 0.0 );
    uint bestTri = 0u;
    bool found = false;

    BvhIter it;
    BvhBegin( it );
    uint t;
    [loop]
    while ( BvhNext( it, f, qlo, qhi, t ) )
    {
        float3 ta, tb, tc;
        LoadTri( f, t, ta, tb, tc );

        float3 cp = ClosestPtPointTriangle( pB, ta, tb, tc );
        float3 d = pB - cp;
        float dist = sqrt( dot( d, d ) );
        float sep = dist - radius;
        if ( sep >= bestSep )
            continue;

        float3 nrm;
        if ( dist > 1000.0 * B3_FLT_MIN )
            nrm = ( 1.0 / dist ) * d;
        else
            nrm = B3NormalizeV( cross( tb - ta, tc - ta ) );

        if ( excludeOn > 0.0 && dot( nrm, exN ) >= 0.9 )
            continue;

        bestSep = sep;
        bestPoint = cp;
        bestNormal = nrm;
        bestTri = t;
        found = true;
    }

    if ( !found )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    WriteMeshNormal( mo, f, bestNormal );
    Manifolds[mo + 3] = 1.0;
    WriteMeshPoint( mo, 0, f, bestPoint, bestSep, bestTri << 3 );
}

void CollideMeshHull( uint mo, uint m, uint b, float3 excludeN, float excludeOn )
{
    MeshFrame f = LoadMeshFrame( m );
    float3 pB = B3InvRotateVector( f.q, ShPos( b ) - f.p );
    float4 qB = B3InvMulQuat( f.q, ShRot( b ) );
    float3 exN = B3InvRotateVector( f.q, excludeN );
    M3 rB = B3MakeMatrixFromQuat( qB );
    float minH = 0.2 * 0.005;
    float3 h = max( float3( minH, minH, minH ), ShDims( b ) );
    float speculativeDistance = 4.0 * 0.005;
    float3 vel = LoadV3( ShBody( b ), BO_VEL );
    float3 omega = LoadV3( ShBody( b ), BO_ANGVEL );
    float sweep = sqrt( dot( vel, vel ) ) + sqrt( dot( omega, omega ) ) * sqrt( dot( h, h ) );
    float window = speculativeDistance + min( sweep * StepDt, 6.0 );

    float cornerRadius = min( 0.08, 0.3 * min( h.x, min( h.y, h.z ) ) );
    float3 hc = h - cornerRadius;

    float3 corners[8];
    corners[0] = pB + B3MulMV( rB, float3( hc.x, hc.y, hc.z ) );
    corners[1] = pB + B3MulMV( rB, float3( -hc.x, hc.y, hc.z ) );
    corners[2] = pB + B3MulMV( rB, float3( hc.x, -hc.y, hc.z ) );
    corners[3] = pB + B3MulMV( rB, float3( -hc.x, -hc.y, hc.z ) );
    corners[4] = pB + B3MulMV( rB, float3( hc.x, hc.y, -hc.z ) );
    corners[5] = pB + B3MulMV( rB, float3( -hc.x, hc.y, -hc.z ) );
    corners[6] = pB + B3MulMV( rB, float3( hc.x, -hc.y, -hc.z ) );
    corners[7] = pB + B3MulMV( rB, float3( -hc.x, -hc.y, -hc.z ) );

    float bestSep[8];
    float3 bestPt[8];
    float3 bestN[8];
    uint bestT[8];
    bool found[8];

    [unroll]
    for ( int k0 = 0; k0 < 8; ++k0 )
    {
        bestSep[k0] = window;
        bestPt[k0] = float3( 0.0, 0.0, 0.0 );
        bestN[k0] = float3( 0.0, 1.0, 0.0 );
        bestT[k0] = 0u;
        found[k0] = false;
    }

    uint kb = ShBody( b ) * 6;
    float3 qlo, qhi;
    MeshLocalBox( f, float3( Aabbs[kb], Aabbs[kb + 1], Aabbs[kb + 2] ), float3( Aabbs[kb + 3], Aabbs[kb + 4], Aabbs[kb + 5] ), qlo, qhi );

    BvhIter it;
    BvhBegin( it );
    uint t;
    [loop]
    while ( BvhNext( it, f, qlo, qhi, t ) )
    {
        float3 ta, tb, tc;
        LoadTri( f, t, ta, tb, tc );

        [loop]
        for ( int k = 0; k < 8; ++k )
        {
            float3 cp = ClosestPtPointTriangle( corners[k], ta, tb, tc );
            float3 d = corners[k] - cp;
            float dist = sqrt( dot( d, d ) );
            float sep = dist - cornerRadius;
            if ( sep >= bestSep[k] )
                continue;

            float3 nrm;
            if ( dist > 1000.0 * B3_FLT_MIN )
                nrm = ( 1.0 / dist ) * d;
            else
                nrm = B3NormalizeV( cross( tb - ta, tc - ta ) );

            if ( excludeOn > 0.0 && dot( nrm, exN ) >= 0.9 )
                continue;

            bestSep[k] = sep;
            bestPt[k] = cp;
            bestN[k] = nrm;
            bestT[k] = t;
            found[k] = true;
        }
    }

    int deep = -1;
    float deepSep = window;
    [unroll]
    for ( int k1 = 0; k1 < 8; ++k1 )
    {
        if ( found[k1] && bestSep[k1] < deepSep )
        {
            deepSep = bestSep[k1];
            deep = k1;
        }
    }

    if ( deep < 0 )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    float3 normal = bestN[deep];
    WriteMeshNormal( mo, f, normal );

    int count = 0;
    [loop]
    for ( int k2 = 0; k2 < 8 && count < 4; ++k2 )
    {
        if ( !found[k2] )
            continue;
        if ( k2 != deep && dot( bestN[k2], normal ) < 0.9 )
            continue;

        WriteMeshPoint( mo, count, f, bestPt[k2], bestSep[k2], ( bestT[k2] << 3 ) | (uint)k2 );
        count++;
    }

    Manifolds[mo + 3] = (float)count;
}

void CollideMeshCapsule( uint mo, uint m, uint b, float3 excludeN, float excludeOn )
{
    MeshFrame f = LoadMeshFrame( m );
    float3 pB = B3InvRotateVector( f.q, ShPos( b ) - f.p );
    float4 qB = B3InvMulQuat( f.q, ShRot( b ) );
    float3 exN = B3InvRotateVector( f.q, excludeN );
    float radius = ShDims( b ).x;
    float hB = ShDims( b ).y;
    float3 axis = B3RotateVector( qB, float3( 0.0, hB, 0.0 ) );

    float speculativeDistance = 4.0 * 0.005;
    float3 vel = LoadV3( ShBody( b ), BO_VEL );
    float3 omega = LoadV3( ShBody( b ), BO_ANGVEL );
    float sweep = sqrt( dot( vel, vel ) ) + sqrt( dot( omega, omega ) ) * ( hB + radius );
    float window = speculativeDistance + min( sweep * StepDt, 6.0 );

    float3 samples[5];
    samples[0] = pB - axis;
    samples[1] = pB - 0.5 * axis;
    samples[2] = pB;
    samples[3] = pB + 0.5 * axis;
    samples[4] = pB + axis;

    float bestSep[5];
    float3 bestPt[5];
    float3 bestN[5];
    uint bestT[5];
    bool found[5];

    [unroll]
    for ( int k0 = 0; k0 < 5; ++k0 )
    {
        bestSep[k0] = window;
        bestPt[k0] = float3( 0.0, 0.0, 0.0 );
        bestN[k0] = float3( 0.0, 1.0, 0.0 );
        bestT[k0] = 0u;
        found[k0] = false;
    }

    uint kb = ShBody( b ) * 6;
    float3 qlo, qhi;
    MeshLocalBox( f, float3( Aabbs[kb], Aabbs[kb + 1], Aabbs[kb + 2] ), float3( Aabbs[kb + 3], Aabbs[kb + 4], Aabbs[kb + 5] ), qlo, qhi );

    BvhIter it;
    BvhBegin( it );
    uint t;
    [loop]
    while ( BvhNext( it, f, qlo, qhi, t ) )
    {
        float3 ta, tb, tc;
        LoadTri( f, t, ta, tb, tc );

        [loop]
        for ( int k = 0; k < 5; ++k )
        {
            float3 cp = ClosestPtPointTriangle( samples[k], ta, tb, tc );
            float3 d = samples[k] - cp;
            float dist = sqrt( dot( d, d ) );
            float sep = dist - radius;
            if ( sep >= bestSep[k] )
                continue;

            float3 nrm;
            if ( dist > 1000.0 * B3_FLT_MIN )
                nrm = ( 1.0 / dist ) * d;
            else
                nrm = B3NormalizeV( cross( tb - ta, tc - ta ) );

            if ( excludeOn > 0.0 && dot( nrm, exN ) >= 0.9 )
                continue;

            bestSep[k] = sep;
            bestPt[k] = cp;
            bestN[k] = nrm;
            bestT[k] = t;
            found[k] = true;
        }
    }

    int deep = -1;
    float deepSep = window;

    [unroll]
    for ( int k1 = 0; k1 < 5; ++k1 )
    {
        if ( found[k1] && bestSep[k1] < deepSep )
        {
            deepSep = bestSep[k1];
            deep = k1;
        }
    }

    if ( deep < 0 )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    float3 normal = bestN[deep];
    WriteMeshNormal( mo, f, normal );

    int count = 0;

    [loop]
    for ( int k2 = 0; k2 < 5 && count < 4; ++k2 )
    {
        if ( !found[k2] )
            continue;
        if ( k2 != deep && dot( bestN[k2], normal ) < 0.9 )
            continue;

        WriteMeshPoint( mo, count, f, bestPt[k2], bestSep[k2], ( bestT[k2] << 3 ) | (uint)k2 );
        count++;
    }

    Manifolds[mo + 3] = (float)count;
}

/* ------------------------------------------------------------------ voxel grids (static occupancy bitfield at P.vox0, body at the origin) */
bool VoxGet( int3 c )
{
    if ( c.x < 0 || c.y < 0 || c.z < 0 || c.x >= VoxDimX || c.y >= VoxDimY || c.z >= VoxDimZ )
        return false;

    uint idx = (uint)( ( c.z * VoxDimY + c.y ) * VoxDimX + c.x );
    return ( Voxels[idx >> 5] & ( 1u << ( idx & 31u ) ) ) != 0u;
}


void VoxSampleContact( float3 p, float radius, float window, inout float bestSep, inout float3 bestPoint, inout float3 bestNormal, inout bool found )
{
    float3 lo = p - ( radius + window );
    float3 hi = p + ( radius + window );
    int3 c0 = int3( floor( ( lo - VoxOrigin ) / VoxSize ) );
    int3 c1 = int3( floor( ( hi - VoxOrigin ) / VoxSize ) );

    [loop]
    for ( int z = c0.z; z <= c1.z; ++z )
    {
        [loop]
        for ( int y = c0.y; y <= c1.y; ++y )
        {
            [loop]
            for ( int x = c0.x; x <= c1.x; ++x )
            {
                int3 c = int3( x, y, z );
                if ( !VoxGet( c ) )
                    continue;

                float3 vlo = VoxOrigin + float3( c ) * VoxSize;
                float3 vhi = vlo + VoxSize;
                float3 cp = clamp( p, vlo, vhi );
                float3 d = p - cp;
                float dist2 = dot( d, d );

                float sep;
                float3 nrm;
                float3 pt;

                if ( dist2 > 1e-10 )
                {
                    float dist = sqrt( dist2 );
                    sep = dist - radius;
                    nrm = d / dist;
                    pt = cp;
                }
                else
                {
                    float3 center = ( vlo + vhi ) * 0.5;
                    float3 q = p - center;
                    float3 h = ( vhi - vlo ) * 0.5;
                    float3 pen = h - abs( q );
                    if ( pen.x <= pen.y && pen.x <= pen.z )
                    {
                        nrm = float3( q.x >= 0.0 ? 1.0 : -1.0, 0.0, 0.0 );
                        sep = -pen.x - radius;
                    }
                    else if ( pen.y <= pen.z )
                    {
                        nrm = float3( 0.0, q.y >= 0.0 ? 1.0 : -1.0, 0.0 );
                        sep = -pen.y - radius;
                    }
                    else
                    {
                        nrm = float3( 0.0, 0.0, q.z >= 0.0 ? 1.0 : -1.0 );
                        sep = -pen.z - radius;
                    }

                    pt = p - nrm * ( sep + radius );
                }

                if ( VoxGet( c + int3( nrm.x >= 0.5 ? 1 : ( nrm.x <= -0.5 ? -1 : 0 ),
                                       nrm.y >= 0.5 ? 1 : ( nrm.y <= -0.5 ? -1 : 0 ),
                                       nrm.z >= 0.5 ? 1 : ( nrm.z <= -0.5 ? -1 : 0 ) ) ) )
                    continue;

                if ( sep < bestSep )
                {
                    bestSep = sep;
                    bestPoint = pt;
                    bestNormal = nrm;
                    found = true;
                }
            }
        }
    }
}

void CollideVoxSphere( uint mo, uint b )
{
    float3 pB = ShPos( b );
    float radius = ShDims( b ).x;
    float3 vel = LoadV3( ShBody( b ), BO_VEL );
    float window = 4.0 * 0.005 + min( sqrt( dot( vel, vel ) ) * StepDt, 1.0 );

    float bestSep = window;
    float3 bestPoint = float3( 0.0, 0.0, 0.0 );
    float3 bestNormal = float3( 0.0, 1.0, 0.0 );
    bool found = false;

    VoxSampleContact( pB, radius, window, bestSep, bestPoint, bestNormal, found );

    if ( !found )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    Manifolds[mo] = bestNormal.x;
    Manifolds[mo + 1] = bestNormal.y;
    Manifolds[mo + 2] = bestNormal.z;
    Manifolds[mo + 3] = 1.0;
    Manifolds[mo + 4] = bestPoint.x;
    Manifolds[mo + 5] = bestPoint.y;
    Manifolds[mo + 6] = bestPoint.z;
    Manifolds[mo + 7] = bestSep;
    Manifolds[mo + 8] = 0.0;
}

void CollideVoxHull( uint mo, uint b )
{
    float3 pB = ShPos( b );
    float4 qB = ShRot( b );
    M3 rB = B3MakeMatrixFromQuat( qB );
    float minH = 0.2 * 0.005;
    float3 h = max( float3( minH, minH, minH ), float3( ShDims( b ).x, ShDims( b ).y, ShDims( b ).z ) );
    float3 vel = LoadV3( ShBody( b ), BO_VEL );
    float3 omega = LoadV3( ShBody( b ), BO_ANGVEL );
    float sweep = sqrt( dot( vel, vel ) ) + sqrt( dot( omega, omega ) ) * sqrt( dot( h, h ) );
    float window = 4.0 * 0.005 + min( sweep * StepDt, 1.0 );

    float cornerRadius = min( 0.08, 0.3 * min( h.x, min( h.y, h.z ) ) );
    float3 hc = h - cornerRadius;

    float3 corners[8];
    corners[0] = pB + B3MulMV( rB, float3( hc.x, hc.y, hc.z ) );
    corners[1] = pB + B3MulMV( rB, float3( -hc.x, hc.y, hc.z ) );
    corners[2] = pB + B3MulMV( rB, float3( hc.x, -hc.y, hc.z ) );
    corners[3] = pB + B3MulMV( rB, float3( -hc.x, -hc.y, hc.z ) );
    corners[4] = pB + B3MulMV( rB, float3( hc.x, hc.y, -hc.z ) );
    corners[5] = pB + B3MulMV( rB, float3( -hc.x, hc.y, -hc.z ) );
    corners[6] = pB + B3MulMV( rB, float3( hc.x, -hc.y, -hc.z ) );
    corners[7] = pB + B3MulMV( rB, float3( -hc.x, -hc.y, -hc.z ) );

    float bestSep[8];
    float3 bestPt[8];
    float3 bestN[8];
    bool found[8];

    [loop]
    for ( int k = 0; k < 8; ++k )
    {
        bestSep[k] = window;
        bestPt[k] = float3( 0.0, 0.0, 0.0 );
        bestN[k] = float3( 0.0, 1.0, 0.0 );
        found[k] = false;
        VoxSampleContact( corners[k], cornerRadius, window, bestSep[k], bestPt[k], bestN[k], found[k] );
    }

    int deep = -1;
    float deepSep = window;

    [unroll]
    for ( int k1 = 0; k1 < 8; ++k1 )
    {
        if ( found[k1] && bestSep[k1] < deepSep )
        {
            deepSep = bestSep[k1];
            deep = k1;
        }
    }

    if ( deep < 0 )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    float3 normal = bestN[deep];
    Manifolds[mo] = normal.x;
    Manifolds[mo + 1] = normal.y;
    Manifolds[mo + 2] = normal.z;

    int count = 0;

    [loop]
    for ( int k2 = 0; k2 < 8 && count < 4; ++k2 )
    {
        if ( !found[k2] )
            continue;
        if ( k2 != deep && dot( bestN[k2], normal ) < 0.9 )
            continue;

        uint ko = mo + 4 + (uint)count * 5;
        Manifolds[ko] = bestPt[k2].x;
        Manifolds[ko + 1] = bestPt[k2].y;
        Manifolds[ko + 2] = bestPt[k2].z;
        Manifolds[ko + 3] = bestSep[k2];
        Manifolds[ko + 4] = asfloat( (uint)k2 );
        count++;
    }

    Manifolds[mo + 3] = (float)count;
}

void CollideVoxCapsule( uint mo, uint b )
{
    float3 pB = ShPos( b );
    float4 qB = ShRot( b );
    float radius = ShDims( b ).x;
    float hB = ShDims( b ).y;
    float3 axis = B3RotateVector( qB, float3( 0.0, hB, 0.0 ) );
    float3 vel = LoadV3( ShBody( b ), BO_VEL );
    float3 omega = LoadV3( ShBody( b ), BO_ANGVEL );
    float sweep = sqrt( dot( vel, vel ) ) + sqrt( dot( omega, omega ) ) * ( hB + radius );
    float window = 4.0 * 0.005 + min( sweep * StepDt, 1.0 );

    float3 samples[5];
    samples[0] = pB - axis;
    samples[1] = pB - 0.5 * axis;
    samples[2] = pB;
    samples[3] = pB + 0.5 * axis;
    samples[4] = pB + axis;

    float bestSep[5];
    float3 bestPt[5];
    float3 bestN[5];
    bool found[5];

    [loop]
    for ( int k = 0; k < 5; ++k )
    {
        bestSep[k] = window;
        bestPt[k] = float3( 0.0, 0.0, 0.0 );
        bestN[k] = float3( 0.0, 1.0, 0.0 );
        found[k] = false;
        VoxSampleContact( samples[k], radius, window, bestSep[k], bestPt[k], bestN[k], found[k] );
    }

    int deep = -1;
    float deepSep = window;

    [unroll]
    for ( int k1 = 0; k1 < 5; ++k1 )
    {
        if ( found[k1] && bestSep[k1] < deepSep )
        {
            deepSep = bestSep[k1];
            deep = k1;
        }
    }

    if ( deep < 0 )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }

    float3 normal = bestN[deep];
    Manifolds[mo] = normal.x;
    Manifolds[mo + 1] = normal.y;
    Manifolds[mo + 2] = normal.z;

    int count = 0;

    [loop]
    for ( int k2 = 0; k2 < 5 && count < 4; ++k2 )
    {
        if ( !found[k2] )
            continue;
        if ( k2 != deep && dot( bestN[k2], normal ) < 0.9 )
            continue;

        uint ko = mo + 4 + (uint)count * 5;
        Manifolds[ko] = bestPt[k2].x;
        Manifolds[ko + 1] = bestPt[k2].y;
        Manifolds[ko + 2] = bestPt[k2].z;
        Manifolds[ko + 3] = bestSep[k2];
        Manifolds[ko + 4] = asfloat( (uint)k2 );
        count++;
    }

    Manifolds[mo + 3] = (float)count;
}


void FlipManifoldAB( uint mo, float3 delta )
{
    int count = (int)Manifolds[mo + 3];
    if ( count < 1 )
        return;

    Manifolds[mo] = -Manifolds[mo];
    Manifolds[mo + 1] = -Manifolds[mo + 1];
    Manifolds[mo + 2] = -Manifolds[mo + 2];

    [loop]
    for ( int k = 0; k < count; ++k )
    {
        uint ko = mo + 4 + (uint)k * 5;
        Manifolds[ko] += delta.x;
        Manifolds[ko + 1] += delta.y;
        Manifolds[ko + 2] += delta.z;
    }
}

#endif
