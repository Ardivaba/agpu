using static Sandbox.Gpu.Glsl;

/// <summary>
/// Ringgate's fighter. Physical poses and velocity stay in canonical inertial metres; the observer's flat/curved
/// presentation is applied only to rendering and the camera. F boards/lands, C changes view.
/// </summary>
[Title( "Island Starfighter" ), Category( "Island" ), Icon( "rocket_launch" ), Order( -20 ), RenderOrder( 35 )]
public sealed partial class IslandShip : GpuComponent
{
	[Property] public DataTexture Meshes { get; set; } = "models/ship/ships.bin";
	[Property] public Vector2 ParkXZ { get; set; } = new Vector2( 60f, 59f );
	[Property] public float ParkYaw { get; set; } = 3.14159265f;
	[Property] public int ParkBodyId { get; set; } = -1;
	/// <summary>The least chart height of the ground the ship parks on (a city's park stands over the sea on its own ground).</summary>
	[Property] public float ParkHeight { get; set; } = -1000f;
	[Property] public float Sensitivity { get; set; } = 0.12f;
	[Property] public bool ShowControls { get; set; } = true;
	[State] public bool Ready;
	[State] public bool Piloting;
	[State] public bool Chase;
	[State] public Vector3 FlightPosition;
	[State] public Vector3 FlightForward;
	[State] public Vector3 FlightUp;
	[State] public Vector3 Velocity;
	[State] public Vector3 OrbitalVelocity;
	[State] public int LastSolarTick = -1;
	[State] public float FastBoost = 1f;
	[State] public Vector3 PreviousPosition;
	[State] public Vector3 PreviousForward;
	[State] public Vector3 PreviousUp;
	[State] public Vector3 Turn;
	[State] public Vector3 AngularAcceleration;
	[State] public Vector2 MouseRate;
	[State] public Vector2 Spool;
	[State] public float Blend;
	[State] public float LastRadius;
	[State] public int BodyId;
	[State] public GameObject BodyObject;
	[State] public Vector3 BodyCenter;
	[State] public float Altitude;
	[State] public Vector3 LandedFeet;
	[State] public float LandedYaw;
	[State] public Vector3 LandedCanonicalFeet;
	[State] public Vector3 LandedHeading;
	[State] public int LandingTick = -1;
	[Local] public Vector3 DisplayPosition;
	[Local] public Vector3 DisplayForward;
	[Local] public Vector3 DisplayUp;
	[Local] public Vector3 CameraEye;
	[Local] public Vector3 CameraLocal;
	[Local] public Vector3 CameraForward;
	[Local] public Vector3 CameraUp;
	[Local] public Vector3 CameraLag;
	[Local] public Vector3 CameraLagVelocity;
	[Local] public float SolarVisibility = 1f;
	[Local] public int RenderBodyId;

	public const float ModelMetres = 10f;
	const float Clearance = 3.3f;
	public static Vector3 CockpitEye => new Vector3( 0f, 0.112f, 0.055f );
	static Vector3 ChaseEye => new Vector3( 0f, 0.72f, -3.1f );

	public static float SimulationRadius()
	{
		var body = PlanetSpace.ActiveBody();
		return body.IsValid() ? body.SafeRadius() : 1300f;
	}

	static float Key( int key ) => sgKeyDown( key ) ? 1f : 0f;
	public static Vector3 Frame( Vector3 v, Vector3 forward, Vector3 up ) => cross( forward, up ).Normal * v.x + up * v.y + forward * v.z;
	public static Vector3 InFrame( Vector3 v, Vector3 forward, Vector3 up ) => new Vector3( dot( v, cross( forward, up ).Normal ), dot( v, up ), dot( v, forward ) );

	void ResetPose()
	{
		var body = ParkBodyId >= 0 ? PlanetSpace.FindBody( ParkBodyId ) : PlanetSpace.SceneBody();
		if ( !body.IsValid() ) body = PlanetSpace.ActiveBody();
		if ( !body.IsValid() ) return;
		var chart = new Vector3( ParkXZ.x, 0f, ParkXZ.y );
		float parkGround = PlanetGeography.HeightOn( body, body.ToCanonical( chart ) );
		chart.y = max( body.HasOcean ? max( parkGround, 0f ) : parkGround, ParkHeight ) + Clearance;
		FlightPosition = body.ToCanonical( chart );
		FlightForward = body.DirectionToCanonical( chart, new Vector3( sin( ParkYaw ), 0f, cos( ParkYaw ) ) ).Normal;
		FlightUp = body.UpAt( FlightPosition );
		Velocity = Vector3.Zero;
		OrbitalVelocity = body.LinearVelocity + cross( body.AngularVelocity, FlightPosition - body.Center );
		FastBoost = 1f;
		BodyId = body.BodyId; BodyObject = body.GameObject; BodyCenter = body.Center; LastRadius = body.SafeRadius();
		Ready = true;
		PreviousPosition = FlightPosition;
		PreviousForward = FlightForward;
		PreviousUp = FlightUp;
	}

	protected override void OnFixedUpdate()
	{
		ApplySolarFrame();
		if ( !Ready ) ResetPose();
		if ( !Ready ) return;
		PreviousPosition = FlightPosition;
		PreviousForward = FlightForward;
		PreviousUp = FlightUp;
		var player = Scene.First<IslandPlayer>();
		if ( !Piloting )
		{
			Spool = Vector2.Zero;
			FastBoost = 1f;
			if ( player.IsValid() && player.Placed && sgKeyPressed( 70 ) > 0.5f )
			{
				var walker = SolarWorld.PlayerObserver( player );
				if ( (walker - FlightPosition).Length < 14f )
				{
					Piloting = true;
					Chase = false;
					Blend = 0f;
					Turn = Vector3.Zero;
					MouseRate = Vector2.Zero;
				}
			}
			return;
		}
		var body = PlanetSpace.NearestBody( FlightPosition );
		if ( !body.IsValid() ) { Velocity = Vector3.Zero; return; }
		BodyId = body.BodyId; BodyObject = body.GameObject; BodyCenter = body.Center; LastRadius = body.SafeRadius();
		if ( sgKeyPressed( 67 ) > 0.5f ) Chase = !Chase;
		var autopilot = GameObject.Get<WorldZShipAutopilot>();
		bool automatic = autopilot.IsValid() && autopilot.Engaged;
		bool land = sgKeyPressed( 70 ) > 0.5f || (automatic && autopilot.RequestLanding && BodyId == autopilot.TargetBodyId);
		// One ground query at the start pose serves landing and the manual altitude (the pose and body are unchanged
		// between them), so the flight program expands HeightOn once here instead of twice.
		float startGround = body.HasSurface ? PlanetGeography.HeightOn( body, FlightPosition ) : 0f;
		if ( land && TryLand( body, startGround ) ) return;
		if ( autopilot.IsValid() && autopilot.CancelTick == Time.Tick )
		{
			// Manual takeover must not inherit interplanetary cruise speed, like releasing B/N.
			float speed = 6f + 0.45f * clamp( Altitude, 0f, 2500f );
			Velocity *= min( 1f, speed / max( Velocity.Length, 0.001f ) );
			FastBoost = 1f; Spool = Vector2.Zero; Turn = Vector3.Zero; MouseRate = Vector2.Zero;
		}
		float dt = MathF.Min( Time.Delta, 0.05f );
		var f = FlightForward;
		var u = FlightUp;
		if ( automatic ) AutopilotFlightInput( dt, autopilot, ref f, ref u );
		else ManualFlightInput( dt, body, startGround, ref f, ref u );
		AdvanceFlight( dt, body, ref f, ref u, automatic );
	}

	public void ApplySolarFrame()
	{
		if ( LastSolarTick == Time.Tick ) return;
		LastSolarTick = Time.Tick;
		if ( !Ready ) return;
		var body = BodyObject.Get<PlanetBody>();
		var rebase = SolarWorld.Rebase();
		var carry = SolarWorld.ShipCarry( this, body, Time.Delta );
		var before = FlightPosition - rebase;
		FlightPosition = (FlightPosition - rebase) + carry;
		PreviousPosition = (PreviousPosition - rebase) + carry;
		DisplayPosition = (DisplayPosition - rebase) + carry;
		LandedCanonicalFeet -= rebase;
		BodyCenter -= rebase;
		if ( body.IsValid() && body.Active )
		{
			LandedCanonicalFeet += body.SurfaceCarry( LandedCanonicalFeet );
			BodyCenter = body.Center;
		}
		if ( Time.Delta > 0f ) OrbitalVelocity = carry / Time.Delta;
		// Small, fast moons can cross an entire ship in one orbit tick. Sweep their relief
		// envelope in relative coordinates before the ordinary thrust/terrain integration.
		// Larger worlds already move much less than the ship's clearance per tick.
		if ( Piloting )
		{
			foreach ( var candidate in Scene.All<PlanetBody>() )
			{
				if ( !candidate.Active || candidate.SafeRadius() > 64f ) continue;
				float fraction;
				var relativeMove = carry - candidate.CenterDelta;
				float envelope = candidate.SafeRadius() + candidate.SurfaceHeightLimit + Clearance;
				if ( !SolarWorld.SweepSphere( before - candidate.PreviousCenter, relativeMove, envelope, out fraction ) ) continue;
				var normal = (before - candidate.PreviousCenter + relativeMove * fraction).Normal;
				FlightPosition = candidate.Center + normal * envelope;
				PreviousPosition = FlightPosition;
				OrbitalVelocity = candidate.LinearVelocity;
				Velocity -= normal * min( dot( Velocity, normal ), 0f );
			}
		}
	}

	void ManualFlightInput( float dt, PlanetBody body, float startGround, ref Vector3 f, ref Vector3 u )
	{
		var rawRate = new Vector2( -iMouseDelta.y * 0.12f, iMouseDelta.x * 0.16f ) * (Sensitivity / 0.12f) / MathF.Max( dt, 0.004f ) * 0.01f;
		MouseRate = mix( MouseRate, rawRate, 1f - exp( -dt * 6f ) );
		var target = new Vector3( Key( 68 ) - Key( 65 ), MouseRate.x + (Key( 40 ) - Key( 38 )) * 0.6f, MouseRate.y + Key( 69 ) - Key( 81 ) );
		target.x *= 0.45f;
		target = clamp( target, -new Vector3( 0.52f, 0.8f, 1.25f ), new Vector3( 0.52f, 0.8f, 1.25f ) );
		var before = Turn;
		Turn = mix( Turn, target, 1f - exp( -dt * 2.2f ) );
		AngularAcceleration = mix( AngularAcceleration, (Turn - before) / MathF.Max( dt, 0.001f ), 1f - exp( -dt * 3f ) );
		var right = cross( f, u ).Normal;
		f = (f * cos( Turn.x * dt ) + right * sin( Turn.x * dt )).Normal;
		var pitched = (f * cos( Turn.y * dt ) + u * sin( Turn.y * dt )).Normal;
		u = (u * cos( Turn.y * dt ) - f * sin( Turn.y * dt )).Normal;
		f = pitched;
		u = (u * cos( Turn.z * dt ) + cross( f, u ).Normal * sin( Turn.z * dt )).Normal;
		var chart = body.ToChart( FlightPosition );
		float floor = startGround;
		if ( body.HasOcean ) floor = max( floor, 0f );
		Altitude = chart.y - floor;
		// Keep the ordinary thrust/spool dynamics underneath B/N's temporary travel-speed multiplier.
		// Removing the previous multiplier before integration makes release immediate, with no stored boost momentum.
		Velocity /= MathF.Max( FastBoost, 1f );
		float cruise = 6f + 0.45f * Math.Clamp( Altitude, 0f, 2500f );
		float shift = 1f + 3f * Key( 16 );
		float main = (Key( 87 ) - Key( 83 ) * 0.6f) * shift;
		Spool.x = mix( Spool.x, main, 1f - exp( -dt * (abs( main ) > abs( Spool.x ) ? 1.8f : 3f) ) );
		Spool.y = mix( Spool.y, Key( 32 ) - Key( 17 ), 1f - exp( -dt * 4f ) );
		var acceleration = (f * Spool.x + u * Spool.y * 0.5f) * cruise * 0.8f - Velocity * 0.8f * (1f - 0.6f * MathF.Min( abs( Spool.x ), 1f ));
		Velocity += acceleration * dt;
		FastBoost = Key( 78 ) > 0f ? 400f / shift : Key( 66 ) > 0f ? 40f / shift : 1f;
		Velocity *= FastBoost;
	}

	void AutopilotFlightInput( float dt, WorldZShipAutopilot autopilot, ref Vector3 f, ref Vector3 u )
	{
		Velocity = autopilot.CommandVelocity;
		FastBoost = 1f;
		Spool = Vector2.Zero;
		Turn = Vector3.Zero;
		MouseRate = Vector2.Zero;
		AngularAcceleration = Vector3.Zero;
		var desired = autopilot.CommandForward;
		if ( desired.Length > 0.001f )
		{
			desired = desired.Normal;
			var axis = cross( f, desired );
			float cosine = clamp( dot( f, desired ), -1f, 1f );
			if ( axis.Length > 0.00001f || cosine < 0f )
			{
				axis = axis.Length > 0.00001f ? axis.Normal : u;
				float angle = min( atan( cross( f, desired ).Length, cosine ), dt * 1.4f );
				f = TransportFlightVector( f, axis, cos( angle ), sin( angle ) );
				u = TransportFlightVector( u, axis, cos( angle ), sin( angle ) );
			}
		}
		var desiredUp = autopilot.CommandUp - f * dot( autopilot.CommandUp, f );
		if ( desiredUp.Length > 0.001f )
		{
			desiredUp = desiredUp.Normal;
			float roll = atan( dot( cross( u, desiredUp ), f ), clamp( dot( u, desiredUp ), -1f, 1f ) );
			roll = clamp( roll, -dt, dt );
			u = TransportFlightVector( u, f, cos( roll ), sin( roll ) );
		}
	}

	/// <summary>Both pilots use the same swept travel and terrain clearance; navigation supplies physical velocity.</summary>
	void AdvanceFlight( float dt, PlanetBody body, ref Vector3 f, ref Vector3 u, bool autopilot )
	{
		float flatAltitude = 160f, globeAltitude = 1000f;
		foreach ( var planet in Scene.All<IslandPlanet>() )
		{
			flatAltitude = planet.FlatAltitude;
			globeAltitude = planet.GlobeAltitude;
			break;
		}
		float remaining = dt;
		// The large guard bounds malformed externally supplied velocities; exhausted travel is never teleported.
		// The terrain query of every substep and the autopilot's final altitude share one HeightOn expansion: once the
		// travel is exhausted (or a body is lost) one more pass records the frame and, for the autopilot, the altitude.
		bool finished = false;
		int passes = 1;   // raised to 16385 by the first pass: a runtime trip count, never unrolled
		for ( int substep = 0; substep < passes; substep++ )
		{
			passes = 16385;
			bool closing = finished || substep >= 16384 || !(remaining > 0f);
			float height = 0f;
			if ( !closing )
			{
				body = PlanetSpace.NearestBody( FlightPosition );
				if ( !body.IsValid() ) { finished = true; continue; }
				float altitudeScale = SolarWorld.AltitudeScale( body );
				float assist = !autopilot && body.HasSurface ? 1f - smoothstep( flatAltitude * altitudeScale, MathF.Max( globeAltitude, flatAltitude + 1f ) * altitudeScale, body.AltitudeAt( FlightPosition ) ) : 0f;
				// Sphere distance is 1-Lipschitz. Half the clearance to every terrain envelope permits large
				// space steps while preventing a fast trajectory from jumping through a different planet.
				float envelope = 1e30f;
				foreach ( var candidate in Scene.All<PlanetBody>() )
				{
					if ( candidate.Active && candidate.HasSurface ) envelope = MathF.Min( envelope, candidate.AltitudeAt( FlightPosition ) - candidate.SurfaceHeightLimit - Clearance );
				}
				float stepDistance = MathF.Max( 4f, envelope * 0.5f );
				// Recompute the angular bound after every step, including steep approaches to tiny bodies.
				if ( assist > 0f ) stepDistance = MathF.Min( stepDistance, MathF.Max( (FlightPosition - body.Center).Length, 1f ) * 0.02f );
				float step = MathF.Min( remaining, stepDistance / MathF.Max( Velocity.Length, 0.001f ) );
				var p = FlightPosition;
				var v = Velocity;
				FollowSurface( body.Center, assist, step, ref p, ref f, ref u, ref v );
				FlightPosition = p;
				Velocity = v;
				remaining = MathF.Max( remaining - step, 0f );
				body = PlanetSpace.NearestBody( FlightPosition );
				if ( !body.IsValid() ) { finished = true; continue; }
				if ( !body.HasSurface ) continue; // Gas giants have cloud layers to fly through, not a solid sphere at cloud-top radius.
				height = body.AltitudeAt( FlightPosition );
				// Terrain is clamped to MaximumHeight; the authored land's analytic maximum is below 24 m.
				// Above that bound no expensive geography or chart lookup is needed for collision.
				if ( height > body.SurfaceHeightLimit + Clearance ) continue;
			}
			else
			{
				if ( body.IsValid() ) { BodyId = body.BodyId; BodyObject = body.GameObject; BodyCenter = body.Center; LastRadius = body.SafeRadius(); }
				if ( !autopilot || !body.IsValid() ) break;
				if ( !body.HasSurface ) { Altitude = body.AltitudeAt( FlightPosition ); break; }
			}
			float floor = PlanetGeography.HeightOn( body, FlightPosition );
			if ( closing )
			{
				Altitude = body.AltitudeAt( FlightPosition ) - (body.HasOcean ? max( floor, 0f ) : floor);
				break;
			}
			if ( body.HasOcean ) floor = max( floor, 0f );
			floor += Clearance;
			if ( height < floor )
			{
				var normal = body.UpAt( FlightPosition );
				FlightPosition = body.Center + normal * (body.SafeRadius() + floor);
				Velocity -= normal * MathF.Min( dot( Velocity, normal ), 0f );
			}
		}
		FlightForward = f.Normal;
		FlightUp = (u - f * dot( u, f )).Normal;
	}

	/// <summary>Carry the local flight frame around a body without levelling or removing intentional climb/roll.</summary>
	public static void FollowSurface( Vector3 center, float assist, float dt, ref Vector3 position, ref Vector3 forward, ref Vector3 up, ref Vector3 velocity )
	{
		var linear = position + velocity * dt;
		if ( assist <= 0f ) { position = linear; return; }
		var delta = position - center;
		float radius = delta.Length;
		if ( radius < 0.001f ) { position = linear; return; }
		var oldNormal = delta / radius;
		float radialSpeed = dot( velocity, oldNormal );
		var tangent = velocity - oldNormal * radialSpeed;
		float tangentSpeed = tangent.Length;
		if ( tangentSpeed < 0.0001f ) { position = linear; return; }
		float angle = tangentSpeed * dt / radius;
		var normal = (oldNormal * cos( angle ) + (tangent / tangentSpeed) * sin( angle )).Normal;
		// Full assist follows a sphere while retaining the exact signed radial displacement.
		var curved = center + normal * MathF.Max( radius + radialSpeed * dt, 0.001f );
		position = mix( linear, curved, assist );
		var nextNormal = (position - center).Normal;
		var axis = cross( oldNormal, nextNormal );
		float sine = axis.Length;
		if ( sine < 0.0000001f ) return;
		axis /= sine;
		float turn = atan( sine, clamp( dot( oldNormal, nextNormal ), -1f, 1f ) ) * assist;
		float c = cos( turn ), s = sin( turn );
		forward = TransportFlightVector( forward, axis, c, s );
		up = TransportFlightVector( up, axis, c, s );
		velocity = TransportFlightVector( velocity, axis, c, s );
	}

	public static Vector3 TransportFlightVector( Vector3 vector, Vector3 axis, float cosine, float sine )
	{
		return vector * cosine + cross( axis, vector ) * sine + axis * dot( axis, vector ) * (1f - cosine);
	}

	/// <summary>Read-only landing footprint shared by manual landing and the navigation survey.</summary>
	public static bool FindLandingPose( PlanetBody body, Vector3 position, Vector3 heading, out Vector3 parked, out Vector3 exitFeet, out Vector3 levelForward )
	{
		parked = Vector3.Zero; exitFeet = Vector3.Zero; levelForward = Vector3.Zero;
		if ( !body.IsValid() || !body.Active || !body.HasSurface || body.SafeRadius() < 20f ) return false;
		var chart = body.ToChart( position );
		var xz = new Vector2( chart.x, chart.z );
		var up = body.UpAt( position );
		var forward = heading - up * dot( heading, up );
		if ( forward.Length < 0.1f ) forward = body.DirectionToCanonical( chart, new Vector3( 0f, 0f, -1f ) );
		forward = forward.Normal;
		var side = cross( forward, up ).Normal;
		// Six ground probes through one HeightOn expansion: the touchdown point, then (at parking height above it)
		// the footprint's front, rear, right and left and the player's exit. The tests below are the same
		// read-only predicates as before; a failed touchdown probe still stops before the footprint.
		float ground = 0f, frontGround = 0f, rearGround = 0f, rightGround = 0f, leftGround = 0f, exitGround = 0f;
		var center = Vector3.Zero;
		var exitPoint = Vector3.Zero;
		// The trip count is raised to six by the first probe, so the loop is not a fixed-count unroll candidate.
		int probes = 1;
		for ( int probe = 0; probe < probes; probe++ )
		{
			// A centre-only test could park a wing inside a ridge. Check the landing footprint in both axes.
			// Survey and final landing sample the same physical footprint at parking height.
			var at = probe == 0 ? position : probe == 1 ? center + forward * 8f : probe == 2 ? center - forward * 8f
				: probe == 3 ? center + side * 10f : probe == 4 ? center - side * 10f : exitPoint;
			float height = PlanetGeography.HeightOn( body, at );
			if ( probe == 0 )
			{
				ground = height;
				if ( body.HasOcean && ground < 0.25f ) return false;
				center = body.Center + up * (body.SafeRadius() + ground + Clearance);
				exitPoint = center + side * 7f + forward;
				probes = 6;
			}
			else if ( probe == 1 ) frontGround = height;
			else if ( probe == 2 ) rearGround = height;
			else if ( probe == 3 ) rightGround = height;
			else if ( probe == 4 ) leftGround = height;
			else exitGround = height;
		}
		// Land on dry open ground, keeping the ship and the player's exit clear of large placed props (scene entities: on
		// the body they are authored on).
		foreach ( var prop in Scene.All<Prop>() )
		{
			if ( !body.AuthoredLand || prop.CollisionRadius <= 0f ) continue;
			var p = Isl.FromSbox( prop.WorldPosition );
			if ( (new Vector2( p.x, p.z ) - xz).Length < prop.CollisionRadius + 10f ) return false;
		}
		float high = MathF.Max( MathF.Max( frontGround, rearGround ), MathF.Max( rightGround, leftGround ) );
		float low = MathF.Min( MathF.Min( frontGround, rearGround ), MathF.Min( rightGround, leftGround ) );
		if ( high > ground + 2f || low < ground - 3f ) return false;
		var exit = body.ToChart( exitPoint );
		if ( (body.HasOcean && exitGround < 0.15f) || abs( exitGround - ground ) > 3f ) return false;
		foreach ( var prop in Scene.All<Prop>() )
		{
			if ( !body.AuthoredLand || prop.CollisionRadius <= 0f ) continue;
			var p = Isl.FromSbox( prop.WorldPosition );
			if ( (new Vector2( p.x, p.z ) - new Vector2( exit.x, exit.z )).Length < prop.CollisionRadius + 1.5f ) return false;
		}
		parked = center;
		exitFeet = body.Center + body.UpAt( exitPoint ) * (body.SafeRadius() + exitGround);
		levelForward = forward;
		return true;
	}

	bool TryLand( PlanetBody body, float ground )
	{
		if ( !body.IsValid() || !body.HasSurface || Velocity.Length > 35f ) return false;
		if ( body.AltitudeAt( FlightPosition ) - ground > 45f ) return false;
		Vector3 parked, exitFeet, forward;
		if ( !FindLandingPose( body, FlightPosition, FlightForward, out parked, out exitFeet, out forward ) ) return false;
		var up = body.UpAt( parked );
		var side = cross( forward, up ).Normal;
		var exit = body.ToChart( exitFeet );
		FlightPosition = parked;
		FlightForward = forward;
		FlightUp = up;
		PreviousPosition = FlightPosition;
		PreviousForward = FlightForward;
		PreviousUp = FlightUp;
		Velocity = Vector3.Zero;
		FastBoost = 1f;
		LandedFeet = exit;
		LandedCanonicalFeet = exitFeet;
		LandedHeading = (-side - body.UpAt( exitFeet ) * dot( -side, body.UpAt( exitFeet ) )).Normal;
		var localHeading = body.DirectionToChart( exit, LandedHeading );
		LandedYaw = atan( localHeading.x, localHeading.z );
		LandingTick = Time.Tick;
		Piloting = false;
		return true;
	}

	public Vector3 ChartPosition()
	{
		var body = BodyObject.Get<PlanetBody>();
		return body.IsValid() ? body.ToChart( FlightPosition ) : LandedFeet;
	}

	float PlanetSunVisibility( Vector3 canonical )
	{
		var sun = PlanetSpace.SunDirectionAt( canonical );
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active || body.Kind == 4 ) continue;
			var delta = canonical - body.Center;
			float b = dot( delta, sun );
			float r = body.SafeRadius();
			var perpendicular = delta - sun * b;
			if ( b < 0f && dot( perpendicular, perpendicular ) < r * r ) return 0f;
		}
		return 1f;
	}

	/// <summary>Interpolate a surface-following pose along the body, rather than through the chord below it.</summary>
	public static Vector3 BlendFlightPosition( Vector3 previous, Vector3 current, Vector3 center, float alpha, float follow )
	{
		if ( alpha <= 0f ) return previous;
		if ( alpha >= 1f ) return current;
		var linear = mix( previous, current, alpha );
		var step = current - previous;
		if ( follow <= 0f || dot( step, step ) == 0f ) return linear;
		var from = previous - center;
		var to = current - center;
		float r0 = from.Length, r1 = to.Length;
		if ( min( r0, r1 ) < 0.0001f ) return linear;
		var u = from / r0;
		var v = to / r1;
		float cosine = clamp( dot( u, v ), -1f, 1f );
		var tangent = v - u * cosine;
		float sine = tangent.Length;
		Vector3 direction;
		if ( sine > 0.00001f )
		{
			float angle = atan( sine, cosine ) * alpha;
			direction = u * cos( angle ) + tangent / sine * sin( angle );
		}
		else if ( cosine > 0f ) direction = mix( u, v, alpha ).Normal;
		else
		{
			// Exactly antipodal endpoints have no unique shortest arc. Choose a finite, stable plane.
			var axis = abs( u.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f );
			var side = cross( axis, u ).Normal;
			direction = u * cos( 3.14159265f * alpha ) + side * sin( 3.14159265f * alpha );
		}
		return mix( linear, center + direction * mix( r0, r1, alpha ), clamp( follow, 0f, 1f ) );
	}

	Vector3 InterpolatedPosition( float alpha )
	{
		var body = BodyObject.Get<PlanetBody>();
		if ( !body.IsValid() || !body.HasSurface ) return mix( PreviousPosition, FlightPosition, alpha );
		float flatAltitude = 160f, globeAltitude = 1000f;
		var planet = Scene.First<IslandPlanet>();
		if ( planet.IsValid() ) { flatAltitude = planet.FlatAltitude; globeAltitude = planet.GlobeAltitude; }
		float scale = SolarWorld.AltitudeScale( body );
		float altitude = max( (PreviousPosition - body.Center).Length, (FlightPosition - body.Center).Length ) - body.SafeRadius();
		// Match physical surface assistance, independently of U/editor presentation overrides.
		// Distant endpoints or a switch to another body naturally retain the inertial linear path.
		float follow = 1f - smoothstep( flatAltitude * scale, max( globeAltitude, flatAltitude + 1f ) * scale, altitude );
		return BlendFlightPosition( PreviousPosition, FlightPosition, body.Center, alpha, follow );
	}

	protected override void OnUpdate()
	{
		if ( !Ready ) return;
		float a = Math.Clamp( Time.TickAlpha, 0f, 1f );
		DisplayPosition = InterpolatedPosition( a );
		DisplayForward = mix( PreviousForward, FlightForward, a ).Normal;
		DisplayUp = mix( PreviousUp, FlightUp, a ).Normal;
		SolarVisibility = PlanetSunVisibility( DisplayPosition );
		// During body-selection hysteresis the cockpit must share the camera's presentation map.
		RenderBodyId = Piloting ? PlanetSpace.Frame().ObserverBodyId : BodyId;
		// Per-view Unrolled remapping happens in ShipMesh; the simulation camera never inherits an editor override.
		WorldPosition = Isl.ToSbox( PlanetSpace.BodyToWorld( RenderBodyId, DisplayPosition ) );
		WorldRotation = PlanetSpace.CameraRotation( PlanetSpace.BodyDirectionToWorld( RenderBodyId, DisplayPosition, DisplayForward ), PlanetSpace.BodyDirectionToWorld( RenderBodyId, DisplayPosition, DisplayUp ) );
		if ( Piloting ) UpdateCamera();
		if ( ShowControls ) DrawControls();
	}

	void UpdateCamera()
	{
		float dt = MathF.Min( Time.FrameDelta, 0.05f );
		Blend = Math.Clamp( Blend + (Chase ? dt : -dt) / 1.15f, 0f, 1f );
		float e = Blend * Blend * (3f - 2f * Blend);
		e = e * e * (3f - 2f * e);
		var lift = new Vector3( 0f, 0.9f, -0.6f );
		var eye = mix( mix( CockpitEye, lift, e ), mix( lift, ChaseEye, e ), e );
		var look = mix( new Vector3( 0f, 0f, 1f ), (new Vector3( 0f, 0.1f, 1.6f ) - ChaseEye).Normal, e ).Normal;
		CameraLagVelocity += (25f * (-Turn * new Vector3( 0.18f, 0.2f, 0.28f ) - CameraLag) - 10f * CameraLagVelocity) * dt;
		CameraLag += CameraLagVelocity * dt;
		eye += new Vector3( 0f, -Spool.y * 0.14f, -Spool.x * 0.2f ) * smoothstep( 0.3f, 1f, Blend );
		eye = CameraTurn( eye, CameraLag * smoothstep( 0.3f, 1f, Blend ) );
		look = CameraTurn( look, CameraLag );
		var up = CameraTurn( new Vector3( 0f, 1f, 0f ), CameraLag );
		CameraLocal = eye;
		var canonicalEye = DisplayPosition + Frame( eye, DisplayForward, DisplayUp ) * ModelMetres;
		CameraEye = PlanetSpace.CanonicalToWorld( canonicalEye );
		CameraForward = PlanetSpace.CanonicalDirectionToWorld( canonicalEye, Frame( look, DisplayForward, DisplayUp ) ).Normal;
		CameraUp = PlanetSpace.CanonicalDirectionToWorld( canonicalEye, Frame( up, DisplayForward, DisplayUp ) ).Normal;
		float focal = mix( 1.6f, 1.45f, e ) / (1f + 0.12f * MathF.Max( Spool.x - 1f, 0f ) / 3f * e);
		Camera.Set( Isl.ToSbox( CameraEye ), PlanetSpace.CameraRotation( CameraForward, CameraUp ), 2f * atan( 1f / focal ) * 57.29578f, 0.5f, 4e10f );
		PrepareHullCache( eye, look, up, focal );
	}

	static Vector3 CameraTurn( Vector3 v, Vector3 a )
	{
		var c = cos( a );
		var s = sin( a );
		v = new Vector3( v.x * c.z + v.y * s.z, v.y * c.z - v.x * s.z, v.z );
		v = new Vector3( v.x, v.y * c.y + v.z * s.y, v.z * c.y - v.y * s.y );
		return new Vector3( v.x * c.x + v.z * s.x, v.y, v.z * c.x - v.x * s.x );
	}

	void DrawControls()
	{
		var player = Scene.First<IslandPlayer>();
		if ( !Piloting && (!player.IsValid() || (player.CanonicalFeet - FlightPosition).Length > 18f) ) return;
		Ui.Begin();
		var style = UiStyle.Text with { FontSize = 18f, FontColor = new Color( 0.75f, 0.95f, 0.87f ), TextAlign = TextAlign.MiddleCenter };
		var screen = Ui.Screen;
		if ( Piloting )
		{
			Ui.Text( new Rect( 20f, screen.Height - 72f, screen.Width - 40f, 26f ), "W/S thrust   Space/Ctrl lift   A/D yaw   Q/E roll   Shift boost   B fast   N 10x B   C camera   U flat", style );
			var lights = GameObject.Get<WorldVehicleLights>();
			bool lit = lights.IsValid() && lights.SwitchedOn;
			Ui.Text( new Rect( 20f, screen.Height - 44f, screen.Width - 40f, 26f ), $"{Velocity.Length:0} m/s   Altitude {Altitude:0} m   L lights {(lit ? "ON" : "OFF")}   F land below 45 m   Y autopilot to target", style );
		}
		else Ui.Text( new Rect( 20f, screen.Height - 64f, screen.Width - 40f, 32f ), "F  BOARD STARFIGHTER", style );
		Ui.End();
	}
}
