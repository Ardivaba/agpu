using static Sandbox.Gpu.Glsl;

/// <summary>
/// Somebody at a slot machine all day: the figure placed by hand with this Person (RagdollFigure, seated) plays the
/// machine whose stool is Station. Every few seconds they press for a spin (RoundAt, Stops: the machine's reels turn to
/// them as they do for the walker, PalmCasinoReel), the machine is heard where it stands (the pull, each reel's stop,
/// the ring of reels that match, a jingle and coins on a win), and they take it as it comes: a nod or a hand on the
/// heart for a win, a shake of the head or a hand to the face for nothing again, mostly nothing at all.
/// Reel0..Reel4 are the reels' strips, twelve symbols each as three numbers of four digits, so what won is what shows.
///
/// Somebody who Arrives is not at a machine yet. When the small talk is over (SyntyChat has had its last exchange) they
/// pick one of the Seats nobody is at (Seat0..: where one sits on it, and its stool; the walker on a stool has it), go
/// there on their own legs (SyntyStroll, by the baked way to it: goal WayFirst + the seat), and sit down to play. A
/// seat's machine is MachineBy from it, and one stands StandBy from it before sitting. Playing is the stool being
/// played (0: none), which nobody else can then take.
/// </summary>
[Title( "Synty gambler" ), Category( "Synty" ), Icon( "casino" ), Order( 32 )]
public sealed class SyntyGambler : GpuComponent
{
	[Property] public int Person { get; set; } = 0;
	[Property] public int Station { get; set; }
	[Property] public Vector3 Machine { get; set; }
	[Property] public Vector3 Reel0 { get; set; }
	[Property] public Vector3 Reel1 { get; set; }
	[Property] public Vector3 Reel2 { get; set; }
	[Property] public Vector3 Reel3 { get; set; }
	[Property] public Vector3 Reel4 { get; set; }
	/// <summary>Seconds between one spin's end and the next press (least, most), and how far the machine is heard.</summary>
	[Property] public Vector2 Waits { get; set; } = new Vector2( 1.2f, 5f );
	[Property] public float Carries { get; set; } = 14f;
	[Property] public float Volume { get; set; } = 0.6f;
	[Property] public bool Arrives { get; set; }
	[Property] public int Seats { get; set; }
	[Property] public int WayFirst { get; set; }
	[Property] public float SeatYaw { get; set; }
	[Property] public Vector3 MachineBy { get; set; } = new Vector3( 0f, 0.85f, 1.06f );
	[Property] public Vector3 StandBy { get; set; } = new Vector3( 0f, -0.35f, -0.62f );
	[Property] public Vector4 Seat0 { get; set; }
	[Property] public Vector4 Seat1 { get; set; }
	[Property] public Vector4 Seat2 { get; set; }
	[Property] public Vector4 Seat3 { get; set; }
	[Property] public Vector4 Seat4 { get; set; }
	[Property] public Vector4 Seat5 { get; set; }
	[Property] public Vector4 Seat6 { get; set; }
	[Property] public Vector4 Seat7 { get; set; }

	[Buffer( 5 )] public int[] Stops;
	[State] public int RoundAt;
	[State] public int Rounds;
	[State] public int NextAt;
	[State] public int Matches;
	[State] public int Settled;
	[State] public uint RandomState;
	/// <summary>0 not yet, 1 on the way to the seat, 2 at the machine.</summary>
	[Local] public int Phase;
	[Local] public int Chosen;
	[Local] public int Playing;
	/// <summary>Wins since sitting down (three alike or better).</summary>
	[Local] public int Wins;
	[Local] public int Going;
	[Local] public Vector3 SeatAt;
	[Local] public Vector3 StandAt;
	[Local] public Vector3 MachineAt;
	[Local] public int DoneAt;
	[Local] public int Begun;
	[Local] public int Gesture = -1;
	[Local] public float GestureTime;

	int Random( int count )
	{
		RandomState = RandomState * 1664525u + 1013904223u;
		return (int)((RandomState >> 8) % (uint)count);
	}
	int SymbolAt( int reel, int stop )
	{
		var strip = reel == 0 ? Reel0 : reel == 1 ? Reel1 : reel == 2 ? Reel2 : reel == 3 ? Reel3 : Reel4;
		int four = (int)(stop < 4 ? strip.x : stop < 8 ? strip.y : strip.z), place = stop % 4;
		return (place == 0 ? four / 1000 : place == 1 ? four / 100 : place == 2 ? four / 10 : four) % 10;
	}
	void Heard( int sound, float volume, float tone )
	{
		Sound.PlayAt( sound, Isl.ToSbox( PlanetSpace.ToWorld( MachineAt ) ), Volume * volume, tone, Carries / Isl.Inch );
	}

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (knocked down or shot: nothing more is done here)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() && gone.Gone( Person ) ) return;
		if ( Begun == 0 )
		{
			Begun = 1; Gesture = -1;
			if ( !Arrives ) { Phase = 2; Playing = Station; MachineAt = Machine; }
		}
		if ( Arrives )
		{
			var at = new Vector3( 0f, 0f, 0f );
			int mode = 0, stance = 0;
			foreach ( var legs in Scene.All<SyntyStroll>() ) if ( legs.Person == Person ) { at = legs.At; mode = legs.Mode; stance = legs.Stance; }
			var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
			if ( Phase == 0 )
			{
				var chat = Scene.First<SyntyChat>();
				bool done = !chat.IsValid() || (chat.Stage >= SyntyLines.Chats && chat.State == 0);
				// (a word still to be had with somebody at a machine comes first: SyntyVisit)
				foreach ( var visit in Scene.All<SyntyVisit>() ) if ( visit.Guest == Person && visit.Over == 0 ) done = false;
				if ( !done || mode >= 2 ) { DoneAt = 0; return; }
				if ( DoneAt == 0 ) DoneAt = tick;
				if ( tick - DoneAt < (int)(1.5f / dt) ) return;
				RandomState ^= (uint)tick * 747796405u;
				int first = Random( max( Seats, 1 ) );
				for ( int k = 0; k < Seats; k++ )
				{
					int i = (first + k) % Seats;
					var seat = i == 0 ? Seat0 : i == 1 ? Seat1 : i == 2 ? Seat2 : i == 3 ? Seat3 : i == 4 ? Seat4 : i == 5 ? Seat5 : i == 6 ? Seat6 : Seat7;
					if ( length( new Vector3( eye.x - seat.x, 0f, eye.z - seat.z ) ) < 1f ) continue;
					Chosen = i; Phase = 1;
					SeatAt = new Vector3( seat.x, seat.y, seat.z );
					StandAt = SeatAt + StandBy; MachineAt = SeatAt + MachineBy;
					Going = (int)seat.w;
					break;
				}
				return;
			}
			if ( Phase == 1 )
			{
				// the walker got there first: another one, in a moment
				if ( length( new Vector3( eye.x - SeatAt.x, 0f, eye.z - SeatAt.z ) ) < 0.8f ) { Phase = 0; DoneAt = tick; return; }
				if ( length( new Vector3( at.x - StandAt.x, 0f, at.z - StandAt.z ) ) < 0.3f ) { Phase = 2; Playing = Going; Settled = 1; NextAt = tick + (int)(2.5f / dt); }
				return;
			}
			if ( stance != -1 ) return;
		}
		if ( NextAt == 0 ) { NextAt = tick + (int)(3f / dt); Settled = 1; RandomState = (uint)(Person * 7919 + 12345); }
		if ( Settled != 0 && tick >= NextAt )
		{
			RandomState ^= (uint)tick * 747796405u;
			for ( int i = 0; i < 5; i++ ) Stops[i] = Random( 12 );
			Matches = 1;
			for ( int i = 1; i < 5; i++ ) { if ( SymbolAt( i, Stops[i] ) != SymbolAt( 0, Stops[0] ) ) break; Matches++; }
			RoundAt = tick; Rounds++; Settled = 0;
			Gesture = SyntyActs.PointSmall; GestureTime = Time.Now - 0.25f;
			Heard( SyntySounds.Slotspin, 0.8f, 1f );
		}
		if ( Settled != 0 ) return;
		int turned = tick - RoundAt;
		for ( int k = 0; k < 5; k++ )
		{
			if ( turned != 70 + k * 18 ) continue;
			Heard( SyntySounds.Slotstop + k % SyntySounds.SlotstopCount, 0.85f, 0.92f + 0.04f * (float)k );
			if ( k > 0 && k < Matches ) Heard( SyntySounds.Slotding, 0.8f, 1f + 0.16f * (float)(k - 1) );
		}
		if ( turned < 150 ) return;
		Settled = 1;
		NextAt = tick + (int)((Waits.x + (Waits.y - Waits.x) * (float)Random( 100 ) * 0.01f) / dt);
		if ( Matches >= 3 )
		{
			Wins++;
			Heard( Matches == 5 ? SyntySounds.Slotjackpot : Matches == 4 ? SyntySounds.Slotbig : SyntySounds.Slotwin, 1f, 1f );
			Gesture = Matches >= 4 ? SyntyActs.HandOnHeart : SyntyActs.NodLarge; GestureTime = Time.Now + 0.2f;
			NextAt += (int)(3f / dt);
		}
		else if ( Matches == 2 ) Heard( SyntySounds.Slotcoin, 0.7f, 1f );
		else
		{
			int takes = Random( 9 );
			if ( takes < 2 ) { Gesture = takes == 0 ? SyntyActs.HeadshakeDisappointed : SyntyActs.Facepalm; GestureTime = Time.Now + 0.3f; NextAt += (int)(2.5f / dt); }
		}
	}
}
