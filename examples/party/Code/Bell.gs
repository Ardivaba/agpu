using static Sandbox.Gpu.Glsl;

/// <summary>
/// The bell: a round wooden floor at the top of a bell tower, open all round, with the tower's great bell hanging
/// low over its middle on a long rope. Whoever goes over the edge is out; the last one on the floor wins. Every seat
/// is inside a ball that it rolls by running in it: a ball gathers speed, keeps it and is slow to stop, and the
/// action is a burst of speed. The bell swings like a pendulum, slowly and where everyone can see it coming, and a
/// ball it meets is thrown hard, far enough to go over the edge. A ball that rams the bell pushes its swing, so the
/// bell can be sent at the others: whoever struck it last is credited with whom it throws. At the ends of a wide
/// swing the bell is too high to touch anyone. The floor is rings of planks and the outermost drops away every few
/// seconds after trembling, so everyone is driven in toward the bell and the round cannot stall.
/// Party rolls the seats (its sliding walk, with balls Ball in radius); BellBots plays the bots, BellPiece moves the
/// planks', the bell's and the balls' models, BellFx draws the marks, BellSound plays the sounds, all from these
/// ledgers. (Hand, Last and the ring's numbers are kept, unused, for the parts that still read them.)
/// </summary>
[Title( "Bell" ), Category( "Party" ), Icon( "notifications" ), Order( 38 )]
public sealed class Bell : GpuComponent
{
	public const int Rings = 8, Events = 32;
	public const int Rang = 1, Thrown = 2, Broken = 3, Dropped = 4, Fell = 5, Won = 6, Wound = 7, Bumped = 8;
	/// <summary>A seat's ball is Ball metres in radius: balls meet at twice that, and a ball whose middle is past the edge has gone over it.</summary>
	public const float Ball = 1f;
	/// <summary>The floor is Radius metres across its half at the start; its outermost ring of planks, RingWide wide, drops FirstDrop seconds into the round and the next every DropEvery after, each trembling Warns seconds first, down to a floor of RadiusLeast.</summary>
	public const float Radius = 10f, RingWide = 1f, RadiusLeast = 2f, FirstDrop = 8f, DropEvery = 4.5f, Warns = 1.6f;
	/// <summary>A ring: it is wound to the full in WindSeconds and goes off by itself HoldMost seconds after that; it reaches from ReachLeast metres (a tap) to ReachMost (the full), throws a seat at its middle at from ThrowLeast to ThrowMost metres a second and one at its rim at RimShare of that, and stuns it for from DazeLeast to DazeMost seconds; its seat cannot wind again for from RestLeast to RestMost seconds.</summary>
	public const float WindSeconds = 1f, HoldMost = 0.9f, ReachLeast = 2.8f, ReachMost = 6.5f, ThrowLeast = 4.5f, ThrowMost = 11f, RimShare = 0.45f, DazeLeast = 0.15f, DazeMost = 0.4f, RestLeast = 0.45f, RestMost = 1.1f;
	/// <summary>A ball that meets one that winds up at Bumps metres a second or faster breaks its ring: the winder is stunned BreakStuns seconds and knocked back at BreakThrow. A ball that winds up loses Brakes of its speed a second and cannot be run; two balls that meet at Clacks metres a second or faster are told (Bumped).</summary>
	public const float Bumps = 2.2f, BreakStuns = 0.5f, BreakThrow = 3f, Brakes = 3.5f, Clacks = 3.5f, Credits = 2.5f;
	/// <summary>A ram: of two balls that meet at Rams metres a second or faster the slower is stunned RamDazes seconds, so it cannot brake at once, and the faster is the one who last threw it; a ball rolling free loses Drag of its speed a second.</summary>
	public const float Rams = 4f, RamDazes = 0.25f, Drag = 1.2f;
	/// <summary>The bell is BellWide metres round where the balls meet it and hangs on Rope metres of rope; it swings Pace radians a second, losing Loses of that, never further than SwingMost from the middle, and can touch a ball only within Strikes metres of the middle (further out it is too high). It weighs Weighs balls and gives back Bounce of a meeting. It is first pulled FirstTug seconds into the round at Tug metres a second and again by DropTug whenever planks drop; a ball it throws is stunned BellStuns seconds; a strike that changes its speed by Tolls or more is told, at most once in TollEvery seconds; a throw is credited to its last striker for Owned seconds.</summary>
	public const float BellWide = 1.6f, Rope = 9.6f, Pace = 1.15f, Loses = 0.012f, SwingMost = 6.5f, Strikes = 4.3f, Weighs = 5f, Bounce = 0.9f, FirstTug = 2f, Tug = 5.5f, DropTug = 1.6f, BellStuns = 0.3f, Tolls = 0.8f, TollEvery = 0.45f, Owned = 6f;

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: the floor keeps all its rings.</summary>
	[Property] public bool TestWhole { get; set; }
	/// <summary>For pictures: this seat winds up to the full and holds it there, never going off (-1: none).</summary>
	[Property] public int TestWinds { get; set; } = -1;
	/// <summary>For pictures: nobody is put out over the edge.</summary>
	[Property] public bool TestSpare { get; set; }

	/// <summary>For pictures: the bell's first pull is this way (radians from +z toward +x; below 0: as the round has it).</summary>
	[Property] public float TestTug { get; set; } = -1f;

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public int Gone;           // rings of planks that have dropped
	[Local] public float Floor;        // the floor's radius now (metres)
	[Local] public float DropsAt;      // the round's second at which the next ring drops
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Blasts;         // rings let go this round
	[Local] public int Breaks;         // rings broken by a bump or a ring this round
	[Local] public int Winner;         // the last seat on the floor (-1: nobody yet)
	[Local] public Vector2 Swing;      // where the bell hangs over the floor (x, z; metres from the middle)
	[Local] public Vector2 SwingGo;    // how fast it swings (metres a second)
	[Local] public int Striker;        // the seat that last pushed it (-1: nobody)
	[Local] public float StruckAt;     // Clock of that
	[Local] public float TolledAt;     // Clock it was last told to have rung
	[Local] public bool Tugged;        // it has had its first pull
	[Buffer( Party.Max )] public Vector4[] Hand;   // how far its ring is wound 0..1 (0: it does not wind), Clock it began to wind, Clock it may wind again, 1 while its action was held
	[Buffer( Party.Max )] public Vector4[] Last;   // Clock of its last ring, how strong it was 0..1, Clock its ring was last broken, the seat that broke it + 1
	[Buffer( Party.Max )] public Vector4[] Hurt;   // the seat that last threw or broke it + 1 (0: nobody), Clock of that, how hard (metres a second), unused
	[Buffer( Party.Max )] public Vector4[] Met;    // Clock its ball last met another hard, the other seat + 1, how hard (metres a second), unused
	[Buffer( Party.Max )] public Vector4[] Tally;  // rings let go, seats it threw, rings it broke, seats it put over the edge
	[Buffer( Events )] public Vector4[] Event;     // what happened: x, z, Clock, Rang .. Wound
	[Buffer( Events )] public Vector4[] EventIs;   // the seat it was about, how strong 0..1 (Rang, Thrown) or the ring (Dropped), the other seat (who threw, who broke, who put it over; -1: nobody), how far the ring reached or how hard it threw

	public static Vector2 SpawnAt( int k ) { float turn = 0.7853982f * k + 0.3926991f; return new Vector2( sin( turn ), cos( turn ) ) * 5.5f; }
	/// <summary>How far a ring wound this much reaches (metres).</summary>
	public static float Reach( float wound ) => mix( ReachLeast, ReachMost, clamp( wound, 0f, 1f ) );
	/// <summary>How hard a ring wound this much throws a seat `far` metres from its middle (metres a second; 0: out of reach).</summary>
	public static float Throws( float wound, float far )
	{
		float reach = Reach( wound );
		if ( far >= reach ) return 0f;
		return mix( ThrowLeast, ThrowMost, clamp( wound, 0f, 1f ) ) * mix( 1f, RimShare, far / reach );
	}

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	/// <summary>Whether seat k winds a ring up now.</summary>
	public bool Winds( int k ) => Hand[k].y > 0f;
	/// <summary>Seconds until the next ring of planks drops (a large number once none will).</summary>
	/// <summary>How far the bell's lip has risen above where it hangs at rest (metres).</summary>
	public float Rise() => Rope - sqrt( max( Rope * Rope - dot( Swing, Swing ), 0f ) );
	/// <summary>Whether the bell is low enough to touch a ball now.</summary>
	public bool Low() => length( Swing ) <= Strikes;
	public float Drops() => Floor <= RadiusLeast + 0.01f || TestWhole ? 1e6f : max( DropsAt - Elapsed, 0f );

	void Told( int what, Vector2 at, int seat, float much, int other, float far, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, much, other, far );
	}

	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Gone = 0; Floor = Radius; DropsAt = FirstDrop; EventNext = 0; Blasts = 0; Breaks = 0; Winner = -1; Swing = Vector2.Zero; SwingGo = Vector2.Zero; Striker = -1; StruckAt = -100f; TolledAt = -100f; Tugged = false;
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		for ( int k = 0; k < Party.Max; k++ ) { Hand[k] = Vector4.Zero; Last[k] = new Vector4( -100f, 0f, -100f, 0f ); Hurt[k] = new Vector4( 0f, -100f, 0f, 0f ); Met[k] = new Vector4( -100f, 0f, 0f, 0f ); Tally[k] = Vector4.Zero; }
	}

	/// <summary>The bell swings on, and meets the balls: one it runs into is thrown, one that rams it pushes its swing.</summary>
	[Rolled]
	void Swings( Party party, float dt, float now )
	{
		SwingGo += (Swing * (-Pace * Pace) - SwingGo * (2f * Loses * Pace)) * dt;
		Swing += SwingGo * dt;
		float out0 = length( Swing );
		if ( out0 > SwingMost ) { Swing *= SwingMost / out0; SwingGo -= Swing / SwingMost * max( dot( SwingGo, Swing / SwingMost ), 0f ); }
		if ( !Low() || Winner >= 0 ) return;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			var at = Flat( party.At[k] );
			var off = at - Swing;
			float far = length( off );
			if ( far >= Ball + BellWide || far < 1e-3f ) continue;
			var away = off / far;
			var roll = Flat( party.Go[k] );
			float closing = dot( roll - SwingGo, away );
			party.Shove( k, new Vector3( away.x, 0f, away.y ) * ((Ball + BellWide - far) * 14f * dt) );
			if ( closing >= 0f ) continue;
			float mine = max( -dot( roll, away ), 0f ), its = max( dot( SwingGo, away ), 0f );
			float jolt = -(1f + Bounce) * closing / (1f + 1f / Weighs);
			party.Shove( k, new Vector3( away.x, 0f, away.y ) * jolt );
			SwingGo -= away * (jolt / Weighs);
			if ( mine > its )
			{
				if ( mine < Bumps ) continue;
				Striker = k; StruckAt = now;
				Tally[k] = new Vector4( Tally[k].x + 1f, Tally[k].y, Tally[k].z, Tally[k].w );
				if ( jolt / Weighs < Tolls || now - TolledAt < TollEvery ) continue;
				TolledAt = now; Blasts++;
				Told( Rang, Swing, k, clamp( jolt / Weighs / 3f, 0.15f, 1f ), -1, BellWide + Ball, now );
				party.Jolt( party.Bot[k] == 0 ? 0.35f : 0.15f );
				continue;
			}
			if ( its < 1.5f ) continue;
			int by = Striker >= 0 && Striker != k && now - StruckAt < Owned ? Striker : -1;
			party.Stun( k, BellStuns );
			Hurt[k] = new Vector4( by + 1, now, jolt, 0f );
			if ( by >= 0 ) Tally[by] = new Vector4( Tally[by].x, Tally[by].y + 1f, Tally[by].z, Tally[by].w );
			Told( Thrown, at, k, clamp( jolt / 12f, 0.2f, 1f ), by, jolt, now );
			party.Jolt( party.Bot[k] == 0 ? 0.6f : 0.3f );
			if ( now - TolledAt < TollEvery ) continue;
			TolledAt = now;
			Told( Rang, Swing, max( by, 0 ), clamp( jolt / 12f, 0.3f, 1f ), -1, BellWide + Ball, now );
		}
	}

	/// <summary>Balls that have just met hard are told, once a meeting.</summary>
	[Rolled]
	void Meets( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
			for ( int j = k + 1; j < party.Players; j++ )
			{
				if ( party.State[k] != Party.Alive || party.State[j] != Party.Alive ) continue;
				var off = Flat( party.At[j] ) - Flat( party.At[k] );
				float far = length( off );
				if ( far > Ball * 2f + 0.15f || far < 1e-3f ) continue;
				float hard = abs( dot( Flat( party.Go[j] ) - Flat( party.Go[k] ), off / far ) );
				if ( hard < Clacks || (now - Met[k].x < 0.25f && (int)Met[k].y == j + 1) ) continue;
				Met[k] = new Vector4( now, j + 1, hard, 0f ); Met[j] = new Vector4( now, k + 1, hard, 0f );
				Told( Bumped, (Flat( party.At[j] ) + Flat( party.At[k] )) * 0.5f, k, 0f, j, hard, now );
				if ( hard < Rams ) continue;
				bool faster = length( Flat( party.Go[k] ) ) >= length( Flat( party.Go[j] ) );
				int rammer = faster ? k : j, rammed = faster ? j : k;
				party.Stun( rammed, RamDazes );
				Hurt[rammed] = new Vector4( rammer + 1, now, hard, 0f );
			}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Bell;
		bool coming = party.Floor == Party.Bell - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		bool playing = party.Phase == Party.Play;
		if ( playing ) Elapsed = party.Since + TestElapsed;
		party.Bounds( new Vector4( 0f, 0f, max( Floor - 1.6f, 0.8f ), 0f ), Vector4.Zero );
		if ( !playing ) return;
		if ( !TestWhole && Floor > RadiusLeast + 0.01f && Elapsed >= DropsAt )
		{
			Gone++; Floor = max( Radius - RingWide * Gone, RadiusLeast ); DropsAt = Elapsed + DropEvery;
			Told( Dropped, Vector2.Zero, -1, Gone, -1, Floor, now );
			party.Jolt( 0.4f );
			float fast = length( SwingGo );
			var along = fast > 0.3f ? SwingGo / fast : length( Swing ) > 0.3f ? Swing / -length( Swing ) : new Vector2( 0.7071f, 0.7071f );
			SwingGo += along * DropTug;
		}
		if ( !Tugged && Elapsed >= FirstTug )
		{
			float turn = TestTug >= 0f ? TestTug : Random.Float( (uint)(Round * 37 + party.Luck * 11 + 5) ) * 6.2831855f;
			Tugged = true; SwingGo = new Vector2( sin( turn ), cos( turn ) ) * Tug; TolledAt = now;
			Told( Rang, Swing, 0, 0.7f, -1, BellWide + Ball, now );
		}
		Swings( party, dt, now );
		Meets( party, now );
		int standing = 0, last = -1;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			var at = Flat( party.At[k] );
			if ( length( at ) > Floor + 0.1f && !TestSpare )
			{
				int by = now - Hurt[k].y < Credits ? (int)Hurt[k].x - 1 : -1;
				if ( by >= 0 ) Tally[by] = new Vector4( Tally[by].x, Tally[by].y, Tally[by].z, Tally[by].w + 1f );
				Hand[k] = new Vector4( 0f, 0f, Hand[k].z, Hand[k].w );
				Told( Fell, at, k, 0f, by, length( Flat( party.Go[k] ) ), now );
				party.Out( k );
				continue;
			}
			standing++; last = k;
		}
		if ( standing != 1 || Winner >= 0 ) return;
		Winner = last;
		Told( Won, Flat( party.At[last] ), last, 0f, -1, 0f, now );
	}
}
