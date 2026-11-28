using static Sandbox.Gpu.Glsl;

/// <summary>One original Synty cylinder, split from its source assembly and rotated around its measured axle.</summary>
[Title( "Palm casino reel" ), Category( "Palm Island" ), Order( 26 )]
public sealed class PalmCasinoReel : GpuComponent
{
	[Property] public GameObject Cabinet { get; set; }
	[Property] public int Station { get; set; }
	[Property] public int Index { get; set; }
	[Property] public Vector3 Pivot { get; set; }
	[Property] public Vector4 Symbols0 { get; set; }
	[Property] public Vector4 Symbols1 { get; set; }
	[Property] public Vector4 Symbols2 { get; set; }
	[State] public float Angle;
	[State] public int SeenRound;
	[State] public float StartAngle;
	[State] public int Stop;
	[State] public int Symbol;
	public int SymbolAt( int stop )
	{
		var values = stop < 4 ? Symbols0 : stop < 8 ? Symbols1 : Symbols2;
		int i = stop%4;
		return (int)(i == 0 ? values.x : i == 1 ? values.y : i == 2 ? values.z : values.w);
	}
	protected override void OnUpdate()
	{
		if ( !Cabinet.IsValid() ) return;
		var game = Scene.First<PalmCasino>();
		if ( game.IsValid() && game.ActiveStation == Station && game.Kind == 1 && game.Phase != 0 )
		{
			if ( SeenRound != game.PhaseAt ) { SeenRound = game.PhaseAt; StartAngle = Angle; }
			Stop = game.SlotStops[Index]; Symbol = SymbolAt( Stop );
			int elapsed = (int)Time.Tick-game.PhaseAt, end = 70+Index*18;
			float target = 165f-Stop*30f;
			if ( game.Phase == 1 && elapsed < end )
			{
				float t = clamp( (float)elapsed/(float)end, 0f, 1f );
				Angle = mix( StartAngle, 1080f+target, 1f-pow( 1f-t, 3f ) );
			}
			else Angle = target;
		}
		foreach ( var player in Scene.All<SyntyGambler>() )
		{
			if ( player.Playing != Station || player.Rounds == 0 ) continue;
			if ( SeenRound != player.RoundAt ) { SeenRound = player.RoundAt; StartAngle = Angle; }
			Stop = player.Stops[Index]; Symbol = SymbolAt( Stop );
			int elapsed = (int)Time.Tick-player.RoundAt, end = 70+Index*18;
			float target = 165f-Stop*30f;
			float t = clamp( (float)elapsed/(float)end, 0f, 1f );
			Angle = elapsed < end ? mix( StartAngle, 1080f+target, 1f-pow( 1f-t, 3f ) ) : target;
		}
		WorldPosition = Cabinet.WorldPosition + Cabinet.WorldRotation * Isl.ToSbox( Pivot );
		WorldRotation = Cabinet.WorldRotation * Rotation.FromAxis( Isl.DirToSbox( new Vector3( 1f, 0f, 0f ) ), Angle );
	}
}
