using static Sandbox.Gpu.Glsl;

/// <summary>
/// What passes between somebody who walks about (SyntyStroll, person Guest) and somebody at a machine (SyntyGambler,
/// person Elder), from tools/voice-story.mjs (SyntyLines.Visit*, Report*, Banter*):
///
///   Once the guest's first small talk at the counter is over (SyntyChat has had an exchange) they walk over by the
///   baked ground (goal Way) to StandAt, turned to StandYaw, and the two talk. What is said depends on how the machine
///   has treated the one playing: the lines for somebody who has won since they sat down, or the lines for somebody
///   who has not (Won, taken as the talk begins). It ends with an errand; the small talk at the counter goes on from
///   there (SyntyChat waits for Done).
///
///   The small talk over, the guest comes back to StandAt and says how the errand went, and gets an answer. Only then
///   is it Over, and the guest sits down at the machine beside (SyntyGambler waits for Over).
///
///   Sat side by side they pass the time: a short exchange now and then (every Idle seconds or so), each of them once
///   in an order drawn afresh every round, never the last of one round first in the next.
///
/// While the two talk (Talking) they look at each other (RagdollSkin).
/// </summary>
[Title( "Synty visit" ), Category( "Synty" ), Icon( "record_voice_over" ), Order( 30 )]
public sealed class SyntyVisit : GpuComponent
{
	[Property] public int Guest { get; set; } = 1;
	[Property] public int Elder { get; set; } = 4;
	[Property] public Vector3 StandAt { get; set; }
	[Property] public float StandYaw { get; set; }
	[Property] public int Way { get; set; } = -1;
	[Property] public Vector3 ElderHead { get; set; }
	[Property] public int Slot { get; set; } = 44;
	[Property] public DataTexture MouthTrack { get; set; } = "ragdoll/voice-mouth.bin";
	/// <summary>Seconds after the small talk before the guest sets off, and between two exchanges at the machines (least, most).</summary>
	[Property] public float After { get; set; } = 6f;
	[Property] public Vector2 Idle { get; set; } = new Vector2( 22f, 40f );

	/// <summary>0 not yet, 1 on the way, 2 talking, 3 the guest on their errand, 4 on the way back, 5 the report,
	/// 6 side by side, 7 an exchange there.</summary>
	[Local] public int State;
	[Local] public int Going;
	[Local] public int Done;
	[Local] public int DoneAt;
	[Local] public int Over;
	[Local] public int Talking;
	[Local] public int Turn;
	[Local] public int Turns;
	[Local] public int First;
	[Local] public int Won;
	[Local] public int TurnDue;
	[Local] public int ReadyAt;
	[Local] public int SetOffAt;
	[Local] public int Had;
	[Local] public int Last = -1;
	[Local] public int Which;
	[Local] public uint RandomState;
	[Local] public Vector3 GuestHead;
	[Local] public Vector4 Lips;
	/// <summary>Who is speaking: -1 nobody, 0 the guest, 1 the one at the machine.</summary>
	[Local] public int Speaker = -1;
	[Local] public int Speaking = -1;
	[Local] public int SpokenAt;
	[Local] public int SubtitleText;
	[Local] public int SubtitleUntil;
	[Local] public int Begun;

	int Random( int count )
	{
		RandomState = RandomState * 1664525u + 1013904223u;
		return (int)((RandomState >> 8) % (uint)count);
	}

	[Local] public int Hushed;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (somebody of this has been knocked down or shot: nothing more is said or done here)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() && (gone.Gone( Guest ) || gone.Gone( Elder )) )
		{
			if ( Hushed == 0 ) { Hushed = 1; SubtitleUntil = 0; Sound.Stop( Slot, 0.1f ); Speaker = -1; }
			return;
		}
		if ( tick < SubtitleUntil ) SyntyEar.Follow( Slot, Speaker == 1 ? ElderHead : GuestHead );
		if ( Begun == 0 ) { Begun = 1; Speaking = -1; Speaker = -1; Last = -1; RandomState = (uint)(Guest * 7919 + Elder * 104729 + 1); }
		var at = StandAt;
		int mode = 0, stance = 0;
		foreach ( var legs in Scene.All<SyntyStroll>() ) if ( legs.Person == Guest && legs.Begun != 0 ) { at = legs.At; mode = legs.Mode; stance = legs.Stance; }
		GuestHead = at + new Vector3( 0f, stance < 0 ? 1.2f : 1.6f, 0f );
		if ( Speaking >= 0 )
		{
			float into = (float)(tick - SpokenAt) * dt;
			if ( into > SyntyLines.Seconds[Speaking] ) { Speaking = -1; Speaker = -1; }
			else
			{
				float t = into * SyntyLines.MouthRate;
				int k = (int)t;
				Lips = k < SyntyLines.MouthSamples - 1 ? MouthTrack.Load( k, Speaking ) + (MouthTrack.Load( k + 1, Speaking ) - MouthTrack.Load( k, Speaking )) * (t - (float)k) : new Vector4( 0f, 0f, 0f, 0f );
			}
		}
		if ( Speaking < 0 ) Lips = new Vector4( 0f, 0f, 0f, 0f );
		Talking = State == 2 || State == 5 || State == 7 ? 1 : 0;
		Over = State >= 6 ? 1 : 0;
		var chat = Scene.First<SyntyChat>();
		bool there = length( new Vector3( at.x - StandAt.x, 0f, at.z - StandAt.z ) ) < 0.35f && stance != SyntyActs.Walk;

		// the talks: a run of turns (First, Turns), one when the last has been heard out
		if ( Talking != 0 )
		{
			if ( Speaking >= 0 || tick < TurnDue ) return;
			if ( Turn >= Turns )
			{
				if ( State == 2 ) { State = 3; Done = 1; DoneAt = tick; Going = 0; }
				else if ( State == 5 ) { State = 6; Going = 0; ReadyAt = tick + (int)(Idle.x / dt); }
				else { State = 6; ReadyAt = tick + (int)((Idle.x + (Idle.y - Idle.x) * (float)Random( 100 ) * 0.01f) / dt); }
				return;
			}
			int s = First + Turn;
			int line = SyntyLines.StoryFirst + s;
			float seconds = SyntyLines.Seconds[line];
			Speaker = State == 2 ? SyntyLines.VisitSpeaker[Turn] : State == 5 ? SyntyLines.ReportSpeaker[Turn] : SyntyLines.BanterSpeaker[SyntyLines.BanterFrom[Which] + Turn];
			Sound.PlayVoice( Slot, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( Speaker == 0 ? GuestHead : ElderHead ) ), SyntyEar.Heard( Speaker == 0 ? GuestHead : ElderHead ), 1f, SyntyEar.Carries / Isl.Inch );
			Speaking = line;
			SpokenAt = tick;
			SubtitleText = SyntyLines.StoryText + s;
			SubtitleUntil = tick + (int)((seconds + 0.4f) / dt);
			TurnDue = tick + (int)((seconds + 0.45f) / dt);
			Turn++;
			return;
		}

		if ( State == 0 )
		{
			bool ready = (!chat.IsValid() || (chat.Stage >= 1 && chat.State == 0)) && mode < 2;
			if ( !ready ) { ReadyAt = 0; return; }
			if ( ReadyAt == 0 ) ReadyAt = tick + (int)(After / dt);
			if ( tick >= ReadyAt ) { State = 1; Going = 1; SetOffAt = tick; }
			return;
		}
		if ( State == 1 )
		{
			if ( there )
			{
				Won = 0;
				foreach ( var player in Scene.All<SyntyGambler>() ) if ( player.Person == Elder && player.Wins > 0 ) Won = 1;
				State = 2; Turn = 0; Turns = SyntyLines.VisitTurns; TurnDue = tick + (int)(0.7f / dt);
				First = SyntyLines.VisitFirst + (Won != 0 ? 0 : SyntyLines.VisitTurns);
			}
			else if ( tick - SetOffAt > (int)(90f / dt) ) { State = 3; Done = 1; DoneAt = tick; Going = 0; }
			return;
		}
		if ( State == 3 )
		{
			// the small talk at the counter over: back, to say how it went
			bool back = !chat.IsValid() || (chat.Stage >= SyntyLines.Chats && chat.State == 0);
			if ( back && mode != 2 && mode != 3 ) { State = 4; Going = 1; SetOffAt = tick; }
			return;
		}
		if ( State == 4 )
		{
			if ( there ) { State = 5; Turn = 0; Turns = SyntyLines.ReportTurns; First = SyntyLines.VisitFirst + 2 * SyntyLines.VisitTurns; TurnDue = tick + (int)(0.6f / dt); }
			else if ( tick - SetOffAt > (int)(90f / dt) ) { State = 6; Going = 0; ReadyAt = tick + (int)(Idle.x / dt); }
			return;
		}
		// side by side: now and then one of the exchanges, each once a round
		bool seated = false;
		foreach ( var player in Scene.All<SyntyGambler>() ) if ( player.Person == Guest && player.Phase == 2 && stance < 0 ) seated = true;
		if ( !seated ) { ReadyAt = max( ReadyAt, tick + (int)(6f / dt) ); return; }
		if ( tick < ReadyAt ) return;
		int all = (1 << SyntyLines.BanterCount) - 1;
		if ( (Had & all) == all ) Had = 0;
		RandomState ^= (uint)tick * 747796405u;
		int pick = Random( SyntyLines.BanterCount );
		for ( int k = 0; k < SyntyLines.BanterCount; k++ )
		{
			int i = (pick + k) % SyntyLines.BanterCount;
			if ( (Had & (1 << i)) != 0 || (i == Last && Had == 0) ) continue;
			Which = i;
			break;
		}
		Had |= 1 << Which;
		Last = Which;
		State = 7; Turn = 0; TurnDue = tick;
		Turns = SyntyLines.BanterFrom[Which + 1] - SyntyLines.BanterFrom[Which];
		First = SyntyLines.BanterFirst + SyntyLines.BanterFrom[Which];
	}
}
