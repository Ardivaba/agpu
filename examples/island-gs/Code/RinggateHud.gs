using static Sandbox.Gpu.Glsl;

/// <summary>
/// Ringgate's original 3x5 HUD font and line primitives, ported directly to GSharp.
/// Source: examples/ringgate/Code/rg_hud.glsl (glyph, charPix, label, number, hudLine)
/// and WeaponsHud.gs (Seg). Glyph masks, four-cell spacing and right-aligned number coordinates are unchanged.
/// HUD coordinates are y-up: (2 * fragCoord - resolution) / resolution.y.
/// </summary>
public static class RinggateHud
{
	public static int Glyph( int c )
	{
		if ( c == 48 ) return 31599;
		if ( c == 49 ) return 11415;
		if ( c == 50 ) return 29671;
		if ( c == 51 ) return 29647;
		if ( c == 52 ) return 23497;
		if ( c == 53 ) return 31183;
		if ( c == 54 ) return 31215;
		if ( c == 55 ) return 29257;
		if ( c == 56 ) return 31727;
		if ( c == 57 ) return 31695;
		if ( c == 65 ) return 11245;
		if ( c == 66 ) return 27566;
		if ( c == 67 ) return 14627;
		if ( c == 68 ) return 27502;
		if ( c == 69 ) return 31143;
		if ( c == 70 ) return 31140;
		if ( c == 71 ) return 14699;
		if ( c == 72 ) return 23533;
		if ( c == 73 ) return 29847;
		if ( c == 74 ) return 4714;
		if ( c == 75 ) return 23861;
		if ( c == 76 ) return 18727;
		if ( c == 77 ) return 24557;
		if ( c == 78 ) return 27501;
		if ( c == 79 ) return 11114;
		if ( c == 80 ) return 27556;
		if ( c == 82 ) return 27565;
		if ( c == 83 ) return 14478;
		if ( c == 84 ) return 29842;
		if ( c == 85 ) return 23407;
		if ( c == 86 ) return 23402;
		if ( c == 87 ) return 23549;
		if ( c == 88 ) return 23213;
		if ( c == 89 ) return 23186;
		if ( c == 90 ) return 29351;
		if ( c == 46 ) return 2;
		if ( c == 45 ) return 448;
		if ( c == 47 ) return 4772;
		return 0;
	}

	public static float CharPix( Vector2 p, int c )
	{
		if ( p.x < 0f || p.y < 0f || p.x >= 3f || p.y >= 5f ) return 0f;
		int bits = Glyph( c );
		int x = (int)p.x;
		int row = (int)p.y;
		return (float)((bits >> (row * 3 + (2 - x))) & 1);
	}

	/// <summary>Up to twelve characters, packed four per int with the first character in the low byte.</summary>
	public static float Label( Vector2 uv, Vector2 at, float px, int a, int b, int c3, int n )
	{
		var p = (uv - at) / px;
		if ( p.y < 0f || p.y >= 5f || p.x < 0f ) return 0f;
		int i = (int)(p.x / 4f);
		if ( i >= n ) return 0f;
		int packed = i < 4 ? a : (i < 8 ? b : c3);
		int c = (packed >> ((i % 4) * 8)) & 255;
		return CharPix( new Vector2( mod( p.x, 4f ), p.y ), c );
	}

	/// <summary>Right-aligned numeric glyphs using Ringgate's original sign, decimal and blank-leading-cell rules.</summary>
	public static float Number( Vector2 uv, Vector2 at, float px, float v, int whole, int frac )
	{
		var p = (uv - at) / px;
		if ( p.y < 0f || p.y >= 5f ) return 0f;
		int total = whole + (frac > 0 ? frac + 1 : 0) + (v < 0f ? 1 : 0);
		int i = total - 1 - (int)floor( -p.x / 4f );
		if ( p.x > 0f || i < 0 || i >= total ) return 0f;
		var cell = new Vector2( mod( p.x, 4f ), p.y );
		float a = abs( v );
		int c;
		int k = i - (v < 0f ? 1 : 0);
		if ( v < 0f && i == 0 ) c = 45;
		else if ( frac > 0 && k == whole ) c = 46;
		else
		{
			int pos = k < whole ? whole - 1 - k : -(k - whole);
			float digit = mod( floor( a / pow( 10f, (float)pos ) + 1e-4f ), 10f );
			if ( pos > 0 && a < pow( 10f, (float)pos ) ) return 0f;
			c = 48 + (int)digit;
		}
		return CharPix( cell, c );
	}

	public static float HudLine( float d, float w ) => 1f - smoothstep( w * 0.5f, w, abs( d ) );

	public static float Seg( Vector2 p, Vector2 a, Vector2 b, float w )
	{
		var pa = p - a;
		var ba = b - a;
		float h = clamp( dot( pa, ba ) / max( dot( ba, ba ), 1e-9f ), 0f, 1f );
		return HudLine( length( pa - ba * h ), w );
	}
}
