using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the seesaw shows and sounds like, read from Seesaw's ledgers and never written into its rules. On the plate:
/// chevrons that run downhill, faster and redder the steeper it leans; the low rim flashing red once a seat would
/// slide; a cream dot where the middle of all the weight is; under a falling crate its shadow, growing, and a ring
/// closing on it. Every one of these is a mark of the game and always draws. The sounds: a crate's landing, a crate
/// struck by a dash, a seat knocked over by one, the plate hitting its stop, a crate going over the rim, and the
/// plate's creak while it swings.
/// </summary>
[Title( "Seesaw Fx" ), Category( "Party" ), Icon( "auto_awesome" ), Order( 34 )]
public sealed class SeesawFx : GpuComponent
{
	public const float Whole = Sfx.Carries * 0.05f * Isl.Inch;
	static readonly Vector3 Amber = new Vector3( 1.3f, 0.8f, 0.12f ), Warn = new Vector3( 1.5f, 0.16f, 0.1f ), Cream = new Vector3( 1.15f, 1.08f, 0.9f ), Ink = new Vector3( 0.03f, 0.03f, 0.05f );

	[Local] public bool Showing;
	[Local] public float Now;
	[Local] public int Round;
	[Local] public int Handled;      // events of the ring already heard
	[Local] public float CreakedAt;
	[Local] public float Away;       // what a sound in the world is raised by, for how far off the camera stands

	static float Top => Party.Level( Party.Seesaw );
	static float Band( float x, float wide ) => 1f - smoothstep( wide * 0.5f, wide, abs( x ) );

	void Heard( Party party, int what, int seat, float hard, Vector2 at )
	{
		var where = new Vector3( at.x, Top + 0.5f, at.y );
		bool mine = seat >= 0 && seat < party.Players && party.Bot[seat] == 0;
		if ( what == Seesaw.Landed )
		{
			Sfx.Flat( Sounds.CargoThud, 0.8f, 0.85f );
			Sfx.Flat( Sounds.Thud, 0.7f, 0.7f );
		}
		else if ( what == Seesaw.Struck )
		{
			if ( mine ) Sfx.Flat( Sounds.BombKick, 0.9f, 0.8f ); else Sfx.At( Sounds.BombKick, where, 0.7f * Away, 0.8f );
		}
		else if ( what == Seesaw.Knocked )
		{
			if ( mine ) Sfx.Flat( Sounds.Hit, 0.9f, 0.85f ); else Sfx.At( Sounds.Hit, where, 0.7f * Away, 0.85f );
		}
		else if ( what == Seesaw.Stopped ) Sfx.Flat( Sounds.CeilingSlam, clamp( hard * 1.6f, 0.3f, 0.9f ), 0.8f );
		else if ( what == Seesaw.Dropped ) Sfx.At( Sounds.HatchDrop, where, 0.8f * Away, 0.75f );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var seesaw = Scene.First<Seesaw>();
		Showing = party.IsValid() && party.Started && seesaw.IsValid() && seesaw.Set && party.Floor == Party.Seesaw && (party.Phase == Party.Intro || party.Phase == Party.Play);
		if ( !Showing ) return;
		Now = party.Clock;
		var camera = Scene.First<PartyCamera>();
		Away = camera.IsValid() ? clamp( camera.Distance / Whole, 1f, 6f ) : 3f;
		int next = seesaw.EventNext;
		if ( seesaw.Round != Round || next < Handled ) { Round = seesaw.Round; Handled = 0; }
		int from = max( Handled, next - Seesaw.Events );
		for ( int e = 0; e < Seesaw.Events; e++ )
		{
			int n = from + e;
			if ( n >= next ) continue;
			var was = seesaw.Event[n % Seesaw.Events]; var its = seesaw.EventIs[n % Seesaw.Events];
			Heard( party, (int)was.w, (int)its.x, its.z, new Vector2( was.x, was.y ) );
		}
		Handled = next;
		float swing = length( new Vector2( seesaw.Tilt.z, seesaw.Tilt.w ) );
		if ( party.Phase == Party.Play && swing > 0.05f && Now - CreakedAt > 0.9f - min( swing * 2f, 0.5f ) )
		{
			CreakedAt = Now;
			Sfx.Flat( Sounds.IceCreak, clamp( swing * 2.5f, 0.15f, 0.6f ), 0.5f + 0.1f * Random.Float( Random.Hash( (uint)party.Frames, 17u ) ) );
		}
	}

	protected override bool ShouldDraw() => Showing;

	[Draw( After = Stage.Lighting )]
	Color Marks( in ScreenPixel px )
	{
		if ( !Showing ) return px.Color;
		var seesaw = Scene.First<Seesaw>();
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		if ( depth > 1e5f ) return px.Color;
		var p = eye + rd * depth;
		var xz = new Vector2( p.x, p.z );
		var lean = new Vector2( seesaw.Tilt.x, seesaw.Tilt.y );
		float steep = length( lean ), far = length( xz );
		var down = steep > 1e-4f ? lean / steep : new Vector2( 0f, 1f );
		float along = dot( xz, down ), across = dot( xz, new Vector2( down.y, -down.x ) );
		float reach = sqrt( along * along * (1f + steep * steep) + across * across );
		if ( abs( p.y - (Top - dot( lean, xz )) ) > 0.14f || reach > Seesaw.Radius || far < Seesaw.Hub ) return px.Color;
		var col = px.Color.Rgb;
		float much = smoothstep( 0.03f, 0.2f, steep ), hot = smoothstep( Seesaw.Holds, 0.35f, steep );
		if ( much > 0f )
		{
			float lane = (fract( across / 2.4f ) - 0.5f) * 2.4f;
			float run = fract( (along - abs( lane ) * 0.8f - Now * (1.5f + 9f * steep)) / 2f );
			float arrow = step( run, 0.26f ) * (1f - smoothstep( 0.55f, 0.75f, abs( lane ) ));
			col = mix( col, mix( Amber, Warn, hot ), 0.6f * much * arrow );
		}
		if ( steep > Seesaw.Holds && far > 0.1f )
		{
			float low = smoothstep( 0.3f, 0.9f, along / far ) * smoothstep( Seesaw.Radius - 1.1f, Seesaw.Radius - 0.7f, reach );
			col = mix( col, Warn, low * (0.55f + 0.45f * sin( Now * 14f )) * 0.85f );
		}
		for ( int i = 0; i < Loop.Rolled( Seesaw.Crates ); i++ )
		{
			if ( (int)seesaw.Crate[i].w != Seesaw.Falling ) continue;
			float u = clamp( 1f - (seesaw.CrateIs[i].x - Now) / Seesaw.FallSeconds, 0f, 1f );
			float gap = length( xz - new Vector2( seesaw.Crate[i].x, seesaw.Crate[i].y ) );
			col = mix( col, Ink, 0.7f * (0.35f + 0.65f * u) * (1f - smoothstep( Seesaw.CrateRadius * 0.9f, Seesaw.CrateRadius * 1.25f, gap )) );
			col = mix( col, Warn, 0.9f * Band( gap - Seesaw.CrateRadius * 1.3f - 3f * (1f - u), 0.14f ) );
		}
		float weight = length( xz - new Vector2( seesaw.Heft.x, seesaw.Heft.y ) );
		col = mix( col, Ink, 0.75f * (1f - smoothstep( 0.46f, 0.52f, weight )) );
		col = mix( col, Cream, 1f - smoothstep( 0.3f, 0.36f, weight ) );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
