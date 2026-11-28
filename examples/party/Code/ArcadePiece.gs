using static Sandbox.Gpu.Glsl;

/// <summary>
/// A part of the pinball table. A bumper's cap drops and springs back when its bumper fires, a flipper turns about
/// its pivot in its seat's colour, a slingshot's band snaps, a rollover pad lights in the colour of who lit it, the
/// plunger draws back behind a waiting ball and fires, a plate of the playfield lights its lamp windows from the
/// rules' ledgers, the backbox's bulbs chase. The whole table tips toward the drain with Arcade.Tilt, and every part
/// goes with the floor when the storey breaks.
/// </summary>
[Title( "Arcade piece" ), Category( "Party" ), Icon( "sports_esports" ), Order( 27 )]
public sealed class ArcadePiece : GpuComponent
{
	public const int Fixed = 0, Bumper = 1, Flipper = 2, Sling = 3, Pad = 4, Plunger = 5, Floor = 6, Marquee = 7;
	public const float TiltDegrees = 3f, CapDrop = 0.25f, BandSnap = 0.45f, DrawBack = 1.25f, LampGain = 2.4f;
	[Property] public int Kind { get; set; }
	[Property] public int Index { get; set; }
	/// <summary>The way the part's front faces (degrees, 0 = +z): a slingshot's band snaps that way.</summary>
	[Property] public float Turn { get; set; }
	/// <summary>For pictures: flippers held this far up (0..1), or over 1: fired every so many seconds.</summary>
	[Property] public float TestFlip { get; set; }
	/// <summary>For pictures: bumpers, slingshots and the plunger fire every so many seconds, pads light in turn.</summary>
	[Property] public float TestPop { get; set; }
	/// <summary>For pictures: the table tipped this far (0..1).</summary>
	[Property] public float TestTilt { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;
	[Local] public Vector3 Paint;
	[Local] public float Glow;

	/// <summary>Metres the playfield at this z has sunk when the table is tipped by `tilt` (0..1): the top edge stays, the drain's goes down.</summary>
	public static float Sunk( float z, float tilt ) => (z + ArcadeTable.Half) * sin( radians( TiltDegrees * tilt ) );

	static float Spring( float since, float strike, float rate, float ring ) =>
		since < 0f ? 0f : since < strike ? since / strike : exp( -(since - strike) * rate ) * cos( (since - strike) * ring );

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var arcade = Scene.First<Arcade>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Arcade;
		bool breaking = here && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Arcade || (here && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !Started )
		{
			Started = true;
			Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? FloorPiece.GoneAfter + 1f : 0f;
			Paint = new Vector3( 1f, 1f, 1f );
		}
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		bool set = arcade.IsValid() && arcade.Set;
		bool frenzy = set && arcade.FrenzyUntil > now;
		if ( Kind == Marquee )
		{
			float beat = floor( now * (frenzy ? 9f : 2.5f) );
			Glow = !here ? 0.35f : ((int)beat + Index) % 2 == 0 ? 1f : 0.12f;
			return;
		}

		var at = Home; var size = Size;
		float turned = 0f;
		Paint = new Vector3( 1f, 1f, 1f ); Glow = 0f;
		float beatAt = TestPop > 0f ? TestPop * floor( now / TestPop ) + 0.13f * Index : -10f;
		if ( Kind == Bumper )
		{
			float since = now - (TestPop > 0f ? beatAt : set ? arcade.Popped[Index] : -10f);
			at.y -= CapDrop * Spring( since, 0.08f, 13f, 34f );
			Glow = since >= 0f ? max( 1f - since / 0.2f, 0f ) : 0f;
			if ( frenzy ) Glow = max( Glow, 0.5f + 0.5f * sin( now * 13f + Index * 2.1f ) );
		}
		else if ( Kind == Flipper )
		{
			float up = set ? arcade.Flip[Index].x : 0f;
			if ( TestFlip > 1f ) up = fract( now / TestFlip ) < 0.3f ? 1f : 0f;
			else if ( TestFlip > 0f ) up = TestFlip;
			turned = degrees( Arcade.FlipperAngle( Index, up ) - Arcade.FlipperAngle( Index, 0f ) );
			bool owned = set ? arcade.Flip[Index].z > 0.5f : Index < party.Players;
			if ( owned ) Paint = Party.Colour( Index );
			Glow = 0.5f * up;
		}
		else if ( Kind == Sling )
		{
			float since = now - (TestPop > 0f ? beatAt : set ? arcade.Kicked[Index] : -10f);
			float snap = BandSnap * Spring( since, 0.045f, 15f, 40f );
			at += new Vector3( sin( radians( Turn ) ), 0f, cos( radians( Turn ) ) ) * snap;
			Glow = since >= 0f ? max( 1f - since / 0.25f, 0f ) : 0f;
		}
		else if ( Kind == Pad )
		{
			var pad = set ? arcade.Pad[Index] : Vector4.Zero;
			if ( TestPop > 0f && fract( now / (TestPop * 6f) ) * 6f > Index ) pad = new Vector4( now - fract( now / TestPop ) * TestPop, Index + 1f, 0f, 0f );
			if ( pad.x > 0f )
			{
				Paint = Party.Colour( clamp( (int)pad.y - 1, 0, Party.Max - 1 ) );
				Glow = 1f + 1.5f * exp( -(now - pad.x) * 5f );
				at.y -= 0.035f;
			}
			else Glow = 0.1f + 0.08f * sin( now * 3f + Index * 1.3f );
			if ( frenzy ) Glow = 1f + sin( now * 15f + Index * 1.9f );
		}
		else if ( Kind == Plunger )
		{
			float drawn = 0f, fired = 9f;
			if ( set )
				for ( int i = 0; i < Arcade.Balls; i++ )
				{
					var ball = arcade.Ball[i];
					if ( (int)ball.w == Arcade.Waiting ) drawn = max( drawn, 1f - clamp( (ball.z - now) / Arcade.LaneWait, 0f, 1f ) );
					else if ( (int)ball.w == Arcade.Rolling && ball.z > 0f && now >= ball.z ) fired = min( fired, now - ball.z );
				}
			if ( TestPop > 0f ) { float u = fract( now / TestPop ); drawn = u < 0.7f ? u / 0.7f : 0f; fired = u < 0.7f ? 9f : (u - 0.7f) * TestPop; }
			at.z += drawn > 0f ? DrawBack * drawn * drawn * (3f - 2f * drawn) : -0.4f * exp( -fired * 9f ) * cos( fired * 26f );
		}

		float tilt = TestTilt > 0f ? TestTilt : set ? arcade.Tilt : 0f;
		float tip = radians( TiltDegrees * tilt ), ground = Party.Level( Party.Arcade );
		float dz = at.z + ArcadeTable.Half, dy = at.y - ground;
		at = new Vector3( at.x, ground + dy * cos( tip ) - dz * sin( tip ), -ArcadeTable.Half + dz * cos( tip ) + dy * sin( tip ) );
		var pose = Rotation.FromAxis( normalize( Isl.DirToSbox( new Vector3( 1f, 0f, 0f ) ) ), degrees( tip ) ) * Rotation.FromAxis( normalize( Isl.DirToSbox( new Vector3( 0f, 1f, 0f ) ) ), turned ) * Rest;

		uint h = Random.Hash( (uint)ComponentIndex, 177u );
		float starts = Party.Loosens( new Vector2( Home.x, Home.z ) ) + (Random.Float( h ) - 0.5f) * 0.16f;
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( now * 70f + Random.Float( h + 1u ) * 6f ) * 0.02f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( at + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = pose; WorldScale = size;
			return;
		}
		if ( Loose >= FloorPiece.GoneAfter )
		{
			WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -600f, 0f ) );
			WorldScale = Size * 0.004f;
			return;
		}
		float spin = 6.2832f * Random.Float( h + 2u ), far = length( new Vector2( Home.x, Home.z ) );
		var away = far > 0.3f ? new Vector3( Home.x, 0f, Home.z ) / far : new Vector3( sin( spin ), 0f, cos( spin ) );
		var axis = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( at + away * (Loose * 0.9f) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( axis, Loose * (80f + 150f * Random.Float( h + 3u )) ) * pose;
		WorldScale = Size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}

	/// <summary>How bright the playfield's lamp window at `q` (table metres) is, and the colour it takes (white: its own).</summary>
	Vector4 Lamp( Vector2 q )
	{
		var party = Scene.First<Party>();
		var arcade = Scene.First<Arcade>();
		bool live = party.IsValid() && party.Started;
		bool set = live && arcade.IsValid() && arcade.Set;
		float now = live ? party.Clock : Time.Now;
		var own = new Vector3( 1f, 1f, 1f );
		float level = 0.07f;
		var c = q - new Vector2( ArcadeArt.ClusterX, ArcadeArt.ClusterZ );
		float far = length( c ), round = atan( c.x, -c.y );
		if ( far < ArcadeArt.Arc + ArcadeArt.ArcLamp + 0.2f )
		{
			if ( far < ArcadeArt.Button ) level = 0.55f + 0.45f * sin( now * 3f );
			else if ( far < ArcadeArt.WedgeOut + 0.1f )
			{
				int seat = clamp( (int)floor( (round < 0f ? round + 6.2832f : round) / 0.7854f ), 0, Party.Max - 1 );
				bool playing = set ? party.State[seat] == Party.Alive : live && seat < party.Players;
				level = playing ? 0.9f + 0.1f * sin( now * 4f + seat ) : 0.05f;
			}
			else
			{
				int pad = clamp( (int)floor( degrees( round ) / ArcadeArt.ArcSweep + ArcadeTable.Targets * 0.5f ), 0, ArcadeTable.Targets - 1 );
				level = set && arcade.Pad[pad].x > 0f ? 1f : 0.06f;
			}
		}
		else
		{
			bool found = false;
			for ( int i = 0; i < ArcadeTable.Targets; i++ )
			{
				var off = q - new Vector2( ArcadeTable.TargetX[i], ArcadeTable.TargetZ[i] );
				if ( length( off ) > ArcadeArt.PadPlate ) continue;
				found = true;
				var pad = set ? arcade.Pad[i] : Vector4.Zero;
				float slot = floor( fract( atan( off.x, -off.y ) / 6.2832f + 1f ) * ArcadeArt.PadLamps );
				if ( pad.x > 0f ) { own = Party.Colour( clamp( (int)pad.y - 1, 0, Party.Max - 1 ) ); level = 1f + exp( -(now - pad.x) * 4f ); }
				else level = slot == floor( fract( now * 0.9f + i * 0.37f ) * ArcadeArt.PadLamps ) ? 0.75f : 0.07f;
			}
			for ( int i = 0; i < ArcadeTable.Bumpers; i++ )
			{
				var off = q - new Vector2( ArcadeTable.BumperX[i], ArcadeTable.BumperZ[i] );
				if ( length( off ) > ArcadeTable.BumperR[i] * ArcadeArt.Bullseye ) continue;
				found = true;
				float since = set ? now - arcade.Popped[i] : 9f;
				level = 0.1f + (since >= 0f && since < 0.3f ? 1.6f * (1f - since / 0.3f) : 0f);
			}
			if ( !found ) level = 0.08f + 0.92f * smoothstep( 0.7f, 1f, fract( far * 0.2f - now * 0.8f ) );
		}
		if ( set && arcade.FrenzyUntil > now ) level = max( level, 0.6f + 0.6f * sin( now * 16f + q.x * 1.3f + q.y * 0.7f ) );
		return new Vector4( own, level );
	}

	[Draw]
	Color Painted( in Surface s )
	{
		if ( Kind == Fixed || Kind == Plunger ) return Lighting.Standard( s );
		if ( Kind == Floor )
		{
			float window = max( s.Emissive.x, max( s.Emissive.y, s.Emissive.z ) );
			if ( window < 0.02f ) return Lighting.Standard( s with { Emissive = Vector3.Zero } );
			var lamp = Lamp( (new Vector2( s.Uv.x, s.Uv.y ) * 2f - 1f) * ArcadeTable.Half );
			var lit = lamp.x + lamp.y + lamp.z < 2.99f ? new Vector3( lamp.x, lamp.y, lamp.z ) * window : s.Emissive;
			return Lighting.Standard( s with { Emissive = lit * (lamp.w * LampGain) } );
		}
		if ( Kind == Marquee ) return Lighting.Standard( s with { Emissive = s.Albedo * (Glow * 4f) } );
		var albedo = s.Albedo * Paint;
		return Lighting.Standard( s with { Albedo = albedo, Emissive = albedo * (Glow * 1.6f) } );
	}
}
