using static Sandbox.Gpu.Glsl;

/// <summary>
/// Tic tac toe's bots. One thread a seat thinks every fraction of a second (slower for a worse player). It reads every
/// open, empty cell of the board and weighs what its own shape there would make (a longer row of its own, the more
/// the longer, and only where five still fit; the fifth of a row above all) against what a rival's shape there would
/// make: the fifth of a rival's four, the fourth of a rival's three, the third of its two; keenly early in the round and less and less as it goes on, so that somebody wins it. A seat puts a shape in a rival's way the moment its stamp is ready and one for itself a moment later. A threat is seen only a moment after the shape
/// that made it went down (0.3 s for the best seat, 1.2 s for the worst), a worse seat misses some altogether, and
/// every cell counts for less the longer the seat needs to stamp it and the more seats can stamp it sooner, so the
/// table spreads over the board and one seat goes to block, not six. It reads every rival's shape the same way, as
/// one to take: the one in the way of its own four or five, the keystone of a rival's three or four; a mean seat
/// takes often, a careful one only with nobody within Alone metres of the shape; a swap once begun is kept unless something far better turns up.
/// OnUpdate walks each seat to its cell, where it waits beside it while its stamp recharges and stamps once it is
/// ready, or holds the action on a rival's shape until it is its own; a clumsy seat stamps a cell next to the one it
/// meant, a dithering one stands a moment whenever it changes its mind. Every seat that notices a swap (sooner when
/// the shape is its own) and can get beside it in time goes and presses to break it, if it is beside it already, if
/// the shape is its own, or if the swap would win the round. OnUpdate tells Party (Party.Will).
/// </summary>
[Title( "Tictac Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 36 )]
public sealed class TictacBots : GpuComponent
{
	public const int Max = Party.Max, N = Tictac.N;
	public const int Build = 0, Block = 1, Win = 2, Take = 3;
	/// <summary>How far from its cell's middle a seat waits for its stamp, what the fifth of a rival's four is worth stopping, and how far from a shape every other seat must be for a careful seat to take it.</summary>
	const float Beside = 1.25f, Dire = 60f, Alone = 4f;
	/// <summary>The table stops rows keenly until Keen seconds of the round have passed and has all but given up by Slack, so that somebody wins.</summary>
	const float Keen = 15f, Slack = 40f;

	/// <summary>For pictures: every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: every bot is this mean (0 takes a shape only with nobody near, 1 whenever it gains by it; below 0: each seat its own).</summary>
	[Property] public float TestMean { get; set; } = -1f;
	/// <summary>For pictures: added to the round's luck, for another table of bots.</summary>
	[Property] public int TestLuck { get; set; }
	/// <summary>For pictures: no bot breaks a swap.</summary>
	[Property] public bool TestLet { get; set; }

	[Local] public int Live;
	[Local] public int Round;
	[Buffer( Max )] public Vector4[] Mind;     // the cell it is after (-1: none), Clock of its next thought, why (Build .. Take), unused
	[Buffer( Max )] public Vector4[] Hand;     // presses the action until, stands hesitating until, Clock it took up its cell, 1 while it holds the action on a shape
	[Buffer( Max )] public Vector4[] Traits;   // its skill, how mean it is, unused
	[Buffer( Max )] public Vector4[] Deeds;    // shapes it meant for its own rows, shapes it put in a rival's way, shapes on a cell it did not mean, swaps it began
	[Buffer( Max )] public Vector4[] Feats;    // presses that broke a swap, of those the ones on a swap that would have won, unused
	[Buffer( Max )] public int[] Thoughts;

	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	static Vector2 Unit( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }
	uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 173 + 41), (uint)(luck + TestLuck) );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float MeanOf( uint h ) => TestMean >= 0f ? clamp( TestMean, 0f, 1f ) : Random.Float( h + 1u );

	/// <summary>What stopping a rival's row is worth: `theirs` shapes it would have with this cell, `space` cells it could still fill, its newest shape put down at `seen`.</summary>
	static float Menace( int theirs, int space, float seen, float now, float slow, float able, float late, uint roll )
	{
		if ( space < Tictac.Line || theirs < 3 || now - seen < slow ) return 0f;
		float chance = Random.Float( roll ) - 0.5f * late;
		if ( theirs >= Tictac.Line ) return chance < mix( 0.3f, 0.03f, able ) ? 0f : Dire;
		if ( theirs == 4 ) return chance < mix( 0.5f, 0.05f, able ) ? 0f : space > Tictac.Line ? 90f : 45f;
		return 20f;
	}

	[Rolled]
	void Decide( Party party, Tictac tictac, int k, float now )
	{
		var mind = Mind[k];
		if ( now < mind.y || party.Stunned[k] > 0f ) return;
		uint h = Seed( k, party.Luck ), r = Random.Hash( h + 9u, (uint)party.Frames );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f, mean = MeanOf( h );
		var at = Flat( party.At[k] );
		int me = k + 1, old = (int)mind.x;
		bool swapping = tictac.Swap[k].x > 0.5f;
		float left = max( Tictac.Recharge - (now - tictac.Hand[k].x), 0f ), slow = mix( 1.2f, 0.3f, able );
		float late = clamp( (tictac.Elapsed - Keen) / (Slack - Keen), 0f, 1f );
		uint epoch = (uint)(int)(now / 2f + k * 0.37f), lapse = (uint)(int)(now / 4f + k * 0.61f);

		int cell = -1, what = Build;
		float best = 0f;
		for ( int c = 0; c < Tictac.Cells; c++ )
		{
			int holder = tictac.Owner[c];
			bool rivals = holder > 0 && holder != me;
			if ( !rivals && !tictac.Free( c ) ) continue;
			int x = c % N, z = c / N;
			float own = 0f, threat = 0f, dire = 0f, cut = 0f;
			for ( int way = 0; way < 4; way++ )
			{
				var go = Tictac.Step( way );
				int bx = x - go.x, bz = z - go.y, ax = x + go.x, az = z + go.y;
				int ob = bx < 0 || bz < 0 || bx >= N || bz >= N ? -1 : tictac.Owner[bx + bz * N];
				int oa = ax < 0 || az < 0 || ax >= N || az >= N ? -1 : tictac.Owner[ax + az * N];
				int runB = 0, runA = 0, roomB = 0, roomA = 0, backLead = 0, backOther = 0, aheadLead = 0, aheadOther = 0;
				float newB = -100f, newA = -100f;
				for ( int side = 0; side < 2; side++ )
				{
					int sx = side == 0 ? -go.x : go.x, sz = side == 0 ? -go.y : go.y, lead = side == 0 ? ob : oa, other = side == 0 ? oa : ob;
					int run = 0, room = 0, forLead = 0, forOther = 0;
					bool runs = lead > 0, roomy = true, leads = lead > 0, others = other > 0;
					float newest = -100f;
					for ( int i = 1; i < Tictac.Line; i++ )
					{
						int cx = x + sx * i, cz = z + sz * i;
						if ( cx < 0 || cz < 0 || cx >= N || cz >= N ) break;
						int o = tictac.Owner[cx + cz * N];
						if ( runs && o == lead ) { run++; newest = max( newest, tictac.PutAt[cx + cz * N] ); } else runs = false;
						if ( roomy && (o == 0 || o == me) ) room++; else roomy = false;
						if ( leads && (o == 0 || o == lead) ) forLead++; else leads = false;
						if ( others && (o == 0 || o == other) ) forOther++; else others = false;
					}
					if ( side == 0 ) { runB = run; roomB = room; newB = newest; backLead = forLead; backOther = forOther; }
					else { runA = run; roomA = room; newA = newest; aheadLead = forLead; aheadOther = forOther; }
				}
				int row = 1 + (ob == me ? runB : 0) + (oa == me ? runA : 0), fits = roomB + roomA + 1;
				if ( fits >= Tictac.Line ) own += row >= Tictac.Line ? 1000f : (row == 4 ? 22f : row == 3 ? 9f : row == 2 ? 4f : 1f) * (fits > Tictac.Line ? 1.25f : 1f);
				if ( rivals )
				{
					int rest = 1 + (ob == holder ? runB : 0) + (oa == holder ? runA : 0);
					if ( rest >= 3 && now - max( ob == holder ? newB : -100f, oa == holder ? newA : -100f ) >= slow ) cut += (rest >= 4 ? 26f : 8f) * (ob == holder && oa == holder ? 1f : 0.5f);
					continue;
				}
				if ( ob > 0 && ob != me )
				{
					float menace = Menace( 1 + runB + (oa == ob ? runA : 0), 1 + backLead + aheadOther, max( newB, oa == ob ? newA : -100f ), now, slow, able, late, Random.Hash( h + 70u + (uint)(c * 4 + way), lapse ) );
					if ( menace >= Dire ) dire = max( dire, menace ); else threat += menace;
				}
				if ( oa > 0 && oa != me && oa != ob )
				{
					float menace = Menace( 1 + runA, 1 + aheadLead + backOther, newA, now, slow, able, late, Random.Hash( h + 70u + (uint)(c * 4 + way), lapse + 77u ) );
					if ( menace >= Dire ) dire = max( dire, menace ); else threat += menace;
				}
			}
			var centre = Tictac.Centre( c );
			float takes = max( length( centre - at ) / Party.WalkSpeed, left ), crowd = 0f, close = 0f;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				float gap = length( Flat( party.At[j] ) - centre );
				float theirs = max( gap / Party.WalkSpeed, max( Tictac.Recharge - (now - tictac.Hand[j].x), 0f ) );
				if ( theirs < takes - 0.15f ) crowd += 1f;
				if ( gap < Alone && party.Stunned[j] < 1f ) close += 1f;
			}
			float value = 0f;
			int why = Build;
			if ( rivals )
			{
				bool wins = own >= 1000f;
				bool kept = swapping && c == old;
				if ( !kept && !wins && own < 22f && cut < 8f ) continue;
				if ( !kept && close > 0f && Random.Float( Random.Hash( h + 5u + (uint)c, epoch ) ) > mean + (wins ? 0.35f : 0f) ) continue;
				value = (wins ? own : (own * 0.7f + cut * (0.3f + mean)) * (0.24f + 0.54f * mean)) / (1f + 0.2f * (takes + Tictac.SwapSeconds));
				why = Take;
			}
			else
			{
				float building = own >= 1000f ? own : own / (1f + 0.12f * crowd), stopping = (dire / (1f + 0.35f * crowd) + threat / (1f + 0.7f * crowd)) * mix( 2.2f, 0.1f, late );
				value = (building + stopping) / (1f + 0.2f * takes) + 0.5f * (1f - length( centre ) / (Tictac.Span * 1.5f));
				why = own >= 1000f ? Win : stopping > building ? Block : Build;
			}
			value += Random.Float( Random.Hash( h + 20u + (uint)c, epoch ) ) * 3f * (1f - able);
			if ( c == old ) value = swapping ? value * 2f + 40f : value * 1.15f + 1f;
			if ( value > best ) { best = value; cell = c; what = why; }
		}

		var hand = Hand[k];
		if ( cell != old )
		{
			hand.z = now;
			if ( old >= 0 && what != Win && Random.Float( r + 8u ) < (1f - skill) * 0.5f ) hand.y = now + 0.25f + 0.6f * Random.Float( r + 10u );
		}
		Thoughts[k]++;
		Mind[k] = new Vector4( cell, now + mix( 0.45f, 0.12f, able ) * (0.75f + 0.5f * Random.Float( r + 7u )), what, 0f );
		Hand[k] = new Vector4( Hand[k].x, hand.y, hand.z, Hand[k].w );
	}

	[Kernel( Threads = Party.Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id )
	{
		var party = Scene.First<Party>(); var tictac = Scene.First<Tictac>();
		int k = (int)id;
		if ( !party.IsValid() || !tictac.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		Decide( party, tictac, k, party.Clock );
	}

	/// <summary>A seat's wish this frame: beside a swap it means to break, and a press there; else to its cell, beside it while its stamp recharges, onto it and a press once it is ready, or the action held for as long as the shape on it is a rival's.</summary>
	[Rolled]
	Vector4 Walk( Party party, Tictac tictac, int k, float now )
	{
		var at = Flat( party.At[k] );
		var mind = Mind[k]; var hand = Hand[k];
		uint h = Seed( k, party.Luck );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f, slow = mix( 1.2f, 0.3f, able );
		int cell = (int)mind.x, under = Tictac.CellAt( at ), me = k + 1;
		float left = max( Tictac.Recharge - (now - tictac.Hand[k].x), 0f ), slack = 0.12f;
		bool fresh = tictac.Hand[k].y < 0.5f && now > hand.x + 0.2f, steady = party.Stunned[k] <= 0f && now >= hand.y;
		bool rethink = false, press = false, holds = false, swapping = tictac.Swap[k].x > 0.5f;

		int foe = -1;
		float worst = 0f;
		for ( int j = 0; j < party.Players && !TestLet; j++ )
		{
			var swap = tictac.Swap[j];
			if ( j == k || swap.x < 0.5f || party.State[j] != Party.Alive ) continue;
			int taken = (int)swap.x - 1;
			bool winning = swap.z > 0.5f, robbed = tictac.Owner[taken] == me;
			float held = swap.y * Tictac.SwapSeconds, remains = Tictac.SwapSeconds - held, gap = length( Flat( party.At[j] ) - at );
			if ( held < slow * (robbed ? 0.5f : 1f) ) continue;
			if ( Random.Float( Random.Hash( h + 80u + (uint)(j * 256 + taken), (uint)(int)((now - held) * 2f + 0.5f) ) ) < mix( winning ? 0.45f : 0.6f, 0.04f, able ) * (robbed ? 0.5f : 1f) ) continue;
			if ( !winning && !robbed && gap >= Tictac.BreakReach ) continue;
			if ( max( gap - Tictac.BreakReach + 0.4f, 0f ) / Party.WalkSpeed > remains + 0.2f ) continue;
			if ( swapping && !(winning && tictac.Swap[k].z < 0.5f) ) continue;
			float weight = (winning ? 10f : 0f) + (robbed ? 4f : 0f) + 3f - 0.2f * gap;
			if ( weight > worst ) { worst = weight; foe = j; }
		}

		var to = at;
		if ( foe >= 0 )
		{
			var them = Flat( party.At[foe] );
			float gap = length( them - at );
			to = them; slack = Tictac.BreakReach - 0.7f;
			if ( steady && fresh && gap < Tictac.BreakReach - 0.15f )
			{
				press = true;
				Feats[k] = new Vector4( Feats[k].x + 1f, Feats[k].y + (tictac.Swap[foe].z > 0.5f ? 1f : 0f), 0f, 0f );
			}
		}
		else if ( cell >= 0 && cell < Tictac.Cells )
		{
			var centre = Tictac.Centre( cell );
			float gap = length( centre - at );
			bool theirs = tictac.Theirs( cell, k );
			if ( !theirs && !tictac.Free( cell ) ) rethink = true;
			to = left > 0.35f && gap > 0.2f && !swapping ? centre + Unit( at - centre ) * Beside : centre;
			bool on = under == cell && (gap < mix( 0.95f, 0.6f, able ) || length( Flat( party.Go[k] ) ) < 1f);
			if ( theirs )
			{
				holds = steady && left <= 0f && (swapping ? under == cell : on && (fresh || hand.w > 0.5f));
				if ( holds && hand.w < 0.5f ) Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y, Deeds[k].z, Deeds[k].w + 1f );
				if ( holds ) to = at;
			}
			else
			{
				bool beside = under != cell && under >= 0 && abs( under % N - cell % N ) <= 1 && abs( under / N - cell / N ) <= 1;
				bool slips = beside && Random.Float( Random.Hash( h + 61u, (uint)(int)tictac.Hand[k].z ) ) < (1f - able) * 0.3f;
				int why = (int)mind.z;
				float lag = why == Block ? 0f : why == Win ? mix( 0.6f, 0.2f, able ) : mix( 0.9f, 0.25f, able ) * (0.5f + 0.5f * Random.Float( Random.Hash( h + 62u, (uint)(int)tictac.Hand[k].z ) ));
				if ( steady && fresh && now - tictac.Hand[k].x >= Tictac.Recharge + lag && tictac.Free( under ) && (on || slips) )
				{
					press = true;
					if ( tictac.Breaks( k ) >= 0 ) Feats[k] = new Vector4( Feats[k].x + 1f, Feats[k].y, 0f, 0f );
					else
					{
						rethink = true;
						Deeds[k] = new Vector4( Deeds[k].x + (on && why != Block ? 1f : 0f), Deeds[k].y + (on && why == Block ? 1f : 0f), Deeds[k].z + (on ? 0f : 1f), Deeds[k].w );
					}
				}
			}
		}
		Hand[k] = new Vector4( press ? now + 0.1f : hand.x, hand.y, hand.z, holds ? 1f : 0f );
		if ( rethink ) Mind[k] = new Vector4( mind.x, min( mind.y, now + 0.08f ), mind.z, 0f );

		var leg = to - at;
		float span = length( leg );
		var want = span > slack + 0.05f ? leg * (min( span / 0.5f, 1f ) / span) : Vector2.Zero;
		if ( now < hand.y ) want = Vector2.Zero;
		return new Vector4( want.x, want.y, holds || now < Hand[k].x ? 1f : 0f, 0f );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var tictac = Scene.First<Tictac>();
		bool here = party.IsValid() && tictac.IsValid() && party.Started && party.Floor == Party.Tictac && tictac.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing && tictac.Winner < 0 ? Party.Max : 0;
		if ( !here ) return;
		float now = party.Clock;
		if ( Round != tictac.Round || party.Phase == Party.Intro )
		{
			Round = tictac.Round;
			for ( int k = 0; k < Party.Max; k++ )
			{
				uint h = Seed( k, party.Luck );
				float skill = SkillOf( h );
				Mind[k] = new Vector4( -1f, now + 0.2f + 0.05f * k + 1.4f * (1f - skill) * Random.Float( h + 2u ), Build, 0f );
				Hand[k] = Vector4.Zero; Deeds[k] = Vector4.Zero; Feats[k] = Vector4.Zero; Thoughts[k] = 0;
				Traits[k] = new Vector4( skill, MeanOf( h ), 0f, 0f );
			}
		}
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); continue; }
			if ( tictac.Winner >= 0 ) { party.Will( k, new Vector4( 0f, 0f, 0f, k == tictac.Winner ? 1f : 0f ) ); continue; }
			party.Will( k, Walk( party, tictac, k, now ) );
		}
	}
}
