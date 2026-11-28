// The game: one compute thread at the fixed tick rate owns the player in sg_state.
void mainCompute( uvec3 id )
{
    if ( sgStateI( S_INIT ) == 0 )
    {
        sgSetV2( S_POS, vec2( 0.0 ) );
        sgSetV2( S_PREV, vec2( 0.0 ) );
        sgSetV2( S_VEL, vec2( 0.0 ) );
        sgSetV2( S_FACE, vec2( 0.0, -1.0 ) );
        sgSetF( S_WALK, 0.0 );
        sgSetV2( S_CAM, vec2( 0.0 ) );
        sgSetV2( S_CAM_PREV, vec2( 0.0 ) );
        sgSetI( S_INIT, 1 );
    }

    float dt = iTickDelta;
    vec2 pos = sgStateV2( S_POS );
    vec2 vel = sgStateV2( S_VEL );
    vec2 cam = sgStateV2( S_CAM );
    sgSetV2( S_PREV, pos );
    sgSetV2( S_CAM_PREV, cam );

    // WASD or the arrow keys; Shift runs
    vec2 dir = vec2( max( sgKey( 68 ), sgKey( SG_KEY_RIGHT ) ) - max( sgKey( 65 ), sgKey( SG_KEY_LEFT ) ),
                     max( sgKey( 87 ), sgKey( SG_KEY_UP ) ) - max( sgKey( 83 ), sgKey( SG_KEY_DOWN ) ) );
    if ( dot( dir, dir ) > 0.0 ) dir = normalize( dir );
    float speed = sgKeyDown( SG_KEY_SHIFT ) ? RUN_SPEED : WALK_SPEED;
    vel = mix( dir * speed, vel, exp( -14.0 * dt ) );

    // water stops the player one axis at a time, so walking into a shore slides along it
    vec2 next = pos;
    if ( !inWater( vec2( pos.x + vel.x * dt, pos.y ) ) ) next.x += vel.x * dt; else vel.x = 0.0;
    if ( !inWater( vec2( next.x, pos.y + vel.y * dt ) ) ) next.y += vel.y * dt; else vel.y = 0.0;

    // trees and rocks are circles that push the player out, so the player slides around them
    for ( int pass = 0; pass < 2; pass++ )
    {
        vec2 tile = floor( next );
        for ( int y = -1; y <= 1; y++ )
        for ( int x = -1; x <= 1; x++ )
        {
            vec4 o = tileObject( tile + vec2( x, y ) );
            if ( o.w == OBJECT_NONE ) continue;
            vec2 d = next - o.xy;
            float reach = o.z + PLAYER_RADIUS, l = length( d );
            if ( l < reach ) next = o.xy + ( l > 1e-4 ? d / l : vec2( 0.0, 1.0 ) ) * reach;
        }
    }
    if ( inWater( next ) ) next = pos;   // pushed off the shore: stay

    float moved = length( next - pos );
    if ( dot( dir, dir ) > 0.0 ) sgSetV2( S_FACE, normalize( mix( sgStateV2( S_FACE ), dir, 0.35 ) + dir * 1e-3 ) );
    sgSetF( S_WALK, sgStateF( S_WALK ) + moved );
    sgSetV2( S_POS, next );
    sgSetV2( S_VEL, vel );

    // the camera trails the player and looks a little ahead
    sgSetV2( S_CAM, mix( next + vel * 0.22, cam, exp( -5.0 * dt ) ) );
}
