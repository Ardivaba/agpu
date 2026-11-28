using static Sandbox.Gpu.Glsl;

/// <summary>
/// The conga's bots. Each seat has a skill and a temper from a hash of its seat and the round's luck, as on every
/// other storey.
/// Choosing: every tick a seat weighs every guest it could go for and goes for the best. A guest who dances alone is
/// worth more the sooner the seat is there; one a rival will reach first is left alone (a poor seat does not always
/// see that), and a good seat walks to where the next wave is about to come up. A guest in a rival's line is worth
/// everyone behind them, over the time it takes to get there: a good seat counts the whole gain and so cuts near the
/// head, a poor one hardly counts it and so cuts the tail that is nearest. A mean seat robs sooner than it collects;
/// in the round's last seconds a good seat goes for the leader. Guests who cannot be taken by the time the seat is
/// there are not counted (Conga.Loose); a poor seat runs at them anyway. A poor seat wanders now and then.
/// A conga keeps moving and keeps apart: a seat with a line only robs what is close to its way, less so a line others
/// already crowd round and for a moment after a cut of its own, and the longer its line the more a guest must be
/// worth to turn it aside. Otherwise it walks its lap of the floor, each seat its own way round and its own distance
/// from the edge, out from where the others are, so its line trails out behind it; it never walks slowly with a line
/// (Conga.Bored takes the guests of a leader who dawdles).
/// Robbing: it walks at the guest it means to cut at, round to the side of the line when it comes from ahead of it,
/// where the leader's body is in the way, and dashes through the guest: a good seat from near, aimed where the guest
/// will be and only once the guest can be taken; a poor one from too far, wide, and too early.
/// Keeping its own: a seat with a line turns away from rivals who come near its line's front, the more the longer
/// its line and the better it is, and a good, mean seat dashes into one who is about to reach it: the body shove
/// stops a dash and stuns. The seat ahead late in the round robs less. A mean seat shoves the leader when it stands
/// beside them.
/// OnUpdate keeps the round's ledger (every cut, every seat's dashes, the lines at 30 and 48 seconds) and tells Party
/// (Party.Will).
/// </summary>
[Title( "Conga Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 47 )]
public sealed class CongaBots : GpuComponent
{
	public const int Max = Party.Max, Logs = 160;
	/// <summary>How much a poor and a good seat's choice wavers, what keeping to the guest it chose is worth, the least worth it walks for, and how often a poor seat wanders.</summary>
	const float WaverPoor = 0.6f, WaverGood = 0.1f, Keeps = 1.3f, Idle = 0.1f, WanderPoor = 0.3f;
	/// <summary>How surely a poor and a good seat see that a rival will reach a guest first and what such a guest is still worth, the skill over which a seat walks to guests about to come, and how long before they do.</summary>
	const float SeesPoor = 0.3f, SeesGood = 0.97f, Lost = 0.12f, ForeseesOver = 0.5f, Foresees = 1.6f;
	/// <summary>How much the meekest and the meanest seat like a robbery, how little of the gain a poor seat counts (as a power), the seconds a robbery costs beside the walk, the skill over which a seat goes for the leader in the last seconds and how much more it likes that, and the skill over which a seat waits for a guest to be loose.</summary>
	const float GreedLeast = 0.3f, GreedMost = 1.3f, TailPoor = 0.3f, RobRest = 0.7f, HuntsOver = 0.45f, Hunts = 1.6f, WaitsOver = 0.35f;
	/// <summary>From how far a poor and a good seat dash at a guest and how much a poor one's guess of that wavers, how wide a poor and a good seat aim (radians), how far to the side of a line a seat walks when it comes from ahead, and the skill over which it does.</summary>
	const float DashPoor = 4.3f, DashGood = 2.7f, DashSpread = 0.6f, AimPoor = 0.35f, AimGood = 0.04f, Beside = 1.7f, BesideOver = 0.3f;
	/// <summary>How near its line's front a rival is feared, how hard a seat turns away, the line from which it does, the skill over which the seat ahead guards its line, the round's second from which it does, and how much less it then likes a robbery.</summary>
	const float Fear = 4.5f, Flees = 0.3f, GuardsOver = 0.5f, GuardFrom = 40f, GuardGreed = 0.6f;
	const int FearsFrom = 2;
	/// <summary>How many seconds off its way a seat with a line (of RangeFrom or more) goes to rob, how much a full line (of ContentAt) must be offered to turn aside, how near a guest other seats crowd it and what each of them costs, for how long after a cut of its own a seat likes a robbery less and how much.</summary>
	const float Range = 0.7f, Content = 0.8f, ContentAt = 6f, Crowded = 4f, CrowdCost = 0.5f, AfterCut = 2f, AfterGreed = 0.5f;
	const int RangeFrom = 2;
	/// <summary>The least a seat with a line pushes its stick, how far round its lap it looks (radians), how far in from the edge the outermost lap runs and how much further in the innermost, how hard a seat on its lap turns out from the middle of the others and from how near.</summary>
	const float Least = 0.8f, LapAhead = 0.6f, LapIn = 1.8f, LapSpread = 1.8f, Centre = 0.5f, CentreNear = 6f;
	/// <summary>How near a rival is shoved, how mean a seat must be to shove the leader and how often it does, the skill over which a seat shoves a rival who comes for its line, and how long a press is held.</summary>
	const float ShoveNear = 2.3f, ShoveMean = 0.5f, ShoveOften = 0.5f, ParryOver = 0.45f, Tap = 0.05f;

	/// <summary>For pictures: every bot plays this well (0.4 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: every bot is this mean (0 hardly robs, 1 robs before it collects; below 0: each seat its own).</summary>
	[Property] public float TestMean { get; set; } = -1f;
	/// <summary>For pictures: added to the round's luck, for another floor of bots.</summary>
	[Property] public int TestLuck { get; set; }
	/// <summary>For pictures: no bot ever dashes.</summary>
	[Property] public bool TestWalks { get; set; }

	[Local] public int Round;
	[Local] public int Seen;                   // the conga's events read so far
	[Local] public int Logged;                 // cuts written to Log (the first Logs of them)
	[Local] public int Cuts;                   // lines cut this round
	[Local] public int Leads;                  // times the lead went from one seat to another this round
	[Local] public int Led;                    // the seat that led last (-1: nobody yet)
	[Local] public int Lead30;                 // the seat that led at 30 seconds (-1: nobody, -2: not yet)
	[Local] public int Lead48;                 // the seat that led at 48 seconds (-1: nobody, -2: not yet)
	[Local] public int Shed;                   // guests who left a line whose leader dawdled this round
	[Local] public int Measured;               // ticks of the round, from its fifth second, that the seats' spread was measured
	[Local] public int Tight;                  // those of them with every seat within 8 metres of the others, across and along
	[Local] public float Apart;                // the mean distance between two seats, summed over those ticks
	[Buffer( Conga.Guests )] public Vector4[] Near; // for every guest: seconds until the seat nearest to it is there, that seat, seconds until the next nearest is, unused
	[Buffer( Max )] public Vector4[] Mind;     // what it goes for (0: nothing, 1: a guest who dances alone, 2: a guest in a rival's line), the guest (-1: none), unused, unused
	[Buffer( Max )] public Vector4[] Grip;     // 1 while it holds the action, Clock it lets go, unused, unused
	[Buffer( Max )] public Vector4[] Traits;   // its skill, how mean it is, its skill from 0 to 1, unused
	[Buffer( Max )] public Vector4[] Toll;     // its dashes this round, Party's Clock of the last of them, its line at 30 seconds, its line at 48 seconds
	[Buffer( Logs )] public Vector4[] Log;     // every cut: the round's second, the seat that cut, the seat it robbed, how many guests it took

	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	static Vector2 Spot( Vector4 guest ) => new Vector2( guest.x, guest.y );
	static float Roll( uint h, int n ) => Random.Float( Random.Hash( h, (uint)n ) );
	static float Bell( uint h, int n ) => (Roll( h, n ) + Roll( h + 1u, n ) + Roll( h + 2u, n ) - 1.5f) * 2f;
	uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 97 + 11), (uint)(luck + TestLuck) );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.4f, 1f ) : 0.4f + 0.6f * Random.Float( h );
	float MeanOf( uint h ) => TestMean >= 0f ? clamp( TestMean, 0f, 1f ) : Random.Float( h + 1u );

	/// <summary>For every guest, how soon the nearest seat and the next nearest could be there.</summary>
	[Rolled]
	void Nears( Party party, Conga conga )
	{
		for ( int g = 0; g < Conga.Guests; g++ )
		{
			var at = Spot( conga.Guest[g] );
			float first = 99f, next = 99f; int who = -1;
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( party.State[k] != Party.Alive ) continue;
				float t = length( Flat( party.At[k] ) - at ) / (Party.WalkSpeed * conga.Pace( k )) + party.Stunned[k];
				if ( t < first ) { next = first; first = t; who = k; }
				else if ( t < next ) next = t;
			}
			Near[g] = new Vector4( first, who, next, 0f );
		}
	}

	/// <summary>The spot of its lap of the floor that seat k walks to from where it is.</summary>
	static Vector2 Lap( uint h, Vector2 me )
	{
		float way = Random.Float( h + 8u ) < 0.5f ? 1f : -1f, inset = LapIn + LapSpread * Random.Float( h + 7u );
		float wide = Conga.Wide - inset, deep = Conga.Deep - inset, turn = atan( me.y / deep, me.x / wide ) + way * LapAhead, c = cos( turn ), s = sin( turn );
		return new Vector2( wide * sign( c ) * sqrt( abs( c ) ), deep * sign( s ) * sqrt( abs( s ) ) );
	}

	[Rolled]
	Vector4 Think( Party party, Conga conga, int k, float now, float dt )
	{
		uint h = Seed( k, party.Luck );
		float skill = SkillOf( h ), able = (skill - 0.4f) / 0.6f, mean = MeanOf( h );
		var grip = Grip[k];
		Traits[k] = new Vector4( skill, mean, able, 0f );
		if ( party.Stunned[k] > 0f ) { Grip[k] = new Vector4( 0f, grip.y, 0f, 0f ); return Vector4.Zero; }
		if ( grip.x > 0.5f && now >= grip.y ) grip.x = 0f;
		var me = Flat( party.At[k] );
		int mine = conga.Count( k ), turn = (int)(now * 2f), minded = (int)floor( Mind[k].x + 0.5f ), chosen = (int)floor( Mind[k].y + 0.5f );
		float speed = Party.WalkSpeed * conga.Pace( k ), left = party.Left;
		bool ready = !TestWalks && grip.x < 0.5f && now >= grip.y + 2f * dt && now - party.ActedAt[k] >= Party.DashCooldown;
		float waver = mix( WaverPoor, WaverGood, able ), sees = mix( SeesPoor, SeesGood, able );
		bool guards = conga.Leader == k && conga.Elapsed > GuardFrom && able > GuardsOver;

		int kind = 0, pick = -1, wave = conga.Wave;
		float top = Idle + Content * min( mine / ContentAt, 1f );
		var crowd = Vector2.Zero;
		for ( int j = 0; j < party.Players; j++ ) if ( j != k ) crowd += Flat( party.At[j] );
		crowd /= max( party.Players - 1, 1 );
		int from = wave >= Conga.Waves ? Conga.Guests : wave == 0 ? 0 : Conga.ComeBy( max( wave - 1, 0 ) ), to = wave >= Conga.Waves ? Conga.Guests : Conga.ComeBy( wave );
		float comesIn = wave >= Conga.Waves ? 99f : Conga.ComesAt( wave ) - conga.Elapsed;
		for ( int g = 0; g < Conga.Guests; g++ )
		{
			var its = conga.GuestIs[g];
			if ( its.x > 0.5f ) continue;
			bool coming = its.w < 0.5f;
			if ( coming && (able <= ForeseesOver || g < from || g >= to || comesIn > Foresees) ) continue;
			float wait = coming ? comesIn + 0.4f : max( its.z - now, 0f );
			float t = max( length( Spot( conga.Guest[g] ) - me ) / speed, wait );
			var nr = Near[g];
			float theirs = (int)floor( nr.y + 0.5f ) == k ? nr.z : nr.x;
			float worth = 1f / (t + 0.35f) * (1f + (Roll( h + 30u, turn * 64 + g ) - 0.5f) * 2f * waver);
			if ( theirs < t - 0.1f && Roll( h + 31u, turn * 64 + g ) < sees ) worth *= Lost;
			if ( minded == 1 && chosen == g ) worth *= Keeps;
			if ( worth > top ) { top = worth; kind = 1; pick = g; }
		}
		bool robs = !TestWalks && !conga.TestSpare && conga.Elapsed + 1f >= Conga.Opens;
		float greed = mix( GreedLeast, GreedMost, mean ) * (guards ? GuardGreed : 1f) * (now - conga.Held[k].y < AfterCut ? AfterGreed : 1f);
		for ( int j = 0; j < party.Players; j++ )
		{
			int theirs = conga.Count( j );
			if ( !robs || j == k || theirs <= 0 || party.State[j] != Party.Alive ) continue;
			float hunts = j == conga.Leader && left < Conga.LastSeconds && able > HuntsOver ? Hunts : 1f;
			float sway = 1f + (Roll( h + 32u, turn * 16 + j ) - 0.5f) * 2f * waver;
			for ( int p = 0; p < theirs; p++ )
			{
				int g = conga.Slot[j * Conga.Guests + p];
				if ( g < 0 ) continue;
				var at = Spot( conga.Guest[g] );
				float t = length( at - me ) / (speed * 1.1f);
				if ( (mine >= RangeFrom && t > Range) || !conga.Loose( g, now + t + (able > WaitsOver ? 0.15f : 0.9f) ) ) continue;
				float busy = 0f;
				for ( int i = 0; i < party.Players; i++ ) if ( i != k && i != j && length( Flat( party.At[i] ) - at ) < Crowded ) busy += 1f;
				float worth = pow( (float)(theirs - p), mix( TailPoor, 1f, able ) ) / (t + RobRest) * greed * hunts * sway / (1f + CrowdCost * busy * able);
				if ( minded == 2 && chosen == g ) worth *= Keeps;
				if ( worth > top ) { top = worth; kind = 2; pick = g; }
			}
		}
		if ( Roll( h + 33u, (int)(now / 1.5f) ) < WanderPoor * (1f - able) ) { kind = 0; pick = -1; }
		Mind[k] = new Vector4( kind, pick, 0f, 0f );

		var want = Vector2.Zero;
		bool press = false;
		int goal = max( pick, 0 );
		if ( kind == 1 )
		{
			var off = Spot( conga.Guest[goal] ) - me;
			float far = length( off );
			if ( far > 0.05f ) want = off / far;
		}
		if ( kind == 2 )
		{
			var guest = conga.Guest[goal]; var its = conga.GuestIs[goal];
			int j = max( (int)floor( its.x + 0.5f ) - 1, 0 ), p = (int)floor( its.y + 0.5f );
			var at = Spot( guest );
			float ahead = (length( at - me ) / Party.DashSpeed + 0.05f) * able;
			var mark = at + new Vector2( sin( guest.z ), cos( guest.z ) ) * (guest.w * ahead);
			var off = mark - me;
			float far = max( length( off ), 0.01f );
			var before = p == 0 ? Flat( party.At[j] ) : Spot( conga.Guest[max( conga.Slot[j * Conga.Guests + max( p - 1, 0 )], 0 )] );
			var along = before - at;
			along /= max( length( along ), 0.01f );
			float front = -dot( off, along ) / far;
			var aside = new Vector2( along.y, -along.x );
			if ( dot( off, aside ) > 0f ) aside = -aside;
			bool rounds = front > 0.5f && able > BesideOver;
			var goes = (rounds ? mark + aside * Beside : mark) - me;
			want = goes / max( length( goes ), 0.01f );
			float reach = mix( DashPoor, DashGood, able ) + Bell( h + 40u, turn ) * mix( DashSpread, 0.1f, able );
			bool loose = conga.Elapsed >= Conga.Opens && conga.Loose( goal, now );
			bool blocked = rounds && p <= 1 && able > 0.5f && front > 0.75f;
			if ( ready && far < reach && !blocked && (loose || (able <= WaitsOver && Roll( h + 41u, turn ) < 0.5f)) )
			{
				float err = Bell( h + 43u, (int)(now * 8f) ) * mix( AimPoor, AimGood, able ), c = cos( err ), s = sin( err );
				want = new Vector2( off.x * c - off.y * s, off.x * s + off.y * c ) / far;
				press = true;
			}
			else if ( !loose && far < 1.5f && mine == 0 ) want *= 0.3f;
		}
		if ( kind == 0 )
		{
			var off = Lap( h, me ) - me;
			float far = length( off );
			if ( far > 0.1f ) want = off / far;
			var out0 = me - crowd;
			float apart = length( out0 );
			if ( apart < CentreNear && apart > 0.01f ) want += out0 / apart * (Centre * (1f - apart / CentreNear));
		}
		if ( mine >= FearsFrom && !press )
		{
			var flee = Vector2.Zero;
			float fear = Fear * (guards ? 1.4f : 1f);
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive || party.Stunned[j] > 0f ) continue;
				var rival = Flat( party.At[j] ); var rush = Flat( party.Go[j] );
				float apart = max( length( rival - me ), 0.01f ), near = apart;
				for ( int p = 0; p < min( mine, 3 ); p++ ) near = min( near, length( rival - Spot( conga.Guest[max( conga.Slot[k * Conga.Guests + p], 0 )] ) ) );
				if ( near >= fear ) continue;
				var away = (me - rival) / apart;
				flee += away * ((1f - near / fear) * (now - party.ActedAt[j] >= Party.DashCooldown - 0.3f ? 1f : 0.35f) * min( mine / 5f, 1f ) * mix( 0.2f, 1f, able ) * (guards ? 1.8f : 1f));
				if ( ready && mine >= 3 && able > ParryOver && apart < ShoveNear && dot( rush, away ) > 3f && Roll( h + 50u, turn * 8 + j ) < (0.3f + 0.7f * mean) * able )
				{
					var at = rival + rush * 0.08f - me;
					want = at / max( length( at ), 0.01f );
					press = true;
				}
			}
			if ( !press ) want += flee * Flees;
		}
		if ( ready && !press && mean > ShoveMean )
		{
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || press || party.State[j] != Party.Alive || party.Stunned[j] > 0f || !(j == conga.Leader || conga.Count( j ) > mine + 2) ) continue;
				var at = Flat( party.At[j] ) + Flat( party.Go[j] ) * 0.1f - me;
				if ( length( Flat( party.At[j] ) - me ) >= ShoveNear || Roll( h + 51u, (int)(now * 4f) * 8 + j ) >= ShoveOften * mean * dt * 4f ) continue;
				want = at / max( length( at ), 0.01f );
				press = true;
			}
		}
		float most = length( want );
		if ( mine > 0 && !press && most < Least )
		{
			if ( most < 0.05f ) { want = Lap( h, me ) - me; most = max( length( want ), 0.01f ); }
			want *= Least / most; most = Least;
		}
		if ( most > 1f ) want /= most;
		if ( press ) { grip.x = 1f; grip.y = now + Tap; }
		Grip[k] = new Vector4( grip.x, grip.y, 0f, 0f );
		return new Vector4( want.x, want.y, grip.x, 0f );
	}

	/// <summary>How far apart the seats are this tick, for the round's ledger.</summary>
	[Rolled]
	void Spread( Party party )
	{
		var low = new Vector2( 99f, 99f ); var high = new Vector2( -99f, -99f );
		float sum = 0f, pairs = 0f;
		for ( int i = 0; i < party.Players; i++ )
		{
			var at = Flat( party.At[i] );
			low = min( low, at ); high = max( high, at );
			for ( int j = i + 1; j < party.Players; j++ ) { sum += length( at - Flat( party.At[j] ) ); pairs += 1f; }
		}
		Measured++; Apart += sum / max( pairs, 1f );
		if ( max( high.x - low.x, high.y - low.y ) < 8f ) Tight++;
	}

	/// <summary>The conga's events since the last tick, for the round's ledger: every cut, and every time the lead changed hands.</summary>
	[Rolled]
	void Reads( Conga conga, float began )
	{
		for ( int e = 0; e < 24; e++ )
		{
			int n = Seen + e;
			if ( n >= conga.EventNext ) continue;
			int slot = n % Conga.Events, what = (int)conga.Event[slot].w, seat = (int)floor( conga.EventIs[slot].x + 0.5f );
			if ( what == Conga.Led )
			{
				if ( Led >= 0 && seat != Led ) Leads++;
				Led = seat;
			}
			if ( what == Conga.Left ) Shed++;
			if ( what != Conga.Cut ) continue;
			Cuts++;
			if ( Logged >= Logs ) continue;
			Log[Logged] = new Vector4( max( conga.Event[slot].z - began, 0.01f ), seat, conga.EventIs[slot].z, conga.EventIs[slot].w );
			Logged++;
		}
		Seen = min( Seen + 24, conga.EventNext );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var conga = Scene.First<Conga>();
		if ( !party.IsValid() || !conga.IsValid() || !party.Started || party.Floor != Party.Conga || !conga.Set ) return;
		bool playing = party.Phase == Party.Play;
		float now = party.Clock, dt = clamp( Time.Delta, 1e-4f, 0.05f );
		if ( Round != conga.Round || party.Phase == Party.Intro )
		{
			Round = conga.Round; Seen = 0; Logged = 0; Cuts = 0; Leads = 0; Led = -1; Lead30 = -2; Lead48 = -2; Shed = 0; Measured = 0; Tight = 0; Apart = 0f;
			for ( int k = 0; k < Party.Max; k++ )
			{
				uint h = Seed( k, party.Luck );
				Mind[k] = new Vector4( 0f, -1f, 0f, 0f ); Grip[k] = Vector4.Zero; Toll[k] = new Vector4( 0f, party.ActedAt[k], 0f, 0f );
				Traits[k] = new Vector4( SkillOf( h ), MeanOf( h ), (SkillOf( h ) - 0.4f) / 0.6f, 0f );
			}
		}
		if ( playing ) Reads( conga, party.PhaseAt - conga.TestElapsed );
		bool atHalf = playing && Lead30 == -2 && conga.Elapsed >= 30f, atLate = playing && Lead48 == -2 && conga.Elapsed >= 48f;
		if ( atHalf ) Lead30 = conga.Leader;
		if ( atLate ) Lead48 = conga.Leader;
		if ( playing && !conga.Ranked ) Nears( party, conga );
		if ( playing && !conga.Ranked && conga.Elapsed >= 5f ) Spread( party );
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			var toll = Toll[k];
			if ( playing && party.ActedAt[k] > toll.y + 0.01f ) toll = new Vector4( toll.x + 1f, party.ActedAt[k], toll.z, toll.w );
			Toll[k] = new Vector4( toll.x, toll.y, atHalf ? conga.Line[k].x : toll.z, atLate ? conga.Line[k].x : toll.w );
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); Grip[k] = Vector4.Zero; continue; }
			if ( conga.Ranked ) { party.Will( k, new Vector4( 0f, 0f, 0f, k == conga.Leader ? 1f : 0f ) ); continue; }
			party.Will( k, Think( party, conga, k, now, dt ) );
		}
	}
}
