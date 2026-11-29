/// <summary>
/// A sound source of the town: a loop in its voice slot (the jukebox, the organ, the fire, the rain...) or one-shots
/// every Interval seconds without a slot (the tap, the bell). It tells the acoustic simulation how big it is, which way
/// it faces and how much it matters (Sound.SetSource / Orient). With Travel it drives back and forth along that vector
/// (world inches) at Speed: the drone and the car, for Doppler.
/// </summary>
[Title( "Emitter" ), Category( "Audio Town" ), Icon( "volume_up" )]
public sealed class Emitter : GpuComponent
{
	/// <summary>Voice slot (0 .. 23) for a loop; -1: one-shots without a slot.</summary>
	[Property] public int Slot { get; set; } = -1;
	/// <summary>Index in project.json's sound list (Code/Sfx.gs).</summary>
	[Property] public int Clip { get; set; }
	/// <summary>One-shots: how many takes follow Clip in the list.</summary>
	[Property] public int Variants { get; set; } = 1;
	[Property, Range( 0, 2 )] public float Volume { get; set; } = 1;
	[Property, Range( 0.5f, 2 )] public float Pitch { get; set; } = 1;
	/// <summary>Inches: full level within Range / 20, gone at Range.</summary>
	[Property] public float Range { get; set; } = 3000;
	[Property, Range( 0, 400 )] public float Radius { get; set; } = 0;
	[Property, Range( 0, 1 )] public float Directivity { get; set; } = 0;
	[Property, Range( 0, 255 )] public int Priority { get; set; } = 100;
	[Property] public bool Simulated { get; set; } = true;
	/// <summary>One-shots: seconds between them, and up to this much more at random.</summary>
	[Property] public float Interval { get; set; } = 0;
	[Property] public float Jitter { get; set; } = 0;
	[Property] public float Delay { get; set; } = 0;
	/// <summary>Back and forth along this (world inches) at Speed inches a second.</summary>
	[Property] public Vector3 Travel { get; set; }
	[Property] public float Speed { get; set; } = 0;
	/// <summary>1: one way only: from where it starts to Travel, then back to the start out of sight (a car driving
	/// through, always forwards), after Pause seconds. 0: back and forth.</summary>
	[Property] public int Loop { get; set; } = 0;
	[Property] public float Pause { get; set; } = 0;

	[State] public Vector3 Origin;
	[State] public float Age;
	[State] public float Next;
	[State] public int Shots;
	[State] public int Away;      // a one-way traveller waiting out of sight: silent

	protected override void OnStart()
	{
		Origin = WorldPosition;
		Next = Delay;
	}

	protected override void OnFixedUpdate()
	{
		// the acoustic settings are sticky per slot: at the start and once a second
		if ( Slot >= 0 && ( Age == 0 || MathF.Floor( Age ) != MathF.Floor( Age + Time.Delta ) ) )
			Sound.SetSource( Slot, Radius, Directivity, 1, Simulated, Priority );
		Age += Time.Delta;
		if ( Speed > 0 )
		{
			float length = MathF.Max( Travel.Length, 1 );
			var dir = Travel / length;
			float run = MathF.Max( Age - Delay, 0 ) * Speed;
			if ( Loop != 0 )
			{
				// one way, then a pause at the far end (silent, out of sight), then from the start again
				float cycle = length + Pause * Speed;
				float lap = run - MathF.Floor( run / cycle ) * cycle;
				WorldPosition = Origin + dir * MathF.Min( lap, length );
				WorldRotation = Rotation.LookAt( dir );
				Away = lap > length ? 1 : 0;
			}
			else
			{
				float lap = run - MathF.Floor( run / ( 2 * length ) ) * 2 * length;
				float along = lap < length ? lap : 2 * length - lap;
				WorldPosition = Origin + dir * along;
				WorldRotation = Rotation.LookAt( lap < length ? dir : -dir );
			}
		}
		if ( Slot >= 0 && Directivity > 0 ) Sound.Orient( Slot, WorldRotation );
		if ( Interval <= 0 )
		{
			if ( Slot >= 0 && Age >= Delay && Away == 0 ) Sound.Loop( Slot, Clip, WorldPosition, Volume, Pitch, Range );
			return;
		}
		if ( Age < Next ) return;
		uint roll = Random.Hash( (uint)Shots, (uint)ComponentIndex + 17u );
		Next = Age + Interval + Jitter * Random.Float( roll );
		Shots++;
		Sound.PlayAt( Clip + (int)( Random.Hash( roll, 3u ) % (uint)Math.Max( Variants, 1 ) ), WorldPosition, Volume,
			Pitch * ( 0.97f + 0.06f * Random.Float( Random.Hash( roll, 5u ) ) ), Range );
	}
}
