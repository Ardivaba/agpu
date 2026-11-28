using static Sandbox.Gpu.Glsl;

/// <summary>
/// The skatepark without its rules, for pictures. The parade stands the seats in a row on the start's flat, one in
/// each state: rolling and pumping its fist now and then, pushing with its foot, crouching for an ollie over and over,
/// half way through a kickflip, half way through a varial with a spin, holding a grab, grinding the long rail, and
/// bailing and getting up. The drill is a made-up session: six seats skate rings round the park over whatever lies
/// under them, pushing, crouching, popping and flying each its own trick in turn, landing and banking; the seventh
/// grinds the rail back and forth and the eighth bails every few seconds. SkateUnit and Revelers read the same
/// numbers, so a picture agrees with itself.
/// </summary>
public static class SkateShow
{
	public const int Parade = 1, Drill = 2;
	public const float Turn = 6f, Crouches = 3.2f, Pops = 3.8f, Lands = 4.7f, Banks = 5.7f, Leap = 1.1f, Pace = 5f, Slides = 2.4f, Falls = 2f, Lies = Skate.BailSeconds, Again = 4.4f;
	const float Pi = 3.14159265f, Tau = 6.2831853f;
	static float Wrapped( float t, float span ) => t - floor( t / span ) * span;
	static float Cycle( int k, float now ) => Wrapped( now + k * 0.7f, Turn );
	static int Kind( int k, float now ) => 1 + (k + (int)floor( (now + k * 0.7f) / Turn )) % 5;
	static Vector2 Wide( int k ) => new Vector2( 4.6f + 0.75f * k, 3.6f + 0.6f * k );
	/// <summary>The seconds seat 7 has skated: its falls taken out.</summary>
	static float Skated( int k, float now )
	{
		if ( k != 7 ) return now;
		float c = Wrapped( now, Again );
		return floor( now / Again ) * (Again - Lies) + min( c, Falls ) + max( c - Falls - Lies, 0f );
	}
	static float Round( int k, float now ) => Skated( k, now ) * Pace / (0.5f * (Wide( k ).x + Wide( k ).y)) + k * 2.4f;
	static Vector2 Ring( int k, float now ) { float a = Round( k, now ); return new Vector2( Wide( k ).x * cos( a ), 1f + Wide( k ).y * sin( a ) ); }
	static Vector2 Way( int k, float now ) { float a = Round( k, now ); return new Vector2( -Wide( k ).x * sin( a ), Wide( k ).y * cos( a ) ).Normal; }
	static bool Down( int k, float now ) => k == 7 && Wrapped( now, Again ) >= Falls && Wrapped( now, Again ) < Falls + Lies;
	static float Flight( int k, float now ) { float c = Cycle( k, now ); return k < 6 && c >= Pops && c < Lands ? (c - Pops) / (Lands - Pops) : -1f; }

	public static Vector4 Rider( int test, int k, float now )
	{
		if ( test == Parade )
		{
			if ( k == 6 ) return new Vector4( 5.6f, SkateTable.RailHigh[2], 7.2f, Pi * 0.5f );
			return new Vector4( (k - 3.5f) * 1.7f, k == 3 || k == 4 ? 0.9f : k == 5 ? 1f : 0f, 10.7f, Pi * 0.5f + Trick( test, k, now ).w );
		}
		if ( k == 6 )
		{
			float c = Wrapped( now, 2f * Slides ), u = (c < Slides ? c : 2f * Slides - c) / Slides;
			var on = mix( Skate.RailFrom( 2 ), Skate.RailTo( 2 ), 0.08f + 0.84f * u );
			return new Vector4( on.x, SkateTable.RailHigh[2], on.y, c < Slides ? Pi * 0.5f : -Pi * 0.5f );
		}
		var at = Ring( k, now ); var way = Way( k, now );
		float flown = Flight( k, now );
		return new Vector4( at.x, Skate.High( at ) + (flown >= 0f ? 4f * Leap * flown * (1f - flown) : 0f), at.y, atan( way.x, way.y ) + Trick( test, k, now ).w );
	}

	public static Vector4 RiderGo( int test, int k, float now )
	{
		if ( test == Parade ) return new Vector4( k == 1 ? 2.5f : 0f, 0f, 0f, 0f );
		if ( k == 6 ) return new Vector4( Wrapped( now, 2f * Slides ) < Slides ? 2.1f : -2.1f, 0f, 0f, 0f );
		if ( Down( k, now ) ) return Vector4.Zero;
		var way = Way( k, now );
		return new Vector4( way.x * Pace, 0f, way.y * Pace, Pace / (0.5f * (Wide( k ).x + Wide( k ).y)) );
	}

	public static Vector4 Ride( int test, int k, float now )
	{
		if ( test == Parade )
		{
			float fall = Wrapped( now, Again );
			if ( k == 2 ) return new Vector4( Skate.Crouched, floor( now / 1.6f ) * 1.6f, -1f, clamp( Wrapped( now, 1.6f ) / 0.6f, 0f, 1f ) );
			if ( k == 6 ) return new Vector4( Skate.Grinding, 0f, 2f, 0f );
			if ( k == 7 ) return fall >= Falls && fall < Falls + Lies ? new Vector4( Skate.Bailed, now - fall + Falls, -1f, 0f ) : new Vector4( Skate.Rolling, fall < Falls ? now - fall - Again + Falls + Lies : now - fall + Falls + Lies, -1f, 0f );
			return new Vector4( k >= 3 && k <= 5 ? Skate.Flying : Skate.Rolling, 0f, -1f, 0f );
		}
		float c = Cycle( k, now ), began = now - c, fell = Wrapped( now, Again );
		if ( k == 6 ) return new Vector4( Skate.Grinding, floor( now / Slides ) * Slides, 2f, 0f );
		if ( k == 7 ) return Down( k, now ) ? new Vector4( Skate.Bailed, now - fell + Falls, -1f, 0f ) : new Vector4( Skate.Rolling, fell < Falls ? now - fell - Again + Falls + Lies : now - fell + Falls + Lies, -1f, 0f );
		if ( c >= Crouches && c < Pops ) return new Vector4( Skate.Crouched, began + Crouches, -1f, (c - Crouches) / (Pops - Crouches) );
		if ( c >= Pops && c < Lands ) return new Vector4( Skate.Flying, began + Pops, -1f, 0f );
		return new Vector4( Skate.Rolling, c >= Lands ? began + Lands : began + Lands - Turn, -1f, 0f );
	}

	public static Vector4 Trick( int test, int k, float now )
	{
		if ( test == Parade ) return k == 3 ? new Vector4( Skate.Kickflip, now - 0.2f, 0.45f, 0f ) : k == 4 ? new Vector4( Skate.Varial, now - 0.2f, 0.4f, 1.2f ) : k == 5 ? new Vector4( Skate.Grab, now - 0.3f, 0.5f, 0f ) : Vector4.Zero;
		float flown = Flight( k, now );
		if ( flown < 0f ) return Vector4.Zero;
		return new Vector4( Kind( k, now ), now - flown * (Lands - Pops), clamp( flown / 0.7f, 0f, 1f ), (k & 1) == 1 ? Tau * smoothstep( 0.05f, 0.9f, flown ) : 0f );
	}

	public static Vector4 Board( int test, int k, float now )
	{
		if ( test == Parade ) return k == 3 ? new Vector4( Tau * 0.45f, 0f, 0f, 0f ) : k == 4 ? new Vector4( Tau * 0.4f, Pi * 0.4f, 0f, 0f ) : k == 5 ? new Vector4( 0f, 0f, 0.5f, 1f ) : new Vector4( 0f, 0f, 0f, 1f );
		float flown = Flight( k, now ), part = clamp( flown / 0.7f, 0f, 1f );
		int kind = Kind( k, now );
		if ( flown < 0f ) return new Vector4( 0f, 0f, 0f, 1f );
		if ( kind == Skate.Grab ) return new Vector4( 0f, 0f, 0.5f * smoothstep( 0f, 0.15f, flown ) * (1f - smoothstep( 0.8f, 0.95f, flown )), 1f );
		float flip = kind == Skate.Kickflip || kind == Skate.Varial ? Tau * part : kind == Skate.Heelflip ? -Tau * part : 0f;
		float turn = kind == Skate.Shuvit || kind == Skate.Varial ? Pi * part : 0f;
		return part < 1f ? new Vector4( flip, turn, 0.3f * sin( Pi * part ), 0f ) : new Vector4( 0f, 0f, 0f, 1f );
	}

	public static Vector4 Lean( int test, int k, float now )
	{
		if ( test == Parade ) return new Vector4( 0f, 0f, k == 1 ? 1f : 0f, k == 1 ? floor( now / 1.3f ) * 1.3f : -10f );
		float c = Cycle( k, now ), flown = Flight( k, now );
		if ( k == 6 ) return new Vector4( 0f, 0f, 0f, -10f );
		var at = Ring( k, now ); var way = Way( k, now ); var grade = Skate.Grade( at );
		float roll = Down( k, now ) ? 0f : 0.14f - atan( dot( grade, new Vector2( way.y, -way.x ) ) ), pitch = atan( dot( grade, way ) );
		if ( flown >= 0f ) return new Vector4( 0f, 0.25f * (1f - 2f * flown), 0f, now - c + 0.2f );
		return new Vector4( roll, pitch, k < 6 && c >= 0.2f && c < 0.2f + Skate.StrokeLong ? 1f : 0f, k == 7 ? -10f : c >= 0.2f ? now - c + 0.2f : now - c + 0.2f - Turn );
	}

	public static Vector4 Score( int test, int k, float now )
	{
		if ( test == Parade ) return new Vector4( 0f, 0f, 0f, k == 0 ? floor( now / 3f ) * 3f : -10f );
		float c = Cycle( k, now );
		return new Vector4( 0f, 0f, 0f, k < 6 ? (c >= Banks ? now - c + Banks : now - c + Banks - Turn) : -10f );
	}
}

/// <summary>
/// How a skateboard stands, read from Skate's ledgers alone (or SkateShow's), so that the board SkateUnit draws and the
/// body Revelers stands on it agree to the frame. The board's middle is on the ground (or the rail) where Skate has
/// its rider, its nose along the rider's heading (which Skate turns with the spin in the air), pitched and rolled as
/// Skate.Lean says: with the ground it is on or left, and into its turns. On a rail it sits lower: on its trucks
/// along the rail, on its deck across it. Tops is how high each seat's deck is over its wheels' ground under the
/// feet, metres (tools/scene-skate-units.mjs).
/// </summary>
public static class SkateDeck
{
	public static readonly float[] Tops = { 0.146f, 0.161f, 0.141f, 0.162f, 0.135f, 0.161f, 0.146f, 0.141f };
	public const float Hangs = 0.045f, Thick = 0.03f, MostRoll = 1.2f, MostPitch = 1.45f;

	public static Vector3 Xyz( Vector4 q ) => new Vector3( q.x, q.y, q.z );
	public static Vector4 About( Vector3 axis, float angle ) => new Vector4( axis * sin( angle * 0.5f ), cos( angle * 0.5f ) );
	public static Vector4 Mul( Vector4 a, Vector4 b ) => new Vector4( Xyz( b ) * a.w + Xyz( a ) * b.w + cross( Xyz( a ), Xyz( b ) ), a.w * b.w - dot( Xyz( a ), Xyz( b ) ) );
	public static Vector3 Turn( Vector4 q, Vector3 v ) { var t = cross( Xyz( q ), v ) * 2f; return v + t * q.w + cross( Xyz( q ), t ); }

	public static Vector4 Rider( Skate skate, int test, int k, float now ) => test != 0 ? SkateShow.Rider( test, k, now ) : skate.Rider[k];
	public static Vector4 RiderGo( Skate skate, int test, int k, float now ) => test != 0 ? SkateShow.RiderGo( test, k, now ) : skate.RiderGo[k];
	public static Vector4 Ride( Skate skate, int test, int k, float now ) => test != 0 ? SkateShow.Ride( test, k, now ) : skate.Ride[k];
	public static Vector4 Trick( Skate skate, int test, int k, float now ) => test != 0 ? SkateShow.Trick( test, k, now ) : skate.Trick[k];
	public static Vector4 Board( Skate skate, int test, int k, float now ) => test != 0 ? SkateShow.Board( test, k, now ) : skate.Board[k];
	public static Vector4 Lean( Skate skate, int test, int k, float now ) => test != 0 ? SkateShow.Lean( test, k, now ) : skate.Lean[k];
	public static Vector4 Score( Skate skate, int test, int k, float now ) => test != 0 ? SkateShow.Score( test, k, now ) : skate.Score[k];

	public static int Doing( Vector4 ride ) => (int)floor( ride.x + 0.5f );
	public static float Top( int k ) => Tops[clamp( k, 0, Party.Max - 1 )];
	/// <summary>How far it is let down from where Skate has its rider: on a rail, onto its trucks or its deck (metres).</summary>
	public static float Sunk( int k, Vector4 ride, Vector4 board ) => Doing( ride ) == Skate.Grinding ? mix( Hangs, Top( k ) - Thick, smoothstep( 0.3f, 0.8f, abs( sin( board.y ) ) ) ) : 0f;

	/// <summary>The turn that stands it: nose along the rider's heading (Skate turns that with the spin), pitched and rolled as Skate.Lean has it.</summary>
	public static Vector4 Stood( Vector4 rider, Vector4 ride, Vector4 lean )
	{
		float pitch = Doing( ride ) == Skate.Grinding ? 0f : clamp( lean.y, -MostPitch, MostPitch ), roll = clamp( lean.x, -MostRoll, MostRoll );
		return Mul( About( new Vector3( 0f, 1f, 0f ), rider.w ), Mul( About( new Vector3( 1f, 0f, 0f ), -pitch ), About( new Vector3( 0f, 0f, 1f ), -roll ) ) );
	}

	/// <summary>Where its wheels' ground is under its middle, metres.</summary>
	public static Vector3 Ground( int k, Vector4 rider, Vector4 ride, Vector4 board ) => new Vector3( rider.x, Party.Level( Party.Skate ) + rider.y - Sunk( k, ride, board ), rider.z );
	/// <summary>The board's own turn under the feet: about the upright, its nose up, its flip about its length.</summary>
	public static Vector4 Own( Vector4 board ) => Mul( About( new Vector3( 0f, 1f, 0f ), board.y ), Mul( About( new Vector3( 1f, 0f, 0f ), -board.z ), About( new Vector3( 0f, 0f, 1f ), board.x ) ) );
}

/// <summary>
/// One part of a seat's skateboard, one entity a part, put where Skate has the seat each frame: its deck, and each of
/// its four wheels turning with its speed. SkateDeck says how it stands; in a trick the deck turns under the feet as
/// Skate.Board says, about its own middle. The top and the underside of the deck are painted in the seat's colour, the
/// underside with the seat's mark, and the wheels in it with a pale half so that their turning shows. When its skater
/// bails the board shoots on the way it was going, spinning, and lies where it stops until the skater is up, then hops
/// back under the feet. When the storey breaks it tumbles down after the floor. Size draws the model as long as it
/// should be; Base is a wheel's hub in the model's own metres, Tall the deck's top over the ground, Radius a wheel's
/// (tools/scene-skate-units.mjs).
/// </summary>
[Title( "Skate unit" ), Category( "Party" ), Icon( "skateboarding" ), Order( 32 )]
public sealed class SkateUnit : GpuComponent
{
	public const int Deck = 0, Wheel = 1;
	const float Gone = 2.4f, Back = 0.3f, Pi = 3.14159265f;

	[Property] public int Seat { get; set; }
	[Property] public int Part { get; set; }
	[Property] public float Size { get; set; } = 1f;
	[Property] public Vector3 Base { get; set; }
	[Property] public float Tall { get; set; } = 0.15f;
	[Property] public float Radius { get; set; } = 0.05f;
	/// <summary>For pictures: 1 the parade, 2 the drill (SkateShow's ledgers).</summary>
	[Property] public int Test { get; set; }
	[Local] public bool Seen;
	[Local] public bool Away;
	[Local] public float TookAt;
	[Local] public float LeftAt;
	[Local] public Vector3 Lay;
	[Local] public Vector3 Aim;
	[Local] public Vector3 Lies;
	[Local] public Vector4 Lain;
	[Local] public float Spun;
	[Local] public float Loose;
	[Local] public Vector3 Paint;
	[Local] public Vector3 Origin;
	[Local] public Vector4 Pose;
	[Local] public float Grown;

	[Glsl( "sgQuatToSbox({0})" )] static Rotation ToSbox( Vector4 q ) => default;
	static Vector4 About( Vector3 axis, float angle ) => SkateDeck.About( axis, angle );
	static Vector4 Mul( Vector4 a, Vector4 b ) => SkateDeck.Mul( a, b );
	static Vector3 Turn( Vector4 q, Vector3 v ) => SkateDeck.Turn( q, v );
	static Vector3 Up => new Vector3( 0f, 1f, 0f );

	void Stow()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Skate) - 600f, 0f ) );
		WorldScale = new Vector3( 0.004f, 0.004f, 0.004f );
	}

	void Hide()
	{
		Stow();
		Seen = false; Loose = 0f;
	}

	void Put( Vector3 at, Vector4 pose, float size )
	{
		WorldPosition = Isl.ToSbox( at );
		WorldRotation = ToSbox( pose );
		WorldScale = new Vector3( size, size, size );
		Origin = at; Pose = pose; Grown = size;
	}

	/// <summary>How far it has dropped after the floor (metres); Loose counts the seconds.</summary>
	float Fallen( Party party, Vector2 at, float dt )
	{
		bool falling = Test == 0 && party.Floor == Party.Skate && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !falling ) Loose = 0f;
		else if ( party.Phase == Party.Fall || party.Since >= Party.Loosens( at ) ) Loose += dt;
		return 0.5f * FloorPiece.Gravity * Loose * Loose;
	}

	Vector4 Tumble() => About( normalize( new Vector3( cos( Seat * 2.4f ), 0.2f, sin( Seat * 2.4f ) ) ), Loose * (1.6f + 0.3f * (Seat % 5)) );

	static Vector4 Between( Vector4 a, Vector4 b, float t ) => (a * (1f - t) + b * (dot( a, b ) < 0f ? -t : t)).Normal;

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var skate = Scene.First<Skate>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Skate && party.Phase != Party.Results;
		bool coming = party.Floor == Party.Skate - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool live = Test != 0 ? here : (here || coming) && skate.IsValid() && skate.Set;
		int k = clamp( Seat, 0, Party.Max - 1 );
		if ( !live || k >= party.Players ) { Hide(); return; }
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		var rider = SkateDeck.Rider( skate, Test, k, now ); var go = SkateDeck.RiderGo( skate, Test, k, now ); var ride = SkateDeck.Ride( skate, Test, k, now );
		var board = SkateDeck.Board( skate, Test, k, now ); var lean = SkateDeck.Lean( skate, Test, k, now );
		float drop = Fallen( party, new Vector2( rider.x, rider.z ), dt );
		if ( Loose >= Gone ) { Stow(); return; }
		var tint = party.Tint[k];
		Paint = new Vector3( tint.x, tint.y, tint.z );

		bool bailed = SkateDeck.Doing( ride ) == Skate.Bailed;
		var ground = SkateDeck.Ground( k, rider, ride, board );
		var stood = SkateDeck.Stood( rider, ride, lean );
		var nose = new Vector2( sin( rider.w ), cos( rider.w ) );
		float rolls = go.x * nose.x + go.z * nose.y;
		if ( !Seen ) { Seen = true; Away = bailed; TookAt = bailed ? ride.y : -10f; LeftAt = -10f; Lay = ground; Aim = new Vector3( nose.x, 0f, nose.y ); Lies = ground; Lain = stood; }
		if ( bailed && !Away ) { TookAt = now; Lay = ground; Aim = new Vector3( go.x, 0f, go.z ) + new Vector3( nose.x, 0f, nose.y ) * 0.5f; }
		if ( !bailed && Away ) LeftAt = now;
		Away = bailed;

		var pivot = new Vector3( 0f, Tall - SkateDeck.Thick, 0f );
		var pose = Mul( stood, SkateDeck.Own( board ) );
		var origin = ground + Turn( stood, pivot ) - Turn( pose, pivot );
		if ( bailed )
		{
			float t = max( now - TookAt, 0f ), fast = length( Aim ), slid = 1f - exp( -t * 2.6f );
			var way = Aim / max( fast, 0.01f );
			var aside = new Vector3( way.z, 0f, -way.x ) * ((k & 1) == 0 ? 0.55f : -0.55f);
			var to = Lay + (way + aside).Normal * ((0.9f + 0.4f * fast) * slid);
			float half = SkateTable.Half - 0.7f;
			to = new Vector3( clamp( to.x, -half, half ), 0f, clamp( to.z, -half, half ) );
			float hop = 0.3f * sin( Pi * clamp( t / 0.4f, 0f, 1f ) );
			pose = Mul( About( Up, rider.w + (4f + k) * slid * ((k & 1) == 0 ? 1f : -1f) ), About( new Vector3( 0f, 0f, 1f ), Pi * 2f * clamp( t / 0.4f, 0f, 1f ) ) );
			origin = new Vector3( to.x, Party.Level( Party.Skate ) + Skate.High( new Vector2( to.x, to.z ) ) + hop, to.z );
			rolls = fast * (1f - slid);
			Lies = origin; Lain = pose;
		}
		else if ( now - LeftAt < Back )
		{
			float u = (now - LeftAt) / Back, e = smoothstep( 0f, 1f, u );
			origin = mix( Lies, origin, e ) + new Vector3( 0f, 0.5f * sin( Pi * u ), 0f );
			pose = Between( Lain, pose, e );
		}
		pose = Mul( Tumble(), pose );
		origin -= new Vector3( 0f, drop, 0f );
		if ( Part == Deck ) { Put( origin, pose, Size ); return; }
		Spun += rolls / max( Radius, 0.01f ) * dt; Spun -= 6.2831853f * floor( Spun / 6.2831853f );
		var turned = Mul( pose, About( new Vector3( 1f, 0f, 0f ), Spun ) );
		Put( origin + Turn( pose, Base * Size ) - Turn( turned, Base * Size ), turned, Size );
	}

	static float Shape( int kind, Vector2 p )
	{
		if ( kind == 0 ) return max( abs( p.x ) * 0.866f - p.y * 0.5f, p.y ) - 0.5f;
		if ( kind == 1 ) return p.Length - 0.78f;
		if ( kind == 2 ) return (abs( p.x ) + abs( p.y )) * 0.7071f - 0.62f;
		return max( abs( p.x ), abs( p.y ) ) - 0.66f;
	}

	[Draw]
	Color Painted( in Surface s )
	{
		if ( Render.IsDepthPass ) return Color.White;
		var back = new Vector4( -Pose.x, -Pose.y, -Pose.z, Pose.w );
		var p = Turn( back, Isl.FromSbox( s.Position ) - Origin ) / max( Grown, 1e-4f );
		var n = Turn( back, Isl.DirFromSbox( s.Normal ) );
		var bright = Paint * (Paint * 0.4f + 0.6f);
		if ( Part == Wheel )
		{
			var spoke = new Vector2( p.y - Base.y, p.z - Base.z );
			float half = smoothstep( -0.006f, 0.006f, spoke.x ) * smoothstep( 0.012f, 0.02f, spoke.Length );
			var rubber = mix( bright, new Vector3( 0.92f, 0.9f, 0.84f ), half );
			return Lighting.Standard( s with { Albedo = rubber, Emissive = rubber * 0.22f } );
		}
		float plank = smoothstep( Tall / max( Grown, 1e-4f ) - 0.05f, Tall / max( Grown, 1e-4f ) - 0.035f, p.y );
		float grip = plank * smoothstep( 0.5f, 0.8f, n.y ), belly = plank * smoothstep( 0.5f, 0.8f, -n.y );
		float d = Shape( Seat % 4, new Vector2( p.x, p.z ) / 0.115f );
		float mark = (1f - smoothstep( -0.05f, 0.05f, d )) * belly, rim = (1f - smoothstep( 0.22f, 0.32f, d )) * belly;
		float stripe = (1f - smoothstep( 0.02f, 0.03f, abs( abs( p.z ) - 0.2f ) )) * grip;
		var albedo = mix( s.Albedo, bright * 0.5f, grip );
		albedo = mix( albedo, bright, max( belly, stripe ) );
		albedo = mix( mix( albedo, new Vector3( 0.02f, 0.02f, 0.03f ), rim ), new Vector3( 1f, 0.96f, 0.86f ), mark );
		return Lighting.Standard( s with { Albedo = albedo, Emissive = albedo * (0.12f * (grip + belly) + 0.4f * mark) } );
	}
}
