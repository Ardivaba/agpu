using static Sandbox.Gpu.Glsl;

/// <summary>Paired ship searchlights in physical space, shared by terrain, water and object materials.</summary>
[Title( "Ship searchlights" ), Category( "Island" ), Icon( "highlight" ), Order( -19 )]
public sealed class WorldVehicleLights : GpuComponent
{
	[Property, Range( 10f, 500f )] public float Reach { get; set; } = 240f;
	[Property, Range( 0f, 10000f )] public float Power { get; set; } = 2200f;
	[Property] public Color Tint { get; set; } = new Color( 0.82f, 0.91f, 1f );
	[State] public bool SwitchedOn;
	[Local] public float Brightness;
	[Local] public Vector3 LightPosition;
	[Local] public Vector3 Forward;
	[Local] public Vector3 Side;

	protected override void OnFixedUpdate()
	{
		var ship = GameObject.Get<IslandShip>();
		if ( ship.IsValid() && ship.Ready && ship.Piloting && sgKeyPressed( 76 ) > 0.5f ) SwitchedOn = !SwitchedOn;
	}

	protected override void OnUpdate()
	{
		var ship = GameObject.Get<IslandShip>();
		if ( !ship.IsValid() || !ship.Ready ) { Brightness = 0f; return; }
		float target = SwitchedOn ? 1f : 0f;
		Brightness = mix( Brightness, target, 1f - exp( -min( Time.FrameDelta, 0.05f ) * 18f ) );
		if ( abs( Brightness - target ) < 0.001f ) Brightness = target;
		// Use the same interpolated physical pose as the hull; projection never feeds back into the light.
		LightPosition = ship.DisplayPosition + ship.DisplayForward * 3.2f - ship.DisplayUp * 0.45f;
		Forward = (ship.DisplayForward - ship.DisplayUp * 0.12f).Normal;
		Side = cross( ship.DisplayForward, ship.DisplayUp ).Normal * 2.6f;
	}

	public static Vector3 SurfaceRelative( PlanetBody body, Vector3 relative, Vector3 normal, Vector3 view, Vector3 albedo, float rough, float f0 )
	{
		var lights = Scene.First<WorldVehicleLights>();
		if ( !lights.IsValid() || lights.Brightness <= 0f ) return Vector3.Zero;
		// The lights' pose is inertial (the ship's); the receiver is in the body's own turning axes: carry the pose there
		// (position and beam alike, else the beam points the wrong way by the day's turn).
		return lights.Illuminate( body.ToRelative( lights.LightPosition ) - relative, body.DirectionToRelative( lights.Forward ), body.DirectionToRelative( lights.Side ), normal, view, albedo, rough, f0 );
	}

	public static Vector3 SurfaceChart( Vector3 chart, Vector3 normal, Vector3 view, Vector3 albedo, float rough, float f0 )
	{
		var lights = Scene.First<WorldVehicleLights>();
		if ( !lights.IsValid() || lights.Brightness <= 0f ) return Vector3.Zero;
		var frame = PlanetSpace.Frame();
		float radius = frame.PhysicalRadius;
		// The chart is body-fixed: the lights' inertial pose in the observed body's axes (the frame's spin).
		var relative = new Vector3( 0f, radius, 0f ) + PlanetSpace.ToWorldAt( chart, radius );
		return lights.Illuminate( PlanetSpace.CanonicalToSpin( frame, lights.LightPosition - frame.OriginCenter ) - relative,
			PlanetSpace.CanonicalToSpin( frame, lights.Forward ), PlanetSpace.CanonicalToSpin( frame, lights.Side ),
			PlanetSpace.DirectionToWorldAt( chart, normal, radius ).Normal, PlanetSpace.DirectionToWorldAt( chart, view, radius ).Normal, albedo, rough, f0 );
	}

	/// <summary>delta: the lights' position less the receiver; forward and side: the beam and the lamps' offset, in the
	/// receiver's axes.</summary>
	Vector3 Illuminate( Vector3 delta, Vector3 forward, Vector3 side, Vector3 normal, Vector3 view, Vector3 albedo, float rough, float f0 )
	{
		float reach = max( Reach, 1f );
		// Uniform off-path above; cheap distance and back-of-beam rejection before either BRDF.
		if ( dot( delta, delta ) > (reach + 3f) * (reach + 3f) || dot( -delta, forward ) <= 0f ) return Vector3.Zero;
		var color = Vector3.Zero;
		for ( int lamp = 0; lamp < 2; lamp++ )
		{
			var toLight = delta + side * (lamp == 0 ? -1f : 1f);
			float d2 = dot( toLight, toLight );
			if ( d2 >= reach * reach ) continue;
			var l = toLight / sqrt( max( d2, 0.01f ) );
			// Broad overlapping beams: 20-degree core, soft rolloff to 37 degrees.
			float cone = smoothstep( 0.8f, 0.94f, dot( -l, forward ) );
			float NoL = max( dot( normal, l ), 0f );
			if ( cone * NoL <= 0f ) continue;
			var h = (view + l).Normal;
			float NoV = max( dot( normal, view ), 0.001f );
			float a = max( rough * rough, 0.08f );
			float fresnel = Light.F_Schlick( f0, max( dot( view, h ), 0f ) );
			float specular = Light.D_GGX( max( dot( normal, h ), 0f ), a ) * Light.V_SmithGGX( NoV, NoL, a ) * fresnel;
			float window = 1f - d2 / (reach * reach);
			// Finite emitter area bounds near-field brightness; inverse-square falloff fades to zero at reach.
			float energy = Brightness * max( Power, 0f ) * cone * window * window / (36f + d2);
			color += Tint.Rgb * (energy * NoL) * (albedo * (1f - fresnel) + new Vector3( specular * 3.14159265f ));
		}
		return color;
	}
}
