	static Vector3 NormalCanonicalPoint( CaveTrace trace, Vector3 point )
	{
		var delta = point - trace.Origin;
		var xz = new Vector2( delta.x, delta.z );
		var forward = trace.Forward;
		return new Vector3( dot( xz, new Vector2( -forward.y, forward.x ) ) * 6.9f / trace.Dimensions.x,
			delta.y * 4.05f / trace.Dimensions.y, (dot( xz, forward ) - trace.Dimensions.w) * 6.9f / trace.Dimensions.z - 3.5f );
	}
	// Zero gradient requests the original finite difference at a CSG/parameter transition.
	public static Vector4 AnalyticNormalQuery( CaveTrace trace, Vector3 point )
	{
		var p = NormalCanonicalPoint( trace, point );
		float scale = trace.Extent.y, pad = .03f / scale;
		if ( MathF.Abs( p.x ) > 5.7f - pad || p.y < -.11f + pad || p.y > 4.9f - pad || p.z < trace.Extent.x + pad || p.z > 4.12f - pad ) return Vector4.Zero;
		float sh = Shoulder( p.z ), rise = Crown( p.z ) - sh;
		float w = FlankWidth( p.y, p.z ), centre = LeanCentre( p.y, p.z );
		float a = (p.x - centre) / w, b = MathF.Max( p.y - sh, 0f ) / rise;
		float r = new Vector2( a, b ).Length, m = MathF.Min( w, rise );
		float sides = (r - 1f) * m * .5f;
		float back = (p.z - BackZ( p.x, p.y )) * .45f;
		float floor = (LocalFloor( p.x, p.z ) - p.y) * .8f;
		float entrance = (trace.Extent.x - p.z) * .8f;
		float highest = MathF.Max( sides, back ), second = MathF.Min( sides, back );
		second = MathF.Max( second, MathF.Min( highest, floor ) ); highest = MathF.Max( highest, floor );
		second = MathF.Max( second, MathF.Min( highest, entrance ) ); highest = MathF.Max( highest, entrance );
		if ( (highest - second) * scale < .06f ) return Vector4.Zero;
		var gradient = new Vector3();
		if ( highest == sides )
		{
			if ( MathF.Abs( w - rise ) * scale < .06f || MathF.Abs( p.y - sh ) * scale < .06f || MathF.Abs( p.y ) * scale < .06f || r < .05f ) return Vector4.Zero;
			float shp = .219f * MathF.Cos( .73f * p.z + .4f );
			float sp = .3f * MathF.Cos( .6f * p.z - .6f ) + .252f * MathF.Cos( 1.4f * p.z + .7f ) - shp;
			float h = HalfWidth( p.z ), hp = .396f * MathF.Cos( .72f * p.z + .5f ) + .3586f * MathF.Cos( 1.63f * p.z - 1f );
			float u = Math.Clamp( p.y / sh, 0f, 1f );
			float wy = .126f * MathF.Cos( 1.4f * p.z + .7f * p.y ) - .11f * MathF.Cos( 2.2f * p.z - 1.1f * p.y );
			float wz = hp * (.88f + .12f * u) + .252f * MathF.Cos( 1.4f * p.z + .7f * p.y ) + .22f * MathF.Cos( 2.2f * p.z - 1.1f * p.y );
			if ( p.y > 0f && p.y < sh ) { wy += h * .12f / sh; wz -= h * .12f * p.y * shp / (sh * sh); }
			float cy = .08f * MathF.Sin( .5f * p.z );
			float cz = .21f * MathF.Cos( .6f * p.z + .8f ) + .252f * MathF.Cos( 1.4f * p.z - .7f ) + .04f * p.y * MathF.Cos( .5f * p.z );
			float A = a / r, B = b / r, my = w < rise ? wy : 0f, mz = w < rise ? wz : sp;
			gradient = new Vector3( m * A / w,
				-m * A * (cy + a * wy) / w + (p.y > sh ? m * B / rise : 0f) + (r - 1f) * my,
				-m * A * (cz + a * wz) / w - (p.y > sh ? m * B * (shp + b * sp) / rise : 0f) + (r - 1f) * mz ) * .5f;
		}
		else if ( highest == back )
		{
			float c = MathF.Cos( 1.25f * p.y - .5f * p.x );
			gradient = new Vector3( -.351f * MathF.Cos( .78f * p.x + .5f ) + .125f * c + .26f * p.x,
				-.3125f * c + .18f * (p.y - 1.5f), 1f ) * .45f;
		}
		else if ( highest == floor )
		{
			if ( MathF.Abs( p.z + 10.5f ) * scale < .06f || MathF.Abs( p.z + 7f ) * scale < .06f ) return Vector4.Zero;
			float A = .72f * p.x + .35f * p.z, B = 1.27f * p.z - .33f * p.x, C = 1.5f * p.x - 1.1f * p.z;
			float baseHeight = .045f * MathF.Sin( A ) + .035f * MathF.Sin( B ) + .02f * MathF.Sin( C );
			float u = Math.Clamp( (p.z + 10.5f) / 3.5f, 0f, 1f );
			float fade = u * u * (3f - 2f * u), derivative = u > 0f && u < 1f ? 6f * u * (1f - u) / 3.5f : 0f;
			gradient = new Vector3( (.0324f * MathF.Cos( A ) - .01155f * MathF.Cos( B ) + .03f * MathF.Cos( C )) * fade, -1f,
				(.01575f * MathF.Cos( A ) + .04445f * MathF.Cos( B ) - .022f * MathF.Cos( C )) * fade + baseHeight * derivative ) * .8f;
		}
		else gradient = new Vector3( 0f, 0f, -.8f );
		var forward = trace.Forward;
		float gx = gradient.x * 6.9f / trace.Dimensions.x, gy = gradient.y * 4.05f / trace.Dimensions.y, gz = gradient.z * 6.9f / trace.Dimensions.z;
		var world = new Vector3( -forward.y * gx + forward.x * gz, gy, forward.x * gx + forward.y * gz );
		return new Vector4( world, highest * scale );
	}
