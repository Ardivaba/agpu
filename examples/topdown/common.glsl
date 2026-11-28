// The world and the game state, shared by the gameplay pass (collision) and the Image pass (drawing).
// Units are tiles; +x is right, +y is up on the screen.

// sg_state layout (32-bit words)
#define S_INIT     0    // 1 once the player was placed
#define S_POS      2    // vec2: the player
#define S_PREV     4    // vec2: the player one tick ago (the Image pass blends the two by iTickAlpha)
#define S_VEL      6    // vec2: tiles per second
#define S_FACE     8    // vec2: unit vector the player looks along
#define S_WALK     10   // float: distance walked, drives the step animation
#define S_CAM      12   // vec2: the camera (follows the player)
#define S_CAM_PREV 14   // vec2: the camera one tick ago

const float PLAYER_RADIUS = 0.28;
const float WALK_SPEED = 4.5;
const float RUN_SPEED = 7.5;
const float WATER_LEVEL = 0.40;   // heightAt below this is water
const float SAND_LEVEL = 0.44;    // ... and below this is beach

float hash12( vec2 p )
{
    vec3 q = fract( vec3( p.xyx ) * 0.1031 );
    q += dot( q, q.yzx + 33.33 );
    return fract( ( q.x + q.y ) * q.z );
}

vec2 hash22( vec2 p )
{
    vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
    q += dot( q, q.yzx + 33.33 );
    return fract( ( q.xx + q.yz ) * q.zy );
}

float valueNoise( vec2 p )
{
    vec2 i = floor( p ), f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( hash12( i ), hash12( i + vec2( 1.0, 0.0 ) ), f.x ),
                mix( hash12( i + vec2( 0.0, 1.0 ) ), hash12( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}

// Terrain height, 0..1: lakes and coast below WATER_LEVEL. The start is always dry land.
float heightAt( vec2 p )
{
    float h = 0.55 * valueNoise( p * 0.045 + 11.0 ) + 0.30 * valueNoise( p * 0.11 + 3.7 ) + 0.15 * valueNoise( p * 0.27 );
    return mix( h, 0.62, smoothstep( 9.0, 4.0, length( p ) ) );
}

bool isWater( vec2 p ) { return heightAt( p ) < WATER_LEVEL; }

#define OBJECT_NONE 0.0
#define OBJECT_TREE 1.0
#define OBJECT_ROCK 2.0

// What stands on a tile: xy = its centre, z = its collision radius, w = OBJECT_*. Trees gather into forests.
vec4 tileObject( vec2 tile )
{
    vec2 centre = tile + 0.5 + ( hash22( tile ) - 0.5 ) * 0.5;
    if ( length( centre ) < 5.0 || heightAt( centre ) < SAND_LEVEL + 0.02 ) return vec4( 0.0 );
    float roll = hash12( tile + 17.3 );
    float forest = smoothstep( 0.45, 0.72, valueNoise( tile * 0.11 + 40.0 ) );
    if ( roll < mix( 0.02, 0.22, forest ) ) return vec4( centre, 0.26, OBJECT_TREE );
    if ( roll > 0.985 ) return vec4( centre, 0.34, OBJECT_ROCK );
    return vec4( 0.0 );
}

// The player stands in water when any point of the feet circle does.
bool inWater( vec2 p )
{
    if ( isWater( p ) ) return true;
    for ( int i = 0; i < 8; i++ )
    {
        float a = float( i ) * 0.7853982;
        if ( isWater( p + PLAYER_RADIUS * 0.8 * vec2( cos( a ), sin( a ) ) ) ) return true;
    }
    return false;
}
