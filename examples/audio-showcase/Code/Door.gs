/// <summary>
/// A door on a hinge, a sliding door or a window sash. E within reach toggles it, walking into a shut one opens it,
/// the tour opens and shuts it by its index. The acoustic simulation hears the panel move: an open door lets the room
/// behind it through, a shut one cuts that path in the next update. Creaks when a hinged door opens, a slam when it shuts.
/// </summary>
[Title( "Door" ), Category( "Audio Showcase" ), Icon( "door_front" )]
public sealed class Door : GpuComponent
{
	[Property] public int Index { get; set; }
	/// <summary>The hinge line's foot, world inches (hinged doors).</summary>
	[Property] public Vector3 Hinge { get; set; }
	/// <summary>Degrees about the vertical when open (0: a sliding door).</summary>
	[Property, Range( -180, 180 )] public float OpenAngle { get; set; } = 0;
	/// <summary>World offset when open, inches (sliding doors and windows).</summary>
	[Property] public Vector3 Slide { get; set; }
	[Property, Range( 0.1f, 4 )] public float Swing { get; set; } = 0.9f;
	[Property] public int Creaks { get; set; } = 1;
	[Property] public int StartOpen { get; set; } = 0;
	[Property] public float Reach { get; set; } = 70;

	[State] public Vector3 ClosedPosition;
	[State] public Rotation ClosedRotation;
	[State] public float Amount;
	[State] public int Target;
	[State] public int SeenUse, SeenCommand;
	[State] public int Started;

	protected override void OnStart()
	{
		ClosedPosition = WorldPosition;
		ClosedRotation = WorldRotation;
		Target = StartOpen;
		Amount = StartOpen;
	}

	void Set( int open )
	{
		if ( open == Target ) return;
		Target = open;
		if ( open == 1 && Creaks != 0 )
		{
			uint roll = Random.Hash( (uint)Index, (uint)Time.Tick );
			Sound.PlayAt( Sfx.DoorOpen + (int)( roll % (uint)Sfx.DoorOpenCount ), ClosedPosition, 0.55f, 0.95f + 0.1f * Random.Float( roll ), 3000 );
		}
	}

	protected override void OnFixedUpdate()
	{
		var show = Scene.First<Showcase>();
		if ( show.IsValid() )
		{
			if ( Started == 0 ) { SeenUse = show.UseCount; SeenCommand = show.DoorCount; Started = 1; }
			if ( show.UseCount != SeenUse )
			{
				SeenUse = show.UseCount;
				var d = show.UseAt - ClosedPosition;
				if ( d.WithZ( 0 ).Length < Reach && MathF.Abs( d.z ) < 120 ) Set( 1 - Target );
			}
			if ( show.DoorCount != SeenCommand )
			{
				SeenCommand = show.DoorCount;
				if ( show.DoorIndex == Index ) Set( show.DoorOpen );
			}
			// walking into a shut door opens it (not right after E shut it)
			if ( show.Tour == 0 && Target == 0 && show.Clock - show.UseTime > 1.5f && show.Velocity.Length > 20 )
			{
				var d = show.Feet - ClosedPosition;
				if ( d.WithZ( 0 ).Length < 30 && MathF.Abs( d.z + 40 ) < 60 ) Set( 1 );
			}
		}
		float before = Amount;
		Amount = MathX.Approach( Amount, Target, Time.Delta / Swing );
		if ( before > 0 && Amount <= 0 && Creaks != 0 )
		{
			uint roll = Random.Hash( (uint)Index, (uint)Time.Tick + 7u );
			Sound.PlayAt( Sfx.DoorClose + (int)( roll % (uint)Sfx.DoorCloseCount ), ClosedPosition, 0.8f, 0.95f + 0.1f * Random.Float( roll ), 3000 );
		}
		float open = MathX.SmoothStep( 0, 1, Amount );
		var turn = Rotation.FromYaw( OpenAngle * open );
		var centre = OpenAngle != 0 ? Hinge + turn * ( ClosedPosition - Hinge ) : ClosedPosition + Slide * open;
		WorldPosition = centre;
		WorldRotation = turn * ClosedRotation;
	}
}
