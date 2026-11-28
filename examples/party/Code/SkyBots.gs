using static Sandbox.Gpu.Glsl;

/// <summary>
/// The skyline's bots. One thread a seat, every frame. Every fraction of a second (slower for a worse player) it runs
/// the race for every piece in the streets: its own seconds there against every rival's, momentum and burst counted,
/// and goes for the piece that pays best a second if it is the favourite or near enough: nearer counts as enough the
/// more nerve it has, the more the piece is worth and the further behind it is. Else it patrols, from one place a
/// piece may turn up to the next, at a stroll, by short legs that cross nobody's way, on its own side of the city, and
/// gives way to anyone the moment their paths meet; or it hunts: a seat far behind or full of mischief flies into a
/// laden rival when that costs the rival more than it costs the hunter, and having gone down hunting hunts nobody for
/// a while. Every frame it looks a second and a half down its own
/// path and every rival's. Paths that meet are a standoff, settled once, when it begins, by its nerve, by what each
/// stands to lose and by what it remembers of that rival: it swerves (late, for a bold one, sometimes too late) or it
/// holds its line. Laden, it flies home round the spires and wide of anyone with a reason to ram, and bursts when a
/// pursuer closes. OnUpdate tells Party (Party.Will) and keeps the round's ledger of crashes.
/// </summary>
[Title( "Sky Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 29 )]
public sealed class SkyBots : GpuComponent
{
	public const int Max = Party.Max;
	public const int Idle = 0, Fetch = 1, Contest = 2, Carry = 3, Hunt = 4, Lurk = 5, Swerve = 6, Down = 7;
	public const float Horizon = 2f, Touch = 2f * Sky.Girth, Clear = Sky.Hull + 0.3f, HuntAt = 1.9f, Caution = 0.2f, Berth = 4f, Arrives = 1.8f, Stroll = 0.55f, Aside = 1.8f, Lane = 3.5f, Dearer = 0.22f, Hungry = 0.25f, Truce = 14f;

	/// <summary>Every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>Every bot holds its line this long (0 swerves early, 1 never; below 0: each seat its own).</summary>
	[Property] public float TestNerve { get; set; } = -1f;
	/// <summary>Every bot is this keen to ram a laden rival (0..1; below 0: each seat its own).</summary>
	[Property] public float TestMischief { get; set; } = -1f;
	/// <summary>Every bot wants heavy pieces this much (0..1; below 0: each seat its own).</summary>
	[Property] public float TestGreed { get; set; } = -1f;

	[Local] public int Live;
	[Local] public bool Set;
	[Buffer( Max )] public Vector4[] Who;      // the seat's character: skill, nerve, mischief, greed
	[Buffer( Max )] public Vector4[] Mind;     // Clock of its next thought, what it has made its mind up to do (Idle .. Down), the piece it is after (-1: none), the seat it hunts (-1: none)
	[Buffer( Max )] public Vector4[] Race;     // its seconds to its piece, the quickest rival's, that rival (-1: none), what the piece is worth
	[Buffer( Max )] public Vector4[] Stake;    // what it stands to lose in a crash, how reckless its place makes it (0..1), the seat chasing it (-1: none), how far that one is
	[Buffer( Max )] public Vector4[] Chicken;  // the seat it is playing chicken with (-1: none), 1 = it means to yield, Clock the standoff began, how set it is on holding (below 0.5 it yields)
	[Buffer( Max )] public Vector4[] Line;     // that rival's heading when the standoff began (x, z), seconds until they meet, how near they would pass
	[Buffer( Max )] public Vector4[] Mark;     // 1 = it has swerved in this standoff, 1 = it has held its line in it, Clock the rival was last on its path, the rival's speed when it began
	[Buffer( Max )] public Vector4[] Spot;     // where it goes (x, z), where it loiters (x, z)
	[Buffer( Max )] public Vector4[] Hand;     // holds the burst until, flies on past its piece until, the piece it gave up + 1, until
	[Buffer( Max )] public Vector4[] Way;      // a way it goes regardless (x, z) until, the side it passes on (-1, 1)
	[Buffer( Max )] public Vector4[] Feet;     // where it last got somewhere (x, z), Clock then, times it gave a way up
	[Buffer( Max )] public Vector4[] Seen;     // the streets as it last saw them (a sum of the pieces' states), Clock it took its piece up, Clock it took its hunt up, 1 = it was laden last frame
	[Buffer( Max )] public Vector4[] Deeds;    // standoffs it swerved in, standoffs it held its line in, hunts begun, bursts
	[Buffer( Max )] public Vector4[] Slips;    // swerves that came too late (it went down all the same), bursts by mistake, pieces flown on past, pieces given up to a rival
	[Buffer( Max )] public Vector4[] Tally;    // times it went down, of those against a spire, seconds spent down, of those the seat it was hunting
	[Buffer( Max )] public Vector4[] Went;     // times it went down fetching, carrying, hunting, loitering
	[Buffer( Max )] public Vector4[] How;      // of its crashes: it was in no standoff with that seat, it meant to hold, it swerved too late, it meant to yield and had not yet
	[Buffer( Max )] public Vector4[] Fate;     // its last crash: what it was doing, the seat (-1: none), seconds its standoff with that seat had run (-1: none), 1 = it meant to yield + 2 = it had swerved
	[Buffer( Max )] public Vector4[] Spent;    // seconds fetching, carrying, hunting, patrolling
	[Buffer( Max )] public Vector4[] Beat;     // its patrol: metres flown on it, places it set out for
	[Buffer( Max )] public Vector4[] Wish;     // what it tells Party
	[Buffer( Max )] public int[] Thoughts;
	[Buffer( Max )] public int[] Doing;        // what it is doing this frame (Idle .. Down): Mind's, or Swerve
	[Buffer( Max )] public int[] WasDown;
	[Buffer( Max )] public float[] Rests;      // Clock until which it hunts nobody: it has just gone down hunting
	[Buffer( Max * Max )] public Vector4[] Know;   // per seat, of each other seat: standoffs that one swerved in, standoffs it held in, Clock of the last
	[Buffer( Max * Max )] public int[] Rammed;     // per seat, by each other seat: times that one, empty, brought it down laden
	[Buffer( Max * Max )] public int[] Hit;        // per seat, with each other seat: crashes (its own slot: a spire)

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static Vector2 Dir( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }
	static uint Seed( Party party, int k ) => Random.Hash( (uint)(k * 97 + 11), (uint)party.Luck );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float NerveOf( uint h ) => TestNerve >= 0f ? clamp( TestNerve, 0f, 1f ) : Random.Float( h + 1u );
	float MischiefOf( uint h ) => TestMischief >= 0f ? clamp( TestMischief, 0f, 1f ) : Random.Float( h + 2u ) * Random.Float( h + 2u ) * 1.15f;
	float GreedOf( uint h ) => TestGreed >= 0f ? clamp( TestGreed, 0f, 1f ) : Random.Float( h + 3u );

	/// <summary>The speed a helicopter carrying this much flies at.</summary>
	static float Top( float worth ) => Sky.Speed * Sky.Laden( worth );
	/// <summary>What the piece a seat carries is worth (0: it carries none).</summary>
	static float Laden( Sky sky, int seat ) { int c = sky.Carries( seat ); return c >= 0 && c < Sky.Cargos ? max( sky.CargoIs[clamp( c, 0, Sky.Cargos - 1 )].w, 1f ) : 0f; }
	/// <summary>Whether nothing can bring this seat down just now.</summary>
	static bool Spared( Sky sky, int seat, float now ) => now < sky.Hook[seat].z;

	/// <summary>Seconds for a helicopter at p going v to be at `to`: the way there at its top speed, the time its momentum costs it to be going that way, less what a burst saves.</summary>
	static float Eta( Vector2 p, Vector2 v, Vector2 to, float top, bool burst )
	{
		var off = to - p;
		float far = length( off ), closing = far > 1e-3f ? dot( v, off ) / far : 0f;
		float t = (far + min( max( top - closing, 0f ) / Sky.Grip, far + 1.5f )) / top;
		return max( t - (burst && far > 3.5f ? (Sky.BurstSpeed - top) * Sky.BurstSeconds / top : 0f), 0f );
	}

	/// <summary>Where to fly now to get from p to `to`: straight there, or past the side of the nearest spire in the way.</summary>
	[Rolled]
	static Vector2 Around( Vector2 p, Vector2 to, float side )
	{
		var d = to - p; var via = to;
		float dd = max( dot( d, d ), 1e-4f ), least = 1e9f;
		for ( int i = 0; i < SkyTable.Spires; i++ )
		{
			var c = new Vector2( SkyTable.SpireX[i], SkyTable.SpireZ[i] );
			float room = SkyTable.SpireR[i] + Clear, t = clamp( dot( c - p, d ) / dd, 0f, 1f ), near = length( c - p );
			var off = p + d * t - c;
			float gap = length( off );
			if ( gap >= room || t <= 0f || near >= least || length( to - c ) < room ) continue;
			var n = gap > 0.08f ? off / gap : new Vector2( d.y, -d.x ) * (side / sqrt( dd ));
			least = near; via = c + n * (room + 0.7f);
		}
		return via;
	}

	/// <summary>A point kept off the spires and inside the city.</summary>
	[Rolled]
	static Vector2 Free( Vector2 at )
	{
		for ( int i = 0; i < SkyTable.Spires; i++ )
		{
			var c = new Vector2( SkyTable.SpireX[i], SkyTable.SpireZ[i] );
			float room = SkyTable.SpireR[i] + Clear + 1.2f;
			if ( length( at - c ) < room ) at = c + Dir( at - c ) * room;
		}
		float wall = SkyTable.Half - 1.5f;
		return new Vector2( clamp( at.x, -wall, wall ), clamp( at.y, -wall, wall ) );
	}

	/// <summary>The way to push the stick to be farthest, a moment from now, from where a rival will be: its own momentum carried on, eight ways tried, the spires and the edge kept off, the way it likes preferred.</summary>
	[Rolled]
	static Vector2 Evade( Vector2 p, Vector2 v, Vector2 there, Vector2 liking, float top, float t )
	{
		float lag = (1f - exp( -Sky.Grip * t )) / Sky.Grip, most = -1e9f;
		var coast = p + v * lag; var best = new Vector2( 0f, 1f );
		for ( int i = 0; i < 8; i++ )
		{
			var d = new Vector2( sin( 0.7853982f * i ), cos( 0.7853982f * i ) );
			var at = coast + d * (top * (t - lag));
			float score = min( length( at - there ), 7f ) + dot( d, liking ) - (max( abs( at.x ), abs( at.y ) ) > SkyTable.Half - 1f ? 3f : 0f);
			for ( int s = 0; s < SkyTable.Spires; s++ )
				if ( length( at - new Vector2( SkyTable.SpireX[s], SkyTable.SpireZ[s] ) ) < SkyTable.SpireR[s] + Clear ) score -= 4f;
			if ( score > most ) { most = score; best = d; }
		}
		return best;
	}

	/// <summary>The standoff it was in is over: what the rival did goes into what it remembers of that rival.</summary>
	void Remember( Sky sky, int k, float now )
	{
		var chicken = Chicken[k]; var line = Line[k]; var mark = Mark[k];
		int j = (int)chicken.x;
		if ( j < 0 || j >= Max ) return;
		var know = Know[k * Max + j];
		var theirs = Flat( sky.CraftGo[j] );
		bool fell = !sky.Flying( j ) && sky.Fell[j].x >= chicken.z;
		bool turned = !fell && (dot( Dir( theirs ), new Vector2( line.x, line.y ) ) < 0.8f || length( theirs ) < 0.5f * mark.w);
		if ( fell || (!turned && mark.x > 0.5f) ) know.y += 1f;
		else if ( turned ) know.x += 1f;
		Know[k * Max + j] = new Vector4( know.x, know.y, now, know.w );
		Chicken[k] = new Vector4( -1f, 0f, 0f, 0f ); Mark[k] = Vector4.Zero;
	}

	/// <summary>The race for every piece, whom to hunt, where to loiter.</summary>
	[Rolled]
	void Decide( Party party, Sky sky, int k, uint h, float skill, float nerve, float mischief, float greed, float now )
	{
		var mind = Mind[k]; var seen = Seen[k];
		float able = (skill - 0.35f) / 0.65f, streets = sky.CrashNext * 64f;
		for ( int i = 0; i < Sky.Cargos; i++ ) streets += sky.Cargo[i].w * (1f + 4f * i) + sky.CargoIs[i].z;
		if ( streets != seen.x ) { seen.x = streets; mind.x = min( mind.x, now + mix( 0.3f, 0.08f, able ) * (0.6f + 0.8f * Random.Float( Random.Hash( h + 19u, (uint)party.Frames ) )) ); Seen[k] = seen; Mind[k] = mind; }
		if ( now < mind.x || !sky.Flying( k ) ) return;
		uint r = Random.Hash( h + 9u, (uint)party.Frames ), epoch = (uint)(int)(now / 2.5f + k * 0.37f);
		var hand = Hand[k]; var spot = Spot[k]; var deeds = Deeds[k]; var slips = Slips[k];
		var p = Flat( sky.Craft[k] ); var v = Flat( sky.CraftGo[k] ); var home = Sky.TowerAt( k );
		int players = party.Players, old = (int)mind.z, was = (int)mind.y, quarry = (int)mind.w;
		float mine = sky.Load[k].z, load = Laden( sky, k ), lead = 0f;
		for ( int j = 0; j < players; j++ ) if ( j != k ) lead = max( lead, sky.Load[j].z );
		float progress = clamp( sky.Elapsed / max( party.RoundSeconds, 1f ), 0f, 1f ), behind = clamp( (lead - mine) / 3f, 0f, 1f );
		float reckless = clamp( behind * (0.3f + 0.7f * progress) + (sky.Rank[k] >= players - 1 && lead > mine ? 0.3f : 0f), 0f, 1f );
		bool burst = now >= sky.Burst[k].y;

		int pick = -1, rival = -1, chaser = -1;
		float best = 0f, mySeconds = 0f, theirSeconds = 99f, pickWorth = 0f, pickWin = 0f, chased = 99f;
		for ( int i = 0; i < Loop.Rolled( Sky.Cargos ) && load <= 0f; i++ )
		{
			var c = sky.Cargo[i]; var its = sky.CargoIs[i];
			int state = (int)c.w;
			if ( state != Sky.Waiting && state != Sky.Falling ) continue;
			var q = new Vector2( c.x, c.z );
			if ( (int)hand.z - 1 == i && now < hand.w ) continue;
			float worth = max( its.w, 1f ), wait = max( its.z - now, 0f ) + (state == Sky.Falling ? 0.25f : 0f);
			float my = max( Eta( p, v, q, Sky.Speed, burst ), wait ), theirs = 99f;
			int who = -1;
			for ( int j = 0; j < players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive || sky.Carries( j ) >= 0 ) continue;
				float t = sky.Flying( j ) ? Eta( Flat( sky.Craft[j] ), Flat( sky.CraftGo[j] ), q, Sky.Speed, now >= sky.Burst[j].y ) : max( sky.Fell[j].w - now, 0f ) + Eta( Sky.TowerAt( j ), Vector2.Zero, q, Sky.Speed, false );
				t = max( t * (1f + (Random.Float( Random.Hash( h + 30u + (uint)(j * 4 + i), epoch ) ) - 0.5f) * 0.6f * (1f - able)), wait );
				if ( t < theirs ) { theirs = t; who = j; }
			}
			float margin = theirs - my, give = 0.15f + 0.45f * nerve + 0.3f * reckless + Dearer * (worth - 1f) * (0.4f + 0.6f * greed) + Hungry * behind, win = smoothstep( -give, 0.25f, margin );
			float value = pow( worth, 0.5f + 1.1f * greed ) / (my + 0.4f + length( home - q ) / Top( worth )) * (0.12f + 0.88f * win) * (0.85f + 0.3f * Random.Float( Random.Hash( h + 50u + (uint)i, epoch ) ));
			if ( i == old ) value *= 1.25f;
			if ( value <= best ) continue;
			best = value; pick = i; rival = who; mySeconds = my; theirSeconds = theirs; pickWorth = worth; pickWin = win;
		}
		if ( pick >= 0 && pickWin < 0.1f )
		{
			if ( pick == old && (was == Fetch || was == Contest) ) slips.w += 1f;
			pick = -1;
		}

		int prey = -1;
		float keenest = HuntAt;
		var meet = p;
		for ( int j = 0; j < Loop.Rolled( players ) && load <= 0f; j++ )
		{
			float theirs = Laden( sky, j );
			if ( j == k || party.State[j] != Party.Alive || !sky.Flying( j ) || theirs <= 0f || Spared( sky, j, now ) || Spared( sky, k, now ) || now < Rests[k] ) continue;
			var at = Flat( sky.Craft[j] ); var pad = Sky.TowerAt( j );
			float pace = Top( theirs ), left = length( pad - at ) / pace, score = sky.Load[j].z;
			var there = at + Dir( pad - at ) * (pace * min( length( at - p ) / (Sky.Speed + pace * 0.4f), left ));
			float reach = Eta( p, v, there, Sky.Speed, burst );
			if ( reach > left - 0.15f ) continue;
			float gain = 0.35f * theirs + (score + theirs > mine ? 0.3f : 0f) + (score >= lead && score > mine ? 0.35f : 0f);
			float urge = mischief * 1.3f + reckless * 0.9f + gain * 0.5f - (pick >= 0 ? pickWorth * pickWin * 0.45f : 0f) - reach * 0.1f + (j == quarry ? 0.3f : 0f) + 0.2f * Random.Float( Random.Hash( h + 70u + (uint)j, epoch ) );
			if ( urge > keenest ) { keenest = urge; prey = j; meet = there; }
		}

		for ( int j = 0; j < Loop.Rolled( players ) && load > 0f; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive || !sky.Flying( j ) || sky.Carries( j ) >= 0 ) continue;
			var off = p - Flat( sky.Craft[j] );
			float far = length( off );
			if ( far < chased && far < 7.5f && dot( Flat( sky.CraftGo[j] ), off ) > 3f * far ) { chased = far; chaser = j; }
		}

		int intent = Lurk;
		var goal = new Vector2( spot.z, spot.w );
		if ( load > 0f ) { intent = Carry; goal = home; pick = sky.Carries( k ); prey = -1; }
		else if ( prey >= 0 ) { intent = Hunt; goal = meet; pick = -1; if ( prey != quarry || was != Hunt ) { deeds.z += 1f; seen.z = now; } }
		else if ( pick >= 0 )
		{
			intent = theirSeconds >= mySeconds ? Fetch : Contest;
			goal = new Vector2( sky.Cargo[pick].x, sky.Cargo[pick].z );
			if ( pick != old ) seen.y = now;
			if ( length( goal - p ) < 2.2f && Random.Float( r + 12u ) < (1f - skill) * 0.1f ) { hand.y = now + 0.5f + 0.4f * Random.Float( r + 13u ); slips.z += 1f; }
		}
		bool lost = length( new Vector2( spot.z, spot.w ) ) < 0.01f, reached = length( p - new Vector2( spot.z, spot.w ) ) < Arrives;
		if ( intent == Lurk && (was != Lurk || lost || reached || Random.Float( Random.Hash( h + 14u, (uint)Thoughts[k] ) ) < 0.03f) )
		{
			int leader = -1;
			for ( int j = 0; j < players; j++ ) if ( j != k && sky.Rank[j] == 0 && sky.Load[j].z > 0f ) leader = j;
			float most = -1e9f;
			var beat = home * 0.6f;
			for ( int d = 0; d < Loop.Rolled( SkyTable.Drops ); d++ )
			{
				var q = new Vector2( SkyTable.DropX[d], SkyTable.DropZ[d] );
				float near = length( q - p );
				float score = 4f * Random.Float( Random.Hash( h + 100u + (uint)d, (uint)Thoughts[k] ) ) - 0.1f * length( q - home ) - 0.16f * near - (near < 3.5f ? 4f : 0f) - (d == sky.LastDrop ? 2f : 0f);
				if ( leader >= 0 ) score += 0.12f * able * min( length( q - Sky.TowerAt( leader ) ), 14f );
				for ( int j = 0; j < players; j++ )
				{
					if ( j == k || party.State[j] != Party.Alive ) continue;
					if ( length( q - Flat( sky.Craft[j] ) ) < 4.5f ) score -= 2f;
					var other = Flat( sky.Craft[j] ) + Flat( sky.CraftGo[j] ) * 0.8f;
					if ( sky.Flying( j ) && length( p + (q - p) * clamp( dot( other - p, q - p ) / max( near * near, 1e-3f ), 0f, 1f ) - other ) < Lane ) score -= 1.5f;
					if ( party.Bot[j] != 0 && length( q - new Vector2( Spot[j].x, Spot[j].y ) ) < 3f ) score -= 2f;
				}
				for ( int i = 0; i < Sky.Cargos; i++ )
					if ( (int)sky.Cargo[i].w != Sky.NoCargo && length( q - new Vector2( sky.Cargo[i].x, sky.Cargo[i].z ) ) < 5f ) score -= 3f;
				if ( score > most ) { most = score; beat = q; }
			}
			var loiter = Free( beat );
			Beat[k] += new Vector4( 0f, 1f, 0f, 0f );
			spot.z = loiter.x; spot.w = loiter.y;
		}
		if ( intent == Lurk ) goal = new Vector2( spot.z, spot.w );
		if ( intent != Carry && intent != Lurk && now >= sky.Burst[k].y && Random.Float( r + 17u ) < (1f - skill) * 0.03f ) { hand.x = now + 0.1f; slips.y += 1f; }

		float wager = (0.3f + 0.8f * load + (sky.Rank[k] == 0 && mine > 0f ? 0.4f : 0f) + (intent == Fetch && mySeconds < 0.8f ? 0.25f * pickWorth : 0f)) * (1f - 0.6f * reckless);
		float wait2 = mix( 0.3f, 0.1f, able ) * (0.75f + 0.5f * Random.Float( r + 7u ));
		if ( Random.Float( r + 8u ) < (1f - skill) * 0.06f ) wait2 += 0.25f + 0.35f * Random.Float( r + 10u );
		Thoughts[k]++;
		Mind[k] = new Vector4( now + wait2, intent, pick, prey );
		Race[k] = new Vector4( mySeconds, theirSeconds, intent == Fetch || intent == Contest ? rival : -1f, pickWorth );
		Stake[k] = new Vector4( wager, reckless, chaser, chased );
		Spot[k] = new Vector4( goal.x, goal.y, spot.z, spot.w );
		Hand[k] = hand; Deeds[k] = deeds; Slips[k] = slips; Seen[k] = seen;
	}

	/// <summary>The wish this frame: toward what it is after, slowing to hook; the standoff it is in swerved out of or held; round the spires; the burst.</summary>
	[Rolled]
	void Act( Party party, Sky sky, int k, uint h, float skill, float nerve, float now )
	{
		float able = (skill - 0.35f) / 0.65f, dt = Time.Delta;
		var mind = Mind[k]; var hand = Hand[k]; var way = Way[k]; var deeds = Deeds[k]; var slips = Slips[k]; var chicken = Chicken[k]; var line = Line[k]; var mark = Mark[k]; var stake = Stake[k]; var race = Race[k]; var spot = Spot[k]; var feet = Feet[k]; var seen = Seen[k];
		var p = Flat( sky.Craft[k] ); var v = Flat( sky.CraftGo[k] );
		int players = party.Players, cur = (int)chicken.x, intent = (int)mind.y, piece = (int)mind.z, prey = (int)mind.w;
		if ( !sky.Flying( k ) )
		{
			if ( Doing[k] != Down )
			{
				int with = -1, did = Doing[k] == Swerve ? intent : Doing[k];
				for ( int j = 0; j < players; j++ ) if ( j != k && !sky.Flying( j ) && sky.Fell[j].x == sky.Fell[k].x ) with = j;
				bool faced = with >= 0 && with == cur, swerved = faced && mark.x > 0.5f, yields = chicken.y > 0.5f;
				Went[k] += new Vector4( did == Fetch || did == Contest ? 1f : 0f, did == Carry ? 1f : 0f, did == Hunt ? 1f : 0f, did == Lurk || did == Idle || did == Down ? 1f : 0f );
				if ( with >= 0 ) How[k] += new Vector4( faced ? 0f : 1f, faced && !swerved && !yields ? 1f : 0f, swerved ? 1f : 0f, faced && !swerved && yields ? 1f : 0f );
				Fate[k] = new Vector4( did, with, faced ? now - chicken.z : -1f, (yields ? 1f : 0f) + (swerved ? 2f : 0f) );
				if ( swerved ) Slips[k] = new Vector4( slips.x + 1f, slips.y, slips.z, slips.w );
			}
			if ( cur >= 0 ) Remember( sky, k, now );
			Mind[k] = new Vector4( sky.Fell[k].w + 0.05f + 0.3f * (1f - able) * Random.Float( h + 18u ), Down, -1f, intent == Hunt || intent == Down ? mind.w : -1f );
			Doing[k] = Down;
			Feet[k] = new Vector4( p.x, p.y, now, feet.w ); Way[k] = new Vector4( 0f, 0f, 0f, way.w ); Hand[k] = Vector4.Zero;
			Wish[k] = Vector4.Zero;
			return;
		}
		float load = Laden( sky, k ), top = Top( load ), mine = sky.Load[k].z;
		bool laden = load > 0f;
		if ( laden != seen.w > 0.5f ) { mind.x = min( mind.x, now + 0.03f ); seen.w = laden ? 1f : 0f; }
		if ( laden ) intent = Carry;
		else if ( intent == Carry || intent == Down ) intent = Idle;

		var goal = new Vector2( spot.x, spot.y );
		float floor = 0f;
		bool ahead = true;
		if ( intent == Carry ) { goal = Sky.TowerAt( k ); floor = 4.5f; }
		else if ( intent == Fetch || intent == Contest )
		{
			var c = sky.Cargo[clamp( piece, 0, Sky.Cargos - 1 )];
			int state = (int)c.w;
			if ( piece < 0 || (state != Sky.Waiting && state != Sky.Falling) ) { mind.x = min( mind.x, now + 0.05f ); intent = Idle; goal = p + v * 0.3f; }
			else { goal = new Vector2( c.x, c.z ); floor = state == Sky.Waiting && sky.CargoIs[clamp( piece, 0, Sky.Cargos - 1 )].z <= now ? mix( 5f, 2.6f, able ) : 0f; if ( now < hand.y ) floor = top; }
		}
		else if ( intent == Hunt )
		{
			int q = clamp( prey, 0, Max - 1 );
			if ( prey < 0 || !sky.Flying( q ) || sky.Carries( q ) < 0 ) { mind.x = min( mind.x, now + 0.05f ); intent = Idle; goal = p + v * 0.3f; }
			else
			{
				var at = Flat( sky.Craft[q] ); var going = Flat( sky.CraftGo[q] );
				goal = at + going * (clamp( length( at - p ) / (Sky.Speed + 2f), 0f, 1.2f ) * mix( 0.5f, 1f, able ));
				floor = top;
			}
		}
		else
		{
			goal = new Vector2( spot.x, spot.y ) + new Vector2( sin( now * 0.6f + k * 1.7f ), cos( now * 0.47f + k * 2.3f ) ) * 1.1f;
			ahead = false;
		}

		var via = Around( p, goal, way.w );
		float far = length( goal - p ), brake = mix( 1.5f, 0.85f, able );
		float pace = length( via - goal ) > 0.1f ? top : min( top * (ahead ? 1f : Stroll), floor + far * Sky.Grip * brake );
		var due = Dir( via - p ) * pace;
		var want = (due + (due - v) * mix( 0.15f, 0.7f, able )) / top;
		if ( length( want ) > 1f ) want = Dir( want );

		float soonest = Horizon, room = Touch + (ahead ? mix( 1.4f, 0.7f, nerve ) : Aside), passes = 99f;
		int foe = -1;
		var miss = Vector2.Zero; var push = Vector2.Zero; var there = p;
		float edge = 0f;
		bool fetching = intent == Fetch || intent == Contest;
		float fast = length( v ), halt = (fetching || intent == Carry) && dot( v, goal - p ) > 0.85f * fast * far ? far : 99f;
		for ( int j = 0; j < Loop.Rolled( players ); j++ )
		{
			if ( j == k || party.State[j] != Party.Alive || !sky.Flying( j ) ) continue;
			var theirs = Flat( sky.CraftGo[j] );
			var rel = Flat( sky.Craft[j] ) - p;
			float gap = length( rel );
			bool empty = sky.Carries( j ) < 0;
			if ( laden && empty && gap < 6.5f && gap > 0.01f ) push -= rel / gap * ((1f - gap / 6.5f) * (sky.Load[j].z < mine + load ? 1f : 0.45f) * (1f + min( Rammed[k * Max + j], 2 )));
			if ( !ahead && gap < Berth + 1.5f && gap > 0.01f ) push -= rel / gap * ((1f - gap / (Berth + 1.5f)) * 1.6f);
			else if ( gap < Berth && gap > 0.01f && !(intent == Hunt && j == prey) ) push -= rel / gap * ((1f - gap / Berth) * mix( 0.9f, 0.45f, nerve ));
			var w = theirs * (1f + (Random.Float( Random.Hash( h + 60u + (uint)j, (uint)(int)(now * 1.5f) ) ) - 0.5f) * 0.7f * (1f - able)) - v;
			float ww = dot( w, w ), into = dot( rel, w ), tca = ww > 0.6f && into < 0f ? clamp( -into / ww, 0f, Horizon ) : 0f;
			var m = rel + w * tca; var mineAt = v * tca;
			bool meets = ww > 0.6f && into < 0f && length( m ) < room;
			var seen2 = w + v; var end = empty ? goal : Sky.TowerAt( j );
			float their = length( seen2 ), stops = (!empty || fetching) && dot( seen2, end - rel - p ) > 0.85f * their * length( end - rel - p ) ? length( end - rel - p ) : 99f;
			bool both = halt < 90f && stops < 90f && empty, level = abs( halt / max( fast, 4f ) - stops / max( their, 4f ) ) < 0.55f;
			for ( int s = 1; s <= Loop.Rolled( 8 ) && !meets && (halt < 90f || stops < 90f) && (!both || level); s++ )
			{
				float t = Horizon * s / 8f;
				var gone = rel + Dir( seen2 ) * min( their * t, stops ) - Dir( v ) * min( fast * t, halt );
				if ( length( gone ) < room - 0.3f ) { meets = true; tca = t; m = gone; mineAt = Dir( v ) * min( fast * t, halt ); }
			}
			float spared = max( sky.Hook[j].z, sky.Hook[k].z ) - now;
			if ( gap < room && into < 0f && !meets ) { meets = true; tca = 0.3f; m = rel; mineAt = Vector2.Zero; }
			if ( spared > 0f && gap < room && spared < 0.9f ) { meets = true; tca = spared; m = rel; mineAt = Vector2.Zero; }
			else if ( spared > 0f && tca < spared ) meets = false;
			if ( !meets || tca >= soonest ) continue;
			soonest = tca; foe = j; miss = m; passes = length( m ); there = p + mineAt + m;
			edge = both ? clamp( stops / max( their, 4f ) - halt / max( fast, 4f ), -0.55f, 0.55f ) : 0f;
		}

		if ( cur >= 0 && (foe != cur || !sky.Flying( clamp( cur, 0, Max - 1 ) )) && (now - mark.z > 0.45f || foe >= 0 || !sky.Flying( clamp( cur, 0, Max - 1 ) )) )
		{
			Remember( sky, k, now );
			chicken = Chicken[k]; mark = Mark[k]; cur = -1;
		}
		if ( foe >= 0 )
		{
			var theirs = Flat( sky.CraftGo[foe] );
			if ( cur < 0 )
			{
				var know = Know[k * Max + foe];
				float timid = (know.x + 1f) / (know.x + know.y + 2f), cargo = Laden( sky, foe );
				float their = 0.3f + 0.8f * cargo + (sky.Rank[foe] == 0 && sky.Load[foe].z > 0f ? 0.4f : 0f);
				float set = nerve * 0.85f - Caution + (timid - 0.5f) * 1.3f + stake.y * 0.35f - (stake.x - their) * 0.3f + edge * 0.6f + (Random.Float( Random.Hash( h + 80u + (uint)foe, (uint)(int)(now * 8f) ) ) - 0.5f) * 0.3f;
				if ( !ahead ) set = min( set, 0.3f );
				if ( intent == Hunt && foe == prey ) set = 2f;
				chicken = new Vector4( foe, set < 0.5f ? 1f : 0f, now, set );
				var heading = Dir( theirs );
				line = new Vector4( heading.x, heading.y, soonest, passes );
				mark = new Vector4( 0f, 0f, now, length( theirs ) );
				cur = foe;
			}
			mark.z = now; line.z = soonest; line.w = passes;
			if ( !ahead && chicken.w < 1.5f ) { chicken.y = 1f; chicken.w = min( chicken.w, 0.3f ); }
			bool yields = chicken.y > 0.5f;
			float slow = mix( 0.3f, 0.08f, able ), early = mix( 1.8f, 0.95f, nerve ) * (1f + (Random.Float( Random.Hash( h + 81u + (uint)foe, (uint)(int)(chicken.z * 8f) ) ) - 0.5f) * 0.6f * (1f - able));
			if ( !ahead ) { slow = 0f; early = Horizon; }
			bool flinch = !yields && chicken.w < 0.8f && soonest < 0.75f * (1.4f - nerve) && Random.Float( Random.Hash( h + 83u + (uint)foe, (uint)(int)(chicken.z * 8f) ) ) < 0.85f;
			if ( ((yields && soonest < early) || flinch || mark.x > 0.5f) && now - chicken.z >= slow )
			{
				want = Evade( p, v, there, Dir( want ) * 0.4f + Dir( new Vector2( Wish[k].x, Wish[k].y ) ) * (mark.x > 0.5f ? 0.6f : 0f), top, max( soonest, 0.4f ) );
				if ( mark.x < 0.5f )
				{
					mark.x = 1f; deeds.x += 1f;
					if ( (intent == Fetch || intent == Contest) && ((int)race.z == foe || far < 4f) ) { hand.z = piece + 1; hand.w = now + 1.2f + nerve; slips.w += 1f; mind.x = min( mind.x, now + 0.1f ); }
					if ( now >= sky.Burst[k].y && soonest < 0.55f && (laden || Random.Float( Random.Hash( h + 82u, (uint)(int)(chicken.z * 8f) ) ) < 0.3f + 0.6f * able) ) hand.x = now + 0.1f;
				}
				intent = Swerve;
			}
			else if ( !yields && soonest < 0.45f && mark.y < 0.5f ) { mark.y = 1f; deeds.y += 1f; }
		}

		if ( intent != Swerve && length( push ) > 0.01f ) want = Dir( want + push ) * max( length( want ), min( length( push ), 1f ) );
		for ( int i = 0; i < SkyTable.Spires; i++ )
		{
			var off = p - new Vector2( SkyTable.SpireX[i], SkyTable.SpireZ[i] );
			float gap = length( off ) - SkyTable.SpireR[i] - Clear;
			if ( gap < 0.6f && dot( want, off ) < 0f ) want = Dir( want + Dir( off ) * clamp( (0.6f - gap) * 1.6f, 0f, 1.6f ) ) * length( want );
		}

		bool ready = now >= sky.Burst[k].y && now > hand.x + 0.3f;
		bool lined = dot( Dir( v ), Dir( goal - p ) ) > 0.9f && length( via - goal ) < 0.1f;
		bool punch = false;
		if ( ready && (intent == Fetch || intent == Contest) && race.z >= 0f && lined && floor > 0f && far > mix( 3.2f, 5.2f, able ) && far < 9f && abs( race.y - race.x ) < 0.5f + 0.4f * nerve ) punch = true;
		if ( ready && intent == Carry && stake.z >= 0f && stake.w < 4.5f && far < 8f && far > 2.5f && lined ) punch = true;
		if ( ready && intent == Hunt && far < 5.5f && far > 1.5f && dot( Dir( v ), Dir( goal - p ) ) > 0.85f ) punch = true;
		if ( punch ) hand.x = now + 0.1f;
		if ( hand.x > now && Wish[k].z < 0.5f ) deeds.w += 1f;

		float effort = length( want );
		bool forced = now < way.z;
		if ( forced ) want = new Vector2( way.x, way.y );
		bool moved = length( p - new Vector2( feet.x, feet.y ) ) > 0.3f;
		if ( moved || effort < 0.5f || forced ) feet = new Vector4( moved ? p.x : feet.x, moved ? p.y : feet.y, now, feet.w );
		else if ( now - feet.z > 0.6f )
		{
			var aside = Dir( new Vector2( want.y, -want.x ) * way.w - want * 0.5f );
			feet = new Vector4( p.x, p.y, now, feet.w + 1f );
			way = new Vector4( aside.x, aside.y, now + 0.45f, -way.w );
			mind.x = min( mind.x, now + 0.3f );
			want = aside;
		}

		var old = new Vector2( Wish[k].x, Wish[k].y );
		var sent = intent == Swerve || forced ? want : mix( old, want, 1f - exp( -(9f + 14f * skill) * dt ) );
		if ( intent == Lurk ) Beat[k] += new Vector4( length( v ) * dt, 0f, 0f, 0f );
		Spent[k] += new Vector4( intent == Fetch || intent == Contest ? dt : 0f, intent == Carry ? dt : 0f, intent == Hunt ? dt : 0f, intent == Lurk || intent == Idle ? dt : 0f );
		Mind[k] = new Vector4( mind.x, laden ? Carry : mind.y, mind.z, mind.w );
		Doing[k] = intent;
		Hand[k] = hand; Way[k] = way; Deeds[k] = deeds; Slips[k] = slips; Chicken[k] = chicken; Line[k] = line; Mark[k] = mark; Feet[k] = feet; Seen[k] = seen;
		Wish[k] = new Vector4( sent.x, sent.y, now < hand.x ? 1f : 0f, 0f );
	}

	[Kernel( Threads = Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id )
	{
		var party = Scene.First<Party>(); var sky = Scene.First<Sky>();
		int k = (int)id;
		if ( !party.IsValid() || !sky.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		float now = party.Clock;
		uint h = Seed( party, k );
		float skill = SkillOf( h ), nerve = NerveOf( h );
		Decide( party, sky, k, h, skill, nerve, MischiefOf( h ), GreedOf( h ), now );
		Act( party, sky, k, h, skill, nerve, now );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var sky = Scene.First<Sky>();
		bool here = party.IsValid() && sky.IsValid() && party.Started && party.Floor == Party.Sky && sky.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing ? Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true;
			for ( int i = 0; i < Max * Max; i++ ) { Know[i] = Vector4.Zero; Hit[i] = 0; Rammed[i] = 0; }
			for ( int k = 0; k < Max; k++ )
			{
				uint h = Seed( party, k );
				var home = Sky.TowerAt( k );
				Who[k] = new Vector4( SkillOf( h ), NerveOf( h ), MischiefOf( h ), GreedOf( h ) );
				Mind[k] = new Vector4( now + 0.1f + 0.03f * k + 0.55f * Random.Float( h + 15u ), Idle, -1f, -1f );
				Race[k] = new Vector4( 0f, 99f, -1f, 0f ); Stake[k] = new Vector4( 0.3f, 0f, -1f, 99f ); Chicken[k] = new Vector4( -1f, 0f, 0f, 0f ); Line[k] = Vector4.Zero; Mark[k] = Vector4.Zero;
				Spot[k] = new Vector4( home.x, home.y, home.x * 0.85f, home.y * 0.85f ); Hand[k] = Vector4.Zero; Way[k] = new Vector4( 0f, 0f, 0f, Random.Float( h + 16u ) < 0.75f ? 1f : -1f );
				Feet[k] = new Vector4( home.x, home.y, now, 0f ); Seen[k] = Vector4.Zero; Deeds[k] = Vector4.Zero; Slips[k] = Vector4.Zero; Tally[k] = Vector4.Zero; Spent[k] = Vector4.Zero; Beat[k] = Vector4.Zero; Went[k] = Vector4.Zero; How[k] = Vector4.Zero; Fate[k] = Vector4.Zero; Wish[k] = Vector4.Zero;
				Thoughts[k] = 0; WasDown[k] = 0; Rests[k] = 0f; Doing[k] = Idle;
			}
		}
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			bool down = playing && !sky.Flying( k );
			if ( down && WasDown[k] == 0 )
			{
				int other = -1;
				float newest = 0f;
				for ( int i = 0; i < Sky.Crashes; i++ )
				{
					var crash = sky.Crash[i];
					int pair = (int)crash.w, a = pair % 8, b = pair / 8;
					if ( crash.z <= newest || (a != k && b != k) ) continue;
					newest = crash.z; other = a == k ? b : a;
				}
				bool spire = other < 0 || other >= Max;
				Hit[k * Max + (spire ? k : other)]++;
				if ( !spire && (int)Mind[k].w == other ) Rests[k] = now + Truce;
				Tally[k] += new Vector4( 1f, spire ? 1f : 0f, 0f, !spire && (int)Mind[k].w == other ? 1f : 0f );
				if ( !spire && (Seen[k].w > 0.5f || sky.Carries( k ) >= 0) && Seen[other].w < 0.5f && sky.Carries( other ) < 0 ) Rammed[k * Max + other]++;
			}
			if ( down ) Tally[k] += new Vector4( 0f, 0f, Time.Delta, 0f );
			WasDown[k] = down ? 1 : 0;
			if ( party.Bot[k] == 0 ) continue;
			party.Will( k, playing ? Wish[k] : Vector4.Zero );
		}
	}
}
