using static Sandbox.Gpu.Glsl;

/// <summary>
/// A pile of chips of a poker table (SyntyPoker): what a place has left (Kind 0), what it has out before it (1), or
/// the pot (2; Chair is nothing to it). The pile is where that lies, is as big as there is of it (Full dollars: the
/// model at its own size), and is not there at all when there is nothing.
/// </summary>
[Title( "Synty poker chips" ), Category( "Synty" ), Icon( "toll" ), Order( 35 )]
public sealed class SyntyPokerChips : GpuComponent
{
	[Property] public int Chair { get; set; }
	[Property] public int Kind { get; set; }
	[Property] public float Full { get; set; } = 60f;
	[State] public float Shown;

	protected override void OnUpdate()
	{
		var poker = Scene.First<SyntyPoker>();
		if ( !poker.IsValid() || !poker.Table.IsValid() || poker.Begun == 0 ) { GameObject.Visible = false; return; }
		int c = clamp( Chair, 0, SyntyPoker.Chairs - 1 );
		float dollars = Kind == 2 ? (float)poker.Pot : Kind == 1 ? (float)poker.Bet[c] : (float)poker.Stack[c];
		Shown += (dollars - Shown) * min( Time.Delta * 6f, 1f );
		GameObject.Visible = Shown > 0.4f;
		var at = Kind == 2 ? poker.PotAt() : Kind == 1 ? poker.BetAt( c ) : poker.StackAt( c );
		WorldPosition = poker.Table.WorldPosition + poker.Table.WorldRotation * Isl.ToSbox( at );
		float size = clamp( 0.45f + 0.55f * sqrt( max( Shown, 0f ) / Full ), 0.45f, 1.3f );
		WorldScale = new Vector3( size, size, size );
	}
}
