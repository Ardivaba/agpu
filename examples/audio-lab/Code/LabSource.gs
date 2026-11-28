/// <summary>
/// A lab sound source: plays one of the project's sounds from this GameObject, as a loop or as one-shots repeated
/// every <see cref="Interval"/> seconds (the harness reads each one-shot's response out of the capture by its time).
/// The sound list is project.json <c>sgpu.events.sounds</c>; the indices are in examples/audio-lab/README.md.
/// </summary>
[Title( "Lab Source" ), Category( "Audio Lab" ), Icon( "volume_up" )]
public sealed class LabSource : GpuComponent
{
	/// <summary>Index in the project's sound list (0 click, 1 sweep, 2 burst, 3 clap, 4 speech, 5 engine, 6 tone1k, 7 tone250).</summary>
	[Property] public int SoundIndex { get; set; } = 0;
	/// <summary>Voice slot (0 .. 15): one per source in a scene. -1: one-shots nobody owns (Sound.PlayAt): each as it began, none cut.</summary>
	[Property] public int Slot { get; set; } = 0;
	/// <summary>Loop the sound (engines, tones, speech beds) instead of repeating one-shots.</summary>
	[Property] public bool Looping { get; set; } = false;
	/// <summary>Seconds from the start of the scene to the first one-shot (or to the loop).</summary>
	[Property, Range( 0, 20 )] public float Delay { get; set; } = 0.5f;
	/// <summary>Seconds between one-shots.</summary>
	[Property, Range( 0.1f, 20 )] public float Interval { get; set; } = 2;
	/// <summary>How many one-shots (0 = for ever).</summary>
	[Property] public int Count { get; set; } = 0;
	[Property, Range( 0, 2 )] public float Volume { get; set; } = 1;
	/// <summary>Range in inches: full level within range / 20, gone at range (today's falloff; the acoustic simulation keeps the same contract).</summary>
	[Property] public float Range { get; set; } = 4000;
	/// <summary>Re-send where the source is every tick while a one-shot sounds (it moves, a door opens on it).</summary>
	[Property] public bool FollowSource { get; set; } = true;
	/// <summary>Seconds of silence before the source stops for good (0 = never): a clean tail for the harness.</summary>
	[Property] public float StopAfter { get; set; } = 0;

	/// <summary>The source's size in inches (Sound.SetSource; voice slots only).</summary>
	[Property, Range( 0, 200 )] public float Radius { get; set; } = 0;
	/// <summary>0 omni, 0.5 cardioid, 1 dipole, facing this GameObject's forward (Sound.Orient).</summary>
	[Property, Range( 0, 1 )] public float Directivity { get; set; } = 0;
	[Property, Range( 1, 15 )] public float Sharpness { get; set; } = 1;
	/// <summary>False: direct sound only, no reflections or reverb.</summary>
	[Property] public bool Simulate { get; set; } = true;
	[Property, Range( 0, 255 )] public int Priority { get; set; } = 0;

	[State] public float Age;
	[State] public int Played;

	protected override void OnStart()
	{
		Age = 0;
		Played = 0;
	}

	protected override void OnFixedUpdate()
	{
		// the acoustic settings are sticky per slot: sent at the start and twice a second (an inspector edit lands)
		if ( Slot >= 0 && (Age == 0 || MathF.Floor( Age * 2 ) != MathF.Floor( (Age + Time.FixedDelta) * 2 )) )
			Sound.SetSource( Slot, Radius, Directivity, Sharpness, Simulate, Priority );
		if ( Slot >= 0 && Directivity > 0 ) Sound.Orient( Slot, WorldRotation );
		Age += Time.FixedDelta;
		if ( Age < Delay ) return;
		if ( StopAfter > 0 && Age > Delay + StopAfter ) return;
		if ( Looping )
		{
			Sound.Loop( Slot, SoundIndex, WorldPosition, Volume, 1, Range );
			return;
		}
		if ( (Count == 0 || Played < Count) && Age - Delay >= Played * Interval )
		{
			if ( Slot < 0 ) Sound.PlayAt( SoundIndex, WorldPosition, Volume, 1, Range );
			else Sound.PlayVoice( Slot, SoundIndex, WorldPosition, Volume, 1, Range );
			Played += 1;
		}
		else if ( FollowSource && Slot >= 0 )
		{
			Sound.Follow( Slot, WorldPosition, Range );
		}
	}
}
