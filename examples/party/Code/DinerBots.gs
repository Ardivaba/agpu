using static Sandbox.Gpu.Glsl;

/// <summary>
/// The diner's bots. One thread a seat thinks every fraction of a second (slower for a worse player) and weighs
/// everything it could do in seconds: fetch a layer its burger needs next, loose or still falling (it waits beside the
/// shadow, a moment after it shows, later for a worse player, who may well stand under it and be knocked), the nearer to it and to home and the less fought over
/// the better; take one it will need later, or the one a leader needs, to the stash behind its own plate; shove a
/// seat that drags what it needs; pry the top of a plate that is one layer ahead of it, or of whoever is about to
/// win; run home at whoever pries its own plate, once it has noticed (a worse player, or one far from home, later). A seat's temper decides how it weighs them: the builder fetches and
/// keeps out of trouble, the hoarder takes layers ahead of its turn, the thief would sooner pry than queue, the
/// brawler shoves whoever carries. Whoever stands one layer from done, or leads when the clock runs low, has the whole
/// floor on its plate and on its hands. A seat prying steps away from an owner coming back at it, unless its nerve
/// holds and it is nearly through, and one knocked off a plate leaves it be for a while (the better player the longer); worse players notice late, misjudge a layer, hesitate and give up. OnUpdate walks
/// every seat (round its own plate to the stash, round bodies in its way), holds and lets go the action, lunges, keeps
/// each seat's ledger and tells Party (Party.Will).
/// </summary>
[Title( "Diner Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 28 )]
public sealed class DinerBots : GpuComponent
{
	public const int Max = Party.Max, Layers = Diner.Layers, Copies = Diner.Copies, Pieces = Diner.Pieces;
	public const int Idle = 0, Fetch = 1, Carry = 2, Stash = 3, Ditch = 4, Prise = 5, Guard = 6, Bash = 7;
	public const int Builder = 0, Hoarder = 1, Thief = 2, Brawler = 3;
	/// <summary>How far behind its plate a seat keeps what it cannot place yet, how near that a layer counts as its own, how far from a plate's middle it stands to pry, how far a dash reaches, and how far from where a layer comes down it waits for it.</summary>
	const float Behind = 2.6f, Mine = 3.6f, Stands = 2.1f, Lunge = 3f, Clear = Diner.Wide * 0.5f + Party.Reach + 0.25f;

	/// <summary>For pictures: every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: every bot holds its nerve this well (0 leaves a pry at the first sign of the owner, 1 stays; below 0: each seat its own).</summary>
	[Property] public float TestNerve { get; set; } = -1f;
	/// <summary>For pictures: every bot has this temper (0 builder, 1 hoarder, 2 thief, 3 brawler; below 0: each seat its own).</summary>
	[Property] public int TestTemper { get; set; } = -1;
	/// <summary>For pictures: the bots fetch and build and never pry or shove.</summary>
	[Property] public bool TestCalm { get; set; }

	[Local] public int Live;
	[Local] public bool Set;
	[Buffer( Max )] public Vector4[] Mind;     // the layer it is after (-1: none), Clock of its next thought, what it is doing (Idle .. Bash), the seat it is after (-1: none)
	[Buffer( Max )] public Vector4[] Hand;     // presses the action until, lets go of what it ditches at, stands hesitating until, Clock it took up what it is doing
	[Buffer( Max )] public Vector4[] Aim;      // a point it walks straight at (x, z) until; unused
	[Buffer( Max )] public Vector4[] Goal;     // where it walks to (x, z); unused
	[Buffer( Max )] public Vector4[] Shy;      // a layer it gave up on + 1, until; a seat it gave up on + 1, until
	[Buffer( Max )] public Vector4[] Feet;     // where it last got somewhere (x, z), Clock then, times it was stuck
	[Buffer( Max )] public Vector4[] Hit;      // the seat it dashed at + 1 (0: none, or counted), Clock of that, 1 = for its own plate, taunts until
	[Buffer( Max )] public Vector4[] Was;      // last frame: layers on its plate, the layer it held + 1, the seat it pried + 1, how far that had come
	[Buffer( Max )] public float[] Dizzy;      // last frame: seconds it was still stunned
	[Buffer( Max )] public float[] Came;       // Clock it came to its plate with a layer in hand (0: not there)
	[Buffer( Max )] public Vector4[] Traits;   // its skill, nerve, temper (Builder .. Brawler), unused
	[Buffer( Max )] public Vector4[] Deeds;    // layers placed, layers taken up, pries begun, pries that came away
	[Buffer( Max )] public Vector4[] More;     // dashes thrown, dashes that landed, of those for its own plate, times its plate was robbed
	[Buffer( Max )] public Vector4[] Took;     // times it was knocked, layers knocked out of its hands, layers and seats it gave up on, pries it broke off
	[Buffer( Max )] public Vector4[] Tally;    // thoughts spent fetching and dragging, prying and ditching, fighting, with nothing to do
	[Buffer( Max )] public int[] Thoughts;

	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	static Vector2 Unit( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }
	static Vector2 Turned( Vector2 v, float turn ) => new Vector2( v.x * cos( turn ) - v.y * sin( turn ), v.x * sin( turn ) + v.y * cos( turn ) );
	static uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 149 + 23), (uint)luck );
	static Vector2 StashAt( int k ) => Diner.Plate( k ) * ((Diner.Ring + Behind) / Diner.Ring);

	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float NerveOf( uint h ) => TestNerve >= 0f ? clamp( TestNerve, 0f, 1f ) : Random.Float( h + 1u );
	/// <summary>The tempers go round the table from a seat the round's luck picks, so every table has them all.</summary>
	int TemperOf( int k, int luck ) => TestTemper >= 0 ? clamp( TestTemper, Builder, Brawler ) : (k + clamp( (int)(Random.Float( Random.Hash( 77u, (uint)luck ) ) * 4f), 0, 3 )) % 4;
	/// <summary>How much a seat of this temper is given to one of the vices: all of it if it is its own, hardly at all for a builder.</summary>
	static float Bent( int temper, int vice, uint h ) => temper == vice ? 1f : temper == Builder ? 0.06f + 0.1f * Random.Float( h ) : 0.2f + 0.25f * Random.Float( h );

	/// <summary>Seconds after a layer begins to fall that a seat notices its shadow: sooner for a better player, and now and then a worse one is looking elsewhere.</summary>
	static float Notices( uint h, int piece, float skill )
	{
		uint r = Random.Hash( h + 50u, (uint)piece );
		return mix( 0.6f, 0.1f, (skill - 0.35f) / 0.65f ) * (0.7f + 0.6f * Random.Float( r )) + (Random.Float( r + 1u ) < (1f - skill) * 0.2f ? 0.9f : 0f);
	}

	/// <summary>Whether a seat has no eye for where this layer comes down: it waits right under it, and does not step out from under it.</summary>
	static bool Blind( uint h, int piece, float able ) => Random.Float( Random.Hash( h + 71u, (uint)piece ) ) > 0.5f + 0.5f * able;

	/// <summary>Where a seat with a layer for its stash walks next: round its own plate, never across it.</summary>
	static Vector2 StashWay( Vector2 at, int k )
	{
		var plate = Diner.Plate( k );
		var outward = plate / Diner.Ring;
		var across = new Vector2( outward.y, -outward.x );
		if ( dot( at - plate, outward ) > 0.6f ) return StashAt( k );
		return plate + across * (dot( at - plate, across ) >= 0f ? Behind : -Behind) + outward * 0.8f;
	}

	[Rolled]
	void Decide( Party party, Diner diner, int k, float now )
	{
		var mind = Mind[k];
		if ( now < mind.y || party.Stunned[k] > 0f ) return;
		var hand = Hand[k]; var shy = Shy[k]; var took = Took[k]; var tally = Tally[k];
		uint h = Seed( k, party.Luck ), r = Random.Hash( h + 9u, (uint)party.Frames );
		int temper = TemperOf( k, party.Luck );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f, nerve = NerveOf( h );
		float hoard = Bent( temper, Hoarder, h + 3u ), thief = TestCalm ? 0f : Bent( temper, Thief, h + 4u ), brawl = TestCalm ? 0f : Bent( temper, Brawler, h + 5u );
		float mischief = max( thief, brawl );
		float wait = mix( 0.42f, 0.1f, able ) * (0.75f + 0.5f * Random.Float( r + 7u ));
		var at = Flat( party.At[k] ); var home = Diner.Plate( k );
		int need = diner.Height[k], held = diner.Holds[k] - 1;
		int old = (int)mind.x, was = (int)mind.z, target = (int)mind.w;
		float left = max( party.RoundSeconds - party.Since, 0f ), homeFar = length( home - at );
		uint epoch = (uint)(int)(now / 1.6f + k * 0.37f);
		int shunned = now < shy.w ? (int)shy.z - 1 : -1, spurned = now < shy.y ? (int)shy.x - 1 : -1;

		int mark = -1, pryer = -1, lurker = -1;
		float tallest = -1f, pried = 0f, lurk = 1e9f;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			int theirs = diner.Holds[j] - 1;
			float stood = diner.Height[j] + (theirs >= 0 && theirs / Copies == diner.Height[j] ? 0.5f : 0f) - 0.01f * diner.Rank[j];
			if ( stood > tallest ) { tallest = stood; mark = j; }
			var pry = diner.Pry[j];
			if ( (int)pry.x == k + 1 && pry.y >= pried ) { pried = pry.y; pryer = j; }
			float off = length( Flat( party.At[j] ) - home );
			if ( theirs < 0 && off < Diner.PryReach + 1.2f && off < lurk ) { lurk = off; lurker = j; }
		}
		int lead = mark >= 0 ? diner.Height[max( mark, 0 )] : 0;
		float grief = mark < 0 ? 0f : lead >= Layers - 1 ? 1f : left < 14f && lead > need ? 0.75f : lead > need && lead >= Layers - 2 ? 0.55f : lead - need >= 2 ? 0.4f : lead > need && lead >= 2 ? 0.2f : 0f;
		if ( grief <= 0f || TestCalm ) { mark = -1; grief = 0f; }
		bool alarmed = !TestCalm && pryer >= 0 && need > 0 && pried * Diner.PrySeconds > mix( 2.2f, 0.7f, able ) * (homeFar < 5f ? 0.6f : 1f);

		if ( was == Prise && target >= 0 && target < Max && held < 0 && (int)diner.Pry[k].x == target + 1 )
		{
			var owner = Flat( party.At[target] );
			float room = length( owner - at ), closing = dot( Flat( party.Go[target] ), Unit( at - owner ) );
			bool swings = diner.Holds[target] == 0 && party.Stunned[target] <= 0f && closing > 2.5f && room < 3f + closing * 0.3f;
			if ( swings && Random.Float( r + 11u ) < 0.25f + 0.75f * able && !(diner.Pry[k].y > 0.72f && nerve > 0.55f) )
			{
				var away = Turned( Unit( at - owner ), Random.Float( r + 12u ) < 0.5f ? 1f : -1f );
				var clear = diner.Kept( at + away * 3.2f, k );
				Aim[k] = new Vector4( clear.x, clear.y, now + 0.55f, 0f );
				Shy[k] = new Vector4( shy.x, shy.y, target + 1, now + 1f + 2f * (1f - nerve) );
				Took[k] = new Vector4( took.x, took.y, took.z, took.w + 1f );
				Mind[k] = new Vector4( -1f, now + 0.5f, Idle, -1f );
				Goal[k] = new Vector4( clear.x, clear.y, 0f, 0f );
				Thoughts[k]++;
				return;
			}
		}

		int mode = Idle, piece = -1, seat = -1;
		bool posts = need > 0 && ((need >= 3 && nerve < 0.5f) || (left < 15f && diner.Rank[k] == 0));
		float sweep = (Random.Float( Random.Hash( h + 40u, epoch ) ) - 0.5f) * 1.8f, ring = mix( 6.5f, 4.2f, able ) + (Random.Float( Random.Hash( h + 41u, epoch ) ) - 0.5f) * 2.4f;
		var spot = posts ? Diner.SpawnAt( k ) + Turned( new Vector2( 0f, 0.9f ), sweep * 3.5f ) : Turned( home / Diner.Ring, sweep ) * ring;

		if ( held >= 0 )
		{
			int kind = held / Copies;
			bool turns = alarmed && (kind != need || (homeFar < 7f && homeFar > 2.5f && pried < 0.75f && Random.Float( h + 6u ) < 0.3f + 0.7f * brawl));
			if ( turns ) { mode = Guard; seat = pryer; }
			else if ( kind == need ) { mode = Carry; spot = home; }
			else if ( kind > need ) mode = Stash;
			else if ( was == Prise || was == Ditch || was == Bash || (mark >= 0 && kind == lead) )
			{
				if ( was != Ditch ) hand.y = now + 1.2f + 2.2f * mischief;
				mode = now < hand.y ? Ditch : Idle;
				spot = Diner.SpawnAt( k );
			}
		}
		else
		{
			float best = 0f;
			int open = 0;
			for ( int c = 0; c < Copies && need < Layers; c++ )
			{
				int i = min( need, Layers - 1 ) * Copies + c, state = (int)diner.Piece[i].w;
				if ( i != spurned && (state == Diner.Loose || (state == Diner.Falling && now >= diner.PieceIs[i].y + Notices( h, i, skill ))) ) open++;
			}
			for ( int i = 0; i < Pieces; i++ )
			{
				var lying = diner.Piece[i];
				int state = (int)lying.w, kind = i / Copies;
				if ( (state != Diner.Loose && state != Diner.Falling) || kind < need || i == spurned ) continue;
				if ( state == Diner.Falling && now < diner.PieceIs[i].y + Notices( h, i, skill ) ) continue;
				var lies = new Vector2( lying.x, lying.y );
				float far = length( lies - at ), homeward = length( lies - home );
				bool mine = homeward < Mine;
				if ( kind != need && mine ) continue;
				float reach = max( far / Party.WalkSpeed, state == Diner.Falling ? max( diner.PieceIs[i].z - now, 0f ) : 0f ), haul = homeward / (Party.WalkSpeed * Diner.DragPace);
				float contest = 0f, watched = 0f;
				for ( int j = 0; j < party.Players; j++ )
				{
					if ( j == k || party.State[j] != Party.Alive || diner.Holds[j] != 0 ) continue;
					var them = Flat( party.At[j] );
					if ( diner.Height[j] == kind && party.Stunned[j] <= 0f && length( them - lies ) < far - 0.4f ) contest += 1f;
					if ( length( Diner.Plate( j ) - lies ) < Mine && length( them - lies ) < 4.5f ) watched = 1f;
				}
				float value = 0f;
				if ( kind == need ) value = 10f - reach - 0.6f * haul - contest * (1.6f - nerve) - watched * (1.8f - 1.5f * thief);
				else
				{
					float keen = open > 0 ? hoard : max( hoard, 0.65f );
					value = (kind - need <= 2 ? (5.5f - 1.5f * (kind - need)) * keen : -9f) - reach - 0.5f * haul - contest * 0.5f - watched * 2f;
					if ( mark >= 0 && kind == lead ) value = max( value, 7f * grief * (0.3f + 0.7f * mischief) - reach );
					if ( Random.Float( Random.Hash( h + 60u + (uint)i, epoch ) ) < (1f - skill) * 0.04f ) value += 6f;
				}
				value += Random.Float( Random.Hash( h + (uint)i, epoch ) ) * 2f * (1f - able) + (i == old && was == Fetch ? 1f : 0f);
				if ( value > best ) { best = value; mode = Fetch; piece = i; seat = -1; }
			}
			for ( int j = 0; j < party.Players && !TestCalm; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive || j == shunned ) continue;
				var them = Flat( party.At[j] ); var plate = Diner.Plate( j );
				float gap = length( them - at ), chase = 1.4f * gap / Party.WalkSpeed, fuss = Random.Float( r + 30u + (uint)j ) * 1.5f * (1f - able);
				int carries = diner.Holds[j] - 1, tops = diner.Height[j];
				if ( carries >= 0 && party.Stunned[j] <= 0.1f && gap < 11f )
				{
					int q = carries / Copies;
					float value = -9f;
					if ( q == need ) value = 3f + 6f * brawl + (open == 0 ? 2f : 0f) - chase;
					if ( j == mark && q == lead ) value = max( value, 10f * grief * (0.6f + 0.4f * mischief) - chase );
					if ( brawl > 0.7f ) value = max( value, 3.5f - chase * 1.5f );
					value += (j == target && was == Bash ? 1f : 0f) + fuss;
					if ( value > best ) { best = value; mode = Bash; seat = j; piece = -1; }
				}
				if ( carries < 0 && j == mark && gap < 6f && party.Stunned[j] <= 0f )
				{
					float value = 4.5f * grief * brawl - chase * 1.5f + fuss;
					if ( value > best ) { best = value; mode = Bash; seat = j; piece = -1; }
				}
				if ( tops > 0 )
				{
					float walk = max( length( plate - at ) - Stands, 0f ) / Party.WalkSpeed, progress = (int)diner.Pry[k].x == j + 1 ? diner.Pry[k].y : 0f;
					bool minds = carries < 0 && party.Stunned[j] <= 0f && length( them - plate ) < 5f;
					float others = 0f;
					for ( int m = 0; m < party.Players; m++ ) if ( m != k && m != j && (int)diner.Pry[m].x == j + 1 ) others += 1f;
					float value = -9f;
					if ( tops - 1 == need ) value = 10f - walk - Diner.PrySeconds * (1f - progress) - 0.6f * length( plate - home ) / (Party.WalkSpeed * Diner.DragPace) + 3f * thief - 2.5f * (1f - thief) + (open == 0 ? 2.5f : 0f);
					if ( j == mark ) value = max( value, 9f * grief * (0.55f + 0.45f * mischief) - walk - (need == Layers - 1 && open > 0 ? 4f : 0f) );
					value += others + (progress > 0f ? 1.5f + 4f * progress : 0f) + fuss + (minds ? -(3.5f - 2.5f * nerve) * (0.4f + 0.6f * able) : min( length( them - plate ) / Party.WalkSpeed, 1.5f ) * 2f * able);
					if ( value > best ) { best = value; mode = Prise; seat = j; piece = -1; }
				}
			}
			if ( !TestCalm && need > 0 )
			{
				if ( alarmed )
				{
					float value = 12f + 2f * need - length( Flat( party.At[max( pryer, 0 )] ) - at ) / Party.WalkSpeed;
					if ( value > best ) { best = value; mode = Guard; seat = pryer; piece = -1; }
				}
				else if ( lurker >= 0 && lurker != shunned && need >= 2 && homeFar < 7f )
				{
					float value = 1f + 0.5f * need + 4f * brawl - 1.5f * length( Flat( party.At[max( lurker, 0 )] ) - at ) / Party.WalkSpeed;
					if ( value > best ) { best = value; mode = Guard; seat = lurker; piece = -1; }
				}
			}
		}

		if ( mode == Prise )
		{
			var plate = Diner.Plate( max( seat, 0 ) );
			var stood = new Vector2( Goal[k].x, Goal[k].y );
			bool keeps = was == Prise && target == seat && length( stood - plate ) < Diner.PryReach - 0.2f && diner.Near( stood, Diner.GrabReach + 0.2f ) < 0;
			spot = stood;
			if ( !keeps )
			{
				var from = Unit( at - plate );
				bool found = false;
				spot = plate + from * Stands;
				for ( int n = 0; n < 5; n++ )
				{
					var tried = plate + Turned( from, n == 0 ? 0f : n == 1 ? 0.8f : n == 2 ? -0.8f : n == 3 ? 1.6f : -1.6f ) * Stands;
					if ( !found && diner.Near( tried, Diner.GrabReach + 0.2f ) < 0 ) { found = true; spot = tried; }
				}
			}
		}

		bool changed = mode != was || seat != target || piece != old;
		if ( changed )
		{
			hand.w = now;
			if ( mode != Guard && Random.Float( r + 8u ) < (1f - skill) * 0.12f ) hand.z = now + 0.2f + 0.4f * Random.Float( r + 10u );
		}
		else
		{
			float spent = now - hand.w;
			if ( mode == Fetch )
			{
				var lying = diner.Piece[max( piece, 0 )];
				bool fallen = (int)lying.w == Diner.Loose;
				bool smothered = fallen && length( new Vector2( lying.x, lying.y ) - at ) < 0.5f && diner.Near( at, Diner.GrabReach ) != piece && spent > 0.8f;
				if ( smothered || (fallen && spent > 3f + 4f * able + Diner.FallSeconds) )
				{
					shy = new Vector4( piece + 1, now + 3f, shy.z, shy.w ); took.z += 1f;
					mode = Idle; piece = -1; hand.w = now;
				}
			}
			else if ( (mode == Bash || (mode == Guard && seat != pryer)) && spent > 2f + 2.5f * brawl )
			{
				shy = new Vector4( shy.x, shy.y, seat + 1, now + 3f ); took.z += 1f;
				mode = Idle; seat = -1; hand.w = now;
			}
			else if ( mode == Prise && spent > 9f )
			{
				shy = new Vector4( shy.x, shy.y, seat + 1, now + 4f ); took.z += 1f;
				mode = Idle; seat = -1; hand.w = now;
			}
		}

		if ( mode == Fetch || mode == Carry || mode == Stash ) tally.x += 1f;
		else if ( mode == Prise || mode == Ditch ) tally.y += 1f;
		else if ( mode == Guard || mode == Bash ) tally.z += 1f;
		else tally.w += 1f;
		Thoughts[k]++;
		Mind[k] = new Vector4( piece, now + wait, mode, seat );
		Goal[k] = new Vector4( spot.x, spot.y, 0f, 0f );
		Hand[k] = new Vector4( Hand[k].x, hand.y, hand.z, hand.w );
		Shy[k] = shy; Took[k] = took; Tally[k] = tally;
	}

	[Kernel( Threads = Party.Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id )
	{
		var party = Scene.First<Party>(); var diner = Scene.First<Diner>();
		int k = (int)id;
		if ( !party.IsValid() || !diner.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		Decide( party, diner, k, party.Clock );
	}

	/// <summary>A seat's wish this frame (x, z, 1 = the action held): to the layer it is after and its hand on it once it is the nearest; home with it, or round the plate to the stash; to its place by the plate it pries; straight at whoever it is after, and a dash when that reaches and its hand is free for one.</summary>
	Vector3 Walk( Party party, Diner diner, int k )
	{
		float now = party.Clock;
		var at = Flat( party.At[k] ); var home = Diner.Plate( k );
		var mind = Mind[k]; var hand = Hand[k]; var feet = Feet[k];
		uint h = Seed( k, party.Luck );
		float able = (SkillOf( h ) - 0.35f) / 0.65f;
		int mode = (int)mind.z, piece = (int)mind.x, seat = (int)mind.w, held = diner.Holds[k] - 1;
		var to = new Vector2( Goal[k].x, Goal[k].y );
		float act = 0f, slack = 0.4f;
		bool rethink = false, hunts = false;
		if ( mode == Fetch )
		{
			if ( held >= 0 ) { act = 1f; rethink = true; }
			else if ( piece < 0 || piece >= Pieces ) rethink = true;
			else
			{
				var lying = diner.Piece[piece];
				int state = (int)lying.w;
				if ( state != Diner.Loose && state != Diner.Falling ) rethink = true;
				else
				{
					to = new Vector2( lying.x, lying.y ); slack = 0.15f;
					if ( state == Diner.Falling && !Blind( h, piece, able ) ) to += Unit( at - to ) * Clear;
					if ( state == Diner.Loose && diner.Near( at, Diner.GrabReach ) == piece ) act = 1f;
				}
			}
		}
		else if ( mode == Carry )
		{
			to = home; slack = 0.15f;
			if ( held < 0 ) rethink = true;
			else
			{
				act = 1f;
				if ( length( home - at ) > 0.5f ) Came[k] = 0f;
				else if ( Came[k] <= 0f ) Came[k] = now;
				else if ( now - Came[k] > 0.9f ) Came[k] = 0f;
				else if ( now - Came[k] > 0.6f ) act = 0f;
			}
		}
		else if ( mode == Stash )
		{
			if ( held < 0 ) rethink = true;
			else { to = StashWay( at, k ); slack = 0.15f; act = length( StashAt( k ) - at ) < 0.6f ? 0f : 1f; }
		}
		else if ( mode == Ditch )
		{
			if ( held < 0 ) rethink = true;
			else act = now < hand.y ? 1f : 0f;
		}
		else if ( mode == Prise )
		{
			if ( held >= 0 ) { act = 1f; rethink = true; }
			else if ( seat < 0 || seat >= Max || diner.Height[seat] <= 0 ) rethink = true;
			else { slack = 0.2f; if ( diner.Beside( k, at ) == seat && ((int)diner.Pry[k].x == seat + 1 || diner.Near( at, Diner.GrabReach ) < 0) ) act = 1f; }
		}
		else if ( mode == Guard || mode == Bash )
		{
			if ( seat < 0 || seat >= Max || party.State[seat] != Party.Alive ) rethink = true;
			else
			{
				var them = Flat( party.At[seat] );
				float gap = length( them - at );
				to = them + Flat( party.Go[seat] ) * (min( gap / Party.DashSpeed, 0.3f ) * able);
				slack = 0f; hunts = true;
				bool free = held < 0 && diner.Near( at, Diner.GrabReach ) < 0 && diner.Beside( k, at ) < 0;
				bool ready = now - party.ActedAt[k] >= Party.DashCooldown && party.Stunned[k] <= 0f && now > hand.x + 0.3f;
				float reach = Lunge + (1f - able) * 2f * Random.Float( Random.Hash( h + 21u, (uint)(int)(now * 0.7f) ) );
				if ( free && ready && gap > 1f && gap < reach && now >= hand.z )
				{
					var wild = Turned( to - at, (Random.Float( Random.Hash( h + 22u, (uint)party.Frames ) ) - 0.5f) * 0.5f * (1f - able) );
					Aim[k] = new Vector4( at.x + wild.x, at.y + wild.y, now + 0.25f, 0f );
					Hand[k] = new Vector4( now + 0.1f, hand.y, hand.z, hand.w );
					Hit[k] = new Vector4( seat + 1, now, mode == Guard ? 1f : 0f, Hit[k].w );
					More[k] = new Vector4( More[k].x + 1f, More[k].y, More[k].z, More[k].w );
				}
			}
		}
		else if ( held >= 0 ) rethink = true;
		if ( rethink ) Mind[k] = new Vector4( mind.x, min( mind.y, now + 0.05f ), mind.z, mind.w );
		if ( now < Aim[k].z ) { to = new Vector2( Aim[k].x, Aim[k].y ); slack = 0f; }

		var off = to - at;
		float span = length( off );
		var want = span > slack + 0.05f ? off * (min( span / 0.6f, 1f ) / span) : Vector2.Zero;
		if ( now < hand.z ) want = Vector2.Zero;
		var along = Unit( off );
		var right = new Vector2( along.y, -along.x );
		float berth = held >= 0 ? 3f : 2f;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive || (hunts && j == seat) ) continue;
			var over = Flat( party.At[j] ) - at;
			float room = length( over );
			if ( room >= berth || room >= span || dot( over, along ) <= 0f ) continue;
			want += right * ((dot( over, right ) > 0f ? -1f : 1f) * (1f - room / berth) * (held >= 0 && diner.Holds[j] == 0 ? 1.3f : 0.8f) * length( want ));
		}
		for ( int i = 0; i < Pieces; i++ )
		{
			var falls = diner.Piece[i];
			var under = at - new Vector2( falls.x, falls.y );
			if ( (int)falls.w != Diner.Falling || diner.PieceIs[i].z - now > 0.7f || length( under ) > Clear - 0.1f || Blind( h, i, able ) ) continue;
			want = Unit( under );
		}
		float push = length( want );
		if ( push > 1f ) want /= push;

		bool moved = length( at - new Vector2( feet.x, feet.y ) ) > 0.25f;
		if ( moved || push < 0.3f || party.Stunned[k] > 0f ) Feet[k] = new Vector4( moved ? at.x : feet.x, moved ? at.y : feet.y, now, feet.w );
		else if ( now - feet.z > 0.5f )
		{
			var round = diner.Kept( at + right * (Random.Float( Random.Hash( (uint)(k + 3), (uint)party.Frames ) ) < 0.5f ? 1.6f : -1.6f) + along * 0.4f, k );
			Feet[k] = new Vector4( at.x, at.y, now, feet.w + 1f );
			Aim[k] = new Vector4( round.x, round.y, now + 0.35f, 0f );
			Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + 0.05f ), Mind[k].z, Mind[k].w );
		}
		return new Vector3( want.x, want.y, act );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var diner = Scene.First<Diner>();
		bool here = party.IsValid() && diner.IsValid() && party.Started && party.Floor == Party.Diner && diner.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing ? Party.Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true;
			for ( int k = 0; k < Party.Max; k++ )
			{
				uint h = Seed( k, party.Luck );
				Mind[k] = new Vector4( -1f, now + 0.2f + 0.05f * k + 0.5f * Random.Float( h + 2u ), Idle, -1f );
				Hand[k] = Vector4.Zero; Aim[k] = Vector4.Zero; Shy[k] = Vector4.Zero; Hit[k] = Vector4.Zero; Came[k] = 0f; Dizzy[k] = 0f; Thoughts[k] = 0;
				Goal[k] = new Vector4( party.At[k].x, party.At[k].z, 0f, 0f ); Feet[k] = new Vector4( party.At[k].x, party.At[k].z, now, 0f );
				Was[k] = new Vector4( diner.Height[k], diner.Holds[k], 0f, 0f );
				Traits[k] = new Vector4( SkillOf( h ), NerveOf( h ), TemperOf( k, party.Luck ), 0f );
				Deeds[k] = Vector4.Zero; More[k] = Vector4.Zero; Took[k] = Vector4.Zero; Tally[k] = Vector4.Zero;
			}
		}
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( !playing || party.State[k] != Party.Alive ) continue;
			var was = Was[k];
			int tall = diner.Height[k], holds = diner.Holds[k], prying = (int)diner.Pry[k].x;
			float stun = party.Stunned[k];
			if ( tall > (int)was.x ) Deeds[k] = new Vector4( Deeds[k].x + tall - (int)was.x, Deeds[k].y, Deeds[k].z, Deeds[k].w );
			if ( tall < (int)was.x ) More[k] = new Vector4( More[k].x, More[k].y, More[k].z, More[k].w + 1f );
			if ( holds != 0 && (int)was.y == 0 ) Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y + 1f, Deeds[k].z, Deeds[k].w + ((int)was.z != 0 && was.w > 0.6f ? 1f : 0f) );
			if ( prying != 0 && (int)was.z == 0 ) Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y, Deeds[k].z + 1f, Deeds[k].w );
			if ( stun > 0f && Dizzy[k] <= 0f )
			{
				Took[k] = new Vector4( Took[k].x + 1f, Took[k].y + ((int)was.y != 0 ? 1f : 0f), Took[k].z, Took[k].w );
				if ( (int)Mind[k].z == Prise ) Shy[k] = new Vector4( Shy[k].x, Shy[k].y, Mind[k].w + 1f, now + 2f + 4f * Traits[k].x );
				Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + stun + 0.05f ), Mind[k].z, Mind[k].w );
			}
			int victim = (int)Hit[k].x - 1;
			if ( victim >= 0 )
			{
				bool landed = party.Stunned[victim] > 0.2f && length( Flat( party.At[victim] ) - Flat( party.At[k] ) ) < 3.5f;
				if ( landed )
				{
					uint r = Random.Hash( (uint)(party.Frames + k), 23u );
					More[k] = new Vector4( More[k].x, More[k].y + 1f, More[k].z + Hit[k].z, More[k].w );
					Hit[k] = new Vector4( 0f, Hit[k].y, 0f, Random.Float( r ) < 0.3f ? now + 1.2f : Hit[k].w );
					Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + 0.1f ), Mind[k].z, Mind[k].w );
				}
				else if ( now - Hit[k].y > 0.6f ) Hit[k] = new Vector4( 0f, Hit[k].y, 0f, Hit[k].w );
			}
		}
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			Was[k] = new Vector4( diner.Height[k], diner.Holds[k], diner.Pry[k].x, diner.Pry[k].y );
			Dizzy[k] = party.Stunned[k];
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); continue; }
			var want = Walk( party, diner, k );
			bool taunts = now < Hit[k].w && now > Hit[k].w - 0.9f && diner.Holds[k] == 0;
			party.Will( k, new Vector4( want.x, want.y, now < Hand[k].x || want.z > 0.5f ? 1f : 0f, taunts ? 1f : 0f ) );
		}
	}
}
