using static Sandbox.Gpu.Glsl;

public static class LavaIds
{
	public const uint Blocks = 720000u, Rack = 720200u;
}

/// <summary>
/// A built thing of the foundry that moves. A block is one of the pool LavaDrop deals from: it takes the mesh of its
/// shape and turn from the rack (tools/scene-lava.mjs), is out of sight until it falls, comes down where the dropper
/// has it with a wobble that settles before it lands, squashes and springs as it comes to rest, and stays where it
/// lies; one the lava has covered is put away. It is painted here by where on the mesh a pixel is: the top in its
/// kind's colour, lighter the higher it rests, lit by the room and giving off only a little of its own, the rim of each cell's top paler, every wall the same dark
/// stripe under a pale band, so that a layer of the pile is a stripe to count; whatever of it is near the lava's
/// surface glows, white at the line itself. The surface is one sheet kept at Lava.Level, molten and slowly flowing,
/// and a curtain where it runs off the building's open edges; a channel or a crucible's fill is the same metal. The
/// grating is the floor before the lava comes: its holes are cut here. The lava's own lamps ride over its surface, a
/// crucible sways on its chain, and a spare block hangs from the crane's spreader, painted as the pool's are. When the storey breaks the lava drains away, the pile and the grating fall apart
/// from the middle outward and whatever stands on the wings is thrown up and out.
/// Test stages a pile without the dropper or the rules: the first Test blocks lie as the scene staged them (Staged),
/// the next one falls and lands every TestFall seconds; TestLevel is where the lava stands, TestBroke how long ago
/// the storey broke.
/// </summary>
[Title( "Lava piece" ), Category( "Party" ), Icon( "view_in_ar" ), Order( 36 )]
public sealed class LavaPiece : GpuComponent
{
	public const int Block = 0, Surface = 1, Curtain = 2, Grate = 3, Thrown = 4, Heavy = 5, Glow = 6, Hung = 7, Molten = 8, Spare = 9;
	public const float Chute = 17f, Wave = 0.9f, GoneAfter = 1.5f, Kick = 5.6f, Fling = 3.4f, Least = -1.05f, Fall = 6f;
	public const float Lift = 0.022f, LiftTo = 0.16f, Gain = 0.045f, Seam = 0.78f, Wall = 0.4f, Band = 0.3f, Foot = 0.07f, Shine = 0.5f, Bevel = 0.45f, Gloss = 0.16f, Vivid = 1.5f, Mirror = 0.55f, MirrorHigh = 3.2f;
	[Property] public int Kind { get; set; }
	[Property] public int Index { get; set; }
	/// <summary>For pictures: where the scene's made-up pile has this block: its corner's cell x, its layer, its corner's cell z, its kind * 4 + its turn.</summary>
	[Property] public Vector4 Staged { get; set; }
	/// <summary>A lamp of the lava's rides this far over its surface, never lower than Low over the floor.</summary>
	[Property] public float Over { get; set; } = 1.5f;
	[Property] public float Low { get; set; } = 0.7f;
	/// <summary>A hung thing sways this many degrees about its origin.</summary>
	[Property] public float Swing { get; set; }
	/// <summary>For pictures: this many blocks of the made-up pile lie at rest and the next one falls (0: the dropper's own).</summary>
	[Property] public int Test { get; set; }
	[Property] public float TestFall { get; set; } = 3f;
	[Property] public float TestLevel { get; set; } = -1f;
	/// <summary>For pictures: the storey is held this long after it broke (0: off).</summary>
	[Property] public float TestBroke { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;

	/// <summary>How many cells a shape reaches along x and z.</summary>
	public static Vector2 Reach( int shape )
	{
		float x = 0f, z = 0f;
		for ( int c = 0; c < 4; c++ ) { x = max( x, LavaTable.StepX[shape * 4 + c] ); z = max( z, LavaTable.StepZ[shape * 4 + c] ); }
		return new Vector2( x + 1f, z + 1f );
	}
	/// <summary>The middle of a block's footprint on the floor.</summary>
	public static Vector2 Middle( Vector4 piece )
	{
		var reach = Reach( clamp( (int)floor( piece.w + 0.5f ), 0, LavaTable.Kinds * LavaTable.Turns - 1 ) );
		return new Vector2( (piece.x - LavaTable.N * 0.5f + reach.x * 0.5f) * LavaTable.Cell, (piece.z - LavaTable.N * 0.5f + reach.y * 0.5f) * LavaTable.Cell );
	}
	/// <summary>When the breaking's wave reaches a spot on the floor, in seconds of it.</summary>
	public static float Reaches( Vector2 at ) => Wave * clamp( length( at ) / 18f, 0f, 1f );

	static float Grain( float x, float z ) => Random.Float( Random.Hash( (uint)(int)(x + 4096f), (uint)(int)(z + 4096f) ) );
	static float Noise( Vector2 p )
	{
		float ix = floor( p.x ), iz = floor( p.y ), fx = p.x - ix, fz = p.y - iz;
		float wx = fx * fx * (3f - 2f * fx), wz = fz * fz * (3f - 2f * fz);
		return mix( mix( Grain( ix, iz ), Grain( ix + 1f, iz ), wx ), mix( Grain( ix, iz + 1f ), Grain( ix + 1f, iz + 1f ), wx ), wz );
	}
	/// <summary>How hot the metal is at a spot of its surface, 0 crust .. 1 white: plates of crust drifting on bright veins.</summary>
	public static float Heat( Vector2 at, float now )
	{
		var q = (at - new Vector2( 0.7071f, 0.7071f ) * (now * 0.6f)) * 0.21f;
		float turn = Noise( q * 0.5f + new Vector2( now * 0.035f, 0f ) );
		float cells = Noise( q + new Vector2( turn * 1.6f, -turn * 1.2f ) );
		float open = 0.5f + 0.5f * sin( now * 0.7f + turn * 12f );
		float cracks = pow( 1f - abs( 2f * cells - 1f ), mix( 16f, 5f, open ) );
		float swell = smoothstep( 0.5f, 0.95f, Noise( q * 0.45f - new Vector2( 0f, now * 0.06f ) ) ) * (0.7f + 0.3f * sin( now * 1.3f + at.x * 0.3f + at.y * 0.2f ));
		return clamp( 0.2f + 0.5f * cracks + 0.4f * swell, 0f, 1f );
	}
	/// <summary>The metal's own light at a heat.</summary>
	public static Vector3 Metal( float heat )
	{
		var crust = new Vector3( 0.3f, 0.03f, 0.005f ); var red = new Vector3( 0.95f, 0.11f, 0.01f ); var orange = new Vector3( 1.9f, 0.5f, 0.035f ); var white = new Vector3( 2.5f, 1.35f, 0.32f );
		return heat < 0.3f ? mix( crust, red, heat / 0.3f ) : heat < 0.65f ? mix( red, orange, (heat - 0.3f) / 0.35f ) : mix( orange, white, (heat - 0.65f) / 0.35f );
	}

	Vector4 Told( LavaDrop drop ) => Test > 0 || Kind == Spare ? Staged : drop.IsValid() && drop.Set ? drop.Piece[clamp( Index, 0, LavaTable.Pieces - 1 )] : Vector4.Zero;
	float Stands( Lava lava ) => Test > 0 || TestLevel > -1f ? TestLevel : lava.IsValid() && lava.Set ? lava.Level : -1f;

	void Hide( Vector3 at )
	{
		WorldPosition = Isl.ToSbox( new Vector3( at.x, Party.Level( Party.Lava) - 600f, at.z ) );
		WorldScale = new Vector3( 0.004f, 0.004f, 0.004f );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Party.Lava && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Lava || (party.Floor == Party.Lava && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !Started )
		{
			Started = true;
			Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? GoneAfter + 1f : 0f;
		}
		float now = party.Clock, dt = min( Time.Delta, 0.05f ), ground = Party.Level( Party.Lava );
		uint h = Random.Hash( (uint)ComponentIndex, 1291u );
		var lava = Scene.First<Lava>();
		var drop = Scene.First<LavaDrop>();
		float level = Stands( lava ), broke = TestBroke > 0f ? TestBroke : gone ? (breaking ? party.Since : 9f) : 0f;
		var up = normalize( Isl.DirToSbox( new Vector3( 0f, 1f, 0f ) ) );

		if ( Kind == Surface || Kind == Curtain || Kind == Glow )
		{
			float stands = max( level, Least ) - 0.5f * FloorPiece.Gravity * broke * broke;
			if ( Kind == Glow ) { WorldPosition = Isl.ToSbox( new Vector3( Home.x, ground + max( max( stands + Over, Low ), -20f ), Home.z ) ); return; }
			if ( broke > 1.6f || (Kind == Curtain && level < 0.03f) ) { Hide( Home ); return; }
			WorldPosition = Isl.ToSbox( new Vector3( Home.x, ground + stands, Home.z ) );
			WorldRotation = Rest; WorldScale = Size;
			return;
		}

		var spot = new Vector2( Home.x, Home.z );
		var at = Home; var turn = Rest; var size = Size;
		bool shown = true, falls = Kind == Block || Kind == Grate || Kind == Molten;
		if ( Kind == Block )
		{
			var piece = Told( drop );
			int doing = LavaDrop.None;
			float lands = -10f, under = piece.y * LavaTable.Layer;
			if ( Test > 0 )
			{
				float part = fract( now / max( TestFall, 0.5f ) );
				if ( Index < Test ) doing = LavaDrop.Resting;
				else if ( Index == Test && part >= 0.2f )
				{
					doing = part < 0.6f ? LavaDrop.Falling : LavaDrop.Resting;
					lands = now + (0.6f - part) * TestFall;
					if ( part < 0.6f ) { float fell = (part - 0.2f) / 0.4f; under = mix( Chute, under, fell * fell ); }
				}
			}
			else if ( drop.IsValid() && drop.Set )
			{
				var told = drop.PieceIs[clamp( Index, 0, LavaTable.Pieces - 1 )];
				doing = (int)floor( told.x + 0.5f ); lands = told.z;
				if ( doing == LavaDrop.Falling ) under = told.w;
			}
			var middle = Middle( piece );
			spot = middle;
			at = new Vector3( middle.x, ground + under, middle.y );
			turn = Rest; size = new Vector3( 1f, 1f, 1f );
			shown = doing == LavaDrop.Falling || doing == LavaDrop.Resting || doing == LavaDrop.Sunk;
			if ( doing != LavaDrop.Falling && under + LavaTable.Layer < level - 0.15f && broke <= 0f ) shown = false;
			if ( shown ) RevGl.rvWear( sgEntitySlot( LavaIds.Blocks + (uint)Index ), sgEntitySlot( LavaIds.Rack + (uint)clamp( (int)floor( piece.w + 0.5f ), 0, LavaTable.Kinds * LavaTable.Turns - 1 ) ) );
			if ( doing == LavaDrop.Falling )
			{
				float left = max( lands - now, 0f ), sway = smoothstep( 0.12f, 0.7f, left ), spin = 6.2832f * Random.Float( h + 7u );
				var rock = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0f, sin( spin ) ) ) );
				turn = Rotation.FromAxis( rock, sin( now * 7.5f + spin ) * 4.5f * sway ) * Rest;
			}
			else if ( doing == LavaDrop.Resting )
			{
				float rested = max( now - lands, 0f ), spring = exp( -9f * rested ) * cos( 24f * rested );
				size = new Vector3( 1f + 0.07f * spring, 1f - 0.2f * spring, 1f + 0.07f * spring );
			}
		}
		if ( Kind == Hung || (Kind == Molten && Swing > 0f) )
		{
			float phase = Home.x * 0.7f + Home.z * 0.3f;
			var along = normalize( Isl.DirToSbox( new Vector3( 1f, 0f, 0f ) ) ); var across = normalize( Isl.DirToSbox( new Vector3( 0f, 0f, 1f ) ) );
			turn = Rotation.FromAxis( along, sin( now * 0.9f + phase ) * Swing ) * Rotation.FromAxis( across, cos( now * 0.7f + phase ) * Swing * 0.6f ) * Rest;
		}

		float starts = falls ? Party.Loosens( spot ) + (Random.Float( h ) - 0.5f) * 0.16f + (Kind == Block ? 0.03f * (at.y - ground) : 0f) : Reaches( spot ) * 0.85f + Random.Float( h ) * 0.1f + (Kind == Heavy || Kind == Hung || Kind == Spare ? 0.12f : 0f);
		if ( TestBroke > 0f ) Loose = max( TestBroke - starts, 0f );
		else if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		float after = falls ? FloorPiece.GoneAfter : GoneAfter;
		if ( !shown || Loose >= after ) { Hide( at ); return; }
		if ( Loose <= 0f )
		{
			float tremble = breaking || TestBroke > 0f ? sin( now * 70f + Random.Float( h + 1u ) * 6f ) * 0.025f * clamp( broke / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( at + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = turn; WorldScale = size;
			return;
		}
		float far = length( spot ), round = 6.2832f * Random.Float( h + 2u );
		var axis = normalize( Isl.DirToSbox( new Vector3( cos( round ), 0.3f, -sin( round ) ) ) );
		if ( falls )
		{
			var outward = far > 0.3f ? new Vector3( spot.x, 0f, spot.y ) / far : new Vector3( sin( round ), 0f, cos( round ) );
			WorldPosition = Isl.ToSbox( at + outward * (Loose * 0.9f) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
			WorldRotation = Rotation.FromAxis( axis, Loose * (60f + 120f * Random.Float( h + 3u )) ) * turn;
			WorldScale = size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
			return;
		}
		float weight = Kind == Heavy || Kind == Hung || Kind == Spare ? 0.45f : 1f;
		float bearing = (far > 0.3f ? atan( spot.x, spot.y ) : round) + (Random.Float( h + 3u ) - 0.5f) * 1.1f;
		var away = new Vector3( sin( bearing ), 0f, cos( bearing ) );
		float kick = Kick * weight * (0.7f + 0.6f * Random.Float( h + 4u )), fling = Fling * weight * (0.5f + Random.Float( h + 5u ));
		WorldPosition = Isl.ToSbox( at + away * (fling * Loose) + new Vector3( 0f, kick * Loose - 0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( axis, Loose * weight * (70f + 120f * Random.Float( h + 6u )) ) * turn;
		WorldScale = size * (1f - smoothstep( 0.8f, GoneAfter, Loose ));
	}

	[Draw]
	Color Painted( in Surface s )
	{
		if ( Kind == Thrown || Kind == Heavy || Kind == Hung || Kind == Glow ) return Lighting.Standard( s );
		var party = Scene.First<Party>();
		float now = party.IsValid() ? party.Clock : 0f, ground = Party.Level( Party.Lava );
		var p = Isl.FromSbox( s.Position );
		var pool = Scene.First<Lava>();
		float level = Stands( pool );
		if ( pool.IsValid() && pool.Broke ) { float fell = now - pool.BrokeAt; level -= 0.5f * FloorPiece.Gravity * fell * fell; }
		if ( Kind == Grate )
		{
			if ( s.Uv.x < 0.6f )
			{
				float mx = s.Uv.x * 8f, mz = s.Uv.y * 8f;
				float cx = fract( mx * 0.5f ) * 2f, cz = fract( mz * 0.5f ) * 2f;
				bool inside = cx > 0.14f && cx < 1.86f && cz > 0.14f && cz < 1.86f;
				float gx = fract( (cx - 0.14f) / 0.43f ) * 0.43f, gz = fract( (cz - 0.14f) / 0.43f ) * 0.43f;
				if ( inside && gx > 0.055f && gx < 0.375f && gz > 0.055f && gz < 0.375f ) Render.Discard();
				if ( Render.IsDepthPass ) return Color.White;
				float warm = (1.6f + 1.6f * clamp( 1f + level, 0f, 1f )) * (0.85f + 0.15f * sin( now * 2.2f + mx * 0.7f + mz * 0.5f ));
				var steel = inside ? new Vector3( 0.085f, 0.08f, 0.078f ) : new Vector3( 0.16f, 0.15f, 0.14f );
				return Lighting.Standard( s with { Albedo = steel, Emissive = new Vector3( 1f, 0.3f, 0.04f ) * (0.1f * warm) } );
			}
			if ( Render.IsDepthPass ) return Color.White;
			return Lighting.Standard( s with { Emissive = new Vector3( 1f, 0.3f, 0.04f ) * 0.05f } );
		}
		if ( Kind == Surface || Kind == Molten )
		{
			if ( Render.IsDepthPass ) return Color.White;
			float heat = Heat( new Vector2( p.x, p.z ), now );
			if ( Kind == Molten ) heat = clamp( heat * 0.6f + 0.55f, 0f, 1f );
			else if ( level < 0f ) heat = clamp( heat * 0.6f + 0.45f + 0.08f * sin( now * 2.2f ), 0f, 1f );
			else
			{
				var pile = Scene.First<LavaDrop>();
				float fx = p.x / LavaTable.Cell + LavaTable.N * 0.5f, fz = p.z / LavaTable.Cell + LavaTable.N * 0.5f;
				if ( Test <= 0 && pile.IsValid() && pile.Set && fx > 0f && fz > 0f && fx < LavaTable.N && fz < LavaTable.N )
				{
					int ix = (int)floor( fx ), iz = (int)floor( fz );
					float lx = fx - ix, lz = fz - iz, shore = 9f;
					if ( ix + 1 < LavaTable.N && pile.Top[ix + 1 + iz * LavaTable.N] * LavaTable.Layer > level ) shore = min( shore, 1f - lx );
					if ( ix > 0 && pile.Top[ix - 1 + iz * LavaTable.N] * LavaTable.Layer > level ) shore = min( shore, lx );
					if ( iz + 1 < LavaTable.N && pile.Top[ix + (iz + 1) * LavaTable.N] * LavaTable.Layer > level ) shore = min( shore, 1f - lz );
					if ( iz > 0 && pile.Top[ix + (iz - 1) * LavaTable.N] * LavaTable.Layer > level ) shore = min( shore, lz );
					heat = clamp( heat + 0.5f * (1f - smoothstep( 0f, 0.4f, shore )) * (0.75f + 0.25f * sin( now * 3f + fx + fz )), 0f, 1f );
				}
			}
			return Lighting.Standard( s with { Albedo = new Vector3( 0.03f, 0.008f, 0.004f ), Emissive = Metal( heat ) } );
		}
		if ( Kind == Curtain )
		{
			var faces = Isl.DirFromSbox( s.Normal );
			float along = abs( faces.x ) > abs( faces.z ) ? p.z : p.x, down = max( ground + level - p.y, 0f );
			float reach = Fall * (0.5f + 0.5f * Noise( new Vector2( along * 0.8f, now * 0.35f ) ));
			if ( down > reach ) Render.Discard();
			if ( Render.IsDepthPass ) return Color.White;
			float streak = Noise( new Vector2( along * 1.7f, down * 0.45f - now * 2.6f ) ), run = Noise( new Vector2( along * 4.5f + 9f, down * 0.8f - now * 4.2f ) );
			float heat = clamp( (0.45f + 0.5f * streak + 0.3f * run) * (1f - 0.6f * smoothstep( 0f, reach, down )), 0f, 1f );
			return Lighting.Standard( s with { Albedo = new Vector3( 0.03f, 0.008f, 0.004f ), Emissive = Metal( heat ) } );
		}

		if ( Render.IsDepthPass ) return Color.White;
		var piece = Told( Scene.First<LavaDrop>() );
		int kind = clamp( (int)floor( piece.w * 0.25f + 0.01f ), 0, LavaTable.Kinds - 1 );
		var paint = new Vector3( pow( LavaTable.Tone[kind * 3], 2.2f ), pow( LavaTable.Tone[kind * 3 + 1], 2.2f ), pow( LavaTable.Tone[kind * 3 + 2], 2.2f ) );
		float grey = dot( paint, new Vector3( 0.3f, 0.59f, 0.11f ) );
		paint = max( mix( new Vector3( grey, grey, grey ), paint, Vivid ), Vector3.Zero ) * 1.25f;
		float layer = max( piece.y, 0f ), u = s.Uv.x, v = s.Uv.y;
		var top = mix( paint, new Vector3( 1f, 1f, 1f ), min( Lift * layer, LiftTo ) ) * (1.1f + Gain * layer);
		if ( u > 0.125f && u < 0.25f ) top = mix( top, new Vector3( 1f, 1f, 1f ), 0.16f ) * 1.1f;
		var cell = fract( new Vector2( p.x, p.z ) / LavaTable.Cell ) - new Vector2( 0.5f, 0.5f );
		float edged = smoothstep( 0.3f, 0.47f, max( abs( cell.x ), abs( cell.y ) ) ), facing = abs( cell.x ) > abs( cell.y ) ? -sign( cell.x ) : -sign( cell.y );
		float sweep = pow( max( 1f - abs( fract( (cell.x - cell.y) * 0.5f + p.x * 0.07f - now * 0.22f ) * 2f - 1f ) * 5f, 0f ), 2f );
		var albedo = top * (1f + Bevel * edged * facing + 0.16f * (-cell.x - cell.y)) + new Vector3( 1f, 1f, 1f ) * (Gloss * sweep);
		float shine = u > 0.125f && u < 0.25f ? Shine * 2.1f : Shine;
		if ( u >= 0.5f )
		{
			float across = (u - 0.5f) * 2f, edge = smoothstep( 0f, 0.035f, min( across, 1f - across ) );
			var pale = mix( paint, new Vector3( 1f, 0.96f, 0.86f ), 0.82f );
			albedo = v > 1f - Band ? pale : paint * Wall;
			if ( v < Foot ) albedo = paint * 0.1f;
			albedo *= 0.55f + 0.45f * edge;
			shine = v > 1f - Band ? Shine * 1.3f : Shine * 0.6f;
		}
		else if ( u >= 0.25f ) albedo = top * Seam;
		float over = p.y - ground - level;
		float near = level > Least + 0.01f ? exp( -max( over, 0f ) / 0.45f ) : 0f, line = level > Least + 0.01f ? 1f - smoothstep( 0.03f, 0.1f, abs( over ) ) : 0f;
		float molten = level > Least + 0.01f ? 1f : 0.3f, lifted = exp( -max( over, 0f ) / MirrorHigh );
		var mirrored = new Vector3( 1f, 0.4f, 0.07f ) * (Mirror * molten * lifted * (u >= 0.5f ? 0.25f + 0.75f * (1f - v) : u > 0.125f && u < 0.25f ? 0.3f : 0.08f));
		var glow = albedo * shine + mirrored * (0.4f + 0.6f * albedo) + new Vector3( 0.9f, 0.14f, 0.012f ) * (near * near) + new Vector3( 1.8f, 1.1f, 0.35f ) * line;
		return Lighting.Standard( s with { Albedo = albedo * (1f - 0.55f * near), Emissive = glow } );
	}
}
