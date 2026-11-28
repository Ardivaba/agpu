using static Sandbox.Gpu.Glsl;

/// <summary>
/// For pictures: a round nobody plays, the same for the effects and the HUD. Every seat does its own seven seconds over
/// and over, each a little after the last: most ride a circle, ollie into a flip trick (every other one spinning a
/// full turn), land it, ollie again into a grab, land that and roll away until the combo banks; seats 2 and 5 hop onto
/// a rail, grind it from end to end and hop off; seat 3 rides up the far pipe, airs three metres over its lip with a
/// grab and half a turn and comes back down; seat 6 lands its second trick mid-flip and bails.
/// </summary>
public static class SkateFxDrill
{
	public const float Lap = 7f, Fast = 5f, Pops = 0.9f, Lands = 1.9f, Again = 3f, Down = 4.2f, Banks = 5.7f, Onto = 1.3f, Off = 0.3f, Lip = 1.3f, Back = 2.9f, Lies = 1.2f, Never = 100f;
	public const int Air = 0, Grinder = 1, Piper = 2, Bailer = 3;
	static readonly float[] HubX = { 4.5f, -5f, 0f, 0f, 7f, 0f, -5.5f, 0.5f };
	static readonly float[] HubZ = { 4.5f, 3f, 0f, 0f, 1f, 0f, -2f, -5.5f };
	public static int Kind( int k ) => k == 2 || k == 5 ? Grinder : k == 3 ? Piper : k == 6 ? Bailer : Air;
	public static int RailOf( int k ) => k == 2 ? 2 : 4;
	static float Phase( int k, float now ) => now + 0.9f * k;
	public static int Turn( int k, float now ) => (int)floor( Phase( k, now ) / Lap );
	public static float Into( int k, float now ) => Phase( k, now ) - Lap * floor( Phase( k, now ) / Lap );
	static float Reach( int k ) => length( Skate.RailTo( RailOf( k ) ) - Skate.RailFrom( RailOf( k ) ) );
	static bool Met( float was, float now, float at ) => was < at && now >= at;
	static float First( int k, int turn ) => 300f + 50f * ((turn * 3 + k * 5) % 4);
	static float Second( int k, int turn ) => Kind( k ) == Piper || Kind( k ) == Bailer ? 0f : 500f + 100f * ((turn + k) % 4);
	static float Lift( int k ) => Kind( k ) == Piper ? 3f : Kind( k ) == Grinder ? 1f : (k & 1) == 0 ? 2f : 1f;
	/// <summary>Seconds into its seven at which seat k lands its first trick, lands its second (or bails), and banks.</summary>
	static Vector3 Times( int k )
	{
		int kind = Kind( k );
		float lands = Onto + Reach( k ) / Fast + Off;
		return kind == Grinder ? new Vector3( Onto, lands, lands + 1.5f ) : kind == Piper ? new Vector3( Back, Never, Back + 1.5f ) : new Vector3( Lands, Down, kind == Bailer ? Never : Banks );
	}
	/// <summary>What seat k banks in one of its sevens.</summary>
	static float Bank( int k, int turn )
	{
		int kind = Kind( k );
		if ( kind == Bailer ) return 0f;
		if ( kind == Piper ) return First( k, turn ) * 3f;
		if ( kind == Grinder ) return (First( k, turn ) + 300f * Reach( k ) / Fast + Second( k, turn )) * 2f;
		return (First( k, turn ) + Second( k, turn )) * (Lift( k ) + (k == 7 ? 2f : 1f));
	}

	/// <summary>Seat k at a moment: as Skate.Rider, RiderGo, Ride and Trick.</summary>
	public static void Pose( int k, float now, out Vector4 rider, out Vector4 go, out Vector4 ride, out Vector4 trick )
	{
		float u = Into( k, now ), began = now - u;
		int kind = Kind( k ), turn = Turn( k, now );
		trick = Vector4.Zero;
		if ( kind == Grinder )
		{
			int rail = RailOf( k );
			var from = Skate.RailFrom( rail ); var to = Skate.RailTo( rail );
			if ( (turn & 1) == 1 ) { var swap = from; from = to; to = swap; }
			float span = length( to - from ), ends = Onto + span / Fast, lands = ends + Off, top = SkateTable.RailHigh[rail], s = 0f, fast = Fast;
			var dir = (to - from) / span;
			if ( u < Pops ) { float e = u / Pops; s = -3.8f + 1.8f * e * e; fast = 4f * e; }
			else if ( u < lands ) s = -2f + (u - Pops) * Fast;
			else { float t = u - lands; s = span + 1.5f + 2.3f * (1f - exp( -t * 2.17f )); fast = Fast * exp( -t * 2.17f ); }
			var at = from + dir * s;
			float ground = Skate.High( at ), y = ground;
			int state = u < 0.3f ? Skate.Rolling : u < Pops ? Skate.Crouched : u < Onto ? Skate.Flying : u < ends ? Skate.Grinding : u < lands ? Skate.Flying : Skate.Rolling;
			float since = u < 0.3f ? 0f : u < Pops ? 0.3f : u < Onto ? Pops : u < ends ? Onto : u < lands ? ends : lands;
			if ( state == Skate.Grinding ) y = top;
			else if ( state == Skate.Flying && u < Onto ) { float e = (u - Pops) / (Onto - Pops); y = max( ground, mix( ground, top, e ) + 0.3f * sin( 3.1416f * e ) ); }
			else if ( state == Skate.Flying ) { float e = (u - ends) / Off; y = max( ground, mix( top, ground, e ) + 0.25f * sin( 3.1416f * e ) ); }
			if ( k == 5 && u >= Pops && u < Onto ) trick = new Vector4( Skate.Kickflip, began + Pops + 0.05f, clamp( (u - Pops - 0.05f) / 0.33f, 0f, 1f ), 0f );
			rider = new Vector4( at.x, y, at.y, atan( dir.x, dir.y ) );
			go = new Vector4( dir.x * fast, 0f, dir.y * fast, 0f );
			ride = new Vector4( state, began + since, state == Skate.Grinding ? rail : -1f, state == Skate.Crouched ? (u - 0.3f) / (Pops - 0.3f) : 0f );
			return;
		}
		if ( kind == Piper )
		{
			float z = -3.5f, heading = 3.1416f, fast = 0f, climb = 0f, air = 0f, since = 0f, crouch = 0f;
			int state = Skate.Rolling;
			if ( u < Lip )
			{
				float e = u / Lip;
				z = -3.5f - 8.65f * e * sqrt( e ); fast = 9.98f * sqrt( e );
				if ( u > Lip - 0.4f ) { state = Skate.Crouched; since = Lip - 0.4f; crouch = (u - Lip + 0.4f) / 0.4f; }
			}
			else if ( u < Back )
			{
				float e = (u - Lip) / (Back - Lip);
				z = -12.15f; heading = 3.1416f * (1f + e); state = Skate.Flying; since = Lip; air = 12f * e * (1f - e); climb = 12f * (1f - 2f * e) / (Back - Lip);
				trick = new Vector4( Skate.Grab, began + Lip + 0.3f, clamp( (u - Lip - 0.3f) / 0.9f, 0f, 1f ), 3.1416f * e );
			}
			else if ( u < Back + 2.2f ) { float e = 1f - (u - Back) / 2.2f; z = -3.5f - 8.65f * e * e; heading = 0f; fast = 7.86f * e; since = Back; }
			else { heading = 3.1416f * (u - Back - 2.2f) / (Lap - Back - 2.2f); since = Back; }
			rider = new Vector4( 3f, Skate.High( new Vector2( 3f, z ) ) + air, z, heading );
			go = new Vector4( sin( heading ) * fast, climb, cos( heading ) * fast, state == Skate.Flying ? 3.1416f / (Back - Lip) : 0f );
			ride = new Vector4( state, began + since, -1f, crouch );
			return;
		}
		bool bails = kind == Bailer;
		float radius = 2.2f + 0.2f * (k % 4), way = (k & 1) == 0 ? 1f : -1f, rate = Fast / radius;
		float lain = bails ? clamp( u - Down, 0f, Lies ) : 0f, whole = bails ? Lap - Lies + 0.3242f : Lap;
		float round = 0.8f * k + way * rate * (turn * whole + u - lain + (1f - exp( -3f * lain )) / 3f);
		var hub = new Vector2( HubX[k] + radius * sin( round ), HubZ[k] + radius * cos( round ) );
		bool first = u >= Pops && u < Lands, second = u >= Again && u < Down, lying = bails && u >= Down && u < Down + Lies;
		float part = first ? (u - Pops) / (Lands - Pops) : second ? (u - Again) / (Down - Again) : 0f, peak = first ? 1.3f : 1.9f, flight = first ? Lands - Pops : Down - Again;
		bool aloft = first || second, twirls = first ? (k & 1) == 0 : second && k == 7;
		float spin = twirls ? way * 6.2832f * part : 0f, speed = lying ? Fast * exp( -3f * lain ) : Fast, facing = round + way * 1.5708f;
		if ( first ) trick = new Vector4( 1 + (k + turn) % 4, began + Pops + 0.1f, clamp( (u - Pops - 0.1f) / 0.5f, 0f, 1f ), spin );
		if ( second ) trick = new Vector4( bails ? Skate.Kickflip : Skate.Grab, began + Again + 0.15f, clamp( (u - Again - 0.15f) / (bails ? 1.7f : 0.7f), 0f, 1f ), spin );
		bool low = (u >= Pops - 0.6f && u < Pops) || (u >= Again - 0.5f && u < Again);
		int pose = aloft ? Skate.Flying : lying ? Skate.Bailed : low ? Skate.Crouched : Skate.Rolling;
		float from2 = first ? Pops : second ? Again : lying ? Down : low ? (u < Pops ? Pops - 0.6f : Again - 0.5f) : u < Pops ? 0f : u < Again ? Lands : bails ? Down + Lies : Down;
		rider = new Vector4( hub.x, Skate.High( hub ) + (aloft ? 4f * peak * part * (1f - part) : 0f), hub.y, facing + spin );
		go = new Vector4( sin( facing ) * speed, aloft ? 4f * peak * (1f - 2f * part) / flight : 0f, cos( facing ) * speed, way * rate * speed / Fast + (twirls ? way * 6.2832f / flight : 0f) );
		ride = new Vector4( pose, began + from2, -1f, !low ? 0f : u < Pops ? (u - Pops + 0.6f) / 0.6f : (u - Again + 0.5f) / 0.5f );
	}

	/// <summary>Seat k's points at a moment: as Skate.Combo and Score.</summary>
	public static void Tally( int k, float now, out Vector4 combo, out Vector4 score )
	{
		float u = Into( k, now ), began = now - u;
		int kind = Kind( k ), turn = Turn( k, now );
		var at = Times( k );
		float first = First( k, turn ), second = Second( k, turn ), lift = Lift( k );
		if ( kind == Grinder ) first += 300f * clamp( u - Onto, 0f, Reach( k ) / Fast );
		bool gone = u >= at.z || (kind == Bailer && u >= Down);
		combo = new Vector4( 0f, 1f, -10f, 0f );
		if ( !gone && u >= at.y ) combo = new Vector4( first + second, lift + (k == 7 ? 2f : 1f), began + at.y, lift + 2f );
		else if ( !gone && u >= at.x ) combo = new Vector4( first, lift, began + at.x, lift );
		float banked = 0f, best = 0f, last = turn > 0 && at.z < Never ? began - Lap + at.z : -10f;
		int whole = turn / 4, rest = turn % 4;
		for ( int j = 0; j < 4; j++ )
		{
			float worth = Bank( k, j );
			banked += worth * (whole + (j < rest ? 1 : 0));
			if ( whole > 0 || j < rest ) best = max( best, worth );
		}
		if ( u >= at.z ) { banked += Bank( k, turn ); best = max( best, Bank( k, turn ) ); last = began + at.z; }
		score = new Vector4( banked, best, kind == Bailer ? turn + (u >= Down ? 1f : 0f) : 0f, last );
	}

	/// <summary>What seat k does between two moments, if anything: as Skate.Event (w 0: nothing) and EventIs.</summary>
	public static void Told( int k, float was, float now, out Vector4 ev, out Vector4 about )
	{
		float u = Into( k, now ), w = u - max( now - was, 0f ), other = -1f, worth = 0f;
		int kind = Kind( k ), turn = Turn( k, now ), what = 0;
		var at = Times( k );
		if ( kind == Grinder )
		{
			if ( Met( w, u, Pops ) ) { what = Skate.Popped; worth = 1f; }
			if ( k == 5 && Met( w, u, Pops + 0.05f ) ) { what = Skate.Flipped; other = Skate.Kickflip; worth = 100f; }
			if ( Met( w, u, Onto ) ) { what = Skate.Ground; other = RailOf( k ); }
			if ( Met( w, u, at.y - Off ) ) { what = Skate.Ground; other = RailOf( k ); worth = 300f * Reach( k ) / Fast; }
			if ( Met( w, u, at.y - Off + 0.04f ) ) { what = Skate.Popped; other = RailOf( k ); worth = 0.5f; }
		}
		else if ( kind == Piper )
		{
			if ( Met( w, u, Lip + 0.3f ) ) { what = Skate.Flipped; other = Skate.Grab; worth = 200f; }
			if ( Met( w, u, Back - 0.08f ) ) { what = Skate.Aired; other = 0f; worth = 300f; }
			if ( Met( w, u, Back - 0.04f ) ) { what = Skate.Spun; other = 1f; worth = 100f; }
		}
		else
		{
			if ( Met( w, u, Pops ) || Met( w, u, Again ) ) { what = Skate.Popped; worth = 1f; }
			if ( Met( w, u, Pops + 0.1f ) ) { what = Skate.Flipped; other = 1 + (k + turn) % 4; worth = First( k, turn ); }
			if ( Met( w, u, Again + 0.15f ) ) { what = Skate.Flipped; other = kind == Bailer ? Skate.Kickflip : Skate.Grab; worth = Second( k, turn ); }
			if ( ((k & 1) == 0 && Met( w, u, Lands - 0.04f )) || (k == 7 && Met( w, u, Down - 0.04f )) ) { what = Skate.Spun; other = 2f; worth = 200f; }
			if ( Met( w, u, Lap - 0.8f ) ) { what = Skate.Pushed; worth = 1f; }
		}
		if ( kind != Grinder && Met( w, u, at.x ) ) { what = Skate.Landed; worth = 0.4f; }
		if ( Met( w, u, at.y ) ) { what = kind == Bailer ? Skate.Bail : Skate.Landed; worth = kind == Bailer ? First( k, turn ) : 0.6f; }
		if ( Met( w, u, at.z ) ) { what = Skate.Banked; worth = Bank( k, turn ); }
		Vector4 rider, go, ride, trick;
		Pose( k, now, out rider, out go, out ride, out trick );
		ev = what == 0 ? Vector4.Zero : new Vector4( rider.x, rider.z, now, what );
		about = new Vector4( k, other, rider.y, worth );
	}
}

/// <summary>
/// Everything that glows, sparks, dusts and bursts in the skatepark, drawn from the Skate's ledgers and never changing
/// them. Each frame the skaters, the spot and what has happened are copied into this component's own tables (or staged
/// by the Test fields, for pictures). The spot is washed in gold that pulses, with a bar of light crossing it, inside
/// an outline that is bright for as much of its way round as the spot has time left; a dial over its middle says x2
/// in a ring that runs out the same way, the rig's spotlights swing onto it with their beams in the air, and when it
/// moves a ring of gold runs out over the ground from it and stars fly off the dial. Under every skater is its shadow,
/// smaller and fainter the higher it flies, in a ring of its seat's colour; whoever plays has the brighter ring, dashes
/// turning round it and an arrow the way their stick points, and a skater high in the air stands on a thin line with a
/// tick for every metre. Wheels leave their two lines on the concrete for the round, darker in a carve, and a bail its
/// scuff; a hard carve throws dust, speed draws streaks. An ollie puffs; the board draws an arc in its seat's colour
/// through a flip; every half turn of a spin throws a ring; a grind streams sparks off metal that glows; a landing
/// rings the ground, cream and small when plain, gold and wide in a combo; a banked combo sends up stars, a large one
/// a burst of confetti; a bail throws stars and dust and leaves stars circling the skater. In the last ten seconds
/// the park's light warms and beats with the seconds. What is in the air this component draws itself, after
/// everything else; what lies on the ground (Grounded) and the scoreboard RampFx draws, between the storey's lamps
/// and the players' marks. PARTICLES, PARTY LIGHTS, LAMPS and LIGHT SHAFTS in the effects panel (F1) switch the
/// show; every shadow, ring and arrow and the spot's outline and dial always draw.
/// </summary>
[Title( "Skate effects" ), Category( "Party" ), Icon( "flare" ), Order( 99 )]
public sealed class SkateFx : GpuComponent
{
	public const int Events = Skate.Events, Glows = 6, Pts = 10, Spots = SkateLamps.Spots, Parts = SkateTable.Shapes + SkateTable.Rails;
	public const int Side = 512, Texels = Side * Side;
	public const float Tau = 6.2831853f, Span = SkateTable.Half + 0.5f, Every = 0.03f, Ring = 0.62f, Hangs = 0.32f, Fringe = 0.14f, Swift = 7.5f, Pi = 3.1415927f, BigBank = Skate.CheerFrom, LastSeconds = Skate.LastSeconds;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.035f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Hot = new Vector3( 1f, 0.82f, 0.42f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Yellow = new Vector3( 1f, 0.86f, 0.1f );
	static readonly Vector3 Amber = new Vector3( 1f, 0.42f, 0.04f );
	static readonly Vector3 Warn = new Vector3( 1f, 0.16f, 0.1f );
	static readonly Vector3 Dusty = new Vector3( 0.62f, 0.58f, 0.5f );
	static readonly Vector3 Scuff = new Vector3( 0.02f, 0.02f, 0.025f );
	static readonly int[] Twice = { 0b00000, 0b00000, 0b10001, 0b01010, 0b00100, 0b01010, 0b10001, 0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111 };

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: the seats skate SkateFxDrill's made-up round without the rules.</summary>
	[Property] public bool TestRound { get; set; }
	/// <summary>For pictures: the seats are where SkateShow has them, as SkateUnit.Test puts their bodies and boards (0: as the Skate says).</summary>
	[Property] public int TestShow { get; set; }
	/// <summary>For pictures: every part of the park is the spot in turn, for this many seconds each (0: as the Skate says).</summary>
	[Property] public float TestSpot { get; set; }
	/// <summary>For pictures, with TestSpot: only this part is the spot (a shape, or SkateTable.Shapes + a rail; -1: each in turn).</summary>
	[Property] public int TestSpotIs { get; set; } = -1;
	/// <summary>For pictures: the round's last ten seconds seem to have come.</summary>
	[Property] public bool TestLast { get; set; }
	/// <summary>For pictures: every this many seconds one of the things that happen happens to the next seat, each kind in turn (0: as the Skate says).</summary>
	[Property] public float TestEvents { get; set; }
	/// <summary>For pictures, with TestEvents: only this kind of thing happens (Skate.Popped ..; 0: each in turn).</summary>
	[Property] public int TestEvent { get; set; }
	[Property, Range( 0f, 8f )] public float SpotPower { get; set; } = 0.6f;
	[Property, Range( 0f, 2f )] public float BeamHaze { get; set; } = 0.07f;
	[Property, Range( 0f, 4f )] public float BlastLight { get; set; } = 0.35f;

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Lamped;
	[Local] public bool Beamy;
	[Local] public bool Clearing;
	[Local] public bool Staged;
	[Local] public int MarkCount;
	[Local] public int ViewSeat;
	[Local] public int EvNext;
	[Local] public float EvAt;
	[Local] public int GlowCount;
	[Local] public float PathAt;
	[Local] public Vector2 Stick;
	[Local] public int Busy;
	[Local] public int Trails;
	[Local] public int Spot;              // the part that counts double (-1: none)
	[Local] public float SpotAge;         // seconds it has been the spot
	[Local] public float SpotLeft;        // how much of its time it has left, 1..0
	[Local] public Vector4 SpotMid;       // its middle x, z and the way its length runs
	[Local] public Vector4 SpotSize;      // half its length, half its width, its height, 1 = it is a rail
	[Local] public float Warm;            // the last seconds' beat, 0 before them
	[Local] public Vector3 LampTone;
	[Buffer( Party.Max )] public Vector4[] S;            // x, height above the floor, z, heading
	[Local, Size( Party.Max )] public Vector4[] SGo;          // velocity, how fast it turns
	[Local, Size( Party.Max )] public Vector4[] SRide;        // what it is doing, Clock it began, the rail it grinds, how far it is crouched
	[Local, Size( Party.Max )] public Vector4[] STrick;       // the flip trick in hand, Clock it began, how far through, how far it has spun
	[Buffer( Party.Max )] public Vector4[] SCombo;       // points not yet banked, multiplier, Clock of its last trick, tricks
	[Buffer( Party.Max )] public Vector4[] SIs;          // 1 = in the round, the ground's height under it, its speed over the ground, how hard it carves (0..1)
	[Local, Size( Party.Max )] public Vector4[] SWas;         // where it was a frame ago x, z, how dark a mark its wheels leave (0: none), how wide
	[Local, Size( Party.Max )] public Vector4[] STurn;        // Clock it last came round another half turn in the air, how many it has in this air
	[Buffer( Events )] public Vector4[] Ev;              // x, z, Clock, what
	[Buffer( Events )] public Vector4[] EvIs;            // the seat, the trick or the rail or the other seat, the height it happened at, the points
	[Local, Size( Spots )] public Vector4[] LampAim;          // where a spotlight points, and how bright it is
	[Buffer( Spots )] public Vector4[] LampAxis;         // the way it points, and how bright it is
	[Buffer( Glows )] public Vector4[] Glow;             // a light: x, y, z, reach
	[Buffer( Glows )] public Vector4[] GlowTint;
	[Local, Size( Party.Max )] public int[] TrN;
	[Local, Size( Party.Max )] public Vector4[] TrBound;
	[Local, Size( Party.Max * Pts )] public Vector4[] TrPt;   // where a board has been, newest first: x, y, z, Clock
	[Local, Size( Party.Max * Pts )] public float[] TrIs;     // 1 = it was in a flip there
	[Buffer( Texels )] public float[] Mark;

	protected override bool ShouldDraw() => Live;

	static float Band( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Hash( Vector2 p )
	{
		var q = fract( new Vector3( p.x, p.y, p.x ) * 0.1031f );
		q += dot( q, new Vector3( q.y, q.z, q.x ) + 33.33f );
		return fract( (q.x + q.y) * q.z );
	}
	static float Noise( Vector2 p )
	{
		var i = floor( p );
		var f = fract( p );
		f = f * f * (new Vector2( 3f, 3f ) - 2f * f);
		float a = Hash( i ), b = Hash( i + new Vector2( 1f, 0f ) ), c = Hash( i + new Vector2( 0f, 1f ) ), d = Hash( i + new Vector2( 1f, 1f ) );
		return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
	}
	static float Apart( Vector2 p, Vector2 a, Vector2 b )
	{
		var ab = b - a;
		return length( p - a - ab * clamp( dot( p - a, ab ) / max( dot( ab, ab ), 1e-5f ), 0f, 1f ) );
	}
	/// <summary>Where a ray passes a stretch from a to b: how far off, how far along the ray, how far along the stretch (0..1).</summary>
	static Vector3 Near( Vector3 eye, Vector3 rd, Vector3 a, Vector3 b )
	{
		var ab = b - a; var ao = a - eye;
		float e = dot( ab, ab ), f = dot( ab, rd ), g = dot( ao, rd ), h = dot( ao, ab );
		float span = e - f * f;
		float s = span > 1e-6f ? clamp( (f * g - h) / span, 0f, 1f ) : 0f;
		var on = a + ab * s;
		float t = max( dot( on - eye, rd ), 0f );
		return new Vector3( length( eye + rd * t - on ), t, s );
	}
	/// <summary>How much of a soft ball a ray passes through (0..1) and where along the ray.</summary>
	static Vector2 Soft( Vector3 eye, Vector3 rd, Vector3 centre, float r )
	{
		var hub = centre - eye;
		float along = dot( hub, rd );
		var off = hub - rd * along;
		return new Vector2( along > 0f ? max( 1f - dot( off, off ) / (r * r), 0f ) : 0f, along );
	}
	static Vector3 Flung( Vector3 from, Vector3 way, float fast, float drag, float fall, float t )
	{
		float gone = (1f - exp( -drag * t )) / drag;
		return from + way * (fast * gone) - Up * (fall / drag * (t - gone));
	}
	/// <summary>Where a ray passes an anchor, on the plane through it that faces the eye: x to the picture's right, y up.</summary>
	static Vector2 Facing( Vector3 eye, Vector3 rd, Vector3 anchor )
	{
		var to = anchor - eye;
		var off = rd * dot( to, rd ) - to;
		var fwd = to.Normal;
		var right = normalize( cross( fwd, Up ) );
		return new Vector2( dot( off, right ), dot( off, cross( right, fwd ) ) );
	}
	/// <summary>A four-pointed star about q (in its own sizes).</summary>
	static float Star( Vector2 q ) => max( Band( q.x, 0.28f ) * max( 1f - abs( q.y ), 0f ), Band( q.y, 0.28f ) * max( 1f - abs( q.x ), 0f ) );
	static Vector3 Seat( Party party, float owner ) { var tint = party.Tint[clamp( (int)owner, 0, Party.Max - 1 )]; return new Vector3( tint.x, tint.y, tint.z ); }
	/// <summary>Whether a cell of the x2 sign is lit: eleven cells wide, seven high.</summary>
	public static float Sign( int x, int y ) => x < 0 || x > 10 || x == 5 || y < 0 || y > 6 ? 0f : (float)((Twice[(x > 5 ? 7 : 0) + y] >> (4 - (x > 5 ? x - 6 : x))) & 1);
	static Vector3 LampFrom( int i, float ground ) => new Vector3( SkateLamps.SpotX[i], ground + SkateLamps.SpotY[i], SkateLamps.SpotZ[i] );

	void Emit( int what, Vector2 at, float high, float seat, float other, float worth )
	{
		Ev[EvNext] = new Vector4( at.x, at.y, Now, what );
		EvIs[EvNext] = new Vector4( seat, other, high, worth );
		EvNext = (EvNext + 1) % Events;
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var skate = Scene.First<Skate>();
		bool coming = party.IsValid() && party.Floor == Party.Skate - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool on = Active && party.IsValid() && party.Started && skate.IsValid() && skate.Set && (party.Floor == Party.Skate || coming);
		if ( !on ) { Live = false; MarkCount = 0; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool entered = !Live || skate.Round != Round;
		if ( entered )
		{
			Live = true; Round = skate.Round; Was = Now - dt; EvNext = 0; EvAt = -100f; PathAt = Now;
			for ( int e = 0; e < Events; e++ ) { Ev[e] = Vector4.Zero; EvIs[e] = Vector4.Zero; }
			for ( int k = 0; k < Party.Max; k++ ) { TrN[k] = 0; TrBound[k] = Vector4.Zero; }
		}
		Clearing = entered;
		Ground = Party.Level( Party.Skate );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff); Lamped = !(fx.IsValid() && fx.LampsOff);
		Beamy = Glowing && Lamped && !(fx.IsValid() && fx.VolumetricsOff) && BeamHaze > 0f;
		Staged = TestRound;
		bool shift = Now - PathAt >= Every, playing = party.Floor == Party.Skate && party.Phase == Party.Play;
		if ( shift ) PathAt = Now;

		Busy = 0; Trails = 0;
		bool rolling = false;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var rider = skate.Rider[k]; var go = skate.RiderGo[k]; var ride = skate.Ride[k]; var trick = skate.Trick[k]; var combo = skate.Combo[k]; var score = skate.Score[k];
			if ( Staged ) { SkateFxDrill.Pose( k, Now, out rider, out go, out ride, out trick ); SkateFxDrill.Tally( k, Now, out combo, out score ); }
			else if ( TestShow > 0 ) { rider = SkateShow.Rider( TestShow, k, Now ); go = SkateShow.RiderGo( TestShow, k, Now ); ride = SkateShow.Ride( TestShow, k, Now ); trick = SkateShow.Trick( TestShow, k, Now ); }
			bool there = k < party.Players && party.State[k] != Party.Absent;
			int state = (int)floor( ride.x + 0.5f );
			float ground = Skate.High( new Vector2( rider.x, rider.z ) ), fast = length( new Vector2( go.x, go.z ) );
			bool grounded = (state == Skate.Rolling || state == Skate.Crouched) && rider.y - ground < 0.15f, down = state == Skate.Bailed;
			float carve = grounded ? smoothstep( 6f, 16f, abs( go.w ) * fast ) : 0f;
			bool flipping = state == Skate.Flying && (int)floor( trick.x + 0.5f ) != Skate.NoTrick && trick.z < 1f;
			float halves = floor( abs( trick.w ) / Pi );
			if ( entered ) STurn[k] = new Vector4( -100f, 0f, 0f, 0f );
			else if ( state == Skate.Flying && halves > floor( abs( STrick[k].w ) / Pi ) ) STurn[k] = new Vector4( Now, halves, 0f, 0f );
			if ( there )
			{
				if ( state == Skate.Flying || state == Skate.Grinding || down || carve > 0.3f || fast > Swift || Now - STurn[k].x < 0.45f ) Busy++;
				if ( (grounded || down) && fast > 0.8f ) rolling = true;
			}
			if ( Sparkle && there )
			{
				int n = TrN[k];
				if ( n == 0 || entered ) { n = 1; }
				else if ( shift ) { for ( int j = Pts - 1; j > 0; j-- ) { TrPt[k * Pts + j] = TrPt[k * Pts + j - 1]; TrIs[k * Pts + j] = TrIs[k * Pts + j - 1]; } n = min( n + 1, Pts ); }
				TrPt[k * Pts] = new Vector4( rider.x, Ground + rider.y + 0.1f, rider.z, Now ); TrIs[k * Pts] = flipping ? 1f : 0f; TrN[k] = n;
				var lo = new Vector4( 1e6f, 1e6f, 1e6f, 0f ); var hi = -lo;
				bool any = false;
				for ( int j = 0; j < Pts; j++ )
				{
					if ( j >= n ) break;
					var p = TrPt[k * Pts + j];
					if ( TrIs[k * Pts + j] < 0.5f || Now - p.w > Hangs ) continue;
					lo = min( lo, p ); hi = max( hi, p ); any = true;
				}
				var mid = (lo + hi) * 0.5f;
				TrBound[k] = any ? new Vector4( mid.x, mid.y, mid.z, length( new Vector3( hi.x - lo.x, hi.y - lo.y, hi.z - lo.z ) ) * 0.5f + 0.3f ) : Vector4.Zero;
				if ( any ) Trails++;
			}
			else { TrN[k] = 0; TrBound[k] = Vector4.Zero; }
			SWas[k] = new Vector4( entered ? rider.x : S[k].x, entered ? rider.z : S[k].z, !there || entered || fast < 0.8f ? 0f : grounded ? 0.16f + 0.5f * carve : down && rider.y - ground < 0.3f ? 0.55f : 0f, down ? 0.22f : 0.05f );
			S[k] = rider; SGo[k] = go; SRide[k] = ride; STrick[k] = trick; SCombo[k] = combo;
			SIs[k] = new Vector4( there ? 1f : 0f, ground, fast, carve );
		}
		ViewSeat = party.Bot[0] == 0 && SIs[0].x > 0.5f ? 0 : -1;
		Stick = ViewSeat == 0 ? new Vector2( party.Wish[0].x, party.Wish[0].y ) : Vector2.Zero;

		int spot = skate.Spot;
		float since = skate.SpotAt, until = skate.SpotUntil;
		if ( TestSpot > 0f )
		{
			float beat = floor( Now / TestSpot );
			spot = TestSpotIs >= 0 ? TestSpotIs : (int)beat % Parts; since = beat * TestSpot; until = since + TestSpot - 0.8f;
			if ( Now >= until ) spot = -1;
		}
		Spot = clamp( spot, -1, Parts - 1 ); SpotAge = Now - since; SpotLeft = Spot < 0 ? 0f : clamp( (until - Now) / max( until - since, 0.1f ), 0f, 1f );
		if ( Spot >= SkateTable.Shapes )
		{
			int rail = Spot - SkateTable.Shapes;
			var from = Skate.RailFrom( rail ); var to = Skate.RailTo( rail );
			var way = (to - from).Normal;
			SpotMid = new Vector4( (from.x + to.x) * 0.5f, (from.y + to.y) * 0.5f, way.x, way.y ); SpotSize = new Vector4( length( to - from ) * 0.5f + 0.55f, 0.55f, SkateTable.RailHigh[rail], 1f );
		}
		else if ( Spot >= 0 )
		{
			float skirt = SkateTable.Kind[Spot] == SkateTable.Pyramid ? SkateTable.Run[Spot] : 0f;
			SpotMid = new Vector4( SkateTable.X[Spot], SkateTable.Z[Spot], SkateTable.WayX[Spot], SkateTable.WayZ[Spot] ); SpotSize = new Vector4( SkateTable.Long[Spot] * 0.5f + skirt, SkateTable.Wide[Spot] + skirt, SkateTable.High[Spot], 0f );
		}
		float left = party.RoundSeconds - skate.Elapsed;
		bool last = TestLast || (playing && left <= LastSeconds);
		Warm = !last ? 0f : 0.5f + 0.5f * exp( -3f * fract( TestLast ? Now : LastSeconds - left ) );

		LampTone = last ? mix( Amber, Gold, 0.4f ) : Spot >= 0 ? mix( Gold, Cream, 0.35f ) : new Vector3( 0.7f, 0.82f, 1f );
		for ( int i = 0; i < Spots; i++ )
		{
			var lamp = LampFrom( i, Ground );
			float pace = last ? 0.9f : 0.22f, lit = last ? 0.8f : 0.25f;
			var goal = new Vector3( 9f * sin( Now * pace + i * 1.9f ), Ground, 8f * cos( Now * pace * 0.83f + i * 2.7f ) );
			if ( Spot >= 0 )
			{
				bool along = SpotSize.x >= SpotSize.y;
				var axis = along ? new Vector2( SpotMid.z, SpotMid.w ) : new Vector2( SpotMid.w, -SpotMid.z ); var mid = new Vector2( SpotMid.x, SpotMid.y );
				float reach = along ? SpotSize.x : SpotSize.y, mine = length( new Vector2( lamp.x, lamp.z ) - mid );
				int need = clamp( (int)ceil( reach * 0.5f ), 2, Spots ), nearer = 0;
				for ( int j = 0; j < Spots; j++ )
				{
					var other = LampFrom( j, Ground );
					float far = length( new Vector2( other.x, other.z ) - mid );
					if ( far < mine || (far == mine && j < i) ) nearer++;
				}
				if ( nearer < need )
				{
					float off = (nearer / (need - 1f) - 0.5f) * 1.7f * max( reach - 1.5f, 0f );
					goal = new Vector3( SpotMid.x + axis.x * off + 0.4f * sin( Now * 1.3f + i * 2.1f ), Ground + SpotSize.z * 0.6f, SpotMid.y + axis.y * off + 0.4f * cos( Now * 1.3f + i * 2.1f ) );
					lit = 1f;
				}
			}
			float ease = entered ? 1f : 1f - exp( -dt * 5f );
			var aim = mix( new Vector3( LampAim[i].x, LampAim[i].y, LampAim[i].z ), goal, ease );
			float bright = mix( LampAim[i].w, lit, ease );
			LampAim[i] = new Vector4( aim, bright );
			LampAxis[i] = new Vector4( (aim - lamp).Normal, bright );
		}

		if ( Staged )
			for ( int k = 0; k < party.Players; k++ )
			{
				Vector4 ev, about;
				SkateFxDrill.Told( k, Was, Now, out ev, out about );
				if ( !entered && (int)ev.w != 0 ) { Ev[EvNext] = ev; EvIs[EvNext] = about; EvNext = (EvNext + 1) % Events; }
			}
		if ( TestEvents > 0f )
		{
			int beat = (int)floor( Now / TestEvents );
			if ( !entered && beat != (int)floor( Was / TestEvents ) )
			{
				int seat = beat % max( party.Players, 1 ), what = TestEvent > 0 ? TestEvent : 1 + beat % Skate.Pushed;
				bool hard = what == Skate.Popped || what == Skate.Landed || what == Skate.Bumped || what == Skate.Pushed;
				Emit( what, new Vector2( S[seat].x, S[seat].z ), S[seat].y, seat, what == Skate.Flipped ? 1 + beat % 5 : what == Skate.Ground ? beat % SkateTable.Rails : -1f, what == Skate.Ground ? 0f : hard ? 0.4f + 0.2f * (beat % 4) : 300f + 600f * (beat % 4) );
			}
		}
		if ( !Staged && TestEvents <= 0f )
			for ( int e = 0; e < Events; e++ ) { Ev[e] = skate.Event[e]; EvIs[e] = skate.EventIs[e]; }
		float newest = -100f;
		for ( int e = 0; e < Events; e++ ) if ( (int)Ev[e].w != 0 ) newest = max( newest, Ev[e].z );
		EvAt = newest;

		GlowCount = 0;
		if ( Glowing )
		{
			for ( int e = 0; e < Events; e++ )
			{
				int what = (int)Ev[e].w;
				float age = Now - Ev[e].z;
				bool big = what == Skate.Banked && EvIs[e].w >= BigBank;
				if ( (!big && what != Skate.Bail && (what != Skate.Ground || EvIs[e].w > 0.5f)) || age < 0f || age > 0.5f || GlowCount >= Glows - 2 ) continue;
				Glow[GlowCount] = new Vector4( Ev[e].x, Ground + EvIs[e].z + (big ? 1.4f : 0.6f), Ev[e].y, big ? 8f : 4.5f );
				GlowTint[GlowCount] = new Vector4( (big ? mix( Gold, Cream, 0.4f ) : what == Skate.Bail ? mix( Warn, Cream, 0.5f ) : Hot) * (BlastLight * (big ? 9f : 5f) * smoothstep( 0f, 0.03f, age ) * exp( -7f * age )), 0f );
				GlowCount++;
			}
			for ( int k = 0; k < Party.Max; k++ )
			{
				if ( SIs[k].x < 0.5f || (int)floor( SRide[k].x + 0.5f ) != Skate.Grinding || GlowCount >= Glows ) continue;
				Glow[GlowCount] = new Vector4( S[k].x, Ground + S[k].y + 0.25f, S[k].z, 3.4f );
				GlowTint[GlowCount] = new Vector4( Amber * (BlastLight * 3f * (0.8f + 0.2f * sin( Now * 41f + k ))), 0f );
				GlowCount++;
			}
		}

		MarkCount = Clearing || (rolling && Sparkle) ? Texels : 0;
		Was = Now;
	}

	/// <summary>The concrete's lasting marks: the two lines a board's wheels leave, darker in a carve, and the scuff of a bail.</summary>
	[Kernel( Stage = KernelStage.Frame, Threads = Texels, Local = 64, Count = nameof( MarkCount ) )]
	void Laid( uint id )
	{
		if ( Clearing ) { Mark[id] = 0f; return; }
		int tx = (int)id % Side, tz = (int)id / Side;
		var xz = new Vector2( tx + 0.5f, tz + 0.5f ) * (2f * Span / Side) - new Vector2( Span, Span );
		float mark = Mark[id];
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var was = SWas[k];
			if ( was.z < 0.02f ) continue;
			var here = new Vector2( S[k].x, S[k].z ); var from = new Vector2( was.x, was.y );
			if ( length( xz - here ) > 1.5f ) continue;
			var run = here - from;
			float gone = length( run );
			if ( gone > 1.2f || gone < 1e-4f ) continue;
			var side = new Vector2( run.y, -run.x ) * ((was.w > 0.1f ? 0f : 0.09f) / gone);
			float far = min( Apart( xz, from + side, here + side ), Apart( xz, from - side, here - side ) );
			mark = max( mark, was.z * (1f - smoothstep( was.w * 0.5f, was.w, far )) );
		}
		Mark[id] = mark;
	}

	float MarkAt( Vector2 xz )
	{
		var g = (xz + new Vector2( Span, Span )) * (Side / (2f * Span)) - new Vector2( 0.5f, 0.5f );
		var i = floor( g );
		var f = g - i;
		int x0 = clamp( (int)i.x, 0, Side - 1 ), x1 = min( x0 + 1, Side - 1 ), z0 = clamp( (int)i.y, 0, Side - 1 ), z1 = min( z0 + 1, Side - 1 );
		return mix( mix( Mark[x0 + z0 * Side], Mark[x1 + z0 * Side], f.x ), mix( Mark[x0 + z1 * Side], Mark[x1 + z1 * Side], f.x ), f.y );
	}

	/// <summary>What the round has left on the concrete, where the park's own ground is.</summary>
	Vector3 Marked( Vector3 col, Vector2 xz, float y )
	{
		float s = MarkAt( xz );
		if ( s < 0.01f || abs( y - Skate.High( xz ) ) > 0.2f ) return col;
		return mix( col, Scuff, min( s * (0.55f + 0.3f * Noise( xz * 13f )), 0.7f ) );
	}

	/// <summary>The spot: gold over all of it, pulsing, a bar of light crossing it; round it an outline, bright for as much of the way as it has time left; and, when it has just moved, a ring running out from it.</summary>
	Vector3 Spotlit( Vector3 col, Vector3 albedo, Vector2 xz, float y, bool flat )
	{
		var d = xz - new Vector2( SpotMid.x, SpotMid.y );
		if ( flat && Sparkle && SpotAge < 0.7f ) col += Gold * (0.45f * Band( length( d ) - 9f * Ease( SpotAge / 0.6f ), 0.22f ) * (1f - SpotAge / 0.7f));
		float along = d.x * SpotMid.z + d.y * SpotMid.w, across = d.x * SpotMid.w - d.y * SpotMid.z;
		float beyond = max( abs( along ) - SpotSize.x, abs( across ) - SpotSize.y );
		if ( beyond > Fringe + 0.25f || y > SpotSize.z + 0.7f ) return col;
		float fresh = exp( -SpotAge * 5f );
		if ( beyond < 0f && Glowing )
		{
			bool lengthwise = SpotSize.x >= SpotSize.y;
			float on = lengthwise ? along / SpotSize.x : across / SpotSize.y;
			float bar = Band( on - (fract( Now * 0.55f ) * 2.8f - 1.4f), 0.16f ), pulse = 0.5f + 0.5f * sin( Now * 5.2f );
			col = mix( col, col * new Vector3( 1.5f, 1.12f, 0.22f ) + albedo * Gold * 0.06f, 0.45f + 0.15f * pulse + 0.25f * fresh );
			col += (albedo * 0.8f + 0.04f) * Gold * (0.35f * bar + 0.25f * exp( beyond * 2.5f ));
		}
		if ( !flat ) return col;
		float line = abs( beyond - Fringe ), turn = atan( across / SpotSize.y, along / SpotSize.x ) / Tau + 0.5f;
		bool lit = turn <= SpotLeft;
		col = mix( col, Ink, (lit ? 0.7f : 0.12f) * (1f - smoothstep( 0.17f, 0.25f, line )) );
		var tone = lit ? mix( Gold, Cream, max( fresh, Band( fract( turn - Now * 0.3f ) - 0.5f, 0.03f ) ) ) * 1.4f : Gold * 0.8f;
		return mix( col, tone, (lit ? 0.98f : 0.3f) * (1f - smoothstep( lit ? 0.1f : 0.05f, lit ? 0.15f : 0.09f, line )) );
	}

	/// <summary>Over the spot's middle, or over the near side of one by the far wall, where the HUD's bar would lie across it: a dial that says x2, in a ring that runs out with the spot's time. A rail that is the spot is gold from end to end.</summary>
	Vector3 Dial( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		if ( SpotSize.w > 0.5f )
		{
			var half = new Vector3( SpotMid.z, 0f, SpotMid.w ) * (SpotSize.x - 0.55f); var mid = new Vector3( SpotMid.x, Ground + SpotSize.z, SpotMid.y );
			var bar = Near( eye, rd, mid - half, mid + half );
			if ( bar.y < depth + 0.15f )
			{
				col = mix( col, mix( Gold, Cream, 0.3f + 0.3f * sin( Now * 5.2f ) ) * 1.5f, 0.97f * (1f - smoothstep( 0.04f, 0.085f, bar.x )) );
				if ( Glowing ) col += Gold * (0.3f * exp( -bar.x * bar.x / 0.08f ));
			}
		}
		var over = new Vector2( SpotMid.x, max( SpotMid.y, 4f - SkateTable.Half ) );
		var anchor = new Vector3( over.x, Ground + (over.y > SpotMid.y ? Skate.High( over ) : SpotSize.z) + 2.5f + 0.1f * sin( Now * 2.4f ), over.y );
		if ( dot( anchor - eye, rd ) > depth + 0.3f ) return col;
		if ( Sparkle && SpotAge < 0.6f )
			for ( int j = 0; j < Loop.Rolled( 8 ); j++ )
			{
				uint h = Random.Hash( (uint)(Spot * 16 + j), 61u );
				var at = Flung( anchor, (Random.Direction( h ) + Up * 0.5f).Normal, 5f + 3f * Random.Float( h + 1u ), 3f, 5f, SpotAge );
				if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
				col = mix( col, mix( Gold, Cream, 0.4f ) * 1.2f, clamp( 1.6f * Star( Facing( eye, rd, at ) / (0.24f * (1f - SpotAge / 0.6f) + 0.03f) ), 0f, 1f ) );
			}
		var q = Facing( eye, rd, anchor ) / (1.3f + 0.6f * exp( -SpotAge * 7f ));
		float far = length( q );
		if ( far > 0.86f ) return col;
		float turn = atan( q.x, q.y ) / Tau, rim = 1f - smoothstep( 0.05f, 0.075f, abs( far - 0.74f ) );
		turn = turn < 0f ? turn + 1f : turn;
		col = mix( col, Ink, 0.82f * (1f - smoothstep( 0.8f, 0.86f, far )) );
		col = mix( col, turn <= SpotLeft ? mix( Gold, Cream, exp( -SpotAge * 5f ) ) * 1.3f : Cream * 0.22f, rim );
		var g = new Vector2( q.x / 0.094f + 5.5f, 3.5f - q.y / 0.094f );
		if ( g.x < 0f || g.y < 0f ) return col;
		float cell = Sign( (int)g.x, (int)g.y ) * (1f - smoothstep( 0.44f, 0.5f, max( abs( fract( g.x ) - 0.5f ), abs( fract( g.y ) - 0.5f ) ) ));
		return mix( col, mix( Gold, Cream, 0.35f + 0.25f * sin( Now * 5.2f ) ) * 1.35f, cell );
	}

	/// <summary>What has just happened, on the ground: a landing's ring, cream and small when plain, gold and wide in a combo; an ollie's; a cleared gap's; a bail's in red; a banked combo's in its seat's colour.</summary>
	Vector3 Ringed( Vector3 col, Vector2 xz, float y )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)ev.w;
			float age = Now - ev.z;
			if ( (what != Skate.Landed && what != Skate.Popped && what != Skate.Bail && what != Skate.Banked && what != Skate.Gapped) || age < 0f || age > 0.5f || abs( y - EvIs[e].z ) > 0.7f ) continue;
			float far = length( xz - new Vector2( ev.x, ev.y ) ), u = age / 0.5f, reach = 0.7f;
			if ( far > 3.8f ) continue;
			var tone = Dusty * 0.6f;
			if ( what == Skate.Landed )
			{
				var combo = SCombo[clamp( (int)EvIs[e].x, 0, Party.Max - 1 )];
				float good = clamp( combo.x * combo.y / BigBank, 0f, 1f );
				reach = 0.8f + 1.5f * good; tone = mix( Cream * 0.85f, Gold * 1.1f, smoothstep( 0.1f, 0.45f, good ) );
			}
			else if ( what == Skate.Gapped ) { reach = 2.1f; tone = Cream; }
			else if ( what == Skate.Bail ) { reach = 2.3f; tone = Warn * 0.85f; }
			else if ( what == Skate.Banked ) { reach = EvIs[e].w >= BigBank ? 3.3f : 1.5f; tone = mix( Seat( party, EvIs[e].x ), Gold, 0.3f ) * 1.1f; }
			col = mix( col, tone, clamp( Band( far - 0.25f - (reach - 0.25f) * Ease( u ), 0.06f + 0.1f * u ) * (1f - u) * 1.25f, 0f, 0.92f ) );
		}
		return col;
	}

	/// <summary>Under every skater: its shadow, smaller and fainter the higher it flies, in a ring of its seat's colour; whoever plays has the brighter ring, dashes turning round it and an arrow the way their stick points.</summary>
	Vector3 Under( Vector3 col, Vector2 xz, float y )
	{
		var party = Scene.First<Party>();
		float ground = -100f;
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( SIs[k].x < 0.5f ) continue;
			var h = S[k];
			var d = xz - new Vector2( h.x, h.z );
			float far = length( d );
			bool own = k == ViewSeat, low = h.y - SIs[k].y < 0.3f;
			if ( far > Ring + (own ? 2f : 0.5f) ) continue;
			if ( ground < -50f ) ground = Skate.High( xz );
			if ( abs( y - ground ) > 0.2f ) return col;
			if ( y > h.y + (low ? 0.9f : 0.12f) || (low && y < h.y - 0.9f) ) continue;
			var tint = Seat( party, k );
			float high = max( h.y - y, 0f ), small = 1f / (1f + 0.4f * high);
			float fore = d.x * sin( h.w ) + d.y * cos( h.w ), side = d.x * cos( h.w ) - d.y * sin( h.w );
			float blob = length( new Vector2( fore / (0.66f * small), side / (0.46f * small) ) );
			col = mix( col, Ink, (0.34f + 0.42f * small) * (1f - smoothstep( 0.55f, 1f, blob )) );
			float line = own ? 0.085f : 0.06f, shown = 0.65f + 0.35f * small;
			col = mix( col, Ink, 0.75f * shown * (1f - smoothstep( line, line * 1.8f, abs( far - Ring ) )) );
			col = mix( col, tint * (own ? 1.15f : 1f), (own ? 0.98f : 0.94f) * shown * (1f - smoothstep( line * 0.55f, line, abs( far - Ring ) )) );
			if ( own ) col = mix( col, Cream, 0.92f * Band( far - Ring - 0.22f, 0.045f ) * step( 0.7f, fract( atan( d.x, d.y ) * 4f / Tau + 0.125f + Now * 0.2f ) ) );
			float pushed = length( Stick );
			if ( !own || pushed < 0.15f ) continue;
			var way = Stick / pushed;
			var q = d - way * (Ring + 0.75f);
			float along = dot( q, way ), across = abs( q.x * way.y - q.y * way.x ), wide = 0.4f * clamp( (0.4f - along) / 0.7f, 0f, 1f );
			float head = step( -0.3f, along ) * step( along, 0.4f );
			col = mix( col, Ink, 0.7f * head * (1f - smoothstep( wide + 0.03f, wide + 0.11f, across )) );
			col = mix( col, mix( Cream, tint, 0.35f ) * 1.15f, 0.97f * head * step( -0.26f, along ) * (1f - smoothstep( wide - 0.04f, wide, across )) );
		}
		return col;
	}

	/// <summary>The rig's spotlights: their pools of light.</summary>
	Vector3 Pooled( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var col = Vector3.Zero;
		for ( int i = 0; i < Loop.Rolled( Spots ); i++ )
		{
			float lit = LampAxis[i].w;
			if ( lit <= 0.01f ) continue;
			var delta = LampFrom( i, Ground ) - p;
			float run = delta.Length;
			var l = delta / run;
			float facing = dot( n, l );
			if ( facing <= 0f ) continue;
			float cone = smoothstep( 0.972f, 0.99f, dot( -l, new Vector3( LampAxis[i].x, LampAxis[i].y, LampAxis[i].z ) ) );
			if ( cone < 0.002f ) continue;
			col += albedo * LampTone * (SpotPower * lit * cone * facing / (1f + run * run * 0.004f));
		}
		return col;
	}

	/// <summary>A spotlight's light in the air between the eye and the pixel: the chord the view ray cuts through its cone.</summary>
	Vector3 Beams( Vector3 eye, Vector3 view, float reach )
	{
		var col = Vector3.Zero;
		for ( int i = 0; i < Loop.Rolled( Spots ); i++ )
		{
			float lit = LampAxis[i].w;
			if ( lit <= 0.01f ) continue;
			var from = LampFrom( i, Ground );
			var axis = new Vector3( LampAxis[i].x, LampAxis[i].y, LampAxis[i].z );
			var w = eye - from;
			float b = dot( view, axis ), d = dot( view, w ), e = dot( axis, w ), slant = 1f - b * b;
			if ( slant < 0.03f ) continue;
			float along = min( (b * e - d) / slant, reach );
			if ( along < 0f ) continue;
			var q = eye + view * along - from;
			float s = dot( q, axis ), end = axis.y < -0.05f ? (from.y - Ground) / -axis.y : 60f;
			if ( s < 0.25f || s > end ) continue;
			float wide = 0.08f + s * 0.1f, off = (q - axis * s).Length;
			if ( off >= wide ) continue;
			float core = 1f - off * off / (wide * wide);
			float chord = min( 2f * wide * sqrt( core ) / sqrt( slant ), 9f );
			col += LampTone * (SpotPower * BeamHaze * lit * chord * core / (1f + s * s * 0.012f));
		}
		return col;
	}

	Vector3 Lit( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var col = Vector3.Zero;
		for ( int k = 0; k < Loop.Rolled( Glows ); k++ )
		{
			if ( k >= GlowCount ) break;
			var delta = new Vector3( Glow[k].x, Glow[k].y, Glow[k].z ) - p;
			float d2 = dot( delta, delta ), reach = Glow[k].w;
			if ( d2 >= reach * reach ) continue;
			float window = 1f - d2 / (reach * reach);
			col += albedo * new Vector3( GlowTint[k].x, GlowTint[k].y, GlowTint[k].z ) * (window * window * (0.2f + 0.8f * max( dot( n, delta ) / sqrt( max( d2, 1e-4f ) ), 0f )) / (1f + d2 * 0.05f));
		}
		return col;
	}

	/// <summary>The arc a board has drawn through its flip, in its seat's colour, thinning as it fades.</summary>
	Vector3 Trail( Vector3 col, int k, Vector3 eye, Vector3 rd, float depth )
	{
		var bound = TrBound[k];
		if ( bound.w <= 0f ) return col;
		var hub = new Vector3( bound.x, bound.y, bound.z ) - eye;
		float pass = dot( hub, rd ), cover = 0f;
		if ( dot( hub, hub ) - pass * pass > bound.w * bound.w ) return col;
		var a = TrPt[k * Pts];
		float flipA = TrIs[k * Pts];
		for ( int j = 1; j < Loop.Rolled( Pts ); j++ )
		{
			if ( j >= TrN[k] ) break;
			var b = TrPt[k * Pts + j];
			float flipB = TrIs[k * Pts + j];
			if ( flipA > 0.5f && flipB > 0.5f )
			{
				var cord = Near( eye, rd, new Vector3( a.x, a.y, a.z ), new Vector3( b.x, b.y, b.z ) );
				float fade = 1f - mix( Now - a.w, Now - b.w, cord.z ) / Hangs, wide = 0.03f + 0.1f * fade;
				if ( fade > 0f && cord.y < depth + 0.1f ) cover = max( cover, fade * (1f - smoothstep( wide * 0.45f, wide, cord.x )) );
			}
			a = b; flipA = flipB;
		}
		if ( cover <= 0.01f ) return col;
		var party = Scene.First<Party>();
		return mix( col, mix( Seat( party, k ), Cream, 0.3f * cover ) * 1.25f, min( cover * 1.15f, 0.92f ) );
	}

	/// <summary>What a skater itself throws: the line it stands on high in the air, a ring for every half turn it spins, a grind's sparks and the glow of the metal, streaks of speed, a carve's dust, the stars of a bail.</summary>
	Vector3 Riders( Vector3 col, Vector3 eye, Vector3 rd, float depth, float pixel )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( SIs[k].x < 0.5f ) continue;
			var h = S[k]; var go = SGo[k];
			int state = (int)floor( SRide[k].x + 0.5f );
			float air = h.y - SIs[k].y, fast = SIs[k].z, carve = SIs[k].w;
			var c = new Vector3( h.x, Ground + h.y, h.z );
			var tint = Seat( party, k );
			if ( air > 1.2f && Glowing )
			{
				var cord = Near( eye, rd, new Vector3( h.x, Ground + SIs[k].y, h.z ), c );
				if ( cord.y < depth + 0.05f )
				{
					float wide = max( 0.016f, cord.y * pixel * 1.1f ), q = cord.x / wide, up = cord.z * air;
					col += mix( tint, Cream, 0.45f ) * (0.3f * exp( -q * q ) * (0.4f + 0.6f * cord.z) + 0.55f * Band( fract( up + 0.5f ) - 0.5f, 0.035f ) * exp( -q * q * 0.05f ) * step( 0.5f, up ));
				}
			}
			float turned = Now - STurn[k].x;
			if ( turned < 0.45f && Sparkle && abs( rd.y ) > 1e-3f )
			{
				float t = (c.y + 0.55f - eye.y) / rd.y;
				var on = eye + rd * t;
				float far = length( new Vector2( on.x - c.x, on.z - c.z ) );
				if ( t > 0f && t < depth + 0.1f && far < 1.9f ) col = mix( col, mix( tint, Cream, 0.25f ) * 1.3f, clamp( 1.3f * Band( far - 0.35f - 1.15f * Ease( turned / 0.35f ), 0.05f + 0.05f * turned ) * (1f - turned / 0.45f), 0f, 0.95f ) );
			}
			bool grinding = state == Skate.Grinding, down = state == Skate.Bailed, swift = fast > Swift && !down, dusty = carve > 0.3f;
			if ( !grinding && !down && !swift && !dusty ) continue;
			var hub = c + Up * 0.5f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 9f ) continue;
			var way = fast > 0.1f ? new Vector3( go.x, 0f, go.z ) / fast : new Vector3( sin( h.w ), 0f, cos( h.w ) );
			var right = new Vector3( way.z, 0f, -way.x );
			if ( grinding )
			{
				var touch = c + Up * 0.04f;
				if ( Glowing )
				{
					var metal = Near( eye, rd, touch - way * 1.7f, touch + way * 0.3f );
					if ( metal.y < depth + 0.12f ) col = mix( col, mix( Amber, Hot, metal.z ) * 1.5f, 0.95f * (1f - smoothstep( 0.03f, 0.12f, metal.x )) * metal.z * metal.z );
					var core = Soft( eye, rd, touch, 0.34f );
					if ( core.y < depth + 0.2f ) col = mix( col, Hot * 1.7f, clamp( 1.3f * core.x * core.x * (0.7f + 0.3f * sin( Now * 37f + k )), 0f, 0.95f ) );
				}
				if ( Sparkle )
					for ( int j = 0; j < 3; j++ )
					{
						float flick = 0.6f + 0.4f * sin( Now * (23f + 7f * j) + k * 2f + j );
						var spray = Near( eye, rd, touch, touch - way * ((0.8f + 0.45f * j) * flick) + right * ((j - 1f) * 0.4f * flick) + Up * ((0.35f + 0.25f * j) * flick) );
						if ( spray.y > depth + 0.05f ) continue;
						col = mix( col, mix( Hot, Amber, spray.z ) * 1.6f, 0.9f * (1f - spray.z) * (1f - smoothstep( 0.015f, 0.05f + 0.05f * spray.z, spray.x )) );
					}
				if ( Sparkle )
					for ( int j = 0; j < Loop.Rolled( 16 ); j++ )
					{
						uint seed = Random.Hash( (uint)(k * 32 + j), 23u );
						float rate = 2.2f + 1.8f * Random.Float( seed ), beat = Now * rate + Random.Float( seed + 1u ), life = fract( beat ), age = life / rate;
						uint id = Random.Hash( seed, (uint)beat );
						var fling = (right * (Random.Float( id ) - 0.5f) * 1.8f + way * (0.5f * Random.Float( id + 1u )) + Up * (0.5f + 0.9f * Random.Float( id + 2u ))).Normal;
						var flown = touch - way * (fast * 0.85f * age) + fling * ((4f + 4.5f * Random.Float( id + 3u )) * age) - Up * (6f * age * age);
						var at = new Vector3( flown.x, max( flown.y, Ground + 0.03f ), flown.z );
						if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
						var f = Facing( eye, rd, at );
						float size = 0.2f * (1f - 0.5f * life);
						col = mix( col, mix( Hot, Amber, life ) * 1.7f, clamp( 1.6f * (j % 2 == 0 ? Star( f / (size * 2.4f) ) : Band( length( f ) / size, 0.6f )) * (1f - life * life), 0f, 1f ) );
					}
			}
			if ( swift && Sparkle )
				for ( int j = 0; j < 4; j++ )
				{
					var from = c + right * ((j - 1.5f) * 0.26f) + Up * (0.3f + 0.35f * (j & 1)) - way * 0.35f;
					var line = Near( eye, rd, from, from - way * ((0.9f + 0.35f * j) * clamp( (fast - Swift) / 3f + 0.4f, 0f, 1.4f ) * (0.7f + 0.3f * sin( Now * 19f + j * 2.1f + k ))) );
					if ( line.y > depth ) continue;
					col += mix( Cream, tint, 0.3f ) * (0.45f * (1f - line.z) * (1f - line.z) * (1f - smoothstep( 0.012f, 0.045f + 0.03f * line.z, line.x )));
				}
			if ( dusty && Sparkle )
			{
				var out2 = right * (go.w > 0f ? -1f : 1f);
				var puff = Soft( eye, rd, c - way * 0.25f + out2 * 0.35f + Up * 0.12f, 0.42f );
				if ( puff.y < depth + 0.2f ) col = mix( col, Dusty + col * 0.4f, clamp( 0.5f * puff.x * carve * (0.6f + 0.4f * Noise( new Vector2( Now * 7f, k * 3f ) )), 0f, 0.45f ) );
				for ( int j = 0; j < Loop.Rolled( 5 ); j++ )
				{
					uint seed = Random.Hash( (uint)(k * 32 + j), 31u );
					float beat = Now * (2.4f + 1.4f * Random.Float( seed )) + Random.Float( seed + 1u ), life = fract( beat );
					uint id = Random.Hash( seed, (uint)beat );
					var fling = (out2 * (0.6f + Random.Float( id )) - way * (0.4f * Random.Float( id + 1u )) + Up * (0.3f + 0.6f * Random.Float( id + 2u ))).Normal;
					var flown = c + fling * ((1.3f + 1.1f * Random.Float( id + 3u )) * life) - Up * (2.6f * life * life);
					var at = new Vector3( flown.x, max( flown.y, c.y + 0.03f ), flown.z );
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					col = mix( col, Dusty * 0.45f, clamp( 1.5f * Band( length( Facing( eye, rd, at ) ) / (0.07f * (1f - 0.5f * life)), 0.6f ) * (1f - life) * carve, 0f, 0.9f ) );
				}
			}
			if ( down && Sparkle )
				for ( int j = 0; j < 3; j++ )
				{
					float turn = Now * 8f + j * 2.0944f;
					var at = c + Up * 1.25f + new Vector3( sin( turn ), 0f, cos( turn ) ) * 0.42f;
					if ( dot( at - eye, rd ) > depth + 0.3f ) continue;
					col = mix( col, Yellow * 0.95f, clamp( 1.5f * Star( Facing( eye, rd, at ) / 0.19f ) * smoothstep( 0f, 0.2f, Now - SRide[k].y ), 0f, 1f ) );
				}
		}
		return col;
	}

	/// <summary>What has just happened, in the air: an ollie's and a landing's dust, a grind's first sparks, a bail's stars and dust, a bump's stars, a banked combo's stars, or a large one's burst of confetti.</summary>
	Vector3 Bursts( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)ev.w;
			float age = Now - ev.z;
			if ( what == 0 || what == Skate.Flipped || what == Skate.Spotted || what == Skate.Spun || what == Skate.Aired || what == Skate.Gapped || age < 0f || age > 1.5f ) continue;
			var about = EvIs[e];
			var from = new Vector3( ev.x, Ground + about.z + 0.2f, ev.y );
			var hub = from + Up * 0.7f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 16f ) continue;
			var tint = Seat( party, about.x );
			uint id = ((uint)e + (uint)(ev.z * 31f)) * 32u;
			if ( what == Skate.Popped || what == Skate.Pushed || what == Skate.Landed )
			{
				if ( age > 0.45f || !Sparkle ) continue;
				float much = what == Skate.Pushed ? 0.35f : 0.5f + 0.5f * clamp( about.w, 0f, 1f );
				for ( int j = 0; j < 3; j++ )
				{
					float turn = j * 2.0944f + ev.z * 7f;
					var puff = Soft( eye, rd, from - Up * 0.1f + new Vector3( sin( turn ), 0f, cos( turn ) ) * ((0.15f + 0.75f * Ease( age / 0.3f )) * much), 0.16f + 0.45f * age );
					if ( puff.y < depth + 0.2f ) col = mix( col, Dusty + col * 0.4f, clamp( 0.55f * puff.x * much * (1f - age / 0.45f), 0f, 0.45f ) );
				}
			}
			else if ( what == Skate.Ground )
			{
				if ( age > 0.4f || about.w > 0.5f ) continue;
				if ( Glowing )
				{
					var flash = Soft( eye, rd, from - Up * 0.15f, 0.25f + 0.6f * Ease( age / 0.1f ) );
					if ( flash.y < depth + 0.4f ) col += Hot * (0.9f * flash.x * flash.x * exp( -age * 14f ));
				}
				if ( !Sparkle ) continue;
				for ( int j = 0; j < Loop.Rolled( 8 ); j++ )
				{
					uint h = Random.Hash( id + (uint)j, 43u );
					var at = Flung( from - Up * 0.15f, (Random.Direction( h ) + Up * 0.8f).Normal, 4f + 4f * Random.Float( h + 1u ), 3f, 7f, age );
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					col = mix( col, mix( Hot, Amber, age / 0.4f ) * 1.6f, clamp( 1.6f * Star( Facing( eye, rd, at ) / (0.22f * (1f - age / 0.4f) + 0.03f) ), 0f, 1f ) );
				}
			}
			else if ( what == Skate.Bail || what == Skate.Bumped )
			{
				bool hard = what == Skate.Bail;
				if ( age > 0.7f ) continue;
				if ( Glowing )
				{
					var flash = Soft( eye, rd, from + Up * 0.3f, 0.3f + 0.7f * Ease( age / 0.1f ) );
					if ( flash.y < depth + 0.4f ) col += (hard ? mix( Warn, Cream, 0.5f ) : Cream) * ((hard ? 0.9f : 0.6f) * flash.x * flash.x * exp( -age * 13f ));
				}
				if ( !Sparkle ) continue;
				if ( hard )
				{
					var puff = Soft( eye, rd, from - Up * 0.05f, 0.4f + 1f * Ease( age / 0.4f ) );
					if ( puff.y < depth + 0.3f ) col = mix( col, Dusty + col * 0.4f, clamp( 0.6f * puff.x * (1f - age / 0.7f), 0f, 0.55f ) );
				}
				for ( int j = 0; j < Loop.Rolled( 8 ); j++ )
				{
					if ( !hard && j >= 4 ) break;
					uint h = Random.Hash( id + (uint)j, 29u );
					var at = Flung( from + Up * 0.5f, (Random.Direction( h ) * 0.8f + Up * 0.7f).Normal, (hard ? 4.5f : 3f) + 2.5f * Random.Float( h + 1u ), 3.2f, 5f, age );
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					col = mix( col, (hard ? Yellow : Cream) * 0.98f, clamp( 1.6f * Star( Facing( eye, rd, at ) / ((hard ? 0.26f : 0.18f) * (1f - age / 0.7f) + 0.03f) ), 0f, 1f ) );
				}
			}
			else if ( what == Skate.Banked )
			{
				bool big = about.w >= BigBank;
				if ( Glowing && age < 0.3f )
				{
					var flash = Soft( eye, rd, from + Up * 0.5f, (big ? 0.5f : 0.3f) + (big ? 1.2f : 0.5f) * Ease( age / 0.12f ) );
					if ( flash.y < depth + 0.4f ) col += mix( tint, Cream, 0.6f ) * ((big ? 0.9f : 0.5f) * flash.x * flash.x * exp( -age * 11f ));
				}
				if ( !Sparkle ) continue;
				if ( !big )
				{
					if ( age > 0.6f ) continue;
					for ( int j = 0; j < 5; j++ )
					{
						float turn = j * 1.2566f + ev.z * 5f;
						var at = from + Up * (0.7f + 2.4f * Ease( age / 0.6f )) + new Vector3( sin( turn ), 0f, cos( turn ) ) * (0.25f + 0.5f * age);
						if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
						col = mix( col, mix( tint, Cream, 0.4f ) * 1.15f, clamp( 1.6f * Star( Facing( eye, rd, at ) / (0.17f * (1f - age / 0.6f) + 0.03f) ), 0f, 1f ) );
					}
					continue;
				}
				for ( int j = 0; j < Loop.Rolled( 18 ); j++ )
				{
					uint h = Random.Hash( id + (uint)j, 19u );
					float life = 1f + 0.5f * Random.Float( h );
					if ( age > life ) continue;
					var at = Flung( from + Up * 0.4f, (Random.Direction( h + 1u ) * 0.8f + Up * 1.4f).Normal, 7f + 4f * Random.Float( h + 2u ), 3f, 6f, age ) + new Vector3( sin( age * 7f + j ), 0f, cos( age * 6f + j * 2f ) ) * (0.12f * age);
					var q = Facing( eye, rd, at );
					float flip = abs( sin( age * (10f + 6f * Random.Float( h + 3u )) + j ) ), size = 0.11f;
					if ( abs( q.x ) > size || abs( q.y ) > size * (0.25f + 0.75f * flip) || dot( at - eye, rd ) > depth ) continue;
					int hue = (int)(Random.Float( h + 4u ) * 4f);
					col = (hue == 0 ? Cream : hue == 1 ? Gold : tint * 1.3f) * (0.45f + 0.4f * flip) * (1f - 0.5f * smoothstep( life - 0.25f, life, age ));
				}
			}
		}
		return col;
	}

	/// <summary>What lies on the park's surfaces, for RampFx's pass: the last seconds' warmth, the lights of what has just happened, the spotlights' pools, the wheels' marks, the spot, the rings and the shadows. p: the surface's place, n: its normal.</summary>
	public Vector3 Grounded( Vector3 col, Vector3 p, Vector3 n, Vector3 albedo )
	{
		float y = p.y - Ground;
		if ( y < -0.6f || y > 12f || abs( p.x ) > Span + 3f || abs( p.z ) > Span + 3f ) return col;
		if ( Warm > 0f && Glowing ) col = col * mix( new Vector3( 1f, 1f, 1f ), new Vector3( 1.24f, 1.02f, 0.72f ), Warm ) + albedo * Amber * (0.05f * Warm);
		if ( GlowCount > 0 ) col += Lit( p, n, albedo );
		if ( Glowing && Lamped ) col += Pooled( p, n, albedo );
		if ( y > 3.2f || abs( p.x ) > Span || abs( p.z ) > Span ) return col;
		var xz = new Vector2( p.x, p.z );
		bool flat = n.y > 0.25f;
		if ( flat && Sparkle ) col = Marked( col, xz, y );
		if ( Spot >= 0 ) col = Spotlit( col, albedo, xz, y, flat );
		if ( flat && Sparkle && Now - EvAt < 0.55f ) col = Ringed( col, xz, y );
		if ( flat ) col = Under( col, xz, y );
		return col;
	}

	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		bool sky = px.Depth > 1e29f;
		float depth = sky ? 1e6f : px.Depth * Isl.Inch;
		float pixel = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y;
		var col = px.Color.Rgb;
		if ( Beamy ) col += Beams( eye, rd, depth );
		if ( Spot >= 0 ) col = Dial( col, eye, rd, depth );
		if ( Busy > 0 ) col = Riders( col, eye, rd, depth, pixel );
		if ( Sparkle && Trails > 0 )
			for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ ) col = Trail( col, k, eye, rd, depth );
		if ( Now - EvAt < 1.6f ) col = Bursts( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}

/// <summary>
/// What the skatepark's effects paint on its surfaces, and its scoreboard. SkateFx keeps the tables and draws what
/// is in the air after everything else; this pass lays SkateFx.Grounded on the ground: after the storey's lamps, so
/// that what it paints keeps its colour, and before the players' marks, so that nothing of it lies over them. Its
/// name is what puts it there: within one Order the passes run by name, after PartyLights and before Revelers. The
/// scoreboard is a wall of round dots with a bar for every seat in its colour, in the order they stand, as tall as
/// its score beside the best; in the round's last ten seconds it says x2 over them. It always draws.
/// </summary>
[Title( "Ramp effects" ), Category( "Party" ), Icon( "flare" ), Order( 93 )]
public sealed class RampFx : GpuComponent
{
	public const int Cols = 48, Rows = 16;
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );

	[Local] public bool Live;
	[Local] public float Ground;
	[Local] public float Beat;            // the last seconds' beat, 0 before them
	[Buffer( Party.Max )] public float[] Bar;         // a seat's score as a part of the best
	[Buffer( Party.Max )] public int[] Ranked;        // the seat in each place (-1: none)

	protected override bool ShouldDraw() => Live;

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var skate = Scene.First<Skate>();
		var fx = Scene.First<SkateFx>();
		bool coming = party.IsValid() && party.Floor == Party.Skate - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		Live = party.IsValid() && party.Started && skate.IsValid() && skate.Set && (party.Floor == Party.Skate || coming);
		if ( !Live ) return;
		Ground = Party.Level( Party.Skate );
		bool staged = fx.IsValid() && fx.TestRound, pretend = fx.IsValid() && fx.TestLast;
		float left = party.RoundSeconds - skate.Elapsed, top = 1f;
		bool last = pretend || (party.Floor == Party.Skate && party.Phase == Party.Play && left <= Skate.LastSeconds);
		Beat = !last ? 0f : 0.5f + 0.5f * exp( -3f * fract( pretend ? party.Clock : Skate.LastSeconds - left ) );
		for ( int k = 0; k < Party.Max; k++ )
		{
			var combo = skate.Combo[k]; var score = skate.Score[k];
			if ( staged ) SkateFxDrill.Tally( k, party.Clock, out combo, out score );
			Bar[k] = k < party.Players && party.State[k] != Party.Absent ? score.x : -1f;
			top = max( top, score.x );
			Ranked[k] = -1;
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			if ( Bar[k] < 0f ) continue;
			int ahead = 0;
			for ( int j = 0; j < Party.Max; j++ ) if ( j != k && Bar[j] >= 0f && (Bar[j] > Bar[k] || (Bar[j] == Bar[k] && j < k)) ) ahead++;
			Ranked[ahead] = k;
		}
		for ( int k = 0; k < Party.Max; k++ ) Bar[k] = max( Bar[k], 0f ) / top;
	}

	/// <summary>The scoreboard, where a ray meets it before anything else.</summary>
	Vector3 Scored( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		float tip = sin( SkateLamps.ScreenLean ), upright = cos( SkateLamps.ScreenLean ), toward = rd.y * tip + rd.z * upright;
		if ( toward > -1e-3f ) return col;
		var mid = new Vector3( SkateLamps.ScreenX, Ground + SkateLamps.ScreenY, SkateLamps.ScreenZ );
		float t = ((mid.y - eye.y) * tip + (mid.z - eye.z) * upright) / toward;
		if ( t <= 0f || t > depth + 0.3f ) return col;
		var hit = eye + rd * t;
		var q = new Vector2( (hit.x - mid.x) / SkateLamps.ScreenWide + 0.5f, 0.5f - ((hit.y - mid.y) * upright - (hit.z - mid.z) * tip) / SkateLamps.ScreenHigh );
		if ( q.x < 0f || q.x > 1f || q.y < 0f || q.y > 1f ) return col;
		var party = Scene.First<Party>();
		var g = new Vector2( q.x * Cols, q.y * Rows );
		int x = min( (int)g.x, Cols - 1 ), y = min( (int)g.y, Rows - 1 ), up = Rows - 1 - y;
		float lit = 0f;
		var tone = Cream;
		int seat = Ranked[min( x / 6, Party.Max - 1 )];
		if ( x % 6 > 0 && x % 6 < 5 && seat >= 0 )
		{
			float level = max( Bar[seat] * (Rows - 2f), 1f );
			var tint = party.Tint[seat];
			if ( up < level ) { lit = Beat > 0f ? 0.16f : up > level - 1f ? 1.5f : 0.75f; tone = new Vector3( tint.x, tint.y, tint.z ); }
		}
		if ( Beat > 0f && x >= 13 && x < 35 && y >= 1 && y < 15 )
		{
			if ( SkateFx.Sign( (x - 13) / 2, (y - 1) / 2 ) > 0.5f ) { lit = 1.2f + 0.8f * Beat; tone = mix( Gold, Cream, Beat * 0.6f ); }
			else if ( lit > 0f ) lit = 0.05f;
		}
		float pixel = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y, pitch = SkateLamps.ScreenWide / Cols;
		float round = 1f - smoothstep( 0.3f, 0.47f, length( fract( g ) - new Vector2( 0.5f, 0.5f ) ) );
		float cover = mix( round, 0.62f, smoothstep( 0.3f, 0.75f, t * pixel / pitch ) );
		return new Vector3( 0.01f, 0.008f, 0.018f ) + tone * (cover * (0.02f + lit));
	}

	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		var fx = Scene.First<SkateFx>();
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		bool sky = px.Depth > 1e29f;
		float depth = sky ? 1e6f : px.Depth * Isl.Inch;
		var col = px.Color.Rgb;
		var p = eye + rd * depth;
		if ( !sky && fx.IsValid() && fx.Live && p.y > Ground - 0.6f && p.y < Ground + 12f && abs( p.x ) < SkateFx.Span + 3f && abs( p.z ) < SkateFx.Span + 3f )
		{
			var surface = Scene.Albedo.Sample( px.Uv );
			var normal = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
			if ( surface.a >= 0.5f && normal.Length > 0.5f ) col = fx.Grounded( col, p, normal.Normal, surface.Rgb );
		}
		col = Scored( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
