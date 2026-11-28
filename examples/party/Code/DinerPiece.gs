using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of the diner's models, put where the Diner's ledgers have it. A layer (Index is its row in Diner.Piece; its
/// mesh, from tools/scene-diner.mjs, is 3 m across with its underside at its origin) is out of sight while Away.
/// Falling, it drops from Diner.FallFrom to the floor over Diner.FallSeconds, stretched and rocking less the nearer
/// it is; Loose, it lies flat where the ledger has it, squashing and springing when it comes to rest; Held, its far
/// edge drags on the floor and the edge by its holder is up in the hands; Stacked, it sits on its seat's plate at its
/// height, popping as it goes on, and shakes while anyone pries that plate, the top layer most, coming up as the
/// prying nears its end. A plate and its rim (Index is the seat) are there for every seat in the match; the rim's
/// material is the seat's colour (Party.Colour, in tools/scene-diner.mjs). When the storey breaks everything goes with the floor.
/// </summary>
[Title( "Diner piece" ), Category( "Party" ), Icon( "lunch_dining" ), Order( 28 )]
public sealed class DinerPiece : GpuComponent
{
	public const int Layer = 0, Dish = 1, Rim = 2;
	public const float PlateTop = 0.05f, Carried = 0.3f, Dropped = 0.6f;
	[Property] public int Kind { get; set; }
	[Property] public int Index { get; set; }
	/// <summary>For pictures: the layers without the rules. 1: a round under way (plates part built, each seat dragging its next layer, others loose, one of each wave falling again and again); 2: every burger whole, the even seats' top bun pried, the odd seats' going on again and again; 3: every layer loose in rows, a kind a row.</summary>
	[Property] public int Test { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;

	static int Built( int seat ) => 1 + seat * 3 % 5;

	Vector4 Staged( Party party, float now )
	{
		int kind = Diner.KindOf( Index ), copy = Diner.CopyOf( Index ), built = Test == 2 ? Diner.Layers : Built( copy );
		uint h = Random.Hash( (uint)Index, 977u );
		if ( Test == 3 ) return new Vector4( (copy - 3.5f) * 3.2f, (kind - 2f) * 3.6f, 0f, Diner.Loose );
		if ( kind < built ) { var plate = Diner.Plate( copy ); return new Vector4( plate.x, plate.y, Diner.Stood( kind ), Diner.Stacked ); }
		if ( kind == built )
		{
			var holder = party.At[copy];
			return new Vector4( holder.x - sin( holder.w ) * Diner.Trails, holder.z - cos( holder.w ) * Diner.Trails, 0f, Diner.Held );
		}
		float turn = 6.2832f * Random.Float( h );
		if ( kind == built + 1 )
		{
			float far = Diner.DropRadius * sqrt( Random.Float( h + 1u ) ), into = mod( now + copy * 0.5f, 4f );
			return new Vector4( sin( turn ) * far, cos( turn ) * far, 0f, into < Diner.FallSeconds ? Diner.Falling : Diner.Loose );
		}
		float ring = 4f + 3f * Random.Float( h + 2u );
		return new Vector4( sin( turn ) * ring, cos( turn ) * ring, 0f, Diner.Loose );
	}

	Vector4 StagedIs( Party party, float now )
	{
		int kind = Diner.KindOf( Index ), copy = Diner.CopyOf( Index ), built = Test == 2 ? Diner.Layers : Built( copy );
		float heading = 6.2832f * Random.Float( Random.Hash( (uint)Index, 978u ) );
		if ( Test == 3 ) return new Vector4( -1f, 0f, 0f, heading );
		if ( kind < built ) return new Vector4( copy, Test == 2 && copy % 2 == 1 && kind == Diner.BunTop ? 2.5f * floor( now / 2.5f ) : 0f, 0f, heading );
		if ( kind == built ) return new Vector4( copy, 0f, 0f, party.At[copy].w );
		if ( kind == built + 1 )
		{
			float into = mod( now + copy * 0.5f, 4f ), lands = now - into + Diner.FallSeconds;
			return new Vector4( -1f, into < Diner.FallSeconds ? now - into : lands, lands, heading );
		}
		return new Vector4( -1f, 0f, 0f, heading );
	}

	float Pried( Diner diner, int seat, float now )
	{
		if ( Test > 0 ) return Test == 2 && seat % 2 == 0 ? fract( now / Diner.PrySeconds ) : 0f;
		float most = 0f;
		for ( int j = 0; j < Party.Max; j++ ) if ( (int)diner.Pry[j].x - 1 == seat ) most = max( most, max( diner.Pry[j].y, 0.02f ) );
		return most;
	}

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( Home.x, Party.Level( Party.Diner) - 600f, Home.z ) );
		WorldScale = new Vector3( 0.004f, 0.004f, 0.004f );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var diner = Scene.First<Diner>();
		bool live = party.IsValid() && party.Started;
		bool breaking = live && party.Floor == Party.Diner && party.Phase == Party.Break;
		bool gone = live && (party.Floor > Party.Diner || (party.Floor == Party.Diner && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results)));
		if ( !Started )
		{
			Started = true;
			Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? FloorPiece.GoneAfter + 1f : 0f;
		}
		if ( !live ) { if ( Kind == Layer ) Hide(); return; }

		float now = party.Clock, dt = min( Time.Delta, 0.05f ), wide = 1f, tall = 1f;
		uint h = Random.Hash( (uint)Index, 311u + (uint)Kind );
		bool shown = true;
		var at = Home; var turn = Rest;
		if ( Kind != Layer )
		{
			int owner = clamp( Index, 0, Party.Max - 1 );
			shown = party.State[owner] != Party.Absent;
		}
		else
		{
			bool staged = Test > 0 && party.Floor == Party.Diner, told = staged || (diner.IsValid() && diner.Set);
			var piece = staged ? Staged( party, now ) : told ? diner.Piece[Index] : Vector4.Zero;
			var its = staged ? StagedIs( party, now ) : told ? diner.PieceIs[Index] : Vector4.Zero;
			int state = (int)piece.w, seat = (int)its.x, kind = Diner.KindOf( Index );
			float since = its.y > 0f ? now - its.y : 9f, high = piece.z, heading = its.w, tilt = 0f;
			var spot = new Vector2( piece.x, piece.y ); var lean = new Vector2( sin( heading ), cos( heading ) );
			if ( state == Diner.Away ) shown = false;
			else if ( state == Diner.Falling )
			{
				float u = clamp( 1f - (its.z - now) / Diner.FallSeconds, 0f, 1f );
				high = Diner.FallFrom * (1f - u * u);
				tall = 1f + 0.18f * u; wide = 1f - 0.06f * u;
				tilt = 0.22f * (1f - u) * sin( now * 7f + Index );
			}
			else if ( state == Diner.Loose )
			{
				float spring = exp( -since * 6f ) * cos( since * 17f );
				tall = 1f - 0.4f * spring; wide = 1f + 0.2f * spring;
			}
			else if ( state == Diner.Held )
			{
				var holder = seat >= 0 && seat < Party.Max ? new Vector2( party.At[seat].x, party.At[seat].z ) : spot;
				float far = length( holder - spot );
				if ( far > 0.05f ) lean = (holder - spot) / far;
				tilt = Carried * smoothstep( 0f, 0.2f, since ) * (1f + 0.12f * sin( now * 11f + Index ));
				high += sin( tilt ) * Diner.Wide;
				heading += 0.05f * sin( now * 8f + Index );
			}
			else
			{
				if ( seat >= 0 && seat < Party.Max ) spot = Diner.Plate( seat ) + new Vector2( Random.Float( h + 5u ) - 0.5f, Random.Float( h + 6u ) - 0.5f ) * 0.14f;
				float spring = exp( -since * 7f ) * cos( since * 19f ), pried = seat >= 0 && seat < Party.Max ? Pried( diner, seat, now ) : 0f;
				bool top = kind == (Test == 1 ? Built( seat ) : Test > 0 ? Diner.Layers : diner.Height[clamp( seat, 0, Party.Max - 1 )]) - 1;
				tall = 1f - 0.35f * spring; wide = 1f + 0.18f * spring;
				high += PlateTop + Dropped * (1f - smoothstep( 0f, 0.1f, since ));
				if ( pried > 0f )
				{
					float shake = top ? 1f : 0.25f;
					tilt = shake * (0.04f + 0.1f * pried) * sin( now * 26f + kind );
					lean = new Vector2( sin( now * 3f ), cos( now * 3f ) );
					heading += shake * 0.05f * pried * sin( now * 31f );
					if ( top ) high += 0.3f * pried;
				}
			}
			at = new Vector3( spot.x, Party.Level( Party.Diner ) + high, spot.y );
			var up = normalize( Isl.DirToSbox( new Vector3( 0f, 1f, 0f ) ) );
			var over = normalize( Isl.DirToSbox( new Vector3( -lean.y, 0f, lean.x ) ) );
			turn = Rotation.FromAxis( over, tilt * 57.29578f ) * Rotation.FromAxis( up, heading * 57.29578f ) * Rest;
		}

		float starts = Party.Loosens( new Vector2( at.x, at.z ) ) + (Random.Float( h + 3u ) - 0.5f) * 0.16f;
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( !shown || Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		var size = new Vector3( Size.x * wide, Size.y * wide, Size.z * tall );
		float spin = 6.2832f * Random.Float( h + 1u );
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( now * 70f + spin ) * 0.02f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( at + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = turn; WorldScale = size;
			return;
		}
		float out0 = length( new Vector2( at.x, at.z ) );
		var away = out0 > 0.3f ? new Vector3( at.x, 0f, at.z ) / out0 : new Vector3( sin( spin ), 0f, cos( spin ) );
		var tumble = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( at + away * (Loose * 0.9f) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( tumble, Loose * (80f + 150f * Random.Float( h + 4u )) ) * turn;
		WorldScale = size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}
}
