using static Sandbox.Gpu.Glsl;

/// <summary>
/// The skyline without its rules, for pictures. The parade lines every seat up over the storey: hovering, flying flat
/// out, banking, bursting, new from its tower, going down, a wreck, and hovering again, with every kind of cargo three
/// times over (standing in the street, slung under the seats, tumbling). The drill is a made-up round on the ledgers'
/// own layout: every seat circling by its tower and bursting, three of them hauling a piece each and bringing it home,
/// the last two colliding. SkyUnit, SkyCargo, Revelers and the HUD read the same numbers, so a picture agrees with itself.
/// </summary>
public static class SkyDrill
{
	public const int Parade = 1, Drill = 2;
	public const float Apart = 3.1f, Haul = 7f, Hooks = 1.5f, Clash = 9f, ClashAt = 5f, Round = 2.4f, Rate = 0.9f;
	static float Wrapped( float t, float span ) => t - floor( t / span ) * span;
	static float Way( int k ) => (k & 1) == 0 ? 1f : -1f;
	static Vector2 Line( float along, float row ) => new Vector2( (along + row) * 0.7071f, (row - along) * 0.7071f );

	public static Vector4 Fell( int test, int k, float now )
	{
		var tower = Sky.TowerAt( k );
		if ( test == Parade )
		{
			float turn = Wrapped( now, Sky.DownSeconds + 1.8f ), again = Wrapped( now, 3f );
			if ( k == 6 ) return new Vector4( 0.001f, tower.x, tower.y, now + 1f );
			if ( k == 5 && turn < Sky.DownSeconds ) return new Vector4( now - turn, tower.x, tower.y, now - turn + Sky.DownSeconds );
			if ( k == 4 && again < 0.2f ) return new Vector4( now - again, tower.x, tower.y, now - again + 0.2f );
			return Vector4.Zero;
		}
		float lap = Wrapped( now, Clash ) - ClashAt;
		return k >= 6 && lap >= 0f && lap < Sky.DownSeconds ? new Vector4( now - lap, tower.x * 0.5f, tower.y * 0.5f, now - lap + Sky.DownSeconds ) : Vector4.Zero;
	}

	/// <summary>Where a seat is: x, its height over the floor, z, heading. `high` is the flying height.</summary>
	public static Vector4 Craft( int test, int k, float now, float high )
	{
		var fell = Fell( test, k, now );
		float gone = fell.x > 0f ? min( now - fell.x, Sky.SpinSeconds ) : 0f, sunk = gone / Sky.SpinSeconds, height = high * (1f - sunk * sunk), reel = Sky.SpinRate * (gone - 0.5f * gone * sunk);
		if ( test == Parade )
		{
			var post = Line( (k - 3.5f) * Apart, 0f );
			return new Vector4( post.x, k == 6 ? 0f : k == 4 ? high : height, post.y, 0.7854f + (k == 5 ? reel : 0f) );
		}
		var hub = Sky.TowerAt( k ) * 0.5f;
		float a = (fell.x > 0f ? fell.x : now) * Rate * Way( k ) + k * 1.7f;
		return new Vector4( hub.x + sin( a ) * Round, height, hub.y + cos( a ) * Round, atan( cos( a ) * Way( k ), -sin( a ) * Way( k ) ) + reel );
	}

	public static Vector4 Go( int test, int k, float now )
	{
		if ( Fell( test, k, now ).x > 0f ) return Vector4.Zero;
		if ( test == Parade )
		{
			var ahead = new Vector2( 0.7071f, 0.7071f ); var left = new Vector2( 0.7071f, -0.7071f );
			var v = k == 1 ? ahead * Sky.Speed : k == 2 ? ahead * 5f + left * 4.5f : k == 3 ? ahead * (now - Burst( test, k, now ).x < Sky.BurstSeconds ? Sky.BurstSpeed : 5f) : Vector2.Zero;
			return new Vector4( v.x, 0f, v.y, k == 2 ? 1.6f : 0f );
		}
		float a = now * Rate * Way( k ) + k * 1.7f, pace = Round * Rate * Way( k );
		return new Vector4( cos( a ) * pace, 0f, -sin( a ) * pace, Rate * Way( k ) );
	}

	public static Vector4 Burst( int test, int k, float now )
	{
		if ( test == Parade ) { float went = floor( now / 1.8f ) * 1.8f; return k == 3 ? new Vector4( went + 0.001f, went + Sky.BurstCooldown, -10f, 0f ) : new Vector4( -10f, 0f, -10f, 0f ); }
		float span = Sky.BurstCooldown + 1f, began = floor( (now + k * 0.6f) / span ) * span - k * 0.6f, home = floor( (now - k) / Haul ) * Haul + k;
		return new Vector4( began > 0f ? began : -10f, began + Sky.BurstCooldown, k < Sky.Cargos && home > 0f ? home : -10f, 1f + k % 3 );
	}

	public static Vector4 Load( int test, int k, float now )
	{
		if ( test == Parade ) return new Vector4( k != 5 && k != 6 ? 1f : 0f, 0f, (k * 3) % 5, k >= 5 ? 1f : 0f );
		float lap = Wrapped( now - k, Haul ), homes = max( floor( (now - k) / Haul ), 0f );
		bool hauls = k < Sky.Cargos && now > k && lap >= Hooks;
		return new Vector4( hauls ? k + 1f : 0f, now - lap + Hooks, k < Sky.Cargos ? homes * (1f + k) : (k * 3) % 5, k >= 6 ? floor( (now + Clash - ClashAt) / Clash ) : 0f );
	}

	/// <summary>The drill's pieces: x, height over the floor, z, state.</summary>
	public static Vector4 Cargo( int i, float now, float high )
	{
		float lap = Wrapped( now - i, Haul ), swing = 0.5f * sin( now * 2.3f + i );
		if ( now <= i ) return Vector4.Zero;
		var craft = Craft( Drill, i, now, high );
		if ( lap < Hooks ) return new Vector4( SkyTable.DropX[i * 4], 0f, SkyTable.DropZ[i * 4], Sky.Waiting );
		return new Vector4( craft.x - sin( craft.w ) * 0.6f + cos( craft.w ) * swing, craft.y - Sky.RopeLong * 0.9f, craft.z - cos( craft.w ) * 0.6f - sin( craft.w ) * swing, Sky.Slung );
	}

	public static Vector4 CargoIs( int i, float now )
	{
		float lap = Wrapped( now - i, Haul );
		return new Vector4( (i * 3 + (int)max( floor( (now - i) / Haul ), 0f )) % Sky.Kinds, lap >= Hooks ? i + 1f : 0f, now - lap, 1f + i );
	}

	public static int Wanted( float now ) => 1 + (int)floor( now / 8f ) % Sky.Cargos;
}

/// <summary>
/// A seat's helicopter over the skyline, one entity a part: its body, its main rotor, that rotor's blur (a disc as
/// wide as Sky.Girth, its rim a solid band of the seat's colour: where two rims meet, two helicopters have touched;
/// whoever plays has a second, cream band inside theirs), its tail rotor and its wreck. The body is fatter than the
/// model, never longer or wider than the disc, so what is seen is what crashes. Every part is put where Sky has the seat each frame. The body is painted in the seat's colour with
/// the seat's mark on its roof and its belly; it drops its nose into what it gains in speed and rolls into what it
/// gains sideways and into its turns, on a spring, bobs and sways while it hovers, and in a burst drops its nose hard,
/// stretches and spins its rotor up. Going down it turns black, reels about its mast with its tail swinging while its
/// rotor runs down and loses its blades one by one; where it comes to rest the wreck lies until the seat flies again,
/// and the new one springs up at its tower a ghost while nothing can touch it: half there, glowing, its rim in dashes. When the storey breaks every
/// helicopter tumbles down after the floor.
/// </summary>
[Title( "Sky unit" ), Category( "Party" ), Icon( "flight" ), Order( 29 )]
public sealed class SkyUnit : GpuComponent
{
	public const int Body = 0, Rotor = 1, Disc = 2, Tail = 3, Wreck = 4;
	public const float Reach = 6.19f, Size = Sky.Girth / Reach, Tall = 1.35f, Belly = 0.45f, Grace = Sky.GraceSeconds;
	public const float Parked = 2.6f;
	const float Most = 0.44f, Cruise = 17f, Sprint = 27f, Gone = 2.4f, Fat = 1.85f, Band = 0.84f;
	static Vector3 Hub => new Vector3( 0f, 3.55f, -0.05f );
	static Vector3 Fin => new Vector3( -0.1f, 2.2f, -7.147f );
	static Vector3 Mass => new Vector3( 0f, 1.8f, 0f );
	static Vector3 WreckMid => new Vector3( -2.1f, 0f, -0.65f );

	[Property] public int Seat { get; set; }
	[Property] public int Part { get; set; }
	/// <summary>For pictures: 1 the parade, 2 the drill (SkyDrill's ledgers).</summary>
	[Property] public int Test { get; set; }
	[Local] public bool Seen;
	[Local] public bool Down;
	[Local] public bool Landed;
	[Local] public bool Spared;
	[Local] public float LandedAt;
	[Local] public float BackAt;
	[Local] public Vector4 Lay;
	[Local] public Vector2 VelWas;
	[Local] public float HeadWas;
	[Local] public Vector4 Lean;
	[Local] public float Spun;
	[Local] public float Whirl;
	[Local] public float Reel;
	[Local] public float Shed;
	[Local] public float Loose;
	[Local] public Vector3 Paint;
	[Local] public float Char;
	[Local] public float Blink;
	[Local] public bool Ghost;
	[Local] public bool Own;
	[Local] public float Beat;
	[Local] public Vector3 Origin;
	[Local] public Vector4 Pose;
	[Local] public float Grown;

	[Glsl( "sgQuatToSbox({0})" )] static Rotation ToSbox( Vector4 q ) => default;
	static Vector3 Xyz( Vector4 q ) => new Vector3( q.x, q.y, q.z );
	static Vector4 About( Vector3 axis, float angle ) => new Vector4( axis * sin( angle * 0.5f ), cos( angle * 0.5f ) );
	static Vector4 Mul( Vector4 a, Vector4 b ) => new Vector4( Xyz( b ) * a.w + Xyz( a ) * b.w + cross( Xyz( a ), Xyz( b ) ), a.w * b.w - dot( Xyz( a ), Xyz( b ) ) );
	static Vector3 Turn( Vector4 q, Vector3 v ) { var t = cross( Xyz( q ), v ) * 2f; return v + t * q.w + cross( Xyz( q ), t ); }
	static float Wrapped( float a ) => a - 6.2831853f * floor( (a + 3.14159265f) / 6.2831853f );
	static float Shape( int kind, Vector2 p )
	{
		if ( kind == 0 ) return max( abs( p.x ) * 0.866f - p.y * 0.5f, p.y ) - 0.5f;
		if ( kind == 1 ) return p.Length - 0.78f;
		if ( kind == 2 ) return (abs( p.x ) + abs( p.y )) * 0.7071f - 0.62f;
		return max( abs( p.x ), abs( p.y ) ) - 0.66f;
	}

	void Stow()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Sky) - 600f, 0f ) );
		WorldScale = new Vector3( 0.004f, 0.004f, 0.004f );
		Grown = 0f;
	}

	void Hide()
	{
		Stow();
		Seen = false; Down = false; Landed = false; Spared = false; Loose = 0f;
	}

	void Put( Vector3 at, Vector4 pose, Vector3 size )
	{
		WorldPosition = Isl.ToSbox( at );
		WorldRotation = ToSbox( pose );
		WorldScale = new Vector3( size.z, size.x, size.y );
		Origin = at; Pose = pose; Grown = size.x;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var sky = Scene.First<Sky>();
		if ( !party.IsValid() || !party.Started ) return;
		int k = clamp( Seat, 0, Party.Max - 1 );
		bool here = party.Floor == Party.Sky && party.Phase != Party.Results;
		bool live = here && sky.IsValid() && sky.Set;
		if ( (!live && Test == 0) || k >= party.Players ) { Hide(); return; }
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f ), ground = here ? Party.Level( Party.Sky ) : party.Ground, high = here ? SkyTable.Altitude : Parked;
		var craft = Vector4.Zero; var go = Vector4.Zero; var burst = Vector4.Zero; var fell = Vector4.Zero;
		if ( Test != 0 ) { craft = SkyDrill.Craft( Test, k, now, high ); go = SkyDrill.Go( Test, k, now ); burst = SkyDrill.Burst( Test, k, now ); fell = SkyDrill.Fell( Test, k, now ); }
		else { craft = sky.Craft[k]; go = sky.CraftGo[k]; burst = sky.Burst[k]; fell = sky.Fell[k]; }

		bool falling = here && Test == 0 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !falling ) Loose = 0f;
		else if ( party.Phase == Party.Fall || party.Since >= Party.Loosens( new Vector2( craft.x, craft.z ) ) ) Loose += dt;
		if ( Loose >= Gone ) { Stow(); return; }
		float drop = 0.5f * FloorPiece.Gravity * Loose * Loose;
		var tint = party.Tint[k];
		Paint = new Vector3( tint.x, tint.y, tint.z );
		var up = new Vector3( 0f, 1f, 0f ); var left = new Vector3( 1f, 0f, 0f ); var ahead = new Vector3( 0f, 0f, 1f );
		var tumble = About( normalize( new Vector3( cos( k * 2.4f ), 0.2f, sin( k * 2.4f ) ) ), Loose * (1.2f + 0.3f * k) );

		var velocity = new Vector2( go.x, go.z );
		bool down = fell.x > 0f;
		float since = down ? now - fell.x : 0f;
		if ( !Seen ) { Seen = true; BackAt = -10f; Spared = false; Whirl = Cruise; Lean = Vector4.Zero; VelWas = velocity; HeadWas = craft.w; Char = 0f; Reel = 0f; Landed = false; Down = down; }
		if ( down && !Down ) { Landed = false; Reel = 0f; }
		if ( !down && Down ) { BackAt = now; Spared = true; Lean = Vector4.Zero; VelWas = velocity; HeadWas = craft.w; }
		Down = down;
		if ( down && !Landed && since > 0.3f && (craft.y <= 0.4f || (abs( go.y ) < 0.2f && since > 0.7f)) ) { Landed = true; LandedAt = now; Lay = craft; }

		var forward = new Vector2( sin( craft.w ), cos( craft.w ) ); var side = new Vector2( cos( craft.w ), -sin( craft.w ) );
		var pull = (velocity - VelWas) / dt;
		float speed = velocity.Length, surge = now - burst.x, rush = burst.x > 0f && surge >= 0f && surge < Sky.BurstSeconds ? 1f : 0f;
		float turned = clamp( Wrapped( craft.w - HeadWas ) / dt, -4f, 4f );
		float nose = clamp( 0.011f * clamp( dot( pull, forward ), -30f, 30f ) + 0.02f * dot( velocity, forward ), -Most, Most ) + 0.3f * rush;
		float bank = clamp( -0.011f * clamp( dot( pull, side ), -30f, 30f ) - 0.02f * dot( velocity, side ) - 0.07f * turned, -Most, Most );
		Lean.y += (90f * (nose - Lean.x) - 11f * Lean.y) * dt; Lean.x += Lean.y * dt;
		Lean.w += (90f * (bank - Lean.z) - 11f * Lean.w) * dt; Lean.z += Lean.w * dt;
		VelWas = velocity; HeadWas = craft.w;

		bool dying = down || Loose > 0f;
		float dead = down ? since : Loose;
		Whirl = mix( Whirl, dying ? 0f : rush > 0f ? Sprint : Cruise, 1f - exp( -(dying ? 1.3f : 7f) * dt ) );
		Spun += Whirl * dt; Spun -= 6.2831853f * floor( Spun / 6.2831853f );
		Shed = dying ? clamp( 4f - floor( dead / 0.4f ), 0f, 4f ) : 4f;
		Char = mix( Char, dying ? 0.8f : 0f, 1f - exp( -(dying ? 5f : 30f) * dt ) );
		Reel = Loose > 0f ? Reel + (5f + 5f * min( Loose, 1.5f )) * dt : 0f;

		if ( Part == Wreck )
		{
			if ( !down || !Landed ) { Stow(); return; }
			float t = now - LandedAt, wide = Size * 1.3f * (1f + 0.3f * exp( -t * 8f ) * cos( t * 20f ));
			var lies = Mul( tumble, Mul( About( up, Lay.w + 0.6f ), About( ahead, 0.06f ) ) );
			var rests = new Vector3( Lay.x, ground + max( Lay.y - Belly, 0f ) - drop, Lay.z );
			Char = 0.8f; Blink = 0f;
			Put( rests - Turn( lies, WreckMid * wide ), lies, new Vector3( wide, wide, wide ) );
			return;
		}
		if ( down && Landed ) { Stow(); return; }

		float back = now - BackAt, grow = back < 0.8f ? 1f - exp( -back * 9f ) * cos( back * 17f ) : 1f;
		Ghost = !down && (Test != 0 ? Spared && back < Grace : party.Phase == Party.Play && now < sky.Hook[k].z);
		Blink = Ghost ? 0.5f + 0.5f * sin( now * 13f ) : 0f;
		Own = k == 0 && party.Bot[0] == 0;
		Beat = now;
		float slow = 1f - smoothstep( 1f, 4f, speed );
		float bob = dying ? 0f : 0.07f * sin( now * 2.1f + k * 1.3f ) * (0.4f + 0.6f * slow);
		float pitch = Lean.x + (dying ? 0.3f * sin( dead * 9f ) : 0.03f * slow * sin( now * 1.7f + k * 2f ));
		float roll = Lean.z + (dying ? 0.35f * min( dead * 3f, 1f ) : 0.04f * slow * sin( now * 1.3f + k ));
		var pose = Mul( tumble, Mul( About( up, craft.w + Reel ), Mul( About( left, pitch ), About( ahead, roll ) ) ) );
		float scale = Size * grow, stretch = 1f + 0.14f * rush * (1f - surge / Sky.BurstSeconds);
		var size = new Vector3( scale * Fat, scale * Fat, scale * stretch ); var even = new Vector3( scale, scale, scale );
		var origin = new Vector3( craft.x, ground + craft.y + bob - drop, craft.z ) - Turn( pose, Mass * size );
		if ( Part == Body ) { Put( origin, pose, size ); return; }
		if ( Part == Disc )
		{
			if ( Whirl < 3f ) { Stow(); return; }
			Put( origin + Turn( pose, Hub * size - Hub * scale ), pose, even );
			return;
		}
		var pivot = Part == Rotor ? Hub : Fin;
		var spin = Part == Rotor ? About( up, Spun ) : About( left, Spun * 3f );
		Put( origin + Turn( pose, pivot * size - Turn( spin, pivot ) * scale ), Mul( pose, spin ), even );
	}

	[Draw]
	Color Painted( in Surface s )
	{
		var p = Vector3.Zero; var n = new Vector3( 0f, 1f, 0f );
		if ( Grown > 0.001f )
		{
			var turned = new Vector4( -Pose.x, -Pose.y, -Pose.z, Pose.w );
			p = Turn( turned, Isl.FromSbox( s.Position ) - Origin ) / Grown;
			n = Turn( turned, Isl.DirFromSbox( s.Normal ) );
		}
		var arm = new Vector2( p.x - Hub.x, p.z - Hub.z );
		float far = arm.Length / Reach, rim = 0f;
		if ( Part == Rotor && Shed < 3.5f )
		{
			float blade = floor( atan( arm.x, arm.y ) / 1.5708f + 0.5f );
			blade -= 4f * floor( blade / 4f );
			if ( far > 0.14f && blade >= Shed ) Render.Discard();
		}
		float lip = 0f;
		if ( Part == Disc )
		{
			float spin = clamp( Whirl / Cruise, 0f, 1.3f ), turn = atan( arm.x, arm.y ), streak = 0.5f + 0.5f * cos( 4f * (turn - Spun) );
			rim = smoothstep( Band, Band + 0.03f, far ) * min( spin, 1f );
			if ( Ghost ) rim *= step( 0.45f, fract( turn * 10f / 6.2831853f + Beat * 1.2f ) );
			lip = Own ? smoothstep( Band - 0.13f, Band - 0.11f, far ) * (1f - smoothstep( Band - 0.05f, Band - 0.03f, far )) * min( spin, 1f ) : 0f;
			float cover = max( max( spin * (0.1f + 0.34f * streak * streak) * smoothstep( 0.3f, 0.5f, far ), rim ), lip );
			var at = Render.WorldToScreen( s.Position ) * Scene.Resolution;
			if ( cover <= fract( 52.9829189f * fract( 0.06711056f * at.x + 0.00583715f * at.y ) ) ) Render.Discard();
		}
		else if ( Ghost && Part != Wreck )
		{
			var at = Render.WorldToScreen( s.Position ) * Scene.Resolution;
			if ( fract( (floor( at.x ) + floor( at.y )) * 0.5f ) > 0.25f ) Render.Discard();
		}
		if ( Render.IsDepthPass ) return Color.White;
		var charred = new Vector3( 0.035f, 0.03f, 0.028f );
		var cream = new Vector3( 1f, 0.96f, 0.86f );
		if ( Part == Disc )
		{
			var tone = mix( mix( new Vector3( 0.62f, 0.66f, 0.74f ), Paint, max( rim, 0.45f ) ), cream, max( lip, rim * Blink ) );
			return Lighting.Standard( s with { Albedo = tone, Roughness = 0.9f, Emissive = tone * (0.35f + 1.5f * max( rim, lip )) } );
		}
		float light = dot( s.Albedo, new Vector3( 0.3f, 0.6f, 0.1f ) );
		if ( Part == Wreck || Char > 0.02f )
		{
			var burnt = mix( mix( s.Albedo, Paint * (0.15f + 0.6f * light), Part == Body || Part == Wreck ? 0.55f : 0f ), charred, Char );
			float ember = Part == Wreck ? smoothstep( 0.35f, 0.8f, light ) * (0.55f + 0.45f * sin( Origin.x * 7f + p.z * 3f + Spun )) : 0f;
			return Lighting.Standard( s with { Albedo = burnt, Roughness = 0.95f, Emissive = burnt * 0.1f + new Vector3( 1f, 0.3f, 0.04f ) * (0.5f * ember) } );
		}
		if ( Part != Body ) return Lighting.Standard( s with { Emissive = s.Albedo * (0.1f + 0.6f * Blink) } );
		float glass = 1f - smoothstep( 0.03f, 0.08f, length( s.Albedo - new Vector3( 0.16f, 0.2f, 0.24f ) ) );
		var painted = mix( s.Albedo, Paint * (Paint * 0.25f + 0.75f) * (0.55f + 0.55f * smoothstep( 0.1f, 0.75f, light )), 0.94f * smoothstep( 0.05f, 0.2f, light ) * (1f - glass) );
		var q = new Vector2( p.x / 1.2f, (p.z - 0.1f) / 1.2f );
		float d = Shape( Seat % 4, q ), faces = smoothstep( 0.45f, 0.7f, abs( n.y ) );
		float mark = (1f - smoothstep( -0.04f, 0.04f, d )) * faces, edge = (1f - smoothstep( 0.2f, 0.28f, d )) * faces;
		var albedo = mix( mix( painted, new Vector3( 0.02f, 0.02f, 0.03f ), edge ), cream, mark );
		return Lighting.Standard( s with { Albedo = albedo, Emissive = albedo * (0.5f + 0.5f * mark + 0.9f * Blink) } );
	}
}
