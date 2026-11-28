using static Sandbox.Gpu.Glsl;

/// <summary>
/// One thing a piece of cargo can be, for one of Sky's three pieces: shown while that piece is this thing. Called, it
/// comes down out of the sky spinning and lands with a squash, then stands in the street with a little bounce; hooked,
/// it is lifted off the street and hangs under the rope's end (Slings over the piece's place, where SkyFx makes its
/// cable fast), leaning with its swing; dropped, it tumbles down; brought home, it shrinks away into the pad. The
/// heavier it is the bigger it is drawn. Size, Base and Tall are the model's own measure (tools/scene-sky-units.mjs):
/// the scale that brings it to the bulk every thing has, the middle of its underside, its height at that scale.
/// </summary>
[Title( "Sky cargo" ), Category( "Party" ), Icon( "inventory_2" ), Order( 29 )]
public sealed class SkyCargo : GpuComponent
{
	public const float Shrinks = 0.35f, Light = 0.7f, Heft = 0.3f, Slings = 0.6f;
	const float Gone = 2.4f;

	[Property] public int Slot { get; set; }
	[Property] public int Kind { get; set; }
	[Property] public float Size { get; set; } = 1f;
	[Property] public Vector3 Base { get; set; }
	[Property] public float Tall { get; set; } = 1f;
	/// <summary>For pictures: 1 the parade (every kind standing, slung and tumbling), 2 the drill (SkyDrill's ledgers).</summary>
	[Property] public int Test { get; set; }
	[Local] public int Was;
	[Local] public float Since;
	[Local] public float CameAt;
	[Local] public float HomeAt;
	[Local] public Vector4 Last;
	[Local] public Vector3 Hang;
	[Local] public float Loose;
	[Local] public float Flash;

	[Glsl( "sgQuatToSbox({0})" )] static Rotation ToSbox( Vector4 q ) => default;
	static Vector3 Xyz( Vector4 q ) => new Vector3( q.x, q.y, q.z );
	static Vector4 About( Vector3 axis, float angle ) => new Vector4( axis * sin( angle * 0.5f ), cos( angle * 0.5f ) );
	static Vector4 Mul( Vector4 a, Vector4 b ) => new Vector4( Xyz( b ) * a.w + Xyz( a ) * b.w + cross( Xyz( a ), Xyz( b ) ), a.w * b.w - dot( Xyz( a ), Xyz( b ) ) );
	static Vector3 Turn( Vector4 q, Vector3 v ) { var t = cross( Xyz( q ), v ) * 2f; return v + t * q.w + cross( Xyz( q ), t ); }
	/// <summary>How big a thing of a worth is drawn, as a multiple of the bulk every thing has.</summary>
	public static float Metres( float worth ) => Light + Heft * clamp( worth, 1f, 3f );

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Sky) - 600f, 0f ) );
		WorldScale = new Vector3( 0.004f, 0.004f, 0.004f );
	}

	/// <summary>The middle of its underside goes to `at`.</summary>
	void Put( Vector3 at, Vector4 pose, Vector3 size )
	{
		WorldPosition = Isl.ToSbox( at - Turn( pose, Base * size ) );
		WorldRotation = ToSbox( pose );
		WorldScale = new Vector3( size.z, size.x, size.y );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var sky = Scene.First<Sky>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Sky && party.Phase != Party.Results, parade = Test == SkyDrill.Parade;
		bool live = here && sky.IsValid() && sky.Set;
		if ( !live && Test == 0 ) { Hide(); Was = Sky.NoCargo; Loose = 0f; HomeAt = -10f; CameAt = -10f; return; }
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f ), ground = here ? Party.Level( Party.Sky ) : party.Ground, high = here ? SkyTable.Altitude : SkyUnit.Parked;
		int slot = clamp( Slot, 0, Sky.Cargos - 1 );
		var cargo = Vector4.Zero; var its = Vector4.Zero; var craft = Vector4.Zero;
		if ( parade )
		{
			float along = (Kind - 3.5f) * SkyDrill.Apart, lap = now - floor( now / 1.7f ) * 1.7f, u = lap / 1.7f;
			float sway = Kind >= 1 && Kind <= 3 ? 0.7f : 0.25f * sin( now * 2.1f + Kind );
			var row = new Vector2( (along + 3.4f) * 0.7071f, (3.4f - along) * 0.7071f ); var rear = new Vector2( (along - 3.4f) * 0.7071f, (-3.4f - along) * 0.7071f );
			craft = SkyDrill.Craft( Test, Kind, now, high );
			its = new Vector4( Kind, slot == 1 ? Kind + 1f : 0f, 0f, 1f + Kind % 3 );
			if ( slot == 0 ) cargo = new Vector4( row.x, 0f, row.y, Sky.Waiting );
			else if ( slot == 1 ) cargo = SkyDrill.Fell( Test, Kind, now ).x <= 0f ? new Vector4( craft.x - 0.7071f * sway, craft.y - Sky.RopeDrop - Sky.RopeLong * 0.9f, craft.z - 0.7071f * sway, Sky.Slung ) : Vector4.Zero;
			else cargo = new Vector4( rear.x, high * (1f - u * u), rear.y, Sky.Falling );
		}
		else
		{
			cargo = Test != 0 ? SkyDrill.Cargo( slot, now, high ) : sky.Cargo[slot];
			its = Test != 0 ? SkyDrill.CargoIs( slot, now ) : sky.CargoIs[slot];
			int carrier = clamp( (int)floor( its.y + 0.5f ) - 1, 0, Party.Max - 1 );
			craft = Test != 0 ? SkyDrill.Craft( Test, carrier, now, high ) : sky.Craft[carrier];
		}
		bool mine = parade || (int)floor( its.x + 0.5f ) == Kind;
		int state = mine ? (int)floor( cargo.w + 0.5f ) : Sky.NoCargo;
		if ( state != Was )
		{
			if ( Was == Sky.Slung && state == Sky.NoCargo ) HomeAt = now;
			if ( Was == Sky.NoCargo ) CameAt = now;
			Was = state; Since = now;
		}
		bool falling = here && Test == 0 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !falling ) Loose = 0f;
		else if ( party.Phase == Party.Fall || party.Since >= Party.Loosens( new Vector2( cargo.x, cargo.z ) ) ) Loose += dt;
		if ( Loose >= Gone ) { Hide(); return; }
		float drop = 0.5f * FloorPiece.Gravity * Loose * Loose;
		var up = new Vector3( 0f, 1f, 0f );
		float home = now - HomeAt, yaw = slot * 2.1f + Kind * 0.8f;
		if ( state == Sky.NoCargo )
		{
			if ( home < 0f || home >= Shrinks ) { Hide(); return; }
			float u = home / Shrinks, small = Size * Last.w * (1f - u * u);
			Flash = 1f - u;
			Put( new Vector3( Last.x, Last.y - 0.7f * u * u, Last.z ), About( up, yaw + 9f * u ), new Vector3( small, small, small ) );
			return;
		}
		float metres = Metres( its.w ), since = now - Since, came = now - CameAt, landed = now - its.z;
		float pop = came < 0.8f ? 1f - exp( -came * 9f ) * cos( came * 17f ) : 1f, scale = Size * metres * pop, tall = Tall * metres;
		float foot = state == Sky.Waiting ? cargo.y : max( cargo.y + min( Slings, tall ) - tall, 0f );
		var at = new Vector3( cargo.x, ground + foot - drop, cargo.z );
		var tumble = About( normalize( new Vector3( cos( Kind * 2.4f + slot ), 0.3f, sin( Kind * 2.4f + slot ) ) ), state == Sky.Falling ? since * 7f : Loose * 3f );
		Flash = exp( -came * 5f );
		if ( state == Sky.Slung )
		{
			var top = at + new Vector3( 0f, tall, 0f );
			var rope = new Vector3( craft.x, ground + craft.y - Sky.RopeDrop - drop, craft.z ) - top;
			var hangs = length( rope ) > 0.2f ? normalize( rope ) : up;
			hangs = normalize( mix( up, hangs, smoothstep( 0f, 0.6f, foot ) ) );
			Hang = since < dt * 1.5f || Hang.Length < 0.5f ? hangs : normalize( mix( Hang, hangs, 1f - exp( -14f * dt ) ) );
			var over = cross( up, Hang );
			var lean = over.Length > 0.001f ? About( normalize( over ), asin( clamp( over.Length, 0f, 1f ) ) ) : new Vector4( 0f, 0f, 0f, 1f );
			var pose = Mul( tumble, Mul( lean, About( up, yaw + 0.3f * sin( now * 1.1f + slot ) ) ) );
			float jolt = 1f + 0.18f * exp( -since * 7f ) * cos( since * 21f );
			Last = new Vector4( at.x, at.y, at.z, metres );
			Put( top - Turn( pose, new Vector3( 0f, tall * jolt, 0f ) ), pose, new Vector3( scale, scale * jolt, scale ) );
			return;
		}
		if ( state == Sky.Falling )
		{
			Put( at + new Vector3( 0f, tall * 0.5f, 0f ) - Turn( tumble, new Vector3( 0f, tall * 0.5f, 0f ) ), tumble, new Vector3( scale, scale, scale ) );
			return;
		}
		bool coming = cargo.y > 0.01f;
		float hop = coming ? 0f : abs( sin( now * 3.2f + slot * 2f + Kind ) ), thud = landed >= 0f && landed < 0.6f ? 0.3f * exp( -landed * 9f ) * cos( landed * 22f ) : 0f;
		float squash = 1f + 0.07f * (hop - 0.6f) * (coming ? 0f : 1f) - thud;
		var stands = Mul( tumble, About( up, yaw + (coming ? 5f * cargo.y : 0.12f * sin( now * 1.3f + Kind )) ) );
		Put( at + new Vector3( 0f, 0.09f * hop * metres, 0f ), stands, new Vector3( scale / sqrt( squash ), scale * squash, scale / sqrt( squash ) ) );
	}

	[Draw]
	Color Lit( in Surface s )
	{
		if ( Render.IsDepthPass ) return Color.White;
		return Lighting.Standard( s with { Emissive = s.Albedo * 0.22f + new Vector3( 1f, 0.95f, 0.8f ) * (0.6f * Flash) } );
	}
}
