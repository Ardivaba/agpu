using static Sandbox.Gpu.Glsl;

/// <summary>
/// The dirt track without its rules, for pictures: every seat in a row along the picture, each in a lane of its own
/// turn, the course standing still. Parade is the riding parade: cruising, wide open with the engine hot, in the air
/// nose up, in the air nose down, coming down and landing over and over, kicking toward the far side, kicking toward
/// the near side, and being kicked by its neighbour. Spill is the falling parade: wobbling, stalled and fanning its
/// engine, three seats a third of a crash apart (thrown and tumbling while the bike cartwheels on, running back,
/// lifting the bike and getting on, riding off), one waiting at the gate and revving, one changing lane back and
/// forth, and one taking the lead with a fist up. Drill is a made-up race: everyone riding, opening up, flying a
/// jump (some tipped right, some not) and landing, kicking and being kicked in turn, one wobbling, one stalling, one
/// taking the lead, and the eighth crashing every few seconds. MotoUnit and Revelers read the same numbers, so a
/// picture agrees with itself.
/// </summary>
public static class MotoShow
{
	public const int Parade = 1, Spill = 2, Drill = 3;
	public const float Tumbles = 1.3f, Runs = 0.7f, Mounts = Moto.MountSeconds, Again = 5.5f, Turn = 6f, Opens = 1.5f, Leaps = 2.6f, Lands = 3.7f, Kicks = 4.6f, Struck = 5.2f, Thrown = 3.4f, Slides = 1.5f, Pace = 9f, Beat = 1.4f;
	const float Pi = 3.14159265f;
	static float Wrapped( float t, float span ) => t - floor( t / span ) * span;
	static float Post( int k ) => -5.6f + 2.45f * k;
	static float Cycle( int k, float now ) => Wrapped( now + k * 0.8f, Turn );
	/// <summary>How far into its crash a seat is, seconds (below 0: it does not crash).</summary>
	static float Down( int test, int k, float now ) => test == Spill && k >= 2 && k <= 4 ? Wrapped( now + (k - 2) * 1.8f, Again ) : test == Drill && k == 7 ? Wrapped( now, Again ) : -1f;
	/// <summary>The Clock a thing that comes round every `span` seconds, `at` seconds into its turn, last came.</summary>
	static float Last( float c, float at, float span, float now ) => c >= at ? now - c + at : now - c + at - span;

	public static Vector4 Ride( int test, int k, float now )
	{
		float down = Down( test, k, now ), c = Cycle( k, now ), lane = (float)(k % MotoTable.Lanes);
		if ( down >= 0f )
		{
			if ( down < Tumbles ) return new Vector4( Moto.Tumbling, now - down, lane, 0.3f );
			if ( down < Tumbles + Runs ) return new Vector4( Moto.Running, now - down + Tumbles, lane, 0.2f );
			if ( down < Tumbles + Runs + Mounts ) return new Vector4( Moto.Mounting, now - down + Tumbles + Runs, lane, 0.1f );
			return new Vector4( Moto.Riding, now - down + Tumbles + Runs + Mounts, lane, 0.1f );
		}
		if ( test == Parade )
		{
			float drop = Wrapped( now, 1.8f );
			if ( k == 2 || k == 3 ) return new Vector4( Moto.Flying, now - 0.5f, lane, 0.4f );
			if ( k == 4 ) return drop < 0.6f ? new Vector4( Moto.Flying, now - drop - 0.4f, lane, 0.4f ) : new Vector4( Moto.Riding, now - drop + 0.6f, lane, 0.4f );
			return new Vector4( Moto.Riding, 0f, lane, k == 1 ? 0.9f : 0.3f );
		}
		if ( test == Spill ) return new Vector4( k == 1 ? Moto.Stalled : Moto.Riding, 0f, k == 6 ? 2.5f + 0.5f * sign( sin( now * 1.6f ) ) : lane, k == 1 ? 1f : 0.2f );
		if ( k == 5 && c < Opens ) return new Vector4( Moto.Stalled, now - c, lane, 1f );
		if ( c >= Leaps && c < Lands ) return new Vector4( Moto.Flying, now - c + Leaps, lane, 0.6f );
		return new Vector4( Moto.Riding, Last( c, Lands, Turn, now ), lane, c >= Opens && c < Leaps ? mix( 0.3f, 0.95f, (c - Opens) / (Leaps - Opens) ) : 0.3f );
	}

	public static Vector4 Bike( int test, int k, float now )
	{
		float down = Down( test, k, now ), c = Cycle( k, now ), across = Moto.LaneAt( k % MotoTable.Lanes ), post = Post( k );
		if ( down >= 0f )
		{
			float rides = Tumbles + Runs + Mounts, back = clamp( (down - rides) / (Again - rides), 0f, 1f ), spun = -3.6f * (1f - exp( -2.2f * min( down, Tumbles + Runs ) ));
			float pitch = down < Tumbles + Runs ? spun : down < rides ? (spun + 6.2831853f) * exp( -14f * (down - Tumbles - Runs) ) : 0f;
			return new Vector4( post + Slides * (1f - exp( -2.6f * down )) * (1f - back), down < 0.9f ? 0.5f * abs( sin( Pi * down / 0.45f ) ) * exp( -2f * down ) : 0f, across, pitch );
		}
		if ( test == Parade )
		{
			float drop = Wrapped( now, 1.8f ), u = min( drop / 0.6f, 1f );
			if ( k == 2 ) return new Vector4( post, 1.3f, across, 0.5f );
			if ( k == 3 ) return new Vector4( post, 1.3f, across, -0.45f );
			if ( k == 4 ) return new Vector4( post, 1.2f * (1f - u * u), across, -0.12f * (1f - u) );
			return new Vector4( post, 0f, across, 0f );
		}
		if ( test == Spill ) return new Vector4( post, 0f, k == 6 ? Moto.LaneAt( 2.5f + 0.5f * sin( now * 1.6f ) ) : across, 0f );
		float u2 = clamp( (c - Leaps) / (Lands - Leaps), 0f, 1f ), along = 0.85f * post + 0.8f * sin( now * 0.35f + k * 1.3f );
		bool flies = c >= Leaps && c < Lands;
		return new Vector4( along, flies ? 6f * u2 * (1f - u2) : 0f, across, flies ? ((k & 1) == 0 ? 0.5f - 1f * u2 : 0.55f - 0.5f * u2) : 0f );
	}

	public static Vector4 BikeGo( int test, int k, float now )
	{
		float down = Down( test, k, now ), c = Cycle( k, now );
		var ride = Ride( test, k, now );
		int doing = (int)floor( ride.x + 0.5f );
		if ( doing == Moto.Stalled || doing == Moto.Running || doing == Moto.Mounting ) return Vector4.Zero;
		if ( doing == Moto.Tumbling ) return new Vector4( Pace * exp( -2.6f * max( down, 0f ) ), 0f, 0f, 0f );
		if ( test == Spill && k == 5 ) return Vector4.Zero;
		return new Vector4( test == Parade && k == 1 ? 13f : test == Drill && c >= Opens && c < Lands ? 12f : Pace, 0f, 0f, 0f );
	}

	public static Vector4 Rider( int test, int k, float now )
	{
		float down = Down( test, k, now );
		var bike = Bike( test, k, now );
		if ( down < 0f || down >= Tumbles + Runs + Mounts ) return bike;
		float post = Post( k ), far = post + Thrown, side = bike.z + 0.7f;
		if ( down < Tumbles ) { float u = 1f - exp( -3f * down ); return new Vector4( post + Thrown * u, max( 0.7f + 3.5f * down - 10f * down * down, 0f ), bike.z + 0.7f * u, 1.5707963f ); }
		float back = (down - Tumbles) / Runs;
		if ( down < Tumbles + Runs ) return new Vector4( mix( far, bike.x + 0.45f, back ), 0f, mix( side, bike.z, back ), -1.5707963f );
		return new Vector4( bike.x + 0.45f * exp( -14f * (down - Tumbles - Runs) ), 0f, bike.z, 1.5707963f );
	}

	public static Vector4 Lean( int test, int k, float now )
	{
		float c = Cycle( k, now ), beat = floor( now / Beat ) * Beat, down = Down( test, k, now ), stood = down - Tumbles - Runs;
		if ( down >= 0f ) return new Vector4( stood < 0f ? Moto.Lying * (1f - exp( -6f * down )) : stood < Mounts ? Moto.Lying * exp( -14f * stood ) : 0f, 0f, 0f, -10f );
		if ( test == Parade ) return new Vector4( 0f, 0f, k == 1 ? 1f : 0f, k == 5 || k == 6 ? beat : -10f );
		if ( test == Spill ) return new Vector4( k == 6 ? 0.3f * cos( now * 1.6f ) : 0f, k == 0 ? 1f : 0f, 0f, -10f );
		float wild = k == 3 && c > 0.2f && c < 1.2f ? sin( Pi * (c - 0.2f) ) : 0f;
		return new Vector4( 0f, wild, c >= Opens && c < Lands ? 1f : 0f, Last( c, Kicks, Turn, now ) );
	}

	public static Vector4 Kick( int test, int k, float now )
	{
		float c = Cycle( k, now ), beat = floor( now / Beat ) * Beat;
		if ( test == Parade ) return new Vector4( k == 5 ? -1f : 1f, k == 6 ? 7f : -1f, k == 7 ? beat + 0.08f : -10f, k == 7 ? 6f : -1f );
		if ( test == Spill ) return new Vector4( 0f, -1f, -10f, -1f );
		return new Vector4( (k & 1) == 0 ? 1f : -1f, -1f, k == 7 ? -10f : Last( c, Struck, Turn, now ), (k + 1) % 7 );
	}

	/// <summary>The Clock a seat last took the lead (-10: it has not).</summary>
	public static float Passed( int test, int k, float now ) => test == Spill && k == 7 ? floor( now / 2.2f ) * 2.2f : test == Drill && k == 0 ? Last( Cycle( k, now ), 5.4f, Turn, now ) : -10f;
	public static bool Gated( int test, int k ) => test == Spill && k == 5;
	/// <summary>It holds its throttle open at the gate (the show's lets go now and then).</summary>
	public static bool Revving( int test, int k, float now ) => sin( now * 0.9f ) > -0.3f;
	/// <summary>What the ground under the front and the rear wheel adds to their springs' travel (metres of the model).</summary>
	public static Vector2 Bumps( int test, int k, float now ) => test == Parade && k == 0 ? new Vector2( 0.07f * sin( now * 9f ), 0.07f * sin( now * 9f - 2.4f ) ) : Vector2.Zero;
}

/// <summary>
/// How a dirt bike stands, read from Moto's ledgers alone (or MotoShow's), so that everything on it agrees to the
/// frame: MotoUnit's six parts and the rider Revelers puts on it. Measures are the model's own metres (a bike is
/// Scale of them), x to its left, y up, z to its nose: the wheels' hubs, the swingarm's pivot, the fork's line (Rake),
/// the foot pegs and the grips (for the rider's poses, tools/characters.mjs), the exhaust's mouth and the engine (for
/// the smoke and the heat) and the number board on its side; Tall is how high a bike with its rider up on the pegs stands, metres. The bike's own point is on the ground under its middle,
/// where Moto has it, nose along the course, pitched as Moto says. On that MotoBike leans it into a lane change and
/// away from its own kick, throws it over when it is kicked, shakes it with its wobble and its engine, and works its
/// springs: the fork and the swingarm let out in the air, pressed and ringing after a landing, the rear squatting under
/// the throttle, both pumping as it revs at the gate, and each wheel following the ground under it. The frame rides on
/// the springs (Sprung); the wheels stay on the ground. In a crash Moto turns the bike on end over end (its pitch) and lays it over
/// (its lean, as far as Moto.Lying): MotoBike turns it about its middle then, in its own upright plane, and lays that
/// plane down toward the picture's near side, so the bike cartwheels, comes to lie flat on its side and is stood up
/// again as Moto takes the lean away.
/// </summary>
public static class MotoBike
{
	public const float Scale = 1.1f, Radius = 0.324f, Mid = 0.059f, Arm = 0.4964f, Droop = 0.06f, Most = 0.15f, Flat = 1.11f, Thick = 0.2f, Tall = 1.75f, Middle = 0.5f;
	public const float KickSeconds = 0.3f, KickedSeconds = 0.6f, BoardWide = 0.15f, Leans = 1f;
	const float Pi = 3.14159265f, Tau = 6.2831853f;
	public static Vector3 HubF => new Vector3( 0f, 0.321f, 0.76f );
	public static Vector3 HubR => new Vector3( 0f, 0.324f, -0.642f );
	public static Vector3 Pivot => new Vector3( 0f, 0.39f, -0.15f );
	public static Vector3 Rake => new Vector3( 0f, 0.866f, -0.5f );
	public static Vector3 Peg => new Vector3( 0.2f, 0.376f, -0.11f );
	public static Vector3 Grip => new Vector3( 0.33f, 1.18f, 0.24f );
	public static Vector3 Pipe => new Vector3( -0.1f, 0.72f, -0.8f );
	public static Vector3 Motor => new Vector3( 0f, 0.45f, 0.02f );
	public static Vector3 Board => new Vector3( 0f, 0.76f, -0.45f );

	public static Vector3 Xyz( Vector4 q ) => new Vector3( q.x, q.y, q.z );
	public static Vector4 About( Vector3 axis, float angle ) => new Vector4( axis * sin( angle * 0.5f ), cos( angle * 0.5f ) );
	public static Vector4 Mul( Vector4 a, Vector4 b ) => new Vector4( Xyz( b ) * a.w + Xyz( a ) * b.w + cross( Xyz( a ), Xyz( b ) ), a.w * b.w - dot( Xyz( a ), Xyz( b ) ) );
	public static Vector3 Turn( Vector4 q, Vector3 v ) { var t = cross( Xyz( q ), v ) * 2f; return v + t * q.w + cross( Xyz( q ), t ); }
	/// <summary>A point of the model turned nose up by an angle about the line across it.</summary>
	public static Vector3 Nod( float angle, Vector3 p ) => new Vector3( p.x, p.z * sin( angle ) + p.y * cos( angle ), p.z * cos( angle ) - p.y * sin( angle ) );

	public static Vector4 Bike( Moto moto, int test, int k, float now ) => test != 0 ? MotoShow.Bike( test, k, now ) : moto.Bike[k];
	public static Vector4 BikeGo( Moto moto, int test, int k, float now ) => test != 0 ? MotoShow.BikeGo( test, k, now ) : moto.BikeGo[k];
	public static Vector4 Ride( Moto moto, int test, int k, float now ) => test != 0 ? MotoShow.Ride( test, k, now ) : moto.Ride[k];
	public static Vector4 Rider( Moto moto, int test, int k, float now ) => test != 0 ? MotoShow.Rider( test, k, now ) : moto.Rider[k];
	public static Vector4 Lean( Moto moto, int test, int k, float now ) => test != 0 ? MotoShow.Lean( test, k, now ) : moto.Lean[k];
	public static Vector4 Kick( Moto moto, int test, int k, float now ) => test != 0 ? MotoShow.Kick( test, k, now ) : moto.Kick[k];
	public static float Scroll( Moto moto, int test ) => test != 0 ? 0f : moto.Scroll;
	/// <summary>It waits at the gate: the lights are not out yet.</summary>
	public static bool Gated( Moto moto, int test, int k ) => test != 0 ? MotoShow.Gated( test, k ) : !moto.Opened;

	public static int Doing( Vector4 ride ) => (int)floor( ride.x + 0.5f );
	/// <summary>Its rider is off it: thrown, running back or getting on.</summary>
	public static bool Fallen( int doing ) => doing == Moto.Tumbling || doing == Moto.Running || doing == Moto.Mounting;
	/// <summary>How far through its kick it is, 0..1 (below 0: it is not kicking).</summary>
	public static float Kicking( Vector4 lean, float now ) { float t = now - lean.w; return t >= 0f && t < KickSeconds ? t / KickSeconds : -1f; }
	/// <summary>Seconds since it was kicked (below 0 or beyond KickedSeconds: it does not reel).</summary>
	public static float Reeling( Vector4 kick, float now ) { float t = now - kick.z; return t >= 0f && t < KickedSeconds ? t : -1f; }
	/// <summary>The way a kick threw it: 1 toward the picture's near side, -1 toward the far.</summary>
	public static float Shoved( Moto moto, int test, int k, float now )
	{
		var kick = Kick( moto, test, k, now );
		int by = clamp( (int)floor( kick.w + 0.5f ), 0, Party.Max - 1 );
		return kick.w < -0.5f || Bike( moto, test, k, now ).z >= Bike( moto, test, by, now ).z ? 1f : -1f;
	}
	/// <summary>How hard it revs at the gate just now, 0..1.</summary>
	public static float Revs( Moto moto, int test, int k, float now )
	{
		if ( !Gated( moto, test, k ) ) return 0f;
		bool open = test != 0 ? MotoShow.Revving( test, k, now ) : moto.Gate[k].x > 0f;
		return open ? 0.45f + 0.55f * pow( max( sin( now * 7.5f + k * 1.7f ), 0f ), 2f ) : 0.3f * pow( max( sin( now * 3.1f + k * 1.7f ), 0f ), 6f );
	}
	/// <summary>Its back wheel spins on the spot: a throttle held open too long at the gate.</summary>
	public static bool Spinning( Moto moto, int test, int k, float now ) => test == 0 && now < moto.Spur[k].z;

	/// <summary>How far its nose is up, how far it leans toward the picture's near side (radians), how far it is lifted off where Moto has it (metres), and how far its bars are turned.</summary>
	public static Vector4 Stance( Moto moto, int test, int k, float now )
	{
		var bike = Bike( moto, test, k, now ); var ride = Ride( moto, test, k, now ); var lean = Lean( moto, test, k, now ); var kick = Kick( moto, test, k, now );
		int doing = Doing( ride );
		float spent = max( now - ride.y, 0f ), wobble = clamp( lean.y, 0f, 1f ), throttle = clamp( lean.z, 0f, 1f ), heat = clamp( ride.w, 0f, 1f );
		if ( Fallen( doing ) )
		{
			float over = clamp( Flat * lean.x, -1.52f, 1.52f );
			var turned = new Vector4( bike.w, over, 0f, 0f );
			var pose = Pose( turned ); var hub = new Vector3( 0f, Middle, Mid );
			float wheels = min( min( Turn( pose, new Vector3( 0f, 0f, HubF.z ) - hub ).y, Turn( pose, new Vector3( 0f, Radius, HubF.z + Radius ) - hub ).y ), min( Turn( pose, new Vector3( 0f, 0f, HubR.z ) - hub ).y, Turn( pose, new Vector3( 0f, Radius, HubR.z - Radius ) - hub ).y ) );
			float low = min( wheels, min( Turn( pose, new Vector3( 0f, 1.2f, 0.25f ) - hub ).y, Turn( pose, new Vector3( 0f, 0.95f, -1f ) - hub ).y ) );
			float sunk = max( -Turn( Tipped( turned ), new Vector3( 0f, Middle, 0f ) ).y - low, 0f ) + Thick * abs( sin( over ) );
			return new Vector4( bike.w, over, sunk * Scale, 0.5f * smoothstep( 0.4f, 1.3f, abs( over ) ) );
		}
		bool stalled = doing == Moto.Stalled;
		float reel = Reeling( kick, now ), lash = Kicking( lean, now ), rev = Revs( moto, test, k, now );
		float shove = reel >= 0f ? Shoved( moto, test, k, now ) * 0.3f * exp( -5f * reel ) * cos( 11f * reel ) : 0f;
		float swing = lash >= 0f ? -0.2f * kick.x * sin( Pi * lash ) : 0f;
		float shake = stalled ? 0f : (0.3f + 0.7f * max( throttle, rev )) * (1f + 1.5f * smoothstep( 0.75f, 1f, heat ));
		float weave = sin( now * 9f + k * 2.1f );
		float up = test == 0 && doing == Moto.Riding ? moto.Wheel[k].x : 0f, raised = ((Mid - HubR.z) * sin( up ) + Radius * (1f - cos( up ))) * Scale;
		float pitch = bike.w + wobble * 0.04f * sin( now * 23f + k ) + 0.004f * shake * sin( now * 71f + k );
		float roll = Leans * lean.x + wobble * 0.2f * weave + shove + swing + (stalled ? 0.05f : 0f);
		float steer = wobble * 0.3f * sin( now * 9f + k * 2.1f + 1.2f ) - 0.4f * Leans * lean.x + 0.5f * shove + (stalled ? 0.3f : 0f);
		return new Vector4( pitch, roll, raised + 0.005f * shake * abs( sin( now * 83f + k ) ), steer );
	}

	/// <summary>How high above the ground it turns about (metres of the model): its middle while it goes end over end, the ground otherwise.</summary>
	public static float Hinge( Moto moto, int test, int k, float now ) => Fallen( Doing( Ride( moto, test, k, now ) ) ) ? Middle : 0f;

	/// <summary>How far its springs are pressed (metres of the model; below 0: let out): the fork and the swingarm under the frame, and what the ground under the front and the rear wheel adds.</summary>
	public static Vector4 Travel( Moto moto, int test, int k, float now )
	{
		var bike = Bike( moto, test, k, now ); var ride = Ride( moto, test, k, now ); var lean = Lean( moto, test, k, now );
		int doing = Doing( ride );
		float spent = max( now - ride.y, 0f ), throttle = clamp( lean.z, 0f, 1f ), wobble = clamp( lean.y, 0f, 1f ), rev = Revs( moto, test, k, now );
		float front = -0.5f * Droop, rear = -0.5f * Droop;
		var bumps = MotoShow.Bumps( test, k, now );
		if ( doing == Moto.Flying ) { front = -Droop * smoothstep( 0f, 0.18f, spent ); rear = front; }
		else if ( doing == Moto.Stalled ) { front = 0.01f; rear = 0.03f; }
		else if ( doing == Moto.Riding )
		{
			float press = 0.13f * exp( -6f * spent ) * cos( 12f * spent );
			front = 0.85f * press - 0.012f * throttle + 0.03f * rev + 0.02f * wobble * sin( now * 19f + k );
			rear = press + 0.03f * throttle + 0.04f * rev;
			if ( test == 0 )
			{
				int first = moto.Near( bike.x ), lane = Moto.LaneOf( bike.z );
				float ahead = (HubF.z - Mid) * Scale, behind = (HubR.z - Mid) * Scale, rise = sin( bike.w ), run = cos( bike.w );
				bumps = new Vector2( Moto.Ground( bike.x + ahead * run, lane, first ) - bike.y - ahead * rise, Moto.Ground( bike.x + behind * run, lane, first ) - bike.y - behind * rise ) / Scale;
			}
		}
		bumps = new Vector2( clamp( bumps.x, -0.05f, 0.1f ), clamp( bumps.y, -0.05f, 0.1f ) );
		return new Vector4( clamp( front, -Droop, Most ), clamp( rear, -Droop, Most ), clamp( front + bumps.x, -Droop, Most ) - clamp( front, -Droop, Most ), clamp( rear + bumps.y, -Droop, Most ) - clamp( rear, -Droop, Most ) );
	}

	/// <summary>Where the frame is on its springs, in the model's own metres: how far its nose is up of the wheels' line, where the model's own point has gone (y, z), and how far the swingarm is turned up under it.</summary>
	public static Vector4 Sprung( Vector4 travel )
	{
		float up = asin( clamp( travel.y / Arm, -0.5f, 0.5f ) );
		var fore = HubF + Rake * travel.x; var aft = Pivot + Nod( -up, HubR - Pivot );
		float nod = atan( HubF.y - HubR.y, HubF.z - HubR.z ) - atan( fore.y - aft.y, fore.z - aft.z );
		var moved = HubF - Nod( nod, fore );
		return new Vector4( nod, moved.y, moved.z, up );
	}
	/// <summary>A point of the frame, where its springs have it.</summary>
	public static Vector3 Framed( Vector4 sprung, Vector3 p ) => Nod( sprung.x, p ) + new Vector3( 0f, sprung.y, sprung.z );

	/// <summary>The turn that leans the bike: nose along the course, tipped toward the picture's near side as its stance says.</summary>
	public static Vector4 Tipped( Vector4 stance ) => Mul( About( new Vector3( 0f, 1f, 0f ), 1.5707963f ), About( new Vector3( 0f, 0f, 1f ), stance.y ) );
	/// <summary>The turn that stands the bike: leant, and in its own upright plane its nose as far up as its stance says (so a bike that lies has turned over flat on the ground).</summary>
	public static Vector4 Pose( Vector4 stance ) => Mul( Tipped( stance ), About( new Vector3( 1f, 0f, 0f ), -stance.x ) );
	/// <summary>Where the ground under its middle is in the picture, metres.</summary>
	public static Vector3 Origin( Moto moto, int test, int k, float now, float lift ) { var bike = Bike( moto, test, k, now ); return new Vector3( bike.x - Scroll( moto, test ), Party.Level( Party.Moto ) + bike.y + lift, bike.z ); }
	/// <summary>Where a point of the model is in the picture: the bike turns about a point `hinge` up its own upright from the ground under its middle.</summary>
	public static Vector3 Out( Vector3 origin, Vector4 tipped, Vector4 pose, float hinge, Vector3 p ) => origin + Turn( tipped, new Vector3( 0f, hinge * Scale, 0f ) ) + Turn( pose, (p - new Vector3( 0f, hinge, Mid )) * Scale );

	/// <summary>Where a point of a seat's frame is in the picture: the exhaust's mouth (Pipe), the engine (Motor), anything of the model.</summary>
	public static Vector3 At( Moto moto, int test, int k, float now, Vector3 p )
	{
		var stance = Stance( moto, test, k, now );
		return Out( Origin( moto, test, k, now, stance.z ), Tipped( stance ), Pose( stance ), Hinge( moto, test, k, now ), Framed( Sprung( Travel( moto, test, k, now ) ), p ) );
	}
	/// <summary>The turn of a seat's frame: the bike's, nodding on its springs.</summary>
	public static Vector4 Sat( Moto moto, int test, int k, float now ) => Mul( Pose( Stance( moto, test, k, now ) ), About( new Vector3( 1f, 0f, 0f ), -Sprung( Travel( moto, test, k, now ) ).x ) );
	/// <summary>How hard its engine works, 0..1: its throttle, its revving at the gate; nothing while it is stalled or down.</summary>
	public static float Working( Moto moto, int test, int k, float now )
	{
		int doing = Doing( Ride( moto, test, k, now ) );
		return doing == Moto.Stalled || Fallen( doing ) ? 0f : max( 0.25f + 0.75f * clamp( Lean( moto, test, k, now ).z, 0f, 1f ), Revs( moto, test, k, now ) );
	}
}

/// <summary>
/// One part of a seat's dirt bike, one entity a part, put where Moto has the seat each frame: the frame (engine, tank,
/// seat, body panels), the handlebars (with the fork's upper legs, the number plate and a high mudguard), the fork's
/// lower legs, the swingarm, and the two wheels. MotoBike says how the bike stands and how its springs are pressed:
/// the frame rides on them, the lower legs slide along the fork's line and the swingarm turns about its pivot so that
/// the wheels stay on the ground, the front end turns with the bars, and the wheels turn with the bike's speed (in the
/// air too; the rear spins up under the throttle there and on the spot after a start with the throttle held too long, and both run down slowly once the bike is lying). The white
/// plastics are painted in the seat's colour, and the frame carries a number board on its side: a pale disc with the
/// seat's mark in black. When the storey breaks everything tumbles down after the floor. Exhaust, Engine and Rearward say where
/// a seat's smoke and heat belong.
/// </summary>
[Title( "Moto unit" ), Category( "Party" ), Icon( "two_wheeler" ), Order( 34 )]
public sealed class MotoUnit : GpuComponent
{
	public const int Frame = 0, Bars = 1, Fork = 2, Swing = 3, WheelF = 4, WheelR = 5;
	const float Gone = 2.4f;

	[Property] public int Seat { get; set; }
	[Property] public int Part { get; set; }
	/// <summary>For pictures: 1 the riding parade, 2 the falling parade, 3 the drill (MotoShow's ledgers).</summary>
	[Property] public int Test { get; set; }
	[Local] public float Spun;
	[Local] public float Rate;
	[Local] public float Loose;
	[Local] public Vector3 Paint;
	[Local] public Vector3 Origin;
	[Local] public Vector4 Pose;
	[Local] public float Grown;

	[Glsl( "sgQuatToSbox({0})" )] static Rotation ToSbox( Vector4 q ) => default;
	static Vector4 About( Vector3 axis, float angle ) => MotoBike.About( axis, angle );
	static Vector4 Mul( Vector4 a, Vector4 b ) => MotoBike.Mul( a, b );
	static Vector3 Turn( Vector4 q, Vector3 v ) => MotoBike.Turn( q, v );
	static Vector3 Across => new Vector3( 1f, 0f, 0f );

	/// <summary>Where the mouth of a seat's exhaust is in the picture, metres.</summary>
	public static Vector3 Exhaust( Moto moto, int test, int k, float now ) => MotoBike.At( moto, test, k, now, MotoBike.Pipe );
	/// <summary>Where a seat's engine is in the picture, metres.</summary>
	public static Vector3 Engine( Moto moto, int test, int k, float now ) => MotoBike.At( moto, test, k, now, MotoBike.Motor );
	/// <summary>The way a seat's exhaust blows: back along its bike (a unit vector).</summary>
	public static Vector3 Rearward( Moto moto, int test, int k, float now ) => Turn( MotoBike.Sat( moto, test, k, now ), new Vector3( 0f, 0.12f, -1f ) ).Normal;

	void Stow()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Moto) - 600f, 0f ) );
		WorldScale = new Vector3( 0.004f, 0.004f, 0.004f );
	}

	void Hide()
	{
		Stow();
		Loose = 0f; Rate = 0f;
	}

	/// <summary>The model's point `anchor` goes to `at`.</summary>
	void Set( Vector3 at, Vector4 pose, Vector3 anchor )
	{
		float size = MotoBike.Scale;
		var origin = at - Turn( pose, anchor * size );
		WorldPosition = Isl.ToSbox( origin );
		WorldRotation = ToSbox( pose );
		WorldScale = new Vector3( size, size, size );
		Origin = origin; Pose = pose; Grown = size;
	}

	/// <summary>How far it has dropped after the floor (metres); Loose counts the seconds.</summary>
	float Dropped( Party party, Vector2 at, float dt )
	{
		bool falling = Test == 0 && party.Floor == Party.Moto && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !falling ) Loose = 0f;
		else if ( party.Phase == Party.Fall || party.Since >= Party.Loosens( at ) ) Loose += dt;
		return 0.5f * FloorPiece.Gravity * Loose * Loose;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var moto = Scene.First<Moto>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Moto && party.Phase != Party.Results;
		bool coming = party.Floor == Party.Moto - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool live = Test != 0 ? here : (here || coming) && moto.IsValid() && moto.Set;
		int k = clamp( Seat, 0, Party.Max - 1 );
		if ( !live || k >= party.Players ) { Hide(); return; }
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		var go = MotoBike.BikeGo( moto, Test, k, now ); var ride = MotoBike.Ride( moto, Test, k, now ); var lean = MotoBike.Lean( moto, Test, k, now );
		var stance = MotoBike.Stance( moto, Test, k, now ); var travel = MotoBike.Travel( moto, Test, k, now ); var sprung = MotoBike.Sprung( travel );
		var ground = MotoBike.Origin( moto, Test, k, now, stance.z );
		float drop = Dropped( party, new Vector2( ground.x, ground.z ), dt ), hinge = MotoBike.Hinge( moto, Test, k, now );
		if ( Loose >= Gone ) { Stow(); return; }
		var tint = party.Tint[k];
		Paint = new Vector3( tint.x, tint.y, tint.z );
		var loose = About( normalize( new Vector3( cos( Seat * 2.4f ), 0.2f, sin( Seat * 2.4f ) ) ), Loose * (1.2f + 0.3f * (Seat % 5)) );
		var pose = Mul( loose, MotoBike.Pose( stance ) ); var tipped = Mul( loose, MotoBike.Tipped( stance ) );
		var origin = ground - new Vector3( 0f, drop, 0f );
		var frame = Mul( pose, About( Across, -sprung.x ) );
		if ( Part == Frame ) { Set( MotoBike.Out( origin, tipped, pose, hinge, MotoBike.Framed( sprung, Vector3.Zero ) ), frame, Vector3.Zero ); return; }
		if ( Part == Swing || Part == WheelR )
		{
			float up = asin( clamp( (travel.y + travel.w) / MotoBike.Arm, -0.5f, 0.5f ) );
			if ( Part == Swing ) { Set( MotoBike.Out( origin, tipped, pose, hinge, MotoBike.Framed( sprung, MotoBike.Pivot ) ), Mul( frame, About( Across, up ) ), MotoBike.Pivot ); return; }
			var hub = MotoBike.Pivot + MotoBike.Nod( -up, MotoBike.HubR - MotoBike.Pivot );
			Set( MotoBike.Out( origin, tipped, pose, hinge, MotoBike.Framed( sprung, hub ) ), Mul( frame, About( Across, Turned( go, ride, lean, dt, true, MotoBike.Spinning( moto, Test, k, now ) ) ) ), MotoBike.HubR );
			return;
		}
		var steered = Mul( frame, About( MotoBike.Rake, stance.w ) );
		var axle = MotoBike.Out( origin, tipped, pose, hinge, MotoBike.Framed( sprung, MotoBike.HubF + MotoBike.Rake * (travel.x + travel.z / MotoBike.Rake.y) ) );
		if ( Part == Bars ) Set( MotoBike.Out( origin, tipped, pose, hinge, MotoBike.Framed( sprung, MotoBike.HubF ) ), steered, MotoBike.HubF );
		else if ( Part == Fork ) Set( axle, steered, MotoBike.HubF );
		else Set( axle, Mul( steered, About( Across, Turned( go, ride, lean, dt, false, false ) ) ), MotoBike.HubF );
	}

	/// <summary>How far round a wheel has turned (radians): with the bike's speed, the rear faster under the throttle in the air, both running down once the bike is lying.</summary>
	float Turned( Vector4 go, Vector4 ride, Vector4 lean, float dt, bool driven, bool spins )
	{
		int doing = MotoBike.Doing( ride );
		bool down = MotoBike.Fallen( doing );
		float rolls = doing == Moto.Stalled ? 0f : go.x / (MotoBike.Radius * MotoBike.Scale);
		if ( driven && doing == Moto.Flying ) rolls *= 1f + 0.6f * clamp( lean.z, 0f, 1f );
		if ( driven && spins ) rolls = max( rolls, Moto.Open * 1.6f / (MotoBike.Radius * MotoBike.Scale) );
		Rate = down ? Rate * exp( -(driven ? 2.2f : 0.7f) * dt ) : mix( Rate, rolls, 1f - exp( -20f * dt ) );
		Spun += Rate * dt; Spun -= 6.2831853f * floor( Spun / 6.2831853f );
		return Spun;
	}

	static float Shape( int kind, Vector2 p )
	{
		if ( kind == 0 ) return max( abs( p.x ) * 0.866f - p.y * 0.5f, p.y ) - 0.5f;
		if ( kind == 1 ) return p.Length - 0.78f;
		if ( kind == 2 ) return (abs( p.x ) + abs( p.y )) * 0.7071f - 0.62f;
		return max( abs( p.x ), abs( p.y ) ) - 0.66f;
	}

	[Draw]
	Color Painted( in Surface s )
	{
		if ( Render.IsDepthPass ) return Color.White;
		float white = smoothstep( 0.72f, 0.9f, min( s.Albedo.x, min( s.Albedo.y, s.Albedo.z ) ) );
		var bright = Paint * (Paint * 0.4f + 0.6f);
		var albedo = mix( s.Albedo, bright, white );
		float lit = 0.22f * white;
		if ( Part == Frame )
		{
			var back = new Vector4( -Pose.x, -Pose.y, -Pose.z, Pose.w );
			var p = Turn( back, Isl.FromSbox( s.Position ) - Origin ) / max( Grown, 1e-4f );
			var n = Turn( back, Isl.DirFromSbox( s.Normal ) );
			var on = new Vector2( p.z - MotoBike.Board.z, p.y - MotoBike.Board.y ) / MotoBike.BoardWide;
			float side = smoothstep( 0.3f, 0.55f, abs( n.x ) ) * smoothstep( 0.05f, 0.08f, abs( p.x ) );
			float board = (1f - smoothstep( 0.94f, 1f, on.Length )) * side, rim = smoothstep( 0.8f, 0.86f, on.Length ) * board;
			float d = Shape( Seat % 4, on / 0.72f ), mark = (1f - smoothstep( -0.06f, 0.06f, d )) * board * (1f - rim);
			albedo = mix( albedo, new Vector3( 0.95f, 0.93f, 0.86f ), board );
			albedo = mix( albedo, new Vector3( 0.02f, 0.02f, 0.03f ), max( rim, mark ) );
			lit = mix( lit, 0.4f, board * (1f - max( rim, mark )) );
		}
		return Lighting.Standard( s with { Albedo = albedo, Emissive = albedo * lit } );
	}
}
