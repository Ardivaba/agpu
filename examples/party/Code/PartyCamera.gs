using static Sandbox.Gpu.Glsl;

/// <summary>
/// The one camera everybody shares: high and angled, it keeps every player still in the round in the picture, pulls
/// back when they spread and closes in when they gather or few are left, on every storey between the narrowest and the widest look that storey allows (Frames), drops down the shaft with them and circles the roof on the title.
/// While the wardrobe is open it comes in close on seat 0, who stands in the middle of the picture's left two thirds.
/// </summary>
[Title( "Party camera" ), Category( "Party" ), Icon( "videocam" ), Order( 10 )]
public sealed class PartyCamera : GpuComponent
{
	[Property] public float FieldOfView { get; set; } = 30f;
	[Property, Range( 20f, 80f )] public float Pitch { get; set; } = 44f;
	[Property] public float Yaw { get; set; } = 45f;
	[Property] public float OfficeYaw { get; set; } = 0f;
	[Property] public float MotoPitch { get; set; } = 24f;
	[Property] public float MotoLift { get; set; } = 1.6f;
	[Property] public float Nearest { get; set; } = 15f;
	[Property] public float Farthest { get; set; } = 64f;
	[Property] public float StartDistance { get; set; } = 40f;
	[Property] public float Lift { get; set; } = 1f;
	[Property] public float Margin { get; set; } = 3f;
	[Property] public float TitleTurn { get; set; } = 5f;
	/// <summary>The wardrobe's close-up: how far from the character (metres), the height it aims at, and how steeply it looks down (degrees).</summary>
	[Property] public float CloseDistance { get; set; } = 5.8f;
	[Property] public float CloseHeight { get; set; } = 1.2f;
	[Property] public float ClosePitch { get; set; } = 5f;
	/// <summary>For footage: the camera stays this far (metres; 0: as the storey frames it) from a spot on the storey (x, z), which is drawn this much of the way toward seat 0 (0..1).</summary>
	/// <summary>The share of the picture's height the badges along the bottom cover: whoever is nearest the camera is framed above it.</summary>
	[Property, Range( 0f, 0.4f )] public float Under { get; set; } = 0.24f;
	[Property] public float TestDistance { get; set; }
	[Property] public float TestAtX { get; set; }
	[Property] public float TestAtZ { get; set; }
	[Property] public float TestFollow { get; set; }

	/// <summary>On the floor that is lava: how much harder the camera shakes than elsewhere, how far a blow to whoever is at the keys throws it (of its distance) and how far it punches in (of its field of view). All off with the camera shake.</summary>
	public const float LavaShake = 2.2f, LavaKick = 0.012f, LavaPunch = 0.035f;
	public const int Cols = 8;
	/// <summary>
	/// How each storey is framed while it is played, a row a storey. The picture keeps whoever is still in the round
	/// with this much of the floor round them: metres left of the leftmost, right of the rightmost, and beyond the
	/// furthest and the nearest. Then the narrowest look it closes in to (half its width, half its depth), the widest
	/// it opens out to, which never leaves the storey, and how far the aim is brought toward the camera to clear the badges.
	/// </summary>
	public static readonly float[] Frames =
	{
		4f, 4f, 4f, 8f, 7f, 19f, 19f, 0f,              // the roof
		5f, 5f, 5f, 9f, 8f, 19f, 19f, 0f,              // the freezer
		5f, 5f, 5f, 10f, 9f, 19f, 19f, 0f,             // the pool
		4f, 4f, 4f, 8f, 8f, 12f, 14.2f, 3.2f,          // the office
		4.5f, 4.5f, 4.5f, 8.5f, 8.5f, 14f, 16.2f, 3.2f,  // lights out
		5f, 5f, 5f, 11f, 12f, 14f, 16.2f, 3.2f,        // the arcade
		6f, 6f, 6f, 12f, 12f, 19f, 19f, 0f,            // the war room
		6f, 6f, 6f, 11.5f, 13f, 15f, 18.5f, 3.5f,      // the skyline
		6f, 6f, 6f, 10.5f, 9.5f, 13.6f, 11.4f, 1.6f,   // the grand prix
		6f, 6f, 6f, 12.5f, 14.5f, 14f, 16.2f, 3.2f,    // the beat
		5.5f, 5.5f, 5.5f, 9.5f, 9.5f, 13.2f, 12.6f, 1.4f,  // the skatepark
		3f, 8f, 0f, 8f, 6.45f, 12.5f, 6.45f, 0f,       // the dirt track
		5f, 5f, 5f, 7.5f, 6.5f, 14f, 14f, 1.5f,        // the lava
		5f, 5f, 5f, 11.5f, 11.5f, 19f, 19f, 0f,        // the diner
		5f, 5f, 5f, 10f, 9f, 19f, 19f, 0f,             // the pitch
		5f, 5f, 5f, 11.5f, 11.5f, 19f, 19f, 0f,         // the seesaw
		5f, 5f, 5f, 8f, 8f, 19f, 19f, 0f,             // tic tac toe
		5f, 5f, 5f, 13f, 13f, 19f, 19f, 0f,           // the lift
		5f, 5f, 5f, 8f, 8f, 19f, 19f, 0f,             // the bell
		4f, 4f, 6f, 9f, 9f, 9.5f, 9.5f, -3.5f,             // the carousel
		4f, 4f, 4f, 12f, 8.5f, 12.5f, 9f, 0f,           // the court
		4f, 4f, 4f, 12.5f, 7f, 13f, 7.5f, 0f,          // eight ball
		4f, 4f, 4f, 9f, 11.2f, 9f, 11.2f, 0f,          // the alley
		4f, 4f, 4f, 11.5f, 7.2f, 11.5f, 7.2f, 0.6f,     // the conga
		3.5f, 3.5f, 4f, 6f, 4.6f, 10f, 7.3f, 0f,          // rock paper scissors
		4f, 4f, 4f, 9f, 9f, 19f, 19f, 0f,              // the street
	};
	static float Framed( int floor, int col ) => Frames[clamp( floor, 0, Party.Street ) * Cols + col];

	[Local] public bool Started;
	[Local] public Vector3 Focus;
	[Local] public float Distance;
	[Local] public float Spin;
	/// <summary>Added to Yaw: on the office the camera swings square to the grid, so the keys run along its lanes.</summary>
	[Local] public float Swing;
	[Local] public float Lower;           // degrees the camera has come down from its pitch, for a storey seen from the side
	[Local] public float Aspect;
	/// <summary>The picture as it was taken this frame: where from (metres), which way, how wide (degrees), and its heading in Yaw's sense.</summary>
	[Local] public Vector3 Eye;
	[Local] public Vector3 Forward;
	[Local] public float Fov;
	[Local] public float Heading;
	/// <summary>The street finale's shot (a row of FinaleShots, -1 outside the finale), seconds into it, and whether this frame is a hard cut.</summary>
	[Local] public int Shot;
	[Local] public float ShotTime;
	[Local] public bool Cut;
	[Local] public bool Directing;
	[Local] public Vector3 EyeAt;
	[Local] public Vector3 EyeGo;
	[Local] public Vector3 AimAt;
	[Local] public Vector3 AimGo;
	[Local] public float FovNow;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;

	/// <summary>The street finale, shot by shot: picks the row of FinaleShots for this moment and moves the eye and the aim to it.</summary>
	void Direct( Party party, float dt )
	{
		int players = party.Players;
		float ground = party.Ground, now = party.Since;
		float heap = -1f, third = -1f, second = -1f, winner = party.CrownAt;
		int thirdSeat = -1, secondSeat = -1, winnerSeat = -1;
		for ( int k = 0; k < Loop.Rolled( players ); k++ )
		{
			var f = party.Finale[k];
			int rank = (int)floor( f.x + 0.5f );
			if ( rank == 0 ) { winner = f.y; winnerSeat = k; }
			else if ( rank == 1 ) { second = f.y; secondSeat = k; }
			else if ( rank == 2 ) { third = f.y; thirdSeat = k; }
			else heap = heap < 0f ? f.y : min( heap, f.y );
		}
		float end = party.TestPhase < 0 ? winner + Party.FinaleHold : -1f;
		float span = FinaleShots.LoopTo - FinaleShots.LoopFrom, after = now - winner - FinaleShots.LoopFrom;
		if ( end < 0f && after > span ) now = winner + FinaleShots.LoopFrom + after - span * floor( after / span );

		int shot = 0;
		float began = 0f;
		for ( int i = 0; i < Loop.Rolled( FinaleShots.Count ); i++ )
		{
			int anchor = (int)FinaleShots.Cell( i, FinaleShots.Anchor );
			float anchored = anchor == FinaleShots.Start ? 0f : anchor == FinaleShots.Heap ? heap : anchor == FinaleShots.Third ? third : anchor == FinaleShots.Second ? second : anchor == FinaleShots.Winner ? winner : end;
			if ( anchored < 0f ) continue;
			float starts = anchored + FinaleShots.Cell( i, FinaleShots.At );
			if ( starts <= now && starts >= began ) { shot = i; began = starts; }
		}
		float t = max( now - began, 0f );

		int subject = (int)FinaleShots.Cell( shot, FinaleShots.Subject );
		int seat = subject == FinaleShots.ThirdStep ? thirdSeat : subject == FinaleShots.SecondStep ? secondSeat : subject == FinaleShots.WinnerStep ? winnerSeat : -1;
		var foot = FinaleShots.Foot( subject, players );
		var front = Party.Front(); var right = Party.Right();
		float aloft = seat >= 0 ? max( party.At[seat].y - (ground + foot.z), 0f ) : 0f;
		float along = foot.y + FinaleShots.Cell( shot, FinaleShots.Dolly ) * t;
		var stood = new Vector3( front.x * foot.x + right.x * along, ground + foot.z, front.y * foot.x + right.y * along );

		var offset = new Vector2( FinaleShots.Cell( shot, FinaleShots.EyeFront ), FinaleShots.Cell( shot, FinaleShots.EyeRight ) );
		float turn = clamp( atan( offset.y, offset.x ) + radians( FinaleShots.Cell( shot, FinaleShots.Orbit ) ) * t, -FinaleShots.Arc, FinaleShots.Arc );
		float scale = max( 16f / 9f / max( Aspect, 0.5f ), 1f ) * max( 1f - FinaleShots.Cell( shot, FinaleShots.Push ) * t, 0.5f ), far = length( offset ) * scale;
		var out2 = front * (cos( turn ) * far) + right * (sin( turn ) * far);
		var eyeTo = stood + new Vector3( out2.x, (FinaleShots.Cell( shot, FinaleShots.EyeUp ) + FinaleShots.Cell( shot, FinaleShots.Crane ) * sin( t * 0.6f )) * scale, out2.y );
		var aimTo = stood + new Vector3( 0f, FinaleShots.Cell( shot, FinaleShots.AimUp ) + FinaleShots.Cell( shot, FinaleShots.Follow ) * aloft, 0f );
		eyeTo.x = max( eyeTo.x, FinaleShots.Wall ); eyeTo.z = max( eyeTo.z, FinaleShots.Wall );
		eyeTo.y = max( eyeTo.y, ground + FinaleShots.EyeFloor );
		if ( eyeTo.x < Party.Half && eyeTo.z < Party.Half ) eyeTo.y = min( eyeTo.y, ground + FinaleShots.EyeCeiling );

		float ease = FinaleShots.Cell( shot, FinaleShots.Ease ), fov = FinaleShots.Cell( shot, FinaleShots.Fov );
		Cut = !Directing || (shot != Shot && ease <= 0f);
		if ( Cut )
		{
			EyeAt = eyeTo; AimAt = aimTo; AimGo = Vector3.Zero; FovNow = fov;
			EyeGo = shot == FinaleShots.DropIn ? new Vector3( front.x * FinaleShots.Outward, -FinaleShots.Plunge, front.y * FinaleShots.Outward ) : Vector3.Zero;
		}
		else if ( ease > 0f )
		{
			var eyeWas = EyeAt; var aimWas = AimAt;
			EyeAt = FinaleShots.Moved( eyeWas, EyeGo, eyeTo, ease, dt ); EyeGo = FinaleShots.Speed( eyeWas, EyeGo, eyeTo, ease, dt );
			AimAt = FinaleShots.Moved( aimWas, AimGo, aimTo, ease, dt ); AimGo = FinaleShots.Speed( aimWas, AimGo, aimTo, ease, dt );
			FovNow = mix( FovNow, fov, 1f - exp( -3f / ease * dt ) );
		}
		else { EyeAt = eyeTo; AimAt = aimTo; EyeGo = Vector3.Zero; AimGo = Vector3.Zero; FovNow = fov; }
		EyeAt = new Vector3( EyeAt.x, max( EyeAt.y, ground + FinaleShots.EyeFloor ), EyeAt.z );
		Shot = shot; ShotTime = t; Directing = true;
	}

	protected override void OnUpdate()
	{
		Ui.Begin();
		var view = View();
		Ui.End();
		Aspect = view.y > 1f ? view.x / view.y : 16f / 9f;
		var party = Scene.First<Party>();
		float dt = min( Time.Delta, 0.05f );
		int phase = party.IsValid() ? party.Phase : Party.Title;
		bool title = phase == Party.Title;
		if ( title ) Spin += TitleTurn * dt;
		else { Spin -= 360f * floor( (Spin + 180f) / 360f ); Spin *= exp( -2.5f * dt ); }
		bool square = party.IsValid() && Party.Squared( party.Floor ) && (phase == Party.Intro || phase == Party.Play);
		Swing = mix( Swing, square ? OfficeYaw - Yaw : 0f, 1f - exp( -2.2f * dt ) );
		bool sideOn = party.IsValid() && party.Floor == Party.Moto && (phase == Party.Intro || phase == Party.Play);
		Lower = mix( Lower, sideOn ? Pitch - MotoPitch : 0f, 1f - exp( -2.2f * dt ) );
		float yaw = radians( Yaw + Spin + Swing ), pitch = radians( Pitch - Lower ), lens = tan( radians( FieldOfView ) * 0.5f );
		var ahead = new Vector2( -sin( yaw ), -cos( yaw ) ); var side = new Vector2( cos( yaw ), -sin( yaw ) );

		float ground = party.IsValid() ? party.Ground : 0f;
		var low = new Vector2( 1e9f, 1e9f ); var high = new Vector2( -1e9f, -1e9f );
		float height = 0f;
		int seen = 0;
		if ( party.IsValid() && party.Started && !title && phase != Party.Results )
			for ( int k = 0; k < Party.Max; k++ )
			{
				int state = party.State[k];
				if ( state != Party.Alive && state != Party.Falling ) continue;
				var at = party.At[k];
				var on = new Vector2( at.x * side.x + at.z * side.y, at.x * ahead.x + at.z * ahead.y );
				low = new Vector2( min( low.x, on.x ), min( low.y, on.y ) ); high = new Vector2( max( high.x, on.x ), max( high.y, on.y ) );
				height += at.y; seen++;
			}
		var middle = Vector2.Zero; var half = new Vector2( 9f, 9f );
		float level = ground;
		if ( seen > 0 )
		{
			middle = (low + high) * 0.3f;
			half = (high - low) * 0.5f + new Vector2( abs( low.x + high.x ) * 0.2f + Margin, abs( low.y + high.y ) * 0.2f + Margin );
			level = height / seen;
			if ( phase == Party.Fall && party.Floor + 1 >= Party.Floors ) level = max( level, ground - 7f );
		}
		if ( phase == Party.Lobby ) half = new Vector2( max( half.x, 10f ), max( half.y, 10f ) );
		if ( party.IsValid() && party.Started && (phase == Party.Intro || phase == Party.Play) && seen > 0 )
		{
			int storey = party.Floor;
			var from = low - new Vector2( Framed( storey, 0 ), Framed( storey, 2 ) ); var to = high + new Vector2( Framed( storey, 1 ), Framed( storey, 2 ) );
			var most = new Vector2( Framed( storey, 5 ), Framed( storey, 6 ) );
			half = new Vector2( clamp( (to.x - from.x) * 0.5f, min( Framed( storey, 3 ), most.x ), most.x ), clamp( (to.y - from.y) * 0.5f, min( Framed( storey, 4 ), most.y ), most.y ) );
			var held = most - half;
			middle = clamp( (from + to) * 0.5f, -held, held ) - new Vector2( 0f, Framed( storey, 7 ) );
		}
		if ( party.IsValid() && party.Started && (phase == Party.Lobby || phase == Party.Intro || phase == Party.Play) && seen > 0 )
		{
			half.y /= 1f - Under;
			middle.y -= half.y * Under;
		}
		float wanted = title || phase == Party.Results ? StartDistance : clamp( max( half.x / (lens * Aspect), half.y * sin( pitch ) / lens ) * 1.12f + 4f, Nearest, Farthest );
		var aim = new Vector3( side.x * middle.x + ahead.x * middle.y, level + Lift + (sideOn ? MotoLift : 0f), side.y * middle.x + ahead.y * middle.y );
		bool footage = TestDistance > 0f && party.IsValid() && party.Started;
		if ( footage )
		{
			var spot = mix( new Vector2( TestAtX, TestAtZ ), new Vector2( party.At[0].x, party.At[0].z ), TestFollow );
			wanted = TestDistance; aim = new Vector3( spot.x, ground + Lift, spot.y );
		}
		bool finale = party.IsValid() && party.Started && phase == Party.Results && party.Floor == Party.Street;
		bool left = Directing && !finale;
		if ( !Started || left ) { Started = true; Focus = aim; Distance = left ? wanted * 1.25f : wanted; }
		float ease = 1f - exp( -(footage ? 5f : 2.6f) * dt ), drop = 1f - exp( -(phase == Party.Fall || phase == Party.Break ? 6f : 3f) * dt );
		Focus = new Vector3( mix( Focus.x, aim.x, ease ), mix( Focus.y, aim.y, drop ), mix( Focus.z, aim.z, ease ) );
		Distance = mix( Distance, wanted, 1f - exp( -(wanted > Distance ? 3.2f : 1.1f) * dt ) );

		var forward = new Vector3( ahead.x * cos( pitch ), -sin( pitch ), ahead.y * cos( pitch ) );
		var eye = Focus - forward * Distance;
		var fx = Scene.First<SyntyEffects>();
		bool steady = fx.IsValid() && fx.ShakeOff;
		float shake = party.IsValid() && !steady ? party.Shake : 0f;
		float fov = FieldOfView, sway = Distance * 0.004f;
		if ( finale )
		{
			Direct( party, dt );
			float reach = length( AimAt - EyeAt ), drift = steady ? 0f : reach * 0.004f, slow = Time.Now;
			var across = new Vector3( side.x, 0f, side.y );
			eye = EyeAt + across * (sin( slow * 0.53f ) * drift) + new Vector3( 0f, sin( slow * 0.71f + 1f ) * drift, 0f );
			var aimed = AimAt + across * (sin( slow * 0.37f + 2f ) * drift * 0.6f) + new Vector3( 0f, sin( slow * 0.47f + 4f ) * drift * 0.5f, 0f );
			eye = new Vector3( eye.x, max( eye.y, party.Ground + FinaleShots.EyeFloor ), eye.z );
			forward = normalize( aimed - eye );
			fov = FovNow * (1f - 0.06f * shake);
			sway = reach * 0.006f;
		}
		else { Shot = -1; ShotTime = 0f; Cut = left; Directing = false; }
		var molten = Scene.First<Lava>();
		bool hops = !finale && !steady && party.IsValid() && party.Floor == Party.Lava && phase == Party.Play && molten.IsValid() && molten.Set;
		if ( hops )
		{
			float since = party.Clock - molten.Kick.w;
			var thrown = new Vector3( molten.Kick.x, molten.Kick.y, molten.Kick.z );
			sway *= LavaShake;
			if ( since >= 0f && since < 0.6f )
			{
				eye += thrown * (exp( -11f * since ) * cos( 21f * since ) * Distance * LavaKick);
				fov *= 1f - LavaPunch * length( thrown ) * exp( -9f * since );
			}
		}
		if ( shake > 0f )
		{
			float t = Time.Now * 61f;
			eye += new Vector3( sin( t * 1.3f ), sin( t * 1.9f + 1f ), sin( t * 1.6f + 2f ) ) * (shake * shake * sway);
		}
		var closet = Scene.First<Wardrobe>();
		bool close = closet.IsValid() && closet.Near > 0f && party.IsValid();
		if ( close )
		{
			float near = closet.Near * closet.Near * (3f - 2f * closet.Near), tilt = radians( ClosePitch );
			var who = party.At[0];
			var toward = new Vector2( sin( closet.Heading ), cos( closet.Heading ) );
			float aside = CloseDistance * tan( radians( FieldOfView ) * 0.5f ) * (Wardrobe.PanelWide + Wardrobe.Edge + 14f) / 1080f;
			var looked = new Vector3( who.x + toward.y * aside, who.y + CloseHeight, who.z - toward.x * aside );
			var stood = looked + new Vector3( toward.x * cos( tilt ), sin( tilt ), toward.y * cos( tilt ) ) * CloseDistance;
			eye = mix( eye, stood, near );
			forward = normalize( mix( forward, normalize( looked - stood ), near ) );
			fov = mix( fov, FieldOfView, near );
		}
		Eye = eye; Forward = forward; Fov = fov;
		Heading = finale || close ? degrees( atan( -forward.x, -forward.z ) ) : Yaw + Spin + Swing;
		Camera.Set( Isl.ToSbox( eye ), Rotation.LookAt( normalize( Isl.DirToSbox( forward ) ) ), fov, 0.5f, 4e10f );
	}
}
