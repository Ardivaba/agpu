using static Sandbox.Gpu.Glsl;

/// <summary>
/// The war room's bots. One thread a seat, every frame: it reads every shot in the air it has had time to notice
/// (later and worse for a worse player) for what it does to the kind the seat is and to the kind one change would
/// make it, and gets out of the way on foot, by a break turn, or by the change when the next kind shrugs the shot
/// off; a poor one panics into a change that kills it. Every fraction of a second it picks whom to go after and
/// which kind it would rather be, given who is near and what they are, and steps toward that kind when the change is
/// free, its patience is up and nobody stands ready to take what it would become. Each kind fights its own way: the
/// soldier locks planes, lines a rocket up on another soldier and keeps cover between itself and the tanks; the tank
/// turns its hull on a led soldier or tank and holds the range in; the plane takes the tank that lies far enough
/// ahead to line up on, lets go a fall before it and opens the distance again. OnUpdate tells Party (Party.Will) and keeps the round's ledger.
/// </summary>
[Title( "War Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 28 )]
public sealed class WarBots : GpuComponent
{
	public const int Max = Party.Max;
	public const int Idle = 0, Roam = 1, Cover = 2, Hunt = 3, Sight = 4, Dodge = 5, Break = 6, Extend = 7, Squeeze = 8;
	public const int ByPlan = 1, FromBomb = 2, FromShell = 3, FromMissile = 4, FromRocket = 5, InPanic = 6;
	public const float SoldierReach = Party.Reach, TankReach = War.TankReach, TurnOnly = 0.2f, Safe = 2.5f;

	/// <summary>Every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>Every bot lets a shot come this close before it moves (0 early, 1 late; below 0: each seat its own).</summary>
	[Property] public float TestNerve { get; set; } = -1f;
	/// <summary>Every bot is this keen on a fight (0..1; below 0: each seat its own).</summary>
	[Property] public float TestKeen { get; set; } = -1f;
	/// <summary>Every bot loves this kind (0 soldier, 1 tank, 2 plane; below 0: each seat its own).</summary>
	[Property] public int TestLove { get; set; } = -1;
	/// <summary>The bots never change kind.</summary>
	[Property] public bool TestStay { get; set; }
	/// <summary>The seats that never fire, a bit a seat.</summary>
	[Property] public int TestCalm { get; set; }

	[Local] public int Live;
	[Local] public bool Set;
	[Buffer( Max )] public Vector4[] Who;     // the seat's character: skill, nerve, how keen it is on a fight, the kind it loves
	[Buffer( Max )] public Vector4[] Mind;    // Clock of its next thought, what it is doing (Idle .. Squeeze), the seat it is after (-1: none), the shot it fears most (-1: none)
	[Buffer( Max )] public Vector4[] Dread;   // seconds until that shot takes it as it is (99: nothing will), its weapon, seconds until anything takes the kind a change would make it (99), seconds it needs to get clear by moving (99: it cannot)
	[Buffer( Max )] public Vector4[] Flee;    // the way out of what is coming (x, z), where what it fears lands or is (x, z)
	[Buffer( Max )] public Vector4[] Plan;    // the kind it means to be, why it last pressed the change (ByPlan .. InPanic), Clock of its last change, the kind it left
	[Buffer( Max )] public Vector4[] Likes;   // what it makes of being a soldier, a tank, a plane now; the Clock it may next change by plan
	[Buffer( Max )] public Vector4[] Spot;    // where it goes (x, z), what it aims at (x, z)
	[Buffer( Max )] public Vector4[] Hand;    // holds the change until, Clock it began to hold fire (0: it does not), the soldier's and plane's Clock to let go whatever (0: when wound up) or the tank's range over or under, fires no sooner than (a soldier holding a lock: lets go at, with nothing in its sights)
	[Buffer( Max )] public Vector4[] Run;     // the plane breaks away until, the side it breaks or circles to, 1 = the bomb run it is on has been let go (a soldier: Clock it began to line a rocket up), what its place is for (Roam, Cover, Hunt)
	[Buffer( Max )] public Vector4[] Way;     // a way it goes regardless (x, z) until; the plane's way to break away (until Run's Clock)
	[Buffer( Max )] public Vector4[] Feet;    // where it last got somewhere (x, z), Clock then, times it gave a way up
	[Buffer( Max )] public Vector4[] Snag;    // the last way it gave up: Clock, where (x, z), what it was doing
	[Buffer( Max )] public Vector4[] Seen;    // Clock of its own newest shot counted, the soldier it knows is locking it (-1: none), how far that lock is, Clock it last made its mind up to change
	[Buffer( Max )] public Vector4[] Wary;    // the soldier's step off the line of a tank winding up at it or a plane running in on it (x, z), 1 = a tank that can fire has its gun on it
	[Buffer( Max )] public Vector4[] Deeds;   // changes by plan, changes out of a shot's way, changes in panic, locks let go early
	[Buffer( Max )] public Vector4[] Fired;   // its bombs, shells, missiles, rockets
	[Buffer( Max )] public Vector4[] Spent;   // seconds as a soldier, a tank, a plane, seconds getting out of a shot's way
	[Buffer( Max )] public Vector4[] Flown;   // the plane's bomb runs broken off for being too near, targets taken up because they lay ahead, seconds the table's edge or the barrage turned it, seconds it jinked out of a lock
	[Buffer( Max )] public Vector4[] Lobbed;  // its shell or bomb in the air: where it bursts (x, z), where whoever it is after is now (x, z)
	[Buffer( Max )] public Vector4[] Gunnery; // its shells and bombs come down, metres they came down from whoever it was after summed, those that came down within their blast of them, 1 = one is in the air
	[Buffer( Max )] public Vector4[] Fate;    // how a seat went out: seconds into the round (0: still in), the weapon, what it was doing, seconds since it had changed
	[Buffer( Max )] public Vector4[] Fell;    // where it went out (x, z), the kind it was, 1 = the kind it had just left would have lived
	[Buffer( Max )] public Vector4[] Last;    // what it knew when it went out: seconds it thought it had (99: saw nothing coming), seconds its next kind had, seconds it needed to get clear, the seat that fired (-1: the barrage)
	[Buffer( Max )] public Vector4[] Wish;    // what it tells Party
	[Buffer( Max )] public int[] Thoughts;
	[Buffer( 16 )] public int[] Took;         // seats put out by weapon and the kind they were: (weapon - 1) * 3 + kind, the barrage's at 12 + kind

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static Vector2 Dir( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }
	static Vector2 Facing( float heading ) => new Vector2( sin( heading ), cos( heading ) );
	static Vector2 Turned( Vector2 v, float by ) => new Vector2( v.x * cos( by ) + v.y * sin( by ), v.y * cos( by ) - v.x * sin( by ) );
	static float Pick( Vector3 v, int i ) => i == 0 ? v.x : i == 1 ? v.y : v.z;
	static Vector3 Plus( Vector3 v, int i, float a ) => v + new Vector3( i == 0 ? a : 0f, i == 1 ? a : 0f, i == 2 ? a : 0f );
	/// <summary>What a kind fires at another: the soldier a missile at planes and a rocket at the rest.</summary>
	static int WeaponOf( int kind, int at ) => kind == War.Plane ? War.Bomb : kind == War.Tank ? War.Shell : at == War.Plane ? War.Missile : War.Rocket;

	/// <summary>The square of the straight run a plane heading `fwd` has left onto a spot `to` away once it has turned onto it as hard as it can (below 0: the spot is inside its turn).</summary>
	static float Tangent( Vector2 to, Vector2 fwd ) => dot( to, to ) - 2.2f * War.PlaneSpeed / War.PlaneTurn * abs( fwd.x * to.y - fwd.y * to.x );

	/// <summary>How readily one kind takes another: 1 the kill the triangle names, less its own kind, 0 the kind it cannot touch.</summary>
	static float Odds( int kind, int at ) => kind != at ? (War.Easy( WeaponOf( kind, at ), at ) ? 1f : 0f) : kind == War.Plane ? 0.05f : kind == War.Tank ? 0.5f : 0.3f;

	static uint Seed( Party party, int k ) => Random.Hash( (uint)(k * 97 + 11), (uint)party.Luck );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float NerveOf( uint h ) => TestNerve >= 0f ? clamp( TestNerve, 0f, 1f ) : Random.Float( h + 1u );
	float KeenOf( uint h ) => TestKeen >= 0f ? clamp( TestKeen, 0f, 1f ) : Random.Float( h + 2u );
	int LoveOf( uint h ) => TestLove >= 0 ? clamp( TestLove, 0, War.Kinds - 1 ) : (int)(Random.Float( h + 3u ) * 2.999f);

	/// <summary>Whether the straight way from a to b goes through the box.</summary>
	static bool Crosses( Vector2 a, Vector2 b, Vector2 mid, Vector2 half )
	{
		var d = b - a;
		float ix = abs( d.x ) > 1e-5f ? 1f / d.x : 1e6f, iz = abs( d.y ) > 1e-5f ? 1f / d.y : 1e6f;
		float xa = (mid.x - half.x - a.x) * ix, xb = (mid.x + half.x - a.x) * ix, za = (mid.y - half.y - a.y) * iz, zb = (mid.y + half.y - a.y) * iz;
		return max( max( min( xa, xb ), min( za, zb ) ), 0f ) < min( min( max( xa, xb ), max( za, zb ) ), 1f );
	}

	/// <summary>The nearest cover the straight way from a to b goes through, each grown by `pad` (-1: none).</summary>
	[Rolled]
	static int Barred( Vector2 a, Vector2 b, float pad )
	{
		int hit = -1;
		float least = 1e9f;
		for ( int i = 0; i < WarTable.Covers; i++ )
		{
			var mid = new Vector2( WarTable.CoverX[i], WarTable.CoverZ[i] );
			if ( !Crosses( a, b, mid, new Vector2( WarTable.CoverHalfX[i] + pad, WarTable.CoverHalfZ[i] + pad ) ) ) continue;
			float far = length( mid - a );
			if ( far < least ) { least = far; hit = i; }
		}
		return hit;
	}

	/// <summary>Where to walk now to get from `at` to `to`: straight there, or to the corner of the cover in the way.</summary>
	[Rolled]
	static Vector2 Around( Vector2 at, Vector2 to, float pad )
	{
		int box = Barred( at, to, pad );
		if ( box < 0 ) return to;
		var mid = new Vector2( WarTable.CoverX[box], WarTable.CoverZ[box] ); var half = new Vector2( WarTable.CoverHalfX[box] + pad, WarTable.CoverHalfZ[box] + pad );
		var best = to;
		float least = 1e9f, wall = WarTable.Half - pad;
		for ( int c = 0; c < 4; c++ )
		{
			var corner = mid + new Vector2( (c & 1) == 0 ? -half.x - 0.4f : half.x + 0.4f, (c & 2) == 0 ? -half.y - 0.4f : half.y + 0.4f );
			corner = new Vector2( clamp( corner.x, -wall, wall ), clamp( corner.y, -wall, wall ) );
			float near = length( corner - at ), cost = near + length( to - corner ) + (Crosses( at, corner, mid, half * 0.97f ) ? 20f : 0f) + (near < 0.4f ? 30f : 0f) + (War.Free( corner, pad - 0.15f ) ? 0f : 40f);
			if ( cost < least ) { least = cost; best = corner; }
		}
		return best;
	}

	/// <summary>A place on the ground kept inside the barrage's ring and off the table's edge.</summary>
	static Vector2 Within( Vector2 to, float ring )
	{
		float far = length( to ), most = max( ring, 1f );
		var p = far > most ? to * (most / far) : to;
		return new Vector2( clamp( p.x, -WarTable.Half + 1.4f, WarTable.Half - 1.4f ), clamp( p.y, -WarTable.Half + 1.4f, WarTable.Half - 1.4f ) );
	}

	/// <summary>
	/// Seconds until shot i takes a body of this kind at `at` going `going` if it does nothing about it (99: it will
	/// not). A bomb takes what stands in its blast when it lands, a shell a soldier, the barrage's anything at the
	/// height it bursts at; everything else has to strike. A plane is where it will have flown to by then. `blur` is
	/// how far out the seat judges a landing.
	/// </summary>
	float Strikes( War war, int i, int k, Vector3 at, Vector3 going, int kind, float now, float room, Vector2 blur )
	{
		var shot = war.Shot[i]; var go = war.ShotGo[i]; var its = war.ShotIs[i]; var to = war.ShotTo[i];
		int weapon = (int)shot.w;
		float left = its.z - now;
		bool barrage = its.x < -0.5f;
		if ( weapon == War.NoShot || (!barrage && !War.Kills( weapon, kind )) || left < -0.05f ) return 99f;
		left = max( left, 0f );
		if ( Bursts( weapon, kind, barrage ) )
		{
			var there = new Vector2( at.x, at.z ) + (kind == War.Plane ? new Vector2( going.x, going.z ) * left : Vector2.Zero);
			return abs( (kind == War.Plane ? at.y : 0f) - to.y ) <= War.Reaches && length( there - new Vector2( to.x, to.z ) - blur ) < to.w + room ? left : 99f;
		}
		var off = at - new Vector3( shot.x, shot.y, shot.z );
		float gap = length( off );
		if ( weapon == War.Missile && (int)its.y - 1 == k )
		{
			float tau = gap / max( War.MissileSpeed - dot( going, off ) / max( gap, 1e-3f ), 3f );
			return tau < left + 0.2f ? tau : 99f;
		}
		if ( weapon == War.Missile && its.y > 0.5f ) return 99f;
		var rel = new Vector3( go.x, go.y, go.z ) - going;
		float t = clamp( dot( off, rel ) / max( dot( rel, rel ), 1e-3f ), 0f, min( left, weapon == War.Shell ? 0.5f : 1.2f ) );
		return length( off - rel * t ) < (weapon == War.Bomb ? War.BombStrikes : weapon == War.Missile ? War.MissileStrikes : War.RocketStrikes) + room ? t : 99f;
	}

	/// <summary>Whether a shot takes a kind by its blast where it lands, not by striking it.</summary>
	static bool Bursts( int weapon, int kind, bool barrage ) => barrage || weapon == War.Bomb || weapon == War.Shell;

	/// <summary>Every shot in the air the seat has had time to notice: what takes it and when, what would take its next kind, which way is out.</summary>
	[Rolled]
	void Sense( Party party, War war, int k, uint h, float able, float nerve, float now )
	{
		var form = war.Form[k]; var unit = war.Unit[k]; var vel = war.UnitGo[k];
		int kind = (int)form.x, next = War.Next( kind );
		float delay = mix( 0.6f, 0.2f, able ), room = mix( 0.9f, 0.35f, nerve ), pace = kind == War.Soldier ? War.SoldierSpeed * 0.9f : kind == War.Tank ? War.TankSpeed * 0.45f : War.PlaneSpeed;
		var p = new Vector2( unit.x, unit.z ); var fwd = Facing( unit.w );
		var at = new Vector3( unit.x, kind == War.Tank ? War.BodyHigh : kind == War.Soldier ? War.RocketHigh : unit.y, unit.z ); var going = new Vector3( vel.x, 0f, vel.z );
		var then = new Vector3( unit.x, next == War.Plane ? War.Altitude : next == War.Tank ? War.BodyHigh : War.RocketHigh, unit.z ); var goingThen = next == War.Plane ? new Vector3( fwd.x, 0f, fwd.y ) * War.PlaneSpeed : Vector3.Zero;
		float doom = 99f, doomNext = 99f, need = 99f, mine = Seen[k].x, newest = mine;
		int fear = -1, feared = 0;
		var push = Vector2.Zero; var lands = Vector2.Zero;
		var fired = Fired[k];
		var lob = Lobbed[k]; var gunnery = Gunnery[k];
		bool flying = false;
		for ( int i = 0; i < War.Shots; i++ )
		{
			var shot = war.Shot[i]; var go = war.ShotGo[i]; var its = war.ShotIs[i];
			int weapon = (int)shot.w;
			if ( weapon == War.NoShot ) continue;
			if ( (int)its.x == k && its.x > -0.5f )
			{
				if ( go.w > mine + 1e-4f ) { fired += new Vector4( weapon == War.Bomb ? 1f : 0f, weapon == War.Shell ? 1f : 0f, weapon == War.Missile ? 1f : 0f, weapon == War.Rocket ? 1f : 0f ); newest = max( newest, go.w ); }
				if ( weapon == War.Shell || weapon == War.Bomb ) { var foe = war.Unit[clamp( (int)Mind[k].z, 0, Max - 1 )]; lob = new Vector4( war.ShotTo[i].x, war.ShotTo[i].z, foe.x, foe.z ); flying = true; }
				continue;
			}
			if ( now - go.w < delay ) continue;
			uint e = Random.Hash( h + 40u + (uint)i, (uint)(int)(go.w * 64f) );
			var blur = new Vector2( Random.Float( e ) - 0.5f, Random.Float( e + 1u ) - 0.5f ) * (2.4f * (1f - able));
			float tau = Strikes( war, i, k, at, going, kind, now, room, blur ), left = max( its.z - now, 0f );
			bool barrage = its.x < -0.5f;
			doomNext = min( doomNext, Strikes( war, i, k, then, goingThen, next, now, room + 0.3f, blur ) );
			if ( next == War.Plane && !barrage && tau < 0.22f ) doomNext = min( doomNext, tau );
			if ( Bursts( weapon, kind, barrage ) && (barrage || War.Kills( weapon, kind )) )
			{
				var burst = war.ShotTo[i];
				var spot = new Vector2( burst.x, burst.z ) + blur; var there = p + (kind == War.Plane ? new Vector2( vel.x, vel.z ) * left : Vector2.Zero);
				float radius = burst.w + room, far = length( there - spot );
				if ( far < radius + 2f && abs( (kind == War.Plane ? unit.y : 0f) - burst.y ) <= War.Reaches ) push += (far > 0.15f ? (there - spot) / far : fwd) * ((radius + 2f - far) / (0.25f + left));
				if ( tau < doom ) { need = kind == War.Plane ? (left > 0.4f ? 0.3f : 99f) : (radius - far) / pace + 0.08f; lands = spot; }
			}
			else if ( tau < 90f )
			{
				var line = Dir( new Vector2( go.x, go.z ) ); var off = p - new Vector2( shot.x, shot.z );
				push += new Vector2( -line.y, line.x ) * ((line.x * off.y - line.y * off.x >= 0f ? 1f : -1f) * 2f / (0.25f + tau));
				if ( tau < doom ) { need = 99f; lands = new Vector2( shot.x, shot.z ); }
			}
			if ( tau < doom ) { doom = tau; fear = i; feared = weapon; }
		}
		float wide = length( new Vector2( lob.x - lob.z, lob.y - lob.w ) );
		if ( !flying && gunnery.w > 0.5f ) gunnery = new Vector4( gunnery.x + 1f, gunnery.y + wide, gunnery.z + (wide < War.ShellBlast ? 1f : 0f), 0f );
		else if ( flying ) gunnery.w = 1f;
		Lobbed[k] = lob; Gunnery[k] = gunnery;
		int locker = -1;
		float locked = 0f;
		for ( int j = 0; j < party.Players && kind == War.Plane; j++ )
		{
			var theirs = war.Aim[j];
			if ( j == k || party.State[j] != Party.Alive || (int)war.Form[j].x != War.Soldier || (int)theirs.y != k + 1 || theirs.x * War.LockSeconds < delay || theirs.x <= locked ) continue;
			locker = j; locked = theirs.x;
		}
		var wary = Vector2.Zero;
		float under = 0f;
		for ( int j = 0; j < party.Players && kind == War.Soldier; j++ )
		{
			var theirs = war.Aim[j];
			int its = (int)war.Form[j].x;
			if ( j == k || party.State[j] != Party.Alive || its != War.Tank ) continue;
			var line = Facing( war.Unit[j].w ); var off = p - Flat( war.Unit[j] );
			float along = dot( off, line ), aside = line.x * off.y - line.y * off.x;
			bool gun = its == War.Tank && able > 0.5f && theirs.w < now + 0.3f && now - war.Form[j].y >= delay && along > 2.5f && along < 12f && abs( aside ) < 2.2f;
			bool winds = its == War.Tank && theirs.x * War.ShellCharge >= delay * 0.6f && along >= War.Range( theirs.x ) - War.ShellBlast - 1f && along <= War.ShellFar + 3f && abs( aside ) <= War.ShellBlast + 1.5f;
			if ( its == War.Tank && !gun && !winds ) continue;
			if ( gun ) under = 1f;
			wary += new Vector2( -line.y, line.x ) * (aside >= 0f ? 1f : -1f);
		}
		Wary[k] = new Vector4( wary.x, wary.y, under, 0f );
		var out2 = length( push ) > 1e-3f ? Dir( push ) : Vector2.Zero;
		Seen[k] = new Vector4( newest, locker, locked, Seen[k].w );
		Dread[k] = new Vector4( doom, feared, doomNext, need );
		Flee[k] = new Vector4( out2.x, out2.y, lands.x, lands.y );
		Fired[k] = fired;
		Mind[k] = new Vector4( Mind[k].x, Mind[k].y, Mind[k].z, fear );
	}

	/// <summary>Whom to go after, which kind it would rather be, and where on the ground to be meanwhile.</summary>
	[Rolled]
	void Decide( Party party, War war, int k, uint h, float skill, float keen, int love, float now )
	{
		var mind = Mind[k];
		if ( now < mind.x ) return;
		uint r = Random.Hash( h + 9u, (uint)party.Frames ), epoch = (uint)(int)(now / 3.5f + k * 0.37f);
		float able = (skill - 0.35f) / 0.65f;
		var form = war.Form[k]; var unit = war.Unit[k]; var plan = Plan[k]; var run = Run[k];
		int kind = (int)form.x, next = War.Next( kind ), prev = War.Next( next ), old = (int)mind.z, target = -1, tank = -1, planes = 0, tanks = 0;
		var p = new Vector2( unit.x, unit.z );
		float front = war.Closed( war.Elapsed + 2f, party.RoundSeconds ), best = 0.04f, tankFar = 1e9f, ring = front - 3f;
		float dull = clamp( (now - max( max( form.y, war.Aim[k].z ), party.PhaseAt ) - 5f) / 10f, 0f, 0.7f );
		keen = min( keen + dull, 1.2f );
		var score = Plus( new Vector3( Random.Float( Random.Hash( h + 50u, epoch ) ), Random.Float( Random.Hash( h + 51u, epoch ) ), Random.Float( Random.Hash( h + 52u, epoch ) ) ) * 0.6f, love, 0.7f );
		score.z -= 4f * (1f - smoothstep( 8.5f, 12f, front ));
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			int theirs = (int)war.Form[j].x;
			var q = Flat( war.Unit[j] );
			float d = length( q - p ), human = party.Bot[j] == 0 ? 1.25f : 1f, w = human * (0.35f + 0.65f * (1f - smoothstep( 4f, 22f, d )));
			for ( int c = 0; c < War.Kinds; c++ ) score = Plus( score, c, w * (Odds( c, theirs ) * (0.5f + 0.7f * keen) - Odds( theirs, c ) * (1.2f - 0.5f * keen)) );
			if ( theirs == War.Plane ) planes++;
			if ( theirs == War.Tank ) { tanks++; if ( d < tankFar ) { tankFar = d; tank = j; } }
			float worth = Odds( kind, theirs );
			float value = worth * human * (kind == War.Plane ? 1f : 1.3f - smoothstep( 3f, 26f, d )) * (0.8f + 0.4f * Random.Float( Random.Hash( h + 30u + (uint)j, epoch ) )) + (j == old ? 0.5f * worth : 0f);
			if ( value > best ) { best = value; target = j; }
		}

		float mine = Pick( score, kind ), margin = (0.7f + 0.5f * (1f - min( keen, 1f ))) * (1f - dull);
		int want = kind, had = (int)plan.x;
		if ( Pick( score, next ) > mine + margin && Pick( score, next ) >= Pick( score, prev ) ) want = next;
		else if ( Pick( score, prev ) > mine + margin * 2f && Pick( score, next ) > mine - 0.8f ) want = prev;
		if ( want == kind && had != kind && Pick( score, had ) > mine + margin * 0.4f ) want = had;
		float decided = had == kind && want != kind ? now : Seen[k].w;
		bool under = want == had && had != kind && form.y > decided;
		float haste = clamp( (Pick( score, want ) - mine - margin) / 1.5f, 0f, 1f ), patience = under ? 0f : mix( 12f, 5f, haste ) * (0.8f + 0.4f * Random.Float( h + 6u ));
		float mull = 0.3f + 2.6f * Random.Float( Random.Hash( h + 17u, (uint)(int)(decided * 8f) ) ) * (1.2f - 0.4f * keen);
		Likes[k] = new Vector4( score.x, score.y, score.z, max( max( form.y + patience, decided + mull ), party.PhaseAt + 1.2f + 6f * Random.Float( h + 4u ) ) );
		Seen[k] = new Vector4( Seen[k].x, Seen[k].y, Seen[k].z, decided );
		plan.x = want;

		var goal = p;
		int about = Roam;
		uint slow = Random.Hash( h + 70u, epoch );
		bool hunts = target >= 0;
		var q2 = Flat( war.Unit[max( target, 0 )] );
		if ( kind == War.Soldier && hunts && (int)war.Form[max( target, 0 )].x == War.Soldier && (tanks == 0 || tankFar > 13f) )
		{
			var hull = Facing( war.Unit[max( target, 0 )].w ); var from = Dir( p - q2 );
			float side = dot( from, hull ) > 0.3f ? (hull.x * from.y - hull.y * from.x >= 0f ? -1f : 1f) : run.y;
			goal = q2 + Turned( from, side * 0.55f ) * mix( 4.5f, 7.5f, Random.Float( h + 12u ) ); about = Hunt;
		}
		else if ( kind == War.Soldier && tanks > 0 )
		{
			int box = 0;
			float least = 1e9f;
			for ( int c = 0; c < WarTable.Covers; c++ )
			{
				var mid = new Vector2( WarTable.CoverX[c], WarTable.CoverZ[c] );
				float cost = length( mid - p ) + 6f * Random.Float( slow + (uint)c ) + max( length( mid ) - ring, 0f ) * 8f;
				for ( int j = 0; j < party.Players; j++ )
					if ( j != k && party.State[j] == Party.Alive && (int)war.Form[j].x != War.Plane && length( Flat( war.Unit[j] ) - mid ) < 3.2f ) cost += 3f;
				if ( cost < least ) { least = cost; box = c; }
			}
			var centre = new Vector2( WarTable.CoverX[box], WarTable.CoverZ[box] ); var half = new Vector2( WarTable.CoverHalfX[box], WarTable.CoverHalfZ[box] );
			var away = Dir( centre - Flat( war.Unit[max( tank, 0 )] ) );
			goal = abs( away.x ) * half.y > abs( away.y ) * half.x
				? new Vector2( centre.x + sign( away.x ) * (half.x + 0.95f), centre.y + clamp( p.y - centre.y, -half.y, half.y ) * 0.6f )
				: new Vector2( centre.x + clamp( p.x - centre.x, -half.x, half.x ) * 0.6f, centre.y + sign( away.y ) * (half.y + 0.95f) );
			about = Cover;
		}
		else if ( kind == War.Tank && hunts && (int)war.Form[max( target, 0 )].x != War.Plane )
		{
			float keep = mix( 11f, 15f, Random.Float( h + 13u ) ), d = length( q2 - p );
			goal = d > keep ? q2 + Dir( p - q2 ) * keep : p; about = Hunt;
		}
		else
		{
			float turn = 6.2832f * Random.Float( slow + 20u ), far = 2f + 7.5f * Random.Float( slow + 21u );
			goal = new Vector2( sin( turn ), cos( turn ) ) * far;
		}
		goal = War.Kept( Within( goal, ring ), (kind == War.Tank ? TankReach : SoldierReach) + 0.2f );

		float wait = mix( 0.45f, 0.2f, able ) * (0.75f + 0.5f * Random.Float( r + 7u ));
		if ( Random.Float( r + 8u ) < (1f - skill) * 0.06f ) wait += 0.3f + 0.4f * Random.Float( r + 10u );
		if ( Random.Float( Random.Hash( h + 14u, epoch ) ) < 0.5f != run.y > 0f && now >= run.x ) run.y = -run.y;
		Thoughts[k]++;
		Mind[k] = new Vector4( now + wait, mind.y, target, mind.w );
		Plan[k] = plan;
		Run[k] = new Vector4( run.x, run.y, run.z, about );
		Spot[k] = new Vector4( goal.x, goal.y, Spot[k].z, Spot[k].w );
	}

	/// <summary>The wish this frame: out of a shot's way or through a change first, then inside the barrage, then the fight its kind fights.</summary>
	[Rolled]
	void Act( Party party, War war, int k, uint h, float skill, float nerve, float keen, float now )
	{
		float able = (skill - 0.35f) / 0.65f, dt = Time.Delta;
		var form = war.Form[k]; var unit = war.Unit[k]; var vel = war.UnitGo[k]; var aim = war.Aim[k];
		var mind = Mind[k]; var dread = Dread[k]; var flee = Flee[k]; var hand = Hand[k]; var run = Run[k]; var plan = Plan[k]; var spot = Spot[k]; var deeds = Deeds[k]; var seen = Seen[k]; var way = Way[k];
		int kind = (int)form.x, next = War.Next( kind ), target = (int)mind.z, about = (int)run.w, intent = Idle;
		var p = new Vector2( unit.x, unit.z ); var fwd = Facing( unit.w ); var goal = new Vector2( spot.x, spot.y ); var mark = goal;
		if ( form.y > plan.z )
		{
			int cause = (int)plan.y;
			deeds += new Vector4( cause == ByPlan ? 1f : 0f, cause > ByPlan && cause < InPanic ? 1f : 0f, cause == InPanic ? 1f : 0f, 0f );
			if ( cause != ByPlan ) plan.x = form.x;
			plan.z = form.y; plan.w = form.z; hand.y = 0f; hand.z = 0f; run.z = 0f;
		}
		bool live = target >= 0 && target < party.Players && target != k && party.State[max( target, 0 )] == Party.Alive;
		int t = clamp( target, 0, Max - 1 ), foeKind = (int)war.Form[t].x;
		var q = Flat( war.Unit[t] ); var qv = Flat( war.UnitGo[t] );
		float d = length( q - p ), front = war.Closed( war.Elapsed + 1.5f, party.RoundSeconds );
		uint mood = Random.Hash( h + 80u, (uint)(int)(aim.z * 16f) );
		float lead = clamp( mix( 0.35f, 1f, able ) + (Random.Float( mood ) - 0.5f) * 0.6f * (1f - able), 0f, 1.3f );
		var wide = new Vector2( Random.Float( mood + 4u ) - 0.5f, Random.Float( mood + 5u ) - 0.5f ) * (1f - able);
		bool holding = hand.y > 0f, let = false;
		bool ready = (TestCalm >> k & 1) == 0 && now >= aim.w && now >= hand.w && party.Since >= war.Grace + 0.1f + 2.4f * Random.Float( h + 5u );
		bool free = !TestStay && now >= form.w && now > hand.x + 0.25f;
		var want = Vector2.Zero;

		if ( kind == War.Soldier )
		{
			float far = length( goal - p );
			want = far > 0.3f ? Dir( Around( p, goal, SoldierReach + 0.15f ) - p ) * min( far / 0.6f, 1f ) : Vector2.Zero;
			intent = far > 0.3f ? about : Idle;
			if ( length( new Vector2( Wary[k].x, Wary[k].y ) ) > 0.1f ) want = Dir( want * 0.6f + Dir( new Vector2( Wary[k].x, Wary[k].y ) ) );
			int held = clamp( (int)aim.y - 1, -1, Max - 1 );
			bool tank = live && foeKind == War.Soldier && Barred( p, q, 0.15f ) < 0, plane = (held >= 0 || (live && foeKind == War.Plane)) && !(hand.z > 0f && live && foeKind == War.Soldier);
			var rocket = Turned( Dir( q + qv * (d / War.RocketSpeed * lead) - p ), (Random.Float( mood + 9u ) - 0.5f) * mix( 1.2f, 0.6f, able ) );
			bool sights = tank && ready && !holding && d < mix( 5f, 8f, Random.Float( h + 12u ) ) + 1f && (Wary[k].z < 0.5f || Random.Float( mood + 11u ) < 0.1f + 0.5f * (1f - able));
			run.z = sights ? (run.z > 0f ? run.z : now) : holding ? run.z : 0f;
			float fine = cos( 0.05f ), late = now - hand.y - War.LockSeconds;
			if ( holding && plane )
			{
				var there = held >= 0 ? Flat( war.Unit[max( held, 0 )] ) + Flat( war.UnitGo[max( held, 0 )] ) * 0.12f : q + qv * 0.12f;
				want = Dir( there - p ) * 0.5f; intent = Sight; mark = there; hand.w = now + 0.5f;
				let = hand.z > 0f ? now >= hand.z : (aim.x >= 0.999f && late >= 0.03f + 0.2f * (1f - able) * Random.Float( mood + 3u )) || late > 2f;
			}
			else if ( holding && tank )
			{
				want = rocket * 0.3f; intent = Sight; mark = q;
				let = hand.z > 0f ? now >= hand.z : dot( fwd, rocket ) > fine || late > 2f;
			}
			else if ( holding ) let = hand.z > 0f ? now >= hand.z : now >= hand.w || late > 2f;
			else if ( live && foeKind == War.Plane && ready && d < War.LockReach * 0.95f )
			{
				var to = Dir( q + qv * 0.12f - p );
				want = to * 0.5f; intent = Sight; mark = q;
				if ( dot( fwd, to ) > cos( War.LockCone * 0.8f ) )
				{
					bool early = Random.Float( mood + 1u ) < (1f - able) * 0.3f;
					hand.y = now; hand.z = early ? now + War.LockSeconds * (0.35f + 0.5f * Random.Float( mood + 2u )) : 0f; hand.w = now + 0.5f; holding = true;
					if ( early ) deeds.w += 1f;
				}
			}
			else if ( sights )
			{
				want = rocket * 0.3f; intent = Sight; mark = q;
				if ( dot( fwd, rocket ) > fine && now - run.z >= mix( 0.7f, 0.25f, able ) * (0.7f + 0.6f * Random.Float( mood + 10u )) ) { hand.y = now; hand.z = now + 0.09f; holding = true; }
			}
		}
		else if ( kind == War.Tank )
		{
			float far = length( goal - p );
			want = far > 1f ? Dir( Around( p, goal, TankReach + 0.2f ) - p ) : Vector2.Zero;
			intent = far > 1f ? about : Idle;
			if ( live && foeKind != War.Plane )
			{
				float range = clamp( (d - War.ShellNear) / (War.ShellFar - War.ShellNear), 0f, 1f );
				float wait = (holding ? max( range - aim.x, 0f ) : range) * War.ShellCharge;
				var at = q + qv * ((d / War.ShellSpeed + wait) * lead) + wide * 2.5f;
				float reach = length( at - p ), wind = clamp( (reach - War.ShellNear) / (War.ShellFar - War.ShellNear), 0f, 1f );
				var to = Dir( at - p );
				if ( reach < War.ShellFar + 1.5f && (holding || ready) )
				{
					mark = at; intent = Sight;
					want = foeKind == War.Soldier && d > mix( 11f, 15f, Random.Float( h + 13u ) ) + 1f ? Dir( Around( p, at, TankReach + 0.2f ) - p ) : Turned( to, clamp( ((at.y - p.y) * qv.x - (at.x - p.x) * qv.y) / max( reach * reach, 1f ) * 0.25f * able, -0.4f, 0.4f ) ) * TurnOnly;
					if ( !holding && dot( fwd, to ) > cos( (0.7f + 0.8f * (1f - able)) / max( reach, 3f ) + wind * War.ShellCharge * War.TankTurn * 0.6f ) )
					{
						bool longer = Random.Float( mood + 1u ) < (1f - able) * 0.3f;
						hand.y = now; hand.z = longer ? 0.1f + 0.25f * Random.Float( mood + 2u ) : (Random.Float( mood + 2u ) - 0.5f) * 0.16f * (1f - able); holding = true;
					}
				}
				if ( holding ) let = aim.x >= clamp( wind + hand.z, 0.02f, 1f ) || now - hand.y > War.ShellCharge + 0.5f;
			}
			else if ( holding ) let = true;
		}
		else
		{
			var going = length( Flat( vel ) ) > 1f ? Flat( vel ) : fwd * War.PlaneSpeed;
			if ( !holding && now >= aim.w - 1f && (!live || foeKind != War.Tank || now < run.x || d < 8f) )
			{
				int pick = -1;
				float least = 1e9f;
				for ( int j = 0; j < party.Players; j++ )
				{
					if ( j == k || party.State[j] != Party.Alive || (int)war.Form[j].x != War.Tank ) continue;
					var to = Flat( war.Unit[j] ) + Flat( war.UnitGo[j] ) * (War.BombFalls * lead) - p;
					float far = length( to ), cost = far * (party.Bot[j] == 0 ? 0.85f : 1f);
					if ( far > 22f || dot( to, fwd ) < 0.5f * far || Tangent( to, fwd ) < 9.5f * 9.5f || cost >= least ) continue;
					least = cost; pick = j;
				}
				if ( pick >= 0 )
				{
					target = pick; live = true; foeKind = (int)war.Form[pick].x; q = Flat( war.Unit[pick] ); qv = Flat( war.UnitGo[pick] ); d = length( q - p );
					run.x = 0f; if ( pick != (int)mind.z ) Flown[k] += new Vector4( 0f, 1f, 0f, 0f ); mind.z = pick;
				}
			}
			want = fwd; intent = Roam;
			if ( now < run.x ) { want = new Vector2( way.x, way.y ); intent = Extend; }
			else if ( live && foeKind == War.Tank )
			{
				var at = q + qv * (War.BombFalls * lead) + wide * 1.5f;
				var drop = p + going * (War.BombFalls * (1f + (Random.Float( mood + 6u ) - 0.5f) * 0.5f * (1f - able)));
				float reach = (int)mind.y == Hunt ? 4f : length( going ) * War.BombFalls + 0.3f;
				mark = at; want = Dir( at - p ); intent = Hunt;
				if ( !holding && ready && length( drop - at ) < War.BombBlast * mix( 0.8f, 0.4f, able ) ) { hand.y = now; hand.z = now + 0.1f; holding = true; run.z = 1f; }
				else if ( !holding && Tangent( at - p, fwd ) < reach * reach )
				{
					if ( (int)mind.y != Extend ) Flown[k] += new Vector4( 1f, 0f, 0f, 0f );
					want = dot( want, fwd ) > 0f ? fwd : -want; intent = Extend;
				}
			}
			else
			{
				float out2 = length( p );
				var round = out2 > 0.5f ? new Vector2( p.y, -p.x ) / out2 * run.y : fwd;
				want = Dir( round + Dir( p ) * clamp( (6.5f - out2) * 0.4f, -1f, 1f ) );
			}
			if ( holding ) let = now >= hand.z;
			if ( let && run.z > 0.5f )
			{
				var off = Turned( fwd, run.y * 0.7f );
				way = new Vector4( off.x, off.y, 0f, 0f ); run.x = now + 0.35f + 0.5f * Random.Float( mood + 7u ); run.z = 0f;
			}
			int locker = (int)seen.y;
			if ( locker >= 0 && seen.z > 0.3f && !(live && locker == target && intent == Hunt && d < 13f) && !(free && dread.z > Safe && able > 0.4f) )
			{
				var off = p - Flat( war.Unit[locker] );
				var side = new Vector2( off.y, -off.x );
				want = Dir( side * (dot( side, fwd ) >= 0f ? 1f : -1f) + Dir( off ) * 0.5f ); intent = Break; Flown[k] += new Vector4( 0f, 0f, 0f, dt );
			}
			float edge = length( p + fwd * 2f ) - (front - 3.2f);
			if ( edge > 0f ) { Flown[k] += new Vector4( 0f, 0f, dt, 0f ); want = Dir( want * max( 1f - edge * 0.6f, 0f ) + Dir( -p ) * min( edge * 0.6f, 1f ) ); if ( edge > 1.5f ) intent = Squeeze; }
		}

		if ( kind != War.Plane && length( p ) > front - 1.9f ) { want = Dir( Around( p, Vector2.Zero, War.Girth( kind ) + 0.2f ) - p ); intent = Squeeze; }

		float doom = dread.x, need = dread.w, heed = mix( 1.5f, 0.75f, nerve );
		int weapon = (int)dread.y, fear = (int)mind.w, why = 0;
		bool saved = dread.z > Safe, change = false;
		if ( doom < heed && fear >= 0 )
		{
			float since = now - war.ShotGo[max( fear, 0 )].w;
			bool quick = free && since >= mix( 0.6f, 0.2f, able ) + 0.25f * (1f - able) * Random.Float( h + 61u );
			bool panic = Random.Float( Random.Hash( h + 60u, (uint)(int)(war.ShotGo[max( fear, 0 )].w * 64f) ) ) < (1f - able) * 0.55f;
			var out2 = new Vector2( flee.x, flee.y );
			if ( kind == War.Plane && weapon == War.Missile )
			{
				var off = p - new Vector2( flee.z, flee.w );
				if ( quick && saved && doom < mix( 1.3f, 0.55f, nerve ) * (0.45f + 0.55f * able) + 0.15f ) { change = true; why = FromMissile; }
				else if ( doom > 0.9f ) want = Dir( off );
				else { var side = new Vector2( off.y, -off.x ); want = Dir( side * (dot( side, fwd ) >= 0f ? 1f : -1f) ); }
				intent = Break;
			}
			else if ( need < doom - 0.05f ) { want = length( out2 ) > 0.1f ? out2 : fwd; intent = Dodge; }
			else if ( quick && saved ) { change = true; why = 1 + weapon; }
			else if ( quick && panic ) { change = true; why = InPanic; }
			else { if ( length( out2 ) > 0.1f ) want = out2; intent = Dodge; }
		}
		else if ( free && (int)plan.x != kind && now >= Likes[k].w && saved && !holding )
		{
			bool risky = false;
			int prey = -1, watched = 0;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				int theirs = (int)war.Form[j].x;
				var off = p - Flat( war.Unit[j] );
				bool sees = next == War.Soldier && theirs == War.Tank && length( off ) < 12f && Barred( p, Flat( war.Unit[j] ), 0.1f ) < 0;
				if ( sees ) watched++;
								if ( able > 0.25f && next == War.Tank && theirs == War.Plane && length( off ) < 12f && dot( Facing( war.Unit[j].w ), Dir( off ) ) > 0.8f ) risky = true;
				if ( able > 0.25f && next == War.Plane && theirs == War.Soldier && length( off ) < 16f && war.Aim[j].w < now + 0.5f && now < Likes[k].w + 2f + 5f * (1f - keen) ) risky = true;
			}
			if ( watched > (prey >= 0 ? 1 : 0) && now < Likes[k].w + 8f + 6f * (1f - keen) ) risky = true;
			if ( !risky ) { change = true; why = ByPlan; }
			if ( change && prey >= 0 ) { mind.z = prey; mind.x = min( mind.x, now + 0.35f ); }
		}
		if ( change ) { hand.x = now + 0.12f; plan.y = why; }

		if ( kind != War.Plane && intent != Sight )
		{
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive || (int)war.Form[j].x == War.Plane ) continue;
				var off = p - Flat( war.Unit[j] );
				float gap = length( off ), keep = kind == War.Tank || (int)war.Form[j].x == War.Tank ? 3.4f : 1.5f;
				if ( gap >= keep || gap < 0.01f ) continue;
				var n = off / gap;
				want += (n + new Vector2( n.y, -n.x ) * 0.6f) * ((1f - gap / keep) * 1.4f);
			}
			if ( length( want ) > 1f ) want = Dir( want );
		}

		var feet = Feet[k];
		float push = length( want );
		bool forced = now < way.z && kind != War.Plane;
		if ( forced ) want = new Vector2( way.x, way.y );
		bool moved = length( p - new Vector2( feet.x, feet.y ) ) > 0.25f, turning = kind == War.Tank && push > 0.01f && dot( fwd, want ) < 0.75f * push;
		if ( kind == War.Plane || moved || push < 0.35f || turning || forced ) feet = new Vector4( moved ? p.x : feet.x, moved ? p.y : feet.y, now, feet.w );
		else if ( now - feet.z > (kind == War.Tank ? 0.9f : 0.45f) )
		{
			var aside = Dir( new Vector2( want.y, -want.x ) * run.y - want * (kind == War.Tank ? 0.9f : 0.4f) );
			feet = new Vector4( p.x, p.y, now, feet.w + 1f );
			Snag[k] = new Vector4( now, p.x, p.y, intent );
			way = new Vector4( aside.x, aside.y, now + (kind == War.Tank ? 1f : 0.35f), 0f );
			run.y = -run.y; mind.x = min( mind.x, now + 0.3f );
			want = aside;
		}

		bool fire = holding && !let && !change;
		if ( holding && (let || change) ) { hand.y = 0f; hand.z = 0f; hand.w = now + 0.15f + 0.6f * Random.Float( mood + 8u ) * (1.3f - keen); }
		var old = new Vector2( Wish[k].x, Wish[k].y );
		bool eased = kind == War.Soldier && intent != Sight && intent != Dodge && !forced;
		var sent = eased ? mix( old, want, 1f - exp( -(10f + 12f * skill) * dt ) ) : want;
		Spent[k] += new Vector4( kind == War.Soldier ? dt : 0f, kind == War.Tank ? dt : 0f, kind == War.Plane ? dt : 0f, intent == Dodge || intent == Break ? dt : 0f );
		Mind[k] = new Vector4( mind.x, intent, mind.z, mind.w );
		Hand[k] = hand; Run[k] = run; Plan[k] = plan; Deeds[k] = deeds; Way[k] = way; Feet[k] = feet;
		Spot[k] = new Vector4( spot.x, spot.y, mark.x, mark.y );
		Wish[k] = new Vector4( sent.x, sent.y, now < hand.x ? 1f : 0f, fire ? 1f : 0f );
	}

	[Kernel( Threads = Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id )
	{
		var party = Scene.First<Party>(); var war = Scene.First<War>();
		int k = (int)id;
		if ( !party.IsValid() || !war.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		float now = party.Clock;
		uint h = Seed( party, k );
		float skill = SkillOf( h ), nerve = NerveOf( h ), keen = KeenOf( h );
		Sense( party, war, k, h, (skill - 0.35f) / 0.65f, nerve, now );
		Decide( party, war, k, h, skill, keen, LoveOf( h ), now );
		Act( party, war, k, h, skill, nerve, keen, now );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var war = Scene.First<War>();
		bool here = party.IsValid() && war.IsValid() && party.Started && party.Floor == Party.War && war.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing ? Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true;
			for ( int i = 0; i < 16; i++ ) Took[i] = 0;
			for ( int k = 0; k < Max; k++ )
			{
				uint h = Seed( party, k );
				Who[k] = new Vector4( SkillOf( h ), NerveOf( h ), KeenOf( h ), LoveOf( h ) );
				Mind[k] = new Vector4( now + 0.15f + 0.04f * k + 0.3f * Random.Float( h + 15u ), Idle, -1f, -1f );
				Dread[k] = new Vector4( 99f, 0f, 99f, 99f ); Flee[k] = Vector4.Zero; Plan[k] = new Vector4( war.Form[k].x, 0f, 0f, war.Form[k].x ); Likes[k] = new Vector4( 0f, 0f, 0f, now + 99f );
				Spot[k] = new Vector4( war.Unit[k].x, war.Unit[k].z, 0f, 0f ); Hand[k] = Vector4.Zero; Run[k] = new Vector4( 0f, Random.Float( h + 16u ) < 0.5f ? -1f : 1f, 0f, Roam ); Way[k] = Vector4.Zero;
				Feet[k] = new Vector4( war.Unit[k].x, war.Unit[k].z, now, 0f ); Snag[k] = Vector4.Zero; Seen[k] = new Vector4( 0f, -1f, 0f, 0f );
				Deeds[k] = Vector4.Zero; Flown[k] = Vector4.Zero; Lobbed[k] = Vector4.Zero; Gunnery[k] = Vector4.Zero; Fired[k] = Vector4.Zero; Spent[k] = Vector4.Zero; Fate[k] = Vector4.Zero; Fell[k] = Vector4.Zero; Last[k] = Vector4.Zero; Wish[k] = Vector4.Zero; Thoughts[k] = 0;
			}
		}
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			var end = war.Fate[k];
			if ( party.State[k] != Party.Alive && playing && Fate[k].x <= 0f && end.x > 0f )
			{
				int weapon = clamp( (int)end.y, 1, 4 ), was = clamp( (int)end.w, 0, 2 );
				float changed = war.Form[k].y > 0f ? end.x - war.Form[k].y : 99f;
				Fate[k] = new Vector4( max( party.Since, 0.01f ), end.y, Mind[k].y, changed );
				Fell[k] = new Vector4( war.Unit[k].x, war.Unit[k].z, was, changed < Safe && !War.Kills( weapon, (int)war.Form[k].z ) ? 1f : 0f );
				Last[k] = new Vector4( Dread[k].x, Dread[k].z, Dread[k].w, end.z );
				Took[end.z < -0.5f ? 12 + was : (weapon - 1) * 3 + was]++;
			}
			if ( party.Bot[k] == 0 ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); continue; }
			party.Will( k, Wish[k] );
		}
	}
}
