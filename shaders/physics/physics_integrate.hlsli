/*
 * physics_integrate.hlsli — velocity integration (Pade damping, implicit gyroscopic Newton-Raphson step),
 * position integration with speed clamps, end-of-step finalize. Box3D solver.c by Erin Catto, MIT License
 * (see LICENSE-Box3D.txt); ported from the s&box GPU Box3D solver.
 */
#ifndef SGPU_PHYSICS_INTEGRATE_HLSLI
#define SGPU_PHYSICS_INTEGRATE_HLSLI

#include "physics_common.hlsli"

void IntegrateVelocities( uint b )
{
    float3 v = LoadV3( b, BO_VEL );
    float3 w = LoadV3( b, BO_ANGVEL );

    float invMass = Bodies[b * B3_STRIDE + BO_INVMASS ];
    float gravityScaleRaw = Bodies[b * B3_STRIDE + BO_GRAVSCALE ];
    float linDampCoef = Bodies[b * B3_STRIDE + BO_LINDAMP ];
    float angDampCoef = Bodies[b * B3_STRIDE + BO_ANGDAMP ];

    float linearDamping = 1.0 / ( 1.0 + H * linDampCoef );
    float angularDamping = 1.0 / ( 1.0 + H * angDampCoef );
    float gravityScale = invMass > 0.0 ? gravityScaleRaw : 0.0;

    float3 force = LoadV3( b, BO_FORCE );
    float3 torque = LoadV3( b, BO_TORQUE );
    M3 invInertiaWorld = LoadInvIW( b );

    float3 linearVelocityDelta = ( H * invMass ) * force + ( H * gravityScale ) * Gravity;
    v = linearVelocityDelta + linearDamping * v;

    float3 angularVelocityDelta = H * B3MulMV( invInertiaWorld, torque );
    w = angularVelocityDelta + angularDamping * w;

    float4 q0 = LoadQ( b, BO_ROT );
    float4 q = B3MulQuat( LoadQ( b, BO_DROT ), q0 );

    M3 inertiaLocal = B3InvertMatrix( LoadInvILocal( b ) );

    float3 omega1 = B3InvRotateVector( q, w );
    float3 omega2 = omega1;

    float i00 = inertiaLocal.cx.x;
    float i01 = inertiaLocal.cy.x;
    float i02 = inertiaLocal.cz.x;
    float i11 = inertiaLocal.cy.y;
    float i12 = inertiaLocal.cz.y;
    float i22 = inertiaLocal.cz.z;

    [loop]
    for ( int gyroIteration = 0; gyroIteration < 1; ++gyroIteration )
    {
        float w1 = omega2.x;
        float w2 = omega2.y;
        float w3 = omega2.z;

        float Iw1 = i00 * w1 + i01 * w2 + i02 * w3;
        float Iw2 = i01 * w1 + i11 * w2 + i12 * w3;
        float Iw3 = i02 * w1 + i12 * w2 + i22 * w3;

        float3 dw = omega2 - omega1;
        float3 bres = float3(
            i00 * dw.x + i01 * dw.y + i02 * dw.z + H * ( w2 * Iw3 - w3 * Iw2 ),
            i01 * dw.x + i11 * dw.y + i12 * dw.z + H * ( w3 * Iw1 - w1 * Iw3 ),
            i02 * dw.x + i12 * dw.y + i22 * dw.z + H * ( w1 * Iw2 - w2 * Iw1 ) );

        M3 J;
        J.cx = float3( i00 + H * ( w2 * i02 - w3 * i01 ), i01 + H * ( w3 * i00 - w1 * i02 - Iw3 ),
            i02 + H * ( w1 * i01 - w2 * i00 + Iw2 ) );
        J.cy = float3( i01 + H * ( w2 * i12 - w3 * i11 + Iw3 ), i11 + H * ( w3 * i01 - w1 * i12 ),
            i12 + H * ( w1 * i11 - w2 * i01 - Iw1 ) );
        J.cz = float3( i02 + H * ( w2 * i22 - w3 * i12 - Iw2 ), i12 + H * ( w3 * i02 - w1 * i22 + Iw1 ),
            i22 + H * ( w1 * i12 - w2 * i02 ) );

        omega2 = omega2 - B3Solve3( J, bres );
    }

    w = B3RotateVector( q, omega2 );

    StoreV3( b, BO_VEL , v );
    StoreV3( b, BO_ANGVEL , w );
}

void IntegratePositions( uint b )
{
    float3 v = LoadV3( b, BO_VEL );
    float3 w = LoadV3( b, BO_ANGVEL );

    float maxLinearSpeedSquared = MaxLinearSpeed * MaxLinearSpeed;
    float maxAngularSpeedSquared = MaxAngularSpeed * MaxAngularSpeed;

    if ( dot( v, v ) > maxLinearSpeedSquared )
    {
        float ratio = MaxLinearSpeed / sqrt( dot( v, v ) );
        v = ratio * v;
    }

    if ( ( BodyU( b, BO_GROUP ) & SGP_GROUP_RAGDOLL ) != 0u )
        maxAngularSpeedSquared = min( maxAngularSpeedSquared, RG_MAX_ANGULAR * RG_MAX_ANGULAR );

    if ( dot( w, w ) > maxAngularSpeedSquared )
    {
        float ratio = sqrt( maxAngularSpeedSquared / dot( w, w ) );
        w = ratio * w;
    }

    StoreV3( b, BO_VEL , v );
    StoreV3( b, BO_ANGVEL , w );
    StoreV3( b, BO_DPOS , LoadV3( b, BO_DPOS ) + H * v );
    StoreQ( b, BO_DROT , B3IntegrateRotation( LoadQ( b, BO_DROT ), H * w ) );
}


/* cheap axis locks: zero the locked velocity components (impulses still see free axes; positions never move) */
void ApplyLocks( uint b )
{
    uint f = BodyU( b, BO_FLAGS );
    if ( ( f & ( SGP_BODY_LOCK_LX | SGP_BODY_LOCK_LY | SGP_BODY_LOCK_LZ | SGP_BODY_LOCK_AX | SGP_BODY_LOCK_AY | SGP_BODY_LOCK_AZ ) ) == 0u )
        return;
    float3 v = LoadV3( b, BO_VEL );
    float3 w = LoadV3( b, BO_ANGVEL );
    if ( f & SGP_BODY_LOCK_LX ) v.x = 0.0;
    if ( f & SGP_BODY_LOCK_LY ) v.y = 0.0;
    if ( f & SGP_BODY_LOCK_LZ ) v.z = 0.0;
    if ( f & SGP_BODY_LOCK_AX ) w.x = 0.0;
    if ( f & SGP_BODY_LOCK_AY ) w.y = 0.0;
    if ( f & SGP_BODY_LOCK_AZ ) w.z = 0.0;
    StoreV3( b, BO_VEL, v );
    StoreV3( b, BO_ANGVEL, w );
}

/* kinematic bodies move with their velocity, unclamped */
void IntegrateKinematic( uint b )
{
    float3 v = LoadV3( b, BO_VEL );
    float3 w = LoadV3( b, BO_ANGVEL );
    StoreV3( b, BO_DPOS, LoadV3( b, BO_DPOS ) + H * v );
    StoreQ( b, BO_DROT, B3IntegrateRotation( LoadQ( b, BO_DROT ), H * w ) );
}

/* applies the accumulated substep deltas (the source also kept a separate body origin; shapes are centred on the
   centre of mass here, so they are the same point) */
void FinalizeBody( uint b )
{
    float3 center = LoadV3( b, BO_POS );
    float4 q = LoadQ( b, BO_ROT );
    float3 deltaPos = LoadV3( b, BO_DPOS );
    float4 deltaRot = LoadQ( b, BO_DROT );

    center = center + deltaPos;
    q = B3NormalizeQuat( B3MulQuat( deltaRot, q ) );

    StoreV3( b, BO_POS, center );
    StoreQ( b, BO_ROT, q );
    StoreV3( b, BO_DPOS, float3( 0.0, 0.0, 0.0 ) );
    StoreQ( b, BO_DROT, float4( 0.0, 0.0, 0.0, 1.0 ) );
    StoreV3( b, BO_FORCE, float3( 0.0, 0.0, 0.0 ) );
    StoreV3( b, BO_TORQUE, float3( 0.0, 0.0, 0.0 ) );

    if ( IsDynamic( b ) )
    {
        /* the ragdoll spin cap again after the relax iterations (they run after IntegratePositions) */
        if ( ( BodyU( b, BO_GROUP ) & SGP_GROUP_RAGDOLL ) != 0u )
        {
            float3 w = LoadV3( b, BO_ANGVEL );
            float ww = dot( w, w );
            if ( ww > RG_MAX_ANGULAR * RG_MAX_ANGULAR )
                StoreV3( b, BO_ANGVEL, w * ( RG_MAX_ANGULAR / sqrt( ww ) ) );
        }
        M3 rotationMatrix = B3MakeMatrixFromQuat( q );
        StoreInvIW( b, B3MulMM( B3MulMM( rotationMatrix, LoadInvILocal( b ) ), B3Transpose( rotationMatrix ) ) );
    }
}

#endif
