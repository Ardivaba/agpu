/// <summary>
/// Something in the town you can work with E (or the tour can): a piano or jukebox to start and stop, a light, a
/// generator, the church's bell rope, the well's hand pump, or anything with a one-shot. A loop plays in its voice slot
/// while it is on (with its size, direction and priority for the acoustic simulation); a light (a scene light index)
/// follows it; a Part (a handle, a lever, the bell) swings when it is worked.
/// </summary>
[Title( "Town Switch" ), Category( "Audio Town" ), Icon( "toggle_on" )]
public sealed class Switch : GpuComponent
{
	public const int Music = 0, Light = 1, Machine = 2, Bell = 3, Pump = 4, Shot = 5;

	[Property] public int Index { get; set; }
	/// <summary>0 music (a loop on / off), 1 a light, 2 a machine (start, loop, stop), 3 a bell (a strike per use),
	/// 4 a hand pump (a stroke per use, water on the third), 5 any one-shot (Clip).</summary>
	[Property] public int Kind { get; set; }
	/// <summary>The loop (music, machine, a light's hum) or the one-shot (bell, other); index in Sfx. -1: the kind's default.</summary>
	[Property] public int Clip { get; set; } = -1;
	/// <summary>Voice slot of the loop (0 .. 19; the visitor keeps 20 .. 23).</summary>
	[Property] public int Slot { get; set; } = -1;
	[Property] public int On { get; set; } = 0;
	[Property, Range( 0, 2 )] public float Volume { get; set; } = 0.8f;
	[Property] public float Range { get; set; } = 3000;
	[Property, Range( 0, 400 )] public float Radius { get; set; } = 10;
	[Property, Range( 0, 1 )] public float Directivity { get; set; } = 0;
	[Property, Range( 0, 255 )] public int Priority { get; set; } = 180;
	[Property] public float Reach { get; set; } = 90;
	/// <summary>Scene light that it switches (-1 none), its colour and range when on.</summary>
	[Property] public int LightIndex { get; set; } = -1;
	[Property] public Color LightColor { get; set; } = new Color( 1f, 0.8f, 0.55f, 1f );
	[Property] public float LightRange { get; set; } = 400;
	/// <summary>Where the light is (world inches; zero: here).</summary>
	[Property] public Vector3 LightAt { get; set; }
	/// <summary>A part that moves when it is worked: a pump handle, a lever, the bell (swings about its own origin).</summary>
	[Property] public GameObject Part { get; set; }
	/// <summary>Degrees the part swings, and about which local axis (0 pitch, 1 roll, 2 yaw).</summary>
	[Property] public float PartSwing { get; set; } = 25;
	[Property] public int PartAxis { get; set; } = 0;
	/// <summary>Machines: a one-shot played on starting instead of the default MachineStart (a generator cranking), and
	/// how long after it the loop and the light come up.</summary>
	[Property] public int StartClip { get; set; } = -1;
	[Property] public float StartDelay { get; set; } = 0;

	[State] public int IsOn;
	[State] public int SeenUse;
	[State] public int Started;
	[State] public float Age;
	[State] public int Uses;
	[State] public float Fade;           // a machine spins up and down
	[State] public Rotation PartRest;
	[State] public float Angle, AngleSpeed;
	[State] public float WaterAt;
	[State] public float RunFrom;        // a machine's loop comes up from this age on

	protected override void OnStart()
	{
		IsOn = On;
		Fade = On;
		if ( Part.IsValid() ) PartRest = Part.WorldRotation;
		WaterAt = -100;
	}

	int Loop => Clip >= 0 ? Clip : Kind == Music ? Sfx.Music : Kind == Machine ? Sfx.Machine : Kind == Light ? Sfx.LightBuzz : -1;

	void Play( int first, int count, float volume, float range )
	{
		uint roll = Random.Hash( (uint)Uses, (uint)ComponentIndex + 31u );
		Sound.PlayAt( first + (int)( roll % (uint)Math.Max( count, 1 ) ), WorldPosition, volume, 0.96f + 0.08f * Random.Float( roll ), range );
	}

	void Work()
	{
		Uses++;
		if ( Kind == Music || Kind == Light )
		{
			IsOn = 1 - IsOn;
			Play( Sfx.Switch, Sfx.SwitchCount, 0.7f, 1500 );
			Kick( IsOn != 0 ? 1 : -1 );
		}
		if ( Kind == Machine )
		{
			IsOn = 1 - IsOn;
			Play( Sfx.Lever, Sfx.LeverCount, 0.8f, 2000 );
			if ( IsOn != 0 ) { Play( StartClip >= 0 ? StartClip : Sfx.MachineStart, 1, StartClip >= 0 ? 1 : Volume, Range ); RunFrom = Age + StartDelay; }
			else Play( Sfx.MachineStop, 1, Volume, Range );
			Kick( IsOn != 0 ? 1 : -1 );
		}
		if ( Kind == Bell ) { Play( Clip >= 0 ? Clip : Sfx.Bell, 1, Volume, Range ); Kick( 1 ); }
		if ( Kind == Pump )
		{
			Play( Sfx.PumpHandle, Sfx.PumpHandleCount, 0.75f, 2000 );
			Kick( 1 );
			if ( Uses % 3 == 0 ) WaterAt = Age + 0.35f;   // the water comes on the third stroke
		}
		if ( Kind == Shot && Clip >= 0 ) { Play( Clip, 1, Volume, Range ); Kick( 1 ); }
	}

	void Kick( float way ) => AngleSpeed += way * PartSwing * 9f;

	/// <summary>What E does to it now, as Town's Verbs: play / stop, switch on / off, start / stop, ring, work, use.</summary>
	public int VerbIndex()
	{
		if ( Kind == Music ) return IsOn != 0 ? 3 : 2;
		if ( Kind == Light ) return IsOn != 0 ? 5 : 4;
		if ( Kind == Machine ) return IsOn != 0 ? 3 : 6;
		if ( Kind == Bell ) return 7;
		if ( Kind == Pump ) return 8;
		return 9;
	}

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		var town = Scene.First<Town>();
		if ( town.IsValid() )
		{
			if ( Started == 0 ) { SeenUse = town.UseCount; Started = 1; }
			if ( town.UseCount != SeenUse )
			{
				SeenUse = town.UseCount;
				if ( town.UseKind == 2 && town.UseIndex == Index ) Work();
			}
		}
		if ( Slot >= 0 && ( Age == 0 || MathF.Floor( Age ) != MathF.Floor( Age + dt ) ) )
			Sound.SetSource( Slot, Radius, Directivity, 1, true, Priority );
		if ( Slot >= 0 && Directivity > 0 ) Sound.Orient( Slot, WorldRotation );
		Age += dt;

		// the loop: music and lights at once, a machine spinning up over a second and down over two
		Fade = MathX.Approach( Fade, IsOn != 0 && Age >= RunFrom ? 1 : 0, dt * ( Kind == Machine ? ( IsOn != 0 ? 0.8f : 0.5f ) : 20f ) );
		if ( Slot >= 0 && Loop >= 0 && Fade > 0.001f )
			Sound.Loop( Slot, Loop, WorldPosition, Volume * Fade, Kind == Machine ? 0.7f + 0.3f * Fade : 1, Range );
		if ( Age >= WaterAt && Age - dt < WaterAt ) Play( Sfx.PumpWater, Sfx.PumpWaterCount, 0.85f, 2400 );

		if ( LightIndex >= 0 )
		{
			var at = LightAt.Length > 0 ? LightAt : WorldPosition;
			float lit = Kind == Light ? ( IsOn != 0 ? 1 : 0 ) : Fade;
			Scene.SetLight( LightIndex, at, new Color( LightColor.r * lit, LightColor.g * lit, LightColor.b * lit, 1 ), LightRange );
		}

		// the part: a spring back to rest, and a machine's lever stays over while it runs
		if ( Part.IsValid() )
		{
			float rest = Kind == Machine || Kind == Music || Kind == Light ? IsOn * PartSwing : 0;
			AngleSpeed += ( ( rest - Angle ) * ( Kind == Bell ? 14f : 70f ) - AngleSpeed * ( Kind == Bell ? 1.2f : 9f ) ) * dt;
			Angle += AngleSpeed * dt;
			var turn = PartAxis == 0 ? Rotation.FromPitch( Angle ) : PartAxis == 1 ? Rotation.FromRoll( Angle ) : Rotation.FromYaw( Angle );
			Part.WorldRotation = PartRest * turn;
		}
	}
}
