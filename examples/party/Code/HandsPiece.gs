using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of rock paper scissors' models that moves (tools/scene-hands.mjs places them), put where Hands' ledgers have
/// it. A sign is seat Seat's hand making sign Which, and only the one its seat carries now is in sight: it floats
/// Over its seat's feet and faces the camera, whichever way the seat walks. A throw is the gesture: the new sign is
/// there at the press, low and big, and is up within Pumps seconds; while the hand rests it is held lower, smaller
/// and leant over, and comes back up as the rest ends. When its seat beats another the hand goes for them: paper
/// lies flat and comes down on them, rock is driven at them, scissors close and open. When its seat is beaten the
/// hand is thrown back from whoever did it, and while the seat cannot be touched it hangs low and small and blinks.
/// A seat that is out has no hand. The ring's own pieces follow Hands.Half: a barrier a side (Which: left, right,
/// back, front) drawn out to the side's length, a post a corner, and an apron a side that covers the floor from the
/// ring out to the storey's edge. When the storey breaks they go with the floor.
/// </summary>
[Title( "Hands piece" ), Category( "Party" ), Icon( "back_hand" ), Order( 47 )]
public sealed class HandsPiece : GpuComponent
{
	public const int OfSeat = 0, Barrier = 1, Post = 2, Apron = 3;
	/// <summary>A sign's wrist floats Over metres over its seat's feet and bobs Bobs; it leans back Tilts of the way to square with the camera.</summary>
	public const float Over = 3.05f, Bobs = 0.04f, Tilts = 0.75f;
	/// <summary>A thrown sign starts Dips metres down and Pops bigger and is up in Pumps seconds; resting it is Lowers metres down, Small in size and leant Leans radians, and rises over the rest's last Rises seconds.</summary>
	public const float Pumps = 0.15f, Dips = 0.62f, Pops = 0.4f, Lowers = 0.36f, Small = 0.78f, Leans = 0.32f, Rises = 0.12f;
	/// <summary>A strike lasts Strikes seconds: the hand goes Reaches of the way to the beaten seat (no further than Far metres) and Swells bigger; scissors close by Snips of their width.</summary>
	public const float Strikes = 0.42f, Reaches = 0.8f, Far = 2.4f, Swells = 0.35f, Snips = 0.55f;
	/// <summary>A beaten seat's hand is thrown Recoils metres back for Flinches seconds; while its seat cannot be touched it hangs Droops metres down, Limp in size, Hangs radians over, and is in sight Shows of every blink, Blinks a second.</summary>
	public const float Flinches = 0.5f, Recoils = 0.9f, Droops = 0.5f, Limp = 0.72f, Hangs = 1.1f, Blinks = 8f, Shows = 0.6f;
	[Property] public int Kind { get; set; }
	[Property] public int Seat { get; set; }
	[Property] public int Which { get; set; }
	/// <summary>For pictures: every seat's hand throws the next sign, strikes at its neighbour and is beaten in turn, once every this many seconds (0: as the round has it).</summary>
	[Property] public float TestStage { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Size;
	[Local] public float Loose;

	[Glsl( "sgQuatToSbox({0})" )] static Rotation ToSbox( Vector4 q ) => default;
	static Vector4 Mul( Vector4 a, Vector4 b )
	{
		var u = new Vector3( a.x, a.y, a.z ); var v = new Vector3( b.x, b.y, b.z );
		return new Vector4( v * a.w + u * b.w + cross( u, v ), a.w * b.w - dot( u, v ) );
	}
	static Vector4 About( Vector3 axis, float angle ) => new Vector4( axis * sin( angle * 0.5f ), cos( angle * 0.5f ) );

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Hands ) - 600f, 0f ) );
		WorldScale = Size * 0.004f;
	}

	/// <summary>A seat's sign, from its seat's ledgers.</summary>
	void Carried( Party party, Hands hands, float now )
	{
		int k = clamp( Seat, 0, Party.Max - 1 );
		var hand = hands.Hand[k]; var life = hands.Life[k]; var met = hands.Met[k];
		int shown = hands.Sign( k );
		if ( TestStage > 0f )
		{
			float turn = now + k * 0.5f, lap = floor( turn / TestStage ), into = turn - lap * TestStage;
			int other = (k + 1) % max( party.Players, 2 );
			shown = (shown + (int)lap) % 3;
			hand = new Vector4( shown, now - into, now - into + Hands.Rests, 0f );
			met = new Vector4( met.x, met.y, now - into + 1.4f, other + 1 );
			life = into >= 2.4f ? new Vector4( life.x, now - into + 2.4f + Hands.Spares, now - into + 2.4f, other + 1 ) : new Vector4( life.x, 0f, -100f, 0f );
		}
		bool spared = life.x > 0f && now < life.y;
		if ( k >= party.Players || party.State[k] != Party.Alive || life.x <= 0f || shown != Which || (spared && fract( now * Blinks ) > Shows) ) { Hide(); return; }

		var seat = party.At[k];
		float thrown = now - hand.y, pump = thrown >= 0f && thrown < Pumps ? 1f - thrown / Pumps : 0f;
		pump *= pump;
		float rest = now < hand.z ? 1f - smoothstep( hand.z - Rises, hand.z, now ) : 0f;
		float ready = now >= hand.z && hand.y > 0f ? exp( -(now - hand.z) * 14f ) : 0f;
		float limp = spared ? smoothstep( 0f, 0.12f, now - life.z ) * (1f - smoothstep( life.y - 0.25f, life.y, now )) : 0f;
		float hurt = now - life.z, struck = now - met.z;
		float lunge = struck >= 0f && struck < Strikes && met.w > 0.5f ? smoothstep( 0f, 0.07f, struck ) * (1f - smoothstep( 0.16f, Strikes, struck )) : 0f;

		float lift = Over + Bobs * sin( now * 2.2f + k * 1.3f ) - Lowers * rest - (Dips - Lowers) * pump - Droops * limp + 0.1f * ready;
		var spot = new Vector3( seat.x, seat.y + lift, seat.z );
		float big = mix( 1f, Small, rest ) * (1f + Pops * pump + 0.15f * ready) * mix( 1f, Limp, limp ) * (1f + Swells * lunge);
		float roll = Leans * rest * ((k & 1) == 0 ? 1f : -1f) + Hangs * limp;
		float laid = 0f, squeeze = 1f;
		if ( lunge > 0f )
		{
			var their = party.At[clamp( (int)met.w - 1, 0, Party.Max - 1 )];
			var to = new Vector3( their.x, their.y + 1.7f, their.z ) - spot;
			float gap = max( length( to ), 1e-3f );
			spot += to / gap * (min( gap, Far ) * Reaches * lunge);
			if ( Which == Hands.Paper ) laid = lunge;
			if ( Which == Hands.Scissors ) squeeze = 1f - Snips * lunge * abs( sin( struck * 38f ) );
			if ( Which == Hands.Rock ) big *= 1f + 0.25f * lunge;
		}
		if ( hurt >= 0f && hurt < Flinches && life.w > 0.5f )
		{
			var theirs = party.At[clamp( (int)life.w - 1, 0, Party.Max - 1 )];
			var off = new Vector2( seat.x - theirs.x, seat.z - theirs.z );
			float jolt = exp( -hurt * 7f ) * (1f - exp( -hurt * 50f ));
			spot += new Vector3( off.x, 0f, off.y ) / max( length( off ), 1e-3f ) * (Recoils * jolt) + new Vector3( 0f, 0.25f * jolt, 0f );
			roll += 0.5f * jolt * sin( hurt * 45f );
		}

		var camera = Scene.First<PartyCamera>();
		var look = camera.IsValid() && length( camera.Forward ) > 0.5f ? camera.Forward : new Vector3( 0f, -0.695f, -0.719f );
		float yaw = atan( -look.x, -look.z ), tilt = Tilts * asin( clamp( -look.y, 0f, 1f ) );
		tilt = mix( tilt, 1.5708f, laid );
		var q = Mul( About( new Vector3( 0f, 1f, 0f ), yaw ), Mul( About( new Vector3( 1f, 0f, 0f ), -tilt ), About( new Vector3( 0f, 0f, 1f ), roll ) ) );
		WorldPosition = Isl.ToSbox( spot );
		WorldRotation = ToSbox( q );
		WorldScale = new Vector3( Size.x, Size.y * squeeze, Size.z ) * big;
	}

	/// <summary>One of the ring's pieces, where the ring is now.</summary>
	void Ringed( Party party, Hands hands, bool gone, float dt )
	{
		var ring = hands.IsValid() && hands.Set ? hands.Half : Hands.HalfAt( 0f );
		int s = Which & 3;
		float side = (s & 1) == 0 ? -1f : 1f, edge = Party.Half;
		var at = Vector2.Zero; var drawn = new Vector3( 1f, 1f, 1f );
		if ( Kind == Barrier )
		{
			at = s >= 2 ? new Vector2( 0f, side * ring.y ) : new Vector2( side * ring.x, 0f );
			drawn = new Vector3( s >= 2 ? ring.x : ring.y, 1f, 1f );
		}
		else if ( Kind == Post ) at = new Vector2( side * ring.x, s >= 2 ? ring.y : -ring.y );
		else if ( s >= 2 )
		{
			at = new Vector2( 0f, side * (edge + ring.y) * 0.5f );
			drawn = new Vector3( ring.x * 2f, 1f, edge - ring.y );
		}
		else
		{
			at = new Vector2( side * (edge + ring.x) * 0.5f, 0f );
			drawn = new Vector3( edge - ring.x, 1f, edge * 2f );
		}
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || party.Phase != Party.Break || party.Since >= Party.Loosens( at ) ) Loose += dt;
		if ( Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		WorldPosition = Isl.ToSbox( new Vector3( at.x, Party.Level( Party.Hands ) - 0.5f * FloorPiece.Gravity * Loose * Loose, at.y ) );
		WorldScale = new Vector3( Size.x * drawn.z, Size.y * drawn.x, Size.z * drawn.y ) * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var hands = Scene.First<Hands>();
		if ( !party.IsValid() || !party.Started ) return;
		if ( !Started ) { Started = true; Size = WorldScale; }
		bool here = party.Floor == Party.Hands;
		bool gone = party.Floor > Party.Hands || (here && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		if ( Kind != OfSeat ) { Ringed( party, hands, gone, dt ); return; }
		if ( !here || gone || !hands.IsValid() || !hands.Set ) { Hide(); return; }
		Carried( party, hands, now );
	}
}
