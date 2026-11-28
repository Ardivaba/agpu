using static Sandbox.Gpu.Glsl;

[Title( "Ordnance" ), Category( "Base Defense" ), Icon( "local_fire_department" ), Order( 96 )]
public sealed class Ordnance : GpuComponent
{
	public const int Rounds = 32, Shells = 8, Blasts = 8, Scars = 16, Lamps = 12, Spits = 8;
	public const int Pistol = 0, Rifle = 1, Sentry = 2;
	public const int Lobbed = 1, Flying = 2, Spent = 3;
	public const float TrailLife = 2.2f, BlastLife = 2.6f, ScarLife = 70f, Gravity = 9.8f;
	const int Sparks = 14, Steps = 8;

	/// <summary>Fires every kind on a timer: 1 all of them in turn, 2 one blast, 3 everything at once. F9 steps through.</summary>
	[Property] public int Test { get; set; }
	[Property] public float SoundRange { get; set; } = 14000f;

	[Local] public bool Started;
	[Local] public int Mode;
	[Local] public float TestClock;
	[Local] public int TestStep;

	[Local] public int RoundNext;
	[Local, Size( Rounds )] public Vector3[] RoundFrom;
	[Local, Size( Rounds )] public Vector4[] RoundTo;
	[Local, Size( Rounds )] public float[] RoundAt;
	[Local, Size( Rounds )] public int[] RoundLanded;
	[Local, Size( 2 )] public float[] Heard;

	[Local, Size( Shells )] public int[] ShellKind;
	[Local, Size( Shells )] public Vector3[] ShellFrom;
	[Local, Size( Shells )] public Vector3[] ShellTo;
	[Local, Size( Shells )] public Vector4[] ShellSpec;

	[Local] public int BlastNext;
	[Local, Size( Blasts )] public Vector4[] BlastAt;
	[Local, Size( Blasts )] public float[] BlastTime;
	[Local] public int ScarNext;
	[Local, Size( Scars )] public Vector4[] Scar;

	[Local] public int SpitsLive;
	[Local, Size( Spits )] public Vector4[] SpitAt;
	[Local, Size( Spits )] public Vector3[] SpitWas;
	[Local] public int RoundsLive;
	[Local] public float Clock;
	[Local] public int ShellsLive;
	[Local] public int BlastsLive;
	[Local] public int ScarsLive;
	[Local] public float Shake;
	[Local, Size( Lamps )] public Vector4[] LampAt;
	[Local, Size( Lamps )] public Vector4[] LampTint;
	[Local, Size( Lamps )] public float[] LampSource;

	public static float RoundSpeed( int kind ) => kind == Rifle ? 105f : kind == Sentry ? 95f : 80f;
	public static Vector3 Lob( Vector3 from, Vector3 to, float flight, float s ) => mix( from, to, s ) + new Vector3( 0f, Gravity * flight * flight * 0.5f * s * (1f - s), 0f );

	[Message]
	public void Bullet( Vector3 from, Vector3 to, int kind )
	{
		int slot = RoundNext % Rounds;
		RoundNext++;
		RoundFrom[slot] = from; RoundTo[slot] = new Vector4( to, kind ); RoundAt[slot] = Clock; RoundLanded[slot] = 0;
		int which = kind == Pistol ? 0 : 1;
		if ( Clock - Heard[which] < 0.05f ) return;
		Heard[which] = Clock;
		uint seed = Random.Hash( (uint)RoundNext, 77u );
		if ( kind != Pistol ) Vol.PlayAt( BaseSounds.Rifle + RoundNext % BaseSounds.RifleCount, Isl.ToSbox( from ), kind == Sentry ? 0.5f : 0.6f, (kind == Sentry ? 0.74f : 0.93f) + 0.14f * Random.Float( seed ), SoundRange );
		else Vol.PlayAt( BaseSounds.Pistol + RoundNext % BaseSounds.PistolCount, Isl.ToSbox( from ), 0.5f, 0.93f + 0.14f * Random.Float( seed ), SoundRange );
	}

	int FreeShell()
	{
		int slot = 0;
		float oldest = 1e9f;
		for ( int i = 0; i < Shells; i++ )
		{
			if ( ShellKind[i] == 0 ) return i;
			if ( ShellKind[i] == Spent && ShellSpec[i].x < oldest ) { oldest = ShellSpec[i].x; slot = i; }
		}
		return slot;
	}

	[Message]
	public void Grenade( Vector3 from, Vector3 to, float flight, float radius, float damage )
	{
		int slot = FreeShell();
		if ( ShellKind[slot] == Lobbed || ShellKind[slot] == Flying ) Detonate( slot );
		ShellKind[slot] = Lobbed; ShellFrom[slot] = from; ShellTo[slot] = to; ShellSpec[slot] = new Vector4( Clock, max( flight, 0.05f ), radius, damage );
		Vol.PlayAt( BaseSounds.GrenadeLaunch + slot % BaseSounds.GrenadeLaunchCount, Isl.ToSbox( from ), 0.8f, 0.95f + 0.1f * Random.Float( Random.Hash( (uint)Time.Tick, (uint)slot ) ), SoundRange );
	}

	[Message]
	public void Rocket( Vector3 from, Vector3 to, float speed, float radius, float damage )
	{
		int slot = FreeShell();
		if ( ShellKind[slot] == Lobbed || ShellKind[slot] == Flying ) Detonate( slot );
		ShellKind[slot] = Flying; ShellFrom[slot] = from; ShellTo[slot] = to; ShellSpec[slot] = new Vector4( Clock, max( length( to - from ) / max( speed, 1f ), 0.05f ), radius, damage );
		Vol.PlayAt( BaseSounds.RocketLaunch + slot % BaseSounds.RocketLaunchCount, Isl.ToSbox( from ), 0.9f, 0.95f + 0.1f * Random.Float( Random.Hash( (uint)Time.Tick, (uint)slot ) ), SoundRange * 1.5f );
	}

	[Message]
	public void Explode( Vector3 at, float radius )
	{
		int slot = BlastNext % Blasts;
		BlastNext++;
		at.y = max( at.y, 0.05f );
		BlastAt[slot] = new Vector4( at, radius ); BlastTime[slot] = Clock;
		if ( at.y < 2.5f ) { Scar[ScarNext % Scars] = new Vector4( at.x, at.z, radius * 0.62f, Clock ); ScarNext++; }
		float pitch = 0.9f + 0.2f * Random.Float( Random.Hash( (uint)BlastNext, 5u ) );
		if ( radius >= 4.5f ) Vol.PlayAt( BaseSounds.ExplosionBig + BlastNext % BaseSounds.ExplosionBigCount, Isl.ToSbox( at ), 1f, pitch, SoundRange * 3f );
		else Vol.PlayAt( BaseSounds.Explosion + BlastNext % BaseSounds.ExplosionCount, Isl.ToSbox( at ), 0.95f, pitch * (1.25f - 0.06f * radius), SoundRange * 2.5f );
		float far = length( Isl.FromSbox( Camera.Main.WorldPosition ) - at );
		Shake = min( Shake + radius * 9f / max( far, 8f ), 1f );
	}

	void Detonate( int slot )
	{
		var spec = ShellSpec[slot];
		Explode( ShellTo[slot], spec.z );
		var horde = Scene.First<Horde>();
		if ( horde.IsValid() && spec.w > 0f ) horde.Blast( ShellTo[slot], spec.z, spec.w );
	}

	void RunTest( float dt )
	{
		if ( sgKeyPressed( 120 ) > 0.5f ) { Mode = (Mode + 1) % 4; TestClock = 0f; TestStep = 0; }
		if ( Mode == 0 ) return;
		float was = TestClock;
		TestClock += dt;
		var deck = new Vector3( 2.5f, 3.2f * 2f + 1.3f, 0f );
		if ( Mode == 1 )
		{
			float t = TestClock % 4f, before = was % 4f;
			if ( before > t ) before = -1f;
			if ( (int)(t / 0.12f) != (int)(before / 0.12f) )
			{
				TestStep++;
				uint seed = Random.Hash( (uint)TestStep, 9u );
				var aim = new Vector3( 13f + 9f * Random.Float( seed ), 1.2f, -9f + 18f * Random.Float( seed + 1u ) );
				Bullet( deck + new Vector3( 0f, -3.2f * (TestStep % 2), -2f + (TestStep % 3) * 2f ), aim, TestStep % 2 );
			}
			if ( before < 0.4f && t >= 0.4f ) Grenade( deck, new Vector3( 15f, 0f, 5f ), 1.3f, 3.5f, 60f );
			if ( before < 1f && t >= 1f ) Rocket( deck + new Vector3( 0f, 0f, -2f ), new Vector3( 19f, 0.6f, -6f ), 26f, 5f, 120f );
			if ( before < 2.9f && t >= 2.9f ) Explode( new Vector3( 11f, 0f, -1f ), 4f );
		}
		else if ( Mode == 2 )
		{
			float t = TestClock % 5f, before = was % 5f;
			if ( before > t ) before = -1f;
			for ( int k = 0; k < 7; k++ )
			{
				float when = 3f - (k == 0 ? 2.8f : k == 1 ? 1.6f : k == 2 ? 0.8f : k == 3 ? 0.4f : k == 4 ? 0.2f : k == 5 ? 0.1f : 0.03f);
				if ( before < when && t >= when ) Explode( new Vector3( 9f + (k - 3) * 3.9f, 0f, 9f - (k - 3) * 3.9f ), k == 3 ? 5f : 3.5f );
			}
			if ( before < 2.35f && t >= 2.35f ) Grenade( deck, new Vector3( 17f, 0f, -3f ), 1.3f, 3.5f, 60f );
			if ( before < 2.55f && t >= 2.55f ) Rocket( deck + new Vector3( 0f, 0f, -2f ), new Vector3( 22f, 0.6f, -12f ), 26f, 5f, 120f );
			if ( t > 2.8f && t < 3.2f )
			{
				TestStep++;
				Bullet( deck + new Vector3( 0f, -3.2f * (TestStep % 2), -2f + (TestStep % 3) * 2f ), new Vector3( 20f, 1.2f, 2f - 3f * (TestStep % 4) ), TestStep % 2 );
			}
		}
		else
		{
			float t = TestClock % 1.5f, before = was % 1.5f;
			if ( before > t ) before = -1f;
			if ( (int)(t / 0.04f) != (int)(before / 0.04f) )
			{
				TestStep++;
				uint seed = Random.Hash( (uint)TestStep, 9u );
				Bullet( deck + new Vector3( 0f, 0f, -2f + (TestStep % 5) ), new Vector3( 12f + 12f * Random.Float( seed ), 1.2f, -10f + 20f * Random.Float( seed + 1u ) ), TestStep % 2 );
			}
			if ( before < 0.2f && t >= 0.2f )
			{
				for ( int i = 0; i < 6; i++ ) Grenade( deck, new Vector3( 11f + 2.5f * (i % 3), 0f, -4f + 7f * (i / 3) ), 0.9f + 0.05f * i, 3.5f, 60f );
				Rocket( deck + new Vector3( 0f, 0f, -2f ), new Vector3( 20f, 0.6f, -7f ), 24f, 5f, 120f );
				Rocket( deck + new Vector3( 0f, 0f, 2f ), new Vector3( 21f, 0.6f, 8f ), 24f, 5f, 120f );
			}
		}
	}

	protected override void OnUpdate()
	{
		Clock = Time.Now;
		float now = Clock, dt = min( Time.Delta, 0.05f );
		if ( !Started )
		{
			Started = true; Mode = Test;
			for ( int i = 0; i < Rounds; i++ ) { RoundAt[i] = -100f; RoundLanded[i] = 1; }
			for ( int i = 0; i < Blasts; i++ ) BlastTime[i] = -100f;
			for ( int i = 0; i < Scars; i++ ) Scar[i] = new Vector4( 0f, 0f, 0f, -1000f );
			Heard[0] = -100f; Heard[1] = -100f;
		}
		RunTest( dt );
		Shake = max( Shake - dt * 2.6f, 0f );

		int shells = 0;
		for ( int i = 0; i < Shells; i++ )
		{
			if ( ShellKind[i] == 0 ) continue;
			var spec = ShellSpec[i];
			if ( ShellKind[i] == Spent ) { if ( now > spec.x + spec.y + TrailLife ) ShellKind[i] = 0; }
			else if ( now >= spec.x + spec.y ) { Detonate( i ); ShellKind[i] = ShellKind[i] == Flying ? Spent : 0; }
			if ( ShellKind[i] != 0 ) shells++;
		}
		ShellsLive = shells;

		int rounds = 0;
		for ( int i = 0; i < Rounds; i++ )
		{
			float age = now - RoundAt[i];
			if ( age > 1.2f ) continue;
			rounds++;
			var to = RoundTo[i];
			var end = new Vector3( to.x, to.y, to.z );
			if ( RoundLanded[i] == 0 && age >= length( end - RoundFrom[i] ) / RoundSpeed( (int)to.w ) )
			{
				RoundLanded[i] = 1;
				if ( i % 2 == 0 ) Vol.PlayAt( BaseSounds.ImpactFlesh + i % BaseSounds.ImpactFleshCount, Isl.ToSbox( end ), 0.35f, 0.9f + 0.25f * Random.Float( Random.Hash( (uint)i, (uint)RoundNext ) ), SoundRange * 0.6f );
			}
		}
		RoundsLive = rounds;

		int spits = 0;
		var horde = Scene.First<Horde>();
		if ( horde.IsValid() )
		{
			float period = Horde.Period( Horde.Spitter ), tall = Horde.Height( Horde.Spitter ), girth = Horde.Radius( Horde.Spitter );
			for ( int i = 0; i < horde.Used && spits < Spits; i++ )
			{
				if ( horde.Kind[i] != Horde.Spitter || horde.State[i] != Horde.Attacking ) continue;
				float clock = horde.Clock[i], flown = (clock - period * floor( clock / period ) - (period * Horde.StrikeAt - Horde.SpitFlight)) / Horde.SpitFlight;
				if ( flown <= 0f || flown > 1.7f ) continue;
				var aim = horde.Aim[i];
				var mouth = horde.Feet( i ) + new Vector3( 0f, tall - girth, 0f );
				var toward = new Vector3( aim.x, 0f, aim.y ) * aim.w;
				float f = min( flown, 1f ), g = max( f - 0.2f, 0f );
				SpitAt[spits] = new Vector4( mouth + toward * f + new Vector3( 0f, 2.2f * f * (1f - f) - (tall - 1.2f) * f, 0f ), flown );
				SpitWas[spits] = mouth + toward * g + new Vector3( 0f, 2.2f * g * (1f - g) - (tall - 1.2f) * g, 0f );
				spits++;
			}
		}
		SpitsLive = spits;

		int blasts = 0, scars = 0;
		for ( int i = 0; i < Blasts; i++ ) if ( now - BlastTime[i] < BlastLife ) blasts++;
		for ( int i = 0; i < Scars; i++ ) if ( now - Scar[i].w < ScarLife ) scars++;
		BlastsLive = blasts; ScarsLive = scars;

		int lamps = 0, shadowed = 0;
		for ( int back = 0; back < Blasts && lamps < 6; back++ )
		{
			int i = (BlastNext + Blasts * 2 - 1 - back) % Blasts;
			float age = now - BlastTime[i];
			if ( age < 0f || age > 1.1f ) continue;
			var at = BlastAt[i];
			float power = (exp( -age * 6.5f ) * 24f + max( 1f - age / 1.1f, 0f ) * 1.6f) * (0.5f + at.w * 0.14f);
			LampAt[lamps] = new Vector4( at.x, at.y + 0.9f + at.w * 0.22f * (1f - exp( -age * 5f )), at.z, clamp( at.w * 6.5f, 14f, 34f ) * (0.45f + 0.55f * exp( -age * 2.5f )) );
			LampTint[lamps] = new Vector4( 1f, 0.6f - 0.18f * min( age * 2f, 1f ), 0.26f - 0.14f * min( age * 2f, 1f ), power );
			LampSource[lamps] = age < 0.55f && shadowed < 2 ? 0.45f : 0f;
			if ( LampSource[lamps] > 0f ) shadowed++;
			lamps++;
		}
		for ( int i = 0; i < Shells && lamps < 9; i++ )
		{
			if ( ShellKind[i] != Flying ) continue;
			var spec = ShellSpec[i];
			var at = mix( ShellFrom[i], ShellTo[i], clamp( (now - spec.x) / spec.y, 0f, 1f ) ) - normalize( ShellTo[i] - ShellFrom[i] ) * 0.5f;
			LampAt[lamps] = new Vector4( at, 10f ); LampTint[lamps] = new Vector4( 1f, 0.58f, 0.22f, 7f ); LampSource[lamps] = 0.2f;
			lamps++;
		}
		for ( int back = 0; back < 6 && lamps < Lamps; back++ )
		{
			int i = (RoundNext + Rounds * 2 - 1 - back) % Rounds;
			float age = now - RoundAt[i];
			if ( age < 0f || age > 0.1f ) continue;
			var to = RoundTo[i];
			var ahead = normalize( new Vector3( to.x, to.y, to.z ) - RoundFrom[i] );
			LampAt[lamps] = new Vector4( RoundFrom[i] + ahead * 0.7f + new Vector3( 0f, 0.3f, 0f ), to.w > 0.5f ? 11f : 9f );
			LampTint[lamps] = new Vector4( 1f, 0.72f, 0.36f, (to.w > 0.5f ? 8f : 6f) * (1f - age / 0.1f) );
			LampSource[lamps] = 0.15f;
			lamps++;
		}
		for ( int i = lamps; i < Lamps; i++ ) { LampTint[i] = Vector4.Zero; LampAt[i] = Vector4.Zero; LampSource[i] = 0f; }
	}

	static Vector3 Near( Vector3 eye, Vector3 rd, Vector3 a, Vector3 b )
	{
		var u = b - a; var w = eye - a;
		float bb = dot( rd, u ), c = dot( u, u ), d = dot( rd, w ), e = dot( u, w ), den = c - bb * bb;
		float s = den < 1e-6f ? 0f : clamp( (e - bb * d) / den, 0f, 1f );
		float t = max( bb * s - d, 0f );
		return new Vector3( length( eye + rd * t - (a + u * s) ), t, s );
	}

	static float Hash( Vector3 p )
	{
		p = fract( p * 0.3183099f + new Vector3( 0.1f, 0.2f, 0.3f ) ) * 17f;
		return fract( p.x * p.y * p.z * (p.x + p.y + p.z) );
	}

	static float Noise( Vector3 x )
	{
		var i = floor( x ); var f = fract( x );
		f = f * f * (new Vector3( 3f, 3f, 3f ) - f * 2f);
		float a = mix( mix( Hash( i ), Hash( i + new Vector3( 1f, 0f, 0f ) ), f.x ), mix( Hash( i + new Vector3( 0f, 1f, 0f ) ), Hash( i + new Vector3( 1f, 1f, 0f ) ), f.x ), f.y );
		float b = mix( mix( Hash( i + new Vector3( 0f, 0f, 1f ) ), Hash( i + new Vector3( 1f, 0f, 1f ) ), f.x ), mix( Hash( i + new Vector3( 0f, 1f, 1f ) ), Hash( i + new Vector3( 1f, 1f, 1f ) ), f.x ), f.y );
		return mix( a, b, f.z );
	}

	static float Billow( Vector3 x ) => Noise( x ) * 0.65f + Noise( x * 2.3f + new Vector3( 7.1f, 3.3f, 1.7f ) ) * 0.35f;

	static Vector3 Fire( float heat )
	{
		var ember = new Vector3( 0.85f, 0.1f, 0.015f ); var flame = new Vector3( 1f, 0.33f, 0.04f ); var core = new Vector3( 1f, 0.66f, 0.22f );
		return heat < 0.5f ? mix( ember, flame, heat * 2f ) : mix( flame, core, heat * 2f - 1f );
	}

	Vector3 Lit( Vector3 p )
	{
		var sum = new Vector3( 0.035f, 0.045f, 0.07f );
		for ( int i = 0; i < Loop.Rolled( Lamps ); i++ )
		{
			var tint = LampTint[i];
			if ( tint.w <= 0f ) continue;
			var at = LampAt[i];
			var d = new Vector3( at.x, at.y, at.z ) - p;
			float window = max( 1f - dot( d, d ) / (at.w * at.w), 0f );
			sum += new Vector3( tint.x, tint.y, tint.z ) * (tint.w * window * window * 0.22f);
		}
		return min( sum, new Vector3( 1.5f, 1.5f, 1.5f ) );
	}

	[Draw( After = Stage.Lighting )]
	Color Effects( in ScreenPixel px )
	{
		if ( !Started || RoundsLive + ShellsLive + BlastsLive + ScarsLive + SpitsLive == 0 ) return px.Color;
		var fx = Scene.First<SyntyEffects>();
		if ( fx.IsValid() && fx.OrdnanceOff ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		var p = eye + rd * depth;
		var col = px.Color.Rgb;
		float now = Clock;
		float grain = Hash( new Vector3( px.Pixel.x, px.Pixel.y, 0.5f ) );

		// the air a blast pushes out bends what is seen through it
		if ( BlastsLive > 0 )
		{
			for ( int i = 0; i < Loop.Rolled( Blasts ); i++ )
			{
				float age = now - BlastTime[i];
				if ( age < 0f || age > 0.45f ) continue;
				var at = BlastAt[i];
				var centre = new Vector3( at.x, at.y, at.z );
				float along = dot( centre - eye, rd );
				if ( along < 0f || along > depth + at.w ) continue;
				float off = length( eye + rd * along - centre ), front = at.w * 2.4f * (1f - exp( -age * 7f )), wide = 0.25f + at.w * 0.12f;
				float band = exp( -(off - front) * (off - front) / (wide * wide) ) * (1f - age / 0.45f);
				if ( band < 0.01f ) continue;
				var push = px.Uv - Render.WorldToScreen( Isl.ToSbox( centre ) );
				col = Scene.Color.Sample( px.Uv - push / max( length( push ), 1e-4f ) * (band * 0.012f) ).Rgb * (1f + band * 0.25f);
			}
		}

		// what blasts leave on the ground: burnt earth, embers dying in it, and the ring racing out
		if ( depth < 1e5f && p.y < 0.3f )
		{
			for ( int i = 0; i < Loop.Rolled( Scars ); i++ )
			{
				var scar = Scar[i];
				float since = now - scar.w;
				if ( since > ScarLife ) continue;
				var d = new Vector2( p.x - scar.x, p.z - scar.y );
				float r = d.Length;
				if ( r > scar.z * 1.5f ) continue;
				float rough = Noise( new Vector3( p.x * 2.1f, scar.w, p.z * 2.1f ) ), fine = Noise( new Vector3( p.x * 9f, 3f, p.z * 9f ) );
				float burnt = (1f - smoothstep( scar.z * 0.45f, scar.z * (0.95f + 0.5f * rough), r )) * (1f - smoothstep( ScarLife * 0.6f, ScarLife, since )) * smoothstep( 0.02f, 0.2f, since );
				col *= 1f - burnt * (0.72f + 0.2f * fine);
				float embers = smoothstep( 0.78f, 0.95f, Noise( new Vector3( p.x * 14f, 1f, p.z * 14f ) ) ) * burnt * exp( -since * 0.55f ) * (0.6f + 0.4f * sin( now * 7f + fine * 30f ));
				col += new Vector3( 1f, 0.32f, 0.05f ) * embers * 2.4f;
			}
			for ( int i = 0; i < Loop.Rolled( Blasts ); i++ )
			{
				float age = now - BlastTime[i];
				if ( age < 0f || age > 0.6f ) continue;
				var at = BlastAt[i];
				if ( at.y > 2.5f ) continue;
				float r = length( new Vector2( p.x - at.x, p.z - at.z ) ), front = at.w * 1.9f * (1f - exp( -age * 7f )), fade = 1f - age / 0.6f;
				float edge = exp( -(r - front) * (r - front) / 0.12f ), dust = smoothstep( front - 2.2f, front, r ) * (1f - smoothstep( front, front + 0.3f, r ));
				col += new Vector3( 1f, 0.7f, 0.42f ) * edge * fade * fade * fade * 0.5f;
				col = mix( col, new Vector3( 0.34f, 0.29f, 0.22f ) * (Lit( p ) + new Vector3( 0.1f, 0.1f, 0.1f )), dust * fade * 0.5f * (0.5f + 0.5f * Noise( new Vector3( p.x * 1.7f, age * 3f, p.z * 1.7f ) )) );
			}
		}

		// rounds: a streak, a flash at the muzzle, a spit of sparks where they land
		if ( RoundsLive > 0 )
		{
			for ( int i = 0; i < Loop.Rolled( Rounds ); i++ )
			{
				float age = now - RoundAt[i];
				if ( age < 0f || age > 1.2f ) continue;
				var from = RoundFrom[i];
				var to4 = RoundTo[i];
				var to = new Vector3( to4.x, to4.y, to4.z );
				int kind = (int)(to4.w + 0.5f);
				bool rifle = kind != Pistol;
				float speed = RoundSpeed( kind ), run = length( to - from ), flown = age * speed, streak = kind == Rifle ? 15f : kind == Sentry ? 12f : 9f;
				var along = (to - from) / max( run, 0.01f );
				float trail = exp( -age * 7.5f );
				if ( trail > 0.03f )
				{
					var line = Near( eye, rd, from, from + along * min( flown, run ) );
					if ( line.y < depth + 0.3f )
					{
						float thin = (kind == Rifle ? 0.011f : kind == Sentry ? 0.014f : 0.01f) + line.y * 0.0007f;
						var tone = kind == Sentry ? new Vector3( 1f, 0.3f, 0.14f ) : kind == Rifle ? new Vector3( 1f, 0.72f, 0.34f ) : new Vector3( 1f, 0.82f, 0.56f );
						col += tone * (exp( -line.x * line.x / (thin * thin) ) * 3.4f + exp( -line.x * line.x / (thin * thin * 28f) ) * 0.35f) * trail;
					}
				}
				if ( flown < run + streak )
				{
					var c = Near( eye, rd, from + along * clamp( flown - streak, 0f, run ), from + along * min( flown, run ) );
					if ( c.y < depth + 0.3f )
					{
						float wide = (kind == Rifle ? 0.02f : kind == Sentry ? 0.022f : 0.02f) + c.y * 0.0011f;
						var hot = kind == Rifle ? new Vector3( 1f, 0.85f, 0.45f ) : kind == Sentry ? new Vector3( 1f, 0.34f, 0.18f ) : new Vector3( 1f, 0.93f, 0.74f );
						var glow = kind == Rifle ? new Vector3( 1f, 0.45f, 0.12f ) * 0.75f : kind == Sentry ? new Vector3( 1f, 0.1f, 0.03f ) * 1.1f : new Vector3( 1f, 0.6f, 0.3f ) * 0.65f;
						float core = exp( -c.x * c.x / (wide * wide) ), halo = exp( -c.x * c.x / (wide * wide * 30f) );
						col += (hot * core * 9f + glow * halo * 1.2f) * (0.8f + 0.2f * c.z);
					}
				}
				if ( age < 0.05f )
				{
					var m = Near( eye, rd, from, from + along * (rifle ? 0.7f : 0.4f) );
					float burst = 1f - age / 0.05f;
					if ( m.y < depth + 0.5f ) col += new Vector3( 1f, 0.76f, 0.38f ) * exp( -m.x * m.x / ((rifle ? 0.035f : 0.018f) * (0.3f + burst)) ) * 6f * burst;
				}
				float since = age - run / speed;
				if ( since > 0f && since < 0.65f )
				{
					float t = dot( to - eye, rd );
					if ( t > 0f && t < depth + 1.5f )
					{
						var off = eye + rd * t - to;
						if ( dot( off, off ) < 4f )
						{
							col += new Vector3( 1f, 0.7f, 0.32f ) * exp( -dot( off, off ) / 0.022f ) * 9f * max( 1f - since / 0.07f, 0f );
							for ( int k = 0; k < 5; k++ )
							{
								float h = Hash( new Vector3( i * 3.1f, k * 7.7f, 1.3f ) ), g = fract( h * 91.7f );
								var v = new Vector3( cos( h * 6.283f ) * (1.5f + 3.5f * g), 2.5f + 4f * fract( g * 13.1f ), sin( h * 6.283f ) * (1.5f + 3.5f * g) ) - along * 3f;
								var at = to + v * since + new Vector3( 0f, -Gravity * since * since * 0.5f, 0f );
								var s = Near( eye, rd, at - v * 0.02f, at );
								if ( at.y > 0f && s.y < depth + 0.2f ) col += new Vector3( 1f, 0.6f, 0.2f ) * exp( -s.x * s.x / 0.0007f ) * 5.5f * max( 1f - since / (0.18f + 0.22f * g), 0f );
							}
							var lift = off - new Vector3( 0f, 0.3f + since * 0.7f, 0f );
							float swell = 0.2f + 1.2f * sqrt( since );
							col = mix( col, new Vector3( 0.22f, 0.2f, 0.17f ) + col * 0.6f, clamp( (1f - since / 0.65f) * 0.38f * exp( -dot( lift, lift ) / (swell * swell * 0.35f) ) * (t < depth ? 1f : 0.4f), 0f, 0.45f ) );
						}
					}
				}
			}
		}

		// what a spitter throws up: a glob of acid with a tail, bursting where it lands
		for ( int i = 0; i < Loop.Rolled( Spits ); i++ )
		{
			if ( i >= SpitsLive ) break;
			var spit = SpitAt[i];
			var at = new Vector3( spit.x, spit.y, spit.z );
			if ( spit.w <= 1f )
			{
				var c = Near( eye, rd, SpitWas[i], at );
				if ( c.y > depth + 0.3f ) continue;
				float wide = 0.05f + 0.09f * c.z;
				float body = exp( -c.x * c.x / (wide * wide) ) * c.z;
				col = mix( col, new Vector3( 0.1f, 0.22f, 0.03f ), clamp( body * 1.4f, 0f, 0.85f ) );
				col += new Vector3( 0.45f, 1f, 0.2f ) * (body * body * 2.6f + exp( -c.x * c.x / 0.09f ) * c.z * 0.25f);
				continue;
			}
			float since = (spit.w - 1f) * Horde.SpitFlight, reach = dot( at - eye, rd );
			if ( reach < 0f || reach > depth + 1.5f ) continue;
			var off = eye + rd * reach - at;
			if ( dot( off, off ) > 4f ) continue;
			col += new Vector3( 0.5f, 1f, 0.22f ) * exp( -dot( off, off ) / (0.04f + since * 0.6f) ) * 3.5f * max( 1f - since / 0.18f, 0f );
			for ( int k = 0; k < 5; k++ )
			{
				float h = Hash( new Vector3( spit.x * 3.1f + i, k * 7.7f, spit.z * 2.3f ) ), g = fract( h * 91.7f );
				var v = new Vector3( cos( h * 6.283f ) * (1f + 2.5f * g), 1.5f + 3f * fract( g * 13.1f ), sin( h * 6.283f ) * (1f + 2.5f * g) );
				var drop = at + v * since + new Vector3( 0f, -Gravity * since * since * 0.5f, 0f );
				var s = Near( eye, rd, drop - v * 0.03f, drop );
				if ( drop.y > 0f && s.y < depth + 0.2f ) col += new Vector3( 0.45f, 1f, 0.2f ) * exp( -s.x * s.x / 0.0016f ) * 3f * max( 1f - since / 0.33f, 0f );
			}
		}

		// grenades tumbling over, rockets on their flame, and the smoke rockets leave
		if ( ShellsLive > 0 )
		{
			for ( int i = 0; i < Loop.Rolled( Shells ); i++ )
			{
				int kind = ShellKind[i];
				if ( kind == 0 ) continue;
				var spec = ShellSpec[i];
				var from = ShellFrom[i]; var to = ShellTo[i];
				float age = now - spec.x, s = clamp( age / spec.y, 0f, 1f );
				if ( kind == Lobbed )
				{
					var at = Lob( from, to, spec.y, s ); var behind = Lob( from, to, spec.y, max( s - 0.09f / spec.y, 0f ) );
					var c = Near( eye, rd, behind, at );
					if ( c.y > depth + 0.3f ) continue;
					float blink = 0.5f + 0.5f * sin( age * 38f );
					col = mix( col, new Vector3( 0.012f, 0.014f, 0.012f ), exp( -c.x * c.x / 0.006f ) * c.z * 0.9f );
					col += new Vector3( 1f, 0.2f, 0.06f ) * exp( -c.x * c.x / 0.0035f ) * c.z * c.z * (1.2f + 4f * blink) + new Vector3( 0.7f, 0.75f, 0.8f ) * exp( -c.x * c.x / 0.02f ) * (1f - c.z) * 0.05f;
					continue;
				}
				float run = length( to - from ), flown = run * s;
				var dir = (to - from) / max( run, 0.01f );
				var head = from + dir * flown;
				var trail = Near( eye, rd, from, head );
				if ( trail.y < depth + 0.5f && trail.x < 3f )
				{
					float old = age - trail.z * flown / max( run / spec.y, 1f ), life = clamp( 1f - old / TrailLife, 0f, 1f );
					var q = eye + rd * trail.y;
					float curl = Billow( q * 1.7f + new Vector3( 0f, -now * 0.5f, i * 9f ) );
					float wide = 0.1f + 0.55f * sqrt( max( old, 0f ) ) * (0.6f + 0.8f * curl);
					float thick = exp( -trail.x * trail.x / (wide * wide) ) * life * life * (0.35f + 0.65f * curl) * smoothstep( 0f, 0.5f, trail.z * flown );
					if ( thick > 0.004f )
					{
						var hot = new Vector3( 1f, 0.5f, 0.15f ) * (kind == Flying ? exp( -(1f - trail.z) * flown * 0.7f ) * 2.5f : 0f);
						col = mix( col, new Vector3( 0.5f, 0.5f, 0.52f ) * (Lit( q ) * 1.1f + new Vector3( 0.03f, 0.04f, 0.06f )) + hot * 0.5f, clamp( thick * 0.85f, 0f, 0.9f ) );
					}
				}
				if ( kind == Flying )
				{
					var body = Near( eye, rd, head - dir * 0.7f, head );
					if ( body.y < depth + 0.3f )
					{
						float flick = 0.75f + 0.25f * sin( now * 90f + i );
						col = mix( col, new Vector3( 0.05f, 0.06f, 0.05f ), exp( -body.x * body.x / 0.004f ) * step( 0.35f, body.z ) );
						col += new Vector3( 1f, 0.8f, 0.5f ) * exp( -body.x * body.x / 0.006f ) * (1f - body.z) * 16f * flick
							+ new Vector3( 1f, 0.42f, 0.1f ) * exp( -body.x * body.x / 0.12f ) * (1f - body.z) * 1.6f * flick;
					}
				}
			}
		}

		// blasts: the flash, the fireball turning to smoke, what is thrown out of it
		if ( BlastsLive > 0 )
		{
			for ( int i = 0; i < Loop.Rolled( Blasts ); i++ )
			{
				float age = now - BlastTime[i];
				if ( age < 0f || age > BlastLife ) continue;
				var at = BlastAt[i];
				float size = at.w;
				var ground = new Vector3( at.x, at.y, at.z );
				var toward = ground - eye;
				float reach = dot( toward, rd );
				if ( reach < 0f ) continue;
				float miss = length( eye + rd * reach - ground );
				if ( miss > size * 1.4f + 15f ) continue;

				if ( age < 0.16f && reach < depth + size )
					col += new Vector3( 1f, 0.8f, 0.5f ) * exp( -miss * miss / (size * size * 0.1f) ) * 14f * exp( -age * 30f );

				float throwTime = 1.5f;
				if ( age < throwTime && miss < 2f + age * 16f )
				{
					for ( int k = 0; k < Loop.Rolled( Sparks ); k++ )
					{
						float h = Hash( new Vector3( i * 5.3f + BlastTime[i], k * 3.7f, 2.1f ) ), g = fract( h * 57.3f ), u = fract( h * 113.9f );
						float life = 0.45f + 1.05f * u;
						if ( age > life ) continue;
						float out2 = (3f + 9f * g) * sqrt( size * 0.25f );
						var v = new Vector3( cos( h * 6.283f ) * out2, (5f + 9f * fract( g * 7.3f )) * sqrt( size * 0.25f ), sin( h * 6.283f ) * out2 );
						float drag = (1f - exp( -age * 1.4f )) / 1.4f;
						var spark = ground + v * drag + new Vector3( 0f, 0.3f - Gravity * age * age * 0.5f, 0f );
						if ( spark.y < 0f ) continue;
						var s = Near( eye, rd, spark - (v * exp( -age * 1.4f ) + new Vector3( 0f, -Gravity * age, 0f )) * 0.03f, spark );
						if ( s.y > depth + 0.2f ) continue;
						float cool = 1f - age / life, wide = 0.02f + s.y * 0.0012f;
						col += mix( new Vector3( 1f, 0.2f, 0.03f ), new Vector3( 1f, 0.8f, 0.4f ), cool * cool ) * exp( -s.x * s.x / (wide * wide) ) * 9f * cool;
					}
				}

				float fire = size * (0.5f * (1f - exp( -age * 11f )) + 0.08f * age), puff = size * (0.3f + 0.27f * sqrt( age ));
				float heat = exp( -age * 3.2f ), haze = smoothstep( 0.04f, 0.3f, age ) * (1f - smoothstep( BlastLife * 0.25f, BlastLife, age ));
				float bound = max( fire, puff ) * 1.12f;
				var centre = ground + new Vector3( 0f, size * 0.42f * (1f - exp( -age * 3f )) + 0.55f * age, 0f );
				var oc = eye - centre;
				float b = dot( oc, rd ), disc = b * b - (dot( oc, oc ) - bound * bound);
				if ( disc <= 0f ) continue;
				float root = sqrt( disc ), enter = max( -b - root, 0f ), leave = min( -b + root, depth );
				if ( leave <= enter ) continue;
				float stride = (leave - enter) / Steps, clear = 1f;
				var glow = Vector3.Zero;
				var lit = Lit( centre );
				var drift = new Vector3( BlastTime[i] * 3.1f, -age * 0.9f, i * 5.7f );
				for ( int k = 0; k < Steps; k++ )
				{
					var q = eye + rd * (enter + (k + grain) * stride);
					if ( q.y < 0f ) continue;
					var local = q - centre;
					float r = length( local ) / bound;
					float n = Billow( q * (2.6f / sqrt( size )) + drift );
					float body = clamp( (1f - r - age * 0.1f + (n * n * 2f - 0.5f) * (0.8f + 0.25f * age)) * 2.6f, 0f, 1f );
					if ( body <= 0f ) continue;
					float inner = clamp( (1f - length( local ) / max( fire, 0.01f ) + (n - 0.5f) * 0.85f) * 1.8f, 0f, 1f ) * heat;
					float veil = min( body * (haze * 0.75f + heat * 0.9f) * stride * 1.9f / sqrt( size * 0.25f ), 1f );
					var smoke = mix( new Vector3( 0.22f, 0.205f, 0.2f ) * lit * (0.4f + 0.6f * clamp( local.y / bound + 0.5f, 0f, 1f )) * (0.4f + 1.1f * n), Fire( inner ) * 4f, min( inner * 1.4f, 1f ) );
					glow += Fire( min( inner * 1.2f, 1f ) ) * (inner * inner * 16f * stride * clear / max( size * 0.3f, 0.5f ));
					glow += smoke * veil * clear;
					clear *= 1f - veil;
				}
				col = col * clear + glow;
			}
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
