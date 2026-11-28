using static Sandbox.Gpu.Glsl;

/// <summary>
/// Small talk between somebody who walks about (SyntyStroll, person Guest) and the host at their post (SyntyHost): a few
/// short exchanges to fill the room (SyntyLines.Chat*, from tools/voice-story.mjs), each shorter than the last and
/// longer in coming (Waits). When one is due and all is calm, the guest is asked over (Meet: their legs take them to
/// MeetAt and turn them to MeetYaw), and the turns are said one after another: the guest's here, in a voice slot of its
/// own; the host's by the host, asked through HostLine / HostSeq. Trouble (a weapon out, a shot, a theft) ends it where
/// it is, to be begun again later. While it lasts the two look at each other (RagdollSkin) and the host offers the
/// walker nothing (Busy).
/// </summary>
[Title( "Synty chat" ), Category( "Synty" ), Icon( "forum" ), Order( 30 )]
public sealed class SyntyChat : GpuComponent
{
	[Property] public int Guest { get; set; } = 1;
	[Property] public Vector3 MeetAt { get; set; }
	[Property] public float MeetYaw { get; set; }
	/// <summary>The baked way to MeetAt (SyntyGround's goal; -1: by SyntyNav's own ground, which reaches only so far).</summary>
	[Property] public int Way { get; set; } = -1;
	[Property] public int Slot { get; set; } = 45;
	[Property] public DataTexture MouthTrack { get; set; } = "ragdoll/voice-mouth.bin";
	/// <summary>Seconds before the first, the second and the third exchange, and how near the walker has to be for any.</summary>
	[Property] public Vector3 Waits { get; set; } = new Vector3( 25f, 75f, 160f );
	[Property] public float Near { get; set; } = 30f;

	/// <summary>0 waiting, 1 the guest on their way, 2 talking.</summary>
	[Local] public int State;
	[Local] public int Stage;
	[Local] public int Turn;
	[Local] public int Meet;
	[Local] public int Busy;
	[Local] public int NextAt;
	[Local] public int TurnDue;
	[Local] public int AskedAt;
	[Local] public int HostLine = -1;
	[Local] public int HostSeq;
	[Local] public Vector3 GuestHead;
	[Local] public Vector4 Lips;
	[Local] public int Speaking = -1;
	[Local] public int SpokenAt;
	[Local] public int SubtitleText;
	[Local] public int SubtitleUntil;
	[Local] public int Begun;

	[Local] public int Hushed;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (somebody of this has been knocked down or shot: nothing more is said or done here)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() && gone.Gone( Guest ) )
		{
			if ( Hushed == 0 ) { Hushed = 1; SubtitleUntil = 0; Sound.Stop( Slot, 0.1f ); }
			return;
		}
		if ( tick < SubtitleUntil ) SyntyEar.Follow( Slot, GuestHead );
		if ( Begun == 0 ) { Begun = 1; Speaking = -1; HostLine = -1; NextAt = tick + (int)(Waits.x / dt); }
		var host = Scene.First<SyntyHost>();
		if ( !host.IsValid() ) return;
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var guestAt = MeetAt;
		bool walking = false, steady = false;
		foreach ( var legs in Scene.All<SyntyStroll>() )
			if ( legs.Person == Guest ) { guestAt = legs.At; steady = legs.Mode < 2 || legs.Mode == 4 || legs.Mode == 7; walking = legs.Stance == SyntyActs.Walk; }
		GuestHead = guestAt + new Vector3( 0f, 1.6f, 0f );
		if ( Speaking >= 0 )
		{
			float into = (float)(tick - SpokenAt) * dt;
			if ( into > SyntyLines.Seconds[Speaking] ) Speaking = -1;
			else
			{
				float at = into * SyntyLines.MouthRate;
				int k = (int)at;
				Lips = k < SyntyLines.MouthSamples - 1 ? MouthTrack.Load( k, Speaking ) + (MouthTrack.Load( k + 1, Speaking ) - MouthTrack.Load( k, Speaking )) * (at - (float)k) : new Vector4( 0f, 0f, 0f, 0f );
			}
		}
		if ( Speaking < 0 ) Lips = new Vector4( 0f, 0f, 0f, 0f );

		bool calm = steady && host.Feared == 0 && host.Down == 0 && host.BellGone == 0 && host.ScreenGone == 0;
		if ( State != 0 && !calm )
		{
			// trouble: it ends where it is, and is begun again when things have settled
			if ( Speaking >= 0 ) { Sound.Stop( Slot, 0.08f ); Speaking = -1; }
			State = 0; Meet = 0; Busy = 0;
			NextAt = tick + (int)(25f / dt);
			return;
		}
		// a word elsewhere first (SyntyVisit): the next exchange waits for it, and follows soon after
		bool away = false;
		foreach ( var visit in Scene.All<SyntyVisit>() )
		{
			if ( visit.Guest != Guest || Stage < 1 ) continue;
			if ( visit.Done == 0 ) away = true;
			else if ( Stage == 1 ) NextAt = min( NextAt, visit.DoneAt + (int)(3f / dt) );
		}
		if ( State == 0 )
		{
			if ( Stage < SyntyLines.Chats && tick >= NextAt && calm && !away && length( eye - MeetAt ) < Near && host.Speaking < 0 )
			{
				State = 1; Meet = 1; AskedAt = tick;
				Turn = 0;
				for ( int n = 0; n < SyntyLines.ChatCount; n++ ) if ( SyntyLines.ChatOf[n] < Stage ) Turn = n + 1;
			}
			return;
		}
		if ( State == 1 )
		{
			var off = new Vector3( guestAt.x - MeetAt.x, 0f, guestAt.z - MeetAt.z );
			if ( length( off ) < 0.7f && !walking ) { State = 2; Busy = 1; TurnDue = tick + (int)(0.6f / dt); }
			else if ( tick - AskedAt > (int)(30f / dt) ) { State = 0; Meet = 0; NextAt = tick + (int)(20f / dt); }
			return;
		}
		// talking: a turn when the last has been heard out
		if ( Speaking >= 0 || host.Speaking >= 0 || tick < TurnDue ) return;
		if ( Turn >= SyntyLines.ChatCount || SyntyLines.ChatOf[Turn] != Stage )
		{
			State = 0; Meet = 0; Busy = 0;
			Stage++;
			NextAt = tick + (int)((Stage == 1 ? Waits.y : Waits.z) / dt);
			return;
		}
		int s = SyntyLines.ChatFirst + Turn;
		int line = SyntyLines.StoryFirst + s;
		float seconds = SyntyLines.Seconds[line];
		if ( SyntyLines.ChatSpeaker[Turn] == 0 )
		{
			Sound.PlayVoice( Slot, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( GuestHead ) ), SyntyEar.Heard( GuestHead ), 1f, SyntyEar.Carries / Isl.Inch );
			Speaking = line;
			SpokenAt = tick;
			SubtitleText = SyntyLines.StoryText + s;
			SubtitleUntil = tick + (int)((seconds + 0.4f) / dt);
		}
		else { HostLine = s; HostSeq++; }
		TurnDue = tick + (int)((seconds + 0.45f) / dt);
		Turn++;
	}
}
