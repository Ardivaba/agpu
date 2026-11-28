using static Sandbox.Gpu.Glsl;

/// <summary>
/// A built thing of the dirt track that the course carries past: a plate of the dirt itself, a run of fence, a mound,
/// a patch of mud, the start gate, a distance board, a block of the grandstand. Each stands At metres along the
/// course, Up over the storey's floor and Across the track, and is put every frame where Moto.Scroll has it (x = At -
/// Rate * Scroll: the track and its fences at the course's own speed, the grandstand behind them slower); one that
/// comes round again does so Every metres. The scene keeps those that start out of sight shrunk under the floor. It is
/// seen while it lies between Low and High, and out past the building's edge only while the race is on: there the
/// course rises into place as the round is introduced. When the storey breaks, the dirt's plates fall as a floor's do
/// and everything standing on them is thrown up and outward by a wave from the middle.
/// </summary>
[Title( "Moto piece" ), Category( "Party" ), Icon( "terrain" ), Order( 34 )]
public sealed class MotoPiece : GpuComponent
{
	public const int Ground = 0, Thrown = 1, Heavy = 2;
	public const float Edge = 13f, Wave = 0.9f, GoneAfter = 1.5f, Kick = 5.6f, Fling = 3.4f, Rises = 0.8f, Sunk = 9f;
	[Property] public int Kind { get; set; }
	/// <summary>Metres along the course of its own origin.</summary>
	[Property] public float At { get; set; }
	[Property] public float Up { get; set; }
	[Property] public float Across { get; set; }
	/// <summary>How far it reaches behind and ahead of its origin along the course.</summary>
	[Property] public float From { get; set; }
	[Property] public float To { get; set; }
	/// <summary>It comes round again this often (0: it passes once); Around is the middle of the stretch it wraps in.</summary>
	[Property] public float Every { get; set; }
	[Property] public float Around { get; set; }
	[Property] public float Rate { get; set; } = 1f;
	[Property] public float Low { get; set; } = -22f;
	[Property] public float High { get; set; } = 22.5f;
	/// <summary>For pictures: the course scrolls at this many metres a second from TestFrom, without the rules (a round that starts already breaking is caught TestFrom metres along).</summary>
	[Property] public float TestScroll { get; set; }
	[Property] public float TestFrom { get; set; }
	/// <summary>For pictures: the piece is held this long after it came loose (0: off).</summary>
	[Property] public float TestThrown { get; set; }
	[Local] public bool Started;
	[Local] public Rotation Rest;
	[Local] public Vector3 Place;         // where it stood when it was last put
	[Local] public bool Seen;
	[Local] public float Loose;

	/// <summary>Where a thing At metres along the course is across the picture, at a parallax rate and wrapped if it comes round.</summary>
	public static float Shown( float at, float rate, float scroll, float every, float around )
	{
		float x = at - rate * scroll;
		return every > 0f ? x - every * floor( (x - around) / every + 0.5f ) : x;
	}
	/// <summary>When the wave reaches a spot on the floor, in seconds of the breaking.</summary>
	public static float Reaches( Vector2 at ) => Wave * clamp( length( at ) / 18f, 0f, 1f );

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Party.Moto && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Moto || (party.Floor == Party.Moto && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		bool live = party.Floor == Party.Moto && (party.Phase == Party.Intro || party.Phase == Party.Play);
		float ground = Party.Level( Party.Moto );
		if ( !Started )
		{
			Started = true;
			Rest = WorldRotation;
			float rest = Shown( At, Rate, TestFrom, Every, Around );
			Place = new Vector3( rest, ground + Up, Across );
			Seen = rest + To > Low && rest + From < High && (TestFrom != 0f || rest + To <= Edge + 0.05f);
			Loose = gone && !breaking ? GoneAfter + 1f : 0f;
		}
		float dt = min( Time.Delta, 0.05f );
		var size = new Vector3( 1f, 1f, 1f );
		uint h = Random.Hash( (uint)ComponentIndex, 1187u );
		if ( !gone )
		{
			var moto = Scene.First<Moto>();
			float scroll = live && moto.IsValid() && moto.Set ? moto.Scroll : 0f;
			if ( live && TestScroll != 0f ) scroll = TestFrom + TestScroll * party.Clock;
			float x = Shown( At, Rate, scroll, Every, Around );
			bool beyond = x + To > Edge + 0.05f;
			float risen = !beyond ? 1f : !live ? 0f : party.Phase == Party.Intro ? smoothstep( 0f, Rises, party.Since - 0.04f * (x + To - Edge) ) : 1f;
			Seen = x + To > Low && x + From < High && risen > 0f;
			Place = new Vector3( x, ground + Up - Sunk * (1f - risen) * (1f - risen), Across );
			Loose = 0f;
		}
		var spot = new Vector2( Place.x, Place.z );
		float starts = Kind == Ground ? Party.Loosens( spot ) + (Random.Float( h ) - 0.5f) * 0.16f : Reaches( spot ) * 0.85f + Random.Float( h ) * 0.07f + (Kind == Heavy ? 0.04f : 0f);
		if ( gone && (Loose > 0f || !breaking || party.Since >= starts) ) Loose += dt;
		if ( TestThrown > 0f ) Loose = TestThrown;
		float after = Kind == Ground ? FloorPiece.GoneAfter : GoneAfter;
		if ( !Seen || Loose >= after )
		{
			WorldPosition = Isl.ToSbox( Place + new Vector3( 0f, -600f, 0f ) );
			WorldScale = size * 0.004f;
			return;
		}
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( party.Clock * 70f + Random.Float( h + 1u ) * 6f ) * 0.025f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( Place + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = Rest; WorldScale = size;
			return;
		}
		float far = length( spot ), spin = 6.2832f * Random.Float( h + 2u );
		var axis = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		if ( Kind == Ground )
		{
			var out2 = far > 0.3f ? new Vector3( Place.x, 0f, Place.z ) / far : new Vector3( sin( spin ), 0f, cos( spin ) );
			WorldPosition = Isl.ToSbox( Place + out2 * (Loose * 0.9f) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
			WorldRotation = Rotation.FromAxis( axis, Loose * (60f + 110f * Random.Float( h + 3u )) ) * Rest;
			WorldScale = size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
			return;
		}
		float weight = Kind == Heavy ? 0.45f : 1f;
		float bearing = (far > 0.3f ? atan( Place.x, Place.z ) : spin) + (Random.Float( h + 3u ) - 0.5f) * 1.1f;
		var away = new Vector3( sin( bearing ), 0f, cos( bearing ) );
		float kick = Kick * weight * (0.7f + 0.6f * Random.Float( h + 4u )), fling = Fling * weight * (0.5f + Random.Float( h + 5u ));
		WorldPosition = Isl.ToSbox( Place + away * (fling * Loose) + new Vector3( 0f, kick * Loose - 0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( axis, Loose * weight * (70f + 120f * Random.Float( h + 6u )) ) * Rest;
		WorldScale = size * (1f - smoothstep( 0.8f, GoneAfter, Loose ));
	}
}
