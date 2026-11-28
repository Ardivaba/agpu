/// <summary>A prisoner (Terry, the s&amp;box citizen): first person, WASD, Shift to run, Space to jump (or climb into a hatch), E pulls the room's lever, left mouse punches a bouncy hole in the wall where you look, right mouse bangs on it. Falls the way its room's gravity points. The laser grid dices him (Gib.gs).</summary>
[Title( "Prisoner" ), Category( "The Cube" ), Icon( "person" )]
public sealed class Prisoner : GpuComponent
{
	[Property, Owner, Range( 0, 3 )] public int Slot { get; set; }
	[Property] public Cube Home { get; set; }
	[Property, Range( 0, 400 )] public float Speed { get; set; } = 150;
	[Property, Range( 0, 800 )] public float JumpSpeed { get; set; } = 330;

	public const float Radius = 14, Height = 72, EyeHeight = 64;
	/// <summary>Seconds from the laser to the respawn; the pieces burn away over the last second.</summary>
	public const float DeadTime = 6.5f;
	/// <summary>Seconds the cut body stands whole after the laser, the grid glowing across it, before the pieces part.</summary>
	public const float Hold = 0.55f;
	/// <summary>Most pieces one death makes (Gib entities per prisoner in the scene).</summary>
	public const int MaxPieces = 160;

	[State, Predicted( Tolerance = 64 )] public Vector3 Feet;
	[State, Predicted] public Vector3 PrevFeet;
	[State, Predicted] public Vector3 Velocity;
	[State, Predicted] public Rotation Body;
	[State, Predicted] public float Pitch;
	[State, Predicted] public bool Grounded;
	[State, Predicted] public float Climbing;
	[State] public float Health = 100;
	[State] public float HitFlash;
	[State] public int Deaths;
	[State] public bool Alive;
	[State] public float Lost;
	[State] public float AirTime;
	[State] public float RespawnedAt = -100;

	// ---- the laser's cut (host-authoritative, replicated): where Terry stood, the lattice that diced him, the pieces
	[State] public bool Dead;
	[State] public int DeathId;
	[State] public float DiedAt = -100;
	[State] public Cube DeathRoom;
	[State] public Vector3 DeathFeet;
	[State] public Rotation DeathBody;
	[State] public float DeathPitch;
	[State] public Vector3 DeathVelocity;
	[State] public Vector3 DeathCell;          // the dice: one lattice cell (inches, room axes)
	[State] public Vector3 DeathOrigin;        // a lattice corner (the room's centre)
	[State] public Vector3 DeathSweep;         // where the laser sheet was going
	[State, Size( Terry.Bones )] public Vector3[] BoneFrom;   // Terry's bones as he died: capsules (Terry.BoneR)
	[State, Size( Terry.Bones )] public Vector3[] BoneTo;
	[State] public Vector3 CellLo, CellHi;     // the lattice cells round the body (inclusive); the gibs share them out
	[State] public Vector3 BodyLo, BodyHi;     // the body's bounds as it died (its bones' capsules)
	[State] public int CellCount;              // how many pieces the cut made (the chunk in the grid's gap included)
	[State] public int CutId;                  // = DeathId once the cut is known
	[Local] bool Spectating;
	[Local] Vector3 SpectatorAt;
	[Local] Angles SpectatorLook;
	[Local] int frozenFor;
	[Local] bool thirdPerson;            // V: watch Terry from behind
	[Local] bool hideSelf;               // H: hide your own body (spectator shots)
	[Local] float orbitTurn = 1;         // which way the death camera swings round (the side with fewer balls in the way)
	[Local] float cutTurn = 1;           // which side the camera sees the cut from (likewise)

	PlayerInput Input => Players.Input( Slot );
	public bool IsLocal => Slot == Players.Local;
	public bool Living => Alive && !Dead;
	Vector3 Up => Body.Up;
	Rotation Aim => Body * Rotation.FromPitch( Pitch );
	/// <summary>The middle of the body (the GameObject sits at the feet).</summary>
	public Vector3 Centre => Feet + Body.Up * Height / 2;
	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();

	protected override void OnStart()
	{
		Body = Rotation.Identity;
		Feet = WorldPosition;
		PrevFeet = Feet;
	}

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		var input = Input;
		bool client = Networking.IsClient;
		if ( !client ) Alive = input.Connected || Slot == 0;
		GameObject.Visible = Alive && !Dead && (!IsLocal || (thirdPerson || Spectating) && !hideSelf);
		if ( !Alive ) { Rigidbody.SetKinematicTarget( Parking, Rotation.Identity ); return; }
		if ( Dead ) { WhileDead(); return; }
		if ( frozenFor != 0 ) frozenFor = 0;
		// every method is called from one place: the web build's shader compiler (DXC) inlines each call, and this
		// kernel is the one the browser takes longest to compile
		if ( client && !IsLocal ) Feet += Velocity * dt;   // someone else's prisoner on a client: coast until the next snapshot
		else
		{
			if ( !IsLocal ) Look( input.LookDelta );
			if ( IsLocal && input.KeyPressed( Keys.F ) ) Spectate();
			if ( IsLocal && input.KeyPressed( Keys.H ) ) hideSelf = !hideSelf;

			var room = RoomAt( Centre );
			var g = room.IsValid() ? room.Gravity : Vector3.Zero;
			Lost = room.IsValid() ? 0 : Lost + dt;
			var move = input.AnalogMove;
			if ( g.Length > 100 )
			{
				Align( -g.Normal, dt );
				var wish = Body * move.WithZ( 0 ) * Speed * (input.Down( "Run" ) ? 1.8f : 1);
				var vertical = Up * Velocity.Dot( Up );
				Velocity = vertical + Vector3.Lerp( Velocity - vertical, wish, 1 - MathF.Exp( -(Grounded ? 12 : 3) * dt ) ) + g * dt;
				if ( Grounded && input.Pressed( "Jump" ) ) Velocity += Climb( room );
			}
			else
				Velocity = Vector3.Lerp( Velocity, Aim * move * Speed * 0.5f, 1 - MathF.Exp( -0.8f * dt ) );

			PrevFeet = Feet;
			if ( room.IsValid() ) Feet += room.Velocity * dt;
			Feet += Velocity * dt;
			Grounded = false;
			if ( room.IsValid() )
				for ( int k = 0; k < 2; k++ ) Collide( room, k == 0 ? Radius : Height - Radius );   // the feet, then the head
			AirTime = Grounded ? 0 : AirTime + dt;
			if ( Health <= 0 || Lost > 4 ) Respawn();

			if ( room.IsValid() && input.Pressed( "Use" ) ) room.Pull();
			var eye = Feet + Up * EyeHeight;
			if ( room.IsValid() && input.Pressed( "Attack1" ) ) room.Dent( WallHit( room, eye, Aim.Forward ) );
			if ( room.IsValid() && input.Pressed( "Attack2" ) ) room.Provoke();
			HitFlash = MathF.Max( HitFlash - dt * 1.5f, 0 );
			Climbing -= dt;
		}
		Place();
		Animate( dt );
	}

	Vector3 Parking => new Vector3( 0, 0, -9000 - Slot * 200 );

	void Place() => Rigidbody.SetKinematicTarget( Centre, Body );

	/// <summary>Terry's legs follow the body: idle, eight-way walk and run, jump, fall.</summary>
	void Animate( float dt )
	{
		var local = Body.Inverse * (Velocity - Up * Velocity.Dot( Up ));
		float speed = local.Length;
		float rise = Velocity.Dot( Up );
		if ( !Grounded && AirTime > 0.08f || Climbing > 0 )
		{
			if ( rise > 60 && AirTime < 0.35f ) Model.Play( "jump_start", 1, false, 0.1f );
			else if ( rise < -450 ) Model.Play( "fall", 1, true, 0.25f );
			else Model.Play( "jump_loop", 1, true, 0.25f );
		}
		else if ( speed < 12 ) Model.Play( "idle", 1, true, 0.25f );
		else if ( speed > Speed * 1.3f ) Model.Play( Anim.EightWay( "run", local ), Math.Clamp( speed / 240, 0.6f, 1.8f ), true, 0.2f );
		else Model.Play( Anim.EightWay( "walk", local ), Math.Clamp( speed / 90, 0.6f, 1.8f ), true, 0.2f );
	}

	void Look( Angles d )
	{
		Body = (Rotation.FromAxis( Up, d.yaw ) * Body).Normal;
		Pitch = Math.Clamp( Pitch + d.pitch, -85, 85 );
	}

	void Align( Vector3 up, float dt )
	{
		var axis = Up.Cross( up );
		float angle = MathF.Atan2( axis.Length, Up.Dot( up ) ).RadianToDegree();
		if ( angle < 0.05f ) return;
		if ( axis.Length < 1e-3f ) axis = Body.Left;
		Body = (Rotation.FromAxis( axis.Normal, MathF.Min( angle, 160 * dt ) ) * Body).Normal;
	}

	static Cube RoomAt( Vector3 p )
	{
		foreach ( var room in Scene.All<Cube>() )
			if ( room.Contains( p ) ) return room;
		return null;
	}

	Vector3 Climb( Cube room )
	{
		var c = Feet - room.WorldPosition;
		for ( int f = 0; f < 6; f++ )
		{
			var n = Cube.Faces[f];
			if ( MathF.Abs( n.Dot( Up ) ) < 0.1f && room.IsOpen( f ) && c.Dot( n ) > Cube.Half - 80 && Aim.Forward.Dot( n ) > 0.5f )
			{
				Climbing = 0.8f;
				return Up * MathF.Sqrt( 2 * room.Gravity.Length * (Cube.Half - Cube.HatchHalf + 16) ) + n * 90 - (c - n * c.Dot( n ) - Up * c.Dot( Up )) * 2.5f;
			}
		}
		return Up * JumpSpeed;
	}

	void Collide( Cube room, float h )
	{
		var at = Feet + Up * h;
		// where the walls push the point now, and where they pushed it a tick ago (their motion): one Push call site
		var to = at;
		var then = at;
		for ( int k = 0; k < 2; k++ )
		{
			var pushed = room.Push( at, Radius, k == 0 ? 0 : -Time.Delta );
			if ( k == 1 ) then = pushed;
			else if ( (pushed - at).Length < 1e-3f ) return;
			else to = pushed;
		}
		var n = (to - at).Normal;
		var wall = (to - then) / Time.Delta;
		Feet += to - at;
		float into = (Velocity - wall).Dot( n );
		if ( Climbing <= 0 || MathF.Abs( n.Dot( Up ) ) > 0.6f ) Velocity -= n * MathF.Min( into, 0 );
		if ( n.Dot( Up ) > 0.6f ) Grounded = true;
	}

	Vector3 WallHit( Cube room, Vector3 from, Vector3 dir )
	{
		float t = 1e9f;
		for ( int f = 0; f < 6; f++ )
		{
			float along = dir.Dot( Cube.Faces[f] );
			if ( along > 1e-3f ) t = MathF.Min( t, (Cube.Half - (from - room.WorldPosition).Dot( Cube.Faces[f] )) / along );
		}
		return from + dir * t - room.WorldPosition;
	}

	void Respawn()
	{
		if ( Health <= 0 && !Dead ) Deaths++;
		Dead = false;
		Body = Rotation.Identity;
		Pitch = 0;
		var home = Home.IsValid() ? Home.WorldPosition : Vector3.Zero;
		Feet = home + new Vector3( -60 - 60 * (Slot / 2), Slot % 2 == 0 ? -40 : 40, 1 - Cube.Half );
		PrevFeet = Feet;
		Velocity = Vector3.Zero;
		Health = 100;
		Lost = 0;
		RespawnedAt = Time.Now;
		Rigidbody.SetTransform( Centre, Body );
	}

	[Message]
	public void Damage( float amount )
	{
		Health -= amount;
		HitFlash = 1;
	}

	/// <summary>The laser grid of `room` went through Terry (host): freeze him where he stands; OnFixedUpdate dices him.</summary>
	[Message]
	public void Sliced( Cube room )
	{
		if ( !Living ) return;
		Dead = true;
		Deaths++;
		DeathId++;
		DiedAt = Time.Now;
		DeathRoom = room;
		DeathFeet = Feet;
		DeathBody = Body;
		DeathPitch = Pitch;
		DeathVelocity = Velocity;
		Health = 0;
		HitFlash = 1;
	}

	void WhileDead()
	{
		// freeze the pose this machine last drew (once per death); the Gibs copy it in this same tick
		if ( frozenFor != DeathId )
		{
			Model.Stop();
			frozenFor = DeathId;
			// the cameras swing to the side with fewer balls in the way: the orbit's, then the cut view's, each way round
			// (in one loop: one call site per camera, see OnFixedUpdate)
			float orbitMore = 0, cutMore = 0;   // balls in the way turning +1, minus turning -1
			for ( int k = 0; k < 4; k++ )
			{
				float turn = k % 2 == 0 ? 1 : -1;
				bool orbit = k < 2;
				float n = Clutter( OffWalls( orbit ? OrbitAt( 4, turn ) : CutView( turn ) ), orbit ? Focus( 4 ) : DeathFeet + DeathBody.Up * 30 );
				if ( orbit ) orbitMore += n * turn;
				else cutMore += n * turn;
			}
			orbitTurn = orbitMore <= 0 ? 1 : -1;
			cutTurn = cutMore <= 0 ? 1 : -1;
		}
		Velocity = Vector3.Zero;
		if ( Networking.IsClient ) { Rigidbody.SetTransform( Parking, Rotation.Identity ); return; }
		if ( CutId != DeathId ) Dice();
		Rigidbody.SetTransform( Parking, Rotation.Identity );   // a teleport: a kinematic move would sweep through the pieces
		if ( Time.Now - DiedAt > DeadTime ) Respawn();
	}

	/// <summary>
	/// Cut Terry along the laser's lattice (host, once per death): every lattice cell his body reaches becomes a piece;
	/// cells in the grid's gap, where no laser passed, stay together as one chunk. The SDF of his bones decides.
	/// </summary>
	void Dice()
	{
		CutId = DeathId;
		var room = DeathRoom;
		var lo = Joint( 0 );
		var up = (Joint( 4 ) - lo).Normal;
		var hi = lo;
		for ( int k = 0; k < Terry.Bones; k++ )
		{
			// the bone's joint, the joint before it and its end joint (none for an extension): one Joint call site
			int b = Terry.BoneB[k];
			var a = Vector3.Zero;
			var before = Vector3.Zero;
			var end = Vector3.Zero;
			for ( int j = 0; j < (b >= 0 ? 3 : 2); j++ )
			{
				var at = Joint( j == 0 ? Terry.BoneA[k] : j == 1 ? Terry.BoneA[k] - 1 : b );
				if ( j == 0 ) a = at;
				else if ( j == 1 ) before = at;
				else end = at;
			}
			BoneFrom[k] = b >= 0 ? a : Terry.ExtendFrom( k, a, before );
			BoneTo[k] = b >= 0 ? end : Terry.Extend( k, a, before, up );
			lo = Vector3.Min( lo, Vector3.Min( BoneFrom[k], BoneTo[k] ) - Terry.BoneR[k] );
			hi = Vector3.Max( hi, Vector3.Max( BoneFrom[k], BoneTo[k] ) + Terry.BoneR[k] );
		}
		DeathCell = room.Lattice;
		DeathOrigin = room.WorldPosition;
		DeathSweep = room.Side;
		BodyLo = lo;
		BodyHi = hi;
		CellLo = Floor( (lo - DeathOrigin) / DeathCell );
		CellHi = Vector3.Min( Floor( (hi - DeathOrigin) / DeathCell ), CellLo + 39 );
		int n = 0;
		bool chunk = false;
		for ( int x = (int)CellLo.x; x <= (int)CellHi.x; x++ )
			for ( int y = (int)CellLo.y; y <= (int)CellHi.y; y++ )
				for ( int z = (int)CellLo.z; z <= (int)CellHi.z; z++ )
				{
					int kind = Piece( new Vector3( x, y, z ) );
					if ( kind == 1 ) n++;
					chunk = chunk || kind == 2;
				}
		CellCount = Math.Min( n + (chunk ? 1 : 0), MaxPieces );
	}

	/// <summary>What the cut made of a lattice cell: 0 nothing (no flesh in it), 1 a piece, 2 part of the chunk the grid's gap spared.</summary>
	public int Piece( Vector3 cell )
	{
		// the part of the cell the body's bounds reach (big cells, slices, are mostly air)
		var lo = Vector3.Max( DeathOrigin + cell * DeathCell, BodyLo );
		var hi = Vector3.Min( DeathOrigin + (cell + 1) * DeathCell, BodyHi );
		if ( lo.x >= hi.x || lo.y >= hi.y || lo.z >= hi.z ) return 0;
		var size = hi - lo;
		var mid = (lo + hi) / 2;
		if ( Sdf( mid ) > size.Length * 0.5f ) return 0;
		// flesh at the centre or at two of the eight octants: a piece; less is a sliver the laser vaporises
		int flesh = Sdf( mid ) < 0 ? 2 : 0;
		for ( int k = 0; k < 8 && flesh < 2; k++ )
		{
			var octant = new Vector3( (k & 1) - 0.5f, ((k >> 1) & 1) - 0.5f, ((k >> 2) & 1) - 0.5f ) * 0.5f;
			if ( Sdf( mid + octant * size ) < 0 ) flesh++;
		}
		if ( flesh < 2 ) return 0;
		var room = DeathRoom;
		return room.IsValid() && room.Cut( room.PlaneUv( mid - DeathOrigin ) ) < 0.5f ? 2 : 1;
	}

	Vector3 Joint( int k ) => Model.JointPosition( Terry.Joint( k ) );

	/// <summary>Signed distance (inches) from p to Terry as he died: negative inside.</summary>
	public float Sdf( Vector3 p )
	{
		float d = 1e9f;
		for ( int k = 0; k < Terry.Bones; k++ ) d = MathF.Min( d, Terry.Segment( p, BoneFrom[k], BoneTo[k] ) - Terry.BoneR[k] );
		return d;
	}

	/// <summary>One bone of the death pose (for the gibs).</summary>
	public Vector3 BoneFromAt( int k ) => BoneFrom[k];
	public Vector3 BoneToAt( int k ) => BoneTo[k];

	static Vector3 Floor( Vector3 v ) => new Vector3( MathF.Floor( v.x ), MathF.Floor( v.y ), MathF.Floor( v.z ) );

	/// <summary>F: leave the camera where it is (it still looks around with the mouse), and watch yourself.</summary>
	void Spectate()
	{
		Spectating = !Spectating;
		SpectatorAt = Feet + Up * EyeHeight;
		var f = Aim.Forward;
		SpectatorLook = new Angles( -MathF.Asin( f.z ).RadianToDegree(), MathF.Atan2( f.y, f.x ).RadianToDegree(), 0 );
	}

	protected override void OnUpdate()
	{
		if ( !IsLocal || !Alive ) return;
		if ( Dead ) { DeathCamera(); return; }
		if ( Spectating )
		{
			SpectatorLook += Input.LookDelta;
			SpectatorLook = SpectatorLook.WithPitch( SpectatorLook.pitch.Clamp( -89, 89 ) );
			Camera.Set( SpectatorAt, SpectatorLook.ToRotation(), 80, 1, 30000 );
			return;
		}
		Look( Input.LookDelta );
		if ( Input.KeyPressed( Keys.V ) ) thirdPerson = !thirdPerson;
		var eye = Vector3.Lerp( PrevFeet, Feet, Time.TickAlpha ) + Up * EyeHeight;
		if ( thirdPerson )
		{
			var room = RoomAt( eye );
			var back = eye - Aim.Forward * 90 + Up * 14 + Body.Right * 16;
			eye = room.IsValid() ? room.Push( back, 10, 0 ) : back;
		}
		Camera.Set( eye, Aim, 80, 1, 30000 );
	}

	/// <summary>Out of your head and round what is left of you: first person eases into a slow orbit over the pieces.</summary>
	Vector3 Focus( float t ) => DeathFeet + DeathBody.Up * MathX.Lerp( 40, 10, MathX.SmoothStep( 0.4f, 2.6f, t ) );

	/// <summary>The death camera's orbit: out of the back of his head, round to one side and up, looking down on the pieces (OffWalls keeps it in the room).</summary>
	Vector3 OrbitAt( float t, float turn )
	{
		var up = DeathBody.Up;
		float yaw = 180 - turn * (15 + 75 * MathX.SmoothStep( 0.4f, 5, t ));
		var flat = (DeathBody * Rotation.FromYaw( yaw )).Forward;
		return Focus( t ) + flat * MathX.Lerp( 46, 62, MathX.SmoothStep( 0.2f, 4, t ) ) + up * MathX.Lerp( 22, 64, MathX.SmoothStep( 0.3f, 3, t ) );
	}

	/// <summary>A death camera spot pushed off the walls of the room he died in (callers push once: one call site each).</summary>
	Vector3 OffWalls( Vector3 at )
	{
		var room = DeathRoom;
		return room.IsValid() ? room.Push( at, 16, 0 ) : at;
	}

	[Glsl( "int(sgBodyCount())" )] static int BodyCount => 0;
	[Glsl( "uint({0})" )] static Rigidbody BodyAt( int index ) => default;

	/// <summary>How many balls sit between a camera at eye and the pieces.</summary>
	float Clutter( Vector3 eye, Vector3 focus )
	{
		var d = focus - eye;
		float n = 0;
		for ( int i = 0; i < BodyCount && i < 1024; i++ )
		{
			var b = BodyAt( i );
			if ( b.Type != BodyType.Dynamic || b.IsBox ) continue;
			var q = b.Position;
			float s = MathX.Clamp( (q - eye).Dot( d ) / d.Dot( d ), 0, 1 );
			if ( (eye + d * s - q).Length < b.HalfExtents.x + 8 ) n++;
		}
		return n;
	}

	/// <summary>
	/// Where the camera sees the cut: in front of the whole body, a little to the side, with the laser sheet behind him
	/// (it carries on the way it was going), so it reads as a man caught in the grid. OffWalls keeps it in the room.
	/// </summary>
	Vector3 CutView( float turn )
	{
		var up = DeathBody.Up;
		var away = (DeathSweep - up * DeathSweep.Dot( up )).Normal;
		var side = up.Cross( away ).Normal;
		return DeathFeet + up * 36 - away * 78 + side * 48 * turn + up * 40;   // three-quarters, looking down a little, over the balls
	}

	/// <summary>Out of your head to face what is left of you in the grid, then a slow orbit down over the pieces.</summary>
	void DeathCamera()
	{
		float t = Time.Now - DiedAt;
		var up = DeathBody.Up;
		var eye = DeathFeet + up * EyeHeight;
		var look = DeathBody * Rotation.FromPitch( DeathPitch );
		float pull = MathX.SmoothStep( 0, 0.4f, t ), orbit = MathX.SmoothStep( 1.5f, 3.4f, t );
		var focus = Vector3.Lerp( DeathFeet + up * 36, Focus( t ), orbit );
		var pos = Vector3.Lerp( Vector3.Lerp( eye, OffWalls( CutView( cutTurn ) ), pull ), OffWalls( OrbitAt( t, orbitTurn ) ), orbit );
		var at = Rotation.LookAt( (focus - pos).Normal );
		Camera.Set( pos, Rotation.Slerp( look, at, MathX.SmoothStep( 0, 0.35f, t ) ), MathX.Lerp( 80, MathX.Lerp( 62, 68, orbit ), pull ), 1, 30000 );
	}

	[Draw]
	VertexOutput Wear( in SkinnedVertex v )
	{
		var o = Render.Project( v.Position );
		o.Uv = new Vector2( (v.Position - WorldPosition).Dot( WorldRotation.Up ), Terry.Part( v.Index ) );
		return o;
	}

	[Draw]
	Color Skin( in Surface s ) => Lighting.Standard( Terry.Dress( s, s.Uv.y, s.Uv.x ) );

	// ---- the screen: a hit flash; on a laser death the cut sears across the view, the world drains to red and grey,
	// and the verdict is stencilled across the middle; black before the respawn, then back in
	[Draw( After = Stage.Lighting )]
	Color Flash( in ScreenPixel px )
	{
		if ( !IsLocal ) return px.Color;
		var col = px.Color;
		if ( HitFlash > 0 && !Dead ) col = Color.Lerp( col, new Color( 1, 0.92f, 0.88f ), HitFlash * HitFlash );
		float back = Time.Now - RespawnedAt;
		if ( back >= 0 && back < 0.8f ) col *= MathX.SmoothStep( 0, 0.8f, back );
		if ( !Dead ) return col;

		float t = Time.Now - DiedAt;
		var c = px.Uv - 0.5f;
		// the sheet: one red line through the view at the instant of the cut, burning out
		float sear = MathF.Exp( -t * 7 ) * MathF.Exp( -MathF.Abs( c.x + c.y * 0.15f ) * 260 );
		// the world drains: grey, red-shifted, vignetted, pulsing with a last heartbeat
		float drain = MathX.SmoothStep( 0.05f, 0.5f, t ) * (1 - 0.5f * MathX.SmoothStep( 2.5f, 4, t ));
		float grey = col.r * 0.3f + col.g * 0.59f + col.b * 0.11f;
		var red = new Color( grey * 0.9f + col.r * 0.35f, grey * 0.55f + col.g * 0.1f, grey * 0.5f );
		col = Color.Lerp( col, red, drain * 0.35f );
		float beat = MathF.Exp( -MathX.Fract( t * 0.9f ) * 6 ) * MathX.SmoothStep( 0.4f, 1, t );
		col *= 1 - 0.55f * MathX.SmoothStep( 0.3f, 0.85f, c.Length * (1 + 0.25f * beat) ) * drain;
		col += new Color( 1, 0.12f, 0.06f ) * (sear * 30 + MathF.Exp( -t * 14 ) * 0.6f);
		// the verdict
		float word = Word( new Vector2( c.x * 16 / 9, c.y ), t );
		col = Color.Lerp( col, new Color( 3.2f, 0.1f, 0.05f ), word );
		// the cut to black, then the respawn fades back in
		col *= 1 - MathX.SmoothStep( DeadTime - 0.6f, DeadTime - 0.1f, t );
		return col;
	}

	/// <summary>"DICED" (or "SLICED" when the dice are slices), stencilled, punching in and then fading.</summary>
	float Word( Vector2 p, float t )
	{
		if ( t < Hold || t > 3.4f ) return 0;
		float scale = MathX.Lerp( 1.35f, 1, MathX.SmoothStep( Hold, Hold + 0.18f, t ) ) * (1 + 0.04f * (t - Hold - 0.2f));
		bool slices = DeathCell.Length > 60;
		int letters = slices ? 6 : 5;
		var q = p / (0.0145f * scale) + new Vector2( letters * 3, 3 ) + new Vector2( 0, 27 );   // 6 units per letter, 4 wide; near the bottom, under his feet
		int slot = (int)MathF.Floor( q.x / 6 );
		if ( slot < 0 || slot >= letters || q.y < -1 || q.y > 7 ) return 0;
		int letter = slot;                                           // S L I C E D, or D I C E D
		if ( !slices ) letter = slot == 0 ? 5 : slot == 1 ? 2 : slot == 2 ? 3 : slot == 3 ? 4 : 5;
		float d = Glyphs.Distance( letter, new Vector2( q.x - slot * 6 - 1, q.y ) );
		float ink = 1 - MathX.SmoothStep( 0.42f, 0.6f, d );
		float fade = MathX.SmoothStep( Hold, Hold + 0.08f, t ) * (1 - MathX.SmoothStep( 2.6f, 3.4f, t ));
		return ink * fade;
	}
}

/// <summary>A stencil font for six letters: S L I C E D, as line segments on a 4 x 6 grid.</summary>
public static class Glyphs
{
	// segments (x0, y0, x1, y1); per letter: first segment and count
	static readonly Vector4[] Seg = {
		new Vector4( 4, 6, 0, 6 ), new Vector4( 0, 6, 0, 3.4f ), new Vector4( 0, 3, 4, 3 ), new Vector4( 4, 2.6f, 4, 0 ), new Vector4( 4, 0, 0, 0 ),   // S
		new Vector4( 0, 6, 0, 0 ), new Vector4( 0.4f, 0, 4, 0 ),                                                                           // L
		new Vector4( 2, 5.6f, 2, 0.4f ), new Vector4( 0.6f, 6, 3.4f, 6 ), new Vector4( 0.6f, 0, 3.4f, 0 ),                                    // I
		new Vector4( 4, 6, 0.4f, 6 ), new Vector4( 0, 6, 0, 0 ), new Vector4( 0.4f, 0, 4, 0 ),                                               // C
		new Vector4( 4, 6, 0.4f, 6 ), new Vector4( 0, 6, 0, 0 ), new Vector4( 0.4f, 0, 4, 0 ), new Vector4( 0.4f, 3, 3, 3 ),                  // E
		new Vector4( 0, 6, 0, 0 ), new Vector4( 0.4f, 0, 2.6f, 0 ), new Vector4( 2.6f, 0, 4, 1.4f ), new Vector4( 4, 1.6f, 4, 4.4f ),
		new Vector4( 4, 4.6f, 2.6f, 6 ), new Vector4( 2.6f, 6, 0.4f, 6 ),                                                                 // D
	};
	static readonly int[] First = { 0, 5, 7, 10, 13, 17 };
	static readonly int[] Count = { 5, 2, 3, 3, 4, 6 };

	public static float Distance( int letter, Vector2 p )
	{
		float d = 1e9f;
		for ( int i = 0; i < 6; i++ )
		{
			if ( i >= Count[letter] ) break;
			var s = Seg[First[letter] + i];
			var a = new Vector2( s.x, s.y );
			var ab = new Vector2( s.z, s.w ) - a;
			float h = MathX.Clamp( (p - a).Dot( ab ) / MathF.Max( ab.Dot( ab ), 1e-6f ), 0, 1 );
			d = MathF.Min( d, (p - a - ab * h).Length );
		}
		return d;
	}
}
