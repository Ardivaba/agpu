using static Sandbox.Gpu.Glsl;

// Fixture-only initial flight pose. The actual ship and warhead handle all subsequent controls and collisions.
[Order( -15 )]
public sealed class NuclearStart : GpuComponent
{
	[Property] public Vector2 Site { get; set; }
	[Property] public float Clearance { get; set; } = 50f;
	[Property] public Vector3 Direction { get; set; } = new Vector3( 0f, -1f, 0f );
	[Property] public bool ChangeBody { get; set; }
	[Property] public bool DeactivateBodies { get; set; }
	[State] bool Initialized;
	[State] bool Changed;
	protected override void OnFixedUpdate()
	{
		var ship = Scene.First<IslandShip>();
		if ( DeactivateBodies && Initialized && !Changed && Time.Tick >= 60 )
		{
			foreach ( var body in Scene.All<PlanetBody>() ) body.FixtureDisable();
			Changed = true;
		}
		if ( ChangeBody && Initialized && !Changed && Time.Tick >= 60 )
		{
			ship.FixtureOtherBody( 9077 ); Changed = true;
		}
		if ( Initialized || !ship.IsValid() || !ship.Ready ) return;
		ship.FixturePose( Site, Clearance, Direction );
		Initialized = true;
	}
}

public sealed partial class PlanetBody
{
	[Message] public void FixtureDisable() { Active = false; }
}

public sealed partial class IslandShip
{
	[Message] public void FixtureOtherBody( int id )
	{
		var body = PlanetSpace.FindBody( id );
		BodyId = id; BodyObject = body.GameObject; BodyCenter = body.Center; LastRadius = body.SafeRadius();
		FlightPosition = body.ToCanonical( new Vector3( 0f, 100f, 0f ) );
		FlightForward = new Vector3( 0f, 0f, 1f ); FlightUp = new Vector3( 0f, 1f, 0f );
		PreviousPosition = FlightPosition; PreviousForward = FlightForward; PreviousUp = FlightUp;
		Velocity = Vector3.Zero;
	}
	[Message]
	public void FixturePose( Vector2 site, float clearance, Vector3 direction )
	{
		var body = PlanetSpace.SceneBody();
		float radius = body.SafeRadius();
		var chart = new Vector3( site.x, MathF.Max( PlanetGeography.Height( site ), 0f ) + clearance, site.y );
		var up = abs( direction.y ) > 0.95f ? new Vector3( 0f, 0f, 1f ) : new Vector3( 0f, 1f, 0f );
		FlightPosition = body.ToCanonical( chart );
		FlightForward = body.DirectionToCanonical( chart, direction.Normal );
		FlightUp = body.DirectionToCanonical( chart, up );
		BodyId = body.BodyId; BodyObject = body.GameObject; BodyCenter = body.Center;
		PreviousPosition = FlightPosition;
		PreviousForward = FlightForward;
		PreviousUp = FlightUp;
		Velocity = Vector3.Zero;
		LastRadius = radius;
		Piloting = true;
	}
}

[Order( 90 )]
public sealed class NuclearProbe : GpuComponent
{
	[State] public int FlightTicks;
	[State] public int BlastTicks;
	[State] public int Invalid;
	[State] public float BurstHeight;
	[State] public float Water;
	[State] public float Coupling;
	[State] public float Density;
	[State] public int Shots;
	[State] public int Detonations;
	[State] public float RemapError;
	[State] public Vector3 LastPoint;
	[State] public float LastRadius;
	[State] public int LastStage;
	[State] public float MaxBlastDrift;
	[State] public int LastDetonations;
	protected override void OnFixedUpdate()
	{
		var weapon = Scene.First<NuclearWarhead>();
		if ( !weapon.IsValid() ) return;
		if ( weapon.Stage == 1 ) FlightTicks++;
		if ( weapon.Stage == 2 )
		{
			BlastTicks++;
			BurstHeight = weapon.BurstAltitude;
			Water = weapon.WaterFraction;
			Coupling = weapon.SurfaceCoupling;
			Density = weapon.AirDensity;
		}
		var p = weapon.FlightPoint;
		if ( LastStage == 2 && weapon.Stage == 2 && LastDetonations == weapon.Detonations )
			MaxBlastDrift = max( MaxBlastDrift, (p - LastPoint).Length );
		if ( p.x != p.x || p.y != p.y || p.z != p.z || p.Length > 1e7f || weapon.WaterFraction < 0f || weapon.WaterFraction > 1f ) Invalid++;
		if ( LastStage == 1 && weapon.Stage == 1 )
		{
			RemapError = MathF.Max( RemapError, MathF.Max( (p - LastPoint).Length - weapon.Velocity.Length * Time.Delta - 0.02f, 0f ) );
		}
		Shots = weapon.Shots; Detonations = weapon.Detonations;
		LastPoint = p; LastRadius = weapon.LastRadius; LastStage = weapon.Stage;
		LastDetonations = weapon.Detonations;
	}
}
