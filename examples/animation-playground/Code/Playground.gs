/// <summary>
/// The playground's director: how many soldiers are out, the clock they all run on, which effects are switched on,
/// the last emote thrown into the crowd (soldiers work out for themselves when it reaches them), the tour, and the
/// panel on screen. One instance; soldiers and the camera read it.
/// </summary>
[Title( "Playground" ), Category( "Animation Playground" ), Icon( "theater_comedy" )]
public sealed class Playground : GpuComponent
{
	[Property] public int Crowd { get; set; } = 10;
	[Property] public int MaxCrowd { get; set; } = 10;
	/// <summary>Start in the tour (recordings, headless screenshots).</summary>
	[Property] public int StartTour { get; set; } = 0;
	[Property] public Soldier Player { get; set; }
	/// <summary>The ground's GameObject and how thick its slab is (metres): soldiers measure their feet against its top.</summary>
	[Property] public GameObject Ground { get; set; }
	[Property] public float GroundThickness { get; set; } = 2;
	[Property] public ParticleEmitter Dust { get; set; }
	[Property] public ParticleEmitter Sparks { get; set; }
	[Property] public int Crates { get; set; } = 24;

	[State] public int Active;             // soldiers out, not counting the player
	[State] public float Clock;            // seconds of scaled time: what soldiers time everything by
	[State] public float TimeScale;
	[State] public int UseIK, UseLook, UseInertial, UseRagdoll, UseParticles, ShowBones, ShowPanel;
	[State] public Vector3 EmoteOrigin;
	[State] public float EmoteClock;       // Clock when the last emote was thrown
	[State] public int EmoteKind, EmoteCount;
	[State] public int Thrown;             // crates thrown so far: crate Thrown % Crates takes off when this changes
	[State] public Vector3 ThrowFrom, ThrowVelocity;
	[State] public int Tour;
	[State] public float TourClock;
	[State] public float GroundTop;        // the height of the ground's visible surface, inches
	[Local] public float FrameMs;

	public const int Cheer = 0, Wave = 1, Taunt = 2, Dance = 3, Salute = 4, Faint = 5, Kinds = 6;
	/// <summary>How fast an emote travels through the crowd, inches a second (about 9 m/s).</summary>
	public const float RippleSpeed = 350f;
	static readonly string[] KindNames = { "Cheer", "Wave", "Taunt", "Dance", "Salute", "Faint" };
	static readonly int[] Sizes = { 0, 50, 200, 500, 1000, 2000 };

	protected override void OnStart()
	{
		Active = Math.Min( Crowd, MaxCrowd );
		TimeScale = 1;
		UseIK = 1; UseLook = 1; UseInertial = 1; UseRagdoll = 1; UseParticles = 1; ShowPanel = 1;
		EmoteClock = -1000;
		Tour = StartTour;
	}

	void Throw( int kind )
	{
		EmoteKind = kind;
		EmoteOrigin = Player.IsValid() ? Player.WorldPosition : WorldPosition;
		EmoteClock = Clock;
		EmoteCount++;
	}

	/// <summary>The next crate of the pile leaves the player's hands: it reads this and launches itself.</summary>
	void ThrowCrate()
	{
		if ( !Player.IsValid() ) return;
		var facing = Rotation.FromYaw( Player.Yaw );
		float spread = Random.Float( Random.Hash( (uint)Thrown, 7u ), -6, 6 );
		ThrowFrom = Player.WorldPosition + Vector3.Up * 58 + facing.Forward * 34;
		ThrowVelocity = Rotation.FromYaw( Player.Yaw + spread ).Forward * 620 + Vector3.Up * 110;
		Thrown++;
	}

	protected override void OnFixedUpdate()
	{
		Clock += Time.Delta * TimeScale;
		GroundTop = Ground.WorldPosition.z + GroundThickness * 0.5f * 39.37f;
		var keys = Players.Input( Players.Local );
		for ( int i = 0; i < 6; i++ ) if ( keys.KeyPressed( 49 + i ) ) Active = Math.Min( Sizes[i], MaxCrowd );
		if ( keys.KeyPressed( 221 ) ) Active = Math.Min( Active + 50, MaxCrowd );    // ]
		if ( keys.KeyPressed( 219 ) ) Active = Math.Max( Active - 50, 0 );           // [
		if ( keys.KeyPressed( 187 ) ) TimeScale = MathF.Min( TimeScale * 2, 4 );     // =
		if ( keys.KeyPressed( 189 ) ) TimeScale = MathF.Max( TimeScale * 0.5f, 0.125f );   // -
		if ( keys.KeyPressed( Keys.G ) ) Throw( Cheer );
		if ( keys.KeyPressed( Keys.H ) ) Throw( Wave );
		if ( keys.KeyPressed( Keys.J ) ) Throw( Taunt );
		if ( keys.KeyPressed( Keys.K ) ) Throw( Dance );
		if ( keys.KeyPressed( Keys.U ) ) Throw( Salute );
		if ( keys.KeyPressed( Keys.Y ) ) Throw( Faint );
		if ( keys.KeyPressed( Keys.F ) ) ThrowCrate();
		if ( keys.KeyPressed( Keys.I ) ) UseIK = 1 - UseIK;
		if ( keys.KeyPressed( Keys.L ) ) UseLook = 1 - UseLook;
		if ( keys.KeyPressed( Keys.N ) ) UseInertial = 1 - UseInertial;
		if ( keys.KeyPressed( Keys.R ) ) UseRagdoll = 1 - UseRagdoll;
		if ( keys.KeyPressed( Keys.P ) ) UseParticles = 1 - UseParticles;
		if ( keys.KeyPressed( Keys.B ) ) ShowBones = 1 - ShowBones;
		if ( keys.KeyPressed( Keys.Tab ) ) ShowPanel = 1 - ShowPanel;
		if ( keys.KeyPressed( Keys.T ) ) { Tour = 1 - Tour; TourClock = 0; }
		if ( keys.KeyPressed( Keys.M ) ) Scene.Load( 1 - Scene.Index );      // the other scene: the parade of ten, the crowd of a thousand
		if ( Tour != 0 ) RunTour();
	}

	/// <summary>The tour: the features one after another, unattended. Each line is a moment on its clock.</summary>
	void RunTour()
	{
		float before = TourClock;
		TourClock += Time.Delta;
		if ( Passed( before, 0.1f ) ) { Active = Math.Min( 200, MaxCrowd ); TimeScale = 1; }
		if ( Passed( before, 4 ) ) Throw( Cheer );
		if ( Passed( before, 9 ) ) Throw( Wave );
		if ( Passed( before, 14 ) ) Active = Math.Min( 1000, MaxCrowd );
		if ( Passed( before, 16 ) ) Throw( Dance );
		if ( Passed( before, 26 ) ) Throw( Taunt );
		if ( Passed( before, 31 ) ) Throw( Salute );
		for ( int i = 0; i < 8; i++ ) if ( Passed( before, 36 + i * 0.7f ) ) ThrowCrate();
		if ( Passed( before, 46 ) ) { Tour = 0; TourClock = 0; }
	}
	bool Passed( float before, float at ) => before < at && TourClock >= at;

	protected override void OnUpdate()
	{
		FrameMs = MathX.Lerp( FrameMs, Time.FrameDelta * 1000, 0.05f );
		Ui.Begin();
		Ui.Accent = Ui.Hex( "#ffb02e" );
		var screen = Ui.Screen;
		var head = UiStyle.Text with { FontSize = 30, FontWeight = 0.8f, FontColor = Color.White };
		var small = UiStyle.Text with { FontSize = 19, FontColor = Ui.Hex( "#c9d3e3" ) };
		if ( ShowPanel != 0 )
		{
			Ui.BeginPanel( new Rect( 24, 24, 400, 940 ), UiStyle.Panel with { Background = Ui.Hex( "#0c1220d8" ), BorderRadius = 14, Padding = new Vector4( 20, 16, 20, 16 ) }, 7 );
			Ui.Text( Ui.Next( 38 ), "ANIMATION PLAYGROUND", head );
			Ui.Text( Ui.Next( 24 ), $"{Active + 1} soldiers   {FrameMs:F1} ms   {1000 / MathF.Max( FrameMs, 0.01f ):F0} fps", small with { FontColor = Ui.Hex( "#ffd27a" ) } );
			Active = (int)Ui.Slider( "Crowd", Active, 0, MaxCrowd, 10, 0 );
			TimeScale = Ui.Slider( "Time scale", TimeScale, 0.125f, 4, 0.125f, 2 );
			Ui.Text( Ui.Next( 24 ), "Throw an emote into the crowd", small );
			var row = Ui.Next( 44 );
			for ( int i = 0; i < 3; i++ ) if ( Ui.Button( row.Column( i, 3, 8 ), KindNames[i] ) ) Throw( i );
			row = Ui.Next( 44 );
			for ( int i = 3; i < 6; i++ ) if ( Ui.Button( row.Column( i - 3, 3, 8 ), KindNames[i] ) ) Throw( i );
			UseIK = Ui.Toggle( "Foot IK  (I)", UseIK != 0 ) ? 1 : 0;
			UseLook = Ui.Toggle( "Look at  (L)", UseLook != 0 ) ? 1 : 0;
			UseInertial = Ui.Toggle( "Inertial blends  (N)", UseInertial != 0 ) ? 1 : 0;
			UseRagdoll = Ui.Toggle( "Ragdoll hits  (R)", UseRagdoll != 0 ) ? 1 : 0;
			UseParticles = Ui.Toggle( "Bone particles  (P)", UseParticles != 0 ) ? 1 : 0;
			ShowBones = Ui.Toggle( "Show bones  (B)", ShowBones != 0 ) ? 1 : 0;
			if ( Ui.Button( Ui.Next( 44 ), "Throw a crate  (F)" ) ) ThrowCrate();
			if ( Ui.Button( Ui.Next( 44 ), Scene.Index == 0 ? "Load the crowd of 1000  (M)" : "Back to the ten  (M)" ) ) Scene.Load( 1 - Scene.Index );
			if ( Ui.Button( Ui.Next( 44 ), Tour != 0 ? $"Tour  {TourClock:F0} s  (T stops)" : "Tour  (T)" ) ) { Tour = 1 - Tour; TourClock = 0; }
			var keysStyle = small with { FontSize = 16 };
			Ui.Text( Ui.Next( 20 ), "WASD move   Shift sprint   Alt walk   C strafe", keysStyle );
			Ui.Text( Ui.Next( 20 ), "right mouse or Q / E orbit   Z / X zoom   1-6 crowd", keysStyle );
			Ui.Text( Ui.Next( 20 ), "G cheer  H wave  J taunt  K dance  U salute  Y faint", keysStyle );
			Ui.Text( Ui.Next( 20 ), "- = time   M crowd of 1000   Tab hides this panel", keysStyle );
			Ui.EndPanel();
		}
		Ui.End();
	}
}
