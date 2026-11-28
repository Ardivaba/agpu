// Native probes call the actual shared collision implementation; no JavaScript copy of the solver is used.
public sealed class CaveProbe : GpuComponent
{
	[State] public Vector3 Entry;
	[State] public Vector3 Side;
	[State] public Vector3 Back;
	[State] public Vector3 Slide;
	[State] public Vector3 OutsideFront;
	[State] public Vector3 Ceiling;
	[State] public Vector3 Above;
	[State] public float InsideSky;
	[State] public float EntranceSky;
	[State] public float OutsideSky;
	[State] public float RoofSky;
	[State] public float MinPlayerX = 10000f;
	[State] public float MaxPlayerX;
	[State] public float MaxPlayerY;
	[State] public float SideClearance;
	[State] public float BackClearance;
	[State] public float CeilingClearance;
	[State] public float MinPlayerClearance = 1000f;
	[State] public int WallContacts;

	protected override void OnFixedUpdate()
	{
		var centre = new Vector3( 18f, 10.2f, 31f );
		Entry = CaveShelter.ResolveMovement( centre, new Vector3( 18f, 10.2f, 37f ) );
		Side = CaveShelter.ResolveMovement( new Vector3( 28f, 10.2f, 31f ), centre );
		Back = CaveShelter.ResolveMovement( new Vector3( 18f, 10.2f, 20f ), centre );
		Slide = CaveShelter.ResolveMovement( new Vector3( 28f, 10.2f, 33f ), centre );
		OutsideFront = CaveShelter.ResolveMovement( new Vector3( 82f, 1.8f, 55f ), new Vector3( 100f, 1.8f, 55f ) );
		Ceiling = CaveShelter.ResolveMovement( new Vector3( 18f, 17f, 31f ), centre );
		Above = CaveShelter.ResolveMovement( new Vector3( 18f, 21f, 31f ), new Vector3( 18f, 20f, 31f ) );
		InsideSky = CaveShelter.SkyVisibility( centre + new Vector3( 0f, 1f, 0f ) );
		EntranceSky = CaveShelter.SkyVisibility( new Vector3( 18f, 11.2f, 34.5f ) );
		OutsideSky = CaveShelter.SkyVisibility( new Vector3( 18f, 11.2f, 43f ) );
		RoofSky = CaveShelter.SkyVisibility( new Vector3( 18f, 21f, 31f ) );
		SideClearance = CaveShelter.BodyClearance( Side );
		BackClearance = CaveShelter.BodyClearance( Back );
		CeilingClearance = CaveShelter.BodyClearance( Ceiling );
		var player = Scene.First<IslandPlayer>();
		if ( player.IsValid() && player.View == 8 )
		{
			MinPlayerX = MathF.Min( MinPlayerX, player.Feet.x );
			MaxPlayerX = MathF.Max( MaxPlayerX, player.Feet.x );
			MaxPlayerY = MathF.Max( MaxPlayerY, player.Feet.y );
			float clearance = CaveShelter.BodyClearance( player.Feet );
			MinPlayerClearance = MathF.Min( MinPlayerClearance, clearance );
			if ( clearance < 0.035f ) WallContacts++;
		}
	}
}
