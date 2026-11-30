void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    float x = float( sgStateI( 1 ) & 255 ) / 255.0, y = float( sgStateI( 2 ) & 255 ) / 255.0;
    fragColor = vec4( x, y, sgNetResimulating() ? 1.0 : 0.0, 1.0 );
}
