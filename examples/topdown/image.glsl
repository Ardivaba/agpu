#include "sgpu_text.glsl"

const float TILES_TALL = 13.0;   // how many tiles fit the height of the view

float disc( vec2 p, vec2 centre, float radius, float px ) { return smoothstep( radius + px, radius - px, length( p - centre ) ); }

vec3 ground( vec2 p, float px )
{
    float h = heightAt( p );
    vec2 tile = floor( p );

    // grass: broad patches, a faint tile grid to read motion by, tufts and a few flowers
    vec3 grass = mix( vec3( 0.20, 0.44, 0.16 ), vec3( 0.33, 0.57, 0.20 ), valueNoise( p * 0.35 ) );
    grass *= 0.94 + 0.06 * hash12( tile );
    vec2 cell = floor( p * 4.0 );
    vec2 inCell = fract( p * 4.0 ) - 0.5 - ( hash22( cell ) - 0.5 ) * 0.6;
    float pick = hash12( cell + 5.1 );
    if ( pick > 0.72 ) grass = mix( grass, grass * 0.78, smoothstep( 0.16, 0.06, length( inCell * vec2( 1.0, 0.55 ) ) ) );
    if ( pick < 0.022 )
    {
        vec3 petal = pick < 0.008 ? vec3( 0.96, 0.86, 0.30 ) : pick < 0.015 ? vec3( 0.95, 0.95, 0.97 ) : vec3( 0.90, 0.42, 0.52 );
        grass = mix( grass, petal, smoothstep( 0.20, 0.12, length( inCell ) ) );
    }

    vec3 sand = mix( vec3( 0.80, 0.72, 0.50 ), vec3( 0.87, 0.80, 0.58 ), valueNoise( p * 2.3 ) );
    float edge = ( valueNoise( p * 3.0 ) - 0.5 ) * 0.012;
    vec3 col = mix( sand, grass, smoothstep( SAND_LEVEL - 0.004, SAND_LEVEL + 0.004, h + edge ) );

    // water: darker with depth, slow ripples, foam breathing on the shore
    float depth = clamp( ( WATER_LEVEL - h ) / 0.12, 0.0, 1.0 );
    vec3 water = mix( vec3( 0.25, 0.62, 0.72 ), vec3( 0.07, 0.27, 0.50 ), depth );
    float ripple = valueNoise( p * 1.6 + vec2( iTime * 0.35, iTime * 0.22 ) ) * valueNoise( p * 2.7 - vec2( iTime * 0.28, 0.0 ) );
    water += 0.10 * smoothstep( 0.28, 0.55, ripple );
    float foam = smoothstep( 0.022, 0.0, abs( WATER_LEVEL - h - 0.012 - 0.008 * sin( iTime * 1.6 + p.x * 0.8 + p.y * 0.6 ) ) );
    water = mix( water, vec3( 0.93, 0.97, 0.98 ), 0.75 * foam * step( h, WATER_LEVEL ) );
    return mix( water, col, smoothstep( WATER_LEVEL - px * 0.02, WATER_LEVEL + px * 0.02, h ) );
}

void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    float ppt = iResolution.y / TILES_TALL;   // pixels per tile
    float px = 1.0 / ppt;
    vec2 cam = mix( sgStateV2( S_CAM_PREV ), sgStateV2( S_CAM ), iTickAlpha );
    vec2 player = mix( sgStateV2( S_PREV ), sgStateV2( S_POS ), iTickAlpha );
    vec2 face = sgStateV2( S_FACE );
    float walk = sgStateF( S_WALK );
    float moving = clamp( length( sgStateV2( S_VEL ) ) / WALK_SPEED, 0.0, 1.0 );

    vec2 p = cam + ( fragCoord - 0.5 * iResolution.xy ) * px;
    vec3 col = ground( p, px );
    vec2 tile = floor( p );
    const vec2 SHADOW = vec2( 0.16, -0.14 );

    // shadows and what lies on the ground: trunks and rocks
    for ( int y = -1; y <= 1; y++ )
    for ( int x = -1; x <= 1; x++ )
    {
        vec4 o = tileObject( tile + vec2( x, y ) );
        if ( o.w == OBJECT_NONE ) continue;
        if ( o.w == OBJECT_TREE )
        {
            col = mix( col, col * 0.62, disc( p, o.xy + SHADOW * 2.2, 0.66, 0.10 ) );
            col = mix( col, vec3( 0.34, 0.23, 0.14 ), disc( p, o.xy, 0.17, px ) );
        }
        else
        {
            float size = o.z * ( 0.9 + 0.2 * hash12( o.xy ) );
            col = mix( col, col * 0.62, disc( p, o.xy + SHADOW, size, 0.05 ) );
            vec2 d = ( p - o.xy ) / size;
            float lump = length( d ) + 0.10 * valueNoise( d * 2.5 + o.xy );
            vec3 rock = mix( vec3( 0.62, 0.62, 0.60 ), vec3( 0.36, 0.37, 0.40 ), smoothstep( -0.6, 0.9, dot( d, vec2( 0.7, -0.7 ) ) + lump * 0.4 ) );
            col = mix( col, rock, smoothstep( 1.0 + px / size, 1.0 - px / size, lump ) );
        }
    }

    // the player: shadow, two feet stepping, shoulders across the facing direction, the head
    vec2 side = vec2( -face.y, face.x );
    vec2 q = p - player;
    vec2 local = vec2( dot( q, side ), dot( q, face ) );
    col = mix( col, col * 0.60, disc( p, player + SHADOW * 0.7, 0.30, 0.06 ) );
    float swing = sin( walk * 5.5 ) * 0.17 * moving;
    col = mix( col, vec3( 0.20, 0.15, 0.12 ), disc( local, vec2( -0.12, swing ), 0.085, px ) );
    col = mix( col, vec3( 0.20, 0.15, 0.12 ), disc( local, vec2( 0.12, -swing ), 0.085, px ) );
    float body = length( local / vec2( 0.30, 0.19 ) );
    vec3 tunic = mix( vec3( 0.86, 0.26, 0.20 ), vec3( 0.62, 0.14, 0.14 ), smoothstep( 0.2, 1.0, body ) );
    col = mix( col, tunic, smoothstep( 1.0 + px * 4.0, 1.0 - px * 4.0, body ) );
    col = mix( col, vec3( 0.93, 0.76, 0.60 ), disc( local, vec2( -0.25, 0.06 - swing * 0.6 ), 0.065, px ) );   // hands
    col = mix( col, vec3( 0.93, 0.76, 0.60 ), disc( local, vec2( 0.25, 0.06 + swing * 0.6 ), 0.065, px ) );
    col = mix( col, vec3( 0.93, 0.76, 0.60 ), disc( local, vec2( 0.0, 0.03 ), 0.155, px ) );                   // face
    col = mix( col, vec3( 0.30, 0.19, 0.10 ), disc( local, vec2( 0.0, -0.025 ), 0.150, px ) );                  // hair

    // canopies go over the player, and thin out where the player stands under them
    for ( int y = -1; y <= 1; y++ )
    for ( int x = -1; x <= 1; x++ )
    {
        vec4 o = tileObject( tile + vec2( x, y ) );
        if ( o.w != OBJECT_TREE ) continue;
        vec2 d = p - o.xy;
        float radius = 0.56 + 0.14 * hash12( o.xy + 2.0 );
        float lumpy = radius * ( 1.0 + 0.07 * sin( atan( d.y, d.x ) * 7.0 + hash12( o.xy ) * 6.28 ) );
        float r = length( d ) / lumpy;
        vec3 leaf = mix( vec3( 0.13, 0.40, 0.15 ), vec3( 0.20, 0.50, 0.17 ), hash12( o.xy + 9.0 ) );
        leaf *= 1.22 - 0.50 * smoothstep( -0.9, 0.9, dot( d / lumpy, vec2( 0.7, -0.7 ) ) );   // lit from the top left
        leaf *= 0.90 + 0.20 * valueNoise( p * 5.0 + o.xy );
        float seeThrough = mix( 0.30, 1.0, smoothstep( 0.45, 1.05, distance( player, o.xy ) ) );
        col = mix( col, leaf, seeThrough * smoothstep( 1.0 + px * 2.0, 1.0 - px * 2.0, r ) );
    }

    col *= 1.0 - 0.22 * dot( fragCoord / iResolution.xy - 0.5, fragCoord / iResolution.xy - 0.5 ) * 2.0;

    // "WASD" + the player's tile, bottom left
    float text = 0.0, shadow = 0.0, size = max( 1.0, floor( iResolution.y / 360.0 ) );
    const int label[] = int[]( 87, 65, 83, 68 );
    vec2 at = vec2( 12.0, 12.0 ) * size;
    SG_PRINT( text, fragCoord, at, size, label );
    SG_PRINT( shadow, fragCoord, at + SG_SHADOW_OFFSET( size ), size, label );
    ivec2 where = ivec2( floor( sgStateV2( S_POS ) ) );
    text = max( text, sgPrintInt( fragCoord, at + vec2( 48.0, 0.0 ) * size, size, where.x, 1 ) );
    text = max( text, sgPrintInt( fragCoord, at + vec2( 96.0, 0.0 ) * size, size, where.y, 1 ) );
    col = mix( col, vec3( 0.0 ), 0.6 * shadow );
    col = mix( col, vec3( 1.0 ), text );

    fragColor = vec4( pow( clamp( col, 0.0, 1.0 ), vec3( 1.0 / 1.12 ) ), 1.0 );
}
