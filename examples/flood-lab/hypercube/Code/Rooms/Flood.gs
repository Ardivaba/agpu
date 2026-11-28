/// <summary>
/// The water's GPU block (Code/Rooms/flood_water.glsl), as GPU# sees it: every member is that file's GLSL function or
/// macro of the same name, reading or writing the same sg_state words the compute passes simulate in.
/// </summary>
[GlslBuiltins, Include( "Code/Rooms/flood_water.glsl" )]
public static class Fw
{
	public static int FW_H_POUR => 0;
	public static int FW_H_MAXS => 0;
	public static int FW_H_KE => 0;
	public static int FW_H_VOL => 0;
	public static int FW_H_LEVEL => 0;
	public static int FW_H_FOAM => 0;
	public static int FW_H_SPRAY => 0;
	public static float FW_HALF => 0;
	public static float FW_FLOOR => 0;
	public static bool fwReady() => false;
	public static int fwBodyCount() => 0;
	public static int fwBodyAt( int k ) => 0;
	public static float fwStat( int k ) => 0;
	public static float fwWorldSurface( Vector3 p ) => 0;
	public static Vector3 fwWorldVelocity( Vector3 p ) => default;
	public static Vector4 fwSample( Vector2 local ) => default;
	public static Vector4 fwSplatAt( Vector2 uv ) => default;
	public static float fwCaustic( Vector2 local ) => 0;
	public static Vector4 fwSplash( int k ) => default;
	public static int fwSplashCount() => 0;
	public static float fwTorrentRadius( float localZ ) => 0;
	public static float fwTorrentSpeed( float localZ ) => 0;
	public static void fwSleep() { }
	public static void fwReset() { }
	public static void fwControl( Vector3 centre, float pour, float drain, float clock, float gravity, float hatch, float stream ) { }
}

public enum FloodStage { Dry, Opening, Pouring, Full, Draining, Drained }

/// <summary>
/// Room 2, The Flood: walk in and the ceiling hatch opens on a torrent that fills the room to chest height in about ten
/// seconds. Balls and crates float, bob or sink, and splash as they drop in. When you head for the exit (or after a
/// while) the floor hatch opens and the water drains away. The water is a real simulation on the GPU, a 128 x 128
/// shallow water grid with 32k spray drops, run by the room's compute passes (Code/Rooms/fw_*.glsl) in one block of
/// GPU memory (Code/Rooms/flood_water.glsl). This component steers it and reads it in place:
///
///   OnShowTick       the pour and the drain (writes the block's controls)
///   OnPhysicsStep    buoyancy, drag and the torrent's weight on every body in the room, inside the GPU solver
///   [Draw] screen    the surface: refraction of the room behind, Fresnel reflection, deep water darker teal,
///                    foam, caustics on the floor, the torrent itself, the spray, and the view from under water
///   OnShowTick       the recorded torrent and underwater beds, the splashes by impact energy (from the GPU's ring)
///   OnAudio          the sloshing churn by the water's kinetic energy, and bubbling, sample by sample
///
/// The fluid, the physics bodies, the renderer and the audio all read the same sg_state words each frame: nothing is
/// read back to the CPU or copied between them.
/// </summary>
[Title( "The Flood" ), Category( "Hypercube" ), Icon( "water" )]
public sealed class Flood : RoomShow
{
	public const float Water = 0.016387f;                                        // water density (kg per cubic inch)
	static readonly Vector3 Sigma = new Vector3( 0.034f, 0.0105f, 0.0125f );   // absorption per inch: deep = dark teal
	static readonly Vector3 Murk = new Vector3( 0.004f, 0.026f, 0.024f );      // what the water scatters back

	[Property, Range( 10, 120 )] public float FillDepth { get; set; } = 50;      // chest height of a visitor
	[Property, Range( 2, 30 )] public float PourSeconds { get; set; } = 10;
	[Property, Range( 0, 120 )] public float HoldSeconds { get; set; } = 25;

	[State] public FloodStage Phase;
	[State] public float PhaseTime;
	[State] public float CeilingHatch, FloorHatch;           // 0..1, what the room's ceiling and floor hatches should do
	[State] public float Pour;                                // cubic inches per second through the ceiling hatch
	[State] bool Floated;                                     // EvA raised for this flood
	[State] int SplashSeen;                                   // splash events already played (the GPU ring's count)
	[Local] float BedAt;                                      // the next torrent / underwater bed segment (Time.Now)
	[Local] int BedK;
	[Local] float Under;                                      // this machine's camera is under the water (0..1, eased)

	public float Gravity => Room.G;
	public float Target => FillDepth * 4 * Half * Half;
	public float Volume => Fw.fwStat( Fw.FW_H_VOL );
	public float Level => Fw.fwStat( Fw.FW_H_LEVEL );

	protected override void OnWake()
	{
		Phase = FloodStage.Dry;
		PhaseTime = 0;
		Pour = 0;
		CeilingHatch = FloorHatch = 0;
		Floated = false;
		Fw.fwReset();                                         // the passes clear the block on their next tick
	}

	protected override void OnSleep()
	{
		Pour = 0;
		CeilingHatch = FloorHatch = 0;
		Fw.fwSleep();                                         // the passes stop: the room costs a dispatch per pass
	}

	protected override void OnShowTick()
	{
		float dt = Time.Delta;
		PhaseTime += dt;
		float peak = Target / PourSeconds * 1.12f;
		// heading for the exit drains the room (or it drains on its own after a while)
		bool leaving = false;
		Peril = 0;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Alive ) continue;
			if ( Room.Next >= 0 && v.Centre.Distance( Room.Door( Room.Next ) ) < 150 ) leaving = true;
			if ( !Floated && v.Swimming && Inside( v.Centre ) )
			{
				Floated = true;                                                                          // the first float
				Raise( EvA );
				Sfx.At( Sfx.SplashBig, (uint)EventCount[EvA], v.Centre, Sfx.Duck( Duck ) );
			}
			if ( Inside( v.Centre ) ) Peril = MathF.Max( Peril, v.Breath );                         // breath used under water
		}

		if ( Phase == FloodStage.Dry && Occupied && OccupiedFor > 1.2f ) Next( FloodStage.Opening );
		else if ( Phase == FloodStage.Opening && PhaseTime > 0.7f ) Next( FloodStage.Pouring );
		else if ( Phase == FloodStage.Pouring && Volume >= Target ) Next( FloodStage.Full );
		else if ( Phase == FloodStage.Full && (PhaseTime > HoldSeconds || leaving && PhaseTime > 4) ) Next( FloodStage.Draining );
		else if ( Phase == FloodStage.Draining && PhaseTime > 2 && Volume < Target * 0.004f ) Next( FloodStage.Drained );

		CeilingHatch = CeilingHatch.Approach( Phase == FloodStage.Opening || Phase == FloodStage.Pouring ? 1 : 0, dt * 1.5f );
		FloorHatch = FloorHatch.Approach( Phase == FloodStage.Draining ? 0.55f : 0, dt * 0.5f );
		float want = 0;
		if ( Phase == FloodStage.Pouring )
		{
			// the torrent bursts through, holds, and thins out over the last tenth
			float left = MathX.Clamp( (Target - Volume) / (Target * 0.1f), 0.12f, 1 );
			want = peak * MathX.SmoothStep( 0, 1.2f, PhaseTime ) * left;
		}
		Pour = Pour.LerpTo( want, 1 - MathF.Exp( -dt * (want > Pour ? 3 : 6) ) );
		if ( Pour < 50 ) Pour = want > 0 ? Pour : 0;
		// the shell opens the ceiling hatch (face 5) to pour and the floor hatch (face 4) to drain
		OpenHatch( 5, Phase == FloodStage.Opening || Phase == FloodStage.Pouring ? 1 : 0 );
		OpenHatch( 4, Phase == FloodStage.Draining ? 1 : 0 );
		float hatch = CeilingHatch;            // the pour waits for the doors (Opening: 0.7 s; they open in 0.4)
		float stream = MathF.Max( 40, Pour / (9216 * MathF.Max( hatch, 0.05f )) );
		Fw.fwControl( WorldPosition, Pour, FloorHatch, Time.Now, Gravity, hatch, stream );
		Sounds( peak );
	}

	/// <summary>
	/// The recorded sounds (SOUND.md 5.2): the torrent bed while it pours, crossfaded into the underwater bed as this
	/// machine's camera goes under, and the splashes the GPU wrote into its ring (fw_bodies), the 4 hardest new ones a
	/// tick, as loud as their impact. The churn of the water stays on the GPU (OnAudio): it follows the sim sample by sample.
	/// </summary>
	void Sounds( float peak )
	{
		var eye = Camera.Main.WorldPosition;
		bool under = Inside( eye ) && Fw.fwWorldSurface( eye ) > eye.z;
		Under = Under.LerpTo( under ? 1 : 0, 1 - MathF.Exp( -8 * Time.Delta ) );
		float pour = MathX.Clamp( Pour / peak, 0, 1 );
		float duck = Sfx.Duck( Duck );
		if ( pour > 0.01f || Under > 0.01f )
		{
			if ( BedAt < Time.Now - Sfx.SegPeriod ) BedAt = Time.Now;
			if ( Time.Now >= BedAt )
			{
				Sfx.Seg2D( Sfx.TorrentSeg, BedK, 0.9f * MathF.Sqrt( pour ) * duck * (1 - Under), 1 );
				Sfx.Seg2D( Sfx.UnderwaterSeg, BedK, Under * duck, 1 );
				BedK++;
				BedAt += Sfx.SegPeriod;
			}
		}
		// splashes: new entries of the GPU's ring of 8, the hardest 4
		int count = Fw.fwSplashCount();
		if ( count < SplashSeen ) SplashSeen = 0;                 // the block was reset (the room woke)
		int fresh = Math.Min( count - SplashSeen, 8 );
		int played = 0, used = 0;
		for ( int pick = 0; pick < 4 && played < fresh; pick++ )
		{
			int best = -1;
			float loudest = 0;
			for ( int k = 0; k < 8; k++ )
			{
				if ( k >= fresh ) break;
				float e = Fw.fwSplash( k ).y;
				if ( e > loudest && e >= 0.08f && ((used >> k) & 1) == 0 ) { loudest = e; best = k; }   // bobbing floaters stay quiet
			}
			if ( best < 0 ) break;
			var sp = Fw.fwSplash( best );
			var at = new Vector3( sp.z, sp.w, WorldPosition.z - Half + Level );
			Sfx.At( loudest > 0.6f ? Sfx.SplashBig : Sfx.Splash, (uint)(count - best), at, MathF.Sqrt( loudest ) * duck );
			used |= 1 << best;
			played++;
		}
		SplashSeen = count;
	}

	void Next( FloodStage s ) { Phase = s; PhaseTime = 0; }

	// ------------------------------------------------------------------------------------------------ buoyancy
	/// <summary>
	/// Inside the GPU physics solver, every substep: each body in the room floats by the volume it has under the
	/// water's surface (read from the simulation in place), is dragged towards the water's own flow, and is beaten down
	/// by the torrent where it falls. Light bodies float and bob, heavy ones sink slowly.
	/// </summary>
	protected override void OnPhysicsStep()
	{
		if ( !Awake || !Fw.fwReady() ) return;
		float h = PhysicsStep.Delta;
		// only the room's members: fw_bodies lists them every tick (one GPU thread per body slot, a box test against the
		// room), before the physics step, so this thread never walks the whole body range
		int members = Fw.fwBodyCount();
		for ( int k = 0; k < 256; k++ )
		{
			if ( k >= members ) break;
			int i = Fw.fwBodyAt( k );
			if ( i >= PhysicsStep.BodyCount ) continue;
			var body = PhysicsStep.Body( i );
			if ( !body.IsDynamic || body.Mass <= 0 ) continue;
			var q = body.Position;
			var l = q - WorldPosition;
			if ( MathF.Abs( l.x ) > Half || MathF.Abs( l.y ) > Half || MathF.Abs( l.z ) > Half + 24 ) continue;
			float m = body.Mass;
			var v = body.Velocity;
			float r, ext, vol;
			if ( body.Rigidbody.IsBox )
			{
				var e = body.Rigidbody.HalfExtents;
				var up = body.Rigidbody.Rotation.Inverse * Vector3.Up;
				ext = MathF.Abs( up.x ) * e.x + MathF.Abs( up.y ) * e.y + MathF.Abs( up.z ) * e.z;
				vol = 8 * e.x * e.y * e.z;
				r = MathF.Max( MathF.Max( e.x, e.y ), e.z );
			}
			else
			{
				r = body.Radius;
				ext = r;
				vol = 4.18879f * r * r * r;
			}
			var force = Vector3.Zero;
			float s = Fw.fwWorldSurface( q );
			float sub = MathX.Clamp( (s - (q.z - ext)) / (2 * ext), 0, 1 );
			if ( s > WorldPosition.z - Half + 0.3f && sub > 0 )
			{
				// submerged volume: a sphere's cap exactly, a box by its height under the surface
				if ( body.Rigidbody.IsBox ) force += Vector3.Up * Righting( body, h );
				else force += Vector3.Up * Water * 3.14159f * (sub * 2 * r) * (sub * 2 * r) * (3 * r - sub * 2 * r) / 3 * Gravity;
				var flow = Fw.fwWorldVelocity( q );
				var rel = v - flow;
				force -= rel * m * sub * (1.2f + 0.006f * rel.Length);
				force -= Vector3.Up * rel.z * m * sub * 1.5f;              // heave damping: the bob settles
				body.AngularVelocity = body.AngularVelocity * MathF.Exp( -2.5f * sub * h );
			}
			// the torrent: a column of water falling on whatever is under the hatch
			float rt = Fw.fwTorrentRadius( l.z );
			if ( rt > 0 && l.z > s - WorldPosition.z && l.WithZ( 0 ).Length < rt + r )
			{
				float hit = MathX.Clamp( (rt + r - l.WithZ( 0 ).Length) / r, 0, 1 );
				var push = l.WithZ( 0 ).Normal * 900 - Vector3.Up * Fw.fwTorrentSpeed( l.z ) * 4;
				force += push * m * hit;
			}
			body.AddForce( force );
		}
	}

	/// <summary>
	/// A box's buoyancy, octant by octant: each eighth of the box floats by how deep it is under the surface above it,
	/// so a crate rolls level on the waves and a tipped one rights itself (the torque turns its angular velocity through
	/// its inertia). Returns the total upward force.
	/// </summary>
	float Righting( StepBody body, float h )
	{
		var e = body.Rigidbody.HalfExtents;
		var rot = body.Rigidbody.Rotation;
		var q = body.Position;
		float m = body.Mass, eighth = Water * e.x * e.y * e.z * Gravity;    // (8 e.x e.y e.z) / 8 of water's weight
		var up = rot.Inverse * Vector3.Up;
		float ext = (MathF.Abs( up.x ) * e.x + MathF.Abs( up.y ) * e.y + MathF.Abs( up.z ) * e.z) / 2;
		float lift = 0;
		var torque = Vector3.Zero;
		for ( int k = 0; k < 8; k++ )
		{
			var corner = new Vector3( (k & 1) == 0 ? -0.5f : 0.5f, (k & 2) == 0 ? -0.5f : 0.5f, (k & 4) == 0 ? -0.5f : 0.5f );
			var arm = rot * (corner * e * 2) * 0.5f;
			var at = q + arm;
			float under = MathX.Clamp( (Fw.fwWorldSurface( at ) - (at.z - ext)) / (2 * ext), 0, 1 );
			lift += eighth * under;
			torque += arm.Cross( Vector3.Up * eighth * under );
		}
		// inertia of a box about its centre, in its own axes (kg in²)
		var inertia = new Vector3( e.y * e.y + e.z * e.z, e.x * e.x + e.z * e.z, e.x * e.x + e.y * e.y ) * (m / 3);
		var spin = rot.Inverse * torque;
		body.AngularVelocity = body.AngularVelocity + rot * new Vector3( spin.x / inertia.x, spin.y / inertia.y, spin.z / inertia.z ) * h;
		return lift;
	}

	/// <summary>
	/// The water a body at p of the given height is standing in, for a player controller: (buoyant acceleration up,
	/// in/s², depth of the surface above the feet). The Prisoner can read it with GetComponent / Scene.First&lt;Flood&gt;().
	/// </summary>
	public Vector2 BuoyancyFor( Vector3 feet, float height )
	{
		float s = Fw.fwWorldSurface( feet );
		float depth = s - feet.z;
		if ( depth <= 0 ) return Vector2.Zero;
		float sub = MathX.Clamp( depth / height, 0, 1 );
		// a person is about as dense as water: full immersion floats, the chest-high water carries some of the weight
		return new Vector2( Gravity * sub * 1.05f, depth );
	}

	/// <summary>The surface height (world z) above or below p, or a large negative number outside the water.</summary>
	public float SurfaceAt( Vector3 p ) => Fw.fwWorldSurface( p );
	public Vector3 FlowAt( Vector3 p ) => Fw.fwWorldVelocity( p );

	// ------------------------------------------------------------------------------------------------ rendering
	static float H21( Vector2 c ) => Random.Float( Random.Hash( (uint)(int)c.x * 73856093U, (uint)(int)c.y * 19349663U ) );

	static float Noise( Vector2 p )
	{
		var i = new Vector2( MathF.Floor( p.x ), MathF.Floor( p.y ) );
		var f = p - i;
		var u = f * f * (new Vector2( 3, 3 ) - f * 2);
		float a = H21( i ), b = H21( i + new Vector2( 1, 0 ) ), c = H21( i + new Vector2( 0, 1 ) ), d = H21( i + new Vector2( 1, 1 ) );
		return MathX.Lerp( MathX.Lerp( a, b, u.x ), MathX.Lerp( c, d, u.x ), u.y );
	}

	/// <summary>The small ripples the grid is too coarse for: two layers drifting with the flow, stronger where it runs.</summary>
	static Vector2 Ripple( Vector2 p, Vector2 flow, float t, float strength )
	{
		var a = p / 9 + flow * 0.004f + new Vector2( t * 0.31f, t * 0.17f );
		var b = p / 4.3f - flow * 0.002f + new Vector2( -t * 0.23f, t * 0.41f );
		float e = 0.05f;
		float n0 = Noise( a ) + 0.5f * Noise( b );
		float nx = Noise( a + new Vector2( e, 0 ) ) + 0.5f * Noise( b + new Vector2( e * 2.1f, 0 ) );
		float ny = Noise( a + new Vector2( 0, e ) ) + 0.5f * Noise( b + new Vector2( 0, e * 2.1f ) );
		return new Vector2( nx - n0, ny - n0 ) / e * strength;
	}

	/// <summary>Where a ray from o (room-local) leaves the room's inner box.</summary>
	static float BoxExit( Vector3 o, Vector3 d )
	{
		var inv = new Vector3( 1 / (MathF.Abs( d.x ) > 1e-5f ? d.x : 1e-5f), 1 / (MathF.Abs( d.y ) > 1e-5f ? d.y : 1e-5f), 1 / (MathF.Abs( d.z ) > 1e-5f ? d.z : 1e-5f) );
		var t1 = (Vector3.One * Half - o) * inv;
		var t0 = (Vector3.One * -Half - o) * inv;
		return MathF.Min( MathF.Min( MathF.Max( t0.x, t1.x ), MathF.Max( t0.y, t1.y ) ), MathF.Max( t0.z, t1.z ) );
	}

	/// <summary>What the room looks like along a ray from the surface: the screen where the hit is on it, else its glow.</summary>
	Vector3 RoomSeen( Vector3 local, Vector3 dir, Vector2 fallback, float far )
	{
		float t = MathF.Min( BoxExit( local, dir ), far );
		var at = WorldPosition + local + dir * t;
		var uv = Render.WorldToScreen( at );
		var dim = Room.Tint.Rgb * 0.06f;
		bool on = uv.x > 0.002f && uv.x < 0.998f && uv.y > 0.002f && uv.y < 0.998f && (at - Render.CameraPosition).Dot( Camera.Main.WorldRotation.Forward ) > 1;
		if ( !on ) return Scene.Color.Sample( fallback ).Rgb * 0.5f + dim;
		float edge = MathX.SmoothStep( 0, 0.08f, MathF.Min( MathF.Min( uv.x, 1 - uv.x ), MathF.Min( uv.y, 1 - uv.y ) ) );
		return Vector3.Lerp( Scene.Color.Sample( fallback ).Rgb * 0.5f + dim, Scene.Color.Sample( uv ).Rgb, edge );
	}

	/// <summary>
	/// Light focused by the waves onto what lies below the surface: the simulation's own focusing (fw_post: where its
	/// slopes bunch the light up) shapes a finer net of caustic lines, which fades with depth and with foam above.
	/// </summary>
	static float Caustics( Vector3 local, float below, float t )
	{
		if ( below <= 0.5f ) return 1;
		// the sim's focusing, blurred over a few columns (its cells would show as squares)
		var q = local.WithZ( 0 ).xy;
		float sim = (Fw.fwCaustic( q + new Vector2( 3, 1 ) ) + Fw.fwCaustic( q - new Vector2( 3, 1 ) ) + Fw.fwCaustic( q + new Vector2( -1, 3 ) ) + Fw.fwCaustic( q - new Vector2( -1, 3 ) )) / 4;
		sim = MathX.Clamp( sim, 0.6f, 1.7f );
		// a tileable caustic net (after Dave Hoskins): a few warped sine sheets whose crossings are bright
		var p = new Vector2( Glsl.mod( local.x / 70, 1 ), Glsl.mod( local.y / 70, 1 ) ) * MathF.Tau - new Vector2( 250, 250 );
		var i = p;
		float c = 1;
		for ( int n = 0; n < 4; n++ )
		{
			float tt = t * 0.45f * (1 - 3.5f / (n + 1));
			i = p + new Vector2( MathF.Cos( tt - i.x ) + MathF.Sin( tt + i.y ), MathF.Sin( tt - i.y ) + MathF.Cos( tt + i.x ) );
			c += 1 / new Vector2( p.x / (MathF.Sin( i.x + tt ) / 0.005f), p.y / (MathF.Cos( i.y + tt ) / 0.005f) ).Length;
		}
		c = 1.17f - MathF.Pow( c / 4, 1.4f );
		float net = MathF.Pow( MathF.Abs( c ), 8 );
		float fade = MathX.SmoothStep( 0.5f, 6, below ) * MathF.Exp( -below / 90 );
		return 0.75f + fade * net * 1.5f * sim;
	}

	/// <summary>The room's light (a point at its centre, Cube.Glow) as the water's highlight.</summary>
	Vector3 LightColor => Room.Tint.Rgb * 2;

	[Draw( After = Stage.Lighting )]
	Color DrawWater( in ScreenPixel px )
	{
		if ( !Awake || !Fw.fwReady() ) return px.Color;
		var eye = Render.CameraPosition;
		var o = eye - WorldPosition;
		var dir = (px.WorldPosition - eye).Normal;
		float far = px.Depth;
		float maxS = Fw.fwStat( Fw.FW_H_MAXS );
		bool torrent = Fw.fwStat( Fw.FW_H_POUR ) > 0;
		if ( maxS < 0.2f && !torrent ) return px.Color;
		if ( MathF.Abs( o.x ) > Half + 400 || MathF.Abs( o.y ) > Half + 400 || MathF.Abs( o.z ) > Half + 400 ) return px.Color;

		// the slab the water can be in: the room's floor up to its highest wave
		float top = -Half + maxS + 0.5f;
		float t0 = 0, t1 = far;
		{
			var inv = new Vector3( 1 / (MathF.Abs( dir.x ) > 1e-6f ? dir.x : 1e-6f), 1 / (MathF.Abs( dir.y ) > 1e-6f ? dir.y : 1e-6f), 1 / (MathF.Abs( dir.z ) > 1e-6f ? dir.z : 1e-6f) );
			var a = (new Vector3( -Half, -Half, -Half ) - o) * inv;
			var b = (new Vector3( Half, Half, top ) - o) * inv;
			var tn = Vector3.Min( a, b );
			var tf = Vector3.Max( a, b );
			t0 = MathF.Max( MathF.Max( MathF.Max( tn.x, tn.y ), tn.z ), 0 );
			t1 = MathF.Min( MathF.Min( MathF.Min( tf.x, tf.y ), tf.z ), far );
		}
		bool camIn = MathF.Abs( o.x ) < Half && MathF.Abs( o.y ) < Half;
		var camW = camIn ? Fw.fwSample( o.WithZ( 0 ).xy ) : Vector4.Zero;
		bool under = camIn && camW.x > 0.05f && o.z < -Half + camW.x;

		// march to the surface: a heightfield bounded by its slope, refined by bisection
		float hit = -1;
		if ( t1 > t0 )
		{
			float t = t0, prevT = t0;
			float side = under ? -1 : 1;
			for ( int k = 0; k < 72 && t < t1; k++ )
			{
				var p = o + dir * t;
				var w = Fw.fwSample( p.WithZ( 0 ).xy );
				float f = (p.z - (-Half + w.x)) * side;
				if ( f < 0 && w.x > 0.05f )
				{
					float lo = prevT, hi = t;
					for ( int j = 0; j < 6; j++ )
					{
						float mid = (lo + hi) / 2;
						var pm = o + dir * mid;
						float fm = (pm.z - (-Half + Fw.fwSample( pm.WithZ( 0 ).xy ).x)) * side;
						if ( fm < 0 ) hi = mid; else lo = mid;
					}
					hit = hi;
					break;
				}
				prevT = t;
				t += MathF.Max( MathF.Abs( f ) / (MathF.Abs( dir.z ) + 0.6f * dir.WithZ( 0 ).Length) * 0.8f, 0.6f );
			}
		}

		var col = px.Color.Rgb;
		float now = Time.Now;
		if ( hit > 0 )
		{
			var p = o + dir * hit;
			var w = Fw.fwSample( p.WithZ( 0 ).xy );
			var flow = Fw.fwWorldVelocity( WorldPosition + p );
			float speed = flow.Length;
			var rip = Ripple( p.WithZ( 0 ).xy, flow.WithZ( 0 ).xy, now, 0.07f + 0.22f * MathX.SmoothStep( 20, 200, speed ) + 0.25f * MathF.Min( w.w, 1 ) );
			var n = new Vector3( -w.y - rip.x, -w.z - rip.y, 1 ).Normal;
			// seen from outside through an open hatch, the water stands in the doorway as a wall (the sim's walls are
			// closed): its face there is vertical
			if ( hit <= t0 + 0.01f && (MathF.Abs( o.x ) > Half || MathF.Abs( o.y ) > Half) )
				n = MathF.Abs( p.x ) > MathF.Abs( p.y ) ? new Vector3( MathF.Sign( p.x ), 0, 0 ) : new Vector3( 0, MathF.Sign( p.y ), 0 );
			float depthHere = w.x;
			if ( !under )
			{
				float cosI = MathF.Max( -dir.Dot( n ), 0 );
				float fres = 0.02f + 0.98f * MathF.Pow( 1 - cosI, 5 );
				// refraction: the room behind, through the water, bent at the surface
				var r = Glsl.refract( dir, n, 1 / 1.33f );
				float through = MathF.Max( far - hit, 0 );
				var behind = WorldPosition + p + r * through;
				var uv = Render.WorldToScreen( behind );
				if ( uv.x < 0 || uv.x > 1 || uv.y < 0 || uv.y > 1 ) uv = px.Uv;
				var seen = Scene.Color.Sample( uv ).Rgb;
				var bl = behind - WorldPosition;
				float below = MathF.Max( -Half + Fw.fwSample( bl.WithZ( 0 ).xy ).x - bl.z, 0 );
				seen *= Caustics( bl, below, now );
				float path = through + below;
				var keep = new Vector3( MathF.Exp( -Sigma.x * path ), MathF.Exp( -Sigma.y * path ), MathF.Exp( -Sigma.z * path ) );
				var murk = Murk * LightColor * (Vector3.One - keep) * 1.4f;
				var refracted = seen * keep + murk;
				// reflection: the room, from the screen where it can be found
				var rr = Vector3.Reflect( dir, n );
				var refl = RoomSeen( p + n * 0.5f, rr, px.Uv, 2000 );
				var toLight = (-p).Normal;
				var half = (toLight - dir).Normal;
				float spec = MathF.Pow( MathF.Max( n.Dot( half ), 0 ), 260 ) * 6 + MathF.Pow( MathF.Max( n.Dot( half ), 0 ), 30 ) * 0.15f;
				col = Vector3.Lerp( refracted, refl, fres ) + LightColor * spec * (1 - MathF.Min( w.w, 1 ));
				// foam: streaks of white where the sim made it, broken up into cells and bubbles
				float cells = Noise( p.WithZ( 0 ).xy / 5 + flow.WithZ( 0 ).xy * 0.01f ) * 0.6f + Noise( p.WithZ( 0 ).xy / 1.7f - new Vector2( now * 0.3f, 0 ) ) * 0.4f;
				float foam = MathX.SmoothStep( 0.45f, 1.3f, w.w * (0.45f + 1.1f * cells) );
				var foamLit = new Vector3( 0.62f, 0.75f, 0.72f ) * (0.35f + 0.25f * LightColor.Length) * (0.7f + 0.3f * cells);
				col = Vector3.Lerp( col, foamLit, foam * 0.92f );
			}
			else
			{
				// from below: the world above through Snell's window, mirrored water outside it, all through the murk
				var nn = -n;
				var r = Glsl.refract( dir, nn, 1.33f );
				var keep = new Vector3( MathF.Exp( -Sigma.x * hit ), MathF.Exp( -Sigma.y * hit ), MathF.Exp( -Sigma.z * hit ) );
				Vector3 above;
				if ( r.LengthSquared < 1e-4f ) above = Murk * LightColor * 2;
				else above = RoomSeen( p - nn * 0.5f, r, px.Uv, 2000 ) * 0.9f + LightColor * 0.05f;
				col = above * keep + Murk * LightColor * (Vector3.One - keep) * 1.4f;
				col = Vector3.Lerp( col, new Vector3( 0.4f, 0.5f, 0.48f ), MathX.SmoothStep( 0.2f, 0.9f, w.w ) * 0.5f );
			}
		}
		else if ( under )
		{
			// all under water: the room through the murk, with the surface's caustics on whatever we look at
			var wp = px.WorldPosition - WorldPosition;
			float below = MathF.Max( -Half + Fw.fwSample( wp.WithZ( 0 ).xy ).x - wp.z, 0 );
			float dist = MathF.Min( far, 3000 );
			var keep = new Vector3( MathF.Exp( -Sigma.x * dist ), MathF.Exp( -Sigma.y * dist ), MathF.Exp( -Sigma.z * dist ) );
			col = col * Caustics( wp, below, now ) * keep + Murk * LightColor * (Vector3.One - keep) * 1.4f;
		}

		// the torrent: a necking column from the ceiling hatch to the water, white with air and streaming down
		float front = hit > 0 ? hit : far;
		if ( torrent )
		{
			float limit = hit > 0 ? hit : far;
			var dxy = dir.WithZ( 0 );
			float a = dxy.Dot( dxy );
			if ( a > 1e-6f )
			{
				float tc = -o.WithZ( 0 ).Dot( dxy ) / a;                // closest approach to the axis
				var pc = o + dir * tc;
				float dist = pc.WithZ( 0 ).Length;
				float rr = Fw.fwTorrentRadius( pc.z );
				float tt = -1;
				for ( int k = 0; k < 4; k++ )
				{
					if ( rr <= 0 || dist >= rr ) break;
					tt = tc - MathF.Sqrt( (rr * rr - dist * dist) / a );
					rr = Fw.fwTorrentRadius( (o + dir * tt).z ) * (0.94f + 0.06f * Noise( new Vector2( 0, (o + dir * tt).z / 30 + now * 6 ) ));
				}
				var pt = o + dir * tt;
				float foot = -Half + Fw.fwSample( Vector2.Zero ).x;
				if ( tt > 0 && tt < limit && pt.z < Half + 14 && pt.z > foot - 4 )
				{
					float ang = MathF.Atan2( pt.y, pt.x );
					float vz = Fw.fwTorrentSpeed( pt.z );
					float flowZ = pt.z + now * vz * 0.5f;
					float streak = Noise( new Vector2( ang * 9, flowZ / 70 ) ) * 0.6f + Noise( new Vector2( ang * 23, flowZ / 25 ) ) * 0.4f;
					float edge = MathF.Abs( pt.WithZ( 0 ).Normal.Dot( dxy.Normal ) );
					var n = pt.WithZ( 0 ).Normal;
					var lit = new Vector3( 0.6f, 0.72f, 0.7f ) * (0.25f + 0.35f * MathF.Max( n.Dot( (-pt).Normal ), 0 ) + 0.2f * LightColor.Length * 0.5f);
					var glass = Scene.Color.Sample( px.Uv + new Vector2( streak - 0.5f, 0 ) * 0.03f ).Rgb * new Vector3( 0.5f, 0.75f, 0.72f );
					float white = MathX.SmoothStep( 0.25f, 0.85f, streak * 0.7f + 0.45f * (1 - (pt.z - foot) / (Half * 2)) + 0.2f );
					var tc2 = Vector3.Lerp( glass, lit * (0.8f + 0.5f * streak), white );
					float alpha = MathX.Clamp( 0.55f + 0.45f * edge, 0, 1 ) * MathX.SmoothStep( foot - 4, foot + 6, pt.z );
					col = Vector3.Lerp( col, tc2, alpha );
					front = tt;
				}
			}
		}
		// mist: the torrent's foot throws up a cloud of fine spray, thickest round the column where it lands
		if ( torrent )
		{
			float footZ = -Half + Fw.fwSample( Vector2.Zero ).x;
			var foot = new Vector3( 0, 0, footZ + 20 );
			float along = MathX.Clamp( (foot - o).Dot( dir ), 0, front );
			float miss = (o + dir * along - foot).Length;
			float pour = MathX.Clamp( Fw.fwStat( Fw.FW_H_POUR ) / 600000, 0, 1 );
			float haze = pour * 0.35f * MathF.Exp( -miss * miss / 3600 ) * (0.7f + 0.3f * Noise( new Vector2( miss / 12 - now * 2, along / 30 ) ));
			col = Vector3.Lerp( col, new Vector3( 0.7f, 0.82f, 0.85f ) * (0.3f + 0.25f * LightColor.Length), haze );
		}
		// spray: the drops fw_splat drew for this frame, in front of whatever is nearest so far
		var sp = Fw.fwSplatAt( px.Uv );
		if ( sp.x < front )
		{
			float l = Fw.fwSplatAt( px.Uv - new Vector2( sp.z, 0 ) ).x, r = Fw.fwSplatAt( px.Uv + new Vector2( sp.z, 0 ) ).x;
			float d = Fw.fwSplatAt( px.Uv - new Vector2( 0, sp.w ) ).x, u = Fw.fwSplatAt( px.Uv + new Vector2( 0, sp.w ) ).x;
			// soft drops: brighter where several overlap or at an edge (the rim catches the light), a little of the room
			// bent through them, never darker than what is behind
			float rim = MathX.Clamp( (MathF.Min( l, 1e4f ) + MathF.Min( r, 1e4f ) + MathF.Min( d, 1e4f ) + MathF.Min( u, 1e4f ) - 4 * sp.x) / 8, 0, 1 );
			var bent = Scene.Color.Sample( px.Uv + new Vector2( MathF.Min( l, 1e4f ) - MathF.Min( r, 1e4f ), MathF.Min( d, 1e4f ) - MathF.Min( u, 1e4f ) ) * 0.00005f ).Rgb;
			var lit = new Vector3( 0.75f, 0.88f, 0.9f ) * (0.35f + 0.25f * LightColor.Length) * (0.8f + 0.5f * rim);
			var drop = Vector3.Max( bent * 0.6f + lit * 0.7f, col );
			float cover = (1 - MathF.Exp( -0.45f * sp.y )) * 0.85f;
			col = Vector3.Lerp( col, drop, cover );
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}

	// ------------------------------------------------------------------------------------------------ sound
	static float Smooth( uint frame, float rate, uint salt )
	{
		// value noise at `rate` changes a second: white noise smoothed with no state, so it sounds like water, not hiss
		float x = frame * rate / 48000;
		float i = MathF.Floor( x ), f = x - i;
		float a = Random.Float( Random.Hash( (uint)(int)i, salt ) ) * 2 - 1;
		float b = Random.Float( Random.Hash( (uint)(int)i + 1, salt ) ) * 2 - 1;
		return MathX.Lerp( a, b, f * f * (3 - 2 * f) );
	}

	protected override Vector2 OnAudio( float t )
	{
		if ( !Awake || !Fw.fwReady() ) return Vector2.Zero;
		uint fr = Audio.Frame;
		var floor = WorldPosition - Vector3.Up * (Half - Fw.fwStat( Fw.FW_H_LEVEL ));
		var sound = Vector2.Zero;

		// what stays on the GPU (SOUND.md 5.2): the churn, which follows the water's kinetic energy sample by sample, a bed
		// under the recorded torrent and splashes (Sounds). The bubbling stays until the recorded Bubbles arrive.
		// sloshing: a low churn that follows the water's kinetic energy
		float ke = Fw.fwStat( Fw.FW_H_KE );
		float slosh = MathX.Clamp( MathF.Sqrt( ke ) / 9000, 0, 1 );
		float churn = Smooth( fr, 160, 4 ) * 0.7f + Smooth( fr, 520, 5 ) * 0.3f;
		sound += Audio.At( floor, churn * slosh * 0.3f * (1 - 0.5f * Duck), 1600 );

		// bubbling: little rising blips, more of them the more foam there is
		float foam = MathX.Clamp( Fw.fwStat( Fw.FW_H_FOAM ) / 900, 0, 1 );
		for ( int layer = 0; layer < 3; layer++ )
		{
			float slot = 0.013f + 0.007f * layer;
			float bucket = MathF.Floor( t / slot );
			uint seed = Random.Hash( (uint)(int)bucket, (uint)(layer + 11) );
			if ( Random.Float( seed ) > foam * 0.7f ) continue;
			float age = t - bucket * slot;
			float f0 = Random.Float( seed + 1, 500, 2400 );
			float phase = f0 * (age + age * age * 9);
			sound += Vector2.One * MathF.Sin( MathF.Tau * phase ) * MathF.Exp( -age * 160 ) * 0.07f;
		}

		return sound;
	}
}
