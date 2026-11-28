using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the pitch sounds like, heard from Soccer's ledgers and never written into its rules. Every event of the ring
/// is a sound: a kick's crack, a push's thump, the ball's bounce on the turf and its bang off the boards (which of
/// the two is told by how near the pitch's edge it was), the clang of a post, the thud of a new ball, each louder
/// the harder it was; a ball over a line is the net's swish and then the stands: their roar for a goal whoever plays
/// scored, their groan for one against them or one they put in their own net, and a short far cheer for every other
/// goal on the floor, so the scores are heard changing. The referee's whistle starts the round and blows it out a
/// second before its clock does. Whoever plays hears their own whole and dry and a rival's in the world, raised for how far off the camera
/// stands and still lower. One voice goes round: the stands, which swell with every goal and while a ball is near
/// any goal.
/// </summary>
[Title( "Soccer Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 31 )]
public sealed class SoccerSound : GpuComponent
{
	public const int CrowdVoice = 7;
	/// <summary>Metres from the camera within which a sound in the world is whole (Sfx.Carries), metres from whoever plays within which a bounce is loud, how long before the round's clock runs out the final whistle blows, metres from a goal within which a ball stirs the stands, and what share of a goal's stir is left a second later.</summary>
	public const float Whole = Sfx.Carries * 0.05f * Isl.Inch, Hears = 10f, BlowsAhead = 1f, Stirs = 6f, Calms = 0.55f;
	/// <summary>The rehearsal: seconds before its first sound, how many places a pass has, and the places at which the stands are stirred by a ball near a goal, by a goal, and left alone again.</summary>
	public const float TestLead = 2f;
	public const int TestPass = 18, TestNear = 36, TestRoar = 40, TestBare = 44;

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off): a ball's landing, a push, a kick, a soft and a hard bounce, a soft and a hard bang off the boards, a post, a goal scored, a goal let in, an own goal, the kick-off whistle, first as whoever plays; then as rivals, where the goals are a rival's on a rival and a rival's own and the whistle is the final one; then the stands with a ball near a goal and after a goal.</summary>
	[Property] public float TestEvery { get; set; }
	/// <summary>For pictures: with TestEvery, none of the sounds, only what lies under them: the track and the stands.</summary>
	[Property] public bool TestBed { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Cue;         // the rehearsal's place + 1
	[Local] public float Away;      // what a rival's sound is raised by, for how far off the camera stands
	[Local] public bool Kicking;    // the round was being played a frame ago
	[Local] public bool Blown;      // the final whistle has gone
	[Local] public float Stir;      // how much a goal has the stands up, dying away
	[Local] public float Tense;     // how near a goal a ball is, 0..1, smoothed
	[Local] public float Crowd;     // how much of the stands is up

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	static bool Plays( Party party, int k ) => k >= 0 && k < party.Players && party.Bot[k] == 0;
	Vector3 World( Party party, Vector2 at, float up ) => new Vector3( at.x, party.Ground + up, at.y );
	/// <summary>How near whoever plays stands to a spot, 0..1.</summary>
	static float Near( Party party, Vector2 at )
	{
		float near = 0f;
		for ( int k = 0; k < party.Players; k++ )
			if ( party.Bot[k] == 0 && party.State[k] == Party.Alive ) near = max( near, 1f - length( Flat( party.At[k] ) - at ) / Hears );
		return clamp( near, 0f, 1f );
	}
	/// <summary>A sound of seat k's: whole and dry for whoever plays (`mine`), in the world and lower for a rival (`theirs`, 0: not at all), as loud however far off the camera stands.</summary>
	void Says( Party party, int k, int sound, Vector2 at, float mine, float theirs, float pitch )
	{
		if ( Plays( party, k ) ) Sfx.Flat( sound, mine, pitch );
		else if ( theirs > 0f ) Sfx.At( sound, World( party, at, 1f ), theirs * Away, pitch );
	}
	/// <summary>A sound of the ball's own, nobody's: in the world, louder the nearer whoever plays stands.</summary>
	void Rings( Party party, int sound, Vector2 at, float volume, float pitch )
	{
		Sfx.At( sound, World( party, at, 0.5f ), volume * mix( 0.55f, 1f, Near( party, at ) ) * Away, pitch );
	}

	void Heard( Party party, int what, int seat, int other, float hard, Vector2 at, float now )
	{
		float vary = Vary( seat + 3, now );
		bool mine = Plays( party, seat ), theirs = Plays( party, other );
		if ( what == Soccer.Kicked )
		{
			float full = clamp( hard / Soccer.KickSpeed, 0.3f, 1f );
			Says( party, seat, Sounds.SoccerKick, at, full, full, (mine ? 1f : 0.92f + 0.03f * seat) + 0.05f * vary );
		}
		else if ( what == Soccer.Touched ) Says( party, seat, Sounds.SoccerTap, at, 0.45f, 0.3f, (mine ? 1f : 0.92f + 0.03f * seat) + 0.06f * vary );
		else if ( what == Soccer.Bounced )
		{
			bool boards = Soccer.Inside( at ) < Soccer.BallRadius + 0.2f;
			float firm = clamp( (hard - (boards ? Soccer.Knock : Soccer.Thud)) / 14f, 0f, 1f );
			Rings( party, boards ? Sounds.SoccerBoards : Sounds.SoccerBounce, at, boards ? 0.35f + 0.65f * firm : 1f + 1.3f * sqrt( firm ), 1.12f - 0.22f * firm + 0.04f * vary );
		}
		else if ( what == Soccer.Post )
		{
			float firm = clamp( (hard - Soccer.Clang) / 14f, 0f, 1f );
			if ( theirs ) Sfx.Flat( Sounds.SoccerPost, 0.7f + 0.5f * firm, 1.05f - 0.1f * firm + 0.03f * vary );
			else Rings( party, Sounds.SoccerPost, at, 0.8f + 0.7f * firm, 1.05f - 0.1f * firm + 0.03f * vary );
		}
		else if ( what == Soccer.Landed )
		{
			Rings( party, Sounds.SoccerBounce, at, 2f, 0.75f );
			Rings( party, Sounds.Thud, at, 1.2f, 0.9f );
		}
		else if ( what == Soccer.Goal || what == Soccer.OwnGoal )
		{
			float firm = clamp( hard / Soccer.KickSpeed, 0.3f, 1f );
			if ( mine || theirs ) Sfx.Flat( Sounds.SoccerNet, 0.4f + 0.5f * firm, 1.1f - 0.15f * firm );
			else Rings( party, Sounds.SoccerNet, at, 0.5f + 0.5f * firm, 1.1f - 0.15f * firm );
			if ( what == Soccer.OwnGoal )
			{
				Sfx.Flat( Sounds.SoccerGroan, theirs ? 0.9f : 0.3f, theirs ? 0.94f : 1.04f );
				Stir = max( Stir, theirs ? 0.7f : 0.4f );
			}
			else if ( mine )
			{
				Sfx.Flat( Sounds.SoccerRoar, 0.9f, 1f );
				Stir = 1f;
			}
			else if ( theirs )
			{
				Sfx.Flat( Sounds.SoccerGroan, 0.9f, 1f );
				Stir = max( Stir, 0.6f );
			}
			else
			{
				Sfx.Flat( Sounds.SoccerRoar, 0.22f, 1.06f + 0.02f * max( seat, 0 ) );
				Stir = max( Stir, 0.45f );
			}
		}
	}

	void Rehearse( Party party, float now )
	{
		int cue = (int)floor( (party.Since - TestLead) / max( TestEvery, 0.1f ) );
		if ( party.Since < TestLead || cue == Cue - 1 ) return;
		Cue = cue + 1;
		int pass = cue / TestPass, c = cue % TestPass;
		if ( pass > 1 || TestBed ) return;
		int me = 0, bot = 1;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else bot = k; }
		int next = (bot + 1) % party.Players == me ? (bot + 2) % party.Players : (bot + 1) % party.Players;
		int seat = pass == 0 ? me : bot, other = pass == 0 ? bot : next;
		var at = pass == 0 ? Flat( party.At[me] ) : Soccer.GoalAt( bot ) * 0.8f;
		var edge = pass == 0 ? Soccer.GoalAt( me ) : Soccer.GoalAt( bot );
		if ( c == 1 ) Heard( party, Soccer.Landed, -1, -1, 26f, at, now );
		else if ( c == 2 ) Heard( party, Soccer.Touched, seat, -1, 0f, at, now );
		else if ( c == 3 ) Heard( party, Soccer.Kicked, seat, -1, Soccer.KickSpeed, at, now );
		else if ( c == 4 ) Heard( party, Soccer.Bounced, -1, -1, 7f, at * 0.5f, now );
		else if ( c == 5 ) Heard( party, Soccer.Bounced, -1, -1, 18f, at * 0.5f, now );
		else if ( c == 6 ) Heard( party, Soccer.Bounced, -1, -1, 5f, edge, now );
		else if ( c == 7 ) Heard( party, Soccer.Bounced, -1, -1, 17f, edge, now );
		else if ( c == 8 ) Heard( party, Soccer.Post, -1, pass == 0 ? me : bot, 12f, edge, now );
		else if ( c == 9 ) Heard( party, Soccer.Goal, seat, other, 14f, Soccer.GoalAt( other ), now );
		else if ( c == 11 && pass == 0 ) Heard( party, Soccer.Goal, bot, me, 14f, Soccer.GoalAt( me ), now );
		else if ( c == 13 ) Heard( party, Soccer.OwnGoal, seat, seat, 8f, Soccer.GoalAt( seat ), now );
		else if ( c == 15 ) Sfx.Flat( pass == 0 ? Sounds.SoccerWhistle : Sounds.SoccerFinal, 0.6f, 1f );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var soccer = Scene.First<Soccer>();
		if ( !party.IsValid() || !party.Started || !soccer.IsValid() || party.Floor != Party.Soccer ) { Kicking = false; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		var camera = Scene.First<PartyCamera>();
		Away = camera.IsValid() ? clamp( camera.Distance / Whole, 1f, 6f ) : 3f;
		bool testing = TestEvery > 0f, live = party.Phase == Party.Play && !soccer.Ended;
		float tense = 0f;
		if ( testing )
		{
			Rehearse( party, now );
			float place = (party.Since - TestLead) / max( TestEvery, 0.1f );
			if ( place >= TestNear && place < TestRoar ) tense = 1f;
			if ( place >= TestRoar && place < TestRoar + 0.1f ) Stir = 1f;
		}
		else
		{
			if ( live && !Kicking ) { Blown = false; Sfx.Flat( Sounds.SoccerWhistle, 0.6f, 1f ); }
			if ( live && !Blown && party.RoundSeconds - soccer.Elapsed <= BlowsAhead ) { Blown = true; Sfx.Flat( Sounds.SoccerFinal, 0.6f, 1f ); }
			int next = soccer.EventNext;
			if ( soccer.Round != Round || next < Handled ) { Round = soccer.Round; Handled = 0; }
			int from = max( Handled, next - Soccer.Events );
			for ( int e = 0; e < Soccer.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = soccer.Event[n % Soccer.Events]; var its = soccer.EventIs[n % Soccer.Events];
				Heard( party, (int)was.w, (int)its.x, (int)its.z, its.w, new Vector2( was.x, was.y ), now );
			}
			Handled = next;
			for ( int i = 0; i < Soccer.Balls; i++ )
			{
				int state = (int)soccer.Ball[i].w;
				var lies = new Vector2( soccer.Ball[i].x, soccer.Ball[i].y );
				if ( state != Soccer.Live || !live ) continue;
				for ( int k = 0; k < party.Players; k++ ) tense = max( tense, 1f - length( Soccer.GoalAt( k ) - lies ) / Stirs );
			}
		}
		Kicking = live;
		var audio = Scene.First<Audio>();
		bool open = party.Phase == Party.Intro || party.Phase == Party.Play;
		float air = (audio.IsValid() ? audio.Air : 0.5f) * Profile.Gain( Profile.Ambience );
		Stir *= pow( Calms, dt );
		Tense = mix( Tense, clamp( tense, 0f, 1f ), 1f - exp( -(tense > Tense ? 6f : 2.5f) * dt ) );
		float up = open ? 0.7f + 0.6f * Tense + 1.2f * Stir : 0f;
		Crowd = mix( Crowd, up, 1f - exp( -(up > Crowd ? 8f : 2f) * dt ) );
		Vol.Loop2D( CrowdVoice, Sounds.SoccerCrowd, max( Crowd * air, 0.002f ), 1f + 0.05f * Tense + 0.08f * Stir );
	}
}
