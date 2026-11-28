/// <summary>
/// A block of The Infinite (room 6): a wall, a roof or a door frame of its impossible corridor and doors, panelled like
/// the room. A block with a View shows that view camera on its Front face (Render.ShowView): a portal, set up every
/// frame by the Infinite show. The blocks are meshes, so they appear inside the other portals' views too. Views go one
/// level deep, so inside a view a corridor portal traces the corridor on analytically (it is a box that repeats every
/// CorridorL), fading into fog with distance; a door portal there is fog. Style 3 is the window pane: it looks into The
/// Fractal, as if that room stood right behind the wall, by marching the Fractal's own field (Fractal.Vista).
/// The puzzle (PUZZLES.md 6): the twin door's blocks Drift along y with Infinite.TwinY; Style 4 is the glass rail along
/// the chasm, Style 5 the line of light on the ceiling that marks the twin's track; the door frame glows when the twin
/// hangs over the far ledge, once the hint ladder has asked for it (Infinite.Nudge).
/// </summary>
[Title( "Infinite Block" ), Category( "Hypercube" ), Icon( "crop_square" )]
public sealed class InfiniteBlock : GpuComponent
{
	/// <summary>The room this block stands in (its Wake lights the panels and opens the portal).</summary>
	[Property] public Room Room { get; set; }
	/// <summary>The view camera its Front face shows; -1 for a plain block.</summary>
	[Property, Range( -1, 7 )] public int View { get; set; } = -1;
	/// <summary>The outward normal (world) of the face that is a portal.</summary>
	[Property] public Vector3 Front { get; set; } = Vector3.Forward;
	/// <summary>0 a wall, 1 the corridor's roof (lamps along its underside), 2 a door frame (lit edges), 3 the window pane (its Front face looks into The Fractal), 4 the glass rail, 5 the twin's track on the ceiling.</summary>
	[Property, Range( 0, 5 )] public int Style { get; set; }
	/// <summary>The block belongs to the twin door: it rides along y with Infinite.TwinY (its scene place is at Infinite.HighY).</summary>
	[Property] public bool Drift { get; set; }
	[Local] Vector3 Home;
	[Local] bool HomeSet;

	protected override void OnUpdate()
	{
		if ( !Drift ) return;
		if ( !HomeSet ) { Home = WorldPosition; HomeSet = true; }
		var show = Scene.First<Infinite>();
		if ( !show.IsValid() ) return;
		WorldPosition = Home + new Vector3( 0, show.TwinY - Infinite.HighY, 0 );
	}
	/// <summary>Only the Front face is drawn (a door's portal: from behind, you see through the frame).</summary>
	[Property] public bool Hollow { get; set; }

	[Draw]
	Color Face( in Surface s )
	{
		float wake = Room.IsValid() ? Room.Wake : 0;
		var tint = Room.IsValid() ? Room.Tint.Rgb : Vector3.One;
		var n = s.Normal;
		bool front = n.Dot( Front ) > 0.9f;
		if ( Style == 3 && front ) return Pane( s, tint, wake );
		if ( Style == 4 ) return Glass( s, tint, wake );
		if ( Style == 5 )
		{
			// the twin's track: a thin line of light along the ceiling, brightest round where the twin hangs now
			var show = Scene.First<Infinite>();
			float near = show.IsValid() ? MathF.Exp( -MathF.Pow( (s.Position - Room.WorldPosition).y - show.TwinY, 2 ) / 900 ) : 0;
			var line = tint * (0.4f + 2.5f * near) * (0.2f + 0.8f * wake);
			return new Color( line.x, line.y, line.z );
		}
		if ( View == Infinite.ViewHigh && front )
		{
			// the twin's face, seen from the room: a dark, slowly turning shimmer (you can't go back up through it)
			if ( Hollow && !front ) Render.Discard();
			var l = s.Position - WorldPosition;
			float swirl = 0.5f + 0.5f * MathF.Sin( l.x * 0.15f + l.z * 0.1f + Time.Now * 1.5f );
			var c = tint * (0.04f + 0.12f * swirl) * (0.3f + 0.7f * wake);
			return new Color( c.x, c.y, c.z );
		}
		if ( View >= 0 && front )
		{
			if ( wake <= 0.02f ) return Color.Black;   // asleep: a dark opening
			if ( Render.InView ) return Beyond( s, tint, wake );   // deeper than views go: trace on, into the fog
			return Render.ShowView( View );
		}
		if ( Hollow ) Render.Discard();
		// panels in the room's 48 in grid, on the face's own plane
		var p = s.Position;
		var a = n.Abs();
		var uv = a.x > 0.5f ? new Vector2( p.y, p.z ) : a.y > 0.5f ? new Vector2( p.x, p.z ) : new Vector2( p.x, p.y );
		var cell = new Vector2( MathX.Fract( uv.x / 48 + 0.5f ), MathX.Fract( uv.y / 48 + 0.5f ) ) - 0.5f;
		float edge = MathF.Max( MathF.Abs( cell.x ), MathF.Abs( cell.y ) );
		float seam = 1 - MathX.SmoothStep( 0, 1.2f, (0.5f - edge) * 48 );
		var glow = tint * (seam * 0.5f + 0.04f);
		var albedo = new Vector3( 0.2f, 0.21f, 0.23f );
		if ( Style == 1 && n.z < -0.5f )
		{
			// the corridor's lamps: a strip across the roof every 40 in, so the corridor reads as going on and on
			float along = MathX.Fract( p.x / 40 );
			float lamp = 1 - MathX.SmoothStep( 0.03f, 0.06f, MathF.Abs( along - 0.5f ) );
			glow += new Vector3( 0.9f, 0.95f, 1 ) * lamp * 4;
		}
		if ( Style == 2 )
		{
			// a door frame: dark metal with a thin bright line round the opening
			albedo = new Vector3( 0.05f, 0.05f, 0.06f );
			var l = p - WorldPosition;
			float mid = a.x > 0.5f ? l.y : a.y > 0.5f ? l.x : MathF.Min( MathF.Abs( l.x ), MathF.Abs( l.y ) );
			float line = 1 - MathX.SmoothStep( 0.4f, 1.2f, MathF.Abs( mid ) );
			glow = tint * (0.12f + 1.8f * line);
			// the nudge: the standing door's frame glows green while the twin hangs over the far ledge
			var show = Scene.First<Infinite>();
			if ( !Drift && show.IsValid() && show.Nudge > 0 && show.Ready )
				glow += new Vector3( 0.2f, 1, 0.4f ) * (show.Nudge >= 3 ? 2 + 1.5f * MathF.Sin( Time.Now * 8 ) : 1.2f);
		}
		return Lighting.Standard( s with { Albedo = albedo, Roughness = 0.5f, Emissive = glow * (0.2f + 0.8f * wake) } );
	}

	/// <summary>The glass rail along the chasm: dark smoked glass with a bright top edge and faint uprights, so it reads as
	/// a barrier you can see the drop through (taller than his jump).</summary>
	Color Glass( in Surface s, Vector3 tint, float wake )
	{
		var l = s.Position - Room.WorldPosition;
		float top = 1 - MathX.SmoothStep( 0.5f, 2.5f, Infinite.RailTop - l.z );
		float post = 1 - MathX.SmoothStep( 0.4f, 1.2f, MathF.Abs( MathX.Fract( l.x / 48 ) - 0.5f ) * 48 );
		float sheen = MathF.Pow( 0.5f + 0.5f * MathF.Sin( (l.x + l.z) * 0.04f ), 8 );
		var glow = tint * (0.03f + 1.6f * top + 0.35f * post + 0.15f * sheen) * (0.2f + 0.8f * wake);
		return Lighting.Standard( s with { Albedo = new Vector3( 0.02f, 0.025f, 0.035f ), Roughness = 0.08f, Emissive = glow } );
	}

	/// <summary>What the deeper levels fade into: a cold haze in the room's light.</summary>
	static Vector3 Fog( Vector3 tint ) => tint * 0.05f + new Vector3( 0.012f, 0.014f, 0.02f );

	/// <summary>
	/// A portal face seen inside a view (the engine draws views one level deep). A corridor end traces the corridor on
	/// past itself: the box y CorridorY0..Y1, z floor..CorridorTop repeats every CorridorL along x, so one ray against
	/// its four sides finds what you would see, however many loops away. It fades into Fog with distance. A door's portal is just fog.
	/// </summary>
	Color Beyond( in Surface s, Vector3 tint, float wake )
	{
		var fog = Fog( tint ) * (0.3f + 0.7f * wake);
		if ( View != Infinite.ViewA && View != Infinite.ViewB ) return new Color( fog.x, fog.y, fog.z );
		var centre = Room.WorldPosition;
		var o = s.Position - centre;
		var d = (s.Position - Render.CameraPosition).Normal;
		float t = 4000;
		if ( d.y < -1e-4f ) t = MathF.Min( t, (Infinite.CorridorY0 - o.y) / d.y );
		if ( d.y > 1e-4f ) t = MathF.Min( t, (Infinite.CorridorY1 - o.y) / d.y );
		if ( d.z < -1e-4f ) t = MathF.Min( t, (-Room.Half - o.z) / d.z );
		if ( d.z > 1e-4f ) t = MathF.Min( t, (Infinite.CorridorTop - o.z) / d.z );
		var h = o + d * t;
		// back into the real corridor (one loop), for its panels and its light
		float x = Infinite.CorridorB + Wrap( h.x - Infinite.CorridorB, Infinite.CorridorL );
		Vector3 n;
		Vector2 uv;
		float grid = 48;
		var glow = Vector3.Zero;
		var albedo = new Vector3( 0.2f, 0.21f, 0.23f );
		if ( MathF.Abs( h.z - Infinite.CorridorTop ) < 0.5f )
		{
			// the roof, with its lamps
			n = new Vector3( 0, 0, -1 );
			uv = new Vector2( x, h.y );
			float lamp = 1 - MathX.SmoothStep( 0.03f, 0.06f, MathF.Abs( MathX.Fract( x / 40 ) - 0.5f ) );
			glow = new Vector3( 0.9f, 0.95f, 1 ) * lamp * 4;
		}
		else if ( MathF.Abs( h.z + Room.Half ) < 0.5f ) { n = new Vector3( 0, 0, 1 ); uv = new Vector2( x, h.y ); grid = 96; albedo = new Vector3( 0.3f, 0.31f, 0.32f ); }
		else if ( MathF.Abs( h.y - Infinite.CorridorY1 ) < 0.5f )
		{
			n = new Vector3( 0, -1, 0 );
			uv = new Vector2( x, h.z );
			// the side doorway, back out to the room: dim, a little of the room's light
			if ( x > -72 && x < -28 && h.z < -100 ) albedo = Vector3.Zero;
		}
		else { n = new Vector3( 0, 1, 0 ); uv = new Vector2( x, h.z ); grid = 96; albedo = new Vector3( 0.3f, 0.31f, 0.32f ); }
		var cell = new Vector2( MathX.Fract( uv.x / grid + 0.5f ), MathX.Fract( uv.y / grid + 0.5f ) ) - 0.5f;
		float edge = MathF.Max( MathF.Abs( cell.x ), MathF.Abs( cell.y ) );
		float seam = 1 - MathX.SmoothStep( 0, 1.2f, (0.5f - edge) * grid );
		glow += tint * (seam * 0.5f + 0.04f);
		var at = centre + new Vector3( x, h.y, h.z );
		var lit = Lighting.Standard( new Surface( at, n, albedo, 0.5f, glow * (0.2f + 0.8f * wake) ) ).Rgb;
		var c = Vector3.Lerp( lit, fog, 1 - MathF.Exp( -t / 420 ) );
		return new Color( c.x, c.y, c.z );
	}

	static float Wrap( float x, float period ) => x - period * MathF.Floor( x / period );

	/// <summary>
	/// The window pane: a skylight on its side. Looking in through it (along -Front) you look straight down into The
	/// Fractal (room 7) from its ceiling: the window's plane is that ceiling, turned a quarter round. Its own field is
	/// marched for every pixel (Fractal.Vista), so the sponge, the core and the void show live, lit by that room.
	/// </summary>
	Color Pane( in Surface s, Vector3 tint, float wake )
	{
		var fog = Fog( tint ) * 0.5f;
		if ( Render.InView || wake < 0.02f ) return new Color( fog.x, fog.y, fog.z );
		var fractal = Scene.First<Fractal>();
		if ( !fractal.IsValid() ) return new Color( fog.x, fog.y, fog.z );
		var eye = Render.CameraPosition;
		// the quarter turn (the pane faces +x): in through the pane (-x) becomes down (-z), up (+z) becomes -x
		var v = eye - WorldPosition;
		var d = (s.Position - eye).Normal;
		var o = new Vector3( -v.z, v.y, v.x + Room.Half );
		var c = fractal.Vista( o, new Vector3( -d.z, d.y, d.x ) );
		c = Vector3.Lerp( fog, c * 1.5f, wake );   // that room sleeps (its light is low): lift it a little
		return new Color( c.x, c.y, c.z );
	}
}
