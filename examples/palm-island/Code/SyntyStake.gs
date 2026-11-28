using static Sandbox.Gpu.Glsl;

/// <summary>
/// The chips a guest has riding on a blackjack table's hand (SyntyBlackjack: Wager, where StakeAt has them): a pile
/// as big as there is of it (Full chips: the model at its own size), and not there with nothing bet.
/// </summary>
[Title( "Synty stake" ), Category( "Synty" ), Icon( "toll" ), Order( 35 )]
public sealed class SyntyStake : GpuComponent
{
	[Property] public float Full { get; set; } = 60f;
	[State] public float Shown;

	protected override void OnUpdate()
	{
		var game = Scene.First<SyntyBlackjack>();
		if ( !game.IsValid() || !game.Table.IsValid() ) { GameObject.Visible = false; return; }
		Shown += ((float)game.Wager - Shown) * min( Time.Delta * 9f, 1f );
		GameObject.Visible = Shown > 0.4f;
		WorldPosition = game.Table.WorldPosition + game.Table.WorldRotation * Isl.ToSbox( game.StakeAt );
		float size = clamp( 0.5f + 0.5f * sqrt( max( Shown, 0f ) / Full ), 0.5f, 1.3f );
		WorldScale = new Vector3( size, size, size );
	}
}
