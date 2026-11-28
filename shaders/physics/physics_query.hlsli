/*
 * physics_query.hlsli — GPU scene queries. One workgroup (SGP_QUERY_THREADS threads) per request; threads stride
 * over all body slots (AABB reject, then exact shape test; triangle meshes traverse their BVH), and the group
 * reduces to the closest hit (ray / sphere cast) or gathers overlapping bodies (overlaps).
 * Cost is O(bodies) per query: fine for hundreds to a few thousand queries per tick at 16k bodies.
 */
#ifndef SGPU_PHYSICS_QUERY_HLSLI
#define SGPU_PHYSICS_QUERY_HLSLI

#include "physics_collide.hlsli"

#define Q_INF 3.402823466e38

/* ------------------------------------------------------------------ ray primitives (d normalised, t in [0, tmax]) */
bool RayAabb( float3 o, float3 invD, float3 lo, float3 hi, float tmax, out float tnear )
{
    float3 t0 = ( lo - o ) * invD;
    float3 t1 = ( hi - o ) * invD;
    float3 tmn = min( t0, t1 );
    float3 tmx = max( t0, t1 );
    tnear = max( max( tmn.x, tmn.y ), max( tmn.z, 0.0 ) );
    float tfar = min( min( tmx.x, tmx.y ), min( tmx.z, tmax ) );
    return tnear <= tfar;
}

bool RaySphere( float3 o, float3 d, float3 c, float r, float tmax, inout float t, inout float3 n )
{
    float3 m = o - c;
    float b = dot( m, d );
    float cc = dot( m, m ) - r * r;
    if ( cc > 0.0 && b > 0.0 )
        return false;
    float disc = b * b - cc;
    if ( disc < 0.0 )
        return false;
    float th = max( -b - sqrt( disc ), 0.0 );
    if ( th > tmax || th >= t )
        return false;
    t = th;
    n = cc <= 0.0 ? -d : normalize( o + d * th - c );
    return true;
}

/* capsule = segment [a, b] swept by r */
bool RayCapsuleSeg( float3 o, float3 d, float3 a, float3 b, float r, float tmax, inout float t, inout float3 n )
{
    bool hit = false;
    float3 ab = b - a;
    float abl2 = dot( ab, ab );
    if ( abl2 > 1e-12 )
    {
        float3 ao = o - a;
        float3 axis = ab / sqrt( abl2 );
        float3 dp = d - axis * dot( d, axis );
        float3 op = ao - axis * dot( ao, axis );
        float A = dot( dp, dp );
        float B = dot( op, dp );
        float C = dot( op, op ) - r * r;
        if ( A > 1e-12 )
        {
            float disc = B * B - A * C;
            if ( disc >= 0.0 )
            {
                float th = ( -B - sqrt( disc ) ) / A;
                if ( th >= 0.0 && th <= tmax && th < t )
                {
                    float3 p = o + d * th;
                    float s = dot( p - a, axis );
                    if ( s >= 0.0 && s * s <= abl2 )
                    {
                        t = th;
                        n = normalize( op + dp * th );
                        hit = true;
                    }
                }
            }
        }
        /* origin inside the cylinder part */
        if ( C <= 0.0 )
        {
            float s = dot( ao, axis );
            if ( s >= 0.0 && s * s <= abl2 && 0.0 < t )
            {
                t = 0.0;
                n = -d;
                return true;
            }
        }
    }
    hit = RaySphere( o, d, a, r, tmax, t, n ) || hit;
    hit = RaySphere( o, d, b, r, tmax, t, n ) || hit;
    return hit;
}

/* box in its local frame, half extents h */
bool RayBoxLocal( float3 o, float3 d, float3 h, float tmax, inout float t, inout float3 n )
{
    float3 invD = SafeInv( d );
    float3 t0 = ( -h - o ) * invD;
    float3 t1 = ( h - o ) * invD;
    float3 tmn = min( t0, t1 );
    float3 tmx = max( t0, t1 );
    float tn = max( tmn.x, max( tmn.y, tmn.z ) );
    float tf = min( tmx.x, min( tmx.y, tmx.z ) );
    if ( tn > tf || tf < 0.0 )
        return false;
    if ( tn < 0.0 )
    {
        if ( 0.0 >= t )
            return false;
        t = 0.0;
        n = -d;
        return true;
    }
    if ( tn > tmax || tn >= t )
        return false;
    t = tn;
    if ( tn == tmn.x )
        n = float3( d.x > 0.0 ? -1.0 : 1.0, 0.0, 0.0 );
    else if ( tn == tmn.y )
        n = float3( 0.0, d.y > 0.0 ? -1.0 : 1.0, 0.0 );
    else
        n = float3( 0.0, 0.0, d.z > 0.0 ? -1.0 : 1.0 );
    return true;
}

/* two-sided Moller-Trumbore; n faces the ray */
bool RayTri( float3 o, float3 d, float3 a, float3 b, float3 c, float tmax, inout float t, inout float3 n )
{
    float3 e1 = b - a;
    float3 e2 = c - a;
    float3 p = cross( d, e2 );
    float det = dot( e1, p );
    if ( abs( det ) < 1e-12 )
        return false;
    float inv = 1.0 / det;
    float3 s = o - a;
    float u = dot( s, p ) * inv;
    if ( u < 0.0 || u > 1.0 )
        return false;
    float3 qv = cross( s, e1 );
    float v = dot( d, qv ) * inv;
    if ( v < 0.0 || u + v > 1.0 )
        return false;
    float th = dot( e2, qv ) * inv;
    if ( th < 0.0 || th > tmax || th >= t )
        return false;
    t = th;
    float3 fn = normalize( cross( e1, e2 ) );
    n = dot( fn, d ) > 0.0 ? -fn : fn;
    return true;
}

/* sphere cast vs triangle = ray vs (triangle offset by +-r) U (edge capsules) */
bool SweepTri( float3 o, float3 d, float3 a, float3 b, float3 c, float r, float tmax, inout float t, inout float3 n )
{
    bool hit = false;
    float3 fn = cross( b - a, c - a );
    float fl = length( fn );
    if ( fl > 1e-12 )
    {
        fn /= fl;
        float side = dot( o - a, fn ) >= 0.0 ? 1.0 : -1.0;
        float3 off = fn * ( side * r );
        hit = RayTri( o, d, a + off, b + off, c + off, tmax, t, n ) || hit;
    }
    hit = RayCapsuleSeg( o, d, a, b, r, tmax, t, n ) || hit;
    hit = RayCapsuleSeg( o, d, b, c, r, tmax, t, n ) || hit;
    hit = RayCapsuleSeg( o, d, c, a, r, tmax, t, n ) || hit;
    return hit;
}

/* sphere cast vs box (local) = ray vs rounded box */
bool SweepBoxLocal( float3 o, float3 d, float3 h, float r, float tmax, inout float t, inout float3 n )
{
    bool hit = false;
    hit = RayBoxLocal( o, d, h + float3( r, 0.0, 0.0 ), tmax, t, n ) || hit;
    hit = RayBoxLocal( o, d, h + float3( 0.0, r, 0.0 ), tmax, t, n ) || hit;
    hit = RayBoxLocal( o, d, h + float3( 0.0, 0.0, r ), tmax, t, n ) || hit;
    [unroll]
    for ( int axis = 0; axis < 3; ++axis )
    {
        [unroll]
        for ( int k = 0; k < 4; ++k )
        {
            float sa = ( k & 1 ) != 0 ? 1.0 : -1.0;
            float sb = ( k & 2 ) != 0 ? 1.0 : -1.0;
            float3 p0, p1;
            if ( axis == 0 )
            {
                p0 = float3( -h.x, sa * h.y, sb * h.z );
                p1 = float3( h.x, sa * h.y, sb * h.z );
            }
            else if ( axis == 1 )
            {
                p0 = float3( sa * h.x, -h.y, sb * h.z );
                p1 = float3( sa * h.x, h.y, sb * h.z );
            }
            else
            {
                p0 = float3( sa * h.x, sb * h.y, -h.z );
                p1 = float3( sa * h.x, sb * h.y, h.z );
            }
            hit = RayCapsuleSeg( o, d, p0, p1, r, tmax, t, n ) || hit;
        }
    }
    return hit;
}

/* ray vs the voxel grid (world space, Amanatides-Woo DDA, <= 1024 cells); sphere casts are not supported */
bool RayVoxels( float3 o, float3 d, float tmax, inout float t, inout float3 n )
{
    float3 lo = VoxOrigin;
    float3 hi = VoxOrigin + float3( (float)VoxDimX, (float)VoxDimY, (float)VoxDimZ ) * VoxSize;
    float3 invD = SafeInv( d );
    float t0;
    if ( !RayAabb( o, invD, lo, hi, min( tmax, t ), t0 ) )
        return false;
    float3 p = o + d * ( t0 + 1e-5 );
    int3 c = int3( floor( ( p - VoxOrigin ) / VoxSize ) );
    c = clamp( c, int3( 0, 0, 0 ), int3( VoxDimX - 1, VoxDimY - 1, VoxDimZ - 1 ) );
    int3 stp = int3( d.x >= 0.0 ? 1 : -1, d.y >= 0.0 ? 1 : -1, d.z >= 0.0 ? 1 : -1 );
    float3 next = VoxOrigin + ( float3( c ) + float3( stp > 0 ) ) * VoxSize;
    float3 tm = ( next - o ) * invD;
    float3 td = abs( VoxSize * invD );
    float3 nrm = -float3( stp ) * float3( abs( p.x - lo.x ) < 1e-3 || abs( p.x - hi.x ) < 1e-3, abs( p.y - lo.y ) < 1e-3 || abs( p.y - hi.y ) < 1e-3, abs( p.z - lo.z ) < 1e-3 || abs( p.z - hi.z ) < 1e-3 );
    float tc = t0;
    [loop]
    for ( int i = 0; i < 1024; ++i )
    {
        if ( tc > min( tmax, t ) )
            return false;
        if ( VoxGet( c ) )
        {
            t = tc;
            n = dot( nrm, nrm ) > 0.5 ? normalize( nrm ) : -d;
            return true;
        }
        if ( tm.x < tm.y && tm.x < tm.z ) { tc = tm.x; tm.x += td.x; c.x += stp.x; nrm = float3( -stp.x, 0, 0 ); }
        else if ( tm.y < tm.z )           { tc = tm.y; tm.y += td.y; c.y += stp.y; nrm = float3( 0, -stp.y, 0 ); }
        else                              { tc = tm.z; tm.z += td.z; c.z += stp.z; nrm = float3( 0, 0, -stp.z ); }
        if ( any( c < int3( 0, 0, 0 ) ) || c.x >= VoxDimX || c.y >= VoxDimY || c.z >= VoxDimZ )
            return false;
    }
    return false;
}

/* ray / sphere-cast (r > 0) vs one body; returns the closest t < tBest */
bool CastShape( uint b, float3 o, float3 d, float r, float tmax, inout float t, inout float3 n, inout uint feature )
{
    uint shape = (uint)ShKind( b );
    if ( shape == SGP_SHAPE_VOXEL )
        return r <= 0.0 && VoxOn != 0 && RayVoxels( o, d, tmax, t, n );
    float3 p = ShPos( b );
    float4 q = ShRot( b );
    float3 dims = ShDims( b );
    float3 lo = B3InvRotateVector( q, o - p );
    float3 ld = B3InvRotateVector( q, d );
    float3 ln = float3( 0.0, 1.0, 0.0 );
    bool hit = false;

    if ( shape == SGP_SHAPE_SPHERE )
    {
        hit = RaySphere( lo, ld, float3( 0.0, 0.0, 0.0 ), dims.x + r, tmax, t, ln );
    }
    else if ( shape == SGP_SHAPE_CAPSULE )
    {
        hit = RayCapsuleSeg( lo, ld, float3( 0.0, -dims.y, 0.0 ), float3( 0.0, dims.y, 0.0 ), dims.x + r, tmax, t, ln );
    }
    else if ( shape == SGP_SHAPE_BOX )
    {
        if ( r > 0.0 )
            hit = SweepBoxLocal( lo, ld, dims, r, tmax, t, ln );
        else
            hit = RayBoxLocal( lo, ld, dims, tmax, t, ln );
    }
    else if ( shape == SGP_SHAPE_HULL )
    {
        hit = RayConvexLocal( MakeConvex( b ), lo, ld, r, tmax, t, ln );
    }
    else if ( shape == SGP_SHAPE_MESH )
    {
        MeshFrame f = LoadMeshFrame( b );
        float3 invD = SafeInv( ld );
        uint stack[BVH_STACK];
        int sp = 1;
        stack[0] = 0;
        [loop]
        while ( sp > 0 )
        {
            sp -= 1;
            uint nd = stack[sp];
            float4 nlo = MeshNodes[( f.nodeBase + nd ) * 2];
            float4 nhi = MeshNodes[( f.nodeBase + nd ) * 2 + 1];
            float tn;
            if ( !RayAabb( lo, invD, nlo.xyz - r, nhi.xyz + r, min( tmax, t ), tn ) )
                continue;
            uint first = asuint( nlo.w );
            uint count = asuint( nhi.w );
            if ( count > 0 )
            {
                [loop]
                for ( uint k = 0; k < count; ++k )
                {
                    float3 ta, tb, tc;
                    LoadTri( f, first + k, ta, tb, tc );
                    bool h2 = r > 0.0 ? SweepTri( lo, ld, ta, tb, tc, r, tmax, t, ln ) : RayTri( lo, ld, ta, tb, tc, tmax, t, ln );
                    if ( h2 )
                    {
                        hit = true;
                        feature = first + k;
                    }
                }
            }
            else if ( sp + 2 <= BVH_STACK )
            {
                stack[sp] = first + 1;
                stack[sp + 1] = first;
                sp += 2;
            }
        }
    }

    if ( hit )
        n = B3RotateVector( q, ln );
    return hit;
}

/* ------------------------------------------------------------------ overlap primitives */
float3 ClosestOnSeg( float3 p, float3 a, float3 b )
{
    float3 ab = b - a;
    float t = saturate( dot( p - a, ab ) / max( dot( ab, ab ), 1e-20 ) );
    return a + ab * t;
}

/* squared distance from a pnt to a box (local frame) */
float PointBoxDist2( float3 p, float3 h )
{
    float3 d = max( abs( p ) - h, 0.0 );
    return dot( d, d );
}

/* OBB vs OBB separating axis test (B expressed in A's frame by rotation R (columns) and translation t) */
bool BoxBoxOverlap( float3 ha, float3 hb, M3 R, float3 t )
{
    float Rm[3][3];
    Rm[0][0] = R.cx.x; Rm[0][1] = R.cy.x; Rm[0][2] = R.cz.x;
    Rm[1][0] = R.cx.y; Rm[1][1] = R.cy.y; Rm[1][2] = R.cz.y;
    Rm[2][0] = R.cx.z; Rm[2][1] = R.cy.z; Rm[2][2] = R.cz.z;
    float Ab[3][3];
    float a[3] = { ha.x, ha.y, ha.z };
    float b[3] = { hb.x, hb.y, hb.z };
    float T[3] = { t.x, t.y, t.z };
    [unroll]
    for ( int i = 0; i < 3; ++i )
    {
        [unroll]
        for ( int j = 0; j < 3; ++j )
            Ab[i][j] = abs( Rm[i][j] ) + 1e-6;
    }
    [unroll]
    for ( int i1 = 0; i1 < 3; ++i1 )
    {
        float ra = a[i1];
        float rb = b[0] * Ab[i1][0] + b[1] * Ab[i1][1] + b[2] * Ab[i1][2];
        if ( abs( T[i1] ) > ra + rb )
            return false;
    }
    [unroll]
    for ( int j1 = 0; j1 < 3; ++j1 )
    {
        float ra = a[0] * Ab[0][j1] + a[1] * Ab[1][j1] + a[2] * Ab[2][j1];
        float rb = b[j1];
        float tt = T[0] * Rm[0][j1] + T[1] * Rm[1][j1] + T[2] * Rm[2][j1];
        if ( abs( tt ) > ra + rb )
            return false;
    }
    [unroll]
    for ( int i2 = 0; i2 < 3; ++i2 )
    {
        int i2a = ( i2 + 1 ) % 3;
        int i2b = ( i2 + 2 ) % 3;
        [unroll]
        for ( int j2 = 0; j2 < 3; ++j2 )
        {
            int j2a = ( j2 + 1 ) % 3;
            int j2b = ( j2 + 2 ) % 3;
            float ra = a[i2a] * Ab[i2b][j2] + a[i2b] * Ab[i2a][j2];
            float rb = b[j2a] * Ab[i2][j2b] + b[j2b] * Ab[i2][j2a];
            float tt = T[i2b] * Rm[i2a][j2] - T[i2a] * Rm[i2b][j2];
            if ( abs( tt ) > ra + rb )
                return false;
        }
    }
    return true;
}

/* triangle (box-local) vs box centred at the origin, Akenine-Moller SAT */
bool TriBoxOverlap( float3 v0, float3 v1, float3 v2, float3 h )
{
    float3 e0 = v1 - v0;
    float3 e1 = v2 - v1;
    float3 e2 = v0 - v2;
    float3 axes[9];
    axes[0] = cross( float3( 1, 0, 0 ), e0 ); axes[1] = cross( float3( 1, 0, 0 ), e1 ); axes[2] = cross( float3( 1, 0, 0 ), e2 );
    axes[3] = cross( float3( 0, 1, 0 ), e0 ); axes[4] = cross( float3( 0, 1, 0 ), e1 ); axes[5] = cross( float3( 0, 1, 0 ), e2 );
    axes[6] = cross( float3( 0, 0, 1 ), e0 ); axes[7] = cross( float3( 0, 0, 1 ), e1 ); axes[8] = cross( float3( 0, 0, 1 ), e2 );
    [unroll]
    for ( int i = 0; i < 9; ++i )
    {
        float3 ax = axes[i];
        float p0 = dot( v0, ax );
        float p1 = dot( v1, ax );
        float p2 = dot( v2, ax );
        float r = dot( h, abs( ax ) );
        if ( min( p0, min( p1, p2 ) ) > r || max( p0, max( p1, p2 ) ) < -r )
            return false;
    }
    if ( min( v0.x, min( v1.x, v2.x ) ) > h.x || max( v0.x, max( v1.x, v2.x ) ) < -h.x )
        return false;
    if ( min( v0.y, min( v1.y, v2.y ) ) > h.y || max( v0.y, max( v1.y, v2.y ) ) < -h.y )
        return false;
    if ( min( v0.z, min( v1.z, v2.z ) ) > h.z || max( v0.z, max( v1.z, v2.z ) ) < -h.z )
        return false;
    float3 nrm = cross( e0, e1 );
    float dd = dot( nrm, v0 );
    float rr = dot( h, abs( nrm ) );
    return abs( dd ) <= rr;
}

/* distance from a segment to a box (local) via ternary search (distance is convex along the segment) */
float SegBoxDist2( float3 a, float3 b, float3 h )
{
    float lo = 0.0;
    float hi = 1.0;
    [loop]
    for ( int i = 0; i < 24; ++i )
    {
        float m1 = lo + ( hi - lo ) / 3.0;
        float m2 = hi - ( hi - lo ) / 3.0;
        if ( PointBoxDist2( lerp( a, b, m1 ), h ) <= PointBoxDist2( lerp( a, b, m2 ), h ) )
            hi = m2;
        else
            lo = m1;
    }
    return PointBoxDist2( lerp( a, b, 0.5 * ( lo + hi ) ), h );
}

/* sphere (world centre c, radius r) vs body */
bool SphereOverlapShape( uint b, float3 c, float r )
{
    uint shape = (uint)ShKind( b );
    float3 p = ShPos( b );
    float4 q = ShRot( b );
    float3 dims = ShDims( b );
    float3 lc = B3InvRotateVector( q, c - p );
    if ( shape == SGP_SHAPE_SPHERE )
        return dot( lc, lc ) <= ( r + dims.x ) * ( r + dims.x );
    if ( shape == SGP_SHAPE_CAPSULE )
    {
        float3 cp = ClosestOnSeg( lc, float3( 0.0, -dims.y, 0.0 ), float3( 0.0, dims.y, 0.0 ) );
        float3 dv = lc - cp;
        return dot( dv, dv ) <= ( r + dims.x ) * ( r + dims.x );
    }
    if ( shape == SGP_SHAPE_BOX )
        return PointBoxDist2( lc, dims ) <= r * r;
    if ( shape == SGP_SHAPE_HULL )
        return ConvexSphereOverlapLocal( MakeConvex( b ), lc, r );
    if ( shape == SGP_SHAPE_MESH )
    {
        MeshFrame f = LoadMeshFrame( b );
        BvhIter it;
        BvhBegin( it );
        uint t;
        [loop]
        while ( BvhNext( it, f, lc - r, lc + r, t ) )
        {
            float3 ta, tb, tc;
            LoadTri( f, t, ta, tb, tc );
            float3 cp = ClosestPtPointTriangle( lc, ta, tb, tc );
            float3 dv = lc - cp;
            if ( dot( dv, dv ) <= r * r )
                return true;
        }
    }
    return false;
}

/* oriented box (world centre c, half h, rotation qb) vs body */
bool BoxOverlapShape( uint b, float3 c, float3 h, float4 qb )
{
    uint shape = (uint)ShKind( b );
    float3 p = ShPos( b );
    float4 q = ShRot( b );
    float3 dims = ShDims( b );
    /* everything in the query box frame */
    float3 lp = B3InvRotateVector( qb, p - c );
    float4 lq = B3InvMulQuat( qb, q );
    if ( shape == SGP_SHAPE_SPHERE )
        return PointBoxDist2( lp, h ) <= dims.x * dims.x;
    if ( shape == SGP_SHAPE_CAPSULE )
    {
        float3 ax = B3RotateVector( lq, float3( 0.0, dims.y, 0.0 ) );
        return SegBoxDist2( lp - ax, lp + ax, h ) <= dims.x * dims.x;
    }
    if ( shape == SGP_SHAPE_BOX )
        return BoxBoxOverlap( h, dims, B3MakeMatrixFromQuat( lq ), lp );
    if ( shape == SGP_SHAPE_HULL )
    {
        /* query box in the hull frame */
        float4 iq = B3InvMulQuat( q, qb );
        float3 it = B3InvRotateVector( q, c - p );
        return ConvexBoxOverlapLocal( MakeConvex( b ), h, iq, it );
    }
    if ( shape == SGP_SHAPE_MESH )
    {
        MeshFrame f = LoadMeshFrame( b );
        /* query box AABB in mesh local space */
        M3 r = B3MakeMatrixFromQuat( qb );
        float3 e = float3(
            abs( r.cx.x ) * h.x + abs( r.cy.x ) * h.y + abs( r.cz.x ) * h.z,
            abs( r.cx.y ) * h.x + abs( r.cy.y ) * h.y + abs( r.cz.y ) * h.z,
            abs( r.cx.z ) * h.x + abs( r.cy.z ) * h.y + abs( r.cz.z ) * h.z );
        float3 qlo, qhi;
        MeshLocalBox( f, c - e, c + e, qlo, qhi );
        BvhIter it;
        BvhBegin( it );
        uint t;
        [loop]
        while ( BvhNext( it, f, qlo, qhi, t ) )
        {
            float3 ta, tb, tc;
            LoadTri( f, t, ta, tb, tc );
            /* mesh local -> world -> query box local */
            ta = B3InvRotateVector( qb, B3RotateVector( f.q, ta ) + f.p - c );
            tb = B3InvRotateVector( qb, B3RotateVector( f.q, tb ) + f.p - c );
            tc = B3InvRotateVector( qb, B3RotateVector( f.q, tc ) + f.p - c );
            if ( TriBoxOverlap( ta, tb, tc, h ) )
                return true;
        }
    }
    return false;
}

/* bodies: compounds test their children */
bool CastBody( uint b, float3 o, float3 d, float r, float tmax, inout float t, inout float3 n, inout uint feature )
{
    if ( BodyShape( b ) != 6.0 )
        return CastShape( b, o, d, r, tmax, t, n, feature );
    bool hit = false;
    uint nc = CompoundChildCount( b );
    [loop]
    for ( uint k = 0; k < nc; ++k )
    {
        uint f2 = 0;
        if ( CastShape( ShChild( b, k ), o, d, r, tmax, t, n, f2 ) )
        {
            hit = true;
            feature = k;
        }
    }
    return hit;
}

bool SphereOverlapBody( uint b, float3 c, float r )
{
    if ( BodyShape( b ) != 6.0 )
        return SphereOverlapShape( b, c, r );
    uint nc = CompoundChildCount( b );
    [loop]
    for ( uint k = 0; k < nc; ++k )
        if ( SphereOverlapShape( ShChild( b, k ), c, r ) )
            return true;
    return false;
}

bool BoxOverlapBody( uint b, float3 c, float3 h, float4 qb )
{
    if ( BodyShape( b ) != 6.0 )
        return BoxOverlapShape( b, c, h, qb );
    uint nc = CompoundChildCount( b );
    [loop]
    for ( uint k = 0; k < nc; ++k )
        if ( BoxOverlapShape( ShChild( b, k ), c, h, qb ) )
            return true;
    return false;
}

#endif
