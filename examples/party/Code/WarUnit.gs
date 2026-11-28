using static Sandbox.Gpu.Glsl;

/// <summary>
/// The war room without its rules, for pictures: Stand lines every seat up as each kind (the parade), and the drill
/// has every seat on its spawn spot going round the three kinds, winding up and firing, the last two put out as a tank
/// and as a plane. WarUnit, Revelers and the HUD read the same made-up ledgers, so a picture agrees with itself.
/// </summary>
public static class WarDrill
{
	public const float Beat = 2.6f, Apart = 3.1f, Fires = 1.8f, Falls = 4f;
	static float Phase( int k, float now ) => now + k * 0.9f;
	static float Turns( int k, float now ) => floor( Phase( k, now ) / Beat );
	static bool Doomed( int k ) => k >= 6;
	/// <summary>Where seat k stands in the parade as a kind: soldiers in front, tanks behind them, planes over the back row.</summary>
	public static Vector4 Stand( int k, int kind )
	{
		float along = (k - 3.5f) * Apart, row = kind == War.Tank ? 0.5f : kind == War.Plane ? -5.5f : 4.5f;
		return new Vector4( (along + row) * 0.7071f, kind == War.Plane ? 3.2f : 0f, (row - along) * 0.7071f, 0.7854f );
	}
	public static Vector4 Form( int k, float now )
	{
		if ( Doomed( k ) ) { float fixedKind = k == 6 ? War.Tank : War.Plane; return new Vector4( fixedKind, 0f, fixedKind, 0f ); }
		float n = Turns( k, now ), changed = n < 1f ? 0f : n * Beat - k * 0.9f;
		int kind = (k + (int)n) % War.Kinds;
		return new Vector4( kind, changed, (kind + 2) % War.Kinds, changed + War.ChangeCooldown );
	}
	public static Vector4 Unit( int k, float now )
	{
		var spawn = War.SpawnAt( k ) * 0.8f;
		float round = now * 0.7f + k;
		return new Vector4( spawn.x + sin( round ) * 1.2f, (int)Form( k, now ).x == War.Plane ? War.Altitude : 0f, spawn.y + cos( round ) * 1.2f, round + 1.5708f );
	}
	public static Vector4 Go( int k, float now )
	{
		float round = now * 0.7f + k;
		return new Vector4( cos( round ) * 0.84f, 0f, -sin( round ) * 0.84f, 0.7f );
	}
	public static Vector4 Aim( int k, float now )
	{
		float since = Phase( k, now ) - Turns( k, now ) * Beat, began = now - since;
		bool fired = since >= Fires;
		float shot = fired ? began + Fires : began - Beat + Fires;
		return new Vector4( fired ? 0f : clamp( (since - 0.6f) / 1.1f, 0f, 1f ), (int)Form( k, now ).x == War.Soldier && since > 0.6f && !fired ? (k + 1) % 6 + 1 : 0f, shot, shot + 1.6f );
	}
	public static Vector4 Fate( int k, float now ) => Doomed( k ) && now > Falls ? new Vector4( Falls, k == 6 ? War.Bomb : War.Missile, k == 6 ? 2f : 0f, k == 6 ? War.Tank : War.Plane ) : Vector4.Zero;
}

/// <summary>What is about to land on a seat: Shot's geometry read for the bodies and the HUD.</summary>
public static class WarWatch
{
	public const float Ahead = 0.8f, Margin = 1.5f, Near = 2f;
	public static int Bit( int weapon ) => 1 << weapon;
	/// <summary>The weapons about to reach a place (x, height above the floor, z), one bit each: a bomb or a shell due to land within its blast and a margin, a missile after this seat, a missile or rocket whose line passes close.</summary>
	public static int Threat( War war, int seat, Vector3 at, float now )
	{
		int mask = 0;
		for ( int i = 0; i < War.Shots; i++ )
		{
			var shot = war.Shot[i]; var go = war.ShotGo[i]; var its = war.ShotIs[i];
			int weapon = (int)shot.w;
			if ( weapon == War.NoShot || (int)floor( its.x + 0.5f ) == seat ) continue;
			if ( weapon == War.Bomb || weapon == War.Shell )
			{
				float left = its.z - now;
				if ( left > Ahead || left < -0.1f ) continue;
				var land = new Vector2( shot.x, shot.z ) + new Vector2( go.x, go.z ) * max( left, 0f );
				if ( length( land - new Vector2( at.x, at.z ) ) < (weapon == War.Bomb ? War.BombBlast : War.ShellBlast) + Margin ) mask |= Bit( weapon );
				continue;
			}
			if ( (int)floor( its.y + 0.5f ) == seat + 1 ) { mask |= Bit( weapon ); continue; }
			var off = at - new Vector3( shot.x, shot.y, shot.z ); var v = new Vector3( go.x, go.y, go.z );
			float t = clamp( dot( off, v ) / max( dot( v, v ), 0.01f ), 0f, Ahead );
			if ( length( off - v * t ) < Near ) mask |= Bit( weapon );
		}
		return mask;
	}
	/// <summary>Whether any weapon of a threat can kill a kind.</summary>
	public static bool Deadly( int mask, int kind )
	{
		for ( int weapon = War.Bomb; weapon <= War.Rocket; weapon++ ) if ( (mask & Bit( weapon )) != 0 && War.Kills( weapon, kind ) ) return true;
		return false;
	}
}

/// <summary>
/// What a seat is on the war room's table when it is not on foot: its tank (a hull, a turret and a barrel that rises
/// with the range being set), its jet, and the wreck of either. Every part is one entity put where War has the seat
/// each frame and painted in the seat's colour, its mark on the turret's roof and on the wings. The jet banks into
/// its turns, rocks its wings and bobs; the tank rocks on its springs as it pulls away, kicks back when it fires and
/// shakes with its engine. A change folds the old thing down as the new one springs up out of it, a quarter turn
/// round, the jet leaping to its height. Put out, a tank is its burnt wreck where it stood and a jet's wreck spins
/// down and ploughs in; wrecks lie until the floor goes and fall with it. The last one standing rolls or spins.
/// </summary>
[Title( "War unit" ), Category( "Party" ), Icon( "local_shipping" ), Order( 29 )]
public sealed class WarUnit : GpuComponent
{
	public const int Hull = 0, Turret = 1, Barrel = 2, Jet = 3, TankWreck = 4, JetWreck = 5;
	public const int Parade = 1, Drill = 2;
	public const float TankSize = 0.4f, JetSize = 0.34f, TankRing = 1.75f, PlaneRing = 2.3f, TankTall = 1.3f, JetTall = 1.1f;
	const float Quarter = 1.5708f, Crash = 1.15f, Gone = 2.4f;

	[Property] public int Seat { get; set; }
	[Property] public int Part { get; set; }
	/// <summary>For pictures: 1 the parade (every seat as this part's kind, the last two as wrecks), 2 the drill (WarDrill's ledgers).</summary>
	[Property] public int Test { get; set; }
	[Local] public bool Flying;
	[Local] public float HeadWas;
	[Local] public float Bank;
	[Local] public Vector2 VelWas;
	[Local] public Vector2 Rock;
	[Local] public bool Fell;
	[Local] public Vector4 Died;
	[Local] public float Loose;
	[Local] public Vector3 Paint;
	[Local] public float Char;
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

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.War) - 600f, 0f ) );
		WorldScale = new Vector3( 0.004f, 0.004f, 0.004f );
		Flying = false; Grown = 0f;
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
		var war = Scene.First<War>();
		if ( !party.IsValid() || !party.Started ) return;
		int k = clamp( Seat, 0, Party.Max - 1 ), mine = Part == Jet || Part == JetWreck ? War.Plane : War.Tank;
		bool wreck = Part == TankWreck || Part == JetWreck, parade = Test == Parade, drill = Test == Drill;
		bool here = party.Floor == Party.War && party.Phase != Party.Results;
		bool live = here && war.IsValid() && war.Set;
		if ( (!live && Test == 0) || k >= party.Players ) { Hide(); Fell = false; Loose = 0f; return; }
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f ), ground = here ? Party.Level( Party.War ) : party.Ground;
		var form = Vector4.Zero; var unit = Vector4.Zero; var go = Vector4.Zero; var aim = Vector4.Zero; var fate = Vector4.Zero;
		int state = party.State[k];
		if ( parade )
		{
			form = new Vector4( mine, 0f, mine, 0f ); unit = WarDrill.Stand( k, mine ); state = Party.Alive;
			if ( k >= 6 ) { fate = new Vector4( 0.001f, War.Bomb, -1f, mine ); state = Party.Down; }
		}
		else if ( drill )
		{
			form = WarDrill.Form( k, now ); unit = WarDrill.Unit( k, now ); go = WarDrill.Go( k, now ); aim = WarDrill.Aim( k, now ); fate = WarDrill.Fate( k, now );
			state = fate.x > 0f ? Party.Down : Party.Alive;
		}
		else { form = war.Form[k]; unit = war.Unit[k]; go = war.UnitGo[k]; aim = war.Aim[k]; fate = war.Fate[k]; }

		bool falling = here && Test == 0 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !falling ) Loose = 0f;
		else if ( party.Phase == Party.Fall || party.Since >= Party.Loosens( new Vector2( unit.x, unit.z ) ) ) Loose += dt;
		if ( Loose >= Gone ) { Hide(); return; }
		float drop = 0.5f * FloorPiece.Gravity * Loose * Loose;
		var tint = party.Tint[k];
		Paint = new Vector3( tint.x, tint.y, tint.z );
		var up = new Vector3( 0f, 1f, 0f ); var left = new Vector3( 1f, 0f, 0f ); var ahead = new Vector3( 0f, 0f, 1f );
		var tumble = About( normalize( new Vector3( cos( k * 2.4f ), 0.2f, sin( k * 2.4f ) ) ), Loose * (1.2f + 0.3f * k) );

		if ( wreck )
		{
			bool dead = fate.x > 0f && (int)floor( fate.w + 0.5f ) == mine && state != Party.Absent;
			if ( !dead ) { Fell = false; Hide(); return; }
			if ( !Fell ) { Fell = true; Died = unit; }
			float t = now - fate.x;
			Char = 0.78f;
			if ( Part == TankWreck )
			{
				float settle = clamp( t / 0.6f, 0f, 1f ), size = TankSize * (1f + 0.25f * exp( -t * 8f ) * cos( t * 20f ));
				var lies = Mul( About( up, Died.w + 0.35f * settle ), About( ahead, 0.07f * settle ) );
				Put( new Vector3( Died.x, ground + max( 3f * t - 4.9f * t * t, 0f ) - drop, Died.z ), Mul( tumble, lies ), new Vector3( size, size, size ) );
				return;
			}
			float f = parade ? 1f : clamp( t / Crash, 0f, 1f ), after = max( t - Crash, 0f ), far = parade ? 0f : War.PlaneSpeed * 0.5f * Crash * f, way = Died.w + 1.2f * f;
			float reach = WarTable.Half - 2.5f, rest = 0.96f * JetSize;
			var at = new Vector2( clamp( Died.x + sin( way ) * far, -reach, reach ), clamp( Died.z + cos( way ) * far, -reach, reach ) );
			float high = max( Died.y, 1f ) * (1f - f * f) + rest * f + 0.25f * exp( -after * 6f ) * abs( sin( after * 14f ) ) * f;
			var spins = Mul( About( up, Died.w + 2.4f * f ), Mul( About( left, 0.9f * f * (1f - f) * 4f * 0.5f ), About( ahead, f < 1f ? 9f * t : 0f ) ) );
			Put( new Vector3( at.x, ground + high - drop, at.y ), Mul( tumble, spins ), new Vector3( JetSize, JetSize, JetSize ) );
			return;
		}

		int kind = (int)floor( form.x + 0.5f ), before = (int)floor( form.z + 0.5f );
		float since = form.y > 0f ? now - form.y : 99f, u = clamp( since / War.ChangeSeconds, 0f, 1f ), e = 1f - (1f - u) * (1f - u) * (1f - u);
		bool there = state == Party.Alive || (falling && fate.x <= 0f && state != Party.Absent);
		bool own = kind == mine, leaving = before == mine && !own && since < War.ChangeSeconds;
		if ( !there || (!own && !leaving) ) { Hide(); return; }
		Char = 0f;
		float grow = 1f, tall = 1f, twist = 0f;
		if ( leaving ) { grow = 1f - u * u; tall = 1f - u; twist = -Quarter * u * u; }
		else if ( since < 0.7f )
		{
			float ring = exp( -since * 13f );
			grow = 1f - ring * cos( since * 21f ); tall = 1f + 0.5f * ring * sin( since * 21f ); twist = Quarter * (1f - e);
		}
		bool decided = party.DecidedAt > 0f && party.Phase == Party.Play && state == Party.Alive && Test == 0;
		float won = decided ? smoothstep( 0f, 1f, (now - party.DecidedAt) / 0.8f ) : parade && k == 0 ? fract( now / 2.4f ) : 0f;
		float turned = Flying ? Wrapped( unit.w - HeadWas ) / dt : 0f;
		Bank = mix( Bank, clamp( turned / War.PlaneTurn, -1f, 1f ), 1f - exp( -6f * dt ) );
		var velocity = new Vector2( go.x, go.z ); var forward = new Vector2( sin( unit.w ), cos( unit.w ) );
		float pulled = Flying ? dot( velocity - VelWas, forward ) / dt : 0f;
		Rock.y += (180f * (-clamp( pulled * 0.012f, -0.1f, 0.1f ) - Rock.x) - 14f * Rock.y) * dt;
		Rock.x += Rock.y * dt;
		HeadWas = unit.w; VelWas = velocity; Flying = true;

		if ( mine == War.Plane )
		{
			float high = leaving ? max( unit.y, War.Altitude * (1f - 0.25f * u) ) : since < War.ChangeSeconds ? min( unit.y, War.Altitude * e + 0.3f ) : unit.y;
			float climb = clamp( go.y / max( velocity.Length, 3f ), -0.6f, 0.6f );
			float pitch = -0.6f * climb - (own && since < 0.7f ? 0.7f * (1f - e) : 0f), roll = -0.8f * Bank + 0.06f * sin( now * 1.4f + k * 1.7f ) + 6.2831853f * won;
			var flies = Mul( About( up, unit.w + twist ), Mul( About( left, pitch ), About( ahead, roll ) ) );
			float size = JetSize * grow;
			Put( new Vector3( unit.x, ground + high + 0.1f * sin( now * 1.9f + k * 1.3f ) - drop, unit.z ), Mul( tumble, flies ), new Vector3( size, size * tall, size ) );
			return;
		}

		float fired = aim.z > 0f ? now - aim.z : 99f, shove = 0.28f * exp( -fired * 8f ) * (1f - exp( -fired * 60f ));
		float nod = Rock.x - 0.1f * exp( -fired * 6f ) * cos( fired * 15f ), lean = 0.04f * Bank + 0.006f * sin( now * 33f + k );
		var drives = Mul( About( up, unit.w + twist + 6.2831853f * won ), Mul( About( left, nod ), About( ahead, lean ) ) );
		var stands = new Vector3( unit.x - forward.x * shove, ground + (leaving ? 0.6f * u : 0f) + 0.006f * sin( now * 41f + k * 2.3f ) - drop, unit.z - forward.y * shove );
		var scale = new Vector3( TankSize * grow, TankSize * grow * tall, TankSize * grow );
		drives = Mul( tumble, drives );
		if ( Part != Barrel ) { Put( stands, drives, scale ); return; }
		var pivot = new Vector3( -0.065f, 1.92f, 1.96f );
		var raised = About( left, -(0.4f * clamp( aim.x, 0f, 1f ) + 0.1f * exp( -fired * 6f )) );
		float slide = 0.9f * exp( -fired * 10f ) * (1f - exp( -fired * 80f ));
		var off = pivot - Turn( raised, pivot ) + Turn( raised, new Vector3( 0f, 0f, -slide ) );
		Put( stands + Turn( drives, off * scale ), Mul( drives, raised ), scale );
	}

	[Draw]
	Color Painted( in Surface s )
	{
		if ( Render.IsDepthPass ) return Color.White;
		float light = dot( s.Albedo, new Vector3( 0.3f, 0.6f, 0.1f ) );
		var charred = new Vector3( 0.035f, 0.03f, 0.028f );
		if ( Char > 0f )
		{
			var burnt = mix( mix( s.Albedo, Paint * (0.15f + 0.6f * light), 0.3f ), charred, Char );
			return Lighting.Standard( s with { Albedo = burnt, Roughness = 0.95f } );
		}
		var painted = mix( s.Albedo, Paint * (Paint * 0.45f + 0.55f) * ((Part == Jet ? 0.27f : 0.36f) + (Part == Jet ? 0.25f : 0.4f) * smoothstep( 0.1f, 0.75f, light )), 0.9f * smoothstep( 0.05f, 0.2f, light ) );
		float mark = 0f, rim = 0f;
		if ( Grown > 0.01f && Part != Barrel && Part != Hull )
		{
			var turned = new Vector4( -Pose.x, -Pose.y, -Pose.z, Pose.w );
			var p = Turn( turned, Isl.FromSbox( s.Position ) - Origin ) / Grown;
			var n = Turn( turned, Isl.DirFromSbox( s.Normal ) );
			var q = Part == Jet ? new Vector2( (abs( p.x ) - 3.3f) / 1.25f, (p.z + 2.6f) / 1.25f ) : new Vector2( p.x / 0.95f, (p.z + 0.5f) / 0.95f );
			float d = Shape( Seat % 4, q ), faces = smoothstep( 0.45f, 0.7f, n.y );
			mark = (1f - smoothstep( -0.04f, 0.04f, d )) * faces;
			rim = (1f - smoothstep( 0.2f, 0.28f, d )) * faces;
		}
		var albedo = mix( mix( painted, new Vector3( 0.02f, 0.02f, 0.03f ), rim ), new Vector3( 1f, 0.96f, 0.86f ), mark );
		return Lighting.Standard( s with { Albedo = albedo, Emissive = albedo * ((Part == Jet ? 0.08f : 0.16f) + 0.5f * mark) } );
	}
}
