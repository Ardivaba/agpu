using static Sandbox.Gpu.Glsl;

/// <summary>
/// The lift's bots. Each seat has a skill and a temper from a hash of its seat and the round's luck. At the call a
/// seat weighs every called lift that has not shut: the chance of a place on it (the seats it takes against the
/// bodies on it or nearest it), the walk to it and how soon it shuts; a good seat goes by the chance and so the
/// table spreads over the lifts, a poor one mostly by the walk and the clock and piles onto the nearest or the
/// first, a gambler waits for a later, bigger one. It weighs them again all the time, so it leaves a lift that has
/// filled or shut for the next it can still reach, standing a moment first if it is a poor one.
/// It walks round the cages to its lift and stands at the platform's middle, where the count is won, and steps back
/// there whenever it is pushed off; a good seat in a close race dashes on, a poor one dashes along the wall too near
/// and overshoots. On a full platform a seat without a place goes beside one who has one and dashes at them along
/// the wall, never straight at the wall behind, and steps on; most seats keep that dash for the last moment before
/// the gate shuts (a good one times it well, a poor one goes early), a mean one also has a go long before, and the
/// others crowd the middle meanwhile. A seat with a place dashes a rival about to step on within arm's reach, where
/// the hit stops it still on its platform, and holds still while the gate closes. Riders stand in their cage and
/// sometimes taunt. The lobby's edge: nobody stands on its last metre (a poor seat nearer than a good one), a dash
/// that would end over it is not thrown (a poor seat sometimes throws it), and a seat that finds a rival between
/// itself and the edge, near enough that the shove carries them over, dashes at them, the meaner the oftener.
/// OnUpdate keeps each lap's ledger and tells Party (Party.Will).
/// </summary>
[Title( "Lift Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 37 )]
public sealed class LiftBots : GpuComponent
{
	public const int Max = Party.Max, LapsKept = 8;
	/// <summary>How far off a seat dashes at one on a platform, how near a rival must be for a dash from a place to stop on the platform, how far beside its prey a seat waits for its last dash, and how far beside it lines up.</summary>
	const float Lunge = 2.5f, Guard = 1.42f, Hover = 2.3f, Beside = 1.5f;
	/// <summary>The last dash goes StrikeLate seconds before the gate shuts, up to Sloppy sooner for a poor seat; nobody dashes at a seat with less than LastDash left, and a place is fought for from Soon seconds before its lift opens.</summary>
	const float StrikeLate = 0.8f, Sloppy = 0.2f, LastDash = 0.12f, Soon = 1.5f;
	/// <summary>How far a shove carries a seat and how far a dash that misses carries the dasher, as the bots reckon them at the lobby's edge.</summary>
	const float Carries = 2.6f, Lands = 3.6f;

	/// <summary>For pictures: every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: every bot is this mean (0 dashes only for a place as the gate shuts and never gambles on a later lift, 1 at any time; below 0: each seat its own).</summary>
	[Property] public float TestMean { get; set; } = -1f;
	/// <summary>For pictures: added to the round's luck, for another table of bots.</summary>
	[Property] public int TestLuck { get; set; }

	[Local] public int Round;
	[Local] public int Fallen;                // the round's edge falls as of the frame before
	[Local] public float CalledAt;             // Clock of the call this lap's ledger was begun at
	[Buffer( Max )] public Vector4[] Mind;     // the lift it is after (-1: none), unused, unused, unused
	[Buffer( Max )] public Vector4[] Hand;     // presses the action until, stands hesitating until, the seat it dashed at + 1 (0: none, or counted), Clock of that dash
	[Buffer( Max )] public Vector4[] Traits;   // its skill, how mean it is, unused
	[Buffer( Max )] public Vector4[] Deeds;    // dashes to get onto a platform, seats its dash put off one, dashes from its place at a rival, dashes at a seat on a platform
	[Buffer( Max )] public Vector4[] Push;     // the seat it last dashed at + 1 (0: none, or counted), Clock of that dash, seats its dash sent over the edge, dashes at a seat by the edge
	[Buffer( LapsKept )] public Vector4[] Lapse;   // each lap (replays added): seats a dash put off a platform, lifts the seat nearest them at the call rode, lifts called, seats the count put off
	[Buffer( Lift.Cars )] public Vector4[] Near;   // each lift this lap: the seat nearest it at the call (-1: not called), 1 = counted, the round's count of seats put off when the lap was called

	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	static Vector2 Unit( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }
	uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 191 + 53), (uint)(luck + TestLuck) );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float MeanOf( uint h ) => TestMean >= 0f ? clamp( TestMean, 0f, 1f ) : Random.Float( h + 1u );

	/// <summary>Whether lift i is called this lap and has not shut.</summary>
	static bool Pending( Lift lift, int i ) => lift.Doors[i].y > 0.5f && lift.Load[i].y < 0.5f;
	/// <summary>The next point to walk at on the way to `dest`: out into the lobby and along it when a cage stands between.</summary>
	static Vector2 Toward( Lift lift, Vector2 at, Vector2 dest )
	{
		float lo = min( at.x, dest.x ), hi = max( at.x, dest.x ), clear = -Lift.Front + Party.Reach;
		bool blocked = false;
		for ( int i = 0; i < Lift.Cars; i++ )
		{
			if ( lift.Load[i].y < 0.5f ) continue;
			float c = Lift.CarAt( i ).x, half = Lift.Width( i ) * 0.5f + Party.Reach;
			if ( c + half > lo && c - half < hi ) blocked = true;
		}
		if ( !blocked || (at.y > clear && dest.y > clear) || abs( at.x - dest.x ) < 0.3f ) return dest;
		return new Vector2( dest.x, clear + 0.5f );
	}

	[Rolled]
	Vector4 Walk( Party party, Lift lift, int k, float now )
	{
		uint h = Seed( k, party.Luck ), r = Random.Hash( h + 9u, (uint)(int)(lift.StageAt * 8f) ), epoch = (uint)(int)(now / 0.7f + k * 0.37f);
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f, mean = MeanOf( h ), since = now - lift.StageAt;
		var at = Flat( party.At[k] );
		var mind = Mind[k]; var hand = Hand[k];
		bool steady = party.Stunned[k] <= 0f && now >= hand.y;
		bool ready = steady && now - party.ActedAt[k] >= Party.DashCooldown && now > hand.x + 0.2f;
		var to = at; var way = Vector2.Zero;
		float slack = 0.3f, taunt = 0f;
		bool act = false, settled = false, closing = false, tips = false;

		var push = Push[k];
		if ( push.x > 0.5f && now - push.y < 1.5f )
		{
			int sent = (int)push.x - 1;
			if ( lift.Falls > Fallen && !lift.In( sent ) && party.At[sent].z > lift.Edge ) push = new Vector4( 0f, 0f, push.z + 1f, push.w );
		}
		else push.x = 0f;

		if ( hand.z > 0.5f && now - hand.w < 0.5f && (int)mind.x >= 0 )
		{
			int hit = (int)hand.z - 1;
			if ( party.Stunned[hit] > 0f && !Lift.On( Flat( party.At[hit] ), (int)mind.x ) )
			{
				int lap = clamp( lift.Laps, 0, LapsKept - 1 );
				Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y + 1f, Deeds[k].z, Deeds[k].w );
				Lapse[lap] = new Vector4( Lapse[lap].x + 1f, Lapse[lap].y, Lapse[lap].z, Lapse[lap].w );
				hand.z = 0f;
			}
		}
		else hand.z = 0f;

		if ( lift.Stage == Lift.Wait )
		{
			if ( since > mix( 0.7f, 0.2f, able ) * (0.7f + 0.6f * Random.Float( r + 6u )) ) { to = new Vector2( at.x * 0.6f, -4f ); slack = 0.6f; }
		}
		else if ( lift.Seat[k].y > 0.5f )
		{
			float shut = now - lift.Doors[clamp( (int)lift.Seat[k].x - 1, 0, Lift.Cars - 1 )].w;
			if ( lift.Stage == Lift.Over || (shut > 0.3f && shut < 0.3f + 0.9f * mean && Random.Float( Random.Hash( h + 40u, (uint)lift.Laps ) ) < 0.3f + 0.5f * mean) ) taunt = 1f;
		}
		else if ( lift.Stage == Lift.Lap )
		{
			bool gambles = Random.Float( r + 1u ) < 0.08f + 0.3f * mean;
			int pick = -1, old = (int)mind.x;
			float best = -1e9f;
			for ( int i = 0; i < Lift.Cars; i++ )
			{
				if ( !Pending( lift, i ) ) continue;
				var c = Lift.CarAt( i );
				int takes = Lift.Takes( i ), crowd = 0, nearer = 0;
				float left = lift.Doors[i].w - now, mineFar = length( at - c ), mineT = mineFar / Party.WalkSpeed + party.Stunned[k];
				for ( int j = 0; j < party.Players; j++ )
				{
					if ( j == k || party.State[j] != Party.Alive || !lift.In( j ) || lift.Seat[j].y > 0.5f ) continue;
					var them = Flat( party.At[j] );
					float far = length( them - c ), least = 1e9f;
					int nearest = -1;
					for ( int m = 0; m < Lift.Cars; m++ )
					{
						if ( !Pending( lift, m ) ) continue;
						float d = length( them - Lift.CarAt( m ) );
						if ( d < least ) { least = d; nearest = m; }
					}
					bool stands = Lift.On( them, i );
					if ( stands || (nearest == i && far < 5f) ) crowd++;
					if ( stands && far < mineFar ) nearer++;
				}
				float chance = clamp( takes / (crowd + 1f), 0f, 1f );
				float value = 5f * mix( 1f, chance, 0.25f + 0.75f * able ) - 0.7f * mineT - 0.35f * left;
				if ( gambles ) value += 0.9f * takes + 0.65f * left;
				value += Random.Float( Random.Hash( h + 20u + (uint)i, epoch ) ) * 2.5f * (1f - able);
				if ( i == old ) value += 0.8f;
				if ( Lift.On( at, i ) && nearer < takes ) value += 3f;
				if ( mineT > left - 0.05f ) value = -100f - mineT;
				if ( value > best ) { best = value; pick = i; }
			}
			if ( pick != old && old >= 0 && Pending( lift, old ) && Random.Float( Random.Hash( h + 8u, epoch + (uint)pick ) ) < (1f - skill) * 0.6f ) hand.y = now + 0.15f + 0.4f * Random.Float( Random.Hash( h + 10u, epoch ) );
			mind.x = pick;
			if ( pick >= 0 )
			{
				var c = Lift.CarAt( pick );
				int takes = Lift.Takes( pick ), nearer = 0, count = 0, loose = 0, foe = -1, prey = -1;
				float left = lift.Doors[pick].w - now, mineFar = length( at - c ), near = 99f, least = 99f;
				bool late = left <= Lift.CloseSeconds, on = Lift.On( at, pick );
				for ( int j = 0; j < party.Players; j++ )
				{
					if ( j == k || party.State[j] != Party.Alive || !lift.In( j ) || lift.Seat[j].y > 0.5f ) continue;
					var them = Flat( party.At[j] );
					float far = length( them - c ), gap = length( them - at );
					if ( Lift.On( them, pick ) )
					{
						count++;
						if ( far < mineFar ) nearer++;
						if ( gap < least && party.Stunned[j] <= 0.2f ) { least = gap; prey = j; }
					}
					else if ( far < 3f ) loose++;
					if ( gap < near && party.Stunned[j] <= 0.15f ) { near = gap; foe = j; }
				}
				bool placed = on && nearer < takes, full = on ? count + 1 > takes : count >= takes;
				float band = full || loose > 0 ? 0f : (takes - 1) * 0.45f;
				var middle = new Vector2( c.x + clamp( at.x - c.x, -band, band ), c.y );
				if ( placed )
				{
					to = middle; slack = 0.02f; settled = true; closing = late;
					if ( foe >= 0 && ready && !late && near < Guard && lift.Doors[pick].z - now < Soon && (!Lift.On( Flat( party.At[foe] ), pick ) || count + 1 > takes) )
					{
						var aim = Unit( Flat( party.At[foe] ) - at ); var stops = at + aim * max( near - 0.9f, 0f );
						if ( Lift.On( stops, pick ) && (abs( aim.x ) > 0.5f || aim.y > 0.2f) && Random.Float( Random.Hash( h + 12u + (uint)foe, epoch ) ) < 0.15f + 0.85f * mean )
						{
							act = true; way = aim; hand.z = foe + 1; hand.w = now; push.x = foe + 1; push.y = now;
							Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y, Deeds[k].z + 1f, Deeds[k].w );
						}
					}
				}
				else if ( !full || prey < 0 )
				{
					to = Toward( lift, at, middle ); slack = 0.02f;
					var leg = middle - at;
					float far = length( leg );
					bool straight = length( to - middle ) < 0.01f, contested = count + loose >= takes;
					bool races = Random.Float( r + 13u ) < 0.5f * able && contested && far > 2.9f && far < 3.9f;
					bool blunders = Random.Float( r + 14u ) < 0.4f * (1f - able) && far > 1.2f && far < 2.4f && abs( leg.x ) > abs( leg.y );
					if ( ready && straight && (races || blunders) && left > 0.5f )
					{
						act = true; way = Unit( leg );
						Deeds[k] = new Vector4( Deeds[k].x + 1f, Deeds[k].y, Deeds[k].z, Deeds[k].w );
					}
				}
				else
				{
					var them = Flat( party.At[prey] ); var leg = them - at; var dir = Unit( leg );
					float gap = length( leg ), wobble = (Random.Float( Random.Hash( h + 15u, epoch ) ) - 0.5f) * 0.7f * (1f - able);
					var aim = new Vector2( dir.x * cos( wobble ) - dir.y * sin( wobble ), dir.x * sin( wobble ) + dir.y * cos( wobble ) );
					float strikeAt = StrikeLate + Sloppy * (1f - able) * Random.Float( r + 20u );
					bool sidelong = abs( dir.x ) > 0.55f || dir.y > 0.2f, early = left > strikeAt + Party.DashCooldown;
					bool harasses = Random.Float( Random.Hash( h + 18u, epoch ) ) < 0.15f + 0.6f * mean;
					bool waits = Random.Float( r + 19u ) < 0.5f + 0.5f * able && left > strikeAt && !early;
					var beside = new Vector2( them.x + (at.x >= them.x ? 1f : -1f) * (waits ? Hover : Beside), clamp( them.y + 0.25f, -(Lift.Front + Lift.Deep) + Party.Reach, -Lift.Front + 0.6f ) );
					to = Toward( lift, at, beside ); slack = 0.1f;
					if ( sidelong && !waits ) { to = them; slack = 0.5f; }
					if ( early && !harasses ) { to = Toward( lift, at, middle ); slack = 0.02f; }
					if ( ready && !waits && (!early || harasses) && left > LastDash && gap < Lunge + 0.9f * (1f - able) * Random.Float( Random.Hash( h + 16u, epoch ) ) && (sidelong || Random.Float( Random.Hash( h + 17u, epoch ) ) < 0.5f * (1f - able)) )
					{
						act = true; way = aim; hand.z = prey + 1; hand.w = now; push.x = prey + 1; push.y = now;
						Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y, Deeds[k].z, Deeds[k].w + 1f );
					}
				}
			}
		}

		float edge = lift.Edge, shy = mix( 0.4f, 1.3f, able );
		if ( lift.Stage == Lift.Lap && lift.Seat[k].y < 0.5f && ready && !closing )
		{
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive || !lift.In( j ) || lift.Seat[j].y > 0.5f || party.Stunned[j] > 0.15f ) continue;
				var them = Flat( party.At[j] ); var aim = Unit( them - at );
				float gap = length( them - at );
				if ( gap > Lunge || aim.y < 0.5f || them.y + Carries * aim.y < edge + 0.3f ) continue;
				if ( gap > 1.5f && at.y + Lands * aim.y > edge - 0.2f ) continue;
				if ( settled && (gap > Guard || (int)mind.x < 0 || !Lift.On( at + aim * max( gap - 0.9f, 0f ), (int)mind.x )) ) continue;
				if ( Random.Float( Random.Hash( h + 50u + (uint)j, epoch ) ) > 0.2f + 0.8f * mean ) continue;
				act = true; way = aim; tips = true; hand.z = 0f;
				push = new Vector4( j + 1, now, push.z, push.w + 1f );
			}
		}
		if ( act && !tips && way.y > 0f && at.y + Lands * way.y > edge - 0.2f && Random.Float( Random.Hash( h + 51u, epoch ) ) > 0.3f * (1f - able) ) act = false;
		if ( to.y > edge - shy ) to = new Vector2( to.x, edge - shy );

		if ( act ) hand.x = now + 0.1f;
		Mind[k] = mind; Hand[k] = hand; Push[k] = push;
		var path = to - at;
		float span = length( path );
		var want = span > slack + 0.05f ? path * (min( span / 0.5f, 1f ) / span) : Vector2.Zero;
		if ( now < hand.y ) want = Vector2.Zero;
		if ( act ) want = way;
		return new Vector4( want.x, want.y, now < hand.x ? 1f : 0f, taunt );
	}

	/// <summary>The lap's ledger: at the call, the seat nearest each called lift; as a lift shuts, whether that seat rides it and how many the count put off.</summary>
	void Ledger( Party party, Lift lift )
	{
		if ( lift.Stage != Lift.Lap ) return;
		int lap = clamp( lift.Laps, 0, LapsKept - 1 );
		if ( CalledAt != lift.StageAt )
		{
			CalledAt = lift.StageAt;
			for ( int i = 0; i < Lift.Cars; i++ )
			{
				int nearest = -1;
				float least = 1e9f;
				for ( int k = 0; k < Party.Max; k++ )
				{
					if ( k >= party.Players || party.State[k] != Party.Alive || !lift.In( k ) ) continue;
					float far = length( Flat( party.At[k] ) - Lift.CarAt( i ) );
					if ( far < least ) { least = far; nearest = k; }
				}
				bool called = lift.Doors[i].y > 0.5f;
				Near[i] = new Vector4( called ? nearest : -1f, 0f, lift.Shoves, 0f );
				if ( called ) Lapse[lap] = new Vector4( Lapse[lap].x, Lapse[lap].y, Lapse[lap].z + 1f, Lapse[lap].w );
			}
		}
		for ( int i = 0; i < Lift.Cars; i++ )
		{
			int nearest = (int)Near[i].x;
			if ( nearest < 0 || Near[i].y > 0.5f || lift.Load[i].y < 0.5f ) continue;
			bool rode = lift.Seat[nearest].y > 0.5f && (int)lift.Seat[nearest].x == i + 1;
			Near[i] = new Vector4( nearest, 1f, Near[i].z, 0f );
			Lapse[lap] = new Vector4( Lapse[lap].x, Lapse[lap].y + (rode ? 1f : 0f), Lapse[lap].z, Lapse[lap].w + lift.Shoves - Near[i].z );
			for ( int m = 0; m < Lift.Cars; m++ ) Near[m] = new Vector4( Near[m].x, Near[m].y, lift.Shoves, 0f );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var lift = Scene.First<Lift>();
		if ( !party.IsValid() || !lift.IsValid() || !party.Started || party.Floor != Party.Lift || !lift.Set ) return;
		bool playing = party.Phase == Party.Play;
		float now = party.Clock;
		if ( Round != lift.Round || party.Phase == Party.Intro )
		{
			Round = lift.Round; CalledAt = -1f; Fallen = 0;
			for ( int k = 0; k < Party.Max; k++ )
			{
				uint h = Seed( k, party.Luck );
				Mind[k] = new Vector4( -1f, 0f, 0f, 0f ); Hand[k] = Vector4.Zero; Deeds[k] = Vector4.Zero; Push[k] = Vector4.Zero;
				Traits[k] = new Vector4( SkillOf( h ), MeanOf( h ), 0f, 0f );
			}
			for ( int n = 0; n < LapsKept; n++ ) Lapse[n] = Vector4.Zero;
			for ( int i = 0; i < Lift.Cars; i++ ) Near[i] = new Vector4( -1f, 0f, 0f, 0f );
		}
		if ( playing ) Ledger( party, lift );
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			if ( !playing || party.State[k] != Party.Alive || !lift.In( k ) ) { party.Will( k, Vector4.Zero ); continue; }
			party.Will( k, Walk( party, lift, k, now ) );
		}
		Fallen = lift.Falls;
	}
}
