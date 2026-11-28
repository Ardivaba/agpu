/// <summary>
/// The ragdoll lab's director: a row of soldiers and one button per situation a ragdoll has to survive (dropped,
/// pushed, hit by a crate at the head / chest / shin, down the stairs, in a pile), at three strengths, in slow motion
/// if wanted. Soldiers (LabSoldier) and crates (LabCrate) read what it says and act on their own; it also is the camera.
/// docs/ragdolls.md says what to look for.
/// </summary>
[Title( "Ragdoll Lab" ), Category( "Animation Playground" ), Icon( "science" )]
public sealed class RagdollLab : GpuComponent
{
	/// <summary>Soldiers in the row (their Index 0 .. Row - 1); the stairs' soldier and the pile follow.</summary>
	[Property] public int Row { get; set; } = 6;
	[Property] public int Crates { get; set; } = 8;
	[Property] public GameObject Ground { get; set; }
	[Property] public float GroundThickness { get; set; } = 2;
	/// <summary>Play this command when the scene starts (headless captures): 0 = none, else Command + 1.</summary>
	[Property] public int StartWith { get; set; } = 0;

	[State] public float Clock;            // seconds of scaled time
	[State] public float TimeScale;
	[State] public int Command, Count;     // the last command and how many were given: soldiers act when Count changes
	[State] public int Target;             // a row index, or -1 = the whole row
	[State] public int Strength;           // 0 light, 1 medium, 2 hard
	[State] public int AutoGetUp, ShowShapes, ShowLimits, ShowPanel;
	[State] public int Thrown;             // crates thrown so far: crate (Thrown - 1) % Crates takes off when this changes
	[State] public Vector3 ThrowFrom, ThrowVelocity;
	[State] public int Queue, QueueKind;   // crate throws still to launch at the row, one a tick
	[State] public float GroundTop;
	[State] public float Yaw, Pitch, Reach;
	[State] public Vector3 Focus;
	[Local] public float FrameMs;

	public const int Reset = 0, Drop = 1, PushFront = 2, PushBack = 3, PushSide = 4, CrateHead = 5, CrateChest = 6, CrateLeg = 7, Stairs = 8, Pile = 9, GetUp = 10;
	const float Inch = 39.37f;
	/// <summary>Row spacing, inches; the row runs along Y, centred, facing Front (the camera's side).</summary>
	public const float Spacing = 1.7f * Inch;
	/// <summary>The way the row faces: the models' front with no rotation.</summary>
	public static Vector3 Front => new Vector3( -1, 0, 0 );
	/// <summary>The foot of the stairs' top step and the spot the pile lands on, from the lab's GameObject (tools/make-lab.mjs puts them there).</summary>
	public Vector3 StairsTop => WorldPosition + new Vector3( 14, -330, 63 );
	public Vector3 PileSpot => WorldPosition + new Vector3( 0, 330, 0 );
	static readonly string[] StrengthNames = { "Light", "Medium", "Hard" };

	/// <summary>Where row soldier k stands.</summary>
	public Vector3 Spot( int k ) => WorldPosition + new Vector3( 0, ( k - ( Row - 1 ) * 0.5f ) * Spacing, 0 );
	/// <summary>Impulse of a push at this strength, N s times inches (what Ragdoll takes).</summary>
	public float PushImpulse => ( Strength == 0 ? 20f : Strength == 1 ? 55f : 160f ) * Inch;
	/// <summary>Speed of a thrown 14 kg crate at this strength, inches a second (22, 55 and 165 N s on an 80 kg body).</summary>
	public float CrateSpeed => ( Strength == 0 ? 1.6f : Strength == 1 ? 4f : 12f ) * Inch;

	protected override void OnStart()
	{
		TimeScale = 1;
		Target = -1;
		Strength = 2;
		AutoGetUp = 1; ShowPanel = 1;
		Yaw = 0; Pitch = 12; Reach = 330;
		Focus = WorldPosition + Vector3.Up * 40;
		if ( StartWith > 0 ) Give( StartWith - 1 );
	}

	void Give( int command )
	{
		Command = command;
		Count++;
		if ( command >= CrateHead && command <= CrateLeg ) { Queue = Target < 0 ? Row : 1; QueueKind = command; }
	}

	/// <summary>The next crate leaves for a soldier of the row: from 3 m in front of him, at the height asked for.</summary>
	void ThrowNext()
	{
		int k = Target < 0 ? Row - Queue : Target;
		float height = ( QueueKind == CrateHead ? 1.62f : QueueKind == CrateChest ? 1.28f : 0.4f ) * Inch;
		float speed = CrateSpeed, flight = 3 * Inch / speed;
		ThrowFrom = Spot( k ).WithZ( GroundTop + height ) + Front * 3 * Inch;
		// aimed to arrive at that height: half of gravity's pull over the flight goes into the start
		ThrowVelocity = -Front * speed + Vector3.Up * 0.5f * 386f * flight;
		Thrown++;
		Queue--;
	}

	protected override void OnFixedUpdate()
	{
		Clock += Time.Delta * TimeScale;
		GroundTop = Ground.WorldPosition.z + GroundThickness * 0.5f * Inch;
		var keys = Players.Input( Players.Local );
		if ( keys.KeyPressed( 49 ) ) Give( Drop );           // 1
		if ( keys.KeyPressed( 50 ) ) Give( PushFront );      // 2
		if ( keys.KeyPressed( 51 ) ) Give( PushBack );       // 3
		if ( keys.KeyPressed( 52 ) ) Give( PushSide );       // 4
		if ( keys.KeyPressed( 53 ) ) Give( CrateHead );      // 5
		if ( keys.KeyPressed( 54 ) ) Give( CrateChest );     // 6
		if ( keys.KeyPressed( 55 ) ) Give( CrateLeg );       // 7
		if ( keys.KeyPressed( 56 ) ) Give( Stairs );         // 8
		if ( keys.KeyPressed( 57 ) ) Give( Pile );           // 9
		if ( keys.KeyPressed( Keys.G ) ) Give( GetUp );
		if ( keys.KeyPressed( Keys.R ) ) Give( Reset );
		if ( keys.KeyPressed( Keys.F ) ) Strength = ( Strength + 1 ) % 3;
		if ( keys.KeyPressed( 187 ) ) TimeScale = MathF.Min( TimeScale * 2, 1 );          // =
		if ( keys.KeyPressed( 189 ) ) TimeScale = MathF.Max( TimeScale * 0.5f, 0.125f );   // -
		if ( keys.KeyPressed( 221 ) ) Target = Target >= Row - 1 ? -1 : Target + 1;       // ]
		if ( keys.KeyPressed( 219 ) ) Target = Target < 0 ? Row - 1 : Target - 1;         // [
		if ( keys.KeyPressed( Keys.B ) ) ShowShapes = 1 - ShowShapes;
		if ( keys.KeyPressed( Keys.L ) ) ShowLimits = 1 - ShowLimits;
		if ( keys.KeyPressed( Keys.U ) ) AutoGetUp = 1 - AutoGetUp;
		if ( keys.KeyPressed( Keys.Tab ) ) ShowPanel = 1 - ShowPanel;
		if ( keys.KeyPressed( Keys.M ) ) Scene.Load( 0 );      // back to the playground
		if ( Queue > 0 ) ThrowNext();
	}

	protected override void OnUpdate()
	{
		float dt = Time.FrameDelta;
		FrameMs = MathX.Lerp( FrameMs, dt * 1000, 0.05f );
		var keys = Players.Input( Players.Local );
		if ( ( keys.Buttons & 2 ) != 0 ) { var look = keys.LookDelta; Yaw += look.yaw; Pitch = MathX.Clamp( Pitch + look.pitch, -5, 80 ); }
		Yaw += ( ( keys.KeyDown( Keys.Q ) ? 1f : 0f ) - ( keys.KeyDown( Keys.E ) ? 1f : 0f ) ) * 110 * dt;
		Reach = MathX.Clamp( Reach + ( ( keys.KeyDown( Keys.X ) ? 1f : 0f ) - ( keys.KeyDown( Keys.Z ) ? 1f : 0f ) ) * 260 * dt, 80, 1200 );
		// look at the chosen soldier's spot, the stairs or the pile, whichever the last command was about
		var want = Command == Stairs ? StairsTop + Front * 50 - Vector3.Up * 25 : Command == Pile ? PileSpot + Vector3.Up * 40
			: ( Target < 0 ? WorldPosition : Spot( Target ) ) + Vector3.Up * 40;
		Focus = Vector3.Lerp( want, Focus, MathF.Exp( -4 * dt ) );
		var rot = new Angles( Pitch, Yaw, 0 ).ToRotation();
		var eye = Focus - rot.Forward * Reach;
		if ( eye.z < GroundTop + 6 ) eye = eye.WithZ( GroundTop + 6 );
		Camera.Main.WorldPosition = eye;
		Camera.Main.WorldRotation = rot;
		Camera.Main.FieldOfView = 50;

		Ui.Begin();
		Ui.Accent = Ui.Hex( "#7ad1ff" );
		var head = UiStyle.Text with { FontSize = 30, FontWeight = 0.8f, FontColor = Color.White };
		var small = UiStyle.Text with { FontSize = 19, FontColor = Ui.Hex( "#c9d3e3" ) };
		if ( ShowPanel != 0 )
		{
			Ui.BeginPanel( new Rect( 24, 24, 400, 900 ), UiStyle.Panel with { Background = Ui.Hex( "#0c1220d8" ), BorderRadius = 14, Padding = new Vector4( 20, 16, 20, 16 ) }, 7 );
			Ui.Text( Ui.Next( 38 ), "RAGDOLL LAB", head );
			Ui.Text( Ui.Next( 24 ), $"{FrameMs:F1} ms   {( Target < 0 ? "the whole row" : $"soldier {Target + 1}" )}   ( [ ] )", small with { FontColor = Ui.Hex( "#a6e3ff" ) } );
			var row = Ui.Next( 44 );
			for ( int i = 0; i < 3; i++ ) if ( Ui.Button( row.Column( i, 3, 8 ), Strength == i ? $"[ {StrengthNames[i]} ]" : StrengthNames[i] ) ) Strength = i;
			TimeScale = Ui.Slider( "Time scale  (- =)", TimeScale, 0.125f, 1, 0.125f, 3 );
			if ( Ui.Button( Ui.Next( 44 ), "Drop from 2 m  (1)" ) ) Give( Drop );
			// short labels under a heading, so every button fits its column at any panel width
			Ui.Text( Ui.Next( 22 ), "Push  (2 3 4)", small );
			row = Ui.Next( 44 );
			if ( Ui.Button( row.Column( 0, 3, 8 ), "Front" ) ) Give( PushFront );
			if ( Ui.Button( row.Column( 1, 3, 8 ), "Back" ) ) Give( PushBack );
			if ( Ui.Button( row.Column( 2, 3, 8 ), "Side" ) ) Give( PushSide );
			Ui.Text( Ui.Next( 22 ), "A crate at the  (5 6 7)", small );
			row = Ui.Next( 44 );
			if ( Ui.Button( row.Column( 0, 3, 8 ), "Head" ) ) Give( CrateHead );
			if ( Ui.Button( row.Column( 1, 3, 8 ), "Chest" ) ) Give( CrateChest );
			if ( Ui.Button( row.Column( 2, 3, 8 ), "Shin" ) ) Give( CrateLeg );
			row = Ui.Next( 44 );
			if ( Ui.Button( row.Column( 0, 2, 8 ), "Stairs  (8)" ) ) Give( Stairs );
			if ( Ui.Button( row.Column( 1, 2, 8 ), "Pile  (9)" ) ) Give( Pile );
			row = Ui.Next( 44 );
			if ( Ui.Button( row.Column( 0, 2, 8 ), "Get up  (G)" ) ) Give( GetUp );
			if ( Ui.Button( row.Column( 1, 2, 8 ), "Reset  (R)" ) ) Give( Reset );
			if ( Ui.Button( Ui.Next( 40 ), "Back to the playground  (M)" ) ) Scene.Load( 0 );
			AutoGetUp = Ui.Toggle( "Get up when settled  (U)", AutoGetUp != 0 ) ? 1 : 0;
			ShowShapes = Ui.Toggle( "Ragdoll shapes  (B)", ShowShapes != 0 ) ? 1 : 0;
			ShowLimits = Ui.Toggle( "Joint limits  (L)", ShowLimits != 0 ) ? 1 : 0;
			var keysStyle = small with { FontSize = 16 };
			Ui.Text( Ui.Next( 20 ), "F strength   [ ] which soldier   - = slow", keysStyle );
			Ui.Text( Ui.Next( 20 ), "right mouse, Q / E orbit   Z / X zoom", keysStyle );
			Ui.Text( Ui.Next( 20 ), "Tab hides this panel", keysStyle );
			Ui.EndPanel();
		}
		Ui.End();
	}
}
