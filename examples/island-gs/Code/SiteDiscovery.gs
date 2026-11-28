using static Sandbox.Gpu.Glsl;

/// <summary>
/// Discovery of composed sites (sites.md "A reason to visit"): every catalogued site (PlacedSites: the major to minor tiers) that comes
/// into view gets a generated name ("{Adjective} {Feature} of {Name}" by its seed) and, once seen, a marker with its
/// distance while it is on screen; a discovery card announces each new one. Names are deterministic per (body, site).
/// </summary>
[Title( "Site Discovery" ), Category( "Island" ), Icon( "explore" ), Order( 72 )]
public sealed class SiteDiscovery : GpuComponent
{
	[Property] public bool ShowMarkers { get; set; } = true;
	/// <summary>Sight range (m) by tier: majors and naturals from far, minors close.</summary>
	[Property] public float SightRange { get; set; } = 1400f;
	public const int MaxCatalogue = 2048;
	[Buffer( MaxCatalogue )] public uint[] Discovered;
	[Local] public int DiscoveredCount;
	[Local] public int LastFound = -1;
	[Local] public float LastFoundTime = -100f;
	[Local] public uint LastGeneration;

	static readonly string[] Adjectives = { "Old", "Silent", "Red", "Lonely", "Far", "High", "Hollow", "Sunken", "Bright", "Grey", "Wind", "Lost", "Broken", "Golden", "Cold", "Hidden" };
	static readonly string[] Syllables = { "ka", "ve", "ral", "tho", "mir", "du", "sel", "an", "or", "bre", "quel", "va", "tor", "lin", "ess", "ur", "gal", "mo", "ri", "den", "ash", "fen", "hol", "wyn" };

	/// <summary>The generated name of a catalogued site.</summary>
	public static string NameOf( int kit, uint seed )
	{
		uint h = Random.Hash( seed ^ 0x51ED270Bu );
		int count = max( BiomeKits.KitFeatureCount[kit], 1 );
		string feature = BiomeKits.Features[BiomeKits.KitFeatureFirst[kit] + (int)(h % (uint)count)];
		string a = Syllables[(int)((h >> 4) % 24u)], b = Syllables[(int)((h >> 9) % 24u)];
		string name = a.Substring( 0, 1 ).ToUpper() + a.Substring( 1 ) + b;
		if ( ((h >> 14) & 1u) != 0u ) name += Syllables[(int)((h >> 15) % 24u)];
		string adjective = Adjectives[(int)((h >> 20) % 16u)];
		int pattern = (int)((h >> 25) % 4u);
		if ( pattern == 0 ) return name + " " + feature;
		if ( pattern == 1 ) return adjective + " " + feature;
		if ( pattern == 2 ) return feature + " of " + name;
		return adjective + " " + feature + " of " + name;
	}

	protected override void OnUpdate()
	{
		var sites = Scene.First<PlacedSites>();
		if ( !sites.IsValid() || !sites.Ready ) return;
		var body = PlanetSpace.ActiveBody();
		uint generation = (uint)(body.IsValid() ? body.BodyId : 0) * 7919u + (uint)sites.CatalogueCount;
		if ( generation != LastGeneration )
		{
			LastGeneration = generation;
			DiscoveredCount = 0;
			for ( int i = 0; i < Loop.Rolled( MaxCatalogue ); i++ ) Discovered[i] = 0u;
		}
		int count = min( sites.CatalogueCount, MaxCatalogue );
		var eye = sites.CameraRelative;
		var frame = PlanetSpace.Frame();
		Ui.Begin();
		var tag = UiStyle.Text with { FontSize = 18f, FontColor = new Color( 0.9f, 0.97f, 1f ), TextAlign = TextAlign.MiddleCenter, OutlineColor = new Color( 0f, 0f, 0f, 0.7f ), OutlineWidth = 0.12f };
		for ( int i = 0; i < Loop.Rolled( MaxCatalogue ); i++ )
		{
			if ( i >= count ) break;
			var s = sites.SiteOf( i );
			int kit = s.CsKit;
			var point = s.CsDirection * (sites.SitesRadius + s.CsGround + 6f);
			float distance = (point - eye).Length;
			float tier = (float)s.CsLayer;
			float sight = tier <= 1f ? SightRange * 1.6f : tier == 2f ? SightRange : SightRange * 0.4f;
			var world = Isl.ToSbox( PlanetSpace.BodyRelativeToWorldIn( frame, point ) );
			var screen = Ui.WorldToScreen( world );
			bool inView = screen.z > 0.5f && screen.x > 0f && screen.y > 0f && screen.x < Ui.Screen.Width && screen.y < Ui.Screen.Height;
			// Above the horizon of the body: the site's up faces the camera side.
			bool facing = dot( eye - point, s.CsDirection ) > -20f;
			if ( Discovered[i] == 0u && inView && facing && distance < sight )
			{
				Discovered[i] = 1u;
				DiscoveredCount++;
				LastFound = i;
				LastFoundTime = Time.Now;
			}
			if ( !ShowMarkers || Discovered[i] == 0u || !inView || !facing || distance > sight * 2f || distance < 25f ) continue;
			string label = NameOf( kit, s.CsSeed ) + "  " + Format.Number( (int)distance ) + " m";
			var size = Ui.MeasureText( label, tag );
			var at = new Rect( screen.x - size.x * 0.5f, screen.y - size.y - 6f, size.x, size.y );
			Ui.Opacity = clamp( 1.6f - distance / (sight * 1.2f), 0.35f, 1f );
			Ui.Box( new Rect( screen.x - 4f, screen.y - 4f, 8f, 8f ), UiStyle.None with { Background = new Color( 0.55f, 1f, 0.8f, 0.9f ), BorderRadius = 4f } );
			Ui.Text( at, label, tag );
			Ui.Opacity = 1f;
		}
		if ( LastFound >= 0 && Time.Now - LastFoundTime < 4.5f )
		{
			var found = sites.SiteOf( LastFound );
			float fade = clamp( min( (Time.Now - LastFoundTime) * 3f, (4.5f - (Time.Now - LastFoundTime)) * 1.5f ), 0f, 1f );
			Ui.TitleCard( "DISCOVERED", NameOf( found.CsKit, found.CsSeed ), 0.18f, fade );
		}
		Ui.End();
	}
}
