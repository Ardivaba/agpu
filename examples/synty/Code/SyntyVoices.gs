using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the people of the town say (the ragdolls of Ragdoll / RagdollBrain), spoken where they stand. Each has one of
/// SyntyLines' voices and says a line when something happens to it, the most pressing first:
///   it is shot: by where (a leg, the groin, the body, an arm or a hand);
///   somebody died near it (a man or a woman: the lines say him or her); a shot was fired near it; it lies wounded (it pleads, again and again);
///   the walker aims at it; the walker comes close for the first time (a greeting);
///   things went quiet after a fright (relief); and now and then, with the walker near, small talk, which somebody
///   standing by answers (and may be answered in turn).
/// A hit cuts in on whatever the person was saying; everything else waits for it to finish and for a pause that
/// depends on what was said. Lips is the speaker's mouth this tick, from the line's track (ragdoll/voice-mouth.bin, the
/// letters of the line at their times), and Mood what the last line was said in: RagdollFigure shapes the face by them. People do not speak as one: calm lines are said one at a time, one greeting is the whole group's, a shout at gunfire or at a death comes a moment later, a
/// different moment for each, no two lines start within StartGap of each other, and no more than Together speak at
/// once (a hit is always heard). The dead are silent, and the dying plead only Pleas times. The line being said nearest the walker is the subtitle (SyntyHud), and Speaking /
/// SpokenAt tell SyntyFace whose mouth moves.
///
/// The story (Story; tools/voice-story.mjs, SyntyLines): the first SyntyLines.Cast people know each other, each has a
/// voice of their own and somebody they are close to. While nothing happens they talk, a turn after a turn (Phase 0).
/// The first shot, or one of them hurt, ends the talk for good (Phase 1): each cries out in their own words, and from
/// then on what they say follows what has become of them and of the one they are close to: the other hurt, the other
/// dead, both hurt and speaking to each other, one left calling for the other. When it has been quiet for a while
/// (Phase 2) those still standing say so. Their hurts and pleas are their own lines too.
/// </summary>
[Title( "Synty voices" ), Category( "Synty" ), Icon( "record_voice_over" ), Order( 26 )]
public sealed class SyntyVoices : GpuComponent
{
	public const int Greet = 0, Chatter = 1, Aimed = 2, Gunfire = 3, Leg = 4, Groin = 5, Torso = 6, Arm = 7, Plead = 8, Witness = 9, Relief = 10, Bumped = 11, Reply = 12, WitnessHer = 13;
	const int People = 128;
	public const int Calm = 0, Friendly = 1, Afraid = 2, Hurt = 3, Angry = 4, Sad = 5;

	/// <summary>The first of the voice slots the people speak in (project.json sgpu.events.voices covers them), and how many.</summary>
	[Property] public DataTexture MouthTrack { get; set; } = "ragdoll/voice-mouth.bin";
	[Property] public int Slot { get; set; } = 32;
	[Property] public int Slots { get; set; } = 12;
	/// <summary>How far a voice carries (metres) and how near the walker has to be for small talk and a greeting.</summary>
	[Property] public float Carries { get; set; } = 38f;
	[Property] public float TalkNear { get; set; } = 9f;
	[Property] public float GreetNear { get; set; } = 4.5f;
	/// <summary>How far a shot and a death are noticed (metres).</summary>
	[Property] public float Hears { get; set; } = 28f;
	[Property] public float Sees { get; set; } = 18f;
	[Property] public bool Subtitles { get; set; } = true;
	/// <summary>How many speak at once, the seconds between two lines starting, and how often the dying plead.</summary>
	[Property] public int Together { get; set; } = 2;
	[Property] public float StartGap { get; set; } = 0.7f;
	[Property] public int Pleas { get; set; } = 2;
	/// <summary>The bodies the people cycle through (RagdollFigure.Body; 0: one voice after another) and which of them
	/// are women (bit b for body b): a person speaks in a voice of its own kind.</summary>
	[Property] public int Bodies { get; set; } = 0;
	[Property] public int FeminineBodies { get; set; } = 0;
	/// <summary>The first people are the story's cast (they need the bodies: Bodies above).</summary>
	[Property] public bool Story { get; set; } = true;
	/// <summary>Seconds without a shot or a hit before the cast takes it to be over.</summary>
	[Property] public float Lull { get; set; } = 14f;
	/// <summary>How near somebody has to stand to answer small talk (metres) and how many answers follow one remark.</summary>
	[Property] public float AnswerNear { get; set; } = 8f;
	[Property] public int Answers { get; set; } = 2;

	[Local, Size( 128 )] public int[] QuietUntil;
	[Local, Size( 128 )] public int[] Greeted;
	[Local, Size( 128 )] public int[] Frightened;
	[Local, Size( 128 )] public int[] WasState;
	/// <summary>A reaction on its way: the situation + 1 (0: none) and the tick it is due.</summary>
	[Local, Size( 128 )] public int[] Due;
	[Local, Size( 128 )] public int[] DueAt;
	[Local, Size( 128 )] public int[] Pleaded;
	[Local] public int LastStart = -100000;
	[Local] public int Talking;
	/// <summary>Who is speaking (the last to start; -1: nobody) and who spoke before them: people look at the one
	/// speaking, and the one speaking at the one before (RagdollSkin).</summary>
	[Local] public int Speaker = -1;
	[Local] public int Before = -1;
	/// <summary>Whom the one speaking speaks to: a person, -1 whoever spoke before, -2 the walker.</summary>
	[Local] public int Toward = -1;
	/// <summary>What each person is seen doing (SyntyActs; RagdollSkin plays them): the stance they stand in, and what they
	/// do once (-1: nothing) from GestureTime (Time.Now) on.</summary>
	[Local, Size( 128 )] public int[] Stance;
	[Local, Size( 128 )] public int[] Gesture;
	[Local, Size( 128 )] public float[] GestureTime;
	/// <summary>
	/// Where each of the cast is going while the shooting lasts (SyntyNav carries them there, RagdollSkin shows a run):
	/// Plan 0 nothing yet, 1 running from the walker, 2 going to the one they are close to, 3 arrived and staying.
	/// Moving is 1 while they are on their way to Goal, 2 while they run from the walker.
	/// </summary>
	[Local, Size( 8 )] public int[] Plan;
	[Local, Size( 8 )] public int[] PlanAt;
	[Local, Size( 8 )] public int[] Sent;
	[Local, Size( 8 )] public Vector3[] Goal;
	[Local, Size( 128 )] public int[] Moving;
	/// <summary>How far somebody runs from the walker (metres) and how near they come to the one they go to.</summary>
	[Property] public float FleeFar { get; set; } = 9f;
	[Property] public float JoinNear { get; set; } = 1.1f;
	/// <summary>The story: 0 the talk, 1 the shooting, 2 after it; the talk's next turn and the tick it is due.</summary>
	[Local] public int Phase;
	[Local] public int CastNow;
	[Local] public int CalmAt;
	[Local] public int CalmDue;
	[Local] public int CalmBegun;
	[Local] public int Harm;
	[Local] public int GreetWaiting;
	[Local] public int LastHit = -100000;
	[Local] public int DeathWho = -1;
	/// <summary>Per cast member: what they know of their other (0 well, 1 hurt, 2 dead), what they have said of it (bits),
	/// the tick they were hurt, the tick their grief is due.</summary>
	[Local, Size( 8 )] public int[] Known;
	[Local, Size( 8 )] public int[] SaidOf;
	[Local, Size( 8 )] public int[] HurtAt;
	[Local, Size( 8 )] public int[] GriefAt;
	const int StoryCode = 1000;
	/// <summary>Small talk waiting for an answer: who spoke (-1: nobody), where, the tick the answer is due, answers so far.</summary>
	[Local] public int AnswerTo = -1;
	[Local] public Vector3 AnswerAt;
	[Local] public int AnswerDue;
	[Local] public int Answered;
	[Local] public Vector3 GreetAt;
	[Local] public int GreetTick = -100000;
	/// <summary>The line a person is saying (-1: none) and the tick it began: SyntyFace moves the mouth by them.</summary>
	[Local, Size( 128 )] public int[] Speaking;
	[Local, Size( 128 )] public int[] SpokenAt;
	/// <summary>Each person's mouth this tick, 0..1 each: how open, how round, how wide, how pressed shut.</summary>
	[Local, Size( 128 )] public Vector4[] Lips;
	/// <summary>What each person's last line was said in (Calm .. Sad) and the tick it began.</summary>
	[Local, Size( 128 )] public int[] Mood;
	[Local, Size( 128 )] public int[] MoodAt;
	/// <summary>Whose line sounds in each voice slot: people share the slots (person % Slots), and only whoever holds one is followed in it.</summary>
	[Local, Size( 32 )] public int[] Holds;
	[Local] public int Started;
	[Local] public int SeenShot;
	[Local] public int SeenHit;
	[Local] public int LastShot = -100000;
	[Local] public int DeathTick = -100000;
	[Local] public Vector3 DeathAt;
	[Local] public int DeathHer;
	/// <summary>The subtitle: the text (its row of ragdoll/voice-text.bin), the tick it ends, how far its speaker was.</summary>
	[Local] public int SubtitleText;
	[Local] public int SubtitleUntil;
	[Local] public float SubtitleFar;
	/// <summary>Where whoever says the line that is read is (their head: SyntySubtitles reads only what is near and in sight).</summary>
	[Local] public Vector3 SubtitleAt;

	static uint Dice( int person, int tick ) => (uint)(person * 7919 + tick * 104729) * 2654435761u >> 8;

	static int Own( int person, int k ) => StoryCode + SyntyLines.OwnFirst + person * SyntyLines.OwnCount + k;
	static int Pair( int person, int kind ) => StoryCode + SyntyLines.PairFirst + person * SyntyLines.PairCount + kind;
	static float StorySeconds( int code ) => SyntyLines.Seconds[SyntyLines.StoryFirst + code - StoryCode];

	int VoiceOf( int person )
	{
		if ( person < CastNow ) return SyntyLines.CastVoice[person];
		if ( Bodies <= 0 ) return person % SyntyLines.Voices;
		int feminine = (FeminineBodies >> (person % Bodies)) & 1;
		int kind = 0;
		for ( int v = 0; v < SyntyLines.Voices; v++ ) if ( ((SyntyLines.Feminine >> v) & 1) == feminine ) kind++;
		if ( kind == 0 ) return person % SyntyLines.Voices;
		int pick = (person + person / Bodies) % kind;
		for ( int v = 0; v < SyntyLines.Voices; v++ )
		{
			if ( ((SyntyLines.Feminine >> v) & 1) != feminine ) continue;
			if ( pick == 0 ) return v;
			pick--;
		}
		return 0;
	}

	void Say( int person, int situation, Vector3 at, float far, int tick, float dt )
	{
		int voice = VoiceOf( person );
		int variant = (int)((Dice( person, tick ) + (uint)person) % (uint)SyntyLines.Variants);
		int text = situation * SyntyLines.Variants + variant;
		int line = voice * SyntyLines.PerVoice + text;
		float seconds = SyntyLines.Seconds[line];
		float pitch = 0.96f + 0.08f * (float)(Dice( person, 3 ) & 255u) / 255f;
		Sound.PlayVoice( Slot + person % Slots, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( at ) ), SyntyEar.Gaze( at ), pitch, Carries / Isl.Inch );
		Holds[person % Slots] = person;
		float pause = situation == Chatter ? 16f + (float)(Dice( person, tick + 1 ) % 14u)
			: situation == Plead ? 4f + (float)(Dice( person, tick + 1 ) % 5u)
			: situation == Greet ? 9f : situation == Reply ? 10f : situation == Aimed ? 5f : 3f;
		QuietUntil[person] = tick + (int)((seconds + pause) / dt);
		LastStart = tick;
		Talking++;
		if ( situation == Plead ) Pleaded[person]++;
		if ( situation == Greet ) { GreetAt = at; GreetTick = tick; Gesture[person] = SyntyActs.Wave; GestureTime[person] = Time.Now + 0.1f; }
		if ( situation != Chatter && situation != Reply ) AnswerTo = -1;
		if ( Speaker >= 0 && Speaker != person ) Before = Speaker;
		Speaker = person;
		Toward = situation == Chatter || situation == Reply ? -1 : -2;
		Speaking[person] = line;
		Mood[person] = situation == Greet || situation == Chatter || situation == Reply ? Friendly
			: situation == Aimed || situation == Gunfire || situation == Witness || situation == WitnessHer ? Afraid
			: situation == Plead ? Sad : situation == Bumped ? Angry : situation == Relief ? Calm : Hurt;
		MoodAt[person] = tick;
		SpokenAt[person] = tick;
		if ( situation == Aimed || situation == Gunfire || situation == Witness || situation == WitnessHer ) Frightened[person] = tick;
		if ( situation == Relief ) Frightened[person] = 0;
		if ( Subtitles && (tick >= SubtitleUntil || far <= SubtitleFar + 1f) )
		{
			SubtitleText = text;
			SubtitleUntil = tick + (int)((seconds + 0.4f) / dt);
			SubtitleFar = far;
			SubtitleAt = at;
		}
	}

	/// <summary>A story line, by the one whose line it is.</summary>
	void SayStory( int person, int code, Vector3 at, float far, int tick, float dt )
	{
		int s = code - StoryCode;
		int line = SyntyLines.StoryFirst + s;
		float seconds = SyntyLines.Seconds[line];
		Sound.PlayVoice( Slot + person % Slots, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( at ) ), SyntyEar.Gaze( at ), 1f, Carries / Isl.Inch );
		Holds[person % Slots] = person;
		int own = (s - SyntyLines.OwnFirst) % SyntyLines.OwnCount, pair = (s - SyntyLines.PairFirst) % SyntyLines.PairCount;
		bool talk = s < SyntyLines.CalmCount, mine = !talk && s < SyntyLines.PairFirst;
		QuietUntil[person] = tick + (int)((seconds + (mine && own >= 3 && own <= 4 ? 5f : 1.2f)) / dt);
		LastStart = tick;
		Talking++;
		AnswerTo = -1;
		if ( Speaker >= 0 && Speaker != person ) Before = Speaker;
		Speaker = person;
		Toward = talk ? SyntyLines.CalmToward[s] : !mine || own <= 2 ? SyntyLines.Partner[person] : -2;
		Speaking[person] = line;
		SpokenAt[person] = tick;
		Mood[person] = talk ? Friendly
			: mine ? (own <= 4 ? Afraid : own >= 7 && own <= 9 ? Hurt : Sad)
			: pair <= 1 || pair == 6 ? Afraid : pair == 5 || pair == 7 || pair == 8 ? Hurt : Sad;
		MoodAt[person] = tick;
		if ( !talk ) Frightened[person] = tick;
		int act = talk ? SyntyLines.CalmAct[s]
			: mine ? (own <= 2 ? ((person & 1) == 0 ? SyntyActs.ScaredLeft : SyntyActs.ScaredRight) : own <= 4 ? SyntyActs.CalmDown : -1)
			: pair == 2 || pair == 3 ? SyntyActs.Crying : -1;
		if ( act >= 0 ) { Gesture[person] = act; GestureTime[person] = Time.Now + 0.15f; }
		if ( !talk && Stance[person] != SyntyActs.Run && Stance[person] != SyntyActs.Crouch ) Stance[person] = !mine && pair == 4 ? SyntyActs.Slumped : SyntyActs.Stand;
		if ( Subtitles && (tick >= SubtitleUntil || far <= SubtitleFar + 1f || !talk) )
		{
			SubtitleText = SyntyLines.StoryText + s;
			SubtitleUntil = tick + (int)((seconds + 0.4f) / dt);
			SubtitleFar = talk ? far : 0f;
			SubtitleAt = at;
		}
	}

	Vector4 Track( int line, float seconds )
	{
		float at = seconds * SyntyLines.MouthRate;
		int k = (int)at;
		if ( k < 0 || k >= SyntyLines.MouthSamples - 1 ) return new Vector4( 0f, 0f, 0f, 0f );
		var a = MouthTrack.Load( k, line );
		var b = MouthTrack.Load( k + 1, line );
		return a + (b - a) * (at - (float)k);
	}

	protected override void OnFixedUpdate()
	{
		var solver = Scene.First<Ragdoll>();
		var brain = Scene.First<RagdollBrain>();
		var play = Scene.First<RagdollPlay>();
		if ( !solver.IsValid() || !brain.IsValid() ) return;
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		if ( Started == 0 )
		{
			Started = 1;
			AnswerTo = -1;
			for ( int i = 0; i < People; i++ ) { Gesture[i] = -1; Stance[i] = i < SyntyLines.Cast ? SyntyLines.CastStance[i] : SyntyActs.Stand; }
			for ( int i = 0; i < People; i++ ) { Speaking[i] = -1; QuietUntil[i] = tick + (int)((2f + (float)(Dice( i, 1 ) % 9u)) / dt); }
		}
		// (where the people are placed by hand a ragdoll is one of them, who has a voice of their own: none of the cast's lines)
		if ( play.IsValid() && !play.Toys ) return;
		var gun = Scene.First<SyntyGun>();
		var walker = Scene.First<FlatWalker>();
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		bool armed = gun.IsValid() && gun.Weapon >= 0;
		bool shot = gun.IsValid() && gun.LoudSeq != SeenShot;
		if ( gun.IsValid() ) SeenShot = gun.LoudSeq;
		if ( shot ) LastShot = tick;
		int struck = -1, where = -1, how = 0;
		if ( play.IsValid() && play.HitSeq != SeenHit ) { SeenHit = play.HitSeq; struck = play.HitRagdoll; where = play.HitPart; how = play.HitKind; }
		int aimedAt = play.IsValid() && armed && gun.Aim > 0.5f ? play.ShowRagdoll : -1;
		bool afoot = walker.IsValid() && walker.Mounted == 0;
		bool died = tick - DeathTick < 3;
		if ( tick >= SubtitleUntil ) SubtitleFar = 1e9f;

		int count = Math.Min( solver.Count, People );
		if ( Speaker >= 0 && (Speaker >= count || Speaking[Speaker] < 0) ) { Before = Speaker; Speaker = -1; }
		int talking = 0;
		for ( int r = 0; r < count; r++ ) if ( Speaking[r] >= 0 ) talking++;
		Talking = talking;
		int gap = (int)(StartGap / dt);
		if ( AnswerTo >= 0 && tick - AnswerDue > (int)(2f / dt) ) AnswerTo = -1;

		// the story: what the cast is in the middle of
		int cast = Story && Bodies > 0 ? Math.Min( SyntyLines.Cast, count ) : 0;
		CastNow = cast;

		if ( struck >= 0 ) LastHit = tick;
		bool burst = false, over = false;
		int turn = -1, turnLine = 0;
		if ( cast > 0 )
		{
			if ( CalmBegun == 0 ) { CalmBegun = 1; CalmDue = tick + (int)(3f / dt); }
			if ( Phase == 0 && (shot || struck >= 0 || Harm != 0) ) { Phase = 1; burst = true; }
			else if ( Phase == 1 && tick - LastShot > (int)(Lull / dt) && tick - LastHit > (int)(Lull / dt) ) { Phase = 2; over = true; }
			else if ( Phase == 2 && (shot || struck >= 0) ) Phase = 1;
			if ( Phase == 0 )
			{
				if ( aimedAt >= 0 && aimedAt < cast ) CalmDue = Math.Max( CalmDue, tick + (int)(4f / dt) );
				if ( Talking == 0 && tick >= CalmDue && GreetWaiting == 0 && tick - LastStart >= gap )
				{
					int who = SyntyLines.CalmSpeaker[CalmAt];
					bool there = who < cast && solver.Alive[who] != 0 && (int)brain.HealthState[who].z == RagdollBrain.HpStanding;
					if ( there ) { turn = who; turnLine = CalmAt; }
					float pause = SyntyLines.CalmBreak[CalmAt] != 0 ? 2.8f : 0.25f + 0.005f * (float)(Dice( who, tick ) % 110u);
					CalmDue = there ? tick + (int)((SyntyLines.Seconds[SyntyLines.StoryFirst + CalmAt] + pause) / dt) : tick + 1;
					CalmAt++;
					if ( CalmAt >= SyntyLines.CalmCount ) { CalmAt = 0; CalmDue += (int)(30f / dt); }
				}
			}
		}
		int harm = 0, waiting = 0;
		for ( int r = 0; r < count; r++ )
		{
			Lips[r] = Speaking[r] >= 0 ? Track( Speaking[r], (float)(tick - SpokenAt[r]) * dt ) : new Vector4( 0f, 0f, 0f, 0f );
			if ( solver.Alive[r] == 0 ) { if ( Speaking[r] >= 0 ) Sound.Stop( Slot + r % Slots, 0.1f ); Speaking[r] = -1; continue; }
			var at = solver.PartPosition[r * Ragdoll.Parts + 12].xyz;
			float far = (at - eye).Length;
			if ( Speaking[r] >= 0 && Holds[r % Slots] == r ) SyntyEar.FollowBy( Slot + r % Slots, at, Carries );
			int state = (int)brain.HealthState[r].z;
			if ( Speaking[r] >= 0 && (float)(tick - SpokenAt[r]) * dt > SyntyLines.Seconds[Speaking[r]] )
			{
				int said = Speaking[r] >= SyntyLines.StoryFirst ? -1 : Speaking[r] % SyntyLines.PerVoice / SyntyLines.Variants;
				int turned = Speaking[r] - SyntyLines.StoryFirst;
				if ( turned >= 0 && turned < SyntyLines.CalmCount && Phase == 0 )
				{
					int heard = SyntyLines.CalmToward[turned];
					if ( heard >= 0 && heard < count && Dice( r, tick ) % 100u < 45u && Time.Now - GestureTime[heard] > 4f ) { Gesture[heard] = SyntyActs.NodSmall; GestureTime[heard] = Time.Now; }
				}
				Speaking[r] = -1;
				if ( said == Chatter || (said == Reply && Answered < Answers) )
				{
					if ( said == Chatter ) Answered = 0;
					AnswerTo = r; AnswerAt = at;
					AnswerDue = tick + (int)((0.35f + 0.004f * (float)(Dice( r, tick ) % 150u)) / dt);
				}
			}
			if ( state >= RagdollBrain.HpDeadState )
			{
				if ( r < cast ) harm = 1;
				if ( WasState[r] < RagdollBrain.HpDeadState ) { DeathTick = tick; DeathAt = at; DeathWho = r; DeathHer = Bodies > 0 ? (FeminineBodies >> (r % Bodies)) & 1 : 0; }
				if ( Speaking[r] >= 0 ) { Sound.Stop( Slot + r % Slots, 0.1f ); Speaking[r] = -1; }
				Due[r] = 0;
				WasState[r] = state;
				continue;
			}
			WasState[r] = state;
			if ( Greeted[r] == 0 && tick - GreetTick < 4 && (at - GreetAt).Length < 12f ) Greeted[r] = 1;
			if ( far > Carries ) continue;
			bool free = tick >= QuietUntil[r];
			bool room = Talking < Together && tick - LastStart >= gap;
			uint dice = Dice( r, tick );
			bool hurt = state >= RagdollBrain.HpInjured;
			if ( r < cast && hurt ) { harm = 1; if ( HurtAt[r] == 0 ) HurtAt[r] = tick; }
			if ( r == struck )
			{
				int zone = how == 1 ? Bumped : where == 0 ? Groin : where >= 1 && where <= 6 ? Leg : where >= 13 ? Arm : Torso;
				Due[r] = 0;
				if ( r < cast && how == 0 ) SayStory( r, Own( r, zone == Leg ? 7 : zone == Arm ? 9 : 8 ), at, far, tick, dt );
				else Say( r, zone, at, far, tick, dt );
				if ( r < cast && Phase == 0 ) CalmDue = Math.Max( CalmDue, tick + (int)(4f / dt) );
				continue;
			}
			if ( r < cast )
			{
				if ( r == turn && !hurt && Speaking[r] < 0 ) { SayStory( r, StoryCode + turnLine, at, far, tick, dt ); continue; }
				if ( Phase == 0 && afoot && far < GreetNear && Greeted[r] == 0 && !hurt ) waiting = 1;
				// the shooting starts: the talk stops in the middle of a word and everyone cries out, each a moment apart
				if ( burst )
				{
					if ( Speaking[r] >= 0 ) { Sound.Stop( Slot + r % Slots, 0.08f ); Speaking[r] = -1; }
					Stance[r] = SyntyActs.Stand;
					PlanAt[r] = tick + (int)((0.7f + 0.35f * (float)((r * 5 + (int)(dice % 2u)) % 6)) / dt);
					if ( !hurt ) { Due[r] = Own( r, (int)(dice % 3u) ) + 1; DueAt[r] = tick + (int)((0.15f + 0.5f * (float)((r * 5 + (int)(dice % 2u)) % 6)) / dt); }
					Frightened[r] = tick;
				}
				if ( over && !hurt && Due[r] == 0 ) { Due[r] = Own( r, 5 + (int)(dice % 2u) ) + 1; DueAt[r] = tick + (int)((1f + 2.3f * (float)((r * 5) % 6)) / dt); }
				// Where they go. Hurt, they go nowhere. The other hurt or dead: to them, and down by them. Else what is
				// in them: away from the walker and down out of sight, to the other's side, or nowhere at all.
				if ( Phase != 0 && PlanAt[r] != 0 && tick >= PlanAt[r] )
				{
					int mate = SyntyLines.Partner[r];
					bool there = mate < count && solver.Alive[mate] != 0;
					var mateAt = there ? solver.PartPosition[mate * Ragdoll.Parts].xyz : at;
					int mateState = there ? (int)brain.HealthState[mate].z : 0;
					bool mateDown = there && mateState >= RagdollBrain.HpInjured;
					var feet = solver.PartPosition[r * Ragdoll.Parts].xyz;
					int nerve = SyntyLines.CastNerve[r];
					if ( hurt )
					{
						Moving[r] = 0;
						Plan[r] = 3;
					}
					else
					{
						int want = mateDown ? 2 : Plan[r] != 0 ? Plan[r] : nerve == 0 ? 1 : nerve == 1 && there ? 2 : 3;
						if ( want == 2 && Plan[r] == 3 && !mateDown ) want = 3;
						if ( want == 2 && Plan[r] == 3 && mateDown && length( new Vector3( mateAt.x - feet.x, 0f, mateAt.z - feet.z ) ) < JoinNear + 0.9f ) want = 3;
						if ( want != Plan[r] && want != 3 )
						{
							if ( want == 1 )
							{
								var away = new Vector3( feet.x - eye.x, 0f, feet.z - eye.z );
								Goal[r] = feet + away.Normal * FleeFar;
							}
							Sent[r] = 0;
						}
						Plan[r] = want;
						if ( want == 2 ) Goal[r] = mateAt;
						var to = new Vector3( Goal[r].x - feet.x, 0f, Goal[r].z - feet.z );
						var nav = Scene.First<SyntyNav>();
						bool arrived = want == 3 || (want == 2 && length( to ) < JoinNear) || (want == 1 && ((nav.IsValid() && nav.Settled[r] != 0) || tick - PlanAt[r] > (int)(12f / dt)));
						if ( arrived )
						{
							Moving[r] = 0;
							// down by the one who is hurt, down out of sight after a run, on their feet beside the one they joined
							Stance[r] = mateDown || Plan[r] == 1 ? SyntyActs.Crouch : (Stance[r] == SyntyActs.Run ? SyntyActs.Stand : Stance[r]);
							Plan[r] = 3;
						}
						else
						{
							Moving[r] = want == 1 ? 2 : 1;
							Stance[r] = SyntyActs.Run;
						}
					}
				}
				// the one they are close to: what has become of them is said, once each
				int other = SyntyLines.Partner[r];
				if ( other < count && Phase != 0 )
				{
					int theirs = (int)brain.HealthState[other].z;
					int fate = solver.Alive[other] == 0 || theirs >= RagdollBrain.HpDeadState ? 2 : theirs >= RagdollBrain.HpInjured ? 1 : 0;
					float wait = 0.35f + 0.01f * (float)(dice % 60u);
					if ( fate > Known[r] )
					{
						Known[r] = fate;
						if ( fate == 2 ) { Due[r] = Pair( r, 2 + (int)(dice % 2u) ) + 1; GriefAt[r] = tick + (int)(10f / dt); }
						else if ( !hurt ) Due[r] = Pair( r, (int)(dice % 2u) ) + 1;
						else Due[r] = 0;
						DueAt[r] = tick + (int)(wait / dt);
					}
					else if ( Due[r] == 0 && Speaking[r] < 0 )
					{
						if ( hurt && fate == 1 && (SaidOf[r] & 8) == 0 && (SaidOf[other] & 8) == 0 && tick - HurtAt[r] > (int)(2.5f / dt) )
						{
							SaidOf[r] |= 8; SaidOf[other] |= 8;
							Due[r] = Pair( r, 7 ) + 1; DueAt[r] = tick;
							Due[other] = Pair( other, 8 ) + 1; DueAt[other] = tick + (int)((StorySeconds( Pair( r, 7 ) ) + 0.7f) / dt);
						}
						else if ( hurt && fate == 0 && (SaidOf[r] & 1) == 0 && tick - HurtAt[r] > (int)(3f / dt) )
						{
							SaidOf[r] |= 1;
							Due[r] = Pair( r, 5 ) + 1; DueAt[r] = tick;
							if ( Due[other] == 0 ) { Due[other] = Pair( other, 6 ) + 1; DueAt[other] = tick + (int)((StorySeconds( Pair( r, 5 ) ) + 0.7f) / dt); }
						}
						else if ( hurt && fate == 2 && (SaidOf[r] & 2) == 0 && GriefAt[r] != 0 && tick >= GriefAt[r] ) { SaidOf[r] |= 2; Due[r] = Pair( r, 9 ) + 1; DueAt[r] = tick; }
						else if ( !hurt && fate == 2 && (SaidOf[r] & 4) == 0 && GriefAt[r] != 0 && tick >= GriefAt[r] ) { SaidOf[r] |= 4; Due[r] = Pair( r, 4 ) + 1; DueAt[r] = tick; }
					}
				}
			}
			// a death or a shot near: a reaction is on its way, a little later for each
			if ( died && tick == DeathTick + 1 && (at - DeathAt).Length < Sees && dice % 100u < 55u && !(r < cast && DeathWho == SyntyLines.Partner[r]) && Due[r] == 0 ) { Due[r] = (DeathHer != 0 ? WitnessHer : Witness) + 1; DueAt[r] = tick + (int)((0.5f + 0.012f * (float)(dice % 160u)) / dt); }
			else if ( shot && r >= cast && Due[r] == 0 && far < Hears && state == RagdollBrain.HpStanding && dice % 100u < 30u ) { Due[r] = Gunfire + 1; DueAt[r] = tick + (int)((0.25f + 0.012f * (float)(dice % 150u)) / dt); }
			if ( Due[r] != 0 )
			{
				if ( tick < DueAt[r] ) continue;
				int say = Due[r] - 1;
				bool told = say >= StoryCode;
				if ( tick - DueAt[r] > (int)((told ? 8f : 1.5f) / dt) || (!told && state != RagdollBrain.HpStanding) ) Due[r] = 0;
				else if ( room && Speaking[r] < 0 && (told || free || tick - SpokenAt[r] > (int)(2f / dt)) )
				{
					Due[r] = 0;
					if ( told ) SayStory( r, say, at, far, tick, dt ); else Say( r, say, at, far, tick, dt );
				}
				continue;
			}
			if ( Talking != 0 || tick - LastStart < gap ) continue;
			if ( r < cast )
			{
				if ( hurt ) { if ( free && Pleaded[r] < Pleas && far < Sees ) { SayStory( r, Own( r, 10 + Pleaded[r] % 2 ), at, far, tick, dt ); Pleaded[r]++; } }
				else if ( r == aimedAt && far < Sees && free ) SayStory( r, Own( r, 3 + (int)(dice % 2u) ), at, far, tick, dt );
				else if ( Phase == 0 && afoot && far < GreetNear && Greeted[r] == 0 ) { Greeted[r] = 1; Say( r, Greet, at, far, tick, dt ); CalmDue = Math.Max( CalmDue, tick + (int)(3.5f / dt) ); }
				continue;
			}
			bool calm = state == RagdollBrain.HpStanding && Frightened[r] == 0;
			if ( AnswerTo >= 0 && AnswerTo != r && tick >= AnswerDue && calm && (at - AnswerAt).Length < AnswerNear )
			{
				AnswerTo = -1;
				Answered++;
				Say( r, Reply, at, far, tick, dt );
				continue;
			}
			if ( !free ) continue;
			if ( state >= RagdollBrain.HpInjured ) { if ( Pleaded[r] < Pleas ) Say( r, Plead, at, far, tick, dt ); }
			else if ( r == aimedAt && far < Sees ) Say( r, Aimed, at, far, tick, dt );
			else if ( Frightened[r] != 0 && tick - Frightened[r] > (int)(7f / dt) && tick - LastShot > (int)(7f / dt) ) Say( r, Relief, at, far, tick, dt );
			else if ( afoot && far < GreetNear && Greeted[r] == 0 && Frightened[r] == 0 ) { Greeted[r] = 1; Say( r, Greet, at, far, tick, dt ); }
			else if ( afoot && far < TalkNear && calm && AnswerTo < 0 && dice % 1000u < 3u ) Say( r, Chatter, at, far, tick, dt );
		}
		Harm = harm;
		GreetWaiting = waiting;
	}
}
