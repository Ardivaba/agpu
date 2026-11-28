using static Sandbox.Gpu.Glsl;

/// <summary>
/// Somebody who roams: the figure placed by hand with this Person goes from one thing to do to the next on their own
/// legs (SyntyStroll, by the baked ways: goal WayFirst + the stop) and does it there. A stop is where to stand
/// (Stop: chart metres and the way to face), where to sit if it is a seat (Seat: w 1), what it is about (Thing: what
/// the hands and eyes go to) and what is done (Do: x the kind, y for how many seconds):
///   1 sit a while        on the seat, with a yawn or a look at the watch
///   2 browse             stand before it, think, put a hand to it
///   3 the toilet         sit, be heard, flush
///   4 wash hands         both hands under the tap, turned over one another
///   5 make a coffee      a hand to the machine, the wait, the cup (Cup: a SyntyRoamCup) taken to the mouth and set down
///   6 sit for good       the last stop: there until the scene ends
/// The stops are done in their order.
///
/// What the hands do is Reach, Aim and Palm for each (their own frame: x to their left, y up from the feet, z
/// ahead; RagdollSkin bends the arms to them), a gesture is Gesture (SyntyActs), and Look is where the eyes are.
///
/// The walker coming up to them may be spoken to: once at each stop and once on each way between two, by chance
/// (Chatty), with what suits what they are at (SyntyLines' Roam kinds). On the toilet, anybody near is told so.
/// </summary>
[Title( "Synty roamer" ), Category( "Synty" ), Icon( "directions_walk" ), Order( 33 )]
public sealed class SyntyRoamer : GpuComponent
{
	public const int Most = 8;
	[Property] public int Person { get; set; } = 0;
	[Property] public int WayFirst { get; set; }
	[Property] public int Stops { get; set; }
	[Property] public int Slot { get; set; } = 82;
	[Property] public float Chatty { get; set; } = 0.6f;
	[Property] public float Volume { get; set; } = 0.7f;
	[Property] public DataTexture MouthTrack { get; set; } = "ragdoll/voice-mouth.bin";
	[Property] public Vector4 Stop0 { get; set; }
	[Property] public Vector4 Stop1 { get; set; }
	[Property] public Vector4 Stop2 { get; set; }
	[Property] public Vector4 Stop3 { get; set; }
	[Property] public Vector4 Stop4 { get; set; }
	[Property] public Vector4 Stop5 { get; set; }
	[Property] public Vector4 Stop6 { get; set; }
	[Property] public Vector4 Stop7 { get; set; }
	[Property] public Vector4 Seat0 { get; set; }
	[Property] public Vector4 Seat1 { get; set; }
	[Property] public Vector4 Seat2 { get; set; }
	[Property] public Vector4 Seat3 { get; set; }
	[Property] public Vector4 Seat4 { get; set; }
	[Property] public Vector4 Seat5 { get; set; }
	[Property] public Vector4 Seat6 { get; set; }
	[Property] public Vector4 Seat7 { get; set; }
	[Property] public Vector3 Thing0 { get; set; }
	[Property] public Vector3 Thing1 { get; set; }
	[Property] public Vector3 Thing2 { get; set; }
	[Property] public Vector3 Thing3 { get; set; }
	[Property] public Vector3 Thing4 { get; set; }
	[Property] public Vector3 Thing5 { get; set; }
	[Property] public Vector3 Thing6 { get; set; }
	[Property] public Vector3 Thing7 { get; set; }
	[Property] public Vector2 Do0 { get; set; }
	[Property] public Vector2 Do1 { get; set; }
	[Property] public Vector2 Do2 { get; set; }
	[Property] public Vector2 Do3 { get; set; }
	[Property] public Vector2 Do4 { get; set; }
	[Property] public Vector2 Do5 { get; set; }
	[Property] public Vector2 Do6 { get; set; }
	[Property] public Vector2 Do7 { get; set; }
	/// <summary>Where the cup stands before it is taken, and where it is left.</summary>
	[Property] public Vector3 CupHome { get; set; }
	[Property] public Vector3 CupLeft { get; set; }

	[Local] public int Stop;
	/// <summary>0 on the way to the stop, 1 at it.</summary>
	[Local] public int Phase;
	[Local] public int Since;
	[Local] public int Begun;
	[Local] public Vector3 StandAt;
	[Local] public float StandYaw;
	[Local] public Vector3 SeatAt;
	[Local] public int Sits;
	[Local] public int Gesture = -1;
	[Local] public float GestureTime;
	[Local] public Vector4 ReachL;
	[Local] public Vector4 ReachR;
	[Local] public Vector4 AimL;
	[Local] public Vector4 AimR;
	[Local] public Vector3 PalmL;
	[Local] public Vector3 PalmR;
	[Local] public Vector4 Look;
	[Local] public Vector3 Feet;
	[Local] public Vector3 Head;
	[Local] public Vector4 Lips;
	[Local] public int Speaking = -1;
	[Local] public int SpokenAt;
	[Local] public int QuietUntil;
	[Local] public int SubtitleText;
	[Local] public int SubtitleUntil;
	/// <summary>What has been tried already: whether to speak at this stop and on the way to it, and the sounds and
	/// gestures of what is done there (bits).</summary>
	[Local] public int Tried;
	[Local] public int Done;
	[Local, Size( 8 )] public int[] Told;
	/// <summary>The cup: 0 where it stood, 1 in the hand, 2 where it was left; and where it is.</summary>
	[Local] public int CupHeld;
	[Local] public Vector3 CupAt;
	[Local] public float CupTip;

	Vector4 StopAt( int k ) => k == 0 ? Stop0 : k == 1 ? Stop1 : k == 2 ? Stop2 : k == 3 ? Stop3 : k == 4 ? Stop4 : k == 5 ? Stop5 : k == 6 ? Stop6 : Stop7;
	Vector4 SeatOf( int k ) => k == 0 ? Seat0 : k == 1 ? Seat1 : k == 2 ? Seat2 : k == 3 ? Seat3 : k == 4 ? Seat4 : k == 5 ? Seat5 : k == 6 ? Seat6 : Seat7;
	Vector3 ThingOf( int k ) => k == 0 ? Thing0 : k == 1 ? Thing1 : k == 2 ? Thing2 : k == 3 ? Thing3 : k == 4 ? Thing4 : k == 5 ? Thing5 : k == 6 ? Thing6 : Thing7;
	Vector2 DoOf( int k ) => k == 0 ? Do0 : k == 1 ? Do1 : k == 2 ? Do2 : k == 3 ? Do3 : k == 4 ? Do4 : k == 5 ? Do5 : k == 6 ? Do6 : Do7;

	/// <summary>A place of the room as they have it: x to their left, y up from their feet, z ahead. And back.</summary>
	Vector3 Mine( Vector3 chart, float yaw )
	{
		var off = chart - Feet;
		float turn = radians( yaw );
		return new Vector3( off.x * cos( turn ) - off.z * sin( turn ), off.y, off.x * sin( turn ) + off.z * cos( turn ) );
	}
	Vector3 Theirs( Vector3 own, float yaw )
	{
		float turn = radians( yaw );
		return Feet + new Vector3( own.x * cos( turn ) + own.z * sin( turn ), own.y, -own.x * sin( turn ) + own.z * cos( turn ) );
	}
	/// <summary>As far as an arm goes from its shoulder (left: side 1; right: -1).</summary>
	static Vector3 Within( Vector3 there, float side, float high )
	{
		var shoulder = new Vector3( 0.18f * side, high, 0.02f );
		var arm = there - shoulder;
		float far = length( arm );
		return far > 0.6f ? shoulder + arm / far * 0.6f : there;
	}

	void Heard( int sound, Vector3 at, float volume )
	{
		Sound.PlayAt( sound, Isl.ToSbox( PlanetSpace.ToWorld( at ) ), Volume * volume, 1f, 12f / Isl.Inch );
	}
	bool Once( int bit )
	{
		if ( (Done & (1 << bit)) != 0 ) return false;
		Done |= 1 << bit;
		return true;
	}

	void Say( int kind, int count, int row, int tick, float dt )
	{
		int way = Told[row] % count;
		Told[row] = Told[row] + 1;
		int s = SyntyLines.RoamFirst + kind + way, line = SyntyLines.StoryFirst + s;
		float seconds = SyntyLines.Seconds[line];
		Sound.PlayVoice( Slot, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( Head ) ), SyntyEar.Heard( Head ), 1f, SyntyEar.Carries / Isl.Inch );
		Speaking = line; SpokenAt = tick;
		QuietUntil = tick + (int)((seconds + 6f) / dt);
		SubtitleText = SyntyLines.StoryText + s;
		SubtitleUntil = tick + (int)((seconds + 0.4f) / dt);
	}

	void Arrive( int stop )
	{
		var place = StopAt( stop );
		var seat = SeatOf( stop );
		Stop = stop; Phase = 0; Sits = 0; Done = 0; Tried &= ~1;
		StandAt = new Vector3( place.x, place.y, place.z ); StandYaw = place.w;
		SeatAt = new Vector3( seat.x, seat.y, seat.z );
	}

	[Local] public int Hushed;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (somebody of this has been knocked down or shot: nothing more is said or done here)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() && gone.Gone( Person ) )
		{
			if ( Hushed == 0 ) { Hushed = 1; SubtitleUntil = 0; Sound.Stop( Slot, 0.1f ); Speaking = -1; Lips = new Vector4( 0f, 0f, 0f, 0f ); }
			return;
		}
		if ( Begun == 0 )
		{
			Begun = 1; Speaking = -1; Gesture = -1; CupAt = CupHome;
			Arrive( 0 );
			Feet = SeatOf( 0 ).w > 0.5f ? SeatAt : StandAt;
		}
		float yaw = StandYaw;
		foreach ( var legs in Scene.All<SyntyStroll>() ) if ( legs.Person == Person && legs.Begun != 0 ) { Feet = legs.At; yaw = legs.Yaw; }
		bool seated = Sits != 0 && length( Feet - SeatAt ) < 0.25f;
		Head = Feet + new Vector3( 0f, seated ? 1.2f : 1.65f, 0f );
		if ( tick < SubtitleUntil ) SyntyEar.Follow( Slot, Head );
		if ( Speaking >= 0 )
		{
			float into = (float)(tick - SpokenAt) * dt;
			if ( into > SyntyLines.Seconds[Speaking] ) Speaking = -1;
			else
			{
				float t = into * SyntyLines.MouthRate;
				int k = (int)t;
				Lips = k < SyntyLines.MouthSamples - 1 ? MouthTrack.Load( k, Speaking ) + (MouthTrack.Load( k + 1, Speaking ) - MouthTrack.Load( k, Speaking )) * (t - (float)k) : new Vector4( 0f, 0f, 0f, 0f );
			}
		}
		if ( Speaking < 0 ) Lips = new Vector4( 0f, 0f, 0f, 0f );

		var what = DoOf( Stop );
		int kind = (int)what.x;
		var thing = ThingOf( Stop );
		if ( Phase == 0 && length( new Vector3( Feet.x - StandAt.x, 0f, Feet.z - StandAt.z ) ) < 0.3f ) { Phase = 1; Since = tick; Tried &= ~2; }
		float there = Phase == 1 ? (float)(tick - Since) * dt : -1f;

		// what the hands are wanted for, and the eyes
		var left = new Vector3( 0f, 0f, 0f );
		var right = new Vector3( 0f, 0f, 0f );
		float leftNow = 0f, rightNow = 0f, curl = 0.2f;
		var fingers = new Vector3( 0f, -0.3f, 0.95f );
		var palm = new Vector3( 0f, -1f, 0f );
		var eyes = new Vector4( 0f, 0f, 0f, 0f );
		bool over = false;
		if ( Phase == 1 && kind == 1 )
		{
			Sits = 1;
			if ( there > what.y * 0.45f && Once( 0 ) ) { Gesture = (Person & 1) != 0 ? SyntyActs.Yawn : SyntyActs.CheckWatch; GestureTime = Time.Now; }
			over = there > what.y;
		}
		else if ( Phase == 1 && kind == 2 )
		{
			eyes = new Vector4( thing.x, thing.y, thing.z, 1f );
			if ( there > 1.2f && Once( 0 ) ) { Gesture = SyntyActs.ChinScratch; GestureTime = Time.Now; }
			float touch = smoothstep( what.y * 0.55f, what.y * 0.55f + 0.5f, there ) * (1f - smoothstep( what.y - 1.1f, what.y - 0.5f, there ));
			right = Within( Mine( thing, yaw ), -1f, 1.38f ); rightNow = touch;
			fingers = new Vector3( 0f, 0.2f, 0.98f ); palm = new Vector3( 0.3f, -0.2f, 0.9f ); curl = 0.3f;
			over = there > what.y;
		}
		else if ( Phase == 1 && kind == 3 )
		{
			Sits = there < what.y - 2.2f ? 1 : 0;
			if ( there > what.y * 0.35f && Once( 0 ) ) Heard( SyntySounds.Plop, thing, 0.8f );
			if ( there > what.y * 0.5f && Once( 1 ) ) Heard( SyntySounds.Plop + 1 % SyntySounds.PlopCount, thing, 0.9f );
			if ( there > what.y * 0.6f && Once( 2 ) ) Heard( SyntySounds.Plop + 2 % SyntySounds.PlopCount, thing, 0.7f );
			if ( there > what.y - 1.6f && Once( 3 ) ) Heard( SyntySounds.Flush, thing, 1f );
			// (stood up, a hand to the flush behind them is not reached for: they turn and go)
			over = there > what.y;
		}
		else if ( Phase == 1 && kind == 4 )
		{
			eyes = new Vector4( thing.x, thing.y, thing.z, 1f );
			if ( there > 0.5f && Once( 0 ) ) Heard( SyntySounds.Tap, thing, 0.8f );
			float wash = smoothstep( 0.2f, 0.9f, there ) * (1f - smoothstep( what.y - 0.9f, what.y - 0.2f, there ));
			var basin = Mine( thing, yaw );
			float rub = there * 5.5f;
			left = Within( basin + new Vector3( 0.05f + 0.03f * sin( rub ), 0.03f * cos( rub * 0.5f ), -0.02f + 0.03f * cos( rub ) ), 1f, 1.38f ); leftNow = wash;
			right = Within( basin + new Vector3( -0.05f - 0.03f * sin( rub ), 0.03f * sin( rub * 0.5f ), -0.02f - 0.03f * cos( rub ) ), -1f, 1.38f ); rightNow = wash;
			fingers = new Vector3( 0f, -0.55f, 0.83f ); curl = 0.25f;
			if ( there > what.y - 0.1f && Once( 1 ) ) { Gesture = SyntyActs.InspectHands; GestureTime = Time.Now; }
			over = there > what.y + 3.4f;
		}
		else if ( Phase == 1 && kind == 5 )
		{
			// the button, the wait while it pours, the cup to the mouth and down on the counter
			float pours = 5.5f, lift = pours + 1.4f, sip = lift + 1.1f, down = sip + 2.2f, put = down + 1f;
			eyes = new Vector4( thing.x, thing.y, thing.z, 1f );
			var button = Within( Mine( thing, yaw ), -1f, 1.38f );
			var cup = Within( Mine( CupHome + new Vector3( 0f, 0.05f, 0f ), yaw ), -1f, 1.38f );
			var mouth = new Vector3( -0.04f, 1.5f, 0.2f );
			var rest = Within( Mine( CupLeft + new Vector3( 0f, 0.05f, 0f ), yaw ), -1f, 1.38f );
			if ( there > 0.9f && Once( 0 ) ) Heard( SyntySounds.Brew, thing, 0.8f );
			if ( there < pours )
			{
				right = button; rightNow = smoothstep( 0.2f, 0.7f, there ) * (1f - smoothstep( 1.3f, 1.9f, there ));
				fingers = new Vector3( 0f, 0.1f, 0.99f ); palm = new Vector3( 0f, -0.3f, 0.95f ); curl = 0.5f;
			}
			else
			{
				float up = smoothstep( lift, sip, there ), back = smoothstep( down, put, there );
				right = there < lift ? cup : cup + (mouth - cup) * up + (rest - mouth) * back;
				rightNow = smoothstep( pours, pours + 0.6f, there ) * (1f - smoothstep( put + 0.2f, put + 0.8f, there ));
				fingers = new Vector3( 0.25f, 0.1f, 0.96f ); palm = new Vector3( 1f, 0f, 0f ); curl = 0.8f;
				if ( there > lift - 0.2f && CupHeld == 0 ) CupHeld = 1;
				if ( there > put && CupHeld == 1 ) { CupHeld = 2; Heard( SyntySounds.Putdown, CupLeft, 0.5f ); }
				CupTip = 55f * smoothstep( sip, sip + 0.5f, there ) * (1f - smoothstep( down - 0.6f, down, there ));
				if ( up > 0.5f && back < 0.5f ) eyes = new Vector4( 0f, 0f, 0f, 0f );
			}
			over = there > put + 1.2f;
		}
		else if ( Phase == 1 && kind == 6 )
		{
			Sits = 1;
			int beat = (int)(there / 22f);
			if ( there > 8f && (Done >> 8) != beat + 1 ) { Done = (Done & 255) | ((beat + 1) << 8); Gesture = beat % 3 == 0 ? SyntyActs.CheckWatch : beat % 3 == 1 ? SyntyActs.Yawn : SyntyActs.ChinScratch; GestureTime = Time.Now; }
		}

		var wasL = new Vector3( ReachL.x, ReachL.y, ReachL.z );
		var wasR = new Vector3( ReachR.x, ReachR.y, ReachR.z );
		var heldL = ReachL.w < 0.03f ? left : wasL + (left - wasL) * min( dt * 14f, 1f );
		var heldR = ReachR.w < 0.03f ? right : wasR + (right - wasR) * min( dt * 14f, 1f );
		if ( leftNow > 0f ) { ReachL = new Vector4( heldL.x, heldL.y, heldL.z, ReachL.w + (leftNow - ReachL.w) * min( dt * 10f, 1f ) ); AimL = new Vector4( fingers.x, fingers.y, fingers.z, curl ); PalmL = new Vector3( -palm.x, palm.y, palm.z ); }
		else ReachL = new Vector4( wasL.x, wasL.y, wasL.z, ReachL.w - ReachL.w * min( dt * 6f, 1f ) );
		if ( rightNow > 0f ) { ReachR = new Vector4( heldR.x, heldR.y, heldR.z, ReachR.w + (rightNow - ReachR.w) * min( dt * 10f, 1f ) ); AimR = new Vector4( fingers.x, fingers.y, fingers.z, curl ); PalmR = palm; }
		else ReachR = new Vector4( wasR.x, wasR.y, wasR.z, ReachR.w - ReachR.w * min( dt * 6f, 1f ) );
		CupAt = CupHeld == 1 ? Theirs( new Vector3( ReachR.x + 0.03f, ReachR.y - 0.05f, ReachR.z + 0.03f ), yaw ) : CupHeld == 2 ? CupLeft : CupHome;
		if ( CupHeld != 1 ) CupTip = 0f;

		// the walker near: a word, perhaps, and eyes for them while it is said
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		float far = length( new Vector3( eye.x - Feet.x, 0f, eye.z - Feet.z ) );
		bool near = far < 2.4f && abs( eye.y - Head.y ) < 1.6f;
		if ( Speaking >= 0 && far < 5f ) eyes = new Vector4( eye.x, eye.y, eye.z, 1f );
		if ( near && Speaking < 0 && tick >= QuietUntil )
		{
			int bit = Phase == 0 ? 1 : 2;
			bool engaged = Phase == 1 && kind == 3;
			if ( engaged || (Tried & bit) == 0 )
			{
				Tried |= bit;
				if ( engaged || Random.Float( Random.Hash( (uint)(tick + Person * 977), 83u ), 0f, 1f ) < Chatty )
				{
					if ( Phase == 0 ) Say( SyntyLines.RoamPassing, SyntyLines.RoamPassingCount, 6, tick, dt );
					else if ( kind == 1 ) Say( SyntyLines.RoamSofa, SyntyLines.RoamSofaCount, 0, tick, dt );
					else if ( kind == 2 ) Say( SyntyLines.RoamShelf, SyntyLines.RoamShelfCount, 1, tick, dt );
					else if ( kind == 3 ) Say( SyntyLines.RoamOccupied, SyntyLines.RoamOccupiedCount, 2, tick, dt );
					else if ( kind == 4 ) Say( SyntyLines.RoamBasin, SyntyLines.RoamBasinCount, 3, tick, dt );
					else if ( kind == 5 ) Say( SyntyLines.RoamCoffee, SyntyLines.RoamCoffeeCount, 4, tick, dt );
					else Say( SyntyLines.RoamBar, SyntyLines.RoamBarCount, 5, tick, dt );
				}
			}
		}
		// (at the last stop a word may be had again after a while)
		if ( !near && Phase == 1 && kind == 6 && tick >= QuietUntil + (int)(30f / dt) ) Tried &= ~2;
		Look = eyes;

		if ( over && Stop + 1 < min( Stops, Most ) ) Arrive( Stop + 1 );
	}
}
