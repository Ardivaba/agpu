/*
 * physics_solver.hlsli — Soft Step contact solver (Box2D v3 / Box3D solver.c, contact_solver.c by Erin Catto,
 * MIT License, see LICENSE-Box3D.txt), ported from the s&box GPU Box3D solver. Two parallelisations:
 *   - graph-coloured Gauss-Seidel (GPU greedy colouring, one dispatch per colour), and
 *   - Jacobi with mass splitting (per-pair contributions gathered per body; deterministic, no float atomics).
 * Joints (spherical with swing cone + twist limits) are graph-coloured Gauss-Seidel in both modes.
 *
 * Constraint record (CON_STRIDE floats per pair):
 *   [0] a  [1] b  [2] 1 if either side is not dynamic (static softness)  [3] pnt count
 *   [4..6] normal  [7..9] tangent1  [10..12] tangent2  [13..15] friction anchor A  [16..18] anchor B
 *   [19..22] 2x2 tangent mass  [23] twist mass  [24..32] rolling mass (unused)  [33] friction  [34] restitution
 *   [35,36] friction impulse  [37] twist impulse  [38..40] rolling impulse
 *   points at 41 + k*12: anchorA(3) anchorB(3) adjustedSeparation normalMass relativeVelocity normalImpulse
 *                        totalNormalImpulse maxTwistLever
 *   [CON_COLOR = 89] graph colour (moved off pnt 1's data where the source kept it, at [63])
 */
#ifndef SGPU_PHYSICS_SOLVER_HLSLI
#define SGPU_PHYSICS_SOLVER_HLSLI

#include "physics_common.hlsli"

/* Static and sleeping bodies have zero inverse mass and zero velocity. Kinematic bodies have zero inverse mass
   but keep their velocity (they push dynamic bodies); `dynamic` is false for both, so they are never written. */
void GetSolverBody( uint b, out float mass, out M3 inertia, out float3 v, out float3 w, out bool dynamic )
{
    float type = Bodies[b * B3_STRIDE + BO_TYPE];
    dynamic = type == 2.0 && !IsAsleep( b );
    mass = 0.0;
    inertia.cx = float3( 0.0, 0.0, 0.0 );
    inertia.cy = float3( 0.0, 0.0, 0.0 );
    inertia.cz = float3( 0.0, 0.0, 0.0 );
    v = float3( 0.0, 0.0, 0.0 );
    w = float3( 0.0, 0.0, 0.0 );
    if ( dynamic )
    {
        mass = Bodies[b * B3_STRIDE + BO_INVMASS];
        inertia = LoadInvIW( b );
        v = LoadV3( b, BO_VEL );
        w = LoadV3( b, BO_ANGVEL );
    }
    else if ( type == 1.0 )
    {
        v = LoadV3( b, BO_VEL );
        w = LoadV3( b, BO_ANGVEL );
    }
}

float3 B3PerpV( float3 a )
{
    float3 p;
    if ( a.x < -0.5 || 0.5 < a.x )
        p = float3( a.y, -a.x, 0.0 );
    else
        p = float3( 0.0, a.z, -a.y );

    return B3NormalizeV( p );
}

void StoreV3Raw( uint k, float3 v )
{
    Constraints[k] = v.x;
    Constraints[k + 1] = v.y;
    Constraints[k + 2] = v.z;
}

/* ------------------------------------------------------------------ joints */
float JointF( uint j, uint o ) { return Joints[j * JOINT_FLOATS + o]; }
uint JointU( uint j, uint o ) { return asuint( Joints[j * JOINT_FLOATS + o] ); }

/* Joint is usable: active and both bodies are still the ones it was created for (slot reuse safe). */
bool JointLive( uint j )
{
    if ( Joints[j * JOINT_FLOATS + JO_ACTIVE] <= 0.5 )
        return false;
    uint a = JointU( j, JO_BODYA );
    uint b = JointU( j, JO_BODYB );
    if ( a >= MaxBodies || b >= MaxBodies || !IsAlive( a ) || !IsAlive( b ) )
        return false;
    return BodyU( a, BO_GEN ) == JointU( j, JO_GENA ) && BodyU( b, BO_GEN ) == JointU( j, JO_GENB );
}

#define JOINT_MAX_BIAS 16.0   /* rad/s: how fast a violated limit is pushed back at most */
/* One-sided limit row of a joint, Box2D v3 soft-step form. C >= 0 is how far inside the limit the joint is (rad), cdot
   its rate; kInv the row's effective mass; acc the accumulated impulse (>= 0). Speculative while inside: the joint
   may close the remaining angle within this substep and no more, so the limit acts before it is crossed. Returns the
   impulse to apply along the row. */
float JointLimitRow( float C, float cdot, float kInv, bool biased, inout float acc, float maxBias )
{
    float bias = 0.0, massScale = 1.0, impulseScale = 0.0;
    if ( C > 0.0 )
        bias = C * InvH;
    else if ( biased )
    {
        bias = max( JointSoft.x * C, -maxBias );
        massScale = JointSoft.y;
        impulseScale = JointSoft.z;
    }
    float impulse = -kInv * massScale * ( cdot + bias ) - impulseScale * acc;
    float n = max( acc + impulse, 0.0 );
    impulse = n - acc;
    acc = n;
    return impulse;
}

/* A joint: ball-socket point (3x3 effective mass), then the angular part about the joint frames (X = twist axis):
   an angular drive toward a target rotation, friction (a clamped torque against relative rotation), the swing limit
   (an elliptical cone about X with half angles about Y and Z, or SGP_JOINT_HINGE: the swing locked by two rows) and
   the twist limits. Every row keeps its accumulated impulse in the joint record; `warm` only applies those (the
   warm-start pass of a substep, over all joints before the first solve). biased: soft with position correction; else a rigid velocity projection (relax). */
void SolveJointBiased( uint j, bool biased, bool warm )
{
    uint jo = j * JOINT_FLOATS;
    if ( !JointLive( j ) )
        return;

    uint a = JointU( j, JO_BODYA );
    uint b = JointU( j, JO_BODYB );

    float mA;
    M3 iA;
    float3 vA;
    float3 wA;
    bool dynA;
    GetSolverBody( a, mA, iA, vA, wA, dynA );

    float mB;
    M3 iB;
    float3 vB;
    float3 wB;
    bool dynB;
    GetSolverBody( b, mB, iB, vB, wB, dynB );

    if ( !dynA && !dynB )
        return;

    bool movA = IsMoving( a );
    bool movB = IsMoving( b );
    float4 qA0 = LoadQ( a, BO_ROT );
    float4 qB0 = LoadQ( b, BO_ROT );
    float4 dqA = movA ? LoadQ( a, BO_DROT ) : float4( 0.0, 0.0, 0.0, 1.0 );
    float4 dqB = movB ? LoadQ( b, BO_DROT ) : float4( 0.0, 0.0, 0.0, 1.0 );
    float3 dpA = movA ? LoadV3( a, BO_DPOS ) : float3( 0.0, 0.0, 0.0 );
    float3 dpB = movB ? LoadV3( b, BO_DPOS ) : float3( 0.0, 0.0, 0.0 );

    float3 lA = float3( Joints[jo + JO_LOCALA], Joints[jo + JO_LOCALA + 1], Joints[jo + JO_LOCALA + 2] );
    float3 lB = float3( Joints[jo + JO_LOCALB], Joints[jo + JO_LOCALB + 1], Joints[jo + JO_LOCALB + 2] );

    float3 rA = B3RotateVector( dqA, B3RotateVector( qA0, lA ) );
    float3 rB = B3RotateVector( dqB, B3RotateVector( qB0, lB ) );

    float3 pA0 = LoadV3( a, BO_POS );
    float3 pB0 = LoadV3( b, BO_POS );
    float3 C = ( pB0 + dpB + rB ) - ( pA0 + dpA + rA );

    float3 ex = float3( 1.0, 0.0, 0.0 );
    float3 ey = float3( 0.0, 1.0, 0.0 );
    float3 ez = float3( 0.0, 0.0, 1.0 );

    /* ---- the angular geometry of this pass */
    uint flags = JointU( j, JO_FLAGS );
    bool hinge = ( flags & SGP_JOINT_HINGE ) != 0u;
    float swingY = Joints[jo + JO_SWING];
    float swingZ = Joints[jo + JO_SWINGZ];
    if ( swingZ <= 0.0 )
        swingZ = swingY;
    bool twistOn = Joints[jo + JO_TWISTON] > 0.5;
    float friction = Joints[jo + JO_FRICTION];
    float driveHz = Joints[jo + JO_DRIVE_HZ];
    float driveScale = Joints[jo + JO_DRIVE_SCALE];
    bool drive = driveHz > 0.0 && driveScale > 0.0;
    bool swingOn = hinge || swingY > 0.0;
    bool angular = swingOn || twistOn || friction > 0.0 || drive;

    float3 accLin = float3( Joints[jo + JO_ACC_LIN], Joints[jo + JO_ACC_LIN + 1], Joints[jo + JO_ACC_LIN + 2] );
    float accS0 = Joints[jo + JO_ACC_SWING], accS1 = Joints[jo + JO_ACC_SWING + 1];
    float accT0 = Joints[jo + JO_ACC_TWIST], accT1 = Joints[jo + JO_ACC_TWIST + 1];
    float3 accF = float3( Joints[jo + JO_ACC_FRICTION], Joints[jo + JO_ACC_FRICTION + 1], Joints[jo + JO_ACC_FRICTION + 2] );
    float3 accD = float3( Joints[jo + JO_ACC_DRIVE], Joints[jo + JO_ACC_DRIVE + 1], Joints[jo + JO_ACC_DRIVE + 2] );

    float3 aX = ex, aY = ey, aZ = ez, bX = ex, tX = ex, coneAxis = float3( 0.0, 0.0, 0.0 );
    float2 sv = float2( 0.0, 0.0 );
    float twist = 0.0, coneC = 0.0;
    bool coneRow = false;
    float4 qtA = float4( 0.0, 0.0, 0.0, 1.0 ), qRel = float4( 0.0, 0.0, 0.0, 1.0 );
    if ( angular )
    {
        float4 fqA = float4( Joints[jo + JO_FRAMEA], Joints[jo + JO_FRAMEA + 1], Joints[jo + JO_FRAMEA + 2], Joints[jo + JO_FRAMEA + 3] );
        float4 fqB = float4( Joints[jo + JO_FRAMEB], Joints[jo + JO_FRAMEB + 1], Joints[jo + JO_FRAMEB + 2], Joints[jo + JO_FRAMEB + 3] );
        qtA = B3MulQuat( dqA, B3MulQuat( qA0, fqA ) );
        float4 qtB = B3MulQuat( dqB, B3MulQuat( qB0, fqB ) );
        aX = B3RotateVector( qtA, ex );
        aY = B3RotateVector( qtA, ey );
        aZ = B3RotateVector( qtA, ez );
        bX = B3RotateVector( qtB, ex );
        /* the twist rows act about the axis halfway between the two frames' X (as Jolt's swing-twist part): about B's
           X alone, a coning motion of a swung limb (a hand whipping round at 50 degrees of swing) reads as twist rate
           that is not there, and the twist and swing rows fight and let both limits go */
        tX = aX + bX;
        tX = dot( tX, tX ) > 1e-4 ? normalize( tX ) : bX;
        qRel = B3InvMulQuat( qtA, qtB );
        if ( qRel.w < 0.0 )
            qRel = -qRel;   /* q and -q are the same rotation: keep the angles in (-180, 180] */
        /* qRel = swing * twist: twist about X (B's X in the world), swing about an axis in A's YZ plane */
        float tl = sqrt( qRel.x * qRel.x + qRel.w * qRel.w );
        float4 tw = tl > 1e-6 ? float4( qRel.x / tl, 0.0, 0.0, qRel.w / tl ) : float4( 0.0, 0.0, 0.0, 1.0 );
        twist = 2.0 * atan2( tw.x, tw.w );
        float4 sw = B3MulQuat( qRel, float4( -tw.xyz, tw.w ) );
        float sl = length( sw.yz );
        float sang = 2.0 * atan2( sl, sw.w );
        if ( sl > 1e-6 )
            sv = sw.yz / sl * sang;
        if ( !hinge && swingY > 0.0 && sang > 1e-4 )
        {
            /* ellipse (sy / swingY)^2 + (sz / swingZ)^2 <= 1 in swing space: the row acts along the ellipse's normal */
            float2 gr = float2( sv.x / ( swingY * swingY ), sv.y / ( swingZ * swingZ ) );
            float g = sv.x * gr.x + sv.y * gr.y;   /* 1 on the ellipse */
            float gl = length( gr );
            if ( gl > 1e-6 )
            {
                float2 nrm = gr / gl;
                float radial = sang * ( 1.0 - 1.0 / sqrt( max( g, 1e-6 ) ) );   /* > 0 outside, along the ray from the centre */
                coneC = -radial * dot( sv / sang, nrm );
                coneAxis = aY * nrm.x + aZ * nrm.y;
                /* the swing rate along the ellipse's normal is the relative rotation without its twist part
                   (twist rate = (w . tX) / cos(swing / 2) about bX): off a circle the normal is not square to bX,
                   and a twisting limb would push its own swing limit */
                coneAxis -= tX * ( dot( coneAxis, bX ) / max( dot( tX, aX ), 0.2 ) );
                coneRow = true;
            }
        }
    }

    /* how fast a violated angular limit is pushed back: a ragdoll starts from an animated pose that can be outside
       its limits (an idle knee a little off its hinge plane); it starts with a low cap that grows each substep, so
       the pose eases into the limits over a few ticks instead of snapping on the first one */
    float biasCap = Joints[jo + JO_BIAS_CAP];
    float maxBias = biasCap > 0.0 ? biasCap : JOINT_MAX_BIAS;

    /* ---- warm start: the impulses the rows ended the last substep with */
    if ( warm )
    {
        if ( biasCap > 0.0 )
            Joints[jo + JO_BIAS_CAP] = biasCap * 1.15 >= JOINT_MAX_BIAS ? 0.0 : biasCap * 1.15;
        if ( !hinge && !coneRow )
            accS0 = 0.0;
        if ( hinge == false )
            accS1 = 0.0;
        float3 L = accF + accD;
        if ( hinge )
            L += aY * accS0 + aZ * accS1;
        else if ( coneRow )
            L -= coneAxis * accS0;
        if ( twistOn )
            L += tX * ( accT0 - accT1 );
        else
        {
            accT0 = 0.0;
            accT1 = 0.0;
        }
        vA -= mA * accLin;
        wA -= B3MulMV( iA, cross( rA, accLin ) + L );
        vB += mB * accLin;
        wB += B3MulMV( iB, cross( rB, accLin ) + L );
        /* the warm start is a pass of its own over every joint before any joint is solved: warm-starting each joint
           at its first solve let the joints solved before it make up for its missing load, then it added that load
           again (welds side by side between two members were pumped apart and snapped) */
        if ( angular )
        {
            Joints[jo + JO_ACC_SWING] = accS0;
            Joints[jo + JO_ACC_SWING + 1] = accS1;
            Joints[jo + JO_ACC_TWIST] = accT0;
            Joints[jo + JO_ACC_TWIST + 1] = accT1;
        }
        if ( dynA )
        {
            StoreV3( a, BO_VEL, vA );
            StoreV3( a, BO_ANGVEL, wA );
        }
        if ( dynB )
        {
            StoreV3( b, BO_VEL, vB );
            StoreV3( b, BO_ANGVEL, wB );
        }
        return;
    }

    /* breaking: how fast the anchors part (with every joint's warm start applied) */
    float breakSpeed = Joints[jo + JO_BREAK];
    if ( breakSpeed > 0.0 )
    {
        float3 sep = ( vB + cross( wB, rB ) ) - ( vA + cross( wA, rA ) );
        if ( dot( sep, sep ) > breakSpeed * breakSpeed || dot( C, C ) > 0.25 )
        {
            Joints[jo + JO_ACTIVE] = 0.0;
            return;
        }
    }

    float3 js = biased ? JointSoft : float3( 0.0, 1.0, 0.0 );

    if ( angular )
    {
        M3 sumI;
        sumI.cx = iA.cx + iB.cx;
        sumI.cy = iA.cy + iB.cy;
        sumI.cz = iA.cz + iB.cz;

        /* drive: a soft angular spring toward the target rotation, torque-limited */
        if ( drive )
        {
            float4 qT = float4( Joints[jo + JO_TARGET], Joints[jo + JO_TARGET + 1], Joints[jo + JO_TARGET + 2], Joints[jo + JO_TARGET + 3] );
            float4 qe = B3MulQuat( qRel, float4( -qT.xyz, qT.w ) );   /* target -> current, in A's frame */
            if ( qe.w < 0.0 )
                qe = -qe;
            float el = length( qe.xyz );
            float3 err = el > 1e-6 ? qe.xyz / el * ( 2.0 * atan2( el, qe.w ) ) : float3( 0.0, 0.0, 0.0 );
            float3 errW = B3RotateVector( qtA, err );
            float omega = 6.2831853 * driveHz;
            float zeta = Joints[jo + JO_DRIVE_ZETA];
            float a1 = 2.0 * zeta + H * omega;
            float a2 = H * omega * a1;
            float a3 = 1.0 / ( 1.0 + a2 );
            float3 rhs = ( a2 * a3 ) * ( ( wB - wA ) + ( omega / a1 ) * errW );
            float3 imp = -B3Solve3( sumI, rhs ) - a3 * accD;
            float3 n = accD + imp;
            float maxT = Joints[jo + JO_DRIVE_MAX];
            float cap = maxT > 0.0 ? maxT * driveScale * H : ( driveScale < 1.0 ? length( n ) * driveScale : -1.0 );
            float nl = length( n );
            if ( cap >= 0.0 && nl > cap )
                n *= cap / max( nl, 1e-12 );
            imp = n - accD;
            accD = n;
            wA -= B3MulMV( iA, imp );
            wB += B3MulMV( iB, imp );
        }
        else
            accD = float3( 0.0, 0.0, 0.0 );

        /* friction: a velocity motor toward no relative rotation, clamped to the torque */
        if ( friction > 0.0 )
        {
            float3 imp = -B3Solve3( sumI, wB - wA );
            float3 n = accF + imp;
            float cap = friction * H;
            float nl = length( n );
            if ( nl > cap )
                n *= cap / nl;
            imp = n - accF;
            accF = n;
            wA -= B3MulMV( iA, imp );
            wB += B3MulMV( iB, imp );
        }
        else
            accF = float3( 0.0, 0.0, 0.0 );

        if ( hinge )
        {
            /* the swing locked: two equality rows about A's Y and Z */
            float kY = dot( aY, B3MulMV( sumI, aY ) );
            if ( kY > 1e-9 )
            {
                float imp = -( js.y * ( dot( wB - wA, aY ) + clamp( js.x * sv.x, -maxBias, maxBias ) ) ) / kY - js.z * accS0;
                accS0 += imp;
                wA -= B3MulMV( iA, aY * imp );
                wB += B3MulMV( iB, aY * imp );
            }
            float kZ = dot( aZ, B3MulMV( sumI, aZ ) );
            if ( kZ > 1e-9 )
            {
                float imp = -( js.y * ( dot( wB - wA, aZ ) + clamp( js.x * sv.y, -maxBias, maxBias ) ) ) / kZ - js.z * accS1;
                accS1 += imp;
                wA -= B3MulMV( iA, aZ * imp );
                wB += B3MulMV( iB, aZ * imp );
            }
        }
        else if ( coneRow )
        {
            float km = dot( coneAxis, B3MulMV( sumI, coneAxis ) );
            if ( km > 1e-9 )
            {
                float imp = JointLimitRow( coneC, -dot( wB - wA, coneAxis ), 1.0 / km, biased, accS0, maxBias );
                wA += B3MulMV( iA, coneAxis * imp );
                wB -= B3MulMV( iB, coneAxis * imp );
            }
        }
        else
            accS0 = 0.0;

        if ( twistOn )
        {
            float tMin = Joints[jo + JO_TWISTMIN];
            float tMax = Joints[jo + JO_TWISTMAX];
            float km = dot( tX, B3MulMV( sumI, tX ) );
            if ( km > 1e-9 )
            {
                float impLo = JointLimitRow( twist - tMin, dot( wB - wA, tX ), 1.0 / km, biased, accT0, maxBias );
                wA -= B3MulMV( iA, tX * impLo );
                wB += B3MulMV( iB, tX * impLo );
                float impHi = JointLimitRow( tMax - twist, -dot( wB - wA, tX ), 1.0 / km, biased, accT1, maxBias );
                wA += B3MulMV( iA, tX * impHi );
                wB -= B3MulMV( iB, tX * impHi );
            }
        }
    }

    /* ---- the point, last: it matters most */
    M3 K;
    K.cx = ( mA + mB ) * ex - cross( rA, B3MulMV( iA, cross( rA, ex ) ) ) - cross( rB, B3MulMV( iB, cross( rB, ex ) ) );
    K.cy = ( mA + mB ) * ey - cross( rA, B3MulMV( iA, cross( rA, ey ) ) ) - cross( rB, B3MulMV( iB, cross( rB, ey ) ) );
    K.cz = ( mA + mB ) * ez - cross( rA, B3MulMV( iA, cross( rA, ez ) ) ) - cross( rB, B3MulMV( iB, cross( rB, ez ) ) );
    float3 Cdot = ( vB + cross( wB, rB ) ) - ( vA + cross( wA, rA ) );
    float3 impulse = -B3Solve3( K, js.y * Cdot + js.y * js.x * C ) - js.z * accLin;
    accLin += impulse;

    vA -= mA * impulse;
    wA -= B3MulMV( iA, cross( rA, impulse ) );
    vB += mB * impulse;
    wB += B3MulMV( iB, cross( rB, impulse ) );

    Joints[jo + JO_IMPULSE] = length( accLin );
    Joints[jo + JO_ACC_LIN] = accLin.x;
    Joints[jo + JO_ACC_LIN + 1] = accLin.y;
    Joints[jo + JO_ACC_LIN + 2] = accLin.z;
    if ( angular )
    {
        Joints[jo + JO_ACC_SWING] = accS0;
        Joints[jo + JO_ACC_SWING + 1] = accS1;
        Joints[jo + JO_ACC_TWIST] = accT0;
        Joints[jo + JO_ACC_TWIST + 1] = accT1;
        Joints[jo + JO_ACC_FRICTION] = accF.x;
        Joints[jo + JO_ACC_FRICTION + 1] = accF.y;
        Joints[jo + JO_ACC_FRICTION + 2] = accF.z;
        Joints[jo + JO_ACC_DRIVE] = accD.x;
        Joints[jo + JO_ACC_DRIVE + 1] = accD.y;
        Joints[jo + JO_ACC_DRIVE + 2] = accD.z;
    }

    if ( dynA )
    {
        StoreV3( a, BO_VEL, vA );
        StoreV3( a, BO_ANGVEL, wA );
    }

    if ( dynB )
    {
        StoreV3( b, BO_VEL, vB );
        StoreV3( b, BO_ANGVEL, wB );
    }
}

/* ------------------------------------------------------------------ contacts */
void PrepareConstraint( uint p )
{
    uint a = PairA( p );
    uint b = PairB( p );
    uint mo = p * MANIFOLD_STRIDE;
    uint co = p * CON_STRIDE;
    uint wo = p * WARM_STRIDE;

    float mA;
    M3 iA;
    float3 vA;
    float3 wA;
    bool dynA;
    GetSolverBody( a, mA, iA, vA, wA, dynA );

    float mB;
    M3 iB;
    float3 vB;
    float3 wB;
    bool dynB;
    GetSolverBody( b, mB, iB, vB, wB, dynB );

    int pointCount = (int)Manifolds[mo + 3];
    float3 normal = float3( Manifolds[mo], Manifolds[mo + 1], Manifolds[mo + 2] );
    float3 tangent1 = B3PerpV( normal );
    float3 tangent2 = cross( tangent1, normal );

    float fA = Bodies[a * B3_STRIDE + BO_FRICTION ];
    float fB = Bodies[b * B3_STRIDE + BO_FRICTION ];
    float rA0 = Bodies[a * B3_STRIDE + BO_RESTITUTION ];
    float rB0 = Bodies[b * B3_STRIDE + BO_RESTITUTION ];

    Constraints[co] = (float)a;
    Constraints[co + 1] = (float)b;
    Constraints[co + 2] = ( dynA && dynB ) ? 0.0 : 1.0;
    Constraints[co + 3] = (float)pointCount;
    StoreV3Raw( co + 4, normal );
    StoreV3Raw( co + 7, tangent1 );
    StoreV3Raw( co + 10, tangent2 );
    Constraints[co + 33] = sqrt( fA * fB );
    Constraints[co + 34] = max( rA0, rB0 );

    M3 sumI = AddM3( iA, iB );
    M3 rollingMass = B3InvertMatrix( sumI );
    Constraints[co + 24] = rollingMass.cx.x;
    Constraints[co + 25] = rollingMass.cx.y;
    Constraints[co + 26] = rollingMass.cx.z;
    Constraints[co + 27] = rollingMass.cy.x;
    Constraints[co + 28] = rollingMass.cy.y;
    Constraints[co + 29] = rollingMass.cy.z;
    Constraints[co + 30] = rollingMass.cz.x;
    Constraints[co + 31] = rollingMass.cz.y;
    Constraints[co + 32] = rollingMass.cz.z;

    float3 pA = LoadV3( a, BO_POS );
    float3 pB = LoadV3( b, BO_POS );

    float invTau = 1.0 / ( 4.0 * 0.005 );
    float3 centerA = float3( 0.0, 0.0, 0.0 );
    float3 centerB = float3( 0.0, 0.0, 0.0 );
    float totalFrictionWeight = 0.0;

    [loop]
    for ( int pt = 0; pt < pointCount; ++pt )
    {
        uint ko = mo + 4 + (uint)pt * 5;
        uint po = co + 41 + (uint)pt * 12;

        float3 anchorA = float3( Manifolds[ko], Manifolds[ko + 1], Manifolds[ko + 2] );
        float s = Manifolds[ko + 3];
        float3 anchorB = anchorA + ( pA - pB );

        StoreV3Raw( po, anchorA );
        StoreV3Raw( po + 3, anchorB );
        Constraints[po + 6] = s - dot( anchorB - anchorA, normal );
        Constraints[po + 9] = WarmImpulses[wo + (uint)pt];
        Constraints[po + 10] = 0.0;

        float3 rnA = cross( anchorA, normal );
        float3 rnB = cross( anchorB, normal );
        float kNormal = mA + mB + dot( rnA, B3MulMV( iA, rnA ) ) + dot( rnB, B3MulMV( iB, rnB ) );
        Constraints[po + 7] = kNormal > 0.0 ? 1.0 / kNormal : 0.0;

        float3 vrA = vA + cross( wA, anchorA );
        float3 vrB = vB + cross( wB, anchorB );
        Constraints[po + 8] = dot( normal, vrB - vrA );

        float weight = clamp( 2.0 - s * invTau, 1e-10, 1.0 );
        centerA = centerA + weight * anchorA;
        centerB = centerB + weight * anchorB;
        totalFrictionWeight += weight;
    }

    float invWeight = 1.0 / totalFrictionWeight;
    centerA = invWeight * centerA;
    centerB = invWeight * centerB;
    StoreV3Raw( co + 13, centerA );
    StoreV3Raw( co + 16, centerB );

    [loop]
    for ( int pt2 = 0; pt2 < pointCount; ++pt2 )
    {
        uint po = co + 41 + (uint)pt2 * 12;
        float3 anchorA = float3( Constraints[po], Constraints[po + 1], Constraints[po + 2] );
        float3 d = anchorA - centerA;
        Constraints[po + 11] = sqrt( dot( d, d ) );
    }

    float3 rtA1 = cross( centerA, tangent1 );
    float3 rtA2 = cross( centerA, tangent2 );
    float3 rtB1 = cross( centerB, tangent1 );
    float3 rtB2 = cross( centerB, tangent2 );

    float kxx = mA + mB + dot( rtA1, B3MulMV( iA, rtA1 ) ) + dot( rtB1, B3MulMV( iB, rtB1 ) );
    float kyy = mA + mB + dot( rtA2, B3MulMV( iA, rtA2 ) ) + dot( rtB2, B3MulMV( iB, rtB2 ) );
    float kxy = dot( rtA1, B3MulMV( iA, rtA2 ) ) + dot( rtB1, B3MulMV( iB, rtB2 ) );

    float det2 = kxx * kyy - kxy * kxy;
    float4 tangentMass = float4( 0.0, 0.0, 0.0, 0.0 );
    if ( abs( det2 ) > 1000.0 * B3_FLT_MIN )
    {
        float invDet = 1.0 / det2;
        tangentMass = float4( invDet * kyy, -invDet * kxy, -invDet * kxy, invDet * kxx );
    }

    Constraints[co + 19] = tangentMass.x;
    Constraints[co + 20] = tangentMass.y;
    Constraints[co + 21] = tangentMass.z;
    Constraints[co + 22] = tangentMass.w;

    float3 warmFriction = float3( WarmImpulses[wo + 4], WarmImpulses[wo + 5], WarmImpulses[wo + 6] );
    Constraints[co + 35] = dot( warmFriction, tangent1 );
    Constraints[co + 36] = dot( warmFriction, tangent2 );

    float kTwist = dot( normal, B3MulMV( sumI, normal ) );
    Constraints[co + 23] = kTwist > 0.0 ? 1.0 / kTwist : 0.0;
    Constraints[co + 37] = WarmImpulses[wo + 7];
    Constraints[co + 38] = WarmImpulses[wo + 8];
    Constraints[co + 39] = WarmImpulses[wo + 9];
    Constraints[co + 40] = WarmImpulses[wo + 10];
}

/* Push.u: x = biased, y = colour, z = 1: the warm-start pass of the substep (applies the accumulated impulses only) */
void SolveJoint( uint j )
{
    SolveJointBiased( j, UseBias != 0, Push.u.z != 0u );
}

void WarmStartConstraint( uint p )
{
    uint co = p * CON_STRIDE;
    uint a = (uint)Constraints[co];
    uint b = (uint)Constraints[co + 1];

    float mA;
    M3 iA;
    float3 vA;
    float3 wA;
    bool dynA;
    GetSolverBody( a, mA, iA, vA, wA, dynA );

    float mB;
    M3 iB;
    float3 vB;
    float3 wB;
    bool dynB;
    GetSolverBody( b, mB, iB, vB, wB, dynB );

    int pointCount = (int)Constraints[co + 3];
    float3 normal = float3( Constraints[co + 4], Constraints[co + 5], Constraints[co + 6] );
    float3 tangent1 = float3( Constraints[co + 7], Constraints[co + 8], Constraints[co + 9] );
    float3 tangent2 = float3( Constraints[co + 10], Constraints[co + 11], Constraints[co + 12] );

    [loop]
    for ( int pt = 0; pt < pointCount; ++pt )
    {
        uint po = co + 41 + (uint)pt * 12;
        float3 rA = float3( Constraints[po], Constraints[po + 1], Constraints[po + 2] );
        float3 rB = float3( Constraints[po + 3], Constraints[po + 4], Constraints[po + 5] );
        float3 impulse = Constraints[po + 9] * normal;
        wA = wA - B3MulMV( iA, cross( rA, impulse ) );
        vA = vA - mA * impulse;
        wB = wB + B3MulMV( iB, cross( rB, impulse ) );
        vB = vB + mB * impulse;
    }

    {
        float3 rA = float3( Constraints[co + 13], Constraints[co + 14], Constraints[co + 15] );
        float3 rB = float3( Constraints[co + 16], Constraints[co + 17], Constraints[co + 18] );
        float3 impulse = Constraints[co + 35] * tangent1 + Constraints[co + 36] * tangent2;
        wA = wA - B3MulMV( iA, cross( rA, impulse ) );
        vA = vA - mA * impulse;
        wB = wB + B3MulMV( iB, cross( rB, impulse ) );
        vB = vB + mB * impulse;
    }

    {
        float3 impulse = Constraints[co + 37] * normal;
        wA = wA - B3MulMV( iA, impulse );
        wB = wB + B3MulMV( iB, impulse );
    }

    {
        float3 impulse = float3( Constraints[co + 38], Constraints[co + 39], Constraints[co + 40] );
        wA = wA - B3MulMV( iA, impulse );
        wB = wB + B3MulMV( iB, impulse );
    }

    if ( dynA )
    {
        StoreV3( a, BO_VEL , vA );
        StoreV3( a, BO_ANGVEL , wA );
    }

    if ( dynB )
    {
        StoreV3( b, BO_VEL , vB );
        StoreV3( b, BO_ANGVEL , wB );
    }
}

void SolveConstraint( uint p, bool useBias )
{
    uint co = p * CON_STRIDE;
    uint a = (uint)Constraints[co];
    uint b = (uint)Constraints[co + 1];

    float mA;
    M3 iA;
    float3 vA;
    float3 wA;
    bool dynA;
    GetSolverBody( a, mA, iA, vA, wA, dynA );

    float mB;
    M3 iB;
    float3 vB;
    float3 wB;
    bool dynB;
    GetSolverBody( b, mB, iB, vB, wB, dynB );

    float4 dqA = IsMoving( a ) ? LoadQ( a, BO_DROT ) : float4( 0.0, 0.0, 0.0, 1.0 );
    float4 dqB = IsMoving( b ) ? LoadQ( b, BO_DROT ) : float4( 0.0, 0.0, 0.0, 1.0 );
    float3 dpA = IsMoving( a ) ? LoadV3( a, BO_DPOS ) : float3( 0.0, 0.0, 0.0 );
    float3 dpB = IsMoving( b ) ? LoadV3( b, BO_DPOS ) : float3( 0.0, 0.0, 0.0 );
    float3 dp = dpB - dpA;

    float3 soft = Constraints[co + 2] != 0.0 ? StaticSoft : ContactSoft;
    float friction = Constraints[co + 33];

    int pointCount = (int)Constraints[co + 3];
    float3 normal = float3( Constraints[co + 4], Constraints[co + 5], Constraints[co + 6] );

    float totalNormalImpulse = 0.0;
    float totalTwistLimit = 0.0;

    [loop]
    for ( int pt = 0; pt < pointCount; ++pt )
    {
        uint po = co + 41 + (uint)pt * 12;
        float3 rA = float3( Constraints[po], Constraints[po + 1], Constraints[po + 2] );
        float3 rB = float3( Constraints[po + 3], Constraints[po + 4], Constraints[po + 5] );

        float3 ds = dp + ( B3RotateVector( dqB, rB ) - B3RotateVector( dqA, rA ) );
        float s = dot( ds, normal ) + Constraints[po + 6];

        float velocityBias = 0.0;
        float massScale = 1.0;
        float impulseScale = 0.0;
        if ( s > 0.0 )
        {
            velocityBias = s * InvH;
        }
        else if ( useBias )
        {
            velocityBias = max( soft.y * soft.x * s, -ContactSpeed );
            massScale = soft.y;
            impulseScale = soft.z;
        }

        float3 vrA = vA + cross( wA, rA );
        float3 vrB = vB + cross( wB, rB );
        float vn = dot( vrB - vrA, normal );

        float normalImpulse = Constraints[po + 9];
        float deltaImpulse = -Constraints[po + 7] * ( massScale * vn + velocityBias ) - impulseScale * normalImpulse;

        float newImpulse = max( normalImpulse + deltaImpulse, 0.0 );
        deltaImpulse = newImpulse - normalImpulse;
        Constraints[po + 9] = newImpulse;
        Constraints[po + 10] += newImpulse;

        totalNormalImpulse += newImpulse;
        totalTwistLimit += Constraints[po + 11] * newImpulse;

        float3 P = deltaImpulse * normal;
        vA = vA - mA * P;
        wA = wA - B3MulMV( iA, cross( rA, P ) );
        vB = vB + mB * P;
        wB = wB + B3MulMV( iB, cross( rB, P ) );
    }

    if ( !useBias )
    {
        {
            float twistSpeed = dot( normal, wB - wA );
            float maxImpulse = friction * totalTwistLimit;
            float deltaImpulse = -Constraints[co + 23] * twistSpeed;
            float oldImpulse = Constraints[co + 37];
            float newTwist = clamp( oldImpulse + deltaImpulse, -maxImpulse, maxImpulse );
            Constraints[co + 37] = newTwist;
            deltaImpulse = newTwist - oldImpulse;

            wA = wA - B3MulMV( iA, deltaImpulse * normal );
            wB = wB + B3MulMV( iB, deltaImpulse * normal );
        }

        {
            float3 tangent1 = float3( Constraints[co + 7], Constraints[co + 8], Constraints[co + 9] );
            float3 tangent2 = float3( Constraints[co + 10], Constraints[co + 11], Constraints[co + 12] );

            float3 rA = float3( Constraints[co + 13], Constraints[co + 14], Constraints[co + 15] );
            float3 rB = float3( Constraints[co + 16], Constraints[co + 17], Constraints[co + 18] );

            float3 vrA = vA + cross( wA, rA );
            float3 vrB = vB + cross( wB, rB );
            float3 vr = vrB - vrA;
            float2 vt = float2( dot( vr, tangent1 ), dot( vr, tangent2 ) );

            float2 tm = float2(
                Constraints[co + 19] * vt.x + Constraints[co + 21] * vt.y,
                Constraints[co + 20] * vt.x + Constraints[co + 22] * vt.y );
            float2 deltaImpulse = float2( -tm.x, -tm.y );
            float2 oldFriction = float2( Constraints[co + 35], Constraints[co + 36] );
            float2 newImpulse = oldFriction + deltaImpulse;

            float maxImpulse = friction * totalNormalImpulse;

            float lengthSquared = dot( newImpulse, newImpulse );
            if ( lengthSquared > maxImpulse * maxImpulse )
            {
                float scale = maxImpulse / sqrt( lengthSquared );
                newImpulse.x *= scale;
                newImpulse.y *= scale;
            }

            deltaImpulse = newImpulse - oldFriction;
            Constraints[co + 35] = newImpulse.x;
            Constraints[co + 36] = newImpulse.y;

            float3 P = float3(
                deltaImpulse.x * tangent1.x + deltaImpulse.y * tangent2.x,
                deltaImpulse.x * tangent1.y + deltaImpulse.y * tangent2.y,
                deltaImpulse.x * tangent1.z + deltaImpulse.y * tangent2.z );
            vA = vA - mA * P;
            wA = wA - B3MulMV( iA, cross( rA, P ) );
            vB = vB + mB * P;
            wB = wB + B3MulMV( iB, cross( rB, P ) );
        }
    }

    if ( dynA )
    {
        StoreV3( a, BO_VEL , vA );
        StoreV3( a, BO_ANGVEL , wA );
    }

    if ( dynB )
    {
        StoreV3( b, BO_VEL , vB );
        StoreV3( b, BO_ANGVEL , wB );
    }
}

void RestitutionConstraint( uint p )
{
    uint co = p * CON_STRIDE;
    float restitution = Constraints[co + 34];
    if ( restitution == 0.0 )
        return;

    uint a = (uint)Constraints[co];
    uint b = (uint)Constraints[co + 1];

    float mA;
    M3 iA;
    float3 vA;
    float3 wA;
    bool dynA;
    GetSolverBody( a, mA, iA, vA, wA, dynA );

    float mB;
    M3 iB;
    float3 vB;
    float3 wB;
    bool dynB;
    GetSolverBody( b, mB, iB, vB, wB, dynB );

    int pointCount = (int)Constraints[co + 3];
    float3 normal = float3( Constraints[co + 4], Constraints[co + 5], Constraints[co + 6] );

    [loop]
    for ( int pt = 0; pt < pointCount; ++pt )
    {
        uint po = co + 41 + (uint)pt * 12;

        if ( Constraints[po + 8] > -RestitutionThreshold || Constraints[po + 10] == 0.0 )
            continue;

        float3 rA = float3( Constraints[po], Constraints[po + 1], Constraints[po + 2] );
        float3 rB = float3( Constraints[po + 3], Constraints[po + 4], Constraints[po + 5] );

        float3 vrB = vB + cross( wB, rB );
        float3 vrA = vA + cross( wA, rA );
        float vn = dot( vrB - vrA, normal );

        float normalImpulse = Constraints[po + 9];
        float impulse = -Constraints[po + 7] * ( vn + restitution * Constraints[po + 8] );

        float newImpulse = max( normalImpulse + impulse, 0.0 );
        impulse = newImpulse - normalImpulse;
        Constraints[po + 9] = newImpulse;
        Constraints[po + 10] += impulse;

        float3 P = impulse * normal;
        vA = vA - mA * P;
        wA = wA - B3MulMV( iA, cross( rA, P ) );
        vB = vB + mB * P;
        wB = wB + B3MulMV( iB, cross( rB, P ) );
    }

    if ( dynA )
    {
        StoreV3( a, BO_VEL , vA );
        StoreV3( a, BO_ANGVEL , wA );
    }

    if ( dynB )
    {
        StoreV3( b, BO_VEL , vB );
        StoreV3( b, BO_ANGVEL , wB );
    }
}

#define HASH_EMPTY 0xFFFFFFFFu
#define HASH_PROBES 16

uint PairHashKey( uint a, uint b )
{
    return ( a * 2654435761u ) ^ ( b * 40503u ) ^ 0x9E3779B9u;
}

/* Graph colouring of the contact pairs (an edge colouring of the body graph; static and kinematic bodies don't count).
   Colours [0, limit - 1) are the parallel Gauss-Seidel colours; limit - 1 is the overflow colour (GS_KERNEL). The host
   adapts the limit (Push.u.z) to the colours recent steps needed.

   physics.c records ColorPropose, then Jones-Plassmann rounds r = 1..R (ColorRound, Push.u.y = 0, Push.u.w = r): every
   uncoloured pair proposes a unique pseudo-random key at both of its dynamic bodies (InterlockedMax); a pair holding the
   largest key at both is the only one colouring there this round and takes the lowest colour free at both, the others
   propose again for round r + 1 (the keys alternate between two slots per body, so the next round's proposals don't
   disturb this round's checks). That is the sequential greedy colouring in a random order, done in parallel: compact.
   One speculative round (Push.u.y = 1) then catches the pairs R rounds left: claim the lowest free colour with atomics
   (a claim that wins A but loses B releases A); on a lost race mark the colour used and try the next. A pair with no
   free colour goes to the overflow colour at once, so it stops blocking its neighbours. */
#define COLOR_PRIO( b, slot ) BodyList[( b ) * BODY_LIST_CAP + ( slot )]   /* cleared in BroadCount */

uint ColorKey( uint p, uint round )
{
    return ( round << 26 ) | ( ( p * 0x9E3779B1u ) & 0x3FFFFFFu );   /* odd multiplier: unique for p < 2^26 */
}

bool ColorPending( uint p )
{
    return (int)Manifolds[p * MANIFOLD_STRIDE + 3] >= 1 && Constraints[p * CON_STRIDE + CON_COLOR] < 0.0;
}

void ColorCommit( uint p, uint c )
{
    Constraints[p * CON_STRIDE + CON_COLOR] = (float)c;
    uint slot;
    InterlockedAdd( BpCounters[SGC_COLOR_COUNT + c], 1u, slot );
    ColorList[c * (uint)SegCap + slot] = p;
}

void ColorToOverflow( uint p )
{
    ColorCommit( p, clamp( Push.u.z, 2u, (uint)COLOR_SLOTS ) - 1u );
    InterlockedOr( BpCounters[SGC_COLOR_OVERFLOW], 1u );
}

void ColorProposeKey( uint p, uint round )
{
    uint a = PairA( p );
    uint b = PairB( p );
    uint key = ColorKey( p, round );
    if ( Bodies[a * B3_STRIDE + BO_TYPE ] == 2.0 )
        InterlockedMax( COLOR_PRIO( a, round & 1u ), key );
    if ( Bodies[b * B3_STRIDE + BO_TYPE ] == 2.0 )
        InterlockedMax( COLOR_PRIO( b, round & 1u ), key );
}

void ColoringPropose( uint p )
{
    if ( ColorPending( p ) )
        ColorProposeKey( p, 1u );
}

void ColoringRound( uint p )
{
    if ( !ColorPending( p ) )
        return;

    uint a = PairA( p );
    uint b = PairB( p );
    bool dynA = Bodies[a * B3_STRIDE + BO_TYPE ] == 2.0;
    bool dynB = Bodies[b * B3_STRIDE + BO_TYPE ] == 2.0;
    int limit = (int)clamp( Push.u.z, 2u, (uint)COLOR_SLOTS );
    uint parallel = ( 1u << (uint)( limit - 1 ) ) - 1u;
    uint used = ( dynA ? BodyColorMask[a] : 0u ) | ( dynB ? BodyColorMask[b] : 0u );

    if ( Push.u.y == 0u )
    {
        /* Jones-Plassmann round Push.u.w: only the pair holding both bodies' largest key colours (no races) */
        uint round = Push.u.w;
        uint key = ColorKey( p, round );
        if ( ( dynA && COLOR_PRIO( a, round & 1u ) != key ) || ( dynB && COLOR_PRIO( b, round & 1u ) != key ) )
        {
            ColorProposeKey( p, round + 1u );
            return;
        }
        uint avail = parallel & ~used;
        if ( avail == 0u )
        {
            ColorToOverflow( p );
            InterlockedAdd( BpCounters[SGC_COLOR_LATE], 1u );
            return;
        }
        uint c = firstbitlow( avail );
        if ( dynA )
            InterlockedOr( BodyColorMask[a], 1u << c );
        if ( dynB )
            InterlockedOr( BodyColorMask[b], 1u << c );
        ColorCommit( p, c );
        return;
    }

    /* speculative, retrying in the thread */
    InterlockedAdd( BpCounters[SGC_COLOR_LATE], 1u );
    [loop]
    for ( int attempt = 0; attempt < COLOR_SLOTS; ++attempt )
    {
        uint avail = parallel & ~used;
        if ( avail == 0u )
        {
            ColorToOverflow( p );
            return;
        }
        uint c = firstbitlow( avail );
        uint bit = 1u << c;
        if ( dynA )
        {
            uint oldA;
            InterlockedOr( BodyColorMask[a], bit, oldA );
            used |= oldA;
            if ( ( oldA & bit ) != 0 )
                continue;
        }
        if ( dynB )
        {
            uint oldB;
            InterlockedOr( BodyColorMask[b], bit, oldB );
            if ( ( oldB & bit ) != 0 )
            {
                if ( dynA )
                    InterlockedAnd( BodyColorMask[a], ~bit );
                used |= oldB | bit;
                continue;
            }
        }
        ColorCommit( p, c );
        return;
    }
}

void HashLookupWarm( uint p )
{
    uint a = PairA( p );
    uint b = PairB( p );
    uint key = PairHashKey( Pairs[p * 2], Pairs[p * 2 + 1] ); /* raw words: sub-manifold bit and child indices */
    uint mask = (uint)HashCap - 1u;
    uint wo = p * WARM_STRIDE;

    [loop]
    for ( int k = 0; k < WARM_STRIDE; ++k )
        WarmImpulses[wo + (uint)k] = 0.0;

    uint h = key & mask;

    [loop]
    for ( int probe = 0; probe < HASH_PROBES; ++probe )
    {
        uint slot = ( h + (uint)probe ) & mask;
        uint stored = HashKeys[slot];
        if ( stored == HASH_EMPTY )
            return;

        if ( stored == key )
        {
            uint ho = slot * 16u;
            int mo = (int)( p * MANIFOLD_STRIDE );
            int gpuCount = (int)Manifolds[mo + 3];
            int prevCount = (int)HashData[ho + 15];

            [loop]
            for ( int gk = 0; gk < gpuCount; ++gk )
            {
                uint fid = asuint( Manifolds[mo + 4 + gk * 5 + 4] );

                [loop]
                for ( int op = 0; op < prevCount; ++op )
                {
                    if ( asuint( HashData[ho + (uint)op] ) == fid )
                    {
                        WarmImpulses[wo + (uint)gk] = HashData[ho + 4u + (uint)op];
                        break;
                    }
                }
            }

            WarmImpulses[wo + 4] = HashData[ho + 8];
            WarmImpulses[wo + 5] = HashData[ho + 9];
            WarmImpulses[wo + 6] = HashData[ho + 10];
            WarmImpulses[wo + 7] = HashData[ho + 11];
            WarmImpulses[wo + 8] = HashData[ho + 12];
            WarmImpulses[wo + 9] = HashData[ho + 13];
            WarmImpulses[wo + 10] = HashData[ho + 14];
            return;
        }
    }
}

void HashStore( uint p )
{
    uint a = PairA( p );
    uint b = PairB( p );
    uint key = PairHashKey( Pairs[p * 2], Pairs[p * 2 + 1] ); /* raw words: sub-manifold bit and child indices */
    uint mask = (uint)HashCap - 1u;
    uint co = p * CON_STRIDE;
    int mo = (int)( p * MANIFOLD_STRIDE );
    int count = (int)Constraints[co + 3];

    uint h = key & mask;

    [loop]
    for ( int probe = 0; probe < HASH_PROBES; ++probe )
    {
        uint slot = ( h + (uint)probe ) & mask;
        uint old;
        InterlockedCompareExchange( HashKeys[slot], HASH_EMPTY, key, old );
        if ( old == HASH_EMPTY || old == key )
        {
            uint ho = slot * 16u;

            [loop]
            for ( int k = 0; k < 4; ++k )
            {
                if ( k < count )
                {
                    HashData[ho + (uint)k] = Manifolds[mo + 4 + k * 5 + 4];
                    HashData[ho + 4u + (uint)k] = Constraints[co + 41 + (uint)k * 12 + 9];
                }
                else
                {
                    HashData[ho + (uint)k] = asfloat( HASH_EMPTY );
                    HashData[ho + 4u + (uint)k] = 0.0;
                }
            }

            float3 t1 = float3( Constraints[co + 7], Constraints[co + 8], Constraints[co + 9] );
            float3 t2 = float3( Constraints[co + 10], Constraints[co + 11], Constraints[co + 12] );
            float fx = Constraints[co + 35];
            float fy = Constraints[co + 36];
            HashData[ho + 8] = fx * t1.x + fy * t2.x;
            HashData[ho + 9] = fx * t1.y + fy * t2.y;
            HashData[ho + 10] = fx * t1.z + fy * t2.z;
            HashData[ho + 11] = Constraints[co + 37];
            HashData[ho + 12] = Constraints[co + 38];
            HashData[ho + 13] = Constraints[co + 39];
            HashData[ho + 14] = Constraints[co + 40];
            HashData[ho + 15] = (float)count;
            return;
        }
    }
}

#define JC_STRIDE 12

void ListOnBody( uint p, uint b, inout bool full )
{
    if ( Bodies[b * B3_STRIDE + BO_TYPE ] != 2.0 || IsAsleep( b ) )
        return;
    uint s;
    InterlockedAdd( BodyColorMask[b], 1u, s );
    if ( s < BODY_LIST_CAP )
        BodyList[b * BODY_LIST_CAP + s] = p;
    else
    {
        full = true;
        InterlockedOr( BpCounters[SGC_LIST_OVERFLOW], 1u );
    }
}

/* per-body contact lists (BODY_LIST_CAP each) for the Jacobi solver and the graph colouring's overflow colour. A pair
   that finds a full list on either body sits the step out (JacobiListed): its contributions would reach only one of its
   bodies, which pumps energy into the pile. The mass split still counts it. */
void BuildBodyList( uint p )
{
    uint co = p * CON_STRIDE;
    Constraints[co + CON_OVF_SKIP] = 0.0;
    if ( (int)Manifolds[p * MANIFOLD_STRIDE + 3] < 1 )
        return;
    bool full = false;
    ListOnBody( p, PairA( p ), full );
    ListOnBody( p, PairB( p ), full );
    if ( full )
        Constraints[co + CON_OVF_SKIP] = 1.0;
}

bool JacobiListed( uint p )
{
    return Constraints[p * CON_STRIDE + CON_OVF_SKIP] == 0.0;
}

void GetSplitBody( uint b, out float mass, out M3 inertia, out float3 v, out float3 w, out bool dynamic )
{
    GetSolverBody( b, mass, inertia, v, w, dynamic );
    if ( dynamic )
    {
        float deg = max( 1.0, (float)BodyColorMask[b] );
        mass *= deg;
        inertia.cx *= deg;
        inertia.cy *= deg;
        inertia.cz *= deg;
    }
}

void PrepareJacobi( uint p )
{
    uint a = PairA( p );
    uint b = PairB( p );
    uint mo = p * MANIFOLD_STRIDE;
    uint co = p * CON_STRIDE;
    uint wo = p * WARM_STRIDE;

    float mA;
    M3 iA;
    float3 vA;
    float3 wA;
    bool dynA;
    GetSplitBody( a, mA, iA, vA, wA, dynA );

    float mB;
    M3 iB;
    float3 vB;
    float3 wB;
    bool dynB;
    GetSplitBody( b, mB, iB, vB, wB, dynB );

    int pointCount = (int)Manifolds[mo + 3];
    float3 normal = float3( Manifolds[mo], Manifolds[mo + 1], Manifolds[mo + 2] );
    float3 tangent1 = B3PerpV( normal );
    float3 tangent2 = cross( tangent1, normal );

    float fA = Bodies[a * B3_STRIDE + BO_FRICTION ];
    float fB = Bodies[b * B3_STRIDE + BO_FRICTION ];
    float rA0 = Bodies[a * B3_STRIDE + BO_RESTITUTION ];
    float rB0 = Bodies[b * B3_STRIDE + BO_RESTITUTION ];

    Constraints[co] = (float)a;
    Constraints[co + 1] = (float)b;
    Constraints[co + 2] = ( dynA && dynB ) ? 0.0 : 1.0;
    Constraints[co + 3] = (float)pointCount;
    StoreV3Raw( co + 4, normal );
    StoreV3Raw( co + 7, tangent1 );
    StoreV3Raw( co + 10, tangent2 );
    Constraints[co + 33] = sqrt( fA * fB );
    Constraints[co + 34] = max( rA0, rB0 );

    M3 sumI = AddM3( iA, iB );
    M3 rollingMass = B3InvertMatrix( sumI );
    Constraints[co + 24] = rollingMass.cx.x;
    Constraints[co + 25] = rollingMass.cx.y;
    Constraints[co + 26] = rollingMass.cx.z;
    Constraints[co + 27] = rollingMass.cy.x;
    Constraints[co + 28] = rollingMass.cy.y;
    Constraints[co + 29] = rollingMass.cy.z;
    Constraints[co + 30] = rollingMass.cz.x;
    Constraints[co + 31] = rollingMass.cz.y;
    Constraints[co + 32] = rollingMass.cz.z;

    float3 pA = LoadV3( a, BO_POS );
    float3 pB = LoadV3( b, BO_POS );

    float invTau = 1.0 / ( 4.0 * 0.005 );
    float3 centerA = float3( 0.0, 0.0, 0.0 );
    float3 centerB = float3( 0.0, 0.0, 0.0 );
    float totalFrictionWeight = 0.0;

    [loop]
    for ( int pt = 0; pt < pointCount; ++pt )
    {
        uint ko = mo + 4 + (uint)pt * 5;
        uint po = co + 41 + (uint)pt * 12;

        float3 anchorA = float3( Manifolds[ko], Manifolds[ko + 1], Manifolds[ko + 2] );
        float s = Manifolds[ko + 3];
        float3 anchorB = anchorA + ( pA - pB );

        StoreV3Raw( po, anchorA );
        StoreV3Raw( po + 3, anchorB );
        Constraints[po + 6] = s - dot( anchorB - anchorA, normal );
        Constraints[po + 9] = WarmImpulses[wo + (uint)pt];
        Constraints[po + 10] = 0.0;

        float3 rnA = cross( anchorA, normal );
        float3 rnB = cross( anchorB, normal );
        float kNormal = mA + mB + dot( rnA, B3MulMV( iA, rnA ) ) + dot( rnB, B3MulMV( iB, rnB ) );
        Constraints[po + 7] = kNormal > 0.0 ? 1.0 / kNormal : 0.0;

        float3 vrA = vA + cross( wA, anchorA );
        float3 vrB = vB + cross( wB, anchorB );
        Constraints[po + 8] = dot( normal, vrB - vrA );

        float weight = clamp( 2.0 - s * invTau, 1e-10, 1.0 );
        centerA = centerA + weight * anchorA;
        centerB = centerB + weight * anchorB;
        totalFrictionWeight += weight;
    }

    float invWeight = 1.0 / totalFrictionWeight;
    centerA = invWeight * centerA;
    centerB = invWeight * centerB;
    StoreV3Raw( co + 13, centerA );
    StoreV3Raw( co + 16, centerB );

    [loop]
    for ( int pt2 = 0; pt2 < pointCount; ++pt2 )
    {
        uint po = co + 41 + (uint)pt2 * 12;
        float3 anchorA = float3( Constraints[po], Constraints[po + 1], Constraints[po + 2] );
        float3 d = anchorA - centerA;
        Constraints[po + 11] = sqrt( dot( d, d ) );
    }

    float3 rtA1 = cross( centerA, tangent1 );
    float3 rtA2 = cross( centerA, tangent2 );
    float3 rtB1 = cross( centerB, tangent1 );
    float3 rtB2 = cross( centerB, tangent2 );

    float kxx = mA + mB + dot( rtA1, B3MulMV( iA, rtA1 ) ) + dot( rtB1, B3MulMV( iB, rtB1 ) );
    float kyy = mA + mB + dot( rtA2, B3MulMV( iA, rtA2 ) ) + dot( rtB2, B3MulMV( iB, rtB2 ) );
    float kxy = dot( rtA1, B3MulMV( iA, rtA2 ) ) + dot( rtB1, B3MulMV( iB, rtB2 ) );

    float det2 = kxx * kyy - kxy * kxy;
    float4 tangentMass = float4( 0.0, 0.0, 0.0, 0.0 );
    if ( abs( det2 ) > 1000.0 * B3_FLT_MIN )
    {
        float invDet = 1.0 / det2;
        tangentMass = float4( invDet * kyy, -invDet * kxy, -invDet * kxy, invDet * kxx );
    }

    Constraints[co + 19] = tangentMass.x;
    Constraints[co + 20] = tangentMass.y;
    Constraints[co + 21] = tangentMass.z;
    Constraints[co + 22] = tangentMass.w;

    float3 warmFriction = float3( WarmImpulses[wo + 4], WarmImpulses[wo + 5], WarmImpulses[wo + 6] );
    Constraints[co + 35] = dot( warmFriction, tangent1 );
    Constraints[co + 36] = dot( warmFriction, tangent2 );

    float kTwist = dot( normal, B3MulMV( sumI, normal ) );
    Constraints[co + 23] = kTwist > 0.0 ? 1.0 / kTwist : 0.0;
    Constraints[co + 37] = WarmImpulses[wo + 7];
    Constraints[co + 38] = WarmImpulses[wo + 8];
    Constraints[co + 39] = WarmImpulses[wo + 9];
    Constraints[co + 40] = WarmImpulses[wo + 10];
}

void EmitContrib( uint p, float3 la, float3 aa, float3 lb, float3 ab )
{
    uint jo = p * JC_STRIDE;
    WarmImpulses[jo] = la.x;
    WarmImpulses[jo + 1] = la.y;
    WarmImpulses[jo + 2] = la.z;
    WarmImpulses[jo + 3] = aa.x;
    WarmImpulses[jo + 4] = aa.y;
    WarmImpulses[jo + 5] = aa.z;
    WarmImpulses[jo + 6] = lb.x;
    WarmImpulses[jo + 7] = lb.y;
    WarmImpulses[jo + 8] = lb.z;
    WarmImpulses[jo + 9] = ab.x;
    WarmImpulses[jo + 10] = ab.y;
    WarmImpulses[jo + 11] = ab.z;
}

void WarmEmitJacobi( uint p )
{
    uint co = p * CON_STRIDE;
    uint a = (uint)Constraints[co];
    uint b = (uint)Constraints[co + 1];

    int pointCount = (int)Constraints[co + 3];
    float3 normal = float3( Constraints[co + 4], Constraints[co + 5], Constraints[co + 6] );
    float3 tangent1 = float3( Constraints[co + 7], Constraints[co + 8], Constraints[co + 9] );
    float3 tangent2 = float3( Constraints[co + 10], Constraints[co + 11], Constraints[co + 12] );

    float3 la = float3( 0.0, 0.0, 0.0 );
    float3 aa = float3( 0.0, 0.0, 0.0 );
    float3 lb = float3( 0.0, 0.0, 0.0 );
    float3 ab = float3( 0.0, 0.0, 0.0 );

    [loop]
    for ( int pt = 0; pt < pointCount; ++pt )
    {
        uint po = co + 41 + (uint)pt * 12;
        float3 rA = float3( Constraints[po], Constraints[po + 1], Constraints[po + 2] );
        float3 rB = float3( Constraints[po + 3], Constraints[po + 4], Constraints[po + 5] );
        float3 impulse = Constraints[po + 9] * normal;
        la -= impulse;
        aa -= cross( rA, impulse );
        lb += impulse;
        ab += cross( rB, impulse );
    }

    {
        float3 rA = float3( Constraints[co + 13], Constraints[co + 14], Constraints[co + 15] );
        float3 rB = float3( Constraints[co + 16], Constraints[co + 17], Constraints[co + 18] );
        float3 impulse = Constraints[co + 35] * tangent1 + Constraints[co + 36] * tangent2;
        la -= impulse;
        aa -= cross( rA, impulse );
        lb += impulse;
        ab += cross( rB, impulse );
    }

    {
        float3 impulse = Constraints[co + 37] * normal;
        aa -= impulse;
        ab += impulse;
    }

    {
        float3 impulse = float3( Constraints[co + 38], Constraints[co + 39], Constraints[co + 40] );
        aa -= impulse;
        ab += impulse;
    }

    EmitContrib( p, la, aa, lb, ab );
}

void SolveJacobi( uint p, bool useBias )
{
    uint co = p * CON_STRIDE;
    uint a = (uint)Constraints[co];
    uint b = (uint)Constraints[co + 1];

    float mA;
    M3 iA;
    float3 vA;
    float3 wA;
    bool dynA;
    GetSplitBody( a, mA, iA, vA, wA, dynA );

    float mB;
    M3 iB;
    float3 vB;
    float3 wB;
    bool dynB;
    GetSplitBody( b, mB, iB, vB, wB, dynB );

    float4 dqA = IsMoving( a ) ? LoadQ( a, BO_DROT ) : float4( 0.0, 0.0, 0.0, 1.0 );
    float4 dqB = IsMoving( b ) ? LoadQ( b, BO_DROT ) : float4( 0.0, 0.0, 0.0, 1.0 );
    float3 dpA = IsMoving( a ) ? LoadV3( a, BO_DPOS ) : float3( 0.0, 0.0, 0.0 );
    float3 dpB = IsMoving( b ) ? LoadV3( b, BO_DPOS ) : float3( 0.0, 0.0, 0.0 );
    float3 dp = dpB - dpA;

    float3 soft = Constraints[co + 2] != 0.0 ? StaticSoft : ContactSoft;
    float friction = Constraints[co + 33];

    int pointCount = (int)Constraints[co + 3];
    float3 normal = float3( Constraints[co + 4], Constraints[co + 5], Constraints[co + 6] );

    float3 la = float3( 0.0, 0.0, 0.0 );
    float3 aa = float3( 0.0, 0.0, 0.0 );
    float3 lb = float3( 0.0, 0.0, 0.0 );
    float3 ab = float3( 0.0, 0.0, 0.0 );

    float totalNormalImpulse = 0.0;
    float totalTwistLimit = 0.0;

    [loop]
    for ( int pt = 0; pt < pointCount; ++pt )
    {
        uint po = co + 41 + (uint)pt * 12;
        float3 rA = float3( Constraints[po], Constraints[po + 1], Constraints[po + 2] );
        float3 rB = float3( Constraints[po + 3], Constraints[po + 4], Constraints[po + 5] );

        float3 ds = dp + ( B3RotateVector( dqB, rB ) - B3RotateVector( dqA, rA ) );
        float s = dot( ds, normal ) + Constraints[po + 6];

        float velocityBias = 0.0;
        float massScale = 1.0;
        float impulseScale = 0.0;
        if ( s > 0.0 )
        {
            velocityBias = s * InvH;
        }
        else if ( useBias )
        {
            velocityBias = max( soft.y * soft.x * s, -ContactSpeed );
            massScale = soft.y;
            impulseScale = soft.z;
        }

        float3 vrA = vA + cross( wA, rA );
        float3 vrB = vB + cross( wB, rB );
        float vn = dot( vrB - vrA, normal );

        float normalImpulse = Constraints[po + 9];
        float deltaImpulse = -Constraints[po + 7] * ( massScale * vn + velocityBias ) - impulseScale * normalImpulse;

        float newImpulse = max( normalImpulse + deltaImpulse, 0.0 );
        deltaImpulse = newImpulse - normalImpulse;
        Constraints[po + 9] = newImpulse;
        Constraints[po + 10] += newImpulse;

        totalNormalImpulse += newImpulse;
        totalTwistLimit += Constraints[po + 11] * newImpulse;

        float3 P = deltaImpulse * normal;
        vA = vA - mA * P;
        wA = wA - B3MulMV( iA, cross( rA, P ) );
        vB = vB + mB * P;
        wB = wB + B3MulMV( iB, cross( rB, P ) );
        la -= P;
        aa -= cross( rA, P );
        lb += P;
        ab += cross( rB, P );
    }

    if ( !useBias )
    {
        {
            float twistSpeed = dot( normal, wB - wA );
            float maxImpulse = friction * totalTwistLimit;
            float deltaImpulse = -Constraints[co + 23] * twistSpeed;
            float oldImpulse = Constraints[co + 37];
            float newTwist = clamp( oldImpulse + deltaImpulse, -maxImpulse, maxImpulse );
            Constraints[co + 37] = newTwist;
            deltaImpulse = newTwist - oldImpulse;

            wA = wA - B3MulMV( iA, deltaImpulse * normal );
            wB = wB + B3MulMV( iB, deltaImpulse * normal );
            aa -= deltaImpulse * normal;
            ab += deltaImpulse * normal;
        }

        {
            float3 tangent1 = float3( Constraints[co + 7], Constraints[co + 8], Constraints[co + 9] );
            float3 tangent2 = float3( Constraints[co + 10], Constraints[co + 11], Constraints[co + 12] );

            float3 rA = float3( Constraints[co + 13], Constraints[co + 14], Constraints[co + 15] );
            float3 rB = float3( Constraints[co + 16], Constraints[co + 17], Constraints[co + 18] );

            float3 vrA = vA + cross( wA, rA );
            float3 vrB = vB + cross( wB, rB );
            float3 vr = vrB - vrA;
            float2 vt = float2( dot( vr, tangent1 ), dot( vr, tangent2 ) );

            float2 tm = float2(
                Constraints[co + 19] * vt.x + Constraints[co + 21] * vt.y,
                Constraints[co + 20] * vt.x + Constraints[co + 22] * vt.y );
            float2 deltaImpulse = float2( -tm.x, -tm.y );
            float2 oldFriction = float2( Constraints[co + 35], Constraints[co + 36] );
            float2 newImpulse = oldFriction + deltaImpulse;

            float maxImpulse = friction * totalNormalImpulse;

            float lengthSquared = dot( newImpulse, newImpulse );
            if ( lengthSquared > maxImpulse * maxImpulse )
            {
                float scale = maxImpulse / sqrt( lengthSquared );
                newImpulse.x *= scale;
                newImpulse.y *= scale;
            }

            deltaImpulse = newImpulse - oldFriction;
            Constraints[co + 35] = newImpulse.x;
            Constraints[co + 36] = newImpulse.y;

            float3 P = float3(
                deltaImpulse.x * tangent1.x + deltaImpulse.y * tangent2.x,
                deltaImpulse.x * tangent1.y + deltaImpulse.y * tangent2.y,
                deltaImpulse.x * tangent1.z + deltaImpulse.y * tangent2.z );
            vA = vA - mA * P;
            wA = wA - B3MulMV( iA, cross( rA, P ) );
            vB = vB + mB * P;
            wB = wB + B3MulMV( iB, cross( rB, P ) );
            la -= P;
            aa -= cross( rA, P );
            lb += P;
            ab += cross( rB, P );
        }
    }

    EmitContrib( p, la, aa, lb, ab );
}

void RestitutionJacobi( uint p )
{
    uint co = p * CON_STRIDE;
    float restitution = Constraints[co + 34];

    float3 la = float3( 0.0, 0.0, 0.0 );
    float3 aa = float3( 0.0, 0.0, 0.0 );
    float3 lb = float3( 0.0, 0.0, 0.0 );
    float3 ab = float3( 0.0, 0.0, 0.0 );

    if ( restitution == 0.0 )
    {
        EmitContrib( p, la, aa, lb, ab );
        return;
    }

    uint a = (uint)Constraints[co];
    uint b = (uint)Constraints[co + 1];

    float mA;
    M3 iA;
    float3 vA;
    float3 wA;
    bool dynA;
    GetSplitBody( a, mA, iA, vA, wA, dynA );

    float mB;
    M3 iB;
    float3 vB;
    float3 wB;
    bool dynB;
    GetSplitBody( b, mB, iB, vB, wB, dynB );

    int pointCount = (int)Constraints[co + 3];
    float3 normal = float3( Constraints[co + 4], Constraints[co + 5], Constraints[co + 6] );

    [loop]
    for ( int pt = 0; pt < pointCount; ++pt )
    {
        uint po = co + 41 + (uint)pt * 12;

        if ( Constraints[po + 8] > -RestitutionThreshold || Constraints[po + 10] == 0.0 )
            continue;

        float3 rA = float3( Constraints[po], Constraints[po + 1], Constraints[po + 2] );
        float3 rB = float3( Constraints[po + 3], Constraints[po + 4], Constraints[po + 5] );

        float3 vrB = vB + cross( wB, rB );
        float3 vrA = vA + cross( wA, rA );
        float vn = dot( vrB - vrA, normal );

        float normalImpulse = Constraints[po + 9];
        float impulse = -Constraints[po + 7] * ( vn + restitution * Constraints[po + 8] );

        float newImpulse = max( normalImpulse + impulse, 0.0 );
        impulse = newImpulse - normalImpulse;
        Constraints[po + 9] = newImpulse;
        Constraints[po + 10] += impulse;

        float3 P = impulse * normal;
        vA = vA - mA * P;
        wA = wA - B3MulMV( iA, cross( rA, P ) );
        vB = vB + mB * P;
        wB = wB + B3MulMV( iB, cross( rB, P ) );
        la -= P;
        aa -= cross( rA, P );
        lb += P;
        ab += cross( rB, P );
    }

    EmitContrib( p, la, aa, lb, ab );
}

void ApplyContrib( uint b )
{
    if ( Bodies[b * B3_STRIDE + BO_TYPE ] != 2.0 )
        return;

    uint deg = min( BodyColorMask[b], (uint)BODY_LIST_CAP );
    if ( deg == 0u )
        return;

    float mass = Bodies[b * B3_STRIDE + BO_INVMASS ];
    M3 iW = LoadInvIW( b );
    float3 v = LoadV3( b, BO_VEL );
    float3 w = LoadV3( b, BO_ANGVEL );

    [loop]
    for ( uint k = 0; k < deg; ++k )
    {
        uint c = BodyList[b * BODY_LIST_CAP + k];
        uint jo = c * JC_STRIDE;
        bool isA = PairA( c ) == b;
        float3 lin = isA
            ? float3( WarmImpulses[jo], WarmImpulses[jo + 1], WarmImpulses[jo + 2] )
            : float3( WarmImpulses[jo + 6], WarmImpulses[jo + 7], WarmImpulses[jo + 8] );
        float3 ang = isA
            ? float3( WarmImpulses[jo + 3], WarmImpulses[jo + 4], WarmImpulses[jo + 5] )
            : float3( WarmImpulses[jo + 9], WarmImpulses[jo + 10], WarmImpulses[jo + 11] );

        v += mass * lin;
        w += B3MulMV( iW, ang );
    }

    StoreV3( b, BO_VEL , v );
    StoreV3( b, BO_ANGVEL , w );
}



#endif
