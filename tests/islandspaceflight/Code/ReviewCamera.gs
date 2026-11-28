using static Sandbox.Gpu.Glsl;

// Visual fixture only: run the production world's kernels with an explicit review camera.
[Order( -5 )]
public sealed class ReviewCamera : GpuComponent
{
	[Property] public Vector3 Eye { get; set; } = new Vector3( 0f, 1900f, 2100f );
	[Property] public Vector3 Target { get; set; } = new Vector3( 0f, -1300f, 0f );
	[Property] public float Fov { get; set; } = 48f;
	[Property] public Vector3 Up { get; set; } = new Vector3( 0f, 1f, 0f );
	/// <summary>Above zero: the eye stands this high above the ground under Eye (and the target as high over its own).</summary>
	[Property] public float GroundEye { get; set; }
	/// <summary>Canonical metres per second the eye and target travel (moving-camera sequences; deterministic with --dt).</summary>
	[Property] public Vector3 Velocity { get; set; }
	[Local] public Vector3 RenderEye;
	[Local] public Vector3 CurrentEye;
	public Vector3 ObserverEye() => CurrentEye.Length > 0f ? CurrentEye : Eye;
	Vector3 Grounded( Vector3 p, float above )
	{
		var body = PlanetSpace.ActiveBody();
		if ( !body.IsValid() ) return p;
		var direction = (p - body.Center).Normal;
		var ground = body.Center + direction * body.SafeRadius();
		return ground + direction * (max( PlanetGeography.HeightOn( body, ground ), 0f ) + above);
	}
	protected override void OnUpdate()
	{
		var eye = Eye + Velocity * Time.Now;
		var target = Target + Velocity * Time.Now;
		if ( GroundEye > 0f ) { eye = Grounded( eye, GroundEye ); target = Grounded( target, GroundEye * 0.6f ); }
		CurrentEye = eye;
		RenderEye = PlanetSpace.CanonicalToWorld( eye );
		var forward = PlanetSpace.CanonicalDirectionToWorld( eye, (target - eye).Normal );
		var up = PlanetSpace.CanonicalDirectionToWorld( eye, Up.Normal );
		if ( abs( dot( forward, up ) ) > 0.98f ) up = abs( forward.y ) > 0.98f ? new Vector3( 0f, 0f, -1f ) : new Vector3( 0f, 1f, 0f );
		Camera.Set( Isl.ToSbox( RenderEye ), PlanetSpace.CameraRotation( forward, up ), Fov, 0.5f, 4e8f );
	}
}
