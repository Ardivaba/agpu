/// <summary>
/// A door of the town: a hinged door, a saloon's swinging half (it swings away from you and back on its own), a
/// sliding panel or a roll-up shutter. E on it toggles it, walking into a shut one opens it, the tour opens and shuts
/// it by its Index (a pair of halves shares one). The acoustic simulation hears the panel move: open, the room behind
/// comes through the opening; shut, that path is cut in the next update.
/// </summary>
[Title( "Town Door" ), Category( "Audio Town" ), Icon( "door_front" )]
public sealed class Door : GpuComponent
{
	[Property] public int Index { get; set; }
	/// <summary>The hinge line's foot, world inches (hinged doors).</summary>
	[Property] public Vector3 Hinge { get; set; }
	/// <summary>Degrees about the vertical when open (0: it slides by Slide).</summary>
	[Property, Range( -180, 180 )] public float OpenAngle { get; set; } = 0;
	/// <summary>World offset when open, inches (sliding doors, shutters).</summary>
	[Property] public Vector3 Slide { get; set; }
	[Property, Range( 0.1f, 4 )] public float Swing { get; set; } = 0.9f;
	/// <summary>Its sounds: 0 none, 1 wooden door, 2 steel door, 3 saloon batwing (swings both ways, shuts itself), 4 roll-up shutter.</summary>
	[Property] public int Creaks { get; set; } = 1;
	[Property] public int StartOpen { get; set; } = 0;
	[Property] public float Reach { get; set; } = 80;
	/// <summary>Seconds it stays open before swinging shut on its own (0: stays; batwings default to 1.6).</summary>
	[Property] public float AutoClose { get; set; } = 0;
	/// <summary>The doorway's centre at the floor, world inches (zero: the door's own position).</summary>
	[Property] public Vector3 Middle { get; set; }
	/// <summary>1: it sticks the first time: rattles in its frame, then bangs open.</summary>
	[Property] public int Stuck { get; set; } = 0;

	[State] public Vector3 ClosedPosition;
	[State] public Rotation ClosedRotation;
	[State] public float Amount;
	[State] public int Target;
	[State] public int SeenUse, SeenCommand;
	[State] public int Started;
	[State] public float Side;          // batwings: +1 / -1, the way it swings this time
	[State] public float OpenedAt;
	[State] public float Wobble, WobbleSpeed;
	[State] public float JamAt;         // when the stuck door was first tried (0: not yet)
	[State] public int Jams;            // rattles so far
	[State] public int Fast;            // banging open

	public Vector3 Handle() => Middle.Length > 0 ? Middle + Vector3.Up * 40 : ( Started == 0 ? WorldPosition : ClosedPosition );
	public bool IsOpen => Target == 1;

	protected override void OnStart()
	{
		ClosedPosition = WorldPosition;
		ClosedRotation = WorldRotation;
		Target = StartOpen;
		Amount = StartOpen;
		Side = 1;
		if ( Creaks == 3 && AutoClose <= 0 ) AutoClose = 1.6f;
	}

	void Play( int first, int count, float volume )
	{
		uint roll = Random.Hash( (uint)Index * 7u + (uint)ComponentIndex, (uint)Time.Tick );
		Sound.PlayAt( first + (int)( roll % (uint)Math.Max( count, 1 ) ), ClosedPosition, volume, 0.95f + 0.1f * Random.Float( roll ), 3000 );
	}

	void Set( int open, float clock )
	{
		if ( open == Target ) return;
		if ( open == 1 && Stuck == 1 && JamAt <= 0 ) { JamAt = clock; return; }   // it sticks: see OnFixedUpdate
		Target = open;
		if ( open == 1 ) OpenedAt = clock;
		if ( open == 1 )
		{
			if ( Creaks == 1 ) Play( Sfx.DoorOpen, Sfx.DoorOpenCount, 0.6f );
			if ( Creaks == 2 ) Play( Sfx.DoorMetalOpen, Sfx.DoorMetalOpenCount, 0.7f );
			if ( Creaks == 3 && ComponentIndex % 2 == 0 ) Play( Sfx.DoorSwing, Sfx.DoorSwingCount, 0.6f );
			if ( Creaks == 4 ) Play( Sfx.Shutter, Sfx.ShutterCount, 0.8f );
		}
		else if ( Creaks == 4 ) Play( Sfx.Shutter, Sfx.ShutterCount, 0.8f );
	}

	protected override void OnFixedUpdate()
	{
		var town = Scene.First<Town>();
		if ( town.IsValid() )
		{
			if ( Started == 0 ) { SeenUse = town.UseCount; SeenCommand = town.DoorCount; Started = 1; }
			if ( town.DoorCount != SeenCommand )
			{
				SeenCommand = town.DoorCount;
				if ( town.DoorIndex == Index ) { if ( town.DoorOpen == 1 && Target == 0 ) Side = SideOf( town.EyePosition ); Set( town.DoorOpen, town.Clock ); }
			}
			if ( town.UseCount != SeenUse )
			{
				SeenUse = town.UseCount;
				if ( town.UseKind == 1 && town.UseIndex == Index )
				{
					if ( Target == 0 ) Side = SideOf( town.EyePosition );
					Set( 1 - Target, town.Clock );
				}
			}
			// walking into a shut door opens it (not right after E shut it); a batwing swings away from you
			var d = town.Feet - ( Middle.Length > 0 ? Middle + Vector3.Up * 40 : ClosedPosition );
			bool near = d.WithZ( 0 ).Length < ( Creaks == 3 ? 46 : 34 ) && MathF.Abs( d.z + 40 ) < 60;
			if ( town.Tour == 0 && Target == 0 && town.Clock - town.UseTime > 1.5f && town.Velocity.Length > 20 && near )
			{
				Side = SideOf( town.Feet );
				Set( 1, town.Clock );
			}
			if ( Target == 1 && near ) OpenedAt = town.Clock;   // held open while someone stands in it
			if ( AutoClose > 0 && Target == 1 && town.Clock - OpenedAt > AutoClose ) Set( 0, town.Clock );
		}
		// a stuck door: three rattles in its frame, then it gives and bangs open
		if ( JamAt > 0 && Stuck == 1 && town.IsValid() )
		{
			float t = town.Clock - JamAt;
			if ( Jams < 3 && t >= Jams * 0.32f )
			{
				Jams++;
				WobbleSpeed += ( Jams % 2 == 0 ? -1 : 1 ) * 70;
				Play( Sfx.DoorRattle, Sfx.DoorRattleCount, 0.7f );
			}
			if ( Jams >= 3 && t >= 1.25f && Target == 0 )
			{
				Stuck = 2; Fast = 1; Target = 1; OpenedAt = town.Clock;
				Play( Sfx.DoorClose, Sfx.DoorCloseCount, 1.0f );
				Play( Sfx.DoorOpen, Sfx.DoorOpenCount, 0.7f );
			}
		}
		float before = Amount;
		Amount = MathX.Approach( Amount, Target, Time.Delta / ( Fast != 0 && Target == 1 ? Swing * 0.3f : Swing ) );
		if ( Amount >= 1 && Fast != 0 ) { Fast = 0; WobbleSpeed -= MathF.Sign( OpenAngle ) * 120; }   // it hits the stop and bounces
		if ( before > 0 && Amount <= 0 )
		{
			if ( Creaks == 1 ) Play( Sfx.DoorClose, Sfx.DoorCloseCount, 0.8f );
			if ( Creaks == 2 ) Play( Sfx.DoorMetalClose, Sfx.DoorMetalCloseCount, 0.85f );
			if ( Creaks == 3 ) { WobbleSpeed = -Side * 260; if ( ComponentIndex % 2 == 0 ) Play( Sfx.DoorSwing, Sfx.DoorSwingCount, 0.45f ); }
		}
		// a batwing swings past shut and settles
		WobbleSpeed += ( -Wobble * 60f - WobbleSpeed * 5f ) * Time.Delta;
		Wobble += WobbleSpeed * Time.Delta;
		float open = MathX.SmoothStep( 0, 1, Amount );
		float angle = OpenAngle * open * ( Creaks == 3 ? Side : 1 ) + Wobble * ( Creaks == 3 ? MathF.Sign( OpenAngle ) : 0.4f );
		var turn = Rotation.FromYaw( angle );
		var centre = OpenAngle != 0 ? Hinge + turn * ( ClosedPosition - Hinge ) : ClosedPosition + Slide * open;
		// a door with a kinematic body is moved through the body (the physics writes its pose back to the entity every
		// step, so setting the entity alone would be undone); without a body, the entity itself
		if ( Rigidbody.IsValid() ) Rigidbody.SetKinematicTarget( centre, turn * ClosedRotation );
		else { WorldPosition = centre; WorldRotation = turn * ClosedRotation; }
	}

	/// <summary>Batwings swing away from whoever pushes: +1 or -1 by which side of the doorway they stand.</summary>
	float SideOf( Vector3 p )
	{
		if ( Creaks != 3 ) return 1;
		var across = ClosedRotation * Vector3.Forward;
		var leaf = ( ClosedPosition - Hinge ).WithZ( 0 );
		// the open direction for +OpenAngle: the leaf turned a little about the hinge
		var turned = Rotation.FromYaw( MathF.Sign( OpenAngle ) * 10 ) * leaf - leaf;
		float way = turned.Dot( p - ( Middle.Length > 0 ? Middle : ClosedPosition ) );
		return way > 0 ? -1 : 1;
	}
}
