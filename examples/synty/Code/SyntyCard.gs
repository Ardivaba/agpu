using static Sandbox.Gpu.Glsl;

/// <summary>
/// A card of a table's deck (Card 0..51, suit * 13 + rank, the ace first): where the game has it, it goes, lifted off
/// the felt on its way, turned over when it is to show its face or hide it. The game is the scene's blackjack table
/// (SyntyBlackjack: in the deck and on the discards the cards lie on one another, by their place there), or with
/// Poker set its poker table (SyntyPoker, which says where every card lies and how it is turned).
/// </summary>
[Title( "Synty card" ), Category( "Synty" ), Icon( "style" ), Order( 34 )]
public sealed class SyntyCard : GpuComponent
{
	[Property] public int Card { get; set; }
	[Property] public bool Poker { get; set; }
	/// <summary>How far apart cards lie on one another (metres), and how fast a card goes (per second).</summary>
	[Property] public float Thick { get; set; } = 0.0009f;
	[Property] public float Quick { get; set; } = 7f;
	[State] public Vector3 At;
	[State] public float Turned = 180f;
	[State] public float Round;
	[State] public float Tipped;
	[State] public int Begun;

	protected override void OnUpdate()
	{
		var to = new Vector3( 0f, 0f, 0f );
		float face = 180f, round = 0f, tip = 0f;
		var table = GameObject;
		if ( Poker )
		{
			var poker = Scene.First<SyntyPoker>();
			if ( !poker.IsValid() || !poker.Table.IsValid() || poker.Begun == 0 ) return;
			var lies = poker.CardAt[Card];
			to = new Vector3( lies.x, lies.y, lies.z );
			round = lies.w;
			face = poker.CardFace[Card];
			tip = poker.CardTip[Card];
			table = poker.Table;
		}
		else
		{
			var game = Scene.First<SyntyBlackjack>();
			if ( !game.IsValid() || !game.Table.IsValid() ) return;
			table = game.Table;
			int place = game.Place[Card];
			to = game.DeckAt + new Vector3( 0f, (float)(51 - game.Rank[Card]) * Thick, 0f );
			if ( place > 0 )
			{
				int hand = ((place - 1) & 255) / 16, slot = ((place - 1) & 255) % 16;
				face = place > 256 ? 0f : 180f;
				if ( hand == 0 ) to = game.DealerAt + new Vector3( 0.078f * (float)slot, Thick * (float)slot, 0f );
				else
				{
					to = (hand == 1 ? game.RiskyAt : hand == 2 ? game.CautiousAt : game.GuestAt) + new Vector3( 0.032f * (float)slot, Thick * (float)slot, -0.03f * (float)slot );
					round = 180f - 5f * (float)slot;
				}
			}
			else if ( place < 0 )
			{
				to = game.DiscardAt + new Vector3( 0f, (float)(-place) * Thick, 0f );
				round = 14f * (fract( (float)Card * 0.618f ) - 0.5f);
			}
		}
		if ( Begun == 0 ) { Begun = 1; At = to; Turned = face; Round = round; }
		float ease = min( Time.Delta * Quick, 1f );
		float left = length( to - At );
		At += (to - At) * ease;
		Turned += (face - Turned) * ease;
		float swing = round - Round;
		swing -= 360f * floor( (swing + 180f) / 360f );
		Round += swing * ease;
		Tipped += (tip - Tipped) * ease;
		// off the felt while it travels, and a card on its face lies on its back's thickness
		var shown = At + new Vector3( 0f, min( left, 0.3f ) * 0.3f + 0.0009f * Turned / 180f, 0f );
		WorldPosition = table.WorldPosition + table.WorldRotation * Isl.ToSbox( shown );
		WorldRotation = table.WorldRotation * Rotation.FromAxis( Isl.DirToSbox( new Vector3( 0f, 1f, 0f ) ), Round ) * Rotation.FromAxis( Isl.DirToSbox( new Vector3( 0f, 0f, 1f ) ), Turned )
			* Rotation.FromAxis( Isl.DirToSbox( new Vector3( 1f, 0f, 0f ) ), Tipped );
	}
}
