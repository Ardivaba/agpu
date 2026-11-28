using static Sandbox.Gpu.Glsl;

/// <summary>Walking surfaces matching the landing's stair treads and pier, in island metres.</summary>
[Title( "Walkable Deck" ), Category( "Island" )]
public sealed class WalkableDeck : GpuComponent
{
	/// <summary>WorldPosition is the start of the approach, at the upper deck's elevation.</summary>
	[Property] public Vector2 Direction { get; set; } = new Vector2( 1f, 0f );
	[Property] public float Length { get; set; } = 19f;
	[Property] public float Width { get; set; } = 3f;
	[Property] public float RampLength { get; set; } = 3f;
	[Property] public float Rise { get; set; } = 1f;
	/// <summary>Number of treads in the approach; six matches harbor_stairs. Zero selects a smooth ramp.</summary>
	[Property] public int StairSteps { get; set; } = 6;

	public static float GroundAt( Vector2 xz, float feetHeight )
	{
		return GroundOn( PlanetSpace.ActiveBody(), xz, feetHeight );
	}

	/// <summary>A flat world's ground: the ray scene's first surface down from just above the feet (-1000 m: none).</summary>
	public static float FlatGround( Vector2 xz, float feetHeight )
	{
		var from = new Vector3( xz.x, feetHeight + 0.6f, xz.y );
		var hit = Scene.Trace( Isl.ToSbox( from ), Isl.DirToSbox( new Vector3( 0f, -1f, 0f ) ), 80f / Isl.Inch );
		return hit.Hit ? Isl.FromSbox( hit.Position ).y : -1000f;
	}
	/// <summary>Explicit body selection keeps landing and start presets independent of the previous camera frame.</summary>
	public static float GroundOn( PlanetBody body, Vector2 xz, float feetHeight )
	{
		if ( !body.IsValid() ) return PlanetSpace.FlatWorld() ? FlatGround( xz, feetHeight ) : feetHeight;
		float height = PlanetGeography.HeightOnRelative( body, body.ChartToRelative( new Vector3( xz.x, 0f, xz.y ) ) );
		// Decks and caves are scene entities: they stand on the body the scene is authored on.
		if ( !body.AuthoredLand ) return height;
		float ground = CaveShelter.GroundAt( xz, feetHeight, height );
		foreach ( var deck in Scene.All<WalkableDeck>() )
		{
			var origin = Isl.FromSbox( deck.WorldPosition );
			var delta = xz - new Vector2( origin.x, origin.z );
			var direction = deck.Direction;
			var forward = direction.Length > 1e-4f ? direction.Normal : new Vector2( 1f, 0f );
			float along = dot( delta, forward );
			float across = dot( delta, new Vector2( -forward.y, forward.x ) );
			if ( along < 0f || along > deck.Length || MathF.Abs( across ) > deck.Width * 0.5f ) continue;
			float progress = deck.RampLength > 0f ? Math.Clamp( along / deck.RampLength, 0f, 1f ) : 1f;
			if ( deck.StairSteps > 0 && progress < 1f )
				progress = MathF.Min( (MathF.Floor( progress * deck.StairSteps ) + 1f) / deck.StairSteps, 1f );
			float y = origin.y - deck.Rise * (1f - progress);
			// A swimmer underneath remains underneath. Walkers can step onto the lower end of the approach.
			if ( y <= feetHeight + 0.45f ) ground = MathF.Max( ground, y );
		}
		return ground;
	}
}
