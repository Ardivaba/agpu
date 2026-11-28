/// <summary>
/// The level's controller, one per scene: the camera, the level keys, the score and the text on screen.
/// The charges themselves are the BlastSensors' business; this reads the first one to show what is armed.
///
/// Camera: the mouse looks, W A S D fly, Q / E down / up, Shift faster, the arrow keys circle the structure, F goes back
/// to the start view. 1-6 arm charge groups, - / = the delay, Space detonates, R resets, 7 8 9 0 load the levels,
/// B switches between the small and the big build of the level.
/// </summary>
[Title( "Demolition" ), Category( "Demolition" ), Icon( "domain_disabled" ), Order( 40 )]
public sealed class Demolition : GpuComponent
{
	[Property] public Vector3 Focus { get; set; }
	[Property] public int Pieces { get; set; }
	[Property] public int Welds { get; set; }
	[Property] public int Charges { get; set; }
	[Property] public int Groups { get; set; }
	/// <summary>The safe drop zone on the ground (inches, s&amp;box x and y).</summary>
	[Property] public Vector2 SafeMin { get; set; }
	[Property] public Vector2 SafeMax { get; set; }
	[Property] public int Level { get; set; }
	[Property] public int Big { get; set; }
	[Property, Range( 20, 120 )] public float FieldOfView { get; set; } = 55;

	// the camera
	[State] public Vector3 Eye;
	[State] public Angles Look;
	[State] public Vector3 StartEye;

	// the score, counted every tick from the pieces
	[State] public int Down;              // pieces more than a metre from where they stood
	[State] public int Outside;           // of those, the ones outside the safe zone
	[State] public int Touched;           // pieces that touched something protected (contact list, or bounds overlap)
	[State] public int Moving;            // pieces moving faster than 0.2 m/s
	[State] public int BrokenPieces;      // pieces the blast broke
	[State] public int Bodies;            // pieces still in the solver
	[State] public int WeldsHolding;
	[State] public int WeldsSnapped;      // welds the solver broke
	[State] public int WeldsCut;          // welds a blast cut
	[State] public int ProtectedHits;     // pieces whose contact list (the physics engine's) had something protected in it
	[State] public float BlastImpulse;    // N s applied to all pieces so far
	[State] public int Score;             // 0..100 once fired
	[State] public int Settled;           // 1 when fired and nothing moves any more
	[State] public int Fired;
	[State] public int ArmedNow;
	[State] public int DelayTicks;
	[State] public int SinceFired;        // ticks
	[State] public int Detail;            // the blast detail: patches along a face's edge
	[State] public int BlastTicks;        // how long the armed charges sound, from the detonation (ticks)
	[State] public int Blasting;          // 1 while they do
	[State] public int Work;              // pressure pulses the sensors worked out this tick, all pieces together

	// the physics engine's own counters, as of the last step (read on the GPU, no readback)
	[State] public int PhysBodies;        // bodies alive in the solver
	[State] public int PhysAwake;         // of those, awake
	[State] public int PhysPairs;         // pairs the broadphase handed to the narrowphase
	[State] public int PhysContacts;      // pairs that touch
	[State] public int PhysJoints;        // active joints
	[State] public int PhysSteps;         // steps simulated
	[State] public int PhysColours;       // graph colours the solver used
	[State] public int PhysLarge;         // bodies too big for the grid (the ground): tested against everything
	[State] public int PhysDropped;       // commands dropped (queue full) + pairs over capacity: 0 or the numbers are not to be trusted

	[Glsl( "int(sg_phys_counters[{0}])" )] static int Counter( int index ) => 0;

	static readonly string[] Names = { "Chimney", "Bridge", "Tower block", "Factory" };

	protected override void OnStart()
	{
		Eye = WorldPosition;
		StartEye = Eye;
		Look = Rotation.LookAt( ( Focus - Eye ).Normal ).Angles();
	}

	protected override void OnFixedUpdate()
	{
		// levels: 7 8 9 0, the other size: B, again: R
		for ( int k = 0; k < 4; k++ )
			if ( Glsl.sgKeyPressed( k == 3 ? 48 : 55 + k ) > 0.5f ) Scene.Load( k + Big * 4 );
		if ( Glsl.sgKeyPressed( 82 ) > 0.5f ) Scene.Load( Level + Big * 4 );
		if ( Glsl.sgKeyPressed( 66 ) > 0.5f ) Scene.Load( Level + ( 1 - Big ) * 4 );

		PhysBodies = Counter( 24 ); PhysAwake = Counter( 25 ); PhysPairs = Counter( 0 ); PhysContacts = Counter( 7 );
		PhysJoints = Counter( 29 ); PhysSteps = Counter( 41 ); PhysColours = Counter( 59 ); PhysLarge = Counter( 3 );
		PhysDropped = Counter( 27 ) + Counter( 2 ) + Counter( 1 ) + Counter( 5 ) + Counter( 6 );

		var sensor = Scene.First<BlastSensor>();
		ArmedNow = sensor.ArmedNow;
		DelayTicks = sensor.DelayTicks;
		Fired = sensor.FiredAt != 0 ? 1 : 0;
		SinceFired = Fired != 0 ? sensor.Ticks - sensor.FiredAt : 0;
		Detail = sensor.Detail;
		int armedGroups = 0;
		for ( int g = 0; g < 6; g++ ) armedGroups += ( ArmedNow >> g ) & 1;
		BlastTicks = ( armedGroups - 1 ) * DelayTicks + 54;          // the last group's push and suction (48 ticks), and the wave's way
		Blasting = Fired != 0 && SinceFired <= BlastTicks ? 1 : 0;

		int down = 0, outside = 0, touched = 0, moving = 0, broken = 0, gone = 0, hits = 0;
		float kick = 0;
		foreach ( var b in Scene.All<BlastBody>() )
		{
			down += b.Down;
			outside += b.Outside;
			touched += b.Touched != 0 || b.Struck != 0 ? 1 : 0;
			hits += b.Struck != 0 ? 1 : 0;
			moving += b.Speed > 0.2f ? 1 : 0;
			kick += b.Kick;
			gone += b.Gone;
		}
		int work = 0;
		foreach ( var s in Scene.All<BlastSensor>() ) { broken += s.Broken; work += s.Work; }
		Work = work;
		int holding = 0, snapped = 0, cut = 0;
		foreach ( var w in Scene.All<Weld>() )
		{
			holding += w.State == 0 ? 1 : 0;
			snapped += w.State == 1 ? 1 : 0;
			cut += w.State == 2 ? 1 : 0;
		}
		Bodies = Pieces - gone; Down = down; Outside = outside; Touched = touched; Moving = moving; BrokenPieces = broken; BlastImpulse = kick;
		WeldsHolding = holding; WeldsSnapped = snapped; WeldsCut = cut; ProtectedHits = hits;

		// the score: the share brought down, less twice the share that lies outside the zone, less 5 for every piece
		// that ended up against something protected
		float n = MathF.Max( Pieces, 1 );
		float score = 100f * down / n - 200f * outside / n - 5f * touched;
		Score = Fired != 0 ? (int)MathF.Max( 0f, MathF.Round( score ) ) : 0;
		Settled = Fired != 0 && SinceFired > 120 && moving == 0 ? 1 : 0;
	}

	protected override void OnUpdate()
	{
		// ---- the camera
		float dt = MathF.Min( Time.Delta, 0.1f );
		Look += Input.AnalogLook;
		float turn = ( Input.Down( "leftarrow" ) ? 1f : 0f ) - ( Input.Down( "rightarrow" ) ? 1f : 0f );
		float lift = ( Input.Down( "uparrow" ) ? 1f : 0f ) - ( Input.Down( "downarrow" ) ? 1f : 0f );
		if ( turn != 0f || lift != 0f )
		{
			// circle the structure, keeping it in view
			var arm = Eye - Focus;
			arm = Rotation.FromYaw( turn * 50f * dt ) * arm;
			float flat = MathF.Sqrt( arm.x * arm.x + arm.y * arm.y );
			float pitch = MathF.Atan2( arm.z, flat ) + lift * 0.6f * dt;
			pitch = MathX.Clamp( pitch, 0.03f, 1.45f );
			float len = arm.Length;
			float yaw = MathF.Atan2( arm.y, arm.x );
			arm = new Vector3( MathF.Cos( yaw ) * MathF.Cos( pitch ), MathF.Sin( yaw ) * MathF.Cos( pitch ), MathF.Sin( pitch ) ) * len;
			Eye = Focus + arm;
			Look = Rotation.LookAt( ( Focus - Eye ).Normal ).Angles();
		}
		if ( Glsl.sgKeyPressed( 70 ) > 0.5f )
		{
			Eye = StartEye;
			Look = Rotation.LookAt( ( Focus - Eye ).Normal ).Angles();
		}
		Look = Look.WithPitch( Look.pitch.Clamp( -89, 89 ) );
		var aim = Look.ToRotation();
		var move = Input.AnalogMove;
		var wish = aim.Forward * move.x + aim.Left * move.y;
		wish += Vector3.Up * ( ( Glsl.sgKeyDown( 69 ) ? 1f : 0f ) - ( Glsl.sgKeyDown( 81 ) ? 1f : 0f ) );
		Eye += wish * ( Input.Down( "Run" ) ? 1600f : 500f ) * dt;
		if ( Eye.z < 20f && Level != 1 ) Eye = Eye.WithZ( 20f );
		Camera.Main.WorldPosition = Eye;
		Camera.Main.WorldRotation = aim;
		Camera.Main.FieldOfView = FieldOfView;

		// ---- the text: two small lines. In a browser the page beside the game says all of this: nothing is drawn.
		if ( Platform.IsWeb ) return;
		Ui.Begin();
		var screen = Ui.Screen;
		var line = UiStyle.Text with { FontSize = 22, FontColor = Color.White, TextShadowColor = new Color( 0, 0, 0, 0.9f ), TextShadowOffset = new Vector2( 1, 2 ) };
		string top = $"{Names[Level]}";
		if ( Big != 0 ) top += " (big)";
		top += $"  •  {Pieces} pieces  •  charges";
		for ( int g = 0; g < Groups; g++ ) top += ( ( ArmedNow >> g ) & 1 ) != 0 ? $" [{g + 1}]" : $" {g + 1}";
		top += $"  •  delay {DelayTicks / 60f:F2} s  •  detail {Detail}";
		Ui.Text( new Rect( 16, 8, screen.Width - 32, 28 ), top, line );
		string state = "1-6 arm, - = delay, J K L detail, Space detonates, R reset, 7 8 9 0 level, B size";
		if ( Fired != 0 ) state = $"down {Down} of {Pieces}  •  outside the zone {Outside}  •  protected hit {Touched}  •  score {Score}";
		if ( Fired != 0 && Settled == 0 ) state += $"  •  {Moving} moving";
		Ui.Text( new Rect( 16, 36, screen.Width - 32, 28 ), state, line );
		Ui.End();
	}
}
