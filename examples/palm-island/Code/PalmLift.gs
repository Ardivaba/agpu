using static Sandbox.Gpu.Glsl;

/// <summary>Two-stop Synty lift: interlocked landing leaves, smooth travel and a doorway safety sensor.</summary>
[Title( "Palm casino lift" ), Category( "Palm Island" ), Order( 18 )]
public sealed class PalmLift : GpuComponent
{
	[Property] public float Lower { get; set; } = 5.2f;
	[Property] public float Upper { get; set; } = 8.306307f;
	[Property] public float CenterX { get; set; } = 38.75f;
	[Property] public float FrontZ { get; set; } = -12.69f;
	[Property] public float BackZ { get; set; } = -14.54f;
	[Property] public float HalfWidth { get; set; } = .88f;
	[State] public int Started;
	[State] public int Floor;
	[State] public int Target;
	/// <summary>0 open, 1 closing, 2 travelling, 3 opening, 4 closed at a landing.</summary>
	[State] public int Phase;
	[State] public float Height;
	[State] public float PreviousHeight;
	[State] public float Speed;
	[State] public float Doors;
	[State] public float Idle;
	[State] public int Hint;
	[State] public int PressTick;
	[State] public int Trips;
	[State] public int SensorReopens;

	public bool Inside( Vector3 feet ) => abs( feet.x-CenterX ) < HalfWidth && feet.z > BackZ && feet.z < FrontZ-.20f && abs( feet.y-Height ) < .35f;
	public bool Threshold( Vector3 feet ) => abs( feet.x-CenterX ) < .92f && abs( feet.z-FrontZ ) < .48f && abs( feet.y-Height ) < .5f;

	protected override void OnFixedUpdate()
	{
		if ( Started == 0 ) { Started = 1; Height = Lower; PreviousHeight = Lower; Doors = 1f; }
		PreviousHeight = Height;
		float dt = Time.Delta;
		var walker = Scene.First<FlatWalker>();
		bool available = walker.IsValid() && walker.Started != 0 && walker.Mounted == 0;
		var feet = available ? walker.Feet : new Vector3( 0f, -100f, 0f );
		bool inside = available && Inside( feet ), threshold = available && Threshold( feet );
		int nearFloor = abs( feet.y-Lower ) < .5f ? 0 : abs( feet.y-Upper ) < .5f ? 1 : -1;
		bool approach = nearFloor >= 0 && abs( feet.x-CenterX ) < 1.25f && feet.z > FrontZ-.15f && feet.z < FrontZ+1.9f;
		Hint = inside ? 2 : approach ? 1 : 0;
		var fx = Scene.First<SyntyEffects>();
		bool press = available && !(fx.IsValid() && fx.Open) && sgKeyPressed( 70 ) > .5f && (int)Time.Tick-PressTick > 12;
		if ( press && Hint != 0 && Phase != 2 )
		{
			PressTick = (int)Time.Tick; Idle = 0f;
			Target = inside ? 1-Floor : nearFloor;
			Phase = Target == Floor ? 3 : 1;
		}
		if ( Phase == 0 )
		{
			Idle += dt;
			if ( Idle > 8f && !inside && !threshold ) { Target = Floor; Phase = 1; }
		}
		else if ( Phase == 1 )
		{
			if ( threshold ) { Phase = 3; Idle = 0f; Target = Floor; SensorReopens++; }
			else
			{
				Doors = max( 0f, Doors-dt*.9f );
				if ( Doors <= 0f ) Phase = Target == Floor ? 4 : 2;
			}
		}
		else if ( Phase == 2 )
		{
			float destination = Target == 0 ? Lower : Upper, remaining = destination-Height;
			float desired = sign( remaining )*min( 1.05f, sqrt( 1.6f*abs( remaining ) ) );
			Speed += clamp( desired-Speed, -.8f*dt, .8f*dt );
			float step = Speed*dt;
			if ( abs( remaining ) <= max( .002f, abs( step ) ) )
			{
				Height = destination; Speed = 0f; Floor = Target; Phase = 3; Trips++;
			}
			else Height += step;
		}
		else if ( Phase == 3 )
		{
			Doors = min( 1f, Doors+dt*.9f );
			if ( Doors >= 1f ) { Phase = 0; Idle = 0f; }
		}
	}

	/// <summary>Keep the walker's jump/movement in the cabin's translating frame, even with F1 open.</summary>
	public static Vector3 Carry( Vector3 feet, int grounded )
	{
		foreach ( var lift in Scene.All<PalmLift>() )
			if ( lift.Started != 0 && abs( feet.x-lift.CenterX ) < lift.HalfWidth && feet.z > lift.BackZ && feet.z < lift.FrontZ-.08f && feet.y > lift.PreviousHeight-.2f && feet.y < lift.PreviousHeight+1.6f )
				feet.y += lift.Height-lift.PreviousHeight;
		return feet;
	}

	/// <summary>The ray scene can lag a kinematic command by one tick; retain the current deck datum.</summary>
	public static float Ground( Vector2 xz, float feetHeight, float ground )
	{
		foreach ( var lift in Scene.All<PalmLift>() )
			if ( lift.Started != 0 && abs( xz.x-lift.CenterX ) < lift.HalfWidth && xz.y > lift.BackZ && xz.y < lift.FrontZ-.10f && abs( feetHeight-lift.Height ) < .65f )
				return lift.Height;
		return ground;
	}

	public static float HeadLimit( Vector3 feet, float eyeHeight )
	{
		foreach ( var lift in Scene.All<PalmLift>() )
			if ( lift.Started != 0 && abs( feet.x-lift.CenterX ) < lift.HalfWidth && feet.z > lift.BackZ && feet.z < lift.FrontZ-.10f && feet.y > lift.Height-.2f && feet.y < lift.Height+2.8f )
				return lift.Height+2.75f-eyeHeight;
		return 100000f;
	}

	public static float Cast( Vector3 origin, Vector3 direction, float far, out Vector3 normal )
	{
		normal = new Vector3( 0f, 0f, 1f );
		if ( abs( direction.z ) < .00001f ) return far;
		foreach ( var lift in Scene.All<PalmLift>() )
		{
			float distance = (lift.FrontZ-origin.z)/direction.z;
			if ( distance < 0f || distance >= far ) continue;
			var at = origin+direction*distance;
			if ( abs( at.x-lift.CenterX ) > .74f ) continue;
			bool lower = at.y > lift.Lower-.05f && at.y < lift.Lower+2.3f;
			bool upper = at.y > lift.Upper-.05f && at.y < lift.Upper+2.3f;
			bool cabin = at.y > lift.Height-.05f && at.y < lift.Height+2.3f;
			bool landingOpen = lift.Phase != 2 && lift.Doors > .98f && ((lower && lift.Floor == 0) || (upper && lift.Floor == 1));
			if ( (lower || upper || cabin) && !landingOpen ) { far = distance; normal = new Vector3( 0f, 0f, direction.z < 0f ? 1f : -1f ); }
		}
		return far;
	}

	protected override void OnUpdate()
	{
		var fx = Scene.First<SyntyEffects>();
		if ( Hint == 0 || (fx.IsValid() && fx.Open) ) return;
		Ui.Begin();
		var rect = Ui.Screen.Place( new Vector2( .5f, 1f ), new Vector2( 520f, 90f ), new Vector2( 0f, -35f ) );
		Ui.BeginPanel( rect, UiStyle.Panel with { Padding = new Vector4( 18f, 12f, 18f, 12f ) }, 6 );
		if ( Phase == 2 ) Ui.Text( Ui.Next( 28f ), Target == 1 ? "Lift rising - Restaurant and poker" : "Lift descending - Main casino", UiStyle.Text );
		else Ui.Text( Ui.Next( 28f ), Floor == 0 ? "Lift - Main casino" : "Lift - Restaurant and poker", UiStyle.Text );
		if ( Phase == 1 ) Ui.Text( Ui.Next( 28f ), "Doors closing - keep the doorway clear", UiStyle.Text );
		else if ( Hint == 2 && Phase != 2 ) Ui.Text( Ui.Next( 28f ), Floor == 0 ? "F  Travel upstairs" : "F  Travel downstairs", UiStyle.Text );
		else if ( Phase != 2 ) Ui.Text( Ui.Next( 28f ), "F  Call / open lift", UiStyle.Text );
		Ui.EndPanel(); Ui.End();
	}
}

/// <summary>A source cabin or sliding leaf driven by the lift's interlocked state.</summary>
[Title( "Palm lift moving part" ), Category( "Palm Island" ), Order( 19 )]
public sealed class PalmLiftPart : GpuComponent
{
	[Property] public GameObject Lift { get; set; }
	[Property] public Vector3 Origin { get; set; }
	/// <summary>-1 follows cabin; 0/1 is a fixed landing leaf.</summary>
	[Property] public int Landing { get; set; } = -1;
	[Property] public float Slide { get; set; }
	[State] public Vector3 At;
	[State] public Vector3 BodyAt;
	protected override void OnFixedUpdate()
	{
		var lift = Lift.Get<PalmLift>(); if ( !lift.IsValid() ) return;
		float open = Landing < 0 || Landing == lift.Floor ? lift.Doors : 0f;
		var at = Origin + new Vector3( Slide*open, Landing < 0 ? lift.Height-lift.Lower : 0f, 0f );
		GameObject.Move( Isl.ToSbox( at ), WorldRotation );
		At = Isl.FromSbox( WorldPosition );
		BodyAt = Rigidbody.IsValid() ? Isl.FromSbox( Rigidbody.Position ) : At;
	}
}
