using static Sandbox.Gpu.Glsl;

/// <summary>
/// The casino's seats and its slot machines. One controller owns the walker's seat, the look from it and a machine's
/// game. Chips are the backpack's (SyntyInventory: Purse): a spin is paid out of them and a win into them, and there
/// are no others. A seat at a table that plays (the Chair of a SyntyBlackjack) makes the walker that table's guest
/// (AtTable): the game is the table's and what the walker does at it PalmBlackjack's, on the table itself; the head
/// turns freely there as on any seat. A table's chair with nobody dealing is a chair. The keys that take a seat
/// and leave it are shown by PalmSeat.
/// </summary>
[Title( "Palm casino games" ), Category( "Palm Island" ), Order( 19 )]
public sealed class PalmCasino : GpuComponent
{
	[State] public int Started;
	[State] public int ActiveStation;
	[State] public int Candidate;
	[State] public int CandidateKind;
	/// <summary>The seat taken: 0 a seat, 1 a slot machine's, 2 a place at a blackjack table that plays, 3 the open
	/// chair of the poker game. AtTable: 1 and 2 for those two tables.</summary>
	[State] public int Kind;
	[State] public int AtTable;
	/// <summary>What the walker bets on every hand at a table, until they say otherwise (0: they watch).</summary>
	[State] public int TableBet;
	[State] public int Chips;
	[State] public int Bet;
	[State] public int Stake;
	/// <summary>0 ready, 1 spinning, 3 result.</summary>
	[State] public int Phase;
	/// <summary>0 none, 1 win, 2 loss, 3 the stake back.</summary>
	[State] public int Result;
	[State] public int Paid;
	[State] public int Rounds;
	[State] public int LastAction;
	[State] public int PhaseAt;
	[State] public int PendingLeave;
	[State] public int ExitBlocked;
	[State] public Vector3 ReturnFeet;
	[State] public Vector3 ReturnHeading;
	[State] public float LookYaw;
	[State] public float LookPitch;
	/// <summary>Which way the head is turned when it is not turned at all, from the seat's front (radians): at the poker game, to the middle of the table.</summary>
	[State] public float LookBase;
	/// <summary>How wide the view from the seat is (degrees): closer at a table or a machine, where there is something to
	/// watch, and closer still while the right button is held; it eases from one to the other, and the head turns as
	/// much slower as the view is closer.</summary>
	[State] public float Zoom;
	[State] public uint RandomState;
	[State] public int SlotA;
	[State] public int SlotB;
	[State] public int SlotC;
	/// <summary>What a screen asked for (its buttons do what the keys do): 1 2 3 the stake, 4 spin, 5 stand up; at a
	/// table 10 + chips: that much on every hand (again: none), 7: a hundred dollars changed for chips.</summary>
	[State] public int Asked;
	[State] public int PaidAt;
	[Buffer( 5 )] public int[] SlotStops;
	[Buffer( 5 )] public int[] SlotSymbols;

	/// <summary>SyntyCarry defers E only when this controller can use it. Holding a prop takes priority.</summary>
	public bool ClaimsUse() => ActiveStation != 0 || Candidate != 0;
	[Message]
	public void Press( int what ) { Asked = what; }
	int Random( int count )
	{
		RandomState = RandomState * 1664525u + 1013904223u;
		return (int)((RandomState >> 8) % (uint)count);
	}
	void Settle( int result, int returned )
	{
		Result = result; Paid = returned; Phase = 3; Rounds++;
		var pack = Scene.First<SyntyInventory>();
		if ( returned > 0 && pack.IsValid() ) pack.Chip( returned );
	}
	void StartRound()
	{
		var pack = Scene.First<SyntyInventory>();
		if ( Kind != 1 || (Phase != 0 && Phase != 3) || !pack.IsValid() || pack.Purse < Bet ) return;
		pack.Chip( -Bet );
		Stake = Bet; Result = 0; Paid = 0; Phase = 1; PhaseAt = (int)Time.Tick;
		RandomState ^= (uint)Time.Tick * 747796405u;
		for ( int i = 0; i < 5; i++ ) SlotStops[i] = Random( 12 );
		foreach ( var reel in Scene.All<PalmCasinoReel>() )
			if ( reel.Station == ActiveStation ) SlotSymbols[reel.Index] = reel.SymbolAt( SlotStops[reel.Index] );
		SlotA = SlotSymbols[0]; SlotB = SlotSymbols[1]; SlotC = SlotSymbols[2];
		Sound.Play2D( SyntySounds.Slotspin, 0.8f, 1f );
	}
	bool ExitClear( Vector3 point, Vector3 seatedEye )
	{
		var ground = Scene.Trace( Isl.ToSbox( point+new Vector3( 0f, .4f, 0f ) ), Isl.DirToSbox( new Vector3( 0f, -1f, 0f ) ), .7f/Isl.Inch );
		if ( !ground.Hit || abs( ground.Distance*Isl.Inch-.4f ) > .12f ) return false;
		var eye = point+new Vector3( 0f, 1.4f, 0f ); var delta = eye-seatedEye;
		if ( delta.Length > .01f )
		{
			var passage = Scene.Trace( Isl.ToSbox( seatedEye ), Isl.DirToSbox( delta.Normal ), delta.Length/Isl.Inch );
			if ( passage.Hit && passage.Distance*Isl.Inch < delta.Length-.05f ) return false;
		}
		for ( int i = 0; i < 8; i++ )
		{
			float angle = (float)(i%4)*1.5707963f;
			var origin = point+new Vector3( 0f, i<4 ? .65f : 1.25f, 0f );
			var hit = Scene.Trace( Isl.ToSbox( origin ), Isl.DirToSbox( new Vector3( sin( angle ), 0f, cos( angle ) ) ), .36f/Isl.Inch );
			if ( hit.Hit ) return false;
		}
		return true;
	}
	void Leave()
	{
		var walker = Scene.First<FlatWalker>();
		var seatedEye = ReturnFeet+new Vector3( 0f, 1.4f, 0f );
		foreach ( var seat in Scene.All<PalmCasinoStation>() ) if ( (int)seat.GameObject.Id == ActiveStation ) seatedEye = seat.Eye();
		var exit = ReturnFeet; bool found = false;
		for ( int i = 0; i < 9; i++ )
		{
			float angle = (float)(i-1)*.7853982f;
			var point = ReturnFeet+(i == 0 ? Vector3.Zero : new Vector3( sin( angle )*.8f, 0f, cos( angle )*.8f ));
			if ( !ExitClear( point, seatedEye ) ) continue;
			exit = point; found = true; break;
		}
		if ( !found ) { ExitBlocked = 1; return; }
		if ( walker.IsValid() ) walker.Dismount( exit, ReturnHeading );
		// (a hand they were in is played out by the table: they stay, and are paid what it brings)
		if ( AtTable != 0 ) foreach ( var game in Scene.All<SyntyBlackjack>() ) if ( game.Chair.IsValid() && (int)game.Chair.Id == ActiveStation ) game.Sit( 0 );
		if ( AtTable == 2 ) foreach ( var poker in Scene.All<SyntyPoker>() ) if ( poker.Chair.IsValid() && (int)poker.Chair.Id == ActiveStation ) poker.Sit( 0 );
		ActiveStation = 0; Candidate = 0; PendingLeave = 0; Phase = 0; AtTable = 0; TableBet = 0; LastAction = (int)Time.Tick;
		ExitBlocked = 0;
	}
	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		if ( Started == 0 ) { Started = 1; Bet = 20; RandomState = 271828183u; }
		var pack = Scene.First<SyntyInventory>();
		Chips = pack.IsValid() ? pack.Purse : 0;
		var walker = Scene.First<FlatWalker>();
		if ( !walker.IsValid() || walker.Started == 0 ) return;
		var fx = Scene.First<SyntyEffects>();
		bool effectsOpen = fx.IsValid() && fx.Open;
		Candidate = 0;
		if ( ActiveStation == 0 )
		{
			var carry = Scene.First<SyntyCarry>();
			if ( walker.Mounted != 0 || effectsOpen || (carry.IsValid() && carry.Holding != 0) || (pack.IsValid() && (pack.Open || pack.Counter)) ) return;
			var eye = walker.Feet + new Vector3( 0f, walker.EyeHeight, 0f );
			var forward = new Vector3( sin( walker.Yaw )*cos( walker.Pitch ), sin( walker.Pitch ), cos( walker.Yaw )*cos( walker.Pitch ) );
			float best = 100f;
			foreach ( var seat in Scene.All<PalmCasinoStation>() )
			{
				// (first whether it is in reach and looked at: of a hundred seats that leaves one or two to ask more about)
				var at = seat.Eye(); var delta = at-eye;
				float distance = delta.Length;
				if ( distance > seat.Reach+.6f || distance < .05f || dot( delta/distance, forward ) < .8f ) continue;
				bool taken = false;
				foreach ( var player in Scene.All<SyntyGambler>() ) if ( player.Playing == (int)seat.GameObject.Id || (player.Phase == 1 && player.Going == (int)seat.GameObject.Id) ) taken = true;
				// (nor a seat somebody placed there is sitting on)
				var sat = PlanetSpace.ToLocal( seat.Eye() );
				foreach ( var figure in Scene.All<RagdollFigure>() )
				{
					var off = figure.AnchorPos - sat;
					if ( figure.Seated && figure.Ragdoll < 0 && off.x*off.x + off.z*off.z < .3f && abs( off.y ) < 1.6f ) taken = true;
				}
				if ( taken ) continue;
				// Aim at the sitting position. The scene ray prevents use through a
				// partition or a nearer prop; a small endpoint allowance covers upholstery.
				var hit = Scene.Trace( Isl.ToSbox( eye ), Isl.DirToSbox( delta/distance ), distance/Isl.Inch );
				if ( hit.Hit && hit.Distance*Isl.Inch < distance-.45f ) continue;
				float score = distance + .7f*(1f-dot( delta/distance, forward ));
				if ( score >= best ) continue;
				best = score; Candidate = (int)seat.GameObject.Id; CandidateKind = seat.Kind;
			}
			// (a table's chair is a place at the game only where somebody deals)
			if ( Candidate != 0 && CandidateKind == 2 )
			{
				bool dealt = false;
				foreach ( var game in Scene.All<SyntyBlackjack>() ) if ( game.Chair.IsValid() && (int)game.Chair.Id == Candidate ) dealt = true;
				if ( !dealt ) CandidateKind = 0;
			}
			if ( Candidate != 0 && CandidateKind == 3 )
			{
				bool played = false;
				foreach ( var poker in Scene.All<SyntyPoker>() ) if ( poker.Chair.IsValid() && (int)poker.Chair.Id == Candidate ) played = true;
				if ( !played ) CandidateKind = 0;
			}
			if ( Candidate != 0 && sgKeyPressed( 69 ) > .5f && tick-LastAction > 12 )
			{
				ReturnFeet = walker.Feet; ReturnHeading = new Vector3( sin( walker.Yaw ), 0f, cos( walker.Yaw ) );
				ActiveStation = Candidate; Kind = CandidateKind; AtTable = Kind == 2 ? 1 : Kind == 3 ? 2 : 0;
				Phase = 0; Result = 0; LookYaw = 0f; LookPitch = AtTable != 0 ? -.4f : 0f; Stake = 0;
				PendingLeave = 0; ExitBlocked = 0; LastAction = tick; walker.Mount();
				LookBase = 0f;
				if ( AtTable == 2 ) foreach ( var poker in Scene.All<SyntyPoker>() ) foreach ( var seat in Scene.All<PalmCasinoStation>() )
				{
					if ( (int)seat.GameObject.Id != ActiveStation || !poker.Chair.IsValid() || (int)poker.Chair.Id != ActiveStation ) continue;
					var to = poker.Origin + poker.Middle - seat.Eye(); var ahead = seat.Front();
					LookBase = .5f*atan( to.x*ahead.z - to.z*ahead.x, to.x*ahead.x + to.z*ahead.z );
				}
			}
			return;
		}
		// the table is told who sits at it and what they bet, as long as they do
		if ( AtTable != 0 ) foreach ( var game in Scene.All<SyntyBlackjack>() ) if ( game.Chair.IsValid() && (int)game.Chair.Id == ActiveStation ) { game.Sit( 1 ); game.Bet( TableBet ); }
		if ( AtTable == 2 ) foreach ( var poker in Scene.All<SyntyPoker>() ) if ( poker.Chair.IsValid() && (int)poker.Chair.Id == ActiveStation ) poker.Sit( 1 );
		// A round finishes even if the effects panel is open or departure is pending.
		// the reels are heard: ticking round, each stopping in turn (as PalmCasinoReel and the screen show them), then the result
		if ( Kind == 1 && Phase == 1 )
		{
			int turned = tick-PhaseAt;
			for ( int k = 0; k < 5; k++ )
			{
				if ( turned != 70+k*18 ) continue;
				Sound.Play2D( SyntySounds.Slotstop + k%SyntySounds.SlotstopCount, 0.85f, 0.92f+0.04f*(float)k );
				// a reel that matches every one before it rings, a step higher each time; two alike and the rest turn over a riser
				bool alike = k > 0;
				for ( int i = 1; i <= k; i++ ) if ( SlotSymbols[i] != SlotSymbols[0] ) alike = false;
				if ( alike ) Sound.Play2D( SyntySounds.Slotding, 0.8f, 1f+0.16f*(float)(k-1) );
				if ( alike && k == 1 ) Sound.Play2D( SyntySounds.Slotriser, 0.7f, 1f );
			}
			// the ticking quickens as the last reels come round
			int every = turned < 90 ? 5 : turned < 125 ? 4 : 3;
			if ( turned > 8 && turned < 142 && turned%every == 0 ) Sound.Play2D( SyntySounds.Slottick + (turned/every)%SyntySounds.SlottickCount, 0.22f, 1f+0.004f*(float)turned );
		}
		if ( Kind == 1 && Phase == 1 && tick-PhaseAt >= 150 )
		{
			int matches = 1;
			for ( int i = 1; i < 5; i++ ) { if ( SlotSymbols[i] != SlotSymbols[0] ) break; matches++; }
			int multiplier = matches == 5 ? 50 : matches == 4 ? 15 : matches == 3 ? 5 : matches == 2 ? 1 : 0;
			Settle( multiplier > 1 ? 1 : multiplier == 1 ? 3 : 2, Stake * multiplier );
			PaidAt = tick;
			Sound.Play2D( multiplier >= 50 ? SyntySounds.Slotjackpot : multiplier >= 15 ? SyntySounds.Slotbig : multiplier > 1 ? SyntySounds.Slotwin : multiplier == 1 ? SyntySounds.Slotcoin : SyntySounds.Slotlose, multiplier > 1 ? 1f : 0.55f, 1f );
		}
		// a win is counted out: a coin for every few chips, quick, each a little higher than the last
		if ( Kind == 1 && Phase == 3 && Result == 1 && Paid > 0 )
		{
			int since = tick-PaidAt, coins = min( Paid/10, 40 );
			if ( since > 20 && since%3 == 0 && (since-20)/3 < coins ) Sound.Play2D( SyntySounds.Slotcoin + ((since-20)/3)%SyntySounds.SlotcoinCount, 0.5f, 1f+0.012f*(float)((since-20)/3) );
		}
		if ( PendingLeave != 0 && Phase != 1 ) { Leave(); return; }
		int asked = Asked;
		Asked = 0;
		if ( effectsOpen || tick-LastAction <= 12 ) return;
		if ( sgKeyPressed( 81 ) > .5f || asked == 5 )
		{
			LastAction = tick;
			if ( Phase == 1 ) PendingLeave = 1;
			else Leave();
			return;
		}
		if ( AtTable == 1 && asked > 10 ) { TableBet = TableBet == asked - 10 ? 0 : asked - 10; Sound.Play2D( SyntySounds.Click, 0.6f, 1f ); }
		if ( asked == 7 && Phase != 1 && pack.IsValid() && pack.Wallet > 0 )
		{
			int changed = min( pack.Wallet, 100 );
			pack.Cash( -changed ); pack.Chip( changed );
			Sound.Play2D( SyntySounds.Slotcoin, 0.6f, 1f );
		}
		if ( AtTable == 2 ) foreach ( var poker in Scene.All<SyntyPoker>() )
		{
			if ( !poker.Chair.IsValid() || (int)poker.Chair.Id != ActiveStation || poker.Waits == 0 ) continue;
			if ( sgKeyPressed( 70 ) > .5f ) poker.Play( 1 );
			if ( sgKeyPressed( 67 ) > .5f ) poker.Play( 2 );
			if ( sgKeyPressed( 82 ) > .5f ) poker.Play( 3 );
		}
		if ( Kind != 1 || Phase == 1 ) return;
		int stake = Bet;
		if ( sgKeyPressed( 49 ) > .5f || asked == 1 ) Bet = 10;
		if ( sgKeyPressed( 50 ) > .5f || asked == 2 ) Bet = 20;
		if ( sgKeyPressed( 51 ) > .5f || asked == 3 ) Bet = 50;
		if ( Bet != stake ) Sound.Play2D( SyntySounds.Click, 0.6f, 1f );
		if ( sgKeyPressed( 32 ) > .5f || asked == 4 ) { LastAction = tick; StartRound(); }
	}

	protected override void OnUpdate()
	{
		var fx = Scene.First<SyntyEffects>();
		bool effectsOpen = fx.IsValid() && fx.Open;
		if ( ActiveStation != 0 ) foreach ( var seat in Scene.All<PalmCasinoStation>() )
		{
			if ( (int)seat.GameObject.Id != ActiveStation ) continue;
			if ( !effectsOpen )
			{
				float fine = Zoom < 1f ? 1f : Zoom/80f;
				LookYaw = clamp( LookYaw-iMouseDelta.x*.0022f*fine, -1.35f, 1.35f );
				LookPitch = clamp( LookPitch+iMouseDelta.y*.0022f*fine, -1.15f, .65f );
			}
			var front = seat.Front(); var right = new Vector3( front.z, 0f, -front.x );
			var heading = front*cos( LookYaw+LookBase )+right*sin( LookYaw+LookBase );
			var look = heading*cos( LookPitch )+new Vector3( 0f, sin( LookPitch ), 0f );
			bool closer = !effectsOpen && sgKeyDown( Keys.MouseRight );
			float wide = AtTable == 2 ? (closer ? 28f : 64f) : AtTable != 0 ? (closer ? 26f : 52f) : Kind == 1 ? (closer ? 34f : 62f) : closer ? 36f : 76f;
			Zoom = Zoom < 1f ? 80f : Zoom + (wide - Zoom) * min( Time.Delta * 6f, 1f );
			Camera.Set( Isl.ToSbox( seat.Eye() ), PlanetSpace.CameraRotation( look, new Vector3( 0f, 1f, 0f ) ), Zoom, .5f, 4e10f );
		}
	}
}
