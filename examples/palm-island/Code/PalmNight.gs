using static Sandbox.Gpu.Glsl;

/// <summary>Island-wide GPU day/night state. N switches the sky, moonlight, water and installed lamps together.</summary>
[Title( "Palm Island night" ), Category( "Palm Island" ), Order( 58 )]
public sealed class PalmNight : GpuComponent
{
	[Property] public bool StartNight { get; set; }
	[State] public int Started;
	[State] public int Night;
	[State] public float Blend;
	[Message] public void SetNight( int value ) { Night = value; }
	protected override void OnFixedUpdate()
	{
		if ( Started == 0 ) { Started = 1; Night = StartNight ? 1 : 0; Blend = Night; }
		if ( sgKeyPressed( 78 ) > 0.5f ) Night = 1 - Night;
		Blend = clamp( Blend + (Night == 1 ? 1f : -1f) * Time.Delta / 1.1f, 0f, 1f );
	}
	public static float Amount()
	{
		var night = Scene.First<PalmNight>();
		return night.IsValid() ? night.Blend : 0f;
	}
	public static Vector3 Moon() => normalize( new Vector3( -0.5f, 0.55f, -0.67f ) );
	static float Hash( Vector2 p ) => Random.Float( Random.Hash( (int)p.x, (int)p.y ) );
	public static Vector3 NightSky( Vector3 rd )
	{
		float h = clamp( rd.y, 0f, 1f );
		var sky = mix( new Vector3( .018f, .028f, .058f ), new Vector3( .0018f, .003f, .012f ), pow( h, .45f ) );
		float md = length( rd - Moon() );
		sky += new Vector3( .12f, .17f, .26f ) * exp( -md * 18f );
		float disc = 1f - smoothstep( .012f, .014f, md );
		float craters = .82f + .18f * SeaWaves.Noise( new Vector2( rd.x, rd.z ) * 500f );
		sky += new Vector3( 2.2f, 2.3f, 2.5f ) * disc * craters;
		var starUv = new Vector2( atan( rd.z, rd.x ), asin( clamp( rd.y, -.999f, .999f ) ) ) * 150f;
		var cell = floor( starUv );
		float seed = Hash( cell );
		var center = new Vector2( Hash( cell + 13f ), Hash( cell + 71f ) ) * .6f + .2f;
		float star = (1f - smoothstep( .025f, .095f, length( fract( starUv ) - center ) )) * step( .987f, seed );
		sky += new Vector3( .55f, .65f, .85f ) * star * smoothstep( .06f, .24f, h );
		return sky;
	}
	public static Vector3 Sky( Vector3 rd ) => mix( Render.Background( Isl.DirToSbox( rd ) ), NightSky( rd ), Amount() );

	[Draw( After = Stage.Lighting )]
	Color Moonlight( in ScreenPixel px )
	{
		if ( Blend <= 0f ) return px.Color;
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		var col = px.Color.Rgb;
		if ( px.Depth > 1e29f ) col = NightSky( rd );
		else
		{
			var albedo = Scene.Albedo.Sample( px.Uv );
			// Custom luminaire surfaces deliberately do not write a lit G-buffer.
			if ( albedo.a < .5f ) return px.Color;
			var n = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) ).Normal;
			var p = Isl.FromSbox( px.WorldPosition );
			float nd = max( dot( n, Moon() ), 0f );
			float visible = 1f;
			if ( nd > .01f && Scene.Occluded( Isl.ToSbox( p + n * .04f ), Isl.DirToSbox( Moon() ), 220f / Isl.Inch ) ) visible = 0f;
			col = albedo.Rgb * (new Vector3( .012f, .021f, .042f ) + new Vector3( .12f, .17f, .27f ) * nd * visible);
			float fog = 1f - exp( -max( px.Depth * Isl.Inch - 70f, 0f ) * .0016f );
			col = mix( col, new Vector3( .015f, .025f, .052f ), fog );
		}
		return new Color( mix( px.Color.Rgb, col, Blend ), px.Color.a );
	}
}

/// <summary>The visible diffuser of a real fixture, paired with a shadowed SyntyLamp.</summary>
[Title( "Palm lamp diffuser" ), Category( "Palm Island" )]
public sealed class PalmGlow : GpuComponent
{
	[Property] public Color Tint { get; set; } = new Color( 1f, .68f, .36f );
	[Property] public float Power { get; set; } = 3f;
	[Property] public bool Window { get; set; }
	[Property] public Color DayTint { get; set; } = new Color( 0f, 0f, 0f, 0f );
	[Draw]
	Color Diffuser( in Surface s ) => new Color( mix( Window ? new Vector3( .025f, .07f, .11f ) : DayTint.a > .5f ? DayTint.Rgb : Tint.Rgb * .25f, Tint.Rgb * Power, PalmNight.Amount() ), 1f );
}

/// <summary>Long-range maritime beam scattering, depth-tested against the island.
/// Surface illumination still comes from the same pair of rotating lamps.</summary>
[Title( "South Head beacon air" ), Category( "Palm Island" ), Order( 96 )]
public sealed class PalmBeaconAir : GpuComponent
{
	[Property] public Vector3 Origin { get; set; } = new Vector3( 125f, 30f, 45f );
	[Draw( After = Stage.Lighting )]
	Color Beam( in ScreenPixel px )
	{
		float night = PalmNight.Amount();
		if ( night <= 0f ) return px.Color;
		var cam = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		var w = cam - Origin;
		float sceneEnd = min( px.Depth * Isl.Inch, 1500f );
		float glow = 0f;
		for ( int side = 0; side < 2; side++ )
		{
			float angle = Time.Now * .25f + side * 3.14159265f;
			var axis = normalize( new Vector3( cos( angle ), -.015f, sin( angle ) ) );
			float b = dot( rd, axis ), d = dot( rd, w ), e = dot( axis, w );
			float t = (b * e - d) / max( 1f - b*b, .0001f );
			float along = clamp( e + b*t, 2f, 180f );
			t = clamp( dot( Origin + axis*along - cam, rd ), 0f, sceneEnd );
			var q = cam + rd*t - Origin;
			along = dot( q, axis );
			float radius = max( along*.06f, .1f );
			float off = length( q - axis*along ) / radius;
			float beam = (1f-smoothstep( .15f, 1f, off )) * smoothstep( 2.8f, 5f, along ) * (1f-smoothstep( 95f, 180f, along ));
			float ends = smoothstep( 0f, radius, t ) * smoothstep( 0f, radius, sceneEnd-t );
			glow += beam * ends * .12f / (1f+along*.012f);
		}
		return new Color( px.Color.Rgb + new Vector3( 1f, .85f, .58f ) * glow * night, px.Color.a );
	}
}
