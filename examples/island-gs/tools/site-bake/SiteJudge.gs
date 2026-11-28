using static Sandbox.Gpu.Glsl;

/// <summary>
/// The site judgement (sites.md): whether a layer's grid cell holds a site, which kit, where it faces, how far it clears,
/// and the roads between POIs. OFFLINE ONLY: tools/bake-sites.mjs runs it once in a headless bake (SiteBake) and writes
/// sites/placed.bin; the game reads that file and never decides a site at runtime (docs/one-world.md).
/// </summary>
public static class SiteJudge
{
	/// <summary>Raw (pre-terraform) geography: x height, y moisture, z mountain, w climate.</summary>
	public static Vector4 Raw( ComposeBody b, Vector3 direction )
	{
		return PlanetGeography.AuthoredRaw( direction, b.CbThreshold, b.CbSeed, b.CbKind, b.CbStyle, b.CbHeightLimit, b.CbRadius, b.CbAuthored, b.CbAxis );
	}

	/// <summary>DominantBiome on the raw sample already read at the direction.</summary>
	public static int DominantBiomeOf( ComposeBody b, Vector4 raw, Vector3 direction, VegetationSite site )
	{
		var w = Biome.WeightsSeeded( raw, site.Slope, direction, b.CbRadius, b.CbSeed );
		int best = Biome.Temperate;
		float top = 0f;
		for ( int i = 0; i < Loop.Rolled( Biome.Count ); i++ )
		{
			float v = Biome.Of( w, i );
			if ( v > top ) { top = v; best = i; }
		}
		return best;
	}

	/// <summary>A layer's candidate as a site, judged on its own (no rejection against higher tiers): occupancy, a kit
	/// for the biome, the kit's height band, slope, ridge / shore needs and the most terraforming its footprint may need.</summary>
	public static CompositionSite BaseSite( ComposeBody b, int layer, int x, int y, int z )
	{
		var s = new CompositionSite();
		s.CsValid = false;
		s.CsKit = -1;
		if ( !b.CbComposed ) return s;
		uint hash = BiomeComposition.CellHash( layer, x, y, z, b.CbSeed );
		var p = BiomeComposition.Candidate( layer, x, y, z, hash );
		if ( !BiomeComposition.InShell( layer, p, b.CbRadius ) || p.Length < 1f ) return s;
		if ( Random.Float( hash + 3u ) >= BiomeComposition.Occupancy( layer ) ) return s;
		var d = p.Normal;
		var up = d;
		var right = BiomeComposition.Right( up );
		var forward = BiomeComposition.Forward( up );
		// Every raw-ground read of a site goes through one Raw call in a rolled loop: each Raw call site inlines the whole
		// planet generator into the shader, and ~15 of them per site (times every SiteAt / BaseSite call site) made the
		// bake and canopy shaders take 10+ minutes to compile. Taps: the centre, four 2 m away (slope, as RawSite), four
		// 6 m away (the approach's downhill).
		var f0 = Vector4.Zero;
		float sx = 0f, sz = 0f, gx = 0f, gz = 0f;
		for ( int i = 0; i < Loop.Rolled( 9 ); i++ )
		{
			int tap = (i + 3) % 4;
			float sign = (tap & 1) == 0 ? 1f : -1f;
			var axis = tap < 2 ? right : forward;
			var dir = i == 0 ? d : normalize( up * b.CbRadius + axis * ((i <= 4 ? 2f : 6f) * sign) );
			var raw = Raw( b, dir );
			if ( i == 0 ) f0 = raw;
			else if ( i <= 4 ) { if ( tap < 2 ) sx += raw.x * sign; else sz += raw.x * sign; }
			else { if ( tap < 2 ) gx += raw.x * sign; else gz += raw.x * sign; }
		}
		var site = new VegetationSite();
		site.Direction = d;
		site.Height = f0.x;
		site.Moisture = f0.y;
		site.Mountain = f0.z;
		var slope2 = new Vector2( sx, sz ) / 4f;
		site.Slope = 1f - 1f / sqrt( 1f + dot( slope2, slope2 ) );
		site.Radius = b.CbRadius;
		site.Seed = b.CbSeed;
		site.AuthoredLand = b.CbAuthored;
		int biome = DominantBiomeOf( b, f0, d, site );
		int kit = BiomeKits.Pick( layer, biome, site.Height, Random.Float( hash + 4u ) );
		if ( kit < 0 ) return s;
		var shape = BiomeKits.KitShape[kit];
		var foot = BiomeKits.KitFootprint[kit];
		int flags = BiomeKits.KitFlags[kit];
		bool shore = (flags & BiomeKits.FlagShore) != 0;
		bool ridge = (flags & BiomeKits.FlagRidge) != 0;
		bool landing = (flags & BiomeKits.FlagLanding) != 0;
		if ( site.Height < shape.y || site.Height > shape.z || site.Slope > shape.w ) return s;
		float clearing = shape.x * mix( 0.92f, 1.08f, Random.Float( hash + 5u ) );
		// Face the approach: downhill (towards the water on a shore), never rolled against the terrain.
		var downhill = -new Vector2( gx, gz );
		float yaw = Random.Float( hash + 6u ) * 6.2831853f;
		if ( downhill.Length > 0.05f ) yaw = atan( downhill.x, downhill.y ) + (Random.Float( hash + 7u ) - 0.5f) * 0.35f;
		s.CsDirection = d;
		s.CsYaw = yaw;
		s.CsRadius = clearing;
		// The site's own taps, again through one Raw call: water ahead 9..27 m and dry land behind (a shore kit), the 55 m
		// ring a ridge kit stands proud of, the flatten ring, and the landing spot (the kit's anchor, else the flattest of
		// three spots on the approach side outside the clearing).
		var anchor = BiomeKits.KitAnchors[kit];
		bool anchored = abs( anchor.x ) + abs( anchor.y ) > 0.01f;
		float ground = shore ? max( site.Height, 0.7f ) : site.Height;
		bool wet = false;
		float behind = 1e9f, around = 0f, deviation = 0f, best = 1e9f;
		var landingDirection = d;
		float landingGround = ground;
		for ( int i = 0; i < Loop.Rolled( 17 ); i++ )
		{
			float lx = 0f, lz = 0f;
			if ( i < 4 ) { if ( !shore ) continue; lz = i < 3 ? (i + 1) * 9f : -clearing; }
			else if ( i < 8 ) { if ( !ridge ) continue; lx = cos( (i - 4) * 1.5707963f ) * 55f; lz = sin( (i - 4) * 1.5707963f ) * 55f; }
			else if ( i < 14 ) { if ( foot.y <= 0f ) continue; lx = cos( (i - 8) * 1.0471976f ) * foot.y; lz = sin( (i - 8) * 1.0471976f ) * foot.y; }
			else
			{
				if ( !landing || (anchored && i > 14) ) continue;
				float angle = 3.14159265f + (float)(i - 15) * 0.7f;
				lx = anchored ? anchor.x : sin( angle ) * (clearing + 16f);
				lz = anchored ? anchor.y : cos( angle ) * (clearing + 16f);
			}
			var dir = BiomeComposition.LocalToDirection( s, b.CbRadius, lx, lz );
			float h = Raw( b, dir ).x;
			if ( i < 3 ) { if ( h < -0.3f ) wet = true; }
			else if ( i == 3 ) behind = h;
			else if ( i < 8 ) around += h;
			else if ( i < 14 ) { if ( !(shore && h < 0f) ) deviation = max( deviation, abs( h - ground ) ); }
			else if ( anchored ) { landingDirection = dir; landingGround = max( h, 0.8f ); }
			else
			{
				float cost = abs( h - ground ) + (h < 0.8f ? 100f : 0f);
				if ( cost < best ) { best = cost; landingDirection = dir; landingGround = max( h, 0.8f ); }
			}
		}
		if ( shore && (!wet || behind < 0.6f) ) return s;
		if ( ridge && site.Height - around * 0.25f < 3f ) return s;
		// The flatten ring may not move the ground by more than the footprint allows.
		if ( foot.y > 0f && deviation > foot.w ) return s;
		if ( BiomeComposition.AuthoredNear( b, d, clearing + (layer == BiomeComposition.Formations ? 4f : 40f) ) ) return s;
		s.CsValid = true;
		s.CsLayer = layer;
		s.CsKit = kit;
		s.CsBiome = biome;
		s.CsGround = ground;
		s.CsSlope = site.Slope;
		s.CsSeed = hash;
		s.CsLanding = landing ? landingDirection : d;
		s.CsLandingGround = landing ? landingGround : ground;
		return s;
	}

	/// <summary>The site of a layer's cell (Valid = false: nothing there). Decided on the raw geography, so the
	/// terraformed map, the drawer and every query agree on it. Higher tiers come first: a candidate whose clearing
	/// would touch a higher tier's site (plus a gap) gives way.</summary>
	public static CompositionSite SiteAt( ComposeBody b, int layer, int x, int y, int z )
	{
		// k = 0: the cell's own site; k >= 1: the higher tiers' candidates around it (tier (k - 1) / 8, corner (k - 1) % 8).
		// One BaseSite call site for all of them (each call site inlines the site judgement and its terrain reads).
		var s = new CompositionSite();
		s.CsValid = false;
		var p = Vector3.Zero;
		float gap = layer == BiomeComposition.Formations ? 3f : 30f;
		for ( int k = 0; k < Loop.Rolled( 1 + BiomeComposition.LayerCount * 8 ); k++ )
		{
			int tier = layer, cx = x, cy = y, cz = z;
			float distance = 0f;
			if ( k > 0 )
			{
				tier = (k - 1) / 8;
				if ( tier >= layer ) break;
				int corner = (k - 1) % 8;
				var base0 = floor( p / BiomeComposition.CellSize( tier ) - 0.5f );
				cx = (int)base0.x + (corner & 1); cy = (int)base0.y + ((corner >> 1) & 1); cz = (int)base0.z + (corner >> 2);
				var c = BiomeComposition.Candidate( tier, cx, cy, cz, BiomeComposition.CellHash( tier, cx, cy, cz, b.CbSeed ) );
				if ( !BiomeComposition.InShell( tier, c, b.CbRadius ) ) continue;
				distance = (c.Normal - s.CsDirection).Length * b.CbRadius;
				if ( distance > BiomeComposition.Reach( tier ) + s.CsRadius + gap ) continue;
			}
			var t = BaseSite( b, tier, cx, cy, cz );
			if ( k == 0 )
			{
				s = t;
				if ( !s.CsValid || layer == 0 ) return s;
				p = s.CsDirection * b.CbRadius;
				continue;
			}
			if ( t.CsValid && distance < t.CsRadius + s.CsRadius + gap ) { s.CsValid = false; return s; }
		}
		return s;
	}

	public static bool RoadOnLand( ComposeBody b, CompositionSite a, CompositionSite c )
	{
		for ( int i = 1; i < Loop.Rolled( 4 ); i++ )
			if ( Raw( b, normalize( mix( a.CsLanding, c.CsLanding, i * 0.25f ) ) ).x < 0.7f ) return false;
		return true;
	}
}
