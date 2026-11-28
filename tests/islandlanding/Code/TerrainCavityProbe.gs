public sealed class TerrainCavityProbe : GpuComponent
{
	[State] public float InteriorAir;
	[State] public float RoofSolid;
	[State] public float FloorSolid;
	[State] public float EnterRay;
	[State] public float ExitRay;
	[State] public float FloorRay;
	[State] public float CeilingRay;
	[State] public float RoofRay;
	[State] public float FloorWalk;
	[State] public float RoofWalk;
	[State] public float EntranceVegetation;
	[State] public int Samples;
	[State, Size( 9 )] public float[] Widths;
	[State, Size( 9 )] public float[] Crowns;
	[State, Size( 9 )] public float[] Floors;
	[State] public int BroadPhaseMismatches;
	[State] public float RimNear;
	[State] public float RimFar;
	[State] public float RimRoof;

	protected override void OnFixedUpdate()
	{
		if ( Time.Tick < 2 ) return;
		var terrain = Scene.First<Terrain>();
		var grass = Scene.First<Grass>();
		InteriorAir = terrain.SolidDistance( new Vector3( 18f, 11.8f, 31f ) );
		RoofSolid = terrain.SolidDistance( new Vector3( 18f, 15f, 31f ) );
		FloorSolid = terrain.SolidDistance( new Vector3( 18f, 10.1f, 31f ) );
		EnterRay = terrain.March( grass, new Vector3( 18f, 11.85f, 38f ), new Vector3( 0f, 0f, -1f ), 0.05f, 20f, 0f );
		ExitRay = terrain.March( grass, new Vector3( 18f, 11.85f, 31f ), new Vector3( 0f, 0f, 1f ), 0.05f, 14f, 0f );
		FloorRay = terrain.March( grass, new Vector3( 18f, 12f, 31f ), new Vector3( 0f, -1f, 0f ), 0.05f, 5f, 0f );
		CeilingRay = terrain.March( grass, new Vector3( 18f, 12f, 31f ), new Vector3( 0f, 1f, 0f ), 0.05f, 7f, 0f );
		RoofRay = terrain.March( grass, new Vector3( 18f, 20f, 31f ), new Vector3( 0f, -1f, 0f ), 0.05f, 10f, 0f );
		FloorWalk = WalkableDeck.GroundAt( new Vector2( 18f, 31f ), 10.2f );
		RoofWalk = WalkableDeck.GroundAt( new Vector2( 18f, 31f ), 18f );
		float h = Isl.Height( new Vector2( 18f, 37f ) );
		EntranceVegetation = Isl.VegMask( new Vector2( 18f, 37f ), h );
		for ( int i = 0; i < 9; i++ )
		{
			float z = -4f + i * 0.8f;
			Widths[i] = CaveShelter.WallX( 1f, 1.5f, z ) - CaveShelter.WallX( -1f, 1.5f, z );
			Crowns[i] = CaveShelter.Crown( z );
			Floors[i] = CaveShelter.LocalFloor( 0.4f, z );
		}
		var cave = Scene.First<CaveShelter>();
		if ( cave.IsValid() )
		{
			for ( int i = 0; i < 64; i++ )
			{
				var q = new Vector3( -7f + (i % 4) * (14f / 3f), -1f + ((i / 4) % 4) * 2.5f, -12f + (i / 16) * 6f );
				float exact = CaveShelter.LocalVoidDistance( q );
				float bounded = CaveShelter.VoidDistance( new Vector3( 18f + q.x, 10.2f + q.y, 31f - q.z ) );
				if ( exact < -0.0001f && bounded > 0.0001f || exact > 0.0001f && bounded < -0.0001f ) BroadPhaseMismatches++;
			}
			float side = CaveShelter.WallX( 1f, 2f, -3f );
			RimNear = CaveShelter.RimWeight( new Vector3( 18f + side, 12.2f, 34f ) );
			RimFar = CaveShelter.RimWeight( new Vector3( 65f, 12f, 60f ) );
			RimRoof = CaveShelter.RimWeight( new Vector3( 18f, Isl.Height( new Vector2( 18f, 31f ) ), 31f ) );
		}
		Samples++;
	}
}
