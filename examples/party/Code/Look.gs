using static Sandbox.Gpu.Glsl;

/// <summary>
/// What every seat looks like: for each seat, a choice in each slot (which body, its skin, its hair's colour, what it
/// wears below the waist and on its feet, what is on its head, its face, its shirt's colour). The top of every outfit is
/// the seat's own colour, which is how players are told apart, unless a player chooses a shirt colour; the bots never
/// do. The wardrobe (the character builder) changes whoever plays through Choose and Shuffle; the bots are dealt theirs from the match's luck when a match begins, each a body of its own and
/// none the body a player wears while there are others. Revelers draws each seat as its look says.
/// The player's own look is kept with their profile. What a slot's choices are is LookTable (tools/characters.mjs):
/// choice 0 of every slot is the body as it comes, and until a match begins seat k is body k as it comes.
/// For pictures: TestBody puts every seat in one body, TestParade lines a slot's choices up over the seats (page
/// TestPage of them, eight to a page, a new page every TestEvery seconds), TestLuck deals the bots at once.
/// </summary>
[Title( "Look" ), Category( "Party" ), Icon( "checkroom" ), Order( 5 )]
public sealed class Look : GpuComponent
{
	public const int Body = 0, Skin = 1, Hair = 2, Legs = 3, Shoes = 4, Head = 5, Face = 6, Shirt = 7, Slots = 8;

	/// <summary>For pictures: every seat wears this body (-1: its own).</summary>
	[Property] public int TestBody { get; set; } = -1;
	/// <summary>For pictures: seat k wears choice TestPage * 8 + k of a slot: 1 the bodies, 2 the heads, 3 the faces, 4 the skins, 5 the hair's colours, 6 the legs', 7 the shoes', 8 all of them at once, 9 the shirts.</summary>
	[Property] public int TestParade { get; set; }
	[Property] public int TestPage { get; set; }
	/// <summary>For pictures: the parade turns a page every so many seconds (0: it stays on TestPage).</summary>
	[Property] public float TestEvery { get; set; }
	/// <summary>For pictures: the bots are dealt their looks from this luck at once (0: when a match begins, from its own).</summary>
	[Property] public int TestLuck { get; set; }

	[Local] public bool Started;
	[Local] public int Changed;                              // times any seat's look has changed (who draws them watches this)
	[Local] public int Dealt;                                // the luck the bots were last dealt from
	[Local] public int Tested;
	[Buffer( Party.Max * Slots )] public int[] Wears;        // seat * Slots + slot: the choice worn (0 .. LookTable.Choices[slot] - 1)

	public int Worn( int seat, int slot ) => Wears[clamp( seat, 0, Party.Max - 1 ) * Slots + clamp( slot, 0, Slots - 1 )];

	[Message] public void Choose( int seat, int slot, int choice )
	{
		if ( seat < 0 || seat >= Party.Max || slot < 0 || slot >= Slots ) return;
		int most = max( LookTable.Choices[slot], 1 );
		Wears[seat * Slots + slot] = ((choice % most) + most) % most;
		Changed++;
		var party = Scene.First<Party>();
		if ( slot != Body || Dealt == 0 || !party.IsValid() || !party.Started || party.Bot[seat] != 0 ) return;
		for ( int k = 0; k < Party.Max; k++ ) if ( party.Bot[k] != 0 && Wears[k * Slots + Body] == Wears[seat * Slots + Body] ) Wears[k * Slots + Body] = BodyFor( k, Dealt );
	}

	/// <summary>A seat is given a look at random.</summary>
	[Message] public void Shuffle( int seat, int luck )
	{
		if ( seat < 0 || seat >= Party.Max ) return;
		Deal( seat, luck );
		Changed++;
	}

	static uint Draw( int seat, int slot, int luck ) => Random.Hash( (uint)(seat * 31 + slot * 7 + 3), (uint)luck );
	static int Among( uint draw, int plain, int some ) => (int)(draw % 100u) < plain ? 0 : 1 + (int)((draw / 100u) % (uint)max( some, 1 ));

	/// <summary>
	/// The body a seat is dealt: the seats of one luck walk the bodies in a stride that shares no factor with their
	/// number, so no two are alike; a body some player wears is passed over while another can be had.
	/// </summary>
	int BodyFor( int seat, int luck )
	{
		var party = Scene.First<Party>();
		int bodies = max( LookTable.Choices[Body], 1 ), from = (int)(Random.Hash( 17u, (uint)luck ) % (uint)bodies), dealt = 0;
		int stride = 1 + 2 * (int)(Random.Hash( 29u, (uint)luck ) % 8u);
		if ( bodies % stride == 0 ) stride = 1;
		for ( int tries = 0; tries < 6; tries++ )
		{
			bool taken = false;
			dealt = (from + (seat + tries * Party.Max) * stride) % bodies;
			if ( party.IsValid() && party.Started )
				for ( int k = 0; k < Party.Max; k++ ) if ( k != seat && party.Bot[k] == 0 && k < party.Players && Wears[k * Slots + Body] == dealt ) taken = true;
			if ( !taken ) break;
		}
		return dealt;
	}

	void Deal( int seat, int luck )
	{
		var party = Scene.First<Party>();
		int at = seat * Slots;
		uint head = Draw( seat, Head, luck ), face = Draw( seat, Face, luck );
		Wears[at + Body] = BodyFor( seat, luck );
		Wears[at + Skin] = Among( Draw( seat, Skin, luck ), 55, 9 );
		Wears[at + Hair] = Among( Draw( seat, Hair, luck ), 45, LookTable.Hairs - 1 );
		Wears[at + Legs] = Among( Draw( seat, Legs, luck ), 35, LookTable.Legwear - 1 );
		Wears[at + Shoes] = Among( Draw( seat, Shoes, luck ), 40, LookTable.Footwear - 1 );
		Wears[at + Head] = (int)(head % 100u) < 45 ? LookTable.AsItComes : (int)(head % 100u) < 52 ? LookTable.Bare : LookTable.Worn + (int)((head / 100u) % (uint)LookTable.Heads);
		Wears[at + Shirt] = party.IsValid() && party.Started && party.Bot[seat] == 0 ? Among( Draw( seat, Shirt, luck ), 40, LookTable.Shirts - 1 ) : 0;
		Wears[at + Face] = (int)(face % 100u) < 58 ? LookTable.AsItComes : (int)(face % 100u) < 62 ? LookTable.Bare : LookTable.Worn + (int)((face / 100u) % (uint)LookTable.Faces);
	}

	static int Paraded( int parade ) => parade == 1 ? Body : parade == 2 ? Head : parade == 3 ? Face : parade == 4 ? Skin : parade == 5 ? Hair : parade == 6 ? Legs : parade == 7 ? Shoes : Shirt;

	protected override void OnUpdate()
	{
		if ( !Started )
		{
			Started = true;
			for ( int seat = 0; seat < Party.Max; seat++ )
				for ( int slot = 0; slot < Slots; slot++ ) Wears[seat * Slots + slot] = slot == Body ? seat % max( LookTable.Choices[Body], 1 ) : 0;
		}
		var party = Scene.First<Party>();
		int luck = TestLuck != 0 ? TestLuck : party.IsValid() && party.Started ? party.Luck : 0;
		if ( luck != Dealt && party.IsValid() && party.Started )
		{
			Dealt = luck;
			for ( int seat = 0; seat < Party.Max; seat++ ) if ( party.Bot[seat] != 0 && luck != 0 ) Deal( seat, luck );
			Changed++;
		}
		if ( TestBody < 0 && TestParade <= 0 ) return;
		int page = TestPage + (TestEvery > 0f && party.IsValid() && party.Started ? (int)floor( party.Clock / TestEvery ) : 0);
		for ( int seat = 0; seat < Party.Max; seat++ )
		{
			int at = seat * Slots, choice = page * Party.Max + seat;
			if ( TestBody >= 0 ) Wears[at + Body] = TestBody % max( LookTable.Choices[Body], 1 );
			if ( TestParade == 8 ) for ( int slot = 0; slot < Slots; slot++ ) Wears[at + slot] = choice % max( LookTable.Choices[slot], 1 );
			else if ( TestParade > 0 ) Wears[at + Paraded( TestParade )] = choice % max( LookTable.Choices[Paraded( TestParade )], 1 );
		}
		int tested = 1 + TestBody + 100 * TestParade + 10000 * page;
		if ( tested != Tested ) { Tested = tested; Changed++; }
	}
}
