// Weapons: drawing this player's shots (see Weapons.gs). Traced per pixel of every view, continuation rays too (so
// what flies in the other system shows through the wormhole's mouth): the missiles' meshes (ships.bin's mesh 3, lit by
// the nearest star), and over what is in front of the ray's end the bolts' glowing streaks, the motors' flames, the
// smoke trails, the flares and the explosions. Inside a mouth's sphere the mouth draws them along its bent rays
// (rg_weapons_throat.glsl), so they aren't drawn straight here.

using static Sandbox.Gpu.Glsl;

public sealed partial class Weapons
{
	static float Gauss( float d2, float w2 ) => MathF.Exp( -d2 / w2 );

	/// <summary>The ray (from the origin along d, in units) nearest a segment from a along axis for len units: the
	/// distance along the ray, how far off it passes, and where along the segment.</summary>
	static float RaySegment( Vector3 d, Vector3 a, Vector3 axis, float len, out float miss, out float along )
	{
		Vector3 w0 = -a;
		float bb = d.Dot( axis );
		float dd = d.Dot( w0 );
		float ee = axis.Dot( w0 );
		float denom = MathF.Max( 1 - bb * bb, 1e-5f );
		along = MathX.Clamp( (ee - bb * dd) / denom, 0, len );
		Vector3 on = a + axis * along;
		float t = on.Dot( d );
		miss = (d * t - on).Length;
		return t;
	}

	protected override bool OnRenderPixel( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( Bounds.w <= 0 ) return false;
		Vector3 o = ray.Position;
		Vector3 d = ray.Forward;
		{
			Vector3 oc = o - Bounds.xyz;
			float b = oc.Dot( d );
			float c = oc.Dot( oc ) - Bounds.w * Bounds.w;
			if ( c > 0 && (b > 0 || b * b < c) ) return false;
		}
		float tick = Rg.rgClock();
		float now = Rg.rgFrameClock();
		float lag = now - tick;
		float pixel = MathF.Max( Render.PixelAngle, 1e-5f );
		float tBest = hitT / UNIT;
		bool solid = false;
		Vector3 solidCol = Vector3.Zero;
		uint meshes = Rg.Starfighter_Get_Meshes( 0 );

		// ---- the missiles' bodies
		for ( int k = 0; k < MISSILES; k++ )
		{
			if ( MisV[k].w < 0.5f || MisV[k].w > 1.5f ) continue;
			Vector3 X = MisP[k].xyz + MisV[k].xyz * (lag * UNIT);
			Vector3 f = MisF[k].xyz;
			Vector3 u = MisU[k].xyz;
			Vector3 r = f.Cross( u );
			Vector3 rel = (o - X) / UNIT;
			Vector3 o2 = new Vector3( rel.Dot( r ), rel.Dot( u ), rel.Dot( f ) );
			Vector3 d2 = new Vector3( d.Dot( r ), d.Dot( u ), d.Dot( f ) );
			float b = o2.Dot( d2 );
			float h = b * b - (o2.Dot( o2 ) - 0.09f);
			if ( h < 0 ) continue;
			h = MathF.Sqrt( h );
			float tIn = MathF.Max( -b - h, 0 );
			if ( tIn > tBest || -b + h < 0 ) continue;
			int tri;
			float t = Rg.rgwMissileHit( meshes, o2 + d2 * tIn, d2, out tri );
			if ( t >= 0 && tIn + t < tBest )
			{
				tBest = tIn + t;
				Vector3 lc;
				Vector3 Lw = Rg.rgwLightAt( X, out lc );
				solidCol = Rg.rgwMissileShade( meshes, tri, d2, new Vector3( Lw.Dot( r ), Lw.Dot( u ), Lw.Dot( f ) ), lc );
				solid = true;
			}
		}

		Vector3 glow = Vector3.Zero;
		bool mine = Slot == Players.Local;

		// ---- the bolts: glowing streaks along the way they were fired, red from you, green from the others
		Vector3 tint = mine ? new Vector3( 1, 0.1f, 0.06f ) : new Vector3( 0.15f, 1, 0.2f );
		Vector3 core = mine ? new Vector3( 1, 0.85f, 0.85f ) : new Vector3( 0.85f, 1, 0.85f );
		for ( int k = 0; k < BOLTS; k++ )
		{
			if ( BoltV[k].w < 0.5f || BoltV[k].w > 1.5f ) continue;
			float age = now - BoltN[k].w;
			if ( age < 0 || age > BOLT_LIFE ) continue;
			Vector3 head = (BoltP[k].xyz + BoltV[k].xyz * (lag * UNIT) - o) / UNIT;
			if ( age < 0.07f )
			{
				// the muzzle flash, where it left the barrel
				Vector3 tip = head - BoltV[k].xyz * age;
				float tt = tip.Dot( d );
				if ( tt > 0 && tt < tBest )
				{
					float dm = (d * tt - tip).Length;
					float w = MathF.Max( 0.06f, pixel * tt * 1.5f );
					glow += new Vector3( 1, 0.45f, 0.3f ) * (Gauss( dm * dm, w * w ) * 6 * (1 - age / 0.07f));
				}
			}
			Vector3 axis = -BoltF[k].xyz.Normal;
			// 1.6 long, but just out of the barrel reaching back to the muzzle
			float len = MathF.Min( BOLT_SPEED * age, MathF.Max( 3, 12 - age * 120 ) );
			float miss, along;
			float t = RaySegment( d, head, axis, len, out miss, out along );
			if ( t < 0 || t > tBest ) continue;
			float thick = MathF.Max( 0.012f + t * 0.0012f, pixel * t * 0.8f );
			float fade = smoothstep( BOLT_LIFE, BOLT_LIFE - 0.3f, age );
			float m2 = miss * miss;
			glow += (core * Gauss( m2, thick * thick * 0.25f ) * 4 + tint * Gauss( m2, thick * thick * 4 ) * 2) * fade;
		}

		// ---- the missiles' motors, and missiles going off
		for ( int k = 0; k < MISSILES; k++ )
		{
			int st = (int)(MisV[k].w + 0.5f);
			if ( st == 3 )
			{
				float age = now - MisT[k].w;
				if ( age < 0 || age > 1.6f ) continue;
				Vector3 c = (MisP[k].xyz - o) / UNIT;
				float t = c.Dot( d );
				if ( t < 0 ) continue;
				float miss = (d * MathF.Min( t, tBest ) - c).Length;
				float R = 0.4f + 2.4f * (1 - MathF.Exp( -age * 5 ));
				Vector3 fire = mix( new Vector3( 1, 0.95f, 0.85f ) * 8, new Vector3( 1, 0.5f, 0.15f ) * 3, smoothstep( 0, 0.25f, age ) );
				fire = mix( fire, new Vector3( 0.3f, 0.07f, 0.03f ), smoothstep( 0.25f, 1.4f, age ) );
				glow += fire * Gauss( miss * miss, R * R * 0.3f ) * (1 - smoothstep( 0.7f, 1.6f, age ));
				glow += new Vector3( 1, 0.92f, 0.85f ) * (MathF.Exp( -age * 14 ) * Gauss( miss * miss, 6 ) * 5);
				continue;
			}
			if ( st != 1 ) continue;
			float mage = now - MisN[k].w;
			float burn = smoothstep( MISSILE_DROP, MISSILE_DROP + 0.1f, mage );
			if ( burn <= 0 ) continue;
			Vector3 f = MisF[k].xyz;
			Vector3 tail = (MisP[k].xyz + MisV[k].xyz * (lag * UNIT) - o) / UNIT - f * (MISSILE_LENGTH * 0.5f);
			float flick = 0.8f + 0.2f * MathF.Sin( now * 70 + k * 3 ) * MathF.Sin( now * 43 + k );
			float plume = 0.9f * flick;
			// the flame: a plume out of the nozzle, white-hot at its root, orange and narrowing along it
			float pm, pa;
			float ts = RaySegment( d, tail, -f, plume, out pm, out pa );
			if ( ts > 0 && ts < tBest )
			{
				float a = pa / plume;
				float w = MathF.Max( 0.045f * (1 - 0.6f * a), pixel * ts * 0.7f );
				glow += mix( new Vector3( 1, 0.9f, 0.7f ) * 7, new Vector3( 1, 0.4f, 0.1f ) * 2.5f, a ) * (Gauss( pm * pm, w * w ) * (1 - a) * burn);
			}
			// and a glow round the nozzle that still shows from far off
			float tn = tail.Dot( d );
			if ( tn > 0 && tn < tBest + 1 )
			{
				float miss = (d * tn - tail).Length;
				float w = MathF.Max( pixel * tn * 1.2f, 0.05f );
				glow += (new Vector3( 1, 0.85f, 0.6f ) * Gauss( miss * miss, w * w ) * 3
				       + new Vector3( 1, 0.45f, 0.15f ) * Gauss( miss * miss, w * w * 9 ) * 1.2f) * (burn * flick);
			}
		}

		// ---- this player's ship blowing up: a flash, a fireball, a shock shell and burning debris
		{
			float age = now - BoomP.w;
			if ( age >= 0 && age < 3.5f )
			{
				Vector3 P = (BoomP.xyz + BoomV.xyz * (age * UNIT) - o) / UNIT;
				float t = P.Dot( d );
				if ( t > 0 )
				{
					float miss = (d * MathF.Min( t, tBest ) - P).Length;
					float R = 0.5f + 3.4f * (1 - MathF.Exp( -age * 3 ));
					Vector3 fire = mix( new Vector3( 1, 0.95f, 0.85f ) * 9, new Vector3( 1, 0.5f, 0.15f ) * 3.5f, smoothstep( 0, 0.35f, age ) );
					fire = mix( fire, new Vector3( 0.35f, 0.08f, 0.03f ), smoothstep( 0.35f, 2.2f, age ) );
					float ball = Gauss( miss * miss, R * R * 0.3f ) * (1 - smoothstep( 0.9f, 3, age ));
					float flash = MathF.Exp( -age * 10 ) * Gauss( miss * miss, 9 ) * 6;
					float rs = age * 14;
					float sw = 0.25f + age * 0.4f;
					float shell = Gauss( (miss - rs) * (miss - rs), sw * sw ) * MathF.Exp( -age * 2 ) * 0.6f * (miss < rs + 3 ? 1 : 0);
					glow += fire * ball + new Vector3( 1, 0.92f, 0.85f ) * flash + new Vector3( 0.6f, 0.75f, 1 ) * shell;
				}
				for ( int i = 0; i < 16; i++ )
				{
					Vector3 h = Hash33( new Vector3( Slot * 3.1f + 0.7f, i * 1.7f, fract( BoomP.w * 0.1f ) * 50 ) );
					Vector3 dir = (h - 0.5f).Normal;
					Vector3 sp = P + dir * ((5 + 14 * h.x) * (1 - MathF.Exp( -age * 1.5f )) / 1.5f);
					float tsp = sp.Dot( d );
					if ( tsp < 0 || tsp > tBest ) continue;
					float dd = (d * tsp - sp).Length;
					float w = MathF.Max( pixel * tsp * 1.3f, 0.025f );
					glow += new Vector3( 1, 0.6f, 0.25f ) * (Gauss( dd * dd, w * w ) * 3 * (1 - smoothstep( 0.6f, 2.5f, age + h.y )));
				}
			}
		}

		// ---- flares: hot white points drifting off behind the ship that let them go
		for ( int b = 0; b < BURSTS; b++ )
		{
			float age = now - FlP[b].w;
			if ( age < 0 || age > FLARE_LIFE ) continue;
			for ( int i = 0; i < FLARES_PER_BURST; i++ )
			{
				if ( age < i * FLARE_STAGGER ) continue;
				Vector3 p = (FlarePos( b, i, age ) - o) / UNIT;
				float t = p.Dot( d );
				if ( t < 0 || t > tBest ) continue;
				float miss = (d * t - p).Length;
				float life = age - i * FLARE_STAGGER;
				float k = (1 - smoothstep( FLARE_LIFE - 1.2f, FLARE_LIFE, age )) * (0.75f + 0.25f * MathF.Sin( now * 53 + i * 7 + b ));
				float w = MathF.Max( pixel * t * 1.1f, 0.04f );
				glow += (new Vector3( 1, 0.95f, 0.85f ) * Gauss( miss * miss, w * w ) * 7
				       + new Vector3( 1, 0.55f, 0.25f ) * Gauss( miss * miss, w * w * 25 ) * 0.9f) * k * MathF.Min( life * 8, 1 );
			}
		}

		// ---- smoke: the missiles' trails, the real path, spreading and fading as they age
		float smoke = 0;
		for ( int k = 0; k < MISSILES; k++ )
		{
			if ( TrailB[k].w <= 0 ) continue;
			Vector3 oc = o - TrailB[k].xyz;
			float sb = oc.Dot( d );
			float sc = oc.Dot( oc ) - TrailB[k].w * TrailB[k].w;
			if ( sc > 0 && (sb > 0 || sb * sb < sc) ) continue;
			for ( int i = 0; i < TRAIL; i++ )
			{
				Vector4 A = TrailAt( k, i );
				Vector4 B = TrailAt( k, (i + 1) % TRAIL );
				if ( A.w < MisN[k].w || B.w <= A.w || B.w - A.w > 2.5f * TRAIL_DT ) continue;
				if ( now - B.w > SMOKE_LIFE ) continue;
				Vector3 a = (A.xyz - o) / UNIT;
				Vector3 ab = (B.xyz - A.xyz) / UNIT;
				float len = ab.Length;
				if ( len < 1e-4f ) continue;
				float miss, along;
				float t = RaySegment( d, a, ab / len, len, out miss, out along );
				if ( t < 0 || t > tBest ) continue;
				float age = now - mix( A.w, B.w, along / len );
				float spread = 0.1f + 1.1f * (age / SMOKE_LIFE) + pixel * t * 0.7f;
				float fade = MathF.Max( 1 - age / SMOKE_LIFE, 0 );
				smoke = MathF.Max( smoke, Gauss( miss * miss, spread * spread ) * fade * fade * 0.5f * MathF.Min( 0.35f / spread, 1 ) );
			}
		}

		if ( !solid && smoke <= 0 && glow.Dot( glow ) < 1e-10f ) return false;
		Vector3 baseCol = solid ? solidCol : color;
		baseCol = mix( baseCol, new Vector3( 0.16f, 0.16f, 0.17f ), smoke );
		color = baseCol + glow;
		if ( solid ) hitT = tBest * UNIT;
		return true;
	}
}
