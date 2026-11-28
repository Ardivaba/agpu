using static Sandbox.Gpu.Glsl;

/// <summary>
/// The skatepark's bots. One thread a seat, every frame. Each skates a line of its own choosing: a part of the park
/// (a shape or a rail, numbered as Skate.Spot numbers them), a place to start its run-up from, the way through it and
/// the spot it leaves the ground at. It picks by its style (tech, vert or rails), by how far it has to go and how
/// it is rolling, by who is already there, by what it did last, and by the spot, the more eagerly the further behind
/// it is. It crouches ahead of a lip for the height it wants and holds it through, pops before a rail so as to come
/// down on it, higher when it means to flip on the way, and carves up a pipe along its coping to lock onto it; a
/// good one takes a coping toward the corner where the two pipes meet and pops off it over the corner into the other
/// pipe. In the air it works out how long it has: the
/// flips it has time for and has done least in this combo, a grab on a big air let go in time, a spin in half turns, one more than it has time for when it is rash.
/// It pops off a rail before its end, or now and then, greedy, rides it out, hops on the flat to keep a combo going, and a careful one stops tricking and
/// rolls its combo into the bank. It steers round the others, queues for a busy line or gives it up, and backs out
/// of a wall. What it gets wrong it gets wrong like a skater: a pop mistimed, a flip begun too low, a spin let go
/// of early or late, a rail missed. OnUpdate tells Party (Party.Will) and keeps the round's ledger.
/// </summary>
[Title( "Skate Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 33 )]
public sealed class SkateBots : GpuComponent
{
	public const int Max = Party.Max, Targets = SkateTable.Shapes + SkateTable.Rails;
	public const int Wait = 0, Seek = 1, Run = 2, Air = 3, Away = 4, Back = 5, Down = 6;
	public const int Tech = 0, Vert = 1, Rails = 2;
	public const int Pipe = 0, Ramp = 1, Bank = 2, Hip = 3, Block = 4, Bar = 5, Lip = 6;
	public const int MidFlip = 1, Sideways = 2, Struck = 3, Fell = 4;
	public const int Notes = 16, Rode = 1, Missed = 2, Slow = 3, Crowded = 4, Wiped = 5, Stuck = 6;
	const float Over = 2f, TrickIn = 0.85f, Corner = 3.4f;
	const float Edge = SkateTable.Half - 0.9f, Body = 1.1f, Tap = 0.07f, Rest = 0.07f, Light = 0.4f, Widest = Skate.Opposed - 0.2f;

	/// <summary>Every bot skates this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>Every bot is this daring (0 banks small combos and keeps a wide margin, 1 goes for one trick more; below 0: each seat its own).</summary>
	[Property] public float TestDaring { get; set; } = -1f;
	/// <summary>Every bot skates this style (0 tech, 1 vert, 2 rails; below 0: each seat its own).</summary>
	[Property] public int TestStyle { get; set; } = -1;
	/// <summary>Every bot shows off this much (spins, grabs, long grinds; below 0: each seat its own).</summary>
	[Property] public float TestShow { get; set; } = -1f;
	/// <summary>Every bot skates this part of the park only (a shape, or SkateTable.Shapes + a rail; below 0: its own choice).</summary>
	[Property] public int TestTarget { get; set; } = -1;
	/// <summary>How much the bots skate above themselves behind whoever plays and take more risks ahead (0: not at all).</summary>
	[Property] public float Band { get; set; } = 1f;

	[Local] public int Live;
	[Local] public bool Set;
	[Local] public float EventSeen;             // Clock of the newest of the park's events already counted
	[Buffer( Max )] public Vector4[] Who;       // the seat's character: skill, daring, style (Tech, Vert, Rails), showiness
	[Buffer( Max )] public Vector4[] Mind;      // Clock from which it skates, how it is banded -1..1 (above 0: it is behind), Clock of its next hop on the flat at the earliest, the part of the park it skated before this one
	[Buffer( Max )] public Vector4[] Plan;      // the part of the park it is going for (-1: none), what it is doing (Wait .. Down), Clock it began that, which way round it takes it (-1, 1)
	[Buffer( Max )] public Vector4[] Route;     // where across the part it goes -1..1 (a coping, Over or -Over: toward that end of it and off it over the corner into the other pipe), how far it means to crouch (0: not at all), 1 = it has left the ground on this line, 2 = it has ground on it, Clock it holds a hop's crouch until (0: none)
	[Buffer( Max )] public Vector4[] Hand;      // in the air or on a rail: holds the action until, keeps off it until, the trick it presses for, flips begun in this air (on a rail: 1 = it means to ride this one to its very end); on the ground: z = 1 it has crouched for this line, w = how far before the spot it lets go (metres)
	[Buffer( Max )] public Vector4[] Flight;    // seconds more than it has that it thinks it has in this air (0: it reads it right), the spin it means in this air (radians, signed as Skate.Trick's), 1 = it has queued on this line, 0
	[Buffer( Max )] public Vector4[] Past;      // last frame: what it was doing, the trick in hand, how far through it, how far it had spun
	[Buffer( Max )] public Vector4[] Seen;      // last frame: Clock it last banked, what its combo was worth, tricks in its combo, 0
	[Buffer( Max )] public Vector4[] Feet;      // Clock it last moved, backs out until, the side it turns backing out, 0
	[Buffer( Max )] public Vector4[] Lines;     // lines it got as far as the run-up of, left the ground on, landed, gave up (too slow, too fast for a short rail, never left the ground, too long)
	[Buffer( Max )] public Vector4[] Flips;     // kickflips, heelflips, shuvits, varials it began
	[Buffer( Max )] public Vector4[] Airs;      // grabs, half turns it meant to spin, grinds, hops on the flat
	[Buffer( Max )] public Vector4[] Best;      // the most a combo of its was worth, the most tricks in one, combos banked, combos lost to a bail
	[Buffer( Max )] public Vector4[] Falls;     // bails landing mid-flip or holding a grab, landing between two half turns, struck by someone, of any other kind
	[Buffer( Max )] public Vector4[] Slips;     // pops it mistimed, flips it went for with too little air left, spins it let go of wrong, rails it went for and missed
	[Buffer( Max )] public Vector4[] Care;      // times it queued for a busy line, lines it gave up for whoever was in the way, times it went for the spot, times it backed out
	[Buffer( Max )] public Vector4[] Spent;     // seconds in the air, grinding, down, standing
	[Buffer( Max )] public Vector4[] Fate;      // its last bail: x, z, the part of the park it was on (-1: none), why (MidFlip .. Fell)
	[Buffer( Max )] public Vector4[] Tally;     // by the rules' events: its landings, bails, bumps, banks
	[Buffer( Max )] public Vector4[] Wish;      // what it tells Party (x, z, the action), seconds it reckons it has left in the air
	[Buffer( Max )] public int[] Thoughts;      // lines it has picked
	[Buffer( Max * Targets )] public int[] Tried;   // per seat and part of the park: times it left the ground there
	[Buffer( Max )] public int[] Noted;         // lines of its that have ended
	[Buffer( Max * Notes )] public Vector4[] Note;  // a seat's last lines, round and round: Clock it ended, the part of the park, how (Rode .. Stuck), what its combo was worth then
	[Buffer( Max * Targets )] public int[] Made;    // of those, times it rolled away (a rail: having ground it)

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static Vector2 Dir( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }
	static Vector2 Left( Vector2 d ) => new Vector2( -d.y, d.x );
	static uint Seed( Party party, int k ) => Random.Hash( (uint)(k * 97 + 41), (uint)party.Luck );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float DaringOf( uint h ) => TestDaring >= 0f ? clamp( TestDaring, 0f, 1f ) : Random.Float( h + 1u );
	float ShowOf( uint h ) => TestShow >= 0f ? clamp( TestShow, 0f, 1f ) : Random.Float( h + 3u );
	int StyleOf( Party party, int k )
	{
		if ( TestStyle >= 0 ) return min( TestStyle, Rails );
		int n = k + (int)(Random.Float( Random.Hash( 7u, (uint)party.Luck ) ) * 2.999f);
		return n - 3 * (n / 3);
	}

	/// <summary>What a part of the park is to skate: a pipe, a ramp to fly off, a bank against the wall, a hip to clear, a block to get onto, a bar to grind, a pipe's lip to grind.</summary>
	static int Sort( int t )
	{
		if ( t >= SkateTable.Shapes ) return Skate.Coping( t - SkateTable.Shapes ) ? Lip : Bar;
		int kind = SkateTable.Kind[t];
		if ( kind == SkateTable.Round ) return Pipe;
		if ( kind == SkateTable.Pyramid ) return Hip;
		if ( kind == SkateTable.Box ) return Block;
		return abs( dot( Skate.Middle( t ) + Skate.Way( t ) * SkateTable.Long[t] * 0.5f, Skate.Way( t ) ) ) > SkateTable.Half - 0.5f ? Bank : Ramp;
	}

	/// <summary>The shape a part of the park is on: itself, or what a rail stands over (the rail itself on the flat).</summary>
	static int Place( int t )
	{
		if ( t < SkateTable.Shapes ) return t;
		int under = Skate.Under( Skate.Middle( t ) );
		return under >= 0 ? under : t;
	}

	/// <summary>The park's other pipe (-1: none).</summary>
	static int Mate( int pipe )
	{
		int pick = -1;
		for ( int i = 0; i < SkateTable.Shapes; i++ ) if ( i != pipe && SkateTable.Kind[i] == SkateTable.Round ) pick = i;
		return pick;
	}

	/// <summary>How much a style likes a part of the park, 0..1.</summary>
	static float Liking( int style, int sort )
	{
		if ( sort == Pipe ) return style == Vert ? 1f : 0.3f;
		if ( sort == Ramp ) return style == Vert ? 0.7f : style == Tech ? 0.8f : 0.3f;
		if ( sort == Bank ) return style == Vert ? 0.6f : style == Tech ? 0.5f : 0.25f;
		if ( sort == Hip ) return style == Tech ? 1f : 0.45f;
		if ( sort == Block ) return style == Tech ? 0.6f : style == Rails ? 0.4f : 0.15f;
		if ( sort == Bar ) return style == Rails ? 1f : style == Tech ? 0.5f : 0.2f;
		return style == Rails ? 0.9f : style == Vert ? 0.55f : 0.2f;
	}

	/// <summary>How far before the start of something that high and that long to pop, at that speed and with that crouch, to come down on it: the middle of the longest stretch of spots from which the skater is over it, level with it and no longer rising.</summary>
	[Rolled]
	static float Lead( Vector2 a, Vector2 d, float high, float room, float speed, float crouch )
	{
		float best = 1f, most = 0f, run = 0f;
		for ( int i = 1; i <= 14; i++ )
		{
			float lead = 0.3f * i;
			var q = a - d * lead;
			float ground = Skate.High( q ), m = clamp( (Skate.High( q + d * 0.1f ) - ground) / 0.1f, 0f, 1f ), hor = speed / sqrt( 1f + m * m ), up = Skate.Pop( crouch ) + m * hor;
			float low = high - Skate.RailTall + 0.05f - ground, top = high + Skate.RailTall - 0.05f - ground;
			float t = max( max( lead / hor, (up - 1f) / Skate.Gravity ), 0.13f ), y = up * t - 0.5f * Skate.Gravity * t * t;
			if ( y > top ) { t = (up + sqrt( max( up * up - 2f * Skate.Gravity * top, 0f ) )) / Skate.Gravity; y = top; }
			run = y >= low && hor * t - lead <= room - 0.6f ? run + 1f : 0f;
			if ( run > most ) { most = run; best = lead - 0.15f * (run - 1f); }
		}
		return best;
	}

	/// <summary>The line through a part of the park: the spot the skater leaves the ground at, or locks onto a lip at (x, z), and the way it is going there (x, z).</summary>
	static Vector4 Line( int t, float u, float turn, float speed, float crouch )
	{
		int sort = Sort( t );
		if ( sort <= Block )
		{
			var c = Skate.Middle( t ); var w = Skate.Way( t ); var side = Left( w );
			float half = SkateTable.Long[t] * 0.5f, wide = SkateTable.Wide[t], run = SkateTable.Run[t];
			var up = w; var at = c;
			if ( sort == Pipe ) { up = Dir( w + side * 0.22f * turn ); at = c + w * (Skate.Lip( t ) - half) + side * u * max( wide - 2.5f, 0f ); }
			else if ( sort == Ramp ) at = c + w * (min( run, half * 2f ) - 0.1f - half) + side * u * max( wide - 0.6f, 0f );
			else if ( sort == Bank ) { up = Dir( w * 0.35f + side * turn ); at = c + w * (run * 0.4f - half) + side * u * max( wide - 3f, 0f ); }
			else if ( sort == Hip ) { up = side * turn; at = c - up * wide + w * u * max( half - 0.5f, 0f ); }
			else { up = w * turn; at = c - up * (half + Lead( c - up * half, up, SkateTable.High[t] + 0.2f, half * 2f, speed, crouch )); }
			return new Vector4( at.x, at.y, up.x, up.y );
		}
		int rail = t - SkateTable.Shapes;
		var a = turn > 0f ? Skate.RailFrom( rail ) : Skate.RailTo( rail ); var d = Skate.RailWay( rail ) * turn;
		if ( sort == Lip )
		{
			var w = Skate.Way( Skate.Under( Skate.Middle( t ) ) ); var up = Dir( w * 0.6f + d * 0.8f );
			float on = abs( u ) > 1.5f ? max( Skate.RailLong( rail ) - Skate.CopingEnd - Corner, Skate.CopingEnd + 1f ) : Skate.CopingEnd + 1f + (Skate.RailLong( rail ) * 0.45f - Skate.CopingEnd) * (u * 0.5f + 0.5f);
			var at = a + d * on - w * 0.15f;
			return new Vector4( at.x, at.y, up.x, up.y );
		}
		var mid = Skate.Middle( t ); var beside = Left( d );
		float lower = Skate.High( mid + beside * 0.4f ) - Skate.High( mid - beside * 0.4f );
		a += beside * (lower < -0.1f ? 0.3f : lower > 0.1f ? -0.3f : 0f);
		var pop = a - d * Lead( a, d, SkateTable.RailHigh[rail], Skate.RailLong( rail ), speed, crouch );
		return new Vector4( pop.x, pop.y, d.x, d.y );
	}

	/// <summary>How far before the spot it leaves the ground at a line's slope begins.</summary>
	static float Foot( int t, int sort ) => sort == Pipe ? Skate.Lip( t ) : sort == Ramp ? min( SkateTable.Run[t], SkateTable.Long[t] ) - 0.1f : sort == Hip ? SkateTable.Run[t] : sort == Lip ? 2.6f : 0f;

	/// <summary>How far a style and a nerve crouch for a part of the park (0: not at all).</summary>
	static float Crouch( int t, int sort, int style, float daring )
	{
		if ( sort == Lip ) return 0f;
		if ( sort == Pipe ) return 0.5f + 0.5f * mix( daring, 1f, style == Vert ? 0.4f : 0f );
		if ( sort == Ramp )
		{
			var lands = Skate.Middle( t ) + Skate.Way( t ) * (SkateTable.Long[t] * 0.5f + 6f);
			return abs( lands.x ) > Edge || abs( lands.y ) > Edge ? 0f : 0.3f + 0.5f * daring;
		}
		if ( sort == Bank ) return 0.5f + 0.5f * daring;
		if ( sort == Hip ) return 0.4f + 0.6f * daring;
		if ( sort == Block ) return 0.4f;
		return Skate.CrouchFrom + 0.2f * daring;
	}

	/// <summary>Where a line's run-up starts: as far back as asked, or as far as the floor goes.</summary>
	[Rolled]
	static Vector2 Start( Vector2 at, Vector2 way, float run )
	{
		var from = at - way * run;
		for ( int i = 0; i < 8; i++ )
		{
			bool good = abs( from.x ) < Edge && abs( from.y ) < Edge && Skate.High( from ) < 0.7f;
			if ( !good ) { run = max( run - 0.7f, 1.2f ); from = at - way * run; }
		}
		return from;
	}

	/// <summary>Seconds until a skater in the air is back on the park's ground.</summary>
	[Rolled]
	static float Hang( Vector4 at, Vector4 go )
	{
		float fall = Skate.Gravity, t = (go.y + sqrt( max( go.y * go.y + 2f * fall * at.y, 0f ) )) / fall;
		for ( int i = 0; i < 3; i++ )
		{
			float high = Skate.High( new Vector2( at.x + go.x * t, at.z + go.z * t ) );
			t = (go.y + sqrt( max( go.y * go.y + 2f * fall * (at.y - high), 0f ) )) / fall;
		}
		return max( t, 0f );
	}

	/// <summary>A push of the stick no further round from the way it rolls than a skater carves: beyond that it would slash to a stop.</summary>
	static Vector2 Carve( Vector2 want, Vector2 course )
	{
		if ( dot( want, course ) >= cos( Widest ) ) return want;
		float s = course.x * want.y - course.y * want.x >= 0f ? sin( Widest ) : -sin( Widest ), c = cos( Widest );
		return new Vector2( course.x * c - course.y * s, course.x * s + course.y * c );
	}

	/// <summary>The way to push to go the way it wants: round whoever is ahead, and when it is not on a line off the walls and round a step it cannot roll up.</summary>
	[Rolled]
	static Vector2 Steer( Party party, Skate skate, int k, Vector2 want, float speed, bool free )
	{
		var p = Flat( skate.Rider[k] ); var side = Left( want ); var d = want;
		float reach = 1.4f + 0.45f * speed;
		for ( int j = 0; j < Loop.Rolled( party.Players ); j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			int theirs = (int)skate.Ride[j].x;
			var q = Flat( skate.Rider[j] ) + Flat( skate.RiderGo[j] ) * (theirs == Skate.Flying ? 0.5f : 0.25f) - p;
			float ahead = dot( q, want ), across = dot( q, side );
			if ( ahead <= 0f || ahead > reach || abs( across ) > Body ) continue;
			float push = (1f - abs( across ) / Body) * (1f - ahead / reach) * (theirs == Skate.Bailed ? 1.7f : 1.25f);
			d -= side * (across > 0f || (across == 0f && j > k) ? push : -push);
		}
		if ( free )
		{
			var next = p + want * (1f + 0.4f * speed);
			d -= new Vector2( smoothstep( Edge - 1.5f, Edge + 0.5f, next.x ) - smoothstep( Edge - 1.5f, Edge + 0.5f, -next.x ), smoothstep( Edge - 1.5f, Edge + 0.5f, next.y ) - smoothstep( Edge - 1.5f, Edge + 0.5f, -next.y ) ) * 2.2f;
			var near = p + want * 0.8f;
			if ( Skate.High( p + want * 1.1f ) - Skate.High( near ) > Skate.StepUp - 0.03f ) d += side * (Skate.High( near + side ) < Skate.High( near - side ) ? 1.3f : -1.3f);
		}
		return Dir( d );
	}

	void Jot( int k, int t, int how, float worth, float now )
	{
		Note[k * Notes + Noted[k] % Notes] = new Vector4( now, t, how, worth );
		Noted[k]++;
	}

	/// <summary>The next line: the part of the park, which way round, where across it and how far to crouch for it.</summary>
	[Rolled]
	void Pick( Party party, Skate skate, int k, uint h, float able, float daring, int style, float now )
	{
		var p = Flat( skate.Rider[k] ); var v = Flat( skate.RiderGo[k] );
		var plan = Plan[k]; var mind = Mind[k]; var route = Route[k];
		uint r = Random.Hash( h + 9u, (uint)party.Frames );
		float speed = length( v );
		float mine = skate.Score[k].x + skate.Combo[k].x * skate.Combo[k].y, lead = -1f;
		for ( int j = 0; j < Loop.Rolled( party.Players ); j++ )
			if ( party.Bot[j] == 0 && party.State[j] == Party.Alive ) lead = max( lead, skate.Score[j].x + skate.Combo[j].x * skate.Combo[j].y );
		float off = lead >= 0f ? (lead - mine) / max( lead + mine, 1f ) : 0f;
		float band = (smoothstep( 0.12f, 0.6f, off ) - smoothstep( 0.12f, 0.6f, -off )) * smoothstep( 6f, 16f, skate.Elapsed );

		bool linked = skate.Combo[k].w > 0.5f;
		int last = (int)plan.x, older = (int)mind.w, best = 0;
		float least = 1e9f, way = 1f, u = Random.Float( r + 1u ) * 2f - 1f;
		for ( int i = 0; i < Targets * 2; i++ )
		{
			int t = i / 2, sort = Sort( t );
			float turn = i == t * 2 ? 1f : -1f;
			var line = Line( t, u, turn, Skate.Cruise, Crouch( t, sort, style, daring ) );
			var at = new Vector2( line.x, line.y ); var d = new Vector2( line.z, line.w ); var from = Start( at, d, Foot( t, sort ) + 4.5f ); var to = from - p;
			float far = length( to ), busy = 0f;
			int place = Place( t );
			for ( int j = 0; j < Loop.Rolled( party.Players ); j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				int theirs = (int)Plan[j].x;
				bool comes = party.Bot[j] != 0 && theirs >= 0 && (int)Plan[j].y >= Seek && (int)Plan[j].y <= Air;
				if ( comes ) busy += theirs == t ? 1f : Place( theirs ) == place ? 0.6f : 0f;
				else if ( party.Bot[j] == 0 && length( Flat( skate.Rider[j] ) - at ) < 3f ) busy += 1f;
			}
			float cost = far * 0.07f * (linked ? 1f + 1.5f * able : 1f) + (1f - dot( Dir( v ), Dir( to ) )) * 0.35f * min( speed / Skate.Cruise, 1.6f )
				+ (1f - dot( Dir( to ), d )) * 0.3f + (Foot( t, sort ) + 4.5f - length( at - from )) * 0.25f
				- Liking( style, sort ) * 1.1f + busy * 0.8f + (t == last ? 1.5f : 0f) + (t == older ? 0.5f : 0f) + 0.9f * Random.Float( r + 20u + (uint)i );
			if ( t == skate.Spot && skate.SpotUntil - now > far / Skate.Cruise + 1.5f ) cost -= 1.3f + 1.4f * max( band, 0f ) * Band + 0.8f * skate.Rank[k] / max( party.Players - 1f, 1f );
			if ( sort != Lip && Skate.High( at - d * (Foot( t, sort ) + 1f) ) > 0.2f ) cost += 3f;
			if ( TestTarget >= 0 && t != TestTarget ) cost += 100f;
			if ( cost < least ) { least = cost; best = t; way = turn; }
		}

		int sorted = Sort( best ), mate = sorted == Lip ? Mate( Skate.Under( Skate.Middle( best ) ) ) : -1;
		float crouch = Crouch( best, sorted, style, daring );
		if ( sorted == Bar && Random.Float( r + 61u ) < (style == Rails ? 0.25f + 0.5f * able : 0.3f * able) ) crouch = TrickIn;
		if ( mate >= 0 && able > 0.35f && Random.Float( r + 62u ) < (style == Vert ? 0.7f : 0.35f) )
		{
			int rail = best - SkateTable.Shapes;
			way = length( Skate.RailFrom( rail ) - Skate.Middle( mate ) ) < length( Skate.RailTo( rail ) - Skate.Middle( mate ) ) ? -1f : 1f;
			u = Over * way;
		}
		if ( best == skate.Spot ) Care[k] += new Vector4( 0f, 0f, 1f, 0f );
		Thoughts[k]++;
		Plan[k] = new Vector4( best, Seek, now, way );
		Route[k] = new Vector4( u, crouch, 0f, route.w );
		Mind[k] = new Vector4( mind.x, band, mind.z, last );
		Flight[k] = new Vector4( Flight[k].x, Flight[k].y, 0f, 0f );
	}

	/// <summary>The wish this frame: the line on the ground, the tricks in the air, the rail, the way out when it is stuck; and the ledger.</summary>
	[Rolled]
	void Act( Party party, Skate skate, int k, uint h, float skill, float daring, int style, float show, float now )
	{
		float dt = max( Time.Delta, 1e-4f );
		var rider = skate.Rider[k]; var go = skate.RiderGo[k]; var ride = skate.Ride[k]; var trick = skate.Trick[k]; var combo = skate.Combo[k]; var score = skate.Score[k];
		var mind = Mind[k]; var plan = Plan[k]; var route = Route[k]; var hand = Hand[k]; var flight = Flight[k]; var past = Past[k]; var seen = Seen[k]; var feet = Feet[k];
		var lines = Lines[k]; var flips = Flips[k]; var airs = Airs[k]; var best = Best[k]; var falls = Falls[k]; var slips = Slips[k]; var care = Care[k]; var spent = Spent[k];
		int st = (int)ride.x, before = (int)past.x, step = (int)plan.y, t = clamp( (int)plan.x, 0, Targets - 1 ), sort = Sort( t );
		var p = Flat( rider ); var v = Flat( go );
		float speed = length( v ), pace = length( new Vector3( go.x, go.y, go.z ) );
		var course = speed > 1f ? v / speed : new Vector2( sin( rider.w ), cos( rider.w ) );
		float able = clamp( (skill - 0.35f) / 0.65f + 0.25f * max( mind.y, 0f ) * Band, 0f, 1f ), risk = clamp( daring + 0.3f * max( -mind.y, 0f ) * Band, 0f, 1f );
		uint e = Random.Hash( h + 70u, (uint)Thoughts[k] ), r = Random.Hash( h + 9u, (uint)party.Frames );
		bool ground = st == Skate.Rolling || st == Skate.Crouched, level = Skate.High( p ) < 0.05f;
		float limit = 2f + 6f * risk, worth = combo.x * combo.y, margin = mix( 0.18f, 0.04f, risk );
		bool repick = false;
		var line = Line( t, route.x, plan.w, max( speed, 0.6f * Skate.Cruise ), max( route.y, Skate.CrouchFrom ) );
		var d = new Vector2( line.z, line.w ); var at = new Vector2( line.x, line.y ) + Left( d ) * (1f - able) * 0.4f * (Random.Float( e + 2u ) * 2f - 1f);
		float along = dot( at - p, d ), aside = dot( at - p, Left( d ) ), foot = Foot( t, sort );

		spent += new Vector4( st == Skate.Flying ? dt : 0f, st == Skate.Grinding ? dt : 0f, st == Skate.Bailed ? dt : 0f, st != Skate.Bailed && pace < 0.5f ? dt : 0f );
		best = new Vector4( max( best.x, worth ), max( best.y, combo.w ), best.z + (score.w > seen.x + 0.001f ? 1f : 0f), best.w );

		if ( st == Skate.Bailed && before != Skate.Bailed )
		{
			bool mid = (int)past.y != Skate.NoTrick && past.z < ((int)past.y == Skate.Grab ? 1f : Skate.FlipDone), hit = false;
			for ( int j = 0; j < Loop.Rolled( party.Players ); j++ )
				if ( j != k && party.State[j] == Party.Alive && length( Flat( skate.Rider[j] ) - p ) < 1.6f ) hit = true;
			bool askew = abs( past.w - Skate.Pi * floor( past.w / Skate.Pi + 0.5f ) ) > Skate.SpinSlack - 0.25f;
			bool landed = before == Skate.Flying && rider.y - Skate.High( p ) < 0.2f;
			int why = landed && mid ? MidFlip : landed && askew ? Sideways : hit ? Struck : Fell;
			falls += new Vector4( why == MidFlip ? 1f : 0f, why == Sideways ? 1f : 0f, why == Struck ? 1f : 0f, why == Fell ? 1f : 0f );
			if ( seen.z > 0.5f ) best.w += 1f;
			Fate[k] = new Vector4( p.x, p.y, step == Run || step == Air ? t : -1f, why );
			if ( step == Run || step == Air ) Jot( k, t, Wiped, seen.y, now );
			step = Down; plan.z = now; route.w = 0f; hand = Vector4.Zero;
		}
		if ( st == Skate.Flying && before != Skate.Flying )
		{
			if ( step == Run && along < foot + 1f ) { step = Air; plan.z = now; route.z = 1f; lines.y += 1f; Tried[k * Targets + t]++; }
			float trusts = Random.Float( r + 16u ) < 0.55f * risk + 0.25f * (1f - able) ? 0.14f + 0.2f * Random.Float( r + 17u ) : 0f;
			float room = Hang( rider, go ) + 2f * trusts - margin - 0.2f;
			int halves = min( (int)(room * Skate.SpinRate / Skate.Pi), 1 + (int)(able * 2.4f) );
			bool spins = able > 0.15f && halves >= 1 && !(step == Air && sort >= Bar) && Random.Float( r + 11u ) < (style == Vert ? 0.75f : 0.35f) * (0.3f + 0.7f * show) + 0.2f * able;
			float aim = 0f;
			if ( spins )
			{
				aim = halves * Skate.Pi;
				if ( Random.Float( r + 12u ) < (1f - able) * 0.25f ) { aim += (Random.Float( r + 13u ) < 0.5f ? -1f : 1f) * (0.5f + 0.6f * Random.Float( r + 14u )); slips.z += 1f; }
				aim *= Random.Float( r + 15u ) < 0.5f ? -1f : 1f;
				airs.y += halves;
			}
			flight = new Vector4( trusts, aim, flight.z, 0f );
			hand = new Vector4( 0f, now + Rest, 0f, 0f ); route.w = 0f;
		}
		if ( st == Skate.Grinding && before != Skate.Grinding )
		{
			airs.z += 1f;
			if ( step == Run ) { lines.y += 1f; Tried[k * Targets + t]++; }
			if ( step == Run || step == Air ) { step = Air; plan.z = now; route.z = 2f; }
			hand = new Vector4( 0f, now + Rest, 0f, Random.Float( r + 18u ) < 0.12f + 0.25f * (1f - able) + 0.25f * risk ? 1f : 0f ); route.w = 0f;
		}
		if ( ground && (before == Skate.Flying || before == Skate.Grinding) )
		{
			if ( step == Air )
			{
				bool missed = sort >= Bar && route.z < 1.5f;
				lines.z += 1f;
				if ( missed ) slips.w += 1f; else Made[k * Targets + t]++;
				Jot( k, t, missed ? Missed : Rode, worth, now );
				step = Away; plan.z = now;
			}
			hand = Vector4.Zero;
		}

		var stick = Vector2.Zero;
		float push = 1f, left = 0f;
		bool press = false;
		if ( step == Wait )
		{
			feet.x = now;
			if ( now >= mind.x ) repick = true;
		}
		else if ( st == Skate.Bailed ) feet.x = now;
		else if ( st == Skate.Flying )
		{
			feet.x = now;
			left = Hang( rider, go );
			float bearing = skate.From[k].z;
			var fore = new Vector2( sin( bearing ), cos( bearing ) ); var star = new Vector2( fore.y, -fore.x );
			bool turning = (int)trick.x != Skate.NoTrick && trick.z < 1f;
			float owed = flight.y - trick.w;
			bool spinning = abs( flight.y ) > 0.1f && owed * flight.y > 0f && abs( owed ) > 0.45f && left + flight.x > 0.12f;
			float band = sort >= Bar ? SkateTable.RailHigh[t - SkateTable.Shapes] + Skate.RailTall : 0f, rises = go.y * go.y - 2f * Skate.Gravity * (band - rider.y);
			float until = step == Air && sort >= Bar && route.z < 1.5f ? (rises > 0f ? (go.y + sqrt( rises )) / Skate.Gravity : max( (go.y - 1f) / Skate.Gravity, 0f )) : 1e3f;
			press = now < hand.x;
			if ( press && (int)hand.z == Skate.Grab && left + flight.x < margin + 0.1f ) { hand.x = now; press = false; }
			if ( !press && now >= max( hand.y, hand.x + Rest ) && !turning && left > 0.15f )
			{
				int begun = (int)hand.w, most = 1 + (able > 0.45f ? 1 : 0) + (able > 0.8f && show > 0.4f ? 1 : 0), pick = Skate.NoTrick;
				float liked = -1e9f, side = spinning ? sign( flight.y ) : 0f;
				for ( int kind = Skate.Kickflip; kind <= Skate.Grab; kind++ )
				{
					float sure = kind == Skate.Grab ? Skate.GrabLeast + 0.3f : Skate.Lasts( kind ) * Skate.FlipDone + (kind == Skate.Kickflip ? Tap + 0.04f : 0.04f);
					if ( left + flight.x < sure + margin || sure > until || begun >= most || combo.w + begun >= limit ) continue;
					float like = 0.7f * Random.Float( r + 30u + (uint)kind ) - 0.8f * skate.Did[k * Skate.Kinds + kind];
					if ( kind == Skate.Kickflip ) like += 0.75f - 0.3f * abs( side );
					if ( kind == Skate.Heelflip ) like += 0.6f - 0.4f * side;
					if ( kind == Skate.Shuvit ) like += 0.55f + 0.4f * side;
					if ( kind == Skate.Varial ) like += 1f - 0.7f * (1f - able);
					if ( kind == Skate.Grab ) like += 0.2f + 0.8f * show + (style == Vert ? 0.4f : 0f) + 0.5f * min( left, 1f );
					if ( like > liked ) { liked = like; pick = kind; }
				}
				if ( pick != Skate.NoTrick )
				{
					float hold = pick == Skate.Grab ? max( min( left + flight.x - margin - 0.12f, 0.3f + 0.9f * show ), Skate.GrabLeast + 0.06f ) : Tap;
					hand = new Vector4( now + hold, 0f, pick, begun + 1f );
					flips += new Vector4( pick == Skate.Kickflip ? 1f : 0f, pick == Skate.Heelflip ? 1f : 0f, pick == Skate.Shuvit ? 1f : 0f, pick == Skate.Varial ? 1f : 0f );
					if ( pick == Skate.Grab ) airs.x += 1f;
					else if ( left < Skate.Lasts( pick ) * Skate.FlipDone + (pick == Skate.Kickflip ? Tap + 0.04f : 0.04f) ) slips.y += 1f;
					press = true;
				}
			}
			if ( press )
			{
				int pick = (int)hand.z;
				stick = (pick == Skate.Varial ? -fore : pick == Skate.Grab ? fore : pick == Skate.Heelflip ? -star : pick == Skate.Shuvit ? star : Vector2.Zero) * Light;
			}
			else if ( spinning ) stick = star * sign( flight.y );
		}
		else if ( st == Skate.Grinding )
		{
			feet.x = now;
			int rail = clamp( (int)ride.z, 0, SkateTable.Rails - 1 );
			var slide = skate.Slide[k];
			float sense = slide.y < 0f ? -1f : 1f, fast = abs( slide.y );
			var way = Skate.RailWay( rail ) * sense;
			float ahead = (sense > 0f ? Skate.RailLong( rail ) - slide.x : slide.x) - (Skate.Coping( rail ) ? Skate.CopingEnd : 0f), far = (now - ride.y) * fast;
			bool blocked = false;
			for ( int j = 0; j < Loop.Rolled( party.Players ); j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				var q = Flat( skate.Rider[j] ) - p;
				if ( dot( q, way ) > 0f && dot( q, way ) < 1f + 0.3f * fast && abs( dot( q, Left( way ) ) ) < 0.9f && abs( skate.Rider[j].y - rider.y ) < Skate.BumpTall ) blocked = true;
			}
			bool over = sort == Lip && abs( route.x ) > 1.5f && route.x * sense > 0f;
			float hold = over ? 0.3f : Tap + 0.25f * able * show, spare = over ? 1.3f : hand.w > 0.5f ? -0.4f : mix( 0.2f, 0.9f, able ) * mix( 1f, 0.5f, risk );
			bool off = ahead < fast * (hold + 0.07f) + spare || (!over && far > 2.5f + 6f * show + 3f * risk) || fast < Skate.GrindStops + 0.5f || blocked;
			if ( off && now >= hand.y && now >= hand.x + 0.3f ) hand.x = now + hold;
			press = now < hand.x;
			stick = way;
		}
		else
		{
			if ( pace > 0.8f ) feet.x = max( feet.x, now );
			else if ( step != Back && now - feet.x > 0.9f )
			{
				step = Back; plan.z = now; route.w = 0f; hand = Vector4.Zero;
				feet = new Vector4( now, now + 0.9f, Random.Float( r + 2u ) < 0.5f ? 1f : -1f, 0f );
				care.w += 1f;
				Jot( k, t, Stuck, worth, now );
			}
			if ( step == Down || step == Air ) { step = Away; plan.z = now - 1f; }

			var from = Start( at, d, foot + 4f + 1.5f * Random.Float( e + 3u ) );
			bool calm = st == Skate.Rolling && level && speed > 0.6f * Skate.Cruise && route.w <= 0f
				&& Skate.High( p + v * 0.5f ) < 0.05f && Skate.High( p + v ) < 0.05f && abs( p.x + v.x ) < Edge && abs( p.y + v.y ) < Edge;
			bool hops = false, carves = speed > 2f;

			if ( step == Back )
			{
				var home = Dir( -p );
				stick = Dir( home + Left( home ) * feet.z * 0.8f ); carves = false;
				if ( now >= feet.y ) { feet.x = now; repick = true; }
			}
			else if ( step == Away )
			{
				stick = Steer( party, skate, k, course, speed, true );
				hops = true;
				if ( now - plan.z > (Skate.High( p ) > 0.3f ? 0.7f : 0.35f) ) repick = true;
			}
			else if ( step == Seek )
			{
				float facing = dot( course, d ), beside = abs( dot( from - p, Left( d ) ) ), round = speed / max( min( speed / Skate.TurnRadius, mix( Skate.TurnSlow, Skate.TurnFast, smoothstep( 3f, 9f, speed ) ) ), 0.5f );
				bool broad = sort == Pipe || sort == Bank;
				bool lined = along > foot + 1.5f && abs( aside ) < 0.4f + 0.1f * (along - foot) && facing > 0.6f && speed > 0.5f * Skate.Cruise;
				bool cone = along > foot + 2f && facing > 0.3f && abs( aside ) < 0.8f * (along - foot);
				var entry = from - d * (broad ? min( beside, 2f ) : min( beside, 3f ) * 0.6f + round * (1f - facing));
				entry = new Vector2( clamp( entry.x, 0.3f - Edge, Edge - 0.3f ), clamp( entry.y, 0.3f - Edge, Edge - 0.3f ) );
				stick = Steer( party, skate, k, Dir( entry - p ), speed, true );
				hops = length( from - p ) > speed * 1.4f;
				if ( lined || cone || length( from - p ) < (broad ? 2f : 1.2f) ) { step = Run; plan.z = now; lines.x += 1f; hand = Vector4.Zero; route.w = 0f; hops = false; }
				else if ( now - plan.z > 7f ) { lines.w += 1f; repick = true; Jot( k, t, Slow, worth, now ); }
			}
			else if ( step == Run )
			{
				float need = (sort == Pipe ? 0.88f : sort == Lip ? 0.8f : sort == Ramp || sort == Hip || sort == Bank ? 0.7f : 0.55f) * Skate.Cruise, held = hand.z;
				bool blocked = false;
				for ( int j = 0; j < Loop.Rolled( party.Players ); j++ )
				{
					if ( j == k || party.State[j] != Party.Alive ) continue;
					bool flies = (int)skate.Ride[j].x == Skate.Flying;
					var q = Flat( skate.Rider[j] ) + (flies ? Flat( skate.RiderGo[j] ) * 0.6f : Vector2.Zero) - p;
					float theirs = dot( q, d );
					if ( theirs > 0.3f && theirs < along + 2f && abs( dot( q, Left( d ) ) ) < 1f && (flies || dot( Flat( skate.RiderGo[j] ), d ) < speed * 0.6f) ) blocked = true;
				}
				stick = Dir( at - d * (along - max( min( abs( aside ), 4f ), clamp( 0.45f * speed, 1.2f, 3f ) )) - p );
				if ( sort == Lip && rider.y > 0.9f ) stick = Dir( Skate.RailWay( t - SkateTable.Shapes ) * plan.w * 0.9f + Skate.Way( Skate.Under( Skate.Middle( t ) ) ) * 0.45f );
				if ( held < 0.5f && blocked && level )
				{
					if ( along > foot + 2.5f && now - plan.z < 2.5f )
					{
						push = 0.25f;
						if ( flight.z < 0.5f ) { flight.z = 1f; care.x += 1f; }
					}
					else { care.y += 1f; step = Away; plan.z = now - 1f; Jot( k, t, Crowded, worth, now ); }
				}
				else if ( held < 0.5f && level && along < foot + 1.5f && along > foot && (speed < need || (sort == Bar && speed > 1.2f * Skate.Cruise && Skate.RailLong( t - SkateTable.Shapes ) < 4f)) ) { lines.w += 1f; step = Away; plan.z = now - 1f; Jot( k, t, Slow, worth, now ); }
				else if ( along < -2f || now - plan.z > 6f || (now - plan.z > 1.2f && pace < 0.8f) ) { lines.w += 1f; step = Away; plan.z = now - 1f; Jot( k, t, Slow, worth, now ); }
				else
				{
					float takes = (route.y - Skate.CrouchFrom) / (1f - Skate.CrouchFrom) * Skate.CrouchSeconds + 2f * dt;
					if ( held < 0.5f && route.y > 0.01f && along / max( speed, 1.5f ) <= takes )
					{
						bool wrong = Random.Float( e + 4u ) < (1f - able) * 0.22f;
						float amiss = Random.Float( e + 5u ), lets = sort == Pipe ? 0.3f : sort == Ramp || sort == Hip ? -0.4f : speed * dt * 0.5f;
						if ( wrong ) { lets = sort == Pipe ? 0.9f + 0.8f * amiss : sort == Ramp || sort == Hip ? 0.5f + 0.7f * amiss : -speed * (0.06f + 0.1f * amiss); slips.x += 1f; }
						hand = new Vector4( 0f, 0f, 1f, lets );
					}
					press = hand.z > 0.5f && along > hand.w && !(sort == Pipe && along < Skate.LipNear - 0.05f && pace < 2.5f);
				}
			}

			for ( int j = 0; j < Loop.Rolled( party.Players ); j++ )
				if ( j != k && party.State[j] == Party.Alive && length( Flat( skate.Rider[j] ) + Flat( skate.RiderGo[j] ) * 0.4f - p - v * 0.4f ) < 2.2f ) calm = false;
			if ( hops && calm && now >= mind.z )
			{
				bool link = combo.w > 0.5f && now - combo.z > 0.5f && combo.w < limit;
				float keen = link ? 0.25f + 0.75f * able : (style == Tech ? 0.5f : 0.15f) * (0.4f + 0.6f * show);
				if ( Random.Float( r + 5u ) < keen ) { route.w = now + max( (link ? 0.5f + 0.5f * risk : 0.15f + 0.55f * risk) * Skate.CrouchSeconds, 2f * dt ); airs.w += 1f; }
				mind.z = now + 0.8f + 1.5f * Random.Float( r + 6u );
			}
			if ( route.w > 0f && now >= route.w + 0.3f ) route.w = 0f;
			if ( now < route.w ) press = true;
			if ( carves && length( Skate.Grade( p ) ) < Skate.Steep ) stick = Carve( stick, course );
		}

		Mind[k] = mind; Plan[k] = new Vector4( plan.x, step, plan.z, plan.w ); Route[k] = route; Hand[k] = hand; Flight[k] = flight; Feet[k] = feet;
		Past[k] = new Vector4( st, trick.x, trick.z, trick.w ); Seen[k] = new Vector4( score.w, worth, combo.w, 0f );
		Lines[k] = lines; Flips[k] = flips; Airs[k] = airs; Best[k] = best; Falls[k] = falls; Slips[k] = slips; Care[k] = care; Spent[k] = spent;
		Wish[k] = new Vector4( stick.x * push, stick.y * push, press ? 1f : 0f, left );
		if ( repick ) Pick( party, skate, k, h, able, risk, style, now );
	}

	[Kernel( Threads = Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id )
	{
		var party = Scene.First<Party>(); var skate = Scene.First<Skate>();
		int k = (int)id;
		if ( !party.IsValid() || !skate.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		uint h = Seed( party, k );
		Act( party, skate, k, h, SkillOf( h ), DaringOf( h ), StyleOf( party, k ), ShowOf( h ), party.Clock );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var skate = Scene.First<Skate>();
		bool here = party.IsValid() && skate.IsValid() && party.Started && party.Floor == Party.Skate && skate.Set;
		bool playing = here && party.Phase == Party.Play && !skate.Ended && !skate.TestStill && skate.TestAuto == 0;
		Live = playing ? Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true; EventSeen = now;
			for ( int k = 0; k < Max; k++ )
			{
				uint h = Seed( party, k );
				Who[k] = new Vector4( SkillOf( h ), DaringOf( h ), StyleOf( party, k ), ShowOf( h ) );
				Mind[k] = new Vector4( now + 0.1f + 2.4f * Random.Float( h + 5u ), 0f, now + 2f, -1f );
				Plan[k] = new Vector4( -1f, Wait, now, 1f ); Route[k] = Vector4.Zero; Hand[k] = Vector4.Zero; Flight[k] = Vector4.Zero;
				Past[k] = Vector4.Zero; Seen[k] = new Vector4( skate.Score[k].w, 0f, 0f, 0f ); Feet[k] = new Vector4( now + 1e6f, 0f, 1f, 0f );
				Lines[k] = Vector4.Zero; Flips[k] = Vector4.Zero; Airs[k] = Vector4.Zero; Best[k] = Vector4.Zero; Falls[k] = Vector4.Zero; Slips[k] = Vector4.Zero; Care[k] = Vector4.Zero; Spent[k] = Vector4.Zero;
				Fate[k] = Vector4.Zero; Tally[k] = Vector4.Zero; Wish[k] = Vector4.Zero; Thoughts[k] = 0; Noted[k] = 0;
				for ( int i = 0; i < Notes; i++ ) Note[k * Notes + i] = Vector4.Zero;
				for ( int t = 0; t < Targets; t++ ) { Tried[k * Targets + t] = 0; Made[k * Targets + t] = 0; }
			}
		}
		float newest = EventSeen;
		for ( int i = 0; i < Skate.Events && playing; i++ )
		{
			var e = skate.Event[i];
			if ( e.z <= EventSeen ) continue;
			newest = max( newest, e.z );
			int seat = clamp( (int)skate.EventIs[i].x, 0, Max - 1 ), what = (int)e.w;
			if ( what == Skate.Spotted ) continue;
			Tally[seat] += new Vector4( what == Skate.Landed ? 1f : 0f, what == Skate.Bail ? 1f : 0f, what == Skate.Bumped ? 1f : 0f, what == Skate.Banked ? 1f : 0f );
		}
		EventSeen = newest;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			party.Will( k, playing ? new Vector4( Wish[k].x, Wish[k].y, Wish[k].z, 0f ) : Vector4.Zero );
		}
	}
}
