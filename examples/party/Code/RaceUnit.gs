using static Sandbox.Gpu.Glsl;

/// <summary>
/// The grand prix without its rules, for pictures. The parade stands every seat by the crossing, where a narrow lens
/// sees them all: standing and throwing its item, flat out and steering with a turbo aboard, drifting with a drum,
/// boosting with a rocket, spun out under the roulette, in the air over the gap, hanging under its drone, and home
/// with its arms up; two item boxes go and come back, slicks lie on the road and on the ramp, one rocket flies and one
/// hangs still. The drill is a made-up race: seven seats lapping in two lanes at one pace, leaning into the bends and
/// drifting through them, boosted by the pads, flying the gap and landing hard, taking items and using them, one of
/// them spinning out now and then, the eighth falling short of the jump and being set back, the boxes taken in turn.
/// RaceUnit and Revelers read the same numbers, so a picture agrees with itself.
/// </summary>
public static class RaceShow
{
	public const int Parade = 1, Drill = 2;
	public const int Rolls = 0, Sunk = 1, Hung = 2;
	public const float Pace = 9f, Back = 22f, Climb = 2.6f, Sinks = 0.6f, Again = 5.2f, Spins = 1.3f, Lane = 1.1f, Carried = 2.4f, Hoist = 2.4f;
	static float Wrapped( float t, float span ) => t - floor( t / span ) * span;
	static float Turned( float a ) => a - 6.2831853f * floor( (a + 3.14159265f) / 6.2831853f );
	static float Eased( float t ) => t * t * (2f - t);
	static float Heading( float s ) { var way = Race.Way( s ); return atan( way.x, way.y ); }
	static float Rate( float s, float speed ) => Turned( Heading( s + 1f ) - Heading( s - 1f ) ) * 0.5f * speed;

	/// <summary>The height a kart at speed is at, s metres round the lap: the road's, and over the gap the arc from the lip to the landing.</summary>
	public static float High( float s )
	{
		float d = Race.Gap( RaceTable.JumpAt, s ), run = RaceTable.RampLong - RaceTable.GapHalf, u = clamp( (d + RaceTable.GapHalf) / (2f * RaceTable.GapHalf), 0f, 1f );
		if ( abs( d ) >= RaceTable.RampLong ) return 0f;
		if ( d <= -RaceTable.GapHalf ) return RaceTable.Lip * Eased( (d + RaceTable.RampLong) / run );
		if ( d >= RaceTable.GapHalf ) return RaceTable.Landing * Eased( (RaceTable.RampLong - d) / run );
		return mix( RaceTable.Lip, RaceTable.Landing, u ) + 3.2f * u * (1f - u);
	}

	/// <summary>Where a seat is on the lap: metres round it, metres right of the centre line, its speed, what it is doing (Rolls ..).</summary>
	public static Vector4 Track( int test, int k, float now )
	{
		if ( test == Parade )
		{
			float along = k == 5 ? RaceTable.JumpAt : k == 6 ? RaceTable.Length - 4.5f : 4f + 2.5f * (k == 7 ? 2 : k / 2);
			float across = k == 5 || k == 6 ? 0f : k == 7 || (k & 1) == 1 ? 0.85f : -0.85f;
			return new Vector4( along, across, k == 1 ? Pace : k == 2 ? 7f : k == 3 ? 12f : k == 4 ? 3f : 0f, k == 6 ? Hung : Rolls );
		}
		if ( k == 7 )
		{
			float c = Wrapped( now, Again ), from = RaceTable.JumpAt - Back, lip = RaceTable.JumpAt - RaceTable.GapHalf;
			if ( c < Climb ) return new Vector4( mix( from, lip, c / Climb ), 0f, (lip - from) / Climb, Rolls );
			if ( c < Climb + Sinks ) return new Vector4( lip + 2.2f * (c - Climb) / Sinks, 0f, 3f, Sunk );
			return new Vector4( from, 0f, 0f, Hung );
		}
		return new Vector4( Race.Lap( k * 11f + Pace * now ), (k & 1) == 0 ? -Lane : Lane, Pace, Rolls );
	}

	public static Vector4 Kart( int test, int k, float now )
	{
		var track = Track( test, k, now ); var push = Push( test, k, now );
		var at = Race.Beside( track.x, track.y );
		float high = High( track.x ), sunk = (Wrapped( now, Again ) - Climb) / Sinks, heading = Heading( track.x );
		if ( (int)track.w == Sunk ) high = RaceTable.Lip * (1f - sunk * sunk);
		if ( push.z > now ) heading += 12.566371f * (1f - (push.z - now) / Spins);
		if ( push.w > now )
		{
			float span = test == Parade ? Carried : Again - Climb - Sinks, u = 1f - (push.w - now) / span, e = smoothstep( 0.1f, 0.8f, u );
			var from = test == Parade ? Race.Beside( track.x - 3f, 1f ) : Race.Beside( RaceTable.JumpAt - RaceTable.GapHalf + 2.2f, 0f );
			return new Vector4( mix( from.x, at.x, e ), high + Hoist * sin( 3.1416f * u ), mix( from.z, at.z, e ), heading );
		}
		return new Vector4( at.x, high, at.z, heading );
	}

	public static Vector4 Go( int test, int k, float now )
	{
		var track = Track( test, k, now ); var way = Race.Way( track.x );
		return new Vector4( way.x * track.z, 0f, way.y * track.z, test == Parade ? (k == 1 ? 1.2f : k == 2 ? -1.4f : 0f) : Rate( track.x, track.z ) );
	}

	public static Vector4 Run( int test, int k, float now )
	{
		var track = Track( test, k, now );
		bool flies = abs( Race.Gap( RaceTable.JumpAt, track.x ) ) < RaceTable.GapHalf || (int)track.w == Sunk;
		return new Vector4( track.x, 0f, track.y, flies ? 1f : 0f );
	}

	public static Vector4 Drive( int test, int k, float now )
	{
		var track = Track( test, k, now );
		if ( test == Parade ) return new Vector4( track.z, k == 1 ? 0.8f : k == 2 ? -0.6f : 0f, k == 2 ? fract( now / 2.4f ) : 0f, k == 2 ? -1f : 0f );
		float rate = Rate( track.x, track.z );
		bool slides = abs( rate ) > 0.8f && (int)track.w == Rolls && k < 7;
		return new Vector4( track.z, clamp( rate / 1.6f, -1f, 1f ), slides ? clamp( (abs( rate ) - 0.8f) / 0.7f, 0f, 1f ) : 0f, slides ? sign( rate ) : 0f );
	}

	public static Vector4 Push( int test, int k, float now )
	{
		var track = Track( test, k, now );
		if ( test == Parade )
		{
			float reel = Wrapped( now, 2.2f ), sling = Wrapped( now, 3.4f );
			return new Vector4( k == 3 ? now + 1f : 0f, k == 3 ? 1f : 0f, k == 4 && reel < Spins ? now - reel + Spins : 0f, k == 6 && sling < Carried ? now - sling + Carried : 0f );
		}
		bool padded = (int)track.w == Rolls && k < 7 && ((int)Race.Line( track.x ).w == RaceTable.Boost || (int)Race.Line( track.x - 4f ).w == RaceTable.Boost);
		float spun = Wrapped( now, 5f ), cycle = Wrapped( now, Again );
		return new Vector4( padded ? now + 0.4f : 0f, padded ? 1f : 0f, k == 6 && spun < Spins ? now - spun + Spins : 0f, (int)track.w == Hung ? now - cycle + Again : 0f );
	}

	public static Vector4 Item( int test, int k, float now )
	{
		if ( test == Parade )
		{
			if ( k == 4 ) return new Vector4( Race.Oil, now - 0.5f, now + 1f, -10f );
			return new Vector4( k == 1 ? Race.Turbo : k == 2 ? Race.Oil : k == 3 ? Race.Rocket : Race.NoItem, 0f, 0f, k == 0 ? floor( now / 2.5f ) * 2.5f : -10f );
		}
		float turn = Wrapped( now + k * 1.1f, 9f ), began = now - turn;
		int kind = 1 + (k + (int)floor( (now + k * 1.1f) / 9f )) % 3;
		return new Vector4( turn < 6f ? kind : Race.NoItem, began, began + 1.2f, turn < 6f ? began - 3f : began + 6f );
	}

	public static Vector4 Done( int test, int k, float now )
	{
		var track = Track( test, k, now );
		if ( test == Parade ) return k == 7 ? new Vector4( 0.5f, 1f, 0.5f, 20f ) : Vector4.Zero;
		float past = Race.Gap( RaceTable.StartAt, track.x );
		return new Vector4( 0f, 0f, k < 7 && past >= 0f && past < 14f ? now - past / Pace : 0f, 0f );
	}

	public static Vector4 Tilt( int test, int k, float now )
	{
		var track = Track( test, k, now );
		if ( test == Parade ) return new Vector4( k == 1 ? 0.12f : k == 2 ? -0.15f : 0f, k == 5 ? 0.28f : 0f, 0f, 0f );
		float rate = Rate( track.x, track.z ), d = Race.Gap( RaceTable.JumpAt, track.x ), sunk = (Wrapped( now, Again ) - Climb) / Sinks;
		float pitch = clamp( atan( (High( track.x + 0.4f ) - High( track.x - 0.4f )) / 0.8f ), -0.6f, 0.6f );
		if ( (int)track.w == Sunk ) pitch = -0.7f * sunk;
		float press = k < 7 && d >= RaceTable.GapHalf && d < RaceTable.GapHalf + 2.2f ? 1f - (d - RaceTable.GapHalf) / 2.2f : 0f;
		return new Vector4( clamp( 0.08f * rate, -0.22f, 0.22f ), pitch, press, 0f );
	}

	public static float BoxBack( int test, int i, float now )
	{
		float turn = floor( (now + i * 0.9f) / 6f ) * 6f - i * 0.9f;
		return test == Drill || i == 0 || i == 7 ? turn + 2.5f : 0f;
	}

	/// <summary>Where a made-up thing is on the lap: metres round it, metres right of the centre line, its height over the road, what it is.</summary>
	static Vector4 Laid( int test, int i, float now )
	{
		if ( i == 0 ) return new Vector4( 13f, -0.6f, 0f, Race.Slick );
		if ( i == 1 ) return new Vector4( RaceTable.Length - 8.5f, 0.8f, 0f, Race.Slick );
		if ( i == 2 ) return new Vector4( RaceTable.JumpAt - 5f, 0f, 0f, Race.Slick );
		if ( i == 3 ) return new Vector4( 58f, -0.5f, 0f, Race.Slick );
		if ( i == 4 ) return new Vector4( Race.Lap( 60f + 14f * now ), 0.5f, 0.45f, Race.Flying );
		if ( i == 5 ) return new Vector4( test == Parade ? 11.5f : Race.Lap( 20f + 14f * now ), -0.2f, 0.45f, Race.Flying );
		return Vector4.Zero;
	}

	public static Vector4 Thing( int test, int i, float now )
	{
		var laid = Laid( test, i, now );
		var at = Race.Beside( laid.x, laid.y );
		return (int)laid.w == Race.NoThing ? Vector4.Zero : new Vector4( at.x, High( laid.x ) + laid.z, at.z, laid.w );
	}

	public static Vector4 ThingIs( int test, int i, float now )
	{
		var laid = Laid( test, i, now );
		return new Vector4( i, i == 3 ? floor( now / 4f ) * 4f : 0f, laid.x, laid.y );
	}
}

/// <summary>
/// How a kart stands, read from Race's ledgers alone (or RaceShow's), so that everything riding on it agrees to the
/// frame: RaceUnit's parts and the driver Revelers seats in it. The body is where Race has it, heading as Race has it
/// (Race turns it round in a spin-out and carries it through the air when it is set back), leaning and nodding by
/// Race.Tilt, and on top of that lifts its nose under a boost, rattles off the road, wobbles while it spins out and
/// sways under its drone while it is carried. Measures are the model's own metres (a kart is Scale of them).
/// </summary>
public static class RaceKart
{
	public const float Scale = 0.75f, Tall = 1.1f, RadiusF = 0.15f, RadiusR = 0.19f, Sling = 1.75f;
	public static Vector3 HubF => new Vector3( 0.505f, 0.09f, 0.54f );
	public static Vector3 HubR => new Vector3( 0.505f, 0.115f, -0.545f );
	public static Vector3 Column => new Vector3( 0f, 0.39f, 0.225f );
	public static Vector3 Bench => new Vector3( 0f, 0.15f, -0.13f );
	public static Vector3 Rack => new Vector3( 0f, 0.86f, -0.7f );
	public static Vector3 Eye => new Vector3( 0f, 0.6f, -0.36f );

	public static Vector3 Xyz( Vector4 q ) => new Vector3( q.x, q.y, q.z );
	public static Vector4 About( Vector3 axis, float angle ) => new Vector4( axis * sin( angle * 0.5f ), cos( angle * 0.5f ) );
	public static Vector4 Mul( Vector4 a, Vector4 b ) => new Vector4( Xyz( b ) * a.w + Xyz( a ) * b.w + cross( Xyz( a ), Xyz( b ) ), a.w * b.w - dot( Xyz( a ), Xyz( b ) ) );
	public static Vector3 Turn( Vector4 q, Vector3 v ) { var t = cross( Xyz( q ), v ) * 2f; return v + t * q.w + cross( Xyz( q ), t ); }

	public static Vector4 Kart( Race race, int test, int k, float now ) => test != 0 ? RaceShow.Kart( test, k, now ) : race.Kart[k];
	public static Vector4 Go( Race race, int test, int k, float now ) => test != 0 ? RaceShow.Go( test, k, now ) : race.KartGo[k];
	public static Vector4 Run( Race race, int test, int k, float now ) => test != 0 ? RaceShow.Run( test, k, now ) : race.Run[k];
	public static Vector4 Drive( Race race, int test, int k, float now ) => test != 0 ? RaceShow.Drive( test, k, now ) : race.Drive[k];
	public static Vector4 Push( Race race, int test, int k, float now ) => test != 0 ? RaceShow.Push( test, k, now ) : race.Push[k];
	public static Vector4 Item( Race race, int test, int k, float now ) => test != 0 ? RaceShow.Item( test, k, now ) : race.Item[k];
	public static Vector4 Done( Race race, int test, int k, float now ) => test != 0 ? RaceShow.Done( test, k, now ) : race.Done[k];
	public static Vector4 Tilt( Race race, int test, int k, float now ) => test != 0 ? RaceShow.Tilt( test, k, now ) : race.Tilt[k];
	public static float BoxBack( Race race, int test, int i, float now ) => test != 0 ? RaceShow.BoxBack( test, i, now ) : race.BoxBack[i];
	public static Vector4 Thing( Race race, int test, int i, float now ) => test != 0 ? RaceShow.Thing( test, i, now ) : race.Thing[i];
	public static Vector4 ThingIs( Race race, int test, int i, float now ) => test != 0 ? RaceShow.ThingIs( test, i, now ) : race.ThingIs[i];

	/// <summary>Seconds of its spin-out left (0: it does not spin).</summary>
	public static float Spinning( Vector4 push, float now ) => push.z > now ? push.z - now : 0f;
	/// <summary>Seconds left until it is back on the road (0: it is not being set back).</summary>
	public static float Hanging( Vector4 push, float now ) => push.w > now ? push.w - now : 0f;
	public static float Boosting( Vector4 push, float now ) => push.x > now ? clamp( push.y, 0f, 1f ) : 0f;
	/// <summary>How hard the ground shakes it, 0..1: off the road's edge, on its wheels and moving.</summary>
	public static float Rough( Vector4 run, Vector4 drive ) => run.w < 0.5f && !Race.Decked( run.x ) ? smoothstep( RaceTable.Wide - 0.1f, RaceTable.Wide + 0.4f, abs( run.z ) ) * clamp( abs( drive.x ) / 4f, 0f, 1f ) : 0f;
	/// <summary>How far its front wheels are turned (radians): with the steering, and against the slide in a drift.</summary>
	public static float Lock( Vector4 drive ) => drive.w != 0f ? -0.5f * drive.w + 0.2f * drive.y : 0.45f * drive.y;
	public static float Hover( int k, float now ) => 0.06f * sin( now * 2.7f + k * 1.9f );

	/// <summary>Its heading, how far its nose is up, how far it leans to its right (radians), and how far it is lifted off where Race has it (metres).</summary>
	public static Vector4 Stance( Race race, int test, int k, float now )
	{
		var kart = Kart( race, test, k, now ); var drive = Drive( race, test, k, now ); var push = Push( race, test, k, now ); var tilt = Tilt( race, test, k, now ); var run = Run( race, test, k, now );
		float spun = Spinning( push, now ), hung = Hanging( push, now ), boost = Boosting( push, now ), rough = Rough( run, drive ), reels = spun > 0f ? 1f : 0f;
		float pitch = tilt.y + 0.06f * boost + rough * 0.025f * sin( now * 47f + k ) + reels * 0.05f * sin( now * 23f + k );
		float roll = tilt.x + rough * 0.04f * sin( now * 39f + k * 2f ) + reels * 0.1f * sin( now * 17f + k );
		float lift = rough * 0.03f * abs( sin( now * 31f + k ) ) - 0.05f * Scale * clamp( tilt.z, 0f, 1f );
		float free = smoothstep( 0f, 0.35f, hung );
		if ( hung > 0f ) return new Vector4( kart.w + 0.22f * free * sin( now * 1.3f + k ), tilt.y + 0.06f * free * sin( now * 2.3f + k ), tilt.x + 0.09f * free * sin( now * 1.9f + k ), 0f );
		return new Vector4( kart.w, pitch, roll, lift );
	}

	public static Vector4 Pose( Vector4 stance ) => Mul( About( new Vector3( 0f, 1f, 0f ), stance.x ), Mul( About( new Vector3( 1f, 0f, 0f ), -stance.y ), About( new Vector3( 0f, 0f, 1f ), -stance.z ) ) );
	/// <summary>Where the middle of its underside is, metres.</summary>
	public static Vector3 Origin( Race race, int test, int k, float now, float lift ) { var kart = Kart( race, test, k, now ); return new Vector3( kart.x, Party.Level( Party.Race ) + kart.y + lift, kart.z ); }
	/// <summary>How its driver is thrown about in the seat: to its right and forward (radians).</summary>
	public static Vector2 Thrown( Race race, int test, int k, float now )
	{
		var drive = Drive( race, test, k, now ); var push = Push( race, test, k, now );
		float spun = Spinning( push, now ), reels = spun > 0f ? 1f : 0f;
		return new Vector2( 0.16f * drive.y + 0.14f * drive.w + reels * 0.34f * sin( now * 8f + k ), reels * 0.22f - 0.1f * Boosting( push, now ) );
	}
}

/// <summary>
/// One moving thing of the grand prix, one entity a part, put where Race has it each frame. A seat's kart: its body
/// (its own build of the kart, painted in the seat's colour where the livery is white), four wheels that turn with its
/// speed, the front pair steered and turned against the slide in a drift, its steering wheel, and the three things it
/// can hold: while the roulette runs they flick over above it, then the one it got rides on its back until it is used.
/// The body squats as it lands, stretches under a boost and glows with it; RaceKart says how it stands. While a kart
/// is set back on the road a drone carries it on a cable, its rotors a blur, lets it down and climbs away. An item box floats, turns
/// and bobs at its place, bursts when it is taken and springs back when Race.BoxBack comes. An oil slick spreads on
/// the road where it is let down, lying to the road's slope; a rocket flies nose first the way it moves, rolling.
/// When the storey breaks everything tumbles down after the floor. Size, Base and Tall are the model's own measure
/// (tools/scene-race-units.mjs): the scale that draws it as long as it should be, the middle of its underside, its
/// height at that scale.
/// </summary>
[Title( "Race unit" ), Category( "Party" ), Icon( "sports_motorsports" ), Order( 32 )]
public sealed class RaceUnit : GpuComponent
{
	public const int Body = 0, WheelFL = 1, WheelFR = 2, WheelRL = 3, WheelRR = 4, Steer = 5, Turbo = 6, Drum = 7, Rocket = 8, Drone = 9, Cable = 10, Box = 11, Slick = 12, Flying = 13, Rotors = 14;
	public const float Floats = 0.85f, Roulette = 1.55f;
	const float Gone = 2.4f, Burst = 0.16f, Leaves = 0.7f, Pi = 3.14159265f;

	[Property] public int Seat { get; set; }
	[Property] public int Part { get; set; }
	[Property] public float Size { get; set; } = 1f;
	[Property] public Vector3 Base { get; set; }
	[Property] public float Tall { get; set; } = 1f;
	/// <summary>For pictures: 1 the parade, 2 the drill (RaceShow's ledgers).</summary>
	[Property] public int Test { get; set; }
	[Local] public bool Seen;
	[Local] public bool Away;
	[Local] public float TookAt;
	[Local] public float LeftAt;
	[Local] public Vector3 Lay;
	[Local] public Vector3 Was;
	[Local] public Vector3 Aim;
	[Local] public float Spun;
	[Local] public float Loose;
	[Local] public Vector3 Paint;
	[Local] public float Hot;
	[Local] public float Flash;
	[Local] public float Sheen;
	[Local] public Vector3 Origin;
	[Local] public Vector4 Pose;
	[Local] public float Grown;

	[Glsl( "sgQuatToSbox({0})" )] static Rotation ToSbox( Vector4 q ) => default;
	static Vector4 About( Vector3 axis, float angle ) => RaceKart.About( axis, angle );
	static Vector4 Mul( Vector4 a, Vector4 b ) => RaceKart.Mul( a, b );
	static Vector3 Turn( Vector4 q, Vector3 v ) => RaceKart.Turn( q, v );
	static Vector3 Up => new Vector3( 0f, 1f, 0f );

	void Stow()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Race) - 600f, 0f ) );
		WorldScale = new Vector3( 0.004f, 0.004f, 0.004f );
	}

	void Hide()
	{
		Stow();
		Seen = false; Loose = 0f; Flash = 0f; Hot = 0f;
	}

	void Put( Vector3 at, Vector4 pose, Vector3 size )
	{
		WorldPosition = Isl.ToSbox( at );
		WorldRotation = ToSbox( pose );
		WorldScale = new Vector3( size.z, size.x, size.y );
		Origin = at; Pose = pose; Grown = size.x;
	}

	/// <summary>The model's point `anchor` goes to `at`.</summary>
	void Set( Vector3 at, Vector4 pose, float size, Vector3 anchor ) => Put( at - Turn( pose, anchor * size ), pose, new Vector3( size, size, size ) );

	/// <summary>How far it has dropped after the floor (metres); Loose counts the seconds.</summary>
	float Fallen( Party party, Vector2 at, float dt )
	{
		bool falling = Test == 0 && party.Floor == Party.Race && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !falling ) Loose = 0f;
		else if ( party.Phase == Party.Fall || party.Since >= Party.Loosens( at ) ) Loose += dt;
		return 0.5f * FloorPiece.Gravity * Loose * Loose;
	}

	Vector4 Tumble() => About( normalize( new Vector3( cos( Seat * 2.4f ), 0.2f, sin( Seat * 2.4f ) ) ), Loose * (1.2f + 0.3f * (Seat % 5)) );

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var race = Scene.First<Race>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Race && party.Phase != Party.Results;
		bool coming = party.Floor == Party.Race - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool live = Test != 0 ? here : (here || coming) && race.IsValid() && race.Set;
		if ( !live ) { Hide(); return; }
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f ), ground = Party.Level( Party.Race );
		if ( Part == Box ) Boxed( party, race, now, dt, ground );
		else if ( Part == Slick || Part == Flying ) Thrown( party, race, now, dt, ground );
		else Ridden( party, race, now, dt );
	}

	void Boxed( Party party, Race race, float now, float dt, float ground )
	{
		int i = clamp( Seat, 0, RaceTable.Boxes - 1 );
		float back = RaceKart.BoxBack( race, Test, i, now ), drop = Fallen( party, new Vector2( RaceTable.BoxX[i], RaceTable.BoxZ[i] ), dt );
		if ( Loose >= Gone ) { Stow(); return; }
		bool away = back > now;
		if ( !Seen ) { Seen = true; Away = away; TookAt = -10f; LeftAt = -10f; }
		if ( away && !Away ) TookAt = now;
		if ( !away && Away ) LeftAt = now;
		Away = away;
		float burst = now - TookAt, since = now - LeftAt, grow = since < 0.8f ? 1f - exp( -since * 9f ) * cos( since * 17f ) : 1f;
		Flash = exp( -since * 4f );
		if ( away )
		{
			if ( burst > Burst ) { Stow(); return; }
			grow = 1f + 0.6f * burst / Burst; Flash = 1.2f;
		}
		var pose = Mul( Tumble(), Mul( About( Up, now * 1.5f + i * 0.8f ), About( new Vector3( 0.7071f, 0f, 0.7071f ), 0.5f ) ) );
		var middle = new Vector3( RaceTable.BoxX[i], ground + Race.Line( RaceTable.BoxAt[i] ).y + Floats + 0.09f * sin( now * 2.3f + i * 1.7f ) - drop, RaceTable.BoxZ[i] );
		Set( middle, pose, Size * grow, Base + new Vector3( 0f, 0.5f * Tall / Size, 0f ) );
	}

	void Thrown( Party party, Race race, float now, float dt, float ground )
	{
		int i = clamp( Seat, 0, Race.Things - 1 );
		var thing = RaceKart.Thing( race, Test, i, now ); var its = RaceKart.ThingIs( race, Test, i, now );
		if ( (int)floor( thing.w + 0.5f ) != (Part == Slick ? Race.Slick : Race.Flying) ) { Hide(); return; }
		float drop = Fallen( party, new Vector2( thing.x, thing.z ), dt ), since = max( now - its.y, 0f );
		if ( Loose >= Gone ) { Stow(); return; }
		var way = Race.Way( its.z );
		float slope = clamp( (Race.Line( its.z + 0.4f ).y - Race.Line( its.z - 0.4f ).y) / 0.8f, -0.5f, 0.5f );
		var at = new Vector3( thing.x, ground + thing.y - drop, thing.z );
		if ( Part == Slick )
		{
			float spread = 1f - exp( -since * 6f ) * cos( since * 9f );
			var lies = Mul( Tumble(), Mul( About( Up, atan( way.x, way.y ) ), Mul( About( new Vector3( 1f, 0f, 0f ), -atan( slope ) ), About( Up, i * 1.3f ) ) ) );
			Sheen = now + i * 3f; Seen = true;
			Set( at + new Vector3( 0f, 0.03f, 0f ), lies, Size * max( spread, 0.02f ), Base );
			return;
		}
		var moved = at - Was; var along = normalize( new Vector3( way.x, slope, way.y ) );
		float far = length( moved );
		var ahead = Seen && far > 0.02f && far < 3f ? moved / far : along;
		Aim = Seen && length( Aim ) > 0.5f ? normalize( mix( Aim, ahead, 1f - exp( -18f * dt ) ) ) : ahead;
		Was = at; Seen = true; Flash = 1.2f;
		var flies = Mul( About( Up, atan( Aim.x, Aim.z ) ), Mul( About( new Vector3( 1f, 0f, 0f ), -asin( clamp( Aim.y, -1f, 1f ) ) ), About( new Vector3( 0f, 0f, 1f ), now * 11f + i ) ) );
		Set( at, Mul( Tumble(), flies ), Size, Base + new Vector3( 0f, 0.5f * Tall / Size, 0f ) );
	}

	void Ridden( Party party, Race race, float now, float dt )
	{
		int k = clamp( Seat, 0, Party.Max - 1 );
		if ( k >= party.Players ) { Hide(); return; }
		var kart = RaceKart.Kart( race, Test, k, now ); var drive = RaceKart.Drive( race, Test, k, now ); var push = RaceKart.Push( race, Test, k, now );
		var tilt = RaceKart.Tilt( race, Test, k, now ); var run = RaceKart.Run( race, Test, k, now ); var item = RaceKart.Item( race, Test, k, now );
		float drop = Fallen( party, new Vector2( kart.x, kart.z ), dt );
		if ( Loose >= Gone ) { Stow(); return; }
		if ( !Seen ) { Seen = true; LeftAt = -10f; }
		var tint = party.Tint[k];
		Paint = new Vector3( tint.x, tint.y, tint.z );
		var stance = RaceKart.Stance( race, Test, k, now );
		var pose = Mul( Tumble(), RaceKart.Pose( stance ) );
		float boost = RaceKart.Boosting( push, now ), press = clamp( tilt.z, 0f, 1f ), hung = RaceKart.Hanging( push, now ), scale = RaceKart.Scale;
		var size = new Vector3( scale * (1f + 0.1f * press), scale * (1f - 0.22f * press), scale * (1f + 0.07f * boost - 0.04f * press) );
		var even = new Vector3( scale, scale, scale );
		var origin = RaceKart.Origin( race, Test, k, now, stance.w ) - new Vector3( 0f, drop, 0f );
		Hot = boost; Flash = 0f;
		if ( Part == Body ) { Put( origin, pose, size ); return; }
		if ( Part <= WheelRR )
		{
			bool front = Part <= WheelFR, near = Part == WheelFL || Part == WheelRL;
			var hub = front ? RaceKart.HubF : RaceKart.HubR;
			float radius = (front ? RaceKart.RadiusF : RaceKart.RadiusR) * scale, sag = run.w > 0.5f || hung > 0f ? -0.035f : 0.05f * press;
			Spun += drive.x / radius * dt * (hung > 0f ? 0.25f : 1f); Spun -= 6.2831853f * floor( Spun / 6.2831853f );
			var rolls = Mul( About( Up, front ? RaceKart.Lock( drive ) : 0f ), Mul( About( new Vector3( 1f, 0f, 0f ), Spun ), About( Up, near ? 0f : Pi ) ) );
			Put( origin + Turn( pose, new Vector3( (near ? hub.x : -hub.x) * size.x, (hub.y + sag) * scale, hub.z * size.z ) ), Mul( pose, rolls ), even );
			return;
		}
		if ( Part == Steer )
		{
			var turned = Mul( pose, About( normalize( new Vector3( 0f, 0.27f, -0.24f ) ), -2.2f * RaceKart.Lock( drive ) ) );
			Put( origin + Turn( pose, RaceKart.Column * size ) - Turn( turned, RaceKart.Column * scale ), turned, even );
			return;
		}
		var over = origin + new Vector3( 0f, RaceKart.Sling + RaceKart.Hover( k, now ), 0f );
		if ( Part == Drone || Part == Rotors )
		{
			if ( hung > 0f ) { LeftAt = now; Lay = over; }
			float left = now - LeftAt;
			if ( hung <= 0f && left > Leaves ) { Stow(); return; }
			float climb = hung > 0f ? 0f : left / Leaves;
			Sheen = now * 43f;
			var hovers = Mul( About( Up, kart.w + 0.2f * sin( now * 0.9f + k ) ), Mul( About( new Vector3( 1f, 0f, 0f ), 0.05f * sin( now * 3.1f + k ) + 0.5f * climb ), About( new Vector3( 0f, 0f, 1f ), 0.05f * sin( now * 2.6f + k ) ) ) );
			var place = hung > 0f ? over : Lay + new Vector3( 0f, 5f * climb * climb, 0f ) + Turn( hovers, new Vector3( 0f, 0f, 3f * climb * climb ) );
			Set( place, hovers, Size * (1f - 0.5f * climb), Base );
			return;
		}
		if ( Part == Cable )
		{
			if ( hung <= 0f ) { Stow(); return; }
			var foot = origin + Turn( pose, RaceKart.Eye * size ); var line = over - foot;
			float reach = max( length( line ), 0.05f );
			var along = line / reach;
			Put( (foot + over) * 0.5f, new Vector4( cross( Up, along ), 1f + along.y ).Normal, new Vector3( 0.035f, reach, 0.035f ) );
			return;
		}

		int kind = Part - Turbo + 1, held = (int)floor( item.x + 0.5f );
		bool rolling = item.z > now;
		float since = now - item.z, pop = since < 0.8f ? 1f - exp( -since * 9f ) * cos( since * 17f ) : 1f;
		var nose = new Vector3( 1f, 0f, 0f );
		if ( rolling )
		{
			if ( 1 + ((int)floor( now * 11f ) + k) % 3 != kind ) { Stow(); return; }
			var shown = Mul( About( Up, now * 7f ), About( nose, Part == Rocket ? -0.9f : 0.25f ) );
			Flash = 1f;
			Set( new Vector3( kart.x, origin.y + Roulette, kart.z ), shown, Size * 1.2f, Base + new Vector3( 0f, 0.5f * Tall / Size, 0f ) );
			return;
		}
		if ( held != kind ) { Stow(); return; }
		Flash = exp( -max( since, 0f ) * 5f );
		var rides = Part == Rocket ? Mul( pose, About( nose, -0.22f ) ) : Mul( pose, About( Up, 0.4f * sin( now * 1.7f + k ) ) );
		Set( origin + Turn( pose, RaceKart.Rack * size + new Vector3( 0f, 0.03f * sin( now * 3.3f + k ), 0f ) ), rides, Size * pop, Base );
	}

	[Draw]
	Color Painted( in Surface s )
	{
		if ( Part == Rotors )
		{
			var back = new Vector4( -Pose.x, -Pose.y, -Pose.z, Pose.w );
			var p = Turn( back, Isl.FromSbox( s.Position ) - Origin ) / max( Grown, 1e-4f );
			var arm = new Vector2( p.x - (p.z > 0f ? 0.12f : 0.1f) * sign( p.x ), p.z - (p.z > 0f ? 0.15f : -0.13f) );
			float streak = 0.5f + 0.5f * cos( 2f * (atan( arm.x, arm.y ) - Sheen * sign( p.x )) );
			var at = Render.WorldToScreen( s.Position ) * Scene.Resolution;
			if ( 0.16f + 0.5f * streak * streak <= fract( 52.9829189f * fract( 0.06711056f * at.x + 0.00583715f * at.y ) ) ) Render.Discard();
		}
		if ( Render.IsDepthPass ) return Color.White;
		if ( Part == Slick )
		{
			var p = Isl.FromSbox( s.Position );
			float swirl = 0.5f + 0.5f * sin( p.x * 8f + 1.6f * sin( p.z * 6f + Sheen * 0.6f ) );
			var film = new Vector3( 0.5f + 0.5f * cos( 6.2831853f * swirl ), 0.5f + 0.5f * cos( 6.2831853f * swirl + 2.1f ), 0.5f + 0.5f * cos( 6.2831853f * swirl + 4.2f ) );
			float band = smoothstep( 0.45f, 1f, 0.5f + 0.5f * sin( p.z * 11f + 2.2f * sin( p.x * 5f - Sheen * 0.4f ) ) );
			return Lighting.Standard( s with { Albedo = new Vector3( 0.006f, 0.005f, 0.01f ) + film * (0.05f * band), Roughness = 0.06f, Emissive = new Vector3( 0.012f, 0.004f, 0.02f ) + film * (0.03f * band) } );
		}
		if ( Part >= Turbo ) return Lighting.Standard( s with { Emissive = s.Albedo * 0.25f + new Vector3( 1f, 0.95f, 0.8f ) * (0.5f * Flash) } );
		float white = smoothstep( 0.72f, 0.9f, min( s.Albedo.x, min( s.Albedo.y, s.Albedo.z ) ) );
		var painted = mix( s.Albedo, Paint * (Paint * 0.4f + 0.6f), white );
		return Lighting.Standard( s with { Albedo = painted, Emissive = painted * (0.2f + 0.6f * Hot) } );
	}
}
