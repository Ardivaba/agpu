using static Sandbox.Gpu.Glsl;

/// <summary>Body-relative navigation commands for the ship's existing physical movement and landing controller.</summary>
[Title( "Ship autopilot" ), Category( "Island" ), Icon( "flight_land" ), Order( -21 )]
public sealed class WorldZShipAutopilot : GpuComponent
{
	[State] public bool Engaged;
	[State] public int Phase;
	[State] public int TargetBodyId = -1;
	[State] public GameObject TargetObject;
	[State] public Vector3 CommandVelocity;
	[State] public Vector3 InertialVelocity;
	[State] public Vector3 CommandForward;
	[State] public Vector3 CommandUp;
	[State] public bool RequestLanding;
	[State] public int CancelTick = -1;
	[State] public float NoticeUntil;
	[State] public Vector3 ArrivalDirection;
	[State] public Vector3 ArrivalHeading;
	[State] public Vector3 SiteDirection;
	[State] public Vector3 SiteHeading;
	[State] public float SiteHeight;
	[State] public bool SiteReady;
	[State] public bool SiteValidated;
	[State] public bool LandingUnavailable;
	[State] public int SurveyIndex;
	[State] public int LandingRetries;
	[State] public float LandingWait;
	[State] public GameObject DepartureObject;
	[State] public Vector3 DepartureDirection;
	[State] public float InitialRange;
	[State] public float Elapsed;
	[State] public float RemainingDistance;
	[State] public uint HeldAtEngage;

	static Vector3 Unit( Vector3 value, Vector3 fallback ) => dot( value, value ) > 1e-8f ? value.Normal : fallback;
	static Vector3 Tangent( Vector3 normal, Vector3 hint )
	{
		var projected = hint - normal * dot( hint, normal );
		if ( dot( projected, projected ) < 1e-6f )
		{
			var axis = abs( normal.y ) < 0.8f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 1f, 0f, 0f );
			projected = axis - normal * dot( axis, normal );
		}
		return projected.Normal;
	}
	static uint HeldFlightKeys()
	{
		return (sgKeyDown( 87 ) ? 1u : 0u) | (sgKeyDown( 83 ) ? 2u : 0u)
			| (sgKeyDown( 65 ) ? 4u : 0u) | (sgKeyDown( 68 ) ? 8u : 0u)
			| (sgKeyDown( 81 ) ? 16u : 0u) | (sgKeyDown( 69 ) ? 32u : 0u)
			| (sgKeyDown( 32 ) ? 64u : 0u) | (sgKeyDown( 17 ) ? 128u : 0u)
			| (sgKeyDown( 38 ) ? 256u : 0u) | (sgKeyDown( 40 ) ? 512u : 0u)
			| (sgKeyDown( 16 ) ? 1024u : 0u) | (sgKeyDown( 66 ) ? 2048u : 0u)
			| (sgKeyDown( 78 ) ? 4096u : 0u) | (sgKeyDown( 70 ) ? 8192u : 0u);
	}
	void Stop( int phase )
	{
		// Only relinquishing an active flight needs the manual-speed handoff. A
		// rejected Y request must leave the player's thrust, spool and boost intact.
		if ( Engaged ) CancelTick = Time.Tick;
		Engaged = false;
		RequestLanding = false;
		Phase = phase;
		NoticeUntil = Time.Now + 6f;
	}
	static bool CanLand( PlanetBody body ) => body.HasSurface && body.SafeRadius() >= 20f;
	static float ApproachHeight( PlanetBody body )
	{
		if ( !body.HasSurface ) return max( 40f, body.SafeRadius() * 0.012f );
		return body.SurfaceHeightLimit + clamp( body.SafeRadius() * 0.35f, 45f, 600f );
	}
	static float AvoidanceRadius( PlanetBody body )
	{
		float terrain = body.HasSurface ? body.SurfaceHeightLimit : 0f;
		return body.SafeRadius() + terrain + max( 12f, min( body.SafeRadius() * 0.04f, 80f ) );
	}
	bool FineTerrainReady( PlanetBody body )
	{
		var geography = Scene.First<PlanetGeography>();
		return geography.IsValid() && geography.Ready && geography.GroundBody == body.BodyId && geography.DetailBlend >= 0.999f;
	}
	void Begin( IslandShip ship, PlanetBody target, Vector3 position )
	{
		TargetBodyId = target.BodyId;
		TargetObject = target.GameObject;
		ArrivalDirection = Unit( position - target.Center, new Vector3( 0f, 1f, 0f ) );
		ArrivalHeading = Tangent( ArrivalDirection, ship.FlightForward );
		SiteDirection = ArrivalDirection;
		SiteHeading = ArrivalHeading;
		SiteHeight = 0f;
		SiteReady = false;
		SiteValidated = false;
		LandingUnavailable = !CanLand( target );
		SurveyIndex = 0;
		LandingRetries = 0;
		LandingWait = 0f;
		InitialRange = max( (target.Center - position).Length - target.SafeRadius(), 0f );
		Elapsed = 0f;
		HeldAtEngage = HeldFlightKeys();
		RemainingDistance = InitialRange;
		RequestLanding = false;
		Engaged = true;
		Phase = 2;
		NoticeUntil = 0f;
		CommandForward = ship.FlightForward;
		CommandUp = ship.FlightUp;
		CommandVelocity = ship.Velocity / max( ship.FastBoost, 1f );
		InertialVelocity = CommandVelocity + ship.OrbitalVelocity;
		var departure = PlanetSpace.NearestBody( position );
		DepartureObject = departure.IsValid() ? departure.GameObject : GameObject.None;
		if ( departure.IsValid() && departure.BodyId != target.BodyId
			&& departure.AltitudeAt( position ) < ApproachHeight( departure ) )
		{
			DepartureDirection = departure.UpAt( position );
			Phase = 1;
		}
	}

	/// <summary>One candidate per tick, first near the visible hemisphere and then across the complete body.
	/// Returns the footprint to test; SurveyFound applies a pose that passed.</summary>
	bool SurveyCandidate( PlanetBody target, out Vector3 at, out Vector3 heading )
	{
		at = Vector3.Zero; heading = Vector3.Zero;
		if ( SiteReady || LandingUnavailable ) return false;
		if ( SurveyIndex >= 400 ) { LandingUnavailable = true; return false; }
		int index = SurveyIndex;
		SurveyIndex++;
		var right = cross( ArrivalHeading, ArrivalDirection ).Normal;
		var direction = ArrivalDirection;
		if ( index > 0 && index < 128 )
		{
			float angle = 1.22f * sqrt( index / 127f ), azimuth = index * 2.39996323f;
			direction = ArrivalDirection * cos( angle ) + (ArrivalHeading * cos( azimuth ) + right * sin( azimuth )) * sin( angle );
		}
		else if ( index >= 128 && index < 384 )
		{
			float y = 1f - 2f * ((index - 128f + 0.5f) / 256f);
			float azimuth = index * 2.39996323f;
			direction = ArrivalDirection * y + (ArrivalHeading * cos( azimuth ) + right * sin( azimuth )) * sqrt( max( 1f - y * y, 0f ) );
		}
		else if ( index >= 384 && target.AuthoredLand )
		{
			// Authored land is an additional fallback, not the default destination for every trip there.
			int cell = index - 384;
			var chart = new Vector3( 45f + (cell % 4) * 10f, 0f, 40f + (cell / 4) * 10f );
			direction = target.UpAt( target.ToCanonical( chart ) );
		}
		heading = Tangent( direction, ArrivalHeading );
		at = target.Center + direction * target.SafeRadius();
		return true;
	}

	void SurveyFound( PlanetBody target, Vector3 parked, Vector3 forward )
	{
		SiteDirection = target.UpAt( parked );
		SiteHeading = forward;
		SiteHeight = target.AltitudeAt( parked );
		SiteReady = true;
		SiteValidated = FineTerrainReady( target );
	}

	/// <summary>Use the current physical bodies as obstacles; their centers already include this tick's orbit and rebase.</summary>
	Vector3 AvoidBodies( Vector3 position, Vector3 destination, PlanetBody target, float acceleration, ref Vector3 feedForward, out float speedLimit )
	{
		speedLimit = 1e30f;
		var delta = destination - position;
		float length = delta.Length;
		if ( length < 0.001f ) return destination;
		var ray = delta / length;
		float first = 1e30f;
		var obstacle = GameObject.None.Get<PlanetBody>();
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active || (Phase == 4 && body.BodyId == target.BodyId) ) continue;
			if ( Phase == 1 && body.GameObject == DepartureObject ) continue;
			float radius = AvoidanceRadius( body );
			var relative = position - body.Center;
			float distance = relative.Length;
			float clearance = distance - radius;
			if ( clearance >= 0f ) speedLimit = min( speedLimit, max( 35f, sqrt( clearance * 800f ) ) );
			float along = -dot( relative, ray );
			var closest = relative + ray * clamp( along, 0f, length );
			if ( distance > radius && (along <= 0f || dot( closest, closest ) >= radius * radius) ) continue;
			float entry = max( along - sqrt( max( radius * radius - dot( relative + ray * along, relative + ray * along ), 0f ) ), 0f );
			if ( entry >= first ) continue;
			first = entry;
			obstacle = body;
		}
		if ( !obstacle.IsValid() ) return destination;
		float shell = AvoidanceRadius( obstacle ) * 1.12f + 20f;
		// Braking distance alone is insufficient around a small moon: leave enough
		// lateral acceleration to follow the detour without cutting through its shell.
		speedLimit = min( speedLimit, sqrt( shell * acceleration ) * 0.55f );
		var normal = obstacle.UpAt( position );
		feedForward = obstacle.LinearVelocity;
		if ( (position - obstacle.Center).Length < shell - 2f ) return obstacle.Center + normal * shell;
		var tangent = Tangent( normal, destination - obstacle.Center );
		var next = normal * cos( 0.25f ) + tangent * sin( 0.25f );
		return obstacle.Center + next * shell;
	}

	void Guide( IslandShip ship, Vector3 position, Vector3 destination, Vector3 feedForward, Vector3 forward, Vector3 up, float speed, float acceleration, float dt )
	{
		var delta = destination - position;
		float distance = delta.Length;
		float approach = min( speed, min( sqrt( max( 2f * acceleration * distance, 0f ) ) * 0.65f, distance * 1.4f ) );
		var relativeVelocity = distance > 0.001f ? delta * (approach / distance) : Vector3.Zero;
		var owner = ship.BodyObject.Get<PlanetBody>();
		var carry = SolarWorld.ShipCarry( ship, owner, dt ) / max( dt, 0.0001f );
		// Limit physical acceleration, not a change in the selected orbital frame.
		// Read back actual movement so terrain collision cannot wind up a stale command.
		InertialVelocity = ship.Velocity / max( ship.FastBoost, 1f ) + ship.OrbitalVelocity;
		var desired = feedForward + relativeVelocity;
		var difference = desired - InertialVelocity;
		float change = difference.Length;
		if ( change > acceleration * dt ) difference *= acceleration * dt / max( change, 0.0001f );
		InertialVelocity += difference;
		CommandVelocity = InertialVelocity - carry;
		CommandForward = Unit( forward, ship.FlightForward );
		CommandUp = Tangent( CommandForward, up );
	}

	protected override void OnFixedUpdate()
	{
		var ship = GameObject.Get<IslandShip>();
		if ( !ship.IsValid() || !ship.Ready ) { if ( Engaged ) Stop( 8 ); return; }
		if ( Engaged && !ship.Piloting )
		{
			bool landed = RequestLanding;
			Stop( landed ? 5 : 7 );
			return;
		}
		if ( !ship.Piloting ) return;
		// Idle manual flight needs no orbital-frame or terrain navigation work.
		if ( !Engaged && sgKeyPressed( 89 ) <= 0.5f ) return;
		float dt = min( max( Time.Delta, 0.0001f ), 0.05f );
		var position = SolarWorld.ShipObserver( ship );
		bool started = false;
		if ( sgKeyPressed( 89 ) > 0.5f )
		{
			if ( Engaged ) { Stop( 7 ); return; }
			var hud = Scene.First<WorldNavigationHud>();
			var selected = hud.IsValid() && hud.VisibleCandidates > 0 ? PlanetSpace.FindBody( hud.FocusBodyId ) : GameObject.None.Get<PlanetBody>();
			if ( !selected.IsValid() || !selected.Active || selected.Kind == 4 )
			{
				// Do not display the previous destination when this acquisition failed.
				TargetObject = selected.IsValid() ? selected.GameObject : GameObject.None;
				TargetBodyId = selected.IsValid() ? selected.BodyId : -1;
				Stop( 8 );
				return;
			}
			Begin( ship, selected, position );
			started = true;
		}
		if ( !Engaged ) return;
		// Y takes over any thrust already held. A fresh flight input cancels immediately;
		// mouse movement used to acquire the target gets a short settling grace.
		uint held = HeldFlightKeys();
		HeldAtEngage &= held;
		if ( (held & ~HeldAtEngage) != 0u || (!started && Elapsed > 0.15f && dot( iMouseDelta, iMouseDelta ) > 0.25f) ) { Stop( 7 ); return; }
		var target = TargetObject.Get<PlanetBody>();
		if ( !target.IsValid() || !target.Active || target.BodyId != TargetBodyId || target.Kind == 4 ) { Stop( 8 ); return; }
		Elapsed += dt;
		if ( Elapsed > 240f && Phase != 6 ) { Stop( 8 ); return; }
		RemainingDistance = max( (position - target.Center).Length - target.SafeRadius(), 0f );
		// The survey, the approach validation and the final touchdown each test a landing footprint. They run in
		// this order within one tick through a single FindLandingPose call site (the stages below are the original
		// sequence, split where a footprint result is consumed), so the program expands the footprint test once.
		bool request = false;
		var requestAt = Vector3.Zero;
		var requestHeading = Vector3.Zero;
		if ( !LandingUnavailable && !SiteReady ) request = SurveyCandidate( target, out requestAt, out requestHeading );
		var direction = ArrivalDirection;
		var heading = ArrivalHeading;
		var destination = target.Center;
		var feedForward = target.LinearVelocity;
		float speed = 0f, acceleration = 0f, approachDistance = 0f, remaining = 0f;
		var desiredUp = ship.FlightUp;
		bool phase3 = false, phase4 = false;
		int stages = 1;   // raised to three by the first stage: a runtime trip count, never unrolled
		for ( int stage = 0; stage < stages; stage++ )
		{
			bool requested = request;
			request = false;
			bool found = false;
			Vector3 parked = Vector3.Zero, exit = Vector3.Zero, level = Vector3.Zero;
			if ( requested ) found = IslandShip.FindLandingPose( target, requestAt, requestHeading, out parked, out exit, out level );
			if ( stage == 0 )
			{
				stages = 3;
				if ( requested && found ) SurveyFound( target, parked, level );
				direction = SiteReady ? SiteDirection : ArrivalDirection;
				heading = SiteReady ? SiteHeading : ArrivalHeading;
				destination = target.Center + direction * (target.SafeRadius() + ApproachHeight( target ));
				feedForward = target.LinearVelocity;
				speed = clamp( InitialRange / 22f, 180f, 80000f );
				acceleration = clamp( InitialRange * 0.06f, 100f, 6000f );
				desiredUp = ship.FlightUp;
				RequestLanding = false;
				if ( Phase == 1 )
				{
					var departure = DepartureObject.Get<PlanetBody>();
					if ( !departure.IsValid() || (position - departure.Center).Length >= departure.SafeRadius() + ApproachHeight( departure ) - 4f ) Phase = 2;
					else
					{
						destination = departure.Center + DepartureDirection * (departure.SafeRadius() + ApproachHeight( departure ));
						feedForward = departure.LinearVelocity;
						speed = 180f; acceleration = 120f;
						desiredUp = Tangent( DepartureDirection, ship.FlightUp );
					}
				}
				approachDistance = (destination - position).Length;
				if ( Phase == 2 )
				{
					// Brake for the approach controller's lower acceleration before changing phase.
					// Otherwise a fast gas-giant transfer reaches final approach with too much momentum.
					speed = min( speed, sqrt( max( 160f * approachDistance, 0f ) ) * 0.65f );
					if ( approachDistance < clamp( target.SafeRadius() * 0.3f, 200f, 600f ) ) Phase = 3;
				}
				phase3 = Phase == 3;
				if ( phase3 )
				{
					speed = min( speed, 100f ); acceleration = 80f;
					desiredUp = direction;
					if ( CanLand( target ) && SiteReady && !SiteValidated && FineTerrainReady( target ) )
					{
						request = true;
						requestAt = target.Center + SiteDirection * target.SafeRadius();
						requestHeading = SiteHeading;
					}
				}
			}
			else if ( stage == 1 )
			{
				if ( phase3 )
				{
					if ( requested )
					{
						if ( found ) { SiteHeight = target.AltitudeAt( parked ); SiteHeading = level; SiteValidated = true; }
						else { SiteReady = false; SiteValidated = false; }
					}
					float relativeSpeed = (ship.Velocity + ship.OrbitalVelocity - target.LinearVelocity).Length;
					if ( approachDistance < max( 4f, target.SafeRadius() * 0.004f ) && relativeSpeed < 12f )
					{
						if ( LandingUnavailable ) { Phase = 6; NoticeUntil = Time.Now + 6f; }
						else if ( SiteReady && SiteValidated ) Phase = 4;
					}
				}
				phase4 = Phase == 4;
				if ( phase4 )
				{
					destination = target.Center + SiteDirection * (target.SafeRadius() + SiteHeight);
					speed = 38f; acceleration = 18f; desiredUp = SiteDirection;
					remaining = (destination - position).Length;
					if ( remaining < 12f && FineTerrainReady( target ) )
					{
						request = true;
						requestAt = destination;
						requestHeading = SiteHeading;
					}
				}
			}
			else if ( phase4 )
			{
				if ( requested )
				{
					if ( !found )
					{
						SiteReady = false; SiteValidated = false; Phase = 3;
						LandingWait = 0f; LandingRetries++;
						if ( LandingRetries >= 8 ) LandingUnavailable = true;
						return;
					}
					destination = parked;
					SiteHeight = target.AltitudeAt( parked ); SiteHeading = level;
				}
				if ( remaining < 4f && ship.Velocity.Length < 10f )
				{
					RequestLanding = true;
					LandingWait += dt;
					if ( LandingWait > 1f )
					{
						SiteReady = false; SiteValidated = false; Phase = 3;
						LandingWait = 0f; LandingRetries++; RequestLanding = false;
						if ( LandingRetries >= 8 ) LandingUnavailable = true;
					}
				}
			}
		}
		if ( Phase == 6 ) { speed = 12f; acceleration = 20f; desiredUp = direction; }
		float limit;
		destination = AvoidBodies( position, destination, target, acceleration, ref feedForward, out limit );
		speed = min( speed, limit );
		var desiredForward = Unit( destination - position, heading );
		if ( Phase == 4 || Phase == 6 || (Phase == 3 && approachDistance < 30f) ) desiredForward = heading;
		Guide( ship, position, destination, feedForward, desiredForward, desiredUp, speed, acceleration, dt );
	}
}
