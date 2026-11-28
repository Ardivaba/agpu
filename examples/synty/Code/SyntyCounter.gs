using static Sandbox.Gpu.Glsl;

/// <summary>
/// Somebody counting money at a workstation, one batch after another (the figure placed by hand with this Person,
/// seated at Seat; the wad that goes round is SyntyWad's, by Station). A batch is the unit of the room's work:
///
///   the left hand goes to the stack waiting (Supply) and takes a wad of loose notes off it, carries it to the note
///   counter's hopper (Hopper) and lays it in; the machine runs the notes through (it is heard, and Shown counts up
///   to what the wad holds: Notes of Worth each), stops with a beep, and the wad lies in its tray (Tray); the right
///   hand takes it from there and sets it on the counted pile (Sorted) as a bundle. Batches and Total are what has
///   been done since the shift began.
///
/// The wad is never anywhere a hand has not put it: lying where it was taken from or laid, or in the hand (ReachL /
/// ReachR: where each palm is wanted, in the handler's own frame, x to their left, y up from where they sit, z ahead;
/// AimL / AimR the fingers' way and how far they close, PalmL / PalmR the palm's: RagdollSkin bends the arm to it, and
/// the back when the arm is short). A wad lies across the palm that holds it, so it is turned as that hand is, and a
/// hand is turned half the way its arm lies. Whoever looks at the machine reads its counter (SyntyHud).
/// </summary>
[Title( "Synty counter" ), Category( "Synty" ), Icon( "payments" ), Order( 35 )]
public sealed class SyntyCounter : GpuComponent
{
	[Property] public int Person { get; set; } = 12;
	[Property] public int Station { get; set; }
	/// <summary>Where the handler sits (chart metres) and the way they face (degrees).</summary>
	[Property] public Vector3 Seat { get; set; }
	[Property] public float Yaw { get; set; } = 180f;
	/// <summary>Chart metres, each where a wad lies there (the middle of its underside): on the stack waiting, in the
	/// machine's hopper, in its tray, on the counted pile.</summary>
	[Property] public Vector3 Supply { get; set; }
	[Property] public Vector3 Hopper { get; set; }
	[Property] public Vector3 Tray { get; set; }
	[Property] public Vector3 Sorted { get; set; }
	/// <summary>Notes a second through the machine, and the voice its run is heard on.</summary>
	[Property] public float Rate { get; set; } = 26f;
	[Property] public int Voice { get; set; } = 53;
	[Property] public float Carries { get; set; } = 9f;
	/// <summary>From a palm to the underside of the wad under it (metres): the wad's thickness and a little.</summary>
	[Property] public float Grip { get; set; } = 0.053f;

	/// <summary>0 a breath, 1 a hand to a wad, 2 the wad to the hopper, 3 counting, 4 a hand to the tray, 5 the wad to the pile.</summary>
	[Local] public int Phase;
	[Local] public int Until;
	[Local] public int Began;
	[Local] public int Notes;
	[Local] public int Worth;
	[Local] public float Shown;
	[Local] public int Batches;
	[Local] public int Total;
	/// <summary>The wad: where (chart metres), whether there is one, tipped (degrees: its far edge down) and turned
	/// (degrees to the handler's left of lying along the way they face).</summary>
	[Local] public Vector3 WadAt;
	[Local] public int WadOut;
	[Local] public float WadTilt;
	[Local] public float WadTurn;
	[Local] public Vector4 ReachL;
	[Local] public Vector4 ReachR;
	[Local] public Vector4 AimL;
	[Local] public Vector4 AimR;
	[Local] public Vector3 PalmL;
	[Local] public Vector3 PalmR;
	[Local] public uint RandomState;
	[Local] public int Begun;

	int Random( int count )
	{
		RandomState = RandomState * 1664525u + 1013904223u;
		return (int)((RandomState >> 8) % (uint)count);
	}

	/// <summary>A place as the handler has it, and theirs as the room has it.</summary>
	Vector3 Mine( Vector3 chart )
	{
		var off = chart - Seat;
		float turn = radians( Yaw );
		return new Vector3( off.x * cos( turn ) - off.z * sin( turn ), off.y, off.x * sin( turn ) + off.z * cos( turn ) );
	}
	Vector3 Theirs( Vector3 own )
	{
		float turn = radians( Yaw );
		return Seat + new Vector3( own.x * cos( turn ) + own.z * sin( turn ), own.y, own.z * cos( turn ) - own.x * sin( turn ) );
	}
	/// <summary>How a hand over a place is turned (degrees to its own left): half the way its arm lies.</summary>
	float HandTurn( Vector3 own, bool left ) => 0.5f * degrees( atan( own.x - (left ? 0.18f : -0.18f), max( own.z - 0.02f, 0.05f ) ) );
	/// <summary>How a wad lying at a place is turned for that hand to take it: across its palm.</summary>
	float Lying( Vector3 chart, bool left ) => 90f + HandTurn( Mine( chart ), left );
	Vector3 Fingers( float turn, float pitch )
	{
		float t = radians( turn ), p = radians( pitch );
		return new Vector3( sin( t ) * cos( p ), -sin( p ), cos( t ) * cos( p ) );
	}
	Vector3 Under( float turn, float pitch )
	{
		float t = radians( turn ), p = radians( pitch );
		return new Vector3( -sin( p ) * sin( t ), -cos( p ), -sin( p ) * cos( t ) );
	}

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (knocked down or shot: nothing more is done here)
		var downed = Scene.First<RagdollPlay>();
		if ( downed.IsValid() && downed.Gone( Person ) ) return;
		if ( Begun == 0 ) { Begun = 1; RandomState = (uint)(Person * 7919 + Station * 31 + 5); WadAt = Supply; WadTurn = Lying( Supply, true ); Until = tick + (int)((2f + (float)Random( 30 ) * 0.1f) / dt); }
		float along = Until > Began ? clamp( (float)(tick - Began) / (float)(Until - Began), 0f, 1f ) : 1f;
		float eased = along * along * (3f - 2f * along);
		// where the wad is wanted, tipped and turned how, and the hand that has to do with it (1 the left, 2 the right);
		// carried, it is where that hand is
		var wanted = WadAt;
		float pitch = 0f, lying = WadTurn;
		int hand = 0;
		bool carried = false;
		if ( Phase == 1 ) { wanted = Supply; lying = Lying( Supply, true ); hand = 1; }
		else if ( Phase == 2 )
		{
			wanted = mix( Supply, Hopper, eased ) + new Vector3( 0f, sin( along * 3.14159f ) * 0.16f, 0f );
			pitch = smoothstep( 0.45f, 1f, along ) * 20f;
			hand = 1; carried = true;
		}
		else if ( Phase == 3 )
		{
			// through the machine: the wad sinks out of the hopper and comes up in the tray; the counter runs
			Shown = min( Shown + Rate * dt, (float)Notes );
			float through = Shown / max( (float)Notes, 1f );
			wanted = through < 0.5f ? Hopper - new Vector3( 0f, through * 0.12f, 0f ) : Tray + new Vector3( 0f, (through - 1f) * 0.06f, 0f );
			pitch = through < 0.5f ? 20f : 0f;
			lying = through < 0.5f ? Lying( Hopper, true ) : 90f;
			Sound.Loop( Voice, SyntySounds.Notecount, Isl.ToSbox( PlanetSpace.ToWorld( Hopper ) ), 0.5f * SyntyEar.Near( Hopper ), 1f, Carries / Isl.Inch );
		}
		else if ( Phase == 4 ) { wanted = Tray; lying = 90f + (Lying( Tray, false ) - 90f) * eased; hand = 2; }
		else if ( Phase == 5 )
		{
			wanted = mix( Tray, Sorted, eased ) + new Vector3( 0f, sin( along * 3.14159f ) * 0.14f, 0f );
			hand = 2; carried = true;
		}

		for ( int h = 1; h <= 2; h++ )
		{
			bool left = h == 1;
			var was = left ? ReachL : ReachR;
			var kept = new Vector3( was.x, was.y, was.z );
			if ( hand != h )
			{
				// nothing for this hand: it goes back to where the seat has it
				var gone = new Vector4( was.x, was.y, was.z, was.w - was.w * min( dt * 6f, 1f ) );
				if ( left ) ReachL = gone; else ReachR = gone;
				continue;
			}
			var shoulder = new Vector3( left ? 0.18f : -0.18f, 0.9f, 0.02f );
			var own = Mine( wanted );
			float turn = HandTurn( own, left );
			var palm = Under( turn, pitch );
			var there = own - palm * Grip;
			// as far as an arm and a back bent to it go
			var arm = there - shoulder;
			float far = length( arm );
			if ( far > 0.8f ) there = shoulder + arm / far * 0.8f;
			var held = was.w < 0.03f ? there : kept + (there - kept) * min( dt * 16f, 1f );
			var now = new Vector4( held.x, held.y, held.z, was.w + (1f - was.w) * min( dt * 10f, 1f ) );
			var fingers = Fingers( turn, pitch + 9f );
			var aim = new Vector4( fingers.x, fingers.y, fingers.z, carried ? 0.55f : 0.2f + 0.35f * eased );
			if ( left ) { ReachL = now; AimL = aim; PalmL = palm; }
			else { ReachR = now; AimR = aim; PalmR = palm; }
			if ( carried ) { wanted = Theirs( held + palm * Grip ); lying = 90f + turn; }
		}
		if ( WadOut != 0 ) { WadAt = wanted; WadTilt = pitch; WadTurn = lying; }
		if ( Phase == 3 ? Shown < (float)Notes : tick < Until ) return;

		Began = tick;
		if ( Phase == 0 )
		{
			// the next wad, on the stack waiting
			Notes = 60 + Random( 61 );
			Worth = Random( 3 ) == 0 ? 100 : Random( 2 ) == 0 ? 50 : 20;
			Shown = 0f;
			WadAt = Supply; WadTilt = 0f; WadTurn = Lying( Supply, true ); WadOut = 1;
			Phase = 1; Until = tick + (int)(0.7f / dt);
		}
		else if ( Phase == 1 )
		{
			Sound.PlayAt( SyntySounds.Packtake, Isl.ToSbox( PlanetSpace.ToWorld( Supply ) ), 0.5f * SyntyEar.Near( Supply ), 1.1f, Carries / Isl.Inch );
			Phase = 2; Until = tick + (int)(0.8f / dt);
		}
		else if ( Phase == 2 ) { Phase = 3; Until = tick; }
		else if ( Phase == 3 )
		{
			Sound.Stop( Voice, 0.05f );
			Sound.PlayAt( SyntySounds.Notebeep, Isl.ToSbox( PlanetSpace.ToWorld( Hopper ) ), 0.5f * SyntyEar.Near( Hopper ), 1f, Carries / Isl.Inch );
			Phase = 4; Until = tick + (int)((0.6f + (float)Random( 10 ) * 0.05f) / dt);
		}
		else if ( Phase == 4 ) { Phase = 5; Until = tick + (int)(0.9f / dt); }
		else
		{
			Batches++; Total += Notes * Worth;
			WadOut = 0;
			Sound.PlayAt( SyntySounds.Packput, Isl.ToSbox( PlanetSpace.ToWorld( Sorted ) ), 0.5f * SyntyEar.Near( Sorted ), 0.9f, Carries / Isl.Inch );
			Phase = 0; Until = tick + (int)((1.2f + (float)Random( 25 ) * 0.1f) / dt);
		}
	}
}
