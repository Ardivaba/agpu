using static Sandbox.Gpu.Glsl;

/// <summary>
/// Trails on the ground: the quad's tyre tracks pressed into the sand (they stay), its wet marks and skids on the
/// asphalt (they fade), the walker's footprints. A 1024 x 1024 map of 6 cm texels rides with the world on a torus
/// (a texel is valid only while its stored cell key matches the cell it stands for, so nothing from 60 m away shows
/// through); every frame a kernel stamps each source's run since the last tick as a capsule into the map (the
/// wheels' contacts, a tread of lugs across the track and a crown; a foot as an oval along the stride), keeping the
/// deepest mark, the time of the latest and the ground's height. A screen pass after the ambient occlusion reads the
/// map under every near-level pixel at the ground's height: the sand darkens where it is pressed and its edges take
/// the sun (an emboss from the map's gradient), the asphalt darkens by the mark's wetness, fading over WetFade
/// seconds (a skid four times slower). The switch is in the effects panel (F1).
/// </summary>
[Title( "Synty trails" ), Category( "Synty" ), Icon( "gesture" ), Order( 64 ), RenderOrder( 91 )]
public sealed class SyntyTrails : GpuComponent
{
	public const int Size = 2048;      // texels a side (3 cm: a 61 m window round the player)
	public const int Patch = 24;       // the stamp's patch of texels a side round each source (a tick's run at 20 m/s fits)
	public const int Wheels = 40;      // the wheels of seven four-wheelers (the quad, the car, the supercar, the golf cart, the buggy, the pickup, the APC), two bikes, a tank's two tracks (their front and rear bogies) and the jet's gear
	public const int Wakes = 4;
	public const int Sources = Wheels + 1 + Wakes + 1;   // the wheels, the foot, four wakes (the jet ski, two boats, the floatplane), a shell's scorch

	[Property] public bool Active { get; set; } = true;
	/// <summary>0 sand (pressed tracks that stay), 1 asphalt (wet marks that fade, skids that stay longer).</summary>
	[Property] public int Surface { get; set; } = 0;
	/// <summary>Metres a texel.</summary>
	[Property, Range( 0.02f, 0.2f )] public float Texel { get; set; } = 0.03f;
	/// <summary>How dark a pressed track is (sand), a wet mark or a skid (asphalt).</summary>
	[Property, Range( 0f, 1f )] public float Darkening { get; set; } = 0.35f;
	/// <summary>The sand's emboss: how much its track edges take the sun.</summary>
	[Property, Range( 0f, 3f )] public float Emboss { get; set; } = 1.2f;
	/// <summary>Seconds a wet mark lasts on the asphalt.</summary>
	[Property, Range( 1f, 300f )] public float WetFade { get; set; } = 30f;
	/// <summary>The tyre's half width (metres) and the tread's lug pitch.</summary>
	[Property] public float TyreHalfWidth { get; set; } = 0.12f;
	[Property] public float LugPitch { get; set; } = 0.11f;
	/// <summary>Per texel: x the mark (0..1), y the time it was made, z the ground's height, w the cell key.</summary>
	[Property, Filter( "nearest" ), Wrap( "repeat" )] public Texture Map { get; set; } = "image:trails:2048x2048";

	[Local] public int StampCount;
	// the sources' runs since the last tick, snapshotted in the tick so the stamp kernel sees one consistent pair
	[State, Size( Wheels )] public Vector3[] WheelPrev;
	[State, Size( Wheels )] public Vector3[] WheelCur;
	[State, Size( Wheels )] public int[] WheelOn;
	[State, Size( Wheels )] public float[] WheelSlip;
	/// <summary>Each wheel source's half width (a tyre's, a tank track's).</summary>
	[State, Size( Wheels )] public float[] WheelWidth;
	/// <summary>A shell's blast this tick (SyntyShells): a scorch of this radius round it, foam if on the water.</summary>
	[State] public Vector3 ImpactAt;
	[State] public int ImpactNew;
	[State] public float ImpactRadius;
	[State] public int ImpactWater;
	[State] public Vector3 FootAt;
	[State] public Vector3 FootDir;
	[State] public int FootNew;
	[State] public int FootSeen;
	/// <summary>The craft's wakes (the jet ski, then the boats in order): each stern's run since the last tick on the
	/// water (marks flagged by a height of 1000+), its strength and half width.</summary>
	[State, Size( Wakes )] public Vector3[] WakePrev;
	[State, Size( Wakes )] public Vector3[] WakeCur;
	[State, Size( Wakes )] public int[] WakeOn;
	[State, Size( Wakes )] public int[] WakeWas;
	[State, Size( Wakes )] public float[] WakeStrength;
	[State, Size( Wakes )] public float[] WakeWidth;
	/// <summary>Seconds the wake's foam lasts.</summary>
	[Property, Range( 1f, 30f )] public float WakeFade { get; set; } = 7f;

	protected override void OnFixedUpdate()
	{
		FootNew = 0;
		for ( int k = 0; k < Wakes; k++ ) { WakeWas[k] = WakeOn[k]; WakeOn[k] = 0; }
		int wake = 0;
		foreach ( var j in Scene.All<SyntyJetSki>() )
		{
			if ( wake >= Wakes ) break;
			WakePrev[wake] = WakeWas[wake] != 0 ? WakeCur[wake] : j.WakeAt;
			WakeCur[wake] = j.WakeAt; WakeOn[wake] = j.WakeOn; WakeStrength[wake] = j.WakeStrength; WakeWidth[wake] = 0.6f;
			wake++;
		}
		foreach ( var b in Scene.All<SyntyBoat>() )
		{
			if ( wake >= Wakes ) break;
			WakePrev[wake] = WakeWas[wake] != 0 ? WakeCur[wake] : b.WakeAt;
			WakeCur[wake] = b.WakeAt; WakeOn[wake] = b.WakeOn; WakeStrength[wake] = b.WakeStrength; WakeWidth[wake] = b.WakeWidth;
			wake++;
		}
		foreach ( var pl in Scene.All<SyntyPlane>() )
		{
			if ( wake >= Wakes ) break;
			WakePrev[wake] = WakeWas[wake] != 0 ? WakeCur[wake] : pl.WakeAt;
			WakeCur[wake] = pl.WakeAt; WakeOn[wake] = pl.WakeOn; WakeStrength[wake] = pl.WakeStrength; WakeWidth[wake] = pl.WakeWidth;
			wake++;
		}
		var walker = Scene.First<FlatWalker>();
		if ( walker.IsValid() && walker.FootStamp != FootSeen )
		{
			FootSeen = walker.FootStamp;
			FootAt = walker.FootAt; FootDir = walker.FootDir; FootNew = 1;
		}
		// the wheels: every four-wheeler's (the quads, the car), then every bike's, as many as fit
		int wheel = 0;
		foreach ( var v in Scene.All<SyntyVehicle>() )
		{
			for ( int i = 0; i < 4; i++ )
			{
				if ( wheel >= Wheels ) break;
				bool on = v.OnGround[i] != 0;
				WheelPrev[wheel] = WheelOn[wheel] != 0 && on ? WheelCur[wheel] : v.GroundPoint[i];
				WheelCur[wheel] = v.GroundPoint[i];
				WheelOn[wheel] = on ? 1 : 0;
				WheelSlip[wheel] = clamp( MathF.Abs( v.Kappa[i] ) / v.PeakSlip + MathF.Abs( v.Alpha[i] ) / v.PeakAngle - 0.5f, 0f, 1f );
				WheelWidth[wheel] = TyreHalfWidth;
				wheel++;
			}
		}
		foreach ( var bk in Scene.All<SyntyBike>() )
		{
			for ( int i = 0; i < 2; i++ )
			{
				if ( wheel >= Wheels ) break;
				bool on = bk.OnGround[i] != 0;
				WheelPrev[wheel] = WheelOn[wheel] != 0 && on ? WheelCur[wheel] : bk.GroundPoint[i];
				WheelCur[wheel] = bk.GroundPoint[i];
				WheelOn[wheel] = on ? 1 : 0;
				WheelSlip[wheel] = clamp( MathF.Abs( bk.Kappa[i] ) / bk.PeakSlip + MathF.Abs( bk.Alpha[i] ) / bk.PeakAngle - 0.5f, 0f, 1f );
				WheelWidth[wheel] = TyreHalfWidth;
				wheel++;
			}
		}
		foreach ( var tk in Scene.All<SyntyTank>() )
		{
			// a tank's tracks: each track's front and rear bogie, a track's width
			for ( int b = 0; b < 4; b++ )
			{
				if ( wheel >= Wheels ) break;
				int i = b == 0 ? 0 : b == 1 ? 6 : b == 2 ? 7 : 13;
				bool on = tk.OnGround[i] != 0;
				WheelPrev[wheel] = WheelOn[wheel] != 0 && on ? WheelCur[wheel] : tk.GroundPoint[i];
				WheelCur[wheel] = tk.GroundPoint[i];
				WheelOn[wheel] = on ? 1 : 0;
				WheelSlip[wheel] = clamp( MathF.Abs( tk.Slip[i] ) - 0.3f, 0f, 1f );
				WheelWidth[wheel] = 0.32f;
				wheel++;
			}
		}
		foreach ( var jt in Scene.All<SyntyJet>() )
		{
			for ( int i = 0; i < 3; i++ )
			{
				if ( wheel >= Wheels ) break;
				bool on = jt.OnGround[i] != 0;
				WheelPrev[wheel] = WheelOn[wheel] != 0 && on ? WheelCur[wheel] : jt.GroundPoint[i];
				WheelCur[wheel] = jt.GroundPoint[i];
				WheelOn[wheel] = on ? 1 : 0;
				WheelSlip[wheel] = 0f;
				WheelWidth[wheel] = i == 0 ? 0.1f : 0.16f;
				wheel++;
			}
		}
		for ( int rest = wheel; rest < Wheels; rest++ ) WheelOn[rest] = 0;
		ImpactNew = 0;
		foreach ( var sh in Scene.All<SyntyShells>() ) if ( sh.ImpactNew != 0 ) { ImpactAt = sh.ImpactAt; ImpactRadius = sh.ImpactRadius; ImpactWater = sh.ImpactWater; ImpactNew = 1; }
	}

	protected override void OnUpdate()
	{
		StampCount = Active ? Sources * Patch * Patch : 0;
	}

	/// <summary>A texel's cell key: the cell's coordinates folded into one float (exact to 123 m from the origin).</summary>
	static float Key( int cx, int cz ) => (float)(cx * 4096 + cz);
	static int Wrap( int c ) => ((c % Size) + Size) % Size;

	[Kernel( Threads = Sources * Patch * Patch, Local = 64, Stage = KernelStage.Frame, Count = nameof( StampCount ) )]
	void Stamp( uint id )
	{
		int src = (int)id / (Patch * Patch), k = (int)id % (Patch * Patch);
		Vector3 a, b;
		float halfW, strength, crown = 0.35f;
		bool lugs, water = false;
		int scale = 1;
		if ( src < Wheels )
		{
			if ( WheelOn[src] == 0 ) return;
			a = WheelPrev[src]; b = WheelCur[src]; halfW = WheelWidth[src]; lugs = true;
			strength = Surface == 0 ? 1f : 0.35f + 0.65f * WheelSlip[src];
		}
		else if ( src == Wheels )
		{
			if ( FootNew == 0 ) return;
			a = FootAt - FootDir * 0.12f; b = FootAt + FootDir * 0.12f; halfW = 0.055f; lugs = false;
			strength = Surface == 0 ? 0.7f : 0.3f;
		}
		else if ( src == Wheels + 1 + Wakes )
		{
			// a shell's scorch (foam on the water): a disc darkest at the centre, on a patch four times the size
			if ( ImpactNew == 0 ) return;
			a = ImpactAt - new Vector3( 0.01f, 0f, 0f ); b = ImpactAt + new Vector3( 0.01f, 0f, 0f ); halfW = ImpactRadius; lugs = false; strength = 1f;
			crown = 1f; scale = 4; water = ImpactWater != 0;
		}
		else
		{
			// a craft's wake on the water: a wide soft band, its mark flagged by the height (1000 + the level)
			int wk = src - Wheels - 1;
			if ( WakeOn[wk] == 0 || WakeWas[wk] == 0 ) return;
			a = WakePrev[wk]; b = WakeCur[wk]; halfW = WakeWidth[wk]; lugs = false; strength = WakeStrength[wk];
			water = true;
		}
		var ab = b - a;
		var abFlat = new Vector2( ab.x, ab.z );
		float len = abFlat.Length;
		var dir = len > 1e-4f ? abFlat / len : new Vector2( 0f, 1f );
		// the patch of texels round the run's middle
		var mid = (a + b) * 0.5f;
		int bx = (int)floor( mid.x / Texel ) - Patch * scale / 2 + (k % Patch) * scale;
		int bz = (int)floor( mid.z / Texel ) - Patch * scale / 2 + (k / Patch) * scale;
		float height = water ? 1000f + mid.y : mid.y;
		for ( int s = 0; s < scale * scale; s++ )
		{
			int cx = bx + s % scale, cz = bz + s / scale;
			var w = new Vector2( ((float)cx + 0.5f) * Texel, ((float)cz + 0.5f) * Texel );
			var rel = w - new Vector2( a.x, a.z );
			float along = clamp( dot( rel, dir ), 0f, len );
			var across = rel - dir * along;
			float d = across.Length;
			if ( d > halfW ) continue;
			// the tread: lugs across the track, a crown (deeper in the middle); a foot is an oval
			float press = strength * (1f - crown * (d / halfW) * (d / halfW));
			if ( lugs ) press *= 0.72f + 0.28f * step( 0.45f, fract( (along + (float)src * 0.37f + a.x + a.z) / LugPitch ) );
			else if ( src == Wheels ) press *= 1f - smoothstep( 0.6f, 1f, MathF.Abs( along - len * 0.5f ) / (len * 0.5f) );
			var texel = new Vector2Int( Wrap( cx ), Wrap( cz ) );
			float key = Key( cx, cz );
			var old = Map.Load( texel );
			if ( old.a != key ) old = new Color( 0f, 0f, 0f, key );   // a texel from another cell: start clean
			float mark = MathF.Max( old.r, press );
			Map.Store( texel, new Vector4( mark, press > 0.01f ? Time.Now : old.g, height, key ) );
		}
	}

	/// <summary>The mark at a texel (0 where it is stale or stands for another height), with the asphalt's fade.</summary>
	float MarkAt( int cx, int cz, float y, float now )
	{
		var t = Map.Load( new Vector2Int( Wrap( cx ), Wrap( cz ) ) );
		if ( t.a != Key( cx, cz ) || MathF.Abs( t.b - y ) > 0.6f ) return 0f;
		if ( Surface == 0 ) return t.r;
		float life = WetFade * (t.r > 0.6f ? 4f : 1f);
		return t.r * MathF.Exp( -(now - t.g) / life );
	}

	/// <summary>The wake's foam at a point of the water (0..1): the marks flagged 1000+, fading over WakeFade; read by SyntySea.</summary>
	public float WakeAt( Vector2 xz )
	{
		if ( !Active ) return 0f;
		float now = Time.Now;
		float fx0 = xz.x / Texel - 0.5f, fz0 = xz.y / Texel - 0.5f;
		int cx = (int)floor( fx0 ), cz = (int)floor( fz0 );
		float tx = fx0 - cx, tz = fz0 - cz;
		float sum = 0f;
		for ( int i = 0; i < 4; i++ )
		{
			int dx = i & 1, dz = i >> 1;
			var t = Map.Load( new Vector2Int( Wrap( cx + dx ), Wrap( cz + dz ) ) );
			if ( t.a != Key( cx + dx, cz + dz ) || t.b < 500f ) continue;
			float wgt = (dx == 0 ? 1f - tx : tx) * (dz == 0 ? 1f - tz : tz);
			sum += wgt * t.r * MathF.Exp( -(now - t.g) / WakeFade );
		}
		return clamp( sum, 0f, 1f );
	}

	[Draw( After = Stage.Lighting )]
	Color Ground( in ScreenPixel px )
	{
		if ( !Active ) return px.Color;
		var fx = Scene.First<SyntyEffects>();   // the effects panel's switch (F1)
		if ( fx.IsValid() && fx.TrailsOff ) return px.Color;
		if ( Scene.Color.Depth( px.Uv ) > 1e29f ) return px.Color;
		var n = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
		if ( n.y < 0.7f ) return px.Color;
		var p = Isl.FromSbox( Scene.Color.WorldPosition( px.Uv ) );
		float now = Time.Now;
		float fx0 = p.x / Texel - 0.5f, fz0 = p.z / Texel - 0.5f;
		int cx = (int)floor( fx0 ), cz = (int)floor( fz0 );
		float tx = fx0 - cx, tz = fz0 - cz;
		float m00 = MarkAt( cx, cz, p.y, now ), m10 = MarkAt( cx + 1, cz, p.y, now ), m01 = MarkAt( cx, cz + 1, p.y, now ), m11 = MarkAt( cx + 1, cz + 1, p.y, now );
		float m = mix( mix( m00, m10, tx ), mix( m01, m11, tx ), tz );
		if ( m < 0.004f && m00 + m10 + m01 + m11 < 0.004f ) return px.Color;
		var c = px.Color.Rgb;
		if ( Surface == 0 )
		{
			// pressed sand: a little darker (packed), its edges lit and shaded by the sun from the map's slope
			var sun = Isl.DirFromSbox( Render.SunDirection ).Normal;
			float gx = (m10 + m11 - m00 - m01) * 0.5f, gz = (m01 + m11 - m00 - m10) * 0.5f;
			float lit = (gx * sun.x + gz * sun.z) * Emboss * clamp( sun.y * 2f, 0.2f, 1f );
			c *= (1f - Darkening * m) * clamp( 1f + lit, 0.5f, 1.6f );
		}
		else c *= 1f - Darkening * 1.6f * m;   // wet asphalt: darker and glossier where a tyre has been
		return new Color( c.x, c.y, c.z, px.Color.a );
	}
}
