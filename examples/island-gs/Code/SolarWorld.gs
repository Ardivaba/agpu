using static Sandbox.Gpu.Glsl;

/// <summary>Read-only frame calculations. Components apply the result to their own state in fixed-update order.</summary>
public static class SolarWorld
{
	public static float AltitudeScale( PlanetBody body ) => body.IsValid() && body.OrbitIndex >= 0 ? min( 1f, body.SafeRadius() / 1300f ) : 1f;
	public static Vector3 Rebase()
	{
		foreach ( var solar in Scene.All<SolarSystem>() )
			if ( solar.Ready && solar.ShiftTick == Time.Tick ) return solar.RebaseDelta;
		return Vector3.Zero;
	}
	public static Vector3 ShipCarry( IslandShip ship, PlanetBody body, float dt )
	{
		var carry = ship.OrbitalVelocity * dt;
		if ( !body.IsValid() || !body.Active ) return carry;
		// A ship on the ground, or flying low in the body's air, goes where the ground goes: the body's orbit and its spin.
		var surface = body.SurfaceCarry( ship.FlightPosition - Rebase() );
		if ( !ship.Piloting ) return surface;
		float flatAltitude = 160f, globeAltitude = 1000f;
		foreach ( var planet in Scene.All<IslandPlanet>() )
		{
			flatAltitude = planet.FlatAltitude;
			globeAltitude = planet.GlobeAltitude;
			break;
		}
		float altitude = (ship.FlightPosition - Rebase() - body.PreviousCenter).Length - body.SafeRadius();
		float scale = AltitudeScale( body );
		float assist = body.HasSurface ? 1f - smoothstep( flatAltitude * scale, max( globeAltitude, flatAltitude + 1f ) * scale, altitude ) : 0f;
		// Near the surface, motion follows the local orbital frame. On departure the ship
		// retains that velocity. The temporary B multiplier applies only to its own thrust.
		return mix( carry, surface, assist );
	}
	public static Vector3 ShipObserver( IslandShip ship )
	{
		if ( ship.LastSolarTick == Time.Tick ) return ship.FlightPosition;
		return ship.FlightPosition - Rebase() + ShipCarry( ship, ship.BodyObject.Get<PlanetBody>(), Time.Delta );
	}
	public static Vector3 PlayerObserver( IslandPlayer player )
	{
		if ( player.LastSolarTick == Time.Tick ) return player.CanonicalFeet;
		var body = PlanetSpace.FindBody( player.BodyId );
		return body.IsValid() ? body.FromRelative( player.RelativeFeet ) : player.CanonicalFeet - Rebase();
	}
	/// <summary>Entry into a moving sphere, using relative displacement and closest approach.</summary>
	public static bool SweepSphere( Vector3 relativeStart, Vector3 relativeMove, float radius, out float fraction )
	{
		fraction = 0f;
		float travel = relativeMove.Length;
		if ( travel < 0.00001f || dot( relativeStart, relativeStart ) <= radius * radius ) return false;
		var direction = relativeMove / travel;
		float along = -dot( relativeStart, direction );
		if ( along < 0f ) return false;
		var perpendicular = relativeStart + direction * along;
		float discriminant = radius * radius - dot( perpendicular, perpendicular );
		if ( discriminant < 0f ) return false;
		fraction = (along - sqrt( discriminant )) / travel;
		return fraction >= 0f && fraction <= 1f;
	}
}
