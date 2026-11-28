using static Sandbox.Gpu.Glsl;

/// <summary>
/// The flood's pool, drawn as a screen pass after the lamps. Where a view ray meets the surface before the scene, what
/// lies under shows through water that absorbs by the ray's run under it, lit by the lamps of the lamp grid: their
/// light in the water's body and on the foam, their mirrored glints on the ripples. The surface dips into the
/// whirlpool's funnel and rises on the swell. On it lie the foam field (wakes, bow waves, blasts), the foam where the
/// water meets a hull or a wall, the whirlpool's spiral, each seat's ring, the rings of the power-ups, the glow of
/// mines and crates. Over it: spray, plumes, the horn's puff, the magnet's beam and the badge of a held power-up.
/// </summary>
[Title( "Flood water" ), Category( "Party" ), Icon( "water" ), Order( 93 )]
public sealed class FloodWater : GpuComponent
{
	[Property] public Color Shallow { get; set; } = new Color( 0.07f, 0.52f, 0.58f );
	[Property] public Color Deep { get; set; } = new Color( 0.012f, 0.13f, 0.28f );
	/// <summary>The water's own light where no lamp reaches.</summary>
	[Property] public Color Ambient { get; set; } = new Color( 0.07f, 0.1f, 0.15f );
	[Property] public Vector3 Absorb { get; set; } = new Vector3( 0.5f, 0.14f, 0.09f );
	[Property, Range( 0f, 2f )] public float Waves { get; set; } = 1f;
	[Property, Range( 0f, 2f )] public float Reflection { get; set; } = 1f;
	[Property, Range( 0f, 2f )] public float Caustics { get; set; } = 0.7f;
	[Property, Range( 0f, 0.04f )] public float Refraction { get; set; } = 0.004f;
	[Property, Range( 0f, 3f )] public float Marks { get; set; } = 1f;

	protected override bool ShouldDraw()
	{
		var flood = Scene.First<Flood>();
		return flood.IsValid() && flood.Live;
	}

	static float Band( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }

	/// <summary>How near a view ray passes a segment (x) and how far along the ray that is (y).</summary>
	static Vector2 Closest( Vector3 eye, Vector3 rd, Vector3 a, Vector3 b )
	{
		var ab = b - a; var ao = a - eye;
		float e = dot( ab, ab ), f = dot( ab, rd ), g = dot( ao, rd ), h = dot( ao, ab );
		float span = e - f * f;
		float s = span > 1e-6f ? clamp( (f * g - h) / span, 0f, 1f ) : 0f;
		var on = a + ab * s;
		float t = max( dot( on - eye, rd ), 0f );
		return new Vector2( length( eye + rd * t - on ), t );
	}

	void Lamps( Vector3 p, Vector3 n, Vector3 mirrored, out Vector3 diffuse, out Vector3 glint )
	{
		diffuse = Vector3.Zero; glint = Vector3.Zero;
		var lights = Scene.First<SyntyLights>();
		if ( !lights.IsValid() || !lights.GridReady ) return;
		var c = floor( (new Vector2( p.x, p.z ) - lights.GridOrigin) / SyntyLights.Cell );
		if ( c.x < 0f || c.y < 0f || c.x >= SyntyLights.Cells || c.y >= SyntyLights.Cells ) return;
		int cell = (int)c.y * SyntyLights.Cells + (int)c.x;
		int count = min( lights.CellCount[cell], SyntyLights.Slots ), first = cell * SyntyLights.Slots;
		for ( int i = 0; i < Loop.Rolled( SyntyLights.Slots ); i++ )
		{
			if ( i >= count ) break;
			var lamp = lights.CellLamp[first + i];
			var delta = new Vector3( lamp.x, lamp.y, lamp.z ) - p;
			float d2 = dot( delta, delta ), radius = max( lamp.w, 0.1f );
			if ( d2 >= radius * radius ) continue;
			var l = delta / sqrt( max( d2, 1e-6f ) );
			var cone = lights.CellCone[first + i];
			float spot = cone.w > 0f ? smoothstep( cone.w, mix( cone.w, 1f, 0.3f ), dot( l * -1f, new Vector3( cone.x, cone.y, cone.z ) ) ) : 1f;
			float window = 1f - d2 / (radius * radius);
			var tint = lights.CellTint[first + i];
			var radiance = new Vector3( tint.x, tint.y, tint.z ) * (tint.w * window * window * spot);
			diffuse += radiance * max( dot( n, l ), 0f );
			float facing = max( dot( mirrored, l ), 0f );
			glint += radiance * (pow( facing, 320f ) * 7f + pow( facing, 24f ) * 0.05f);
		}
	}

	static float Glyph( int kind, Vector2 q )
	{
		float r = length( q );
		if ( kind == Flood.Boost )
		{
			float arrow = q.y + abs( q.x ) * 0.9f;
			return (1f - smoothstep( 0.09f, 0.16f, min( abs( arrow - 0.5f ), abs( arrow + 0.05f ) ) )) * (1f - smoothstep( 0.5f, 0.58f, abs( q.x ) ));
		}
		if ( kind == Flood.Mine )
			return max( 1f - smoothstep( 0.36f, 0.42f, r ), (1f - smoothstep( 0.58f, 0.66f, r )) * smoothstep( 0.55f, 0.8f, cos( atan( q.y, q.x ) * 8f ) ) );
		if ( kind == Flood.Wave )
			return max( 1f - smoothstep( 0.05f, 0.1f, abs( r - 0.3f ) ), 1f - smoothstep( 0.05f, 0.1f, abs( r - 0.62f ) ) );
		if ( kind == Flood.Anchor )
		{
			float stem = (1f - smoothstep( 0.06f, 0.1f, abs( q.x ) )) * step( -0.55f, q.y ) * step( q.y, 0.42f );
			float bar = (1f - smoothstep( 0.05f, 0.09f, abs( q.y - 0.22f ) )) * step( abs( q.x ), 0.3f );
			float eyelet = 1f - smoothstep( 0.04f, 0.08f, abs( length( q - new Vector2( 0f, 0.56f ) ) - 0.13f ) );
			float flukes = (1f - smoothstep( 0.06f, 0.1f, abs( length( q - new Vector2( 0f, -0.1f ) ) - 0.48f ) )) * step( q.y, -0.22f );
			return max( max( stem, bar ), max( eyelet, flukes ) );
		}
		float bend = (1f - smoothstep( 0.12f, 0.16f, abs( length( q - new Vector2( 0f, -0.08f ) ) - 0.42f ) )) * step( q.y, -0.08f );
		float legs = (1f - smoothstep( 0.12f, 0.16f, abs( abs( q.x ) - 0.42f ) )) * step( -0.08f, q.y ) * step( q.y, 0.55f );
		return max( bend, legs );
	}

	static Vector3 Ink( int kind, Vector2 q )
	{
		if ( kind == Flood.Boost ) return new Vector3( 1f, 0.8f, 0.1f );
		if ( kind == Flood.Mine ) return length( q ) < 0.16f ? new Vector3( 1f, 0.9f, 0.3f ) : new Vector3( 1f, 0.22f, 0.16f );
		if ( kind == Flood.Wave ) return new Vector3( 0.3f, 0.9f, 1f );
		if ( kind == Flood.Anchor ) return new Vector3( 0.85f, 0.92f, 1f );
		return q.y > 0.3f ? new Vector3( 0.95f, 0.95f, 0.95f ) : new Vector3( 1f, 0.16f, 0.3f );
	}

	static readonly Vector3 Hazard = new Vector3( 1f, 0.1f, 0.05f );

	/// <summary>The whirlpool said as a danger: red rings running in to the plughole, brighter the harder it pulls, and a hot pulsing lip round the throat that takes a boat.</summary>
	static Vector3 Danger( float d, float pull, float core, float now )
	{
		float rings = smoothstep( 0.5f, 0.95f, sin( d * 2.4f + now * 3.4f ) * 0.5f + 0.5f );
		float lip = Band( d - core - 0.3f, 0.4f ) * (1.3f + 0.7f * sin( now * 7f ));
		return Hazard * (pow( pull, 1.4f ) * (0.3f + 1.1f * rings) + lip) * step( core * 0.55f, d );
	}

	Vector3 Plain( Vector3 scene, Vector2 xz )
	{
		var flood = Scene.First<Flood>();
		float d = length( xz ), pull = FloodSea.Pull( xz, flood.Whirl );
		var c = mix( scene, new Vector3( 0.03f, 0.16f, 0.24f ), 0.75f ) * (1f - 0.5f * pull);
		c += new Vector3( 0.2f, 0.3f, 0.35f ) * Band( d - flood.Whirl, 0.08f ) + Danger( d, pull, flood.Core, flood.Now );
		return mix( c, new Vector3( 0.004f, 0.008f, 0.014f ), 1f - smoothstep( flood.Core * 0.55f, flood.Core, d ) );
	}

	Vector3 Surface( Vector2 uv, Vector3 scene, Vector3 eye, Vector3 rd, Vector3 p, float t, float depth, bool lit )
	{
		var flood = Scene.First<Flood>();
		var party = Scene.First<Party>();
		var xz = new Vector2( p.x, p.z );
		float now = flood.Now, time = Time.Now;
		float through = min( depth - t, 40f ), below = through * -rd.y;
		float e = 0.3f;
		var slope = FloodSea.RippleSlope( xz, time, Waves * min( flood.Water * 2f, 1f ) )
			+ new Vector2( flood.Macro( xz + new Vector2( e, 0f ) ) - flood.Macro( xz - new Vector2( e, 0f ) ), flood.Macro( xz + new Vector2( 0f, e ) ) - flood.Macro( xz - new Vector2( 0f, e ) ) ) / (2f * e);
		slope += (new Vector2( FloodSea.Noise( xz * 6.1f + new Vector2( time * 0.7f, time * 0.3f ) ), FloodSea.Noise( xz * 6.7f + new Vector2( 17f - time * 0.4f, time * 0.6f ) ) ) - new Vector2( 0.5f, 0.5f )) * (0.16f * Waves);
		var n = normalize( new Vector3( -slope.x, 1f, -slope.y ) );
		var diffuse = Vector3.Zero; var glint = Vector3.Zero;
		if ( lit ) Lamps( p, n, reflect( rd, n ), out diffuse, out glint );
		diffuse += Ambient.Rgb;

		var under = scene;
		var bent = clamp( uv + new Vector2( n.x, n.z ) * (Refraction * min( through, 3f )), new Vector2( 0.001f, 0.001f ), new Vector2( 0.999f, 0.999f ) );
		float bentDepth = Scene.Color.Depth( bent );
		if ( bentDepth < 1e29f && bentDepth * Isl.Inch > t + 0.02f ) under = Scene.Color.Sample( bent ).Rgb;
		if ( depth < 1e5f )
		{
			var bed = eye + rd * depth;
			under *= 1f + Caustics * FloodSea.Caustic( new Vector2( bed.x, bed.z ) * 1.6f, time ) * exp( -below * 0.3f );
		}
		var trans = new Vector3( exp( -Absorb.x * through ), exp( -Absorb.y * through ), exp( -Absorb.z * through ) );
		var body = mix( Shallow.Rgb, Deep.Rgb, 1f - exp( -below * 0.6f ) ) * diffuse;
		var water = under * trans + body * (new Vector3( 1f, 1f, 1f ) - trans);

		float d = length( xz ), pull = FloodSea.Pull( xz, flood.Whirl );
		float lace = smoothstep( 0.3f, 0.75f, 0.6f * FloodSea.Noise( xz * 5.3f - new Vector2( 0f, time * 0.6f ) ) + 0.5f * FloodSea.Noise( xz * 13f + new Vector2( time * 0.4f, 0f ) ) );
		float arms = sin( atan( xz.y, xz.x ) * 3f + 7f * log( max( d, 0.05f ) ) - flood.Spin * 3f );
		float spiral = smoothstep( 0.4f, 0.9f, arms * 0.5f + 0.5f ) * smoothstep( 0f, 0.2f, pull ) * (0.35f + 0.65f * flood.Drain) * (0.65f + 0.35f * lace)
			+ Band( d - flood.Whirl, 0.13f ) * (0.45f + 0.55f * smoothstep( -0.2f, 0.4f, sin( atan( xz.y, xz.x ) * 20f - flood.Spin * 4f ) ));
		float throat = 1f - smoothstep( flood.Core * 0.55f, flood.Core, d );
		float lip = Band( d - flood.Core, 0.22f ) * (0.4f + 0.6f * lace);
		water *= 1f - 0.55f * pow( pull, 1.2f );

		float edge = 1f - smoothstep( 0f, 0.2f, below + 0.1f * (FloodSea.Noise( xz * 1.7f + new Vector2( time * 0.4f, 0f ) ) - 0.5f) );
		float crest = flood.Swell.w > 0f ? smoothstep( 0.72f, 0.98f, FloodSea.Swell( xz, flood.Swell ) / flood.Swell.w ) : 0f;
		float foam = (flood.FoamAt( xz ) + edge * 0.8f) * (0.35f + 0.65f * lace) + crest * (0.55f + 0.45f * lace) + spiral + lip;
		var glow = Danger( d, pull, flood.Core, now );
		float shade = 1f;

		for ( int i = 0; i < Loop.Rolled( Flood.Rings ); i++ )
		{
			var ring = flood.Ring[i];
			int kind = (int)ring.w;
			float age = now - ring.z;
			if ( kind == 0 || age > 1f || age < 0f ) continue;
			float far = length( xz - new Vector2( ring.x, ring.y ) );
			if ( kind == Flood.RingWave )
			{
				float band = Band( far - Flood.WaveReach * Ease( age / 0.55f ), 0.4f ) * clamp( 1f - age / 0.9f, 0f, 1f );
				foam += band * 0.8f; glow += new Vector3( 0.2f, 0.8f, 1f ) * (band * 1.5f);
			}
			else if ( kind == Flood.RingBlast )
			{
				float band = Band( far - Flood.BlastReach * Ease( age / 0.4f ), 0.45f ) * clamp( 1f - age / 0.8f, 0f, 1f );
				foam += band; glow += new Vector3( 1f, 0.5f, 0.15f ) * (band * 1.2f + (1f - smoothstep( 0f, Flood.BlastKill, far )) * max( 1f - age / 0.2f, 0f ) * 3f);
			}
			else if ( kind == Flood.RingPop ) glow += new Vector3( 1f, 0.85f, 0.2f ) * (Band( far - 1.8f * Ease( age / 0.4f ), 0.15f ) * 2f * clamp( 1f - age / 0.5f, 0f, 1f ));
			else foam += Band( far - 1.3f * Ease( age / 0.5f ), 0.12f ) * clamp( 1f - age / 0.6f, 0f, 1f );
		}

		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( flood.Sail[k] != Flood.Afloat ) continue;
			var boat = flood.Boat[k];
			var rel = xz - new Vector2( boat.x, boat.y );
			float far = length( rel );
			if ( far > 4.5f ) continue;
			var tint = party.Tint[k];
			float caught = smoothstep( 0.3f, 0.65f, FloodSea.Pull( new Vector2( boat.x, boat.y ), flood.Whirl ) ) * (0.5f + 0.5f * sin( now * 14f ));
			glow += mix( new Vector3( tint.x, tint.y, tint.z ), Hazard * 2.2f, caught ) * ((1f - smoothstep( 0.048f + 0.05f * caught, 0.072f + 0.05f * caught, abs( far - 1.3f ) )) * 1.1f);
			if ( flood.Anchored( k ) )
			{
				glow += new Vector3( 0.7f, 0.8f, 1f ) * (Band( far - 1.65f, 0.1f ) * (0.6f + 0.4f * sin( now * 8f )));
				shade *= 1f - 0.5f * (1f - smoothstep( 1.2f, 1.65f, far ));
			}
			if ( flood.Pulling( k ) ) glow += new Vector3( 1f, 0.15f, 0.35f ) * (Band( far - 1.65f, 0.08f ) * 1.2f);
			if ( flood.Boosted( k ) )
			{
				var fwd = FloodSea.Ahead( boat.z );
				float behind = -dot( rel, fwd ), across = abs( dot( rel, new Vector2( fwd.y, -fwd.x ) ) );
				if ( behind > 0.6f && behind < 4f ) glow += new Vector3( 1f, 0.75f, 0.15f ) * ((1f - smoothstep( 0.12f, 0.5f, across )) * (1f - behind / 4f) * 1.6f);
			}
		}

		for ( int i = 0; i < Loop.Rolled( Flood.Mines ); i++ )
		{
			var bomb = flood.Bomb[i];
			if ( bomb.z <= 0f ) continue;
			float far = length( xz - new Vector2( bomb.x, bomb.y ) );
			if ( far > 1.6f ) continue;
			float blink = pow( 0.5f + 0.5f * sin( now * 9f + i * 1.7f ), 6f );
			glow += new Vector3( 1f, 0.08f, 0.04f ) * ((1f - smoothstep( 0.3f, 1f, far )) * (now >= bomb.w ? 0.12f + 0.8f * blink : 0.06f));
		}
		for ( int i = 0; i < Flood.Crates; i++ )
		{
			var crate = flood.Crate[i];
			if ( crate.z < 0.5f ) continue;
			glow += new Vector3( 1f, 0.8f, 0.2f ) * (Band( length( xz - new Vector2( crate.x, crate.y ) ) - 0.85f, 0.08f ) * (0.7f + 0.4f * sin( now * 5f + i )));
		}

		foam = clamp( foam, 0f, 1f );
		water *= shade;
		water = mix( water, max( new Vector3( 0.92f, 0.96f, 0.98f ) * (diffuse * 0.9f + new Vector3( 0.03f, 0.03f, 0.03f )), water * 1.7f + new Vector3( 0.08f, 0.09f, 0.09f ) ), foam );
		water = mix( water, new Vector3( 0.004f, 0.008f, 0.014f ), throat * 0.92f );
		float cosi = clamp( dot( n, rd * -1f ), 0.001f, 1f );
		float fres = (0.02f + 0.98f * pow( 1f - cosi, 5f )) * (1f - foam);
		return mix( water, Ambient.Rgb * 0.8f, fres * min( Reflection, 1f ) ) + min( glint, new Vector3( 3f, 3f, 3f ) ) * (Reflection * (1f - foam) * (1f - throat)) + glow * Marks;
	}

	Vector3 Above( Vector3 col, Vector3 eye, Vector3 rd, float depth, float level, bool sparks )
	{
		var flood = Scene.First<Flood>();
		var party = Scene.First<Party>();
		float now = flood.Now;
		var spray = new Vector3( 0.72f, 0.8f, 0.86f );
		for ( int i = 0; i < Loop.Rolled( Flood.Bursts ); i++ )
		{
			var burst = flood.Burst[i];
			int kind = (int)burst.w;
			float age = now - burst.z;
			float life = kind == Flood.BurstBlast ? 1.5f : kind == Flood.BurstCapsize ? 1.2f : 0.7f;
			if ( !sparks || kind == 0 || age < 0f || age > life ) continue;
			var c = new Vector3( burst.x, level, burst.y );
			var hub = c + new Vector3( 0f, 2f, 0f ) - eye;
			float along = dot( hub, rd );
			if ( along < 0f || length( hub - rd * along ) > 7f ) continue;
			var bright = max( spray * 2.6f, col * 1.5f + spray );
			int drops = kind == Flood.BurstBlast ? 14 : kind == Flood.BurstCapsize ? 12 : 6;
			float fade = 1f - age / life;
			for ( int k = 0; k < Loop.Rolled( 14 ); k++ )
			{
				if ( k >= drops ) break;
				uint h = Random.Hash( (uint)(i * 37 + k), (uint)(int)(burst.z * 60f) );
				float turn = Random.Float( h ) * FloodSea.Tau, wide = Random.Float( h + 1u ), high = Random.Float( h + 2u );
				float flung = kind == Flood.BurstBlast ? 2f + 5f * wide : kind == Flood.BurstCapsize ? 1.5f + 3f * wide : 1f + 2f * wide;
				float thrown = kind == Flood.BurstBlast ? 6f + 6f * high : kind == Flood.BurstCapsize ? 4f + 3.5f * high : 2.5f + 2f * high;
				var v = new Vector3( cos( turn ) * flung, thrown, sin( turn ) * flung );
				var at = c + v * age + new Vector3( 0f, -4.9f * age * age, 0f );
				if ( at.y < level - 0.05f ) continue;
				var s = Closest( eye, rd, at - (v + new Vector3( 0f, -9.8f * age, 0f )) * 0.035f, at );
				if ( s.y > depth + 0.2f ) continue;
				float size = (kind == Flood.BurstBlast ? 0.1f : 0.065f) + 0.05f * high;
				col = mix( col, bright, clamp( exp( -s.x * s.x / (size * size) ) * fade * 1.6f, 0f, 1f ) );
			}
			if ( kind == Flood.BurstSplash ) continue;
			float a = age / life, tall = (kind == Flood.BurstBlast ? 5.5f : 2.4f) * 4f * sqrt( a ) * (1f - sqrt( a )), girth = (kind == Flood.BurstBlast ? 0.8f : 0.6f) * (0.6f + a);
			var plume = Closest( eye, rd, c, c + new Vector3( 0f, tall + 0.05f, 0f ) );
			if ( plume.y < depth + 0.3f )
			{
				var on = eye + rd * plume.y;
				float thick = exp( -plume.x * plume.x / (girth * girth) ) * (1f - a) * (0.55f + 0.45f * FloodSea.Noise( new Vector2( on.x * 3f + on.z * 2f, on.y * 2.5f - age * 5f ) ));
				col = mix( col, bright, clamp( thick * 1.5f, 0f, 0.92f ) );
			}
			if ( kind == Flood.BurstBlast && age < 0.18f )
			{
				var core = c + new Vector3( 0f, 0.6f, 0f ) - eye;
				float near = length( core - rd * dot( core, rd ) );
				col += new Vector3( 1f, 0.6f, 0.25f ) * (9f * exp( -near * near / 1.4f ) * (1f - age / 0.18f));
			}
		}

		var rot = Camera.Main.WorldRotation;
		var right = Isl.DirFromSbox( rot.Right ).Normal; var up = Isl.DirFromSbox( rot.Up ).Normal;
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( flood.Sail[k] != Flood.Afloat ) continue;
			var boat = flood.Boat[k];
			var at = new Vector3( boat.x, flood.BoatGo[k].w, boat.y );
			var seen = at + new Vector3( 0f, 1.2f, 0f ) - eye;
			float along = dot( seen, rd );
			if ( along < 0f || length( seen - rd * along ) > 9f ) continue;
			var fwd2 = FloodSea.Ahead( boat.z );
			var fwd = new Vector3( fwd2.x, 0f, fwd2.y );

			float honked = now - flood.BoatFx[k].w;
			if ( sparks && honked >= 0f && honked < 0.6f )
				for ( int j = 0; j < 3; j++ )
				{
					var puff = at + fwd * (0.9f + 0.5f * honked * j) + new Vector3( 0f, 1.3f + honked * (0.9f + 0.4f * j), 0f ) - eye;
					float deep = dot( puff, rd ), near = length( puff - rd * deep ), size = 0.16f + 0.45f * honked + 0.05f * j;
					if ( deep < depth + 0.3f ) col = mix( col, max( new Vector3( 2.4f, 2.5f, 2.6f ), col * 1.5f ), exp( -near * near / (size * size) ) * (1f - honked / 0.6f) * 0.8f );
				}

			if ( flood.Pulling( k ) )
			{
				int target = (int)flood.BoatIs[k].y - 1;
				if ( target >= 0 && flood.Sail[target] == Flood.Afloat )
				{
					var from = at + new Vector3( 0f, 0.7f, 0f );
					var to = new Vector3( flood.Boat[target].x, flood.BoatGo[target].w + 0.7f, flood.Boat[target].y );
					var beam = Closest( eye, rd, from, to );
					if ( beam.y < depth + 0.3f )
					{
						float run = length( eye + rd * beam.y - from );
						col += new Vector3( 1f, 0.15f, 0.35f ) * (exp( -beam.x * beam.x / 0.012f ) * (1f + sin( run * 9f + now * 16f )) * 1.6f + exp( -beam.x * beam.x / 0.25f ) * 0.2f);
					}
				}
			}

			int kind = flood.Boosted( k ) ? Flood.Boost : flood.Anchored( k ) ? Flood.Anchor : flood.Pulling( k ) ? Flood.Magnet : flood.Held[k];
			if ( kind == Flood.None ) continue;
			bool working = flood.Held[k] == Flood.None;
			var badge = at + new Vector3( 0f, 2.3f, 0f ) - eye;
			float far = dot( badge, rd );
			var off = rd * far - badge;
			var q = new Vector2( dot( off, right ), dot( off, up ) ) / (working ? 0.46f + 0.05f * sin( now * 12f ) : 0.42f);
			float r = length( q );
			if ( r > 1.05f ) continue;
			var tint = party.Tint[k];
			var face = mix( new Vector3( 0.015f, 0.02f, 0.035f ), new Vector3( tint.x, tint.y, tint.z ) * 1.2f, smoothstep( 0.8f, 0.86f, r ) );
			face = mix( face, Ink( kind, q ) * 1.5f, Glyph( kind, q ) * (1f - smoothstep( 0.78f, 0.84f, r )) );
			col = mix( col, face, (1f - smoothstep( 0.97f, 1.03f, r )) * 0.92f );
		}
		return col;
	}

	[Draw( After = Stage.Lighting )]
	Color Pool( in ScreenPixel px )
	{
		var flood = Scene.First<Flood>();
		if ( !flood.IsValid() || !flood.Live ) return px.Color;
		var fx = Scene.First<SyntyEffects>();
		bool panel = fx.IsValid();
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		var col = px.Color.Rgb;
		float level = flood.FloorY + flood.Water;
		if ( flood.Water > 0.02f && rd.y < -1e-4f && eye.y > level + 0.5f )
		{
			float t = (level - eye.y) / rd.y;
			for ( int i = 0; i < 3; i++ )
			{
				var q = eye + rd * t;
				t += (level + flood.Macro( new Vector2( q.x, q.z ) ) - q.y) / rd.y;
			}
			var p = eye + rd * t;
			if ( t > 0f && t < depth && abs( p.x ) < Flood.Half && abs( p.z ) < Flood.Half )
				col = panel && fx.WaterOff ? Plain( col, new Vector2( p.x, p.z ) ) : Surface( px.Uv, col, eye, rd, p, t, depth, !(panel && fx.LampsOff) );
		}
		if ( flood.Set ) col = Above( col, eye, rd, depth, level, !(panel && fx.ParticlesOff) );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
