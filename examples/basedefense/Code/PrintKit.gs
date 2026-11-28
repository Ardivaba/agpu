using static Sandbox.Gpu.Glsl;

/// <summary>
/// The interface's printed pieces, inked once into one image (GameHud does it) and shown by every screen: At( piece ) is
/// a piece's part of it, for an img's uv. They are white with a navy outline and take a tint.
/// </summary>
public static class PrintKit
{
	public const int W = 2560, H = 2048, Texels = W * H;
	public const int Plate = 0, Button = 1, Slashes = 2, Corner = 3, Band = 4, Row = 5, Node = 6, Frame = 7, Mark = 8, Chip = 9, Art = 10, Rank = 11, Panel = 12, Lane = 13, Sheet = 14;
	public const float PlateWide = 480f / 460f, PlateTall = 128f / 116f, ButtonWide = 320f / 300f, ButtonTall = 88f / 74f;
	static readonly float[] Box = { 0f, 0f, 960f, 256f, 0f, 256f, 640f, 176f, 640f, 256f, 240f, 128f, 0f, 448f, 512f, 512f, 512f, 448f, 1024f, 256f,
		0f, 1024f, 1412f, 316f, 960f, 0f, 256f, 256f, 1216f, 0f, 256f, 256f, 1472f, 0f, 184f, 176f, 1656f, 0f, 192f, 144f, 0f, 1340f, 1144f, 540f, 1420f, 1024f, 300f, 840f, 1730f, 1024f, 620f, 840f, 512f, 704f, 744f, 148f, 1280f, 704f, 192f, 192f };

	public static Vector4 At( int piece ) => new Vector4( (Box[piece * 4] + 0.5f) / W, (Box[piece * 4 + 1] + 0.5f) / H,
		(Box[piece * 4] + Box[piece * 4 + 2] - 0.5f) / W, (Box[piece * 4 + 1] + Box[piece * 4 + 3] - 0.5f) / H );

	public static Vector4 Nine( int column, int row ) => new Vector4( (1280f + column * 64f + 0.5f) / W, (704f + row * 64f + 0.5f) / H, (1280f + column * 64f + 63.5f) / W, (704f + row * 64f + 63.5f) / H );

	static float In( float d ) => 1f - smoothstep( -0.5f, 0.5f, d );
	static float Lean( Vector2 p, float w, float h, float lean )
	{
		float u = p.x - w * 0.5f + (p.y - h * 0.5f) * (lean / h);
		return max( abs( p.y - h * 0.5f ) - h * 0.5f, (abs( u ) - (w - lean) * 0.5f) / sqrt( 1f + lean * lean / (h * h) ) );
	}
	static Vector4 Slab( Vector2 p, float w, float h, float lean )
	{
		float body = In( Lean( p, w, h, lean ) ), line = 1f - In( Lean( p, w, h, lean ) + 3f );
		float shade = 0.5f * In( Lean( p - new Vector2( 6f, 7f ), w, h, lean ) );
		var c = mix( new Vector3( 1f, 1f, 1f ), new Vector3( 0.078f, 0.137f, 0.227f ), line );
		return new Vector4( mix( new Vector3( 0.03f, 0.05f, 0.09f ), c, body ), body + (1f - body) * shade );
	}
	static float Dots( Vector2 p, float much )
	{
		var grid = new Vector2( p.x + p.y, p.x - p.y ) * (36f / 512f);
		var cell = new Vector2( fract( grid.x ) - 0.5f, fract( grid.y ) - 0.5f );
		float full = clamp( much, 0f, 1f ), r = 0.17f + 0.37f * full;
		return (1f - smoothstep( r - 0.04f, r + 0.04f, length( cell ) )) * smoothstep( 0f, 0.22f, full );
	}

	static float Chamfer( Vector2 p, float w, float h, float cut )
	{
		var q = new Vector2( abs( p.x - w * 0.5f ), abs( p.y - h * 0.5f ) ) - new Vector2( w, h ) * 0.5f;
		return max( max( q.x, q.y ), (q.x + q.y + cut) * 0.70710678f );
	}
	static Vector4 Cut( Vector2 p, float w, float h, float cut, float line, float dark )
	{
		float d = Chamfer( p, w, h, cut );
		var c = mix( new Vector3( 1f, 1f, 1f ) * (1f - dark), new Vector3( 0.078f, 0.137f, 0.227f ), 1f - In( d + line ) );
		return new Vector4( c, In( d ) );
	}

	public static Vector4 Texel( int x, int y )
	{
		if ( y >= 1024 && y < 1340 && x < 1412 ) return Cut( new Vector2( x + 0.5f, y - 1023.5f ) * 0.5f, 706f, 158f, 20f, 4f, 0f );
		if ( y < 256 && x >= 960 && x < 1216 ) return Cut( new Vector2( x - 959.5f, y + 0.5f ) * 0.5f, 128f, 128f, 16f, 4f, 0f );
		if ( y < 256 && x >= 1216 && x < 1472 )
		{
			float d = Chamfer( new Vector2( x - 1215.5f, y + 0.5f ) * 0.5f, 128f, 128f, 16f );
			return new Vector4( 1f, 1f, 1f, In( d ) * (1f - In( d + 7f )) );
		}
		if ( y < 176 && x >= 1472 && x < 1656 ) return Cut( new Vector2( x - 1471.5f, y + 0.5f ) * 0.5f, 92f, 88f, 14f, 4f, 0f );
		if ( y < 144 && x >= 1656 && x < 1848 ) return Cut( new Vector2( x - 1655.5f, y + 0.5f ) * 0.5f, 96f, 72f, 12f, 4f, 0f );
		if ( y >= 1340 && y < 1880 && x < 1144 )
		{
			var p = new Vector2( x + 0.5f, y - 1339.5f ) * 0.5f;
			return Cut( p, 572f, 270f, 22f, 4f, 0.42f * max( Dots( p, 1f - p.y / 130f ), Dots( p, (p.x / 572f + p.y / 270f - 1.2f) / 0.6f ) ) );
		}
		if ( y >= 1024 && y < 1864 && x >= 1420 && x < 1720 ) return Cut( new Vector2( x - 1419.5f, y - 1023.5f ), 300f, 840f, 26f, 4f, 0f );
		if ( y >= 1024 && y < 1864 && x >= 1730 && x < 2350 )
		{
			var p = new Vector2( x - 1729.5f, y - 1023.5f );
			return Cut( p, 620f, 840f, 28f, 4f, 0.3f * Dots( p, (p.x + p.y - 1040f) / 330f ) );
		}
		if ( y >= 704 && y < 852 && x >= 512 && x < 1256 )
		{
			var p = new Vector2( x - 511.5f, y - 703.5f ) * 0.5f;
			float d = max( max( abs( p.y - 37f ) - 37f, -p.x ), (p.x - 372f + abs( p.y - 37f ) * (30f / 37f)) / 1.2874f );
			return new Vector4( mix( new Vector3( 1f, 1f, 1f ), new Vector3( 0.078f, 0.137f, 0.227f ), 1f - In( d + 4f ) ), In( d ) );
		}
		if ( y >= 704 && y < 896 && x >= 1280 && x < 1472 ) return Cut( new Vector2( x - 1279.5f, y - 703.5f ) * 0.5f, 96f, 96f, 18f, 4f, 0f );
		if ( y < 256 && x < 960 ) return Slab( new Vector2( x + 0.5f, y + 0.5f ) * 0.5f, 460f, 116f, 30f );
		if ( y >= 256 && y < 432 && x < 640 ) return Slab( new Vector2( x + 0.5f, y - 255.5f ) * 0.5f, 300f, 74f, 18f );
		if ( y >= 256 && y < 384 && x >= 640 && x < 880 )
		{
			var q = new Vector2( (x - 639.5f) * 0.5f - 60f, (y - 255.5f) * 0.5f - 32f );
			float lit = 0f;
			for ( int k = 0; k < 3; k++ ) lit = max( lit, In( max( abs( q.x - (k - 1) * 27f + q.y * 0.42f ) - 7.5f, abs( q.y ) - 28f ) ) );
			return new Vector4( 1f, 1f, 1f, lit );
		}
		if ( y >= 448 && y < 960 && x < 512 )
		{
			var p = new Vector2( x + 0.5f, y - 447.5f ) * 0.5f;
			return new Vector4( 1f, 1f, 1f, Dots( p, 1f - length( new Vector2( 256f, 256f ) - p ) / 244f ) * In( (p.x + p.y - 481f) * 0.70710678f ) );
		}
		if ( y >= 448 && y < 704 && x >= 512 && x < 1536 )
		{
			var p = new Vector2( x - 511.5f, y - 447.5f ) * 0.5f;
			return new Vector4( 1f, 1f, 1f, Dots( p, 1f - p.y / 110f ) );
		}
		return Vector4.Zero;
	}
}
