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
	/// <summary>How many march in each drill squad (the scene's): one squad is run on the GPU, the other on the CPU.</summary>
	[Property] public int Squad { get; set; } = 8;

	[State] public int Active;             // soldiers out, not counting the player
	[State] public int Spawned;            // crowd soldiers that exist: the scene's, then clones (Spawn)
	[State] public float Clock;            // seconds of scaled time: what soldiers time everything by
	[State] public float TimeScale;
	[State] public int UseIK, UseLook, UseInertial, UseRagdoll, UseParticles, ShowBones, ShowPanel;
	[State] public Vector3 EmoteOrigin;
	[State] public float EmoteClock;       // Clock when the last emote was thrown
	[State] public int EmoteKind, EmoteCount;
	[State] public int Thrown;             // crates thrown so far: crate Thrown % Crates takes off when this changes
	[State] public Vector3 ThrowFrom, ThrowVelocity;
	[State] public int SquadOn;            // the drill squad that marches: 0 the GPU's, 1 the CPU's (the marchers count V themselves)
	[State] public int Tour;
	[State] public float TourClock;
	[State] public float GroundTop;        // the height of the ground's visible surface, inches
	[Local] public float FrameMs;
	[Local] public float SquadGpuMs, SquadCpuMs;   // the frame time while each squad marched (smoothed): the switch's numbers

	public const int Cheer = 0, Wave = 1, Taunt = 2, Dance = 3, Salute = 4, Faint = 5, Kinds = 6;
	/// <summary>How fast an emote travels through the crowd, inches a second (about 9 m/s).</summary>
	public const float RippleSpeed = 350f;
	static readonly string[] KindNames = { "Cheer", "Wave", "Taunt", "Dance", "Salute", "Faint" };
	static readonly int[] Sizes = { 0, 50, 200, 500, 1000, 2000 };

	protected override void OnStart()
	{
		Active = Math.Min( Crowd, MaxCrowd );
		foreach ( var s in Scene.All<Soldier>() ) if ( s.Index >= 1 ) Spawned++;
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
		// the crowd's voice for it, from where it was thrown (Sfx.CrowdCheer .. CrowdFaint follow Cheer .. Faint)
		// each reaction has the same number of takes (tools/sounds.json), one after the other: pick one of this kind's
		uint take = Random.Hash( (uint)EmoteCount, 7u ) % (uint)Sfx.CrowdCheerCount;
		Sound.PlayAt( Sfx.CrowdCheer + kind * Sfx.CrowdCheerCount + (int)take, EmoteOrigin + Vector3.Up * 60, 1, 0.97f + 0.06f * Random.Float( Random.Hash( (uint)EmoteCount, 3u ) ), 3000 );
	}

	/// <summary>A soldier's bones as dotted lines on the screen: Bones.World reads any skinned GameObject's bones.</summary>
	void Skeleton( GameObject g, Color color )
	{
		var pelvis = Bones.World( g, "pelvis" ).Position;
		var chest = Bones.World( g, "spine_03" ).Position;
		var neck = Bones.World( g, "neck_01" ).Position;
		Dots( pelvis, chest, color ); Dots( chest, neck, color ); Dots( neck, Bones.World( g, "head" ).Position + Vector3.Up * 6, color );
		var elbowL = Bones.World( g, "lowerarm_l" ).Position;
		var elbowR = Bones.World( g, "lowerarm_r" ).Position;
		var shoulderL = Bones.World( g, "upperarm_l" ).Position;
		var shoulderR = Bones.World( g, "upperarm_r" ).Position;
		Dots( neck, shoulderL, color ); Dots( shoulderL, elbowL, color ); Dots( elbowL, Bones.World( g, "hand_l" ).Position, color );
		Dots( neck, shoulderR, color ); Dots( shoulderR, elbowR, color ); Dots( elbowR, Bones.World( g, "hand_r" ).Position, color );
		var hipL = Bones.World( g, "thigh_l" ).Position;
		var hipR = Bones.World( g, "thigh_r" ).Position;
		var kneeL = Bones.World( g, "calf_l" ).Position;
		var kneeR = Bones.World( g, "calf_r" ).Position;
		var ankleL = Bones.World( g, "foot_l" ).Position;
		var ankleR = Bones.World( g, "foot_r" ).Position;
		Dots( pelvis, hipL, color ); Dots( hipL, kneeL, color ); Dots( kneeL, ankleL, color ); Dots( ankleL, Bones.World( g, "ball_l" ).Position, color );
		Dots( pelvis, hipR, color ); Dots( hipR, kneeR, color ); Dots( kneeR, ankleR, color ); Dots( ankleR, Bones.World( g, "ball_r" ).Position, color );
	}
	void Dots( Vector3 a, Vector3 b, Color color )
	{
		for ( int i = 0; i <= 4; i++ )
		{
			var p = Ui.WorldToScreen( Vector3.Lerp( a, b, i * 0.25f ) );
			float size = i == 0 ? 7 : 3;
			if ( p.z > 0 ) Ui.Fill( new Rect( p.x - size * 0.5f, p.y - size * 0.5f, size, size ), color, size * 0.5f );
		}
	}

	/// <summary>
	/// More soldiers than exist: clone the next batch from the scene's own ten (GameObject.Clone: mesh, bones, body and
	/// component, each clone a new soldier). Soldier k is cloned from soldier (k - 1) % 10 + 1, so the bodies take turns;
	/// the tag tells each clone its batch and its source, from which it works out its index and where it stands. Soldiers
	/// are never removed: a smaller crowd hides the rest.
	/// </summary>
	void Spawn()
	{
		if ( Active <= Spawned || Spawned >= MaxCrowd ) return;
		int first = Spawned, count = Math.Min( Math.Min( Active, MaxCrowd ) - Spawned, 100 );
		int kinds = Soldier.Prototypes;
		foreach ( var s in Scene.All<Soldier>() )
		{
			if ( s.CloneIndex >= 0 || s.Index < 1 || s.Index > kinds ) continue;
			int k = first + 1 + ( ( s.Index - 1 - first ) % kinds + kinds ) % kinds;      // this one's first soldier of the batch
			if ( k > first + count ) continue;
			s.GameObject.Clone( ( first + count - k ) / kinds + 1, first * 16 + s.Index );
		}
		Spawned = first + count;
	}

	/// <summary>The next crate of the pile leaves the player's hands: it reads this and launches itself.</summary>
	void ThrowCrate()
	{
		if ( !Player.IsValid() ) return;
		var facing = Rotation.FromYaw( Player.Yaw );
		float spread = Random.Float( Random.Hash( (uint)Thrown, 7u ), -6, 6 );
		ThrowFrom = Player.WorldPosition + Vector3.Up * 58 + facing.Forward * 34;
		ThrowVelocity = Rotation.FromYaw( Player.Yaw + spread ).Forward * 620 + Vector3.Up * 110;
		Sound.PlayAt( Sfx.Whoosh + Thrown % Sfx.WhooshCount, ThrowFrom, 0.8f, 0.9f + 0.2f * Random.Float( Random.Hash( (uint)Thrown, 9u ) ) );
		Thrown++;
	}

	protected override void OnFixedUpdate()
	{
		Clock += Time.Delta * TimeScale;
		Sound.Loop2D( 0, Sfx.Ambience, 0.3f );      // the parade ground's air, under everything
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
		if ( keys.KeyPressed( Keys.V ) ) SquadOn = 1 - SquadOn;
		if ( keys.KeyPressed( Keys.T ) ) { Tour = 1 - Tour; TourClock = 0; }
		if ( keys.KeyPressed( Keys.M ) ) Scene.Load( 1 );      // the ragdoll lab (project.json's second scene; M there comes back)
		if ( Tour != 0 ) RunTour();
		Spawn();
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
		if ( SquadOn == 0 ) SquadGpuMs = SquadGpuMs <= 0 ? FrameMs : MathX.Lerp( SquadGpuMs, Time.FrameDelta * 1000, 0.02f );
		else SquadCpuMs = SquadCpuMs <= 0 ? FrameMs : MathX.Lerp( SquadCpuMs, Time.FrameDelta * 1000, 0.02f );
		Ui.Begin();
		Ui.Accent = Ui.Hex( "#ffb02e" );
		var screen = Ui.Screen;
		var head = UiStyle.Text with { FontSize = 30, FontWeight = 0.8f, FontColor = Color.White };
		var small = UiStyle.Text with { FontSize = 19, FontColor = Ui.Hex( "#c9d3e3" ) };
		if ( ShowBones != 0 )
		{
			// the skeletons of the player and the soldiers nearest the middle, from this frame's bones
			if ( Player.IsValid() ) Skeleton( Player.GameObject, Ui.Hex( "#ffd27a" ) );
			foreach ( var s in Scene.All<Soldier>() )
				if ( s.Index >= 1 && s.Index <= Math.Min( Active, 16 ) && s.Mode != Soldier.Down ) Skeleton( s.GameObject, Ui.Hex( "#7ad7ff" ) );
		}
		if ( ShowPanel != 0 )
		{
			Ui.BeginPanel( new Rect( 24, 18, 400, 1044 ), UiStyle.Panel with { Background = Ui.Hex( "#0c1220d8" ), BorderRadius = 14, Padding = new Vector4( 20, 16, 20, 16 ) }, 6 );      // the UI is 1080 units tall at any window size: this fits it
			Ui.Text( Ui.Next( 38 ), "ANIMATION PLAYGROUND", head );
			Ui.Text( Ui.Next( 24 ), $"{Active + 1} soldiers   {FrameMs:F1} ms   {1000 / MathF.Max( FrameMs, 0.01f ):F0} fps", small with { FontColor = Ui.Hex( "#ffd27a" ) } );
			Ui.Text( Ui.Next( 22 ), SquadOn == 0 ? $"Drill squad of {Squad} marching on the GPU  (V)" : $"Drill squad of {Squad} marching on the CPU  (V)", small );
			var note = small with { FontSize = 16 };
			if ( SquadCpuMs <= 0 ) Ui.Text( Ui.Next( 22 ), $"  frame {SquadGpuMs:F1} ms with GPU (V: try the CPU)", note );
			else Ui.Text( Ui.Next( 22 ), $"  frame {SquadGpuMs:F1} ms with GPU, {SquadCpuMs:F1} ms with CPU", note );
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
			if ( Ui.Button( Ui.Next( 44 ), "Ragdoll lab  (M)" ) ) Scene.Load( 1 );
			if ( Ui.Button( Ui.Next( 44 ), Tour != 0 ? $"Tour  {TourClock:F0} s  (T stops)" : "Tour  (T)" ) ) { Tour = 1 - Tour; TourClock = 0; }
			var keysStyle = small with { FontSize = 16 };
			Ui.Text( Ui.Next( 20 ), "WASD move   Shift sprint   Alt walk", keysStyle );
			Ui.Text( Ui.Next( 20 ), "C strafe   right mouse, Q / E orbit", keysStyle );
			Ui.Text( Ui.Next( 20 ), "Z / X zoom   1-6 crowd   - = time", keysStyle );
			Ui.Text( Ui.Next( 20 ), "G cheer  H wave  J taunt  K dance", keysStyle );
			Ui.Text( Ui.Next( 20 ), "U salute  Y faint   M lab   Tab hides", keysStyle );
			Ui.EndPanel();
		}
		Ui.End();
	}
}
