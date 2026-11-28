using static Sandbox.Gpu.Glsl;

/// <summary>Ringgate's targeting brackets and pixel font, focused on the visible body nearest the view direction.</summary>
[Title( "Solar navigation HUD" ), Category( "Island" ), Icon( "track_changes" ), Order( 120 ), RenderOrder( 120 )]
public sealed class WorldNavigationHud : GpuComponent
{
	[Property] public bool ShowBodies { get; set; } = true;
	[Property] public float AimCone { get; set; } = 0.16f;
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture OverviewAtlas { get; set; } = "textures/ringgate-hud.png";
	// Fixed storage is a UI budget, not a body-count assumption. Excess candidates are reported on screen.
	public const int OverviewCapacity = 256;
	public const int OverviewRecordBudget = 8192;
	[Buffer( OverviewCapacity )] public Vector4[] OverviewAnchors; // UI anchor xy, physical range, bracket half size
	[Buffer( OverviewCapacity )] public Vector4[] OverviewPanels; // UI panel xy and size
	[Buffer( OverviewCapacity )] public Vector3Int[] OverviewIdentity; // stable body ID, catalogue index, occlusion flag
	[Buffer( OverviewCapacity )] public uint[] OverviewSlots;
	[Local] public bool Overview;
	[Local] public int OverviewCandidates;
	[Local] public int OverviewLabels;
	[Local] public int OverviewOccluded;
	[Local] public int OverviewRecords;
	[Local] public int OverviewOverflow;
	[Local] public int FocusBodyId = -1;
	[Local] public int FocusOrbitIndex = -1;
	[Local] public float FocusAlpha;
	[Local] public Vector2 FocusScreen;
	[Local] public float FocusBracket;
	[Local] public float FocusRange;
	[Local] public float FocusRadius;
	[Local] public Vector3Int FocusName;
	[Local] public Vector3Int FocusType;
	[Local] public int FocusNameLength;
	[Local] public int FocusTypeLength;
	[Local] public Vector2 FocusPanel;
	[Local] public int VisibleCandidates;

	protected override bool ShouldDraw() => ShowBodies && !Overview && FocusAlpha > 0.002f;

	public static bool SphereBlocks( Vector3 offset, Vector3 ray, float radius, float limit )
	{
		float along = dot( offset, ray );
		if ( along <= 0f || along - radius >= limit ) return false;
		var perpendicular = offset - ray * along;
		float h = radius * radius - dot( perpendicular, perpendicular );
		if ( h <= 0f ) return false;
		float entry = along - sqrt( h );
		return entry > max( 0.001f, radius * 1e-6f ) && entry < limit;
	}
	static bool HiddenByBody( PlanetBody candidate, Vector3 origin, Vector3 direction, float distance )
	{
		float limit = max( distance - candidate.SafeRadius(), 0f );
		foreach ( var other in Scene.All<PlanetBody>() )
		{
			if ( !other.Active || other.BodyId == candidate.BodyId ) continue;
			if ( SphereBlocks( other.Center - origin, direction, other.SafeRadius(), limit ) ) return true;
		}
		return false;
	}
	protected override void OnUpdate()
	{
		Overview = ShowBodies && sgKeyDown( Keys.MouseRight );
		OverviewCandidates = 0; OverviewLabels = 0; OverviewOccluded = 0; OverviewRecords = 0; OverviewOverflow = 0;
		UpdateAim(); // Keep acquisition and hysteresis current while the overview is held.
		if ( Overview ) UpdateOverview();
		DrawAutopilot();
	}

	void DrawAutopilot()
	{
		var navigation = Scene.First<WorldZShipAutopilot>();
		if ( !navigation.IsValid() || navigation.Phase == 0 || (!navigation.Engaged && Time.Now > navigation.NoticeUntil) ) return;
		Ui.Begin();
		var screen = Ui.Screen;
		float width = min( screen.Width - 24f, 600f );
		float left = (screen.Width - width) * 0.5f;
		var panel = new Rect( left, 10f, width, 78f );
		Ui.Fill( panel, new Color( 0.005f, 0.018f, 0.023f, 0.8f ) );
		var style = UiStyle.Text with { FontSize = 17f, FontColor = new Color( 0.55f, 1f, 0.8f ), TextAlign = TextAlign.MiddleCenter };
		var title = new Rect( left, 12f, width, 23f );
		var destination = navigation.TargetObject.Get<PlanetBody>();
		if ( navigation.Phase == 1 ) Ui.Text( title, "AUTOPILOT - CLIMBING CLEAR", style );
		else if ( navigation.Phase == 2 ) Ui.Text( title, "AUTOPILOT - CRUISING", style );
		else if ( navigation.Phase == 3 ) Ui.Text( title, "AUTOPILOT - FINDING A LANDING SITE", style );
		else if ( navigation.Phase == 4 ) Ui.Text( title, "AUTOPILOT - LANDING", style );
		else if ( navigation.Phase == 5 ) Ui.Text( title, "LANDING COMPLETE", style );
		else if ( navigation.Phase == 6 )
		{
			if ( destination.IsValid() && destination.Kind == 3 ) Ui.Text( title, "AUTOPILOT - HOLDING ABOVE CLOUDS", style );
			else if ( destination.IsValid() && destination.SafeRadius() < 20f ) Ui.Text( title, "HOLDING - BODY TOO SMALL TO LAND", style );
			else Ui.Text( title, "HOLDING - NO SAFE LANDING SITE", style );
		}
		else if ( navigation.Phase == 7 ) Ui.Text( title, "AUTOPILOT CANCELLED - MANUAL CONTROL", style );
		else if ( !destination.IsValid() ) Ui.Text( title, "AUTOPILOT - NO TARGET SELECTED", style );
		else if ( !destination.Active ) Ui.Text( title, "AUTOPILOT - DESTINATION UNAVAILABLE", style );
		else if ( destination.Kind == 4 ) Ui.Text( title, "AUTOPILOT - STARS CANNOT BE LANDING TARGETS", style );
		else Ui.Text( title, "AUTOPILOT - UNABLE TO REACH DESTINATION", style );
		if ( destination.IsValid() )
		{
			int length;
			var label = SolarHudCatalog.Label( destination.OrbitIndex, out length );
			float cell = 1080f / max( iResolution.y, 1f ) * max( round( iResolution.y / 480f ), 1f );
			RasterLabel( new Vector2( (screen.Width - length * 4f * cell) * 0.5f, 38f ), label, length, cell, new Color( 0.55f, 1f, 0.8f ) );
		}
		var help = new Rect( left, 62f, width, 20f );
		if ( navigation.Engaged ) Ui.Text( help, "Y or manual flight input to take control", style );
		else if ( navigation.Phase == 8 ) Ui.Text( help, "Aim at a planet or moon and press Y", style );
		Ui.End();
	}

	// Distance to the rectangular view cone, including its edges. A four-plane-only test admits false
	// positives outside viewport corners. Work is once per candidate, never once per screen pixel.
	public static bool ViewportSphere( Vector3 p, float radius, Vector2 tangent )
	{
		float x = abs( p.x ), y = abs( p.y ), z = p.z;
		if ( z > 0f && x <= z * tangent.x && y <= z * tangent.y ) return true;
		float nearest = dot( p, p );
		float dx = x - z * tangent.x, zx = z + dx * tangent.x / (1f + tangent.x * tangent.x);
		if ( zx >= 0f && y <= zx * tangent.y ) nearest = min( nearest, dx * dx / (1f + tangent.x * tangent.x) );
		float dy = y - z * tangent.y, zy = z + dy * tangent.y / (1f + tangent.y * tangent.y);
		if ( zy >= 0f && x <= zy * tangent.x ) nearest = min( nearest, dy * dy / (1f + tangent.y * tangent.y) );
		var corner = new Vector3( tangent.x, tangent.y, 1f ).Normal;
		float along = max( dot( new Vector3( x, y, z ), corner ), 0f );
		var perpendicular = new Vector3( x, y, z ) - corner * along;
		nearest = min( nearest, dot( perpendicular, perpendicular ) );
		return nearest <= radius * radius;
	}

	void UpdateOverview()
	{
		var frame = PlanetSpace.Frame();
		var origin = PlanetSpace.WorldToCanonicalRigidIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) );
		var forward = PlanetSpace.CanonicalVector( frame, Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ) ).Normal;
		var right = PlanetSpace.CanonicalVector( frame, Isl.DirFromSbox( Camera.Main.WorldRotation.Right ) ).Normal;
		var up = PlanetSpace.CanonicalVector( frame, Isl.DirFromSbox( Camera.Main.WorldRotation.Up ) ).Normal;
		float aspect = iResolution.x / max( iResolution.y, 1f );
		float tangentY = tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		var tangent = new Vector2( tangentY * aspect, tangentY );
		var screenSize = new Vector2( 1080f * aspect, 1080f );
		// Integer physical-pixel font cells; UI uses a resolution-independent 1080-unit height.
		float cell = 1080f / max( iResolution.y, 1f ) * max( round( iResolution.y / 480f ), 1f );
		var panelSize = new Vector2( 48f * cell + 12f, 13f * cell + 10f );
		var pitch = panelSize + new Vector2( 12f, 10f );
		var navigation = Scene.First<WorldZShipAutopilot>();
		bool notice = navigation.IsValid() && navigation.Phase != 0 && (navigation.Engaged || Time.Now <= navigation.NoticeUntil);
		float gridTop = notice ? 100f : 44f;
		int columns = clamp( (int)floor( (screenSize.x - 24f) / pitch.x ), 1, 32 );
		int rows = clamp( (int)floor( (screenSize.y - gridTop - 92f) / pitch.y ), 1, 32 );
		int slots = min( columns * rows, OverviewCapacity );
		int limit = min( slots, (OverviewRecordBudget - 64) / 40 );
		var grid = new Vector2( max( (screenSize.x - columns * pitch.x) * 0.5f, 4f ), gridTop );
		for ( int slot = 0; slot < slots; slot++ ) OverviewSlots[slot] = 0u;
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active ) continue;
			var delta = body.Center - origin;
			float distance = delta.Length, radius = body.SafeRadius();
			if ( distance <= radius + max( 0.001f, radius * 1e-6f ) ) continue;
			var camera = new Vector3( dot( delta, right ), dot( delta, up ), dot( delta, forward ) );
			if ( !ViewportSphere( camera, radius, tangent ) ) continue;
			OverviewCandidates++;
			if ( OverviewLabels >= limit ) continue;
			var ndc = new Vector2( camera.x / (max( camera.z, 0.001f ) * tangent.x), camera.y / (max( camera.z, 0.001f ) * tangent.y) );
			var anchor = clamp( new Vector2( (ndc.x + 1f) * screenSize.x * 0.5f, (1f - ndc.y) * 540f ), new Vector2( 8f, 8f ), screenSize - new Vector2( 8f, 8f ) );
			float best = 1e30f;
			int selected = -1;
			for ( int slot = 0; slot < slots; slot++ )
			{
				if ( OverviewSlots[slot] != 0u ) continue;
				var pos = grid + new Vector2( (slot % columns) * pitch.x, (slot / columns) * pitch.y );
				var offset = pos + panelSize * 0.5f - anchor - new Vector2( panelSize.x * 0.6f, 0f );
				float score = dot( offset, offset );
				if ( score < best ) { best = score; selected = slot; }
			}
			if ( selected < 0 ) continue;
			OverviewSlots[selected] = 1u;
			var panel = grid + new Vector2( (selected % columns) * pitch.x, (selected / columns) * pitch.y );
			bool occluded = HiddenByBody( body, origin, delta / distance, distance );
			float bracket = clamp( 540f / tangentY * radius / max( camera.z, radius ), 6f, 30f );
			OverviewAnchors[OverviewLabels] = new Vector4( anchor.x, anchor.y, max( distance - radius, 0f ), bracket );
			OverviewPanels[OverviewLabels] = new Vector4( panel.x, panel.y, panelSize.x, panelSize.y );
			OverviewIdentity[OverviewLabels] = new Vector3Int( body.BodyId, body.OrbitIndex, occluded ? 1 : 0 );
			if ( occluded ) OverviewOccluded++;
			OverviewLabels++;
		}
		OverviewOverflow = OverviewCandidates - OverviewLabels;
		Ui.Begin();
		var oldClip = Ui.PushClip( Ui.Screen );
		// Connectors first, then all panels: a distant panel's line never crosses another panel's text.
		for ( int i = 0; i < OverviewLabels; i++ ) DrawOverviewAnchor( i );
		for ( int i = 0; i < OverviewLabels; i++ )
		{
			var p = OverviewPanels[i];
			float alpha = OverviewIdentity[i].z != 0 ? 0.42f : 1f;
			var tint = new Color( 0.35f, 1f, 0.62f, alpha );
			Ui.Fill( new Rect( p.x, p.y, p.z, p.w ), new Color( 0.005f, 0.012f, 0.009f, 0.72f ) ); OverviewRecords++;
			int length;
			var name = SolarHudCatalog.Label( OverviewIdentity[i].y, out length );
			var at = new Vector2( p.x + 6f, p.y + 5f );
			OverviewRecords += RasterLabel( at, name, length, cell, tint );
			OverviewRecords += RasterRange( at + new Vector2( 0f, cell * 8f ), OverviewAnchors[i].z, cell, tint );
		}
		if ( OverviewOverflow > 0 )
		{
			var style = UiStyle.Text with { FontSize = 18f, FontColor = new Color( 0.7f, 1f, 0.8f ), TextAlign = TextAlign.MiddleCenter };
			Ui.Text( new Rect( 12f, 4f, screenSize.x - 24f, 30f ), $"{OverviewOverflow} more bodies in view — overview label limit", style );
			OverviewRecords++; // One UI text record; the UI text renderer expands its own glyphs.
		}
		Ui.PopClip( oldClip );
		Ui.End();
	}

	void DrawOverviewAnchor( int index )
	{
		var a = OverviewAnchors[index]; var p = OverviewPanels[index];
		float alpha = OverviewIdentity[index].z != 0 ? 0.28f : 0.7f;
		var tint = new Color( 0.35f, 1f, 0.62f, alpha );
		float width = max( 1080f / max( iResolution.y, 1f ), 1f );
		float endX = clamp( a.x, p.x, p.x + p.z ), endY = p.y + p.w * 0.5f;
		Ui.Fill( new Rect( min( a.x, endX ), a.y, max( abs( endX - a.x ), width ), width ), tint );
		Ui.Fill( new Rect( endX, min( a.y, endY ), width, max( abs( endY - a.y ), width ) ), tint );
		for ( int corner = 0; corner < 4; corner++ )
		{
			float sx = corner % 2 == 0 ? -1f : 1f, sy = corner < 2 ? -1f : 1f;
			float x = a.x + sx * a.w, y = a.y + sy * a.w;
			Ui.Fill( new Rect( sx < 0f ? x : x - 5f, y, 5f + width, width ), tint );
			Ui.Fill( new Rect( x, sy < 0f ? y : y - 5f, width, 5f + width ), tint );
		}
		OverviewRecords += 10;
	}

	int RasterGlyph( Vector2 at, int code, float cell, Color tint )
	{
		if ( code == 32 ) return 0;
		int x = (code % 16) * 8 + 2, y = (code / 16) * 8 + 1;
		Ui.Image( new Rect( at, new Vector2( cell * 3f, cell * 5f ) ), OverviewAtlas, tint, 0f,
			new Vector4( x / 128f, y / 64f, (x + 3) / 128f, (y + 5) / 64f ) );
		return 1;
	}

	int RasterLabel( Vector2 at, Vector3Int words, int length, float cell, Color tint )
	{
		int records = 0;
		for ( int i = 0; i < min( length, 12 ); i++ )
		{
			int word = i < 4 ? words.x : i < 8 ? words.y : words.z;
			records += RasterGlyph( at + new Vector2( i * 4f * cell, 0f ), (word >> ((i % 4) * 8)) & 255, cell, tint );
		}
		return records;
	}


	/// <summary>Five whole digits and one decimal, with units changing before the field can wrap.</summary>
	int RasterRange( Vector2 at, float range, float cell, Color tint )
	{
		int unit = RinggateRaster.RangeUnit( range ), records = 0;
		float scale = unit == 4 ? 1e12f : unit == 3 ? 1e9f : unit == 2 ? 1e6f : unit == 1 ? 1e3f : 1f;
		float value = max( range, 0f ) / scale;
		int whole = (int)min( floor( value ), 99999f );
		for ( int i = 0; i < 5; i++ )
		{
			int power = i == 0 ? 10000 : i == 1 ? 1000 : i == 2 ? 100 : i == 3 ? 10 : 1;
			if ( whole >= power || i == 4 || value >= 100000f )
				records += RasterGlyph( at + new Vector2( i * 4f * cell, 0f ), value >= 100000f ? 45 : 48 + (whole / power) % 10, cell, tint );
		}
		int column = 5;
		if ( unit > 0 )
		{
			records += RasterGlyph( at + new Vector2( column * 4f * cell, 0f ), 46, cell, tint ); column++;
			records += RasterGlyph( at + new Vector2( column * 4f * cell, 0f ), 48 + (int)floor( fract( value ) * 10f ), cell, tint ); column++;
		}
		column++;
		if ( unit > 0 )
		{
			int prefix = unit == 4 ? 84 : unit == 3 ? 71 : unit == 2 ? 77 : 75;
			records += RasterGlyph( at + new Vector2( column * 4f * cell, 0f ), prefix, cell, tint ); column++;
		}
		return records + RasterGlyph( at + new Vector2( column * 4f * cell, 0f ), 77, cell, tint );
	}

	void UpdateAim()
	{
		VisibleCandidates = 0;
		float dt = min( Time.FrameDelta, 0.1f );
		if ( !ShowBodies ) { FocusAlpha = 0f; FocusBodyId = -1; return; }
		var frame = PlanetSpace.Frame();
		var renderEye = Isl.FromSbox( Camera.Main.WorldPosition );
		// Distant-body draws use the rigid frame even while the island underneath is unrolled.
		var origin = PlanetSpace.WorldToCanonicalRigidIn( frame, renderEye );
		var forward = PlanetSpace.CanonicalVector( frame, Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ) ).Normal;
		float aspect = iResolution.x / max( iResolution.y, 1f );
		var chosen = GameObject.None.Get<PlanetBody>();
		float best = 1e30f;
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active ) continue;
			if ( body.BodyId == frame.ObserverBodyId && frame.CurvatureRadius != frame.PhysicalRadius ) continue;
			var delta = body.Center - origin;
			float distance = delta.Length, radius = body.SafeRadius();
			if ( distance <= radius + max( 0.5f, radius * 0.01f ) ) continue;
			var direction = delta / distance;
			float cosine = dot( direction, forward );
			if ( cosine <= 0f ) continue;
			float angle = acos( clamp( cosine, -1f, 1f ) );
			float edge = max( angle - asin( clamp( radius / distance, 0f, 1f ) ), 0f );
			if ( edge > clamp( AimCone, 0.025f, 0.5f ) || angle > 1.2f ) continue;
			float score = edge + angle * 0.6f - (body.BodyId == FocusBodyId ? 0.008f : 0f);
			if ( score >= best || HiddenByBody( body, origin, direction, distance ) ) continue;
			var projected = Ui.WorldToScreen( Isl.ToSbox( PlanetSpace.CanonicalToWorldRigidIn( frame, body.Center ) ) );
			if ( projected.z < 0.5f ) continue;
			VisibleCandidates++;
			best = score;
			chosen = body;
		}
		if ( !chosen.IsValid() )
		{
			FocusAlpha *= exp( -dt * 12f );
			if ( FocusAlpha < 0.002f ) { FocusAlpha = 0f; FocusBodyId = -1; }
			return;
		}
		if ( FocusBodyId != chosen.BodyId ) FocusAlpha = 0f;
		FocusBodyId = chosen.BodyId;
		FocusOrbitIndex = chosen.OrbitIndex;
		FocusRange = max( (chosen.Center - origin).Length - chosen.SafeRadius(), 0f );
		FocusRadius = chosen.SafeRadius();
		int nameLength, typeLength;
		FocusName = SolarHudCatalog.Label( chosen.OrbitIndex, out nameLength );
		FocusType = SolarHudCatalog.Subtitle( chosen.OrbitIndex, out typeLength );
		FocusNameLength = nameLength; FocusTypeLength = typeLength;
		var world = PlanetSpace.CanonicalToWorldRigidIn( frame, chosen.Center );
		var screen = Ui.WorldToScreen( Isl.ToSbox( world ) );
		// Ui projection is top-left/y-down, 1080 tall; Ringgate's shader HUD is centred/y-up.
		FocusScreen = new Vector2( screen.x / 540f - aspect, 1f - screen.y / 540f );
		var renderRight = Isl.DirFromSbox( Camera.Main.WorldRotation.Right );
		var edgeScreen = Ui.WorldToScreen( Isl.ToSbox( world + renderRight * FocusRadius ) );
		FocusBracket = clamp( (new Vector2( edgeScreen.x, edgeScreen.y ) - new Vector2( screen.x, screen.y )).Length / 540f + 0.012f, 0.04f, 0.18f );
		FocusScreen = clamp( FocusScreen, new Vector2( -aspect + 0.08f, -0.78f ), new Vector2( aspect - 0.08f, 0.82f ) );
		float pixel = 2f / max( iResolution.y, 1f );
		float font = pixel * max( round( iResolution.y / 360f ), 1f );
		float left = FocusScreen.x + FocusBracket + font * 5f;
		if ( left + font * 79f > aspect - 0.04f ) left = FocusScreen.x - FocusBracket - font * 84f;
		left = clamp( left, -aspect + 0.04f, max( -aspect + 0.04f, aspect - font * 79f - 0.04f ) );
		float top = clamp( FocusScreen.y + font * 12f, -0.74f + font * 38f, 0.9f );
		FocusPanel = floor( new Vector2( left, top ) / pixel ) * pixel;
		FocusAlpha += (1f - FocusAlpha) * (1f - exp( -dt * 10f ));
	}

	[Draw( After = Stage.Lighting )]
	Color DrawBodyLabel( in ScreenPixel px )
	{
		if ( Overview || FocusAlpha <= 0.002f ) return px.Color;
		float aspect = iResolution.x / iResolution.y;
		var uv = new Vector2( (px.Uv.x * 2f - 1f) * aspect, px.Uv.y * 2f - 1f );
		float one = 2f / iResolution.y;
		float font = one * max( round( iResolution.y / 360f ), 1f );
		float line = one * 1.6f;
		var q = abs( uv - FocusScreen );
		var at = FocusPanel;
		bool panel = uv.x >= at.x - font * 3f && uv.x <= at.x + font * 79f && uv.y <= at.y + font * 9f && uv.y >= at.y - font * 28f;
		if ( !panel && (q.x > FocusBracket + line || q.y > FocusBracket + line) ) return px.Color;
		var color = px.Color.Rgb;
		if ( panel ) color *= 1f - FocusAlpha * 0.6f;
		float bs = FocusBracket;
		float bracket = RinggateHud.Seg( q, new Vector2( bs, bs ), new Vector2( bs * 0.55f, bs ), line )
			+ RinggateHud.Seg( q, new Vector2( bs, bs ), new Vector2( bs, bs * 0.55f ), line );
		float text = RinggateHud.Label( uv, at, font * 1.25f, FocusName.x, FocusName.y, FocusName.z, FocusNameLength );
		text += RinggateHud.Label( uv, at - new Vector2( 0f, font * 8f ), font, FocusType.x, FocusType.y, FocusType.z, FocusTypeLength ) * 0.72f;
		var rangeAt = at - new Vector2( 0f, font * 17f );
		text += RinggateHud.Label( uv, rangeAt, font, 0x474E4152, 69, 0, 5 ) * 0.8f; // RANGE
		bool kilometres = FocusRange >= 1000f;
		text += RinggateHud.Number( uv, rangeAt + new Vector2( font * 64f, 0f ), font, kilometres ? FocusRange / 1000f : FocusRange, 5, kilometres ? 1 : 0 );
		text += RinggateHud.Label( uv, rangeAt + new Vector2( font * 68f, 0f ), font, kilometres ? 0x4D4B : 77, 0, 0, kilometres ? 2 : 1 );
		var radiusAt = at - new Vector2( 0f, font * 25f );
		text += RinggateHud.Label( uv, radiusAt, font, 0x444152, 0, 0, 3 ) * 0.65f; // RAD
		bool large = FocusRadius >= 1000f;
		text += RinggateHud.Number( uv, radiusAt + new Vector2( font * 64f, 0f ), font, large ? FocusRadius / 1000f : FocusRadius, 5, 1 ) * 0.75f;
		text += RinggateHud.Label( uv, radiusAt + new Vector2( font * 68f, 0f ), font, large ? 0x4D4B : 77, 0, 0, large ? 2 : 1 ) * 0.75f;
		var green = new Vector3( 0.35f, 1f, 0.62f ) * 1.4f;
		color = mix( color, green, clamp( max( bracket, text ), 0f, 1f ) * FocusAlpha );
		return new Color( color, 1f );
	}
}
