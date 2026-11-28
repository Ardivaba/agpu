/*
 * physics_hull.hlsli — convex hull shapes. A "convex view" presents boxes (static tables) and hulls (records in the
 * hull buffer) through one interface, so hull–hull and hull–box use the same SAT: face axes of both, Gauss-map
 * pruned edge pairs, reference/incident face clipping (Sutherland–Hodgman) and the Box3D manifold reduction already
 * used for boxes; an edge pair becomes a single point when it separates clearly more than the faces (as Box3D).
 * Hull–sphere uses GJK point/hull distance; hull–capsule, hull–mesh and hull–voxel use the sampled approaches of
 * the box versions (capsule as 3 spheres, hull vertices as rounded corners).
 *
 * Hull buffer (float4): [id] = asfloat(uint4(base, verts, faces, edges)) for id < table size, then per hull at base:
 *   [0] (volume, inner radius, bounding radius, asuint index count)   [1] (unit-density principal inertia xyz, 0)
 *   verts (xyz) | planes (n, d) | face ranges uint4(first, count) | indices (4 per float4) | edges uint4(v0 v1 f0 f1)
 * Hull bodies live in the hull's principal frame (origin = centroid).
 */
#ifndef SGPU_PHYSICS_HULL_HLSLI
#define SGPU_PHYSICS_HULL_HLSLI

#include "physics_narrow.hlsli"

struct Convex
{
    bool  isBox;
    float3 h;          /* box half extents */
    uint  vOff, pOff, fOff, iOff, eOff;
    uint  nv, nf, ne;
    float inner, bound;
};

static const uint BOX_FACE_VERTS[24] = { 1, 5, 6, 2,   0, 3, 7, 4,   2, 6, 7, 3,   0, 4, 5, 1,   4, 7, 6, 5,   0, 1, 2, 3 };
static const uint4 BOX_HEDGES[12] =
{
    uint4( 0, 1, 3, 5 ), uint4( 3, 2, 2, 5 ), uint4( 4, 5, 3, 4 ), uint4( 7, 6, 2, 4 ),
    uint4( 0, 3, 1, 5 ), uint4( 1, 2, 0, 5 ), uint4( 4, 7, 1, 4 ), uint4( 5, 6, 0, 4 ),
    uint4( 0, 4, 1, 3 ), uint4( 3, 7, 1, 2 ), uint4( 1, 5, 0, 3 ), uint4( 2, 6, 0, 2 )
};

Convex MakeConvexBox( float3 h )
{
    Convex c;
    c.isBox = true;
    float minH = 0.2 * 0.005;
    c.h = max( h, float3( minH, minH, minH ) );
    c.vOff = 0; c.pOff = 0; c.fOff = 0; c.iOff = 0; c.eOff = 0;
    c.nv = 8; c.nf = 6; c.ne = 12;
    c.inner = min( c.h.x, min( c.h.y, c.h.z ) );
    c.bound = length( c.h );
    return c;
}

Convex MakeConvexHull( uint id )
{
    Convex c;
    c.isBox = false;
    c.h = float3( 0.0, 0.0, 0.0 );
    uint4 t = asuint( Hulls[id] );
    float4 hdr = Hulls[t.x];
    uint ni = asuint( hdr.w );
    c.nv = t.y; c.nf = t.z; c.ne = t.w;
    c.vOff = t.x + 2;
    c.pOff = c.vOff + c.nv;
    c.fOff = c.pOff + c.nf;
    c.iOff = c.fOff + c.nf;
    c.eOff = c.iOff + ( ni + 3 ) / 4;
    c.inner = hdr.y;
    c.bound = hdr.z;
    return c;
}

Convex MakeConvex( uint b )
{
    if ( ShKind( b ) == (float)SGP_SHAPE_HULL )
        return MakeConvexHull( ShMeshId( b ) );
    return MakeConvexBox( ShDims( b ) );
}

float3 CvVert( Convex c, uint i )
{
    if ( c.isBox )
        return float3( ( i == 0 || i == 3 || i == 4 || i == 7 ) ? c.h.x : -c.h.x, ( i <= 1 || i == 4 || i == 5 ) ? c.h.y : -c.h.y, i < 4 ? c.h.z : -c.h.z );
    return Hulls[c.vOff + i].xyz;
}

float4 CvPlane( Convex c, uint f )
{
    if ( c.isBox )
    {
        uint ax = f >> 1;
        float s = ( f & 1u ) != 0u ? 1.0 : -1.0;
        float3 n = float3( ax == 0 ? s : 0.0, ax == 1 ? s : 0.0, ax == 2 ? s : 0.0 );
        return float4( n, ax == 0 ? c.h.x : ( ax == 1 ? c.h.y : c.h.z ) );
    }
    return Hulls[c.pOff + f];
}

uint2 CvFace( Convex c, uint f )
{
    if ( c.isBox )
        return uint2( f * 4, 4 );
    return asuint( Hulls[c.fOff + f] ).xy;
}

uint CvIndex( Convex c, uint k )
{
    if ( c.isBox )
        return BOX_FACE_VERTS[k];
    uint4 w = asuint( Hulls[c.iOff + ( k >> 2 )] );
    uint s = k & 3u;
    return s == 0 ? w.x : ( s == 1 ? w.y : ( s == 2 ? w.z : w.w ) );
}

uint4 CvEdge( Convex c, uint e )
{
    if ( c.isBox )
        return BOX_HEDGES[e];
    return asuint( Hulls[c.eOff + e] );
}

uint CvSupport( Convex c, float3 dir )
{
    uint best = 0;
    float bd = -3.402823466e38;
    [loop]
    for ( uint i = 0; i < c.nv; ++i )
    {
        float d = dot( dir, CvVert( c, i ) );
        if ( d > bd )
        {
            bd = d;
            best = i;
        }
    }
    return best;
}

/* AABB half extent and centre offset of a convex rotated by q (exact over the vertices) */
void CvBounds( Convex c, float4 q, out float3 lo, out float3 hi )
{
    lo = float3( 3.4e38, 3.4e38, 3.4e38 );
    hi = -lo;
    [loop]
    for ( uint i = 0; i < c.nv; ++i )
    {
        float3 v = B3RotateVector( q, CvVert( c, i ) );
        lo = min( lo, v );
        hi = max( hi, v );
    }
}

/* ------------------------------------------------------------------ GJK point vs convex (generalised B3PointHullGjk) */
void CvPointGjk( Convex c, float3 center, out float3 pointA, out float3 pointB, out float dist )
{
    Sx s;
    s.count = 1;
    float3 v0 = CvVert( c, 0 );
    s.v[0].indexA = 0;
    s.v[0].indexB = 0;
    s.v[0].wA = v0;
    s.v[0].wB = center;
    s.v[0].w = center - v0;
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
        float3 closestPoint;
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

        float3 searchDirection;
        if ( s.count == 1 )
            searchDirection = -s.v[0].w;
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
        int indexA = (int)CvSupport( c, -searchDirection );
        float3 supportA = CvVert( c, (uint)indexA );
        backup = s;

        bool duplicate = false;
        [loop]
        for ( int i = 0; i < s.count; ++i )
        {
            if ( s.v[i].indexA == indexA )
            {
                duplicate = true;
                break;
            }
        }
        if ( duplicate )
            break;

        s.v[s.count].indexA = indexA;
        s.v[s.count].indexB = 0;
        s.v[s.count].wA = supportA;
        s.v[s.count].wB = center;
        s.v[s.count].w = center - supportA;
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

/* sphere (local centre, radius) vs convex: true if within speculative distance; normal/point/separation local */
bool CvSphereContact( Convex c, float3 center, float radius, out float3 normal, out float3 pnt, out float sep )
{
    float3 pointA, pointB;
    float dist;
    CvPointGjk( c, center, pointA, pointB, dist );
    normal = float3( 0.0, 1.0, 0.0 );
    pnt = center;
    sep = 0.0;
    if ( dist > radius + B3_SPECULATIVE )
        return false;
    if ( dist > 100.0 * B3_FLT_EPSILON )
    {
        normal = B3NormalizeV( pointB - pointA );
        float3 cB = center - radius * normal;
        pnt = 0.5 * ( pointA + cB );
        sep = dist - radius;
        return true;
    }
    /* centre inside: face of least penetration */
    int best = 0;
    float bestD = -3.402823466e38;
    [loop]
    for ( uint f = 0; f < c.nf; ++f )
    {
        float4 pl = CvPlane( c, f );
        float d = dot( pl.xyz, center ) - pl.w;
        if ( d > bestD )
        {
            bestD = d;
            best = (int)f;
        }
    }
    normal = CvPlane( c, (uint)best ).xyz;
    float3 cA = center - bestD * normal;
    float3 cB = center - radius * normal;
    pnt = 0.5 * ( cA + cB );
    sep = bestD - radius;
    return true;
}

void CollideConvexSphere( uint mo, uint a, uint b )
{
    Convex c = MakeConvex( a );
    float3 pA = ShPos( a );
    float4 qA = ShRot( a );
    float3 center = B3InvRotateVector( qA, ShPos( b ) - pA );
    float radius = ShDims( b ).x;
    float3 n, pnt;
    float sep;
    if ( !CvSphereContact( c, center, radius, n, pnt, sep ) )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }
    WriteManifold1( mo, n, pnt, sep, qA );
}

/* capsule as 3 spheres (as CollideHullCapsule) */
void CollideConvexCapsule( uint mo, uint a, uint b )
{
    Convex c = MakeConvex( a );
    float3 pA = ShPos( a );
    float4 qA = ShRot( a );
    float3 btp = B3InvRotateVector( qA, ShPos( b ) - pA );
    float4 btq = B3InvMulQuat( qA, ShRot( b ) );
    float radiusB = ShDims( b ).x;
    float3 axisB = B3RotateVector( btq, float3( 0.0, ShDims( b ).y, 0.0 ) );

    float3 samples[3] = { btp - axisB, btp, btp + axisB };
    float3 nrm[3];
    float3 pts[3];
    float seps[3];
    bool ok[3];
    int deep = -1;
    float deepSep = 1e9;
    [unroll]
    for ( int k = 0; k < 3; ++k )
    {
        ok[k] = CvSphereContact( c, samples[k], radiusB, nrm[k], pts[k], seps[k] );
        if ( ok[k] && seps[k] < deepSep )
        {
            deepSep = seps[k];
            deep = k;
        }
    }
    if ( deep < 0 )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }
    M3 matrixA = B3MakeMatrixFromQuat( qA );
    float3 nW = B3MulMV( matrixA, nrm[deep] );
    Manifolds[mo] = nW.x;
    Manifolds[mo + 1] = nW.y;
    Manifolds[mo + 2] = nW.z;
    int count = 0;
    [unroll]
    for ( int k2 = 0; k2 < 3; ++k2 )
    {
        if ( !ok[k2] || count >= 2 )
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

/* ------------------------------------------------------------------ convex vs convex SAT */
struct ClipV
{
    float3 p;
    uint id;
};

/* Reference face `rf` of R (in R's frame), incident convex I placed in R's frame by (q, t). Returns the reduced
   manifold in R's frame (normal = R's face normal, pointing from R to I). */
bool CvFaceContact( Convex R, Convex I, float4 q, float3 t, uint rf, out LManifold m, out float minSep )
{
    m.normal = float3( 0.0, 0.0, 0.0 );
    m.count = 0;
    LMPoint zp;
    zp.pnt = float3( 0.0, 0.0, 0.0 );
    zp.separation = 0.0;
    zp.pair = 0u;
    m.pts[0] = zp; m.pts[1] = zp; m.pts[2] = zp; m.pts[3] = zp;
    minSep = 0.0;

    float4 rp = CvPlane( R, rf );
    float3 nR = rp.xyz;
    /* incident face: most anti-parallel */
    float3 nInI = B3InvRotateVector( q, nR );
    uint inf = 0;
    float best = 3.4e38;
    [loop]
    for ( uint f = 0; f < I.nf; ++f )
    {
        float d = dot( CvPlane( I, f ).xyz, nInI );
        if ( d < best )
        {
            best = d;
            inf = f;
        }
    }

    ClipV b1[SGP_HULL_MAX_POLY];
    ClipV b2[SGP_HULL_MAX_POLY];
    uint2 fr = CvFace( I, inf );
    uint n1 = min( fr.y, (uint)SGP_HULL_MAX_POLY );
    [loop]
    for ( uint k = 0; k < n1; ++k )
    {
        uint vi = CvIndex( I, fr.x + k );
        b1[k].p = B3RotateVector( q, CvVert( I, vi ) ) + t;
        b1[k].id = ( rf << 20 ) | ( inf << 12 ) | vi;
    }

    uint2 rr = CvFace( R, rf );
    [loop]
    for ( uint e = 0; e < rr.y && n1 > 0; ++e )
    {
        float3 va = CvVert( R, CvIndex( R, rr.x + e ) );
        float3 vb = CvVert( R, CvIndex( R, rr.x + ( e + 1 ) % rr.y ) );
        float3 sn = cross( vb - va, nR );
        float so = dot( sn, va );
        uint n2 = 0;
        ClipV prev = b1[n1 - 1];
        float dp = dot( sn, prev.p ) - so;
        [loop]
        for ( uint k2 = 0; k2 < n1; ++k2 )
        {
            ClipV cur = b1[k2];
            float dc = dot( sn, cur.p ) - so;
            if ( ( dp <= 0.0 ) != ( dc <= 0.0 ) && n2 < SGP_HULL_MAX_POLY )
            {
                ClipV x;
                x.p = prev.p + ( dp / ( dp - dc ) ) * ( cur.p - prev.p );
                x.id = ( rf << 20 ) | ( inf << 12 ) | 0x800u | ( e << 6 ) | ( cur.id & 63u );
                b2[n2++] = x;
            }
            if ( dc <= 0.0 && n2 < SGP_HULL_MAX_POLY )
                b2[n2++] = cur;
            prev = cur;
            dp = dc;
        }
        n1 = n2;
        [loop]
        for ( uint k3 = 0; k3 < n1; ++k3 )
            b1[k3] = b2[k3];
    }
    if ( n1 == 0 )
        return false;

    LMPoint points[16];
    int count = 0;
    float ms = 3.4e38;
    [loop]
    for ( uint k4 = 0; k4 < n1 && count < 16; ++k4 )
    {
        float sep = dot( nR, b1[k4].p ) - rp.w;
        ms = min( ms, sep );
        if ( sep >= B3_SPECULATIVE )
            continue;
        points[count].pnt = b1[k4].p - ( 0.5 * sep ) * nR;
        points[count].separation = sep;
        points[count].pair = b1[k4].id;
        count++;
    }
    if ( count == 0 )
        return false;
    m.normal = nR;
    ReduceManifold( m, points, count );
    minSep = ms;
    return m.count > 0;
}

void CollideConvexConvex( uint mo, uint a, uint b )
{
    Convex A = MakeConvex( a );
    Convex B = MakeConvex( b );
    float3 pAw = ShPos( a );
    float4 qAw = ShRot( a );
    float4 q = B3InvMulQuat( qAw, ShRot( b ) );      /* B in A */
    float3 t = B3InvRotateVector( qAw, ShPos( b ) - pAw );
    float spec = B3_SPECULATIVE;

    /* face axes of A */
    float faceASep = -3.4e38;
    uint faceA = 0;
    [loop]
    for ( uint fa = 0; fa < A.nf; ++fa )
    {
        float4 pl = CvPlane( A, fa );
        uint vi = CvSupport( B, B3InvRotateVector( q, -pl.xyz ) );
        float sep = dot( pl.xyz, B3RotateVector( q, CvVert( B, vi ) ) + t ) - pl.w;
        if ( sep > faceASep )
        {
            faceASep = sep;
            faceA = fa;
        }
    }
    if ( faceASep > spec )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }
    /* face axes of B (in A's frame) */
    float faceBSep = -3.4e38;
    uint faceB = 0;
    [loop]
    for ( uint fb = 0; fb < B.nf; ++fb )
    {
        float4 pl = CvPlane( B, fb );
        float3 n = B3RotateVector( q, pl.xyz );
        float d = pl.w + dot( n, t );
        uint vi = CvSupport( A, -n );
        float sep = dot( n, CvVert( A, vi ) ) - d;
        if ( sep > faceBSep )
        {
            faceBSep = sep;
            faceB = fb;
        }
    }
    if ( faceBSep > spec )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }
    /* edge pairs, pruned to Minkowski-difference faces (Gauss map arc intersection) */
    float edgeSep = -3.4e38;
    float3 edgeN = float3( 0.0, 0.0, 0.0 );
    uint edgeA = 0xFFFFFFFFu, edgeB = 0;
    [loop]
    for ( uint eb = 0; eb < B.ne; ++eb )
    {
        uint4 E2 = CvEdge( B, eb );
        float3 c = -B3RotateVector( q, CvPlane( B, E2.z ).xyz );
        float3 d = -B3RotateVector( q, CvPlane( B, E2.w ).xyz );
        float3 dxc = cross( d, c );
        float3 qB0 = B3RotateVector( q, CvVert( B, E2.x ) ) + t;
        float3 qB1 = B3RotateVector( q, CvVert( B, E2.y ) ) + t;
        [loop]
        for ( uint ea = 0; ea < A.ne; ++ea )
        {
            uint4 E1 = CvEdge( A, ea );
            float3 an = CvPlane( A, E1.z ).xyz;
            float3 bn = CvPlane( A, E1.w ).xyz;
            float3 bxa = cross( bn, an );
            float cba = dot( c, bxa );
            float dba = dot( d, bxa );
            float adc = dot( an, dxc );
            float bdc = dot( bn, dxc );
            if ( !( cba * dba < 0.0 && adc * bdc < 0.0 && cba * bdc > 0.0 ) )
                continue;
            float3 pA0 = CvVert( A, E1.x );
            float3 eA = CvVert( A, E1.y ) - pA0;
            float3 eBv = qB1 - qB0;
            float3 ax = cross( eA, eBv );
            float axl = length( ax );
            if ( axl < 1e-6 * length( eA ) * length( eBv ) )
                continue;
            ax /= axl;
            if ( dot( ax, pA0 ) < 0.0 )
                ax = -ax;   /* A's centroid is the origin */
            float sep = dot( ax, qB0 - pA0 );
            if ( sep > edgeSep )
            {
                edgeSep = sep;
                edgeN = ax;
                edgeA = ea;
                edgeB = eb;
                if ( sep > spec )
                {
                    Manifolds[mo + 3] = 0.0;
                    return;
                }
            }
        }
    }

    LManifold m;
    float clipSep = 0.0;
    bool touching;
    if ( faceASep > faceBSep )
    {
        touching = CvFaceContact( A, B, q, t, faceA, m, clipSep );
    }
    else
    {
        /* reference on B: A placed in B's frame, then back */
        float4 qi = float4( -q.xyz, q.w );
        float3 ti = B3InvRotateVector( q, -t );
        touching = CvFaceContact( B, A, qi, ti, faceB, m, clipSep );
        if ( touching )
        {
            m.normal = -B3RotateVector( q, m.normal );
            [unroll]
            for ( int i = 0; i < 4; ++i )
            {
                m.pts[i].pnt = B3RotateVector( q, m.pts[i].pnt ) + t;
                m.pts[i].pair |= 0x80000000u;
            }
        }
    }
    if ( !touching )
    {
        m.count = 0;
        clipSep = 0.0;
    }

    if ( edgeA != 0xFFFFFFFFu && ( m.count == 0 || edgeSep > clipSep + B3_LINEAR_SLOP ) )
    {
        uint4 E1 = CvEdge( A, edgeA );
        uint4 E2 = CvEdge( B, edgeB );
        float3 p1 = CvVert( A, E1.x );
        float3 d1 = CvVert( A, E1.y ) - p1;
        float3 p2 = B3RotateVector( q, CvVert( B, E2.x ) ) + t;
        float3 d2 = B3RotateVector( q, CvVert( B, E2.y ) ) + t - p2;
        float3 c1, c2;
        float f1, f2;
        LineDistance( p1, d1, p2, d2, c1, c2, f1, f2 );
        if ( 0.0 <= f1 && f1 <= 1.0 && 0.0 <= f2 && f2 <= 1.0 )
        {
            m.normal = edgeN;
            m.count = 1;
            m.pts[0].pnt = 0.5 * ( c1 + c2 );
            m.pts[0].separation = dot( edgeN, c2 - c1 );
            m.pts[0].pair = 0x40000000u | ( edgeA << 8 ) | edgeB;
        }
    }

    if ( m.count == 0 )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }
    M3 matrixA = B3MakeMatrixFromQuat( qAw );
    float3 nW = B3MulMV( matrixA, m.normal );
    Manifolds[mo] = nW.x;
    Manifolds[mo + 1] = nW.y;
    Manifolds[mo + 2] = nW.z;
    Manifolds[mo + 3] = (float)m.count;
    [loop]
    for ( int i2 = 0; i2 < m.count; ++i2 )
    {
        float3 anchor = B3MulMV( matrixA, m.pts[i2].pnt );
        uint k = mo + 4 + (uint)i2 * 5;
        Manifolds[k] = anchor.x;
        Manifolds[k + 1] = anchor.y;
        Manifolds[k + 2] = anchor.z;
        Manifolds[k + 3] = m.pts[i2].separation;
        Manifolds[k + 4] = asfloat( m.pts[i2].pair );
    }
}

/* ------------------------------------------------------------------ hull vs triangle mesh / voxels: rounded corners */
void CollideMeshConvex( uint mo, uint m, uint b, float3 excludeN, float excludeOn )
{
    MeshFrame f = LoadMeshFrame( m );
    Convex c = MakeConvex( b );
    float3 pB = B3InvRotateVector( f.q, ShPos( b ) - f.p );
    float4 qB = B3InvMulQuat( f.q, ShRot( b ) );
    float3 exN = B3InvRotateVector( f.q, excludeN );
    float3 vel = LoadV3( ShBody( b ), BO_VEL );
    float3 omega = LoadV3( ShBody( b ), BO_ANGVEL );
    float window = B3_SPECULATIVE + min( ( length( vel ) + length( omega ) * c.bound ) * StepDt, 6.0 );
    float cornerRadius = min( 0.04, 0.3 * c.inner );

    float bestSep[SGP_HULL_MAX_VERTS];
    float3 bestPt[SGP_HULL_MAX_VERTS];
    float3 bestN[SGP_HULL_MAX_VERTS];
    uint bestT[SGP_HULL_MAX_VERTS];
    [loop]
    for ( uint k0 = 0; k0 < c.nv; ++k0 )
    {
        bestSep[k0] = window;
        bestT[k0] = 0xFFFFFFFFu;
        bestPt[k0] = float3( 0.0, 0.0, 0.0 );
        bestN[k0] = float3( 0.0, 1.0, 0.0 );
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
        for ( uint k = 0; k < c.nv; ++k )
        {
            float3 v = CvVert( c, k );
            float3 corner = pB + B3RotateVector( qB, v - cornerRadius * B3NormalizeV( v ) );
            float3 cp = ClosestPtPointTriangle( corner, ta, tb, tc );
            float3 d = corner - cp;
            float dist = length( d );
            float sep = dist - cornerRadius;
            if ( sep >= bestSep[k] )
                continue;
            float3 nrm = dist > 1000.0 * B3_FLT_MIN ? d / dist : B3NormalizeV( cross( tb - ta, tc - ta ) );
            if ( excludeOn > 0.0 && dot( nrm, exN ) >= 0.9 )
                continue;
            bestSep[k] = sep;
            bestPt[k] = cp;
            bestN[k] = nrm;
            bestT[k] = t;
        }
    }

    int deep = -1;
    float deepSep = window;
    [loop]
    for ( uint k1 = 0; k1 < c.nv; ++k1 )
    {
        if ( bestT[k1] != 0xFFFFFFFFu && bestSep[k1] < deepSep )
        {
            deepSep = bestSep[k1];
            deep = (int)k1;
        }
    }
    if ( deep < 0 )
    {
        Manifolds[mo + 3] = 0.0;
        return;
    }
    float3 normal = bestN[deep];
    WriteMeshNormal( mo, f, normal );
    /* up to 4 corners: the deepest, then the ones with a matching normal (most separated first is fine) */
    int count = 0;
    [loop]
    for ( uint k2 = 0; k2 < c.nv && count < 4; ++k2 )
    {
        if ( bestT[k2] == 0xFFFFFFFFu )
            continue;
        if ( (int)k2 != deep && dot( bestN[k2], normal ) < 0.9 )
            continue;
        WriteMeshPoint( mo, count, f, bestPt[k2], bestSep[k2], ( bestT[k2] << 5 ) | k2 );
        count++;
    }
    Manifolds[mo + 3] = (float)count;
}

void CollideVoxConvex( uint mo, uint b )
{
    Convex c = MakeConvex( b );
    float3 pB = ShPos( b );
    float4 qB = ShRot( b );
    float3 vel = LoadV3( ShBody( b ), BO_VEL );
    float3 omega = LoadV3( ShBody( b ), BO_ANGVEL );
    float window = B3_SPECULATIVE + min( ( length( vel ) + length( omega ) * c.bound ) * StepDt, 1.0 );
    float cornerRadius = min( 0.04, 0.3 * c.inner );
    float bestSep[SGP_HULL_MAX_VERTS];
    float3 bestPt[SGP_HULL_MAX_VERTS];
    float3 bestN[SGP_HULL_MAX_VERTS];
    bool found[SGP_HULL_MAX_VERTS];
    int deep = -1;
    float deepSep = window;
    [loop]
    for ( uint k = 0; k < c.nv; ++k )
    {
        float3 v = CvVert( c, k );
        float3 corner = pB + B3RotateVector( qB, v - cornerRadius * B3NormalizeV( v ) );
        bestSep[k] = window;
        bestPt[k] = float3( 0.0, 0.0, 0.0 );
        bestN[k] = float3( 0.0, 1.0, 0.0 );
        found[k] = false;
        VoxSampleContact( corner, cornerRadius, window, bestSep[k], bestPt[k], bestN[k], found[k] );
        if ( found[k] && bestSep[k] < deepSep )
        {
            deepSep = bestSep[k];
            deep = (int)k;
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
    for ( uint k2 = 0; k2 < c.nv && count < 4; ++k2 )
    {
        if ( !found[k2] )
            continue;
        if ( (int)k2 != deep && dot( bestN[k2], normal ) < 0.9 )
            continue;
        uint ko = mo + 4 + (uint)count * 5;
        Manifolds[ko] = bestPt[k2].x;
        Manifolds[ko + 1] = bestPt[k2].y;
        Manifolds[ko + 2] = bestPt[k2].z;
        Manifolds[ko + 3] = bestSep[k2];
        Manifolds[ko + 4] = asfloat( k2 );
        count++;
    }
    Manifolds[mo + 3] = (float)count;
}

/* bounding sphere radius of a shape about its position */
float ShBoundRadius( uint h )
{
    float k = ShKind( h );
    float3 d = ShDims( h );
    if ( k == 0.0 )
        return d.x;
    if ( k == 1.0 )
        return d.x + d.y;
    if ( k == 2.0 )
        return length( d );
    if ( k == 5.0 )
        return Hulls[asuint( Hulls[ShMeshId( h )] ).x].z;
    return 1e30;
}

/* world AABB of a (non-mesh, non-voxel) shape */
void ShBounds( uint h, out float3 lo, out float3 hi )
{
    float k = ShKind( h );
    float3 p = ShPos( h );
    float4 q = ShRot( h );
    float3 d = ShDims( h );
    float3 e;
    if ( k == 5.0 )
    {
        CvBounds( MakeConvexHull( ShMeshId( h ) ), q, lo, hi );
        lo += p;
        hi += p;
        return;
    }
    if ( k == 2.0 )
    {
        M3 r = B3MakeMatrixFromQuat( q );
        e = float3(
            abs( r.cx.x ) * d.x + abs( r.cy.x ) * d.y + abs( r.cz.x ) * d.z,
            abs( r.cx.y ) * d.x + abs( r.cy.y ) * d.y + abs( r.cz.y ) * d.z,
            abs( r.cx.z ) * d.x + abs( r.cy.z ) * d.y + abs( r.cz.z ) * d.z );
    }
    else if ( k == 1.0 )
        e = abs( B3RotateVector( q, float3( 0.0, d.y, 0.0 ) ) ) + d.x;
    else
        e = d.xxx;
    lo = p - e;
    hi = p + e;
}

/* ------------------------------------------------------------------ queries */
/* ray vs convex (local), Cyrus-Beck over the face planes inflated by r (sphere cast: rounded corners ignored) */
bool RayConvexLocal( Convex c, float3 o, float3 d, float r, float tmax, inout float t, inout float3 n )
{
    float tn = 0.0, tf = tmax;
    float3 nn = -d;
    bool inside = true;
    [loop]
    for ( uint f = 0; f < c.nf; ++f )
    {
        float4 pl = CvPlane( c, f );
        float denom = dot( pl.xyz, d );
        float dist = dot( pl.xyz, o ) - ( pl.w + r );
        if ( dist > 0.0 )
            inside = false;
        if ( abs( denom ) < 1e-12 )
        {
            if ( dist > 0.0 )
                return false;
            continue;
        }
        float th = -dist / denom;
        if ( denom < 0.0 )
        {
            if ( th > tn )
            {
                tn = th;
                nn = pl.xyz;
            }
        }
        else
            tf = min( tf, th );
        if ( tn > tf )
            return false;
    }
    if ( inside )
        tn = 0.0;
    if ( tn >= t || tn > tmax )
        return false;
    t = tn;
    n = nn;
    return true;
}

/* max separation of a sphere / OBB from a convex (<= 0 = overlap), in the convex's local frame */
bool ConvexSphereOverlapLocal( Convex c, float3 center, float r )
{
    float3 pa, pb;
    float dist;
    CvPointGjk( c, center, pa, pb, dist );
    if ( dist > 100.0 * B3_FLT_EPSILON )
        return dist <= r;
    return true;
}

/* SAT overlap of a convex (at origin) and a box (half h) placed by (q, t), face axes + box edge x convex edge axes */
bool ConvexBoxOverlapLocal( Convex c, float3 h, float4 q, float3 t )
{
    Convex B = MakeConvexBox( h );
    [loop]
    for ( uint fa = 0; fa < c.nf; ++fa )
    {
        float4 pl = CvPlane( c, fa );
        uint vi = CvSupport( B, B3InvRotateVector( q, -pl.xyz ) );
        if ( dot( pl.xyz, B3RotateVector( q, CvVert( B, vi ) ) + t ) - pl.w > 0.0 )
            return false;
    }
    [unroll]
    for ( uint fb = 0; fb < 6; ++fb )
    {
        float4 pl = CvPlane( B, fb );
        float3 n = B3RotateVector( q, pl.xyz );
        uint vi = CvSupport( c, -n );
        if ( dot( n, CvVert( c, vi ) ) - ( pl.w + dot( n, t ) ) > 0.0 )
            return false;
    }
    [loop]
    for ( uint ea = 0; ea < c.ne; ++ea )
    {
        uint4 E = CvEdge( c, ea );
        float3 eA = CvVert( c, E.y ) - CvVert( c, E.x );
        [unroll]
        for ( uint ax = 0; ax < 3; ++ax )
        {
            float3 eB = B3RotateVector( q, float3( ax == 0, ax == 1, ax == 2 ) );
            float3 n = cross( eA, eB );
            float nl = length( n );
            if ( nl < 1e-6 )
                continue;
            n /= nl;
            float minA = 3.4e38, maxA = -3.4e38;
            [loop]
            for ( uint i = 0; i < c.nv; ++i )
            {
                float d = dot( n, CvVert( c, i ) );
                minA = min( minA, d );
                maxA = max( maxA, d );
            }
            float cb = dot( n, t );
            float rb = dot( abs( B3InvRotateVector( q, n ) ), h );
            if ( cb - rb > maxA || cb + rb < minA )
                return false;
        }
    }
    return true;
}

#endif
