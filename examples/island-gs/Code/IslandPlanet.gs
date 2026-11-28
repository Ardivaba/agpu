using static Sandbox.Gpu.Glsl;

/// <summary>Chooses the physical body and transports a local rendering frame with the observer.
/// Altitude changes curvature automatically. U overrides presentation; it never changes physical coordinates.</summary>
[Title( "Island Planet" ), Category( "Island" ), Icon( "public" ), Order( -30 )]
public sealed class IslandPlanet : GpuComponent
{
	[Property] public float PlanetRadius { get; set; } = 1300f; // Legacy scenes without PlanetBody.
	[Property] public float FoldSeconds { get; set; } = 1.2f;
	[Property] public float FlatAltitude { get; set; } = 160f;
	[Property] public float GlobeAltitude { get; set; } = 1000f;
	[Property] public float SwitchMargin { get; set; } = 100f;
	[State] public bool Flat;
	[State] public float Bend;
	[State] public float PreviousRadius;
	[State] public float CurrentRadius;
	[State] public GameObject ActiveBodyObject;
	[State] public int ActiveBodyId;
	[Local] public bool FrameReady;
	[Local] public int FrameBodyId;
	[Local] public Vector3 FrameCenter;
	[Local] public Vector3 FrameRight = new Vector3( 1f, 0f, 0f );
	[Local] public Vector3 FrameUp = new Vector3( 0f, 1f, 0f );
	[Local] public Vector3 FrameForward = new Vector3( 0f, 0f, 1f );
	[Local] public float FrameBaseRadius = 1300f;
	/// <summary>The observed body's turning axes (PlanetBody.SpinX..Z) for this render and the previous one (motion).</summary>
	[Local] public Vector3 FrameSpinX = new Vector3( 1f, 0f, 0f );
	[Local] public Vector3 FrameSpinY = new Vector3( 0f, 1f, 0f );
	[Local] public Vector3 FrameSpinZ = new Vector3( 0f, 0f, 1f );
	[Local] public Vector3 PreviousSpinX = new Vector3( 1f, 0f, 0f );
	[Local] public Vector3 PreviousSpinY = new Vector3( 0f, 1f, 0f );
	[Local] public Vector3 PreviousSpinZ = new Vector3( 0f, 0f, 1f );
	[Local] public bool PreviousFrameReady;
	[Local] public int PreviousBodyId;
	[Local] public Vector3 PreviousCenter;
	[Local] public Vector3 PreviousRight;
	[Local] public Vector3 PreviousUp;
	[Local] public Vector3 PreviousForward;
	[Local] public float PreviousBaseRadius;
	[Local] public float PreviousRenderRadius;

	Vector3 Observer()
	{
		var ship = Scene.First<IslandShip>();
		if ( ship.IsValid() && ship.Ready && ship.Piloting ) return SolarWorld.ShipObserver( ship );
		var player = Scene.First<IslandPlayer>();
		if ( player.IsValid() && player.CanonicalReady ) return SolarWorld.PlayerObserver( player );
		var start = PlanetSpace.SceneBody();
		return start.IsValid() ? start.ToCanonical( Vector3.Zero ) : Vector3.Zero;
	}
	void SelectBody( Vector3 observer )
	{
		var current = ActiveBodyObject.Get<PlanetBody>();
		var nearest = PlanetSpace.NearestBody( observer );
		if ( !nearest.IsValid() )
		{
			ActiveBodyObject = GameObject.None;
			ActiveBodyId = 0;
			return;
		}
		if ( current.IsValid() && current.Active && current.BodyId != nearest.BodyId )
		{
			float margin = max( SwitchMargin, current.SafeRadius() * 0.05f );
			if ( abs( nearest.AltitudeAt( observer ) ) + margin >= abs( current.AltitudeAt( observer ) ) ) return;
		}
		ActiveBodyObject = nearest.GameObject;
		ActiveBodyId = nearest.BodyId;
	}
	protected override void OnFixedUpdate()
	{
		// Preserve previous-render poses in the new origin without including orbital movement.
		var rebase = SolarWorld.Rebase();
		FrameCenter -= rebase;
		PreviousCenter -= rebase;
		if ( sgKeyPressed( 85 ) > 0.5f ) Flat = !Flat;
		SelectBody( Observer() );
	}
	protected override void OnUpdate()
	{
		var observer = Observer();
		SelectBody( observer );
		var body = ActiveBodyObject.Get<PlanetBody>();
		float radius = body.IsValid() ? body.SafeRadius() : max( PlanetRadius, 10f );
		var center = body.IsValid() ? body.Center : new Vector3( 0f, -radius, 0f );
		var delta = observer - center;
		var up = delta.Length > 0.0001f ? delta.Normal : new Vector3( 0f, 1f, 0f );
		float altitude = delta.Length - radius;
		float altitudeScale = SolarWorld.AltitudeScale( body );
		float target = body.IsValid() && !body.HasSurface ? 1f : Flat ? 0f : smoothstep( FlatAltitude * altitudeScale, max( GlobeAltitude, FlatAltitude + 1f ) * altitudeScale, altitude );
		if ( !FrameReady ) Bend = target;
		else Bend = MathX.Approach( Bend, target, Time.FrameDelta / max( FoldSeconds, 0.1f ) );
		PreviousFrameReady = FrameReady;
		PreviousBodyId = FrameBodyId;
		PreviousCenter = FrameCenter;
		PreviousRight = FrameRight;
		PreviousUp = FrameUp;
		PreviousForward = FrameForward;
		PreviousBaseRadius = FrameBaseRadius;
		PreviousSpinX = FrameSpinX; PreviousSpinY = FrameSpinY; PreviousSpinZ = FrameSpinZ;
		PreviousRenderRadius = CurrentRadius;
		PreviousRadius = CurrentRadius;
		// Parallel transport the tangent axis. Rebuilding it from global north creates polar flips.
		var right = FrameRight;
		if ( FrameReady )
		{
			var axis = cross( FrameUp, up );
			float cosine = clamp( dot( FrameUp, up ), -1f, 1f );
			if ( cosine > -0.9999f ) right += cross( axis, right ) + cross( axis, cross( axis, right ) ) / (1f + cosine);
		}
		right -= up * dot( right, up );
		if ( right.Length < 0.0001f ) right = cross( up, abs( up.z ) < 0.9f ? new Vector3( 0f, 0f, 1f ) : new Vector3( 1f, 0f, 0f ) );
		FrameCenter = center;
		FrameBodyId = body.IsValid() ? body.BodyId : 0;
		FrameRight = right.Normal;
		FrameUp = up;
		FrameForward = cross( FrameRight, FrameUp ).Normal;
		FrameBaseRadius = radius;
		FrameSpinX = body.IsValid() ? body.SpinX : new Vector3( 1f, 0f, 0f );
		FrameSpinY = body.IsValid() ? body.SpinY : new Vector3( 0f, 1f, 0f );
		FrameSpinZ = body.IsValid() ? body.SpinZ : new Vector3( 0f, 0f, 1f );
		FrameReady = true;
		CurrentRadius = Bend > 0.00001f ? radius / Bend : 0f;
		Camera.CurvatureRadius = CurrentRadius / Isl.Inch;
		PlanetRenderBridge.SetFrame( radius, CurrentRadius, FrameRight, FrameUp, FrameForward,
			PlanetSpace.FrameVector( PlanetSpace.Frame(), PlanetSpace.CanonicalSunDirection ) );
	}
	protected override Vector3 OnUpAt( Vector3 position, out float weight )
	{
		weight = 1f;
		var render = Isl.FromSbox( position );
		var canonical = PlanetSpace.WorldToCanonical( render );
		var body = PlanetSpace.ActiveBody();
		var up = body.IsValid() ? body.UpAt( canonical ) : (canonical + new Vector3( 0f, max( PlanetRadius, 10f ), 0f )).Normal;
		return Isl.DirToSbox( PlanetSpace.CanonicalDirectionToWorld( canonical, up ) );
	}
}
