using static Sandbox.Gpu.Glsl;

/// <summary>
/// Two people sat together, talking between themselves (the figures placed by hand with Persons A and B; their heads
/// are HeadA and HeadB), by a script of tools/voice-story.mjs (COUPLES; Set says which: SyntyLines.Duo*).
///
/// First what they have to say to each other, once, from beginning to end (the script's opening: a run of turns with
/// its pauses; a pause that is a beat is told through Beat and BeatAt, for whatever is to happen then). After it, now
/// and then (every Idle seconds or so), one of their short exchanges, each once a round in an order drawn afresh,
/// never the last of one round first in the next.
///
/// It is theirs: somebody who comes within Close of them and looks at them (how straight: Stare), or is within Upon
/// whichever way they look, is looked at by both, the talk stops where it is, and they are told so (the script's
/// minding, in turn, less often the longer they stay). Gone again, one of them picks it up and they go on where they
/// were. While they talk they look at each other (RagdollSkin); Annoyed, at the walker, crossly.
/// </summary>
[Title( "Synty couple" ), Category( "Synty" ), Icon( "forum" ), Order( 30 )]
public sealed class SyntyCouple : GpuComponent
{
	[Property] public int Set { get; set; } = 0;
	[Property] public int A { get; set; } = 5;
	[Property] public int B { get; set; } = 6;
	[Property] public Vector3 HeadA { get; set; }
	[Property] public Vector3 HeadB { get; set; }
	[Property] public int Slot { get; set; } = 48;
	[Property] public DataTexture MouthTrack { get; set; } = "ragdoll/voice-mouth.bin";
	[Property] public Vector2 Idle { get; set; } = new Vector2( 9f, 20f );
	[Property] public float Close { get; set; } = 1.9f;
	[Property] public float Upon { get; set; } = 1.05f;
	[Property] public float Stare { get; set; } = 0.82f;
	[Property] public float Carries { get; set; } = 16f;

	/// <summary>0 between exchanges, 1 an exchange, 2 telling somebody off, 3 picking it up again, 4 the opening.</summary>
	[Local] public int State;
	[Local] public int Talking;
	[Local] public int Annoyed;
	[Local] public int Opened;
	[Local] public int Turn;
	[Local] public int Turns;
	[Local] public int First;
	[Local] public int Which;
	[Local] public int Had;
	[Local] public int Last = -1;
	[Local] public int Minded;
	[Local] public int Resumed;
	[Local] public int TurnDue;
	[Local] public int ReadyAt;
	[Local] public int MindAt;
	[Local] public int GoneAt;
	[Local] public int Was;
	/// <summary>The opening's last beat reached (0: none yet) and the tick it began.</summary>
	[Local] public int Beat;
	[Local] public int BeatAt;
	[Local] public uint RandomState;
	[Local] public Vector4 Lips;
	/// <summary>Who is speaking: -1 nobody, 0 A, 1 B.</summary>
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

	/// <summary>Says a line of the set (its place in the set's lines): who has it, the pause and the beat after it are the script's.</summary>
	void Say( int at, int tick, float dt )
	{
		int s = SyntyLines.DuoFirst[Set] + at, flat = SyntyLines.DuoBase[Set] + at;
		int line = SyntyLines.StoryFirst + s;
		float seconds = SyntyLines.Seconds[line];
		Speaker = SyntyLines.DuoSpeaker[flat];
		Sound.PlayVoice( Slot, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( Speaker == 0 ? HeadA : HeadB ) ), SyntyEar.Heard( Speaker == 0 ? HeadA : HeadB ), 1f, SyntyEar.Carries / Isl.Inch );
		Speaking = line;
		SpokenAt = tick;
		SubtitleText = SyntyLines.StoryText + s;
		SubtitleUntil = tick + (int)((seconds + 0.4f) / dt);
		TurnDue = tick + (int)((seconds + 0.5f + SyntyLines.DuoPause[flat]) / dt);
		if ( SyntyLines.DuoBeat[flat] > 0 ) { Beat = SyntyLines.DuoBeat[flat]; BeatAt = tick + (int)(seconds / dt); }
	}

	[Local] public int Hushed;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (somebody of this has been knocked down or shot: nothing more is said or done here)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() && (gone.Gone( A ) || gone.Gone( B )) )
		{
			if ( Hushed == 0 ) { Hushed = 1; SubtitleUntil = 0; Sound.Stop( Slot, 0.1f ); Speaker = -1; }
			return;
		}
		if ( tick < SubtitleUntil ) SyntyEar.Follow( Slot, Speaker == 1 ? HeadB : HeadA );
		if ( Begun == 0 ) { Begun = 1; Speaking = -1; Speaker = -1; Last = -1; RandomState = (uint)(A * 7919 + B * 104729 + 3); ReadyAt = tick + (int)(6f / dt); }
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

		int opening = SyntyLines.DuoOpening[Set], talks = SyntyLines.DuoTalks[Set], from = SyntyLines.DuoFromBase[Set];
		int talkLines = SyntyLines.DuoFrom[from + talks];
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var middle = (HeadA + HeadB) * 0.5f;
		float far = length( new Vector3( eye.x - middle.x, 0f, eye.z - middle.z ) );
		var ahead = PlanetSpace.DirectionToLocal( eye, Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ) ).Normal;
		bool level = abs( eye.y - middle.y ) < 1.6f;
		bool listening = level && (far < Upon || (far < Close && dot( ahead, (middle - eye).Normal ) > Stare));

		// somebody listening: the talk stops where it is, and they are told
		if ( listening )
		{
			if ( Annoyed == 0 )
			{
				Annoyed = 1;
				// (a line broken off is said again when they go on)
				if ( Speaking >= 0 ) { Sound.Stop( Slot, 0.12f ); Speaking = -1; Speaker = -1; if ( State == 4 || State == 1 ) Turn = max( Turn - 1, 0 ); }
				Was = State == 4 || State == 1 ? State : 0;
				State = 2; Minded = 0;
				MindAt = tick + (int)(0.9f / dt);
			}
			GoneAt = tick;
			if ( Speaking < 0 && tick >= MindAt && Minded < SyntyLines.DuoMind[Set] )
			{
				Say( opening + talkLines + Minded, tick, dt );
				MindAt = TurnDue + (int)((3f + 3f * (float)Minded) / dt);
				Minded++;
			}
			Talking = 0;
			return;
		}
		if ( Annoyed != 0 )
		{
			// gone: a moment, then one of them picks it up
			if ( tick - GoneAt < (int)(2.5f / dt) || Speaking >= 0 ) return;
			Annoyed = 0;
			State = 3; Talking = 1;
			Say( opening + talkLines + SyntyLines.DuoMind[Set] + Resumed % max( SyntyLines.DuoResume[Set], 1 ), tick, dt );
			Resumed++;
			return;
		}
		if ( State == 3 )
		{
			if ( Speaking >= 0 || tick < TurnDue ) return;
			// on with what was broken off, or the wait for the next
			State = Was; Talking = Was != 0 ? 1 : 0;
			TurnDue = tick + (int)(0.6f / dt);
			ReadyAt = tick + (int)(4f / dt);
			return;
		}
		if ( State == 4 || State == 1 )
		{
			if ( Speaking >= 0 || tick < TurnDue ) return;
			if ( Turn >= Turns )
			{
				if ( State == 4 ) Opened = 1;
				State = 0; Talking = 0;
				ReadyAt = tick + (int)((Idle.x + (Idle.y - Idle.x) * (float)Random( 100 ) * 0.01f) / dt);
				return;
			}
			Say( First + Turn, tick, dt );
			Turn++;
			return;
		}
		if ( tick < ReadyAt ) return;
		if ( Opened == 0 )
		{
			Opened = opening > 0 ? 0 : 1;
			if ( opening > 0 ) { State = 4; Talking = 1; Turn = 0; Turns = opening; First = 0; TurnDue = tick; return; }
		}
		if ( talks <= 0 ) return;
		int all = (1 << talks) - 1;
		if ( (Had & all) == all ) Had = 0;
		RandomState ^= (uint)tick * 747796405u;
		int pick = Random( talks );
		for ( int k = 0; k < talks; k++ )
		{
			int i = (pick + k) % talks;
			if ( (Had & (1 << i)) != 0 || (i == Last && Had == 0) ) continue;
			Which = i;
			break;
		}
		Had |= 1 << Which;
		Last = Which;
		State = 1; Talking = 1; Turn = 0; TurnDue = tick;
		Turns = SyntyLines.DuoFrom[from + Which + 1] - SyntyLines.DuoFrom[from + Which];
		First = opening + SyntyLines.DuoFrom[from + Which];
	}
}
