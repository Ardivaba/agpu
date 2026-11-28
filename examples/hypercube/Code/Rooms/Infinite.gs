/// <summary>
/// Room 6, The Infinite: bigger on the inside. The puzzle, "Read the door" (PUZZLES.md 6): a chasm behind a glass rail
/// cuts the exit off. The standing door drops you out of its twin, which drifts along the ceiling; the door shows the
/// ground below the twin, so step through when it shows the far ledge. Landing there solves the room. A low block along one wall holds a corridor that never ends: its two ends
/// are portals onto each other, so you walk on and on, the lamps and the doorway repeating ahead. A door standing in the room
/// leads into the same room from above: through it you see the room from its far side, looking back at the door, and
/// stepping through you fall out of its twin, hanging high up and turned round. The window on the outside wall looks
/// into The Fractal, the next room, as if it stood right behind that wall (a pane that marches the Fractal's field).
/// Views 1-4 are the portals (the main camera moved by each portal's map, clipped at its exit: Camera.View,
/// InfiniteBlock's Render.ShowView); deeper than views go, the corridor is traced on into fog.
/// Walking through is seamless: the visitor pulls Warp() every tick and keeps his speed and his look.
/// </summary>
[Title( "The Infinite" ), Category( "Hypercube" ), Icon( "all_inclusive" )]
public sealed class Infinite : RoomShow
{
	// ---- the portals, in room axes (the room's centre is 0, the floor z = -Half). Each is a rectangle on a plane across
	// x (the corridor's ends) or across y (the doors), entered from the side Side() points to, and carries you by Move.
	// The corridor (y -192..-128, z up to -88) runs x -170..70: its ends map onto each other (L = 240). The doors face
	// along y, so their views look at the exit wall (the window wall would show black: views show no views).
	public const float CorridorL = 240, CorridorA = 70, CorridorB = -170, CorridorY0 = -192, CorridorY1 = -128, CorridorTop = -88;
	/// <summary>
	/// The door on the floor (on the plane y = 20, x -60..-4, 96 tall: walk through it towards +y) and its twin, Lift
	/// inches up, that drifts along the ceiling: at TwinY (its scene place is HighY). You come out of it still facing +y,
	/// and fall; the air brakes you (Pull) so you land below where it hung.
	/// </summary>
	public const float DoorY = 20, DoorX0 = -60, DoorX1 = -4, DoorH = 96, HighY = 170, Lift = 250;
	/// <summary>The chasm (Room.FloorGap: y 60..130, the full width), its glass rail on the near side, and the far ledge.</summary>
	public const float GapY0 = 60, GapY1 = 130, RailY0 = 52, RailTop = -40, LedgeY = 132;
	/// <summary>The twin's drift loop (seconds, from when he engages): TwinAt( t ) is its y.</summary>
	public const float Cycle = 13;
	/// <summary>Death causes (DeathCause): 1 the chasm.</summary>
	public const int CauseChasm = 1;
	/// <summary>The view each portal shows (view 0 is the shell's window).</summary>
	public const int ViewA = 1, ViewB = 2, ViewDoor = 3, ViewHigh = 4, Portals = 3;
	/// <summary>The eye is carried through a little before the plane (it never gets inside the near plane) ...</summary>
	const float Early = 2.5f;
	/// <summary>... and a visitor turning back just after landing in a corridor end is carried back again.</summary>
	const float Catch = 10;
	const int Slots = 4;

	[State] bool Looking, DownCorridor;
	[State, Size( 4 )] Vector3[] LastFeet;
	[State, Size( 4 )] int[] Tracked;
	/// <summary>Time.Now of the last portal trip (the whoosh).</summary>
	[State] public float TripAt = -100;
	/// <summary>Where the twin hangs now (room y), and when its drift (re)started.</summary>
	[State] public float TwinY = -60, DriftFrom;
	/// <summary>The twin hangs over the far ledge: a drop now lands there (the door frame's nudge glow reads it).</summary>
	[State] public bool Ready;
	/// <summary>The hint ladder's tier + 1 (0 none): 1 the door frame glows while it's right, 3 it also pulses.</summary>
	[State] public int Nudge;
	/// <summary>The first fall into the chasm is caught (once a run): he drops out of the twin instead (PACING.md).</summary>
	[State] public bool Caught;
	/// <summary>When he last dropped out of the twin, and his velocity then (the air brake reads it).</summary>
	[State] public float DropAt = -100;
	[State] public Vector3 DropVel;
	[State] bool Tripped, NearGap;

	// ===================================================================== the portals

	/// <summary>The axis a portal's plane is across: (1, 0, 0) for the corridor's ends, (0, 1, 0) for the doors.</summary>
	static Vector3 Axis( int k ) => k < 2 ? new Vector3( 1, 0, 0 ) : new Vector3( 0, 1, 0 );
	static float Plane( int k ) => k == 0 ? CorridorA : k == 1 ? CorridorB : k == 2 ? DoorY : HighY;
	/// <summary>The side a portal is entered from, along its axis (+1: from the + side, walking towards -).</summary>
	static float Side( int k ) => k == 0 ? -1 : k == 1 ? 1 : -1;
	/// <summary>The across coordinate of l in a portal's plane (y for the corridor's ends, x for the doors).</summary>
	static float Across( int k, Vector3 l ) => k < 2 ? l.y : l.x;
	/// <summary>The middle of a portal's entrance and of its exit (room axes), and the turn between them (degrees of yaw).</summary>
	Vector3 In( int k ) => k == 0 ? new Vector3( CorridorA, 0, 0 ) : k == 1 ? new Vector3( CorridorB, 0, 0 ) : k == 2 ? DoorLow : DoorHigh;
	Vector3 Out( int k ) => k == 0 ? new Vector3( CorridorB, 0, 0 ) : k == 1 ? new Vector3( CorridorA, 0, 0 ) : k == 2 ? DoorHigh : DoorLow;
	static float Turn( int k ) => 0;
	static Vector3 DoorLow => new Vector3( (DoorX0 + DoorX1) / 2, DoorY, DoorH / 2 - Half );
	Vector3 DoorHigh => new Vector3( (DoorX0 + DoorX1) / 2, TwinY, DoorH / 2 - Half + Lift );

	/// <summary>The twin's y at t seconds into its drift: over the entry side (a drop lands safe), out over the chasm and a
	/// pause there (the wrong time), over the far ledge for 2 s (the right time), and back. A 13 s loop.</summary>
	public static float TwinAt( float t )
	{
		t = t - Cycle * MathF.Floor( t / Cycle );
		if ( t < 3 ) return -60;
		if ( t < 5 ) return Ease( -60, 95, (t - 3) / 2 );
		if ( t < 8 ) return 95;
		if ( t < 9 ) return Ease( 95, 160, t - 8 );
		if ( t < 11 ) return 160;
		return Ease( 160, -60, (t - 11) / 2 );
	}

	static float Ease( float a, float b, float x ) => a + (b - a) * MathX.SmoothStep( 0, 1, x );
	/// <summary>A portal's map in world space, as the visitor takes it: p' = Rotation.FromYaw( Turn ) * p + Move.</summary>
	Vector3 Move( int k ) => WorldPosition + Out( k ) - Rotation.FromYaw( Turn( k ) ) * (WorldPosition + In( k ));
	/// <summary>The portal's rectangle on its plane: (across0, across1, z0, z1).</summary>
	static Vector4 Rect( int k ) => k < 2 ? new Vector4( CorridorY0, CorridorY1, -Half, CorridorTop )
		: k == 2 ? new Vector4( DoorX0, DoorX1, -Half, DoorH - Half ) : new Vector4( DoorX0, DoorX1, Lift - Half, Lift + DoorH - Half );
	static int ViewOf( int k ) => k == 0 ? ViewA : k == 1 ? ViewB : k == 2 ? ViewDoor : ViewHigh;
	static float CatchOf( int k ) => k < 2 ? Catch : Early;

	static bool InRect( int k, Vector3 l, Vector4 r ) { float u = Across( k, l ); return u > r.x && u < r.y && l.z > r.z && l.z < r.w; }

	/// <summary>
	/// The visitor's pull hook: if his eye went from `from` to `to` through a portal (or he turned back just after
	/// landing), the map that carries him through: (move, yaw). Zero otherwise.
	/// </summary>
	public override Vector4 Warp( Vector3 from, Vector3 to )
	{
		if ( !Awake ) return Vector4.Zero;
		var f = from - WorldPosition;
		var t = to - WorldPosition;
		for ( int k = 0; k < Portals; k++ )
		{
			float s = Side( k ), x = Plane( k );
			var axis = Axis( k );
			float df = (f.Dot( axis ) - x) * s, dt = (t.Dot( axis ) - x) * s;
			bool toward = dt < df;
			bool crossed = df >= Early && dt < Early;
			bool caught = toward && dt < Early && dt > -CatchOf( k );
			if ( (crossed || caught) && InRect( k, t, Rect( k ) ) )
			{
				var m = Move( k );
				return new Vector4( m.x, m.y, m.z, Turn( k ) );
			}
		}
		// the first fall into the chasm is caught: he drops out of the twin instead
		if ( !Caught && t.z < -Half - 90 && t.y > GapY0 - 20 && t.y < GapY1 + 20 && MathF.Abs( t.x ) < Half )
		{
			var to2 = DoorHigh + new Vector3( 0, 0, Visitor.EyeHeight - DoorH / 2 );
			var m = to2 - t;
			return new Vector4( m.x, m.y, m.z, 0 );
		}
		return Vector4.Zero;
	}

	// ===================================================================== the solids (walls, roof, frames)

	/// <summary>The blocks the visitor bumps into, in room axes (min, max). The portal caps are solid from outside only.</summary>
	static Vector3 BoxMin( int i ) =>
		i == 0 ? new Vector3( -192, -128, -192 ) :      // the corridor's front wall, left of its doorway
		i == 1 ? new Vector3( -28, -128, -192 ) :       // right of the doorway
		i == 2 ? new Vector3( -72, -128, -100 ) :       // over the doorway
		i == 3 ? new Vector3( -192, -192, -88 ) :       // the roof
		i == 7 ? new Vector3( -192, RailY0, -192 ) :    // the glass rail along the chasm
		i == 4 ? new Vector3( -68, 16, -192 ) :         // the door's posts and lintel
		i == 5 ? new Vector3( -4, 16, -192 ) :
		new Vector3( -68, 16, -96 );
	static Vector3 BoxMax( int i ) =>
		i == 0 ? new Vector3( -72, -120, -80 ) :
		i == 1 ? new Vector3( 78, -120, -80 ) :
		i == 2 ? new Vector3( -28, -120, -80 ) :
		i == 3 ? new Vector3( 78, -120, -80 ) :
		i == 7 ? new Vector3( 192, GapY0, RailTop ) :
		i == 4 ? new Vector3( -60, 24, -88 ) :
		i == 5 ? new Vector3( 4, 24, -88 ) :
		new Vector3( 4, 24, -88 );
	const int Boxes = 8;

	public override Vector3 Solid( Vector3 p, float r )
	{
		if ( !Awake ) return p;
		var l = p - WorldPosition;
		for ( int i = 0; i < Boxes; i++ ) l = PushOut( l, BoxMin( i ), BoxMax( i ), r );
		// the corridor's far end (cap A, x 70..78) is a wall from outside, a portal from inside
		if ( l.x > 74 ) l = PushOut( l, new Vector3( 70, CorridorY0, -192 ), new Vector3( 78, CorridorY1, CorridorTop ), r );
		return l + WorldPosition;
	}

	/// <summary>The air brake after a drop out of the twin: his sideways speed dies in about 0.1 s, so he lands right below it.</summary>
	public override Vector3 Pull( Vector3 p )
	{
		if ( Time.Now - DropAt > 1.2f || (p - WorldPosition).z < -Half + 40 ) return Vector3.Zero;
		return -DropVel.WithZ( 0 ) * 20;
	}

	static Vector3 PushOut( Vector3 l, Vector3 lo, Vector3 hi, float r )
	{
		var c = new Vector3( Math.Clamp( l.x, lo.x, hi.x ), Math.Clamp( l.y, lo.y, hi.y ), Math.Clamp( l.z, lo.z, hi.z ) );
		var d = l - c;
		float len = d.Length;
		if ( len >= r ) return l;
		if ( len > 1e-4f ) return c + d * (r / len);
		// the centre is inside the box: out through the nearest face
		float px = MathF.Min( l.x - lo.x, hi.x - l.x ), py = MathF.Min( l.y - lo.y, hi.y - l.y ), pz = MathF.Min( l.z - lo.z, hi.z - l.z );
		if ( px <= py && px <= pz ) return l.WithX( l.x - lo.x < hi.x - l.x ? lo.x - r : hi.x + r );
		if ( py <= pz ) return l.WithY( l.y - lo.y < hi.y - l.y ? lo.y - r : hi.y + r );
		return l.WithZ( l.z - lo.z < hi.z - l.z ? lo.z - r : hi.z + r );
	}

	// ===================================================================== the views

	protected override void OnShowFrame()
	{
		var main = Camera.Main;
		var eye = main.WorldPosition;
		for ( int k = 0; k < 2; k++ )
		{
			// the corridor's ends: the main camera moved by the portal's map, and nothing between it and the exit
			var view = Camera.View( ViewOf( k ) );
			view.Set( eye + Move( k ), main.WorldRotation, main.FieldOfView, 1 );
			view.SetClipPlane( WorldPosition + Out( k ), Axis( k ) * -Side( k ) );
		}
		// the door: a screen showing the ground below the twin, from where his eye would be, looking down and ahead
		var door = Camera.View( ViewDoor );
		var at = WorldPosition + DoorHigh + new Vector3( 0, 0, Visitor.EyeHeight - DoorH / 2 );
		door.Set( at, new Angles( 89, 90, 0 ).ToRotation(), 80, 1 );
		door.SetScreen( WorldPosition + DoorLow + new Vector3( 0, 0.5f, 0 ), new Vector3( (DoorX1 - DoorX0) / 2, 0, 0 ), new Vector3( 0, 0, DoorH / 2 ) );
		door.ClearClipPlane();
		Camera.View( ViewHigh ).Disable();
		// the window is a pane (InfiniteBlock, Style 3) that marches The Fractal itself: a view can't show traced draws,
		// so the shell's window view stays off
		Camera.View( Room.WindowView ).Disable();
	}

	protected override void OnSleep()
	{
		for ( int k = 0; k < 4; k++ ) Camera.View( k + 1 ).Disable();
		Camera.View( Room.WindowView ).Disable();
		for ( int s = 0; s < Slots; s++ ) Tracked[s] = 0;
	}

	// ===================================================================== the story

	protected override void OnShowTick()
	{
		// the window looks into The Fractal: keep its shape moving while that room sleeps
		var fractal = Scene.First<Fractal>();
		if ( fractal.IsValid() ) fractal.Peek();
		var room = Room;
		// the twin's drift: it waits over the entry side until he steps out of the safe spot (Engaged), and starts over on a reset
		float run = Engaged && !Solved ? Time.Now - MathF.Max( DriftFrom, EngagedAt ) : 0;
		TwinY = Solved ? 160 : TwinAt( MathF.Max( run, 0 ) );
		Ready = TwinY > LedgeY + 10;
		bool looking = false, down = false, nearGap = false;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Alive || v.Slot >= Slots ) continue;
			int s = v.Slot;
			// inside: the room, or the chasm's column under it (a fall there is still ours: the catch, the death)
			var lc = Local( v.Centre );
			bool inside = Inside( v.Centre ) || (MathF.Abs( lc.x ) < Half && MathF.Abs( lc.y ) < Half && lc.z < -Half && lc.z > -Half - 1600);
			// a portal trip: the visitor jumped further than he can walk in a tick, without a respawn
			if ( inside && Tracked[s] != 0 && (v.Feet - LastFeet[s]).Length > 120 && Time.Now - v.RespawnedAt > 0.5f )
			{
				Raise( EvB );
				TripAt = Time.Now;
				if ( v.IsLocal ) Sfx.Play2D( Sfx.Portal, (uint)EventCount[EvB], 0.75f * Sfx.Duck( Duck ) );   // the whoosh (recorded)
				// out of the twin (it's high up): brake his sideways speed so he lands below it
				if ( Local( v.Feet ).z > 0 )
				{
					DropAt = Time.Now;
					DropVel = v.Velocity;
					if ( v.IsLocal ) Sfx.Play2D( Sfx.PortalWhoosh, (uint)EventCount[EvB], 0.7f * Sfx.Duck( Duck ) );
					// caught: he came up out of the chasm (PACING.md: once a run, June's I-CAUGHT)
					if ( LastFeet[s].z - WorldPosition.z < -Half - 60 && !Caught ) { Caught = true; Moment(); }
					else Tripped = true;
				}
			}
			else if ( Time.Now - DropAt < 1.2f ) DropVel = v.Velocity;
			// the solve: standing on the far ledge
			var lf = Local( v.Feet );
			if ( v.Living && v.Grounded && lf.y > LedgeY && lf.z < -Half + 20 && inside ) Solve();
			if ( v.Living && lf.y > RailY0 - 90 && lf.y < RailY0 && lf.z < -Half + 30 ) nearGap = true;
			LastFeet[s] = v.Feet;
			Tracked[s] = inside ? 1 : 0;
			if ( !inside ) continue;
			// EvA: looked into the window; EvC: in the corridor, looking along it (the loop repeating ahead of him)
			if ( room.Window >= 0 && v.Forward.Dot( Room.Faces[room.Window] ) > 0.85f ) looking = true;
			var l = Local( v.Centre );
			if ( l.y < CorridorY1 && l.x > CorridorB && l.x < CorridorA && MathF.Abs( v.Forward.x ) > 0.9f ) down = true;
		}
		if ( looking && !Looking ) { Raise( EvA ); Sfx.Play2D( Sfx.WindowSting, (uint)EventCount[EvA], 0.5f * Sfx.Duck( Duck ) ); }
		if ( down && !DownCorridor ) Raise( EvC );
		// the tell: the first time he comes to the rail (June: I-GAP)
		if ( nearGap && !NearGap ) Tell();
		NearGap = nearGap;
		if ( !Solved ) Progress = MathF.Max( Progress, Tripped ? 0.4f : 0 );
		Sounds();
		Looking = looking;
		DownCorridor = down;
	}

	/// <summary>He came back to life in here: the twin starts its drift over (from over the entry side).</summary>
	protected override void OnReset()
	{
		DriftFrom = Time.Now;
		DropAt = -100;
	}

	protected override void OnWake()
	{
		DriftFrom = Time.Now;
		Nudge = 0;
	}

	protected override void OnNudge( int tier ) => Nudge = tier + 1;

	protected override int FallCause => CauseChasm;

	// ===================================================================== the sound

	// the recorded beds (Code/Sfx.gs): the void's wind over the chasm and the door's hum near it, each x the pacing Bed
	[Local] float WindAt, HumAt;
	[Local] int WindK, HumK;
	void Sounds()
	{
		if ( !Occupied ) return;
		float near = 0, door = 0;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.IsLocal || !v.Alive ) continue;
			var l = Local( v.Feet );
			near = 1 - MathX.SmoothStep( 40, 220, MathF.Abs( l.y - (GapY0 + GapY1) / 2 ) );
			door = 1 - MathX.SmoothStep( 30, 200, (l - DoorLow).WithZ( 0 ).Length );
		}
		float duck = Sfx.Duck( Duck ) * Bed;
		if ( Time.Now >= WindAt )
		{
			if ( WindAt < Time.Now - Sfx.SegPeriod ) WindAt = Time.Now;
			Sfx.Seg2D( Sfx.VoidWindSeg, WindK++, 0.35f * near * duck, 1 );
			WindAt += Sfx.SegPeriod;
		}
		if ( Time.Now >= HumAt )
		{
			if ( HumAt < Time.Now - Sfx.SegPeriod ) HumAt = Time.Now;
			Sfx.Seg2D( Sfx.PortalHumSeg, HumK++, 0.3f * door * duck, Ready ? 1.06f : 1 );
			HumAt += Sfx.SegPeriod;
		}
	}

	/// <summary>A Shepard tone: four octaves rising for ever and never getting higher (the portal whoosh is recorded: Sfx.Portal).</summary>
	protected override Vector2 OnAudio( float t )
	{
		if ( !Awake ) return Vector2.Zero;
		float climb = Time.Now * 0.035f;
		float sound = 0;
		for ( int i = 0; i < 4; i++ )
		{
			float octave = MathX.Fract( (i + climb) / 4 ) * 4;          // 0..4 octaves above the base
			float hz = 55 * MathF.Pow( 2, octave );
			float bell = MathF.Exp( -MathF.Pow( (octave - 2) / 1.1f, 2 ) );
			sound += MathF.Sin( MathF.Tau * Audio.Oscillator( i, hz ) ) * bell;
		}
		sound *= 0.05f * Wake;
		float v = sound * (1 - 0.5f * Duck);
		return new Vector2( v, v );
	}
}
