using static Sandbox.Gpu.Glsl;

// Fixture-only message, compiled only into the isolated visual project. Production firing is tested separately.
public sealed partial class NuclearWarhead
{
	[Message]
	public void ReviewBlast( Vector2 point, float altitude, float age )
	{
		var body = PlanetSpace.SceneBody();
		float ground = max( PlanetGeography.HeightOn( body, body.ToCanonical( new Vector3( point.x, 0f, point.y ) ) ), 0f );
		var chart = new Vector3( point.x, ground + altitude, point.y );
		LastRadius = body.SafeRadius(); BodyId = body.BodyId; BodyObject = body.GameObject;
		FlightPoint = body.ToCanonical( chart );
		Velocity = Vector3.Zero;
		Detonate();
		Age = age; RenderAge = age; Shots = 1;
		// A seeded mature still must not contain freshly born debris. Real-time particle evolution is covered by the launch test.
		if ( age > 1f ) Particles.Clear( GameObject );
	}
}

// Runs after the ship/player camera and before camera-dependent placement systems.
[Order( -5 )]
public sealed class NuclearReview : GpuComponent
{
	[Property] public int BlastCount { get; set; } = 1;
	[Property] public Vector2 Point { get; set; }
	[Property] public float Altitude { get; set; } = 0.5f;
	[Property] public float SeedAge { get; set; } = 0.05f;
	[Property] public Vector3 EyeOffset { get; set; } = new Vector3( 230f, 90f, 280f );
	[Property] public Vector3 TargetOffset { get; set; } = new Vector3( 0f, 10f, 0f );
	[Property] public float Fov { get; set; } = 58f;
	[State] public bool Sent;
	[State] public Vector3 ReviewEye;
	[State] public Vector3 ReviewTarget;
	[State] public int Ticks;
	protected override void OnFixedUpdate()
	{
		Ticks++;
		var geography = Scene.First<PlanetGeography>();
		var blast = Scene.First<NuclearWarhead>();
		if ( !Sent && geography.IsValid() && geography.Ready && blast.IsValid() )
		{
			foreach ( var item in Scene.All<NuclearWarhead>() )
            {
                if ( item.Slot >= BlastCount ) continue;
                var offset = BlastCount == 1 ? Vector2.Zero : new Vector2( (item.Slot % 2) * 160f - 80f, (item.Slot / 2) * 160f - 80f );
                item.ReviewBlast( Point + offset, Altitude, SeedAge + item.Slot * 0.35f );
            }
			Sent = true;
		}
	}
	protected override void OnUpdate()
	{
		float ground = max( PlanetGeography.Height( Point ), 0f );
		var chart = new Vector3( Point.x, ground + Altitude, Point.y );
		var centre = PlanetSpace.ToWorld( chart );
		ReviewEye = centre + PlanetSpace.DirectionToWorld( chart, EyeOffset );
		ReviewTarget = centre + PlanetSpace.DirectionToWorld( chart, TargetOffset );
		var up = PlanetSpace.DirectionToWorld( chart, new Vector3( 0f, 1f, 0f ) );
		Camera.Set( Isl.ToSbox( ReviewEye ), PlanetSpace.CameraRotation( (ReviewTarget - ReviewEye).Normal, up ), Fov, 0.5f, 4e8f );
	}
}
