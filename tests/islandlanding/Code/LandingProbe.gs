using static Sandbox.Gpu.Glsl;

// Observation only: IslandPlayer, Isl and WalkableDeck are copied without modification from the example.
[Order( 20 )]
public sealed class LandingProbe : GpuComponent
{
	[State, Size( 6 )] public float[] Treads;
	[State, Size( 6 )] public float[] Terrain;
	[State] public float OutsideError;
	[State] public float UnderGroundError;
	[State] public float MaxFootError;
	[State] public float MinWalkX = 10000f;
	[State] public float MaxWalkX;
	[State] public int WalkTicks;
	[State] public int AscendedTreads;
	[State] public int UnderTicks;
	[State] public int UnderBadTicks;

	protected override void OnFixedUpdate()
	{
		for ( int i = 0; i < 6; i++ )
		{
			var p = new Vector2( 77.25f + 0.5f * i, 50f );
			Treads[i] = WalkableDeck.GroundAt( p, 100f );
			Terrain[i] = Isl.Height( p );
		}
		var outside = new Vector2( 90f, 51.51f );
		OutsideError = MathF.Abs( WalkableDeck.GroundAt( outside, 100f ) - Isl.Height( outside ) );
		var below = new Vector2( 91f, 50f );
		UnderGroundError = MathF.Abs( WalkableDeck.GroundAt( below, -1.35f ) - Isl.Height( below ) );
		var player = Scene.First<IslandPlayer>();
		if ( !player.IsValid() ) return;
		var feet = player.Feet;
		if ( player.View == 6 )
		{
			MinWalkX = MathF.Min( MinWalkX, feet.x );
			MaxWalkX = MathF.Max( MaxWalkX, feet.x );
			if ( feet.x >= 77f && feet.x <= 96f && MathF.Abs( feet.z - 50f ) < 0.05f && player.OnGround )
			{
				WalkTicks++;
				float surface = WalkableDeck.GroundAt( new Vector2( feet.x, feet.z ), 100f );
				MaxFootError = MathF.Max( MaxFootError, MathF.Abs( feet.y - surface ) );
				if ( feet.x < 80f && player.Vel.x > 1f )
					AscendedTreads |= 1 << (int)MathF.Floor( (feet.x - 77f) * 2f );
			}
		}
		if ( player.View == 3 && feet.x >= 80f && feet.x <= 96f && MathF.Abs( feet.z - 50f ) < 1.5f )
		{
			UnderTicks++;
			if ( feet.y > 0.3f || player.OnGround || player.Swim < 0.9f ) UnderBadTicks++;
		}
	}
}
